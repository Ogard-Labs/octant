import { createHmac, timingSafeEqual } from "node:crypto";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  FolderlessThreadNavigation,
  FolderlessThreadView,
  CheckoutThreadNavigation,
  CheckoutThreadView,
  MAX_AGENT_THREAD_LIST_CURSOR_LENGTH,
  NativeHarnessSessionView,
  ProjectBootstrap,
  type AgentThreadSummaryStatus,
  type ThreadRoute,
  type ProjectSummary,
  type Questionnaire,
  FolderThreadBootstrap,
  FolderThreadView,
  decodeHostAnswer,
} from "@octant/contracts";
import { PendingRequest } from "@octant/contracts/pending-requests";
import { lastTurnTimes, nativeHarnessApprovalLine, threadActivityTime } from "@octant/domain";
import {
  archiveAgentThread as archiveThread,
  restoreAgentThread as restoreThread,
  type AgentLifecycleThread,
  changeAgentThreadModel,
  hostRefusalFromResponse,
  listAgentModels,
  type HostRefusal,
} from "./agentHost";
import {
  agentThreadPort,
  isAgentSnapshotRunning,
  openAgentThreadById,
  pickAgentModel,
  type AgentThreadPort,
  type AgentThreadSnapshot,
  type AgentTurnOutcome,
} from "./agentThread";
import type { OpenedLocalControlSession } from "./localControl";
import { openAgentWindow } from "./agentWindow";

/**
 * Starting and following a thread for a caller that does not sit at a
 * terminal: `octant agent --detach`, `octant agent status`, and the MCP server
 * other agents use. Everything goes through the same thread ports and routes as
 * `octant agent`, so the host decides authority exactly as it does for the app.
 */

type AgentTurnSend = Awaited<ReturnType<AgentThreadPort["send"]>>;

export type AgentTurnStart =
  | HostRefusal
  | {
      /** A read failed or timed out while the send could still be in flight. */
      readonly kind: "unconfirmed";
      readonly message: string;
      readonly settled: Promise<AgentTurnSend>;
    }
  | {
      readonly kind: "started";
      /** Absent when the host accepted the turn but had not listed it yet. */
      readonly turnId?: string;
      /**
       * Resolves when the send itself has answered. A Chat send answers only
       * once its turn has ended, so a caller keeps its session open until then.
       */
      readonly settled: Promise<AgentTurnSend>;
    };

/** How long a start waits for the host to list the turn it accepted. */
const TURN_LISTED_TIMEOUT_MS = 30_000;

function findTurnByPlannedId(
  snapshot: AgentThreadSnapshot,
  mode: ThreadRoute,
  plannedTurnId: string,
): AgentThreadSnapshot["turns"][number] | undefined {
  for (let index = snapshot.turns.length - 1; index >= 0; index -= 1) {
    const turn = snapshot.turns[index];
    if (turn === undefined) continue;
    if (mode === THREAD_ROUTE.text) {
      if (turn.submissionId === plannedTurnId) return turn;
    } else if (turn.id === plannedTurnId) {
      return turn;
    }
  }
  return undefined;
}

/**
 * Sends the prompt and resolves as soon as the host lists the new turn,
 * without waiting for the reply. When `plannedTurnId` is given, only that
 * exact correlation ID (`operationId` for Code, `turnId` for Work,
 * `submissionId` for Chat) confirms acceptance.
 */
export async function startAgentTurn(
  port: AgentThreadPort,
  prompt: string,
  options: {
    readonly pollIntervalMs?: number;
    readonly plannedTurnId?: string;
    readonly timeoutMs?: number;
  } = {},
): Promise<AgentTurnStart> {
  const baseline = await port.read();
  if (baseline === undefined) {
    return {
      kind: "refused",
      category: "unavailable",
      message: "The thread could not be read before sending. Try again.",
    };
  }
  const before = baseline.turns.at(-1)?.id;
  // Held in an object so each check reads the send's answer as of now; it
  // lands while the reads below are awaited.
  const send: { answer?: AgentTurnSend } = {};
  const sendExtras = {
    ...(port.mode === THREAD_ROUTE.folder ? { waitForDispatch: true as const } : {}),
    ...(options.plannedTurnId === undefined ? {} : { plannedTurnId: options.plannedTurnId }),
  };
  const sending = port
    .send(prompt, Object.keys(sendExtras).length === 0 ? undefined : sendExtras)
    .catch((): HostRefusal => ({
      kind: "refused",
      category: "unconfirmed",
      message: "The host did not confirm the send. The turn may have started.",
    }))
    .then((answer) => {
      send.answer = answer;
      return answer;
    });
  const interval = options.pollIntervalMs ?? 500;
  const deadline = Date.now() + (options.timeoutMs ?? TURN_LISTED_TIMEOUT_MS);
  for (;;) {
    let snapshot: AgentThreadSnapshot | undefined;
    try {
      snapshot = await port.read();
    } catch {
      return send.answer?.kind === "refused"
        ? send.answer
        : {
            kind: "unconfirmed",
            message: "The thread could not be read after sending.",
            settled: sending,
          };
    }
    if (options.plannedTurnId !== undefined) {
      const matched =
        snapshot === undefined
          ? undefined
          : findTurnByPlannedId(snapshot, port.mode, options.plannedTurnId);
      if (matched !== undefined) {
        return { kind: "started", turnId: matched.id, settled: sending };
      }
      if (send.answer?.kind === "refused") return send.answer;
      if (Date.now() >= deadline) {
        return send.answer?.kind === "sent" &&
          send.answer.confirmedCorrelationId === options.plannedTurnId
          ? { kind: "started", turnId: options.plannedTurnId, settled: sending }
          : {
              kind: "unconfirmed",
              message: "The host did not confirm the planned turn in time.",
              settled: sending,
            };
      }
    } else {
      if (send.answer?.kind === "refused") return send.answer;
      const turn = snapshot?.turns.at(-1);
      if (turn !== undefined && turn.id !== before) {
        return { kind: "started", turnId: turn.id, settled: sending };
      }
      if (Date.now() >= deadline) {
        return send.answer?.kind === "sent"
          ? { kind: "started", settled: sending }
          : {
              kind: "unconfirmed",
              message: "The host did not show the new turn in time.",
              settled: sending,
            };
      }
    }
    if (send.answer === undefined) await Promise.race([pause(interval), sending]);
    else await pause(interval);
  }
}

