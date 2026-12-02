'use client';

import { useState } from 'react';
import { Ticket } from '@/lib/types';
import { formatCurrencyVND, displayTierName } from '@/lib/format';
import { getZoneColor } from './SeatMap';
import { useTranslation, fmt } from '@/lib/i18n';

interface TicketTypeCardProps {
  ticket: Ticket;
  selected: boolean;
  index: number;
  /** Colour of this tier's seats on the map, so both agree. Falls back to
   *  the generated palette for events drawn without a layout. */
  color?: string;
  /** What can still be bought (see lib/ticketAvailability). */
  available: number;
  /** False for a seated tier with no seats to pick yet. */
  released: boolean;
  onSelect: (ticket: Ticket) => void;
}

/** One tier across the top of the booking page: name, price, what it includes. */
export default function TicketTypeCard({ ticket, selected, index, color: zoneColor, available, released, onSelect }: TicketTypeCardProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const soldOut = available <= 0;
  const disabled = soldOut || !released;
  const lowStock = !soldOut && available <= 10;
  const color = zoneColor ?? getZoneColor(ticket.type, index).color;
  const description = ticket.description?.trim();
  // Roughly three lines of the card; shorter text needs no toggle.
  const long = !!description && description.length > 110;

  return (
    <div
      className={`ttc ${selected ? 'ttc--selected' : ''} ${disabled ? 'ttc--disabled' : ''}`}
      style={{ '--tier': color } as React.CSSProperties}
    >
      <button
        type="button"
        className="ttc__pick"
        onClick={() => !disabled && onSelect(ticket)}
        disabled={disabled}
        aria-pressed={selected}
      >
        <span className="ttc__head">
          <span className="ttc__bar" />
          <span className="ttc__name">{displayTierName(ticket.type)}</span>
          <span className="ttc__price">{formatCurrencyVND(ticket.price)}</span>
        </span>
        <span className={`ttc__qty ${lowStock ? 'ttc__qty--low' : ''} ${disabled ? 'ttc__qty--out' : ''}`}>
          {!released
            ? t.ttc_not_released
            : soldOut
              ? t.ttc_sold_out
              : fmt(lowStock ? t.ttc_low_stock : t.ttc_left, { n: available })}
        </span>
      </button>
      {description && (
        <p className={`ttc__desc ${open ? 'ttc__desc--open' : ''}`}>
          {description}
        </p>
      )}
      {long && (
        <button type="button" className="ttc__more" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? t.ttc_see_less : t.ttc_see_all}
        </button>
      )}
    </div>
  );
}
