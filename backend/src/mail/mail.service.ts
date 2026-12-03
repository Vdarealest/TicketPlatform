import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import * as QRCode from 'qrcode';

interface TicketInfo {
  confirmationCode: string;
  eventTitle: string;
  eventDate: string;
  eventLocation: string;
  ticketType: string;
  seatLabel: string | null;
  price: number;
}

interface ConfirmationEmailData {
  to: string;
  orderId: string;
  totalAmount: number;
  provider: string;
  tickets: TicketInfo[];
}

// VNPay and MoMo are no longer offered; their labels stay for older orders.
const PROVIDER_LABEL: Record<string, string> = {
  VNPAY: 'VNPay',
  MOMO: 'MoMo',
  VIETQR: 'VietQR',
};

export interface RefundNoticeData {
  to: string;
  orderId: string;
  provider: string;
  eventTitle: string;
  /** "Vé đứng", "VIP · A3"… for the tickets not booked. */
  lostTickets: string[];
  due: number;
  paid: number;
  /** Some tickets of the order were booked after all. */
  partly: boolean;
  /** When the money should arrive, in words. */
  eta: string;
  /** VietQR: the one-time link to give a bank account. */
  accountLink?: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  private readonly transporter: nodemailer.Transporter;
  private readonly from: string;

  constructor(private configService: ConfigService) {
    this.transporter = nodemailer.createTransport({
      host: configService.get<string>('MAIL_HOST') || 'smtp.gmail.com',
      port: parseInt(configService.get<string>('MAIL_PORT') || '587', 10),
      secure: false,
      auth: {
        user: configService.get<string>('MAIL_USER'),
        pass: configService.get<string>('MAIL_PASS'),
      },
    });
    this.from =
      configService.get<string>('MAIL_FROM') || 'Vietix <noreply@vietix.vn>';
  }

  async generateQrBase64(data: string): Promise<string> {
    return QRCode.toDataURL(data, {
      width: 200,
      margin: 1,
      color: { dark: '#1a1a2e', light: '#ffffff' },
    });
  }

  async generateQrBuffer(data: string): Promise<Buffer> {
    return QRCode.toBuffer(data, {
      width: 200,
      margin: 1,
      color: { dark: '#1a1a2e', light: '#ffffff' },
    });
  }

