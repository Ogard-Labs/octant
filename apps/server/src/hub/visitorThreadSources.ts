// What a visitor link reads of a thread on this computer, per mode. Only message
// text leaves here: Code's prompts and replies from its message-search view,
// Chat's messages and replies from its thread view, and Work's prompts and
// replies from its turns' transcripts, with the reply still streaming. Tool calls, diffs, files, attachments
// and approvals never enter these reads; an approval shows only as the
// thread's state.
//
// The state follows the run, not the messages: a reply that is still streaming
// is working, and a turn stopped before it replied is idle.

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  decodeMessageSender,
  type FolderlessAttemptOutcome,
  type CheckoutRuntimeWorkState,
  type ThreadWithCheckout,
  type MessageSender,
  type ThreadMessageSteered,
  type ThreadWithFolderGrant,
  type FolderTurnState,
} from "@octant/contracts";
import { activeFolderlessTurns, parkedStopReleased } from "@octant/domain";
import {
  copiedTurnSender,
  MESSAGE_SENDER_KIND_LABELS,
  sharedMessageWords,
  steeredMessageSender,
} from "@octant/domain/message-sender-policy";
import {
  THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
  threadMessagesSteeredInto,
  threadMessageSteeredFrom,
} from "../messageQueue/threadMessageSteeredRecord";
import {
  readThreadWithoutFolder,
  readFolderlessThreadView,
} from "../persistence/folderlessThreadProjection";
import { readThreadWithCheckout } from "../persistence/checkoutThreadProjection";
import { checkoutTranscriptText } from "../persistence/checkoutTranscriptSearchProjection";
import { flushDerivedViews } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { VisitorThreadRead, VisitorThreadSource } from "./spokeVisitorService";

const MAX_MESSAGES = 200;
const MISSING = { status: "missing" } as const;

type Message = { readonly role: "person" | "agent"; readonly text: string };

/**
 * A message as a visitor reads it. One the owner did not send never stands as
 * theirs: it is an agent's, with the kind of sender above the sender's own
 * words. The host's frame stays out, because it can name another thread or
 * computer. The kind is part of the text, because the entrance that shows the page
 * may be older and refuses an answer with a field it does not know.
 */
function asked(text: string, sender: MessageSender | undefined): Message {
  if (sender === undefined) return { role: "person", text };
  const from = MESSAGE_SENDER_KIND_LABELS[sender.kind];
  const words = sharedMessageWords(sender, text);
  return {
    role: "agent",
    text: words === undefined ? `${from} sent a message.` : `${from}:\n${words}`,
  };
}

type VisitorThreadState = Extract<VisitorThreadRead, { status: "found" }>["state"];

/**
 * Whether a checkout thread's turn runs or waits on the person, as its sidebar row
 * says. The projection this source reads does not hold it; the Code service does.
 */
export type CheckoutTurnActivity = (threadId: ThreadId) => {
  readonly executing?: boolean;
  readonly awaitingInput?: boolean;
};

/** A checkout thread's state as a visitor reads it, from its lifecycle and its turn's activity. */
export function codeVisitorState(
  lifecycle: ThreadWithCheckout["lifecycle"],
  activity: ReturnType<CheckoutTurnActivity>,
): VisitorThreadState {
  if (lifecycle === "waiting" || activity.awaitingInput === true) return "owner-deciding";
  return activity.executing === true ? "working" : "idle";
}

/** A folderless turn's latest attempt, as the visitor's state reads it. */
export type FolderlessLatestAttempt = {
  readonly outcome: FolderlessAttemptOutcome;
  /** The attempt is parked on its account's usage limit, not on a question. */
  readonly usageLimitStop: boolean;
};

/**
 * A text thread's state as a visitor reads it, from each turn's latest attempt
 * in order. Regenerating an older reply adds its attempt to that older turn, so
 * a run or a question on any turn counts, not only on the last. A usage-limit
 * stop is different: it waits on the owner only while it is the last turn's
 * and no move to another account released it; an older one is history.
 */
