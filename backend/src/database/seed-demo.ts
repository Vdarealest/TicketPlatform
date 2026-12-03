import { createHash } from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import dataSource from '../data-source';

/**
 * Demo festival and sports events, so every kind of event the site is meant
 * for (concerts, festivals, conferences, sport) has something to show.
 * The events are made up; each description says so. Banners are free
 * Unsplash photos copied to our Cloudinary (the site only loads images from
 * there).
 *
 *   npm run seed:demo                  local database
 *   npm run seed:demo -- --production  the database in DATABASE_URL
 *
 * Safe to run again: an event whose title already exists is left alone.
 */

const DEMO_NOTE =
  'Sự kiện minh hoạ (dữ liệu demo của đồ án Vietix), không phải sự kiện có thật.';
const COPY_FOLDER = 'vietix/demo';
const unsplash = (id: string) =>
  `https://images.unsplash.com/photo-${id}?w=1600&q=80&auto=format&fit=crop`;

interface DemoTier {
  type: string;
  price: number;
  quantity: number;
  color: string;
  description: string;
}

interface DemoEvent {
  title: string;
  category: 'Lễ hội' | 'Thể thao';
  location: string;
  /** Local time in Vietnam. */
  start: string;
  hours: number;
  photo: string;
  focusY?: number;
  description: string;
  tiers: DemoTier[];
}

