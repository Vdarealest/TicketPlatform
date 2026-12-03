import * as crypto from 'crypto';

/**
 * Banks a buyer can name for a VietQR refund, by their Napas BIN (the code
 * VietQR images and transfers use). The common retail banks; anything else
 * the buyer can still write to us about.
 */
export const REFUND_BANKS: { bin: string; name: string }[] = [
  { bin: '970436', name: 'Vietcombank' },
  { bin: '970415', name: 'VietinBank' },
  { bin: '970418', name: 'BIDV' },
  { bin: '970405', name: 'Agribank' },
  { bin: '970407', name: 'Techcombank' },
  { bin: '970422', name: 'MB Bank' },
  { bin: '970416', name: 'ACB' },
  { bin: '970432', name: 'VPBank' },
  { bin: '970423', name: 'TPBank' },
  { bin: '970403', name: 'Sacombank' },
  { bin: '970437', name: 'HDBank' },
  { bin: '970441', name: 'VIB' },
  { bin: '970443', name: 'SHB' },
  { bin: '970426', name: 'MSB' },
  { bin: '970448', name: 'OCB' },
  { bin: '970440', name: 'SeABank' },
  { bin: '970431', name: 'Eximbank' },
  { bin: '970449', name: 'LPBank' },
  { bin: '970428', name: 'Nam A Bank' },
  { bin: '970425', name: 'ABBANK' },
  { bin: '970409', name: 'Bac A Bank' },
  { bin: '970412', name: 'PVcomBank' },
  { bin: '970452', name: 'KienlongBank' },
  { bin: '970454', name: 'BVBank' },
  { bin: '970433', name: 'VietBank' },
  { bin: '970419', name: 'NCB' },
  { bin: '970438', name: 'BaoViet Bank' },
  { bin: '970424', name: 'Shinhan Bank' },
];

export const bankName = (bin: string | null | undefined) =>
  REFUND_BANKS.find((b) => b.bin === bin)?.name ?? bin ?? '';

/** The link's secret is never stored, only its hash. */
export const hashRefundToken = (token: string) =>
  crypto.createHash('sha256').update(token).digest('hex');

export const newRefundToken = () => crypto.randomBytes(24).toString('hex');

/**
 * Account holder names as banks print them: capitals, no accents. Returns
 * null when nothing usable is left.
 */
export function normaliseAccountName(name: string): string | null {
  const n = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return n.length >= 2 && n.length <= 60 ? n : null;
}

interface DueTicket {
  status: string;
  price: number;
}

/**
 * How much goes back to the buyer. settlePaid records "CONFIRMED:x/y" in
 * responseCode: x of the payment's y tickets were booked by it.
 * - None booked (paid too late, or the tickets were paid by another
 *   payment): all of it.
 * - Some booked: the price of the tickets that are not confirmed.
 */
export function refundDue(
  amount: number,
  responseCode: string | null | undefined,
  tickets: DueTicket[],
): { due: number; booked: number | null } {
  const m = /^CONFIRMED:(\d+)\/(\d+)$/.exec(responseCode ?? '');
  const booked = m ? Number(m[1]) : null;
  if (!booked || !tickets.length) return { due: amount, booked };
  const lost = tickets
    .filter((t) => t.status !== 'CONFIRMED')
    .reduce((s, t) => s + Number(t.price), 0);
  return { due: Math.min(amount, lost), booked };
}

/** A VietQR image that pays `amount` into the buyer's account. */
export function refundQrUrl(p: {
  bin: string;
  accountNo: string;
  accountName: string;
  amount: number;
  orderId: string;
}) {
  return (
    `https://img.vietqr.io/image/${p.bin}-${p.accountNo}-compact2.png` +
    `?amount=${p.amount}` +
    `&addInfo=${encodeURIComponent(`Vietix hoan tien ${p.orderId}`)}` +
    `&accountName=${encodeURIComponent(p.accountName)}`
  );
}
