import type { ReadAloud } from "./readAloud";

/**
 * The reply still being read when the app's lock closed its screens. It goes on
 * from the audio the phone holds, with no screen and no computer, until the
 * screen of its thread takes it back. There is never more than one.
 */
let parked: { readonly thread: string; readonly readAloud: ReadAloud } | undefined;
let unclaimed: ReturnType<typeof setTimeout> | undefined;

/** Long enough for the place the person left to be drawn again. */
const CLAIM_WITHIN_MS = 5_000;

export function parkReading(thread: string, readAloud: ReadAloud, speed: number): void {
  void endParkedReading();
  readAloud.bind({
    speed: () => speed,
    synthesize: async () => ({ status: "refused", category: "unavailable", message: "" }),
    onChange: () => undefined,
  });
  parked = { thread, readAloud };
}

/** The reading of this thread, given to its screen. Another thread's stays parked. */
export function claimReading(thread: string): ReadAloud | undefined {
  if (parked?.thread !== thread) return undefined;
  clearTimeout(unclaimed);
  const { readAloud } = parked;
  parked = undefined;
  return readAloud;
}

/** Ends it, as a new reading and an unclaimed one do. */
export async function endParkedReading(): Promise<void> {
  clearTimeout(unclaimed);
  const held = parked;
  parked = undefined;
  await held?.readAloud.stop();
}

/**
 * The app is unlocked and draws its places. A reading whose thread is not among
 * them would have no Stop in the app, so it ends.
 */
export function awaitReadingClaim(): () => void {
  clearTimeout(unclaimed);
  unclaimed = setTimeout(() => void endParkedReading(), CLAIM_WITHIN_MS);
  return () => clearTimeout(unclaimed);
}
