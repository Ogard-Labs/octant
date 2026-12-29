/** What a host's answer says of one picture, video or font. */
interface MayCome {
  readonly onItsWay?: true | undefined;
}

const FIRST_WAIT_MS = 5_000;
const LONGEST_WAIT_MS = 10 * 60_000;

/** Whether one of them is still to come to the host from another computer. */
export const anyOnItsWay = (things: ReadonlyArray<object> | undefined): boolean =>
  things?.some((thing: MayCome) => thing.onItsWay === true) === true;

/**
 * Asks the host for what an artifact shows, and again for as long as some of
 * it is on its way to the host from another computer: soon at first, and then
 * after about as long as it has waited so far. What came first stays when a
 * later ask fails. Answers how to stop.
 */
export function askUntilHere<Answer>(given: {
  /** Undefined where the host could not answer. */
  readonly ask: () => Promise<Answer | undefined>;
  readonly isOnItsWay: (answer: Answer) => boolean;
  readonly told: (answer: Answer) => void;
  /** There was no answer at all. */
  readonly failed?: () => void;
}): () => void {
  let isStopped = false;
  let hasAnswer = false;
  let waitMs = FIRST_WAIT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ask = async (): Promise<void> => {
    const answer = await given.ask().catch(() => undefined);
    if (isStopped) return;
    if (answer === undefined) {
      if (!hasAnswer) return given.failed?.();
    } else {
      hasAnswer = true;
      given.told(answer);
      if (!given.isOnItsWay(answer)) return;
    }
    timer = setTimeout(() => void ask(), waitMs);
    waitMs = Math.min(2 * waitMs, LONGEST_WAIT_MS);
  };
  void ask();
  return () => {
    isStopped = true;
    clearTimeout(timer);
  };
}

/**
 * The answer that was drawn already, where the new one says the same. A page
 * that is drawn from it is then not drawn anew.
 */
export function keepIfSame<Thing extends object>(
  before: ReadonlyArray<Thing> | undefined,
  now: ReadonlyArray<Thing>,
): ReadonlyArray<Thing> {
  const isSame =
    before?.length === now.length &&
    now.every((thing, at) => {
      const earlier: Partial<Record<string, unknown>> = { ...before[at] };
      const fields = Object.entries(thing);
      return (
        fields.length === Object.keys(earlier).length &&
        fields.every(([name, value]) => earlier[name] === value)
      );
    });
  return isSame ? before : now;
}
