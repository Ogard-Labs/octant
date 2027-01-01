import { pullRequestRowStateMark } from "../checkout/pullRequestState";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { ToolUnavailable, toolCannotOpen } from "./ToolUnavailable";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { PullRequestReviewClient } from "@octant/client-runtime";
import type {
  CodeProjectPullRequestActionCommand,
  CodeProjectPullRequestActionContext,
  CodeProjectPullRequestActionContextQuery,
  CodeProjectPullRequestActionOutcome,
  CodeProjectPullRequestDetailObserved,
  CodeProjectPullRequestDetailQuery,
  CodeProjectPullRequestDetailRefreshCommand,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestForgeTarget,
  CheckoutProjectPullRequestLinkedThread,
  CodeProjectPullRequestAutoFixCommand,
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeOutcome,
  CodeProjectPullRequestMergeWhenReadyCommand,
  CodeProjectPullRequestQuery,
  CodeProjectPullRequestRow,
  CodeProjectPullRequestStackMergeCommand,
  CodeProjectPullRequestStackMergeOutcome,
  CodeProjectPullRequestStackRebaseCommand,
  CodeProjectPullRequestStackRebaseOutcome,
  CodeProjectPullRequestSwitchOutcome,
  CodeProjectPullRequestSwitchesView,
  CodeProjectPullRequestView,
  CodePullRequestLineNotesSource,
  ThreadId,
} from "@octant/contracts";
import { derivePullRequestStacks } from "@octant/domain/pull-request-stack-policy";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CodeLineNotesSendResult } from "../checkout/CodeLineNotes";
import {
  pullRequestCatalogKey,
  usePullRequestCatalog,
  type HeldPullRequestFact,
} from "../checkout/PullRequestReferenceCatalog";
import type { CheckoutThreadRestOutcome } from "../checkout/useCheckoutThreadController";
import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import type { ProjectPullRequestPersonAction } from "../checkout/ProjectPullRequestActions";
import {
  ProjectPullRequestReviewPane,
  type ProjectPullRequestReviewPaneProps,
} from "../checkout/ProjectPullRequestReviewPane";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface DockProjectPullRequestReviewToolProps {
  readonly query: CodeProjectPullRequestDetailQuery;
  readonly load: (
    query: CodeProjectPullRequestDetailQuery,
  ) => Promise<CodeProjectPullRequestDetailView>;
  readonly refresh: (
    command: CodeProjectPullRequestDetailRefreshCommand,
  ) => Promise<CodeProjectPullRequestDetailView>;
  /** The page and side panel share a reading layout that adapts to the pane width. */
  readonly layout?: "dock" | "page" | "side-panel";
  /**
   * The Project's GitHub host, for the link shown before the detail loads.
   * Absent while it is not known: the view waits for the detail instead.
   */
  readonly repositoryHost?: string | undefined;
  readonly updatedAt?: string;
  /**
   * The list beside the page let go of this pull request after the page read
   * it, so it was merged or closed: the page reads it again, once.
   */
  readonly unlisted?: boolean;
  readonly onOpenLinkedThread?: (thread: CheckoutProjectPullRequestLinkedThread) => void;
  readonly onOpenReviewThread?: (
    detail: CodeProjectPullRequestDetailObserved,
    question?: string,
  ) => void;
  readonly onMerge?: (
    method: CodeProjectPullRequestMergeMethod,
    headSha: string,
  ) => Promise<CodeProjectPullRequestMergeOutcome>;
  /** The cached snapshot the stack is read from; it asks the forge for nothing. */
  readonly loadPullRequests?: (
    query: CodeProjectPullRequestQuery,
  ) => Promise<CodeProjectPullRequestView>;
  readonly mergeStack?: (
    command: CodeProjectPullRequestStackMergeCommand,
  ) => Promise<CodeProjectPullRequestStackMergeOutcome>;
  readonly rebaseStack?: (
    command: CodeProjectPullRequestStackRebaseCommand,
  ) => Promise<CodeProjectPullRequestStackRebaseOutcome>;
  readonly loadActionContext?: (
    query: CodeProjectPullRequestActionContextQuery,
  ) => Promise<CodeProjectPullRequestActionContext>;
  readonly draftDescription?: ProjectPullRequestReviewPaneProps["onRedraftDescription"];
  readonly act?: (
    command: CodeProjectPullRequestActionCommand,
  ) => Promise<CodeProjectPullRequestActionOutcome>;
  readonly loadSwitches?: (
    target: CodeProjectPullRequestForgeTarget,
  ) => Promise<CodeProjectPullRequestSwitchesView>;
  readonly setMergeWhenReady?: (
    command: CodeProjectPullRequestMergeWhenReadyCommand,
  ) => Promise<CodeProjectPullRequestSwitchOutcome>;
  readonly setAutoFix?: (
    command: CodeProjectPullRequestAutoFixCommand,
  ) => Promise<CodeProjectPullRequestSwitchOutcome>;
  readonly onSendLineNotes?: (
    threadId: ThreadId,
    message: string,
    source: CodePullRequestLineNotesSource,
  ) => Promise<CodeLineNotesSendResult>;
  readonly pullRequestReviewClient?: PullRequestReviewClient;
  /** Offered in the page's More actions when the pull request is open in a thread. */
  readonly onUnlinkFromThread?: () => Promise<CheckoutThreadRestOutcome>;
}

