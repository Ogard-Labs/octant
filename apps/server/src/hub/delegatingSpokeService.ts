// The delegating spoke's side. Given a parent thread, a target member, a
// Project there, and a task, this host first checks its own rules (the parent
// thread's mode and authority, that helpers are allowed, that the target is a
// full member in the roster it holds), then sends the target a signed request.
// It tracks the remote child by reading its state from the target, and when the
// child completes it records the result here as external content with
// provenance. Nothing the target returns is an instruction on this host: the
// text reaches the parent thread framed as data, and the thread is marked as
// having read outside content.

import { randomUUID } from "node:crypto";
import {
  decodeDelegationProjectListing,
  type DelegationProjectListing,
  type DelegationProjectsRequest,
  DelegationRequestId as DelegationRequestIdSchema,
  UtcTimestamp,
  WorkThreadId as WorkThreadIdSchema,
  decodeCodeThreadId,
  decodeDelegationAccepted,
  decodeDelegationCancelAnswer,
  decodeDelegationFollowUpAnswer,
  decodeDelegationQuestionAnswered,
  decodeDelegationStatus,
  type DelegationPendingRequest,
  type DelegatedAuthority,
  type DelegationRequest,
  type DelegationRequestId,
  type DelegationResult,
  type DelegationStartCommand,
  type HubDelegationRecordedPayload,
  type PeerDelegationMode,
  PeerDelegationPosture,
  type RosterMember,
} from "@octant/contracts";
import { delegationPostureWithin, remoteWithoutCredentials } from "@octant/domain";
import { Schema } from "effect";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import {
  MAX_OPEN_DELEGATIONS,
  openSentCount,
  type DelegationStatePort,
  type OwedCancel,
  type SentDelegation,
} from "./delegationStateStore";
import { FRESHNESS_WINDOW_MS, HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "./hubLink";
import { listenerPinFromDigest } from "./hubCrypto";
import type { HubHostIdentity } from "./hubService";
import { memberOrigin } from "./memberOrigin";
import type { HubTransport } from "./pinnedHubTransport";
import { PEER_DELEGATION_ROUTES } from "./peerDelegationRoutes";
import type { MemberTarget } from "./spokeLinkService";

const decodeRequestId = Schema.decodeUnknownSync(DelegationRequestIdSchema);
const decodeWorkThreadId = Schema.decodeUnknownSync(WorkThreadIdSchema);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
/** The roster roles that run agents and so receive delegated work. */
const DELEGATION_TARGET_ROLES: ReadonlyArray<RosterMember["role"]> = ["spoke", "standby-hub"];
/**
 * How long a request whose answer was lost may still be on its way to the
 * target: its signature is accepted for the freshness window on either side of
 * the time it was signed. Past this, a target that does not know it never will.
 */
const UNCONFIRMED_REQUEST_MS = 2 * FRESHNESS_WINDOW_MS;
/** How long a host keeps asking for a cancellation it still owes after the thread was erased. */
const OWED_CANCEL_LIFETIME_MS = 24 * 60 * 60 * 1_000;

/** This host's own rules for a parent thread, judged where the thread lives. */
export interface DelegatingParentPort {
  readonly check: (input: {
    readonly mode: PeerDelegationMode;
    readonly threadId: string;
    readonly windowId: string;
  }) => ParentCheck;
  /**
   * Marks the parent thread as having read outside content. The host journals
   * the mark; the result text is never stored by it.
   */
  readonly ingest: (input: {
    readonly threadId: string;
    readonly sourceLabel: string;
    readonly contentReference: string;
    readonly correlationId: string;
  }) => "recorded" | "already-recorded" | "refused";
}

export type ParentCheck =
  | {
      readonly status: "allowed";
      /** The highest posture the parent thread itself runs at; a child never exceeds it. */
      readonly ceiling: PeerDelegationPosture;
    }
  | {
      readonly status: "refused";
      readonly kind:
        | "parent-unavailable"
        | "parent-mode-mismatch"
        | "subagents-off"
        | "subagents-not-allowed"
        | "parent-tainted"
        | "session-paused";
    };

export interface DelegatingSpokeOptions {
  readonly state: DelegationStatePort;
  readonly identity: () => HubHostIdentity;
  readonly target: (memberId: string) => MemberTarget;
  /** The roster members this host accepted, whom it may ask for their Projects. */
  readonly members?: () => ReadonlyArray<string>;
  readonly transport: HubTransport;
  readonly parent: DelegatingParentPort;
  readonly record: (change: HubDelegationRecordedPayload) => void;
  /**
   * Told when a helper's result is recorded, or the helper failed, so the
   * parent thread can be given a delivery turn for it.
   */
  readonly onResultOwed?: (parentThreadId: string) => void;
  readonly uuid?: () => string;
  readonly now: () => number;
}

/** A result, or a failed helper's notice, still owed its parent thread a delivery turn. */
export type OwedDelegationResult =
  | {
      readonly requestId: DelegationRequestId;
      readonly memberId: string;
      readonly parent: SentDelegation["parent"];
      readonly outcome: "completed";
      readonly result: DelegationResult;
    }
  | {
      readonly requestId: DelegationRequestId;
      readonly memberId: string;
      readonly parent: SentDelegation["parent"];
      readonly outcome: "failed";
    };

/** One member's answer to which of its Projects this host may delegate to. */
export interface DelegationTargetListing {
  readonly memberId: string;
  readonly name: string;
  /** False when the member did not answer just now; nothing is queued for it. */
  readonly reachable: boolean;
  readonly projects: DelegationProjectListing["projects"];
  /** False when that member's person stopped accepting delegated work. */
  readonly accepting?: boolean;
  readonly load?: NonNullable<DelegationProjectListing["load"]>;
}

export type DelegateOutcome =
  | {
      readonly status: "delegated";
      readonly requestId: DelegationRequestId;
      readonly authority: DelegatedAuthority;
    }
  /**
   * The target's answer was lost, so it may already run the child. The request
   * stays on file under this id; a later read or cancel settles it.
   */
  | { readonly status: "pending-acceptance"; readonly requestId: DelegationRequestId }
  | {
      readonly status: "refused";
      readonly kind:
        | Extract<ParentCheck, { readonly status: "refused" }>["kind"]
        | Extract<MemberTarget, { readonly status: "refused" }>["kind"]
        | "target-not-a-full-member"
        | "target-has-no-listener"
        | "mode-differs-from-parent"
        | "authority-above-parent"
        | "target-unreachable"
        | "target-answer-invalid"
        | "too-many-open-delegations";
    }
  | {
      readonly status: "refused-by-target";
      readonly httpStatus: number;
      readonly reason: string;
      /** The level the target would take, when it refused one above its grant. */
      readonly allowedPosture?: PeerDelegationPosture;
    };

/** The result of a delegation as the parent thread receives it: data, framed and marked. */
export interface RecordedDelegationResult {
  readonly requestId: DelegationRequestId;
  readonly result: DelegationResult;
  /** The text the parent thread's context holds, inside a data frame. */
  readonly framedText: string;
}

export type DelegationProgress =
  | { readonly status: "unknown-request" }
  | { readonly status: "target-unreachable" }
  | { readonly status: "refused-by-target"; readonly httpStatus: number; readonly reason: string }
  | {
      readonly status: "in-progress";
      readonly requestId: DelegationRequestId;
      readonly state: SentDelegation["state"];
      /** What the child waits on its person for, as its member last reported it. */
      readonly pending?: DelegationPendingRequest;
    }
  | {
      readonly status: "ended";
      readonly requestId: DelegationRequestId;
      readonly state: "failed" | "cancelled";
    }
  | ({ readonly status: "completed" } & RecordedDelegationResult)
  | {
      readonly status: "already-recorded";
      readonly requestId: DelegationRequestId;
      /** Kept with the delegation, so every later read hands the result on again. */
      readonly result?: DelegationResult;
      readonly framedText?: string;
    };

/** Why a follow-up or an answer did not reach the member. */
type RemoteControlRefusal =
  | { readonly status: "unknown-request" }
  | { readonly status: "target-unreachable" }
  /** The member runs a build without this route. */
  | { readonly status: "remote-unsupported" }
  | { readonly status: "refused-by-target"; readonly httpStatus: number; readonly reason: string };

export type DelegationFollowUpOutcome =
  | RemoteControlRefusal
  /** The member has not accepted the request yet, so there is no thread to follow up. */
  | { readonly status: "not-started" }
  | { readonly status: "too-many-open-delegations" }
  /** This host's rules for the parent thread, judged now, refuse it as they would a new delegation. */
  | {
      readonly status: "refused";
      readonly kind:
        | Extract<ParentCheck, { readonly status: "refused" }>["kind"]
        | "authority-above-parent";
    }
  | { readonly status: "steered"; readonly requestId: DelegationRequestId }
  /** A new turn started; its result reports back under this new request id. */
  | { readonly status: "started"; readonly requestId: DelegationRequestId };

export type DelegationAnswerOutcome =
  | RemoteControlRefusal
  | { readonly status: "answered"; readonly requestId: DelegationRequestId };

export type DelegationCancellation =
  | { readonly status: "unknown-request" }
  | { readonly status: "target-unreachable" }
  /**
   * The member does not know a request still awaiting acceptance yet, so the
   * cancel is not answered: it stays owed and the poll sends it again.
   */
  | { readonly status: "cancel-owed"; readonly requestId: DelegationRequestId }
  | { readonly status: "refused-by-target"; readonly httpStatus: number; readonly reason: string }
  | { readonly status: "cancelled" | "already-finished"; readonly requestId: DelegationRequestId };

export class DelegatingSpokeService {
  readonly #options: DelegatingSpokeOptions;
  #openPass: Promise<void> | undefined;
  /**
   * What each open child waits on its person for, as its member last said.
   * Kept in memory only: the next read after a restart asks the member again.
   */
  readonly #pending = new Map<string, DelegationPendingRequest>();

  constructor(options: DelegatingSpokeOptions) {
    this.#options = options;
  }

  /** What an open child waits on its person for, as its member last reported it. */
  pendingFor(requestId: string): DelegationPendingRequest | undefined {
    return this.#pending.get(requestId);
  }

  /**
   * Marks the parent as reading a remote helper's question, which is that
   * member's words, before any of it is handed on. Asked on every hand-on: the
   * host records a question already marked only once, and marks it again
   * after its person cleared the mark.
   */
  markParentForQuestion(requestId: string): boolean {
    const sent = this.#find(requestId);
    const pending = this.#pending.get(requestId);
    if (sent === undefined || pending === undefined) return false;
    return (
      this.#options.parent.ingest({
        threadId: sent.parent.threadId,
        sourceLabel: peerSourceLabel(String(sent.targetMemberId)),
        contentReference: `delegation-question:${String(pending.requestId)}`,
        correlationId: (this.#options.uuid ?? randomUUID)(),
      }) !== "refused"
    );
  }

  /** Every delegation this host sent for a parent thread, newest last. */
  listForParent(threadId: string): ReadonlyArray<SentDelegation> {
    return this.#options.state.load().sent.filter((entry) => entry.parent.threadId === threadId);
  }

  /** The parent thread a sent delegation belongs to, so a caller can be authorized against it. */
  parentThreadOf(requestId: string): string | undefined {
    return this.#find(requestId)?.parent.threadId;
  }

  /**
   * Results and failed helpers no delivery turn, `wait` or refusal settled yet,
   * oldest first; for one parent thread, or every one when none is named. A
   * cancelled helper owes nothing: only a person stopping the parent's turn
   * cancels one.
   */
  owedResults(parentThreadId?: string): ReadonlyArray<OwedDelegationResult> {
    return this.#options.state.load().sent.flatMap((entry): ReadonlyArray<OwedDelegationResult> => {
      if (parentThreadId !== undefined && entry.parent.threadId !== parentThreadId) return [];
      if (entry.resultDelivery !== undefined) return [];
      const owed = {
        requestId: entry.requestId,
        memberId: String(entry.targetMemberId),
        parent: entry.parent,
      };
      if (entry.resultRecorded === true && entry.result !== undefined) {
        return [{ ...owed, outcome: "completed", result: entry.result }];
      }
      return entry.state === "failed" ? [{ ...owed, outcome: "failed" }] : [];
    });
  }

  /**
   * Settles how a result reached its parent. It is written only when nothing
   * settled it yet, so a `wait` and a delivery turn racing for one result never
   * both claim it; the answer says whether this call settled it.
   */
  settleResultDelivery(
    requestId: string,
    outcome: NonNullable<SentDelegation["resultDelivery"]>,
  ): boolean {
    const sent = this.#find(requestId);
    if (sent === undefined || sent.resultDelivery !== undefined) return false;
    this.#update(sent.requestId, { resultDelivery: outcome });
    if (outcome !== "failed") {
      this.#options.record({
        change: outcome === "delivered" ? "result-delivered" : "result-collected",
        actingPrincipal: { kind: "local-window" },
        requestId: sent.requestId,
        memberId: sent.targetMemberId,
        projectId: sent.projectId,
      });
    }
    return true;
  }

  /**
   * Whether every named request is one this parent thread sent that still owes
   * its result a delivery. A delivery turn naming anything else is refused.
   */
  resultsOwed(parentThreadId: string, requestIds: ReadonlyArray<string>): boolean {
    const owed = new Set(this.owedResults(parentThreadId).map((entry) => String(entry.requestId)));
    return requestIds.length > 0 && requestIds.every((requestId) => owed.has(requestId));
  }

  /**
   * Claims the named results for the delivery turn about to be journaled: the
   * parent is marked as having read each result. All or none: a result `wait`
   * took meanwhile, or a mark that cannot be written, claims nothing and the
   * turn is refused. Nothing is settled here; the caller settles each result as
   * delivered once the turn is journaled, so a turn that never lands leaves
   * every result owed.
   */
  claimResultDelivery(parentThreadId: string, requestIds: ReadonlyArray<string>): boolean {
    if (!this.resultsOwed(parentThreadId, requestIds)) return false;
    const named = new Set(requestIds);
    const claimed = this.owedResults(parentThreadId).filter((entry) =>
      named.has(String(entry.requestId)),
    );
    for (const entry of claimed) {
      // A failed helper's notice carries none of the member's words.
      if (entry.outcome !== "completed") continue;
      const sent = this.#find(String(entry.requestId));
      if (sent === undefined || this.#markParent(sent) === "refused") return false;
    }
    return true;
  }

  /** The level a parent thread runs at now, which its helpers take unless they name one. */
  parentLevel(input: {
    readonly mode: PeerDelegationMode;
    readonly threadId: string;
    readonly windowId: string;
  }): PeerDelegationPosture | undefined {
    const parent = this.#options.parent.check(input);
    return parent.status === "allowed" ? parent.ceiling : undefined;
  }

  async delegate(
    command: DelegationStartCommand,
    context: { readonly windowId: string },
  ): Promise<DelegateOutcome> {
    const parent = this.#options.parent.check({
      mode: command.parent.mode,
      threadId: command.parent.threadId,
      windowId: context.windowId,
    });
    if (parent.status === "refused") return { status: "refused", kind: parent.kind };
    // A child is equal or narrower than its parent: the same mode (Work never
    // becomes Code) and a posture the parent itself runs at.
    if (command.authority.mode !== command.parent.mode) {
      return { status: "refused", kind: "mode-differs-from-parent" };
    }
    if (!delegationPostureWithin(command.authority.posture, parent.ceiling)) {
      return { status: "refused", kind: "authority-above-parent" };
    }
    const target = this.#options.target(String(command.targetMemberId));
    if (target.status === "refused") return { status: "refused", kind: target.kind };
    if (!DELEGATION_TARGET_ROLES.includes(target.member.role)) {
      return { status: "refused", kind: "target-not-a-full-member" };
    }
    const origin = memberOrigin(target.member);
    if (origin === undefined) return { status: "refused", kind: "target-has-no-listener" };

    // A retry of a start still awaiting acceptance resends under the same id,
    // which the target answers idempotently, so it never runs a second child.
    const pendingRequest = this.#options.state.load().sent.find(
      // A pending follow-up is never a start, even with the same words.
      (entry) => entry.followUpOf === undefined && isSameStart(entry, command),
    );
    const requestId =
      pendingRequest?.requestId ?? decodeRequestId((this.#options.uuid ?? randomUUID)());
    const request: DelegationRequest = {
      requestId,
      projectId: command.projectId,
      task: command.task,
      authority: command.authority,
      delegatedFrom: delegatedFromParent(command.parent, target.self),
      ...(command.model === undefined ? {} : { model: command.model }),
    };
    // The target may start the child and then fail to tell this host (a lost
    // answer, the 8-second timeout). The request is on file before it leaves,
    // so such a child can always be read and cancelled by its id.
    const sentAt = decodeTimestamp(new Date(this.#options.now()).toISOString());
    if (pendingRequest !== undefined) {
      // The resend carries a fresh signature, so the window for its arrival restarts.
      this.#update(requestId, { sentAt });
    } else {
      const current = this.#options.state.load();
      // An open delegation is never forgotten to make room for another.
      if (openSentCount(current) >= MAX_OPEN_DELEGATIONS) {
        return { status: "refused", kind: "too-many-open-delegations" };
      }
      this.#options.state.save({
        ...current,
        sent: [
          ...current.sent,
          {
            requestId,
            targetMemberId: command.targetMemberId,
            projectId: command.projectId,
            parent: command.parent,
            authority: command.authority,
            ...(command.model === undefined ? {} : { model: command.model }),
            state: "awaiting-acceptance",
            task: command.task,
            sentAt,
          },
        ],
      });
    }
    const pending: DelegateOutcome = { status: "pending-acceptance", requestId };
    const answer = await this.#send(target, origin, PEER_DELEGATION_ROUTES.create, request);
    if (answer.status === "unreachable") return pending;
    if (!answer.response.ok) {
      const refusal = await refusalOf(answer.response);
      // A body that is not the target's own refusal (a proxy's error page) does
      // not say the target declined.
      if (refusal.reason === "unreadable") return pending;
      // Only this host's own earlier send can hold the id, so the target is
      // still starting that child; it may yet be accepted.
      if (refusal.reason === "request-id-in-use") return pending;
      this.#remove(requestId);
      return { status: "refused-by-target", ...refusal };
    }
    let accepted;
    try {
      accepted = decodeDelegationAccepted(await answer.response.json());
    } catch {
      return pending;
    }
    if (String(accepted.requestId) !== String(requestId)) return pending;
    this.#update(requestId, { state: "running", authority: accepted.authority });
    this.#options.record({
      change: "sent",
      actingPrincipal: { kind: "local-window" },
      requestId,
      memberId: command.targetMemberId,
      projectId: command.projectId,
      delegatedFrom: request.delegatedFrom,
    });
    return { status: "delegated", requestId, authority: accepted.authority };
  }

  /**
   * Erasing a parent thread erases what it delegated, a kept result included.
   * A cancel that got no definite answer is the one thing kept, as a record of
   * the request and its target alone, so the child is still stopped later.
   */
  forgetParent(threadId: string): void {
    const current = this.#options.state.load();
    const kept = current.sent.filter((entry) => entry.parent.threadId !== threadId);
    if (kept.length === current.sent.length) return;
    const owedSince = decodeTimestamp(new Date(this.#options.now()).toISOString());
    const owed = current.sent
      .filter(
        (entry) =>
          entry.parent.threadId === threadId &&
          entry.cancelRequested === true &&
          entry.resultRecorded !== true &&
          entry.state !== "failed" &&
          entry.state !== "cancelled",
      )
      .map((entry) => ({
        requestId: entry.requestId,
        targetMemberId: entry.targetMemberId,
        sentAt: entry.sentAt,
        owedSince,
      }));
    this.#options.state.save({
      ...current,
      sent: kept,
      ...(owed.length === 0 && current.owedCancels === undefined
        ? {}
        : { owedCancels: [...(current.owedCancels ?? []), ...owed] }),
    });
  }

  /** Reads the remote child's state from its spoke and, once it completed, records its result here. */
  async refresh(requestId: string): Promise<DelegationProgress> {
    const sent = this.#find(requestId);
    if (sent === undefined) return { status: "unknown-request" };
    if (sent.resultRecorded === true) {
      // A person may have cleared the parent's mark since the result was kept,
      // so handing the text on again marks the parent again, or hands on nothing.
      if (sent.result !== undefined && this.#markParent(sent) === "refused") {
        return { status: "target-unreachable" };
      }
      return {
        status: "already-recorded",
        requestId: sent.requestId,
        ...(sent.result === undefined
          ? {}
          : {
              result: sent.result,
              framedText: frameResult(sent.result, String(sent.targetMemberId)).text,
            }),
      };
    }
    if (sent.state === "failed" || sent.state === "cancelled") {
      return { status: "ended", requestId: sent.requestId, state: sent.state };
    }
    const target = this.#options.target(String(sent.targetMemberId));
    const origin = target.status === "member" ? memberOrigin(target.member) : undefined;
    if (target.status !== "member" || origin === undefined) {
      return { status: "target-unreachable" };
    }
    const reference = { requestId: sent.requestId };
    let answer = await this.#send(target, origin, PEER_DELEGATION_ROUTES.read, reference);
    // A member on an older build serves only the status route, whose answer
    // never names a pending request; an older sender's strict decode would
    // refuse one, so the two routes stay apart.
    if (
      answer.status === "answered" &&
      (answer.response.status === 404 || answer.response.status === 405) &&
      (await refusalOf(answer.response.clone())).reason !== "unknown-request"
    )
      answer = await this.#send(target, origin, PEER_DELEGATION_ROUTES.status, reference);
    if (answer.status === "unreachable") return { status: "target-unreachable" };
    if (!answer.response.ok) {
      const refusal = await refusalOf(answer.response);
      if (sent.state === "awaiting-acceptance" && refusal.reason === "unknown-request") {
        // The target has no such request. It may still arrive until its
        // signature goes stale; after that it never will, and nothing runs.
        if (this.#options.now() - Date.parse(sent.sentAt) <= UNCONFIRMED_REQUEST_MS) {
          return { status: "in-progress", requestId: sent.requestId, state: sent.state };
        }
        this.#remove(sent.requestId);
        return { status: "unknown-request" };
      }
      return { status: "refused-by-target", ...refusal };
    }
    let status;
    try {
      status = decodeDelegationStatus(await answer.response.json());
    } catch {
      return { status: "target-unreachable" };
    }
    if (String(status.requestId) !== String(sent.requestId)) {
      return { status: "target-unreachable" };
    }
    if (status.state === "starting") {
      // The target has the request and is still starting the child; the record
      // stays as it is until a later read finds it running.
      return { status: "in-progress", requestId: sent.requestId, state: sent.state };
    }
    if (sent.state === "awaiting-acceptance") {
      // The target does run the child: the lost answer was an acceptance.
      this.#update(sent.requestId, { state: status.state });
      this.#options.record({
        change: "sent",
        actingPrincipal: { kind: "local-window" },
        requestId: sent.requestId,
        memberId: sent.targetMemberId,
        projectId: sent.projectId,
        delegatedFrom: delegatedFromParent(sent.parent, target.self),
      });
    }
    if (status.pending === undefined) {
      this.#pending.delete(String(sent.requestId));
    } else this.#pending.set(String(sent.requestId), status.pending);
    if (status.state !== "completed" || status.result === undefined) {
      this.#update(sent.requestId, { state: status.state });
      if (status.state === "failed") this.#options.onResultOwed?.(sent.parent.threadId);
      return status.state === "failed" || status.state === "cancelled"
        ? { status: "ended", requestId: sent.requestId, state: status.state }
        : {
            status: "in-progress",
            requestId: sent.requestId,
            state: status.state,
            ...(status.pending === undefined ? {} : { pending: status.pending }),
          };
    }
    return this.#recordResult(sent, status.result, target.member);
  }

  /**
   * Reads every delegation that has not ended; a host runs this on a timer so
   * results arrive unasked. A pass can outlast the timer's period (each signed
   * request waits up to eight seconds on an unreachable target), so a call made
   * during a pass joins it instead of starting a parallel one.
   */
  trackOpen(): Promise<void> {
    this.#openPass ??= this.#trackOpenPass().finally(() => {
      this.#openPass = undefined;
    });
    return this.#openPass;
  }

  async #trackOpenPass(): Promise<void> {
    for (const entry of this.#options.state.load().sent) {
      if (entry.resultRecorded === true) continue;
      if (entry.state === "failed" || entry.state === "cancelled") continue;
      if (entry.cancelRequested === true) {
        await this.cancel(String(entry.requestId)).catch(() => undefined);
      }
      await this.refresh(String(entry.requestId)).catch(() => undefined);
    }
    for (const owed of this.#options.state.load().owedCancels ?? []) {
      await this.#settleOwedCancel(owed).catch(() => undefined);
    }
  }

  /**
   * Sends a cancellation left behind by an erased parent thread. It is settled
   * when the target answers it, says it never knew the request once that
   * request's signature could no longer be accepted, or the day is up.
   */
  async #settleOwedCancel(owed: OwedCancel): Promise<void> {
    const now = this.#options.now();
    if (now - Date.parse(owed.owedSince) > OWED_CANCEL_LIFETIME_MS) {
      this.#settle(owed);
      return;
    }
    const target = this.#options.target(String(owed.targetMemberId));
    const origin = target.status === "member" ? memberOrigin(target.member) : undefined;
    if (target.status !== "member" || origin === undefined) return;
    const answer = await this.#send(target, origin, PEER_DELEGATION_ROUTES.cancel, {
      requestId: owed.requestId,
    });
    if (answer.status === "unreachable") return;
    if (!answer.response.ok) {
      const refusal = await refusalOf(answer.response);
      if (!isDefiniteAnswer(refusal)) return;
      if (
        refusal.reason === "unknown-request" &&
        now - Date.parse(owed.sentAt) > UNCONFIRMED_REQUEST_MS
      ) {
        this.#settle(owed);
      }
      return;
    }
    let cancelled;
    try {
      cancelled = decodeDelegationCancelAnswer(await answer.response.json());
    } catch {
      return;
    }
    this.#settle(owed);
    if (cancelled.status === "cancelled") {
      this.#options.record({
        change: "cancel-sent",
        actingPrincipal: { kind: "local-window" },
        requestId: owed.requestId,
        memberId: owed.targetMemberId,
      });
    }
  }

  #settle(owed: OwedCancel): void {
    const current = this.#options.state.load();
    this.#options.state.save({
      ...current,
      owedCancels: (current.owedCancels ?? []).filter(
        (entry) => String(entry.requestId) !== String(owed.requestId),
      ),
    });
  }

  /** Asks the target to interrupt one remote child. */
  async cancel(requestId: string): Promise<DelegationCancellation> {
    const sent = this.#find(requestId);
    if (sent === undefined) return { status: "unknown-request" };
    const target = this.#options.target(String(sent.targetMemberId));
    const origin = target.status === "member" ? memberOrigin(target.member) : undefined;
    if (target.status !== "member" || origin === undefined) {
      this.#update(sent.requestId, { cancelRequested: true });
      return { status: "target-unreachable" };
    }
    const answer = await this.#send(target, origin, PEER_DELEGATION_ROUTES.cancel, {
      requestId: sent.requestId,
    });
    if (answer.status === "unreachable") {
      this.#update(sent.requestId, { cancelRequested: true });
      return { status: "target-unreachable" };
    }
    if (!answer.response.ok) {
      const refusal = await refusalOf(answer.response);
      if (!isDefiniteAnswer(refusal)) {
        this.#update(sent.requestId, { cancelRequested: true });
        return { status: "target-unreachable" };
      }
      // The target may not have finished starting a request this host sent, so
      // "unknown" is not yet an answer: the poll asks again.
      if (sent.state === "awaiting-acceptance" && refusal.reason === "unknown-request") {
        this.#update(sent.requestId, { cancelRequested: true });
        return { status: "cancel-owed", requestId: sent.requestId };
      }
      return { status: "refused-by-target", ...refusal };
    }
    let cancelled;
    try {
      cancelled = decodeDelegationCancelAnswer(await answer.response.json());
    } catch {
      this.#update(sent.requestId, { cancelRequested: true });
      return { status: "target-unreachable" };
    }
    if (cancelled.status === "cancelled") {
      this.#update(sent.requestId, { state: "cancelled" });
      this.#options.record({
        change: "cancel-sent",
        actingPrincipal: { kind: "local-window" },
        requestId: sent.requestId,
        memberId: sent.targetMemberId,
      });
    }
    return { status: cancelled.status, requestId: sent.requestId };
  }

  /**
   * Sends the remote child a follow-up from its parent's agent. The member
   * steers it into the child's running turn, or starts a new turn whose
   * result reports back under a new request id, kept here as a delegation of
   * its own. The new id is kept before it is sent, as a delegation's is: if
   * the answer is lost the member may already run that turn, so the poll
   * finds it by that id, and the same follow-up sent again reuses it.
   *
   * A steer or a new turn is work the parent sends, so the parent passes the
   * rules a new delegation passes, judged now: a parent since paused, lowered,
   * or barred from helpers sends none, and the helper's turn never runs above
   * what the parent holds now.
   */
  async followUp(
    requestId: string,
    message: string,
    context: { readonly windowId: string },
  ): Promise<DelegationFollowUpOutcome> {
    const sent = this.#find(requestId);
    if (sent === undefined) return { status: "unknown-request" };
    if (sent.state === "awaiting-acceptance") return { status: "not-started" };
    const parent = this.#options.parent.check({
      mode: sent.parent.mode,
      threadId: sent.parent.threadId,
      windowId: context.windowId,
    });
    if (parent.status === "refused") return { status: "refused", kind: parent.kind };
    if (!delegationPostureWithin(sent.authority.posture, parent.ceiling))
      return { status: "refused", kind: "authority-above-parent" };
    const current = this.#options.state.load();
    // A pending follow-up whose cancel was asked is never resent: the next
    // poll would cancel the turn it starts, though the tool said it started.
    const retried = current.sent.find(
      (entry) =>
        entry.state === "awaiting-acceptance" &&
        entry.cancelRequested !== true &&
        entry.task === message &&
        String(entry.followUpOf) === String(sent.requestId) &&
        entry.parent.threadId === sent.parent.threadId &&
        String(entry.targetMemberId) === String(sent.targetMemberId),
    );
    const sentAt = decodeTimestamp(new Date(this.#options.now()).toISOString());
    const followUpRequestId =
      retried?.requestId ?? decodeRequestId((this.#options.uuid ?? randomUUID)());
    if (retried !== undefined) this.#update(followUpRequestId, { sentAt });
    else {
      // A follow-up to a helper that still runs is steered into its turn and
      // adds no delegation, so the cap does not refuse it; one pending such
      // follow-up per helper keeps what this host holds bounded by the cap.
      const steersOnly =
        (sent.state === "running" || sent.state === "waiting-for-approval") &&
        !current.sent.some(
          (entry) =>
            entry.state === "awaiting-acceptance" &&
            String(entry.followUpOf) === String(sent.requestId),
        );
      if (!steersOnly && openSentCount(current) >= MAX_OPEN_DELEGATIONS)
        return { status: "too-many-open-delegations" };
      this.#options.state.save({
        ...current,
        sent: [
          ...current.sent,
          {
            requestId: followUpRequestId,
            targetMemberId: sent.targetMemberId,
            projectId: sent.projectId,
            parent: sent.parent,
            authority: sent.authority,
            state: "awaiting-acceptance",
            task: message,
            followUpOf: sent.requestId,
            sentAt,
          },
        ],
      });
    }
    const answer = await this.#control(sent, PEER_DELEGATION_ROUTES.followUp, {
      requestId: sent.requestId,
      followUpRequestId,
      message,
    });
    if (answer.status !== "ok") {
      // Only a lost answer leaves the member possibly running the new turn.
      if (answer.status !== "target-unreachable") this.#remove(followUpRequestId);
      return answer;
    }
    let followed;
    try {
      followed = decodeDelegationFollowUpAnswer(answer.body);
    } catch {
      return { status: "target-unreachable" };
    }
    if (followed.status === "started" && String(followed.requestId) !== String(followUpRequestId))
      return { status: "target-unreachable" };
    if (followed.status === "started") this.#update(followUpRequestId, { state: "running" });
    else this.#remove(followUpRequestId);
    this.#options.record({
      change: "follow-up-sent",
      actingPrincipal: { kind: "local-window" },
      requestId: followed.status === "started" ? followUpRequestId : sent.requestId,
      memberId: sent.targetMemberId,
      projectId: sent.projectId,
    });
    return followed.status === "started"
      ? { status: "started", requestId: followUpRequestId }
      : { status: "steered", requestId: sent.requestId };
  }

  /**
   * Answers the remote child's pending question that is not a secret, for
   * its parent's agent. The member checks it is still that thread's own
   * question and records the answer as this member's agent; an approval or a
   * secret question is refused there too.
   */
  async answer(
    requestId: string,
    questionId: string,
    answerText: string,
  ): Promise<DelegationAnswerOutcome> {
    const sent = this.#find(requestId);
    if (sent === undefined) return { status: "unknown-request" };
    const answer = await this.#control(sent, PEER_DELEGATION_ROUTES.answer, {
      requestId: sent.requestId,
      questionId,
      answer: answerText,
    });
    if (answer.status !== "ok") return answer;
    try {
      decodeDelegationQuestionAnswered(answer.body);
    } catch {
      return { status: "target-unreachable" };
    }
    this.#pending.delete(String(sent.requestId));
    this.#options.record({
      change: "answer-sent",
      actingPrincipal: { kind: "local-window" },
      requestId: sent.requestId,
      memberId: sent.targetMemberId,
      projectId: sent.projectId,
    });
    return { status: "answered", requestId: sent.requestId };
  }

  /** One follow-up or answer request to the child's member, and its readable answer. */
  async #control(
    sent: SentDelegation,
    path: string,
    body: unknown,
  ): Promise<RemoteControlRefusal | { readonly status: "ok"; readonly body: unknown }> {
    const target = this.#options.target(String(sent.targetMemberId));
    const origin = target.status === "member" ? memberOrigin(target.member) : undefined;
    if (target.status !== "member" || origin === undefined) return { status: "target-unreachable" };
    const answer = await this.#send(target, origin, path, body);
    if (answer.status === "unreachable") return { status: "target-unreachable" };
    if (!answer.response.ok) {
      const refusal = await refusalOf(answer.response);
      // A member on an older build has no such route: it answers as for any
      // path it does not serve, not with a delegation refusal.
      if (
        (refusal.httpStatus === 404 || refusal.httpStatus === 405) &&
        !KNOWN_CONTROL_REFUSALS.has(refusal.reason)
      )
        return { status: "remote-unsupported" };
      // A member that says to try again has decided nothing: a follow-up keeps
      // its new id, since the member may have started the turn before failing.
      if (!isDefiniteAnswer(refusal)) return { status: "target-unreachable" };
      if (refusal.reason === "unknown-request") return { status: "unknown-request" };
      return { status: "refused-by-target", ...refusal };
    }
    try {
      return { status: "ok", body: await answer.response.json() };
    } catch {
      return { status: "target-unreachable" };
    }
  }

  /** Cancelling a parent thread asks every target still running one of its children to interrupt it. */
  async cancelParent(threadId: string): Promise<ReadonlyArray<DelegationCancellation>> {
    const open = this.listForParent(threadId).filter(
      (entry) =>
        entry.resultRecorded !== true && entry.state !== "failed" && entry.state !== "cancelled",
    );
    return await Promise.all(open.map((entry) => this.cancel(String(entry.requestId))));
  }

  #recordResult(
    sent: SentDelegation,
    result: DelegationResult,
    target: RosterMember,
  ): DelegationProgress {
    // The result is data from another computer. It is framed as data and the
    // parent thread is marked as having read outside content before any of it
    // is handed on; if the mark cannot be written, nothing is handed on.
    if (this.#markParent(sent) === "refused") return { status: "target-unreachable" };
    const framed = frameResult(result, String(target.memberId));
    // The background poll reaches here with nobody to hand the text to, so the
    // result is kept with the delegation before it counts as recorded.
    this.#update(sent.requestId, { state: "completed", resultRecorded: true, result });
    this.#options.record({
      change: "result-recorded",
      actingPrincipal: { kind: "local-window" },
      requestId: sent.requestId,
      memberId: sent.targetMemberId,
      projectId: sent.projectId,
    });
    this.#options.onResultOwed?.(sent.parent.threadId);
    return {
      status: "completed",
      requestId: sent.requestId,
      result,
      framedText: framed.text,
    };
  }

  #markParent(sent: SentDelegation): ReturnType<DelegatingParentPort["ingest"]> {
    return this.#options.parent.ingest({
      threadId: sent.parent.threadId,
      sourceLabel: peerSourceLabel(String(sent.targetMemberId)),
      contentReference: `delegation-result:${String(sent.requestId)}`,
      correlationId: (this.#options.uuid ?? randomUUID)(),
    });
  }

  /** Drops what this host remembers in memory about one child. */
  #forget(requestId: string): void {
    this.#pending.delete(requestId);
  }

  #find(requestId: string): SentDelegation | undefined {
    return this.#options.state.load().sent.find((entry) => String(entry.requestId) === requestId);
  }

  #remove(requestId: DelegationRequestId): void {
    this.#forget(String(requestId));
    const current = this.#options.state.load();
    this.#options.state.save({
      ...current,
      sent: current.sent.filter((entry) => String(entry.requestId) !== String(requestId)),
    });
  }

  #update(requestId: DelegationRequestId, change: Partial<SentDelegation>): void {
    // An ended child waits on nobody, whatever its member last reported.
    if (change.state === "completed" || change.state === "failed" || change.state === "cancelled")
      this.#forget(String(requestId));
    const current = this.#options.state.load();
    this.#options.state.save({
      ...current,
      sent: current.sent.map((entry) =>
        String(entry.requestId) === String(requestId) ? updated(entry, change) : entry,
      ),
    });
  }

  /**
   * Every member this host may ask, with the Projects each lets this host
   * delegate to under the grant it gave this host. A member that does not
   * answer stays listed as unreachable, and one that answers but refuses or
   * lists nothing stays listed with no Projects, so the agent sees every
   * computer and knows why it cannot place work on one.
   */
  async listTargets(): Promise<ReadonlyArray<DelegationTargetListing>> {
    const listed = await Promise.all(
      (this.#options.members?.() ?? []).map((memberId) => this.#listOf(memberId, {})),
    );
    return listed.flat();
  }

  /**
   * One member's Projects, each Code Project marked when its checkout shares
   * one of `repositoryRemotes`. The remotes go to that member alone, and
   * without the user name, password, query or fragment a URL holds.
   */
  async listTargetFor(
    memberId: string,
    repositoryRemotes: ReadonlyArray<string>,
  ): Promise<DelegationTargetListing | undefined> {
    if (!(this.#options.members?.() ?? []).includes(memberId)) return undefined;
    return (
      await this.#listOf(memberId, {
        // A clone made with a token names it in its URL; the member needs
        // only where the repository lives to match it.
        repositoryRemotes: repositoryRemotes
          .flatMap((remote) => remoteWithoutCredentials(remote) ?? [])
          .filter((remote) => remote.length <= 2_048)
          .slice(0, 16),
      })
    )[0];
  }

  async #listOf(
    memberId: string,
    body: DelegationProjectsRequest,
  ): Promise<ReadonlyArray<DelegationTargetListing>> {
    const target = this.#options.target(memberId);
    if (target.status !== "member") return [];
    const name = target.member.name;
    const origin = memberOrigin(target.member);
    const unreachable = [{ memberId, name, reachable: false, projects: [] }];
    if (origin === undefined) return unreachable;
    const answer = await this.#send(target, origin, PEER_DELEGATION_ROUTES.projects, body);
    if (answer.status === "unreachable") return unreachable;
    const answered = { memberId, name, reachable: true, projects: [] };
    if (!answer.response.ok) return [answered];
    try {
      const listing = decodeDelegationProjectListing(await answer.response.json());
      return [
        {
          ...answered,
          projects: listing.projects,
          ...(listing.accepting === undefined ? {} : { accepting: listing.accepting }),
          ...(listing.load === undefined ? {} : { load: listing.load }),
        },
      ];
    } catch {
      return [answered];
    }
  }

  #send(
    target: Extract<MemberTarget, { readonly status: "member" }>,
    origin: string,
    path: string,
    body: unknown,
  ) {
    const identity = this.#options.identity();
    return sendHubLinkRequest({
      transport: this.#options.transport,
      target: { origin, pin: listenerPinFromDigest(target.member.listenerPin) },
      signHostPayload: identity.signing.signHostPayload,
      senderMemberId: String(target.self),
      recipientMemberId: String(target.member.memberId),
      method: "POST",
      path,
      body: JSON.stringify(body),
      headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
      now: this.#options.now(),
    });
  }
}

