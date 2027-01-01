import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { PairedProjectRequest } from "../projects/addRepositoryToComputerContext";
import { PairedThreadBrowser, type ThreadServerPreview } from "../host/PairedThreadBrowser";
import type { CodeOperationId } from "@octant/contracts/code-operations";
import { prepareThreadLink } from "../thread/threadExport";
import { VideoClientContext } from "../video/ThreadVideoClips";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { readContinuationLink } from "../continuity/continuationLink";
import { decodeThreadId, type ThreadId } from "@octant/contracts";
import { ConversationInputClientContext } from "../continuity/ConversationInputs";
import type { CodeCheckoutIdentity, ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import { decodeWorkspaceTabId } from "@octant/contracts/shell";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ThreadWithFolderGrant } from "@octant/contracts/folder-threads";
import { buildModelPickerGroups, type PickerGroup } from "@octant/domain";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { HomePinningContext } from "../home/homePinningContext";
import { CanvasWorkspaceTab } from "../canvas/CanvasWorkspaceTab";
import {
  createFolderlessThreadReadCursorStore,
  useFolderlessThreadController,
} from "../folderless/useFolderlessThreadController";
import { ThreadAsksContext } from "../transcript/threadAsks";
import { CheckoutWorkspace } from "../checkout/CheckoutWorkspace";
import { createCheckoutThreadReadCursorStore } from "../checkout/checkoutThreadControllerState";
import { useCheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { MachineChangeRevisions } from "../polling/useMachineChangeFeed";
import { createThreadReadSync, type ThreadReadSync } from "../threads/threadReadSync";
import { RemoteAccessDefaults, RemoteFolderlessGenerationDefaults } from "./RemoteAccessDefaults";
import { RemoteCoordinatorProposals } from "./RemoteCoordinatorProposals";
import { RemoteProjectTools } from "./RemoteProjectTools";
import { RemoteCodeFiles } from "./RemoteCodeFiles";
import { confirmFilesClose, filesCloseScope } from "../checkout/filesCloseGuard";
import {
  RemoteCodePullRequest,
  RemoteCodeReview,
  RemoteCodeSimulator,
  RemoteCodeTerminal,
  RemotePortForwardsPanel,
  RemoteServerProjectVitals,
  RemoteThreadBrowser,
  RemoteThreadToolPanel,
  type RemoteThreadPortForwards,
  type RemoteThreadTool,
} from "./RemoteThreadTools";
import {
  ServerCodeProjectsContext,
  serverCodeProjectFor,
  useServerCodeProjects,
  useServerCodeProjectsSource,
} from "../projects/serverProjectEntries";
import type { RemoteShellSettingsPort } from "./useRemoteShellSettings";
import { useAppleProjects } from "../apple/useAppleProjects";
import { useDeviceApprovals } from "./deviceApprovals";
import type { CitedFile } from "../markdown/citedFile";
import type { CodeReviewFileRequest } from "../checkout/codeReviewNavigation";
import {
  RemoteCheckoutThreadStart,
  type RemoteCheckoutThreadStartProps,
  type createPairedThreadDraft,
} from "./RemoteThreadStart";
import { PairedProviderAccounts } from "../providers/PairedProviderAccounts";
import { ThreadNativeSetupProvider } from "../providers/ThreadNativeSetupContext";
import { useProviderController } from "../providers/useProviderController";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantButton } from "../ui/base/OctantButton";
import "../styles/machine-connections-map.css";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { createFolderThreadReadCursorStore } from "../folder/folderThreadReadCursors";
import { useFolderThreadNavigation } from "../folder/useFolderThreadNavigation";
import {
  canvasClientFor,
  externalContentClientFor,
  toolCallRecordsClientFor,
  type ExternalContentClientSource,
  type RemoteProductClients,
  type RemoteProductPort,
} from "./remoteProductClients";
import {
  OutsideContentProvider,
  OutsideContentRow,
  type OutsideContentThread,
} from "../composer/OutsideContentNotice";
import { OctantAlert } from "../ui/base/OctantAlert";
import {
  ComposerStashScopeContext,
  type ComposerStashScope,
} from "../composer/ComposerStashControls";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ReplyDetailClient } from "@octant/client-runtime/reply-detail-client";
import type { ReplyDetailLevel, ReplyDetailReading } from "@octant/contracts/shell";
import {
  ReplyDetailContext,
  ReplyDetailSourceContext,
  type ReplyDetailSource,
  type ReplyDetailThread,
} from "../transcript/replyDetail";
import { ThreadNoticesWithoutWindow } from "../shell/threadNotices";
import { ToolCallRecordsClientContext } from "../transcript/toolCallRecordsReader";

const RemoteHarnessQuestions = lazy(() => import("./RemoteHarnessQuestions"));
const RemoteCoordinatorPlaybooksPanel = lazy(() => import("../checkout/CoordinatorPlaybooksPanel"));

const RemoteDesktopPane = lazy(async () => ({
  default: (await import("../desktop/DesktopPane")).DesktopPane,
}));

export interface RemoteWorkspaceProps {
  readonly newThreadDraft?: ReturnType<typeof createPairedThreadDraft> | undefined;
  readonly initialThread?: { readonly mode: ThreadRoute; readonly threadId: string };
  /**
   * Counts each time `initialThread` is asked for again. A new count opens it in
   * the mounted surface, so opening the thread already open keeps its composer.
   */
  readonly initialThreadRequest?: number;
  readonly clients: RemoteProductClients;
  readonly mode: ThreadRoute;
  readonly stashScope?: ComposerStashScope;
  /** False while the session is stale: reads stay visible, sends are refused. */
  readonly connected: boolean;
  /**
   * What the host said of this session. Set for a browser the host's own
   * person paired, which is then offered what the host takes from it alone;
   * absent, the session is shown as restricted.
   */
  readonly actsAsHostPerson?: boolean;
  /**
   * True when this browser was directly paired with the host (at Full,
   * Approve and steer, or Read only), so it can watch and download clips from
   * threads it can open. Absent defaults to `actsAsHostPerson === true`.
   */
  readonly canWatchVideoClips?: boolean;
  /**
   * True for a browser its host's person paired at Full or at Approve and
   * steer: it drives a checkout thread's Simulator and confirms its own actions
   * on the page, where a window confirms natively.
   */
  readonly confirmsOwnActions?: boolean;
  readonly readOnly?: boolean;
  /** Shows each thread its waiting tool prompts; absent, none is shown. */
  readonly extensionClient?: ExtensionClient;
  /**
   * The session's port, for the thread's Restore worktree, which the host
   * takes only from a device its own person paired. The restore client is
   * built where it is used, so a first load carries none.
   */
  readonly worktreePort?: RemoteProductPort;
  /** Port-forward controls for a paired Full-access browser thread. */
  readonly portForwards?: RemoteThreadPortForwards;
  readonly hostName?: string;
  /**
   * The host's change notices, for a browser it says acts as its person. Lists
   * are then read on a notice, with a slow recovery read; absent, each list
   * is read every five seconds while the tab is visible.
   */
  readonly machineChanges?: MachineChangeRevisions;
}

/** How often a browser that follows the feed reads a list on its own, in case a notice was missed. */
const REMOTE_RECOVERY_READ_MS = 30_000;

/**
 * The paired browser's product surface. Each mode mounts the same thread
 * workspace the desktop uses, driven by clients that travel over the remote
 * session; only the thread list around it is this file's own, because the
 * desktop's sidebar is bound to a window the browser does not have.
 */