/**
 * How often an open review re-reads its switches. The host observes the
 * forge about once a minute, so a faster read would only repeat itself.
 */
const SWITCHES_REFRESH_MS = 20_000;

type DetailState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly view: CodeProjectPullRequestDetailView;
      readonly provisional?: boolean;
    }
  | {
      readonly status: "refreshing";
      readonly view: CodeProjectPullRequestDetailView;
      readonly provisional?: boolean;
    }
  | {
      readonly status: "error";
      readonly message: string;
      readonly view?: CodeProjectPullRequestDetailView;
      readonly provisional?: boolean;
    };

function detailStateView(state: DetailState): CodeProjectPullRequestDetailView | undefined {
  return state.status === "loading" ? undefined : state.view;
}

function detailStateProvisional(state: DetailState): boolean {
  return state.status !== "loading" && state.provisional === true;
}

function provisionalState(view: CodeProjectPullRequestDetailView | undefined): DetailState {
  return view === undefined
    ? { status: "loading" }
    : { status: "refreshing", view, provisional: true };
}

function provisionalViewFromFact(
  query: CodeProjectPullRequestDetailQuery,
  fact: HeldPullRequestFact,
  host: string | undefined,
): CodeProjectPullRequestDetailView | undefined {
  const url = githubPullRequestUrl(query, host);
  if (url === undefined) return undefined;
  const pullRequestState = fact.state;
  if (pullRequestState === "unknown") return undefined;
  const repo = `${query.repositoryOwner}/${query.repositoryName}`;
  return {
    version: 1,
    query,
    detail: {
      state: "observed",
      freshness: "stale",
      ambiguous: false,
      staleSections: [],
      number: query.number,
      url: url as CodeProjectPullRequestDetailObserved["url"],
      title: fact.title ?? "",
      pullRequestState,
      baseRepository: repo,
      baseBranch: "",
      headRepository: repo,
      headBranch: "",
      headSha: "",
      author: "",
      mergeability: "unknown",
      matchesDeliveryBranch: false,
      description: "",
      diff: "",
      diffTruncated: false,
      commits: [],
      files: [],
      checks: [],
      reviews: [],
      comments: [],
    },
    freshness: { status: "empty" },
    linkedThreads: [],
    generatedAt: (fact.updatedAt ??
      new Date().toISOString()) as CodeProjectPullRequestDetailView["generatedAt"],
  };
}