/**
 * A pending record the same start would recreate: same parent, target, Project,
 * authority and task. One whose cancel was asked is never resent, so a
 * repeated start after a cancel is a new request.
 */
function isSameStart(entry: SentDelegation, command: DelegationStartCommand): boolean {
  return (
    entry.state === "awaiting-acceptance" &&
    entry.cancelRequested !== true &&
    entry.task === command.task &&
    entry.parent.mode === command.parent.mode &&
    entry.parent.threadId === command.parent.threadId &&
    String(entry.targetMemberId) === String(command.targetMemberId) &&
    String(entry.projectId) === String(command.projectId) &&
    entry.authority.mode === command.authority.mode &&
    entry.authority.posture === command.authority.posture &&
    String(entry.authority.profileId) === String(command.authority.profileId) &&
    JSON.stringify(entry.model ?? null) === JSON.stringify(command.model ?? null)
  );
}

/**
 * The task text, and which helper a follow-up follows, are needed only while
 * the target has not answered; any later state drops them.
 */
function updated(entry: SentDelegation, change: Partial<SentDelegation>): SentDelegation {
  const { task: _task, followUpOf: _followUpOf, ...rest } = entry;
  const next = { ...rest, ...change };
  if (next.state !== "awaiting-acceptance") return next;
  return {
    ...next,
    ...(entry.task === undefined ? {} : { task: entry.task }),
    ...(entry.followUpOf === undefined ? {} : { followUpOf: entry.followUpOf }),
  };
}

