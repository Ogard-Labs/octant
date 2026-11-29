/** The moment a sample made without a clock is placed at, so tests and fixtures stay put. */
export const FIXED_SAMPLE_TIME = "2026-08-10T09:30:00.000Z";

/**
 * The sample workspace's times. Every seeded time is measured back from `now`,
 * the moment the sample was made; `stamp` is the moment of something the
 * person does in it. The offline demo and the development preview read the
 * device's clock, so a store reviewer sees recent threads and a sent message
 * carries the time it was sent. Until 2026-11-29 the demo placed every thread
 * at one fixed date, which a phone read as 111 days old.
 */
export interface SampleClock {
  readonly now: string;
  /** Forty-five minutes before `now`, when the seeded threads began. */
  readonly earlier: string;
  /** `minutes` before `now`; a negative count is after it. */
  readonly ago: (minutes: number) => string;
  readonly stamp: () => string;
}

export function sampleClock(read: () => Date = () => new Date(FIXED_SAMPLE_TIME)): SampleClock {
  const nowMs = read().getTime();
  const ago = (minutes: number) => new Date(nowMs - minutes * 60_000).toISOString();
  return { now: ago(0), earlier: ago(45), ago, stamp: () => read().toISOString() };
}
