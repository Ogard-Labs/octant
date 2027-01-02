import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  readWorkspaceContent,
  writeWorkspaceContent,
  workspaceContentStorageKey,
} from "./workspaceContentPersistence";
import {
  rememberWorkspaceContent,
  settleThreadPreview,
  type ThreadPreview,
  type WorkspaceContentTabs,
} from "./workspaceContentTabs";
import {
  type BrowserContextId,
  type BrowserThreadId,
  decodeCodeTerminalId,
  decodeThreadId,
  decodeLayoutNodeId,
  type ThreadId,
  type EnvironmentPresentationState,
  type HostId,
  type ProjectId,
  decodeProjectId,
  decodePaneId,
  decodeWorkspaceTabId,
  type LayoutNodeId,
  type MentionableThreadId,
  decodeMentionableThreadId,
  type PaneId,
  type SettingsDeepLink,
  type SettingsSectionId,
  type SideChatSidecar,
  type ShellBootstrap,
  type ShellSettings,
  type SplitRatio,
  type WindowId,
  type WindowWorkspace,
  type WorkspaceLayoutNode,
  type WorkspaceOperation,
  type WorkspacePane,
  type WorkspaceSurfaceKind,
  type WorkspaceTab,
  type WorkspaceTabId,
} from "@octant/contracts";
import type { AgentRunId, AgentRunParentThreadId } from "@octant/contracts";
import type { CanvasId } from "@octant/contracts/canvas";
import type {
  PreviewHostId,
  PreviewOpaqueRef,
  PreviewTargetId,
  PreviewTargetKind,
} from "@octant/contracts/previews";
import { createShellClient, type ShellClient } from "@octant/client-runtime/shell-client";
import {
  confirmFilesClose,
  filesCloseScope,
  filesCloseTabScope,
} from "../checkout/filesCloseGuard";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import { layoutReplay } from "./layoutReplay";
import { THREAD_SCOPE_LABELS } from "./threadScopeLabels";
import {
  ShellPolicyRejected,
  applyWorkspaceOperation,
  buildSurfaceCatalog,
  normalizeEnvironmentPresentationState,
  reconcileWorkspaceWithSettings,
  sameWorkspaceSurface,
  workspaceWelcomeSurface,
  sameThreadViews,
} from "@octant/domain/shell-policy";
import { enabledModes } from "@octant/domain/mode-policy";
import { sideChatTitle } from "@octant/domain";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { reapplyChange, SAVE_ATTEMPTS } from "../lib/reapplyChange";
import { refusedAsInvalid, sendWithNewField } from "../lib/sendWithNewField";
import { markInteraction, markInteractionAfterPaint } from "../polling/interactionTrace";
import { threadSurface, type ThreadPaneTarget } from "./threadSurface";
import type { ProjectWindowTarget } from "./hostBridge";
import { SHELL_SETTINGS_WRITTEN } from "./shellSettingsNotifications";
import {
  createBrowserActivityAnnouncementStore,
  threadHasBrowserSurface,
} from "./browserActivityReveal";
import { createTabActivationRegistry, type TabActivationRegistry } from "./TabActivation";
import type { WorkspaceSurfaceDropDestination } from "./workspaceTabDragGeometry";

export const SHELL_BOOTSTRAP_TIMEOUT_MS = 10_000;

export type ShellControllerStatus =
  | "loading"
  | "ready"
  | "disconnected"
  | "recovery-required"
  | "conflict-reload";

export interface NativeShellHost {
  readonly resetBounds: () => Promise<void> | void;
  readonly openInNewWindow?: (target: ProjectWindowTarget) => Promise<void> | void;
}

export interface ShellControllerOptions {
  readonly bootstrapTimeoutMs?: number;
  readonly client?: ShellClient;
  readonly isNarrow?: boolean;
  readonly nativeHost?: NativeShellHost;
  /**
   * Offers a thread's live Browser session in the right utility dock instead
   * of a workspace pane. The dock is thread-scoped, so the callback answers
   * false when the announcing thread is not the dock's subject — the caller
   * then falls back to a pane reveal.
   */
  readonly openDockBrowser?: (input: {
    readonly threadId: string;
    /**
     * An offer for a new session, not a request: the dock leaves a Browser the
     * person minimised minimised, since its card says the session is there.
     */
    readonly offered: boolean;
    /**
     * The sessions an offer announces (their Browser context ids). A page the
     * person opened themselves is announced too, and is already a tab.
     */
    readonly sessionIds?: ReadonlyArray<string>;
  }) => boolean;
  readonly serverUrl: string;
  readonly windowCapability?: string;
  readonly windowId: WindowId;
}

interface AuthoritativeShell {
  readonly settings: ShellSettings;
  readonly settingsVersion: ShellBootstrap["settingsVersion"];
  readonly workspace: WindowWorkspace;
  readonly workspaceVersion: ShellBootstrap["workspaceVersion"];
  readonly environmentPresentation: EnvironmentPresentationState;
  readonly presentationVersion: ShellBootstrap["presentationVersion"];
}

interface ResizePreview {
  readonly ratio: SplitRatio;
  readonly splitNodeId: LayoutNodeId;
}

interface AnnouncementEvent {
  readonly message: string;
  readonly sequence: number;
}

interface WorkspaceMutation {
  readonly message: string;
  readonly operation: WorkspaceOperation;
  readonly newWindowTarget?: ProjectWindowTarget;
  /**
   * The surface the person just asked for, by the id it will actually carry
   * once the operation lands: the visible surface's own id when the open
   * deduplicates onto an existing pane, the freshly minted id otherwise. The
   * activation registry keys on this so composer focus follows the surface the
   * user sees, not the discarded duplicate.
   */
  readonly activatedSurfaceId?: WorkspaceTabId;
}

type CodeSurfaceTab = Extract<WorkspaceTab, { readonly mode: typeof THREAD_ROUTE.checkout }>;
type CodeSurfaceInput = CodeSurfaceTab extends infer Tab
  ? Tab extends CodeSurfaceTab
    ? Omit<Tab, "id" | "mode">
    : never
  : never;

type SideChatTab = Extract<WorkspaceTab, { readonly kind: "side-chat" }>;
/**
 * Input for opening a persistent preview surface. The renderer receives the
 * opaque target identity from the host preview service; it never synthesizes
 * paths, credentials, or authority tokens. The host reauthorizes the opaque
 * target on every open/chunk/refresh after the surface is journaled.
 */
export interface PreviewTabInput {
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly targetId: PreviewTargetId;
  readonly projectId: ProjectId;
  readonly hostId: PreviewHostId;
  readonly targetKind: PreviewTargetKind;
  readonly opaqueRef: PreviewOpaqueRef;
  readonly displayName: string;
  readonly checkoutThreadId?: ThreadId;
}

/** A subagent to open as a thread of its own, from the thread that started it. */
export interface AgentRunTabInput {
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly runId: AgentRunId;
}

export interface CanvasTabInput {
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly canvasId: CanvasId;
  /** The Canvas's Project, or null for a Chat Canvas owned by its thread. */
  readonly projectId: ProjectId | null;
}

/**
 * The source thread a Side Chat surface asks about. Opening Side Chat from the
 * surface launcher binds the pane's visible thread; a pane showing no thread
 * has nothing to ask about, so the surface is refused rather than opened
 * unbound.
 */
interface SideChatSource {
  readonly threadId: MentionableThreadId;
  readonly title: string;
}

type WorkspaceIntent =
  | { readonly kind: "reopen-content"; readonly paneId: PaneId; readonly surface: WorkspaceTab }
  | { readonly kind: "activate-pane"; readonly paneId: PaneId }
  | { readonly kind: "clear-focus" }
  | { readonly kind: "close-pane"; readonly paneId: PaneId }
  | {
      readonly kind: "open-draft-thread";
      readonly mode: ThreadRoute;
      readonly projectId?: ProjectId;
      readonly unfiled?: true;
    }
  | {
      readonly kind: "open-thread";
      readonly mode: ThreadRoute;
      readonly thread: ThreadPaneTarget;
      readonly hostId?: HostId | undefined;
    }
  | {
      readonly kind: "open-code-surface";
      readonly tab: CodeSurfaceInput;
    }
  | {
      readonly kind: "open-project";
      readonly projectId: ProjectId;
      readonly mode: ThreadRoute;
      readonly title: string;
    }
  | {
      readonly kind: "open-preview";
      readonly tab: PreviewTabInput;
    }
  | {
      readonly kind: "open-canvas";
      readonly tab: CanvasTabInput;
    }
  | {
      readonly kind: "open-side-chat";
      readonly sidecar: SideChatSidecar;
    }
  | {
      readonly kind: "open-agent-run";
      readonly tab: AgentRunTabInput;
    }
  | { readonly kind: "focus-pane"; readonly paneId: PaneId }
  | {
      readonly kind: "open-surface";
      readonly surface: WorkspaceSurfaceKind;
      readonly paneId: PaneId | undefined;
      /** The Browser context this surface must show, when it has one of its own. */
      readonly browserContextId: BrowserContextId | undefined;
    }
  | {
      readonly kind: "replace-pane-surface";
      readonly paneId: PaneId;
      readonly surface: WorkspaceTab;
      readonly projectId?: ProjectId;
    }
  | {
      readonly kind: "split-pane";
      readonly reuseVisible?: true;
      readonly targetPaneId: PaneId;
      readonly orientation: "horizontal" | "vertical";
      readonly placement: "before" | "after";
      /** Omitted for an empty split: the new pane opens on the mode welcome. */
      readonly surface?: WorkspaceTab;
      readonly projectId?: ProjectId;
      /** The first child's share; left out, the panes in that row or column share it equally. */
      readonly ratio?: number;
    }
  | {
      readonly kind: "pin-in-pane";
      readonly surface: WorkspaceTab;
      readonly projectId?: ProjectId;
    }
  | { readonly kind: "reset-layout" }
  /** One step of putting back the panes a reset replaced (see `layoutReplay`). */
  | {
      readonly kind: "replay-layout";
      readonly operation: WorkspaceOperation;
      readonly message: string;
    }
  | {
      readonly kind: "resize-split";
      readonly ratio: SplitRatio;
      readonly splitNodeId: LayoutNodeId;
    }
  | { readonly kind: "set-mode"; readonly mode: ThreadRoute };

type SemanticMutation =
  | {
      readonly kind: "settings";
      readonly patch: Partial<ShellSettings>;
      readonly previousViews: ShellSettings["mobileThreadViews"];
    }
  | { readonly intent: WorkspaceIntent; readonly kind: "workspace" };

function nextAnnouncement(current: AnnouncementEvent, message: string): AnnouncementEvent {
  return { message, sequence: current.sequence + 1 };
}

const settledMutationQueue = Promise.resolve();

