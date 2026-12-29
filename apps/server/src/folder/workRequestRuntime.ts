import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { OwnerApprovalId } from "@octant/contracts/owner-approvals";
import { approvalRequestText } from "../providers/approvalRequestText";
import type { RuntimeApprovalRecovery } from "../providers/runtimeApprovalRecovery";
import {
  MAX_WORK_REQUEST_OPTIONS,
  decodeWorkRequestId,
  decodeWorkRequestRecordInput,
  type ProviderLevelChangeRequest,
  type WorkLevelChangeRequest,
  type WorkRequestId,
  type ThreadWithFolderGrant,
  type ThreadId,
  type Questionnaire,
  type ProjectId,
  type ProviderApprovalCall,
  type ProviderInstanceId,
  type ProviderRuntimeEvent,
  type ProviderSessionId,
  type ProviderFailure,
  type ShieldDecision,
  type PermissionPersistence,
} from "@octant/contracts";
import { shieldCallFromProviderRequest } from "@octant/domain/shield-judge-policy";
import { workLevelChangeTarget } from "@octant/domain/guardrail-policy";
import { answeredQuestionText } from "@octant/domain/answered-questions";
import { redactHostSecrets } from "../process/secretRedaction";
import type { PlanService } from "../plan/planService";
import {
  approveRecordedThreadPlan,
  formatProviderProposedPlan,
  isRecordedThreadPlanCurrent,
  recordProviderProposedThreadPlan,
  type PlanApprovalOutcome,
  type RecordedThreadPlanRef,
} from "../plan/planProposalTools";
import { whileApprovalWaited } from "../toolEffects/toolEffectLedger";
import type {
  ProviderConnection,
  ProviderDriver,
  ProviderAcquireInput,
  ProviderInPlaceLevelChange,
} from "@octant/provider-sdk/driver";
import { Effect, Stream } from "effect";
import type { ShieldReviewPort } from "../shield/octantShield";
import type {
  WorkApprovalNotDeliverable,
  WorkApprovalReasonDelivered,
  WorkApprovalKeptForSession,
  WorkRequestService,
  WorkRequestServiceResult,
} from "./workRequestService";

type RequestConnection = Pick<
  ProviderConnection,
  | "subscribe"
  | "answerApproval"
  | "answerUserInput"
  | "interrupt"
  | "approvalCall"
  | "changeLevelInPlace"
>;

/** What `WorkRequestSanitizedText` accepts. */
const MAX_REQUEST_TEXT_CHARACTERS = 2_000;
const APPROVAL_CUT_SUFFIX = " [truncated]";

export interface WorkRequestRuntimeOptions {
  readonly requests: Pick<WorkRequestService, "record" | "interruptSession">;
  readonly uuid: () => string;
  /**
   * The thread's level now, read when the agent asks to leave Plan so the
   * card names the level the thread would return to. Absent reads as Ask
   * first; the level the approval sets is worked out again when it is answered.
   */
  readonly readThread?: (
    threadId: ThreadId,
  ) => Pick<ThreadWithFolderGrant, "access" | "planReturnAccess"> | undefined;
  /**
   * Octant Shield, read when a provider asks for approval: it answers a Work
   * thread's prompts at Auto as it answers a checkout thread's, whatever the
   * runtime, except a level change, which always goes to the person. Absent,
   * or answering nothing, every prompt goes to the person.
   */
  readonly shield?: () => ShieldReviewPort | undefined;
  /**
   * How long the host keeps a granted provider approval, read when an
   * approval is asked and again when it is answered: only under
   * `current-session` may an allow be kept for the session. Absent reads as
   * `project-default`.
   */
  readonly readPermissionPersistence?: () => PermissionPersistence;
  /**
   * Durable thread plan service, used when a provider proposes a structured
   * plan before leaving Plan so approval covers the exact proposed revision.
   */
  readonly planService?: Pick<PlanService, "read" | "execute">;
}

export interface WorkRequestSubscriptionInput {
  readonly connection: RequestConnection;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly sessionId: ProviderSessionId;
}

export type WorkRequestRuntimeContext = Omit<WorkRequestSubscriptionInput, "connection"> & {
  /** The folder the session runs in, which Shield judges a call against. */
  readonly projectRoot?: string;
  /** The Project's extra folders, judged as the root is. */
  readonly extraFolders?: ReadonlyArray<string>;
  /** The running turn's stop; read whenever it is used, since a kept session serves several turns. */
  readonly signal?: AbortSignal | undefined;
  readonly onApprovalReviewed?: NonNullable<
    NonNullable<ProviderAcquireInput["workRequest"]>["onApprovalReviewed"]
  >;
  readonly onQuestionAnswered?: NonNullable<
    NonNullable<ProviderAcquireInput["workRequest"]>["onQuestionAnswered"]
  >;
};

