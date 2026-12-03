import { FOLD_FROM, FOLD_TO, fold, searchWords } from './search-text';

/** What Postgres translate() does with FOLD_FROM / FOLD_TO. */
const translate = (s: string) =>
  [...s]
    .map((c) => {
      const i = [...FOLD_FROM].indexOf(c);
      return i < 0 ? c : [...FOLD_TO][i];
    })
    .join('');

describe('search text folding', () => {
  it('maps every letter to exactly one partner', () => {
    expect([...FOLD_FROM]).toHaveLength([...FOLD_TO].length);
    expect(new Set(FOLD_FROM).size).toBe([...FOLD_FROM].length);
  });

  it.each([
    ['Cầu Đất Farm', 'cau dat farm'],
    ['ĐÀ LẠT', 'da lat'],
    ['Hồ Chí Minh', 'ho chi minh'],
    ['Nhà hát Lớn Hà Nội', 'nha hat lon ha noi'],
    ['Sân vận động Mỹ Đình', 'san van dong my dinh'],
    ['Lễ hội Ẩm thực Huế', 'le hoi am thuc hue'],
    ['  nhiều   khoảng  trắng ', 'nhieu khoang trang'],
  ])('%s → %s', (text, folded) => {
    expect(fold(text)).toBe(folded);
  });

  it('folds a column in SQL the same way as the query in JS', () => {
    const sample =
      'ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ';
    for (const c of [...sample, ...sample.toLowerCase()]) {
      expect(translate(c)).toBe(fold(c));
    }
    expect(translate('Cầu Đất Farm')).toBe('cau dat farm');
  });

  it('splits into words and drops LIKE wildcards', () => {
    expect(searchWords(' Cầu  Đất ')).toEqual(['cau', 'dat']);
    expect(searchWords('100%_off')).toEqual(['100', 'off']);
    expect(searchWords('   ')).toEqual([]);
  });
});
