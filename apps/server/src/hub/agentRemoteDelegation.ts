// An agent's helper request that names a target member. It reaches the same
// delegating service the loopback administration routes use, so the parent
// thread's rules, the peer grant on the target, the approvals there, the result
// framed as outside content, and cancellation are one set of rules. The agent
// supplies a task, a member, that member's own id for the Project (or, for
// Code, nothing: the member's one Project bound to the same repository), and
// optionally a model and a level. This host's Project id only identifies the
// parent's Project here: Projects have their own ids on each host, so it is
// never sent on.

import { delegationPostureWithin, validateQuestionnaireAnswer } from "@octant/domain";
import { Schema } from "effect";
import {
  decodeDelegationStartCommand,
  DelegationQuestionAnswer,
  type DelegationModelChoice,
  MAX_DELEGATION_ANSWER_BODY_BYTES,
  MAX_QUESTIONNAIRE_ANSWER_LENGTH,
  type DelegationResult,
  type PeerDelegationPosture,
  type Project,
  type SiblingThreadMemberMayDo,
} from "@octant/contracts";
import {
  HELPER_QUESTION_WORDS_BYTES,
  QUESTION_WORDS_WITHHELD_MESSAGE,
  type AgentRunDelegationResult,
  type RemoteDelegationPort,
  type RemoteHelperRead,
  type RemoteResultPiece,
  type RemoteHelperWait,
} from "../agentRun/agentRunDelegation";
import {
  framedDelegationResultPiece,
  type DelegatingSpokeService,
  type DelegationProgress,
} from "./delegatingSpokeService";

const LEVEL_ABOVE_PARENT_MESSAGE =
  "A helper runs at most at this thread's own level; name a lower level or omit it.";

const isQuestionId = Schema.is(DelegationQuestionAnswer.fields.questionId);

export interface AgentRemoteDelegationOptions {
  readonly delegation: Pick<
    DelegatingSpokeService,
    | "answer"
    | "cancel"
    | "delegate"
    | "followUp"
    | "markParentForQuestion"
    | "parentLevel"
    | "pendingFor"
    | "listTargetFor"
    | "listTargets"
    | "listForParent"
    | "parentThreadOf"
    | "refresh"
    | "settleResultDelivery"
  >;
  readonly readProject: (projectId: string) => Pick<Project, "type"> | undefined;
  readonly isWorkEnabled: () => boolean;
  /** The kind of one of this host's providers; a provider's id means nothing on another computer. */
  readonly providerKindOf?: (providerInstanceId: string) => string | undefined;
  /** The remotes of a Code Project's checkout here, to find the member's Project for the same repository. */
  readonly repositoryRemotes?: (projectId: string) => Promise<ReadonlyArray<string>>;
  /**
   * What the member's grant lets this computer's agents do there, as that
   * member answers; undefined when it does not say. This computer words a
   * helper's level from it, since the member's refusal says the same for
   * every reason.
   */
  readonly grantOf?: (memberId: string) => Promise<SiblingThreadMemberMayDo | undefined>;
}

/** The one sentence a member's refusal of a helper becomes, whatever its reason. */
const TARGET_REFUSED_MESSAGE =
  "That computer refused the helper. Its grant may not allow this Project, level or model there; check capabilities and try again.";

/**
 * The highest level the member's grant lets a helper run at in a Project
 * there, read from what it told this computer, or undefined when it did not
 * say. Ask first is the delegation's approval-gated.
 */
function grantedPosture(
  mayDo: SiblingThreadMemberMayDo | undefined,
  projectId: string,
): PeerDelegationPosture | undefined {
  const actions = mayDo?.threadActions;
  if (actions === undefined) return undefined;
  const fullAccess = actions.fullAccess;
  if (
    fullAccess === "all" ||
    (fullAccess !== undefined && fullAccess.some((id) => String(id) === projectId))
  ) {
    return "full-access";
  }
  return actions.level === "ask-first" ? "approval-gated" : actions.level;
}

/** The levels an older member knows; it refuses a request naming any other as invalid. */
const EARLIER_MEMBER_LEVELS: ReadonlySet<string> = new Set([
  "plan",
  "approval-gated",
  "full-access",
]);
const EARLIER_MEMBER_MESSAGE =
  "That computer does not answer this yet: it runs an earlier Octant, which takes a helper only at its default model and at Ask first or Plan.";

