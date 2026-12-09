// The receiving spoke's side of a delegation. Another member of the hub asks
// this host for a remote child run; this host decides, as for any child run,
// whether it is within what the person here granted that member and what the
// Project here allows, then starts an ordinary thread in that Project under its
// own confinement and sign-ins. Nothing arrives with the request that could
// widen what it may do. Approvals and secret questions the thread raises go to
// this host's windows and to members it lets answer; the member that started
// the thread may answer only its question that is not a secret.

import { createHash, randomUUID } from "node:crypto";
import {
  DelegationRequestId as DelegationRequestIdSchema,
  UtcTimestamp,
  decodeDelegationFollowUp,
  decodeDelegationProjectsRequest,
  decodeDelegationQuestionAnswer,
  decodeDelegationReference,
  decodeDelegationRequest,
  decodeEventActor,
  type DelegatedAuthority,
  type DelegationAccepted,
  type DelegationArtifactReference,
  type DelegationCancelAnswer,
  type DelegationChildState,
  type DelegationFollowUp,
  type DelegationFollowUpAnswer,
  type DelegationModelChoice,
  type DelegationPendingRequest,
  type DelegationQuestionAnswered,
  type DelegationRequest,
  type DelegationRequestId,
  type EventActor,
  type DelegationResult,
  type DelegationStatus,
  type HubDelegationRecordedPayload,
  type HubMemberId,
  type PeerPrincipal,
  type ProjectId,
} from "@octant/contracts";
import {
  clampDelegation,
  type AuthorizedPeer,
  type MemberLoadLevel,
  type DelegationProjectAuthority,
} from "@octant/domain";
import { Schema } from "effect";
import {
  MAX_OPEN_DELEGATIONS,
  MAX_REMEMBERED_SETTLED,
  delegationAcceptingSwitch,
  type DelegationStatePort,
  type ReceivedDelegation,
} from "./delegationStateStore";
import type { PeerRequestOutcome } from "./spokeLinkService";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeRequestId = Schema.decodeUnknownSync(DelegationRequestIdSchema);
const MAX_SUMMARY = 8_192;
const MAX_FINAL_MESSAGE = 65_536;
// The status route allows 131,072 response bytes. Together these two take 98,304
// of them, leaving the rest for the artifact references and the envelope.
const MAX_SUMMARY_BYTES = 24_576;
const MAX_FINAL_MESSAGE_BYTES = 73_728;
const NO_FINAL_MESSAGE = "The child finished without a final message.";

/** What this host's own Project, thread, and provider machinery does for a delegation. */
export interface PeerDelegationHost {
  /** Undefined when no such Project is open for delegated work here. */
  readonly projectAuthority: (projectId: ProjectId) => DelegationProjectAuthority | undefined;
  /**
   * Starts an ordinary thread in the Project at the clamped authority, under
   * this host's confinement and sign-ins, and sends the task as its first turn.
   */
  readonly startThread: (input: {
    readonly requestId: DelegationRequestId;
    readonly senderName: string;
    readonly projectId: ProjectId;
    readonly task: string;
    readonly authority: DelegatedAuthority;
    /** The model the sender asked for; absent, the host's own default for the Project. */
    readonly model?: DelegationModelChoice;
    /**
     * Whether the sender's grant names the provider profiles its work may use.
     * The full-member grant names none, so a named model runs on any provider
     * here that may run it.
     */
    readonly profilesRestricted: boolean;
    /**
     * Reads the sender's grant afresh: false once the sender left the roster or
     * its grant no longer allows this request. The host checks it before it
     * creates anything and again before any provider work runs.
     */
    readonly admissionCurrent: () => boolean;
  }) => Promise<StartedThread>;
  /** Reads the delegated turn, not whatever turn the thread has run since. */
  readonly readThread: (threadId: string, turnId: string) => Promise<ChildReading | undefined>;
  /** Interrupts the delegated turn only; a later turn on the thread is never touched. */
  readonly interrupt: (
    threadId: string,
    turnId: string,
  ) => Promise<"interrupted" | "already-finished" | "unavailable">;
  /**
   * The sender's follow-up to the delegated turn: steered into it while it
   * runs, or a new turn at the delegated level once the thread is idle.
   * Absent where the host cannot continue a thread.
   */
  readonly continueThread?: (input: {
    readonly threadId: string;
    readonly turnId: string;
    readonly message: string;
    /** The level the delegation was accepted at, which a new turn runs at and never above. */
    readonly authority: DelegatedAuthority;
    /** The sender's agent, which a steered message is recorded as. */
    readonly sender: EventActor;
    readonly admissionCurrent: () => boolean;
    /**
     * Asked only before a new turn: a started follow-up is remembered as a
     * delegation, so it is held to the same cap, while a steer joins a turn
     * that runs already and takes no room.
     */
    readonly roomForTurn: () => Promise<boolean>;
  }) => Promise<ContinuedThread>;
}

