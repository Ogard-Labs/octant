import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  THREAD_COMMAND_PATH,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import {
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  MAX_CODE_EVIDENCE_BATCH_ITEMS,
  FolderlessThreadView,
  type ThreadRoute,
  type ThreadWithFolderGrant,
  FolderlessThreadCommandResult,
  CheckoutThreadNavigation,
  CheckoutThreadCommandResult,
  CheckoutConversationPage,
  type CheckoutConversationTurn,
  CheckoutConversationWindow,
  CodeEvidenceBatchResponse,
  CodeEvidenceReference,
  CodeOperationResult,
  CheckoutThreadView,
  ProjectBootstrap,
  type PermissionMode,
  type Questionnaire,
  FolderThreadBootstrap,
  FolderThreadView,
  FolderThreadCommandResult,
  FolderThreadTranscript,
  decodeHostAnswer,
} from "@octant/contracts";
import {
  fullAccessSandboxSupported,
  threadAccessOf,
  lastTurnTimes,
  threadActivityTime,
  validateQuestionnaireAnswer,
  folderAccessOfMode,
  standingAttemptOutcome,
} from "@octant/domain";
import {
  answerAgentTurnQuestion,
  changeAgentModel,
  hostRefusalFromResponse,
  interruptAgentTurn,
  isPreDispatchRefusal,
  agentModelsHere,
  listAgentModels,
  startableAgentModels,
  refusalMessage,
  sendAgentPrompt,
  type HostRefusal,
  type AgentModelChoice,
} from "./agentHost";
import type { LocalControlResponse, OpenedLocalControlSession } from "./localControl";
import { openAgentWindow } from "./agentWindow";
import { readHostCheckoutSettings, readHostFolderSettings } from "./hostSettings";
import { stepWorkQuestionnaire } from "./agentWorkRequests";

/**
 * One thread as the terminal shows it, whatever mode it lives in. Chat,
 * Work, and Code keep their own commands and transcripts on the host; this
 * is the small common shape the screen and line mode draw from.
 */
export type AgentTurnOutcome =
  | "queued"
  | "streaming"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export interface AgentThreadTurn {
  readonly id: string;
  /** Caller-supplied submission UUID for folderless turns, distinct from the server turn ID. */
  readonly submissionId?: string;
  readonly at: string;
  readonly prompt: string;
  readonly reply: string;
  readonly replyAt: string;
  readonly outcome: AgentTurnOutcome;
  readonly inputTokens?: number;
  readonly failure?: string;
}

/**
 * A question the thread's turn is parked on. Chat keeps it on the turn's
 * attempt rather than in the harness session, so the thread port carries it:
 * `id` is the request id the host knows it by.
 */
export interface AgentPendingQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly options: ReadonlyArray<string>;
  /** What choosing each option means, by index; present only when the provider gave any. */
  readonly descriptions?: ReadonlyArray<string | undefined>;
  /**
   * The provider's question set, when it asked one. The host takes only one
   * structured response for it, so a typed answer is turned into that
   * response before it is sent (`questionnaireAnswerText`).
   */
  readonly questionnaire?: Questionnaire;
  /**
   * The question asks for a secret; the host rejects ordinary answers and
   * requires the person to answer it directly in Octant.
   */
  readonly secret?: true;
}

export interface AgentThreadSnapshot {
  readonly id: string;
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly version: number;
  /** The checkout bound to a checkout thread, for host-authorized review. */
  readonly checkoutId?: string;
  /** Its kind: a managed worktree is not the Project root's folder. */
  readonly checkoutKind?: string;
  readonly projectId?: string;
  readonly access?: string;
  readonly modelOptionValues?: Readonly<Record<string, string>>;
  /** The thread's turns, oldest first: all of them, or its newest when `hasEarlier`. */
  readonly turns: ReadonlyArray<AgentThreadTurn>;
  /** The thread has turns older than the first in `turns`. */
  readonly hasEarlier?: boolean;
  readonly workItems: ReadonlyArray<{
    readonly title: string;
    readonly status: "pending" | "in-progress" | "blocked" | "completed" | "cancelled";
    readonly position: number;
  }>;
  /** Present only on a thread whose question is not in the harness session (Chat). */
  readonly pendingQuestion?: AgentPendingQuestion;
}

export interface AgentThreadPort {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  read(): Promise<AgentThreadSnapshot | undefined>;
  send(
    prompt: string,
    extras?: {
      readonly attachmentIds?: ReadonlyArray<string>;
      readonly threadMentionIds?: ReadonlyArray<string>;
      /** Scripted Work callers close their local window once the send answers. */
      readonly waitForDispatch?: true;
      /** Caller-supplied turn correlation UUID (`submissionId` / `turnId` / `operationId`). */
      readonly plannedTurnId?: string;
    },
  ): Promise<HostRefusal | { readonly kind: "sent"; readonly confirmedCorrelationId?: string }>;
  interrupt(): Promise<
    HostRefusal | { readonly kind: "interrupted" } | { readonly kind: "nothing-running" }
  >;
  /**
   * Answers a question `read` reported as pending. Absent where the harness
   * session holds the question (Work and Code); a refusal names why the host
   * would not take it, such as the question being answered elsewhere first.
   */
  answerQuestion?(
    question: AgentPendingQuestion,
    answer: string,
  ): Promise<HostRefusal | { readonly kind: "answered" }>;
}

export function isAgentSnapshotRunning(snapshot: AgentThreadSnapshot | undefined): boolean {
  const outcome = snapshot?.turns.at(-1)?.outcome;
  return outcome === "streaming" || outcome === "queued" || outcome === "waiting";
}

/** The question the newest turn is parked on, if its attempt is still waiting for the answer. */
export function pendingQuestionOf(view: FolderlessThreadView): AgentPendingQuestion | undefined {
  const attempt = view.turns.at(-1)?.attempts.at(-1);
  const question = attempt?.outcome === "waiting" ? attempt.pendingQuestion : undefined;
  if (question === undefined) return undefined;
  // A provider's single question arrives as a one-question questionnaire with
  // no plain options, so its choices are read from there to be shown.
  const only =
    question.questionnaire?.questions.length === 1
      ? question.questionnaire.questions[0]
      : undefined;
  const options =
    question.options.length === 0 && only !== undefined
      ? only.options.map((option) => ({ label: option.label, description: option.description }))
      : question.options;
  const hasMeanings = options.some((option) => option.description !== undefined);
  return {
    id: String(question.requestId),
    prompt: question.prompt,
    options: options.map((option) => option.label),
    ...(hasMeanings ? { descriptions: options.map((option) => option.description) } : {}),
    ...(question.questionnaire === undefined ? {} : { questionnaire: question.questionnaire }),
    ...(question.secret === true ? { secret: true as const } : {}),
  };
}

