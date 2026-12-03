/**
 * Offline profanity / hate filter for review text, Vietnamese first.
 *
 * Perspective API (moderation.service.ts) does the heavy lifting where it
 * can, but it does not cover Vietnamese, which most Vietix reviews are
 * written in. This list is the floor that always runs.
 *
 * Matching is done on two normalised forms of the text:
 * - `marked`: lower-case, Vietnamese diacritics kept. Needed because many
 *   Vietnamese swear words are ordinary words once the marks are gone
 *   ("lồn" → "lon" = a can, "cặc" → "cac" = "các", "đĩ" → "di" = "to go").
 * - `bare`: diacritics and đ stripped. Catches people typing without marks
 *   ("dit me"), but only terms that stay unambiguous without them.
 * Both forms also undo the usual evasions: separators inside a word
 * ("l.ồ.n", "đ-m"), stretched letters ("nguuuu"), and look-alike digits and
 * symbols ("d1t", "@").
 *
 * Admins add their own terms from the admin page (moderation.service.ts keeps
 * them in the banned_word table); they are compiled with compileTerm and
 * passed to scanText next to this list.
 */

export type Severity = 'block' | 'flag';

export interface FilterHit {
  term: string;
  severity: Severity;
  /** custom: added by an admin. */
  category: 'hate' | 'threat' | 'sexual' | 'profanity' | 'insult' | 'custom';
}

interface Term extends FilterHit {
  /** Which normalised form the term is matched against. */
  form: 'marked' | 'bare';
}

