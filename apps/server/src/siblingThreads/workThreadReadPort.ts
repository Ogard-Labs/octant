import {
  decodeWorkThreadId,
  type ThreadToolCallRecord,
  type WindowId,
  type WorkThread,
  type WorkThreadId,
  type WorkTurnState,
} from "@octant/contracts";
import { parseSiblingThreadReference } from "@octant/domain";
import type { ThreadLifecycleToolOutcome, ThreadReadToolPort } from "./threadLifecyclePort";
import { pageTranscript, type TranscriptPageEntry } from "./transcriptPages";

/** The host's own Work records a search or paged read reads. */
export interface WorkThreadReadDeps {
  /** Every projected Work thread. */
  readonly listThreads: () => ReadonlyArray<WorkThread>;
  readonly readThread: (threadId: WorkThreadId) => WorkThread | undefined;
  /**
   * Every turn of the thread, oldest first. It re-checks that the window may
   * open the thread and throws when it may not.
   */
  readonly turns: (
    windowId: WindowId,
    threadId: WorkThreadId,
  ) => Promise<ReadonlyArray<WorkTurnState>>;
  /** What each tool call of one turn was given and returned, where the host kept it. */
  readonly toolCallRecords?: (
    threadId: WorkThreadId,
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
 * Search and paged reads over Work threads for `octant_threads`. Admission is
 * the tool's: it passes `admitCandidate` and `canReadTranscript` from the same
 * rule plain `read` follows, and admits a paged read's target before calling.
 * A paged read reaches the whole transcript, not the newest turns a `#thread`
 * mention quotes, so an agent can page back to a thread's first turn.
 */
export function createWorkThreadReadPort(deps: WorkThreadReadDeps): ThreadReadToolPort {
  const read = (id: string): WorkThread | undefined => {
    try {
      return deps.readThread(decodeWorkThreadId(id));
    } catch {
      return undefined;
    }
  };
  const resolveThread = (
    callerThreadId: string,
    reference: string | undefined,
  ): WorkThread | undefined => {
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
    thread: WorkThread,
  ): Promise<ReadonlyArray<WorkTurnState> | undefined> => {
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
          const hit = workTranscriptEntries(turns, "messages").find((entry) =>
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
        entries: workTranscriptEntries(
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
 * A Work thread's transcript as paged-read items, oldest first. `messages`
 * is the person's text, steered messages included, and the text of completed
 * answers. `activity` is every item the turns carry: an unfinished turn's
 * partial answer, each tool call with the input and output the host kept for
 * it, and a turn's failure.
 *
 * Admission checks connector sharing against the providers of the completed
 * answers, the text a `#thread` mention quotes. When those all came from one
 * provider, a turn that ran on another one may hold connector output that
 * check never saw, so its tool calls and partial answer are left out, and the
 * page says so.
 */
export function workTranscriptEntries(
  turns: ReadonlyArray<WorkTurnState>,
  view: "messages" | "activity",
  toolCallRecords?: (requestId: string) => ReadonlyArray<ThreadToolCallRecord>,
): ReadonlyArray<TranscriptPageEntry> {
  const answerProviders = new Set(
    turns
      .filter(
        (turn) =>
          turn.status === "completed" &&
          turn.transcript.some((line) => line.role === "assistant" && line.text.trim() !== ""),
      )
      .map((turn) => String(turn.authority.providerInstanceId)),
  );
  const [onlyAnswerProvider] = answerProviders.size === 1 ? answerProviders : [];
  const entries: TranscriptPageEntry[] = [];
  for (const turn of turns) {
    const activityShown =
      onlyAnswerProvider === undefined ||
      String(turn.authority.providerInstanceId) === onlyAnswerProvider;
    const turnKey = String(turn.requestId);
    const steered: TranscriptPageEntry[] = (turn.steeredMessages ?? []).flatMap((message) =>
      message.body.trim().length === 0
        ? []
        : [
            {
              id: `${turnKey}:steered:${String(message.messageId)}`,
              role: "user",
              kind: "steered-message",
              text: message.body.trim(),
            },
          ],
    );
    const answers: TranscriptPageEntry[] = [];
    let steeredPlaced = false;
    turn.transcript.forEach((line, index) => {
      const text = line.text.trim();
      if (text.length === 0) return;
      if (line.role === "user") {
        entries.push({
          id: `${turnKey}:user:${String(index)}`,
          role: "user",
          kind: "message",
          text,
        });
        if (!steeredPlaced) {
          entries.push(...steered);
          steeredPlaced = true;
        }
        return;
      }
      // An unfinished turn's text is a partial stream or an interrupted
      // attempt; only the activity view shows it, and says so.
      if (turn.status !== "completed" && (view === "messages" || !activityShown)) return;
      answers.push({
        id: `${turnKey}:assistant:${String(index)}`,
        role: "assistant",
        kind: turn.status === "completed" ? "message" : "partial-message",
        text,
      });
    });
    if (!steeredPlaced) entries.push(...steered);
    const heldActivity =
      (turn.toolSteps ?? []).length > 0 ||
      (turn.status !== "completed" &&
        turn.transcript.some((line) => line.role === "assistant" && line.text.trim() !== ""));
    if (view === "activity" && !activityShown && heldActivity) {
      entries.push({
        id: `${turnKey}:withheld`,
        role: "system",
        kind: "withheld",
        text: "This turn ran on another provider; its tool calls and partial answer are left out.",
      });
    }
    if (view === "activity" && activityShown) {
      const records = toolCallRecords?.(turnKey) ?? [];
      for (const step of turn.toolSteps ?? []) {
        const record = records.find((candidate) => candidate.toolCallId === step.toolCallId);
        entries.push({
          id: `${turnKey}:tool:${step.toolCallId}`,
          role: "tool",
          kind: "tool-call",
          text: [
            `${step.toolName} (${step.state})`,
            ...(step.summary === undefined ? [] : [step.summary]),
            ...(record?.input === undefined
              ? []
              : [`Input${record.input.truncated ? " (cut short)" : ""}: ${record.input.text}`]),
            ...(record?.output === undefined
              ? []
              : [`Output${record.output.truncated ? " (cut short)" : ""}: ${record.output.text}`]),
            ...(record?.outputWithheld === undefined
              ? []
              : ["Output withheld: the call named a protected file."]),
          ].join("\n"),
        });
      }
    }
    entries.push(...answers);
    if (view === "activity" && turn.failure !== undefined) {
      entries.push({
        id: `${turnKey}:failure`,
        role: "system",
        kind: "failure",
        text: `${turn.failure.category}: ${turn.failure.message}`,
      });
    }
  }
  return entries;
}
