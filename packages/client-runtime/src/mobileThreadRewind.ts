import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  decodeHostAnswer,
  decodeFolderTurnRequestId,
  FolderlessThreadCommandResult,
  CheckoutThreadCommandResult,
  FolderThreadCommandResult,
  FolderThreadRewindResult,
  type FolderlessContentBody,
  type FolderlessThreadView,
  type CodeOperationCommand,
  type CodeOperationResult,
  type CodeRewindFilesUnavailableReason,
  type ThreadWithCheckout,
  type ThreadWithFolderGrant,
  type FolderTurnState,
} from "@octant/contracts";
import type { MessageSender } from "@octant/contracts/message-sender";
import { activeFolderlessTurns, decidesCodeEffectsByApproval } from "@octant/domain";
import { messageSenderOf } from "./messageSenderWords";
import { rewindFileChanges, type RewindFileChanges, type RewindFileScope } from "./rewindFiles";
import { executeMobileCodeOperation } from "./mobileCodeOperationsClient";
import {
  MobileInboxFailure,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "./mobileInboxClient";

/**
 * Fork from here and Rewind to here on the phone. The host decides every
 * effect: which turns a fork carries, what a rewind removes, and whether files
 * may come back. This module only names the point the person pressed and sends
 * the same host commands the desktop and web clients send.
 */

/** The composer after a rewind: the removed message first, any draft below it. */
export function composerAfterRewind(returned: string, draft: string): string {
  return draft.trim().length === 0 ? returned : `${returned}\n\n${draft}`;
}

/** A fork's title: the source's title with one suffix, never stacked. */
export function mobileForkTitle(sourceTitle: string, suffix: "fork" | "branch"): string {
  const base = sourceTitle.replace(/ \((?:fork|branch)(?: \d+)?\)$/, "").trim();
  return `${base.length === 0 ? "Task" : base} (${suffix})`;
}

/** Why a rewind's files cannot come back, in the words the person reads. */
export const MOBILE_REWIND_FILES_UNAVAILABLE: Readonly<
  Record<CodeRewindFilesUnavailableReason, string>
> = {
  "server-project":
    "This thread runs on a server Project, which keeps no file checkpoints. Only the conversation can go back.",
  plan: "A thread with Plan access writes no files, so there is nothing to put back.",
  unrecorded:
    "A turn after this point changed files without a recorded checkpoint, so the files cannot be put back. Rewind the conversation only.",
  unreadable: "The files could not be compared with this point.",
};
const MOBILE_REWIND_FILES_FROM_OTHER_CHECKOUT =
  "This point was saved in another checkout, so only the conversation can go back.";

/** Said when a phone cannot put files back; the conversation can still go back. */
export const MOBILE_REWIND_FILES_NEED_COMPUTER =
  "Putting files back needs your approval on the computer, which a phone cannot give. Rewind the conversation here, or restore the files at the computer.";
export const MOBILE_REWIND_NO_FILES_IN_THIS_MODE =
  "This thread keeps no file checkpoints, so only the conversation goes back.";

/**
 * Whether the phone offers the files part of a Code rewind. Under Ask first and
 * Accept edits, a phone its person paired at Full or Approve and steer
 * confirms the in-place restore on its own screen via the paired operation
 * approval flow; Read only and hub-introduced sessions stay conversation-only.
 * Under Full access the host asks nothing and allows it; the host still
 * decides, and its refusal is shown as it is.
 */
export function mobileCodeRewindFilesOffer(
  policy: ThreadWithCheckout["executionPolicy"],
  options?: { readonly canConfirmOnPhone?: boolean },
): { readonly kind: "offered" } | { readonly kind: "conversation-only"; readonly reason: string } {
  if (policy === "plan") {
    return { kind: "conversation-only", reason: MOBILE_REWIND_FILES_UNAVAILABLE.plan };
  }
  if (decidesCodeEffectsByApproval(policy) && options?.canConfirmOnPhone !== true) {
    return { kind: "conversation-only", reason: MOBILE_REWIND_FILES_NEED_COMPUTER };
  }
  return { kind: "offered" };
}

export type MobileRewindScope = "conversation" | "files" | "both";

/** What putting the files back would change, as the host previewed it. */
export type MobileRewindFiles =
  | RewindFileChanges
  | { readonly kind: "unchanged" }
  | { readonly kind: "unavailable"; readonly reason: string };

/** The scopes the dialog offers: files only where they can really come back. */
export function mobileRewindScopes(files: MobileRewindFiles): ReadonlyArray<MobileRewindScope> {
  return files.kind === "changes" ? ["both", "conversation", "files"] : ["conversation"];
}

/** What a message offers: the turn a fork runs through and the turn a rewind starts at. */
export interface MobileTurnTargets {
  /** Undefined where nothing comes before the message. */
  readonly forkThroughId?: string;
  readonly rewindFromId?: string;
  /** The person's message that returns to the composer on a rewind; none when another wrote it. */
  readonly rewindPrompt?: string;
  /** Turns the rewind removes, the first one included. */
  readonly removedTurns: number;
  /** The finished Chat reply itself, which a Side Chat can offer to its source's draft. */
  readonly reply?: { readonly turnId: string; readonly attemptId: string };
}

export interface MobileTextMessage {
  readonly content: FolderlessContentBody;
  readonly targets?: MobileTurnTargets;
}

/**
 * The messages the thread still holds, in order, each with the targets it
 * offers. A turn a rewind removed or an edit replaced is left out, as it is on
 * the desktop; Chat's `contents` also carry the text of those turns.
 */
export function mobileTextMessages(view: FolderlessThreadView): ReadonlyArray<MobileTextMessage> {
  const active = activeFolderlessTurns(view.turns);
  const activeIds = new Set(active.map((turn) => String(turn.id)));
  const turnRefs = (turn: FolderlessThreadView["turns"][number]): ReadonlyArray<string> => [
    String(turn.userMessageRef.contentId),
    ...turn.attempts.flatMap((attempt) => [
      ...attempt.responseRefs.map((ref) => String(ref.contentId)),
      ...(attempt.researchRef === undefined ? [] : [String(attempt.researchRef.contentId)]),
    ]),
  ];
  const hidden = new Set(
    view.turns.filter((turn) => !activeIds.has(String(turn.id))).flatMap((turn) => turnRefs(turn)),
  );
  // Image descriptions written by Sees images and citation snippets live in
  // `view.contents` for host history/compaction, not as chat message bubbles.
  const auxiliary = new Set<string>();
  for (const turn of view.turns) {
    for (const attempt of turn.attempts) {
      for (const image of attempt.describedImages ?? []) {
        auxiliary.add(String(image.description.contentId));
      }
    }
  }
  for (const citation of view.citations ?? []) {
    if (citation.snippetRef !== undefined) {
      auxiliary.add(String(citation.snippetRef.contentId));
    }
  }
  const byId = new Map(view.contents.map((content) => [String(content.contentId), content]));
  const targetsFor = new Map<string, MobileTurnTargets>();
  active.forEach((turn, index) => {
    const previous = active[index - 1];
    const next = active[index + 1];
    const userId = String(turn.userMessageRef.contentId);
    targetsFor.set(userId, {
      ...(previous === undefined ? {} : { forkThroughId: String(previous.id) }),
      rewindFromId: String(turn.id),
      ...(turn.delivery === undefined &&
      messageSenderOf(turn.sender, byId.get(userId)?.body) === undefined &&
      byId.has(userId)
        ? { rewindPrompt: byId.get(userId)?.body ?? "" }
        : {}),
      removedTurns: active.length - index,
    });
    // A reply carries the turn's actions on its last part, once it has finished.
    const answered = turn.attempts.filter((attempt) => attempt.outcome === "completed").at(-1);
    const lastReply = answered?.responseRefs.at(-1);
    if (answered !== undefined && lastReply !== undefined) {
      const nextUser =
        next === undefined ? undefined : byId.get(String(next.userMessageRef.contentId));
      targetsFor.set(String(lastReply.contentId), {
        forkThroughId: String(turn.id),
        ...(next === undefined ? {} : { rewindFromId: String(next.id) }),
        ...(next === undefined ||
        next.delivery !== undefined ||
        messageSenderOf(next.sender, nextUser?.body) !== undefined ||
        nextUser === undefined
          ? {}
          : { rewindPrompt: nextUser.body }),
        removedTurns: active.length - index - 1,
        reply: { turnId: String(turn.id), attemptId: String(answered.id) },
      });
    }
  });
  // Emit contents in active turn and attempt order rather than the host's
  // content-id order (random UUIDs), so prompts, retry replies, and anchored
  // handoff dividers always appear chronologically.
  const ordered: MobileTextMessage[] = [];
  const emitted = new Set<string>();
  const emit = (contentId: string): void => {
    if (emitted.has(contentId) || hidden.has(contentId) || auxiliary.has(contentId)) return;
    const content = byId.get(contentId);
    if (content === undefined) return;
    emitted.add(contentId);
    const targets = targetsFor.get(contentId);
    ordered.push(targets === undefined ? { content } : { content, targets });
  };
  for (const turn of active) {
    for (const contentId of turnRefs(turn)) emit(contentId);
  }
  for (const content of view.contents) {
    emit(String(content.contentId));
  }
  return ordered;
}

async function postJson<T>(input: {
  readonly transport: MobileRemoteTransport;
  readonly path: string;
  readonly body: unknown;
  readonly decode: (value: unknown) => T;
  readonly failure: string;
}): Promise<T> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: input.path,
    body: serializeThreadCommand(input.body),
    contentType: "application/json",
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : response.status === 409 ? "stale" : "unavailable",
      response.status === 409 ? "The thread changed on the host. Nothing changed." : input.failure,
    );
  }
  try {
    return input.decode(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      `${input.failure} The host returned an invalid response.`,
    );
  }
}