function provisionalViewFromRow(
  query: CodeProjectPullRequestDetailQuery,
  row: CodeProjectPullRequestRow,
  host: string | undefined,
): CodeProjectPullRequestDetailView | undefined {
  const pullRequestState = pullRequestRowStateMark(row).tone;
  if (pullRequestState === "unknown") return undefined;
  const repo = `${query.repositoryOwner}/${query.repositoryName}`;
  const url = githubPullRequestUrl(query, host);
  if (url === undefined) return undefined;
  return {
    version: 1,
    query,
    detail: {
      state: "observed",
      freshness: "stale",
      ambiguous: false,
      staleSections: [],
      number: row.number,
      url: url as CodeProjectPullRequestDetailObserved["url"],
      title: row.title,
      pullRequestState,
      baseRepository: repo,
      baseBranch: row.baseBranch,
      headRepository: repo,
      headBranch: row.headBranch,
      headSha: "",
      author: row.author,
      mergeability: row.mergeability,
      matchesDeliveryBranch: false,
      description: "",
      diff: "",
      diffTruncated: false,
      commits: [],
      files: [],
      checks: [],
      reviews: [],
      comments: [],
    },
    freshness: { status: "empty" },
    linkedThreads: row.linkedThreads,
    generatedAt: row.updatedAt as CodeProjectPullRequestDetailView["generatedAt"],
  };
}

function matchingSnapshotRow(
  rows: ReadonlyArray<CodeProjectPullRequestRow> | undefined,
  query: CodeProjectPullRequestDetailQuery,
): CodeProjectPullRequestRow | undefined {
  if (rows === undefined) return undefined;
  const repo = `${query.repositoryOwner}/${query.repositoryName}`.toLowerCase();
  return rows.find(
    (row) =>
      row.number === query.number &&
      String(row.projectId) === String(query.projectId) &&
      `${row.repositoryOwner}/${row.repositoryName}`.toLowerCase() === repo,
  );
}

/**
 * The stack the snapshot puts this pull request in, while its own fresh reading
 * still agrees: a layer that landed, or was pointed at another base since the
 * snapshot, is shown alone rather than in a stack it left.
 */
function stackOf(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  query: CodeProjectPullRequestDetailQuery,
  detail: CodeProjectPullRequestDetailObserved,
): ReadonlyArray<CodeProjectPullRequestRow> | undefined {
  if (detail.pullRequestState !== "open" && detail.pullRequestState !== "draft") return undefined;
  const repository = `${query.repositoryOwner}/${query.repositoryName}`.toLowerCase();
  const isThis = (row: CodeProjectPullRequestRow) =>
    row.number === query.number &&
    String(row.projectId) === String(query.projectId) &&
    `${row.repositoryOwner}/${row.repositoryName}`.toLowerCase() === repository;
  const stack = derivePullRequestStacks(rows).find((layers) => layers.some(isThis));
  const row = stack?.find(isThis);
  return row?.baseBranch === detail.baseBranch && row.headBranch === detail.headBranch
    ? stack
    : undefined;
}

/**
 * Open pull requests in the same repository and Project whose base is one of
 * the stack's branches but that are not themselves a layer: a rebase moves
 * that branch under them, so the confirmation names them.
 */
function outsideChildrenOf(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  layers: ReadonlyArray<CodeProjectPullRequestRow>,
): ReadonlyArray<CodeProjectPullRequestRow> {
  const [bottom] = layers;
  if (bottom === undefined) return [];
  const repository = `${bottom.repositoryOwner}/${bottom.repositoryName}`.toLowerCase();
  const heads = new Set(layers.map((layer) => layer.headBranch));
  const numbers = new Set(layers.map((layer) => layer.number));
  return rows.filter(
    (row) =>
      String(row.projectId) === String(bottom.projectId) &&
      `${row.repositoryOwner}/${row.repositoryName}`.toLowerCase() === repository &&
      row.state === "open" &&
      heads.has(row.baseBranch) &&
      !numbers.has(row.number),
  );
}

export function DockProjectPullRequestReviewTool(props: DockProjectPullRequestReviewToolProps) {
  return props.query.forge === undefined ? (
    <PullRequestReviewTool {...props} />
  ) : (
    <PullRequestReviewTool {...gitlabWithoutUnsupported(props)} />
  );
}

