import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createHash, randomUUID } from "node:crypto";
import type { EventActor } from "@octant/contracts";
import {
  decodeActivityDeliveryObserved,
  type ActivityDeliveryObserved,
} from "@octant/contracts/code-home-activity";

import {
  decideRemotePullRequestMerge,
  type RequiredChecksState,
} from "@octant/domain/code-pull-request-action-policy";
import { type ThreadId, decodeThreadId } from "@octant/contracts/thread-id";
import type {
  CodeProjectPullRequestBackgroundRefreshState,
  CodeProjectPullRequestConnection,
  CodeProjectPullRequestDetail,
  CodeProjectPullRequestDetailObserved,
  CodeProjectPullRequestDetailQuery,
  CodeProjectPullRequestDetailRefreshCommand,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestFreshness,
  CheckoutProjectPullRequestLinkedThread,
  CodeProjectPullRequestMergeCommand,
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeOutcome,
  CodeProjectPullRequestMergeRecorded,
  CodeProjectPullRequestQuery,
  CodeProjectPullRequestRefreshCommand,
  CodeProjectPullRequestRow,
  CodeProjectPullRequestStaleReason,
  CodeProjectPullRequestSwitchTarget,
  CodeProjectPullRequestView,
  ConnectedGitHubRepository,
  GithubProfileRef,
  CodeProjectPullRequestForge,
  CodeProjectPullRequestForgeTarget,
  ProjectAvailability,
  ProjectId,
  UtcTimestamp,
  WindowId,
} from "@octant/contracts";
import {
  CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED,
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestView,
  decodeWindowId,
  GithubRepositoryName,
  GithubRepositoryOwner,
  MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES,
  MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS,
  MAX_CODE_PROJECT_PULL_REQUEST_ROWS,
  MAX_PULL_REQUEST_CHECK_RUNS,
  ProjectId as ProjectIdSchema,
  UtcTimestamp as UtcTimestampSchema,
} from "@octant/contracts";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import {
  cacheBackoffHolds,
  extendCacheBackoff,
  type CacheBackoff,
} from "@octant/domain/cache-backoff-policy";
import { pullRequestReadDueWhenOpened } from "@octant/domain/code-project-pull-request-cadence-policy";
import {
  boundActivePullRequestRefresh,
  CODE_PROJECT_PULL_REQUEST_MAX_PULL_REQUESTS,
  matchLinkedThreadsToPullRequest,
  threadOnlyViewedPullRequest,
  threadOpenedPullRequestByPerson,
  threadUnlinkedPullRequest,
  type CheckoutProjectLinkedThreadFact,
} from "@octant/domain/code-project-pull-request-policy";
import { isRecognisedGithubHost } from "@octant/domain/github-remote-identity";
import type { PullRequestLinkRecord } from "@octant/domain/pull-request-identity-policy";
import { Schema } from "effect";
import type { CacheStatsRecorder } from "../cacheStatsProjection";
import type { Journal } from "../persistence/journal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { ProjectForgeHost } from "../github/projectForgeHost";
import { sameGithubProfile } from "../github/projectGithubAccounts";
import { parseConnectedGitHubRemotes, unconnectedRemotesHost } from "./connectedRepository";
import { mapConcurrentOrdered } from "./boundedReads";
import {
  remotesNameGitlab,
  type GitlabDetailRead,
  type GitlabOverlay,
  type GitlabProjectCandidate,
  type GitlabProjectMergeRequests,
  type GitlabProjectRepository,
} from "./gitlabProjectMergeRequests";
import type {
  CodeProjectPullRequestSnapshotStore,
  StoredCodeProjectPullRequestSnapshot,
} from "./codeProjectPullRequestSnapshotStore";
import {
  splitRepositoryName,
  type PullRequestLinkReader,
  type PullRequestLinkRecorder,
} from "./pullRequestLinkService";
import type {
  ForgeActivePullRequestListResult,
  ForgeActivePullRequestRow,
  ForgePullRequestMergeResult,
  ForgePullRequestReviewResult,
} from "./forgePullRequestPorts";

const isProjectId = Schema.is(ProjectIdSchema);
const decodeUtcTimestamp = Schema.decodeUnknownSync(UtcTimestampSchema);
const decodeRepositoryOwner = Schema.decodeUnknownSync(GithubRepositoryOwner);
const decodeRepositoryName = Schema.decodeUnknownSync(GithubRepositoryName);
const GITHUB_READ_CONCURRENCY = 4;
/**
 * How long a sidebar navigation tick may reuse the last board join. The
 * sidebar re-reads navigation every two seconds, and a fresh board snapshot
 * resolves every Project's Git remotes and replays each thread's operation
 * history; doing that on every tick would contend with the thread switching
 * the tick exists to keep cheap. A refresh or revocation drops the memo at
 * once, so the sidebar is never older than the board by more than this.
 */
const NAVIGATION_SNAPSHOT_MAX_AGE_MS = 10_000;

/**
 * How long one Project's Git remotes answer is reused across reads. Only a
 * Project without a connected repository is asked at all, and that answer
 * changes when its folder gains or loses a remote, not between two reads of
 * the board. Without this, every board, list, and detail read ran `git` under
 * a seatbelt for each such Project: an idle host with two of them spawned
 * five sandboxed git processes a second, each first walking the home folder
 * to build its profile.
 */
const REMOTES_MAX_AGE_MS = 60_000;
/**
 * How long a list or detail query may wait on glab to resolve a GitLab
 * Project it has never seen; glab's own reads stop after five seconds.
 */
const GITLAB_RESOLVE_DEADLINE_MS = 15_000;
/** How long a Project found unconnected answers so without its remotes being read again. */
const UNCONNECTED_MEMORY_MS = 30_000;

export interface CodeProjectPullRequestAuthorizedProject {
  readonly id: ProjectId;
  readonly name: string;
  readonly type: ThreadRoute;
  readonly lifecycle: "active" | "archived";
  /** How the Project came to be, where a person did not add it themselves. */
  readonly origin?: string | undefined;
  readonly binding?: { readonly canonicalRoot: string };
  readonly githubProfile?: GithubProfileRef | undefined;
  readonly connectedRepository?: ConnectedGitHubRepository | undefined;
}

export interface CodeProjectPullRequestProjectSource {
  onGithubProfileChanged?(
    listener: (projectId: ProjectId, profile: GithubProfileRef | undefined) => void,
  ): () => void;
  validatedCodeRoot?(projectId: ProjectId, signal: AbortSignal): Promise<string | undefined>;
  bootstrap(windowId: WindowId): Promise<{
    readonly active: ReadonlyArray<CodeProjectPullRequestAuthorizedProject>;
    readonly availability?: ReadonlyArray<Pick<ProjectAvailability, "projectId" | "status">>;
  }>;
}

export interface CodeProjectPullRequestRemoteSource {
  remotes(
    root: string,
    signal?: AbortSignal,
  ): Promise<
    | ReadonlyArray<{
        readonly name: string;
        readonly fetchUrl: string;
        readonly pushUrl: string;
        readonly credentialed?: boolean;
      }>
    | undefined
  >;
}

export interface CodeProjectPullRequestListPort {
  listActive(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly limit: number;
    },
    signal: AbortSignal,
  ): Promise<ForgeActivePullRequestListResult>;
  observeBaseRepository?(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
    },
    signal: AbortSignal,
  ): Promise<{ readonly nodeId: string; readonly repository?: string } | undefined>;
}

export interface CodeProjectPullRequestDetailPort {
  observeReviewByIdentity(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly maxDiffBytes: number;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestReviewResult>;
  /**
   * Confirms an issue's `ClosedEvent` closer is this exact pull request, when
   * the port supports the read; absent, closure candidates stay unrecorded.
   */
  observeIssueClosure?(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly issueNumber: number;
      readonly closerNumber: number;
    },
    signal: AbortSignal,
  ): Promise<{ readonly closedAt: string; readonly title: string } | undefined>;
  observeViewerLogin?(
    host: string,
    signal: AbortSignal,
    projectId?: ProjectId,
  ): Promise<string | undefined>;
}

export interface CodeProjectPullRequestMergePort {
  mergeByIdentity(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly method: CodeProjectPullRequestMergeMethod;
      /** The head commit the reviewer approved. */
      readonly headSha: string;
      readonly expectedBaseBranch?: string;
      readonly expectedPullRequestNodeId?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestMergeResult>;
  fastForwardMergeByIdentity?(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly headSha: string;
      readonly expectedBaseBranch?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestMergeResult>;
}

/**
 * Appends one merge attempt as its own single-event aggregate. Attempts are
 * independent facts, so none waits on another's version, and the local user
 * is the actor because only a local window reaches the merge route.
 */
export function journalPullRequestMerge(
  journal: Pick<Journal, "append">,
  record: CodeProjectPullRequestMergeRecorded,
  options: {
    readonly uuid: () => string;
    readonly clock: () => string;
    /**
     * Who asked, as the route resolved it from the authenticated principal: a
     * paired device's act is journaled as that device. Absent means the
     * person at this host.
     */
    readonly actor?: EventActor;
  },
): void {
  journal.append({
    aggregate: { aggregateType: "code-project-pull-request-merge", aggregateId: options.uuid() },
    expectedVersion: 0,
    events: [
      {
        eventId: options.uuid(),
        eventName: CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED,
        eventVersion: 1,
        correlationId: options.uuid(),
        actor: options.actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt: options.clock(),
        payload: record,
      },
    ],
  });
}

/**
 * Host-wide linked-thread facts, deliberately not window-scoped. The snapshot
 * cache is shared by every window and by background refreshes, so building it
 * from one window's visible threads let a refresh from a window with disjoint
 * Code-project visibility erase the other windows' linked (thread, pull
 * request) pairs until a window that could see them refreshed again.
 * Per-window authority stays where threads are read: boards and thread views
 * filter by their own window-visible thread lists before joining these rows.
 */
export interface CheckoutProjectLinkedThreadSource {
  list(): Promise<ReadonlyArray<CheckoutProjectLinkedThreadFact>>;
}

export type PullRequestSnapshotListener = (
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  freshRows: ReadonlyArray<CodeProjectPullRequestRow>,
) => void;

interface CachedSnapshot {
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly lastSuccessfulRefreshAt: UtcTimestamp;
  readonly repositoriesTruncated: boolean;
}

/** A Project's streak of reads that failed, and what they asked. Anything else waits for none of it. */
interface ReadWait {
  readonly asked: string;
  readonly backoff: CacheBackoff;
}

interface CachedDetail {
  readonly projectId: ProjectId;
  readonly detail: Extract<CodeProjectPullRequestDetail, { readonly state: "observed" }>;
  readonly lastSuccessfulRefreshAt: UtcTimestamp;
}

/** The read-only join input a Work, Code, or sidebar read composes summaries from. */
export interface BoardSnapshot {
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly freshness: CodeProjectPullRequestFreshness;
  readonly githubRevoked: boolean;
}

/**
 * What one background observation of a Project reported, as a value the
 * cadence can pace on. `unconnected` means there was nothing to observe;
 * `unauthorized` is the full stop that only an explicit signal clears.
 */
export type CodeProjectPullRequestCadenceObservation =
  | { readonly status: "fresh" }
  | { readonly status: "empty" }
  | { readonly status: "unconnected" }
  | {
      readonly status: "failed";
      readonly reason: CodeProjectPullRequestStaleReason;
      readonly retryAfter?: UtcTimestamp;
    }
  | { readonly status: "unauthorized" };

/** A row as it is now, or nothing where it is no longer listed. */
type RowEdit = (row: CodeProjectPullRequestRow) => CodeProjectPullRequestRow | undefined;

function editRows(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  edits: ReadonlyArray<RowEdit>,
): ReadonlyArray<CodeProjectPullRequestRow> {
  return edits.reduce((edited, edit) => edited.flatMap((row) => edit(row) ?? []), rows);
}

interface SnapshotReadOptions {
  /** Keep the merged and closed rows the snapshot already holds, unread. */
  readonly skipSettledKnownIdentities: boolean;
  /** Read only the Projects a person who opened the list would find old. */
  readonly onlyDue?: boolean;
}

/** Whether a cached pull request row is the thread's own delivery. */
type PullRequestDelivery = (
  row: Pick<
    CodeProjectPullRequestRow,
    "repositoryOwner" | "repositoryName" | "number" | "headBranch"
  >,
) => boolean;

interface ThreadPullRequestName {
  readonly host: string;
  readonly baseRepository: string;
  readonly number: number;
}

/**
 * Private Project-scoped pull-request snapshot. A refresh, the person's own or
 * the one a list they open asks for — or, for Projects that opted in, the
 * bounded background cadence driving `observeForCadence` — reconstructs the
 * bounded open, draft, merged, and closed history and stores the bounded list
 * cache outside the journal. Detail rows remain process-local; the journal
 * never sees either observation path.
 */
export class CodeProjectPullRequestService {
  readonly #projects: CodeProjectPullRequestProjectSource;
  readonly #admittedHosts: () => ReadonlySet<string>;
  readonly #admittedHostsRead: (() => Promise<void>) | undefined;
  readonly #remotes: CodeProjectPullRequestRemoteSource;
  readonly #list: CodeProjectPullRequestListPort;
  readonly #detail: CodeProjectPullRequestDetailPort;
  readonly #merge: CodeProjectPullRequestMergePort;
  readonly #recordDelivery: ((observation: ActivityDeliveryObserved) => void) | undefined;
  readonly #recordMerge:
    | ((record: CodeProjectPullRequestMergeRecorded, actor?: EventActor) => void)
    | undefined;
  readonly #requiredChecks:
    | ((
        request: {
          readonly projectId?: ProjectId;
          readonly host: string;
          readonly owner: string;
          readonly name: string;
          readonly number: number;
        },
        signal: AbortSignal,
      ) => Promise<RequiredChecksState>)
    | undefined;
  readonly #threads: CheckoutProjectLinkedThreadSource;
  readonly #clock: () => string;
  readonly #cacheStats: CacheStatsRecorder | undefined;
  readonly #snapshotStore: CodeProjectPullRequestSnapshotStore | undefined;
  readonly #pullRequestLinks:
    | (PullRequestLinkRecorder & Partial<PullRequestLinkReader>)
    | undefined;
  readonly #onSnapshotRefreshed: PullRequestSnapshotListener | undefined;
  readonly #gitlab: GitlabProjectMergeRequests | undefined;
  readonly #gitlabMergeOptions:
    | ((
        windowId: WindowId,
        target: CodeProjectPullRequestDetailQuery,
        headSha: string,
        signal: AbortSignal,
      ) => Promise<CodeProjectPullRequestDetailObserved["mergeOptions"]>)
    | undefined;
  #cache: CachedSnapshot | undefined;
  readonly #projectFreshness = new Map<string, CodeProjectPullRequestFreshness>();
  readonly #detailCache = new Map<string, CachedDetail>();
  #freshness: CodeProjectPullRequestFreshness = { status: "empty" };
  readonly #detailFreshness = new Map<string, CodeProjectPullRequestFreshness>();
  readonly #backgroundRefresh = new Map<string, CodeProjectPullRequestBackgroundRefreshState>();
  /** Repositories whose last list read failed; only an opened list waits them out. */
  readonly #githubWaits = new Map<ProjectId, ReadWait>();
  readonly #gitlabWaits = new Map<ProjectId, ReadWait>();
  /** Remotes GitHub did not say are one repository, and when an unasked read may ask again. */
  readonly #unmatchedRemotes = new Map<ProjectId, ReadWait>();
  /** What was resolved of Projects whose folder did not say its remotes when it was asked. */
  readonly #unreadable = new WeakSet<CodeProjectPullRequestConnection>();
  /** Projects with open pull requests the list had no room for when they were last read. */
  #cutProjects: ReadonlySet<string> = new Set<string>();
  /** Tail of the serialized refresh chain; see `#refreshCore`. */
  #refreshQueue: Promise<unknown> = Promise.resolve();
  /** Settles once every GitLab list read so far has; see `#readGitlab`. */
  #gitlabReads: Promise<unknown> = Promise.resolve();
  /** What settled while a refresh was reading, which its older answer must not undo. */
  #settledWhileReading: Array<RowEdit> | undefined;
  /**
   * Rows only a pull request's own page has read as merged or closed. The next list
   * asks once more, also after a restart, so that every Project on the repository
   * records what it closed.
   */
  readonly #settledByPage = new Set<string>();
  #githubRevoked = false;
  /**
   * Enterprise hosts whose `gh` login answered unauthorized on the last read.
   * Only that host's Projects go quiet; github.com and other hosts keep
   * refreshing. A later read that lists on the host clears it.
   */
  readonly #revokedHosts = new Set<string>();
  readonly #projectLogins = new Map<ProjectId, GithubProfileRef>();
  #profileRevision = 0;
  readonly #profileChangedAt = new Map<ProjectId, number>();
  readonly #revokedProjects = new Set<string>();
  /** A read spanning sign-out and sign-in must not publish the old viewer's results. */
  readonly #readGenerations = new Map<ProjectId, symbol>();
  /**
   * Each connected Project's repository host, as its remotes last resolved
   * it. Every forge request names it; a caller never does.
   */
  readonly #hostByProject = new Map<ProjectId, string>();
  /** The host each Project was last on, kept while its remotes name none. */
  readonly #lastHostByProject = new Map<ProjectId, string>();
  /**
   * Projects the last resolution found unconnected, with when and the host
   * their remotes name, so a switch tick does not re-read their remotes on
   * every fold.
   */
  readonly #unconnectedByProject = new Map<
    string,
    { readonly atMs: number; readonly host: ProjectRepositoryHost }
  >();
  /** Projects whose folder Octant made for a thread that was started without one. */
  readonly #scratchProjects = new Set<string>();
  // The server reads a Project's host for itself, not for any renderer window;
  // `bootstrap` does not branch on the window, so no window's authority is borrowed.
  readonly #hostReadWindowId = decodeWindowId(randomUUID());
  /**
   * The last board join handed to a navigation read, by window, with the
   * time it was computed. See `NAVIGATION_SNAPSHOT_MAX_AGE_MS`.
   */
  readonly #navigationSnapshots = new Map<
    string,
    { readonly computedAtMs: number; readonly snapshot: Promise<BoardSnapshot> }
  >();
  /** Each unconnected Project's remotes answer, by root. See `REMOTES_MAX_AGE_MS`. */
  readonly #remotesByRoot = new Map<
    string,
    {
      readonly computedAtMs: number;
      readonly remotes: ReturnType<CodeProjectPullRequestRemoteSource["remotes"]>;
    }
  >();
  /**
   * Covers a global revocation, including refreshes with no connected
   * repositories. Each Project has its own read generation for login changes.
   */
  #revocationGeneration = 0;

  constructor(options: {
    readonly projects: CodeProjectPullRequestProjectSource;
    /** The Enterprise hosts the person's `gh` is signed in to; see `GithubAdmittedHosts`. */
    readonly admittedHosts?: () => ReadonlySet<string>;
    /** Settles once the admitted hosts have been read at least once. */
    readonly admittedHostsRead?: () => Promise<void>;
    readonly remotes: CodeProjectPullRequestRemoteSource;
    readonly list: CodeProjectPullRequestListPort;
    readonly detail: CodeProjectPullRequestDetailPort;
    readonly merge?: CodeProjectPullRequestMergePort;
    /**
     * Reads the required checks of a pull request. A merge the person confirmed
     * (from a paired client, or as part of a stack) is refused unless they pass.
     */
    readonly requiredChecks?: (
      request: {
        readonly projectId?: ProjectId;
        readonly host: string;
        readonly owner: string;
        readonly name: string;
        readonly number: number;
      },
      signal: AbortSignal,
    ) => Promise<RequiredChecksState>;
    /**
     * Journals each merge attempt's outcome. The merge is a user-confirmed
     * mutation of the person's repository, so Octant keeps its own record of
     * which head was approved and how the attempt ended, beside GitHub's.
     */
    readonly recordMerge?: (
      record: CodeProjectPullRequestMergeRecorded,
      actor?: EventActor,
    ) => void;
    /**
     * Journals a confirmed forge delivery the journal's own observers proved:
     * a merged pull request, or an issue this pull request is confirmed to
     * have closed. Absent, observations are shown but not recorded.
     */
    readonly recordDelivery?: (observation: ActivityDeliveryObserved) => void;
    readonly threads: CheckoutProjectLinkedThreadSource;
    readonly clock?: () => string;
    readonly cacheStats?: CacheStatsRecorder;
    readonly snapshotStore?: CodeProjectPullRequestSnapshotStore;
    /**
     * Authoritative pull-request link identity registry. Owns canonical
     * pull-request identity, forge node IDs, and renamed repository display
     * fields across list, board, detail, switch, and merge readers.
     */
    readonly pullRequestLinks?: PullRequestLinkRecorder & Partial<PullRequestLinkReader>;
    /**
     * Observes every replacement of the row snapshot, however a refresh was
     * initiated. This is the seam that turns snapshot facts (for example a
     * linked pull request's checks turning red) into thread obligations
     * without the observer ever reaching GitHub itself.
     */
    readonly onSnapshotRefreshed?: PullRequestSnapshotListener;
    /**
     * GitLab's merge requests, read on their own path. They join a view only
     * for a client that asks for GitLab, after GitHub's rows are settled.
     */
    readonly gitlab?: GitlabProjectMergeRequests;
    /**
     * How the person may merge a GitLab merge request, read with each refresh
     * of its detail through the Project's own GitLab authority. Absent, the
     * detail offers no merge.
     */
    readonly gitlabMergeOptions?: (
      windowId: WindowId,
      target: CodeProjectPullRequestDetailQuery,
      headSha: string,
      signal: AbortSignal,
    ) => Promise<CodeProjectPullRequestDetailObserved["mergeOptions"]>;
  }) {
    this.#projects = options.projects;
    this.#remotes = options.remotes;
    this.#list = options.list;
    this.#detail = options.detail;
    this.#merge =
      options.merge ??
      ({
        mergeByIdentity: async () => ({ status: "unavailable", reason: "unavailable" }),
      } satisfies CodeProjectPullRequestMergePort);
    this.#requiredChecks = options.requiredChecks;
    this.#recordMerge = options.recordMerge;
    this.#recordDelivery = options.recordDelivery;
    this.#threads = options.threads;
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#cacheStats = options.cacheStats;
    this.#snapshotStore = options.snapshotStore;
    this.#pullRequestLinks = options.pullRequestLinks;
    this.#onSnapshotRefreshed = options.onSnapshotRefreshed;
    this.#gitlab = options.gitlab;
    this.#gitlabMergeOptions = options.gitlabMergeOptions;
    this.#admittedHosts = options.admittedHosts ?? (() => new Set());
    this.#admittedHostsRead = options.admittedHostsRead;
    const restored = this.#snapshotStore?.load();
    if (restored !== undefined) this.#restoreSnapshot(restored);
    this.#projects.onGithubProfileChanged?.((projectId, profile) => {
      this.#profileChangedAt.set(projectId, ++this.#profileRevision);
      this.#rememberLogin(projectId, profile);
    });
  }

