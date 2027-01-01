import type { ThreadRoute } from "@octant/contracts/thread-route";
import { decodeProviderInstance } from "@octant/contracts";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import {
  decodeBindingRevisionId,
  decodeCodeCheckoutId,
  decodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeThreadWorkingDirectory,
  decodeWindowId,
  decodeWorktreeReceiptId,
  type ThreadWithCheckout,
  type ProviderMention,
} from "@octant/contracts";
import { openCodeProjectModels } from "./openCodeProjectModels";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { contextKeyForProject, defaultWindowWorkspace } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createThreadProviderMentionsAccess,
  readThreadProviderMentions,
  type ThreadProviderMentionsSources,
} from "./threadProviderMentions";

const windowId = decodeWindowId("80000000-0000-4000-8000-000000000001");
const projectId = decodeProjectId("80000000-0000-4000-8000-000000000002");
const checkoutThreadId = decodeThreadId("80000000-0000-4000-8000-000000000003");
const folderThreadId = decodeThreadId("80000000-0000-4000-8000-000000000004");
const checkoutId = decodeCodeCheckoutId("80000000-0000-4000-8000-000000000005");
const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000006");
const revisionId = decodeBindingRevisionId("80000000-0000-4000-8000-000000000007");
const receiptId = decodeWorktreeReceiptId("80000000-0000-4000-8000-000000000008");

const accountMentions: ReadonlyArray<ProviderMention> = [
  { kind: "skill", name: "tidy", description: "Tidy the code" },
  { kind: "plugin", name: "docs", description: "Search the docs" },
];

const projectAndAccountMentions: ReadonlyArray<ProviderMention> = [
  { kind: "skill", name: "local", scope: "project", description: "Deploy this Project" },
  ...accountMentions,
];

const tempRoots: string[] = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeFolder(...subfolders: ReadonlyArray<string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-thread-mentions-")));
  tempRoots.push(root);
  for (const sub of subfolders) mkdirSync(join(root, sub), { recursive: true });
  return root;
}