export function RemoteWorkspace(rawProps: RemoteWorkspaceProps) {
  // The host's own person's Canvas controls ride on the Canvas client only for
  // a session that acts as that person; every surface below reads this one.
  const clients = useMemo(() => {
    const {
      browserAutomation,
      externalContentHostPerson,
      serverProjects,
      terminalSessions,
      ...rest
    } = rawProps.clients;
    const person = rawProps.actsAsHostPerson === true;
    const writablePerson = person && rawProps.readOnly !== true;
    const baseCanvas = canvasClientFor(rawProps.clients, person);
    const canvas = person
      ? { ...baseCanvas, importHtml: baseCanvas.importHtml ?? rawProps.clients.canvasImportHtml }
      : baseCanvas;
    const externalContent = externalContentClientFor(rawProps.clients, writablePerson);
    const readOnlyServerProjects =
      serverProjects === undefined
        ? undefined
        : (() => {
            const { cloudMachinesCommand: _wake, resources: _resources, ...rest } = serverProjects;
            return rest;
          })();
    return {
      ...rest,
      canvas,
      // Captures, Browser prompts, server Projects, and terminal-session handoffs
      // are the host's own person's to read and act on; the host refuses the
      // routes to anyone else. Read-only host-person sessions keep catalog read
      // access for suspended cloud-machine notices without wake or SSH vitals.
      ...(person && browserAutomation !== undefined ? { browserAutomation } : {}),
      ...(writablePerson && serverProjects !== undefined
        ? { serverProjects }
        : person && readOnlyServerProjects !== undefined
          ? { serverProjects: readOnlyServerProjects }
          : {}),
      ...(writablePerson && terminalSessions !== undefined ? { terminalSessions } : {}),
      ...(externalContent === undefined ? {} : { externalContent }),
      ...(writablePerson && externalContentHostPerson !== undefined
        ? { externalContentHostPerson }
        : {}),
    };
  }, [rawProps.clients, rawProps.actsAsHostPerson, rawProps.readOnly]);
  const [selected, setSelected] = useState<RemoteWorkspaceProps["initialThread"]>(
    () => rawProps.initialThread ?? readContinuationLink(globalThis.location?.href ?? ""),
  );
  const requestedMode = rawProps.initialThread?.mode;
  const requestedId = rawProps.initialThread?.threadId;
  useEffect(() => {
    if (requestedMode !== undefined && requestedId !== undefined)
      setSelected({ mode: requestedMode, threadId: requestedId });
  }, [requestedMode, requestedId, rawProps.initialThreadRequest]);
  const props = { ...rawProps, clients, mode: selected?.mode ?? rawProps.mode };
  const replyDetail = useRemoteReplyDetail(
    props.clients.replyDetail,
    props.mode,
    props.actsAsHostPerson === true,
  );
  const toolCallRecordsClient = useMemo(
    () =>
      toolCallRecordsClientFor(
        props.clients,
        props.actsAsHostPerson === true && props.readOnly !== true,
      ),
    [props.clients, props.actsAsHostPerson, props.readOnly],
  );
  return (
    <VideoClientContext.Provider
      value={
        (props.canWatchVideoClips ?? props.actsAsHostPerson === true)
          ? props.clients.videoResults
          : undefined
      }
    >
      <ConversationInputClientContext.Provider value={props.clients.conversationInputs}>
        <ReplyDetailSourceContext.Provider value={replyDetail}>
          <ReplyDetailContext.Provider value={replyDetail.reading.defaultLevel}>
            <ToolCallRecordsClientContext.Provider value={toolCallRecordsClient}>
              <ComposerStashScopeContext.Provider value={props.stashScope}>
                <ThreadNoticesWithoutWindow>
                  <RemoteModeSurface {...props} selected={selected} onSelect={setSelected} />
                </ThreadNoticesWithoutWindow>
              </ComposerStashScopeContext.Provider>
            </ToolCallRecordsClientContext.Provider>
          </ReplyDetailContext.Provider>
        </ReplyDetailSourceContext.Provider>
      </ConversationInputClientContext.Provider>
    </VideoClientContext.Provider>
  );
}

const QUIET_READING: ReplyDetailReading = { defaultLevel: "low", threads: [] };

const FolderlessWorkspace = lazy(() =>
  import("../folderless/FolderlessWorkspace").then((module) => ({
    default: module.FolderlessWorkspace,
  })),
);
const FolderWorkspace = lazy(() =>
  import("../folder/FolderWorkspace").then((module) => ({
    default: module.FolderWorkspace,
  })),
);

/**
 * The host's Reply detail, read over the session: when the workspace opens, on
 * a change of mode, and when the window comes back into focus, so a level set
 * on the computer reaches this browser without a reload. It carries a setter
 * only for a session that acts as the host's person, whose change the host
 * takes on its shell settings route; any other session is offered no menu.
 */
function useRemoteReplyDetail(
  client: ReplyDetailClient,
  mode: ThreadRoute,
  actsAsHostPerson: boolean,
): ReplyDetailSource {
  const [reading, setReading] = useState<ReplyDetailReading>(QUIET_READING);
  useEffect(() => {
    const controller = new AbortController();
    const read = () =>
      void client.read(controller.signal).then((answer) => {
        if (answer !== undefined && !controller.signal.aborted) setReading(answer);
      });
    read();
    window.addEventListener("focus", read);
    return () => {
      controller.abort();
      window.removeEventListener("focus", read);
    };
  }, [client, mode]);
  return useMemo(
    () => ({
      reading,
      ...(actsAsHostPerson
        ? {
            setThreadLevel: (thread: ReplyDetailThread, level: ReplyDetailLevel | undefined) =>
              void client.setThreadLevel(thread, level).then(async (saved) => {
                // A refusal or a change underneath leaves the host's own
                // answer as what is drawn.
                const answer = saved ?? (await client.read());
                if (answer !== undefined) setReading(answer);
              }),
          }
        : {}),
    }),
    [actsAsHostPerson, client, reading],
  );
}

type RemoteThreadReference = NonNullable<RemoteWorkspaceProps["initialThread"]>;

// Tools off is fixed at creation. Keep a positive read across thread switches
// and older list or view responses that omit the flag.
function useToolsOffThreadIds(
  textController: ReturnType<typeof useFolderlessThreadController>,
): ReadonlySet<string> {
  const [known, setKnown] = useState<ReadonlySet<string>>(() => new Set());
  const viewedId = textController.activeView?.thread.toolsOff
    ? textController.activeView.thread.id
    : undefined;
  const ids = useMemo(() => {
    const next = new Set(known);
    if (viewedId !== undefined) next.add(viewedId);
    for (const row of textController.navigation) if (row.toolsOff) next.add(row.threadId);
    return next.size === known.size ? known : next;
  }, [textController.navigation, known, viewedId]);
  if (ids !== known) setKnown(ids);
  return ids;
}

