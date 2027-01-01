import {
  buildCoordinatorSpokenBriefing,
  CallUtteranceDeduplicator,
  resolveCoordinatorVoiceFollowUp,
  type CoordinatorFollowUpTargetSnapshot,
  type CoordinatorSpokenBriefing,
  type CoordinatorVoiceEvidenceItem,
  type CoordinatorVoiceFollowUpDecision,
} from "@octant/domain";

export interface CoordinatorVoiceDispatchPort {
  readonly readEvidence: () => ReadonlyArray<CoordinatorVoiceEvidenceItem>;
  readonly sendToWorker: (input: {
    readonly workerId: string;
    readonly projectId: string;
    readonly mode: "checkout" | "folder";
    readonly text: string;
    readonly utteranceId: string;
  }) => Promise<{ readonly receiptId: string } | { readonly status: "uncertain" }>;
}

/**
 * Host-side coordinator voice briefing & follow-up controller. Reads live
 * Code and Work coordinator rosters strictly within active grants, tracks
 * announced evidence keys per call to suppress duplicate announcements, and
 * enforces single-delivery follow-up dispatch with zero side effects on refusal.
 */
export class CoordinatorVoiceBriefingController {
  readonly #port: CoordinatorVoiceDispatchPort;
  readonly #announcedKeys = new Set<string>();
  readonly #receipts = new CallUtteranceDeduplicator();
  readonly #uncertainUtterances = new Set<string>();
  #active = true;

  constructor(port: CoordinatorVoiceDispatchPort) {
    this.#port = port;
  }

  /** Stops future announcements immediately on call end, removal, or authority loss. */
  stop(): void {
    this.#active = false;
    this.#announcedKeys.clear();
  }

  /**
   * Produces a spoken briefing grounded strictly in current visible, linked,
   * active-grant evidence. Never marks items read.
   */
  brief(options?: {
    readonly nowMs?: number;
    readonly includeAlreadyAnnounced?: boolean;
  }): CoordinatorSpokenBriefing {
    if (!this.#active) {
      return {
        spokenText: "",
        hasNewAnnouncements: false,
        newlyAnnouncedKeys: [],
        groups: [],
        sources: [],
        totals: {
          pendingDecisions: 0,
          failures: 0,
          completed: 0,
          running: 0,
          staleOrDisconnected: 0,
        },
        marksRead: false,
      };
    }
    const briefing = buildCoordinatorSpokenBriefing({
      items: this.#port.readEvidence(),
      announcedKeys: this.#announcedKeys,
      nowMs: options?.nowMs,
      includeAlreadyAnnounced: options?.includeAlreadyAnnounced,
    });
    for (const key of briefing.newlyAnnouncedKeys) {
      this.#announcedKeys.add(key);
    }
    return briefing;
  }

  /**
   * Resolves and dispatches one spoken follow-up strictly within authorized
   * scope, rechecking live evidence right before send so revoked grants,
   * target drift, Done, approvals, or uncertain receipts never trigger side effects.
   */
  async followUp(input: {
    readonly spokenTarget: string;
    readonly instruction: string;
    readonly utteranceId: string;
    readonly resolvedSnapshot?: CoordinatorFollowUpTargetSnapshot;
  }): Promise<
    | (Extract<CoordinatorVoiceFollowUpDecision, { readonly status: "dispatch" }> & {
        readonly delivery:
          | { readonly status: "delivered"; readonly receiptId: string }
          | { readonly status: "uncertain" };
      })
    | Exclude<CoordinatorVoiceFollowUpDecision, { readonly status: "dispatch" }>
  > {
    if (!this.#active) {
      return {
        status: "refused",
        reason: "out-of-scope",
        message: "The coordinator voice session is no longer active.",
        sideEffects: "none",
      };
    }

    const decision = resolveCoordinatorVoiceFollowUp({
      spokenTarget: input.spokenTarget,
      instruction: input.instruction,
      utteranceId: input.utteranceId,
      roster: this.#port.readEvidence(),
      resolvedSnapshot: input.resolvedSnapshot,
      receiptTracker: this.#receipts,
      unknownPriorReceipt: this.#uncertainUtterances.has(input.utteranceId),
    });

    if (decision.status !== "dispatch") return decision;

    const outcome = await this.#port.sendToWorker({
      workerId: decision.target.workerId,
      projectId: decision.target.projectId,
      mode: decision.target.mode,
      text: decision.normalizedInstruction,
      utteranceId: input.utteranceId,
    });

    if ("receiptId" in outcome) {
      this.#receipts.claim(input.utteranceId, outcome.receiptId);
      return {
        ...decision,
        delivery: { status: "delivered", receiptId: outcome.receiptId },
      };
    }

    this.#uncertainUtterances.add(input.utteranceId);
    return {
      ...decision,
      delivery: { status: "uncertain" },
    };
  }
}
