import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Repository,
  In,
  Not,
  FindOptionsWhere,
  EntityManager,
  MoreThanOrEqual,
} from 'typeorm';
import * as bcrypt from 'bcrypt';

import { User } from '../users/entities/user.entity';
import { Event } from '../events/entities/event.entity';
import { Ticket } from '../tickets/entities/ticket.entity';
import { Seat } from '../tickets/entities/seat.entity';
import { Reservation } from '../reservations/entities/reservation.entity';
import { Venue } from '../venues/venue.entity';
import { Review } from '../reviews/entities/review.entity';
import { Payment } from '../payments/entities/payment.entity';
import { bankName, refundDue, refundQrUrl } from '../payments/refunds';
import type { LayoutSection, SeatLayout } from '../venues/seat-layout';

export type SeatMapMode = 'GRID' | 'VENUE' | 'COPY' | 'DRAW';

/** Block colours of a grid map, as the seat designer's palette. */
const ZONE_COLORS = [
  '#f43f5e',
  '#f59e0b',
  '#a855f7',
  '#3b82f6',
  '#10b981',
  '#f97316',
  '#06b6d4',
  '#ec4899',
];

/** What the admin sees of a buyer's account. */
const buyerOf = (u: User | null | undefined) =>
  u ? { id: u.id, email: u.email, name: u.name ?? null } : null;

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(User) private usersRepo: Repository<User>,
    @InjectRepository(Event) private eventsRepo: Repository<Event>,
    @InjectRepository(Ticket) private ticketsRepo: Repository<Ticket>,
    @InjectRepository(Seat) private seatsRepo: Repository<Seat>,
    @InjectRepository(Reservation)
    private reservationsRepo: Repository<Reservation>,
    @InjectRepository(Venue) private venuesRepo: Repository<Venue>,
    @InjectRepository(Review) private reviewsRepo: Repository<Review>,
    @InjectRepository(Payment) private paymentsRepo: Repository<Payment>,
  ) {}

  // ─── Dashboard Stats ─────────────────────────────────────────────────────

  async getDashboardStats() {
    const totalUsers = await this.usersRepo.count();
    const totalEvents = await this.eventsRepo.count();

    // Events by where they stand now, the way the public site sees them:
    // an UPCOMING event whose sale time has come is on sale, anything past
    // its end has ended whatever its stored status.
    const now = Date.now();
    const eventsByState = { onSale: 0, upcoming: 0, ended: 0, draft: 0 };
    for (const e of await this.eventsRepo.find({
      select: ['id', 'status', 'saleOpenAt', 'endTime'],
    })) {
      if (e.status === 'DRAFT') eventsByState.draft++;
      else if (e.endTime && new Date(e.endTime).getTime() <= now)
        eventsByState.ended++;
      else if (
        e.status === 'ON_SALE' ||
        (e.saleOpenAt && e.saleOpenAt.getTime() <= now)
      )
        eventsByState.onSale++;
      else eventsByState.upcoming++;
    }
    const newUsers7d = await this.usersRepo.count({
      where: { createdAt: MoreThanOrEqual(new Date(now - 7 * 864e5)) },
    });
    const totalReservations = await this.reservationsRepo.count();

    const confirmedReservations = await this.reservationsRepo.count({
      where: { status: 'CONFIRMED' },
    });

    const revenueResult = await this.reservationsRepo
      .createQueryBuilder('r')
      .innerJoin('r.ticket', 't')
      .where('r.status = :status', { status: 'CONFIRMED' })
      .select('COALESCE(SUM(t.price), 0)', 'total')
      .getRawOne<{ total: string }>();

    const recentOrders = await this.reservationsRepo.find({
      relations: ['user', 'ticket', 'ticket.event'],
      order: { createdAt: 'DESC' },
      take: 5,
    });

    // Revenue by day (last 7 days)
    const revenueByDay = await this.reservationsRepo
      .createQueryBuilder('r')
      .innerJoin('r.ticket', 't')
      .where('r.status = :status', { status: 'CONFIRMED' })
      .select("TO_CHAR(r.createdAt, 'YYYY-MM-DD')", 'date')
      .addSelect('COALESCE(SUM(t.price), 0)', 'revenue')
      .addSelect('COUNT(r.id)', 'count')
      .groupBy("TO_CHAR(r.createdAt, 'YYYY-MM-DD')")
      .orderBy("TO_CHAR(r.createdAt, 'YYYY-MM-DD')", 'ASC')
      // Postgres returns SUM/COUNT as strings.
      .getRawMany<{ date: string; revenue: string; count: string }>();

    // Fill in missing days for last 7 days
    const last7: {
      date: string;
      label: string;
      revenue: number;
      count: number;
    }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const found = revenueByDay.find((r) => r.date === key);
      last7.push({
        date: key,
        label: d.toLocaleDateString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
        }),
        revenue: Number(found?.revenue || 0),
        count: Number(found?.count || 0),
      });
    }

    // Orders by status
    const statusCounts = await this.reservationsRepo
      .createQueryBuilder('r')
      .select('r.status', 'status')
      .addSelect('COUNT(r.id)', 'count')
      .groupBy('r.status')
      .getRawMany<{ status: string; count: string }>();

    const ordersByStatus = statusCounts.map((s) => ({
      status: s.status,
      count: Number(s.count),
    }));

    // Revenue by ticket type
    const revenueByType = await this.reservationsRepo
      .createQueryBuilder('r')
      .innerJoin('r.ticket', 't')
      .where('r.status = :status', { status: 'CONFIRMED' })
      .select('t.type', 'type')
      .addSelect('COALESCE(SUM(t.price), 0)', 'revenue')
      .addSelect('COUNT(r.id)', 'count')
      .groupBy('t.type')
      .getRawMany<{ type: string; revenue: string; count: string }>();

    const ticketTypeStats = revenueByType.map((r) => ({
      type: r.type,
      revenue: Number(r.revenue),
      count: Number(r.count),
    }));

    return {
      totalUsers,
      totalEvents,
      eventsByState,
      newUsers7d,
      totalReservations,
      confirmedReservations,
      totalRevenue: Number(revenueResult?.total || 0),
      revenueByDay: last7,
      ordersByStatus,
      ticketTypeStats,
      recentOrders: recentOrders.map((r) => ({
        id: r.id,
        // Guest checkout has no `user` — fall back to the email they typed
        // in, or the row shows a bare "??" avatar with a blank line under it.
        userEmail: r.user?.email ?? r.guestEmail ?? null,
        eventTitle: r.ticket?.event?.title,
        ticketType: r.ticket?.type,
        price: r.ticket?.price,
        status: r.status,
        createdAt: r.createdAt,
      })),
    };
  }

  // ─── Events CRUD ──────────────────────────────────────────────────────────

  async getEvents() {
    const events = await this.eventsRepo.find({
      relations: ['tickets', 'venue'],
      order: { startTime: 'DESC' },
    });
    // The edit form opens from this list, and edits each tier's total.
    const ids = events.flatMap((e) => e.tickets.map((t) => t.id));
    const taken = await this.takenByTicket(ids);
    // The list flags events with a seated tier that has no seats yet.
    const seats = await this.seatCounts(this.seatsRepo.manager, ids);
    return events.map((e) => ({
      ...e,
      tickets: e.tickets.map((t) => ({
        ...t,
        taken: taken.get(t.id) ?? 0,
        seatCount: seats.get(t.id) ?? 0,
      })),
    }));
  }

  async getEvent(id: number) {
    const event = await this.eventsRepo.findOne({
      where: { id },
      relations: ['tickets', 'tickets.seats'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    const taken = await this.takenByTicket(event.tickets.map((t) => t.id));
    return {
      ...event,
      tickets: event.tickets.map((t) => ({
        ...t,
        taken: taken.get(t.id) ?? 0,
        seatCount: t.seats?.length ?? 0,
      })),
    };
  }

  /**
   * Tickets of each tier someone holds or has bought. ticket.quantity counts
   * only what is left, so a tier's total is quantity + taken.
   */
  private async takenByTicket(ticketIds: number[]) {
    if (!ticketIds.length) return new Map<number, number>();
    const rows = await this.reservationsRepo
      .createQueryBuilder('r')
      .select('r.ticketId', 'ticketId')
      .addSelect('COUNT(*)', 'n')
      .where('r.ticketId IN (:...ids)', { ids: ticketIds })
      .andWhere("r.status IN ('HOLD', 'CONFIRMED')")
      .groupBy('r.ticketId')
      .getRawMany<{ ticketId: number; n: string }>();
    return new Map(rows.map((r) => [Number(r.ticketId), Number(r.n)]));
  }

  /** Seats of each tier, by ticket id. */
  private async seatCounts(m: EntityManager, ticketIds: number[]) {
    if (!ticketIds.length) return new Map<number, number>();
    const rows = await m
      .createQueryBuilder(Seat, 's')
      .select('s.ticketId', 'ticketId')
      .addSelect('COUNT(*)', 'n')
      .where('s.ticketId IN (:...ids)', { ids: ticketIds })
      .groupBy('s.ticketId')
      .getRawMany<{ ticketId: number; n: string }>();
    return new Map(rows.map((r) => [Number(r.ticketId), Number(r.n)]));
  }

  /**
   * Seated tiers of the event with no seats yet. Buyers could not pick a
   * seat of theirs, so the event cannot go on sale until they have some.
   */
  private async tiersWithoutSeats(eventId: number) {
    const rows = await this.ticketsRepo
      .createQueryBuilder('t')
      .leftJoin('t.seats', 's')
      .select('t.type', 'type')
      .where('t.eventId = :eventId', { eventId })
      .andWhere("t.seating <> 'GENERAL'")
      .groupBy('t.id')
      .having('COUNT(s.id) = 0')
      .orderBy('t.id')
      .getRawMany<{ type: string }>();
    return rows.map((r) => r.type);
  }

  /**
   * Deleting a tier or event deletes its reservations, so it is refused while
   * anyone holds or has paid for one of its tickets: those buyers' tickets
   * and payments would vanish. Hiding the event (DRAFT) is the way to take
   * it down then.
   */
  private async assertNothingSold(ticketIds: number[], what: string) {
    const taken = [...(await this.takenByTicket(ticketIds)).values()].reduce(
      (a, b) => a + b,
      0,
    );
    if (taken > 0) {
      throw new BadRequestException(
        `Không thể xoá ${what}: đã có ${taken} vé đang được giữ hoặc đã bán. ` +
          'Hãy chuyển sự kiện sang trạng thái Ẩn (bản nháp) thay vì xoá.',
      );
    }
  }

  /**
   * Creates an event and its tiers. A standing tier's quantity is what the
   * admin types; a seated tier has as many tickets as it has seats, and
   * how those seats come about is `seatMap`:
   * - GRID: no drawing. Each seated tier is a block of `rows` x
   *   `seatsPerRow` under the stage, and its seats are made at once.
   * - VENUE: the venue's map is copied onto the event; the admin gives
   *   each block a tier in the seat designer.
   * - COPY / DRAW: the admin copies another event's map, or draws one, in
   *   the seat designer.
   * Until every seated tier has seats the event cannot go on sale, so with
   * the last three it is saved as a draft (`needsSeats` tells the page to
   * open the designer).
   */
  async createEvent(data: {
    title: string;
    description: string;
    location: string;
    category?: string;
    bannerUrl: string;
    bannerFocusX?: number;
    bannerFocusY?: number;
    startTime: string;
    endTime: string;
    venueId?: number | null;
    featured?: boolean;
    featuredOrder?: number;
    status?: 'DRAFT' | 'UPCOMING' | 'ON_SALE';
    saleOpenAt?: string | null;
    seatMap?: SeatMapMode;
    tickets?: {
      type: string;
      price: number;
      quantity: number;
      seating?: 'SEATED' | 'GENERAL';
      description?: string;
      color?: string;
      rows?: number;
      seatsPerRow?: number;
    }[];
  }) {
    const tiers = data.tickets ?? [];
    const isSeated = (t: { seating?: string }) => t.seating !== 'GENERAL';
    const seatedCount = tiers.filter(isSeated).length;
    const mode: SeatMapMode = data.seatMap ?? 'GRID';

    // A grid needs its size; an old client sending only a quantity gets a
    // grid close to that many seats.
    const grid = tiers.map((t) => {
      if (!isSeated(t) || mode !== 'GRID') return null;
      const perRow =
        t.seatsPerRow ??
        Math.min(Math.max(Math.ceil(Math.sqrt((t.quantity || 0) * 2)), 1), 16);
      const rows = t.rows ?? Math.ceil((t.quantity || 0) / perRow);
      if (!(rows >= 1 && rows <= 100 && perRow >= 1 && perRow <= 60)) {
        throw new BadRequestException(
          `Hạng vé "${t.type}": nhập số hàng (1–100) và số ghế mỗi hàng (1–60).`,
        );
      }
      return { rows, seatsPerRow: perRow };
    });

    let venueLayout: SeatLayout | null = null;
    if (seatedCount && mode === 'VENUE') {
      const venue = data.venueId
        ? await this.venuesRepo.findOne({ where: { id: data.venueId } })
        : null;
      if (!venue?.layout?.sections?.length) {
        throw new BadRequestException(
          'Địa điểm này chưa có sơ đồ ghế. Hãy chọn cách xếp ghế khác.',
        );
      }
      venueLayout = venue.layout;
    }
    const needsSeats = seatedCount > 0 && mode !== 'GRID';

    const id = await this.eventsRepo.manager.transaction(async (m) => {
      const saved = await m.save(
        m.create(Event, {
          title: data.title,
          description: data.description,
          location: data.location,
          category: data.category?.trim() || 'Khác',
          bannerUrl: data.bannerUrl,
          venueId: data.venueId || null,
          bannerFocusX: data.bannerFocusX ?? 50,
          bannerFocusY: data.bannerFocusY ?? 50,
          startTime: this.parseDate(data.startTime, 'Thời gian bắt đầu'),
          endTime: this.parseDate(data.endTime, 'Thời gian kết thúc'),
          featured: data.featured ?? false,
          featuredOrder: data.featuredOrder ?? 0,
          status: needsSeats ? 'DRAFT' : (data.status ?? 'ON_SALE'),
          saleOpenAt: data.saleOpenAt ? new Date(data.saleOpenAt) : null,
        }),
      );
      const blocks: { ticket: Ticket; rows: number; seatsPerRow: number }[] =
        [];
      for (const [i, t] of tiers.entries()) {
        const ticket = await m.save(
          m.create(Ticket, {
            type: t.type,
            price: t.price,
            // Seated: set from its seats below (or once the map is made).
            quantity: isSeated(t) ? 0 : t.quantity,
            seating: isSeated(t) ? 'SEATED' : 'GENERAL',
            description: t.description?.trim() || null,
            color: t.color ?? null,
            event: { id: saved.id } as Event,
          }),
        );
        if (grid[i]) blocks.push({ ticket, ...grid[i] });
      }
      if (blocks.length) {
        await this.rebuildSeats(m, saved.id, this.gridLayout(blocks));
      } else if (venueLayout) {
        // The event's own copy, its blocks not yet given a tier.
        await m.update(Event, saved.id, {
          seatLayout: {
            ...venueLayout,
            sections: (venueLayout.sections ?? []).map((sec) => ({
              ...sec,
              ticketId: undefined,
            })),
          },
        });
      }
      return saved.id;
    });

    return { ...(await this.getEvent(id)), needsSeats };
  }

  /**
   * A map for a grid event: each tier one block of rows x seatsPerRow,
   * centred under the stage, top to bottom, its rows lettered on from
   * the block above (VIP A–E, then Standard F…).
   */
  private gridLayout(
    blocks: { ticket: Ticket; rows: number; seatsPerRow: number }[],
  ): SeatLayout {
    const CELL = 28;
    const width = Math.max(
      900,
      ...blocks.map((b) => b.seatsPerRow * CELL + 80),
    );
    let y = 80;
    let row = 0;
    const sections = blocks.map((b, i) => {
      const w = b.seatsPerRow * CELL;
      const section = {
        id: `g${i + 1}`,
        type: 'rect',
        label: b.ticket.type,
        ticketId: b.ticket.id,
        x: Math.round((width - w) / 2),
        y,
        rows: b.rows,
        seatsPerRow: b.seatsPerRow,
        rotation: 0,
        curve: 0,
        startLabel: this.rowName(row),
        color: b.ticket.color ?? ZONE_COLORS[i % ZONE_COLORS.length],
      };
      y += b.rows * CELL + 36;
      row += b.rows;
      return section;
    });
    return {
      stage: { x: Math.round((width - 340) / 2), y: 16, w: 340, h: 40 },
      sections,
    } as SeatLayout;
  }

  async updateEvent(
    id: number,
    data: Partial<{
      title: string;
      description: string;
      location: string;
      category: string;
      bannerUrl: string;
      bannerFocusX: number;
      bannerFocusY: number;
      startTime: string;
      endTime: string;
      venueId: number | null;
      featured: boolean;
      featuredOrder: number;
      status: 'DRAFT' | 'UPCOMING' | 'ON_SALE';
      saleOpenAt: string | null;
    }>,
  ) {
    const event = await this.eventsRepo.findOne({ where: { id } });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');

    if (data.title !== undefined) event.title = data.title;
    if (data.description !== undefined) event.description = data.description;
    if (data.location !== undefined) event.location = data.location;
    if (data.category !== undefined)
      event.category = data.category.trim() || 'Khác';
    if (data.bannerUrl !== undefined) event.bannerUrl = data.bannerUrl;
    if (data.bannerFocusX !== undefined) event.bannerFocusX = data.bannerFocusX;
    if (data.bannerFocusY !== undefined) event.bannerFocusY = data.bannerFocusY;
    if (data.startTime !== undefined) {
      event.startTime = this.parseDate(data.startTime, 'Thời gian bắt đầu');
    }
    if (data.endTime !== undefined) {
      event.endTime = this.parseDate(data.endTime, 'Thời gian kết thúc');
    }
    if ('venueId' in data) event.venueId = data.venueId ?? null;
    if (data.featured !== undefined) event.featured = data.featured;
    if (data.featuredOrder !== undefined)
      event.featuredOrder = data.featuredOrder;
    if (data.status !== undefined && data.status !== event.status) {
      if (data.status !== 'DRAFT') {
        const missing = await this.tiersWithoutSeats(id);
        if (missing.length) {
          throw new BadRequestException(
            `Chưa mở bán được: hạng vé ${missing.map((n) => `"${n}"`).join(', ')} chưa có ghế. ` +
              'Hãy xếp ghế trong "Sơ đồ ghế" trước.',
          );
        }
      }
      event.status = data.status;
    }
    if ('saleOpenAt' in data)
      event.saleOpenAt = data.saleOpenAt ? new Date(data.saleOpenAt) : null;

    await this.eventsRepo.save(event);
    return this.getEvent(id);
  }

  async deleteEvent(id: number) {
    const event = await this.eventsRepo.findOne({
      where: { id },
      relations: ['tickets', 'tickets.seats'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');

    const ticketIds = event.tickets.map((t) => t.id);
    await this.assertNothingSold(ticketIds, 'sự kiện');

    if (ticketIds.length) {
      await this.reservationsRepo
        .createQueryBuilder()
        .delete()
        .where('ticketId IN (:...ticketIds)', { ticketIds })
        .execute();
    }

    for (const ticket of event.tickets) {
      if (ticket.seats?.length) {
        await this.seatsRepo.remove(ticket.seats);
      }
    }
    if (event.tickets?.length) {
      await this.ticketsRepo.remove(event.tickets);
    }
    await this.reviewsRepo
      .createQueryBuilder()
      .delete()
      .where('eventId = :id', { id })
      .execute();
    await this.eventsRepo.remove(event);

    return { message: 'Đã xóa sự kiện.' };
  }

  // ─── Tickets for Event ────────────────────────────────────────────────────

  async addTicketToEvent(
    eventId: number,
    data: {
      type: string;
      price: number;
      quantity: number;
      seating?: 'SEATED' | 'GENERAL';
      description?: string;
      color?: string;
    },
  ) {
    const event = await this.eventsRepo.findOne({
      where: { id: eventId },
      relations: ['venue'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');

    const seated = data.seating !== 'GENERAL';
    const ticket = this.ticketsRepo.create({
      type: data.type,
      price: data.price,
      quantity: seated ? 0 : data.quantity,
      seating: seated ? 'SEATED' : 'GENERAL',
      description: data.description?.trim() || null,
      color: data.color ?? null,
      event,
    });
    await this.ticketsRepo.save(ticket);
    // A seated tier starts with no seats: the admin gives it a block in the
    // seat designer, and its tickets are its seats.
    return this.getEvent(eventId);
  }

  /**
   * Edit an existing ticket tier. Renaming and re-pricing are always safe;
   * changing the quantity has to reconcile the Seat rows behind it, and must
   * never touch a seat somebody already holds or bought.
   */
  async updateTicket(
    ticketId: number,
    data: Partial<{
      type: string;
      price: number;
      quantity: number;
      description: string;
      color: string;
    }>,
  ) {
    const ticket = await this.ticketsRepo.findOne({
      where: { id: ticketId },
      relations: ['seats', 'event', 'event.venue'],
    });
    if (!ticket) throw new NotFoundException('Loại vé không tồn tại.');

    const patch: Partial<Ticket> = {};

    if (data.description !== undefined) {
      patch.description = String(data.description).trim() || null;
    }
    if (data.color !== undefined) patch.color = data.color || null;

    if (data.type !== undefined) {
      const type = String(data.type).trim();
      if (!type)
        throw new BadRequestException('Tên loại vé không được để trống.');
      patch.type = type;
    }

    if (data.price !== undefined) {
      const price = Number(data.price);
      if (!Number.isFinite(price) || price < 0) {
        throw new BadRequestException('Giá vé không hợp lệ.');
      }
      patch.price = price;
    }

    if (data.quantity !== undefined && ticket.seating !== 'GENERAL') {
      throw new BadRequestException(
        'Số vé của hạng ngồi bằng số ghế trên sơ đồ. Hãy thêm hoặc bớt ghế trong "Sơ đồ ghế".',
      );
    }
    if (data.quantity !== undefined) {
      // The admin edits the tier's TOTAL (held + sold + left). The column
      // stores what is left, which buyers lower and raise as they hold and
      // release tickets, so it is recomputed under the same row lock their
      // reservations take, from a count made inside that lock.
      const total = Number(data.quantity);
      if (!Number.isInteger(total) || total < 0) {
        throw new BadRequestException(
          'Số lượng vé phải là số nguyên không âm.',
        );
      }

      await this.ticketsRepo.manager.transaction(async (m) => {
        await m
          .createQueryBuilder(Ticket, 't')
          .setLock('pessimistic_write')
          .where('t.id = :id', { id: ticketId })
          .getOne();
        const taken = await m.count(Reservation, {
          where: {
            ticket: { id: ticketId },
            status: In(['HOLD', 'CONFIRMED']),
          },
        });
        if (total < taken) {
          throw new BadRequestException(
            `Không thể giảm xuống ${total} vé — đã có ${taken} vé đang giữ hoặc đã bán.`,
          );
        }

        await m.update(Ticket, ticketId, { ...patch, quantity: total - taken });
      });
      return this.getEvent(ticket.event.id);
    }

    if (Object.keys(patch).length) {
      await this.ticketsRepo.update(ticketId, patch);
    }

    return this.getEvent(ticket.event.id);
  }

  async deleteTicket(ticketId: number) {
    const ticket = await this.ticketsRepo.findOne({
      where: { id: ticketId },
      relations: ['seats', 'event'],
    });
    if (!ticket) throw new NotFoundException('Loại vé không tồn tại.');
    await this.assertNothingSold([ticketId], 'loại vé này');

    await this.reservationsRepo
      .createQueryBuilder()
      .delete()
      .where('ticketId = :ticketId', { ticketId })
      .execute();

    if (ticket.seats?.length) {
      await this.seatsRepo.remove(ticket.seats);
    }
    const eventId = ticket.event?.id;
    await this.ticketsRepo.remove(ticket);

    if (eventId) return this.getEvent(eventId);
    return { message: 'Đã xóa loại vé.' };
  }

  // ─── Users ────────────────────────────────────────────────────────────────

  async getUsers() {
    const users = await this.usersRepo.find({ order: { id: 'DESC' } });

    const userIds = users.map((u) => u.id);
    const reservationCounts: Record<number, number> = {};

    if (userIds.length) {
      const counts = await this.reservationsRepo
        .createQueryBuilder('r')
        .select('r.userId', 'userId')
        .addSelect('COUNT(r.id)', 'count')
        .where('r.status = :status', { status: 'CONFIRMED' })
        .groupBy('r.userId')
        .getRawMany<{ userId: number; count: string }>();
      for (const c of counts) {
        reservationCounts[c.userId] = Number(c.count);
      }
    }

    return users.map((u) => ({
      id: u.id,
      email: u.email,
      phone: u.phone,
      role: u.role,
      googleId: u.googleId ? true : false,
      createdAt: u.createdAt,
      completedOrders: reservationCounts[u.id] || 0,
    }));
  }

  async getUserDetail(userId: number) {
    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User không tồn tại.');

    const reservations = await this.reservationsRepo.find({
      where: { user: { id: userId } },
      relations: ['ticket', 'ticket.event', 'seat'],
      order: { createdAt: 'DESC' },
    });

    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role,
      googleId: user.googleId ? true : false,
      createdAt: user.createdAt,
      reservations: reservations.map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: r.createdAt,
        eventTitle: r.ticket?.event?.title,
        ticketType: r.ticket?.type,
        price: r.ticket?.price,
        seatLabel: r.seat?.label,
      })),
    };
  }

  private async verifyAdminPassword(adminId: number, password: string) {
    const admin = await this.usersRepo.findOne({ where: { id: adminId } });
    if (!admin || !admin.password) {
      throw new ForbiddenException('Không thể xác thực tài khoản admin.');
    }
    const match = await bcrypt.compare(password, admin.password);
    if (!match) {
      throw new ForbiddenException('Mật khẩu admin không đúng.');
    }
  }

  async createUser(
    data: {
      email: string;
      password: string;
      phone?: string;
      role: string;
      adminPassword?: string;
    },
    adminId: number,
  ) {
    if (data.role === 'ADMIN') {
      if (!data.adminPassword)
        throw new ForbiddenException(
          'Cần nhập mật khẩu admin để tạo tài khoản admin.',
        );
      await this.verifyAdminPassword(adminId, data.adminPassword);
    }

    const existing = await this.usersRepo.findOne({
      where: { email: data.email },
    });
    if (existing) throw new BadRequestException('Email đã tồn tại.');

    if (!['USER', 'ADMIN'].includes(data.role)) {
      throw new BadRequestException('Role không hợp lệ.');
    }

    const hashed = await bcrypt.hash(data.password, 10);
    const user = this.usersRepo.create({
      email: data.email,
      password: hashed,
      phone: data.phone || undefined,
      role: data.role,
    });
    await this.usersRepo.save(user);
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role,
    };
  }

  async updateUser(
    userId: number,
    data: { email?: string; phone?: string; role?: string; password?: string },
    adminId: number,
    adminPassword?: string,
  ) {
    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User không tồn tại.');

    const isChangingToAdmin = data.role === 'ADMIN' && user.role !== 'ADMIN';
    const isChangingFromAdmin =
      data.role && data.role !== 'ADMIN' && user.role === 'ADMIN';
    const targetIsAdmin = user.role === 'ADMIN';

    if (isChangingToAdmin || isChangingFromAdmin || targetIsAdmin) {
      if (!adminPassword)
        throw new ForbiddenException(
          'Cần nhập mật khẩu admin để thao tác với tài khoản admin.',
        );
      await this.verifyAdminPassword(adminId, adminPassword);
    }

    if (data.email !== undefined) {
      if (data.email !== user.email) {
        const dup = await this.usersRepo.findOne({
          where: { email: data.email },
        });
        if (dup) throw new BadRequestException('Email đã tồn tại.');
      }
      user.email = data.email;
    }
    if (data.phone !== undefined) user.phone = data.phone || null;
    if (data.role && ['USER', 'ADMIN'].includes(data.role))
      user.role = data.role;
    if (data.password) user.password = await bcrypt.hash(data.password, 10);

    await this.usersRepo.save(user);
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role,
    };
  }

  async deleteUser(userId: number, adminId: number, adminPassword: string) {
    await this.verifyAdminPassword(adminId, adminPassword);

    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User không tồn tại.');
    if (user.id === adminId)
      throw new BadRequestException('Không thể xóa chính mình.');

    await this.reservationsRepo
      .createQueryBuilder()
      .delete()
      .where('userId = :userId', { userId })
      .execute();

    await this.usersRepo.remove(user);
    return { message: 'Đã xóa người dùng.' };
  }

  // ─── Reservations / Orders ────────────────────────────────────────────────

  // ─── Refunds ──────────────────────────────────────────────────────────────

  /**
   * Payments whose money came in for tickets that were no longer held (paid
   * too late, or twice). Someone has to send that money back by hand, in the
   * gateway's merchant portal or by bank transfer. Newest first.
   */
  async getRefunds(status: 'REFUND_REQUIRED' | 'REFUNDED') {
    const payments = await this.paymentsRepo.find({
      where: { status },
      relations: ['user'],
      order: { updatedAt: 'DESC' },
      take: 200,
    });
    const ids = [
      ...new Set(payments.flatMap((p) => p.reservationIds.map(Number))),
    ];
    const reservations = ids.length
      ? await this.reservationsRepo.find({
          where: { id: In(ids) },
          relations: ['ticket', 'ticket.event', 'seat'],
        })
      : [];
    const byId = new Map(reservations.map((r) => [r.id, r]));

    return payments.map((p) => {
      const items = p.reservationIds
        .map((id) => byId.get(Number(id)))
        .filter((r): r is Reservation => !!r);
      const tickets = items.map((r) => ({
        id: r.id,
        status: r.status,
        event: r.ticket?.event?.title ?? null,
        type: r.ticket?.type ?? null,
        seat: r.seat?.label ?? null,
        price: Number(r.ticket?.price ?? 0),
      }));
      const { due, booked } = refundDue(
        Number(p.amount),
        p.responseCode,
        tickets,
      );
      // VietQR: where to send it, once the buyer has said (refund email).
      const account =
        p.refundBankBin && p.refundAccountNo && p.refundAccountName
          ? {
              bankBin: p.refundBankBin,
              bank: bankName(p.refundBankBin),
              accountNo: p.refundAccountNo,
              accountName: p.refundAccountName,
              givenAt: p.refundInfoAt,
              qrUrl: refundQrUrl({
                bin: p.refundBankBin,
                accountNo: p.refundAccountNo,
                accountName: p.refundAccountName,
                amount: due,
                orderId: p.orderId,
              }),
            }
          : null;
      return {
        id: p.id,
        orderId: p.orderId,
        provider: p.provider,
        amount: Number(p.amount),
        due,
        status: p.status,
        transactionNo: p.vnpTransactionNo || null,
        email: p.user?.email ?? items[0]?.guestEmail ?? null,
        booked,
        tickets,
        notifiedAt: p.refundNotifiedAt,
        account,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      };
    });
  }

  /** The admin sent the money back: the payment leaves the to-do list. */
  async markRefunded(paymentId: number) {
    const res = await this.paymentsRepo.update(
      { id: paymentId, status: 'REFUND_REQUIRED' },
      { status: 'REFUNDED' },
    );
    if (!res.affected) {
      throw new BadRequestException(
        'Đơn này không ở trạng thái cần hoàn tiền.',
      );
    }
    return { message: 'Đã đánh dấu đã hoàn tiền.' };
  }

  async getOrders(status?: string) {
    const where: FindOptionsWhere<Reservation> = status ? { status } : {};

    const rows = await this.reservationsRepo.find({
      where,
      relations: ['user', 'ticket', 'ticket.event', 'seat'],
      order: { createdAt: 'DESC' },
    });
    // The buyer's id, email and name only: never the password hash.
    return rows.map((r) => ({ ...r, user: buyerOf(r.user) }));
  }

  /**
   * One order line in full: the buyer, the ticket and seat, and every
   * payment that covered it (a hold can be paid for more than once, e.g.
   * a transfer that arrived after the hold had expired), with the other
   * tickets bought in the same payment.
   */
  async getOrder(id: number) {
    const r = await this.reservationsRepo.findOne({
      where: { id },
      relations: ['user', 'ticket', 'ticket.event', 'seat'],
    });
    if (!r) throw new NotFoundException('Không tìm thấy đơn.');
    const payments = await this.paymentsRepo
      .createQueryBuilder('p')
      .where(`:id = ANY(string_to_array(p."reservationIds", ','))`, {
        id: String(id),
      })
      .orderBy('p.createdAt', 'DESC')
      .getMany();
    const ids = [
      ...new Set(payments.flatMap((p) => p.reservationIds.map(Number))),
    ];
    const lines = ids.length
      ? await this.reservationsRepo.find({
          where: { id: In(ids) },
          relations: ['ticket', 'seat'],
          order: { id: 'ASC' },
        })
      : [r];
    return {
      id: r.id,
      status: r.status,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      confirmationCode: r.confirmationCode ?? null,
      buyer: buyerOf(r.user),
      guestEmail: r.guestEmail,
      event: r.ticket?.event
        ? {
            id: r.ticket.event.id,
            title: r.ticket.event.title,
            startTime: r.ticket.event.startTime,
            location: r.ticket.event.location,
          }
        : null,
      ticket: r.ticket
        ? {
            id: r.ticket.id,
            type: r.ticket.type,
            price: Number(r.ticket.price),
          }
        : null,
      seat: r.seat?.label ?? null,
      payments: payments.map((p) => ({
        orderId: p.orderId,
        provider: p.provider,
        amount: Number(p.amount),
        status: p.status,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        bankTranNo: p.bankTranNo ?? null,
        refundNotifiedAt: p.refundNotifiedAt,
        refundInfoAt: p.refundInfoAt,
      })),
      lines: lines.map((x) => ({
        id: x.id,
        status: x.status,
        type: x.ticket?.type ?? null,
        price: x.ticket ? Number(x.ticket.price) : null,
        seat: x.seat?.label ?? null,
        confirmationCode: x.confirmationCode ?? null,
      })),
    };
  }

  // ─── Seat Layout Designer ────────────────────────────────────────────────

  /**
   * Saves an event's seat map, and with it the seats: what the map shows is
   * what buyers can pick. Moving, renaming or recolouring blocks keeps the
   * seats. A change to which tier a block sells, or to how many seats it
   * has, makes the seats afresh: refused once any seat is held or sold,
   * and for a map made from a real hall plan, whose seats cannot be redrawn.
   * `force` makes them afresh even if nothing changed.
   */
  async saveSeatLayout(
    eventId: number,
    layout: SeatLayout,
    opts: { force?: boolean } = {},
  ) {
    return this.eventsRepo.manager.transaction(async (m) => {
      const event = await m.findOne(Event, { where: { id: eventId } });
      if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
      // Locked so no hold lands while the seats change.
      const tickets = await m.find(Ticket, {
        where: { event: { id: eventId } },
        lock: { mode: 'pessimistic_write' },
      });
      const own = new Map(tickets.map((t) => [t.id, t]));
      const sections = layout.sections ?? [];
      for (const sec of sections) {
        if (sec.ticketId == null) continue;
        const t = own.get(sec.ticketId);
        if (!t) {
          throw new BadRequestException(
            `Khu "${sec.label ?? ''}" được gán một hạng vé không thuộc sự kiện này.`,
          );
        }
        if (t.seating === 'GENERAL') {
          throw new BadRequestException(
            `Hạng vé "${t.type}" là vé đứng, không gán vào khu ghế được.`,
          );
        }
      }

      const seated = tickets.filter((t) => t.seating !== 'GENERAL');
      const ids = seated.map((t) => t.id);
      const actual = await this.seatCounts(m, ids);
      const expected = new Map<number, number>();
      for (const sec of sections) {
        if (sec.ticketId == null) continue;
        expected.set(
          sec.ticketId,
          (expected.get(sec.ticketId) ?? 0) + this.sectionSeats(sec),
        );
      }
      const unchanged =
        this.seatShape(event.seatLayout) === this.seatShape(layout) &&
        ids.every((id) => (actual.get(id) ?? 0) === (expected.get(id) ?? 0));
      if (unchanged && !opts.force) {
        await m.update(Event, eventId, { seatLayout: layout });
        return { message: 'Đã lưu sơ đồ.', rebuilt: false };
      }

      const keepOnly = 'Bạn vẫn chỉnh được vị trí, tên khu và màu.';
      if (sections.some((sec) => sec.seatCount != null)) {
        throw new BadRequestException(
          `Sơ đồ này dựng từ danh sách ghế thật nên không thêm, bớt hay đổi số ghế được. ${keepOnly}`,
        );
      }
      const busy = ids.length
        ? await m.count(Seat, {
            where: { ticket: { id: In(ids) }, status: Not('AVAILABLE') },
          })
        : 0;
      if (busy) {
        throw new BadRequestException(
          `Đã có ${busy} ghế đang được giữ hoặc đã bán, nên không đổi được khu hay số ghế. ${keepOnly}`,
        );
      }
      const had = [...actual.values()].reduce((a, b) => a + b, 0);
      if (had > 0 && expected.size === 0) {
        throw new BadRequestException(
          `Chưa có khu nào được gán hạng vé: lưu lúc này sẽ xoá hết ${had} ghế hiện có. Hãy gán "Loại vé" cho các khu trước.`,
        );
      }
      const total = await this.rebuildSeats(m, eventId, layout);
      return {
        message: `Đã lưu sơ đồ và tạo ${total} ghế.`,
        rebuilt: true,
        total,
      };
    });
  }

  /**
   * What of a map decides its seats: which tier each block sells, its
   * size, and how its rows are lettered. Positions, names and colours
   * are left out.
   */
  private seatShape(layout: SeatLayout | null | undefined) {
    return JSON.stringify(
      (layout?.sections ?? [])
        .filter((sec) => sec.ticketId != null)
        .map((sec) => {
          const rec = sec as LayoutSection & { type?: string };
          return [
            sec.ticketId,
            rec.type ?? 'rect',
            sec.rows ?? 1,
            sec.seatsPerRow ?? 10,
            sec.seatCount ?? null,
            (sec.startLabel || 'A').toUpperCase(),
            (((Math.round((sec.rotation || 0) / 90) % 4) + 4) % 4) % 2,
          ];
        }),
    );
  }

  /**
   * Makes the seats of an event's seated tiers from its map, replacing the
   * old ones, and saves the map. Each tier then sells exactly its seats; a
   * tier with no block has none. Callers have checked no seat is held or
   * sold.
   */
  private async rebuildSeats(
    m: EntityManager,
    eventId: number,
    layout: SeatLayout,
  ) {
    const tickets = await m.find(Ticket, {
      where: { event: { id: eventId } },
    });
    const seatedIds = tickets
      .filter((t) => t.seating !== 'GENERAL')
      .map((t) => t.id);
    if (seatedIds.length) {
      // Holds that expired or were cancelled still point at their old
      // seat; they let go of it so it can be removed. (Live holds and
      // sales were refused before we got here.)
      await m.query(
        `UPDATE reservation SET "seatId" = NULL
         WHERE status IN ('EXPIRED', 'CANCELLED')
           AND "seatId" IN (SELECT id FROM seat WHERE "ticketId" = ANY($1))`,
        [seatedIds],
      );
      await m.delete(Seat, { ticket: { id: In(seatedIds) } });
    }
    const counts = new Map<number, number>();
    // Next free lettered row per tier: two blocks of one tier must not both
    // start at "A", or a buyer could not tell which "A5" is theirs.
    const nextRowIndex = new Map<number, number>();
    let total = 0;
    for (const section of layout.sections ?? []) {
      const ticketId = section.ticketId;
      if (ticketId == null || !seatedIds.includes(ticketId)) continue;
      const rowCount = section.rows || 1;
      const colCount = section.seatsPerRow || 10;
      const startLabel = (section.startLabel || 'A').toUpperCase();
      // Sections rotated ~90°/270° show their lettered rows running
      // vertically: transpose so on-screen lines get the letters.
      const rot = section.rotation || 0;
      const transposed = (((Math.round(rot / 90) % 4) + 4) % 4) % 2 === 1;
      const letteredCount = transposed ? colCount : rowCount;
      const requested = Math.max(0, startLabel.charCodeAt(0) - 65);
      const base = Math.max(requested, nextRowIndex.get(ticketId) ?? 0);
      nextRowIndex.set(ticketId, base + letteredCount);

      const seats: Partial<Seat>[] = [];
      for (let r = 0; r < rowCount; r++) {
        for (let c = 0; c < colCount; c++) {
          seats.push({
            row: r,
            col: c,
            label: transposed
              ? `${this.rowName(base + c)}${r + 1}`
              : `${this.rowName(base + r)}${c + 1}`,
            status: 'AVAILABLE',
            ticket: { id: ticketId } as Ticket,
          });
        }
      }
      for (let i = 0; i < seats.length; i += 1000) {
        await m.insert(Seat, seats.slice(i, i + 1000));
      }
      counts.set(ticketId, (counts.get(ticketId) ?? 0) + seats.length);
      total += seats.length;
    }
    for (const id of seatedIds) {
      await m.update(Ticket, id, { quantity: counts.get(id) ?? 0 });
    }
    await m.update(Event, eventId, { seatLayout: layout });
    return total;
  }

  async getSeatLayout(eventId: number) {
    const event = await this.eventsRepo.findOne({
      where: { id: eventId },
      relations: ['tickets', 'tickets.seats', 'venue'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    // Use event's own layout; fall back to venue layout
    const layout = event.seatLayout || event.venue?.layout || null;
    return {
      layout,
      venueId: event.venueId || null,
      venueName: event.venue?.name || null,
      tickets: (event.tickets || []).map((t) => ({
        id: t.id,
        type: t.type,
        price: t.price,
        quantity: t.quantity,
        seating: t.seating,
        seatCount: t.seats?.length ?? 0,
      })),
    };
  }

  /** How many seats a block of the map holds. */
  private sectionSeats(sec: LayoutSection) {
    return sec.seatCount ?? (sec.rows || 1) * (sec.seatsPerRow || 10);
  }

  /**
   * Events with a drawn seat map, to copy onto event `eventId`: each with
   * the tiers its blocks use and how many seats those blocks hold.
   */
  async getLayoutSources(eventId: number) {
    const events = await this.eventsRepo
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.tickets', 't')
      .where('e.id <> :eventId', { eventId })
      .andWhere(
        `jsonb_array_length(COALESCE(e."seatLayout"->'sections', '[]'::jsonb)) > 0`,
      )
      .orderBy('e.startTime', 'DESC')
      .getMany();
    return events.map((e) => {
      const sections = e.seatLayout?.sections ?? [];
      const tiers = (e.tickets ?? [])
        .map((t) => {
          const own = sections.filter((s) => s.ticketId === t.id);
          return {
            id: t.id,
            type: t.type,
            price: Number(t.price),
            seats: own.reduce((n, s) => n + this.sectionSeats(s), 0),
            blocks: own.length,
          };
        })
        .filter((t) => t.blocks > 0);
      return {
        id: e.id,
        title: e.title,
        startTime: e.startTime,
        blocks: sections.length,
        // Copied seat by seat (a real hall's gaps) rather than regenerated.
        positioned: sections.some((s) => s.seatCount != null),
        tiers,
      };
    });
  }

  /**
   * Copies event `fromEventId`'s seat map onto event `eventId`, its tier
   * `from` becoming this event's tier `to`. The map's blocks, stage and
   * marks are copied; then the seats: a map made from a real hall plan
   * (blocks with seatCount) has its seats copied one by one, with their
   * row/col, so aisles and short rows survive; a drawn grid map gets its
   * seats generated as "Tạo ghế" would. Refused once any seat of this event
   * is held or sold. Tiers that get no block lose their seats.
   */
  async copyLayout(
    eventId: number,
    fromEventId: number,
    tiers: { from: number; to: number }[],
  ) {
    if (eventId === fromEventId) {
      throw new BadRequestException('Hãy chọn một sự kiện khác để sao chép.');
    }
    const [event, source] = await Promise.all([
      this.eventsRepo.findOne({
        where: { id: eventId },
        relations: ['tickets', 'tickets.seats'],
      }),
      this.eventsRepo.findOne({
        where: { id: fromEventId },
        relations: ['tickets'],
      }),
    ]);
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    const sourceSections = source?.seatLayout?.sections ?? [];
    if (!source || !sourceSections.length) {
      throw new BadRequestException('Sự kiện mẫu không có sơ đồ ghế.');
    }

    const own = new Map((event.tickets ?? []).map((t) => [t.id, t]));
    const theirs = new Set((source.tickets ?? []).map((t) => t.id));
    const toOf = new Map<number, Ticket>();
    for (const { from, to } of tiers) {
      const target = own.get(to);
      if (!theirs.has(from) || !target) {
        throw new BadRequestException('Cách ghép hạng vé không hợp lệ.');
      }
      if (target.seating === 'GENERAL') {
        throw new BadRequestException(
          `Hạng vé "${target.type}" là vé đứng, không gán vào khu ghế được.`,
        );
      }
      toOf.set(from, target);
    }
    const sections = sourceSections.filter(
      (s) => s.ticketId !== undefined && toOf.has(s.ticketId),
    );
    if (!sections.length) {
      throw new BadRequestException('Hãy ghép ít nhất một hạng vé.');
    }
    for (const t of event.tickets ?? []) {
      if (t.seats?.some((s) => s.status !== 'AVAILABLE')) {
        throw new BadRequestException(
          `Hạng vé "${t.type}" đã có ghế đang giữ hoặc đã bán, không thay sơ đồ được.`,
        );
      }
    }

    const positioned = sections.some((s) => s.seatCount != null);
    const copied = sections.map((s) => {
      const target = toOf.get(s.ticketId!)!;
      const rec = s as LayoutSection & { color?: string; label?: string };
      return {
        ...s,
        ticketId: target.id,
        color: target.color ?? rec.color,
      };
    });
    const layout = {
      ...(source.seatLayout as Record<string, unknown>),
      sections: copied,
    } as SeatLayout;

    if (!positioned) {
      // A drawn grid: the seats follow from rows × seats per row.
      const res = await this.saveSeatLayout(eventId, layout, { force: true });
      return { ...res, message: `Đã sao chép sơ đồ. ${res.message}` };
    }

    return this.eventsRepo.manager.transaction(async (m) => {
      // Lock this event's tiers so no hold lands while the seats change.
      const locked = await m.find(Ticket, {
        where: { event: { id: eventId } },
        lock: { mode: 'pessimistic_write' },
      });
      const busy = await m.count(Seat, {
        where: {
          ticket: { id: In(locked.map((t) => t.id)) },
          status: Not('AVAILABLE'),
        },
      });
      if (busy) {
        throw new BadRequestException(
          'Sự kiện đã có ghế đang giữ hoặc đã bán, không thay sơ đồ được.',
        );
      }
      await m.delete(Seat, { ticket: { id: In(locked.map((t) => t.id)) } });

      // The seat map hands a tier's seats to its blocks in id order, block
      // by block in map order: copy them in that same order.
      const pools = new Map<number, Seat[]>();
      for (const from of new Set(sections.map((s) => s.ticketId!))) {
        pools.set(
          from,
          await m.find(Seat, {
            where: { ticket: { id: from } },
            order: { id: 'ASC' },
          }),
        );
      }
      const cursor = new Map<number, number>();
      const counts = new Map<number, number>();
      let total = 0;
      for (const sec of sections) {
        const from = sec.ticketId!;
        const to = toOf.get(from)!.id;
        const start = cursor.get(from) ?? 0;
        const slice = (pools.get(from) ?? []).slice(
          start,
          start + this.sectionSeats(sec),
        );
        cursor.set(from, start + slice.length);
        for (let i = 0; i < slice.length; i += 1000) {
          await m.insert(
            Seat,
            slice.slice(i, i + 1000).map((s) => ({
              row: s.row,
              col: s.col,
              label: s.label,
              status: 'AVAILABLE',
              ticket: { id: to } as Ticket,
            })),
          );
        }
        counts.set(to, (counts.get(to) ?? 0) + slice.length);
        total += slice.length;
      }
      // Seated tiers now hold exactly their seats; one left without a
      // block has none to sell.
      for (const t of locked) {
        if (t.seating === 'GENERAL') continue;
        await m.update(Ticket, t.id, { quantity: counts.get(t.id) ?? 0 });
      }
      await m.update(Event, eventId, { seatLayout: layout });
      return {
        message: `Đã sao chép sơ đồ và ${total} ghế.`,
        total,
      };
    });
  }

  /** Makes the seats afresh from the map as saved (or the venue's). */
  async generateSeatsFromLayout(eventId: number) {
    const event = await this.eventsRepo.findOne({
      where: { id: eventId },
      relations: ['venue'],
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');
    const layout = event.seatLayout || event.venue?.layout;
    if (!layout?.sections?.length) {
      throw new BadRequestException('Sự kiện chưa có sơ đồ ghế.');
    }
    return this.saveSeatLayout(eventId, layout, { force: true });
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /**
   * Parse a date the client sent. The admin UI sends full ISO instants, so a
   * value that doesn't parse is a bug worth surfacing — `new Date(null)` would
   * otherwise store 1970 without a word.
   */
  private parseDate(value: unknown, field: string): Date {
    const d = new Date(value as string);
    if (!value || Number.isNaN(d.getTime())) {
      throw new BadRequestException(`${field} không hợp lệ.`);
    }
    return d;
  }

  /**
   * Row name for a 0-based row index: A…Z, then AA, AB, … Doing this with a
   * bare `String.fromCharCode(65 + i)` broke past row 26 and emitted junk like
   * "|1" or "~3", because the code point ran off the end of the alphabet.
   */
  private rowName(index: number): string {
    let n = Math.max(0, index);
    let out = '';
    do {
      out = String.fromCharCode(65 + (n % 26)) + out;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return out;
  }

  // ─── Venues ───────────────────────────────────────────────────────────────

  async getVenues() {
    return this.venuesRepo.find({ order: { name: 'ASC' } });
  }

  async getVenue(id: number) {
    const venue = await this.venuesRepo.findOne({ where: { id } });
    if (!venue) throw new NotFoundException('Địa điểm không tồn tại.');
    return venue;
  }

  async createVenue(data: {
    name: string;
    address?: string;
    capacity?: number;
  }) {
    const venue = this.venuesRepo.create({
      name: data.name,
      address: data.address,
      capacity: data.capacity,
    });
    return this.venuesRepo.save(venue);
  }

  async updateVenue(
    id: number,
    data: { name?: string; address?: string; capacity?: number },
  ) {
    const venue = await this.venuesRepo.findOne({ where: { id } });
    if (!venue) throw new NotFoundException('Địa điểm không tồn tại.');
    if (data.name !== undefined) venue.name = data.name;
    if (data.address !== undefined) venue.address = data.address;
    if (data.capacity !== undefined) venue.capacity = data.capacity;
    return this.venuesRepo.save(venue);
  }

  async deleteVenue(id: number) {
    const venue = await this.venuesRepo.findOne({ where: { id } });
    if (!venue) throw new NotFoundException('Địa điểm không tồn tại.');
    await this.eventsRepo.update({ venueId: id }, { venueId: null });
    await this.venuesRepo.remove(venue);
    return { message: 'Đã xóa địa điểm.' };
  }

  async saveVenueLayout(id: number, layout: SeatLayout) {
    const venue = await this.venuesRepo.findOne({ where: { id } });
    if (!venue) throw new NotFoundException('Địa điểm không tồn tại.');
    venue.layout = layout;
    await this.venuesRepo.save(venue);
    return { message: 'Đã lưu layout.' };
  }
}
