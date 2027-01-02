import { describe, expect, it, vi } from "vitest";
import type { CoordinatorVoiceEvidenceItem } from "@octant/domain";
import {
  CoordinatorVoiceBriefingController,
  type CoordinatorVoiceDispatchPort,
} from "./coordinatorVoiceBriefing";

const NOW = Date.UTC(2027, 0, 1, 14, 0, 0);

interface RecordedWorkerEvent {
  readonly kind: "linked" | "status" | "grant-revoked" | "hidden" | "done";
  readonly workerId: string;
  readonly workerTitle?: string;
  readonly projectId?: string;
  readonly projectName?: string;
  readonly mode?: "checkout" | "folder";
  readonly linked?: boolean;
  readonly status?: CoordinatorVoiceEvidenceItem["status"];
  readonly summary?: string;
  readonly updatedAtMs?: number;
  readonly stale?: boolean;
  readonly hostReachable?: boolean;
}

/** Replays recorded coordinator events into an evidence projection identically across restarts. */
function projectEvidenceFromJournal(
  events: ReadonlyArray<RecordedWorkerEvent>,
): ReadonlyArray<CoordinatorVoiceEvidenceItem> {
  const byId = new Map<string, CoordinatorVoiceEvidenceItem>();
  for (const event of events) {
    const existing = byId.get(event.workerId);
    if (event.kind === "linked") {
      byId.set(event.workerId, {
        workerId: event.workerId,
        workerTitle: event.workerTitle ?? event.workerId,
        projectId: event.projectId ?? "proj-1",
        projectName: event.projectName ?? "Project",
        mode: event.mode ?? "checkout",
        linked: event.linked ?? true,
        grantActive: true,
        visibleToCaller: true,
        hostReachable: event.hostReachable ?? true,
        status: event.status ?? "running",
        summary: event.summary ?? "",
        updatedAtMs: event.updatedAtMs ?? NOW,
        stale: event.stale,
        evidenceKey: `${event.workerId}:${event.status ?? "running"}:${String(event.updatedAtMs ?? NOW)}`,
      });
    } else if (existing !== undefined) {
      if (event.kind === "status" && event.status !== undefined) {
        const at = event.updatedAtMs ?? existing.updatedAtMs;
        byId.set(event.workerId, {
          ...existing,
          status: event.status,
          summary: event.summary ?? existing.summary,
          updatedAtMs: at,
          stale: event.stale ?? existing.stale,
          hostReachable: event.hostReachable ?? existing.hostReachable,
          evidenceKey: `${event.workerId}:${event.status}:${String(at)}`,
        });
      } else if (event.kind === "grant-revoked") {
        byId.set(event.workerId, { ...existing, grantActive: false });
      } else if (event.kind === "hidden") {
        byId.set(event.workerId, { ...existing, visibleToCaller: false });
      } else if (event.kind === "done") {
        byId.set(event.workerId, {
          ...existing,
          status: "done",
          evidenceKey: `${event.workerId}:done:${String(event.updatedAtMs ?? NOW)}`,
        });
      }
    }
  }
  return [...byId.values()];
}