const EVENTS: DemoEvent[] = [
  {
    title: 'Countdown Đón Năm Mới 2027 – Phố đi bộ Nguyễn Huệ',
    category: 'Lễ hội',
    location: 'Phố đi bộ Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh',
    start: '2026-12-31T19:00:00',
    hours: 6,
    photo: '1513151233558-d860c5398176',
    description:
      'Đêm hội chào năm mới ngoài trời với sân khấu âm nhạc, DJ set và màn đếm ngược lúc 0 giờ. ' +
      'Khu vực có vé gần sân khấu, có lối vào riêng và quầy nước.',
    tiers: [
      {
        type: 'Fan Zone',
        price: 450000,
        quantity: 300,
        color: '#e11d48',
        description:
          'Khu đứng sát sân khấu, lối vào riêng, tặng vòng tay phát sáng.',
      },
      {
        type: 'Vé thường',
        price: 150000,
        quantity: 1500,
        color: '#2563eb',
        description: 'Khu đứng phía sau, xem qua màn hình LED lớn.',
      },
    ],
  },
  {
    title: 'Lễ hội Ánh sáng Sông Hàn 2027',
    category: 'Lễ hội',
    location: 'Công viên Biển Đông, Đà Nẵng',
    start: '2027-03-20T18:30:00',
    hours: 4,
    photo: '1467810563316-b5476525c0f9',
    description:
      'Không gian sắp đặt ánh sáng dọc bờ sông, trình diễn pháo hoa nghệ thuật và chợ đêm thủ công. ' +
      'Vé đã bao gồm một phần đèn lồng tự trang trí.',
    tiers: [
      {
        type: 'Vé VIP (khán đài)',
        price: 600000,
        quantity: 200,
        color: '#f59e0b',
        description:
          'Ghế khán đài nhìn thẳng ra sông, kèm nước uống và quà lưu niệm.',
      },
      {
        type: 'Vé tham quan',
        price: 120000,
        quantity: 2000,
        color: '#16a34a',
        description: 'Vào khu sắp đặt ánh sáng và chợ đêm.',
      },
    ],
  },
  {
    title: 'Mùa Hè Rực Rỡ Music Festival 2027',
    category: 'Lễ hội',
    location: 'Công viên Yên Sở, Hoàng Mai, Hà Nội',
    start: '2027-06-12T15:00:00',
    hours: 9,
    photo: '1492684223066-81342ee5ff30',
    description:
      'Lễ hội âm nhạc ngoài trời kéo dài từ chiều đến khuya với ba sân khấu: indie, EDM và acoustic. ' +
      'Có khu ẩm thực, khu cắm trại và trạm sạc điện thoại.',
    tiers: [
      {
        type: 'VIP 1 ngày',
        price: 1500000,
        quantity: 300,
        color: '#9333ea',
        description: 'Khu VIP có mái che, quầy bar riêng, nhà vệ sinh riêng.',
      },
      {
        type: 'GA 1 ngày',
        price: 690000,
        quantity: 3000,
        color: '#0ea5e9',
        description: 'Vào cả ba sân khấu và khu ẩm thực.',
      },
      {
        type: 'Early Bird',
        price: 490000,
        quantity: 500,
        color: '#22c55e',
        description: 'Giá ưu đãi cho người mua sớm, quyền lợi như GA.',
      },
    ],
  },
  {
    title: 'Lễ hội Ẩm thực Đường phố Sài Gòn 2027',
    category: 'Lễ hội',
    location: 'Công viên 23/9, Quận 1, TP. Hồ Chí Minh',
    start: '2027-04-24T16:00:00',
    hours: 6,
    photo: '1555939594-58d7cb561ad1',
    description:
      'Hơn 80 gian hàng món ăn đường phố ba miền, góc nấu ăn trực tiếp cùng đầu bếp và nhạc sống buổi tối.',
    tiers: [
      {
        type: 'Combo 10 phiếu ăn',
        price: 250000,
        quantity: 800,
        color: '#ea580c',
        description: 'Vé vào cửa kèm 10 phiếu đổi món tại các gian hàng.',
      },
      {
        type: 'Vé vào cửa',
        price: 50000,
        quantity: 3000,
        color: '#64748b',
        description: 'Chỉ vào cửa, mua món trực tiếp tại gian hàng.',
      },
    ],
  },
  {
    title: 'Lễ hội Âm nhạc Sinh viên Hà Nội 2027',
    category: 'Lễ hội',
    location: 'Sân vận động Quần Ngựa, Ba Đình, Hà Nội',
    start: '2027-05-15T17:00:00',
    hours: 5,
    photo: '1533174072545-7a4b6ad7a6c3',
    description:
      'Đêm nhạc của các ban nhạc sinh viên và nghệ sĩ khách mời, kết thúc bằng màn pháo giấy.',
    tiers: [
      {
        type: 'Vé sinh viên',
        price: 99000,
        quantity: 1500,
        color: '#14b8a6',
        description: 'Xuất trình thẻ sinh viên khi vào cổng.',
      },
      {
        type: 'Vé thường',
        price: 199000,
        quantity: 1000,
        color: '#3b82f6',
        description: 'Khu đứng chung trước sân khấu.',
      },
    ],
  },
  {
    title: 'Vietix Run Hồ Tây 2027 – 5km, 10km, 21km',
    category: 'Thể thao',
    location: 'Đường Thanh Niên, Hồ Tây, Hà Nội',
    start: '2027-03-07T05:30:00',
    hours: 5,
    photo: '1452626038306-9aae5e071dd3',
    focusY: 40,
    description:
      'Giải chạy cộng đồng quanh Hồ Tây với ba cự ly. Vận động viên nhận bib, áo đấu, huy chương hoàn thành ' +
      'và được tính giờ bằng chip.',
    tiers: [
      {
        type: 'Bán marathon 21km',
        price: 750000,
        quantity: 500,
        color: '#dc2626',
        description:
          'Bib tính giờ, áo đấu, huy chương, nước và gel trên đường chạy.',
      },
      {
        type: '10km',
        price: 550000,
        quantity: 1000,
        color: '#f97316',
        description: 'Bib tính giờ, áo đấu, huy chương hoàn thành.',
      },
      {
        type: '5km vui khoẻ',
        price: 300000,
        quantity: 1500,
        color: '#22c55e',
        description:
          'Dành cho người mới và gia đình, có huy chương hoàn thành.',
      },
    ],
  },
  {
    title: 'Chung kết Giải Bóng rổ Sinh viên 2027',
    category: 'Thể thao',
    location: 'Nhà thi đấu Phú Thọ, Quận 11, TP. Hồ Chí Minh',
    start: '2027-04-10T18:00:00',
    hours: 3,
    photo: '1504450758481-7338eba7524a',
    description:
      'Trận chung kết giữa hai đội mạnh nhất mùa giải, giờ nghỉ có biểu diễn cổ vũ và trò chơi trúng thưởng.',
    tiers: [
      {
        type: 'Courtside',
        price: 800000,
        quantity: 60,
        color: '#7c3aed',
        description: 'Hàng ghế sát sân, tặng áo đấu có chữ ký.',
      },
      {
        type: 'Khán đài A',
        price: 250000,
        quantity: 800,
        color: '#2563eb',
        description: 'Khán đài chính, đối diện bàn trọng tài.',
      },
      {
        type: 'Khán đài B',
        price: 120000,
        quantity: 1200,
        color: '#64748b',
        description: 'Khán đài hai đầu sân.',
      },
    ],
  },
  {
    title: 'Giải Bóng đá Giao hữu Cúp Mùa Xuân 2027',
    category: 'Thể thao',
    location: 'Sân vận động Thống Nhất, Quận 10, TP. Hồ Chí Minh',
    start: '2027-02-20T16:00:00',
    hours: 3,
    photo: '1551958219-acbc608c6377',
    description:
      'Trận giao hữu đầu năm giữa các cựu cầu thủ và ngôi sao khách mời, gây quỹ cho học sinh vùng cao.',
    tiers: [
      {
        type: 'Khán đài A (có mái che)',
        price: 300000,
        quantity: 2000,
        color: '#0ea5e9',
        description: 'Khán đài chính có mái che.',
      },
      {
        type: 'Khán đài B',
        price: 150000,
        quantity: 4000,
        color: '#22c55e',
        description: 'Khán đài đối diện.',
      },
    ],
  },
  {
    title: 'Giải Đua xe đạp Đường trường Đà Lạt 2027',
    category: 'Thể thao',
    location: 'Quảng trường Lâm Viên, Đà Lạt, Lâm Đồng',
    start: '2027-05-02T06:00:00',
    hours: 6,
    photo: '1517649763962-0c623066013b',
    description:
      'Giải đua xe đạp phong trào trên cung đường đèo quanh Đà Lạt, có hạng mục 40km và 80km.',
    tiers: [
      {
        type: 'Vận động viên 80km',
        price: 900000,
        quantity: 200,
        color: '#b91c1c',
        description: 'Bib, chip tính giờ, xe hỗ trợ kỹ thuật, huy chương.',
      },
      {
        type: 'Vận động viên 40km',
        price: 600000,
        quantity: 400,
        color: '#ea580c',
        description: 'Bib, chip tính giờ, huy chương hoàn thành.',
      },
    ],
  },
];

