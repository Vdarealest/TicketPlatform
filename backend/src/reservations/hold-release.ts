import { EntityManager } from 'typeorm';
import { Reservation } from './entities/reservation.entity';
import { Ticket } from '../tickets/entities/ticket.entity';
import { Seat } from '../tickets/entities/seat.entity';

/** What a released hold gave back, for the realtime update. */
export interface ReleasedHold {
  eventId: number | null;
  ticketId: number;
  /** Tickets left in the tier after the release. */
  quantity: number;
  seatId: number | null;
}

/**
 * Ends a hold (expiry or the buyer cancelling) and gives its ticket back.
 *
 * Safe against the two races a hold is in:
 * - a payment confirming the same reservation at the same moment: the status
 *   only changes if it is still HOLD, so exactly one of the two wins;
 * - other buyers changing the tier's stock: the count is added in SQL
 *   (quantity = quantity + 1), never written back from a stale read.
 *
 * Returns null when the hold was no longer HOLD (already paid, expired or
 * cancelled): nothing is given back twice.
 */
export async function releaseHold(
  m: EntityManager,
  reservation: Pick<Reservation, 'id' | 'ticket' | 'seat'>,
): Promise<ReleasedHold | null> {
  const ended = await m.update(
    Reservation,
    { id: reservation.id, status: 'HOLD' },
    { status: 'EXPIRED' },
  );
  if (!ended.affected) return null;

  const ticketId = reservation.ticket.id;
  await m.increment(Ticket, { id: ticketId }, 'quantity', 1);
  if (reservation.seat) {
    await m.update(
      Seat,
      { id: reservation.seat.id, status: 'HELD' },
      { status: 'AVAILABLE' },
    );
  }
  const ticket = await m.findOne(Ticket, {
    where: { id: ticketId },
    relations: ['event'],
  });
  return {
    eventId: ticket?.event?.id ?? reservation.ticket.event?.id ?? null,
    ticketId,
    quantity: ticket?.quantity ?? 0,
    seatId: reservation.seat?.id ?? null,
  };
}
