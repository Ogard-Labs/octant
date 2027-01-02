import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  CANVAS_SCHEMA_VERSION,
  decodeAggregateVersion,
  decodeThreadId,
  decodeEnvironmentPresentationState,
  decodeThreadWithFolderGrant,
  decodeProjectId,
  decodeShellCommand,
  decodeShellSettings,
  decodeWindowId,
  decodeWorkspaceTabId,
  type ThreadWithoutFolder,
  type ShellCommand,
  type Project,
  type WindowWorkspace,
} from "@octant/contracts";
import {
  defaultEnvironmentPresentationState,
  connectThreadSettingsPart,
  defaultOctantHarnessSettings,
  defaultShellSettings,
  defaultWindowWorkspace,
  resolveSurfaceDescriptors,
} from "@octant/domain";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CanvasProjection } from "./canvas/canvasProjection";
import { Journal } from "./persistence/journal";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { readDeviceRegistrations } from "./persistence/remoteAccessProjection";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { readShellSettings } from "./persistence/shellProjection";
import { openSqlite } from "./persistence/sqlitePort";
import { retimeDeviceRegistrations } from "./remote/deviceRegistrationLifetime";
import { createHostPersonScopes, createRestrictedDeviceScope } from "./hostPersonScope";
import { BrowserToolApprovalService } from "./browser/browserToolApprovalService";
import { isRoutineHostScope } from "./routineHostScope";
import { createBrowserRememberCallbacks, isRestrictedBrowserDevice } from "./wiring/browser";
import { ConcurrencyConflict, JournalWriteFailed } from "./persistence/journalErrors";
import type { PersistenceService } from "./persistence/persistenceService";
import { SHELL_SETTINGS_AGGREGATE_ID } from "./persistence/shellProjection";
import { OCTANT_LOCAL_ACTOR_ID, ShellService } from "./shellService";

const ids = {
  correlation: "00000000-0000-4000-8000-000000000201",
  event: "00000000-0000-4000-8000-000000000202",
  window: decodeWindowId("00000000-0000-4000-8000-000000000203"),
  otherWindow: decodeWindowId("00000000-0000-4000-8000-000000000204"),
} as const;
const now = "2026-07-13T12:00:00.000Z";
const projectId = decodeProjectId("00000000-0000-4000-8000-000000000205");