// block: never shown (hate speech, threats, sexual vulgarity).
// flag: hidden until an admin looks (ordinary swearing and insults: a harsh
//       but honest review can still be approved).
const TERMS: Term[] = [
  // ── Hate speech: regional and ethnic slurs ─────────────────────────────
  { term: 'bắc kỳ chó', severity: 'block', category: 'hate', form: 'marked' },
  { term: 'bac ky cho', severity: 'block', category: 'hate', form: 'bare' },
  { term: 'nam kỳ chó', severity: 'block', category: 'hate', form: 'marked' },
  { term: 'parky', severity: 'block', category: 'hate', form: 'bare' },
  { term: 'khựa', severity: 'block', category: 'hate', form: 'marked' },
  { term: 'tàu khựa', severity: 'block', category: 'hate', form: 'marked' },
  { term: 'mọi rợ', severity: 'block', category: 'hate', form: 'marked' },
  { term: 'đồ mọi', severity: 'block', category: 'hate', form: 'marked' },
  { term: 'nigga', severity: 'block', category: 'hate', form: 'bare' },
  { term: 'nigger', severity: 'block', category: 'hate', form: 'bare' },
  { term: 'faggot', severity: 'block', category: 'hate', form: 'bare' },
  { term: 'bê đê', severity: 'block', category: 'hate', form: 'marked' },
  { term: 'pê đê', severity: 'block', category: 'hate', form: 'marked' },

  // ── Threats ───────────────────────────────────────────────────────────
  { term: 'giết mày', severity: 'block', category: 'threat', form: 'marked' },
  {
    term: 'giết chết mày',
    severity: 'block',
    category: 'threat',
    form: 'marked',
  },
  { term: 'đâm chết', severity: 'block', category: 'threat', form: 'marked' },
  {
    term: 'đánh chết mày',
    severity: 'block',
    category: 'threat',
    form: 'marked',
  },
  {
    term: 'đốt nhà mày',
    severity: 'block',
    category: 'threat',
    form: 'marked',
  },
  { term: 'kill you', severity: 'block', category: 'threat', form: 'bare' },

  // ── Sexual vulgarity ──────────────────────────────────────────────────
  { term: 'lồn', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'cặc', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'buồi', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'địt', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'dit me', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'dit con me', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'đụ má', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'đụ mẹ', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'du ma', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'đĩ', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'con đĩ', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'fuck', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'motherfucker', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'pussy', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'fucking', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'fucked', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'fucker', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'fck', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'fuk', severity: 'block', category: 'sexual', form: 'bare' },
  // Teen-code spellings of the words above.
  { term: 'djt', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'ditme', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'ditmemay', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'dume', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'đụ', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'loz', severity: 'block', category: 'sexual', form: 'bare' },
  { term: 'lìn', severity: 'block', category: 'sexual', form: 'marked' },
  { term: 'dbrr', severity: 'block', category: 'sexual', form: 'bare' },

  // ── Profanity (acronyms people type without marks) ───────────────────
  { term: 'đm', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'dm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'dmm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'dcm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'đcm', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'cmm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'cmnr', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'vcl', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'vkl', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'vl', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'clgt', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'dkm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'dcmm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'cdm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'cdmm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'cl', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'clm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'clmm', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'cc', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'cmn', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'vcc', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'vcd', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'vlz', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'vleu', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'vờ lờ', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'wtf', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'cứt', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'mẹ kiếp', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'tổ sư', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'tiên sư', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'tổ cha', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'bullshit', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'đéo', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'đếch', severity: 'flag', category: 'profanity', form: 'marked' },
  {
    term: 'con mẹ mày',
    severity: 'flag',
    category: 'profanity',
    form: 'marked',
  },
  { term: 'mẹ mày', severity: 'flag', category: 'profanity', form: 'marked' },
  { term: 'shit', severity: 'flag', category: 'profanity', form: 'bare' },
  { term: 'bitch', severity: 'flag', category: 'profanity', form: 'bare' },

  // ── Insults aimed at people ───────────────────────────────────────────
  { term: 'óc chó', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'oc cho', severity: 'flag', category: 'insult', form: 'bare' },
  { term: 'thằng ngu', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'con ngu', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'đồ ngu', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'ngu như chó', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'súc vật', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'chó má', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'khốn nạn', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'mất dạy', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'thằng chó', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'đồ chó', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'óc lợn', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'óc heo', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'óc trâu', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'súc sinh', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'thằng khốn', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'đồ khốn', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'lũ ngu', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'bọn ngu', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'ngu vãi', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'ngu như bò', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'thằng điên', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'con điên', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'thằng đần', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'đồ đần', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'đồ rẻ rách', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'con phò', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'điếm', severity: 'flag', category: 'insult', form: 'marked' },
  // "ngu" on its own: held, not refused (it is also "ngủ" typed without
  // marks, and a name). "óc" alone is not listed: "nhức óc" is common.
  { term: 'ngu', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'đần', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'đần độn', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'thiểu năng', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'thieu nang', severity: 'flag', category: 'insult', form: 'bare' },
  { term: 'bại não', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'óc bã đậu', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'óc tôm', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'không có óc', severity: 'flag', category: 'insult', form: 'marked' },
  { term: 'asshole', severity: 'flag', category: 'insult', form: 'bare' },
  { term: 'dick', severity: 'flag', category: 'insult', form: 'bare' },
  { term: 'idiot', severity: 'flag', category: 'insult', form: 'bare' },
  { term: 'stupid', severity: 'flag', category: 'insult', form: 'bare' },
];

/** Look-alikes people use to slip past filters. */
const LOOKALIKE: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '!': 'i',
};