function RemoteModeSurface(
  props: RemoteWorkspaceProps & {
    readonly selected: RemoteThreadReference | undefined;
    readonly onSelect: (thread: RemoteThreadReference) => void;
  },
) {
  const providerController = useProviderController({ client: props.clients.provider });
  // Only a browser the host's own person paired may read or change thread
  // native setup and Project Codex skills; restricted remote sessions keep none.
  const threadNativeSetupServices = useMemo(
    () =>
      props.actsAsHostPerson !== true || providerController.threadNativeSetup === undefined
        ? undefined
        : {
            instances: providerController.instances,
            ...providerController.threadNativeSetup,
          },
    [props.actsAsHostPerson, providerController.instances, providerController.threadNativeSetup],
  );
  const groups = useMemo(() => {
    const forMode = (mode: ThreadRoute) =>
      buildModelPickerGroups({
        instances: providerController.instances,
        observedByInstance: providerController.observedByInstance,
        providerOrder: providerController.defaults.providerOrder,
        hiddenModels: providerController.defaults.hiddenModels,
        mode,
      });
    return {
      [THREAD_ROUTE.text]: forMode(THREAD_ROUTE.text),
      [THREAD_ROUTE.folder]: forMode(THREAD_ROUTE.folder),
      [THREAD_ROUTE.checkout]: forMode(THREAD_ROUTE.checkout),
    };
  }, [
    providerController.instances,
    providerController.observedByInstance,
    providerController.defaults.providerOrder,
    providerController.defaults.hiddenModels,
  ]);
  const serverProjectsClient = useMemo(() => {
    if (
      props.actsAsHostPerson !== true ||
      props.mode === THREAD_ROUTE.text ||
      props.clients.serverProjects === undefined
    ) {
      return undefined;
    }
    if (props.connected && props.readOnly !== true) return props.clients.serverProjects;
    return { read: props.clients.serverProjects.read };
  }, [
    props.actsAsHostPerson,
    props.clients.serverProjects,
    props.connected,
    props.mode,
    props.readOnly,
  ]);
  const serverCheckoutProjects = useServerCodeProjectsSource(serverProjectsClient, undefined);
  const [canvas, setCanvas] = useState<{
    readonly card: CanvasThreadReferenceCard;
    readonly client: RemoteProductClients["canvas"];
    readonly tabId: ReturnType<typeof decodeWorkspaceTabId>;
  }>();
  const onNavigate = () => setCanvas(undefined);
  const onOpenCanvas = (card: CanvasThreadReferenceCard) =>
    setCanvas({
      card,
      client: props.clients.canvas,
      tabId: decodeWorkspaceTabId(crypto.randomUUID()),
    });
  useEffect(() => setCanvas(undefined), [props.mode, props.clients.canvas]);
  const onSelect = ({ mode, threadId }: RemoteThreadReference) => {
    onNavigate();
    props.onSelect({ mode, threadId });
  };
  const common = {
    clients: props.clients,
    machineChanges: props.machineChanges,
    connected: props.connected,
    actsAsHostPerson: props.actsAsHostPerson === true,
    confirmsOwnActions: props.confirmsOwnActions ?? props.actsAsHostPerson === true,
    readOnly: props.readOnly === true,
    extensionClient: props.extensionClient,
    onNavigate,
    onOpenCanvas,
    ...(props.worktreePort === undefined ? {} : { worktreePort: props.worktreePort }),
  };
  const readSync = useRemoteReadSync(common);
  const folderlessThreadId =
    props.selected?.mode === THREAD_ROUTE.text
      ? decodeThreadId(props.selected.threadId)
      : undefined;
  const codeId =
    props.selected?.mode === THREAD_ROUTE.checkout
      ? decodeThreadId(props.selected.threadId)
      : undefined;
  const folderlessThreadReadCursorStore = useMemo(
    () => createFolderlessThreadReadCursorStore(undefined, readSync),
    [readSync],
  );
  const textController = useFolderlessThreadController({
    client: props.clients[THREAD_ROUTE.text],
    ...(folderlessThreadId === undefined ? {} : { activeThreadId: folderlessThreadId }),
    navigationRefreshMs: props.machineChanges ? REMOTE_RECOVERY_READ_MS : 5_000,
    ...(props.machineChanges
      ? { changeRevision: props.machineChanges.navigation[THREAD_ROUTE.text] }
      : {}),
    ...(readSync === undefined
      ? {}
      : { readCursorStore: folderlessThreadReadCursorStore, readSync }),
  });
  const folderThreadReadCursorStore = useMemo(
    () => createFolderThreadReadCursorStore(undefined, readSync),
    [readSync],
  );
  const folderNavigation = useFolderThreadNavigation(props.clients.folderThread, {
    watchedThreadId:
      props.selected?.mode === THREAD_ROUTE.folder ? props.selected.threadId : undefined,
    navigationRefreshMs: props.machineChanges ? REMOTE_RECOVERY_READ_MS : 5_000,
    ...(props.machineChanges
      ? { changeRevision: props.machineChanges.navigation[THREAD_ROUTE.folder] }
      : {}),
    ...(readSync === undefined ? {} : { readCursorStore: folderThreadReadCursorStore, readSync }),
  });
  const codeProps = {
    ...common,
    providerGroups: groups[THREAD_ROUTE.checkout],
    ...(props.portForwards === undefined ? {} : { portForwards: props.portForwards }),
    ...(props.hostName === undefined ? {} : { hostName: props.hostName }),
  };
  const checkoutController = useRemoteCheckoutThreadController(codeProps, codeId);
  const fullAccess = common.actsAsHostPerson && !common.readOnly;
  const toolsOffThreadIds = useToolsOffThreadIds(textController);
  const toolsOff = folderlessThreadId !== undefined && toolsOffThreadIds.has(folderlessThreadId);
  const canShareFolderlessThread =
    folderlessThreadId !== undefined &&
    textController.activeView?.thread.id === folderlessThreadId &&
    !toolsOff;
  const threads = useMemo(
    () =>
      [
        ...textController.navigation
          .filter((row) => fullAccess || !toolsOffThreadIds.has(row.threadId))
          .map((row) => ({ ...row, mode: THREAD_ROUTE.text })),
        ...folderNavigation.navigation.map((row) => ({ ...row, mode: THREAD_ROUTE.folder })),
        ...checkoutController.navigation
          .filter((row) => row.lifecycle === "active" && !row.projectConversation)
          .map((row) => ({ ...row, mode: THREAD_ROUTE.checkout })),
      ].sort(
        (a, b) =>
          Number(b.pinned === true) - Number(a.pinned === true) ||
          (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
      ),
    [
      textController.navigation,
      folderNavigation.navigation,
      checkoutController.navigation,
      fullAccess,
      toolsOffThreadIds,
    ],
  );
  const current = threads.find(
    (row) => row.mode === props.mode && row.threadId === props.selected?.threadId,
  );
  const listedWork =
    props.selected?.mode === THREAD_ROUTE.folder
      ? folderNavigation.bootstrap?.threads.find(
          (thread) => thread.lifecycle === "active" && thread.id === props.selected?.threadId,
        )
      : undefined;
  const selectedController = {
    [THREAD_ROUTE.text]: textController,
    [THREAD_ROUTE.folder]: folderNavigation,
    [THREAD_ROUTE.checkout]: checkoutController,
  }[props.mode];
  const missing =
    textController.status === "disconnected" ||
    folderNavigation.status === "unavailable" ||
    checkoutController.status === "disconnected";
  const loading =
    textController.status === "loading" ||
    folderNavigation.status === "loading" ||
    checkoutController.status === "loading";
  const [draftDestination, setDraftDestination] = useState<FolderBoundRoute | null>();
  const accessDestination = draftDestination === undefined ? props.mode : draftDestination;
  const start = common.readOnly ? null : (
    <RemoteCodeStart
      {...codeProps}
      key={props.newThreadDraft?.owner}
      controller={checkoutController}
      workspace={{
        draft: props.newThreadDraft,
        onDraftDestination: setDraftDestination,
        ...(current?.projectId === undefined
          ? {}
          : { currentProjectId: String(current.projectId), currentTitle: current.title }),
        ...(props.machineChanges === undefined
          ? {}
          : { projectRevision: props.machineChanges.projects }),
        ...(common.actsAsHostPerson
          ? {
              folder: {
                threadClient: props.clients.folderThread,
                turnClient: props.clients.folderTurn,
                providerGroups: groups[THREAD_ROUTE.folder],
                onCreated: (thread: ThreadWithFolderGrant) => {
                  void folderNavigation.refresh();
                  onSelect({ mode: THREAD_ROUTE.folder, threadId: thread.id });
                },
              },
            }
          : {}),
      }}
      onCreated={(thread) => onSelect({ mode: THREAD_ROUTE.checkout, threadId: thread.id })}
    />
  );
  let surface = null;
  if (toolsOff && !fullAccess) {
    surface = <OctantEmpty state="neutral" title="This conversation is unavailable" />;
  } else if (folderlessThreadId !== undefined) {
    surface = (
      <RemoteFolderlessThreadSurface
        {...common}
        controller={textController}
        activeThreadId={folderlessThreadId}
        toolsOff={toolsOff}
        providerGroups={groups[THREAD_ROUTE.text]}
        {...(providerController.snapshot === undefined
          ? {}
          : { providerSnapshot: providerController.snapshot })}
      />
    );
  } else if (listedWork !== undefined) {
    surface = (
      <RemoteFolderSurface
        {...common}
        folderThreadNavigation={folderNavigation}
        activeThread={listedWork}
        providerGroups={groups[THREAD_ROUTE.folder]}
      />
    );
  } else if (codeId !== undefined) {
    surface = (
      <RemoteCheckoutConversation
        {...codeProps}
        controller={checkoutController}
        activeThreadId={codeId}
      />
    );
  }
  return (
    <ServerCodeProjectsContext.Provider value={serverCheckoutProjects}>
      <ThreadNativeSetupProvider services={threadNativeSetupServices}>
        <PairedProviderAccounts
          computer={props.hostName}
          instances={providerController.instances}
          observedByInstance={providerController.observedByInstance}
        >
          <RemoteThreadPane
            mode={props.mode}
            readOnly={common.readOnly}
            threads={threads}
            activeThreadId={props.selected?.threadId}
            shareSnapshot={
              fullAccess &&
              current !== undefined &&
              (current.mode !== THREAD_ROUTE.text || canShareFolderlessThread)
                ? props.clients.shareSnapshot
                : undefined
            }
            onOpenCanvas={onOpenCanvas}
            onSelect={onSelect}
            status={
              threads.length ? "ready" : loading ? "loading" : missing ? "disconnected" : "ready"
            }
            errorMessage={
              selectedController.errorMessage ??
              (missing && threads.length
                ? "Some threads could not be read from this computer."
                : undefined)
            }
            start={start}
          >
            {surface}
          </RemoteThreadPane>
        </PairedProviderAccounts>
      </ThreadNativeSetupProvider>
      {props.actsAsHostPerson === true && props.mode === THREAD_ROUTE.text ? (
        <RemoteFolderlessGenerationDefaults
          connected={props.connected}
          projectClient={props.clients.project}
        />
      ) : null}
      {props.actsAsHostPerson === true &&
      (accessDestination === THREAD_ROUTE.folder || accessDestination === THREAD_ROUTE.checkout) ? (
        <RemoteAccessDefaults
          checkoutThreadClient={props.clients[THREAD_ROUTE.checkout]}
          connected={props.connected}
          key={accessDestination}
          mode={accessDestination}
          projectClient={props.clients.project}
          folderThreadClient={props.clients.folderThread}
        />
      ) : null}
      {props.actsAsHostPerson === true &&
      props.readOnly !== true &&
      props.mode !== THREAD_ROUTE.text ? (
        <RemoteProjectTools
          key={`tools-${props.mode}`}
          mode={props.mode}
          projectBrowserClient={props.clients.projectBrowser}
          projectClient={props.clients.project}
          projectTerminalClient={props.clients.projectTerminal}
          {...(props.clients.serverProjects?.resources === undefined
            ? {}
            : { serverResources: props.clients.serverProjects.resources })}
        />
      ) : null}
      <OctantDialogPresence>
        {canvas === undefined ||
        canvas.client !== props.clients.canvas ||
        canvas.card.scope.mode !== props.mode ? null : (
          <OctantDialog label={canvas.card.title} onClose={() => setCanvas(undefined)} open>
            <HomePinningContext.Provider value={undefined}>
              <CanvasWorkspaceTab
                key={String(canvas.card.canvasId)}
                client={canvas.client}
                tab={{
                  kind: "canvas",
                  id: canvas.tabId,
                  mode: canvas.card.scope.mode,
                  title: canvas.card.title,
                  canvasId: canvas.card.canvasId,
                  projectId: canvas.card.scope.workspace.projectId,
                }}
              />
            </HomePinningContext.Provider>
          </OctantDialog>
        )}
      </OctantDialogPresence>
    </ServerCodeProjectsContext.Provider>
  );
}

interface RemoteSurfaceProps {
  readonly initialThread?: RemoteWorkspaceProps["initialThread"];
  readonly initialThreadRequest?: number;
  readonly clients: RemoteProductClients;
  readonly worktreePort?: RemoteProductPort;
  /** A browser the host's own person paired starts threads as a window does. */
  readonly actsAsHostPerson: boolean;
  readonly confirmsOwnActions?: boolean;
  readonly readOnly?: boolean;
  readonly extensionClient: ExtensionClient | undefined;
  readonly connected: boolean;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  readonly onNavigate: () => void;
  readonly onOpenCanvas: (card: CanvasThreadReferenceCard) => void;
  readonly machineChanges?: MachineChangeRevisions | undefined;
}

/**
 * A browser the host's own person paired posts its reads like a window does, so
 * a host Mark unread clears and Finished clears everywhere. A guest
 * browser gets none: its reads stay on the device.
 */
function useRemoteReadSync(props: {
  readonly actsAsHostPerson: boolean;
  readonly clients: {
    readonly threadReadPositionClient?:
      | RemoteProductClients["threadReadPositionClient"]
      | undefined;
  };
}): ThreadReadSync | undefined {
  const client = props.clients.threadReadPositionClient;
  const enabled = props.actsAsHostPerson;
  return useMemo(
    () =>
      enabled && client !== undefined
        ? createThreadReadSync({ send: (request) => client.send(request) })
        : undefined,
    [enabled, client],
  );
}

function RemoteFolderlessThreadSurface(
  props: RemoteSurfaceProps & {
    readonly providerSnapshot?: ProviderRegistrySnapshot;
    readonly controller: ReturnType<typeof useFolderlessThreadController>;
    readonly activeThreadId: ThreadId;
    readonly toolsOff: boolean;
  },
) {
  const { controller, activeThreadId, toolsOff } = props;
  // The host takes an HTML import only from a device its own person paired,
  // so only that session's Canvas tools offer it.
  const canvasClient = useMemo(
    () =>
      props.actsAsHostPerson
        ? { ...props.clients.canvas, importHtml: props.clients.canvasImportHtml }
        : props.clients.canvas,
    [props.actsAsHostPerson, props.clients.canvas, props.clients.canvasImportHtml],
  );
  return (
    <OutsideContentProvider
      thread={
        toolsOff
          ? undefined
          : pairedOutsideContentThread({
              actsAsHostPerson: props.actsAsHostPerson,
              readOnly: props.readOnly === true,
              clients: props.clients,
              mode: THREAD_ROUTE.text,
              threadId: String(activeThreadId),
            })
      }
    >
      <OutsideContentRow />
      <Suspense fallback={<OctantEmpty state="loading" title="Loading conversation" />}>
        <FolderlessWorkspace
          canvasClient={canvasClient}
          controller={controller}
          {...serviceOfferProps(props)}
          {...(props.extensionClient === undefined
            ? {}
            : { extensionClient: props.extensionClient })}
          {...(props.clients.browserAutomation === undefined
            ? {}
            : { browserAutomationClient: props.clients.browserAutomation })}
          {...(props.actsAsHostPerson && props.readOnly !== true
            ? { memoryProposalClient: props.clients.project }
            : {})}
          narrow
          readOnly={toolsOff || props.readOnly === true}
          onOpenCanvas={props.onOpenCanvas}
          providerGroups={props.providerGroups}
          {...(props.providerSnapshot === undefined
            ? {}
            : { providerSnapshot: props.providerSnapshot })}
        />
      </Suspense>
    </OutsideContentProvider>
  );
}

function pairedQuestions(
  props: RemoteSurfaceProps | RemoteCheckoutSurfaceProps,
  threadId: string,
  updatedAt: string,
) {
  const client = props.clients.harnessQuestions;
  if (
    client === undefined ||
    !props.connected ||
    props.readOnly ||
    !(props.confirmsOwnActions ?? props.actsAsHostPerson)
  )
    return null;
  return (
    <Suspense fallback={null}>
      <RemoteHarnessQuestions client={client} threadId={threadId} updatedAt={updatedAt} />
    </Suspense>
  );
}

function RemoteFolderSurface(
  props: RemoteSurfaceProps & {
    readonly folderThreadNavigation: ReturnType<typeof useFolderThreadNavigation>;
    readonly activeThread: ThreadWithFolderGrant;
  },
) {
  const [desktopOpenedThreadId, setDesktopOpenedThreadId] = useState<string | undefined>(undefined);
  const { activeThread, folderThreadNavigation } = props;
  const serverProjects = useServerCodeProjects();
  const activeServerProject =
    activeThread === undefined
      ? undefined
      : serverCodeProjectFor(serverProjects.folderProjects, activeThread.projectId);
  const serverResources =
    props.actsAsHostPerson && props.readOnly !== true && activeServerProject !== undefined
      ? props.clients.serverProjects?.resources
      : undefined;
  const terminalSessionClient =
    props.actsAsHostPerson && props.readOnly !== true ? props.clients.terminalSessions : undefined;
  const canvasClient = useMemo(
    () =>
      props.actsAsHostPerson
        ? {
            ...props.clients.canvas,
            importHtml: props.clients.canvas.importHtml ?? props.clients.canvasImportHtml,
          }
        : props.clients.canvas,
    [props.actsAsHostPerson, props.clients.canvas, props.clients.canvasImportHtml],
  );
  return (
    <ThreadAsksContext
      value={pairedQuestions(props, String(activeThread.id), activeThread.updatedAt)}
    >
      <OutsideContentProvider
        thread={pairedOutsideContentThread({
          actsAsHostPerson: props.actsAsHostPerson,
          readOnly: props.readOnly === true,
          clients: props.clients,
          mode: THREAD_ROUTE.folder,
          threadId: String(activeThread.id),
        })}
      >
        <OutsideContentRow />
        <RemoteFolderThreadWithTools
          browserClient={props.actsAsHostPerson ? props.clients.browserAutomation : undefined}
          desktopClient={props.connected && !props.readOnly ? props.clients.desktop : undefined}
          onDesktopOpen={() => setDesktopOpenedThreadId(String(activeThread.id))}
          projectId={activeThread.projectId}
          {...(serverResources === undefined ? {} : { serverResources })}
          shellSettingsPort={
            props.actsAsHostPerson ? (props.worktreePort ?? props.clients.threadSecrets) : undefined
          }
          threadId={String(activeThread.id)}
        >
          <Suspense fallback={<OctantEmpty state="loading" title="Loading conversation" />}>
            <FolderWorkspace
              actsAsHostPerson={props.actsAsHostPerson}
              pairedDevice
              readOnly={props.readOnly === true}
              key={String(activeThread.id)}
              {...serviceOfferProps(props)}
              title={activeThread.title}
              threadId={activeThread.id}
              initialThread={activeThread}
              canvasClient={canvasClient}
              {...(props.clients.browserAutomation === undefined
                ? {}
                : { browserAutomationClient: props.clients.browserAutomation })}
              {...(props.clients.desktop === undefined ||
              !props.connected ||
              props.readOnly === true ||
              desktopOpenedThreadId !== String(activeThread.id)
                ? {}
                : { desktopPaneClient: props.clients.desktop })}
              onOpenCanvas={props.onOpenCanvas}
              onOpenCanvasInSidebar={props.onOpenCanvas}
              canvasOpenLabel="Open artifact"
              threadClient={props.clients.folderThread}
              turnClient={props.clients.folderTurn}
              mutationClient={props.clients.workMutation}
              requestClient={props.clients.workRequest}
              pairedThreadSecrets={props.actsAsHostPerson ? props.clients.threadSecrets : undefined}
              {...(terminalSessionClient === undefined ? {} : { terminalSessionClient })}
              {...(props.actsAsHostPerson && props.readOnly !== true
                ? { memoryProposalClient: props.clients.project }
                : {})}
              providerGroups={props.providerGroups}
              {...(props.extensionClient === undefined
                ? {}
                : { extensionClient: props.extensionClient })}
              onThreadUpdated={folderThreadNavigation.applyThread}
            />
          </Suspense>
        </RemoteFolderThreadWithTools>
      </OutsideContentProvider>
    </ThreadAsksContext>
  );
}

/**
 * A folder thread in a paired browser with its Browser and (for a server Project)
 * Vitals beside it, for the host's own person: the same tool row and panel as
 * a checkout thread's.
 */
function RemoteFolderThreadWithTools(props: {
  readonly browserClient: RemoteProductClients["browserAutomation"];
  readonly desktopClient?: RemoteProductClients["desktop"];
  readonly onDesktopOpen?: () => void;
  readonly serverResources?: NonNullable<
    NonNullable<RemoteProductClients["serverProjects"]>["resources"]
  >;
  readonly projectId: ProjectId;
  readonly shellSettingsPort?: RemoteShellSettingsPort | undefined;
  readonly threadId: string;
  readonly children: ReactNode;
}) {
  const [tool, setTool] = useState<"browser" | "vitals">();
  const hasBrowser = props.browserClient !== undefined;
  const hasVitals = props.serverResources !== undefined;
  const hasDesktop = props.desktopClient !== undefined;
  if (!hasBrowser && !hasVitals && !hasDesktop) return <>{props.children}</>;
  const activeTool =
    (tool === "browser" && hasBrowser) || (tool === "vitals" && hasVitals) ? tool : undefined;
  return (
    <>
      <div aria-label="Thread tools" className="remote-thread-tools" role="toolbar">
        {hasBrowser ? (
          <OctantButton
            aria-pressed={activeTool === "browser"}
            onClick={() => setTool(activeTool === "browser" ? undefined : "browser")}
            size="sm"
            type="button"
            variant="secondary"
          >
            Browser
          </OctantButton>
        ) : null}
        {hasVitals ? (
          <OctantButton
            aria-pressed={activeTool === "vitals"}
            onClick={() => setTool(activeTool === "vitals" ? undefined : "vitals")}
            size="sm"
            type="button"
            variant="secondary"
          >
            Vitals
          </OctantButton>
        ) : null}
        {props.desktopClient === undefined ? null : (
          <RemoteThreadDesktop
            client={props.desktopClient}
            key={props.threadId}
            mode={THREAD_ROUTE.folder}
            {...(props.onDesktopOpen === undefined ? {} : { onOpen: props.onDesktopOpen })}
            threadId={props.threadId}
          />
        )}
      </div>
      <div
        className="remote-checkout-thread"
        data-tool={activeTool === undefined ? "closed" : "open"}
      >
        {props.children}
        {activeTool === "browser" && props.browserClient !== undefined ? (
          <RemoteThreadToolPanel onClose={() => setTool(undefined)} title="Browser">
            <RemoteThreadBrowser
              client={props.browserClient}
              key={props.threadId}
              mode={THREAD_ROUTE.folder}
              projectId={props.projectId}
              {...(props.shellSettingsPort === undefined
                ? {}
                : { shellSettingsPort: props.shellSettingsPort })}
              threadId={props.threadId}
            />
          </RemoteThreadToolPanel>
        ) : null}
        {activeTool === "vitals" && props.serverResources !== undefined ? (
          <RemoteThreadToolPanel onClose={() => setTool(undefined)} title="Vitals">
            <RemoteServerProjectVitals
              labelled={false}
              projectId={props.projectId}
              resources={props.serverResources}
            />
          </RemoteThreadToolPanel>
        ) : null}
      </div>
    </>
  );
}

export interface RemoteCheckoutSurfaceProps extends Omit<RemoteSurfaceProps, "clients"> {
  readonly worktreePort?: RemoteProductPort;
  /** Canvas is absent where its routes do not reach the host (a desktop window's paired computer). */
  readonly clients: Pick<RemoteProductClients, typeof THREAD_ROUTE.checkout | "project"> & {
    readonly shareSnapshot?: RemoteProductClients["shareSnapshot"];
    readonly threadReadPositionClient?: RemoteProductClients["threadReadPositionClient"];
    readonly desktop?: RemoteProductClients["desktop"];
    readonly canvas?: RemoteProductClients["canvas"];
    readonly canvasImportHtml?: RemoteProductClients["canvasImportHtml"];
    readonly serviceOffers?: RemoteProductClients["serviceOffers"];
    readonly imageResults?: RemoteProductClients["imageResults"];
    readonly folderBrowse?: RemoteProductClients["folderBrowse"];
    readonly github?: RemoteProductClients["github"];
    readonly githubClone?: RemoteProductClients["githubClone"];
    readonly browserAutomation?: RemoteProductClients["browserAutomation"];
    /** Absent where the Files panel is not offered (a desktop window's paired computer). */
    readonly codeFileListing?: RemoteProductClients["codeFileListing"];
    readonly playbooks?: RemoteProductClients["playbooks"];
    readonly appleToolchain?: RemoteProductClients["appleToolchain"];
    readonly codeOperationApprovals?: RemoteProductClients["codeOperationApprovals"];
    readonly serverProjects?: RemoteProductClients["serverProjects"];
    readonly terminalSessions?: RemoteProductClients["terminalSessions"];
    readonly harnessQuestions?: RemoteProductClients["harnessQuestions"];
    readonly threadSecrets?: RemoteProductClients["threadSecrets"];
    readonly credentialRequests?: RemoteProductClients["credentialRequests"];
    readonly commandCredentials?: RemoteProductClients["commandCredentials"];
    readonly externalContent?: RemoteProductClients["externalContent"];
    readonly externalContentHostPerson?: RemoteProductClients["externalContentHostPerson"];
  };
  /**
   * False in a desktop window showing a paired computer's threads: the page's
   * address names a thread on this computer, never on the other one.
   */
  readonly followsContinuationLink?: boolean;
  /**
   * A thread on this host to open, as chosen in a desktop window's list of its
   * other computers' threads. A new value opens that thread; the person can
   * still pick another one here.
   */
  readonly initialThreadId?: ThreadId;
  readonly onActiveThreadChange?: ((threadId: ThreadId | undefined) => void) | undefined;
  /**
   * Counts each time the desktop asks for `initialThreadId`. Picking the same
   * thread again after the person moved to another one here must still open
   * it, and an unchanged id alone would not.
   */
  readonly initialThreadRequest?: number;
  /** What the open thread shows above its conversation, such as its servers on that computer. */
  /** `checkout` is the thread's checkout as the host's bootstrap names it, when it does. */
  readonly renderThreadExtras?: (
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity | undefined,
    preview: (page: ThreadServerPreview) => void,
  ) => ReactNode;
  readonly onCloneFromThisComputer?: () => void;
  readonly hostName?: string;
  /** Port-forward controls for a paired Full-access browser thread. */
  readonly portForwards?: RemoteThreadPortForwards;
  /** Starts direct pairing from the Watching bar when this window lacks write authority. */
  readonly onConnectToReply?: () => void;
  readonly selectProjectRequest?: PairedProjectRequest;
}

/**
 * A host's checkout threads over a remote session: the list, the start form for a
 * device the host's own person paired, and the open thread. The paired browser
 * shows its host's; a desktop window shows a paired computer's here too.
 */
export function RemoteCheckoutSurface(props: RemoteCheckoutSurfaceProps) {
  const [activeThreadId, setActiveThreadId] = useState<ThreadId | undefined>(() => {
    if (props.initialThread?.mode === THREAD_ROUTE.checkout)
      return decodeThreadId(props.initialThread.threadId);
    if (props.initialThreadId !== undefined) return props.initialThreadId;
    if (props.followsContinuationLink === false) return undefined;
    const link = readContinuationLink(globalThis.location?.href ?? "");
    return link?.mode === THREAD_ROUTE.checkout ? decodeThreadId(link.threadId) : undefined;
  });
  const { initialThreadId, initialThreadRequest, onActiveThreadChange } = props;
  useEffect(() => {
    onActiveThreadChange?.(activeThreadId);
    return () => onActiveThreadChange?.(undefined);
  }, [activeThreadId, onActiveThreadChange]);
  const requestedCode =
    props.initialThread?.mode === THREAD_ROUTE.checkout ? props.initialThread.threadId : undefined;
  useEffect(() => {
    if (requestedCode !== undefined) setActiveThreadId(decodeThreadId(requestedCode));
    else if (initialThreadId !== undefined) setActiveThreadId(initialThreadId);
  }, [requestedCode, initialThreadId, initialThreadRequest]);
  const controller = useRemoteCheckoutThreadController(props, activeThreadId);
  const select = (threadId: string) => {
    props.onNavigate();
    setActiveThreadId(decodeThreadId(threadId));
  };
  return (
    <RemoteThreadPane
      mode={THREAD_ROUTE.checkout}
      readOnly={props.readOnly === true}
      threads={controller.navigation
        .filter((row) => row.lifecycle === "active" && !row.projectConversation)
        .map((row) => ({ ...row, mode: THREAD_ROUTE.checkout }))}
      activeThreadId={activeThreadId}
      shareSnapshot={
        props.actsAsHostPerson && !props.readOnly ? props.clients.shareSnapshot : undefined
      }
      onOpenCanvas={props.onOpenCanvas}
      onSelect={(row) => select(row.threadId)}
      status={controller.status === "disconnected" ? "disconnected" : "ready"}
      errorMessage={controller.errorMessage}
      start={
        props.readOnly ? undefined : (
          <RemoteCodeStart
            {...props}
            controller={controller}
            onCreated={(thread) => select(thread.id)}
          />
        )
      }
    >
      {activeThreadId === undefined ? null : (
        <RemoteCheckoutConversation
          {...props}
          controller={controller}
          activeThreadId={activeThreadId}
        />
      )}
    </RemoteThreadPane>
  );
}

function useRemoteCheckoutThreadController(
  props: RemoteCheckoutSurfaceProps,
  activeThreadId: ThreadId | undefined,
) {
  const readSync = useRemoteReadSync(props);
  const checkoutThreadReadCursorStore = useMemo(
    () => createCheckoutThreadReadCursorStore(undefined, readSync),
    [readSync],
  );
  return useCheckoutThreadController({
    client: props.clients[THREAD_ROUTE.checkout],
    ...(activeThreadId === undefined ? {} : { activeThreadId }),
    navigationRefreshMs: props.machineChanges ? REMOTE_RECOVERY_READ_MS : 5_000,
    ...(props.machineChanges
      ? {
          changeRevision: props.machineChanges.navigation[THREAD_ROUTE.checkout],
          followUpRevision: props.machineChanges.threadFollowUps,
          messageQueueRevision: props.machineChanges.threadMessageQueue,
        }
      : {}),
    ...(readSync === undefined ? {} : { readCursorStore: checkoutThreadReadCursorStore, readSync }),
  });
}

function RemoteCodeStart(
  props: RemoteCheckoutSurfaceProps &
    Pick<RemoteCheckoutThreadStartProps, "controller" | "onCreated" | "workspace">,
) {
  const { controller } = props;
  const terminalSessionClient =
    props.actsAsHostPerson && !props.readOnly ? props.clients.terminalSessions : undefined;
  return (
    <RemoteCheckoutThreadStart
      actsAsHostPerson={props.actsAsHostPerson}
      checkoutThreadClient={props.clients[THREAD_ROUTE.checkout]}
      connected={props.connected}
      controller={controller}
      {...(props.actsAsHostPerson && props.clients.folderBrowse !== undefined
        ? { folderBrowse: props.clients.folderBrowse }
        : {})}
      {...(props.actsAsHostPerson &&
      props.clients.github !== undefined &&
      props.clients.githubClone !== undefined
        ? { github: { client: props.clients.github, cloneClient: props.clients.githubClone } }
        : {})}
      {...(props.hostName === undefined ? {} : { hostName: props.hostName })}
      {...(props.actsAsHostPerson && props.onCloneFromThisComputer !== undefined
        ? { onCloneFromThisComputer: props.onCloneFromThisComputer }
        : {})}
      {...(props.selectProjectRequest === undefined
        ? {}
        : { selectProjectRequest: props.selectProjectRequest })}
      {...(props.workspace === undefined ? {} : { workspace: props.workspace })}
      onCreated={props.onCreated}
      projectClient={props.clients.project}
      providerGroups={props.providerGroups}
      {...(terminalSessionClient === undefined ? {} : { terminalSessionClient })}
    />
  );
}

function RemoteCheckoutConversation(
  props: RemoteCheckoutSurfaceProps & {
    readonly controller: ReturnType<typeof useCheckoutThreadController>;
    readonly activeThreadId: ThreadId;
  },
) {
  const { controller, activeThreadId } = props;
  const [desktopOpenedThreadId, setDesktopOpenedThreadId] = useState<string | undefined>(undefined);
  const [actProjectIds, setActProjectIds] = useState<ReadonlySet<string>>();
  useEffect(() => {
    if (props.actsAsHostPerson || props.readOnly === true || !props.connected) {
      setActProjectIds(undefined);
      return;
    }
    let cancelled = false;
    let inFlight = false;
    const refreshActScope = () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        void props.clients.project
          .bootstrap()
          .then((bootstrap) => {
            if (cancelled) return;
            const ids = new Set(
              bootstrap.active
                .filter(
                  (project) =>
                    project.type === THREAD_ROUTE.checkout && project.lifecycle === "active",
                )
                .map((project) => String(project.id)),
            );
            setActProjectIds((current) => {
              if (
                current !== undefined &&
                current.size === ids.size &&
                [...ids].every((id) => current.has(id))
              ) {
                return current;
              }
              return ids;
            });
          })
          .catch(() => {
            if (!cancelled) setActProjectIds(undefined);
          })
          .finally(() => {
            inFlight = false;
          });
      } catch {
        inFlight = false;
        if (!cancelled) setActProjectIds(undefined);
      }
    };
    // Re-read the Act scope while a thread stays open (matching the code
    // navigation refresh interval) and on window focus so adding or removing
    // the open Project from Act updates Watching mode without reconnecting.
    const stopRefresh = scheduleVisibleInterval(refreshActScope, 5_000, { runImmediately: true });
    window.addEventListener("focus", refreshActScope);
    return () => {
      cancelled = true;
      stopRefresh();
      window.removeEventListener("focus", refreshActScope);
    };
  }, [props.actsAsHostPerson, props.clients.project, props.connected, props.readOnly]);
  const threads = (controller.bootstrap?.threads ?? []).filter(
    (thread) => thread.lifecycle === "active",
  );
  const activeThread = threads.find((thread) => String(thread.id) === String(activeThreadId));
  const checkout = controller.bootstrap?.checkouts.find(
    (item) => item.id === activeThread?.checkoutId,
  );
  const showGit = (controller.activeView?.checkout ?? checkout)?.kind !== "plain-folder";
  const activeThreadInAct =
    activeThread !== undefined &&
    actProjectIds !== undefined &&
    actProjectIds.has(String(activeThread.projectId));
  const watchingActiveThread =
    activeThreadId !== undefined &&
    props.readOnly !== true &&
    !props.actsAsHostPerson &&
    !activeThreadInAct;
  const threadReadOnly = props.readOnly === true || watchingActiveThread;
  const listingClient = props.clients.codeFileListing;
  // A device its person paired at Full or at Approve and steer drives the
  // thread's Simulator and confirms its own actions on this page.
  const confirmsOwnActions =
    (props.confirmsOwnActions ?? props.actsAsHostPerson) && !threadReadOnly;
  const appleClient = confirmsOwnActions ? props.clients.appleToolchain : undefined;
  const deviceApprovals = useDeviceApprovals(
    confirmsOwnActions ? props.clients.codeOperationApprovals : undefined,
  );
  // The Browser's page is the person's to drive, as at a window; its
  // captures, downloads, and prompts are the person's on the host.
  const browserClient =
    props.connected && props.actsAsHostPerson && !threadReadOnly
      ? props.clients.browserAutomation
      : undefined;
  const [localPage, setLocalPage] = useState<{
    threadId: ThreadId;
    page: ThreadServerPreview;
    key: string;
  }>();
  const preview =
    props.connected && localPage?.threadId === activeThread?.id ? localPage : undefined;
  useEffect(() => {
    setLocalPage(undefined);
  }, [activeThreadId, props.connected, props.actsAsHostPerson]);
  const serverProjects = useServerCodeProjects();
  const activeServerProject =
    activeThread === undefined
      ? undefined
      : serverCodeProjectFor(serverProjects.projects, activeThread.projectId);
  const serverResources =
    props.actsAsHostPerson && !threadReadOnly && activeServerProject !== undefined
      ? props.clients.serverProjects?.resources
      : undefined;
  const terminalSessionClient =
    props.actsAsHostPerson && !threadReadOnly ? props.clients.terminalSessions : undefined;
  const shellSettingsPort = props.actsAsHostPerson
    ? (props.worktreePort ?? props.clients.threadSecrets)
    : undefined;
  const canOpenTerminal = props.actsAsHostPerson && !threadReadOnly;
  const [tool, setTool] = useState<RemoteThreadTool>();
  const [playbooksOpen, setPlaybooksOpen] = useState(false);
  const activeTool =
    (!showGit && (tool === "review" || tool === "pull-request")) ||
    (tool === "vitals" && serverResources === undefined) ||
    (tool === "browser" && browserClient === undefined && preview === undefined)
      ? undefined
      : tool;
  useEffect(() => {
    if (tool !== "browser") setLocalPage(undefined);
  }, [tool]);
  const agentBrowser =
    browserClient === undefined || activeThread === undefined ? undefined : (
      <RemoteThreadBrowser
        client={browserClient}
        key={activeThread.id}
        mode={THREAD_ROUTE.checkout}
        projectId={activeThread.projectId}
        {...(shellSettingsPort === undefined ? {} : { shellSettingsPort })}
        threadId={String(activeThread.id)}
      />
    );
  const [attributionTurn, setAttributionTurn] = useState<{
    readonly threadId: ThreadId;
    readonly operationId: CodeOperationId;
  }>();
  const [citedRequest, setCitedRequest] = useState<{ readonly file: CitedFile }>();
  const [reviewRequest, setReviewRequest] = useState<CodeReviewFileRequest>();
  // Another tool unmounts Files, so leaving it asks about unsaved edits as
  // its own close button does, and Cancel keeps it open with them.
  const chooseTool = useCallback(
    (next: RemoteThreadTool | undefined, chosen?: () => void) => {
      if (tool !== "files" || next === "files" || activeThreadId === undefined) {
        setTool(next);
        chosen?.();
        return;
      }
      void confirmFilesClose(filesCloseScope(undefined, String(activeThreadId))).then((ok) => {
        if (!ok) return;
        setTool(next);
        chosen?.();
      });
    },
    [activeThreadId, tool],
  );
  const attributionReveal = useMemo(
    () => ({
      providers: props.providerGroups,
      reveal: (threadId: ThreadId, operationId: CodeOperationId) => {
        if (String(threadId) !== String(activeThreadId)) return;
        chooseTool(undefined, () => setAttributionTurn({ threadId, operationId }));
      },
    }),
    [activeThreadId, chooseTool, props.providerGroups],
  );
  // Only a device offered the Simulator reads the checkout's root for an
  // Xcode project.
  const appleProjects = useAppleProjects(
    listingClient === undefined || appleClient === undefined
      ? {}
      : {
          client: listingClient,
          threadId: controller.activeView?.thread.id,
          checkoutId: controller.activeView?.checkout.id,
          checkoutAvailability: controller.activeView?.checkout.availability,
        },
  );
  const appleProject = appleProjects[0];
  // A cited file or a reviewed turn belongs to the thread that named it;
  // another thread starts clean.
  useEffect(() => {
    setCitedRequest(undefined);
    setReviewRequest(undefined);
  }, [activeThreadId]);
  const codeCanvasClient = useMemo(() => {
    if (props.clients.canvas === undefined) return undefined;
    if (!props.actsAsHostPerson) return props.clients.canvas;
    const importHtml = props.clients.canvas.importHtml ?? props.clients.canvasImportHtml;
    return importHtml === undefined
      ? props.clients.canvas
      : { ...props.clients.canvas, importHtml };
  }, [props.actsAsHostPerson, props.clients.canvas, props.clients.canvasImportHtml]);
  return (
    <ThreadAsksContext
      value={
        activeThread && !threadReadOnly
          ? pairedQuestions(props, String(activeThread.id), activeThread.updatedAt)
          : null
      }
    >
      <OutsideContentProvider
        thread={pairedOutsideContentThread({
          actsAsHostPerson: props.actsAsHostPerson,
          readOnly: threadReadOnly,
          clients: props.clients,
          mode: THREAD_ROUTE.checkout,
          threadId: String(activeThreadId),
        })}
      >
        {watchingActiveThread ? (
          <div className="watching-thread-bar" data-testid="watching-thread-bar" role="status">
            <div className="watching-thread-bar__copy">
              <OctantStatusChip tone="neutral">Watching</OctantStatusChip>
              <span>
                Read-only on {props.hostName ?? "this computer"}. Connect directly to reply, answer
                approvals, or stop turns.
              </span>
            </div>
            {props.onConnectToReply === undefined ? null : (
              <OctantButton
                onClick={props.onConnectToReply}
                size="sm"
                type="button"
                variant="default"
              >
                Connect to reply
              </OctantButton>
            )}
          </div>
        ) : null}
        {activeThread === undefined
          ? null
          : props.renderThreadExtras?.(activeThread, checkout, (page) =>
              chooseTool("browser", () =>
                setLocalPage({ threadId: activeThread.id, page, key: crypto.randomUUID() }),
              ),
            )}
        <OutsideContentRow />
        {activeThread === undefined ? null : (
          <RemoteCoordinatorProposals
            actsAsHostPerson={props.actsAsHostPerson && !threadReadOnly}
            client={props.clients[THREAD_ROUTE.checkout]}
            connected={props.connected}
            thread={activeThread}
          />
        )}
        {activeThread && props.connected && props.clients.desktop && !threadReadOnly && (
          <RemoteThreadDesktop
            key={activeThread.id}
            threadId={activeThread.id}
            client={props.clients.desktop}
            onOpen={() => setDesktopOpenedThreadId(String(activeThread.id))}
          />
        )}
        {activeThread === undefined ? null : (
          <div aria-label="Thread tools" className="remote-thread-tools" role="toolbar">
            {(
              [
                ["files", "Files", listingClient !== undefined],
                ["review", "Review", showGit],
                ["pull-request", "Pull request", showGit && !threadReadOnly],
                ["simulator", "Simulator", appleProject !== undefined && appleClient !== undefined],
                ["browser", "Browser", browserClient !== undefined || preview !== undefined],
                ["vitals", "Vitals", serverResources !== undefined],
                ["terminal", "Terminal", canOpenTerminal],
                [
                  "ports",
                  "Port forwards",
                  props.actsAsHostPerson && !threadReadOnly && props.portForwards !== undefined,
                ],
              ] as const
            ).map(([id, label, offered]) =>
              offered ? (
                <OctantButton
                  aria-pressed={activeTool === id}
                  key={id}
                  onClick={() => chooseTool(activeTool === id ? undefined : id)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {label}
                </OctantButton>
              ) : null,
            )}
            {activeThread.coordinator === true &&
            props.actsAsHostPerson &&
            !threadReadOnly &&
            props.clients.playbooks !== undefined ? (
              <OctantButton
                aria-haspopup="dialog"
                onClick={() => setPlaybooksOpen(true)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Playbooks
              </OctantButton>
            ) : null}
          </div>
        )}
        {playbooksOpen &&
        activeThread?.coordinator === true &&
        props.actsAsHostPerson &&
        !threadReadOnly &&
        props.clients.playbooks !== undefined ? (
          <Suspense fallback={null}>
            <RemoteCoordinatorPlaybooksPanel
              client={props.clients.playbooks}
              coordinatorThreadId={String(activeThread.id)}
              onClose={() => setPlaybooksOpen(false)}
              serverUrl=""
              windowCapability=""
            />
          </Suspense>
        ) : null}
        <div
          className="remote-checkout-thread"
          data-tool={activeTool === undefined ? "closed" : "open"}
        >
          <CheckoutWorkspace
            {...(attributionTurn !== undefined &&
            String(attributionTurn.threadId) === String(activeThreadId)
              ? {
                  revealOperationId: attributionTurn.operationId,
                  onTurnRevealed: () => setAttributionTurn(undefined),
                }
              : {})}
            actsAsHostPerson={props.actsAsHostPerson}
            {...(codeCanvasClient === undefined ? {} : { canvasClient: codeCanvasClient })}
            {...(browserClient === undefined ? {} : { browserAutomationClient: browserClient })}
            {...(props.clients.desktop === undefined ||
            !props.connected ||
            threadReadOnly ||
            desktopOpenedThreadId !== String(activeThreadId)
              ? {}
              : { desktopPaneClient: props.clients.desktop })}
            {...serviceOfferProps(props)}
            onOpenCanvas={props.onOpenCanvas}
            onOpenCanvasInSidebar={props.onOpenCanvas}
            canvasOpenLabel="Open artifact"
            controller={controller}
            {...(props.extensionClient === undefined
              ? {}
              : { extensionClient: props.extensionClient })}
            pairedDevice
            pairedThreadSecrets={props.actsAsHostPerson ? props.clients.threadSecrets : undefined}
            {...(terminalSessionClient === undefined ? {} : { terminalSessionClient })}
            pairedCredentialRequests={
              props.actsAsHostPerson && !threadReadOnly
                ? props.clients.credentialRequests
                : undefined
            }
            commandCredentialsClient={
              props.actsAsHostPerson && !threadReadOnly
                ? props.clients.commandCredentials
                : undefined
            }
            {...(props.actsAsHostPerson && !threadReadOnly
              ? { memoryProposalClient: props.clients.project }
              : {})}
            {...(props.worktreePort === undefined ? {} : { worktreePort: props.worktreePort })}
            {...(listingClient === undefined
              ? {}
              : {
                  onOpenCitedFile: (file: CitedFile) => {
                    setTool("files");
                    setCitedRequest({ file });
                  },
                })}
            {...(showGit
              ? {
                  onOpenReview: (request?: CodeReviewFileRequest) => {
                    chooseTool("review", () => setReviewRequest(request));
                  },
                }
              : {})}
            readOnly={threadReadOnly}
            threadId={activeThreadId}
            providerGroups={props.providerGroups}
          />
          {tool === "files" && listingClient !== undefined && activeThread !== undefined ? (
            <RemoteCodeFiles
              controller={controller}
              attributionReveal={attributionReveal}
              editable={props.actsAsHostPerson && !threadReadOnly}
              key={activeThread.id}
              listingClient={listingClient}
              onClose={() => setTool(undefined)}
              {...(showGit
                ? {
                    onReviewFile: (path: string) =>
                      chooseTool("review", () =>
                        setReviewRequest({ checkoutId: activeThread.checkoutId, path }),
                      ),
                  }
                : {})}
              {...(citedRequest === undefined ? {} : { requestedFile: citedRequest })}
            />
          ) : null}
          {activeTool === "review" && activeThread !== undefined ? (
            <RemoteThreadToolPanel onClose={() => setTool(undefined)} title="Review">
              {deviceApprovals.prompt}
              <RemoteCodeReview
                controller={controller}
                onFullReview={() => setReviewRequest(undefined)}
                key={activeThread.id}
                {...(listingClient === undefined ? {} : { listingClient })}
                {...(reviewRequest === undefined ? {} : { requestedFile: reviewRequest })}
                {...(deviceApprovals.operation === undefined
                  ? {}
                  : { requestApproval: deviceApprovals.operation })}
              />
            </RemoteThreadToolPanel>
          ) : null}
          {activeTool === "pull-request" && !threadReadOnly && activeThread !== undefined ? (
            <RemoteThreadToolPanel onClose={() => setTool(undefined)} title="Pull request">
              {deviceApprovals.prompt}
              <RemoteCodePullRequest
                controller={controller}
                key={activeThread.id}
                {...(browserClient === undefined ? {} : { browserAutomationClient: browserClient })}
                {...(deviceApprovals.operation === undefined
                  ? {}
                  : { requestApproval: deviceApprovals.operation })}
              />
            </RemoteThreadToolPanel>
          ) : null}
          {tool === "simulator" &&
          appleClient !== undefined &&
          appleProject !== undefined &&
          activeThread !== undefined ? (
            <RemoteThreadToolPanel onClose={() => setTool(undefined)} title="Simulator">
              {deviceApprovals.prompt}
              <RemoteCodeSimulator
                client={appleClient}
                controller={controller}
                key={activeThread.id}
                project={appleProject}
                {...(deviceApprovals.apple === undefined
                  ? {}
                  : { requestApproval: deviceApprovals.apple })}
              />
            </RemoteThreadToolPanel>
          ) : null}
          {activeTool === "browser" && activeThread !== undefined ? (
            <RemoteThreadToolPanel
              onClose={() => setTool(undefined)}
              title={
                preview === undefined &&
                props.hostName !== undefined &&
                props.followsContinuationLink === false
                  ? "Agent · " + props.hostName
                  : "Browser"
              }
            >
              {preview === undefined ? (
                agentBrowser
              ) : (
                <PairedThreadBrowser
                  key={preview.key}
                  preview={preview.page}
                  hostName={props.hostName ?? "Other computer"}
                >
                  {agentBrowser}
                </PairedThreadBrowser>
              )}
            </RemoteThreadToolPanel>
          ) : null}
          {activeTool === "vitals" &&
          serverResources !== undefined &&
          activeThread !== undefined ? (
            <RemoteThreadToolPanel onClose={() => setTool(undefined)} title="Vitals">
              <RemoteServerProjectVitals
                labelled={false}
                projectId={activeThread.projectId}
                resources={serverResources}
              />
            </RemoteThreadToolPanel>
          ) : null}
          {tool === "terminal" && canOpenTerminal && activeThread !== undefined ? (
            <RemoteThreadToolPanel onClose={() => setTool(undefined)} title="Terminal">
              <RemoteCodeTerminal controller={controller} key={activeThread.id} />
            </RemoteThreadToolPanel>
          ) : null}
          {tool === "ports" &&
          props.actsAsHostPerson &&
          !threadReadOnly &&
          props.portForwards !== undefined &&
          activeThread !== undefined ? (
            <RemoteThreadToolPanel onClose={() => setTool(undefined)} title="Port forwards">
              <RemotePortForwardsPanel
                hostName={props.hostName ?? "this computer"}
                portForwards={props.portForwards}
              />
            </RemoteThreadToolPanel>
          ) : null}
        </div>
      </OutsideContentProvider>
    </ThreadAsksContext>
  );
}

function RemoteThreadDesktop(props: {
  readonly threadId: string;
  readonly mode?: FolderBoundRoute;
  readonly client: NonNullable<RemoteProductClients["desktop"]>;
  readonly onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <OctantButton
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) props.onOpen?.();
        }}
        variant="secondary"
        size="sm"
      >
        Desktop
      </OctantButton>
      {open && (
        <Suspense fallback={<p role="status">Opening desktop…</p>}>
          <RemoteDesktopPane
            client={props.client}
            {...(props.mode === undefined ? {} : { mode: props.mode })}
            threadId={props.threadId}
          />
        </Suspense>
      )}
    </>
  );
}

