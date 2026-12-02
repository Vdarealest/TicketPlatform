import { Injectable, Logger } from '@nestjs/common';
import { scanText } from './word-filter';

export type Verdict = 'allow' | 'flag' | 'block';

export interface ModerationResult {
  verdict: Verdict;
  /** Short machine-readable reason, kept on the review for the admin. */
  reason: string | null;
  /** Perspective TOXICITY score 0..1, when Perspective could score the text. */
  toxicity: number | null;
  /** What decided: the word list, Perspective, or nothing objected. */
  source: 'wordlist' | 'perspective' | 'none';
}

/** Perspective attribute → [flag at, block at]. */
const THRESHOLDS: Record<string, [number, number]> = {
  TOXICITY: [0.7, 0.92],
  SEVERE_TOXICITY: [0.5, 0.8],
  IDENTITY_ATTACK: [0.5, 0.8],
  THREAT: [0.5, 0.8],
  INSULT: [0.7, 0.92],
  PROFANITY: [0.7, 0.95],
};

const PERSPECTIVE_URL =
  'https://commentanalyzer.googleapis.com/v1alpha1/comments:analyze';
const TIMEOUT_MS = 4000;

interface PerspectiveResponse {
  attributeScores?: Record<string, { summaryScore?: { value?: number } }>;
  detectedLanguages?: string[];
}

/**
 * Screens review text before it is shown.
 *
 * 1. The offline word list (word-filter.ts) always runs. It is the only
 *    check for Vietnamese, which Perspective does not support.
 * 2. Perspective API (Google Jigsaw) scores the text when PERSPECTIVE_API_KEY
 *    is set. It detects the language itself; for one it does not support it
 *    answers 400 LANGUAGE_NOT_SUPPORTED_BY_ATTRIBUTE, which is expected here,
 *    not an error. A timeout or outage never stops a review: the word list's
 *    verdict stands.
 *
 * The stricter of the two verdicts wins: block > flag > allow.
 */
@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  get perspectiveEnabled(): boolean {
    return !!process.env.PERSPECTIVE_API_KEY;
  }

  async assess(text: string): Promise<ModerationResult> {
    const hits = scanText(text);
    let result: ModerationResult = hits.length
      ? {
          verdict: hits[0].severity,
          reason: `wordlist:${hits[0].category}:${hits[0].term}`,
          toxicity: null,
          source: 'wordlist',
        }
      : { verdict: 'allow', reason: null, toxicity: null, source: 'none' };

    // Already blocked: nothing Perspective says can make it stricter.
    if (result.verdict === 'block' || !this.perspectiveEnabled) return result;

    const scored = await this.scoreWithPerspective(text);
    if (!scored) return result;

    const fromPerspective = this.judge(scored);
    if (rank(fromPerspective.verdict) > rank(result.verdict)) {
      result = fromPerspective;
    } else {
      result = { ...result, toxicity: fromPerspective.toxicity };
    }
    return result;
  }

  /** Turns Perspective scores into a verdict using THRESHOLDS. */
  judge(scores: Record<string, number>): ModerationResult {
    let verdict: Verdict = 'allow';
    let reason: string | null = null;
    for (const [attr, [flagAt, blockAt]] of Object.entries(THRESHOLDS)) {
      const v = scores[attr];
      if (v === undefined) continue;
      const here: Verdict =
        v >= blockAt ? 'block' : v >= flagAt ? 'flag' : 'allow';
      if (rank(here) > rank(verdict)) {
        verdict = here;
        reason = `perspective:${attr}:${v.toFixed(2)}`;
      }
    }
    return {
      verdict,
      reason,
      toxicity: scores.TOXICITY ?? null,
      source: verdict === 'allow' ? 'none' : 'perspective',
    };
  }

  /** Attribute → score, or null when Perspective could not score the text. */
  private async scoreWithPerspective(
    text: string,
  ): Promise<Record<string, number> | null> {
    const body = {
      comment: { text },
      requestedAttributes: Object.fromEntries(
        Object.keys(THRESHOLDS).map((a) => [a, {}]),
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
          this.logger.warn(
            `Perspective answered ${res.status}; using the word list only`,
          );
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
      this.logger.warn(
        `Perspective unreachable (${(err as Error).name}); using the word list only`,
      );
      return null;
    }
  }
}

function rank(v: Verdict): number {
  return v === 'block' ? 2 : v === 'flag' ? 1 : 0;
}
