import { Schema } from "effect";
import {
  decodePendingRequest,
  MAX_CHILD_PENDING_REQUEST_TASK_LENGTH,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_CODE_QUESTION_PROMPT_BYTES,
  type AgentRun,
  type AgentRunId,
  type NativeHarnessInteractionSource,
  type NativeHarnessSessionView,
  type PendingRequest,
  type ProjectId,
  type Questionnaire,
  type UtcTimestamp,
  type WindowWorkspace,
  WorkQuestionnaire,
} from "@octant/contracts";
import type { NativeHarnessApprovalStore } from "../harness/nativeHarnessApprovals";
import type { NativeHarnessQuestionStore } from "../harness/nativeHarnessQuestions";
import { sanitizeRequestText, sanitizedQuestionnaire } from "../work/workRequestRuntime";
import { windowCanAccessCodeProject, windowCanAccessWorkProject } from "../windowCodeProjectAccess";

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
  readonly workspace: WindowWorkspace | undefined;
  readonly parent:
    | {
        readonly mode: "code" | "work";
        readonly projectId: ProjectId;
        readonly active: boolean;
      }
    | undefined;
  readonly projectActive: boolean;
}): boolean {
  const parent = input.parent;
  if (parent === undefined || !parent.active || !input.projectActive) return false;
  if (parent.mode === "code") {
    return windowCanAccessCodeProject({
      workspace: input.workspace,
      projectId: parent.projectId,
      hasActiveCodeProject: () => true,
    });
  }
  return windowCanAccessWorkProject({ workspace: input.workspace, projectId: parent.projectId });
}

/** What the host reads to decide whether a window may list a waiting child. */
export interface ChildParentReads {
  /** A purged thread stays out even when a projection row lingers. */
  readonly purged: (threadId: string) => boolean;
  /** Undefined when the id is not a Code thread's. */
  readonly codeThread: (
    threadId: string,
  ) => { readonly projectId: ProjectId; readonly lifecycle: string } | undefined;
  /** Undefined when the id is not a Work thread's. */
  readonly workThread: (
    threadId: string,
  ) => { readonly projectId: ProjectId; readonly lifecycle: string } | undefined;
  readonly workspace: (windowId: string) => WindowWorkspace | undefined;
  readonly hasActiveProject: (projectId: ProjectId, mode: "code" | "work") => boolean;
}

/**
 * Whether a window may list a child waiting under `threadId`: the parent is a
 * live, active Code or Work thread in an active project that window is bound
 * to. A purged, archived, or unknown parent, or one whose project is gone,
 * lists nothing.
 */
export function windowMayListChildThread(
  reads: ChildParentReads,
  input: { readonly threadId: string; readonly windowId: string },
): boolean {
  if (reads.purged(input.threadId)) return false;
  const code = reads.codeThread(input.threadId);
  const work = code === undefined ? reads.workThread(input.threadId) : undefined;
  const parent =
    code !== undefined
      ? { mode: "code" as const, projectId: code.projectId, active: code.lifecycle === "active" }
      : work !== undefined
        ? { mode: "work" as const, projectId: work.projectId, active: work.lifecycle === "active" }
        : undefined;
  return windowMayListChildParent({
    workspace: reads.workspace(input.windowId),
    parent,
    projectActive: parent !== undefined && reads.hasActiveProject(parent.projectId, parent.mode),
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
): Promise<ReadonlyArray<PendingRequest>> {
  const waiting = [
    ...sources.approvals
      .waiting()
      .map(({ threadId, approvalId }) => ({ kind: "approval" as const, threadId, id: approvalId })),
    ...sources.questions
      .waiting()
      .map(({ threadId, questionId }) => ({ kind: "question" as const, threadId, id: questionId })),
  ];
  const authorized = new Map<string, boolean>();
  const requests: PendingRequest[] = [];
  for (const wait of waiting) {
    const view = sources.readSession(wait.threadId);
    if (view === undefined) continue;
    const item = pendingItem(view, wait);
    if (item === undefined) continue;
    const run = sources.getRun(item.source.runId);
    if (run === undefined || String(run.parentThreadId) !== wait.threadId) continue;
    if (run.routingReceipt.mode === "chat") continue;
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
      run.routingReceipt.mode === "work"
        ? sanitizeRequestText(run.task, "Subagent task")
        : run.task,
      MAX_CHILD_PENDING_REQUEST_TASK_LENGTH,
    );
    if (text === undefined || task === undefined) continue;
    try {
      requests.push(
        decodePendingRequest({
          mode: run.routingReceipt.mode,
          kind: wait.kind === "approval" ? "child-approval" : "child-question",
          ...(run.workspaceReceipt.kind === "chat-virtual"
            ? {}
            : { projectId: run.workspaceReceipt.projectId }),
          threadId: wait.threadId,
          threadTitle: title,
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
    text: "summary" in item ? item.summary : item.prompt,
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
  const mode = run.routingReceipt.mode === "work" ? "work" : "code";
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

/**
 * A question set as the parent mode's own rows would carry it: Work redacts
 * every prompt, header and choice as a Work request does, and leaves the set
 * out when its ids are not Work's; Code carries it as asked.
 */
export function modeQuestionnaire(
  mode: "work" | "code",
  questionnaire: Questionnaire | undefined,
): Questionnaire | undefined {
  if (questionnaire === undefined || mode === "code") return questionnaire;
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
  mode: "work" | "code",
  kind: "approval" | "question",
  value: string,
): string | undefined {
  if (mode === "work") {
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
