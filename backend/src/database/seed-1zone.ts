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
 * adds nothing the second time.
 *
 * Posters stay on the organiser's CDN (linked, not copied). Every tier is
 * sold as standing admission, since the source has no seat maps we can use.
 */

interface Tier {
  name: string;
  price: number;
  color: string | null;
  description: string | null;
  soldOut: boolean;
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
}

const FIXTURE = join(__dirname, 'seed-data', '1zone-events.json');
const HOUR = 3_600_000;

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
  parts.push('Nguồn thông tin: ticket.1zone.vn');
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

async function main() {
  const production = process.argv.includes('--production');
  assertTarget(production);
  const { events } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
    events: SourceEvent[];
  };

  await dataSource.initialize();
  let added = 0;
  let skipped = 0;
  try {
    const existing = new Set(
      (await rows<{ title: string }>(`SELECT title FROM event`)).map((r) =>
        r.title.trim().toLowerCase(),
      ),
    );

    for (const e of events) {
      const title = e.title.trim();
      if (existing.has(title.toLowerCase())) {
        skipped++;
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

      await dataSource.transaction(async (tx) => {
        const inserted: { id: number }[] = await tx.query(
          `INSERT INTO event (title, description, location, category, "bannerUrl", "startTime", "endTime", status, featured)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'ON_SALE', false) RETURNING id`,
          [
            title.slice(0, 255),
            descriptionFor(e),
            (e.location || e.address || 'Việt Nam').slice(0, 255),
            categoryFor(e),
            encodeURI(e.bannerUrl),
            start,
            end,
          ],
        );
        const row = inserted[0];
        for (const [i, t] of tiers.entries()) {
          await tx.query(
            `INSERT INTO ticket (type, price, quantity, seating, description, color, "eventId")
             VALUES ($1, $2, $3, 'GENERAL', $4, $5, $6)`,
            [
              t.name.slice(0, 100),
              Math.round(t.price),
              t.soldOut || e.soldOut ? 0 : quantityFor(i, tiers.length),
              t.description,
              t.color,
              row.id,
            ],
          );
        }
      });
      existing.add(title.toLowerCase());
      added++;
    }

    console.log(
      `${production ? 'PRODUCTION' : 'Local'}: added ${added} events, skipped ${skipped} that already exist.`,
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
