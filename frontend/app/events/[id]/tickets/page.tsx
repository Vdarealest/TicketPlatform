'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import api, { apiErrorMessage } from '@/lib/api';
import { socket } from '@/lib/socket';
import { EventDetail, Seat, SeatLayout, Ticket } from '@/lib/types';
import { formatCurrencyVND } from '@/lib/format';
import { cdnImage } from '@/lib/image';
import { useTranslation, fmt, tr } from '@/lib/i18n';
import { isOnSale, upcomingLabel, effectiveSaleStatus } from '@/lib/eventStatus';
import TicketTypeCard from '@/components/tickets/TicketTypeCard';
import SeatMap, { getZoneColor } from '@/components/tickets/SeatMap';
import VenueSeatMap from '@/components/tickets/VenueSeatMap';
import { ticketAvailability } from '@/lib/ticketAvailability';
import NotFoundView from '@/components/common/NotFoundView';
import { ticketColorMap } from '@/lib/seatColors';

interface SeatUpdatePayload { ticketId: number; seatId: number; status: Seat['status']; }
interface TicketUpdatePayload { ticketId: number; availableQuantity: number; }

const MAX_SEATS = 10;

/** Ticket types that own at least one section of the event's drawn map. */
function mappedTicketIds(ev: EventDetail): Set<number> | null {
  const sections = ev.seatLayout?.sections?.length ? ev.seatLayout.sections
    : ev.venue?.layout?.sections?.length ? ev.venue.layout.sections
    : null;
  return sections ? new Set(sections.map((s) => s.ticketId).filter((id): id is number => id != null)) : null;
}

/** Open on the first tier a buyer can actually buy, not merely the first one. */
function initialTicket(ev: EventDetail): Ticket | null {
  const mapped = mappedTicketIds(ev);
  const tickets = ev.tickets ?? [];
  return tickets.find((t) => {
    const a = ticketAvailability(t, mapped);
    return a.released && a.available > 0;
  }) ?? tickets[0] ?? null;
}

