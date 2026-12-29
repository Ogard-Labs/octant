import { THREAD_COMMAND } from "./threadProtocol";
import { describe, expect, it } from "vitest";
import { decodeThreadId } from "./threadId";
import {
  decodeThreadWithFolderGrant,
  decodeFolderThreadBootstrap,
  decodeFolderThreadNavigation,
  decodeFolderThreadCommand,
  decodeFolderThreadCommandResult,
} from "./folderThreads";
import { decodeWorkspaceTab } from "./shell";

const now = "2026-07-26T21:00:00.000Z";

const ids = {
  thread: "00000000-0000-4000-8000-000000000101",
  project: "20000000-0000-4000-8000-000000000001",
  provider: "10000000-0000-4000-8000-000000000001",
  tab: "30000000-0000-4000-8000-000000000001",
} as const;

const threadFixture = {
  id: ids.thread,
  projectId: ids.project,
  title: "Release notes",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "gemma4:latest",
  version: 1,
  createdAt: now,
  updatedAt: now,
} as const;

describe("folder thread contracts", () => {
  it("brands ThreadId and rejects non-uuid values", () => {
    expect(decodeThreadId(ids.thread)).toBe(ids.thread);
    expect(() => decodeThreadId("not-a-uuid")).toThrow();
  });

  it("accepts Plan as the level Settings › Threads starts new threads at", () => {
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 1,
        defaultAccess: "plan",
      }),
    ).toMatchObject({ defaultAccess: "plan" });
  });

  it("decodes ThreadWithFolderGrant with required projectId and rejects excess fields", () => {
    // A thread journaled before access existed reads as ask-first.
    expect(decodeThreadWithFolderGrant(threadFixture)).toEqual({
      ...threadFixture,
      access: "ask-first",
    });
    expect(
      decodeThreadWithFolderGrant({ ...threadFixture, access: "auto-accept-edits" }).access,
    ).toBe("auto-accept-edits");
    // Work shares Code's levels, Full access, Auto and Plan included.
    expect(decodeThreadWithFolderGrant({ ...threadFixture, access: "full-access" }).access).toBe(
      "full-access",
    );
    expect(decodeThreadWithFolderGrant({ ...threadFixture, access: "auto" }).access).toBe("auto");
    expect(
      decodeThreadWithFolderGrant({ ...threadFixture, access: "plan", planReturnAccess: "auto" }),
    ).toMatchObject({ access: "plan", planReturnAccess: "auto" });
    // An approved plan never returns a thread to Full access.
    expect(() =>
      decodeThreadWithFolderGrant({
        ...threadFixture,
        access: "plan",
        planReturnAccess: "full-access",
      }),
    ).toThrow();
    expect(
      decodeThreadWithFolderGrant({
        ...threadFixture,
        workingDirectory: "research/brief",
      }),
    ).toMatchObject({ workingDirectory: "research/brief" });
    expect(() => decodeThreadWithFolderGrant({ ...threadFixture, projectId: undefined })).toThrow();
    expect(() => decodeThreadWithFolderGrant({ ...threadFixture, secret: "x" })).toThrow();
  });

  it("keeps sidebar navigation projection-only and requires explicit runtime state", () => {
    expect(
      decodeFolderThreadNavigation({
        threads: [threadFixture],
        runtime: [],
      }),
    ).toEqual({ threads: [{ ...threadFixture, access: "ask-first" }], runtime: [] });
    expect(() => decodeFolderThreadNavigation({ threads: [threadFixture] })).toThrow();
  });

  it("carries a due status line on a navigation runtime row, absent by default", () => {
    const runtime = decodeFolderThreadNavigation({
      threads: [threadFixture],
      runtime: [
        {
          threadId: ids.thread,
          executing: false,
          followUpDue: {
            date: "2026-07-20",
            text: "Offer v2 signature window closed",
            state: "overdue",
          },
        },
      ],
    }).runtime;
    expect(runtime[0]?.followUpDue).toEqual({
      date: "2026-07-20",
      text: "Offer v2 signature window closed",
      state: "overdue",
    });
    expect(
      decodeFolderThreadNavigation({
        threads: [threadFixture],
        runtime: [{ threadId: ids.thread, executing: false }],
      }).runtime[0],
    ).not.toHaveProperty("followUpDue");
    expect(() =>
      decodeFolderThreadNavigation({
        threads: [threadFixture],
        runtime: [
          {
            threadId: ids.thread,
            executing: false,
            followUpDue: { date: "20-07-2026", text: "Bad date", state: "overdue" },
          },
        ],
      }),
    ).toThrow();
  });

  it("lists when a thread's latest turn last moved on its runtime row, in a navigation read and in a bootstrap", () => {
    const lastTurnAt = "2026-07-20T22:00:00.000Z";
    const row = { threadId: ids.thread, executing: false };
    expect(
      decodeFolderThreadNavigation({ threads: [threadFixture], runtime: [{ ...row, lastTurnAt }] })
        .runtime[0]?.lastTurnAt,
    ).toBe(lastTurnAt);
    // Absent for a thread that never ran a turn, and from an older host.
    expect(
      decodeFolderThreadNavigation({ threads: [threadFixture], runtime: [row] }).runtime[0],
    ).not.toHaveProperty("lastTurnAt");
    expect(() =>
      decodeFolderThreadNavigation({
        threads: [threadFixture],
        runtime: [{ ...row, lastTurnAt: "2026-07-20" }],
      }),
    ).toThrow();
    expect(
      decodeFolderThreadBootstrap({ threads: [threadFixture], runtime: [{ ...row, lastTurnAt }] })
        .runtime,
    ).toEqual([{ ...row, lastTurnAt }]);
  });

  it("decodes create-work-thread command and bootstrap", () => {
    const create = decodeFolderThreadCommand({
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Release notes",
      providerInstanceId: ids.provider,
      modelId: "gemma4:latest",
      hostId: "local",
      bindingRevisionId: ids.tab,
    });
    expect(create.kind).toBe(THREAD_COMMAND.folder.create);
    if (create.kind === THREAD_COMMAND.folder.create) {
      expect(create.bindingRevisionId).toBe(ids.tab);
    }
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.changeWorkingDirectory,
        threadId: ids.thread,
        expectedVersion: 1,
        workingDirectory: "research/brief",
      }).kind,
    ).toBe(THREAD_COMMAND.folder.changeWorkingDirectory);
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.move,
        threadId: ids.thread,
        expectedVersion: 1,
        projectId: ids.project,
      }),
    ).toEqual({
      kind: THREAD_COMMAND.folder.move,
      threadId: ids.thread,
      expectedVersion: 1,
      projectId: ids.project,
    });
    expect(() =>
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.move,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).toThrow();

    const bootstrap = decodeFolderThreadBootstrap({ threads: [threadFixture] });
    expect(bootstrap.threads).toHaveLength(1);
    expect(bootstrap.runtime).toEqual([]);
    expect(
      decodeFolderThreadBootstrap({
        threads: [threadFixture],
        runtime: [{ threadId: ids.thread, executing: true }],
      }).runtime,
    ).toEqual([{ threadId: ids.thread, executing: true }]);

    expect(() =>
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        title: "missing project",
        providerInstanceId: ids.provider,
        modelId: "gemma4:latest",
        hostId: "local",
        bindingRevisionId: ids.tab,
      }),
    ).toThrow();
    expect(() =>
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "missing binding",
        providerInstanceId: ids.provider,
        modelId: "gemma4:latest",
        hostId: "local",
      }),
    ).toThrow();
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Release notes",
        providerInstanceId: ids.provider,
        modelId: "gemma4:latest",
        hostId: "local",
        bindingRevisionId: ids.tab,
        issueContext: { owner: "octant", name: "octant", number: 7 },
      }),
    ).toMatchObject({
      kind: THREAD_COMMAND.folder.create,
      issueContext: { owner: "octant", name: "octant", number: 7 },
    });
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Release notes",
        providerInstanceId: ids.provider,
        modelId: "gemma4:latest",
        hostId: "local",
        bindingRevisionId: ids.tab,
        linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
      }),
    ).toMatchObject({
      kind: THREAD_COMMAND.folder.create,
      linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
    });
    expect(() =>
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Release notes",
        providerInstanceId: ids.provider,
        modelId: "gemma4:latest",
        hostId: "local",
        bindingRevisionId: ids.tab,
        issueContext: { owner: "octant", name: "octant", number: 7, body: "assembled" },
      }),
    ).toThrow();
  });

  it("decodes an in-thread provider/model change command", () => {
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.changeProvider,
        threadId: ids.thread,
        expectedVersion: 1,
        providerInstanceId: ids.provider,
        modelId: "gemma4:next",
      }),
    ).toEqual({
      kind: THREAD_COMMAND.folder.changeProvider,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: ids.provider,
      modelId: "gemma4:next",
    });
  });

  it("carries selected model options in a Work provider change", () => {
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.changeProvider,
        threadId: ids.thread,
        expectedVersion: 1,
        providerInstanceId: ids.provider,
        modelId: "reasoning-model",
        modelOptionValues: { effort: "high" },
      }),
    ).toMatchObject({ modelOptionValues: { effort: "high" } });
  });

  it("marks a folder thread Done by its named delivery target, with an evidence note optional", () => {
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget: "Release notes",
      }),
    ).toEqual({
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Release notes",
    });
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget: "Release notes",
        satisfactionEvidence: "The notes were reviewed and delivered to the requester.",
      }),
    ).toMatchObject({
      satisfactionEvidence: "The notes were reviewed and delivered to the requester.",
    });
    expect(() =>
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 1,
        satisfactionEvidence: "The notes were delivered.",
      }),
    ).toThrow();
    expect(() =>
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget: "Release notes",
        satisfactionEvidence: "   ",
      }),
    ).toThrow();
  });

  it("decodes thread-created command result and event names", () => {
    const result = decodeFolderThreadCommandResult({
      kind: "thread-created",
      thread: threadFixture,
    });
    if (!("kind" in result)) {
      throw new Error(`expected thread-created, got failure ${result.category}`);
    }
    expect(result.kind).toBe("thread-created");
  });

  it("decodes a folder thread pane and rejects remote binding on a text conversation", () => {
    const tab = {
      kind: "thread",
      id: ids.tab,
      threadId: ids.thread,
      mode: "work",
      title: "Release notes",
    } as const;
    expect(decodeWorkspaceTab(tab).kind).toBe("thread");
    expect(() => decodeWorkspaceTab({ ...tab, mode: "chat", hostId: "remote" })).toThrow();
  });
});

