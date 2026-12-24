import { ThreadActivityEnvironment } from "../threadActivity/ThreadActivityEnvironment";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type {
  AutomationClient,
  LocalServerClient,
  UsageDashboardClient,
  UsageQueryFilter,
} from "@octant/client-runtime";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { GoalClient } from "@octant/client-runtime/goal-client";
import type { ShipClient } from "@octant/client-runtime/ship-client";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type {
  CodeCheckoutIdentity,
  CodeCommand,
  CodeCommandResult,
  CodeDeliveryOutcomeKind,
  CodeEnvironmentObservation,
  CodeOperationId,
  CodeProjectPullRequestRow,
  CodeThreadId,
  CodeWorktreeRef,
  LocalServerOpenTarget,
  ProjectSummary,
  ThreadBoardPullRequestIdentity,
  ThreadBoardPullRequestSummaries,
  ThreadTouchedIssues,
  LinkedIssueRef,
  ThreadLinkedIssue,
  WorkspaceTab,
} from "@octant/contracts";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { deriveCodeEnvironmentProjection } from "@octant/domain/shell-policy";
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  CloudOff,
  Copy,
  Eye,
  FolderOpen,
  GitBranch,
  GitPullRequest,
  Link,
  Download,
  Ellipsis,
  FolderInput,
  Paperclip,
  Plus,
  RefreshCw,
  Target,
  Truck,
  Upload,
  Worktree,
} from "../ui/icons";
import { CodeAttachmentGallery, type CodeAttachmentReader } from "../code/CodeAttachmentGallery";
import type { CodeAttachmentReference, CodeProjectPullRequestView } from "@octant/contracts";
import { projectFreshnessFor } from "../code/CodeProjectPullRequests";
import { CodeCheckoutProvider, type CodeCheckoutFacts } from "./CodeCheckoutContext";
import { EnvironmentGitGroup } from "./EnvironmentGitGroup";
import {
  EnvironmentGroup,
  EnvironmentItem,
  EnvironmentMenuMark,
  EnvironmentRow,
  EnvironmentTile,
} from "./EnvironmentGroup";
import type { EnvironmentAddItem } from "./EnvironmentAddMenu";
import { EnvironmentPathButton } from "./EnvironmentPathButton";
import { useProjectDeveloperControls } from "../projects/projectDeveloperControls";
import { EnvironmentExtraFolders } from "./EnvironmentExtraFolders";
import { EnvironmentThreadPullRequests } from "./EnvironmentThreadPullRequests";
import { projectRepositoryHost } from "../threadBoard/githubPullRequestUrl";
import { EnvironmentThreadIssues } from "./EnvironmentThreadIssues";
import { countGroupedLocalServerListenersByScope } from "./localServerGroups";
import { LocalServersGroup } from "./LocalServersGroup";
import { ThreadEnvironmentPanel } from "./ThreadEnvironmentPanel";
import type { ThreadMoveEnvironment } from "./threadMove/ThreadMoveControls";
import { useRoutineAdds } from "./useRoutineAdds";
import { useCodeEnvironmentController } from "./useCodeEnvironmentController";
import { useLocalServersController } from "./useLocalServersController";
import { ChangeWorkingFolder, workingFolderLabel } from "./WorkingDirectoryControl";
import { useOpenIn } from "./OpenInMenu";
import type { OctantHostBridge } from "../shell/hostBridge";
import { EnvironmentGoal } from "./EnvironmentGoal";
import { EnvironmentSubagents } from "./EnvironmentSubagents";
import { EnvironmentRoutines } from "./EnvironmentRoutines";
import { ThreadPullRequestReviewerSection } from "../code/PullRequestReviewerSettings";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { SwitchBranchDialog } from "./SwitchBranchDialog";
import type { MoveToWorktreeAnswer } from "./MoveToWorktreeDialog";
import type { RepositoryControls } from "./ThreadRepositoriesDialog";

const ThreadRepositoriesDialog = lazy(() => import("./ThreadRepositoriesDialog"));

// Moving is rare, so its dialog loads only when the person opens it.
const MoveToWorktreeDialog = lazy(() =>
  import("./MoveToWorktreeDialog").then((module) => ({ default: module.MoveToWorktreeDialog })),
);
// So is linking an issue by hand; the row is all the first frame carries.
const LinkedIssuesDialog = lazy(() =>
  import("./LinkedIssuesDialog").then((module) => ({ default: module.LinkedIssuesDialog })),
);
// Configuring user-owned delivery destinations loads only when opened.
const ShipPanel = lazy(() =>
  import("../ship/ShipPanel").then((module) => ({ default: module.ShipPanel })),
);
import type { PullCodeBranchOutcome } from "../code/pullCodeBranch";
import type { CodeBranchPreviewOutcome, SwitchCodeBranchOutcome } from "../code/switchCodeBranch";
import { CODE_DELIVERY_OUTCOME_OPTIONS } from "../code/composer/CodeDeliveryOutcomeSelector";

type CodeThreadWorkspaceTab = Extract<WorkspaceTab, { readonly mode: "code" }> & {
  readonly threadId: CodeThreadId;
};