/** A question the thread waits on that a caller of this module may answer. */
export interface AgentOpenQuestion {
  readonly questionId: string;
  readonly prompt: string;
  readonly options: ReadonlyArray<string>;
  /**
   * The agent's question set, when it asked one: a one-question set takes a
   * listed option or free text, and a set of several takes one JSON response.
   */
  readonly questionnaire?: Questionnaire;
}

/** A request only the person answers, in Octant: approvals, decisions, and the like. */
export interface AgentPersonRequest {
  readonly kind: string;
  readonly text?: string;
}

export interface AgentThreadState {
  readonly threadId: string;
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly projectName?: string;
  /**
   * `waiting-for-answer`: a question this caller can answer is open.
   * `waiting-for-person`: an approval or other request waits on the person in
   * Octant. `running`: the turn is working. `idle`: nothing is running.
   */
  readonly status: "running" | "waiting-for-answer" | "waiting-for-person" | "idle";
  readonly turns: ReadonlyArray<{
    readonly turnId: string;
    readonly prompt: string;
    readonly reply: string;
    readonly outcome: AgentTurnOutcome;
  }>;
  readonly questions: ReadonlyArray<AgentOpenQuestion>;
  readonly waitingInOctant: ReadonlyArray<AgentPersonRequest>;
  /**
   * The host's list of what waits on the person could not be read whole (it
   * failed, or held more than it returned), so an empty `waitingInOctant`
   * does not prove nothing waits.
   */
  readonly waitingIncomplete?: true;
}

/**
 * The thread as a caller following it sees it: its newest turns, whether it
 * is working, and what it waits on. The window must already have the thread
 * open (`openAgentThreadById`), as the host answers reads only then.
 */
export async function readAgentThreadState(
  session: OpenedLocalControlSession,
  opened: { readonly threadId: string; readonly mode: ThreadRoute; readonly projectName?: string },
  options: { readonly turns?: number } = {},
): Promise<HostRefusal | { readonly kind: "read"; readonly state: AgentThreadState }> {
  const port = agentThreadPort(session, opened.mode, opened.threadId);
  const snapshot = await port.read();
  if (snapshot === undefined)
    return { kind: "refused", category: "unavailable", message: "The thread could not be read." };
  const pendingQuestion = snapshot.pendingQuestion;
  const pendingQuestionAnswerable =
    pendingQuestion !== undefined &&
    isPendingRequestAnswerableHere({
      mode: opened.mode,
      kind: "question",
      ...(pendingQuestion.secret === true ? { secret: true } : {}),
      ...(pendingQuestion.questionnaire === undefined
        ? {}
        : { questionnaire: pendingQuestion.questionnaire }),
    });
  const questions = [
    ...(await harnessQuestions(session, opened.threadId)),
    ...(pendingQuestion !== undefined && pendingQuestionAnswerable
      ? [
          {
            questionId: pendingQuestion.id,
            prompt: pendingQuestion.prompt,
            options: pendingQuestion.options,
            ...(pendingQuestion.questionnaire === undefined
              ? {}
              : { questionnaire: pendingQuestion.questionnaire }),
          },
        ]
      : []),
  ];
  const waiting = await personRequests(session, opened.threadId);
  const waitingInOctant =
    pendingQuestion !== undefined &&
    !pendingQuestionAnswerable &&
    !waiting.requests.some(
      (request) => request.kind === "question" && request.text === pendingQuestion.prompt,
    )
      ? [...waiting.requests, { kind: "question", text: pendingQuestion.prompt }]
      : waiting.requests;
  return {
    kind: "read",
    state: {
      threadId: opened.threadId,
      mode: opened.mode,
      title: snapshot.title,
      ...(opened.projectName === undefined ? {} : { projectName: opened.projectName }),
      status: classifyThreadStatus({
        hasAnswerableQuestion: questions.length > 0,
        hasPersonRequest: waitingInOctant.length > 0,
        running: isAgentSnapshotRunning(snapshot),
      }),
      turns: snapshot.turns.slice(-Math.max(1, options.turns ?? 1)).map((turn) => ({
        turnId: turn.id,
        prompt: turn.prompt,
        reply: turn.reply,
        outcome: turn.outcome,
      })),
      questions,
      waitingInOctant,
      ...(waiting.complete ? {} : { waitingIncomplete: true as const }),
    },
  };
}

