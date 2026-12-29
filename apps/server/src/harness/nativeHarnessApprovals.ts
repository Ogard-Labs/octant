import {
  type EventActor,
  decodeNativeHarnessApproval,
  type ApprovalOutsideContent,
  decodeNativeHarnessApprovalId,
  decodeUtcTimestamp,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type NativeHarnessApproval,
  type NativeHarnessApprovalId,
  type NativeHarnessApprovalSessionOffer,
  type NativeHarnessCommandHost,
  type NativeHarnessCommandHostChoice,
  type NativeHarnessSlotCandidate,
  type NativeHarnessInteractionSource,
  type NativeHarnessSessionView,
  type ThreadRoute,
  type ProjectId,
  type ShieldDecision,
} from "@octant/contracts";
import { printableText } from "@octant/domain";
import { approvalAnswerUnderPosture } from "@octant/domain/guardrail-policy";
import { canonicalToolEgressRuleHost } from "@octant/domain/tool-egress-policy";
import type { ToolEgressCallConfirmation, ToolEgressPerson } from "./nativeHarnessEgressRules";
import type { NativeHarnessSessionStore } from "./nativeHarnessSessionStore";
import { whileAwaitingToolApproval } from "../toolEffects/toolEffectLedger";

/**
 * Under Strict, at most this many harness approvals wait for a person at once
 * across the whole host; past it a Strict thread's call is refused at once
 * and nothing is journaled. Outside Strict there is no cap: an approval waits
 * until it is answered or its turn stops, as a provider's own approvals do,
 * and stopping the turn is how a lead or child that keeps asking is ended.
 * The cap protects no hard line, so it is one of Octant's own limits
 * (maintainer decision, 2026-11-26).
 */
export const MAX_WAITING_NATIVE_HARNESS_APPROVALS = 32;

export type NativeHarnessApprovalOutcome = "approved" | "denied" | "cancelled" | "too-many-waiting";

/** How an asked, journaled approval settles; a refused ask is never journaled. */
type SettledApprovalOutcome = Exclude<NativeHarnessApprovalOutcome, "too-many-waiting">;

/** A command's approval, with the hosts the person confirmed when it listed any. */
export interface NativeHarnessCommandApprovalOutcome {
  readonly outcome: NativeHarnessApprovalOutcome;
  readonly confirmed?: ToolEgressCallConfirmation;
  /** The person allowed a child's action for its session, which its runtime keeps. */
  readonly forSession?: true;
}

/**
 * The longer answer a child's runtime can keep for its session: `offered`
 * beside a one-call allow, `only` where it has none. `kept` says whether answers may outlast one action
 * here, read when the person answers, because the posture and the setting can
 * change while the ask waits.
 */
export interface NativeHarnessSessionAnswer {
  readonly offer: "offered" | "only";
  readonly kept: () => boolean;
}

/** Who decided, and the listed hosts they let this one command reach. */
export interface NativeHarnessApprovalAnswer {
  readonly principal: ToolEgressPerson;
  /** The actor the decision is journaled with; absent means the person at this host. */
  readonly actor?: EventActor | undefined;
  readonly commandHosts?: ReadonlyArray<NativeHarnessCommandHostChoice> | undefined;
}

interface Waiter {
  readonly threadId: string;
  readonly mode: ThreadRoute;
  /** The thread's posture this approval is asked under; re-stamped when it is asked again. */
  askedUnder: string | undefined;
  readonly approvalClass: string;
  readonly allowRemember: boolean;
  /** On a child's ask: the longer answer the child's own runtime keeps. */
  readonly sessionAnswer: NativeHarnessSessionAnswer | undefined;
  /** Hosts the approval listed, keyed `host port`; absent when it listed none. */
  readonly commandHosts: ReadonlySet<string> | undefined;
  readonly resolve: (
    outcome: SettledApprovalOutcome,
    remembered?: boolean,
    confirmed?: ToolEgressCallConfirmation,
    actor?: EventActor,
  ) => void;
  readonly onAbort: () => void;
  readonly signal: AbortSignal | undefined;
}