export function useShellController(options: ShellControllerOptions) {
  const fallbackClient = useMemo(
    () =>
      createShellClient({
        baseUrl: options.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: options.windowCapability ?? "",
      }),
    [options.serverUrl, options.windowCapability],
  );
  const client = options.client ?? fallbackClient;
  const bootstrapTimeoutMs = options.bootstrapTimeoutMs ?? SHELL_BOOTSTRAP_TIMEOUT_MS;
  const requestGeneration = useRef(0);
  const bootstrapTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const committedShell = useRef<AuthoritativeShell | undefined>(undefined);
  /**
   * The last change on its way to the host that can move the pane in use, with the
   * answer to come. It names the pane only where the person asked for that pane.
   */
  const askedPane = useRef<{
    readonly paneId: string | undefined;
    readonly answer: Promise<boolean>;
  }>(undefined);
  const mutationQueue = useRef<Promise<void>>(settledMutationQueue);
  const activeLoad = useRef<Promise<void> | undefined>(undefined);
  const mounted = useRef(true);
  const tabActivation = useRef(createTabActivationRegistry()).current;
  const browserActivityAnnouncements = useRef(createBrowserActivityAnnouncementStore()).current;
  const [status, setStatus] = useState<ShellControllerStatus>("loading");
  const [authoritative, setAuthoritative] = useState<AuthoritativeShell>();
  const [contentTabs, setContentTabs] = useState<WorkspaceContentTabs>(new Map());
  // Close decisions re-read the row after the person answers an async prompt,
  // when this render's snapshot is already stale.
  const contentTabsRef = useRef(contentTabs);
  contentTabsRef.current = contentTabs;
  /** The workspace and pane tabs the last pane layout reset replaced, for its Undo. */
  const replacedLayout = useRef<
    | { readonly workspace: WindowWorkspace; readonly tabs: WorkspaceContentTabs }
    | "a-start-pane"
    | undefined
  >(undefined);
  const contentStorageKey = workspaceContentStorageKey(options.serverUrl, options.windowId);
  const contentOwner = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (authoritative !== undefined && contentOwner.current === contentStorageKey)
      writeWorkspaceContent(
        contentStorageKey,
        authoritative.workspace,
        contentTabs,
        currentPreviewSet(previewThreads.current),
      );
  }, [authoritative, contentStorageKey, contentTabs]);

  // Threads opened with a single click from the sidebar. A pane keeps one
  // conversation however it was opened (see workspace.md, One conversation to
  // a pane); the preview only decides whether its reference is written to
  // storage. Read at commit time, so a ref rather than state.
  const previewThreads = useRef<ThreadPreview>({});
  // Stable, so the sidebar rows reading them through context do not re-render
  // with every shell render.
  /** The sidebar is about to open this thread with a single click. */
  const openThreadAsPreview = useCallback((threadId: string) => {
    previewThreads.current = { ...previewThreads.current, pending: threadId };
  }, []);
  /** A double click on the thread's row or tab stops it being the preview. */
  const keepThreadTab = useCallback((threadId: string) => {
    const { current, pending } = previewThreads.current;
    previewThreads.current = {
      ...(current === undefined || current === threadId ? {} : { current }),
      ...(pending === undefined || pending === threadId ? {} : { pending }),
    };
    setContentTabs((current) => new Map(current));
  }, []);
  // Changes to the panes asked for and not yet answered by the host.
  const [paneChanges, setPaneChanges] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string>();
  // Why the host refused the last settings change outright; undefined when the
  // same change may be made again.
  const settingsRefusal = useRef<string | undefined>(undefined);
  const [crossContextOffer, setCrossContextOffer] = useState<
    | {
        readonly message: string;
        readonly newWindowProjectId: ProjectId | undefined;
        readonly target: ProjectWindowTarget | undefined;
      }
    | undefined
  >();
  const [announcementEvent, announce] = useReducer(nextAnnouncement, {
    message: "",
    sequence: 0,
  });
  const [settingsSearch, setSettingsSearch] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Settings opens on the page last shown in this window. A ref: only Settings
  // reads it, as it mounts, so turning a page there redraws nothing else.
  const lastSettingsPage = useRef<SettingsSectionId>(undefined);
  const [pendingSettingsDeepLink, setPendingSettingsDeepLink] = useState<
    SettingsDeepLink | undefined
  >();
  const [resizePreview, setResizePreview] = useState<ResizePreview>();

  const load = useCallback(
    (
      reason: "bootstrap" | "retry" | "command-recovery" | "conflict-reload" | "refresh" = "retry",
    ): Promise<void> => {
      const generation = ++requestGeneration.current;
      const isCommandReload = reason === "command-recovery" || reason === "conflict-reload";
      // A re-read while a committed shell is on screen is routine
      // reconciliation — repainting the whole surface as loading made every
      // post-conflict re-read flash "Reloading shell state" over live work.
      // The status only paints when there is no committed shell to show, or
      // when the re-read fails below. A refresh reconciles quietly the same
      // way — the person did not ask for a reload.
      if (reason !== "refresh" && committedShell.current === undefined) {
        setStatus(isCommandReload ? "conflict-reload" : "loading");
      }
      setErrorMessage(undefined);
      setCrossContextOffer(undefined);
      const task = (async () => {
        try {
          const bootstrap = await withTimeout(
            client.bootstrap(),
            bootstrapTimeoutMs,
            bootstrapTimers.current,
          );
          if (!isCurrentRequest(generation, requestGeneration, mounted)) return;
          const next = fromBootstrap(bootstrap);
          const sameContentOwner =
            committedShell.current !== undefined && contentOwner.current === contentStorageKey;
          const previousWorkspace = sameContentOwner
            ? (committedShell.current?.workspace ?? next.workspace)
            : next.workspace;
          if (!sameContentOwner) previewThreads.current = {};
          const restored = sameContentOwner
            ? undefined
            : readWorkspaceContent(contentStorageKey, next.workspace);
          contentOwner.current = contentStorageKey;
          setContentTabs((tabs) =>
            rememberWorkspaceContent(restored ?? tabs, previousWorkspace, next.workspace),
          );
          previewThreads.current = settleThreadPreview(previewThreads.current, next.workspace);
          committedShell.current = next;
          setAuthoritative(next);
          setResizePreview(undefined);
          setStatus("ready");
          if (reason === "conflict-reload") {
            announce("This window was out of date and has been reloaded.");
          } else if (reason === "command-recovery") {
            announce("Octant could not confirm your last action, so this window was reloaded.");
          }
        } catch (error) {
          if (!isCurrentRequest(generation, requestGeneration, mounted)) return;
          const failure = shellFailure(error);
          committedShell.current = undefined;
          setAuthoritative(undefined);
          const message = isCommandReload
            ? `${failure.message} Your pending actions were cancelled. Reconnect, then try them again.`
            : failure.message;
          setErrorMessage(message);
          if (isCommandReload) announce(message);
          setStatus(
            failure.category === "recovery-required" ? "recovery-required" : "disconnected",
          );
        }
      })();
      activeLoad.current = task;
      void task.finally(() => {
        if (activeLoad.current === task) activeLoad.current = undefined;
      });
      return task;
    },
    [bootstrapTimeoutMs, client, options.windowId, contentStorageKey],
  );

  useEffect(() => {
    mounted.current = true;
    void load("bootstrap");
    return () => {
      mounted.current = false;
      requestGeneration.current += 1;
      for (const timer of bootstrapTimers.current) clearTimeout(timer);
      bootstrapTimers.current.clear();
    };
  }, [load]);

  // Settings answers "what did the host remember" — opening it re-reads before
  // showing, and a settings write journaled outside this controller (an
  // always-allow browser approval) arrives as a window event that quietly
  // refreshes versions before the next settings edit would conflict on them.
  useEffect(() => {
    if (settingsOpen) void load("refresh");
  }, [load, settingsOpen]);

  // Settings another window saved (a thread's own Reply detail level, the
  // default) reach this one when it comes back into focus; the host has no
  // settings push. The re-read waits its turn behind queued edits, because a
  // re-read that overtook a save would drop that save's answer.
  useEffect(() => {
    const refresh = () => {
      mutationQueue.current = mutationQueue.current.then(
        () => load("refresh"),
        () => load("refresh"),
      );
    };
    window.addEventListener("focus", refresh);
    window.addEventListener(SHELL_SETTINGS_WRITTEN, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(SHELL_SETTINGS_WRITTEN, refresh);
    };
  }, [load]);

  /**
   * Resolves to whether the mutation actually committed.
   *
   * A conflict is recovered by reloading, which leaves the status `ready`
   * again, so a caller that only awaits this cannot tell a write that landed
   * from one the host discarded. Reporting the outcome lets a caller whose
   * next step depends on this write — first run recording its durable
   * outcome — stop instead of building on a state the host never accepted.
   */
  function enqueueMutation(mutation: SemanticMutation): Promise<boolean> {
    const queued = mutationQueue.current.then(async () => {
      const pendingLoad = activeLoad.current;
      if (pendingLoad !== undefined) await pendingLoad;
      if (!mounted.current) return false;
      const latest = committedShell.current;
      if (latest === undefined) return false;
      setStatus("ready");
      setErrorMessage(undefined);
      setCrossContextOffer(undefined);
      try {
        if (mutation.kind === "settings") {
          // A queued desktop edit can follow a settings refresh from a paired phone.
          if (
            mutation.patch.mobileThreadViews &&
            !sameThreadViews(mutation.previousViews, latest.settings.mobileThreadViews)
          )
            return false;
          return await commitSettings(latest, mutation.patch);
        }
        const workspaceMutation = createWorkspaceMutation(latest, mutation.intent);
        noteSurfaceActivation(tabActivation, workspaceMutation);
        return await commitWorkspaceOperation(
          latest,
          workspaceMutation.operation,
          workspaceMutation.message,
          workspaceMutation.newWindowTarget,
        );
      } catch (error) {
        if (!mounted.current) return false;
        setAuthoritative(committedShell.current);
        await recoverCommandFailure(error);
        return false;
      }
    });
    mutationQueue.current = queued.then(
      () => undefined,
      () => undefined,
    );
    if (mutation.kind === "workspace") {
      const asked = {
        paneId:
          mutation.intent.kind === "activate-pane" ? String(mutation.intent.paneId) : undefined,
        answer: queued,
      };
      askedPane.current = asked;
      void mutationQueue.current.then(() => {
        if (askedPane.current === asked) askedPane.current = undefined;
      });
      setPaneChanges((count) => count + 1);
      void mutationQueue.current.then(() => setPaneChanges((count) => count - 1));
    }
    return queued;
  }

  async function commitWorkspaceOperation(
    previous: AuthoritativeShell,
    operation: WorkspaceOperation,
    message: string,
    requestedTarget?: ProjectWindowTarget,
  ): Promise<boolean> {
    const generation = ++requestGeneration.current;
    const preview = previewWorkspaceOperation(previous.workspace, operation);
    setAuthoritative({ ...previous, workspace: preview });
    setResizePreview(undefined);
    const send = (sent: WorkspaceOperation) =>
      client.execute({
        kind: "apply-workspace-operation",
        windowId: options.windowId,
        expectedVersion: previous.workspaceVersion,
        operation: sent,
      });
    try {
      const result = await send(operation).catch((error: unknown) => {
        // An older host wants the new pane's share named, and splits in halves.
        if (operation.kind !== "split-pane" || operation.ratio !== undefined) throw error;
        if (!refusedAsInvalid(error)) throw error;
        return send({ ...operation, ratio: 0.5 as SplitRatio });
      });
      if (!isCurrentRequest(generation, requestGeneration, mounted)) return false;
      if (result.kind !== "workspace-replaced") throw invalidResult();
      announce(message);
      const next = {
        ...previous,
        workspace: result.workspace,
        workspaceVersion: result.version,
      };
      committedShell.current = next;
      setContentTabs((tabs) => rememberWorkspaceContent(tabs, previous.workspace, next.workspace));
      previewThreads.current = settleThreadPreview(previewThreads.current, next.workspace);
      setAuthoritative(next);
      setStatus("ready");
      setErrorMessage(undefined);
      setCrossContextOffer(undefined);
      return true;
    } catch (error) {
      if (!isCurrentRequest(generation, requestGeneration, mounted)) return false;
      await recoverCommandFailure(error, operation, requestedTarget);
      return false;
    }
  }

  async function recoverCommandFailure(
    error: unknown,
    operation?: WorkspaceOperation,
    requestedTarget?: ProjectWindowTarget,
  ): Promise<void> {
    const failure = shellFailure(error);
    if (failure.category === "invalid" || failure.category === "unsupported") {
      setAuthoritative(committedShell.current);
      setErrorMessage(failure.message);
      setStatus("ready");
      announce(`Octant could not do that. ${failure.message}`);
      return;
    }
    if (failure.category === "cross-context") {
      setAuthoritative(committedShell.current);
      const introduced = operation === undefined ? undefined : introducedSurface(operation);
      const introducedProjectId =
        introduced?.kind === "project" || introduced?.kind === "draft-thread"
          ? introduced.projectId
          : undefined;
      const target =
        requestedTarget ??
        newWindowTargetFromError(error) ??
        (introducedProjectId === undefined
          ? undefined
          : ({ kind: "project", projectId: introducedProjectId } as const));
      setCrossContextOffer({
        message: failure.message,
        newWindowProjectId: target === undefined ? undefined : (target.projectId as ProjectId),
        target,
      });
      setStatus("ready");
      announce(failure.message);
      return;
    }
    if (failure.category === "recovery-required") {
      setAuthoritative(committedShell.current);
      setErrorMessage(failure.message);
      setStatus("recovery-required");
      announce(failure.message);
      return;
    }
    // A reload that stays quiet leaves the current frame on screen; it must be
    // the committed shell, not the optimistic value the rejected write set.
    setAuthoritative(committedShell.current);
    await load(failure.category === "conflict" ? "conflict-reload" : "command-recovery");
  }

  async function setMode(mode: ThreadRoute): Promise<void> {
    await enqueueMutation({ kind: "workspace", intent: { kind: "set-mode", mode } });
  }

  async function openDraftThread(
    mode: ThreadRoute,
    projectId?: ProjectId,
    options?: { readonly unfiled?: true },
  ): Promise<boolean> {
    if (authoritative?.workspace.activeMode !== mode) {
      const changed = await enqueueMutation({
        kind: "workspace",
        intent: { kind: "set-mode", mode },
      });
      if (!changed) return false;
    }
    return enqueueMutation({
      kind: "workspace",
      intent: {
        kind: "open-draft-thread",
        mode,
        ...(projectId === undefined ? {} : { projectId }),
        ...(options?.unfiled === true ? { unfiled: true } : {}),
      },
    });
  }

  async function openThread(
    mode: ThreadRoute,
    { id, title, projectId }: ThreadPaneTarget,
    hostId?: HostId,
  ): Promise<boolean> {
    if (authoritative?.workspace.activeMode !== mode) {
      await enqueueMutation({ kind: "workspace", intent: { kind: "set-mode", mode } });
      if (committedShell.current?.workspace.activeMode !== mode) return false;
    }
    const committed = await enqueueMutation({
      kind: "workspace",
      intent: { kind: "open-thread", mode, thread: { id, title, projectId }, hostId },
    });
    if (!committed) return false;
    const workspace = committedShell.current?.workspace;
    return (
      workspace?.activeMode === mode && findThreadPane(workspace.layouts[mode], id) !== undefined
    );
  }

  async function openCodeWorkerBeside(
    paneId: PaneId,
    threadId: ThreadId,
    title: string,
    projectId: ProjectId,
  ): Promise<void> {
    const surface = threadSurface(THREAD_ROUTE.checkout, { id: threadId, title });
    const committed = await enqueueMutation({
      kind: "workspace",
      intent: {
        kind: "split-pane",
        targetPaneId: paneId,
        orientation: "horizontal",
        placement: "after",
        surface,
        projectId,
        reuseVisible: true,
      },
    });
    if (!committed) return;
    const layout = committedShell.current?.workspace.layouts[THREAD_ROUTE.checkout];
    const opened = layout && findVisibleSurfacePane(layout, surface);
    if (opened !== undefined)
      requestAnimationFrame(() => {
        const pane = document.querySelector<HTMLElement>(
          `[data-workspace-pane-id="${opened.paneId}"]`,
        );
        (
          pane?.querySelector<HTMLElement>('[contenteditable="true"][role="textbox"]') ?? pane
        )?.focus({ preventScroll: true });
      });
  }

  async function activateContentTab(paneId: PaneId, tabId: WorkspaceTabId): Promise<boolean> {
    const surface = contentTabs.get(paneId)?.find((entry) => entry.id === tabId);
    if (surface === undefined) return false;
    return enqueueMutation({
      kind: "workspace",
      intent: { kind: "reopen-content", paneId, surface },
    });
  }

  /**
   * Hands a pane to another of its tabs so its open one can be placed
   * elsewhere, and says whether the pane now shows something else.
   *
   * A tab the row remembers may since have been opened in another pane.
   * Activating that one only focuses the other pane and leaves this pane as
   * it was, so the open tab would then be placed while still shown here and
   * the host would move the whole pane, its row with it. Such a tab is passed
   * over; with no other tab to show, nothing is handed over.
   */
  async function showAnotherContentTab(paneId: PaneId, tabId: WorkspaceTabId): Promise<boolean> {
    const entries = contentTabs.get(paneId) ?? [];
    const index = entries.findIndex((entry) => entry.id === tabId);
    if (index < 0) return false;
    const shell = committedShell.current;
    const layout =
      shell === undefined ? undefined : shell.workspace.layouts[shell.workspace.activeMode];
    const shownElsewhere = (entry: WorkspaceTab): boolean => {
      const shownIn = layout === undefined ? undefined : findVisibleSurfacePane(layout, entry);
      return shownIn !== undefined && String(shownIn.paneId) !== String(paneId);
    };
    // The neighbour a close would show first, then the rest of the row.
    const candidates = [...entries.slice(0, index).toReversed(), ...entries.slice(index + 1)];
    const next = candidates.find((entry) => !shownElsewhere(entry));
    return next === undefined ? false : activateContentTab(paneId, next.id);
  }

  async function closeContentTab(paneId: PaneId, tabId: WorkspaceTabId): Promise<void> {
    const shell = committedShell.current;
    const pane = shell === undefined ? undefined : findPaneInWorkspace(shell.workspace, paneId);
    const entries = contentTabs.get(paneId) ?? [];
    const entry = entries.find((candidate) => candidate.id === tabId);
    const shown = pane !== undefined && pane.surface.id === tabId;
    // The user's Close on a checkout thread's own tab destroys it whether or not
    // the pane currently shows it; moving a tab between panes goes through
    // `forgetMovedContentTab`, which destroys nothing and asks nothing.
    const target = shown ? pane.surface : entry;
    if (target === undefined) return;
    const scope = filesCloseScopeOfSurface(target);
    if (scope !== undefined) {
      if (!(await confirmFilesClose(scope))) return;
      // The person took time to answer; the committed workspace may have
      // moved on. Act only on the target they were asked about, found again
      // where it lives now.
      const latest = committedShell.current;
      const latestPane =
        latest === undefined ? undefined : findPaneInWorkspace(latest.workspace, paneId);
      const latestEntries = contentTabsRef.current.get(paneId) ?? [];
      const indexNow = latestEntries.findIndex((candidate) => candidate.id === tabId);
      const shownNow = latestPane !== undefined && latestPane.surface.id === tabId;
      if (!shownNow && indexNow < 0) return;
      if (shownNow) {
        const neighbor = latestEntries[indexNow - 1] ?? latestEntries[indexNow + 1];
        if (neighbor === undefined) {
          if (!(await removePaneUnchecked(paneId))) return;
        } else if (!(await activateContentTab(paneId, neighbor.id))) return;
      }
    } else if (shown) {
      const index = entries.findIndex((candidate) => candidate.id === tabId);
      const neighbor = entries[index - 1] ?? entries[index + 1];
      if (neighbor === undefined) {
        if (!(await removePaneUnchecked(paneId))) return;
      } else if (!(await activateContentTab(paneId, neighbor.id))) return;
    }
    setContentTabs((current) =>
      new Map(current).set(
        paneId,
        (current.get(paneId) ?? []).filter((entry) => entry.id !== tabId),
      ),
    );
  }

  /**
   * Drops a row entry whose surface finished moving to another pane. Unlike
   * `closeContentTab` it destroys nothing and never asks about drafts: the
   * surface lives on where it was placed.
   */
  function forgetMovedContentTab(paneId: PaneId, tabId: WorkspaceTabId): void {
    setContentTabs((current) =>
      new Map(current).set(
        paneId,
        (current.get(paneId) ?? []).filter((entry) => entry.id !== tabId),
      ),
    );
  }

  async function openCodeSurface(tab: CodeSurfaceInput): Promise<void> {
    if (authoritative?.workspace.activeMode !== THREAD_ROUTE.checkout) {
      await enqueueMutation({
        kind: "workspace",
        intent: { kind: "set-mode", mode: THREAD_ROUTE.checkout },
      });
    }
    await enqueueMutation({ kind: "workspace", intent: { kind: "open-code-surface", tab } });
  }

  async function openProject(
    projectId: ProjectId,
    mode: ThreadRoute,
    title: string,
  ): Promise<boolean> {
    if (authoritative?.workspace.activeMode !== mode) {
      const changed = await enqueueMutation({
        kind: "workspace",
        intent: { kind: "set-mode", mode },
      });
      if (!changed) return false;
    }
    return enqueueMutation({
      kind: "workspace",
      intent: { kind: "open-project", projectId, mode, title },
    });
  }

  async function openPreview(tab: PreviewTabInput): Promise<void> {
    if (authoritative?.workspace.activeMode !== tab.mode) {
      await enqueueMutation({ kind: "workspace", intent: { kind: "set-mode", mode: tab.mode } });
    }
    await enqueueMutation({ kind: "workspace", intent: { kind: "open-preview", tab } });
  }

  /** Opens a subagent as a thread of its own, in the pane the person is working in. */
  async function openAgentRun(tab: AgentRunTabInput): Promise<void> {
    if (authoritative?.workspace.activeMode !== tab.mode) {
      await enqueueMutation({ kind: "workspace", intent: { kind: "set-mode", mode: tab.mode } });
    }
    await enqueueMutation({ kind: "workspace", intent: { kind: "open-agent-run", tab } });
  }

  async function openCanvas(tab: CanvasTabInput): Promise<void> {
    if (authoritative?.workspace.activeMode !== tab.mode) {
      await enqueueMutation({ kind: "workspace", intent: { kind: "set-mode", mode: tab.mode } });
    }
    await enqueueMutation({ kind: "workspace", intent: { kind: "open-canvas", tab } });
  }

  /**
   * Open the Side Chat surface for a sidecar the host has already resolved. The
   * sidecar linkage is the host's answer to "which conversation is this lane",
   * so the surface is journaled with that identity and reopens the same sidecar
   * after a restart instead of minting a second one.
   */
  async function openSideChat(sidecar: SideChatSidecar): Promise<void> {
    if (authoritative?.workspace.activeMode !== sidecar.sourceMode) {
      await enqueueMutation({
        kind: "workspace",
        intent: { kind: "set-mode", mode: sidecar.sourceMode },
      });
    }
    await enqueueMutation({ kind: "workspace", intent: { kind: "open-side-chat", sidecar } });
  }

  function openSettings(deepLink?: SettingsDeepLink): Promise<void> {
    if (deepLink !== undefined) {
      setSettingsSearch("");
      setPendingSettingsDeepLink(deepLink);
    }
    setSettingsOpen(true);
    return Promise.resolve();
  }

  function closeSettings(): void {
    setSettingsOpen(false);
    setPendingSettingsDeepLink(undefined);
  }

  function clearPendingSettingsDeepLink(): void {
    setPendingSettingsDeepLink(undefined);
  }

  /**
   * Open one workspace surface, replacing the target pane's content — or, when
   * the same surface is already visible in some pane, focusing that pane.
   *
   * `browserContextId` names a host-owned Browser context opened for exactly
   * one target — a Local servers Open. Surfaces are deduplicated by that
   * identity together with the thread, so the ordinary Browser surface still
   * reuses the thread's visible pane while every Open of a local server gets a
   * view of its own instead of replacing the previous server's page.
   *
   * Resolves to whether a surface bound to `browserContextId` is committed. A
   * caller that minted a context for this Open must release it when this is
   * `false`: a rejected mutation is recovered rather than thrown, so the call
   * settling is no evidence the context has a close path. An Open naming no
   * context has nothing to confirm and resolves `true`.
   */
  async function openSurface(
    surface: WorkspaceSurfaceKind,
    paneId?: PaneId,
    browserContextId?: BrowserContextId,
  ): Promise<boolean> {
    await enqueueMutation({
      kind: "workspace",
      intent: { kind: "open-surface", surface, paneId, browserContextId },
    });
    return (
      browserContextId === undefined ||
      committedBrowserContextSurface(committedShell.current, browserContextId)
    );
  }

  /**
   * Offer this thread's existing Browser surface for an agent-owned session.
   * The offer is remembered on this window for the thread and session, so a
   * pane remount, a close, or a return to the conversation cannot reopen the
   * same activity. A later disjoint session still surfaces. An already-visible
   * Browser pane for the thread is left in place.
   */
  function revealBrowserActivity(input: {
    readonly paneId?: PaneId;
    readonly sessionIds: ReadonlyArray<string>;
    readonly threadId: string;
  }): void {
    if (browserActivityAnnouncements.remember(input.threadId, input.sessionIds) === "ignore") {
      return;
    }
    openThreadBrowser({ ...input, offered: true });
  }

  /**
   * Show this thread's Browser: where it already is, else in the dock when the
   * thread is the dock's subject, else in the pane the request came from.
   * Unlike an offer, a request the person made is never remembered away.
   */
  function openThreadBrowser(input: {
    readonly paneId?: PaneId;
    readonly threadId: string;
    readonly offered?: boolean;
    readonly sessionIds?: ReadonlyArray<string>;
  }): void {
    const latest = committedShell.current;
    if (latest !== undefined && threadHasBrowserSurface(latest.workspace, input.threadId)) {
      return;
    }
    // The dock is the thread-scoped home for a live tool: when the session
    // belongs to the subject the dock already describes, it opens there
    // instead of replacing the pane the person is reading.
    if (
      options.openDockBrowser?.({
        threadId: input.threadId,
        offered: input.offered === true,
        ...(input.sessionIds === undefined ? {} : { sessionIds: input.sessionIds }),
      }) === true
    ) {
      return;
    }
    void (input.paneId === undefined
      ? openSurface("browser")
      : openSurface("browser", input.paneId));
  }

  async function openSurfaceInSplit(
    surface: WorkspaceSurfaceKind,
    targetPaneId: PaneId,
    browserContextId?: BrowserContextId,
    browserThreadId?: BrowserThreadId,
  ): Promise<boolean> {
    const latest = committedShell.current;
    if (latest === undefined) return false;
    const mode = latest.workspace.activeMode;
    const pane = findPaneInWorkspace(latest.workspace, targetPaneId);
    if (pane === undefined) return false;
    const tab = surfaceTab(
      surface,
      mode,
      surface === "browser"
        ? (browserThreadId ?? boundThreadId(pane.surface))
        : boundThreadId(pane.surface),
      sideChatSource(pane.surface),
      browserContextId,
    );
    if (tab === undefined) return false;
    await splitPane(targetPaneId, "horizontal", "after", tab);
    // Same adoption contract as openSurface: a rejected split is recovered
    // rather than thrown, so only the committed workspace proves a context the
    // caller minted gained a close path.
    return (
      browserContextId === undefined ||
      committedBrowserContextSurface(committedShell.current, browserContextId)
    );
  }

  function dismissCrossContextOffer(): void {
    setCrossContextOffer(undefined);
  }

  async function openCrossContextInNewWindow(): Promise<void> {
    const offer = crossContextOffer;
    if (offer?.target === undefined) return;
    const opener = options.nativeHost?.openInNewWindow;
    if (opener === undefined) return;
    await opener(offer.target);
    setCrossContextOffer(undefined);
  }

  /** Resolves to whether the host accepted the patch. */
  async function updateSettings(patch: Partial<ShellSettings>): Promise<boolean> {
    return await enqueueMutation({
      kind: "settings",
      patch,
      previousViews: authoritative?.settings.mobileThreadViews,
    });
  }

  async function commitSettings(
    previous: AuthoritativeShell,
    patch: Partial<ShellSettings>,
    attempt = 1,
  ): Promise<boolean> {
    const generation = ++requestGeneration.current;
    const settings = { ...previous.settings, ...patch };
    const reconciled = reconcileWorkspaceWithSettings(previous.workspace, settings);
    const optimisticPresentation = normalizeEnvironmentPresentationState({
      byTab: previous.environmentPresentation.byTab,
      byMode: settings.environmentPresentationByMode,
    });
    setAuthoritative({
      ...previous,
      settings,
      workspace: reconciled,
      environmentPresentation: optimisticPresentation,
    });
    try {
      let next: AuthoritativeShell = previous;
      if (reconciled.activeMode !== previous.workspace.activeMode) {
        const workspaceResult = await client.execute({
          kind: "apply-workspace-operation",
          windowId: options.windowId,
          expectedVersion: previous.workspaceVersion,
          operation: { kind: "set-active-mode", mode: reconciled.activeMode },
        });
        if (!isCurrentRequest(generation, requestGeneration, mounted)) return false;
        if (workspaceResult.kind !== "workspace-replaced") throw invalidResult();
        next = {
          ...next,
          workspace: workspaceResult.workspace,
          workspaceVersion: workspaceResult.version,
        };
        committedShell.current = next;
        setAuthoritative({ ...next, settings });
      }
      const result = await sendWithNewField(
        client,
        settings,
        [withoutHomeWidths, withoutVoiceLanguages, withoutHiddenDisplays],
        (sent) =>
          client.execute({
            kind: "replace-settings",
            windowId: options.windowId,
            expectedVersion: previous.settingsVersion,
            settings: sent,
          }),
      );
      if (!isCurrentRequest(generation, requestGeneration, mounted)) return false;
      if (result.kind !== "settings-replaced") throw invalidResult();
      const mergedPresentation = normalizeEnvironmentPresentationState({
        byTab: previous.environmentPresentation.byTab,
        byMode: result.settings.environmentPresentationByMode,
      });
      next = {
        ...next,
        settings: result.settings,
        settingsVersion: result.version,
        environmentPresentation: mergedPresentation,
      };
      committedShell.current = next;
      setAuthoritative(next);
      setStatus("ready");
      setErrorMessage(undefined);
      setCrossContextOffer(undefined);
      return (
        !patch.mobileThreadViews ||
        sameThreadViews(patch.mobileThreadViews, result.settings.mobileThreadViews)
      );
    } catch (error) {
      const failure = shellFailure(error);
      settingsRefusal.current =
        failure.category === "conflict" || failure.category === "unavailable"
          ? undefined
          : failure.message;
      if (!isCurrentRequest(generation, requestGeneration, mounted)) return false;
      if (failure.category !== "conflict") {
        await recoverCommandFailure(error);
        return false;
      }
      // Another window saved first. Read what it saved and put this change on it.
      await load("refresh");
      const newest = committedShell.current;
      if (!mounted.current || newest === undefined) return false;
      if (
        patch.mobileThreadViews !== undefined &&
        !sameThreadViews(previous.settings.mobileThreadViews, newest.settings.mobileThreadViews)
      ) {
        return false;
      }
      if (attempt >= SAVE_ATTEMPTS) {
        announce(
          "That change was not saved, because another window changed the settings at the same time. Make it again to save it.",
        );
        return false;
      }
      return await commitSettings(
        newest,
        reapplyChange(previous.settings, patch, newest.settings),
        attempt + 1,
      );
    }
  }

  /**
   * Make a pane the one this window is about — the pane whose surface the
   * composer, thread controllers, and the right utility dock resolve against.
   * Clicking a pane that is already active, or one showing only the mode
   * welcome, is not a change worth journaling and is skipped here.
   * Resolves to `true` when the pane is active after this call, or `false`
   * when activation was skipped for an ineligible pane or refused by the host.
   */
  async function activatePane(paneId: PaneId): Promise<boolean> {
    const shell = committedShell.current;
    if (shell === undefined) return false;
    const mode = shell.workspace.activeMode;
    const pane = findPane(shell.workspace.layouts[mode], paneId);
    if (pane === undefined || pane.surface.kind === "welcome") return false;
    // The pane last asked for, not the one the host last confirmed: pressing the
    // pane one had just left, while that change was still on its way, did nothing.
    const asked = askedPane.current;
    if (asked?.paneId === String(paneId)) return asked.answer;
    if (asked === undefined && String(shell.workspace.activePaneIds[mode]) === String(paneId)) {
      return true;
    }
    markInteraction("renderer", "pane-activation-requested");
    const committed = await enqueueMutation({
      kind: "workspace",
      intent: { kind: "activate-pane", paneId },
    });
    if (committed) markInteractionAfterPaint("pane-activation");
    return committed;
  }

  /**
   * The Files close scopes a pane covers: the shown surface plus every content
   * tab, deduplicated. A main-area file tab showing instead of the thread's
   * overview does not hide the overview's Files drafts from a pane close.
   */
  function paneFilesScopes(paneId: PaneId, surface: WorkspaceTab): ReadonlyArray<string> {
    const tabs = contentTabsRef.current.get(paneId) ?? [];
    return [
      ...new Set(
        [surface, ...tabs].flatMap((tab) => {
          const scope = filesCloseScopeOfSurface(tab);
          return scope === undefined ? [] : [scope];
        }),
      ),
    ];
  }

  /**
   * Resolves to whether the pane's surface actually left the workspace. When
   * the pane showed the last remaining welcome surface, closing it recreates
   * the default welcome pane and this reports `false` — nothing was lost.
   * A checkout thread's pane first asks about its Files drafts.
   */
  async function closePane(paneId: PaneId): Promise<boolean> {
    const before = committedShell.current;
    const surface =
      before === undefined ? undefined : findPaneInWorkspace(before.workspace, paneId)?.surface;
    if (surface === undefined) return false;
    const scopes = paneFilesScopes(paneId, surface);
    const paneStillStands = (): boolean => {
      const latest = committedShell.current;
      const current =
        latest === undefined ? undefined : findPaneInWorkspace(latest.workspace, paneId);
      if (current?.surface.id !== surface.id) return false;
      const now = paneFilesScopes(paneId, current.surface);
      return now.length === scopes.length && scopes.every((scope) => now.includes(scope));
    };
    // One close decision covers every scope the pane holds: asked per scope,
    // each could let a document slip because another scope here still shows
    // it — the shared-buffer spare must look outside the pane, not inside it.
    if (scopes.length > 0) {
      if (!(await confirmFilesClose(scopes))) return false;
      // The person took time to answer: the pane and the surfaces the
      // removal would cover must still be the same.
      if (!paneStillStands()) return false;
    }
    return removePaneUnchecked(paneId);
  }

  /** The pane removal itself, for callers that already confirmed the same target. */
  async function removePaneUnchecked(paneId: PaneId): Promise<boolean> {
    const before = committedShell.current;
    const surfaceId =
      before === undefined ? undefined : findPaneInWorkspace(before.workspace, paneId)?.surface.id;
    await enqueueMutation({ kind: "workspace", intent: { kind: "close-pane", paneId } });
    const latest = committedShell.current;
    if (latest === undefined || surfaceId === undefined) return false;
    return !workspaceHasSurfaceId(latest.workspace, surfaceId);
  }

  async function splitPane(
    targetPaneId: PaneId,
    orientation: "horizontal" | "vertical",
    placement: "before" | "after" = "after",
    surface?: WorkspaceTab,
    projectId?: ProjectId,
  ): Promise<void> {
    await splitPaneChecked(targetPaneId, orientation, placement, surface, projectId);
  }

  /** `splitPane` that says whether the host took the split, for chained layouts. */
  async function splitPaneChecked(
    targetPaneId: PaneId,
    orientation: "horizontal" | "vertical",
    placement: "before" | "after" = "after",
    surface?: WorkspaceTab,
    projectId?: ProjectId,
    ratio?: number,
  ): Promise<boolean> {
    return enqueueMutation({
      kind: "workspace",
      intent: {
        kind: "split-pane",
        targetPaneId,
        orientation,
        placement,
        ...(surface === undefined ? {} : { surface }),
        ...(projectId === undefined ? {} : { projectId }),
        ...(ratio === undefined ? {} : { ratio }),
      },
    });
  }

  /**
   * Lays two to four tabs out in one pane, in tab order: two side by side,
   * three in equal columns, four as a 2×2 grid (workspace.md, Moving tabs and
   * showing them side by side). Each step is an ordinary command, so a
   * refused placement stops the arrangement where the host refused it.
   */
  async function arrangeSideBySide(
    paneId: PaneId,
    surfaces: ReadonlyArray<WorkspaceTab>,
  ): Promise<void> {
    const [first, second, third, fourth] = surfaces;
    if (first === undefined || second === undefined) return;
    const paneOf = (surface: WorkspaceTab): PaneId | undefined => {
      const shell = committedShell.current;
      if (shell === undefined) return undefined;
      const layout = shell.workspace.layouts[shell.workspace.activeMode];
      return findVisibleSurfacePane(layout, surface)?.paneId;
    };
    const firstPane = paneOf(first);
    if (firstPane !== paneId) {
      // Shown in another pane, the first tab must move here: reopening would
      // only select it where it already is.
      const opened = await enqueueMutation({
        kind: "workspace",
        intent:
          firstPane === undefined
            ? { kind: "reopen-content", paneId, surface: first }
            : { kind: "replace-pane-surface", paneId, surface: first },
      });
      if (!opened) return;
    }
    if (third === undefined) {
      await splitPaneChecked(paneId, "horizontal", "after", second);
    } else if (fourth === undefined) {
      if (!(await splitPaneChecked(paneId, "horizontal", "after", second, undefined, 1 / 3)))
        return;
      const secondPane = paneOf(second);
      if (secondPane !== undefined)
        await splitPaneChecked(secondPane, "horizontal", "after", third);
    } else {
      if (!(await splitPaneChecked(paneId, "horizontal", "after", second))) return;
      if (!(await splitPaneChecked(paneId, "vertical", "after", third))) return;
      const secondPane = paneOf(second);
      if (secondPane !== undefined) await splitPaneChecked(secondPane, "vertical", "after", fourth);
    }
    // The tabs now shown in their own panes leave the row they came from; one
    // a refused split left unplaced stays a tab.
    const moved = surfaces.slice(1, 4).filter((surface) => {
      const placed = paneOf(surface);
      return placed !== undefined && String(placed) !== String(paneId);
    });
    setContentTabs((current) =>
      new Map(current).set(
        paneId,
        (current.get(paneId) ?? []).filter(
          (entry) => !moved.some((surface) => sameWorkspaceSurface(surface, entry)),
        ),
      ),
    );
    if (surfaces.length > 4) {
      announce(
        `Showing the first four side by side; ${String(surfaces.length - 4)} stayed as tabs.`,
      );
    }
  }

  async function replacePaneSurface(
    paneId: PaneId,
    surface: WorkspaceTab,
    projectId?: ProjectId,
  ): Promise<void> {
    await enqueueMutation({
      kind: "workspace",
      intent: {
        kind: "replace-pane-surface",
        paneId,
        surface,
        ...(projectId === undefined ? {} : { projectId }),
      },
    });
  }

  /**
   * Places a thread in a new split pane beside the one this window is about.
   * A thread already visible is activated instead of duplicated. Cross-mode,
   * cross-Project, and cross-host placement is refused so the server never
   * journals a mixed-authority tree.
   */
  async function pinInPane(surface: WorkspaceTab, projectId?: ProjectId): Promise<void> {
    if (committedShell.current?.workspace.focusedPaneId !== undefined) {
      await enqueueMutation({ kind: "workspace", intent: { kind: "clear-focus" } });
    }
    await enqueueMutation({
      kind: "workspace",
      intent: {
        kind: "pin-in-pane",
        surface,
        ...(projectId === undefined ? {} : { projectId }),
      },
    });
  }

  async function dropSurface(
    surface: WorkspaceTab,
    destination: WorkspaceSurfaceDropDestination,
    projectId?: ProjectId,
  ): Promise<boolean> {
    if (destination.kind === "composer" || destination.kind === "sidebar") return false;
    // Cross-Project denial for preview surfaces: a preview carries its own
    // opaque Project binding. Dropping it into a pane whose mode context is
    // bound to a different Project (or no Project) would violate the
    // one-Project invariant. Deny at the renderer so the host never journals
    // a cross-context open; the server still re-checks authority on restore.
    const workspace = authoritative?.workspace;
    if (workspace !== undefined) {
      const targetMode = findPaneMode(workspace, destination.targetPaneId);
      if (
        surface.kind === "preview" &&
        targetMode !== undefined &&
        workspace.contextByMode[targetMode].projectId !== surface.projectId
      ) {
        announce("Preview belongs to a different Project. Open it there instead.");
        return false;
      }
      // A Canvas owned by its thread names no Project, so it drops into any
      // Chat pane.
      if (
        surface.kind === "canvas" &&
        surface.projectId !== null &&
        targetMode !== undefined &&
        workspace.contextByMode[targetMode].projectId !== null &&
        workspace.contextByMode[targetMode].projectId !== surface.projectId
      ) {
        announce("Artifact belongs to a different Project. Open it there instead.");
        return false;
      }
    }
    if (destination.kind === "center") {
      return enqueueMutation({
        kind: "workspace",
        intent: {
          kind: "replace-pane-surface",
          paneId: destination.targetPaneId,
          surface,
          ...(projectId === undefined ? {} : { projectId }),
        },
      });
    }
    const orientation =
      destination.edge === "left" || destination.edge === "right" ? "horizontal" : "vertical";
    const placement =
      destination.edge === "left" || destination.edge === "top" ? "before" : "after";
    return splitPaneChecked(destination.targetPaneId, orientation, placement, surface, projectId);
  }

  function previewSplitResize(splitNodeId: LayoutNodeId, ratio: number): void {
    setResizePreview(() => ({ splitNodeId, ratio: ratio as SplitRatio }));
  }

  async function commitSplitResize(splitNodeId: LayoutNodeId, ratio: number): Promise<void> {
    await enqueueMutation({
      kind: "workspace",
      intent: { kind: "resize-split", splitNodeId, ratio: ratio as SplitRatio },
    });
  }

  async function focusPane(paneId: PaneId): Promise<void> {
    await enqueueMutation({ kind: "workspace", intent: { kind: "focus-pane", paneId } });
  }

  async function clearFocus(): Promise<void> {
    await enqueueMutation({ kind: "workspace", intent: { kind: "clear-focus" } });
  }

  async function resetActiveLayout(): Promise<boolean> {
    const before = committedShell.current?.workspace;
    const tabs = contentTabsRef.current;
    const reset = await enqueueMutation({ kind: "workspace", intent: { kind: "reset-layout" } });
    // A second Reset finds one start pane and leaves the first one's panes to undo.
    if (reset && before !== undefined) {
      if (isStartPane(before.layouts[before.activeMode])) replacedLayout.current ??= "a-start-pane";
      else replacedLayout.current = { workspace: before, tabs };
    }
    return reset;
  }

  /**
   * Puts the panes the last reset replaced back, one ordinary open or split at
   * a time. Resolves to `false` when the person has opened something in that
   * mode since, or when the host refused one of them; what came back stays.
   */
  async function undoLayoutReset(): Promise<boolean> {
    const replaced = replacedLayout.current;
    const now = committedShell.current?.workspace;
    replacedLayout.current = undefined;
    // The reset put a start pane where one stood, so the panes are as they were.
    if (replaced === "a-start-pane") return true;
    if (replaced === undefined || now === undefined) return false;
    const mode = replaced.workspace.activeMode;
    const start = now.layouts[mode];
    if (now.activeMode !== mode || start.kind !== "pane" || !isStartPane(start)) return false;
    const replay = layoutReplay({
      mode,
      layout: replaced.workspace.layouts[mode],
      activePaneId: replaced.workspace.activePaneIds[mode],
      start,
    });
    for (const [index, operation] of replay.steps.entries()) {
      // One sentence for the whole of it: a screen reader need not hear each pane.
      const message = index === replay.steps.length - 1 ? "Pane layout put back." : "";
      if (
        !(await enqueueMutation({
          kind: "workspace",
          intent: { kind: "replay-layout", operation, message },
        }))
      )
        return false;
    }
    // The files and previews opened in a pane are its tabs, kept by this window.
    setContentTabs((current) => {
      const next = new Map(current);
      for (const [paneId, tabs] of replaced.tabs) {
        const target = replay.paneId(paneId);
        if (next.has(target)) next.set(target, tabs);
      }
      return next;
    });
    return true;
  }

  async function resetNativeBounds(): Promise<void> {
    if (options.nativeHost === undefined) return;
    const generation = requestGeneration.current;
    try {
      await options.nativeHost.resetBounds();
    } catch {
      if (generation !== requestGeneration.current) return;
      announce("Unable to reset the window size and position.");
      return;
    }
    if (generation !== requestGeneration.current) return;
    announce("Window size and position reset.");
  }

  const activeLayout = authoritative?.workspace.layouts[authoritative.workspace.activeMode];
  const previewedLayout =
    authoritative !== undefined && activeLayout !== undefined && resizePreview !== undefined
      ? applyWorkspaceOperation(authoritative.workspace, {
          kind: "resize-split",
          mode: authoritative.workspace.activeMode,
          splitNodeId: resizePreview.splitNodeId,
          ratio: resizePreview.ratio,
        }).layouts[authoritative.workspace.activeMode]
      : activeLayout;
  const focusedPaneId = authoritative?.workspace.focusedPaneId;
  const activePaneId =
    authoritative === undefined
      ? undefined
      : authoritative.workspace.activePaneIds[authoritative.workspace.activeMode];
  const isNarrow = options.isNarrow ?? false;
  // The layout the panes mount from keeps its identity until one of its inputs
  // moves; rebuilt on every render it re-rendered every pane with the shell.
  const presentedLayout = useMemo(
    () => presentationLayout(previewedLayout, focusedPaneId, activePaneId, isNarrow),
    [activePaneId, focusedPaneId, isNarrow, previewedLayout],
  );
  // Derive the surface catalog from the live workspace context so the launcher
  // reflects context changes (e.g. first Project open) without a full reload.
  const availableSurfaces =
    authoritative === undefined
      ? undefined
      : buildSurfaceCatalog(authoritative.workspace.contextByMode);

  return {
    activatePane,
    announcement: announcementEvent.message,
    // The host reads a window's checkout threads only in this Project.
    boundCheckoutProjectId:
      authoritative?.workspace.contextByMode[THREAD_ROUTE.checkout].projectId ?? undefined,
    announcementSequence: announcementEvent.sequence,
    availableSurfaces,
    clearFocus,
    clearPendingSettingsDeepLink,
    closeSettings,
    // Bootstrap still carries presentation for journal compatibility. Open or
    // closed is renderer state; this snapshot is never written back.
    environmentPresentation: authoritative?.environmentPresentation,
    presentationVersion: authoritative?.presentationVersion,
    closePane,
    contentTabs,
    activateContentTab,
    showAnotherContentTab,
    closeContentTab,
    forgetMovedContentTab,
    commitSplitResize,
    crossContextOffer,
    dismissCrossContextOffer,
    openCrossContextInNewWindow,
    canOpenCrossContextInNewWindow: options.nativeHost?.openInNewWindow !== undefined,
    arrangeSideBySide,
    dropSurface,
    errorMessage,
    keepThreadTab,
    openThreadAsPreview,
    focusPane,
    pinInPane,
    openDraftThread,
    openThread,
    openCodeWorkerBeside,
    panesChanging: paneChanges > 0,
    openCodeSurface,
    openPreview,
    openCanvas,
    openAgentRun,
    openProject,
    openSideChat,
    openSettings,
    openSurface,
    openSurfaceInSplit,
    revealBrowserActivity,
    openThreadBrowser,
    lastSettingsPage,
    pendingSettingsDeepLink,
    presentedLayout,
    previewSplitResize,
    replacePaneSurface,
    resetActiveLayout,
    undoLayoutReset,
    resetNativeBounds,
    retry: () => load("retry"),
    setMode,
    setSettingsSearch,
    settings: authoritative?.settings,
    settingsOpen,
    settingsSearch,
    splitPane,
    status,
    tabActivation,
    updateSettings,
    readSettingsRefusal: () => settingsRefusal.current,
    workspace: authoritative?.workspace,
    /** The layout as the host last took it; `workspace` can run ahead of it. */
    committedWorkspace: committedShell.current?.workspace,
    workspaceVersion: authoritative?.workspaceVersion,
  };
}

