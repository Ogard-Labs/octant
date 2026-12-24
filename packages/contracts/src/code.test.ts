import { Schema, Struct } from "effect";
import { describe, expect, it } from "vitest";
import * as codeContracts from "./code";
import {
  decodeCheckoutSubmodulesView,
  decodeProjectRepositoriesList,
  decodeRetryCheckoutSubmodulesResult,
} from "./projectRepositories";
import {
  decodeArchivedWorktreeList,
  decodeRemoveArchivedWorktreeResult,
} from "./archivedWorktrees";
import { decodeHostAnswer } from "./hostAnswer";
import {
  decodeCodeCheckoutIdentity,
  decodeCodeCommand,
  decodeCodeCommandResult,
  decodeCodeDeliveryOutcomeKind,
  decodeCodeDeliveryTarget,
  decodeCodeEventFrame,
  decodeCodeRelativePath,
  decodeCodeRepositoryId,
  decodeCodeSettings,
  decodeCodeThread,
  decodeCodeWorktreeSourcePreview,
} from "./code";

const ids = {
  thread: "10000000-0000-4000-8000-000000000001",
  project: "20000000-0000-4000-8000-000000000001",
  bindingRevision: "30000000-0000-4000-8000-000000000001",
  checkout: "40000000-0000-4000-8000-000000000001",
  receipt: "50000000-0000-4000-8000-000000000001",
  provider: "60000000-0000-4000-8000-000000000001",
  file: "70000000-0000-4000-8000-000000000001",
  content: "70000000-0000-4000-8000-000000000002",
  runtime: "70000000-0000-4000-8000-000000000003",
} as const;
const repositoryId = `repo_${"a".repeat(64)}`;
const now = "2026-07-20T21:00:00.000Z";

const deliveryTarget = {
  branchIntent: "feature/phase-7-authority-foundation",
  remoteName: "origin",
  proposedBaseRepository: "octocat/octant",
  proposedBaseBranch: "development",
  outcomeKind: "opened-pr",
  confirmedAt: now,
} as const;

const thread = {
  id: ids.thread,
  projectId: ids.project,
  bindingRevisionId: ids.bindingRevision,
  repositoryId,
  checkoutId: ids.checkout,
  title: "Code authority",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget,
  version: 1,
  createdAt: now,
  updatedAt: now,
} as const;

describe("Code identity and path contracts", () => {
  it("attaches a plain folder by picker receipt without a path or implicit grant", () => {
    const request = {
      kind: "select-code-thread-folder",
      threadId: ids.thread,
      expectedVersion: 1,
      expectedSelectionVersion: 0,
      receiptId: "A".repeat(43),
    };
    expect(decodeCodeCommand(request)).toEqual(request);
    for (const extra of [
      { receiptId: undefined },
      { expectedSelectionVersion: undefined },
      { canonicalRoot: "/other" },
      { fileAccess: "read" },
      { agentAccess: "edit" },
    ]) {
      expect(() => decodeCodeCommand({ ...request, ...extra })).toThrow();
    }
  });

  it("requires a checkout and both versions without accepting a root or implicit permission", () => {
    const target = {
      threadId: ids.thread,
      expectedVersion: 1,
      expectedSelectionVersion: 2,
      checkoutId: ids.checkout,
    };
    const requests = [
      { ...target, kind: "set-code-thread-repository-access", fileAccess: "edit" },
      { ...target, kind: "open-code-thread-repository-file", relativePath: "src/app.ts" },
      {
        ...target,
        kind: "save-code-thread-repository-file",
        relativePath: "src/app.ts",
        text: "",
        expectedIdentity: { device: "1", inode: "2" },
        expectedDigest: "f".repeat(64),
      },
      { ...target, kind: "read-code-thread-repository-diff", scope: "staged" },
      { ...target, kind: "set-code-thread-repository-agent-access", agentAccess: "read" },
      {
        ...target,
        kind: "update-code-thread-repository-index",
        scope: "unstaged",
        indexReceipt: "A".repeat(43),
      },
    ];
    for (const request of requests) {
      expect(decodeCodeCommand(request)).toEqual(request);
      for (const extra of [
        { canonicalRoot: "/other" },
        { checkoutId: undefined },
        { expectedVersion: undefined },
        { expectedSelectionVersion: undefined },
      ])
        expect(() => decodeCodeCommand({ ...request, ...extra })).toThrow();
    }
    expect(() => decodeCodeCommand({ ...requests[0], fileAccess: "full-access" })).toThrow();
    expect(() => decodeCodeCommand({ ...requests[1], relativePath: "../other" })).toThrow();
    for (const text of ["\0", "\ud800", "ü".repeat(262_145)]) {
      expect(() => decodeCodeCommand({ ...requests[2], text })).toThrow();
    }
    expect(() => decodeCodeCommand({ ...requests[2], expectedDigest: undefined })).toThrow();
    expect(() => decodeCodeCommand({ ...requests[4], agentAccess: "full-access" })).toThrow();
    expect(() => decodeCodeCommand({ ...requests[5], indexReceipt: undefined })).toThrow();
    expect(() => decodeCodeCommand({ ...requests[5], scope: "branch" })).toThrow();
    expect(() => decodeCodeCommand({ ...requests[3], scope: "branch" })).toThrow();
    expect(() =>
      decodeCodeCommand({
        kind: "select-code-thread-repository",
        threadId: ids.thread,
        expectedVersion: 1,
        expectedSelectionVersion: 0,
        receiptId: ids.receipt,
        fileAccess: "edit",
      }),
    ).toThrow();
  });

  it("accepts only the repository identity format", () => {
    expect(decodeCodeRepositoryId(repositoryId)).toBe(repositoryId);
    expect(() => decodeCodeRepositoryId("repo_short")).toThrow();
    expect(() => decodeCodeRepositoryId(`repo_${"A".repeat(64)}`)).toThrow();
  });

  it("accepts canonical checkout-relative UTF-8 paths and rejects escape forms", () => {
    expect(decodeCodeRelativePath("src/code/file.ts")).toBe("src/code/file.ts");
    for (const value of [
      "",
      "/etc/passwd",
      "../secret",
      "src/../secret",
      "src//file.ts",
      "src\\file.ts",
      "src/./file.ts",
      "src/file.ts/",
      "src/\0file.ts",
      "e\u0301.txt",
      "a".repeat(4_097),
      "é".repeat(2_049),
    ]) {
      expect(() => decodeCodeRelativePath(value)).toThrow();
    }
  });
});