export function folderlessVisitorState(
  latest: ReadonlyArray<FolderlessLatestAttempt | undefined>,
  lastStopReleased: boolean,
): VisitorThreadState {
  if (latest.some((attempt) => attempt?.outcome === "queued" || attempt?.outcome === "streaming")) {
    return "working";
  }
  const deciding = latest.some((attempt, index) => {
    if (attempt?.outcome !== "waiting") return false;
    if (!attempt.usageLimitStop) return true;
    return index === latest.length - 1 && !lastStopReleased;
  });
  return deciding ? "owner-deciding" : "idle";
}

/** What a folder thread's state is read from: the same activity its board row shows. */
export type FolderTurnActivity = {
  readonly executing: boolean;
  readonly awaitingInput: boolean;
  /** `awaitingInput` is only because the latest turn is parked, as on a usage-limit stop. */
  readonly waitsOnTurnAlone?: boolean;
};

/**
 * A folder thread's state as a visitor reads it. A question, an approval, or a
 * waiting child is the owner deciding, as on Code. A usage-limit stop parks
 * the latest turn as waiting: it waits on the owner until a move to another
 * account released it, as on Chat, and is idle after.
 */
export function workVisitorState(
  activity: FolderTurnActivity,
  latest: { readonly usageLimitStop: boolean } | undefined,
  latestStopReleased: boolean,
): VisitorThreadState {
  const releasedLimitStop =
    activity.waitsOnTurnAlone === true && latest?.usageLimitStop === true && latestStopReleased;
  if (activity.awaitingInput && !releasedLimitStop) return "owner-deciding";
  return activity.executing ? "working" : "idle";
}

/**
 * The folder threads and turns this host holds in memory, and each thread's
 * activity. Only the fields named here are read; a turn's tool steps, files,
 * attachments and response record are never looked at.
 */
export interface FolderVisitorThreads {
  readonly thread: (
    threadId: ThreadId,
  ) => Pick<ThreadWithFolderGrant, "title" | "lifecycle" | "providerHandoff"> | undefined;
  readonly turns: (threadId: ThreadId) => ReadonlyArray<{
    readonly requestId: FolderTurnState["requestId"];
    readonly turnId: string;
    readonly sender?: MessageSender | undefined;
    readonly status: FolderTurnState["status"];
    readonly failure?: { readonly usageLimit?: unknown } | undefined;
    readonly transcript: ReadonlyArray<{
      readonly role: "user" | "assistant";
      readonly text: string;
    }>;
  }>;
  /** The reply an unsettled turn has streamed so far; the journaled transcript lacks it. */
  readonly liveReplyText: (requestId: FolderTurnState["requestId"]) => string | undefined;
  readonly activity: (threadId: ThreadId) => FolderTurnActivity;
}

/** A scheme word whose value is the part still being written. */
const TRAILING_SCHEME = /\b(?:bearer|basic)\s+$/i;

/**
 * A streaming reply up to its last whitespace. The visitor read redacts by a
 * secret's shape, which the first characters of one still being written do not
 * have yet, so a word is shown only once the reply has moved past it. A
 * `Bearer` or `Basic` just before that word is held back with it, so the
 * redactor never reads the scheme as the whole of a credential.
 */
function finishedWords(live: string): string {
  return (/^[\s\S]*\s/.exec(live)?.[0] ?? "").replace(TRAILING_SCHEME, "");
}

function readFolderThread(
  folderThreads: FolderVisitorThreads | undefined,
  threadId: string,
): VisitorThreadRead {
  if (folderThreads === undefined) return MISSING;
  let id;
  try {
    id = decodeThreadId(threadId);
  } catch {
    return MISSING;
  }
  const thread = folderThreads.thread(id);
  if (thread === undefined || thread.lifecycle === "deleting" || thread.lifecycle === "deleted") {
    return MISSING;
  }
  const turns = folderThreads.turns(id);
  const messages: Message[] = turns.flatMap((turn) => {
    const live = folderThreads.liveReplyText(turn.requestId);
    const transcript =
      live === undefined
        ? turn.transcript
        : [
            ...turn.transcript.filter((entry) => entry.role === "user"),
            { role: "assistant" as const, text: finishedWords(live) },
          ];
    return transcript
      .filter((entry) => entry.text.trim() !== "")
      .map((entry): Message =>
        entry.role === "user"
          ? asked(entry.text, copiedTurnSender(turn))
          : { role: "agent", text: entry.text },
      );
  });
  const latest = turns.at(-1);
  return {
    status: "found",
    title: thread.title,
    archived: thread.lifecycle === "archived",
    state: workVisitorState(
      folderThreads.activity(id),
      latest === undefined
        ? undefined
        : {
            usageLimitStop: latest.status === "waiting" && latest.failure?.usageLimit !== undefined,
          },
      parkedStopReleased(thread, latest === undefined ? undefined : String(latest.turnId)),
    ),
    messages: messages.slice(-MAX_MESSAGES),
  };
}

