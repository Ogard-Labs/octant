import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import { decodeBrowserThreadId, decodeWorkspaceTab, type ProjectId } from "@octant/contracts";
import { lazy, Suspense, useId, useMemo, type ReactNode } from "react";
import type { CodeController } from "../code/useCodeController";
import type { CodeReviewFileRequest } from "../code/codeReviewNavigation";
import type { CodeFileListingClient } from "@octant/client-runtime";
import type { AppleProjectEntry } from "../apple/useAppleProjects";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantIconButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import { dockTabIds } from "../dockModules/workspaceDockTab";
import type { DeviceApprovals } from "./deviceApprovals";

const AppleWorkbenchSurface = lazy(() =>
  import("../code/CodeWorkspace").then((module) => ({ default: module.AppleWorkbenchSurface })),
);
const DockReviewTool = lazy(() =>
  import("../shell/DockReviewTool").then((module) => ({ default: module.DockReviewTool })),
);
const BrowserWorkspace = lazy(() =>
  import("../browser/BrowserWorkspace").then((module) => ({ default: module.BrowserWorkspace })),
);
const VitalsPanel = lazy(() =>
  import("../dockModules/VitalsModule").then((module) => ({ default: module.VitalsPanel })),
);

/** The tools a thread opens beside its conversation in a paired browser. */
export type RemoteThreadTool = "files" | "review" | "simulator" | "browser" | "vitals";

/**
 * One tool beside a thread's conversation in a paired browser: a titled
 * region with its close. A region rather than a landmark, because the tools
 * inside draw their own (the Files tree is an aside).
 */
export function RemoteThreadToolPanel(props: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="remote-thread-tool">
      <header className="remote-thread-tool__head">
        <h2 className="remote-shell__section-title" id={headingId}>
          {props.title}
        </h2>
        <OctantIconButton label={`Close ${props.title}`} onClick={props.onClose} type="button">
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      </header>
      <div className="remote-thread-tool__body">{props.children}</div>
    </section>
  );
}

/**
 * A Code thread's iOS Simulator over the device session: the destinations,
 * the live screen and the input, the same workbench a window draws. The live
 * view needs the Octant desktop app on the Mac, which the host says when it
 * is missing. In a Full-access thread input just runs; below it, the device
 * confirms on this page what a window would confirm natively.
 */
export function RemoteCodeSimulator(props: {
  readonly controller: CodeController;
  readonly client: AppleToolchainClient;
  readonly project: AppleProjectEntry;
  readonly requestApproval?: DeviceApprovals["apple"];
}) {
  const view = props.controller.activeView;
  const tab = useMemo(() => {
    if (view === undefined) return undefined;
    const decoded = decodeWorkspaceTab({
      kind: "apple-workbench",
      id: dockTabIds["ios-simulator"],
      mode: "code",
      threadId: view.thread.id,
      title: "iOS Simulator",
      projectPath: props.project.projectPath,
      pane: "device",
    });
    return decoded.kind === "apple-workbench" ? decoded : undefined;
  }, [props.project.projectPath, view]);
  if (view === undefined || tab === undefined) {
    return <OctantEmpty state="loading" title="Loading the Simulator" />;
  }
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading the Simulator" />}>
      <AppleWorkbenchSurface
        checkoutId={view.checkout.id}
        client={props.client}
        createUuid={() => crypto.randomUUID()}
        liveViewOverSession
        {...(props.requestApproval === undefined ? {} : { requestApproval: props.requestApproval })}
        tab={tab}
        thread={view.thread}
      />
    </Suspense>
  );
}

/**
 * A Code thread's changes over the device session: the same Review a window
 * draws, file by file, with the turn a card named. Staging and reversing
 * hunks just run in a Full-access thread; below it, the device confirms each
 * on this page, where a window would confirm natively.
 */
export function RemoteCodeReview(props: {
  readonly controller: CodeController;
  readonly listingClient?: CodeFileListingClient;
  readonly requestedFile?: CodeReviewFileRequest;
  readonly requestApproval?: DeviceApprovals["operation"];
}) {
  const view = props.controller.activeView;
  if (view === undefined) return <OctantEmpty state="loading" title="Loading changes" />;
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading changes" />}>
      <DockReviewTool
        checkoutId={view.checkout.id}
        client={props.controller.client}
        createUuid={() => crypto.randomUUID()}
        {...(props.controller.bootstrap?.settings.defaultDiffLayout === undefined
          ? {}
          : { defaultDiffLayout: props.controller.bootstrap.settings.defaultDiffLayout })}
        {...(props.requestedFile === undefined
          ? {}
          : { requestedCodeReviewFile: props.requestedFile })}
        {...(props.requestApproval === undefined ? {} : { requestApproval: props.requestApproval })}
        threadId={view.thread.id}
        view={view}
        {...(props.listingClient === undefined ? {} : { watchClient: props.listingClient })}
      />
    </Suspense>
  );
}

/**
 * A thread's Browser over the device session: the agent's page drawn live,
 * which the person takes over and hands back, as the desktop's Browser tool
 * does for a paired device.
 */
export function RemoteThreadBrowser(props: {
  readonly client: BrowserAutomationClient;
  readonly mode: "work" | "code";
  readonly threadId: string;
  readonly projectId?: ProjectId;
}) {
  const tab = useMemo(() => {
    const decoded = decodeWorkspaceTab({
      kind: "browser",
      id: dockTabIds.browser,
      mode: props.mode,
      title: "Browser",
      threadId: decodeBrowserThreadId(props.threadId),
    });
    return decoded.kind === "browser" ? decoded : undefined;
  }, [props.mode, props.threadId]);
  if (tab === undefined) return null;
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading the Browser" />}>
      <BrowserWorkspace
        client={props.client}
        {...(props.projectId === undefined ? {} : { projectId: props.projectId })}
        tab={tab}
      />
    </Suspense>
  );
}

/**
 * Live load on the Linux server a bound server Project runs on, read over the
 * host's SSH connection through `/api/server-projects/resources`. Mounted only
 * for a session that acts as the host's person; the host refuses every other
 * device session before opening SSH.
 */
export function RemoteServerProjectVitals(props: {
  readonly projectId: ProjectId;
  readonly resources: NonNullable<ServerProjectsClient["resources"]>;
  readonly labelled?: boolean;
}) {
  const { projectId, resources } = props;
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Reading this server" />}>
      <VitalsPanel
        {...(props.labelled === undefined ? {} : { labelled: props.labelled })}
        read={(signal) => resources(String(projectId), signal)}
        refusedMessage="This browser may not read this server's load."
        targetKey={`server-project:${String(projectId)}`}
        unavailableMessage="This server did not report its load. Trying again."
        waitingTitle="Reading this server"
      />
    </Suspense>
  );
}
