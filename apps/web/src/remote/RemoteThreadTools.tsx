import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import { decodeBrowserThreadId, decodeWorkspaceTab, type ProjectId } from "@octant/contracts";
import type { CodeOperationResult, CodePullRequestReview } from "@octant/contracts/code-operations";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { CodeController } from "../code/useCodeController";
import type { CodeReviewFileRequest } from "../code/codeReviewNavigation";
import { CodeRepositoryPicker } from "../code/CodeRepositoryPicker";
import {
  defaultGitCheckoutId,
  reachableGitRepositoriesForThread,
} from "../code/threadRepositories";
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
const CodePullRequestPane = lazy(() =>
  import("../code/CodePullRequestPane").then((module) => ({ default: module.CodePullRequestPane })),
);
const DockReviewTool = lazy(() =>
  import("../shell/DockReviewTool").then((module) => ({ default: module.DockReviewTool })),
);
const BrowserWorkspace = lazy(() =>
  import("../browser/BrowserWorkspace").then((module) => ({ default: module.BrowserWorkspace })),
);

/** The tools a thread opens beside its conversation in a paired browser. */
export type RemoteThreadTool = "files" | "review" | "pull-request" | "simulator" | "browser";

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

type GitObservation = Extract<CodeOperationResult, { readonly kind: "git-observed" }>;

/**
 * A Code thread's Pull request form and review over the device session. A
 * device the host's own person paired at Full also reads and attaches the
 * thread's Browser proof; every other device is offered no proof option and
 * is refused proof reads by the host.
 */
