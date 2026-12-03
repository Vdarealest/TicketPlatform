import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';

// Boots the real app against a real, migrated Postgres + Redis.
//
// These tests write users, events and reservations, so they refuse to run
// against anything that isn't obviously a throwaway test database.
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

describe('Vietix API (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  const api = () => request(app.getHttpServer());

  const email = `e2e-${Date.now()}@example.com`;
  const password = 'secret123';
  let token: string;
  let ticketId: number;
  let seatIds: number[];

  beforeAll(async () => {
    assertTestDatabase();
    // Imported only after the guard: loading AppModule opens the DB pool.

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

    // A sellable event with one seated ticket type and three seats.
    const [event] = await db.query(
      `INSERT INTO event (title, description, location, "bannerUrl", "startTime", "endTime", status)
       VALUES ('E2E Show', 'desc', 'Hà Nội', 'https://example.com/b.jpg', now() + interval '7 days', now() + interval '8 days', 'ON_SALE')
       RETURNING id`,
    );
    const [ticket] = await db.query(
      `INSERT INTO ticket (type, price, quantity, seating, "eventId") VALUES ('VIP', 500000, 3, 'SEATED', $1) RETURNING id`,
      [event.id],
    );
    ticketId = ticket.id;
    const seats = await db.query(
      `INSERT INTO seat ("row", col, label, "ticketId") VALUES (1,1,'A1',$1),(1,2,'A2',$1),(1,3,'A3',$1) RETURNING id`,
      [ticketId],
    );
    seatIds = seats.map((s: { id: number }) => s.id);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /health', async () => {
    const res = await api().get('/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('sends security headers', async () => {
    const res = await api().get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  describe('auth', () => {
    it('registers, logs in and reads /auth/me', async () => {
      // A missing or blank name is covered by register.dto.spec.ts: this
      // endpoint allows only 5 calls a minute.
      await api()
        .post('/auth/register')
        .send({ email, password, name: '  Nguyễn Văn E2E ' })
        .expect(201);
      const [saved] = await db.query(
        `SELECT name FROM "user" WHERE email = $1`,
        [email],
      );
      expect(saved.name).toBe('Nguyễn Văn E2E');
      const login = await api()
        .post('/auth/login')
        .send({ email, password })
        .expect(201);
      token = login.body.access_token;
      expect(token).toBeTruthy();

      const me = await api()
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(me.body).toMatchObject({ email, role: 'USER' });
      expect(me.body).not.toHaveProperty('password');
    });

    it('rejects a duplicate email', async () => {
      await api()
        .post('/auth/register')
        .send({ email, password, name: 'X' })
        .expect(400);
    });

    it('rejects a wrong password with 401', async () => {
      await api()
        .post('/auth/login')
        .send({ email, password: 'wrong-pass' })
        .expect(401);
    });

    it('validates the payload (bad email, short password, unknown fields)', async () => {
      await api()
        .post('/auth/register')
        .send({ email: 'nope', password })
        .expect(400);
      await api()
        .post('/auth/register')
        .send({ email: `x${email}`, password: '123', name: 'X' })
        .expect(400);
      // Mass-assignment guard: a client must not be able to set its own role.
      await api()
        .post('/auth/register')
        .send({ email: `y${email}`, password, name: 'X', role: 'ADMIN' })
        .expect(400);
    });

    it('rejects /auth/me without a token', async () => {
      await api().get('/auth/me').expect(401);
    });

    it('refresh rotates the token pair and logout ends the session (real Redis)', async () => {
      const login = await api()
        .post('/auth/login')
        .send({ email, password })
        .expect(201);
      const first = login.body.refresh_token as string;
      expect(first).toBeTruthy();

      const r1 = await api()
        .post('/auth/refresh')
        .send({ refresh_token: first })
        .expect(201);
      expect(r1.body.access_token).toBeTruthy();
      await api()
        .get('/auth/me')
        .set('Authorization', `Bearer ${r1.body.access_token}`)
        .expect(200);
      // Old token is spent.
      await api()
        .post('/auth/refresh')
        .send({ refresh_token: first })
        .expect(401);

      await api()
        .post('/auth/logout')
        .send({ refresh_token: r1.body.refresh_token })
        .expect(201);
      await api()
        .post('/auth/refresh')
        .send({ refresh_token: r1.body.refresh_token })
        .expect(401);
      // Payload validation: the field is required.
      await api().post('/auth/refresh').send({}).expect(400);
    });

    it('Google sign-in code is single-use, stored in real Redis', async () => {
      const { AuthService } =
        require('../src/auth/auth.service') as typeof import('../src/auth/auth.service');
      const code = await app.get(AuthService).createOAuthCode({
        access_token: 'jwt-from-google',
        refresh_token: 'r',
      });
      const first = await api()
        .post('/auth/oauth/exchange')
        .send({ code })
        .expect(201);
      expect(first.body.access_token).toBe('jwt-from-google');
      await api().post('/auth/oauth/exchange').send({ code }).expect(400);
    });
  });

  describe('admin guard', () => {
    it('blocks anonymous and normal users', async () => {
      await api().get('/admin/dashboard').expect(401);
      await api()
        .get('/admin/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    });

    it('lets an ADMIN in', async () => {
      await db.query(`UPDATE "user" SET role = 'ADMIN' WHERE email = $1`, [
        email,
      ]);
      await api()
        .get('/admin/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await db.query(`UPDATE "user" SET role = 'USER' WHERE email = $1`, [
        email,
      ]);
    });
  });

  describe('catalogue', () => {
    it('lists the on-sale event', async () => {
      const res = await api().get('/events').expect(200);
      expect(res.body.map((e: { title: string }) => e.title)).toContain(
        'E2E Show',
      );
    });

    it('404s an unknown event and 400s a non-numeric id', async () => {
      await api().get('/events/999999').expect(404);
      await api().get('/events/abc').expect(400);
      await api().get('/reviews/event/abc').expect(400);
    });

    it('hides a draft event from the public endpoint', async () => {
      const [draft] = await db.query(
        `INSERT INTO event (title, description, location, "bannerUrl", "startTime", "endTime", status)
         VALUES ('E2E Draft', 'desc', 'Hà Nội', '', now() + interval '7 days', now() + interval '8 days', 'DRAFT')
         RETURNING id`,
      );
      await api().get(`/events/${draft.id}`).expect(404);
    });

    it('reports VietQR as disabled by default', async () => {
      const res = await api().get('/payments/methods').expect(200);
      const manual = process.env.VIETQR_MANUAL_CONFIRM === 'true';
      expect(res.body).toEqual({
        vietqr: manual || !!process.env.SEPAY_API_KEY,
        vietqrManual: manual,
      });
    });
  });

  // Each payload below is built the way the frontend builds it (same keys,
  // same null / "" values). forbidNonWhitelisted turns any key a DTO forgot
  // into a 400, so this is what keeps the DTOs and the UI in step.
  describe('DTOs accept what the frontend sends', () => {
    const auth = () => ({ Authorization: `Bearer ${token}` });
    let eventId: number;

    beforeAll(async () => {
      await db.query(`UPDATE "user" SET role = 'ADMIN' WHERE email = $1`, [
        email,
      ]);
    });
    afterAll(async () => {
      await db.query(`UPDATE "user" SET role = 'USER' WHERE email = $1`, [
        email,
      ]);
    });

    it('admin: create event (admin/events/page.tsx handleSubmit)', async () => {
      const res = await api()
        .post('/admin/events')
        .set(auth())
        .send({
          title: 'DTO Show',
          description: '',
          location: 'HCM',
          category: 'Âm nhạc',
          bannerUrl: '',
          bannerFocusX: 50,
          bannerFocusY: 50,
          startTime: new Date(Date.now() + 86_400_000).toISOString(),
          endTime: new Date(Date.now() + 2 * 86_400_000).toISOString(),
          venueId: null,
          featured: false,
          featuredOrder: 0,
          status: 'ON_SALE',
          saleOpenAt: null,
          tickets: [
            {
              type: 'Standard',
              price: 300000,
              quantity: 20,
              seating: 'SEATED',
            },
            { type: 'GA', price: 200000, quantity: 50, seating: 'GENERAL' },
          ],
        })
        .expect(201);
      eventId = res.body.id;
      expect(res.body.tickets).toHaveLength(2);
    });

    it('admin: toggle featured, edit a tier, add a tier', async () => {
      await api()
        .put(`/admin/events/${eventId}`)
        .set(auth())
        .send({ featured: true })
        .expect(200);
      const ev = await api()
        .get(`/admin/events/${eventId}`)
        .set(auth())
        .expect(200);
      const tier = ev.body.tickets.find(
        (t: { type: string }) => t.type === 'Standard',
      );
      await api()
        .put(`/admin/tickets/${tier.id}`)
        .set(auth())
        .send({ price: 350000 })
        .expect(200);
      // A seated tier sells its seats: its size is not typed in.
      await api()
        .put(`/admin/tickets/${tier.id}`)
        .set(auth())
        .send({ quantity: 25 })
        .expect(400);
      await api()
        .post(`/admin/events/${eventId}/tickets`)
        .set(auth())
        .send({ type: 'VIP', price: 900000, quantity: 10, seating: 'SEATED' })
        .expect(201);
    });

    it('admin: no sale while a seated tier has no seats; saving the map makes them', async () => {
      const layoutRes = await api()
        .get(`/admin/events/${eventId}/seat-layout`)
        .set(auth())
        .expect(200);
      const tiers = layoutRes.body.tickets as {
        id: number;
        type: string;
        quantity: number;
        seatCount: number;
      }[];
      const standard = tiers.find((x) => x.type === 'Standard')!;
      const vip = tiers.find((x) => x.type === 'VIP')!;
      // Created as a grid from its quantity (20): 3 rows of 7.
      expect(standard.seatCount).toBe(21);
      expect(vip.seatCount).toBe(0);

      const refused = await api()
        .put(`/admin/events/${eventId}`)
        .set(auth())
        .send({ status: 'UPCOMING' })
        .expect(400);
      expect(refused.body.message).toContain('"VIP"');

      // An old hold that expired still points at a seat: it must not
      // stop the seats being made again.
      const [oldSeat] = await db.query(
        `SELECT id FROM seat WHERE "ticketId" = $1 LIMIT 1`,
        [standard.id],
      );
      const [expired] = await db.query(
        `INSERT INTO reservation ("ticketId", "seatId", status, "expiresAt", "guestEmail")
         VALUES ($1, $2, 'EXPIRED', now(), 'old@example.com') RETURNING id`,
        [standard.id, oldSeat.id],
      );

      const layout = layoutRes.body.layout;
      const saved = await api()
        .put(`/admin/events/${eventId}/seat-layout`)
        .set(auth())
        .send({
          ...layout,
          sections: [
            ...layout.sections,
            {
              id: 'v1',
              label: 'VIP',
              ticketId: vip.id,
              x: 0,
              y: 400,
              rows: 2,
              seatsPerRow: 5,
              rotation: 0,
              curve: 0,
              startLabel: 'A',
              color: '#f59e0b',
            },
          ],
        })
        .expect(200);
      expect(saved.body.message).toContain('31');
      const [kept] = await db.query(
        `SELECT status, "seatId" FROM reservation WHERE id = $1`,
        [expired.id],
      );
      expect(kept).toEqual({ status: 'EXPIRED', seatId: null });

      const after = (
        await api()
          .get(`/admin/events/${eventId}/seat-layout`)
          .set(auth())
          .expect(200)
      ).body.tickets as { type: string; quantity: number; seatCount: number }[];
      expect(after.find((x) => x.type === 'VIP')).toMatchObject({
        quantity: 10,
        seatCount: 10,
      });

      // Moving a block keeps the seats.
      const moved = await api()
        .put(`/admin/events/${eventId}/seat-layout`)
        .set(auth())
        .send({
          ...layout,
          sections: [
            ...layout.sections.map((x: { x: number }) => ({
              ...x,
              x: x.x + 20,
            })),
            {
              id: 'v1',
              label: 'VIP',
              ticketId: vip.id,
              x: 40,
              y: 400,
              rows: 2,
              seatsPerRow: 5,
              rotation: 0,
              curve: 0,
              startLabel: 'A',
              color: '#f59e0b',
            },
          ],
        })
        .expect(200);
      expect(moved.body.rebuilt).toBe(false);
    });

    it('admin: copies a real hall plan, seat by seat, onto another event', async () => {
      // A source map like seed:1zone makes: one block of 3 seats with a gap.
      const [src] = await db.query(
        `INSERT INTO event (title, description, location, "bannerUrl", "startTime", "endTime", status)
         VALUES ('Hall Plan', 'd', 'HN', '', now() + interval '9 days', now() + interval '10 days', 'ON_SALE') RETURNING id`,
      );
      const [srcTier] = await db.query(
        `INSERT INTO ticket (type, price, quantity, seating, "eventId") VALUES ('Front', 900000, 3, 'SEATED', $1) RETURNING id`,
        [src.id],
      );
      await db.query(
        `INSERT INTO seat ("row", col, label, status, "ticketId")
         VALUES (0,0,'A1','BOOKED',$1),(0,2,'A3','AVAILABLE',$1),(1,1,'B2','AVAILABLE',$1)`,
        [srcTier.id],
      );
      const layout = {
        stage: { x: 0, y: 0, w: 100, h: 20 },
        marks: [{ label: 'FOH', x: 1, y: 2, w: 3, h: 4 }],
        sections: [
          {
            id: 's1',
            label: 'Front',
            ticketId: srcTier.id,
            rows: 2,
            seatsPerRow: 3,
            seatCount: 3,
            x: 0,
            y: 40,
          },
        ],
      };
      await db.query(`UPDATE event SET "seatLayout" = $1 WHERE id = $2`, [
        JSON.stringify(layout),
        src.id,
      ]);

      const sources = await api()
        .get(`/admin/events/${eventId}/layout-sources`)
        .set(auth())
        .expect(200);
      expect(
        sources.body.find((x: { id: number }) => x.id === src.id),
      ).toMatchObject({
        positioned: true,
        tiers: [{ id: srcTier.id, seats: 3, blocks: 1 }],
      });

      const tiers = (
        await api().get(`/admin/events/${eventId}`).set(auth()).expect(200)
      ).body.tickets as { id: number; type: string }[];
      const standard = tiers.find((x) => x.type === 'Standard')!;
      const ga = tiers.find((x) => x.type === 'GA')!;

      await api()
        .post(`/admin/events/${eventId}/copy-layout`)
        .set(auth())
        .send({ fromEventId: src.id, tiers: [{ from: srcTier.id, to: ga.id }] })
        .expect(400);

      const res = await api()
        .post(`/admin/events/${eventId}/copy-layout`)
        .set(auth())
        .send({
          fromEventId: src.id,
          tiers: [{ from: srcTier.id, to: standard.id }],
        })
        .expect(201);
      expect(res.body.total).toBe(3);

      const seats = await db.query(
        `SELECT "row", col, label, status FROM seat WHERE "ticketId" = $1 ORDER BY id`,
        [standard.id],
      );
      // Same places and names, all for sale again.
      expect(seats).toEqual([
        { row: 0, col: 0, label: 'A1', status: 'AVAILABLE' },
        { row: 0, col: 2, label: 'A3', status: 'AVAILABLE' },
        { row: 1, col: 1, label: 'B2', status: 'AVAILABLE' },
      ]);
      const [ev] = await db.query(
        `SELECT "seatLayout" FROM event WHERE id = $1`,
        [eventId],
      );
      expect(ev.seatLayout.marks).toEqual(layout.marks);
      expect(ev.seatLayout.sections[0]).toMatchObject({
        ticketId: standard.id,
        seatCount: 3,
      });
      const [tier] = await db.query(
        `SELECT quantity FROM ticket WHERE id = $1`,
        [standard.id],
      );
      expect(tier.quantity).toBe(3);
    });

    it('admin: rejects unknown fields and bad types', async () => {
      await api()
        .put(`/admin/events/${eventId}`)
        .set(auth())
        .send({ featured: true, hacked: 1 })
        .expect(400);
      await api()
        .post(`/admin/events/${eventId}/tickets`)
        .set(auth())
        .send({ type: 'X', price: '100', quantity: 1 })
        .expect(400);
      await api()
        .post('/admin/events')
        .set(auth())
        .send({ title: 'missing the rest' })
        .expect(400);
    });

    it('admin: venues (admin/venues/page.tsx)', async () => {
      const v = await api()
        .post('/admin/venues')
        .set(auth())
        .send({ name: 'Hall', address: undefined, capacity: 500 })
        .expect(201);
      await api()
        .put(`/admin/venues/${v.body.id}`)
        .set(auth())
        .send({ name: 'Hall 2', capacity: undefined })
        .expect(200);
    });

    it('admin: users (admin/users/page.tsx)', async () => {
      const u = await api()
        .post('/admin/users')
        .set(auth())
        .send({
          email: `admin2-${email}`,
          password: 'secret123',
          phone: undefined,
          role: 'ADMIN',
          adminPassword: password,
        })
        .expect(201);
      await api()
        .put(`/admin/users/${u.body.id}`)
        .set(auth())
        .send({ phone: '0900000001', adminPassword: password })
        .expect(200);
      await api()
        .put(`/admin/users/${u.body.id}`)
        .set(auth())
        .send({ role: 'OWNER', adminPassword: password })
        .expect(400);
      await api()
        .delete(`/admin/users/${u.body.id}`)
        .set(auth())
        .send({ adminPassword: password })
        .expect(200);
    });

    it('profile: update and change password (profile/page.tsx)', async () => {
      await api()
        .patch('/users/profile')
        .set(auth())
        .send({ name: 'E2E', phone: '', avatarUrl: '' })
        .expect(200);
      // Mass assignment: a user must not be able to promote themselves.
      await api()
        .patch('/users/profile')
        .set(auth())
        .send({ name: 'E2E', role: 'ADMIN' })
        .expect(400);
      await api()
        .patch('/users/change-password')
        .set(auth())
        .send({ currentPassword: password, newPassword: password })
        .expect(200);
    });

    it('reviews (events/[id]/page.tsx)', async () => {
      await api()
        .post(`/reviews/event/${eventId}`)
        .set(auth())
        .send({ rating: 6, comment: 'x' })
        .expect(400);
      // A valid body gets past the DTO to the business rule (event not over yet).
      const res = await api()
        .post(`/reviews/event/${eventId}`)
        .set(auth())
        .send({ rating: 5, comment: 'Tuyệt vời' })
        .expect(400);
      expect(res.body.message).toBe(
        'Chỉ có thể đánh giá sau khi sự kiện kết thúc.',
      );
    });

    it('contact form (contact/page.tsx)', async () => {
      await api()
        .post('/contact')
        .send({
          name: 'A',
          email: 'a@example.com',
          subject: 'Hi',
          message: 'Hello',
        })
        .expect(201);
      // Only an admin deletes a message.
      const [sent] = await db.query(
        `SELECT id FROM contact_message WHERE email = 'a@example.com' ORDER BY id DESC LIMIT 1`,
      );
      // (Everyone in this block is an admin: see beforeAll.)
      await api().delete(`/contact/${sent.id}`).expect(401);
      await api()
        .delete(`/contact/${sent.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await api()
        .delete(`/contact/${sent.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
      await api()
        .post('/contact')
        .send({
          name: 'A',
          email: 'not-an-email',
          subject: 'Hi',
          message: 'Hello',
        })
        .expect(400);
    });

    it('password reset (forgot-password/page.tsx)', async () => {
      await api()
        .post('/auth/forgot-password')
        .send({ identifier: 'nobody@example.com' })
        .expect(400);
      await api()
        .post('/auth/verify-otp')
        .send({ email, otp: '12' })
        .expect(400);
    });

    it('standing tickets + payment for a logged-in user (guestToken null)', async () => {
      const ev = await api()
        .get(`/admin/events/${eventId}`)
        .set(auth())
        .expect(200);
      const ga = ev.body.tickets.find(
        (t: { seating: string }) => t.seating === 'GENERAL',
      );
      const hold = await api()
        .post(`/reservations/${ga.id}/general`)
        .set(auth())
        .send({ quantity: 2 })
        .expect(201);
      const ids = hold.body.reservationIds;

      await api()
        .post('/reservations/bulk/details')
        .set(auth())
        .send({ ids, guestToken: null })
        .expect(201);
      const oldManual = process.env.VIETQR_MANUAL_CONFIRM;
      process.env.VIETQR_MANUAL_CONFIRM = 'true';
      try {
        const pay = await api()
          .post('/payments/vietqr/create')
          .set(auth())
          .send({ reservationIds: ids, guestToken: null })
          .expect(201);
        expect(pay.body.amount).toBe(400000);
        expect(pay.body.transferNote).toContain(pay.body.orderId);
        expect(pay.body.qrUrl).toContain(
          `addInfo=${encodeURIComponent(pay.body.transferNote)}`,
        );
        // The DTO refuses fields the frontend never sends.
        await api()
          .post('/payments/vietqr/create')
          .set(auth())
          .send({ reservationIds: ids, requestType: 'x', guestToken: null })
          .expect(400);
        // VNPay and MoMo are gone.
        await api()
          .post('/payments/vnpay/create-url')
          .set(auth())
          .send({ reservationIds: ids, guestToken: null })
          .expect(404);
      } finally {
        if (oldManual === undefined) delete process.env.VIETQR_MANUAL_CONFIRM;
        else process.env.VIETQR_MANUAL_CONFIRM = oldManual;
      }
      await api()
        .post('/reservations/bulk/cancel')
        .set(auth())
        .send({ ids, guestToken: null })
        .expect(201);
    });

    it('rejects more than 10 seats with the Vietnamese message', async () => {
      const res = await api()
        .post(`/reservations/${ticketId}/bulk`)
        .set(auth())
        .send({ seatIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] })
        .expect(400);
      expect(JSON.stringify(res.body.message)).toContain(
        'Chọn từ 1 đến 10 ghế.',
      );
    });
  });

  describe('VietQR paid through the SePay webhook', () => {
    const KEY = 'e2e-sepay-key';
    let oldKey: string | undefined;
    let oldManual: string | undefined;
    beforeAll(() => {
      oldKey = process.env.SEPAY_API_KEY;
      oldManual = process.env.VIETQR_MANUAL_CONFIRM;
      process.env.SEPAY_API_KEY = KEY;
      delete process.env.VIETQR_MANUAL_CONFIRM;
    });
    afterAll(() => {
      if (oldKey === undefined) delete process.env.SEPAY_API_KEY;
      else process.env.SEPAY_API_KEY = oldKey;
      if (oldManual !== undefined)
        process.env.VIETQR_MANUAL_CONFIRM = oldManual;
    });

    it('a matching bank transfer confirms the order and books the seat', async () => {
      const methods = await api().get('/payments/methods').expect(200);
      expect(methods.body).toEqual({ vietqr: true, vietqrManual: false });

      const hold = await api()
        .post(`/reservations/${ticketId}/bulk`)
        .send({ seatIds: [seatIds[2]], guestEmail: 'vietqr@example.com' })
        .expect(201);
      const { guestToken, reservationIds } = hold.body;

      const qr = await api()
        .post('/payments/vietqr/create')
        .send({ reservationIds, guestToken })
        .expect(201);
      const { orderId, amount } = qr.body;

      // Manual confirmation is off in webhook mode.
      await api()
        .post('/payments/vietqr/confirm')
        .send({ orderId, guestToken })
        .expect(403);
      // Wrong key is refused.
      await api()
        .post('/payments/vietqr/webhook')
        .set('Authorization', 'Apikey wrong')
        .send({
          id: 1,
          transferType: 'in',
          transferAmount: amount,
          content: orderId,
        })
        .expect(401);

      const webhook = await api()
        .post('/payments/vietqr/webhook')
        .set('Authorization', `Apikey ${KEY}`)
        .send({
          id: 555001,
          gateway: 'MBBank',
          transferType: 'in',
          transferAmount: amount,
          content: `CHUYEN KHOAN ${orderId.toLowerCase()} FT123`,
          referenceCode: 'FT123',
        })
        .expect(201);
      expect(webhook.body).toEqual({ success: true });

      const status = await api()
        .post('/payments/vietqr/status')
        .send({ orderId, guestToken })
        .expect(201);
      expect(status.body.status).toBe('SUCCESS');
      const [seat] = await db.query(`SELECT status FROM seat WHERE id = $1`, [
        seatIds[2],
      ]);
      expect(seat.status).toBe('BOOKED');

      // A resend of the same transaction changes nothing.
      await api()
        .post('/payments/vietqr/webhook')
        .set('Authorization', `Apikey ${KEY}`)
        .send({
          id: 555001,
          transferType: 'in',
          transferAmount: amount,
          content: orderId,
        })
        .expect(201);

      // The admin sees the order in full, and never a password hash.
      await db.query(`UPDATE "user" SET role = 'ADMIN' WHERE email = $1`, [
        email,
      ]);
      const asAdmin = { Authorization: `Bearer ${token}` };
      const list = await api().get('/admin/orders').set(asAdmin).expect(200);
      expect(JSON.stringify(list.body)).not.toContain('password');
      const detail = await api()
        .get(`/admin/orders/${reservationIds[0]}`)
        .set(asAdmin)
        .expect(200);
      expect(detail.body).toMatchObject({
        status: 'CONFIRMED',
        seat: 'A3',
        guestEmail: 'vietqr@example.com',
        ticket: { id: ticketId, type: 'VIP', price: 500000 },
      });
      expect(detail.body.confirmationCode).toEqual(expect.any(String));
      expect(detail.body.payments).toEqual([
        expect.objectContaining({
          orderId,
          provider: 'VIETQR',
          amount,
          status: 'SUCCESS',
        }),
      ]);
      await api().get('/admin/orders/999999').set(asAdmin).expect(404);
      await db.query(`UPDATE "user" SET role = 'USER' WHERE email = $1`, [
        email,
      ]);

      // Undo the sale so the seat-hold tests below start from 3 free seats.
      await db.query(`DELETE FROM reservation WHERE "seatId" = $1`, [
        seatIds[2],
      ]);
      await db.query(`UPDATE seat SET status = 'AVAILABLE' WHERE id = $1`, [
        seatIds[2],
      ]);
      await db.query(
        `UPDATE ticket SET quantity = quantity + 1 WHERE id = $1`,
        [ticketId],
      );
    });
  });

  describe('review moderation', () => {
    // Three ticket holders of a finished event, each allowed one review.
    const people: { email: string; token: string; id: number }[] = [];
    let pastEventId: number;
    let adminToken: string;
    const as = (t: string) => ({ Authorization: `Bearer ${t}` });

    beforeAll(async () => {
      // Word list only: keeps verdicts deterministic and the run offline.
      delete process.env.OPENAI_API_KEY;
      delete process.env.PERSPECTIVE_API_KEY;
      const [ev] = await db.query(
        `INSERT INTO event (title, description, location, "bannerUrl", "startTime", "endTime", status)
         VALUES ('E2E Past Show', 'desc', 'Hà Nội', '', now() - interval '3 days', now() - interval '2 days', 'ON_SALE')
         RETURNING id`,
      );
      pastEventId = ev.id;
      const [tk] = await db.query(
        `INSERT INTO ticket (type, price, quantity, seating, "eventId") VALUES ('GA', 100000, 0, 'GENERAL', $1) RETURNING id`,
        [pastEventId],
      );
      // Created in the DB and signed directly: /auth/register is rate
      // limited, and the auth flow has its own tests above.
      const jwt = app.get(JwtService);
      for (const name of ['clean', 'rude', 'vile']) {
        const mail = `mod-${name}-${Date.now()}@example.com`;
        const [u] = await db.query(
          `INSERT INTO "user" (email) VALUES ($1) RETURNING id`,
          [mail],
        );
        await db.query(
          `INSERT INTO reservation ("userId", "ticketId", status, "expiresAt") VALUES ($1, $2, 'CONFIRMED', now())`,
          [u.id, tk.id],
        );
        people.push({
          email: mail,
          token: jwt.sign({ sub: u.id, email: mail }),
          id: u.id,
        });
      }
      await db.query(`UPDATE "user" SET role = 'ADMIN' WHERE id = $1`, [
        people[0].id,
      ]);
      adminToken = people[0].token;
    });

    it('publishes a clean review straight away', async () => {
      const res = await api()
        .post(`/reviews/event/${pastEventId}`)
        .set(as(people[0].token))
        .send({
          rating: 5,
          comment: 'Âm thanh tuyệt vời, tổ chức chuyên nghiệp',
        })
        .expect(201);
      expect(res.body.status).toBe('APPROVED');
    });

    it('holds a rude review for an admin, visible only to its author', async () => {
      const res = await api()
        .post(`/reviews/event/${pastEventId}`)
        .set(as(people[1].token))
        .send({
          rating: 1,
          comment: 'Ban tổ chức óc chó, xếp hàng mất 2 tiếng',
        })
        .expect(201);
      expect(res.body.status).toBe('PENDING');

      const anon = await api().get(`/reviews/event/${pastEventId}`).expect(200);
      expect(anon.body.total).toBe(1);
      expect(anon.body.mine).toBeNull();

      const author = await api()
        .get(`/reviews/event/${pastEventId}`)
        .set(as(people[1].token))
        .expect(200);
      expect(author.body.mine).toMatchObject({ status: 'PENDING' });
    });

    it('refuses a vile review and stores nothing', async () => {
      const res = await api()
        .post(`/reviews/event/${pastEventId}`)
        .set(as(people[2].token))
        .send({ rating: 1, comment: 'đ.ụ m.á cái sự kiện này' })
        .expect(400);
      expect(res.body.message).toMatch(/không thể đăng/);
      const [{ count }] = await db.query(
        `SELECT count(*)::int AS count FROM review WHERE "userId" = $1`,
        [people[2].id],
      );
      expect(count).toBe(0);
    });

    it('never exposes reviewer emails publicly', async () => {
      const res = await api().get(`/reviews/event/${pastEventId}`).expect(200);
      const raw = JSON.stringify(res.body);
      for (const p of people) expect(raw).not.toContain(p.email);
      expect(res.body.reviews[0].user).not.toHaveProperty('email');
    });

    it('admin queue: only admins, and approving publishes the review', async () => {
      await api()
        .get('/reviews/admin?status=PENDING')
        .set(as(people[1].token))
        .expect(403);

      const queue = await api()
        .get('/reviews/admin?status=PENDING')
        .set(as(adminToken))
        .expect(200);
      const held = queue.body.find(
        (r: { user: { id: number } }) => r.user.id === people[1].id,
      );
      expect(held.moderationReason).toMatch(/^wordlist:insult/);

      const count = await api()
        .get('/reviews/admin/pending-count')
        .set(as(adminToken))
        .expect(200);
      expect(count.body.pending).toBeGreaterThanOrEqual(1);

      await api()
        .patch(`/reviews/admin/${held.id}`)
        .set(as(adminToken))
        .send({ status: 'PUBLISHED' })
        .expect(400);
      await api()
        .patch(`/reviews/admin/${held.id}`)
        .set(as(adminToken))
        .send({ status: 'APPROVED' })
        .expect(200);

      const after = await api()
        .get(`/reviews/event/${pastEventId}`)
        .expect(200);
      expect(after.body.total).toBe(2);
      expect(after.body.avgRating).toBe(3);
    });

    it('lets the author edit, and moderates the new text again', async () => {
      const mine = async () =>
        (
          await api()
            .get(`/reviews/event/${pastEventId}`)
            .set(as(people[1].token))
            .expect(200)
        ).body as { total: number; mine: { id: number; status: string } };
      const { mine: review } = await mine();

      // Someone else's review: refused.
      await api()
        .patch(`/reviews/${review.id}`)
        .set(as(people[2].token))
        .send({ rating: 5, comment: 'Hay' })
        .expect(403);

      // A rude edit goes back to the admin queue and leaves the public list.
      const rude = await api()
        .patch(`/reviews/${review.id}`)
        .set(as(people[1].token))
        .send({ rating: 2, comment: 'Tổ chức như đm' })
        .expect(200);
      expect(rude.body.status).toBe('PENDING');
      expect((await mine()).total).toBe(1);

      // A vile edit is refused and the stored review is unchanged.
      await api()
        .patch(`/reviews/${review.id}`)
        .set(as(people[1].token))
        .send({ rating: 1, comment: 'đ.ụ m.á' })
        .expect(400);
      const [stored] = await db.query(
        `SELECT comment FROM review WHERE id = $1`,
        [review.id],
      );
      expect(stored.comment).toBe('Tổ chức như đm');

      // Fixed by its author: published again with the new rating.
      const clean = await api()
        .patch(`/reviews/${review.id}`)
        .set(as(people[1].token))
        .send({ rating: 4, comment: 'Xếp hàng hơi lâu nhưng show rất hay' })
        .expect(200);
      expect(clean.body).toMatchObject({ status: 'APPROVED', rating: 4 });
      const after = await mine();
      expect(after.total).toBe(2);
      expect(after.mine).toMatchObject({ status: 'APPROVED' });
    });
  });

  describe('seat holds', () => {
    let guestToken: string;
    let heldIds: number[];

    it('lets a guest hold two seats', async () => {
      const res = await api()
        .post(`/reservations/${ticketId}/bulk`)
        .send({ seatIds: seatIds.slice(0, 2), guestEmail: 'guest@example.com' })
        .expect(201);
      guestToken = res.body.guestToken;
      heldIds = res.body.reservationIds;
      expect(heldIds).toHaveLength(2);

      const [row] = await db.query(
        `SELECT quantity FROM ticket WHERE id = $1`,
        [ticketId],
      );
      expect(row.quantity).toBe(1);
    });

    it('refuses a seat that is already held', async () => {
      await api()
        .post(`/reservations/${ticketId}/bulk`)
        .set('Authorization', `Bearer ${token}`)
        .send({ seatIds: [seatIds[1], seatIds[2]] })
        .expect(400);
      // The failed request rolled back: the free seat A3 is still free.
      const [seat] = await db.query(`SELECT status FROM seat WHERE id = $1`, [
        seatIds[2],
      ]);
      expect(seat.status).toBe('AVAILABLE');
    });

    it('only shows the hold to whoever has the guest token', async () => {
      await api()
        .post('/reservations/bulk/details')
        .send({ ids: heldIds, guestToken: 'wrong' })
        .expect(403);
      const res = await api()
        .post('/reservations/bulk/details')
        .send({ ids: heldIds, guestToken })
        .expect(201);
      expect(res.body).toHaveLength(2);
      expect(res.body[0]).not.toHaveProperty('guestToken');
    });

    it('cancelling releases the seats and restocks', async () => {
      await api()
        .post('/reservations/bulk/cancel')
        .send({ ids: heldIds, guestToken })
        .expect(201);
      const seats = await db.query(
        `SELECT status FROM seat WHERE "ticketId" = $1`,
        [ticketId],
      );
      expect(
        seats.every((s: { status: string }) => s.status === 'AVAILABLE'),
      ).toBe(true);
      const [row] = await db.query(
        `SELECT quantity FROM ticket WHERE id = $1`,
        [ticketId],
      );
      expect(row.quantity).toBe(3);
    });

    it('two buyers racing for the same seat: exactly one wins', async () => {
      const attempt = (who: string) =>
        api()
          .post(`/reservations/${ticketId}/bulk`)
          .send({ seatIds: [seatIds[0]], guestEmail: `${who}@example.com` });
      const results = await Promise.all([
        attempt('a'),
        attempt('b'),
        attempt('c'),
      ]);
      const codes = results.map((r) => r.status).sort();
      expect(codes).toEqual([201, 400, 400]);
    });
  });
});