/** The thread's newest steered messages, oldest first; no more of them could be shown. */
function codeMessagesSteered(
  connection: SqliteConnection,
  threadId: string,
): ReadonlyArray<ThreadMessageSteered> {
  const rows = connection
    .prepare(`
      SELECT event_name, event_version, payload_json
      FROM event_journal
      WHERE stream = ?
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
      ORDER BY global_sequence DESC
      LIMIT ?
    `)
    .all(THREAD_MESSAGE_STEERING_AGGREGATE_TYPE, threadId, MAX_MESSAGES) as ReadonlyArray<{
    readonly event_name: string;
    readonly event_version: number;
    readonly payload_json: string;
  }>;
  return rows
    .flatMap((row) => {
      const record = threadMessageSteeredFrom({
        eventName: row.event_name,
        eventVersion: row.event_version,
        payload: JSON.parse(row.payload_json),
      });
      return record === undefined ? [] : [record];
    })
    .reverse();
}

function readCheckoutThread(
  connection: SqliteConnection,
  activity: CheckoutTurnActivity,
  threadId: string,
): VisitorThreadRead {
  let id;
  try {
    id = decodeThreadId(threadId);
  } catch {
    return MISSING;
  }
  const thread = readThreadWithCheckout(connection, id);
  if (thread === undefined) return MISSING;
  // Each row carries its turn's work state: the turn runs under the operation
  // whose id names that record. A prompt row's own text also holds what was
  // sent into the turn while it ran, so the message that started the turn is
  // read from its evidence, and the others from their records.
  flushDerivedViews(connection);
  const rows = connection
    .prepare(`
      SELECT search.operation_id, search.content_role,
        CASE search.content_role WHEN 'user' THEN coalesce(prompt.body_text, '')
          ELSE ${checkoutTranscriptText("search", "body_text")} END AS body_text,
        work.state AS turn_state, json_extract(started.payload_json, '$.event.sender') AS sender,
        json_type(started.payload_json, '$.event.delivery') AS delivery
      FROM checkout_transcript_search_projection AS search
      LEFT JOIN checkout_runtime_projection AS work
        ON work.runtime_work_id = search.operation_id
        AND work.thread_id = search.thread_id
        AND work.work_kind = 'provider-turn'
      LEFT JOIN event_journal AS started
        ON started.global_sequence = search.start_sequence
        AND search.content_role = 'user'
      LEFT JOIN checkout_evidence_content_store AS prompt
        ON prompt.content_id = json_extract(started.payload_json, '$.event.prompt.contentId')
        AND prompt.digest = json_extract(started.payload_json, '$.event.prompt.digest')
      WHERE search.thread_id = ? AND search.rewound = 0
      ORDER BY search.start_sequence DESC, search.content_role ASC
      LIMIT ?
    `)
    .all(threadId, MAX_MESSAGES) as ReadonlyArray<{
    readonly operation_id: string;
    readonly content_role: "user" | "assistant";
    readonly body_text: string;
    readonly turn_state: CheckoutRuntimeWorkState | null;
    readonly sender: string | null;
    readonly delivery: string | null;
  }>;
  const turnActivity = activity(id);
  const running = turnActivity.executing === true || turnActivity.awaitingInput === true;
  // Newest first, so the newest turn's reply row comes first.
  const newest = rows.find((row) => row.content_role === "assistant");
  // Only a reply whose turn completed is shown whole. The newest one must say
  // so: a turn parked or waiting reports neither executing nor a question. An
  // older one without a record has nothing left to write it.
  const unfinished = (row: (typeof rows)[number]) =>
    row.content_role === "assistant" &&
    (row === newest
      ? running || row.turn_state !== "completed"
      : row.turn_state !== null && row.turn_state !== "completed");
  const steered = codeMessagesSteered(connection, threadId);
  // A completed turn's prompt and reply share a sequence. Newest first, the
  // reply comes before its prompt here, so the reversal puts the prompt first.
  const messages: Message[] = rows
    .toReversed()
    .flatMap((row): ReadonlyArray<Message> => {
      if (row.content_role === "assistant") {
        const text = unfinished(row) ? finishedWords(row.body_text) : row.body_text;
        return [{ role: "agent", text }];
      }
      const sender =
        typeof row.sender === "string" ? decodeMessageSender(JSON.parse(row.sender)) : undefined;
      return [
        asked(row.body_text, copiedTurnSender({ sender, delivery: row.delivery ?? undefined })),
        ...threadMessagesSteeredInto(steered, row.operation_id).map((message) =>
          asked(message.body, steeredMessageSender(message)),
        ),
      ];
    })
    .filter((message) => message.text.trim() !== "")
    .slice(-MAX_MESSAGES);
  return {
    status: "found",
    title: thread.title,
    archived: thread.lifecycle === "archived",
    state: codeVisitorState(thread.lifecycle, turnActivity),
    messages,
  };
}

