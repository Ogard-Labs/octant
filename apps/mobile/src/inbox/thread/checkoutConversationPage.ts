import {
  loadMobileCheckoutConversation,
  type MobileCheckoutConversation,
  type MobileRemoteTransport,
} from "@octant/client-runtime";

/**
 * The page to show: the anchored one while the reader stays on an earlier
 * page, else the newest. A search hit missing from the newest page is read
 * through its turn; the page is anchored only while it really ends before the
 * newest turn (a host that no longer holds the turn answers the newest).
 */
export async function loadCheckoutConversationPage(
  transport: MobileRemoteTransport,
  threadId: string,
  anchor: string | undefined,
  focus: string | undefined,
  knownText?: ReadonlyMap<string, string>,
): Promise<{
  readonly loaded: MobileCheckoutConversation;
  readonly anchoredAt: string | undefined;
}> {
  const known = knownText === undefined ? {} : { knownText };
  if (anchor !== undefined) {
    const loaded = await loadMobileCheckoutConversation(transport, threadId, {
      through: anchor,
      ...known,
    });
    return { loaded, anchoredAt: loaded.hasLater ? anchor : undefined };
  }
  const newest = await loadMobileCheckoutConversation(transport, threadId, known);
  if (
    focus === undefined ||
    !newest.hasEarlier ||
    newest.turns.some((turn) => turn.operationId === focus)
  ) {
    return { loaded: newest, anchoredAt: undefined };
  }
  const earlier = await loadMobileCheckoutConversation(transport, threadId, {
    through: focus,
    ...known,
  });
  return { loaded: earlier, anchoredAt: earlier.hasLater ? focus : undefined };
}

/**
 * Whether a turn is still under way: the newest one while the agent works on
 * it, which the host calls "incomplete", or one held for the person, which it
 * calls "waiting". An older "incomplete" turn is one whose end the host never
 * saw, so nothing on it is still running.
 */
export function isCheckoutTurnUnderWay(
  conversation: Pick<MobileCheckoutConversation, "hasLater"> & {
    readonly turns: ReadonlyArray<
      Pick<MobileCheckoutConversation["turns"][number], "operationId" | "status">
    >;
  },
  turn: Pick<MobileCheckoutConversation["turns"][number], "operationId" | "status">,
): boolean {
  if (turn.status === "waiting") return true;
  return (
    turn.status === "incomplete" &&
    !conversation.hasLater &&
    conversation.turns.at(-1)?.operationId === turn.operationId
  );
}

/** A turn stopped at a provider usage limit: waiting, with hours possibly left to its reset. */
function parkedAtUsageLimit(
  turn: Pick<MobileCheckoutConversation["turns"][number], "status" | "usageLimit">,
): boolean {
  return turn.status === "waiting" && turn.usageLimit !== undefined;
}

/**
 * Whether the phone keeps re-reading the thread: its newest turn runs, or a
 * turn waits. A running turn is followed through its operation frames while
 * they arrive (useCheckoutThread), and this stands for the reads that cover it
 * otherwise: without it a running reply, and a message sent into it, shows only
 * at the next refresh.
 * A turn parked at a usage limit does not count: it waits for a reset that may
 * be hours away, and the phone read it every 750 ms until then. The screen
 * reads again when the reset comes. It decides reading alone; whether a turn is
 * drawn and stopped as running is `isCheckoutTurnUnderWay`.
 */
export function rereadsCheckoutThread(
  turns: ReadonlyArray<Pick<MobileCheckoutConversation["turns"][number], "status" | "usageLimit">>,
): boolean {
  return (
    turns.at(-1)?.status === "incomplete" ||
    turns.some((turn) => turn.status === "waiting" && !parkedAtUsageLimit(turn))
  );
}

/**
 * Whether the phone takes a light look, now and then, for a turn started on
 * another device: it shows the newest turns and none of them runs. A turn
 * that runs is re-read already, and an anchored search page stays in place.
 */
export function looksForTurnStartedElsewhere(
  shown: MobileCheckoutConversation | undefined,
): boolean {
  return shown !== undefined && !shown.hasLater && !rereadsCheckoutThread(shown.turns);
}

/**
 * Whether the light look at the newest turn calls for reading the page again:
 * the host's newest turn is not the one shown, even if it already finished,
 * or the shown one runs or waits again.
 */
export function refreshesForNewestTurn(
  shown: MobileCheckoutConversation,
  newest:
    | Pick<MobileCheckoutConversation["turns"][number], "operationId" | "status" | "usageLimit">
    | null
    | undefined,
): boolean {
  if (newest === undefined || newest === null) return false;
  const last = shown.turns.at(-1);
  // The same turn, still parked at its limit: nothing to read until it resumes.
  if (
    newest.operationId === last?.operationId &&
    parkedAtUsageLimit(newest) &&
    last !== undefined &&
    parkedAtUsageLimit(last)
  ) {
    return false;
  }
  return (
    newest.operationId !== shown.turns.at(-1)?.operationId ||
    newest.status === "incomplete" ||
    newest.status === "waiting"
  );
}
