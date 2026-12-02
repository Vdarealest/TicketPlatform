'use client';

import { useState } from 'react';
import { Ticket } from '@/lib/types';
import { formatCurrencyVND, displayTierName } from '@/lib/format';
import { useTranslation, fmt } from '@/lib/i18n';

interface GaTierRowProps {
  ticket: Ticket;
  color: string;
  /** What can still be bought. */
  available: number;
  /** Tickets of this tier in the basket (0 when another tier is picked). */
  quantity: number;
  /** Most that can be booked at once. */
  max: number;
  onChange: (quantity: number) => void;
}

/** A standing-ticket tier: what it includes, its price, and how many to buy. */
export default function GaTierRow({ ticket, color, available, quantity, max, onChange }: GaTierRowProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const soldOut = available <= 0;
  const limit = Math.min(max, available);
  const description = ticket.description?.trim();
  const long = !!description && description.length > 140;
  const name = displayTierName(ticket.type);

  return (
    <div
      className={`gat ${quantity > 0 ? 'gat--picked' : ''} ${soldOut ? 'gat--out' : ''}`}
      style={{ '--tier': color } as React.CSSProperties}
    >
      <div className="gat__head">
        <span className="gat__bar" />
        <span className="gat__name">{name}</span>
        {!soldOut && available <= 10 && <span className="gat__low">{fmt(t.ttc_low_stock, { n: available })}</span>}
      </div>
      {description && <p className={`gat__desc ${open ? 'gat__desc--open' : ''}`}>{description}</p>}
      {long && (
        <button type="button" className="gat__more" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? t.ttc_see_less : t.ttc_see_all}
        </button>
      )}
      <div className="gat__foot">
        <span className="gat__price">{formatCurrencyVND(ticket.price)}</span>
        {soldOut ? (
          <span className="gat__soldout">{t.ttc_sold_out}</span>
        ) : (
          <div className="gat__qty" role="group" aria-label={`${name}: ${t.ts_ga_quantity}`}>
            <button type="button" onClick={() => onChange(quantity - 1)} disabled={quantity <= 0} aria-label={t.ts_decrease}>−</button>
            <output aria-live="polite">{quantity}</output>
            <button type="button" onClick={() => onChange(quantity + 1)} disabled={quantity >= limit} aria-label={t.ts_increase}>+</button>
          </div>
        )}
      </div>
    </div>
  );
}