function inboxRow(
  hostId: string,
  mode: MobileInboxRow["mode"],
  thread: { readonly id: string; readonly title: string },
  freshness: string,
): MobileInboxRow {
  return { hostId, mode, threadId: thread.id, title: thread.title, status: "active", freshness };
}

/** Chat's Fork from here is the Chat branch; the host copies the text and picks provider and model. */
export async function forkMobileFolderlessThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: FolderlessThreadView["thread"];
  readonly throughTurnId: string;
}): Promise<MobileInboxRow> {
  const result = await postJson({
    transport: input.transport,
    path: THREAD_COMMAND_PATH.text,
    body: {
      kind: THREAD_COMMAND.text.branch,
      threadId: input.thread.id,
      expectedVersion: input.thread.version,
      turnId: input.throughTurnId,
      title: mobileForkTitle(input.thread.title, "branch"),
    },
    decode: decodeHostAnswer(FolderlessThreadCommandResult),
    failure: "The thread could not be forked. This thread is unchanged.",
  });
  if (result.kind !== "thread-created") {
    throw new MobileInboxFailure(
      "unavailable",
      "The thread could not be forked. This thread is unchanged.",
    );
  }
  return inboxRow(
    input.transport.hostId,
    THREAD_ROUTE.text,
    result.thread,
    result.thread.updatedAt,
  );
}