  async sendTicketConfirmation(data: ConfirmationEmailData): Promise<void> {
    const attachments: nodemailer.SendMailOptions['attachments'] = [];
    const qrHtmlParts: string[] = [];

    for (let i = 0; i < data.tickets.length; i++) {
      const t = data.tickets[i];
      const cid = `qr-${i}@vietix`;
      const qrBuffer = await this.generateQrBuffer(t.confirmationCode);

      attachments.push({
        filename: `qr-${t.confirmationCode}.png`,
        content: qrBuffer,
        cid,
      });

      qrHtmlParts.push(`
        <tr>
          <td style="padding:16px 0; border-bottom:1px solid #f0f0f5;">
            <table cellpadding="0" cellspacing="0" border="0" width="100%">
              <tr>
                <td style="vertical-align:top; padding-right:16px;">
                  <img src="cid:${cid}" width="120" height="120" alt="QR Code" style="display:block; border-radius:8px;"/>
                </td>
                <td style="vertical-align:top;">
                  <p style="margin:0 0 4px; font-size:15px; font-weight:700; color:#1a1a2e;">${t.eventTitle}</p>
                  <p style="margin:0 0 4px; font-size:13px; color:#6b7280;">
                    📅 ${t.eventDate}<br/>
                    📍 ${t.eventLocation}
                  </p>
                  <p style="margin:0 0 4px; font-size:13px; color:#374151;">
                    Hạng: <strong>${t.ticketType}</strong>${t.seatLabel ? ` · Ghế: <strong>${t.seatLabel}</strong>` : ''}
                  </p>
                  <p style="margin:0 0 4px; font-size:13px; color:#374151;">
                    Giá: <strong>${t.price.toLocaleString('vi-VN')}₫</strong>
                  </p>
                  <p style="margin:0; font-size:11px; color:#9ca3af; font-family:monospace;">
                    Mã vé: ${t.confirmationCode}
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      `);
    }

    const payLabel = PROVIDER_LABEL[data.provider] ?? data.provider;

    const html = `
<!DOCTYPE html>
<html lang="vi">
<head><meta charset="utf-8"/></head>
<body style="margin:0; padding:0; background:#f5f5fa; font-family:'Segoe UI',Roboto,Arial,sans-serif;">
  <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f5f5fa;">
    <tr><td align="center" style="padding:32px 16px;">
      <table cellpadding="0" cellspacing="0" border="0" width="560" style="background:#fff; border-radius:16px; overflow:hidden; box-shadow:0 2px 12px rgba(0,0,0,0.06);">

        <!-- Header -->
        <tr><td style="background:linear-gradient(135deg,#0F35FF 0%,#6366F1 100%); padding:28px 32px; text-align:center;">
          <h1 style="margin:0; font-size:22px; color:#fff; font-weight:800; letter-spacing:-0.3px;">Vietix</h1>
          <p style="margin:6px 0 0; font-size:13px; color:rgba(255,255,255,0.85);">Xác nhận đặt vé thành công</p>
        </td></tr>

        <!-- Body -->
        <tr><td style="padding:28px 32px;">
          <p style="margin:0 0 6px; font-size:15px; color:#374151;">Xin chào,</p>
          <p style="margin:0 0 20px; font-size:15px; color:#374151;">Thanh toán của bạn đã được xác nhận. Dưới đây là thông tin vé:</p>

          <!-- Order info -->
          <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f8f8fd; border-radius:10px; padding:14px 18px; margin-bottom:20px;">
            <tr><td style="padding:14px 18px;">
              <p style="margin:0 0 4px; font-size:12px; color:#9ca3af; text-transform:uppercase; letter-spacing:0.5px;">Mã đơn hàng</p>
              <p style="margin:0 0 10px; font-size:14px; color:#1a1a2e; font-weight:700; font-family:monospace;">${data.orderId}</p>
              <p style="margin:0 0 4px; font-size:12px; color:#9ca3af; text-transform:uppercase; letter-spacing:0.5px;">Tổng tiền</p>
              <p style="margin:0 0 10px; font-size:18px; color:#0F35FF; font-weight:800;">${data.totalAmount.toLocaleString('vi-VN')}₫</p>
              <p style="margin:0; font-size:12px; color:#9ca3af;">Thanh toán qua <strong>${payLabel}</strong></p>
            </td></tr>
          </table>

          <!-- Tickets -->
          <p style="margin:0 0 10px; font-size:14px; font-weight:700; color:#1a1a2e;">Vé của bạn (${data.tickets.length})</p>
          <table cellpadding="0" cellspacing="0" border="0" width="100%">
            ${qrHtmlParts.join('')}
          </table>

          <!-- Note -->
          <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top:20px; background:#fffbeb; border-radius:10px;">
            <tr><td style="padding:14px 18px;">
              <p style="margin:0; font-size:13px; color:#92400e;">⚠️ Vui lòng xuất trình mã QR khi check-in tại sự kiện. Mỗi mã QR chỉ sử dụng được một lần.</p>
            </td></tr>
          </table>
        </td></tr>

        <!-- Footer -->
        <tr><td style="padding:20px 32px; background:#f8f8fd; text-align:center; border-top:1px solid #f0f0f5;">
          <p style="margin:0; font-size:12px; color:#9ca3af;">© ${new Date().getFullYear()} Vietix. Cảm ơn bạn đã sử dụng dịch vụ.</p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>
    `;

    try {
      await this.transporter.sendMail({
        from: this.from,
        to: data.to,
        subject: `Xác nhận đặt vé - ${data.orderId}`,
        html,
        attachments,
      });
    } catch (err) {
      this.logger.error('Failed to send confirmation email', err);
    }
  }

  /**
   * The buyer paid but did not get (all) their tickets: says how much comes
   * back and when. For VietQR there is no card or wallet to send it back to,
   * so the email carries a one-time link to give a bank account.
   */
  async sendRefundNotice(data: RefundNoticeData): Promise<void> {
    const { subject, html } = this.renderRefundNotice(data);
    await this.transporter.sendMail({
      from: this.from,
      to: data.to,
      subject,
      html,
    });
  }