export function RemoteCodePullRequest(props: {
  readonly controller: CodeController;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly requestApproval?: DeviceApprovals["operation"];
}) {
  const activeView = props.controller.activeView;
  const client = props.controller.client;
  const repositories = useMemo(
    () => (activeView === undefined ? [] : reachableGitRepositoriesForThread(activeView)),
    [activeView],
  );
  const defaultCheckout = activeView === undefined ? undefined : defaultGitCheckoutId(activeView);
  const [selectedCheckoutId, setSelectedCheckoutId] = useState(defaultCheckout);
  useEffect(() => {
    setSelectedCheckoutId(defaultCheckout);
  }, [activeView?.thread.id, defaultCheckout]);
  const effectiveCheckoutId =
    defaultCheckout === undefined
      ? undefined
      : repositories.length === 0 ||
          repositories.some((repo) => String(repo.checkoutId) === String(selectedCheckoutId))
        ? (selectedCheckoutId ?? defaultCheckout)
        : defaultCheckout;
  const threadId = activeView?.thread.id;
  // Key scope by thread and checkout IDs so unrelated activeView refreshes
  // (such as a thread rename) do not unmount the PR form and wipe drafts.
  const effectiveScope = useMemo(
    () =>
      threadId === undefined || effectiveCheckoutId === undefined
        ? undefined
        : { threadId, checkoutId: effectiveCheckoutId },
    [threadId, effectiveCheckoutId],
  );
  const [review, setReview] = useState<CodePullRequestReview>();
  const [failure, setFailure] = useState<string>();
  const reviewRequestRef = useRef(0);
  const observe = useCallback(async () => {
    if (effectiveScope === undefined) return;
    const requestId = (reviewRequestRef.current += 1);
    setFailure(undefined);
    try {
      const result = await client.executeOperation({
        kind: "observe-pull-request",
        operationId: crypto.randomUUID() as never,
        maxDiffBytes: 1024 * 1024,
        ...effectiveScope,
      });
      if (reviewRequestRef.current !== requestId) return;
      if (result.kind === "pull-request-review") setReview(result);
      else if (result.kind === "operation-failed") setFailure(result.failure.message);
      else setFailure("The pull request could not be read.");
    } catch {
      if (reviewRequestRef.current !== requestId) return;
      setFailure("The pull request is unavailable. Reconnect and retry.");
    }
  }, [client, effectiveScope]);

  useEffect(() => {
    setReview(undefined);
    void observe();
    return () => {
      reviewRequestRef.current += 1;
    };
  }, [observe]);

  const [gitObservation, setGitObservation] = useState<GitObservation>();
  const gitRequestRef = useRef(0);
  const observeGit = useCallback(async () => {
    if (effectiveScope === undefined) return;
    const requestId = (gitRequestRef.current += 1);
    try {
      const result = await client.executeOperation({
        kind: "observe-git",
        operationId: crypto.randomUUID() as never,
        gitOperationId: crypto.randomUUID() as never,
        maxDiffBytes: 1,
        ...effectiveScope,
      });
      if (gitRequestRef.current !== requestId) return;
      setGitObservation(result.kind === "git-observed" ? result : undefined);
    } catch {
      if (gitRequestRef.current === requestId) setGitObservation(undefined);
    }
  }, [client, effectiveScope]);
  const createsPullRequest = review !== undefined && review.state !== "observed";
  useEffect(() => {
    setGitObservation(undefined);
    if (createsPullRequest) void observeGit();
    return () => {
      gitRequestRef.current += 1;
    };
  }, [observeGit, createsPullRequest]);

  if (activeView === undefined || effectiveScope === undefined) {
    return <OctantEmpty state="loading" title="Loading pull request" />;
  }
  const picker =
    repositories.length > 1 ? (
      <CodeRepositoryPicker
        label="Repository"
        onSelect={setSelectedCheckoutId}
        repositories={repositories}
        selectedCheckoutId={effectiveScope.checkoutId}
      />
    ) : null;
  if (failure !== undefined) {
    return (
      <>
        {picker}
        <OctantEmpty
          action={{ label: "Retry", onClick: () => void observe() }}
          message={failure}
          role="alert"
          state="warning"
          title="Pull request unavailable"
        />
      </>
    );
  }
  if (review === undefined) {
    return (
      <>
        {picker}
        <p role="status">Loading linked pull request…</p>
      </>
    );
  }
  const policy = activeView.thread.executionPolicy;
  if (policy === undefined) {
    return (
      <OctantEmpty
        message="This thread's execution policy is not available yet."
        state="warning"
        title="Pull request is unavailable"
      />
    );
  }
  if (
    review.state !== "observed" &&
    decidesCodeEffectsByApproval(policy) &&
    props.requestApproval === undefined
  ) {
    return (
      <OctantEmpty
        message="Opening a pull request on this thread requires confirmation from a device that can approve actions."
        state="warning"
        title="Pull request requires approval"
      />
    );
  }
  return (
    <>
      {picker}
      <Suspense fallback={<OctantEmpty state="loading" title="Loading pull request" />}>
        <CodePullRequestPane
          key={String(effectiveScope.checkoutId)}
          client={client}
          createOperationId={() => crypto.randomUUID() as never}
          executionPolicy={policy}
          {...(props.browserAutomationClient === undefined
            ? {}
            : {
                browserProof: {
                  client: props.browserAutomationClient,
                  threadId: decodeBrowserThreadId(String(effectiveScope.threadId)),
                },
              })}
          review={review}
          {...(props.requestApproval === undefined
            ? {}
            : { requestApproval: props.requestApproval })}
          {...(gitObservation === undefined
            ? {}
            : {
                git: {
                  observation: gitObservation,
                  deliveryBranch: activeView.thread.deliveryTarget.branchIntent,
                  baseBranch: activeView.thread.deliveryTarget.proposedBaseBranch,
                  remote: activeView.thread.deliveryTarget.remoteName,
                  createGitOperationId: () => crypto.randomUUID() as never,
                  refresh: observeGit,
                  ...(props.requestApproval === undefined
                    ? {}
                    : { requestApproval: props.requestApproval }),
                },
              })}
          onRefresh={() => {
            void observe();
            if (createsPullRequest) void observeGit();
          }}
          scope={effectiveScope}
        />
      </Suspense>
    </>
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