describe("ShellService", () => {
  it("starts fresh windows on the general composer and preserves saved windows", () => {
    const saved = defaultWindowWorkspace(ids.otherWindow);
    const { persistence, append } = persistenceStub({
      workspaceFor: (id) =>
        id === ids.otherWindow ? { workspace: saved, aggregateVersion: saved.version } : undefined,
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const fresh = service.bootstrap(ids.window);
    expect(fresh.workspace).toMatchObject({
      activeMode: "code",
      contextByMode: { code: { projectId: null } },
      layouts: { code: { surface: { kind: "welcome", mode: "code" } } },
    });
    expect(service.bootstrap(ids.otherWindow).workspace).toEqual(saved);
    expect(append).not.toHaveBeenCalled();
    expect(
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: fresh.workspaceVersion,
        operation: { kind: "focus-pane", mode: "code", paneId: fresh.workspace.activePaneIds.code },
      }),
    ).toMatchObject({ kind: "workspace-replaced", workspace: { activeMode: "code" } });
  });

  it("lets a fresh window turn off text conversations before saving its first layout", () => {
    const { persistence } = persistenceStub();
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const fresh = service.bootstrap(ids.window);
    expect(
      service.execute({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: fresh.settingsVersion,
        settings: { ...defaultShellSettings(), textThreadsEnabled: false },
      }),
    ).toMatchObject({ kind: "settings-replaced", settings: { textThreadsEnabled: false } });
  });

  it("keeps read-only bootstrap from registering a window and revokes registered access", () => {
    const { persistence } = persistenceStub();
    const service = new ShellService({
      persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });

    expect(service.readBootstrap(ids.window)).toBeUndefined();
    expect(service.hasLiveWindow(ids.window)).toBe(false);
    service.bootstrap(ids.window);
    expect(service.readBootstrap(ids.window)).toMatchObject({ connectionStatus: "connected" });
    expect(service.hasLiveWindow(ids.window)).toBe(true);
    service.revokeWindow(ids.window);
    expect(service.readBootstrap(ids.window)).toBeUndefined();
    expect(service.hasLiveWindow(ids.window)).toBe(false);
  });

  it("opens a moved thread's old link as its tombstone pane after its record was erased, and refuses any other missing thread", () => {
    const departed = decodeThreadId("00000000-0000-4000-8000-000000000230");
    const missing = decodeThreadId("00000000-0000-4000-8000-000000000231");
    const folderlessThreadLayout = defaultWindowWorkspace(ids.window).layouts.chat;
    if (folderlessThreadLayout.kind !== "pane") throw new Error("expected pane");
    const open = (threadId: typeof departed) => ({
      kind: "apply-workspace-operation" as const,
      windowId: ids.window,
      expectedVersion: 0,
      operation: {
        kind: "open-surface" as const,
        mode: "chat" as const,
        paneId: folderlessThreadLayout.paneId,
        surface: {
          kind: "thread" as const,
          id: "00000000-0000-4000-8000-000000000232" as never,
          threadId,
          mode: "chat" as const,
          title: "Plan the trip",
        },
      },
    });
    const departedThread = vi.fn(
      (thread: { readonly mode: string; readonly threadId: string }) =>
        thread.mode === "chat" && thread.threadId === String(departed),
    );

    const refused = persistenceStub();
    const refusing = new ShellService({
      persistence: refused.persistence,
      uuid: uuidSequence(),
      clock: () => now,
      departedThread,
    });
    refusing.bootstrap(ids.window);
    expect(() => refusing.execute(open(missing))).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "cross-context" }) }),
    );
    expect(refused.append).not.toHaveBeenCalled();

    const accepted = persistenceStub();
    const service = new ShellService({
      persistence: accepted.persistence,
      uuid: uuidSequence(),
      clock: () => now,
      departedThread,
    });
    service.bootstrap(ids.window);
    const result = service.execute(open(departed));
    expect(result).toMatchObject({ kind: "workspace-replaced" });
    // The tombstone binds no Project: the window keeps the context it read.
    expect(result.kind === "workspace-replaced" && result.workspace.contextByMode.chat).toEqual(
      defaultWindowWorkspace(ids.window).contextByMode.chat,
    );
  });

  it("requires an active matching Project before appending a Project surface", () => {
    const workspace = defaultWindowWorkspace(ids.window);
    const codeLayout = workspace.layouts.code;
    if (codeLayout.kind !== "pane") throw new Error("expected pane");
    const operation = {
      kind: "open-surface" as const,
      mode: "code" as const,
      paneId: codeLayout.paneId,
      surface: {
        kind: "project" as const,
        id: "00000000-0000-4000-8000-000000000206" as never,
        projectId,
        mode: "code" as const,
        title: "Project",
      },
    };
    for (const project of [
      undefined,
      projectFixture("chat"),
      { ...projectFixture("code"), lifecycle: "archived" as const },
    ]) {
      const fixture = persistenceStub({ project });
      const service = new ShellService({
        persistence: fixture.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      });
      service.bootstrap(ids.window);
      expect(() =>
        service.execute({
          kind: "apply-workspace-operation",
          windowId: ids.window,
          expectedVersion: 0,
          operation,
        }),
      ).toThrowError(
        expect.objectContaining({ failure: { category: "invalid", message: expect.any(String) } }),
      );
      expect(fixture.append).not.toHaveBeenCalled();
    }
    const accepted = persistenceStub({ project: projectFixture("code") });
    const service = new ShellService({
      persistence: accepted.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    expect(
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 0,
        operation,
      }),
    ).toMatchObject({ kind: "workspace-replaced" });
  });

  it("opens another Project's surface in its own pane under that Project's context", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const otherProject = decodeProjectId("00000000-0000-4000-8000-000000000210");
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: {
          host: base.contextByMode.code.host,
          mode: "code",
          projectId: otherProject,
          boundRoot: "/home/other",
        },
      },
    };
    const otherProjectFixture: Project = {
      ...projectFixture("code"),
      id: otherProject,
      binding: { canonicalRoot: "/home/other" },
    } as never;
    const fixture = persistenceStub({
      workspace: { workspace: anchored, aggregateVersion: 1 as never },
      projectFor: (id) =>
        id === otherProject ? (otherProjectFixture as never) : (projectFixture("code") as never),
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const operation = {
      kind: "open-surface" as const,
      mode: "code" as const,
      paneId: code.paneId,
      surface: {
        kind: "project" as const,
        id: "00000000-0000-4000-8000-000000000211" as never,
        projectId,
        mode: "code" as const,
        title: "Project",
      },
    };
    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 1,
      operation,
    });
    if (result.kind !== "workspace-replaced") throw new Error("expected a replaced workspace");
    const pane = result.workspace.layouts.code;
    if (pane.kind !== "pane") throw new Error("expected pane");
    expect(pane.context?.projectId).toBe(projectId);
    expect(result.workspace.contextByMode.code.projectId).toBe(otherProject);
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("atomically switches an existing window to another active Project", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const otherProject = decodeProjectId("00000000-0000-4000-8000-000000000210");
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        ...base.contextByMode,
        code: {
          host: base.contextByMode.code.host,
          mode: "code",
          projectId: otherProject,
          boundRoot: "/home/other",
        },
      },
    };
    const fixture = persistenceStub({
      workspace: { workspace: anchored, aggregateVersion: 1 as never },
      project: projectFixture("code"),
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 1,
      operation: {
        kind: "switch-project-surface",
        mode: "code",
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000211" as never,
          projectId,
          mode: "code",
          title: "Project",
        },
      },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      workspace: { contextByMode: { code: { projectId, boundRoot: "/repo" } } },
    });
    expect(fixture.append).toHaveBeenCalledOnce();
  });

  it("resolves a bound folder thread to its active Project context", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "work" as const };
    const work = base.layouts.work;
    if (work.kind !== "pane") throw new Error("expected pane");
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000212");
    const thread = decodeThreadWithFolderGrant({
      id: threadId,
      projectId,
      title: "Bound Work thread",
      lifecycle: "active",
      providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
      modelId: "model-one",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const fixture = persistenceStub({ project: projectFixture("work") });
    const service = new ShellService({
      persistence: fixture.persistence,
      readThreadWithFolderGrant: (candidate) => (candidate === threadId ? thread : undefined),
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 0,
      operation: {
        kind: "open-surface",
        mode: "work",
        paneId: work.paneId,
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000213" as never,
          threadId,
          mode: "work",
          title: thread.title,
        },
      },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      workspace: { contextByMode: { work: { projectId, boundRoot: "/home/folder" } } },
    });
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("binds the window to the Project a draft thread names", () => {
    // Choosing a folder in the composer is how a checkout thread starts. Leaving
    // that window unbound refused every Code command about the folder, and the
    // composer reported the refusal as a missing Git checkout.
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const fixture = persistenceStub({ project: projectFixture("code") });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 0,
      operation: {
        kind: "open-surface",
        mode: "code",
        paneId: code.paneId,
        surface: {
          kind: "draft-thread",
          id: "00000000-0000-4000-8000-000000000231" as never,
          projectId,
          mode: "code",
          title: "New Code thread",
        },
      },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      workspace: { contextByMode: { code: { projectId, boundRoot: "/repo" } } },
    });
  });

  it("leaves a new task's draft as the only pane when the open asks for the whole window", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const fixture = persistenceStub({ project: projectFixture("code") });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const split = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 0,
      operation: {
        kind: "split-pane",
        mode: "code",
        targetPaneId: code.paneId,
        surface: {
          kind: "settings",
          id: "00000000-0000-4000-8000-000000000232" as never,
          title: "Settings",
        },
        splitNodeId: "00000000-0000-4000-8000-000000000233",
        newPaneNodeId: "00000000-0000-4000-8000-000000000234",
        newPaneId: "00000000-0000-4000-8000-000000000235",
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      },
    });
    if (split.kind !== "workspace-replaced") throw new Error("expected the split to apply");

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: split.version,
      operation: {
        kind: "open-surface",
        mode: "code",
        paneId: code.paneId,
        surface: {
          kind: "draft-thread",
          id: "00000000-0000-4000-8000-000000000236" as never,
          projectId,
          mode: "code",
          title: "New Code thread",
        },
        alone: true,
      },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      workspace: {
        contextByMode: { code: { projectId, boundRoot: "/repo" } },
        layouts: {
          code: { kind: "pane", paneId: code.paneId, surface: { kind: "draft-thread" } },
        },
      },
    });
  });

  it("opens no tab for a checkout thread whose Project the catalog no longer holds", () => {
    // Threads of a Project that was bound to a folder on an SSH target keep
    // their journal, but the Project itself is gone, so nothing resolves them.
    const remoteThreadId = "00000000-0000-4000-8000-000000000241";
    const fixture = persistenceStub({ checkoutThread: { id: remoteThreadId, projectId } as never });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const code = defaultWindowWorkspace(ids.window).layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");

    expect(() =>
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 0,
        operation: {
          kind: "open-surface",
          mode: "code",
          paneId: code.paneId,
          surface: {
            kind: "thread",
            id: "00000000-0000-4000-8000-000000000243" as never,
            threadId: remoteThreadId as never,
            mode: "code" as const,
            title: "Thread",
          },
        },
      }),
    ).toThrowError(expect.objectContaining({ failure: expect.objectContaining({}) }));
  });

  it("binds the window to a server Project with no folder of this host, and opens only its thread's view", () => {
    const serverThreadId = "00000000-0000-4000-8000-000000000251";
    const fixture = persistenceStub({
      checkoutThread: { id: serverThreadId, projectId } as never,
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      serverCheckoutProjects: {
        has: (candidate) => String(candidate) === String(projectId),
        holdsThread: (thread) => String(thread.id) === serverThreadId,
      },
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const code = defaultWindowWorkspace(ids.window).layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");

    const drafted = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 0,
      operation: {
        kind: "open-surface",
        mode: "code",
        paneId: code.paneId,
        surface: {
          kind: "draft-thread",
          id: "00000000-0000-4000-8000-000000000252" as never,
          projectId,
          mode: "code",
          title: "New Code thread",
        },
      },
    });
    expect(drafted).toMatchObject({
      kind: "workspace-replaced",
      workspace: { contextByMode: { code: { projectId, boundRoot: null } } },
    });

    const opened = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 1,
      operation: {
        kind: "open-surface",
        mode: "code",
        paneId: code.paneId,
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000253" as never,
          threadId: serverThreadId as never,
          mode: "code" as const,
          title: "Thread",
        },
      },
    });
    expect(opened).toMatchObject({
      kind: "workspace-replaced",
      workspace: { contextByMode: { code: { projectId, boundRoot: null } } },
    });

    // Its terminal is a login on the server, so its tab opens too.
    const terminal = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 2,
      operation: {
        kind: "open-surface",
        mode: "code",
        paneId: code.paneId,
        surface: {
          kind: "code-terminal",
          id: "00000000-0000-4000-8000-000000000254" as never,
          threadId: serverThreadId as never,
          mode: "code" as const,
          title: "Terminal",
        },
      },
    });
    expect(terminal.kind).toBe("workspace-replaced");
  });

  it("binds the window to a server folder Project with no folder of this host, and opens its thread", () => {
    const serverThreadId = "00000000-0000-4000-8000-000000000261";
    const fixture = persistenceStub({});
    const service = new ShellService({
      persistence: fixture.persistence,
      readThreadWithFolderGrant: (threadId) =>
        String(threadId) === serverThreadId
          ? ({ id: serverThreadId, projectId, lifecycle: "active" } as never)
          : undefined,
      serverCheckoutProjects: {
        has: () => false,
        holdsThread: () => false,
        hasWork: (candidate) => String(candidate) === String(projectId),
        holdsFolderThread: (thread) => String(thread.id) === serverThreadId,
      },
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const work = defaultWindowWorkspace(ids.window).layouts.work;
    if (work.kind !== "pane") throw new Error("expected pane");

    const drafted = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 0,
      operation: {
        kind: "open-surface",
        mode: "work",
        paneId: work.paneId,
        surface: {
          kind: "draft-thread",
          id: "00000000-0000-4000-8000-000000000262" as never,
          projectId,
          mode: "work",
          title: "New Work thread",
        },
      },
    });
    expect(drafted).toMatchObject({
      kind: "workspace-replaced",
      workspace: { contextByMode: { work: { projectId, boundRoot: null } } },
    });

    const opened = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 1,
      operation: {
        kind: "open-surface",
        mode: "work",
        paneId: work.paneId,
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000263" as never,
          threadId: serverThreadId as never,
          mode: "work" as const,
          title: "Thread",
        },
      },
    });
    expect(opened).toMatchObject({
      kind: "workspace-replaced",
      workspace: { contextByMode: { work: { projectId, boundRoot: null } } },
    });
  });

  it("opens a folderless draft without a Project from a Project-bound window", () => {
    const base = defaultWindowWorkspace(ids.window);
    const workspace: WindowWorkspace = {
      ...base,
      activeMode: "chat",
      contextByMode: {
        ...base.contextByMode,
        chat: { ...base.contextByMode.chat, projectId },
      },
    };
    const fixture = persistenceStub({
      workspace: { workspace, aggregateVersion: decodeAggregateVersion(1) },
      project: projectFixture("chat"),
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    expect(service.bootstrap(ids.window).workspace.contextByMode.chat.projectId).toBe(projectId);

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 1,
      operation: {
        kind: "switch-project-surface",
        mode: "chat",
        alone: true,
        surface: {
          kind: "draft-thread",
          id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000264"),
          mode: "chat",
          title: "New Chat thread",
        },
      },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      workspace: {
        contextByMode: { chat: { projectId: null, boundRoot: null } },
        layouts: { chat: { kind: "pane", surface: { kind: "draft-thread", mode: "chat" } } },
      },
    });
    expect(fixture.append).toHaveBeenCalledOnce();
  });

  it("leaves the window unbound for a draft thread that names no Project", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const fixture = persistenceStub({ project: projectFixture("code") });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 0,
      operation: {
        kind: "open-surface",
        mode: "code",
        paneId: code.paneId,
        surface: {
          kind: "draft-thread",
          id: "00000000-0000-4000-8000-000000000232" as never,
          mode: "code",
          title: "New Code thread",
        },
      },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      workspace: { contextByMode: { code: { projectId: null, boundRoot: null } } },
    });
  });

  it("opens a standalone pull request tab for an active checkout Project and fails closed for an archived one", () => {
    const activeProject = projectFixture("code");
    const archivedProject = {
      ...projectFixture("code"),
      id: "00000000-0000-4000-8000-000000000299" as never,
      lifecycle: "archived" as const,
    };
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const fixture = persistenceStub({ project: activeProject });
    const service = new ShellService({
      persistence: {
        ...fixture.persistence,
        readProject: (id) =>
          String(id) === String(activeProject.id)
            ? activeProject
            : String(id) === String(archivedProject.id)
              ? archivedProject
              : undefined,
      },
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);

    const opened = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 0,
      operation: {
        kind: "open-surface",
        mode: "code",
        paneId: code.paneId,
        surface: {
          kind: "code-pr",
          id: "00000000-0000-4000-8000-000000000233" as never,
          mode: "code",
          title: "#3101",
          pullRequest: {
            projectId: activeProject.id,
            repositoryOwner: "Ogard-Labs",
            repositoryName: "octant",
            number: 3101,
          },
        },
      },
    });
    expect(opened).toMatchObject({
      kind: "workspace-replaced",
      workspace: {
        contextByMode: {
          code: {
            projectId: activeProject.id,
            boundRoot:
              activeProject.type === "code" ? activeProject.binding.canonicalRoot : undefined,
          },
        },
      },
    });

    expect(() =>
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 1,
        operation: {
          kind: "open-surface",
          mode: "code",
          paneId: code.paneId,
          surface: {
            kind: "code-pr",
            id: "00000000-0000-4000-8000-000000000234" as never,
            mode: "code",
            title: "#3102",
            pullRequest: {
              projectId: archivedProject.id,
              repositoryOwner: "Ogard-Labs",
              repositoryName: "octant",
              number: 3102,
            },
          },
        },
      }),
    ).toThrow(/could not be resolved to an active Project/i);
  });

  it("keeps archived restored Project surfaces but presents missing or mismatched ones as welcome", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const restored = {
      ...base,
      layouts: {
        ...base.layouts,
        code: {
          ...code,
          surface: {
            kind: "project",
            id: code.surface.id,
            projectId,
            mode: "code",
            title: "Saved",
          },
        },
      },
    } as never;
    const archivedPersistence = persistenceStub({
      workspace: { workspace: restored, aggregateVersion: 2 as never },
      project: { ...projectFixture("code"), lifecycle: "archived" } as never,
    });
    expect(
      new ShellService({
        persistence: archivedPersistence.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      }).bootstrap(ids.window).workspace.layouts.code,
    ).toMatchObject({ surface: { kind: "project" } });
    for (const project of [undefined, projectFixture("chat")]) {
      const persistence = persistenceStub({
        workspace: { workspace: restored, aggregateVersion: 2 as never },
        project,
      });
      // Restore is layout-only: the pane keeps its place and identity but the
      // unresolvable Project renders the mode's welcome surface, never a dead
      // placeholder.
      expect(
        new ShellService({
          persistence: persistence.persistence,
          uuid: uuidSequence(),
          clock: () => now,
        }).bootstrap(ids.window).workspace.layouts.code,
      ).toMatchObject({ surface: { kind: "welcome", id: code.surface.id } });
      expect(persistence.append).not.toHaveBeenCalled();
    }
  });

  it("keeps restored preview surfaces bound to the active Project and quarantines stale ones", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "work" as const };
    const work = base.layouts.work;
    if (work.kind !== "pane") throw new Error("expected pane");
    const boundPreviewSurface = {
      kind: "preview" as const,
      id: work.surface.id,
      mode: "work" as const,
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file" as const,
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    };
    const restored = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: {
          host: base.contextByMode.work.host,
          mode: "work" as const,
          projectId,
          boundRoot: "/home/folder",
        },
        code: base.contextByMode.code,
      },
      layouts: {
        ...base.layouts,
        work: { ...work, surface: boundPreviewSurface },
      },
    } as never;
    // Active matching Project: the preview surface stays durable so the
    // renderer can reopen it through the existing preview contracts.
    const activeFixture = persistenceStub({
      workspace: { workspace: restored, aggregateVersion: 2 as never },
      project: projectFixture("work") as never,
    });
    const activeBootstrap = new ShellService({
      persistence: activeFixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window);
    const activeSurface =
      activeBootstrap.workspace.layouts.work.kind === "pane"
        ? activeBootstrap.workspace.layouts.work.surface
        : undefined;
    expect(activeSurface?.kind).toBe("preview");
    expect(activeFixture.append).not.toHaveBeenCalled();
    // Archived/missing Project: the pane renders the mode's welcome surface so
    // the host never guesses a replacement file.
    for (const project of [
      undefined,
      { ...projectFixture("work"), lifecycle: "archived" as const },
    ] as ReadonlyArray<ReturnType<PersistenceService["readProject"]>>) {
      const staleFixture = persistenceStub({
        workspace: { workspace: restored, aggregateVersion: 2 as never },
        project,
      });
      const staleBootstrap = new ShellService({
        persistence: staleFixture.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      }).bootstrap(ids.window);
      const staleSurface =
        staleBootstrap.workspace.layouts.work.kind === "pane"
          ? staleBootstrap.workspace.layouts.work.surface
          : undefined;
      expect(staleSurface?.kind).toBe("welcome");
      expect(staleFixture.append).not.toHaveBeenCalled();
    }
  });

  it("keeps restored canvas surfaces bound and quarantines missing projection rows", () => {
    const projection = new CanvasProjection();
    const canvasId = "11111111-1111-4111-8111-111111111111" as never;
    projection.applyCreated({
      canvasId,
      version: {
        schemaVersion: 1,
        canvasId,
        versionId: "22222222-2222-4222-8222-222222222222" as never,
        sequence: 1,
        definition: {
          schemaVersion: 1,
          title: "Quarterly summary",
          provenance: {
            mode: "chat",
            hostId: "local" as never,
            projectId,
            threadId: "99999999-9999-4999-8999-999999999999" as never,
            actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
            providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
            modelId: "octant-test-model" as never,
            createdAt: now as never,
          },
          sourceManifest: [],
          blocks: [
            {
              blockId: "block-1" as never,
              schemaVersion: 1,
              kind: "heading",
              level: 1,
              text: "A bounded artifact",
            },
          ],
        },
        createdBy: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        createdAt: now as never,
      },
    });
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "chat" as const };
    const chat = base.layouts.chat;
    if (chat.kind !== "pane") throw new Error("expected pane");
    const canvasSurface = {
      kind: "canvas" as const,
      id: chat.surface.id,
      mode: "chat" as const,
      title: "Quarterly summary",
      canvasId,
      projectId,
    };
    const restored = {
      ...base,
      contextByMode: {
        chat: {
          host: base.contextByMode.chat.host,
          mode: "chat" as const,
          projectId,
          boundRoot: null,
        },
        work: base.contextByMode.work,
        code: base.contextByMode.code,
      },
      layouts: {
        ...base.layouts,
        chat: { ...chat, surface: canvasSurface },
      },
    } as never;
    const activeFixture = persistenceStub({
      workspace: { workspace: restored, aggregateVersion: 2 as never },
      project: projectFixture("chat") as never,
      canvasProjection: projection,
    });
    const activeBootstrap = new ShellService({
      persistence: activeFixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window);
    const activeSurface =
      activeBootstrap.workspace.layouts.chat.kind === "pane"
        ? activeBootstrap.workspace.layouts.chat.surface
        : undefined;
    expect(activeSurface?.kind).toBe("canvas");
    projection.clear();
    const missingFixture = persistenceStub({
      workspace: { workspace: restored, aggregateVersion: 2 as never },
      project: projectFixture("chat") as never,
      canvasProjection: projection,
    });
    const missingBootstrap = new ShellService({
      persistence: missingFixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window);
    const missingSurface =
      missingBootstrap.workspace.layouts.chat.kind === "pane"
        ? missingBootstrap.workspace.layouts.chat.surface
        : undefined;
    expect(missingSurface?.kind).toBe("welcome");
  });

  it("restores a Canvas tab that names no Project while its text thread still holds the Canvas, and quarantines it otherwise", () => {
    const canvasId = "11111111-1111-4111-8111-111111111112" as never;
    const ownerThread = (lifecycle: ThreadWithoutFolder["lifecycle"]) =>
      ({
        id: decodeThreadId("99999999-9999-4999-8999-999999999999"),
        title: "Memo thread",
        lifecycle,
        providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        modelId: "octant-test-model",
        researchEnabled: false,
        researchRouting: "automatic",
        personalityInstructions: "Be calm.",
        version: 1,
        createdAt: now,
        updatedAt: now,
      }) as ThreadWithoutFolder;
    const projectionWith = (canvasProjectId: typeof projectId | null) => {
      const projection = new CanvasProjection();
      projection.applyCreated({
        canvasId,
        version: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          canvasId,
          versionId: "22222222-2222-4222-8222-222222222223" as never,
          sequence: 1,
          definition: {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            title: "Memo",
            provenance: {
              mode: "chat",
              hostId: "local" as never,
              projectId: canvasProjectId,
              threadId: "99999999-9999-4999-8999-999999999999" as never,
              actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
              providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
              modelId: "octant-test-model" as never,
              createdAt: now as never,
            },
            sourceManifest: [],
            blocks: [
              {
                blockId: "block-1" as never,
                schemaVersion: CANVAS_SCHEMA_VERSION,
                kind: "heading",
                level: 1,
                text: "Memo",
              },
            ],
          },
          createdBy: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
          createdAt: now as never,
        },
      });
      return projection;
    };
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "chat" as const };
    const chat = base.layouts.chat;
    if (chat.kind !== "pane") throw new Error("expected pane");
    const restored = {
      ...base,
      layouts: {
        ...base.layouts,
        chat: {
          ...chat,
          surface: {
            kind: "canvas" as const,
            id: chat.surface.id,
            mode: "chat" as const,
            title: "Memo",
            canvasId,
            projectId: null,
          },
        },
      },
    } as never;
    const surfaceWith = (
      canvasProjection: CanvasProjection,
      folderlessThread: ThreadWithoutFolder | undefined,
    ) => {
      const fixture = persistenceStub({
        workspace: { workspace: restored, aggregateVersion: 2 as never },
        canvasProjection,
        ...(folderlessThread === undefined ? {} : { folderlessThread }),
      });
      const bootstrap = new ShellService({
        persistence: fixture.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      }).bootstrap(ids.window);
      return bootstrap.workspace.layouts.chat.kind === "pane"
        ? bootstrap.workspace.layouts.chat.surface
        : undefined;
    };
    // No Project in the window's Chat context is needed: the Canvas belongs to
    // its thread, so the tab restores on the Canvas and its thread alone.
    expect(surfaceWith(projectionWith(null), ownerThread("active"))?.kind).toBe("canvas");
    expect(surfaceWith(projectionWith(null), ownerThread("archived"))?.kind).toBe("canvas");
    // A deleted thread (not yet purged) takes its Canvas out of reach, as the
    // Canvas routes refuse it; the tab is not restored to a refusal.
    expect(surfaceWith(projectionWith(null), ownerThread("deleted"))?.kind).toBe("welcome");
    expect(surfaceWith(projectionWith(null), ownerThread("deleting"))?.kind).toBe("welcome");
    expect(surfaceWith(projectionWith(null), undefined)?.kind).toBe("welcome");
    // A tab naming no Project never stands in for a Project's Canvas.
    expect(surfaceWith(projectionWith(projectId), ownerThread("active"))?.kind).toBe("welcome");
    expect(surfaceWith(new CanvasProjection(), ownerThread("active"))?.kind).toBe("welcome");
  });

  it("refuses to open a Canvas tab naming no Project once the owning text thread is deleted", () => {
    const canvasId = "11111111-1111-4111-8111-111111111113" as never;
    const projection = new CanvasProjection();
    projection.applyCreated({
      canvasId,
      version: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        canvasId,
        versionId: "22222222-2222-4222-8222-222222222224" as never,
        sequence: 1,
        definition: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          title: "Memo",
          provenance: {
            mode: "chat",
            hostId: "local" as never,
            projectId: null,
            threadId: "99999999-9999-4999-8999-999999999999" as never,
            actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
            providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
            modelId: "octant-test-model" as never,
            createdAt: now as never,
          },
          sourceManifest: [],
          blocks: [
            {
              blockId: "block-1" as never,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "heading",
              level: 1,
              text: "Memo",
            },
          ],
        },
        createdBy: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        createdAt: now as never,
      },
    });
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "chat" as const };
    const chat = base.layouts.chat;
    if (chat.kind !== "pane") throw new Error("expected pane");
    const open = (lifecycle: ThreadWithoutFolder["lifecycle"]) => {
      const fixture = persistenceStub({
        workspace: { workspace: base, aggregateVersion: base.version },
        canvasProjection: projection,
        folderlessThread: {
          id: decodeThreadId("99999999-9999-4999-8999-999999999999"),
          title: "Memo thread",
          lifecycle,
          providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          modelId: "octant-test-model",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be calm.",
          version: 1,
          createdAt: now,
          updatedAt: now,
        } as ThreadWithoutFolder,
      });
      const service = new ShellService({
        persistence: fixture.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      });
      service.bootstrap(ids.window);
      return {
        fixture,
        run: () =>
          service.execute({
            kind: "apply-workspace-operation",
            windowId: ids.window,
            expectedVersion: base.version,
            operation: {
              kind: "open-surface",
              mode: "chat",
              paneId: chat.paneId,
              surface: {
                kind: "canvas",
                id: "00000000-0000-4000-8000-000000000230" as never,
                mode: "chat",
                title: "Memo",
                canvasId,
                projectId: null,
              },
            },
          }),
      };
    };
    const live = open("active");
    expect(live.run()).toMatchObject({
      kind: "workspace-replaced",
      workspace: { layouts: { chat: { surface: { kind: "canvas", canvasId } } } },
    });
    expect(live.fixture.append).toHaveBeenCalledOnce();
    const deleted = open("deleted");
    expect(() => deleted.run()).toThrow("This artifact must belong to its thread.");
    expect(deleted.fixture.append).not.toHaveBeenCalled();
  });

  it("requires an active matching Project before appending a preview surface", () => {
    const workspace = defaultWindowWorkspace(ids.window);
    const workLayout = workspace.layouts.work;
    if (workLayout.kind !== "pane") throw new Error("expected pane");
    const previewSurface = {
      kind: "preview" as const,
      id: "00000000-0000-4000-8000-000000000206" as never,
      mode: "work" as const,
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file" as const,
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    };
    for (const project of [
      undefined,
      projectFixture("chat"),
      { ...projectFixture("work"), lifecycle: "archived" as const },
    ] as ReadonlyArray<ReturnType<PersistenceService["readProject"]>>) {
      const fixture = persistenceStub({ project });
      const service = new ShellService({
        persistence: fixture.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      });
      service.bootstrap(ids.window);
      expect(() =>
        service.execute({
          kind: "apply-workspace-operation",
          windowId: ids.window,
          expectedVersion: 1,
          operation: {
            kind: "open-surface" as const,
            mode: "work" as const,
            paneId: workLayout.paneId,
            surface: previewSurface,
          },
        }),
      ).toThrowError(
        expect.objectContaining({ failure: { category: "invalid", message: expect.any(String) } }),
      );
      expect(fixture.append).not.toHaveBeenCalled();
    }
  });

  it("clears stale context bindings when a bound Project is archived or missing", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const staleWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: {
          host: base.contextByMode.code.host,
          mode: "code" as const,
          projectId,
          boundRoot: "/repo",
        },
      },
    } as never;
    for (const project of [
      undefined,
      { ...projectFixture("code"), lifecycle: "archived" as const },
    ]) {
      const fixture = persistenceStub({
        workspace: { workspace: staleWorkspace, aggregateVersion: 2 as never },
        project: project as never,
      });
      const bootstrap = new ShellService({
        persistence: fixture.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      }).bootstrap(ids.window);
      expect(bootstrap.workspace.contextByMode.code.projectId).toBeNull();
      expect(bootstrap.workspace.contextByMode.code.boundRoot).toBeNull();
      // Surface catalog must fail closed for root-backed surfaces.
      expect(bootstrap.availableSurfaces.code.find((d) => d.kind === "browser")?.available).toBe(
        false,
      );
    }
  });

  it("reconciles stale contexts before resolving execute operations", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const staleWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: {
          host: base.contextByMode.code.host,
          mode: "code" as const,
          projectId,
          boundRoot: "/repo",
        },
      },
    } as never;
    // Project is archived after the workspace was persisted. Without
    // reconcileContextWithProjects in execute, the stale boundRoot would let
    // a Browser open be journaled under stale authority.
    const fixture = persistenceStub({
      workspace: { workspace: staleWorkspace, aggregateVersion: 2 as never },
      project: { ...projectFixture("code"), lifecycle: "archived" as const } as never,
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const browserSurface = {
      kind: "browser" as const,
      id: "00000000-0000-4000-8000-000000000220" as never,
      mode: "code" as const,
      title: "Browser",
    };
    expect(() =>
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 3,
        operation: {
          kind: "open-surface" as const,
          mode: "code" as const,
          paneId: code.paneId,
          surface: browserSurface,
        },
      }),
    ).toThrowError(
      expect.objectContaining({
        failure: expect.objectContaining({
          category: "cross-context",
          message: expect.any(String),
          offerNewWindow: true,
        }),
      }),
    );
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("infers context from active Project surfaces when upcasting a pre-contextByMode workspace", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const preContextWorkspace = {
      ...base,
      contextByMode: {
        chat: {
          host: base.contextByMode.chat.host,
          mode: "chat" as const,
          projectId: null,
          boundRoot: null,
        },
        work: {
          host: base.contextByMode.work.host,
          mode: "work" as const,
          projectId: null,
          boundRoot: null,
        },
        code: {
          host: base.contextByMode.code.host,
          mode: "code" as const,
          projectId: null,
          boundRoot: null,
        },
      },
      layouts: {
        ...base.layouts,
        code: {
          ...code,
          surface: {
            kind: "project" as const,
            id: code.surface.id,
            projectId,
            mode: "code" as const,
            title: "Project",
          },
        },
      },
    } as never;
    const fixture = persistenceStub({
      workspace: { workspace: preContextWorkspace, aggregateVersion: 2 as never },
      project: projectFixture("code"),
    });
    const bootstrap = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window);
    expect(bootstrap.workspace.contextByMode.code.projectId).toBe(projectId);
    expect(bootstrap.workspace.contextByMode.code.boundRoot).toBe("/repo");
    expect(bootstrap.availableSurfaces.code.find((d) => d.kind === "browser")?.available).toBe(
      true,
    );
  });

  it("converts root-backed surfaces to welcome when clearing stale context at bootstrap", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const withBrowserSurface = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: {
          host: base.contextByMode.code.host,
          mode: "code" as const,
          projectId,
          boundRoot: "/repo",
        },
      },
      layouts: {
        ...base.layouts,
        code: {
          ...code,
          surface: {
            kind: "browser" as const,
            id: code.surface.id,
            mode: "code" as const,
            title: "Browser",
          },
        },
      },
    } as never;
    const fixture = persistenceStub({
      workspace: { workspace: withBrowserSurface, aggregateVersion: 2 as never },
      project: undefined,
    });
    const bootstrap = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window);
    const restoredSurface =
      bootstrap.workspace.layouts.code.kind === "pane"
        ? bootstrap.workspace.layouts.code.surface
        : undefined;
    expect(restoredSurface?.kind).toBe("welcome");
    expect(bootstrap.workspace.contextByMode.code.projectId).toBeNull();
  });

  it("rebinds the context when an active checkout Project is relinked to a new root", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const relinkedProject: Project = {
      ...projectFixture("code"),
      binding: { canonicalRoot: "/home/new-root" },
      bindingHistory: [
        {
          revisionId: "00000000-0000-4000-8000-000000000207" as never,
          revision: 1,
          previousBinding: { canonicalRoot: "/repo" },
          currentBinding: { canonicalRoot: "/home/new-root" },
          actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
          changedAt: now as never,
        },
      ],
    } as never;
    const anchored = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: {
          host: base.contextByMode.code.host,
          mode: "code" as const,
          projectId,
          boundRoot: "/repo",
        },
      },
    } as never;
    const fixture = persistenceStub({
      workspace: { workspace: anchored, aggregateVersion: 2 as never },
      project: relinkedProject,
    });
    const bootstrap = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window);
    expect(bootstrap.workspace.contextByMode.code.projectId).toBe(projectId);
    expect(bootstrap.workspace.contextByMode.code.boundRoot).toBe("/home/new-root");
  });

  it("quarantines extra Project surfaces when inferring context from a pre-contextByMode workspace", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const otherProject = decodeProjectId("00000000-0000-4000-8000-000000000230");
    const preContextWorkspace = {
      ...base,
      contextByMode: {
        chat: {
          host: base.contextByMode.chat.host,
          mode: "chat" as const,
          projectId: null,
          boundRoot: null,
        },
        work: {
          host: base.contextByMode.work.host,
          mode: "work" as const,
          projectId: null,
          boundRoot: null,
        },
        code: {
          host: base.contextByMode.code.host,
          mode: "code" as const,
          projectId: null,
          boundRoot: null,
        },
      },
      layouts: {
        ...base.layouts,
        code: {
          kind: "split" as const,
          nodeId: "00000000-0000-4000-8000-000000000232",
          orientation: "horizontal" as const,
          ratio: 0.5,
          first: {
            ...code,
            surface: {
              kind: "project" as const,
              id: code.surface.id,
              projectId,
              mode: "code" as const,
              title: "Project A",
            },
          },
          second: {
            kind: "pane" as const,
            nodeId: "00000000-0000-4000-8000-000000000233",
            paneId: "00000000-0000-4000-8000-000000000234",
            surface: {
              kind: "project" as const,
              id: "00000000-0000-4000-8000-000000000231" as never,
              projectId: otherProject,
              mode: "code" as const,
              title: "Project B",
            },
          },
        },
      },
    } as never;
    const fixture = persistenceStub({
      workspace: { workspace: preContextWorkspace, aggregateVersion: 2 as never },
      projectFor: (id) =>
        id === otherProject
          ? ({ ...projectFixture("code"), id: otherProject } as never)
          : (projectFixture("code") as never),
    });
    const bootstrap = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window);
    const layout = bootstrap.workspace.layouts.code;
    if (layout.kind !== "split" || layout.first.kind !== "pane" || layout.second.kind !== "pane") {
      throw new Error("expected a split of two panes");
    }
    expect(layout.first.surface).toMatchObject({ kind: "project", projectId });
    // The second Project surface loses authority: it renders welcome in place
    // so activating its pane cannot bypass the open-surface context guard.
    expect(layout.second.surface).toMatchObject({
      kind: "welcome",
      id: "00000000-0000-4000-8000-000000000231",
    });
  });

  it("never journals a bootstrap-only welcome presentation over its raw Project surface", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const rawProjectSurface = {
      kind: "project" as const,
      id: code.surface.id,
      projectId,
      mode: "code" as const,
      title: "Recoverable Project",
    };
    const rawWorkspace = {
      ...base,
      layouts: {
        ...base.layouts,
        code: { ...code, surface: rawProjectSurface },
      },
    };
    const fixture = persistenceStub({
      workspace: { workspace: rawWorkspace, aggregateVersion: 2 as never },
      project: undefined,
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });

    expect(service.bootstrap(ids.window).workspace.layouts.code).toMatchObject({
      surface: { kind: "welcome" },
    });
    expect(rawWorkspace.layouts.code.surface).toEqual(rawProjectSurface);

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 2,
      operation: { kind: "focus-pane", mode: "code", paneId: code.paneId },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      workspace: { layouts: { code: { surface: { kind: "welcome" } } } },
      version: 3,
    });

    expect(fixture.append.mock.calls[0]?.[0]).toMatchObject({
      events: [
        {
          payload: {
            workspace: {
              layouts: { code: { surface: rawProjectSurface } },
              focusedPaneId: code.paneId,
            },
          },
        },
      ],
    });
    if (result.kind !== "workspace-replaced") throw new Error("expected workspace result");
    const appendRequest = fixture.append.mock.calls[0]?.[0];
    if (appendRequest === undefined) throw new Error("expected workspace append");
    const appendedWorkspace = (
      appendRequest as unknown as {
        events: [{ payload: { workspace: typeof rawWorkspace } }];
      }
    ).events[0].payload.workspace;
    expect(result.workspace).not.toBe(appendedWorkspace);
    expect(result.workspace.layouts.code).not.toBe(appendedWorkspace.layouts.code);
    expect(result.workspace.layouts.code).toMatchObject({ surface: { kind: "welcome" } });
    expect(appendedWorkspace.layouts.code).toMatchObject({ surface: rawProjectSurface });
    expect(service.bootstrap(ids.window).workspace.layouts.code).toMatchObject({
      surface: { kind: "welcome" },
    });
  });

  it("closes a stale raw Project pane and returns the updated presentation", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const stalePaneId = "00000000-0000-4000-8000-000000000209" as never;
    const stalePane = {
      kind: "pane" as const,
      nodeId: "00000000-0000-4000-8000-000000000210" as never,
      paneId: stalePaneId,
      surface: {
        kind: "project" as const,
        id: "00000000-0000-4000-8000-000000000208" as never,
        projectId,
        mode: "code" as const,
        title: "Stale",
      },
    };
    const rawWorkspace = {
      ...base,
      layouts: {
        ...base.layouts,
        code: {
          kind: "split" as const,
          nodeId: "00000000-0000-4000-8000-000000000211" as never,
          orientation: "horizontal" as const,
          ratio: 0.5 as never,
          first: code,
          second: stalePane,
        },
      },
      activePaneIds: { ...base.activePaneIds, code: stalePaneId },
    };
    const fixture = persistenceStub({
      workspace: { workspace: rawWorkspace, aggregateVersion: 2 as never },
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);

    expect(
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 2,
        operation: { kind: "close-pane", mode: "code", paneId: stalePaneId },
      }),
    ).toMatchObject({
      kind: "workspace-replaced",
      workspace: { layouts: { code: { kind: "pane", surface: { kind: "welcome" } } } },
    });
    expect(fixture.append.mock.calls[0]?.[0]).toMatchObject({
      events: [
        {
          payload: {
            workspace: { layouts: { code: { kind: "pane", surface: { kind: "welcome" } } } },
          },
        },
      ],
    });
  });

  it("reports recovery safely if post-commit presentation reconciliation fails", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const rawProjectSurface = {
      kind: "project" as const,
      id: code.surface.id,
      projectId,
      mode: "code" as const,
      title: "Recoverable Project",
    };
    const rawWorkspace = {
      ...base,
      layouts: {
        ...base.layouts,
        code: { ...code, surface: rawProjectSurface },
      },
    };
    let reads = 0;
    const fixture = persistenceStub({
      workspace: { workspace: rawWorkspace, aggregateVersion: 2 as never },
      projectFor: () => {
        reads += 1;
        if (reads === 1) return undefined;
        throw new Error("private storage detail");
      },
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);

    expect(() =>
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 2,
        operation: { kind: "focus-pane", mode: "code", paneId: code.paneId },
      }),
    ).toThrowError(
      expect.objectContaining({
        failure: { category: "unavailable", message: "Octant shell state is unavailable." },
      }),
    );
    expect(fixture.append.mock.calls[0]?.[0]).toMatchObject({
      events: [{ payload: { workspace: { layouts: { code: { surface: rawProjectSurface } } } } }],
    });
  });
  it("synthesizes bootstrap defaults without appending events", () => {
    const { persistence, append } = persistenceStub();
    const service = new ShellService({
      persistence,
      uuid: uuidSequence(),
      clock: () => now,
      home: "/Users/ada",
    });
    const workspace = defaultWindowWorkspace(ids.window);

    expect(service.bootstrap(ids.window)).toEqual({
      // The default folder is a host fact filled in on read, never stored.
      settings: { ...defaultShellSettings(), defaultFolder: "/Users/ada/Octant" },
      workspace: { ...workspace, activeMode: "code" },
      availableSurfaces: {
        chat: resolveSurfaceDescriptors(workspace.contextByMode.chat),
        work: resolveSurfaceDescriptors(workspace.contextByMode.work),
        code: resolveSurfaceDescriptors(workspace.contextByMode.code),
      },
      connectionStatus: "connected",
      settingsVersion: 0,
      workspaceVersion: 0,
      environmentPresentation: defaultEnvironmentPresentationState(),
      presentationVersion: 0,
    });
    expect(append).not.toHaveBeenCalled();
  });

  it("revalidates and commits a settings replacement with injected identities", () => {
    const { persistence, append } = persistenceStub({
      workspace: {
        workspace: { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const },
        aggregateVersion: 0 as never,
      },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const settings = decodeShellSettings({
      textThreadsEnabled: false,
      streamReplies: false,
      folderThreadsEnabled: true,
      sidebarWidth: 320,
      contextSidebarWidth: 360,
      lastContextSurface: "project-memory",
      sidebarMaterial: "opaque",
      modeSwitcherPresentation: "dropdown",
      threadSettleRules: {},
    });
    const command = decodeShellCommand({
      kind: "replace-settings",
      windowId: ids.window,
      expectedVersion: 0,
      settings,
    });
    service.bootstrap(ids.window);

    expect(service.execute(command)).toEqual({ kind: "settings-replaced", settings, version: 1 });
    expect(append).toHaveBeenCalledWith({
      aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
      expectedVersion: 0,
      events: [
        {
          eventId: ids.event,
          eventName: "shell.settings-replaced",
          eventVersion: 1,
          correlationId: ids.correlation,
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: now,
          payload: { settings },
        },
      ],
    });

    expect(() =>
      service.execute({ ...command, settings: { ...settings, sidebarWidth: 999 } } as ShellCommand),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("journals only changed thread preferences from Connect against the current host settings", () => {
    const current = decodeShellSettings({
      ...defaultShellSettings(),
      providerTelemetry: true,
      sidebarWidth: 310,
      userProfile: { displayName: "Local", accent: "teal", avatar: { kind: "initials" } },
    });
    const { persistence, append } = persistenceStub({
      settings: { settings: current, aggregateVersion: decodeAggregateVersion(12) },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.setThreadSettings([connectThreadSettingsPart(current, "settle")]);
    expect(append).not.toHaveBeenCalled();
    const changed = { completedThreadArchiveAfterDays: null };
    const fromConnect = {
      group: "archive" as const,
      ...changed,
      putAwayThreadsWhenDone: !current.putAwayThreadsWhenDone,
      backgroundCompaction: !current.backgroundCompaction,
      providerTelemetry: false,
      sidebarWidth: 200,
    };
    service.setThreadSettings([fromConnect]);
    expect(append).toHaveBeenCalledOnce();
    expect(append.mock.calls[0]?.[0]).toMatchObject({
      expectedVersion: 12,
      events: [{ payload: { settings: { ...current, ...changed } } }],
    });
  });

  /** The settings the one start-up event carries, with the version it expected. */
  function startChoice(stub: ReturnType<typeof persistenceStub>): {
    readonly expectedVersion: number;
    readonly settings: ReturnType<typeof decodeShellSettings>;
  } {
    expect(stub.append).toHaveBeenCalledTimes(1);
    const journaled = stub.append.mock.calls[0]?.[0] as unknown as {
      readonly expectedVersion: number;
      readonly events: ReadonlyArray<{
        readonly payload: { readonly settings: ReturnType<typeof decodeShellSettings> };
      }>;
    };
    const settings = journaled.events[0]?.payload.settings;
    if (settings === undefined) throw new Error("Expected a settings event.");
    return { expectedVersion: journaled.expectedVersion, settings };
  }

  it("records no settle-after-inactivity window for a store that already holds threads and never saved settings, and records the default for a new store", () => {
    const existing = persistenceStub();
    const service = new ShellService({
      persistence: existing.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    expect(
      service.settleStartChoices({ holdsThreads: () => true, holdsHarnessEndpoint: () => false }),
    ).toBe(true);
    const journaled = startChoice(existing);
    expect(journaled.expectedVersion).toBe(0);
    expect(journaled.settings.threadSettleRules).toEqual({});
    expect(journaled.settings.putAwayThreadsWhenDone).toBe(true);

    const fresh = persistenceStub();
    const freshService = new ShellService({
      persistence: fresh.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    // Recorded now, so threads the new store makes before any setting is saved
    // do not turn it into an existing store at the next start.
    expect(
      freshService.settleStartChoices({
        holdsThreads: () => false,
        holdsHarnessEndpoint: () => false,
      }),
    ).toBe(true);
    expect(startChoice(fresh).settings).toEqual({
      ...defaultShellSettings(),
      octantHarness: defaultOctantHarnessSettings(false),
    });
  });

  it("starts Octant Harness on where an endpoint is already set up and off elsewhere, once", () => {
    const stored = { ...defaultShellSettings(), sidebarWidth: 320 };
    for (const endpoint of [true, false]) {
      const saved = persistenceStub({
        settings: { settings: stored, aggregateVersion: 7 as never },
      });
      const service = new ShellService({
        persistence: saved.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      });
      const holdsThreads = vi.fn(() => true);
      expect(
        service.settleStartChoices({ holdsThreads, holdsHarnessEndpoint: () => endpoint }),
      ).toBe(true);
      // Saved settings already answer the settle rules, so nothing else moves.
      expect(holdsThreads).not.toHaveBeenCalled();
      expect(startChoice(saved)).toEqual({
        expectedVersion: 7,
        settings: { ...stored, octantHarness: defaultOctantHarnessSettings(endpoint) },
      });
    }

    const settled = persistenceStub({
      settings: {
        settings: { ...stored, octantHarness: defaultOctantHarnessSettings(false) },
        aggregateVersion: 8 as never,
      },
    });
    const service = new ShellService({
      persistence: settled.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    // An endpoint added since, for speech say, does not turn the harness on.
    expect(
      service.settleStartChoices({ holdsThreads: () => true, holdsHarnessEndpoint: () => true }),
    ).toBe(false);
    expect(settled.append).not.toHaveBeenCalled();
  });

  it("keeps the stored settle rules when a client that does not know them saves its settings", () => {
    const stored = decodeShellSettings({
      ...defaultShellSettings(),
      threadSettleRules: { whenPullRequestMerges: false, afterInactiveDays: 14 },
    });
    const { persistence, append } = persistenceStub({
      workspace: {
        workspace: { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const },
        aggregateVersion: 0 as never,
      },
      settings: { settings: stored, aggregateVersion: 3 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);
    const { threadSettleRules: _unknown, ...fromStaleClient } = stored;
    const command = decodeShellCommand({
      kind: "replace-settings",
      windowId: ids.window,
      expectedVersion: 3,
      settings: { ...fromStaleClient, sidebarWidth: 300 },
    });

    expect(service.execute(command)).toMatchObject({
      kind: "settings-replaced",
      settings: {
        sidebarWidth: 300,
        threadSettleRules: { whenPullRequestMerges: false, afterInactiveDays: 14 },
      },
    });
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("refuses a settings replacement that names an Open in application this host does not know", () => {
    const { persistence, append } = persistenceStub();
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const settings = decodeShellSettings({
      ...defaultShellSettings(),
      openInApplications: ["future-editor"],
    });
    service.bootstrap(ids.window);

    expect(() =>
      service.execute({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: 0,
        settings,
      } as ShellCommand),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    expect(append).not.toHaveBeenCalled();
  });

  it("keeps an Open in application a later release saved when a window changes another setting", () => {
    const stored = decodeShellSettings({
      ...defaultShellSettings(),
      openInApplications: ["future-editor", "vscode"],
    });
    const { persistence, append } = persistenceStub({
      settings: { settings: stored, aggregateVersion: 1 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);
    // The person ran a later release that knows this application, then went
    // back to this one. The window shows only what it knows and sends the
    // rest back unchanged with the one setting it changed.
    const settings = decodeShellSettings({ ...stored, transcriptTextSize: "large" });

    expect(
      service.execute({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: 1,
        settings,
      } as ShellCommand),
    ).toMatchObject({
      kind: "settings-replaced",
      settings: { openInApplications: ["future-editor", "vscode"], transcriptTextSize: "large" },
    });
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("replaces shell settings for a paired device that has no window here, the stalled-turn and tool-call pause limits included, journaled as that device", () => {
    const { persistence, append } = persistenceStub();
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const deviceId = "00000000-0000-4000-8000-0000000002de";
    const actor = { kind: "remote-device" as const, actorId: deviceId, deviceId } as never;
    const settings = decodeShellSettings({
      ...defaultShellSettings(),
      threadReplyDetail: [{ mode: "code", threadId: "thread-1", level: "high" }],
      stalledTurnLimitMinutes: 60,
      providerToolCallPauseLimitMinutes: 30,
    });

    expect(service.readSettings()).toMatchObject({ version: 0 });
    expect(service.replaceSettings({ settings, expectedVersion: 0 as never, actor })).toMatchObject(
      { kind: "settings-replaced", version: 1 },
    );
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
        events: [
          expect.objectContaining({
            eventName: "shell.settings-replaced",
            actor,
            payload: expect.objectContaining({
              settings: expect.objectContaining({
                stalledTurnLimitMinutes: 60,
                providerToolCallPauseLimitMinutes: 30,
              }),
            }),
          }),
        ],
      }),
    );
  });

  it("keeps the Home board when a paired device that predates it replaces the settings", () => {
    const board = [
      { id: "needs-you", size: "wide" },
      { id: "usage", size: "small" },
    ] as const;
    const stored = decodeShellSettings({
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], board },
    });
    const { persistence, append } = persistenceStub({
      settings: { settings: stored, aggregateVersion: 1 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const deviceId = "00000000-0000-4000-8000-0000000002df";
    const actor = { kind: "remote-device" as const, actorId: deviceId, deviceId } as never;
    // A paired browser built before the board read the host's answer
    // leniently, which dropped the board, and sends the rest back with the
    // one choice it changed.
    const fromOlderDevice = decodeShellSettings({
      ...defaultShellSettings(),
      threadReplyDetail: [{ mode: "code", threadId: "thread-1", level: "high" }],
    });

    expect(
      service.replaceSettings({ settings: fromOlderDevice, expectedVersion: 1 as never, actor }),
    ).toMatchObject({ kind: "settings-replaced", settings: { homeCards: { board } } });
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            payload: expect.objectContaining({
              settings: expect.objectContaining({
                homeCards: expect.objectContaining({ board }),
                threadReplyDetail: [{ mode: "code", threadId: "thread-1", level: "high" }],
              }),
            }),
          }),
        ],
      }),
    );
  });

  it("replays pre-existing settings without the messaging, Browser wait and Pick element limits to their defaults and persists updates from a local window", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-shell-strict-limits-"));
    try {
      const connection = openSqlite(join(directory, "store.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const system = { kind: "system" as const, actorId: OCTANT_LOCAL_ACTOR_ID };
      const {
        threadMessagesPerTurn: _asks,
        siblingThreadReadsPerTurn: _reads,
        siblingThreadWaitsPerTurn: _waits,
        browserWaitLimitMinutes: _waitMinutes,
        pickComponentPropertyReads: _pickReads,
        pickComponentDepth: _pickDepth,
        ...predatesLimits
      } = defaultShellSettings();
      journal.append({
        aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
        expectedVersion: 0,
        events: [
          {
            eventId: "77777777-7777-4777-8777-000000000091",
            eventName: "shell.settings-replaced",
            eventVersion: 1,
            correlationId: "88888888-8888-4888-8888-000000000091",
            actor: system,
            occurredAt: now,
            payload: { settings: predatesLimits },
          },
        ],
      });
      const persistence = {
        journal,
        readShellSettings: () => readShellSettings(connection),
        readEnvironmentPresentation: () => undefined,
        readWindowWorkspace: () => undefined,
        readWindowWorkspaces: () => [],
        status: () => ({ state: "current", integrity: "ok" }),
      } as unknown as PersistenceService;
      const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
      const initial = service.readSettings();
      expect(initial.version).toBe(1);
      expect(initial.settings).toMatchObject({
        threadMessagesPerTurn: 3,
        siblingThreadReadsPerTurn: 8,
        siblingThreadWaitsPerTurn: 4,
        browserWaitLimitMinutes: 10,
        browserRecordingFrameRate: 30,
        browserRecordingSizeLimitMegabytes: 50,
        pickComponentPropertyReads: 32,
        pickComponentDepth: 8,
      });

      service.bootstrap(ids.window);
      const replaced = service.execute({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: initial.version,
        settings: decodeShellSettings({
          ...initial.settings,
          threadMessagesPerTurn: 6,
          siblingThreadReadsPerTurn: 14,
          siblingThreadWaitsPerTurn: 7,
          browserWaitLimitMinutes: 25,
          pickComponentPropertyReads: 64,
          pickComponentDepth: 16,
        }),
      });
      expect(replaced).toMatchObject({
        kind: "settings-replaced",
        version: 2,
        settings: {
          threadMessagesPerTurn: 6,
          siblingThreadReadsPerTurn: 14,
          siblingThreadWaitsPerTurn: 7,
          browserWaitLimitMinutes: 25,
          pickComponentPropertyReads: 64,
          pickComponentDepth: 16,
        },
      });
      expect(readShellSettings(connection)?.settings).toMatchObject({
        threadMessagesPerTurn: 6,
        siblingThreadReadsPerTurn: 14,
        siblingThreadWaitsPerTurn: 7,
        browserWaitLimitMinutes: 25,
        pickComponentPropertyReads: 64,
        pickComponentDepth: 16,
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps the paired-device length and every device deadline together when retiming fails part way, so setting it again applies it", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-shell-pairing-length-"));
    try {
      const connection = openSqlite(join(directory, "store.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      const hostId = "11111111-1111-4111-8111-111111111111";
      const system = { kind: "system" as const, actorId: OCTANT_LOCAL_ACTOR_ID };
      const deviceIds = [
        "66666666-6666-4666-8666-000000000001",
        "66666666-6666-4666-8666-000000000002",
      ];
      for (const [index, deviceId] of deviceIds.entries()) {
        journal.append({
          aggregate: { aggregateType: "remote-device", aggregateId: deviceId },
          expectedVersion: 0,
          events: [
            {
              eventId: `77777777-7777-4777-8777-00000000000${index}`,
              eventName: "remote.device-registered@1",
              eventVersion: 1,
              correlationId: `88888888-8888-4888-8888-00000000000${index}`,
              actor: system,
              occurredAt: now,
              payload: {
                device: {
                  hostId,
                  deviceId,
                  deviceKeyFingerprint: String(index).repeat(64),
                  devicePublicKey: "public-key",
                  deviceLabel: "Safari",
                  origin: "https://mac.example.test",
                  protocolFloor: 1,
                  credentialGeneration: 1,
                  createdAt: now,
                  expiresAt: "2026-08-12T12:00:00.000Z",
                  lastSeenAt: now,
                  state: "active",
                },
              },
            },
          ],
        });
      }
      const persistence = {
        journal,
        readShellSettings: () => readShellSettings(connection),
        readWindowWorkspaces: () => [],
        status: () => ({ state: "current", integrity: "ok" }),
      } as unknown as PersistenceService;
      const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
      let uuid = 0;
      let stopAfterOneDevice = true;
      service.onSettingsReplaced(({ previous, settings, actor }) => {
        if (previous.pairedDeviceLifetime === settings.pairedDeviceLifetime) return undefined;
        let appended = 0;
        const stopping = {
          append: (input: Parameters<Journal["append"]>[0]) => {
            if (stopAfterOneDevice && appended === 1) throw new Error("the host stopped");
            appended += 1;
            return journal.append(input);
          },
        } as unknown as Journal;
        retimeDeviceRegistrations({
          journal: stopping,
          connection,
          lifetime: settings.pairedDeviceLifetime,
          actor,
          now: Date.parse(now),
          uuid: () => `99999999-9999-4999-8999-${String(++uuid).padStart(12, "0")}`,
        });
        return undefined;
      });
      const deadlines = () =>
        readDeviceRegistrations(connection).map((device) => device.expires_at);
      const sevenDays = decodeShellSettings({
        ...defaultShellSettings(),
        pairedDeviceLifetime: "7-days",
      });

      expect(() =>
        service.replaceSettings({
          settings: sevenDays,
          expectedVersion: 0 as never,
          actor: system,
        }),
      ).toThrow();
      expect(service.readSettings().settings.pairedDeviceLifetime).toBe("30-days");
      expect(deadlines()).toEqual(["2026-08-12T12:00:00.000Z", "2026-08-12T12:00:00.000Z"]);

      stopAfterOneDevice = false;
      service.replaceSettings({ settings: sevenDays, expectedVersion: 0 as never, actor: system });
      expect(service.readSettings().settings.pairedDeviceLifetime).toBe("7-days");
      expect(deadlines()).toEqual(["2026-07-20T12:00:00.000Z", "2026-07-20T12:00:00.000Z"]);
      connection.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("forgets the reply detail of erased threads and leaves every other thread's", () => {
    const kept = { mode: "chat" as const, threadId: "kept", level: "high" as const };
    const settings = {
      ...defaultShellSettings(),
      threadReplyDetail: [
        { mode: "work" as const, threadId: "gone", level: "medium" as const },
        kept,
        { mode: "code" as const, threadId: "gone-too", level: "low" as const },
      ],
    };
    const { persistence, append } = persistenceStub({
      settings: { settings, aggregateVersion: 4 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });

    service.forgetThreadReplyDetails([
      { mode: "work", threadId: "gone" },
      { mode: "code", threadId: "gone-too" },
      // Same id, other mode: the text thread's level is not this thread's.
      { mode: "work", threadId: "kept" },
    ]);
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 4,
        events: [
          expect.objectContaining({
            eventName: "shell.settings-replaced",
            payload: { settings: { ...settings, threadReplyDetail: [kept] } },
          }),
        ],
      }),
    );
  });

  it("journals nothing when no erased thread had a reply detail of its own", () => {
    const { persistence, append } = persistenceStub({
      settings: { settings: defaultShellSettings(), aggregateVersion: 2 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.forgetThreadReplyDetails([{ mode: "chat", threadId: "never-chose" }]);
    expect(append).not.toHaveBeenCalled();
  });

  it("refuses remembered browser origins added through replace-settings and journals them through the host path", () => {
    const { persistence, append } = persistenceStub();
    const service = new ShellService({
      persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const remembered = {
      ...defaultShellSettings(),
      rememberedBrowserOrigins: ["https://a.example"],
    };

    expect(() =>
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 0,
          settings: remembered,
        }),
      ),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    expect(append).not.toHaveBeenCalled();

    expect(
      service.rememberBrowserOrigins({
        windowId: ids.window,
        expectedVersion: 0 as never,
        origins: ["https://a.example"],
      }),
    ).toEqual({ kind: "settings-replaced", settings: remembered, version: 1 });
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 0,
        events: [
          expect.objectContaining({
            eventName: "shell.settings-replaced",
            payload: { settings: remembered },
          }),
        ],
      }),
    );

    // Forgetting an origin stays an ordinary settings write.
    expect(
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 1,
          settings: { ...remembered, rememberedBrowserOrigins: [] },
        }),
      ),
    ).toMatchObject({ kind: "settings-replaced", settings: { rememberedBrowserOrigins: [] } });
  });

  it("refuses remembered signed-in sites added through replace-settings and journals a pair through the host path", () => {
    const { persistence, append } = persistenceStub();
    const service = new ShellService({
      persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const pair = { origin: "https://github.com", profile: { kind: "personal" as const } };
    const remembered = { ...defaultShellSettings(), rememberedBrowserProfileSites: [pair] };

    expect(() =>
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 0,
          settings: remembered,
        }),
      ),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    expect(append).not.toHaveBeenCalled();

    expect(
      service.rememberBrowserProfileSites({
        windowId: ids.window,
        expectedVersion: 0 as never,
        sites: [pair],
      }),
    ).toEqual({ kind: "settings-replaced", settings: remembered, version: 1 });
    // Remembering the same pair again adds nothing; the origin set is untouched.
    expect(
      service.rememberBrowserProfileSites({
        windowId: ids.window,
        expectedVersion: 1 as never,
        sites: [pair],
      }),
    ).toMatchObject({
      settings: { rememberedBrowserProfileSites: [pair], rememberedBrowserOrigins: [] },
    });

    // Forgetting a pair stays an ordinary settings write.
    expect(
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 2,
          settings: { ...remembered, rememberedBrowserProfileSites: [] },
        }),
      ),
    ).toMatchObject({
      kind: "settings-replaced",
      settings: { rememberedBrowserProfileSites: [] },
    });
  });

  it("refuses remembered Browser transfers added through replace-settings, journals one through the host path for a registered window only, and lets a person forget it", () => {
    const { persistence, append } = persistenceStub();
    const service = new ShellService({
      persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const transfer = {
      direction: "upload" as const,
      origin: "https://example.com",
      workspaceRoot: "/projects/brief",
    };
    const remembered = { ...defaultShellSettings(), rememberedBrowserTransfers: [transfer] };

    expect(() =>
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 0,
          settings: remembered,
        }),
      ),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    // A scope that is not a window of this server session journals nothing.
    expect(() =>
      service.rememberBrowserTransfers({
        windowId: "60000000-0000-4000-8000-0000000000aa" as never,
        expectedVersion: 0 as never,
        transfers: [transfer],
      }),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    expect(append).not.toHaveBeenCalled();

    expect(
      service.rememberBrowserTransfers({
        windowId: ids.window,
        expectedVersion: 0 as never,
        transfers: [transfer],
      }),
    ).toEqual({ kind: "settings-replaced", settings: remembered, version: 1 });
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            eventName: "shell.settings-replaced",
            payload: { settings: remembered },
          }),
        ],
      }),
    );

    expect(
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 1,
          settings: { ...remembered, rememberedBrowserTransfers: [] },
        }),
      ),
    ).toMatchObject({ kind: "settings-replaced", settings: { rememberedBrowserTransfers: [] } });
  });

  it("refuses remembered Computer use apps added through replace-settings, journals them with actor and timestamp for a window or paired device, and lets Settings forget them", () => {
    let storedSettings: ReturnType<PersistenceService["readShellSettings"]>;
    const stub = persistenceStub();
    const append = vi.fn(
      (request: {
        readonly expectedVersion: number;
        readonly events: ReadonlyArray<{ readonly payload: { readonly settings: unknown } }>;
      }) => {
        const result = stub.append(request);
        const settings = request.events[0]?.payload.settings;
        if (settings !== undefined) {
          storedSettings = {
            settings: settings as ReturnType<typeof defaultShellSettings>,
            aggregateVersion: result.aggregateVersion as never,
          };
        }
        return result;
      },
    );
    const persistence = {
      ...stub.persistence,
      journal: { append, transaction: <A>(body: () => A): A => body() },
      readShellSettings: () => storedSettings,
    } as unknown as PersistenceService;
    const service = new ShellService({
      persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);
    const localActor = { kind: "local-user" as const, actorId: OCTANT_LOCAL_ACTOR_ID };
    const localEntry = {
      projectId,
      appId: "com.apple.Preview",
      grantedBy: localActor,
      grantedAt: now as never,
    };
    const remembered = { ...defaultShellSettings(), rememberedComputerUseApps: [localEntry] };

    expect(() =>
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 0,
          settings: remembered,
        }),
      ),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    expect(() =>
      service.rememberComputerUseApp({
        approver: {
          kind: "window",
          windowId: "60000000-0000-4000-8000-0000000000aa" as never,
        },
        expectedVersion: 0 as never,
        projectId,
        appId: "com.apple.Preview",
      }),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    expect(append).not.toHaveBeenCalled();

    expect(
      service.rememberComputerUseApp({
        approver: { kind: "window", windowId: ids.window },
        expectedVersion: 0 as never,
        projectId,
        appId: "com.apple.Preview",
      }),
    ).toEqual({ kind: "settings-replaced", settings: remembered, version: 1 });
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            eventName: "shell.settings-replaced",
            actor: localActor,
            occurredAt: now,
            payload: { settings: remembered },
          }),
        ],
      }),
    );

    const pairedDeviceId = "70000000-0000-4000-8000-0000000000aa" as never;
    const pairedActor = {
      kind: "remote-device" as const,
      actorId: pairedDeviceId,
      deviceId: pairedDeviceId,
    };
    const pairedEntry = {
      projectId,
      appId: "com.apple.Safari",
      grantedBy: pairedActor,
      grantedAt: now as never,
    };
    expect(
      service.rememberComputerUseApp({
        approver: { kind: "paired-device", actor: pairedActor },
        expectedVersion: 1 as never,
        projectId,
        appId: "com.apple.Safari",
      }),
    ).toEqual({
      kind: "settings-replaced",
      settings: {
        ...defaultShellSettings(),
        rememberedComputerUseApps: [localEntry, pairedEntry],
      },
      version: 2,
    });
    expect(append).toHaveBeenLastCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            eventName: "shell.settings-replaced",
            actor: pairedActor,
            occurredAt: now,
          }),
        ],
      }),
    );

    expect(
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 2,
          settings: { ...remembered, rememberedComputerUseApps: [localEntry] },
        }),
      ),
    ).toMatchObject({
      kind: "settings-replaced",
      settings: { rememberedComputerUseApps: [localEntry] },
    });
  });

  it("persists remembered Browser transfers, origins, and profile sites for an unregistered person-paired deviceId with device attribution while refusing unproved devices", () => {
    const personPairedDeviceId = decodeWindowId("90000000-0000-4000-8000-0000000000d1");
    const hubIntroducedDeviceId = decodeWindowId("90000000-0000-4000-8000-0000000000d2");
    let storedSettings = defaultShellSettings();
    let storedVersion = 0;
    const appended: Array<{ readonly actor: unknown; readonly settings: unknown }> = [];
    const { persistence } = persistenceStub();
    const livePersistence: PersistenceService = {
      ...persistence,
      readShellSettings: () => ({
        settings: storedSettings,
        aggregateVersion: storedVersion as never,
        updatedAt: now as never,
      }),
      journal: {
        ...persistence.journal,
        append: vi.fn((command) => {
          const event = command.events[0] as {
            readonly actor: unknown;
            readonly payload: { readonly settings: typeof storedSettings };
          };
          storedSettings = event.payload.settings;
          storedVersion += 1;
          appended.push({ actor: event.actor, settings: storedSettings });
          return { aggregateVersion: storedVersion, events: [] } as never;
        }),
      } as unknown as PersistenceService["journal"],
    };
    // Never call service.bootstrap(personPairedDeviceId): the device has no desktop shell registration.
    const service = new ShellService({
      persistence: livePersistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    const hostPersonScopes = createHostPersonScopes({
      localWindows: () => [],
      devices: () => [
        { device_id: String(personPairedDeviceId), state: "active" },
        { device_id: String(hubIntroducedDeviceId), state: "active" },
      ],
      approvedByPerson: (deviceId) => deviceId === String(personPairedDeviceId),
      hasFullAccess: () => true,
    });
    const callbacks = createBrowserRememberCallbacks({
      persistence: livePersistence,
      shellService: service,
      hostPersonScopes,
    });
    const transfer = {
      direction: "download" as const,
      origin: "https://files.example",
      workspaceRoot: "/Users/example/Work/Reports",
      privatePage: true as const,
    };

    // Unproved device is refused before touching ShellService or the journal.
    callbacks.rememberBrowserTransfer(hubIntroducedDeviceId, transfer);
    callbacks.rememberBrowserOrigin(hubIntroducedDeviceId, "https://docs.example");
    callbacks.rememberBrowserProfileSite(hubIntroducedDeviceId, "https://app.example", {
      kind: "personal",
    });
    expect(appended).toHaveLength(0);

    // Person-paired device persists all three without desktop window registration,
    // journaled with its remote-device actor.
    callbacks.rememberBrowserTransfer(personPairedDeviceId, transfer);
    callbacks.rememberBrowserOrigin(personPairedDeviceId, "https://docs.example");
    callbacks.rememberBrowserProfileSite(personPairedDeviceId, "https://app.example", {
      kind: "personal",
    });
    expect(storedSettings.rememberedBrowserTransfers).toEqual([transfer]);
    expect(storedSettings.rememberedBrowserOrigins).toEqual(["https://docs.example"]);
    expect(storedSettings.rememberedBrowserProfileSites).toEqual([
      { origin: "https://app.example", profile: { kind: "personal" } },
    ]);
    expect(appended).toHaveLength(3);
    expect(
      appended.every(
        (entry) =>
          JSON.stringify(entry.actor) ===
          JSON.stringify({
            kind: "remote-device",
            actorId: String(personPairedDeviceId),
            deviceId: String(personPairedDeviceId),
          }),
      ),
    ).toBe(true);
  });

  it("remembers an Always allow answer only from the person's window or a Full device, and approves one transfer or refuses for a device below Full, unproved or read-only", async () => {
    const fullId = decodeWindowId("90000000-0000-4000-8000-0000000000e1");
    const steerId = decodeWindowId("90000000-0000-4000-8000-0000000000e2");
    const readOnlyId = decodeWindowId("90000000-0000-4000-8000-0000000000e3");
    const hubId = decodeWindowId("90000000-0000-4000-8000-0000000000e4");
    const levels: Record<string, "full" | "approve-and-steer" | "read-only"> = {
      [String(fullId)]: "full",
      [String(steerId)]: "approve-and-steer",
      [String(readOnlyId)]: "read-only",
      [String(hubId)]: "full",
    };
    let storedSettings = defaultShellSettings();
    let storedVersion = 0;
    const { persistence } = persistenceStub();
    const livePersistence: PersistenceService = {
      ...persistence,
      readShellSettings: () => ({
        settings: storedSettings,
        aggregateVersion: storedVersion as never,
        updatedAt: now as never,
      }),
      journal: {
        ...persistence.journal,
        append: vi.fn((command) => {
          const event = command.events[0] as {
            readonly payload: { readonly settings: typeof storedSettings };
          };
          storedSettings = event.payload.settings;
          storedVersion += 1;
          return { aggregateVersion: storedVersion, events: [] } as never;
        }),
      } as unknown as PersistenceService["journal"],
    };
    const service = new ShellService({
      persistence: livePersistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    const devices = Object.keys(levels);
    const approvedByPerson = (deviceId: string) => deviceId !== String(hubId);
    const hasFullAccess = (deviceId: string) => levels[deviceId] === "full";
    const hostPersonScopes = createHostPersonScopes({
      localWindows: () => [],
      devices: () => devices.map((device_id) => ({ device_id, state: "active" as const })),
      approvedByPerson,
      hasFullAccess,
    });
    const isRestrictedDeviceScope = createRestrictedDeviceScope({
      isPairedDeviceScope: (scopeId) => devices.includes(String(scopeId)),
      approvedByPerson,
      hasFullAccess,
    });
    const callbacks = createBrowserRememberCallbacks({
      persistence: livePersistence,
      shellService: service,
      hostPersonScopes,
    });
    const threadId = "50000000-0000-4000-8000-0000000000e1";
    const authority = {
      mode: "work",
      authorityEpoch: 1,
      hostId: "host",
      toolAuthorityId: "tool",
    } as never;
    let counter = 0;
    const approvals = new BrowserToolApprovalService({
      uuid: () => `40000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
      now: () => Date.parse("2026-11-25T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      rememberTransfer: (transfer, windowId) =>
        callbacks.rememberBrowserTransfer(windowId, transfer),
      rememberOrigin: (origin, windowId) => callbacks.rememberBrowserOrigin(windowId, origin),
      isHostScope: isRoutineHostScope,
      isLocalWindow: hostPersonScopes.actsAsHostPerson,
      isRestrictedDevice: (windowId) =>
        isRestrictedBrowserDevice({
          hostPersonScopes,
          isRestrictedDeviceScope,
          isRoutineHostScope,
          windowId,
        }),
    });
    const download = {
      name: "report.pdf",
      sizeBytes: 4,
      mediaType: "application/pdf",
    };
    const answerAlways = async (scope: typeof fullId) => {
      const answered = approvals.request({
        windowId: scope,
        threadId,
        authority,
        origin: "https://files.example",
        workspaceRoot: "/Users/example/Work/Reports",
        download,
      });
      const [listed] = approvals.list(scope);
      const accepted =
        listed === undefined
          ? false
          : approvals.decide(scope, {
              approvalId: listed.approvalId,
              decision: "approved",
              remember: true,
            });
      return { accepted, outcome: accepted ? await answered : undefined };
    };

    // The device the person paired below Full, and a read-only one, approve this
    // one transfer and remember nothing; an unproved device the same.
    for (const scope of [steerId, readOnlyId, hubId]) {
      expect(await answerAlways(scope)).toEqual({ accepted: true, outcome: "approved" });
      expect(storedSettings.rememberedBrowserTransfers).toEqual([]);
    }
    // A signed-in page's prompt never reaches a device below Full.
    const signedIn = approvals.request({
      windowId: fullId,
      threadId,
      authority,
      origin: "https://github.com",
      profile: { kind: "personal" },
    });
    expect(approvals.list(steerId)).toEqual([]);
    expect(approvals.list(readOnlyId)).toEqual([]);
    expect(approvals.list(fullId)).toHaveLength(1);
    const [prompt] = approvals.list(fullId);
    expect(
      approvals.decide(steerId, {
        approvalId: prompt!.approvalId,
        decision: "approved",
        remember: true,
      }),
    ).toBe(false);
    expect(
      approvals.decide(fullId, {
        approvalId: prompt!.approvalId,
        decision: "approved",
        rememberProfile: true,
      }),
    ).toBe(true);
    await expect(signedIn).resolves.toBe("approved");

    // The Full device is the person: its answer is remembered, journaled.
    expect(await answerAlways(fullId)).toEqual({ accepted: true, outcome: "approved" });
    expect(storedSettings.rememberedBrowserTransfers).toEqual([
      expect.objectContaining({ direction: "download", origin: "https://files.example" }),
    ]);
  });

  it("keeps reporting a folder stored under Documents after the host default moved", () => {
    const stored = decodeShellSettings({
      ...defaultShellSettings(),
      defaultFolder: "/Users/ada/Documents/Octant",
    });
    const { persistence } = persistenceStub({
      settings: { settings: stored, aggregateVersion: 3 as never },
    });
    const service = new ShellService({
      persistence,
      uuid: uuidSequence(),
      clock: () => now,
      home: "/Users/ada",
    });

    expect(service.bootstrap(ids.window).settings.defaultFolder).toBe(
      "/Users/ada/Documents/Octant",
    );
  });

  it("refuses a default folder outside the home folder before journaling it", () => {
    const { persistence, append } = persistenceStub();
    const service = new ShellService({
      persistence,
      uuid: uuidSequence(),
      clock: () => now,
      home: "/Users/ada",
    });
    service.bootstrap(ids.window);
    const replace = (defaultFolder: string) =>
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 0,
          settings: { ...defaultShellSettings(), defaultFolder },
        }),
      );

    expect(() => replace("/tmp/elsewhere")).toThrowError(
      expect.objectContaining({
        failure: {
          category: "invalid",
          message: "The default folder must be inside your home folder.",
        },
      }),
    );
    expect(append).not.toHaveBeenCalled();

    expect(replace("/Users/ada/Octant/tasks/")).toMatchObject({
      kind: "settings-replaced",
      settings: { defaultFolder: "/Users/ada/Octant/tasks" },
    });
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("journals a first-run onboarding resolution once and refuses to reopen it", () => {
    const resolved = decodeShellSettings({
      ...defaultShellSettings(),
      firstRunOnboarding: "completed",
    });
    const { persistence, append } = persistenceStub({
      settings: { settings: resolved, aggregateVersion: 1 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);

    // A relaunch reads the resolved state back, so the first-run surface never
    // reappears (BOOT-01), and a renderer replaying a pending document cannot
    // reopen it.
    expect(service.bootstrap(ids.window).settings.firstRunOnboarding).toBe("completed");
    expect(
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 1,
          settings: { ...resolved, firstRunOnboarding: "pending" },
        }),
      ),
    ).toEqual({ kind: "settings-replaced", settings: resolved, version: 2 });
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("commits an environment presentation replacement keyed by window", () => {
    const { persistence, append } = persistenceStub({
      workspace: {
        workspace: { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const },
        aggregateVersion: 0 as never,
      },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const presentation = decodeEnvironmentPresentationState({
      byTab: [
        {
          tabId: "30000000-0000-4000-8000-000000000003",
          presentation: "hidden",
        },
      ],
      byMode: { chat: "hidden", work: "floating", code: "floating" },
    });
    const command = decodeShellCommand({
      kind: "set-environment-presentation",
      windowId: ids.window,
      expectedVersion: 0,
      presentation,
    });
    service.bootstrap(ids.window);

    expect(service.execute(command)).toEqual({
      kind: "environment-presentation-replaced",
      presentation,
      version: 1,
    });
    expect(append).toHaveBeenCalledWith({
      aggregate: { aggregateType: "environment-presentation", aggregateId: ids.window },
      expectedVersion: 0,
      events: [
        {
          eventId: ids.event,
          eventName: "shell.environment-presentation-replaced",
          eventVersion: 1,
          correlationId: ids.correlation,
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: now,
          payload: { presentation },
        },
      ],
    });
  });

  it("includes environment presentation in the bootstrap payload, merging settings defaults", () => {
    const projected = decodeEnvironmentPresentationState({
      byTab: [
        {
          tabId: "30000000-0000-4000-8000-000000000003",
          presentation: "hidden",
        },
      ],
      byMode: { chat: "floating", work: "floating", code: "floating" },
    });
    const settings = decodeShellSettings({
      textThreadsEnabled: true,
      folderThreadsEnabled: true,
      sidebarWidth: 232,
      contextSidebarWidth: 360,
      lastContextSurface: null,
      sidebarMaterial: "system",
      modeSwitcherPresentation: "buttons",
      environmentPresentationByMode: { chat: "hidden", work: "floating", code: "floating" },
    });
    const { persistence } = persistenceStub({
      workspace: {
        workspace: defaultWindowWorkspace(ids.window),
        aggregateVersion: 0 as never,
      },
      settings: { settings, aggregateVersion: 1 as never },
      presentation: { presentation: projected, aggregateVersion: 2 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });

    const bootstrapped = service.bootstrap(ids.window);
    // Settings defaults flow into byMode; projected tab overrides are preserved.
    expect(bootstrapped.environmentPresentation.byMode).toEqual({
      chat: "hidden",
      work: "floating",
      code: "floating",
    });
    expect(bootstrapped.environmentPresentation.byTab).toEqual(projected.byTab);
    expect(bootstrapped.presentationVersion).toBe(2);
  });

  it("reconciles a Chat-disabled default workspace before an unrelated settings save", () => {
    const current = decodeShellSettings({
      textThreadsEnabled: false,
      folderThreadsEnabled: true,
      sidebarWidth: 280,
      contextSidebarWidth: 320,
      lastContextSurface: "project-memory",
      sidebarMaterial: "opaque",
      modeSwitcherPresentation: "dropdown",
    });
    const { persistence, append } = persistenceStub({
      settings: { settings: current, aggregateVersion: 1 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const next = { ...current, sidebarWidth: 320 };

    service.bootstrap(ids.window);

    expect(
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 1,
          settings: next,
        }),
      ),
    ).toEqual({ kind: "settings-replaced", settings: next, version: 2 });
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("reconciles registered persisted workspaces before a settings disable check", () => {
    const current = decodeShellSettings({
      textThreadsEnabled: false,
      folderThreadsEnabled: true,
      sidebarWidth: 280,
      contextSidebarWidth: 320,
      lastContextSurface: "project-memory",
      sidebarMaterial: "opaque",
      modeSwitcherPresentation: "dropdown",
    });
    const staleWorkspace = {
      ...defaultWindowWorkspace(ids.window),
      activeMode: "chat" as const,
    };
    const { persistence, append } = persistenceStub({
      settings: { settings: current, aggregateVersion: 1 as never },
      workspaces: [{ workspace: staleWorkspace, aggregateVersion: 1 as never }],
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const next = { ...current, sidebarWidth: 320 };

    service.bootstrap(ids.window);

    expect(
      service.execute(
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 1,
          settings: next,
        }),
      ),
    ).toEqual({ kind: "settings-replaced", settings: next, version: 2 });
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("commits workspace policy output and returns the committed version", () => {
    const current = defaultWindowWorkspace(ids.window);
    const { persistence, append } = persistenceStub({
      workspace: { workspace: current, aggregateVersion: 0 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    const command = decodeShellCommand({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 0,
      operation: { kind: "set-active-mode", mode: "chat" },
    });
    service.bootstrap(ids.window);

    const result = service.execute(command);

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      version: 1,
      workspace: { windowId: ids.window, activeMode: "chat", version: 1 },
    });
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregate: { aggregateType: "window-workspace", aggregateId: ids.window },
        expectedVersion: 0,
        events: [
          expect.objectContaining({
            eventName: "workspace.layout-replaced",
            payload: {
              workspace: expect.objectContaining({ activeMode: "chat", version: 1 }),
            },
          }),
        ],
      }),
    );
  });

  it("journals an edge-drop split as one authoritative workspace replacement", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("default code layout must be a pane");
    const surfaceId = "00000000-0000-4000-8000-000000000211" as never;
    const { persistence, append } = persistenceStub({
      workspace: { workspace: base, aggregateVersion: base.version },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: base.version,
      operation: {
        kind: "split-pane",
        mode: "code",
        targetPaneId: code.paneId,
        surface: { kind: "settings", id: surfaceId, title: "Settings" },
        splitNodeId: "00000000-0000-4000-8000-000000000215",
        newPaneNodeId: "00000000-0000-4000-8000-000000000216",
        newPaneId: "00000000-0000-4000-8000-000000000217",
        orientation: "vertical",
        placement: "before",
        ratio: 0.5,
      },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      version: base.version + 1,
      workspace: {
        activePaneIds: {
          code: "00000000-0000-4000-8000-000000000217",
        },
        layouts: {
          code: {
            kind: "split",
            nodeId: "00000000-0000-4000-8000-000000000215",
            first: {
              kind: "pane",
              paneId: "00000000-0000-4000-8000-000000000217",
              surface: { id: surfaceId },
            },
            second: { kind: "pane", paneId: code.paneId },
          },
        },
      },
    });
    expect(append).toHaveBeenCalledOnce();
    expect(append.mock.calls[0]?.[0]).toMatchObject({
      expectedVersion: base.version,
      events: [{ eventName: "workspace.layout-replaced" }],
    });
  });

  it("keeps unsupported surface kinds fail-closed at the command boundary", () => {
    const current = defaultWindowWorkspace(ids.window);
    const code = current.layouts.code;
    if (code.kind !== "pane") throw new Error("default code layout must be a pane");
    const { persistence, append } = persistenceStub({
      workspace: { workspace: current, aggregateVersion: 0 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });

    expect(() =>
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 0,
        operation: {
          kind: "open-surface",
          mode: "code",
          paneId: code.paneId,
          surface: {
            kind: "future-editor",
            id: "00000000-0000-4000-8000-000000000204",
            title: "Future editor",
          },
        },
      }),
    ).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "invalid" }) }),
    );
    expect(append).not.toHaveBeenCalled();
  });

  it("rejects disabled mode selection and mutation before append while keeping Code available", () => {
    const settings = decodeShellSettings({
      textThreadsEnabled: false,
      folderThreadsEnabled: false,
      sidebarWidth: 280,
      contextSidebarWidth: 360,
      lastContextSurface: null,
      sidebarMaterial: "system",
      modeSwitcherPresentation: "buttons",
    });
    const current = defaultWindowWorkspace(ids.window);
    const { persistence, append } = persistenceStub({
      settings: { settings, aggregateVersion: 1 as never },
      workspace: { workspace: current, aggregateVersion: 0 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);

    for (const operation of [
      { kind: "set-active-mode" as const, mode: "chat" as const },
      { kind: "reset-mode" as const, mode: "work" as const },
    ]) {
      expect(() =>
        service.execute({
          kind: "apply-workspace-operation",
          windowId: ids.window,
          expectedVersion: 0,
          operation,
        }),
      ).toThrowError(
        expect.objectContaining({
          failure: {
            category: "unsupported",
            message: expect.stringContaining(operation.mode),
          },
        }),
      );
    }
    expect(append).not.toHaveBeenCalled();

    expect(
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 0,
        operation: { kind: "reset-mode", mode: "code" },
      }),
    ).toMatchObject({ kind: "workspace-replaced", version: 1 });
    expect(append).toHaveBeenCalledOnce();
  });

  it("requires a durable workspace fallback before disabling its active mode", () => {
    const activeChat = {
      ...defaultWindowWorkspace(ids.window),
      activeMode: "chat" as const,
      version: 1 as never,
    };
    const settings = decodeShellSettings({
      ...defaultShellSettings(),
      textThreadsEnabled: false,
    });
    const { persistence, append } = persistenceStub({
      workspace: { workspace: activeChat, aggregateVersion: 1 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);

    expect(() =>
      service.execute({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: 0,
        settings,
      }),
    ).toThrowError(
      expect.objectContaining({
        failure: {
          category: "unsupported",
          message: expect.stringMatching(/active chat workspace/i),
        },
      }),
    );
    expect(append).not.toHaveBeenCalled();
  });

  it("allows a recovered native window to disable a mode selected only by an orphaned old window", () => {
    const orphanedChat = {
      ...defaultWindowWorkspace(ids.window),
      activeMode: "chat" as const,
      version: 1 as never,
    };
    const settings = decodeShellSettings({
      ...defaultShellSettings(),
      textThreadsEnabled: false,
    });
    const { persistence, append } = persistenceStub({
      workspaceFor: (windowId) =>
        windowId === ids.window
          ? { workspace: orphanedChat, aggregateVersion: 1 as never }
          : {
              workspace: { ...defaultWindowWorkspace(ids.otherWindow), activeMode: "code" },
              aggregateVersion: 0 as never,
            },
      workspaces: [{ workspace: orphanedChat, aggregateVersion: 1 as never }],
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.otherWindow);

    expect(
      service.execute({
        kind: "replace-settings",
        windowId: ids.otherWindow,
        expectedVersion: 0,
        settings,
      }),
    ).toEqual({ kind: "settings-replaced", settings, version: 1 });
    expect(append).toHaveBeenCalledOnce();
  });

  it("journals a same-authority thread split as one workspace replacement", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "chat" as const };
    const chat = base.layouts.chat;
    if (chat.kind !== "pane") throw new Error("expected pane");
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000221");
    const thread = {
      id: threadId,
      title: "Pinned chat",
      projectId,
      lifecycle: "active",
      providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
      modelId: "model-one",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be calm.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as ThreadWithoutFolder;
    const fixture = persistenceStub({
      workspace: { workspace: base, aggregateVersion: base.version },
      project: projectFixture("chat"),
      folderlessThread: thread,
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: base.version,
      operation: {
        kind: "split-pane",
        mode: "chat",
        targetPaneId: chat.paneId,
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000222" as never,
          threadId,
          mode: "chat",
          title: thread.title,
        },
        splitNodeId: "00000000-0000-4000-8000-000000000223",
        newPaneNodeId: "00000000-0000-4000-8000-000000000224",
        newPaneId: "00000000-0000-4000-8000-000000000225",
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      },
    });

    expect(result).toMatchObject({
      kind: "workspace-replaced",
      workspace: {
        layouts: {
          chat: {
            kind: "split",
            second: { surface: { kind: "thread", threadId } },
          },
        },
        activePaneIds: { chat: "00000000-0000-4000-8000-000000000225" },
      },
    });
    expect(fixture.append).toHaveBeenCalledOnce();
  });

  it("keeps another Project's Browser pane when the window's lead Project is archived", () => {
    const otherProject = decodeProjectId("00000000-0000-4000-8000-000000000210");
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const lead = base.layouts.code;
    if (lead.kind !== "pane") throw new Error("expected pane");
    const otherContext = {
      host: base.contextByMode.code.host,
      mode: "code" as const,
      projectId: otherProject,
      boundRoot: "/home/other",
    };
    const workspace: WindowWorkspace = {
      ...base,
      layouts: {
        ...base.layouts,
        code: {
          kind: "split",
          nodeId: "00000000-0000-4000-8000-000000000231" as never,
          orientation: "horizontal",
          ratio: 0.5 as never,
          first: lead,
          second: {
            kind: "pane",
            nodeId: "00000000-0000-4000-8000-000000000232" as never,
            paneId: "00000000-0000-4000-8000-000000000233" as never,
            surface: {
              kind: "browser",
              id: "00000000-0000-4000-8000-000000000234" as never,
              mode: "code",
              title: "Browser",
            },
            context: otherContext,
          },
        },
      },
      contextByMode: {
        ...base.contextByMode,
        code: { ...otherContext, projectId, boundRoot: "/home/repo" },
      },
    };
    const fixture = persistenceStub({
      workspace: { workspace, aggregateVersion: 1 as never },
      projectFor: (id) =>
        String(id) === String(otherProject)
          ? ({
              ...projectFixture("code"),
              id: otherProject,
              binding: { canonicalRoot: "/home/other" },
            } as never)
          : ({ ...projectFixture("code"), lifecycle: "archived" } as never),
    });
    const restored = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window).workspace.layouts.code;
    if (restored.kind !== "split" || restored.second.kind !== "pane") {
      throw new Error("expected split");
    }
    expect(restored.second.surface.kind).toBe("browser");
    expect(restored.second.context?.projectId).toBe(otherProject);
  });

  it("splits a thread from another Project into its own pane and clears that pane once the Project is archived", () => {
    const otherProject = decodeProjectId("00000000-0000-4000-8000-000000000210");
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "chat" as const };
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        ...base.contextByMode,
        chat: {
          host: base.contextByMode.chat.host,
          mode: "chat",
          projectId,
          boundRoot: null,
        },
      },
    };
    const chat = anchored.layouts.chat;
    if (chat.kind !== "pane") throw new Error("expected pane");
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000226");
    const thread = {
      id: threadId,
      title: "Other Project chat",
      projectId: otherProject,
      lifecycle: "active",
      providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
      modelId: "model-one",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be calm.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as ThreadWithoutFolder;
    const fixture = persistenceStub({
      workspace: { workspace: anchored, aggregateVersion: 1 as never },
      projectFor: (id) =>
        String(id) === String(otherProject)
          ? ({ ...projectFixture("chat"), id: otherProject } as never)
          : (projectFixture("chat") as never),
      folderlessThread: thread,
    });
    const service = new ShellService({
      persistence: fixture.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    service.bootstrap(ids.window);

    const result = service.execute({
      kind: "apply-workspace-operation",
      windowId: ids.window,
      expectedVersion: 1,
      operation: {
        kind: "split-pane",
        mode: "chat",
        targetPaneId: chat.paneId,
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000227" as never,
          threadId,
          mode: "chat",
          title: thread.title,
        },
        splitNodeId: "00000000-0000-4000-8000-000000000228",
        newPaneNodeId: "00000000-0000-4000-8000-000000000229",
        newPaneId: "00000000-0000-4000-8000-000000000230",
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      },
    });
    if (result.kind !== "workspace-replaced") throw new Error("expected a replaced workspace");
    const split = result.workspace.layouts.chat;
    if (split.kind !== "split" || split.second.kind !== "pane") throw new Error("expected split");
    expect(split.second.context?.projectId).toBe(otherProject);
    expect(result.workspace.contextByMode.chat.projectId).toBe(projectId);

    // Restart after the other Project was archived: its pane reaches nothing.
    const archived = persistenceStub({
      workspace: { workspace: result.workspace, aggregateVersion: 2 as never },
      projectFor: (id) =>
        String(id) === String(otherProject)
          ? ({ ...projectFixture("chat"), id: otherProject, lifecycle: "archived" } as never)
          : (projectFixture("chat") as never),
      folderlessThread: thread,
    });
    const restarted = new ShellService({
      persistence: archived.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    }).bootstrap(ids.window);
    const restored = restarted.workspace.layouts.chat;
    if (restored.kind !== "split" || restored.second.kind !== "pane") {
      throw new Error("expected split");
    }
    expect(restored.second.context).toBeUndefined();
    expect(restored.second.surface.kind).toBe("welcome");
  });

  it("refuses a split-pane command from an unregistered window", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = base.layouts.code;
    if (code.kind !== "pane") throw new Error("expected pane");
    const { persistence, append } = persistenceStub({
      workspace: { workspace: base, aggregateVersion: 0 as never },
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);

    expect(() =>
      service.execute({
        kind: "apply-workspace-operation",
        windowId: ids.otherWindow,
        expectedVersion: 0,
        operation: {
          kind: "split-pane",
          mode: "code",
          targetPaneId: code.paneId,
          surface: {
            kind: "welcome",
            id: "00000000-0000-4000-8000-000000000231" as never,
            mode: "code",
            title: "Welcome to Code",
          },
          splitNodeId: "00000000-0000-4000-8000-000000000232",
          newPaneNodeId: "00000000-0000-4000-8000-000000000233",
          newPaneId: "00000000-0000-4000-8000-000000000234",
          orientation: "horizontal",
          placement: "after",
          ratio: 0.5,
        },
      }),
    ).toThrowError(
      expect.objectContaining({
        failure: {
          category: "invalid",
          message: expect.stringMatching(/window.*not registered/i),
        },
      }),
    );
    expect(append).not.toHaveBeenCalled();
  });

  it("rejects a fresh unregistered window identity", () => {
    const settings = decodeShellSettings({
      ...defaultShellSettings(),
      textThreadsEnabled: false,
    });
    const { persistence, append } = persistenceStub();
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);

    expect(() =>
      service.execute({
        kind: "replace-settings",
        windowId: ids.otherWindow,
        expectedVersion: 0,
        settings,
      }),
    ).toThrowError(
      expect.objectContaining({
        failure: {
          category: "invalid",
          message: expect.stringMatching(/window.*not registered/i),
        },
      }),
    );
    expect(append).not.toHaveBeenCalled();
  });

  it("blocks disabling a mode selected by another registered active window", () => {
    const activeChat = {
      ...defaultWindowWorkspace(ids.window),
      activeMode: "chat" as const,
      version: 1 as never,
    };
    const settings = decodeShellSettings({
      ...defaultShellSettings(),
      textThreadsEnabled: false,
    });
    const { persistence, append } = persistenceStub({
      workspaceFor: (windowId) =>
        windowId === ids.window
          ? { workspace: activeChat, aggregateVersion: 1 as never }
          : undefined,
      workspaces: [{ workspace: activeChat, aggregateVersion: 1 as never }],
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);
    service.bootstrap(ids.otherWindow);

    expect(() =>
      service.execute({
        kind: "replace-settings",
        windowId: ids.otherWindow,
        expectedVersion: 0,
        settings,
      }),
    ).toThrowError(
      expect.objectContaining({
        failure: {
          category: "unsupported",
          message: expect.stringMatching(/active chat workspace/i),
        },
      }),
    );
    expect(append).not.toHaveBeenCalled();
  });

  it("reports optimistic conflicts with the journal current version", () => {
    const { persistence } = persistenceStub({
      appendError: new ConcurrencyConflict({
        aggregateType: "shell-settings",
        aggregateId: SHELL_SETTINGS_AGGREGATE_ID,
        expectedVersion: 2,
        actualVersion: 4,
      }),
    });
    const service = new ShellService({ persistence, uuid: uuidSequence(), clock: () => now });
    service.bootstrap(ids.window);

    expect(() =>
      service.execute({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: 2,
        settings: defaultShellSettings(),
      }),
    ).toThrowError(
      expect.objectContaining({
        failure: {
          category: "conflict",
          message: "Shell state changed; reload and retry.",
          expectedVersion: 2,
          actualVersion: 4,
        },
      }),
    );
  });

  it("maps recovery state and journal failures without exposing storage details", () => {
    const recovering = persistenceStub({ statusState: "recovery-required" });
    const unavailable = persistenceStub({
      appendError: new JournalWriteFailed({ operation: "append" }),
    });
    const unavailableService = new ShellService({
      persistence: unavailable.persistence,
      uuid: uuidSequence(),
      clock: () => now,
    });
    unavailableService.bootstrap(ids.window);

    expect(() =>
      new ShellService({
        persistence: recovering.persistence,
        uuid: uuidSequence(),
        clock: () => now,
      }).bootstrap(ids.window),
    ).toThrowError(
      expect.objectContaining({
        failure: { category: "recovery-required", message: expect.any(String) },
      }),
    );
    expect(() =>
      unavailableService.execute({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: 0,
        settings: defaultShellSettings(),
      }),
    ).toThrowError(
      expect.objectContaining({
        failure: { category: "unavailable", message: expect.any(String) },
      }),
    );
  });
});

function uuidSequence(): () => string {
  const values = [ids.event, ids.correlation];
  return () => values.shift() ?? ids.event;
}

function persistenceStub(
  options: {
    readonly workspace?: ReturnType<PersistenceService["readWindowWorkspace"]>;
    readonly workspaceFor?: (
      windowId: Parameters<PersistenceService["readWindowWorkspace"]>[0],
    ) => ReturnType<PersistenceService["readWindowWorkspace"]>;
    readonly workspaces?: ReturnType<PersistenceService["readWindowWorkspaces"]>;
    readonly settings?: ReturnType<PersistenceService["readShellSettings"]>;
    readonly presentation?: ReturnType<PersistenceService["readEnvironmentPresentation"]>;
    readonly project?: ReturnType<PersistenceService["readProject"]>;
    readonly projectFor?: (
      projectId: Parameters<PersistenceService["readProject"]>[0],
    ) => ReturnType<PersistenceService["readProject"]>;
    readonly folderlessThread?: ReturnType<PersistenceService["readThreadWithoutFolder"]>;
    readonly checkoutThread?: ReturnType<PersistenceService["readThreadWithCheckout"]>;
    readonly canvasProjection?: CanvasProjection;
    readonly appendError?: Error;
    readonly statusState?: "current" | "recovery-required";
  } = {},
) {
  const append = vi.fn((request: { readonly expectedVersion: number }) => {
    if (options.appendError !== undefined) throw options.appendError;
    return { aggregateVersion: request.expectedVersion + 1 };
  });
  const persistence = {
    journal: { append, transaction: <A>(body: () => A): A => body() },
    readShellSettings: () => options.settings,
    readEnvironmentPresentation: () => options.presentation,
    readWindowWorkspace: (windowId: Parameters<PersistenceService["readWindowWorkspace"]>[0]) =>
      options.workspaceFor?.(windowId) ?? options.workspace,
    readWindowWorkspaces: () =>
      options.workspaces ?? (options.workspace === undefined ? [] : [options.workspace]),
    readProject: (projectId: Parameters<PersistenceService["readProject"]>[0]) =>
      options.projectFor === undefined ? options.project : options.projectFor(projectId),
    readThreadWithoutFolder: () => options.folderlessThread,
    readThreadWithCheckout: () => options.checkoutThread,
    canvasProjection: options.canvasProjection ?? new CanvasProjection(),
    status: () => ({
      state: options.statusState ?? "current",
      integrity: "ok",
    }),
  } as unknown as PersistenceService;
  return { persistence, append };
}

function projectFixture(type: ThreadRoute): Project {
  const common = {
    id: projectId,
    name: "Project",
    lifecycle: "active" as const,
    pinned: false,
    rank: "0/1" as never,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
  };
  if (type === "chat") return { ...common, type } as const;
  if (type === "work") {
    return {
      ...common,
      type,
      binding: { canonicalRoot: "/home/folder" },
      bindingHistory: [
        {
          revisionId: "00000000-0000-4000-8000-000000000207" as never,
          revision: 1,
          currentBinding: { canonicalRoot: "/home/folder" },
          actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
          changedAt: now as never,
        },
      ],
    } as unknown as Project;
  }
  return {
    ...common,
    type,
    binding: { canonicalRoot: "/repo" },
    bindingHistory: [
      {
        revisionId: "00000000-0000-4000-8000-000000000207" as never,
        revision: 1,
        currentBinding: { canonicalRoot: "/repo" },
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        changedAt: now as never,
      },
    ],
    codeAccessPersistence: "current-session" as const,
  } as unknown as Project;
}
