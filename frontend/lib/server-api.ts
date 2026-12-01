import { cache } from 'react';
import type { EventDetail } from './types';
import { API_URL } from './config';

// Server-side reads for metadata, the event page's first render and the
// sitemap. The backend runs on Render's free tier, which can take ~20s to
// wake up; a page must never hang on that, so every call gives up quickly and
// returns null, and the page falls back to fetching in the browser.
const API = API_URL;
const TIMEOUT_MS = 4000;

async function getJson<T>(path: string, revalidate: number): Promise<T | null> {
  try {
    const res = await fetch(`${API}${path}`, {
      next: { revalidate },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export interface EventLookup {
  event: EventDetail | null;
  /** The API answered that this event does not exist (404, or a bad id). */
  missing: boolean;
}

// cache(): generateMetadata and the page both ask for the same event during
// one request; this makes it a single backend call. "Missing" is kept apart
// from "no answer": a sleeping backend must not turn a real event into a 404.
export const lookupEvent = cache(async (id: string): Promise<EventLookup> => {
  try {
    const res = await fetch(`${API}/events/${encodeURIComponent(id)}`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404 || res.status === 400) return { event: null, missing: true };
    if (!res.ok) return { event: null, missing: false };
    return { event: (await res.json()) as EventDetail, missing: false };
  } catch {
    return { event: null, missing: false };
  }
});

export const getEvent = async (id: string) => (await lookupEvent(id)).event;

export const getEvents = () => getJson<EventDetail[]>('/events', 600);
