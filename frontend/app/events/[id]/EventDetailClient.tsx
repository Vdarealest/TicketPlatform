'use client';

import { useEffect, useState, useCallback, useRef, useSyncExternalStore } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';

import api, { apiErrorMessage } from '@/lib/api';
import { useTranslation, translateCategory, fmt } from '@/lib/i18n';
import { formatCurrencyVND, displayTierName } from '@/lib/format';
import { ticketColorMap } from '@/lib/seatColors';
import { ticketAvailability, mappedTicketIds, layoutSections } from '@/lib/ticketAvailability';
import { cdnImage, cdnSrcSet, BLUR_BACKDROP_WIDTH } from '@/lib/image';
import { upcomingLabel, effectiveSaleStatus } from '@/lib/eventStatus';
import type { EventDetail, EventSummary, SeatLayout } from '@/lib/types';
import { backendUrl } from '@/lib/config';
import NotFoundView from '@/components/common/NotFoundView';
import EventCard from '@/components/events/EventCard';
import VenueSeatMap from '@/components/tickets/VenueSeatMap';

// ─── helpers ──────────────────────────────────────────────────────────────────

const VN_TZ = 'Asia/Ho_Chi_Minh';

const AVATAR_COLORS = ['#e02020', '#0f35ff', '#007aff', '#34aadc', '#10b981', '#f59e0b', '#8b5cf6'];

// Reviews no longer carry the reviewer's email (it was public), so colour
// and initials come from the user id and the display name.
function avatarColor(userId: number) {
  return AVATAR_COLORS[userId % AVATAR_COLORS.length];
}

function userInitials(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length >= 2
    ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    : name.slice(0, 2).toUpperCase();
}

function decodeJwt(token: string) {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch { return null; }
}

function fmtRelative(dateStr: string, t: ReturnType<typeof useTranslation>['t']) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t.edp_review_just_now;
  if (mins < 60) return `${mins} ${t.edp_review_mins_ago}`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ${t.edp_review_hours_ago}`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} ${t.edp_review_days_ago}`;
  return new Date(dateStr).toLocaleDateString('vi-VN', { timeZone: VN_TZ, day: 'numeric', month: 'short', year: 'numeric' });
}

// ─── star SVG ─────────────────────────────────────────────────────────────────

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path
        d="M8 1.5l1.76 3.57 3.94.57-2.85 2.78.67 3.93L8 10.67l-3.52 1.68.67-3.93L2.3 5.64l3.94-.57L8 1.5z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StarRating({ rating }: { rating: number }) {
  return (
    <span className="edp-review-card__stars">
      {[1, 2, 3, 4, 5].map((i) => (
        <StarIcon key={i} filled={i <= rating} />
      ))}
    </span>
  );
}

// ─── types ────────────────────────────────────────────────────────────────────

interface ReviewUser {
  id: number;
  /** Display name from the API; never the email. */
  name: string;
  avatarUrl: string | null;
}

interface ReviewItem {
  id: number;
  rating: number;
  comment: string;
  createdAt: string;
  user: ReviewUser;
}

/** The viewer's own review, whatever moderation decided about it. */
interface MyReview extends ReviewItem {
  status: 'APPROVED' | 'PENDING' | 'REJECTED';
}

// ─── review section ───────────────────────────────────────────────────────────

