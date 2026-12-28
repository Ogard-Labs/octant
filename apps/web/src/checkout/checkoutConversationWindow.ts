import type { ThreadId } from "@octant/contracts/thread-id";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import {
  decodeCodeOperationId,
  type CheckoutConversationTurn,
  type CodeOperationId,
} from "@octant/contracts";
import { refreshNewestTurns } from "@octant/domain";
import type { LoadEarlierMessagesState } from "../transcript/LoadEarlierMessages";
import type {
  CheckoutConversationMessage,
  CheckoutTurnUsage,
} from "./checkoutThreadControllerState";

/** How many turns a checkout thread opens on, and how many each Load earlier adds. */
export const CHECKOUT_CONVERSATION_PAGE_TURNS = 20;

/**
 * How many forks deep Load earlier follows a thread's lineage. The same bound
 * the whole-history read used, so a cycle a corrupt record could describe
 * ends in a refusal rather than a loop.
 */
export const MAX_CODE_FORK_LINEAGE = 32;

/** Where the inherited history of a fork goes on: one source thread's page anchor. */
export interface CodeInheritedCursor {
  readonly threadId: ThreadId;
  readonly anchor: { readonly through: CodeOperationId } | { readonly before: CodeOperationId };
  /** Threads already read on the way here, the open thread first. */
  readonly lineage: ReadonlyArray<string>;
}

/**
 * What the open thread holds of its history beyond the newest page.
 *
 * The thread's own turns come first: `ownHasEarlier` says whether any are
 * older than the oldest loaded one. A fork then continues into its source at
 * the fork point and up the lineage; `inherited` is unset until the first
 * inherited page is read, a cursor while more remains, and `complete` once
 * the start of the lineage is loaded. `offered` stays set once the thread has
 * offered earlier messages, so the row keeps its place after the last page.
 */
export interface CodeEarlierConversation {
  readonly threadKey: string | undefined;
  readonly ownHasEarlier: boolean;
  readonly inherited: CodeInheritedCursor | "complete" | undefined;
  readonly offered: boolean;
  readonly loading: "idle" | "loading" | "failed";
}

export const NO_EARLIER_CONVERSATION: CodeEarlierConversation = {
  threadKey: undefined,
  ownHasEarlier: false,
  inherited: undefined,
  offered: false,
  loading: "idle",
};

/** The page Load earlier reads next. */
export type CodeEarlierRead =
  | { readonly kind: "own"; readonly before: CodeOperationId }
  | { readonly kind: "inherited"; readonly cursor: CodeInheritedCursor }
  | { readonly kind: "none" };

/** The oldest of the thread's own turns that is loaded, or undefined when none is. */
export function oldestOwnOperation(
  messages: ReadonlyArray<CheckoutConversationMessage>,
): CodeOperationId | undefined {
  return messages.find(
    (message) => message.sourceThreadId === undefined && message.operationId !== undefined,
  )?.operationId;
}

export function nextEarlierRead(
  state: CodeEarlierConversation,
  messages: ReadonlyArray<CheckoutConversationMessage>,
  forkedFrom: ThreadWithCheckout["forkedFrom"],
): CodeEarlierRead {
  const oldest = oldestOwnOperation(messages);
  if (state.ownHasEarlier && oldest !== undefined) return { kind: "own", before: oldest };
  if (state.inherited === "complete") return { kind: "none" };
  if (state.inherited !== undefined) return { kind: "inherited", cursor: state.inherited };
  if (forkedFrom === undefined || state.threadKey === undefined) return { kind: "none" };
  return {
    kind: "inherited",
    cursor: {
      threadId: forkedFrom.threadId,
      anchor: { through: decodeCodeOperationId(forkedFrom.throughOperationId) },
      lineage: [state.threadKey],
    },
  };
}

/** The Load earlier row, or undefined for a thread that never had earlier messages. */
export function earlierRowState(
  state: CodeEarlierConversation,
  messages: ReadonlyArray<CheckoutConversationMessage>,
  forkedFrom: ThreadWithCheckout["forkedFrom"],
): LoadEarlierMessagesState | undefined {
  const next = nextEarlierRead(state, messages, forkedFrom);
  if (!state.offered && next.kind === "none") return undefined;
  if (state.loading !== "idle") return state.loading;
  return next.kind === "none" ? "none-left" : "idle";
}

/**
 * Join a freshly read newest window onto what the thread shows. When the
 * window's first turn is loaded, everything before it stays: earlier pages,
 * and the fork's inherited turns before them. Otherwise the window replaces
 * the thread's own turns; the inherited turns stay only while the window
 * reaches the thread's first turn, since only then do they still touch it.
 */
export function joinNewestWindow(
  current: ReadonlyArray<CheckoutConversationMessage>,
  newest: ReadonlyArray<CheckoutConversationMessage>,
  hasEarlier: boolean,
): {
  readonly kind: "spliced" | "replaced";
  readonly messages: ReadonlyArray<CheckoutConversationMessage>;
} {
  const refreshed = refreshNewestTurns(current, newest, (message) => message.id);
  if (refreshed.kind === "spliced") return { kind: "spliced", messages: refreshed.turns };
  if (hasEarlier) return { kind: "replaced", messages: newest };
  const inherited = current.filter((message) => message.sourceThreadId !== undefined);
  return { kind: "replaced", messages: [...inherited, ...newest] };
}

/**
 * Each loaded own turn's usage, oldest first, so the latest figures in the
 * total are the newest turn's. Turns the page read just carried take their
 * figure from it; others keep the figure already held, live reports included.
 */
export function loadedTurnUsage(
  messages: ReadonlyArray<CheckoutConversationMessage>,
  read: ReadonlyArray<CheckoutConversationTurn>,
  held: ReadonlyMap<string, CheckoutTurnUsage>,
): Map<string, CheckoutTurnUsage> {
  const fromRead = new Map(read.map((turn) => [String(turn.operationId), turn.usage]));
  const usage = new Map<string, CheckoutTurnUsage>();
  for (const message of messages) {
    if (message.sourceThreadId !== undefined || message.operationId === undefined) continue;
    const key = String(message.operationId);
    if (usage.has(key)) continue;
    const figure = fromRead.has(key) ? fromRead.get(key) : held.get(key);
    if (figure !== undefined) usage.set(key, figure);
  }
  return usage;
}