/**
 * Records the surface a workspace intent brings to the front. Every intent is a
 * gesture in this window, so opening, switching to, or focusing a surface is
 * the person asking for it. A restored layout arrives through bootstrap instead
 * and is deliberately never recorded.
 */
function noteSurfaceActivation(registry: TabActivationRegistry, mutation: WorkspaceMutation): void {
  if (mutation.activatedSurfaceId !== undefined) {
    registry.noteActivated(mutation.activatedSurfaceId);
  }
}

function createWorkspaceMutation(
  latest: AuthoritativeShell,
  intent: WorkspaceIntent,
): WorkspaceMutation {
  const mode = latest.workspace.activeMode;
  const layout = latest.workspace.layouts[mode];
  switch (intent.kind) {
    case "reopen-content": {
      if (findPane(layout, intent.paneId) === undefined)
        throw { category: "invalid", message: "This pane is no longer open." };
      return {
        operation: { kind: "open-surface", mode, paneId: intent.paneId, surface: intent.surface },
        message: `${intent.surface.title} selected.`,
        activatedSurfaceId: intent.surface.id,
      };
    }
    case "set-mode":
      if (!enabledModes(latest.settings).includes(intent.mode)) {
        throw {
          category: "unsupported",
          message: `${THREAD_SCOPE_LABELS[intent.mode]} are turned off in Settings.`,
        };
      }
      return {
        operation: { kind: "set-active-mode", mode: intent.mode },
        message: "Workspace selected.",
      };
    case "open-draft-thread": {
      if (intent.mode !== mode) {
        throw {
          category: "invalid",
          message: "This draft belongs to another workspace.",
        };
      }
      // A new task takes the whole window. Started from a split, it would
      // otherwise land in one half, beside a thread the person did not ask to
      // keep in view; the threads that leave the panes stay in the list.
      const surface: WorkspaceTab = {
        kind: "draft-thread",
        id: newTabId(),
        mode,
        title: "New thread",
        ...(intent.projectId === undefined ? {} : { projectId: intent.projectId }),
      };
      if (
        mode === THREAD_ROUTE.text &&
        intent.unfiled === true &&
        latest.workspace.contextByMode[THREAD_ROUTE.text].projectId !== null
      ) {
        return {
          operation: { kind: "switch-project-surface", mode, surface, alone: true },
          message: "New thread draft opened without a Project.",
        };
      }
      // Starting a task in another Project is the person choosing to work
      // there, so the window moves with them, exactly as it does when they
      // open an existing thread from that Project. Without this branch the
      // draft was the one path that answered "open it in a new window", which
      // is a refusal of something they had just asked for.
      if (isDifferentProject(latest.workspace, mode, intent.projectId)) {
        return {
          operation: { kind: "switch-project-surface", mode, surface, alone: true },
          message: "New thread draft opened.",
        };
      }
      const existing = findVisibleSurfacePane(layout, surface);
      return {
        operation: {
          kind: "open-surface",
          mode,
          paneId: (existing ?? preferredPane(latest.workspace, mode)).paneId,
          surface,
          alone: true,
        },
        message: existing === undefined ? "New thread draft opened." : "Draft thread selected.",
        activatedSurfaceId: existing?.surface.id ?? surface.id,
      };
    }
    case "open-thread": {
      if (intent.mode !== mode) {
        throw { category: "invalid", message: "This thread belongs to another workspace." };
      }
      const { title, projectId } = intent.thread;
      const surface = threadSurface(mode, intent.thread, intent.hostId);
      const newWindowTarget =
        mode === THREAD_ROUTE.text ? {} : windowTargetForSurface(surface, projectId);
      // Select a visible thread under its own Project. A folderless thread
      // can also leave a Project or bring back a stowed memory-only Project.
      const existing = shownUnderProject(
        latest.workspace,
        mode,
        findVisibleSurfacePane(layout, surface),
        projectId,
      );
      if (
        existing === undefined &&
        (isDifferentProject(latest.workspace, mode, projectId) ||
          (mode === THREAD_ROUTE.text &&
            (projectId === undefined
              ? latest.workspace.contextByMode[THREAD_ROUTE.text].projectId !== null
              : latest.workspace.stowedLayouts.some(
                  (stowed) =>
                    stowed.context.mode === THREAD_ROUTE.text &&
                    stowed.context.projectId === projectId,
                ))))
      ) {
        return {
          operation: { kind: "switch-project-surface", mode, surface },
          message: `${title} opened in this window.`,
          ...newWindowTarget,
        };
      }
      return {
        operation: {
          kind: "open-surface",
          mode,
          paneId: threadTargetPane(latest.workspace, mode, existing, projectId),
          surface,
        },
        message: existing === undefined ? `${title} opened.` : `${title} selected.`,
        activatedSurfaceId: existing?.surface.id ?? surface.id,
        ...newWindowTarget,
      };
    }
    case "open-code-surface": {
      if (mode !== THREAD_ROUTE.checkout) {
        throw {
          category: "invalid",
          message: "This tool is unavailable in the current workspace.",
        };
      }
      // A second terminal for the same thread would otherwise arrive with the
      // same title as the first, leaving two panes nobody can tell apart.
      // A provider terminal keeps its program's name.
      const title =
        intent.tab.kind === "code-terminal" && intent.tab.program === undefined
          ? unusedCodeTerminalTitle(layout, intent.tab.threadId)
          : intent.tab.title;
      const surface = {
        ...intent.tab,
        title,
        id: newTabId(),
        mode: THREAD_ROUTE.checkout,
      } as Extract<WorkspaceTab, { readonly mode: typeof THREAD_ROUTE.checkout }>;
      const existing = findVisibleSurfacePane(layout, surface);
      return {
        operation: {
          kind: "open-surface",
          mode: THREAD_ROUTE.checkout,
          paneId: (existing ?? preferredPane(latest.workspace, THREAD_ROUTE.checkout)).paneId,
          surface,
        },
        message: existing === undefined ? `${title} opened.` : `${intent.tab.title} selected.`,
        activatedSurfaceId: existing?.surface.id ?? surface.id,
      };
    }
    case "open-project": {
      if (intent.mode !== mode) {
        throw { category: "invalid", message: "This Project belongs to another workspace." };
      }
      const surface: WorkspaceTab = {
        kind: "project",
        id: newTabId(),
        projectId: intent.projectId,
        mode,
        title: intent.title,
      };
      if (isDifferentProject(latest.workspace, mode, intent.projectId)) {
        return {
          operation: { kind: "switch-project-surface", mode, surface },
          message: `${intent.title} opened in this window.`,
          newWindowTarget: { kind: "project", projectId: intent.projectId },
        };
      }
      const existing = findVisibleSurfacePane(layout, surface);
      return {
        operation: {
          kind: "open-surface",
          mode,
          paneId: (existing ?? preferredPane(latest.workspace, mode)).paneId,
          surface,
        },
        message: existing === undefined ? `${intent.title} opened.` : `${intent.title} selected.`,
        activatedSurfaceId: existing?.surface.id ?? surface.id,
        newWindowTarget: { kind: "project", projectId: intent.projectId },
      };
    }
    case "open-preview": {
      if (intent.tab.mode !== mode) {
        throw {
          category: "invalid",
          message: "This preview belongs to another workspace.",
        };
      }
      const surface: WorkspaceTab = {
        kind: "preview",
        id: newTabId(),
        mode,
        title: intent.tab.title,
        targetId: intent.tab.targetId,
        projectId: intent.tab.projectId,
        hostId: intent.tab.hostId,
        targetKind: intent.tab.targetKind,
        opaqueRef: intent.tab.opaqueRef,
        displayName: intent.tab.displayName,
        ...(intent.tab.checkoutThreadId === undefined
          ? {}
          : { checkoutThreadId: intent.tab.checkoutThreadId }),
      };
      const existing = findVisibleSurfacePane(layout, surface);
      return {
        operation: {
          kind: "open-surface",
          mode,
          paneId: (existing ?? preferredPane(latest.workspace, mode)).paneId,
          surface,
        },
        message:
          existing === undefined ? `${intent.tab.title} opened.` : `${intent.tab.title} selected.`,
        activatedSurfaceId: existing?.surface.id ?? surface.id,
      };
    }
    case "open-canvas": {
      if (intent.tab.mode !== mode) {
        throw {
          category: "invalid",
          message: "This artifact belongs to another workspace.",
        };
      }
      const surface: WorkspaceTab = {
        kind: "canvas",
        id: newTabId(),
        mode,
        title: intent.tab.title,
        canvasId: intent.tab.canvasId,
        projectId: intent.tab.projectId,
      };
      const existing = findVisibleSurfacePane(layout, surface);
      return {
        operation: {
          kind: "open-surface",
          mode,
          paneId: (existing ?? preferredPane(latest.workspace, mode)).paneId,
          surface,
        },
        message:
          existing === undefined ? `${intent.tab.title} opened.` : `${intent.tab.title} selected.`,
        activatedSurfaceId: existing?.surface.id ?? surface.id,
      };
    }
    case "open-agent-run": {
      if (intent.tab.mode !== mode) {
        throw {
          category: "invalid",
          message: "This agent belongs to another workspace.",
        };
      }
      const surface: WorkspaceTab = {
        kind: "agent-run",
        id: newTabId(),
        mode,
        title: intent.tab.title,
        parentThreadId: intent.tab.parentThreadId,
        runId: intent.tab.runId,
      };
      // The host lets a window read a run only while a pane shows its parent
      // thread, so the subagent opens beside the parent, never over it. A pane
      // already showing one of that thread's subagents takes the next one.
      const existing =
        findVisibleSurfacePane(layout, surface) ??
        findAgentRunPane(layout, String(intent.tab.parentThreadId));
      const parent = findThreadPane(layout, String(intent.tab.parentThreadId));
      if (existing === undefined && parent !== undefined) {
        return {
          operation: {
            kind: "split-pane",
            mode,
            targetPaneId: parent.paneId,
            surface,
            splitNodeId: newLayoutNodeId(),
            newPaneNodeId: newLayoutNodeId(),
            newPaneId: newPaneId(),
            orientation: "horizontal",
            placement: "after",
            ratio: 0.5 as SplitRatio,
          },
          message: `${intent.tab.title} opened beside its thread.`,
          activatedSurfaceId: surface.id,
        };
      }
      return {
        operation: {
          kind: "open-surface",
          mode,
          paneId: (existing ?? preferredPane(latest.workspace, mode)).paneId,
          surface,
        },
        message:
          existing === undefined ? `${intent.tab.title} opened.` : `${intent.tab.title} selected.`,
        activatedSurfaceId: surface.id,
      };
    }
    case "open-side-chat": {
      if (intent.sidecar.sourceMode !== mode) {
        throw {
          category: "invalid",
          message: "This Side Chat belongs to another workspace.",
        };
      }
      const existing = findSideChatPane(layout, intent.sidecar.sourceThreadId);
      // A launcher-opened surface names the source thread but not the sidecar.
      // Record the identity the host just answered so a restart can fail
      // closed instead of silently swapping in a fresh conversation. A surface
      // that already names a different sidecar stays as it is — the pane
      // itself says the restored conversation is gone.
      if (
        existing !== undefined &&
        existing.surface.kind === "side-chat" &&
        existing.surface.sidecarThreadId === undefined
      ) {
        return {
          operation: {
            kind: "set-side-chat-sidecar",
            mode,
            paneId: existing.paneId,
            sidecarThreadId: intent.sidecar.sidecarThreadId,
          },
          message: `${intent.sidecar.title} selected.`,
          activatedSurfaceId: existing.surface.id,
        };
      }
      const surface: SideChatTab = {
        kind: "side-chat",
        id: newTabId(),
        mode,
        title: intent.sidecar.title,
        sourceThreadId: intent.sidecar.sourceThreadId,
        sidecarThreadId: intent.sidecar.sidecarThreadId,
      };
      return {
        operation: {
          kind: "open-surface",
          mode,
          paneId: (existing ?? preferredPane(latest.workspace, mode)).paneId,
          surface,
        },
        message: existing === undefined ? `${surface.title} opened.` : `${surface.title} selected.`,
        activatedSurfaceId: existing?.surface.id ?? surface.id,
      };
    }
    case "open-surface": {
      const pane =
        intent.paneId === undefined
          ? preferredPane(latest.workspace, mode)
          : (findPane(layout, intent.paneId) ?? preferredPane(latest.workspace, mode));
      const surface = surfaceTab(
        intent.surface,
        mode,
        boundThreadId(pane.surface),
        sideChatSource(pane.surface),
        intent.browserContextId,
      );
      if (surface === undefined) {
        throw { category: "unsupported", message: "This surface is not available here." };
      }
      const existing = findVisibleSurfacePane(layout, surface);
      return {
        operation: { kind: "open-surface", mode, paneId: pane.paneId, surface },
        message: `${surface.title} ${existing === undefined ? "opened" : "selected"}.`,
        activatedSurfaceId: existing?.surface.id ?? surface.id,
      };
    }
    case "activate-pane": {
      const pane = findPane(layout, intent.paneId);
      if (pane === undefined || pane.surface.kind === "welcome") {
        throw { category: "invalid", message: "That pane has nothing to focus." };
      }
      // Re-opening the pane's own surface is the activation gesture: the
      // surface is visible, so the host focuses its pane without replacing
      // anything.
      return {
        operation: { kind: "open-surface", mode, paneId: pane.paneId, surface: pane.surface },
        message: `${pane.surface.title} selected.`,
        activatedSurfaceId: pane.surface.id,
      };
    }
    case "close-pane":
      return {
        operation: { kind: "close-pane", mode, paneId: intent.paneId },
        message: "Pane closed.",
      };
    case "replace-pane-surface": {
      refuseCrossAuthority(latest.workspace, mode, intent.surface, intent.projectId);
      const existing = findVisibleSurfacePane(layout, intent.surface);
      return {
        operation: {
          kind: "replace-pane-surface",
          mode,
          paneId: intent.paneId,
          surface: intent.surface,
        },
        message:
          existing === undefined
            ? `${intent.surface.title} opened.`
            : `${intent.surface.title} moved.`,
        activatedSurfaceId: existing?.surface.id ?? intent.surface.id,
        ...windowTargetForSurface(intent.surface, intent.projectId),
      };
    }
    case "split-pane": {
      const requestedSurface = intent.surface ?? workspaceWelcomeSurface(mode, newTabId());
      const surface =
        requestedSurface.kind === "code-terminal"
          ? {
              ...requestedSurface,
              title: unusedCodeTerminalTitle(layout, requestedSurface.threadId),
            }
          : requestedSurface;
      refuseCrossAuthority(latest.workspace, mode, surface, intent.projectId);
      const existing = findVisibleSurfacePane(layout, surface);
      if (intent.reuseVisible && existing !== undefined)
        return createWorkspaceMutation(latest, { kind: "activate-pane", paneId: existing.paneId });
      return {
        operation: {
          kind: "split-pane",
          mode,
          targetPaneId: intent.targetPaneId,
          surface,
          splitNodeId: newLayoutNodeId(),
          newPaneNodeId: newLayoutNodeId(),
          newPaneId: newPaneId(),
          orientation: intent.orientation,
          placement: intent.placement,
          ...(intent.ratio === undefined ? {} : { ratio: intent.ratio as SplitRatio }),
        },
        message: `${intent.orientation === "horizontal" ? "Horizontal" : "Vertical"} split created.`,
        activatedSurfaceId: existing?.surface.id ?? surface.id,
        ...windowTargetForSurface(surface, intent.projectId),
      };
    }
    case "pin-in-pane": {
      refuseCrossAuthority(latest.workspace, mode, intent.surface, intent.projectId);
      const existing = findVisibleSurfacePane(layout, intent.surface);
      if (existing !== undefined) {
        return {
          operation: {
            kind: "open-surface",
            mode,
            paneId: existing.paneId,
            surface: existing.surface,
          },
          message: `${intent.surface.title} selected.`,
          activatedSurfaceId: existing.surface.id,
        };
      }
      const targetPane = preferredPane(latest.workspace, mode);
      return {
        operation: {
          kind: "split-pane",
          mode,
          targetPaneId: targetPane.paneId,
          surface: intent.surface,
          splitNodeId: newLayoutNodeId(),
          newPaneNodeId: newLayoutNodeId(),
          newPaneId: newPaneId(),
          orientation: "horizontal",
          placement: "after",
        },
        message: `${intent.surface.title} pinned.`,
        activatedSurfaceId: intent.surface.id,
        ...windowTargetForSurface(intent.surface, intent.projectId),
      };
    }
    case "resize-split":
      return {
        operation: {
          kind: "resize-split",
          mode,
          splitNodeId: intent.splitNodeId,
          ratio: intent.ratio,
        },
        message: "Split size saved.",
      };
    case "focus-pane":
      return {
        operation: { kind: "focus-pane", mode, paneId: intent.paneId },
        message: "Pane focused.",
      };
    case "clear-focus":
      return {
        operation: { kind: "unfocus-pane", mode },
        message: "Full workspace restored.",
      };
    case "reset-layout":
      return {
        operation: { kind: "reset-mode", mode },
        message: "Pane layout reset.",
      };
    case "replay-layout":
      return { operation: intent.operation, message: intent.message };
  }
}

