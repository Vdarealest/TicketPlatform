'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslation } from '@/lib/i18n';

/** Switches between the review queue and the filter words. */
export default function ReviewTabs() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const tabs = [
    { href: '/admin/reviews', label: t.ad_bw_tab_queue },
    { href: '/admin/reviews/words', label: t.ad_bw_tab_words },
  ];
  return (
    <nav className="adm-bw-tabs" aria-label={t.ad_nav_reviews}>
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          className={`adm-bw-tab ${pathname === tab.href ? 'adm-bw-tab--on' : ''}`}
          aria-current={pathname === tab.href ? 'page' : undefined}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
