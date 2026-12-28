import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_RESPONSE_MESSAGES } from "@octant/contracts/thread-responses";
import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import {
  decodeBrowserThreadId,
  decodeCodeOperationId,
  decodeCodeTerminalId,
  decodeWorkspaceTab,
  type CodeOperationResult,
  type CodeTerminalId,
  type ProjectId,
} from "@octant/contracts";
import type { CodePullRequestReview } from "@octant/contracts/code-operations";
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
  type FormEvent,
  type ReactNode,
} from "react";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import type { CodeReviewFileRequest } from "../checkout/codeReviewNavigation";
import { CodeRepositoryPicker } from "../checkout/CodeRepositoryPicker";
import {
  defaultGitCheckoutId,
  reachableGitRepositoriesForThread,
} from "../checkout/threadRepositories";
import type { CodeFileListingClient } from "@octant/client-runtime";
import type { AppleProjectEntry } from "../apple/useAppleProjects";
import { BrowserDownloadsPanel } from "../browser/BrowserDownloadsPanel";
import type {
  ActivePortForward,
  RemoteForwardCloseOutcome,
  RemoteForwardListOutcome,
} from "../home/runningServices";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { X } from "../ui/icons";
import { dockTabIds } from "../dockModules/workspaceDockTab";
import type { DeviceApprovals } from "./deviceApprovals";
import type { RemoteShellSettingsPort } from "./useRemoteShellSettings";

