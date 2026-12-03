import * as crypto from 'crypto';

/**
 * Constant-time comparison for secrets sent by a caller (the SePay API key).
 *
 * `===` returns at the first differing character, so response timing leaks
 * how much of a guessed key was right. timingSafeEqual always compares every
 * byte. It throws on unequal lengths, so that case (and a missing value) is
 * answered up front: knowing the length does not help guess the key.
 */
export function signaturesMatch(expected: string, received: unknown): boolean {
  if (typeof received !== 'string' || received.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(
    Buffer.from(expected, 'utf8'),
    Buffer.from(received, 'utf8'),
  );
}
