'use client';

import Link from 'next/link';
import { useTranslation, translateCategory } from '../../lib/i18n';
import { cdnImage, cdnSrcSet, BLUR_BACKDROP_WIDTH } from '../../lib/image';

// Grid is 4 / 3 / 2 / 1 columns (see .home-grid), so a card is at most ~half
// the viewport wide on tablets and a quarter on desktop.
const CARD_SIZES = '(max-width: 560px) 100vw, (max-width: 980px) 50vw, 25vw';
import { effectiveSaleStatus } from '../../lib/eventStatus';
import type { EventSummary } from '../../lib/types';

interface EventCardProps {
  event: EventSummary;
}

export default function EventCard({ event }: EventCardProps) {
  const { t, lang } = useTranslation();
  const locale = lang === 'en' ? 'en-US' : 'vi-VN';

  const date = event.startTime
    ? new Date(event.startTime).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : null;

  const category = translateCategory(event.category || event.type, lang) || t.event;
  const status = effectiveSaleStatus(event);
  // On sale by date, but the list says nothing is left: same verdict as the event page.
  const soldOut = status === 'ON_SALE' && event.ticketsLeft === false;

  const minPrice = Array.isArray(event.tickets) && event.tickets.length > 0
    ? Math.min(...event.tickets.map((t: { price: number }) => t.price))
    : null;

  // Past-events tab: the rating replaces the price (nothing left to buy).
  const showRating = status === 'ENDED' && event.reviewCount !== undefined;
  const rating = event.reviewAvg != null
    ? event.reviewAvg.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    : null;

  const formattedPrice = minPrice !== null
    ? new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(minPrice)
    : null;

  return (
    <Link href={`/events/${event.id}`} className="ec2-link">
      <div className="ec2-card">
        <div className="ec2-img-wrap">
          {/* Blurred fill behind the banner so any aspect ratio can be shown
              whole without leaving empty bars. Decorative only. */}
          <img
            src={cdnImage(event.bannerUrl, BLUR_BACKDROP_WIDTH)}
            alt=""
            aria-hidden="true"
            className="ec2-img-backdrop"
            loading="lazy"
            decoding="async"
            style={{ objectPosition: `${event.bannerFocusX ?? 50}% ${event.bannerFocusY ?? 50}%` }}
          />
          <img
            src={cdnImage(event.bannerUrl, 640)}
            srcSet={cdnSrcSet(event.bannerUrl, [400, 640, 960])}
            sizes={CARD_SIZES}
            alt={event.title}
            className="ec2-img"
            loading="lazy"
            decoding="async"
          />
          {status === 'UPCOMING' && (
            <span className="ec2-status ec2-status--upcoming">{lang === 'en' ? 'Coming soon' : 'Sắp mở bán'}</span>
          )}
          {status === 'ENDED' && (
            <span className="ec2-status ec2-status--ended">{lang === 'en' ? 'Ended' : 'Đã kết thúc'}</span>
          )}
          {soldOut && (
            <span className="ec2-status ec2-status--ended">{t.edp_sold_out}</span>
          )}
          {status === 'ON_SALE' && !soldOut && (
            <span className="ec2-status ec2-status--onsale">{lang === 'en' ? 'Tickets available' : 'Còn vé'}</span>
          )}
        </div>
        <div className="ec2-body">
          <span className="ec2-badge">{category}</span>
          <h3 className="ec2-title">{event.title}</h3>
          <div className="ec2-meta">
            {date && (
              <div className="ec2-meta-row">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" className="ec2-meta-icon">
                  <rect x="1" y="2" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.4"/>
                  <path d="M1 6h14" stroke="currentColor" strokeWidth="1.4"/>
                  <path d="M5 1v2M11 1v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
                </svg>
                <span>{date}</span>
              </div>
            )}
            {event.location && (
              <div className="ec2-meta-row">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="ec2-meta-icon">
                  <path d="M7 1C4.79 1 3 2.79 3 5c0 3.25 4 8 4 8s4-4.75 4-8c0-2.21-1.79-4-4-4z" stroke="currentColor" strokeWidth="1.4"/>
                  <circle cx="7" cy="5" r="1.2" fill="currentColor"/>
                </svg>
                <span>{event.location}</span>
              </div>
            )}
          </div>
          <div className="ec2-footer">
            {showRating ? (
              <span className="ec2-price">
                {rating ? (
                  <><strong className="ec2-rating">★ {rating}</strong> ({event.reviewCount} {t.edp_reviews_count})</>
                ) : t.events_no_reviews}
              </span>
            ) : (
              <span className="ec2-price">
                {formattedPrice ? <>{t.events_from} <strong>{formattedPrice}</strong></> : ' '}
              </span>
            )}
            <span className="ec2-cta">{t.home_view_details}</span>
          </div>
        </div>
      </div>
    </Link>
  );
}
