import { readFileSync } from 'fs';
import { join } from 'path';
import dataSource from '../data-source';

/**
 * Adds real public events (listings from ticket.1zone.vn, saved in
 * seed-data/1zone-events.json) so the site has a realistic catalogue:
 * titles, dates, venues, descriptions, posters and ticket tiers with their
 * colours and what each tier includes.
 *
 *   npm run seed:1zone                  local database only
 *   npm run seed:1zone -- --production  the database in DATABASE_URL
 *
 * Only adds: an event whose title already exists is left untouched, so it
 * never overwrites events created or edited in the admin. Running it twice
 * adds nothing the second time. The one exception: an event this script
 * added earlier (its description cites 1zone) gets the seat map and the
 * "seat map & benefits" images if it has neither yet and nobody has booked.
 *
 * Posters and images stay on the organiser's CDN (linked, not copied).
 * Seat maps: for the events where 1zone publishes its seat list (row, number,
 * tier) the seats are real and the blocks are laid out from those numbers;
 * those tiers are sold seat by seat. Every other tier is standing admission.
 */

interface Tier {
  name: string;
  price: number;
  color: string | null;
  description: string | null;
  soldOut: boolean;
}

/** A block of seats: one tier, a rectangle of rows × seats. */
interface PlanSection {
  label: string;
  tier: string;
  x: number;
  y: number;
  rows: number;
  seatsPerRow: number;
  startLabel: string;
  /** [row, column, label, 1 = already sold] inside the block */
  seats: [number, number, string, 0 | 1][];
}

interface SeatPlan {
  stage: { x: number; y: number; w: number; h: number };
  sections: PlanSection[];
  /** Other labelled boxes in the hall, e.g. the sound desk (FOH). */
  marks?: { label: string; x: number; y: number; w: number; h: number }[];
}

interface SourceEvent {
  title: string;
  categories: string[];
  bannerUrl: string;
  startTime: string;
  endTime: string | null;
  location: string;
  address: string | null;
  organizer: string | null;
  description: string;
  listPrice: number | null;
  soldOut: boolean;
  tiers: Tier[];
  mapImages?: string[];
  seatPlan?: SeatPlan;
}

interface TierRow {
  id: number;
  type: string;
  color: string | null;
}

type Tx = { query: (sql: string, params?: unknown[]) => Promise<unknown> };

const FIXTURE = join(__dirname, 'seed-data', '1zone-events.json');
const HOUR = 3_600_000;
const SOURCE_NOTE = 'Nguồn thông tin: ticket.1zone.vn';
const FALLBACK_COLORS = [
  '#e8c46a',
  '#8a6bdb',
  '#5470c6',
  '#91cc75',
  '#ee6666',
  '#73c0de',
  '#fc8452',
];
const nameKey = (s: string) => s.trim().toLowerCase();

async function rows<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return await dataSource.query(sql, params);
}

function assertTarget(production: boolean) {
  if (production) {
    if (!process.env.DATABASE_URL) {
      throw new Error('--production needs DATABASE_URL to be set.');
    }
    return;
  }
  const host = process.env.DB_HOST ?? '';
  if (
    process.env.DATABASE_URL ||
    !['localhost', '127.0.0.1', '::1'].includes(host)
  ) {
    throw new Error(
      'Without --production this only runs on a local database (DB_HOST=localhost, no DATABASE_URL).',
    );
  }
}

/** The site's fixed category vocabulary (see CATEGORY_EN in the frontend). */
export function categoryFor(e: Pick<SourceEvent, 'title' | 'categories'>) {
  const t = e.title.toLowerCase();
  if (/hội thảo|workshop|talk/.test(t) || e.categories.includes('workshop')) {
    return 'Hội thảo';
  }
  if (/hội chợ|triển lãm|expo|street/.test(t)) return 'Triển lãm';
  if (/coffee|taste|ẩm thực|food/.test(t)) return 'Ẩm thực';
  if (/\brun\b|marathon|giải đấu/.test(t)) return 'Thể thao';
  if (/dance|vũ đạo|miss |hoa hậu/.test(t)) return 'Sân khấu';
  return 'Âm nhạc';
}