describe("Code aggregate contracts", () => {
  it("decodes a managed checkout without exposing a canonical path", () => {
    const checkout = {
      id: ids.checkout,
      repositoryId,
      kind: "managed-worktree",
      availability: "available",
      head: { kind: "branch", name: "feature/phase-7", oid: "b".repeat(40) },
      ownershipReceiptId: ids.receipt,
      observedAt: now,
    } as const;
    expect(decodeCodeCheckoutIdentity(checkout)).toEqual(checkout);
    expect(() =>
      decodeCodeCheckoutIdentity({ ...checkout, canonicalPath: "/private/repo" }),
    ).toThrow();
    expect(() =>
      decodeCodeCheckoutIdentity({
        ...checkout,
        kind: "existing-worktree",
        ownershipReceiptId: ids.receipt,
      }),
    ).toThrow();
  });

  it("decodes one strict Code thread with an immutable delivery target", () => {
    expect(decodeCodeThread(thread)).toEqual(thread);
    // A completed or snoozed thread carries its rest on the record; a journal
    // written before either existed still decodes because both are optional.
    expect(
      decodeCodeThread({
        ...thread,
        completedAt: now,
        snooze: { until: "2026-01-02T09:00:00.000Z", at: now, duringTurn: true },
      }),
    ).toMatchObject({
      completedAt: now,
      snooze: { until: "2026-01-02T09:00:00.000Z", at: now, duringTurn: true },
    });
    expect(() =>
      decodeCodeThread({ ...thread, snooze: { until: now, at: now, reason: "later" } }),
    ).toThrow();
    expect(decodeCodeThread({ ...thread, workingDirectory: "packages/app" })).toMatchObject({
      workingDirectory: "packages/app",
    });
    expect(
      decodeCodeThread({
        ...thread,
        profileId: "00000000-0000-4000-8000-000000000099",
        profileDisplayName: "Reviewer",
        toolConstraints: ["octant_browser"],
        profileContext: {
          displayName: "Reviewer",
          instructions: "Review as a skeptic.",
          approvedSkillIds: ["code-reviewer"],
        },
      }),
    ).toMatchObject({
      profileDisplayName: "Reviewer",
      toolConstraints: ["octant_browser"],
      profileContext: {
        displayName: "Reviewer",
        instructions: "Review as a skeptic.",
        approvedSkillIds: ["code-reviewer"],
      },
    });
    expect(() => decodeCodeThread({ ...thread, repositoryRoot: "/private/repo" })).toThrow();
    expect(() =>
      decodeCodeCommand({
        kind: "change-code-delivery-target",
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget,
      }),
    ).toThrow();
  });

  it("decodes settings saved before dependency cloning and the new Project choices", () => {
    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      version: 1,
      updatedAt: now,
    };
    const project = "10000000-0000-4000-8000-000000000001";
    const worktrees = {
      cloneDependencies: false,
      byProject: { [project]: { cloneDependencies: true } },
    };
    expect(decodeCodeSettings(settings)).not.toHaveProperty("worktrees");
    expect(decodeCodeSettings(settings)).not.toHaveProperty("cloneEnvFilesProjectIds");
    const choices = { worktrees, cloneEnvFilesProjectIds: [project] };
    expect(decodeCodeSettings({ ...settings, ...choices })).toMatchObject(choices);
    expect(() =>
      decodeCodeSettings({ ...settings, cloneEnvFilesProjectIds: Array(257).fill(project) }),
    ).toThrow();
  });

  it("replays worktree settings stored before they existed, and refuses a prefix Git would reject", () => {
    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      version: 1,
      updatedAt: now,
    } as const;
    expect(decodeCodeSettings(settings)).not.toHaveProperty("worktrees");
    const worktrees = {
      location: "/Volumes/Data/Worktrees",
      startFromOrigin: false,
      branchPrefix: "feat/team-a/",
      branchNaming: "semantic-model",
      cleanup: {
        onArchive: false,
        whenMerged: true,
        inactivityDays: 14,
        settledDays: 0,
        whenUnchanged: true,
        ignoredFiles: "remove",
      },
      byProject: {
        "10000000-0000-4000-8000-000000000001": {
          location: "~/worktrees",
          startFromOrigin: true,
          branchPrefix: "ops/",
          branchNaming: "prompt",
          cleanup: { settledDays: 3, ignoredFiles: "keep" },
        },
      },
    } as const;
    expect(decodeCodeSettings({ ...settings, worktrees })).toMatchObject({ worktrees });
    for (const location of [
      "",
      "/",
      "C:\\",
      "relative/path",
      "/Volumes/../etc",
      "~/worktrees/..",
      "/tmp/a\nb",
      "x".repeat(1_025),
    ]) {
      expect(
        () => decodeCodeSettings({ ...settings, worktrees: { location } }),
        location,
      ).toThrow();
    }
    for (const validLocation of ["/Volumes/Data/Worktrees", "~/worktrees", "~", "D:\\worktrees"]) {
      expect(
        decodeCodeSettings({ ...settings, worktrees: { location: validLocation } }),
        validLocation,
      ).toMatchObject({ worktrees: { location: validLocation } });
    }
    for (const settledDays of [-1, 366, 1.5]) {
      expect(() =>
        decodeCodeSettings({ ...settings, worktrees: { cleanup: { settledDays } } }),
      ).toThrow();
    }
    expect(
      decodeCodeSettings({
        ...settings,
        worktrees: {
          location: "/Volumes/Data/Worktrees",
          cleanup: { inactivityDays: 14, settledDays: 2 },
          byProject: {
            [ids.project]: {
              location: null,
              cleanup: { inactivityDays: null, settledDays: null },
            },
          },
        },
      }),
    ).toMatchObject({
      worktrees: {
        byProject: {
          [ids.project]: {
            location: null,
            cleanup: { inactivityDays: null, settledDays: null },
          },
        },
      },
    });
    expect(
      decodeCodeCommand({
        kind: "check-code-worktree-location",
        location: "~/worktrees",
      }),
    ).toEqual({
      kind: "check-code-worktree-location",
      location: "~/worktrees",
    });
    expect(decodeCodeCommand({ kind: "run-code-worktree-cleanup-sweep" })).toEqual({
      kind: "run-code-worktree-cleanup-sweep",
    });
    expect(
      decodeCodeCommandResult({
        kind: "worktree-location-checked",
        status: "will-create",
        resolvedPath: "/Users/me/worktrees",
      }),
    ).toEqual({
      kind: "worktree-location-checked",
      status: "will-create",
      resolvedPath: "/Users/me/worktrees",
    });
    expect(
      decodeCodeCommandResult({
        kind: "worktree-cleanup-sweep-ran",
        reclaimedCount: 2,
        skippedCount: 1,
      }),
    ).toEqual({
      kind: "worktree-cleanup-sweep-ran",
      reclaimedCount: 2,
      skippedCount: 1,
    });
    for (const branchPrefix of [
      "",
      "/",
      "a b/",
      "a..b/",
      "-x/",
      "x.lock/",
      "a@{/",
      "x".repeat(41),
    ]) {
      expect(
        () => decodeCodeSettings({ ...settings, worktrees: { branchPrefix } }),
        branchPrefix,
      ).toThrow();
    }
    for (const inactivityDays of [0, 366, 1.5]) {
      expect(() =>
        decodeCodeSettings({ ...settings, worktrees: { cleanup: { inactivityDays } } }),
      ).toThrow();
    }
  });

  it("is accepted by a client built before worktree settings existed, in every answer that carries the settings", () => {
    // What an older client decodes with: the same schemas, without the field.
    const olderSettings = codeContracts.CodeSettings.mapFields(Struct.omit(["worktrees"]));
    const olderBootstrap = Schema.Struct({
      settings: olderSettings,
      threads: Schema.Array(codeContracts.CodeThread),
      checkouts: Schema.Array(codeContracts.CodeCheckoutIdentity),
    });
    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      worktrees: { branchPrefix: "henrik/", branchNaming: "prompt" },
      version: 2,
      updatedAt: now,
    } as const;
    // The answer the host sends now, and what an older reader keeps of it.
    expect(decodeHostAnswer(olderSettings)(settings)).not.toHaveProperty("worktrees");
    expect(
      decodeHostAnswer(olderBootstrap)({ settings, threads: [], checkouts: [] }).settings,
    ).toMatchObject({ version: 2 });
    const olderUpdated = Schema.Struct({
      kind: Schema.Literal("settings-updated"),
      settings: olderSettings,
    });
    expect(decodeHostAnswer(olderUpdated)({ kind: "settings-updated", settings })).toMatchObject({
      kind: "settings-updated",
    });
    // The strict decoder is the host's own and for what a person sends it.
    expect(() =>
      Schema.decodeUnknownSync(olderSettings, { onExcessProperty: "error" })(settings),
    ).toThrow();
    expect(decodeCodeSettings(settings)).toMatchObject({ worktrees: settings.worktrees });
  });

  it("lets a client that decodes a host's answer leniently read settings and a field it has not heard of", () => {
    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      version: 1,
      updatedAt: now,
      worktrees: { cleanup: { whenMerged: true, laterField: 1 } },
      laterTopLevelField: true,
    };
    // The host's own decode stays strict, so a stray field never reaches the journal.
    expect(() => decodeCodeSettings(settings)).toThrow();
    // A client's answer decode drops what its build does not know: an earlier
    // build meets `worktrees` the way this one meets a later field.
    expect(decodeHostAnswer(codeContracts.CodeSettings)(settings)).toMatchObject({
      worktrees: { cleanup: { whenMerged: true } },
    });
  });

  it("is accepted by a lenient reader built before the thread view named a cleaned-up worktree", () => {
    const olderView = codeContracts.CodeThreadView.mapFields(Struct.omit(["worktreeCleanup"]));
    const view = {
      thread,
      checkout: {
        id: ids.checkout,
        repositoryId,
        kind: "plain-folder",
        availability: "available",
        head: { kind: "none" },
        observedAt: now,
      },
      lastSequence: 3,
      worktreeCleanup: "cleaned-up",
    };
    // The phone and the command line read host answers this way.
    expect(decodeHostAnswer(olderView)(view)).not.toHaveProperty("worktreeCleanup");
    expect(() =>
      Schema.decodeUnknownSync(olderView, { onExcessProperty: "error" })(view),
    ).toThrow();
    expect(
      Schema.decodeUnknownSync(codeContracts.CodeThreadView, { onExcessProperty: "error" })(view),
    ).toMatchObject({
      worktreeCleanup: "cleaned-up",
    });
  });

  it("decodes shell-free Code settings and rejects raw checkout/file paths", () => {
    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      externalEditor: {
        executable: "/usr/local/bin/editor",
        arguments: ["--goto", "{file}:{line}:{column}"],
      },
      version: 1,
      updatedAt: now,
    } as const;
    // A store from before the Git requirement was a setting decodes to off.
    // A store from before the Review layout default existed decodes to unified.
    expect(decodeCodeSettings(settings)).toEqual({
      ...settings,
      requireGitRepository: false,
      defaultDiffLayout: "unified",
    });
    expect(decodeCodeSettings({ ...settings, requireGitRepository: true })).toMatchObject({
      requireGitRepository: true,
    });
    // The bundled language server switch is on unless a person turned it off,
    // so a store from before it existed carries no value and reads as on.
    expect(decodeCodeSettings(settings)).not.toHaveProperty("bundledLanguageServer");
    expect(decodeCodeSettings({ ...settings, bundledLanguageServer: false })).toMatchObject({
      bundledLanguageServer: false,
    });
    // Rows and events written while threads without a Project had their own
    // switch still decode. The Git requirement alone is the choice now, so
    // every stored pair keeps the requirement it had and the old switch is
    // dropped rather than reported.
    for (const [requireGitRepository, allowDefaultFolderThreads] of [
      [true, false],
      [false, false],
      [false, true],
    ] as const) {
      const decoded = decodeCodeSettings({
        ...settings,
        requireGitRepository,
        allowDefaultFolderThreads,
      });
      expect(decoded.requireGitRepository).toBe(requireGitRepository);
      expect(decoded).not.toHaveProperty("allowDefaultFolderThreads");
    }
    expect(() =>
      decodeCodeSettings({
        ...settings,
        externalEditor: { ...settings.externalEditor, checkoutPath: "/private/repo" },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeSettings({
        ...settings,
        externalEditor: { executable: "/bin/sh", command: "editor $FILE" },
      }),
    ).toThrow();
  });

  it("replays both retired forms of Full access, sandboxed and with the sandbox off, as Full access", () => {
    for (const sandboxOff of [true, false]) {
      const decoded = decodeCodeThread({ ...thread, executionPolicy: "full-access", sandboxOff });
      expect(decoded.executionPolicy).toBe("full-access");
      expect(decoded).not.toHaveProperty("sandboxOff");
      const stored = decodeCodeSettings({
        defaultPermissionPersistence: "current-session",
        version: 1,
        updatedAt: now,
        defaultExecutionPolicy: "full-access",
        fullAccessSandboxOff: sandboxOff,
      });
      expect(stored.defaultExecutionPolicy).toBe("full-access");
      expect(stored).not.toHaveProperty("fullAccessSandboxOff");
    }
    // A window can no longer ask for the switch.
    expect(() =>
      decodeCodeCommand({
        kind: "update-code-settings",
        expectedVersion: 1,
        defaultExecutionPolicy: "full-access",
        defaultPermissionPersistence: "current-session",
        fullAccessSandboxOff: true,
      }),
    ).toThrow();
  });

  it("decodes strict Code commands and bounded replay frames", () => {
    expect(
      decodeCodeCommand({
        kind: "create-code-thread",
        thread,
      }).kind,
    ).toBe("create-code-thread");
    expect(
      decodeCodeCommand({
        kind: "prepare-code-project-checkout",
        projectId: ids.project,
      }).kind,
    ).toBe("prepare-code-project-checkout");
    expect(
      decodeCodeCommand({
        kind: "change-code-thread-access",
        threadId: ids.thread,
        expectedVersion: 1,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      }).kind,
    ).toBe("change-code-thread-access");
    expect(
      decodeCodeCommand({
        kind: "rebind-code-thread-checkout",
        threadId: ids.thread,
        expectedVersion: 1,
      }).kind,
    ).toBe("rebind-code-thread-checkout");
    expect(
      decodeCodeCommand({
        kind: "change-code-thread-provider",
        threadId: ids.thread,
        expectedVersion: 1,
        providerInstanceId: ids.provider,
        modelId: "model-b",
      }),
    ).toEqual({
      kind: "change-code-thread-provider",
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: ids.provider,
      modelId: "model-b",
    });
    expect(
      decodeCodeCommand({
        kind: "change-code-thread-working-directory",
        threadId: ids.thread,
        expectedVersion: 1,
        workingDirectory: "packages/app",
      }).kind,
    ).toBe("change-code-thread-working-directory");
    expect(
      decodeCodeCommand({
        kind: "move-code-thread",
        threadId: ids.thread,
        expectedVersion: 1,
        projectId: ids.project,
      }),
    ).toEqual({
      kind: "move-code-thread",
      threadId: ids.thread,
      expectedVersion: 1,
      projectId: ids.project,
    });
    expect(() =>
      decodeCodeCommand({ kind: "move-code-thread", threadId: ids.thread, expectedVersion: 1 }),
    ).toThrow();
    for (const kind of [
      "complete-code-thread",
      "reopen-code-thread",
      "wake-code-thread",
    ] as const) {
      expect(decodeCodeCommand({ kind, threadId: ids.thread, expectedVersion: 1 })).toEqual({
        kind,
        threadId: ids.thread,
        expectedVersion: 1,
      });
    }
    expect(
      decodeCodeCommand({
        kind: "snooze-code-thread",
        threadId: ids.thread,
        expectedVersion: 1,
        until: "2026-01-02T09:00:00.000Z",
      }),
    ).toEqual({
      kind: "snooze-code-thread",
      threadId: ids.thread,
      expectedVersion: 1,
      until: "2026-01-02T09:00:00.000Z",
    });
    expect(() =>
      decodeCodeCommand({ kind: "snooze-code-thread", threadId: ids.thread, expectedVersion: 1 }),
    ).toThrow();
    expect(
      decodeCodeCommand({
        kind: "update-code-settings",
        expectedVersion: 1,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        externalEditor: {
          executable: "/usr/local/bin/editor",
          arguments: ["--goto", "{file}:{line}:{column}"],
        },
      }).kind,
    ).toBe("update-code-settings");
    // A window loaded before the switches folded into one may still send the
    // old one. The host accepts the command and the old switch carries nothing.
    const fromOlderWindow = decodeCodeCommand({
      kind: "update-code-settings",
      expectedVersion: 1,
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      requireGitRepository: false,
      allowDefaultFolderThreads: true,
    });
    expect(fromOlderWindow).toMatchObject({ requireGitRepository: false });
    expect(
      decodeCodeCommand({
        kind: "update-code-settings",
        expectedVersion: 1,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        bundledLanguageServer: false,
      }),
    ).toMatchObject({ bundledLanguageServer: false });
    expect(fromOlderWindow).not.toHaveProperty("allowDefaultFolderThreads");
    expect(() =>
      decodeCodeCommand({
        kind: "prepare-code-project-checkout",
        projectId: ids.project,
        repositoryRoot: "/private/repository",
      }),
    ).toThrow();
    expect(() =>
      decodeCodeCommand({
        kind: "change-code-thread-access",
        threadId: ids.thread,
        expectedVersion: 1,
        executionPolicy: "plan",
        permissionPersistence: "project-default",
        bypassApprovals: true,
      }),
    ).toThrow();
    expect(() =>
      decodeCodeCommand({
        kind: "update-code-settings",
        expectedVersion: 1,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        shellCommand: "editor $FILE",
      }),
    ).toThrow();

    const frame = {
      threadId: ids.thread,
      sequence: 1,
      event: { kind: "thread-created", thread },
    } as const;
    expect(decodeCodeEventFrame(frame)).toEqual(frame);
    expect(() => decodeCodeEventFrame({ ...frame, sequence: 0 })).toThrow();
    expect(() =>
      decodeCodeEventFrame({
        ...frame,
        event: { ...frame.event, rawOutput: "private" },
      }),
    ).toThrow();

    expect(
      codeContracts.decodeCodeCommandResult({
        kind: "checkout-prepared",
        bindingRevisionId: ids.bindingRevision,
        checkout: {
          id: ids.checkout,
          repositoryId,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "feature/phase-7", oid: "b".repeat(40) },
          observedAt: now,
        },
      }),
    ).toMatchObject({ kind: "checkout-prepared", bindingRevisionId: ids.bindingRevision });
  });

  it("carries a per-thread activity sequence through the bootstrap", () => {
    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      requireGitRepository: true,
      defaultDiffLayout: "unified",
      version: 1,
      updatedAt: now,
    } as const;
    const checkout = {
      id: ids.checkout,
      repositoryId,
      kind: "existing-worktree",
      availability: "available",
      head: { kind: "branch", name: "feature/phase-7", oid: "b".repeat(40) },
      observedAt: now,
    } as const;
    const bootstrap = {
      settings,
      threads: [thread],
      checkouts: [checkout],
      activity: [{ threadId: ids.thread, lastSequence: 42 }],
    } as const;

    expect(codeContracts.decodeCodeBootstrap(bootstrap)).toEqual({ ...bootstrap, runtime: [] });
    // A thread with no journaled operation event is absent, not reported at
    // zero, so the client can tell silence from "nothing has happened yet".
    expect(codeContracts.decodeCodeBootstrap({ ...bootstrap, activity: [] }).activity).toEqual([]);
    // A host that predates the field says nothing rather than an empty list.
    // Refusing that would fail Code bootstrap outright on a paired client that
    // updated first, instead of losing only the unread mark it feeds.
    expect(
      codeContracts.decodeCodeBootstrap({ settings, threads: [], checkouts: [] }).activity,
    ).toEqual([]);
    expect(
      codeContracts.decodeCodeBootstrap({ settings, threads: [], checkouts: [] }).runtime,
    ).toEqual([]);
    expect(codeContracts.decodeCodeNavigation({ threads: [thread] })).toEqual({
      threads: [thread],
      activity: [],
      runtime: [],
    });
    expect(
      codeContracts.decodeCodeNavigation({
        threads: [thread],
        activity: [{ threadId: ids.thread, lastSequence: 42 }],
        runtime: [
          {
            threadId: ids.thread,
            executing: true,
            checkoutChip: { checkoutKind: "managed-worktree", label: "feature/x" },
          },
        ],
      }),
    ).toEqual({
      threads: [thread],
      activity: [{ threadId: ids.thread, lastSequence: 42 }],
      runtime: [
        {
          threadId: ids.thread,
          executing: true,
          checkoutChip: { checkoutKind: "managed-worktree", label: "feature/x" },
        },
      ],
    });
    expect(() =>
      codeContracts.decodeCodeNavigation({
        threads: [thread],
        checkouts: [checkout],
      }),
    ).toThrow();
    const checkoutChip = {
      checkoutKind: "existing-worktree",
      label: "main",
      headOid: "c".repeat(40),
    };
    expect(
      codeContracts.decodeCodeNavigationRuntime({
        threadId: ids.thread,
        executing: true,
        checkoutChip,
      }),
    ).toMatchObject({ checkoutChip });
    expect(() =>
      codeContracts.decodeCodeNavigationRuntime({
        threadId: ids.thread,
        executing: true,
        checkoutChip: { ...checkoutChip, headOid: "invalid" },
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCodeNavigationRuntime({
        threadId: ids.thread,
        executing: true,
        checkoutChip: { checkoutKind: "plain-folder", label: "main" },
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCodeThreadActivity({ threadId: ids.thread, lastSequence: -1 }),
    ).toThrow();
    // When the thread's last turn moved: absent for a thread a window only
    // read, and a canonical UTC stamp when present.
    expect(
      codeContracts.decodeCodeThreadActivity({
        threadId: ids.thread,
        lastSequence: 4,
        lastTurnAt: "2026-07-20T22:00:00.000Z",
      }).lastTurnAt,
    ).toBe("2026-07-20T22:00:00.000Z");
    expect(
      codeContracts.decodeCodeThreadActivity({ threadId: ids.thread, lastSequence: 4 }),
    ).not.toHaveProperty("lastTurnAt");
    expect(() =>
      codeContracts.decodeCodeThreadActivity({
        threadId: ids.thread,
        lastSequence: 4,
        lastTurnAt: "2026-07-20",
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCodeThreadActivity({
        threadId: ids.thread,
        lastSequence: 1,
        version: 1,
      }),
    ).toThrow();
  });
});

describe("Code delivery outcome contracts", () => {
  it("accepts only the four ordered delivery outcome kinds", () => {
    for (const kind of [
      "investigation-result",
      "local-implementation",
      "opened-pr",
      "merged-pr",
    ] as const) {
      expect(decodeCodeDeliveryOutcomeKind(kind)).toBe(kind);
    }
    for (const invalid of ["done", "opened pr", "OPENED-PR", "closed-pr", ""]) {
      expect(() => decodeCodeDeliveryOutcomeKind(invalid)).toThrow();
    }
  });

  it("requires a confirmed outcome kind on every delivery target and rejects excess fields", () => {
    expect(decodeCodeDeliveryTarget(deliveryTarget)).toEqual(deliveryTarget);
    const { outcomeKind: _omitted, ...withoutOutcome } = deliveryTarget;
    expect(() => decodeCodeDeliveryTarget(withoutOutcome)).toThrow();
    expect(() => decodeCodeDeliveryTarget({ ...deliveryTarget, outcomeKind: "unknown" })).toThrow();
    expect(() => decodeCodeDeliveryTarget({ ...deliveryTarget, satisfiedAt: now })).toThrow();
  });

  it("carries an optional advisory outcome proposal without redefining the confirmed kind", () => {
    const proposed = {
      ...deliveryTarget,
      proposedOutcome: { outcomeKind: "merged-pr", rationale: "CI is green", proposedAt: now },
    } as const;
    expect(decodeCodeDeliveryTarget(proposed)).toEqual(proposed);
    expect(decodeCodeDeliveryTarget(proposed).outcomeKind).toBe("opened-pr");
    expect(() =>
      decodeCodeDeliveryTarget({
        ...deliveryTarget,
        proposedOutcome: { outcomeKind: "merged-pr" },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeDeliveryTarget({
        ...deliveryTarget,
        proposedOutcome: { outcomeKind: "merged-pr", proposedAt: now, confirmed: true },
      }),
    ).toThrow();
  });

  it("decodes an agent proposal command that never carries confirmation authority", () => {
    const command = decodeCodeCommand({
      kind: "propose-code-delivery-outcome",
      threadId: ids.thread,
      expectedVersion: 1,
      outcomeKind: "merged-pr",
      rationale: "The pull request has been merged upstream.",
    });
    expect(command).toEqual({
      kind: "propose-code-delivery-outcome",
      threadId: ids.thread,
      expectedVersion: 1,
      outcomeKind: "merged-pr",
      rationale: "The pull request has been merged upstream.",
    });
    expect(
      decodeCodeCommand({
        kind: "propose-code-delivery-outcome",
        threadId: ids.thread,
        expectedVersion: 1,
        outcomeKind: "local-implementation",
      }).kind,
    ).toBe("propose-code-delivery-outcome");
    expect(() =>
      decodeCodeCommand({
        kind: "propose-code-delivery-outcome",
        threadId: ids.thread,
        expectedVersion: 1,
        outcomeKind: "merged-pr",
        confirmed: true,
      }),
    ).toThrow();
  });

  it("decodes a user confirmation command that only carries the outcome kind", () => {
    expect(
      decodeCodeCommand({
        kind: "confirm-code-delivery-outcome",
        threadId: ids.thread,
        expectedVersion: 2,
        outcomeKind: "merged-pr",
      }),
    ).toEqual({
      kind: "confirm-code-delivery-outcome",
      threadId: ids.thread,
      expectedVersion: 2,
      outcomeKind: "merged-pr",
    });
    // The confirmed Git-level delivery target remains immutable: there is no
    // command that redefines branch, remote, or base fields.
    expect(() =>
      decodeCodeCommand({
        kind: "confirm-code-delivery-outcome",
        threadId: ids.thread,
        expectedVersion: 2,
        outcomeKind: "merged-pr",
        deliveryTarget,
      }),
    ).toThrow();
    expect(() =>
      decodeCodeCommand({
        kind: "confirm-code-delivery-outcome",
        threadId: ids.thread,
        expectedVersion: 2,
      }),
    ).toThrow();
  });

  it("offers one command that marks a Code thread Done as the person's override, and no way to claim the delivery target is satisfied", () => {
    expect(
      decodeCodeCommand({
        kind: "mark-code-thread-done",
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).toEqual({ kind: "mark-code-thread-done", threadId: ids.thread, expectedVersion: 1 });
    expect(decodeCodeThread({ ...thread, markedDoneAt: now }).markedDoneAt).toBe(now);
    expect(() =>
      decodeCodeCommand({
        kind: "confirm-work-thread-completion",
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget: "Ship the fix",
      }),
    ).toThrow();
    expect(() =>
      decodeCodeCommand({
        kind: "confirm-code-delivery-outcome",
        threadId: ids.thread,
        expectedVersion: 1,
        outcomeKind: "merged-pr",
        completionConfirmed: true,
      }),
    ).toThrow();
  });
});

describe("Code persistence contracts", () => {
  const checkout = {
    id: ids.checkout,
    repositoryId,
    kind: "managed-worktree",
    availability: "available",
    head: { kind: "branch", name: "feature/phase-7", oid: "b".repeat(40) },
    ownershipReceiptId: ids.receipt,
    observedAt: now,
  } as const;
  const file = {
    id: ids.file,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    contentId: ids.content,
    digest: "c".repeat(64),
    byteLength: 12,
    state: "available",
    version: 1,
    updatedAt: now,
  } as const;
  const runtimeWork = {
    id: ids.runtime,
    threadId: ids.thread,
    kind: "provider-turn",
    state: "running",
    updatedAt: now,
  } as const;

  it("exports the complete deterministic Code journal registry", () => {
    expect(codeContracts.CODE_EVENT_NAMES).toEqual([
      "code.settings-updated@1",
      "code.thread-created@1",
      "code.thread-updated@1",
      "code.checkout-observed@1",
      "code.checkout-removed@1",
      "code.file-reference-updated@1",
      "code.runtime-work-updated@1",
    ]);
  });

  it("decodes strict metadata-only Code journal payloads", () => {
    const decode = (codeContracts as Record<string, unknown>)[
      "decodeCodePersistenceEventPayload"
    ] as ((eventName: string, payload: unknown) => unknown) | undefined;
    expect(decode).toBeTypeOf("function");
    if (decode === undefined) return;

    expect(
      decode("code.settings-updated@1", {
        kind: "settings-updated",
        settings: {
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          version: 1,
          updatedAt: now,
        },
      }),
    ).toMatchObject({ kind: "settings-updated" });
    expect(decode("code.thread-created@1", { kind: "thread-created", thread })).toEqual({
      kind: "thread-created",
      thread,
    });
    expect(decode("code.thread-updated@1", { kind: "thread-updated", thread })).toEqual({
      kind: "thread-updated",
      thread,
    });
    expect(decode("code.checkout-observed@1", { kind: "checkout-observed", checkout })).toEqual({
      kind: "checkout-observed",
      checkout,
    });
    expect(
      decode("code.file-reference-updated@1", {
        kind: "file-reference-updated",
        file,
      }),
    ).toEqual({ kind: "file-reference-updated", file });
    expect(
      decode("code.runtime-work-updated@1", {
        kind: "runtime-work-updated",
        work: runtimeWork,
      }),
    ).toEqual({ kind: "runtime-work-updated", work: runtimeWork });

    for (const [eventName, payload] of [
      [
        "code.checkout-observed@1",
        { kind: "checkout-observed", checkout: { ...checkout, canonicalPath: "/private/repo" } },
      ],
      [
        "code.file-reference-updated@1",
        { kind: "file-reference-updated", file: { ...file, body: "private bytes" } },
      ],
      [
        "code.runtime-work-updated@1",
        { kind: "runtime-work-updated", work: { ...runtimeWork, rawOutput: "private bytes" } },
      ],
    ] as const) {
      expect(() => decode(eventName, payload)).toThrow();
    }
    expect(() => decode("code.future-event@1", {})).toThrow();
    expect(() =>
      decode("code.file-reference-updated@1", {
        kind: "file-reference-updated",
        file: { ...file, version: undefined },
      }),
    ).toThrow();
    expect(() =>
      decode("code.runtime-work-updated@1", {
        kind: "runtime-work-updated",
        work: { ...runtimeWork, digest: "e".repeat(64) },
      }),
    ).toThrow();
    expect(
      decode("code.file-reference-updated@1", {
        kind: "file-reference-updated",
        file: { ...file, state: "failed", version: 2 },
      }),
    ).toEqual({
      kind: "file-reference-updated",
      file: { ...file, state: "failed", version: 2 },
    });
  });

  it("carries a worker's review flow and a Project's Review flows choice, and replays journals written before either unchanged", () => {
    const worker = {
      ...thread,
      coordinatorThreadId: "10000000-0000-4000-8000-0000000000c0",
      coordinatorFlow: "Security",
    };
    expect(decodeCodeThread(worker)).toEqual(worker);
    expect(decodeCodeThread(thread)).not.toHaveProperty("coordinatorFlow");
    for (const coordinatorFlow of ["", " Security", "x".repeat(41), "two\nlines"]) {
      expect(() => decodeCodeThread({ ...worker, coordinatorFlow })).toThrow();
    }

    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      version: 1,
      updatedAt: now,
    };
    const reviewFlowsByProject = { [ids.project]: "off" };
    expect(decodeCodeSettings({ ...settings, reviewFlowsByProject })).toMatchObject({
      ...settings,
      reviewFlowsByProject,
    });
    expect(decodeCodeSettings(settings)).not.toHaveProperty("reviewFlowsByProject");
    expect(() =>
      decodeCodeSettings({ ...settings, reviewFlowsByProject: { [ids.project]: "settings" } }),
    ).toThrow();

    const change = {
      kind: "update-code-settings",
      expectedVersion: 1,
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
    };
    expect(decodeCodeCommand({ ...change, reviewFlowsByProject })).toMatchObject({
      reviewFlowsByProject,
    });
    // Use Settings for every Project is the empty map.
    expect(decodeCodeCommand({ ...change, reviewFlowsByProject: {} })).toMatchObject({
      reviewFlowsByProject: {},
    });
    expect(decodeCodeCommand(change)).not.toHaveProperty("reviewFlowsByProject");

    const decode = codeContracts.decodeCodePersistenceEventPayload;
    for (const [eventName, kind] of [
      ["code.thread-created@1", "thread-created"],
      ["code.thread-updated@1", "thread-updated"],
    ] as const) {
      expect(decode(eventName, { kind, thread: worker })).toEqual({ kind, thread: worker });
      expect(decode(eventName, { kind, thread })).toEqual({ kind, thread });
    }
    const saved = { kind: "settings-updated", settings };
    expect(decode("code.settings-updated@1", saved)).toMatchObject(saved);
    expect(decode("code.settings-updated@1", saved)).not.toHaveProperty(
      "settings.reviewFlowsByProject",
    );
    expect(
      decode("code.settings-updated@1", {
        kind: "settings-updated",
        settings: { ...settings, reviewFlowsByProject },
      }),
    ).toMatchObject({ settings: { reviewFlowsByProject } });
  });

  it("carries a coordinator's own choices, and replays journals written before them unchanged", () => {
    const model = {
      hostId: "80000000-0000-4000-8000-000000000001",
      providerInstanceId: ids.provider,
      modelId: "model-a",
    };
    const coordinatorChoices = {
      modelRoles: [
        {
          id: "slow",
          candidates: [{ ...model, reasoning: "high" }],
          askBeforeUsing: true,
          continueOnFallback: false,
        },
      ],
      reviewFlows: "off",
      defaultFlow: "Security",
    };
    const coordinator = { ...thread, coordinator: true, coordinatorChoices };
    expect(decodeCodeThread(coordinator)).toEqual(coordinator);
    expect(decodeCodeThread(thread)).not.toHaveProperty("coordinatorChoices");
    // Each part stands alone: a coordinator may keep only one of the three.
    for (const part of [{}, { reviewFlows: "off" }, { defaultFlow: "Security" }]) {
      expect(decodeCodeThread({ ...thread, coordinatorChoices: part })).toMatchObject({
        coordinatorChoices: part,
      });
    }
    for (const refused of [
      { reviewFlows: "on" },
      { defaultFlow: " Security" },
      { defaultFlow: "x".repeat(41) },
      { modelRoles: [{ id: "slow", candidates: [] }] },
      { modelRoles: [{ id: "slow", candidates: [model, model] }] },
      {
        modelRoles: [
          { id: "slow", candidates: [model] },
          { id: "slow", candidates: [model] },
        ],
      },
      { modelRoles: [{ id: "slow", label: "Mine", candidates: [model] }] },
    ]) {
      expect(() => decodeCodeThread({ ...thread, coordinatorChoices: refused })).toThrow();
    }

    const decode = codeContracts.decodeCodePersistenceEventPayload;
    for (const [eventName, kind] of [
      ["code.thread-created@1", "thread-created"],
      ["code.thread-updated@1", "thread-updated"],
    ] as const) {
      expect(decode(eventName, { kind, thread: coordinator })).toEqual({
        kind,
        thread: coordinator,
      });
      expect(decode(eventName, { kind, thread })).toEqual({ kind, thread });
    }

    const change = {
      kind: "set-code-thread-coordinator-choices",
      threadId: ids.thread,
      expectedVersion: 1,
    };
    expect(decodeCodeCommand({ ...change, choices: coordinatorChoices })).toEqual({
      ...change,
      choices: coordinatorChoices,
    });
    // Returning every part to the Project's is the empty set of choices.
    expect(decodeCodeCommand({ ...change, choices: {} })).toEqual({ ...change, choices: {} });
    expect(() => decodeCodeCommand(change)).toThrow();
    expect(() => decodeCodeCommand({ ...change, choices: { reviewFlows: "on" } })).toThrow();
  });

  it("refuses a managed thread creation command that carries a coordinator's own choices", () => {
    const managed = {
      kind: "create-managed-code-thread",
      threadId: ids.thread,
      projectId: ids.project,
      bindingRevisionId: ids.bindingRevision,
      title: "Managed work",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget,
      sourceBranch: "development",
      startFromOrigin: true,
      remoteName: "origin",
    };
    expect(decodeCodeCommand(managed).kind).toBe("create-managed-code-thread");
    expect(() =>
      decodeCodeCommand({ ...managed, coordinatorChoices: { reviewFlows: "off" } }),
    ).toThrow();
    expect(() => decodeCodeCommand({ ...managed, choices: { reviewFlows: "off" } })).toThrow();
  });

  it("replays pre-outcome thread journals by defaulting a missing delivery outcome", () => {
    // Compatibility rule: delivery outcome kinds were introduced after Code
    // threads already persisted delivery targets. Historical
    // `code.thread-created@1` / `code.thread-updated@1` events embed a delivery
    // target with no `outcomeKind`. Replaying them must never fail; the missing
    // kind decodes as `CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT` so the thread is
    // treated as targeting the committed work it already carried a branch and
    // remote for, without fabricating a PR-level outcome the user never
    // confirmed. New writes always stamp a confirmed `outcomeKind`.
    const decode = (codeContracts as Record<string, unknown>)[
      "decodeCodePersistenceEventPayload"
    ] as ((eventName: string, payload: unknown) => unknown) | undefined;
    expect(decode).toBeTypeOf("function");
    if (decode === undefined) return;

    expect(codeContracts.CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT).toBe("local-implementation");

    const { outcomeKind: _confirmed, ...deliveryTargetWithoutOutcome } = deliveryTarget;
    const legacyThread = { ...thread, deliveryTarget: deliveryTargetWithoutOutcome } as const;

    for (const [eventName, kind] of [
      ["code.thread-created@1", "thread-created"],
      ["code.thread-updated@1", "thread-updated"],
    ] as const) {
      expect(decode(eventName, { kind, thread: legacyThread })).toEqual({
        kind,
        thread: {
          ...legacyThread,
          deliveryTarget: {
            ...deliveryTargetWithoutOutcome,
            outcomeKind: codeContracts.CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT,
          },
        },
      });
      // A confirmed outcome on the persisted event is preserved verbatim.
      expect(decode(eventName, { kind, thread })).toEqual({ kind, thread });
    }

    // The persisted decode still rejects unknown outcome kinds and excess
    // fields: it only tolerates the single missing-field compatibility case.
    expect(() =>
      decode("code.thread-created@1", {
        kind: "thread-created",
        thread: {
          ...thread,
          deliveryTarget: { ...deliveryTargetWithoutOutcome, outcomeKind: "shipped" },
        },
      }),
    ).toThrow();

    // The live (non-replay) delivery target contract keeps `outcomeKind`
    // required, so new writes can never omit it.
    expect(() => decodeCodeDeliveryTarget(deliveryTargetWithoutOutcome)).toThrow();
  });

  it("decodes public file-save metadata and all strict terminal results", () => {
    const decodeMetadata = (codeContracts as Record<string, unknown>)["decodeCodeFileMetadata"] as
      | ((input: unknown) => unknown)
      | undefined;
    const decodeResult = (codeContracts as Record<string, unknown>)[
      "decodeCodeFileSaveResultEnvelope"
    ] as ((input: unknown) => unknown) | undefined;
    expect(decodeMetadata).toBeTypeOf("function");
    expect(decodeResult).toBeTypeOf("function");
    if (decodeMetadata === undefined || decodeResult === undefined) return;

    const metadata = {
      identity: { device: "16777234", inode: "123456" },
      byteLength: 7,
      modifiedNanoseconds: "123000000000",
      digest: "d".repeat(64),
    };
    expect(decodeMetadata(metadata)).toEqual(metadata);
    for (const result of [
      { status: "completed", metadata },
      { status: "conflict", failure: { category: "conflict", code: "digest-mismatch" } },
      { status: "interrupted", rescanRequired: true },
      { status: "failed", failure: { category: "failed", code: "helper-failed" } },
    ] as const) {
      expect(decodeResult({ kind: "code-file-save-result", result })).toEqual({
        kind: "code-file-save-result",
        result,
      });
    }

    expect(() => decodeMetadata({ ...metadata, body: "private bytes" })).toThrow();
    expect(() => decodeMetadata({ ...metadata, canonicalPath: "/private/repo" })).toThrow();
    expect(() => decodeMetadata({ ...metadata, digest: "D".repeat(64) })).toThrow();
    expect(() =>
      decodeResult({
        kind: "code-file-save-result",
        result: { status: "interrupted", rescanRequired: false },
      }),
    ).toThrow();
  });
});

describe("Code worktree source preview contracts", () => {
  const sha = "a".repeat(40);

  it("decodes a preview command carrying the source intent", () => {
    const command = decodeCodeCommand({
      kind: "preview-code-worktree-source",
      projectId: ids.project,
      bindingRevisionId: ids.bindingRevision,
      repositoryId,
      refIntent: "refs/heads/development",
      startFromOrigin: true,
      remoteName: "origin",
    });
    expect(command).toEqual({
      kind: "preview-code-worktree-source",
      projectId: ids.project,
      bindingRevisionId: ids.bindingRevision,
      repositoryId,
      refIntent: "refs/heads/development",
      startFromOrigin: true,
      remoteName: "origin",
    });
  });

  it("rejects a preview command with an invalid object id or excess field", () => {
    expect(() =>
      decodeCodeCommand({
        kind: "preview-code-worktree-source",
        projectId: ids.project,
        bindingRevisionId: ids.bindingRevision,
        repositoryId,
        refIntent: "",
        startFromOrigin: true,
      }),
    ).toThrow();
  });

  it("decodes an exact origin preview with resolved SHA and fetch time", () => {
    expect(
      decodeCodeWorktreeSourcePreview({
        kind: "origin",
        remoteName: "origin",
        branch: "development",
        resolvedHead: sha,
        fetchedAt: now,
      }),
    ).toEqual({
      kind: "origin",
      remoteName: "origin",
      branch: "development",
      resolvedHead: sha,
      fetchedAt: now,
    });
  });

  it("decodes a local preview and a typed failure", () => {
    expect(
      decodeCodeWorktreeSourcePreview({ kind: "local", branch: "development", resolvedHead: sha }),
    ).toEqual({ kind: "local", branch: "development", resolvedHead: sha });
    expect(decodeCodeWorktreeSourcePreview({ kind: "failed", reason: "fetch-rejected" })).toEqual({
      kind: "failed",
      reason: "fetch-rejected",
    });
    expect(() =>
      decodeCodeWorktreeSourcePreview({ kind: "failed", reason: "not-a-reason" }),
    ).toThrow();
    expect(() =>
      decodeCodeWorktreeSourcePreview({
        kind: "origin",
        remoteName: "origin",
        branch: "development",
        resolvedHead: "nothex",
        fetchedAt: now,
      }),
    ).toThrow();
  });

  it("decodes the previewed command result without persisting it", () => {
    expect(
      decodeCodeCommandResult({
        kind: "worktree-source-previewed",
        preview: { kind: "local", branch: "development", resolvedHead: sha },
      }),
    ).toEqual({
      kind: "worktree-source-previewed",
      preview: { kind: "local", branch: "development", resolvedHead: sha },
    });
    expect(codeContracts.CODE_EVENT_NAMES).not.toContain("code.worktree-source-previewed@1");
  });
});

describe("Code managed thread creation contracts", () => {
  const managedCommand = {
    kind: "create-managed-code-thread",
    threadId: ids.thread,
    projectId: ids.project,
    bindingRevisionId: ids.bindingRevision,
    title: "Managed work",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget,
    sourceBranch: "development",
    startFromOrigin: true,
    remoteName: "origin",
  } as const;

  it("decodes a managed thread creation command carrying the source intent", () => {
    expect(decodeCodeCommand(managedCommand)).toEqual(managedCommand);
  });

  it("accepts an issue reference on managed thread creation and rejects assembled issue text", () => {
    expect(
      decodeCodeCommand({
        ...managedCommand,
        issueContext: { owner: "octant", name: "octant", number: 7 },
      }),
    ).toMatchObject({
      issueContext: { owner: "octant", name: "octant", number: 7 },
    });
    expect(
      decodeCodeCommand({
        ...managedCommand,
        linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
      }),
    ).toMatchObject({
      linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
    });
    expect(() =>
      decodeCodeCommand({
        ...managedCommand,
        issueContext: { owner: "octant", name: "octant", number: 7, body: "assembled" },
      }),
    ).toThrow();
  });

  it("rejects a managed thread creation command with an empty source branch or excess field", () => {
    expect(() => decodeCodeCommand({ ...managedCommand, sourceBranch: "" })).toThrow();
    expect(() => decodeCodeCommand({ ...managedCommand, extra: 1 })).toThrow();
  });

  it("decodes the managed-thread-created result with exact provenance", () => {
    const managedCheckout = {
      id: ids.checkout,
      repositoryId,
      kind: "managed-worktree",
      availability: "available",
      head: { kind: "branch", name: "octant/managed", oid: "a".repeat(40) },
      ownershipReceiptId: ids.receipt,
      observedAt: now,
    } as const;
    const result = decodeCodeCommandResult({
      kind: "managed-thread-created",
      thread,
      checkout: managedCheckout,
      provenance: {
        receiptId: ids.receipt,
        mode: "origin",
        branch: "development",
        resolvedHead: "a".repeat(40),
        remoteName: "origin",
        fetchedAt: now,
      },
    });
    expect(result).toMatchObject({
      kind: "managed-thread-created",
      provenance: { mode: "origin", resolvedHead: "a".repeat(40), receiptId: ids.receipt },
    });
    expect(codeContracts.CODE_EVENT_NAMES).not.toContain("code.managed-thread-created@1");
  });

  it("carries a checkout rebind refusal as a value rather than an absent result", () => {
    // A rebind that cannot happen is an ordinary answer — the Project may be
    // unreadable, or the thread may already be where it belongs — so the result
    // has to say so in a shape every caller must destructure.
    const refused = decodeCodeCommandResult({
      kind: "thread-checkout-rebind",
      threadId: ids.thread,
      outcome: { status: "refused", reason: "checkout-unavailable" },
    });
    expect(refused).toEqual({
      kind: "thread-checkout-rebind",
      threadId: ids.thread,
      outcome: { status: "refused", reason: "checkout-unavailable" },
    });
    expect(() =>
      decodeCodeCommandResult({
        kind: "thread-checkout-rebind",
        threadId: ids.thread,
        outcome: { status: "refused", reason: "because-i-said-so" },
      }),
    ).toThrow();
    // The rebind is a command, never a journaled event name of its own: it is
    // recorded as the thread update and checkout observation it actually makes.
    expect(codeContracts.CODE_EVENT_NAMES).not.toContain("code.thread-checkout-rebind@1");
  });

  it("decodes the closed set of coordinator done-when conditions and rejects unknown, duplicate, empty, or oversized lists", () => {
    const valid = {
      items: [
        {
          kind: "pull-request-merged",
          repositoryOwner: "Ogard-Labs",
          repositoryName: "octant",
          number: 42,
        },
        {
          kind: "pull-request-checks-green",
          repositoryOwner: "Ogard-Labs",
          repositoryName: "octant",
          number: 42,
        },
        { kind: "thread-done", threadId: ids.thread },
      ],
    } as const;
    expect(codeContracts.decodeCoordinatorDoneWhen(valid)).toEqual(valid);
    expect(
      decodeCodeThread({ ...thread, coordinator: true, coordinatorDoneWhen: valid }),
    ).toMatchObject({ coordinatorDoneWhen: valid });
    expect(
      decodeCodeCommand({
        kind: "set-code-thread-coordinator-done-when",
        threadId: ids.thread,
        expectedVersion: 1,
        doneWhen: valid,
      }),
    ).toMatchObject({ kind: "set-code-thread-coordinator-done-when", doneWhen: valid });
    expect(
      decodeCodeCommand({
        kind: "set-code-thread-coordinator-done-when",
        threadId: ids.thread,
        expectedVersion: 2,
      }),
    ).toEqual({
      kind: "set-code-thread-coordinator-done-when",
      threadId: ids.thread,
      expectedVersion: 2,
    });

    expect(() => codeContracts.decodeCoordinatorDoneWhen({ items: [] })).toThrow();
    expect(() =>
      codeContracts.decodeCoordinatorDoneWhen({
        items: [{ kind: "arbitrary-shell", command: "true" }],
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCoordinatorDoneWhen({
        items: [
          {
            kind: "pull-request-merged",
            repositoryOwner: "Ogard-Labs",
            repositoryName: "octant",
            number: 42,
          },
          {
            kind: "pull-request-merged",
            repositoryOwner: "ogard-labs",
            repositoryName: "OCTANT",
            number: 42,
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCoordinatorDoneWhen({
        items: Array.from(
          { length: codeContracts.MAX_COORDINATOR_DONE_WHEN_ITEMS + 1 },
          (_, index) => ({
            kind: "pull-request-merged",
            repositoryOwner: "Ogard-Labs",
            repositoryName: "octant",
            number: index + 1,
          }),
        ),
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCoordinatorDoneWhen({
        items: [{ kind: "thread-done", threadId: ids.thread, extra: true }],
      }),
    ).toThrow();
  });

  it("decodes optional linked checkouts on Code threads within bounds and rejects empty or oversized lists", () => {
    const linkedCheckout = {
      checkoutId: codeContracts.decodeCodeCheckoutId("00000000-0000-4000-8000-000000000901"),
      repositoryId: `repo_${"1".repeat(64)}`,
      label: "repo-a",
    };

    // Single-repo threads omit linkedCheckouts completely.
    const single = decodeCodeThread(thread);
    expect(single.linkedCheckouts).toBeUndefined();
    expect("linkedCheckouts" in single).toBe(false);

    // Multi-repo threads carry 1..MAX_CODE_THREAD_LINKED_CHECKOUTS entries.
    const multi = decodeCodeThread({ ...thread, linkedCheckouts: [linkedCheckout] });
    expect(multi.linkedCheckouts).toEqual([linkedCheckout]);

    // Empty and oversized linkedCheckouts arrays are rejected.
    expect(() => decodeCodeThread({ ...thread, linkedCheckouts: [] })).toThrow();
    expect(() =>
      decodeCodeThread({
        ...thread,
        linkedCheckouts: Array.from(
          { length: codeContracts.MAX_CODE_THREAD_LINKED_CHECKOUTS + 1 },
          (_, index) => ({
            checkoutId: codeContracts.decodeCodeCheckoutId(
              `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
            ),
            repositoryId: `repo_${String(index % 10).repeat(64)}`,
            label: `repo-${index}`,
          }),
        ),
      }),
    ).toThrow();

    // Repository discovery list response decodes cleanly.
    expect(
      decodeProjectRepositoriesList({
        kind: "project-repositories",
        projectId: ids.project,
        bindingRevisionId: ids.bindingRevision,
        repositories: [
          {
            repositoryId,
            checkoutId: ids.checkout,
            canonicalRoot: "/workspace/repo-a",
            name: "repo-a",
            source: "nested",
            head: { kind: "branch", name: "main", oid: "a".repeat(40) },
            submodules: [{ name: "core", path: "libs/core", initialized: true }],
          },
        ],
        workspaceFolders: [
          {
            workspaceFile: "app.code-workspace",
            path: "/workspace/shared",
            name: "shared",
            status: "available",
          },
        ],
        truncated: false,
      }),
    ).toMatchObject({
      kind: "project-repositories",
      projectId: ids.project,
      truncated: false,
    });

    // Multi-repo create-managed-code-thread accepts optional unique repositories and omits them for single-repo commands.
    const baseManagedCommand = {
      kind: "create-managed-code-thread" as const,
      projectId: ids.project,
      bindingRevisionId: ids.bindingRevision,
      threadId: ids.thread,
      title: "Work across app and lib",
      providerInstanceId: ids.provider,
      modelId: "gpt-5.4",
      executionPolicy: "full-access" as const,
      permissionPersistence: "current-session" as const,
      deliveryTarget,
      sourceBranch: "main",
      startFromOrigin: false,
    };
    const singleManaged = codeContracts.decodeCodeCommand(baseManagedCommand);
    expect(singleManaged.kind).toBe("create-managed-code-thread");
    if (singleManaged.kind === "create-managed-code-thread") {
      expect(singleManaged.repositories).toBeUndefined();
    }
    const repoB = `repo_${"b".repeat(64)}`;
    const multiManaged = codeContracts.decodeCodeCommand({
      ...baseManagedCommand,
      repositories: [
        { repositoryId, sourceBranch: "main", startFromOrigin: false },
        { repositoryId: repoB, sourceBranch: "develop", startFromOrigin: true },
      ],
    });
    expect(multiManaged.kind).toBe("create-managed-code-thread");
    if (multiManaged.kind === "create-managed-code-thread") {
      expect(multiManaged.repositories).toHaveLength(2);
    }
    expect(() =>
      codeContracts.decodeCodeCommand({
        ...baseManagedCommand,
        repositories: [],
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCodeCommand({
        ...baseManagedCommand,
        repositories: [{ repositoryId }, { repositoryId }],
      }),
    ).toThrow();

    // Checkout submodules listing, retry outcome, and archived worktree set/submodule contracts decode cleanly.
    const submodulesView = decodeCheckoutSubmodulesView({
      kind: "checkout-submodules",
      checkoutId: ids.checkout,
      submodules: [
        {
          name: "core",
          path: "libs/core",
          state: "modified",
          expectedOid: "a".repeat(40),
          headOid: "b".repeat(40),
          dirty: true,
        },
      ],
      initFailure: "file transport disabled",
    });
    expect(submodulesView.submodules[0]?.state).toBe("modified");
    expect(
      decodeRetryCheckoutSubmodulesResult({
        kind: "checkout-submodules-failed",
        message: "Submodule update failed.",
        view: submodulesView,
      }).kind,
    ).toBe("checkout-submodules-failed");

    const archivedList = decodeArchivedWorktreeList({
      kind: "archived-worktrees",
      worktrees: [
        {
          threadId: ids.thread,
          projectId: ids.project,
          title: "Multi-repo feature",
          branch: "octant/shared-feature",
          path: "/workspace/.octant-worktrees/sets/p/t",
          sizeBytes: 4096,
          sizeComplete: true,
          repositories: [
            { label: "app", path: "/workspace/.octant-worktrees/sets/p/t/app" },
            { label: "lib", path: "/workspace/.octant-worktrees/sets/p/t/lib" },
          ],
        },
      ],
    });
    expect(archivedList.worktrees[0]?.repositories).toHaveLength(2);
    expect(
      decodeRemoveArchivedWorktreeResult({
        kind: "archived-worktree-refused",
        reason: "initialized-submodule",
        message: "Submodule libs/core is initialized.",
      }).kind,
    ).toBe("archived-worktree-refused");
  });
});