const WORK_ONLY_MESSAGE =
  "Only a Work thread in a Work Project, or a Code thread in a Code Project, can start a helper on another member.";

/** The longest answer a member built before answers took a local answer's length accepts. */
const EARLIER_MEMBER_ANSWER_CHARACTERS = 4_096;

function refusal(reason: string, message?: string): AgentRunDelegationResult {
  return { status: "refused", reason, ...(message === undefined ? {} : { message }) };
}

export function createAgentRemoteDelegation(
  options: AgentRemoteDelegationOptions,
): RemoteDelegationPort {
  /** This thread's own request, or undefined for another thread's. */
  const ownSent = (parentThreadId: string, requestId: string) =>
    options.delegation.parentThreadOf(requestId) === parentThreadId
      ? options.delegation
          .listForParent(parentThreadId)
          .find((entry) => String(entry.requestId) === requestId)
      : undefined;
  /**
   * What the helper waits on its person for, as its member last reported it.
   * A helper that ended waits on nothing, whatever was last reported. A
   * question's words are the member's: with `reveal` they come for the
   * caller to size, unmarked, and the caller marks the parent with
   * `markQuestionRead` only for words it in fact hands on.
   */
  const waitOf = (
    requestId: string,
    state: string,
    reveal: boolean,
  ): RemoteHelperWait | undefined => {
    if (state !== "running" && state !== "waiting-for-approval") return undefined;
    const pending = options.delegation.pendingFor(requestId);
    if (pending === undefined)
      return state === "waiting-for-approval" ? { kind: "person-at-member" } : undefined;
    const id = String(pending.requestId);
    if (pending.kind === "approval") return { kind: "approval", requestId: id };
    if ("secret" in pending) return { kind: "question", requestId: id, secret: true };
    if (!reveal) return { kind: "question", requestId: id };
    const told = {
      kind: "question" as const,
      requestId: id,
      prompt: pending.prompt,
      options: pending.options,
      ...(pending.questionnaire === undefined ? {} : { questionnaire: pending.questionnaire }),
      ...(pending.questionSetWithheld === true ? { questionSetWithheld: true as const } : {}),
    };
    // Words past a local question's bound are named without them, and mark nothing.
    if (Buffer.byteLength(JSON.stringify(told), "utf8") > HELPER_QUESTION_WORDS_BYTES)
      return {
        kind: "question",
        requestId: id,
        wordsWithheld: true,
        message: QUESTION_WORDS_WITHHELD_MESSAGE,
      };
    return told;
  };
  /** The words of an open helper's question, for this host only (see the port). */
  const questionOf = (parentThreadId: string, requestId: string) => {
    const sent = ownSent(parentThreadId, requestId);
    if (sent === undefined || (sent.state !== "running" && sent.state !== "waiting-for-approval"))
      return undefined;
    const pending = options.delegation.pendingFor(requestId);
    return pending?.kind === "question" && !("secret" in pending) ? pending : undefined;
  };
  return {
    listTargets: () => options.delegation.listTargets(),
    list: (parentThreadId) =>
      options.delegation.listForParent(parentThreadId).map((entry) => {
        const waitingOn = waitOf(String(entry.requestId), entry.state, false);
        return {
          requestId: String(entry.requestId),
          memberId: String(entry.targetMemberId),
          state: entry.state,
          resultAvailable: entry.resultRecorded === true && entry.result !== undefined,
          ...(waitingOn === undefined ? {} : { waitingOn }),
        };
      }),
    read: async (parentThreadId, requestId, piece) => {
      // Only the thread that sent a request may read it; another thread's id
      // reads as unknown before anything is sent to the member.
      if (options.delegation.parentThreadOf(requestId) !== parentThreadId) {
        return { status: "not-found" };
      }
      const sent = options.delegation
        .listForParent(parentThreadId)
        .find((entry) => String(entry.requestId) === requestId);
      if (sent === undefined) return { status: "not-found" };
      const read = helperRead(
        await options.delegation.refresh(requestId),
        String(sent.targetMemberId),
        piece,
      );
      if (read.status !== "in-progress") return read;
      const waitingOn = waitOf(requestId, read.state, true);
      return waitingOn === undefined ? read : { ...read, waitingOn };
    },
    questionOf: (parentThreadId, requestId) => {
      const pending = questionOf(parentThreadId, requestId);
      return pending === undefined
        ? undefined
        : {
            prompt: pending.prompt,
            options: pending.options,
            ...(pending.questionnaire === undefined
              ? {}
              : { questionnaire: pending.questionnaire }),
            ...(pending.questionSetWithheld === true ? { questionSetWithheld: true as const } : {}),
          };
    },
    markQuestionRead: (parentThreadId, requestId) =>
      questionOf(parentThreadId, requestId) !== undefined &&
      options.delegation.markParentForQuestion(requestId),
    followUp: async (parentThreadId, requestId, message, windowId) => {
      const sent = ownSent(parentThreadId, requestId);
      if (sent === undefined) return { status: "not-found" };
      // A follow-up may start a turn there, as a delegation does, so it meets
      // the same gates: Work turned off here refuses it as it refuses a start.
      if (sent.parent.mode === "work" && !options.isWorkEnabled())
        return {
          status: "refused",
          reason: "work-disabled",
          message: "Work is turned off on this host.",
        };
      const memberId = String(sent.targetMemberId);
      const outcome = await options.delegation.followUp(requestId, message, { windowId });
      switch (outcome.status) {
        case "unknown-request":
          return { status: "not-found" };
        case "target-unreachable":
          return { status: "unreachable", memberId };
        case "refused-by-target":
          return outcome.reason === "too-many-open-delegations"
            ? { status: "too-many-open-delegations", memberId }
            : { status: outcome.status, memberId };
        case "remote-unsupported":
        case "not-started":
        case "steered":
          return { status: outcome.status, memberId };
        case "too-many-open-delegations":
          return { status: outcome.status };
        case "refused":
          return { status: "refused", reason: outcome.kind };
        case "started":
          return { status: "started", memberId, requestId: String(outcome.requestId) };
      }
    },
    answer: async (parentThreadId, requestId, questionId, answer, confirm) => {
      const sent = ownSent(parentThreadId, requestId);
      if (sent === undefined) return { status: "not-found" };
      const memberId = String(sent.targetMemberId);
      // The member decodes the question id with this schema and refuses the
      // whole body otherwise, which would come back as a refusal of the helper.
      if (!isQuestionId(questionId)) return { status: "invalid-question-id" };
      // One bound for an answer, local or remote, checked before anyone is asked.
      if (answer.trim().length === 0 || answer.trim().length > MAX_QUESTIONNAIRE_ANSWER_LENGTH)
        return { status: "invalid-answer" };
      // The body as it goes on the wire, so an answer the member's route
      // cannot read is refused here, before the person is asked under Strict.
      if (
        Buffer.byteLength(JSON.stringify({ requestId, questionId, answer }), "utf8") >
        MAX_DELEGATION_ANSWER_BODY_BYTES
      )
        return {
          status: "answer-too-long",
          memberId,
          maxCharacters: MAX_QUESTIONNAIRE_ANSWER_LENGTH,
        };
      // Under Strict the person is asked only for an answer that can be sent,
      // so what the helper waits on is read from its member first when this
      // host does not hold it.
      const cached = options.delegation.pendingFor(requestId);
      if (confirm !== undefined && String(cached?.requestId) !== questionId) {
        const read = await options.delegation.refresh(requestId);
        if (read.status === "unknown-request") return { status: "not-found" };
        if (read.status === "target-unreachable") return { status: "unreachable", memberId };
        if (read.status === "refused-by-target") return { status: "refused-by-target", memberId };
      }
      // What the member last reported settles the plain cases before anything
      // is sent: an approval is never answered here, nor a secret question.
      const pending = options.delegation.pendingFor(requestId);
      if (confirm !== undefined && String(pending?.requestId) !== questionId)
        return { status: "request-not-found" };
      if (pending !== undefined && String(pending.requestId) === questionId) {
        if (pending.kind === "approval") return { status: "request-not-found" };
        if ("secret" in pending) return { status: "secret-question-forbidden" };
        // A question set is answered as a local helper's is: never one its
        // member withheld, and only in its own JSON shape, before anyone is asked.
        if (pending.questionSetWithheld === true) return { status: "question-set-withheld" };
        if (
          pending.questionnaire !== undefined &&
          validateQuestionnaireAnswer(pending.questionnaire, answer).status === "invalid"
        )
          return { status: "invalid-answer", questionSet: true };
      }
      if (confirm !== undefined && !(await confirm())) return { status: "declined" };
      const outcome = await options.delegation.answer(requestId, questionId, answer);
      switch (outcome.status) {
        case "unknown-request":
          return { status: "not-found" };
        case "target-unreachable":
          return { status: "unreachable", memberId };
        case "remote-unsupported":
          return { status: outcome.status, memberId };
        case "refused-by-target":
          // Too large for the member's route is all a 413 says: no character limit.
          if (outcome.httpStatus === 413) return { status: "answer-too-long", memberId };
          // A member on an earlier build reads a longer answer as a malformed request.
          if (
            outcome.httpStatus === 400 &&
            outcome.reason === "invalid" &&
            answer.trim().length > EARLIER_MEMBER_ANSWER_CHARACTERS
          )
            return {
              status: "answer-too-long",
              memberId,
              maxCharacters: EARLIER_MEMBER_ANSWER_CHARACTERS,
            };
          if (outcome.reason === "invalid-answer") {
            const known = options.delegation.pendingFor(requestId);
            return String(known?.requestId) === questionId &&
              known !== undefined &&
              "questionnaire" in known &&
              known.questionnaire !== undefined
              ? { status: "invalid-answer", questionSet: true }
              : { status: "invalid-answer" };
          }
          return outcome.reason === "request-not-found" ||
            outcome.reason === "secret-question-forbidden" ||
            outcome.reason === "question-set-withheld"
            ? { status: outcome.reason }
            : { status: "refused-by-target", memberId };
        case "answered":
          return { status: "answered", memberId };
      }
    },
    collect: (parentThreadId, requestId) => {
      if (options.delegation.parentThreadOf(requestId) !== parentThreadId) return;
      options.delegation.settleResultDelivery(requestId, "collected");
    },
    cancel: async (parentThreadId, requestId) => {
      // Only the thread that sent a request may stop it; another thread's id
      // reads as unknown before anything is sent to the member.
      if (options.delegation.parentThreadOf(requestId) !== parentThreadId) {
        return { status: "not-found" };
      }
      const sent = options.delegation
        .listForParent(parentThreadId)
        .find((entry) => String(entry.requestId) === requestId);
      if (sent === undefined) return { status: "not-found" };
      const memberId = String(sent.targetMemberId);
      const cancelled = await options.delegation.cancel(requestId);
      switch (cancelled.status) {
        case "unknown-request":
          return { status: "not-found" };
        case "target-unreachable":
        case "cancel-owed":
          return { status: "cancel-pending", memberId };
        case "refused-by-target":
          return { status: "refused-by-target", memberId };
        case "cancelled":
        case "already-finished":
          return { status: cancelled.status, memberId };
      }
    },
    start: async (input) => {
      // A Work thread in a Work Project sends Work; a Code thread in a Code
      // Project sends Code, which the member takes only into a Project its
      // person marked for it.
      const mode = input.mode === "work" || input.mode === "code" ? input.mode : undefined;
      if (
        mode === undefined ||
        input.projectId === undefined ||
        options.readProject(input.projectId)?.type !== mode
      ) {
        return refusal("remote-delegation-work-only", WORK_ONLY_MESSAGE);
      }
      if (mode === "work" && !options.isWorkEnabled()) {
        return refusal("work-disabled", "Work is turned off on this host.");
      }
      let model: DelegationModelChoice | undefined;
      if (input.providerInstanceId !== undefined) {
        const providerKind = options.providerKindOf?.(input.providerInstanceId);
        if (providerKind === undefined) {
          return refusal(
            "delegate-target-unavailable",
            "No provider here has that id; pick one from capabilities.",
          );
        }
        model = {
          providerKind,
          ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
          ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
        };
      }
      // A named level is sent as it is: above the parent's own it is refused
      // here, before anything (even the repository's remotes) reaches the
      // member, and above the member's grant there, never run as something
      // lower. Without one the helper takes the parent's level, lowered once
      // to what the member says its grant allows.
      const parentCeiling = options.delegation.parentLevel({
        mode,
        threadId: input.parentThreadId,
        windowId: input.windowId,
      });
      if (
        input.level !== undefined &&
        parentCeiling !== undefined &&
        !delegationPostureWithin(input.level, parentCeiling)
      ) {
        return refusal("level-above-parent", LEVEL_ABOVE_PARENT_MESSAGE);
      }
      const targetProjectId =
        input.targetProjectId ??
        (await sameRepositoryProject(input.targetMemberId, input.projectId));
      if (typeof targetProjectId !== "string") return targetProjectId.refusal;
      // The member's grant, as it told this computer, sets the level: a
      // named level above it is refused here in this computer's words, and
      // without one the helper takes the lower of the parent's and the grant's.
      const mayDo = await options.grantOf?.(input.targetMemberId);
      if (mayDo !== undefined && mayDo.providerProfiles?.allowDefault !== true) {
        return refusal(
          "target-refused",
          "That computer's grant gives this computer's agents no helpers there.",
        );
      }
      const granted = grantedPosture(mayDo, targetProjectId);
      if (
        input.level !== undefined &&
        granted !== undefined &&
        !delegationPostureWithin(input.level, granted)
      ) {
        return refusal(
          "target-refused",
          `That computer's grant allows a helper at most ${granted} in that Project; name that level or omit it.`,
        );
      }
      const parentLevel: PeerDelegationPosture =
        granted === undefined || delegationPostureWithin(parentCeiling ?? "approval-gated", granted)
          ? (parentCeiling ?? "approval-gated")
          : granted;
      const send = async (posture: string) => {
        let command: ReturnType<typeof decodeDelegationStartCommand>;
        try {
          command = decodeDelegationStartCommand({
            parent: { mode, threadId: input.parentThreadId },
            targetMemberId: input.targetMemberId,
            projectId: targetProjectId,
            task: input.task,
            authority: { mode, posture },
            ...(model === undefined ? {} : { model }),
          });
        } catch {
          return undefined;
        }
        return {
          command,
          outcome: await options.delegation.delegate(command, {
            windowId: input.windowId,
          }),
        };
      };
      let sent = await send(input.level ?? parentLevel);
      if (sent === undefined) return refusal("not-in-roster", "No member of this hub has that id.");
      if (
        input.level === undefined &&
        sent.outcome.status === "refused-by-target" &&
        sent.outcome.reason === "above-granted-authority" &&
        sent.outcome.allowedPosture !== undefined
      ) {
        const lowered = await send(sent.outcome.allowedPosture);
        if (lowered !== undefined) sent = lowered;
      }
      const { command, outcome } = sent;
      // An older member decodes no field or level it does not know.
      if (
        outcome.status === "refused-by-target" &&
        outcome.reason === "invalid" &&
        (command.model !== undefined || !EARLIER_MEMBER_LEVELS.has(command.authority.posture))
      ) {
        return refusal("target-answers-not-yet", EARLIER_MEMBER_MESSAGE);
      }
      switch (outcome.status) {
        case "delegated":
          return {
            status: "delegated-remote",
            requestId: String(outcome.requestId),
            targetMemberId: input.targetMemberId,
            state: "accepted",
            authority: { mode: outcome.authority.mode, posture: outcome.authority.posture },
          };
        case "pending-acceptance":
          return {
            status: "delegated-remote",
            requestId: String(outcome.requestId),
            targetMemberId: input.targetMemberId,
            state: "pending-acceptance",
          };
        case "refused-by-target":
          // A member that paused new work keeps the sender's grant; the
          // agent hears that, matched to the one known word, never the text.
          if (outcome.reason === "not-accepting") {
            return refusal(
              "target-not-accepting",
              "The member is not accepting new delegated work right now; its grant is unchanged.",
            );
          }
          // Every other refusal reads the same, whatever the member's reason,
          // so no refusal tells the agent what exists there; the member's
          // own words are outside content and stay out of the model's context.
          return refusal("target-refused", TARGET_REFUSED_MESSAGE);
        case "refused":
          return outcome.kind === "authority-above-parent"
            ? refusal("level-above-parent", LEVEL_ABOVE_PARENT_MESSAGE)
            : refusal(outcome.kind);
      }
    },
  };

  /**
   * The member's one Code Project whose checkout shares a remote with the
   * parent's Project here, or the refusal that says why there is none.
   */
  async function sameRepositoryProject(
    targetMemberId: string,
    projectId: string,
  ): Promise<string | { readonly refusal: AgentRunDelegationResult }> {
    const projectRequired = {
      refusal: refusal(
        "remote-delegation-project-required",
        "Name the Project to run in on that member (targetProjectId): its Projects are listed in capabilities.",
      ),
    };
    const remotes = (await options.repositoryRemotes?.(projectId)) ?? [];
    if (remotes.length === 0) return projectRequired;
    const listing = await options.delegation.listTargetFor(targetMemberId, remotes);
    if (listing === undefined) {
      return { refusal: refusal("not-in-roster", "No member of this hub has that id.") };
    }
    if (!listing.reachable) {
      return {
        refusal: refusal(
          "target-unreachable",
          "That member did not answer just now, so its Project for this repository is not known.",
        ),
      };
    }
    const matching = listing.projects.filter(
      (project) => project.sameRepository === true && project.modes.includes("code"),
    );
    const [only, ...others] = matching;
    if (only !== undefined && others.length === 0) return String(only.projectId);
    return {
      refusal: refusal(
        "remote-delegation-project-required",
        matching.length === 0
          ? "None of that member's Code Projects that take your helpers has a checkout of this repository. Name the Project to run in (targetProjectId), from that member's Projects in capabilities, and ask again."
          : // Project names are the member's own text, so only their ids are
            // given here; capabilities marks the thread before it names them.
            `More than one of that member's Code Projects has a checkout of this repository: ${matching
              .map((project) => String(project.projectId))
              .join(
                ", ",
              )}. Name one of these as targetProjectId (capabilities lists their names) and ask again.`,
      ),
    };
  }
}