function readFolderlessThread(connection: SqliteConnection, threadId: string): VisitorThreadRead {
  let id;
  try {
    id = decodeThreadId(threadId);
  } catch {
    return MISSING;
  }
  if (readThreadWithoutFolder(connection, id)?.toolsOff === true) return MISSING;
  const view = readFolderlessThreadView(connection, id);
  if (
    view === undefined ||
    view.thread.lifecycle === "deleting" ||
    view.thread.lifecycle === "deleted"
  ) {
    return MISSING;
  }
  const bodies = new Map(view.contents.map((content) => [String(content.contentId), content]));
  const textOf = (contentId: string, role: "user" | "assistant") => {
    const content = bodies.get(contentId);
    return content?.role === role ? content.body : undefined;
  };
  const messages: Message[] = [];
  const turns = activeFolderlessTurns(view.turns);
  const lastAttempt = turns.at(-1)?.attempts.at(-1);
  const lastAttemptId = lastAttempt === undefined ? undefined : String(lastAttempt.id);
  const lastStopReleased = parkedStopReleased(view.thread, lastAttemptId);
  for (const turn of turns) {
    const prompt = textOf(String(turn.userMessageRef.contentId), "user");
    if (prompt !== undefined) messages.push(asked(prompt, copiedTurnSender(turn)));
    const latest = turn.attempts.at(-1);
    const reply = (latest?.responseRefs ?? [])
      .map((ref) => textOf(String(ref.contentId), "assistant"))
      .filter((text): text is string => text !== undefined)
      .join("");
    // Only a reply that completed is shown whole. One still being written,
    // or one that stopped for good (interrupted, failed, or a usage-limit
    // stop a newer turn or an account move left behind), may end inside a
    // credential the redactor cannot recognise yet, so its last unfinished
    // word stays back: a visitor may miss one word, never part of a secret.
    const unfinished = latest !== undefined && latest.outcome !== "completed";
    const shown = unfinished ? finishedWords(reply) : reply;
    if (shown.trim() !== "") messages.push({ role: "agent", text: shown });
  }
  return {
    status: "found",
    title: view.thread.title,
    archived: view.thread.lifecycle === "archived",
    state: folderlessVisitorState(
      turns.map((turn) => {
        const attempt = turn.attempts.at(-1);
        return attempt === undefined
          ? undefined
          : { outcome: attempt.outcome, usageLimitStop: attempt.usageLimit !== undefined };
      }),
      lastStopReleased,
    ),
    messages: messages.slice(-MAX_MESSAGES),
  };
}

/**
 * Reads checkout and text threads from this host's projections, Code's turn
 * activity from its service, and folder threads from Work's own projections;
 * without them a folder thread is missing.
 */
export function visitorThreadSource(
  connection: () => SqliteConnection,
  checkoutActivity: CheckoutTurnActivity,
  folderThreads?: FolderVisitorThreads,
): VisitorThreadSource {
  return {
    read: (mode, threadId) =>
      mode === THREAD_ROUTE.checkout
        ? readCheckoutThread(connection(), checkoutActivity, threadId)
        : mode === THREAD_ROUTE.folder
          ? readFolderThread(folderThreads, threadId)
          : readFolderlessThread(connection(), threadId),
  };
}
