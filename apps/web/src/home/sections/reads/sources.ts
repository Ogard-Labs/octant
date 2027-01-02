import type {
  PairedWaitingRow,
  UnlistedWaitingThread,
} from "../../../notifications/nextWaitingThread";
import type { AutomationClient, LocalServerClient } from "@octant/client-runtime";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import {
  CheckoutThreadClientFailure,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import {
  decodeUtcTimestamp,
  type AutomationSummary,
  type CanvasGetOutcome,
  type CanvasId,
  type CodeBranchToPush,
  type CodeBranchesToPushView,
  type CodeProjectPullRequestForge,
  type CodeProjectPullRequestView,
  type ThreadWithCheckout,
  type GithubRepositoryRow,
  type LocalServerOpenTarget,
  type ProjectId,
  type RunningService,
  type TurnDiagnosticsReport,
} from "@octant/contracts";
import type { HomeActivityCustomization } from "@octant/contracts/code-home-activity";
import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import type {
  PersonalMoveCommand,
  PersonalMoveResult,
  ReceivedMoves,
} from "@octant/contracts/thread-move-requests";
import type { ThreadPendingRequest, WaitingAsk } from "@octant/contracts/pending-requests";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RepositoryIssueRow } from "@octant/client-runtime/github-issues-across-repositories";
import {
  mayReadListedProjects,
  pullRequestListReadDue,
} from "../../../checkout/pullRequestListAge";
import type { PendingRequestRowsSource } from "../../../pendingRequests/usePendingRequestRows";
import { scheduleVisibleInterval } from "../../../polling/documentVisibility";
import type { ThreadProviderIdentity } from "../../../shell/navigationModel";
import type { BoardEntry } from "../../../threadBoard/readThreadBoard";
import type { CiFailureCardRow, CodeProjectCurrentBranch } from "../../ciFailures";
import type { ActivityThreadTarget } from "../../CodeHomeActivity";
import type { ComputersCardHost } from "../../computers";
import type { PullRequestCardRow } from "../../pullRequests";
import { readYourRepositories, type YourRepositoriesReadResult } from "../../repositories";
import type {
  RemoteForwardOutcome,
  RemoteOpenMode,
  RemoteOpenOutcome,
} from "../../runningServices";
import {
  readOpenGithubIssues,
  readOpenLinear,
  type HomeLinearIssueRow,
} from "../../useStartListRows";
import type { HomeBoard } from "../../useHomeBoard";
import type { WorkingNowInput, WorkingNowRow, WorkingNowThread } from "../../workingNow";
import type { HomeAction } from "../reading";

/**
 * Whether a read can be made in this window: known yes, known no with the
 * one sentence a section says, or not known yet. Not known is loading, never
 * unavailable: a section that said "GitHub is off." and then filled in told the
 * person something false for a moment.
 */
export type HomeReadAvailability =
  | { readonly status: "loading" }
  | { readonly status: "available" }
  | { readonly status: "unavailable"; readonly sentence: string; readonly action?: HomeAction };

export interface PullRequestsReadSource {
  readonly availability: HomeReadAvailability;
  readonly viewerLogin: string;
  /** The GitHub login each checkout Project was given of its own, which wins there. */
  readonly projectLogins?: ReadonlyMap<string, string>;
  /** The one cached read the Pull requests page already uses. */
  readonly load: CheckoutThreadClient["queryProjectPullRequests"];
  /**
   * Has the host read the Projects whose last read is old, as opening the Pull
   * requests page does. Given only to a window on this computer: an older host
   * refuses a refresh that says a list was opened.
   */
  readonly refresh?: CheckoutThreadClient["refreshProjectPullRequests"];
  readonly onOpenRow: (row: PullRequestCardRow) => void;
  /** Opens the Pull requests page, which lists every row a section leaves out. */
  readonly onOpenAll: () => void;
  /** GitLab merge requests, in a window on this computer. */
  readonly gitlab?: HomeGitlabPullRequests;
}

export interface HomeGitlabPullRequests {
  /** Sent with the snapshot read so the host includes GitLab's merge requests. */
  readonly forges: ReadonlyArray<CodeProjectPullRequestForge>;
  /**
   * The login glab holds on each GitLab address, read once per Home mount and
   * never on a poll; a failed read lists no merge request as the person's.
   */
  readonly logins: () => Promise<ReadonlyMap<string, string>>;
}