export interface CodeThreadEnvironmentProps {
  /** Where the thread runs and how it moves to another computer; absent, no computer row. */
  readonly threadMove?: ThreadMoveEnvironment;
  readonly tab: CodeThreadWorkspaceTab;
  readonly active?: boolean;
  /** Defers filesystem and Git observation until the primary transcript is ready. */
  readonly observe?: boolean;
  /**
   * Whether the host has reconnected this thread's checkout. The host starts
   * every checkout Waiting after a launch and refuses to observe one until it
   * is back, so a read sent earlier fails and is never repeated.
   */
  readonly checkoutAvailability?: CodeCheckoutIdentity["availability"] | undefined;
  /**
   * The checkout's recorded kind. A remote root or a plain folder has no local
   * branch to move HEAD to, so Switch branch stays off the row's menu; absent,
   * the host is still the one that would refuse.
   */
  readonly checkoutKind?: CodeCheckoutIdentity["kind"] | undefined;
  readonly repositoryControls?: RepositoryControls;
  readonly project?: ProjectSummary | undefined;
  /**
   * Every Project the window knows, for the Project row's move affordance:
   * the row opens the shared Move dialog only while another same-folder Code
   * Project could take this thread.
   */
  readonly projects?: ReadonlyArray<ProjectSummary> | undefined;
  readonly projectClient?: ProjectClient | undefined;
  /**
   * The thread's most recent turn to have settled. The checkout is read again
   * each time this changes, so what the header and the bar under the composer
   * report includes that turn's edits.
   */
  readonly latestSettledTurn?: CodeOperationId | undefined;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** True while this thread coordinates, which is when an automation may start a playbook. */
  readonly coordinator?: boolean;
  readonly children: ReactNode;
  /** Opens Review beside this thread. Absent hides the control. */
  readonly onOpenChanges?: () => void;
  /**
   * Starts a fresh thread in this Project. Offered only when the checkout is
   * unusable: a thread created against an older binding revision can never
   * observe its own checkout again, so a new thread is the way forward.
   */
  readonly onNewThreadInProject?: (projectId: ProjectSummary["id"]) => void;
  /**
   * Opens a fresh task draft in this Project with its branch choice shown —
   * the normal "Where > Start from" flow, not worktree setup. Absent hides
   * the menu entry.
   */
  readonly onNewTaskOnBranch?: () => void;
  /**
   * The working-tree reading the switch dialog shows before a stash consent:
   * its state token is the one the switch sends, so consent is always to what
   * was last observed. Absent hides "Switch branch…".
   */
  readonly onObserveBranchState?: () => Promise<CodeBranchPreviewOutcome>;
  /**
   * Sends the person's approved branch switch for this thread's checkout
   * against the preview's own state token. Absent hides "Switch branch…".
   */
  readonly onSwitchBranch?: (request: {
    readonly branch: string;
    readonly dirty: "refuse" | "stash";
    readonly expectedStateToken: string;
  }) => Promise<SwitchCodeBranchOutcome>;
  /**
   * Fast-forwards this thread's branch to its remote. Absent hides Pull on
   * the commits-behind row; the host refuses a branch that diverged.
   */
  readonly onPull?: () => Promise<PullCodeBranchOutcome>;
  /** Opens the existing Move to Project dialog for this thread. */
  readonly onMoveToProject?: () => void;
  /**
   * Moves this thread off the checkout it shares onto a worktree of its own.
   * Offered only for a thread on the Project's own checkout; absent hides it.
   */
  readonly onMoveToWorktree?: (branchName: string | undefined) => Promise<MoveToWorktreeAnswer>;
  /**
   * True while a turn occupies the thread: branch switching waits for idle
   * (the host also refuses mid-turn) and the busy move choice is offered.
   */
  readonly threadBusy?: boolean;
  /**
   * The posture the thread runs at. Plan is read-only, so Switch branch stays
   * greyed rather than asking for a mutation the host would refuse.
   */
  readonly threadPolicy?: ProviderExecutionPolicy;
  readonly onExecute?: (
    command: CodeCommand,
    signal?: AbortSignal,
  ) => Promise<CodeCommandResult | undefined>;
  /**
   * Creates a new host-owned Browser tab for exactly one local origin.
   * Absent means the shell has nowhere to put the tab, so the Open control is
   * hidden entirely rather than rendered dead.
   */
  readonly onOpenLocalServer?: (target: LocalServerOpenTarget) => void | Promise<void>;
  /** Writes a local URL to the host clipboard. Absent hides the Copy control. */
  readonly onCopyLocalServerUrl?: (url: string) => void | Promise<void>;
  /** Injected in tests; otherwise built from the server URL and capability. */
  readonly localServerClient?: LocalServerClient;
  /**
   * The journaled pull-request inventory: one manually refreshed snapshot per
   * Project, so the Environment group never sends a GitHub read of its own.
   */
  readonly pullRequestClient?: Pick<
    CodeClient,
    "queryProjectPullRequests" | "refreshProjectPullRequests"
  >;
  /** Routes to the complete Pull requests overview across Projects. */
  readonly onOpenPullRequests?: () => void;
  /** Opens a pull request's Review surface; absent leaves rows inert. */
  readonly onSelectPullRequest?: (row: CodeProjectPullRequestRow) => void;
  /**
   * This thread's own pull requests, from the host's cached snapshot. Absent
   * when it has none; the renderer never reads GitHub to fill it.
   */
  readonly threadPullRequests?: ThreadBoardPullRequestSummaries;
  /** The issues the thread's tool calls wrote to, listed under its pull requests. */
  readonly threadIssues?: ThreadTouchedIssues;
  /** The issues this thread works on; with the two callbacks, the person links and unlinks them. */
  readonly linkedIssues?: ReadonlyArray<ThreadLinkedIssue>;
  readonly onLinkIssue?: (reference: string) => Promise<string | undefined>;
  readonly onUnlinkIssue?: (issue: LinkedIssueRef) => Promise<string | undefined>;
  /** Opens a page outside Octant: a touched issue, or a pull request's checks or conflicts. */
  readonly onOpenThreadPage?: (url: string) => void;
  /** Opens one of this thread's pull requests in the app. Absent leaves its rows inert. */
  readonly onOpenThreadPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  /** Opens one of this thread's pull requests on GitHub. Absent hides that menu entry. */
  readonly onOpenThreadPullRequestOnGithub?: (identity: ThreadBoardPullRequestIdentity) => void;
  readonly hostBridge?: OctantHostBridge;
  readonly openInApplications?: ReadonlyArray<OpenInApplicationId>;
  readonly agentRunClient?: AgentRunClient;
  /** Reads the thread's goal; absent leaves the Goal row out. */
  readonly goalClient?: GoalClient;
  /** Configures and runs delivery to a user-owned Git branch destination. */
  readonly shipClient?: ShipClient;
  /**
   * What this thread has to produce before it may be called Done. Absent when
   * the caller has no thread record to read it from.
   */
  readonly deliveryOutcome?: CodeDeliveryOutcomeKind;
  /** Opens the Agents tool; with a run id, on that subagent. */
  readonly onOpenAgents?: (runId?: string) => void;
  readonly automationClient?: AutomationClient;
  /** Opens the Automation Center on this routine. */
  readonly onOpenRoutine?: (automationId: string) => void;
  readonly environmentOpen?: boolean;
  readonly onOpenGit?: () => void;
  /** Opens worktree setup for this thread's checkout. */
  readonly onOpenWorktrees?: () => void;
  readonly onCreatePullRequest?: () => void;
  readonly sources?: ReadonlyArray<CodeAttachmentReference>;
  readonly sourceClient?: CodeAttachmentReader;
  readonly usageDashboardClient?: UsageDashboardClient;
  readonly spendCeilingClient?: import("@octant/client-runtime").SpendCeilingClient;
  /** Whether the Usage group shows its spend ceiling row when no ceiling is set. */
  readonly spendCeilingShown?: boolean;
  readonly pullRequestReviewClient?: import("@octant/client-runtime").PullRequestReviewClient;
  readonly providerSnapshot?: import("@octant/contracts").ProviderRegistrySnapshot;
  /** The account the thread runs on: whose plan Usage shows, and who the reviewer differs from. */
  readonly workerProviderInstanceId?: import("@octant/contracts").ProviderInstanceId;
  readonly onOpenUsageDashboard?: (filter: UsageQueryFilter) => void;
}