/**
 * The answer text the host takes for a question set: a complete response
 * passes as it is, and one typed line answers a one-question set (a number,
 * an option's label, or a written answer where the question allows one). A
 * set of several questions is answered one question at a time by the
 * terminal, or whole as one response, so a lone line is refused, not guessed.
 */
export function questionnaireAnswerText(
  questionnaire: Questionnaire,
  text: string,
): HostRefusal | { readonly kind: "answer"; readonly text: string } {
  if (validateQuestionnaireAnswer(questionnaire, text).status === "valid")
    return { kind: "answer", text };
  if (questionnaire.questions.length !== 1)
    return {
      kind: "refused",
      category: "invalid-argument",
      message: `This asks ${String(questionnaire.questions.length)} questions at once. Answer them together as one response ({"version":1,"answers":[…]}), or in Octant.`,
    };
  const first = stepWorkQuestionnaire(questionnaire, [], text, THREAD_ROUTE.text);
  // The optional comment comes after the last question; one line sends none.
  const step =
    first.kind === "asking" && first.note === undefined
      ? stepWorkQuestionnaire(questionnaire, first.answers, "", THREAD_ROUTE.text)
      : first;
  return step.kind === "complete"
    ? { kind: "answer", text: JSON.stringify(step.response) }
    : {
        kind: "refused",
        category: "invalid-argument",
        message: step.note ?? "That answer does not fit the question.",
      };
}

export function snapshotFromFolderless(view: FolderlessThreadView): AgentThreadSnapshot {
  const bodies = new Map(view.contents.map((content) => [String(content.contentId), content.body]));
  const pendingQuestion = pendingQuestionOf(view);
  return {
    id: String(view.thread.id),
    mode: THREAD_ROUTE.text,
    title: view.thread.title,
    ...(view.thread.projectId === undefined ? {} : { projectId: String(view.thread.projectId) }),
    providerInstanceId: String(view.thread.providerInstanceId),
    modelId: String(view.thread.modelId),
    version: view.thread.version,
    ...(view.thread.modelOptionValues === undefined
      ? {}
      : { modelOptionValues: view.thread.modelOptionValues }),
    turns: view.turns.map((turn) => {
      const attempt = turn.attempts.at(-1);
      return {
        id: String(turn.id),
        ...(turn.submissionId === undefined ? {} : { submissionId: String(turn.submissionId) }),
        at: turn.createdAt,
        prompt: bodies.get(String(turn.userMessageRef.contentId)) ?? "",
        reply:
          attempt === undefined
            ? ""
            : attempt.responseRefs.map((ref) => bodies.get(String(ref.contentId)) ?? "").join(""),
        replyAt: attempt?.createdAt ?? turn.createdAt,
        outcome: attempt === undefined ? "queued" : standingAttemptOutcome(attempt),
        ...(attempt?.usage?.inputTokens === undefined
          ? {}
          : { inputTokens: attempt.usage.inputTokens }),
      };
    }),
    workItems: view.workItems.map((item) => ({
      title: item.title,
      status: item.status,
      position: item.position,
    })),
    ...(pendingQuestion === undefined ? {} : { pendingQuestion }),
  };
}

export function agentThreadPort(
  session: OpenedLocalControlSession,
  mode: ThreadRoute,
  threadId: string,
): AgentThreadPort {
  if (mode === THREAD_ROUTE.folder) return folderThreadPort(session, threadId);
  if (mode === THREAD_ROUTE.checkout) return checkoutThreadPort(session, threadId);
  return folderlessThreadPort(session, threadId);
}

function turnSendFailure(response: LocalControlResponse): HostRefusal {
  if (isPreDispatchRefusal(response)) {
    return hostRefusalFromResponse(response, "The host refused the turn.");
  }
  // A lost response or server error can follow a successful submission.
  if (response.status === 0 || response.status >= 500) {
    const reason = refusalMessage(response, "The host did not confirm the send.");
    return {
      kind: "refused",
      category: "unconfirmed",
      message: `${reason} The turn may have started.`,
    };
  }
  return hostRefusalFromResponse(response, "The host refused the turn.");
}

function folderlessThreadPort(
  session: OpenedLocalControlSession,
  threadId: string,
): AgentThreadPort {
  let view: FolderlessThreadView | undefined;
  const load = async () => {
    const response = await session.send({
      path: `/api/chat/threads/${encodeURIComponent(threadId)}`,
      method: "GET",
    });
    view =
      response.status === 200 ? decodeHostAnswer(FolderlessThreadView)(response.body) : undefined;
    return view;
  };
  return {
    mode: THREAD_ROUTE.text,
    threadId,
    read: async () => {
      const loaded = await load();
      return loaded === undefined ? undefined : snapshotFromFolderless(loaded);
    },
    send: async (prompt, extras) => {
      const current = view ?? (await load());
      if (current === undefined)
        return {
          kind: "refused",
          category: "unavailable",
          message: "The thread could not be read.",
        };
      return sendAgentPrompt(session, current, prompt, extras ?? {});
    },
    interrupt: async () => {
      const current = view ?? (await load());
      if (current === undefined) return { kind: "nothing-running" };
      return interruptAgentTurn(session, current);
    },
    answerQuestion: async (question, answer) => {
      // The host checks the answer against the thread's current version and
      // the attempt that still holds this question, so read both fresh.
      const current = await load();
      const turn = current?.turns.at(-1);
      const attempt = turn?.attempts.at(-1);
      if (
        current === undefined ||
        turn === undefined ||
        attempt === undefined ||
        pendingQuestionOf(current)?.id !== question.id
      ) {
        return {
          kind: "refused",
          category: "not-found",
          message: "That question is no longer open.",
        };
      }
      const questionnaire = pendingQuestionOf(current)?.questionnaire;
      const delivered =
        questionnaire === undefined
          ? { kind: "answer" as const, text: answer }
          : questionnaireAnswerText(questionnaire, answer);
      if (delivered.kind === "refused") return delivered;
      return answerAgentTurnQuestion(session, current, {
        turnId: String(turn.id),
        attemptId: String(attempt.id),
        requestId: question.id,
        answer: delivered.text,
      });
    },
  };
}

// ── Work ─────────────────────────────────────────────────────────────────────

