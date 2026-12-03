'use client';

import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import api, { apiErrorMessage } from '../../../lib/api';
import { formatCurrencyVND } from '../../../lib/format';
import { resolveImageUrl } from '../../../lib/image';
import { useTranslation, translateCategory, fmt } from '../../../lib/i18n';
import { effectiveSaleStatus } from '../../../lib/eventStatus';

const EVENT_FILTERS = ['all', 'onsale', 'upcoming', 'draft', 'ended', 'noseats'] as const;
type EventFilter = (typeof EVENT_FILTERS)[number];
type EventState = 'onsale' | 'upcoming' | 'draft' | 'ended';
/** Where an event stands now, as buyers see it (an UPCOMING event past its sale time is on sale). */
const stateOf = (ev: { status?: string | null; saleOpenAt?: string | null; endTime?: string | null }): EventState =>
  ({ ON_SALE: 'onsale', UPCOMING: 'upcoming', DRAFT: 'draft', ENDED: 'ended' } as const)[effectiveSaleStatus(ev)];
/** Lower case, no accents: "Hòa Bình" is found by "hoa binh". */
const searchKey = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

interface Ticket {
  // quantity: tickets left. taken (admin event detail only): held or sold.
  id: number; type: string; price: number; quantity: number; seating?: 'SEATED' | 'GENERAL';
  description?: string | null; color?: string | null; taken?: number;
  /** Seats the tier has (a seated tier sells exactly these). */
  seatCount?: number;
}

/** Seated tiers with no seats yet: the event cannot go on sale. */
const seatless = (tickets: Ticket[] | undefined) =>
  (tickets ?? []).filter((tk) => tk.seating !== 'GENERAL' && !tk.seatCount);

/** How a new event's seated tiers get their seats (AdminService.createEvent). */
type SeatMap = 'GRID' | 'VENUE' | 'COPY' | 'DRAW';

/** A tier's size as the admin thinks of it: left + held + sold. */
const tierTotal = (t: Ticket) => t.quantity + (t.taken ?? 0);
interface EventItem {
  id: number; title: string; location: string; category: string; bannerUrl: string;
  bannerFocusX: number; bannerFocusY: number;
  startTime: string; endTime: string; description: string; createdAt: string;
  tickets: Ticket[]; venueId?: number; venue?: { id: number; name: string };
  featured?: boolean; featuredOrder?: number;
  status?: 'DRAFT' | 'UPCOMING' | 'ON_SALE'; saleOpenAt?: string | null;
}
interface VenueOption { id: number; name: string; layout?: { sections?: unknown[] } | null; }
const hasMap = (v?: VenueOption) => !!v?.layout?.sections?.length;
// description: what the tier includes; color: '' = automatic colour.
// rows/seatsPerRow: a seated tier's block when the event's seats are a grid.
interface TicketInput {
  type: string; price: string; quantity: string; seating: 'SEATED' | 'GENERAL'; description: string; color: string;
  rows: string; seatsPerRow: string;
}
const NEW_TIER: TicketInput = { type: '', price: '', quantity: '', seating: 'SEATED', description: '', color: '', rows: '', seatsPerRow: '' };
// An already-saved tier, held as strings so it can be typed into directly.
// seating is read-only here — switching a tier between SEATED and GENERAL
// after seats (or GA holds) already exist would orphan data, so it's fixed
// at creation and just displayed, not editable.
interface ExistingTicketInput {
  // quantity here is the tier's total; taken is how many are held or sold.
  id: number; type: string; price: string; quantity: string; seating?: 'SEATED' | 'GENERAL';
  description: string; color: string; taken: number; seatCount: number;
}

/** The tier's colour; empty means the automatic one (seat map or palette). */
function TierColor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <span className={`admin-tier-color${value ? '' : ' admin-tier-color--auto'}`}>
      <input
        type="color"
        value={value || '#9ca3af'}
        onChange={(e) => onChange(e.target.value)}
        title={t.ad_ev_ticket_color_title}
        aria-label={t.ad_ev_ticket_color_title}
      />
      {value && (
        <button type="button" onClick={() => onChange('')} title={t.ad_ev_ticket_color_clear} aria-label={t.ad_ev_ticket_color_clear}>×</button>
      )}
    </span>
  );
}

const CATEGORIES = ['Âm nhạc', 'Lễ hội', 'Thể thao', 'Sân khấu', 'Hội thảo', 'Triển lãm', 'Ẩm thực', 'Khác'];

const EMPTY_FORM = {
  title: '', description: '', location: '', category: 'Âm nhạc', bannerUrl: '',
  bannerFocusX: 50, bannerFocusY: 50,
  startTime: '', endTime: '',
  venueId: '' as string,
  featured: false,
  featuredOrder: 0,
  status: 'ON_SALE' as 'DRAFT' | 'UPCOMING' | 'ON_SALE',
  saleOpenAt: '' as string,
};

