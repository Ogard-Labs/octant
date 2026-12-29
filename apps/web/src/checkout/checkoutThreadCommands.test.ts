import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { decodeThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { decodeAggregateVersion, decodeUtcTimestamp, type ThreadId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  archiveCheckoutThread,
  completeCheckoutThread,
  findThreadWithCheckout,
  pinCheckoutThread,
  renameCheckoutThread,
  restoreCheckoutThreadDoneMark,
  reopenCheckoutThread,
  setCheckoutThreadCoordinatorChoices,
  snoozeCheckoutThread,
  wakeCheckoutThread,
} from "./checkoutThreadCommands";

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

describe("Checkout thread commands", () => {
  it.each([
    ["renames a thread", renameCheckoutThread(thread, "Renamed"), THREAD_COMMAND.checkout.rename],
    ["pins a thread", pinCheckoutThread(thread, true), THREAD_COMMAND.checkout.pin],
    ["archives a thread", archiveCheckoutThread(thread), THREAD_COMMAND.checkout.changeLifecycle],
    ["completes a thread", completeCheckoutThread(thread), THREAD_COMMAND.checkout.complete],
    ["reopens a thread", reopenCheckoutThread(thread), THREAD_COMMAND.checkout.reopen],
    [
      "restores an old Done mark on Undo",
      restoreCheckoutThreadDoneMark(thread),
      THREAD_COMMAND.checkout.markDone,
    ],
    [
      "snoozes a thread",
      snoozeCheckoutThread(thread, decodeUtcTimestamp("2026-07-22T12:00:00.000Z")),
      THREAD_COMMAND.checkout.snooze,
    ],
    ["wakes a thread", wakeCheckoutThread(thread), THREAD_COMMAND.checkout.wake],
    [
      "changes a coordinator's own choices",
      setCheckoutThreadCoordinatorChoices(thread, { reviewFlows: "off" }),
      THREAD_COMMAND.checkout.setCoordinatorChoices,
    ],
  ])("%s with the observed version", (_description, command, kind) => {
    expect(command).toMatchObject({ kind, expectedVersion: thread.version });
  });

  it("keeps Undo at its preceding command's version even when the thread is newer", () => {
    const expectedVersion = decodeAggregateVersion(5);
    for (const command of [
      pinCheckoutThread(thread, true, expectedVersion),
      completeCheckoutThread(thread, expectedVersion),
      reopenCheckoutThread(thread, { expectedVersion }),
      restoreCheckoutThreadDoneMark(thread, expectedVersion),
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
    expect(reopenCheckoutThread(settled, { undoesSettle: true })).toMatchObject({
      undoesSettle: true,
    });
    // A host that predates the mark records no Settle, and would refuse the field.
    const unrecorded = reopenCheckoutThread({ ...thread, completedAt: at }, { undoesSettle: true });
    expect(unrecorded).not.toHaveProperty("undoesSettle");
    expect(reopenCheckoutThread(settled)).not.toHaveProperty("undoesSettle");
  });

  it("sends a coordinator's choices whole, so a part left out returns to the Project's", () => {
    expect(setCheckoutThreadCoordinatorChoices(thread, {})).toEqual({
      kind: THREAD_COMMAND.checkout.setCoordinatorChoices,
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