function openQuestionKey(sessionId: ProviderSessionId, requestId: string): string {
  return `${String(sessionId)}\u0000${requestId}`;
}

/**
 * Connects a live Work provider session to the durable request service. The
 * provider event stream is the only source that may create a request; answer
 * methods use the same session connection retained for that stream.
 */
export class WorkRequestRuntime {
  readonly #requests: Pick<WorkRequestService, "record" | "interruptSession">;
  readonly #uuid: () => string;
  readonly #shield: (() => ShieldReviewPort | undefined) | undefined;
  readonly #readThread: WorkRequestRuntimeOptions["readThread"];
  readonly #readPermissionPersistence: () => PermissionPersistence;
  readonly #planService: Pick<PlanService, "read" | "execute"> | undefined;
  readonly #connections = new Map<string, RequestConnection>();
  readonly #activeSessionsByThread = new Map<string, ProviderSessionId>();
  /** What each open question asks, for the line its answer leaves in the turn. */
  readonly #openQuestions = new Map<
    string,
    {
      readonly prompt: string;
      readonly questionnaire: Questionnaire | undefined;
      readonly onAnswered: NonNullable<WorkRequestRuntimeContext["onQuestionAnswered"]>;
    }
  >();
  readonly #planApprovalRefs = new Map<
    string,
    { readonly sessionId: string; readonly planRef: RecordedThreadPlanRef }
  >();
  readonly #toolPlanApprovals = new Map<
    string,
    {
      readonly sessionId: string;
      readonly threadId: ThreadId;
      readonly requestId: string;
      readonly finish: (outcome: PlanApprovalOutcome) => void;
    }
  >();
  readonly #ownerRequests = new Map<
    string,
    { readonly input: WorkRequestRuntimeContext; readonly callback: string }
  >();

  constructor(options: WorkRequestRuntimeOptions) {
    this.#requests = options.requests;
    this.#uuid = options.uuid;
    this.#shield = options.shield;
    this.#readThread = options.readThread;
    this.#readPermissionPersistence =
      options.readPermissionPersistence ?? (() => "project-default");
    this.#planService = options.planService;
  }

  subscribe(input: WorkRequestSubscriptionInput): Effect.Effect<void, unknown> {
    this.register(input);
    return Effect.scoped(
      input.connection.subscribe.pipe(
        Effect.flatMap((events) =>
          events.pipe(
            Stream.tap((event) => this.observe(input, event)),
            Stream.runDrain,
          ),
        ),
      ),
    );
  }

