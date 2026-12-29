import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { WindowReach } from "@octant/domain/shell-policy";
import { Schema } from "effect";
import { nativeHarnessApprovalLine, validateQuestionnaireAnswer } from "@octant/domain";
import {
  decodeEventActor,
  decodeThreadPendingRequest,
  MAX_CHILD_PENDING_REQUEST_TASK_LENGTH,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_CODE_QUESTION_PROMPT_BYTES,
  type AgentRun,
  type AgentRunId,
  type NativeHarnessInteractionSource,
  type NativeHarnessSessionView,
  type ThreadPendingRequest,
  type ProjectId,
  type Questionnaire,
  type UtcTimestamp,
  WorkQuestionnaire,
} from "@octant/contracts";
import { recordHelperWordsIngestion } from "./agentRunDelegation";
import type { NativeHarnessApprovalStore } from "../harness/nativeHarnessApprovals";
import type { NativeHarnessQuestionStore } from "../harness/nativeHarnessQuestions";
import { sanitizeRequestText, sanitizedQuestionnaire } from "../folder/workRequestRuntime";
import {
  windowCanAccessCheckoutProject,
  windowCanAccessFolderProject,
} from "../windowCodeProjectAccess";

export interface ChildPendingRequestSources {
  readonly approvals: Pick<NativeHarnessApprovalStore, "waiting">;
  readonly questions: Pick<NativeHarnessQuestionStore, "waiting">;
  readonly readSession: (threadId: string) => NativeHarnessSessionView | undefined;
  readonly getRun: (id: AgentRunId) => AgentRun | undefined;
  readonly parentThreadTitle: (run: AgentRun) => string | undefined;
  /**
   * Whether this window may open the parent. That is the project binding, not
   * the harness session route: the session route also requires the thread to
   * be the open surface, which would hide the row everywhere except the
   * thread the person is already on.
   */
  readonly authorizeThread: (input: {
    readonly threadId: string;
    readonly windowId: string;
  }) => boolean | Promise<boolean>;
  /**
   * Whether a paired device may answer this run's request: the same
   * ownership rule the harness session route applies to its answer. A device
   * scope has no window workspace, so the window check cannot speak for it,
   * and without this rule a device lists nothing.
   */
  readonly mayAnswerFromDevice?: (input: {
    readonly runId: string;
    readonly parentThreadId: string;
    readonly deviceId: string;
  }) => boolean;
}

/** Who reads the child rows: a window of this computer, or a paired device. */
export type ChildPendingReader =
  | { readonly kind: "local-window"; readonly windowId: string }
  | { readonly kind: "remote-device"; readonly deviceId: string };

/**
 * A window may see a waiting child when it is bound to the parent's project.
 * The thread does not have to be the open surface: the row exists to find a
 * request on a thread the person is not looking at. Answering still requires
 * the session route, which runs after Review request opens the thread.
 */
export function windowMayListChildParent(input: {
  readonly workspace: WindowReach | undefined;
  readonly parent:
    | {
        readonly mode: FolderBoundRoute;
        readonly projectId: ProjectId;
        readonly active: boolean;
      }
    | undefined;
  readonly projectActive: boolean;
}): boolean {
  const parent = input.parent;
  if (parent === undefined || !parent.active || !input.projectActive) return false;
  if (parent.mode === THREAD_ROUTE.checkout) {
    return windowCanAccessCheckoutProject({
      workspace: input.workspace,
      projectId: parent.projectId,
      hasActiveCheckoutProject: () => true,
    });
  }
  return windowCanAccessFolderProject({ workspace: input.workspace, projectId: parent.projectId });
}

/** What the host reads to decide whether a window may list a waiting child. */
export interface ChildParentReads {
  /** A purged thread stays out even when a projection row lingers. */
  readonly purged: (threadId: string) => boolean;
  /** Only a unique parent with a bound folder can own this request. */
  readonly thread: (threadId: string) =>
    | {
        readonly mode: FolderBoundRoute;
        readonly projectId: ProjectId;
        readonly lifecycle: string;
      }
    | undefined;
  readonly workspace: (windowId: string) => WindowReach | undefined;
  readonly hasActiveProject: (projectId: ProjectId, mode: FolderBoundRoute) => boolean;
}