function pairedOutsideContentThread(input: {
  readonly actsAsHostPerson: boolean;
  readonly readOnly: boolean;
  readonly clients: ExternalContentClientSource;
  readonly mode: ThreadRoute;
  readonly threadId: string;
}): OutsideContentThread | undefined {
  const client = externalContentClientFor(input.clients, input.actsAsHostPerson && !input.readOnly);
  if (client === undefined || !client.externalContentAvailable) return undefined;
  return { client, mode: input.mode, threadId: input.threadId };
}

function serviceOfferProps({
  actsAsHostPerson,
  clients,
}: Pick<RemoteSurfaceProps, "actsAsHostPerson"> & {
  readonly clients: {
    readonly serviceOffers?: RemoteSurfaceProps["clients"]["serviceOffers"] | undefined;
    readonly imageResults?: RemoteSurfaceProps["clients"]["imageResults"] | undefined;
  };
}) {
  const client = clients.serviceOffers;
  return !actsAsHostPerson
    ? {}
    : {
        ...(client === undefined ? {} : { serviceOfferClient: client }),
        ...(clients.imageResults === undefined
          ? {}
          : { imageResults: clients.imageResults, imageGenerationProfiles: [] }),
      };
}

interface RemoteThreadPaneProps {
  readonly mode: ThreadRoute;
  readonly threads: ReadonlyArray<
    RemoteThreadReference & { readonly title: string; readonly unread?: boolean }
  >;
  readonly activeThreadId: string | undefined;
  readonly shareSnapshot: RemoteProductClients["shareSnapshot"];
  readonly onOpenCanvas: (card: CanvasThreadReferenceCard) => void;
  readonly onSelect: (thread: RemoteThreadReference) => void;
  readonly status: "loading" | "ready" | "disconnected";
  readonly readOnly: boolean;
  readonly errorMessage?: string | undefined;
  readonly start?: React.ReactNode;
  readonly children: React.ReactNode;
}