export type ContinuedThread =
  | { readonly status: "steered" }
  | { readonly status: "started"; readonly turnId: string }
  | {
      readonly status: "refused";
      readonly kind:
        | "thread-busy"
        | "thread-closed"
        | "thread-unavailable"
        | "provider-unavailable"
        | "posture-unavailable"
        | "delegation-not-granted"
        | "too-many-open-delegations"
        | "start-failed";
    };

/**
 * The words a delegated thread's running turn takes when the agent that
 * delegated it sends a follow-up. No steer source names that agent: `person`
 * would pass them off as this computer's person's, and `agent-result` is a
 * finished helper's result. So they go as host-relayed words (`agent-result`)
 * with the text itself saying whose they are: the delegating agent's, with
 * the standing of the task it sent, never a person's here.
 */
export function peerFollowUpNote(message: string): string {
  // Every angle bracket and ampersand is escaped, so no spelling of the tag
  // closes the frame and no line inside it can pass for one written here.
  const framed = message.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `A follow-up from the agent that delegated this task from another computer, not from a person at this computer and not from this host. It adds to the task you were given. Its words are inside the peer-follow-up frame, with angle brackets and ampersands escaped:\n<peer-follow-up>\n${framed}\n</peer-follow-up>`;
}

/**
 * The delegated thread's own request waiting on its person, and the answer
 * to one of its questions. Requests of the thread's own helpers stay with
 * this host. Both read only while the delegated turn is the thread's newest:
 * a question in a turn the person here started is theirs. `undescribed`
 * means a request waits that no description fits on the wire.
 */
export interface DelegatedThreadRequests {
  readonly pending: (
    threadId: string,
    turnId: string,
  ) => DelegationPendingRequest | "undescribed" | undefined;
  readonly answer: (
    threadId: string,
    turnId: string,
    questionId: string,
    answer: string,
    actor: EventActor,
  ) =>
    | "answered"
    | "request-not-found"
    | "secret-question-forbidden"
    | "question-set-withheld"
    | "invalid-answer";
}

export type StartedThread =
  | {
      readonly status: "started";
      readonly threadId: string;
      /** The turn that carries the delegated task. */
      readonly turnId: string;
    }
  | {
      readonly status: "refused";
      readonly kind:
        | "delegation-not-granted"
        | "project-unavailable"
        | "mode-unavailable"
        | "posture-unavailable"
        | "provider-unavailable"
        | "profile-not-granted"
        | "start-failed";
    };

export interface ChildReading {
  readonly state: DelegationChildState;
  readonly summary?: string;
  readonly finalMessage?: string;
  readonly artifacts: ReadonlyArray<DelegationArtifactReference>;
  readonly completedAt?: string;
}

export type DelegationRefusalKind =
  | Extract<PeerRequestOutcome, { readonly status: "refused" }>["kind"]
  | "guest-cannot-delegate"
  | "delegation-not-granted"
  | "project-mismatch"
  | "project-not-granted"
  | "project-unavailable"
  | "mode-not-granted"
  | "mode-unavailable"
  | "profile-not-granted"
  | "posture-unavailable"
  | "provider-unavailable"
  | "above-granted-authority"
  | "request-id-in-use"
  | "too-many-open-delegations"
  | "not-accepting"
  | "unknown-request"
  | "thread-unavailable"
  | "start-failed"
  | "thread-busy"
  | "thread-closed"
  | "request-not-found"
  | "secret-question-forbidden"
  | "question-set-withheld"
  | "invalid-answer"
  | "invalid";

export type DelegationRefusal = {
  readonly status: "refused";
  readonly kind: DelegationRefusalKind;
  /** The highest posture this host would run the request at, when it refused for asking above it. */
  readonly allowedPosture?: DelegatedAuthority["posture"];
};

export type DelegationReceipt = DelegationAccepted | DelegationRefusal;
export interface DelegationProjectList {
  readonly status: "listed";
  readonly accepting: boolean;
  readonly load?: MemberLoadLevel;
  readonly projects: ReadonlyArray<{
    readonly projectId: ProjectId;
    readonly name: string;
    readonly modes: ReadonlyArray<"work" | "code">;
    readonly sameRepository?: true;
  }>;
}
export type DelegationStatusReceipt =
  | ({ readonly status: "read" } & { readonly delegation: DelegationStatus })
  | DelegationRefusal;
export type DelegationCancelReceipt = DelegationCancelAnswer | DelegationRefusal;
export type DelegationFollowUpReceipt = DelegationFollowUpAnswer | DelegationRefusal;
export type DelegationAnswerReceipt = DelegationQuestionAnswered | DelegationRefusal;

