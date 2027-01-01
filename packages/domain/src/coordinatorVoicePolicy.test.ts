import { describe, expect, it } from "vitest";
import {
  buildCoordinatorSpokenBriefing,
  resolveCoordinatorVoiceFollowUp,
  type CoordinatorVoiceEvidenceItem,
} from "./coordinatorVoicePolicy";
import { CallUtteranceDeduplicator } from "./voiceCallPolicy";

const NOW = Date.UTC(2027, 0, 1, 12, 0, 0);

function sampleRoster(): ReadonlyArray<CoordinatorVoiceEvidenceItem> {
  return [
    {
      workerId: "worker-octant-build-1",
      workerTitle: "Build worker",
      projectId: "proj-octant",
      projectName: "Octant",
      mode: "checkout",
      linked: true,
      grantActive: true,
      visibleToCaller: true,
      hostReachable: true,
      status: "needs-approval",
      summary: "Needs approval to push branch.",
      updatedAtMs: NOW - 3 * 60_000,
      evidenceKey: "ev-1",
    },
    {
      workerId: "worker-atlas-build-2",
      workerTitle: "Build worker",
      projectId: "proj-atlas",
      projectName: "Atlas",
      mode: "folder",
      linked: true,
      grantActive: true,
      visibleToCaller: true,
      hostReachable: false,
      status: "completed",
      summary: "Finished invoice draft.",
      updatedAtMs: NOW - 25 * 60_000,
      stale: true,
      evidenceKey: "ev-2",
    },
    {
      workerId: "worker-external-9",
      workerTitle: "External worker",
      projectId: "proj-secret",
      projectName: "Unrelated",
      mode: "checkout",
      linked: false,
      grantActive: true,
      visibleToCaller: true,
      hostReachable: true,
      status: "failed",
      summary: "Should never appear.",
      updatedAtMs: NOW - 60_000,
      evidenceKey: "ev-ext",
    },
    {
      workerId: "worker-revoked-7",
      workerTitle: "Revoked worker",
      projectId: "proj-atlas",
      projectName: "Atlas",
      mode: "folder",
      linked: true,
      grantActive: false,
      visibleToCaller: true,
      hostReachable: true,
      status: "completed",
      summary: "Grant revoked.",
      updatedAtMs: NOW - 60_000,
      evidenceKey: "ev-rev",
    },
    {
      workerId: "worker-hidden-8",
      workerTitle: "Hidden worker",
      projectId: "proj-octant",
      projectName: "Octant",
      mode: "checkout",
      linked: true,
      grantActive: true,
      visibleToCaller: false,
      hostReachable: true,
      status: "failed",
      summary: "Hidden result.",
      updatedAtMs: NOW - 60_000,
      evidenceKey: "ev-hid",
    },
  ];
}

