'use client';

import { Ticket } from '@/lib/types';
import { formatCurrencyVND, displayTierName } from '@/lib/format';
import { useTranslation, fmt } from '@/lib/i18n';

interface GaTierRowProps {
  ticket: Ticket;
  color: string;
  /** What can still be bought. */
  available: number;
  /** This tier is the one in the basket. */
  picked: boolean;
  /** Opens the quantity dialog for this tier. */
  onPick: () => void;
}

/** A standing-ticket tier in the list: what it includes and its price. */
export default function GaTierRow({ ticket, color, available, picked, onPick }: GaTierRowProps) {
  const { t } = useTranslation();
  const soldOut = available <= 0;
  const description = ticket.description?.trim();

  return (
    <button
      type="button"
      className={`gat ${picked ? 'gat--picked' : ''} ${soldOut ? 'gat--out' : ''}`}
      style={{ '--tier': color } as React.CSSProperties}
      onClick={onPick}
      disabled={soldOut}
      aria-haspopup="dialog"
    >
      <span className="gat__head">
        <span className="gat__bar" />
        <span className="gat__name">{displayTierName(ticket.type)}</span>
        <span className="gat__price">{formatCurrencyVND(ticket.price)}</span>
      </span>
      {description && <span className="gat__desc">{description}</span>}
      {soldOut ? (
        <span className="gat__tag gat__tag--out">{t.ttc_sold_out}</span>
      ) : available <= 10 ? (
        <span className="gat__tag">{fmt(t.ttc_low_stock, { n: available })}</span>
      ) : null}
    </button>
  );
}