/**
 * Whether a window may list a child waiting under `threadId`: the parent is a
 * live, active checkout or folder thread in an active project that window is bound
 * to. A purged, archived, or unknown parent, or one whose project is gone,
 * lists nothing.
 */
export function windowMayListChildThread(
  reads: ChildParentReads,
  input: { readonly threadId: string; readonly windowId: string },
): boolean {
  if (reads.purged(input.threadId)) return false;
  const thread = reads.thread(input.threadId);
  if (!thread) return false;
  return windowMayListChildParent({
    workspace: reads.workspace(input.windowId),
    parent: {
      mode: thread.mode,
      projectId: thread.projectId,
      active: thread.lifecycle === "active",
    },
    projectActive: reads.hasActiveProject(thread.projectId, thread.mode),
  });
}

/**
 * The subagent approvals and questions a window could answer from the parent
 * thread's Agents tab, as rows that find the request and cannot answer it.
 *
 * Only a request with a live waiter is listed, so one that expired, was
 * cancelled, or was lost to a restart is never offered. Each waiter is matched
 * to the pending item the session journaled, and only an item that names its
 * run is a subagent's: a lead's own approval or question is not listed here.
 * This projection is limited to Work and Code; Chat's Agents dock does not
 * extend its pending-request scope.
 * Anything that cannot be matched, read, or authorized is left out, never
 * guessed at, because a row for a request the Agents tab cannot show would
 * send the person to a place with nothing to answer.
 */
export async function listChildPendingRequests(
  sources: ChildPendingRequestSources,
  reader: ChildPendingReader,
): Promise<ReadonlyArray<ThreadPendingRequest>> {
  const waiting = [
    ...sources.approvals
      .waiting()
      .map(({ threadId, approvalId }) => ({ kind: "approval" as const, threadId, id: approvalId })),
    ...sources.questions
      .waiting()
      .map(({ threadId, questionId }) => ({ kind: "question" as const, threadId, id: questionId })),
  ];
  const authorized = new Map<string, boolean>();
  const requests: ThreadPendingRequest[] = [];
  for (const wait of waiting) {
    const view = sources.readSession(wait.threadId);
    if (view === undefined) continue;
    const item = pendingItem(view, wait);
    if (item === undefined) continue;
    const run = sources.getRun(item.source.runId);
    if (run === undefined || String(run.parentThreadId) !== wait.threadId) continue;
    if (run.routingReceipt.mode === THREAD_ROUTE.text) continue;
    const title = sources.parentThreadTitle(run)?.trim();
    if (title === undefined || title.length === 0) continue;
    if (reader.kind === "remote-device") {
      const mayAnswer =
        sources.mayAnswerFromDevice?.({
          runId: String(run.id),
          parentThreadId: wait.threadId,
          deviceId: reader.deviceId,
        }) === true;
      if (!mayAnswer) continue;
    } else {
      let mayOpen = authorized.get(wait.threadId);
      if (mayOpen === undefined) {
        mayOpen = await sources.authorizeThread({
          threadId: wait.threadId,
          windowId: reader.windowId,
        });
        authorized.set(wait.threadId, mayOpen);
      }
      if (!mayOpen) continue;
    }
    const text = modeText(run.routingReceipt.mode, wait.kind, item.text);
    const questionnaire = modeQuestionnaire(run.routingReceipt.mode, item.questionnaire);
    const task = cut(
      run.routingReceipt.mode === THREAD_ROUTE.folder
        ? sanitizeRequestText(run.task, "Agent task")
        : run.task,
      MAX_CHILD_PENDING_REQUEST_TASK_LENGTH,
    );
    if (text === undefined || task === undefined) continue;
    try {
      requests.push(
        decodeThreadPendingRequest({
          mode: run.routingReceipt.mode,
          kind: wait.kind === "approval" ? "child-approval" : "child-question",
          ...(run.workspaceReceipt.kind === THREAD_WORKSPACE.text
            ? {}
            : { projectId: run.workspaceReceipt.projectId }),
          threadId: wait.threadId,
          threadTitle: title,
          requestId: wait.id,
          child: {
            runId: run.id,
            role: run.role,
            task,
            ...(item.source.providerName === undefined
              ? {}
              : { providerName: item.source.providerName }),
            modelId: item.source.modelId,
          },
          text,
          ...(wait.kind === "question" && questionnaire !== undefined ? { questionnaire } : {}),
          requestedAt: item.askedAt,
        }),
      );
    } catch {
      // A row the contract refuses is left out; it must not fail the whole read.
    }
  }
  return requests;
}

