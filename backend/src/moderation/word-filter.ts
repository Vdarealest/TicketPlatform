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
 */

export type Severity = 'block' | 'flag';

export interface FilterHit {
  term: string;
  severity: Severity;
  category: 'hate' | 'threat' | 'sexual' | 'profanity' | 'insult';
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

// Whole words only: "vl" must not fire inside "vlog", nor "dm" inside "admin".
const compiled = TERMS.map((t) => ({
  ...t,
  re: new RegExp(`(?<![\\p{L}\\p{N}])${escape(t.term)}(?![\\p{L}\\p{N}])`, 'u'),
}));

/** Every listed term found in the text, most severe first. */
export function scanText(text: string): FilterHit[] {
  const marked = normaliseMarked(text);
  const bare = normaliseBare(text);
  const hits: FilterHit[] = [];
  for (const t of compiled) {
    if (t.re.test(t.form === 'marked' ? marked : bare)) {
      hits.push({ term: t.term, severity: t.severity, category: t.category });
    }
  }
  return hits.sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === 'block' ? -1 : 1,
  );
}
