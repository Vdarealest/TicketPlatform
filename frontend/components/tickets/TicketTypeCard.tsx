'use client';

import { Ticket } from '@/lib/types';
import { formatCurrencyVND, displayTierName } from '@/lib/format';
import { getZoneColor } from './SeatMap';
import { useTranslation, fmt } from '@/lib/i18n';

interface TicketTypeCardProps {
  ticket: Ticket;
  selected: boolean;
  index: number;
  /** Colour of this tier's zone on the seat map, so both agree. Falls back to
   *  the generated palette for events drawn without a layout. */
  color?: string;
  /** What can still be bought (see lib/ticketAvailability). */
  available: number;
  /** False for a seated tier with no seats to pick yet. */
  released: boolean;
  onSelect: (ticket: Ticket) => void;
}

export default function TicketTypeCard({ ticket, selected, index, color: zoneColor, available, released, onSelect }: TicketTypeCardProps) {
  const { t } = useTranslation();
  const soldOut = available <= 0;
  const disabled = soldOut || !released;
  const lowStock = !soldOut && available <= 10;
  const color = zoneColor ?? getZoneColor(ticket.type, index).color;

  return (
    <button
      type="button"
      onClick={() => !disabled && onSelect(ticket)}
      disabled={disabled}
      aria-pressed={selected}
      className={`ttc ${selected ? 'ttc--selected' : ''} ${disabled ? 'ttc--disabled' : ''}`}
      style={
        // Only the zone colour is dynamic; the surface stays theme-driven so a
        // selected row reads the same in light and dark mode.
        selected
          ? { borderColor: color, boxShadow: `0 0 0 4px ${color}1f` }
          : undefined
      }
    >
      <span className="ttc__dot" style={{ background: color }} />

      <span className="ttc__text">
        <span className="ttc__name">{displayTierName(ticket.type)}</span>
        <span className={`ttc__qty ${lowStock ? 'ttc__qty--low' : ''} ${disabled ? 'ttc__qty--out' : ''}`}>
          {!released
            ? t.ttc_not_released
            : soldOut
              ? t.ttc_sold_out
              : fmt(lowStock ? t.ttc_low_stock : t.ttc_left, { n: available })}
        </span>
      </span>

      <span className="ttc__price" style={selected ? { color } : undefined}>
        {formatCurrencyVND(ticket.price)}
      </span>

      <span
        className="ttc__radio"
        style={selected ? { borderColor: color, background: color } : undefined}
      >
        {selected && (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M2 6l3 3 5-6" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
    </button>
  );
}
