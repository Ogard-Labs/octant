import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  THREAD_COMMAND_PATH,
  THREAD_COMMAND_PATH_BY_ROUTE,
  THREAD_COMMAND_BY_ROUTE,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_HEADERS_BY_ROUTE,
} from "@octant/contracts/thread-protocol";
import {
  approvalOutsideContentLines,
  hasWorkToolAuthority,
  lastTurnTimes,
  nativeHarnessApprovalCall,
  nativeHarnessApprovalDetail,
  nativeHarnessApprovalQuestion,
  nativeHarnessApprovalReason,
  threadActivityTime,
  standingAttemptOutcome,
} from "@octant/domain";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
  AGENT_MCP_ERROR_CATEGORIES,
  type AgentMcpErrorCategory,
  FolderlessThreadView,
  NativeHarnessFollowUpActivationResult,
  NativeHarnessFollowUpPreview,
  NativeHarnessSessionView,
  type FolderlessNavigationRow,
  type DecideNativeHarnessApproval,
  type NativeHarnessApproval,
  type NativeHarnessCommandHost,
  type NativeHarnessCommandHostChoice,
  NativeHarnessApprovalDecisionResult,
  type SteerNativeHarnessSession,
  type NativeHarnessSteeringNote,
  type SideChatSidecar,
  ThreadGoal,
  FolderlessThreadNavigation,
  CheckoutThreadNavigation,
  CodeBoardView,
  FolderThreadNavigation,
  FolderlessAttachment,
  CheckoutAttachmentReference,
  FolderAttachmentReference,
  ProviderRegistrySnapshot,
  ProviderProbeResult,
  NativeHarnessSteeringTaken,
  ThreadMentionCommandResult,
  decodeHostAnswer,
} from "@octant/contracts";
import { isMediaProfileDriverKind, isNativeHarnessDriverKind } from "@octant/domain";
import type { OpenedLocalControlSession } from "./localControl";

/**
 * The host calls both terminal front ends make for one thread: the
 * line-mode `octant agent` and the terminal UI read and steer the same
 * thread through the same routes the app uses.
 */
export type HostRefusal = {
  readonly kind: "refused";
  readonly message: string;
  readonly category?: AgentMcpErrorCategory;
};

export function refusalCategoryFromResponse(response: {
  readonly status: number;
  readonly body: unknown;
}): AgentMcpErrorCategory {
  const body = response.body;
  if (typeof body === "object" && body !== null) {
    const record = body as Readonly<Record<string, unknown>>;
    const category = record["category"];
    if (
      typeof category === "string" &&
      (AGENT_MCP_ERROR_CATEGORIES as ReadonlyArray<string>).includes(category)
    ) {
      return category as AgentMcpErrorCategory;
    }
    const error = record["error"];
    if (error === "rate-limited") return "rate-limited";
    if (error === "unauthorized" || error === "forbidden") return "forbidden";
    if (error === "not-found") return "not-found";
    if (error === "conflict") return "conflict";
    if (error === "unavailable") return "unavailable";
  }
  if (response.status === 401 || response.status === 403) return "forbidden";
  if (response.status === 404) return "not-found";
  if (response.status === 400 || response.status === 422) return "invalid-argument";
  if (response.status === 429) return "rate-limited";
  if (response.status === 0 || response.status >= 500) return "unavailable";
  return "failed";
}

export function hostRefusalFromResponse(
  response: { readonly status: number; readonly body: unknown },
  fallback: string,
  category?: AgentMcpErrorCategory,
): HostRefusal {
  return {
    kind: "refused",
    message: refusalMessage(response, fallback),
    category: category ?? refusalCategoryFromResponse(response),
  };
}

export function refusalMessage(
  response: { readonly status: number; readonly body: unknown },
  fallback: string,
): string {
  const body = response.body;
  if (typeof body === "object" && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.message === "string" && record.message.length > 0) return record.message;
    // The harness session and goal routes name their refusal `error`.
    if (typeof record.error === "string" && record.error.length > 0) return record.error;
    const failure = record.failure;
    if (typeof failure === "object" && failure !== null) {
      const message = (failure as Record<string, unknown>).message;
      if (typeof message === "string" && message.length > 0) return message;
    }
  }
  return fallback;
}

const sessionsPath = (threadId: string) =>
  `/api/native-harness/sessions/${encodeURIComponent(threadId)}`;