/** Rewinds a text thread in place. The caller already holds the removed message. */
export async function rewindMobileFolderlessThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: FolderlessThreadView["thread"];
  readonly fromTurnId: string;
}): Promise<void> {
  const result = await postJson({
    transport: input.transport,
    path: THREAD_COMMAND_PATH.text,
    body: {
      kind: THREAD_COMMAND.text.rewind,
      threadId: input.thread.id,
      expectedVersion: input.thread.version,
      turnId: input.fromTurnId,
    },
    decode: decodeHostAnswer(FolderlessThreadCommandResult),
    failure: "The rewind did not go through. Nothing changed.",
  });
  if (result.kind !== "thread-rewound") {
    throw new MobileInboxFailure("unavailable", "The rewind did not go through. Nothing changed.");
  }
}

/** Work's Fork from here: a new folder thread carrying the turns through one request. */
export async function forkMobileFolderThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithFolderGrant;
  readonly throughRequestId: string;
}): Promise<MobileInboxRow> {
  const result = await postJson({
    transport: input.transport,
    path: THREAD_COMMAND_PATH.folder,
    body: {
      kind: THREAD_COMMAND.folder.fork,
      threadId: decodeThreadId(globalThis.crypto.randomUUID()),
      sourceThreadId: input.thread.id,
      throughRequestId: input.throughRequestId,
      title: mobileForkTitle(input.thread.title, "fork"),
    },
    decode: decodeHostAnswer(FolderThreadCommandResult),
    failure: "The thread could not be forked. This thread is unchanged.",
  });
  if (!("kind" in result) || result.kind !== "thread-created") {
    throw new MobileInboxFailure(
      "unavailable",
      "message" in result
        ? `${result.message} This thread is unchanged.`
        : "The thread could not be forked. This thread is unchanged.",
    );
  }
  return inboxRow(
    input.transport.hostId,
    THREAD_ROUTE.folder,
    result.thread,
    result.thread.updatedAt,
  );
}