/**
 * The pending approval or question a live waiter stands for, as the session
 * journaled it, or undefined when the session has no pending item by that id
 * or the item names no run.
 */
export function pendingItem(
  view: NativeHarnessSessionView,
  wait: { readonly kind: "approval" | "question"; readonly id: string },
):
  | {
      readonly source: NativeHarnessInteractionSource;
      readonly text: string;
      readonly options: ReadonlyArray<string>;
      readonly questionnaire?: Questionnaire;
      readonly secret: boolean;
      readonly askedAt: UtcTimestamp;
    }
  | undefined {
  const item =
    wait.kind === "approval"
      ? view.approvals?.find((entry) => String(entry.id) === wait.id)
      : view.questions.find((entry) => String(entry.id) === wait.id);
  if (item === undefined || item.status !== "pending" || item.source === undefined) {
    return undefined;
  }
  return {
    source: item.source,
    text: "summary" in item ? nativeHarnessApprovalLine(item) : item.prompt,
    options: "options" in item ? item.options : [],
    ...("questionnaire" in item && item.questionnaire !== undefined
      ? { questionnaire: item.questionnaire }
      : {}),
    secret: "secret" in item && item.secret === true,
    askedAt: item.askedAt,
  };
}

/**
 * What a helper is waiting on its person for, as its parent agent may learn
 * it. An approval and a secret question carry no text: an agent never sees an
 * approval's request or a secret question's prompt.
 */
export type ChildWaitOnPerson =
  | { readonly kind: "approval"; readonly requestId: string }
  | { readonly kind: "question"; readonly requestId: string; readonly secret: true }
  | {
      readonly kind: "question";
      readonly requestId: string;
      readonly prompt: string;
      readonly options: ReadonlyArray<string>;
      readonly questionnaire?: Questionnaire;
    };

/**
 * The approval or question `run` waits on now, read from the live waiters
 * under its parent thread and the items its session journaled; undefined when
 * it waits on nobody. The oldest request leads when it has several.
 */
export function childWaitsOnPerson(
  sources: Pick<ChildPendingRequestSources, "approvals" | "questions" | "readSession">,
  run: AgentRun,
): ChildWaitOnPerson | undefined {
  const parentThreadId = String(run.parentThreadId);
  const waits = [
    ...sources.approvals
      .waiting()
      .filter(({ threadId }) => threadId === parentThreadId)
      .map(({ approvalId }) => ({ kind: "approval" as const, id: approvalId })),
    ...sources.questions
      .waiting()
      .filter(({ threadId }) => threadId === parentThreadId)
      .map(({ questionId }) => ({ kind: "question" as const, id: questionId })),
  ];
  if (waits.length === 0) return undefined;
  const view = sources.readSession(parentThreadId);
  if (view === undefined) return undefined;
  const mode =
    run.routingReceipt.mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
  const items = waits
    .map((wait) => ({ wait, item: pendingItem(view, wait) }))
    .filter(
      (
        entry,
      ): entry is {
        readonly wait: (typeof waits)[number];
        readonly item: NonNullable<ReturnType<typeof pendingItem>>;
      } => entry.item !== undefined && String(entry.item.source.runId) === String(run.id),
    )
    .sort((left, right) => left.item.askedAt.localeCompare(right.item.askedAt));
  const first = items[0];
  if (first === undefined) return undefined;
  const { wait, item } = first;
  if (wait.kind === "approval") return { kind: "approval", requestId: wait.id };
  if (item.secret) return { kind: "question", requestId: wait.id, secret: true };
  const prompt = modeText(mode, "question", item.text);
  const questionnaire = modeQuestionnaire(mode, item.questionnaire);
  return {
    kind: "question",
    requestId: wait.id,
    prompt: prompt ?? "Input requested",
    options: item.options.flatMap((option) => modeText(mode, "question", option) ?? []),
    ...(questionnaire === undefined ? {} : { questionnaire }),
  };
}

