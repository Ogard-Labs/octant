import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  principalActsAsHostPerson,
  principalIsHubIntroduced,
  type ClientPrincipal,
} from "../clientPrincipal";
import { hubActRefusal, type HubActScopePort } from "../hub/hubActScope";
import {
  type EventActor,
  type HarnessQuestionFile,
  type NativeHarnessQuestion,
  HARNESS_QUESTION_FILES_MEDIA_TYPE,
  decodeAnswerNativeHarnessQuestion,
  MAX_SECRET_ANSWER_LENGTH,
  decodeDecideNativeHarnessApproval,
  decodeSteerNativeHarnessSession,
  type NativeHarnessApprovalDecisionResult,
  type NativeHarnessChildRequestsView,
  type NativeHarnessSessionView,
  type NativeHarnessSteeringNote,
  type SteerNativeHarnessSession,
  decodeNativeHarnessSessionCommand,
  type NativeHarnessQuestionAnswerResult,
  type NativeHarnessSessionCommandResult,
} from "@octant/contracts";
import { APPROVAL_POSTURE_CHANGED_MESSAGE } from "@octant/domain/guardrail-policy";
import { eventActorForPrincipal } from "../principalEventActor";
import { authenticateRoutePrincipal, boundPrincipalIsAgent } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import {
  settleFollowUpSuggestion,
  type FollowUpSuggestionActionDependencies,
} from "../followUps/followUpSuggestionRoutes";
import type { NativeHarnessApprovalAnswer } from "./nativeHarnessApprovals";
import type { ToolEgressPerson } from "./nativeHarnessEgressRules";
import type { NativeHarnessSessionStore } from "./nativeHarnessSessionStore";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const PREFIX = "/api/native-harness/sessions/";

export interface NativeHarnessSessionRouteDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly mayAnswerChildFromDevice?: (input: {
    readonly runId: string;
    readonly parentThreadId: string;
    readonly deviceId: string;
  }) => boolean;
  readonly store: Pick<NativeHarnessSessionStore, "read" | "pause" | "resume" | "turnInFlight">;
  /** The thread's follow-up suggestions, which the session view shows but does not own. */
  readonly followUps: FollowUpSuggestionActionDependencies;
  /** Whether the authenticated window or Full device may read and steer the thread. */
  readonly authorizeThread: (input: {
    readonly threadId: string;
    readonly windowId: string;
    readonly principal: ClientPrincipal;
  }) => boolean | Promise<boolean>;
  readonly interruptTurn?: (input: {
    readonly threadId: string;
    readonly windowId: string;
  }) => void;
  /**
   * What stands in the way of lifting a recovery, in words a person can act
   * on: the thread's folder or model is gone or unusable. Empty when it may
   * resume. Asked only for `recovery-required`; a plain pause re-admits the
   * same thread it paused.
   */
  readonly recoveryBlockers?: (input: {
    readonly threadId: string;
  }) => Promise<ReadonlyArray<string>>;
  /**
   * Settles the mode's orphaned turns before a continuation is queued, while
   * recovery still prevents dispatch. A hold-only resume settles them afterward.
   */
  readonly settleInterruptedTurns?: (input: {
    readonly threadId: string;
    readonly mode: NativeHarnessSessionView["session"]["mode"];
  }) => void;
  readonly continueRecovery?: (input: {
    readonly threadId: string;
    readonly windowId: string;
    readonly mode: NativeHarnessSessionView["session"]["mode"];
  }) => Promise<
    { readonly kind: "queued" } | { readonly kind: "refused"; readonly message: string }
  >;
  /** Stops what would start new work on its own while the session is paused. */
  readonly onPaused?: (input: { readonly threadId: string }) => void;
  readonly decideApproval?: (input: {
    readonly threadId: string;
    readonly approvalId: string;
    readonly decision: "approve" | "approve-always" | "deny";
    /** Who decided, from the authenticated request, and the hosts they ticked. */
    readonly answer: NativeHarnessApprovalAnswer;
  }) =>
    | "decided"
    | "approval-not-found"
    | "already-settled"
    | "withdrawn"
    | "host-not-offered"
    | "lost-in-restart"
    | "posture-changed"
    | "session-answer-only";
  readonly steer?: (input: {
    readonly threadId: string;
    readonly command: SteerNativeHarnessSession;
    /** Who sent, took or cleared the note, as the route resolved it. */
    readonly actor: EventActor;
  }) =>
    | "queued"
    | "cleared"
    | "full"
    | "no-session"
    | { readonly taken: ReadonlyArray<NativeHarnessSteeringNote> };
  /** Settles a pending question from any surface; the outcome says why it could not. */
  readonly answerQuestion?: (input: {
    readonly threadId: string;
    readonly questionId: string;
    readonly answer: string;
    readonly attachments?: readonly HarnessQuestionFile[];
    /** A secret question's answer, held in memory only; see `NativeHarnessQuestion.secret`. */
    readonly secret?: true;
    /** Who answered, from the authenticated request. */
    readonly actor: EventActor;
  }) => "answered" | "question-not-found" | "already-settled" | "invalid-answer";
  readonly now?: () => number;
  /** The member's Act item for its hub, which bounds where a device only the hub introduced may answer. */
  readonly hubActScope?: () => HubActScopePort | undefined;
  /** The Project a checkout or folder thread belongs to; undefined for a thread this host does not hold. */
  readonly threadProjectId?: (threadId: string) => string | undefined;
  /**
   * Marks the thread's running turn as answered from outside its window, when
   * a paired device answers, decides or steers it, before the turn takes it.
   */
  readonly answeredElsewhere?: (threadId: string) => void;
  /** The person's steering note was queued for the thread's running turn. */
  readonly onPersonWrote?: (threadId: string) => void;
}

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function failure(message: string, status: number, origin: string | null): Response {
  return json({ error: message }, status, origin);
}

