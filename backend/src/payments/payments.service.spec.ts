import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { hashRefundToken } from './refunds';

type Row = Record<string, any>;

function repo() {
  return {
    find: jest.fn(),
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
  const vnpay = {
    createPaymentUrl: jest.fn(() => 'https://vnpay/pay'),
    verifyIpn: jest.fn(),
    verifyReturnUrl: jest.fn(),
  };
  const momo = {
    createPayment: jest.fn(async () => ({ payUrl: 'https://momo/pay' })),
    verifySignature: jest.fn(),
  };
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
    vnpay as any,
    momo as any,
    mail as any,
  );
  return {
    service,
    reservationRepo,
    seatRepo,
    paymentRepo,
    gateway,
    vnpay,
    momo,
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
  provider: 'VNPAY',
  amount: 200000,
  status: 'PENDING',
  reservationIds: [1, 2],
  user: { id: 1 },
  ...over,
});

const okIpn = (over: Row = {}) => ({
  isValid: true,
  responseCode: '00',
  txnRef: 'VTX1',
  amount: 200000,
  transactionNo: 'T1',
  bankCode: 'NCB',
  bankTranNo: 'B1',
  cardType: 'ATM',
  payDate: '20261114120000',
  ...over,
});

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
      pendingPayment({ orderId: ORDER, provider: 'VIETQR', ...over });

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

  describe('creating a payment', () => {
    it('charges the sum of the ticket prices and records a PENDING payment', async () => {
      const { service, reservationRepo, paymentRepo, vnpay } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1),
        holdReservation(2),
      ]);
      paymentRepo.find.mockResolvedValue([]);

      const res = await service.createVnpayPaymentUrl(
        [1, 2],
        { userId: 1 },
        '1.2.3.4',
      );

      expect(res.paymentUrl).toBe('https://vnpay/pay');
      expect(vnpay.createPaymentUrl).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 200000, orderId: res.orderId }),
      );
      expect(paymentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: res.orderId,
          amount: 200000,
          status: 'PENDING',
          provider: 'VNPAY',
        }),
      );
    });

    it('refuses when a reservation id does not exist', async () => {
      const { service, reservationRepo } = setup();
      reservationRepo.find.mockResolvedValue([holdReservation(1)]);
      await expect(
        service.createVnpayPaymentUrl([1, 2], { userId: 1 }, ''),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("refuses to pay for someone else's reservation", async () => {
      const { service, reservationRepo, paymentRepo } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, { user: { id: 99 } }),
      ]);
      await expect(
        service.createVnpayPaymentUrl([1], { userId: 1 }, ''),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });

    it('refuses reservations that are no longer on hold', async () => {
      const { service, reservationRepo } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, { status: 'EXPIRED' }),
      ]);
      await expect(
        service.createVnpayPaymentUrl([1], { userId: 1 }, ''),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('cancels an earlier pending payment for the same seats (no double charge)', async () => {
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

      await service.createMomoPaymentUrl([1, 2], { userId: 1 });

      expect(stale.status).toBe('CANCELLED');
      expect(unrelated.status).toBe('PENDING');
    });
  });

  describe('VietQR flag', () => {
    it('is off unless VIETQR_MANUAL_CONFIRM is exactly "true"', () => {
      const { service } = setup();
      delete process.env.VIETQR_MANUAL_CONFIRM;
      expect(service.isVietQREnabled()).toBe(false);
      process.env.VIETQR_MANUAL_CONFIRM = '1';
      expect(service.isVietQREnabled()).toBe(false);
      process.env.VIETQR_MANUAL_CONFIRM = 'true';
      expect(service.isVietQREnabled()).toBe(true);
    });

    it('blocks creating and confirming VietQR orders when off', async () => {
      const { service, reservationRepo, paymentRepo } = setup();
      delete process.env.VIETQR_MANUAL_CONFIRM;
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
        pendingPayment({ provider: 'VIETQR', reservationIds: [1] }),
      );
      reservationRepo.findOne.mockResolvedValue(holdReservation(1));

      const res = await service.confirmVietQR('VTX1', { userId: 1 });

      expect(res.success).toBe(true);
      expect(paymentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'SUCCESS' }),
      );
    });

    it("won't confirm a VNPay order through the VietQR endpoint", async () => {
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

  describe('VNPay IPN', () => {
    it('rejects an invalid signature without touching the database', async () => {
      const { service, vnpay, paymentRepo } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn({ isValid: false }));
      expect(await service.handleVnpayIpn({})).toEqual({
        RspCode: '97',
        Message: 'Invalid signature',
      });
      expect(paymentRepo.findOne).not.toHaveBeenCalled();
    });

    it('answers 01 for an unknown order', async () => {
      const { service, vnpay, paymentRepo } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      paymentRepo.findOne.mockResolvedValue(null);
      expect((await service.handleVnpayIpn({})).RspCode).toBe('01');
    });

    it('answers 02 and changes nothing for an order already processed (retry-safe)', async () => {
      const { service, vnpay, paymentRepo } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ status: 'SUCCESS' }),
      );
      expect((await service.handleVnpayIpn({})).RspCode).toBe('02');
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });

    it('answers 04 when the paid amount differs from what we charged', async () => {
      const { service, vnpay, paymentRepo } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn({ amount: 1000 }));
      paymentRepo.findOne.mockResolvedValue(pendingPayment());
      expect((await service.handleVnpayIpn({})).RspCode).toBe('04');
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });

    it('on success marks the payment paid, books the seats and emails the tickets', async () => {
      const {
        service,
        vnpay,
        paymentRepo,
        reservationRepo,
        seatRepo,
        gateway,
        mail,
      } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      const payment = pendingPayment();
      paymentRepo.findOne.mockResolvedValue(payment);
      const r1 = holdReservation(1);
      const r2 = holdReservation(2);
      reservationRepo.findOne.mockImplementation(
        async ({ where }) => ({ 1: r1, 2: r2 })[where.id],
      );

      expect(await service.handleVnpayIpn({})).toEqual({
        RspCode: '00',
        Message: 'Confirm Success',
      });

      expect(payment.status).toBe('SUCCESS');
      expect(payment.vnpTransactionNo).toBe('T1');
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
          orderId: 'VTX1',
          totalAmount: 200000,
        }),
      );
      expect(mail.sendTicketConfirmation.mock.calls[0][0].tickets).toHaveLength(
        2,
      );
    });

    it('skips reservations that expired before the payment landed', async () => {
      const { service, vnpay, paymentRepo, reservationRepo, mail } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ reservationIds: [1] }),
      );
      const expired = holdReservation(1, { status: 'EXPIRED' });
      reservationRepo.findOne.mockResolvedValue(expired);

      await service.handleVnpayIpn({});

      expect(expired.status).toBe('EXPIRED');
      expect(mail.sendTicketConfirmation).not.toHaveBeenCalled();
    });

    it('marks the payment FAILED on a non-00 response and books nothing', async () => {
      const { service, vnpay, paymentRepo, reservationRepo } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn({ responseCode: '24' }));
      const payment = pendingPayment();
      paymentRepo.findOne.mockResolvedValue(payment);

      expect((await service.handleVnpayIpn({})).RspCode).toBe('00');
      expect(payment.status).toBe('FAILED');
      expect(reservationRepo.findOne).not.toHaveBeenCalled();
    });

    it('emails guest buyers at their checkout address', async () => {
      const { service, vnpay, paymentRepo, reservationRepo, mail } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ user: null, reservationIds: [1] }),
      );
      reservationRepo.findOne.mockResolvedValue(
        holdReservation(1, {
          user: null,
          guestEmail: 'guest@example.com',
          guestToken: 't',
        }),
      );

      await service.handleVnpayIpn({});

      expect(mail.sendTicketConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'guest@example.com' }),
      );
    });

    it('a failing confirmation email neither fails the payment nor goes unhandled', async () => {
      const { service, vnpay, paymentRepo, reservationRepo, mail } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ reservationIds: [1] }),
      );
      reservationRepo.findOne.mockResolvedValue(holdReservation(1));
      mail.sendTicketConfirmation.mockRejectedValueOnce(new Error('QR failed'));
      const errorLog = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);

      try {
        expect((await service.handleVnpayIpn({})).RspCode).toBe('00');
        await new Promise((r) => setImmediate(r));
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
      const { service, vnpay, paymentRepo, reservationRepo, mail } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ reservationIds: [1] }),
      );
      const r = holdReservation(1);
      r.ticket.event.startTime = new Date('2026-12-12T12:00:00Z'); // 19:00 in Hanoi
      reservationRepo.findOne.mockResolvedValue(r);

      await service.handleVnpayIpn({});

      const sent = mail.sendTicketConfirmation.mock.calls[0][0] as {
        tickets: { eventDate: string }[];
      };
      expect(sent.tickets[0].eventDate).toContain('19:00');
    });
  });

  describe('MoMo IPN', () => {
    const params = {
      orderId: 'VTX1',
      amount: '200000',
      resultCode: '0',
      transId: 'M1',
    };

    it('rejects an invalid signature', async () => {
      const { service, momo, paymentRepo } = setup();
      momo.verifySignature.mockReturnValue(false);
      expect((await service.handleMomoIpn(params)).resultCode).toBe(97);
      expect(paymentRepo.findOne).not.toHaveBeenCalled();
    });

    it('rejects an amount mismatch', async () => {
      const { service, momo, paymentRepo } = setup();
      momo.verifySignature.mockReturnValue(true);
      paymentRepo.findOne.mockResolvedValue(pendingPayment());
      expect(
        (await service.handleMomoIpn({ ...params, amount: '1' })).resultCode,
      ).toBe(21);
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });

    it('confirms the reservations on resultCode 0', async () => {
      const { service, momo, paymentRepo, reservationRepo } = setup();
      momo.verifySignature.mockReturnValue(true);
      const payment = pendingPayment({ provider: 'MOMO', reservationIds: [1] });
      paymentRepo.findOne.mockResolvedValue(payment);
      const r = holdReservation(1);
      reservationRepo.findOne.mockResolvedValue(r);

      expect((await service.handleMomoIpn(params)).resultCode).toBe(0);
      expect(payment.status).toBe('SUCCESS');
      expect(r.status).toBe('CONFIRMED');
    });

    it('is idempotent for an order already processed', async () => {
      const { service, momo, paymentRepo } = setup();
      momo.verifySignature.mockReturnValue(true);
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ status: 'SUCCESS' }),
      );
      expect(await service.handleMomoIpn(params)).toEqual({
        resultCode: 0,
        message: 'Already processed',
      });
      expect(paymentRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('races and late or repeated payments', () => {
    it('accepts the amount as Postgres returns a bigint (a string)', async () => {
      const { service, vnpay, paymentRepo, reservationRepo } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      const payment = pendingPayment({ amount: '200000' });
      paymentRepo.findOne.mockResolvedValue(payment);
      reservationRepo.findOne.mockImplementation(async ({ where }) =>
        holdReservation(where.id),
      );

      expect((await service.handleVnpayIpn({})).RspCode).toBe('00');
      expect(payment.status).toBe('SUCCESS');
    });

    it('books seats still held when the buyer pays an order they had switched away from', async () => {
      const { service, vnpay, paymentRepo, reservationRepo } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      const payment = pendingPayment({
        status: 'CANCELLED',
        reservationIds: [1],
      });
      paymentRepo.findOne.mockResolvedValue(payment);
      const r = holdReservation(1);
      reservationRepo.findOne.mockResolvedValue(r);

      await service.handleVnpayIpn({});

      expect(r.status).toBe('CONFIRMED');
      expect(payment.status).toBe('SUCCESS');
    });

    it('flags a refund when a second payment arrives for tickets already paid', async () => {
      const { service, momo, paymentRepo, reservationRepo } = setup();
      momo.verifySignature.mockReturnValue(true);
      const payment = pendingPayment({
        provider: 'MOMO',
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
        await service.handleMomoIpn({
          orderId: 'VTX1',
          amount: '100000',
          resultCode: '0',
          transId: 'M1',
        });
        expect(payment.status).toBe('REFUND_REQUIRED');
        expect(log).toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
    });

    it('lets only one of two simultaneous deliveries settle the payment', async () => {
      const { service, vnpay, paymentRepo, reservationRepo, mail } = setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      paymentRepo.findOne.mockResolvedValue(pendingPayment());
      // The browser's return claimed it a moment earlier.
      paymentRepo.update.mockResolvedValueOnce({ affected: 0 });

      expect((await service.handleVnpayIpn({})).RspCode).toBe('00');
      expect(reservationRepo.findOne).not.toHaveBeenCalled();
      expect(mail.sendTicketConfirmation).not.toHaveBeenCalled();
    });

    it('does not book a hold the expiry job ended at the same instant', async () => {
      const { service, vnpay, paymentRepo, reservationRepo, seatRepo } =
        setup();
      vnpay.verifyIpn.mockReturnValue(okIpn());
      const payment = pendingPayment({ reservationIds: [1] });
      paymentRepo.findOne.mockResolvedValue(payment);
      const r = holdReservation(1); // read as HOLD…
      reservationRepo.findOne.mockResolvedValue(r);
      // …but the conditional UPDATE finds it EXPIRED.
      reservationRepo.update.mockResolvedValueOnce({ affected: 0 });
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      try {
        await service.handleVnpayIpn({});
        expect(r.status).toBe('HOLD');
        expect(seatRepo.update).not.toHaveBeenCalled();
        expect(payment.status).toBe('REFUND_REQUIRED');
      } finally {
        log.mockRestore();
      }
    });

    it('tells the buyer on the return page when the money came too late', async () => {
      const { service, vnpay, paymentRepo } = setup();
      vnpay.verifyReturnUrl.mockReturnValue({
        isValid: true,
        responseCode: '00',
      });
      paymentRepo.findOne.mockResolvedValue(
        pendingPayment({ status: 'REFUND_REQUIRED' }),
      );
      const res = await service.handleVnpayReturn({
        vnp_TxnRef: 'VTX1',
        vnp_Amount: '20000000',
      });
      expect(res.success).toBe(false);
      expect(res.message).toContain('hoàn tiền');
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

    it('emails how much comes back; card and wallet payments need no account', async () => {
      const { service, reservationRepo, paymentRepo, mail } = setup();
      reservationRepo.find.mockResolvedValue([
        holdReservation(1, { status: 'CONFIRMED' }),
        holdReservation(2, { status: 'EXPIRED' }),
      ]);

      expect(await service.notifyRefund(flagged() as any)).toBeNull();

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