/** The thread reference a request carries so the target knows which thread asked. */
function delegatedFromParent(
  parent: SentDelegation["parent"],
  self: RosterMember["memberId"],
): DelegationRequest["delegatedFrom"] {
  return parent.mode === "code"
    ? { kind: "code", memberId: self, threadId: decodeCodeThreadId(parent.threadId) }
    : { kind: "work", memberId: self, threadId: decodeWorkThreadId(parent.threadId) };
}

function peerSourceLabel(memberId: string): string {
  return `peer-delegation:${memberId}`;
}

/** A result as the parent thread receives it: data from another computer, inside a frame. */
function frameResult(result: DelegationResult, memberId: string, bodyCharacters?: number) {
  const body = delegationResultBody(result);
  return frameExternalContentForModel({
    origin: "tool-result",
    sourceLabel: peerSourceLabel(memberId),
    section: "subagent-results",
    body: bodyCharacters === undefined ? body : cutResultBody(body, bodyCharacters),
  });
}

/** Room the cut notice takes with the longest offset a kept result can have. */
const CUT_RESULT_SUFFIX_ROOM = cutResultSuffix(9_999_999).length;

function cutResultSuffix(offset: number): string {
  return `\n(the result was cut here to fit the delivery; wait on this request with offset ${offset} to read the rest)`;
}

