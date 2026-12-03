'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api, { apiErrorMessage } from '@/lib/api';
import { useTranslation, fmt, type TranslationKey } from '@/lib/i18n';
import ReviewTabs from './ReviewTabs';

type ReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

interface AdminReview {
  id: number;
  rating: number;
  comment: string;
  status: ReviewStatus;
  moderationReason: string | null;
  toxicity: number | null;
  createdAt: string;
  user: { id: number; name: string; email: string };
  event: { id: number; title: string };
}

const FILTERS: { value: ReviewStatus | ''; labelKey: TranslationKey }[] = [
  { value: 'PENDING', labelKey: 'ad_rv_pending' },
  { value: 'APPROVED', labelKey: 'ad_rv_approved' },
  { value: 'REJECTED', labelKey: 'ad_rv_rejected' },
  { value: '', labelKey: 'ad_st_all' },
];

const STATUS_CLASS: Record<ReviewStatus, string> = {
  PENDING: 'admin-badge--hold',
  APPROVED: 'admin-badge--confirmed',
  REJECTED: 'admin-badge--cancelled',
};

const STATUS_KEY: Record<ReviewStatus, TranslationKey> = {
  PENDING: 'ad_rv_pending',
  APPROVED: 'ad_rv_approved',
  REJECTED: 'ad_rv_rejected',
};

const CATEGORY_KEY: Record<string, TranslationKey> = {
  hate: 'ad_rv_cat_hate',
  threat: 'ad_rv_cat_threat',
  sexual: 'ad_rv_cat_sexual',
  profanity: 'ad_rv_cat_profanity',
  insult: 'ad_rv_cat_insult',
  custom: 'ad_rv_cat_custom',
};

/**
 * "wordlist:insult:óc chó"      → "Word list · Insult · “óc chó”"
 * "perspective:INSULT:0.81"     → "AI (Perspective) · INSULT 0.81"
 * "openai:harassment:0.72"      → "AI (OpenAI) · harassment 0.72"
 */
function describeReason(reason: string | null, t: Record<string, string>) {
  if (!reason) return null;
  const [source, kind, detail] = reason.split(':');
  if (source === 'wordlist') {
    const cat = CATEGORY_KEY[kind] ? t[CATEGORY_KEY[kind]] : kind;
    return `${t.ad_rv_src_wordlist} · ${cat} · “${detail}”`;
  }
  if (source === 'perspective') return `${t.ad_rv_src_ai} · ${kind} ${detail}`;
  if (source === 'openai') return `${t.ad_rv_src_openai} · ${kind} ${detail}`;
  return reason;
}

export default function AdminReviews() {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<ReviewStatus | ''>('PENDING');
  const [reviews, setReviews] = useState<AdminReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((status: ReviewStatus | '') => {
    setLoading(true);
    api
      .get<AdminReview[]>(`/reviews/admin${status ? `?status=${status}` : ''}`)
      .then((res) => setReviews(res.data))
      .catch(() => setReviews([]))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => load(filter), [load, filter]);

  const decide = async (id: number, status: 'APPROVED' | 'REJECTED') => {
    setBusyId(id);
    setError(null);
    try {
      await api.patch(`/reviews/admin/${id}`, { status });
      // Leave the current tab: in "pending" the row disappears, elsewhere it updates.
      setReviews((list) =>
        filter === 'PENDING'
          ? list.filter((r) => r.id !== id)
          : list.map((r) => (r.id === id ? { ...r, status } : r)),
      );
      window.dispatchEvent(new Event('reviews-changed'));
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_generic_error));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div className="admin-page-header">
        <div>
          <h1 className="admin-page-title">{t.ad_rv_title}</h1>
          <p className="adm-rv-intro">{t.ad_rv_intro}</p>
        </div>
        <span style={{ fontSize: 13, color: '#9ea5ad' }}>{fmt(t.ad_rv_count, { n: reviews.length })}</span>
      </div>

      <ReviewTabs />

      <div style={{ display: 'flex', gap: 6, marginBottom: 20, flexWrap: 'wrap' }}>
        {FILTERS.map((f) => (
          <button
            key={f.value || 'all'}
            className={`admin-btn admin-btn--sm ${filter === f.value ? 'admin-btn--primary' : 'admin-btn--ghost'}`}
            onClick={() => setFilter(f.value)}
          >
            {t[f.labelKey]}
          </button>
        ))}
      </div>

      {error && <div className="tsp-alert tsp-alert--error" style={{ marginBottom: 16 }}>{error}</div>}

      {loading ? (
        <div className="admin-loading"><div className="edp-spinner" /></div>
      ) : reviews.length === 0 ? (
        <div className="admin-empty">{filter === 'PENDING' ? t.ad_rv_empty_pending : t.ad_rv_empty}</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table adm-rv-table">
            <thead>
              <tr>
                <th>{t.ad_th_event}</th>
                <th>{t.ad_rv_author}</th>
                <th>{t.ad_rv_rating}</th>
                <th>{t.ad_rv_comment}</th>
                <th>{t.ad_rv_reason}</th>
                <th>{t.ad_th_status}</th>
                <th style={{ textAlign: 'right' }}>{t.ad_th_actions}</th>
              </tr>
            </thead>
            <tbody>
              {reviews.map((r) => (
                <tr key={r.id}>
                  <td className="adm-rv-event">
                    <Link href={`/events/${r.event.id}`} target="_blank">{r.event.title}</Link>
                  </td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{r.user.name}</div>
                    <div style={{ fontSize: 11, color: '#9ea5ad' }}>{r.user.email}</div>
                  </td>
                  <td style={{ whiteSpace: 'nowrap', color: '#f59e0b' }} aria-label={`${r.rating}/5`}>
                    {'★'.repeat(r.rating)}<span style={{ color: '#d1d5db' }}>{'★'.repeat(5 - r.rating)}</span>
                  </td>
                  <td className="adm-rv-comment">{r.comment}</td>
                  <td className="adm-rv-reason">
                    {describeReason(r.moderationReason, t) ?? <span style={{ color: '#9ea5ad' }}>—</span>}
                    {r.toxicity !== null && (
                      <div style={{ fontSize: 11, color: '#9ea5ad' }}>{fmt(t.ad_rv_toxicity, { n: Math.round(r.toxicity * 100) })}</div>
                    )}
                  </td>
                  <td>
                    <span className={`admin-badge ${STATUS_CLASS[r.status]}`}>{t[STATUS_KEY[r.status]]}</span>
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {r.status !== 'APPROVED' && (
                      <button
                        className="admin-btn admin-btn--ghost admin-btn--sm"
                        disabled={busyId === r.id}
                        onClick={() => decide(r.id, 'APPROVED')}
                      >
                        {t.ad_rv_approve}
                      </button>
                    )}
                    {r.status !== 'REJECTED' && (
                      <button
                        className="admin-btn admin-btn--danger admin-btn--sm"
                        disabled={busyId === r.id}
                        onClick={() => decide(r.id, 'REJECTED')}
                        style={{ marginLeft: 6 }}
                      >
                        {t.ad_rv_reject}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
