'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import api, { apiErrorMessage } from '@/lib/api';
import { useTranslation, fmt } from '@/lib/i18n';
import { formatCurrencyVND } from '@/lib/format';

interface RefundRequest {
  orderId: string;
  due: number;
  eventTitle: string | null;
  banks: { bin: string; name: string }[];
}

type State =
  | { kind: 'loading' }
  | { kind: 'invalid'; message: string }
  | { kind: 'form'; req: RefundRequest }
  | { kind: 'done'; orderId: string; accountName: string };

/** How banks print holder names: capitals, no accents. */
const asBankName = (v: string) =>
  v.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'D').toUpperCase();

/**
 * Opened from the refund email of a VietQR payment: the buyer gives the bank
 * account to send their money back to. The link works once.
 */
export default function RefundAccountPage() {
  const { t } = useTranslation();
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [bankBin, setBankBin] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [accountName, setAccountName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.get<RefundRequest>(`/payments/refund/${token}`)
      .then((res) => { if (!cancelled) setState({ kind: 'form', req: res.data }); })
      .catch((err) => {
        if (!cancelled) setState({ kind: 'invalid', message: apiErrorMessage(err, t.rf_invalid) });
      });
    return () => { cancelled = true; };
  }, [token, t.rf_invalid]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (state.kind !== 'form') return;
    if (!bankBin) { setError(t.rf_pick_bank); return; }
    if (!/^\d{6,19}$/.test(accountNo.replace(/[\s.-]/g, ''))) { setError(t.rf_bad_number); return; }
    if (asBankName(accountName).trim().length < 2) { setError(t.rf_need_name); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.post(`/payments/refund/${token}`, { bankBin, accountNo, accountName });
      setState({ kind: 'done', orderId: state.req.orderId, accountName: res.data.accountName });
    } catch (err) {
      setError(apiErrorMessage(err, t.rf_fail));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="lp-root">
      <div className="lp-bg" />
      <div className="lp-card">
        <Link href="/" className="lp-logo">Vietix</Link>

        {state.kind === 'loading' && (
          <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}><div className="edp-spinner" /></div>
        )}

        {state.kind === 'invalid' && (
          <>
            <h1 className="lp-title">{t.rf_invalid_title}</h1>
            <p className="lp-subtitle" style={{ marginBottom: 24 }}>{state.message}</p>
            <Link href="/contact" className="lp-btn" style={{ textDecoration: 'none', justifyContent: 'center' }}>
              {t.rf_contact}
            </Link>
          </>
        )}

        {state.kind === 'done' && (
          <>
            <div className="lp-success-icon">
              <svg width="48" height="48" viewBox="0 0 48 48" fill="none" aria-hidden="true">
                <circle cx="24" cy="24" r="23" stroke="#22c55e" strokeWidth="2" />
                <path d="M14 24l7 7 13-13" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <h1 className="lp-title">{t.rf_done_title}</h1>
            <p className="lp-subtitle" style={{ marginBottom: 24 }}>
              {fmt(t.rf_done_text, { order: state.orderId, name: state.accountName })}
            </p>
            <Link href="/" className="lp-btn" style={{ textDecoration: 'none', justifyContent: 'center' }}>
              {t.rf_home}
            </Link>
          </>
        )}

        {state.kind === 'form' && (
          <form onSubmit={submit} noValidate>
            <h1 className="lp-title">{t.rf_title}</h1>
            <p className="lp-subtitle">{t.rf_subtitle}</p>

            <div className="rf-summary">
              <div><span>{t.rf_order}</span><strong>{state.req.orderId}</strong></div>
              {state.req.eventTitle && <div><span>{t.rf_event}</span><strong>{state.req.eventTitle}</strong></div>}
              <div><span>{t.rf_amount}</span><strong className="rf-summary__due">{formatCurrencyVND(state.req.due)}</strong></div>
            </div>

            <div className="lp-field">
              <label className="lp-label" htmlFor="rf-bank">{t.rf_bank}</label>
              <select id="rf-bank" className="lp-input rf-select" value={bankBin} onChange={(e) => setBankBin(e.target.value)}>
                <option value="">{t.rf_bank_ph}</option>
                {state.req.banks.map((b) => <option key={b.bin} value={b.bin}>{b.name}</option>)}
              </select>
            </div>

            <div className="lp-field">
              <label className="lp-label" htmlFor="rf-no">{t.rf_number}</label>
              <input
                id="rf-no"
                className="lp-input rf-input"
                inputMode="numeric"
                autoComplete="off"
                placeholder="0123456789"
                value={accountNo}
                onChange={(e) => setAccountNo(e.target.value.replace(/[^\d\s]/g, ''))}
                maxLength={25}
              />
            </div>

            <div className="lp-field">
              <label className="lp-label" htmlFor="rf-name">{t.rf_name}</label>
              <input
                id="rf-name"
                className="lp-input rf-input"
                autoComplete="name"
                placeholder="NGUYEN VAN A"
                value={accountName}
                onChange={(e) => setAccountName(asBankName(e.target.value))}
                maxLength={60}
              />
              <p className="rf-hint">{t.rf_name_hint}</p>
            </div>

            {error && <div className="lp-error" role="alert">{error}</div>}

            <button type="submit" disabled={busy} className={`lp-btn ${busy ? 'lp-btn--loading' : ''}`}>
              {busy ? <><span className="lp-btn-spinner" /> {t.rf_sending}</> : t.rf_submit}
            </button>
            <p className="rf-hint" style={{ textAlign: 'center', marginTop: 12 }}>{t.rf_once}</p>
          </form>
        )}
      </div>
    </main>
  );
}
