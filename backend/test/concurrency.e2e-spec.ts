import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';

// Many buyers at the same moment, against the real app, Postgres and Redis.
// Proves the two promises of the booking flow:
//  - a seat is never held or sold to two people (no double booking);
//  - a tier never sells more tickets than it has (no overselling).
// All requests of a scenario are fired together with Promise.all, so they
// race inside Postgres; the row locks in ReservationsService decide.

function assertTestDatabase() {
  const url = process.env.DATABASE_URL;
  const name = url ? new URL(url).pathname.slice(1) : process.env.DB_NAME;
  if (!name || !/test/i.test(name)) {
    throw new Error(
      `Refusing to run e2e tests against database "${name}". ` +
        'Point DB_NAME (or DATABASE_URL) at a database whose name contains "test".',
    );
  }
}

type Res = { status: number; body: { reservationIds?: number[] } };

describe('Booking under concurrency (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let eventId: number;
  const api = () => request(app.getHttpServer());

  /** n guests firing the same kind of request at once. */
  const race = (n: number, send: (i: number) => Promise<Res>) =>
    Promise.all(Array.from({ length: n }, (_, i) => send(i)));

  const holdSeats = (ticketId: number, seatIds: number[], i: number) =>
    api()
      .post(`/reservations/${ticketId}/bulk`)
      .send({ seatIds, guestEmail: `race-${i}@example.com` }) as Promise<Res>;

  const holdStanding = (ticketId: number, quantity: number, i: number) =>
    api()
      .post(`/reservations/${ticketId}/general`)
      .send({ quantity, guestEmail: `race-${i}@example.com` }) as Promise<Res>;

  const addTier = async (
    type: string,
    quantity: number,
    seating: 'SEATED' | 'GENERAL',
  ) => {
    const [t] = await db.query(
      `INSERT INTO ticket (type, price, quantity, seating, "eventId")
       VALUES ($1, 100000, $2, $3, $4) RETURNING id`,
      [type, quantity, seating, eventId],
    );
    return t.id as number;
  };

  const addSeats = async (ticketId: number, n: number) => {
    const values = Array.from(
      { length: n },
      (_, i) => `(1, ${i + 1}, 'A${i + 1}', ${ticketId})`,
    ).join(',');
    const rows = await db.query(
      `INSERT INTO seat ("row", col, label, "ticketId") VALUES ${values} RETURNING id`,
    );
    return rows.map((r: { id: number }) => r.id) as number[];
  };

  const holdsOn = async (ticketId: number) =>
    Number(
      (
        await db.query(
          `SELECT count(*) FROM reservation WHERE "ticketId" = $1 AND status = 'HOLD'`,
          [ticketId],
        )
      )[0].count,
    );

  const quantityOf = async (ticketId: number) =>
    Number(
      (
        await db.query(`SELECT quantity FROM ticket WHERE id = $1`, [ticketId])
      )[0].quantity,
    );

  beforeAll(async () => {
    assertTestDatabase();
    const { AppModule } =
      require('../src/app.module') as typeof import('../src/app.module');
    const { configureApp } =
      require('../src/app.setup') as typeof import('../src/app.setup');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DataSource);

    const [event] = await db.query(
      `INSERT INTO event (title, description, location, "bannerUrl", "startTime", "endTime", status)
       VALUES ('Race Show', 'desc', 'Hà Nội', 'https://example.com/b.jpg',
               now() + interval '7 days', now() + interval '8 days', 'ON_SALE')
       RETURNING id`,
    );
    eventId = event.id;
  });

  afterAll(async () => {
    if (db && eventId) {
      await db.query(
        `DELETE FROM reservation WHERE "ticketId" IN (SELECT id FROM ticket WHERE "eventId" = $1)`,
        [eventId],
      );
      await db.query(
        `DELETE FROM seat WHERE "ticketId" IN (SELECT id FROM ticket WHERE "eventId" = $1)`,
        [eventId],
      );
      await db.query(`DELETE FROM ticket WHERE "eventId" = $1`, [eventId]);
      await db.query(`DELETE FROM event WHERE id = $1`, [eventId]);
    }
    await app?.close();
  });

  it('20 buyers click the same seat at once: exactly one gets it', async () => {
    const ticketId = await addTier('Race seat', 5, 'SEATED');
    const [seat] = await addSeats(ticketId, 5);

    const results = await race(20, (i) => holdSeats(ticketId, [seat], i));

    const won = results.filter((r) => r.status === 201);
    const lost = results.filter((r) => r.status === 400);
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(19);

    const held = await db.query(
      `SELECT count(*) FROM reservation WHERE "seatId" = $1 AND status = 'HOLD'`,
      [seat],
    );
    expect(Number(held[0].count)).toBe(1);
    const [{ status }] = await db.query(
      `SELECT status FROM seat WHERE id = $1`,
      [seat],
    );
    expect(status).toBe('HELD');
    // One seat gone from the tier, not twenty.
    expect(await quantityOf(ticketId)).toBe(4);
  });

  it('overlapping seat groups, picked in any order: no seat held twice', async () => {
    const ticketId = await addTier('Race pairs', 6, 'SEATED');
    const s = await addSeats(ticketId, 6);
    // Neighbouring pairs share a seat, and half are sent in reverse order,
    // the case that deadlocks when locks are taken in request order.
    const groups = [
      [s[0], s[1]],
      [s[2], s[1]],
      [s[2], s[3]],
      [s[4], s[3]],
      [s[4], s[5]],
      [s[1], s[0]],
      [s[3], s[2]],
      [s[5], s[4]],
    ];

    const results = await race(24, (i) =>
      holdSeats(ticketId, groups[i % groups.length], i),
    );

    // Every request gets a clean answer: held, or "seat taken". No 500s.
    expect(results.filter((r) => r.status !== 201 && r.status !== 400)).toEqual(
      [],
    );

    const rows: { seatId: number; n: string }[] = await db.query(
      `SELECT "seatId", count(*) AS n FROM reservation
        WHERE "ticketId" = $1 AND status = 'HOLD' GROUP BY "seatId"`,
      [ticketId],
    );
    expect(rows.every((r) => Number(r.n) === 1)).toBe(true);

    const won = results.filter((r) => r.status === 201).length;
    expect(won).toBeGreaterThanOrEqual(1);
    expect(won).toBeLessThanOrEqual(3); // 6 seats, 2 per buyer
    expect(rows).toHaveLength(won * 2);
    expect(await quantityOf(ticketId)).toBe(6 - won * 2);
  });

  it('30 buyers for the last 10 standing tickets: exactly 10 sold', async () => {
    const ticketId = await addTier('Race GA', 10, 'GENERAL');

    const results = await race(30, (i) => holdStanding(ticketId, 1, i));

    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    expect(results.filter((r) => r.status === 400)).toHaveLength(20);
    expect(await holdsOn(ticketId)).toBe(10);
    expect(await quantityOf(ticketId)).toBe(0);
  });

  it('mixed quantities never push stock below zero', async () => {
    const ticketId = await addTier('Race GA mixed', 10, 'GENERAL');
    const sizes = [3, 2, 4, 1, 3, 2, 4, 1, 3, 2, 4, 1];

    const results = await race(sizes.length, (i) =>
      holdStanding(ticketId, sizes[i], i),
    );

    const sold = results.reduce(
      (sum, r, i) => (r.status === 201 ? sum + sizes[i] : sum),
      0,
    );
    expect(sold).toBeLessThanOrEqual(10);
    expect(await holdsOn(ticketId)).toBe(sold);
    expect(await quantityOf(ticketId)).toBe(10 - sold);
    expect(await quantityOf(ticketId)).toBeGreaterThanOrEqual(0);
  });
  it('buyers cancelling while others buy: stock stays exact', async () => {
    const ticketId = await addTier('Race cancel', 20, 'GENERAL');
    // 10 buyers hold one ticket each.
    const first = await race(10, (i) => holdStanding(ticketId, 1, i));
    const holds = first.map((r) => ({
      id: r.body.reservationIds![0],
      token: (r.body as { guestToken?: string }).guestToken,
    }));

    // All 10 cancel while 10 new buyers grab tickets.
    await Promise.all([
      ...holds.map((h) =>
        api()
          .post(`/reservations/${h.id}/cancel`)
          .send({ guestToken: h.token }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        holdStanding(ticketId, 1, 100 + i),
      ),
    ]);

    // Whatever the interleaving: left = 20 - live holds.
    const live = await holdsOn(ticketId);
    expect(live).toBe(10);
    expect(await quantityOf(ticketId)).toBe(20 - live);
  });

  it('a hold whose expiry job was lost is released by the sweeper', async () => {
    const { ReservationExpirationProcessor } =
      require('../src/reservations/processors/reservation-expiration.processor') as typeof import('../src/reservations/processors/reservation-expiration.processor');
    const ticketId = await addTier('Lost job', 3, 'SEATED');
    const [seat] = await addSeats(ticketId, 3);
    const hold = await holdSeats(ticketId, [seat], 0);
    const id = hold.body.reservationIds![0];
    expect(await quantityOf(ticketId)).toBe(2);

    // As if Redis lost the job and the hold ran out a while ago.
    await db.query(
      `UPDATE reservation SET "expiresAt" = now() - interval '5 minutes' WHERE id = $1`,
      [id],
    );
    await app.get(ReservationExpirationProcessor).sweep();

    const [r] = await db.query(`SELECT status FROM reservation WHERE id = $1`, [
      id,
    ]);
    expect(r.status).toBe('EXPIRED');
    const [s] = await db.query(`SELECT status FROM seat WHERE id = $1`, [seat]);
    expect(s.status).toBe('AVAILABLE');
    expect(await quantityOf(ticketId)).toBe(3);
  });
  describe('admin editing tiers that already sold', () => {
    let admin: { Authorization: string };

    beforeAll(async () => {
      const { JwtService } =
        require('@nestjs/jwt') as typeof import('@nestjs/jwt');
      const mail = `race-admin-${Date.now()}@example.com`;
      const [u] = await db.query(
        `INSERT INTO "user" (email, role) VALUES ($1, 'ADMIN') RETURNING id`,
        [mail],
      );
      admin = {
        Authorization: `Bearer ${app.get(JwtService).sign({ sub: u.id, email: mail })}`,
      };
    });

    it('the quantity is the tier total: held tickets are counted, not lost', async () => {
      const ticketId = await addTier('Admin GA', 10, 'GENERAL');
      await race(3, (i) => holdStanding(ticketId, 1, i)); // 7 left

      const ev = await api()
        .get(`/admin/events/${eventId}`)
        .set(admin)
        .expect(200);
      const tier = ev.body.tickets.find(
        (t: { id: number }) => t.id === ticketId,
      );
      expect(tier).toMatchObject({ quantity: 7, taken: 3 });

      // Raise the total to 12: 12 - 3 held = 9 left.
      await api()
        .put(`/admin/tickets/${ticketId}`)
        .set(admin)
        .send({ quantity: 12 })
        .expect(200);
      expect(await quantityOf(ticketId)).toBe(9);

      // Below what is held: refused, nothing changes.
      await api()
        .put(`/admin/tickets/${ticketId}`)
        .set(admin)
        .send({ quantity: 2 })
        .expect(400);
      expect(await quantityOf(ticketId)).toBe(9);
    });

    it('editing a seated tier with sales keeps its seats and counts right', async () => {
      const ticketId = await addTier('Admin seats', 6, 'SEATED');
      const seats = await addSeats(ticketId, 6);
      await holdSeats(ticketId, [seats[0], seats[1]], 0); // 4 left

      // A seated tier's size is its seats: re-pricing keeps them all, and
      // a typed quantity is refused rather than drifting from the seats.
      await api()
        .put(`/admin/tickets/${ticketId}`)
        .set(admin)
        .send({ price: 120000 })
        .expect(200);
      await api()
        .put(`/admin/tickets/${ticketId}`)
        .set(admin)
        .send({ quantity: 6 })
        .expect(400);
      const [{ n }] = await db.query(
        `SELECT count(*) AS n FROM seat WHERE "ticketId" = $1`,
        [ticketId],
      );
      expect(Number(n)).toBe(6);
      expect(await quantityOf(ticketId)).toBe(4);
    });

    it('lists payments to refund and marks them refunded once', async () => {
      const ticketId = await addTier('Refund tier', 5, 'GENERAL');
      const [r] = await db.query(
        `INSERT INTO reservation ("ticketId", "guestEmail", status, "expiresAt")
         VALUES ($1, 'late@example.com', 'EXPIRED', now()) RETURNING id`,
        [ticketId],
      );
      const orderId = `VTX${Date.now()}LATE`;
      const [p] = await db.query(
        `INSERT INTO payment ("orderId", provider, amount, status, "reservationIds", "responseCode")
         VALUES ($1, 'VIETQR', 100000, 'REFUND_REQUIRED', $2, 'CONFIRMED:0/1') RETURNING id`,
        [orderId, String(r.id)],
      );

      const list = await api().get('/admin/refunds').set(admin).expect(200);
      const row = list.body.find((x: { id: number }) => x.id === p.id);
      expect(row).toMatchObject({
        orderId,
        amount: 100000,
        email: 'late@example.com',
        booked: 0,
        tickets: [expect.objectContaining({ status: 'EXPIRED' })],
      });

      await api().post(`/admin/refunds/${p.id}/done`).set(admin).expect(201);
      await api().post(`/admin/refunds/${p.id}/done`).set(admin).expect(400);
      const done = await api()
        .get('/admin/refunds?status=REFUNDED')
        .set(admin)
        .expect(200);
      expect(done.body.map((x: { id: number }) => x.id)).toContain(p.id);
      await api().get('/admin/refunds').expect(401);
      await db.query(`DELETE FROM payment WHERE id = $1`, [p.id]);
    });

    it('refuses to delete a tier or event with tickets held or sold', async () => {
      const ticketId = await addTier('Admin delete', 5, 'GENERAL');
      await holdStanding(ticketId, 1, 0);

      const res = await api()
        .delete(`/admin/tickets/${ticketId}`)
        .set(admin)
        .expect(400);
      expect(JSON.stringify(res.body.message)).toContain('bản nháp');
      await api().delete(`/admin/events/${eventId}`).set(admin).expect(400);
      expect(await holdsOn(ticketId)).toBe(1);
    });
  });
});