/** One helper's pending question, as its parent agent may read it. A secret one carries no text. */
export type HelperQuestionNote =
  | {
      readonly kind: "question";
      readonly prompt: string;
      readonly options: ReadonlyArray<string>;
      /** A question set, answered only in its own JSON shape. */
      readonly questionnaire?: Questionnaire;
      /**
       * A question set this mode cannot show (a Work set whose ids are not
       * Work's), so only the person can answer it, on its card.
       */
      readonly questionSetWithheld?: true;
    }
  | { readonly kind: "secret" };

/**
 * The question `requestId` when it still waits, with a live waiter under the
 * run's parent thread, and `run` asked it; undefined otherwise, an approval's
 * id included.
 */
export function childQuestion(
  sources: Pick<ChildPendingRequestSources, "questions" | "readSession">,
  run: AgentRun,
  requestId: string,
): HelperQuestionNote | undefined {
  const parentThreadId = String(run.parentThreadId);
  const waits = sources.questions
    .waiting()
    .some(({ threadId, questionId }) => threadId === parentThreadId && questionId === requestId);
  const view = waits ? sources.readSession(parentThreadId) : undefined;
  const item =
    view === undefined ? undefined : pendingItem(view, { kind: "question", id: requestId });
  if (item === undefined || String(item.source.runId) !== String(run.id)) return undefined;
  if (item.secret) return { kind: "secret" };
  const mode =
    run.routingReceipt.mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
  const questionnaire = modeQuestionnaire(mode, item.questionnaire);
  return {
    kind: "question",
    prompt: modeText(mode, "question", item.text) ?? "Input requested",
    options: item.options.flatMap((option) => modeText(mode, "question", option) ?? []),
    ...(questionnaire === undefined ? {} : { questionnaire }),
    ...(questionnaire === undefined && item.questionnaire !== undefined
      ? { questionSetWithheld: true as const }
      : {}),
  };
}

/**
 * Marks the parent before a helper's question reaches its agent, in a wake's
 * note or steered into a running turn, and only when the question's words are
 * shown there: a secret question, or one that no longer waits, shows nothing
 * of the helper's, so it leaves the parent as it was. Shown words are marked
 * as a waited reply is, under the same Strict exemption for a helper that
 * read nothing from outside.
 */
export function markHelperQuestionWords(
  sources: Pick<ChildPendingRequestSources, "questions" | "readSession">,
  run: AgentRun,
  requestId: string,
  gate: Parameters<typeof recordHelperWordsIngestion>[0],
): boolean {
  const note = childQuestion(sources, run, requestId);
  if (note === undefined || note.kind === "secret") return true;
  return recordHelperWordsIngestion(gate, run);
}

/**
 * The parent's agent answers its own helper's pending question that is not a
 * secret, recorded as that agent. There is no ask outside Strict: an answer
 * changes nothing in the workspace or outside it. Under Strict the person is
 * asked first, and with nobody to ask the answer is declined. An approval's
 * id is not a question here, so the agent never sees or answers one.
 */
export async function answerChildQuestionAsAgent(
  sources: Pick<ChildPendingRequestSources, "readSession"> & {
    readonly questions: Pick<NativeHarnessQuestionStore, "waiting" | "answer">;
    readonly strict: () => boolean;
    readonly ask?: (
      summary: string,
      signal?: AbortSignal,
    ) => Promise<"approved" | "denied" | "cancelled" | "expired">;
    /** The provider the parent thread runs on, which the answer names. */
    readonly providerInstanceId: (run: AgentRun) => string | undefined;
    readonly uuid: () => string;
  },
  input: { readonly run: AgentRun; readonly requestId: string; readonly answer: string },
  signal?: AbortSignal,
): Promise<
  | "answered"
  | "request-not-found"
  | "secret-question-forbidden"
  | "question-set-withheld"
  | "invalid-answer"
  | "answer-unavailable"
  | "declined"