function folderThreadPort(session: OpenedLocalControlSession, threadId: string): AgentThreadPort {
  let thread: ThreadWithFolderGrant | undefined;
  const loadThread = async () => {
    // The list read leaves archived threads out; a host that predates the
    // per-thread read answers 404 and still lists them in bootstrap.
    const single = await session.send({
      path: `/api/work/threads/${encodeURIComponent(threadId)}`,
      method: "GET",
    });
    if (single.status === 200) {
      thread = decodeHostAnswer(FolderThreadView)(single.body).thread;
      return thread;
    }
    if (single.status !== 404) return undefined;
    const response = await session.send({ path: "/api/work/threads/bootstrap", method: "GET" });
    if (response.status !== 200) return undefined;
    thread = decodeHostAnswer(FolderThreadBootstrap)(response.body).threads.find(
      (entry) => String(entry.id) === threadId,
    );
    return thread;
  };
  const transcript = async () => {
    const response = await session.send({
      path: `/api/work/turns/transcript/${encodeURIComponent(threadId)}`,
      method: "GET",
    });
    return response.status === 200
      ? decodeHostAnswer(FolderThreadTranscript)(response.body)
      : undefined;
  };
  return {
    mode: THREAD_ROUTE.folder,
    threadId,
    read: async () => {
      const [current, turns] = await Promise.all([loadThread(), transcript()]);
      if (current === undefined || turns === undefined) return undefined;
      return {
        id: threadId,
        mode: THREAD_ROUTE.folder,
        title: current.title,
        projectId: String(current.projectId),
        providerInstanceId: String(current.providerInstanceId),
        modelId: String(current.modelId),
        version: current.version,
        access: current.access,
        ...(current.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: current.modelOptionValues }),
        turns: turns.turns.map((turn) => ({
          id: String(turn.turnId),
          at: turn.acceptedAt,
          prompt: turn.prompt,
          reply: turn.response ?? "",
          replyAt: turn.updatedAt,
          outcome:
            turn.status === "accepted"
              ? "queued"
              : turn.status === "running"
                ? "streaming"
                : turn.status === "cancelled"
                  ? "cancelled"
                  : turn.status === "completed"
                    ? "completed"
                    : "failed",
        })),
        workItems: [],
      };
    },
    send: async (prompt, extras) => {
      const current = thread ?? (await loadThread());
      if (current === undefined)
        return {
          kind: "refused",
          category: "unavailable",
          message: "The thread could not be read.",
        };
      const projects = await session.send({ path: "/api/projects/bootstrap", method: "GET" });
      const project =
        projects.status === 200
          ? decodeHostAnswer(ProjectBootstrap)(projects.body).active.find(
              (entry) => String(entry.id) === String(current.projectId),
            )
          : undefined;
      if (project === undefined || project.type !== THREAD_ROUTE.folder) {
        return { kind: "refused", category: "unavailable", message: "The Project is unavailable." };
      }
      const turnId = extras?.plannedTurnId ?? randomUUID();
      const response = await session.send({
        path: THREAD_COMMAND_PATH.startFolderTurn,
        method: "POST",
        ...(extras?.waitForDispatch && session.workspace !== "none"
          ? { headers: { "x-octant-wait-for-dispatch": "1" } }
          : {}),
        body: {
          kind: THREAD_COMMAND.folder.startTurn,
          requestId: extras?.plannedTurnId ?? randomUUID(),
          threadId,
          turnId,
          prompt,
          ...(extras?.attachmentIds?.length ? { attachmentIds: extras.attachmentIds } : {}),
          ...(extras?.threadMentionIds?.length
            ? { threadMentionIds: extras.threadMentionIds }
            : {}),
          authority: {
            hostId: "local",
            projectId: String(current.projectId),
            bindingRevisionId: String(project.bindingRevisionId),
            workingDirectory: String(current.workingDirectory ?? "."),
            confinementPosture: "project-root-confined",
            providerInstanceId: String(current.providerInstanceId),
            modelId: String(current.modelId),
          },
        },
      });
      if (response.status !== 200) return turnSendFailure(response);
      if (typeof response.body === "object" && response.body !== null) {
        const answer = response.body as Readonly<Record<string, unknown>>;
        if (answer["kind"] === "ambiguous") {
          return {
            kind: "refused",
            category: "unconfirmed",
            message: "The host did not confirm the send. The turn may have started.",
          };
        }
        const acceptedTurn =
          typeof answer["turn"] === "object" && answer["turn"] !== null
            ? (answer["turn"] as Readonly<Record<string, unknown>>)
            : undefined;
        if (answer["kind"] === "accepted" && acceptedTurn?.["turnId"] === turnId) {
          return { kind: "sent", confirmedCorrelationId: turnId };
        }
      }
      return { kind: "sent" };
    },
    interrupt: async () => {
      const turns = await transcript();
      const running = turns?.turns.find(
        (turn) => turn.status === "running" || turn.status === "accepted",
      );
      if (running === undefined) return { kind: "nothing-running" };
      const response = await session.send({
        path: THREAD_COMMAND_PATH.cancelFolderTurn,
        method: "POST",
        body: {
          kind: THREAD_COMMAND.folder.cancelTurn,
          requestId: String(running.requestId),
          threadId,
          turnId: String(running.turnId),
        },
      });
      if (response.status !== 200) {
        return hostRefusalFromResponse(response, "The turn could not be stopped.");
      }
      return { kind: "interrupted" };
    },
  };
}

// ── Code ─────────────────────────────────────────────────────────────────────

/** How many of a checkout thread's newest turns the terminal shows. */
export const CHECKOUT_THREAD_TURNS = 50;
/** The forward walk's page bound, for a host without the window read. */
const MAX_CODE_FORWARD_PAGES = 100;

interface CheckoutTurnsShown {
  /** The thread's newest turns, oldest first. */
  readonly turns: ReadonlyArray<CheckoutConversationTurn>;
  readonly hasEarlier: boolean;
}