/** Rewinds a folder thread's conversation; the host returns the removed prompt. */
export async function rewindMobileFolderThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly fromRequestId: string;
}): Promise<FolderThreadRewindResult> {
  return postJson({
    transport: input.transport,
    path: THREAD_COMMAND_PATH.rewindFolderTurn,
    body: {
      kind: THREAD_COMMAND.folder.rewind,
      rewindId: decodeFolderTurnRequestId(globalThis.crypto.randomUUID()),
      threadId: input.threadId,
      fromRequestId: input.fromRequestId,
    },
    decode: decodeHostAnswer(FolderThreadRewindResult),
    failure: "The rewind did not go through. Nothing changed.",
  });
}

/** What Work's messages offer; a turn that settled has both a prompt and, once answered, a reply. */
export function mobileFolderTurnTargets(
  turns: ReadonlyArray<FolderTurnState>,
  index: number,
  role: "user" | "assistant",
): MobileTurnTargets {
  const turn = turns[index];
  const previous = turns[index - 1];
  const next = turns[index + 1];
  if (turn === undefined) return { removedTurns: 0 };
  if (role === "user") {
    return {
      ...(previous === undefined ? {} : { forkThroughId: String(previous.requestId) }),
      rewindFromId: String(turn.requestId),
      ...(messageSenderOf(turn.sender, turn.prompt) === undefined
        ? { rewindPrompt: turn.prompt }
        : {}),
      removedTurns: turns.length - index,
    };
  }
  return {
    forkThroughId: String(turn.requestId),
    ...(next === undefined
      ? {}
      : {
          rewindFromId: String(next.requestId),
          ...(messageSenderOf(next.sender, next.prompt) === undefined
            ? { rewindPrompt: next.prompt }
            : {}),
        }),
    removedTurns: turns.length - index - 1,
  };
}

/**
 * What a Code message offers. The phone holds only a thread's newest turns, so
 * the first of them offers no fork: the turn before it is either absent from
 * the thread or not here to name. A reply forks only once its turn has finished.
 */
export function mobileCheckoutTurnTargets(
  turns: ReadonlyArray<{
    readonly operationId: string;
    readonly status: string;
    readonly prompt: string;
    readonly sender?: MessageSender | undefined;
  }>,
  index: number,
  role: "user" | "assistant",
): MobileTurnTargets {
  const turn = turns[index];
  const previous = turns[index - 1];
  const next = turns[index + 1];
  if (turn === undefined) return { removedTurns: 0 };
  if (role === "user") {
    return {
      ...(previous?.status === "completed" ? { forkThroughId: previous.operationId } : {}),
      rewindFromId: turn.operationId,
      ...(turn.prompt.length === 0 || messageSenderOf(turn.sender, turn.prompt) !== undefined
        ? {}
        : { rewindPrompt: turn.prompt }),
      removedTurns: turns.length - index,
    };
  }
  return {
    ...(turn.status === "completed" ? { forkThroughId: turn.operationId } : {}),
    ...(next === undefined
      ? {}
      : {
          rewindFromId: next.operationId,
          ...(next.prompt.length === 0 || messageSenderOf(next.sender, next.prompt) !== undefined
            ? {}
            : { rewindPrompt: next.prompt }),
        }),
    removedTurns: turns.length - index - 1,
  };
}

/** Code's Fork from here: a new thread on its own worktree, the source untouched. */
export async function forkMobileCheckoutThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly sourceThreadId: string;
  readonly sourceTitle: string;
  readonly throughOperationId: string;
}): Promise<MobileInboxRow> {
  const result = await postJson({
    transport: input.transport,
    path: THREAD_COMMAND_PATH.checkout,
    body: {
      kind: THREAD_COMMAND.checkout.fork,
      threadId: decodeThreadId(globalThis.crypto.randomUUID()),
      sourceThreadId: input.sourceThreadId,
      throughOperationId: input.throughOperationId,
      title: mobileForkTitle(input.sourceTitle, "fork"),
    },
    decode: decodeHostAnswer(CheckoutThreadCommandResult),
    failure: "The thread could not be forked. This thread is unchanged.",
  });
  if (result.kind !== "managed-thread-created") {
    throw new MobileInboxFailure(
      "unavailable",
      "The thread could not be forked. This thread is unchanged.",
    );
  }
  return inboxRow(
    input.transport.hostId,
    THREAD_ROUTE.checkout,
    result.thread,
    result.thread.updatedAt,
  );
}

