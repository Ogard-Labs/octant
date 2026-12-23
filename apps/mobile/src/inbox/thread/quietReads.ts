import type { RefreshOptions } from "./threadTypes";

type QuietReadOptions = Pick<RefreshOptions, "transcriptOnly">;

interface QuietReads<Outcome> {
  /** Read now, or once more after the read under way; says how the read that covers this ask ended. */
  readonly ask: (options: QuietReadOptions) => Promise<Outcome | undefined>;
  /** Drop the read still waiting its turn; its asks end with nothing. */
  readonly cancel: () => void;
}

/**
 * How long a read holds the others back. A connection that died without a word
 * (Wi-Fi left behind, the app put away) can leave its read open for good.
 */
export const QUIET_READ_HOLD_MS = 15_000;

/**
 * One quiet read of a thread at a time. A running turn asks for one at every
 * tool step, faster than a phone's connection answers, so everything asked
 * during a read shares a single read after it: that one starts late enough to
 * hold what each of them asked for. A read still out after `QUIET_READ_HOLD_MS`
 * ends as `overdue` for those who asked and gives up its place. It may land
 * later, so the reader must drop what a newer read already replaced.
 */
export function createQuietReads<Outcome>(
  read: (options: QuietReadOptions) => Promise<Outcome | undefined>,
  overdue: Outcome,
): QuietReads<Outcome> {
  let reading = false;
  let next:
    | {
        transcriptOnly: boolean;
        readonly outcome: Promise<Outcome | undefined>;
        readonly settle: (outcome: Promise<Outcome | undefined> | undefined) => void;
      }
    | undefined;

  const run = async (options: QuietReadOptions): Promise<Outcome | undefined> => {
    reading = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const held = new Promise<Outcome>((resolve) => {
      timer = setTimeout(() => resolve(overdue), QUIET_READ_HOLD_MS);
    });
    try {
      return await Promise.race([read(options), held]);
    } finally {
      clearTimeout(timer);
      reading = false;
      const waiting = next;
      next = undefined;
      if (waiting !== undefined) waiting.settle(run({ transcriptOnly: waiting.transcriptOnly }));
    }
  };

  return {
    ask: (options) => {
      const transcriptOnly = options.transcriptOnly === true;
      if (!reading) return run({ transcriptOnly });
      if (next === undefined) {
        let settle: (outcome: Promise<Outcome | undefined> | undefined) => void = () => undefined;
        const outcome = new Promise<Outcome | undefined>((resolve) => {
          settle = resolve;
        });
        next = { transcriptOnly, outcome, settle };
      } else if (!transcriptOnly) next.transcriptOnly = false;
      return next.outcome;
    },
    cancel: () => {
      next?.settle(undefined);
      next = undefined;
    },
  };
}