// <input type="datetime-local"> has no timezone: it reads and writes a bare
// wall-clock string. Converting explicitly at both ends keeps the stored
// instant from depending on whichever timezone the server happens to run in —
// a naive "2026-09-27T19:00" means 12:00Z on a +7 box but 19:00Z on a UTC one.
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Stored UTC instant → the admin's local wall clock, for the input. */
function toLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    + `T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** The admin's local wall clock → an absolute instant the API can't misread. */
function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value); // browsers parse a zone-less value as local time
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export default function AdminEvents() {
  const { t, lang } = useTranslation();
  const router = useRouter();
  const [seatMap, setSeatMap] = useState<SeatMap>('GRID');
  const [events, setEvents] = useState<EventItem[]>([]);
  const [venues, setVenues] = useState<VenueOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState<EventFilter>('all');
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [ticketInputs, setTicketInputs] = useState<TicketInput[]>([]);
  const [existingTickets, setExistingTickets] = useState<ExistingTicketInput[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const focusRef = useRef<HTMLDivElement>(null);
  // Values as loaded, so only the tiers actually changed get sent on save.
  const originalTickets = useRef<Record<number, Ticket>>({});

  const load = () => {
    Promise.all([
      api.get('/admin/events'),
      api.get('/admin/venues'),
    ]).then(([evRes, vRes]) => {
      setEvents(evRes.data);
      setVenues(vRes.data);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const openCreate = () => {
    setEditingId(null); setForm(EMPTY_FORM); setFormError(null);
    setTicketInputs([{ ...NEW_TIER, type: 'Standard' }]);
    setSeatMap('GRID');
    setExistingTickets([]);
    originalTickets.current = {};
    setShowModal(true);
  };

  const openEdit = (ev: EventItem) => {
    setEditingId(ev.id); setFormError(null);
    setForm({
      title: ev.title, description: ev.description, location: ev.location,
      category: ev.category || 'Khác',
      bannerUrl: ev.bannerUrl, bannerFocusX: ev.bannerFocusX ?? 50, bannerFocusY: ev.bannerFocusY ?? 50,
      startTime: toLocalInput(ev.startTime), endTime: toLocalInput(ev.endTime),
      venueId: ev.venueId ? String(ev.venueId) : '',
      featured: ev.featured ?? false,
      featuredOrder: ev.featuredOrder ?? 0,
      status: ev.status ?? 'ON_SALE',
      saleOpenAt: toLocalInput(ev.saleOpenAt),
    });
    setTicketInputs([]);
    // By id: Postgres returns a just-updated row last, so without this the
    // tiers would swap places after every save.
    const saved = [...(ev.tickets || [])].sort((a, b) => a.id - b.id);
    setExistingTickets(saved.map((t) => ({
      id: t.id, type: t.type, price: String(t.price), quantity: String(tierTotal(t)), seating: t.seating,
      description: t.description ?? '', color: t.color ?? '', taken: t.taken ?? 0, seatCount: t.seatCount ?? 0,
    })));
    originalTickets.current = Object.fromEntries(saved.map((t) => [t.id, t]));
    setShowModal(true);
  };

  const handleUpload = async (file: File) => {
    if (!file.type.startsWith('image/')) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/upload/image', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      // Store the relative path ("/uploads/…"); the domain is added at render time.
      setForm((f) => ({ ...f, bannerUrl: res.data.url, bannerFocusX: 50, bannerFocusY: 50 }));
    } catch {}
    setUploading(false);
  };

  const handleFocusClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    setForm((f) => ({ ...f, bannerFocusX: Math.max(0, Math.min(100, x)), bannerFocusY: Math.max(0, Math.min(100, y)) }));
  };

  const handleSubmit = async () => {
    if (!form.title || !form.location || !form.startTime || !form.endTime) return;
    setSaving(true);
    setFormError(null);
    try {
      const venueId = form.venueId ? Number(form.venueId) : null;
      // A seated tier's size is its seats: on a grid, rows x seats per row;
      // otherwise whatever the map gives it.
      const grid = !editingId && seatMap === 'GRID';
      const filled = ticketInputs.filter((tk) => tk.type && tk.price && (tk.seating === 'SEATED' || tk.quantity));
      const noSize = grid && filled.find((tk) => tk.seating === 'SEATED' && !(Number(tk.rows) > 0 && Number(tk.seatsPerRow) > 0));
      if (noSize) {
        setFormError(fmt(t.ad_ev_grid_missing, { name: noSize.type }));
        setSaving(false);
        return;
      }
      const newTickets = filled.map((tk) => ({
        type: tk.type, price: Number(tk.price), seating: tk.seating,
        quantity: tk.seating === 'SEATED' ? 0 : Number(tk.quantity),
        ...(grid && tk.seating === 'SEATED' ? { rows: Number(tk.rows), seatsPerRow: Number(tk.seatsPerRow) } : {}),
        ...(tk.description.trim() ? { description: tk.description.trim() } : {}),
        ...(tk.color ? { color: tk.color } : {}),
      }));

      // Send absolute instants, never the bare wall-clock the inputs hold
      const payload = {
        ...form,
        venueId,
        startTime: fromLocalInput(form.startTime),
        endTime: fromLocalInput(form.endTime),
        saleOpenAt: fromLocalInput(form.saleOpenAt),
      };

      if (editingId) {
        await api.put(`/admin/events/${editingId}`, payload);

        // Only send tiers whose values actually changed
        for (const t of existingTickets) {
          const before = originalTickets.current[t.id];
          if (!before) continue;
          const patch: Record<string, string | number | null> = {};
          if (t.type !== before.type) patch.type = t.type;
          if (Number(t.price) !== before.price) patch.price = Number(t.price);
          // A seated tier's size is its seats, changed on the seat map.
          if (t.seating === 'GENERAL' && Number(t.quantity) !== tierTotal(before)) patch.quantity = Number(t.quantity);
          if (t.description.trim() !== (before.description ?? '')) patch.description = t.description.trim();
          if (t.color !== (before.color ?? '')) patch.color = t.color || null;
          if (Object.keys(patch).length) {
            await api.put(`/admin/tickets/${t.id}`, patch);
          }
        }

        for (const t of newTickets) {
          await api.post(`/admin/events/${editingId}/tickets`, t);
        }
      } else {
        const res = await api.post('/admin/events', {
          ...payload,
          ...(needsMap ? { status: 'DRAFT' } : {}),
          tickets: newTickets,
          seatMap,
        });
        if (res.data.needsSeats) {
          // Saved as a draft: finish its seats on the seat map page.
          router.push(`/admin/events/${res.data.id}/seats${seatMap === 'COPY' ? '?copy=1' : ''}`);
          return;
        }
      }
      setShowModal(false); load();
    } catch (err) {
      // Surfaced because the ticket rules can legitimately reject a save
      // (e.g. reducing a tier below the number of seats already sold).
      setFormError(apiErrorMessage(err, t.ad_ev_save_failed));
    } finally { setSaving(false); }
  };

  const handleDelete = async (id: number) => {
    if (!confirm(t.ad_ev_delete_confirm)) return;
    try { await api.delete(`/admin/events/${id}`); load(); } catch {}
  };

  // Quick on/off for the homepage hero carousel — optimistic update then persist.
  const toggleFeatured = async (ev: EventItem) => {
    const next = !ev.featured;
    setEvents((list) => list.map((e) => e.id === ev.id ? { ...e, featured: next } : e));
    try {
      await api.put(`/admin/events/${ev.id}`, { featured: next });
    } catch {
      setEvents((list) => list.map((e) => e.id === ev.id ? { ...e, featured: !next } : e));
    }
  };

  const addTicketInput = () => setTicketInputs([...ticketInputs, { ...NEW_TIER }]);

  // Creating with seated tiers and a map still to make: saved as a draft.
  const hasSeatedInput = ticketInputs.some((tk) => tk.seating === 'SEATED');
  const needsMap = !editingId && hasSeatedInput && seatMap !== 'GRID';
  const chosenVenue = venues.find((v) => String(v.id) === form.venueId);
  // Editing: seated tiers with no seats keep the event off sale.
  const editingSeatless = editingId
    ? seatless(events.find((e) => e.id === editingId)?.tickets)
    : [];
  const pickVenue = (venueId: string) => {
    setForm({ ...form, venueId });
    if (editingId) return;
    const v = venues.find((x) => String(x.id) === venueId);
    // A venue with a map: that is the obvious way to seat the event.
    if (hasMap(v) && seatMap === 'GRID') setSeatMap('VENUE');
    if (!hasMap(v) && seatMap === 'VENUE') setSeatMap('GRID');
  };
  const updateTicketInput = (idx: number, field: keyof TicketInput, val: string) => {
    const copy = [...ticketInputs]; copy[idx] = { ...copy[idx], [field]: val }; setTicketInputs(copy);
  };
  const removeTicketInput = (idx: number) => setTicketInputs(ticketInputs.filter((_, i) => i !== idx));

  const updateExistingTicket = (id: number, field: 'type' | 'price' | 'quantity' | 'description' | 'color', val: string) =>
    setExistingTickets((list) => list.map((t) => (t.id === id ? { ...t, [field]: val } : t)));

  const counts = Object.fromEntries(EVENT_FILTERS.map((f) => [f, 0])) as Record<EventFilter, number>;
  for (const ev of events) {
    counts.all++;
    counts[stateOf(ev)]++;
    if (seatless(ev.tickets).length) counts.noseats++;
  }
  const q = searchKey(query.trim());
  const shown = events.filter((ev) =>
    (stateFilter === 'all' || (stateFilter === 'noseats' ? seatless(ev.tickets).length > 0 : stateOf(ev) === stateFilter))
    && (!q || String(ev.id) === q || searchKey(`${ev.title} ${ev.location} ${ev.venue?.name ?? ''}`).includes(q)));

  if (loading) return <div className="admin-loading"><div className="edp-spinner" /></div>;

  return (
    <>
      <div className="admin-page-header">
        <h1 className="admin-page-title">{t.ad_ev_title}</h1>
        <button className="admin-btn admin-btn--primary" onClick={openCreate}>
          <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
          {t.ad_ev_create}
        </button>
      </div>

      <div className="adm-toolbar">
        <input
          type="search"
          className="admin-form-input adm-toolbar__search"
          placeholder={t.ad_ev_search_ph}
          aria-label={t.ad_ev_search_ph}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="adm-toolbar__chips" role="group" aria-label={t.ad_ev_filter_label}>
          {EVENT_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={stateFilter === f}
              className={`admin-btn admin-btn--sm ${stateFilter === f ? 'admin-btn--primary' : 'admin-btn--ghost'}`}
              onClick={() => setStateFilter(f)}
            >
              {t[`ad_ev_f_${f}`]} <span className="adm-toolbar__n">{counts[f]}</span>
            </button>
          ))}
        </div>
      </div>

      {events.length === 0 ? (
        <div className="admin-empty">{t.ad_ev_empty}</div>
      ) : shown.length === 0 ? (
        <div className="admin-empty">{t.ad_ev_no_match}</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table adm-ev-table">
            <thead><tr><th style={{ textAlign: 'center' }} title={t.ad_ev_banner_col_title}>{t.ad_th_banner}</th><th>{t.ad_th_event}</th><th>{t.ad_th_location}</th><th>{t.ad_th_when}</th><th>{t.ad_th_ticket_type}</th><th style={{ textAlign: 'right' }}>{t.ad_th_actions}</th></tr></thead>
            <tbody>
              {shown.map((ev) => {
                const state = stateOf(ev);
                const prices = (ev.tickets ?? []).map((tk) => Number(tk.price));
                const lo = prices.length ? Math.min(...prices) : 0;
                const hi = prices.length ? Math.max(...prices) : 0;
                const seated = (ev.tickets ?? []).some((tk) => tk.seating !== 'GENERAL');
                return (
                <tr key={ev.id}>
                  <td style={{ textAlign: 'center' }}>
                    <button
                      type="button"
                      onClick={() => toggleFeatured(ev)}
                      title={ev.featured ? t.ad_ev_featured_on : t.ad_ev_featured_off}
                      className="adm-star"
                      style={{ color: ev.featured ? '#f59e0b' : '#cbd0d6' }}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill={ev.featured ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6">
                        <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5L2.6 9.3l6.5-.9L12 2.5z" strokeLinejoin="round"/>
                      </svg>
                    </button>
                  </td>
                  <td>
                    <div className="adm-ev-cell">
                      {ev.bannerUrl
                        ? <img src={resolveImageUrl(ev.bannerUrl)} alt="" className="adm-ev-cell__img" style={{ objectPosition: `${ev.bannerFocusX ?? 50}% ${ev.bannerFocusY ?? 50}%` }} />
                        : <span className="adm-ev-cell__img" aria-hidden="true" />}
                      <div style={{ minWidth: 0 }}>
                        <Link href={`/events/${ev.id}`} target="_blank" className="adm-ev-cell__title" title={ev.title}>{ev.title}</Link>
                        <div className="adm-ev-cell__meta">
                          <span className={`adm-status adm-status--${state}`}>{t[`ad_ev_f_${state}`]}</span>
                          {seatless(ev.tickets).length > 0 && (
                            <span
                              className="adm-status adm-status--noseats"
                              title={fmt(t.ad_ev_no_seats_title, { names: seatless(ev.tickets).map((x) => x.type).join(', ') })}
                            >
                              {t.ad_ev_no_seats}
                            </span>
                          )}
                          <span>#{ev.id} · {translateCategory(ev.category || 'Khác', lang)}</span>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="adm-ev-where" title={ev.location}>
                    <div>{ev.venue?.name ?? ev.location}</div>
                    {ev.venue && <span>{ev.location}</span>}
                  </td>
                  <td style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{new Date(ev.startTime).toLocaleDateString('vi-VN')}</td>
                  <td
                    style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}
                    title={(ev.tickets ?? []).map((tk) => `${tk.type}: ${formatCurrencyVND(tk.price)}`).join('\n')}
                  >
                    <div style={{ fontWeight: 600 }}>{fmt(t.ad_ev_tiers_n, { n: ev.tickets?.length ?? 0 })}</div>
                    {prices.length > 0 && (
                      <span style={{ color: 'var(--text-tertiary)' }}>
                        {lo === hi ? formatCurrencyVND(lo) : `${formatCurrencyVND(lo)} – ${formatCurrencyVND(hi)}`}
                      </span>
                    )}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', whiteSpace: 'nowrap' }}>
                      {seated && <Link href={`/admin/events/${ev.id}/seats`} className="admin-btn admin-btn--ghost admin-btn--sm" style={{ textDecoration: 'none' }}>{t.ad_ev_seats_link}</Link>}
                      <button className="admin-btn admin-btn--ghost admin-btn--sm" onClick={() => openEdit(ev)}>{t.ad_edit}</button>
                      <button className="admin-btn admin-btn--danger admin-btn--sm" onClick={() => handleDelete(ev.id)}>{t.ad_delete}</button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Event Form Modal ── */}
      {showModal && (
        <div className="admin-modal-overlay" onClick={() => setShowModal(false)}>
          <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
            <div className="admin-modal__header">
              <h2 className="admin-modal__title">{editingId ? t.ad_ev_edit_title : t.ad_ev_new_title}</h2>
              <button className="admin-modal__close" onClick={() => setShowModal(false)}>
                <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label">{t.ad_ev_name_label}</label>
              <input className="admin-form-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t.ad_ev_name_ph} />
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label">{t.ad_ev_desc_label}</label>
              <textarea className="admin-form-textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t.ad_ev_desc_ph} />
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label">{t.ad_ev_location_label}</label>
              <input className="admin-form-input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder={t.ad_ev_location_ph} />
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label">{t.ad_ev_venue_label}</label>
              <select className="admin-form-input" value={form.venueId} onChange={(e) => pickVenue(e.target.value)}>
                <option value="">{t.ad_ev_venue_none}</option>
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
              {hasMap(chosenVenue) && (
                <p style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 4 }}>
                  {t.ad_ev_venue_hint}
                </p>
              )}
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label">{t.ad_ev_category_label}</label>
              <select className="admin-form-input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{translateCategory(c, lang)}</option>
                ))}
              </select>
            </div>

            {/* ── Sale status ── */}
            <div className="admin-form-group">
              <label className="admin-form-label">{t.ad_ev_sale_status_label}</label>
              <select
                className="admin-form-input"
                value={needsMap ? 'DRAFT' : form.status}
                disabled={needsMap}
                onChange={(e) => setForm({ ...form, status: e.target.value as typeof form.status })}
              >
                <option value="DRAFT">{t.ad_ev_opt_draft}</option>
                {/* No sale while a seated tier has no seats (the server says so too). */}
                <option value="UPCOMING" disabled={editingSeatless.length > 0 && form.status !== 'UPCOMING'}>{t.ad_ev_opt_upcoming}</option>
                <option value="ON_SALE" disabled={editingSeatless.length > 0 && form.status !== 'ON_SALE'}>{t.ad_ev_opt_on_sale}</option>
              </select>
              {needsMap && <p className="adm-form-note">{t.ad_ev_draft_until_seats}</p>}
              {editingSeatless.length > 0 && (
                <p className="adm-form-note adm-form-note--warn">
                  {fmt(t.ad_ev_cannot_sell, { names: editingSeatless.map((x) => x.type).join(', ') })}
                </p>
              )}
              {form.status === 'UPCOMING' && (
                <div style={{ marginTop: 8 }}>
                  <label className="admin-form-label">{t.ad_ev_sale_open_label}</label>
                  <input
                    className="admin-form-input"
                    type="datetime-local"
                    value={form.saleOpenAt}
                    onChange={(e) => setForm({ ...form, saleOpenAt: e.target.value })}
                  />
                </div>
              )}
            </div>

            {/* ── Featured on homepage hero ── */}
            <div className="admin-form-group">
              <label className="adm-featured-toggle">
                <input
                  type="checkbox"
                  checked={form.featured}
                  onChange={(e) => setForm({ ...form, featured: e.target.checked })}
                />
                <span>{t.ad_ev_featured_label}</span>
              </label>
              {form.featured && (
                <div style={{ marginTop: 8 }}>
                  <label className="admin-form-label">{t.ad_ev_order_label}</label>
                  <input
                    className="admin-form-input"
                    type="number"
                    value={form.featuredOrder}
                    onChange={(e) => setForm({ ...form, featuredOrder: Number(e.target.value) })}
                    style={{ width: 140 }}
                  />
                </div>
              )}
            </div>

            {/* ── Banner Upload + Focal Point ── */}
            <div className="admin-form-group">
              <label className="admin-form-label">{t.ad_ev_banner_label}</label>
              <p style={{ fontSize: 11, lineHeight: 1.6, color: 'var(--text-quaternary)', margin: '0 0 8px' }}>
                {t.ad_ev_banner_hint_1} <strong style={{ color: 'var(--text-secondary)' }}>1920 × 760 px</strong>{' '}
                {t.ad_ev_banner_hint_2}
                <br />
                {t.ad_ev_banner_hint_3}
              </p>

              {form.bannerUrl ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {/* Focal point picker */}
                  <div
                    ref={focusRef}
                    onClick={handleFocusClick}
                    style={{
                      position: 'relative', borderRadius: 12, overflow: 'hidden',
                      border: '1px solid var(--border-input)', cursor: 'crosshair', userSelect: 'none',
                    }}
                  >
                    <img src={resolveImageUrl(form.bannerUrl)} alt="Banner" style={{ width: '100%', display: 'block' }} />
                    {/* Focus dot */}
                    <div style={{
                      position: 'absolute',
                      left: `${form.bannerFocusX}%`, top: `${form.bannerFocusY}%`,
                      transform: 'translate(-50%, -50%)',
                      width: 24, height: 24, borderRadius: '50%',
                      border: '3px solid #fff',
                      background: 'rgba(224,32,32,0.7)',
                      boxShadow: '0 0 0 2px rgba(0,0,0,0.3), 0 2px 8px rgba(0,0,0,0.3)',
                      pointerEvents: 'none',
                      transition: 'left 0.15s, top 0.15s',
                    }} />
                    {/* Crosshair lines */}
                    <div style={{ position: 'absolute', left: `${form.bannerFocusX}%`, top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,0.3)', pointerEvents: 'none' }} />
                    <div style={{ position: 'absolute', top: `${form.bannerFocusY}%`, left: 0, right: 0, height: 1, background: 'rgba(255,255,255,0.3)', pointerEvents: 'none' }} />
                    {/* Overlay label */}
                    <div style={{
                      position: 'absolute', bottom: 8, left: 8,
                      background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)',
                      borderRadius: 6, padding: '4px 10px',
                      fontSize: 11, fontWeight: 600, color: '#fff',
                    }}>
                      {t.ad_ev_focus_hint}
                    </div>
                  </div>

                  {/* Preview strips */}
                  <div style={{ display: 'flex', gap: 8 }}>
                    {/* Thẻ sự kiện dùng object-fit: contain trên nền ảnh mờ — ảnh
                        luôn hiện trọn vẹn, điểm focus không ảnh hưởng ở đây. */}
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-quaternary)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t.ad_ev_preview_card}</div>
                      <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border-input)', aspectRatio: '16/10' }}>
                        <img src={resolveImageUrl(form.bannerUrl)} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(18px) brightness(0.9)', transform: 'scale(1.15)', display: 'block' }} />
                        <img src={resolveImageUrl(form.bannerUrl)} alt="" style={{ position: 'relative', width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
                      </div>
                    </div>
                    {/* Banner trang chủ + trang chi tiết dùng cùng một khung cover */}
                    <div style={{ flex: 1.2 }}>
                      <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-quaternary)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t.ad_ev_preview_banner}</div>
                      <div style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border-input)', aspectRatio: '2.5/1' }}>
                        <img src={resolveImageUrl(form.bannerUrl)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: `${form.bannerFocusX}% ${form.bannerFocusY}%`, display: 'block' }} />
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <label style={{
                      flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                      padding: '7px 12px', borderRadius: 8, border: '1px solid var(--border-input)',
                      fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', cursor: 'pointer', background: 'var(--surface-primary)',
                    }}>
                      <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M4 16l4.586-4.586a2 2 0 0 1 2.828 0L16 16" /><rect x="3" y="3" width="18" height="18" rx="3" /></svg>
                      {t.ad_ev_change_image}
                      <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(f); }} />
                    </label>
                    <button type="button" onClick={() => setForm({ ...form, bannerUrl: '', bannerFocusX: 50, bannerFocusY: 50 })} style={{
                      padding: '7px 16px', borderRadius: 8, border: '1px solid #fecaca',
                      fontSize: 12, fontWeight: 600, color: '#ef4444', background: 'var(--surface-primary)', cursor: 'pointer',
                    }}>{t.ad_delete}</button>
                  </div>
                </div>
              ) : (
                <label
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files[0]; if (f) handleUpload(f); }}
                  style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    gap: 8, padding: '32px 20px', borderRadius: 12,
                    border: `2px dashed ${dragOver ? '#e02020' : '#e5e7ea'}`,
                    background: dragOver ? 'rgba(224,32,32,0.03)' : '#fafafa',
                    cursor: 'pointer', transition: 'all 0.15s',
                  }}
                >
                  <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(f); }} />
                  {uploading ? (
                    <><div className="edp-spinner" /><span style={{ fontSize: 13, color: 'var(--text-quaternary)' }}>{t.ad_ev_uploading}</span></>
                  ) : (
                    <>
                      <svg width="32" height="32" fill="none" stroke={dragOver ? '#e02020' : '#c4c9d0'} strokeWidth="1.5" viewBox="0 0 24 24">
                        <path d="M4 16l4.586-4.586a2 2 0 0 1 2.828 0L16 16m-2-2l1.586-1.586a2 2 0 0 1 2.828 0L20 14" />
                        <rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8.5" cy="8.5" r="1.5" />
                      </svg>
                      <span style={{ fontSize: 13, fontWeight: 600, color: dragOver ? '#e02020' : '#6b7280' }}>{t.ad_ev_drop_hint}</span>
                      <span style={{ fontSize: 11, color: 'var(--text-quaternary)' }}>{t.ad_ev_file_hint}</span>
                    </>
                  )}
                </label>
              )}
            </div>

            <div className="admin-form-row">
              <div className="admin-form-group">
                <label className="admin-form-label">{t.ad_ev_start_label}</label>
                <input className="admin-form-input" type="datetime-local" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
              </div>
              <div className="admin-form-group">
                <label className="admin-form-label">{t.ad_ev_end_label}</label>
                <input className="admin-form-input" type="datetime-local" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
              </div>
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label">{t.ad_ev_tickets_label}</label>
              {existingTickets.length > 0 && (
                <>
                  <div className="admin-ticket-list" style={{ marginBottom: 6 }}>
                    {existingTickets.map((tk) => (
                      <div className="admin-ticket-row" key={tk.id}>
                        <input
                          className="admin-form-input"
                          value={tk.type}
                          onChange={(e) => updateExistingTicket(tk.id, 'type', e.target.value)}
                          placeholder={t.ad_ev_ticket_type_ph}
                          style={{ flex: 1 }}
                        />
                        <input
                          className="admin-form-input"
                          type="number"
                          value={tk.price}
                          onChange={(e) => updateExistingTicket(tk.id, 'price', e.target.value)}
                          placeholder={t.ad_ev_ticket_price_ph}
                          style={{ width: 110 }}
                        />
                        {tk.seating === 'GENERAL' ? (
                          <input
                            className="admin-form-input"
                            type="number"
                            min={tk.taken}
                            value={tk.quantity}
                            onChange={(e) => updateExistingTicket(tk.id, 'quantity', e.target.value)}
                            placeholder={t.ad_ev_ticket_qty_ph}
                            title={`${t.ad_ev_ticket_taken}: ${tk.taken}`}
                            aria-describedby={`taken-${tk.id}`}
                            style={{ width: 88 }}
                          />
                        ) : (
                          <span
                            className={`admin-ticket-seats${tk.seatCount ? '' : ' admin-ticket-seats--none'}`}
                            title={t.ad_ev_seat_count_title}
                          >
                            {tk.seatCount ? fmt(t.ad_ev_seat_count, { n: tk.seatCount }) : t.ad_ev_no_seats}
                          </span>
                        )}
                        <span id={`taken-${tk.id}`} className="admin-ticket-taken">
                          {t.ad_ev_ticket_taken}: {tk.taken}
                        </span>
                        <TierColor value={tk.color} onChange={(v) => updateExistingTicket(tk.id, 'color', v)} />
                        {/* Fixed at creation — see the ExistingTicketInput comment for why
                            this isn't editable. */}
                        <span
                          title={tk.seating === 'GENERAL' ? t.ad_ev_seating_ga_title : t.ad_ev_seating_seated_title}
                          style={{
                            fontSize: 10.5, fontWeight: 700, padding: '4px 8px', borderRadius: 6,
                            whiteSpace: 'nowrap', flexShrink: 0,
                            background: tk.seating === 'GENERAL' ? 'rgba(224,32,32,0.08)' : 'var(--surface-tertiary)',
                            color: tk.seating === 'GENERAL' ? '#e02020' : 'var(--text-tertiary)',
                          }}
                        >
                          {tk.seating === 'GENERAL' ? t.ad_ev_seating_ga_short : t.ad_ev_seating_seated_short}
                        </span>
                        <textarea
                          className="admin-form-input admin-ticket-desc"
                          rows={2}
                          maxLength={2000}
                          value={tk.description}
                          onChange={(e) => updateExistingTicket(tk.id, 'description', e.target.value)}
                          placeholder={t.ad_ev_ticket_desc_ph}
                        />
                      </div>
                    ))}
                  </div>
                  <p style={{ fontSize: 11, lineHeight: 1.6, color: 'var(--text-quaternary)', margin: '0 0 10px' }}>
                    {t.ad_ev_tickets_edit_hint}
                  </p>
                </>
              )}
              <div className="admin-ticket-list">
                {ticketInputs.map((tk, i) => (
                  <div className="admin-ticket-row" key={i}>
                    <input className="admin-form-input" value={tk.type} onChange={(e) => updateTicketInput(i, 'type', e.target.value)} placeholder={t.ad_ev_ticket_type_ph} style={{ flex: 1 }} />
                    <input className="admin-form-input" type="number" value={tk.price} onChange={(e) => updateTicketInput(i, 'price', e.target.value)} placeholder={t.ad_ev_ticket_price_ph} style={{ width: 110 }} />
                    {tk.seating === 'GENERAL' ? (
                      <input className="admin-form-input" type="number" value={tk.quantity} onChange={(e) => updateTicketInput(i, 'quantity', e.target.value)} placeholder={t.ad_ev_ticket_qty_ph} style={{ width: 70 }} />
                    ) : !editingId && seatMap === 'GRID' ? (
                      <span className="admin-ticket-grid">
                        <input className="admin-form-input" type="number" min={1} max={100} value={tk.rows} onChange={(e) => updateTicketInput(i, 'rows', e.target.value)} placeholder={t.ad_ev_rows_ph} aria-label={t.ad_ev_rows_ph} />
                        ×
                        <input className="admin-form-input" type="number" min={1} max={60} value={tk.seatsPerRow} onChange={(e) => updateTicketInput(i, 'seatsPerRow', e.target.value)} placeholder={t.ad_ev_per_row_ph} aria-label={t.ad_ev_per_row_ph} />
                        {Number(tk.rows) > 0 && Number(tk.seatsPerRow) > 0 && (
                          <span className="admin-ticket-grid__n">{fmt(t.ad_ev_grid_total, { n: Number(tk.rows) * Number(tk.seatsPerRow) })}</span>
                        )}
                      </span>
                    ) : (
                      <span className="admin-ticket-seats" title={t.ad_ev_seat_count_title}>{t.ad_ev_by_map}</span>
                    )}
                    <TierColor value={tk.color} onChange={(v) => updateTicketInput(i, 'color', v)} />
                    <select
                      className="admin-form-input"
                      value={tk.seating}
                      onChange={(e) => updateTicketInput(i, 'seating', e.target.value)}
                      style={{ width: 110, flexShrink: 0 }}
                      title={t.ad_ev_seating_select_title}
                    >
                      <option value="SEATED">{t.ad_ev_opt_seated}</option>
                      <option value="GENERAL">{t.ad_ev_opt_ga}</option>
                    </select>
                    <button className="admin-btn admin-btn--danger admin-btn--sm" onClick={() => removeTicketInput(i)} type="button">×</button>
                    <textarea
                      className="admin-form-input admin-ticket-desc"
                      rows={2}
                      maxLength={2000}
                      value={tk.description}
                      onChange={(e) => updateTicketInput(i, 'description', e.target.value)}
                      placeholder={t.ad_ev_ticket_desc_ph}
                    />
                  </div>
                ))}
              </div>
              <button className="admin-btn admin-btn--ghost admin-btn--sm" onClick={addTicketInput} type="button" style={{ marginTop: 8 }}>{t.ad_ev_add_ticket}</button>
              {editingId !== null && existingTickets.length === 0 && ticketInputs.length === 0 && (
                <p style={{ fontSize: 12, color: '#b45309', marginTop: 6 }}>{t.ad_ev_no_tickets_warning}</p>
              )}
              {editingId !== null && ticketInputs.some((tk) => tk.seating === 'SEATED') && (
                <p className="adm-form-note">{t.ad_ev_new_seated_hint}</p>
              )}
            </div>

            {!editingId && hasSeatedInput && (
              <div className="admin-form-group">
                <label className="admin-form-label">{t.ad_ev_seatmap_label}</label>
                <div className="adm-seatmap" role="radiogroup" aria-label={t.ad_ev_seatmap_label}>
                  {(['GRID', 'VENUE', 'COPY', 'DRAW'] as SeatMap[]).map((m) => {
                    const off = m === 'VENUE' && !hasMap(chosenVenue);
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={seatMap === m}
                        disabled={off}
                        className={`adm-seatmap__opt${seatMap === m ? ' adm-seatmap__opt--on' : ''}`}
                        onClick={() => setSeatMap(m)}
                      >
                        <strong>{t[`ad_ev_seatmap_${m.toLowerCase()}` as 'ad_ev_seatmap_grid']}</strong>
                        <span>{off ? t.ad_ev_seatmap_venue_none : t[`ad_ev_seatmap_${m.toLowerCase()}_desc` as 'ad_ev_seatmap_grid_desc']}</span>
                      </button>
                    );
                  })}
                </div>
                {needsMap && <p className="adm-form-note">{t.ad_ev_seatmap_next}</p>}
              </div>
            )}

            {formError && (
              <p style={{
                margin: '4px 0 0', padding: '10px 12px', borderRadius: 8,
                background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)',
                color: '#ef4444', fontSize: 13, fontWeight: 600, lineHeight: 1.5,
              }}>
                {formError}
              </p>
            )}

            <div className="admin-form-actions">
              <button className="admin-btn admin-btn--ghost" onClick={() => setShowModal(false)}>{t.ad_cancel}</button>
              <button className="admin-btn admin-btn--primary" onClick={handleSubmit} disabled={saving}>
                {saving ? t.ad_saving : editingId ? t.ad_update : t.ad_ev_create}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
