import {
  decodeThreadId,
  type ThreadId,
  type ThreadToolCallRecord,
  type WindowId,
  type ThreadWithFolderGrant,
  type FolderTurnState,
} from "@octant/contracts";
import { parseSiblingThreadReference } from "@octant/domain";
import type { ThreadLifecycleToolOutcome, ThreadReadToolPort } from "./threadLifecyclePort";
import { pageTranscript, transcriptEntries, type TranscriptPageEntry } from "./transcriptPages";

/** The host's own Work records a search or paged read reads. */
export interface FolderThreadReadDeps {
  /** Every projected folder thread. */
  readonly listThreads: () => ReadonlyArray<ThreadWithFolderGrant>;
  readonly readThread: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  /**
   * Every turn of the thread, oldest first. It re-checks that the window may
   * open the thread and throws when it may not.
   */
  readonly turns: (
    windowId: WindowId,
    threadId: ThreadId,
  ) => Promise<ReadonlyArray<FolderTurnState>>;
  /** What each tool call of one turn was given and returned, where the host kept it. */
  readonly toolCallRecords?: (
    threadId: ThreadId,
    requestId: string,
  ) => ReadonlyArray<ThreadToolCallRecord>;
}

function ok(result: unknown): ThreadLifecycleToolOutcome {
  return { result, isError: false };
}

const NOT_FOUND: ThreadLifecycleToolOutcome = {
  result: { status: "refused", error: "thread-not-found", message: "Target thread not found." },
  isError: true,
};

/**
 * Search and paged reads over folder threads for `octant_threads`. Admission is
 * the tool's: it passes `admitCandidate` and `canReadTranscript` from the same
 * rule plain `read` follows, and admits a paged read's target before calling.
 * A paged read reaches the whole transcript, not the newest turns a `#thread`
 * mention quotes, so an agent can page back to a thread's first turn.
 */
export function createFolderThreadReadPort(deps: FolderThreadReadDeps): ThreadReadToolPort {
  const read = (id: string): ThreadWithFolderGrant | undefined => {
    try {
      return deps.readThread(decodeThreadId(id));
    } catch {
      return undefined;
    }
  };
  const resolveThread = (
    callerThreadId: string,
    reference: string | undefined,
  ): ThreadWithFolderGrant | undefined => {
    if (reference === undefined) return read(callerThreadId);
    const parsed = parseSiblingThreadReference(reference);
    if (parsed === undefined) return read(reference);
    const target = read(String(parsed.threadId));
    return target !== undefined && String(target.projectId) === String(parsed.projectId)
      ? target
      : undefined;
  };
  const turnsOf = async (
    windowId: WindowId,
    thread: ThreadWithFolderGrant,
  ): Promise<ReadonlyArray<FolderTurnState> | undefined> => {
    try {
      return await deps.turns(windowId, thread.id);
    } catch {
      return undefined;
    }
  };

  return {
    search: async (input) => {
      const needle = input.query.toLowerCase();
      const limit = Math.min(50, Math.max(1, input.limit ?? 20));
      const caller = resolveThread(input.callerThreadId, undefined);
      // A Project has one mode, so a Code caller's own Project holds no Work
      // thread: without a named Project it finds none here.
      const scope =
        input.projectId ?? (caller === undefined ? undefined : String(caller.projectId));
      const candidates =
        scope === undefined
          ? []
          : deps
              .listThreads()
              .filter(
                (thread) => thread.lifecycle === "active" && String(thread.projectId) === scope,
              )
              .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      const matches: Array<Record<string, unknown>> = [];
      for (const thread of candidates) {
        const reference = `${String(thread.id)}@${String(thread.projectId)}`;
        const isSelf = caller !== undefined && String(thread.id) === String(caller.id);
        if (!isSelf && input.admitCandidate !== undefined && !input.admitCandidate(reference)) {
          continue;
        }
        let matchedBy = thread.title.toLowerCase().includes(needle) ? "metadata" : undefined;
        let excerpt: string | undefined;
        if (matchedBy === undefined) {
          const mayReadText =
            isSelf ||
            input.canReadTranscript === undefined ||
            (await input.canReadTranscript(reference));
          if (!mayReadText) continue;
          const turns = await turnsOf(input.windowId, thread);
          if (turns === undefined) continue;
          const hit = folderTranscriptEntries(turns, "messages").find((entry) =>
            entry.text.toLowerCase().includes(needle),
          );
          if (hit !== undefined) {
            matchedBy = "message";
            excerpt = hit.text.slice(0, 240);
          }
        }
        if (matchedBy === undefined) continue;
        matches.push({
          reference,
          title: thread.title,
          matchedBy,
          ...(excerpt === undefined ? {} : { excerpt }),
          updatedAt: thread.updatedAt,
        });
        if (matches.length >= limit) break;
      }
      return ok({
        status: "searched",
        query: input.query,
        total: matches.length,
        threads: matches,
      });
    },

    readPaginated: async (input) => {
      const thread = resolveThread(input.callerThreadId, input.reference);
      if (thread === undefined) return NOT_FOUND;
      const turns = await turnsOf(input.windowId, thread);
      if (turns === undefined) return NOT_FOUND;
      const view = input.view ?? "messages";
      const records = deps.toolCallRecords;
      return pageTranscript({
        reference: `${String(thread.id)}@${String(thread.projectId)}`,
        title: thread.title,
        entries: folderTranscriptEntries(
          turns,
          view,
          records === undefined ? undefined : (requestId) => records(thread.id, requestId),
        ),
        input,
      });
    },
  };
}

