import * as bcrypt from 'bcrypt';
import dataSource from '../data-source';

/**
 * Test accounts and events for trying the site by hand (the manual test
 * checklist uses exactly these). Safe to run again: it resets the same rows
 * to the same state, including deleting the test accounts' reviews so the
 * review / moderation cases can be repeated.
 *
 *   npm run seed:test
 *   npm run seed:test -- you@example.com   (also give existing accounts a
 *                                           ticket to the ended event)
 *
 * Refuses to touch anything but a local database.
 */

export const TEST_PASSWORD = 'Test@1234';

const USERS = [
  { email: 'tester.admin@vietix.test', name: 'Admin Test', role: 'ADMIN' },
  { email: 'tester.user@vietix.test', name: 'Người dùng Test', role: 'USER' },
  {
    email: 'tester.user2@vietix.test',
    name: 'Người dùng Test 2',
    role: 'USER',
  },
] as const;

const PAST_EVENT = '[TEST] Đêm nhạc đã diễn ra';
const GA_EVENT = '[TEST] Workshop vé đứng';

/** Raw query with a typed result (dataSource.query returns any). */
async function rows<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return await dataSource.query(sql, params);
}

function assertLocal() {
  const host = process.env.DB_HOST ?? '';
  if (
    process.env.DATABASE_URL ||
    process.env.NODE_ENV === 'production' ||
    !['localhost', '127.0.0.1', '::1'].includes(host)
  ) {
    throw new Error(
      'seed:test only runs against a local database (DB_HOST=localhost, no DATABASE_URL).',
    );
  }
}

async function upsertEvent(
  title: string,
  startOffsetHours: number,
  durationHours: number,
  banner: string,
): Promise<number> {
  const start = new Date(Date.now() + startOffsetHours * 3_600_000);
  const end = new Date(start.getTime() + durationHours * 3_600_000);
  const [existing] = await rows<{ id: number }>(
    `SELECT id FROM event WHERE title = $1`,
    [title],
  );
  if (existing) {
    await dataSource.query(
      `UPDATE event SET "startTime" = $2, "endTime" = $3, status = 'ON_SALE', "saleOpenAt" = NULL WHERE id = $1`,
      [existing.id, start, end],
    );
    return existing.id;
  }
  const [row] = await rows<{ id: number }>(
    `INSERT INTO event (title, description, location, category, "bannerUrl", "startTime", "endTime", status, featured)
     VALUES ($1, $2, 'Hà Nội', 'Âm nhạc', $3, $4, $5, 'ON_SALE', false) RETURNING id`,
    [
      title,
      'Sự kiện tạo sẵn để kiểm thử thủ công. Có thể xoá bất cứ lúc nào.',
      banner,
      start,
      end,
    ],
  );
  return row.id;
}

async function upsertGaTicket(
  eventId: number,
  quantity: number,
): Promise<number> {
  const [existing] = await rows<{ id: number }>(
    `SELECT id FROM ticket WHERE "eventId" = $1 AND type = 'Vé đứng'`,
    [eventId],
  );
  if (existing) {
    await dataSource.query(`UPDATE ticket SET quantity = $2 WHERE id = $1`, [
      existing.id,
      quantity,
    ]);
    return existing.id;
  }
  const [row] = await rows<{ id: number }>(
    `INSERT INTO ticket (type, price, quantity, seating, "eventId") VALUES ('Vé đứng', 150000, $2, 'GENERAL', $1) RETURNING id`,
    [eventId, quantity],
  );
  return row.id;
}

async function main() {
  assertLocal();
  await dataSource.initialize();
  try {
    const hash = await bcrypt.hash(TEST_PASSWORD, 10);
    const ids: Record<string, number> = {};
    for (const u of USERS) {
      const [row] = await rows<{ id: number }>(
        `INSERT INTO "user" (email, password, name, role) VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO UPDATE SET password = EXCLUDED.password, name = EXCLUDED.name, role = EXCLUDED.role
         RETURNING id`,
        [u.email, hash, u.name, u.role],
      );
      ids[u.email] = row.id;
    }

    // Borrow a real poster so the test events do not look broken.
    const [poster] = await rows<{ bannerUrl: string }>(
      `SELECT "bannerUrl" FROM event WHERE "bannerUrl" <> '' AND title NOT LIKE '[TEST]%' ORDER BY id LIMIT 1`,
    );
    const banner = poster?.bannerUrl ?? '';

    // Ended yesterday: every test account holds a paid ticket, so any of
    // them can review it.
    const pastId = await upsertEvent(PAST_EVENT, -27, 3, banner);
    const pastTicket = await upsertGaTicket(pastId, 0);
    const reviewers = USERS.map((u) => ids[u.email]);
    const extra = process.argv.slice(2).map((e) => e.trim().toLowerCase());
    for (const email of extra) {
      const [found] = await rows<{ id: number }>(
        `SELECT id FROM "user" WHERE lower(email) = $1`,
        [email],
      );
      if (found) reviewers.push(found.id);
      else console.warn(`  No account with email ${email}; skipped.`);
    }
    await dataSource.query(`DELETE FROM review WHERE "eventId" = $1`, [pastId]);
    await dataSource.query(`DELETE FROM reservation WHERE "ticketId" = $1`, [
      pastTicket,
    ]);
    for (const uid of reviewers) {
      await dataSource.query(
        `INSERT INTO reservation ("userId", "ticketId", status, "expiresAt") VALUES ($1, $2, 'CONFIRMED', now())`,
        [uid, pastTicket],
      );
    }

    // In ten days, standing tickets only: for the quantity-based booking flow.
    const gaId = await upsertEvent(GA_EVENT, 24 * 10, 3, banner);
    const gaTicket = await upsertGaTicket(gaId, 50);
    await dataSource.query(
      `DELETE FROM reservation WHERE "ticketId" = $1 AND status = 'HOLD'`,
      [gaTicket],
    );

    console.log('Test data ready.\n');
    console.log(`  Password for all test accounts: ${TEST_PASSWORD}`);
    for (const u of USERS) console.log(`  ${u.role.padEnd(5)} ${u.email}`);
    if (extra.length) console.log(`  Also given a ticket: ${extra.join(', ')}`);
    console.log(`\n  Ended event (for reviews):   /events/${pastId}`);
    console.log(`  Standing-ticket event:       /events/${gaId}`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exitCode = 1;
});
