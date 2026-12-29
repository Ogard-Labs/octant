import { OctantEmpty } from "../ui/base/OctantEmpty";
import { ToolUnavailable } from "./ToolUnavailable";
import {
  CodeLocalReview,
  ReviewStatusChips,
  type CodeLocalReviewStatus,
  type CodeReviewLineSelection,
} from "../checkout/CodeLocalReview";
import { CheckoutTurnReviewTool } from "../checkout/CheckoutTurnReviewTool";
import {
  CodeLineNotes,
  type CodeLineNoteAnchor,
  type CodeLineNotesSendResult,
} from "../checkout/CodeLineNotes";
import { CodeMessageReview } from "../checkout/CodeMessageReview";
import type {
  CodeReviewFileRequest,
  CodeReviewPathRequest,
  CodeMessageReviewRequest,
} from "../checkout/codeReviewNavigation";
import type { CodeFileListingClient } from "@octant/client-runtime";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CodeApprovalId,
  CheckoutThreadBootstrap,
  CodeCheckoutId,
  CodeRelativePath,
  CheckoutThreadView,
} from "@octant/contracts/checkout-threads";
import { threadReachesCheckout } from "@octant/domain";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CodeDiffPane, type CodeDiffProjection } from "../checkout/CodeDiffPane";
import {
  defaultGitCheckoutId,
  reachableGitRepositoriesForThread,
  type CodeRepositoryOption,
} from "../checkout/threadRepositories";
import type { MonacoDiffRuntime } from "../checkout/MonacoEditorAdapter";
import { nativeCodeWorkspaceApprovals } from "../checkout/codeWorkspaceApprovals";
import { observeCheckoutThreadDiff } from "../checkout/observeCheckoutThreadDiff";
import { useCodeDiffIgnoreWhitespace } from "../checkout/codeDiffWhitespacePreference";
import { useCodeFileChangeWatch } from "../checkout/useCodeFileChangeWatch";
import type { OctantHostBridge } from "./hostBridge";

type CodeGitApprovalRequest = (
  command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
) => Promise<CodeApprovalId | undefined>;

export interface DockReviewToolProps {
  readonly requestedCodeReviewFile?: CodeReviewFileRequest;
  readonly onFullReview?: () => void;
  /** The thread's Code client; without one the tool only says it is loading. */
  readonly client?: CheckoutThreadClient;
  /** The thread as its own controller last read it. */
  readonly view?: CheckoutThreadView;
  /** Settings › Editor & terminal's diff layout, the default while the thread has no stored choice. */
  readonly defaultDiffLayout?: CheckoutThreadBootstrap["settings"]["defaultDiffLayout"];
  readonly threadId: ThreadId;
  readonly checkoutId?: CodeCheckoutId;
  readonly hostBridge?: OctantHostBridge;
  /**
   * A paired device's own confirmation of a hunk action, in place of the
   * desktop's native one, which a device does not have.
   */
  readonly requestApproval?: CodeGitApprovalRequest;
  readonly onOpenFile?: (relativePath: CodeRelativePath) => void;
  /** Opens where these changes are committed. */
  readonly onCommit?: () => void;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly createUuid?: () => string;
  readonly loadRuntime?: () => Promise<MonacoDiffRuntime>;
  /** Injected in tests; otherwise the checkout watch is built from the host. */
  readonly watchClient?: Pick<CodeFileListingClient, "watch">;
  /** Sends a turn's line notes as one ordinary follow-up message in this thread. */
  readonly onSendLineNotes?: (message: string) => Promise<CodeLineNotesSendResult>;
  /** Why line notes cannot be sent right now, such as a turn still running. */
  readonly lineNotesSendUnavailable?: string;
  readonly pullRequestReviewClient?: import("@octant/client-runtime").PullRequestReviewClient;
}

/**
 * Local checkout changes — and, when the checkout is clean, the branch diff a
 * finished run produced — beside the thread that owns them.
 *
 * Review never replaces the transcript. A pane switch remounts this tool on
 * the next thread's identity, and the first render after that identity
 * changes is empty-handed until the host answers again.
 */
export function DockReviewTool({
  requestedCodeReviewFile: request,
  ...props
}: DockReviewToolProps) {
  const [dismissed, setDismissed] = useState<CodeMessageReviewRequest>();
  if (request !== undefined && "sinceOperationId" in request) {
    if (dismissed === request) return <CheckoutReview {...props} />;
    if (props.client === undefined || props.view?.thread.id !== props.threadId)
      return <OctantEmpty state="loading" title="Loading review" />;
    return (
      <CodeMessageReview
        request={request}
        client={props.client}
        view={props.view}
        onFullReview={props.onFullReview ?? (() => setDismissed(request))}
      />
    );
  }
  return (
    <CheckoutReview
      {...props}
      {...(request === undefined ? {} : { requestedCodeReviewFile: request })}
    />
  );
}

