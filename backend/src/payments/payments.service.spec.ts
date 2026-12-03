import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PaymentsService, vietqrNote } from './payments.service';
import { hashRefundToken } from './refunds';

type Row = Record<string, any>;

function repo() {
  return {
    // Lists default to empty, as the database would answer.
    find: jest.fn(async (_opts?: unknown): Promise<any[]> => []),
    findOne: jest.fn(),
    save: jest.fn(async (x) => x),
    create: jest.fn((x) => ({ ...x })),
    // Conditional UPDATEs (claim a payment, confirm a hold) succeed unless a
    // test says otherwise.
    update: jest.fn(async (_where: unknown, _set: unknown) => ({
      affected: 1,
    })),
  };
}

function setup() {
  const reservationRepo = repo();
  const seatRepo = repo();
  const paymentRepo = repo();
  const gateway = { emitSeatUpdate: jest.fn(), emitTicketUpdate: jest.fn() };
  const mail = {
    sendTicketConfirmation: jest.fn(
      async (_data: { to: string; tickets: unknown[] }) => undefined,
    ),
    sendRefundNotice: jest.fn(async (_data: Row) => undefined),
    renderRefundNotice: jest.fn((data: Row) => ({
      subject: `Hoàn tiền đơn ${data.orderId}`,
      html: `<p>${data.accountLink ?? ''}</p>`,
    })),
  };
  const service = new PaymentsService(
    reservationRepo as any,
    seatRepo as any,
    paymentRepo as any,
    gateway as any,
    mail as any,
  );
  return {
    service,
    reservationRepo,
    seatRepo,
    paymentRepo,
    gateway,
    mail,
  };
}

function holdReservation(id: number, over: Row = {}): Row {
  return {
    id,
    status: 'HOLD',
    user: { id: 1, email: 'buyer@example.com' },
    guestToken: null,
    ticket: {
      id: 10,
      price: 100000,
      type: 'VIP',
      event: { id: 5, title: 'Show', location: 'HN', startTime: new Date() },
    },
    seat: { id: 100 + id, label: `A${id}`, status: 'HELD' },
    ...over,
  };
}

const pendingPayment = (over: Row = {}): Row => ({
  orderId: 'VTX1',
  provider: 'VIETQR',
  amount: 200000,
  status: 'PENDING',
  reservationIds: [1, 2],
  user: { id: 1 },
  ...over,
});

/** SePay webhook: the API key and one incoming bank transfer for ORDER. */
const KEY = 'sepay-test-key';
const auth = `Apikey ${KEY}`;
const ORDER = 'VTX1794647857678AB12';
const transfer = (over: Row = {}): Row => ({
  id: 92704,
  gateway: 'Vietcombank',
  transactionDate: '2026-11-16 11:08:33',
  accountNumber: '1017588888',
  code: null,
  content: `CT DEN 0123 ${ORDER.toLowerCase()} chuyen tien`,
  transferType: 'in',
  description: 'NGUYEN VAN A chuyen tien',
  transferAmount: 200000,
  referenceCode: 'FT24012345678',
  ...over,
});
const vietqrPayment = (over: Row = {}) =>
  pendingPayment({ orderId: ORDER, ...over });

