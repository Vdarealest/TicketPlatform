/**
 * Accent-free, case-free search for Vietnamese text: "cau dat", "CẦU ĐẤT"
 * and "Cầu Đất" all match each other.
 *
 * The same folding runs on both sides: fold() on the query in JS, and
 * foldSql() on the columns in Postgres through translate(), which needs no
 * extension (unaccent is not on every host) and does not depend on the
 * database's locale the way lower() does for non-ASCII letters.
 */

const GROUPS: Record<string, string> = {
  a: 'aàáảãạăằắẳẵặâầấẩẫậ',
  e: 'eèéẻẽẹêềếểễệ',
  i: 'iìíỉĩị',
  o: 'oòóỏõọôồốổỗộơờớởỡợ',
  u: 'uùúủũụưừứửữự',
  y: 'yỳýỷỹỵ',
  d: 'dđ',
};

const ASCII_UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** translate() arguments: every letter on the left becomes its partner. */
export const FOLD_FROM: string = (() => {
  let s = ASCII_UPPER;
  for (const chars of Object.values(GROUPS)) {
    const marked = [...chars].slice(1).join('');
    s += marked + marked.toUpperCase();
  }
  return s;
})();

export const FOLD_TO: string = (() => {
  let s = ASCII_UPPER.toLowerCase();
  for (const [base, chars] of Object.entries(GROUPS)) {
    const n = [...chars].length - 1;
    s += base.repeat(n * 2);
  }
  return s;
})();

/** Folds a search query the way foldSql() folds a column. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** SQL for the folded form of an expression; binds :foldFrom and :foldTo. */
export const foldSql = (expr: string) =>
  `translate(${expr}, :foldFrom, :foldTo)`;

/** Words of a query, folded, without characters LIKE treats specially. */
export function searchWords(query: string): string[] {
  return fold(query)
    .replace(/[%_\\]/g, ' ')
    .split(' ')
    .filter(Boolean)
    .slice(0, 8);
}
