import {
  Injectable,
  NotFoundException,
  BadRequestException,
  GoneException,
  ForbiddenException,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { signaturesMatch } from './signature.util';
import {
  REFUND_BANKS,
  hashRefundToken,
  newRefundToken,
  normaliseAccountName,
  refundDue,
} from './refunds';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, LessThan } from 'typeorm';
import * as crypto from 'crypto';

import { Reservation } from '../reservations/entities/reservation.entity';
import { Seat } from '../tickets/entities/seat.entity';
import { Payment } from './entities/payment.entity';
import { TicketGateway } from '../websocket/gateways/ticket.gateway';
import { VnpayService } from './vnpay.service';
import { MomoService } from './momo.service';
import { MailService, RefundNoticeData } from '../mail/mail.service';
import {
  Requester,
  ownsReservation,
} from '../reservations/reservation-ownership.util';

/** Payment states a gateway's "paid" message must not process again. */
const DONE = ['SUCCESS', 'REFUND_REQUIRED', 'PROCESSING'];
/** Payment states a "paid" message may settle (see settlePaid). */
const CLAIMABLE = ['PENDING', 'CANCELLED', 'FAILED'];
/** A payment PROCESSING this long was left behind by a stopped server. */
const STUCK_MS = 5 * 60_000;
const RECOVER_EVERY_MS = 2 * 60_000;
const PAID_TOO_LATE =
  'Đã nhận thanh toán nhưng vé không còn được giữ cho bạn (hết thời gian giữ vé). Vietix sẽ hoàn tiền, vui lòng liên hệ nếu cần hỗ trợ.';

/** A webhook field as text; anything that is not a string or number is empty. */
const str = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '';