/** Organiser first, the source's text, and where it came from. */
export function descriptionFor(e: SourceEvent) {
  const parts: string[] = [];
  if (e.organizer) parts.push(`Đơn vị tổ chức: ${e.organizer}`);
  parts.push(
    e.description.trim() ||
      `${e.title.trim()} diễn ra tại ${e.address || e.location}.`,
  );
  parts.push(SOURCE_NOTE);
  return parts.join('\n\n');
}

/**
 * Seats per tier: dearer tiers are smaller, as at a real show. Deterministic
 * so a re-seed of a fresh database gives the same numbers.
 */
export function quantityFor(index: number, tiers: number) {
  const fromTop = tiers - 1 - index; // tiers arrive dearest first
  return Math.max(30, 60 + fromTop * 70);
}

/** Seats per tier name in the seat plan; tiers it does not mention are absent. */
export function seatCounts(plan: SeatPlan | undefined) {
  const counts = new Map<string, number>();
  for (const sec of plan?.sections ?? []) {
    const key = nameKey(sec.tier);
    counts.set(key, (counts.get(key) ?? 0) + sec.seats.length);
  }
  return counts;
}

/**
 * Saves the seat map and its seats. Blocks whose tier the event lacks are
 * left out. Seats are inserted block by block, because the seat map hands a
 * tier's seats out to its blocks in id order (see VenueSeatMap).
 */
async function saveSeatPlan(
  tx: Tx,
  eventId: number,
  plan: SeatPlan,
  tickets: TierRow[],
) {
  const sections: Record<string, unknown>[] = [];
  for (const [i, sec] of plan.sections.entries()) {
    const ticket = tickets.find((t) => nameKey(t.type) === nameKey(sec.tier));
    if (!ticket) continue;
    sections.push({
      id: `oz${i + 1}`,
      type: 'rect',
      label: sec.label,
      ticketId: ticket.id,
      x: sec.x,
      y: sec.y,
      rows: sec.rows,
      seatsPerRow: sec.seatsPerRow,
      // Real halls have gaps (aisles, short rows): with seatCount set, each
      // seat is drawn at its own row/col instead of filling the grid in order.
      seatCount: sec.seats.length,
      rotation: 0,
      curve: 0,
      startLabel: sec.startLabel,
      color:
        ticket.color ??
        FALLBACK_COLORS[tickets.indexOf(ticket) % FALLBACK_COLORS.length],
    });
    const values: string[] = [];
    const params: unknown[] = [];
    for (const [r, c, label, sold] of sec.seats) {
      const n = params.length;
      values.push(`($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5})`);
      params.push(r, c, label, sold ? 'BOOKED' : 'AVAILABLE', ticket.id);
    }
    await tx.query(
      `INSERT INTO seat (row, col, label, status, "ticketId") VALUES ${values.join(', ')}`,
      params,
    );
  }
  await tx.query(`UPDATE event SET "seatLayout" = $1 WHERE id = $2`, [
    JSON.stringify({ stage: plan.stage, sections, marks: plan.marks }),
    eventId,
  ]);
}

/**
 * An event added by an earlier run, before seat maps and images were in the
 * fixture: give it both, unless it already has them or someone has booked.
 */