/**
 * A result body within `characters`, the cut naming where its rest starts so
 * `wait` can read it: nothing a member returned is out of reach.
 */
function cutResultBody(body: string, characters: number): string {
  if (body.length <= characters) return body;
  let kept = Math.max(0, characters - CUT_RESULT_SUFFIX_ROOM);
  if (kept > 0 && isHighSurrogate(body.charCodeAt(kept - 1))) kept -= 1;
  return `${body.slice(0, kept)}${cutResultSuffix(kept)}`;
}

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;

/**
 * One piece of a kept result for a `wait` that reads a result too large for
 * one tool answer: its text from `offset`, as far as fits `maxBytes` once
 * framed and written as JSON, and where the next piece starts; undefined from
 * an offset at or past its end. Each piece is framed on its own, so every one
 * the parent reads is marked outside content.
 */
export function framedDelegationResultPiece(
  result: DelegationResult,
  memberId: string,
  offset: number,
  maxBytes: number,
): { readonly framedText: string; readonly nextOffset?: number } | undefined {
  const body = delegationResultBody(result);
  // Past the end there is nothing to read, and an empty piece would count the
  // result as read in full.
  if (offset >= body.length) return undefined;
  const start = Math.max(0, Math.floor(offset));
  const framedTo = (end: number): string =>
    frameExternalContentForModel({
      origin: "tool-result",
      sourceLabel: peerSourceLabel(memberId),
      section: "subagent-results",
      body: body.slice(start, end),
    }).text;
  const fits = (end: number): boolean =>
    Buffer.byteLength(JSON.stringify(framedTo(end)), "utf8") <= maxBytes;
  if (fits(body.length)) return { framedText: framedTo(body.length) };
  // The largest end that fits; the framed size grows with the piece.
  let low = start;
  let high = body.length;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle;
  }
  const end = low > start && isHighSurrogate(body.charCodeAt(low - 1)) ? low - 1 : low;
  return { framedText: framedTo(end), nextOffset: end };
}

