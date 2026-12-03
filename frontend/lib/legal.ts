/**
 * Terms and privacy copy, kept out of the pages so both languages sit side by
 * side and the pages stay layout-only.
 *
 * Text may use two inline marks, rendered by <LegalDoc>:
 *   **bold**        ->  <strong>
 *   [label](/path)  ->  <a href="/path">
 * That keeps the emphasis and the contact link the Vietnamese pages already
 * had, without putting raw HTML inside a translated string.
 */

export type LegalBlock =
  | { kind: 'p'; text: string }
  | { kind: 'ul'; items: string[] };

export type LegalSection = { heading: string; blocks: LegalBlock[] };

export type LegalDocContent = {
  title: string;
  updated: string;
  sections: LegalSection[];
};

const p = (text: string): LegalBlock => ({ kind: 'p', text });
const ul = (...items: string[]): LegalBlock => ({ kind: 'ul', items });

export const TERMS: Record<string, LegalDocContent> = {
  vi: {
    title: 'Điều khoản dịch vụ',
    updated: 'Cập nhật lần cuối: 27 tháng 6, 2026',
    sections: [
      {
        heading: '1. Giới thiệu',
        blocks: [
          p(
            'Chào mừng bạn đến với Vietix. Khi sử dụng nền tảng của chúng tôi, bạn đồng ý tuân theo các điều khoản và điều kiện được nêu dưới đây. Vui lòng đọc kỹ trước khi sử dụng dịch vụ.',
          ),
        ],
      },
      {
        heading: '2. Tài khoản người dùng',
        blocks: [
          p(
            'Để sử dụng đầy đủ tính năng của Vietix, bạn cần tạo tài khoản với thông tin chính xác và cập nhật. Bạn chịu trách nhiệm bảo mật tài khoản và mật khẩu của mình. Mọi hoạt động diễn ra dưới tài khoản của bạn đều thuộc trách nhiệm của bạn.',
          ),
        ],
      },
      {
        heading: '3. Mua vé và thanh toán',
        blocks: [
          p(
            'Khi mua vé trên Vietix, bạn đồng ý thanh toán đầy đủ số tiền được hiển thị tại thời điểm giao dịch. Giá vé có thể thay đổi tuỳ theo sự kiện và thời điểm mua. Vietix nhận thanh toán bằng chuyển khoản ngân hàng qua mã VietQR và không lưu trữ thông tin thẻ hay thông tin đăng nhập ngân hàng của bạn.',
          ),
        ],
      },
      {
        heading: '4. Chính sách hoàn vé',
        blocks: [
          p(
            'Chính sách hoàn vé phụ thuộc vào quy định của từng sự kiện và ban tổ chức. Trong trường hợp sự kiện bị huỷ bởi ban tổ chức, Vietix sẽ hỗ trợ hoàn tiền theo quy trình được thông báo. Yêu cầu hoàn vé cần được gửi trước thời điểm sự kiện diễn ra.',
          ),
        ],
      },
      {
        heading: '5. Quy tắc sử dụng',
        blocks: [
          p('Khi sử dụng Vietix, bạn cam kết không:'),
          ul(
            'Sử dụng nền tảng cho mục đích bất hợp pháp',
            'Mua vé với mục đích đầu cơ, bán lại với giá cao hơn',
            'Tạo nhiều tài khoản để lạm dụng chương trình khuyến mãi',
            'Can thiệp vào hệ thống kỹ thuật của nền tảng',
            'Đăng nội dung xúc phạm, bôi nhọ trong phần đánh giá',
          ),
        ],
      },
      {
        heading: '6. Sở hữu trí tuệ',
        blocks: [
          p(
            'Toàn bộ nội dung trên Vietix bao gồm logo, giao diện, mã nguồn và nội dung do chúng tôi tạo ra đều thuộc sở hữu của Vietix. Bạn không được sao chép, phân phối hoặc sử dụng cho mục đích thương mại mà không có sự đồng ý bằng văn bản.',
          ),
        ],
      },
      {
        heading: '7. Giới hạn trách nhiệm',
        blocks: [
          p(
            'Vietix đóng vai trò là nền tảng kết nối người mua vé và ban tổ chức sự kiện. Chúng tôi không chịu trách nhiệm về chất lượng, nội dung hoặc sự thay đổi của sự kiện do ban tổ chức quyết định.',
          ),
        ],
      },
      {
        heading: '8. Thay đổi điều khoản',
        blocks: [
          p(
            'Vietix có quyền cập nhật các điều khoản này bất kỳ lúc nào. Các thay đổi sẽ được thông báo trên nền tảng và có hiệu lực ngay khi đăng tải. Việc tiếp tục sử dụng dịch vụ đồng nghĩa với việc bạn chấp nhận các điều khoản mới.',
          ),
        ],
      },
      {
        heading: '9. Liên hệ',
        blocks: [
          p(
            'Nếu bạn có bất kỳ câu hỏi nào về Điều khoản dịch vụ, vui lòng liên hệ qua email **support@vietix.vn** hoặc trang [Liên hệ](/contact).',
          ),
        ],
      },
    ],
  },

  en: {
    title: 'Terms of Service',
    updated: 'Last updated: 27 June 2026',
    sections: [
      {
        heading: '1. Introduction',
        blocks: [
          p(
            'Welcome to Vietix. By using our platform you agree to the terms and conditions set out below. Please read them carefully before using the service.',
          ),
        ],
      },
      {
        heading: '2. User accounts',
        blocks: [
          p(
            'To use every Vietix feature you need an account with accurate, up-to-date details. Keeping your account and password secure is your responsibility, and you are accountable for everything done under your account.',
          ),
        ],
      },
      {
        heading: '3. Buying tickets and payment',
        blocks: [
          p(
            'When you buy a ticket on Vietix you agree to pay the full amount shown at the time of the transaction. Prices may differ from one event or purchase date to another. Vietix takes payment by bank transfer through a VietQR code and never stores your card or online-banking details.',
          ),
        ],
      },
      {
        heading: '4. Refund policy',
        blocks: [
          p(
            'Refunds follow the rules of each event and its organiser. If an organiser cancels an event, Vietix will help with the refund through the process announced at the time. A refund has to be requested before the event starts.',
          ),
        ],
      },
      {
        heading: '5. Acceptable use',
        blocks: [
          p('While using Vietix, you agree not to:'),
          ul(
            'Use the platform for any unlawful purpose',
            'Buy tickets to speculate on them or resell them at a higher price',
            'Create multiple accounts to abuse promotions',
            'Interfere with the technical operation of the platform',
            'Post abusive or defamatory content in reviews',
          ),
        ],
      },
      {
        heading: '6. Intellectual property',
        blocks: [
          p(
            'Everything we create on Vietix — the logo, the interface, the source code and our own content — belongs to Vietix. You may not copy it, distribute it or use it commercially without our written consent.',
          ),
        ],
      },
      {
        heading: '7. Limitation of liability',
        blocks: [
          p(
            'Vietix is a platform that connects ticket buyers with event organisers. We are not responsible for the quality or content of an event, nor for changes the organiser decides to make.',
          ),
        ],
      },
      {
        heading: '8. Changes to these terms',
        blocks: [
          p(
            'Vietix may update these terms at any time. Changes are announced on the platform and take effect as soon as they are published. Continuing to use the service means you accept the new terms.',
          ),
        ],
      },
      {
        heading: '9. Contact',
        blocks: [
          p(
            'If you have any question about these Terms of Service, email us at **support@vietix.vn** or use the [Contact](/contact) page.',
          ),
        ],
      },
    ],
  },
};