export interface PeerDelegationServiceOptions {
  readonly authenticate: (input: {
    readonly header: string | null;
    readonly publicKey: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: string;
  }) => PeerRequestOutcome;
  /** The peer as this host holds it right now; undefined once it is out of the roster or has no grant. */
  readonly currentPeer: (memberId: HubMemberId) => AuthorizedPeer | undefined;
  readonly host: PeerDelegationHost;
  /** This host's active Projects by id and name, for the read-only list a peer asks for. */
  readonly projects?: () => ReadonlyArray<{ readonly projectId: ProjectId; readonly name: string }>;
  /**
   * Whether a Code Project's checkout shares a remote with the sender's
   * repository. Read only for a sender that named its remotes.
   */
  readonly sharesRepository?: (
    projectId: ProjectId,
    repositoryRemotes: ReadonlyArray<string>,
  ) => Promise<boolean>;
  readonly state: DelegationStatePort;
  /** This member's load level, reported with its list of Projects for placing work. */
  readonly load?: () => MemberLoadLevel;
  readonly record: (change: HubDelegationRecordedPayload) => void;
  readonly now: () => number;
  /** Absent where no delegated thread's request can be read or answered. */
  readonly requests?: DelegatedThreadRequests;
  readonly uuid?: () => string;
}

interface SignedRequest {
  readonly header: string | null;
  readonly publicKey: string | null;
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

function clip(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

const encodedBytes = (text: string): number => Buffer.byteLength(JSON.stringify(text)) - 2;

/**
 * Clips to a character count and then to a JSON-encoded byte budget, on a
 * character boundary. The status route's response budget is in bytes: CJK text
 * takes three per character and an emoji four, so a character cap alone can
 * overflow it and `limitResponse()` would cut the body into invalid JSON.
 */
function clipToBytes(text: string, maxLength: number, maxBytes: number): string {
  const clipped = clip(text, maxLength);
  if (encodedBytes(clipped) <= maxBytes) return clipped;
  let low = 0;
  let high = clipped.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (encodedBytes(`${clipped.slice(0, middle).trimEnd()}…`) <= maxBytes) low = middle;
    else high = middle - 1;
  }
  // Never end on half of a surrogate pair.
  const last = clipped.charCodeAt(low - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? low - 1 : low;
  return `${clipped.slice(0, end).trimEnd()}…`;
}

/** Enough to cover every resend of a lost answer; the oldest is forgotten first. */
const MAX_REMEMBERED_STEERS = 256;
/**
 * How long a settled answer is remembered for its resend. A sender resends
 * from a later tool call in its agent's turn, well inside this; after it the
 * question reads as settled, as it does after a restart.
 */
const ANSWER_RESEND_MS = 10 * 60_000;

export class PeerDelegationService {
  readonly #options: PeerDelegationServiceOptions;
  /** Starts in flight by request id, so a repeat that arrives mid-start awaits the first instead of starting a second thread. */
  readonly #starting = new Map<
    string,
    { readonly senderMemberId: string; readonly outcome: Promise<DelegationReceipt> }
  >();
  /**
   * Follow-ups already steered into a running turn, by sender and follow-up id.
   * A sender whose answer was lost resends the same id, and the turn must not
   * read the note twice. Kept in memory and bounded, since a steer leaves no
   * delegation of its own to find; after a restart a resend may steer again.
   */
  readonly #steered = new Map<string, string>();
  /**
   * Answers already recorded, by sender, delegation and question, with a
   * digest of the words and when. A sender whose reply was lost resends the
   * same answer, which is answered as the first was; other words to a settled
   * question are not a resend. Bounded in count and time.
   */
  readonly #answered = new Map<string, { readonly digest: string; readonly at: number }>();
  /**
   * Follow-ups in flight, by sender and follow-up id. A resend that arrives
   * while the first is still being steered or started (the sender's timeout
   * was shorter) awaits that outcome, so the turn never reads the note twice.
   */
  readonly #followingUp = new Map<
    string,
    { readonly requestId: string; readonly outcome: Promise<DelegationFollowUpReceipt> }
  >();

  constructor(options: PeerDelegationServiceOptions) {
    this.#options = options;
  }

  async receive(signed: SignedRequest): Promise<DelegationReceipt> {
    const authenticated = this.#options.authenticate(signed);
    if (authenticated.status === "refused") return refusal(authenticated.kind);
    const { peer, principal } = authenticated;
    // A guest runs no agents and neither sends nor receives delegated work.
    if (peer.member.role === "guest") return refusal("guest-cannot-delegate");
    let request;
    try {
      request = decodeDelegationRequest(JSON.parse(signed.body));
    } catch {
      return refusal("invalid");
    }
    const requestKey = String(request.requestId);
    const state = this.#options.state.load();
    const existing = state.received.find((entry) => String(entry.requestId) === requestKey);
    if (existing !== undefined) {
      // The same sender repeating a request gets the answer it already had; no
      // second thread starts. Another sender cannot claim or probe the id.
      return String(existing.senderMemberId) === String(principal.memberId)
        ? { status: "accepted", requestId: existing.requestId, authority: existing.authority }
        : refusal("request-id-in-use");
    }
    const inFlight = this.#starting.get(requestKey);
    if (inFlight !== undefined) {
      // A repeat mid-start (the sender's timeout was shorter than the start) gets
      // the original start's outcome, so it never sees a refusal for a child that
      // is about to exist. Another sender cannot claim or probe the id.
      return inFlight.senderMemberId === String(principal.memberId)
        ? inFlight.outcome
        : refusal("request-id-in-use");
    }

    // This member's person stopped accepting delegated work: nothing new
    // starts. Checked only for a new request id, after the replays above, so a
    // retry of a start whose acceptance was lost still gets its answer and the
    // sender keeps tracking the child that is already running.
    if (!this.accepting()) return refusal("not-accepting");
    const project = this.#options.host.projectAuthority(request.projectId);
    if (project === undefined) return refusal("project-unavailable");
    const clamp = clampDelegation({ peer, request, project });
    if (clamp.status === "refused") return refusal(clamp.kind);
    // The clamp narrows; a request that asked for more than it allows is
    // refused rather than quietly run as something else.
    if (
      clamp.authority.posture !== request.authority.posture ||
      clamp.authority.mode !== request.authority.mode
    ) {
      return { ...refusal("above-granted-authority"), allowedPosture: clamp.authority.posture };
    }

    const profiles = peer.grant.delegation?.providerProfiles;
    const profilesRestricted =
      profiles === undefined || !profiles.allowDefault || profiles.profileIds.length > 0;
    const outcome = this.#start(
      request,
      peer.member.name,
      principal,
      clamp.authority,
      profilesRestricted,
    );
    this.#starting.set(requestKey, { senderMemberId: String(principal.memberId), outcome });
    try {
      return await outcome;
    } finally {
      this.#starting.delete(requestKey);
    }
  }

  async #start(
    request: ReturnType<typeof decodeDelegationRequest>,
    senderName: string,
    principal: PeerPrincipal,
    authority: DelegatedAuthority,
    profilesRestricted: boolean,
  ): Promise<DelegationReceipt> {
    if (!(await this.#makeRoom())) return refusal("too-many-open-delegations");
    const admissionCurrent = this.#admission(request, principal, authority);
    if (!this.accepting()) return refusal("not-accepting");
    if (!admissionCurrent()) return refusal("delegation-not-granted");
    const started = await this.#options.host.startThread({
      requestId: request.requestId,
      senderName,
      projectId: request.projectId,
      task: request.task,
      authority,
      ...(request.model === undefined ? {} : { model: request.model }),
      profilesRestricted,
      admissionCurrent,
    });
    if (started.status === "refused") {
      // A host reads one admission check, so a pause while it prepared reads
      // as a lost grant there; the sender's grant is unchanged, so say why.
      return refusal(
        started.kind === "delegation-not-granted" && !this.accepting()
          ? "not-accepting"
          : started.kind,
      );
    }
    const received: ReceivedDelegation = {
      requestId: request.requestId,
      senderMemberId: principal.memberId,
      projectId: request.projectId,
      delegatedFrom: request.delegatedFrom,
      threadId: started.threadId,
      turnId: started.turnId,
      authority,
      receivedAt: decodeTimestamp(new Date(this.#options.now()).toISOString()),
    };
    const current = this.#options.state.load();
    this.#options.state.save({ ...current, received: [...current.received, received] });
    this.#options.record({
      change: "received",
      actingPrincipal: principal,
      requestId: request.requestId,
      memberId: principal.memberId,
      projectId: request.projectId,
      delegatedFrom: request.delegatedFrom,
      threadId: started.threadId,
    });
    return { status: "accepted", requestId: request.requestId, authority };
  }

