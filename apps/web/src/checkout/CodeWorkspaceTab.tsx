import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import type { ProjectMemoryProposalClient } from "../projects/ProjectMemoryProposalPrompt";
import type { CodeReviewFileRequest } from "./codeReviewNavigation";
import {
  CheckoutThreadClientFailure,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import type { AutoReview } from "./autoReview";
import type { WorkspaceTab } from "@octant/contracts/shell";
import type { CodeRepositoryTestStatus } from "@octant/contracts/code-operations";
import type { CodeRepositoryTestDefinition } from "@octant/contracts/code-test-definitions";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { deferredCodeAdapterFor } from "./codeLeafAdapters";
import { useCodeEditorFile } from "./useCodeEditorFile";
import type { CodeWorkspaceProps } from "./CodeWorkspace";
import type { CheckoutThreadController } from "./useCheckoutThreadController";
import type { CheckoutThreadControllers } from "./checkoutThreadControllers";
import type { OctantHostBridge } from "../shell/hostBridge";
import { nativeCodeWorkspaceApprovals } from "./codeWorkspaceApprovals";
import { noticeTouches, useCodeFileChangeWatch } from "./useCodeFileChangeWatch";
import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { AutomationClient } from "@octant/client-runtime";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import type { ImageGenerationProfileView, ProjectSummary } from "@octant/contracts";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { HostId } from "@octant/contracts/host";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import { useCodeCheckoutObservation } from "../environment/CodeCheckoutContext";
import { useCheckoutEnvironmentController } from "../environment/useCheckoutEnvironmentController";
import { serverCodeProjectFor, useServerCodeProjects } from "../projects/serverProjectEntries";
import { useCloudMachineProjectWakeStatus } from "../projects/useCloudMachineProjectWake";
import { checkoutUnreadableReason } from "./checkoutUnreadableReason";

type CodeWorkspaceTab = Extract<WorkspaceTab, { readonly mode: typeof THREAD_ROUTE.checkout }>;

const CodeWorkspace = lazy(() =>
  import("./CodeWorkspace").then((module) => ({ default: module.CodeWorkspace })),
);

export default function CodeWorkspaceTab(props: {
  readonly transfer?:
    | import("../environment/threadMove/usePersonalMove").PersonalMoveControl
    | undefined;
  readonly controller: CheckoutThreadController;
  readonly revealOperationId?: CodeWorkspaceProps["revealOperationId"];
  readonly onTurnRevealed?: () => void;
  readonly holdAccessNotice?: CheckoutThreadControllers["holdAccessNotice"];
  readonly appleToolchainClient?: AppleToolchainClient;
  readonly extensionClient?: ExtensionClient;
  readonly automationClient?: AutomationClient;
  readonly memoryProposalClient?: ProjectMemoryProposalClient;
  readonly tab: CodeWorkspaceTab;
  readonly hostBridge?: OctantHostBridge;
  readonly onOpenBrowser?: () => void;
  readonly onPinTerminal?: CodeWorkspaceProps["onPinTerminal"];
  /** Opens one changed repository file as a Code file tab, from the diff. */
  readonly onOpenFile?: (relativePath: string) => void;
  readonly onOpenReview?: (request?: CodeReviewFileRequest) => void;
  readonly onOpenSurface?: CodeWorkspaceProps["onOpenSurface"];
  readonly providerGroups?: ReadonlyArray<import("@octant/domain").PickerGroup>;
  readonly harnessAutoReviewSupported?: boolean;
  readonly strictDefault?: CodeWorkspaceProps["strictDefault"];
  readonly projectExtraFolders?: CodeWorkspaceProps["projectExtraFolders"];
  /** Who answers the thread's prompts at Auto, or why nobody can. */
  readonly autoReview?: AutoReview;
  readonly canvasClient?: CanvasClient;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly serviceOfferClient?: ServiceOfferClient;
  readonly imageGenerationProfiles?: ReadonlyArray<ImageGenerationProfileView>;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly desktopPaneClient?: Pick<DesktopPaneClient, "request">;
  readonly onOpenSettings?: () => void;
  readonly onOpenConnectorSettings?: () => void;
  readonly onOpenImageSettings?: () => void;
  /** Opens Settings at Computer resources, which hold a test that waits to start. */
  readonly onOpenResourceSettings?: () => void;
  readonly hostId?: HostId;
  readonly onOpenCanvas?: (card: CanvasThreadReferenceCard) => void;
  readonly onThreadHandedOff?: CodeWorkspaceProps["onThreadHandedOff"];
  readonly onCanvasReferencesObserved?: CodeWorkspaceProps["onCanvasReferencesObserved"];
  readonly onNewThreadInProject?: CodeWorkspaceProps["onNewThreadInProject"];
  readonly projectReport?: CodeWorkspaceProps["projectReport"];
  readonly coordinatorProposals?: CodeWorkspaceProps["coordinatorProposals"];
  readonly coordinatorWorkerAsks?: CodeWorkspaceProps["coordinatorWorkerAsks"];
  readonly coordinatorWorkers?: CodeWorkspaceProps["coordinatorWorkers"];
  /**
   * Opens a checkout thread this workspace started, such as a fork of the one in
   * view. Absent on a surface with no tab of its own.
   */
  readonly onOpenCheckoutThread?: (
    threadId: import("@octant/contracts/thread-id").ThreadId,
    title: string,
    projectId: import("@octant/contracts/projects").ProjectId,
  ) => void;
  /** Reaches the host's `#thread` mention surface from the checkout composer. */
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** The thread's Project, when the window has resolved it. */
  readonly project?: ProjectSummary;
  readonly projectClient?: ProjectClient;
}) {
  const deferredAdapter = deferredCodeAdapterFor(props.tab.kind);
  const preloadDeferredAdapter = () => {
    if (deferredAdapter !== undefined) void deferredAdapter.load().catch(() => undefined);
  };
  const view = props.controller.activeView;
  // Why the checkout cannot be read, when an observation already knows: the
  // Environment's reading reaches a pane under it through the context, and a
  // pane without it (a standalone terminal tile) asks the same endpoint — but
  // only once the checkout is actually broken, so no read runs just for text
  // while the checkout is healthy.
  const contextCheckout = useCodeCheckoutObservation();
  const checkoutEnvironment = useCheckoutEnvironmentController({
    ...(props.projectClient === undefined ? {} : { client: props.projectClient }),
    enabled:
      contextCheckout === undefined &&
      view !== undefined &&
      view.checkout.availability === "unavailable" &&
      props.project?.type === THREAD_ROUTE.checkout,
    project: props.project,
    threadId: view?.thread.id,
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const checkoutUnavailableReason = useMemo(() => {
    const observation = contextCheckout?.observation ?? checkoutEnvironment.observation;
    const raw =
      observation !== undefined && observation.status !== "ready"
        ? observation.reason
        : (contextCheckout?.errorMessage ?? checkoutEnvironment.errorMessage);
    return raw === undefined ? undefined : checkoutUnreadableReason(raw);
  }, [contextCheckout, checkoutEnvironment.observation, checkoutEnvironment.errorMessage]);
  const approvals = useMemo(
    () => nativeCodeWorkspaceApprovals(props.hostBridge, view),
    [props.hostBridge, view?.thread.id, view?.thread.projectId],
  );
  const serverCheckoutProjects = useServerCodeProjects().projects;
  const serverProject =
    view?.checkout.kind === "remote-root" && view.thread.id === props.tab.threadId
      ? serverCodeProjectFor(serverCheckoutProjects, view.thread.projectId)
      : undefined;
  // CodeWorkspace owns the auto-wake request and placeholder; here we only
  // read wake readiness so file and test fetches wait until the machine runs.
  const serverTabWakeStatus = useCloudMachineProjectWakeStatus({
    project: props.tab.kind === "thread" ? undefined : serverProject,
    autoWake: false,
  });
  const serverTabReady = serverProject === undefined || serverTabWakeStatus === undefined;
  const testListing = useCodeTestDefinitions({
    client: props.controller.client,
    enabled:
      props.tab.kind === "code-test" && view?.thread.id === props.tab.threadId && serverTabReady,
    ...(view === undefined ? {} : { threadId: view.thread.id, checkoutId: view.checkout.id }),
  });
  const testResult = useCodeTestResult({
    client: props.controller.client,
    enabled:
      props.tab.kind === "code-test" && view?.thread.id === props.tab.threadId && serverTabReady,
    ...(view === undefined ? {} : { threadId: view.thread.id, checkoutId: view.checkout.id }),
  });
  const editorFile = useCodeEditorFile({
    client: props.controller.client,
    enabled: props.tab.kind === "code-file" && view?.thread.id === props.tab.threadId,
    waitUntilReady: !serverTabReady,
    ...(props.tab.kind === "code-file" ? { relativePath: props.tab.relativePath } : {}),
    ...(view === undefined
      ? {}
      : {
          threadId: view.thread.id,
          checkoutId: view.checkout.id,
          executionPolicy: view.thread.executionPolicy,
        }),
  });
  // An open file follows the checkout on its own: the explorer's watch belongs
  // to the explorer's tab, and the two are rarely on screen together.
  useCodeFileChangeWatch({
    enabled:
      props.tab.kind === "code-file" &&
      view !== undefined &&
      view.thread.id === props.tab.threadId &&
      serverTabReady,
    ...(view === undefined ? {} : { threadId: view.thread.id, checkoutId: view.checkout.id }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    onChanged: (notice) => {
      if (props.tab.kind !== "code-file") return;
      if (!noticeTouches(notice, String(props.tab.relativePath))) return;
      // Reopening restates the file's identity and revision. The editor keeps a
      // dirty buffer and reports the external change as a conflict rather than
      // overwriting what the user typed.
      editorFile.refresh();
    },
  });
  const projections = {
    ...(editorFile.file === undefined ? {} : { file: editorFile.file }),
    ...(editorFile.openError === undefined ? {} : { fileOpenError: editorFile.openError }),
    ...(testListing.definitions === undefined
      ? {}
      : {
          tests: {
            definitions: testListing.definitions,
            ...testResult,
          },
        }),
    ...(testListing.unreadable === undefined
      ? {}
      : { testsUnreadable: { reason: testListing.unreadable, onRetry: testListing.retry } }),
    ...(testListing.reading ? { testsReading: true as const } : {}),
  };
  return (
    <div
      data-code-tab-kind={props.tab.kind}
      {...(deferredAdapter === undefined
        ? {}
        : {
            "data-deferred-code-adapter": deferredAdapter.id,
            onFocus: preloadDeferredAdapter,
            onPointerEnter: preloadDeferredAdapter,
          })}
    >
      <Suspense fallback={<OctantEmpty state="loading" title="Loading workspace" />}>
        <CodeWorkspace
          transfer={props.transfer}
          {...(props.revealOperationId === undefined
            ? {}
            : { revealOperationId: props.revealOperationId })}
          {...(props.onTurnRevealed === undefined ? {} : { onTurnRevealed: props.onTurnRevealed })}
          {...(props.appleToolchainClient === undefined
            ? {}
            : { appleToolchainClient: props.appleToolchainClient })}
          {...(props.extensionClient === undefined
            ? {}
            : { extensionClient: props.extensionClient })}
          {...(props.memoryProposalClient === undefined
            ? {}
            : { memoryProposalClient: props.memoryProposalClient })}
          {...(props.automationClient === undefined
            ? {}
            : { automationClient: props.automationClient })}
          {...(approvals === undefined ? {} : { approvals })}
          {...(props.projectReport === undefined ? {} : { projectReport: props.projectReport })}
          {...(props.project?.name === undefined ? {} : { projectName: props.project.name })}
          {...(props.coordinatorProposals === undefined
            ? {}
            : { coordinatorProposals: props.coordinatorProposals })}
          {...(props.coordinatorWorkerAsks === undefined
            ? {}
            : { coordinatorWorkerAsks: props.coordinatorWorkerAsks })}
          {...(props.coordinatorWorkers === undefined
            ? {}
            : { coordinatorWorkers: props.coordinatorWorkers })}
          client={props.controller.client}
          controller={props.controller}
          {...(checkoutUnavailableReason === undefined ? {} : { checkoutUnavailableReason })}
          {...(props.holdAccessNotice === undefined
            ? {}
            : { holdAccessNotice: props.holdAccessNotice })}
          {...(props.onOpenBrowser === undefined ? {} : { onOpenBrowser: props.onOpenBrowser })}
          {...(props.onPinTerminal === undefined ? {} : { onPinTerminal: props.onPinTerminal })}
          {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
          {...(props.onOpenReview === undefined ? {} : { onOpenReview: props.onOpenReview })}
          {...(props.onOpenSurface === undefined ? {} : { onOpenSurface: props.onOpenSurface })}
          {...(props.providerGroups === undefined ? {} : { providerGroups: props.providerGroups })}
          {...(props.harnessAutoReviewSupported === undefined
            ? {}
            : { harnessAutoReviewSupported: props.harnessAutoReviewSupported })}
          {...(props.strictDefault === undefined ? {} : { strictDefault: props.strictDefault })}
          {...(props.autoReview === undefined ? {} : { autoReview: props.autoReview })}
          {...(props.projectExtraFolders === undefined
            ? {}
            : { projectExtraFolders: props.projectExtraFolders })}
          {...(props.canvasClient === undefined ? {} : { canvasClient: props.canvasClient })}
          {...(props.imageGenerationClient === undefined
            ? {}
            : { imageGenerationClient: props.imageGenerationClient })}
          {...(props.serviceOfferClient === undefined
            ? {}
            : { serviceOfferClient: props.serviceOfferClient })}
          {...(props.imageGenerationProfiles === undefined
            ? {}
            : { imageGenerationProfiles: props.imageGenerationProfiles })}
          {...(props.browserAutomationClient === undefined
            ? {}
            : { browserAutomationClient: props.browserAutomationClient })}
          {...(props.desktopPaneClient === undefined
            ? {}
            : { desktopPaneClient: props.desktopPaneClient })}
          {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
          {...(props.onOpenConnectorSettings === undefined
            ? {}
            : { onOpenConnectorSettings: props.onOpenConnectorSettings })}
          {...(props.onOpenImageSettings === undefined
            ? {}
            : { onOpenImageSettings: props.onOpenImageSettings })}
          {...(props.onOpenResourceSettings === undefined
            ? {}
            : { onOpenResourceSettings: props.onOpenResourceSettings })}
          {...(props.hostId === undefined ? {} : { hostId: props.hostId })}
          {...(props.onOpenCanvas === undefined ? {} : { onOpenCanvas: props.onOpenCanvas })}
          {...(props.onThreadHandedOff === undefined
            ? {}
            : { onThreadHandedOff: props.onThreadHandedOff })}
          {...(props.onCanvasReferencesObserved === undefined
            ? {}
            : { onCanvasReferencesObserved: props.onCanvasReferencesObserved })}
          {...(props.onOpenCheckoutThread === undefined
            ? {}
            : { onOpenCheckoutThread: props.onOpenCheckoutThread })}
          {...(props.onNewThreadInProject === undefined
            ? {}
            : { onNewThreadInProject: props.onNewThreadInProject })}
          {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
          {...(props.windowCapability === undefined
            ? {}
            : { windowCapability: props.windowCapability })}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          onRequestFileRefresh={editorFile.refresh}
          {...(editorFile.file === undefined &&
          testListing.definitions === undefined &&
          testListing.unreadable === undefined &&
          !testListing.reading
            ? {}
            : { projections })}
          tab={props.tab}
        />
      </Suspense>
    </div>
  );
}

/**
 * Load the host's repository test definitions for the thread's checkout.
 *
 * The definitions are authoritative and the renderer never invents one, so
 * until the host has answered the tab says it is loading them rather than
 * showing an empty picker that looks like a repository without tests. Loading
 * is scoped to the Tests tab because discovery reads the checkout, and no
 * other surface needs it.
 *
 * The host refuses a listing of a checkout it cannot reach as waiting or
 * unavailable; the tab then says so as every checkout tool does, with Try
 * again, instead of calling itself a restored tab with no tests.
 */
interface CodeTestListingRead {
  readonly definitions?: ReadonlyArray<CodeRepositoryTestDefinition>;
  readonly unreadable?: string;
  /** The host has been asked and has not answered. */
  readonly reading: boolean;
  readonly retry: () => void;
}

function useCodeTestDefinitions(options: {
  readonly client: CheckoutThreadClient;
  readonly enabled: boolean;
  readonly threadId?: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
  readonly checkoutId?: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
}): CodeTestListingRead {
  const [definitions, setDefinitions] = useState<ReadonlyArray<CodeRepositoryTestDefinition>>();
  const [unreadable, setUnreadable] = useState<string>();
  const [answered, setAnswered] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const { client, enabled, threadId, checkoutId } = options;
  const reads =
    enabled && client.listTests !== undefined && threadId !== undefined && checkoutId !== undefined;

  useEffect(() => {
    const listTests = client.listTests?.bind(client);
    if (!enabled || listTests === undefined || threadId === undefined || checkoutId === undefined) {
      setDefinitions(undefined);
      setUnreadable(undefined);
      setAnswered(false);
      return;
    }
    let active = true;
    void listTests(threadId, checkoutId)
      .then((listing) => {
        if (!active) return;
        setAnswered(true);
        setDefinitions(listing.definitions);
        setUnreadable(undefined);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAnswered(true);
        setDefinitions(undefined);
        setUnreadable(
          error instanceof CheckoutThreadClientFailure &&
            (error.category === "waiting" || error.category === "unavailable")
            ? error.message
            : undefined,
        );
      });
    return () => void (active = false);
  }, [attempt, checkoutId, client, enabled, threadId]);

  return {
    ...(definitions === undefined ? {} : { definitions }),
    ...(unreadable === undefined ? {} : { unreadable }),
    reading: reads && !answered,
    retry,
  };
}

/** What the host answers about a checkout's tests: the last result, and a run still going. */
interface RepositoryTestStanding {
  readonly result?: NonNullable<CodeRepositoryTestStatus["result"]>;
  readonly active?: NonNullable<CodeRepositoryTestStatus["active"]>;
}

/**
 * The newest repository test result the host holds for the tab's checkout.
 *
 * A run's result is journaled by the host, so reopening the Tests tab shows the
 * run that already happened instead of "Not run". The renderer never remembers
 * one itself: no answer means no result to show. Loading is scoped to the Tests
 * tab because the status belongs to that surface alone.
 */
function useCodeTestResult(options: {
  readonly client: CheckoutThreadClient;
  readonly enabled: boolean;
  readonly threadId?: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
  readonly checkoutId?: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
}): RepositoryTestStanding | undefined {
  const [cached, setCached] = useState<{
    readonly threadId: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
    readonly checkoutId: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
    readonly standing?: RepositoryTestStanding;
  }>();
  const { client, enabled, threadId, checkoutId } = options;

  useEffect(() => {
    const readTestStatus = client.readTestStatus?.bind(client);
    if (
      !enabled ||
      readTestStatus === undefined ||
      threadId === undefined ||
      checkoutId === undefined
    ) {
      setCached(undefined);
      return;
    }
    let active = true;
    void readTestStatus(threadId, checkoutId)
      .then((status) => {
        if (active)
          setCached({
            threadId,
            checkoutId,
            standing: {
              ...(status.result === undefined ? {} : { result: status.result }),
              ...(status.active === undefined ? {} : { active: status.active }),
            },
          });
      })
      .catch(() => {
        if (active) setCached({ threadId, checkoutId });
      });
    return () => void (active = false);
  }, [checkoutId, client, enabled, threadId]);

  // A result is only this checkout's result. When the scope moves, the previous
  // answer is withheld for the render before the new fetch lands rather than
  // shown under the new checkout's name.
  if (
    !enabled ||
    cached === undefined ||
    cached.threadId !== threadId ||
    cached.checkoutId !== checkoutId
  ) {
    return undefined;
  }
  return cached.standing;
}