describe("Folder thread rest commands", () => {
  it("decodes complete, reopen, snooze, and wake, and a thread that carries its rest", () => {
    for (const kind of [
      THREAD_COMMAND.folder.complete,
      THREAD_COMMAND.folder.reopen,
      THREAD_COMMAND.folder.wake,
    ] as const) {
      expect(decodeFolderThreadCommand({ kind, threadId: ids.thread, expectedVersion: 1 })).toEqual(
        {
          kind,
          threadId: ids.thread,
          expectedVersion: 1,
        },
      );
    }
    expect(
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.snooze,
        threadId: ids.thread,
        expectedVersion: 1,
        until: "2026-01-02T09:00:00.000Z",
      }),
    ).toMatchObject({ kind: THREAD_COMMAND.folder.snooze, until: "2026-01-02T09:00:00.000Z" });
    expect(() =>
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.snooze,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).toThrow();
    expect(
      decodeThreadWithFolderGrant({
        ...threadFixture,
        completedAt: "2026-01-01T09:00:00.000Z",
        snooze: { until: "2026-01-02T09:00:00.000Z", at: "2026-01-01T09:00:00.000Z" },
      }),
    ).toMatchObject({
      completedAt: "2026-01-01T09:00:00.000Z",
      snooze: { until: "2026-01-02T09:00:00.000Z" },
    });
  });

  it("decodes a pin and an unpin, and refuses a pin that does not say which", () => {
    for (const pinned of [true, false]) {
      expect(
        decodeFolderThreadCommand({
          kind: THREAD_COMMAND.folder.pin,
          threadId: ids.thread,
          expectedVersion: 1,
          pinned,
        }),
      ).toEqual({
        kind: THREAD_COMMAND.folder.pin,
        threadId: ids.thread,
        expectedVersion: 1,
        pinned,
      });
    }
    expect(() =>
      decodeFolderThreadCommand({
        kind: THREAD_COMMAND.folder.pin,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).toThrow();
  });

  it("carries a pin on the thread, and reads a thread journaled before pins as not pinned", () => {
    expect(decodeThreadWithFolderGrant({ ...threadFixture, pinned: true }).pinned).toBe(true);
    expect(decodeThreadWithFolderGrant(threadFixture).pinned).toBeUndefined();
  });
});