const NO_OPEN_IN_APPLICATIONS: ReadonlyArray<OpenInApplicationId> = [];

/**
 * A Code thread's Environment: the computer, the checkout with its branch and
 * changes, what runs, and usage. Every fact is the host's own reading.
 */
export function CodeThreadEnvironment(props: CodeThreadEnvironmentProps) {
  const environmentOpen = props.environmentOpen === true;
  const controller = useCodeEnvironmentController({
    ...(props.projectClient === undefined ? {} : { client: props.projectClient }),
    enabled:
      props.project !== undefined &&
      props.observe !== false &&
      props.checkoutAvailability !== "waiting",
    project: props.project,
    threadId: props.tab.threadId,
    latestSettledTurn: props.latestSettledTurn,
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const projectName = props.project?.name ?? "Code";
  const developerControls = useProjectDeveloperControls(props.project?.id);
  const observed = controller.observation;
  const readyObservation = observed?.status === "ready" ? observed : undefined;
  const projection = deriveCodeEnvironmentProjection({
    observation: observed,
    projectName,
    controllerStatus: controller.status,
  });
  const plainFolder = props.checkoutKind === "plain-folder" || projection.verifiedPlainFolder;
  const showGit = developerControls && !plainFolder;
  // With no recorded kind, wait for a Git reading before requesting pull requests.
  const showPullRequests =
    showGit && (props.checkoutKind !== undefined || readyObservation !== undefined);
  const pullRequestClient = showPullRequests ? props.pullRequestClient : undefined;
  const localServersSection = projection.sections.find((section) => section.id === "local-servers");
  const project = props.project;
  const onNewThreadInProject = props.onNewThreadInProject;
  const checkoutUnusable =
    controller.status === "error" ||
    (observed?.status === "unavailable" && !projection.verifiedPlainFolder) ||
    observed?.status === "failed";
  const freshThreadAction =
    !checkoutUnusable || project === undefined || onNewThreadInProject === undefined
      ? undefined
      : { label: "New thread in this Project", onClick: () => onNewThreadInProject(project.id) };
  // The section holds the working tree's state and the branch, not how far the
  // branch is ahead of its remote or whether a pull request exists, so it
  // cannot rule out a push on a named branch. It hides the rows only where
  // they could do nothing: an unreadable checkout (the status row says why)
  // and a detached HEAD with a clean tree.
  const offersCommitOrPush =
    props.onOpenGit !== undefined &&
    readyObservation !== undefined &&
    (readyObservation.changes === "dirty" || readyObservation.branch.kind === "named");
  const commitsAhead =
    readyObservation?.commitsAhead !== undefined && readyObservation.commitsAhead > 0
      ? readyObservation.commitsAhead
      : undefined;
  // Counted against the remote-tracking branch the host's background fetch
  // keeps current; nothing is fetched to draw it.
  const commitsBehind =
    readyObservation?.commitsBehind !== undefined && readyObservation.commitsBehind > 0
      ? readyObservation.commitsBehind
      : undefined;
  const backgroundFetchStopped = readyObservation?.backgroundFetchStopped;
  const [pulling, setPulling] = useState(false);
  const [pullMessage, setPullMessage] = useState<string | undefined>(undefined);
  const onPull = props.onPull;
  const pull = useCallback(async () => {
    if (onPull === undefined) return;
    setPulling(true);
    setPullMessage(undefined);
    try {
      const outcome = await onPull();
      if (outcome.status === "refused") setPullMessage(outcome.message);
      void controller.refresh();
    } catch {
      // The pull is loaded on first use; a failed load sent nothing.
      setPullMessage("Pull could not load. Check the connection and try again.");
    } finally {
      setPulling(false);
    }
  }, [onPull, controller]);
  const [prReviewSettingsOpen, setPrReviewSettingsOpen] = useState(false);
  const [prSnapshot, setPrSnapshot] = useState<CodeProjectPullRequestView | undefined>(undefined);
  const [prRefreshing, setPrRefreshing] = useState(false);
  const pullRequestClientRef = useRef(pullRequestClient);
  pullRequestClientRef.current = pullRequestClient;
  useEffect(() => {
    if (!environmentOpen || pullRequestClientRef.current === undefined || project === undefined) {
      return;
    }
    let active = true;
    void pullRequestClientRef.current
      .queryProjectPullRequests({ version: 1 })
      .then((view) => {
        if (active) setPrSnapshot(view);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [environmentOpen, project, showPullRequests]);
  // Suppress Create pull request only when the cached Project snapshot shows an
  // open/draft pull request for this checkout's own named branch — never merely
  // because the thread read or reviewed some other branch's pull request.
  const currentBranchName =
    readyObservation?.branch.kind === "named" ? readyObservation.branch.name : undefined;
  const hasOpenBranchPullRequest =
    currentBranchName !== undefined &&
    project !== undefined &&
    (prSnapshot?.rows ?? []).some(
      (row) =>
        String(row.projectId) === String(project.id) &&
        row.state === "open" &&
        row.crossRepository !== true &&
        row.headBranch === currentBranchName,
    );
  const offersPullRequest =
    props.onCreatePullRequest !== undefined &&
    currentBranchName !== undefined &&
    !hasOpenBranchPullRequest;
  const refreshProjectPullRequests = useCallback(async () => {
    if (pullRequestClientRef.current === undefined || project === undefined) return;
    setPrRefreshing(true);
    try {
      const view = await pullRequestClientRef.current.refreshProjectPullRequests({
        kind: "refresh-project",
        projectId: project.id,
      });
      setPrSnapshot(view);
    } catch {
      // Keep the last snapshot when a refresh fails.
    } finally {
      setPrRefreshing(false);
    }
  }, [project]);
  const prConnection =
    project === undefined
      ? undefined
      : prSnapshot?.projects.find((entry) => String(entry.projectId) === String(project.id));
  const projectConnectedToGithub =
    prConnection?.kind === "connected" ||
    (project?.type === "code" && project.connectedRepository !== undefined);
  const prFreshness =
    prSnapshot === undefined || project === undefined
      ? undefined
      : projectFreshnessFor(prSnapshot, project.id);
  const prAge = refreshAge(prFreshness?.lastSuccessfulRefreshAt);
  const [switchBranchOpen, setSwitchBranchOpen] = useState(false);
  // The move held while its dialog is open: a successful move makes the
  // checkout managed, which withdraws `onMoveToWorktree`, and the dialog must
  // stay to show its result until the person closes it.
  const [moveToWorktree, setMoveToWorktree] = useState<
    CodeThreadEnvironmentProps["onMoveToWorktree"] | undefined
  >(undefined);
  // A retry after a refusal must send the thread's current version, which
  // only the latest callback carries; the held one is the fallback once the
  // move itself withdrew it.
  const latestMoveToWorktree = useRef(props.onMoveToWorktree);
  latestMoveToWorktree.current = props.onMoveToWorktree;
  const [linkedIssuesOpen, setLinkedIssuesOpen] = useState(false);
  const [repositoryThread, setRepositoryThread] = useState<CodeThreadId>();
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const onExecute = props.onExecute;
  const fetchLocalRefs = useCallback(async (): Promise<ReadonlyArray<CodeWorktreeRef>> => {
    if (onExecute === undefined || project === undefined) return [];
    const result = await onExecute({ kind: "list-code-worktree-refs", projectId: project.id });
    return result !== undefined && result.kind === "worktree-refs-listed" ? result.refs : [];
  }, [onExecute, project]);
  const onSwitchBranch = props.onSwitchBranch;
  const switchBranchRequest = useCallback(
    async (request: {
      readonly branch: string;
      readonly dirty: "refuse" | "stash";
      readonly expectedStateToken: string;
    }) => {
      if (onSwitchBranch === undefined) {
        return { status: "refused" as const, message: "Branch switching is unavailable." };
      }
      // The switch is loaded on first use; a failed load sent nothing.
      const outcome = await onSwitchBranch(request).catch(() => ({
        status: "refused" as const,
        message: "Branch switching could not load. Check the connection and try again.",
      }));
      // A completed switch moved the head this panel reports; the host already
      // journaled it and this read only follows what was recorded.
      if (outcome.status === "ok") void controller.refresh();
      return outcome;
    },
    [onSwitchBranch, controller],
  );
  const onObserveBranchState = props.onObserveBranchState;
  const fetchBranchPreview = useCallback(async (): Promise<CodeBranchPreviewOutcome> => {
    if (onObserveBranchState === undefined) {
      return { status: "refused", message: "The checkout could not be read." };
    }
    return onObserveBranchState().catch(() => ({
      status: "refused" as const,
      message: "The checkout could not be read.",
    }));
  }, [onObserveBranchState]);
  // Only a local checkout has a HEAD the switch can move: a remote root and a
  // plain folder are reported as themselves, and "New task in this Project" is
  // the way out of a checkout that cannot be read at all.
  const localCheckout = props.checkoutKind !== "remote-root" && !plainFolder;
  const switchBranchOffered =
    project !== undefined &&
    props.onSwitchBranch !== undefined &&
    props.onObserveBranchState !== undefined &&
    readyObservation !== undefined &&
    localCheckout;
  // A switch or a move while a turn runs would move the ground under the
  // provider; the host refuses too, and the greyed row says why. Under Plan the
  // checkout is read-only, so both stay off.
  const checkoutHeld =
    props.threadPolicy === "plan"
      ? { disabled: true, description: "Plan mode is read-only." }
      : props.threadBusy === true
        ? { disabled: true, description: "Available when the current turn finishes." }
        : {};
  const showsProjectPullRequests = projectConnectedToGithub && pullRequestClient !== undefined;
  // Everything Git that a person does now and then, behind one menu at the end
  // of the branch's row: what moves this checkout's work, what starts work
  // beside it, and the Project's pull requests.
  const gitMenu: ReadonlyArray<GitMenuItem> = grouped([
    [
      ...(switchBranchOffered
        ? [
            {
              value: "switch-branch",
              label: "Switch branch…",
              icon: <GitBranch aria-hidden="true" size={16} />,
              ...checkoutHeld,
              run: () => setSwitchBranchOpen(true),
            },
          ]
        : []),
      // Only a thread on the checkout it shares with the Project can move out;
      // one that owns a worktree already has one, and the host refuses the rest.
      ...(props.onMoveToWorktree === undefined ||
      props.checkoutKind !== "existing-worktree" ||
      checkoutUnusable
        ? []
        : [
            {
              value: "move-to-worktree",
              label: "Move to a new worktree…",
              icon: <Worktree aria-hidden="true" size={16} />,
              ...checkoutHeld,
              run: () => setMoveToWorktree(() => props.onMoveToWorktree),
            },
          ]),
      ...(project === undefined || props.onNewTaskOnBranch === undefined || checkoutUnusable
        ? []
        : [
            {
              value: "new-task-branch",
              label: "New thread on another branch…",
              icon: <Plus aria-hidden="true" size={16} />,
              run: props.onNewTaskOnBranch,
            },
          ]),
      ...(props.onOpenWorktrees === undefined || !localCheckout
        ? []
        : [
            {
              value: "worktrees",
              label: "Worktrees",
              icon: <Worktree aria-hidden="true" size={16} />,
              run: props.onOpenWorktrees,
            },
          ]),
    ],
    [
      ...(props.shipClient === undefined || !localCheckout || readyObservation === undefined
        ? []
        : [
            {
              value: "delivery-destinations",
              label: "Delivery destinations…",
              icon: <Truck aria-hidden="true" size={16} />,
              run: () => setDeliveryOpen(true),
            },
          ]),
      ...(project === undefined || onNewThreadInProject === undefined || checkoutUnusable
        ? []
        : [
            {
              value: "new-task",
              label: "New thread in this Project",
              icon: <Plus aria-hidden="true" size={16} />,
              run: () => onNewThreadInProject(project.id),
            },
          ]),
    ],
    !showPullRequests
      ? []
      : [
          ...(showsProjectPullRequests
            ? [
                {
                  value: "refresh-prs",
                  label: "Refresh pull requests",
                  icon: <RefreshCw aria-hidden="true" size={16} />,
                  ...(prRefreshing
                    ? { disabled: true, description: "Refreshing…" }
                    : prAge === undefined
                      ? {}
                      : { description: prAge }),
                  run: () => void refreshProjectPullRequests(),
                },
              ]
            : []),
          ...(props.onOpenPullRequests === undefined || !projectConnectedToGithub
            ? []
            : [
                {
                  value: "all-prs",
                  label: "All pull requests in this Project",
                  icon: <GitPullRequest aria-hidden="true" size={16} />,
                  run: props.onOpenPullRequests,
                },
              ]),
          ...(props.pullRequestReviewClient === undefined
            ? []
            : [
                {
                  value: "review-settings",
                  label: "Pull request review settings",
                  icon: <Eye aria-hidden="true" size={16} />,
                  run: () => setPrReviewSettingsOpen(true),
                },
              ]),
        ],
  ]);
  // The folder's row opens to the move whenever another active Code Project
  // exists: the shared dialog shows the destinations it would refuse greyed
  // with their reason, so the person can always read why; a row that hid the
  // dialog would hide the reasons too.
  const moveToProjectAvailable =
    project !== undefined &&
    props.onMoveToProject !== undefined &&
    (props.projects ?? []).some(
      (candidate) =>
        candidate.type === "code" &&
        candidate.lifecycle === "active" &&
        String(candidate.id) !== String(project.id),
    );
  const localServersAvailable = localServersSection?.available === true;
  const localServers = useLocalServersController({
    enabled: localServersAvailable,
    poll: localServersAvailable && environmentOpen,
    ...(props.localServerClient === undefined ? {} : { client: props.localServerClient }),
    threadId: props.tab.threadId,
    ...(props.project === undefined ? {} : { projectId: props.project.id }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const runningServerCounts =
    localServers.snapshot === undefined
      ? undefined
      : countGroupedLocalServerListenersByScope(localServers.snapshot);
  const workingDirectory = observed?.workingDirectory;
  const gitThreadVersion = plainFolder ? undefined : readyObservation?.threadVersion;
  const folderVersion = projection.verifiedPlainFolder ? observed?.threadVersion : gitThreadVersion;
  const workingFolder = observed?.workingFolder;
  const folderUnavailable = observed?.workingFolderUnavailable === true;
  const sharedFolder = workingFolder?.kind === "extra";
  const checkoutKind =
    readyObservation?.worktreeRoot === readyObservation?.repositoryRoot
      ? "Main checkout"
      : "Worktree";
  const folderSummary = codeWorkingFolderLabel(observed, plainFolder);
  const folderPath =
    readyObservation?.worktreeRoot ??
    (plainFolder && project?.type === "code" ? project.binding.canonicalRoot : undefined);
  const canChangeFolder =
    workingDirectory !== undefined && folderVersion !== undefined && props.onExecute !== undefined;
  // Applying a working folder re-reads the checkout without the old facts, so
  // the field, its group, and the button that held focus are all unmounted
  // before the new reading lands. The Working folder row is what comes back,
  // and takes the keyboard.
  const workingFolderRow = useRef<HTMLButtonElement>(null);
  const returnToWorkingFolder = useRef(false);
  const failure = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!returnToWorkingFolder.current) return;
    if (controller.status === "error") {
      // The re-read failed, so the row never comes back: the failure that
      // replaced it is what the keyboard needs next.
      returnToWorkingFolder.current = false;
      failure.current?.focus();
      return;
    }
    if (workingDirectory === undefined) return;
    returnToWorkingFolder.current = false;
    workingFolderRow.current?.focus();
  }, [controller.status, workingDirectory]);

  // Only a folder on this computer can be opened by this computer's
  // applications: another computer's thread, a browser and a checkout on a
  // server get Copy path, and the applications are not even listed.
  const openIn = useOpenIn({
    active:
      props.active !== false &&
      props.threadMove?.isThisComputer === true &&
      props.checkoutKind !== "remote-root",
    applications: props.openInApplications ?? NO_OPEN_IN_APPLICATIONS,
    ...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge }),
    threadId: String(props.tab.threadId),
  });
  const {
    adds: routineAdds,
    request: routineRequest,
    onRequestTaken,
  } = useRoutineAdds(props.automationClient !== undefined && project !== undefined);
  const add: ReadonlyArray<EnvironmentAddItem> = [
    ...routineAdds,
    ...(props.onLinkIssue === undefined
      ? []
      : [
          {
            value: "link-issue",
            label: "Link an issue…",
            icon: <Link aria-hidden="true" size={16} />,
            run: () => setLinkedIssuesOpen(true),
          },
        ]),
  ];

  const gitMenuButton =
    gitMenu.length === 0 ? null : (
      // Opens beside the row, level with it: under the row it covered the
      // changes and pull requests that a switch or a move changes.
      <OctantMenu
        align="start"
        side="left"
        items={gitMenu}
        onValueChange={(value) => gitMenu.find((entry) => entry.value === value)?.run()}
        selectionMode="action"
        trigger={<Ellipsis aria-hidden="true" size={16} />}
        triggerClassName="environment-menu-trigger"
        triggerLabel="More Git actions"
        triggerTooltip="More Git actions"
        value=""
      />
    );
  const extraFolders = project?.type === "code" ? project.extraFolders : undefined;
  const folderNote = folderUnavailable ? "Working folder unavailable" : folderSummary;
  const folderRows: ReadonlyArray<ReactNode> = [
    moveToProjectAvailable ? (
      <EnvironmentRow
        icon={FolderInput}
        key="move-to-project"
        label="Move to Project…"
        {...(props.onMoveToProject === undefined ? {} : { onClick: props.onMoveToProject })}
      />
    ) : null,
    folderSummary === undefined ? null : (
      <EnvironmentGroup
        expandable={folderUnavailable || workingFolder !== undefined || canChangeFolder}
        headerRef={workingFolderRow}
        icon={FolderOpen}
        key="working-folder"
        summary={folderSummary}
        title="Working folder"
      >
        {folderUnavailable ? (
          <p>
            The recorded working folder is unavailable. Restore its original binding or start a new
            thread in a current approved folder; output is never redirected.
          </p>
        ) : workingFolder !== undefined ? (
          <p>Fixed for this thread. Start a new thread to change it.</p>
        ) : canChangeFolder ? (
          <ChangeWorkingFolder
            row={workingFolderRow}
            value={workingDirectory}
            onApply={async (nextWorkingDirectory) => {
              const result = await props.onExecute?.({
                kind: "change-code-thread-working-directory",
                threadId: props.tab.threadId,
                expectedVersion: folderVersion,
                workingDirectory: nextWorkingDirectory,
              });
              if (result === undefined || !("kind" in result) || result.kind !== "thread-updated") {
                throw new Error("Code working directory was not updated.");
              }
              returnToWorkingFolder.current = true;
              await controller.refresh();
            }}
          />
        ) : null}
      </EnvironmentGroup>
    ),
    sharedFolder && !folderUnavailable && !plainFolder ? (
      <p className="environment-row__note" key="shared-folder">
        Shared folder outside this thread&apos;s worktree. Git, Review and pull requests use the
        checkout.
      </p>
    ) : null,
    !showGit || readyObservation === undefined ? null : (
      <CheckoutPaths
        key="paths"
        observation={readyObservation}
        projectRoot={project?.type === "code" ? project.binding.canonicalRoot : undefined}
      />
    ),
    (extraFolders?.length ?? 0) === 0 ? null : (
      <EnvironmentExtraFolders folders={extraFolders} key="extra-folders" />
    ),
    props.repositoryControls === undefined || props.repositoryControls.unavailable ? null : (
      <EnvironmentRow
        icon={FolderOpen}
        key="repositories"
        label="Thread folders and repositories"
        onClick={() => setRepositoryThread(props.tab.threadId)}
      />
    ),
    !showGit ||
    props.deliveryOutcome === undefined ||
    gitThreadVersion === undefined ||
    props.onExecute === undefined ? null : (
      <OctantMenu
        items={CODE_DELIVERY_OUTCOME_OPTIONS.map((option) => ({
          value: option.id,
          label: option.label,
          description: option.detail,
          icon: <option.icon aria-hidden="true" size={16} />,
        }))}
        key="delivers"
        onValueChange={(value) => {
          const outcomeKind = CODE_DELIVERY_OUTCOME_OPTIONS.find(
            (option) => option.id === value,
          )?.id;
          if (outcomeKind === undefined) return;
          void props.onExecute?.({
            kind: "confirm-code-delivery-outcome",
            threadId: props.tab.threadId,
            expectedVersion: gitThreadVersion,
            outcomeKind,
          });
        }}
        trigger={
          <>
            <EnvironmentTile icon={Target} />
            <span className="environment-row__title">Delivers</span>
            <span className="environment-row__detail">
              {deliveryOutcomeLabel(props.deliveryOutcome)}
            </span>
            <EnvironmentMenuMark />
          </>
        }
        triggerClassName="environment-row environment-link"
        triggerLabel={`Delivers, ${deliveryOutcomeLabel(props.deliveryOutcome)}`}
        value={props.deliveryOutcome}
      />
    ),
  ].filter((row) => row !== null);
  const linkedIssueCount = props.linkedIssues?.length ?? 0;
  const sourceCount = props.sources?.length ?? 0;

  return (
    <div className="code-thread-environment">
      <ThreadEnvironmentPanel
        {...(props.active === undefined ? {} : { active: props.active })}
        add={add}
        contextSubjectKey={`code-thread:${String(props.tab.threadId)}`}
        {...(folderRows.length === 0 ? {} : { folder: folderRows })}
        git={
          <>
            {!showGit ? null : (
              <>
                {readyObservation === undefined ? null : (
                  <BranchRow
                    branch={readyObservation.branch}
                    commitsAhead={commitsAhead}
                    menu={gitMenuButton}
                    onCommitOrPush={
                      offersCommitOrPush || commitsAhead !== undefined ? props.onOpenGit : undefined
                    }
                  />
                )}
                {commitsBehind !== undefined ? (
                  <EnvironmentItem>
                    <EnvironmentRow
                      icon={Download}
                      label={`${String(commitsBehind)} ${commitsBehind === 1 ? "commit" : "commits"} behind`}
                    />
                    {onPull === undefined ? null : (
                      <div className="environment-item__actions">
                        <OctantButton
                          className="window-no-drag"
                          disabled={pulling || props.threadPolicy === "plan"}
                          onClick={() => void pull()}
                          size="xs"
                          type="button"
                          variant="outline"
                        >
                          Pull
                        </OctantButton>
                      </div>
                    )}
                  </EnvironmentItem>
                ) : null}
                {pullMessage === undefined ? null : (
                  <p className="environment-row__note" role="status">
                    {pullMessage}
                  </p>
                )}
                {backgroundFetchStopped === "auth-failed" ||
                backgroundFetchStopped === "timeout" ||
                backgroundFetchStopped === "no-remote-branch" ? (
                  // The label stays short: "Background fetch paused" was cut beside
                  // its reason in the 328px panel.
                  <EnvironmentRow
                    detail={
                      backgroundFetchStopped === "auth-failed"
                        ? "Credentials refused"
                        : backgroundFetchStopped === "timeout"
                          ? "Took too long"
                          : "Remote not found"
                    }
                    icon={CloudOff}
                    label="Fetch paused"
                    muted
                    title={
                      backgroundFetchStopped === "auth-failed"
                        ? "The remote refused Git's credentials."
                        : backgroundFetchStopped === "timeout"
                          ? "The last fetch took too long."
                          : "The remote could not be found."
                    }
                  />
                ) : null}
                <EnvironmentGitGroup
                  action={freshThreadAction}
                  connecting={props.checkoutAvailability === "waiting"}
                  errorMessage={controller.errorMessage}
                  failureRef={failure}
                  menu={gitMenuButton}
                  observation={controller.observation}
                  onOpenChanges={props.onOpenChanges}
                  status={controller.status}
                />
                {!showPullRequests ? null : (
                  <EnvironmentThreadPullRequests
                    onOpen={props.onOpenThreadPullRequest}
                    onOpenExternal={props.onOpenThreadPage}
                    onOpenOnGithub={props.onOpenThreadPullRequestOnGithub}
                    repositoryHost={
                      project === undefined
                        ? undefined
                        : projectRepositoryHost([project], String(project.id))
                    }
                    summaries={props.threadPullRequests}
                    threadId={props.tab.threadId}
                  />
                )}
                {!offersPullRequest ? null : (
                  <EnvironmentRow
                    icon={GitPullRequest}
                    label="Create pull request"
                    {...(props.onCreatePullRequest === undefined
                      ? {}
                      : { onClick: props.onCreatePullRequest })}
                  />
                )}
              </>
            )}
            <EnvironmentThreadIssues issues={props.threadIssues} onOpen={props.onOpenThreadPage} />
            {linkedIssueCount > 0 && props.onLinkIssue !== undefined ? (
              <EnvironmentRow
                ariaLabel={`Linked issues, ${String(linkedIssueCount)}`}
                detail={String(linkedIssueCount)}
                icon={Link}
                label="Linked issues"
                onClick={() => setLinkedIssuesOpen(true)}
              />
            ) : null}
            {sourceCount === 0 ? null : (
              <EnvironmentGroup icon={Paperclip} summary={String(sourceCount)} title="Sources">
                <CodeAttachmentGallery
                  attachments={props.sources ?? []}
                  threadId={props.tab.threadId}
                  {...(props.sourceClient === undefined ? {} : { client: props.sourceClient })}
                />
              </EnvironmentGroup>
            )}
          </>
        }
        mode="code"
        open={environmentOpen}
        openIn={openIn}
        running={
          <>
            {!localServersAvailable ? null : (
              <LocalServersGroup
                controller={localServers}
                {...(props.onOpenLocalServer === undefined
                  ? {}
                  : { onOpenTarget: props.onOpenLocalServer })}
                {...(props.onCopyLocalServerUrl === undefined
                  ? {}
                  : { onCopyUrl: props.onCopyLocalServerUrl })}
              />
            )}
            {props.agentRunClient === undefined ? null : (
              <EnvironmentSubagents
                client={props.agentRunClient}
                {...(props.onOpenAgents === undefined ? {} : { onOpenAgents: props.onOpenAgents })}
                threadId={String(props.tab.threadId)}
              />
            )}
            <ThreadActivityEnvironment />
            {props.goalClient === undefined ? null : (
              <EnvironmentGoal
                client={props.goalClient}
                refreshKey={
                  props.latestSettledTurn === undefined
                    ? undefined
                    : String(props.latestSettledTurn)
                }
                threadId={String(props.tab.threadId)}
              />
            )}
            {props.automationClient === undefined || project === undefined ? null : (
              <EnvironmentRoutines
                client={props.automationClient}
                mode="code"
                {...(props.onOpenRoutine === undefined
                  ? {}
                  : { onOpenRoutine: props.onOpenRoutine })}
                {...(props.coordinator === true ? { coordinator: true } : {})}
                projectId={String(project.id)}
                onRequestTaken={onRequestTaken}
                request={routineRequest}
                threadId={String(props.tab.threadId)}
              />
            )}
          </>
        }
        summary={{
          // The Git rows say what is being read or cannot be; a folder row that
          // said it too, in other words, contradicted them.
          identity:
            project !== undefined && showGit === (readyObservation === undefined)
              ? { ...projection.identity, detail: projection.identity.label }
              : projection.identity,
          ...(folderPath === undefined ? {} : { path: folderPath }),
          ...(!showGit || readyObservation === undefined
            ? {}
            : {
                branch: branchLabel(readyObservation.branch),
                changes: readyObservation.changes,
                checkout: checkoutKind,
              }),
          ...(folderNote === undefined ? {} : { workingLocation: folderNote }),
          ...(runningServerCounts === undefined ? {} : { runningServerCounts }),
        }}
        threadId={String(props.tab.threadId)}
        threadMove={props.threadMove}
        threadTitle={props.tab.title}
        usage={{
          subjectType: "code-thread",
          subjectId: String(props.tab.threadId),
          projectId: project === undefined ? undefined : String(project.id),
          // Another computer's account is not in this window's plan reading.
          providerInstanceId:
            props.threadMove?.isThisComputer === false ? undefined : props.workerProviderInstanceId,
          usageDashboardClient: props.usageDashboardClient,
          spendCeilingClient: props.spendCeilingClient,
          spendCeilingShown: props.spendCeilingShown,
          onOpenUsageDashboard: props.onOpenUsageDashboard,
        }}
      />
      <div className="code-thread-environment__content">
        <CodeCheckoutProvider
          {...(observed === undefined ? {} : { observation: observed })}
          {...(controller.errorMessage === undefined
            ? {}
            : { errorMessage: controller.errorMessage })}
        >
          {props.children}
        </CodeCheckoutProvider>
      </div>
      {repositoryThread === props.tab.threadId && props.repositoryControls !== undefined ? (
        <Suspense fallback={null}>
          <ThreadRepositoriesDialog
            key={JSON.stringify([
              repositoryThread,
              props.repositoryControls.bindingRevisionId,
              props.repositoryControls.checkoutId,
            ])}
            {...props.repositoryControls}
            {...(props.tab.hostId === undefined ? {} : { hostId: String(props.tab.hostId) })}
            threadId={repositoryThread}
            plan={props.threadPolicy === "plan"}
            onClose={() => setRepositoryThread(undefined)}
          />
        </Suspense>
      ) : null}
      {linkedIssuesOpen && props.onLinkIssue !== undefined && props.onUnlinkIssue !== undefined ? (
        <Suspense fallback={null}>
          <LinkedIssuesDialog
            linkedIssues={props.linkedIssues ?? []}
            onClose={() => setLinkedIssuesOpen(false)}
            onLink={props.onLinkIssue}
            onUnlink={props.onUnlinkIssue}
          />
        </Suspense>
      ) : null}
      {showGit && moveToWorktree !== undefined ? (
        <Suspense fallback={null}>
          <MoveToWorktreeDialog
            onClose={() => setMoveToWorktree(undefined)}
            onMove={(branchName) => (latestMoveToWorktree.current ?? moveToWorktree)(branchName)}
            sourceLabel="the Project's folder"
          />
        </Suspense>
      ) : null}
      {showGit && switchBranchOpen && readyObservation !== undefined && project !== undefined ? (
        <SwitchBranchDialog
          currentBranch={branchLabel(readyObservation.branch)}
          fetchPreview={fetchBranchPreview}
          fetchRefs={fetchLocalRefs}
          {...(props.onOpenGit === undefined ? {} : { onOpenGit: props.onOpenGit })}
          onClose={() => setSwitchBranchOpen(false)}
          onSwitch={switchBranchRequest}
        />
      ) : null}
      {showPullRequests && prReviewSettingsOpen && props.pullRequestReviewClient !== undefined ? (
        <OctantDialog
          label="Pull request review settings"
          labelledBy="thread-pull-request-review-title"
          onClose={() => setPrReviewSettingsOpen(false)}
          open
        >
          <OctantDialogHeader
            onClose={() => setPrReviewSettingsOpen(false)}
            title="Pull request review settings"
            titleId="thread-pull-request-review-title"
          />
          <ThreadPullRequestReviewerSection
            client={props.pullRequestReviewClient}
            providerSnapshot={props.providerSnapshot}
            threadId={props.tab.threadId}
            workerProviderInstanceId={props.workerProviderInstanceId}
          />
        </OctantDialog>
      ) : null}
      {showGit && deliveryOpen && props.shipClient !== undefined ? (
        <OctantDialog label="Delivery destinations" onClose={() => setDeliveryOpen(false)} open>
          <Suspense fallback={null}>
            <ShipPanel
              allowConfiguration
              client={props.shipClient}
              onCloseDialog={() => setDeliveryOpen(false)}
              threadId={String(props.tab.threadId)}
            />
          </Suspense>
        </OctantDialog>
      ) : null}
    </div>
  );
}

type GitMenuItem = OctantMenuItem & { readonly run: () => void };

/** One list of the groups that have something in them, each after the first led by a line. */
function grouped(groups: ReadonlyArray<ReadonlyArray<GitMenuItem>>): ReadonlyArray<GitMenuItem> {
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) =>
      group.map((item, place) =>
        index > 0 && place === 0 ? { ...item, startsGroup: true } : item,
      ),
    );
}

type CheckoutBranch = CodeCheckoutFacts["branch"];

function branchLabel(branch: CheckoutBranch): string {
  return branch.kind === "named" ? branch.name : `Detached ${branch.oid.slice(0, 7)}`;
}

/**
 * The branch, with what a person does most at its end: opening Git to commit
 * or push. A checkout on no branch names its commit instead, whole in the
 * tooltip.
 */
function BranchRow(props: {
  readonly branch: CheckoutBranch;
  readonly commitsAhead: number | undefined;
  readonly menu: ReactNode;
  readonly onCommitOrPush: (() => void) | undefined;
}) {
  const { branch, commitsAhead } = props;
  const label = branchLabel(branch);
  const toPush = commitsAhead === undefined ? undefined : `${String(commitsAhead)} to push`;
  const name = branch.kind === "named" ? `Branch ${label}` : `Detached HEAD at ${branch.oid}`;
  return (
    <EnvironmentItem group="branch">
      <EnvironmentRow
        icon={GitBranch}
        label={label}
        title={branch.kind === "named" ? label : name}
        {...(branch.kind === "named" ? {} : { spoken: `, ${name}` })}
        {...(toPush === undefined ? {} : { detail: toPush })}
      />
      {props.onCommitOrPush === undefined && props.menu === null ? null : (
        <div className="environment-item__actions">
          {props.onCommitOrPush === undefined ? null : (
            <OctantTooltip align="end" label="Commit or push">
              <OctantIconButton label="Commit or push" onClick={props.onCommitOrPush} title="">
                <Upload aria-hidden="true" size={16} />
              </OctantIconButton>
            </OctantTooltip>
          )}
          {props.menu}
        </div>
      )}
    </EnvironmentItem>
  );
}

function codeWorkingFolderLabel(
  observation: CodeEnvironmentObservation | undefined,
  plainFolder: boolean,
) {
  if (observation === undefined) return undefined;
  const { workingFolder, workingDirectory } = observation;
  if (observation.workingFolderUnavailable === true) return "Unavailable";
  if (workingFolder !== undefined) {
    return workingDirectory === undefined || workingDirectory === "."
      ? workingFolder.label
      : `${workingFolder.label} / ${workingDirectory}`;
  }
  if (workingDirectory === undefined) return undefined;
  if (workingDirectory === "." && plainFolder) return "Project folder";
  if (
    workingDirectory === "." &&
    observation.status === "ready" &&
    observation.repositoryRoot !== observation.worktreeRoot
  )
    return "Worktree root";
  return workingFolderLabel(workingDirectory);
}

function CheckoutPaths({
  observation,
  projectRoot,
}: {
  readonly observation: CodeCheckoutFacts;
  readonly projectRoot: string | undefined;
}) {
  const { repositoryRoot, worktreeRoot, workingDirectory } = observation;
  // An approved extra folder is identified by an opaque id and a display
  // label. Its relative directory never resolves against the Git worktree.
  const separator = worktreeRoot.includes("\\") && !worktreeRoot.includes("/") ? "\\" : "/";
  const directory =
    workingDirectory === undefined ||
    observation.workingFolderUnavailable === true ||
    observation.workingFolder?.kind === "extra"
      ? undefined
      : workingDirectory === "."
        ? worktreeRoot
        : [
            worktreeRoot.endsWith(separator) ? worktreeRoot.slice(0, -1) : worktreeRoot,
            ...workingDirectory.split("/"),
          ].join(separator);
  return (
    <EnvironmentGroup icon={Copy} title="Paths">
      <dl className="environment-paths">
        {projectRoot === undefined ? null : (
          <CheckoutPath label="Project folder" action="Copy project path" path={projectRoot} />
        )}
        {repositoryRoot === projectRoot ? null : (
          <CheckoutPath
            label="Repository root"
            action="Copy repository path"
            path={repositoryRoot}
          />
        )}
        <CheckoutPath
          label={worktreeRoot === repositoryRoot ? "Main checkout" : "Worktree"}
          action="Copy worktree path"
          path={worktreeRoot}
        />
        {directory === undefined ? null : (
          <CheckoutPath
            label="Working directory"
            action="Copy working directory"
            path={directory}
          />
        )}
      </dl>
    </EnvironmentGroup>
  );
}

function CheckoutPath({
  label,
  action,
  path,
}: {
  readonly label: string;
  readonly action: string;
  readonly path: string;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <code>{path}</code>
        <EnvironmentPathButton key={path} label={action} path={path} />
      </dd>
    </div>
  );
}

/** The product name for an outcome, for a header that states it without opening. */
function deliveryOutcomeLabel(outcome: CodeDeliveryOutcomeKind): string {
  return (
    CODE_DELIVERY_OUTCOME_OPTIONS.find((option) => option.id === outcome)?.label ?? String(outcome)
  );
}

/** "Read 5m ago": how old the Project's pull request reading is. */
function refreshAge(refreshedAt: string | undefined): string | undefined {
  if (refreshedAt === undefined) return undefined;
  const parsed = Date.parse(refreshedAt);
  if (!Number.isFinite(parsed)) return undefined;
  const minutes = Math.max(0, Math.floor((Date.now() - parsed) / 60_000));
  if (minutes < 1) return "Read just now";
  if (minutes < 60) return `Read ${String(minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Read ${String(hours)}h ago`;
  return `Read ${String(Math.floor(hours / 24))}d ago`;
}
