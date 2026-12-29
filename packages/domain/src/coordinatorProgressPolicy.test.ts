import { describe, expect, it } from "vitest";
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  deriveCoordinatorProgress,
  reconcileCoordinatorProgress,
  resolveCoordinatorProgressText,
} from "./coordinatorProgressPolicy";

const T1 = "2026-12-29T10:00:00.000Z";
const T2 = "2026-12-29T10:05:00.000Z";
const T3 = "2026-12-29T10:10:00.000Z";

describe("coordinator progress policy", () => {
  it("explains when a worker is waiting on checks or approval and carries viewer-safe genericText", () => {
    const waitingChecks = deriveCoordinatorProgress({
      coordinator: { threadId: "coord-1", updatedAt: T1 },
      workers: [
        {
          threadId: "w-1",
          title: "Installer review",
          hasPendingChecks: true,
          updatedAt: T2,
        },
      ],
      allowWorkerTitles: true,
    });
    expect(waitingChecks).toEqual({
      text: "Installer review is waiting on checks",
      genericText: "1 worker is waiting on checks",
      kind: "waiting",
      updatedAt: decodeUtcTimestamp(T2),
    });

    const approval = deriveCoordinatorProgress({
      coordinator: { threadId: "coord-1", updatedAt: T1 },
      workers: [
        {
          threadId: "w-1",
          title: "Installer review",
          awaitingKind: "approval",
          updatedAt: T2,
        },
      ],
      allowWorkerTitles: true,
    });
    expect(approval).toEqual({
      text: "Installer review is waiting for your approval",
      genericText: "1 worker is waiting for your approval",
      kind: "blocked",
      updatedAt: decodeUtcTimestamp(T2),
    });
    expect(resolveCoordinatorProgressText(approval, { allowWorkerTitles: false })).toBe(
      "1 worker is waiting for your approval",
    );
    expect(resolveCoordinatorProgressText(approval, { allowWorkerTitles: true })).toBe(
      "Installer review is waiting for your approval",
    );
  });

  it("prioritizes a newer failure over an earlier working update", () => {
    const working = deriveCoordinatorProgress({
      coordinator: { threadId: "coord-1", updatedAt: T1 },
      workers: [{ threadId: "w-1", title: "Release build", executing: true, updatedAt: T1 }],
      allowWorkerTitles: true,
    });
    expect(working?.kind).toBe("working");

    const failed = deriveCoordinatorProgress({
      coordinator: { threadId: "coord-1", updatedAt: T1 },
      workers: [{ threadId: "w-1", title: "Release build", latestTurnFailed: true, updatedAt: T2 }],
      allowWorkerTitles: true,
    });
    expect(failed).toEqual({
      text: "Release build failed",
      genericText: "1 worker failed",
      kind: "failed",
      updatedAt: decodeUtcTimestamp(T2),
    });

    const reconciled = reconcileCoordinatorProgress(working, failed, { hasFailure: true });
    expect(reconciled).toEqual(failed);
  });

  it("retires a stale working summary when a failure arrives without a replacement summary", () => {
    const working = {
      text: "Release build is running",
      kind: "working" as const,
      updatedAt: decodeUtcTimestamp(T2),
    };
    expect(reconcileCoordinatorProgress(working, undefined, { hasFailure: true })).toBeUndefined();
    expect(
      reconcileCoordinatorProgress(working, undefined, { hasPendingRequest: true }),
    ).toBeUndefined();
    expect(reconcileCoordinatorProgress(working, undefined, { settled: true })).toBeUndefined();
  });

  it("ignores an older update arriving late and retires summaries past a rewind", () => {
    const newer = {
      text: "2 workers finished",
      kind: "changed" as const,
      updatedAt: decodeUtcTimestamp(T3),
    };
    const lateOlder = {
      text: "1 worker running",
      kind: "working" as const,
      updatedAt: decodeUtcTimestamp(T1),
    };
    expect(reconcileCoordinatorProgress(newer, lateOlder, {})).toEqual(newer);
    expect(reconcileCoordinatorProgress(newer, lateOlder, { rewoundTo: T2 })).toEqual(lateOlder);
  });

  it("omits worker titles and tool arguments by default and for restricted viewers", () => {
    const defaultLine = deriveCoordinatorProgress({
      coordinator: { threadId: "coord-1", updatedAt: T1 },
      workers: [
        {
          threadId: "w-1",
          title: "Secret payroll migration",
          executing: true,
          liveStep: { kind: "tool", tool: "shell", argument: "cat secret.env" },
          updatedAt: T2,
        },
      ],
    });
    expect(defaultLine).toEqual({
      text: "1 worker running",
      kind: "working",
      updatedAt: decodeUtcTimestamp(T2),
    });

    const restrictedLine = deriveCoordinatorProgress({
      coordinator: { threadId: "coord-1", updatedAt: T1 },
      workers: [
        {
          threadId: "w-1",
          title: "Secret payroll migration",
          executing: true,
          liveStep: { kind: "tool", tool: "shell", argument: "cat secret.env" },
          updatedAt: T2,
        },
      ],
      allowWorkerTitles: false,
    });
    expect(restrictedLine).toEqual({
      text: "1 worker running",
      kind: "working",
      updatedAt: decodeUtcTimestamp(T2),
    });
  });

  it("requires positive completion evidence before emitting finished and uses the completion timestamp", () => {
    // A worker with only a title and generic timestamp (no completed turn) must NOT say finished.
    expect(
      deriveCoordinatorProgress({
        coordinator: { threadId: "coord-1", updatedAt: T1 },
        workers: [{ threadId: "w-1", title: "Fresh worker", updatedAt: T3 }],
        allowWorkerTitles: true,
      }),
    ).toBeUndefined();

    // A worker with positively observed completion emits finished with the completion timestamp.
    expect(
      deriveCoordinatorProgress({
        coordinator: { threadId: "coord-1", updatedAt: T1 },
        workers: [
          {
            threadId: "w-1",
            title: "Docs worker",
            lastTurnCompletedAt: T2,
            updatedAt: T3,
          },
        ],
        allowWorkerTitles: true,
      }),
    ).toEqual({
      text: "Docs worker finished",
      genericText: "1 worker finished",
      kind: "changed",
      updatedAt: decodeUtcTimestamp(T2),
    });
  });

  it("returns undefined for settled or idle coordinators with no active workers", () => {
    expect(
      deriveCoordinatorProgress({
        coordinator: { threadId: "coord-1", updatedAt: T1 },
        workers: [],
      }),
    ).toBeUndefined();
    expect(
      deriveCoordinatorProgress({
        coordinator: { threadId: "coord-1", completedAt: T2, updatedAt: T2 },
        workers: [{ threadId: "w-1", title: "Docs", executing: true, updatedAt: T2 }],
      }),
    ).toBeUndefined();
  });
});
