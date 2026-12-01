'use client';

import Link from 'next/link';
import { useTranslation } from '@/lib/i18n';

/** The 404 page, also shown in place of an event that does not exist. */
export default function NotFoundView({ kind = 'page' }: { kind?: 'page' | 'event' }) {
  const { t } = useTranslation();
  const isEvent = kind === 'event';
  return (
    <main className="nf-root">
      <p className="nf-code">404</p>
      <h1 className="nf-title">{isEvent ? t.nf_event_title : t.nf_title}</h1>
      <p className="nf-text">{isEvent ? t.nf_event_text : t.nf_text}</p>
      <div className="nf-actions">
        <Link href="/events" className="nf-btn nf-btn--primary">{t.nf_browse}</Link>
        <Link href="/" className="nf-btn">{t.nf_home}</Link>
      </div>
    </main>
  );
}