@Injectable()
export class PaymentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PaymentsService.name);
  private recovery?: NodeJS.Timeout;

  constructor(
    @InjectRepository(Reservation)
    private reservationRepository: Repository<Reservation>,

    @InjectRepository(Seat)
    private seatRepository: Repository<Seat>,

    @InjectRepository(Payment)
    private paymentRepository: Repository<Payment>,

    private ticketGateway: TicketGateway,
    private vnpayService: VnpayService,
    private momoService: MomoService,
    private mailService: MailService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.recovery = setInterval(
      () => void this.recoverStuck(),
      RECOVER_EVERY_MS,
    );
    this.recovery.unref();
    void this.recoverStuck();
  }

  onModuleDestroy() {
    if (this.recovery) clearInterval(this.recovery);
  }

  /**
   * Finishes payments a stopped server left in PROCESSING: the gateway said
   * they were paid, but the seats were only partly booked or the final
   * status never written. The money is in, so whatever is still held is
   * booked; if anything is not CONFIRMED in the end, a refund is flagged.
   */
  async recoverStuck(): Promise<number> {
    try {
      const stuck = await this.paymentRepository.find({
        where: {
          status: 'PROCESSING',
          updatedAt: LessThan(new Date(Date.now() - STUCK_MS)),
        },
        relations: ['user'],
        take: 50,
      });
      for (const payment of stuck) {
        await this.confirmReservations(
          payment.reservationIds,
          payment.user?.id,
          payment,
        );
        const ids = payment.reservationIds.map(Number);
        const rows = await this.reservationRepository.find({
          where: { id: In(ids) },
        });
        const confirmed = rows.filter((r) => r.status === 'CONFIRMED').length;
        const done = confirmed === ids.length;
        await this.paymentRepository.update(
          { id: payment.id, status: 'PROCESSING' },
          done
            ? { status: 'SUCCESS' }
            : {
                status: 'REFUND_REQUIRED',
                responseCode: `CONFIRMED:${confirmed}/${ids.length}`,
              },
        );
        this.logger.warn(
          `Recovered ${payment.provider} ${payment.orderId} stuck in PROCESSING: ${done ? 'SUCCESS' : 'REFUND_REQUIRED'}`,
        );
        if (!done) {
          payment.status = 'REFUND_REQUIRED';
          payment.responseCode = `CONFIRMED:${confirmed}/${ids.length}`;
          this.notifyRefundLater(payment);
        }
      }
      return stuck.length;
    } catch (err) {
      this.logger.error('Recovering stuck payments failed', err as Error);
      return 0;
    }
  }

  // ── Refunds ───────────────────────────────────────────────────────────────

  /** Not awaited by the payment flow; a failure is logged, never thrown. */
  private notifyRefundLater(payment: Payment) {
    this.notifyRefund(payment).catch((err) =>
      this.logger.error(
        `Refund email for ${payment.orderId} failed`,
        err as Error,
      ),
    );
  }

  /**
   * Emails the buyer that (part of) their money comes back, how much, and
   * when. A VietQR payment gets a one-time link to give the account to
   * send it to; its raw token is returned (only its hash is stored).
   */
  async notifyRefund(payment: Payment): Promise<string | null> {
    const notice = await this.refundNotice(payment);
    if (!notice) return null;
    const token = notice.needsLink ? newRefundToken() : null;

    await this.paymentRepository.update(payment.id, {
      refundNotifiedAt: new Date(),
      ...(token ? { refundTokenHash: hashRefundToken(token) } : {}),
    });
    await this.mailService.sendRefundNotice(
      this.withLink(notice.data, token && `${this.frontend()}/refund/${token}`),
    );
    return token;
  }

  private frontend() {
    return process.env.FRONTEND_URL || 'http://localhost:3001';
  }

  /** The ETA line depends on whether the buyer still has to give an account. */
  private withLink(
    data: Omit<RefundNoticeData, 'eta' | 'accountLink'>,
    link: string | null,
  ): RefundNoticeData {
    return {
      ...data,
      eta: link
        ? 'trong 3 ngày làm việc kể từ khi bạn gửi số tài khoản'
        : data.provider === 'VIETQR'
          ? 'trong 3 ngày làm việc, về tài khoản bạn đã gửi'
          : 'thường từ 3 đến 7 ngày làm việc, tuỳ ngân hàng hoặc ví',
      accountLink: link ?? undefined,
    };
  }

  /**
   * What the refund email says, without sending it or touching the payment.
   * needsLink: a VietQR buyer who has not given an account yet gets a new
   * one-time link; once one is given, no new link, so a resent email
   * cannot let anyone replace it. Null when there is no one to email.
   */
  private async refundNotice(payment: Payment) {
    const ids = payment.reservationIds.map(Number);
    const reservations = await this.reservationRepository.find({
      where: { id: In(ids) },
      relations: ['ticket', 'ticket.event', 'seat', 'user'],
    });
    const to =
      payment.user?.email ??
      reservations.find((r) => r.user?.email)?.user?.email ??
      reservations.find((r) => r.guestEmail)?.guestEmail;
    if (!to) {
      this.logger.warn(`Refund ${payment.orderId}: no email to notify`);
      return null;
    }

    const { due, booked } = refundDue(
      Number(payment.amount),
      payment.responseCode,
      reservations.map((r) => ({ status: r.status, price: r.ticket.price })),
    );
    const lost = booked
      ? reservations.filter((r) => r.status !== 'CONFIRMED')
      : reservations;
    const data = {
      to,
      orderId: payment.orderId,
      provider: payment.provider,
      eventTitle: reservations[0]?.ticket?.event?.title ?? 'Sự kiện',
      lostTickets: lost.map(
        (r) => `${r.ticket?.type ?? 'Vé'}${r.seat ? ` · ${r.seat.label}` : ''}`,
      ),
      due,
      paid: Number(payment.amount),
      partly: !!booked,
    };
    const needsLink = payment.provider === 'VIETQR' && !payment.refundInfoAt;
    return { data, needsLink };
  }

  private async refundToNotify(paymentId: number) {
    const payment = await this.paymentRepository.findOne({
      where: { id: paymentId, status: 'REFUND_REQUIRED' },
      relations: ['user'],
    });
    if (!payment) {
      throw new NotFoundException('Không có khoản cần hoàn tiền này.');
    }
    return payment;
  }

  /**
   * For the admin: the email as it would go out now. A VietQR link is made
   * only when sending, so the preview shows a placeholder in its place.
   */
  async previewRefundNotice(paymentId: number) {
    const payment = await this.refundToNotify(paymentId);
    const notice = await this.refundNotice(payment);
    if (!notice) {
      throw new BadRequestException('Đơn này không có email để gửi.');
    }
    const { subject, html } = this.mailService.renderRefundNotice(
      this.withLink(
        notice.data,
        notice.needsLink ? `${this.frontend()}/refund/…` : null,
      ),
    );
    return { to: notice.data.to, subject, html, newLink: notice.needsLink };
  }

  /** For the admin: email the buyer again, awaiting the send. */
  async resendRefundNotice(paymentId: number) {
    const payment = await this.refundToNotify(paymentId);
    await this.notifyRefund(payment);
    return { message: 'Đã gửi lại email cho khách.' };
  }

  private async findByRefundToken(token: string) {
    const payment = await this.paymentRepository.findOne({
      where: {
        refundTokenHash: hashRefundToken(token),
        status: 'REFUND_REQUIRED',
      },
    });
    if (!payment) {
      throw new GoneException(
        'Liên kết không hợp lệ, đã được sử dụng hoặc khoản này đã được hoàn.',
      );
    }
    return payment;
  }

  /** What the buyer's refund page shows before they give an account. */
  async getRefundRequest(token: string) {
    const payment = await this.findByRefundToken(token);
    const reservations = await this.reservationRepository.find({
      where: { id: In(payment.reservationIds.map(Number)) },
      relations: ['ticket', 'ticket.event'],
    });
    const { due } = refundDue(
      Number(payment.amount),
      payment.responseCode,
      reservations.map((r) => ({ status: r.status, price: r.ticket.price })),
    );
    return {
      orderId: payment.orderId,
      due,
      eventTitle: reservations[0]?.ticket?.event?.title ?? null,
      banks: REFUND_BANKS,
    };
  }

  /** The buyer's account for a VietQR refund. The link then stops working. */
  async submitRefundAccount(
    token: string,
    body: { bankBin: string; accountNo: string; accountName: string },
  ) {
    const payment = await this.findByRefundToken(token);
    if (!REFUND_BANKS.some((b) => b.bin === body.bankBin)) {
      throw new BadRequestException('Vui lòng chọn ngân hàng.');
    }
    const accountNo = body.accountNo.replace(/[\s.-]/g, '');
    if (!/^\d{6,19}$/.test(accountNo)) {
      throw new BadRequestException('Số tài khoản gồm 6 đến 19 chữ số.');
    }
    const accountName = normaliseAccountName(body.accountName);
    if (!accountName) {
      throw new BadRequestException('Vui lòng nhập tên chủ tài khoản.');
    }
    const saved = await this.paymentRepository.update(
      { id: payment.id, refundTokenHash: payment.refundTokenHash! },
      {
        refundBankBin: body.bankBin,
        refundAccountNo: accountNo,
        refundAccountName: accountName,
        refundInfoAt: new Date(),
        refundTokenHash: null,
      },
    );
    if (!saved.affected) {
      throw new GoneException('Liên kết đã được sử dụng.');
    }
    return { orderId: payment.orderId, accountName };
  }

  private generateConfirmationCode(): string {
    const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
    return `VTX-${Date.now().toString(36).toUpperCase()}-${rand}`;
  }

  // Kiểm tra reservations hợp lệ + tạo bản ghi Payment PENDING, trả về { payment, count }
  private async validateAndCreatePayment(
    reservationIds: number[],
    requester: Requester,
    provider: string,
    orderId: string,
  ) {
    const reservations = await this.reservationRepository.find({
      where: { id: In(reservationIds) },
      relations: ['ticket', 'ticket.event', 'user'],
    });

    if (reservations.length !== reservationIds.length) {
      throw new NotFoundException('Một hoặc nhiều đơn đặt vé không tồn tại.');
    }

    for (const r of reservations) {
      if (!ownsReservation(r, requester)) {
        throw new ForbiddenException('Đơn đặt vé không thuộc về bạn.');
      }
      if (r.status !== 'HOLD') {
        throw new BadRequestException(
          `Đơn đặt vé #${r.id} đã được xử lý hoặc hết hạn.`,
        );
      }
    }

    const totalAmount = reservations.reduce(
      (sum, r) => sum + r.ticket.price,
      0,
    );

    // Supersede any earlier PENDING payment covering the same reservations
    // (e.g. user started VNPay then switched to MoMo). Only the newest payment
    // stays live, so completing an abandoned gateway session can't double-charge:
    // the stale payment is CANCELLED and the confirm handlers ignore it.
    // Scoped by reservation-id overlap rather than by user — ownership of
    // those ids was already verified above, guest or not.
    const idSet = new Set(reservationIds);
    const pendings = await this.paymentRepository.find({
      where: { status: 'PENDING' },
    });
    const stale = pendings.filter((p) =>
      p.reservationIds.some((rid) => idSet.has(Number(rid))),
    );
    if (stale.length) {
      for (const p of stale) p.status = 'CANCELLED';
      await this.paymentRepository.save(stale);
    }

    const payment = this.paymentRepository.create({
      orderId,
      provider,
      amount: totalAmount,
      status: 'PENDING',
      reservationIds,
      user: requester.userId ? { id: requester.userId } : null,
    });
    await this.paymentRepository.save(payment);

    return { totalAmount, count: reservations.length };
  }

  async createVnpayPaymentUrl(
    reservationIds: number[],
    requester: Requester,
    ipAddr: string,
  ) {
    const orderId = `VTX${Date.now()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const { totalAmount, count } = await this.validateAndCreatePayment(
      reservationIds,
      requester,
      'VNPAY',
      orderId,
    );

    const paymentUrl = this.vnpayService.createPaymentUrl({
      orderId,
      amount: totalAmount,
      orderInfo: `Thanhtoan${count}ve_${orderId}`,
      ipAddr: ipAddr || '127.0.0.1',
    });

    return { paymentUrl, orderId };
  }

  async createMomoPaymentUrl(
    reservationIds: number[],
    requester: Requester,
    requestType?: string,
  ) {
    const orderId = `VTX${Date.now()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const { totalAmount, count } = await this.validateAndCreatePayment(
      reservationIds,
      requester,
      'MOMO',
      orderId,
    );

    const { payUrl } = await this.momoService.createPayment({
      orderId,
      amount: totalAmount,
      orderInfo: `Thanh toan ${count} ve su kien`,
      requestType,
    });

    return { paymentUrl: payUrl, orderId };
  }

  // ── VietQR ────────────────────────────────────────────────────────────────
  // The QR is a real Napas-247 transfer (img.vietqr.io). Two ways to learn the
  // money arrived:
  //  - SePay webhook (SEPAY_API_KEY set): SePay watches the bank account and
  //    POSTs each incoming transfer to /payments/vietqr/webhook. Production.
  //  - Manual confirm (VIETQR_MANUAL_CONFIRM=true): the buyer's own click
  //    marks the order paid. That hands out free tickets — local dev only.
  // With neither, VietQR is off entirely (creation too, or a buyer could pay
  // into an order nothing will ever confirm).
  isVietQRManual(): boolean {
    return process.env.VIETQR_MANUAL_CONFIRM === 'true';
  }

  isVietQRWebhookEnabled(): boolean {
    return !!process.env.SEPAY_API_KEY;
  }

  isVietQREnabled(): boolean {
    return this.isVietQRManual() || this.isVietQRWebhookEnabled();
  }

  private assertVietQREnabled() {
    if (!this.isVietQREnabled()) {
      throw new ForbiddenException('Phương thức VietQR hiện không khả dụng.');
    }
  }

  async createVietQR(reservationIds: number[], requester: Requester) {
    this.assertVietQREnabled();
    const orderId = `VTX${Date.now()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const { totalAmount } = await this.validateAndCreatePayment(
      reservationIds,
      requester,
      'VIETQR',
      orderId,
    );

    const bankId = process.env.VIETQR_BANK_ID || '970422'; // 970422 = MB Bank
    const accountNo = process.env.VIETQR_ACCOUNT_NO || '0123456789';
    const accountName = process.env.VIETQR_ACCOUNT_NAME || 'VIETIX DEMO';
    const qrUrl =
      `https://img.vietqr.io/image/${bankId}-${accountNo}-compact2.png` +
      `?amount=${totalAmount}` +
      `&addInfo=${encodeURIComponent(orderId)}` +
      `&accountName=${encodeURIComponent(accountName)}`;

    return {
      orderId,
      amount: totalAmount,
      qrUrl,
      bankId,
      accountNo,
      accountName,
    };
  }

  /** Lets the checkout page poll until the webhook has confirmed the order. */
  async getVietQRStatus(orderId: string, requester: Requester) {
    this.assertVietQREnabled();
    const payment = await this.paymentRepository.findOne({
      where: { orderId },
      relations: ['user'],
    });
    if (!payment || payment.provider !== 'VIETQR') {
      throw new NotFoundException('Không tìm thấy đơn thanh toán.');
    }
    await this.assertOwnsPayment(payment, requester);
    return {
      orderId,
      status: payment.status,
      reservationIds:
        payment.status === 'SUCCESS' ? payment.reservationIds : undefined,
    };
  }

  /**
   * SePay webhook: one call per bank transaction on the watched account.
   * Always answers {success: true} once the request is authentic, even when
   * the transfer matches no order: SePay only retries on transport errors,
   * and an unmatched transfer needs a human, not a retry. Deliveries can be
   * repeated (retries, manual resends), so everything here is idempotent.
   */
  async handleSepayWebhook(
    authorization: string | undefined,
    body: Record<string, unknown>,
  ) {
    const key = process.env.SEPAY_API_KEY;
    if (!key || !signaturesMatch(`Apikey ${key}`, authorization)) {
      throw new UnauthorizedException('Invalid webhook credentials');
    }

    const txId = str(body.id);
    const amount = Number(body.transferAmount);
    if (body.transferType !== 'in' || !Number.isFinite(amount) || amount <= 0) {
      return { success: true }; // outgoing money or not a transfer: ignore
    }

    // Banks keep the transfer note but may reformat it; order ids are
    // "VTX" + digits + 4 uppercase alphanumerics.
    const text =
      `${str(body.code)} ${str(body.content)} ${str(body.description)}`.toUpperCase();
    const orderId = text.match(/VTX\d{10,}[A-Z0-9]{4}/)?.[0];
    if (!orderId) {
      this.logger.warn(
        `SePay tx ${txId}: ${amount}đ with no order id in the note — check manually`,
      );
      return { success: true };
    }

    const payment = await this.paymentRepository.findOne({
      where: { orderId },
      relations: ['user'],
    });
    if (!payment || payment.provider !== 'VIETQR') {
      this.logger.warn(
        `SePay tx ${txId}: order ${orderId} not found — check manually`,
      );
      return { success: true };
    }
    if (DONE.includes(payment.status) || payment.vnpTransactionNo === txId) {
      return { success: true }; // duplicate delivery
    }
    if (amount < Number(payment.amount)) {
      this.logger.warn(
        `SePay tx ${txId}: ${amount}đ is less than the ${payment.amount}đ due for ${orderId}`,
      );
      payment.responseCode = `UNDERPAID:${amount}`;
      await this.paymentRepository.save(payment);
      return { success: true };
    }

    // Accepted even for an order the buyer superseded (e.g. switched to
    // VNPay): settlePaid books whatever is still on hold and flags a refund
    // for the rest.
    await this.settlePaid(payment, {
      vnpTransactionNo: txId,
      bankTranNo: str(body.referenceCode),
      bankCode: str(body.gateway),
      payDate: str(body.transactionDate),
    });
    return { success: true };
  }

  async confirmVietQR(orderId: string, requester: Requester) {
    if (!this.isVietQRManual()) {
      throw new ForbiddenException('Phương thức VietQR hiện không khả dụng.');
    }
    const payment = await this.paymentRepository.findOne({
      where: { orderId },
      relations: ['user'],
    });
    if (!payment) throw new NotFoundException('Không tìm thấy đơn thanh toán.');
    await this.assertOwnsPayment(payment, requester);
    if (payment.provider !== 'VIETQR') {
      throw new BadRequestException('Phương thức thanh toán không hợp lệ.');
    }
    if (payment.status === 'SUCCESS') {
      return {
        success: true,
        message: 'Đơn đã được thanh toán.',
        orderId,
        reservationIds: payment.reservationIds,
      };
    }
    if (payment.status !== 'PENDING') {
      throw new BadRequestException('Đơn thanh toán đã hết hạn hoặc bị hủy.');
    }

    const status = await this.settlePaid(payment, {});
    if (status === 'REFUND_REQUIRED') {
      throw new BadRequestException(PAID_TOO_LATE);
    }

    return {
      success: true,
      message: 'Thanh toán thành công!',
      orderId,
      amount: payment.amount,
      reservationIds: payment.reservationIds,
    };
  }

  // Payments don't carry a guestToken of their own — ownership of a guest
  // payment is derived from any one of its underlying reservations, which all
  // share the same guestToken from the checkout batch that created them.
  private async assertOwnsPayment(payment: Payment, requester: Requester) {
    if (payment.user) {
      if (payment.user.id !== requester.userId) {
        throw new ForbiddenException('Đơn thanh toán không thuộc về bạn.');
      }
      return;
    }
    const firstId = Number(payment.reservationIds[0]);
    const reservation = await this.reservationRepository.findOne({
      where: { id: firstId },
    });
    if (!reservation || !ownsReservation(reservation, requester)) {
      throw new ForbiddenException('Đơn thanh toán không thuộc về bạn.');
    }
  }

  async handleMomoIpn(momoParams: Record<string, string>) {
    const isValid = this.momoService.verifySignature(momoParams);
    if (!isValid) {
      return { resultCode: 97, message: 'Invalid signature' };
    }

    const payment = await this.paymentRepository.findOne({
      where: { orderId: momoParams.orderId },
      relations: ['user'],
    });
    if (!payment) {
      return { resultCode: 1, message: 'Order not found' };
    }
    if (DONE.includes(payment.status)) {
      return { resultCode: 0, message: 'Already processed' };
    }

    // Defense-in-depth: the amount MoMo confirms must match what we charged.
    if (Number(momoParams.amount) !== Number(payment.amount)) {
      return { resultCode: 21, message: 'Invalid amount' };
    }

    if (Number(momoParams.resultCode) === 0) {
      await this.settlePaid(payment, {
        vnpTransactionNo: momoParams.transId || '',
        responseCode: String(momoParams.resultCode),
      });
    } else if (payment.status === 'PENDING') {
      payment.vnpTransactionNo = momoParams.transId || '';
      payment.responseCode = String(momoParams.resultCode);
      payment.status = 'FAILED';
      await this.paymentRepository.save(payment);
    }

    return { resultCode: 0, message: 'Confirm Success' };
  }

  async handleMomoReturn(momoParams: Record<string, string>) {
    const isValid = this.momoService.verifySignature(momoParams);
    if (!isValid) {
      return { success: false, message: 'Chữ ký không hợp lệ.' };
    }

    const payment = await this.paymentRepository.findOne({
      where: { orderId: momoParams.orderId },
      relations: ['user'],
    });
    if (!payment) {
      return { success: false, message: 'Không tìm thấy đơn thanh toán.' };
    }

    if (Number(momoParams.resultCode) !== 0) {
      return {
        success: false,
        message: 'Thanh toán thất bại hoặc bị hủy.',
        responseCode: String(momoParams.resultCode),
      };
    }
    if (Number(momoParams.amount) !== Number(payment.amount)) {
      return { success: false, message: 'Số tiền thanh toán không khớp.' };
    }
    // The IPN usually got here first; if not, the return settles it.
    if (!DONE.includes(payment.status)) {
      await this.settlePaid(payment, {
        vnpTransactionNo: momoParams.transId || '',
        responseCode: String(momoParams.resultCode),
      });
    }
    return this.paidResult(payment);
  }

  async handleVnpayIpn(vnpParams: Record<string, string>) {
    const result = this.vnpayService.verifyIpn(vnpParams);

    if (!result.isValid) {
      return { RspCode: '97', Message: 'Invalid signature' };
    }

    const payment = await this.paymentRepository.findOne({
      where: { orderId: result.txnRef },
      relations: ['user'],
    });

    if (!payment) {
      return { RspCode: '01', Message: 'Order not found' };
    }

    if (DONE.includes(payment.status)) {
      return { RspCode: '02', Message: 'Order already confirmed' };
    }

    // amount is a bigint column: Postgres hands it back as a string.
    if (result.amount !== Number(payment.amount)) {
      return { RspCode: '04', Message: 'Invalid amount' };
    }

    const fields: Partial<Payment> = {
      vnpTransactionNo: result.transactionNo,
      bankCode: result.bankCode,
      bankTranNo: result.bankTranNo,
      cardType: result.cardType,
      payDate: result.payDate,
      responseCode: result.responseCode,
    };

    if (result.responseCode === '00') {
      await this.settlePaid(payment, fields);
    } else if (payment.status === 'PENDING') {
      Object.assign(payment, fields, { status: 'FAILED' });
      await this.paymentRepository.save(payment);
    }
    return { RspCode: '00', Message: 'Confirm Success' };
  }

  async handleVnpayReturn(vnpParams: Record<string, string>) {
    const result = this.vnpayService.verifyReturnUrl(vnpParams);

    if (!result.isValid) {
      return { success: false, message: 'Chữ ký không hợp lệ.' };
    }

    const orderId = vnpParams['vnp_TxnRef'];
    const payment = await this.paymentRepository.findOne({
      where: { orderId },
      relations: ['user'],
    });

    if (!payment) {
      return { success: false, message: 'Không tìm thấy đơn thanh toán.' };
    }

    if (result.responseCode !== '00') {
      return {
        success: false,
        message: 'Thanh toán thất bại hoặc bị hủy.',
        responseCode: result.responseCode,
      };
    }
    const paid = parseInt(vnpParams['vnp_Amount'] || '0', 10) / 100;
    if (paid !== Number(payment.amount)) {
      return { success: false, message: 'Số tiền thanh toán không khớp.' };
    }
    // The IPN usually got here first; if not, the return settles it.
    if (!DONE.includes(payment.status)) {
      await this.settlePaid(payment, {
        vnpTransactionNo: vnpParams['vnp_TransactionNo'] || '',
        bankCode: vnpParams['vnp_BankCode'] || '',
        responseCode: result.responseCode,
      });
    }
    return this.paidResult(payment);
  }

  /** What the return page shows once the gateway says the buyer paid. */
  private paidResult(payment: Payment) {
    if (payment.status === 'REFUND_REQUIRED') {
      return {
        success: false,
        status: payment.status,
        message: PAID_TOO_LATE,
        orderId: payment.orderId,
      };
    }
    return {
      success: true,
      message: 'Thanh toán thành công!',
      orderId: payment.orderId,
      amount: payment.amount,
      reservationIds: payment.reservationIds,
    };
  }

  /**
   * The gateway says the money for this payment arrived. Every provider ends
   * here, so they all behave the same:
   * - the payment is claimed in one conditional UPDATE, so two deliveries at
   *   once (IPN and the browser's return, a resent webhook) book it once;
   * - an order the buyer superseded by switching method is still honoured
   *   for whatever is on hold;
   * - tickets no longer on hold (the hold ran out, or another payment took
   *   them) are not booked, and the payment is flagged REFUND_REQUIRED so
   *   an admin returns the money instead of it silently disappearing.
   * Returns the final status, or null if another delivery is handling it.
   */
  private async settlePaid(
    payment: Payment,
    fields: Partial<Payment>,
  ): Promise<'SUCCESS' | 'REFUND_REQUIRED' | null> {
    const claim = await this.paymentRepository.update(
      { id: payment.id, status: In(CLAIMABLE) },
      { ...fields, status: 'PROCESSING' },
    );
    if (!claim.affected) return null;
    Object.assign(payment, fields);

    const confirmed = await this.confirmReservations(
      payment.reservationIds,
      payment.user?.id,
      payment,
    );
    const total = payment.reservationIds.length;
    if (confirmed === total) {
      payment.status = 'SUCCESS';
    } else {
      payment.status = 'REFUND_REQUIRED';
      payment.responseCode = `CONFIRMED:${confirmed}/${total}`;
      this.logger.error(
        `${payment.provider} ${payment.orderId}: paid, but only ${confirmed}/${total} ticket(s) were still held — refund needed`,
      );
    }
    await this.paymentRepository.save(payment);
    if (payment.status === 'REFUND_REQUIRED') this.notifyRefundLater(payment);
    return payment.status as 'SUCCESS' | 'REFUND_REQUIRED';
  }

  async getPaymentByOrderId(orderId: string) {
    const payment = await this.paymentRepository.findOne({
      where: { orderId },
      relations: ['user'],
    });
    if (!payment) throw new NotFoundException('Không tìm thấy đơn thanh toán.');
    return payment;
  }

  private async confirmReservations(
    reservationIds: number[],
    userId?: number,
    payment?: Payment,
  ) {
    const confirmed: Reservation[] = [];

    for (const id of reservationIds) {
      const reservation = await this.reservationRepository.findOne({
        where: { id },
        relations: ['ticket', 'ticket.event', 'seat', 'user'],
      });

      if (!reservation) continue;
      if (userId && reservation.user?.id !== userId) continue;
      if (reservation.status !== 'HOLD') continue;

      // Only if still HOLD at this instant: the expiry job may be ending the
      // same hold right now, and exactly one of the two must win.
      const code = this.generateConfirmationCode();
      const won = await this.reservationRepository.update(
        { id, status: 'HOLD' },
        { status: 'CONFIRMED', confirmationCode: code },
      );
      if (!won.affected) continue;
      reservation.status = 'CONFIRMED';
      reservation.confirmationCode = code;
      confirmed.push(reservation);

      if (reservation.seat) {
        reservation.seat.status = 'BOOKED';
        await this.seatRepository.update(reservation.seat.id, {
          status: 'BOOKED',
        });

        if (reservation.ticket.event?.id) {
          this.ticketGateway.emitSeatUpdate(
            String(reservation.ticket.event.id),
            reservation.ticket.id,
            reservation.seat.id,
            reservation.seat.status,
          );
        }
      }
    }

    if (confirmed.length > 0 && payment) {
      // Guests have no account to check tickets on later — email is the
      // only delivery channel, so the fallback here isn't optional for them.
      const userEmail = confirmed[0].user?.email ?? confirmed[0].guestEmail;
      if (userEmail) {
        const fmtDate = (d: Date | string): string => {
          try {
            return new Date(d).toLocaleDateString('vi-VN', {
              // The server runs in UTC (Render); without this a 19:00 show
              // was emailed as 12:00.
              timeZone: 'Asia/Ho_Chi_Minh',
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            });
          } catch {
            return String(d);
          }
        };

        // Not awaited: the payment response must not wait on SMTP. The catch
        // matters — an unhandled rejection (e.g. QR generation failing)
        // would terminate the Node process.
        void this.mailService
          .sendTicketConfirmation({
            to: userEmail,
            orderId: payment.orderId,
            totalAmount: Number(payment.amount),
            provider: payment.provider,
            tickets: confirmed.map((r) => ({
              confirmationCode: r.confirmationCode,
              eventTitle: r.ticket?.event?.title ?? 'Sự kiện',
              eventDate: fmtDate(r.ticket?.event?.startTime),
              eventLocation: r.ticket?.event?.location ?? '',
              ticketType: r.ticket?.type ?? '',
              seatLabel: r.seat?.label ?? null,
              price: Number(r.ticket?.price ?? 0),
            })),
          })
          .catch((err) =>
            this.logger.error('Failed to send confirmation email', err),
          );
      }
    }
    return confirmed.length;
  }
}
