import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';

import { Repository, DataSource } from 'typeorm';

import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import * as crypto from 'crypto';

import { releaseHold } from './hold-release';
import { Reservation } from './entities/reservation.entity';
import { Ticket } from '../tickets/entities/ticket.entity';
import { Seat } from '../tickets/entities/seat.entity';
import { TicketGateway } from '../websocket/gateways/ticket.gateway';
import { effectiveSaleStatus } from '../events/event-status.util';
import { Requester, ownsReservation } from './reservation-ownership.util';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * How long held seats are kept before the expiry worker releases them.
 * Long enough for a bank transfer to land: with VietQR the money can arrive
 * minutes after the buyer sends it, and a hold that expired first leaves an
 * order that has to be refunded by hand. VNPay's own payment window is 15
 * minutes too, so the two never disagree.
 */
const HOLD_MS = 15 * 60 * 1000;

@Injectable()
export class ReservationsService {
  constructor(
    @InjectRepository(Reservation)
    private reservationRepository: Repository<Reservation>,

    @InjectQueue('reservation-expiration')
    private reservationQueue: Queue,

    private dataSource: DataSource,

    private ticketGateway: TicketGateway,
  ) {}

  async reserveMultipleSeats(
    ticketId: number,
    seatIds: number[],
    requester: { userId?: number; guestEmail?: string },
  ) {
    if (!seatIds.length || seatIds.length > 10) {
      throw new BadRequestException('Chọn từ 1 đến 10 ghế.');
    }

    const userId = requester.userId;
    let guestEmail: string | null = null;
    let guestToken: string | null = null;
    if (!userId) {
      const email = requester.guestEmail?.trim();
      if (!email || !EMAIL_RE.test(email)) {
        throw new BadRequestException(
          'Vui lòng nhập email hợp lệ để đặt vé không cần đăng nhập.',
        );
      }
      guestEmail = email;
      // Unguessable, single checkout batch worth of authority — this is the
      // only thing that lets the guest come back to pay/cancel/view later.
      guestToken = crypto.randomBytes(32).toString('hex');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const ticket = await queryRunner.manager
        .createQueryBuilder(Ticket, 'ticket')
        .innerJoinAndSelect('ticket.event', 'event')
        .setLock('pessimistic_write')
        .where('ticket.id = :id', { id: ticketId })
        .getOne();

      if (!ticket) throw new BadRequestException('Ticket not found');
      // Refuse to sell if the event isn't actually on sale (draft / upcoming / ended).
      // Authoritative check — the frontend also hides the button, but never trust it.
      const saleStatus = effectiveSaleStatus(ticket.event);
      if (saleStatus === 'ENDED') {
        throw new BadRequestException('Sự kiện này đã kết thúc.');
      }
      if (saleStatus !== 'ON_SALE') {
        throw new BadRequestException('Sự kiện này chưa mở bán.');
      }
      if (ticket.quantity < seatIds.length) {
        throw new BadRequestException(
          `Chỉ còn ${ticket.quantity} vé, không đủ cho ${seatIds.length} ghế.`,
        );
      }

      const reservations: Reservation[] = [];

      for (const seatId of seatIds) {
        const seat = await queryRunner.manager
          .createQueryBuilder(Seat, 'seat')
          .setLock('pessimistic_write')
          .where('seat.id = :id AND seat.ticketId = :ticketId', {
            id: seatId,
            ticketId,
          })
          .getOne();

        if (!seat)
          throw new BadRequestException(`Ghế #${seatId} không tồn tại.`);
        if (seat.status !== 'AVAILABLE')
          throw new BadRequestException(`Ghế ${seat.label} không còn trống.`);

        seat.status = 'HELD';
        await queryRunner.manager.save(seat);

        this.ticketGateway.emitSeatUpdate(
          String(ticket.event?.id ?? ''),
          ticket.id,
          seat.id,
          seat.status,
        );

        const reservation = this.reservationRepository.create({
          user: userId ? { id: userId } : null,
          guestEmail,
          guestToken,
          ticket: { id: ticketId },
          seat: { id: seat.id },
          expiresAt: new Date(Date.now() + HOLD_MS),
          status: 'HOLD',
        });
        await queryRunner.manager.save(reservation);
        reservations.push(reservation);

        await this.reservationQueue.add(
          'expire-reservation',
          { reservationId: reservation.id },
          { delay: HOLD_MS },
        );
      }

      ticket.quantity -= seatIds.length;
      await queryRunner.manager.save(ticket);

      this.ticketGateway.emitTicketUpdate(
        String(ticket.event?.id ?? ''),
        ticket.id,
        ticket.quantity,
      );

      await queryRunner.commitTransaction();

      return {
        message: `Đã giữ ${seatIds.length} ghế.`,
        reservationIds: reservations.map((r) => r.id),
        expiresAt: reservations[0]?.expiresAt,
        // Only present for guest checkouts — the frontend must hold onto this
        // to prove ownership on every later call (details/pay/cancel).
        guestToken: guestToken ?? undefined,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * GA / standing admission: no seat map, no Seat rows — the buyer just picks
   * a quantity and the hold is tracked purely against ticket.quantity. Same
   * shape as reserveMultipleSeats (lock, hold, delayed-expiry job, one
   * Reservation row per ticket so the rest of the app — checkout, "my
   * tickets", QR codes — doesn't need to know GA exists) minus the seat loop.
   */
  async reserveGeneralAdmission(
    ticketId: number,
    quantity: number,
    requester: { userId?: number; guestEmail?: string },
  ) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      throw new BadRequestException('Chọn từ 1 đến 10 vé.');
    }

    const userId = requester.userId;
    let guestEmail: string | null = null;
    let guestToken: string | null = null;
    if (!userId) {
      const email = requester.guestEmail?.trim();
      if (!email || !EMAIL_RE.test(email)) {
        throw new BadRequestException(
          'Vui lòng nhập email hợp lệ để đặt vé không cần đăng nhập.',
        );
      }
      guestEmail = email;
      guestToken = crypto.randomBytes(32).toString('hex');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const ticket = await queryRunner.manager
        .createQueryBuilder(Ticket, 'ticket')
        .innerJoinAndSelect('ticket.event', 'event')
        .setLock('pessimistic_write')
        .where('ticket.id = :id', { id: ticketId })
        .getOne();

      if (!ticket) throw new BadRequestException('Ticket not found');
      if (ticket.seating !== 'GENERAL') {
        throw new BadRequestException(
          'Loại vé này yêu cầu chọn ghế trên sơ đồ.',
        );
      }

      const saleStatus = effectiveSaleStatus(ticket.event);
      if (saleStatus === 'ENDED') {
        throw new BadRequestException('Sự kiện này đã kết thúc.');
      }
      if (saleStatus !== 'ON_SALE') {
        throw new BadRequestException('Sự kiện này chưa mở bán.');
      }
      if (ticket.quantity < quantity) {
        throw new BadRequestException(`Chỉ còn ${ticket.quantity} vé.`);
      }

      const reservations: Reservation[] = [];

      for (let i = 0; i < quantity; i++) {
        const reservation = this.reservationRepository.create({
          user: userId ? { id: userId } : null,
          guestEmail,
          guestToken,
          ticket: { id: ticketId },
          seat: null,
          expiresAt: new Date(Date.now() + HOLD_MS),
          status: 'HOLD',
        });
        await queryRunner.manager.save(reservation);
        reservations.push(reservation);

        await this.reservationQueue.add(
          'expire-reservation',
          { reservationId: reservation.id },
          { delay: HOLD_MS },
        );
      }

      ticket.quantity -= quantity;
      await queryRunner.manager.save(ticket);

      this.ticketGateway.emitTicketUpdate(
        String(ticket.event?.id ?? ''),
        ticket.id,
        ticket.quantity,
      );

      await queryRunner.commitTransaction();

      return {
        message: `Đã giữ ${quantity} vé.`,
        reservationIds: reservations.map((r) => r.id),
        expiresAt: reservations[0]?.expiresAt,
        guestToken: guestToken ?? undefined,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async getMultipleReservations(ids: number[], requester: Requester) {
    const reservations = await this.reservationRepository.find({
      where: ids.map((id) => ({ id })),
      relations: ['ticket', 'ticket.event', 'seat', 'user'],
    });

    for (const r of reservations) {
      if (!ownsReservation(r, requester))
        throw new ForbiddenException('Not your reservation');
    }

    return reservations.map(({ user, guestToken, ...rest }) => rest);
  }

  async cancelMultipleReservations(ids: number[], requester: Requester) {
    const results: Awaited<ReturnType<typeof this.cancelReservation>>[] = [];
    for (const id of ids) {
      results.push(await this.cancelReservation(id, requester));
    }
    return results;
  }

  async getMyReservations(userId: number) {
    return this.reservationRepository.find({
      where: {
        user: {
          id: userId,
        },
      },

      relations: ['ticket', 'ticket.event', 'seat'],

      order: {
        createdAt: 'DESC',
      },
    });
  }

  async getReservation(reservationId: number, requester: Requester) {
    const reservation = await this.reservationRepository.findOne({
      where: { id: reservationId },
      relations: ['ticket', 'ticket.event', 'seat', 'user'],
    });

    if (!reservation) {
      throw new NotFoundException('Reservation not found');
    }

    if (!ownsReservation(reservation, requester)) {
      throw new ForbiddenException('Not your reservation');
    }

    const { user, guestToken, ...rest } = reservation;
    return rest;
  }

  async cancelReservation(reservationId: number, requester: Requester) {
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const reservation = await queryRunner.manager.findOne(Reservation, {
        where: { id: reservationId },
        relations: ['ticket', 'ticket.event', 'seat', 'user'],
      });

      if (!reservation) {
        throw new NotFoundException('Reservation not found');
      }

      if (!ownsReservation(reservation, requester)) {
        throw new ForbiddenException('Not your reservation');
      }

      if (reservation.status !== 'HOLD') {
        await queryRunner.commitTransaction();
        const { user, guestToken, ...rest } = reservation;
        return { message: 'Reservation already processed', reservation: rest };
      }

      const released = await releaseHold(queryRunner.manager, reservation);
      await queryRunner.commitTransaction();

      if (!released) {
        // A payment or the expiry job got there first.
        const { user, guestToken, ...rest } = reservation;
        return { message: 'Reservation already processed', reservation: rest };
      }
      const eventId = String(released.eventId ?? '');
      this.ticketGateway.emitTicketUpdate(
        eventId,
        released.ticketId,
        released.quantity,
      );
      if (released.seatId) {
        this.ticketGateway.emitSeatUpdate(
          eventId,
          released.ticketId,
          released.seatId,
          'AVAILABLE',
        );
      }

      reservation.status = 'EXPIRED';
      if (reservation.seat) reservation.seat.status = 'AVAILABLE';
      reservation.ticket.quantity = released.quantity;
      const { user, guestToken, ...rest } = reservation;
      return { message: 'Reservation cancelled', reservation: rest };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
}
