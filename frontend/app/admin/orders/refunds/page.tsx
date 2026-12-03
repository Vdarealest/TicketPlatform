'use client';

import { useCallback, useEffect, useState } from 'react';
import api, { apiErrorMessage } from '@/lib/api';
import { formatCurrencyVND } from '@/lib/format';
import { useTranslation, fmt } from '@/lib/i18n';
import OrderTabs from '../OrderTabs';

interface RefundTicket {
  id: number;
  status: string;
  event: string | null;
  type: string | null;
  seat: string | null;
  price: number;
}

interface Refund {
  id: number;
  orderId: string;
  provider: string;
  amount: number;
  /** What goes back to the buyer (worked out on the server). */
  due: number;
  status: 'REFUND_REQUIRED' | 'REFUNDED';
  /** When the buyer was emailed about it; null if not (yet). */
  notifiedAt: string | null;
  /** VietQR: the account the buyer gave, with a QR to pay into it. */
  account: {
    bank: string;
    accountNo: string;
    accountName: string;
    qrUrl: string;
  } | null;
  transactionNo: string | null;
  email: string | null;
  /** How many of the tickets were booked after all (null: unknown). */
  booked: number | null;
  tickets: RefundTicket[];
  createdAt: string;
  updatedAt: string;
}

type View = 'REFUND_REQUIRED' | 'REFUNDED';

/** The refund email as it would go out, for the admin to check first. */
interface MailPreview {
  refund: Refund;
  to: string;
  subject: string;
  html: string;
  /** A new one-time link is made on send (shown as a placeholder here). */
  newLink: boolean;
}

const dueOf = (r: Refund) => r.due;

/** Date over time, so the column stays narrow. */
const when = (iso: string) => {
  const d = new Date(iso);
  return (
    <>
      {d.toLocaleDateString('vi-VN')}
      <br />
      {d.toLocaleTimeString('vi-VN')}
    </>
  );
};

/** Booked by nothing here, yet confirmed: another payment paid for them. */
const paidTwice = (r: Refund) =>
  r.booked === 0 && r.tickets.length > 0 && r.tickets.every((tk) => tk.status === 'CONFIRMED');

/**
 * Payments that came in for tickets no longer held: paid after the hold ran
 * out, or paid twice. The money has to go back by hand (gateway portal or
 * bank transfer); this page is the to-do list for that.
 */