/** Opens a thread by id in this window and reads its state. */
export async function openAndReadAgentThread(
  session: OpenedLocalControlSession,
  threadId: string,
  options: { readonly turns?: number } = {},
): Promise<HostRefusal | { readonly kind: "read"; readonly state: AgentThreadState }> {
  const opened = await openAgentThreadById(session, threadId);
  if (opened.kind === "refused") return opened;
  return await readAgentThreadState(
    session,
    {
      threadId,
      mode: opened.mode,
      ...(opened.projectName === undefined ? {} : { projectName: opened.projectName }),
    },
    options,
  );
}

/**
 * Follows the thread until its turn ends, it waits on someone, the deadline
 * passes, or the signal aborts; answers the last state read either way.
 */
export async function waitForAgentTurn(
  session: OpenedLocalControlSession,
  opened: { readonly threadId: string; readonly mode: ThreadRoute; readonly projectName?: string },
  options: {
    readonly timeoutMs: number;
    readonly turns?: number;
    readonly pollIntervalMs?: number;
    readonly signal?: AbortSignal;
  },
): Promise<
  | HostRefusal
  | { readonly kind: "read"; readonly state: AgentThreadState; readonly timedOut: boolean }
> {
  const deadline = Date.now() + options.timeoutMs;
  const interval = options.pollIntervalMs ?? 1_000;
  for (;;) {
    const read = await readAgentThreadState(
      session,
      opened,
      options.turns === undefined ? undefined : { turns: options.turns },
    );
    if (read.kind === "refused") return read;
    if (read.state.status !== "running") return { ...read, timedOut: false };
    if (Date.now() >= deadline || options.signal?.aborted === true) {
      return { ...read, timedOut: true };
    }
    await pause(Math.min(interval, Math.max(0, deadline - Date.now())), options.signal);
  }
}