  observe(
    input: WorkRequestRuntimeContext,
    event: ProviderRuntimeEvent,
  ): Effect.Effect<void, ProviderFailure> {
    if (event.sessionId !== input.sessionId) return Effect.void;
    if (isTerminalEvent(event)) {
      return Effect.try({
        try: () => {
          // The connection stays registered until it detaches: a session the
          // host keeps past its turn asks again in a later turn on the same
          // connection, and that turn's answers go back through it.
          const results = this.#requests.interruptSession(input.sessionId);
          this.#forgetOwnerRequests(input.sessionId);
          this.#forgetSessionPlanState(input.sessionId);
          const failed = results.find((result) => result.status === "failure");
          if (failed?.status === "failure") throw new Error(failed.failure.message);
        },
        catch: (error) => requestRuntimeFailure(errorMessage(error)),
      });
    }
    if (!isRequestEvent(event)) return Effect.void;

    const structuredPlan =
      event.kind === "approval-request" && event.levelChange?.kind === "exit-plan"
        ? event.levelChange.structuredPlan
        : undefined;
    if (structuredPlan !== undefined) {
      const planService = this.#planService;
      const declineStructuredPlan = (reason: string): Effect.Effect<void, ProviderFailure> => {
        const connection = this.#connections.get(String(input.sessionId));
        if (connection === undefined) {
          return Effect.fail(requestRuntimeFailure(`Proposed plan was refused: ${reason}`));
        }
        return connection
          .answerApproval({
            sessionId: input.sessionId,
            requestId: event.requestId,
            approved: false,
            scope: "once",
            reason,
          })
          .pipe(
            Effect.asVoid,
            Effect.catch(() =>
              this.#interruptProviderWait(input.sessionId).pipe(
                Effect.andThen(
                  Effect.fail(requestRuntimeFailure(`Proposed plan was refused: ${reason}`)),
                ),
              ),
            ),
          );
      };
      if (planService === undefined) {
        return declineStructuredPlan(
          "Structured thread plan storage is unavailable; keep Plan access.",
        );
      }
      return Effect.promise(() =>
        recordProviderProposedThreadPlan(planService, {
          threadId: String(input.threadId),
          plan: structuredPlan,
          uuid: this.#uuid,
        }),
      ).pipe(
        Effect.flatMap((recorded) => {
          if (recorded.status !== "recorded") {
            return declineStructuredPlan(recorded.message);
          }
          return Effect.sync(() =>
            this.#record(input, event, recorded.planRef, recorded.formattedPlan),
          ).pipe(
            Effect.flatMap((result) => {
              if (result.status === "ok") return Effect.void;
              return this.#interruptProviderWait(input.sessionId).pipe(
                Effect.andThen(
                  Effect.fail(
                    requestRuntimeFailure(`Could not record the request. ${result.message}`),
                  ),
                ),
              );
            }),
          );
        }),
      );
    }

    return Effect.sync(() => this.#record(input, event)).pipe(
      Effect.flatMap((result) => {
        if (result.status === "ok") return Effect.void;
        return this.#interruptProviderWait(input.sessionId).pipe(
          Effect.andThen(
            Effect.fail(requestRuntimeFailure(`Could not record the request. ${result.message}`)),
          ),
        );
      }),
    );
  }

  /**
   * An approval prompt, put to Octant Shield when it reviews this thread. An
   * allow or deny goes straight back to the provider for this one call and
   * nobody is asked, so the prompt never becomes a request; it answers true
   * and the caller drops the event. An ask, or a thread Shield does not
   * review, answers false and the prompt is recorded for the person as usual.
   * Shield's decision reaches the turn's transcript either way. The pending
   * call comes from the connection, never from the event, whose text may be
   * redacted.
   */
  screen(
    input: WorkRequestRuntimeContext,
    event: ProviderRuntimeEvent,
  ): Effect.Effect<boolean, never> {
    const shield = this.#shield?.();
    const connection = this.#connections.get(String(input.sessionId));
    if (
      shield === undefined ||
      connection === undefined ||
      input.projectRoot === undefined ||
      event.kind !== "approval-request" ||
      event.requiresUser === true ||
      // A level change is the person's to answer: Shield, like a provider's
      // own reviewer, never moves a thread into or out of Plan.
      event.levelChange !== undefined ||
      event.sessionId !== input.sessionId
    ) {
      return Effect.succeed(false);
    }
    const projectRoot = input.projectRoot;
    return Effect.promise(async () => {
      const call = pendingCall(connection, event);
      let decision: ShieldDecision | undefined;
      try {
        decision = await shield.review({
          threadId: String(input.threadId),
          call: shieldCallFromProviderRequest({
            tool: call?.tool ?? "provider-action",
            input: call?.input,
            workingDirectory: call?.workingDirectory,
            description: event.description,
            boundRoot: projectRoot,
          }),
          boundRoot: projectRoot,
          ...(input.extraFolders === undefined ? {} : { extraRoots: input.extraFolders }),
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        });
      } catch {
        decision = undefined;
      }
      if (decision === undefined) return false;
      try {
        input.onApprovalReviewed?.({
          requestId: event.requestId,
          toolName: call?.tool ?? event.action,
          summary: sanitizeRequestText(event.description, "Approval requested"),
          decision,
        });
      } catch {
        // A transcript that cannot show the decision does not change it.
      }
      if (decision.verdict === "ask") return false;
      try {
        await Effect.runPromise(
          connection.answerApproval({
            sessionId: event.sessionId,
            requestId: event.requestId,
            approved: decision.verdict === "allow",
            // Shield's answer covers this one call; nothing is remembered.
            scope: "once",
          }),
        );
        return true;
      } catch {
        // A provider that cannot take the answer asks the person instead,
        // which cannot widen what Shield decided.
        return false;
      }
    });
  }

  ownerApprovals(
    requests: ReadonlyArray<import("@octant/contracts").WorkRequest>,
    answer: (
      request: import("@octant/contracts").WorkRequest,
      approved: boolean,
      current: () => boolean,
    ) => Promise<boolean>,
  ): ReadonlyArray<RuntimeApprovalRecovery> {
    const pending: RuntimeApprovalRecovery[] = [];
    for (const request of requests) {
      const recorded = this.#ownerRequests.get(String(request.requestId));
      if (
        request.status !== "pending" ||
        request.delivery !== undefined ||
        request.detail.kind !== "approval"
      )
        continue;
      if (recorded === undefined || recorded.input.signal?.aborted) {
        pending.push({
          mode: THREAD_ROUTE.folder,
          threadId: request.threadId,
          requestId: OwnerApprovalId.make(request.requestId),
          identity: String(request.providerSessionId),
          action: undefined,
          current: () => false,
          answer: async () => false,
        });
        continue;
      }
      const connection = this.#connections.get(String(request.providerSessionId));
      if (
        connection === undefined ||
        String(recorded.input.threadId) !== String(request.threadId) ||
        String(recorded.input.sessionId) !== String(request.providerSessionId)
      )
        continue;
      pending.push({
        mode: THREAD_ROUTE.folder,
        threadId: request.threadId,
        requestId: OwnerApprovalId.make(request.requestId),
        ...(recorded.input.projectRoot === undefined ? {} : { root: recorded.input.projectRoot }),
        identity: JSON.stringify({
          sessionId: request.providerSessionId,
          providerInstanceId: request.providerInstanceId,
          callback: recorded.callback,
          version: request.version,
        }),
        get action() {
          try {
            return connection.approvalCall?.({
              sessionId: request.providerSessionId,
              requestId: recorded.callback,
            })?.ownerAction;
          } catch {
            return undefined;
          }
        },
        current: () =>
          this.#connections.get(String(request.providerSessionId)) === connection &&
          this.#ownerRequests.get(String(request.requestId)) === recorded &&
          !recorded.input.signal?.aborted,
        answer: (approved, current) =>
          current() ? answer(request, approved, current) : Promise.resolve(false),
      });
    }
    return pending;
  }

  verifyPlanApproval(
    requestId: WorkRequestId,
  ): { readonly status: "ok" } | { readonly status: "refused"; readonly message: string } {
    const entry = this.#planApprovalRefs.get(String(requestId));
    if (entry === undefined || this.#planService === undefined) return { status: "ok" };
    const checked = isRecordedThreadPlanCurrent(this.#planService, entry.planRef);
    return checked.status === "current" ? { status: "ok" } : checked;
  }

  async approvePlan(
    requestId: WorkRequestId,
  ): Promise<
    | { readonly status: "approved" | "not-applicable" }
    | { readonly status: "refused"; readonly message: string }
  > {
    const entry = this.#planApprovalRefs.get(String(requestId));
    this.#planApprovalRefs.delete(String(requestId));
    if (entry === undefined || this.#planService === undefined) {
      return { status: "not-applicable" };
    }
    return approveRecordedThreadPlan(this.#planService, entry.planRef);
  }

  /**
   * Surfaces an Approve plan card for a folder thread's `octant_propose_plan`
   * call and waits until the person approves, requests changes, declines, or
   * the turn ends.
   */
  async askToolPlanApproval(input: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly providerInstanceId: ProviderInstanceId;
    readonly sessionId?: ProviderSessionId;
    readonly title: string;
    readonly formattedPlan: string;
    readonly planRef: RecordedThreadPlanRef;
    readonly signal?: AbortSignal;
  }): Promise<PlanApprovalOutcome> {
    const sessionId = input.sessionId ?? this.#activeSessionsByThread.get(String(input.threadId));
    if (sessionId === undefined) {
      return {
        status: "unavailable",
        message: "No active provider session is available to review the proposed plan.",
      };
    }
    if (input.signal?.aborted) return { status: "cancelled" };
    const workRequestId = decodeWorkRequestId(this.#uuid());
    const callbackId = `plan:${String(workRequestId)}`;
    const record = decodeWorkRequestRecordInput({
      requestId: workRequestId,
      projectId: input.projectId,
      threadId: input.threadId,
      providerInstanceId: input.providerInstanceId,
      providerSessionId: sessionId,
      providerCallbackId: callbackId,
      detail: {
        kind: "approval",
        action: "Plan review",
        description: sanitizeRequestText(input.title, "Approve the proposed plan"),
        levelChange: workLevelChangeRequest(
          { kind: "exit-plan", plan: input.formattedPlan },
          this.#readThread?.(input.threadId),
        ),
        answers: { reason: true },
      },
    });
    const recorded = this.#requests.record(record);
    if (recorded.status !== "ok") {
      return { status: "unavailable", message: recorded.failure.message };
    }
    const key = toolPlanApprovalKey(sessionId, callbackId);
    const storedRequestId = String(recorded.request.requestId);
    this.#planApprovalRefs.set(storedRequestId, {
      sessionId: String(sessionId),
      planRef: input.planRef,
    });
    return whileApprovalWaited(
      () =>
        new Promise<PlanApprovalOutcome>((resolve) => {
          const finish = (outcome: PlanApprovalOutcome) => {
            if (!this.#toolPlanApprovals.delete(key)) return;
            if (outcome.status !== "approved") {
              this.#planApprovalRefs.delete(storedRequestId);
            }
            input.signal?.removeEventListener("abort", onAbort);
            resolve(outcome);
          };
          const onAbort = () => finish({ status: "cancelled" });
          this.#toolPlanApprovals.set(key, {
            sessionId: String(sessionId),
            threadId: input.threadId,
            requestId: storedRequestId,
            finish,
          });
          input.signal?.addEventListener("abort", onAbort, { once: true });
        }),
    );
  }

  async answerApproval(input: {
    readonly sessionId: ProviderSessionId;
    readonly requestId: string;
    readonly approved: boolean;
    readonly ownerCurrent?: () => boolean;
    readonly reason?: string;
    readonly keepForSession?: true;
  }): Promise<
    void | WorkApprovalNotDeliverable | WorkApprovalReasonDelivered | WorkApprovalKeptForSession
  > {
    const toolPlan = this.#toolPlanApprovals.get(
      toolPlanApprovalKey(input.sessionId, input.requestId),
    );
    if (toolPlan !== undefined) {
      if (input.approved) {
        const nextLevel = workLevelChangeTarget(
          this.#readThread?.(toolPlan.threadId) ?? { access: "plan" },
          "exit-plan",
        ).to;
        toolPlan.finish({ status: "approved", nextLevel });
        return undefined;
      }
      const feedback = input.reason?.trim();
      if (feedback !== undefined && feedback.length > 0) {
        toolPlan.finish({ status: "changes-requested", feedback });
        return { status: "reason-delivered" };
      }
      toolPlan.finish({ status: "declined" });
      return undefined;
    }
    const connection = this.#connection(input.sessionId);
    // Read at answer time: an allow is kept only while the host still keeps
    // answers for the session. Every other allow there names one call; under
    // a Project-wide default an allow names neither, as before, so OpenCode
    // keeps its own answer.
    const keepsSession = this.#readPermissionPersistence() === "current-session";
    const kept =
      input.approved &&
      input.keepForSession === true &&
      input.ownerCurrent === undefined &&
      keepsSession;
    const answer = () =>
      connection.answerApproval({
        sessionId: input.sessionId,
        requestId: input.requestId,
        approved: input.approved,
        ...(input.ownerCurrent !== undefined || (input.approved && keepsSession && !kept)
          ? { scope: "once" as const }
          : kept
            ? { persistence: "current-session" as const }
            : {}),
        ...(input.approved || input.reason === undefined ? {} : { reason: input.reason }),
      });
    return Effect.runPromise(
      (input.ownerCurrent === undefined
        ? answer()
        : Effect.suspend(() => {
            if (!input.ownerCurrent?.())
              return Effect.die(new Error("Owner approval target changed before delivery."));
            return answer();
          })
      ).pipe(
        Effect.map((answered): void | WorkApprovalReasonDelivered | WorkApprovalKeptForSession =>
          answered?.reasonDelivered === true
            ? { status: "reason-delivered" }
            : kept
              ? { status: "kept-for-session" }
              : undefined,
        ),
        // The runtime refused the answer as asked and sent nothing; its
        // reason goes to the person. Anything else rejects as before.
        Effect.catchIf(
          (failure) => failure.category === "unsupported",
          (failure): Effect.Effect<WorkApprovalNotDeliverable> =>
            Effect.succeed({ status: "not-deliverable", message: failure.message }),
        ),
      ),
    );
  }

  /**
   * Moves the session's running turn to Plan in place, where its driver can
   * hold the session to Plan; `applied` only when it did. A session this
   * runtime no longer holds, or a driver without the change, is refused.
   */
  async changeLevelInPlace(input: {
    readonly sessionId: ProviderSessionId;
  }): Promise<ProviderInPlaceLevelChange> {
    const connection = this.#connections.get(String(input.sessionId));
    if (connection?.changeLevelInPlace === undefined) {
      return { status: "refused", reason: "This provider cannot change the level in place." };
    }
    return Effect.runPromise(
      connection.changeLevelInPlace({ sessionId: input.sessionId, change: "enter-plan" }),
    );
  }

  async answerUserInput(input: {
    readonly sessionId: ProviderSessionId;
    readonly requestId: string;
    readonly answer: string;
  }): Promise<void> {
    const connection = this.#connection(input.sessionId);
    const key = openQuestionKey(input.sessionId, input.requestId);
    const asked = this.#openQuestions.get(key);
    this.#openQuestions.delete(key);
    await this.#run(connection.answerUserInput(input));
    const text =
      asked === undefined ? undefined : answeredQuestionText({ ...asked, response: input.answer });
    if (text !== undefined)
      asked?.onAnswered({ requestId: input.requestId, text: redactHostSecrets(text) });
  }

  async cancel(input: {
    readonly sessionId: ProviderSessionId;
    readonly requestId: string;
    readonly kind: "approval" | "user-input";
  }): Promise<void> {
    if (input.kind === "approval") {
      const toolPlan = this.#toolPlanApprovals.get(
        toolPlanApprovalKey(input.sessionId, input.requestId),
      );
      if (toolPlan !== undefined) {
        toolPlan.finish({ status: "cancelled" });
        return;
      }
    }
    const connection = this.#connection(input.sessionId);
    if (input.kind === "approval") {
      await this.#run(
        connection.answerApproval({
          sessionId: input.sessionId,
          requestId: input.requestId,
          approved: false,
        }),
      );
      return;
    }
    await this.#run(connection.interrupt(input.sessionId));
  }

  #record(
    input: WorkRequestRuntimeContext,
    event: Extract<
      ProviderRuntimeEvent,
      { readonly kind: "approval-request" | "user-input-request" }
    >,
    planRef?: RecordedThreadPlanRef,
    formattedPlan?: string,
  ): { readonly status: "ok" } | { readonly status: "failure"; readonly message: string } {
    try {
      const providerCallbackId = normalizedProviderCallbackId(event.requestId);
      if (providerCallbackId === undefined) {
        return { status: "failure", message: "Provider request identity is invalid." };
      }
      const optionValues =
        event.kind === "user-input-request" ? requestOptions(event.options) : undefined;
      const keepsAnswers =
        event.kind === "approval-request" &&
        this.#readPermissionPersistence() === "current-session";
      const record = decodeWorkRequestRecordInput({
        requestId: decodeWorkRequestId(this.#uuid()),
        projectId: input.projectId,
        threadId: input.threadId,
        providerInstanceId: input.providerInstanceId,
        providerSessionId: event.sessionId,
        providerCallbackId,
        ...(optionValues === undefined ? {} : { providerOptionValues: optionValues.values }),
        detail:
          event.kind === "approval-request"
            ? {
                kind: "approval",
                action: sanitizeRequestText(event.action, "Approval requested"),
                description: sanitizeApprovalText(
                  event.levelChange === undefined
                    ? approvalRequestText({
                        text:
                          event.sessionDescription !== undefined && keepsAnswers
                            ? event.sessionDescription
                            : event.description,
                        call: pendingCall(this.#connections.get(String(input.sessionId)), event),
                        root: input.projectRoot,
                        files: "names",
                      })
                    : event.description,
                  "Provider approval required",
                ),
                ...(event.levelChange === undefined
                  ? // A provider runtime's own tool call: its denial may carry a
                    // reason, and where the host keeps answers for the session,
                    // an allow the driver can keep may be kept.
                    {
                      answers: {
                        reason: true,
                        ...(event.sessionAnswer !== undefined && keepsAnswers
                          ? { session: event.sessionAnswer }
                          : {}),
                      },
                    }
                  : {
                      levelChange: workLevelChangeRequest(
                        event.levelChange,
                        this.#readThread?.(input.threadId),
                        formattedPlan,
                      ),
                      ...(event.levelChange.kind === "exit-plan" &&
                      event.levelChange.structuredPlan !== undefined
                        ? { answers: { reason: true } }
                        : {}),
                    }),
              }
            : {
                kind: "user-input",
                prompt: withHiddenChoices(
                  sanitizeRequestText(event.prompt, "Input requested"),
                  event.options.length - MAX_WORK_REQUEST_OPTIONS,
                ),
                options: optionValues!.labels,
                ...(event.questionnaire === undefined
                  ? {}
                  : { questionnaire: sanitizedQuestionnaire(event.questionnaire) }),
                ...(event.secret === true ? { secret: true } : {}),
              },
      });
      const result: WorkRequestServiceResult = this.#requests.record(record);
      if (
        result.status === "ok" &&
        event.kind === "user-input-request" &&
        event.secret !== true &&
        input.onQuestionAnswered !== undefined
      ) {
        this.#openQuestions.set(openQuestionKey(event.sessionId, providerCallbackId), {
          prompt: event.prompt,
          questionnaire: event.questionnaire,
          onAnswered: input.onQuestionAnswered,
        });
      }
      if (result.status === "ok" && event.kind === "approval-request") {
        this.#ownerRequests.set(String(result.request.requestId), {
          input,
          callback: providerCallbackId,
        });
        if (planRef !== undefined) {
          this.#planApprovalRefs.set(String(result.request.requestId), {
            sessionId: String(event.sessionId),
            planRef,
          });
        }
      }
      return result.status === "ok"
        ? { status: "ok" }
        : { status: "failure", message: result.failure.message };
    } catch {
      return { status: "failure", message: "Provider request is invalid." };
    }
  }

  register(input: WorkRequestSubscriptionInput): () => void {
    this.#connections.set(String(input.sessionId), input.connection);
    this.#activeSessionsByThread.set(String(input.threadId), input.sessionId);
    return () => {
      if (this.#activeSessionsByThread.get(String(input.threadId)) === input.sessionId) {
        this.#activeSessionsByThread.delete(String(input.threadId));
      }
      if (this.#connections.get(String(input.sessionId)) === input.connection) {
        this.#connections.delete(String(input.sessionId));
        this.#forgetOwnerRequests(input.sessionId);
        this.#forgetSessionPlanState(input.sessionId);
        for (const key of this.#openQuestions.keys())
          if (key.startsWith(openQuestionKey(input.sessionId, ""))) this.#openQuestions.delete(key);
        this.#requests.interruptSession(input.sessionId);
      }
    };
  }

  #forgetSessionPlanState(sessionId: ProviderSessionId): void {
    const key = String(sessionId);
    for (const pending of this.#toolPlanApprovals.values()) {
      if (pending.sessionId === key) pending.finish({ status: "cancelled" });
    }
    for (const [requestId, entry] of this.#planApprovalRefs) {
      if (entry.sessionId === key) this.#planApprovalRefs.delete(requestId);
    }
  }

  #interruptProviderWait(sessionId: ProviderSessionId): Effect.Effect<void, never> {
    let connection: RequestConnection;
    try {
      connection = this.#connection(sessionId);
    } catch {
      return Effect.void;
    }
    return connection.interrupt(sessionId).pipe(Effect.catch(() => Effect.void));
  }

  #forgetOwnerRequests(sessionId: ProviderSessionId): void {
    for (const [id, entry] of this.#ownerRequests)
      if (String(entry.input.sessionId) === String(sessionId)) this.#ownerRequests.delete(id);
  }

  #connection(sessionId: ProviderSessionId): RequestConnection {
    const connection = this.#connections.get(String(sessionId));
    if (connection === undefined) throw new Error("Provider session is unavailable.");
    return connection;
  }

  async #run(effect: Effect.Effect<void, unknown>): Promise<void> {
    await Effect.runPromise(effect);
  }
}

