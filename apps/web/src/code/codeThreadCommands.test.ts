import type { ThreadWithCheckout } from "@octant/contracts/code";
import { decodeThreadWithCheckout } from "@octant/contracts/code";
import { decodeAggregateVersion, decodeUtcTimestamp, type ThreadId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  archiveCodeThread,
  completeCodeThread,
  findThreadWithCheckout,
  pinCodeThread,
  renameCodeThread,
  restoreCodeThreadDoneMark,
  reopenCodeThread,
  setCodeThreadCoordinatorChoices,
  snoozeCodeThread,
  wakeCodeThread,
} from "./codeThreadCommands";

const thread = decodeThreadWithCheckout({
  id: "10000000-0000-4000-8000-000000000001",
  projectId: "20000000-0000-4000-8000-000000000001",
  checkoutId: "40000000-0000-4000-8000-000000000001",
  bindingRevisionId: "30000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  providerInstanceId: "50000000-0000-4000-8000-000000000001",
  modelId: "model",
  title: "Thread",
  lifecycle: "active",
  pinned: false,
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "main",
    remoteName: "origin",
    proposedBaseRepository: "repo",
    proposedBaseBranch: "main",
    outcomeKind: "local-implementation",
    confirmedAt: "2026-07-21T12:00:00.000Z",
  },
  version: 7,
  createdAt: "2026-07-21T12:00:00.000Z",
  updatedAt: "2026-07-21T12:00:00.000Z",
});

describe("Code thread commands", () => {
  it.each([
    ["renames a thread", renameCodeThread(thread, "Renamed"), "rename-code-thread"],
    ["pins a thread", pinCodeThread(thread, true), "pin-code-thread"],
    ["archives a thread", archiveCodeThread(thread), "change-code-thread-lifecycle"],
    ["completes a thread", completeCodeThread(thread), "complete-code-thread"],
    ["reopens a thread", reopenCodeThread(thread), "reopen-code-thread"],
    [
      "restores an old Done mark on Undo",
      restoreCodeThreadDoneMark(thread),
      "mark-code-thread-done",
    ],
    [
      "snoozes a thread",
      snoozeCodeThread(thread, decodeUtcTimestamp("2026-07-22T12:00:00.000Z")),
      "snooze-code-thread",
    ],
    ["wakes a thread", wakeCodeThread(thread), "wake-code-thread"],
    [
      "changes a coordinator's own choices",
      setCodeThreadCoordinatorChoices(thread, { reviewFlows: "off" }),
      "set-code-thread-coordinator-choices",
    ],
  ])("%s with the observed version", (_description, command, kind) => {
    expect(command).toMatchObject({ kind, expectedVersion: thread.version });
  });

  it("keeps Undo at its preceding command's version even when the thread is newer", () => {
    const expectedVersion = decodeAggregateVersion(5);
    for (const command of [
      pinCodeThread(thread, true, expectedVersion),
      completeCodeThread(thread, expectedVersion),
      reopenCodeThread(thread, { expectedVersion }),
      restoreCodeThreadDoneMark(thread, expectedVersion),
    ]) {
      expect(command).toMatchObject({ expectedVersion });
    }
  });

  it("marks the Undo of a Settle only where the host recorded that Settle", () => {
    const at = decodeUtcTimestamp("2026-07-21T13:00:00.000Z");
    const settled: ThreadWithCheckout = {
      ...thread,
      completedAt: at,
      settledFrom: { at, activityAt: thread.updatedAt },
    };
    expect(reopenCodeThread(settled, { undoesSettle: true })).toMatchObject({
      undoesSettle: true,
    });
    // A host that predates the mark records no Settle, and would refuse the field.
    const unrecorded = reopenCodeThread({ ...thread, completedAt: at }, { undoesSettle: true });
    expect(unrecorded).not.toHaveProperty("undoesSettle");
    expect(reopenCodeThread(settled)).not.toHaveProperty("undoesSettle");
  });

  it("sends a coordinator's choices whole, so a part left out returns to the Project's", () => {
    expect(setCodeThreadCoordinatorChoices(thread, {})).toEqual({
      kind: "set-code-thread-coordinator-choices",
      threadId: thread.id,
      expectedVersion: thread.version,
      choices: {},
    });
  });

  it("finds a thread by its branded identifier", () => {
    expect(findThreadWithCheckout([thread], String(thread.id) as ThreadId)).toBe(thread);
  });

  it("returns no thread for an unknown identifier", () => {
    expect(
      findThreadWithCheckout([thread], "10000000-0000-4000-8000-000000000099" as ThreadId),
    ).toBeUndefined();
  });
});