  /** The refund email's subject and body, as sent (or previewed). */
  renderRefundNotice(data: RefundNoticeData): {
    subject: string;
    html: string;
  } {
    const esc = (v: string) =>
      v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const money = (n: number) => `${n.toLocaleString('vi-VN')}₫`;
    const via = PROVIDER_LABEL[data.provider] ?? data.provider;
    const how = data.accountLink
      ? `<p style="margin:0 0 16px; font-size:14px; color:#374151;">Bạn đã chuyển khoản qua VietQR nên Vietix cần số tài khoản để chuyển trả. Vui lòng bấm nút dưới đây và nhập ngân hàng, số tài khoản, tên chủ tài khoản. Liên kết chỉ dùng được một lần.</p>
          <p style="margin:0 0 20px; text-align:center;">
            <a href="${esc(data.accountLink)}" style="display:inline-block; padding:12px 26px; border-radius:10px; background:#e02020; color:#fff; font-weight:700; font-size:14px; text-decoration:none;">Nhập tài khoản nhận tiền</a>
          </p>`
      : `<p style="margin:0 0 20px; font-size:14px; color:#374151;">Tiền sẽ được hoàn về đúng nguồn bạn đã dùng để thanh toán qua ${esc(via)} (thẻ, ví hoặc tài khoản), bạn không cần làm gì thêm.</p>`;

    const html = `
<!DOCTYPE html>
<html lang="vi">
<head><meta charset="utf-8"/></head>
<body style="margin:0; padding:0; background:#f5f5fa; font-family:'Segoe UI',Roboto,Arial,sans-serif;">
  <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f5f5fa;">
    <tr><td align="center" style="padding:32px 16px;">
      <table cellpadding="0" cellspacing="0" border="0" width="560" style="background:#fff; border-radius:16px; overflow:hidden; box-shadow:0 2px 12px rgba(0,0,0,0.06);">
        <tr><td style="background:#1a1a2e; padding:26px 32px; text-align:center;">
          <h1 style="margin:0; font-size:22px; color:#fff; font-weight:800;">Vietix</h1>
          <p style="margin:6px 0 0; font-size:13px; color:rgba(255,255,255,0.8);">Thông báo hoàn tiền</p>
        </td></tr>
        <tr><td style="padding:28px 32px;">
          <p style="margin:0 0 10px; font-size:15px; color:#374151;">Xin chào,</p>
          <p style="margin:0 0 18px; font-size:15px; color:#374151;">Vietix đã nhận được thanh toán của bạn cho đơn <strong style="font-family:monospace;">${esc(data.orderId)}</strong>, nhưng ${data.partly ? 'một số vé' : 'vé'} không còn được giữ cho bạn khi tiền về (đã hết thời gian giữ vé, hoặc vé đã được thanh toán bằng một đơn khác). Chúng tôi xin lỗi vì sự bất tiện này.</p>

          <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f8f8fd; border-radius:10px; margin-bottom:18px;">
            <tr><td style="padding:14px 18px;">
              <p style="margin:0 0 6px; font-size:13px; color:#374151;">Sự kiện: <strong>${esc(data.eventTitle)}</strong></p>
              <p style="margin:0 0 6px; font-size:13px; color:#374151;">Vé không giữ được: <strong>${esc(data.lostTickets.join(', ') || '—')}</strong></p>
              <p style="margin:0 0 4px; font-size:12px; color:#9ca3af; text-transform:uppercase; letter-spacing:0.5px;">Số tiền hoàn</p>
              <p style="margin:0; font-size:20px; color:#e02020; font-weight:800;">${money(data.due)}</p>
              ${data.partly ? `<p style="margin:6px 0 0; font-size:12px; color:#6b7280;">Trên tổng ${money(data.paid)} đã thanh toán. Các vé còn lại vẫn hợp lệ và đã được gửi trong email xác nhận.</p>` : ''}
            </td></tr>
          </table>

          ${how}

          <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#fffbeb; border-radius:10px;">
            <tr><td style="padding:14px 18px;">
              <p style="margin:0; font-size:13px; color:#92400e;">Thời gian dự kiến: ${esc(data.eta)}. Nếu cần hỗ trợ, vui lòng trả lời email này hoặc liên hệ qua trang Liên hệ của Vietix, kèm mã đơn.</p>
            </td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:20px 32px; background:#f8f8fd; text-align:center; border-top:1px solid #f0f0f5;">
          <p style="margin:0; font-size:12px; color:#9ca3af;">© ${new Date().getFullYear()} Vietix</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

    return { subject: `Hoàn tiền đơn ${data.orderId} - Vietix`, html };
  }

  async sendRaw(data: { to?: string; subject: string; html: string }) {
    const adminEmail =
      this.configService.get<string>('ADMIN_EMAIL') ||
      this.configService.get<string>('MAIL_USER');
    await this.transporter.sendMail({
      from: this.from,
      to: data.to || adminEmail,
      subject: data.subject,
      html: data.html,
    });
  }
}