/** Stops the thread's running turn, if one is running. */
export async function stopAgentTurn(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<HostRefusal | { readonly kind: "interrupted" | "nothing-running" }> {
  const opened = await openAgentThreadById(session, threadId);
  if (opened.kind === "refused") return opened;
  return await agentThreadPort(session, opened.mode, threadId).interrupt();
}

/** Archives the thread, which the person can restore in Octant. */
export async function archiveAgentThread(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<HostRefusal | { readonly kind: "archived" }> {
  const opened = await openAgentThreadById(session, threadId);
  if (opened.kind === "refused") return opened;
  const snapshot = await agentThreadPort(session, opened.mode, threadId).read();
  if (snapshot === undefined)
    return { kind: "refused", category: "unavailable", message: "The thread could not be read." };
  return await archiveThread(session, {
    id: threadId,
    version: snapshot.version,
    mode: opened.mode,
  });
}

/**
 * Puts an archived thread back in its list. Lists leave archived threads out,
 * so the thread is read by its id in each mode in turn.
 */
export async function restoreAgentThread(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<HostRefusal | { readonly kind: "restored" }> {
  const found = await readAnyAgentThread(session, threadId);
  if (found === undefined) {
    return {
      kind: "refused",
      category: "not-found",
      message: `No thread ${threadId} on this host.`,
    };
  }
  if (found.lifecycle !== "archived") {
    return {
      kind: "refused",
      category: "invalid-argument",
      message: "This thread is not archived.",
    };
  }
  return await restoreThread(session, found);
}

/** One thread by id, archived or not, with the mode it lives in. */
async function readAnyAgentThread(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<(AgentLifecycleThread & { readonly lifecycle: string }) | undefined> {
  const id = encodeURIComponent(threadId);
  const checkoutResponse = await session.send({ path: `/api/code/threads/${id}`, method: "GET" });
  if (checkoutResponse.status === 200) {
    const { thread } = decodeHostAnswer(CheckoutThreadView)(checkoutResponse.body);
    return {
      id: threadId,
      mode: THREAD_ROUTE.checkout,
      version: thread.version,
      lifecycle: thread.lifecycle,
    };
  }
  const folderResponse = await session.send({ path: `/api/work/threads/${id}`, method: "GET" });
  if (folderResponse.status === 200) {
    const { thread } = decodeHostAnswer(FolderThreadView)(folderResponse.body);
    return {
      id: threadId,
      mode: THREAD_ROUTE.folder,
      version: thread.version,
      lifecycle: thread.lifecycle,
    };
  }
  const textResponse = await session.send({ path: `/api/chat/threads/${id}`, method: "GET" });
  if (textResponse.status === 200) {
    const { thread } = decodeHostAnswer(FolderlessThreadView)(textResponse.body);
    return {
      id: threadId,
      mode: THREAD_ROUTE.text,
      version: thread.version,
      lifecycle: thread.lifecycle,
    };
  }
  return undefined;
}

/**
 * Sets the model the thread's next turn runs on. A turn already running keeps
 * the model it started on.
 */
export async function setAgentThreadModel(
  session: OpenedLocalControlSession,
  threadId: string,
  wanted: string,
): Promise<HostRefusal | { readonly kind: "changed"; readonly model: string }> {
  const opened = await openAgentThreadById(session, threadId);
  if (opened.kind === "refused") return opened;
  const models = await listAgentModels(
    session,
    opened.mode === THREAD_ROUTE.checkout ? "coding" : opened.mode,
  );
  const choice = pickAgentModel(models, wanted);
  if (choice === undefined) {
    return {
      kind: "refused",
      category: "not-found",
      message: `No unique provider/model matches "${wanted}". Models here: ${models.map((entry) => `${entry.endpoint}/${entry.modelId}`).join(", ") || "none"}.`,
    };
  }
  const snapshot = await agentThreadPort(session, opened.mode, threadId).read();
  if (snapshot === undefined)
    return { kind: "refused", category: "unavailable", message: "The thread could not be read." };
  const changed = await changeAgentThreadModel(
    session,
    { id: threadId, version: snapshot.version, mode: opened.mode },
    choice,
  );
  return changed.kind === "refused"
    ? changed
    : { kind: "changed", model: `${choice.endpoint}/${choice.modelId}` };
}

/**
 * Answers an open question: a harness question through the session route the
 * Agents tab uses, a folderless turn's question through the thread port. Anything
 * else (an approval, a decision, a provider's own request) is the person's to
 * answer in Octant, so it is refused here.
 */
export async function answerAgentQuestion(
  session: OpenedLocalControlSession,
  input: { readonly threadId: string; readonly questionId: string; readonly answer: string },
): Promise<HostRefusal | { readonly kind: "answered" }> {
  const opened = await openAgentThreadById(session, input.threadId);
  if (opened.kind === "refused") return opened;
  const harness = await harnessQuestions(session, input.threadId);
  if (harness.some((question) => question.questionId === input.questionId)) {
    const response = await session.send({
      path: `/api/native-harness/sessions/${encodeURIComponent(input.threadId)}/questions`,
      method: "POST",
      body: { questionId: input.questionId, answer: input.answer },
    });
    return response.status === 200
      ? { kind: "answered" }
      : hostRefusalFromResponse(response, "The host refused the answer.");
  }
  const port = agentThreadPort(session, opened.mode, input.threadId);
  const asked = (await port.read())?.pendingQuestion;
  if (asked !== undefined && asked.id === input.questionId && port.answerQuestion !== undefined) {
    if (
      !isPendingRequestAnswerableHere({
        mode: opened.mode,
        kind: "question",
        ...(asked.secret === true ? { secret: true } : {}),
        ...(asked.questionnaire === undefined ? {} : { questionnaire: asked.questionnaire }),
      })
    ) {
      return {
        kind: "refused",
        category: "forbidden",
        message:
          asked.secret === true
            ? "That question asks for a secret and must be answered by the person in Octant."
            : "Only the person in Octant can answer that question.",
      };
    }
    return await port.answerQuestion(asked, input.answer);
  }
  return {
    kind: "refused",
    category: "not-found",
    message:
      "That question is not open on this thread. Read the thread for the questions that can be answered here; approvals and other requests are answered by the person in Octant.",
  };
}

export interface AgentProjectRow {
  readonly name: string;
  readonly type: ThreadRoute;
  readonly folder?: string;
}

/** The host's active Projects, or why they could not be read. */
export async function readActiveProjects(
  session: OpenedLocalControlSession,
): Promise<
  HostRefusal | { readonly kind: "read"; readonly active: ReadonlyArray<ProjectSummary> }
> {
  const response = await session.send({ path: "/api/projects/bootstrap", method: "GET" });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "Projects are unavailable on this host.");
  }
  return { kind: "read", active: decodeHostAnswer(ProjectBootstrap)(response.body).active };
}

export function projectRow(project: ProjectSummary): AgentProjectRow {
  return {
    name: project.name,
    type: project.type,
    ...(project.type === THREAD_ROUTE.text ? {} : { folder: project.binding.canonicalRoot }),
  };
}

export interface AgentThreadRow {
  readonly threadId: string;
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly projectName?: string;
  readonly updatedAt: string;
  readonly status: AgentThreadSummaryStatus;
  /** Safe local Octant deep link (`octant://<mode>/thread/<uuid>`) when destination is local and known. */
  readonly openInOctant?: string;
}

const CANONICAL_THREAD_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Builds a canonical local deep link for an existing thread (`octant://<mode>/thread/<uuid>`).
 * Carries no query parameters, prompt text, credentials, or approval authority.
 */
export function octantThreadDeepLink(mode: ThreadRoute, threadId: string): string | undefined {
  if (!CANONICAL_THREAD_UUID.test(threadId)) return undefined;
  return `octant://${mode}/thread/${threadId.toLowerCase()}`;
}

/**
 * Deterministic strict total order for `list_threads`: newest `updatedAt`
 * first, breaking ties by `mode` ascending then `threadId` ascending using
 * locale-independent code-unit order.
 */
export function compareAgentThreadRows(
  a: Pick<AgentThreadRow, "updatedAt" | "mode" | "threadId">,
  b: Pick<AgentThreadRow, "updatedAt" | "mode" | "threadId">,
): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
  if (a.mode !== b.mode) return a.mode < b.mode ? -1 : 1;
  if (a.threadId !== b.threadId) return a.threadId < b.threadId ? -1 : 1;
  return 0;
}

export interface AgentThreadListCursorPosition {
  readonly updatedAt: string;
  readonly mode: ThreadRoute;
  readonly threadId: string;
}

/** Whether `row` falls strictly after `after` in `compareAgentThreadRows` order. */
export function comesAfterAgentThreadCursor(
  row: Pick<AgentThreadRow, "updatedAt" | "mode" | "threadId">,
  after: AgentThreadListCursorPosition,
): boolean {
  return compareAgentThreadRows(row, after) > 0;
}

function agentThreadListCursorMac(input: {
  readonly key: Uint8Array;
  readonly payload: string;
  readonly caller: string;
  readonly query: string;
}): Buffer {
  // Bind caller and query into the HMAC with unambiguous length framing rather
  // than embedding raw query strings in the base64url payload, so long folder
  // paths or Project names never push generated cursors past the input limit.
  return createHmac("sha256", input.key)
    .update(input.payload, "utf8")
    .update("\0", "utf8")
    .update(`${Buffer.byteLength(input.caller, "utf8")}:`, "utf8")
    .update(input.caller, "utf8")
    .update("\0", "utf8")
    .update(`${Buffer.byteLength(input.query, "utf8")}:`, "utf8")
    .update(input.query, "utf8")
    .digest();
}

/**
 * Encodes an opaque, HMAC-authenticated continuation cursor bound to the
 * caller identity, normalized query, and last returned thread position.
 */
export function encodeAgentThreadListCursor(input: {
  readonly key: Uint8Array;
  readonly caller: string;
  readonly query: string;
  readonly after: AgentThreadListCursorPosition;
}): string {
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      u: input.after.updatedAt,
      m: input.after.mode,
      t: input.after.threadId,
    }),
    "utf8",
  ).toString("base64url");
  const signature = agentThreadListCursorMac({
    key: input.key,
    payload,
    caller: input.caller,
    query: input.query,
  }).toString("base64url");
  return `v1.${payload}.${signature}`;
}