export interface RecentWorkReadSource {
  readonly threads: ReadonlyArray<WorkingNowThread>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpenThread: (thread: WorkingNowThread) => void;
  /**
   * Whether the sidebar is up. Whatever recent work the person has is in view
   * there, so Home leaves it out. An open sidebar can still be empty.
   */
  readonly listedInSidebar: boolean;
}

/** The threads the sidebar counts as Finished, and those it says Failed on. */
export interface FinishedThreadsReadSource {
  readonly failed?: ReadonlyArray<WorkingNowThread>;
  readonly threads: ReadonlyArray<WorkingNowThread>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpenThread: (thread: WorkingNowThread) => void;
  /** Opens a checkout thread on its changes. */
  readonly onReview: (entry: BoardEntry) => void;
  /** The Inbox, which lists every finished thread that is not settled, opened or not. */
  readonly onOpenAll: () => void;
}

/** The host's board as Home reads it, and the way into a thread it lists. */
export interface HomeBoardReadSource extends HomeBoard {
  readonly onOpenEntry: (entry: BoardEntry) => void;
}

export interface IssuesReadSource {
  readonly githubClient?: GithubClient | undefined;
  readonly loadOpenLinearIssues?:
    | (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>)
    | undefined;
  readonly onPickIssue: (row: RepositoryIssueRow) => void;
  readonly onPickLinear?: ((row: HomeLinearIssueRow) => void) | undefined;
  /** The issues page, absent where none lists these issues. */
  readonly onOpenAll?: (() => void) | undefined;
}

export interface AutomationsReadSource {
  readonly client: AutomationClient;
  /** Every Project name by id, used when Routines due today lists across all Projects. */
  readonly projectNames?: ReadonlyMap<string, string>;
  /** Overrides the local time zone for deterministic calendar-day tests. */
  readonly timeZone?: string;
  readonly onOpen: (automationId: string) => void;
  /** The Automations page. */
  readonly onOpenAll: () => void;
}

export interface RepositoriesReadSource {
  readonly availability: HomeReadAvailability;
  readonly client: GithubClient | undefined;
  /** Best-effort check for completed local clones so already-cloned repos are not offered again. */
  readonly cloneClient?: GithubCloneClient | undefined;
  /** Normalized `host/owner/name` keys of active checkout Projects already on this computer. */
  readonly localRepositoryKeys: ReadonlySet<string>;
  /** Opens Octant's existing GitHub clone dialog with this repository pre-selected. */
  readonly onClone: (repository: GithubRepositoryRow) => void;
  /** Opens Octant's existing bulk Clone repositories dialog; absent while GitHub is off. */
  readonly onOpenAll?: (() => void) | undefined;
}

export type BranchesToPushReadResult =
  | { readonly status: "ready"; readonly view: CodeBranchesToPushView }
  | { readonly status: "unavailable"; readonly sentence: string };

type RepositoriesReadResult = Exclude<YourRepositoriesReadResult, { readonly status: "failed" }>;

export interface BranchesToPushReadSource {
  readonly availability: HomeReadAvailability;
  /** Local-only bounded host Git read; absent on remote windows or older hosts. */
  readonly read: CheckoutThreadClient["readBranchesToPush"] | undefined;
  /** Closes Home and opens the thread's Git commit/push pane or the Project. */
  readonly onPush: (branch: CodeBranchToPush) => void;
}

/** One active thread already in window memory, for Pinned threads. */
export interface PinnedThreadEntry {
  /** The mode the thread opens in; a checkout thread when absent. */
  readonly mode?: ThreadRoute;
  readonly threadId: string;
  readonly title: string;
  /** Absent on a text thread filed under no Project. */
  readonly projectId?: string;
  readonly pinned?: boolean;
  readonly lifecycle: ThreadWithCheckout["lifecycle"];
  readonly projectConversation?: true;
  readonly executing?: boolean;
  readonly awaitingInput?: boolean;
  readonly awaitingKind?: "approval" | "user-input";
  readonly completedAt?: string;
  readonly markedDone?: true;
  readonly branch?: string;
  readonly updatedAt?: string;
}

export interface PinnedThreadsReadSource {
  /** Active threads of every mode held in window memory, whichever mode is in front. */
  readonly threads: ReadonlyArray<PinnedThreadEntry>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpenThread: (threadId: string, mode: ThreadRoute) => void;
}

/**
 * The reader and answer clients come from {@link PendingRequestRowsSource}.
 * Without a reader nothing is read and the section says this window cannot see
 * what waits.
 */
