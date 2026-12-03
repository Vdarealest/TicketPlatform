import { Injectable, Logger, Optional } from '@nestjs/common';
import { FilterHit, scanText } from './word-filter';
import { BannedWordsService } from './banned-words.service';

export type Verdict = 'allow' | 'flag' | 'block';

export type ModerationSource = 'wordlist' | 'perspective' | 'openai' | 'none';

export interface ModerationResult {
  verdict: Verdict;
  /** Short machine-readable reason, kept on the review for the admin. */
  reason: string | null;
  /**
   * How harmful the AI layer found the text, 0..1: Perspective's TOXICITY
   * score, or OpenAI's highest category score. Null when no AI scored it.
   */
  toxicity: number | null;
  /** What decided: the word list, an AI provider, or nothing objected. */
  source: ModerationSource;
}

/** Attribute / category → [flag at, block at]. */
type Thresholds = Record<string, [number, number]>;

/** Perspective attributes. */
const PERSPECTIVE_THRESHOLDS: Thresholds = {
  TOXICITY: [0.7, 0.92],
  SEVERE_TOXICITY: [0.5, 0.8],
  IDENTITY_ATTACK: [0.5, 0.8],
  THREAT: [0.5, 0.8],
  INSULT: [0.7, 0.92],
  PROFANITY: [0.7, 0.95],
};

/**
 * OpenAI moderation categories. Violence is lenient on purpose: event reviews
 * say things like "the band killed it", which is not a threat.
 */
const OPENAI_THRESHOLDS: Thresholds = {
  hate: [0.4, 0.8],
  'hate/threatening': [0.3, 0.6],
  // Insults go to the admin queue rather than being refused outright.
  harassment: [0.5, 0.95],
  'harassment/threatening': [0.3, 0.6],
  sexual: [0.5, 0.85],
  'sexual/minors': [0.2, 0.5],
  violence: [0.7, 0.95],
  'self-harm': [0.5, 0.9],
};

const PERSPECTIVE_URL =
  'https://commentanalyzer.googleapis.com/v1alpha1/comments:analyze';
const OPENAI_URL = 'https://api.openai.com/v1/moderations';
const OPENAI_MODEL = 'omni-moderation-latest';
const TIMEOUT_MS = 4000;

interface PerspectiveResponse {
  attributeScores?: Record<string, { summaryScore?: { value?: number } }>;
}

interface OpenAiResponse {
  results?: { category_scores?: Record<string, number> }[];
}

/**
 * Screens review text before it is shown.
 *
 * 1. The offline word list (word-filter.ts) always runs, so moderation works
 *    with no external service at all, together with the words admins added
 *    on the admin page (BannedWordsService).
 * 2. Perspective API (Google Jigsaw) scores the text when PERSPECTIVE_API_KEY
 *    is set. It does not support Vietnamese: it answers 400
 *    LANGUAGE_NOT_SUPPORTED_BY_ATTRIBUTE, which is expected, not an error.
 *    Google stopped issuing new Perspective keys in 02/2026 and shuts the
 *    service down after 31/12/2026.
 * 3. OpenAI Moderation (omni-moderation-latest, multilingual, free) scores the
 *    text when OPENAI_API_KEY is set and Perspective did not score it: no key,
 *    unsupported language, outage or after the shutdown.
 *
 * A timeout or outage of either provider never stops a review: the word
 * list's verdict stands. The stricter verdict wins: block > flag > allow.
 */