function CheckoutReview(
  props: Omit<DockReviewToolProps, "requestedCodeReviewFile"> & {
    readonly requestedCodeReviewFile?: CodeReviewPathRequest;
  },
) {
  const view =
    props.view !== undefined && String(props.view.thread.id) === String(props.threadId)
      ? props.view
      : undefined;
  const repositories = useMemo(
    () => (view === undefined ? [] : reachableGitRepositoriesForThread(view)),
    [view],
  );
  const isReachable = (candidate: CodeCheckoutId): boolean =>
    (props.checkoutId !== undefined && String(candidate) === String(props.checkoutId)) ||
    (view !== undefined &&
      threadReachesCheckout(view.thread, candidate, "git-and-review").reachable);
  const [selectedCheckoutId, setSelectedCheckoutId] = useState<CodeCheckoutId | undefined>();
  useEffect(() => {
    setSelectedCheckoutId(undefined);
  }, [props.threadId]);
  useEffect(() => {
    const requested = props.requestedCodeReviewFile?.checkoutId;
    if (
      requested !== undefined &&
      ((props.checkoutId !== undefined && String(requested) === String(props.checkoutId)) ||
        (view !== undefined &&
          threadReachesCheckout(view.thread, requested, "git-and-review").reachable))
    ) {
      setSelectedCheckoutId(requested);
    }
  }, [props.checkoutId, props.requestedCodeReviewFile, view]);
  const defaultCheckout = view === undefined ? undefined : defaultGitCheckoutId(view);
  const activeSelected =
    selectedCheckoutId !== undefined && isReachable(selectedCheckoutId)
      ? selectedCheckoutId
      : undefined;
  // ReviewWorkspace always passes `checkoutId` defaulting to `view.checkout.id`.
  // When that primary checkout is a plain folder holding linked Git repositories,
  // treat it as the default rather than an explicit override so Diff opens the
  // first linked Git checkout instead of observing the non-Git parent folder.
  const explicitPropCheckout =
    props.checkoutId !== undefined &&
    (view === undefined ||
      String(props.checkoutId) !== String(view.checkout.id) ||
      view.checkout.kind !== "plain-folder")
      ? props.checkoutId
      : undefined;
  const checkoutId = activeSelected ?? explicitPropCheckout ?? defaultCheckout;
  if (props.client === undefined || view === undefined || checkoutId === undefined) {
    return <OctantEmpty state="loading" title="Loading review" />;
  }
  if (
    props.requestedCodeReviewFile !== undefined &&
    !isReachable(props.requestedCodeReviewFile.checkoutId)
  )
    return (
      <ToolUnavailable
        reason="Open that checkout to review it. Its files cannot be moved here."
        title={
          props.requestedCodeReviewFile.receiptOperationId === undefined
            ? "This belongs to an earlier checkout"
            : "This receipt belongs to an earlier checkout"
        }
        tool="review"
      />
    );
  if (props.requestedCodeReviewFile?.turnCapture !== undefined)
    return (
      <CheckoutTurnReviewTool
        client={props.client}
        view={view}
        threadId={props.threadId}
        request={props.requestedCodeReviewFile}
        capture={props.requestedCodeReviewFile.turnCapture}
        {...(props.defaultDiffLayout === undefined
          ? {}
          : { defaultDiffLayout: props.defaultDiffLayout })}
        {...(props.createUuid === undefined ? {} : { createUuid: props.createUuid })}
        {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
        {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
        {...(props.onCommit === undefined ? {} : { onCommit: props.onCommit })}
        {...lineNoteProps(props)}
      />
    );
  return (
    <BoundReview
      {...(props.requestedCodeReviewFile === undefined
        ? {}
        : { requestedCodeReviewFile: props.requestedCodeReviewFile })}
      key={`${String(props.threadId)}:${String(checkoutId)}`}
      checkoutId={checkoutId}
      client={props.client}
      {...(props.defaultDiffLayout === undefined
        ? {}
        : { defaultDiffLayout: props.defaultDiffLayout })}
      threadId={props.threadId}
      view={view}
      repositories={repositories}
      onSelectRepository={setSelectedCheckoutId}
      {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
      {...(props.requestApproval === undefined ? {} : { requestApproval: props.requestApproval })}
      {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
      {...(props.onCommit === undefined ? {} : { onCommit: props.onCommit })}
      {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
      {...(props.windowCapability === undefined
        ? {}
        : { windowCapability: props.windowCapability })}
      {...(props.createUuid === undefined ? {} : { createUuid: props.createUuid })}
      {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
      {...(props.watchClient === undefined ? {} : { watchClient: props.watchClient })}
      {...(props.pullRequestReviewClient === undefined
        ? {}
        : { pullRequestReviewClient: props.pullRequestReviewClient })}
      {...lineNoteProps(props)}
    />
  );
}

function lineNoteProps(
  props: Pick<DockReviewToolProps, "onSendLineNotes" | "lineNotesSendUnavailable">,
): Pick<DockReviewToolProps, "onSendLineNotes" | "lineNotesSendUnavailable"> {
  return {
    ...(props.onSendLineNotes === undefined ? {} : { onSendLineNotes: props.onSendLineNotes }),
    ...(props.lineNotesSendUnavailable === undefined
      ? {}
      : { lineNotesSendUnavailable: props.lineNotesSendUnavailable }),
  };
}

function BoundReview(props: {
  readonly requestedCodeReviewFile?: CodeReviewPathRequest;
  readonly checkoutId: CodeCheckoutId;
  readonly client: CheckoutThreadClient;
  readonly defaultDiffLayout?: CheckoutThreadBootstrap["settings"]["defaultDiffLayout"];
  readonly threadId: ThreadId;
  readonly view: CheckoutThreadView;
  readonly hostBridge?: OctantHostBridge;
  readonly requestApproval?: CodeGitApprovalRequest;
  readonly onOpenFile?: (relativePath: CodeRelativePath) => void;
  readonly onCommit?: () => void;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly createUuid?: () => string;
  readonly loadRuntime?: () => Promise<MonacoDiffRuntime>;
  readonly watchClient?: Pick<CodeFileListingClient, "watch">;
  readonly onSendLineNotes?: (message: string) => Promise<CodeLineNotesSendResult>;
  readonly lineNotesSendUnavailable?: string;
  readonly pullRequestReviewClient?: import("@octant/client-runtime").PullRequestReviewClient;
  readonly repositories?: ReadonlyArray<CodeRepositoryOption>;
  readonly onSelectRepository?: (checkoutId: CodeCheckoutId) => void;
}) {
  const nextUuid = useCallback(
    () => props.createUuid?.() ?? globalThis.crypto.randomUUID(),
    [props.createUuid],
  );
  const [line, setLine] = useState<CodeReviewLineSelection>();
  const [lineInDiff, setLineInDiff] = useState(false);
  const [commentHost] = useState(() => document.createElement("div"));
  const [noteAnchor, setNoteAnchor] = useState<CodeLineNoteAnchor>();
  const [projection, setProjection] = useState<CodeDiffProjection>({ state: "loading" });
  const [stale, setStale] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [status, setStatus] = useState<CodeLocalReviewStatus>();
  const [ignoreWhitespace, setIgnoreWhitespace] = useCodeDiffIgnoreWhitespace();
  const scope = useMemo(
    () => ({ checkoutId: props.checkoutId, threadId: props.threadId }),
    [props.checkoutId, props.threadId],
  );

  const workingTreeOnly =
    props.requestedCodeReviewFile !== undefined &&
    props.requestedCodeReviewFile.receiptOperationId === undefined;
  const observe = useCallback(async () => {
    setLine(undefined);
    setStale(false);
    setProjection({ state: "loading" });
    setProjection(
      await observeCheckoutThreadDiff(props.client, nextUuid, scope, {
        ignoreWhitespace,
        workingTreeOnly,
      }),
    );
  }, [ignoreWhitespace, nextUuid, props.client, scope, workingTreeOnly]);

  useEffect(() => {
    // Clear the previous subject's files before the next observation lands.
    setStale(false);
    setProjection({ state: "loading" });
    void observe();
  }, [observe]);

  useCodeFileChangeWatch({
    enabled: projection.state === "available" || projection.state === "run",
    threadId: props.threadId,
    checkoutId: props.checkoutId,
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    ...(props.watchClient === undefined ? {} : { client: props.watchClient }),
    onChanged: () => setStale(true),
  });

  const refreshingClient = useMemo(
    (): CheckoutThreadClient => ({
      ...props.client,
      async executeOperation(command) {
        const result = await props.client.executeOperation(command);
        if (result.kind === "git-mutation-state" && result.state === "completed") void observe();
        return result;
      },
    }),
    [observe, props.client],
  );

  const requestApproval =
    props.requestApproval ?? nativeCodeWorkspaceApprovals(props.hostBridge, props.view)?.git;

  const unreadable = projection.state === "unavailable";
  return (
    <>
      {props.requestedCodeReviewFile === undefined ? null : workingTreeOnly ? (
        <p className="oct-meta px-4 py-2" role="note">
          Current working tree · {props.requestedCodeReviewFile.path}
        </p>
      ) : (
        <p className="oct-meta px-4 py-2" role="note">
          Opened {props.requestedCodeReviewFile.path} from a completed turn in this checkout. This
          is the current captured comparison, not a frozen diff of that turn.
        </p>
      )}
      <CodeDiffPane
        selectedReviewLine={line}
        commentHost={lineInDiff ? commentHost : undefined}
        onSelectReviewLine={(selection, text, inDiff) => {
          setLine(selection);
          setLineInDiff(inDiff === true);
          // Line notes answer a turn, so they appear only in Review opened from one.
          if (props.requestedCodeReviewFile?.receiptOperationId !== undefined)
            setNoteAnchor({
              path: selection.path,
              side: selection.side,
              line: selection.line,
              text,
            });
        }}
        {...(props.requestedCodeReviewFile === undefined
          ? {}
          : { requestedCodeReviewFile: props.requestedCodeReviewFile })}
        client={refreshingClient}
        createGitOperationId={() => nextUuid() as never}
        createOperationId={() => nextUuid() as never}
        defaultLayout={props.defaultDiffLayout ?? "unified"}
        diff={projection}
        offerOnPhone={
          props.view.checkout.kind !== "remote-root" &&
          String(props.checkoutId) === String(props.view.checkout.id) &&
          props.requestedCodeReviewFile?.receiptOperationId === undefined
        }
        {...(props.repositories !== undefined &&
        props.repositories.length > 1 &&
        props.onSelectRepository !== undefined
          ? {
              repositories: props.repositories,
              selectedCheckoutId: props.checkoutId,
              onSelectRepository: props.onSelectRepository,
            }
          : {})}
        info="Checkout changes only. Edits in extra Project folders are left out. Review is local; it cannot change anything on GitHub."
        onRefresh={() => {
          setRefreshTick((value) => value + 1);
          void observe();
        }}
        statusTrail={
          status === undefined || unreadable ? null : <ReviewStatusChips status={status} />
        }
        {...(props.onCommit === undefined ||
        props.view.thread.executionPolicy === "plan" ||
        projection.state !== "available"
          ? {}
          : { onCommit: props.onCommit })}
        ignoreWhitespace={{
          value: ignoreWhitespace,
          onChange: setIgnoreWhitespace,
        }}
        executionPolicy={props.view.thread.executionPolicy}
        {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
        {...(props.onOpenFile === undefined
          ? {}
          : { onOpenFile: (path) => props.onOpenFile?.(path as CodeRelativePath) })}
        {...(requestApproval === undefined ? {} : { requestApproval })}
        {...(stale
          ? {
              staleNotice: {
                message: "Git state changed; refresh the diff.",
                onRefresh: () => void observe(),
              },
            }
          : {})}
      />
      {props.requestedCodeReviewFile?.receiptOperationId === undefined || unreadable ? null : (
        <CodeLineNotes
          {...(noteAnchor === undefined ? {} : { anchor: noteAnchor })}
          {...(props.onSendLineNotes === undefined ? {} : { onSend: props.onSendLineNotes })}
          {...(props.lineNotesSendUnavailable === undefined
            ? {}
            : { sendUnavailable: props.lineNotesSendUnavailable })}
        />
      )}
      {/* A checkout that cannot be read has no findings to load either: the
          comparison's state is the pane's one message and its Try again the
          one way out. Two warnings stood stacked there, each with its own. */}
      {unreadable ? null : (
        <CodeLocalReview
          client={props.client}
          scope={scope}
          executionPolicy={props.view.thread.executionPolicy}
          {...(line === undefined ? {} : { line })}
          {...(lineInDiff ? { commentHost } : {})}
          onCloseComment={() => setLine(undefined)}
          {...(props.createUuid === undefined ? {} : { createUuid: props.createUuid })}
          {...(props.pullRequestReviewClient === undefined
            ? {}
            : { pullRequestReviewClient: props.pullRequestReviewClient })}
          onRefreshComparison={() => void observe()}
          onStatus={setStatus}
          refreshTick={refreshTick}
        />
      )}
    </>
  );
}