describe("coordinatorVoicePolicy", () => {
  it("builds a concise spoken briefing strictly from linked, active-grant, visible evidence and suppresses repeats", () => {
    const first = buildCoordinatorSpokenBriefing({
      items: sampleRoster(),
      nowMs: NOW,
    });
    expect(first.marksRead).toBe(false);
    expect(first.sources.map((s) => s.workerId)).toEqual([
      "worker-atlas-build-2",
      "worker-octant-build-1",
    ]);
    // Duplicate "Build worker" titles are disambiguated by Project + short ID.
    expect(first.sources[0]?.disambiguatedLabel).toContain("Atlas");
    expect(first.sources[1]?.disambiguatedLabel).toContain("Octant");
    expect(first.totals).toEqual({
      pendingDecisions: 1,
      failures: 0,
      completed: 1,
      running: 0,
      staleOrDisconnected: 1,
    });
    expect(first.spokenText).toContain("Across 2 Projects");
    expect(first.spokenText).toContain("disconnected host");
    expect(first.spokenText).not.toContain("External worker");
    expect(first.spokenText).not.toContain("Revoked worker");
    expect(first.spokenText).not.toContain("Hidden worker");

    // Suppresses repeated announcements after reconnect or across views.
    const second = buildCoordinatorSpokenBriefing({
      items: sampleRoster(),
      announcedKeys: new Set(first.newlyAnnouncedKeys),
      nowMs: NOW + 5_000,
    });
    expect(second.hasNewAnnouncements).toBe(false);
    expect(second.spokenText).toBe("");
    expect(second.sources).toHaveLength(2);
  });

  it("refuses ambiguous names, external/revoked scope, target drift, Done, spoken approvals, and uncertain receipts with zero side effects", () => {
    const roster = sampleRoster();
    const dedupe = new CallUtteranceDeduplicator();

    // Spoken natural phrasing like "the build worker" matches a worker titled "Build".
    const singleBuildRoster = [
      {
        workerId: "worker-build-only",
        workerTitle: "Build",
        projectId: "proj-octant",
        projectName: "Octant",
        mode: "checkout" as const,
        linked: true,
        grantActive: true,
        visibleToCaller: true,
        hostReachable: true,
        status: "running" as const,
        summary: "Running checks",
        updatedAtMs: NOW,
        stale: false,
        evidenceKey: "ev-build-only",
      },
    ];
    const naturalMatch = resolveCoordinatorVoiceFollowUp({
      spokenTarget: "the build worker",
      instruction: "Re-run the unit tests",
      utteranceId: "u-natural",
      roster: singleBuildRoster,
      receiptTracker: new CallUtteranceDeduplicator(),
    });
    expect(naturalMatch.status).toBe("dispatch");
    if (naturalMatch.status === "dispatch") {
      expect(naturalMatch.target.workerId).toBe("worker-build-only");
    }

    // Ambiguous duplicate worker name -> clarification, zero side effects.
    const ambiguous = resolveCoordinatorVoiceFollowUp({
      spokenTarget: "Build worker",
      instruction: "Retry the build",
      utteranceId: "u-amb",
      roster,
      receiptTracker: dedupe,
    });
    expect(ambiguous.status).toBe("needs-clarification");
    expect(ambiguous.sideEffects).toBe("none");

    // Out-of-scope / revoked / external worker -> refused, never adopted.
    const external = resolveCoordinatorVoiceFollowUp({
      spokenTarget: "External worker",
      instruction: "Retry",
      utteranceId: "u-ext",
      roster,
      receiptTracker: dedupe,
    });
    expect(external).toMatchObject({
      status: "refused",
      reason: "out-of-scope",
      sideEffects: "none",
    });

    // Target changed / grant revoked after resolution -> refused.
    const drifted = resolveCoordinatorVoiceFollowUp({
      spokenTarget: "Revoked worker",
      instruction: "Retry",
      utteranceId: "u-drift",
      roster,
      resolvedSnapshot: {
        workerId: "worker-revoked-7",
        projectId: "proj-atlas",
        grantActive: true,
      },
      receiptTracker: dedupe,
    });
    expect(drifted).toMatchObject({
      status: "refused",
      reason: "target-changed",
      sideEffects: "none",
    });

    // Waiting approval card refuses spoken "yes approve".
    const spokenApprove = resolveCoordinatorVoiceFollowUp({
      spokenTarget: "worker-octant-build-1",
      instruction: "yes approve",
      utteranceId: "u-app",
      roster,
      receiptTracker: dedupe,
    });
    expect(spokenApprove).toMatchObject({
      status: "refused",
      reason: "approval-card-required",
      sideEffects: "none",
    });

    // Done worker refuses follow-up.
    const doneRoster: CoordinatorVoiceEvidenceItem[] = [
      {
        ...roster[0]!,
        status: "done",
      },
    ];
    expect(
      resolveCoordinatorVoiceFollowUp({
        spokenTarget: "Build worker",
        instruction: "Run again",
        utteranceId: "u-done",
        roster: doneRoster,
      }),
    ).toMatchObject({ status: "refused", reason: "thread-done", sideEffects: "none" });

    // Unknown delivery receipt refuses retry.
    expect(
      resolveCoordinatorVoiceFollowUp({
        spokenTarget: "Build worker Octant",
        instruction: "Check lint",
        utteranceId: "u-uncertain",
        roster,
        unknownPriorReceipt: true,
      }),
    ).toMatchObject({ status: "refused", reason: "unknown-receipt", sideEffects: "none" });

    // Unambiguous authorized target dispatches once and deduplicates retries.
    const ok = resolveCoordinatorVoiceFollowUp({
      spokenTarget: "Build worker Octant",
      instruction: "Check lint output while waiting",
      utteranceId: "u-ok",
      roster,
      receiptTracker: dedupe,
    });
    expect(ok).toMatchObject({
      status: "dispatch",
      target: { workerId: "worker-octant-build-1", projectId: "proj-octant" },
    });
    dedupe.claim("u-ok", "rcpt-99");
    expect(
      resolveCoordinatorVoiceFollowUp({
        spokenTarget: "Build worker Octant",
        instruction: "Check lint output while waiting",
        utteranceId: "u-ok",
        roster,
        receiptTracker: dedupe,
      }),
    ).toMatchObject({ status: "duplicate", receiptId: "rcpt-99", sideEffects: "none" });
  });
});