/**
 * The surface a workspace operation would introduce, for recovering a
 * cross-context refusal into a "open in a new window" offer.
 */
function introducedSurface(operation: WorkspaceOperation): WorkspaceTab | undefined {
  switch (operation.kind) {
    case "open-surface":
    case "switch-project-surface":
    case "replace-pane-surface":
    case "split-pane":
      return operation.surface;
    default:
      return undefined;
  }
}

function fromBootstrap(bootstrap: ShellBootstrap): AuthoritativeShell {
  return {
    settings: bootstrap.settings,
    settingsVersion: bootstrap.settingsVersion,
    workspace: bootstrap.workspace,
    workspaceVersion: bootstrap.workspaceVersion,
    environmentPresentation: bootstrap.environmentPresentation,
    presentationVersion: bootstrap.presentationVersion,
  };
}

/** The settings as a host from before a Home section had a width reads them. */
function withoutHomeWidths(settings: ShellSettings): ShellSettings {
  const sections = settings.homeCards?.sections;
  if (settings.homeCards === undefined || !sections?.some(({ width }) => width !== undefined))
    return settings;
  return {
    ...settings,
    homeCards: {
      ...settings.homeCards,
      sections: sections.map(({ width: _width, ...section }) => section),
    },
  };
}

/** The settings as a host from before a hidden thread row fact kept its display reads them. */
function withoutHiddenDisplays(settings: ShellSettings): ShellSettings {
  const layouts = settings.sidebarRowLayouts;
  if (
    layouts?.projects.hiddenDisplays === undefined &&
    layouts?.activity.hiddenDisplays === undefined
  )
    return settings;
  const { hiddenDisplays: _projects, ...projects } = layouts.projects;
  const { hiddenDisplays: _activity, ...activity } = layouts.activity;
  return { ...settings, sidebarRowLayouts: { projects, activity } };
}

