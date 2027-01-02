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
  }) => Promise<
    | { readonly receiptId: string }
    | { readonly status: "uncertain" }
    | {
        readonly status: "refused";
        readonly message: string;
        /** The worker is there and took nothing now, so it may take the same words later. */
        readonly mayResend?: true;
      }
  >;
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
  readonly #inFlight = new Set<string>();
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
   * active-grant evidence. Never marks items read. When `callerAnnouncedKeys`
   * is supplied (e.g., per-call HTTP briefings), duplicate suppression stays
   * scoped to that call rather than mutating cross-call host state.
   */
  brief(options?: {
    readonly nowMs?: number;
    readonly includeAlreadyAnnounced?: boolean;
    readonly extraAnnouncedKeys?: ReadonlyArray<string>;
    readonly callerAnnouncedKeys?: ReadonlyArray<string>;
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
    const items = this.#port.readEvidence();
    const useCallerScope = options?.callerAnnouncedKeys !== undefined;
    const mergedAnnounced = useCallerScope
      ? new Set(options.callerAnnouncedKeys)
      : new Set(this.#announcedKeys);
    if (!useCallerScope) {
      for (const key of options?.extraAnnouncedKeys ?? []) mergedAnnounced.add(key);
    }
    const briefing = buildCoordinatorSpokenBriefing({
      items,
      announcedKeys: mergedAnnounced,
      nowMs: options?.nowMs,
      includeAlreadyAnnounced: options?.includeAlreadyAnnounced,
    });
    if (!useCallerScope) {
      for (const key of briefing.newlyAnnouncedKeys) {
        this.#announcedKeys.add(key);
      }
    }
    // On-demand repeat briefing ("Brief me"): if nothing changed since the last
    // announcement in this call, answer concisely with the current state rather
    // than going silent.
    if (
      options?.includeAlreadyAnnounced !== true &&
      !briefing.hasNewAnnouncements &&
      useCallerScope
    ) {
      const full = buildCoordinatorSpokenBriefing({
        items,
        announcedKeys: new Set(),
        nowMs: options?.nowMs,
        includeAlreadyAnnounced: true,
      });
      const summary =
        full.spokenText.trim().length > 0
          ? `No new changes since the last briefing. ${full.spokenText}`
          : "No new changes across your permitted Projects.";
      return {
        ...full,
        spokenText: summary,
        hasNewAnnouncements: false,
        newlyAnnouncedKeys: [],
      };
    }
    return briefing;
  }

  /**
   * Resolves and dispatches one spoken follow-up strictly within authorized
   * scope, rechecking live evidence right before send and reserving the
   * utterance synchronously before awaiting delivery so concurrent retries
   * or thrown transport errors never trigger duplicate side effects.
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

    if (this.#inFlight.has(input.utteranceId)) {
      return {
        status: "refused",
        reason: "unknown-receipt",
        message:
          "That spoken follow-up is already in progress. Wait for its receipt before retrying.",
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

    // Reserve synchronously BEFORE awaiting the external send so two concurrent
    // calls with the same utteranceId can never both enter sendToWorker.
    this.#inFlight.add(input.utteranceId);
    try {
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

      if (outcome.status === "refused") {
        return {
          status: "refused",
          reason: outcome.mayResend === true ? "worker-not-ready" : "out-of-scope",
          message: outcome.message,
          sideEffects: "none",
        };
      }

      this.#uncertainUtterances.add(input.utteranceId);
      return {
        ...decision,
        delivery: { status: "uncertain" },
      };
    } catch {
      this.#uncertainUtterances.add(input.utteranceId);
      return {
        ...decision,
        delivery: { status: "uncertain" },
      };
    } finally {
      this.#inFlight.delete(input.utteranceId);
    }
  }
}