  /**
   * Whether the sender may still ask this of the Project. The grant and the
   * Project are read again each time: the person here may remove or narrow
   * the sender while a start is preparing, and turning delegated work off
   * stops it too.
   */
  #admission(
    request: DelegationRequest,
    principal: PeerPrincipal,
    authority: DelegatedAuthority,
  ): () => boolean {
    return () => {
      if (!this.accepting()) return false;
      const peer = this.#options.currentPeer(principal.memberId);
      const project = this.#options.host.projectAuthority(request.projectId);
      if (peer === undefined || project === undefined) return false;
      const clamp = clampDelegation({ peer, request, project });
      return (
        clamp.status === "clamped" &&
        clamp.authority.posture === authority.posture &&
        clamp.authority.mode === authority.mode
      );
    };
  }

  /**
   * The sender's follow-up to a thread it delegated here. Only the member that
   * started the thread may send one, only while its grant still allows the
   * delegation, and only to the thread that delegation runs as. A running
   * delegated turn takes it as a note; an idle thread starts a new turn at
   * the delegated level, answered for under the follow-up's own request id.
   */
  async followUp(signed: SignedRequest): Promise<DelegationFollowUpReceipt> {
    const authenticated = this.#options.authenticate(signed);
    if (authenticated.status === "refused") return refusal(authenticated.kind);
    const { peer, principal } = authenticated;
    if (peer.member.role === "guest") return refusal("guest-cannot-delegate");
    let followUp;
    try {
      followUp = decodeDelegationFollowUp(JSON.parse(signed.body));
    } catch {
      return refusal("invalid");
    }
    // A repeat of a follow-up that already started its turn gets the same
    // answer, read before the delegation it continued: making room may have
    // forgotten that one since, and refusing the repeat would leave its turn
    // running with nothing on the sender tracking it.
    const state = this.#options.state.load();
    const existing = state.received.find(
      (entry) => String(entry.requestId) === String(followUp.followUpRequestId),
    );
    const delegation = this.#received(String(followUp.requestId), principal);
    if (existing !== undefined) {
      return String(existing.senderMemberId) === String(principal.memberId) &&
        (delegation === undefined || existing.threadId === delegation.threadId)
        ? { status: "started", requestId: existing.requestId }
        : refusal("request-id-in-use");
    }
    if (delegation === undefined) return refusal("unknown-request");
    const followUpKey = `${String(principal.memberId)}:${String(followUp.followUpRequestId)}`;
    const steeredInto = this.#steered.get(followUpKey);
    if (steeredInto !== undefined) {
      return steeredInto === String(delegation.requestId)
        ? { status: "steered", requestId: delegation.requestId }
        : refusal("request-id-in-use");
    }
    const inFlight = this.#followingUp.get(followUpKey);
    if (inFlight !== undefined) {
      return inFlight.requestId === String(delegation.requestId)
        ? inFlight.outcome
        : refusal("request-id-in-use");
    }
    const outcome = this.#continueDelegation(delegation, followUp, principal, followUpKey);
    this.#followingUp.set(followUpKey, { requestId: String(delegation.requestId), outcome });
    try {
      return await outcome;
    } finally {
      this.#followingUp.delete(followUpKey);
    }
  }

  /** Steers a follow-up into the delegated turn, or starts a new turn on a finished thread. */
  async #continueDelegation(
    delegation: ReceivedDelegation,
    followUp: DelegationFollowUp,
    principal: PeerPrincipal,
    followUpKey: string,
  ): Promise<DelegationFollowUpReceipt> {
    const continueThread = this.#options.host.continueThread;
    if (continueThread === undefined) return refusal("thread-unavailable");
    if (!this.accepting()) return refusal("not-accepting");
    const request: DelegationRequest = {
      requestId: followUp.followUpRequestId,
      projectId: delegation.projectId,
      task: followUp.message,
      authority: delegation.authority,
      delegatedFrom: delegation.delegatedFrom,
    };
    const admissionCurrent = this.#admission(request, principal, delegation.authority);
    if (!admissionCurrent()) return refusal("delegation-not-granted");
    const continued = await continueThread({
      threadId: delegation.threadId,
      turnId: delegation.turnId,
      message: followUp.message,
      authority: delegation.authority,
      sender: decodeEventActor({
        kind: "peer-agent",
        actorId: (this.#options.uuid ?? randomUUID)(),
        memberId: principal.memberId,
        threadId: delegation.delegatedFrom.threadId,
      }),
      admissionCurrent,
      roomForTurn: () => this.#makeRoom(String(delegation.requestId)),
    });
    if (continued.status === "refused") return refusal(continued.kind);
    if (continued.status === "steered") {
      if (this.#steered.size >= MAX_REMEMBERED_STEERS) {
        const oldest = this.#steered.keys().next();
        if (oldest.done !== true) this.#steered.delete(oldest.value);
      }
      this.#steered.set(followUpKey, String(delegation.requestId));
      return { status: "steered", requestId: delegation.requestId };
    }
    const current = this.#options.state.load();
    this.#options.state.save({
      ...current,
      received: [
        ...current.received,
        {
          ...delegation,
          requestId: followUp.followUpRequestId,
          turnId: continued.turnId,
          receivedAt: decodeTimestamp(new Date(this.#options.now()).toISOString()),
        },
      ],
    });
    this.#options.record({
      change: "received",
      actingPrincipal: principal,
      requestId: followUp.followUpRequestId,
      memberId: principal.memberId,
      projectId: delegation.projectId,
      delegatedFrom: delegation.delegatedFrom,
      threadId: delegation.threadId,
    });
    return { status: "started", requestId: followUp.followUpRequestId };
  }

  /**
   * The sender's agent answers the delegated thread's own pending question
   * that is not a secret, recorded as that agent on the member that sent it.
   * An approval is never a question here, so it answers `request-not-found`:
   * a permission here stays with this host's person and the members it lets
   * answer.
   */
  async answer(signed: SignedRequest): Promise<DelegationAnswerReceipt> {
    const authenticated = this.#options.authenticate(signed);
    if (authenticated.status === "refused") return refusal(authenticated.kind);
    const { peer, principal } = authenticated;
    if (peer.member.role === "guest") return refusal("guest-cannot-delegate");
    let answer;
    try {
      answer = decodeDelegationQuestionAnswer(JSON.parse(signed.body));
    } catch {
      return refusal("invalid");
    }
    const delegation = this.#received(String(answer.requestId), principal);
    if (delegation === undefined) return refusal("unknown-request");
    const answerKey = `${String(principal.memberId)}:${String(answer.requestId)}:${String(answer.questionId)}`;
    const digest = createHash("sha256").update(answer.answer).digest("hex");
    const settled = this.#answered.get(answerKey);
    if (
      settled !== undefined &&
      settled.digest === digest &&
      this.#options.now() - settled.at <= ANSWER_RESEND_MS
    )
      return { status: "answered", requestId: delegation.requestId };
    // An answer acts in the delegated thread as a follow-up does, so it meets
    // the same gates: delegated work on here, and the sender's grant still
    // covering this Project at the delegated level.
    if (!this.accepting()) return refusal("not-accepting");
    const admitted = this.#admission(
      {
        requestId: delegation.requestId,
        projectId: delegation.projectId,
        task: answer.answer,
        authority: delegation.authority,
        delegatedFrom: delegation.delegatedFrom,
      },
      principal,
      delegation.authority,
    );
    if (!admitted()) return refusal("delegation-not-granted");
    const requests = this.#options.requests;
    if (requests === undefined) return refusal("request-not-found");
    const answered = requests.answer(
      delegation.threadId,
      delegation.turnId,
      String(answer.questionId),
      answer.answer,
      decodeEventActor({
        kind: "peer-agent",
        actorId: (this.#options.uuid ?? randomUUID)(),
        memberId: principal.memberId,
        threadId: delegation.delegatedFrom.threadId,
      }),
    );
    if (answered !== "answered") return refusal(answered);
    this.#answered.delete(answerKey);
    if (this.#answered.size >= MAX_REMEMBERED_STEERS) {
      const oldest = this.#answered.keys().next();
      if (oldest.done !== true) this.#answered.delete(oldest.value);
    }
    this.#answered.set(answerKey, { digest, at: this.#options.now() });
    return { status: "answered", requestId: delegation.requestId };
  }

  /**
   * The Projects here the sender may delegate to and the modes each takes:
   * open for delegated work on this host and inside the grant this host gave
   * the sender. Names only, never a path, so a member learns where it may ask
   * and nothing about the folders behind it.
   */
  async listProjects(signed: SignedRequest): Promise<DelegationProjectList | DelegationRefusal> {
    const authenticated = this.#options.authenticate(signed);
    if (authenticated.status === "refused") return refusal(authenticated.kind);
    // An older sender sends an empty body, which reads as no remotes.
    let repositoryRemotes: ReadonlyArray<string> | undefined;
    try {
      repositoryRemotes =
        signed.body.trim() === ""
          ? undefined
          : decodeDelegationProjectsRequest(JSON.parse(signed.body)).repositoryRemotes;
    } catch {
      return refusal("invalid");
    }
    const { peer } = authenticated;
    if (peer.member.role === "guest") return refusal("guest-cannot-delegate");
    const delegation = peer.grant.delegation;
    if (delegation === undefined) return refusal("delegation-not-granted");
    const load = this.#options.load?.();
    const placement = load === undefined ? {} : { load };
    if (!this.accepting())
      return { status: "listed", projects: [], accepting: false, ...placement };
    const projects = (this.#options.projects?.() ?? []).flatMap((project) => {
      if (
        delegation.projects !== "all" &&
        !delegation.projects.some((id) => String(id) === String(project.projectId))
      ) {
        return [];
      }
      const authority = this.#options.host.projectAuthority(project.projectId);
      const modes = (authority?.modes ?? []).filter((mode) => delegation.modes.includes(mode));
      return modes.length === 0
        ? []
        : [{ projectId: project.projectId, name: listedName(project.name), modes }];
    });
    const sharesRepository = this.#options.sharesRepository;
    const marked =
      repositoryRemotes === undefined ||
      repositoryRemotes.length === 0 ||
      sharesRepository === undefined
        ? projects
        : await Promise.all(
            projects.map(async (project) =>
              project.modes.includes("code") &&
              (await sharesRepository(project.projectId, repositoryRemotes))
                ? { ...project, sameRepository: true as const }
                : project,
            ),
          );
    return {
      status: "listed",
      projects: withinListingBudget(marked),
      accepting: true,
      ...placement,
    };
  }

  /** Whether this member takes delegated work now; on unless its person turned it off. */
  accepting(): boolean {
    return delegationAcceptingSwitch(this.#options.state).read();
  }

  /**
   * The delegated turn's state. `withRequest` adds the request it waits on;
   * only the read route asks for it, since an older sender refuses a status
   * with a field it does not know.
   */
  async status(signed: SignedRequest, withRequest = false): Promise<DelegationStatusReceipt> {
    const found = this.#find(signed);
    if (found.status === "refused") return found;
    if (found.status === "starting") {
      // Told to the sender alone (see #find). A refusal here would read as "this
      // spoke never got the request" and the sender would forget a child that is
      // about to exist.
      return {
        status: "read",
        delegation: { requestId: decodeRequestId(found.requestId), state: "starting" },
      };
    }
    const reading = await this.#options.host.readThread(
      found.delegation.threadId,
      found.delegation.turnId,
    );
    if (reading === undefined) return refusal("thread-unavailable");
    const waiting =
      withRequest && (reading.state === "running" || reading.state === "waiting-for-approval")
        ? this.#options.requests?.pending(found.delegation.threadId, found.delegation.turnId)
        : undefined;
    // A request no description fits is still a person being waited on: the
    // sender reads the state alone as its person here.
    const pending = waiting === "undescribed" ? undefined : waiting;
    const delegation: DelegationStatus = {
      requestId: found.delegation.requestId,
      state: waiting === "undescribed" ? "waiting-for-approval" : reading.state,
      ...(reading.state === "completed"
        ? { result: this.#result(found.delegation, found.selfMemberId, reading) }
        : {}),
      ...(pending === undefined ? {} : { pending }),
    };
    return { status: "read", delegation };
  }

  async cancel(signed: SignedRequest): Promise<DelegationCancelReceipt> {
    const looked = this.#find(signed);
    if (looked.status === "refused") return looked;
    let found = looked;
    if (looked.status === "starting") {
      // A cancel that overtakes the start waits for it: otherwise the child
      // would start after the sender asked for it to stop, and run on.
      const started = await looked.outcome;
      if (started.status === "refused") return refusal("unknown-request");
      const delegation = this.#received(looked.requestId, looked.principal);
      if (delegation === undefined) return refusal("unknown-request");
      found = { ...looked, status: "found", delegation };
    }
    if (found.status !== "found") return refusal("unknown-request");
    const outcome = await this.#options.host.interrupt(
      found.delegation.threadId,
      found.delegation.turnId,
    );
    if (outcome === "unavailable") return refusal("thread-unavailable");
    if (outcome === "interrupted") {
      this.#options.record({
        change: "cancel-requested",
        actingPrincipal: found.principal,
        requestId: found.delegation.requestId,
        memberId: found.principal.memberId,
        threadId: found.delegation.threadId,
      });
    }
    if (outcome === "interrupted")
      return { status: "cancelled", requestId: found.delegation.requestId };
    // A cancel sent again, its first answer lost, finds the turn it already
    // stopped: answered as the first was, with nothing interrupted twice.
    const reading = await this.#options.host.readThread(
      found.delegation.threadId,
      found.delegation.turnId,
    );
    return {
      status: reading?.state === "cancelled" ? "cancelled" : "already-finished",
      requestId: found.delegation.requestId,
    };
  }

  /**
   * Past the settled cap, forgets the oldest delegations whose thread has
   * ended, never one still running or waiting on approval, and says whether
   * another may be admitted. A received entry has no state of its own, so the
   * thread is asked; this runs only when the host already holds a full cap.
   * The delegation a follow-up continues is never forgotten for its own turn:
   * its sender reads, cancels and resends that follow-up under its id.
   */
  async #makeRoom(keep?: string): Promise<boolean> {
    const held = this.#options.state.load().received;
    if (held.length < MAX_REMEMBERED_SETTLED) return true;
    const ended = new Set<string>();
    for (const entry of held) {
      if (held.length - ended.size < MAX_REMEMBERED_SETTLED) break;
      if (String(entry.requestId) === keep) continue;
      const reading = await this.#options.host.readThread(entry.threadId, entry.turnId);
      if (
        reading !== undefined &&
        (reading.state === "completed" ||
          reading.state === "failed" ||
          reading.state === "cancelled")
      ) {
        ended.add(String(entry.requestId));
      }
    }
    const current = this.#options.state.load();
    const remaining = current.received.filter((entry) => !ended.has(String(entry.requestId)));
    if (ended.size > 0) this.#options.state.save({ ...current, received: remaining });
    return remaining.length < MAX_OPEN_DELEGATIONS;
  }

  #received(requestId: string, principal: PeerPrincipal): ReceivedDelegation | undefined {
    return this.#options.state
      .load()
      .received.find(
        (entry) =>
          String(entry.requestId) === requestId &&
          String(entry.senderMemberId) === String(principal.memberId),
      );
  }

  /**
   * A delegation is read or cancelled only by the member that sent it. One still
   * starting is reported as such to that member alone, so a cancel can wait for it.
   */
  #find(signed: SignedRequest):
    | DelegationRefusal
    | {
        readonly status: "found";
        readonly delegation: ReceivedDelegation;
        readonly principal: PeerPrincipal;
        readonly selfMemberId: HubMemberId;
      }
    | {
        readonly status: "starting";
        readonly requestId: string;
        readonly outcome: Promise<DelegationReceipt>;
        readonly principal: PeerPrincipal;
        readonly selfMemberId: HubMemberId;
      } {
    const authenticated = this.#options.authenticate(signed);
    if (authenticated.status === "refused") return refusal(authenticated.kind);
    let reference;
    try {
      reference = decodeDelegationReference(JSON.parse(signed.body));
    } catch {
      return refusal("invalid");
    }
    const requestId = String(reference.requestId);
    const delegation = this.#received(requestId, authenticated.principal);
    if (delegation === undefined) {
      const inFlight = this.#starting.get(requestId);
      if (
        inFlight === undefined ||
        inFlight.senderMemberId !== String(authenticated.principal.memberId)
      ) {
        return refusal("unknown-request");
      }
      return {
        status: "starting",
        requestId,
        outcome: inFlight.outcome,
        principal: authenticated.principal,
        selfMemberId: authenticated.selfMemberId,
      };
    }
    return {
      status: "found",
      delegation,
      principal: authenticated.principal,
      selfMemberId: authenticated.selfMemberId,
    };
  }

  #result(
    delegation: ReceivedDelegation,
    selfMemberId: HubMemberId,
    reading: ChildReading,
  ): DelegationResult {
    const finalMessage = clipToBytes(
      reading.finalMessage?.trim() || NO_FINAL_MESSAGE,
      MAX_FINAL_MESSAGE,
      MAX_FINAL_MESSAGE_BYTES,
    );
    return {
      requestId: delegation.requestId,
      summary: clipToBytes(reading.summary?.trim() || finalMessage, MAX_SUMMARY, MAX_SUMMARY_BYTES),
      finalMessage,
      artifacts: reading.artifacts,
      provenance: {
        memberId: selfMemberId,
        projectId: delegation.projectId,
        completedAt: decodeTimestamp(
          reading.completedAt ?? new Date(this.#options.now()).toISOString(),
        ),
      },
    };
  }
}