/**
 * On a GitLab merge request the person comments, replies, reviews, closes or
 * reopens it, merges it or its stack, and controls Auto-fix and Merge when ready.
 * Nothing else is bound, whatever the caller passed: no stack
 * rebase, line note to a thread, unlink, chat, Guide or reviewer, because the
 * host offers none of them for GitLab yet. Its detail and actions name its own
 * Project's forge and path.
 */
function gitlabWithoutUnsupported(
  props: DockProjectPullRequestReviewToolProps,
): DockProjectPullRequestReviewToolProps {
  return {
    query: props.query,
    load: props.load,
    refresh: props.refresh,
    ...(props.act === undefined ? {} : { act: props.act }),
    ...(props.loadActionContext === undefined
      ? {}
      : { loadActionContext: props.loadActionContext }),
    ...(props.onOpenLinkedThread === undefined
      ? {}
      : { onOpenLinkedThread: props.onOpenLinkedThread }),
    ...(props.onMerge === undefined ? {} : { onMerge: props.onMerge }),
    ...(props.loadPullRequests === undefined ? {} : { loadPullRequests: props.loadPullRequests }),
    ...(props.mergeStack === undefined ? {} : { mergeStack: props.mergeStack }),
    ...(props.loadSwitches === undefined ? {} : { loadSwitches: props.loadSwitches }),
    ...(props.setAutoFix === undefined ? {} : { setAutoFix: props.setAutoFix }),
    ...(props.setMergeWhenReady === undefined
      ? {}
      : { setMergeWhenReady: props.setMergeWhenReady }),
    ...(props.layout === undefined ? {} : { layout: props.layout }),
    ...(props.updatedAt === undefined ? {} : { updatedAt: props.updatedAt }),
    ...(props.unlisted === undefined ? {} : { unlisted: props.unlisted }),
  };
}

