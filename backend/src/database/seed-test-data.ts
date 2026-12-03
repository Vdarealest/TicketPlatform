import * as bcrypt from 'bcrypt';
import dataSource from '../data-source';
import { hashRefundToken, newRefundToken } from '../payments/refunds';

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

/** Order ids of the refund test payments; all removed and remade on each run. */
const REFUND_PREFIX = 'VTXTEST';
const REFUND_TIER = 'Vé test hoàn tiền';
const REFUND_PRICE = 150000;
const REFUND_STOCK = 20;

/**
 * Payments for the admin "Refunds due" tab (Admin > Orders), one per case
 * settlePaid can produce, plus one already refunded:
 *  1. VietQR paid after the hold ran out, waiting for the buyer's account:
 *     its one-time link is returned, to try the buyer's page;
 *  2. two tickets, only one still held when the money came: refund one;
 *  3. paid twice (a guest switched method and paid both): the first payment
 *     booked the ticket, the second must go back in full;
 *  4. VietQR with the account already given: the admin sees the QR;
 *  5. already refunded: shows under "Refunded".
 * They sit on their own tier of the standing-ticket event, whose stock is
 * set to match the tickets they confirm.
 */
async function seedRefunds(eventId: number, users: number[]): Promise<string> {
  await dataSource.query(`DELETE FROM payment WHERE "orderId" LIKE $1`, [
    `${REFUND_PREFIX}%`,
  ]);
  let [tier] = await rows<{ id: number }>(
    `SELECT id FROM ticket WHERE "eventId" = $1 AND type = $2`,
    [eventId, REFUND_TIER],
  );
  if (tier) {
    await dataSource.query(`DELETE FROM reservation WHERE "ticketId" = $1`, [
      tier.id,
    ]);
  } else {
    [tier] = await rows<{ id: number }>(
      `INSERT INTO ticket (type, price, quantity, seating, "eventId", description)
       VALUES ($1, $2, $3, 'GENERAL', $4, 'Hạng vé dùng cho dữ liệu kiểm thử hoàn tiền.') RETURNING id`,
      [REFUND_TIER, REFUND_PRICE, REFUND_STOCK, eventId],
    );
  }

  const hold = async (
    status: 'CONFIRMED' | 'EXPIRED',
    owner: { userId?: number; guestEmail?: string },
    minutesAgo: number,
  ) => {
    const code =
      status === 'CONFIRMED'
        ? `VTX-TEST-${Math.random().toString(16).slice(2, 10).toUpperCase()}`
        : null;
    const [r] = await rows<{ id: number }>(
      `INSERT INTO reservation ("userId", "guestEmail", "guestToken", "ticketId", status, "confirmationCode", "expiresAt", "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(mins => $7 - 15), now() - make_interval(mins => $7))
       RETURNING id`,
      [
        owner.userId ?? null,
        owner.guestEmail ?? null,
        owner.guestEmail ? `test-${Date.now()}-${minutesAgo}` : null,
        tier.id,
        status,
        code,
        minutesAgo,
      ],
    );
    return r.id;
  };

  const pay = async (
    suffix: string,
    provider: string,
    reservationIds: number[],
    status: string,
    responseCode: string,
    userId: number | null,
    minutesAgo: number,
    refund: {
      tokenHash?: string;
      bin?: string;
      accountNo?: string;
      accountName?: string;
    } = {},
  ) => {
    // Flagged payments were emailed 20 minutes after paying; a given
    // account came 20 minutes after that.
    await dataSource.query(
      `INSERT INTO payment ("orderId", provider, amount, status, "reservationIds", "responseCode", "vnpTransactionNo", "userId", "createdAt", "updatedAt",
                            "refundNotifiedAt", "refundTokenHash", "refundBankBin", "refundAccountNo", "refundAccountName", "refundInfoAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() - make_interval(mins => $9), now() - make_interval(mins => $9 - 20),
               CASE WHEN $4::varchar = 'SUCCESS' THEN NULL ELSE now() - make_interval(mins => $9 - 20) END,
               $10, $11, $12, $13,
               CASE WHEN $11::varchar IS NULL THEN NULL ELSE now() - make_interval(mins => $9 - 40) END)`,
      [
        `${REFUND_PREFIX}${suffix}`,
        provider,
        REFUND_PRICE * reservationIds.length,
        status,
        reservationIds.join(','),
        responseCode,
        `${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
        userId,
        minutesAgo,
        refund.tokenHash ?? null,
        refund.bin ?? null,
        refund.accountNo ?? null,
        refund.accountName ?? null,
      ],
    );
  };

  const [user1, user2] = users;
  const guest = 'khach.tra.hai.lan@example.com';

  // 1. VietQR paid too late; the buyer has not given an account yet.
  const token = newRefundToken();
  const late = await hold('EXPIRED', { userId: user1 }, 180);
  await pay(
    'LATE0001',
    'VIETQR',
    [late],
    'REFUND_REQUIRED',
    'CONFIRMED:0/1',
    user1,
    150,
    { tokenHash: hashRefundToken(token) },
  );

  // 2. One of two tickets lost.
  const kept = await hold('CONFIRMED', { userId: user2 }, 120);
  const lost = await hold('EXPIRED', { userId: user2 }, 120);
  await pay(
    'PART0001',
    'VIETQR',
    [kept, lost],
    'REFUND_REQUIRED',
    'CONFIRMED:1/2',
    user2,
    100,
  );

  // 3. Paid twice: the buyer reopened checkout and paid both QR codes.
  const twice = await hold('CONFIRMED', { guestEmail: guest }, 90);
  await pay('TWICE001', 'VIETQR', [twice], 'SUCCESS', '00', null, 80);
  await pay(
    'TWICE002',
    'VIETQR',
    [twice],
    'REFUND_REQUIRED',
    'CONFIRMED:0/1',
    null,
    75,
  );

  // 4. VietQR, account given: the admin scans the QR to send it back.
  const given = await hold(
    'EXPIRED',
    { guestEmail: 'khach.vietqr@example.com' },
    70,
  );
  await pay(
    'QRACCT01',
    'VIETQR',
    [given],
    'REFUND_REQUIRED',
    'CONFIRMED:0/1',
    null,
    60,
    { bin: '970436', accountNo: '0123456789', accountName: 'NGUYEN VAN A' },
  );

  // 5. Refunded already.
  const done = await hold('EXPIRED', { userId: user1 }, 60 * 24 * 2);
  await pay(
    'DONE0001',
    'VIETQR',
    [done],
    'REFUNDED',
    'CONFIRMED:0/1',
    user1,
    60 * 24 * 2 - 30,
  );

  // Stock: what is left after the tickets these confirm.
  await dataSource.query(`UPDATE ticket SET quantity = $2 WHERE id = $1`, [
    tier.id,
    REFUND_STOCK - 2,
  ]);
  const frontend = process.env.FRONTEND_URL || 'http://localhost:3001';
  return `${frontend}/refund/${token}`;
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

    // Two reviews the word list held back, so Admin > Reviews has
    // something to approve or reject. tester.admin can still write one live.
    const held: [string, number, string, string][] = [
      [
        'tester.user@vietix.test',
        2,
        'Âm thanh hôm đó rè vl, ngồi hàng sau gần như không nghe rõ lời.',
        'wordlist:profanity:vl',
      ],
      [
        'tester.user2@vietix.test',
        1,
        'Xếp hàng soát vé gần một tiếng, tổ chức như đm.',
        'wordlist:profanity:đm',
      ],
    ];
    for (const [email, rating, comment, reason] of held) {
      await dataSource.query(
        `INSERT INTO review ("userId", "eventId", rating, comment, status, "moderationReason")
         VALUES ($1, $2, $3, $4, 'PENDING', $5)`,
        [ids[email], pastId, rating, comment, reason],
      );
    }

    // In ten days, standing tickets only: for the quantity-based booking flow.
    const gaId = await upsertEvent(GA_EVENT, 24 * 10, 3, banner);
    const gaTicket = await upsertGaTicket(gaId, 50);
    await dataSource.query(
      `DELETE FROM reservation WHERE "ticketId" = $1 AND status = 'HOLD'`,
      [gaTicket],
    );
    const refundLink = await seedRefunds(gaId, [
      ids['tester.user@vietix.test'],
      ids['tester.user2@vietix.test'],
    ]);

    console.log('Test data ready.\n');
    console.log(`  Password for all test accounts: ${TEST_PASSWORD}`);
    for (const u of USERS) console.log(`  ${u.role.padEnd(5)} ${u.email}`);
    if (extra.length) console.log(`  Also given a ticket: ${extra.join(', ')}`);
    console.log(`\n  Ended event (for reviews):   /events/${pastId}`);
    console.log(`  Standing-ticket event:       /events/${gaId}`);
    console.log('  Reviews held for moderation: 2 (Admin > Reviews)');
    console.log(
      '  Refunds (Admin > Orders > Refunds due): 4 to refund, 1 refunded',
    );
    console.log(`  Buyer's refund page (VietQR, works once): ${refundLink}`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exitCode = 1;
});