export interface WaitingRequestsReadSource extends PendingRequestRowsSource {
  readonly projectNames: ReadonlyMap<string, string>;
  /** Each worker's coordinator title, by worker thread id, from the window's thread list. */
  readonly coordinatorTitles?: ReadonlyMap<string, string>;
  /** The provider of each thread the shell knows, by thread id. */
  readonly threadProviders: ReadonlyMap<string, ThreadProviderIdentity>;
  readonly onOpenThread: (request: ThreadPendingRequest) => void;
  /** Opens the thread of an ask its own card answers; absent, an ask row has nowhere to go. */
  readonly onOpenAsk?:
    | ((ask: { readonly mode: ThreadRoute; readonly threadId: string }) => void)
    | undefined;
  /** Opens the Inbox, which holds every row a section leaves out. */
  readonly onOpenInbox: () => void;
  /**
   * What the person's other computers hold for them. Each is answered on its
   * own computer, in its thread there, so its row opens that thread and holds
   * no answer here.
   */
  readonly otherComputerAsks?: ReadonlyArray<OtherComputerAsk>;
  /** This computer's threads that wait with no request here to answer them by. */
  readonly unlistedWaiting?: readonly UnlistedWaitingThread[];
  readonly pairedWaiting?: readonly PairedWaitingRow[];
  readonly pairedRequestsUnavailable?: boolean;
  readonly onOpenOtherComputerAsk?: (hostId: string, threadId: string) => void;
}

export interface OtherComputerAsk {
  readonly hostId: string;
  readonly computer: string;
  readonly request: ThreadPendingRequest | WaitingAsk;
  /** True for cached requests after a disconnect or failed read. */
  readonly readOnly: boolean;
  readonly unavailable?: boolean;
}

export interface WorkingThreadsReadSource extends Omit<WorkingNowInput, "runs"> {
  /** This window's AgentRun reader; without one only threads are listed. */
  readonly agentRunClient: AgentRunClient | undefined;
  /** Bumps when the thread lists change, so the run read follows them. */
  readonly runRevision: number;
  /** The clock the age labels read, advanced once a minute by the shell. */
  readonly now: number;
  readonly onOpenRow: (row: WorkingNowRow) => void;
  /** Opens the Running view, which lists every row a section leaves out. */
  readonly onOpenRunning: () => void;
}

export interface LocalServersReadSource {
  /** This window's Local servers reader; without one the section says it cannot list them. */
  readonly client: LocalServerClient | undefined;
  /** Named only when the window is reading a computer that is not this one. */
  readonly host?: string;
  /**
   * Whether this window has somewhere to put the page for a service. A page the
   * host serves on its own loopback cannot be shown by another computer, so a
   * window reading a remote host offers Open only where the host can show it.
   */
  readonly canOpen: (service: RunningService) => boolean;
  /** Places a host-prepared target. May throw; the row then says Open failed. */
  readonly onOpenTarget: (
    service: RunningService,
    target: LocalServerOpenTarget,
  ) => void | Promise<void>;
  /**
   * Opens a server of another computer live on this one. Absent where this
   * window cannot (a browser without the desktop app, the phone); rows then
   * keep their picture of the page. The host judges every request again.
   */
  readonly openLive?: (service: RunningService, mode: RemoteOpenMode) => Promise<RemoteOpenOutcome>;
  /**
   * Forwards a server's port on another computer to this computer's loopback,
   * as raw TCP, for tools that are not a browser. Absent where this window
   * cannot; the host refuses a device its own person did not pair.
   */
  readonly forwardPort?: (service: RunningService) => Promise<RemoteForwardOutcome>;
}

export type HostResourceRead =
  | { readonly status: "ready"; readonly snapshot: HostResourceSnapshot }
  | { readonly status: "refused" }
  | { readonly status: "unsupported" }
  | { readonly status: "unavailable" };

export interface ComputersReadSource {
  readonly hosts: ReadonlyArray<ComputersCardHost>;
  /**
   * The host whose AgentRun projection this window already holds. Its running
   * count is that read; every other host shows `runningAgents` only when the
   * row carries one, and no count otherwise.
   */
  readonly launchHostId: string;
  readonly agentRunClient: AgentRunClient | undefined;
  readonly runRevision: number;
  readonly now: number;
  /**
   * Read one host's load snapshot. Called only while the section is on the page,
   * about every 10 seconds, never while the window is hidden, and never while
   * that host's last read is outstanding. `signal` aborts when the read is
   * given up on (after five seconds) or the page closes.
   */
  readonly readResources: (hostId: string, signal: AbortSignal) => Promise<HostResourceRead>;
  /** Opens Running with the environment filter set to this host. */
  readonly onOpenRunning: (hostId: string) => void;
  /** Opens Running across every computer, which See all leads to. */
  readonly onOpenAll: () => void;
  /** Test seam. Production waits ten seconds between reads. */
  readonly pollMs?: number;
}