/**
 * A kept result framed to fit `characters`, frame included. It is cut inside
 * the frame, so the frame always closes.
 */
export function framedDelegationResult(
  result: DelegationResult,
  memberId: string,
  characters: number,
): string {
  let bodyCharacters = characters;
  let framed = frameResult(result, memberId, bodyCharacters).text;
  // Framing adds its delimiters and may escape the body, so shrink until it fits.
  for (let attempt = 0; framed.length > characters && attempt < 4; attempt += 1) {
    bodyCharacters = Math.max(0, bodyCharacters - (framed.length - characters));
    framed = frameResult(result, memberId, bodyCharacters).text;
  }
  return framed;
}

/** The text of a result as the parent thread sees it, headed by where it came from. */
function delegationResultBody(result: DelegationResult): string {
  const artifacts =
    result.artifacts.length === 0
      ? ""
      : `\nArtifacts:\n${result.artifacts.map((artifact) => `- ${artifact.label} (${artifact.digest})`).join("\n")}`;
  return `Summary:\n${result.summary}\n\nFinal message:\n${result.finalMessage}${artifacts}`;
}

export { memberOrigin };

/** Refusals the follow-up and answer routes give, as opposed to a path a member does not serve. */
const KNOWN_CONTROL_REFUSALS: ReadonlySet<string> = new Set([
  "unknown-request",
  "request-not-found",
]);