function checkoutThreadPort(session: OpenedLocalControlSession, threadId: string): AgentThreadPort {
  const view = async () => {
    const response = await session.send({
      path: `/api/code/threads/${encodeURIComponent(threadId)}`,
      method: "GET",
    });
    return response.status === 200
      ? decodeHostAnswer(CheckoutThreadView)(response.body)
      : undefined;
  };
  const path = `/api/code/threads/${encodeURIComponent(threadId)}/conversation`;
  // A host without the window read answers 404 once and is then read forward.
  // The forward read lists turns oldest first, so only its tail is shown, and
  // the next read starts at the page that tail began on.
  const forward = { windowMissing: false, tailFrom: 0 };
  const forwardTail = async (): Promise<CheckoutTurnsShown | undefined> => {
    const pages: Array<{
      readonly from: number;
      readonly turns: ReadonlyArray<CheckoutConversationTurn>;
    }> = [];
    let cursor = forward.tailFrom;
    let reachedEnd = false;
    for (let count = 1; count <= MAX_CODE_FORWARD_PAGES; count += 1) {
      const response = await session.send({
        path: `${path}?afterCursor=${cursor}&limit=${MAX_CHECKOUT_CONVERSATION_PAGE_SIZE}`,
        method: "GET",
      });
      if (response.status !== 200) return undefined;
      const page = decodeHostAnswer(CheckoutConversationPage)(response.body);
      pages.push({ from: cursor, turns: page.turns });
      if (!page.hasMore) {
        reachedEnd = true;
        break;
      }
      if (page.nextCursor <= cursor) return undefined;
      cursor = page.nextCursor;
    }
    let first = pages.length;
    for (let counted = 0; first > 0 && counted < CHECKOUT_THREAD_TURNS;) {
      first -= 1;
      counted += pages[first]?.turns.length ?? 0;
    }
    forward.tailFrom = pages[first]?.from ?? forward.tailFrom;
    // A walk cut off by the page bound has not seen the newest turns, so it
    // shows nothing rather than an older run as the newest; the next read
    // continues from where this one got to.
    if (!reachedEnd) return undefined;
    const held = pages.slice(first).flatMap((page) => page.turns);
    return {
      turns: held.slice(-CHECKOUT_THREAD_TURNS),
      hasEarlier: forward.tailFrom > 0 || held.length > CHECKOUT_THREAD_TURNS,
    };
  };
  const conversation = async (): Promise<CheckoutTurnsShown | undefined> => {
    if (!forward.windowMissing) {
      const response = await session.send({
        path: `${path}/window?limit=${CHECKOUT_THREAD_TURNS}`,
        method: "GET",
      });
      if (response.status === 200) {
        const window = decodeHostAnswer(CheckoutConversationWindow)(response.body);
        return { turns: window.turns, hasEarlier: window.hasEarlier };
      }
      if (response.status !== 404) return undefined;
      forward.windowMissing = true;
    }
    return forwardTail();
  };
  const texts = new Map<string, string>();
  return {
    mode: THREAD_ROUTE.checkout,
    threadId,
    read: async () => {
      const [current, page] = await Promise.all([view(), conversation()]);
      // Without its turns the snapshot would show an empty or older thread as
      // current, and a branch would start from the wrong turn.
      if (current === undefined || page === undefined) return undefined;
      const turns = page.turns;
      const wanted = turns.flatMap((turn) => [
        { operationId: String(turn.operationId), contentId: String(turn.prompt.contentId) },
        ...turn.assistant.map((ref) => ({
          operationId: String(turn.operationId),
          contentId: String(ref.contentId),
        })),
      ]);
      // Evidence is content-addressed and never changes, so each piece is
      // fetched once; a streaming reply then costs one batch per new piece
      // rather than the whole thread on every read. The host refuses a batch
      // over its item limit outright, which left a long reply blank.
      const missing = wanted.filter((item) => !texts.has(`${item.operationId}:${item.contentId}`));
      for (let start = 0; start < missing.length; start += MAX_CODE_EVIDENCE_BATCH_ITEMS) {
        const batch = await session.send({
          path: "/api/code/evidence/batch",
          method: "POST",
          body: { threadId, items: missing.slice(start, start + MAX_CODE_EVIDENCE_BATCH_ITEMS) },
        });
        if (batch.status !== 200) break;
        for (const item of decodeHostAnswer(CodeEvidenceBatchResponse)(batch.body).items) {
          texts.set(`${String(item.operationId)}:${String(item.contentId)}`, item.text);
        }
      }
      return {
        id: threadId,
        mode: THREAD_ROUTE.checkout,
        title: current.thread.title,
        projectId: String(current.thread.projectId),
        checkoutId: String(current.checkout.id),
        checkoutKind: current.checkout.kind,
        providerInstanceId: String(current.thread.providerInstanceId),
        modelId: String(current.thread.modelId),
        version: current.thread.version,
        access: current.thread.executionPolicy,
        ...(current.thread.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: current.thread.modelOptionValues }),
        ...(page.hasEarlier ? { hasEarlier: true } : {}),
        turns: turns.map((turn) => ({
          id: String(turn.operationId),
          at: turn.startedAt,
          prompt: texts.get(`${String(turn.operationId)}:${String(turn.prompt.contentId)}`) ?? "",
          reply: turn.assistant
            .map((ref) => texts.get(`${String(turn.operationId)}:${String(ref.contentId)}`) ?? "")
            .join(""),
          replyAt: turn.updatedAt,
          outcome:
            turn.status === "waiting"
              ? "streaming"
              : turn.status === "incomplete"
                ? "streaming"
                : turn.status,
          ...(turn.usage?.inputTokens === undefined ? {} : { inputTokens: turn.usage.inputTokens }),
          ...(turn.failure === undefined ? {} : { failure: turn.failure.message }),
        })),
        workItems: [],
      };
    },
    send: async (prompt, extras) => {
      const current = await view();
      if (current === undefined)
        return {
          kind: "refused",
          category: "unavailable",
          message: "The thread could not be read.",
        };
      const staged = await session.send({
        path: "/api/code/evidence",
        method: "PUT",
        bytes: new TextEncoder().encode(prompt),
        headers: {
          "content-type": "text/plain; charset=utf-8",
          [THREAD_HEADERS.checkout.threadId]: threadId,
        },
      });
      if (staged.status !== 200) {
        return hostRefusalFromResponse(staged, "The prompt could not be staged.");
      }
      const operationId = extras?.plannedTurnId ?? randomUUID();
      const response = await session.send({
        path: THREAD_COMMAND_PATH.checkout,
        method: "POST",
        body: {
          kind: "start-provider-turn",
          operationId,
          threadId,
          checkoutId: String(current.checkout.id),
          sessionId: randomUUID(),
          prompt: decodeHostAnswer(CodeEvidenceReference)(staged.body),
          ...(extras?.attachmentIds?.length ? { attachmentIds: extras.attachmentIds } : {}),
          ...(extras?.threadMentionIds?.length
            ? { threadMentionIds: extras.threadMentionIds }
            : {}),
        },
      });
      if (response.status !== 200) return turnSendFailure(response);
      // A turn the host refused before it began — a paused run, a missing
      // checkout — still answers 200, with the refusal as the result. Taking
      // that for "sent" printed the thread's previous reply as if it were new.
      const refusal = checkoutTurnRefusal(response.body);
      if (refusal !== undefined) return { kind: "refused", message: refusal };
      if (typeof response.body === "object" && response.body !== null) {
        const answer = response.body as Readonly<Record<string, unknown>>;
        if (
          answer["operationId"] === operationId &&
          (answer["kind"] === "operation-accepted" ||
            (answer["kind"] === "provider-turn-state" && answer["admission"] === undefined))
        ) {
          return { kind: "sent", confirmedCorrelationId: operationId };
        }
      }
      return { kind: "sent" };
    },
    interrupt: async () => {
      const [current, page] = await Promise.all([view(), conversation()]);
      const running = page?.turns.find(
        (turn) => turn.status === "waiting" || turn.status === "incomplete",
      );
      if (current === undefined || running === undefined) return { kind: "nothing-running" };
      // Reusing the start ID replays its cached result instead of executing Stop.
      const operationId = randomUUID();
      const response = await session.send({
        path: THREAD_COMMAND_PATH.checkout,
        method: "POST",
        body: {
          kind: "cancel-provider-turn",
          operationId,
          threadId,
          checkoutId: String(current.checkout.id),
          turnOperationId: String(running.operationId),
        },
      });
      if (response.status !== 200) {
        return hostRefusalFromResponse(response, "The turn could not be stopped.");
      }
      const result = decodeHostAnswer(CodeOperationResult)(response.body);
      if (String(result.operationId) === operationId) {
        if (result.kind === "operation-failed") {
          return { kind: "refused", category: "failed", message: result.failure.message };
        }
        if (result.kind === "provider-turn-state") {
          if (result.state === "interrupted") return { kind: "interrupted" };
          if (result.failure !== undefined) {
            return { kind: "refused", category: "failed", message: result.failure.message };
          }
          // A cancel with no owned active turn returns failed without a reason.
          if (result.state === "failed") return { kind: "nothing-running" };
        }
      }
      return {
        kind: "refused",
        category: "unconfirmed",
        message: "The host did not confirm that the turn stopped.",
      };
    },
  };
}

