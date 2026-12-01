import {
  MAX_PENDING_NAVIGATOR_PROPOSALS,
  decodeNavigatorProposal,
  decodeNavigatorProposalId,
  type NavigatorProposal,
  type NavigatorProposalDecision,
  type NavigatorProposalDecisionResult,
  type WindowId,
} from "@octant/contracts";
import { whileAwaitingToolApproval } from "../toolEffects/toolEffectLedger";

/** What the asking tool call learns. Only `confirmed` means the host acted. */
export type NavigatorProposalOutcome =
  | { readonly status: "confirmed" }
  | { readonly status: "declined" }
  | { readonly status: "cancelled" }
  /** The person confirmed, and the host could not do it; nothing changed. */
  | { readonly status: "not-applied"; readonly message: string }
  | { readonly status: "too-many-waiting" };

/** What came of doing a confirmed action. */
export type NavigatorProposalApplied =
  | { readonly status: "applied" }
  | { readonly status: "not-applied"; readonly message: string };

interface PendingProposal {
  readonly view: NavigatorProposal;
  readonly windowId: WindowId;
  /** Does the action as the window that confirmed it, checking again that it still may. */
  readonly apply: (windowId: WindowId) => Promise<NavigatorProposalApplied>;
  readonly settle: (outcome: NavigatorProposalOutcome) => void;
  /** Puts the asking call back on record before a confirm acts; throws when it cannot. */
  readonly answered: () => void;
}

const NOT_APPLIED = "Navigator could not do that.";

export interface NavigatorProposalServiceOptions {
  readonly uuid: () => string;
  readonly now: () => number;
  /** The waiting set changed. Wired at composition to the change feed. */
  readonly onChanged?: () => void;
}

/**
 * What Navigator asked to do for the person, held until they answer: a message
 * into one of their threads, a stop, a change to a setting. Navigator reads
 * threads in every Project, so text planted in one could ask it to steer
 * another; nothing here happens on Navigator's word. A proposal is visible only
 * to the window whose turn raised it, until that window confirms or declines
 * it, the turn stops, or the window goes away. It never lapses by itself: a
 * lapse would tell Navigator the person refused something they never saw.
 * Only a confirm acts, as that window, through the command path a person's own
 * click takes.
 */
export class NavigatorProposalService {
  readonly #pending = new Map<string, PendingProposal>();
  readonly #options: NavigatorProposalServiceOptions;

  constructor(options: NavigatorProposalServiceOptions) {
    this.#options = options;
  }

  propose(input: {
    readonly windowId: WindowId;
    readonly proposal: Omit<NavigatorProposal, "proposalId" | "requestedAt">;
    readonly apply: PendingProposal["apply"];
    readonly signal?: AbortSignal;
  }): Promise<NavigatorProposalOutcome> {
    const { signal } = input;
    if (signal?.aborted) return Promise.resolve({ status: "cancelled" });
    if (this.#pending.size >= MAX_PENDING_NAVIGATOR_PROPOSALS) {
      return Promise.resolve({ status: "too-many-waiting" });
    }
    const view = decodeNavigatorProposal({
      ...input.proposal,
      proposalId: decodeNavigatorProposalId(this.#options.uuid()),
      requestedAt: new Date(this.#options.now()).toISOString(),
    });
    const key = String(view.proposalId);
    return whileAwaitingToolApproval(
      (answered) =>
        new Promise((resolve) => {
          const onAbort = () => settle({ status: "cancelled" });
          let settled = false;
          const settle = (outcome: NavigatorProposalOutcome) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener("abort", onAbort);
            if (this.#pending.delete(key)) this.#options.onChanged?.();
            resolve(outcome);
          };
          this.#pending.set(key, {
            view,
            windowId: input.windowId,
            apply: input.apply,
            settle,
            answered,
          });
          this.#options.onChanged?.();
          signal?.addEventListener("abort", onAbort, { once: true });
        }),
    );
  }

  /** The proposals this window may answer, oldest first. */
  list(windowId: WindowId): ReadonlyArray<NavigatorProposal> {
    return [...this.#pending.values()]
      .filter((pending) => String(pending.windowId) === String(windowId))
      .map((pending) => pending.view);
  }

  /**
   * The person's answer. The proposal leaves the list before anything is
   * done, so exactly one answer acts on it; a second answer, from a retry or
   * another tab of the same window, finds it gone.
   */
  async decide(
    windowId: WindowId,
    decision: NavigatorProposalDecision,
  ): Promise<NavigatorProposalDecisionResult> {
    const key = String(decision.proposalId);
    const pending = this.#pending.get(key);
    if (pending === undefined || String(pending.windowId) !== String(windowId)) {
      return { kind: "navigator-proposal-gone" };
    }
    this.#pending.delete(key);
    this.#options.onChanged?.();
    if (decision.decision === "decline") {
      pending.settle({ status: "declined" });
      return { kind: "navigator-proposal-declined" };
    }
    let applied: NavigatorProposalApplied;
    try {
      pending.answered();
      applied = await pending.apply(windowId);
    } catch (error) {
      applied = {
        status: "not-applied",
        message:
          error instanceof Error && error.message.trim().length > 0 ? error.message : NOT_APPLIED,
      };
    }
    if (applied.status === "not-applied") {
      pending.settle(applied);
      return { kind: "navigator-proposal-not-applied", message: applied.message };
    }
    pending.settle({ status: "confirmed" });
    return { kind: "navigator-proposal-confirmed" };
  }

  revokeWindow(windowId: WindowId): void {
    for (const pending of this.#pending.values()) {
      if (String(pending.windowId) === String(windowId)) pending.settle({ status: "cancelled" });
    }
  }

  close(): void {
    for (const pending of this.#pending.values()) pending.settle({ status: "cancelled" });
  }
}
