import { decodeLocalUsageHistoryRequest } from "@octant/contracts";
import {
  usageHistoryWindow,
  type UsageHistoryRange,
  type UsageHistoryReading,
} from "@octant/domain/usage-history-presentation";
import type { LocalUsageHistoryClient } from "./providerUsageHistoryClient";

/** The most answers one reading asks for before it waits for the person. */
export const USAGE_HISTORY_READ_LIMIT = 512;
const PAUSE_MS = 250;

/**
 * Reads one period of the computer's local usage history to its end. The host
 * imports a long history in bounded steps, so it is asked again while it says
 * there is more, and `onReading` hears where it stands after each answer.
 *
 * The first read asks for the host's last completed reading of this view, so
 * an unchanged history paints at once instead of climbing through a fresh
 * import's subtotals. An unfinished scan never replaces that earlier total.
 * Nothing is reported once `signal` is aborted. Resolves with the failure
 * that ended the read, when one did.
 */
export async function readUsageHistoryToEnd(input: {
  readonly client: LocalUsageHistoryClient;
  readonly range: UsageHistoryRange;
  readonly timeZone: string;
  readonly signal: AbortSignal;
  readonly previous?: UsageHistoryReading["data"];
  readonly onReading: (reading: UsageHistoryReading) => void;
  readonly now?: () => number;
  readonly pause?: (signal: AbortSignal) => Promise<void>;
}): Promise<unknown> {
  const { client, signal, onReading } = input;
  const request = decodeLocalUsageHistoryRequest({
    ...usageHistoryWindow(input.range, (input.now ?? Date.now)()),
    timeZone: input.timeZone,
  });
  let shown = input.previous;
  const say = (state: Omit<UsageHistoryReading, "data">) =>
    onReading({ ...state, ...(shown === undefined ? {} : { data: shown }) });
  say({ busy: true, failed: false });
  try {
    for (let batch = 0; batch < USAGE_HISTORY_READ_LIMIT && !signal.aborted; batch += 1) {
      const data = await client.load(
        batch === 0 ? { ...request, preferLastRead: true } : request,
        signal,
      );
      if (signal.aborted) return undefined;
      const scanning = data.coverage.some((source) => source.hasMore);
      const more = scanning || data.fromLastRead === true;
      const paused = scanning && batch === USAGE_HISTORY_READ_LIMIT - 1;
      // A last reading is a total from an earlier opening; an unfinished scan
      // of this one is not, so the earlier total stays on screen until this
      // read completes instead of being replaced by a subtotal.
      if (!(shown?.fromLastRead === true && data.fromLastRead !== true && scanning)) shown = data;
      say({ busy: more && !paused, failed: false, paused });
      if (!more || paused) return undefined;
      await (input.pause ?? pauseImport)(signal);
    }
    return undefined;
  } catch (error) {
    if (signal.aborted) return undefined;
    say({ busy: false, failed: true });
    return error;
  }
}

function pauseImport(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, PAUSE_MS);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}
