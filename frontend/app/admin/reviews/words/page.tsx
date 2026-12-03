'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api, { apiErrorMessage } from '@/lib/api';
import { useTranslation, fmt, type TranslationKey } from '@/lib/i18n';
import ReviewTabs from '../ReviewTabs';

type Severity = 'block' | 'flag';

interface BannedWord {
  id: number;
  term: string;
  severity: Severity;
  createdAt: string;
}

interface Hit {
  term: string;
  severity: Severity;
  category: string;
}

const SEVERITY_KEY: Record<Severity, TranslationKey> = {
  block: 'ad_bw_block',
  flag: 'ad_bw_flag',
};

/** The admins' own words for the review filter, on top of the built-in list. */
export default function AdminBannedWords() {
  const { t } = useTranslation();
  const [words, setWords] = useState<BannedWord[]>([]);
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState('');
  const [severity, setSeverity] = useState<Severity>('flag');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [sample, setSample] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [rescanning, setRescanning] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const fetchWords = useCallback(
    () =>
      api
        .get<BannedWord[]>('/moderation/words')
        .then((res) => setWords(res.data))
        .catch(() => setWords([]))
        .finally(() => setLoading(false)),
    [],
  );
  useEffect(() => { fetchWords(); }, [fetchWords]);
  const load = () => { setLoading(true); fetchWords(); };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? words.filter((w) => w.term.includes(q)) : words;
  }, [words, query]);

  const add = async () => {
    if (!input.trim()) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ added: number; existing: number; skipped: number; tooLong: number }>(
        '/moderation/words',
        { terms: input, severity },
      );
      const r = res.data;
      setNotice(fmt(t.ad_bw_added, { added: r.added, existing: r.existing, skipped: r.skipped + r.tooLong }));
      setInput('');
      load();
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_generic_error));
    } finally {
      setSaving(false);
    }
  };

  // A .txt or .csv list: read here and dropped into the box to check first.
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 190_000) {
      setError(t.ad_bw_file_too_big);
      return;
    }
    const text = await file.text();
    setInput((cur) => (cur.trim() ? `${cur.trimEnd()}\n${text}` : text));
    setNotice(fmt(t.ad_bw_file_loaded, { name: file.name }));
    if (fileRef.current) fileRef.current.value = '';
  };

  const toggle = async (w: BannedWord) => {
    const next: Severity = w.severity === 'block' ? 'flag' : 'block';
    setBusyId(w.id);
    try {
      await api.patch(`/moderation/words/${w.id}`, { severity: next });
      setWords((list) => list.map((x) => (x.id === w.id ? { ...x, severity: next } : x)));
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_generic_error));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (w: BannedWord) => {
    if (!window.confirm(fmt(t.ad_bw_confirm_delete, { term: w.term }))) return;
    setBusyId(w.id);
    try {
      await api.delete(`/moderation/words/${w.id}`);
      setWords((list) => list.filter((x) => x.id !== w.id));
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_generic_error));
    } finally {
      setBusyId(null);
    }
  };

  const test = async () => {
    if (!sample.trim()) return;
    try {
      const res = await api.post<Hit[]>('/moderation/words/test', { text: sample });
      setHits(res.data);
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_generic_error));
    }
  };

  const rescan = async () => {
    setRescanning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ checked: number; rejected: number; held: number }>('/reviews/admin/rescan');
      setNotice(fmt(t.ad_bw_rescanned, res.data));
      window.dispatchEvent(new Event('reviews-changed'));
    } catch (err) {
      setError(apiErrorMessage(err, t.ad_generic_error));
    } finally {
      setRescanning(false);
    }
  };

  return (
    <>
      <div className="admin-page-header">
        <div>
          <h1 className="admin-page-title">{t.ad_bw_title}</h1>
          <p className="adm-rv-intro">{t.ad_bw_intro}</p>
        </div>
        <button className="admin-btn admin-btn--ghost" onClick={rescan} disabled={rescanning}>
          {rescanning ? t.ad_bw_rescanning : t.ad_bw_rescan}
        </button>
      </div>

      <ReviewTabs />

      {error && <div className="tsp-alert tsp-alert--error" style={{ marginBottom: 16 }} role="alert">{error}</div>}
      {notice && <div className="adm-bw-notice" role="status">{notice}</div>}

      <div className="adm-bw-grid">
        <section className="adm-bw-card">
          <h2>{t.ad_bw_add_title}</h2>
          <p className="adm-bw-hint">{t.ad_bw_add_hint}</p>
          <textarea
            className="admin-form-input admin-form-textarea adm-bw-input"
            rows={6}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t.ad_bw_placeholder}
            aria-label={t.ad_bw_add_title}
          />
          <div className="adm-bw-row">
            <label className="adm-bw-sev">
              <span>{t.ad_bw_severity}</span>
              <select className="admin-form-input" value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
                <option value="flag">{t.ad_bw_flag}</option>
                <option value="block">{t.ad_bw_block}</option>
              </select>
            </label>
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.csv,text/plain,text/csv"
              hidden
              onChange={(e) => readFile(e.target.files?.[0])}
            />
            <button type="button" className="admin-btn admin-btn--ghost" onClick={() => fileRef.current?.click()}>
              {t.ad_bw_file}
            </button>
            <button type="button" className="admin-btn admin-btn--primary" onClick={add} disabled={saving || !input.trim()}>
              {saving ? t.ad_bw_saving : t.ad_bw_add}
            </button>
          </div>
        </section>

        <section className="adm-bw-card">
          <h2>{t.ad_bw_test_title}</h2>
          <p className="adm-bw-hint">{t.ad_bw_test_hint}</p>
          <textarea
            className="admin-form-input admin-form-textarea adm-bw-input"
            rows={3}
            value={sample}
            onChange={(e) => { setSample(e.target.value); setHits(null); }}
            placeholder={t.ad_bw_test_placeholder}
            aria-label={t.ad_bw_test_title}
          />
          <div className="adm-bw-row">
            <button type="button" className="admin-btn admin-btn--ghost" onClick={test} disabled={!sample.trim()}>
              {t.ad_bw_test}
            </button>
            {hits && (
              <span className="adm-bw-result" role="status">
                {hits.length === 0 ? (
                  <span className="admin-badge admin-badge--confirmed">{t.ad_bw_clean}</span>
                ) : (
                  hits.map((h) => (
                    <span key={h.term + h.category} className={`admin-badge ${h.severity === 'block' ? 'admin-badge--cancelled' : 'admin-badge--hold'}`}>
                      {h.term} · {t[SEVERITY_KEY[h.severity]]}{h.category === 'custom' ? '' : ` · ${t.ad_bw_builtin}`}
                    </span>
                  ))
                )}
              </span>
            )}
          </div>
        </section>
      </div>

      <div className="adm-bw-listhead">
        <h2>{fmt(t.ad_bw_list_title, { n: words.length })}</h2>
        <input
          className="admin-form-input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.ad_bw_search}
          aria-label={t.ad_bw_search}
        />
      </div>

      {loading ? (
        <div className="admin-loading"><div className="edp-spinner" /></div>
      ) : shown.length === 0 ? (
        <div className="admin-empty">{words.length ? t.ad_bw_no_match : t.ad_bw_empty}</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>{t.ad_bw_term}</th>
                <th>{t.ad_bw_severity}</th>
                <th>{t.ad_bw_added_on}</th>
                <th style={{ textAlign: 'right' }}>{t.ad_th_actions}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((w) => (
                <tr key={w.id}>
                  <td style={{ fontWeight: 600 }}>{w.term}</td>
                  <td>
                    <span className={`admin-badge ${w.severity === 'block' ? 'admin-badge--cancelled' : 'admin-badge--hold'}`}>
                      {t[SEVERITY_KEY[w.severity]]}
                    </span>
                  </td>
                  <td style={{ fontSize: 12, color: '#9ea5ad' }}>{new Date(w.createdAt).toLocaleDateString('vi-VN')}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="admin-btn admin-btn--ghost admin-btn--sm" disabled={busyId === w.id} onClick={() => toggle(w)}>
                      {w.severity === 'block' ? t.ad_bw_make_flag : t.ad_bw_make_block}
                    </button>
                    <button className="admin-btn admin-btn--danger admin-btn--sm" style={{ marginLeft: 6 }} disabled={busyId === w.id} onClick={() => remove(w)}>
                      {t.ad_bw_delete}
                    </button>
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