/** The settings as a host from before multiple dictation languages were saved reads them. */
function withoutVoiceLanguages(settings: ShellSettings): ShellSettings {
  if (settings.voice.languages === undefined) return settings;
  const { languages: _languages, ...voice } = settings.voice;
  return { ...settings, voice };
}

function shellFailure(error: unknown): { readonly category: string; readonly message: string } {
  if (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    typeof error.category === "string" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return { category: error.category, message: error.message };
  }
  return { category: "unavailable", message: "Octant shell service is unavailable." };
}

function invalidResult(): { readonly category: "unavailable"; readonly message: string } {
  return { category: "unavailable", message: "Shell command returned an unexpected result." };
}

function isCurrentRequest(
  generation: number,
  requestGeneration: { readonly current: number },
  mounted: { readonly current: boolean },
): boolean {
  return mounted.current && generation === requestGeneration.current;
}

async function withTimeout<T>(
  request: Promise<T>,
  timeoutMs: number,
  timers: Set<ReturnType<typeof setTimeout>>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      if (timer !== undefined) timers.delete(timer);
      reject({
        category: "unavailable",
        message: "Octant shell service did not respond in time.",
      });
    }, timeoutMs);
    timers.add(timer);
  });
  try {
    return await Promise.race([request, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(timer);
    }
  }
}

