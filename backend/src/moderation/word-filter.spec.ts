import {
  compileTerm,
  CompiledTerm,
  normaliseBare,
  normaliseMarked,
  scanText,
} from './word-filter';
import { splitTerms } from './banned-words.service';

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
      'ditme ban to chuc',
      'djt mẹ',
      'vãi lìn',
      'loz',
      'fucking awful',
      'f*ck',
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
      'đkm show dở',
      'dcmm',
      'cđm ban tổ chức',
      'clm xếp hàng',
      'như cứt',
      'thằng chó bảo vệ',
      'óc lợn',
      'tổ sư',
      'wtf',
      'ngu',
      'tổ chức ngu thật sự',
      'nhân viên đần',
      'bọn thiểu năng',
      'thieu nang',
      'đồ óc bã đậu',
      'nguđần', // glued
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
      'Âm thanh to nhức óc nhưng vui', // "óc" alone is fine
      'Ngủ quên suýt trễ show',
      'Ngù ngờ tìm cổng vào', // not "ngu"
      'Great show, would bake a cake for the band',
      'Ban tổ chức lừa đảo, không hoàn tiền', // a complaint, not abuse
      'Con chó nhà mình cũng thích nghe nhạc này', // a real dog
      'lol vui quá',
      'Mua nước 500 ml giá 30k',
    ])('%s', (text) => {
      expect(worst(text)).toBe('clean');
    });
  });

  describe('terms glued together without spaces', () => {
    it.each([
      ['cđmcmm', 'flag'],
      ['đmvcl', 'flag'],
      ['ĐMVL quá', 'flag'],
      ['dmdmdm', 'flag'],
      ['lồnđm', 'block'],
      ['cđm.cmm', 'flag'],
    ])('%s', (text, severity) => {
      expect(worst(text)).toBe(severity);
    });

    it.each(['admin', 'vlog', 'dmca', 'cmnd', 'Cccd', 'clb', 'html'])(
      'leaves %s alone (not made only of terms)',
      (text) => {
        expect(worst(text)).toBe('clean');
      },
    );

    it("glues admins' words too", () => {
      const xx = compileTerm('xaolol', 'flag');
      expect(scanText('xaololdm', xx ? [xx] : []).map((h) => h.term)).toEqual(
        expect.arrayContaining(['xaolol', 'dm']),
      );
    });
  });

  describe("admins' own words", () => {
    const extra = (...terms: [string, 'block' | 'flag'][]) =>
      terms
        .map(([t, sev]) => compileTerm(t, sev))
        .filter((t): t is CompiledTerm => t !== null);

    it('matches a marked term only as spelled', () => {
      const words = extra(['vãi', 'flag']);
      expect(scanText('hay vãi', words)[0]).toMatchObject({
        term: 'vãi',
        category: 'custom',
        severity: 'flag',
      });
      expect(scanText('mua vài vé', words)).toEqual([]);
    });

    it('matches a bare term in every spelling, and undoes evasions', () => {
      const words = extra(['xao lon', 'block']);
      expect(scanText('đồ xạo l.ồ.n', words)[0]?.severity).toBe('block');
      expect(scanText('XAOOO LON', words)[0]?.severity).toBe('block');
    });

    it('keeps to whole words', () => {
      expect(scanText('admin trả lời nhanh', extra(['min', 'flag']))).toEqual(
        [],
      );
    });

    it('splits a pasted list or file', () => {
      expect(splitTerms('# comment\nVÃI ,  lồn;\r\n\n  ngu  ngốc \n')).toEqual([
        'vãi',
        'lồn',
        'ngu ngốc',
      ]);
    });
  });
});
