import { normaliseBare, normaliseMarked, scanText } from './word-filter';

const worst = (text: string) => scanText(text)[0]?.severity ?? 'clean';

describe('word filter', () => {
  describe('normalisation', () => {
    it('undoes separators, stretched letters and look-alikes inside words', () => {
      expect(normaliseMarked('L.Ồ.N')).toBe('lồn');
      expect(normaliseMarked('đ-m')).toBe('đm');
      expect(normaliseMarked('nguuuuu')).toBe('ngu');
      expect(normaliseMarked('d1t mẹ')).toBe('dit mẹ');
      expect(normaliseMarked('ghế A1')).toBe('ghế a1'); // digits ending a word stay
      expect(normaliseMarked('f u c k')).toBe('fuck');
    });

    it('leaves ordinary numbers and short words alone', () => {
      expect(normaliseMarked('100 người, 2 vé')).toBe('100 người, 2 vé');
      expect(normaliseMarked('ô tô')).toBe('ô tô');
    });

    it('strips Vietnamese marks for the bare form', () => {
      expect(normaliseBare('Địt mẹ')).toBe('dit me');
    });
  });

  describe('blocks', () => {
    it.each([
      'đồ lồn',
      'l.ồ.n thật',
      'dit me ban to chuc',
      'Đ.ụ m.á',
      'bọn bắc kỳ chó',
      'tao giết mày',
      'what the fuck',
      'fuuuuck this',
    ])('%s', (text) => {
      expect(worst(text)).toBe('block');
    });
  });

  describe('flags for an admin to look at', () => {
    it.each([
      'tổ chức như đm',
      'dở vcl',
      'đéo bao giờ quay lại',
      'ban tổ chức óc chó',
      'thằng ngu nào sắp xếp vậy',
      'this was shit',
    ])('%s', (text) => {
      expect(worst(text)).toBe('flag');
    });
  });

  describe('lets ordinary reviews through', () => {
    it.each([
      'Sự kiện rất hay, các ca sĩ hát cực đỉnh!',
      'Mua lon bia trong khu vực hơi đắt',
      'Đi chơi với bạn bè rất vui',
      'Về nhà ngủ một giấc thật ngon',
      'Âm thanh lớn quá, khu vực VIP hơi chật',
      'Liên hệ admin để đổi vé rất nhanh',
      'Xem vlog của nghệ sĩ rồi mới đi',
      'Tổ chức tệ, xếp hàng 2 tiếng, không đáng tiền',
      '100 người chen ở cổng B',
      'Ngu Thanh Tam rất đáng nghe', // a name, not "ngu" the insult
      'Great show, would bake a cake for the band',
    ])('%s', (text) => {
      expect(worst(text)).toBe('clean');
    });
  });
});
