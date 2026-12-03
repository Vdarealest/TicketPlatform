'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import api from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

/** Switches between all orders and the payments waiting for a refund. */
export default function OrderTabs() {
  const { t } = useTranslation();
  const pathname = usePathname();
  // How many refunds are waiting, so the tab says so from either page.
  const [waiting, setWaiting] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const count = () => api.get('/admin/refunds')
      .then((res) => { if (!cancelled) setWaiting(Array.isArray(res.data) ? res.data.length : null); })
      .catch(() => {});
    void count();
    // The refunds page says when one was marked done.
    window.addEventListener('refunds-changed', count);
    return () => {
      cancelled = true;
      window.removeEventListener('refunds-changed', count);
    };
  }, [pathname]);

  const tabs = [
    { href: '/admin/orders', label: t.ad_or_tab_orders, count: null },
    { href: '/admin/orders/refunds', label: t.ad_rf_tab, count: waiting },
  ];
  return (
    <nav className="adm-bw-tabs" aria-label={t.ad_or_title}>
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          className={`adm-bw-tab ${pathname === tab.href ? 'adm-bw-tab--on' : ''}`}
          aria-current={pathname === tab.href ? 'page' : undefined}
        >
          {tab.label}
          {!!tab.count && <span className="adm-rf-count">{tab.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