/** What the delegating service read, in the words `octant_agents` answers with. */
function helperRead(
  progress: DelegationProgress,
  memberId: string,
  piece: RemoteResultPiece | undefined,
): RemoteHelperRead {
  // The parent was marked before refresh handed the result on, so a piece
  // of it is framed from the same kept result.
  const completed = (result: DelegationResult, framedText: string): RemoteHelperRead => {
    if (piece === undefined) return { status: "completed", memberId, framedText };
    const read = framedDelegationResultPiece(result, memberId, piece.offset, piece.maxBytes);
    if (read === undefined) return { status: "offset-past-end", memberId };
    return {
      status: "completed",
      memberId,
      framedText: read.framedText,
      ...(read.nextOffset === undefined ? {} : { nextOffset: read.nextOffset }),
    };
  };
  switch (progress.status) {
    case "unknown-request":
      return { status: "not-found" };
    case "target-unreachable":
      return { status: "unreachable", memberId };
    case "refused-by-target":
      // The member's own words stay out of the model's context.
      return { status: "refused-by-target", memberId };
    case "in-progress":
      return { status: "in-progress", memberId, state: progress.state };
    case "ended":
      return { status: "ended", memberId, state: progress.state };
    case "completed":
      return completed(progress.result, progress.framedText);
    case "already-recorded":
      return progress.framedText === undefined || progress.result === undefined
        ? { status: "ended", memberId, state: "completed" }
        : completed(progress.result, progress.framedText);
  }
}

/**
 * Holds a thread another member's agent started here below Full access to
 * that member: its helpers run on this computer or on that member, never on a
 * third one. Without it, a limited grant on this computer would reach every
 * computer that trusts this one (hard line: a remote client never exceeds what
 * the person allowed).
 */
export function heldToStartingMember(
  port: RemoteDelegationPort,
  startedBy: (
    threadId: string,
  ) => { readonly memberId: string; readonly fenced: boolean } | undefined,
): RemoteDelegationPort {
  return {
    ...port,
    start: async (input) => {
      const start = startedBy(input.parentThreadId);
      if (start?.fenced === true && start.memberId !== input.targetMemberId) {
        return {
          status: "refused",
          reason: "remote-delegation-held",
          message:
            "Another computer's agent started this thread, so its helpers run here or on that computer only.",
        };
      }
      return await port.start(input);
    },
  };
}