describe('PaymentsService', () => {
  const OLD_FLAG = process.env.VIETQR_MANUAL_CONFIRM;
  const OLD_SEPAY = process.env.SEPAY_API_KEY;
  afterEach(() => {
    if (OLD_FLAG === undefined) delete process.env.VIETQR_MANUAL_CONFIRM;
    else process.env.VIETQR_MANUAL_CONFIRM = OLD_FLAG;
    if (OLD_SEPAY === undefined) delete process.env.SEPAY_API_KEY;
    else process.env.SEPAY_API_KEY = OLD_SEPAY;
  });

  describe('SePay webhook (VietQR)', () => {
    beforeEach(() => {
      process.env.SEPAY_API_KEY = KEY;
      delete process.env.VIETQR_MANUAL_CONFIRM;
    });

    it('rejects a missing or wrong API key, and everything when no key is configured', async () => {
      const { service } = setup();
      await expect(
        service.handleSepayWebhook(undefined, transfer()),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(
        service.handleSepayWebhook('Apikey nope', transfer()),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      delete process.env.SEPAY_API_KEY;
      await expect(
        service.handleSepayWebhook(auth, transfer()),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('confirms the order named in the transfer note, whatever the bank did to its case', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      const payment = vietqrPayment({ reservationIds: [1, 2] });
      paymentRepo.findOne.mockResolvedValue(payment);
      const r1 = holdReservation(1);
      const r2 = holdReservation(2);
      reservationRepo.findOne.mockImplementation(
        async ({ where }) => ({ 1: r1, 2: r2 })[where.id],
      );

      expect(await service.handleSepayWebhook(auth, transfer())).toEqual({
        success: true,
      });

      expect(paymentRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: { orderId: ORDER } }),
      );
      expect(payment.status).toBe('SUCCESS');
      expect(payment.vnpTransactionNo).toBe('92704');
      expect(payment.bankTranNo).toBe('FT24012345678');
      expect(r1.status).toBe('CONFIRMED');
      expect(r2.status).toBe('CONFIRMED');
    });

    it('finds the order id behind the SEVQR keyword, spaced or glued on', async () => {
      for (const content of [
        `SEVQR ${ORDER} FT26337xxxx`,
        `sevqr${ORDER.toLowerCase()}`,
      ]) {
        const { service, paymentRepo, reservationRepo } = setup();
        const payment = vietqrPayment({ reservationIds: [1] });
        paymentRepo.findOne.mockResolvedValue(payment);
        reservationRepo.findOne.mockResolvedValue(holdReservation(1));
        await service.handleSepayWebhook(auth, transfer({ content }));
        expect(payment.status).toBe('SUCCESS');
      }
    });

    it('ignores outgoing money and notes without an order id', async () => {
      const { service, paymentRepo } = setup();
      expect(
        await service.handleSepayWebhook(
          auth,
          transfer({ transferType: 'out' }),
        ),
      ).toEqual({ success: true });
      expect(
        await service.handleSepayWebhook(
          auth,
          transfer({ content: 'tien an trua' }),
        ),
      ).toEqual({ success: true });
      expect(paymentRepo.findOne).not.toHaveBeenCalled();
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });

    it('is idempotent for repeated deliveries', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      paymentRepo.findOne.mockResolvedValue(
        vietqrPayment({ status: 'SUCCESS' }),
      );
      expect(await service.handleSepayWebhook(auth, transfer())).toEqual({
        success: true,
      });
      expect(paymentRepo.save).not.toHaveBeenCalled();
      expect(reservationRepo.findOne).not.toHaveBeenCalled();
    });

    it('does not confirm an underpaid order', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      const payment = vietqrPayment();
      paymentRepo.findOne.mockResolvedValue(payment);
      await service.handleSepayWebhook(
        auth,
        transfer({ transferAmount: 150000 }),
      );
      expect(payment.status).toBe('PENDING');
      expect(payment.responseCode).toBe('UNDERPAID:150000');
      expect(reservationRepo.findOne).not.toHaveBeenCalled();
    });

    it('flags a refund when the money arrives after the hold expired', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      const payment = vietqrPayment({ reservationIds: [1] });
      paymentRepo.findOne.mockResolvedValue(payment);
      reservationRepo.findOne.mockResolvedValue(
        holdReservation(1, { status: 'EXPIRED' }),
      );
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      try {
        await service.handleSepayWebhook(auth, transfer());
        expect(payment.status).toBe('REFUND_REQUIRED');
        expect(payment.responseCode).toBe('CONFIRMED:0/1');
        expect(log).toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
    });

    it('webhook mode offers VietQR but not the manual "I paid" button', async () => {
      const { service, paymentRepo } = setup();
      expect(service.isVietQREnabled()).toBe(true);
      expect(service.isVietQRManual()).toBe(false);
      paymentRepo.findOne.mockResolvedValue(vietqrPayment());
      await expect(
        service.confirmVietQR(ORDER, { userId: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });

    it('lets only the buyer poll the order status', async () => {
      const { service, paymentRepo } = setup();
      paymentRepo.findOne.mockResolvedValue(
        vietqrPayment({ status: 'SUCCESS', user: { id: 1 } }),
      );
      await expect(
        service.getVietQRStatus(ORDER, { userId: 1 }),
      ).resolves.toMatchObject({ status: 'SUCCESS' });
      await expect(
        service.getVietQRStatus(ORDER, { userId: 2 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('creating a VietQR order', () => {
    beforeEach(() => {
      process.env.VIETQR_MANUAL_CONFIRM = 'true';
    });

    it('charges the sum of the ticket prices, records a PENDING payment and puts the order id in the QR note', async () => {
      const { service, reservationRepo, paymentRepo } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1),
        holdReservation(2),
      ]);

      const res = await service.createVietQR([1, 2], { userId: 1 });

      expect(res.amount).toBe(200000);
      expect(res.orderId).toMatch(/^VTX\d{10,}[A-Z0-9]{4}$/);
      expect(res.qrUrl).toContain('amount=200000');
      expect(res.transferNote).toBe(res.orderId);
      expect(res.qrUrl).toContain(`addInfo=${res.orderId}`);
      expect(paymentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: res.orderId,
          amount: 200000,
          status: 'PENDING',
          provider: 'VIETQR',
        }),
      );
    });

    it('refuses when a reservation id does not exist', async () => {
      const { service, reservationRepo } = setup();
      reservationRepo.find.mockResolvedValue([holdReservation(1)]);
      await expect(
        service.createVietQR([1, 2], { userId: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("refuses to pay for someone else's reservation", async () => {
      const { service, reservationRepo, paymentRepo } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, { user: { id: 99 } }),
      ]);
      await expect(
        service.createVietQR([1], { userId: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });

    it('refuses reservations that are no longer on hold', async () => {
      const { service, reservationRepo } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, { status: 'EXPIRED' }),
      ]);
      await expect(
        service.createVietQR([1], { userId: 1 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('cancels an earlier pending order for the same seats (one live QR)', async () => {
      const { service, reservationRepo, paymentRepo } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1),
        holdReservation(2),
      ]);
      const stale = {
        orderId: 'OLD',
        status: 'PENDING',
        reservationIds: ['2'],
      };
      const unrelated = {
        orderId: 'OTHER',
        status: 'PENDING',
        reservationIds: ['42'],
      };
      paymentRepo.find.mockResolvedValue([stale, unrelated]);

      await service.createVietQR([1, 2], { userId: 1 });

      expect(stale.status).toBe('CANCELLED');
      expect(unrelated.status).toBe('PENDING');
    });
  });

  describe('VietQR transfer note', () => {
    const OLD = {
      bank: process.env.VIETQR_BANK_ID,
      prefix: process.env.VIETQR_NOTE_PREFIX,
    };
    afterEach(() => {
      for (const [k, v] of [
        ['VIETQR_BANK_ID', OLD.bank],
        ['VIETQR_NOTE_PREFIX', OLD.prefix],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    it('starts with SEVQR for VietinBank, which SePay needs to see the transfer', () => {
      delete process.env.VIETQR_NOTE_PREFIX;
      expect(vietqrNote('970415', 'VTX1AB12')).toBe('SEVQR VTX1AB12');
      expect(vietqrNote('970422', 'VTX1AB12')).toBe('VTX1AB12');
    });

    it('takes an explicit prefix, or none, from VIETQR_NOTE_PREFIX', () => {
      process.env.VIETQR_NOTE_PREFIX = 'ABC';
      expect(vietqrNote('970422', 'VTX1AB12')).toBe('ABC VTX1AB12');
      process.env.VIETQR_NOTE_PREFIX = '';
      expect(vietqrNote('970415', 'VTX1AB12')).toBe('VTX1AB12');
    });

    it('puts the prefixed note in the QR for a VietinBank account', async () => {
      process.env.VIETQR_MANUAL_CONFIRM = 'true';
      process.env.VIETQR_BANK_ID = '970415';
      delete process.env.VIETQR_NOTE_PREFIX;
      const { service, reservationRepo } = setup();
      reservationRepo.find.mockResolvedValue([holdReservation(1)]);

      const res = await service.createVietQR([1], { userId: 1 });

      expect(res.transferNote).toBe(`SEVQR ${res.orderId}`);
      expect(res.qrUrl).toContain(`addInfo=SEVQR%20${res.orderId}`);
    });
  });

  describe('VietQR flag', () => {
    it('is off unless VIETQR_MANUAL_CONFIRM is exactly "true"', () => {
      const { service } = setup();
      delete process.env.VIETQR_MANUAL_CONFIRM;
      delete process.env.SEPAY_API_KEY;
      expect(service.isVietQREnabled()).toBe(false);
      process.env.VIETQR_MANUAL_CONFIRM = '1';
      expect(service.isVietQREnabled()).toBe(false);
      process.env.VIETQR_MANUAL_CONFIRM = 'true';
      expect(service.isVietQREnabled()).toBe(true);
    });

    it('blocks creating and confirming VietQR orders when off', async () => {
      const { service, reservationRepo, paymentRepo } = setup();
      delete process.env.VIETQR_MANUAL_CONFIRM;
      delete process.env.SEPAY_API_KEY;
      await expect(
        service.createVietQR([1], { userId: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.confirmVietQR('VTX1', { userId: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(reservationRepo.find).not.toHaveBeenCalled();
      expect(paymentRepo.findOne).not.toHaveBeenCalled();
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });

    it('confirms a VietQR order when on', async () => {
      const { service, reservationRepo, paymentRepo } = setup();
      process.env.VIETQR_MANUAL_CONFIRM = 'true';
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ reservationIds: [1] }),
      );
      reservationRepo.findOne.mockResolvedValue(holdReservation(1));

      const res = await service.confirmVietQR('VTX1', { userId: 1 });

      expect(res.success).toBe(true);
      expect(paymentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'SUCCESS' }),
      );
    });

    it('tells the buyer when the money came after the hold ran out', async () => {
      const { service, reservationRepo, paymentRepo } = setup();
      process.env.VIETQR_MANUAL_CONFIRM = 'true';
      const payment = pendingPayment({ reservationIds: [1] });
      paymentRepo.findOne.mockResolvedValue(payment);
      reservationRepo.findOne.mockResolvedValue(
        holdReservation(1, { status: 'EXPIRED' }),
      );
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      try {
        await expect(
          service.confirmVietQR('VTX1', { userId: 1 }),
        ).rejects.toThrow(/hoàn tiền/);
        expect(payment.status).toBe('REFUND_REQUIRED');
      } finally {
        log.mockRestore();
      }
    });

    it("won't confirm an older card or wallet order through the VietQR endpoint", async () => {
      const { service, paymentRepo } = setup();
      process.env.VIETQR_MANUAL_CONFIRM = 'true';
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ provider: 'VNPAY' }),
      );
      await expect(
        service.confirmVietQR('VTX1', { userId: 1 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('a paid order (SePay webhook)', () => {
    beforeEach(() => {
      process.env.SEPAY_API_KEY = KEY;
      delete process.env.VIETQR_MANUAL_CONFIRM;
    });

    it('books the seats and emails the tickets', async () => {
      const { service, paymentRepo, reservationRepo, seatRepo, gateway, mail } =
        setup();
      const payment = vietqrPayment();
      paymentRepo.findOne.mockResolvedValue(payment);
      const r1 = holdReservation(1);
      const r2 = holdReservation(2);
      reservationRepo.findOne.mockImplementation(
        async ({ where }) => ({ 1: r1, 2: r2 })[where.id],
      );

      await service.handleSepayWebhook(auth, transfer());

      expect(payment.status).toBe('SUCCESS');
      for (const r of [r1, r2]) {
        expect(r.status).toBe('CONFIRMED');
        expect(r.confirmationCode).toMatch(/^VTX-[0-9A-Z]+-[0-9A-F]{8}$/);
        expect(r.seat.status).toBe('BOOKED');
      }
      expect(r1.confirmationCode).not.toBe(r2.confirmationCode);
      expect(seatRepo.update).toHaveBeenCalledWith(101, { status: 'BOOKED' });
      expect(seatRepo.update).toHaveBeenCalledWith(102, { status: 'BOOKED' });
      expect(gateway.emitSeatUpdate).toHaveBeenCalledWith(
        '5',
        10,
        101,
        'BOOKED',
      );
      expect(mail.sendTicketConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'buyer@example.com',
          orderId: ORDER,
          totalAmount: 200000,
        }),
      );
      expect(mail.sendTicketConfirmation.mock.calls[0][0].tickets).toHaveLength(
        2,
      );
    });

    it('acknowledges a transfer for an unknown order and changes nothing', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      paymentRepo.findOne.mockResolvedValue(null);
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      try {
        expect(await service.handleSepayWebhook(auth, transfer())).toEqual({
          success: true,
        });
        expect(paymentRepo.save).not.toHaveBeenCalled();
        expect(reservationRepo.findOne).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });

    it('skips reservations that expired before the money landed', async () => {
      const { service, paymentRepo, reservationRepo, mail } = setup();
      paymentRepo.findOne.mockResolvedValue(
        vietqrPayment({ reservationIds: [1] }),
      );
      const expired = holdReservation(1, { status: 'EXPIRED' });
      reservationRepo.findOne.mockResolvedValue(expired);
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      try {
        await service.handleSepayWebhook(auth, transfer());
        expect(expired.status).toBe('EXPIRED');
        expect(mail.sendTicketConfirmation).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
    });

    it('emails guest buyers at their checkout address', async () => {
      const { service, paymentRepo, reservationRepo, mail } = setup();
      paymentRepo.findOne.mockResolvedValue(
        vietqrPayment({ user: null, reservationIds: [1] }),
      );
      reservationRepo.findOne.mockResolvedValue(
        holdReservation(1, {
          user: null,
          guestEmail: 'guest@example.com',
          guestToken: 't',
        }),
      );

      await service.handleSepayWebhook(auth, transfer());

      expect(mail.sendTicketConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'guest@example.com' }),
      );
    });

    it('a failing confirmation email neither fails the payment nor goes unhandled', async () => {
      const { service, paymentRepo, reservationRepo, mail } = setup();
      const payment = vietqrPayment({ reservationIds: [1] });
      paymentRepo.findOne.mockResolvedValue(payment);
      reservationRepo.findOne.mockResolvedValue(holdReservation(1));
      mail.sendTicketConfirmation.mockRejectedValueOnce(new Error('QR failed'));
      const errorLog = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);

      try {
        await service.handleSepayWebhook(auth, transfer());
        await new Promise((r) => setImmediate(r));
        expect(payment.status).toBe('SUCCESS');
        expect(unhandled).not.toHaveBeenCalled();
        expect(errorLog).toHaveBeenCalledWith(
          'Failed to send confirmation email',
          expect.any(Error),
        );
      } finally {
        process.off('unhandledRejection', unhandled);
        errorLog.mockRestore();
      }
    });

    it('formats the emailed event time in Vietnam time, not the server zone', async () => {
      const { service, paymentRepo, reservationRepo, mail } = setup();
      paymentRepo.findOne.mockResolvedValue(
        vietqrPayment({ reservationIds: [1] }),
      );
      const r = holdReservation(1);
      r.ticket.event.startTime = new Date('2026-12-12T12:00:00Z'); // 19:00 in Hanoi
      reservationRepo.findOne.mockResolvedValue(r);

      await service.handleSepayWebhook(auth, transfer());

      const sent = mail.sendTicketConfirmation.mock.calls[0][0] as {
        tickets: { eventDate: string }[];
      };
      expect(sent.tickets[0].eventDate).toContain('19:00');
    });
  });

  describe('races and late or repeated payments', () => {
    beforeEach(() => {
      process.env.SEPAY_API_KEY = KEY;
      delete process.env.VIETQR_MANUAL_CONFIRM;
    });

    it('accepts the amount as Postgres returns a bigint (a string)', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      const payment = vietqrPayment({ amount: '200000' });
      paymentRepo.findOne.mockResolvedValue(payment);
      reservationRepo.findOne.mockImplementation(async ({ where }) =>
        holdReservation(where.id),
      );

      await service.handleSepayWebhook(auth, transfer());
      expect(payment.status).toBe('SUCCESS');
    });

    it('books seats still held when the buyer pays an order they had replaced', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      const payment = vietqrPayment({
        status: 'CANCELLED',
        reservationIds: [1],
      });
      paymentRepo.findOne.mockResolvedValue(payment);
      const r = holdReservation(1);
      reservationRepo.findOne.mockResolvedValue(r);

      await service.handleSepayWebhook(auth, transfer());

      expect(r.status).toBe('CONFIRMED');
      expect(payment.status).toBe('SUCCESS');
    });

    it('flags a refund when a second transfer arrives for tickets already paid', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      const payment = vietqrPayment({
        status: 'CANCELLED',
        reservationIds: [1],
        amount: 100000,
      });
      paymentRepo.findOne.mockResolvedValue(payment);
      reservationRepo.findOne.mockResolvedValue(
        holdReservation(1, { status: 'CONFIRMED' }),
      );
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      try {
        await service.handleSepayWebhook(
          auth,
          transfer({ transferAmount: 100000 }),
        );
        expect(payment.status).toBe('REFUND_REQUIRED');
        expect(log).toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
    });

    it('lets only one of two simultaneous deliveries settle the payment', async () => {
      const { service, paymentRepo, reservationRepo, mail } = setup();
      paymentRepo.findOne.mockResolvedValue(vietqrPayment());
      // A resent webhook claimed it a moment earlier.
      paymentRepo.update.mockResolvedValueOnce({ affected: 0 });

      expect(await service.handleSepayWebhook(auth, transfer())).toEqual({
        success: true,
      });
      expect(reservationRepo.findOne).not.toHaveBeenCalled();
      expect(mail.sendTicketConfirmation).not.toHaveBeenCalled();
    });

    it('does not book a hold the expiry job ended at the same instant', async () => {
      const { service, paymentRepo, reservationRepo, seatRepo } = setup();
      const payment = vietqrPayment({ reservationIds: [1] });
      paymentRepo.findOne.mockResolvedValue(payment);
      const r = holdReservation(1); // read as HOLD…
      reservationRepo.findOne.mockResolvedValue(r);
      // …but the conditional UPDATE finds it EXPIRED.
      reservationRepo.update.mockResolvedValueOnce({ affected: 0 });
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      try {
        await service.handleSepayWebhook(auth, transfer());
        expect(r.status).toBe('HOLD');
        expect(seatRepo.update).not.toHaveBeenCalled();
        expect(payment.status).toBe('REFUND_REQUIRED');
      } finally {
        log.mockRestore();
      }
    });
  });
  describe('payments a stopped server left in PROCESSING', () => {
    it('books what is still held and marks it SUCCESS', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      paymentRepo.find.mockResolvedValue([
        pendingPayment({ id: 9, status: 'PROCESSING', reservationIds: [1] }),
      ]);
      const r = holdReservation(1);
      reservationRepo.findOne.mockResolvedValue(r);
      reservationRepo.find.mockImplementation(async () => [r]);

      expect(await service.recoverStuck()).toBe(1);
      expect(r.status).toBe('CONFIRMED');
      expect(paymentRepo.update).toHaveBeenLastCalledWith(
        { id: 9, status: 'PROCESSING' },
        { status: 'SUCCESS' },
      );
    });

    it('flags a refund when a ticket was lost meanwhile', async () => {
      const { service, paymentRepo, reservationRepo } = setup();
      paymentRepo.find.mockResolvedValue([
        pendingPayment({ id: 9, status: 'PROCESSING', reservationIds: [1, 2] }),
      ]);
      const ok = holdReservation(1, { status: 'CONFIRMED' });
      const lost = holdReservation(2, { status: 'EXPIRED' });
      reservationRepo.findOne.mockImplementation(
        async ({ where }) => ({ 1: ok, 2: lost })[where.id],
      );
      reservationRepo.find.mockResolvedValue([ok, lost]);

      await service.recoverStuck();
      expect(paymentRepo.update).toHaveBeenCalledWith(
        { id: 9, status: 'PROCESSING' },
        { status: 'REFUND_REQUIRED', responseCode: 'CONFIRMED:1/2' },
      );
    });
  });
  describe('telling the buyer about a refund', () => {
    const flagged = (over: Row = {}) =>
      pendingPayment({
        id: 7,
        status: 'REFUND_REQUIRED',
        responseCode: 'CONFIRMED:1/2',
        reservationIds: [1, 2],
        ...over,
      });

    it('emails how much comes back; older card and wallet orders need no account', async () => {
      const { service, reservationRepo, paymentRepo, mail } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, { status: 'CONFIRMED' }),
        holdReservation(2, { status: 'EXPIRED' }),
      ]);

      // Orders paid by VNPay / MoMo before VietQR became the only method.
      expect(
        await service.notifyRefund(flagged({ provider: 'VNPAY' }) as any),
      ).toBeNull();

      const sent = mail.sendRefundNotice.mock.calls[0][0];
      expect(sent).toMatchObject({
        to: 'buyer@example.com',
        orderId: 'VTX1',
        due: 100000,
        paid: 200000,
        partly: true,
        lostTickets: ['VIP · A2'],
      });
      expect(sent.accountLink).toBeUndefined();
      expect(paymentRepo.update).toHaveBeenCalledWith(7, {
        refundNotifiedAt: expect.any(Date),
      });
    });

    it('gives a VietQR buyer a one-time link, storing only its hash', async () => {
      const { service, reservationRepo, paymentRepo, mail } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, {
          status: 'EXPIRED',
          user: null,
          guestEmail: 'g@example.com',
        }),
      ]);
      const token = await service.notifyRefund(
        flagged({
          provider: 'VIETQR',
          user: null,
          reservationIds: [1],
          amount: 100000,
          responseCode: 'CONFIRMED:0/1',
        }) as any,
      );

      expect(token).toMatch(/^[0-9a-f]{48}$/);
      expect(mail.sendRefundNotice.mock.calls[0][0]).toMatchObject({
        to: 'g@example.com',
        due: 100000,
        accountLink: expect.stringContaining(`/refund/${token}`),
      });
      expect(paymentRepo.update).toHaveBeenCalledWith(7, {
        refundNotifiedAt: expect.any(Date),
        refundTokenHash: hashRefundToken(token!),
      });
    });

    it('sends no new link once the VietQR buyer has given an account', async () => {
      const { service, reservationRepo, paymentRepo, mail } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, { status: 'EXPIRED' }),
      ]);
      const token = await service.notifyRefund(
        flagged({
          provider: 'VIETQR',
          reservationIds: [1],
          responseCode: 'CONFIRMED:0/1',
          refundInfoAt: new Date(),
        }) as any,
      );

      expect(token).toBeNull();
      expect(
        mail.sendRefundNotice.mock.calls[0][0].accountLink,
      ).toBeUndefined();
      expect(paymentRepo.update).toHaveBeenCalledWith(7, {
        refundNotifiedAt: expect.any(Date),
      });
    });

    it('previews the email without sending it or making a link', async () => {
      const { service, reservationRepo, paymentRepo, mail } = setup();
      paymentRepo.findOne.mockResolvedValue(
        flagged({
          provider: 'VIETQR',
          reservationIds: [1],
          responseCode: 'CONFIRMED:0/1',
        }),
      );
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, { status: 'EXPIRED' }),
      ]);

      const preview = await service.previewRefundNotice(7);

      expect(preview).toMatchObject({
        to: 'buyer@example.com',
        subject: 'Hoàn tiền đơn VTX1',
        newLink: true,
      });
      expect(mail.renderRefundNotice.mock.calls[0][0]).toMatchObject({
        due: 200000,
        accountLink: expect.stringContaining('/refund/'),
      });
      expect(mail.sendRefundNotice).not.toHaveBeenCalled();
      expect(paymentRepo.update).not.toHaveBeenCalled();
    });

    it('takes the account once, normalised, and refuses bad input', async () => {
      const { service, paymentRepo } = setup();
      paymentRepo.findOne.mockResolvedValue(
        flagged({ provider: 'VIETQR', refundTokenHash: hashRefundToken('t') }),
      );

      await expect(
        service.submitRefundAccount('t', {
          bankBin: '000000',
          accountNo: '0123456789',
          accountName: 'A B',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.submitRefundAccount('t', {
          bankBin: '970436',
          accountNo: '12ab',
          accountName: 'A B',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const res = await service.submitRefundAccount('t', {
        bankBin: '970436',
        accountNo: '0123 456 789',
        accountName: 'Trần Gia Đức',
      });
      expect(res.accountName).toBe('TRAN GIA DUC');
      expect(paymentRepo.update).toHaveBeenCalledWith(
        { id: 7, refundTokenHash: hashRefundToken('t') },
        expect.objectContaining({
          refundBankBin: '970436',
          refundAccountNo: '0123456789',
          refundTokenHash: null,
        }),
      );
    });

    it('refuses a link that was used or never existed', async () => {
      const { service, paymentRepo } = setup();
      paymentRepo.findOne.mockResolvedValue(null);
      await expect(service.getRefundRequest('nope')).rejects.toMatchObject({
        status: 410,
      });
    });
  });
});