export interface FailingChecksReadSource {
  readonly availability: HomeReadAvailability;
  /** Branches the window already holds. The read does not look them up. */
  readonly currentBranches: ReadonlyArray<CodeProjectCurrentBranch>;
  /** The clock the age labels read, advanced once a minute by the shell. */
  readonly now: number;
  /**
   * Opens a Code task draft in the failure's Project and branch, with the
   * prompt already written. Home never starts the turn.
   */
  readonly onStartFix: (row: CiFailureCardRow) => void;
  readonly onOpenRoutine?: (automationId: string) => void;
}

export interface TurnsReadSource {
  /**
   * The host's turn diagnostics, which the Usage settings read; Home asks once
   * per Refresh. The client itself, not a loader made from it: a loader made
   * afresh each time the sources were rebuilt (a run's progress, a request's
   * answer) made every fetch on Home run again.
   */
  readonly client: Pick<UsageClient, "diagnostics">;
}

export interface ActivityReadSource {
  readonly read: NonNullable<CheckoutThreadClient["readHomeActivity"]>;
  /**
   * Home's timeframe and which history the counts come from. A count pinned
   * to a timeframe of its own long ago is kept here and not read: Home has
   * one timeframe.
   */
  readonly choice: HomeActivityCustomization;
  readonly onOpenThread: (target: ActivityThreadTarget) => void;
  /** Names the Project a recorded run was in. */
  readonly projectNames?: ReadonlyMap<string, string>;
  /** The shell's safe door for a link a record points at; absent leaves anchors. */
  readonly onOpenExternal?: ((url: string) => void) | undefined;
  /** Overrides the locale's week start; absent reads the client's own. */
  readonly weekStartsOn?: number;
}

export interface CanvasBlockReadSource {
  /** Authorized Canvas reader; absent where this window cannot read Canvases. */
  readonly client: Pick<CanvasClient, "get"> | undefined;
  /** Closes Home and opens the source Canvas in the workspace. */
  readonly onOpenCanvas?: (request: {
    readonly canvasId: CanvasId;
    readonly mode: ThreadRoute;
    readonly projectId: ProjectId | null;
    readonly title: string;
  }) => void;
}

/**
 * Everything Home's reads read from and act through, one entry per source.
 * A widget never fetches: it names a read, and the read takes what it needs
 * from here, so a new widget adds no request.
 */
export interface HomeReadSources {
  readonly mode: ThreadRoute;
  /** The clock ages read, advanced once a minute by the shell. */
  readonly now: number;
  /** Absent where this window cannot ask its host what waits on the person. */
  readonly needsYou: WaitingRequestsReadSource | undefined;
  readonly workingNow: WorkingThreadsReadSource;
  /** The one read of the host's board, shared by every list that shows its threads. */
  readonly board: HomeBoardReadSource;
  readonly finished: FinishedThreadsReadSource;
  readonly pullRequests: PullRequestsReadSource;
  readonly recentWork: RecentWorkReadSource;
  readonly gitHandovers?: {
    readonly send: (
      command: Extract<
        PersonalMoveCommand,
        {
          kind: "list-handovers" | "continue-handover" | "list-checkpoints" | "continue-checkpoint";
        }
      >,
      signal: AbortSignal,
    ) => Promise<PersonalMoveResult | undefined>;
    readonly open: (
      threadId: string,
      checkpoint?: {
        readonly mode: FolderBoundRoute;
        readonly title: string;
        readonly projectId: string;
      },
    ) => void;
  };
  readonly handovers?: ((signal: AbortSignal) => Promise<ReceivedMoves | undefined>) | undefined;
  /** Absent while neither GitHub nor Linear is on. */
  readonly issues: IssuesReadSource | undefined;
  readonly services: LocalServersReadSource;
  readonly computers: ComputersReadSource;
  /** Absent where this window has no automations client. */
  readonly automations: AutomationsReadSource | undefined;
  readonly failingChecks: FailingChecksReadSource;
  readonly repositories: RepositoriesReadSource;
  readonly branchesToPush: BranchesToPushReadSource;
  readonly pinnedThreads: PinnedThreadsReadSource;
  /** Absent where this window has no usage client. */
  readonly turns: TurnsReadSource | undefined;
  /** Absent where the host cannot read activity. */
  readonly activity: ActivityReadSource | undefined;
  /** Authorized Canvas reader and opener for pinned Canvas block widgets. */
  readonly canvas?: CanvasBlockReadSource | undefined;
  /** Settings › Usage, which owns plan usage and the turns' history. */
  readonly onOpenUsage: () => void;
}

