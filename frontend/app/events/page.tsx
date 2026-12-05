'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import api from '@/lib/api';
import { useTranslation, translateCategory } from '@/lib/i18n';
import type { EventSummary } from '@/lib/types';
import EventCard from '@/components/events/EventCard';

interface Filters {
  search: string;
  category: string;
  location: string;
  dateFrom: string;
  dateTo: string;
  minPrice: string;
  maxPrice: string;
  sort: string;
}

// Upcoming: what is on sale. Past: finished events, kept so their reviews
// can be read (the card shows the rating instead of a price).
type Tab = 'upcoming' | 'past';
const TABS: { key: Tab; tKey: 'events_tab_upcoming' | 'events_tab_past' }[] = [
  { key: 'upcoming', tKey: 'events_tab_upcoming' },
  { key: 'past', tKey: 'events_tab_past' },
];
const defaultSort = (tab: Tab) => (tab === 'past' ? 'latest' : 'soonest');

const emptyFilters = (tab: Tab): Filters => ({
  search: '',
  category: '',
  location: '',
  dateFrom: '',
  dateTo: '',
  minPrice: '',
  maxPrice: '',
  sort: defaultSort(tab),
});

const SORT_KEYS = [
  { value: 'soonest', key: 'events_sort_soonest' as const },
  { value: 'latest', key: 'events_sort_latest' as const },
  { value: 'priceAsc', key: 'events_sort_price_asc' as const },
  { value: 'priceDesc', key: 'events_sort_price_desc' as const },
];

const inputStyle: React.CSSProperties = {
  width: '100%',
  height: 42,
  padding: '0 12px',
  borderRadius: 10,
  border: '1.5px solid var(--border-input)',
  background: 'var(--surface-primary)',
  fontSize: 14,
  fontWeight: 500,
  color: 'var(--text-secondary)',
  outline: 'none',
  fontFamily: 'inherit',
};

const labelStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: 'var(--text-tertiary)',
  marginBottom: 6,
  display: 'block',
};