/**
 * Validates an opaque continuation cursor against its HMAC key, caller
 * identity, and normalized query. Returns `undefined` for tampered, malformed,
 * oversized, or mismatched cursors.
 */
export function decodeAgentThreadListCursor(input: {
  readonly cursor: string;
  readonly key: Uint8Array;
  readonly caller: string;
  readonly query: string;
}): AgentThreadListCursorPosition | undefined {
  if (input.cursor.length === 0 || input.cursor.length > MAX_AGENT_THREAD_LIST_CURSOR_LENGTH) {
    return undefined;
  }
  const parts = input.cursor.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return undefined;
  const [, payload, signature] = parts;
  if (payload === undefined || signature === undefined || payload.length === 0) return undefined;
  const expected = agentThreadListCursorMac({
    key: input.key,
    payload,
    caller: input.caller,
    query: input.query,
  });
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    return undefined;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const record = parsed as Readonly<Record<string, unknown>>;
  if (record["v"] !== 1) return undefined;
  const updatedAt = record["u"];
  const mode = record["m"];
  const threadId = record["t"];
  if (
    typeof updatedAt !== "string" ||
    updatedAt.length === 0 ||
    typeof threadId !== "string" ||
    threadId.length === 0 ||
    (mode !== THREAD_ROUTE.text && mode !== THREAD_ROUTE.folder && mode !== THREAD_ROUTE.checkout)
  ) {
    return undefined;
  }
  return { updatedAt, mode, threadId };
}

/**
 * Whether a pending request can be answered by an external caller via
 * `answer_question` (a native-harness lead question or an ordinary, non-secret,
 * non-person-only Chat turn question). Protected Chat questions (`secret: true`
 * or `questionnaire.personOnly: true`), Work and Code provider questions,
 * approvals, decisions, and child requests stay with the person in Octant.
 */
export function isPendingRequestAnswerableHere(request: {
  readonly mode: ThreadRoute;
  readonly kind: string;
  readonly secret?: boolean | undefined;
  readonly questionnaire?: { readonly personOnly?: boolean | undefined } | undefined;
}): boolean {
  if (request.secret === true || request.questionnaire?.personOnly === true) return false;
  return (
    request.kind === "lead-question" ||
    (request.mode === THREAD_ROUTE.text && request.kind === "question")
  );
}