export interface MobileCodeRewindPreview {
  readonly removedTurns: number;
  readonly rollback: "native" | "handoff";
  readonly files: MobileRewindFiles;
}

type CodeScope = Pick<CodeOperationCommand, "threadId" | "checkoutId">;

/** Asks the host what a rewind would change. Nothing changes. */
export async function previewMobileCodeRewind(
  transport: MobileRemoteTransport,
  scope: CodeScope & { readonly fromOperationId: string },
): Promise<MobileCodeRewindPreview> {
  const result = await executeMobileCodeOperation(transport, {
    kind: "preview-code-rewind",
    operationId: globalThis.crypto.randomUUID() as CodeOperationCommand["operationId"],
    threadId: scope.threadId,
    checkoutId: scope.checkoutId,
    fromOperationId: scope.fromOperationId as never,
  });
  if (result.kind !== "rewind-preview") {
    throw new MobileInboxFailure(
      "unavailable",
      result.kind === "operation-failed"
        ? result.failure.message
        : "This thread could not be rewound here.",
    );
  }
  return {
    removedTurns: result.removedTurns,
    rollback: result.rollback,
    files:
      result.files.kind === "changes"
        ? rewindFileChanges(result.operationId, result.files)
        : result.files.kind === "unchanged"
          ? { kind: "unchanged" }
          : {
              kind: "unavailable",
              reason:
                result.files.detail === "other-checkout"
                  ? MOBILE_REWIND_FILES_FROM_OTHER_CHECKOUT
                  : MOBILE_REWIND_FILES_UNAVAILABLE[result.files.reason],
            },
  };
}

export type MobileCodeRewindCommand = Extract<
  CodeOperationCommand,
  { readonly kind: typeof THREAD_COMMAND.checkout.rewind }
>;

/** Builds one rewind command so a phone confirmation binds to the exact operation sent. */
export function buildMobileCodeRewindCommand(
  scope: CodeScope & {
    readonly fromOperationId: string;
    readonly scope: MobileRewindScope;
    readonly previewOperationId?: MobileCodeRewindCommand["operationId"];
    readonly fileScope?: RewindFileScope;
  },
): MobileCodeRewindCommand {
  return {
    kind: THREAD_COMMAND.checkout.rewind,
    operationId: globalThis.crypto.randomUUID() as CodeOperationCommand["operationId"],
    threadId: scope.threadId,
    checkoutId: scope.checkoutId,
    fromOperationId: scope.fromOperationId as never,
    scope: scope.scope,
    ...(scope.scope === "conversation" || !scope.previewOperationId
      ? {}
      : { previewOperationId: scope.previewOperationId, fileScope: scope.fileScope ?? "thread" }),
    filesOperationId: globalThis.crypto.randomUUID() as never,
    gitOperationId: globalThis.crypto.randomUUID() as never,
  };
}

/** Rewinds a checkout thread in place. The host puts files back first, if asked. */
export async function rewindMobileCheckoutThread(
  transport: MobileRemoteTransport,
  scope:
    | (CodeScope & {
        readonly fromOperationId: string;
        readonly scope: MobileRewindScope;
        readonly command?: MobileCodeRewindCommand;
      })
    | { readonly command: MobileCodeRewindCommand },
): Promise<Extract<CodeOperationResult, { kind: "thread-rewound" }>> {
  const command =
    "command" in scope && scope.command !== undefined
      ? scope.command
      : buildMobileCodeRewindCommand(
          scope as CodeScope & {
            readonly fromOperationId: string;
            readonly scope: MobileRewindScope;
          },
        );
  const result = await executeMobileCodeOperation(transport, command);
  if (result.kind !== "thread-rewound") {
    throw new MobileInboxFailure(
      "unavailable",
      result.kind === "operation-failed"
        ? result.failure.message
        : "The rewind did not report a result. Refresh before assuming it did nothing.",
    );
  }
  return result;
}