export interface OpenIssues {
  readonly github: ReadonlyArray<RepositoryIssueRow>;
  readonly linear: ReadonlyArray<HomeLinearIssueRow>;
}

/** Today's turns, and the local midnight they were read from. */
export interface TodayTurns {
  readonly from: number;
  readonly report: TurnDiagnosticsReport;
}

/**
 * The fetches Home makes at most once per Refresh: the pull-request snapshot
 * (Pull requests and Failing checks), the automations list (Automations and
 * Failing checks), the open issues (Open issues and New issues) and today's
 * turns. A fetch no shown read needs is never called, and one that could not
 * read rejects, so every list keeps its last answer by the same rule.
 */
export interface HomeSharedReads {
  /** Counts Refreshes: each one makes every read look again. */
  readonly generation: number;
  readonly pullRequests: (() => Promise<CodeProjectPullRequestView>) | undefined;
  readonly automations: (() => Promise<ReadonlyArray<AutomationSummary>>) | undefined;
  readonly issues: (() => Promise<OpenIssues>) | undefined;
  readonly turns: (() => Promise<TodayTurns>) | undefined;
  readonly repositories: (() => Promise<RepositoriesReadResult>) | undefined;
  readonly branchesToPush: (() => Promise<BranchesToPushReadResult>) | undefined;
  /** Deduplicated per-Canvas read for pinned Canvas blocks, refreshed per generation. */
  readonly canvasDocument?: ((canvasId: CanvasId) => Promise<CanvasGetOutcome>) | undefined;
}

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | undefined;
  return () => {
    answer ??= load();
    return answer;
  };
}

async function readBranchesToPushResult(
  read: NonNullable<CheckoutThreadClient["readBranchesToPush"]>,
): Promise<BranchesToPushReadResult> {
  try {
    return { status: "ready", view: await read() };
  } catch (error) {
    if (error instanceof CheckoutThreadClientFailure) {
      if (error.status === 403 || error.category === "unauthorized") {
        return {
          status: "unavailable",
          sentence: "Branches with work to push are only checked on this computer.",
        };
      }
      if (error.status === 404 || error.status === 503) {
        return { status: "unavailable", sentence: "This computer cannot check local branches." };
      }
    }
    throw error;
  }
}

/**
 * The pull-request snapshot, once each time Home is opened, refreshed or come
 * back to. Home draws what the host holds at once. Where a Project's last read
 * is old the host then reads it, so a pull request merged elsewhere does not
 * stand as open until somebody opens the Pull requests page.
 */
function usePullRequestSnapshot(
  source: PullRequestsReadSource,
  generation: number,
): HomeSharedReads["pullRequests"] {
  const { gitlab, load, refresh } = source;
  const githubReadable = source.availability.status === "available";
  // GitLab's merge requests are read even while GitHub's cannot be.
  const readable = githubReadable || gitlab !== undefined;
  const forges = gitlab?.forges;
  const [visit, setVisit] = useState(0);
  const [reread, setReread] = useState<{
    readonly opening: object;
    readonly view: CodeProjectPullRequestView;
  }>();
  useEffect(() => {
    // Ticks only when the window comes back into view.
    if (refresh !== undefined) {
      return scheduleVisibleInterval(() => setVisit((count) => count + 1), undefined);
    }
  }, [refresh]);
  const held = useMemo(() => {
    if (!readable) return undefined;
    const opening = {};
    const asked = forges === undefined ? {} : { forges };
    return {
      opening,
      read: once(async () => {
        const view = await load({ version: 1, ...asked });
        if (
          refresh !== undefined &&
          mayReadListedProjects(view, githubReadable) &&
          pullRequestListReadDue(view, Date.now())
        ) {
          refresh({ kind: "refresh-all", occasion: "opened", ...asked }).then(
            (next) => setReread({ opening, view: next }),
            () => undefined,
          );
        }
        return view;
      }),
    };
  }, [forges, generation, githubReadable, load, readable, refresh, visit]);
  return useMemo(
    () =>
      held === undefined || reread?.opening !== held.opening
        ? held?.read
        : () => Promise.resolve(reread.view),
    [held, reread],
  );
}