/** Raw query with a typed result (dataSource.query returns any). */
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

/** Vietnam is UTC+7 all year. */
const vnTime = (local: string) => new Date(`${local}+07:00`);

async function banner(photo: string): Promise<string> {
  const res = await cloudinary.uploader.upload(unsplash(photo), {
    folder: COPY_FOLDER,
    // Same photo, same name: running again reuses the copy.
    public_id: createHash('sha1').update(photo).digest('hex').slice(0, 20),
    overwrite: false,
    resource_type: 'image',
  });
  return res.secure_url;
}

async function main() {
  const production = process.argv.includes('--production');
  assertTarget(production);
  if (
    !process.env.CLOUDINARY_CLOUD_NAME ||
    !process.env.CLOUDINARY_API_KEY ||
    !process.env.CLOUDINARY_API_SECRET
  ) {
    throw new Error('CLOUDINARY_* must be set: banners are copied there.');
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });

  await dataSource.initialize();
  let added = 0;
  let skipped = 0;
  try {
    const existing = new Set(
      (await rows<{ title: string }>(`SELECT title FROM event`)).map((r) =>
        r.title.trim().toLowerCase(),
      ),
    );
    for (const e of EVENTS) {
      if (existing.has(e.title.toLowerCase())) {
        skipped++;
        continue;
      }
      const url = await banner(e.photo);
      const start = vnTime(e.start);
      const end = new Date(start.getTime() + e.hours * 3_600_000);
      await dataSource.transaction(async (m) => {
        const [ev] = await m.query<{ id: number }[]>(
          `INSERT INTO event (title, description, location, category, "bannerUrl",
                              "bannerFocusY", "startTime", "endTime", status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ON_SALE') RETURNING id`,
          [
            e.title,
            `${e.description}\n\n${DEMO_NOTE}`,
            e.location,
            e.category,
            url,
            e.focusY ?? 50,
            start,
            end,
          ],
        );
        for (const t of e.tiers) {
          await m.query(
            `INSERT INTO ticket (type, price, quantity, seating, description, color, "eventId")
             VALUES ($1, $2, $3, 'GENERAL', $4, $5, $6)`,
            [t.type, t.price, t.quantity, t.description, t.color, ev.id],
          );
        }
      });
      added++;
      console.log(`  + ${e.category}: ${e.title}`);
    }
    console.log(
      `${production ? 'PRODUCTION' : 'Local'}: added ${added} demo events, ${skipped} already there.`,
    );
  } finally {
    await dataSource.destroy();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