/**
 * Adds the request projection tap at the provider acquisition boundary. The
 * returned connection keeps the original event stream intact for the Work
 * turn runtime, avoiding a competing consumer of a single-use provider stream.
 */
export function attachWorkRequestRuntime(
  driver: ProviderDriver,
  runtime: () => WorkRequestRuntime | undefined,
): ProviderDriver {
  return {
    ...driver,
    acquire: (input: ProviderAcquireInput) =>
      Effect.gen(function* () {
        const connection = yield* driver.acquire(input);
        if (input.workRequest === undefined) return connection;
        const active = runtime();
        if (active === undefined) return connection;
        const workRequest = input.workRequest;
        // The stop signal and the review display are read when a call
        // arrives, not when the connection is acquired: a session the host
        // keeps past its turn is acquired once and held by later turns.
        const context = {
          projectId: workRequest.projectId,
          threadId: workRequest.threadId,
          providerInstanceId: input.instanceId,
          sessionId: workRequest.sessionId,
          projectRoot: input.projectRoot,
          ...(input.extraFolders === undefined ? {} : { extraFolders: input.extraFolders }),
          get signal() {
            return workRequest.signal;
          },
          onApprovalReviewed: (review) => workRequest.onApprovalReviewed?.(review),
          onQuestionAnswered: (answered) => workRequest.onQuestionAnswered?.(answered),
        } satisfies WorkRequestRuntimeContext;
        const detach = active.register({ ...context, connection });
        yield* Effect.addFinalizer(() => Effect.sync(detach));
        return {
          ...connection,
          subscribe: connection.subscribe.pipe(
            Effect.map((events) =>
              events.pipe(
                Stream.filterEffect((event) =>
                  active
                    .screen(context, event)
                    .pipe(
                      Effect.flatMap((settledByShield) =>
                        settledByShield
                          ? Effect.succeed(false)
                          : active.observe(context, event).pipe(Effect.as(true)),
                      ),
                    ),
                ),
              ),
            ),
          ),
        };
      }),
  };
}