function preferredPane(workspace: WindowWorkspace, mode: ThreadRoute): WorkspacePane {
  const layout = workspace.layouts[mode];
  return (
    (workspace.focusedPaneId === undefined
      ? undefined
      : findPane(layout, workspace.focusedPaneId)) ??
    findPane(layout, workspace.activePaneIds[mode]) ??
    firstPane(layout)
  );
}

/**
 * Where a thread opened from the sidebar lands when it is not already visible:
 * the pane holding the matching draft, so a thread minted from that draft
 * rebinds the same pane, and otherwise the pane the person is working in.
 */
function threadTargetPane(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  existing: WorkspacePane | undefined,
  projectId: ProjectId | undefined,
): PaneId {
  if (existing !== undefined) return existing.paneId;
  const draft = findDraftPane(workspace.layouts[mode], projectId);
  return (draft ?? preferredPane(workspace, mode)).paneId;
}

function firstPane(layout: WorkspaceLayoutNode): WorkspacePane {
  return layout.kind === "pane" ? layout : firstPane(layout.first);
}

function isStartPane(layout: WorkspaceLayoutNode): boolean {
  return layout.kind === "pane" && layout.surface.kind === "welcome";
}

function findPane(layout: WorkspaceLayoutNode, paneId: PaneId): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return String(layout.paneId) === String(paneId) ? layout : undefined;
  }
  return findPane(layout.first, paneId) ?? findPane(layout.second, paneId);
}

