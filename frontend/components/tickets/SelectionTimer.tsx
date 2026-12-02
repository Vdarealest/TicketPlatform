'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslation, fmt } from '@/lib/i18n';

interface SelectionTimerProps {
  /** How long the buyer has to choose. */
  minutes: number;
  /** Runs once when the time is up. Remount (change the key) to start again. */
  onExpire: () => void;
}

/**
 * The hourglass in the corner of the booking page: time left to choose
 * before the choice is cleared. Counts against the clock, not the number
 * of ticks, so a backgrounded tab still runs out on time.
 */
export default function SelectionTimer({ minutes, onExpire }: SelectionTimerProps) {
  const { t } = useTranslation();
  const [left, setLeft] = useState(minutes * 60);
  const expire = useRef(onExpire);
  useEffect(() => { expire.current = onExpire; }, [onExpire]);

  useEffect(() => {
    const end = Date.now() + minutes * 60_000;
    const id = window.setInterval(() => {
      const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) {
        window.clearInterval(id);
        expire.current();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [minutes]);

  const time = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
  return (
    <div
      className={`tsp-timer ${left <= 60 ? 'tsp-timer--low' : ''}`}
      role="timer"
      aria-label={fmt(t.ts_timer_aria, { time })}
    >
      <svg className="tsp-timer__icon" width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="11" stroke="currentColor" strokeWidth="1.5" opacity=".55" />
        <path d="M8 5.5h8M8 18.5h8M9 5.5c0 3 3 4 3 6.5S9 15.5 9 18.5M15 5.5c0 3-3 4-3 6.5s3 3.5 3 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M10.2 17.6c.6-1.4 1.8-2 1.8-2s1.2.6 1.8 2z" fill="currentColor" />
      </svg>
      <strong className="tsp-timer__time" aria-hidden="true">{time}</strong>
      <span className="tsp-timer__label">{t.ts_timer_label}</span>
    </div>
  );
}
