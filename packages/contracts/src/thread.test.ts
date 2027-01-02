import { expect, it } from "vitest";
import { ThreadWithoutFolder, decodeThreadWithoutFolder } from "./folderlessThreads";
import { ThreadWithCheckout, decodeThreadWithCheckout } from "./checkoutThreads";
import { decodeThread, decodeThreadId, ThreadId, type Thread } from "./thread";
import { decodeThreadWithFolderGrant, ThreadWithFolderGrant } from "./folderThreads";

const now = "2026-12-28T09:00:00.000Z";
const base = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Review",
  lifecycle: "active",
  providerInstanceId: "00000000-0000-4000-8000-000000000002",
  modelId: "model",
  pinned: true,
  version: 1,
  createdAt: now,
  updatedAt: now,
};
const projectId = "00000000-0000-4000-8000-000000000003";
const conversation = {
  ...base,
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be concise.",
};
const folder = { ...base, projectId, access: "ask-first" };
const checkout = {
  ...base,
  projectId,
  bindingRevisionId: "00000000-0000-4000-8000-000000000004",
  repositoryId: "repo_" + "1".repeat(64),
  checkoutId: "00000000-0000-4000-8000-000000000005",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "review",
    remoteName: "origin",
    proposedBaseRepository: "team/project",
    proposedBaseBranch: "main",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
};

it("gives every route the same branded thread ID", () => {
  for (const codec of [ThreadWithoutFolder, ThreadWithFolderGrant, ThreadWithCheckout])
    expect(codec.fields.id).toBe(ThreadId);
  expect(decodeThreadId(base.id)).toBe(base.id);
  expect(() => decodeThreadId("invalid")).toThrow();
});

it("reads existing snapshots as one record and preserves the workspace and tools restriction", () => {
  const threads: ReadonlyArray<Thread> = [
    decodeThreadWithoutFolder({ ...conversation, projectId }),
    decodeThreadWithoutFolder({ ...conversation, toolsOff: true, restartContinuationOff: true }),
    decodeThreadWithFolderGrant({ ...base, projectId }),
    decodeThreadWithCheckout(checkout),
  ];
  for (const thread of threads) {
    expect(decodeThread(JSON.parse(JSON.stringify(thread)))).toEqual(thread);
    expect(thread).not.toHaveProperty("mode");
  }
  expect(threads[2]?.access).toBe("ask-first");
});