function findPaneInWorkspace(
  workspace: WindowWorkspace,
  paneId: PaneId,
): WorkspacePane | undefined {
  for (const mode of THREAD_ROUTES) {
    const found = findPane(workspace.layouts[mode], paneId);
    if (found !== undefined) return found;
  }
  return undefined;
}

function findPaneMode(workspace: WindowWorkspace, paneId: PaneId): ThreadRoute | undefined {
  for (const mode of THREAD_ROUTES) {
    if (findPane(workspace.layouts[mode], paneId) !== undefined) return mode;
  }
  return undefined;
}

function currentPreviewSet(preview: ThreadPreview): ReadonlySet<string> {
  return new Set(preview.current === undefined ? [] : [preview.current]);
}

function findVisibleSurfacePane(
  layout: WorkspaceLayoutNode,
  surface: WorkspaceTab,
): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return sameWorkspaceSurface(layout.surface, surface) ? layout : undefined;
  }
  return (
    findVisibleSurfacePane(layout.first, surface) ?? findVisibleSurfacePane(layout.second, surface)
  );
}

function findDraftPane(
  layout: WorkspaceLayoutNode,
  projectId: ProjectId | undefined,
): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    const surface = layout.surface;
    if (surface.kind !== "draft-thread") return undefined;
    const matches =
      projectId === undefined
        ? surface.projectId === undefined
        : String(surface.projectId) === String(projectId);
    return matches ? layout : undefined;
  }
  return findDraftPane(layout.first, projectId) ?? findDraftPane(layout.second, projectId);
}

/** A pane showing one of this thread's subagents. */
function findAgentRunPane(
  layout: WorkspaceLayoutNode,
  parentThreadId: string,
): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return layout.surface.kind === "agent-run" &&
      String(layout.surface.parentThreadId) === parentThreadId
      ? layout
      : undefined;
  }
  return (
    findAgentRunPane(layout.first, parentThreadId) ??
    findAgentRunPane(layout.second, parentThreadId)
  );
}

/** A pane showing the thread itself. */
function findThreadPane(layout: WorkspaceLayoutNode, threadId: string): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    const surface = layout.surface;
    const shown = surface.kind === "thread" ? String(surface.threadId) : undefined;
    return shown === threadId ? layout : undefined;
  }
  return findThreadPane(layout.first, threadId) ?? findThreadPane(layout.second, threadId);
}

function findSideChatPane(
  layout: WorkspaceLayoutNode,
  sourceThreadId: MentionableThreadId,
): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return layout.surface.kind === "side-chat" &&
      String(layout.surface.sourceThreadId) === String(sourceThreadId)
      ? layout
      : undefined;
  }
  return (
    findSideChatPane(layout.first, sourceThreadId) ??
    findSideChatPane(layout.second, sourceThreadId)
  );
}