/** The call an approval names, from the connection that holds it; nothing once it is gone. */
function pendingCall(
  connection: RequestConnection | undefined,
  event: Extract<ProviderRuntimeEvent, { readonly kind: "approval-request" }>,
): ProviderApprovalCall | undefined {
  try {
    return connection?.approvalCall?.({ sessionId: event.sessionId, requestId: event.requestId });
  } catch {
    return undefined;
  }
}

function isRequestEvent(
  event: ProviderRuntimeEvent,
): event is Extract<
  ProviderRuntimeEvent,
  { readonly kind: "approval-request" | "user-input-request" }
> {
  return event.kind === "approval-request" || event.kind === "user-input-request";
}

function isTerminalEvent(event: ProviderRuntimeEvent): boolean {
  return event.kind === "completed" || event.kind === "interrupted" || event.kind === "failed";
}

export function normalizedProviderCallbackId(value: string): string | undefined {
  return value.length > 0 && value.length <= 16_384 ? value : undefined;
}

/**
 * Work's request text: paths and URLs redacted, whitespace folded, at most
 * 2,000 characters. Every Work-facing request row, a subagent's included, uses
 * this, so none is looser than the Work request contract.
 */
export function sanitizeRequestText(value: string, fallback: string): string {
  const folded = withoutPathOrUrl(value).replace(/\s+/g, " ").trim();
  return (folded.length === 0 ? fallback : folded).slice(0, MAX_REQUEST_TEXT_CHARACTERS).trim();
}

