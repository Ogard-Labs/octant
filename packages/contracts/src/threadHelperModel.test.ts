import { THREAD_COMMAND } from "./threadProtocol";
import { describe, expect, it } from "vitest";
import { decodeFolderlessThreadCommand, decodeThreadWithoutFolder } from "./folderlessThreads";
import { decodeCheckoutThreadCommand, decodeThreadWithCheckout } from "./checkoutThreads";
import {
  decodeNativeHarnessRoutingSettings,
  decodeUpdateNativeHarnessRoutingSettings,
  DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
} from "./nativeHarnessRouting";
import { decodeThreadHelperModel } from "./threadHelperModel";
import { decodeThreadWithFolderGrant, decodeFolderThreadCommand } from "./folderThreads";

const now = "2026-07-26T21:00:00.000Z";
const ids = {
  thread: "10000000-0000-4000-8000-000000000001",
  project: "20000000-0000-4000-8000-000000000001",
  bindingRevision: "30000000-0000-4000-8000-000000000001",
  checkout: "40000000-0000-4000-8000-000000000001",
  provider: "60000000-0000-4000-8000-000000000001",
} as const;

const picked = {
  kind: "model",
  providerInstanceId: ids.provider,
  modelId: "model-b",
  reasoning: "high",
} as const;
const choices = [{ kind: "thread-model" }, { kind: "model-roles" }, picked] as const;

const folderlessThread = {
  id: ids.thread,
  title: "A chat",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "model-a",
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be calm, direct, and useful.",
  version: 1,
  createdAt: now,
  updatedAt: now,
} as const;

const folderThread = {
  id: ids.thread,
  projectId: ids.project,
  title: "Release notes",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "model-a",
  version: 1,
  createdAt: now,
  updatedAt: now,
} as const;

const checkoutThread = {
  id: ids.thread,
  projectId: ids.project,
  bindingRevisionId: ids.bindingRevision,
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: ids.checkout,
  title: "A change",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/a-change",
    remoteName: "origin",
    proposedBaseRepository: "octocat/octant",
    proposedBaseBranch: "development",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
} as const;

describe("a thread's choice of the model its agents run on", () => {
  it("decodes the thread's model, model roles and one picked model, and nothing else", () => {
    for (const choice of choices) expect(decodeThreadHelperModel(choice)).toEqual(choice);
    const { reasoning: _level, ...withoutLevel } = picked;
    expect(decodeThreadHelperModel(withoutLevel)).toEqual(withoutLevel);
    expect(() => decodeThreadHelperModel({ kind: "settings" })).toThrow();
    expect(() => decodeThreadHelperModel({ kind: "model" })).toThrow();
    expect(() => decodeThreadHelperModel({ ...picked, reasoning: "" })).toThrow();
    expect(() => decodeThreadHelperModel({ kind: "thread-model", modelId: "model-b" })).toThrow();
  });

  it("is absent by default on a text, folder and checkout thread, so a stored record decodes unchanged", () => {
    expect(decodeThreadWithoutFolder(folderlessThread)).not.toHaveProperty("helperModel");
    expect(decodeThreadWithFolderGrant(folderThread)).not.toHaveProperty("helperModel");
    const code = decodeThreadWithCheckout(checkoutThread);
    expect(code).toEqual(checkoutThread);
    expect(code).not.toHaveProperty("helperModel");
  });

  it("is kept on a text, folder and checkout thread's own record", () => {
    for (const helperModel of choices) {
      expect(decodeThreadWithoutFolder({ ...folderlessThread, helperModel }).helperModel).toEqual(
        helperModel,
      );
      expect(decodeThreadWithFolderGrant({ ...folderThread, helperModel }).helperModel).toEqual(
        helperModel,
      );
      expect(decodeThreadWithCheckout({ ...checkoutThread, helperModel }).helperModel).toEqual(
        helperModel,
      );
    }
    expect(() =>
      decodeThreadWithCheckout({ ...checkoutThread, helperModel: "model-roles" }),
    ).toThrow();
  });

  it("is set and cleared by a versioned command in each mode", () => {
    const command = { threadId: ids.thread, expectedVersion: 3 };
    for (const [decode, kind] of [
      [decodeFolderlessThreadCommand, THREAD_COMMAND.text.setHelperModel],
      [decodeFolderThreadCommand, THREAD_COMMAND.folder.setHelperModel],
      [decodeCheckoutThreadCommand, THREAD_COMMAND.checkout.setHelperModel],
    ] as const) {
      expect(decode({ kind, ...command, helperModel: picked })).toEqual({
        kind,
        ...command,
        helperModel: picked,
      });
      // Leaving the choice out returns the thread to Settings.
      expect(decode({ kind, ...command })).not.toHaveProperty("helperModel");
      expect(() => decode({ kind, threadId: ids.thread, helperModel: picked })).toThrow();
    }
  });

  it("rides a creation command beside the model, absent by default", () => {
    const chat = { kind: THREAD_COMMAND.text.create, title: "A chat" } as const;
    expect(decodeFolderlessThreadCommand(chat)).not.toHaveProperty("helperModel");
    expect(decodeFolderlessThreadCommand({ ...chat, helperModel: picked })).toMatchObject({
      helperModel: picked,
    });
    const work = {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Release notes",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.bindingRevision,
      workingDirectory: ".",
    } as const;
    expect(decodeFolderThreadCommand(work)).not.toHaveProperty("helperModel");
    expect(
      decodeFolderThreadCommand({ ...work, helperModel: { kind: "model-roles" } }),
    ).toMatchObject({ helperModel: { kind: "model-roles" } });
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.create,
        thread: { ...checkoutThread, helperModel: { kind: "thread-model" } },
      }),
    ).toMatchObject({ thread: { helperModel: { kind: "thread-model" } } });
  });
});

describe("Choose agent models per thread", () => {
  const stored = { configuration: { slots: [], jobSlots: [] }, version: 3, updatedAt: now };

  it("is off when absent, so settings stored before it existed decode unchanged", () => {
    const settings = decodeNativeHarnessRoutingSettings(stored);
    expect(settings).toEqual(stored);
    expect(settings.helperModelsPerThread ?? false).toBe(false);
    expect(DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS).not.toHaveProperty("helperModelsPerThread");
  });

  it("decodes on and off, and refuses anything else", () => {
    for (const on of [true, false])
      expect(
        decodeNativeHarnessRoutingSettings({ ...stored, helperModelsPerThread: on })
          .helperModelsPerThread,
      ).toBe(on);
    expect(() =>
      decodeNativeHarnessRoutingSettings({ ...stored, helperModelsPerThread: "on" }),
    ).toThrow();
  });

  it("is carried by a change only when the change makes it", () => {
    const roleOnly = decodeUpdateNativeHarnessRoutingSettings({
      configuration: { slots: [], jobSlots: [] },
      expectedVersion: 4,
    });
    expect(roleOnly).not.toHaveProperty("helperModelsPerThread");
    expect(
      decodeUpdateNativeHarnessRoutingSettings({
        configuration: { slots: [], jobSlots: [] },
        helperModelsPerThread: true,
        expectedVersion: 4,
      }).helperModelsPerThread,
    ).toBe(true);
  });
});
