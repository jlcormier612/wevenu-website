/** Same retry envelope as QuickBooks — ~1 day of transient retries then dead-letter. */

export const MAX_ATTEMPTS = 8;

const BASE_DELAY_MS = 60_000;
const MAX_DELAY_MS = 6 * 60 * 60_000;

export function computeBackoffMs(attemptCount: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** attemptCount, MAX_DELAY_MS);
}

export function computeNextAttemptAt(attemptCount: number): string {
  return new Date(Date.now() + computeBackoffMs(attemptCount)).toISOString();
}