function ReviewSection({ eventId, eventEndTime }: { eventId: number; eventEndTime?: string }) {
  const { t } = useTranslation();
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [total, setTotal] = useState(0);
  const [avgRating, setAvgRating] = useState(0);
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState<{ type: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [mine, setMine] = useState<MyReview | null>(null);
  // True while the viewer is changing their existing review in the form.
  const [editing, setEditing] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  // Read once per mount; a lazy initializer keeps Date.now() out of render.
  const [now] = useState(() => Date.now());
  const eventEnded = eventEndTime ? new Date(eventEndTime).getTime() < now : false;
  // localStorage only exists in the browser. Reading it during render made
  // the server HTML (logged out) differ from a logged-in browser's first
  // render and broke hydration, so it is read after mount instead.
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  const fetchReviews = useCallback(async () => {
    try {
      const res = await api.get(`/reviews/event/${eventId}`);
      setReviews(res.data.reviews);
      setTotal(res.data.total);
      setAvgRating(res.data.avgRating);
      setMine(res.data.mine ?? null);
    } catch { /* ignore */ }
  }, [eventId]);

  useEffect(() => {
    fetchReviews();
    const token = localStorage.getItem('access_token');
    setIsLoggedIn(!!token);
    if (token) {
      const payload = decodeJwt(token);
      if (payload?.sub) setCurrentUserId(payload.sub);
    }
  }, [fetchReviews]);

  const alreadyReviewed = !!mine || (currentUserId
    ? reviews.some((r) => r.user.id === currentUserId)
    : false);

  const handleSubmit = async () => {
    if (rating === 0) { setFormMsg({ type: 'error', text: t.edp_review_select_star }); return; }
    if (!comment.trim()) { setFormMsg({ type: 'error', text: t.edp_review_enter_comment }); return; }

    setSubmitting(true);
    setFormMsg(null);
    try {
      const res = editing && mine
        ? await api.patch(`/reviews/${mine.id}`, { rating, comment })
        : await api.post(`/reviews/event/${eventId}`, { rating, comment });
      // Moderation may hold it back for an admin instead of publishing it.
      setFormMsg(res.data?.status === 'PENDING'
        ? { type: 'info', text: t.edp_review_pending_sent }
        : { type: 'success', text: editing ? t.edp_review_updated : t.edp_review_thanks });
      setRating(0);
      setComment('');
      setEditing(false);
      fetchReviews();
    } catch (err) {
      setFormMsg({ type: 'error', text: apiErrorMessage(err, t.edp_review_fail) });
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = () => {
    if (!mine) return;
    setRating(mine.rating);
    setComment(mine.comment);
    setFormMsg(null);
    setEditing(true);
    // The form opens above the list; bring it into view (matters on phones).
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };

  const cancelEdit = () => {
    setEditing(false);
    setRating(0);
    setComment('');
    setFormMsg(null);
  };

  const handleDelete = async (reviewId: number) => {
    if (!window.confirm(t.edp_review_delete_confirm)) return;
    try {
      await api.delete(`/reviews/${reviewId}`);
      setEditing(false);
      setFormMsg(null);
      fetchReviews();
    } catch { /* ignore */ }
  };

  /** Edit / delete for the viewer's own review, wherever it is shown. */
  const ownActions = (reviewId: number) => (
    <div className="edp-review-own">
      <button type="button" className="edp-review-card__delete" onClick={startEdit}>
        {t.edp_review_edit}
      </button>
      <button type="button" className="edp-review-card__delete" onClick={() => handleDelete(reviewId)}>
        {t.edp_review_delete}
      </button>
    </div>
  );

  return (
    <section className="edp-reviews">
      <div className="edp-reviews__header">
        <h2 className="edp-reviews__title edp-section-title">{t.edp_reviews_title}</h2>
        {total > 0 && (
          <div className="edp-reviews__summary">
            <span className="edp-reviews__avg">{avgRating}</span>
            <StarRating rating={Math.round(avgRating)} />
            <span className="edp-reviews__count">({total} {t.edp_reviews_count})</span>
          </div>
        )}
      </div>

      {/* form */}
      {eventEnded && isLoggedIn && (!alreadyReviewed || editing) && (
        <div className="edp-review-form" ref={formRef}>
          <p className="edp-review-form__label">{editing ? t.edp_review_edit_title : t.edp_review_share}</p>

          <div className="edp-review-form__stars">
            {[1, 2, 3, 4, 5].map((i) => (
              <button
                key={i}
                type="button"
                className={`edp-review-form__star ${i <= (hoverRating || rating) ? 'edp-review-form__star--active' : ''}`}
                onClick={() => setRating(i)}
                onMouseEnter={() => setHoverRating(i)}
                onMouseLeave={() => setHoverRating(0)}
                aria-label={`${i} sao`}
              >
                <svg width="24" height="24" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M8 1.5l1.76 3.57 3.94.57-2.85 2.78.67 3.93L8 10.67l-3.52 1.68.67-3.93L2.3 5.64l3.94-.57L8 1.5z"
                    fill={i <= (hoverRating || rating) ? 'currentColor' : 'none'}
                    stroke="currentColor"
                    strokeWidth="1"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            ))}
          </div>

          <textarea
            className="edp-review-form__textarea"
            placeholder={t.edp_review_placeholder}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
          />

          <div className="edp-review-form__actions">
            {editing && (
              <button type="button" className="edp-review-form__cancel" onClick={cancelEdit} disabled={submitting}>
                {t.edp_review_cancel}
              </button>
            )}
            <button
              className="edp-review-form__submit"
              onClick={handleSubmit}
              disabled={submitting}
            >
              {submitting ? t.edp_review_submitting : editing ? t.edp_review_save : t.edp_review_submit}
            </button>
          </div>

          {formMsg && (
            <p className={`edp-review-form__msg edp-review-form__msg--${formMsg.type}`}>
              {formMsg.text}
            </p>
          )}
        </div>
      )}

      {!eventEnded && (
        <p className="edp-reviews__later">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 1.8l1.8 3.7 4 .6-2.9 2.8.7 4L8 11l-3.6 1.9.7-4L2.2 6.1l4-.6L8 1.8z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
          </svg>
          {t.edp_review_after}
        </p>
      )}

      {eventEnded && !isLoggedIn && (
        <p className="edp-review-form__msg edp-review-form__msg--info" style={{ marginBottom: 16 }}>
          <Link href="/login" style={{ color: '#e02020', fontWeight: 600 }}>{t.nav_login}</Link> {t.edp_review_login}
        </p>
      )}

      {eventEnded && isLoggedIn && alreadyReviewed && !editing && (
        // Right after sending, the result ("thanks" / "sent for approval" /
        // "updated") takes the place of the standing status line.
        <div className={`edp-review-form__msg edp-review-form__msg--${formMsg && formMsg.type !== 'error' ? formMsg.type : 'info'} edp-review-notice`}>
          <span>
            {formMsg && formMsg.type !== 'error'
              ? formMsg.text
              : mine?.status === 'PENDING'
                ? t.edp_review_pending
                : mine?.status === 'REJECTED'
                  ? t.edp_review_rejected
                  : t.edp_review_already}
          </span>
          {/* An approved review has these on its own card in the list below. */}
          {mine && mine.status !== 'APPROVED' && ownActions(mine.id)}
        </div>
      )}

      {/* review list */}
      {reviews.length > 0 ? (
        <div className="edp-review-list">
          {reviews.map((r) => {
            const avatarSrc = r.user.avatarUrl
              ? backendUrl(r.user.avatarUrl)
              : null;
            const displayName = r.user.name;

            return (
              <div key={r.id} className="edp-review-card">
                <div className="edp-review-card__top">
                  <div
                    className="edp-review-card__avatar"
                    style={avatarSrc ? undefined : { background: avatarColor(r.user.id) }}
                  >
                    {avatarSrc ? (
                      <img src={avatarSrc} alt="" />
                    ) : (
                      userInitials(r.user.name)
                    )}
                  </div>
                  <div className="edp-review-card__info">
                    <span className="edp-review-card__name">{displayName}</span>
                    <span className="edp-review-card__date">{fmtRelative(r.createdAt, t)}</span>
                  </div>
                  <StarRating rating={r.rating} />
                </div>
                <p className="edp-review-card__comment">{r.comment}</p>
                {currentUserId === r.user.id && !editing && ownActions(r.id)}
              </div>
            );
          })}
        </div>
      ) : (
        eventEnded && (
          <p className="edp-reviews__empty">{t.edp_review_empty}</p>
        )
      )}
    </section>
  );
}

// ─── buy button ───────────────────────────────────────────────────────────────

/**
 * The single buy CTA in the hero card, plus the note under it. Keeps the three
 * sale states (on sale / ended / not open yet) described in one place.
 */
function SaleAction({ event, price }: { event: EventDetail; price: string | null }) {
  const { t, lang } = useTranslation();
  const status = effectiveSaleStatus(event);
  // Price and button share one row, like a checkout bar.
  const row = (button: React.ReactNode) => (
    <div className="edp-stage__buy">
      {price && (
        <div className="edp-stage__price">
          <span className="edp-stage__price-key">{t.edp_price_from}</span>
          <span className="edp-stage__price-val">{price}</span>
        </div>
      )}
      {button}
    </div>
  );

  if (status === 'ON_SALE') {
    return (
      <>
        {row(
          <Link href={`/events/${event.id}/tickets`} className="edp-stage__cta">
            {t.edp_select_ticket}
          </Link>,
        )}
        <p className="edp-stage__note">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 1.5 2.5 3.5v4c0 3.4 2.3 6 5.5 7 3.2-1 5.5-3.6 5.5-7v-4L8 1.5z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
            <path d="m5.5 8 1.8 1.8L10.8 6.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          {t.edp_secure_note}
        </p>
      </>
    );
  }

  if (status === 'ENDED') {
    return (
      <>
        {row(
          <button className="edp-stage__cta edp-stage__cta--off" disabled>
            {lang === 'en' ? 'Sale ended' : 'Đã kết thúc'}
          </button>,
        )}
        <p className="edp-stage__note">
          🏁 {lang === 'en' ? 'This event has ended.' : 'Sự kiện này đã kết thúc.'}
        </p>
      </>
    );
  }

  return (
    <>
      {row(
        <button className="edp-stage__cta edp-stage__cta--off" disabled>
          {lang === 'en' ? 'Not on sale yet' : 'Chưa mở bán'}
        </button>,
      )}
      <p className="edp-stage__note">
        ⏳ {upcomingLabel(event.saleOpenAt, lang === 'en' ? 'en' : 'vi')}
      </p>
    </>
  );
}

// ─── dates ────────────────────────────────────────────────────────────────────

/**
 * "19:00 – 22:00 · Thứ Bảy, 12/12/2026" — one line for start and end. An
 * event that runs past midnight names both days instead.
 * Always Vietnam time: the event happens there, and the server (UTC on
 * Vercel) renders this page first — formatting in the machine's own zone
 * made server and browser disagree and broke hydration.
 */
function eventWhen(start: string | undefined, end: string | undefined, lang: string) {
  if (!start) return null;
  const locale = lang === 'en' ? 'en-US' : 'vi-VN';
  const day = (d: Date) =>
    d.toLocaleDateString(locale, lang === 'en'
      ? { timeZone: VN_TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
      : { timeZone: VN_TZ, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  const clock = (d: Date) =>
    d.toLocaleTimeString(locale, { timeZone: VN_TZ, hour: '2-digit', minute: '2-digit' });

  const s = new Date(start);
  const e = end ? new Date(end) : null;
  if (!e) return { time: clock(s), date: day(s), line: `${clock(s)} · ${day(s)}` };
  if (day(s) === day(e)) {
    const time = `${clock(s)} – ${clock(e)}`;
    return { time, date: day(s), line: `${time} · ${day(s)}` };
  }
  const line = `${clock(s)} ${day(s)} – ${clock(e)} ${day(e)}`;
  return { time: null, date: null, line };
}

// ─── content blocks ───────────────────────────────────────────────────────────

const ABOUT_CLAMP = 420;

/** The description, folded after a few lines when it is long. */
function AboutText({ text }: { text: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const long = text.length > ABOUT_CLAMP;
  return (
    <div className="edp-about">
      <p className={`edp-desc__text${long && !open ? ' edp-desc__text--clamped' : ''}`}>{text}</p>
      {long && (
        <button type="button" className="edp-about__more" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? t.edp_read_less : t.edp_read_more}
        </button>
      )}
    </div>
  );
}

/** Google Maps embed for the venue. The plain embed URL needs no API key. */
function VenueMap({ query }: { query: string }) {
  const { t } = useTranslation();
  const q = encodeURIComponent(query);
  return (
    <section className="edp-info edp-map">
      <h2 className="edp-section-title">{t.edp_venue_map}</h2>
      <p className="edp-map__address">{query}</p>
      <div className="edp-map__frame">
        <iframe
          title={t.edp_venue_map}
          src={`https://maps.google.com/maps?q=${q}&z=15&output=embed`}
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>
      <a
        className="edp-map__link"
        href={`https://www.google.com/maps/search/?api=1&query=${q}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t.edp_open_map} ↗
      </a>
    </section>
  );
}

/**
 * The tiers as a row of cards under the hero, cheapest first: colour bar,
 * name, price, seats left, and what the tier includes (folded to two lines,
 * "Xem tất cả" opens it). The colour matches the seat map.
 */
function TierCards({ event }: { event: EventDetail }) {
  const { t } = useTranslation();
  const tickets = event.tickets ?? [];
  const rowRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  if (tickets.length === 0) return null;

  // Colours are assigned in the API's order, as on the seat selection page.
  const colors = ticketColorMap(layoutSections(event) ?? [], tickets);
  const mapped = mappedTicketIds(event);
  const sorted = [...tickets].sort((a, b) => a.price - b.price);
  const scroll = (dir: number) =>
    rowRef.current?.scrollBy({ left: dir * rowRef.current.clientWidth * 0.8, behavior: 'smooth' });
  const toggle = (id: number) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  return (
    <section className="edp-tiers" aria-label={t.edp_ticket_info}>
      <div className="edp-tiers__head">
        <h2 className="edp-section-title">{t.edp_ticket_info}</h2>
        {sorted.length > 3 && (
          <div className="edp-tiers__nav">
            <button type="button" onClick={() => scroll(-1)} aria-label={t.edp_prev}>‹</button>
            <button type="button" onClick={() => scroll(1)} aria-label={t.edp_next}>›</button>
          </div>
        )}
      </div>
      <div className="edp-tiers__row" ref={rowRef}>
        {sorted.map((ticket) => {
          const a = ticketAvailability(ticket, mapped);
          const state = !a.released ? 'off' : a.available === 0 ? 'out' : 'ok';
          const desc = ticket.description?.trim();
          const isOpen = open.has(ticket.id);
          return (
            <article
              key={ticket.id}
              className={`edp-tier edp-tier--${state}`}
              style={{ '--tier': colors.get(ticket.id) } as React.CSSProperties}
            >
              <div className="edp-tier__top">
                <span className="edp-tier__name">{displayTierName(ticket.type)}</span>
                <span className="edp-tier__price">{formatCurrencyVND(ticket.price)}</span>
              </div>
              <span className="edp-tier__left">
                {state === 'off'
                  ? t.edp_tier_not_released
                  : state === 'out'
                    ? t.edp_tier_sold_out
                    : fmt(t.edp_tier_left, { n: a.available.toLocaleString('vi-VN') })}
              </span>
              {desc && (
                <>
                  <p className={`edp-tier__desc${isOpen ? '' : ' edp-tier__desc--clamped'}`}>{desc}</p>
                  {desc.length > 90 && (
                    <button type="button" className="edp-tier__more" onClick={() => toggle(ticket.id)} aria-expanded={isOpen}>
                      {isOpen ? t.edp_read_less : t.edp_see_all}
                    </button>
                  )}
                </>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The seat map, dimmed and not clickable, behind a "start buying" panel: a
 * preview of the venue that sends the buyer to the real picker. Only for
 * events with a drawn map.
 */
const noSubscribe = () => () => {};

function SeatPreview({ event, onSale }: { event: EventDetail; onSale: boolean }) {
  const { t } = useTranslation();
  const sections = layoutSections(event);
  const layout = event.seatLayout?.sections?.length ? event.seatLayout : event.venue?.layout;
  // The map is decoration here; drawing it only in the browser keeps its
  // price tooltips (Intl formatting differs between Node and browsers) from
  // failing hydration.
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  if (!sections || !layout) return null;
  return (
    <section className="edp-seatpv">
      <div className="edp-seatpv__map" aria-hidden="true" inert>
        {inBrowser && <VenueSeatMap
          layout={layout as SeatLayout}
          tickets={event.tickets ?? []}
          selectedSeats={[]}
          onSelectSeat={() => {}}
          busy
        />}
      </div>
      <div className="edp-seatpv__panel">
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3 9a2 2 0 0 0 0 4v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3a2 2 0 0 0 0-4V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v3z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
          <path d="M14 4v14" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2 2.5"/>
        </svg>
        <h2>{onSale ? t.edp_seatpv_title : t.edp_seatpv_title_off}</h2>
        <p>{onSale ? t.edp_seatpv_desc : t.edp_seatpv_desc_off}</p>
        {onSale && (
          <Link href={`/events/${event.id}/tickets`} className="edp-seatpv__cta">
            {t.edp_seatpv_cta}
          </Link>
        )}
      </div>
    </section>
  );
}

const SIMILAR_COUNT = 6;

/**
 * Other events to look at: same category first, events still to come before
 * ended ones, soonest first.
 */
function SimilarEvents({ event }: { event: EventDetail }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<EventSummary[] | null>(null);

  useEffect(() => {
    let alive = true;
    api.get<EventSummary[]>('/events')
      .then((res) => {
        if (!alive) return;
        const rank = (e: EventSummary) =>
          (e.category === event.category ? 0 : 2) + (effectiveSaleStatus(e) === 'ENDED' ? 1 : 0);
        const picked = res.data
          .filter((e) => e.id !== event.id)
          .sort((a, b) => rank(a) - rank(b)
            || new Date(a.startTime ?? 0).getTime() - new Date(b.startTime ?? 0).getTime())
          .slice(0, SIMILAR_COUNT);
        setItems(picked);
      })
      .catch(() => alive && setItems([]));
    return () => { alive = false; };
  }, [event.id, event.category]);

  if (!items || items.length === 0) return null;
  return (
    <section className="edp-similar">
      <h2 className="edp-section-title">{t.edp_similar}</h2>
      <div className="home-grid edp-similar__grid">
        {items.map((e) => <EventCard key={e.id} event={e} />)}
      </div>
    </section>
  );
}

function Breadcrumb({ title }: { title: string }) {
  const { t } = useTranslation();
  return (
    <nav className="edp-crumbs" aria-label="Breadcrumb">
      <Link href="/">{t.edp_crumb_home}</Link>
      <span aria-hidden="true">›</span>
      <Link href="/events">{t.edp_crumb_events}</Link>
      <span aria-hidden="true">›</span>
      <span aria-current="page">{title}</span>
    </nav>
  );
}

/**
 * Phone-only bar with the price and the buy button, shown once the hero's
 * own button has scrolled out of view.
 */
function MobileBuyBar({ event, price, ctaRef }: {
  event: EventDetail;
  price: string;
  ctaRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);

  useEffect(() => {
    const el = ctaRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setShow(!entry.isIntersecting && entry.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [ctaRef]);

  return (
    <div className={`edp-mbar${show ? ' edp-mbar--show' : ''}`} aria-hidden={!show}>
      <div className="edp-mbar__price">
        <span className="edp-mbar__from">{t.edp_price_from}</span>
        <strong>{price}</strong>
      </div>
      <Link href={`/events/${event.id}/tickets`} className="edp-mbar__cta" tabIndex={show ? 0 : -1}>
        {t.edp_select_ticket}
      </Link>
    </div>
  );
}

// ─── page ─────────────────────────────────────────────────────────────────────

// `initialEvent` is fetched on the server (see page.tsx) so the first HTML
// already has the content. It can be null when the backend was too slow to
// answer (Render cold start); the client fetch below then fills it in, and it
// also refreshes data the server may have cached for a minute.
export default function EventDetailClient({ initialEvent }: { initialEvent: EventDetail | null }) {
  const { t, lang } = useTranslation();
  const params = useParams();
  const [event, setEvent] = useState<EventDetail | null>(initialEvent);
  const [loadState, setLoadState] = useState<'ok' | 'missing' | 'failed'>('ok');
  // The hero's buy button; the phone bar appears once it scrolls away.
  const heroCtaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get(`/events/${params.id}`)
      .then((res) => { setEvent(res.data); setLoadState('ok'); })
      .catch((err) => {
        const status = err?.response?.status;
        setLoadState(status === 404 || status === 400 ? 'missing' : 'failed');
      });
  }, [params.id]);

  // The server render usually decides this already (notFound()); this covers
  // the case where it could not reach the API and the browser had to ask.
  if (loadState === 'missing') return <NotFoundView kind="event" />;
  if (!event && loadState === 'failed') {
    return (
      <div className="tsp-error">
        <p>{t.edp_load_failed}</p>
        <button type="button" className="tsp-error__link" onClick={() => window.location.reload()}>{t.ad_retry}</button>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="edp-loading">
        <div className="edp-spinner" />
        <span>{t.loading}</span>
      </div>
    );
  }

  const tickets: EventDetail['tickets'] = event.tickets || [];
  const when = eventWhen(event.startTime, event.endTime, lang);
  const onSale = effectiveSaleStatus(event) === 'ON_SALE';
  const venueName = event.venue?.name?.trim();
  // What the map searches for: the street address when the venue has one,
  // else its name plus the city (just "Hà Nội" would show the whole city).
  const place = event.venue?.address?.trim()
    || [venueName, event.location?.trim()].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');

  const minPrice = tickets.length
    ? Math.min(...tickets.map((t) => t.price))
    : null;
  const formattedMinPrice = minPrice !== null ? formatCurrencyVND(minPrice) : null;

  return (
    // The event page is always dark, like a venue before the show: the
    // attribute switches the theme variables for this subtree only.
    <main className="edp-root" data-theme="dark">

      {/* Hero stage — poster shown whole over a blurred copy of itself */}
      <section className="edp-stage">
        <div className="edp-stage__bg" aria-hidden="true">
          <img src={cdnImage(event.bannerUrl, BLUR_BACKDROP_WIDTH)} alt="" />
        </div>

        <div className="edp-stage__crumbs">
          <Breadcrumb title={event.title} />
        </div>
        <div className="edp-stage__inner">
          <figure className="edp-stage__poster">
            <img
              src={cdnImage(event.bannerUrl, 1600)}
              srcSet={cdnSrcSet(event.bannerUrl, [640, 1100, 1600, 2200])}
              sizes="(max-width: 1100px) 100vw, 1100px"
              alt={event.title}
            />
          </figure>

          <div className="edp-stage__card">
            {event.category && (
              <span className="edp-stage__badge">{translateCategory(event.category, lang)}</span>
            )}
            <h1 className="edp-stage__title">{event.title}</h1>

            <div className="edp-stage__facts">
              {when && (
                <div className="edp-stage__fact">
                  <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
                    <rect x="1" y="2" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.4"/>
                    <path d="M1 6h14" stroke="currentColor" strokeWidth="1.4"/>
                    <path d="M5 1v2M11 1v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
                  </svg>
                  <div>
                    <span className="edp-stage__fact-key">{lang === 'en' ? 'Date' : 'Thời gian'}</span>
                    <span className="edp-stage__fact-val">{when.line}</span>
                  </div>
                </div>
              )}
              {event.location && (
                <div className="edp-stage__fact">
                  <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
                    <path d="M8 1C5.24 1 3 3.24 3 6c0 3.75 5 9 5 9s5-5.25 5-9c0-2.76-2.24-5-5-5z" stroke="currentColor" strokeWidth="1.4"/>
                    <circle cx="8" cy="6" r="1.5" fill="currentColor"/>
                  </svg>
                  <div>
                    <span className="edp-stage__fact-key">{lang === 'en' ? 'Venue' : 'Địa điểm'}</span>
                    <span className="edp-stage__fact-val">
                      <span className="edp-stage__fact-name" title={venueName || event.location}>{venueName || event.location}</span>
                      {venueName && event.location && venueName !== event.location && (
                        <span className="edp-stage__fact-sub">{event.location}</span>
                      )}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="edp-stage__divider" />

            <div ref={heroCtaRef}>
              <SaleAction event={event} price={formattedMinPrice} />
            </div>
          </div>
        </div>
      </section>

      {/* Tiers with what they include, then the venue at a glance */}
      <div className="edp-band">
        <TierCards event={event} />
        <SeatPreview event={event} onSale={onSale} />
      </div>

      {/* Content */}
      <div className="edp-content">

        {/* Left: what, when, where */}
        <div className="edp-main">
          <section className="edp-info">
            <h2 className="edp-section-title">{t.edp_about}</h2>

            {/* The essentials as an at-a-glance row; the hero card repeats
                only date and venue, this adds the end time and category. */}
            <ul className="edp-glance">
              {when && (
                <li>
                  <span className="edp-glance__icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4"/><path d="M8 4.5V8l2.5 1.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>
                  </span>
                  <span className="edp-glance__text">
                    <span className="edp-glance__key">{t.edp_when}</span>
                    {when.line}
                  </span>
                </li>
              )}
              {(venueName || event.location) && (
                <li>
                  <span className="edp-glance__icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 1C5.24 1 3 3.24 3 6c0 3.75 5 9 5 9s5-5.25 5-9c0-2.76-2.24-5-5-5z" stroke="currentColor" strokeWidth="1.4"/><circle cx="8" cy="6" r="1.5" fill="currentColor"/></svg>
                  </span>
                  <span className="edp-glance__text">
                    <span className="edp-glance__key">{t.edp_where}</span>
                    {[venueName, event.location].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ')}
                  </span>
                </li>
              )}
              {event.category && (
                <li>
                  <span className="edp-glance__icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M2 2h5.5L14 8.5 8.5 14 2 7.5V2z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/><circle cx="5" cy="5" r="1" fill="currentColor"/></svg>
                  </span>
                  <span className="edp-glance__text">
                    <span className="edp-glance__key">{t.edp_category}</span>
                    {translateCategory(event.category, lang)}
                  </span>
                </li>
              )}
            </ul>

            {event.description?.trim()
              ? <AboutText text={event.description.trim()} />
              : <p className="edp-desc__text edp-desc__text--empty">{t.edp_no_description}</p>}
          </section>

          {/* The organiser's own seat map and tier benefit sheets */}
          {!!event.mapImages?.length && (
            <section className="edp-info edp-mapimgs">
              <h2 className="edp-section-title">{t.edp_map_images}</h2>
              {event.mapImages.map((src, i) => (
                <a key={src} href={src} target="_blank" rel="noopener noreferrer" className="edp-mapimgs__item">
                  <img src={src} alt={`${t.edp_map_images} ${i + 1}`} loading="lazy" decoding="async" />
                </a>
              ))}
              <p className="edp-mapimgs__hint">{t.edp_map_images_hint}</p>
            </section>
          )}

        </div>

        {/* Right: where it is */}
        <aside className="edp-side">
          {place && <VenueMap query={place} />}
        </aside>

      </div>

      {/* Reviews */}
      <ReviewSection eventId={event.id} eventEndTime={event.endTime} />

      <SimilarEvents event={event} />

      {onSale && formattedMinPrice && (
        <MobileBuyBar event={event} price={formattedMinPrice} ctaRef={heroCtaRef} />
      )}
    </main>
  );
}