/**
 * A folder thread's transcript as paged-read items (see {@link transcriptEntries}).
 * A Work `#thread` mention quotes every turn, so admission's connector check
 * saw every completed answer's provider. A tool call carries the input and
 * output the host kept for it.
 */
export function folderTranscriptEntries(
  turns: ReadonlyArray<FolderTurnState>,
  view: "messages" | "activity",
  toolCallRecords?: (requestId: string) => ReadonlyArray<ThreadToolCallRecord>,
): ReadonlyArray<TranscriptPageEntry> {
  return transcriptEntries(
    turns.map((turn) => {
      const key = String(turn.requestId);
      const lines = (role: "user" | "assistant") =>
        turn.transcript
          .filter((line) => line.role === role)
          .map((line) => line.text.trim())
          .filter((text) => text.length > 0);
      const records = view === "activity" ? (toolCallRecords?.(key) ?? []) : [];
      return {
        key,
        provider: String(turn.authority.providerInstanceId),
        completed: turn.status === "completed",
        personTexts: lines("user"),
        steered: (turn.steeredMessages ?? []).flatMap((message) =>
          message.body.trim().length === 0
            ? []
            : [{ id: String(message.messageId), text: message.body.trim() }],
        ),
        answerTexts: lines("assistant"),
        toolCalls: (turn.toolSteps ?? []).map((step) => {
          const record = records.find((candidate) => candidate.toolCallId === step.toolCallId);
          return {
            id: step.toolCallId,
            text: [
              `${step.toolName} (${step.state})`,
              ...(step.summary === undefined ? [] : [step.summary]),
              ...(record?.input === undefined
                ? []
                : [`Input${record.input.truncated ? " (cut short)" : ""}: ${record.input.text}`]),
              ...(record?.output === undefined
                ? []
                : [
                    `Output${record.output.truncated ? " (cut short)" : ""}: ${record.output.text}`,
                  ]),
              ...(record?.outputWithheld === undefined
                ? []
                : ["Output withheld: the call named a protected file."]),
            ].join("\n"),
          };
        }),
        ...(turn.failure === undefined
          ? {}
          : { failure: `${turn.failure.category}: ${turn.failure.message}` }),
      };
    }),
    view,
  );
}