function RemoteThreadPane(props: RemoteThreadPaneProps) {
  const [sharing, setSharing] = useState(false);
  const [shareNotice, setShareNotice] = useState<{
    readonly mode: ThreadRoute;
    readonly id: string;
    readonly message: string;
  }>();
  const currentShare =
    shareNotice?.mode === props.mode && shareNotice.id === props.activeThreadId
      ? shareNotice.message
      : undefined;
  const prepare = props.shareSnapshot;
  return (
    <section aria-label="Threads" className="remote-workspace">
      <nav aria-label="Thread list" className="remote-workspace__threads">
        <div className="remote-workspace__threads-header">
          <h2 className="remote-shell__section-title">Threads</h2>
        </div>
        {props.start}
        {prepare && props.activeThreadId ? (
          <OctantButton
            variant="ghost"
            type="button"
            disabled={sharing}
            onClick={() => {
              const id = String(props.activeThreadId);
              setSharing(true);
              setShareNotice(undefined);
              void prepareThreadLink(
                prepare,
                props.mode,
                String(props.activeThreadId),
                props.onOpenCanvas,
              )
                .then((message) => setShareNotice({ mode: props.mode, id, message }))
                .finally(() => setSharing(false));
            }}
          >
            {sharing ? "Preparing snapshot…" : "Share as link"}
          </OctantButton>
        ) : null}
        {currentShare ? (
          <p role="status" className="remote-shell__hint">
            {currentShare}
          </p>
        ) : null}
        {props.status === "disconnected" ? (
          /* ui-boundary-exception: empty-state */
          <div role="alert">
            <OctantEmpty
              layout="line"
              detail={props.errorMessage ?? "Threads could not be read from that computer."}
              title="Threads could not be read"
            />
          </div>
        ) : props.status === "loading" ? (
          <OctantEmpty layout="line" title="Reading threads…" />
        ) : props.threads.length === 0 ? (
          <OctantEmpty
            layout="line"
            detail="Threads on that computer show here."
            title="No threads yet"
          />
        ) : (
          <ul className="remote-workspace__thread-list">
            {props.threads.map((thread) => (
              <li key={`${thread.mode}:${thread.threadId}`}>
                <OctantButton
                  aria-current={
                    thread.mode === props.mode && thread.threadId === props.activeThreadId
                      ? "true"
                      : undefined
                  }
                  aria-description={thread.unread ? "Unread" : undefined}
                  className="remote-workspace__thread"
                  onClick={() => props.onSelect(thread)}
                  type="button"
                  variant={
                    thread.mode === props.mode && thread.threadId === props.activeThreadId
                      ? "secondary"
                      : "ghost"
                  }
                >
                  {thread.title}
                </OctantButton>
              </li>
            ))}
          </ul>
        )}
        {props.status === "disconnected" || props.errorMessage === undefined ? null : (
          <OctantAlert className="remote-shell__hint" tone="warning">
            {props.errorMessage}
          </OctantAlert>
        )}
      </nav>
      <div className="remote-workspace__thread-view">
        {props.children}
        {props.children === null || props.children === undefined ? (
          <OctantEmpty
            message={
              props.readOnly
                ? "Choose a thread to watch it here."
                : "Choose a thread to read it here and send a turn to that computer."
            }
            state="neutral"
            title="Threads on the paired computer"
          />
        ) : null}
      </div>
    </section>
  );
}