/**
 * The call an approval asks about, under the same redaction. Its line breaks
 * stay, since a command after a comment would otherwise read as part of the
 * comment, and a cut says so: the person approves the whole call, not the part
 * that fitted.
 */
function sanitizeApprovalText(value: string, fallback: string): string {
  const lines = withoutPathOrUrl(value)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
  return lines.length === 0 ? fallback : cutApprovalText(lines);
}

/** An approval's words at the length its card holds; a cut one says so. */
export function cutApprovalText(text: string): string {
  if (text.length <= MAX_REQUEST_TEXT_CHARACTERS) return text;
  const start = text
    .slice(0, MAX_REQUEST_TEXT_CHARACTERS - APPROVAL_CUT_SUFFIX.length)
    // Never half a character.
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  return `${start}${APPROVAL_CUT_SUFFIX}`;
}

function withoutPathOrUrl(value: string): string {
  return value
    .trim()
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s]*/gi, "[redacted reference]")
    .replace(/(?:^|(\n)|\s|[[({<])file:[^\s]*/gi, "$1 [redacted reference]")
    .replace(/(^|[\s[({<])[^\s]*[\\/][^\s]*/g, "$1[redacted path]");
}

/**
 * The card's level change: Plan for an ask to plan first, else the guarded
 * level the thread would return to, with the plan whole (secrets redacted,
 * stray control characters dropped) since the person approves exactly it.
 */
function workLevelChangeRequest(
  asked: ProviderLevelChangeRequest,
  thread: Pick<ThreadWithFolderGrant, "access" | "planReturnAccess"> | undefined,
  formattedPlan?: string,
): WorkLevelChangeRequest {
  if (asked.kind === "enter-plan") return { to: "plan" };
  const to = workLevelChangeTarget(thread ?? { access: "plan" }, "exit-plan").to;
  const rawPlan =
    asked.plan ??
    formattedPlan ??
    (asked.structuredPlan === undefined ? "" : formatProviderProposedPlan(asked.structuredPlan));
  const plan = Array.from(redactHostSecrets(rawPlan), (character) =>
    isPlanLayoutOrPrintable(character) ? character : " ",
  )
    .join("")
    .trim();
  return plan.length === 0 ? { to } : { to, plan };
}

function toolPlanApprovalKey(sessionId: ProviderSessionId, requestId: string): string {
  return `${String(sessionId)}\0${requestId}`;
}

// Tabs and line breaks lay a plan out; every other control character is dropped.
function isPlanLayoutOrPrintable(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return (code >= 0x20 && code !== 0x7f) || code === 0x09 || code === 0x0a || code === 0x0d;
}

/**
 * The choices a Work question shows, each the provider's own label made safe,
 * and the values the provider takes back. An answer is matched to its value
 * by label, so two labels the redaction made alike (two paths, say) are told
 * apart by a number after the repeat rather than one shadowing the other.
 * Every choice is kept: providers are refused above the shared ceiling before
 * they reach here.
 */
function requestOptions(options: ReadonlyArray<{ readonly label: string }>): {
  readonly labels: ReadonlyArray<string>;
  readonly values: ReadonlyArray<string>;
} {
  const values = options.slice(0, MAX_WORK_REQUEST_OPTIONS).map((option) => option.label);
  // Every shown label is distinct, even where a provider's own label reads
  // like a numbered repeat ("A", "A", "A (2)").
  const used = new Set<string>();
  const labels = values.map((option) => {
    const label = sanitizeRequestText(option, "Option unavailable").slice(0, 1_980).trim();
    let shown = label;
    for (let count = 2; used.has(shown); count += 1) shown = `${label} (${String(count)})`;
    used.add(shown);
    return shown;
  });
  return { labels, values };
}

/** A prompt that says how many choices it could not show, so none goes missing unsaid. */
function withHiddenChoices(prompt: string, hidden: number): string {
  if (hidden <= 0) return prompt;
  const note = ` (${String(hidden)} more choices are not shown; write your answer instead.)`;
  return `${prompt.slice(0, 2_000 - note.length).trimEnd()}${note}`;
}

function requestRuntimeFailure(message: string): ProviderFailure {
  return { category: "provider-failed", message };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Work request lifecycle update failed.";
}

/** A questionnaire with Work's request text in every prompt, header and choice. */
export function sanitizedQuestionnaire(questionnaire: Questionnaire): Questionnaire {
  return {
    ...(questionnaire.personOnly === true ? { personOnly: true } : {}),
    ...(questionnaire.allowComment === undefined
      ? {}
      : { allowComment: questionnaire.allowComment }),
    questions: questionnaire.questions.map((question) => ({
      ...question,
      prompt: sanitizeRequestText(question.prompt, "Input requested").slice(0, 1_024).trim(),
      ...(question.header === undefined
        ? {}
        : { header: sanitizeRequestText(question.header, "Question").slice(0, 64).trim() }),
      // A questionnaire answer names choices by id, so a label needs no number.
      options: question.options.map((option) => ({
        ...option,
        label: sanitizeRequestText(option.label, "Choice").slice(0, 256).trim(),
        ...(option.description === undefined
          ? {}
          : {
              description: sanitizeRequestText(option.description, "Choice description")
                .slice(0, 512)
                .trim(),
            }),
      })),
    })),
  };
}
