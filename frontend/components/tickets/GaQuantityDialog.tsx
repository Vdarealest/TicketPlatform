'use client';

import { ReactNode, useEffect, useRef } from 'react';
import { EventDetail, Ticket } from '@/lib/types';
import { formatCurrencyVND, displayTierName } from '@/lib/format';
import { cdnImage } from '@/lib/image';
import { useTranslation, fmt } from '@/lib/i18n';
import SelectionTimer from './SelectionTimer';

interface GaQuantityDialogProps {
  event: EventDetail;
  ticket: Ticket;
  color: string;
  /** What can still be bought of this tier. */
  available: number;
  /** Most that can be booked at once. */
  max: number;
  quantity: number;
  onQuantity: (quantity: number) => void;
  /** Same end as the hourglass in the corner. */
  timerEnd: number;
  /** The guest e-mail field, for buyers who are not logged in. */
  guestField?: ReactNode;
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onContinue: () => void;
}

/**
 * Standing tickets: once a tier is picked, how many, what it comes to, and on
 * to checkout. The time left to choose runs across the top.
 */
export default function GaQuantityDialog({
  event, ticket, color, available, max, quantity, onQuantity, timerEnd,
  guestField, error, busy, onClose, onContinue,
}: GaQuantityDialogProps) {
  const { t, lang } = useTranslation();
  const boxRef = useRef<HTMLDivElement>(null);
  const limit = Math.max(0, Math.min(max, available));
  const name = displayTierName(ticket.type);
  const when = event.startTime
    ? new Date(event.startTime).toLocaleString(lang === 'en' ? 'en-GB' : 'vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric',
    })
    : null;

  // Escape closes; the page behind stays put while the dialog is open.
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) close.current(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    boxRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [busy]);

  return (
    <div className="gqd" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div
        ref={boxRef}
        className="gqd__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gqd-title"
        tabIndex={-1}
        style={{ '--tier': color } as React.CSSProperties}
      >
        <div className="gqd__head">
          <h2 id="gqd-title">{t.ts_qty_title}</h2>
          <button type="button" className="gqd__close" onClick={onClose} disabled={busy} aria-label={t.close}>
            <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
        </div>

        <SelectionTimer endsAt={timerEnd} variant="band" />

        <div className="gqd__body">
          <div className="gqd__event">
            <img src={cdnImage(event.bannerUrl, 320)} alt="" className="gqd__event-img" />
            <div className="gqd__event-info">
              <strong>{event.title}</strong>
              {when && (
                <span>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="1" y="2" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.4"/><path d="M1 6h14" stroke="currentColor" strokeWidth="1.4"/><path d="M5 1v2M11 1v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>
                  {when}
                </span>
              )}
              {event.location && (
                <span>
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1C4.79 1 3 2.79 3 5c0 3.25 4 8 4 8s4-4.75 4-8c0-2.21-1.79-4-4-4z" stroke="currentColor" strokeWidth="1.4"/><circle cx="7" cy="5" r="1.2" fill="currentColor"/></svg>
                  {event.location}
                </span>
              )}
            </div>
          </div>

          <div className="gqd__tier">
            <div className="gqd__tier-name">
              <span className="gqd__tier-bar" />
              {name}
            </div>
            {ticket.description?.trim() && <p className="gqd__tier-desc">{ticket.description.trim()}</p>}
            <div className="gqd__tier-foot">
              <strong className="gqd__price">{formatCurrencyVND(ticket.price)}</strong>
              <div className="gqd__qty" role="group" aria-label={`${name}: ${t.ts_ga_quantity}`}>
                <button type="button" onClick={() => onQuantity(quantity - 1)} disabled={busy || quantity <= 1} aria-label={t.ts_decrease}>−</button>
                <output aria-live="polite">{quantity}</output>
                <button type="button" onClick={() => onQuantity(quantity + 1)} disabled={busy || quantity >= limit} aria-label={t.ts_increase}>+</button>
              </div>
            </div>
            <p className="gqd__limit">{fmt(t.ts_ga_limit, { max: limit, left: available })}</p>
          </div>

          {guestField}
          {error && <p className="gqd__error" role="alert">{error}</p>}
        </div>

        <div className="gqd__foot">
          <strong className="gqd__total">{formatCurrencyVND(ticket.price * quantity)}</strong>
          <button type="button" className="gqd__go" onClick={onContinue} disabled={busy || quantity < 1 || limit < 1}>
            {busy ? <><span className="tsp-btn-spinner" /> {t.co_processing}</> : <>
              {t.ts_continue}
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </>}
          </button>
        </div>
      </div>
    </div>
  );
}
