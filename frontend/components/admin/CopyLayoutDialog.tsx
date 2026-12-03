'use client';

import { useEffect, useMemo, useState } from 'react';
import api, { apiErrorMessage } from '@/lib/api';
import { useTranslation, fmt } from '@/lib/i18n';
import { formatCurrencyVND } from '@/lib/format';

interface SourceTier { id: number; type: string; price: number; seats: number; blocks: number }
interface LayoutSource {
  id: number;
  title: string;
  startTime: string;
  blocks: number;
  positioned: boolean;
  tiers: SourceTier[];
}
interface OwnTier { id: number; type: string; price: number; seating?: 'SEATED' | 'GENERAL' }

/** Names compared without accents, case or spacing: "Vé VIP" ~ "ve vip". */
const key = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Each source tier goes to the tier of the same name; the rest pair up by
 * price, dearest with dearest (the blocks nearest the stage stay the best).
 */
function guessTiers(source: LayoutSource, own: OwnTier[]): Record<number, number | ''> {
  const out: Record<number, number | ''> = {};
  const used = new Set<number>();
  for (const st of source.tiers) {
    const same = own.find((o) => key(o.type) === key(st.type));
    if (same) { out[st.id] = same.id; used.add(same.id); }
  }
  const byPrice = <T extends { price: number }>(xs: T[]) => [...xs].sort((a, b) => b.price - a.price);
  const free = byPrice(own.filter((o) => !used.has(o.id)));
  byPrice(source.tiers.filter((st) => out[st.id] === undefined)).forEach((st, i) => {
    out[st.id] = free[i]?.id ?? '';
  });
  return out;
}

/**
 * Copies another event's seat map onto this one: the admin picks the event
 * and says which of its tiers each source tier becomes.
 */
export default function CopyLayoutDialog({
  eventId,
  tickets,
  onClose,
  onCopied,
}: {
  eventId: number;
  tickets: OwnTier[];
  onClose: () => void;
  onCopied: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [sources, setSources] = useState<LayoutSource[] | null>(null);
  const [query, setQuery] = useState('');
  const [sourceId, setSourceId] = useState<number | ''>('');
  const [tiers, setTiers] = useState<Record<number, number | ''>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const seated = useMemo(() => tickets.filter((tk) => tk.seating !== 'GENERAL'), [tickets]);

  useEffect(() => {
    let cancelled = false;
    api.get<LayoutSource[]>(`/admin/events/${eventId}/layout-sources`)
      .then((res) => { if (!cancelled) setSources(res.data); })
      .catch((err) => { if (!cancelled) { setSources([]); setError(apiErrorMessage(err, t.cl_load_fail)); } });
    return () => { cancelled = true; };
  }, [eventId, t.cl_load_fail]);

  const shown = (sources ?? []).filter((s) => !query || key(s.title).includes(key(query)));
  const source = sources?.find((s) => s.id === sourceId) ?? null;

  const pick = (id: number | '') => {
    setSourceId(id);
    setError('');
    const s = sources?.find((x) => x.id === id);
    setTiers(s ? guessTiers(s, seated) : {});
  };

  const pairs = Object.entries(tiers)
    .filter(([, to]) => to !== '')
    .map(([from, to]) => ({ from: Number(from), to: Number(to) }));
  const seatsBy = new Map<number, number>();
  for (const p of pairs) {
    const st = source?.tiers.find((x) => x.id === p.from);
    seatsBy.set(p.to, (seatsBy.get(p.to) ?? 0) + (st?.seats ?? 0));
  }
  const left = seated.filter((tk) => !seatsBy.has(tk.id));

  const copy = async () => {
    if (!source || !pairs.length) { setError(t.cl_need_tier); return; }
    if (!window.confirm(fmt(t.cl_confirm, { name: source.title }))) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.post(`/admin/events/${eventId}/copy-layout`, { fromEventId: source.id, tiers: pairs });
      onCopied(res.data.message ?? t.cl_done);
    } catch (err) {
      setError(apiErrorMessage(err, t.cl_fail));
      setBusy(false);
    }
  };

  return (
    <div className="admin-modal-overlay" onClick={() => !busy && onClose()}>
      <div className="admin-modal cl-modal" role="dialog" aria-label={t.cl_title} onClick={(e) => e.stopPropagation()}>
        <div className="admin-modal__header">
          <h2 className="admin-modal__title">{t.cl_title}</h2>
          <button className="admin-modal__close" onClick={onClose} disabled={busy} aria-label={t.cl_close}>
            <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>

        {!seated.length ? (
          <p className="cl-note">{t.cl_no_seated}</p>
        ) : sources === null ? (
          <div style={{ display: 'grid', placeItems: 'center', padding: 32 }}><div className="edp-spinner" /></div>
        ) : (
          <>
            <div className="admin-form-group">
              <label className="admin-form-label" htmlFor="cl-q">{t.cl_source}</label>
              <input
                id="cl-q"
                className="admin-form-input"
                placeholder={t.cl_search_ph}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="cl-list" role="listbox" aria-label={t.cl_source}>
                {shown.length === 0 && <div className="cl-empty">{t.cl_none}</div>}
                {shown.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="option"
                    aria-selected={s.id === sourceId}
                    className={`cl-item ${s.id === sourceId ? 'cl-item--on' : ''}`}
                    onClick={() => pick(s.id)}
                  >
                    <span className="cl-item__title">{s.title}</span>
                    <span className="cl-item__meta">
                      {fmt(t.cl_meta, { blocks: s.blocks, seats: s.tiers.reduce((n, x) => n + x.seats, 0) })}
                      {s.positioned && <> · {t.cl_real}</>}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {source && (
              <div className="admin-form-group">
                <label className="admin-form-label">{t.cl_map}</label>
                <div className="cl-map">
                  {source.tiers.map((st) => (
                    <div key={st.id} className="cl-map__row">
                      <div>
                        <strong>{st.type}</strong>
                        <div className="cl-item__meta">
                          {fmt(t.cl_tier_meta, { seats: st.seats, blocks: st.blocks })} · {formatCurrencyVND(st.price)}
                        </div>
                      </div>
                      <span aria-hidden="true">→</span>
                      <select
                        className="admin-form-input"
                        aria-label={fmt(t.cl_map_to, { name: st.type })}
                        value={tiers[st.id] ?? ''}
                        onChange={(e) => setTiers({ ...tiers, [st.id]: e.target.value ? Number(e.target.value) : '' })}
                      >
                        <option value="">{t.cl_skip}</option>
                        {seated.map((tk) => <option key={tk.id} value={tk.id}>{tk.type}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
                <p className="cl-note">
                  {t.cl_replace}
                  {left.length > 0 && <> {fmt(t.cl_left, { names: left.map((x) => x.type).join(', ') })}</>}
                </p>
              </div>
            )}
          </>
        )}

        {error && <p className="adm-rf-error" role="alert">{error}</p>}

        <div className="adm-rf-preview__actions">
          <button type="button" className="admin-btn admin-btn--ghost" onClick={onClose} disabled={busy}>{t.cl_cancel}</button>
          <button type="button" className="admin-btn admin-btn--primary" onClick={copy} disabled={busy || !source || !pairs.length}>
            {busy ? t.cl_copying : t.cl_copy}
          </button>
        </div>
      </div>
    </div>
  );
}