function PullRequestReviewTool(props: DockProjectPullRequestReviewToolProps) {
  const repositoryHost = props.repositoryHost;
  const forge = props.query.forge;
  const gitlab = forge !== undefined;
  const refreshFailure = gitlab
    ? "Could not refresh this merge request from GitLab."
    : "Could not refresh this pull request from GitHub.";
  const catalog = usePullRequestCatalog();
  const heldFact = gitlab
    ? undefined
    : catalog?.entriesByKey.get(
        pullRequestCatalogKey(
          props.query.repositoryOwner,
          props.query.repositoryName,
          props.query.number,
        ),
      );
  const [workspace, setWorkspace] = useState<DetailState>(() =>
    provisionalState(
      heldFact === undefined
        ? undefined
        : provisionalViewFromFact(props.query, heldFact, repositoryHost),
    ),
  );
  const [switches, setSwitches] = useState<CodeProjectPullRequestSwitchesView>();
  const [snapshot, setSnapshot] = useState<CodeProjectPullRequestView>();
  const loadRef = useRef(props.load);
  const refreshRef = useRef(props.refresh);
  const loadSwitchesRef = useRef(props.loadSwitches);
  const heldFactRef = useRef(heldFact);
  useEffect(() => {
    loadRef.current = props.load;
    refreshRef.current = props.refresh;
    loadSwitchesRef.current = props.loadSwitches;
    heldFactRef.current = heldFact;
  });
  const target: CodeProjectPullRequestForgeTarget = {
    ...(forge === undefined ? {} : { forge }),
    projectId: props.query.projectId,
    repositoryOwner: props.query.repositoryOwner,
    repositoryName: props.query.repositoryName,
    number: props.query.number,
  };

  // Stable across renders: the dock binds a new loader function on every
  // render and the switches poll re-renders this tool every 20 seconds, so the
  // loader is read through a ref and only the target changes its identity. A
  // new identity would re-read the labels and review threads from GitHub.
  const loadActionContextRef = useRef(props.loadActionContext);
  useEffect(() => {
    loadActionContextRef.current = props.loadActionContext;
  });
  const { projectId, repositoryOwner, repositoryName, number } = props.query;
  // A GitLab merge request is read on GitLab: the detail query names its forge.
  const forgeField = forge === undefined ? {} : { forge };
  const readActionContext = useCallback(() => {
    const load = loadActionContextRef.current;
    return load === undefined
      ? Promise.resolve({ status: "unavailable", reason: "unavailable" } as const)
      : load({
          projectId,
          ...(forge === undefined ? {} : { forge }),
          repositoryOwner,
          repositoryName,
          number,
        });
  }, [forge, projectId, repositoryOwner, repositoryName, number]);

  useEffect(() => {
    const load = loadSwitchesRef.current;
    if (load === undefined || gitlab) return;
    let active = true;
    const read = () => {
      load({
        projectId: props.query.projectId,
        repositoryOwner: props.query.repositoryOwner,
        repositoryName: props.query.repositoryName,
        number: props.query.number,
      }).then(
        (view) => {
          if (active) setSwitches(view);
        },
        () => undefined,
      );
    };
    read();
    const stopRefresh = scheduleVisibleInterval(read, SWITCHES_REFRESH_MS);
    return () => {
      active = false;
      stopRefresh();
    };
  }, [
    gitlab,
    props.query.number,
    props.query.projectId,
    props.query.repositoryName,
    props.query.repositoryOwner,
  ]);

  // Reading switches may ask GitLab. Follow detail reads even when merge options
  // are unavailable, since a linked thread can still use Auto-fix.
  const gitlabDetail =
    gitlab &&
    workspace.status === "ready" &&
    workspace.view.detail.state === "observed" &&
    (workspace.view.detail.mergeOptions !== undefined || props.setAutoFix !== undefined)
      ? workspace.view.detail
      : undefined;
  useEffect(() => {
    const load = loadSwitchesRef.current;
    if (load === undefined || forge === undefined || gitlabDetail === undefined) return;
    let active = true;
    load({ projectId, forge, repositoryOwner, repositoryName, number }).then(
      (view) => {
        if (active) setSwitches(view);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [forge, gitlabDetail, number, projectId, repositoryName, repositoryOwner]);

  // Start reading the cached pull-request list in parallel with detail (never
  // waiting on GitHub detail to finish) so stacks and list metadata land fast.
  const loadPullRequestsRef = useRef(props.loadPullRequests);
  useEffect(() => {
    loadPullRequestsRef.current = props.loadPullRequests;
  });
  const detailView = workspace.status === "ready" ? workspace.view : undefined;
  useEffect(() => {
    const load = loadPullRequestsRef.current;
    if (load === undefined) return;
    let active = true;
    load(forge === undefined ? { version: 1 } : { version: 1, forges: [forge] }).then(
      (view) => {
        if (!active) return;
        setSnapshot(view);
        // Only GitHub has enough information here to build a provisional link.
        if (forge !== undefined) return;
        const row = matchingSnapshotRow(view.rows, {
          projectId,
          repositoryOwner,
          repositoryName,
          number,
        });
        if (row === undefined) return;
        setWorkspace((previous) => {
          // Only seed or enrich while we do not yet hold real server detail.
          if (previous.status === "loading" || detailStateProvisional(previous)) {
            const provisional = provisionalViewFromRow(
              { projectId, repositoryOwner, repositoryName, number },
              row,
              repositoryHost,
            );
            if (provisional === undefined) return previous;
            return {
              status: "refreshing",
              view: provisional,
              provisional: true,
            };
          }
          return previous;
        });
      },
      // Without the snapshot the pull request reads alone, as it did.
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [detailView, forge, number, projectId, repositoryName, repositoryOwner]);

  async function applySwitch(
    run: () => Promise<CodeProjectPullRequestSwitchOutcome>,
  ): Promise<CodeProjectPullRequestSwitchOutcome> {
    try {
      const outcome = await run();
      if (outcome.status === "applied") setSwitches(outcome.view);
      return outcome;
    } catch (error) {
      // A paired device is refused before the host reads the command.
      if (
        typeof error === "object" &&
        error !== null &&
        "category" in error &&
        error.category === "unauthorized"
      ) {
        return { status: "refused", reason: "not-authorized" };
      }
      return { status: "unavailable", reason: "unavailable" };
    }
  }

  useEffect(() => {
    let active = true;
    let refreshSettled = false;
    const targetQuery: CodeProjectPullRequestDetailQuery = {
      projectId,
      repositoryOwner,
      repositoryName,
      number,
      ...(forge === undefined ? {} : { forge }),
    };
    const initialFact = heldFactRef.current;
    setWorkspace(
      provisionalState(
        initialFact === undefined
          ? undefined
          : provisionalViewFromFact(targetQuery, initialFact, repositoryHost),
      ),
    );
    // Ask the host's local detail cache immediately so a previously read pull
    // request appears without waiting on GitHub.
    loadRef.current(targetQuery).then(
      (cachedView) => {
        if (!active || refreshSettled) return;
        if (cachedView.detail.state === "observed") {
          setWorkspace({ status: "refreshing", view: cachedView, provisional: false });
        }
      },
      () => undefined,
    );
    // Refresh from GitHub in the background without blanking held content.
    refreshRef.current(targetQuery).then(
      (view) => {
        refreshSettled = true;
        if (!active) return;
        setWorkspace((previous) => {
          if (view.detail.state === "observed") {
            return { status: "ready", view, provisional: false };
          }
          // Only retain already-observed server detail on a failed background
          // refresh. A provisional view carries synthetic empty description and
          // changes, so surfacing the server's unavailable/empty result avoids
          // showing unobserved fields as empty.
          const kept = detailStateProvisional(previous) ? undefined : detailStateView(previous);
          if (kept !== undefined && kept.detail.state === "observed") {
            return {
              status: "ready",
              view: { ...kept, freshness: view.freshness },
              provisional: false,
            };
          }
          return { status: "ready", view, provisional: false };
        });
      },
      () => {
        refreshSettled = true;
        if (!active) return;
        setWorkspace((previous) => {
          const kept = detailStateProvisional(previous) ? undefined : detailStateView(previous);
          return {
            status: "error",
            message: refreshFailure,
            ...(kept === undefined ? {} : { view: kept }),
          };
        });
      },
    );
    return () => {
      active = false;
    };
  }, [forge, number, projectId, refreshFailure, repositoryName, repositoryOwner]);

  async function runRefresh(): Promise<void> {
    setWorkspace((previous) => {
      const view =
        previous.status === "ready" || previous.status === "refreshing"
          ? previous.view
          : previous.status === "error"
            ? previous.view
            : undefined;
      return view === undefined ? { status: "loading" } : { status: "refreshing", view };
    });
    try {
      const view = await props.refresh({
        projectId: props.query.projectId,
        repositoryOwner: props.query.repositoryOwner,
        repositoryName: props.query.repositoryName,
        number: props.query.number,
        ...forgeField,
      });
      setWorkspace({ status: "ready", view });
    } catch {
      setWorkspace((previous) => ({
        status: "error",
        message: refreshFailure,
        ...(previous.status === "ready" || previous.status === "refreshing"
          ? { view: previous.view }
          : previous.status === "error" && previous.view !== undefined
            ? { view: previous.view }
            : {}),
      }));
    }
  }

  const unlisted = props.unlisted === true;
  useEffect(() => {
    // A read already under way answers for the list too.
    if (unlisted && (workspace.status === "ready" || workspace.status === "error")) {
      void runRefresh();
    }
  }, [unlisted]);

  // The page says each of these as one quiet line; the dock keeps its state card.
  const quiet = (text: string) => (
    <p className="pr-detail__quiet pr-detail__empty" role="status">
      {text}
    </p>
  );
  const page = props.layout === "page" || props.layout === "side-panel";

  if (workspace.status === "loading") {
    return page ? (
      quiet(gitlab ? "Loading merge request" : "Loading pull request")
    ) : (
      <OctantEmpty state="loading" title="Loading review" />
    );
  }

  const view =
    workspace.status === "ready" || workspace.status === "refreshing"
      ? workspace.view
      : workspace.status === "error"
        ? workspace.view
        : undefined;

  if (view === undefined) {
    if (page) {
      return quiet(workspace.status === "error" ? workspace.message : "Detail is unavailable.");
    }
    return (
      <ToolUnavailable
        reason={workspace.status === "error" ? workspace.message : "Its detail could not be read."}
        title={toolCannotOpen("review")}
      />
    );
  }

  if (view.detail.state === "empty") {
    const empty = {
      title: gitlab
        ? "Nothing read yet for this merge request"
        : "Nothing read yet for this pull request",
      detail: gitlab
        ? "Its description, changes and checks show here once GitLab has sent them."
        : "Its description, changes and checks show here once GitHub has sent them.",
    };
    // On the page the reading pane has nothing else in it, so this is the
    // pane's one empty state, centred, in words a person reads: a bare
    // sentence at its top left read as a fault.
    if (page) {
      return <OctantEmpty {...empty} layout="line" />;
    }
    return <OctantEmpty message={empty.detail} state="neutral" title={empty.title} />;
  }

  if (view.detail.state === "unavailable") {
    const unavailable = gitlab
      ? "GitLab could not return detail for this merge request."
      : "GitHub could not return detail for this pull request.";
    if (page) return quiet(unavailable);
    return <ToolUnavailable reason={unavailable} title={toolCannotOpen("review")} />;
  }

  // A snapshot that includes GitLab also carries GitHub rows.
  const rows = snapshot?.rows.filter((row) => row.forge === forge) ?? [];
  const layers = stackOf(rows, props.query, view.detail);
  const mergeStack = props.mergeStack;
  const rebaseStack = props.rebaseStack;
  const matchedRow = matchingSnapshotRow(rows, props.query);
  const updatedAt = props.updatedAt ?? matchedRow?.updatedAt ?? heldFact?.updatedAt;
  const loadingDetails = workspace.status === "refreshing" && detailStateProvisional(workspace);

  return (
    <>
      {workspace.status === "error" ? (
        <OctantAlert className="code-project-pull-requests__status" tone="warning">
          {workspace.message}
        </OctantAlert>
      ) : null}
      <ProjectPullRequestReviewPane
        detail={view.detail}
        loadingDetails={loadingDetails}
        {...(forge === undefined
          ? {
              // The Guide, Viewed files and the reviewer name a GitHub pull request.
              pullRequestTarget: {
                projectId: props.query.projectId,
                repositoryOwner: props.query.repositoryOwner,
                repositoryName: props.query.repositoryName,
                number: props.query.number,
              },
            }
          : { forge })}
        {...(props.pullRequestReviewClient === undefined
          ? {}
          : { pullRequestReviewClient: props.pullRequestReviewClient })}
        {...(props.layout === undefined ? {} : { layout: props.layout })}
        mergeInProgress={matchedRow?.merging !== undefined}
        {...(updatedAt === undefined ? {} : { updatedAt })}
        {...(layers === undefined
          ? {}
          : {
              stack: {
                layers,
                outsideChildren: outsideChildrenOf(rows, layers),
                partial: snapshot?.pullRequestsTruncated === true,
                readLayer: (layer: CodeProjectPullRequestRow) =>
                  props.refresh({
                    projectId,
                    repositoryOwner: layer.repositoryOwner,
                    repositoryName: layer.repositoryName,
                    number: layer.number,
                    ...forgeField,
                  }),
                ...(mergeStack === undefined
                  ? {}
                  : {
                      // The Confirm stack merge click is the person's
                      // confirmation of these heads and the branch they land
                      // on; the host checks both.
                      onMergeStack: (
                        method: CodeProjectPullRequestMergeMethod,
                        reviewed: {
                          readonly layers: ReadonlyArray<{
                            readonly number: number;
                            readonly headSha: string;
                          }>;
                          readonly destination: string;
                        },
                      ) =>
                        mergeStack({
                          projectId,
                          ...forgeField,
                          repositoryOwner,
                          repositoryName,
                          method,
                          confirmed: true,
                          baseBranch: reviewed.destination,
                          items: reviewed.layers.map(({ number: layer, headSha }) => ({
                            number: layer,
                            headSha,
                          })),
                        }),
                    }),
                ...(rebaseStack === undefined
                  ? {}
                  : {
                      // The Confirm stack rebase click is the person's
                      // confirmation of these heads and the branch the bottom
                      // is rebased onto; the host checks both before any push.
                      onRebaseStack: (reviewed: {
                        readonly layers: ReadonlyArray<{
                          readonly number: number;
                          readonly headSha: string;
                        }>;
                        readonly destination: string;
                      }) =>
                        rebaseStack({
                          projectId,
                          repositoryOwner,
                          repositoryName,
                          confirmed: true,
                          baseBranch: reviewed.destination,
                          items: reviewed.layers.map(({ number: layer, headSha }) => ({
                            number: layer,
                            headSha,
                          })),
                        }),
                    }),
              },
            })}
        {...(props.onUnlinkFromThread === undefined
          ? {}
          : { onUnlinkFromThread: props.onUnlinkFromThread })}
        freshness={view.freshness}
        linkedThreads={view.linkedThreads}
        {...(props.onOpenLinkedThread === undefined
          ? {}
          : { onOpenLinkedThread: props.onOpenLinkedThread })}
        {...(props.onOpenReviewThread === undefined
          ? {}
          : { onOpenReviewThread: props.onOpenReviewThread })}
        {...(props.onMerge === undefined ? {} : { onMerge: props.onMerge })}
        {...(switches === undefined ? {} : { switches })}
        {...(props.setMergeWhenReady === undefined
          ? {}
          : {
              onMergeWhenReady: (
                enabled: boolean,
                method: CodeProjectPullRequestMergeMethod,
                headSha: string,
              ) => {
                const set = props.setMergeWhenReady;
                if (set === undefined) {
                  return Promise.resolve({ status: "unavailable", reason: "unavailable" } as const);
                }
                return applySwitch(() =>
                  set(
                    enabled
                      ? { kind: "enable", target, headSha, method, confirmed: true }
                      : { kind: "disable", target },
                  ),
                );
              },
            })}
        {...(props.draftDescription === undefined
          ? {}
          : { onRedraftDescription: props.draftDescription })}
        {...(props.act === undefined
          ? {}
          : {
              ...(props.loadActionContext === undefined
                ? {}
                : { onLoadActionContext: readActionContext }),
              onAct: (action: ProjectPullRequestPersonAction) => {
                const act = props.act;
                return act === undefined
                  ? Promise.resolve({ status: "unavailable", reason: "unavailable" } as const)
                  : act({ ...action, ...target });
              },
            })}
        {...(props.setAutoFix === undefined
          ? {}
          : {
              onAutoFix: (
                enabled: boolean,
                threadId: CheckoutProjectPullRequestLinkedThread["threadId"],
              ) => {
                const set = props.setAutoFix;
                if (set === undefined) {
                  return Promise.resolve({ status: "unavailable", reason: "unavailable" } as const);
                }
                return applySwitch(() =>
                  set(
                    enabled
                      ? { kind: "enable", target, threadId }
                      : { kind: "disable", target, ...(gitlab ? { threadId } : {}) },
                  ),
                );
              },
            })}
        {...(props.onSendLineNotes === undefined
          ? {}
          : {
              onSendLineNotes: (threadId: ThreadId, message: string) => {
                const send = props.onSendLineNotes;
                if (send === undefined) {
                  return Promise.resolve({
                    status: "refused",
                    message: "Line notes cannot be sent from this view.",
                  } as const);
                }
                return send(threadId, message, {
                  repositoryOwner,
                  repositoryName,
                  number,
                });
              },
            })}
        onRefresh={() => void runRefresh()}
      />
    </>
  );
}
