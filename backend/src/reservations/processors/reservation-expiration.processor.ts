import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource, LessThan } from 'typeorm';

import { Reservation } from '../entities/reservation.entity';
import { releaseHold, ReleasedHold } from '../hold-release';
import { TicketGateway } from '../../websocket/gateways/ticket.gateway';

/** How often overdue holds are looked for, besides their own expiry job. */
const SWEEP_MS = 60_000;
/** Leeway for the expiry job, which normally runs right on time. */
const SWEEP_GRACE_MS = 30_000;

@Processor('reservation-expiration')
export class ReservationExpirationProcessor
  extends WorkerHost
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ReservationExpirationProcessor.name);
  private sweeper?: NodeJS.Timeout;

  constructor(
    private dataSource: DataSource,
    private ticketGateway: TicketGateway,
  ) {
    super();
  }

  /** The delayed job queued when the hold was made. */
  async process(job: Job<{ reservationId: number }>): Promise<void> {
    await this.expire(job.data.reservationId);
  }

  /**
   * A hold whose job was lost (Redis restarted without its data, a deploy
   * mid-way) would keep its seat forever; this catches it a minute later.
   */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.sweeper = setInterval(() => void this.sweep(), SWEEP_MS);
    this.sweeper.unref();
    void this.sweep();
  }

  onModuleDestroy() {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  async sweep(): Promise<number> {
    try {
      const overdue = await this.dataSource.getRepository(Reservation).find({
        select: { id: true },
        where: {
          status: 'HOLD',
          expiresAt: LessThan(new Date(Date.now() - SWEEP_GRACE_MS)),
        },
        take: 200,
      });
      let n = 0;
      for (const r of overdue) if (await this.expire(r.id)) n++;
      if (n) this.logger.warn(`Released ${n} overdue hold(s) the queue missed`);
      return n;
    } catch (err) {
      this.logger.error('Sweeping overdue holds failed', err as Error);
      return 0;
    }
  }

  /** Ends one hold if it is still HOLD; true if it did. */
  private async expire(reservationId: number): Promise<boolean> {
    const released = await this.dataSource.transaction(async (m) => {
      const reservation = await m.findOne(Reservation, {
        where: { id: reservationId },
        relations: ['ticket', 'ticket.event', 'seat'],
      });
      if (!reservation || reservation.status !== 'HOLD') return null;
      return releaseHold(m, reservation);
    });
    if (!released) return false;
    this.announce(released);
    this.logger.log(`Reservation ${reservationId} expired`);
    return true;
  }

  private announce(r: ReleasedHold) {
    if (!r.eventId) return;
    this.ticketGateway.emitTicketUpdate(
      String(r.eventId),
      r.ticketId,
      r.quantity,
    );
    if (r.seatId) {
      this.ticketGateway.emitSeatUpdate(
        String(r.eventId),
        r.ticketId,
        r.seatId,
        'AVAILABLE',
      );
    }
  }
}
