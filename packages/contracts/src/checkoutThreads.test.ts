import { THREAD_COMMAND } from "./threadProtocol";
import { Schema, Struct } from "effect";
import { describe, expect, it } from "vitest";
import * as codeContracts from "./checkoutThreads";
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
  decodeCheckoutThreadCommand,
  decodeCheckoutThreadCommandResult,
  decodeCodeDeliveryOutcomeKind,
  decodeCodeDeliveryTarget,
  decodeCheckoutThreadEventFrame,
  decodeCodeRelativePath,
  decodeCodeRepositoryId,
  decodeCheckoutSettings,
  decodeThreadWithCheckout,
  decodeCodeWorktreeSourcePreview,
} from "./checkoutThreads";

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
      kind: THREAD_COMMAND.checkout.selectFolder,
      threadId: ids.thread,
      expectedVersion: 1,
      expectedSelectionVersion: 0,
      receiptId: "A".repeat(43),
    };
    expect(decodeCheckoutThreadCommand(request)).toEqual(request);
    for (const extra of [
      { receiptId: undefined },
      { expectedSelectionVersion: undefined },
      { canonicalRoot: "/other" },
      { fileAccess: "read" },
      { agentAccess: "edit" },
    ]) {
      expect(() => decodeCheckoutThreadCommand({ ...request, ...extra })).toThrow();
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
      { ...target, kind: THREAD_COMMAND.checkout.setRepositoryAccess, fileAccess: "edit" },
      { ...target, kind: THREAD_COMMAND.checkout.openRepositoryFile, relativePath: "src/app.ts" },
      {
        ...target,
        kind: THREAD_COMMAND.checkout.saveRepositoryFile,
        relativePath: "src/app.ts",
        text: "",
        expectedIdentity: { device: "1", inode: "2" },
        expectedDigest: "f".repeat(64),
      },
      { ...target, kind: THREAD_COMMAND.checkout.readRepositoryDiff, scope: "staged" },
      { ...target, kind: THREAD_COMMAND.checkout.setRepositoryAgentAccess, agentAccess: "read" },
      {
        ...target,
        kind: THREAD_COMMAND.checkout.updateRepositoryIndex,
        scope: "unstaged",
        indexReceipt: "A".repeat(43),
      },
    ];
    for (const request of requests) {
      expect(decodeCheckoutThreadCommand(request)).toEqual(request);
      for (const extra of [
        { canonicalRoot: "/other" },
        { checkoutId: undefined },
        { expectedVersion: undefined },
        { expectedSelectionVersion: undefined },
      ])
        expect(() => decodeCheckoutThreadCommand({ ...request, ...extra })).toThrow();
    }
    expect(() =>
      decodeCheckoutThreadCommand({ ...requests[0], fileAccess: "full-access" }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({ ...requests[1], relativePath: "../other" }),
    ).toThrow();
    for (const text of ["\0", "\ud800", "ü".repeat(262_145)]) {
      expect(() => decodeCheckoutThreadCommand({ ...requests[2], text })).toThrow();
    }
    expect(() =>
      decodeCheckoutThreadCommand({ ...requests[2], expectedDigest: undefined }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({ ...requests[4], agentAccess: "full-access" }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({ ...requests[5], indexReceipt: undefined }),
    ).toThrow();
    expect(() => decodeCheckoutThreadCommand({ ...requests[5], scope: "branch" })).toThrow();
    expect(() => decodeCheckoutThreadCommand({ ...requests[3], scope: "branch" })).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.selectRepository,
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

  it("decodes one strict checkout thread with an immutable delivery target", () => {
    expect(decodeThreadWithCheckout(thread)).toEqual(thread);
    // A completed or snoozed thread carries its rest on the record; a journal
    // written before either existed still decodes because both are optional.
    expect(
      decodeThreadWithCheckout({
        ...thread,
        completedAt: now,
        snooze: { until: "2026-01-02T09:00:00.000Z", at: now, duringTurn: true },
      }),
    ).toMatchObject({
      completedAt: now,
      snooze: { until: "2026-01-02T09:00:00.000Z", at: now, duringTurn: true },
    });
    expect(() =>
      decodeThreadWithCheckout({ ...thread, snooze: { until: now, at: now, reason: "later" } }),
    ).toThrow();
    expect(decodeThreadWithCheckout({ ...thread, workingDirectory: "packages/app" })).toMatchObject(
      {
        workingDirectory: "packages/app",
      },
    );
    expect(
      decodeThreadWithCheckout({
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
    expect(() =>
      decodeThreadWithCheckout({ ...thread, repositoryRoot: "/private/repo" }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({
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
    expect(decodeCheckoutSettings(settings)).not.toHaveProperty("worktrees");
    expect(decodeCheckoutSettings(settings)).not.toHaveProperty("cloneEnvFilesProjectIds");
    const choices = { worktrees, cloneEnvFilesProjectIds: [project] };
    expect(decodeCheckoutSettings({ ...settings, ...choices })).toMatchObject(choices);
    expect(() =>
      decodeCheckoutSettings({ ...settings, cloneEnvFilesProjectIds: Array(257).fill(project) }),
    ).toThrow();
  });

  it("replays worktree settings stored before they existed, and refuses a prefix Git would reject", () => {
    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      version: 1,
      updatedAt: now,
    } as const;
    expect(decodeCheckoutSettings(settings)).not.toHaveProperty("worktrees");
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
    expect(decodeCheckoutSettings({ ...settings, worktrees })).toMatchObject({ worktrees });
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
        () => decodeCheckoutSettings({ ...settings, worktrees: { location } }),
        location,
      ).toThrow();
    }
    for (const validLocation of ["/Volumes/Data/Worktrees", "~/worktrees", "~", "D:\\worktrees"]) {
      expect(
        decodeCheckoutSettings({ ...settings, worktrees: { location: validLocation } }),
        validLocation,
      ).toMatchObject({ worktrees: { location: validLocation } });
    }
    for (const settledDays of [-1, 366, 1.5]) {
      expect(() =>
        decodeCheckoutSettings({ ...settings, worktrees: { cleanup: { settledDays } } }),
      ).toThrow();
    }
    expect(
      decodeCheckoutSettings({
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
      decodeCheckoutThreadCommand({
        kind: "check-code-worktree-location",
        location: "~/worktrees",
      }),
    ).toEqual({
      kind: "check-code-worktree-location",
      location: "~/worktrees",
    });
    expect(decodeCheckoutThreadCommand({ kind: "run-code-worktree-cleanup-sweep" })).toEqual({
      kind: "run-code-worktree-cleanup-sweep",
    });
    expect(
      decodeCheckoutThreadCommandResult({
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
      decodeCheckoutThreadCommandResult({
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
        () => decodeCheckoutSettings({ ...settings, worktrees: { branchPrefix } }),
        branchPrefix,
      ).toThrow();
    }
    for (const inactivityDays of [0, 366, 1.5]) {
      expect(() =>
        decodeCheckoutSettings({ ...settings, worktrees: { cleanup: { inactivityDays } } }),
      ).toThrow();
    }
  });

  it("is accepted by a client built before worktree settings existed, in every answer that carries the settings", () => {
    // What an older client decodes with: the same schemas, without the field.
    const olderSettings = codeContracts.CheckoutSettings.mapFields(Struct.omit(["worktrees"]));
    const olderBootstrap = Schema.Struct({
      settings: olderSettings,
      threads: Schema.Array(codeContracts.ThreadWithCheckout),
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
    expect(decodeCheckoutSettings(settings)).toMatchObject({ worktrees: settings.worktrees });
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
    expect(() => decodeCheckoutSettings(settings)).toThrow();
    // A client's answer decode drops what its build does not know: an earlier
    // build meets `worktrees` the way this one meets a later field.
    expect(decodeHostAnswer(codeContracts.CheckoutSettings)(settings)).toMatchObject({
      worktrees: { cleanup: { whenMerged: true } },
    });
  });

  it("is accepted by a lenient reader built before the thread view named a cleaned-up worktree", () => {
    const olderView = codeContracts.CheckoutThreadView.mapFields(Struct.omit(["worktreeCleanup"]));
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
      Schema.decodeUnknownSync(codeContracts.CheckoutThreadView, { onExcessProperty: "error" })(
        view,
      ),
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
    expect(decodeCheckoutSettings(settings)).toEqual({
      ...settings,
      requireGitRepository: false,
      defaultDiffLayout: "unified",
    });
    expect(decodeCheckoutSettings({ ...settings, requireGitRepository: true })).toMatchObject({
      requireGitRepository: true,
    });
    // The bundled language server switch is on unless a person turned it off,
    // so a store from before it existed carries no value and reads as on.
    expect(decodeCheckoutSettings(settings)).not.toHaveProperty("bundledLanguageServer");
    expect(decodeCheckoutSettings({ ...settings, bundledLanguageServer: false })).toMatchObject({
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
      const decoded = decodeCheckoutSettings({
        ...settings,
        requireGitRepository,
        allowDefaultFolderThreads,
      });
      expect(decoded.requireGitRepository).toBe(requireGitRepository);
      expect(decoded).not.toHaveProperty("allowDefaultFolderThreads");
    }
    expect(() =>
      decodeCheckoutSettings({
        ...settings,
        externalEditor: { ...settings.externalEditor, checkoutPath: "/private/repo" },
      }),
    ).toThrow();
    expect(() =>
      decodeCheckoutSettings({
        ...settings,
        externalEditor: { executable: "/bin/sh", command: "editor $FILE" },
      }),
    ).toThrow();
  });

  it("replays both retired forms of Full access, sandboxed and with the sandbox off, as Full access", () => {
    for (const sandboxOff of [true, false]) {
      const decoded = decodeThreadWithCheckout({
        ...thread,
        executionPolicy: "full-access",
        sandboxOff,
      });
      expect(decoded.executionPolicy).toBe("full-access");
      expect(decoded).not.toHaveProperty("sandboxOff");
      const stored = decodeCheckoutSettings({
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
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: 1,
        defaultExecutionPolicy: "full-access",
        defaultPermissionPersistence: "current-session",
        fullAccessSandboxOff: true,
      }),
    ).toThrow();
  });

  it("decodes strict Code commands and bounded replay frames", () => {
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.create,
        thread,
      }).kind,
    ).toBe(THREAD_COMMAND.checkout.create);
    expect(
      decodeCheckoutThreadCommand({
        kind: "prepare-code-project-checkout",
        projectId: ids.project,
      }).kind,
    ).toBe("prepare-code-project-checkout");
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.changeAccess,
        threadId: ids.thread,
        expectedVersion: 1,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      }).kind,
    ).toBe(THREAD_COMMAND.checkout.changeAccess);
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.rebindCheckout,
        threadId: ids.thread,
        expectedVersion: 1,
      }).kind,
    ).toBe(THREAD_COMMAND.checkout.rebindCheckout);
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.changeProvider,
        threadId: ids.thread,
        expectedVersion: 1,
        providerInstanceId: ids.provider,
        modelId: "model-b",
      }),
    ).toEqual({
      kind: THREAD_COMMAND.checkout.changeProvider,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: ids.provider,
      modelId: "model-b",
    });
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.changeWorkingDirectory,
        threadId: ids.thread,
        expectedVersion: 1,
        workingDirectory: "packages/app",
      }).kind,
    ).toBe(THREAD_COMMAND.checkout.changeWorkingDirectory);
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.move,
        threadId: ids.thread,
        expectedVersion: 1,
        projectId: ids.project,
      }),
    ).toEqual({
      kind: THREAD_COMMAND.checkout.move,
      threadId: ids.thread,
      expectedVersion: 1,
      projectId: ids.project,
    });
    expect(() =>
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.move,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).toThrow();
    for (const kind of [
      THREAD_COMMAND.checkout.complete,
      THREAD_COMMAND.checkout.reopen,
      THREAD_COMMAND.checkout.wake,
    ] as const) {
      expect(
        decodeCheckoutThreadCommand({ kind, threadId: ids.thread, expectedVersion: 1 }),
      ).toEqual({
        kind,
        threadId: ids.thread,
        expectedVersion: 1,
      });
    }
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.snooze,
        threadId: ids.thread,
        expectedVersion: 1,
        until: "2026-01-02T09:00:00.000Z",
      }),
    ).toEqual({
      kind: THREAD_COMMAND.checkout.snooze,
      threadId: ids.thread,
      expectedVersion: 1,
      until: "2026-01-02T09:00:00.000Z",
    });
    expect(() =>
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.snooze,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).toThrow();
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: 1,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        externalEditor: {
          executable: "/usr/local/bin/editor",
          arguments: ["--goto", "{file}:{line}:{column}"],
        },
      }).kind,
    ).toBe(THREAD_COMMAND.checkout.updateSettings);
    // A window loaded before the switches folded into one may still send the
    // old one. The host accepts the command and the old switch carries nothing.
    const fromOlderWindow = decodeCheckoutThreadCommand({
      kind: THREAD_COMMAND.checkout.updateSettings,
      expectedVersion: 1,
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      requireGitRepository: false,
      allowDefaultFolderThreads: true,
    });
    expect(fromOlderWindow).toMatchObject({ requireGitRepository: false });
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: 1,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        bundledLanguageServer: false,
      }),
    ).toMatchObject({ bundledLanguageServer: false });
    expect(fromOlderWindow).not.toHaveProperty("allowDefaultFolderThreads");
    expect(() =>
      decodeCheckoutThreadCommand({
        kind: "prepare-code-project-checkout",
        projectId: ids.project,
        repositoryRoot: "/private/repository",
      }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.changeAccess,
        threadId: ids.thread,
        expectedVersion: 1,
        executionPolicy: "plan",
        permissionPersistence: "project-default",
        bypassApprovals: true,
      }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.updateSettings,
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
    expect(decodeCheckoutThreadEventFrame(frame)).toEqual(frame);
    expect(() => decodeCheckoutThreadEventFrame({ ...frame, sequence: 0 })).toThrow();
    expect(() =>
      decodeCheckoutThreadEventFrame({
        ...frame,
        event: { ...frame.event, rawOutput: "private" },
      }),
    ).toThrow();

    expect(
      codeContracts.decodeCheckoutThreadCommandResult({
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

    expect(codeContracts.decodeCheckoutThreadBootstrap(bootstrap)).toEqual({
      ...bootstrap,
      runtime: [],
    });
    // A thread with no journaled operation event is absent, not reported at
    // zero, so the client can tell silence from "nothing has happened yet".
    expect(
      codeContracts.decodeCheckoutThreadBootstrap({ ...bootstrap, activity: [] }).activity,
    ).toEqual([]);
    // A host that predates the field says nothing rather than an empty list.
    // Refusing that would fail Code bootstrap outright on a paired client that
    // updated first, instead of losing only the unread mark it feeds.
    expect(
      codeContracts.decodeCheckoutThreadBootstrap({ settings, threads: [], checkouts: [] })
        .activity,
    ).toEqual([]);
    expect(
      codeContracts.decodeCheckoutThreadBootstrap({ settings, threads: [], checkouts: [] }).runtime,
    ).toEqual([]);
    expect(codeContracts.decodeCheckoutThreadNavigation({ threads: [thread] })).toEqual({
      threads: [thread],
      activity: [],
      runtime: [],
    });
    expect(
      codeContracts.decodeCheckoutThreadNavigation({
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
      codeContracts.decodeCheckoutThreadNavigation({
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
      codeContracts.decodeCheckoutThreadNavigationRuntime({
        threadId: ids.thread,
        executing: true,
        checkoutChip,
      }),
    ).toMatchObject({ checkoutChip });
    expect(() =>
      codeContracts.decodeCheckoutThreadNavigationRuntime({
        threadId: ids.thread,
        executing: true,
        checkoutChip: { ...checkoutChip, headOid: "invalid" },
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCheckoutThreadNavigationRuntime({
        threadId: ids.thread,
        executing: true,
        checkoutChip: { checkoutKind: "plain-folder", label: "main" },
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCheckoutThreadActivity({ threadId: ids.thread, lastSequence: -1 }),
    ).toThrow();
    // When the thread's last turn moved: absent for a thread a window only
    // read, and a canonical UTC stamp when present.
    expect(
      codeContracts.decodeCheckoutThreadActivity({
        threadId: ids.thread,
        lastSequence: 4,
        lastTurnAt: "2026-07-20T22:00:00.000Z",
      }).lastTurnAt,
    ).toBe("2026-07-20T22:00:00.000Z");
    expect(
      codeContracts.decodeCheckoutThreadActivity({ threadId: ids.thread, lastSequence: 4 }),
    ).not.toHaveProperty("lastTurnAt");
    expect(() =>
      codeContracts.decodeCheckoutThreadActivity({
        threadId: ids.thread,
        lastSequence: 4,
        lastTurnAt: "2026-07-20",
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCheckoutThreadActivity({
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

  it.each(["propose-code-delivery-outcome", "confirm-code-delivery-outcome"])(
    "rejects retired delivery command %s",
    (kind) => {
      expect(() =>
        decodeCheckoutThreadCommand({
          kind,
          threadId: ids.thread,
          expectedVersion: 1,
          outcomeKind: "merged-pr",
        }),
      ).toThrow();
    },
  );

  it("offers one command that marks a checkout thread Done as the person's override, and no way to claim the delivery target is satisfied", () => {
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.markDone,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).toEqual({ kind: THREAD_COMMAND.checkout.markDone, threadId: ids.thread, expectedVersion: 1 });
    expect(decodeThreadWithCheckout({ ...thread, markedDoneAt: now }).markedDoneAt).toBe(now);
    expect(() =>
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget: "Ship the fix",
      }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({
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
      "checkout.settings-updated@1",
      "thread.created@1",
      "thread.updated@1",
      "checkout.observed@1",
      "checkout.removed@1",
      "thread.checkout.file-reference-updated@1",
      "thread.checkout.runtime-work-updated@1",
    ]);
  });

  it("decodes strict metadata-only Code journal payloads", () => {
    const decode = (codeContracts as Record<string, unknown>)[
      "decodeCheckoutThreadPersistenceEventPayload"
    ] as ((eventName: string, payload: unknown) => unknown) | undefined;
    expect(decode).toBeTypeOf("function");
    if (decode === undefined) return;

    expect(
      decode("checkout.settings-updated@1", {
        kind: "settings-updated",
        settings: {
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          version: 1,
          updatedAt: now,
        },
      }),
    ).toMatchObject({ kind: "settings-updated" });
    expect(decode("thread.created@1", { kind: "thread-created", thread })).toEqual({
      kind: "thread-created",
      thread,
    });
    expect(decode("thread.updated@1", { kind: "thread-updated", thread })).toEqual({
      kind: "thread-updated",
      thread,
    });
    expect(decode("checkout.observed@1", { kind: "checkout-observed", checkout })).toEqual({
      kind: "checkout-observed",
      checkout,
    });
    expect(
      decode("thread.checkout.file-reference-updated@1", {
        kind: "file-reference-updated",
        file,
      }),
    ).toEqual({ kind: "file-reference-updated", file });
    expect(
      decode("thread.checkout.runtime-work-updated@1", {
        kind: "runtime-work-updated",
        work: runtimeWork,
      }),
    ).toEqual({ kind: "runtime-work-updated", work: runtimeWork });

    for (const [eventName, payload] of [
      [
        "checkout.observed@1",
        { kind: "checkout-observed", checkout: { ...checkout, canonicalPath: "/private/repo" } },
      ],
      [
        "thread.checkout.file-reference-updated@1",
        { kind: "file-reference-updated", file: { ...file, body: "private bytes" } },
      ],
      [
        "thread.checkout.runtime-work-updated@1",
        { kind: "runtime-work-updated", work: { ...runtimeWork, rawOutput: "private bytes" } },
      ],
    ] as const) {
      expect(() => decode(eventName, payload)).toThrow();
    }
    expect(() => decode("code.future-event@1", {})).toThrow();
    expect(() =>
      decode("thread.checkout.file-reference-updated@1", {
        kind: "file-reference-updated",
        file: { ...file, version: undefined },
      }),
    ).toThrow();
    expect(() =>
      decode("thread.checkout.runtime-work-updated@1", {
        kind: "runtime-work-updated",
        work: { ...runtimeWork, digest: "e".repeat(64) },
      }),
    ).toThrow();
    expect(
      decode("thread.checkout.file-reference-updated@1", {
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
    expect(decodeThreadWithCheckout(worker)).toEqual(worker);
    expect(decodeThreadWithCheckout(thread)).not.toHaveProperty("coordinatorFlow");
    for (const coordinatorFlow of ["", " Security", "x".repeat(41), "two\nlines"]) {
      expect(() => decodeThreadWithCheckout({ ...worker, coordinatorFlow })).toThrow();
    }

    const settings = {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      version: 1,
      updatedAt: now,
    };
    const reviewFlowsByProject = { [ids.project]: "off" };
    expect(decodeCheckoutSettings({ ...settings, reviewFlowsByProject })).toMatchObject({
      ...settings,
      reviewFlowsByProject,
    });
    expect(decodeCheckoutSettings(settings)).not.toHaveProperty("reviewFlowsByProject");
    expect(() =>
      decodeCheckoutSettings({ ...settings, reviewFlowsByProject: { [ids.project]: "settings" } }),
    ).toThrow();

    const change = {
      kind: THREAD_COMMAND.checkout.updateSettings,
      expectedVersion: 1,
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
    };
    expect(decodeCheckoutThreadCommand({ ...change, reviewFlowsByProject })).toMatchObject({
      reviewFlowsByProject,
    });
    // Use Settings for every Project is the empty map.
    expect(decodeCheckoutThreadCommand({ ...change, reviewFlowsByProject: {} })).toMatchObject({
      reviewFlowsByProject: {},
    });
    expect(decodeCheckoutThreadCommand(change)).not.toHaveProperty("reviewFlowsByProject");

    const decode = codeContracts.decodeCheckoutThreadPersistenceEventPayload;
    for (const [eventName, kind] of [
      ["thread.created@1", "thread-created"],
      ["thread.updated@1", "thread-updated"],
    ] as const) {
      expect(decode(eventName, { kind, thread: worker })).toEqual({ kind, thread: worker });
      expect(decode(eventName, { kind, thread })).toEqual({ kind, thread });
    }
    const saved = { kind: "settings-updated", settings };
    expect(decode("checkout.settings-updated@1", saved)).toMatchObject(saved);
    expect(decode("checkout.settings-updated@1", saved)).not.toHaveProperty(
      "settings.reviewFlowsByProject",
    );
    expect(
      decode("checkout.settings-updated@1", {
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
    expect(decodeThreadWithCheckout(coordinator)).toEqual(coordinator);
    expect(decodeThreadWithCheckout(thread)).not.toHaveProperty("coordinatorChoices");
    // Each part stands alone: a coordinator may keep only one of the three.
    for (const part of [{}, { reviewFlows: "off" }, { defaultFlow: "Security" }]) {
      expect(decodeThreadWithCheckout({ ...thread, coordinatorChoices: part })).toMatchObject({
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
      expect(() => decodeThreadWithCheckout({ ...thread, coordinatorChoices: refused })).toThrow();
    }

    const decode = codeContracts.decodeCheckoutThreadPersistenceEventPayload;
    for (const [eventName, kind] of [
      ["thread.created@1", "thread-created"],
      ["thread.updated@1", "thread-updated"],
    ] as const) {
      expect(decode(eventName, { kind, thread: coordinator })).toEqual({
        kind,
        thread: coordinator,
      });
      expect(decode(eventName, { kind, thread })).toEqual({ kind, thread });
    }

    const change = {
      kind: THREAD_COMMAND.checkout.setCoordinatorChoices,
      threadId: ids.thread,
      expectedVersion: 1,
    };
    expect(decodeCheckoutThreadCommand({ ...change, choices: coordinatorChoices })).toEqual({
      ...change,
      choices: coordinatorChoices,
    });
    // Returning every part to the Project's is the empty set of choices.
    expect(decodeCheckoutThreadCommand({ ...change, choices: {} })).toEqual({
      ...change,
      choices: {},
    });
    expect(() => decodeCheckoutThreadCommand(change)).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({ ...change, choices: { reviewFlows: "on" } }),
    ).toThrow();
  });

  it("carries a coordinator's scope, and replays journals written before it unchanged", () => {
    const other = "10000000-0000-4000-8000-0000000000d1";
    const entry = {
      projectId: other,
      entryId: "10000000-0000-4000-8000-0000000000e1",
      addedAt: "2026-12-30T10:00:00.000Z",
    };
    const removed = {
      projectId: other,
      entryId: entry.entryId,
      removedAt: "2026-12-30T11:00:00.000Z",
    };
    const folders = [{ projectId: ids.project, folderId: `folder_${"a".repeat(64)}` }];
    const decode = codeContracts.decodeCheckoutThreadPersistenceEventPayload;
    for (const coordinatorScope of [
      { projects: [entry] },
      { projects: [], folders },
      { projects: [], removed: [removed] },
    ]) {
      const coordinator = { ...thread, coordinator: true, coordinatorScope };
      expect(decode("thread.updated@1", { kind: "thread-updated", thread: coordinator })).toEqual({
        kind: "thread-updated",
        thread: coordinator,
      });
    }
    expect(decodeThreadWithCheckout(thread)).not.toHaveProperty("coordinatorScope");
    for (const refused of [
      { projects: [] },
      { projects: [entry, entry] },
      { projects: [entry], removed: [removed] },
      { projects: [entry], folders: [...folders, ...folders] },
      { projects: [{ ...entry, folder: "docs" }] },
    ]) {
      expect(() =>
        decode("thread.updated@1", {
          kind: "thread-updated",
          thread: { ...thread, coordinatorScope: refused },
        }),
      ).toThrow();
    }
  });

  it("refuses a managed thread creation command that carries a coordinator's own choices", () => {
    const managed = {
      kind: THREAD_COMMAND.checkout.createManaged,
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
    expect(decodeCheckoutThreadCommand(managed).kind).toBe(THREAD_COMMAND.checkout.createManaged);
    expect(() =>
      decodeCheckoutThreadCommand({ ...managed, coordinatorChoices: { reviewFlows: "off" } }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadCommand({ ...managed, choices: { reviewFlows: "off" } }),
    ).toThrow();
  });

  it("replays pre-outcome thread journals by defaulting a missing delivery outcome", () => {
    // Compatibility rule: delivery outcome kinds were introduced after Code
    // threads already persisted delivery targets. Historical
    // `thread.created@1` / `thread.updated@1` events embed a delivery
    // target with no `outcomeKind`. Replaying them must never fail; the missing
    // kind decodes as `CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT` so the thread is
    // treated as targeting the committed work it already carried a branch and
    // remote for, without fabricating a PR-level outcome the user never
    // confirmed. New writes always stamp a confirmed `outcomeKind`.
    const decode = (codeContracts as Record<string, unknown>)[
      "decodeCheckoutThreadPersistenceEventPayload"
    ] as ((eventName: string, payload: unknown) => unknown) | undefined;
    expect(decode).toBeTypeOf("function");
    if (decode === undefined) return;

    expect(codeContracts.CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT).toBe("local-implementation");

    const { outcomeKind: _confirmed, ...deliveryTargetWithoutOutcome } = deliveryTarget;
    const legacyThread = { ...thread, deliveryTarget: deliveryTargetWithoutOutcome } as const;

    for (const [eventName, kind] of [
      ["thread.created@1", "thread-created"],
      ["thread.updated@1", "thread-updated"],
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
      decode("thread.created@1", {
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
    const command = decodeCheckoutThreadCommand({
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
      decodeCheckoutThreadCommand({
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
      decodeCheckoutThreadCommandResult({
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
    kind: THREAD_COMMAND.checkout.createManaged,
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
    expect(decodeCheckoutThreadCommand(managedCommand)).toEqual(managedCommand);
  });

  it("accepts an issue reference on managed thread creation and rejects assembled issue text", () => {
    expect(
      decodeCheckoutThreadCommand({
        ...managedCommand,
        issueContext: { owner: "octant", name: "octant", number: 7 },
      }),
    ).toMatchObject({
      issueContext: { owner: "octant", name: "octant", number: 7 },
    });
    expect(
      decodeCheckoutThreadCommand({
        ...managedCommand,
        linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
      }),
    ).toMatchObject({
      linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
    });
    expect(() =>
      decodeCheckoutThreadCommand({
        ...managedCommand,
        issueContext: { owner: "octant", name: "octant", number: 7, body: "assembled" },
      }),
    ).toThrow();
  });

  it("rejects a managed thread creation command with an empty source branch or excess field", () => {
    expect(() => decodeCheckoutThreadCommand({ ...managedCommand, sourceBranch: "" })).toThrow();
    expect(() => decodeCheckoutThreadCommand({ ...managedCommand, extra: 1 })).toThrow();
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
    const result = decodeCheckoutThreadCommandResult({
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
    const refused = decodeCheckoutThreadCommandResult({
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
      decodeCheckoutThreadCommandResult({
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
      decodeThreadWithCheckout({ ...thread, coordinator: true, coordinatorDoneWhen: valid }),
    ).toMatchObject({ coordinatorDoneWhen: valid });
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
        threadId: ids.thread,
        expectedVersion: 1,
        doneWhen: valid,
      }),
    ).toMatchObject({ kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen, doneWhen: valid });
    expect(
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
        threadId: ids.thread,
        expectedVersion: 2,
      }),
    ).toEqual({
      kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
      threadId: ids.thread,
      expectedVersion: 2,
    });

    const scopeCommand = (fields: object) =>
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.setCoordinatorScope,
        threadId: ids.thread,
        expectedVersion: 1,
        ...fields,
      });
    const places = { projectIds: [ids.project], folders: [] };
    expect(scopeCommand({ places })).toMatchObject({ places });
    // The host writes entry ids and dates, so a client cannot name them.
    expect(() => scopeCommand({ places: { ...places, removed: [] } })).toThrow();
    expect(() => scopeCommand({ places: { projectIds: [ids.project, ids.project] } })).toThrow();
    expect(() => scopeCommand({ places, previewDigest: "seen" })).toThrow();

    const coordinate = (fields: object) =>
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.directThreads,
        threadId: ids.project,
        expectedVersion: 1,
        ...fields,
      });
    const threads = [{ threadId: ids.thread, expectedVersion: 2 }];
    expect(coordinate({ threads, wake: false })).toMatchObject({ threads, wake: false });
    // The wake is a choice the person makes, so a client that leaves it out is refused.
    expect(() => coordinate({ threads })).toThrow();
    expect(() => coordinate({ threads: [], wake: false })).toThrow();
    expect(() => coordinate({ threads: [...threads, ...threads], wake: false })).toThrow();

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

  it("decodes optional linked checkouts on checkout threads within bounds and rejects empty or oversized lists", () => {
    const linkedCheckout = {
      checkoutId: codeContracts.decodeCodeCheckoutId("00000000-0000-4000-8000-000000000901"),
      repositoryId: `repo_${"1".repeat(64)}`,
      label: "repo-a",
    };

    // Single-repo threads omit linkedCheckouts completely.
    const single = decodeThreadWithCheckout(thread);
    expect(single.linkedCheckouts).toBeUndefined();
    expect("linkedCheckouts" in single).toBe(false);

    // Multi-repo threads carry 1..MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS entries.
    const multi = decodeThreadWithCheckout({ ...thread, linkedCheckouts: [linkedCheckout] });
    expect(multi.linkedCheckouts).toEqual([linkedCheckout]);

    // Empty and oversized linkedCheckouts arrays are rejected.
    expect(() => decodeThreadWithCheckout({ ...thread, linkedCheckouts: [] })).toThrow();
    expect(() =>
      decodeThreadWithCheckout({
        ...thread,
        linkedCheckouts: Array.from(
          { length: codeContracts.MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS + 1 },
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
      kind: THREAD_COMMAND.checkout.createManaged,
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
    const singleManaged = codeContracts.decodeCheckoutThreadCommand(baseManagedCommand);
    expect(singleManaged.kind).toBe(THREAD_COMMAND.checkout.createManaged);
    if (singleManaged.kind === THREAD_COMMAND.checkout.createManaged) {
      expect(singleManaged.repositories).toBeUndefined();
    }
    const repoB = `repo_${"b".repeat(64)}`;
    const multiManaged = codeContracts.decodeCheckoutThreadCommand({
      ...baseManagedCommand,
      repositories: [
        { repositoryId, sourceBranch: "main", startFromOrigin: false },
        { repositoryId: repoB, sourceBranch: "develop", startFromOrigin: true },
      ],
    });
    expect(multiManaged.kind).toBe(THREAD_COMMAND.checkout.createManaged);
    if (multiManaged.kind === THREAD_COMMAND.checkout.createManaged) {
      expect(multiManaged.repositories).toHaveLength(2);
    }
    expect(() =>
      codeContracts.decodeCheckoutThreadCommand({
        ...baseManagedCommand,
        repositories: [],
      }),
    ).toThrow();
    expect(() =>
      codeContracts.decodeCheckoutThreadCommand({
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
