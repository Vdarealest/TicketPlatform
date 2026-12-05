'use client';

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import api from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import ReviewDialog, { type MyReview } from '@/components/reviews/ReviewDialog';

// ─── helpers ─────────────────────────────────────────────────────────────────

function decodeJwt(token: string) {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch { return null; }
}

function fmtDateTime(dateStr: string) {
  try {
    return new Date(dateStr).toLocaleDateString('vi-VN', {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch { return '—'; }
}

function fmtPrice(n: number) {
  return n.toLocaleString('vi-VN') + '₫';
}

function fmtRef(id: number) {
  return '#' + String(id).padStart(5, '0');
}

// ─── status config ────────────────────────────────────────────────────────────

function getStatusCfg(status: string, t: ReturnType<typeof useTranslation>['t']) {
  const map: Record<string, { label: string; color: string; cls: string }> = {
    HOLD:      { label: t.status_hold,      color: '#f59e0b', cls: 'tk-badge--hold' },
    CONFIRMED: { label: t.status_confirmed, color: '#10b981', cls: 'tk-badge--confirmed' },
    PAID:      { label: t.status_paid,      color: '#10b981', cls: 'tk-badge--confirmed' },
    EXPIRED:   { label: t.status_expired,   color: '#52525b', cls: 'tk-badge--expired' },
    CANCELLED: { label: t.status_cancelled, color: '#52525b', cls: 'tk-badge--expired' },
  };
  return map[status] ?? { label: status, color: '#52525b', cls: 'tk-badge--expired' };
}

// ─── types ────────────────────────────────────────────────────────────────────

interface Reservation {
  id: number;
  status: string;
  createdAt: string;
  expiresAt: string;
  confirmationCode: string | null;
  seat?: { id: number; label: string } | null;
  ticket: {
    id: number;
    type: string;
    price: number;
    event: {
      id: number;
      title: string;
      location: string;
      startTime: string;
      endTime: string;
      bannerUrl: string;
    };
  };
}

// ─── filter ───────────────────────────────────────────────────────────────────

// Only purchased tickets are shown here. HOLD/EXPIRED/CANCELLED are excluded.
const PURCHASED = ['CONFIRMED', 'PAID'];

type FilterKey = 'active' | 'history';

const FILTER_KEYS: { key: FilterKey; tKey: 'mt_tab_active' | 'mt_tab_history' }[] = [
  { key: 'active',  tKey: 'mt_tab_active' },
  { key: 'history', tKey: 'mt_tab_history' },
];

const isOver = (r: Reservation) => {
  const end = r.ticket?.event?.endTime;
  return !!end && new Date(end).getTime() <= Date.now();
};

function applyFilter(list: Reservation[], f: FilterKey) {
  const purchased = list.filter(r => PURCHASED.includes(r.status));
  const now = Date.now();
  if (f === 'active') {
    // event hasn't ended yet (or no endTime info)
    return purchased.filter(r => {
      const end = r.ticket?.event?.endTime;
      return !end || new Date(end).getTime() > now;
    });
  }
  // history: event has already ended
  return purchased.filter(r => {
    const end = r.ticket?.event?.endTime;
    return !!end && new Date(end).getTime() <= now;
  });
}

// ─── QR code component ──────────────────────────────────────────────────────

function TicketQr({ code }: { code: string | null }) {
  if (!code) {
    return (
      <svg className="tk-qr-svg" viewBox="0 0 44 44" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="2"  y="2"  width="16" height="16" rx="2" stroke="currentColor" strokeWidth="1.5"/>
        <rect x="6"  y="6"  width="8"  height="8"  fill="currentColor"/>
        <rect x="26" y="2"  width="16" height="16" rx="2" stroke="currentColor" strokeWidth="1.5"/>
        <rect x="30" y="6"  width="8"  height="8"  fill="currentColor"/>
        <rect x="2"  y="26" width="16" height="16" rx="2" stroke="currentColor" strokeWidth="1.5"/>
        <rect x="6"  y="30" width="8"  height="8"  fill="currentColor"/>
        <rect x="26" y="26" width="4"  height="4"  fill="currentColor"/>
        <rect x="32" y="26" width="4"  height="4"  fill="currentColor"/>
        <rect x="38" y="26" width="4"  height="4"  fill="currentColor"/>
        <rect x="26" y="32" width="4"  height="4"  fill="currentColor"/>
        <rect x="38" y="32" width="4"  height="4"  fill="currentColor"/>
        <rect x="26" y="38" width="4"  height="4"  fill="currentColor"/>
        <rect x="32" y="38" width="4"  height="4"  fill="currentColor"/>
      </svg>
    );
  }
  return (
    // Dark on white with a quiet border, whatever the theme: scanners
    // need the contrast.
    <QRCodeSVG
      value={code}
      size={72}
      level="M"
      bgColor="#ffffff"
      fgColor="#111111"
      marginSize={2}
      className="tk-qr-svg"
    />
  );
}

/** The QR at full size, to show at the gate. */
function QrViewer({ code, title, seat, type, onClose }: {
  code: string; title: string; seat?: string; type: string; onClose: () => void;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // On <body>: inside the ticket card it was clipped by the card's box.
  return createPortal(
    <div className="tk-qrview" role="dialog" aria-modal="true" aria-label={t.mt_qr_title} onClick={onClose}>
      <div className="tk-qrview__card" onClick={(e) => e.stopPropagation()}>
        <p className="tk-qrview__title">{title}</p>
        <p className="tk-qrview__sub">{type}{seat ? ` · ${t.mt_seat} ${seat}` : ''}</p>
        <QRCodeSVG value={code} size={240} level="M" bgColor="#ffffff" fgColor="#111111" marginSize={2} className="tk-qrview__qr" />
        <p className="tk-qrview__code">{code}</p>
        <p className="tk-qrview__hint">{t.mt_qr_hint}</p>
        <button type="button" className="tk-qrview__close" onClick={onClose} autoFocus>{t.mt_qr_close}</button>
      </div>
    </div>,
    document.body,
  );
}

// ─── ticket card ─────────────────────────────────────────────────────────────

/**
 * Under a ticket to an event that is over: write a review, or see and change
 * the one already written. undefined while it is being looked up.
 */
function ReviewRow({ review, onOpen }: { review: MyReview | null | undefined; onOpen: () => void }) {
  const { t } = useTranslation();
  if (review === undefined) return null;
  if (!review) {
    return (
      <button type="button" className="tk-review tk-review--new" onClick={onOpen}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 1.8l1.8 3.7 4 .6-2.9 2.8.7 4L8 11l-3.6 1.9.7-4L2.2 6.1l4-.6L8 1.8z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
        </svg>
        {t.mt_review_write}
      </button>
    );
  }
  const note = review.status === 'PENDING' ? t.mt_review_pending : review.status === 'REJECTED' ? t.mt_review_rejected : null;
  return (
    <div className="tk-review">
      <span className="tk-review__stars" aria-label={`${review.rating} / 5`}>
        {'★'.repeat(review.rating)}<span>{'★'.repeat(5 - review.rating)}</span>
      </span>
      <span className="tk-review__text">{note ?? t.mt_review_done}</span>
      <button type="button" className="tk-review__edit" onClick={onOpen}>{t.edp_review_edit}</button>
    </div>
  );
}

function TicketCard({ r, review, onReview }: {
  r: Reservation;
  review?: MyReview | null;
  onReview?: () => void;
}) {
  const { t } = useTranslation();
  const s = getStatusCfg(r.status, t);
  const isExpired = ['EXPIRED', 'CANCELLED'].includes(r.status);
  const eventTitle = r.ticket?.event?.title ?? t.event;
  const location   = r.ticket?.event?.location ?? '—';
  const startTime  = r.ticket?.event?.startTime ?? r.createdAt;
  const price      = r.ticket?.price ?? 0;
  const type       = r.ticket?.type ?? '—';
  const seatLabel  = r.seat?.label;
  const [qrOpen, setQrOpen] = useState(false);

  return (
    <article className={`tk-card${isExpired ? ' tk-card--expired' : ''}`}>
      {/* colored left accent bar */}
      <div className="tk-accent" style={{ background: s.color }} />

      {/* main body */}
      <div className="tk-body">
        <h2 className="tk-event-title">
          {r.ticket?.event?.id ? (
            // The event page shows its details and, once it is over, everyone's reviews.
            <Link href={`/events/${r.ticket.event.id}`} className="tk-event-link">{eventTitle}</Link>
          ) : eventTitle}
        </h2>

        <div className="tk-meta-row">
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="1.5" y="2.5" width="13" height="12" rx="2" stroke="currentColor" strokeWidth="1.3"/>
            <path d="M5 1v3M11 1v3M1.5 6.5h13" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
          </svg>
          <span>{fmtDateTime(startTime)}</span>
        </div>

        <div className="tk-meta-row">
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 1.5A4.5 4.5 0 0 1 12.5 6c0 3-4.5 8.5-4.5 8.5S3.5 9 3.5 6A4.5 4.5 0 0 1 8 1.5z" stroke="currentColor" strokeWidth="1.3"/>
            <circle cx="8" cy="6" r="1.5" stroke="currentColor" strokeWidth="1.3"/>
          </svg>
          <span>{location}</span>
        </div>

        <div className="tk-bottom-row">
          <span className="tk-ref">{fmtRef(r.id)}</span>
          <span className="tk-type-pill">{type}</span>
          {seatLabel && <span className="tk-type-pill" style={{ background: '#fef2f2', color: '#e02020' }}>{t.mt_seat} {seatLabel}</span>}
        </div>

        {onReview && <ReviewRow review={review} onOpen={onReview} />}
      </div>

      {/* dashed divider + punch holes */}
      <div className="tk-divider" role="presentation">
        <div className="tk-punch tk-punch--top" />
        <div className="tk-punch tk-punch--bot" />
      </div>

      {/* stub */}
      <div className="tk-stub">
        <span className="tk-stub-logo">Vietix</span>
        <div className="tk-price">{fmtPrice(price)}</div>
        <span className={`tk-badge ${s.cls}`}>{s.label}</span>
        {r.confirmationCode && !isExpired ? (
          <button type="button" className="tk-qr-wrap tk-qr-wrap--btn" onClick={() => setQrOpen(true)} aria-label={t.mt_qr_open}>
            <TicketQr code={r.confirmationCode} />
          </button>
        ) : (
          <div className="tk-qr-wrap">
            <TicketQr code={r.confirmationCode} />
          </div>
        )}
        {qrOpen && r.confirmationCode && (
          <QrViewer code={r.confirmationCode} title={eventTitle} seat={seatLabel} type={type} onClose={() => setQrOpen(false)} />
        )}
        {r.confirmationCode && (
          <p style={{ margin: '4px 0 0', fontSize: 9, color: '#9ca3af', fontFamily: 'monospace', textAlign: 'center', wordBreak: 'break-all' }}>
            {r.confirmationCode}
          </p>
        )}
      </div>
    </article>
  );
}

// ─── skeleton card ────────────────────────────────────────────────────────────

function SkeletonCard() {
  return <div className="mt-sk-card" aria-hidden="true" />;
}

// ─── page ─────────────────────────────────────────────────────────────────────

export default function MyTicketsPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterKey>('active');
  // The buyer's review of each event that is over, by event id.
  const [reviews, setReviews] = useState<Record<number, MyReview | null>>({});
  const [reviewing, setReviewing] = useState<Reservation['ticket']['event'] | null>(null);

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) { router.replace('/login'); return; }
    if (!decodeJwt(token)?.email) { router.replace('/login'); return; }

    api.get('/reservations/my', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => {
        if (Array.isArray(r.data)) setReservations(r.data);
        // The event page links here to review: open on past events.
        if (new URLSearchParams(window.location.search).get('tab') === 'history') setFilter('history');
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [router]);

  // Events gone to (paid for, now over) are the ones that can be reviewed.
  const pastEventIds = useMemo(
    () => [...new Set(
      reservations
        .filter((r) => PURCHASED.includes(r.status) && isOver(r))
        .map((r) => r.ticket.event.id),
    )],
    [reservations],
  );

  useEffect(() => {
    if (!pastEventIds.length) return;
    let cancelled = false;
    Promise.all(pastEventIds.map(async (id) => {
      try {
        const res = await api.get(`/reviews/event/${id}`);
        return [id, (res.data?.mine ?? null) as MyReview | null] as const;
      } catch {
        return null;
      }
    })).then((found) => {
      if (cancelled) return;
      setReviews(Object.fromEntries(found.filter((f) => f !== null)));
    });
    return () => { cancelled = true; };
  }, [pastEventIds]);

  const visible = useMemo(() => applyFilter(reservations, filter), [reservations, filter]);

  return (
    <div className="mt-root">
      <div className="mt-wrap">

        {/* header */}
        <div className="mt-header">
          <Link href="/profile" className="mt-back">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M10 3L5 8l5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            {t.mt_profile}
          </Link>
          <h1 className="mt-title">
            {t.mt_title}
            {!loading && (
              <span className="mt-count">
                {reservations.filter(r => PURCHASED.includes(r.status)).length}
              </span>
            )}
          </h1>
        </div>

        {/* filter tabs */}
        <div className="mt-tabs" role="tablist" aria-label={t.mt_filter}>
          {FILTER_KEYS.map(f => {
            const count = applyFilter(reservations, f.key).length;
            return (
              <button
                key={f.key}
                role="tab"
                aria-selected={filter === f.key}
                className={`mt-tab${filter === f.key ? ' mt-tab--active' : ''}`}
                onClick={() => setFilter(f.key)}
              >
                {t[f.tKey]}
                {!loading && (
                  <span className="mt-tab-count">{count}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* content */}
        {loading ? (
          <div className="mt-list">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : visible.length === 0 ? (
          <div className="mt-empty">
            <svg width="52" height="52" viewBox="0 0 52 52" fill="none" aria-hidden="true">
              <rect x="4" y="14" width="44" height="30" rx="4" stroke="#2e2f3a" strokeWidth="2"/>
              <path d="M4 22h44" stroke="#2e2f3a" strokeWidth="2"/>
              <circle cx="13" cy="18" r="2" fill="#2e2f3a"/>
              <circle cx="21" cy="18" r="2" fill="#2e2f3a"/>
              <path d="M20 35c0-3.314 2.686-6 6-6s6 2.686 6 6" stroke="#2e2f3a" strokeWidth="2" strokeLinecap="round"/>
              <circle cx="26" cy="29" r="2" fill="#2e2f3a"/>
            </svg>
            <p className="mt-empty-msg">
              {filter === 'active'
                ? t.mt_empty_active
                : t.mt_empty_history}
            </p>
            <p className="mt-empty-sub">{t.mt_empty_cta}</p>
            <Link href="/events" className="mt-empty-cta">{t.mt_view_events}</Link>
          </div>
        ) : (
          <div className="mt-list">
            {visible.map(r => (
              <TicketCard
                key={r.id}
                r={r}
                review={reviews[r.ticket.event.id]}
                onReview={isOver(r) ? () => setReviewing(r.ticket.event) : undefined}
              />
            ))}
          </div>
        )}

        {reviewing && (
          <ReviewDialog
            eventId={reviewing.id}
            eventTitle={reviewing.title}
            mine={reviews[reviewing.id] ?? null}
            onClose={() => setReviewing(null)}
            onSaved={(rv) => setReviews((all) => ({ ...all, [reviewing.id]: rv }))}
          />
        )}

      </div>
    </div>
  );
}