function classifyThreadStatus(input: {
  readonly hasAnswerableQuestion: boolean;
  readonly hasPersonRequest: boolean;
  readonly running: boolean;
}): AgentThreadState["status"] {
  if (input.hasAnswerableQuestion) return "waiting-for-answer";
  if (input.hasPersonRequest) return "waiting-for-person";
  return input.running ? "running" : "idle";
}

function runtimeSummaryStatus(
  runtime:
    | {
        readonly executing: boolean;
        readonly awaitingInput?: boolean | undefined;
        readonly awaitingKind?: "approval" | "user-input" | undefined;
      }
    | undefined,
): AgentThreadSummaryStatus {
  if (runtime === undefined) return "unknown";
  // Navigation summaries carry only `awaitingKind: "approval" | "user-input"`.
  // In Work and Code, `"user-input"` includes provider questions and child asks
  // that stay with the person in Octant; in Chat, `"user-input"` does not
  // distinguish ordinary questions from protected (`secret: true` or
  // `personOnly`) questions that the host refuses to answer through ordinary
  // answers. Summary reads therefore stay conservative (`"waiting-for-person"`)
  // whenever a thread awaits input, while detailed `read_thread` / `list_waiting`
  // reads report `"waiting-for-answer"` once external answerability is proved.
  const awaitingInput = runtime.awaitingInput === true;
  return classifyThreadStatus({
    hasAnswerableQuestion: false,
    hasPersonRequest: awaitingInput,
    running: runtime.executing,
  });
}

/** Safety bound on host Chat navigation continuation pages per `list_threads` read. */
const MAX_CHAT_NAVIGATION_PAGES = 100;

function rawRuntimeRowsPresent(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  return Array.isArray((body as Readonly<Record<string, unknown>>)["runtime"]);
}

function rawChatThreadsWithKnownState(body: unknown): ReadonlySet<string> {
  const known = new Set<string>();
  if (typeof body !== "object" || body === null) return known;
  const threads = (body as Readonly<Record<string, unknown>>)["threads"];
  if (!Array.isArray(threads)) return known;
  for (const entry of threads) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Readonly<Record<string, unknown>>;
    if (
      typeof record["id"] === "string" &&
      (typeof record["executing"] === "boolean" || record["awaitingInput"] === true)
    ) {
      known.add(record["id"]);
    }
  }
  return known;
}

/**
 * Active threads, most recently updated first (with deterministic tie ordering
 * by mode then threadId): one Project's when `project` is given, otherwise
 * every folder and checkout Project's and the text threads. Uses existing
 * summary reads without loading individual transcripts. Fails closed if any
 * included mode's summary read fails so paging never skips rows silently.
 */
export async function listRecentAgentThreads(
  session: OpenedLocalControlSession,
  input: {
    readonly projects: ReadonlyArray<ProjectSummary>;
    readonly project?: ProjectSummary;
    readonly modes?: ReadonlySet<ThreadRoute>;
    readonly includeLocalDeepLinks?: boolean;
  },
): Promise<
  HostRefusal | { readonly kind: "read"; readonly threads: ReadonlyArray<AgentThreadRow> }