async function upgrade(e: SourceEvent, eventId: number) {
  const [row] = await rows<{
    seatLayout: unknown;
    mapImages: unknown;
    description: string | null;
    booked: number;
  }>(
    `SELECT e."seatLayout", e."mapImages", e.description,
            (SELECT COUNT(*)::int FROM reservation r
               JOIN ticket t ON t.id = r."ticketId"
              WHERE t."eventId" = e.id) AS booked
       FROM event e WHERE e.id = $1`,
    [eventId],
  );
  if (!row?.description?.includes(SOURCE_NOTE) || row.booked > 0) return false;
  const addImages = !row.mapImages && !!e.mapImages?.length;
  const addPlan = !row.seatLayout && !!e.seatPlan;
  if (!addImages && !addPlan) return false;

  await dataSource.transaction(async (tx) => {
    if (addImages) {
      await tx.query(`UPDATE event SET "mapImages" = $1 WHERE id = $2`, [
        JSON.stringify(e.mapImages),
        eventId,
      ]);
    }
    if (addPlan && e.seatPlan) {
      const tickets: TierRow[] = await tx.query(
        `SELECT id, type, color FROM ticket WHERE "eventId" = $1 ORDER BY id`,
        [eventId],
      );
      const counts = seatCounts(e.seatPlan);
      for (const t of tickets) {
        const n = counts.get(nameKey(t.type));
        if (n === undefined) continue;
        await tx.query(
          `UPDATE ticket SET seating = 'SEATED', quantity = $1 WHERE id = $2`,
          [n, t.id],
        );
      }
      await saveSeatPlan(tx, eventId, e.seatPlan, tickets);
    }
  });
  return true;
}

async function main() {
  const production = process.argv.includes('--production');
  assertTarget(production);
  const { events } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
    events: SourceEvent[];
  };

  await dataSource.initialize();
  let added = 0;
  let upgraded = 0;
  let skipped = 0;
  try {
    const existing = new Map(
      (
        await rows<{ id: number; title: string }>(`SELECT id, title FROM event`)
      ).map((r) => [nameKey(r.title), r.id]),
    );

    for (const e of events) {
      const title = e.title.trim();
      const existingId = existing.get(nameKey(title));
      if (existingId !== undefined) {
        if (await upgrade(e, existingId)) upgraded++;
        else skipped++;
        continue;
      }
      const start = new Date(e.startTime);
      const end = e.endTime
        ? new Date(e.endTime)
        : new Date(start.getTime() + 3 * HOUR);

      // Dearest first, so quantityFor gives the cheap tiers the most room.
      const tiers = [...e.tiers]
        .filter((t) => t.name)
        .sort((a, b) => b.price - a.price);
      if (tiers.length === 0 && e.listPrice) {
        tiers.push({
          name: 'Vé phổ thông',
          price: e.listPrice,
          color: null,
          description: null,
          soldOut: e.soldOut,
        });
      }
      const seated = seatCounts(e.seatPlan);

      let newId = 0;
      await dataSource.transaction(async (tx) => {
        const inserted: { id: number }[] = await tx.query(
          `INSERT INTO event (title, description, location, category, "bannerUrl", "startTime", "endTime", status, featured, "mapImages")
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'ON_SALE', false, $8) RETURNING id`,
          [
            title.slice(0, 255),
            descriptionFor(e),
            (e.location || e.address || 'Việt Nam').slice(0, 255),
            categoryFor(e),
            encodeURI(e.bannerUrl),
            start,
            end,
            e.mapImages?.length ? JSON.stringify(e.mapImages) : null,
          ],
        );
        newId = inserted[0].id;
        const tickets: TierRow[] = [];
        for (const [i, t] of tiers.entries()) {
          const seats = seated.get(nameKey(t.name));
          const quantity =
            seats ??
            (t.soldOut || e.soldOut ? 0 : quantityFor(i, tiers.length));
          const saved: { id: number }[] = await tx.query(
            `INSERT INTO ticket (type, price, quantity, seating, description, color, "eventId")
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [
              t.name.slice(0, 100),
              Math.round(t.price),
              quantity,
              seats === undefined ? 'GENERAL' : 'SEATED',
              t.description,
              t.color,
              newId,
            ],
          );
          tickets.push({ id: saved[0].id, type: t.name, color: t.color });
        }
        if (e.seatPlan) await saveSeatPlan(tx, newId, e.seatPlan, tickets);
      });
      existing.set(nameKey(title), newId);
      added++;
    }

    console.log(
      `${production ? 'PRODUCTION' : 'Local'}: added ${added} events, ` +
        `gave ${upgraded} earlier ones their seat map/images, ` +
        `skipped ${skipped} that already exist.`,
    );
  } finally {
    await dataSource.destroy();
  }
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