function EventsContent() {
  const { t, lang } = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  // The tab lives in the URL (?tab=past), so a shared link and the navbar
  // "Events" link land on the right list (switching replaces, not pushes).
  const tab: Tab = searchParams.get('tab') === 'past' ? 'past' : 'upcoming';
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<Filters>(() => ({
    ...emptyFilters(tab),
    search: searchParams.get('search') || '',
    category: searchParams.get('category') || '',
  }));
  const [showAdvanced, setShowAdvanced] = useState(
    !!(searchParams.get('category')),
  );

  // Đồng bộ khi điều hướng từ navbar (URL ?search=... đổi trong khi trang đã mở)
  useEffect(() => {
    const s = searchParams.get('search') || '';
    setFilters((f) => (f.search === s ? f : { ...f, search: s }));
  }, [searchParams]);

  // On a tab change keep the search words; the other filters (and the sort)
  // belong to the other list.
  const [filtersTab, setFiltersTab] = useState<Tab>(tab);
  if (filtersTab !== tab) {
    setFiltersTab(tab);
    setFilters((f) => ({ ...emptyFilters(tab), search: f.search }));
  }

  // Thể loại của tab đang xem (sự kiện sắp diễn ra / đã diễn ra)
  useEffect(() => {
    api
      .get('/events/categories', { params: tab === 'past' ? { when: 'past' } : {} })
      .then((res) => setCategories(res.data))
      .catch(() => {});
  }, [tab]);

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'past') params.set('tab', 'past');
    else params.delete('tab');
    const qs = params.toString();
    router.replace(qs ? `/events?${qs}` : '/events', { scroll: false });
  };

  // Debounce filters → gọi API
  useEffect(() => {
    const handler = setTimeout(() => {
      const params: Record<string, string> = {};
      if (filters.search.trim()) params.search = filters.search.trim();
      if (filters.category) params.category = filters.category;
      if (filters.location.trim()) params.location = filters.location.trim();
      if (filters.dateFrom) params.dateFrom = filters.dateFrom;
      if (filters.dateTo) params.dateTo = filters.dateTo;
      if (filters.minPrice) params.minPrice = filters.minPrice;
      if (filters.maxPrice) params.maxPrice = filters.maxPrice;
      if (filters.sort) params.sort = filters.sort;
      if (tab === 'past') params.when = 'past';

      setLoading(true);
      api
        .get('/events', { params })
        .then((res) => setEvents(res.data))
        .catch(console.error)
        .finally(() => setLoading(false));
    }, 350);

    return () => clearTimeout(handler);
  }, [filters, tab]);

  const set = (key: keyof Filters, value: string) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const activeCount = useMemo(() => {
    let n = 0;
    if (filters.category) n++;
    if (filters.location.trim()) n++;
    if (filters.dateFrom) n++;
    if (filters.dateTo) n++;
    if (filters.minPrice) n++;
    if (filters.maxPrice) n++;
    return n;
  }, [filters]);

  const hasAnyFilter =
    activeCount > 0 || filters.search.trim() !== '' || filters.sort !== defaultSort(tab);

  const sortOptions =
    tab === 'past' ? SORT_KEYS.filter((o) => o.value !== 'soonest') : SORT_KEYS;

  return (
    <div className="evp-root">
      <div className="evp-header">
        <h1 className="evp-title">{t.events_title}</h1>
      </div>

      <div className="mt-tabs" role="tablist" aria-label={t.events_title}>
        {TABS.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={tab === x.key}
            className={`mt-tab${tab === x.key ? ' mt-tab--active' : ''}`}
            onClick={() => switchTab(x.key)}
          >
            {t[x.tKey]}
          </button>
        ))}
      </div>

      {/* ── Thanh tìm kiếm & lọc ── */}
      <div
        style={{
          background: 'var(--surface-primary)',
          border: '1px solid #EEF0F2',
          borderRadius: 16,
          padding: 16,
          boxShadow: 'rgba(0,0,0,0.04) 0px 4px 16px 0px',
          marginBottom: 28,
        }}
      >
        {/* Hàng trên: search + sort + nút lọc */}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 280px', minWidth: 220 }}>
            <svg
              width="16" height="16" viewBox="0 0 16 16" fill="none"
              style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
            >
              <circle cx="7" cy="7" r="5" stroke="#9EA5AD" strokeWidth="1.6" />
              <path d="M11 11l3 3" stroke="#9EA5AD" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              placeholder={t.nav_search}
              value={filters.search}
              onChange={(e) => set('search', e.target.value)}
              style={{ ...inputStyle, paddingLeft: 36 }}
            />
          </div>

          <select
            value={filters.sort}
            onChange={(e) => set('sort', e.target.value)}
            style={{ ...inputStyle, width: 'auto', minWidth: 150, flex: '0 0 auto', cursor: 'pointer' }}
          >
            {sortOptions.map((o) => (
              <option key={o.value} value={o.value}>{t[o.key]}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            style={{
              height: 42, padding: '0 16px', borderRadius: 10, cursor: 'pointer',
              border: showAdvanced || activeCount > 0 ? '1.5px solid #e02020' : '1.5px solid var(--border-input)',
              background: showAdvanced || activeCount > 0 ? 'rgba(224, 32, 32, 0.08)' : '#fff',
              color: showAdvanced || activeCount > 0 ? '#e02020' : '#24292E',
              fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8,
              flex: '0 0 auto', fontFamily: 'inherit',
            }}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
              <path d="M2 4h12M4 8h8M6 12h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            {t.events_sort}
            {activeCount > 0 && (
              <span style={{
                background: '#e02020', color: '#fff', fontSize: 11, fontWeight: 700,
                minWidth: 18, height: 18, borderRadius: 9, display: 'flex',
                alignItems: 'center', justifyContent: 'center', padding: '0 5px',
              }}>{activeCount}</span>
            )}
          </button>
        </div>

        {/* Hàng dưới: bộ lọc nâng cao */}
        {showAdvanced && (
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 12, marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border-secondary)',
          }}>
            <div>
              <label style={labelStyle}>{t.events_category}</label>
              <select
                value={filters.category}
                onChange={(e) => set('category', e.target.value)}
                style={{ ...inputStyle, cursor: 'pointer' }}
              >
                <option value="">{t.events_all}</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{translateCategory(c, lang)}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={labelStyle}>{t.events_location}</label>
              <input
                type="text"
                placeholder={t.events_location_ph}
                value={filters.location}
                onChange={(e) => set('location', e.target.value)}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>{t.events_date_from}</label>
              <input
                type="date"
                value={filters.dateFrom}
                onChange={(e) => set('dateFrom', e.target.value)}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>{t.events_date_to}</label>
              <input
                type="date"
                value={filters.dateTo}
                onChange={(e) => set('dateTo', e.target.value)}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>{t.events_price_from}</label>
              <input
                type="number"
                placeholder="0"
                min={0}
                value={filters.minPrice}
                onChange={(e) => set('minPrice', e.target.value)}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>{t.events_price_to}</label>
              <input
                type="number"
                placeholder={t.ev_no_limit}
                min={0}
                value={filters.maxPrice}
                onChange={(e) => set('maxPrice', e.target.value)}
                style={inputStyle}
              />
            </div>
          </div>
        )}

        {hasAnyFilter && (
          <div style={{ marginTop: showAdvanced ? 14 : 12, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => setFilters(emptyFilters(tab))}
              style={{
                background: 'none', border: 'none', cursor: 'pointer',
                color: '#CD3636', fontSize: 13, fontWeight: 600, padding: 0,
                display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'inherit',
              }}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              {t.events_clear_filters}
            </button>
          </div>
        )}
      </div>

      {loading && (
        <div className="edp-loading">
          <div className="edp-spinner" />
          <span>{t.loading}</span>
        </div>
      )}

      {!loading && (
        <p style={{ fontSize: 13, color: '#9EA5AD', marginBottom: 16, fontWeight: 500 }}>
          {events.length > 0
            ? `${events.length} ${t.nav_events.toLowerCase()}`
            : ''}
        </p>
      )}

      {!loading && events.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 20px' }}>
          <p className="evp-empty" style={{ marginBottom: 8 }}>
            {t.events_empty_title}
          </p>
          {hasAnyFilter && (
            <button
              type="button"
              onClick={() => setFilters(emptyFilters(tab))}
              style={{
                marginTop: 6, padding: '8px 18px', borderRadius: 10, cursor: 'pointer',
                border: '1.5px solid var(--border-input)', background: 'var(--surface-primary)', color: 'var(--text-secondary)',
                fontSize: 14, fontWeight: 600, fontFamily: 'inherit',
              }}
            >
              {t.events_clear_filters}
            </button>
          )}
        </div>
      )}

      {!loading && events.length > 0 && (
        <div className="evp-grid">
          {events.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </div>
      )}
    </div>
  );
}

// useSearchParams() opts the tree into client-side rendering, so Next requires
// a Suspense boundary above it or the production build fails at prerender.
export default function EventsPage() {
  return (
    <Suspense fallback={null}>
      <EventsContent />
    </Suspense>
  );
}
