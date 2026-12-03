'use client';

import { useEffect, useState } from 'react';
import api from '../../../lib/api';
import { formatCurrencyVND } from '../../../lib/format';
import { useTranslation, fmt, type TranslationKey } from '../../../lib/i18n';
import OrderTabs from './OrderTabs';
import OrderDetail from './OrderDetail';

/** Lower case, no accents, so "khoi vu" finds "KHÔI VŨ". */
const searchKey = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

interface OrderItem {
  id: number;
  status: string;
  createdAt: string;
  expiresAt: string;
  user: { id: number; email: string } | null;
  guestEmail: string | null;
  ticket: {
    id: number;
    type: string;
    price: number;
    event: { id: number; title: string } | null;
  } | null;
  seat: { id: number; label: string } | null;
}

const STATUS_OPTIONS: { value: string; labelKey: TranslationKey }[] = [
  { value: '', labelKey: 'ad_st_all' },
  { value: 'HOLD', labelKey: 'ad_st_hold' },
  { value: 'CONFIRMED', labelKey: 'ad_st_confirmed' },
  { value: 'EXPIRED', labelKey: 'ad_st_expired' },
  { value: 'CANCELLED', labelKey: 'ad_st_cancelled' },
];

const STATUS_KEY: Record<string, TranslationKey> = {
  HOLD: 'ad_st_hold',
  CONFIRMED: 'ad_st_confirmed',
  EXPIRED: 'ad_st_expired',
  CANCELLED: 'ad_st_cancelled',
};

const STATUS_CLASS: Record<string, string> = {
  HOLD: 'admin-badge--hold',
  CONFIRMED: 'admin-badge--confirmed',
  EXPIRED: 'admin-badge--expired',
  CANCELLED: 'admin-badge--cancelled',
};

export default function AdminOrders() {
  const { t } = useTranslation();
  const statusLabel = (s: string) => (STATUS_KEY[s] ? t[STATUS_KEY[s]] : s);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);

  const load = (status?: string) => {
    setLoading(true);
    const params = status ? `?status=${status}` : '';
    api
      .get(`/admin/orders${params}`)
      .then((res) => setOrders(res.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => load(), []);

  const handleFilter = (status: string) => {
    setFilter(status);
    load(status || undefined);
  };

  const q = searchKey(query.trim().replace(/^#/, ''));
  const shown = !q ? orders : orders.filter((o) =>
    String(o.id) === q
    || searchKey(`${o.user?.email ?? ''} ${o.guestEmail ?? ''} ${o.ticket?.event?.title ?? ''} ${o.ticket?.type ?? ''} ${o.seat?.label ?? ''}`).includes(q));

  return (
    <>
      <div className="admin-page-header">
        <h1 className="admin-page-title">{t.ad_or_title}</h1>
        <span style={{ fontSize: 13, color: '#9ea5ad' }}>
          {fmt(t.ad_or_total, { n: orders.length })}
        </span>
      </div>
      <OrderTabs />

      <div className="adm-toolbar">
        <input
          type="search"
          className="admin-form-input adm-toolbar__search"
          placeholder={t.ad_or_search_ph}
          aria-label={t.ad_or_search_ph}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="adm-toolbar__chips">
        {STATUS_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            className={`admin-btn admin-btn--sm ${filter === opt.value ? 'admin-btn--primary' : 'admin-btn--ghost'}`}
            onClick={() => handleFilter(opt.value)}
          >
            {t[opt.labelKey]}
          </button>
        ))}
        </div>
      </div>

      {loading ? (
        <div className="admin-loading">
          <div className="edp-spinner" />
        </div>
      ) : shown.length === 0 ? (
        <div className="admin-empty">{t.ad_or_empty}</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Email</th>
                <th>{t.ad_th_event}</th>
                <th>{t.ad_th_ticket_type}</th>
                <th>{t.ad_th_seat}</th>
                <th>{t.ad_th_price}</th>
                <th>{t.ad_th_status}</th>
                <th>{t.ad_th_created}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((o) => (
                <tr key={o.id} className="adm-row-link" onClick={() => setOpenId(o.id)}>
                  <td style={{ fontWeight: 600 }}>
                    <button type="button" className="adm-row-link__btn" onClick={(e) => { e.stopPropagation(); setOpenId(o.id); }} aria-label={`${t.ad_od_title} #${o.id}`}>
                      {o.id}
                    </button>
                  </td>
                  <td>{o.user?.email || o.guestEmail || '—'}</td>
                  <td style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {o.ticket?.event?.title || '—'}
                  </td>
                  <td>{o.ticket?.type || '—'}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                    {o.seat?.label || '—'}
                  </td>
                  <td style={{ fontWeight: 600 }}>
                    {o.ticket ? formatCurrencyVND(o.ticket.price) : '—'}
                  </td>
                  <td>
                    <span className={`admin-badge ${STATUS_CLASS[o.status] || ''}`}>
                      {statusLabel(o.status)}
                    </span>
                  </td>
                  <td style={{ color: '#9ea5ad', fontSize: 12 }}>
                    {new Date(o.createdAt).toLocaleString('vi-VN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {openId !== null && <OrderDetail id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}