  /**
   * The host of a connected Project's repository, as its remotes last
   * resolved it; github.com until a read has resolved the Project.
   */
  repositoryHost(projectId: ProjectId): string {
    return this.#hostByProject.get(projectId) ?? "github.com";
  }

  /** The host a read has resolved for this Project, or undefined before one has. */
  knownRepositoryHost(projectId: ProjectId): string | undefined {
    return this.#hostByProject.get(projectId);
  }

  /**
   * The host of a Project's repository for a forge call made outside a
   * window's read: a restart empties the remembered hosts, and an agent's or
   * watch's call that ran before any window read the Project would otherwise
   * name github.com for an Enterprise repository. A Project whose remotes name
   * no host but github.com (a fork with `origin` and `upstream`, or no remote
   * at all) is on github.com, as it always was. Undefined when its remotes name
   * another host that does not connect, or could not be read: the caller
   * answers unavailable rather than reaching github.com for a repository that
   * lives elsewhere.
   */
  async resolveRepositoryHost(projectId: ProjectId): Promise<string | undefined> {
    const resolved = await this.projectHost(projectId);
    if (resolved.status === "resolved") return resolved.host;
    return resolved.status === "none" ? "github.com" : undefined;
  }

  /**
   * Where a Project's repository lives: resolved to a host, by its connected
   * repository or by the one GitHub host all its remotes name; unresolved,
   * when its remotes name another host or could not be read; or none, when no
   * remote names any host but github.com.
   */
  async projectHost(projectId: ProjectId): Promise<ProjectRepositoryHost> {
    // An unconnected Project's placement is remembered for a while, then its
    // remotes are read again even though its host is recorded meanwhile.
    const unconnected = this.#unconnectedByProject.get(String(projectId));
    if (unconnected !== undefined) {
      if (Date.parse(this.#clock()) - unconnected.atMs < UNCONNECTED_MEMORY_MS) {
        return unconnected.host;
      }
    } else {
      const known = this.#hostByProject.get(projectId);
      if (known !== undefined) return { status: "resolved", host: known };
    }
    // After a restart the Enterprise hosts gh is signed in to are not read
    // yet; until they are, an Enterprise remote would not resolve at all.
    await this.#admittedHostsRead?.();
    await this.#resolveProjects(this.#hostReadWindowId, { projectId });
    const host = this.#hostByProject.get(projectId);
    if (host !== undefined) return { status: "resolved", host };
    return this.#unconnectedByProject.get(String(projectId))?.host ?? { status: "none" };
  }

  /**
   * A Project's connected repository as its remotes resolve now, or undefined
   * when the Project resolves to no GitHub repository on an admitted host.
   */
  async resolveRepository(
    projectId: ProjectId,
    options?: { readonly freshRemotes?: boolean },
  ): Promise<{ readonly host: string; readonly owner: string; readonly name: string } | undefined> {
    await this.#admittedHostsRead?.();
    const [connection] = await this.#resolveProjects(this.#hostReadWindowId, {
      projectId,
      ...options,
    });
    return connection?.kind === "connected"
      ? {
          host: connection.host ?? "github.com",
          owner: String(connection.repositoryOwner),
          name: String(connection.repositoryName),
        }
      : undefined;
  }

  /** The host a Project's issue, read and link calls use; see `ProjectForgeHost`. */
  async forgeHost(projectId: ProjectId): Promise<ProjectForgeHost> {
    const resolved = await this.projectHost(projectId);
    if (resolved.status === "resolved") return { status: "host", host: resolved.host };
    if (resolved.status === "none") return { status: "host", host: "github.com" };
    return { status: "signed-out" };
  }

  /**
   * Whether GitHub access is revoked, from local state alone: everywhere, or
   * on the given host when its login alone was signed out.
   */
  connectionRevoked(host?: string, projectId?: ProjectId): boolean {
    if (projectId !== undefined) return this.#revokedFor(projectId, host);
    return this.#githubRevoked || (host !== undefined && this.#revokedHosts.has(host));
  }

  /** Whether this Project's pull requests are quieted: everywhere, or on its host. */
  #revokedFor(projectId: ProjectId, host = this.repositoryHost(projectId)): boolean {
    return (
      this.#revokedProjects.has(String(projectId)) ||
      this.#githubRevoked ||
      (!this.#projectLogins.has(projectId) && this.#revokedHosts.has(host))
    );
  }

  #rememberLogin(projectId: ProjectId, profile: GithubProfileRef | undefined): void {
    if (sameGithubProfile(this.#projectLogins.get(projectId), profile)) return;
    if (profile) this.#projectLogins.set(projectId, profile);
    else this.#projectLogins.delete(projectId);
    this.#revokedProjects.delete(projectId);
    this.#forgetProject(projectId);
  }

  /** Keeps nothing GitHub said of the Project, nor anything that would hold its next read back. */
  #forgetProject(projectId: ProjectId): void {
    this.#dropProjectReads(projectId);
    this.#unmatchedRemotes.delete(projectId);
    this.#githubWaits.delete(projectId);
    for (const key of this.#projectFreshness.keys()) {
      if (projectOfFreshness(key) === projectId) this.#projectFreshness.delete(key);
    }
  }

  /**
   * Puts a Project on the host its remotes name, or on none. An owner and a name can be
   * the same on two hosts, so what was read of it on another one is not kept.
   */
  #placeProject(projectId: ProjectId, host: string | undefined): void {
    if (host === undefined) {
      this.#hostByProject.delete(projectId);
      return;
    }
    const moved = (this.#lastHostByProject.get(projectId) ?? host) !== host;
    this.#lastHostByProject.set(projectId, host);
    this.#hostByProject.set(projectId, host);
    if (!moved) return;
    this.#forgetProject(projectId);
    this.#persistSnapshot();
  }

  #readGeneration(projectId: ProjectId): symbol {
    const generation = this.#readGenerations.get(projectId) ?? Symbol();
    this.#readGenerations.set(projectId, generation);
    return generation;
  }

  #readCurrent(projectId: ProjectId): () => boolean {
    const generation = this.#readGeneration(projectId);
    const host = this.knownRepositoryHost(projectId);
    return () =>
      !this.#revokedFor(projectId) &&
      this.#readGenerations.get(projectId) === generation &&
      this.knownRepositoryHost(projectId) === host;
  }

  /**
   * github.com's login was found signed out outside a refresh. Projects on
   * other hosts keep their pull requests; with none, access is revoked. The
   * Projects' hosts are read first, since a restart leaves none remembered.
   */
  async revokeGithubDotCom(): Promise<void> {
    if (this.#hostByProject.size === 0) {
      await this.#resolveProjects(this.#hostReadWindowId).catch(() => undefined);
    }
    const hosts = new Set(this.#hostByProject.values());
    if (
      this.#projectLogins.size === 0 &&
      !Array.from(hosts).some((host) => host !== "github.com")
    ) {
      this.revokeGithub();
      return;
    }
    this.#revokeHost("github.com");
    this.#navigationSnapshots.clear();
    this.#snapshotStore?.clear();
  }

  #dropProjectReads(projectId: ProjectId): void {
    this.#readGenerations.delete(projectId);
    this.#navigationSnapshots.clear();
    for (const [key, value] of this.#detailCache) {
      if (String(value.projectId) !== projectId) continue;
      this.#detailCache.delete(key);
      this.#detailFreshness.delete(key);
    }
    if (this.#cache)
      this.#cache = {
        ...this.#cache,
        rows: this.#cache.rows.filter((row) => String(row.projectId) !== projectId),
      };
  }

  #revokeHost(host: string): void {
    if (this.#revokedHosts.has(host)) return;
    this.#revokedHosts.add(host);
    // What is held of a Project whose host nobody has read since the start may be
    // this host's too, and no later sign-out would find it.
    for (const id of new Set([...this.#hostByProject.keys(), ...this.#heldProjects()])) {
      if ((this.#hostByProject.get(id) ?? host) !== host || this.#projectLogins.has(id)) continue;
      this.#forgetProject(id);
    }
  }

  /**
   * The Projects anything is held of: a pull request, only when its list was last
   * read, or a read that is still on its way.
   */
  #heldProjects(): ReadonlySet<ProjectId> {
    const read = [...(this.#cache?.rows ?? []), ...this.#detailCache.values()];
    return new Set([
      ...this.#readGenerations.keys(),
      ...read.map(({ projectId }) => projectId),
      ...[...this.#projectFreshness.keys()].map(projectOfFreshness).filter(isProjectId),
    ]);
  }

  /**
   * A Project that left the list, or is on a host `gh` signs in to no longer, as when
   * an Enterprise host is signed out, is on GitHub no longer. No list would say so,
   * because only a Project connected to a repository is read.
   */
  #forgetProjectsOffGithub(projects: ReadonlyArray<CodeProjectPullRequestConnection>): void {
    const admitted = this.#admittedHosts();
    const onGithub = new Set(
      projects
        .filter((project) => {
          const host = this.#hostByProject.get(project.projectId);
          // That it names no host is only known of a folder that could be read.
          if (host === undefined) return this.#unreadable.has(project);
          return (
            host === "github.com" ||
            admitted.has(host) ||
            this.#projectLogins.has(project.projectId)
          );
        })
        .map(({ projectId }) => projectId),
    );
    const left = [...this.#heldProjects()].filter((projectId) => !onGithub.has(projectId));
    for (const projectId of left) this.#forgetProject(projectId);
    if (left.length > 0) this.#persistSnapshot();
  }

  #signedOut(project: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>): void {
    const ownLogin = this.#projectLogins.has(project.projectId);
    if (ownLogin) {
      this.#revokedProjects.add(project.projectId);
      this.#forgetProject(project.projectId);
    } else {
      this.#revokeHost(this.repositoryHost(project.projectId));
    }
    this.#markProjectStale(project, ownLogin ? "github-signed-out" : "disconnected", undefined);
  }

  revokeGithub(): void {
    this.#githubRevoked = true;
    this.#readGenerations.clear();
    this.#revocationGeneration += 1;
    this.#cache = undefined;
    this.#cutProjects = new Set();
    this.#projectFreshness.clear();
    this.#githubWaits.clear();
    this.#unmatchedRemotes.clear();
    this.#navigationSnapshots.clear();
    this.#detailCache.clear();
    this.#detailFreshness.clear();
    this.#freshness = { status: "stale", staleReason: "disconnected" };
    this.#snapshotStore?.clear();
  }

  /**
   * The cadence reports its per-Project state here so the list view can show
   * why cards are or are not moving. State flows one way — cadence into
   * service — and is never journaled.
   */
  recordBackgroundRefreshState(state: CodeProjectPullRequestBackgroundRefreshState): void {
    this.#backgroundRefresh.set(String(state.projectId), state);
  }

  async query(
    windowId: WindowId,
    query: CodeProjectPullRequestQuery,
  ): Promise<CodeProjectPullRequestView> {
    const [projects, threads] = await Promise.all([
      this.#resolveProjects(windowId),
      query.threadId === undefined ? undefined : this.#threads.list(),
    ]);
    this.#observeListRead();
    const board = threads === undefined ? undefined : this.#boardSnapshot(projects, threads);
    const rows =
      query.threadId !== undefined && board !== undefined
        ? openRowsForThread(board.rows, query.threadId)
        : this.#authorizedActiveRows(projects);
    const view = this.#cachedView({
      query: githubQuery(query),
      projects,
      rows,
      freshness: board?.freshness ?? this.#queryFreshness(),
    });
    const gitlab = this.#gitlabFor(query.forges);
    if (gitlab === undefined) return this.#withoutUnconnectedScratch(view);
    const overlay = await gitlab.overlay(
      await this.#gitlabCandidates(windowId, projects),
      AbortSignal.timeout(GITLAB_RESOLVE_DEADLINE_MS),
    );
    return this.#withoutUnconnectedScratch(
      this.#withGitlab(
        view,
        query.threadId === undefined
          ? overlay
          : { ...overlay, rows: openRowsForThread(overlay.rows, query.threadId) },
      ),
    );
  }

  /**
   * A folder Octant made for a thread without a Project is not one a person
   * chose, so a list never names it as missing a remote: not when its remotes
   * could not be read, nor when they name neither GitHub nor GitLab.
   */
  #withoutUnconnectedScratch(view: CodeProjectPullRequestView): CodeProjectPullRequestView {
    const unlisted = new Set(
      view.projects
        .filter(
          (project) =>
            project.kind === "unconnected" &&
            project.signedOut === undefined &&
            this.#scratchProjects.has(String(project.projectId)),
        )
        .map((project) => String(project.projectId)),
    );
    if (unlisted.size === 0) return view;
    return {
      ...view,
      projects: view.projects.filter((project) => !unlisted.has(String(project.projectId))),
      ...(view.projectFreshness === undefined
        ? {}
        : {
            projectFreshness: view.projectFreshness.filter(
              (entry) => !unlisted.has(String(entry.projectId)),
            ),
          }),
    };
  }

  /**
   * Read-only board join snapshot. Never reaches GitHub; it combines the
   * private refresh cache with bounded exact identities recovered by the
   * thread source from the operation journal.
   */
  async boardSnapshot(windowId: WindowId): Promise<BoardSnapshot> {
    const projects = await this.#resolveProjects(windowId);
    // Neither cached rows nor journal links can contribute to a board
    // without a connected repository. Avoid reading every thread in that case.
    const threads = projects.some((project) => project.kind === "connected")
      ? await this.#threads.list()
      : [];
    this.#observeListRead();
    return this.#boardSnapshot(projects, threads);
  }

  #boardSnapshot(
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
    threads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
  ): BoardSnapshot {
    const cachedRows = this.#authorizedRows(projects);
    // Cached rows carry the linked threads of their last refresh. The journal
    // decides what holds now: a person's unlink since then holds at once, and
    // a thread that wrote to the pull request since then no longer only read
    // it, without waiting for the next refresh.
    const factById = new Map(threads.map((thread) => [thread.threadId, thread] as const));
    const rows = this.#boundRows(
      this.#mergeRows(
        cachedRows,
        this.#boundRows(this.#knownRows(projects, threads), threadRowsFirst),
      ),
      threadRowsFirst,
    ).map((row) => {
      const pullRequest = {
        repository: { owner: row.repositoryOwner, name: row.repositoryName },
        number: row.number,
        headBranch: row.headBranch,
      };
      const linkedThreads = row.linkedThreads.flatMap((linked) => {
        const fact = factById.get(String(linked.threadId));
        if (fact === undefined) return [linked];
        if (this.#unlinkedFrom(fact, row.projectId, pullRequest)) return [];
        return [this.#linkedThread(fact, row.projectId, pullRequest)];
      });
      const unchanged =
        linkedThreads.length === row.linkedThreads.length &&
        linkedThreads.every(
          (linked, index) =>
            linked.viewedOnly === row.linkedThreads[index]?.viewedOnly &&
            linked.openedByPerson?.checkoutId ===
              row.linkedThreads[index]?.openedByPerson?.checkoutId &&
            linked.title === row.linkedThreads[index]?.title,
        );
      return unchanged ? row : { ...row, linkedThreads };
    });
    const freshness = this.#queryFreshness();
    const boardFreshness =
      rows.some((row) => row.state === "unknown") && freshness.status !== "stale"
        ? {
            status: "stale" as const,
            ...(freshness.lastSuccessfulRefreshAt === undefined
              ? {}
              : { lastSuccessfulRefreshAt: freshness.lastSuccessfulRefreshAt }),
          }
        : freshness;
    return {
      rows: this.#githubRevoked ? [] : rows.filter((row) => !this.#revokedFor(row.projectId)),
      freshness: boardFreshness,
      githubRevoked: this.#githubRevoked,
    };
  }

  /** A cache-only merge or closure can settle a thread even without a journaled PR. */
  cachedSettleThreadIds(): ReadonlyArray<ThreadId> {
    if (this.#githubRevoked || this.#cache === undefined) return [];
    return this.#cache.rows.flatMap((row) =>
      this.#hostByProject.has(row.projectId) && (row.state === "merged" || row.state === "closed")
        ? row.linkedThreads.map((thread) => thread.threadId)
        : [],
    );
  }

  /**
   * The merged pull requests the refresh cache links to one thread, read by
   * the host's own put-away pass, which acts on its own threads and has no
   * window. Never reaches GitHub, and returns nothing while GitHub access is
   * revoked. The background refresh keeps merged rows for each thread's known
   * pull requests, so a merge made outside Octant shows here even though the
   * thread's own operation history still holds the open state it last saw.
   */
  mergedPullRequestsForThread(
    threadId: string,
    /**
     * Whether a merged row is the thread's own delivery. A thread is also
     * linked to pull requests its tool calls only reviewed or commented on,
     * and merging one of those does not deliver the thread.
     */
    delivers: PullRequestDelivery,
  ): ReadonlyArray<ThreadPullRequestName> {
    return this.#pullRequestsForThread(threadId, "merged", delivers);
  }

  /**
   * The pull requests the refresh cache shows closed without merging as one
   * thread's own delivery, for the closed settle rule. The refresh keeps a
   * thread's closed rows the way it keeps merged ones.
   */
  closedPullRequestsForThread(
    threadId: string,
    delivers: PullRequestDelivery,
  ): ReadonlyArray<ThreadPullRequestName> {
    return this.#pullRequestsForThread(threadId, "closed", delivers);
  }

  /** The open pull requests the cache shows as one thread's own delivery. */
  openPullRequestsForThread(
    threadId: string,
    delivers: PullRequestDelivery,
  ): ReadonlyArray<ThreadPullRequestName> {
    return this.#pullRequestsForThread(threadId, "open", delivers);
  }

  #pullRequestsForThread(
    threadId: string,
    state: "open" | "merged" | "closed",
    delivers: PullRequestDelivery,
  ): ReadonlyArray<ThreadPullRequestName> {
    if (this.#githubRevoked || this.#cache === undefined) return [];
    return this.#cache.rows
      .filter(
        (row) =>
          row.state === state &&
          row.linkedThreads.some((thread) => String(thread.threadId) === threadId) &&
          delivers(row),
      )
      .map((row) => this.#canonicalizeRow(row))
      .flatMap((row) => {
        // A row whose Project no longer resolves has no host to link to.
        const host = this.#hostByProject.get(row.projectId);
        return host === undefined
          ? []
          : [
              {
                host,
                baseRepository: `${row.repositoryOwner}/${row.repositoryName}`,
                number: row.number,
              },
            ];
      });
  }

  /**
   * Synchronous read of the latest cached remote GitHub observation for one PR
   * target (remote `headRefOid` and checks observed in the same list read).
   * Returns `undefined` when uncached or revoked, never substituting local Git HEAD.
   */
  cachedPullRequestForTarget(
    projectId: ProjectId,
    repositoryOwner: string,
    repositoryName: string,
    number: number,
  ):
    | {
        readonly repositoryOwner: string;
        readonly repositoryName: string;
        readonly number: number;
        readonly state: "open" | "draft" | "merged" | "closed";
        readonly checks?: "passing" | "pending" | "failing" | "unknown";
        readonly headSha?: string;
        readonly checksHeadSha?: string;
      }
    | undefined {
    if (this.#githubRevoked || this.#cache === undefined) return undefined;
    const match = this.#cache.rows.find(
      (row) =>
        row.forge === undefined &&
        String(row.projectId) === String(projectId) &&
        row.repositoryOwner.toLowerCase() === repositoryOwner.toLowerCase() &&
        row.repositoryName.toLowerCase() === repositoryName.toLowerCase() &&
        row.number === number,
    );
    if (match === undefined) return undefined;
    const row = this.#canonicalizeRow(match);
    if (row.state === "unknown") return undefined;
    const state: "open" | "draft" | "merged" | "closed" =
      row.state === "open" && row.draft ? "draft" : row.state;
    const checks: "passing" | "pending" | "failing" | "unknown" = row.checks;
    const headSha = row.headSha;
    const checksHeadSha = headSha !== undefined && checks !== "unknown" ? headSha : undefined;
    return {
      repositoryOwner: row.repositoryOwner,
      repositoryName: row.repositoryName,
      number: row.number,
      state,
      checks,
      ...(headSha === undefined ? {} : { headSha }),
      ...(checksHeadSha === undefined ? {} : { checksHeadSha }),
    };
  }

  /**
   * Like `mergedPullRequestsForThread`, also returning the PR's head branch,
   * recorded head commit SHA, and fork flag so worktree cleanup can verify
   * delivery by commit identity for squash/rebase-merged pull requests without
   * touching GitHub.
   */
  mergedPullRequestRecordsForThread(
    threadId: string,
    delivers: (
      row: Pick<
        CodeProjectPullRequestRow,
        "repositoryOwner" | "repositoryName" | "number" | "headBranch"
      >,
    ) => boolean,
  ): ReadonlyArray<{
    readonly baseRepository: string;
    readonly number: number;
    readonly headBranch: string;
    readonly headSha?: string;
    readonly crossRepository: boolean;
  }> {
    if (this.#githubRevoked || this.#cache === undefined) return [];
    return this.#cache.rows
      .filter(
        (row) =>
          row.state === "merged" &&
          this.#hostByProject.has(row.projectId) &&
          row.linkedThreads.some((thread) => String(thread.threadId) === threadId) &&
          delivers(row),
      )
      .map((row) => this.#canonicalizeRow(row))
      .map((row) => ({
        baseRepository: `${row.repositoryOwner}/${row.repositoryName}`,
        number: row.number,
        headBranch: row.headBranch,
        ...(row.headSha === undefined ? {} : { headSha: row.headSha }),
        crossRepository: row.crossRepository === true,
      }));
  }

  /**
   * The board join for a sidebar navigation read. Same rows and authority as
   * `boardSnapshot`, reused for a bounded time so the two-second navigation
   * tick does not pay the full join each time. A snapshot that failed to
   * compute is not memoized: the next tick tries again.
   */
  navigationSnapshot(windowId: WindowId): Promise<BoardSnapshot> {
    const key = String(windowId);
    const nowMs = Date.parse(this.#clock());
    const memo = this.#navigationSnapshots.get(key);
    if (memo !== undefined && nowMs - memo.computedAtMs < NAVIGATION_SNAPSHOT_MAX_AGE_MS) {
      return memo.snapshot;
    }
    const snapshot = this.boardSnapshot(windowId);
    this.#navigationSnapshots.set(key, { computedAtMs: nowMs, snapshot });
    snapshot.catch(() => {
      if (this.#navigationSnapshots.get(key)?.snapshot === snapshot) {
        this.#navigationSnapshots.delete(key);
      }
    });
    return snapshot;
  }

  async queryDetail(
    windowId: WindowId,
    query: CodeProjectPullRequestDetailQuery,
  ): Promise<CodeProjectPullRequestDetailView> {
    if (query.forge === "gitlab") {
      return this.#gitlabDetail(windowId, query, undefined);
    }
    const projects = await this.#resolveProjects(windowId, { projectId: query.projectId });
    const authorized = this.#authorizedConnection(projects, query);
    if (authorized === undefined) {
      return this.#detailView({
        query,
        detail: { state: "empty" },
        freshness: { status: "empty" },
        linkedThreads: [],
      });
    }
    if (this.#revokedFor(query.projectId)) return this.#disconnectedDetail(query);
    const key = this.#detailCacheKey(query);
    const cached = this.#detailCache.get(key) ?? this.#detailCache.get(detailKey(query));
    if (cached === undefined) {
      this.#cacheStats?.recordMiss("pull-request-detail");
      return this.#detailView({
        query,
        detail: { state: "empty" },
        freshness: this.#detailFreshness.get(key) ??
          this.#detailFreshness.get(detailKey(query)) ?? { status: "empty" },
        linkedThreads: [],
      });
    }
    this.#cacheStats?.recordHit("pull-request-detail");
    const current = this.#readCurrent(query.projectId);
    const threads = await this.#threads.list();
    if (!current()) return this.#disconnectedDetail(query);
    return this.#detailView({
      query,
      detail: cached.detail,
      freshness: this.#detailQueryFreshness(query),
      linkedThreads: this.#linkedThreads(authorized, cached.detail, threads),
    });
  }

  async refreshDetail(
    windowId: WindowId,
    command: CodeProjectPullRequestDetailRefreshCommand,
    signal: AbortSignal,
  ): Promise<CodeProjectPullRequestDetailView> {
    if (command.forge === "gitlab") {
      return this.#gitlabDetail(windowId, command, signal);
    }
    // Reuse remembered remotes for the target Project on open rather than
    // clearing and re-reading every Project's Git remotes. Only invalidate the
    // target Project's remote if the remembered mapping fails authorization
    // (for example after the checkout's remote changed).
    let projects = await this.#resolveProjects(windowId, {
      projectId: command.projectId,
      forgeLookup: "at-once",
      signal,
    });
    let authorized = this.#authorizedConnection(projects, command);
    if (authorized === undefined && !this.#githubRevoked) {
      await this.#forgetProjectRemotes(windowId, command.projectId);
      projects = await this.#resolveProjects(windowId, {
        projectId: command.projectId,
        forgeLookup: "at-once",
        signal,
      });
      authorized = this.#authorizedConnection(projects, command);
    }
    if (authorized === undefined || this.#revokedFor(command.projectId)) {
      return this.queryDetail(windowId, command);
    }

    const current = this.#readCurrent(command.projectId);
    const canonical = this.#canonicalTarget(authorized, command);
    const observed = await this.#detail.observeReviewByIdentity(
      {
        projectId: canonical.projectId,
        host: this.repositoryHost(canonical.projectId),
        owner: canonical.repositoryOwner,
        name: canonical.repositoryName,
        number: command.number,
        maxDiffBytes: MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES,
      },
      signal,
    );
    if (!current()) return this.#disconnectedDetail(command);
    if (observed.status === "unauthorized") {
      this.#cacheStats?.recordRefreshFailed("pull-request-detail");
      this.#signedOut(authorized);
      // A restart before the next successful list must not restore its rows.
      this.#persistSnapshot();
      return this.#disconnectedDetail(command);
    }
    if (observed.status !== "observed" || observed.freshness !== "fresh" || observed.ambiguous) {
      this.#cacheStats?.recordRefreshFailed("pull-request-detail");
      return this.#staleDetailView({
        query: command,
        authorized,
        reason: "refresh-failed",
      });
    }

    const detail = this.#observedDetail(observed);
    const now = decodeUtcTimestamp(this.#clock());
    const threads = await this.#threads.list();
    if (!current()) return this.#disconnectedDetail(command);
    const initialLinkedThreads = this.#linkedThreads(
      authorized,
      detail,
      threads,
      observed.pullRequest.pullRequestNodeId === undefined
        ? undefined
        : { pullRequestNodeId: observed.pullRequest.pullRequestNodeId },
    );
    const recordedLink = await this.#recordObservedLink(
      authorized,
      observed,
      initialLinkedThreads,
      threads,
      signal,
    );
    if (!current()) return this.#disconnectedDetail(command);
    const linkedThreads = this.#linkedThreads(authorized, detail, threads, {
      ...(observed.pullRequest.pullRequestNodeId === undefined
        ? {}
        : { pullRequestNodeId: observed.pullRequest.pullRequestNodeId }),
      ...(recordedLink === undefined ? {} : { recordedLink }),
    });
    await this.#recordObservedDelivery(authorized, observed, linkedThreads, signal);
    if (!current()) return this.#disconnectedDetail(command);
    this.#cacheStats?.recordRefreshSucceeded("pull-request-detail");
    const key = this.#detailCacheKey(command, recordedLink);
    this.#detailCache.set(key, {
      projectId: command.projectId,
      detail,
      lastSuccessfulRefreshAt: now,
    });
    this.#detailFreshness.set(key, { status: "fresh", lastSuccessfulRefreshAt: now });
    const settled = this.#rowFromObserved(authorized, observed, threads, now, recordedLink);
    if (!signal.aborted && (settled.state === "merged" || settled.state === "closed")) {
      const { linkId: _linkId, ...facts } = settled;
      this.#settleRows(settled, (row) => {
        const next =
          row.projectId === settled.projectId
            ? settled
            : {
                ...facts,
                projectId: row.projectId,
                projectName: row.projectName,
                linkedThreads: row.linkedThreads,
                ...(row.linkId === undefined ? {} : { linkId: row.linkId }),
              };
        if (row.state !== next.state) this.#settledByPage.add(this.#rowIdentityKey(next));
        return next;
      });
    }
    return this.#detailView({
      query: command,
      detail,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: now },
      linkedThreads,
    });
  }

  /**
   * One pull request was merged or closed since the list was read. Its rows
   * follow at once, in every Project on its repository and on disk, so neither
   * the list nor a restart goes on showing it open.
   */
  #settleRows(
    target: {
      readonly projectId: ProjectId;
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly number: number;
    },
    settle: RowEdit,
  ): void {
    const host = this.repositoryHost(target.projectId);
    const edit: RowEdit = (row) =>
      row.number === target.number &&
      this.repositoryHost(row.projectId) === host &&
      this.#areSameRepository(
        row.projectId,
        { owner: row.repositoryOwner, name: row.repositoryName },
        { owner: target.repositoryOwner, name: target.repositoryName },
      )
        ? settle(row)
        : row;
    this.#settledWhileReading?.push(edit);
    this.#navigationSnapshots.clear();
    if (this.#cache === undefined) return;
    this.#cache = { ...this.#cache, rows: editRows(this.#cache.rows, [edit]) };
    try {
      this.#persistSnapshot();
    } catch {
      // GitHub's answer stands. The next refresh writes the file.
    }
  }

  /**
   * Returns the last observed GitHub author login for this pull request from
   * host-local caches, or `undefined` when unobserved, revoked, or unknown.
   */
  observedAuthor(target: CodeProjectPullRequestDetailQuery): string | undefined {
    if (this.#revokedFor(target.projectId) || !this.#hostByProject.has(target.projectId))
      return undefined;
    const link = this.#resolveLink(target);
    const cached =
      this.#detailCache.get(this.#detailCacheKey(target, link))?.detail ??
      this.#detailCache.get(detailKey(target))?.detail;
    const detailAuthor = cached?.author.trim();
    if (
      detailAuthor !== undefined &&
      detailAuthor.length > 0 &&
      detailAuthor !== "Unknown author"
    ) {
      return detailAuthor;
    }
    const targetRowKey = this.#targetIdentityKey(target, link);
    const row = this.#cache?.rows.find((entry) => this.#rowIdentityKey(entry) === targetRowKey);
    const rowAuthor = row?.author.trim();
    if (rowAuthor !== undefined && rowAuthor.length > 0 && rowAuthor !== "Unknown author") {
      return rowAuthor;
    }
    return undefined;
  }

  /**
   * Reads the signed-in GitHub viewer login through the pull-request port,
   * failing closed to `undefined` when GitHub is revoked, aborted, or unreadable.
   */
  async observeViewerLogin(projectId: ProjectId, signal: AbortSignal): Promise<string | undefined> {
    if (this.#detail.observeViewerLogin === undefined || signal.aborted) return undefined;
    const host = this.#hostByProject.get(projectId);
    if (host === undefined || this.#revokedFor(projectId)) return undefined;
    const current = this.#readCurrent(projectId);
    try {
      const login = await this.#detail.observeViewerLogin(host, signal, projectId);
      // The host's own sign-out, seen by a refresh while this read flew, ends
      // it too, even when a sign-in after it already cleared the revocation;
      // so does the Project's remote moving to another host meanwhile.
      if (!current() || signal.aborted) {
        return undefined;
      }
      const trimmed = login?.trim();
      return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
    } catch {
      return undefined;
    }
  }

  /** The lists join a person's link or unlink at their next read, not when the memo runs out. */
  threadLinksChanged(): void {
    this.#navigationSnapshots.clear();
  }

  /**
   * Why a thread of this Project cannot have this pull request linked, in a
   * sentence for the person, or nothing when it can. A signed-out host is no
   * reason: the link holds and shows its number until it can be read.
   */
  async linkRefusal(
    windowId: WindowId,
    target: CodeProjectPullRequestDetailQuery,
  ): Promise<string | undefined> {
    const projects = await this.#resolveProjects(windowId, { projectId: target.projectId });
    if (this.#authorizedConnection(projects, target) !== undefined) return undefined;
    const project = projects.find((entry) => entry.projectId === target.projectId);
    return project?.kind === "connected"
      ? `This thread's Project reads pull requests from ${project.repositoryOwner}/${project.repositoryName} only.`
      : "This thread's Project has no GitHub repository Octant can read pull requests from.";
  }

  /**
   * Whether this window may act on one pull request, and which checkout threads
   * are linked to it. The pull-request switches ask before every effect, with
   * the same Project-to-repository check the merge makes.
   */
  async authorizePullRequest(
    windowId: WindowId,
    target: CodeProjectPullRequestDetailQuery,
    freshSignal?: AbortSignal,
  ): Promise<
    | {
        readonly status: "authorized";
        /** The Project's repository host, resolved from its remotes. */
        readonly host: string;
        readonly linkedThreadIds: ReadonlyArray<string>;
        readonly canonicalTarget?: CodeProjectPullRequestSwitchTarget;
        readonly pullRequestNodeId?: string;
      }
    | { readonly status: "not-authorized" }
    | { readonly status: "disconnected" }
  > {
    const projects = await this.#resolveProjects(windowId, {
      projectId: target.projectId,
      ...(freshSignal && { freshRemotes: true, signal: freshSignal }),
    });
    const authorized = this.#authorizedConnection(projects, target);
    if (authorized === undefined) return { status: "not-authorized" };
    const host = authorized.host ?? "github.com";
    if (this.#revokedFor(target.projectId)) {
      return { status: "disconnected" };
    }
    const link = this.#resolveLink({
      projectId: target.projectId,
      repositoryOwner: target.repositoryOwner,
      repositoryName: target.repositoryName,
      number: target.number,
    });
    const canonicalTarget = this.#canonicalTarget(authorized, target, link);
    const cached =
      this.#detailCache.get(this.#detailCacheKey(target, link))?.detail ??
      this.#detailCache.get(detailKey(target))?.detail;
    const targetRowKey = this.#targetIdentityKey(target, link);
    const row = this.#cache?.rows.find((entry) => this.#rowIdentityKey(entry) === targetRowKey);
    const threads = await this.#threads.list();
    const linked = this.#matchThreads(
      authorized,
      {
        owner: canonicalTarget.repositoryOwner,
        name: canonicalTarget.repositoryName,
        number: target.number,
        headBranch: cached?.headBranch ?? row?.headBranch ?? link?.headBranch ?? "",
        title: cached?.title ?? row?.title ?? "",
        ...(link?.pullRequestNodeId === undefined
          ? {}
          : { pullRequestNodeId: link.pullRequestNodeId }),
        ...(link === undefined ? {} : { recordedLink: link }),
      },
      threads,
    );
    const factById = new Map(threads.map((thread) => [thread.threadId, thread] as const));
    const linkedThreadIds = uniqueStrings([
      // A recorded link's threads, less any a person unlinked from it.
      ...(link?.threadIds
        .map((id) => String(id))
        .filter((id) => {
          const fact = factById.get(id);
          return (
            fact === undefined ||
            !this.#unlinkedFrom(fact, target.projectId, {
              repository: {
                owner: canonicalTarget.repositoryOwner,
                name: canonicalTarget.repositoryName,
              },
              number: target.number,
            })
          );
        }) ?? []),
      ...linked.map((thread) => String(thread.threadId)),
    ]);
    return {
      status: "authorized",
      host,
      linkedThreadIds,
      canonicalTarget,
      ...(link?.pullRequestNodeId === undefined
        ? {}
        : { pullRequestNodeId: link.pullRequestNodeId }),
    };
  }

  /**
   * The pull requests this window can see that are linked to one checkout thread
   * and not known to be merged or closed: the board's own join, so the thread
   * watches the pull request its card shows. Never reaches GitHub.
   */
  async linkedPullRequests(
    windowId: WindowId,
    threadId: ThreadId,
  ): Promise<ReadonlyArray<CodeProjectPullRequestSwitchTarget>> {
    const snapshot = await this.boardSnapshot(windowId);
    return openRowsForThread(snapshot.rows, threadId).map((row) => ({
      projectId: row.projectId,
      repositoryOwner: row.repositoryOwner,
      repositoryName: row.repositoryName,
      number: row.number,
    }));
  }

  async linkedSwitchTargets(
    windowId: WindowId,
    threadId: ThreadId,
  ): Promise<ReadonlyArray<CodeProjectPullRequestForgeTarget>> {
    const targets = this.#gitlab?.linkedSwitchTargets(threadId);
    if (!targets || !this.#gitlab) return this.linkedPullRequests(windowId, threadId);
    const first = targets[0];
    if (!first || targets.length < 2) return targets;
    const candidate = await this.#currentGitlabCandidate(windowId, first.projectId);
    if (!candidate || candidate === "unavailable") return targets;
    return this.#gitlab.openSwitchTargets(
      candidate,
      targets,
      AbortSignal.timeout(GITLAB_RESOLVE_DEADLINE_MS),
    );
  }

  async authorizeGitlabSwitch(
    windowId: WindowId,
    target: CodeProjectPullRequestForgeTarget,
    signal: AbortSignal,
  ) {
    if (!this.#gitlab?.effective) return { status: "disconnected" } as const;
    const candidate = await this.#currentGitlabCandidate(windowId, target.projectId, signal);
    if (candidate === "unavailable") return { status: "disconnected" } as const;
    if (!candidate) return { status: "not-authorized" } as const;
    return this.#gitlab.authorizeSwitch(candidate, target, signal);
  }

  async #currentGitlabCandidate(
    windowId: WindowId,
    projectId: ProjectId,
    signal = AbortSignal.timeout(GITLAB_RESOLVE_DEADLINE_MS),
  ): Promise<GitlabProjectCandidate | "unavailable" | undefined> {
    if (signal.aborted) return "unavailable";
    const { active, availability } = await this.#projects.bootstrap(windowId);
    if (signal.aborted) return "unavailable";
    const project = active.find((entry) => String(entry.id) === String(projectId));
    if (
      availability?.some(
        (entry) => entry.projectId === projectId && entry.status !== "available",
      ) ||
      !project ||
      project.type !== THREAD_ROUTE.checkout ||
      project.connectedRepository !== undefined ||
      !project.binding
    )
      return undefined;
    // The bootstrap can predate a checkout replacement. Even identical
    // remotes cannot authorize a different root at the same path.
    const root = await this.#projects.validatedCodeRoot?.(project.id, signal);
    if (signal.aborted) return "unavailable";
    if (root !== project.binding.canonicalRoot) return undefined;
    const remotes = await this.#remotes.remotes(root, signal).catch(() => undefined);
    if (signal.aborted || !remotes) return "unavailable";
    if (parseConnectedGitHubRemotes(remotes, this.#admittedHosts())?.length) return undefined;
    return { projectId: project.id, projectName: listedName(project), remotes };
  }

  async merge(
    windowId: WindowId,
    command: CodeProjectPullRequestMergeCommand,
    signal: AbortSignal,
    caller: "local-window" | "remote-device" = "local-window",
    // Who the journal names. A device the host's own person paired is judged
    // as a local window is, so `caller` alone does not tell the two apart.
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestMergeOutcome> {
    const projects = await this.#resolveProjects(windowId, { projectId: command.projectId });
    const authorized = this.#authorizedConnection(projects, command);
    const link =
      authorized === undefined
        ? undefined
        : this.#resolveLink({
            projectId: command.projectId,
            repositoryOwner: command.repositoryOwner,
            repositoryName: command.repositoryName,
            number: command.number,
          });
    const canonical =
      authorized === undefined ? command : this.#canonicalTarget(authorized, command, link);
    const record = (result: CodeProjectPullRequestMergeRecorded["result"]) =>
      this.#recordMerge?.(
        {
          projectId: command.projectId,
          ...enterpriseHost(this.repositoryHost(command.projectId)),
          repositoryOwner: canonical.repositoryOwner,
          repositoryName: canonical.repositoryName,
          number: command.number,
          method: command.method,
          headSha: command.headSha,
          // Absent means the local window, as every record was before paired
          // clients could merge.
          ...(caller === "remote-device" ? { caller } : {}),
          result,
        },
        actor,
      );
    // A paired client, or a merge that says the person confirmed it, is held
    // to the repository's required checks. The local window's own review
    // already shows them and its Confirm step is the person's choice.
    const confirmedRefusal =
      authorized !== undefined &&
      !this.#revokedFor(command.projectId) &&
      (caller === "remote-device" || command.confirmed === true)
        ? await this.#confirmedMergeRefusal(
            caller,
            {
              ...command,
              repositoryOwner: canonical.repositoryOwner,
              repositoryName: canonical.repositoryName,
            },
            signal,
          )
        : undefined;
    let result:
      | ForgePullRequestMergeResult
      | {
          status: "refused";
          reason: "not-authorized" | "not-confirmed" | "checks-not-passing" | "checks-unknown";
        };
    if (authorized === undefined) {
      result = { status: "refused", reason: "not-authorized" };
    } else if (this.#revokedFor(command.projectId)) {
      result = { status: "unavailable", reason: "disconnected" };
    } else if (confirmedRefusal !== undefined) {
      result = confirmedRefusal;
    } else {
      try {
        result =
          command.method === "fast-forward"
            ? this.#merge.fastForwardMergeByIdentity === undefined
              ? { status: "unavailable", reason: "unavailable" }
              : await this.#merge.fastForwardMergeByIdentity(
                  {
                    projectId: canonical.projectId,
                    host: this.repositoryHost(canonical.projectId),
                    owner: canonical.repositoryOwner,
                    name: canonical.repositoryName,
                    number: command.number,
                    headSha: command.headSha,
                    ...(command.baseBranch === undefined
                      ? {}
                      : { expectedBaseBranch: command.baseBranch }),
                  },
                  signal,
                )
            : await this.#merge.mergeByIdentity(
                {
                  projectId: canonical.projectId,
                  host: this.repositoryHost(canonical.projectId),
                  owner: canonical.repositoryOwner,
                  name: canonical.repositoryName,
                  number: command.number,
                  method: command.method,
                  headSha: command.headSha,
                  ...(command.baseBranch === undefined
                    ? {}
                    : { expectedBaseBranch: command.baseBranch }),
                  ...(link?.pullRequestNodeId === undefined
                    ? {}
                    : { expectedPullRequestNodeId: link.pullRequestNodeId }),
                },
                signal,
              );
      } catch (error) {
        // The attempt still reached GitHub's merge path, so it is recorded;
        // the error itself is rethrown unchanged and never journaled.
        record({ status: "failed", reason: signal.aborted ? "aborted" : "error" });
        throw error;
      }
    }
    if (result.status === "merged") {
      // Dropped before the record is appended: if that append fails, GitHub
      // has still merged, and a cached row must not keep showing it open.
      const key = this.#detailCacheKey(command, link);
      const rawKey = detailKey(command);
      this.#detailCache.delete(key);
      this.#detailCache.delete(rawKey);
      this.#detailFreshness.delete(key);
      this.#detailFreshness.delete(rawKey);
      // The list snapshot still holds the merged row as open until the next
      // refresh; drop it so a query cannot return a pull request that is gone.
      this.#settleRows(canonical, () => undefined);
    }
    // Recorded before the outcome returns, so no answer reaches the person
    // for an attempt the journal lacks. A failed local append surfaces as the
    // route's failure; GitHub's state is still observed on the next refresh.
    record(result);
    if (result.status === "merged") {
      // The merge answer itself names no merger or merge time, so it is
      // re-observed once: confirmed metadata records the delivery, and a
      // read that misses it leaves the next ordinary refresh to repair.
      const observed = await this.#detail.observeReviewByIdentity(
        {
          projectId: canonical.projectId,
          host: this.repositoryHost(canonical.projectId),
          owner: canonical.repositoryOwner,
          name: canonical.repositoryName,
          number: command.number,
          maxDiffBytes: MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES,
        },
        signal,
      );
      if (
        authorized !== undefined &&
        observed.status === "observed" &&
        observed.freshness === "fresh" &&
        !observed.ambiguous
      ) {
        const threads = await this.#threads.list();
        const linkedThreads = this.#matchThreads(
          authorized,
          {
            owner: canonical.repositoryOwner,
            name: canonical.repositoryName,
            number: command.number,
            headBranch: observed.pullRequest.headBranch,
            title: observed.pullRequest.title,
            ...(observed.pullRequest.pullRequestNodeId === undefined
              ? {}
              : { pullRequestNodeId: observed.pullRequest.pullRequestNodeId }),
            ...(link === undefined ? {} : { recordedLink: link }),
          },
          threads,
        );
        await this.#recordObservedLink(authorized, observed, linkedThreads, threads, signal);
        await this.#recordObservedDelivery(authorized, observed, linkedThreads, signal);
      }
      return {
        status: "merged",
        number: command.number,
        method: command.method,
        mergedAt: decodeUtcTimestamp(this.#clock()),
      };
    }
    return result;
  }

  async #confirmedMergeRefusal(
    caller: "local-window" | "remote-device",
    command: CodeProjectPullRequestMergeCommand,
    signal: AbortSignal,
  ): Promise<
    | {
        status: "refused";
        reason: "not-confirmed" | "checks-not-passing" | "checks-unknown";
      }
    | undefined
  > {
    const decision = decideRemotePullRequestMerge({
      caller,
      confirmed: command.confirmed === true,
      requiredChecks:
        command.confirmed === true && this.#requiredChecks !== undefined
          ? await this.#requiredChecks(
              {
                projectId: command.projectId,
                host: this.repositoryHost(command.projectId),
                owner: command.repositoryOwner,
                name: command.repositoryName,
                number: command.number,
              },
              signal,
            )
          : "unknown",
    });
    return decision.decision === "allow"
      ? undefined
      : {
          status: "refused",
          reason: decision.reason === "not-authorized" ? "not-confirmed" : decision.reason,
        };
  }

  async refresh(
    windowId: WindowId,
    command: CodeProjectPullRequestRefreshCommand,
    signal: AbortSignal,
  ): Promise<CodeProjectPullRequestView> {
    return this.#withoutUnconnectedScratch(await this.#refreshAll(windowId, command, signal));
  }

  async #refreshAll(
    windowId: WindowId,
    command: CodeProjectPullRequestRefreshCommand,
    signal: AbortSignal,
  ): Promise<CodeProjectPullRequestView> {
    const gitlab = this.#gitlabFor(command.forges);
    const githubCommand: CodeProjectPullRequestRefreshCommand =
      command.kind === "refresh-all"
        ? { kind: "refresh-all" }
        : { kind: "refresh-project", projectId: command.projectId };
    const opened = command.kind === "refresh-all" && command.occasion === "opened";
    const options: SnapshotReadOptions = {
      skipSettledKnownIdentities: opened,
      onlyDue: opened,
    };
    if (gitlab === undefined) {
      const { view } = await this.#refreshCore(windowId, githubCommand, signal, options);
      return view;
    }
    if (command.kind === "refresh-project") {
      // A GitLab Project's refresh reads GitLab alone: GitHub has nothing of
      // it, and its refresh must not stand in for GitHub's.
      const projects = await this.#resolveProjects(windowId);
      const overlay = await this.#readGitlab(false, () =>
        this.#refreshGitlab(
          gitlab,
          windowId,
          projects,
          ({ projectId }) => String(projectId) === String(command.projectId),
          signal,
        ),
      );
      if (overlay.connections.has(String(command.projectId))) {
        return this.#withGitlab(this.#snapshotView(projects), overlay);
      }
      const { view } = await this.#refreshCore(windowId, githubCommand, signal, options);
      return this.#withGitlab(view, overlay);
    }
    const [{ view }, overlay] = await Promise.all([
      this.#refreshCore(windowId, githubCommand, signal, options),
      this.#readGitlab(opened, async () =>
        this.#refreshGitlab(
          gitlab,
          windowId,
          await this.#resolveProjects(windowId),
          (candidate, last) =>
            !opened ||
            this.#dueWhenOpened(
              this.#gitlabWaits,
              candidate.projectId,
              gitlabAsked(candidate),
              last?.freshness,
            ),
          signal,
        ),
      ),
    ]);
    return this.#withGitlab(view, overlay);
  }

  /**
   * Runs one read of GitLab's lists. Refresh starts at once, since GitLab's side
   * keeps the answer of the read that started last. A read that asks only for what
   * is due waits for those before it, so two lists opened together ask once.
   */
  #readGitlab(waits: boolean, read: () => Promise<GitlabOverlay>): Promise<GitlabOverlay> {
    const answer = waits ? this.#gitlabReads.then(read) : read();
    this.#gitlabReads = Promise.allSettled([this.#gitlabReads, answer]).then(() => undefined);
    return answer;
  }

  /**
   * Reads the lists of the GitLab Projects `selects` picks, and keeps nothing of a
   * Project that is on GitLab no longer.
   */
  async #refreshGitlab(
    gitlab: GitlabProjectMergeRequests,
    windowId: WindowId,
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
    selects: Parameters<GitlabProjectMergeRequests["refresh"]>[1],
    signal: AbortSignal,
  ): Promise<GitlabOverlay> {
    const candidates = await this.#gitlabCandidates(windowId, projects);
    // A folder that gave no answer may still hold a GitLab repository.
    const onGitlab = new Set<string>(
      [...candidates, ...projects.filter((project) => this.#unreadable.has(project))].map(
        ({ projectId }) => projectId,
      ),
    );
    gitlab.forgetAllBut(onGitlab);
    for (const projectId of this.#gitlabWaits.keys()) {
      if (!onGitlab.has(projectId)) this.#gitlabWaits.delete(projectId);
    }
    const read: GitlabProjectCandidate[] = [];
    const overlay = await gitlab.refresh(
      candidates,
      (candidate, last) => {
        // Without a login nothing had failed, so a Project signed in to again waits for nothing.
        if (last?.withoutLogin === true) this.#gitlabWaits.delete(candidate.projectId);
        const selected = selects(candidate, last);
        if (selected) read.push(candidate);
        return selected;
      },
      signal,
    );
    for (const candidate of read) {
      const answered = !overlay.failed.has(String(candidate.projectId));
      if (answered || !signal.aborted) {
        this.#paceRead(this.#gitlabWaits, candidate.projectId, gitlabAsked(candidate), answered);
      }
    }
    return overlay;
  }

  #dueWhenOpened(
    waits: ReadonlyMap<ProjectId, ReadWait>,
    projectId: ProjectId,
    asked: string,
    freshness: CodeProjectPullRequestFreshness | undefined,
  ): boolean {
    return pullRequestReadDueWhenOpened({
      freshness: freshness ?? {},
      backoff: waitFor(waits, projectId, asked),
      nowMs: Date.parse(this.#clock()),
    });
  }

  #paceRead(
    waits: Map<ProjectId, ReadWait>,
    projectId: ProjectId,
    asked: string,
    answered: boolean,
  ): void {
    if (answered) waits.delete(projectId);
    else {
      const backoff = waitFor(waits, projectId, asked);
      waits.set(projectId, {
        asked,
        backoff: extendCacheBackoff(backoff, Date.parse(this.#clock())),
      });
    }
  }

  /**
   * Whether a Project's pull requests live on GitLab, from what was last
   * resolved or from its remotes' names. Only tool calls may wait for glab
   * to confirm an unfamiliar self-managed instance. What Octant
   * does not do on GitLab yet is refused by it. GitHub wins, and is asked
   * first: a Project connected to a GitHub repository, or whose remotes
   * connect one, is GitHub's whatever it last resolved as.
   */
  async projectForge(
    projectId: ProjectId,
    resolveForTool = false,
  ): Promise<CodeProjectPullRequestForge | undefined> {
    const gitlab = this.#gitlab;
    if (gitlab === undefined) return undefined;
    const bootstrap = await this.#projects.bootstrap(this.#hostReadWindowId);
    const project = bootstrap.active.find((entry) => String(entry.id) === String(projectId));
    if (
      project === undefined ||
      project.type !== THREAD_ROUTE.checkout ||
      project.connectedRepository !== undefined ||
      project.binding === undefined
    ) {
      return undefined;
    }
    const remotes = await this.#rememberedRemotes(project.binding.canonicalRoot);
    if (remotes === undefined) return undefined;
    const github = parseConnectedGitHubRemotes(remotes, this.#admittedHosts());
    if (github !== undefined && github.length > 0) return undefined;
    if (gitlab.remembersGitlab(projectId, remotes) || remotesNameGitlab(remotes)) return "gitlab";
    if (
      resolveForTool &&
      gitlab.effective &&
      (await gitlab.repository(
        { projectId, projectName: listedName(project), remotes },
        "fresh",
        AbortSignal.timeout(GITLAB_RESOLVE_DEADLINE_MS),
      ))
    )
      return "gitlab";
    return undefined;
  }

  /**
   * The GitLab project of one of the window's Projects, for a write to name:
   * only a Project GitHub left unconnected, resolved as GitLab's.
   */
  async gitlabRepository(
    windowId: WindowId,
    projectId: ProjectId,
    mode: "remembered" | "fresh",
    signal: AbortSignal,
  ): Promise<GitlabProjectRepository | undefined> {
    const gitlab = this.#gitlab?.effective === true ? this.#gitlab : undefined;
    if (gitlab === undefined) return undefined;
    if (mode === "fresh") {
      const candidate = await this.#currentGitlabCandidate(windowId, projectId, signal);
      return !candidate || candidate === "unavailable"
        ? undefined
        : gitlab.repository(candidate, mode, signal);
    }
    const projects = await this.#resolveProjects(windowId, { projectId });
    const candidate = (await this.#gitlabCandidates(windowId, projects)).find(
      (entry) => String(entry.projectId) === String(projectId),
    );
    return candidate === undefined ? undefined : gitlab.repository(candidate, mode, signal);
  }

  /** The GitLab reads, when the client asked for GitLab and the plugin is effective. */
  #gitlabFor(
    forges: ReadonlyArray<CodeProjectPullRequestForge> | undefined,
  ): GitlabProjectMergeRequests | undefined {
    return forges?.includes("gitlab") === true && this.#gitlab?.effective === true
      ? this.#gitlab
      : undefined;
  }

  /**
   * The window's Projects GitHub left unconnected, with their remotes: the
   * only Projects GitLab is asked about.
   */
  async #gitlabCandidates(
    windowId: WindowId,
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
  ): Promise<ReadonlyArray<GitlabProjectCandidate>> {
    const unconnected = new Map(
      projects
        .filter((project) => project.kind === "unconnected")
        .map((project) => [String(project.projectId), project]),
    );
    if (unconnected.size === 0) return [];
    const bootstrap = await this.#projects.bootstrap(windowId);
    const candidates = await Promise.all(
      bootstrap.active.map(async (project): Promise<GitlabProjectCandidate | undefined> => {
        const connection = unconnected.get(String(project.id));
        if (
          connection === undefined ||
          project.connectedRepository !== undefined ||
          project.binding === undefined
        ) {
          return undefined;
        }
        const remotes = await this.#rememberedRemotes(project.binding.canonicalRoot).catch(
          () => undefined,
        );
        if (remotes === undefined) {
          this.#unreadable.add(connection);
          return undefined;
        }
        return { projectId: project.id, projectName: listedName(project), remotes };
      }),
    );
    return candidates.filter(
      (candidate): candidate is GitlabProjectCandidate => candidate !== undefined,
    );
  }

  /**
   * GitHub's view with GitLab's Projects, rows and freshness added. GitHub's
   * rows have already passed its own revocation filters, so a GitHub
   * sign-out never hides a merge request. The row cap spans both forges.
   */
  #withGitlab(
    view: CodeProjectPullRequestView,
    overlay: GitlabOverlay,
  ): CodeProjectPullRequestView {
    const projects = view.projects.map(
      (project) => overlay.connections.get(String(project.projectId)) ?? project,
    );
    const combined =
      overlay.rows.length === 0
        ? view.rows
        : [...view.rows, ...overlay.rows].sort((left, right) =>
            right.updatedAt.localeCompare(left.updatedAt),
          );
    const previous = new Map(
      (view.projectFreshness ?? []).map((entry) => [String(entry.projectId), entry.freshness]),
    );
    return decodeCodeProjectPullRequestView({
      ...view,
      query: { ...view.query, forges: ["gitlab"] },
      projects,
      rows: combined.slice(0, MAX_CODE_PROJECT_PULL_REQUEST_ROWS),
      pullRequestsTruncated:
        view.pullRequestsTruncated ||
        overlay.truncated ||
        combined.length > MAX_CODE_PROJECT_PULL_REQUEST_ROWS,
      projectFreshness: projects.map((project) => ({
        projectId: project.projectId,
        freshness: overlay.freshness.get(String(project.projectId)) ??
          previous.get(String(project.projectId)) ?? { status: "empty" },
      })),
    });
  }

  /**
   * One GitLab merge request's detail. A target that does not name the Project's
   * own GitLab repository reads as empty, as an unauthorized one always has.
   */
  async #gitlabDetail(
    windowId: WindowId,
    target: CodeProjectPullRequestDetailQuery,
    signal: AbortSignal | undefined,
  ): Promise<CodeProjectPullRequestDetailView> {
    const empty = this.#detailView({
      query: target,
      detail: { state: "empty" },
      freshness: { status: "empty" },
      linkedThreads: [],
    });
    const gitlab = this.#gitlab?.effective === true ? this.#gitlab : undefined;
    if (gitlab === undefined) return empty;
    const projects = await this.#resolveProjects(windowId, { projectId: target.projectId });
    const [candidate] = await this.#gitlabCandidates(windowId, projects);
    if (candidate === undefined) return empty;
    const read: GitlabDetailRead =
      signal === undefined
        ? await gitlab.queryDetail(
            candidate,
            target,
            AbortSignal.timeout(GITLAB_RESOLVE_DEADLINE_MS),
          )
        : await gitlab.refreshDetail(candidate, target, signal);
    if (read.status === "refused") return empty;
    // Only a refresh asks GitLab how it may be merged; a cached read offers
    // no merge until the person refreshes.
    const mergeOptions =
      signal === undefined || read.observed === undefined || read.freshness.status !== "fresh"
        ? undefined
        : await this.#gitlabMergeOptions?.(
            windowId,
            target,
            read.observed.pullRequest.headSha,
            signal,
          );
    return this.#detailView({
      query: target,
      detail:
        read.observed === undefined
          ? { state: read.freshness.status === "stale" ? "unavailable" : "empty" }
          : {
              ...this.#observedDetail(read.observed),
              ...(read.observed.reviewDecision === undefined
                ? {}
                : { reviewDecision: read.observed.reviewDecision }),
              ...(mergeOptions === undefined ? {} : { mergeOptions }),
            },
      freshness: read.freshness,
      linkedThreads: read.linkedThreads,
    });
  }

  /**
   * Background variant of an explicit per-Project refresh. It reuses the same
   * core so there is no second refresh semantics to keep honest, but it may
   * reuse cached merged/closed rows instead of re-observing them, and it
   * reports the outcome as a value the cadence can pace on.
   */
  async observeForCadence(
    windowId: WindowId,
    projectId: ProjectId,
    signal: AbortSignal,
  ): Promise<CodeProjectPullRequestCadenceObservation> {
    const { outcome } = await this.#refreshCore(
      windowId,
      { kind: "refresh-project", projectId },
      signal,
      { skipSettledKnownIdentities: true },
    );
    return outcome;
  }

  /**
   * Explicit and cadence refreshes commit to one shared cache. Running them
   * one at a time keeps commit order equal to start order, so a background
   * observation whose reads were still in flight can never overwrite the
   * result of an explicit refresh that started after it.
   */
  #refreshCore(
    windowId: WindowId,
    command: CodeProjectPullRequestRefreshCommand,
    signal: AbortSignal,
    options: SnapshotReadOptions,
  ): Promise<{
    readonly view: CodeProjectPullRequestView;
    readonly outcome: CodeProjectPullRequestCadenceObservation;
  }> {
    const run = this.#refreshQueue.then(async () => {
      this.#settledWhileReading = [];
      try {
        return await this.#refreshExclusive(windowId, command, signal, options);
      } finally {
        this.#settledWhileReading = undefined;
      }
    });
    this.#refreshQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #refreshExclusive(
    windowId: WindowId,
    command: CodeProjectPullRequestRefreshCommand,
    signal: AbortSignal,
    options: SnapshotReadOptions,
  ): Promise<{
    readonly view: CodeProjectPullRequestView;
    readonly outcome: CodeProjectPullRequestCadenceObservation;
  }> {
    if (!options.skipSettledKnownIdentities) {
      // Explicit refresh always observes current Git remotes so an updated
      // remote or stale second remote is never masked by the 60-second memo.
      this.#remotesByRoot.clear();
      this.#unmatchedRemotes.clear();
    }
    // Which Projects are on GitHub depends on the hosts gh signs in to.
    await this.#admittedHostsRead?.();
    const projects = await this.#resolveProjects(windowId, { forgeLookup: "when-due", signal });
    this.#forgetProjectsOffGithub(projects);
    // No sign-out can tell whose a Project is whose host nobody has read since the
    // start, so that one is not held.
    const unreadable = new Set(
      projects
        .filter((project) => this.#unreadable.has(project))
        .filter(({ projectId }) => this.#hostByProject.has(projectId))
        .map(({ projectId }) => String(projectId)),
    );
    const revocationGeneration = this.#revocationGeneration;
    const selected =
      command.kind === "refresh-all"
        ? projects
        : projects.filter((project) => String(project.projectId) === String(command.projectId));
    if (command.kind === "refresh-project" && selected.length === 0) {
      return { view: this.#snapshotView(projects), outcome: { status: "unconnected" } };
    }

    const connected = selected.filter(
      (project): project is Extract<CodeProjectPullRequestConnection, { kind: "connected" }> =>
        project.kind === "connected" &&
        (options.onlyDue !== true ||
          this.#dueWhenOpened(
            this.#githubWaits,
            project.projectId,
            projectFreshnessKey(project),
            this.#projectFreshnessFor(project),
          )),
    );
    // Decided at this read's turn in the queue: a list opened while another
    // opening was still reading finds nothing left to ask for.
    if (options.onlyDue === true && connected.length === 0) {
      return { view: this.#snapshotView(projects), outcome: { status: "fresh" } };
    }
    const bounded = boundActivePullRequestRefresh({
      repositories: connected,
      pullRequestsFor: () => [],
    });
    // List reads can recover a signed-out Project, so check the generation
    // without requiring that the previous observation had access.
    const generations = new Map(
      bounded.repositories.map(({ projectId }) => [projectId, this.#readGeneration(projectId)]),
    );
    const signedOutProjects = new Set<string>();
    const refreshCurrent = () =>
      this.#revocationGeneration === revocationGeneration &&
      bounded.repositories.every(
        ({ projectId }) =>
          signedOutProjects.has(projectId) ||
          this.#readGenerations.get(projectId) === generations.get(projectId),
      );
    // The view keeps at most MAX pull requests across every repository, so the
    // read budget is global too. Asking each repository for the whole budget
    // requested up to MAX+1 rows per repository to keep MAX in total, which is
    // rate limit the user pays for and never sees. Workers claim repositories
    // in order, so by the time a later one starts, earlier rows are counted and
    // its request shrinks to what the budget can still hold.
    //
    // Repositories past the budget are still contacted, with a minimal request:
    // skipping them would hide an unauthorized or rate-limited repository until
    // some later refresh happened to reach it.
    const listBudget = CODE_PROJECT_PULL_REQUEST_MAX_PULL_REQUESTS + 1;
    let listedRowCount = 0;
    // Admission describes the active CLI account. A Project can instead
    // select another login, verified by the bridge on its exact GitHub host.
    const admittedHosts = this.#admittedHosts();
    const [threads, listedResults] = await Promise.all([
      this.#threads.list(),
      mapConcurrentOrdered(bounded.repositories, GITHUB_READ_CONCURRENCY, async (repository) => {
        const host = this.repositoryHost(repository.projectId);
        const pinned = this.#projectLogins.get(repository.projectId);
        if (
          host !== "github.com" &&
          !admittedHosts.has(host) &&
          !(pinned?.host === host && isRecognisedGithubHost(host))
        ) {
          if (pinned) return { repository, listed: { status: "disconnected" as const } };
          return { repository, listed: { status: "unauthorized" as const } };
        }
        const listed = await this.#list.listActive(
          {
            projectId: repository.projectId,
            host,
            owner: repository.repositoryOwner,
            name: repository.repositoryName,
            limit: Math.max(1, listBudget - listedRowCount),
          },
          signal,
        );
        if (listed.status === "ok") listedRowCount += listed.rows.length;
        return { repository, listed };
      }),
    ]);
    const knownIdentityRefreshFailed = new Set<string>();
    const unanswered = new Set<CodeProjectPullRequestRow>();
    if (!refreshCurrent()) {
      return this.#refusedAfterRevocation(projects);
    }
    for (const { repository, listed } of listedResults) {
      // Signed out is an answer too: once signed in, nothing may hold the Project back.
      const answered = listed.status === "ok" || listed.status === "unauthorized";
      if (answered || !signal.aborted) {
        const asked = projectFreshnessKey(repository);
        this.#paceRead(this.#githubWaits, repository.projectId, asked, answered);
      }
    }

    // Apply every confirmed sign-out before returning the first ordinary
    // error. A timeout on one Project cannot preserve another's private rows.
    const onlyDefaultGithub =
      this.#projectLogins.size === 0 &&
      Array.from(this.#hostByProject.values()).every((host) => host === "github.com");
    for (const { repository, listed } of listedResults) {
      if (listed.status !== "unauthorized") continue;
      this.#cacheStats?.recordRefreshFailed("pull-request-list");
      if (onlyDefaultGithub) {
        this.revokeGithub();
        this.#markProjectStale(repository, "disconnected", undefined);
        return this.#refusedAfterRevocation(projects);
      }
      this.#signedOut(repository);
      signedOutProjects.add(repository.projectId);
    }
    if (signedOutProjects.size) this.#persistSnapshot();
    if (signal.aborted) return this.#cutOff(projects);
    // Each Project that failed keeps its rows and says why. Only when none
    // answered is the list as a whole the one that failed: a single repository
    // that is gone would otherwise keep every other Project's rows as they were.
    const failures: Array<{
      readonly reason: CodeProjectPullRequestStaleReason;
      readonly retryAfter?: UtcTimestamp;
    }> = [];
    for (const { repository, listed } of listedResults) {
      if (listed.status === "ok" || listed.status === "unauthorized") continue;
      this.#cacheStats?.recordRefreshFailed("pull-request-list");
      const retryAfter =
        listed.status === "rate-limited" ? retryAfterTimestamp(listed, this.#clock) : undefined;
      this.#markProjectStale(repository, listed.status, retryAfter);
      failures.push({
        reason: listed.status,
        ...(retryAfter === undefined ? {} : { retryAfter }),
      });
    }
    const answered = new Set(
      listedResults.flatMap(({ repository, listed }) =>
        listed.status === "ok" ? [String(repository.projectId)] : [],
      ),
    );
    const [failure] = failures;
    if (failure !== undefined && answered.size === 0) {
      return {
        view: this.#staleView({ projects, ...failure }),
        outcome: { status: "failed", ...failure },
      };
    }

    const collected: CodeProjectPullRequestRow[] = [];
    const cut = new Set<string>();
    for (const { repository, listed } of listedResults) {
      if (listed.status !== "ok") continue;
      const remaining = CODE_PROJECT_PULL_REQUEST_MAX_PULL_REQUESTS - collected.length;
      if (listed.rows.length > remaining) cut.add(String(repository.projectId));
      if (remaining <= 0) continue;
      const usable = listed.rows.length > remaining ? listed.rows.slice(0, remaining) : listed.rows;
      const observedBaseRepoNodeId = usable.find(
        (row) => row.baseRepositoryNodeId !== undefined,
      )?.baseRepositoryNodeId;
      const observedCanonicalRepo = usable.find(
        (row) => row.baseRepository !== undefined,
      )?.baseRepository;
      if (observedBaseRepoNodeId !== undefined) {
        const splitCanonical =
          observedCanonicalRepo === undefined
            ? undefined
            : splitRepositoryName(observedCanonicalRepo);
        await this.#reconcileRenamedProjectRepositories(
          repository.projectId,
          {
            nodeId: observedBaseRepoNodeId,
            owner: splitCanonical?.owner ?? repository.repositoryOwner,
            name: splitCanonical?.name ?? repository.repositoryName,
          },
          threads,
          signal,
        );
      }
      for (const row of usable) {
        const canonical =
          row.baseRepository === undefined ? undefined : splitRepositoryName(row.baseRepository);
        const canonicalOwner = canonical?.owner ?? repository.repositoryOwner;
        const canonicalName = canonical?.name ?? repository.repositoryName;
        if (
          row.baseRepositoryNodeId !== undefined &&
          (canonicalOwner.toLowerCase() !== repository.repositoryOwner.toLowerCase() ||
            canonicalName.toLowerCase() !== repository.repositoryName.toLowerCase())
        ) {
          this.#pullRequestLinks?.recordRepositoryAlias?.({
            projectId: repository.projectId,
            baseRepositoryNodeId: row.baseRepositoryNodeId,
            canonicalOwner,
            canonicalName,
            aliasOwner: repository.repositoryOwner,
            aliasName: repository.repositoryName,
          });
        }
        const initialLinkedThreads = this.#matchThreads(
          repository,
          {
            owner: canonicalOwner,
            name: canonicalName,
            number: row.number,
            headBranch: row.headBranch,
            title: row.title,
            ...(row.pullRequestNodeId === undefined
              ? {}
              : { pullRequestNodeId: row.pullRequestNodeId }),
          },
          threads,
        );
        const recordedLink = await this.#recordActiveRowLink(
          repository,
          row,
          initialLinkedThreads,
          threads,
          signal,
        );
        collected.push(
          this.#row(repository, row, threads, {
            owner: recordedLink?.repositoryOwner ?? canonicalOwner,
            name: recordedLink?.repositoryName ?? canonicalName,
            ...(recordedLink === undefined ? {} : { recordedLink }),
          }),
        );
      }
    }

    // Closed and merged ones are recovered from the journal after the active
    // list, and have the room the open ones leave.
    const known = this.#knownBesideOpen(
      this.#knownRows(projects, threads),
      this.#authorizedRows(projects),
      answered,
      collected,
    );
    const answeredRepositories = new Map(
      listedResults.flatMap(({ repository, listed }) =>
        listed.status === "ok" ? [[String(repository.projectId), repository] as const] : [],
      ),
    );
    const knownCandidates = known.flatMap((knownRow) => {
      const repository = answeredRepositories.get(String(knownRow.projectId));
      return repository === undefined ? [] : [{ repository, knownRow }];
    });
    const recoveredKnown = await mapConcurrentOrdered(
      knownCandidates,
      GITHUB_READ_CONCURRENCY,
      async ({
        repository,
        knownRow,
      }): Promise<
        | {
            readonly kind: "settled";
            readonly repository: (typeof knownCandidates)[number]["repository"];
            readonly row: CodeProjectPullRequestRow;
          }
        | {
            readonly kind: "observed";
            readonly repository: (typeof knownCandidates)[number]["repository"];
            readonly knownRow: CodeProjectPullRequestRow;
            readonly observed: ForgePullRequestReviewResult;
          }
      > => {
        if (
          options.skipSettledKnownIdentities &&
          !this.#settledByPage.has(this.#rowIdentityKey(knownRow))
        ) {
          // Merged is terminal, and a closed pull request that reopens shows
          // up again in the active list above — so a cached merged/closed row
          // cannot silently change and the identity read can be skipped on
          // the background cadence. Explicit refresh still re-observes it.
          const settled = this.#cachedSettledRow(knownRow);
          if (settled !== undefined) return { kind: "settled", repository, row: settled };
        }
        const canonical = this.#canonicalTarget(repository, knownRow);
        const observed = await this.#detail.observeReviewByIdentity(
          {
            projectId: canonical.projectId,
            host: this.repositoryHost(canonical.projectId),
            owner: canonical.repositoryOwner,
            name: canonical.repositoryName,
            number: knownRow.number,
            maxDiffBytes: MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES,
          },
          signal,
        );
        return { kind: "observed", repository, knownRow, observed };
      },
    );
    if (!refreshCurrent()) return this.#refusedAfterRevocation(projects);
    const revoked = new Set<ProjectId>();
    for (const entry of recoveredKnown) {
      if (
        entry.kind === "observed" &&
        entry.observed.status === "unauthorized" &&
        !revoked.has(entry.repository.projectId)
      ) {
        this.#signedOut(entry.repository);
        revoked.add(entry.repository.projectId);
      }
    }
    if (revoked.size) {
      this.#persistSnapshot();
      return this.#refusedAfterRevocation(projects);
    }
    if (signal.aborted) return this.#cutOff(projects);
    for (const entry of recoveredKnown) {
      if (entry.kind === "settled") {
        collected.push(this.#canonicalizeRow(entry.row));
        continue;
      }
      const { repository, knownRow, observed } = entry;
      if (observed.status === "observed" && observed.freshness === "fresh" && !observed.ambiguous) {
        const canonical = splitRepositoryName(
          observed.pullRequest.canonicalBaseRepository ?? observed.pullRequest.baseRepository,
        );
        const canonicalOwner = canonical?.owner ?? repository.repositoryOwner;
        const canonicalName = canonical?.name ?? repository.repositoryName;
        if (
          observed.pullRequest.baseRepositoryNodeId !== undefined &&
          (canonicalOwner.toLowerCase() !== repository.repositoryOwner.toLowerCase() ||
            canonicalName.toLowerCase() !== repository.repositoryName.toLowerCase())
        ) {
          this.#pullRequestLinks?.recordRepositoryAlias?.({
            projectId: repository.projectId,
            baseRepositoryNodeId: observed.pullRequest.baseRepositoryNodeId,
            canonicalOwner,
            canonicalName,
            aliasOwner: repository.repositoryOwner,
            aliasName: repository.repositoryName,
          });
        }
        const initialLinkedThreads = this.#matchThreads(
          repository,
          {
            owner: canonicalOwner,
            name: canonicalName,
            number: observed.pullRequest.number,
            headBranch: observed.pullRequest.headBranch,
            title: observed.pullRequest.title,
            ...(observed.pullRequest.pullRequestNodeId === undefined
              ? {}
              : { pullRequestNodeId: observed.pullRequest.pullRequestNodeId }),
          },
          threads,
        );
        const recordedLink = await this.#recordObservedLink(
          repository,
          observed,
          initialLinkedThreads,
          threads,
          signal,
        );
        const observedRow = this.#rowFromObserved(
          repository,
          observed,
          threads,
          knownRow.updatedAt,
          recordedLink,
        );
        await this.#recordObservedDelivery(repository, observed, observedRow.linkedThreads, signal);
        collected.push(observedRow);
      } else {
        knownIdentityRefreshFailed.add(String(repository.projectId));
        const asItWas = this.#canonicalizeRow(this.#cachedSettledRow(knownRow) ?? knownRow);
        unanswered.add(asItWas);
        collected.push(asItWas);
      }
    }

    if (!refreshCurrent()) {
      return this.#refusedAfterRevocation(projects);
    }
    // A merged one is never read again once it is kept, so it is kept only when
    // what it closed has been asked for too.
    if (signal.aborted) return this.#cutOff(projects);
    this.#githubRevoked = false;
    for (const { repository, listed } of listedResults) {
      if (listed.status === "ok") {
        this.#revokedProjects.delete(String(repository.projectId));
        if (!this.#projectLogins.has(repository.projectId))
          this.#revokedHosts.delete(this.repositoryHost(repository.projectId));
      }
    }
    // Known-identity recovery that left rows stale is not a completed list
    // refresh; lastRefreshAt stays at the last fully fresh list.
    if (knownIdentityRefreshFailed.size === 0 && failures.length === 0) {
      this.#cacheStats?.recordRefreshSucceeded("pull-request-list");
    }
    const now = decodeUtcTimestamp(this.#clock());
    for (const row of collected) {
      if (!unanswered.has(row)) this.#settledByPage.delete(this.#rowIdentityKey(row));
    }
    // A Project this read did not ask, or that did not answer, stands as it was.
    const refreshedRows = editRows(
      this.#mergeRows(
        collected,
        this.#heldRows(projects, unreadable).filter((row) => !answered.has(String(row.projectId))),
      ),
      this.#settledWhileReading ?? [],
    );
    const held = new Set([...known, ...collected].map((row) => this.#rowIdentityKey(row)));
    const rows = this.#boundRows(refreshedRows, (row) => {
      if (unreadable.has(String(row.projectId))) return 3;
      if (row.state === "open") return 0;
      return held.has(this.#rowIdentityKey(row)) ? 1 : 2;
    });
    const updatedProjects = projects.map((project) => this.#canonicalizeConnection(project));
    const kept = new Set(rows);
    for (const row of refreshedRows) {
      if (row.state === "open" && !kept.has(row)) cut.add(String(row.projectId));
    }
    const inList = new Set(unreadable);
    for (const project of projects) {
      if (project.kind === "connected") inList.add(String(project.projectId));
    }
    for (const projectId of inList) {
      if (!answered.has(projectId) && this.#cutProjects.has(projectId)) cut.add(projectId);
    }
    this.#cutProjects = cut;
    // A Project that left the list took its rows with it: back again, it is read at once.
    for (const key of this.#projectFreshness.keys()) {
      if (!inList.has(projectOfFreshness(key))) this.#projectFreshness.delete(key);
    }
    this.#cache = {
      rows,
      lastSuccessfulRefreshAt: now,
      repositoriesTruncated: bounded.repositoriesTruncated,
    };
    this.#navigationSnapshots.clear();
    for (const repository of bounded.repositories) {
      const canonicalRepo = this.#canonicalizeConnection(repository);
      if (canonicalRepo.kind !== "connected") continue;
      const projectId = String(canonicalRepo.projectId);
      if (!answered.has(projectId)) continue;
      const projectRows = refreshedRows.filter((row) => String(row.projectId) === projectId);
      const failed = knownIdentityRefreshFailed.has(projectId);
      const nextFreshness: CodeProjectPullRequestFreshness = {
        status: failed ? "stale" : projectRows.length === 0 ? "empty" : "fresh",
        lastSuccessfulRefreshAt: now,
        ...(failed ? { staleReason: "refresh-failed" as const } : {}),
      };
      this.#projectFreshness.set(projectFreshnessKey(canonicalRepo), nextFreshness);
      if (
        canonicalRepo.repositoryOwner !== repository.repositoryOwner ||
        canonicalRepo.repositoryName !== repository.repositoryName
      ) {
        this.#projectFreshness.set(projectFreshnessKey(repository), nextFreshness);
      }
    }
    this.#freshness =
      knownIdentityRefreshFailed.size > 0
        ? { status: "stale", staleReason: "refresh-failed", lastSuccessfulRefreshAt: now }
        : { status: "fresh", lastSuccessfulRefreshAt: now };
    this.#persistSnapshot();
    // Fires for every path that replaces the snapshot — explicit refresh and
    // cadence observation alike — so downstream observers (for example the
    // failing-checks follow-ups) see cadence-driven facts too.
    // A single-Project refresh carries other Projects' cached rows forward.
    // Only this observation's fresh Projects can satisfy a phone follow.
    this.#onSnapshotRefreshed?.(
      rows,
      collected.filter(
        (row) =>
          !knownIdentityRefreshFailed.has(String(row.projectId)) &&
          !signedOutProjects.has(String(row.projectId)),
      ),
    );
    const view = this.#view({
      query: { version: 1 },
      projects: updatedProjects,
      rows: rows.filter((row) => row.state === "open" && !unreadable.has(String(row.projectId))),
      repositoriesTruncated: bounded.repositoriesTruncated,
      freshness: this.#freshness,
    });
    if (command.kind === "refresh-project" && connected.length === 0) {
      return { view, outcome: { status: "unconnected" } };
    }
    if (command.kind === "refresh-project" && signedOutProjects.has(String(command.projectId))) {
      return { view, outcome: { status: "failed", reason: "disconnected" } };
    }
    const observedRows =
      command.kind === "refresh-project"
        ? rows.filter((row) => String(row.projectId) === String(command.projectId))
        : rows;
    const outcome: CodeProjectPullRequestCadenceObservation =
      knownIdentityRefreshFailed.size > 0
        ? { status: "failed", reason: "refresh-failed" }
        : observedRows.length === 0
          ? { status: "empty" }
          : { status: "fresh" };
    return { view, outcome };
  }

  /**
   * GitHub access was revoked while this refresh was reading. Its rows describe
   * access the user no longer has, so they are dropped rather than committed:
   * the revoked state, the emptied cache, and the cleared snapshot all stand.
   */
  #refusedAfterRevocation(projects: ReadonlyArray<CodeProjectPullRequestConnection>): {
    readonly view: CodeProjectPullRequestView;
    readonly outcome: CodeProjectPullRequestCadenceObservation;
  } {
    return {
      view: this.#staleView({ projects, reason: "disconnected" }),
      outcome: this.#githubRevoked
        ? { status: "unauthorized" }
        : { status: "failed", reason: "disconnected" },
    };
  }

  /**
   * The window this read was for went away before GitHub had answered. That is no
   * failure of GitHub's: nothing is marked or held back, and the next list opened
   * asks.
   */
  #cutOff(projects: ReadonlyArray<CodeProjectPullRequestConnection>): {
    readonly view: CodeProjectPullRequestView;
    readonly outcome: CodeProjectPullRequestCadenceObservation;
  } {
    return {
      view: this.#snapshotView(projects),
      outcome: { status: "failed", reason: "disconnected" },
    };
  }

  /**
   * The known pull requests there is room for beside the open ones: first what
   * left the list since it was last read, then the newest a thread knows in any
   * Project. Which Projects this read asked changes nothing in that choice, so one
   * Project's read never costs another's merged ones their place, to be read again.
   */
  #knownBesideOpen(
    known: ReadonlyArray<CodeProjectPullRequestRow>,
    held: ReadonlyArray<CodeProjectPullRequestRow>,
    answered: ReadonlySet<string>,
    listed: ReadonlyArray<CodeProjectPullRequestRow>,
  ): ReadonlyArray<CodeProjectPullRequestRow> {
    const open = [
      ...listed,
      ...held.filter((row) => row.state === "open" && !answered.has(String(row.projectId))),
    ];
    const room = Math.max(0, CODE_PROJECT_PULL_REQUEST_MAX_PULL_REQUESTS - open.length);
    const numberKey = (row: CodeProjectPullRequestRow) => `${String(row.projectId)}:${row.number}`;
    const openKeys = new Set(open.flatMap((row) => [this.#rowIdentityKey(row), numberKey(row)]));
    const unsettled = new Set(
      held
        .filter((row) => row.state === "open" || row.state === "unknown")
        .map((row) => this.#rowIdentityKey(row)),
    );
    const left: CodeProjectPullRequestRow[] = [];
    const others: CodeProjectPullRequestRow[] = [];
    for (const row of known) {
      const key = this.#rowIdentityKey(row);
      if (openKeys.has(key) || openKeys.has(numberKey(row))) continue;
      (unsettled.has(key) ? left : others).push(row);
    }
    return [...left, ...others].slice(0, room);
  }

  /**
   * A cached row for this identity whose state can no longer drift while it
   * stays out of the active list: merged is terminal and a reopen re-enters
   * the list. Anything else must be re-observed.
   */
  #cachedSettledRow(knownRow: CodeProjectPullRequestRow): CodeProjectPullRequestRow | undefined {
    if (this.#githubRevoked || this.#cache === undefined) return undefined;
    const wantedKey = this.#rowIdentityKey(knownRow);
    return this.#cache.rows.find(
      (row) =>
        (row.state === "merged" || row.state === "closed") &&
        this.#rowIdentityKey(row) === wantedKey,
    );
  }

  /**
   * The connected GitHub repositories this window's admitted checkout Projects
   * name, for reads that must stay inside what the window may see — never a
   * wider catalogue.
   */
  async listConnectedRepositories(windowId: WindowId): Promise<
    ReadonlyArray<{
      readonly projectId: ProjectId;
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly host: string;
    }>
  > {
    return (await this.#resolveProjects(windowId))
      .filter(
        (project): project is Extract<CodeProjectPullRequestConnection, { kind: "connected" }> =>
          project.kind === "connected",
      )
      .map((project) => ({
        projectId: project.projectId,
        repositoryOwner: project.repositoryOwner,
        repositoryName: project.repositoryName,
        host: project.host ?? "github.com",
      }));
  }

  async #forgetProjectRemotes(windowId: WindowId, projectId: ProjectId): Promise<void> {
    const bootstrap = await this.#projects.bootstrap(windowId);
    const project = bootstrap.active.find(
      (candidate) => String(candidate.id) === String(projectId),
    );
    if (project?.binding !== undefined) {
      this.#remotesByRoot.delete(project.binding.canonicalRoot);
    }
  }

  async #resolveProjects(
    windowId: WindowId,
    options?: {
      readonly projectId?: ProjectId;
      readonly forgeLookup?: ForgeLookup;
      readonly freshRemotes?: boolean;
      readonly signal?: AbortSignal;
    },
  ): Promise<ReadonlyArray<CodeProjectPullRequestConnection>> {
    const revision = this.#profileRevision;
    const bootstrap = await this.#projects.bootstrap(windowId);
    // Keep newer selections when a slow bootstrap returns. Unrelated
    // Projects still resolve and keep their background cadence.
    for (const project of bootstrap.active) {
      if ((this.#profileChangedAt.get(project.id) ?? 0) > revision) continue;
      this.#rememberLogin(project.id, project.githubProfile);
    }
    const candidates =
      options?.projectId === undefined
        ? bootstrap.active
        : bootstrap.active.filter((project) => String(project.id) === String(options.projectId));
    // A failed lookup leaves the shared cache immediately. Keep its answer
    // for the remaining Projects in this read only, even across worker batches.
    const remotesByRoot = new Map<
      string,
      ReturnType<CodeProjectPullRequestRemoteSource["remotes"]>
    >();
    const resolved = await mapConcurrentOrdered(
      candidates,
      GITHUB_READ_CONCURRENCY,
      async (project): Promise<CodeProjectPullRequestConnection | undefined> => {
        if (project.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active")
          return undefined;
        if (project.origin === "scratch") this.#scratchProjects.add(String(project.id));
        // The bootstrap memo can outlive a binding or remote change. A check
        // snooze needs the same live root before each observation and delivery.
        if (options?.freshRemotes && options.signal) {
          if (
            options.signal.aborted ||
            !project.binding ||
            bootstrap.availability?.some(
              (entry) => entry.projectId === project.id && entry.status !== "available",
            )
          )
            return undefined;
          const root = await this.#projects.validatedCodeRoot?.(project.id, options.signal);
          if (options.signal.aborted || root !== project.binding.canonicalRoot) return undefined;
        }
        let identity:
          | { readonly host: string; readonly owner: string; readonly name: string }
          | undefined;
        let remotes: Awaited<ReturnType<CodeProjectPullRequestRemoteSource["remotes"]>> = [];
        // Remotes that could not be read say nothing about where the
        // repository lives: never that it is on github.com.
        let unread = false;
        if (!options?.freshRemotes && project.connectedRepository !== undefined) {
          identity = {
            host: project.connectedRepository.host,
            owner: project.connectedRepository.owner,
            name: project.connectedRepository.repository,
          };
          this.#unmatchedRemotes.delete(project.id);
        } else if (project.binding !== undefined) {
          const root = project.binding.canonicalRoot;
          let lookup = remotesByRoot.get(root);
          if (lookup === undefined) {
            lookup =
              options?.freshRemotes === true
                ? this.#remotes.remotes(root, options.signal)
                : this.#rememberedRemotes(root);
            remotesByRoot.set(root, lookup);
          }
          const read = await lookup;
          if (read === undefined) unread = true;
          else {
            remotes = read;
            identity = await this.#resolveRepositoryFromRemotes(project.id, read, options);
          }
        }
        // The folder Octant made for a thread without a Project is no
        // repository until the thread's work gives it a remote.
        if (
          options?.projectId === undefined &&
          project.origin === "scratch" &&
          identity === undefined &&
          !unread &&
          remotes.length === 0
        ) {
          return undefined;
        }
        if (identity !== undefined) {
          const canonical = this.#pullRequestLinks?.canonicalRepository?.(project.id, identity);
          if (canonical !== undefined) {
            identity = { host: identity.host, owner: canonical.owner, name: canonical.name };
          }
        }
        if (identity !== undefined) {
          this.#placeProject(project.id, identity.host);
          this.#unconnectedByProject.delete(String(project.id));
        } else if (unread) {
          // A failed read keeps the host the Project last resolved; with none
          // known, the Project's host is unresolved until a read succeeds.
          if (!this.#hostByProject.has(project.id)) {
            this.#unconnectedByProject.set(String(project.id), {
              atMs: Date.parse(this.#clock()),
              host: { status: "unresolved" },
            });
          }
        } else {
          // A remote that moved or was removed stops naming its old host. A
          // fork's remotes, or none at all, still place the Project on one
          // GitHub host, which every host lookup then agrees on. With no
          // repository to read, it waits for none once it has one again.
          const placed = unconnectedRemotesHost(remotes, this.#admittedHosts());
          this.#placeProject(
            project.id,
            placed.status === "resolved"
              ? placed.host
              : placed.status === "none"
                ? "github.com"
                : undefined,
          );
          this.#githubWaits.delete(project.id);
          this.#unconnectedByProject.set(String(project.id), {
            atMs: Date.parse(this.#clock()),
            host: placed,
          });
        }
        if (identity === undefined) {
          const unconnected = {
            kind: "unconnected",
            projectId: project.id,
            projectName: listedName(project),
          } as const;
          if (unread) this.#unreadable.add(unconnected);
          return unconnected;
        }
        return {
          kind: "connected",
          projectId: project.id,
          projectName: listedName(project),
          repositoryOwner: decodeRepositoryOwner(identity.owner),
          repositoryName: decodeRepositoryName(identity.name),
          ...(identity.host === "github.com" ? {} : { host: identity.host }),
        };
      },
    );
    const connections = resolved.filter(
      (connection): connection is CodeProjectPullRequestConnection => connection !== undefined,
    );
    if (options?.projectId === undefined) {
      // A removed or archived Project stops naming its host: a sign-out on
      // github.com decides whether other hosts exist from this map, and a
      // host no Project uses any more must not spare github.com's revocation.
      // Nor does it wait for anything once it is back.
      const current = new Set(connections.map((connection) => String(connection.projectId)));
      for (const kept of [
        this.#hostByProject,
        this.#githubWaits,
        this.#gitlabWaits,
        this.#unmatchedRemotes,
      ]) {
        for (const projectId of kept.keys()) {
          if (!current.has(projectId)) kept.delete(projectId);
        }
      }
    }
    return connections;
  }

  /**
   * Resolves one canonical GitHub repository from a checkout's observed remotes.
   * Multiple valid GitHub remotes collapse to one identity only when the forge
   * identity owner (or, during refresh, GitHub's base repository node ID) proves
   * every remote points at the same repository (for example a stale second remote
   * still pointing at a repository's pre-rename name). Distinct repositories or
   * any invalid/credentialed remote still fail closed.
   */
  async #resolveRepositoryFromRemotes(
    projectId: ProjectId,
    remotes: ReadonlyArray<{
      readonly name: string;
      readonly fetchUrl: string;
      readonly pushUrl: string;
      readonly credentialed?: boolean;
    }>,
    options?: { readonly forgeLookup?: ForgeLookup; readonly signal?: AbortSignal },
  ): Promise<{ readonly host: string; readonly owner: string; readonly name: string } | undefined> {
    const parsed = parseConnectedGitHubRemotes(remotes, this.#admittedHosts()) ?? [];
    const [only] = parsed;
    // The same owner and name on two hosts are two repositories: never one Project's.
    const host = parsed.every((entry) => entry.host === only?.host) ? only?.host : undefined;
    // With nothing to look up there is nothing to wait for either.
    if (host === undefined || parsed.length === 1) this.#unmatchedRemotes.delete(projectId);
    if (host === undefined || only === undefined) return undefined;
    if (parsed.length === 1) return { host, owner: only.owner, name: only.repository };
    const candidates = parsed.map((entry) => ({ owner: entry.owner, name: entry.repository }));
    const first = candidates[0];
    if (first === undefined) return undefined;
    if (candidates.every((candidate) => this.#areSameRepository(projectId, first, candidate))) {
      const canonical = this.#pullRequestLinks?.canonicalRepository?.(projectId, first);
      return canonical === undefined
        ? { host, ...first }
        : { host, owner: canonical.owner, name: canonical.name };
    }
    if (options?.forgeLookup === undefined || options.signal === undefined) return undefined;
    // A fork beside its upstream is two repositories for good, and a lookup can
    // fail: a list that is opened, and the background read, wait before they put
    // the same question again.
    const asked = candidates.map(({ owner, name }) => `${host}/${owner}/${name}`).join("\n");
    const waits = options.forgeLookup === "when-due";
    const backoff = waitFor(this.#unmatchedRemotes, projectId, asked);
    if (waits && cacheBackoffHolds(backoff, Date.parse(this.#clock()))) return undefined;
    const found = await this.#lookUpAsOne(projectId, host, candidates, options.signal);
    if (found !== undefined || (waits && !options.signal.aborted)) {
      this.#paceRead(this.#unmatchedRemotes, projectId, asked, found !== undefined);
    }
    return found;
  }

  /** The one repository GitHub's node ID proves all these names to be, or undefined. */
  async #lookUpAsOne(
    projectId: ProjectId,
    host: string,
    candidates: ReadonlyArray<{ readonly owner: string; readonly name: string }>,
    signal: AbortSignal,
  ): Promise<{ readonly host: string; readonly owner: string; readonly name: string } | undefined> {
    if (this.#list.observeBaseRepository === undefined) return undefined;
    const resolvedNodes: Array<{
      readonly candidate: { readonly owner: string; readonly name: string };
      readonly nodeId: string;
      readonly canonical?: { readonly owner: string; readonly name: string };
    }> = [];
    for (const candidate of candidates) {
      const observed = await this.#list.observeBaseRepository(
        { projectId, host, ...candidate },
        signal,
      );
      if (observed === undefined) return undefined;
      const split =
        observed.repository === undefined ? undefined : splitRepositoryName(observed.repository);
      resolvedNodes.push({
        candidate,
        nodeId: observed.nodeId,
        ...(split === undefined ? {} : { canonical: split }),
      });
    }
    const sharedNodeId = resolvedNodes[0]?.nodeId;
    if (
      sharedNodeId === undefined ||
      resolvedNodes.some((entry) => entry.nodeId !== sharedNodeId)
    ) {
      return undefined;
    }
    const canonical =
      resolvedNodes.find((entry) => entry.canonical !== undefined)?.canonical ??
      resolvedNodes[0]?.candidate;
    if (canonical === undefined) return undefined;
    for (const entry of resolvedNodes) {
      this.#pullRequestLinks?.recordRepositoryAlias?.({
        projectId,
        baseRepositoryNodeId: sharedNodeId,
        canonicalOwner: canonical.owner,
        canonicalName: canonical.name,
        aliasOwner: entry.candidate.owner,
        aliasName: entry.candidate.name,
      });
    }
    return { host, owner: canonical.owner, name: canonical.name };
  }

  #rememberedRemotes(root: string): ReturnType<CodeProjectPullRequestRemoteSource["remotes"]> {
    const nowMs = Date.parse(this.#clock());
    const remembered = this.#remotesByRoot.get(root);
    if (remembered !== undefined && nowMs - remembered.computedAtMs < REMOTES_MAX_AGE_MS) {
      return remembered.remotes;
    }
    const remotes = this.#remotes.remotes(root);
    this.#remotesByRoot.set(root, { computedAtMs: nowMs, remotes });
    // A read that failed, or answered nothing (git timed out, the volume is
    // not mounted), is not an answer; the next read asks again.
    const forget = () => {
      if (this.#remotesByRoot.get(root)?.remotes === remotes) this.#remotesByRoot.delete(root);
    };
    remotes.then((answer) => {
      if (answer === undefined) forget();
    }, forget);
    return remotes;
  }

  /**
   * A read is a hit when it can answer from the refresh snapshot. A revoked
   * connection is a miss, not a hit: the snapshot is gone and the reader is
   * being told to reconnect rather than being served cached rows.
   */
  #observeListRead(): void {
    if (this.#cache !== undefined && !this.#githubRevoked) {
      this.#cacheStats?.recordHit("pull-request-list");
      return;
    }
    this.#cacheStats?.recordMiss("pull-request-list");
  }

  #authorizedRows(
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
  ): ReadonlyArray<CodeProjectPullRequestRow> {
    if (this.#githubRevoked || this.#cache === undefined) return [];
    const connectedByProject = new Map<
      string,
      Extract<CodeProjectPullRequestConnection, { kind: "connected" }>
    >();
    for (const project of projects) {
      if (project.kind === "connected") {
        connectedByProject.set(String(project.projectId), project);
      }
    }
    const authorized = this.#cache.rows
      .filter((row) => {
        const project = connectedByProject.get(String(row.projectId));
        if (project === undefined) return false;
        return this.#areSameRepository(
          row.projectId,
          { owner: row.repositoryOwner, name: row.repositoryName },
          { owner: project.repositoryOwner, name: project.repositoryName },
        );
      })
      .map((row) => this.#canonicalizeRow(row));
    return this.#mergeRows(authorized, []);
  }

  /**
   * What is held of these Projects, for the next list to keep. A folder that could
   * not be read says nothing of its Project, which shows its rows again once it can,
   * as far as the others left them room.
   */
  #heldRows(
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
    unreadable: ReadonlySet<string>,
  ): ReadonlyArray<CodeProjectPullRequestRow> {
    const held = this.#authorizedRows(projects);
    if (unreadable.size === 0 || this.#githubRevoked) return held;
    return this.#mergeRows(
      held,
      (this.#cache?.rows ?? []).filter((row) => unreadable.has(String(row.projectId))),
    );
  }

  #authorizedActiveRows(
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
  ): ReadonlyArray<CodeProjectPullRequestRow> {
    return this.#authorizedRows(projects).filter((row) => row.state === "open");
  }

  #queryFreshness(): CodeProjectPullRequestFreshness {
    if (this.#githubRevoked) {
      return {
        status: "stale",
        staleReason: "disconnected",
        ...(this.#freshness.lastSuccessfulRefreshAt === undefined
          ? {}
          : { lastSuccessfulRefreshAt: this.#freshness.lastSuccessfulRefreshAt }),
      };
    }
    return this.#freshness;
  }

  /** The list as the snapshot holds it, for an answer that read nothing. */
  #snapshotView(
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
  ): CodeProjectPullRequestView {
    return this.#cachedView({
      query: { version: 1 },
      projects,
      rows: this.#authorizedActiveRows(projects),
      freshness: this.#queryFreshness(),
    });
  }

  #staleView(input: {
    readonly projects: ReadonlyArray<CodeProjectPullRequestConnection>;
    readonly reason: CodeProjectPullRequestStaleReason;
    readonly retryAfter?: UtcTimestamp;
  }): CodeProjectPullRequestView {
    this.#freshness = {
      status: "stale",
      staleReason: input.reason,
      ...(this.#cache === undefined
        ? {}
        : { lastSuccessfulRefreshAt: this.#cache.lastSuccessfulRefreshAt }),
      ...(input.retryAfter === undefined ? {} : { retryAfter: input.retryAfter }),
    };
    return this.#cachedView({
      query: { version: 1 },
      projects: input.projects,
      rows: this.#authorizedActiveRows(input.projects),
      freshness: this.#freshness,
    });
  }

  #row(
    project: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    row: ForgeActivePullRequestRow,
    threads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
    resolved?: {
      readonly owner: string;
      readonly name: string;
      readonly recordedLink?: PullRequestLinkRecord;
    },
  ): CodeProjectPullRequestRow {
    const repositoryOwner = decodeRepositoryOwner(resolved?.owner ?? project.repositoryOwner);
    const repositoryName = decodeRepositoryName(resolved?.name ?? project.repositoryName);
    const link =
      resolved?.recordedLink ??
      this.#resolveLink({
        projectId: project.projectId,
        repositoryOwner,
        repositoryName,
        number: row.number,
        ...(row.pullRequestNodeId === undefined
          ? {}
          : { pullRequestNodeId: row.pullRequestNodeId }),
      });
    return {
      projectId: project.projectId,
      projectName: project.projectName,
      repositoryOwner,
      repositoryName,
      number: row.number,
      title: row.title,
      draft: row.draft,
      state: row.state,
      mergeability: row.mergeability,
      author: row.author,
      baseBranch: row.baseBranch,
      headBranch: row.headBranch,
      ...(row.headSha === undefined ? {} : { headSha: row.headSha }),
      updatedAt: row.updatedAt,
      ...(row.createdAt === undefined ? {} : { createdAt: row.createdAt }),
      checks: row.checks,
      review: row.review,
      ...(row.reviewRequestedFrom.length === 0
        ? {}
        : { reviewRequestedFrom: row.reviewRequestedFrom }),
      ...(row.failingChecks.length === 0
        ? {}
        : {
            failingChecks: row.failingChecks.map((check) => ({
              name: check.name,
              ...(check.completedAt === undefined ? {} : { completedAt: check.completedAt }),
            })),
          }),
      ...(row.crossRepository ? { crossRepository: true } : {}),
      ...(row.additions === undefined ? {} : { additions: row.additions }),
      ...(row.deletions === undefined ? {} : { deletions: row.deletions }),
      ...(row.checkCounts === undefined ? {} : { checkCounts: row.checkCounts }),
      ...(row.checkRuns === undefined || row.checkRuns.length === 0
        ? {}
        : {
            checkRuns: row.checkRuns
              .slice(0, MAX_PULL_REQUEST_CHECK_RUNS)
              .map((check) => ({ ...check })),
            ...(row.checkRunsTruncated === true ||
            row.checkRuns.length > MAX_PULL_REQUEST_CHECK_RUNS
              ? { checkRunsTruncated: true }
              : {}),
          }),
      ...(row.merging === undefined ? {} : { merging: row.merging }),
      ...(link === undefined ? {} : { linkId: link.linkId }),
      linkedThreads: this.#matchThreads(
        project,
        {
          owner: repositoryOwner,
          name: repositoryName,
          number: row.number,
          headBranch: row.headBranch,
          title: row.title,
          ...(row.pullRequestNodeId === undefined
            ? {}
            : { pullRequestNodeId: row.pullRequestNodeId }),
          ...(link === undefined ? {} : { recordedLink: link }),
        },
        threads,
      ),
    };
  }

  /** Every pull request the journal knows a thread of these Projects for, newest first. */
  #knownRows(
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
    threads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
  ): ReadonlyArray<CodeProjectPullRequestRow> {
    const rows: CodeProjectPullRequestRow[] = [];
    const threadById = new Map(threads.map((thread) => [thread.threadId, thread] as const));
    for (const project of projects) {
      if (project.kind !== "connected") continue;
      for (const link of this.#pullRequestLinks?.listForProject?.(project.projectId) ?? []) {
        if (link.forge !== "github") continue;
        if (
          !this.#areSameRepository(
            project.projectId,
            { owner: link.repositoryOwner, name: link.repositoryName },
            { owner: project.repositoryOwner, name: project.repositoryName },
          )
        ) {
          continue;
        }
        // A person's unlink wins over a recorded link too.
        const linkedThreads = link.threadIds
          .flatMap((id) => {
            const fact = threadById.get(String(id));
            return fact === undefined ||
              this.#unlinkedFrom(fact, project.projectId, {
                repository: { owner: link.repositoryOwner, name: link.repositoryName },
                number: link.number,
              })
              ? []
              : [
                  this.#linkedThread(fact, project.projectId, {
                    repository: { owner: link.repositoryOwner, name: link.repositoryName },
                    number: link.number,
                    ...(link.headBranch === undefined ? {} : { headBranch: link.headBranch }),
                  }),
                ];
          })
          .slice(0, MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS);
        if (linkedThreads.length === 0) continue;
        rows.push({
          projectId: project.projectId,
          projectName: project.projectName,
          repositoryOwner: decodeRepositoryOwner(link.repositoryOwner),
          repositoryName: decodeRepositoryName(link.repositoryName),
          number: link.number,
          title: `Pull request #${link.number}`,
          draft: false,
          state: "unknown",
          mergeability: "unknown",
          author: "Unknown author",
          baseBranch: link.baseBranch ?? "unknown",
          headBranch: link.headBranch ?? "unknown",
          updatedAt: link.linkedAt,
          checks: "unknown",
          review: "unknown",
          linkId: link.linkId,
          linkedThreads,
        });
      }
      for (const thread of threads) {
        if (thread.projectId !== String(project.projectId)) continue;
        for (const identity of thread.pullRequestNumbers ?? []) {
          // A number from Octant's own operations is in the thread's own
          // repository; one a tool call wrote to names its repository.
          const repository = identity.repository ?? thread.repository;
          // A pull request on another host is another repository's, however
          // its owner and name read.
          if (
            identity.repository?.host !== undefined &&
            identity.repository.host !== this.repositoryHost(project.projectId)
          ) {
            continue;
          }
          if (
            !this.#areSameRepository(project.projectId, repository, {
              owner: project.repositoryOwner,
              name: project.repositoryName,
            })
          ) {
            continue;
          }
          if (
            this.#unlinkedFrom(thread, project.projectId, { repository, number: identity.number })
          ) {
            continue;
          }
          const link = this.#resolveLink({
            projectId: project.projectId,
            repositoryOwner: repository.owner,
            repositoryName: repository.name,
            number: identity.number,
          });
          rows.push({
            projectId: project.projectId,
            projectName: project.projectName,
            repositoryOwner: decodeRepositoryOwner(
              link?.repositoryOwner ?? project.repositoryOwner,
            ),
            repositoryName: decodeRepositoryName(link?.repositoryName ?? project.repositoryName),
            number: identity.number,
            title: `Pull request #${identity.number}`,
            draft: false,
            state: "unknown",
            mergeability: "unknown",
            author: "Unknown author",
            baseBranch: link?.baseBranch ?? "unknown",
            // A pull request the thread only read is someone else's work, so
            // its head is not assumed to be the thread's branch.
            headBranch:
              link?.headBranch ??
              (identity.viewedOnly === true ? undefined : thread.deliveryBranch) ??
              "unknown",
            updatedAt: identity.observedAt,
            checks: "unknown",
            review: "unknown",
            ...(link === undefined ? {} : { linkId: link.linkId }),
            linkedThreads: [
              this.#linkedThread(thread, project.projectId, {
                repository,
                number: identity.number,
                ...(link?.headBranch === undefined ? {} : { headBranch: link.headBranch }),
              }),
            ],
          });
        }
      }
    }
    return this.#newestFirst(this.#mergeRows([], rows).map((row) => this.#withReadDetail(row)));
  }

  /**
   * A row known only from a thread, with what the pull request's own page last
   * read of it. The list has not read it yet, and the page's answer is here.
   */
  #withReadDetail(row: CodeProjectPullRequestRow): CodeProjectPullRequestRow {
    const detail = (
      this.#detailCache.get(this.#detailCacheKey(row)) ?? this.#detailCache.get(detailKey(row))
    )?.detail;
    if (detail === undefined) return row;
    return {
      ...row,
      title: detail.title === "" ? row.title : detail.title,
      draft: detail.pullRequestState === "draft",
      state: detail.pullRequestState === "draft" ? "open" : detail.pullRequestState,
      mergeability: detail.mergeability ?? "unknown",
      author: detail.author === "" ? row.author : detail.author,
      baseBranch: detail.baseBranch,
      headBranch: detail.headBranch,
      updatedAt: detail.updatedAt ?? row.updatedAt,
      checks: summarizeObservedChecks(detail.checks),
      review: summarizeObservedReviews(detail.reviews),
    };
  }

  #rowFromObserved(
    project: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    observed: Extract<ForgePullRequestReviewResult, { readonly status: "observed" }>,
    threads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
    knownObservedAt: string,
    recordedLink?: PullRequestLinkRecord,
  ): CodeProjectPullRequestRow {
    const pullRequest = observed.pullRequest;
    const canonical = splitRepositoryName(
      pullRequest.canonicalBaseRepository ?? pullRequest.baseRepository,
    );
    const repositoryOwner = decodeRepositoryOwner(
      recordedLink?.repositoryOwner ?? canonical?.owner ?? project.repositoryOwner,
    );
    const repositoryName = decodeRepositoryName(
      recordedLink?.repositoryName ?? canonical?.name ?? project.repositoryName,
    );
    const link =
      recordedLink ??
      this.#resolveLink({
        projectId: project.projectId,
        repositoryOwner,
        repositoryName,
        number: pullRequest.number,
        ...(pullRequest.pullRequestNodeId === undefined
          ? {}
          : { pullRequestNodeId: pullRequest.pullRequestNodeId }),
      });
    const state = pullRequest.state === "draft" ? "open" : pullRequest.state;
    return {
      projectId: project.projectId,
      projectName: project.projectName,
      repositoryOwner,
      repositoryName,
      number: pullRequest.number,
      title: pullRequest.title === "" ? `Pull request #${pullRequest.number}` : pullRequest.title,
      draft: pullRequest.state === "draft",
      state,
      mergeability: pullRequest.mergeability ?? "unknown",
      author: pullRequest.author === "" ? "Unknown author" : pullRequest.author,
      baseBranch: pullRequest.baseBranch,
      headBranch: pullRequest.headBranch,
      updatedAt: pullRequest.updatedAt ?? knownObservedAt,
      checks: summarizeObservedChecks(observed.checks),
      review: summarizeObservedReviews(observed.reviews),
      ...(pullRequest.additions === undefined ? {} : { additions: pullRequest.additions }),
      ...(pullRequest.deletions === undefined ? {} : { deletions: pullRequest.deletions }),
      ...(pullRequest.checkCounts === undefined ? {} : { checkCounts: pullRequest.checkCounts }),
      ...(observed.checks.length === 0
        ? {}
        : {
            checkRuns: prioritizeCheckRuns(observed.checks),
            ...(observed.checksTruncated === true ||
            observed.checks.length > MAX_PULL_REQUEST_CHECK_RUNS
              ? { checkRunsTruncated: true }
              : {}),
          }),
      ...(pullRequest.merging === undefined ? {} : { merging: pullRequest.merging }),
      ...(link === undefined ? {} : { linkId: link.linkId }),
      linkedThreads: this.#matchThreads(
        project,
        {
          owner: repositoryOwner,
          name: repositoryName,
          number: pullRequest.number,
          headBranch: pullRequest.headBranch,
          title: pullRequest.title,
          ...(pullRequest.pullRequestNodeId === undefined
            ? {}
            : { pullRequestNodeId: pullRequest.pullRequestNodeId }),
          ...(link === undefined ? {} : { recordedLink: link }),
        },
        threads,
      ),
    };
  }

  /** The view of what GitHub's last refresh holds, without reaching GitHub. */
  #cachedView(input: {
    readonly query: CodeProjectPullRequestQuery;
    readonly projects: ReadonlyArray<CodeProjectPullRequestConnection>;
    readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
    readonly freshness: CodeProjectPullRequestFreshness;
  }): CodeProjectPullRequestView {
    return this.#view({
      ...input,
      repositoriesTruncated: this.#cache?.repositoriesTruncated ?? false,
    });
  }

  #view(input: {
    readonly query: CodeProjectPullRequestQuery;
    readonly projects: ReadonlyArray<CodeProjectPullRequestConnection>;
    readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
    readonly repositoriesTruncated: boolean;
    readonly freshness: CodeProjectPullRequestFreshness;
  }): CodeProjectPullRequestView {
    return decodeCodeProjectPullRequestView({
      version: 1,
      query: input.query,
      projects: input.projects,
      // A host whose login was found signed out shows none of its pull requests.
      rows: input.rows.filter((row) => !this.#revokedFor(row.projectId)),
      repositoriesTruncated: input.repositoriesTruncated,
      pullRequestsTruncated: input.projects.some(
        (project) =>
          project.kind === "connected" && this.#cutProjects.has(String(project.projectId)),
      ),
      freshness: input.freshness,
      projectFreshness: input.projects.map((project) => ({
        projectId: project.projectId,
        freshness: this.#projectFreshnessFor(project),
      })),
      ...(this.#backgroundRefresh.size === 0
        ? {}
        : {
            backgroundRefresh: input.projects.flatMap((project) => {
              const state = this.#backgroundRefresh.get(String(project.projectId));
              return state === undefined ? [] : [state];
            }),
          }),
      generatedAt: decodeUtcTimestamp(this.#clock()),
    });
  }

  #projectFreshnessFor(project: CodeProjectPullRequestConnection): CodeProjectPullRequestFreshness {
    if (project.kind !== "connected") return { status: "empty" };
    if (this.#githubRevoked) {
      const previous = this.#projectFreshness.get(projectFreshnessKey(project));
      return {
        status: "stale",
        staleReason: "disconnected",
        ...(previous?.lastSuccessfulRefreshAt === undefined
          ? {}
          : { lastSuccessfulRefreshAt: previous.lastSuccessfulRefreshAt }),
      };
    }
    return this.#projectFreshness.get(projectFreshnessKey(project)) ?? { status: "empty" };
  }

  #markProjectStale(
    project: Extract<CodeProjectPullRequestConnection, { readonly kind: "connected" }>,
    reason: CodeProjectPullRequestStaleReason,
    retryAfter: UtcTimestamp | undefined,
  ): void {
    const key = projectFreshnessKey(project);
    const previous = this.#projectFreshness.get(key);
    this.#projectFreshness.set(key, {
      status: "stale",
      staleReason: reason,
      ...(previous?.lastSuccessfulRefreshAt === undefined
        ? {}
        : { lastSuccessfulRefreshAt: previous.lastSuccessfulRefreshAt }),
      ...(retryAfter === undefined ? {} : { retryAfter }),
    });
  }

  #authorizedConnection(
    projects: ReadonlyArray<CodeProjectPullRequestConnection>,
    identity: {
      readonly projectId: ProjectId;
      readonly repositoryOwner: string;
      readonly repositoryName: string;
    },
  ): Extract<CodeProjectPullRequestConnection, { kind: "connected" }> | undefined {
    const project = projects.find(
      (entry) => String(entry.projectId) === String(identity.projectId),
    );
    if (project === undefined || project.kind !== "connected") return undefined;
    if (
      !this.#areSameRepository(
        identity.projectId,
        { owner: project.repositoryOwner, name: project.repositoryName },
        { owner: identity.repositoryOwner, name: identity.repositoryName },
      )
    ) {
      return undefined;
    }
    return project;
  }

  #restoreSnapshot(snapshot: StoredCodeProjectPullRequestSnapshot): void {
    for (const entry of snapshot.projectLogins)
      this.#projectLogins.set(entry.projectId, entry.profile);
    this.#cache = {
      rows: snapshot.rows,
      lastSuccessfulRefreshAt: decodeUtcTimestamp(snapshot.lastSuccessfulRefreshAt),
      repositoriesTruncated: snapshot.repositoriesTruncated,
    };
    // The file does not say which Project was cut, so each one stands as cut
    // until it is read again.
    if (snapshot.pullRequestsTruncated) {
      this.#cutProjects = new Set(snapshot.rows.map((row) => String(row.projectId)));
    }
    this.#freshness = snapshot.freshness;
    for (const entry of snapshot.projectFreshness) {
      this.#projectFreshness.set(entry.key, entry.freshness);
    }
    for (const key of snapshot.settledByPage ?? []) this.#settledByPage.add(key);
  }

  #persistSnapshot(): void {
    if (this.#cache === undefined || this.#snapshotStore === undefined) return;
    this.#snapshotStore.save({
      projectLogins: [...this.#projectLogins].map(([projectId, profile]) => ({
        projectId,
        profile,
      })),
      rows: this.#cache.rows,
      lastSuccessfulRefreshAt: this.#cache.lastSuccessfulRefreshAt,
      repositoriesTruncated: this.#cache.repositoriesTruncated,
      pullRequestsTruncated: this.#cutProjects.size > 0,
      freshness: this.#freshness,
      projectFreshness: [...this.#projectFreshness].map(([key, freshness]) => ({
        key,
        freshness,
      })),
      settledByPage: this.#cache.rows
        .map((row) => this.#rowIdentityKey(row))
        .filter((key) => this.#settledByPage.has(key)),
    });
  }

  #detailQueryFreshness(query: CodeProjectPullRequestDetailQuery): CodeProjectPullRequestFreshness {
    const key = this.#detailCacheKey(query);
    const current = this.#detailFreshness.get(key) ?? this.#detailFreshness.get(detailKey(query));
    if (this.#githubRevoked) {
      return {
        status: "stale",
        staleReason: "disconnected",
        ...(current?.lastSuccessfulRefreshAt === undefined
          ? {}
          : { lastSuccessfulRefreshAt: current.lastSuccessfulRefreshAt }),
      };
    }
    return current ?? { status: "empty" };
  }

  #disconnectedDetail(query: CodeProjectPullRequestDetailQuery): CodeProjectPullRequestDetailView {
    return this.#detailView({
      query,
      detail: { state: "unavailable" },
      freshness: {
        status: "stale",
        staleReason: this.#revokedProjects.has(query.projectId)
          ? "github-signed-out"
          : "disconnected",
      },
      linkedThreads: [],
    });
  }

  #staleDetailView(input: {
    readonly query: CodeProjectPullRequestDetailQuery;
    readonly authorized: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>;
    readonly reason: CodeProjectPullRequestStaleReason;
  }): Promise<CodeProjectPullRequestDetailView> {
    const key = this.#detailCacheKey(input.query);
    const cached = this.#detailCache.get(key) ?? this.#detailCache.get(detailKey(input.query));
    this.#detailFreshness.set(key, {
      status: "stale",
      staleReason: input.reason,
      ...(cached === undefined ? {} : { lastSuccessfulRefreshAt: cached.lastSuccessfulRefreshAt }),
    });
    if (cached === undefined) {
      return Promise.resolve(
        this.#detailView({
          query: input.query,
          detail: { state: "unavailable" },
          freshness: this.#detailFreshness.get(key) ?? {
            status: "stale",
            staleReason: input.reason,
          },
          linkedThreads: [],
        }),
      );
    }
    const current = this.#readCurrent(input.query.projectId);
    return this.#threads.list().then((threads) =>
      !current()
        ? this.#disconnectedDetail(input.query)
        : this.#detailView({
            query: input.query,
            detail: cached.detail,
            freshness: this.#detailFreshness.get(key) ?? {
              status: "stale",
              staleReason: input.reason,
            },
            linkedThreads: this.#linkedThreads(input.authorized, cached.detail, threads),
          }),
    );
  }

  #observedDetail(
    observed: Extract<ForgePullRequestReviewResult, { readonly status: "observed" }>,
  ): CodeProjectPullRequestDetailObserved {
    const bodySha256 = createHash("sha256").update(observed.description, "utf8").digest("hex");
    return {
      state: "observed",
      freshness: observed.freshness,
      ambiguous: observed.ambiguous,
      staleSections: [...observed.staleSections],
      number: observed.pullRequest.number,
      url: observed.pullRequest.url,
      title: observed.pullRequest.title,
      pullRequestState: observed.pullRequest.state,
      baseRepository:
        observed.pullRequest.canonicalBaseRepository ?? observed.pullRequest.baseRepository,
      baseBranch: observed.pullRequest.baseBranch,
      headRepository: observed.pullRequest.headRepository,
      headBranch: observed.pullRequest.headBranch,
      headSha: observed.pullRequest.headSha,
      author: observed.pullRequest.author,
      ...(observed.pullRequest.mergeability === undefined
        ? {}
        : { mergeability: observed.pullRequest.mergeability }),
      matchesDeliveryBranch: false,
      description: observed.description,
      bodySha256,
      ...(observed.pullRequest.updatedAt === undefined
        ? {}
        : { updatedAt: observed.pullRequest.updatedAt }),
      ...(observed.pullRequest.pullRequestNodeId === undefined
        ? {}
        : { pullRequestNodeId: observed.pullRequest.pullRequestNodeId }),
      ...(observed.reactions === undefined || observed.reactions.length === 0
        ? {}
        : { reactions: observed.reactions.map((group) => ({ ...group })) }),
      diff: observed.diff,
      diffTruncated: observed.diffTruncated,
      commits: observed.commits.map((commit) => ({ ...commit })),
      files: observed.files.map((file) => ({ ...file })),
      checks: observed.checks.map((check) => ({ ...check })),
      ...(observed.pullRequest.checkCounts === undefined
        ? {}
        : { checkCounts: observed.pullRequest.checkCounts }),
      ...(observed.checksTruncated === true ? { checksTruncated: true } : {}),
      reviews: observed.reviews.map((review) => ({
        ...review,
        ...(review.reactions === undefined
          ? {}
          : { reactions: review.reactions.map((group) => ({ ...group })) }),
      })),
      comments: observed.comments.map((comment) => ({
        ...comment,
        ...(comment.reactions === undefined
          ? {}
          : { reactions: comment.reactions.map((group) => ({ ...group })) }),
      })),
    };
  }

  /**
   * Records a confirmed merge — and each issue closure the pull request is
   * proved to have caused — once per matched linked thread. The observation
   * is a fact the journal already watched; recording is best-effort so a
   * failed append never fails the refresh that surfaced it.
   */
  async #recordActiveRowLink(
    repository: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    row: ForgeActivePullRequestRow,
    linkedThreads: ReadonlyArray<{ readonly threadId: ThreadId; readonly title: string }>,
    allThreads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
    signal: AbortSignal,
  ): Promise<PullRequestLinkRecord | undefined> {
    if (this.#pullRequestLinks === undefined) return undefined;
    const canonical =
      row.baseRepository === undefined ? undefined : splitRepositoryName(row.baseRepository);
    const repositoryOwner = canonical?.owner ?? repository.repositoryOwner;
    const repositoryName = canonical?.name ?? repository.repositoryName;
    const lookupRepo = this.#lookupRepositoryForLink(
      repository,
      repositoryOwner,
      repositoryName,
      linkedThreads,
      allThreads,
    );
    const result = await this.#pullRequestLinks
      .recordObservation(
        {
          projectId: repository.projectId,
          host: this.repositoryHost(repository.projectId),
          repositoryOwner,
          repositoryName,
          ...(lookupRepo === undefined
            ? {}
            : {
                lookupRepositoryOwner: lookupRepo.owner,
                lookupRepositoryName: lookupRepo.name,
              }),
          number: row.number,
          url: row.url,
          baseBranch: row.baseBranch,
          headBranch: row.headBranch,
          ...(row.pullRequestNodeId === undefined
            ? {}
            : { pullRequestNodeId: row.pullRequestNodeId }),
          ...(row.baseRepositoryNodeId === undefined
            ? {}
            : { baseRepositoryNodeId: row.baseRepositoryNodeId }),
          threadIds: linkedThreads.map((thread) => thread.threadId),
          onlyIfKnown: linkedThreads.length === 0,
        },
        signal,
      )
      .catch(() => undefined);
    return result !== undefined && result.status !== "ignored" ? result.link : undefined;
  }

  async #recordObservedLink(
    repository: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    observed: Extract<ForgePullRequestReviewResult, { status: "observed" }>,
    linkedThreads: ReadonlyArray<{ readonly threadId: ThreadId; readonly title: string }>,
    allThreads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
    signal: AbortSignal,
  ): Promise<PullRequestLinkRecord | undefined> {
    if (this.#pullRequestLinks === undefined) return undefined;
    const pullRequest = observed.pullRequest;
    const canonical = splitRepositoryName(
      pullRequest.canonicalBaseRepository ?? pullRequest.baseRepository,
    );
    const repositoryOwner = canonical?.owner ?? repository.repositoryOwner;
    const repositoryName = canonical?.name ?? repository.repositoryName;
    const lookupRepo = this.#lookupRepositoryForLink(
      repository,
      repositoryOwner,
      repositoryName,
      linkedThreads,
      allThreads,
    );
    const result = await this.#pullRequestLinks
      .recordObservation(
        {
          projectId: repository.projectId,
          host: this.repositoryHost(repository.projectId),
          repositoryOwner,
          repositoryName,
          ...(lookupRepo === undefined
            ? {}
            : {
                lookupRepositoryOwner: lookupRepo.owner,
                lookupRepositoryName: lookupRepo.name,
              }),
          number: pullRequest.number,
          url: pullRequest.url,
          baseBranch: pullRequest.baseBranch,
          ...(pullRequest.headRepository === "" ? {} : { headOwner: pullRequest.headRepository }),
          headBranch: pullRequest.headBranch,
          ...(pullRequest.pullRequestNodeId === undefined
            ? {}
            : { pullRequestNodeId: pullRequest.pullRequestNodeId }),
          ...(pullRequest.baseRepositoryNodeId === undefined
            ? {}
            : { baseRepositoryNodeId: pullRequest.baseRepositoryNodeId }),
          threadIds: linkedThreads.map((thread) => thread.threadId),
          onlyIfKnown: linkedThreads.length === 0,
        },
        signal,
      )
      .catch(() => undefined);
    return result !== undefined && result.status !== "ignored" ? result.link : undefined;
  }

  async #recordObservedDelivery(
    repository: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    observed: Extract<ForgePullRequestReviewResult, { status: "observed" }>,
    linkedThreads: ReadonlyArray<{ readonly threadId: ThreadId; readonly title: string }>,
    signal: AbortSignal,
  ): Promise<void> {
    if (this.#recordDelivery === undefined) return;
    const pullRequest = observed.pullRequest;
    if (
      pullRequest.state !== "merged" ||
      pullRequest.mergedAt === undefined ||
      pullRequest.mergedBy === undefined
    )
      return;
    // `gh` exports `…:00Z` without the milliseconds UtcTimestamp requires;
    // an unparseable stamp skips the observation rather than sinking it.
    const mergedAt = deliveryOccurredAt(pullRequest.mergedAt);
    if (mergedAt === undefined) return;
    const mergedTitle = deliveryTitleBytes(pullRequest.title);
    for (const thread of linkedThreads) {
      try {
        this.#recordDelivery(
          decodeActivityDeliveryObserved({
            kind: "prs-merged",
            projectId: repository.projectId,
            ...(repository.host === undefined ? {} : { host: repository.host }),
            threadId: thread.threadId,
            repositoryOwner: repository.repositoryOwner,
            repositoryName: repository.repositoryName,
            number: pullRequest.number,
            ...(mergedTitle === undefined ? {} : { title: mergedTitle }),
            occurredAt: mergedAt,
            mergedBy: pullRequest.mergedBy,
          }),
        );
      } catch {
        // A malformed or rejected record must not fail the refresh.
      }
    }
    // One confirmation read per closing issue, bounded — not one per
    // thread×issue pair — then the same proven closure is journaled for
    // every linked thread that witnessed it.
    const issueNumbers = [...new Set(pullRequest.closingIssueNumbers ?? [])];
    if (issueNumbers.length === 0 || this.#detail.observeIssueClosure === undefined) return;
    const closures = await mapConcurrentOrdered(
      issueNumbers,
      GITHUB_READ_CONCURRENCY,
      (issueNumber) =>
        this.#confirmedIssueClosure(repository, pullRequest.number, issueNumber, signal),
    );
    for (const closure of closures) {
      if (closure === undefined) continue;
      const closedAt = deliveryOccurredAt(closure.closedAt);
      if (closedAt === undefined) continue;
      const title = deliveryTitleBytes(closure.title);
      for (const thread of linkedThreads) {
        try {
          this.#recordDelivery(
            decodeActivityDeliveryObserved({
              kind: "issues-closed",
              projectId: repository.projectId,
              ...(repository.host === undefined ? {} : { host: repository.host }),
              threadId: thread.threadId,
              repositoryOwner: repository.repositoryOwner,
              repositoryName: repository.repositoryName,
              number: closure.issueNumber,
              ...(title === undefined ? {} : { title }),
              occurredAt: closedAt,
              closingPullRequest: {
                repositoryOwner: repository.repositoryOwner,
                repositoryName: repository.repositoryName,
                number: pullRequest.number,
              },
            }),
          );
        } catch {
          // A malformed or rejected record must not fail the refresh.
        }
      }
    }
  }

  /**
   * The issue's own `ClosedEvent` confirmation, or undefined when the port
   * cannot read it, the closer is not this pull request, or the read fails —
   * one failed confirmation never drops the others.
   */
  async #confirmedIssueClosure(
    repository: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    closerNumber: number,
    issueNumber: number,
    signal: AbortSignal,
  ): Promise<
    { readonly issueNumber: number; readonly closedAt: string; readonly title: string } | undefined
  > {
    try {
      const closure = await this.#detail.observeIssueClosure?.(
        {
          projectId: repository.projectId,
          host: this.repositoryHost(repository.projectId),
          owner: repository.repositoryOwner,
          name: repository.repositoryName,
          issueNumber,
          closerNumber,
        },
        signal,
      );
      return closure === undefined ? undefined : { issueNumber, ...closure };
    } catch {
      return undefined;
    }
  }

  #linkedThreads(
    project: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    detail: Extract<CodeProjectPullRequestDetail, { readonly state: "observed" }>,
    threads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
    extra?: {
      readonly pullRequestNodeId?: string;
      readonly recordedLink?: PullRequestLinkRecord;
    },
  ) {
    const canonical = splitRepositoryName(detail.baseRepository);
    return this.#matchThreads(
      project,
      {
        owner: canonical?.owner ?? project.repositoryOwner,
        name: canonical?.name ?? project.repositoryName,
        number: detail.number,
        headBranch: detail.headBranch,
        title: detail.title,
        ...(extra?.pullRequestNodeId === undefined
          ? {}
          : { pullRequestNodeId: extra.pullRequestNodeId }),
        ...(extra?.recordedLink === undefined ? {} : { recordedLink: extra.recordedLink }),
      },
      threads,
    );
  }

  #matchThreads(
    project: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    target: {
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly headBranch: string;
      readonly title: string;
      readonly pullRequestNodeId?: string;
      readonly recordedLink?: PullRequestLinkRecord;
    },
    threads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
  ): ReadonlyArray<CheckoutProjectPullRequestLinkedThread> {
    const link =
      target.recordedLink ??
      this.#resolveLink({
        projectId: project.projectId,
        repositoryOwner: target.owner,
        repositoryName: target.name,
        number: target.number,
        ...(target.pullRequestNodeId === undefined
          ? {}
          : { pullRequestNodeId: target.pullRequestNodeId }),
      }) ??
      this.#resolveLink({
        projectId: project.projectId,
        repositoryOwner: project.repositoryOwner,
        repositoryName: project.repositoryName,
        number: target.number,
        ...(target.pullRequestNodeId === undefined
          ? {}
          : { pullRequestNodeId: target.pullRequestNodeId }),
      });
    const threadById = new Map(threads.map((thread) => [thread.threadId, thread] as const));
    const matched: CheckoutProjectPullRequestLinkedThread[] = [];
    const seen = new Set<string>();
    const pullRequest = {
      repository: { owner: target.owner, name: target.name },
      number: target.number,
      headBranch: target.headBranch,
    };
    const add = (fact: CheckoutProjectLinkedThreadFact) => {
      if (
        seen.has(fact.threadId) ||
        matched.length >= MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS
      ) {
        return;
      }
      seen.add(fact.threadId);
      matched.push(this.#linkedThread(fact, project.projectId, pullRequest));
    };
    if (link !== undefined) {
      for (const id of link.threadIds) {
        const fact = threadById.get(String(id));
        // A person's unlink wins over a recorded link, as over every other
        // linking evidence, until the thread touches the pull request again.
        if (
          fact !== undefined &&
          !this.#unlinkedFrom(fact, project.projectId, {
            repository: { owner: target.owner, name: target.name },
            number: target.number,
          })
        ) {
          add(fact);
        }
      }
    }
    for (const thread of matchLinkedThreadsToPullRequest({
      pullRequest: {
        repository: { owner: target.owner, name: target.name },
        projectId: String(project.projectId),
        number: target.number,
        headBranch: target.headBranch,
        title: target.title,
      },
      threads,
      sameRepository: (left, right) => this.#areSameRepository(project.projectId, left, right),
    })) {
      const fact = threadById.get(thread.threadId);
      if (fact !== undefined) add(fact);
    }
    return matched;
  }

  /**
   * A thread as a pull request lists it, marked when reads alone link it. The
   * mark is worked out from the thread's journal each time, so a link recorded
   * while the thread had only read the pull request loses it once the thread
   * writes to it.
   */
  #linkedThread(
    thread: CheckoutProjectLinkedThreadFact,
    projectId: ProjectId,
    pullRequest: Parameters<typeof threadOnlyViewedPullRequest>[1],
  ): CheckoutProjectPullRequestLinkedThread {
    const same: Parameters<typeof threadOnlyViewedPullRequest>[2] = (left, right) =>
      this.#areSameRepository(projectId, left, right);
    const viewedOnly = threadOnlyViewedPullRequest(thread, pullRequest, same);
    const byPerson = threadOpenedPullRequestByPerson(thread, pullRequest, same);
    return {
      threadId: decodeThreadId(thread.threadId),
      title: thread.title,
      ...(viewedOnly ? { viewedOnly: true as const } : {}),
      ...(byPerson
        ? { openedByPerson: { checkoutId: decodeCodeCheckoutId(thread.checkoutId) } }
        : {}),
    };
  }

  #lookupRepositoryForLink(
    repository: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    canonicalOwner: string,
    canonicalName: string,
    linkedThreads: ReadonlyArray<{ readonly threadId: ThreadId; readonly title: string }>,
    allThreads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
  ): { readonly owner: string; readonly name: string } | undefined {
    const differs = (owner: string, name: string) =>
      owner.toLowerCase() !== canonicalOwner.toLowerCase() ||
      name.toLowerCase() !== canonicalName.toLowerCase();
    if (differs(repository.repositoryOwner, repository.repositoryName)) {
      return { owner: repository.repositoryOwner, name: repository.repositoryName };
    }
    const linkedIds = new Set(linkedThreads.map((t) => String(t.threadId)));
    for (const thread of allThreads) {
      if (!linkedIds.has(thread.threadId)) continue;
      if (differs(thread.repository.owner, thread.repository.name)) {
        return thread.repository;
      }
    }
    return undefined;
  }

  async #reconcileRenamedProjectRepositories(
    projectId: ProjectId,
    canonical: { readonly nodeId: string; readonly owner: string; readonly name: string },
    threads: ReadonlyArray<CheckoutProjectLinkedThreadFact>,
    signal: AbortSignal,
  ): Promise<void> {
    if (
      this.#pullRequestLinks?.recordRepositoryAlias === undefined ||
      this.#list.observeBaseRepository === undefined
    ) {
      return;
    }
    const candidates = new Map<string, { readonly owner: string; readonly name: string }>();
    const consider = (owner: string, name: string) => {
      if (this.#areSameRepository(projectId, { owner, name }, canonical)) return;
      const key = `${owner.toLowerCase()}/${name.toLowerCase()}`;
      if (!candidates.has(key)) candidates.set(key, { owner, name });
    };
    for (const link of this.#pullRequestLinks.listForProject?.(projectId) ?? []) {
      consider(link.repositoryOwner, link.repositoryName);
    }
    for (const thread of threads) {
      if (thread.projectId === String(projectId)) {
        consider(thread.repository.owner, thread.repository.name);
      }
    }
    for (const candidate of candidates.values()) {
      const observed = await this.#list.observeBaseRepository(
        { projectId, host: this.repositoryHost(projectId), ...candidate },
        signal,
      );
      if (observed?.nodeId === canonical.nodeId) {
        this.#pullRequestLinks.recordRepositoryAlias({
          projectId,
          baseRepositoryNodeId: canonical.nodeId,
          canonicalOwner: canonical.owner,
          canonicalName: canonical.name,
          aliasOwner: candidate.owner,
          aliasName: candidate.name,
        });
      }
    }
  }

  #resolveLink(query: {
    readonly projectId: ProjectId;
    readonly repositoryOwner: string;
    readonly repositoryName: string;
    readonly number: number;
    readonly pullRequestNodeId?: string;
  }): PullRequestLinkRecord | undefined {
    // A link on another host is another repository's, however its owner and name read.
    return this.#pullRequestLinks?.resolveLink?.({
      ...query,
      host: this.repositoryHost(query.projectId),
    });
  }

  /** A person's unlink of a pull request, matched across a repository rename. */
  #unlinkedFrom(
    thread: CheckoutProjectLinkedThreadFact,
    projectId: ProjectId,
    pullRequest: Parameters<typeof threadUnlinkedPullRequest>[1],
  ): boolean {
    return threadUnlinkedPullRequest(thread, pullRequest, (left, right) =>
      this.#areSameRepository(projectId, left, right),
    );
  }

  #areSameRepository(
    projectId: ProjectId,
    left: { readonly owner: string; readonly name: string },
    right: { readonly owner: string; readonly name: string },
  ): boolean {
    if (
      left.owner.toLowerCase() === right.owner.toLowerCase() &&
      left.name.toLowerCase() === right.name.toLowerCase()
    ) {
      return true;
    }
    return this.#pullRequestLinks?.areSameRepository?.(projectId, left, right) ?? false;
  }

  #canonicalizeConnection(
    project: CodeProjectPullRequestConnection,
  ): CodeProjectPullRequestConnection {
    if (project.kind !== "connected") return project;
    const canonical = this.#pullRequestLinks?.canonicalRepository?.(project.projectId, {
      owner: project.repositoryOwner,
      name: project.repositoryName,
    });
    if (canonical === undefined) return project;
    return {
      ...project,
      repositoryOwner: decodeRepositoryOwner(canonical.owner),
      repositoryName: decodeRepositoryName(canonical.name),
    };
  }

  #canonicalTarget(
    authorized: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
    target: {
      readonly projectId: ProjectId;
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly number: number;
    },
    knownLink?: PullRequestLinkRecord,
  ): CodeProjectPullRequestSwitchTarget {
    const link =
      knownLink ??
      this.#resolveLink({
        projectId: target.projectId,
        repositoryOwner: target.repositoryOwner,
        repositoryName: target.repositoryName,
        number: target.number,
      });
    if (link !== undefined) {
      return {
        projectId: link.projectId,
        repositoryOwner: decodeRepositoryOwner(link.repositoryOwner),
        repositoryName: decodeRepositoryName(link.repositoryName),
        number: link.number,
      };
    }
    const canonicalRepo = this.#pullRequestLinks?.canonicalRepository?.(target.projectId, {
      owner: authorized.repositoryOwner,
      name: authorized.repositoryName,
    });
    return {
      projectId: target.projectId,
      repositoryOwner: decodeRepositoryOwner(canonicalRepo?.owner ?? authorized.repositoryOwner),
      repositoryName: decodeRepositoryName(canonicalRepo?.name ?? authorized.repositoryName),
      number: target.number,
    };
  }

  #canonicalizeRow(row: CodeProjectPullRequestRow): CodeProjectPullRequestRow {
    const link =
      (row.linkId === undefined
        ? undefined
        : this.#pullRequestLinks?.resolveCanonical?.(row.linkId)) ??
      this.#resolveLink({
        projectId: row.projectId,
        repositoryOwner: row.repositoryOwner,
        repositoryName: row.repositoryName,
        number: row.number,
      });
    if (link === undefined) return row;
    const repositoryOwner = decodeRepositoryOwner(link.repositoryOwner);
    const repositoryName = decodeRepositoryName(link.repositoryName);
    if (
      row.repositoryOwner === repositoryOwner &&
      row.repositoryName === repositoryName &&
      row.linkId === link.linkId
    ) {
      return row;
    }
    return {
      ...row,
      repositoryOwner,
      repositoryName,
      linkId: link.linkId,
    };
  }

  #targetIdentityKey(
    target: {
      readonly projectId: ProjectId;
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly number: number;
    },
    knownLink?: PullRequestLinkRecord,
  ): string {
    const link = knownLink ?? this.#resolveLink(target);
    if (link !== undefined) return `link:${String(link.linkId)}`;
    return `${String(target.projectId)}:${target.repositoryOwner.toLowerCase()}/${target.repositoryName.toLowerCase()}:${target.number}`;
  }

  #rowIdentityKey(row: CodeProjectPullRequestRow): string {
    if (row.linkId !== undefined) {
      const canonical = this.#pullRequestLinks?.resolveCanonical?.(row.linkId);
      return `link:${String(canonical?.linkId ?? row.linkId)}`;
    }
    return this.#targetIdentityKey(row);
  }

  #detailCacheKey(
    identity: {
      readonly projectId: ProjectId;
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly number: number;
    },
    knownLink?: PullRequestLinkRecord,
  ): string {
    return this.#targetIdentityKey(identity, knownLink);
  }

  #mergeRows(
    primary: ReadonlyArray<CodeProjectPullRequestRow>,
    fallback: ReadonlyArray<CodeProjectPullRequestRow>,
  ): ReadonlyArray<CodeProjectPullRequestRow> {
    const rows: CodeProjectPullRequestRow[] = [];
    const indexByKey = new Map<string, number>();
    const add = (row: CodeProjectPullRequestRow) => {
      const canonical = this.#canonicalizeRow(row);
      const key = this.#rowIdentityKey(canonical);
      const existingIndex = indexByKey.get(key);
      if (existingIndex !== undefined) {
        const existing = rows[existingIndex];
        if (existing === undefined) return;
        const linkedThreads = [...existing.linkedThreads];
        const linkedIds = new Set(linkedThreads.map((thread) => String(thread.threadId)));
        for (const linked of canonical.linkedThreads) {
          if (linkedIds.has(String(linked.threadId))) continue;
          linkedIds.add(String(linked.threadId));
          linkedThreads.push(linked);
        }
        rows[existingIndex] = {
          ...existing,
          ...(existing.linkId === undefined && canonical.linkId !== undefined
            ? { linkId: canonical.linkId }
            : {}),
          linkedThreads: linkedThreads.slice(0, MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS),
        };
        return;
      }
      indexByKey.set(key, rows.length);
      rows.push(canonical);
    };
    for (const row of primary) add(row);
    for (const row of fallback) add(row);
    return rows;
  }

  #newestFirst(
    rows: ReadonlyArray<CodeProjectPullRequestRow>,
  ): ReadonlyArray<CodeProjectPullRequestRow> {
    return [...rows].sort((left, right) => {
      const byUpdatedAt = right.updatedAt.localeCompare(left.updatedAt);
      return byUpdatedAt === 0
        ? this.#rowIdentityKey(left).localeCompare(this.#rowIdentityKey(right))
        : byUpdatedAt;
    });
  }

  /**
   * The rows there is room for, newest first. Those of a lower rank are kept before
   * any of a higher one: no number of merged ones may hide an older open one.
   */
  #boundRows(
    rows: ReadonlyArray<CodeProjectPullRequestRow>,
    rank: (row: CodeProjectPullRequestRow) => number,
  ): ReadonlyArray<CodeProjectPullRequestRow> {
    const newest = this.#newestFirst(rows);
    if (newest.length <= MAX_CODE_PROJECT_PULL_REQUEST_ROWS) return newest;
    const ranks = new Map(newest.map((row) => [row, rank(row)]));
    const kept = new Set(
      [...newest]
        .sort((left, right) => (ranks.get(left) ?? 0) - (ranks.get(right) ?? 0))
        .slice(0, MAX_CODE_PROJECT_PULL_REQUEST_ROWS),
    );
    return newest.filter((row) => kept.has(row));
  }

  #detailView(input: {
    readonly query: CodeProjectPullRequestDetailQuery;
    readonly detail: CodeProjectPullRequestDetail;
    readonly freshness: CodeProjectPullRequestFreshness;
    readonly linkedThreads: CodeProjectPullRequestDetailView["linkedThreads"];
  }): CodeProjectPullRequestDetailView {
    return decodeCodeProjectPullRequestDetailView({
      version: 1,
      query: input.query,
      detail: input.detail,
      freshness: input.freshness,
      linkedThreads: input.linkedThreads,
      generatedAt: decodeUtcTimestamp(this.#clock()),
    });
  }
}