export const PRIVACY: Record<string, LegalDocContent> = {
  vi: {
    title: 'Chính sách bảo mật',
    updated: 'Cập nhật lần cuối: 27 tháng 6, 2026',
    sections: [
      {
        heading: '1. Thông tin chúng tôi thu thập',
        blocks: [
          p('Khi bạn sử dụng Vietix, chúng tôi có thể thu thập các loại thông tin sau:'),
          ul(
            '**Thông tin tài khoản:** Email, tên, số điện thoại, ảnh đại diện khi bạn đăng ký hoặc cập nhật hồ sơ',
            '**Thông tin giao dịch:** Lịch sử mua vé, phương thức thanh toán (không bao gồm số thẻ), mã đơn hàng',
            '**Thông tin đăng nhập:** Google ID nếu bạn đăng nhập qua Google',
            '**Dữ liệu sử dụng:** Trang bạn truy cập, thời gian sử dụng, thiết bị và trình duyệt',
          ),
        ],
      },
      {
        heading: '2. Cách chúng tôi sử dụng thông tin',
        blocks: [
          p('Thông tin của bạn được sử dụng để:'),
          ul(
            'Xử lý đơn đặt vé và giao dịch thanh toán',
            'Gửi email xác nhận vé kèm mã QR check-in',
            'Cung cấp hỗ trợ khách hàng',
            'Cải thiện trải nghiệm người dùng trên nền tảng',
            'Gửi thông báo về sự kiện bạn quan tâm (nếu bạn đồng ý)',
          ),
        ],
      },
      {
        heading: '3. Chia sẻ thông tin',
        blocks: [
          p(
            'Chúng tôi **không bán** thông tin cá nhân của bạn. Thông tin chỉ được chia sẻ trong các trường hợp:',
          ),
          ul(
            '**Đối tác thanh toán:** SePay theo dõi các khoản chuyển khoản vào tài khoản của Vietix và chuyển cho chúng tôi thông tin giao dịch (số tiền, nội dung, ngân hàng) để xác nhận đơn',
            '**Ban tổ chức sự kiện:** Nhận danh sách người tham dự để phục vụ check-in',
            '**Yêu cầu pháp lý:** Khi được yêu cầu bởi cơ quan nhà nước có thẩm quyền',
          ),
        ],
      },
      {
        heading: '4. Bảo mật dữ liệu',
        blocks: [
          p(
            'Chúng tôi áp dụng các biện pháp bảo mật kỹ thuật để bảo vệ thông tin của bạn, bao gồm mã hoá mật khẩu (bcrypt), kết nối HTTPS, và xác thực JWT. Thông tin thanh toán được xử lý hoàn toàn qua các cổng thanh toán có chứng chỉ bảo mật — Vietix không lưu trữ thông tin thẻ.',
          ),
        ],
      },
      {
        heading: '5. Cookie và bộ nhớ cục bộ',
        blocks: [
          p(
            'Vietix sử dụng localStorage để lưu trữ token đăng nhập và tuỳ chọn giao diện (sáng/tối). Chúng tôi không sử dụng cookie theo dõi quảng cáo của bên thứ ba.',
          ),
        ],
      },
      {
        heading: '6. Quyền của bạn',
        blocks: [
          p('Bạn có quyền:'),
          ul(
            'Truy cập và chỉnh sửa thông tin cá nhân trong mục Hồ sơ',
            'Yêu cầu xoá tài khoản bằng cách liên hệ với chúng tôi',
            'Từ chối nhận email quảng cáo',
            'Yêu cầu xuất dữ liệu cá nhân',
          ),
        ],
      },
      {
        heading: '7. Lưu trữ dữ liệu',
        blocks: [
          p(
            'Dữ liệu của bạn được lưu trữ trên máy chủ tại Việt Nam. Thông tin giao dịch được giữ lại tối thiểu theo quy định pháp luật. Khi tài khoản bị xoá, dữ liệu cá nhân sẽ được xoá trong vòng 30 ngày, ngoại trừ dữ liệu giao dịch cần lưu trữ theo quy định.',
          ),
        ],
      },
      {
        heading: '8. Thay đổi chính sách',
        blocks: [
          p(
            'Chúng tôi có thể cập nhật chính sách bảo mật này. Mọi thay đổi quan trọng sẽ được thông báo qua email hoặc thông báo trên nền tảng.',
          ),
        ],
      },
      {
        heading: '9. Liên hệ',
        blocks: [
          p(
            'Nếu bạn có thắc mắc về chính sách bảo mật, vui lòng liên hệ qua email **support@vietix.vn** hoặc trang [Liên hệ](/contact).',
          ),
        ],
      },
    ],
  },

  en: {
    title: 'Privacy Policy',
    updated: 'Last updated: 27 June 2026',
    sections: [
      {
        heading: '1. Information we collect',
        blocks: [
          p('When you use Vietix we may collect the following kinds of information:'),
          ul(
            '**Account details:** your email, name, phone number and avatar, when you register or update your profile',
            '**Transaction details:** your purchase history, payment method (never the card number) and order codes',
            '**Sign-in details:** your Google ID, if you sign in with Google',
            '**Usage data:** the pages you visit, how long you stay, your device and browser',
          ),
        ],
      },
      {
        heading: '2. How we use your information',
        blocks: [
          p('We use your information to:'),
          ul(
            'Process ticket orders and payments',
            'Email your ticket confirmation with its check-in QR code',
            'Provide customer support',
            'Improve the experience on the platform',
            'Tell you about events you follow, if you have opted in',
          ),
        ],
      },
      {
        heading: '3. Sharing your information',
        blocks: [
          p('We **do not sell** your personal information. We share it only in these cases:'),
          ul(
            '**Payment partners:** SePay watches transfers into the Vietix bank account and passes us the transaction details (amount, note, bank) so we can confirm your order',
            '**Event organisers:** receive the attendee list so they can run check-in',
            '**Legal requests:** when a competent public authority requires it',
          ),
        ],
      },
      {
        heading: '4. Data security',
        blocks: [
          p(
            'We apply technical safeguards to protect your information, including password hashing (bcrypt), HTTPS connections and JWT authentication. Payments are handled entirely by certified payment gateways — Vietix never stores card details.',
          ),
        ],
      },
      {
        heading: '5. Cookies and local storage',
        blocks: [
          p(
            'Vietix uses localStorage to keep your sign-in token and your appearance preference (light or dark). We do not use third-party advertising or tracking cookies.',
          ),
        ],
      },
      {
        heading: '6. Your rights',
        blocks: [
          p('You have the right to:'),
          ul(
            'View and edit your personal details under Profile',
            'Ask us to delete your account by contacting us',
            'Opt out of marketing email',
            'Request an export of your personal data',
          ),
        ],
      },
      {
        heading: '7. Data retention',
        blocks: [
          p(
            'Your data is stored on servers in Vietnam. Transaction records are kept for at least as long as the law requires. When an account is deleted, personal data is removed within 30 days, apart from the transaction records we are required to keep.',
          ),
        ],
      },
      {
        heading: '8. Changes to this policy',
        blocks: [
          p(
            'We may update this privacy policy. Any significant change will be announced by email or on the platform.',
          ),
        ],
      },
      {
        heading: '9. Contact',
        blocks: [
          p(
            'If you have a question about this privacy policy, email us at **support@vietix.vn** or use the [Contact](/contact) page.',
          ),
        ],
      },
    ],
  },
};