@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(@Optional() private readonly words?: BannedWordsService) {}

  /** The word lists alone (built-in and the admins'), no AI. */
  async assessWords(text: string): Promise<ModerationResult> {
    const extra = this.words ? await this.words.compiled() : [];
    return fromHits(scanText(text, extra));
  }

  async assess(text: string): Promise<ModerationResult> {
    const fromWords = await this.assessWords(text);

    // Already blocked: nothing an AI says can make it stricter.
    if (fromWords.verdict === 'block') return fromWords;

    const fromAi = await this.scoreWithAi(text);
    if (!fromAi) return fromWords;
    return rank(fromAi.verdict) > rank(fromWords.verdict)
      ? fromAi
      : { ...fromWords, toxicity: fromAi.toxicity };
  }

  /** Perspective first, then OpenAI; null when neither could score. */
  private async scoreWithAi(text: string): Promise<ModerationResult | null> {
    if (process.env.PERSPECTIVE_API_KEY) {
      const scores = await this.scoreWithPerspective(text);
      if (scores) {
        return judge(
          scores,
          PERSPECTIVE_THRESHOLDS,
          'perspective',
          scores.TOXICITY,
        );
      }
    }
    if (process.env.OPENAI_API_KEY) {
      const scores = await this.scoreWithOpenAi(text);
      if (scores) {
        return judge(scores, OPENAI_THRESHOLDS, 'openai', maxScore(scores));
      }
    }
    return null;
  }

  /** Attribute → score, or null when Perspective could not score the text. */
  private async scoreWithPerspective(
    text: string,
  ): Promise<Record<string, number> | null> {
    const body = {
      comment: { text },
      requestedAttributes: Object.fromEntries(
        Object.keys(PERSPECTIVE_THRESHOLDS).map((a) => [a, {}]),
      ),
      doNotStore: true,
    };
    try {
      const res = await fetch(
        `${PERSPECTIVE_URL}?key=${process.env.PERSPECTIVE_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (!res.ok) {
        const detail = await res.text();
        // Expected for Vietnamese and other unsupported languages.
        if (!detail.includes('LANGUAGE_NOT_SUPPORTED')) {
          this.logger.warn(`Perspective answered ${res.status}`);
        }
        return null;
      }
      const data = (await res.json()) as PerspectiveResponse;
      const scores: Record<string, number> = {};
      for (const [attr, v] of Object.entries(data.attributeScores ?? {})) {
        const value = v.summaryScore?.value;
        if (typeof value === 'number') scores[attr] = value;
      }
      return Object.keys(scores).length ? scores : null;
    } catch (err) {
      this.logger.warn(`Perspective unreachable (${(err as Error).name})`);
      return null;
    }
  }

  /** Category → score, or null when OpenAI could not score the text. */
  private async scoreWithOpenAi(
    text: string,
  ): Promise<Record<string, number> | null> {
    try {
      const res = await fetch(OPENAI_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({ model: OPENAI_MODEL, input: text }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        this.logger.warn(`OpenAI moderation answered ${res.status}`);
        return null;
      }
      const data = (await res.json()) as OpenAiResponse;
      const scores = data.results?.[0]?.category_scores;
      return scores && Object.keys(scores).length ? scores : null;
    } catch (err) {
      this.logger.warn(
        `OpenAI moderation unreachable (${(err as Error).name})`,
      );
      return null;
    }
  }
}

function fromHits(hits: FilterHit[]): ModerationResult {
  return hits.length
    ? {
        verdict: hits[0].severity,
        reason: `wordlist:${hits[0].category}:${hits[0].term}`,
        toxicity: null,
        source: 'wordlist',
      }
    : { verdict: 'allow', reason: null, toxicity: null, source: 'none' };
}

/** Turns provider scores into a verdict using its thresholds. */
export function judge(
  scores: Record<string, number>,
  thresholds: Thresholds,
  provider: 'perspective' | 'openai',
  toxicity: number | undefined,
): ModerationResult {
  let verdict: Verdict = 'allow';
  let reason: string | null = null;
  for (const [attr, [flagAt, blockAt]] of Object.entries(thresholds)) {
    const v = scores[attr];
    if (typeof v !== 'number') continue;
    const here: Verdict =
      v >= blockAt ? 'block' : v >= flagAt ? 'flag' : 'allow';
    if (rank(here) > rank(verdict)) {
      verdict = here;
      reason = `${provider}:${attr}:${v.toFixed(2)}`;
    }
  }
  return {
    verdict,
    reason,
    toxicity: toxicity ?? null,
    source: verdict === 'allow' ? 'none' : provider,
  };
}

function maxScore(scores: Record<string, number>): number {
  return Math.max(
    0,
    ...Object.values(scores).filter((v) => typeof v === 'number'),
  );
}

function rank(v: Verdict): number {
  return v === 'block' ? 2 : v === 'flag' ? 1 : 0;
}