function fixture(
  overrides: {
    readonly root?: string;
    readonly worktreePath?: string;
    readonly projectType?: ThreadRoute;
    readonly checkoutKind?: "existing-worktree" | "managed-worktree" | "remote-root";
    readonly checkoutThreadLifecycle?: ThreadWithCheckout["lifecycle"];
    readonly executionPolicy?: "approval-gated" | "full-access" | "plan";
    readonly workingDirectory?: string;
    readonly accountNativeSetup?: boolean;
    readonly nativeProviders?: ReadonlyArray<string>;
    readonly threadChoice?: "on" | "off";
    readonly excludeProvider?: boolean;
    readonly strict?: boolean;
    readonly canAccessProject?: boolean;
    readonly serverProject?: boolean;
    readonly listMentions?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const root = overrides.root ?? makeFolder("packages/app");
  const listMentions =
    overrides.listMentions ?? vi.fn(() => Effect.succeed(projectAndAccountMentions));
  const projectType = overrides.projectType ?? "code";
  const checkoutKind = overrides.checkoutKind ?? "existing-worktree";
  const sources: ThreadProviderMentionsSources = {
    canAccessProject: async () => overrides.canAccessProject ?? true,
    readThreadWithCheckout: () =>
      ({
        id: checkoutThreadId,
        projectId,
        checkoutId,
        providerInstanceId: instanceId,
        bindingRevisionId: revisionId,
        lifecycle: overrides.checkoutThreadLifecycle ?? "active",
        executionPolicy: overrides.executionPolicy ?? "approval-gated",
      }) as never,
    readCodeCheckout: () =>
      (checkoutKind === "managed-worktree"
        ? { id: checkoutId, kind: "managed-worktree", ownershipReceiptId: receiptId }
        : { id: checkoutId, kind: checkoutKind }) as never,
    readThreadWithFolderGrant: () =>
      ({
        id: folderThreadId,
        projectId,
        providerInstanceId: instanceId,
        bindingRevisionId: revisionId,
        lifecycle: "active",
        access: "ask-first",
        ...(overrides.workingDirectory === undefined
          ? {}
          : { workingDirectory: decodeThreadWorkingDirectory(overrides.workingDirectory) }),
      }) as never,
    readProject: () =>
      (projectType === "chat"
        ? { id: projectId, type: "chat", lifecycle: "active" }
        : {
            id: projectId,
            type: projectType,
            lifecycle: "active",
            ...(overrides.excludeProvider
              ? { providerPolicy: { mode: "whitelist", providerInstanceIds: [] } }
              : {}),
            binding: { canonicalRoot: root },
            bindingHistory: [{ revisionId }],
            ...(overrides.nativeProviders === undefined
              ? {}
              : { nativeProviders: overrides.nativeProviders }),
          }) as never,
    readProviderInstance: () =>
      ({
        id: instanceId,
        driverKind: "codex",
        enabled: true,
        ...(overrides.accountNativeSetup === undefined
          ? {}
          : { nativeSetup: overrides.accountNativeSetup }),
      }) as never,
    readThreadNativeSetup: () => overrides.threadChoice,
    readStrict: () => overrides.strict ?? false,
    isServerProject: () => overrides.serverProject ?? false,
    resolveManagedWorktreePath: async () => overrides.worktreePath,
    observedMentions: () => accountMentions,
    resolveDriver: () => ({ kind: "codex", listMentions }) as never,
  };
  return { root, sources, listMentions };
}

describe("reading a thread's provider mentions for the composer @ menu", () => {
  it("reads OpenCode 2 providers and excludes disabled and tool-less Project models", async () => {
    const folder = makeFolder();
    writeFileSync(
      join(folder, "opencode.json"),
      JSON.stringify({
        providers: {
          lab: {
            models: {
              solver: { name: "Local Solver" },
              off: { disabled: true },
              chat: { capabilities: { tools: false } },
            },
          },
        },
      }),
    );
    expect(await openCodeProjectModels(folder)).toMatchObject([
      { id: "lab/solver", displayName: "Local Solver · Project" },
    ]);
  });

  it("checks the destination account when switching an existing thread to a Project model", async () => {
    const destination = decodeProviderInstanceId("80000000-0000-4000-8000-000000000016");
    const f = fixture({ checkoutKind: "managed-worktree", worktreePath: makeFolder() });
    const listProjectModels = vi.fn(() => Effect.succeed([]));
    const sources = {
      ...f.sources,
      readProviderInstance: (id: typeof destination) =>
        id === destination
          ? decodeProviderInstance({
              id,
              driverKind: "opencode",
              enabled: true,
              displayName: "Local",
              configuration: { kind: "opencode-cli", binaryPath: "/opt/opencode" },
              version: 1,
              createdAt: "2026-12-01T00:00:00.000Z",
              updatedAt: "2026-12-01T00:00:00.000Z",
              environmentPolicy: "inherit-host",
            })
          : f.sources.readProviderInstance(id),
      resolveDriver: (id: typeof destination) =>
        id === destination
          ? ({ kind: "opencode", listProjectModels } as never)
          : f.sources.resolveDriver(id),
    };
    await readThreadProviderMentions(sources, windowId, {
      kind: "mentions",
      mode: "code",
      threadId: String(checkoutThreadId),
      modelsFor: destination,
    });
    expect(listProjectModels).toHaveBeenCalledWith(
      expect.objectContaining({ instanceId: destination, strict: false }),
    );
    expect(f.listMentions).not.toHaveBeenCalled();
  });

  it("offers only static project model names in the bound checkout, under its native setup and policy", async () => {
    const folder = makeFolder();
    writeFileSync(
      join(folder, "opencode.jsonc"),
      `{
      // Static model identity only. Never resolve settings or expose provider keys.
      "provider":{"lab":{"options":{"apiKey":"omitted"},"models":{"solver":{"name":"Solver"},"{env:TOKEN}":{}}}},
    }`,
    );
    const request = {
      kind: "mentions",
      mode: "code",
      threadId: String(checkoutThreadId),
      modelsFor: instanceId,
    } as const;
    const read = async (extra: Parameters<typeof fixture>[0]) => {
      const f = fixture({ checkoutKind: "managed-worktree", worktreePath: folder, ...extra });
      return readThreadProviderMentions(
        {
          ...f.sources,
          resolveDriver: () =>
            ({
              listProjectModels: ({ projectRoot }: { projectRoot: string }) =>
                Effect.promise(() => openCodeProjectModels(projectRoot)),
            }) as never,
        },
        windowId,
        request,
      );
    };
    const result = await read({});
    expect(result).toMatchObject({
      status: "ok",
      models: [
        {
          id: "lab/solver",
          displayName: "Solver · Project",
          source: "manual",
          verification: "unverified",
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("omitted");
    expect(await read({ canAccessProject: false })).toEqual({ status: "unauthorized" });
    for (const option of [
      { excludeProvider: true },
      { strict: true },
      { executionPolicy: "plan" as const },
      { threadChoice: "off" as const },
    ]) {
      expect(await read(option)).not.toHaveProperty("models.0");
    }
    const other = makeFolder();
    symlinkSync(join(folder, "opencode.jsonc"), join(other, "opencode.json"));
    expect(await openCodeProjectModels(other)).toEqual([]);
  });

  it("queries the checkout thread's checkout folder and returns Project skills when nativeSetup.skills is on", async () => {
    const worktreePath = makeFolder();
    const f = fixture({ checkoutKind: "managed-worktree", worktreePath });
    const result = await readThreadProviderMentions(f.sources, windowId, {
      kind: "mentions",
      mode: "code",
      threadId: String(checkoutThreadId),
    });
    expect(result).toEqual({ status: "ok", mentions: projectAndAccountMentions });
    expect(f.listMentions).toHaveBeenCalledExactlyOnceWith({
      instanceId,
      projectRoot: worktreePath,
      nativeSetup: expect.objectContaining({ skills: true }),
    });
  });

  it("omits Project skills without querying the folder when nativeSetup.skills is off", async () => {
    const threadOff = fixture({ threadChoice: "off", executionPolicy: "full-access" });
    expect(
      await readThreadProviderMentions(threadOff.sources, windowId, {
        kind: "mentions",
        mode: "code",
        threadId: String(checkoutThreadId),
      }),
    ).toEqual({ status: "ok", mentions: accountMentions });
    expect(threadOff.listMentions).not.toHaveBeenCalled();

    const accountOff = fixture({ accountNativeSetup: false, executionPolicy: "approval-gated" });
    expect(
      await readThreadProviderMentions(accountOff.sources, windowId, {
        kind: "mentions",
        mode: "code",
        threadId: String(checkoutThreadId),
      }),
    ).toEqual({ status: "ok", mentions: accountMentions });
    expect(accountOff.listMentions).not.toHaveBeenCalled();
  });

  it("queries the folder thread's working directory when Project skills are on", async () => {
    const f = fixture({ projectType: "work", workingDirectory: "packages/app" });
    const result = await readThreadProviderMentions(f.sources, windowId, {
      kind: "mentions",
      mode: "work",
      threadId: String(folderThreadId),
    });
    expect(result).toEqual({ status: "ok", mentions: projectAndAccountMentions });
    expect(f.listMentions).toHaveBeenCalledExactlyOnceWith({
      instanceId,
      projectRoot: join(f.root, "packages/app"),
      nativeSetup: expect.objectContaining({ skills: true }),
    });
  });

  it("never reads Project skills through a Work root an agent replaced with a link", async () => {
    const elsewhere = makeFolder("packages/app");
    const parent = makeFolder();
    const root = join(parent, "plan");
    symlinkSync(elsewhere, root);
    const f = fixture({ projectType: "work", root });
    const result = await readThreadProviderMentions(f.sources, windowId, {
      kind: "mentions",
      mode: "work",
      threadId: String(folderThreadId),
    });
    expect(result).toEqual({ status: "ok", mentions: accountMentions });
    expect(f.listMentions).not.toHaveBeenCalled();
  });

  it("never lists local Project skills for a server Project or remote checkout", async () => {
    const serverCode = fixture({ checkoutKind: "remote-root", serverProject: true });
    expect(
      await readThreadProviderMentions(serverCode.sources, windowId, {
        kind: "mentions",
        mode: "code",
        threadId: String(checkoutThreadId),
      }),
    ).toEqual({ status: "ok", mentions: accountMentions });
    expect(serverCode.listMentions).not.toHaveBeenCalled();

    const serverWork = fixture({ projectType: "work", serverProject: true });
    expect(
      await readThreadProviderMentions(serverWork.sources, windowId, {
        kind: "mentions",
        mode: "work",
        threadId: String(folderThreadId),
      }),
    ).toEqual({ status: "ok", mentions: accountMentions });
    expect(serverWork.listMentions).not.toHaveBeenCalled();
  });

  it("refuses a window that does not have access to the thread's or draft's Project", async () => {
    const f = fixture({ canAccessProject: false });
    expect(
      await readThreadProviderMentions(f.sources, windowId, {
        kind: "mentions",
        mode: "code",
        threadId: String(checkoutThreadId),
      }),
    ).toEqual({ status: "unauthorized" });
    expect(
      await readThreadProviderMentions(f.sources, windowId, {
        kind: "draft-mentions",
        mode: "code",
        projectId,
        providerInstanceId: instanceId,
      }),
    ).toEqual({ status: "unauthorized" });
    expect(f.listMentions).not.toHaveBeenCalled();
  });

  it("lists Project skills for a local checkout draft and omits them for a memory Project or off setup", async () => {
    const localDraft = fixture({ accountNativeSetup: false });
    expect(
      await readThreadProviderMentions(localDraft.sources, windowId, {
        kind: "draft-mentions",
        mode: "code",
        projectId,
        providerInstanceId: instanceId,
        executionPolicy: "full-access",
      }),
    ).toEqual({ status: "ok", mentions: projectAndAccountMentions });
    expect(localDraft.listMentions).toHaveBeenCalledExactlyOnceWith({
      instanceId,
      projectRoot: localDraft.root,
      nativeSetup: expect.objectContaining({ skills: true }),
    });

    const memoryProject = fixture({ projectType: "chat" });
    expect(
      await readThreadProviderMentions(memoryProject.sources, windowId, {
        kind: "draft-mentions",
        mode: "code",
        projectId,
        providerInstanceId: instanceId,
      }),
    ).toEqual({ status: "ok", mentions: accountMentions });
    expect(memoryProject.listMentions).not.toHaveBeenCalled();
  });

  it.each(["waiting", "interrupted"] as const)(
    "lists Project and account mentions for a %s Code thread and omits archived threads",
    async (lifecycle) => {
      const openable = fixture({ checkoutThreadLifecycle: lifecycle });
      expect(
        await readThreadProviderMentions(openable.sources, windowId, {
          kind: "mentions",
          mode: "code",
          threadId: String(checkoutThreadId),
        }),
      ).toEqual({ status: "ok", mentions: projectAndAccountMentions });
      expect(openable.listMentions).toHaveBeenCalledTimes(1);

      const archived = fixture({ checkoutThreadLifecycle: "archived" });
      expect(
        await readThreadProviderMentions(archived.sources, windowId, {
          kind: "mentions",
          mode: "code",
          threadId: String(checkoutThreadId),
        }),
      ).toEqual({ status: "ok", mentions: [] });
      expect(archived.listMentions).not.toHaveBeenCalled();
    },
  );

  it("enforces per-window Project binding and person-paired device policy without leaking another Project's skills", async () => {
    const projectA = decodeProjectId("80000000-0000-4000-8000-000000000021");
    const projectB = decodeProjectId("80000000-0000-4000-8000-000000000022");
    const pairedDevice = decodeWindowId("80000000-0000-4000-8000-000000000023");
    const hubDevice = decodeWindowId("80000000-0000-4000-8000-000000000024");
    const rootA = makeFolder();
    const rootB = makeFolder();
    const baseWorkspace = defaultWindowWorkspace(windowId);
    const workspaceA = {
      ...baseWorkspace,
      contextByMode: {
        ...baseWorkspace.contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, projectA, rootA),
      },
    };
    const projects = new Map([
      [
        String(projectA),
        {
          id: projectA,
          type: "code",
          lifecycle: "active",
          binding: { canonicalRoot: rootA },
          bindingHistory: [{ revisionId }],
        },
      ],
      [
        String(projectB),
        {
          id: projectB,
          type: "code",
          lifecycle: "active",
          binding: { canonicalRoot: rootB },
          bindingHistory: [{ revisionId }],
        },
      ],
    ]);
    const canAccessProject = createThreadProviderMentionsAccess({
      listLiveWindowIds: () => [windowId],
      readWorkspace: (id) => (String(id) === String(windowId) ? workspaceA : undefined),
      readProject: (id) => projects.get(String(id)) as never,
      readDevices: () => [
        { device_id: String(pairedDevice), state: "active" },
        { device_id: String(hubDevice), state: "active" },
      ],
      approvedByPerson: (deviceId) => deviceId === String(pairedDevice),
      isRestrictedDeviceScope: (scopeId) => String(scopeId) === String(hubDevice),
    });

    const f = fixture({ root: rootB });
    const sources: ThreadProviderMentionsSources = {
      ...f.sources,
      canAccessProject,
      readProject: (id) => projects.get(String(id)) as never,
    };

    // Window bound to Project A is refused when requesting mentions for Project B.
    expect(
      await readThreadProviderMentions(sources, windowId, {
        kind: "draft-mentions",
        mode: "code",
        projectId: projectB,
        providerInstanceId: instanceId,
      }),
    ).toEqual({ status: "unauthorized" });
    expect(f.listMentions).not.toHaveBeenCalled();

    // Window bound to Project A is allowed for Project A.
    expect(
      await readThreadProviderMentions(sources, windowId, {
        kind: "draft-mentions",
        mode: "code",
        projectId: projectA,
        providerInstanceId: instanceId,
      }),
    ).toEqual({ status: "ok", mentions: projectAndAccountMentions });
    expect(f.listMentions).toHaveBeenCalledTimes(1);

    // Unproved / restricted device is refused for Project B.
    expect(
      await readThreadProviderMentions(sources, hubDevice, {
        kind: "draft-mentions",
        mode: "code",
        projectId: projectB,
        providerInstanceId: instanceId,
      }),
    ).toEqual({ status: "unauthorized" });

    // Person-paired device reaches active Project B.
    expect(
      await readThreadProviderMentions(sources, pairedDevice, {
        kind: "draft-mentions",
        mode: "code",
        projectId: projectB,
        providerInstanceId: instanceId,
      }),
    ).toEqual({ status: "ok", mentions: projectAndAccountMentions });
  });

  it("returns Project-scoped slash commands without leaking another Project's commands", async () => {
    const f = fixture({ projectType: "code" });
    const otherRoot = makeFolder();
    const projectCommands = [{ name: "deploy", description: "Deploy this Project" }];
    const otherCommands = [{ name: "other-cmd", description: "Other Project" }];
    const accountCommands = [{ name: "compact", description: "Compact conversation" }];
    const sources: ThreadProviderMentionsSources = {
      ...f.sources,
      observedCommands: () => accountCommands,
      observedProjectCommands: (_id, root) =>
        root === f.root ? projectCommands : root === otherRoot ? otherCommands : undefined,
    };

    expect(
      await readThreadProviderMentions(sources, windowId, {
        kind: "mentions",
        mode: "code",
        threadId: String(checkoutThreadId),
      }),
    ).toEqual({
      status: "ok",
      mentions: projectAndAccountMentions,
      commands: projectCommands,
    });
  });

  it("falls back to account-level commands when a Project has no session-observed commands yet", async () => {
    const f = fixture({ projectType: "code" });
    const accountCommands = [{ name: "compact", description: "Compact conversation" }];
    const sources: ThreadProviderMentionsSources = {
      ...f.sources,
      observedCommands: () => accountCommands,
      observedProjectCommands: () => undefined,
    };

    expect(
      await readThreadProviderMentions(sources, windowId, {
        kind: "mentions",
        mode: "code",
        threadId: String(checkoutThreadId),
      }),
    ).toEqual({
      status: "ok",
      mentions: projectAndAccountMentions,
      commands: accountCommands,
    });
  });

  it("hides cached Project commands when trust is revoked, thread setup is off, or the thread is in Plan", async () => {
    const projectCommands = [{ name: "project-deploy", description: "Project only" }];
    const accountCommands = [{ name: "compact", description: "Account compact" }];
    const makeClaudeSources = (
      overrides: NonNullable<Parameters<typeof fixture>[0]>,
    ): ThreadProviderMentionsSources => {
      const f = fixture(overrides);
      return {
        ...f.sources,
        readProviderInstance: () =>
          ({
            id: instanceId,
            driverKind: "claude",
            enabled: true,
            ...(overrides.accountNativeSetup === undefined
              ? {}
              : { nativeSetup: overrides.accountNativeSetup }),
          }) as never,
        observedMentions: () => [
          { kind: "skill", name: "account-skill", invocation: "/", description: "Account skill" },
        ],
        observedCommands: () => accountCommands,
        observedProjectCommands: () => projectCommands,
        resolveDriver: () => ({ kind: "claude", listMentions: f.listMentions }) as never,
      };
    };

    // Untrusted Project under Strict: falls back to account-level commands only.
    const untrusted = await readThreadProviderMentions(
      makeClaudeSources({ projectType: "code", strict: true, nativeProviders: [] }),
      windowId,
      { kind: "mentions", mode: "code", threadId: String(checkoutThreadId) },
    );
    expect(untrusted).toMatchObject({ status: "ok", commands: accountCommands });

    // Plan mode: hides Project commands and falls back to account-level commands.
    const plan = await readThreadProviderMentions(
      makeClaudeSources({
        projectType: "code",
        strict: false,
        executionPolicy: "plan",
        nativeProviders: ["claude"],
      }),
      windowId,
      { kind: "mentions", mode: "code", threadId: String(checkoutThreadId) },
    );
    expect(plan).toMatchObject({ status: "ok", commands: accountCommands });

    // Thread native setup turned off: hides BOTH Project commands AND Claude's account skills,
    // including any duplicate slash command entry advertised for that disabled skill.
    const setupOffSources = makeClaudeSources({
      projectType: "code",
      strict: false,
      threadChoice: "off",
      nativeProviders: ["claude"],
    });
    const setupOff = await readThreadProviderMentions(
      {
        ...setupOffSources,
        observedCommands: () => [
          ...accountCommands,
          { name: "account-skill", description: "Account skill" },
        ],
      },
      windowId,
      { kind: "mentions", mode: "code", threadId: String(checkoutThreadId) },
    );
    expect(setupOff).toEqual({
      status: "ok",
      mentions: [],
      commands: accountCommands,
    });
  });

  it("passes readDraftStrict to first-turn draft mentions so Strict off trusts added Projects", async () => {
    const f = fixture({ projectType: "code", nativeProviders: [] });
    const receivedNativeSetups: Array<unknown> = [];
    const listMentions = vi.fn((input: { readonly nativeSetup?: unknown }) => {
      receivedNativeSetups.push(input.nativeSetup);
      return Effect.succeed(projectAndAccountMentions);
    });
    const baseSources: ThreadProviderMentionsSources = {
      ...f.sources,
      readProviderInstance: () =>
        ({
          id: instanceId,
          driverKind: "claude",
          enabled: true,
        }) as never,
      resolveDriver: () => ({ kind: "claude", listMentions }) as never,
    };

    await readThreadProviderMentions({ ...baseSources, readDraftStrict: () => false }, windowId, {
      kind: "draft-mentions",
      mode: "code",
      projectId,
      providerInstanceId: instanceId,
    });
    await readThreadProviderMentions({ ...baseSources, readDraftStrict: () => true }, windowId, {
      kind: "draft-mentions",
      mode: "code",
      projectId,
      providerInstanceId: instanceId,
    });

    expect(receivedNativeSetups).toMatchObject([
      { skills: true, projectCode: true },
      { skills: true, projectCode: false },
    ]);
  });
});