export default function AdminRefunds() {
  const { t } = useTranslation();
  const [view, setView] = useState<View>('REFUND_REQUIRED');
  const [rows, setRows] = useState<Refund[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [bigQr, setBigQr] = useState<string | null>(null);
  const [info, setInfo] = useState('');
  // The send takes a few seconds (SMTP); the button says so meanwhile.
  const [sending, setSending] = useState(false);
  const [preview, setPreview] = useState<MailPreview | null>(null);

  const fetchRows = useCallback(
    (v: View) => api.get<Refund[]>(`/admin/refunds?status=${v}`).then((res) => res.data),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    fetchRows(view)
      .then((data) => { if (!cancelled) setRows(data); })
      .catch(() => { if (!cancelled) setRows([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [view, fetchRows]);

  const switchView = (v: View) => {
    if (v === view) return;
    setLoading(true);
    setError('');
    setView(v);
  };

  const markDone = async (r: Refund) => {
    if (!window.confirm(fmt(t.ad_rf_confirm, { amount: formatCurrencyVND(dueOf(r)), order: r.orderId }))) return;
    setBusy(r.id);
    setError('');
    try {
      await api.post(`/admin/refunds/${r.id}/done`);
      setRows((all) => all.filter((x) => x.id !== r.id));
      window.dispatchEvent(new Event('refunds-changed'));
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_rf_fail));
    } finally {
      setBusy(null);
    }
  };

  /** Shows the email first; it goes out only from the preview. */
  const openPreview = async (r: Refund) => {
    setBusy(r.id);
    setError('');
    setInfo('');
    try {
      const res = await api.get<Omit<MailPreview, 'refund'>>(`/admin/refunds/${r.id}/preview`);
      setPreview({ refund: r, ...res.data });
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_rf_preview_fail));
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    if (!preview) return;
    const r = preview.refund;
    setSending(true);
    setError('');
    try {
      await api.post(`/admin/refunds/${r.id}/notify`);
      setRows((all) => all.map((x) => (x.id === r.id ? { ...x, notifiedAt: new Date().toISOString() } : x)));
      setInfo(fmt(t.ad_rf_resent, { email: preview.to }));
      setPreview(null);
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_rf_resend_fail));
      setPreview(null);
    } finally {
      setSending(false);
    }
  };

  const total = rows.reduce((s, r) => s + dueOf(r), 0);

  return (
    <>
      <div className="admin-page-header">
        <h1 className="admin-page-title">{t.ad_or_title}</h1>
      </div>
      <OrderTabs />

      <p className="adm-rf-intro">{t.ad_rf_intro}</p>

      <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        {(['REFUND_REQUIRED', 'REFUNDED'] as View[]).map((v) => (
          <button
            key={v}
            type="button"
            className={`admin-btn admin-btn--sm ${view === v ? 'admin-btn--primary' : 'admin-btn--ghost'}`}
            onClick={() => switchView(v)}
          >
            {v === 'REFUND_REQUIRED' ? t.ad_rf_view_todo : t.ad_rf_view_done}
          </button>
        ))}
        {!loading && rows.length > 0 && (
          <span style={{ fontSize: 13, color: 'var(--text-tertiary)', marginLeft: 8 }}>
            {fmt(t.ad_rf_sum, { n: rows.length, amount: formatCurrencyVND(total) })}
          </span>
        )}
      </div>

      {error && <p className="adm-rf-error" role="alert">{error}</p>}
      {info && <p className="adm-rf-info" role="status">{info}</p>}

      {loading ? (
        <div className="admin-loading"><div className="edp-spinner" /></div>
      ) : rows.length === 0 ? (
        <div className="admin-empty">{view === 'REFUND_REQUIRED' ? t.ad_rf_empty : t.ad_rf_empty_done}</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>{t.ad_rf_th_order}</th>
                <th>{t.ad_rf_th_tickets}</th>
                <th>{t.ad_rf_th_amount}</th>
                <th>{t.ad_rf_th_to}</th>
                <th>{t.ad_rf_th_paid}</th>
                {view === 'REFUND_REQUIRED' && <th aria-label={t.ad_rf_mark} />}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 600 }}>{r.orderId}</div>
                    <div className="adm-rf-sub">
                      {r.provider}{r.transactionNo ? ` · ${t.ad_rf_tx} ${r.transactionNo}` : ''}
                    </div>
                    <div className="adm-rf-email">{r.email || '—'}</div>
                  </td>
                  <td className="adm-rf-tickets">
                    {r.tickets.map((tk) => (
                      <div key={tk.id} className="adm-rf-ticket">
                        <span className="adm-rf-ticket__name">
                          {tk.event ?? '—'} · {tk.type ?? '—'}{tk.seat ? ` · ${tk.seat}` : ''}
                        </span>
                        <span className={`admin-badge ${tk.status === 'CONFIRMED' ? 'admin-badge--confirmed' : 'admin-badge--expired'}`}>
                          {tk.status === 'CONFIRMED' ? t.ad_rf_ticket_booked : t.ad_rf_ticket_lost}
                        </span>
                      </div>
                    ))}
                    {paidTwice(r) && <div className="adm-rf-sub">{t.ad_rf_paid_twice}</div>}
                    {r.booked !== null && r.booked > 0 && (
                      <div className="adm-rf-sub">{fmt(t.ad_rf_partly, { n: r.booked, total: r.tickets.length })}</div>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <div style={{ fontWeight: 700 }}>{formatCurrencyVND(dueOf(r))}</div>
                    {dueOf(r) !== r.amount && (
                      <div className="adm-rf-sub">{fmt(t.ad_rf_paid_of, { amount: formatCurrencyVND(r.amount) })}</div>
                    )}
                  </td>
                  <td>
                    {r.provider !== 'VIETQR' ? (
                      <div className="adm-rf-sub" style={{ maxWidth: 180, whiteSpace: 'normal' }}>
                        {fmt(t.ad_rf_to_gateway, { provider: r.provider === 'MOMO' ? 'MoMo' : 'VNPay' })}
                      </div>
                    ) : r.account ? (
                      <div className="adm-rf-account">
                        <img
                          src={r.account.qrUrl}
                          alt={t.ad_rf_qr_alt}
                          onClick={() => setBigQr(r.account!.qrUrl)}
                        />
                        <div className="adm-rf-account__text">
                          <strong>{r.account.accountName}</strong>
                          {r.account.bank}<br />
                          <span style={{ fontFamily: 'monospace' }}>{r.account.accountNo}</span>
                        </div>
                      </div>
                    ) : (
                      <span className="adm-rf-wait">{r.notifiedAt ? t.ad_rf_wait_account : t.ad_rf_not_notified}</span>
                    )}
                    {r.provider !== 'VIETQR' && (
                      <div className="adm-rf-sub">{r.notifiedAt ? `✓ ${t.ad_rf_notified}` : t.ad_rf_not_notified}</div>
                    )}
                  </td>
                  <td style={{ color: 'var(--text-tertiary)', fontSize: 12, whiteSpace: 'nowrap' }}>
                    {when(view === 'REFUNDED' ? r.updatedAt : r.createdAt)}
                  </td>
                  {view === 'REFUND_REQUIRED' && (
                    <td>
                      <div className="adm-rf-actions">
                      <button
                        type="button"
                        className="admin-btn admin-btn--sm admin-btn--primary"
                        style={{ whiteSpace: 'nowrap' }}
                        disabled={busy === r.id}
                        onClick={() => markDone(r)}
                      >
                        {t.ad_rf_mark}
                      </button>
                      {r.email && (
                        <button
                          type="button"
                          className="admin-btn admin-btn--sm admin-btn--ghost"
                          style={{ whiteSpace: 'nowrap' }}
                          disabled={busy === r.id}
                          onClick={() => openPreview(r)}
                        >
                          {r.notifiedAt ? t.ad_rf_resend : t.ad_rf_send_first}
                        </button>
                      )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {preview && (
        <div className="admin-modal-overlay" onClick={() => !sending && setPreview(null)}>
          <div
            className="admin-modal adm-rf-preview"
            role="dialog"
            aria-label={t.ad_rf_preview_title}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="admin-modal__header">
              <h2 className="admin-modal__title">{t.ad_rf_preview_title}</h2>
              <button className="admin-modal__close" onClick={() => setPreview(null)} disabled={sending} aria-label={t.ad_rf_cancel}>
                <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            <dl className="adm-rf-preview__meta">
              <dt>{t.ad_rf_preview_to}</dt><dd>{preview.to}</dd>
              <dt>{t.ad_rf_preview_subject}</dt><dd>{preview.subject}</dd>
            </dl>
            {preview.newLink && <p className="adm-rf-preview__note">{t.ad_rf_preview_link_note}</p>}
            {/* sandbox: the email's own links and styles stay inside the frame. */}
            <iframe className="adm-rf-preview__frame" sandbox="" srcDoc={preview.html} title={preview.subject} />
            <div className="adm-rf-preview__actions">
              <button type="button" className="admin-btn admin-btn--ghost" onClick={() => setPreview(null)} disabled={sending}>
                {t.ad_rf_cancel}
              </button>
              <button type="button" className="admin-btn admin-btn--primary" onClick={send} disabled={sending}>
                {sending ? t.rf_sending : t.ad_rf_send}
              </button>
            </div>
          </div>
        </div>
      )}

      {bigQr && (
        <div className="adm-rf-qr-big" role="dialog" aria-label={t.ad_rf_qr_alt} onClick={() => setBigQr(null)}>
          <img src={bigQr} alt={t.ad_rf_qr_alt} />
        </div>
      )}
    </>
  );
}