/**
 * The harness session as every surface reads it, plus what a person may do to
 * it: pause or resume the run, answer, approve, steer, and take a suggested
 * follow-up. Follow-ups are the thread's on every provider; this route keeps
 * offering them at their old address for surfaces that read the session.
 */

export function createNativeHarnessSessionRouteHandler(
  dependencies: NativeHarnessSessionRouteDependencies,
) {
  const now = dependencies.now ?? Date.now;
  const commanding = new Set<string>();
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return failure("Native harness session requests must use loopback.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let windowId: string;
    let principal: ClientPrincipal;
    let person: ToolEgressPerson;
    let actor: EventActor;
    let hubIntroduced: boolean;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
      windowId = String(context.scopeId);
      principal = context.principal;
      // A device the host's own person paired answers a thread's requests as a
      // local window does. Any other device session answers only the child
      // requests its own turns raised, once each.
      // The device is named either way, so what it decides is journaled as its own.
      person =
        principal.kind !== "remote-device"
          ? { kind: "local-window" }
          : {
              kind: principalActsAsHostPerson(principal) ? "person-paired-device" : "remote-device",
              deviceId: String(principal.deviceId),
            };
      actor = eventActorForPrincipal(principal);
      hubIntroduced = principalIsHubIntroduced(principal);
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("Native harness session request is unauthorized.", 401, origin);
      }
      return failure("Native harness session request is invalid.", 400, origin);
    }
    const [threadId = "", action = ""] = url.pathname.slice(PREFIX.length).split("/");
    if (threadId.length === 0) return failure("Thread id is required.", 400, origin);
    if (
      person.kind !== "remote-device" &&
      !(await dependencies.authorizeThread({ threadId, windowId, principal }))
    ) {
      return failure("Native harness session request is unauthorized.", 403, origin);
    }
    const rawView = dependencies.store.read(threadId);
    const eligibleChild = (item: {
      readonly source?: { readonly runId: unknown } | undefined;
    }): boolean =>
      person.kind !== "remote-device" ||
      (item.source !== undefined &&
        dependencies.mayAnswerChildFromDevice?.({
          runId: String(item.source.runId),
          parentThreadId: threadId,
          deviceId: person.deviceId,
        }) === true);
    const approvals =
      person.kind === "remote-device" ? (rawView?.approvals ?? []).filter(eligibleChild) : [];
    const questions =
      person.kind === "remote-device" ? (rawView?.questions ?? []).filter(eligibleChild) : [];
    const acceptsFiles = request.headers.get("accept") === HARNESS_QUESTION_FILES_MEDIA_TYPE;
    const visibleQuestion = (question: NativeHarnessQuestion): NativeHarnessQuestion => {
      if (acceptsFiles) return question;
      // An older client refuses unknown fields inside a question, even when reading a session.
      const {
        attachmentKinds: _kinds,
        imageMediaTypes: _types,
        answerAttachments: _receipts,
        ...plain
      } = question;
      return plain;
    };
    const visibleSession = (session: NativeHarnessSessionView | undefined) =>
      session === undefined || acceptsFiles || !session.questions?.length
        ? (session ?? null)
        : { ...session, questions: session.questions.map(visibleQuestion) };
    // A device only the hub introduced answers a checkout or folder thread's request
    // only in a Project the member's Act item names, read at this answer; a
    // thread the host does not hold names no Project. Chat is not held to the
    // Act item.
    const hubActAnswerRefusal = (): string | undefined =>
      hubIntroduced && rawView !== undefined && rawView.session.mode !== THREAD_ROUTE.text
        ? hubActRefusal(
            dependencies.hubActScope?.(),
            dependencies.threadProjectId?.(threadId),
            "answer",
          )
        : undefined;
    if (
      person.kind === "remote-device" &&
      action !== "" &&
      action !== "approvals" &&
      action !== "questions"
    )
      return failure("A paired device may answer only its own agents' requests here.", 403, origin);

    if (request.method === "GET" && action === "") {
      if (person.kind === "remote-device") {
        const pending =
          approvals.some((item) => item.status === "pending") ||
          questions.some((item) => item.status === "pending");
        const childView: NativeHarnessChildRequestsView | null =
          !pending || rawView === undefined
            ? null
            : {
                kind: "child-requests",
                approvals,
                questions,
                ...hostOnlyAnswers(rawView, approvals),
              };
        return json({ view: childView }, 200, origin);
      }
      return json({ view: visibleSession(rawView) }, 200, origin);
    }
    if (request.method !== "POST") return failure("Method not allowed.", 405, origin);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return failure("Native harness session body must be valid JSON.", 400, origin);
    }

    if (action === "commands") {
      if (commanding.has(threadId)) return json(refusedCommand("stale-version"), 409, origin);
      commanding.add(threadId);
      try {
        const view = dependencies.store.read(threadId);
        let command;
        try {
          command = decodeNativeHarnessSessionCommand(body);
        } catch {
          return failure("Native harness session command is invalid.", 400, origin);
        }
        if (view === undefined || String(view.session.id) !== String(command.sessionId)) {
          return json(refusedCommand("session-not-found"), 404, origin);
        }
        if (command.expectedVersion !== view.session.version) {
          return json(refusedCommand("stale-version"), 409, origin);
        }
        if (command.kind === "pause-native-harness-session") {
          if (view.session.status !== "running" && view.session.status !== "idle") {
            return json(refusedCommand("not-running"), 409, origin);
          }
          // A pause drains: the turn running now and the helpers it started
          // finish, and nothing new is admitted until a person resumes.
          dependencies.store.pause(
            threadId,
            "paused-by-user",
            dependencies.store.turnInFlight(threadId)
              ? "Paused by the user. The current turn will finish; nothing new starts."
              : "Paused by the user.",
            actor,
          );
          dependencies.onPaused?.({ threadId });
        } else if (command.kind === "resume-native-harness-session") {
          const liftsRecovery = view.session.status === "recovery-required";
          if (command.continueInterrupted === true && !liftsRecovery) {
            return json(refusedCommand("not-paused"), 409, origin);
          }
          if (liftsRecovery) {
            const blockers = (await dependencies.recoveryBlockers?.({ threadId })) ?? [];
            if (blockers.length > 0) {
              return json(
                refusedCommand(
                  "not-ready",
                  `Not ready to resume: ${blockers.join(" ")}`.slice(0, 512),
                ),
                409,
                origin,
              );
            }
          }
          if (command.continueInterrupted === true) {
            dependencies.settleInterruptedTurns?.({ threadId, mode: view.session.mode });
            const continuation = await dependencies.continueRecovery?.({
              threadId,
              windowId,
              mode: view.session.mode,
            });
            if (continuation?.kind !== "queued") {
              return json(
                refusedCommand(
                  "not-ready",
                  continuation?.message ?? "Restart continuation is unavailable on this host.",
                ),
                409,
                origin,
              );
            }
          }
          if (!dependencies.store.resume(threadId, actor)) {
            return json(refusedCommand("not-paused"), 409, origin);
          }
          if (liftsRecovery && command.continueInterrupted !== true) {
            dependencies.settleInterruptedTurns?.({ threadId, mode: view.session.mode });
          }
        } else {
          dependencies.interruptTurn?.({ threadId, windowId });
        }
        const updated = dependencies.store.read(threadId);
        const result: NativeHarnessSessionCommandResult = {
          kind: "native-harness-session",
          session: (updated ?? view).session,
        };
        return json(result, 200, origin);
      } finally {
        commanding.delete(threadId);
      }
    }

    if (action === "approvals") {
      let decision;
      try {
        decision = decodeDecideNativeHarnessApproval(body);
      } catch {
        return failure("Native harness approval decision is invalid.", 400, origin);
      }
      if (
        person.kind === "remote-device" &&
        (decision.decision === "approve-always" ||
          !approvals.some(
            (item) => String(item.id) === String(decision.approvalId) && item.status === "pending",
          ))
      )
        return failure(
          "This agent's request does not belong to this device's turn, or is no longer pending.",
          403,
          origin,
        );
      const approvalActRefusal = hubActAnswerRefusal();
      if (approvalActRefusal !== undefined) return failure(approvalActRefusal, 403, origin);
      if (person.kind !== "local-window") dependencies.answeredElsewhere?.(threadId);
      const outcome = dependencies.decideApproval?.({
        threadId,
        approvalId: String(decision.approvalId),
        decision: decision.decision,
        // The principal comes from the request, never the body.
        answer: {
          principal: person,
          actor,
          ...(decision.commandHosts === undefined ? {} : { commandHosts: decision.commandHosts }),
        },
      });
      const settled = dependencies.store
        .read(threadId)
        ?.approvals?.find((approval) => String(approval.id) === String(decision.approvalId));
      const result: NativeHarnessApprovalDecisionResult =
        outcome === "decided" && settled !== undefined
          ? { kind: "approval-decided", approval: settled }
          : {
              kind: "approval-refused",
              approvalId: decision.approvalId,
              reason:
                outcome === "already-settled" ||
                outcome === "withdrawn" ||
                outcome === "host-not-offered" ||
                outcome === "lost-in-restart" ||
                outcome === "posture-changed"
                  ? outcome
                  : outcome === "session-answer-only"
                    ? "not-authorized"
                    : "approval-not-found",
              message:
                outcome === "already-settled"
                  ? "That approval was already decided."
                  : outcome === "withdrawn"
                    ? "That approval was withdrawn before anyone answered it, so nothing was decided."
                    : outcome === "host-not-offered"
                      ? "This command can reach only hosts its approval lists. Nothing was decided."
                      : outcome === "lost-in-restart"
                        ? "Octant restarted while this was waiting, so the call did not run. Resume the session; the agent asks again if it still needs it."
                        : outcome === "posture-changed"
                          ? APPROVAL_POSTURE_CHANGED_MESSAGE
                          : outcome === "session-answer-only"
                            ? decision.decision === "approve"
                              ? "This agent can only be allowed for its whole session. Choose Allow for this session on a card that offers it, or deny it."
                              : "This agent can only be allowed for its whole session, and answers here now cover one action. Deny it, or have Strict off and How long approvals last at Up to the whole session."
                            : "No pending approval has that id on this thread.",
            };
      return json(result, result.kind === "approval-decided" ? 200 : 409, origin);
    }

    if (action === "steering") {
      let command;
      try {
        command = decodeSteerNativeHarnessSession(body);
      } catch {
        return failure("Native harness steering note is invalid.", 400, origin);
      }
      if (person.kind !== "local-window") dependencies.answeredElsewhere?.(threadId);
      const outcome = dependencies.steer?.({ threadId, command, actor }) ?? "no-session";
      if (typeof outcome === "object") {
        return json(
          { view: visibleSession(dependencies.store.read(threadId)), taken: outcome.taken },
          200,
          origin,
        );
      }
      if (outcome === "full") return failure("The steering queue is full.", 409, origin);
      if (outcome === "no-session") {
        return failure(
          "This thread has no harness run to steer yet. Send a message to start one.",
          409,
          origin,
        );
      }
      // The run takes the note once its tool call returns, so a wait ends for it.
      if (outcome === "queued" && !boundPrincipalIsAgent(request))
        dependencies.onPersonWrote?.(threadId);
      return json({ view: visibleSession(dependencies.store.read(threadId)) }, 200, origin);
    }

    if (action === "questions") {
      let answer;
      try {
        answer = decodeAnswerNativeHarnessQuestion(body);
      } catch {
        return failure("Native harness question answer is invalid.", 400, origin);
      }
      if ((answer.answer === undefined) === (answer.secretAnswer === undefined))
        return failure(
          "Answer a question with either its answer or its secret answer.",
          400,
          origin,
        );
      if (answer.attachments !== undefined && answer.secretAnswer !== undefined)
        return failure("Secret answers cannot include attachments.", 400, origin);
      // A secret is the person's own to give: a window on this host or a
      // device they paired answers one, never another device or an agent.
      if (answer.secretAnswer !== undefined && person.kind === "remote-device")
        return failure(
          "Only you, from a window or a device you paired, can answer a secret question.",
          403,
          origin,
        );
      if (
        answer.secretAnswer !== undefined &&
        (answer.secretAnswer.trim().length === 0 ||
          answer.secretAnswer.length > MAX_SECRET_ANSWER_LENGTH)
      )
        return failure(
          `A secret answer is between 1 and ${String(MAX_SECRET_ANSWER_LENGTH)} characters.`,
          400,
          origin,
        );
      if (
        person.kind === "remote-device" &&
        !questions.some(
          (item) => String(item.id) === String(answer.questionId) && item.status === "pending",
        )
      )
        return failure(
          "This agent's request does not belong to this device's turn, or is no longer pending.",
          403,
          origin,
        );
      const questionActRefusal = hubActAnswerRefusal();
      if (questionActRefusal !== undefined) return failure(questionActRefusal, 403, origin);
      if (person.kind !== "local-window") dependencies.answeredElsewhere?.(threadId);
      const outcome = dependencies.answerQuestion?.({
        threadId,
        questionId: String(answer.questionId),
        answer: answer.secretAnswer ?? answer.answer ?? "",
        ...(answer.attachments === undefined ? {} : { attachments: answer.attachments }),
        ...(answer.secretAnswer === undefined ? {} : { secret: true }),
        actor,
      });
      const settled = dependencies.store
        .read(threadId)
        ?.questions.find((question) => String(question.id) === String(answer.questionId));
      const secretMismatch =
        settled?.status === "pending" &&
        (settled.secret === true) !== (answer.secretAnswer !== undefined);
      const result: NativeHarnessQuestionAnswerResult =
        outcome === "answered" && settled !== undefined
          ? {
              kind: "question-answered",
              question: answer.attachments ? settled : visibleQuestion(settled),
            }
          : {
              kind: "question-refused",
              questionId: answer.questionId,
              reason:
                outcome === "invalid-answer"
                  ? "invalid-answer"
                  : outcome === "already-settled"
                    ? "already-settled"
                    : "question-not-found",
              message:
                outcome === "invalid-answer" && secretMismatch
                  ? settled.secret === true
                    ? "That question asks for a secret. Answer it in its thread."
                    : "That question does not ask for a secret."
                  : outcome === "invalid-answer"
                    ? answer.attachments !== undefined
                      ? "Check the written answers and their files. Remove unsupported or oversized files and try again."
                      : "The questionnaire answer is incomplete or contains invalid choices."
                    : outcome === "already-settled"
                      ? "That question was already answered."
                      : "No pending question has that id on this thread.",
            };
      return json(result, result.kind === "question-answered" ? 200 : 409, origin);
    }

    if (action === "follow-ups") {
      const [, , sub = ""] = url.pathname.slice(PREFIX.length).split("/");
      const settled = await settleFollowUpSuggestion(dependencies.followUps, {
        threadId,
        windowId,
        action: sub,
        body,
        actor,
      });
      return json(settled.body, settled.status, origin);
    }
    return failure("Unknown native harness session action.", 404, origin);
  };
}

/**
 * The asks in a paired device's view that its Allow once could never settle,
 * because the child's runtime can only be allowed for its session. The device
 * keeps no such answer, so its card offers the denial alone.
 */
function hostOnlyAnswers(
  view: NativeHarnessSessionView,
  approvals: NativeHarnessChildRequestsView["approvals"],
): Pick<NativeHarnessChildRequestsView, "approvalAnswers"> {
  const approvalAnswers = (view.approvalAnswers ?? []).flatMap((answer) =>
    answer.session === "only" && approvals.some((approval) => approval.id === answer.approvalId)
      ? [{ approvalId: answer.approvalId, session: "host-only" as const }]
      : [],
  );
  return approvalAnswers.length === 0 ? {} : { approvalAnswers };
}

function refusedCommand(
  reason: Extract<
    NativeHarnessSessionCommandResult,
    { kind: "native-harness-session-refused" }
  >["reason"],
  message?: string,
): NativeHarnessSessionCommandResult {
  return {
    kind: "native-harness-session-refused",
    reason,
    message: message ?? `The harness session command was refused: ${reason}.`,
  };
}
