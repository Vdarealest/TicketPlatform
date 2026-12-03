'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from '@/lib/i18n';

interface LeaveGuardProps {
  /** Something is chosen that leaving would throw away. */
  active: boolean;
  /** Dialog text; the seat page's wording when left out. */
  title?: string;
  body?: string;
  stayLabel?: string;
  goLabel?: string;
  /**
   * Runs when the buyer confirms leaving by a link or Back, before going
   * (e.g. letting go of held seats). Not on closing the tab: the browser
   * gives no time for that.
   */
  onLeave?: () => Promise<unknown> | void;
}

const GUARD_KEY = '__vxLeaveGuard';

/**
 * Asks before the buyer leaves the booking page with seats or tickets chosen:
 * - a link on the page (header, back to the event…): our own dialog;
 * - the browser's Back button: our own dialog (a spare history entry
 *   catches the first Back);
 * - closing the tab, reloading, typing another address: the browser's own
 *   prompt, the only one browsers allow there.
 * Going on to checkout (router.push) is not a link click, so it never asks.
 */
export default function LeaveGuard({ active, title, body, stayLabel, goLabel, onLeave }: LeaveGuardProps) {
  const { t } = useTranslation();
  const router = useRouter();
  // Where to go if the buyer confirms: a URL, or 'back' for the Back button.
  const [pending, setPending] = useState<string | null>(null);
  const activeRef = useRef(active);
  const leaving = useRef(false);
  const ignorePop = useRef(false);
  const stayRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { activeRef.current = active; }, [active]);

  // Back button: a spare entry on top of this page while something is chosen.
  useEffect(() => {
    const guarded = !!(window.history.state as Record<string, unknown> | null)?.[GUARD_KEY];
    if (active && !guarded) {
      window.history.pushState({ ...(window.history.state ?? {}), [GUARD_KEY]: true }, '', window.location.href);
    } else if (!active && guarded && !leaving.current) {
      // The choice was dropped: take the spare entry away again so Back
      // works first time.
      ignorePop.current = true;
      window.history.back();
    }
  }, [active]);

  useEffect(() => {
    const onPop = () => {
      if (ignorePop.current) { ignorePop.current = false; return; }
      if (!activeRef.current || leaving.current) return;
      // Back took the spare entry: still on this page. Ask, and put it back.
      window.history.pushState({ ...(window.history.state ?? {}), [GUARD_KEY]: true }, '', window.location.href);
      setPending('back');
    };
    const onClick = (e: MouseEvent) => {
      if (!activeRef.current || leaving.current) return;
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setPending(url.origin === window.location.origin ? url.pathname + url.search + url.hash : url.href);
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!activeRef.current || leaving.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('popstate', onPop);
    document.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    stayRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPending(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pending]);

  if (!pending) return null;

  const leave = async () => {
    leaving.current = true;
    const to = pending;
    setPending(null);
    // Never kept waiting long: the server lets the seats go by itself later anyway.
    if (onLeave) {
      await Promise.race([
        Promise.resolve(onLeave()).catch(() => {}),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
    }
    if (to === 'back') {
      // Past the spare entry and this page, to where the buyer came from.
      window.history.go(-2);
    } else if (/^https?:/.test(to)) {
      window.location.href = to;
    } else {
      router.push(to);
    }
  };

  return (
    <div className="tsp-timeup" role="alertdialog" aria-modal="true" aria-labelledby="leave-title" aria-describedby="leave-body">
      <div className="tsp-timeup__box">
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3.5 2.5 20h19L12 3.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M12 10v4.5M12 17v.3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
        <h2 id="leave-title">{title ?? t.ts_leave_title}</h2>
        <p id="leave-body">{body ?? t.ts_leave_body}</p>
        <div className="tsp-leave__actions">
          <button type="button" className="tsp-leave__go" onClick={leave}>{goLabel ?? t.ts_leave_go}</button>
          <button ref={stayRef} type="button" className="tsp-reserve-btn" onClick={() => setPending(null)}>{stayLabel ?? t.ts_leave_stay}</button>
        </div>
      </div>
    </div>
  );
}