export default function TicketSelectionPage() {
  const { t, lang } = useTranslation();
  const params = useParams<{ id: string }>();
  const router = useRouter();

  const [event, setEvent] = useState<EventDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [selectedSeats, setSelectedSeats] = useState<Seat[]>([]);
  // GA tickets have no seats to pick — this quantity counter stands in for
  // selectedSeats.length everywhere a SEATED flow would read it.
  const [gaQuantity, setGaQuantity] = useState(1);
  const [reservationIds, setReservationIds] = useState<number[]>([]);
  const [holdLoading, setHoldLoading] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [guestEmail, setGuestEmail] = useState('');
  const [guestEmailError, setGuestEmailError] = useState<string | null>(null);
  // The phone bar's button can fire while the summary card is off-screen;
  // these let it bring the card (and its email box / error) into view.
  const summaryRef = useRef<HTMLDivElement>(null);
  const guestEmailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsLoggedIn(!!localStorage.getItem('access_token'));
  }, []);

  const reservationIdsRef = useRef<number[]>([]);
  const guestTokenRef = useRef<string | undefined>(undefined);
  const skipCancelRef = useRef(false);

  useEffect(() => { reservationIdsRef.current = reservationIds; }, [reservationIds]);

  // Load event
  useEffect(() => {
    let active = true;
    setLoading(true);
    api.get<EventDetail>(`/events/${params.id}`)
      .then((res) => { if (!active) return; setEvent(res.data); setSelectedTicket(initialTicket(res.data)); })
      .catch((err) => {
        if (!active) return;
        const status = err?.response?.status;
        setLoadError(status === 404 || status === 400 ? 'missing' : 'ts_load_failed');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [params.id]);

  // WebSocket
  useEffect(() => {
    const eventId = params.id;
    socket.emit('join-event', { eventId });

    const handleSeatUpdate = (payload: SeatUpdatePayload) => {
      setEvent((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tickets: prev.tickets.map((ticket) =>
            ticket.id !== payload.ticketId || !ticket.seats ? ticket : {
              ...ticket,
              seats: ticket.seats.map((seat) => seat.id === payload.seatId ? { ...seat, status: payload.status } : seat),
            }
          ),
        };
      });

      if (payload.status === 'AVAILABLE') {
        setSelectedSeats((prev) => prev.filter((s) => s.id !== payload.seatId));
      }
    };

    const handleTicketUpdate = (payload: TicketUpdatePayload) => {
      setEvent((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tickets: prev.tickets.map((ticket) =>
            ticket.id === payload.ticketId ? { ...ticket, quantity: payload.availableQuantity } : ticket
          ),
        };
      });
    };

    socket.on('seat-update', handleSeatUpdate);
    socket.on('ticket-update', handleTicketUpdate);
    return () => {
      socket.emit('leave-event', { eventId });
      socket.off('seat-update', handleSeatUpdate);
      socket.off('ticket-update', handleTicketUpdate);
    };
  }, [params.id]);

  // No countdown on this page: nothing is held while the buyer is choosing.
  // Seats are held when they press "Proceed", and the checkout page counts
  // down from the hold's real expiry on the server.

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (!skipCancelRef.current && reservationIdsRef.current.length) {
        api.post('/reservations/bulk/cancel', { ids: reservationIdsRef.current, guestToken: guestTokenRef.current }).catch(() => {});
      }
    };
  }, []);

  const handleSelectSeat = (ticket: Ticket, seat: Seat) => {
    setHoldError(null);

    // Already selected -> deselect (just remove from local list, bulk cancel happens on reserve/leave)
    if (selectedSeats.some((s) => s.id === seat.id)) {
      setSelectedSeats((prev) => prev.filter((s) => s.id !== seat.id));
      return;
    }

    if (seat.status !== 'AVAILABLE') return;
    if (selectedSeats.length >= MAX_SEATS) {
      setHoldError(fmt(t.ts_max_seats, { max: MAX_SEATS }));
      return;
    }

    // Must be same ticket type
    if (selectedTicket && selectedTicket.id !== ticket.id && selectedSeats.length > 0) {
      setHoldError(t.ts_same_type_only);
      return;
    }

    setSelectedTicket(ticket);
    setSelectedSeats((prev) => [...prev, seat]);
  };

  const handleSelectTicket = (ticket: Ticket) => {
    if (selectedSeats.length > 0 && selectedTicket?.id !== ticket.id) {
      setSelectedSeats([]);
      setReservationIds([]);
    }
    if (selectedTicket?.id !== ticket.id) {
      setGaQuantity(1);
    }
    setSelectedTicket(ticket);
  };

  const maxGaQuantity = (ticket: Ticket) => Math.max(0, Math.min(MAX_SEATS, ticket.quantity));
  const adjustGaQuantity = (ticket: Ticket, delta: number) => {
    setGaQuantity((q) => Math.min(maxGaQuantity(ticket), Math.max(1, q + delta)));
  };

  const handleProceedCheckout = async () => {
    if (!selectedTicket) return;
    const isGA = selectedTicket.seating === 'GENERAL';
    if (!isGA && selectedSeats.length === 0) return;

    if (!isLoggedIn) {
      const email = guestEmail.trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setGuestEmailError(t.ts_email_required);
        guestEmailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        guestEmailRef.current?.focus({ preventScroll: true });
        return;
      }
      setGuestEmailError(null);
    }

    setHoldLoading(true);
    setHoldError(null);

    try {
      let res;
      if (isGA) {
        const body: { quantity: number; guestEmail?: string } = { quantity: gaQuantity };
        if (!isLoggedIn) body.guestEmail = guestEmail.trim();
        res = await api.post(`/reservations/${selectedTicket.id}/general`, body);
      } else {
        const seatIds = selectedSeats.map((s) => s.id);
        const body: { seatIds: number[]; guestEmail?: string } = { seatIds };
        if (!isLoggedIn) body.guestEmail = guestEmail.trim();
        res = await api.post(`/reservations/${selectedTicket.id}/bulk`, body);
      }
      const ids: number[] = res.data.reservationIds;
      const guestToken: string | undefined = res.data.guestToken;
      setReservationIds(ids);
      guestTokenRef.current = guestToken;
      skipCancelRef.current = true;
      const guestParam = guestToken ? `&guestToken=${encodeURIComponent(guestToken)}` : '';
      router.push(`/checkout/bulk?ids=${ids.join(',')}${guestParam}`);
    } catch (err) {
      setHoldError(apiErrorMessage(err, t.ts_hold_failed));
      summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } finally {
      setHoldLoading(false);
    }
  };

  if (loading) return <div className="tsp-loading"><div className="edp-spinner" /><span>{t.loading}</span></div>;
  if (loadError === 'missing') return <NotFoundView kind="event" />;
  if (loadError || !event) return <div className="tsp-error"><p>{loadError ? tr(t, loadError) : t.ts_event_not_found}</p><Link href={`/events/${params.id}`} className="tsp-error__link">{t.ts_back_to_event_page}</Link></div>;
  // Block direct-URL access to seat selection before sales open or after the
  // event has ended (backend also enforces this).
  if (!isOnSale(event)) return (
    <div className="tsp-error">
      <p>{effectiveSaleStatus(event) === 'ENDED' ? t.ts_event_ended : `⏳ ${upcomingLabel(event.saleOpenAt, lang)}`}</p>
      <Link href={`/events/${params.id}`} className="tsp-error__link">{t.ts_back_to_event_page}</Link>
    </div>
  );

  const tickets = event.tickets ?? [];
  const rawLayout: SeatLayout | null =
    event.seatLayout?.sections?.length ? event.seatLayout
    : event.venue?.layout?.sections?.length ? (event.venue.layout as SeatLayout)
    : null;
  // Only use the venue map when DB seats actually line up with the drawing;
  // otherwise (stale seats from before a redesign) fall back to the plain grid.
  const layout: SeatLayout | null = (() => {
    if (!rawLayout) return null;

    // Walk the sections exactly the way VenueSeatMap does — same seat order,
    // same slice per section — and check each seat's stored label agrees with
    // the slot the map will draw it in. Comparing totals alone isn't enough:
    // 25 rows of 16 and 20 rows of 20 are both 400 seats, yet the second draws
    // "B1" in the middle of row A, which is what made the map look scrambled.
    const pools = new Map<number, typeof tickets[number]['seats']>();
    for (const t of tickets) {
      pools.set(t.id, [...(t.seats ?? [])].sort((a, b) => a.id - b.id));
    }
    const cursor = new Map<number, number>();

    for (const sec of rawLayout.sections) {
      if (!sec.ticketId) continue;
      const pool = pools.get(sec.ticketId) ?? [];
      if (pool.length === 0) continue; // tier has no seats yet — nothing to check

      const start = cursor.get(sec.ticketId) ?? 0;
      const count = sec.rows * sec.seatsPerRow;
      const slice = pool.slice(start, start + count);
      cursor.set(sec.ticketId, start + slice.length);
      if (slice.length !== count) return null;

      // A section drawn sideways has its lettered rows running down the
      // columns, so the seat number comes from the row instead.
      const transposed = ((Math.round((sec.rotation || 0) / 90) % 4) + 4) % 4 % 2 === 1;

      for (let i = 0; i < slice.length; i++) {
        const expected = transposed
          ? Math.floor(i / sec.seatsPerRow) + 1
          : (i % sec.seatsPerRow) + 1;
        const actual = Number(slice[i].label.match(/\d+/)?.[0]);
        if (actual !== expected) return null;
      }
    }
    return rawLayout;
  })();
  const mapped = mappedTicketIds(event);
  const availabilityOf = (ticket: Ticket) => ticketAvailability(ticket, mapped);
  const isGA = selectedTicket?.seating === 'GENERAL';
  const gaSoldOut = isGA && (selectedTicket?.quantity ?? 0) <= 0;
  // Stands in for "seats picked" everywhere a GA ticket has no seats at all.
  const chosenCount = gaSoldOut ? 0 : isGA ? gaQuantity : selectedSeats.length;
  const formattedDate = event.startTime ? new Date(event.startTime).toLocaleDateString(lang === 'en' ? 'en-US' : 'vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : null;
  const step = !selectedTicket ? 1 : chosenCount === 0 ? 2 : 3;
  // Same per-tier colours the map draws with (lib/seatColors).
  const tierColors = layout ? ticketColorMap(layout.sections, tickets) : null;
  const layoutZoneColor = selectedTicket ? tierColors?.get(selectedTicket.id) : undefined;
  const zoneColor = layoutZoneColor ?? (selectedTicket ? getZoneColor(selectedTicket.type, tickets.findIndex((t) => t.id === selectedTicket.id)).color : '#e02020');
  const totalPrice = selectedTicket ? selectedTicket.price * chosenCount : 0;

  return (
    <main className="tsp-root">
      <div className="tsp-inner">
        {/* Header */}
        <div className="tsp-header">
          <Link href={`/events/${event.id}`} className="tsp-back">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M9.5 3L5 8l4.5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
            {t.ts_back_to_event}
          </Link>
          <div className="tsp-header__main">
            <img
              src={cdnImage(event.bannerUrl, 200)}
              alt={event.title} className="tsp-header__img"
              style={{ objectPosition: `${event.bannerFocusX ?? 50}% ${event.bannerFocusY ?? 50}%` }}
            />
            <div className="tsp-header__info">
              <h1 className="tsp-title">{event.title}</h1>
              <div className="tsp-header__meta">
                {formattedDate && <span className="tsp-header__meta-item"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="1" y="2" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.4"/><path d="M1 6h14" stroke="currentColor" strokeWidth="1.4"/><path d="M5 1v2M11 1v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>{formattedDate}</span>}
                {event.location && <span className="tsp-header__meta-item"><svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1C4.79 1 3 2.79 3 5c0 3.25 4 8 4 8s4-4.75 4-8c0-2.21-1.79-4-4-4z" stroke="currentColor" strokeWidth="1.4"/><circle cx="7" cy="5" r="1.2" fill="currentColor"/></svg>{event.location}</span>}
              </div>
            </div>
          </div>
        </div>

        {/* Stepper */}
        <div className="tsp-stepper">
          <div className={`tsp-step ${step >= 1 ? 'tsp-step--active' : ''}`}><span className="tsp-step__num">1</span><span className="tsp-step__label">{t.ts_step_type}</span></div>
          <div className={`tsp-step__line ${step >= 2 ? 'tsp-step__line--active' : ''}`} />
          <div className={`tsp-step ${step >= 2 ? 'tsp-step--active' : ''}`}><span className="tsp-step__num">2</span><span className="tsp-step__label">{isGA ? t.ts_step_quantity : t.ts_step_seats} {fmt(t.ts_step_max, { max: MAX_SEATS })}</span></div>
          <div className={`tsp-step__line ${step >= 3 ? 'tsp-step__line--active' : ''}`} />
          <div className={`tsp-step ${step >= 3 ? 'tsp-step--active' : ''}`}><span className="tsp-step__num">3</span><span className="tsp-step__label">{t.ts_step_confirm}</span></div>
        </div>

        <div className="tsp-layout">
          {/* LEFT */}
          <div className="tsp-left">
            <section className="tsp-card">
              <div className="tsp-card__header">
                <h2 className="tsp-card__title"><span className="tsp-card__step">1</span>{t.ts_step_type}</h2>
                {tickets.length > 0 && <span className="tsp-card__badge">{fmt(t.ts_n_types, { n: tickets.length })}</span>}
              </div>
              {tickets.length === 0 ? <p className="tsp-empty-text">{t.ts_none_on_sale}</p> : (
                <div className="tsp-ticket-list">
                  {tickets.map((ticket, i) => (
                    <TicketTypeCard
                      key={ticket.id}
                      ticket={ticket}
                      index={i}
                      color={tierColors?.get(ticket.id)}
                      selected={selectedTicket?.id === ticket.id}
                      available={availabilityOf(ticket).available}
                      released={availabilityOf(ticket).released}
                      onSelect={handleSelectTicket}
                    />
                  ))}
                </div>
              )}
            </section>

            <section className="tsp-card">
              <div className="tsp-card__header">
                <h2 className="tsp-card__title"><span className="tsp-card__step">2</span>{isGA ? t.ts_ga_quantity : t.ts_step_seats}</h2>
                <span className="tsp-card__badge">
                  {isGA ? `${gaQuantity}/${selectedTicket ? maxGaQuantity(selectedTicket) : MAX_SEATS}` : `${selectedSeats.length}/${MAX_SEATS}`} {t.ts_selected_suffix}
                </span>
              </div>
              {isGA && selectedTicket ? (
                <div className="tsp-ga-picker">
                  <p className="tsp-empty-text" style={{ marginBottom: 16 }}>
                    {t.ts_ga_note}
                  </p>
                  {gaSoldOut ? (
                    <p className="tsp-empty-text" style={{ fontWeight: 600 }}>{t.ts_sold_out}</p>
                  ) : (
                    <>
                      <div className="tsp-ga-stepper">
                        <button
                          type="button"
                          className="tsp-ga-stepper__btn"
                          onClick={() => adjustGaQuantity(selectedTicket, -1)}
                          disabled={gaQuantity <= 1}
                          aria-label={t.ts_decrease}
                        >−</button>
                        <span className="tsp-ga-stepper__value">{gaQuantity}</span>
                        <button
                          type="button"
                          className="tsp-ga-stepper__btn"
                          onClick={() => adjustGaQuantity(selectedTicket, 1)}
                          disabled={gaQuantity >= maxGaQuantity(selectedTicket)}
                          aria-label={t.ts_increase}
                        >+</button>
                      </div>
                      <p className="tsp-empty-text" style={{ marginTop: 12 }}>
                        {fmt(t.ts_ga_limit, { max: maxGaQuantity(selectedTicket), left: selectedTicket.quantity })}
                      </p>
                    </>
                  )}
                </div>
              ) : layout ? (
                <VenueSeatMap
                  layout={layout}
                  tickets={tickets}
                  selectedSeats={selectedSeats}
                  onSelectSeat={handleSelectSeat}
                  onZoneFocus={(ticket) => { if (selectedSeats.length === 0) setSelectedTicket(ticket); }}
                  activeTicketId={selectedTicket?.id ?? null}
                  busy={holdLoading}
                  maxSeats={MAX_SEATS}
                />
              ) : (
                <SeatMap tickets={tickets} selectedSeats={selectedSeats} onSelectSeat={handleSelectSeat} busy={holdLoading} maxSeats={MAX_SEATS} />
              )}
            </section>
          </div>

          {/* RIGHT: summary */}
          <aside className="tsp-aside">
            <div className="tsp-summary" ref={summaryRef}>
              <div className="tsp-summary__header">
                <span className="tsp-card__step">3</span>
                <p className="tsp-summary__label">{t.ts_summary}</p>
              </div>

              {selectedTicket ? (
                <div className="tsp-summary__rows">
                  <div className="tsp-summary__row">
                    <span>{t.ts_ticket_type}</span>
                    <strong className="tsp-summary__chip">
                      <span className="tsp-summary__chip-dot" style={{ background: zoneColor }} />
                      {selectedTicket.type}
                    </strong>
                  </div>
                  <div className="tsp-summary__divider" />
                  {!isGA && (
                    <div className="tsp-summary__row">
                      <span>{fmt(t.ts_seats_chosen, { n: selectedSeats.length })}</span>
                      <strong className={selectedSeats.length > 0 ? '' : 'tsp-summary__placeholder'}>
                        {selectedSeats.length > 0 ? selectedSeats.map((s) => s.label).join(', ') : t.ts_none_chosen}
                      </strong>
                    </div>
                  )}
                  <div className="tsp-summary__row">
                    <span>{t.ts_unit_price}</span>
                    <strong>{formatCurrencyVND(selectedTicket.price)}</strong>
                  </div>
                  <div className="tsp-summary__row">
                    <span>{t.ts_step_quantity}</span>
                    <strong>{fmt(t.co_n_tickets, { n: chosenCount })}</strong>
                  </div>
                  <div className="tsp-summary__row">
                    <span>{t.ts_remaining}</span>
                    <strong>{fmt(t.co_n_tickets, { n: availabilityOf(selectedTicket).available })}</strong>
                  </div>

                  {/* One rule, right before the number that matters */}
                  <div className="tsp-summary__divider" />
                  <div className="tsp-summary__row tsp-summary__row--total">
                    <span>{t.ts_total}</span>
                    <strong className="tsp-summary__price">{formatCurrencyVND(totalPrice)}</strong>
                  </div>
                </div>
              ) : (
                <p className="tsp-empty-text" style={{ padding: '16px 0' }}>{t.ts_pick_type}</p>
              )}

              {selectedTicket && !isGA && selectedSeats.length === 0 && (
                <p className="tsp-summary__hint">{fmt(t.ts_pick_seats_hint, { max: MAX_SEATS })}</p>
              )}

              {!isLoggedIn && chosenCount > 0 && (
                <div className="tsp-guest-box">
                  <p className="tsp-guest-box__title">{t.ts_guest_title}</p>
                  <p className="tsp-guest-box__note">{t.ts_guest_note}</p>
                  <input
                    ref={guestEmailRef}
                    type="email"
                    className="tsp-guest-box__input"
                    placeholder="email@example.com"
                    value={guestEmail}
                    onChange={(e) => { setGuestEmail(e.target.value); setGuestEmailError(null); }}
                  />
                  {guestEmailError && <p className="tsp-guest-box__error">{guestEmailError}</p>}
                  <Link href="/login" className="tsp-guest-box__login-link">
                    {t.ts_or_login}
                  </Link>
                </div>
              )}

              {holdError && <div className="tsp-alert tsp-alert--error">{holdError}</div>}

              <button
                type="button"
                onClick={handleProceedCheckout}
                disabled={chosenCount === 0 || holdLoading}
                className="tsp-reserve-btn"
                style={chosenCount > 0 ? { background: zoneColor } : undefined}
              >
                {holdLoading ? <><span className="tsp-btn-spinner" /> {t.co_processing}</> : fmt(t.ts_proceed, { n: chosenCount })}
              </button>

              <p className="tsp-summary__note">{t.ts_hold_note}</p>
              <p className="tsp-summary__note">{t.ts_secure_note}</p>
            </div>
          </aside>
        </div>
      </div>

      {/* Phones: the summary card sits below a long seat map, so the total
          and the button also live in a bar pinned to the bottom. */}
      {selectedTicket && (
        <div className="tsp-mbar">
          <div className="tsp-mbar__info">
            <span className="tsp-mbar__count">{fmt(t.co_n_tickets, { n: chosenCount })}</span>
            <strong className="tsp-mbar__total">{formatCurrencyVND(totalPrice)}</strong>
          </div>
          <button
            type="button"
            onClick={handleProceedCheckout}
            disabled={chosenCount === 0 || holdLoading}
            className="tsp-reserve-btn tsp-mbar__btn"
            style={chosenCount > 0 ? { background: zoneColor } : undefined}
          >
            {holdLoading ? <span className="tsp-btn-spinner" /> : t.ts_mbar_proceed}
          </button>
        </div>
      )}
    </main>
  );
}