describe("CoordinatorVoiceBriefingController", () => {
  it("produces identical counts and linked IDs before and after journal replay across Code and Work Projects while excluding external, hidden, and revoked workers", () => {
    const journal: RecordedWorkerEvent[] = [
      {
        kind: "linked",
        workerId: "code-build-1",
        workerTitle: "Build worker",
        projectId: "proj-octant",
        projectName: "Octant",
        mode: "checkout",
        status: "needs-approval",
        summary: "Approval needed for deploy script.",
        updatedAtMs: NOW - 120_000,
      },
      {
        kind: "linked",
        workerId: "work-build-2",
        workerTitle: "Build worker",
        projectId: "proj-atlas",
        projectName: "Atlas",
        mode: "folder",
        status: "completed",
        summary: "Drafted quarterly notes.",
        updatedAtMs: NOW - 900_000,
        stale: true,
      },
      {
        kind: "linked",
        workerId: "external-3",
        workerTitle: "External agent",
        projectId: "proj-other",
        projectName: "Other",
        mode: "checkout",
        linked: false,
        status: "failed",
        summary: "External failure must stay hidden.",
        updatedAtMs: NOW - 30_000,
      },
      {
        kind: "linked",
        workerId: "revoked-4",
        workerTitle: "Billing worker",
        projectId: "proj-atlas",
        projectName: "Atlas",
        mode: "folder",
        status: "completed",
        summary: "Finished before revoke.",
        updatedAtMs: NOW - 60_000,
      },
      { kind: "grant-revoked", workerId: "revoked-4" },
      {
        kind: "linked",
        workerId: "hidden-5",
        workerTitle: "Private worker",
        projectId: "proj-octant",
        projectName: "Octant",
        mode: "checkout",
        status: "failed",
        summary: "Hidden.",
        updatedAtMs: NOW - 60_000,
      },
      { kind: "hidden", workerId: "hidden-5" },
    ];

    const liveProjection = projectEvidenceFromJournal(journal);
    const replayedProjection = projectEvidenceFromJournal([...journal]);

    const liveController = new CoordinatorVoiceBriefingController({
      readEvidence: () => liveProjection,
      sendToWorker: vi.fn(),
    });
    const replayedController = new CoordinatorVoiceBriefingController({
      readEvidence: () => replayedProjection,
      sendToWorker: vi.fn(),
    });

    const liveBrief = liveController.brief({ nowMs: NOW });
    const replayedBrief = replayedController.brief({ nowMs: NOW });

    expect(liveBrief.totals).toEqual(replayedBrief.totals);
    expect(liveBrief.sources.map((s) => s.workerId)).toEqual(
      replayedBrief.sources.map((s) => s.workerId),
    );
    expect(liveBrief.sources.map((s) => s.workerId)).toEqual(["work-build-2", "code-build-1"]);
    expect(liveBrief.marksRead).toBe(false);

    // Second brief with no new evidence suppresses repeated announcements.
    expect(liveController.brief({ nowMs: NOW + 10_000 }).hasNewAnnouncements).toBe(false);

    // Stopping immediately halts further announcements.
    liveController.stop();
    expect(liveController.brief({ nowMs: NOW + 20_000 }).sources).toEqual([]);
  });

  it("dispatches follow-ups strictly once and causes zero side effects on ambiguity, target drift, revoked scope, Done, waiting approval, or uncertain receipt", async () => {
    const evidence: CoordinatorVoiceEvidenceItem[] = [
      {
        workerId: "code-build-1",
        workerTitle: "Build worker",
        projectId: "proj-octant",
        projectName: "Octant",
        mode: "checkout",
        linked: true,
        grantActive: true,
        visibleToCaller: true,
        hostReachable: true,
        status: "needs-approval",
        summary: "Approval waiting.",
        updatedAtMs: NOW - 60_000,
        evidenceKey: "ev-c1",
      },
      {
        workerId: "work-build-2",
        workerTitle: "Build worker",
        projectId: "proj-atlas",
        projectName: "Atlas",
        mode: "folder",
        linked: true,
        grantActive: true,
        visibleToCaller: true,
        hostReachable: true,
        status: "running",
        summary: "Working.",
        updatedAtMs: NOW - 60_000,
        evidenceKey: "ev-w2",
      },
    ];

    let returnUncertain = false;
    const sendToWorker = vi.fn(async () =>
      returnUncertain ? ({ status: "uncertain" } as const) : { receiptId: "rcpt-100" },
    );
    const controller = new CoordinatorVoiceBriefingController({
      readEvidence: () => evidence,
      sendToWorker,
    });

    // 1. Ambiguous name -> zero side effects.
    const amb = await controller.followUp({
      spokenTarget: "Build worker",
      instruction: "Retry tests",
      utteranceId: "utt-amb",
    });
    expect(amb.status).toBe("needs-clarification");
    expect(sendToWorker).not.toHaveBeenCalled();

    // 2. Spoken approval against waiting approval card -> refused, zero side effects.
    const app = await controller.followUp({
      spokenTarget: "code-build-1",
      instruction: "yes approve",
      utteranceId: "utt-app",
    });
    expect(app).toMatchObject({ status: "refused", reason: "approval-card-required" });
    expect(sendToWorker).not.toHaveBeenCalled();

    // 3. Target revoked after resolution -> refused, zero side effects.
    evidence[1] = { ...evidence[1]!, grantActive: false };
    const revoked = await controller.followUp({
      spokenTarget: "work-build-2",
      instruction: "Continue",
      utteranceId: "utt-rev",
      resolvedSnapshot: { workerId: "work-build-2", projectId: "proj-atlas", grantActive: true },
    });
    expect(revoked).toMatchObject({ status: "refused", reason: "target-changed" });
    expect(sendToWorker).not.toHaveBeenCalled();

    // 4. Restore grant, test uncertain delivery receipt -> retries refuse with zero duplicate send!
    evidence[1] = { ...evidence[1]!, grantActive: true };
    returnUncertain = true;
    const firstUncertain = await controller.followUp({
      spokenTarget: "work-build-2",
      instruction: "Summarize next step",
      utteranceId: "utt-uncertain",
    });
    expect(firstUncertain.status).toBe("dispatch");
    expect(sendToWorker).toHaveBeenCalledTimes(1);

    const secondUncertain = await controller.followUp({
      spokenTarget: "work-build-2",
      instruction: "Summarize next step",
      utteranceId: "utt-uncertain",
    });
    expect(secondUncertain).toMatchObject({ status: "refused", reason: "unknown-receipt" });
    expect(sendToWorker).toHaveBeenCalledTimes(1);

    // 5. Normal delivery succeeds once and deduplicates retries.
    returnUncertain = false;
    const delivered = await controller.followUp({
      spokenTarget: "work-build-2",
      instruction: "Summarize results",
      utteranceId: "utt-ok",
    });
    expect(delivered).toMatchObject({
      status: "dispatch",
      delivery: { status: "delivered", receiptId: "rcpt-100" },
    });
    expect(sendToWorker).toHaveBeenCalledTimes(2);

    const dup = await controller.followUp({
      spokenTarget: "work-build-2",
      instruction: "Summarize results",
      utteranceId: "utt-ok",
    });
    expect(dup).toMatchObject({ status: "duplicate", receiptId: "rcpt-100" });
    expect(sendToWorker).toHaveBeenCalledTimes(2);

    // 6. Done thread refuses with zero side effects.
    evidence[1] = { ...evidence[1]!, status: "done" };
    const done = await controller.followUp({
      spokenTarget: "work-build-2",
      instruction: "One more check",
      utteranceId: "utt-done",
    });
    expect(done).toMatchObject({ status: "refused", reason: "thread-done" });
    expect(sendToWorker).toHaveBeenCalledTimes(2);
  });

  it("tells a worker that takes nothing for now from one out of reach, and sends the same words again", async () => {
    const evidence = projectEvidenceFromJournal([{ kind: "linked", workerId: "code-build-1" }]);
    const sendToWorker = vi
      .fn<CoordinatorVoiceDispatchPort["sendToWorker"]>()
      .mockResolvedValueOnce({
        status: "refused",
        message: "Octant Harness is off.",
        mayResend: true,
      })
      .mockResolvedValueOnce({ status: "refused", message: "This window cannot open it." })
      .mockResolvedValueOnce({ receiptId: "rcpt-later" });
    const controller = new CoordinatorVoiceBriefingController({
      readEvidence: () => evidence,
      sendToWorker,
    });
    const followUp = () =>
      controller.followUp({
        spokenTarget: "code-build-1",
        instruction: "Check logs",
        utteranceId: "utt-later",
      });
    expect(await followUp()).toMatchObject({
      status: "refused",
      reason: "worker-not-ready",
      message: "Octant Harness is off.",
    });
    expect(await followUp()).toMatchObject({ status: "refused", reason: "out-of-scope" });
    expect(await followUp()).toMatchObject({
      status: "dispatch",
      delivery: { status: "delivered", receiptId: "rcpt-later" },
    });
  });

  it("prevents concurrent double-dispatch on the same utteranceId and marks thrown transport errors uncertain", async () => {
    const evidence: CoordinatorVoiceEvidenceItem[] = [
      {
        workerId: "work-build-2",
        workerTitle: "Build worker",
        projectId: "proj-atlas",
        projectName: "Atlas",
        mode: "folder",
        linked: true,
        grantActive: true,
        visibleToCaller: true,
        hostReachable: true,
        status: "running",
        summary: "Working.",
        updatedAtMs: NOW - 60_000,
        evidenceKey: "ev-w2",
      },
    ];

    let releaseSend!: () => void;
    const sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    const sendToWorker = vi.fn(async () => {
      await sendGate;
      return { receiptId: "rcpt-concurrent-1" };
    });
    const controller = new CoordinatorVoiceBriefingController({
      readEvidence: () => evidence,
      sendToWorker,
    });

    const p1 = controller.followUp({
      spokenTarget: "work-build-2",
      instruction: "Retry build once",
      utteranceId: "utt-race",
    });
    const p2 = controller.followUp({
      spokenTarget: "work-build-2",
      instruction: "Retry build once",
      utteranceId: "utt-race",
    });
    releaseSend();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(sendToWorker).toHaveBeenCalledTimes(1);
    expect(r1).toMatchObject({
      status: "dispatch",
      delivery: { status: "delivered", receiptId: "rcpt-concurrent-1" },
    });
    expect(r2).toMatchObject({ status: "refused", reason: "unknown-receipt" });

    // Thrown transport error marks the utterance uncertain so retries refuse with zero duplicate send.
    const throwingSend = vi.fn(async () => {
      throw new Error("socket reset");
    });
    const throwController = new CoordinatorVoiceBriefingController({
      readEvidence: () => evidence,
      sendToWorker: throwingSend,
    });
    const first = await throwController.followUp({
      spokenTarget: "work-build-2",
      instruction: "Check logs",
      utteranceId: "utt-throw",
    });
    expect(first).toMatchObject({ status: "dispatch", delivery: { status: "uncertain" } });
    expect(throwingSend).toHaveBeenCalledTimes(1);

    const retry = await throwController.followUp({
      spokenTarget: "work-build-2",
      instruction: "Check logs",
      utteranceId: "utt-throw",
    });
    expect(retry).toMatchObject({ status: "refused", reason: "unknown-receipt" });
    expect(throwingSend).toHaveBeenCalledTimes(1);
  });
});
