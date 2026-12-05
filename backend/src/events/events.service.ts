import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Event } from './entities/event.entity';
import { Review } from '../reviews/entities/review.entity';
import { Venue } from '../venues/venue.entity';
import { FOLD_FROM, FOLD_TO, foldSql, searchWords } from './search-text';

export interface EventFilters {
  search?: string;
  category?: string;
  location?: string;
  dateFrom?: string;
  dateTo?: string;
  minPrice?: number;
  maxPrice?: number;
  sort?: 'soonest' | 'latest' | 'priceAsc' | 'priceDesc';
  /** upcoming (default): not over yet, for sale. past: over, with ratings. */
  when?: 'upcoming' | 'past';
}

/** An upcoming event as listed: can anything still be bought? */
export type ListedEvent = Event & { ticketsLeft: boolean };

/** A past event as listed: the event plus its approved reviews' summary. */
export type PastEvent = Event & {
  reviewAvg: number | null;
  reviewCount: number;
};

@Injectable()
export class EventsService {
  constructor(
    @InjectRepository(Event)
    private eventRepository: Repository<Event>,
  ) {}

  // Hero carousel: admin-picked featured events, ordered. If none are picked,
  // fall back to the soonest upcoming events so the banner is never empty.
  async findFeatured(limit = 6) {
    // DRAFT events never appear publicly, even if marked featured.
    const featured = await this.eventRepository
      .createQueryBuilder('event')
      .leftJoinAndSelect('event.tickets', 'ticket')
      .where('event.featured = true')
      .andWhere("event.status != 'DRAFT'")
      // A finished event can stay starred in admin, but a "buy now" banner
      // for it is a dead end.
      .andWhere('event.endTime >= :now', { now: new Date() })
      .orderBy('event.featuredOrder', 'ASC')
      .addOrderBy('event.startTime', 'ASC')
      .take(limit)
      .getMany();
    if (featured.length) return this.withTicketsLeft(featured);

    const soonest = await this.eventRepository
      .createQueryBuilder('event')
      .leftJoinAndSelect('event.tickets', 'ticket')
      .where('event.startTime >= :now', { now: new Date() })
      .andWhere("event.status != 'DRAFT'")
      .orderBy('event.startTime', 'ASC')
      .take(limit)
      .getMany();
    return this.withTicketsLeft(soonest);
  }

  async findAll(filters: EventFilters = {}) {
    const qb = this.eventRepository
      .createQueryBuilder('event')
      .leftJoinAndSelect('event.tickets', 'ticket')
      // Hide drafts from the public listing.
      .where("event.status != 'DRAFT'");
    // Upcoming: what is still for sale. Past: finished events, listed on
    // their own tab so their reviews can be read (buyers write them from
    // "My tickets" once the event is over).
    const past = filters.when === 'past';
    qb.andWhere(past ? 'event.endTime < :now' : 'event.endTime >= :now', {
      now: new Date(),
    });

    // Every word must appear in the title, the location or the venue's name,
    // ignoring accents and case: "cau dat da lat" finds "Cầu Đất … Đà Lạt".
    const words = searchWords(filters.search ?? '');
    const where = searchWords(filters.location ?? '');
    if (words.length || where.length) {
      qb.leftJoin('event.venue', 'venue').setParameters({
        foldFrom: FOLD_FROM,
        foldTo: FOLD_TO,
      });
    }
    const haystack = foldSql(
      `concat_ws(' ', event.title, event.location, venue.name, venue.address)`,
    );
    words.forEach((word, i) => {
      qb.andWhere(`${haystack} LIKE :w${i}`, { [`w${i}`]: `%${word}%` });
    });

    if (filters.category?.trim()) {
      qb.andWhere('event.category = :category', {
        category: filters.category.trim(),
      });
    }

    if (where.length) {
      qb.andWhere(
        `${foldSql(`concat_ws(' ', event.location, venue.name, venue.address)`)} LIKE :where`,
        { where: `%${where.join(' ')}%` },
      );
    }

    if (filters.dateFrom) {
      qb.andWhere('event.startTime >= :dateFrom', {
        dateFrom: new Date(filters.dateFrom),
      });
    }

    if (filters.dateTo) {
      // Bao trọn cả ngày kết thúc
      const dateTo = new Date(filters.dateTo);
      dateTo.setHours(23, 59, 59, 999);
      qb.andWhere('event.startTime <= :dateTo', { dateTo });
    }

    switch (filters.sort) {
      case 'latest':
        qb.orderBy('event.startTime', 'DESC');
        break;
      case 'soonest':
      default:
        qb.orderBy('event.startTime', 'ASC');
        break;
    }

    let events = await qb.getMany();

    // Lọc theo khoảng giá: event có ít nhất 1 hạng vé nằm trong khoảng.
    // Làm ở app vì giá là min của nhiều vé và dataset nhỏ (không phân trang).
    const hasMin =
      filters.minPrice !== undefined && !Number.isNaN(filters.minPrice);
    const hasMax =
      filters.maxPrice !== undefined && !Number.isNaN(filters.maxPrice);

    if (hasMin || hasMax) {
      events = events.filter((e) =>
        (e.tickets ?? []).some((t) => {
          const price = Number(t.price);
          if (hasMin && price < filters.minPrice!) return false;
          if (hasMax && price > filters.maxPrice!) return false;
          return true;
        }),
      );
    }

    // Sắp xếp theo giá (giá nhỏ nhất của event) — làm ở app vì là min của nhiều vé
    if (filters.sort === 'priceAsc' || filters.sort === 'priceDesc') {
      const minPriceOf = (e: Event) =>
        e.tickets?.length
          ? Math.min(...e.tickets.map((t) => Number(t.price)))
          : Number.MAX_SAFE_INTEGER;
      events.sort((a, b) =>
        filters.sort === 'priceAsc'
          ? minPriceOf(a) - minPriceOf(b)
          : minPriceOf(b) - minPriceOf(a),
      );
    }

    return past ? this.withRatings(events) : this.withTicketsLeft(events);
  }

