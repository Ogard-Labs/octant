import { describe, expect, it } from "vitest";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { decodeThread } from "@octant/contracts/thread";
import { decodeThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { threadActivityTime } from "./threadCompletionPolicy";
import { createThread, editThread } from "./threadLifecycle";

function date(day: number) {
  return decodeUtcTimestamp(`2026-12-${String(day).padStart(2, "0")}T00:00:00.000Z`);
}

const start = date(1);
const rename = date(2);
const pin = date(3);
const snooze = date(4);
const settle = date(5);
const undo = date(6);
const archive = date(7);
const restore = date(8);
const base = {
  id: "10000000-0000-4000-8000-000000000001",
  title: "Notes",
  lifecycle: "active",
  providerInstanceId: "10000000-0000-4000-8000-000000000002",
  modelId: "model",
  createdAt: start,
  updatedAt: start,
  version: 1,
};
const projectId = "10000000-0000-4000-8000-000000000003";
const text = {
  ...base,
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be concise.",
};
const folder = { ...base, projectId, access: "plan", strict: true };
const checkout = {
  ...base,
  projectId,
  bindingRevisionId: "10000000-0000-4000-8000-000000000004",
  repositoryId: "repo_" + "4".repeat(64),
  checkoutId: "10000000-0000-4000-8000-000000000005",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "review",
    remoteName: "origin",
    proposedBaseRepository: "team/project",
    proposedBaseBranch: "main",
    outcomeKind: "opened-pr",
    confirmedAt: start,
  },
};