export async function readAgentThread(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<FolderlessThreadView | undefined> {
  const response = await session.send({
    path: `/api/chat/threads/${encodeURIComponent(threadId)}`,
    method: "GET",
  });
  if (response.status !== 200) return undefined;
  return decodeHostAnswer(FolderlessThreadView)(response.body);
}

export async function readAgentSession(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<NativeHarnessSessionView | null | "unavailable"> {
  const response = await session.send({ path: sessionsPath(threadId), method: "GET" });
  if (response.status !== 200) return "unavailable";
  const view = (response.body as { view?: unknown }).view;
  return view === null || view === undefined
    ? null
    : decodeHostAnswer(NativeHarnessSessionView)(view);
}

export function isPreDispatchRefusal(response: { readonly body: unknown }): boolean {
  if (typeof response.body !== "object" || response.body === null) return false;
  return (response.body as Readonly<Record<string, unknown>>)["preDispatchRefusal"] === true;
}

export async function sendAgentPrompt(
  session: OpenedLocalControlSession,
  thread: FolderlessThreadView,
  prompt: string,
  extras: {
    readonly attachmentIds?: ReadonlyArray<string>;
    readonly threadMentionIds?: ReadonlyArray<string>;
    readonly plannedTurnId?: string;
  } = {},
): Promise<HostRefusal | { readonly kind: "sent"; readonly confirmedCorrelationId?: string }> {
  const submissionId = extras.plannedTurnId ?? randomUUID();
  const sent = await session.send({
    path: THREAD_COMMAND_PATH.text,
    method: "POST",
    body: {
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: String(thread.thread.id),
      expectedVersion: thread.thread.version,
      prompt,
      submissionId,
      ...(extras.attachmentIds === undefined || extras.attachmentIds.length === 0
        ? {}
        : { attachmentIds: extras.attachmentIds }),
      ...(extras.threadMentionIds === undefined || extras.threadMentionIds.length === 0
        ? {}
        : { threadMentionIds: extras.threadMentionIds }),
    },
  });
  if (sent.status !== 200) {
    if (
      extras.plannedTurnId !== undefined &&
      !isPreDispatchRefusal(sent) &&
      (sent.status === 0 || sent.status >= 500)
    ) {
      return hostRefusalFromResponse(sent, "The host refused the turn.", "unconfirmed");
    }
    return hostRefusalFromResponse(sent, "The host refused the turn.");
  }
  if (typeof sent.body === "object" && sent.body !== null) {
    const answer = sent.body as Readonly<Record<string, unknown>>;
    const createdTurn =
      typeof answer["turn"] === "object" && answer["turn"] !== null
        ? (answer["turn"] as Readonly<Record<string, unknown>>)
        : undefined;
    if (answer["kind"] === "turn-created" && createdTurn?.["submissionId"] === submissionId) {
      return { kind: "sent", confirmedCorrelationId: submissionId };
    }
  }
  return { kind: "sent" };
}

/**
 * Answers the question a folderless turn is parked on, through the same command the
 * app's transcript card sends. The host refuses it when the thread moved on or
 * the question was answered first, and the refusal says so.
 */
export async function answerAgentTurnQuestion(
  session: OpenedLocalControlSession,
  thread: FolderlessThreadView,
  question: {
    readonly turnId: string;
    readonly attemptId: string;
    readonly requestId: string;
    readonly answer: string;
  },
): Promise<HostRefusal | { readonly kind: "answered" }> {
  const response = await session.send({
    path: THREAD_COMMAND_PATH.text,
    method: "POST",
    body: {
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: String(thread.thread.id),
      expectedVersion: thread.thread.version,
      turnId: question.turnId,
      attemptId: question.attemptId,
      requestId: question.requestId,
      answer: question.answer,
    },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The answer was refused.");
  }
  return { kind: "answered" };
}

export async function answerAgentQuestion(
  session: OpenedLocalControlSession,
  threadId: string,
  questionId: string,
  answer: string,
): Promise<HostRefusal | { readonly kind: "answered" }> {
  const response = await session.send({
    path: `${sessionsPath(threadId)}/questions`,
    method: "POST",
    body: { questionId, answer },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The answer was refused.");
  }
  return { kind: "answered" };
}

export async function commandAgentSession(
  session: OpenedLocalControlSession,
  view: NativeHarnessSessionView,
  action: "pause" | "resume",
): Promise<HostRefusal | { readonly kind: "done" }> {
  const response = await session.send({
    path: `${sessionsPath(String(view.session.threadId))}/commands`,
    method: "POST",
    body: {
      kind: action === "pause" ? "pause-native-harness-session" : "resume-native-harness-session",
      sessionId: String(view.session.id),
      expectedVersion: view.session.version,
    },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, `The session could not be ${action}d.`);
  }
  return { kind: "done" };
}

export async function previewAgentFollowUp(
  session: OpenedLocalControlSession,
  threadId: string,
  suggestionId: string,
): Promise<
  HostRefusal | { readonly kind: "previewed"; readonly preview: NativeHarnessFollowUpPreview }
> {
  const response = await session.send({
    path: `${sessionsPath(threadId)}/follow-ups/preview`,
    method: "POST",
    body: { suggestionId },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The follow-up could not be previewed.");
  }
  return {
    kind: "previewed",
    preview: decodeHostAnswer(NativeHarnessFollowUpPreview)(
      (response.body as { preview?: unknown }).preview,
    ),
  };
}

export async function activateAgentFollowUp(
  session: OpenedLocalControlSession,
  threadId: string,
  turnId: string,
  suggestionId: string,
): Promise<NativeHarnessFollowUpActivationResult> {
  const response = await session.send({
    path: `${sessionsPath(threadId)}/follow-ups/activate`,
    method: "POST",
    body: { turnId, suggestionId, confirmed: true },
  });
  return decodeHostAnswer(NativeHarnessFollowUpActivationResult)(response.body);
}

/** The latest assistant reply, from the content the latest attempt references. */
export function latestReplyText(view: FolderlessThreadView): string {
  const attempt = view.turns.at(-1)?.attempts.at(-1);
  if (attempt === undefined) return "";
  const bodies = new Map(view.contents.map((content) => [String(content.contentId), content.body]));
  return attempt.responseRefs.map((ref) => bodies.get(String(ref.contentId)) ?? "").join("");
}

/** Stops the turn in flight; a thread with nothing running is left alone. */
export async function interruptAgentTurn(
  session: OpenedLocalControlSession,
  thread: FolderlessThreadView,
): Promise<HostRefusal | { readonly kind: "interrupted" } | { readonly kind: "nothing-running" }> {
  const turn = thread.turns.at(-1);
  const attempt = turn?.attempts.at(-1);
  if (
    turn === undefined ||
    attempt === undefined ||
    (attempt.outcome !== "streaming" &&
      attempt.outcome !== "queued" &&
      attempt.outcome !== "waiting")
  ) {
    return { kind: "nothing-running" };
  }
  const response = await session.send({
    path: THREAD_COMMAND_PATH.text,
    method: "POST",
    body: {
      kind: THREAD_COMMAND.text.interruptTurn,
      threadId: String(thread.thread.id),
      expectedVersion: thread.thread.version,
      turnId: String(turn.id),
      attemptId: String(attempt.id),
    },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The turn could not be stopped.");
  }
  return { kind: "interrupted" };
}

/**
 * An approval in the words its card uses: what wants to happen, the whole
 * call with any text that goes with it, and the lines that say which agent
 * asks and why.
 */
export function approvalText(approval: NativeHarnessApproval): {
  readonly question: string;
  readonly call: string;
  readonly why: ReadonlyArray<string>;
} {
  const { source } = approval;
  const detail = nativeHarnessApprovalDetail(approval);
  return {
    question: nativeHarnessApprovalQuestion(approval),
    call: [nativeHarnessApprovalCall(approval), ...(detail === undefined ? [] : [detail])].join(
      "\n",
    ),
    why: [
      ...(source === undefined
        ? []
        : [
            `Agent ${String(source.runId).slice(0, 8)} · ${source.providerName ?? "Provider"} · ${source.modelId}`,
          ]),
      nativeHarnessApprovalReason(approval),
    ],
  };
}

/**
 * The lines an approval prints ahead of its question when the thread took in
 * outside content: why it asks and each source that marked the thread. Empty
 * for an approval on a clean thread.
 */
export function approvalOutsideContentText(
  approval: Pick<NativeHarnessApproval, "outsideContent">,
): ReadonlyArray<string> {
  if (approval.outsideContent === undefined) return [];
  const { reason, rows, more } = approvalOutsideContentLines(approval.outsideContent, (at) => {
    if (at === undefined) return undefined;
    const parsed = new Date(at);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toLocaleString();
  });
  return [
    reason,
    ...rows.map((row) => `  - ${row.name}: ${row.reads}`),
    ...(more ? [`  ${more}`] : []),
  ];
}

/**
 * A marked thread's command lists the hosts it may reach. The host ticks its
 * thread and Project rules and leaves its proposals unticked; these are the
 * positions (from 0) it ticked.
 */
export function preselectedCommandHosts(
  approval: Pick<NativeHarnessApproval, "commandHosts">,
): ReadonlySet<number> {
  const ticked = new Set<number>();
  approval.commandHosts?.forEach((entry, index) => {
    if (entry.preselected) ticked.add(index);
  });
  return ticked;
}

/**
 * Reads the hosts a person names by their number in the list: `1 3`, `1,3`,
 * or `none`. Anything else, a number the list does not have included, reads
 * as nothing chosen at all, so a typo never sends a host the person did not
 * mean.
 */
export function readCommandHostNumbers(
  text: string,
  count: number,
): ReadonlySet<number> | undefined {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === "none") return new Set();
  const parts = trimmed.split(/[\s,]+/).filter((part) => part.length > 0);
  if (parts.length === 0) return undefined;
  const chosen = new Set<number>();
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return undefined;
    const number = Number(part);
    if (number < 1 || number > count) return undefined;
    chosen.add(number - 1);
  }
  return chosen;
}

/** The listed hosts at the ticked positions, as the host takes them back. */
export function chosenCommandHosts(
  approval: Pick<NativeHarnessApproval, "commandHosts">,
  ticked: ReadonlySet<number>,
): ReadonlyArray<NativeHarnessCommandHostChoice> {
  return (approval.commandHosts ?? [])
    .filter((_entry, index) => ticked.has(index))
    .map((entry) => ({ host: entry.host, port: entry.port }));
}

const COMMAND_HOST_ORIGIN: Record<NativeHarnessCommandHost["from"], string> = {
  "thread-rule": "thread rule",
  "project-rule": "Project rule",
  proposal: "proposal",
};

/** One line per listed host: its tick, number, host and port, and where it came from. */
export function commandHostLines(
  approval: Pick<NativeHarnessApproval, "commandHosts">,
  ticked: ReadonlySet<number>,
): ReadonlyArray<string> {
  return (approval.commandHosts ?? []).map(
    (entry, index) =>
      `[${ticked.has(index) ? "x" : " "}] ${String(index + 1)}. ${entry.host}:${String(entry.port)}  ${COMMAND_HOST_ORIGIN[entry.from]}`,
  );
}

/**
 * The approval's answer. Hosts go only with "approve" on an approval that
 * listed them; the command reaches the ones sent and nothing else.
 */
export function approvalDecisionBody(
  approval: Pick<NativeHarnessApproval, "id" | "commandHosts">,
  decision: "approve" | "approve-always" | "deny",
  commandHosts: ReadonlyArray<NativeHarnessCommandHostChoice> = [],
): DecideNativeHarnessApproval {
  return {
    approvalId: approval.id,
    decision,
    ...(approval.commandHosts !== undefined && decision === "approve" ? { commandHosts } : {}),
  };
}

export async function decideAgentApproval(
  session: OpenedLocalControlSession,
  threadId: string,
  body: DecideNativeHarnessApproval,
): Promise<NativeHarnessApprovalDecisionResult> {
  const response = await session.send({
    path: `${sessionsPath(threadId)}/approvals`,
    method: "POST",
    body,
  });
  return decodeHostAnswer(NativeHarnessApprovalDecisionResult)(response.body);
}

export async function steerAgent(
  session: OpenedLocalControlSession,
  threadId: string,
  command: SteerNativeHarnessSession,
): Promise<HostRefusal | { readonly kind: "steered" }> {
  const response = await session.send({
    path: `${sessionsPath(threadId)}/steering`,
    method: "POST",
    body: command,
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The note was not queued.");
  }
  return { kind: "steered" };
}

/**
 * Takes every queued note for this client to send as the next prompt. The
 * host empties the queue in the same step, so another client watching the
 * same turn end gets none of them and cannot send them twice.
 */
export async function takeAgentSteering(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<
  HostRefusal | { readonly kind: "taken"; readonly notes: ReadonlyArray<NativeHarnessSteeringNote> }
> {
  const response = await session.send({
    path: `${sessionsPath(threadId)}/steering`,
    method: "POST",
    body: { kind: "take" },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The notes could not be taken.");
  }
  return {
    kind: "taken",
    notes: decodeHostAnswer(NativeHarnessSteeringTaken)(response.body).taken,
  };
}

/**
 * The thread's Side Chat, opened by the host: one read-only text thread about
 * this thread, the same one the app's Side Chat panel shows. It can read the
 * source but never message, steer, or approve it.
 */
export async function openAgentSideChat(
  session: OpenedLocalControlSession,
  sourceThreadId: string,
): Promise<HostRefusal | { readonly kind: "opened"; readonly sidecar: SideChatSidecar }> {
  const requestId = randomUUID();
  const response = await session.send({
    path: "/api/thread-mentions/commands",
    method: "POST",
    body: { kind: "open-side-chat", requestId, sourceThreadId },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "Side Chat could not open.");
  }
  const result = decodeHostAnswer(ThreadMentionCommandResult)(response.body);
  if (result.kind === "side-chat-opened") return { kind: "opened", sidecar: result.sidecar };
  return {
    kind: "refused",
    category:
      result.kind === "failed" && result.reason === "unavailable"
        ? "unavailable"
        : result.kind === "failed" && result.reason === "unsupported-mode"
          ? "invalid-argument"
          : "failed",
    message:
      result.kind === "failed" && result.reason === "unsupported-mode"
        ? "This thread has no Side Chat."
        : result.kind === "failed" && result.reason === "unavailable"
          ? "Side Chat is unavailable on this host right now."
          : "Side Chat could not open for this thread.",
  };
}

export async function readAgentGoal(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<HostRefusal | { readonly kind: "goal"; readonly goal: ThreadGoal | null }> {
  const response = await session.send({
    path: `/api/goals?threadId=${encodeURIComponent(threadId)}`,
    method: "GET",
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The goal could not be read.");
  }
  const goal = (response.body as { readonly goal?: unknown } | undefined)?.goal;
  return {
    kind: "goal",
    goal: goal === null || goal === undefined ? null : decodeHostAnswer(ThreadGoal)(goal),
  };
}

/**
 * Revises the goal's objective against the version this client read. A goal
 * another client changed first is refused as `stale`, never overwritten, so
 * the person sees the newer goal before deciding again.
 */
export async function reviseAgentGoal(
  session: OpenedLocalControlSession,
  goal: ThreadGoal,
  objective: string,
): Promise<HostRefusal | { readonly kind: "stale" } | { readonly kind: "revised" }> {
  const response = await session.send({
    path: "/api/goals/commands",
    method: "POST",
    body: {
      kind: "revise-thread-goal",
      threadId: String(goal.threadId),
      expectedVersion: goal.version,
      goalId: String(goal.id),
      revisionId: randomUUID(),
      objective,
    },
  });
  if (response.status === 200) return { kind: "revised" };
  const category = (response.body as { readonly category?: unknown } | undefined)?.category;
  if (response.status === 409 && category === "stale") return { kind: "stale" };
  return hostRefusalFromResponse(response, "The goal was not revised.");
}

export function isAgentTurnRunning(thread: FolderlessThreadView | undefined): boolean {
  const attempt = thread?.turns.at(-1)?.attempts.at(-1);
  const outcome = attempt === undefined ? undefined : standingAttemptOutcome(attempt);
  return outcome === "streaming" || outcome === "queued" || outcome === "waiting";
}

/**
 * text threads on the host, newest first by when each last moved: a pin, a
 * rename or a snooze does not bring a thread to the top.
 */
export async function listAgentThreads(
  session: OpenedLocalControlSession,
): Promise<ReadonlyArray<FolderlessNavigationRow>> {
  const response = await session.send({ path: "/api/chat/navigation", method: "GET" });
  if (response.status !== 200) return [];
  return [...decodeHostAnswer(FolderlessThreadNavigation)(response.body).threads].sort((a, b) =>
    threadActivityTime(b).localeCompare(threadActivityTime(a)),
  );
}

export interface AgentNavigationThread {
  readonly id: string;
  readonly title: string;
  readonly mode: ThreadRoute;
  readonly projectId?: string | undefined;
  readonly updatedAt: string;
  readonly executing: boolean;
  readonly awaitingInput: boolean;
  readonly readyForReview?: boolean;
}

/** Lightweight projections; these reads never observe Git or change the active window. */
export async function listAgentNavigation(
  session: OpenedLocalControlSession,
  mode: ThreadRoute,
): Promise<readonly AgentNavigationThread[]> {
  const response = await session.send({ path: `/api/${mode}/navigation`, method: "GET" });
  if (response.status !== 200)
    throw new Error(refusalMessage(response, "Thread navigation is unavailable."));
  if (mode === THREAD_ROUTE.text)
    return decodeHostAnswer(FolderlessThreadNavigation)(response.body).threads.map((thread) => ({
      ...thread,
      mode,
      updatedAt: threadActivityTime(thread),
      awaitingInput: thread.awaitingInput === true,
    }));
  const view =
    mode === THREAD_ROUTE.checkout
      ? decodeHostAnswer(CheckoutThreadNavigation)(response.body)
      : decodeHostAnswer(FolderThreadNavigation)(response.body);
  const reviewIds = new Set<string>();
  if (mode === THREAD_ROUTE.checkout) {
    const board = await session.send({
      path: "/api/code/board",
      method: "POST",
      body: { version: 1 },
    });
    if (board.status === 200) {
      for (const card of decodeHostAnswer(CodeBoardView)(board.body).cards) {
        if (
          !card.executing &&
          card.reviewState.freshness === "fresh" &&
          card.reviewState.state === "pending"
        )
          reviewIds.add(String(card.threadId));
      }
    }
  }
  // A turn is journaled beside its thread, so its last turn is listed apart:
  // in a Code read's activity, and on a Work read's runtime rows.
  const lastTurns = lastTurnTimes<string>("activity" in view ? view.activity : view.runtime);
  return view.threads
    .filter((thread) => thread.lifecycle === "active")
    .map((thread) => {
      const runtime = view.runtime.find((entry) => entry.threadId === thread.id);
      return {
        id: String(thread.id),
        title: thread.title,
        mode,
        projectId: String(thread.projectId),
        updatedAt: threadActivityTime<string>({
          updatedAt: thread.updatedAt,
          quietUpdate: thread.quietUpdate,
          lastTurnAt: lastTurns.get(String(thread.id)),
        }),
        executing: runtime?.executing === true,
        awaitingInput: runtime?.awaitingInput === true,
        readyForReview: reviewIds.has(String(thread.id)),
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface AgentModelChoice {
  readonly instanceId: string;
  readonly driverKind?: import("@octant/contracts").ProviderDriverKind;
  readonly endpoint: string;
  readonly modelId: string;
  readonly displayName: string;
  readonly contextLimit: number | undefined;
  readonly options?: import("@octant/contracts").ProviderModel["options"];
  /** The host starts nothing on this endpoint now, because Octant Harness is off. */
  readonly threadsOff?: true;
}

/** The models a thread can start on now, which is what a list offers. */
export function startableAgentModels<T extends { readonly threadsOff?: true }>(
  models: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return models.filter((model) => model.threadsOff === undefined);
}

/** The models a person can name, as a refusal lists them. */
export function agentModelsHere(models: ReadonlyArray<AgentModelChoice>): string {
  return (
    startableAgentModels(models)
      .map((entry) => `${entry.endpoint}/${entry.modelId}`)
      .join(", ") || "none"
  );
}

/**
 * Models offered by enabled providers, including native coding runtimes. An
 * endpoint Octant Harness keeps back is marked rather than left out: a thread
 * already on one still shows its model, and naming one reaches the host, which
 * says why it is refused.
 */
export async function listAgentModels(
  session: OpenedLocalControlSession,
  scope: "harness" | typeof THREAD_ROUTE.text | "coding" | typeof THREAD_ROUTE.folder = "coding",
): Promise<ReadonlyArray<AgentModelChoice>> {
  const response = await session.send({ path: "/api/providers/bootstrap", method: "GET" });
  if (response.status !== 200) return [];
  const snapshot = decodeHostAnswer(ProviderRegistrySnapshot)(response.body);
  const instances = snapshot.instances.filter(
    (instance) =>
      instance.enabled &&
      !isMediaProfileDriverKind(instance.driverKind) &&
      (scope !== "harness" || isNativeHarnessDriverKind(instance.driverKind)),
  );
  const observations = [...snapshot.observedStates];
  if (scope !== "harness") {
    // The listener starts before provider warming finishes. Join the host's
    // deduplicated probes so missing cold observations cannot hide a match or
    // make a model shared by two accounts appear unique.
    const pending = instances.filter(
      (instance) => !observations.some((state) => String(state.instanceId) === String(instance.id)),
    );
    const results = await Promise.all(
      pending.map((instance) =>
        session.send({
          path: `/api/providers/${encodeURIComponent(String(instance.id))}/probe`,
          method: "POST",
          body: {},
        }),
      ),
    );
    if (results.some((result) => result.status !== 200)) return [];
    for (const result of results)
      observations.push(decodeHostAnswer(ProviderProbeResult)(result.body));
  }
  const choices: AgentModelChoice[] = [];
  for (const instance of instances) {
    const observed = observations.find((state) => String(state.instanceId) === String(instance.id));
    for (const model of observed?.models ?? []) {
      if (
        scope === THREAD_ROUTE.folder &&
        !hasWorkToolAuthority(instance.driverKind, model, observed?.verifiedToolModelIds ?? [])
      )
        continue;
      choices.push({
        instanceId: String(instance.id),
        driverKind: instance.driverKind,
        endpoint: instance.displayName,
        modelId: String(model.id),
        displayName: model.displayName ?? String(model.id),
        contextLimit: model.contextLimit,
        options: model.options,
        ...(observed?.threadsOff === undefined ? {} : { threadsOff: true as const }),
      });
    }
  }
  return choices;
}

export async function changeAgentModel(
  session: OpenedLocalControlSession,
  thread: Pick<FolderlessThreadView, "thread">,
  choice: Pick<AgentModelChoice, "instanceId" | "modelId"> & {
    readonly modelOptionValues?: Readonly<Record<string, string>>;
  },
): Promise<HostRefusal | { readonly kind: "changed" }> {
  const response = await session.send({
    path: THREAD_COMMAND_PATH.text,
    method: "POST",
    body: {
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: String(thread.thread.id),
      expectedVersion: thread.thread.version,
      providerInstanceId: choice.instanceId,
      modelId: choice.modelId,
      ...(choice.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: choice.modelOptionValues }),
    },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The model was not changed.");
  }
  return { kind: "changed" };
}

/** Change a coding thread through the same versioned command its composer sends. */
export async function changeAgentThreadModel(
  session: OpenedLocalControlSession,
  thread: {
    readonly id: string;
    readonly version: number;
    readonly mode: ThreadRoute;
  },
  choice: Pick<AgentModelChoice, "instanceId" | "modelId"> & {
    readonly modelOptionValues?: Readonly<Record<string, string>>;
  },
): Promise<HostRefusal | { readonly kind: "changed" }> {
  if (thread.mode === THREAD_ROUTE.text)
    return changeAgentModel(
      session,
      { thread: { id: thread.id, version: thread.version } } as Pick<
        FolderlessThreadView,
        "thread"
      >,
      choice,
    );
  const response = await session.send({
    path: THREAD_COMMAND_PATH_BY_ROUTE[thread.mode],
    method: "POST",
    body: {
      kind: THREAD_COMMAND_BY_ROUTE[thread.mode].changeProvider,
      threadId: thread.id,
      expectedVersion: thread.version,
      providerInstanceId: choice.instanceId,
      modelId: choice.modelId,
      ...(choice.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: choice.modelOptionValues }),
    },
  });
  const body = response.body as {
    kind?: string;
    thread?: { id?: string; providerInstanceId?: string; modelId?: string };
  } | null;
  if (
    response.status !== 200 ||
    body?.kind !== "thread-updated" ||
    body.thread?.id !== thread.id ||
    body.thread.providerInstanceId !== choice.instanceId ||
    body.thread.modelId !== choice.modelId
  ) {
    return hostRefusalFromResponse(response, "The model was not changed.");
  }
  return { kind: "changed" };
}

/**
 * Archives a thread through the same versioned command its row menu sends. The
 * thread can be restored in Octant; nothing is deleted.
 */
export async function archiveAgentThread(
  session: OpenedLocalControlSession,
  thread: AgentLifecycleThread,
): Promise<HostRefusal | { readonly kind: "archived" }> {
  const changed = await sendAgentThreadLifecycle(session, thread, "archived");
  return changed.kind === "changed"
    ? { kind: "archived" }
    : hostRefusalFromResponse(changed.response, "The thread was not archived.");
}

/** Puts an archived thread back: the same command as Archive, with `active`. */
export async function restoreAgentThread(
  session: OpenedLocalControlSession,
  thread: AgentLifecycleThread,
): Promise<HostRefusal | { readonly kind: "restored" }> {
  const changed = await sendAgentThreadLifecycle(session, thread, "active");
  return changed.kind === "changed"
    ? { kind: "restored" }
    : hostRefusalFromResponse(changed.response, "The thread was not restored.");
}

export interface AgentLifecycleThread {
  readonly id: string;
  readonly version: number;
  readonly mode: ThreadRoute;
}

async function sendAgentThreadLifecycle(
  session: OpenedLocalControlSession,
  thread: AgentLifecycleThread,
  lifecycle: "archived" | "active",
) {
  const response = await session.send({
    path: THREAD_COMMAND_PATH_BY_ROUTE[thread.mode],
    method: "POST",
    body: {
      kind: THREAD_COMMAND_BY_ROUTE[thread.mode].changeLifecycle,
      threadId: thread.id,
      expectedVersion: thread.version,
      lifecycle,
    },
  });
  return response.status === 200
    ? ({ kind: "changed" } as const)
    : ({ kind: "refused", response } as const);
}

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/plain",
  ".log": "text/plain",
  ".json": "text/plain",
  ".csv": "text/plain",
  ".ts": "text/plain",
  ".tsx": "text/plain",
  ".js": "text/plain",
  ".py": "text/plain",
  ".rs": "text/plain",
  ".go": "text/plain",
  ".css": "text/plain",
  ".html": "text/plain",
  ".yml": "text/plain",
  ".yaml": "text/plain",
  ".toml": "text/plain",
  ".sh": "text/plain",
};

export function attachmentMediaType(path: string): string | undefined {
  return MEDIA_TYPES[extname(path).toLowerCase()];
}

/** Stages a local file on the thread so the next prompt can carry it. */
export async function uploadAgentAttachment(
  session: OpenedLocalControlSession,
  threadId: string,
  path: string,
  mode: ThreadRoute = THREAD_ROUTE.text,
): Promise<HostRefusal | { readonly kind: "uploaded"; readonly attachmentId: string }> {
  const mediaType = attachmentMediaType(path);
  if (mediaType === undefined) {
    return {
      kind: "refused",
      category: "invalid-argument",
      message: `${basename(path)} is not a file type a thread can carry.`,
    };
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(path));
  } catch {
    return { kind: "refused", category: "unavailable", message: `${path} could not be read.` };
  }
  const attachmentId = randomUUID();
  const response = await session.send({
    path: `/api/${mode}/attachments`,
    method: mode === THREAD_ROUTE.text ? "POST" : "PUT",
    bytes,
    headers: {
      "content-type": mediaType,
      [THREAD_HEADERS_BY_ROUTE[mode].threadId]: threadId,
      [THREAD_HEADERS_BY_ROUTE[mode].attachmentId]: attachmentId,
      [THREAD_HEADERS_BY_ROUTE[mode].displayName]: encodeURIComponent(basename(path)),
    },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, `${basename(path)} was not accepted.`);
  }
  return {
    kind: "uploaded",
    attachmentId:
      mode === THREAD_ROUTE.text
        ? String(decodeHostAnswer(FolderlessAttachment)(response.body).id)
        : mode === THREAD_ROUTE.checkout
          ? String(decodeHostAnswer(CheckoutAttachmentReference)(response.body).attachmentId)
          : String(decodeHostAnswer(FolderAttachmentReference)(response.body).attachmentId),
  };
}

/** How much of the model's window the last turn used, when the model says how big it is. */
export function contextPercent(
  thread:
    | {
        readonly providerInstanceId: string;
        readonly modelId: string;
        readonly turns: ReadonlyArray<{ readonly inputTokens?: number }>;
      }
    | undefined,
  models: ReadonlyArray<AgentModelChoice>,
): number | undefined {
  if (thread === undefined) return undefined;
  const limit = models.find(
    (choice) =>
      choice.instanceId === thread.providerInstanceId && choice.modelId === thread.modelId,
  )?.contextLimit;
  const used = thread.turns.at(-1)?.inputTokens;
  if (limit === undefined || used === undefined || limit <= 0) return undefined;
  return Math.min(100, Math.round((used / limit) * 100));
}