export interface NativeHarnessApprovalAsk {
  readonly threadId: string;
  readonly mode: ThreadRoute;
  readonly projectId?: ProjectId | undefined;
  readonly lead: NativeHarnessSlotCandidate;
  readonly toolName: NativeHarnessApproval["toolName"];
  readonly source?: NativeHarnessInteractionSource;
  readonly summary: string;
  /**
   * The whole of what the person approves, shown beside the summary, which a
   * card cuts at 240 characters. Without one, a summary the card cuts is its
   * own detail. An ask with a detail too long to show whole
   * is denied: an agent's terminal command once ran in full after the person
   * approved only its first 240 characters.
   */
  readonly detail?: string;
  readonly approvalClass: string;
  readonly singleUse?: boolean;
  readonly signal?: AbortSignal | undefined;
  /** Why Octant Shield handed this call to the person, at Auto with Shield reviewing. */
  readonly shield?: ShieldDecision | undefined;
}

/** A text as its card shows it: what a call holds is read there, and never acts on the card. */
function cardText(text: string): string {
  return printableText(text.trim());
}

/** A summary as its card holds it, with no space left where it was cut. */
function cardSummary(text: string): string {
  return cardText(text).slice(0, 240).trim();
}

/** The words under a summary at the length a card holds; cut ones say so. */
function cutDetail(text: string): string {
  if (text.length <= 8_192) return text;
  // Never half a character.
  const start = text.slice(0, 8_192 - DETAIL_CUT.length).replace(/[\uD800-\uDBFF]$/, "");
  return `${start}${DETAIL_CUT}`;
}

const DETAIL_CUT = " [truncated]";

function commandHostKey(host: string, port: number): string {
  return `${host} ${String(port)}`;
}

export interface NativeHarnessApprovalStoreOptions {
  readonly sessions: Pick<NativeHarnessSessionStore, "ensure" | "askApproval" | "settleApproval">;
  readonly uuid: () => string;
  readonly clock: () => string;
  /**
   * The sources that marked a thread, read when its own single-use approval
   * is asked so the prompt can say why it asks and what the thread read.
   */
  readonly outsideContent?: (threadId: string) => ApprovalOutsideContent | undefined;
  /**
   * The thread's posture now, as `approvalPostureOf` reads it, or undefined
   * when it cannot be read. An allow answered under a posture other than the
   * one an approval was asked under is refused and the approval asks again.
   * Absent, approvals are not tied to a posture.
   */
  readonly posture?: (threadId: string, mode: ThreadRoute) => string | undefined;
  /**
   * Whether the thread runs under Strict, which alone caps how many
   * approvals wait. Absent, every thread is held to the cap.
   */
  readonly strict?: (threadId: string) => boolean;
  readonly onAsked?: (input: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly approval: NativeHarnessApproval;
  }) => void;
}

/**
 * Tool calls waiting on a person. Asking journals the approval on the
 * session and blocks the call; a decision from any surface settles it. An
 * unanswered approval waits: only a decision or the end of its turn (the
 * ask's abort signal) settles it, because a lapse would turn a person's
 * absence into a refusal. An
 * "always" approval remembers the class for this thread's session only, and
 * only under the posture it was granted under — the thread's posture is
 * untouched, a restart asks again, and so does a later permissions change.
 *
 * A single-use ask (the thread has taken in outside content) is never
 * answered by a remembered class and never remembers one. Taint lasts for the
 * thread's lifetime, so an "always" given then could only ever be a lie.
 */
export class NativeHarnessApprovalStore {
  readonly #options: NativeHarnessApprovalStoreOptions;
  readonly #waiters = new Map<string, Waiter>();
  /** Remembered classes per thread, each with the posture it was granted under. */
  readonly #remembered = new Map<string, Map<string, string | undefined>>();

  /** The mode each remembering thread was asked in, to read its posture again. */
  readonly #modes = new Map<string, ThreadRoute>();

  constructor(options: NativeHarnessApprovalStoreOptions) {
    this.#options = options;
  }

  async ask(input: NativeHarnessApprovalAsk): Promise<NativeHarnessApprovalOutcome> {
    return (await this.#ask(input)).outcome;
  }

  /**
   * Whether the person already allowed this class for the thread's session, so
   * the call goes through on their word and no reviewer is asked. A
   * single-use ask is never answered by a remembered class.
   */
  remembers(threadId: string, approvalClass: string, singleUse: boolean): boolean {
    return !singleUse && this.#grantHolds(threadId, approvalClass);
  }

  /**
   * A remembered "always" answers only under the posture it was granted
   * under. Once the person changes the thread's permissions the grant no
   * longer applies and the class asks again; a later "always" under the new
   * posture remembers it afresh.
   */
  #grantHolds(threadId: string, approvalClass: string): boolean {
    const classes = this.#remembered.get(threadId);
    if (classes === undefined || !classes.has(approvalClass)) return false;
    const posture = this.#options.posture;
    if (posture === undefined) return true;
    const mode = this.#modes.get(threadId);
    return (
      mode !== undefined &&
      approvalAnswerUnderPosture({
        approved: true,
        askedUnder: classes.get(approvalClass),
        current: posture(threadId, mode),
      }) === "deliver"
    );
  }