> {
  const names = new Map(input.projects.map((project) => [String(project.id), project.name]));
  const wanted = input.project === undefined ? undefined : String(input.project.id);
  const inScope = (projectId: string | undefined) =>
    wanted === undefined || (projectId !== undefined && projectId === wanted);
  const modeAllowed = (mode: ThreadRoute) =>
    (input.project === undefined || input.project.type === mode) &&
    (input.modes === undefined || input.modes.has(mode));
  const row = (
    mode: ThreadRoute,
    thread: {
      readonly id: unknown;
      readonly title: string;
      readonly projectId?: unknown;
      readonly updatedAt: string;
      readonly quietUpdate?: { readonly at: string; readonly activityAt: string } | undefined;
      readonly lastTurnAt?: string | undefined;
    },
    status: AgentThreadSummaryStatus,
  ): AgentThreadRow => {
    const threadId = String(thread.id);
    const projectName =
      thread.projectId === undefined ? undefined : names.get(String(thread.projectId));
    const openInOctant =
      input.includeLocalDeepLinks === true ? octantThreadDeepLink(mode, threadId) : undefined;
    return {
      threadId,
      mode,
      title: thread.title,
      ...(projectName === undefined ? {} : { projectName }),
      // When the thread last moved: a pin, a rename or a snooze is not that,
      // and a checkout or folder thread's last turn is, which its record does not follow.
      updatedAt: threadActivityTime(thread),
      status,
      ...(openInOctant === undefined ? {} : { openInOctant }),
    };
  };
  const rows: AgentThreadRow[] = [];
  if (modeAllowed(THREAD_ROUTE.checkout)) {
    const response = await session.send({ path: "/api/code/navigation", method: "GET" });
    if (response.status !== 200) {
      return hostRefusalFromResponse(response, "Code threads are unavailable on this host.");
    }
    const hasRuntime = rawRuntimeRowsPresent(response.body);
    const navigation = decodeHostAnswer(CheckoutThreadNavigation)(response.body);
    const lastTurns = lastTurnTimes<string>(navigation.activity);
    const runtimeByThread = new Map(
      navigation.runtime.map((entry) => [String(entry.threadId), entry]),
    );
    for (const thread of navigation.threads) {
      if (thread.lifecycle === "active" && inScope(String(thread.projectId))) {
        const status = hasRuntime
          ? runtimeSummaryStatus(runtimeByThread.get(String(thread.id)))
          : "unknown";
        rows.push(
          row(
            THREAD_ROUTE.checkout,
            { ...thread, lastTurnAt: lastTurns.get(String(thread.id)) },
            status,
          ),
        );
      }
    }
  }
  if (modeAllowed(THREAD_ROUTE.folder)) {
    const response = await session.send({ path: "/api/work/threads/bootstrap", method: "GET" });
    if (response.status !== 200) {
      return hostRefusalFromResponse(response, "Work threads are unavailable on this host.");
    }
    const hasRuntime = rawRuntimeRowsPresent(response.body);
    const bootstrap = decodeHostAnswer(FolderThreadBootstrap)(response.body);
    const lastTurns = lastTurnTimes<string>(bootstrap.runtime);
    const runtimeByThread = new Map(
      bootstrap.runtime.map((entry) => [String(entry.threadId), entry]),
    );
    for (const thread of bootstrap.threads) {
      if (thread.lifecycle === "active" && inScope(String(thread.projectId))) {
        const status = hasRuntime
          ? runtimeSummaryStatus(runtimeByThread.get(String(thread.id)))
          : "unknown";
        rows.push(
          row(
            THREAD_ROUTE.folder,
            { ...thread, lastTurnAt: lastTurns.get(String(thread.id)) },
            status,
          ),
        );
      }
    }
  }
  if (modeAllowed(THREAD_ROUTE.text)) {
    const seenCursors = new Set<string>();
    const seenChatIds = new Set<string>();
    let before: string | undefined;
    let pages = 0;
    for (;;) {
      pages += 1;
      const path =
        before === undefined
          ? "/api/chat/navigation?reads=pages"
          : `/api/chat/navigation?reads=pages&before=${encodeURIComponent(before)}`;
      const response = await session.send({ path, method: "GET" });
      if (response.status !== 200) {
        return hostRefusalFromResponse(response, "Chat threads are unavailable on this host.");
      }
      const knownStateIds = rawChatThreadsWithKnownState(response.body);
      const navigation = decodeHostAnswer(FolderlessThreadNavigation)(response.body);
      for (const thread of navigation.threads) {
        const threadId = String(thread.id);
        if (seenChatIds.has(threadId)) continue;
        seenChatIds.add(threadId);
        const projectId = thread.projectId === undefined ? undefined : String(thread.projectId);
        if (inScope(projectId)) {
          const status = knownStateIds.has(threadId) ? runtimeSummaryStatus(thread) : "unknown";
          rows.push(row(THREAD_ROUTE.text, thread, status));
        }
      }
      const nextCursor = navigation.nextCursor;
      if (nextCursor === undefined) {
        if (navigation.truncated === true) {
          return {
            kind: "refused",
            category: "unavailable",
            message: "Chat threads were truncated without a continuation cursor on this host.",
          };
        }
        break;
      }
      if (
        nextCursor.length === 0 ||
        seenCursors.has(nextCursor) ||
        pages >= MAX_CHAT_NAVIGATION_PAGES
      ) {
        return {
          kind: "refused",
          category: "unavailable",
          message: "Chat thread paging did not advance on this host.",
        };
      }
      seenCursors.add(nextCursor);
      before = nextCursor;
    }
  }
  return { kind: "read", threads: rows.toSorted(compareAgentThreadRows) };
}

/** A thread title from the first line of a prompt, the way a person would name it. */
export function titleFromPrompt(prompt: string): string {
  const line = prompt.trim().split("\n")[0]?.trim() ?? "";
  if (line.length === 0) return "Agent";
  return line.length <= 80 ? line : `${line.slice(0, 79).trimEnd()}…`;
}

