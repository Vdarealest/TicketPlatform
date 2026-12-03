import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Event } from './entities/event.entity';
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
}

/**
 * Finished events stay listed (their pages and reviews are still useful) but
 * always after the ones you can still go to, whatever the chosen sort, the
 * most recently finished first. Otherwise "soonest" opened the list with a
 * concert that ended months ago.
 */
export function finishedLast<T extends { startTime: Date; endTime: Date }>(
  events: T[],
  now = Date.now(),
): T[] {
  const isOver = (e: T) => new Date(e.endTime ?? e.startTime).getTime() < now;
  const past = events
    .filter(isOver)
    .sort(
      (a, b) =>
        new Date(b.startTime).getTime() - new Date(a.startTime).getTime(),
    );
  return [...events.filter((e) => !isOver(e)), ...past];
}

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
    if (featured.length) return featured;

    return this.eventRepository
      .createQueryBuilder('event')
      .leftJoinAndSelect('event.tickets', 'ticket')
      .where('event.startTime >= :now', { now: new Date() })
      .andWhere("event.status != 'DRAFT'")
      .orderBy('event.startTime', 'ASC')
      .take(limit)
      .getMany();
  }

  async findAll(filters: EventFilters = {}) {
    const qb = this.eventRepository
      .createQueryBuilder('event')
      .leftJoinAndSelect('event.tickets', 'ticket')
      // Hide drafts from the public listing.
      .where("event.status != 'DRAFT'");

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

    return finishedLast(events);
  }

  async getCategories(): Promise<string[]> {
    const rows = await this.eventRepository
      .createQueryBuilder('event')
      .select('DISTINCT event.category', 'category')
      .where('event.category IS NOT NULL')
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
