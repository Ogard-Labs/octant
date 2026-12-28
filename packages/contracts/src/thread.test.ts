import { expect, it } from "vitest";
import { ThreadWithoutFolder, decodeThreadWithoutFolder } from "./chat";
import { ThreadWithCheckout, decodeThreadWithCheckout } from "./code";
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

it.each([
  base,
  { ...conversation, mode: "code" },
  { ...conversation, toolsOff: true, restartContinuationOff: true, projectId },
  { ...conversation, executionPolicy: "approval-gated" },
  { ...folder, toolsOff: true },
  { ...folder, checkoutId: checkout.checkoutId },
  { ...folder, lifecycle: "waiting" },
  { ...checkout, access: "full-access" },
  { ...checkout, lifecycle: "deleting" },
  { ...checkout, projectId: undefined },
])("refuses incomplete or mixed authority in record %#", (input) => {
  expect(() => decodeThread(input)).toThrow();
});
