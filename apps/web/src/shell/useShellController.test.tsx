import {
  decodeCanvasId,
  decodeThreadId,
  type ThreadId,
  decodeHostId,
  decodeProjectId,
  decodeSideChatSidecar,
  decodeWindowId,
  decodeWorkspaceTabId,
  DEFAULT_SIDEBAR_ROW_LAYOUTS,
  type ShellBootstrap,
  type ShellCommand,
  type ShellCommandResult,
  type WorkspaceLayoutNode,
  type WorkspaceTab,
} from "@octant/contracts";
import type { PaneId } from "@octant/contracts/shell";
import {
  decodePreviewHostId,
  decodePreviewOpaqueRef,
  decodePreviewTargetId,
} from "@octant/contracts/previews";
import {
  applyWorkspaceOperation,
  buildSurfaceCatalog,
  defaultEnvironmentPresentationState,
  defaultShellSettings,
  defaultWindowWorkspace,
  reconcileWorkspaceWithSettings,
} from "@octant/domain/shell-policy";
import { createShellClient, type ShellClient } from "@octant/client-runtime";
import { ShellClientFailure } from "@octant/client-runtime/shell-client";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  filesClosePromptSnapshot,
  filesCloseScope,
  filesCloseTabScope,
  registerFilesCloseEntry,
} from "../checkout/filesCloseGuard";
import { decodeAgentRunId, decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { useShellController } from "./useShellController";
import { SHELL_SETTINGS_WRITTEN } from "./shellSettingsNotifications";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000601");

function initialBootstrap(): ShellBootstrap {
  return {
    settings: defaultShellSettings(),
    workspace: defaultWindowWorkspace(windowId),
    availableSurfaces: buildSurfaceCatalog(defaultWindowWorkspace(windowId).contextByMode),
    connectionStatus: "connected",
    settingsVersion: 0 as ShellBootstrap["settingsVersion"],
    workspaceVersion: 0 as ShellBootstrap["workspaceVersion"],
    environmentPresentation: defaultEnvironmentPresentationState(),
    presentationVersion: 0 as ShellBootstrap["presentationVersion"],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, reject, resolve };
}

function checkoutThreadBootstrap(): ShellBootstrap {
  const bootstrap = initialBootstrap();
  return {
    ...bootstrap,
    workspace: { ...bootstrap.workspace, activeMode: "code" },
  };
}

function folderThreadBootstrap(): ShellBootstrap {
  const bootstrap = initialBootstrap();
  return {
    ...bootstrap,
    workspace: { ...bootstrap.workspace, activeMode: "work" },
  };
}

function statefulClient(initial = checkoutThreadBootstrap()) {
  let state = initial;
  const bootstrap = vi.fn(async () => state);
  const execute = vi.fn(async (command: ShellCommand): Promise<ShellCommandResult> => {
    if (command.kind === "replace-settings") {
      state = {
        ...state,
        settings: command.settings,
        settingsVersion: (state.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
      };
      return {
        kind: "settings-replaced",
        settings: state.settings,
        version: state.settingsVersion,
      };
    }
    if (command.kind === "set-environment-presentation") {
      state = {
        ...state,
        environmentPresentation: command.presentation,
        presentationVersion: (state.presentationVersion +
          1) as ShellBootstrap["presentationVersion"],
      };
      return {
        kind: "environment-presentation-replaced",
        presentation: state.environmentPresentation,
        version: state.presentationVersion,
      };
    }
    const reconciled = reconcileWorkspaceWithSettings(state.workspace, state.settings);
    let workspace = applyWorkspaceOperation(reconciled, command.operation);
    if (command.operation.kind === "switch-project-surface" && command.operation.mode === "chat") {
      const context = state.workspace.contextByMode.chat;
      workspace = {
        ...workspace,
        contextByMode: {
          ...workspace.contextByMode,
          chat: { ...context, projectId: null },
        },
        stowedLayouts: [
          {
            context,
            layout: state.workspace.layouts.chat,
            activePaneId: state.workspace.activePaneIds.chat,
          },
          ...workspace.stowedLayouts,
        ],
      };
    }
    state = {
      ...state,
      workspace,
      workspaceVersion: (state.workspaceVersion + 1) as ShellBootstrap["workspaceVersion"],
    };
    return { kind: "workspace-replaced", workspace, version: state.workspaceVersion };
  });
  const client: ShellClient = { bootstrap, execute };
  return {
    client,
    execute,
    bootstrap,
    read: () => state,
    write: (next: typeof initial) => {
      state = next;
    },
  };
}

type PaneNode = Extract<WorkspaceLayoutNode, { kind: "pane" }>;

function firstPane(layout: WorkspaceLayoutNode): PaneNode {
  return layout.kind === "pane" ? layout : firstPane(layout.first);
}

function panes(layout: WorkspaceLayoutNode): Array<PaneNode> {
  return layout.kind === "pane" ? [layout] : [...panes(layout.first), ...panes(layout.second)];
}

/**
 * A sidebar drag or drop mints a fresh surface object every time, exactly like
 * the production drag source; the workspace deduplicates by surface identity,
 * never by object or tab id.
 */
function mintedCheckoutThreadSurface(threadId: ThreadId, title: string): WorkspaceTab {
  return {
    kind: "thread",
    id: decodeWorkspaceTabId(crypto.randomUUID()),
    mode: "code",
    threadId,
    title,
  };
}

async function readyBoundCodeShell(
  id = windowId,
  options?: {
    readonly openDockBrowser?: (input: {
      readonly threadId: string;
      readonly offered: boolean;
    }) => boolean;
  },
) {
  const initial = checkoutThreadBootstrap();
  const server = statefulClient({
    ...initial,
    workspace: {
      ...initial.workspace,
      windowId: id,
      contextByMode: {
        ...initial.workspace.contextByMode,
        code: {
          ...initial.workspace.contextByMode.code,
          projectId: decodeProjectId("00000000-0000-4000-8000-000000000896"),
          boundRoot: "/repo",
        },
      },
    },
  });
  const threadId = decodeThreadId("00000000-0000-4000-8000-000000000895");
  const { result } = renderHook(() =>
    useShellController({
      client: server.client,
      ...(options?.openDockBrowser === undefined
        ? {}
        : { openDockBrowser: options.openDockBrowser }),
      serverUrl: "http://127.0.0.1:13773",
      windowId: id,
    }),
  );
  await waitFor(() => expect(result.current.status).toBe("ready"));
  await act(async () => result.current.openThread("code", { id: threadId, title: "Browser QA" }));
  return { result, server, threadId };
}

describe("useShellController", () => {
  it("does not mistake an equal id on another computer for a refused open", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const target = {
      id: decodeThreadId("00000000-0000-4000-8000-000000000824"),
      title: "Thread",
    };
    await act(async () => {
      expect(await result.current.openThread("work", target, decodeHostId("local"))).toBe(true);
    });
    server.execute.mockRejectedValueOnce({
      category: "invalid",
      message: "This computer is unavailable.",
    });
    await act(async () => {
      expect(await result.current.openThread("work", target, decodeHostId("host-b"))).toBe(false);
    });
    expect(result.current.errorMessage).toBe("This computer is unavailable.");
  });

  it("opens a shared thread identity in its saved workspace and never forwards other record fields", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const saved = {
      id: decodeThreadId("00000000-0000-4000-8000-000000000823"),
      title: "Same title",
      modelId: "private-model",
    };
    for (const [mode, kind] of [
      ["chat", "thread"],
      ["work", "thread"],
      ["code", "thread"],
    ] as const) {
      await act(async () => {
        expect(await result.current.openThread(mode, saved)).toBe(true);
      });
      const workspace = result.current.workspace!;
      expect(workspace.activeMode).toBe(mode);
      const selected = panes(workspace.layouts[mode]).find(
        (pane) => pane.paneId === workspace.activePaneIds[mode],
      );
      expect(selected?.surface).toEqual({
        kind,
        mode,
        id: expect.any(String),
        threadId: saved.id,
        title: saved.title,
      });
    }
  });

  it("switches to Chat and reuses the pane already showing a repeated thread selection", async () => {
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000898");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("chat", { id: threadId, title: "Planning" }));
    await act(async () => result.current.openThread("chat", { id: threadId, title: "Planning" }));

    expect(result.current.workspace?.activeMode).toBe("chat");
    const threadPanes = panes(result.current.workspace!.layouts.chat).filter(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === threadId,
    );
    expect(threadPanes).toHaveLength(1);
    expect(String(result.current.workspace!.activePaneIds.chat)).toBe(
      String(threadPanes[0]!.paneId),
    );
    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({ kind: "open-surface", mode: "chat" }),
      }),
    );
  });

  it("reports failure when opening a text thread cannot be committed", async () => {
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000897");
    const client: ShellClient = {
      bootstrap: vi.fn(async () => initialBootstrap()),
      execute: vi.fn(async () => {
        throw { category: "invalid", message: "Workspace persistence failed." };
      }),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let opened!: boolean;
    await act(async () => {
      opened = await result.current.openThread("chat", { id: threadId, title: "Planning" });
    });

    expect(opened).toBe(false);
    expect(result.current.workspace?.activeMode).toBe("chat");
    expect(result.current.errorMessage).toBe("Workspace persistence failed.");
  });

  it("switches to the no-Project Chat context for an unfiled thread", async () => {
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const initial = initialBootstrap();
    const server = statefulClient({
      ...initial,
      workspace: {
        ...initial.workspace,
        contextByMode: {
          ...initial.workspace.contextByMode,
          chat: {
            ...initial.workspace.contextByMode.chat,
            projectId,
          },
        },
      },
    });
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000897");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openThread("chat", { id: threadId, title: "Unfiled notes" }),
    );

    expect(server.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "apply-workspace-operation",
        operation: expect.objectContaining({
          kind: "switch-project-surface",
          mode: "chat",
          surface: expect.objectContaining({ kind: "thread", threadId }),
        }),
      }),
    );

    const projectThreadId = decodeThreadId("00000000-0000-4000-8000-000000000898");
    await act(async () =>
      result.current.openThread("chat", { id: projectThreadId, title: "Project notes", projectId }),
    );
    expect(server.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "apply-workspace-operation",
        operation: expect.objectContaining({
          kind: "switch-project-surface",
          mode: "chat",
          surface: expect.objectContaining({ kind: "thread", threadId: projectThreadId }),
        }),
      }),
    );
  });

  it("opens a folderless draft without a Project when the active Chat context has one", async () => {
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000898");
    const initial = initialBootstrap();
    const server = statefulClient({
      ...initial,
      workspace: {
        ...initial.workspace,
        activeMode: "chat",
        contextByMode: {
          ...initial.workspace.contextByMode,
          chat: { ...initial.workspace.contextByMode.chat, projectId },
        },
      },
    });
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openDraftThread("chat", undefined, { unfiled: true }));

    expect(result.current.workspace?.contextByMode.chat.projectId).toBeNull();
    expect(result.current.announcement).toBe("New thread draft opened without a Project.");
  });

  it("opens one mode-matched Project surface and reuses its pane on repeat selection", async () => {
    const server = statefulClient();
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openProject(projectId, "code", "Octant"));
    await act(async () => result.current.openProject(projectId, "code", "Octant"));

    const projectPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "project" && pane.surface.projectId === projectId,
    );
    expect(projectPanes).toHaveLength(1);
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(
      String(projectPanes[0]!.paneId),
    );
    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({ kind: "open-surface", mode: "code" }),
      }),
    );
  });

  it("starts a task in another Project by moving the window there, not by refusing", async () => {
    const currentProjectId = decodeProjectId("00000000-0000-4000-8000-000000000896");
    const nextProjectId = decodeProjectId("00000000-0000-4000-8000-000000000897");
    const initial = checkoutThreadBootstrap();
    const bootstrap: ShellBootstrap = {
      ...initial,
      workspace: {
        ...initial.workspace,
        contextByMode: {
          ...initial.workspace.contextByMode,
          code: {
            ...initial.workspace.contextByMode.code,
            projectId: currentProjectId,
            boundRoot: "/current",
          },
        },
      },
    };
    const execute = vi.fn(async (command: ShellCommand): Promise<ShellCommandResult> => {
      // Opening an existing thread from another Project already moves the
      // window there. A new task in that Project was the one path that asked
      // for a new window instead, which is not a choice the person made.
      expect(command).toMatchObject({
        kind: "apply-workspace-operation",
        operation: {
          kind: "switch-project-surface",
          mode: "code",
          surface: { kind: "draft-thread", projectId: nextProjectId },
        },
      });
      const pane = firstPane(bootstrap.workspace.layouts.code);
      const operation =
        command.kind === "apply-workspace-operation" ? command.operation : undefined;
      if (operation === undefined || operation.kind !== "switch-project-surface") {
        throw new Error("expected Project switch");
      }
      return {
        kind: "workspace-replaced",
        workspace: {
          ...bootstrap.workspace,
          contextByMode: {
            ...bootstrap.workspace.contextByMode,
            code: {
              ...bootstrap.workspace.contextByMode.code,
              projectId: nextProjectId,
              boundRoot: "/next",
            },
          },
          layouts: {
            ...bootstrap.workspace.layouts,
            code: { ...pane, surface: operation.surface },
          },
        },
        version: 1 as ShellBootstrap["workspaceVersion"],
      };
    });
    const client: ShellClient = { bootstrap: vi.fn(async () => bootstrap), execute };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openDraftThread("code", nextProjectId));

    expect(result.current.workspace?.contextByMode.code.projectId).toBe(nextProjectId);
    expect(result.current.crossContextOffer).toBeUndefined();
  });

  it("switches a bound window to another Project instead of offering a new window", async () => {
    const currentProjectId = decodeProjectId("00000000-0000-4000-8000-000000000898");
    const nextProjectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const initial = checkoutThreadBootstrap();
    const bootstrap: ShellBootstrap = {
      ...initial,
      workspace: {
        ...initial.workspace,
        contextByMode: {
          ...initial.workspace.contextByMode,
          code: {
            ...initial.workspace.contextByMode.code,
            projectId: currentProjectId,
            boundRoot: "/current",
          },
        },
      },
    };
    const execute = vi.fn(async (command: ShellCommand): Promise<ShellCommandResult> => {
      expect(command).toMatchObject({
        kind: "apply-workspace-operation",
        operation: {
          kind: "switch-project-surface",
          mode: "code",
          surface: { kind: "project", projectId: nextProjectId },
        },
      });
      const operation =
        command.kind === "apply-workspace-operation" ? command.operation : undefined;
      if (operation === undefined || operation.kind !== "switch-project-surface") {
        throw new Error("expected Project switch");
      }
      const pane = firstPane(bootstrap.workspace.layouts.code);
      return {
        kind: "workspace-replaced",
        workspace: {
          ...bootstrap.workspace,
          contextByMode: {
            ...bootstrap.workspace.contextByMode,
            code: {
              ...bootstrap.workspace.contextByMode.code,
              projectId: nextProjectId,
              boundRoot: "/next",
            },
          },
          layouts: {
            ...bootstrap.workspace.layouts,
            code: { ...pane, surface: operation.surface },
          },
        },
        version: 1 as ShellBootstrap["workspaceVersion"],
      };
    });
    const client: ShellClient = { bootstrap: vi.fn(async () => bootstrap), execute };
    const { result } = renderHook(() =>
      useShellController({
        client,
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openProject(nextProjectId, "code", "Next Project"));

    expect(result.current.workspace?.contextByMode.code.projectId).toBe(nextProjectId);
    expect(result.current.crossContextOffer).toBeUndefined();
    expect(execute).toHaveBeenCalledOnce();
  });

  it("opens Side Chat about the pane's visible thread in that same pane", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000895");

    await act(async () =>
      result.current.openThread("code", { id: threadId, title: "Release notes" }),
    );
    const threadPane = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.openSurface("side-chat"));

    const sideChatPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "side-chat",
    );
    expect(sideChatPanes).toHaveLength(1);
    expect(String(sideChatPanes[0]!.paneId)).toBe(String(threadPane.paneId));
    expect(sideChatPanes[0]!.surface).toMatchObject({
      sourceThreadId: String(threadId),
      title: "Side Chat about Release notes",
    });
  });

  it("refuses Side Chat when the pane shows no thread to ask about", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openSurface("side-chat"));

    expect(
      panes(result.current.workspace!.layouts.code).filter(
        (pane) => pane.surface.kind === "side-chat",
      ),
    ).toEqual([]);
    expect(result.current.errorMessage).toBe("This surface is not available here.");
  });

  it("records the sidecar identity on a Side Chat surface opened from the launcher", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000895");
    const sidecar = decodeSideChatSidecar({
      sourceThreadId: String(threadId),
      sourceMode: "code",
      sidecarThreadId: "00000000-0000-4000-8000-000000000201",
      title: "Side Chat about Release notes",
      createdAt: "2026-08-14T10:00:00.000Z",
    });

    await act(async () =>
      result.current.openThread("code", { id: threadId, title: "Release notes" }),
    );
    await act(async () => result.current.openSurface("side-chat"));
    const opened = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "side-chat",
    );
    expect(opened[0]!.surface).toMatchObject({ sourceThreadId: String(threadId) });
    expect(opened[0]!.surface).not.toHaveProperty("sidecarThreadId");

    await act(async () => result.current.openSideChat(sidecar));

    const sideChatPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "side-chat",
    );
    expect(sideChatPanes).toHaveLength(1);
    expect(sideChatPanes[0]!.surface).toMatchObject({
      sourceThreadId: String(threadId),
      sidecarThreadId: "00000000-0000-4000-8000-000000000201",
    });
  });

  it("opens the Side Chat surface a host-resolved sidecar names", async () => {
    const server = statefulClient(folderThreadBootstrap());
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const sidecar = decodeSideChatSidecar({
      sourceThreadId: "00000000-0000-4000-8000-000000000895",
      sourceMode: "work",
      sidecarThreadId: "00000000-0000-4000-8000-000000000201",
      title: "Side Chat about Release notes",
      createdAt: "2026-08-14T10:00:00.000Z",
    });

    await act(async () => result.current.openSideChat(sidecar));
    await act(async () => result.current.openSideChat(sidecar));

    const sideChatPanes = panes(result.current.workspace!.layouts.work).filter(
      (pane) => pane.surface.kind === "side-chat",
    );
    expect(sideChatPanes).toHaveLength(1);
    expect(sideChatPanes[0]!.surface).toMatchObject({
      mode: "work",
      sourceThreadId: "00000000-0000-4000-8000-000000000895",
      sidecarThreadId: "00000000-0000-4000-8000-000000000201",
    });
  });

  it("routes every Local servers Open through one Browser pane, keeping the newest context", async () => {
    // With one surface per pane, a second classified local server takes over
    // the Browser pane rather than opening beside the first; only the same
    // context reopened reuses the committed surface.
    const initial = checkoutThreadBootstrap();
    const server = statefulClient({
      ...initial,
      workspace: {
        ...initial.workspace,
        contextByMode: {
          ...initial.workspace.contextByMode,
          code: {
            ...initial.workspace.contextByMode.code,
            projectId: decodeProjectId("00000000-0000-4000-8000-000000000896"),
            boundRoot: "/repo",
          },
        },
      },
    });
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () =>
      result.current.openThread("code", {
        id: decodeThreadId("00000000-0000-4000-8000-000000000895"),
        title: "Local servers owner",
      }),
    );

    const first = "60000000-0000-4000-8000-000000000001" as never;
    const second = "60000000-0000-4000-8000-000000000002" as never;
    const adopted: boolean[] = [];
    await act(async () => {
      adopted.push(await result.current.openSurface("browser", undefined, first));
    });
    await act(async () => {
      adopted.push(await result.current.openSurface("browser", undefined, second));
    });
    // The same context reopened is still the same surface.
    await act(async () => {
      adopted.push(await result.current.openSurface("browser", undefined, second));
    });

    // Each Open is told, from the committed workspace at that moment, that its
    // context had a pane — and so a close path.
    expect(adopted).toEqual([true, true, true]);

    const browserPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "browser",
    );
    expect(browserPanes).toHaveLength(1);
    expect((browserPanes[0]!.surface as { contextId?: string }).contextId).toBe(second);
  });

  it("reports a Local servers Open whose Browser surface could not be committed", async () => {
    // A rejected workspace mutation is recovered rather than thrown, so the
    // caller that minted the context has only this answer to go on: reporting
    // success here would strand the context with no pane to close it.
    const initial = checkoutThreadBootstrap();
    const server = statefulClient({
      ...initial,
      workspace: {
        ...initial.workspace,
        contextByMode: {
          ...initial.workspace.contextByMode,
          code: {
            ...initial.workspace.contextByMode.code,
            projectId: decodeProjectId("00000000-0000-4000-8000-000000000896"),
            boundRoot: "/repo",
          },
        },
      },
    });
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () =>
      result.current.openThread("code", {
        id: decodeThreadId("00000000-0000-4000-8000-000000000895"),
        title: "Local servers owner",
      }),
    );

    server.execute.mockImplementationOnce(async () => {
      throw { category: "invalid", message: "Workspace persistence failed." };
    });
    let adopted!: boolean;
    await act(async () => {
      adopted = await result.current.openSurface(
        "browser",
        undefined,
        "60000000-0000-4000-8000-000000000001" as never,
      );
    });

    expect(adopted).toBe(false);
    expect(
      panes(result.current.workspace!.layouts.code).filter(
        (pane) => pane.surface.kind === "browser",
      ),
    ).toHaveLength(0);
  });

  it("activates the existing Browser pane instead of creating duplicates", async () => {
    const initial = checkoutThreadBootstrap();
    const server = statefulClient({
      ...initial,
      workspace: {
        ...initial.workspace,
        contextByMode: {
          ...initial.workspace.contextByMode,
          code: {
            ...initial.workspace.contextByMode.code,
            projectId: decodeProjectId("00000000-0000-4000-8000-000000000896"),
            boundRoot: "/repo",
          },
        },
      },
    });
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000895");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("code", { id: threadId, title: "Browser QA" }));
    await act(async () => result.current.openSurface("browser"));
    await act(async () => result.current.openSurface("browser"));

    const browserPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "browser",
    );
    expect(browserPanes).toHaveLength(1);
    // The surface stays bound to the thread that owned the pane it replaced.
    expect(browserPanes[0]!.surface).toMatchObject({ kind: "browser", threadId });
    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({ kind: "open-surface", mode: "code" }),
      }),
    );
  });

  it("opens the thread Browser surface the first time a session is announced", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const paneId = firstPane(result.current.workspace!.layouts.code).paneId;

    await act(async () =>
      result.current.revealBrowserActivity({
        paneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );

    const browserPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "browser",
    );
    expect(browserPanes).toHaveLength(1);
    expect(browserPanes[0]!.surface).toMatchObject({ kind: "browser", threadId });
  });

  it("offers an announced session to the dock before opening a pane", async () => {
    const openDockBrowser = vi.fn(() => true);
    const { result, server, threadId } = await readyBoundCodeShell(windowId, { openDockBrowser });
    const paneId = firstPane(result.current.workspace!.layouts.code).paneId;
    const executeCalls = server.execute.mock.calls.length;

    await act(async () =>
      result.current.revealBrowserActivity({
        paneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );

    // The offer names its sessions, so the dock can tell a page it already
    // shows from an agent's new one.
    expect(openDockBrowser).toHaveBeenCalledWith({
      threadId: String(threadId),
      offered: true,
      sessionIds: ["30000000-0000-4000-8000-000000000001"],
    });
    expect(server.execute.mock.calls.length).toBe(executeCalls);
    expect(
      panes(result.current.workspace!.layouts.code).filter(
        (pane) => pane.surface.kind === "browser",
      ),
    ).toHaveLength(0);
  });

  it("opens a pane when the dock declines the announced session", async () => {
    const openDockBrowser = vi.fn(() => false);
    const { result, threadId } = await readyBoundCodeShell(windowId, { openDockBrowser });
    const paneId = firstPane(result.current.workspace!.layouts.code).paneId;

    await act(async () =>
      result.current.revealBrowserActivity({
        paneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );

    // The offer names its sessions, so the dock can tell a page it already
    // shows from an agent's new one.
    expect(openDockBrowser).toHaveBeenCalledWith({
      threadId: String(threadId),
      offered: true,
      sessionIds: ["30000000-0000-4000-8000-000000000001"],
    });
    const browserPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "browser",
    );
    expect(browserPanes).toHaveLength(1);
    expect(browserPanes[0]!.surface).toMatchObject({ kind: "browser", threadId });
  });

  it("does not reopen the same Browser session after another announcement", async () => {
    const { result, server, threadId } = await readyBoundCodeShell();
    const paneId = firstPane(result.current.workspace!.layouts.code).paneId;
    const sessionIds = ["30000000-0000-4000-8000-000000000001"];

    await act(async () =>
      result.current.revealBrowserActivity({ paneId, threadId: String(threadId), sessionIds }),
    );
    const executeCalls = server.execute.mock.calls.length;
    await act(async () =>
      result.current.revealBrowserActivity({ paneId, threadId: String(threadId), sessionIds }),
    );

    expect(server.execute.mock.calls.length).toBe(executeCalls);
    expect(
      panes(result.current.workspace!.layouts.code).filter(
        (pane) => pane.surface.kind === "browser",
      ),
    ).toHaveLength(1);
  });

  it("opens the thread Browser again when the person asks for it, even for an announced session", async () => {
    const openDockBrowser = vi.fn(() => true);
    const { result, threadId } = await readyBoundCodeShell(windowId, { openDockBrowser });
    const paneId = firstPane(result.current.workspace!.layouts.code).paneId;
    const sessionIds = ["30000000-0000-4000-8000-000000000001"];

    await act(async () =>
      result.current.revealBrowserActivity({ paneId, threadId: String(threadId), sessionIds }),
    );
    await act(async () =>
      result.current.revealBrowserActivity({ paneId, threadId: String(threadId), sessionIds }),
    );
    expect(openDockBrowser).toHaveBeenCalledOnce();

    await act(async () => result.current.openThreadBrowser({ paneId, threadId: String(threadId) }));
    expect(openDockBrowser).toHaveBeenCalledTimes(2);
    // What the person asked for (or the sign-in hand-over) is not an offer, so
    // the dock restores a minimised Browser for it.
    expect(openDockBrowser).toHaveBeenLastCalledWith({
      threadId: String(threadId),
      offered: false,
    });
  });

  it("does not reopen the same session after the thread returns to the pane", async () => {
    const { result, server, threadId } = await readyBoundCodeShell();
    const paneId = firstPane(result.current.workspace!.layouts.code).paneId;
    const sessionIds = ["30000000-0000-4000-8000-000000000001"];

    await act(async () =>
      result.current.revealBrowserActivity({ paneId, threadId: String(threadId), sessionIds }),
    );
    await act(async () => result.current.openThread("code", { id: threadId, title: "Browser QA" }));
    expect(
      panes(result.current.workspace!.layouts.code).some((pane) => pane.surface.kind === "thread"),
    ).toBe(true);

    const executeCalls = server.execute.mock.calls.length;
    await act(async () =>
      result.current.revealBrowserActivity({ paneId, threadId: String(threadId), sessionIds }),
    );

    expect(server.execute.mock.calls.length).toBe(executeCalls);
    expect(
      panes(result.current.workspace!.layouts.code).filter(
        (pane) => pane.surface.kind === "browser",
      ),
    ).toHaveLength(0);
  });

  it("surfaces a later Browser session after the previous pane is gone", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const paneId = firstPane(result.current.workspace!.layouts.code).paneId;

    await act(async () =>
      result.current.revealBrowserActivity({
        paneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );
    await act(async () => result.current.openThread("code", { id: threadId, title: "Browser QA" }));
    await act(async () =>
      result.current.revealBrowserActivity({
        paneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000002"],
      }),
    );

    const browserPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "browser",
    );
    expect(browserPanes).toHaveLength(1);
    expect(browserPanes[0]!.surface).toMatchObject({ kind: "browser", threadId });
  });

  it("does not duplicate an already-present Browser surface or steal another pane", async () => {
    const { result, server, threadId } = await readyBoundCodeShell();
    await act(async () => result.current.openSurface("browser"));
    const browserPane = panes(result.current.workspace!.layouts.code).find(
      (pane) => pane.surface.kind === "browser",
    );
    expect(browserPane).toBeDefined();
    const executeCalls = server.execute.mock.calls.length;

    await act(async () =>
      result.current.revealBrowserActivity({
        paneId: browserPane!.paneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );

    expect(server.execute.mock.calls.length).toBe(executeCalls);
    expect(
      panes(result.current.workspace!.layouts.code).filter(
        (pane) => pane.surface.kind === "browser",
      ),
    ).toHaveLength(1);
  });

  it("opens a subagent beside its thread, keeping the thread in view, and reuses that pane for the next", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const parentThreadId = decodeAgentRunParentThreadId(String(threadId));
    await act(async () =>
      result.current.openAgentRun({
        mode: "code",
        title: "Find the flaky test",
        parentThreadId,
        runId: decodeAgentRunId("22222222-2222-4222-8222-222222222221"),
      }),
    );
    await act(async () =>
      result.current.openAgentRun({
        mode: "code",
        title: "Read the changelog",
        parentThreadId,
        runId: decodeAgentRunId("22222222-2222-4222-8222-222222222222"),
      }),
    );

    const shown = panes(result.current.workspace!.layouts.code).map((pane) => pane.surface);
    expect(shown.filter((surface) => surface.kind === "thread")).toMatchObject([{ threadId }]);
    expect(shown.filter((surface) => surface.kind === "agent-run")).toMatchObject([
      { title: "Read the changelog", parentThreadId },
    ]);
  });

  it("leaves a second thread's pane alone when the first thread's Browser appears", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000896");
    await act(async () =>
      result.current.pinInPane(mintedCheckoutThreadSurface(secondThreadId, "Second")),
    );
    const firstPaneId = panes(result.current.workspace!.layouts.code).find(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === threadId,
    )?.paneId;
    const secondPaneId = panes(result.current.workspace!.layouts.code).find(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === secondThreadId,
    )?.paneId;
    if (firstPaneId === undefined || secondPaneId === undefined) {
      throw new Error("expected both thread panes");
    }

    await act(async () =>
      result.current.revealBrowserActivity({
        paneId: firstPaneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );

    const layoutPanes = panes(result.current.workspace!.layouts.code);
    expect(
      layoutPanes.some(
        (pane) =>
          pane.surface.kind === "browser" && String(pane.surface.threadId) === String(threadId),
      ),
    ).toBe(true);
    expect(
      layoutPanes.some(
        (pane) => pane.surface.kind === "thread" && pane.surface.threadId === secondThreadId,
      ),
    ).toBe(true);
  });

  it("still surfaces the second thread after the first thread's session was announced", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000896");
    const firstPaneId = firstPane(result.current.workspace!.layouts.code).paneId;

    await act(async () =>
      result.current.revealBrowserActivity({
        paneId: firstPaneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );
    await act(async () =>
      result.current.openThread("code", { id: secondThreadId, title: "Second" }),
    );
    const secondPaneId = firstPane(result.current.workspace!.layouts.code).paneId;
    await act(async () =>
      result.current.revealBrowserActivity({
        paneId: secondPaneId,
        threadId: String(secondThreadId),
        sessionIds: ["30000000-0000-4000-8000-000000000099"],
      }),
    );

    expect(
      panes(result.current.workspace!.layouts.code).some(
        (pane) =>
          pane.surface.kind === "browser" &&
          String(pane.surface.threadId) === String(secondThreadId),
      ),
    ).toBe(true);
  });

  it("does not reopen the same session after a mode change and return", async () => {
    const { result, server, threadId } = await readyBoundCodeShell();
    const paneId = firstPane(result.current.workspace!.layouts.code).paneId;
    const sessionIds = ["30000000-0000-4000-8000-000000000001"];

    await act(async () =>
      result.current.revealBrowserActivity({ paneId, threadId: String(threadId), sessionIds }),
    );
    await act(async () => result.current.setMode("work"));
    await act(async () => result.current.setMode("code"));
    const executeCalls = server.execute.mock.calls.length;
    await act(async () =>
      result.current.revealBrowserActivity({ paneId, threadId: String(threadId), sessionIds }),
    );

    expect(server.execute.mock.calls.length).toBe(executeCalls);
  });

  it("opens the folder thread Browser surface for a first session", async () => {
    const bootstrap = folderThreadBootstrap();
    const server = statefulClient({
      ...bootstrap,
      workspace: {
        ...bootstrap.workspace,
        contextByMode: {
          ...bootstrap.workspace.contextByMode,
          work: {
            ...bootstrap.workspace.contextByMode.work,
            projectId: decodeProjectId("00000000-0000-4000-8000-000000000896"),
            boundRoot: "/folder",
          },
        },
      },
    });
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000894");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => result.current.openThread("work", { id: threadId, title: "Research" }));
    const paneId = firstPane(result.current.workspace!.layouts.work).paneId;

    await act(async () =>
      result.current.revealBrowserActivity({
        paneId,
        threadId: String(threadId),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );

    expect(
      panes(result.current.workspace!.layouts.work).some(
        (pane) =>
          pane.surface.kind === "browser" && String(pane.surface.threadId) === String(threadId),
      ),
    ).toBe(true);
  });

  it("does not leak a session announcement into another window", async () => {
    const first = await readyBoundCodeShell();
    const second = await readyBoundCodeShell(
      decodeWindowId("00000000-0000-4000-8000-000000000602"),
    );
    const sessionIds = ["30000000-0000-4000-8000-000000000001"];
    const firstPaneId = firstPane(first.result.current.workspace!.layouts.code).paneId;
    const secondPaneId = firstPane(second.result.current.workspace!.layouts.code).paneId;

    await act(async () =>
      first.result.current.revealBrowserActivity({
        paneId: firstPaneId,
        threadId: String(first.threadId),
        sessionIds,
      }),
    );
    await act(async () =>
      second.result.current.revealBrowserActivity({
        paneId: secondPaneId,
        threadId: String(second.threadId),
        sessionIds,
      }),
    );

    expect(
      panes(first.result.current.workspace!.layouts.code).filter(
        (pane) => pane.surface.kind === "browser",
      ),
    ).toHaveLength(1);
    expect(
      panes(second.result.current.workspace!.layouts.code).filter(
        (pane) => pane.surface.kind === "browser",
      ),
    ).toHaveLength(1);
  });

  it("gives split Terminals unique titles without changing their thread", async () => {
    const initial = checkoutThreadBootstrap();
    const server = statefulClient({
      ...initial,
      workspace: {
        ...initial.workspace,
        contextByMode: {
          ...initial.workspace.contextByMode,
          code: {
            ...initial.workspace.contextByMode.code,
            projectId: decodeProjectId("00000000-0000-4000-8000-000000000896"),
            boundRoot: "/repo",
          },
        },
      },
    });
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000895");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openThread("code", { id: threadId, title: "Terminal QA" }),
    );
    const sourcePane = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.openSurfaceInSplit("terminal", sourcePane.paneId));
    await act(async () => result.current.openSurfaceInSplit("terminal", sourcePane.paneId));

    const terminalPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "code-terminal",
    );
    expect(terminalPanes.map((pane) => pane.surface.title).sort()).toEqual([
      "Terminal",
      "Terminal 2",
    ]);
    expect(
      terminalPanes.map((pane) =>
        pane.surface.kind === "code-terminal" ? pane.surface.threadId : undefined,
      ),
    ).toEqual([threadId, threadId]);
    expect(
      terminalPanes.every(
        (pane) => pane.surface.kind === "code-terminal" && pane.surface.terminalId !== undefined,
      ),
    ).toBe(true);
    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({ kind: "split-pane", mode: "code" }),
      }),
    );
  });

  it("splits a Browser pane bound to the context a link open created", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const sourcePane = firstPane(result.current.workspace!.layouts.code);
    const contextId = "60000000-0000-4000-8000-000000000001" as never;

    let adopted!: boolean;
    await act(async () => {
      adopted = await result.current.openSurfaceInSplit("browser", sourcePane.paneId, contextId);
    });

    expect(adopted).toBe(true);
    const browserPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "browser",
    );
    expect(browserPanes).toHaveLength(1);
    expect(browserPanes[0]!.surface).toMatchObject({
      kind: "browser",
      threadId,
      contextId,
    });
  });

  it("binds a split Browser pane to the explicit context owner thread when given", async () => {
    const { result } = await readyBoundCodeShell();
    const sourcePane = firstPane(result.current.workspace!.layouts.code);
    const contextId = "60000000-0000-4000-8000-000000000002" as never;
    const ownerThreadId = "20000000-0000-4000-8000-000000000099" as never;

    let adopted!: boolean;
    await act(async () => {
      adopted = await result.current.openSurfaceInSplit(
        "browser",
        sourcePane.paneId,
        contextId,
        ownerThreadId,
      );
    });

    expect(adopted).toBe(true);
    const browserPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "browser",
    );
    expect(browserPanes).toHaveLength(1);
    expect(browserPanes[0]?.surface).toMatchObject({
      kind: "browser",
      threadId: ownerThreadId,
      contextId,
    });
  });

  it("offers a real Project window when a thread selection crosses workspace authority", async () => {
    const currentProjectId = decodeProjectId("00000000-0000-4000-8000-000000000898");
    const nextProjectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const base = checkoutThreadBootstrap();
    const bootstrap: ShellBootstrap = {
      ...base,
      workspace: {
        ...base.workspace,
        contextByMode: {
          ...base.workspace.contextByMode,
          code: {
            ...base.workspace.contextByMode.code,
            projectId: currentProjectId,
            boundRoot: "/current",
          },
        },
      },
    };
    const client: ShellClient = {
      bootstrap: vi.fn(async () => bootstrap),
      execute: vi.fn(async () => {
        throw {
          category: "cross-context",
          message:
            "This surface belongs to a different Project. Open it in a new window to keep its authority.",
        };
      }),
    };
    const openInNewWindow = vi.fn(async () => undefined);
    const { result } = renderHook(() =>
      useShellController({
        client,
        nativeHost: { resetBounds: vi.fn(), openInNewWindow },
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openThread("code", {
        id: decodeThreadId("00000000-0000-4000-8000-000000000897"),
        title: "Terminal QA",
        projectId: nextProjectId,
      }),
    );

    await waitFor(() =>
      expect(result.current.crossContextOffer).toMatchObject({
        newWindowProjectId: nextProjectId,
      }),
    );
    expect(result.current.canOpenCrossContextInNewWindow).toBe(true);

    await act(async () => result.current.openCrossContextInNewWindow());

    expect(openInNewWindow).toHaveBeenCalledWith({
      kind: "project-thread",
      projectId: nextProjectId,
      mode: "code",
      threadId: "00000000-0000-4000-8000-000000000897",
    });
    expect(result.current.crossContextOffer).toBeUndefined();
  });

  it("reports a refused draft binding and offers its Project in another window", async () => {
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000897");
    const bootstrap = checkoutThreadBootstrap();
    const client: ShellClient = {
      bootstrap: vi.fn(async () => bootstrap),
      execute: vi.fn(async () => {
        throw { category: "cross-context", message: "This Project needs another window." };
      }),
    };
    const openInNewWindow = vi.fn(async () => undefined);
    const { result } = renderHook(() =>
      useShellController({
        client,
        nativeHost: { resetBounds: vi.fn(), openInNewWindow },
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      expect(await result.current.openDraftThread("code", projectId)).toBe(false);
    });
    expect(result.current.workspace).toEqual(bootstrap.workspace);
    expect(result.current.canOpenCrossContextInNewWindow).toBe(true);
    await act(async () => result.current.openCrossContextInNewWindow());
    expect(openInNewWindow).toHaveBeenCalledWith({ kind: "project", projectId });
  });

  it("lets a Project-scoped draft take over the pane the generic draft occupied", async () => {
    // Open replaces: drafts for different Projects are different surfaces, and
    // the newer one lands in the pane the person is working in rather than
    // spawning a second view.
    const server = statefulClient();
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000897");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openDraftThread("code"));
    expect(result.current.announcement).toBe("New thread draft opened.");
    await act(async () => result.current.openDraftThread("code", projectId));

    const draftPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "draft-thread",
    );
    expect(draftPanes).toHaveLength(1);
    expect(draftPanes[0]!.surface).toMatchObject({ kind: "draft-thread", mode: "code", projectId });
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(
      String(draftPanes[0]!.paneId),
    );
  });

  it("gives a new task the whole window when it is started from a split", async () => {
    const { result } = await readyBoundCodeShell();
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000894");
    await act(async () =>
      result.current.pinInPane(mintedCheckoutThreadSurface(secondThreadId, "Second")),
    );
    expect(panes(result.current.workspace!.layouts.code)).toHaveLength(2);

    await act(async () => result.current.openDraftThread("code"));

    const shown = panes(result.current.workspace!.layouts.code);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.surface).toMatchObject({ kind: "draft-thread", mode: "code" });
    expect(result.current.announcement).toBe("New thread draft opened.");
  });

  it("rebinds the draft's pane when the thread minted from it opens", async () => {
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000893");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openDraftThread("code"));
    const draftPane = firstPane(result.current.workspace!.layouts.code);
    expect(draftPane.surface.kind).toBe("draft-thread");

    await act(async () =>
      result.current.openThread("code", { id: threadId, title: "Minted thread" }),
    );

    const allPanes = panes(result.current.workspace!.layouts.code);
    expect(allPanes).toHaveLength(1);
    expect(String(allPanes[0]!.paneId)).toBe(String(draftPane.paneId));
    expect(allPanes[0]!.surface).toMatchObject({ kind: "thread", threadId });
    expect(allPanes.filter((pane) => pane.surface.kind === "draft-thread")).toEqual([]);
  });

  it.each(["work", "code"] as const)(
    "preserves the binding when reopening a preview through %s",
    async (mode) => {
      const projectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
      const base = mode === "code" ? checkoutThreadBootstrap() : folderThreadBootstrap();
      const checkoutThreadId =
        mode === "code" ? decodeThreadId("00000000-0000-4000-8000-000000000895") : undefined;
      const context = base.workspace.contextByMode[mode];
      const bootstrap: ShellBootstrap = {
        ...base,
        workspace: {
          ...base.workspace,
          contextByMode: {
            ...base.workspace.contextByMode,
            [mode]: { ...context, projectId, boundRoot: "/home/folder" },
          },
        },
      };
      const server = statefulClient(bootstrap);
      const targetId = decodePreviewTargetId("11111111-2222-4333-8444-555555555555");
      const { result } = renderHook(() =>
        useShellController({
          client: server.client,
          serverUrl: "http://127.0.0.1:13773",
          windowId,
        }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));

      const previewInput = {
        mode,
        ...(checkoutThreadId === undefined ? {} : { checkoutThreadId }),
        title: "report.pdf",
        targetId,
        projectId,
        hostId: decodePreviewHostId("22222222-3333-4444-8555-666666666666"),
        targetKind: "file" as const,
        opaqueRef: decodePreviewOpaqueRef("opaque-token"),
        displayName: "report.pdf",
      };
      await act(async () => result.current.openPreview(previewInput));
      await act(async () => result.current.openPreview(previewInput));

      expect(result.current.workspace?.activeMode).toBe(mode);
      const previewPanes = panes(result.current.workspace!.layouts[mode]).filter(
        (pane) => pane.surface.kind === "preview" && pane.surface.targetId === targetId,
      );
      expect(previewPanes).toHaveLength(1);
      const surface = previewPanes[0]!.surface;
      if (checkoutThreadId === undefined) expect(surface).not.toHaveProperty("checkoutThreadId");
      else expect(surface).toMatchObject({ checkoutThreadId });
      expect(surface).not.toHaveProperty("boundCodeThreadId");
      expect(String(result.current.workspace!.activePaneIds[mode])).toBe(
        String(previewPanes[0]!.paneId),
      );
      expect(server.client.execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          operation: expect.objectContaining({ kind: "open-surface", mode }),
        }),
      );
    },
  );

  it("opens one durable canvas pane per canvasId and reuses it on repeat selection", async () => {
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
    const bootstrap: ShellBootstrap = {
      ...initialBootstrap(),
      workspace: {
        ...initialBootstrap().workspace,
        activeMode: "chat",
        contextByMode: {
          ...initialBootstrap().workspace.contextByMode,
          chat: {
            ...initialBootstrap().workspace.contextByMode.chat,
            projectId,
            boundRoot: null,
          },
        },
      },
    };
    const server = statefulClient(bootstrap);
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const canvasInput = {
      mode: "chat" as const,
      title: "Quarterly summary",
      canvasId,
      projectId,
    };
    await act(async () => result.current.openCanvas(canvasInput));
    await act(async () => result.current.openCanvas(canvasInput));

    expect(result.current.workspace?.activeMode).toBe("chat");
    const canvasPanes = panes(result.current.workspace!.layouts.chat).filter(
      (pane) => pane.surface.kind === "canvas" && pane.surface.canvasId === canvasId,
    );
    expect(canvasPanes).toHaveLength(1);
    expect(canvasPanes[0]!.surface).toMatchObject({
      kind: "canvas",
      title: "Quarterly summary",
      canvasId,
      projectId,
    });
    expect(String(result.current.workspace!.activePaneIds.chat)).toBe(
      String(canvasPanes[0]!.paneId),
    );
  });

  it("closes a canvas pane and restores canvas identity after bootstrap reload", async () => {
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
    const bootstrap: ShellBootstrap = {
      ...initialBootstrap(),
      workspace: {
        ...initialBootstrap().workspace,
        activeMode: "chat",
        contextByMode: {
          ...initialBootstrap().workspace.contextByMode,
          chat: {
            ...initialBootstrap().workspace.contextByMode.chat,
            projectId,
            boundRoot: null,
          },
        },
      },
    };
    const server = statefulClient(bootstrap);
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const canvasInput = {
      mode: "chat" as const,
      title: "Quarterly summary",
      canvasId,
      projectId,
    };
    await act(async () => result.current.openCanvas(canvasInput));
    const openedPane = firstPane(result.current.workspace!.layouts.chat);
    expect(openedPane.surface).toMatchObject({ kind: "canvas", canvasId });

    let closed!: boolean;
    await act(async () => {
      closed = await result.current.closePane(openedPane.paneId);
    });
    expect(closed).toBe(true);
    expect(
      panes(result.current.workspace!.layouts.chat).filter(
        (pane) => pane.surface.kind === "canvas",
      ),
    ).toHaveLength(0);

    await act(async () => result.current.openCanvas(canvasInput));
    expect(firstPane(result.current.workspace!.layouts.chat).surface).toMatchObject({
      kind: "canvas",
      title: "Quarterly summary",
      canvasId,
      projectId,
    });

    await act(async () => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const restoredPane = firstPane(result.current.workspace!.layouts.chat);
    expect(restoredPane.surface).toMatchObject({
      kind: "canvas",
      title: "Quarterly summary",
      canvasId,
      projectId,
    });
    expect(String(result.current.workspace!.activePaneIds.chat)).toBe(String(restoredPane.paneId));
    expect(server.client.bootstrap).toHaveBeenCalledTimes(2);
  });

  it("keeps a canvas visible by splitting before the next thread opens", async () => {
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000898");
    const bootstrap: ShellBootstrap = {
      ...initialBootstrap(),
      workspace: {
        ...initialBootstrap().workspace,
        activeMode: "chat",
        contextByMode: {
          ...initialBootstrap().workspace.contextByMode,
          chat: {
            ...initialBootstrap().workspace.contextByMode.chat,
            projectId,
            boundRoot: null,
          },
        },
      },
    };
    const server = statefulClient(bootstrap);
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openCanvas({
        mode: "chat",
        title: "Quarterly summary",
        canvasId,
        projectId,
      }),
    );
    const canvasPane = firstPane(result.current.workspace!.layouts.chat);
    await act(async () => result.current.splitPane(canvasPane.paneId, "vertical"));
    // The new pane is now the active one, so the next open lands there and the
    // canvas keeps its view instead of being replaced.
    await act(async () => result.current.openThread("chat", { id: threadId, title: "Planning" }));

    const layout = result.current.workspace!.layouts.chat;
    expect(layout.kind).toBe("split");
    const allPanes = panes(layout);
    expect(allPanes).toHaveLength(2);
    expect(
      allPanes.some((pane) => pane.surface.kind === "canvas" && pane.surface.canvasId === canvasId),
    ).toBe(true);
    expect(
      allPanes.some((pane) => pane.surface.kind === "thread" && pane.surface.threadId === threadId),
    ).toBe(true);
  });

  it("denies a cross-Project canvas drop without journaling an operation", async () => {
    const folderProjectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const checkoutProjectId = decodeProjectId("00000000-0000-4000-8000-000000000900");
    const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
    const base = folderThreadBootstrap();
    const workLayout = base.workspace.layouts.work;
    const codeLayout = base.workspace.layouts.code;
    if (workLayout.kind !== "pane" || codeLayout.kind !== "pane") {
      throw new Error("expected panes");
    }
    const canvasSurface = {
      kind: "canvas" as const,
      id: workLayout.surface.id,
      mode: "work" as const,
      title: "Quarterly summary",
      canvasId,
      projectId: folderProjectId,
    };
    const bootstrap: ShellBootstrap = {
      ...base,
      workspace: {
        ...base.workspace,
        contextByMode: {
          ...base.workspace.contextByMode,
          work: {
            ...base.workspace.contextByMode.work,
            projectId: folderProjectId,
            boundRoot: "/home/folder",
          },
          code: {
            ...base.workspace.contextByMode.code,
            projectId: checkoutProjectId,
            boundRoot: "/repo",
          },
        },
        layouts: {
          ...base.workspace.layouts,
          work: { ...workLayout, surface: canvasSurface },
        },
      },
    };
    const server = statefulClient(bootstrap);
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const executeCallsBefore = server.execute.mock.calls.length;
    await act(async () =>
      result.current.dropSurface(canvasSurface, {
        kind: "center",
        targetPaneId: codeLayout.paneId,
      }),
    );

    expect(server.execute.mock.calls.length).toBe(executeCallsBefore);
    expect(result.current.announcement).toMatch(/different Project/i);
  });

  it("denies a cross-Project preview drop without journaling an operation", async () => {
    const folderProjectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const checkoutProjectId = decodeProjectId("00000000-0000-4000-8000-000000000900");
    const base = folderThreadBootstrap();
    const workLayout = base.workspace.layouts.work;
    const codeLayout = base.workspace.layouts.code;
    if (workLayout.kind !== "pane" || codeLayout.kind !== "pane") {
      throw new Error("expected panes");
    }
    const previewSurface = {
      kind: "preview" as const,
      id: workLayout.surface.id,
      mode: "work" as const,
      title: "report.pdf",
      targetId: decodePreviewTargetId("11111111-2222-4333-8444-555555555555"),
      projectId: folderProjectId,
      hostId: decodePreviewHostId("22222222-3333-4444-8555-666666666666"),
      targetKind: "file" as const,
      opaqueRef: decodePreviewOpaqueRef("opaque-token"),
      displayName: "report.pdf",
    };
    const bootstrap: ShellBootstrap = {
      ...base,
      workspace: {
        ...base.workspace,
        contextByMode: {
          ...base.workspace.contextByMode,
          work: {
            ...base.workspace.contextByMode.work,
            projectId: folderProjectId,
            boundRoot: "/home/folder",
          },
          code: {
            ...base.workspace.contextByMode.code,
            projectId: checkoutProjectId,
            boundRoot: "/repo",
          },
        },
        layouts: {
          ...base.workspace.layouts,
          work: { ...workLayout, surface: previewSurface },
        },
      },
    };
    const server = statefulClient(bootstrap);
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const executeCallsBefore = server.execute.mock.calls.length;
    await act(async () =>
      result.current.dropSurface(previewSurface, {
        kind: "center",
        targetPaneId: codeLayout.paneId,
      }),
    );

    // The drop is denied at the renderer: no new execute call was journaled
    // and an honest denial announcement is surfaced.
    expect(server.execute.mock.calls.length).toBe(executeCallsBefore);
    expect(result.current.announcement).toMatch(/different Project/i);
  });

  it("switches to Code and reuses one overview pane per thread", async () => {
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000897");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openThread("code", { id: threadId, title: "Controller foundation" }),
    );
    await act(async () =>
      result.current.openThread("code", { id: threadId, title: "Controller foundation" }),
    );

    expect(result.current.workspace?.activeMode).toBe("code");
    const overviewPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === threadId,
    );
    expect(overviewPanes).toHaveLength(1);
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(
      String(overviewPanes[0]!.paneId),
    );
    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({ kind: "open-surface", mode: "code" }),
      }),
    );
  });

  it("treats a checkout thread as one surface regardless of reporting host", async () => {
    // A checkout thread is the same conversation whichever host reports it, so a
    // second selection carrying a different host activates the visible pane
    // instead of minting a second view of the same thread.
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000899");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openThread(
        "code",
        { id: threadId, title: "Duplicate title" },
        decodeHostId("local"),
      ),
    );
    await act(async () =>
      result.current.openThread(
        "code",
        { id: threadId, title: "Duplicate title" },
        decodeHostId("host-b"),
      ),
    );

    const overviewPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === threadId,
    );
    expect(overviewPanes).toHaveLength(1);
    // Activation keeps the committed surface, so the first host binding stays.
    expect(overviewPanes[0]!.surface).toMatchObject({ hostId: "local" });
    expect(result.current.announcement).toBe("Duplicate title selected.");
  });

  it("preserves a Project-bound context when opening Code returns a cross-context offer", async () => {
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000894");
    const base = checkoutThreadBootstrap();
    const bootstrap: ShellBootstrap = {
      ...base,
      workspace: {
        ...base.workspace,
        contextByMode: {
          ...base.workspace.contextByMode,
          code: {
            ...base.workspace.contextByMode.code,
            projectId,
            boundRoot: "/repo",
          },
        },
      },
    };
    const client: ShellClient = {
      bootstrap: vi.fn(async () => bootstrap),
      execute: vi.fn(async () => {
        throw {
          category: "cross-context",
          message: "That thread belongs to another Project. Open it in a new window.",
        };
      }),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openThread(
        "code",
        { id: decodeThreadId("00000000-0000-4000-8000-000000000895"), title: "Other Project Code" },
        decodeHostId("local"),
      ),
    );

    expect(result.current.crossContextOffer?.message).toContain("another Project");
    expect(result.current.workspace?.contextByMode.code).toMatchObject({
      projectId,
      boundRoot: "/repo",
    });
    expect(
      panes(result.current.workspace!.layouts.code).some(
        (pane) => pane.surface.kind === "thread" && pane.surface.title === "Other Project Code",
      ),
    ).toBe(false);
  });

  it("switches to Work and reuses one thread pane per thread", async () => {
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000896");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openThread("work", { id: threadId, title: "Draft brief" }),
    );
    await act(async () =>
      result.current.openThread("work", { id: threadId, title: "Draft brief" }),
    );

    expect(result.current.workspace?.activeMode).toBe("work");
    const threadPanes = panes(result.current.workspace!.layouts.work).filter(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === threadId,
    );
    expect(threadPanes).toHaveLength(1);
    expect(String(result.current.workspace!.activePaneIds.work)).toBe(
      String(threadPanes[0]!.paneId),
    );
    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({ kind: "open-surface", mode: "work" }),
      }),
    );
  });

  it("replaces the pane when the same folder thread arrives from a different host", async () => {
    // Folder threads keep their host qualification: the hostless Project row is
    // a different surface from the host-qualified one, so it opens fresh — in
    // the same pane, because open replaces — rather than activating the
    // host-qualified view.
    const server = statefulClient(folderThreadBootstrap());
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000894");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.openThread(
        "work",
        { id: threadId, title: "Remote host thread" },
        decodeHostId("host-b"),
      ),
    );
    await act(async () =>
      result.current.openThread("work", { id: threadId, title: "Project thread" }),
    );

    const threadPanes = panes(result.current.workspace!.layouts.work).filter(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === threadId,
    );
    expect(threadPanes).toHaveLength(1);
    expect(threadPanes[0]!.surface).not.toHaveProperty("hostId");
    expect(result.current.announcement).toBe("Project thread opened.");
  });

  it("restores kept references after renderer reload without opening or rerunning any surface", async () => {
    const server = statefulClient();
    const options = { client: server.client, serverUrl: "http://127.0.0.1:13773", windowId };
    const first = renderHook(() => useShellController(options));
    await waitFor(() => expect(first.result.current.status).toBe("ready"));
    await act(async () =>
      first.result.current.openThread("chat", {
        id: decodeThreadId("00000000-0000-4000-8000-000000000901"),
        title: "First kept",
      }),
    );
    await act(async () =>
      first.result.current.openThread("chat", {
        id: decodeThreadId("00000000-0000-4000-8000-000000000902"),
        title: "Second kept",
      }),
    );
    const titles = [...first.result.current.contentTabs.values()].flat().map((tab) => tab.title);
    const writes = server.execute.mock.calls.length;
    first.unmount();
    const second = renderHook(() => useShellController(options));
    await waitFor(() => expect(second.result.current.status).toBe("ready"));
    expect([...second.result.current.contentTabs.values()].flat().map((tab) => tab.title)).toEqual(
      titles,
    );
    expect(server.execute.mock.calls).toHaveLength(writes);
  });

  it("keeps the task beside opened files and returns to it when the file tab closes", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const entries = result.current.contentTabs.get(pane.paneId)!;
    expect(entries.map((entry) => entry.kind)).toEqual(["thread", "code-file"]);
    const file = entries.find((entry) => entry.kind === "code-file")!;
    await act(async () => result.current.closeContentTab(pane.paneId, file.id));
    expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("thread");
    expect(result.current.contentTabs.get(pane.paneId)?.map((entry) => entry.kind)).toEqual([
      "thread",
    ]);
  });

  it("asks the thread's own Files before its pane closes, keeping it on Cancel", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    let otherDirty = true;
    const other = {
      isDirty: () => otherDirty,
      save: vi.fn(async () => true),
      discard: vi.fn(),
    };
    const releaseOther = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, "00000000-0000-4000-8000-000000000777"),
      key: "other-doc",
      name: "other.ts",
      ...other,
    });
    let ownDirty = true;
    const own = {
      isDirty: () => ownDirty,
      save: vi.fn(async () => true),
      discard: vi.fn(() => {
        ownDirty = false;
      }),
    };
    const releaseOwn = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, String(threadId)),
      key: "own-doc",
      name: "draft.ts",
      ...own,
    });
    try {
      let closing!: Promise<boolean>;
      await act(async () => {
        closing = result.current.closePane(pane.paneId);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      let closed!: boolean;
      await act(async () => {
        filesClosePromptSnapshot()?.answer("cancel");
        closed = await closing;
      });
      expect(closed).toBe(false);
      expect(firstPane(result.current.workspace!.layouts.code).paneId).toBe(pane.paneId);
      expect(own.discard).not.toHaveBeenCalled();
      expect(other.save).not.toHaveBeenCalled();
      expect(other.discard).not.toHaveBeenCalled();

      await act(async () => {
        closing = result.current.closePane(pane.paneId);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("discard");
        closed = await closing;
      });
      expect(closed).toBe(true);
      expect(own.discard).toHaveBeenCalledTimes(1);
      expect(other.discard).not.toHaveBeenCalled();
    } finally {
      otherDirty = false;
      ownDirty = false;
      releaseOther();
      releaseOwn();
    }
  });

  it("asks the hidden overview's Files when a main-area file shows in its pane", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    // A main-area file now shows where the thread's overview did.
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("code-file");
    let otherDirty = true;
    const other = {
      isDirty: () => otherDirty,
      save: vi.fn(async () => true),
      discard: vi.fn(),
    };
    const releaseOther = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, "00000000-0000-4000-8000-000000000888"),
      key: "other-doc",
      name: "other.ts",
      ...other,
    });
    let ownDirty = true;
    const own = {
      isDirty: () => ownDirty,
      save: vi.fn(async () => true),
      discard: vi.fn(() => {
        ownDirty = false;
      }),
    };
    const releaseOwn = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, String(threadId)),
      key: "own-doc",
      name: "draft.ts",
      ...own,
    });
    try {
      let closing!: Promise<boolean>;
      await act(async () => {
        closing = result.current.closePane(pane.paneId);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      let closed!: boolean;
      await act(async () => {
        filesClosePromptSnapshot()?.answer("cancel");
        closed = await closing;
      });
      expect(closed).toBe(false);
      // Cancel kept the pane, still showing the main-area file.
      expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("code-file");

      await act(async () => {
        closing = result.current.closePane(pane.paneId);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("discard");
        closed = await closing;
      });
      expect(closed).toBe(true);
      expect(own.discard).toHaveBeenCalledTimes(1);
      expect(other.discard).not.toHaveBeenCalled();
    } finally {
      otherDirty = false;
      ownDirty = false;
      releaseOther();
      releaseOwn();
    }
  });

  it("asks before the thread's shown tab closes and hands the pane to its neighbour", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const entries = result.current.contentTabs.get(pane.paneId)!;
    const overview = entries.find((entry) => entry.kind === "thread")!;
    await act(async () => result.current.activateContentTab(pane.paneId, overview.id));
    expect(firstPane(result.current.workspace!.layouts.code).surface.id).toBe(overview.id);

    let dirty = true;
    const discard = vi.fn(() => {
      dirty = false;
    });
    const release = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, String(threadId)),
      key: "own-doc",
      name: "draft.ts",
      isDirty: () => dirty,
      save: vi.fn(async () => true),
      discard,
    });
    try {
      let closing!: Promise<void>;
      await act(async () => {
        closing = result.current.closeContentTab(pane.paneId, overview.id);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("cancel");
        await closing;
      });
      expect(firstPane(result.current.workspace!.layouts.code).surface.id).toBe(overview.id);
      expect(result.current.contentTabs.get(pane.paneId)?.map((entry) => entry.kind)).toEqual([
        "thread",
        "code-file",
      ]);

      await act(async () => {
        closing = result.current.closeContentTab(pane.paneId, overview.id);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("discard");
        await closing;
      });
      expect(discard).toHaveBeenCalledTimes(1);
      expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("code-file");
      expect(result.current.contentTabs.get(pane.paneId)?.map((entry) => entry.kind)).toEqual([
        "code-file",
      ]);
    } finally {
      dirty = false;
      release();
    }
  });

  it("asks before closing a thread's remembered tab even when the pane shows another surface", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const overview = result.current.contentTabs
      .get(pane.paneId)!
      .find((entry) => entry.kind === "thread")!;
    expect(firstPane(result.current.workspace!.layouts.code).surface.id).not.toBe(overview.id);

    let dirty = true;
    const discard = vi.fn(() => {
      dirty = false;
    });
    const release = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, String(threadId)),
      key: "own-doc",
      name: "draft.ts",
      isDirty: () => dirty,
      save: vi.fn(async () => true),
      discard,
    });
    try {
      let closing!: Promise<void>;
      await act(async () => {
        closing = result.current.closeContentTab(pane.paneId, overview.id);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("cancel");
        await closing;
      });
      expect(
        result.current.contentTabs.get(pane.paneId)?.some((entry) => entry.id === overview.id),
      ).toBe(true);

      await act(async () => {
        closing = result.current.closeContentTab(pane.paneId, overview.id);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("discard");
        await closing;
      });
      expect(discard).toHaveBeenCalledTimes(1);
      expect(
        result.current.contentTabs.get(pane.paneId)?.some((entry) => entry.id === overview.id),
      ).toBe(false);
      expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("code-file");
    } finally {
      dirty = false;
      release();
    }
  });

  it("forgets a moved tab's row entry without asking about its drafts", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const overview = result.current.contentTabs
      .get(pane.paneId)!
      .find((entry) => entry.kind === "thread")!;

    let dirty = true;
    const save = vi.fn(async () => true);
    const discard = vi.fn(() => {
      dirty = false;
    });
    const release = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, String(threadId)),
      key: "own-doc",
      name: "draft.ts",
      isDirty: () => dirty,
      save,
      discard,
    });
    try {
      act(() => {
        result.current.forgetMovedContentTab(pane.paneId, overview.id);
      });
      expect(
        result.current.contentTabs.get(pane.paneId)?.some((entry) => entry.id === overview.id),
      ).toBe(false);
      expect(filesClosePromptSnapshot()).toBeUndefined();
      expect(save).not.toHaveBeenCalled();
      expect(discard).not.toHaveBeenCalled();
    } finally {
      dirty = false;
      release();
    }
  });

  it("asks before a dirty main-area file tab closes, keeping it on Cancel", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const file = result.current.contentTabs
      .get(pane.paneId)!
      .find((entry) => entry.kind === "code-file")!;

    let dirty = true;
    const discard = vi.fn(() => {
      dirty = false;
    });
    const release = registerFilesCloseEntry({
      scope: filesCloseTabScope(undefined, String(threadId), String(file.id)),
      key: "own-doc",
      name: "draft.ts",
      isDirty: () => dirty,
      save: vi.fn(async () => true),
      discard,
    });
    try {
      let closing!: Promise<void>;
      await act(async () => {
        closing = result.current.closeContentTab(pane.paneId, file.id);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("cancel");
        await closing;
      });
      // Cancel kept the tab and the pane still shows it.
      expect(
        result.current.contentTabs.get(pane.paneId)?.some((entry) => entry.id === file.id),
      ).toBe(true);
      expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("code-file");

      await act(async () => {
        closing = result.current.closeContentTab(pane.paneId, file.id);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("discard");
        await closing;
      });
      expect(discard).toHaveBeenCalledTimes(1);
      expect(
        result.current.contentTabs.get(pane.paneId)?.some((entry) => entry.id === file.id),
      ).toBe(false);
    } finally {
      dirty = false;
      release();
    }
  });

  it("asks before a pane holding a dirty main-area file tab closes", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const file = result.current.contentTabs
      .get(pane.paneId)!
      .find((entry) => entry.kind === "code-file")!;

    let dirty = true;
    const discard = vi.fn(() => {
      dirty = false;
    });
    const release = registerFilesCloseEntry({
      scope: filesCloseTabScope(undefined, String(threadId), String(file.id)),
      key: "own-doc",
      name: "draft.ts",
      isDirty: () => dirty,
      save: vi.fn(async () => true),
      discard,
    });
    try {
      let closing!: Promise<boolean>;
      await act(async () => {
        closing = result.current.closePane(pane.paneId);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      let closed!: boolean;
      await act(async () => {
        filesClosePromptSnapshot()?.answer("cancel");
        closed = await closing;
      });
      expect(closed).toBe(false);
      expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("code-file");

      await act(async () => {
        closing = result.current.closePane(pane.paneId);
      });
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      await act(async () => {
        filesClosePromptSnapshot()?.answer("discard");
        closed = await closing;
      });
      expect(closed).toBe(true);
      expect(discard).toHaveBeenCalledTimes(1);
    } finally {
      dirty = false;
      release();
    }
  });

  it("does not ask the main-area file tab living in another pane when the thread's pane closes", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const overviewPane = firstPane(result.current.workspace!.layouts.code);
    // The file tab lives in its own pane beside the thread's overview.
    await act(async () => result.current.splitPane(overviewPane.paneId, "horizontal"));
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const layout = result.current.workspace!.layouts.code;
    const filePane = panes(layout).find((candidate) => candidate.surface.kind === "code-file")!;
    const fileTab = filePane.surface;
    const overviewPaneId = panes(layout).find(
      (candidate) => candidate.surface.kind === "thread",
    )!.paneId;
    expect(String(overviewPaneId)).not.toBe(String(filePane.paneId));

    let dirty = true;
    const discard = vi.fn(() => {
      dirty = false;
    });
    const release = registerFilesCloseEntry({
      scope: filesCloseTabScope(undefined, String(threadId), String(fileTab.id)),
      key: "own-doc",
      name: "draft.ts",
      isDirty: () => dirty,
      save: vi.fn(async () => true),
      discard,
    });
    try {
      let closed!: boolean;
      await act(async () => {
        closed = await result.current.closePane(overviewPaneId);
      });
      // The file tab's own scope is outside the overview pane's target: its
      // draft was never asked about and its pane stands.
      expect(closed).toBe(true);
      expect(filesClosePromptSnapshot()).toBeUndefined();
      expect(discard).not.toHaveBeenCalled();
      expect(
        panes(result.current.workspace!.layouts.code).some(
          (candidate) => candidate.surface.id === fileTab.id,
        ),
      ).toBe(true);
    } finally {
      dirty = false;
      release();
    }
  });

  it("hands a pane to another of its tabs so the open one can be placed elsewhere, and keeps the row", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const entries = result.current.contentTabs.get(pane.paneId)!;
    const file = entries.find((entry) => entry.kind === "code-file")!;
    expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("code-file");

    let handedOver = false;
    await act(async () => {
      handedOver = await result.current.showAnotherContentTab(pane.paneId, file.id);
    });

    expect(handedOver).toBe(true);
    expect(firstPane(result.current.workspace!.layouts.code).surface.kind).toBe("thread");
    expect(result.current.contentTabs.get(pane.paneId)?.map((entry) => entry.kind)).toEqual([
      "thread",
      "code-file",
    ]);
  });

  it("hands nothing over when the pane's only other tab is already shown in another pane", async () => {
    const { result, threadId } = await readyBoundCodeShell();
    const pane = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "README.md",
        relativePath: "README.md" as never,
      }),
    );
    const entries = result.current.contentTabs.get(pane.paneId)!;
    const overview = entries.find((entry) => entry.kind === "thread")!;
    const file = entries.find((entry) => entry.kind === "code-file")!;
    // The remembered task tab leaves for a pane of its own; this pane's row
    // still names it.
    await act(async () => {
      await result.current.dropSurface(overview, {
        kind: "edge",
        targetPaneId: pane.paneId,
        edge: "right",
      });
    });
    expect(result.current.workspace!.layouts.code.kind).toBe("split");

    let handedOver = true;
    await act(async () => {
      handedOver = await result.current.showAnotherContentTab(pane.paneId, file.id);
    });

    // Activating it would only focus the other pane and leave this one on the
    // file, which would then be placed while still shown here.
    expect(handedOver).toBe(false);
  });

  it("opens reviewed Code evidence through the authoritative workspace command path", async () => {
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000897");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-file",
        threadId,
        title: "src/index.ts",
        relativePath: "src/index.ts" as never,
      }),
    );
    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "code",
          surface: expect.objectContaining({ kind: "code-file", relativePath: "src/index.ts" }),
        }),
      }),
    );
  });

  it("gives a second terminal its own pane and a title that tells it from the first", async () => {
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000898");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () =>
      result.current.openCodeSurface({ kind: "code-terminal", threadId, title: "Terminal" }),
    );
    const firstTerminalPane = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.splitPane(firstTerminalPane.paneId, "horizontal"));
    await act(async () =>
      result.current.openCodeSurface({
        kind: "code-terminal",
        threadId,
        title: "Terminal",
        terminalId: "80000000-0000-4000-8000-000000000042" as never,
      }),
    );
    // Reopening the surface without naming a terminal returns to the first
    // pane rather than starting a third shell.
    await act(async () =>
      result.current.openCodeSurface({ kind: "code-terminal", threadId, title: "Terminal" }),
    );

    const terminalPanes = panes(result.current.workspace!.layouts.code).filter(
      (pane) => pane.surface.kind === "code-terminal",
    );
    expect(terminalPanes.map((pane) => pane.surface.title)).toEqual(["Terminal", "Terminal 2"]);
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(
      String(firstTerminalPane.paneId),
    );
  });

  it("holds loading until authoritative bootstrap completes and retries disconnection", async () => {
    const first = deferred<ShellBootstrap>();
    const client: ShellClient = {
      bootstrap: vi
        .fn<ShellClient["bootstrap"]>()
        .mockImplementationOnce(() => first.promise)
        .mockRejectedValueOnce({ category: "unavailable", message: "Shell unavailable." })
        .mockResolvedValueOnce(initialBootstrap()),
      execute: vi.fn(),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );

    expect(result.current.status).toBe("loading");
    await act(async () => first.resolve(initialBootstrap()));
    expect(result.current.status).toBe("ready");

    await act(async () => result.current.retry());
    expect(result.current.status).toBe("disconnected");
    expect(result.current.errorMessage).toBe("Shell unavailable.");
    await act(async () => result.current.retry());
    expect(result.current.status).toBe("ready");
  });

  it("surfaces storage recovery without inventing shell defaults", async () => {
    const client: ShellClient = {
      bootstrap: vi.fn(async () => {
        throw { category: "recovery-required", message: "Repair storage before continuing." };
      }),
      execute: vi.fn(),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );

    await waitFor(() => expect(result.current.status).toBe("recovery-required"));
    expect(result.current.workspace).toBeUndefined();
    expect(result.current.errorMessage).toBe("Repair storage before continuing.");
  });

  it("bounds bootstrap loading, ignores a late response, and clears its timer on unmount", async () => {
    vi.useFakeTimers();
    try {
      const pending = deferred<ShellBootstrap>();
      const client: ShellClient = { bootstrap: vi.fn(() => pending.promise), execute: vi.fn() };
      const { result, unmount } = renderHook(() =>
        useShellController({
          bootstrapTimeoutMs: 50,
          client,
          serverUrl: "http://127.0.0.1:13773",
          windowId,
        }),
      );

      expect(result.current.status).toBe("loading");
      expect(vi.getTimerCount()).toBe(1);
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(result.current.status).toBe("disconnected");
      expect(result.current.errorMessage).toMatch(/did not respond in time/i);

      await act(async () => pending.resolve(initialBootstrap()));
      expect(result.current.status).toBe("disconnected");
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears a pending bootstrap timeout when unmounted", () => {
    vi.useFakeTimers();
    try {
      const client: ShellClient = {
        bootstrap: vi.fn(() => new Promise<ShellBootstrap>(() => undefined)),
        execute: vi.fn(),
      };
      const { unmount } = renderHook(() =>
        useShellController({
          bootstrapTimeoutMs: 100,
          client,
          serverUrl: "http://127.0.0.1:13773",
          windowId,
        }),
      );
      expect(vi.getTimerCount()).toBe(1);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lays two, three, or four tabs out in one pane in tab order", async () => {
    const chat = (index: number): WorkspaceTab =>
      ({
        kind: "thread",
        id: `00000000-0000-4000-8000-00000000097${String(index)}`,
        threadId: `00000000-0000-4000-8000-00000000098${String(index)}`,
        mode: "chat",
        title: `Chat ${String(index)}`,
      }) as WorkspaceTab;
    const titles = (layout: WorkspaceLayoutNode) => panes(layout).map((pane) => pane.surface.title);
    for (const count of [2, 3, 4]) {
      const server = statefulClient();
      const { result } = renderHook(() =>
        useShellController({
          client: server.client,
          serverUrl: "http://127.0.0.1:13773",
          windowId,
        }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));
      await act(async () => result.current.setMode("chat"));
      const pane = firstPane(result.current.workspace!.layouts.chat);
      const surfaces = [0, 1, 2, 3].slice(0, count).map(chat);
      await act(async () => result.current.arrangeSideBySide(pane.paneId, surfaces));
      const layout = result.current.workspace!.layouts.chat;
      if (count === 2) {
        expect(layout).toMatchObject({ kind: "split", orientation: "horizontal" });
        expect(titles(layout)).toEqual(["Chat 0", "Chat 1"]);
        // The tab now shown in its own pane leaves the first pane's row.
        expect(
          result.current.contentTabs.get(pane.paneId)?.map((tab) => tab.title) ?? [],
        ).not.toContain("Chat 1");
      } else if (count === 3) {
        // Equal columns: the first takes a third, the rest split what remains.
        expect(layout).toMatchObject({ kind: "split", orientation: "horizontal" });
        expect(layout.kind === "split" ? layout.ratio : 0).toBeCloseTo(1 / 3);
        expect(titles(layout)).toEqual(["Chat 0", "Chat 1", "Chat 2"]);
      } else {
        // A 2×2 grid read left column then right column: 0 over 2, 1 over 3.
        expect(layout).toMatchObject({
          kind: "split",
          orientation: "horizontal",
          first: { kind: "split", orientation: "vertical" },
          second: { kind: "split", orientation: "vertical" },
        });
        expect(titles(layout)).toEqual(["Chat 0", "Chat 2", "Chat 1", "Chat 3"]);
      }
    }
  });

  it("moves the first picked tab into the pane the selection lands on", async () => {
    const chat = (index: number): WorkspaceTab =>
      ({
        kind: "thread",
        id: `00000000-0000-4000-8000-00000000099${String(index)}`,
        threadId: `00000000-0000-4000-8000-00000000096${String(index)}`,
        mode: "chat",
        title: `Chat ${String(index)}`,
      }) as WorkspaceTab;
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => result.current.setMode("chat"));
    const source = firstPane(result.current.workspace!.layouts.chat);
    await act(async () => result.current.arrangeSideBySide(source.paneId, [chat(0), chat(1)]));
    // Chat 0 shows in the left pane; drop Chat 0 and Chat 2 on the right one.
    const target = panes(result.current.workspace!.layouts.chat)[1]!;
    await act(async () => result.current.arrangeSideBySide(target.paneId, [chat(0), chat(2)]));
    const titles = panes(result.current.workspace!.layouts.chat).map((pane) => pane.surface.title);
    expect(titles.filter((title) => title === "Chat 0")).toHaveLength(1);
    expect(titles).toContain("Chat 2");
    const shown = panes(result.current.workspace!.layouts.chat).find(
      (pane) => pane.surface.title === "Chat 0",
    );
    expect(String(shown?.paneId)).toBe(String(target.paneId));
  });

  it("commits mode fallback while preserving and restoring the disabled mode layout", async () => {
    const server = statefulClient();
    const storageWrite = vi.spyOn(Storage.prototype, "setItem");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.setMode("chat"));
    const chatPane = firstPane(result.current.workspace!.layouts.chat);
    await act(async () => result.current.splitPane(chatPane.paneId, "horizontal"));
    const folderlessThreadLayout = result.current.workspace!.layouts.chat;
    expect(folderlessThreadLayout.kind).toBe("split");
    await act(async () => result.current.updateSettings({ textThreadsEnabled: false }));

    expect(result.current.settings?.textThreadsEnabled).toBe(false);
    expect(result.current.workspace?.activeMode).toBe("code");
    expect(result.current.workspace?.layouts.chat).toEqual(folderlessThreadLayout);
    expect(server.read().workspace.activeMode).toBe("code");

    await act(async () => result.current.setMode("chat"));
    expect(result.current.errorMessage).toBe("Text conversations are turned off in Settings.");
    expect(server.read().workspace.activeMode).toBe("code");

    await act(async () => result.current.updateSettings({ textThreadsEnabled: true }));
    expect(result.current.workspace?.activeMode).toBe("code");
    expect(result.current.workspace?.layouts.chat).toEqual(folderlessThreadLayout);
    expect(storageWrite).not.toHaveBeenCalled();
    storageWrite.mockRestore();
  });

  it("keeps the fallback durable when the settings response is lost, then re-enabled and restarted", async () => {
    const activeChat = applyWorkspaceOperation(initialBootstrap().workspace, {
      kind: "set-active-mode",
      mode: "chat",
    });
    let durable = {
      ...initialBootstrap(),
      workspace: activeChat,
      workspaceVersion: 1 as ShellBootstrap["workspaceVersion"],
    };
    let loseSettingsResponse = true;
    const client: ShellClient = {
      bootstrap: vi.fn(async () => ({
        ...durable,
        workspace: reconcileWorkspaceWithSettings(durable.workspace, durable.settings),
      })),
      execute: vi.fn(async (command: ShellCommand): Promise<ShellCommandResult> => {
        if (command.kind === "apply-workspace-operation") {
          const workspace = applyWorkspaceOperation(durable.workspace, command.operation);
          durable = {
            ...durable,
            workspace,
            workspaceVersion: (durable.workspaceVersion + 1) as ShellBootstrap["workspaceVersion"],
          };
          return { kind: "workspace-replaced", workspace, version: durable.workspaceVersion };
        }
        if (command.kind === "set-environment-presentation") {
          durable = {
            ...durable,
            environmentPresentation: command.presentation,
            presentationVersion: (durable.presentationVersion +
              1) as ShellBootstrap["presentationVersion"],
          };
          return {
            kind: "environment-presentation-replaced",
            presentation: durable.environmentPresentation,
            version: durable.presentationVersion,
          };
        }
        durable = {
          ...durable,
          settings: command.settings,
          settingsVersion: (durable.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
        };
        if (loseSettingsResponse) {
          loseSettingsResponse = false;
          throw { category: "unavailable", message: "Settings response was lost." };
        }
        return {
          kind: "settings-replaced",
          settings: durable.settings,
          version: durable.settingsVersion,
        };
      }),
    };
    const first = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(first.result.current.workspace?.activeMode).toBe("chat"));

    await act(async () => first.result.current.updateSettings({ textThreadsEnabled: false }));
    expect(client.execute).toHaveBeenNthCalledWith(1, {
      kind: "apply-workspace-operation",
      windowId,
      expectedVersion: 1,
      operation: { kind: "set-active-mode", mode: "code" },
    });
    expect(first.result.current.settings?.textThreadsEnabled).toBe(false);
    expect(first.result.current.workspace?.activeMode).toBe("code");

    await act(async () => first.result.current.updateSettings({ textThreadsEnabled: true }));
    expect(first.result.current.workspace?.activeMode).toBe("code");
    first.unmount();

    const restarted = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(restarted.result.current.status).toBe("ready"));
    expect(restarted.result.current.settings?.textThreadsEnabled).toBe(true);
    expect(restarted.result.current.workspace?.activeMode).toBe("code");
    restarted.unmount();
  });

  it("persists the mode-switcher presentation without changing mode or saved layouts", async () => {
    const server = statefulClient();
    const first = renderHook(() =>
      useShellController({
        client: server.client,
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(first.result.current.status).toBe("ready"));
    const activeMode = first.result.current.workspace!.activeMode;
    const layouts = first.result.current.workspace!.layouts;

    await act(async () =>
      first.result.current.updateSettings({ modeSwitcherPresentation: "dropdown" }),
    );
    expect(first.result.current.settings?.modeSwitcherPresentation).toBe("dropdown");
    expect(first.result.current.workspace?.activeMode).toBe(activeMode);
    expect(first.result.current.workspace?.layouts).toEqual(layouts);
    first.unmount();

    const restarted = renderHook(() =>
      useShellController({
        client: server.client,
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(restarted.result.current.status).toBe("ready"));
    expect(restarted.result.current.settings?.modeSwitcherPresentation).toBe("dropdown");
    expect(restarted.result.current.workspace?.activeMode).toBe(activeMode);
    expect(restarted.result.current.workspace?.layouts).toEqual(layouts);
    restarted.unmount();
  });

  it("does not execute set-environment-presentation after loading bootstrap or changing settings", async () => {
    const presentation = {
      ...defaultEnvironmentPresentationState(),
      byMode: { chat: "floating" as const, work: "hidden" as const, code: "floating" as const },
    };
    const server = statefulClient({
      ...initialBootstrap(),
      environmentPresentation: presentation,
    });
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(result.current.environmentPresentation).toEqual(presentation);
    expect(result.current).not.toHaveProperty("setEnvironmentPresentation");

    await act(async () => result.current.setMode("chat"));
    await act(async () => result.current.updateSettings({ sidebarWidth: 280 }));

    expect(server.execute.mock.calls.map(([command]) => command.kind)).not.toContain(
      "set-environment-presentation",
    );
  });

  it("persists the saved sidebar material across restart", async () => {
    const server = statefulClient();
    const first = renderHook(() =>
      useShellController({
        client: server.client,
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(first.result.current.status).toBe("ready"));

    await act(async () => first.result.current.updateSettings({ sidebarMaterial: "opaque" }));
    expect(first.result.current.settings?.sidebarMaterial).toBe("opaque");
    first.unmount();

    const restarted = renderHook(() =>
      useShellController({
        client: server.client,
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(restarted.result.current.status).toBe("ready"));
    expect(restarted.result.current.settings?.sidebarMaterial).toBe("opaque");
    restarted.unmount();
  });

  it("rolls an optimistic sidebar-material change back to authoritative state after rejection", async () => {
    const command = deferred<ShellCommandResult>();
    const client: ShellClient = {
      bootstrap: vi.fn(async () => initialBootstrap()),
      execute: vi.fn(() => command.promise),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let mutation!: Promise<boolean>;
    act(() => {
      mutation = result.current.updateSettings({ sidebarMaterial: "opaque" });
    });
    await waitFor(() => expect(result.current.settings?.sidebarMaterial).toBe("opaque"));
    await act(async () =>
      command.reject({ category: "invalid", message: "Sidebar material was rejected." }),
    );
    await act(async () => mutation);

    expect(result.current.settings?.sidebarMaterial).toBe("system");
    expect(result.current.errorMessage).toBe("Sidebar material was rejected.");
    expect(result.current.readSettingsRefusal()).toBe("Sidebar material was rejected.");
    expect(result.current.announcement).toMatch(/^Octant could not do that\./);
  });

  it("hides a thread row fact on an older host, which refuses how the fact was drawn", async () => {
    const server = statefulClient();
    const carriesDisplay = (command: ShellCommand) =>
      JSON.stringify(command).includes("hiddenDisplays");
    const execute = vi.fn(async (command: ShellCommand) => {
      if (carriesDisplay(command))
        throw { category: "invalid", message: "Shell command is invalid." };
      return server.client.execute(command);
    });
    const client: ShellClient = { bootstrap: server.bootstrap, execute };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const { projects, activity } = DEFAULT_SIDEBAR_ROW_LAYOUTS;
    const hidden = { ...activity, lines: { ...activity.lines, bottom: [] } };
    const sidebarRowLayouts = {
      projects,
      activity: { ...hidden, hiddenDisplays: { environment: "icon-only" } },
    } as const;
    await act(async () =>
      expect(await result.current.updateSettings({ sidebarRowLayouts })).toBe(true),
    );
    expect(result.current.settings?.sidebarRowLayouts).toEqual({ projects, activity: hidden });
    expect(result.current.errorMessage).toBeUndefined();

    // The host is known now: the next layout goes out once, without the display.
    await act(async () => result.current.updateSettings({ sidebarRowLayouts, sidebarWidth: 320 }));
    expect(execute.mock.calls.map(([command]) => carriesDisplay(command))).toEqual([
      true,
      false,
      false,
    ]);
    expect(result.current.settings?.sidebarWidth).toBe(320);
  });

  it("arranges Home on an older host, which refuses a widget's width", async () => {
    const server = statefulClient();
    const carries = (word: string) => (command: ShellCommand) =>
      JSON.stringify(command).includes(word);
    const execute = vi.fn(async (command: ShellCommand) => {
      if (carries('"width"')(command))
        throw { category: "invalid", message: "Shell command is invalid." };
      return server.client.execute(command);
    });
    const client: ShellClient = { bootstrap: server.bootstrap, execute };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const { projects, activity } = DEFAULT_SIDEBAR_ROW_LAYOUTS;
    const sidebarRowLayouts = {
      projects,
      activity: { ...activity, hiddenDisplays: { environment: "icon-only" } },
    } as const;
    await act(async () =>
      expect(
        await result.current.updateSettings({
          sidebarRowLayouts,
          homeCards: {
            order: [],
            visibility: [],
            sections: [
              { id: "needs-you", column: "main", width: "half" },
              { id: "limits", column: "side" },
            ],
          },
        }),
      ).toBe(true),
    );

    // It keeps what that host does know: the order, the column, and how a
    // hidden fact was drawn.
    expect(result.current.settings?.homeCards?.sections).toEqual([
      { id: "needs-you", column: "main" },
      { id: "limits", column: "side" },
    ]);
    expect(result.current.settings?.sidebarRowLayouts).toEqual(sidebarRowLayouts);
    expect(result.current.errorMessage).toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("strips multi-language dictation when saving to an older host that does not know voice.languages", async () => {
    const server = statefulClient();
    const carriesVoiceLanguages = (command: ShellCommand) =>
      JSON.stringify(command).includes('"languages"');
    const execute = vi.fn(async (command: ShellCommand) => {
      if (carriesVoiceLanguages(command))
        throw { category: "invalid", message: "Shell command is invalid." };
      return server.client.execute(command);
    });
    const client: ShellClient = { bootstrap: server.bootstrap, execute };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const { projects, activity } = DEFAULT_SIDEBAR_ROW_LAYOUTS;
    const hidden = { ...activity, lines: { ...activity.lines, bottom: [] } };
    const sidebarRowLayouts = {
      projects,
      activity: { ...hidden, hiddenDisplays: { environment: "icon-only" } },
    } as const;
    await act(async () =>
      expect(
        await result.current.updateSettings({
          sidebarRowLayouts,
          voice: { language: "no" as never, languages: ["no", "en"] as never },
        }),
      ).toBe(true),
    );
    expect(result.current.settings?.voice).toEqual({ language: "no" });
    // Newer field was stripped first, keeping hiddenDisplays intact for a host that understands it.
    expect(result.current.settings?.sidebarRowLayouts).toEqual(sidebarRowLayouts);
    expect(result.current.errorMessage).toBeUndefined();

    // The host is known now: the next save strips languages before sending.
    await act(async () =>
      result.current.updateSettings({
        voice: { language: "sv" as never, languages: ["sv", "en"] as never },
      }),
    );
    expect(execute.mock.calls.map(([command]) => carriesVoiceLanguages(command))).toEqual([
      true,
      false,
      false,
    ]);
    expect(result.current.settings?.voice).toEqual({ language: "sv" });
  });

  it.each([
    ["invalid", "That workspace operation is invalid."],
    ["unsupported", "That workspace operation is unsupported."],
  ] as const)(
    "keeps committed UI and announces a definite %s rejection",
    async (category, message) => {
      const client: ShellClient = {
        bootstrap: vi.fn(async () => initialBootstrap()),
        execute: vi.fn(async () => {
          throw { category, message };
        }),
      };
      const { result } = renderHook(() =>
        useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => result.current.setMode("chat"));

      expect(client.bootstrap).toHaveBeenCalledOnce();
      expect(result.current.status).toBe("ready");
      expect(result.current.workspace?.activeMode).toBe("chat");
      expect(result.current.errorMessage).toBe(message);
      expect(result.current.announcement).toMatch(/^Octant could not do that\./);
    },
  );

  it("enters recovery state without an uncertain reload when a command requires recovery", async () => {
    const client: ShellClient = {
      bootstrap: vi.fn(async () => initialBootstrap()),
      execute: vi.fn(async () => {
        throw { category: "recovery-required", message: "Repair storage before continuing." };
      }),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.updateSettings({ sidebarWidth: 320 }));

    expect(client.bootstrap).toHaveBeenCalledOnce();
    expect(result.current.status).toBe("recovery-required");
    expect(result.current.errorMessage).toMatch(/repair storage/i);
    expect(result.current.announcement).toMatch(/repair storage/i);
  });

  it("splits, resizes, focuses, opens, closes, and resets panes", async () => {
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000890");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const original = firstPane(result.current.workspace!.layouts.code);

    await act(async () => result.current.splitPane(original.paneId, "horizontal"));
    let layout = result.current.workspace!.layouts.code;
    expect(layout.kind).toBe("split");
    const split = layout.kind === "split" ? layout : undefined;
    expect(split).toBeDefined();
    const [left, right] = panes(layout);
    expect(String(left!.paneId)).toBe(String(original.paneId));
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(String(right!.paneId));
    expect(result.current.announcement).toBe("Horizontal split created.");

    const storedRatio = split!.ratio;
    act(() => result.current.previewSplitResize(split!.nodeId, 0.7));
    expect(result.current.workspace!.layouts.code).toHaveProperty("ratio", storedRatio);
    expect(result.current.presentedLayout).toHaveProperty("ratio", 0.7);
    await act(async () => result.current.commitSplitResize(split!.nodeId, 0.7));
    expect(result.current.workspace!.layouts.code).toHaveProperty("ratio", 0.7);

    await act(async () => result.current.focusPane(right!.paneId));
    expect(String(result.current.workspace?.focusedPaneId)).toBe(String(right!.paneId));
    expect(result.current.announcement).toMatch(/focused/i);
    await act(async () => result.current.clearFocus());
    expect(result.current.workspace?.focusedPaneId).toBeUndefined();

    // The thread lands in the active pane — the new one the split created.
    await act(async () =>
      result.current.openThread("code", { id: threadId, title: "Gesture thread" }),
    );
    layout = result.current.workspace!.layouts.code;
    const threadPane = panes(layout).find((pane) => pane.surface.kind === "thread");
    expect(String(threadPane?.paneId)).toBe(String(right!.paneId));

    // Clicking the welcome pane is not an activation worth journaling.
    const executeCalls = server.execute.mock.calls.length;
    await act(async () => result.current.activatePane(left!.paneId));
    expect(server.execute.mock.calls.length).toBe(executeCalls);

    let closed!: boolean;
    await act(async () => {
      closed = await result.current.closePane(right!.paneId);
    });
    expect(closed).toBe(true);
    expect(result.current.announcement).toBe("Pane closed.");
    expect(result.current.workspace!.layouts.code).toEqual(original);

    await act(async () => result.current.splitPane(original.paneId, "vertical"));
    const splitLayout = result.current.workspace!.layouts.code;
    await act(async () => result.current.setMode("chat"));
    const chat = firstPane(result.current.workspace!.layouts.chat);
    await act(async () => result.current.splitPane(chat.paneId, "horizontal"));
    expect(result.current.workspace!.layouts.chat.kind).toBe("split");
    await act(async () => result.current.resetActiveLayout());
    expect(result.current.announcement).toBe("Pane layout reset.");
    expect(result.current.workspace!.layouts.chat).toEqual(chat);
    expect(result.current.workspace!.layouts.code).toEqual(splitLayout);

    await act(async () => result.current.setMode("code"));
    await act(async () => result.current.resetActiveLayout());
    expect(result.current.workspace!.layouts.code).toEqual(original);
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(String(original.paneId));
  });

  it("puts the panes a reset replaced back, and refuses once something else is open there", async () => {
    const server = statefulClient();
    const thread = (n: number) => decodeThreadId(`00000000-0000-4000-8000-00000000088${n}`);
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => result.current.openThread("code", { id: thread(1), title: "First" }));
    const left = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.splitPane(left.paneId, "vertical"));
    await act(async () => result.current.openThread("code", { id: thread(2), title: "Second" }));
    const before = result.current.workspace!;

    // Nothing was reset yet, so there is nothing to put back.
    let undone = true;
    await act(async () => {
      undone = await result.current.undoLayoutReset();
    });
    expect(undone).toBe(false);
    expect(result.current.workspace!.layouts.code).toEqual(before.layouts.code);

    await act(async () => result.current.resetActiveLayout());
    // Reset again on the start pane it left keeps the first one's panes to undo.
    await act(async () => result.current.resetActiveLayout());
    expect(result.current.workspace!.layouts.code.kind).toBe("pane");
    await act(async () => {
      undone = await result.current.undoLayoutReset();
    });
    expect(undone).toBe(true);
    expect(result.current.workspace!.layouts.code).toEqual(before.layouts.code);
    expect(result.current.workspace!.activePaneIds.code).toEqual(before.activePaneIds.code);
    expect(result.current.announcement).toBe("Pane layout put back.");

    await act(async () => result.current.resetActiveLayout());
    await act(async () => result.current.openThread("code", { id: thread(3), title: "Third" }));
    const later = result.current.workspace!.layouts.code;
    await act(async () => {
      undone = await result.current.undoLayoutReset();
    });
    expect(undone).toBe(false);
    expect(result.current.workspace!.layouts.code).toEqual(later);
  });

  it("answers that the panes are back when the reset replaced nothing but a start pane", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const before = result.current.workspace!.layouts.code;
    await act(async () => result.current.resetActiveLayout());
    let undone = false;
    await act(async () => {
      undone = await result.current.undoLayoutReset();
    });
    expect(undone).toBe(true);
    expect(result.current.workspace!.layouts.code).toEqual(before);
  });

  it("makes a clicked pane the one the window is about without journaling no-ops", async () => {
    const server = statefulClient();
    const firstThreadId = decodeThreadId("00000000-0000-4000-8000-000000000891");
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000892");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("code", { id: firstThreadId, title: "First" }));
    const firstThreadPane = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.splitPane(firstThreadPane.paneId, "horizontal"));
    await act(async () =>
      result.current.openThread("code", { id: secondThreadId, title: "Second" }),
    );
    expect(String(result.current.workspace!.activePaneIds.code)).not.toBe(
      String(firstThreadPane.paneId),
    );

    await act(async () => result.current.activatePane(firstThreadPane.paneId));

    expect(String(result.current.workspace!.activePaneIds.code)).toBe(
      String(firstThreadPane.paneId),
    );
    expect(result.current.announcement).toBe("First selected.");
    // The activation reuses the pane's own committed surface object.
    const activated = firstPane(result.current.workspace!.layouts.code);
    expect(String(activated.surface.id)).toBe(String(firstThreadPane.surface.id));

    // Activating the already-active pane changes nothing worth journaling.
    const executeCalls = server.execute.mock.calls.length;
    await act(async () => result.current.activatePane(firstThreadPane.paneId));
    expect(server.execute.mock.calls.length).toBe(executeCalls);
  });

  describe("presses on panes while the host is slow to answer", () => {
    /** Two threads side by side, the second in use, and a host that answers the next change late. */
    async function twoPanes(late?: (command: ShellCommand) => Promise<ShellCommandResult>) {
      const server = statefulClient();
      const thread = (n: number) => decodeThreadId(`00000000-0000-4000-8000-00000000089${n}`);
      const { result } = renderHook(() =>
        useShellController({
          client: server.client,
          serverUrl: "http://127.0.0.1:13773",
          windowId,
        }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));
      await act(async () => result.current.openThread("code", { id: thread(1), title: "First" }));
      const first = firstPane(result.current.workspace!.layouts.code);
      await act(async () => result.current.splitPane(first.paneId, "horizontal"));
      await act(async () => result.current.openThread("code", { id: thread(2), title: "Second" }));
      const second = panes(result.current.workspace!.layouts.code)[1]!;
      const inUse = () => String(result.current.workspace!.activePaneIds.code);
      expect(inUse()).toBe(String(second.paneId));

      const answer = deferred<void>();
      const execute = server.execute.getMockImplementation()!;
      server.execute.mockImplementationOnce(async (command) => {
        await answer.promise;
        return late === undefined ? execute(command) : late(command);
      });
      const before = server.execute.mock.calls.length;
      return {
        first: first.paneId,
        second: second.paneId,
        inUse,
        asked: () => server.execute.mock.calls.length - before,
        /** Presses the panes in turn, then lets the host answer. */
        press: async (...pressed: ReadonlyArray<PaneId | "split-second">) => {
          let answers!: Promise<ReadonlyArray<boolean>>;
          act(() => {
            answers = Promise.all(
              pressed.map(async (paneId) =>
                paneId === "split-second"
                  ? result.current.splitPane(second.paneId, "vertical").then(() => true)
                  : result.current.activatePane(paneId),
              ),
            );
          });
          let said: ReadonlyArray<boolean> = [];
          await act(async () => {
            answer.resolve();
            said = await answers;
          });
          return said;
        },
      };
    }

    it("goes back to the pane one just left", async () => {
      const window = await twoPanes();
      expect(await window.press(window.first, window.second)).toEqual([true, true]);
      expect(window.inUse()).toBe(String(window.second));
      expect(window.asked()).toBe(2);
    });

    it("goes to the pane pressed last, also after another change took the window elsewhere", async () => {
      const window = await twoPanes();
      const said = await window.press(window.first, "split-second", window.first);
      expect(said).toEqual([true, true, true]);
      expect(window.inUse()).toBe(String(window.first));
    });

    it("gives a second press on the same pane the host's own answer", async () => {
      const window = await twoPanes(async () => {
        throw new ShellClientFailure({ category: "invalid", message: "Pane activation refused." });
      });
      expect(await window.press(window.first, window.first)).toEqual([false, false]);
      expect(window.inUse()).toBe(String(window.second));
      expect(window.asked()).toBe(1);
    });
  });

  it("re-targets the active pane when focus moves to another pane", async () => {
    // The right utility dock and thread controllers resolve against the active
    // pane, so focusing a pane must re-target it in the same committed write —
    // one source of truth, not a renderer-side shadow of it.
    const server = statefulClient();
    const firstThreadId = decodeThreadId("00000000-0000-4000-8000-000000000891");
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000892");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("code", { id: firstThreadId, title: "First" }));
    const firstThreadPane = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.splitPane(firstThreadPane.paneId, "horizontal"));
    await act(async () =>
      result.current.openThread("code", { id: secondThreadId, title: "Second" }),
    );

    await act(async () => result.current.focusPane(firstThreadPane.paneId));

    expect(String(result.current.workspace?.focusedPaneId)).toBe(String(firstThreadPane.paneId));
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(
      String(firstThreadPane.paneId),
    );
  });

  it("reports nothing lost when closing the last welcome pane", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const welcomePane = firstPane(result.current.workspace!.layouts.code);
    expect(welcomePane.surface.kind).toBe("welcome");

    let closed!: boolean;
    await act(async () => {
      closed = await result.current.closePane(welcomePane.paneId);
    });

    // Closing the last pane recreates the mode's default welcome pane, so the
    // surface never actually left the workspace.
    expect(closed).toBe(false);
    const remaining = result.current.workspace!.layouts.code;
    expect(remaining.kind).toBe("pane");
    expect(firstPane(remaining).surface.kind).toBe("welcome");
  });

  it("splits in halves on an older host, which wants the new pane's share named", async () => {
    const server = statefulClient();
    const answer = server.execute.getMockImplementation();
    const shares: Array<number | undefined> = [];
    server.execute.mockImplementation(async (command) => {
      if (command.kind === "apply-workspace-operation" && command.operation.kind === "split-pane") {
        shares.push(command.operation.ratio);
        if (command.operation.ratio === undefined)
          throw new ShellClientFailure({
            category: "invalid",
            message: "Shell command is invalid.",
          });
      }
      return answer!(command);
    });
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const source = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.splitPane(source.paneId, "horizontal"));

    expect(shares).toEqual([undefined, 0.5]);
    expect(result.current.workspace!.layouts.code).toMatchObject({ kind: "split", ratio: 0.5 });
    expect(result.current.errorMessage).toBeUndefined();
  });

  it("presents the authoritative active pane at narrow widths without rewriting the split tree", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({
        client: server.client,
        isNarrow: true,
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const source = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.splitPane(source.paneId, "horizontal"));
    const authoritative = result.current.workspace!.layouts.code;
    const activePaneId = result.current.workspace!.activePaneIds.code;

    expect(authoritative.kind).toBe("split");
    expect(result.current.presentedLayout).toMatchObject({ kind: "pane", paneId: activePaneId });
    expect(result.current.workspace!.layouts.code).toBe(authoritative);
  });

  it("translates an edge drop into one atomic split and a center drop into a replace", async () => {
    const server = statefulClient();
    const firstThreadId = decodeThreadId("00000000-0000-4000-8000-000000000891");
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000892");
    const thirdThreadId = decodeThreadId("00000000-0000-4000-8000-000000000893");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("code", { id: firstThreadId, title: "First" }));
    const targetPane = firstPane(result.current.workspace!.layouts.code);

    await act(async () =>
      result.current.dropSurface(mintedCheckoutThreadSurface(secondThreadId, "Second"), {
        kind: "edge",
        targetPaneId: targetPane.paneId,
        edge: "top",
      }),
    );

    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "split-pane",
          targetPaneId: targetPane.paneId,
          orientation: "vertical",
          placement: "before",
        }),
      }),
    );
    // The panes in a row or column share it, so a drop names no share of its own.
    expect(vi.mocked(server.client.execute).mock.lastCall?.[0]).not.toHaveProperty(
      "operation.ratio",
    );
    expect(result.current.workspace!.layouts.code).toMatchObject({
      kind: "split",
      orientation: "vertical",
      first: { kind: "pane", surface: { threadId: secondThreadId } },
      second: { kind: "pane", paneId: targetPane.paneId },
    });

    await act(async () =>
      result.current.dropSurface(mintedCheckoutThreadSurface(thirdThreadId, "Third"), {
        kind: "center",
        targetPaneId: targetPane.paneId,
      }),
    );

    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "replace-pane-surface",
          paneId: targetPane.paneId,
        }),
      }),
    );
    const replaced = panes(result.current.workspace!.layouts.code).find(
      (pane) => String(pane.paneId) === String(targetPane.paneId),
    );
    expect(replaced?.surface).toMatchObject({ kind: "thread", threadId: thirdThreadId });
  });

  it("moves an already-visible surface instead of duplicating it on a center drop", async () => {
    const server = statefulClient();
    const firstThreadId = decodeThreadId("00000000-0000-4000-8000-000000000891");
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000892");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("code", { id: firstThreadId, title: "First" }));
    const sourcePane = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.splitPane(sourcePane.paneId, "horizontal"));
    await act(async () =>
      result.current.openThread("code", { id: secondThreadId, title: "Second" }),
    );
    const targetPane = panes(result.current.workspace!.layouts.code).find(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === secondThreadId,
    );
    expect(targetPane).toBeDefined();

    // The sidebar drag mints a fresh surface object; the workspace recognizes
    // the thread as already visible and moves its pane instead of duplicating.
    await act(async () =>
      result.current.dropSurface(mintedCheckoutThreadSurface(firstThreadId, "First"), {
        kind: "center",
        targetPaneId: targetPane!.paneId,
      }),
    );

    const layout = result.current.workspace!.layouts.code;
    expect(layout.kind).toBe("pane");
    const survivor = firstPane(layout);
    expect(String(survivor.paneId)).toBe(String(targetPane!.paneId));
    expect(survivor.surface).toMatchObject({ kind: "thread", threadId: firstThreadId });
    // The committed surface object survives the move, so per-surface state
    // keyed on its id does too.
    expect(String(survivor.surface.id)).toBe(String(sourcePane.surface.id));
    expect(result.current.announcement).toBe("First moved.");
  });

  it("pins a sidebar thread into a new split pane beside the active one", async () => {
    const server = statefulClient();
    const firstThreadId = decodeThreadId("00000000-0000-4000-8000-000000000891");
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000892");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("code", { id: firstThreadId, title: "First" }));
    const original = firstPane(result.current.workspace!.layouts.code);
    await act(async () =>
      result.current.pinInPane(mintedCheckoutThreadSurface(secondThreadId, "Second")),
    );

    expect(server.client.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "split-pane",
          targetPaneId: original.paneId,
          orientation: "horizontal",
          placement: "after",
        }),
      }),
    );
    const layout = result.current.workspace!.layouts.code;
    expect(layout).toMatchObject({
      kind: "split",
      orientation: "horizontal",
      first: { kind: "pane", paneId: original.paneId, surface: { threadId: firstThreadId } },
      second: { kind: "pane", surface: { threadId: secondThreadId } },
    });
    const pinned = panes(layout).find(
      (pane) => pane.surface.kind === "thread" && pane.surface.threadId === secondThreadId,
    );
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(String(pinned?.paneId));
    expect(result.current.announcement).toBe("Second pinned.");
  });

  it("activates a visible thread instead of minting a second pane when pinning it", async () => {
    const server = statefulClient();
    const firstThreadId = decodeThreadId("00000000-0000-4000-8000-000000000891");
    const secondThreadId = decodeThreadId("00000000-0000-4000-8000-000000000892");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("code", { id: firstThreadId, title: "First" }));
    const firstPaneId = firstPane(result.current.workspace!.layouts.code).paneId;
    await act(async () =>
      result.current.pinInPane(mintedCheckoutThreadSurface(secondThreadId, "Second")),
    );
    expect(panes(result.current.workspace!.layouts.code)).toHaveLength(2);

    await act(async () =>
      result.current.pinInPane(mintedCheckoutThreadSurface(firstThreadId, "First")),
    );

    expect(panes(result.current.workspace!.layouts.code)).toHaveLength(2);
    expect(String(result.current.workspace!.activePaneIds.code)).toBe(String(firstPaneId));
    expect(result.current.announcement).toBe("First selected.");
  });

  it("pins a thread of another Project in a pane of this window and offers no new window", async () => {
    const currentProjectId = decodeProjectId("00000000-0000-4000-8000-000000000898");
    const nextProjectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000897");
    const base = checkoutThreadBootstrap();
    const host = statefulClient({
      ...base,
      workspace: {
        ...base.workspace,
        contextByMode: {
          ...base.workspace.contextByMode,
          code: {
            ...base.workspace.contextByMode.code,
            projectId: currentProjectId,
            boundRoot: "/current",
          },
        },
      },
    });
    const { result } = renderHook(() =>
      useShellController({ client: host.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () =>
      result.current.pinInPane(
        mintedCheckoutThreadSurface(threadId, "Other Project"),
        nextProjectId,
      ),
    );

    expect(host.execute).toHaveBeenCalled();
    expect(result.current.crossContextOffer).toBeUndefined();
    expect(result.current.workspace?.contextByMode.code.projectId).toBe(currentProjectId);
  });

  it("places a thread of another Project beside this one without a refusal or a switch", async () => {
    const currentProjectId = decodeProjectId("00000000-0000-4000-8000-000000000898");
    const nextProjectId = decodeProjectId("00000000-0000-4000-8000-000000000899");
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000897");
    const base = checkoutThreadBootstrap();
    const host = statefulClient({
      ...base,
      workspace: {
        ...base.workspace,
        contextByMode: {
          ...base.workspace.contextByMode,
          code: {
            ...base.workspace.contextByMode.code,
            projectId: currentProjectId,
            boundRoot: "/current",
          },
        },
      },
    });
    const { result } = renderHook(() =>
      useShellController({ client: host.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const targetPane = firstPane(result.current.workspace!.layouts.code);

    await act(async () =>
      result.current.dropSurface(
        mintedCheckoutThreadSurface(threadId, "Other Project"),
        { kind: "edge", targetPaneId: targetPane.paneId, edge: "right" },
        nextProjectId,
      ),
    );

    expect(host.execute).toHaveBeenCalledWith(
      expect.objectContaining({ operation: expect.objectContaining({ kind: "split-pane" }) }),
    );
    expect(result.current.crossContextOffer).toBeUndefined();
    expect(result.current.workspace?.layouts.code.kind).toBe("split");
    expect(result.current.workspace?.contextByMode.code.projectId).toBe(currentProjectId);
  });

  it("reloads authoritative state after a conflict", async () => {
    const reload = deferred<ShellBootstrap>();
    const client: ShellClient = {
      bootstrap: vi
        .fn<ShellClient["bootstrap"]>()
        .mockResolvedValueOnce(initialBootstrap())
        .mockImplementationOnce(() => reload.promise),
      execute: vi.fn(async () => {
        throw {
          category: "conflict",
          message: "Shell state changed; reload and retry.",
          expectedVersion: 0,
          actualVersion: 1,
        };
      }),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let command!: Promise<void>;
    act(() => {
      command = result.current.setMode("work");
    });
    await vi.waitFor(() => expect(client.bootstrap).toHaveBeenCalledTimes(2));
    // The re-read is routine reconciliation: the committed shell stays on
    // screen instead of repainting the whole surface as reloading.
    expect(result.current.status).toBe("ready");
    expect(result.current.workspace).toBeDefined();
    // And the on-screen frame is the committed shell, not the optimistic
    // preview the rejected write painted before it lost the race.
    expect(result.current.workspace?.activeMode).toBe("chat");
    await act(async () => reload.resolve(initialBootstrap()));
    await act(async () => command);
    expect(result.current.status).toBe("ready");
    expect(result.current.announcement).toBe("This window was out of date and has been reloaded.");
  });

  it("puts a settings change on what another window saved first", async () => {
    let durable = initialBootstrap();
    const execute = vi.fn<ShellClient["execute"]>(async (command) => {
      if (command.kind !== "replace-settings") throw new Error("Unexpected command.");
      if (command.expectedVersion !== durable.settingsVersion) {
        throw {
          category: "conflict",
          message: "Shell state changed; reload and retry.",
          expectedVersion: command.expectedVersion,
          actualVersion: durable.settingsVersion,
        };
      }
      durable = {
        ...durable,
        settings: command.settings,
        settingsVersion: (durable.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
      };
      return {
        kind: "settings-replaced",
        settings: durable.settings,
        version: durable.settingsVersion,
      };
    });
    const client: ShellClient = { bootstrap: vi.fn(async () => durable), execute };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    durable = {
      ...durable,
      settings: { ...durable.settings, sidebarWidth: 320 },
      settingsVersion: (durable.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
    };

    await act(async () => {
      expect(await result.current.updateSettings({ providerTelemetry: true })).toBe(true);
    });

    expect(durable.settings).toMatchObject({ sidebarWidth: 320, providerTelemetry: true });
    expect(result.current.settings).toMatchObject({ sidebarWidth: 320, providerTelemetry: true });
  });

  it("reports a settings write the host discarded, even once the reload clears", async () => {
    const client: ShellClient = {
      bootstrap: vi.fn(async () => initialBootstrap()),
      execute: vi.fn(async () => {
        throw {
          category: "conflict",
          message: "Shell state changed; reload and retry.",
          expectedVersion: 0,
          actualVersion: 1,
        };
      }),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let write!: Promise<boolean>;
    act(() => {
      write = result.current.updateSettings({ textThreadsEnabled: false });
    });

    // Recovery reloads and leaves the status `ready` again, so the status
    // alone cannot tell a caller its write was thrown away. A caller whose
    // next step is durable has to be able to see that it was.
    await expect(write).resolves.toBe(false);
    // The host refused nothing about the change, so it may be made again.
    expect(result.current.readSettingsRefusal()).toBeUndefined();
    expect(result.current.status).toBe("ready");
    expect(result.current.settings?.textThreadsEnabled).toBe(true);
    await waitFor(() =>
      expect(result.current.announcement).toMatch(/not saved, because another window changed/),
    );
  });

  it.each(["workspace", "settings"] as const)(
    "reloads a committed %s mutation after a malformed success response",
    async (mutationKind) => {
      let durable = initialBootstrap();
      const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = String(input);
        if (url.includes("/bootstrap")) return Response.json(durable);
        const command = JSON.parse(String(init?.body)) as ShellCommand;
        if (command.kind === "apply-workspace-operation") {
          const workspace = applyWorkspaceOperation(durable.workspace, command.operation);
          durable = {
            ...durable,
            workspace,
            workspaceVersion: (durable.workspaceVersion + 1) as ShellBootstrap["workspaceVersion"],
          };
        } else if (command.kind === "set-environment-presentation") {
          durable = {
            ...durable,
            environmentPresentation: command.presentation,
            presentationVersion: (durable.presentationVersion +
              1) as ShellBootstrap["presentationVersion"],
          };
        } else {
          durable = {
            ...durable,
            settings: command.settings,
            settingsVersion: (durable.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
          };
        }
        return Response.json({ committed: true });
      });
      const client = createShellClient({
        baseUrl: "http://127.0.0.1:13773",
        fetch,
        windowCapability: "A".repeat(43),
      });
      const { result } = renderHook(() =>
        useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () =>
        mutationKind === "workspace"
          ? result.current.setMode("chat")
          : result.current.updateSettings({ sidebarWidth: 320 }),
      );

      expect(fetch).toHaveBeenCalledTimes(3);
      expect(result.current.status).toBe("ready");
      expect(result.current.announcement).toMatch(/could not confirm your last action/i);
      if (mutationKind === "workspace") {
        expect(result.current.workspace?.activeMode).toBe("chat");
      } else {
        expect(result.current.settings?.sidebarWidth).toBe(320);
      }
    },
  );

  it("reloads conflict state before settling the next queued operation", async () => {
    const firstCommand = deferred<ShellCommandResult>();
    const secondCommand = deferred<ShellCommandResult>();
    const reload = deferred<ShellBootstrap>();
    const recovered = initialBootstrap();
    const staleWorkspace = applyWorkspaceOperation(initialBootstrap().workspace, {
      kind: "set-active-mode",
      mode: "chat",
    });
    const client: ShellClient = {
      bootstrap: vi
        .fn<ShellClient["bootstrap"]>()
        .mockResolvedValueOnce(initialBootstrap())
        .mockImplementationOnce(() => reload.promise),
      execute: vi
        .fn<ShellClient["execute"]>()
        .mockImplementationOnce(() => firstCommand.promise)
        .mockImplementationOnce(() => secondCommand.promise),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let older!: Promise<void>;
    act(() => {
      older = result.current.setMode("chat");
    });
    await waitFor(() => expect(result.current.workspace?.activeMode).toBe("chat"));
    const chatPane = firstPane(result.current.workspace!.layouts.chat);
    let newer!: Promise<void>;
    act(() => {
      newer = result.current.splitPane(chatPane.paneId, "horizontal");
    });
    expect(client.execute).toHaveBeenCalledOnce();
    await act(async () =>
      firstCommand.resolve({
        kind: "workspace-replaced",
        version: 1 as ShellBootstrap["workspaceVersion"],
        workspace: staleWorkspace,
      }),
    );
    await act(async () => older);
    await waitFor(() => expect(client.execute).toHaveBeenCalledTimes(2));
    await act(async () =>
      secondCommand.reject({
        actualVersion: 2,
        category: "conflict",
        expectedVersion: 1,
        message: "Reload authoritative state.",
      }),
    );
    await vi.waitFor(() => expect(client.bootstrap).toHaveBeenCalledTimes(2));
    // The queued operation waits on the reload, but the committed shell stays
    // on screen — the status does not repaint as a reload while it runs.
    expect(result.current.status).toBe("ready");
    await act(async () => reload.resolve(recovered));
    await act(async () => newer);
    expect(result.current.workspace?.activeMode).toBe("chat");
    expect(result.current.announcement).toMatch(/out of date and has been reloaded/i);
  });

  it("reloads a committed workspace after response loss before running queued settings", async () => {
    const workspaceCommand = deferred<ShellCommandResult>();
    const settingsCommand = deferred<ShellCommandResult>();
    const reload = deferred<ShellBootstrap>();
    const committedWorkspace = applyWorkspaceOperation(initialBootstrap().workspace, {
      kind: "set-active-mode",
      mode: "chat",
    });
    const recovered = {
      ...initialBootstrap(),
      workspace: committedWorkspace,
      workspaceVersion: 1 as ShellBootstrap["workspaceVersion"],
    };
    const committedSettings = { ...defaultShellSettings(), folderThreadsEnabled: false };
    const client: ShellClient = {
      bootstrap: vi
        .fn<ShellClient["bootstrap"]>()
        .mockResolvedValueOnce(initialBootstrap())
        .mockImplementationOnce(() => reload.promise),
      execute: vi
        .fn<ShellClient["execute"]>()
        .mockImplementationOnce(() => workspaceCommand.promise)
        .mockImplementationOnce(() => settingsCommand.promise),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let workspaceIntent!: Promise<void>;
    act(() => {
      workspaceIntent = result.current.setMode("chat");
    });
    await waitFor(() => expect(result.current.workspace?.activeMode).toBe("chat"));
    let settingsIntent!: Promise<boolean>;
    act(() => {
      settingsIntent = result.current.updateSettings({ folderThreadsEnabled: false });
    });
    expect(client.execute).toHaveBeenCalledOnce();

    await act(async () =>
      workspaceCommand.reject({ category: "unavailable", message: "Response was lost." }),
    );
    await waitFor(() => expect(client.bootstrap).toHaveBeenCalledTimes(2));
    expect(client.execute).toHaveBeenCalledOnce();
    await act(async () => reload.resolve(recovered));
    await waitFor(() => expect(client.execute).toHaveBeenCalledTimes(2));
    expect(client.execute).toHaveBeenLastCalledWith({
      kind: "replace-settings",
      windowId,
      expectedVersion: 0,
      settings: committedSettings,
    });
    expect(result.current.workspace?.activeMode).toBe("chat");
    expect(result.current.settings?.folderThreadsEnabled).toBe(false);

    await act(async () =>
      settingsCommand.resolve({
        kind: "settings-replaced",
        settings: committedSettings,
        version: 1 as ShellBootstrap["settingsVersion"],
      }),
    );
    await act(async () => Promise.all([workspaceIntent, settingsIntent]));
    expect(result.current.status).toBe("ready");
    expect(result.current.workspace).toEqual(committedWorkspace);
    expect(result.current.settings).toEqual(committedSettings);
  });

  it("reloads committed settings after response loss before running queued workspace", async () => {
    const settingsCommand = deferred<ShellCommandResult>();
    const workspaceCommand = deferred<ShellCommandResult>();
    const reload = deferred<ShellBootstrap>();
    const committedSettings = { ...defaultShellSettings(), sidebarWidth: 320 };
    const recovered = {
      ...initialBootstrap(),
      settings: committedSettings,
      settingsVersion: 1 as ShellBootstrap["settingsVersion"],
    };
    const committedWorkspace = applyWorkspaceOperation(initialBootstrap().workspace, {
      kind: "set-active-mode",
      mode: "chat",
    });
    const client: ShellClient = {
      bootstrap: vi
        .fn<ShellClient["bootstrap"]>()
        .mockResolvedValueOnce(initialBootstrap())
        .mockImplementationOnce(() => reload.promise),
      execute: vi
        .fn<ShellClient["execute"]>()
        .mockImplementationOnce(() => settingsCommand.promise)
        .mockImplementationOnce(() => workspaceCommand.promise),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let settingsIntent!: Promise<boolean>;
    act(() => {
      settingsIntent = result.current.updateSettings({ sidebarWidth: 320 });
    });
    await waitFor(() => expect(result.current.settings?.sidebarWidth).toBe(320));
    let workspaceIntent!: Promise<void>;
    act(() => {
      workspaceIntent = result.current.setMode("chat");
    });
    expect(client.execute).toHaveBeenCalledOnce();

    await act(async () =>
      settingsCommand.reject({ category: "unavailable", message: "Response was lost." }),
    );
    await waitFor(() => expect(client.bootstrap).toHaveBeenCalledTimes(2));
    expect(client.execute).toHaveBeenCalledOnce();
    await act(async () => reload.resolve(recovered));
    await waitFor(() => expect(client.execute).toHaveBeenCalledTimes(2));
    expect(client.execute).toHaveBeenLastCalledWith({
      kind: "apply-workspace-operation",
      windowId,
      expectedVersion: 0,
      operation: { kind: "set-active-mode", mode: "chat" },
    });
    expect(result.current.settings?.sidebarWidth).toBe(320);
    expect(result.current.workspace?.activeMode).toBe("chat");

    await act(async () =>
      workspaceCommand.resolve({
        kind: "workspace-replaced",
        version: 1 as ShellBootstrap["workspaceVersion"],
        workspace: committedWorkspace,
      }),
    );
    await act(async () => Promise.all([settingsIntent, workspaceIntent]));
    expect(result.current.status).toBe("ready");
    expect(result.current.settings).toEqual(committedSettings);
    expect(result.current.workspace).toEqual(committedWorkspace);
  });

  it("cancels queued intents when ambiguous-command reload fails until explicit retry", async () => {
    const firstCommand = deferred<ShellCommandResult>();
    const committedSettings = { ...defaultShellSettings(), folderThreadsEnabled: false };
    const client: ShellClient = {
      bootstrap: vi
        .fn<ShellClient["bootstrap"]>()
        .mockResolvedValueOnce(initialBootstrap())
        .mockRejectedValueOnce({ category: "unavailable", message: "Reload failed." })
        .mockResolvedValueOnce(initialBootstrap()),
      execute: vi
        .fn<ShellClient["execute"]>()
        .mockImplementationOnce(() => firstCommand.promise)
        .mockResolvedValueOnce({
          kind: "settings-replaced",
          settings: committedSettings,
          version: 1 as ShellBootstrap["settingsVersion"],
        }),
    };
    const { result } = renderHook(() =>
      useShellController({ client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let ambiguous!: Promise<void>;
    act(() => {
      ambiguous = result.current.setMode("chat");
    });
    let cancelled!: Promise<boolean>;
    act(() => {
      cancelled = result.current.updateSettings({ folderThreadsEnabled: false });
    });
    await act(async () =>
      firstCommand.reject({ category: "unavailable", message: "Response was lost." }),
    );
    await act(async () => Promise.all([ambiguous, cancelled]));

    expect(client.bootstrap).toHaveBeenCalledTimes(2);
    expect(client.execute).toHaveBeenCalledOnce();
    expect(result.current.status).toBe("disconnected");
    expect(result.current.announcement).toMatch(
      /pending actions were cancelled.*reconnect, then try them again/i,
    );

    await act(async () => result.current.retry());
    expect(result.current.status).toBe("ready");
    expect(client.execute).toHaveBeenCalledOnce();

    await act(async () => result.current.updateSettings({ folderThreadsEnabled: false }));
    expect(client.execute).toHaveBeenCalledTimes(2);
    expect(result.current.settings).toEqual(committedSettings);
  });

  it("assigns a new sequence to repeated identical announcements", async () => {
    const server = statefulClient();
    const threadId = decodeThreadId("00000000-0000-4000-8000-000000000898");
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.openThread("code", { id: threadId, title: "Planning" }));
    await act(async () => result.current.openThread("code", { id: threadId, title: "Planning" }));
    const firstSequence = result.current.announcementSequence;
    expect(result.current.announcement).toBe("Planning selected.");
    await act(async () => result.current.openThread("code", { id: threadId, title: "Planning" }));

    expect(result.current.announcement).toBe("Planning selected.");
    expect(result.current.announcementSequence).toBeGreaterThan(firstSequence);
  });

  it("filters implemented settings, resets native bounds, and presents one pane narrowly without changing the tree", async () => {
    const server = statefulClient();
    const nativeHost = { resetBounds: vi.fn(async () => undefined) };
    const { result, rerender } = renderHook(
      ({ narrow }) =>
        useShellController({
          client: server.client,
          isNarrow: narrow,
          nativeHost,
          serverUrl: "http://127.0.0.1:13773",
          windowId,
        }),
      { initialProps: { narrow: false } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const source = firstPane(result.current.workspace!.layouts.code);
    await act(async () => result.current.splitPane(source.paneId, "vertical"));
    expect(result.current.workspace!.layouts.code.kind).toBe("split");

    rerender({ narrow: true });
    expect(result.current.presentedLayout?.kind).toBe("pane");
    expect(result.current.workspace!.layouts.code.kind).toBe("split");

    await act(async () => result.current.resetNativeBounds());
    expect(nativeHost.resetBounds).toHaveBeenCalledOnce();
    expect(result.current.announcement).toMatch(/window size and position reset/i);
  });

  it("announces a native bounds reset rejection without leaving the ready shell", async () => {
    const server = statefulClient();
    const nativeHost = {
      resetBounds: vi.fn(async () => {
        throw new Error("native reset failed");
      }),
    };
    const { result } = renderHook(() =>
      useShellController({
        client: server.client,
        nativeHost,
        serverUrl: "http://127.0.0.1:13773",
        windowId,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.resetNativeBounds());

    expect(nativeHost.resetBounds).toHaveBeenCalledOnce();
    expect(result.current.announcement).toBe("Unable to reset the window size and position.");
    expect(result.current.status).toBe("ready");
  });

  it("openSettings(section, setting?) stages a pending deep link for the SettingsView to apply", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(result.current.pendingSettingsDeepLink).toBeUndefined();

    act(() => result.current.setSettingsSearch("other settings"));
    await act(async () =>
      result.current.openSettings({ section: "appearance", setting: "mode-switcher" }),
    );
    expect(result.current.settingsSearch).toBe("");
    expect(result.current.settingsOpen).toBe(true);
    expect(result.current.pendingSettingsDeepLink).toEqual({
      section: "appearance",
      setting: "mode-switcher",
    });

    act(() => result.current.clearPendingSettingsDeepLink());
    expect(result.current.pendingSettingsDeepLink).toBeUndefined();
  });

  it("opens Settings as a local dedicated shell without mutating the workspace", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const workspace = result.current.workspace;
    const executeCalls = vi.mocked(server.client.execute).mock.calls.length;

    await act(async () => result.current.openSettings());
    expect(result.current.pendingSettingsDeepLink).toBeUndefined();
    expect(result.current.settingsOpen).toBe(true);
    expect(result.current.workspace).toBe(workspace);
    expect(server.client.execute).toHaveBeenCalledTimes(executeCalls);

    act(() => result.current.closeSettings());
    expect(result.current.settingsOpen).toBe(false);
    expect(result.current.workspace).toBe(workspace);
  });

  it("picks up a settings write the host journaled when Settings opens", async () => {
    // The approval path writes a remembered browser grant on the server; no
    // execute ran through this window, so only a fresh bootstrap sees it.
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.settings?.rememberedBrowserOrigins).toEqual([]);

    const journaled = server.read();
    server.write({
      ...journaled,
      settings: {
        ...journaled.settings,
        rememberedBrowserOrigins: ["https://example.com"],
      },
      settingsVersion: (journaled.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
    });

    await act(async () => result.current.openSettings());
    await waitFor(() =>
      expect(result.current.settings?.rememberedBrowserOrigins).toEqual(["https://example.com"]),
    );
    expect(result.current.status).toBe("ready");
  });

  it("refuses a desktop view edit queued before a phone saved its changes", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const edit = result.current.updateSettings;
    const journaled = server.read();
    const phone = { filters: [], hidden: { projects: ["age" as const], activity: [] } };
    server.write({
      ...journaled,
      settings: { ...journaled.settings, mobileThreadViews: phone },
      settingsVersion: (journaled.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
    });
    act(() => window.dispatchEvent(new Event(SHELL_SETTINGS_WRITTEN)));
    await waitFor(() => expect(result.current.settings?.mobileThreadViews).toEqual(phone));
    await act(async () => {
      expect(
        await edit({ mobileThreadViews: { filters: [], hidden: { projects: [], activity: [] } } }),
      ).toBe(false);
    });
    expect(server.read().settings.mobileThreadViews).toEqual(phone);
  });

  it("re-reads shell state when the host announces a settings write it journaled itself", async () => {
    // An always-allow approval writes remembered origins on the server; the
    // window that answered refreshes quietly so its next settings edit does
    // not conflict on the version it never saw.
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const journaled = server.read();
    server.write({
      ...journaled,
      settings: {
        ...journaled.settings,
        rememberedBrowserOrigins: ["https://example.com"],
      },
      settingsVersion: (journaled.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
    });

    act(() => window.dispatchEvent(new Event(SHELL_SETTINGS_WRITTEN)));
    await waitFor(() =>
      expect(result.current.settings?.rememberedBrowserOrigins).toEqual(["https://example.com"]),
    );
    expect(result.current.status).toBe("ready");
  });

  it("picks up a reply detail level another window chose when this window regains focus", async () => {
    const server = statefulClient();
    const { result } = renderHook(() =>
      useShellController({ client: server.client, serverUrl: "http://127.0.0.1:13773", windowId }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const journaled = server.read();
    server.write({
      ...journaled,
      settings: {
        ...journaled.settings,
        replyDetail: "medium",
        threadReplyDetail: [{ mode: "work", threadId: "thread-1", level: "high" }],
      },
      settingsVersion: (journaled.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
    });

    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(result.current.settings?.replyDetail).toBe("medium"));
    expect(result.current.settings?.threadReplyDetail).toEqual([
      { mode: "work", threadId: "thread-1", level: "high" },
    ]);
    expect(result.current.status).toBe("ready");
  });
});