// ── Creation ─────────────────────────────────────────────────────────────────

/**
 * A new thread in the asked-for mode, through the same commands the app's
 * composer sends. Work and Code need a Project; a checkout thread lands in the
 * current checkout, approval-gated unless the Project remembers Full access;
 * model selection uses a usable configured default or an explicit unique choice.
 */
export async function createAgentThread(
  session: OpenedLocalControlSession,
  input: {
    /** `auto` picks the Project whose folder holds the working directory, else Chat. */
    readonly mode: ThreadRoute | "auto";
    readonly title: string;
    /** Canonically resolved Project UUID; takes strict precedence over display name and folder lookup. */
    readonly projectId?: string | undefined;
    readonly projectName?: string | undefined;
    readonly cwd?: string | undefined;
    /** A unique `model` or `endpoint/model` selection. */
    readonly model?: string | undefined;
    /** Pre-resolved canonical provider/model choice (avoids re-resolving after idempotent claim). */
    readonly resolvedModel?:
      | Pick<AgentModelChoice, "instanceId" | "modelId" | "driverKind">
      | undefined;
    /** Pre-generated mandatory thread UUID (for durable idempotent retries across all modes). */
    readonly plannedThreadId?: string | undefined;
    readonly chooseModel?: (
      models: readonly AgentModelChoice[],
    ) => Promise<AgentModelChoice | undefined>;
    /**
     * The access a new folder or checkout thread starts at, as the composer's mode
     * picker names it. `full-access` is remembered for the checkout Project first,
     * the same command `octant project access <name> full-access` sends, so a
     * terminal thread starts without a per-thread confirmation on any host.
     */
    readonly access?: PermissionMode | undefined;
    /**
     * Where a checkout thread's Full access is recorded. `project` (the default)
     * remembers it for the Project, as above. `thread` gives it to this thread
     * alone and sends no Project command: an agent grant holds no Project
     * administration, so the host refuses it both the Project command and a
     * thread that asks for the Project's remembered level. `run` is the
     * person's per-run flag (`octant agent --full-access`): this thread alone
     * starts at Full access, the host journals that the flag came from the
     * person, and the Project is left as it was.
     */
    readonly fullAccessScope?: "project" | "thread" | "run" | undefined;
    /**
     * Opt-in sandbox at Full access: the thread records `fullAccessSandbox`,
     * so its launch stays confined and its network proxied while prompts stay
     * off. The host drops the flag when the resolved posture is not Full access.
     */
    readonly sandbox?: boolean | undefined;
  },
): Promise<
  | HostRefusal
  | {
      readonly kind: "created";
      readonly threadId: string;
      readonly mode: ThreadRoute;
      readonly projectId?: string;
      readonly projectName?: string;
      /** `--access full-access` saved Full access on the checkout Project, for every new thread there. */
      readonly projectRemembersFullAccess?: true;
    }