> {
  const question = childQuestion(sources, input.run, input.requestId);
  if (question === undefined) return "request-not-found";
  if (question.kind === "secret") return "secret-question-forbidden";
  // The agent cannot see this set's ids, so no answer of its own could fit.
  if (question.questionSetWithheld === true) return "question-set-withheld";
  // A question set takes only its own JSON shape; an answer that cannot
  // settle it is refused before anyone is asked to allow it.
  if (
    question.questionnaire !== undefined &&
    validateQuestionnaireAnswer(question.questionnaire, input.answer).status === "invalid"
  )
    return "invalid-answer";
  // Resolved before the Strict ask, so the person is never asked to allow an
  // answer that could not then be sent.
  const providerInstanceId = sources.providerInstanceId(input.run);
  if (providerInstanceId === undefined) return "answer-unavailable";
  if (sources.strict()) {
    const allowed = await sources.ask?.(
      "Let this thread's agent answer a question from an agent it started? Under Strict you are asked before it does.",
      signal,
    );
    if (allowed !== "approved") return "declined";
  }
  const parentThreadId = String(input.run.parentThreadId);
  const outcome = sources.questions.answer(
    parentThreadId,
    input.requestId,
    input.answer,
    decodeEventActor({
      kind: "agent",
      actorId: sources.uuid(),
      providerInstanceId,
      threadId: parentThreadId,
    }),
  );
  return outcome === "answered" || outcome === "invalid-answer" ? outcome : "request-not-found";
}

/**
 * A question set as the parent mode's own rows would carry it: Work redacts
 * every prompt, header and choice as a Work request does, and leaves the set
 * out when its ids are not Work's; Code carries it as asked.
 */
export function modeQuestionnaire(
  mode: FolderBoundRoute,
  questionnaire: Questionnaire | undefined,
): Questionnaire | undefined {
  if (questionnaire === undefined || mode === THREAD_ROUTE.checkout) return questionnaire;
  const redacted = sanitizedQuestionnaire(questionnaire);
  return isWorkQuestionnaire(redacted) ? redacted : undefined;
}

const isWorkQuestionnaire = Schema.is(WorkQuestionnaire);

/**
 * The request text as the parent mode's own rows would carry it: Work redacts
 * paths and URLs exactly as a Work request does, and Code keeps the byte bound
 * of a Code approval summary or question prompt.
 */
export function modeText(
  mode: FolderBoundRoute,
  kind: "approval" | "question",
  value: string,
): string | undefined {
  if (mode === THREAD_ROUTE.folder) {
    return sanitizeRequestText(
      value,
      kind === "approval" ? "Approval requested" : "Input requested",
    );
  }
  const maxBytes =
    kind === "approval" ? MAX_CODE_OPERATION_SUMMARY_BYTES : MAX_CODE_QUESTION_PROMPT_BYTES;
  const text = withinBytes(value, maxBytes).trim();
  return text.length === 0 ? undefined : text;
}

const encoder = new TextEncoder();

/** The longest prefix of whole code points that fits `maxBytes` of UTF-8. */
function withinBytes(value: string, maxBytes: number): string {
  if (encoder.encode(value).byteLength <= maxBytes) return value;
  let bytes = 0;
  let end = 0;
  for (const codePoint of value) {
    const size = encoder.encode(codePoint).byteLength;
    if (bytes + size > maxBytes) break;
    bytes += size;
    end += codePoint.length;
  }
  return value.slice(0, end);
}

/**
 * The longest prefix of whole code points that fits `max` UTF-16 units, as the
 * contract counts a task's length. A plain slice could end on half an emoji.
 */
function cut(value: string, max: number): string | undefined {
  let end = 0;
  for (const codePoint of value) {
    if (end + codePoint.length > max) break;
    end += codePoint.length;
  }
  const text = value.slice(0, end).trim();
  return text.length === 0 ? undefined : text;
}