it("round-trips every checkout field through the shared record and back to the checkout API", () => {
  const other = "00000000-0000-4000-8000-000000000006";
  const workerId = "00000000-0000-4000-8000-000000000007";
  const later = "2026-12-28T11:00:00.000Z";
  const snapshots = [
    {
      ...checkout,
      linkedCheckouts: [{ checkoutId: other, repositoryId: "repo_" + "2".repeat(64), label: "UI" }],
      workingFolderId: "folder_" + "3".repeat(64),
      workingDirectory: "packages/ui",
      coordinator: true,
      coordinatorBounds: { wakesPerHour: 4, rounds: 2 },
      coordinatorDoneWhen: { items: [{ kind: "thread-done", threadId: workerId }] },
      coordinatorScope: {
        projects: [{ projectId: other, entryId: workerId, addedAt: now }],
        folders: [{ projectId: other, folderId: "folder_" + "4".repeat(64) }],
        removed: [{ projectId: checkout.id, entryId: other, removedAt: later }],
      },
      coordinatorWorkerLevel: "auto-accept-edits",
      coordinatorChoices: { defaultFlow: "Changes" },
      messageWake: true,
      helperModel: { kind: "model-roles" },
      modelOptionValues: { effort: "high" },
      offeredExtensionIds: [other],
      documentDelivery: "native-artifacts",
      browserTaskProfile: "project",
      strict: true,
      autoApprove: true,
      autoSettle: "never",
    },
    {
      ...checkout,
      id: other,
      coordinatorDirection: {
        directionId: workerId,
        coordinatorThreadId: checkout.id,
        since: now,
        wake: true,
      },
    },
    {
      ...checkout,
      id: workerId,
      coordinatorThreadId: checkout.id,
      coordinatorMode: "code",
      coordinatorChoice: { role: "deep", rank: "chosen" },
      coordinatorFlow: "Changes",
      coordinatorAfter: [other],
      coordinatorWakeOff: true,
      executionPolicy: "plan",
      planReturnPolicy: "auto-accept-edits",
      profileId: other,
      profileDisplayName: "Reviewer",
      profileContext: {
        displayName: "Reviewer",
        instructions: "Review the diff.",
        approvedSkillIds: ["review"],
      },
      toolConstraints: ["read", "search"],
      forkedFrom: { threadId: checkout.id, throughOperationId: other },
      lifecycle: "waiting",
      snooze: { at: now, until: later, checkWaitGeneration: other },
    },
    {
      ...checkout,
      executionPolicy: "full-access",
      fullAccessSandbox: true,
      fullAccessRunFlag: true,
      restartContinuationOff: true,
      lifecycle: "interrupted",
      usageResume: {
        status: "scheduled",
        record: {
          threadId: checkout.id,
          turnId: other,
          providerInstanceId: base.providerInstanceId,
          usageLimit: { kind: "temporary", resetsAt: later },
          scheduledAt: now,
          resetsAt: later,
        },
      },
      usageLimitHandoff: { providerInstanceId: other, continuesTurn: true },
      providerHandoff: {
        previousProviderInstanceId: other,
        previousModelId: "previous",
        nextProviderInstanceId: base.providerInstanceId,
        nextModelId: base.modelId,
        changedAt: now,
      },
    },
    {
      ...checkout,
      permissionPersistence: "project-default",
      lifecycle: "archived",
      pinned: false,
      markedDoneAt: later,
      completionReceiptId: other,
      putAwayForPullRequests: [{ baseRepository: "team/project", number: 12 }],
      unlinkedPullRequests: [{ owner: "team", repository: "project", number: 9, unlinkedAt: now }],
      linkedPullRequests: [{ owner: "team", repository: "project", number: 8, linkedAt: now }],
      completedAt: later,
      settledBy: "person",
      settledFrom: { at: later, activityAt: now },
      unsettledAt: now,
      quietUpdate: { at: later, activityAt: now },
      updatedAt: later,
    },
  ];
  for (const snapshot of snapshots) {
    const stored = decodeThread(decodeThreadWithCheckout(snapshot));
    expect(stored).toStrictEqual(snapshot);
    expect(decodeThreadWithCheckout(JSON.parse(JSON.stringify(stored)))).toStrictEqual(snapshot);
  }
  // The retired switch is accepted on input and intentionally absent on replay.
  expect(decodeThread({ ...checkout, sandboxOff: true })).toStrictEqual(checkout);
  const covered = new Set([
    "sandboxOff",
    ...snapshots.flatMap((snapshot) => Object.keys(snapshot)),
  ]);
  expect(covered).toEqual(new Set(Object.keys(ThreadWithCheckout.fields)));
});

it.each([
  base,
  { ...conversation, mode: "code" },
  { ...conversation, toolsOff: true, restartContinuationOff: true, projectId },
  { ...conversation, executionPolicy: "approval-gated" },
  { ...folder, toolsOff: true },
  { ...folder, checkoutId: checkout.checkoutId },
  { ...folder, linkedCheckouts: [] },
  { ...folder, toolConstraints: ["edit"] },
  { ...folder, lifecycle: "waiting" },
  { ...checkout, access: "full-access" },
  { ...checkout, toolsOff: true },
  { ...checkout, permissionPersistence: undefined },
  { ...checkout, executionPolicy: undefined },
  { ...checkout, deliveryTarget: undefined },
  { ...checkout, lifecycle: "deleting" },
  { ...checkout, projectId: undefined },
])("refuses incomplete or mixed authority in record %#", (input) => {
  expect(() => decodeThread(input)).toThrow();
});

it("keeps at most fifty pull requests a person linked to a thread by hand", () => {
  const linked = (count: number) => ({
    ...checkout,
    linkedPullRequests: Array.from({ length: count }, (_, index) => ({
      owner: "team",
      repository: "project",
      number: index + 1,
      linkedAt: now,
    })),
  });
  expect(decodeThreadWithCheckout(checkout)).not.toHaveProperty("linkedPullRequests");
  expect(decodeThreadWithCheckout(linked(50)).linkedPullRequests).toHaveLength(50);
  expect(() => decodeThreadWithCheckout(linked(51))).toThrow();
});