  /**
   * Journals a call Octant Shield allowed or denied, settled at once and never
   * remembered: Shield's answer covers this one call. Nothing waits on it and
   * no surface is told to show it as pending.
   */
  recordReviewed(
    input: NativeHarnessApprovalAsk,
    shield: ShieldDecision & { readonly verdict: "allow" | "deny" },
  ): void {
    this.#options.sessions.ensure({
      threadId: input.threadId,
      mode: input.mode,
      projectId: input.projectId,
      leadSlotId: NATIVE_HARNESS_BUILT_IN_SLOTS.default,
      lead: input.lead,
    });
    const at = decodeUtcTimestamp(this.#options.clock());
    this.#options.sessions.askApproval(
      input.threadId,
      decodeNativeHarnessApproval({
        id: decodeNativeHarnessApprovalId(this.#options.uuid()),
        toolName: input.toolName,
        ...(input.source === undefined ? {} : { source: input.source }),
        summary: cardSummary(input.summary),
        approvalClass: input.approvalClass,
        ...(input.singleUse === true ? { singleUse: true } : {}),
        shield,
        status: shield.verdict === "allow" ? "approved" : "denied",
        askedAt: at,
        settledAt: at,
      }),
    );
  }

  /**
   * Asks for a marked thread's command and lists the hosts it may reach. The
   * outcome carries the hosts the person ticked, for that command's launch
   * only; nothing here is remembered once the promise settles.
   */
  askCommand(
    input: NativeHarnessApprovalAsk & {
      readonly commandHosts: ReadonlyArray<NativeHarnessCommandHost>;
    },
  ): Promise<NativeHarnessCommandApprovalOutcome> {
    return this.#ask({ ...input, singleUse: true });
  }

  /**
   * Asks for a child's action whose runtime can keep the answer itself. The
   * outcome says when the person chose that; nothing is remembered here.
   */
  askAgentAction(
    input: NativeHarnessApprovalAsk & { readonly sessionAnswer: NativeHarnessSessionAnswer },
  ): Promise<NativeHarnessCommandApprovalOutcome> {
    return this.#ask(input);
  }

  #ask(
    input: NativeHarnessApprovalAsk & {
      readonly commandHosts?: ReadonlyArray<NativeHarnessCommandHost>;
      readonly sessionAnswer?: NativeHarnessSessionAnswer;
    },
  ): Promise<NativeHarnessCommandApprovalOutcome> {
    const singleUse = input.singleUse === true;
    const settled = (outcome: NativeHarnessApprovalOutcome) => Promise.resolve({ outcome });
    if (input.signal?.aborted) return settled("cancelled");
    const text = cardText(input.summary);
    if (input.source !== undefined && text.length > 8_192) return settled("denied");
    const detail = input.detail === undefined ? undefined : cardText(input.detail);
    if (detail !== undefined && detail.length > 8_192) return settled("denied");
    if (
      input.source === undefined &&
      !singleUse &&
      this.#grantHolds(input.threadId, input.approvalClass)
    ) {
      return settled("approved");
    }
    if (
      this.#options.strict?.(input.threadId) !== false &&
      this.#waiters.size >= MAX_WAITING_NATIVE_HARNESS_APPROVALS
    ) {
      return settled("too-many-waiting");
    }
    const commandHosts = singleUse ? input.commandHosts : undefined;
    this.#options.sessions.ensure({
      threadId: input.threadId,
      mode: input.mode,
      projectId: input.projectId,
      leadSlotId: "default" as never,
      lead: input.lead,
    });
    const approvalId = decodeNativeHarnessApprovalId(this.#options.uuid());
    const askedAt = decodeUtcTimestamp(this.#options.clock());
    const summary = cardSummary(text);
    // A summary the card cuts is shown whole under it: a message sent on this
    // answer says the person confirmed it, so they must be able to read all of
    // it, or be told that there is more.
    const whole = detail ?? (text.length > 240 ? cutDetail(text) : undefined);
    const approval = decodeNativeHarnessApproval({
      id: approvalId,
      toolName: input.toolName,
      ...(input.source === undefined ? {} : { source: input.source }),
      summary,
      // Only where the card's summary does not already show all of it.
      ...(whole === undefined || whole.length === 0 || summary.includes(whole)
        ? {}
        : { detail: whole }),
      approvalClass: input.approvalClass,
      ...(singleUse ? { singleUse: true } : {}),
      ...this.#outsideContentFor(input.threadId, singleUse && input.source === undefined),
      ...(commandHosts === undefined ? {} : { commandHosts }),
      ...(input.shield === undefined ? {} : { shield: input.shield }),
      status: "pending",
      askedAt,
    });
    this.#options.sessions.askApproval(input.threadId, approval);
    try {
      this.#options.onAsked?.({ threadId: input.threadId, mode: input.mode, approval });
    } catch {
      // A surface that cannot show the approval does not stop it being asked.
    }
    // Asked before the call does anything: while it waits, the call's record
    // says nothing ran, so a restart continues the turn and asks again.
    return whileAwaitingToolApproval(
      () =>
        new Promise<NativeHarnessCommandApprovalOutcome>((resolve) => {
          const settle = (
            outcome: SettledApprovalOutcome,
            remembered?: boolean,
            confirmed?: ToolEgressCallConfirmation,
            actor?: EventActor,
          ) => {
            const waiter = this.#waiters.get(String(approvalId));
            if (waiter === undefined) return;
            this.#waiters.delete(String(approvalId));
            waiter.signal?.removeEventListener("abort", waiter.onAbort);
            this.#options.sessions.settleApproval(
              input.threadId,
              approvalId,
              { status: outcome, ...(remembered === true ? { remembered: true } : {}) },
              actor,
            );
            resolve({
              outcome,
              ...(outcome === "approved" && confirmed !== undefined ? { confirmed } : {}),
              ...(outcome === "approved" && remembered === true && waiter.sessionAnswer
                ? { forSession: true }
                : {}),
            });
          };
          const waiter: Waiter = {
            threadId: input.threadId,
            mode: input.mode,
            askedUnder: this.#options.posture?.(input.threadId, input.mode),
            approvalClass: input.approvalClass,
            allowRemember: input.source === undefined && !singleUse,
            sessionAnswer: input.sessionAnswer,
            commandHosts:
              commandHosts === undefined
                ? undefined
                : new Set(commandHosts.map((entry) => commandHostKey(entry.host, entry.port))),
            resolve: settle,
            onAbort: () => settle("cancelled"),
            signal: input.signal,
          };
          this.#waiters.set(String(approvalId), waiter);
          if (input.signal?.aborted) {
            waiter.onAbort();
            return;
          }
          input.signal?.addEventListener("abort", waiter.onAbort, { once: true });
        }),
    );
  }

  #outsideContentFor(
    threadId: string,
    named: boolean,
  ): { readonly outsideContent?: ApprovalOutsideContent } {
    if (!named) return {};
    const outsideContent = this.#options.outsideContent?.(threadId);
    return outsideContent === undefined ? {} : { outsideContent };
  }

  /**
   * The approvals a tool call is blocked on right now. A request that was
   * cancelled or lost to a restart has no waiter and is not here, so a reader
   * listing what a person can still answer never lists a dead one.
   */
  waiting(): ReadonlyArray<{ readonly threadId: string; readonly approvalId: string }> {
    return [...this.#waiters].map(([approvalId, waiter]) => ({
      threadId: waiter.threadId,
      approvalId,
    }));
  }

  /**
   * The longer answers a thread's waiting asks can take. An `offered` one goes
   * with the setting or posture that allowed it. An `only` one stands as long
   * as its ask waits, so its card never falls back to a one-call allow the
   * runtime does not have.
   */
  sessionAnswers(threadId: string): ReadonlyArray<NativeHarnessApprovalSessionOffer> {
    return [...this.#waiters].flatMap(([approvalId, waiter]) =>
      waiter.threadId !== threadId ||
      waiter.sessionAnswer === undefined ||
      (waiter.sessionAnswer.offer === "offered" && !waiter.sessionAnswer.kept())
        ? []
        : [
            {
              approvalId: decodeNativeHarnessApprovalId(approvalId),
              session: waiter.sessionAnswer.offer,
            },
          ],
    );
  }

  /**
   * Settles a waiting approval. On one that listed hosts, `answer` names who
   * decided and the hosts they ticked; each must be one the approval listed,
   * or nothing is decided. Approving with no hosts lets the command reach
   * none. An allow the child's runtime could only take for longer than the
   * person said is refused, and the ask keeps waiting.
   */
  decide(
    threadId: string,
    approvalId: string,
    decision: "approve" | "approve-always" | "deny",
    answer?: NativeHarnessApprovalAnswer,
  ):
    | "decided"
    | "approval-not-found"
    | "already-settled"
    | "withdrawn"
    | "host-not-offered"
    | "lost-in-restart"
    | "posture-changed"
    | "session-answer-only" {
    const waiter = this.#waiters.get(approvalId);
    let confirmed: ToolEgressCallConfirmation | undefined;
    if (waiter !== undefined && waiter.threadId === threadId) {
      const chosen = answer?.commandHosts ?? [];
      if (chosen.length > 0 && (waiter.commandHosts === undefined || decision !== "approve")) {
        return "host-not-offered";
      }
      if (waiter.commandHosts !== undefined && decision === "approve" && answer !== undefined) {
        const hosts = new Map<string, { readonly host: string; readonly port: number }>();
        for (const choice of chosen) {
          const host = canonicalToolEgressRuleHost(choice.host);
          if (host === undefined || !waiter.commandHosts.has(commandHostKey(host, choice.port))) {
            return "host-not-offered";
          }
          hosts.set(commandHostKey(host, choice.port), { host, port: choice.port });
        }
        confirmed = { approvalId, principal: answer.principal, hosts: [...hosts.values()] };
      }
    }
    if (waiter === undefined || waiter.threadId !== threadId) {
      // No turn waits on it: a restart took the call this approval guarded. An
      // answer cannot make it run, so it is settled cancelled, never approved,
      // and the journal does not claim a call went ahead that did not.
      const settled = this.#options.sessions.settleApproval(
        threadId,
        approvalId as NativeHarnessApprovalId,
        { status: "cancelled" },
      );
      return typeof settled === "object" ? "lost-in-restart" : settled;
    }
    const posture = this.#options.posture;
    if (posture !== undefined && decision !== "deny") {
      // An allow given under a wider posture must not take effect after the
      // person narrowed it; the approval stays waiting under the current one.
      const current = posture(threadId, waiter.mode);
      if (
        approvalAnswerUnderPosture({ approved: true, askedUnder: waiter.askedUnder, current }) ===
        "ask-again"
      ) {
        waiter.askedUnder = current;
        return "posture-changed";
      }
    }
    const { sessionAnswer } = waiter;
    const keeps = decision === "approve-always" && sessionAnswer?.kept() === true;
    if (sessionAnswer?.offer === "only" && decision !== "deny" && !keeps) {
      return "session-answer-only";
    }
    const remember = decision === "approve-always" && waiter.allowRemember;
    if (remember) {
      const classes = this.#remembered.get(threadId) ?? new Map<string, string | undefined>();
      classes.set(waiter.approvalClass, waiter.askedUnder);
      this.#remembered.set(threadId, classes);
      this.#modes.set(threadId, waiter.mode);
    }
    waiter.resolve(
      decision === "deny" ? "denied" : "approved",
      remember || keeps,
      confirmed,
      answer?.actor,
    );
    return "decided";
  }

  /**
   * Settles as cancelled what a thread still waits on, when it is archived or
   * deleted. Its turn may still be running, parked on this very wait, and
   * nothing else would ever release the slot.
   */
  withdrawThread(threadId: string): void {
    for (const waiter of Array.from(this.#waiters.values())) {
      if (waiter.threadId === threadId) waiter.resolve("cancelled");
    }
  }
}

/** The view with the longer answers its own waiting approvals can take, if any. */
export function withApprovalAnswers(
  view: NativeHarnessSessionView,
  answers: ReadonlyArray<NativeHarnessApprovalSessionOffer>,
): NativeHarnessSessionView {
  const approvalAnswers = answers.filter((entry) =>
    view.approvals?.some(
      (approval) => approval.status === "pending" && approval.id === entry.approvalId,
    ),
  );
  return approvalAnswers.length === 0 ? view : { ...view, approvalAnswers };
}