> {
  const projects = await session.send({ path: "/api/projects/bootstrap", method: "GET" });
  if (projects.status !== 200) {
    return hostRefusalFromResponse(projects, "Projects are unavailable on this host.");
  }
  const active = decodeHostAnswer(ProjectBootstrap)(projects.body).active;
  const wanted = input.projectName?.trim().toLowerCase();
  let project =
    input.projectId !== undefined
      ? active.find((entry) => String(entry.id) === input.projectId)
      : wanted === undefined
        ? undefined
        : active.find((entry) => entry.name.trim().toLowerCase() === wanted);
  if (input.projectId !== undefined && project === undefined) {
    return {
      kind: "refused",
      category: "not-found",
      message: "The Project for this thread is unavailable.",
    };
  }
  if (input.projectId === undefined && wanted !== undefined && project === undefined) {
    return {
      kind: "refused",
      category: "not-found",
      message: `No Project named "${input.projectName}" on this host.`,
    };
  }
  // The folder you are in decides, the way a coding CLI does: a registered
  // Checkout or folder Project that holds the working directory is where the
  // thread goes; anywhere else is a text thread.
  const folder = input.cwd ?? process.cwd();
  if (project === undefined && input.mode !== THREAD_ROUTE.text)
    project = projectHolding(active, folder);
  if (
    input.projectId !== undefined &&
    input.cwd !== undefined &&
    project !== undefined &&
    (project.type === THREAD_ROUTE.checkout || project.type === THREAD_ROUTE.folder)
  ) {
    let resolvedCwd: string | undefined;
    try {
      resolvedCwd = realpathSync(resolve(input.cwd));
    } catch {
      resolvedCwd = undefined;
    }
    if (resolvedCwd !== undefined && projectHolding([project], resolvedCwd) === undefined) {
      return {
        kind: "refused",
        category: "unavailable",
        message: "The Project's bound folder no longer matches the requested folder.",
      };
    }
  }
  const mode: ThreadRoute =
    input.mode !== "auto" ? input.mode : project === undefined ? THREAD_ROUTE.text : project.type;
  if (mode !== THREAD_ROUTE.text && (project === undefined || project.type !== mode)) {
    return {
      kind: "refused",
      category: project === undefined ? "not-found" : "invalid-argument",
      message:
        project === undefined
          ? `No matching Project for this folder. Run octant project add ${JSON.stringify(folder)} --type ${mode} or name one with --project <name>.`
          : `"${project.name}" cannot be used with --mode ${mode}. Use --mode auto to follow the Project.`,
    };
  }
  if (mode === THREAD_ROUTE.text) {
    if (input.access !== undefined) {
      return {
        kind: "refused",
        category: "invalid-argument",
        message: "--access requires a thread with folder access. Omit it for a text conversation.",
      };
    }
    const models =
      input.resolvedModel !== undefined || input.model === undefined
        ? []
        : await listAgentModels(session, THREAD_ROUTE.text);
    const model =
      input.resolvedModel ??
      (input.model === undefined ? undefined : pickAgentModel(models, input.model));
    if (input.model !== undefined && model === undefined) {
      return {
        kind: "refused",
        category: "not-found",
        message: `No unique provider/model matches "${input.model}". Models here: ${agentModelsHere(models)}.`,
      };
    }
    const response = await session.send({
      path: THREAD_COMMAND_PATH.text,
      method: "POST",
      body: {
        kind: THREAD_COMMAND.text.create,
        ...(input.plannedThreadId === undefined ? {} : { threadId: input.plannedThreadId }),
        title: input.title,
        ...(project === undefined ? {} : { projectId: String(project.id) }),
      },
    });
    if (response.status !== 200) {
      return hostRefusalFromResponse(response, "The host did not create a thread.");
    }
    const created = decodeHostAnswer(FolderlessThreadCommandResult)(response.body);
    if (created.kind !== "thread-created") {
      return { kind: "refused", category: "failed", message: "The host did not create a thread." };
    }
    // Creation uses the host defaults. Apply the explicit choice through the
    // same command as the composer before this thread can receive a prompt.
    if (
      model !== undefined &&
      (input.model !== undefined ||
        String(created.thread.providerInstanceId) !== model.instanceId ||
        String(created.thread.modelId) !== model.modelId)
    ) {
      const changed = await changeAgentModel(session, created, model);
      if (changed.kind === "refused") return changed;
    }
    // The harness session routes (questions, pause, follow-ups) answer only a
    // window that has the thread open, a text thread included.
    const threadOpened = await openAgentWindow(session, {
      mode: THREAD_ROUTE.text,
      ...(project === undefined ? {} : { project: { id: String(project.id), name: project.name } }),
      thread: { id: String(created.thread.id), title: input.title },
    });
    return threadOpened.kind === "refused"
      ? threadOpened
      : {
          kind: "created",
          threadId: String(created.thread.id),
          mode: THREAD_ROUTE.text,
          ...(project === undefined
            ? {}
            : { projectId: String(project.id), projectName: project.name }),
        };
  }
  if (project === undefined || project.type !== mode) {
    return {
      kind: "refused",
      category: "unavailable",
      message: "The Project for this thread is unavailable.",
    };
  }
  let model: Pick<AgentModelChoice, "instanceId" | "modelId" | "driverKind"> | undefined =
    input.resolvedModel;
  let models: ReadonlyArray<AgentModelChoice> = [];
  if (model === undefined) {
    models = await listAgentModels(
      session,
      mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : "coding",
    );
    model = input.model === undefined ? undefined : pickAgentModel(models, input.model);
    if (input.model === undefined && mode === THREAD_ROUTE.checkout) {
      const selected = (await readHostCheckoutSettings(session)).settings?.defaultModel;
      if (selected !== undefined)
        model = models.find(
          (entry) =>
            entry.instanceId === String(selected.providerInstanceId) &&
            entry.modelId === String(selected.modelId),
        );
    }
    if (input.model === undefined && mode === THREAD_ROUTE.folder) {
      const settings = (await readHostFolderSettings(session)).settings;
      if (settings?.defaultProviderInstanceId !== undefined)
        model = models.find(
          (entry) =>
            entry.instanceId === String(settings.defaultProviderInstanceId) &&
            entry.modelId === String(settings.defaultModelId),
        );
    }
    if (input.model === undefined && model === undefined)
      model =
        input.chooseModel === undefined
          ? undefined
          : await input.chooseModel(startableAgentModels(models));
  }
  if (model === undefined) {
    return {
      kind: "refused",
      category: input.model === undefined ? "unavailable" : "not-found",
      message:
        input.model === undefined
          ? "Choose a provider/model with --model <account/model>, or configure an enabled provider in Settings › Providers & Models."
          : `No unique provider/model matches "${input.model}". Models here: ${agentModelsHere(models)}.`,
    };
  }
  if (
    input.sandbox === true &&
    (model.driverKind === undefined || !fullAccessSandboxSupported(model.driverKind))
  )
    return {
      kind: "refused",
      category: "invalid-argument",
      message: "This provider cannot keep the sandbox at Full access.",
    };
  const projectOpened = await openAgentWindow(session, {
    mode,
    projectId: String(project.id),
    projectName: project.name,
  });
  if (projectOpened.kind === "refused") return projectOpened;
  if (mode === THREAD_ROUTE.folder) {
    // A folder thread takes every level a checkout thread does, Plan included.
    const folderThreadAccess =
      input.access === undefined ? undefined : folderAccessOfMode(input.access);
    const runFlag = input.fullAccessScope === "run" && folderThreadAccess === "full-access";
    const threadId = input.plannedThreadId ?? randomUUID();
    const response = await session.send({
      path: THREAD_COMMAND_PATH.folder,
      method: "POST",
      body: {
        kind: THREAD_COMMAND.folder.create,
        ...(folderThreadAccess === undefined || folderThreadAccess === "plan"
          ? {}
          : { access: folderThreadAccess }),
        threadId,
        projectId: String(project.id),
        title: input.title,
        providerInstanceId: model.instanceId,
        modelId: model.modelId,
        hostId: "local",
        bindingRevisionId: String(project.bindingRevisionId),
        ...(input.sandbox === true ? { fullAccessSandbox: true } : {}),
        ...(runFlag ? { fullAccessRunFlag: true } : {}),
      },
    });
    if (response.status !== 200) {
      return hostRefusalFromResponse(response, "The host did not create the thread.");
    }
    const created = decodeHostAnswer(FolderThreadCommandResult)(response.body);
    if (!("kind" in created) || created.kind !== "thread-created") {
      return {
        kind: "refused",
        category: "failed",
        message: "The host did not create the thread.",
      };
    }
    // Plan is entered by a change, which records the level it returns to.
    if (folderThreadAccess === "plan") {
      const changed = await session.send({
        path: THREAD_COMMAND_PATH.folder,
        method: "POST",
        body: {
          kind: THREAD_COMMAND.folder.changeAccess,
          threadId,
          expectedVersion: 1,
          access: folderThreadAccess,
          ...(input.sandbox === true ? { fullAccessSandbox: true } : {}),
        },
      });
      if (changed.status !== 200) {
        return hostRefusalFromResponse(changed, "The host did not change the thread’s access.");
      }
    }
    const threadOpened = await openAgentWindow(session, {
      mode,
      projectId: String(project.id),
      projectName: project.name,
      thread: { id: threadId, title: input.title },
    });
    return threadOpened.kind === "refused"
      ? threadOpened
      : {
          kind: "created",
          threadId,
          mode: THREAD_ROUTE.folder,
          projectId: String(project.id),
          projectName: project.name,
        };
  }
  const prepared = await session.send({
    path: THREAD_COMMAND_PATH.checkout,
    method: "POST",
    body: { kind: "prepare-code-project-checkout", projectId: String(project.id) },
  });
  if (prepared.status !== 200) {
    return hostRefusalFromResponse(prepared, "The checkout could not be prepared.");
  }
  const checkout = decodeHostAnswer(CheckoutThreadCommandResult)(prepared.body);
  if (checkout.kind !== "checkout-prepared") {
    return { kind: "refused", category: "failed", message: "The checkout could not be prepared." };
  }
  if (checkout.checkout.head.kind !== "branch") {
    return {
      kind: "refused",
      category: "invalid-argument",
      message: "Create or select a branch before starting a thread in the current checkout.",
    };
  }
  // The app's composer asks for project-default Full access only when the
  // person chose Remember for this Project, and the host grants that request
  // without a per-thread confirmation only while the Project still remembers
  // it. Asking the same way lets a terminal thread follow `octant project
  // access <name> full-access`; anywhere else it starts approval-gated, and
  // the host refuses a remembered request the Project no longer backs.
  let remembered =
    (input.fullAccessScope === undefined || input.fullAccessScope === "project") &&
    project.type === THREAD_ROUTE.checkout &&
    project.codeAccessPersistence === "project-default";
  let rememberedNow = false;
  const requested = input.access === undefined ? undefined : threadAccessOf(input.access);
  if (
    requested?.executionPolicy === "full-access" &&
    !remembered &&
    (input.fullAccessScope === undefined || input.fullAccessScope === "project")
  ) {
    // An explicit --access full-access remembers Full access for the Project
    // first, through the same command `octant project access` sends, so the
    // new thread starts journaled at Full access and works the same on a
    // host with no desktop window to confirm on.
    const granted = await session.send({
      path: "/api/projects/commands",
      method: "POST",
      body: {
        kind: "change-code-project-access",
        projectId: project.id,
        expectedVersion: project.version,
        codeAccessPersistence: "project-default",
      },
    });
    if (granted.status !== 200) {
      return hostRefusalFromResponse(
        granted,
        "The host refused to remember Full access for this Project.",
      );
    }
    remembered = true;
    rememberedNow = true;
  }
  const now = new Date().toISOString();
  const threadId = input.plannedThreadId ?? randomUUID();
  const response = await session.send({
    path: THREAD_COMMAND_PATH.checkout,
    method: "POST",
    body: {
      kind: THREAD_COMMAND.checkout.create,
      thread: {
        id: threadId,
        projectId: String(project.id),
        bindingRevisionId: String(checkout.bindingRevisionId),
        repositoryId: String(checkout.checkout.repositoryId),
        checkoutId: String(checkout.checkout.id),
        title: input.title,
        lifecycle: "active",
        providerInstanceId: model.instanceId,
        modelId: model.modelId,
        executionPolicy:
          requested?.executionPolicy ?? (remembered ? "full-access" : "approval-gated"),
        ...(input.sandbox === true ? { fullAccessSandbox: true } : {}),
        ...(input.fullAccessScope === "run" && requested?.executionPolicy === "full-access"
          ? { fullAccessRunFlag: true }
          : {}),
        ...(requested?.autoApprove === true ? { autoApprove: true } : {}),
        permissionPersistence:
          (requested?.executionPolicy ?? (remembered ? "full-access" : "approval-gated")) ===
            "full-access" && remembered
            ? "project-default"
            : "current-session",
        deliveryTarget: {
          branchIntent: String(checkout.checkout.head.name),
          remoteName: "origin",
          proposedBaseRepository: `local/${project.name}`,
          proposedBaseBranch: String(checkout.checkout.head.name),
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    },
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, "The host did not create the thread.");
  }
  const created = decodeHostAnswer(CheckoutThreadCommandResult)(response.body);
  if (created.kind !== "thread-created") {
    return { kind: "refused", category: "failed", message: "The host did not create the thread." };
  }
  const threadOpened = await openAgentWindow(session, {
    mode,
    projectId: String(project.id),
    projectName: project.name,
    thread: { id: threadId, title: input.title },
  });
  return threadOpened.kind === "refused"
    ? threadOpened
    : {
        kind: "created",
        threadId,
        mode: THREAD_ROUTE.checkout,
        projectId: String(project.id),
        projectName: project.name,
        ...(rememberedNow ? { projectRemembersFullAccess: true as const } : {}),
      };
}

/**
 * Finds an existing folder or checkout thread — the one named, or the latest — and
 * opens it in this terminal's window. A thread's Project decides what the
 * window may reach, so the folder you are in (or `--project`) is searched
 * first, then every other folder and checkout Project. A named thread found in none
 * of them is left to the Chat port.
 */
export async function attachAgentThread(
  session: OpenedLocalControlSession,
  input: {
    readonly threadId?: string | undefined;
    readonly mode: ThreadRoute | "auto";
    readonly projectName?: string | undefined;
    readonly cwd?: string | undefined;
  },
): Promise<
  | HostRefusal
  | { readonly kind: "not-found" }
  | {
      readonly kind: "attached";
      readonly threadId: string;
      readonly mode: FolderBoundRoute;
      readonly projectName: string;
    }
> {
  const projects = await session.send({ path: "/api/projects/bootstrap", method: "GET" });
  if (projects.status !== 200) {
    return hostRefusalFromResponse(projects, "Projects are unavailable on this host.");
  }
  const active = decodeHostAnswer(ProjectBootstrap)(projects.body).active.filter(
    (entry) =>
      (entry.type === THREAD_ROUTE.checkout || entry.type === THREAD_ROUTE.folder) &&
      (input.mode === "auto" || input.mode === entry.type),
  );
  const wanted = input.projectName?.trim().toLowerCase();
  const first =
    wanted === undefined
      ? projectHolding(active, input.cwd ?? process.cwd())
      : active.find((entry) => entry.name.trim().toLowerCase() === wanted);
  // Without a thread id, "latest" only means something for the Project here.
  const candidates =
    input.threadId === undefined
      ? first === undefined
        ? []
        : [first]
      : [...(first === undefined ? [] : [first]), ...active.filter((entry) => entry !== first)];
  for (const project of candidates) {
    if (project.type !== THREAD_ROUTE.checkout && project.type !== THREAD_ROUTE.folder) continue;
    const mode = project.type;
    const opened = await openAgentWindow(session, {
      mode,
      projectId: String(project.id),
      projectName: project.name,
    });
    if (opened.kind === "refused") return opened;
    const threads = await projectThreads(session, mode, String(project.id));
    const thread =
      input.threadId === undefined
        ? threads[0]
        : threads.find((entry) => entry.id === input.threadId);
    if (thread === undefined) continue;
    const threadOpened = await openAgentWindow(session, {
      mode,
      projectId: String(project.id),
      projectName: project.name,
      thread,
    });
    if (threadOpened.kind === "refused") return threadOpened;
    return { kind: "attached", threadId: thread.id, mode, projectName: project.name };
  }
  return { kind: "not-found" };
}

/**
 * Opens an existing text thread in this terminal's window, with its Project
 * when it has one, so the host answers the thread's harness session.
 */
export async function openFolderlessAgentThread(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<HostRefusal | { readonly kind: "opened" }> {
  const response = await session.send({
    path: `/api/chat/threads/${encodeURIComponent(threadId)}`,
    method: "GET",
  });
  if (response.status !== 200) {
    return hostRefusalFromResponse(response, `No thread ${threadId} on this host.`);
  }
  const { thread } = decodeHostAnswer(FolderlessThreadView)(response.body);
  let project: { readonly id: string; readonly name: string } | undefined;
  if (thread.projectId !== undefined) {
    const projects = await session.send({ path: "/api/projects/bootstrap", method: "GET" });
    const found =
      projects.status === 200
        ? decodeHostAnswer(ProjectBootstrap)(projects.body).active.find(
            (entry) => String(entry.id) === String(thread.projectId),
          )
        : undefined;
    if (found === undefined) {
      return {
        kind: "refused",
        category: "unavailable",
        message: "The Project for this thread is unavailable.",
      };
    }
    project = { id: String(found.id), name: found.name };
  }
  return await openAgentWindow(session, {
    mode: THREAD_ROUTE.text,
    ...(project === undefined ? {} : { project }),
    thread: { id: threadId, title: thread.title },
  });
}

/**
 * Opens the thread a bare id names, whatever its mode, so one read of its
 * harness session is allowed: a folder or checkout thread through its Project, any
 * other id as a text thread. Says which mode it turned out to live in.
 */
export async function openAgentThreadById(
  session: OpenedLocalControlSession,
  threadId: string,
): Promise<
  | HostRefusal
  | { readonly kind: "opened"; readonly mode: ThreadRoute; readonly projectName?: string }
> {
  const attached = await attachAgentThread(session, { threadId, mode: "auto" });
  if (attached.kind === "refused") return attached;
  if (attached.kind === "attached") {
    return { kind: "opened", mode: attached.mode, projectName: attached.projectName };
  }
  const opened = await openFolderlessAgentThread(session, threadId);
  return opened.kind === "refused" ? opened : { kind: "opened", mode: THREAD_ROUTE.text };
}

/** A Project's active threads in this mode, most recently updated first. */
async function projectThreads(
  session: OpenedLocalControlSession,
  mode: FolderBoundRoute,
  projectId: string,
): Promise<ReadonlyArray<{ readonly id: string; readonly title: string }>> {
  // Code's navigation lists the same threads without reading their checkouts.
  const response = await session.send({
    path: mode === THREAD_ROUTE.checkout ? "/api/code/navigation" : "/api/work/threads/bootstrap",
    method: "GET",
  });
  if (response.status !== 200) return [];
  const view =
    mode === THREAD_ROUTE.checkout
      ? decodeHostAnswer(CheckoutThreadNavigation)(response.body)
      : decodeHostAnswer(FolderThreadBootstrap)(response.body);
  // A turn is journaled beside its thread, so its last turn is listed apart:
  // in a Code read's activity, and on a Work read's runtime rows.
  const lastTurns = lastTurnTimes<string>(
    mode === THREAD_ROUTE.checkout ? (view.activity ?? []) : view.runtime,
  );
  const movedAt = (thread: (typeof view.threads)[number]) =>
    threadActivityTime<string>({
      updatedAt: thread.updatedAt,
      quietUpdate: thread.quietUpdate,
      lastTurnAt: lastTurns.get(String(thread.id)),
    });
  return view.threads
    .filter((thread) => String(thread.projectId) === projectId && thread.lifecycle === "active")
    .toSorted((a, b) => movedAt(b).localeCompare(movedAt(a)))
    .map((thread) => ({ id: String(thread.id), title: thread.title }));
}

/**
 * The model a `--model` value names: a model id, or `endpoint/model` when the
 * same id is offered by more than one endpoint. Matching ignores case so a
 * typed name finds the listed one. A model that can start now comes before one
 * of the same name on an endpoint Octant Harness keeps back.
 */
export function pickAgentModel<
  T extends { readonly endpoint: string; readonly modelId: string; readonly threadsOff?: true },
>(models: ReadonlyArray<T>, wanted: string): T | undefined {
  return modelNamed(startableAgentModels(models), wanted) ?? modelNamed(models, wanted);
}

function modelNamed<T extends { readonly endpoint: string; readonly modelId: string }>(
  models: ReadonlyArray<T>,
  wanted: string,
): T | undefined {
  const value = wanted.trim().toLowerCase();
  const qualified = models.filter(
    (entry) => `${entry.endpoint}/${entry.modelId}`.toLowerCase() === value,
  );
  if (qualified.length > 0) return qualified.length === 1 ? qualified[0] : undefined;
  const byId = models.filter((entry) => entry.modelId.toLowerCase() === value);
  return byId.length === 1 ? byId[0] : undefined;
}

/** The folder or checkout Project whose bound folder holds the directory, deepest match first. */
export function projectHolding<
  T extends {
    readonly type: ThreadRoute;
    readonly binding?: { readonly canonicalRoot: string };
  },
>(active: ReadonlyArray<T>, directory: string): T | undefined {
  let here: string;
  try {
    here = realpathSync(resolve(directory));
  } catch {
    return undefined;
  }
  const holding = active
    .flatMap((entry) => {
      if (
        (entry.type !== THREAD_ROUTE.checkout && entry.type !== THREAD_ROUTE.folder) ||
        entry.binding === undefined
      )
        return [];
      let root: string;
      try {
        root = realpathSync(entry.binding.canonicalRoot);
      } catch {
        root = entry.binding.canonicalRoot;
      }
      return here === root || here.startsWith(`${root}${sep}`) ? [{ entry, root }] : [];
    })
    .sort((a, b) => b.root.length - a.root.length);
  return holding[0]?.entry;
}

/** The reason a checkout turn was refused before it started, or undefined when it started. */
function checkoutTurnRefusal(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const result = body as {
    readonly kind?: unknown;
    readonly state?: unknown;
    readonly failure?: { readonly message?: unknown };
  };
  const refused =
    result.kind === "operation-failed" ||
    (result.kind === "provider-turn-state" && result.state === "failed");
  if (!refused) return undefined;
  const message = result.failure?.message;
  return typeof message === "string" && message.length > 0 ? message : "The host refused the turn.";
}