  /**
   * Whether each event still has something to buy, by the same rule as the
   * event page (frontend lib/ticketAvailability.ts): a standing ticket counts
   * its quantity; a seated one its AVAILABLE seats, and only if seats exist
   * and its tier owns a section of the drawn map (the event's, else its
   * venue's). Without this a card said "on sale" for a sold-out event.
   */
  private async withTicketsLeft(events: Event[]): Promise<ListedEvent[]> {
    if (!events.length) return [];
    const seated = events
      .flatMap((e) => e.tickets ?? [])
      .filter((t) => t.seating !== 'GENERAL')
      .map((t) => t.id);
    const seatRows: { ticketId: number; total: string; available: string }[] =
      seated.length
        ? await this.eventRepository.manager.query(
            `SELECT "ticketId", COUNT(*) AS total,
                    COUNT(*) FILTER (WHERE status = 'AVAILABLE') AS available
               FROM seat WHERE "ticketId" = ANY($1) GROUP BY "ticketId"`,
            [seated],
          )
        : [];
    const seats = new Map(
      seatRows.map((r) => [
        Number(r.ticketId),
        { total: Number(r.total), available: Number(r.available) },
      ]),
    );

    const venueIds = [
      ...new Set(
        events
          .filter((e) => !e.seatLayout?.sections?.length && e.venueId)
          .map((e) => e.venueId as number),
      ),
    ];
    const venues = venueIds.length
      ? await this.eventRepository.manager
          .getRepository(Venue)
          .createQueryBuilder('venue')
          .select(['venue.id', 'venue.layout'])
          .where('venue.id IN (:...venueIds)', { venueIds })
          .getMany()
      : [];
    const venueLayout = new Map(venues.map((v) => [v.id, v.layout]));

    return events.map((e) => {
      const sections = e.seatLayout?.sections?.length
        ? e.seatLayout.sections
        : e.venueId
          ? venueLayout.get(e.venueId)?.sections
          : undefined;
      const mapped = sections?.length
        ? new Set(sections.map((s) => s.ticketId).filter((id) => id != null))
        : null;
      const ticketsLeft = (e.tickets ?? []).some((t) => {
        if (t.seating === 'GENERAL') return t.quantity > 0;
        const count = seats.get(t.id);
        const onMap = mapped ? mapped.has(t.id) : true;
        return !!count && count.total > 0 && onMap && count.available > 0;
      });
      return Object.assign(e, { ticketsLeft });
    });
  }

  /** Adds each event's approved-review average (1 decimal) and count. */
  private async withRatings(events: Event[]): Promise<PastEvent[]> {
    if (!events.length) return [];
    const rows = await this.eventRepository.manager
      .getRepository(Review)
      .createQueryBuilder('review')
      .select('"review"."eventId"', 'eventId')
      .addSelect('AVG(review.rating)', 'avg')
      .addSelect('COUNT(*)', 'count')
      .where("review.status = 'APPROVED'")
      .andWhere('"review"."eventId" IN (:...ids)', {
        ids: events.map((e) => e.id),
      })
      .groupBy('"review"."eventId"')
      .getRawMany<{ eventId: number; avg: string; count: string }>();
    const byEvent = new Map(rows.map((r) => [Number(r.eventId), r]));
    return events.map((e) => {
      const r = byEvent.get(e.id);
      return Object.assign(e, {
        reviewAvg: r ? Math.round(Number(r.avg) * 10) / 10 : null,
        reviewCount: r ? Number(r.count) : 0,
      });
    });
  }

  async getCategories(when?: 'upcoming' | 'past'): Promise<string[]> {
    const rows = await this.eventRepository
      .createQueryBuilder('event')
      .select('DISTINCT event.category', 'category')
      .where('event.category IS NOT NULL')
      .andWhere("event.status != 'DRAFT'")
      .andWhere(
        when === 'past' ? 'event.endTime < :now' : 'event.endTime >= :now',
        { now: new Date() },
      )
      .orderBy('event.category', 'ASC')
      .getRawMany<{ category: string | null }>();
    return rows.map((r) => r.category).filter((c): c is string => !!c);
  }

  /**
   * One public event. A draft is "hidden from the site" (admin wording), so
   * it 404s here just like an id that does not exist; the admin reads drafts
   * through its own endpoint.
   */
  async findOne(id: number) {
    const event = await this.eventRepository.findOne({
      where: { id },
      relations: ['tickets', 'tickets.seats', 'venue'],
    });
    if (!event || event.status === 'DRAFT') {
      throw new NotFoundException('Sự kiện không tồn tại.');
    }
    return event;
  }
}
