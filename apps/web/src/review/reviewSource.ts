import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { FinishedReceiptClient } from "@octant/client-runtime/finished-receipt-client";
import {
  CheckoutThreadClientFailure,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import {
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  decodeThreadId,
  type CodeBoardCard,
  type CodeCheckoutId,
  type CheckoutConversationTurn,
  type ThreadFinishedReceipt,
  type WorkBoardCard,
} from "@octant/contracts";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import { observeCheckoutThreadDiff } from "../checkout/observeCheckoutThreadDiff";
import {
  readConversationEvidence,
  readConversationText,
} from "../checkout/checkoutThreadControllerState";
import { parseUnifiedDiff, type ParsedDiffFile } from "../checkout/unifiedDiff";
import type { ReviewCheckKind, ReviewEntry } from "./reviewModel";
import { reviewEntryKey } from "./reviewModel";

/**
 * What the host already knows about a finished thread, one read per mode.
 * A field the host does not report is absent: the page says nothing about a
 * fact it was not told.
 */
export interface ReviewFacts {
  readonly finishedAt?: string;
  readonly changes?: {
    readonly files: number;
    readonly insertions: number;
    readonly deletions: number;
  };
  readonly check: ReviewCheckKind;
  readonly branch?: string;
  readonly base?: string;
  readonly commits?: number;
  /** The checkout a checkout thread's diff is read from. */
  readonly checkoutId?: CodeCheckoutId;
  /** Artifacts a folder thread produced, as its board card counts them. */
  readonly artifacts?: number;
}

export interface ReviewReply {
  readonly text: string;
  /** How the last turn ended, so a failed or stopped turn is not read as an answer. */
  readonly outcome: "completed" | "stopped" | "failed";
  /** Paths a folder turn reports it wrote; Code reads its files from the diff instead. */
  readonly wrotePaths?: ReadonlyArray<string>;
}

export interface ReviewOctantCheck {
  readonly verdict: "passed" | "failed" | "running" | "inconclusive";
}

export type ReviewDiff =
  | { readonly status: "ready"; readonly files: ReadonlyArray<ParsedDiffFile>; truncated: boolean }
  | { readonly status: "clean" }
  | { readonly status: "unavailable"; readonly message: string };

export interface ReviewSource {
  readonly loadFacts: (
    entries: ReadonlyArray<ReviewEntry>,
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<string, ReviewFacts>>;
  readonly loadReply: (entry: ReviewEntry, signal: AbortSignal) => Promise<ReviewReply | undefined>;
  /** Code only: the newest repository test result the host still holds. */
  readonly loadOctantCheck?: (
    entry: ReviewEntry,
    facts: ReviewFacts | undefined,
    signal: AbortSignal,
  ) => Promise<ReviewOctantCheck | undefined>;
  /** Code only: what the thread changed. Absent for modes with no checkout. */
  readonly loadDiff?: (
    entry: ReviewEntry,
    facts: ReviewFacts | undefined,
    signal: AbortSignal,
  ) => Promise<ReviewDiff | undefined>;
  /** Work and Code: the newest host-built finished receipt for this thread, if any. */
  readonly loadFinishedReceipt?: (
    entry: ReviewEntry,
    signal: AbortSignal,
  ) => Promise<ThreadFinishedReceipt | undefined>;
}

export interface ReviewSourceClients {
  readonly [THREAD_ROUTE.checkout]: CheckoutThreadClient;
  readonly [THREAD_ROUTE.folder]: Pick<FolderThreadClient, "queryBoard">;
  readonly folderTurns?: Pick<FolderTurnClient, "transcript">;
  readonly [THREAD_ROUTE.text]: Pick<FolderlessThreadClient, "thread">;
  readonly finishedReceipts?: Pick<FinishedReceiptClient, "receipts">;
  readonly nextUuid?: () => string;
}

const CHECK_BY_CODE_STATE: Readonly<Record<CodeBoardCard["checks"]["state"], ReviewCheckKind>> = {
  passing: "passed",
  failing: "failing",
  pending: "pending",
  unknown: "none",
};

export function codeReviewFacts(card: CodeBoardCard): ReviewFacts {
  const changed = card.changedFiles;
  return {
    check: CHECK_BY_CODE_STATE[card.checks.state],
    checkoutId: card.checkoutId,
    ...(card.lastMeaningfulActivityAt === null
      ? {}
      : { finishedAt: card.lastMeaningfulActivityAt }),
    ...(changed.kind === "observed"
      ? {
          changes: {
            files: changed.changedPathCount,
            insertions: changed.insertions,
            deletions: changed.deletions,
          },
          commits: changed.committedAhead,
        }
      : {}),
    ...(card.worktree.kind === "available" && card.worktree.head.kind === "branch"
      ? { branch: card.worktree.head.name }
      : {}),
    ...(card.linkedPullRequest.kind === "linked"
      ? { base: card.linkedPullRequest.baseBranch }
      : {}),
  };
}

function workReviewFacts(card: WorkBoardCard): ReviewFacts {
  return {
    check: "none",
    ...(card.lastMeaningfulActivityAt === null
      ? {}
      : { finishedAt: card.lastMeaningfulActivityAt }),
    ...(card.artifacts.count === 0 ? {} : { artifacts: card.artifacts.count }),
  };
}

/**
 * Whether each client's host has the conversation window read, once the first
 * read has found out. The page reads many threads at once, so the answer is
 * shared as a promise: the first read is the probe, and the others wait for
 * it rather than each asking an older host for a route it does not have.
 */
const conversationWindowSupport = new WeakMap<CheckoutThreadClient, Promise<boolean>>();

/** The newest turn from a one-turn window, or `unsupported` on a host with no window route. */
async function readNewestWindowTurn(
  client: CheckoutThreadClient & Required<Pick<CheckoutThreadClient, "conversationWindow">>,
  threadId: ReturnType<typeof decodeThreadId>,
  signal: AbortSignal,
): Promise<{ readonly turn: CheckoutConversationTurn | undefined } | "unsupported"> {
  const known = conversationWindowSupport.get(client);
  if (known !== undefined && !(await known)) return "unsupported";
  let settle: ((supported: boolean) => void) | undefined;
  if (known === undefined) {
    conversationWindowSupport.set(
      client,
      new Promise<boolean>((resolve) => {
        settle = resolve;
      }),
    );
  }
  try {
    const window = await client.conversationWindow(threadId, { limit: 1 }, signal);
    settle?.(true);
    return { turn: window.turns.at(-1) };
  } catch (error) {
    if (error instanceof CheckoutThreadClientFailure && error.status === 404) {
      conversationWindowSupport.set(client, Promise.resolve(false));
      settle?.(false);
      return "unsupported";
    }
    // Neither answered nor refused: the next read asks again.
    if (settle !== undefined) conversationWindowSupport.delete(client);
    settle?.(true);
    throw error;
  }
}

/**
 * The newest turn of a checkout thread, read the way the thread's own transcript
 * reads it, without activating the thread: opening a thread to see its last
 * answer would spend its unread mark.
 *
 * One newest-first window of one turn, so the cost does not walk the thread's
 * pages. A host without the window read is walked page by page instead.
 */
async function readLastCheckoutTurn(
  client: CheckoutThreadClient,
  threadId: ReturnType<typeof decodeThreadId>,
  signal: AbortSignal,
): Promise<CheckoutConversationTurn | undefined> {
  if (typeof client.conversationWindow === "function") {
    const read = await readNewestWindowTurn(
      client as CheckoutThreadClient & Required<Pick<CheckoutThreadClient, "conversationWindow">>,
      threadId,
      signal,
    );
    if (read !== "unsupported") return read.turn;
  }
  let cursor = 0;
  let last: CheckoutConversationTurn | undefined;
  for (let pageIndex = 0; pageIndex < 100; pageIndex += 1) {
    const page = await client.conversation(
      threadId,
      cursor,
      MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
      signal,
    );
    const tail = page.turns.at(-1);
    if (tail !== undefined) last = tail;
    if (!page.hasMore || page.nextCursor <= cursor) break;
    cursor = page.nextCursor;
  }
  return last;
}

async function readCodeReply(
  client: CheckoutThreadClient,
  entry: ReviewEntry,
  signal: AbortSignal,
): Promise<ReviewReply | undefined> {
  const threadId = decodeThreadId(entry.threadId);
  const turn = await readLastCheckoutTurn(client, threadId, signal);
  if (turn === undefined) return undefined;
  const evidence = await readConversationEvidence(client, threadId, [turn], signal);
  const parts: string[] = [];
  for (const reference of turn.assistant) {
    const part = await readConversationText(
      client,
      threadId,
      turn.operationId,
      reference.contentId,
      evidence,
      signal,
    );
    if (part !== undefined) parts.push(part);
  }
  const text = parts.join("").trim();
  return {
    text: text === "" ? (turn.failure?.message ?? "") : text,
    outcome:
      turn.status === "completed" ? "completed" : turn.status === "failed" ? "failed" : "stopped",
  };
}

async function readFolderlessReply(
  client: Pick<FolderlessThreadClient, "thread">,
  entry: ReviewEntry,
): Promise<ReviewReply | undefined> {
  const view = await client.thread(decodeThreadId(entry.threadId));
  const contentById = new Map(view.contents.map((content) => [String(content.contentId), content]));
  const attempt = activeFolderlessTurns(view.turns).at(-1)?.attempts.at(-1);
  if (attempt === undefined) return undefined;
  const text = attempt.responseRefs
    .map((reference) => contentById.get(String(reference.contentId))?.body ?? "")
    .join("")
    .trim();
  return {
    text,
    outcome:
      attempt.outcome === "completed"
        ? "completed"
        : attempt.outcome === "failed"
          ? "failed"
          : "stopped",
  };
}

async function readWorkReply(
  client: Pick<FolderTurnClient, "transcript">,
  entry: ReviewEntry,
  signal: AbortSignal,
): Promise<ReviewReply | undefined> {
  const transcript = await client.transcript(decodeThreadId(entry.threadId), signal);
  const turn = transcript.turns.at(-1);
  if (turn === undefined) return undefined;
  return {
    text: (turn.response ?? turn.failure?.message ?? "").trim(),
    outcome:
      turn.status === "completed" ? "completed" : turn.status === "failed" ? "failed" : "stopped",
    ...(turn.wroteFiles === undefined || turn.wroteFiles.paths.length === 0
      ? {}
      : { wrotePaths: turn.wroteFiles.paths }),
  };
}

export function createReviewSource(clients: ReviewSourceClients): ReviewSource {
  const nextUuid = clients.nextUuid ?? (() => globalThis.crypto.randomUUID());
  // When each checkout thread's last turn ended. The board's own activity time moves
  // whenever anything touches the thread, including this page reading its diff,
  // so a thread whose changes had been looked at would read "just now" and sort
  // last. The turn's own end does not move until the thread runs again, and a
  // thread that runs leaves the list and drops out of this cache with it.
  const turnEndedAt = new Map<string, string>();
  return {
    async loadFacts(entries, signal) {
      const facts = new Map<string, ReviewFacts>();
      const wanted = (mode: ReviewEntry["mode"]) =>
        new Set(entries.filter((entry) => entry.mode === mode).map((entry) => entry.threadId));
      const codeIds = wanted(THREAD_ROUTE.checkout);
      const workIds = wanted(THREAD_ROUTE.folder);
      for (const known of turnEndedAt.keys()) {
        if (!codeIds.has(known)) turnEndedAt.delete(known);
      }
      // One mode's board failing leaves the other's facts in place; a row with
      // no facts still lists, it just says less.
      const [code, work] = await Promise.allSettled([
        codeIds.size === 0 ? undefined : clients[THREAD_ROUTE.checkout].queryBoard({ version: 1 }),
        workIds.size === 0 ? undefined : clients[THREAD_ROUTE.folder].queryBoard({ version: 1 }),
        ...[...codeIds]
          .filter((threadId) => !turnEndedAt.has(threadId))
          .map(async (threadId) => {
            const turn = await readLastCheckoutTurn(
              clients[THREAD_ROUTE.checkout],
              decodeThreadId(threadId),
              signal,
            );
            if (turn !== undefined) turnEndedAt.set(threadId, String(turn.updatedAt));
          }),
      ]);
      if (code.status === "fulfilled" && code.value !== undefined) {
        for (const card of code.value.cards) {
          const threadId = String(card.threadId);
          if (codeIds.has(threadId)) {
            const ended = turnEndedAt.get(threadId);
            facts.set(reviewEntryKey({ mode: THREAD_ROUTE.checkout, threadId }), {
              ...codeReviewFacts(card),
              ...(ended === undefined ? {} : { finishedAt: ended }),
            });
          }
        }
      }
      if (work.status === "fulfilled" && work.value !== undefined) {
        for (const card of work.value.cards) {
          if (workIds.has(String(card.threadId))) {
            facts.set(
              reviewEntryKey({ mode: THREAD_ROUTE.folder, threadId: String(card.threadId) }),
              workReviewFacts(card),
            );
          }
        }
      }
      return facts;
    },
    async loadReply(entry, signal) {
      if (entry.mode === THREAD_ROUTE.checkout)
        return await readCodeReply(clients[THREAD_ROUTE.checkout], entry, signal);
      if (entry.mode === THREAD_ROUTE.text)
        return await readFolderlessReply(clients[THREAD_ROUTE.text], entry);
      if (clients.folderTurns === undefined) return undefined;
      return await readWorkReply(clients.folderTurns, entry, signal);
    },
    async loadOctantCheck(entry, facts) {
      if (entry.mode !== THREAD_ROUTE.checkout || facts?.checkoutId === undefined) return undefined;
      const read = clients[THREAD_ROUTE.checkout].readTestStatus?.bind(
        clients[THREAD_ROUTE.checkout],
      );
      if (read === undefined) return undefined;
      const status = await read(decodeThreadId(entry.threadId), facts.checkoutId);
      const result = status.result;
      if (result === undefined) return undefined;
      if (result.state === "running") return { verdict: "running" };
      if (result.state === "completed") {
        if (result.verdict === "passed") return { verdict: "passed" };
        if (result.verdict === "failed") return { verdict: "failed" };
        return { verdict: "inconclusive" };
      }
      return { verdict: result.state === "failed" ? "failed" : "inconclusive" };
    },
    async loadDiff(entry, facts, signal) {
      if (entry.mode !== THREAD_ROUTE.checkout || facts?.checkoutId === undefined) return undefined;
      const threadId = decodeThreadId(entry.threadId);
      const projection = await observeCheckoutThreadDiff(clients[THREAD_ROUTE.checkout], nextUuid, {
        checkoutId: facts.checkoutId,
        threadId,
      });
      if (projection.state === "unavailable" || projection.state === "stale") {
        return { status: "unavailable", message: projection.message };
      }
      if (projection.state === "loading") return undefined;
      const [operationId, changedPaths, evidence] =
        projection.state === "run"
          ? [
              projection.run.operationId,
              projection.run.outcome.changedPaths,
              projection.run.outcome.diff,
            ]
          : [
              projection.observation.operationId,
              projection.observation.changedPaths,
              projection.observation.diff,
            ];
      if (changedPaths.length === 0) return { status: "clean" };
      try {
        const bytes = await clients[THREAD_ROUTE.checkout].operationContent(
          threadId,
          operationId,
          evidence.contentId,
          signal,
        );
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return {
          status: "ready",
          files: parseUnifiedDiff(text),
          truncated: evidence.truncated === true,
        };
      } catch (error) {
        if (signal.aborted) throw error;
        return {
          status: "unavailable",
          message: "The diff could not be read from this computer.",
        };
      }
    },
    async loadFinishedReceipt(entry, signal) {
      if (entry.mode === THREAD_ROUTE.text || clients.finishedReceipts === undefined)
        return undefined;
      try {
        const receipts = await clients.finishedReceipts.receipts(entry.threadId, signal);
        return receipts.at(-1);
      } catch (error) {
        if (signal.aborted) throw error;
        return undefined;
      }
    },
  };
}