/**
 * A refusal with no readable reason, or a status that says "try again" (a
 * gateway that is closed answers 503 with no body), is the target not
 * answering: the cancel stays owed instead of being treated as decided.
 */
function isDefiniteAnswer(refusal: {
  readonly httpStatus: number;
  readonly reason: string;
}): boolean {
  // Too large is decided, whatever its body: the same request would meet it
  // again, so it is never a member that did not answer.
  if (refusal.httpStatus === 413) return true;
  // The member holds its full count of open delegations: it started nothing,
  // so the follow-up is refused, not lost.
  if (refusal.reason === "too-many-open-delegations") return true;
  if (refusal.reason === "unreadable") return false;
  return refusal.httpStatus !== 408 && refusal.httpStatus !== 429 && refusal.httpStatus < 500;
}

const isPeerDelegationPosture = Schema.is(PeerDelegationPosture);

async function refusalOf(response: Response): Promise<{
  readonly httpStatus: number;
  readonly reason: string;
  readonly allowedPosture?: PeerDelegationPosture;
}> {
  try {
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body !== null &&
      "kind" in body &&
      typeof body.kind === "string"
    ) {
      const allowed = "allowedPosture" in body ? body.allowedPosture : undefined;
      return {
        httpStatus: response.status,
        reason: body.kind.slice(0, 64),
        ...(isPeerDelegationPosture(allowed) ? { allowedPosture: allowed } : {}),
      };
    }
  } catch {
    // The target's refusal had no readable reason; the status stands alone.
  }
  return { httpStatus: response.status, reason: "unreadable" };
}