describe("thread lifecycle", () => {
  it.each([
    ["memory", decodeThread({ ...text, projectId })],
    ["tools off", decodeThread({ ...text, toolsOff: true, restartContinuationOff: true })],
    ["folder", decodeThread(folder)],
    ["checkout", decodeThread(checkout)],
  ] as const)(
    "keeps the same identity and grants under %s while changing the record once per edit",
    (_, expected) => {
      const { version: _version, lifecycle: _lifecycle, updatedAt: _updatedAt, ...seed } = expected;
      const thread = Object.freeze(createThread(seed));
      expect(thread).toEqual(expected);
      const renamed = editThread(thread, { kind: "rename", title: "Plans" }, rename);
      const pinned = editThread(renamed, { kind: "pin", pinned: true }, pin);
      expect(pinned).toMatchObject({ title: "Plans", pinned: true, version: 3, updatedAt: pin });
      expect(threadActivityTime(pinned)).toBe(start);
      const snoozed = editThread(
        pinned,
        { kind: "snooze", snooze: { until: restore, duringTurn: true } },
        snooze,
      );
      expect(snoozed.snooze).toEqual({ at: snooze, until: restore, duringTurn: true });
      const settled = editThread(snoozed, { kind: "settle", by: "person" }, settle);
      expect(settled).not.toHaveProperty("pinned");
      expect(settled).not.toHaveProperty("snooze");
      expect(settled.settledFrom).toEqual({ at: settle, activityAt: start });
      const reopened = editThread(settled, { kind: "reopen", undoesSettle: true }, undo);
      expect(threadActivityTime(reopened)).toBe(start);
      expect(reopened).not.toHaveProperty("completedAt");
      const archived = editThread(reopened, { kind: "archive" }, archive);
      expect(archived.lifecycle).toBe("archived");
      expect(editThread(archived, { kind: "restore" }, restore)).toEqual({
        ...thread,
        title: "Plans",
        quietUpdate: { at: undo, activityAt: start },
        unsettledAt: undo,
        version: 8,
        updatedAt: restore,
      });
      expect(thread).toEqual(expected);
    },
  );

  it("rejects mixed grants during creation", () => {
    const restricted = decodeThread({ ...text, toolsOff: true, restartContinuationOff: true });
    expect(() => createThread({ ...restricted, access: "full-access" })).toThrow();
  });

  it.each([
    { executionPolicy: "plan", planReturnPolicy: "approval-gated" },
    { executionPolicy: "approval-gated", autoApprove: true },
    { executionPolicy: "auto-accept-edits", permissionPersistence: "project-default" },
    { executionPolicy: "full-access", fullAccessSandbox: true, fullAccessRunFlag: true },
  ])("keeps $executionPolicy and checkout capabilities through ordinary edits", (posture) => {
    const expected = decodeThreadWithCheckout({
      ...checkout,
      ...posture,
      strict: true,
      workingDirectory: "packages/app",
      linkedCheckouts: [
        {
          checkoutId: "10000000-0000-4000-8000-000000000006",
          repositoryId: "repo_" + "5".repeat(64),
          label: "Library",
        },
      ],
      toolConstraints: ["read", "edit"],
      profileContext: { displayName: "Builder", approvedSkillIds: ["build"] },
      coordinator: true,
      coordinatorBounds: { rounds: 2 },
    });
    const { lifecycle: _lifecycle, updatedAt: _updatedAt, version: _version, ...seed } = expected;
    const created = createThread(seed);
    expect(created).toStrictEqual(expected);
    const renamed = editThread(created, { kind: "rename", title: "Ship" }, rename);
    const archived = editThread(renamed, { kind: "archive" }, archive);
    const restored = editThread(archived, { kind: "restore" }, restore);
    expect(decodeThreadWithCheckout(restored)).toStrictEqual({
      ...expected,
      title: "Ship",
      version: 4,
      quietUpdate: { at: rename, activityAt: start },
      updatedAt: restore,
    });
  });

  it("keeps provider and helper defaults absent until the host supplies a choice", () => {
    const seed = decodeThread(folder);
    const defaults = createThread({
      ...seed,
      modelOptionValues: undefined,
      helperModel: undefined,
    });
    expect(defaults).not.toHaveProperty("modelOptionValues");
    expect(defaults).not.toHaveProperty("helperModel");
    const choices = {
      modelOptionValues: { effort: "high" },
      helperModel: { kind: "thread-model" },
    } as const;
    expect(createThread({ ...seed, ...choices })).toEqual({ ...seed, ...choices });
  });

  it("does not backdate a reopen after another edit or an automatic settle", () => {
    const thread = decodeThread(text);
    const settled = editThread(thread, { kind: "settle", by: "agent" }, rename);
    const pinned = editThread(settled, { kind: "pin", pinned: true }, pin);
    const unpinned = editThread(pinned, { kind: "pin", pinned: false }, snooze);
    expect(unpinned).not.toHaveProperty("pinned");
    expect(threadActivityTime(unpinned)).toBe(rename);
    const inactive = editThread(thread, { kind: "settle", by: "inactivity" }, settle);
    expect(inactive).not.toHaveProperty("settledFrom");
    for (const current of [unpinned, inactive]) {
      const reopened = editThread(current, { kind: "reopen", undoesSettle: true }, undo);
      expect(threadActivityTime(reopened)).toBe(undo);
      expect(reopened).not.toHaveProperty("settledFrom");
    }
  });

  it("preserves Done on wake and drops it on reopen, including folder completion evidence", () => {
    const marked = decodeThread({
      ...folder,
      markedDoneAt: start,
      completionConfirmed: true,
      completionEvidence: { deliveryTarget: "Outline", satisfactionEvidence: "Reviewed" },
      autoSettle: "never",
    });
    const parked = editThread(marked, { kind: "snooze", snooze: { until: restore } }, snooze);
    const awake = editThread(parked, { kind: "wake" }, undo);
    expect(awake).toMatchObject({
      markedDoneAt: start,
      completionConfirmed: true,
      autoSettle: "never",
    });
    const open = editThread(parked, { kind: "reopen" }, undo);
    expect(open).not.toHaveProperty("completionConfirmed");
    expect(open).not.toHaveProperty("completionEvidence");
    expect(open).not.toHaveProperty("markedDoneAt");
    expect(open.autoSettle).toBe("never");
    expect(
      editThread(open, { kind: "auto-settle", choice: "default" }, restore),
    ).not.toHaveProperty("autoSettle");
  });

  it("clears only the checkout's check snooze when archiving and preserves the checkout Done mark when restoring", () => {
    const marked = decodeThread({
      ...checkout,
      markedDoneAt: start,
      snooze: { until: restore, at: snooze, checkWaitGeneration: base.id },
    });
    const archived = editThread(marked, { kind: "archive" }, archive);
    expect(archived).not.toHaveProperty("snooze");
    expect(editThread(archived, { kind: "restore" }, restore).markedDoneAt).toBe(start);
    const timed = decodeThread({ ...checkout, snooze: { until: restore, at: snooze } });
    expect(editThread(timed, { kind: "archive" }, archive).snooze).toEqual(timed.snooze);
    const completed = decodeThread({
      ...folder,
      completionConfirmed: true,
      markedDoneAt: start,
      lifecycle: "archived",
    });
    expect(editThread(completed, { kind: "restore" }, restore)).not.toHaveProperty(
      "completionConfirmed",
    );
  });
});