export function useHomeSharedReads(sources: HomeReadSources, generation: number): HomeSharedReads {
  const pullRequests = usePullRequestSnapshot(sources.pullRequests, generation);
  const automationClient = sources.automations?.client;
  const githubClient = sources.issues?.githubClient;
  const loadOpenLinearIssues = sources.issues?.loadOpenLinearIssues;
  const issuesReadable = sources.issues !== undefined;
  const turnsClient = sources.turns?.client;
  const repositoriesReadable = sources.repositories.availability.status === "available";
  const repositoriesClient = sources.repositories.client;
  const repositoriesCloneClient = sources.repositories.cloneClient;
  const localRepositoryKeysRef = useRef(sources.repositories.localRepositoryKeys);
  localRepositoryKeysRef.current = sources.repositories.localRepositoryKeys;
  const branchesReadable = sources.branchesToPush.availability.status === "available";
  const readBranchesToPush = sources.branchesToPush.read;
  const canvasClient = sources.canvas?.client;
  const others = useMemo(() => {
    const canvasReads = new Map<string, Promise<CanvasGetOutcome>>();
    return {
      generation,
      automations:
        automationClient === undefined
          ? undefined
          : once(async () => (await automationClient.list({ limit: 100 })).items),
      issues: issuesReadable
        ? once(async () => {
            const [github, linear] = await Promise.all([
              readOpenGithubIssues(githubClient),
              readOpenLinear(loadOpenLinearIssues),
            ]);
            // Keep rows from a working source, but never call a failed read empty.
            if (
              !github?.length &&
              !linear?.length &&
              (github === undefined || linear === undefined)
            ) {
              throw new Error("Neither GitHub's nor Linear's issues could be read.");
            }
            return { github: github ?? [], linear: linear ?? [] };
          })
        : undefined,
      turns:
        turnsClient === undefined
          ? undefined
          : once(async () => {
              const midnight = new Date();
              midnight.setHours(0, 0, 0, 0);
              const report = await turnsClient.diagnostics({
                filter: { from: decodeUtcTimestamp(midnight.toISOString()) },
                bucket: "hour",
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
              });
              return { from: midnight.getTime(), report };
            }),
      repositories:
        repositoriesReadable && repositoriesClient !== undefined
          ? once(async () => {
              const result = await readYourRepositories({
                client: repositoriesClient,
                cloneClient: repositoriesCloneClient,
                localRepositoryKeys: localRepositoryKeysRef.current,
                refresh: generation > 0,
              });
              if (result.status === "failed")
                throw new Error("Your repositories could not be read.");
              return result;
            })
          : undefined,
      branchesToPush:
        branchesReadable && readBranchesToPush !== undefined
          ? once(() => readBranchesToPushResult(readBranchesToPush))
          : undefined,
      canvasDocument:
        canvasClient === undefined
          ? undefined
          : (canvasId: CanvasId) => {
              const key = String(canvasId);
              const cached = canvasReads.get(key);
              if (cached !== undefined) return cached;
              const pending = canvasClient.get(canvasId);
              canvasReads.set(key, pending);
              return pending;
            },
    };
  }, [
    automationClient,
    branchesReadable,
    canvasClient,
    generation,
    githubClient,
    issuesReadable,
    loadOpenLinearIssues,
    readBranchesToPush,
    repositoriesClient,
    repositoriesCloneClient,
    repositoriesReadable,
    turnsClient,
  ]);
  // Apart from the rest, so a newer pull-request answer fetches nothing else again.
  return useMemo(() => ({ ...others, pullRequests }), [others, pullRequests]);
}

export type Loaded<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: T }
  | { readonly status: "failed" };

/**
 * One shared fetch's answer. A Refresh hands a new fetch; until it answers the
 * last answer stays drawn, so a Refresh never brings a placeholder back. It
 * stays when the new fetch fails too: the page's head says it could not
 * refresh, and how old what it shows is.
 */
export function useLoaded<T>(load: (() => Promise<T>) | undefined): Loaded<T> {
  const [loaded, setLoaded] = useState<Loaded<T>>({ status: "loading" });
  useEffect(() => {
    if (load === undefined) return;
    let active = true;
    load().then(
      (value) => {
        if (active) setLoaded({ status: "ready", value });
      },
      () => {
        if (active) {
          setLoaded((shown) => (shown.status === "ready" ? shown : { status: "failed" }));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [load]);
  return loaded;
}
