import type { EventDetail, LayoutSection, Ticket } from './types';

/** The event's drawn seat map sections: its own, else its venue's; null if none. */
export function layoutSections(ev: EventDetail): LayoutSection[] | null {
  if (ev.seatLayout?.sections?.length) return ev.seatLayout.sections;
  if (ev.venue?.layout?.sections?.length) return ev.venue.layout.sections;
  return null;
}

/** Ticket types that own at least one section of the event's drawn map. */
export function mappedTicketIds(ev: EventDetail): Set<number> | null {
  const sections = layoutSections(ev);
  return sections
    ? new Set(sections.map((s) => s.ticketId).filter((id): id is number => id != null))
    : null;
}

export interface TicketAvailability {
  /** How many can still be bought right now. */
  available: number;
  /**
   * False when a seated tier has nothing a buyer could pick: no seats were
   * generated for it, or none of the map's sections is assigned to it.
   * Such a tier is shown but cannot be chosen.
   */
  released: boolean;
}

/**
 * What a buyer can actually get for a ticket type.
 *
 * Standing (GENERAL) tickets are counted by `quantity`. Seated ones are
 * counted from their seats instead: `quantity` is typed in by the admin and
 * says nothing about whether seats exist — a tier with quantity 300 and no
 * generated seats used to show "300 left" while having nothing to sell.
 *
 * @param mappedTicketIds tiers that own at least one section of the seat
 *   map, or null when the event has no drawn map (plain seat grid).
 */
/** Whether any ticket of the event can still be bought: false when all are sold or none released. */
export function hasTicketsLeft(ev: EventDetail): boolean {
  const mapped = mappedTicketIds(ev);
  return (ev.tickets ?? []).some((tk) => {
    const a = ticketAvailability(tk, mapped);
    return a.released && a.available > 0;
  });
}

export function ticketAvailability(
  ticket: Ticket,
  mappedTicketIds: Set<number> | null,
): TicketAvailability {
  if (ticket.seating === 'GENERAL') {
    return { available: Math.max(0, ticket.quantity), released: true };
  }
  const seats = ticket.seats ?? [];
  const onMap = mappedTicketIds ? mappedTicketIds.has(ticket.id) : true;
  if (seats.length === 0 || !onMap) return { available: 0, released: false };
  return {
    available: seats.filter((s) => s.status === 'AVAILABLE').length,
    released: true,
  };
}
