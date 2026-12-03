'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslation, fmt } from '@/lib/i18n';

interface SelectionTimerProps {
  /** When the time to choose runs out (ms since epoch). A new value starts again. */
  endsAt: number;
  /** Runs once when the time is up. */
  onExpire?: () => void;
  /** The box in the corner of the page, or the red strip across a dialog. */
  variant?: 'corner' | 'band';
}

const secondsLeft = (endsAt: number) => Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));

/**
 * The hourglass on the booking page: time left to choose before the choice
 * is cleared. Counts against the clock, not the number of ticks, so a
 * backgrounded tab still runs out on time, and two timers given the same
 * end always agree.
 */
export default function SelectionTimer({ endsAt, onExpire, variant = 'corner' }: SelectionTimerProps) {
  const { t } = useTranslation();
  const [left, setLeft] = useState(() => secondsLeft(endsAt));
  const expire = useRef(onExpire);
  useEffect(() => { expire.current = onExpire; }, [onExpire]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const s = secondsLeft(endsAt);
      setLeft(s);
      if (s === 0) {
        window.clearInterval(id);
        expire.current?.();
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [endsAt]);

  const time = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
  const low = left <= 60;
  const icon = (size: number) => (
    <svg className="tsp-timer__icon" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="11" stroke="currentColor" strokeWidth="1.5" opacity=".55" />
      <path d="M8 5.5h8M8 18.5h8M9 5.5c0 3 3 4 3 6.5S9 15.5 9 18.5M15 5.5c0 3-3 4-3 6.5s3 3.5 3 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M10.2 17.6c.6-1.4 1.8-2 1.8-2s1.2.6 1.8 2z" fill="currentColor" />
    </svg>
  );

  if (variant === 'band') {
    return (
      <div className={`tsp-tband ${low ? 'tsp-tband--low' : ''}`} role="timer" aria-label={fmt(t.ts_timer_aria, { time })}>
        {icon(18)}
        <strong aria-hidden="true">{time}</strong>
        <span>{t.ts_timer_label}</span>
      </div>
    );
  }
  return (
    <div
      className={`tsp-timer ${low ? 'tsp-timer--low' : ''}`}
      role="timer"
      aria-label={fmt(t.ts_timer_aria, { time })}
    >
      {icon(26)}
      <strong className="tsp-timer__time" aria-hidden="true">{time}</strong>
      <span className="tsp-timer__label">{t.ts_timer_label}</span>
    </div>
  );
}