function refusal(kind: DelegationRefusalKind): DelegationRefusal {
  return { status: "refused", kind };
}

// The asker decodes a listing whole and drops the member when any part breaks
// the contract (a name over 200 characters, more than 500 entries) or the
// reply is cut at the route's 131,072-byte budget, so one long local name
// would hide every Project here. The listing is bounded where it is made.
const LISTED_NAME_MAX = 200;
const LISTED_PROJECTS_MAX = 500;
const LISTING_BYTES_MAX = 120_000;

// The wire limit counts UTF-16 code units, as `String.length` does, so an
// emoji counts twice; a cut never leaves half of a surrogate pair behind.
function listedName(name: string): string {
  if (name.length <= LISTED_NAME_MAX) return name;
  const prefix = name.slice(0, LISTED_NAME_MAX - 1).replace(/[\uD800-\uDBFF]$/, "");
  return `${prefix}…`;
}

function withinListingBudget<T>(projects: ReadonlyArray<T>): ReadonlyArray<T> {
  const kept: T[] = [];
  let bytes = 64;
  for (const project of projects.slice(0, LISTED_PROJECTS_MAX)) {
    bytes += Buffer.byteLength(JSON.stringify(project)) + 1;
    if (bytes > LISTING_BYTES_MAX) break;
    kept.push(project);
  }
  return kept;
}
