'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import api, { apiErrorMessage } from '../../../lib/api';
import { formatCurrencyVND } from '../../../lib/format';
import { useTranslation, type TranslationKey } from '../../../lib/i18n';

interface OrderLine {
  id: number;
  status: string;
  type: string | null;
  price: number | null;
  seat: string | null;
  confirmationCode: string | null;
}
interface OrderPayment {
  orderId: string;
  provider: string;
  amount: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  bankTranNo: string | null;
  refundNotifiedAt: string | null;
  refundInfoAt: string | null;
}
interface OrderFull {
  id: number;
  status: string;
  createdAt: string;
  expiresAt: string;
  confirmationCode: string | null;
  buyer: { id: number; email: string; name: string | null } | null;
  guestEmail: string | null;
  event: { id: number; title: string; startTime: string; location: string } | null;
  ticket: { id: number; type: string; price: number } | null;
  seat: string | null;
  payments: OrderPayment[];
  lines: OrderLine[];
}

const LINE_KEY: Record<string, TranslationKey> = {
  HOLD: 'ad_st_hold',
  CONFIRMED: 'ad_st_confirmed',
  EXPIRED: 'ad_st_expired',
  CANCELLED: 'ad_st_cancelled',
};
const LINE_CLASS: Record<string, string> = {
  HOLD: 'admin-badge--hold',
  CONFIRMED: 'admin-badge--confirmed',
  EXPIRED: 'admin-badge--expired',
  CANCELLED: 'admin-badge--cancelled',
};
const PAY_KEY: Record<string, TranslationKey> = {
  PENDING: 'ad_od_pay_pending',
  PROCESSING: 'ad_od_pay_pending',
  SUCCESS: 'ad_od_pay_success',
  EXPIRED: 'ad_od_pay_expired',
  FAILED: 'ad_od_pay_failed',
  REFUND_REQUIRED: 'ad_od_pay_refund_required',
  REFUNDED: 'ad_od_pay_refunded',
};
const PAY_CLASS: Record<string, string> = {
  SUCCESS: 'admin-badge--confirmed',
  PENDING: 'admin-badge--hold',
  PROCESSING: 'admin-badge--hold',
  REFUND_REQUIRED: 'admin-badge--cancelled',
};

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('vi-VN') : '—');

/** One order line in full: buyer, ticket, seat, the code on the e-ticket, and how it was paid. */
export default function OrderDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const [order, setOrder] = useState<OrderFull | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.get<OrderFull>(`/admin/orders/${id}`)
      .then((res) => { if (!cancelled) setOrder(res.data); })
      .catch((err) => { if (!cancelled) setError(apiErrorMessage(err, t.ad_load_failed)); });
    return () => { cancelled = true; };
  }, [id, t.ad_load_failed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const lineLabel = (s: string) => (LINE_KEY[s] ? t[LINE_KEY[s]] : s);
  const payLabel = (s: string) => (PAY_KEY[s] ? t[PAY_KEY[s]] : s);

  return (
    <div className="admin-modal-overlay" onClick={onClose}>
      <div className="admin-modal od-modal" role="dialog" aria-modal="true" aria-label={`${t.ad_od_title} #${id}`} onClick={(e) => e.stopPropagation()}>
        <div className="admin-modal__header">
          <h2 className="admin-modal__title">{t.ad_od_title} #{id}</h2>
          <button className="admin-modal__close" onClick={onClose} aria-label={t.ad_od_close}>
            <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>

        {error ? (
          <p className="adm-rf-error" role="alert">{error}</p>
        ) : !order ? (
          <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}><div className="edp-spinner" /></div>
        ) : (
          <>
            <dl className="od-grid">
              <dt>{t.ad_th_status}</dt>
              <dd><span className={`admin-badge ${LINE_CLASS[order.status] ?? ''}`}>{lineLabel(order.status)}</span></dd>
              <dt>{t.ad_od_buyer}</dt>
              <dd>
                {order.buyer
                  ? <>{order.buyer.name && <strong>{order.buyer.name} · </strong>}{order.buyer.email}</>
                  : <>{order.guestEmail ?? '—'} <span className="od-muted">({t.ad_od_guest})</span></>}
              </dd>
              <dt>{t.ad_th_event}</dt>
              <dd>
                {order.event
                  ? <><Link href={`/events/${order.event.id}`} target="_blank">{order.event.title}</Link><div className="od-muted">{when(order.event.startTime)} · {order.event.location}</div></>
                  : '—'}
              </dd>
              <dt>{t.ad_th_ticket_type}</dt>
              <dd>{order.ticket ? <>{order.ticket.type} · <strong>{formatCurrencyVND(order.ticket.price)}</strong></> : '—'}</dd>
              <dt>{t.ad_th_seat}</dt>
              <dd className="od-mono">{order.seat ?? t.ad_od_no_seat}</dd>
              <dt>{t.ad_od_code}</dt>
              <dd className="od-mono">{order.confirmationCode ?? <span className="od-muted">{t.ad_od_no_code}</span>}</dd>
              <dt>{t.ad_od_held_at}</dt>
              <dd>{when(order.createdAt)}{order.status === 'HOLD' && <span className="od-muted"> · {t.ad_od_hold_until} {when(order.expiresAt)}</span>}</dd>
            </dl>

            <h3 className="od-h">{t.ad_od_payments}</h3>
            {order.payments.length === 0 ? (
              <p className="od-muted">{t.ad_od_no_payment}</p>
            ) : order.payments.map((p) => (
              <div key={p.orderId} className="od-pay">
                <div className="od-pay__top">
                  <span className="od-mono">{p.orderId}</span>
                  <span className={`admin-badge ${PAY_CLASS[p.status] ?? 'admin-badge--expired'}`}>{payLabel(p.status)}</span>
                </div>
                <div className="od-pay__row">
                  <span>{p.provider} · <strong>{formatCurrencyVND(p.amount)}</strong></span>
                  <span className="od-muted">
                    {t.ad_od_created} {when(p.createdAt)}
                    {['SUCCESS', 'REFUND_REQUIRED', 'REFUNDED'].includes(p.status) && <> · {t.ad_od_paid_at} {when(p.updatedAt)}</>}
                  </span>
                </div>
                {p.bankTranNo && <div className="od-muted">{t.ad_od_bank_ref}: <span className="od-mono">{p.bankTranNo}</span></div>}
                {p.status === 'REFUND_REQUIRED' && (
                  <div className="od-muted">
                    {p.refundNotifiedAt ? `${t.ad_od_refund_mailed} ${when(p.refundNotifiedAt)}` : t.ad_od_refund_not_mailed}
                    {p.refundInfoAt && ` · ${t.ad_od_refund_account} ${when(p.refundInfoAt)}`}
                    {' · '}<Link href="/admin/orders/refunds">{t.ad_od_to_refunds}</Link>
                  </div>
                )}
              </div>
            ))}

            {order.lines.length > 1 && (
              <>
                <h3 className="od-h">{t.ad_od_lines}</h3>
                <table className="od-lines">
                  <tbody>
                    {order.lines.map((l) => (
                      <tr key={l.id} className={l.id === order.id ? 'od-lines__me' : ''}>
                        <td>#{l.id}</td>
                        <td>{l.type ?? '—'}</td>
                        <td className="od-mono">{l.seat ?? '—'}</td>
                        <td>{l.price != null ? formatCurrencyVND(l.price) : '—'}</td>
                        <td><span className={`admin-badge ${LINE_CLASS[l.status] ?? ''}`}>{lineLabel(l.status)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