/**
 * Whether GitHub may be asked if a Project's remotes are one repository: at once
 * for what a person opened, or when due for a list, which waits after a failure.
 */
type ForgeLookup = "at-once" | "when-due";

/**
 * What a board, the sidebar and a thread's own list need: each looks a row up by
 * its thread, so one no thread is linked to gives way first.
 */
function threadRowsFirst(row: CodeProjectPullRequestRow): number {
  if (row.linkedThreads.length === 0) return 2;
  return row.state === "open" ? 0 : 1;
}

/** The query GitHub's view echoes: a client's request for other forges is answered apart. */
const SCRATCH_PROJECT_LABEL = "No Project";

/** A thread started without a Project keeps none in the lists, whatever its folder is called. */
function listedName(project: CodeProjectPullRequestAuthorizedProject): string {
  return project.origin === "scratch" ? SCRATCH_PROJECT_LABEL : project.name;
}

function githubQuery(query: CodeProjectPullRequestQuery): CodeProjectPullRequestQuery {
  return query.forges === undefined
    ? query
    : {
        version: query.version,
        ...(query.threadId === undefined ? {} : { threadId: query.threadId }),
      };
}

function uniqueStrings(values: ReadonlyArray<string>): ReadonlyArray<string> {
  return [...new Set(values)];
}