/** Lower-case, look-alikes undone, stretched letters and in-word separators removed. */
export function normaliseMarked(text: string): string {
  let s = text.normalize('NFC').toLowerCase();
  // Look-alikes only inside a word ("d1t", "l0n", "f@ck"), so ordinary
  // numbers such as "100 người" are left alone.
  s = s.replace(/(?<=\p{L})[013457@$!]+(?=\p{L})/gu, (run) =>
    [...run].map((c) => LOOKALIKE[c] ?? c).join(''),
  );
  // Separators between letters: "l.ồ.n", "đ-m", "f*u*c*k", "l.ồn".
  s = s.replace(/(?<=\p{L})[.\-_*·•'"`~+|/\\]+(?=\p{L})/gu, '');
  // Letters spelled out one by one: "l ồ n", "f u c k" (3+ letters, so an
  // ordinary "a b" stays as it is).
  s = s.replace(/(?<!\p{L})\p{L}(?: \p{L}){2,}(?!\p{L})/gu, (run) =>
    run.replace(/ /g, ''),
  );
  // A letter repeated three or more times counts once ("nguuuu", "fuuuck").
  s = s.replace(/(\p{L})\1{2,}/gu, '$1');
  return s.replace(/\s+/g, ' ').trim();
}

/** As normaliseMarked, then without Vietnamese diacritics (đ → d). */
export function normaliseBare(text: string): string {
  return normaliseMarked(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface CompiledTerm extends Term {
  re: RegExp;
  /** The term in its normalised form, as matched. */
  key: string;
}

// Whole words only: "vl" must not fire inside "vlog", nor "dm" inside "admin".
const wholeWord = (term: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, 'u');

const compiled: CompiledTerm[] = TERMS.map((t) => ({
  ...t,
  re: wholeWord(t.term),
  key: t.term,
}));

/**
 * A term an admin typed, ready for scanText. It is normalised like the text
 * it is matched against. Typed with Vietnamese marks it matches only that
 * spelling ("lồn", not "lon"); typed without marks it matches every spelling
 * ("vai" also catches "vãi" and "vài"), so a bare term should be one that
 * means nothing harmless. Null when nothing is left to match.
 */
export function compileTerm(
  raw: string,
  severity: Severity,
): CompiledTerm | null {
  const marked = normaliseMarked(raw);
  if (!marked) return null;
  const bare = normaliseBare(raw);
  const form = bare === marked ? 'bare' : 'marked';
  return {
    term: raw.trim(),
    severity,
    category: 'custom',
    form,
    re: wholeWord(form === 'bare' ? bare : marked),
    key: form === 'bare' ? bare : marked,
  };
}

/** One letter without its Vietnamese marks, so a word keeps its length. */
const bareChar = (c: string) =>
  c.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')[0] ?? c;

/** Longest run of letters checked for glued-together terms. */
const MAX_GLUED = 40;

/**
 * Words made only of listed terms written without spaces: "cđmcmm" is
 * "cđm" + "cmm", "đmvcl" is "đm" + "vcl". The whole word has to be covered,
 * so an ordinary word that merely contains a term ("admin" has "dm", "vlog"
 * has "vl") is left alone. Only one-word terms take part.
 */
function gluedHits(marked: string, terms: readonly CompiledTerm[]) {
  const parts = terms.filter((t) => t.key.length >= 2 && !t.key.includes(' '));
  const found = new Map<string, CompiledTerm>();
  for (const word of marked.match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (word.length < 4 || word.length > MAX_GLUED) continue;
    const bareWord = [...word].map(bareChar).join('');
    // via[i]: the term that ends a full cover of word[0..i], if any.
    const via: (CompiledTerm | null)[] = Array.from(
      { length: word.length + 1 },
      () => null,
    );
    const reached = new Array<boolean>(word.length + 1).fill(false);
    reached[0] = true;
    for (let i = 0; i < word.length; i++) {
      if (!reached[i]) continue;
      for (const t of parts) {
        const src = t.form === 'marked' ? word : bareWord;
        if (src.startsWith(t.key, i)) {
          const end = i + t.key.length;
          if (!reached[end]) {
            reached[end] = true;
            via[end] = t;
          }
        }
      }
    }
    if (!reached[word.length]) continue;
    // A word that is a single term is already a whole-word match.
    let n = 0;
    const used: CompiledTerm[] = [];
    for (let end = word.length; end > 0; ) {
      const t = via[end]!;
      used.push(t);
      n++;
      end -= t.key.length;
    }
    if (n < 2) continue;
    for (const t of used) found.set(t.term + '|' + t.category, t);
  }
  return [...found.values()];
}

/**
 * Every listed term found in the text, most severe first. `extra` adds the
 * admins' own terms (see compileTerm).
 */
export function scanText(
  text: string,
  extra: readonly CompiledTerm[] = [],
): FilterHit[] {
  const marked = normaliseMarked(text);
  const bare = normaliseBare(text);
  const hits: FilterHit[] = [];
  const all = [...compiled, ...extra];
  const seen = new Set<string>();
  const add = (t: CompiledTerm) => {
    const id = t.term + '|' + t.category;
    if (seen.has(id)) return;
    seen.add(id);
    hits.push({ term: t.term, severity: t.severity, category: t.category });
  };
  for (const t of all) {
    if (t.re.test(t.form === 'marked' ? marked : bare)) add(t);
  }
  gluedHits(marked, all).forEach(add);
  return hits.sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === 'block' ? -1 : 1,
  );
}