const AppleWorkbenchSurface = lazy(() =>
  import("../checkout/CodeWorkspace").then((module) => ({ default: module.AppleWorkbenchSurface })),
);
const CodePullRequestPane = lazy(() =>
  import("../checkout/CodePullRequestPane").then((module) => ({
    default: module.CodePullRequestPane,
  })),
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
const CodeTerminalPane = lazy(() =>
  import("../checkout/CodeTerminalPane").then((module) => ({ default: module.CodeTerminalPane })),
);

type TerminalResult = Extract<CodeOperationResult, { readonly kind: "terminal-state" }>;

/** The tools a thread opens beside its conversation in a paired browser. */
export type RemoteThreadTool =
  | "files"
  | "review"
  | "pull-request"
  | "simulator"
  | "browser"
  | "vitals"
  | "terminal"
  | "ports";

export interface RemoteThreadPortForwards {
  readonly open: (
    port: number,
  ) => Promise<
    | { readonly kind: "opened"; readonly port: number }
    | { readonly kind: "refused"; readonly message: string }
  >;
  readonly list: () => Promise<RemoteForwardListOutcome>;
  readonly close: (forwardId: string) => Promise<RemoteForwardCloseOutcome>;
}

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
 * A checkout thread's iOS Simulator over the device session: the destinations,
 * the live screen and the input, the same workbench a window draws. The live
 * view needs the Octant desktop app on the Mac, which the host says when it
 * is missing. In a Full-access thread input just runs; below it, the device
 * confirms on this page what a window would confirm natively.
 */
export function RemoteCodeSimulator(props: {
  readonly controller: CheckoutThreadController;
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
      mode: THREAD_ROUTE.checkout,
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
 * A checkout thread's changes over the device session: the same Review a window
 * draws, file by file, with the turn a card named. Staging and reversing
 * hunks just run in a Full-access thread; below it, the device confirms each
 * on this page, where a window would confirm natively.
 */
export function RemoteCodeReview(props: {
  readonly controller: CheckoutThreadController;
  readonly listingClient?: CodeFileListingClient;
  readonly requestedFile?: CodeReviewFileRequest;
  readonly onFullReview: () => void;
  readonly requestApproval?: DeviceApprovals["operation"];
}) {
  const view = props.controller.activeView;
  if (view === undefined) return <OctantEmpty state="loading" title="Loading changes" />;
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading changes" />}>
      <DockReviewTool
        onFullReview={props.onFullReview}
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
 * A checkout thread's Pull request form and review over the device session. A
 * device the host's own person paired at Full also reads and attaches the
 * thread's Browser proof; every other device is offered no proof option and
 * is refused proof reads by the host.
 */
export function RemoteCodePullRequest(props: {
  readonly controller: CheckoutThreadController;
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
 * which the person takes over and hands back, with direct host download
 * controls and the thread's journaled downloads for a Full person-paired device.
 */
export function RemoteThreadBrowser(props: {
  readonly client: BrowserAutomationClient;
  readonly mode: FolderBoundRoute;
  readonly threadId: string;
  readonly projectId?: ProjectId;
  readonly shellSettingsPort?: RemoteShellSettingsPort | undefined;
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
    <>
      {tab.threadId === undefined ? null : (
        <BrowserDownloadsPanel
          client={props.client}
          {...(props.shellSettingsPort === undefined
            ? {}
            : { shellSettingsPort: props.shellSettingsPort })}
          threadId={tab.threadId}
        />
      )}
      <Suspense fallback={<OctantEmpty state="loading" title="Loading the Browser" />}>
        <BrowserWorkspace
          client={props.client}
          {...(props.projectId === undefined ? {} : { projectId: props.projectId })}
          tab={tab}
        />
      </Suspense>
    </>
  );
}

const rememberedRemoteTerminalIds = new WeakMap<
  CheckoutThreadController["client"],
  Map<string, CodeTerminalId>
>();

function rememberedTerminalKey(threadId: unknown, checkoutId: unknown): string {
  return `${String(threadId)}:${String(checkoutId)}`;
}

function getRememberedTerminalId(
  client: CheckoutThreadController["client"],
  threadId: unknown,
  checkoutId: unknown,
): CodeTerminalId | undefined {
  return rememberedRemoteTerminalIds.get(client)?.get(rememberedTerminalKey(threadId, checkoutId));
}

function setRememberedTerminalId(
  client: CheckoutThreadController["client"],
  threadId: unknown,
  checkoutId: unknown,
  terminalId: CodeTerminalId,
): void {
  let byScope = rememberedRemoteTerminalIds.get(client);
  if (byScope === undefined) {
    byScope = new Map();
    rememberedRemoteTerminalIds.set(client, byScope);
  }
  byScope.set(rememberedTerminalKey(threadId, checkoutId), terminalId);
}

/**
 * A checkout thread's terminal over the device session for a Full person-paired
 * browser: reuses `CodeTerminalPane` with its Browser grant switch and host
 * state, attaching an existing shell or starting one for this session.
 */
export function RemoteCodeTerminal(props: { readonly controller: CheckoutThreadController }) {
  const view = props.controller.activeView;
  const threadId = view?.thread.id;
  const checkoutId = view?.checkout.id;
  const checkoutAvailability = view?.checkout.availability;
  const executionPolicy = view?.thread.executionPolicy;
  const [terminal, setTerminal] = useState<TerminalResult>();
  const [startedTerminalId, setStartedTerminalId] = useState<CodeTerminalId>();
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<string>();
  const startInFlight = useRef(false);

  const start = useCallback(
    async (requestedTerminalId: CodeTerminalId, isActive: () => boolean = () => true) => {
      if (
        threadId === undefined ||
        checkoutId === undefined ||
        executionPolicy === "plan" ||
        startInFlight.current
      ) {
        return;
      }
      startInFlight.current = true;
      setLoading(true);
      setFailure(undefined);
      setStartedTerminalId(requestedTerminalId);
      try {
        const result = await props.controller.client.executeOperation({
          kind: "start-terminal",
          operationId: decodeCodeOperationId(crypto.randomUUID()),
          threadId,
          checkoutId,
          terminalId: requestedTerminalId,
          columns: 100,
          rows: 30,
          credentialRefs: [],
        });
        if (!isActive()) return;
        if (result.kind === "terminal-state") {
          setRememberedTerminalId(props.controller.client, threadId, checkoutId, result.terminalId);
          setTerminal(result);
        } else if (result.kind === "operation-failed") {
          setFailure(result.failure.message);
        } else {
          setFailure("That computer returned no terminal process.");
        }
      } catch {
        if (isActive()) setFailure("Terminal start failed. Reconnect and retry.");
      } finally {
        startInFlight.current = false;
        if (isActive()) setLoading(false);
      }
    },
    [checkoutId, executionPolicy, props.controller.client, threadId],
  );

  useEffect(() => {
    setTerminal(undefined);
    setStartedTerminalId(undefined);
    setFailure(undefined);
    if (
      threadId === undefined ||
      checkoutId === undefined ||
      checkoutAvailability !== "available"
    ) {
      setLoading(false);
      return;
    }
    let active = true;
    const isActive = () => active;
    // Reattach the active shell (for example, a replacement started when the
    // Browser grant was toggled on) instead of falling back to the stopped
    // thread-derived ID after closing and reopening the Terminal tool.
    const preferredTerminalId =
      getRememberedTerminalId(props.controller.client, threadId, checkoutId) ??
      decodeCodeTerminalId(String(threadId));
    setLoading(true);
    void (async () => {
      try {
        const attached = await props.controller.client.executeOperation({
          kind: "attach-terminal",
          operationId: decodeCodeOperationId(crypto.randomUUID()),
          threadId,
          checkoutId,
          terminalId: preferredTerminalId,
        });
        if (!active) return;
        if (attached.kind === "terminal-state" && attached.state !== "unavailable") {
          setRememberedTerminalId(
            props.controller.client,
            threadId,
            checkoutId,
            attached.terminalId,
          );
          setTerminal(attached);
          setLoading(false);
          return;
        }
        if (
          attached.kind === "operation-failed" &&
          attached.failure.category === "unauthorized" &&
          attached.failure.message === THREAD_RESPONSE_MESSAGES.terminalElsewhere
        ) {
          if (executionPolicy === "plan") {
            setLoading(false);
            return;
          }
          await start(decodeCodeTerminalId(crypto.randomUUID()), isActive);
          return;
        }
        if (attached.kind === "operation-failed" && attached.failure.category !== "unavailable") {
          setFailure(attached.failure.message);
          setLoading(false);
          return;
        }
        if (executionPolicy === "plan") {
          setLoading(false);
          return;
        }
        await start(preferredTerminalId, isActive);
      } catch {
        if (active) {
          setFailure("Terminal could not be opened. Reconnect and retry.");
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [checkoutAvailability, checkoutId, executionPolicy, props.controller.client, start, threadId]);

  if (view === undefined) {
    return <OctantEmpty state="loading" title="Loading the terminal" />;
  }
  if (view.checkout.availability === "waiting") {
    return <OctantEmpty state="loading" title="Connecting repository checkout" />;
  }
  if (view.checkout.availability === "unavailable") {
    return (
      <OctantEmpty
        message="The thread's checkout is unavailable."
        role="alert"
        state="warning"
        title="This checkout can't be read"
      />
    );
  }
  if (loading && terminal === undefined) {
    return <OctantEmpty state="loading" title="Starting repository terminal" />;
  }
  if (terminal === undefined) {
    return (
      <div className="flex flex-col gap-2 p-3">
        {view.thread.executionPolicy === "plan" ? (
          <OctantAlert layout="row" tone="neutral">
            Plan access keeps terminal replay read-only.
          </OctantAlert>
        ) : null}
        {failure === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            {failure}
          </OctantAlert>
        )}
        {view.thread.executionPolicy !== "plan" ? (
          <OctantButton
            onClick={() => void start(decodeCodeTerminalId(crypto.randomUUID()))}
            size="sm"
            type="button"
            variant="secondary"
          >
            Start terminal
          </OctantButton>
        ) : null}
      </div>
    );
  }
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading the terminal" />}>
      <CodeTerminalPane
        client={props.controller.client}
        createOperationId={() => decodeCodeOperationId(crypto.randomUUID())}
        executionPolicy={view.thread.executionPolicy}
        offerBrowserGrant={view.checkout.kind !== "remote-root"}
        startsIn={String(view.thread.workingDirectory ?? ".")}
        {...(view.checkout.kind === "remote-root" ? { onServer: true } : {})}
        startedHere={
          startedTerminalId !== undefined &&
          String(startedTerminalId) === String(terminal.terminalId)
        }
        onOpeningDrawn={() => setStartedTerminalId(undefined)}
        onTerminalIdChange={(nextTerminalId) =>
          setRememberedTerminalId(
            props.controller.client,
            view.thread.id,
            view.checkout.id,
            nextTerminalId,
          )
        }
        restart={{
          columns: 100,
          rows: 30,
          credentialRefs: [],
          createTerminalId: () => decodeCodeTerminalId(crypto.randomUUID()),
        }}
        result={terminal}
        scope={{ checkoutId: view.checkout.id, threadId: view.thread.id }}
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
        machine="This server"
        read={(signal) => resources(String(projectId), signal)}
        refusedMessage="This browser may not read this server's load."
        targetKey={`server-project:${String(projectId)}`}
        unavailableMessage="This server did not report its load. Trying again."
        waitingTitle="Reading this server"
      />
    </Suspense>
  );
}

/**
 * Loopback port-forward grants on the paired computer for a Full-access thread:
 * list active grants, open a loopback port grant, and stop any active grant.
 */
export function RemotePortForwardsPanel(props: {
  readonly hostName: string;
  readonly portForwards: RemoteThreadPortForwards;
}) {
  const { portForwards } = props;
  const [forwards, setForwards] = useState<ReadonlyArray<ActivePortForward>>([]);
  const [portInput, setPortInput] = useState("");
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<string>();

  const refresh = useCallback(async () => {
    const listed = await portForwards.list();
    if (listed.kind === "listed") {
      setForwards(listed.forwards);
    } else {
      setMessage(listed.message);
    }
  }, [portForwards]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openPort = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number(portInput.trim());
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
      setMessage("Enter a port between 1 and 65535.");
      return;
    }
    setBusy("open");
    setMessage(undefined);
    try {
      const outcome = await portForwards.open(parsed);
      if (outcome.kind === "refused") {
        setMessage(outcome.message);
      } else {
        setPortInput("");
        setMessage(
          `Opened a port forward for loopback port ${String(outcome.port)} on ${props.hostName}.`,
        );
        await refresh();
      }
    } finally {
      setBusy(undefined);
    }
  };

  const stopForward = async (forwardId: string) => {
    setBusy(`close:${forwardId}`);
    setMessage(undefined);
    try {
      const outcome = await portForwards.close(forwardId);
      if (outcome.kind === "refused") {
        setMessage(outcome.message);
      } else {
        setForwards((current) => current.filter((item) => item.forwardId !== forwardId));
        setMessage("Stopped port forward.");
      }
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div className="local-servers__forwards">
      <form className="local-servers__row" noValidate onSubmit={(event) => void openPort(event)}>
        <OctantInput
          aria-label={`Loopback port on ${props.hostName}`}
          disabled={busy !== undefined}
          inputMode="numeric"
          onChange={(event) => setPortInput(event.target.value)}
          placeholder="Loopback port (1–65535)"
          value={portInput}
        />
        <OctantButton disabled={busy !== undefined} size="sm" type="submit" variant="ghost">
          {busy === "open" ? "Forwarding…" : "Forward port"}
        </OctantButton>
      </form>
      {forwards.length === 0 ? (
        <p className="local-servers__state">No active port forwards on {props.hostName}.</p>
      ) : (
        <ul
          aria-label={`Active port forwards on ${props.hostName}`}
          className="local-servers__list"
        >
          {forwards.map((forward) => (
            <li className="local-servers__row" key={forward.forwardId}>
              <span>{`Port ${String(forward.remotePort)} on ${props.hostName}`}</span>
              <OctantButton
                aria-label={`Stop forwarding port ${String(forward.remotePort)}`}
                disabled={busy !== undefined}
                onClick={() => void stopForward(forward.forwardId)}
                size="sm"
                type="button"
                variant="ghost"
              >
                {busy === `close:${forward.forwardId}` ? "Stopping…" : "Stop forward"}
              </OctantButton>
            </li>
          ))}
        </ul>
      )}
      {message === undefined ? null : (
        <p className="local-servers__state" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
