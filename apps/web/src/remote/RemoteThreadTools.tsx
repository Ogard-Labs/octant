import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import { decodeBrowserThreadId, decodeWorkspaceTab, type ProjectId } from "@octant/contracts";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { CodeController } from "../code/useCodeController";
import type { CodeReviewFileRequest } from "../code/codeReviewNavigation";
import type { CodeFileListingClient } from "@octant/client-runtime";
import type { AppleProjectEntry } from "../apple/useAppleProjects";
import type {
  ActivePortForward,
  RemoteForwardCloseOutcome,
  RemoteForwardListOutcome,
} from "../home/runningServices";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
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

/** The tools a thread opens beside its conversation in a paired browser. */
export type RemoteThreadTool = "files" | "review" | "simulator" | "browser" | "ports";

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