function repositoryKey(projectId: ProjectId, owner: string, name: string): string {
  return `${String(projectId)}:${owner}/${name}`;
}

/**
 * The delivery contract accepts at most 256 UTF-8 bytes of title. A longer
 * GitHub title must not sink the whole observation — cut it at the byte limit
 * and drop the partial code point the cut may leave behind.
 */
function deliveryTitleBytes(title: string): string | undefined {
  const bytes = Buffer.from(title, "utf8");
  const cut =
    bytes.byteLength <= 256
      ? title
      : bytes
          .subarray(0, 256)
          .toString("utf8")
          .replace(/\uFFFD+/u, "");
  const trimmed = cut.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** `gh` timestamps arrive without milliseconds; normalize to the contract's ISO form. */
function deliveryOccurredAt(value: string): string | undefined {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
}

/** Where a Project's repository lives; see `CodeProjectPullRequestService.projectHost`. */
export type ProjectRepositoryHost =
  | { readonly status: "resolved"; readonly host: string }
  | { readonly status: "unresolved" }
  | { readonly status: "none" };

/** The host a journal record names: absent for github.com, as every record was before. */
function enterpriseHost(host: string): { readonly repositoryHost?: string } {
  return host === "github.com" ? {} : { repositoryHost: host };
}

function projectFreshnessKey(
  project: Extract<CodeProjectPullRequestConnection, { readonly kind: "connected" }>,
): string {
  return repositoryKey(project.projectId, project.repositoryOwner, project.repositoryName);
}

/** A failure to read a GitLab Project is the repository's its remotes name, as on GitHub. */
function gitlabAsked({ remotes }: GitlabProjectCandidate): string {
  return remotes.map(({ fetchUrl }) => fetchUrl).join("\n");
}

function projectOfFreshness(key: string): string {
  return key.slice(0, key.indexOf(":"));
}

function waitFor(
  waits: ReadonlyMap<ProjectId, ReadWait>,
  projectId: ProjectId,
  asked: string,
): CacheBackoff | undefined {
  const wait = waits.get(projectId);
  return wait?.asked === asked ? wait.backoff : undefined;
}

function detailKey(identity: {
  readonly projectId: ProjectId;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly number: number;
}): string {
  return `${String(identity.projectId)}:${identity.repositoryOwner}/${identity.repositoryName}:${identity.number}`;
}

function retryAfterTimestamp(
  result: Extract<ForgeActivePullRequestListResult, { status: "rate-limited" }>,
  clock: () => string,
): UtcTimestamp | undefined {
  if (result.retryAfterSeconds === undefined) return undefined;
  const now = Date.parse(clock());
  if (!Number.isFinite(now)) return undefined;
  try {
    return decodeUtcTimestamp(new Date(now + result.retryAfterSeconds * 1000).toISOString());
  } catch {
    return undefined;
  }
}

const OBSERVED_CHECK_PRIORITY: Readonly<
  Record<
    Extract<ForgePullRequestReviewResult, { status: "observed" }>["checks"][number]["state"],
    number
  >
> = {
  failure: 0,
  pending: 1,
  unknown: 2,
  neutral: 3,
  success: 4,
};

function prioritizeCheckRuns(
  checks: Extract<ForgePullRequestReviewResult, { status: "observed" }>["checks"],
): NonNullable<CodeProjectPullRequestRow["checkRuns"]> {
  return [...checks]
    .sort((left, right) => {
      const byState = OBSERVED_CHECK_PRIORITY[left.state] - OBSERVED_CHECK_PRIORITY[right.state];
      return byState !== 0 ? byState : left.name.localeCompare(right.name);
    })
    .slice(0, MAX_PULL_REQUEST_CHECK_RUNS)
    .map((check) => ({
      name: check.name,
      state: check.state,
      ...(check.detailsUrl === undefined ? {} : { detailsUrl: check.detailsUrl }),
    }));
}

function summarizeObservedChecks(
  checks: ReadonlyArray<
    Pick<Extract<ForgePullRequestReviewResult, { status: "observed" }>["checks"][number], "state">
  >,
): CodeProjectPullRequestRow["checks"] {
  if (checks.some((check) => check.state === "failure")) return "failing";
  if (checks.some((check) => check.state === "pending")) return "pending";
  if (
    checks.length > 0 &&
    checks.every((check) => check.state === "success" || check.state === "neutral")
  ) {
    return "passing";
  }
  return "unknown";
}

function summarizeObservedReviews(
  reviews: ReadonlyArray<
    Pick<Extract<ForgePullRequestReviewResult, { status: "observed" }>["reviews"][number], "state">
  >,
): CodeProjectPullRequestRow["review"] {
  if (reviews.some((review) => review.state === "changes-requested")) {
    return "changes-requested";
  }
  if (reviews.some((review) => review.state === "approved")) return "approved";
  if (reviews.some((review) => review.state === "pending")) return "pending";
  return reviews.length === 0 ? "none" : "unknown";
}

function openRowsForThread(rows: ReadonlyArray<CodeProjectPullRequestRow>, threadId: ThreadId) {
  return rows.filter(
    (row) =>
      (row.state === "open" || row.state === "unknown") &&
      row.linkedThreads.some((thread) => String(thread.threadId) === String(threadId)),
  );
}