/**
 * Whether the committed workspace holds a Browser surface bound to exactly this
 * dedicated context.
 *
 * Every mode is searched: the surface lands in whichever mode was authoritative
 * when the mutation committed, and all the caller needs to know is that some
 * pane now owns this context's close path.
 */
function committedBrowserContextSurface(
  shell: AuthoritativeShell | undefined,
  contextId: BrowserContextId,
): boolean {
  if (shell === undefined) return false;
  return Object.values(shell.workspace.layouts).some((layout) =>
    layoutHasBrowserContext(layout, contextId),
  );
}

function layoutHasBrowserContext(
  layout: WorkspaceLayoutNode,
  contextId: BrowserContextId,
): boolean {
  if (layout.kind === "pane") {
    return (
      layout.surface.kind === "browser" && String(layout.surface.contextId) === String(contextId)
    );
  }
  return (
    layoutHasBrowserContext(layout.first, contextId) ||
    layoutHasBrowserContext(layout.second, contextId)
  );
}

function workspaceHasSurfaceId(workspace: WindowWorkspace, surfaceId: WorkspaceTabId): boolean {
  const inLayout = (layout: WorkspaceLayoutNode): boolean =>
    layout.kind === "pane"
      ? String(layout.surface.id) === String(surfaceId)
      : inLayout(layout.first) || inLayout(layout.second);
  return THREAD_ROUTES.some((mode) => inLayout(workspace.layouts[mode]));
}

/**
 * A terminal title for this thread that no visible terminal pane already uses.
 *
 * The first terminal is simply "Terminal"; the next free ordinal names each
 * one after it. Closing a terminal returns its number to the pool, which is
 * what a user reading the workspace expects — the numbers describe the
 * terminals that are open, not how many have ever existed.
 */
function unusedCodeTerminalTitle(layout: WorkspaceLayoutNode, threadId: ThreadId): string {
  const used = new Set(codeTerminalTitles(layout, threadId));
  for (let ordinal = 1; ordinal <= used.size + 1; ordinal += 1) {
    const title = ordinal === 1 ? "Terminal" : `Terminal ${ordinal}`;
    if (!used.has(title)) return title;
  }
  return "Terminal";
}

function codeTerminalTitles(
  layout: WorkspaceLayoutNode,
  threadId: ThreadId,
): ReadonlyArray<string> {
  if (layout.kind === "pane") {
    const surface = layout.surface;
    return surface.kind === "code-terminal" && String(surface.threadId) === String(threadId)
      ? [surface.title]
      : [];
  }
  return [
    ...codeTerminalTitles(layout.first, threadId),
    ...codeTerminalTitles(layout.second, threadId),
  ];
}

function presentationLayout(
  layout: WorkspaceLayoutNode | undefined,
  focusedPaneId: PaneId | undefined,
  activePaneId: PaneId | undefined,
  narrow: boolean,
): WorkspaceLayoutNode | undefined {
  if (layout === undefined) return undefined;
  if (focusedPaneId !== undefined) return findPane(layout, focusedPaneId) ?? firstPane(layout);
  return narrow && activePaneId !== undefined
    ? (findPane(layout, activePaneId) ?? firstPane(layout))
    : layout;
}

/**
 * A shown pane counts as the thread's place only while it holds the thread
 * under the thread's own Project: its own context, or the lead's when it has
 * none. A pane left showing the thread under another lead is not, and the
 * open moves the window as any open of another Project does.
 */
function shownUnderProject(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  pane: WorkspacePane | undefined,
  projectId: ProjectId | undefined,
): WorkspacePane | undefined {
  if (pane === undefined || projectId === undefined) return pane;
  const held = pane.context?.projectId ?? workspace.contextByMode[mode].projectId;
  return held !== null && String(held) === String(projectId) ? pane : undefined;
}

/**
 * The layout shown while the host decides. A placement the renderer cannot
 * judge alone, a pane of another Project whose own bound root only the host
 * resolves, shows the current layout until the host answers instead of being
 * refused here; the host still decides it.
 */
function previewWorkspaceOperation(
  workspace: WindowWorkspace,
  operation: WorkspaceOperation,
): WindowWorkspace {
  try {
    return applyWorkspaceOperation(workspace, operation);
  } catch (error) {
    const placement =
      operation.kind === "open-surface" ||
      operation.kind === "replace-pane-surface" ||
      operation.kind === "split-pane";
    if (placement && error instanceof ShellPolicyRejected) return workspace;
    throw error;
  }
}

function isDifferentProject(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  projectId: ProjectId | undefined,
): boolean {
  if (projectId === undefined) return false;
  const currentProjectId =
    workspace.contextByMode[mode].projectId ??
    workspace.stowedLayouts.find(
      (stowed) => stowed.context.mode === mode && stowed.context.projectId !== null,
    )?.context.projectId;
  return currentProjectId !== undefined && String(currentProjectId) !== String(projectId);
}

function refuseCrossAuthority(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  surface: WorkspaceTab,
  projectId: ProjectId | undefined,
): void {
  const offer = windowTargetForSurface(surface, projectId);
  if ("mode" in surface && surface.mode !== mode) {
    throw {
      category: "cross-context",
      message: "This item belongs to another workspace. Open it in a new window.",
      ...offer,
    };
  }
  if (
    "hostId" in surface &&
    surface.hostId !== undefined &&
    String(surface.hostId) !== String(workspace.contextByMode[mode].host)
  ) {
    throw {
      category: "cross-context",
      message:
        "This surface belongs to a different computer. Open it in a new window to switch computers.",
      ...offer,
    };
  }
  // Another Project of this mode and host joins as its own pane; the host
  // resolves that pane's Project and judges every call on it.
}

function windowTargetForSurface(
  surface: WorkspaceTab,
  projectId: ProjectId | undefined,
): { readonly newWindowTarget: ProjectWindowTarget } | Record<string, never> {
  if (projectId === undefined) return {};
  if (surface.kind === "thread" && surface.mode !== THREAD_ROUTE.text) {
    return {
      newWindowTarget: {
        kind: "project-thread",
        projectId,
        mode: surface.mode,
        threadId: String(surface.threadId),
      },
    };
  }
  return { newWindowTarget: { kind: "project", projectId } };
}

function newWindowTargetFromError(error: unknown): ProjectWindowTarget | undefined {
  if (typeof error !== "object" || error === null || !("newWindowTarget" in error)) {
    return undefined;
  }
  const target = error.newWindowTarget;
  if (typeof target !== "object" || target === null || !("kind" in target)) return undefined;
  if (target.kind === "project" && "projectId" in target && typeof target.projectId === "string") {
    return { kind: "project", projectId: decodeProjectId(target.projectId) };
  }
  if (
    target.kind === "project-thread" &&
    "projectId" in target &&
    typeof target.projectId === "string" &&
    "mode" in target &&
    (target.mode === THREAD_ROUTE.checkout || target.mode === THREAD_ROUTE.folder) &&
    "threadId" in target &&
    typeof target.threadId === "string"
  ) {
    return {
      kind: "project-thread",
      projectId: decodeProjectId(target.projectId),
      mode: target.mode,
      threadId: target.threadId,
    };
  }
  return undefined;
}

function newTabId(): WorkspaceTabId {
  return decodeWorkspaceTabId(crypto.randomUUID());
}

function surfaceTab(
  surface: WorkspaceSurfaceKind,
  mode: ThreadRoute,
  threadId?: BrowserThreadId,
  sideChat?: SideChatSource,
  browserContextId?: BrowserContextId,
): WorkspaceTab | undefined {
  if (surface === "thread") {
    return workspaceWelcomeSurface(mode, newTabId());
  }
  if (surface === "browser") {
    if (mode === THREAD_ROUTE.text || threadId === undefined) return undefined;
    return {
      kind: "browser",
      id: newTabId(),
      mode: mode as FolderBoundRoute,
      title: "Browser",
      threadId,
      ...(browserContextId === undefined ? {} : { contextId: browserContextId }),
    };
  }
  if (surface === "files") {
    if (mode === THREAD_ROUTE.text) return undefined;
    return { kind: "files", id: newTabId(), mode: mode as FolderBoundRoute, title: "Files" };
  }
  if (surface === "side-chat") {
    // Side Chat is always about one thread. With no thread visible in this
    // pane there is nothing to ask about, so the surface is refused rather
    // than opened as a lane that could never name its sidecar.
    if (sideChat === undefined) return undefined;
    return {
      kind: "side-chat",
      id: newTabId(),
      mode,
      title: sideChatTitle(sideChat.title),
      sourceThreadId: sideChat.threadId,
    };
  }
  if (mode !== THREAD_ROUTE.checkout || threadId === undefined) return undefined;
  const checkoutThreadId = decodeThreadId(String(threadId));
  if (surface === "terminal") {
    return {
      kind: "code-terminal",
      id: newTabId(),
      mode: THREAD_ROUTE.checkout,
      title: "Terminal",
      threadId: checkoutThreadId,
      terminalId: decodeCodeTerminalId(crypto.randomUUID()),
    };
  }
  if (surface === "git-review") {
    return {
      kind: "code-git",
      id: newTabId(),
      mode: THREAD_ROUTE.checkout,
      title: "Git",
      threadId: checkoutThreadId,
    };
  }
  if (surface === "diff") {
    return {
      kind: "code-local-review",
      id: newTabId(),
      mode: THREAD_ROUTE.checkout,
      title: "Review",
      threadId: checkoutThreadId,
    };
  }
  return undefined;
}

/**
 * The Files close scope of the thread a surface owns, or nothing when the
 * surface is not a checkout thread's own tab. An overview shares its thread's
 * scope; a file tab keeps a scope of its own so closing the thread's pane
 * leaves a file tab in another pane unasked. The host comes from the
 * surface itself — never the window's focus — so a close asks about the
 * thread it is actually destroying.
 */
function filesCloseScopeOfSurface(surface: WorkspaceTab): string | undefined {
  if (surface.kind === "code-file") {
    return filesCloseTabScope(
      surface.hostId === undefined ? undefined : String(surface.hostId),
      String(surface.threadId),
      String(surface.id),
    );
  }
  if (surface.kind !== "thread" || surface.mode !== THREAD_ROUTE.checkout) return undefined;
  return filesCloseScope(
    surface.hostId === undefined ? undefined : String(surface.hostId),
    String(surface.threadId),
  );
}

function boundThreadId(surface: WorkspaceTab): BrowserThreadId | undefined {
  if (
    (surface.kind !== "thread" || surface.mode === THREAD_ROUTE.text) &&
    surface.kind !== "code-file" &&
    surface.kind !== "code-terminal" &&
    surface.kind !== "code-test" &&
    surface.kind !== "code-git" &&
    surface.kind !== "code-pr" &&
    surface.kind !== "code-local-review" &&
    surface.kind !== "browser"
  ) {
    return undefined;
  }
  if (surface.threadId === undefined) return undefined;
  return surface.threadId as unknown as BrowserThreadId;
}

/**
 * The thread a Side Chat opened from this pane would ask about: the pane's
 * visible thread surface, in any mode. A pane showing no thread yields nothing,
 * so the launcher refuses Side Chat instead of opening a lane about nothing.
 */
function sideChatSource(surface: WorkspaceTab): SideChatSource | undefined {
  if (
    surface.kind !== "thread" &&
    surface.kind !== "code-file" &&
    surface.kind !== "code-terminal" &&
    surface.kind !== "code-test" &&
    surface.kind !== "code-git" &&
    surface.kind !== "code-pr" &&
    surface.kind !== "code-local-review"
  ) {
    return undefined;
  }
  if (surface.threadId === undefined) return undefined;
  let threadId: MentionableThreadId;
  try {
    threadId = decodeMentionableThreadId(String(surface.threadId));
  } catch {
    return undefined;
  }
  return { threadId, title: surface.title };
}

function newLayoutNodeId(): LayoutNodeId {
  return decodeLayoutNodeId(crypto.randomUUID());
}

function newPaneId(): PaneId {
  return decodePaneId(crypto.randomUUID());
}