async function harnessQuestions(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<ReadonlyArray<AgentOpenQuestion>> {
  const response = await session.send({
    path: `/api/native-harness/sessions/${encodeURIComponent(threadId)}`,
    method: "GET",
  });
  if (response.status !== 200) return [];
  const view = (response.body as { readonly view?: unknown } | undefined)?.view;
  if (view === null || view === undefined) return [];
  return decodeHostAnswer(NativeHarnessSessionView)(view)
    .questions.filter((question) => question.status === "pending")
    .map((question) => ({
      questionId: String(question.id),
      prompt: question.prompt,
      options: question.options,
    }));
}

/** One request on the host's Needs you list. */
export interface AgentWaitingRequest {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly mode: ThreadRoute;
  readonly kind: string;
  readonly text?: string;
  readonly waitingSince: string;
  /**
   * A harness question or a folderless turn's question, which `answer_question`
   * may answer once `read_thread` gives its id; everything else is the
   * person's to answer in Octant.
   */
  readonly answerableHere: boolean;
}

type WaitingRead =
  | HostRefusal
  | {
      readonly kind: "read";
      readonly requests: ReadonlyArray<AgentWaitingRequest>;
      readonly truncated: boolean;
    };

/**
 * One read of the Needs you list as this window may see it. The host lists a
 * folder or checkout Project's requests (and the agents waiting in them) only to a
 * window that has that Project open, so the caller opens it first.
 */
async function readWaitingRows(session: OpenedLocalControlSession): Promise<WaitingRead> {
  const response = await session.send({ path: "/api/pending-requests", method: "GET" });
  if (response.status !== 200) {
    return hostRefusalFromResponse(
      response,
      "What waits on the person is unavailable on this host.",
    );
  }
  const body = response.body as { readonly requests?: unknown; readonly truncated?: unknown };
  const rows = Array.isArray(body?.requests) ? body.requests : [];
  return {
    kind: "read",
    truncated: body?.truncated === true,
    requests: rows.flatMap((raw: unknown) => {
      let request: PendingRequest;
      try {
        request = decodeHostAnswer(PendingRequest)(raw);
      } catch {
        return [];
      }
      // The command lists thread requests; a workflow question has no thread.
      if (request.kind === "workflow-question") return [];
      return [
        {
          threadId: String(request.threadId),
          threadTitle: request.threadTitle,
          mode: request.mode,
          kind: request.kind,
          ...("text" in request && typeof request.text === "string" ? { text: request.text } : {}),
          waitingSince: String(request.requestedAt),
          answerableHere: isPendingRequestAnswerableHere(request),
        },
      ];
    }),
  };
}

/**
 * Everything waiting on the person across the host, oldest first. A fresh
 * window sees Chat and nothing scoped to a Project, so each active Work and
 * checkout Project is opened in turn and its rows merged. `complete` is false
 * when any read failed or the host held more than it returned.
 */
export async function listWaitingRequests(session: OpenedLocalControlSession): Promise<
  | HostRefusal
  | {
      readonly kind: "read";
      readonly requests: ReadonlyArray<AgentWaitingRequest>;
      readonly complete: boolean;
    }
> {
  const projects = await readActiveProjects(session);
  if (projects.kind === "refused") return projects;
  const first = await readWaitingRows(session);
  if (first.kind === "refused") return first;
  const found = new Map<string, AgentWaitingRequest>();
  let complete = true;
  const take = (read: WaitingRead) => {
    if (read.kind === "refused" || read.truncated) complete = false;
    if (read.kind === "refused") return;
    for (const request of read.requests) {
      found.set(
        JSON.stringify([request.threadId, request.kind, request.text, request.waitingSince]),
        request,
      );
    }
  };
  take(first);
  for (const project of projects.active) {
    if (project.type !== THREAD_ROUTE.folder && project.type !== THREAD_ROUTE.checkout) continue;
    const opened = await openAgentWindow(session, {
      mode: project.type,
      projectId: String(project.id),
      projectName: project.name,
    });
    if (opened.kind === "refused") {
      complete = false;
      continue;
    }
    take(await readWaitingRows(session));
  }
  return {
    kind: "read",
    complete,
    requests: [...found.values()].toSorted((a, b) => a.waitingSince.localeCompare(b.waitingSince)),
  };
}

/**
 * What waits on the person for this thread, read in the window that has the
 * thread's Project open. A harness question and a folderless turn's question are
 * left out: they are listed as open questions instead. A failed or cut-off
 * read is reported as incomplete, never as nothing waiting.
 */
async function personRequests(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<{ readonly requests: ReadonlyArray<AgentPersonRequest>; readonly complete: boolean }> {
  const listed = await readWaitingRows(session);
  if (listed.kind === "refused") {
    // The Needs you list answers local windows only. A caller that is not one
    // (an outside agent) still learns of the agent's own pending approvals
    // from the thread's harness session, and the list stays marked incomplete.
    return { requests: await harnessApprovals(session, threadId), complete: false };
  }
  return {
    complete: !listed.truncated,
    requests: listed.requests.flatMap((request) =>
      request.threadId !== threadId || request.answerableHere
        ? []
        : [{ kind: request.kind, ...(request.text === undefined ? {} : { text: request.text }) }],
    ),
  };
}

async function harnessApprovals(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<ReadonlyArray<AgentPersonRequest>> {
  const response = await session.send({
    path: `/api/native-harness/sessions/${encodeURIComponent(threadId)}`,
    method: "GET",
  });
  if (response.status !== 200) return [];
  const view = (response.body as { readonly view?: unknown } | undefined)?.view;
  if (view === null || view === undefined) return [];
  return (decodeHostAnswer(NativeHarnessSessionView)(view).approvals ?? [])
    .filter((approval) => approval.status === "pending")
    .map((approval) => ({ kind: "lead-approval", text: nativeHarnessApprovalLine(approval) }));
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}
