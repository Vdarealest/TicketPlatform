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
import GaTierRow from '@/components/tickets/GaTierRow';
import SelectionTimer from '@/components/tickets/SelectionTimer';
import GaQuantityDialog from '@/components/tickets/GaQuantityDialog';
import LeaveGuard from '@/components/tickets/LeaveGuard';
import SeatMap, { getZoneColor } from '@/components/tickets/SeatMap';
import VenueSeatMap from '@/components/tickets/VenueSeatMap';
import HallSeatMap, { isHallLayout } from '@/components/tickets/HallSeatMap';
import { ticketAvailability, mappedTicketIds } from '@/lib/ticketAvailability';
import NotFoundView from '@/components/common/NotFoundView';
import { ticketColorMap } from '@/lib/seatColors';

interface SeatUpdatePayload { ticketId: number; seatId: number; status: Seat['status']; }
interface TicketUpdatePayload { ticketId: number; availableQuantity: number; }

const MAX_SEATS = 10;
/** Time to choose before the choice is cleared (the hourglass). */
const CHOOSE_MINUTES = 10;

/**
 * Open on the first tier a buyer can actually buy, not merely the first one.
 * Standing-only events open with nothing picked: the buyer sets a quantity
 * on the tier they want.
 */
function initialTicket(ev: EventDetail): Ticket | null {
  const mapped = mappedTicketIds(ev);
  const tickets = ev.tickets ?? [];
  if (tickets.every((t) => t.seating === 'GENERAL')) return null;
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
  // Hourglass: when the time to choose runs out the choice is cleared and
  // the buyer starts again with a fresh end.
  const [timerEnd, setTimerEnd] = useState(() => Date.now() + CHOOSE_MINUTES * 60_000);
  const [timeUp, setTimeUp] = useState(false);
  // Standing-only events: the "how many" dialog for the picked tier.
  const [gaOpen, setGaOpen] = useState(false);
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
        guestEmailRef.current?.focus();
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
      const positioned = sec.seatCount != null;
      const count = positioned ? sec.seatCount! : sec.rows * sec.seatsPerRow;
      const slice = pool.slice(start, start + count);
      cursor.set(sec.ticketId, start + slice.length);
      if (slice.length !== count) return null;

      // Seats placed by their own row/col (a hall plan with gaps): each one
      // just has to fall inside its block.
      if (positioned) {
        if (slice.some((s) => s.row < 0 || s.row >= sec.rows || s.col < 0 || s.col >= sec.seatsPerRow)) return null;
        continue;
      }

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
  // Same per-tier colours the map draws with (lib/seatColors).
  const tierColors = layout ? ticketColorMap(layout.sections, tickets) : null;
  const layoutZoneColor = selectedTicket ? tierColors?.get(selectedTicket.id) : undefined;
  const zoneColor = layoutZoneColor ?? (selectedTicket ? getZoneColor(selectedTicket.type, tickets.findIndex((t) => t.id === selectedTicket.id)).color : '#e02020');
  const totalPrice = selectedTicket ? selectedTicket.price * chosenCount : 0;
  const hasSeats = tickets.some((tk) => tk.seating !== 'GENERAL' && (tk.seats?.length ?? 0) > 0);
  // Standing tickets only: no hall to show, so the tiers are the whole page.
  const gaOnly = tickets.length > 0 && tickets.every((tk) => tk.seating === 'GENERAL');
  // Nothing left to buy (sold out, or not on sale yet): no clock to race.
  const anyBuyable = tickets.some((tk) => { const a = availabilityOf(tk); return a.released && a.available > 0; });
  // Dearest first, as box offices list them.
  const ordered = [...tickets].sort((a, b) => b.price - a.price);
  // By id, not by object: live updates replace the ticket objects, and the
  // tier the buyer picked must keep its colour (a lookup by object found
  // nothing and crashed the page).
  const indexOfTier = (tk: Ticket) => tickets.findIndex((x) => x.id === tk.id);
  // The picked tier as the latest live update has it (tickets left).
  const liveSelected = selectedTicket ? tickets.find((x) => x.id === selectedTicket.id) ?? selectedTicket : null;
  const colorOf = (tk: Ticket) => tierColors?.get(tk.id) ?? tk.color ?? getZoneColor(tk.type, indexOfTier(tk)).color;
  const openGaTier = (ticket: Ticket) => {
    setHoldError(null);
    if (selectedTicket?.id !== ticket.id) setGaQuantity(1);
    setSelectedTicket(ticket);
    setGaOpen(true);
  };
  const closeGaTier = () => {
    setGaOpen(false);
    setSelectedTicket(null);
    setGaQuantity(1);
    setHoldError(null);
  };
  const mapImages = event.mapImages?.filter(Boolean) ?? [];

  // Logged-out buyers leave an e-mail for the tickets: in the bottom bar, or
  // in the quantity dialog on standing-only events.
  const guestField = !isLoggedIn && chosenCount > 0 ? (
    <div className="tsp-bar__guest">
      <label className="tsp-bar__guest-label" htmlFor="guest-email">{t.ts_guest_title}</label>
      <input
        id="guest-email"
        ref={guestEmailRef}
        type="email"
        autoComplete="email"
        className="tsp-bar__guest-input"
        placeholder={t.ts_guest_placeholder}
        value={guestEmail}
        onChange={(e) => { setGuestEmail(e.target.value); setGuestEmailError(null); }}
        aria-invalid={!!guestEmailError}
        aria-describedby="guest-email-note"
      />
      <p id="guest-email-note" className={guestEmailError ? 'tsp-bar__guest-error' : 'tsp-bar__guest-note'}>
        {guestEmailError ?? <>{t.ts_guest_note} <Link href="/login">{t.ts_or_login}</Link></>}
      </p>
    </div>
  ) : null;

  return (
    <div className="tsp-root">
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

        {gaOnly ? (
          /* Standing only: the organiser's area map (or the poster) beside
             the tiers; a tier opens the quantity dialog. One tier per booking. */
          <>
          <p className="tsp-ga__lead">{t.ts_ga_lead}</p>
          <div className={`tsp-ga ${mapImages.length ? 'tsp-ga--map' : ''}`}>
            {mapImages.length ? (
              <div className="tsp-ga__maps">
                {mapImages.map((src, i) => (
                  <a key={src} href={src} target="_blank" rel="noopener noreferrer" className="tsp-ga__map">
                    <img src={src} alt={`${t.ts_map_alt} ${i + 1}`} decoding="async" />
                  </a>
                ))}
              </div>
            ) : (
              <img
                src={cdnImage(event.bannerUrl, 800)}
                alt="" className="tsp-ga__poster"
              />
            )}
            <div className="tsp-ga__side">
              <div className="tsp-ga__list">
                {ordered.map((ticket) => (
                  <GaTierRow
                    key={ticket.id}
                    ticket={ticket}
                    color={colorOf(ticket)}
                    available={availabilityOf(ticket).available}
                    picked={selectedTicket?.id === ticket.id}
                    onPick={() => openGaTier(ticket)}
                  />
                ))}
              </div>
              <p className="tsp-ga__hurry">
                <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.6" stroke="currentColor" strokeWidth="1.4"/><path d="M8 4.6v4M8 11v.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
                {t.ts_hurry}
              </p>
            </div>
          </div>
          </>
        ) : <>
        {/* Tiers across the top: what each costs and includes */}
        {tickets.length === 0 ? <p className="tsp-empty-text">{t.ts_none_on_sale}</p> : (
          <div className="tsp-tiers">
            {ordered.map((ticket) => (
              <TicketTypeCard
                key={ticket.id}
                ticket={ticket}
                index={indexOfTier(ticket)}
                color={tierColors?.get(ticket.id)}
                selected={selectedTicket?.id === ticket.id}
                available={availabilityOf(ticket).available}
                released={availabilityOf(ticket).released}
                onSelect={handleSelectTicket}
              />
            ))}
          </div>
        )}

        {/* The hall, or a quantity picker for standing tickets */}
        <section className="tsp-stage">
          {isGA && selectedTicket ? (
            <div className="tsp-ga-picker">
              <h2 className="tsp-ga-picker__title">
                <span className="tsp-ga-picker__dot" style={{ background: zoneColor }} />
                {selectedTicket.type} · {t.ts_ga_quantity}
              </h2>
              <p className="tsp-empty-text">{t.ts_ga_note}</p>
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
                  <p className="tsp-empty-text">
                    {fmt(t.ts_ga_limit, { max: maxGaQuantity(selectedTicket), left: selectedTicket.quantity })}
                  </p>
                </>
              )}
              {hasSeats && <p className="tsp-ga-picker__back">{t.ts_ga_back_to_map}</p>}
            </div>
          ) : isHallLayout(layout) ? (
            <HallSeatMap
              layout={layout}
              tickets={tickets}
              selectedSeats={selectedSeats}
              onSelectSeat={handleSelectSeat}
              activeTicketId={selectedTicket?.id ?? null}
              busy={holdLoading}
              maxSeats={MAX_SEATS}
            />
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
        </>}

        <p className="tsp-hold-note">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.6" stroke="currentColor" strokeWidth="1.4"/><path d="M8 4.6V8l2.2 1.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>
          <span>{gaOnly ? t.ts_hold_note_ga : t.ts_hold_note} {t.ts_secure_note}</span>
        </p>
      </div>

      {/* Leaving with something chosen asks first */}
      <LeaveGuard active={chosenCount > 0 && !timeUp} />

      {!timeUp && anyBuyable && (
        <SelectionTimer
          endsAt={timerEnd}
          onExpire={() => {
            if (holdLoading) return;
            setSelectedSeats([]);
            setGaQuantity(1);
            setGaOpen(false);
            if (gaOnly) setSelectedTicket(null);
            setHoldError(null);
            setTimeUp(true);
          }}
        />
      )}
      {timeUp && (
        <div className="tsp-timeup" role="dialog" aria-modal="true" aria-labelledby="timeup-title">
          <div className="tsp-timeup__box">
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M7 3h10M7 21h10M8 3c0 4 4 5 4 9s-4 5-4 9M16 3c0 4-4 5-4 9s4 5 4 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <h2 id="timeup-title">{t.ts_timeup_title}</h2>
            <p>{fmt(t.ts_timeup_body, { min: CHOOSE_MINUTES })}</p>
            <button
              type="button"
              className="tsp-reserve-btn"
              autoFocus
              onClick={() => { setTimeUp(false); setTimerEnd(Date.now() + CHOOSE_MINUTES * 60_000); }}
            >
              {t.ts_timeup_retry}
            </button>
          </div>
        </div>
      )}

      {gaOnly && gaOpen && liveSelected && !timeUp && (
        <GaQuantityDialog
          event={event}
          ticket={liveSelected}
          color={colorOf(liveSelected)}
          available={availabilityOf(liveSelected).available}
          max={MAX_SEATS}
          quantity={gaQuantity}
          onQuantity={(q) => setGaQuantity(Math.min(MAX_SEATS, availabilityOf(liveSelected).available, Math.max(1, q)))}
          timerEnd={timerEnd}
          guestField={guestField}
          error={holdError}
          busy={holdLoading}
          onClose={closeGaTier}
          onContinue={handleProceedCheckout}
        />
      )}

      {/* What is chosen, the total and the button: always in reach
          (standing-only events buy from the quantity dialog instead) */}
      {!gaOnly && <div className="tsp-bar">
        <div className="tsp-bar__inner">
          <div className="tsp-bar__info">
            {chosenCount > 0 && selectedTicket ? (
              <>
                <span className="tsp-bar__tier">
                  <span className="tsp-bar__dot" style={{ background: zoneColor }} />
                  {selectedTicket.type}
                </span>
                <span className="tsp-bar__seats">
                  {isGA ? fmt(t.co_n_tickets, { n: chosenCount }) : selectedSeats.map((s) => s.label).join(', ')}
                </span>
              </>
            ) : (
              <span className="tsp-bar__hint">
                {gaOnly ? t.ts_pick_quantity : !selectedTicket ? t.ts_pick_type : fmt(t.ts_pick_seats_hint, { max: MAX_SEATS })}
              </span>
            )}
            {holdError && <p className="tsp-bar__error" role="alert">{holdError}</p>}
          </div>

          {guestField}

          <div className="tsp-bar__buy">
            <strong className="tsp-bar__total">{formatCurrencyVND(totalPrice)}</strong>
            <button
              type="button"
              onClick={handleProceedCheckout}
              disabled={chosenCount === 0 || holdLoading}
              className="tsp-reserve-btn"
            >
              {holdLoading ? <><span className="tsp-btn-spinner" /> {t.co_processing}</> : t.ts_buy}
            </button>
          </div>
        </div>
      </div>}
    </div>
  );
}
