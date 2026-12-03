import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, Not, FindOptionsWhere, EntityManager } from 'typeorm';
import * as bcrypt from 'bcrypt';

import { User } from '../users/entities/user.entity';
import { Event } from '../events/entities/event.entity';
import { Ticket } from '../tickets/entities/ticket.entity';
import { Seat } from '../tickets/entities/seat.entity';
import { Reservation } from '../reservations/entities/reservation.entity';
import { Venue } from '../venues/venue.entity';
import { Review } from '../reviews/entities/review.entity';
import { Payment } from '../payments/entities/payment.entity';
import { bankName, refundDue, refundQrUrl } from '../payments/refunds';
import type { LayoutSection, SeatLayout } from '../venues/seat-layout';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(User) private usersRepo: Repository<User>,
    @InjectRepository(Event) private eventsRepo: Repository<Event>,
    @InjectRepository(Ticket) private ticketsRepo: Repository<Ticket>,
    @InjectRepository(Seat) private seatsRepo: Repository<Seat>,
    @InjectRepository(Reservation)
    private reservationsRepo: Repository<Reservation>,
    @InjectRepository(Venue) private venuesRepo: Repository<Venue>,
    @InjectRepository(Review) private reviewsRepo: Repository<Review>,
    @InjectRepository(Payment) private paymentsRepo: Repository<Payment>,
  ) {}

  // ─── Dashboard Stats ─────────────────────────────────────────────────────

  async getDashboardStats() {
    const totalUsers = await this.usersRepo.count();
    const totalEvents = await this.eventsRepo.count();
    const totalReservations = await this.reservationsRepo.count();

    const confirmedReservations = await this.reservationsRepo.count({
      where: { status: 'CONFIRMED' },
    });

    const revenueResult = await this.reservationsRepo
      .createQueryBuilder('r')
      .innerJoin('r.ticket', 't')
      .where('r.status = :status', { status: 'CONFIRMED' })
      .select('COALESCE(SUM(t.price), 0)', 'total')
      .getRawOne<{ total: string }>();

    const recentOrders = await this.reservationsRepo.find({
      relations: ['user', 'ticket', 'ticket.event'],
      order: { createdAt: 'DESC' },
      take: 5,
    });

    // Revenue by day (last 7 days)
    const revenueByDay = await this.reservationsRepo
      .createQueryBuilder('r')
      .innerJoin('r.ticket', 't')
      .where('r.status = :status', { status: 'CONFIRMED' })
      .select("TO_CHAR(r.createdAt, 'YYYY-MM-DD')", 'date')
      .addSelect('COALESCE(SUM(t.price), 0)', 'revenue')
      .addSelect('COUNT(r.id)', 'count')
      .groupBy("TO_CHAR(r.createdAt, 'YYYY-MM-DD')")
      .orderBy("TO_CHAR(r.createdAt, 'YYYY-MM-DD')", 'ASC')
      // Postgres returns SUM/COUNT as strings.
      .getRawMany<{ date: string; revenue: string; count: string }>();

    // Fill in missing days for last 7 days
    const last7: {
      date: string;
      label: string;
      revenue: number;
      count: number;
    }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const found = revenueByDay.find((r) => r.date === key);
      last7.push({
        date: key,
        label: d.toLocaleDateString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
        }),
        revenue: Number(found?.revenue || 0),
        count: Number(found?.count || 0),
      });
    }

    // Orders by status
    const statusCounts = await this.reservationsRepo
      .createQueryBuilder('r')
      .select('r.status', 'status')
      .addSelect('COUNT(r.id)', 'count')
      .groupBy('r.status')
      .getRawMany<{ status: string; count: string }>();

    const ordersByStatus = statusCounts.map((s) => ({
      status: s.status,
      count: Number(s.count),
    }));

    // Revenue by ticket type
    const revenueByType = await this.reservationsRepo
      .createQueryBuilder('r')
      .innerJoin('r.ticket', 't')
      .where('r.status = :status', { status: 'CONFIRMED' })
      .select('t.type', 'type')
      .addSelect('COALESCE(SUM(t.price), 0)', 'revenue')
      .addSelect('COUNT(r.id)', 'count')
      .groupBy('t.type')
      .getRawMany<{ type: string; revenue: string; count: string }>();

    const ticketTypeStats = revenueByType.map((r) => ({
      type: r.type,
      revenue: Number(r.revenue),
      count: Number(r.count),
    }));

    return {
      totalUsers,
      totalEvents,
      totalReservations,
      confirmedReservations,
      totalRevenue: Number(revenueResult?.total || 0),
      revenueByDay: last7,
      ordersByStatus,
      ticketTypeStats,
      recentOrders: recentOrders.map((r) => ({
        id: r.id,
        // Guest checkout has no `user` — fall back to the email they typed
        // in, or the row shows a bare "??" avatar with a blank line under it.
        userEmail: r.user?.email ?? r.guestEmail ?? null,
        eventTitle: r.ticket?.event?.title,
        ticketType: r.ticket?.type,
        price: r.ticket?.price,
        status: r.status,
        createdAt: r.createdAt,
      })),
    };
  }

  // ─── Events CRUD ──────────────────────────────────────────────────────────

  async getEvents() {
    const events = await this.eventsRepo.find({
      relations: ['tickets', 'venue'],
      order: { startTime: 'DESC' },
    });
    // The edit form opens from this list, and edits each tier's total.
    const taken = await this.takenByTicket(
      events.flatMap((e) => e.tickets.map((t) => t.id)),
    );
    return events.map((e) => ({
      ...e,
      tickets: e.tickets.map((t) => ({ ...t, taken: taken.get(t.id) ?? 0 })),
    }));
  }

  async getEvent(id: number) {
    const event = await this.eventsRepo.findOne({
      where: { id },
      relations: ['tickets', 'tickets.seats'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    const taken = await this.takenByTicket(event.tickets.map((t) => t.id));
    return {
      ...event,
      tickets: event.tickets.map((t) => ({
        ...t,
        taken: taken.get(t.id) ?? 0,
      })),
    };
  }

  /**
   * Tickets of each tier someone holds or has bought. ticket.quantity counts
   * only what is left, so a tier's total is quantity + taken.
   */
  private async takenByTicket(ticketIds: number[]) {
    if (!ticketIds.length) return new Map<number, number>();
    const rows = await this.reservationsRepo
      .createQueryBuilder('r')
      .select('r.ticketId', 'ticketId')
      .addSelect('COUNT(*)', 'n')
      .where('r.ticketId IN (:...ids)', { ids: ticketIds })
      .andWhere("r.status IN ('HOLD', 'CONFIRMED')")
      .groupBy('r.ticketId')
      .getRawMany<{ ticketId: number; n: string }>();
    return new Map(rows.map((r) => [Number(r.ticketId), Number(r.n)]));
  }

  /**
   * Deleting a tier or event deletes its reservations, so it is refused while
   * anyone holds or has paid for one of its tickets: those buyers' tickets
   * and payments would vanish. Hiding the event (DRAFT) is the way to take
   * it down then.
   */
  private async assertNothingSold(ticketIds: number[], what: string) {
    const taken = [...(await this.takenByTicket(ticketIds)).values()].reduce(
      (a, b) => a + b,
      0,
    );
    if (taken > 0) {
      throw new BadRequestException(
        `Không thể xoá ${what}: đã có ${taken} vé đang được giữ hoặc đã bán. ` +
          'Hãy chuyển sự kiện sang trạng thái Ẩn (bản nháp) thay vì xoá.',
      );
    }
  }

  async createEvent(data: {
    title: string;
    description: string;
    location: string;
    category?: string;
    bannerUrl: string;
    bannerFocusX?: number;
    bannerFocusY?: number;
    startTime: string;
    endTime: string;
    venueId?: number | null;
    featured?: boolean;
    featuredOrder?: number;
    status?: 'DRAFT' | 'UPCOMING' | 'ON_SALE';
    saleOpenAt?: string | null;
    tickets?: {
      type: string;
      price: number;
      quantity: number;
      seating?: 'SEATED' | 'GENERAL';
    }[];
  }) {
    const event = this.eventsRepo.create({
      title: data.title,
      description: data.description,
      location: data.location,
      category: data.category?.trim() || 'Khác',
      bannerUrl: data.bannerUrl,
      venueId: data.venueId || null,
      bannerFocusX: data.bannerFocusX ?? 50,
      bannerFocusY: data.bannerFocusY ?? 50,
      startTime: this.parseDate(data.startTime, 'Thời gian bắt đầu'),
      endTime: this.parseDate(data.endTime, 'Thời gian kết thúc'),
      featured: data.featured ?? false,
      featuredOrder: data.featuredOrder ?? 0,
      status: data.status ?? 'ON_SALE',
      saleOpenAt: data.saleOpenAt ? new Date(data.saleOpenAt) : null,
    });
    const savedEvent = await this.eventsRepo.save(event);

    if (data.tickets?.length) {
      // If the chosen venue already has a drawn layout, seats must come from it
      // via "Tạo ghế" in the designer. Generating a plain grid here would leave
      // labels (16 per row) that disagree with the drawing, and the seat map
      // reads its numbers straight off those labels.
      let usesLayout = false;
      if (savedEvent.venueId) {
        const venue = await this.venuesRepo.findOne({
          where: { id: savedEvent.venueId },
        });
        usesLayout = !!venue?.layout?.sections?.length;
      }

      let rowOffset = 0;
      for (const t of data.tickets) {
        const ticket = this.ticketsRepo.create({
          type: t.type,
          price: t.price,
          quantity: t.quantity,
          seating: t.seating === 'GENERAL' ? 'GENERAL' : 'SEATED',
          event: savedEvent,
        });
        const savedTicket = await this.ticketsRepo.save(ticket);
        // GA tickets track availability purely through ticket.quantity — no
        // Seat rows, so there's nothing to generate.
        if (!usesLayout && savedTicket.seating !== 'GENERAL') {
          const rowsGenerated = await this.generateSeats(
            savedTicket,
            rowOffset,
          );
          rowOffset += rowsGenerated;
        }
      }
    }

    return this.getEvent(savedEvent.id);
  }

  async updateEvent(
    id: number,
    data: Partial<{
      title: string;
      description: string;
      location: string;
      category: string;
      bannerUrl: string;
      bannerFocusX: number;
      bannerFocusY: number;
      startTime: string;
      endTime: string;
      venueId: number | null;
      featured: boolean;
      featuredOrder: number;
      status: 'DRAFT' | 'UPCOMING' | 'ON_SALE';
      saleOpenAt: string | null;
    }>,
  ) {
    const event = await this.eventsRepo.findOne({ where: { id } });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');

    if (data.title !== undefined) event.title = data.title;
    if (data.description !== undefined) event.description = data.description;
    if (data.location !== undefined) event.location = data.location;
    if (data.category !== undefined)
      event.category = data.category.trim() || 'Khác';
    if (data.bannerUrl !== undefined) event.bannerUrl = data.bannerUrl;
    if (data.bannerFocusX !== undefined) event.bannerFocusX = data.bannerFocusX;
    if (data.bannerFocusY !== undefined) event.bannerFocusY = data.bannerFocusY;
    if (data.startTime !== undefined) {
      event.startTime = this.parseDate(data.startTime, 'Thời gian bắt đầu');
    }
    if (data.endTime !== undefined) {
      event.endTime = this.parseDate(data.endTime, 'Thời gian kết thúc');
    }
    if ('venueId' in data) event.venueId = data.venueId ?? null;
    if (data.featured !== undefined) event.featured = data.featured;
    if (data.featuredOrder !== undefined)
      event.featuredOrder = data.featuredOrder;
    if (data.status !== undefined) event.status = data.status;
    if ('saleOpenAt' in data)
      event.saleOpenAt = data.saleOpenAt ? new Date(data.saleOpenAt) : null;

    await this.eventsRepo.save(event);
    return this.getEvent(id);
  }

  async deleteEvent(id: number) {
    const event = await this.eventsRepo.findOne({
      where: { id },
      relations: ['tickets', 'tickets.seats'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');

    const ticketIds = event.tickets.map((t) => t.id);
    await this.assertNothingSold(ticketIds, 'sự kiện');

    if (ticketIds.length) {
      await this.reservationsRepo
        .createQueryBuilder()
        .delete()
        .where('ticketId IN (:...ticketIds)', { ticketIds })
        .execute();
    }

    for (const ticket of event.tickets) {
      if (ticket.seats?.length) {
        await this.seatsRepo.remove(ticket.seats);
      }
    }
    if (event.tickets?.length) {
      await this.ticketsRepo.remove(event.tickets);
    }
    await this.reviewsRepo
      .createQueryBuilder()
      .delete()
      .where('eventId = :id', { id })
      .execute();
    await this.eventsRepo.remove(event);

    return { message: 'Đã xóa sự kiện.' };
  }

  // ─── Tickets for Event ────────────────────────────────────────────────────

  async addTicketToEvent(
    eventId: number,
    data: {
      type: string;
      price: number;
      quantity: number;
      seating?: 'SEATED' | 'GENERAL';
      description?: string;
      color?: string;
    },
  ) {
    const event = await this.eventsRepo.findOne({
      where: { id: eventId },
      relations: ['venue'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');

    const ticket = this.ticketsRepo.create({
      type: data.type,
      price: data.price,
      quantity: data.quantity,
      seating: data.seating === 'GENERAL' ? 'GENERAL' : 'SEATED',
      description: data.description?.trim() || null,
      color: data.color ?? null,
      event,
    });
    const savedTicket = await this.ticketsRepo.save(ticket);

    // GA tickets have no seat map to place on — availability is tracked
    // purely through ticket.quantity, so there's nothing to generate.
    if (savedTicket.seating === 'GENERAL') {
      return this.getEvent(eventId);
    }

    // For SVG-layout events, seats are created from the drawn sections via
    // "Tạo ghế" in the designer — auto-generating a grid here would produce
    // seats that don't match the layout. Only grid-generate for plain events.
    const usesLayout =
      !!event.seatLayout?.sections?.length ||
      !!event.venue?.layout?.sections?.length;

    if (!usesLayout) {
      const maxRow = await this.seatsRepo
        .createQueryBuilder('s')
        .innerJoin('s.ticket', 't')
        .where('t.eventId = :eventId', { eventId })
        .select('MAX(s.row)', 'max')
        .getRawOne<{ max: number | null }>();
      await this.generateSeats(savedTicket, Number(maxRow?.max || 0));
    }

    return this.getEvent(eventId);
  }

  /**
   * Edit an existing ticket tier. Renaming and re-pricing are always safe;
   * changing the quantity has to reconcile the Seat rows behind it, and must
   * never touch a seat somebody already holds or bought.
   */
  async updateTicket(
    ticketId: number,
    data: Partial<{
      type: string;
      price: number;
      quantity: number;
      description: string;
      color: string;
    }>,
  ) {
    const ticket = await this.ticketsRepo.findOne({
      where: { id: ticketId },
      relations: ['seats', 'event', 'event.venue'],
    });
    if (!ticket) throw new NotFoundException('Loại vé không tồn tại.');

    const patch: Partial<Ticket> = {};

    if (data.description !== undefined) {
      patch.description = String(data.description).trim() || null;
    }
    if (data.color !== undefined) patch.color = data.color || null;

    if (data.type !== undefined) {
      const type = String(data.type).trim();
      if (!type)
        throw new BadRequestException('Tên loại vé không được để trống.');
      patch.type = type;
    }

    if (data.price !== undefined) {
      const price = Number(data.price);
      if (!Number.isFinite(price) || price < 0) {
        throw new BadRequestException('Giá vé không hợp lệ.');
      }
      patch.price = price;
    }

    if (data.quantity !== undefined) {
      // The admin edits the tier's TOTAL (held + sold + left). The column
      // stores what is left, which buyers lower and raise as they hold and
      // release tickets, so it is recomputed under the same row lock their
      // reservations take, from a count made inside that lock.
      const total = Number(data.quantity);
      if (!Number.isInteger(total) || total < 0) {
        throw new BadRequestException(
          'Số lượng vé phải là số nguyên không âm.',
        );
      }

      // Seats of a layout-based event are drawn in the designer, so a grid
      // generated here wouldn't line up with it. Only the number changes; the
      // admin rebuilds seats with "Tạo ghế".
      const usesLayout =
        !!ticket.event?.seatLayout?.sections?.length ||
        !!ticket.event?.venue?.layout?.sections?.length;

      await this.ticketsRepo.manager.transaction(async (m) => {
        await m
          .createQueryBuilder(Ticket, 't')
          .setLock('pessimistic_write')
          .where('t.id = :id', { id: ticketId })
          .getOne();
        const taken = await m.count(Reservation, {
          where: {
            ticket: { id: ticketId },
            status: In(['HOLD', 'CONFIRMED']),
          },
        });
        if (total < taken) {
          throw new BadRequestException(
            `Không thể giảm xuống ${total} vé — đã có ${taken} vé đang giữ hoặc đã bán.`,
          );
        }

        if (ticket.seating === 'SEATED' && !usesLayout) {
          const seats = await m.find(Seat, {
            where: { ticket: { id: ticketId } },
          });
          const delta = total - seats.length;
          if (delta > 0) {
            const maxRow = await m
              .createQueryBuilder(Seat, 's')
              .innerJoin('s.ticket', 't')
              .where('t.eventId = :eventId', { eventId: ticket.event.id })
              .select('MAX(s.row)', 'max')
              .getRawOne<{ max: number | null }>();
            await this.generateSeats(
              { ...ticket, type: patch.type ?? ticket.type, quantity: delta },
              Number(maxRow?.max || 0),
              m,
            );
          } else if (delta < 0) {
            // Drop free seats only, from the far end of the grid inwards, so
            // the low-numbered seats people expect to keep are the last to go.
            const free = seats
              .filter((s) => s.status === 'AVAILABLE')
              .sort((a, b) => b.row - a.row || b.col - a.col);
            await m.remove(free.slice(0, -delta));
          }
        }

        await m.update(Ticket, ticketId, { ...patch, quantity: total - taken });
      });
      return this.getEvent(ticket.event.id);
    }

    if (Object.keys(patch).length) {
      await this.ticketsRepo.update(ticketId, patch);
    }

    return this.getEvent(ticket.event.id);
  }

  async deleteTicket(ticketId: number) {
    const ticket = await this.ticketsRepo.findOne({
      where: { id: ticketId },
      relations: ['seats', 'event'],
    });
    if (!ticket) throw new NotFoundException('Loại vé không tồn tại.');
    await this.assertNothingSold([ticketId], 'loại vé này');

    await this.reservationsRepo
      .createQueryBuilder()
      .delete()
      .where('ticketId = :ticketId', { ticketId })
      .execute();

    if (ticket.seats?.length) {
      await this.seatsRepo.remove(ticket.seats);
    }
    const eventId = ticket.event?.id;
    await this.ticketsRepo.remove(ticket);

    if (eventId) return this.getEvent(eventId);
    return { message: 'Đã xóa loại vé.' };
  }

  // ─── Users ────────────────────────────────────────────────────────────────

  async getUsers() {
    const users = await this.usersRepo.find({ order: { id: 'DESC' } });

    const userIds = users.map((u) => u.id);
    const reservationCounts: Record<number, number> = {};

    if (userIds.length) {
      const counts = await this.reservationsRepo
        .createQueryBuilder('r')
        .select('r.userId', 'userId')
        .addSelect('COUNT(r.id)', 'count')
        .where('r.status = :status', { status: 'CONFIRMED' })
        .groupBy('r.userId')
        .getRawMany<{ userId: number; count: string }>();
      for (const c of counts) {
        reservationCounts[c.userId] = Number(c.count);
      }
    }

    return users.map((u) => ({
      id: u.id,
      email: u.email,
      phone: u.phone,
      role: u.role,
      googleId: u.googleId ? true : false,
      createdAt: u.createdAt,
      completedOrders: reservationCounts[u.id] || 0,
    }));
  }

  async getUserDetail(userId: number) {
    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User không tồn tại.');

    const reservations = await this.reservationsRepo.find({
      where: { user: { id: userId } },
      relations: ['ticket', 'ticket.event', 'seat'],
      order: { createdAt: 'DESC' },
    });

    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role,
      googleId: user.googleId ? true : false,
      createdAt: user.createdAt,
      reservations: reservations.map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: r.createdAt,
        eventTitle: r.ticket?.event?.title,
        ticketType: r.ticket?.type,
        price: r.ticket?.price,
        seatLabel: r.seat?.label,
      })),
    };
  }

  private async verifyAdminPassword(adminId: number, password: string) {
    const admin = await this.usersRepo.findOne({ where: { id: adminId } });
    if (!admin || !admin.password) {
      throw new ForbiddenException('Không thể xác thực tài khoản admin.');
    }
    const match = await bcrypt.compare(password, admin.password);
    if (!match) {
      throw new ForbiddenException('Mật khẩu admin không đúng.');
    }
  }

  async createUser(
    data: {
      email: string;
      password: string;
      phone?: string;
      role: string;
      adminPassword?: string;
    },
    adminId: number,
  ) {
    if (data.role === 'ADMIN') {
      if (!data.adminPassword)
        throw new ForbiddenException(
          'Cần nhập mật khẩu admin để tạo tài khoản admin.',
        );
      await this.verifyAdminPassword(adminId, data.adminPassword);
    }

    const existing = await this.usersRepo.findOne({
      where: { email: data.email },
    });
    if (existing) throw new BadRequestException('Email đã tồn tại.');

    if (!['USER', 'ADMIN'].includes(data.role)) {
      throw new BadRequestException('Role không hợp lệ.');
    }

    const hashed = await bcrypt.hash(data.password, 10);
    const user = this.usersRepo.create({
      email: data.email,
      password: hashed,
      phone: data.phone || undefined,
      role: data.role,
    });
    await this.usersRepo.save(user);
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role,
    };
  }

  async updateUser(
    userId: number,
    data: { email?: string; phone?: string; role?: string; password?: string },
    adminId: number,
    adminPassword?: string,
  ) {
    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User không tồn tại.');

    const isChangingToAdmin = data.role === 'ADMIN' && user.role !== 'ADMIN';
    const isChangingFromAdmin =
      data.role && data.role !== 'ADMIN' && user.role === 'ADMIN';
    const targetIsAdmin = user.role === 'ADMIN';

    if (isChangingToAdmin || isChangingFromAdmin || targetIsAdmin) {
      if (!adminPassword)
        throw new ForbiddenException(
          'Cần nhập mật khẩu admin để thao tác với tài khoản admin.',
        );
      await this.verifyAdminPassword(adminId, adminPassword);
    }

    if (data.email !== undefined) {
      if (data.email !== user.email) {
        const dup = await this.usersRepo.findOne({
          where: { email: data.email },
        });
        if (dup) throw new BadRequestException('Email đã tồn tại.');
      }
      user.email = data.email;
    }
    if (data.phone !== undefined) user.phone = data.phone || null;
    if (data.role && ['USER', 'ADMIN'].includes(data.role))
      user.role = data.role;
    if (data.password) user.password = await bcrypt.hash(data.password, 10);

    await this.usersRepo.save(user);
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role,
    };
  }

  async deleteUser(userId: number, adminId: number, adminPassword: string) {
    await this.verifyAdminPassword(adminId, adminPassword);

    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User không tồn tại.');
    if (user.id === adminId)
      throw new BadRequestException('Không thể xóa chính mình.');

    await this.reservationsRepo
      .createQueryBuilder()
      .delete()
      .where('userId = :userId', { userId })
      .execute();

    await this.usersRepo.remove(user);
    return { message: 'Đã xóa người dùng.' };
  }

  // ─── Reservations / Orders ────────────────────────────────────────────────

  // ─── Refunds ──────────────────────────────────────────────────────────────

  /**
   * Payments whose money came in for tickets that were no longer held (paid
   * too late, or twice). Someone has to send that money back by hand, in the
   * gateway's merchant portal or by bank transfer. Newest first.
   */
  async getRefunds(status: 'REFUND_REQUIRED' | 'REFUNDED') {
    const payments = await this.paymentsRepo.find({
      where: { status },
      relations: ['user'],
      order: { updatedAt: 'DESC' },
      take: 200,
    });
    const ids = [
      ...new Set(payments.flatMap((p) => p.reservationIds.map(Number))),
    ];
    const reservations = ids.length
      ? await this.reservationsRepo.find({
          where: { id: In(ids) },
          relations: ['ticket', 'ticket.event', 'seat'],
        })
      : [];
    const byId = new Map(reservations.map((r) => [r.id, r]));

    return payments.map((p) => {
      const items = p.reservationIds
        .map((id) => byId.get(Number(id)))
        .filter((r): r is Reservation => !!r);
      const tickets = items.map((r) => ({
        id: r.id,
        status: r.status,
        event: r.ticket?.event?.title ?? null,
        type: r.ticket?.type ?? null,
        seat: r.seat?.label ?? null,
        price: Number(r.ticket?.price ?? 0),
      }));
      const { due, booked } = refundDue(
        Number(p.amount),
        p.responseCode,
        tickets,
      );
      // VietQR: where to send it, once the buyer has said (refund email).
      const account =
        p.refundBankBin && p.refundAccountNo && p.refundAccountName
          ? {
              bankBin: p.refundBankBin,
              bank: bankName(p.refundBankBin),
              accountNo: p.refundAccountNo,
              accountName: p.refundAccountName,
              givenAt: p.refundInfoAt,
              qrUrl: refundQrUrl({
                bin: p.refundBankBin,
                accountNo: p.refundAccountNo,
                accountName: p.refundAccountName,
                amount: due,
                orderId: p.orderId,
              }),
            }
          : null;
      return {
        id: p.id,
        orderId: p.orderId,
        provider: p.provider,
        amount: Number(p.amount),
        due,
        status: p.status,
        transactionNo: p.vnpTransactionNo || null,
        email: p.user?.email ?? items[0]?.guestEmail ?? null,
        booked,
        tickets,
        notifiedAt: p.refundNotifiedAt,
        account,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      };
    });
  }

  /** The admin sent the money back: the payment leaves the to-do list. */
  async markRefunded(paymentId: number) {
    const res = await this.paymentsRepo.update(
      { id: paymentId, status: 'REFUND_REQUIRED' },
      { status: 'REFUNDED' },
    );
    if (!res.affected) {
      throw new BadRequestException(
        'Đơn này không ở trạng thái cần hoàn tiền.',
      );
    }
    return { message: 'Đã đánh dấu đã hoàn tiền.' };
  }

  async getOrders(status?: string) {
    const where: FindOptionsWhere<Reservation> = status ? { status } : {};

    return this.reservationsRepo.find({
      where,
      relations: ['user', 'ticket', 'ticket.event', 'seat'],
      order: { createdAt: 'DESC' },
    });
  }

  // ─── Seat Layout Designer ────────────────────────────────────────────────

  async saveSeatLayout(eventId: number, layout: SeatLayout) {
    const event = await this.eventsRepo.findOne({ where: { id: eventId } });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    event.seatLayout = layout;
    await this.eventsRepo.save(event);
    return { message: 'Layout saved.' };
  }

  async getSeatLayout(eventId: number) {
    const event = await this.eventsRepo.findOne({
      where: { id: eventId },
      relations: ['tickets', 'tickets.seats', 'venue'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    // Use event's own layout; fall back to venue layout
    const layout = event.seatLayout || event.venue?.layout || null;
    return {
      layout,
      venueId: event.venueId || null,
      venueName: event.venue?.name || null,
      tickets: (event.tickets || []).map((t) => ({
        id: t.id,
        type: t.type,
        price: t.price,
        quantity: t.quantity,
        seating: t.seating,
        seatCount: t.seats?.length ?? 0,
      })),
    };
  }

  /** How many seats a block of the map holds. */
  private sectionSeats(sec: LayoutSection) {
    return sec.seatCount ?? (sec.rows || 1) * (sec.seatsPerRow || 10);
  }

  /**
   * Events with a drawn seat map, to copy onto event `eventId`: each with
   * the tiers its blocks use and how many seats those blocks hold.
   */
  async getLayoutSources(eventId: number) {
    const events = await this.eventsRepo
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.tickets', 't')
      .where('e.id <> :eventId', { eventId })
      .andWhere(
        `jsonb_array_length(COALESCE(e."seatLayout"->'sections', '[]'::jsonb)) > 0`,
      )
      .orderBy('e.startTime', 'DESC')
      .getMany();
    return events.map((e) => {
      const sections = e.seatLayout?.sections ?? [];
      const tiers = (e.tickets ?? [])
        .map((t) => {
          const own = sections.filter((s) => s.ticketId === t.id);
          return {
            id: t.id,
            type: t.type,
            price: Number(t.price),
            seats: own.reduce((n, s) => n + this.sectionSeats(s), 0),
            blocks: own.length,
          };
        })
        .filter((t) => t.blocks > 0);
      return {
        id: e.id,
        title: e.title,
        startTime: e.startTime,
        blocks: sections.length,
        // Copied seat by seat (a real hall's gaps) rather than regenerated.
        positioned: sections.some((s) => s.seatCount != null),
        tiers,
      };
    });
  }

  /**
   * Copies event `fromEventId`'s seat map onto event `eventId`, its tier
   * `from` becoming this event's tier `to`. The map's blocks, stage and
   * marks are copied; then the seats: a map made from a real hall plan
   * (blocks with seatCount) has its seats copied one by one, with their
   * row/col, so aisles and short rows survive; a drawn grid map gets its
   * seats generated as "Tạo ghế" would. Refused once any seat of this event
   * is held or sold. Tiers that get no block lose their seats.
   */
  async copyLayout(
    eventId: number,
    fromEventId: number,
    tiers: { from: number; to: number }[],
  ) {
    if (eventId === fromEventId) {
      throw new BadRequestException('Hãy chọn một sự kiện khác để sao chép.');
    }
    const [event, source] = await Promise.all([
      this.eventsRepo.findOne({
        where: { id: eventId },
        relations: ['tickets', 'tickets.seats'],
      }),
      this.eventsRepo.findOne({
        where: { id: fromEventId },
        relations: ['tickets'],
      }),
    ]);
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    const sourceSections = source?.seatLayout?.sections ?? [];
    if (!source || !sourceSections.length) {
      throw new BadRequestException('Sự kiện mẫu không có sơ đồ ghế.');
    }

    const own = new Map((event.tickets ?? []).map((t) => [t.id, t]));
    const theirs = new Set((source.tickets ?? []).map((t) => t.id));
    const toOf = new Map<number, Ticket>();
    for (const { from, to } of tiers) {
      const target = own.get(to);
      if (!theirs.has(from) || !target) {
        throw new BadRequestException('Cách ghép hạng vé không hợp lệ.');
      }
      if (target.seating === 'GENERAL') {
        throw new BadRequestException(
          `Hạng vé "${target.type}" là vé đứng, không gán vào khu ghế được.`,
        );
      }
      toOf.set(from, target);
    }
    const sections = sourceSections.filter(
      (s) => s.ticketId !== undefined && toOf.has(s.ticketId),
    );
    if (!sections.length) {
      throw new BadRequestException('Hãy ghép ít nhất một hạng vé.');
    }
    for (const t of event.tickets ?? []) {
      if (t.seats?.some((s) => s.status !== 'AVAILABLE')) {
        throw new BadRequestException(
          `Hạng vé "${t.type}" đã có ghế đang giữ hoặc đã bán, không thay sơ đồ được.`,
        );
      }
    }

    const positioned = sections.some((s) => s.seatCount != null);
    const copied = sections.map((s) => {
      const target = toOf.get(s.ticketId!)!;
      const rec = s as LayoutSection & { color?: string; label?: string };
      return {
        ...s,
        ticketId: target.id,
        color: target.color ?? rec.color,
      };
    });
    const layout = {
      ...(source.seatLayout as Record<string, unknown>),
      sections: copied,
    } as SeatLayout;

    if (!positioned) {
      // A drawn grid: the seats follow from rows × seats per row.
      await this.eventsRepo.update(eventId, { seatLayout: layout });
      const res = await this.generateSeatsFromLayout(eventId);
      return { ...res, message: `Đã sao chép sơ đồ. ${res.message}` };
    }

    return this.eventsRepo.manager.transaction(async (m) => {
      // Lock this event's tiers so no hold lands while the seats change.
      const locked = await m.find(Ticket, {
        where: { event: { id: eventId } },
        lock: { mode: 'pessimistic_write' },
      });
      const busy = await m.count(Seat, {
        where: {
          ticket: { id: In(locked.map((t) => t.id)) },
          status: Not('AVAILABLE'),
        },
      });
      if (busy) {
        throw new BadRequestException(
          'Sự kiện đã có ghế đang giữ hoặc đã bán, không thay sơ đồ được.',
        );
      }
      await m.delete(Seat, { ticket: { id: In(locked.map((t) => t.id)) } });

      // The seat map hands a tier's seats to its blocks in id order, block
      // by block in map order: copy them in that same order.
      const pools = new Map<number, Seat[]>();
      for (const from of new Set(sections.map((s) => s.ticketId!))) {
        pools.set(
          from,
          await m.find(Seat, {
            where: { ticket: { id: from } },
            order: { id: 'ASC' },
          }),
        );
      }
      const cursor = new Map<number, number>();
      const counts = new Map<number, number>();
      let total = 0;
      for (const sec of sections) {
        const from = sec.ticketId!;
        const to = toOf.get(from)!.id;
        const start = cursor.get(from) ?? 0;
        const slice = (pools.get(from) ?? []).slice(
          start,
          start + this.sectionSeats(sec),
        );
        cursor.set(from, start + slice.length);
        for (let i = 0; i < slice.length; i += 1000) {
          await m.insert(
            Seat,
            slice.slice(i, i + 1000).map((s) => ({
              row: s.row,
              col: s.col,
              label: s.label,
              status: 'AVAILABLE',
              ticket: { id: to } as Ticket,
            })),
          );
        }
        counts.set(to, (counts.get(to) ?? 0) + slice.length);
        total += slice.length;
      }
      // Seated tiers now hold exactly their seats; one left without a
      // block has none to sell.
      for (const t of locked) {
        if (t.seating === 'GENERAL') continue;
        await m.update(Ticket, t.id, { quantity: counts.get(t.id) ?? 0 });
      }
      await m.update(Event, eventId, { seatLayout: layout });
      return {
        message: `Đã sao chép sơ đồ và ${total} ghế.`,
        total,
      };
    });
  }

  async generateSeatsFromLayout(eventId: number) {
    const event = await this.eventsRepo.findOne({
      where: { id: eventId },
      relations: ['tickets', 'tickets.seats', 'venue'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    if (!event.tickets?.length)
      throw new BadRequestException('Chưa có loại vé nào.');

    // Guard: refuse if any seat is already sold/held
    for (const ticket of event.tickets) {
      if (ticket.seats?.some((s) => s.status !== 'AVAILABLE')) {
        throw new BadRequestException(
          `Loại vé "${ticket.type}" đã có ghế đang giữ/đã bán. Không thể tạo lại.`,
        );
      }
    }

    // Use event's own layout first, then venue layout as fallback
    const layout = event.seatLayout || event.venue?.layout;

    // Validate BEFORE deleting anything so a failed run never leaves the event seatless
    const hasSections = !!layout?.sections?.length;
    const ticketMap = new Map(event.tickets.map((t) => [t.id, t]));
    const matchedSections = (layout?.sections ?? []).filter(
      (s): s is LayoutSection & { ticketId: number } =>
        s.ticketId !== undefined && ticketMap.has(s.ticketId),
    );
    if (layout?.sections?.some((s) => s.seatCount != null)) {
      throw new BadRequestException(
        'Sơ đồ này được dựng từ danh sách ghế thật của sự kiện, không tạo lại ghế tự động được.',
      );
    }
    if (hasSections && !matchedSections.length) {
      throw new BadRequestException(
        'Chưa có khu nào trong sơ đồ được gán loại vé. Hãy chọn khu và gán "Loại vé" trước khi tạo ghế.',
      );
    }

    // Remove all existing available seats
    for (const ticket of event.tickets) {
      if (ticket.seats?.length) await this.seatsRepo.remove(ticket.seats);
    }

    // ── Image-based layout (type: 'image') or no sections ─────────────────
    if (!hasSections) {
      let totalCreated = 0;
      let rowOffset = 0;
      for (const ticket of event.tickets) {
        const rowsGenerated = await this.generateSeats(ticket, rowOffset);
        rowOffset += rowsGenerated;
        totalCreated += ticket.quantity;
      }
      return { message: `Đã tạo ${totalCreated} ghế.`, total: totalCreated };
    }

    // ── SVG sections-based layout ──────────────────────────────────────────

    const seatCountPerTicket = new Map<number, number>();
    // Next free lettered row per ticket. Without this, two sections of the same
    // tier both started at "A" and produced two different seats both named
    // "A5" — a buyer couldn't tell which block their seat was in.
    const nextRowIndex = new Map<number, number>();
    let totalCreated = 0;

    for (const section of matchedSections) {
      const ticket = ticketMap.get(section.ticketId)!;

      const seats: Seat[] = [];
      const rowCount = section.rows || 1;
      const colCount = section.seatsPerRow || 10;
      const startLabel = (section.startLabel || 'A').toUpperCase();

      // Sections rotated ~90°/270° appear sideways on screen: their lettered
      // rows run vertically. Transpose the labels so on-screen horizontal
      // lines get the letters and seats get the numbers — the classic reading.
      const rot = section.rotation || 0;
      const transposed = (((Math.round(rot / 90) % 4) + 4) % 4) % 2 === 1;

      // Honour the designer's start letter, but push past it when it would
      // collide with rows another section of this tier already claimed.
      const letteredCount = transposed ? colCount : rowCount;
      const requested = Math.max(0, startLabel.charCodeAt(0) - 65);
      const base = Math.max(requested, nextRowIndex.get(ticket.id) ?? 0);
      nextRowIndex.set(ticket.id, base + letteredCount);

      for (let r = 0; r < rowCount; r++) {
        for (let c = 0; c < colCount; c++) {
          const label = transposed
            ? `${this.rowName(base + c)}${r + 1}`
            : `${this.rowName(base + r)}${c + 1}`;
          seats.push(
            this.seatsRepo.create({
              row: r,
              col: c,
              label,
              status: 'AVAILABLE',
              // Reference by id only: passing the loaded entity (with its stale
              // `seats` relation) makes a later save() unlink the new seats.
              ticket: { id: ticket.id } as Ticket,
            }),
          );
        }
      }

      await this.seatsRepo.save(seats);
      seatCountPerTicket.set(
        ticket.id,
        (seatCountPerTicket.get(ticket.id) ?? 0) + seats.length,
      );
      totalCreated += seats.length;
    }

    // Sync quantity with a column-only update — save() on a ticket entity that
    // was loaded with its seats relation would NULL out the new seats' FKs.
    for (const [ticketId, count] of seatCountPerTicket) {
      await this.ticketsRepo.update(ticketId, { quantity: count });
    }

    return { message: `Đã tạo ${totalCreated} ghế.`, total: totalCreated };
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /**
   * Parse a date the client sent. The admin UI sends full ISO instants, so a
   * value that doesn't parse is a bug worth surfacing — `new Date(null)` would
   * otherwise store 1970 without a word.
   */
  private parseDate(value: unknown, field: string): Date {
    const d = new Date(value as string);
    if (!value || Number.isNaN(d.getTime())) {
      throw new BadRequestException(`${field} không hợp lệ.`);
    }
    return d;
  }

  /**
   * Row name for a 0-based row index: A…Z, then AA, AB, … Doing this with a
   * bare `String.fromCharCode(65 + i)` broke past row 26 and emitted junk like
   * "|1" or "~3", because the code point ran off the end of the alphabet.
   */
  private rowName(index: number): string {
    let n = Math.max(0, index);
    let out = '';
    do {
      out = String.fromCharCode(65 + (n % 26)) + out;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return out;
  }

  private async generateSeats(
    ticket: Ticket,
    rowOffset = 0,
    m: EntityManager = this.seatsRepo.manager,
  ): Promise<number> {
    const qty = ticket.quantity;
    if (qty <= 0) return 0;

    const colsPerType: Record<string, number> = {
      SVIP: 8,
      VIP: 10,
      Premium: 12,
      Standard: 14,
      Economy: 16,
    };
    const cols =
      colsPerType[ticket.type] || Math.min(Math.ceil(Math.sqrt(qty * 2)), 16);
    const rows = Math.ceil(qty / cols);

    const seats: Seat[] = [];
    let remaining = qty;

    for (let r = 1; r <= rows && remaining > 0; r++) {
      const globalRow = rowOffset + r;
      const seatsInRow = Math.min(cols, remaining);
      for (let c = 1; c <= seatsInRow; c++) {
        seats.push(
          this.seatsRepo.create({
            row: globalRow,
            col: c,
            label: `${this.rowName(globalRow - 1)}${c}`,
            status: 'AVAILABLE',
            ticket: { id: ticket.id } as Ticket,
          }),
        );
        remaining--;
      }
    }

    await m.save(seats);
    return rows;
  }

  // ─── Venues ───────────────────────────────────────────────────────────────

  async getVenues() {
    return this.venuesRepo.find({ order: { name: 'ASC' } });
  }

  async getVenue(id: number) {
    const venue = await this.venuesRepo.findOne({ where: { id } });
    if (!venue) throw new NotFoundException('Địa điểm không tồn tại.');
    return venue;
  }

  async createVenue(data: {
    name: string;
    address?: string;
    capacity?: number;
  }) {
    const venue = this.venuesRepo.create({
      name: data.name,
      address: data.address,
      capacity: data.capacity,
    });
    return this.venuesRepo.save(venue);
  }

  async updateVenue(
    id: number,
    data: { name?: string; address?: string; capacity?: number },
  ) {
    const venue = await this.venuesRepo.findOne({ where: { id } });
    if (!venue) throw new NotFoundException('Địa điểm không tồn tại.');
    if (data.name !== undefined) venue.name = data.name;
    if (data.address !== undefined) venue.address = data.address;
    if (data.capacity !== undefined) venue.capacity = data.capacity;
    return this.venuesRepo.save(venue);
  }

  async deleteVenue(id: number) {
    const venue = await this.venuesRepo.findOne({ where: { id } });
    if (!venue) throw new NotFoundException('Địa điểm không tồn tại.');
    await this.eventsRepo.update({ venueId: id }, { venueId: null });
    await this.venuesRepo.remove(venue);
    return { message: 'Đã xóa địa điểm.' };
  }

  async saveVenueLayout(id: number, layout: SeatLayout) {
    const venue = await this.venuesRepo.findOne({ where: { id } });
    if (!venue) throw new NotFoundException('Địa điểm không tồn tại.');
    venue.layout = layout;
    await this.venuesRepo.save(venue);
    return { message: 'Đã lưu layout.' };
  }
}
