'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';

import api, { apiErrorMessage } from '@/lib/api';
import { formatCurrencyVND } from '@/lib/format';
import { cdnImage } from '@/lib/image';
import { useTranslation, fmt, tr } from '@/lib/i18n';
import LeaveGuard from '@/components/tickets/LeaveGuard';

interface ReservationItem {
  id: number;
  status: string;
  expiresAt: string;
  seat: { id: number; label: string } | null;
  ticket: {
    id: number;
    type: string;
    price: number;
    seating?: 'SEATED' | 'GENERAL';
    event: {
      id: number;
      title: string;
      bannerUrl?: string;
      bannerFocusX?: number;
      bannerFocusY?: number;
      location?: string;
      startTime?: string;
    };
  };
}

type PayState = 'idle' | 'loading' | 'success' | 'error';
interface QrData { qrUrl: string; orderId: string; transferNote?: string; amount: number; bankId: string; accountNo: string; accountName: string; }

const formatMMSS = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function BulkCheckoutContent() {
  const { t, lang } = useTranslation();
  const searchParams = useSearchParams();
  const idsParam = searchParams.get('ids') || '';
  const guestToken = searchParams.get('guestToken') || undefined;

  const [reservations, setReservations] = useState<ReservationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [payState, setPayState] = useState<PayState>('idle');
  const [payError, setPayError] = useState<string | null>(null);
  const [qr, setQr] = useState<QrData | null>(null);
  const [confirming, setConfirming] = useState(false);
  // VietQR is the only way to pay. null until the server answers; false
  // when it has neither the SePay webhook nor test mode turned on.
  const [vietqrEnabled, setVietqrEnabled] = useState<boolean | null>(null);
  // Test mode: the buyer confirms with a button. Otherwise the bank webhook
  // confirms and this page polls for the result.
  const [vietqrManual, setVietqrManual] = useState(false);

  const ids = idsParam.split(',').map(Number).filter(Boolean);

  useEffect(() => {
    api.get('/payments/methods')
      .then((res) => {
        setVietqrEnabled(!!res.data?.vietqr);
        setVietqrManual(!!res.data?.vietqrManual);
      })
      .catch(() => setVietqrEnabled(false));
  }, []);

  // Webhook mode: ask every few seconds whether the transfer has arrived.
  useEffect(() => {
    if (!qr || vietqrManual || payState === 'success') return;
    let stopped = false;
    const check = async () => {
      try {
        const res = await api.post('/payments/vietqr/status', { orderId: qr.orderId, guestToken });
        if (stopped) return;
        if (res.data?.status === 'SUCCESS') setPayState('success');
        else if (res.data?.status === 'REFUND_REQUIRED') setPayError(t.co_paid_too_late);
      } catch {
        /* transient; try again on the next tick */
      }
    };
    const timer = setInterval(check, 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [qr, vietqrManual, payState, guestToken, t.co_paid_too_late]);

  useEffect(() => {
    if (!ids.length) { setLoadError('co_no_reservations'); setLoading(false); return; }
    let active = true;
    setLoading(true);
    api.post('/reservations/bulk/details', { ids, guestToken })
      // Seats in reading order: A2 before A10, P5 before P6.
      .then((res: { data: ReservationItem[] }) => {
        if (active) setReservations([...res.data].sort((x, y) =>
          (x.seat?.label ?? '').localeCompare(y.seat?.label ?? '', undefined, { numeric: true }) || x.id - y.id));
      })
      .catch(() => { if (active) setLoadError('co_load_failed'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [idsParam]);

  // Count down to when the server actually releases the seats: the earliest
  // expiry among the held reservations. (It used to continue a timer started
  // on the seat page, which drifted from the real hold and could be edited in
  // the URL.)
  useEffect(() => {
    const held = reservations.filter((r) => r.status === 'HOLD' && r.expiresAt);
    if (!held.length) return;
    const deadline = Math.min(...held.map((r) => new Date(r.expiresAt).getTime()));

    const tick = () => {
      const secs = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      setRemaining(secs);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [reservations]);

  const handlePay = async () => {
    setPayState('loading');
    setPayError(null);
    try {
      // No redirect: fetch the QR and show it on this page.
      const res = await api.post('/payments/vietqr/create', { reservationIds: ids, guestToken });
      setQr(res.data);
      setPayState('idle');
    } catch (err) {
      setPayState('error');
      setPayError(apiErrorMessage(err, t.co_qr_failed));
    }
  };

  // Manual confirm for VietQR (test flow — no bank webhook).
  const handleConfirmVietQR = async () => {
    if (!qr) return;
    setConfirming(true);
    setPayError(null);
    try {
      const res = await api.post('/payments/vietqr/confirm', { orderId: qr.orderId, guestToken });
      if (res.data?.success) {
        setPayState('success');
      } else {
        throw new Error(res.data?.message || t.co_confirm_failed);
      }
    } catch (err) {
      setPayError(apiErrorMessage(err, t.co_confirm_pay_failed));
    } finally {
      setConfirming(false);
    }
  };

  if (loading) return <div className="tsp-loading"><div className="edp-spinner" /><span>{t.loading}</span></div>;

  if (loadError || !reservations.length) {
    return (
      <div className="tsp-error">
        <p>{loadError ? tr(t, loadError) : t.co_not_found}</p>
        <Link href="/" className="tsp-error__link">{t.co_back_home}</Link>
      </div>
    );
  }

  const firstRes = reservations[0];
  const event = firstRes.ticket.event;
  const ticketType = firstRes.ticket.type;
  const unitPrice = firstRes.ticket.price;
  const totalPrice = unitPrice * reservations.length;
  const allHold = reservations.every((r) => r.status === 'HOLD');
  const expired = remaining !== null && remaining <= 0 && allHold;
  const seatLabels = reservations.map((r) => r.seat?.label).filter(Boolean).join(', ');

  const formattedDate = event.startTime
    ? new Date(event.startTime).toLocaleDateString(lang === 'en' ? 'en-US' : 'vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : null;

  // Shown as an 88px thumbnail; 200px stays sharp on 2x screens.
  const bannerSrc = cdnImage(event.bannerUrl, 200);

  return (
    <div className="tsp-root">
      {/* Leaving with seats held asks first. Before a QR is made, leaving lets
          the seats go at once; after, they stay held to the end, since the
          buyer may already have sent the money (a late transfer still
          confirms the order). */}
      <LeaveGuard
        active={allHold && !expired && payState !== 'success'}
        title={t.co_leave_title}
        body={qr ? t.co_leave_body_qr : t.co_leave_body}
        stayLabel={t.co_leave_stay}
        goLabel={qr ? t.co_leave_go_qr : t.co_leave_go}
        onLeave={qr ? undefined : () => api.post('/reservations/bulk/cancel', { ids, guestToken })}
      />
      <div className="tsp-inner checkout-inner" style={{ margin: '0 auto' }}>

        {/* Header */}
        <div className="tsp-header">
          <Link href={`/events/${event.id}/tickets`} className="tsp-back">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M9.5 3L5 8l4.5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
            {reservations.some((r) => r.seat) ? t.co_back_to_seats : t.co_back_to_tickets}
          </Link>
          <div className="tsp-header__main">
            <img
              src={bannerSrc} alt={event.title} className="tsp-header__img"
              style={{ objectPosition: `${event.bannerFocusX ?? 50}% ${event.bannerFocusY ?? 50}%` }}
            />
            <div className="tsp-header__info">
              <h1 className="tsp-title">{event.title}</h1>
              <div className="tsp-header__meta">
                {formattedDate && <span className="tsp-header__meta-item">{formattedDate}</span>}
                {event.location && <span className="tsp-header__meta-item">{event.location}</span>}
              </div>
            </div>
          </div>
        </div>

        {/* Checkout card */}
        <div className="tsp-summary checkout-card" style={{ marginTop: 24 }}>

          {payState === 'success' ? (
            <div style={{ textAlign: 'center', padding: '32px 0' }}>
              <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#ecfdf5', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                <svg width="28" height="28" fill="none" stroke="#10b981" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M5 13l4 4L19 7" /></svg>
              </div>
              <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 6px' }}>{t.co_success_title}</h2>
              <p style={{ fontSize: 14, color: 'var(--text-tertiary)', marginBottom: 20 }}>
                {fmt(t.co_n_of_type, { n: reservations.length, type: ticketType })}{seatLabels ? ` — ${seatLabels}` : ''}
              </p>
              {guestToken && (
                <p style={{ fontSize: 13, color: 'var(--text-tertiary)', marginBottom: 16 }}>
                  {t.co_email_sent}
                </p>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                {!guestToken && (
                  <Link href="/my-tickets" style={{ padding: '10px 20px', borderRadius: 10, background: '#111', color: '#fff', fontSize: 14, fontWeight: 600, textDecoration: 'none' }}>
                    {t.co_view_my_tickets}
                  </Link>
                )}
                <Link href={`/events/${event.id}`} style={{ padding: '10px 20px', borderRadius: 10, border: '1px solid var(--border-input)', background: 'var(--surface-primary)', color: 'var(--text-secondary)', fontSize: 14, fontWeight: 600, textDecoration: 'none' }}>
                  {t.co_back_to_event}
                </Link>
              </div>
            </div>
          ) : expired ? (
            <div className="tsp-alert tsp-alert--error" style={{ textAlign: 'center', padding: '24px 16px' }}>
              <p style={{ fontWeight: 700, marginBottom: 6 }}>{t.co_hold_expired}</p>
              <p>{firstRes.ticket.seating === 'GENERAL' ? t.co_hold_expired_ga : t.co_hold_expired_seated}</p>
              <Link href={`/events/${event.id}/tickets`} className="tsp-alert__link">
                {firstRes.ticket.seating === 'GENERAL' ? t.co_reselect_ga : t.co_reselect_seats}
              </Link>
            </div>
          ) : (
            <>
              <div className="tsp-summary__header" style={{ marginBottom: 4 }}>
                <p className="tsp-summary__label">{t.co_confirm_payment}</p>
              </div>

              {/* Seat list */}
              <div style={{ margin: '12px 0', border: '1px solid var(--border-secondary)', borderRadius: 12, overflow: 'hidden' }}>
                {reservations.map((r, i) => (
                  <div key={r.id} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '10px 16px', borderBottom: i < reservations.length - 1 ? '1px solid var(--border-secondary)' : 'none',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981', flexShrink: 0 }} />
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{r.seat?.label ? fmt(t.co_seat, { label: r.seat.label }) : fmt(t.co_ticket_n, { n: i + 1 })}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-quaternary)' }}>{ticketType}</span>
                    </div>
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{formatCurrencyVND(unitPrice)}</span>
                  </div>
                ))}
              </div>

              <div className="tsp-summary__divider" />

              <div className="tsp-summary__rows">
                <div className="tsp-summary__row">
                  <span>{t.co_quantity}</span>
                  <strong>{fmt(t.co_n_tickets, { n: reservations.length })}</strong>
                </div>
                <div className="tsp-summary__divider" />
                <div className="tsp-summary__row">
                  <span>{t.co_total}</span>
                  <strong className="tsp-summary__price">{formatCurrencyVND(totalPrice)}</strong>
                </div>
              </div>

              {remaining !== null && allHold && (
                <p className="tsp-summary__timer">
                  {firstRes.ticket.seating === 'GENERAL' ? t.co_held_ga : t.co_held_seated} — {t.co_time_left} <strong>{formatMMSS(remaining)}</strong>
                </p>
              )}

              {/* VietQR: the QR shows on this page; the bank webhook (or, in test mode, the buyer) confirms */}
              {qr ? (
                <div style={{ marginTop: 18, textAlign: 'center' }}>
                  <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', margin: '0 0 12px' }}>
                    {t.co_scan_vietqr}
                  </p>
                  <div style={{ display: 'inline-block', padding: 12, background: '#fff', borderRadius: 16, border: '1px solid var(--border-input)' }}>
                    <img src={qr.qrUrl} alt="VietQR" style={{ width: 240, height: 240, display: 'block' }} />
                  </div>
                  <div style={{ margin: '14px 0 4px', fontSize: 13, color: 'var(--text-secondary)' }}>
                    <div>{t.co_amount} <strong style={{ color: 'var(--text-primary)' }}>{formatCurrencyVND(qr.amount)}</strong></div>
                    <div>{t.co_transfer_note} <strong style={{ color: 'var(--text-primary)', fontFamily: 'monospace' }}>{qr.transferNote ?? qr.orderId}</strong></div>
                  </div>

                  {payError && <div className="tsp-alert tsp-alert--error" style={{ marginTop: 12 }}>{payError}</div>}

                  {vietqrManual ? (
                    <button
                      type="button"
                      onClick={handleConfirmVietQR}
                      disabled={confirming}
                      className="tsp-reserve-btn"
                      style={{ background: '#0a8a5f', marginTop: 14 }}
                    >
                      {confirming
                        ? <><span className="tsp-btn-spinner" /> {t.co_confirming}</>
                        : t.co_i_paid}
                    </button>
                  ) : (
                    <p className="tsp-alert" style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
                      <span className="tsp-btn-spinner" style={{ borderColor: 'currentColor', borderRightColor: 'transparent' }} />
                      {t.co_waiting_transfer}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => { setQr(null); setPayError(null); }}
                    disabled={confirming}
                    style={{ marginTop: 10, background: 'none', border: 'none', color: 'var(--text-tertiary)', fontSize: 13, cursor: 'pointer', textDecoration: 'underline' }}
                  >
                    {t.co_qr_back}
                  </button>
                  <p className="tsp-summary__note" style={{ marginTop: 10 }}>
                    {vietqrManual ? t.co_test_mode_note : t.co_keep_note}
                  </p>
                </div>
              ) : (
              <>
              <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', margin: '18px 0 10px' }}>
                {t.co_payment_method}
              </p>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '12px 14px', borderRadius: 12,
                border: '1.5px solid var(--border-input)', background: 'var(--surface-primary)',
              }}>
                <span style={{
                  width: 36, height: 36, borderRadius: 9, flexShrink: 0,
                  background: '#0a8a5f', color: '#fff', fontWeight: 800, fontSize: 14,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  QR
                </span>
                <span style={{ display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>VietQR</span>
                  <span style={{ fontSize: 11.5, color: 'var(--text-quaternary)' }}>{t.co_vietqr_desc}</span>
                </span>
              </div>

              {vietqrEnabled === false && (
                <div className="tsp-alert tsp-alert--error" style={{ marginTop: 14 }}>{t.co_pay_unavailable}</div>
              )}
              {payError && <div className="tsp-alert tsp-alert--error" style={{ marginTop: 14 }}>{payError}</div>}

              <button
                type="button"
                onClick={handlePay}
                disabled={payState === 'loading' || !vietqrEnabled}
                className="tsp-reserve-btn"
                style={{ background: '#0a8a5f', marginTop: 16 }}
              >
                {payState === 'loading'
                  ? <><span className="tsp-btn-spinner" /> {t.co_processing}</>
                  : fmt(t.co_create_vietqr, { amount: formatCurrencyVND(totalPrice) })}
              </button>

              <p className="tsp-summary__note">
                {vietqrManual ? t.co_note_vietqr : t.co_note_vietqr_live}
              </p>
              </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// useSearchParams() opts the tree into client-side rendering, so Next requires
// a Suspense boundary above it or the production build fails at prerender.
export default function BulkCheckoutPage() {
  return (
    <Suspense fallback={null}>
      <BulkCheckoutContent />
    </Suspense>
  );
}
