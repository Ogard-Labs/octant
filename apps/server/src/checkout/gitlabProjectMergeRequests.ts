/**
 * GitLab merge requests on the Pull requests views, read on a path of their
 * own beside GitHub's.
 *
 * A Project whose remotes name a GitLab project stays `unconnected` in the
 * GitHub service's own resolution, so no GitHub read, revocation, cadence,
 * snapshot or link ever sees it. This module resolves those Projects through
 * the GitLab host (glab's login, never a token of Octant's), lists and opens
 * their merge requests through the forge router, and keeps what it read in
 * memory only. A successful read can confirm a thread link from glab.
 * Only that link persists across a restart.
 *
 * Every router call names the Project's resolved address and path, never a
 * caller's strings. A failure marks only that Project stale: GitLab has no
 * host-wide sign-out here, so one project that refuses leaves the others, and
 * GitHub, as they were.
 */
import type {
  CodeProjectPullRequestConnection,
  CodeProjectPullRequestForgeTarget,
  CheckoutProjectPullRequestLinkedThread,
  ThreadWithCheckout,
  ThreadId,
  CodeProjectPullRequestDetailQuery,
  CodeProjectPullRequestFreshness,
  CodeProjectPullRequestRow,
  CodeProjectPullRequestStaleReason,
  ProjectId,
  UtcTimestamp,
} from "@octant/contracts";
import {
  decodeCodeProjectPullRequestRow,
  MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS,
  MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES,
  MAX_PULL_REQUEST_CHECK_RUNS,
  UtcTimestamp as UtcTimestampSchema,
} from "@octant/contracts";
import {
  decodeForgeRepositoryPath,
  type ForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import type { PullRequestLinkService } from "./pullRequestLinkService";
import {
  cacheBackoffHolds,
  extendCacheBackoff,
  type CacheBackoff,
} from "@octant/domain/cache-backoff-policy";
import { asciiLowerCase, sameForgeRepository } from "@octant/domain/forge-remote-identity";
import {
  gitlabRemoteLocation,
  isRecognisedGitlabHost,
} from "@octant/domain/gitlab-remote-identity";
import type { ForgeHost } from "@octant/plugin-host/ports/forge";
import { Schema } from "effect";
import type { GitlabRemoteRepository } from "../forges/gitlabSignIn";
import { mapConcurrentOrdered } from "./boundedReads";
import type {
  ForgeActivePullRequestListResult,
  ForgeActivePullRequestRow,
  ForgePullRequestReviewResult,
  ForgePullRequestSummaryResult,
} from "./forgePullRequestPorts";

const decodeUtcTimestamp = Schema.decodeUnknownSync(UtcTimestampSchema);

/**
 * How long a Project's resolution is trusted by a refresh or a detail read
 * before its remotes are asked again. A list query serves the last answer
 * however old, so the page never waits on glab once a Project is known.
 */
const RESOLUTION_MAX_AGE_MS = 30_000;
/** Projects resolved at once; each may ask glab, which runs at most four reads. */
const RESOLVE_CONCURRENCY = 4;
/**
 * Projects listed at once. One list costs one REST call, one GraphQL call per
 * 20 merge requests, and up to five more reads for failing rows.
 */
const LIST_CONCURRENCY = 2;
/**
 * Open merge requests listed per Project. One more is asked for, so a
 * Project with more says its list was cut.
 */
const LIST_LIMIT = 100;

/** What the host offers this module: the GitLab host and the forge router's reads. */
export interface GitlabMergeRequestReads {
  /** Whether the GitLab plugin is installed, trusted and enabled. */
  readonly isEffective: () => boolean;
  readonly remoteRepository: (
    remote: string,
    signal: AbortSignal,
  ) => Promise<GitlabRemoteRepository | undefined>;
  readonly summary: (
    request: { readonly host: string; readonly path: string; readonly number: number },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestSummaryResult>;
  readonly listActive: (
    request: {
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly limit: number;
    },
    signal: AbortSignal,
  ) => Promise<ForgeActivePullRequestListResult>;
  readonly observeReviewByIdentity: (
    request: {
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly maxDiffBytes: number;
    },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestReviewResult>;
}

/** The GitLab project a Project resolved to: its host and full path. */
export interface GitlabProjectRepository {
  readonly host: ForgeHost;
  readonly path: ForgeRepositoryPath;
}

/** A Project GitHub's resolution left unconnected, with the remotes it read. */
export interface GitlabProjectCandidate {
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly remotes: ReadonlyArray<{
    readonly fetchUrl: string;
    readonly pushUrl: string;
    readonly credentialed?: boolean;
  }>;
}

/** What the views add for GitLab Projects, keyed by Project id. */
export interface GitlabOverlay {
  readonly connections: ReadonlyMap<string, CodeProjectPullRequestConnection>;
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly freshness: ReadonlyMap<string, CodeProjectPullRequestFreshness>;
  /** Projects whose last list GitLab did not give. Being signed out is an answer. */
  readonly failed: ReadonlySet<string>;
  /** Whether a Project listed in `rows` had more open merge requests than it shows. */
  readonly truncated: boolean;
}

export type GitlabObservedReview = Extract<
  ForgePullRequestReviewResult,
  { readonly status: "observed" }
>;

/**
 * One merge request's detail as this module holds it. `refused` means the
 * target does not name the Project's own GitLab repository.
 */
export type GitlabDetailRead =
  | { readonly status: "refused" }
  | {
      readonly status: "read";
      readonly linkedThreads: ReadonlyArray<CheckoutProjectPullRequestLinkedThread>;
      readonly observed?: GitlabObservedReview;
      readonly freshness: CodeProjectPullRequestFreshness;
    };

type Resolution =
  | { readonly kind: "resolved"; readonly host: ForgeHost; readonly path: ForgeRepositoryPath }
  | { readonly kind: "signed-out"; readonly host: ForgeHost }
  | { readonly kind: "none" };

interface Remembered {
  readonly atMs: number;
  readonly remotes: string;
  readonly resolution: Resolution;
  /** Where glab gave no answer: how long lists are drawn before it is asked again. */
  readonly backoff?: CacheBackoff;
}

interface ListedProject {
  readonly repository: string;
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly freshness: CodeProjectPullRequestFreshness;
  /** GitLab had more open merge requests than `rows` holds. */
  readonly truncated: boolean;
  /** The last read found glab's login gone. */
  readonly signedOut: boolean;
}

interface HeldDetail {
  readonly observed?: GitlabObservedReview;
  readonly freshness: CodeProjectPullRequestFreshness;
}

const UNREAD: HeldDetail = { freshness: { status: "empty" } };

/** A read that may land after a later one, which it then must not replace. */
interface Started {
  readonly key: string;
  readonly projectId: string;
  readonly sequence: number;
}

/** What is known of a Project's list before it is read again. */
interface GitlabLastListed {
  /** No login of glab's reached it, which only asking again can tell has changed. */
  readonly withoutLogin: boolean;
  readonly freshness?: CodeProjectPullRequestFreshness;
}

export interface GitlabRefreshedProject {
  readonly repository: GitlabProjectRepository;
  readonly projectId: ProjectId;
}

type ReconcileGitlabMerges = (
  projects: ReadonlyArray<GitlabRefreshedProject>,
  signal: AbortSignal,
) => Promise<void>;

interface GitlabThreadLinks {
  readonly registry: Pick<PullRequestLinkService, "recordGitlabLink" | "listForProject">;
  readonly readThread: (
    id: ThreadId,
  ) => Pick<ThreadWithCheckout, "id" | "projectId" | "title"> | undefined;
  readonly created: (projectId: ProjectId) => ReadonlyArray<{
    readonly host: string;
    readonly path: string;
    readonly number: number;
    readonly threadId: ThreadId;
  }>;
}

export class GitlabProjectMergeRequests {
  readonly #reconcile: ReconcileGitlabMerges | undefined;
  readonly #threadLinks: GitlabThreadLinks | undefined;
  readonly #reads: GitlabMergeRequestReads;
  readonly #clock: () => string;
  readonly #resolutions = new Map<string, Remembered>();
  readonly #listed = new Map<string, ListedProject>();
  readonly #details = new Map<string, HeldDetail>();
  /**
   * The start order of the read each held list and detail came from. Reads
   * run outside GitHub's serialised refresh, so a slower read that started
   * first could otherwise replace a newer answer with an older one.
   */
  readonly #committed = new Map<string, number>();
  /** The last read started when a Project was forgotten: no answer of one up to it is kept. */
  readonly #forgotten = new Map<string, number>();
  /** The last started of each Project's reads that GitLab answered, so that a login was there. */
  readonly #answered = new Map<string, number>();
  #started = 0;
  /**
   * The last read started when a merge request's own page found it merged or
   * closed. A list read no later than that may still call it open.
   */
  readonly #settled = new Map<string, number>();

  constructor(options: {
    readonly reconcile?: ReconcileGitlabMerges;
    readonly threadLinks?: GitlabThreadLinks;
    readonly reads: GitlabMergeRequestReads;
    readonly clock?: () => string;
  }) {
    this.#reconcile = options.reconcile;
    this.#threadLinks = options.threadLinks;
    this.#reads = options.reads;
    this.#clock = options.clock ?? (() => new Date().toISOString());
  }

  /** Whether the GitLab plugin is effective now. */
  get effective(): boolean {
    return this.#reads.isEffective();
  }

  /**
   * Whether this Project was last resolved as GitLab's from the remotes it
   * has now, from memory alone: the refusals of what Octant does not do on
   * GitLab yet ask it without waiting on glab. A Project whose remotes have
   * changed since is not remembered.
   */
  remembersGitlab(
    projectId: ProjectId,
    remotes: ReadonlyArray<{ readonly fetchUrl: string; readonly pushUrl: string }>,
  ): boolean {
    const remembered = this.#resolutions.get(String(projectId));
    if (remembered === undefined || remembered.remotes !== uniqueUrls(remotes).join("\n")) {
      return false;
    }
    const kind = remembered.resolution.kind;
    return kind === "resolved" || kind === "signed-out";
  }

  /**
   * The view's GitLab additions from what was last read. A Project with no
   * remembered resolution is resolved now; no merge request is read.
   */
  async overlay(
    candidates: ReadonlyArray<GitlabProjectCandidate>,
    signal: AbortSignal,
  ): Promise<GitlabOverlay> {
    const resolved = await this.#resolveAll(candidates, "remembered", signal);
    return this.#overlayOf(resolved);
  }

  /**
   * Lists the open merge requests of the candidates `selects` picks, by what
   * was last read of each, resolving them first, and answers the view's
   * additions for all.
   */
  async refresh(
    candidates: ReadonlyArray<GitlabProjectCandidate>,
    selects: (candidate: GitlabProjectCandidate, last: GitlabLastListed | undefined) => boolean,
    signal: AbortSignal,
  ): Promise<GitlabOverlay> {
    const selected = new Set(
      candidates
        .filter((candidate) => selects(candidate, this.#lastListed(candidate)))
        .map((candidate) => String(candidate.projectId)),
    );
    const resolved = await mapConcurrentOrdered(candidates, RESOLVE_CONCURRENCY, (candidate) =>
      this.#resolve(
        candidate,
        selected.has(String(candidate.projectId)) ? "listed" : "remembered",
        signal,
      ).then((resolution) => ({ candidate, resolution })),
    );
    const listed = resolved.flatMap(({ candidate, resolution }) =>
      selected.has(String(candidate.projectId)) && resolution.kind === "resolved"
        ? [{ candidate, resolution }]
        : [],
    );
    const refreshed = await mapConcurrentOrdered(
      listed,
      LIST_CONCURRENCY,
      ({ candidate, resolution }) => this.#list(candidate, resolution, signal),
    );
    const successful = refreshed.filter((project) => project !== undefined);
    if (successful.length > 0) await this.#reconcile?.(successful, signal);
    return this.#overlayOf(resolved);
  }

  /** How a Project's list last came, while its remotes name the GitLab project it was read from. */
  #lastListed(candidate: GitlabProjectCandidate): GitlabLastListed | undefined {
    const key = String(candidate.projectId);
    const held = this.#resolutions.get(key);
    if (held?.remotes !== uniqueUrls(candidate.remotes).join("\n")) return undefined;
    if (held.resolution.kind !== "resolved") return { withoutLogin: true };
    const listed = this.#listed.get(key);
    return listed?.repository === repositoryKey(held.resolution)
      ? { withoutLogin: listed.signedOut, freshness: listed.freshness }
      : undefined;
  }

  /**
   * The Project's GitLab project, which every write names in place of the
   * caller's strings; undefined unless the Project resolved as GitLab's.
   */
  async repository(
    candidate: GitlabProjectCandidate,
    mode: "remembered" | "fresh",
    signal: AbortSignal,
  ): Promise<GitlabProjectRepository | undefined> {
    const resolution = await this.#resolve(candidate, mode, signal);
    return resolution.kind === "resolved"
      ? { host: resolution.host, path: resolution.path }
      : undefined;
  }

  /** Resolve the thread from the link registry even when no board is open. */
  linkedSwitchTargets(
    threadId: ThreadId,
  ): ReadonlyArray<CodeProjectPullRequestForgeTarget> | undefined {
    const links = this.#threadLinks;
    const thread = links?.readThread(threadId);
    if (!links || !thread) return;
    const targets = links.registry.listForProject(thread.projectId).flatMap((link) => {
      if (
        link.status !== "active" ||
        link.forge !== "gitlab" ||
        !link.threadIds.some((id) => String(id) === String(threadId))
      )
        return [];
      return [
        {
          projectId: thread.projectId,
          forge: "gitlab" as const,
          repositoryOwner: link.repositoryOwner,
          repositoryName: link.repositoryName,
          number: link.number,
        },
      ];
    });
    return targets.length > 0 ? targets : undefined;
  }

  /** Link activity tracks duplicate redirects, not whether the MR is still open.
   * Unknown state must not silently pick another link on the thread. */
  async openSwitchTargets(
    candidate: GitlabProjectCandidate,
    targets: ReadonlyArray<CodeProjectPullRequestForgeTarget>,
    signal: AbortSignal,
  ) {
    const repository = await this.repository(candidate, "fresh", signal);
    if (!repository) return targets;
    const matching = targets.filter(
      (target) =>
        asciiLowerCase(repository.path) ===
        asciiLowerCase(`${target.repositoryOwner}/${target.repositoryName}`),
    );
    if (matching.length < 2) return matching;
    const rows = await mapConcurrentOrdered(matching, LIST_CONCURRENCY, async (target) => {
      if (signal.aborted) return;
      const summary = await this.#reads
        .summary({ ...repository, number: target.number }, signal)
        .catch(() => undefined);
      return summary?.status === "read" ? summary.state : undefined;
    });
    if (rows.includes(undefined)) return matching;
    return matching.filter((_, index) => rows[index] === "open");
  }

  async authorizeSwitch(
    candidate: GitlabProjectCandidate,
    target: CodeProjectPullRequestForgeTarget,
    signal: AbortSignal,
  ) {
    const resolution = await this.#resolve(candidate, "fresh", signal);
    if (resolution.kind === "signed-out" || signal.aborted || !this.effective)
      return { status: "disconnected" } as const;
    const refused = { status: "not-authorized" } as const;
    const links = this.#threadLinks;
    if (!links || target.forge !== "gitlab") return refused;
    const path = `${target.repositoryOwner}/${target.repositoryName}`;
    const candidates = links.registry
      .listForProject(candidate.projectId)
      .filter(
        (link) =>
          link.status === "active" &&
          link.forge === "gitlab" &&
          link.number === target.number &&
          asciiLowerCase(link.repositoryPath) === asciiLowerCase(path),
      );
    const [link, ...others] = candidates;
    // A v2 record has no host. Never transfer it to a new host that happens
    // to have the same repository path and merge request number.
    if (others.length > 0) return refused;
    if (resolution.kind !== "resolved") {
      // A private host can disappear from glab on sign-out. It has no
      // authority until it resolves again, but a matching link can resume.
      const urls = uniqueUrls(candidate.remotes);
      if (
        link &&
        urls.length &&
        !candidate.remotes.some((item) => item.credentialed) &&
        urls.every((url) => {
          const remote = gitlabRemoteLocation(url);
          return (
            remote?.host === link.host &&
            (asciiLowerCase(remote.path) === asciiLowerCase(path) ||
              (remote.transport === "https" &&
                asciiLowerCase(remote.path).endsWith("/" + asciiLowerCase(path))))
          );
        })
      )
        return { status: "disconnected" } as const;
      return refused;
    }
    if (
      asciiLowerCase(resolution.path) !== asciiLowerCase(path) ||
      (link && link.host !== resolution.host)
    )
      return refused;
    let pullRequestNodeId = link?.changeRequestForgeId;
    const threadId = link?.threadIds[0];
    if (link && threadId && !pullRequestNodeId) {
      // Older links predate stable GitLab IDs. Bind once, even on a cold
      // start where nobody has opened the board since the link was made.
      const row = await this.#reads
        .summary({ host: resolution.host, path: resolution.path, number: target.number }, signal)
        .catch(() => undefined);
      if (signal.aborted || row?.status !== "read" || !row.pullRequestNodeId || !row.url)
        return { status: "disconnected" } as const;
      links.registry.recordGitlabLink({
        projectId: candidate.projectId,
        threadId,
        host: resolution.host,
        path: resolution.path,
        number: target.number,
        forgeId: row.pullRequestNodeId,
        url: row.url,
        headBranch: row.headBranch,
        baseBranch: row.baseBranch,
      });
      pullRequestNodeId = links.registry
        .listForProject(candidate.projectId)
        .find((entry) => entry.linkId === link.linkId)?.changeRequestForgeId;
      if (pullRequestNodeId !== row.pullRequestNodeId) return refused;
    }
    const { owner, name } = splitPath(resolution.path);
    return {
      status: "authorized" as const,
      host: String(resolution.host),
      canonicalTarget: { ...target, repositoryOwner: owner, repositoryName: name },
      linkedThreadIds:
        link?.threadIds
          .filter((id) => String(links.readThread(id)?.projectId) === String(candidate.projectId))
          .map(String) ?? [],
      ...(pullRequestNodeId && { pullRequestNodeId }),
    };
  }

  /** The last read of one merge request's detail, never reaching GitLab for it. */
  async queryDetail(
    candidate: GitlabProjectCandidate,
    target: CodeProjectPullRequestDetailQuery,
    signal: AbortSignal,
  ): Promise<GitlabDetailRead> {
    const resolution = await this.#resolve(candidate, "remembered", signal);
    const repository = authorizedRepository(resolution, target);
    if (repository === undefined || resolution.kind !== "resolved") return { status: "refused" };
    const held = this.#details.get(detailKey(candidate.projectId, repository, target.number));
    return this.#detail(candidate, resolution, target.number, held ?? UNREAD);
  }

  /** Reads one merge request's detail from GitLab, at the Project's own address and path. */
  async refreshDetail(
    candidate: GitlabProjectCandidate,
    target: CodeProjectPullRequestDetailQuery,
    signal: AbortSignal,
  ): Promise<GitlabDetailRead> {
    const resolution = await this.#resolve(candidate, "fresh", signal);
    const repository = authorizedRepository(resolution, target);
    if (repository === undefined || resolution.kind !== "resolved") return { status: "refused" };
    const key = detailKey(candidate.projectId, repository, target.number);
    const started = this.#start(candidate.projectId, `detail:${key}`);
    const split = splitPath(resolution.path);
    const observed = await this.#reads
      .observeReviewByIdentity(
        {
          host: String(resolution.host),
          owner: split.owner,
          name: split.name,
          number: target.number,
          maxDiffBytes: MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES,
        },
        signal,
      )
      .catch((): ForgePullRequestReviewResult => ({ status: "unavailable" }));
    // As with a list, a window that went away is no answer of GitLab's. Nor may this
    // one replace a later read of the same merge request that landed first.
    if ((signal.aborted && observed.status !== "observed") || !this.#commits(started))
      return this.#detail(candidate, resolution, target.number, this.#details.get(key) ?? UNREAD);
    if (observed.status === "unauthorized") this.#signedOut(started, resolution);
    const previous = this.#details.get(key);
    const now = decodeUtcTimestamp(this.#clock());
    // A read with sections GitLab did not answer still opens: the router
    // names them in `staleSections` (a cut diff leaves `files` stale), and the
    // detail says so, where GitHub's all-or-nothing read would keep the last one.
    if (
      observed.status !== "observed" ||
      observed.ambiguous ||
      observed.pullRequest.number !== target.number
    ) {
      const held: HeldDetail = {
        ...(previous?.observed === undefined ? {} : { observed: previous.observed }),
        freshness: staleFreshness("refresh-failed", previous?.freshness, undefined),
      };
      this.#details.set(key, held);
      return this.#detail(candidate, resolution, target.number, held);
    }
    this.#answers(started);
    this.#confirmCreates(candidate.projectId, resolution, [observed.pullRequest]);
    const held: HeldDetail = {
      observed,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: now },
    };
    this.#details.set(key, held);
    const { state } = observed.pullRequest;
    if (state === "merged" || state === "closed") {
      this.#settled.set(mergeRequestKey(repositoryKey(resolution), target.number), this.#started);
      // The lists hold open merge requests only, and were read before this one.
      for (const [projectId, listed] of this.#listed) {
        if (listed.repository !== repositoryKey(resolution)) continue;
        this.#listed.set(projectId, {
          ...listed,
          rows: listed.rows.filter((row) => row.number !== target.number),
        });
      }
    }
    return this.#detail(candidate, resolution, target.number, held);
  }

  #detail(
    candidate: GitlabProjectCandidate,
    repository: GitlabProjectRepository,
    number: number,
    held: HeldDetail,
  ): GitlabDetailRead {
    const linkedThreads =
      held.observed === undefined
        ? []
        : (this.#linkedThreads(candidate.projectId, repository, new Set([number])).get(number) ??
          []);
    return { status: "read", ...held, linkedThreads };
  }

  // Only the successful response can confirm a shell create. A stale row or
  // a matching branch name could otherwise attach a thread permanently.
  #confirmCreates(
    projectId: ProjectId,
    repository: GitlabProjectRepository,
    observed: ReadonlyArray<
      Pick<
        ForgeActivePullRequestRow,
        "number" | "url" | "baseBranch" | "headBranch" | "pullRequestNodeId"
      >
    >,
  ): void {
    const links = this.#threadLinks;
    if (links === undefined || observed.length === 0) return;
    const byNumber = new Map(observed.map((row) => [row.number, row]));
    for (const created of links.created(projectId)) {
      const row = byNumber.get(created.number);
      if (
        row === undefined ||
        !sameForgeRepository(
          { forge: "gitlab", ...repository },
          { forge: "gitlab", host: created.host, path: created.path },
        )
      )
        continue;
      links.registry.recordGitlabLink({
        projectId,
        threadId: created.threadId,
        host: repository.host,
        path: repository.path,
        number: row.number,
        ...(row.pullRequestNodeId && { forgeId: row.pullRequestNodeId }),
        url: row.url,
        headBranch: row.headBranch,
        baseBranch: row.baseBranch,
      });
    }
  }

  #linkedThreads(
    projectId: ProjectId,
    repository: GitlabProjectRepository,
    numbers: ReadonlySet<number>,
  ) {
    const byNumber = new Map<number, ReadonlyArray<CheckoutProjectPullRequestLinkedThread>>();
    const links = this.#threadLinks;
    if (links === undefined) return byNumber;
    for (const link of links.registry.listForProject(projectId)) {
      if (
        !numbers.has(link.number) ||
        !sameForgeRepository(
          { forge: "gitlab", ...repository },
          { forge: link.forge, host: link.host, path: link.repositoryPath },
        )
      )
        continue;
      byNumber.set(
        link.number,
        link.threadIds
          .flatMap((threadId) => {
            const thread = links.readThread(threadId);
            return thread === undefined || String(thread.projectId) !== String(projectId)
              ? []
              : [{ threadId, title: thread.title }];
          })
          .slice(0, MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS),
      );
    }
    return byNumber;
  }

  async #resolveAll(
    candidates: ReadonlyArray<GitlabProjectCandidate>,
    mode: "remembered" | "fresh",
    signal: AbortSignal,
  ): Promise<
    ReadonlyArray<{ readonly candidate: GitlabProjectCandidate; readonly resolution: Resolution }>
  > {
    return mapConcurrentOrdered(candidates, RESOLVE_CONCURRENCY, async (candidate) => ({
      candidate,
      resolution: await this.#resolve(candidate, mode, signal),
    }));
  }

  /**
   * One Project's GitLab project. Every remote, fetch and push, must name the
   * same address and path, compared ignoring ASCII case; a credentialed or
   * unreadable remote, or one on another address, leaves the Project unresolved.
   *
   * A lookup glab did not answer, or whose window went away first, says nothing
   * of the Project, so what is known of the same remotes stays. A list (`listed`)
   * is read by it; what a person presses (`fresh`) is not allowed on it.
   */
  async #resolve(
    candidate: GitlabProjectCandidate,
    mode: "remembered" | "fresh" | "listed",
    signal: AbortSignal,
  ): Promise<Resolution> {
    // Sanitizing a URL can leave its text unchanged when credentials appear.
    if (candidate.remotes.some((remote) => remote.credentialed === true)) return { kind: "none" };
    const key = String(candidate.projectId);
    const urls = uniqueUrls(candidate.remotes);
    const remotes = urls.join("\n");
    const rememberedOf = () => {
      const entry = this.#resolutions.get(key);
      return entry?.remotes === remotes ? entry : undefined;
    };
    const remembered = rememberedOf();
    const nowMs = Date.parse(this.#clock());
    const drawn = mode === "remembered";
    if (
      remembered !== undefined &&
      (remembered.backoff === undefined
        ? drawn || nowMs - remembered.atMs < RESOLUTION_MAX_AGE_MS
        : drawn && cacheBackoffHolds(remembered.backoff, nowMs))
    ) {
      return remembered.resolution;
    }
    const answer = await this.#resolveRemotes(urls, signal);
    if (answer !== undefined) {
      const before = this.#resolutions.get(key)?.resolution;
      this.#resolutions.set(key, { atMs: nowMs, remotes, resolution: answer });
      // What was read on another host stays behind: no read here would find its login gone.
      if (
        answer.kind !== "resolved" ||
        before?.kind !== "resolved" ||
        String(before.host) !== String(answer.host)
      ) {
        this.#forget(key);
      }
      return answer;
    }
    const known = rememberedOf();
    if (known !== undefined && known.backoff === undefined) {
      return mode === "fresh" ? { kind: "none" } : known.resolution;
    }
    if (!signal.aborted) {
      const backoff = extendCacheBackoff(remembered?.backoff, nowMs);
      this.#resolutions.set(key, { atMs: nowMs, remotes, resolution: { kind: "none" }, backoff });
    }
    return { kind: "none" };
  }

  /** What the remotes name, or undefined where that could not be told. */
  async #resolveRemotes(
    urls: ReadonlyArray<string>,
    signal: AbortSignal,
  ): Promise<Resolution | undefined> {
    if (!this.#reads.isEffective() || urls.length === 0) return { kind: "none" };
    const answers: Array<Exclude<GitlabRemoteRepository, { readonly status: "unanswered" }>> = [];
    for (const url of urls) {
      const answer = await this.#reads.remoteRepository(url, signal).catch(() => undefined);
      if (answer?.status === "unanswered") return undefined;
      if (answer === undefined) return signal.aborted ? undefined : { kind: "none" };
      answers.push(answer);
    }
    const [first] = answers;
    if (first === undefined) return { kind: "none" };
    const sameHost = answers.every((answer) => String(answer?.host) === String(first.host));
    if (!sameHost) return { kind: "none" };
    if (first.status === "signed-out") {
      return answers.every((answer) => answer?.status === "signed-out")
        ? { kind: "signed-out", host: first.host }
        : { kind: "none" };
    }
    const path = repositoryPath(first.path);
    if (path === undefined) return { kind: "none" };
    return answers.every(
      (answer) =>
        answer?.status === "resolved" && asciiLowerCase(answer.path) === asciiLowerCase(path),
    )
      ? { kind: "resolved", host: first.host, path }
      : { kind: "none" };
  }

  /** Marks a read's start; `#commits` later says whether its answer may be kept. */
  #start(projectId: ProjectId, key: string): Started {
    this.#started += 1;
    return { key, projectId: String(projectId), sequence: this.#started };
  }

  /**
   * Whether a finished read's answer may replace what is held: no read that
   * started after it has landed first, and its Project was not forgotten since.
   * A read that may records its order.
   */
  #commits(started: Started): boolean {
    const latest = this.#committed.get(started.key) ?? 0;
    const forgotten = this.#forgotten.get(started.projectId) ?? 0;
    if (latest > started.sequence || forgotten >= started.sequence) return false;
    this.#committed.set(started.key, started.sequence);
    return true;
  }

  /** What was read of a Project is nobody's to see once its login or its repository is gone. */
  #forget(projectId: string): void {
    this.#forgotten.set(projectId, this.#started);
    this.#listed.delete(projectId);
    for (const key of this.#details.keys()) {
      if (projectOfDetail(key) === projectId) this.#details.delete(key);
    }
  }

  /** Forgets each Project that is on GitLab no longer, which no read would find signed out. */
  forgetAllBut(onGitlab: ReadonlySet<string>): void {
    for (const key of [...this.#listed.keys(), ...[...this.#details.keys()].map(projectOfDetail)]) {
      if (!onGitlab.has(key)) this.#forget(key);
    }
  }

  #answers({ projectId, sequence }: Started): void {
    this.#answered.set(projectId, Math.max(sequence, this.#answered.get(projectId) ?? 0));
  }

  /**
   * A read found glab's login gone, which takes what was read with it. Where GitLab
   * has answered one that started later, the person has signed in again since.
   */
  #signedOut({ projectId, sequence }: Started, repository: GitlabProjectRepository): void {
    if ((this.#answered.get(projectId) ?? 0) > sequence) return;
    this.#forget(projectId);
    this.#listed.set(projectId, {
      repository: repositoryKey(repository),
      rows: [],
      freshness: staleFreshness("disconnected", undefined, undefined),
      truncated: false,
      signedOut: true,
    });
  }

  async #list(
    candidate: GitlabProjectCandidate,
    resolution: Extract<Resolution, { readonly kind: "resolved" }>,
    signal: AbortSignal,
  ): Promise<GitlabRefreshedProject | undefined> {
    const key = String(candidate.projectId);
    const started = this.#start(candidate.projectId, `list:${key}`);
    const repository = repositoryKey(resolution);
    const split = splitPath(resolution.path);
    const listed: ForgeActivePullRequestListResult = await this.#reads
      .listActive(
        {
          host: String(resolution.host),
          owner: split.owner,
          name: split.name,
          limit: LIST_LIMIT + 1,
        },
        signal,
      )
      .catch((): ForgeActivePullRequestListResult => ({ status: "disconnected" }));
    // The window went away before GitLab had answered. That is no failure of
    // GitLab's, so what is held stands as it was.
    if (signal.aborted && listed.status !== "ok") return;
    if (!this.#commits(started)) return;
    if (listed.status === "unauthorized" && listed.signedOut === true) {
      this.#signedOut(started, resolution);
      return;
    }
    const previous = this.#listed.get(key);
    const kept = previous?.repository === repository ? previous : undefined;
    if (listed.status !== "ok") {
      const retryAfter =
        listed.status === "rate-limited" ? retryAfterTimestamp(listed, this.#clock) : undefined;
      this.#listed.set(key, {
        repository,
        rows: kept?.rows ?? [],
        freshness: staleFreshness(staleReasonOf(listed), kept?.freshness, retryAfter),
        truncated: kept?.truncated === true,
        signedOut: false,
      });
      return;
    }
    this.#answers(started);
    const observed = listed.rows.slice(0, LIST_LIMIT);
    this.#confirmCreates(candidate.projectId, resolution, observed);
    const rows = observed.flatMap((row) => {
      const settledAt = this.#settled.get(mergeRequestKey(repository, row.number));
      if (settledAt !== undefined && settledAt >= started.sequence) return [];
      const built = mergeRequestRow(candidate, split, row);
      return built === undefined ? [] : [built];
    });
    const now = decodeUtcTimestamp(this.#clock());
    this.#listed.set(key, {
      repository,
      rows,
      freshness: {
        status: rows.length === 0 ? "empty" : "fresh",
        lastSuccessfulRefreshAt: now,
      },
      truncated: listed.rows.length > LIST_LIMIT,
      signedOut: false,
    });
    return {
      projectId: candidate.projectId,
      repository: { host: resolution.host, path: resolution.path },
    };
  }

  #overlayOf(
    resolved: ReadonlyArray<{
      readonly candidate: GitlabProjectCandidate;
      readonly resolution: Resolution;
    }>,
  ): GitlabOverlay {
    const connections = new Map<string, CodeProjectPullRequestConnection>();
    const freshness = new Map<string, CodeProjectPullRequestFreshness>();
    const failed = new Set<string>();
    const rows: CodeProjectPullRequestRow[] = [];
    let truncated = false;
    for (const { candidate, resolution } of resolved) {
      const key = String(candidate.projectId);
      if (resolution.kind === "none") continue;
      const listed = this.#listed.get(key);
      const current =
        resolution.kind === "resolved" && listed?.repository === repositoryKey(resolution)
          ? listed
          : undefined;
      // A host GitLab's name does not vouch for may be a look-alike: it is never
      // offered the sign-in line, and its Project reads as one that refuses.
      if (
        resolution.kind === "signed-out" ||
        (current?.signedOut === true && isRecognisedGitlabHost(String(resolution.host)))
      ) {
        connections.set(key, {
          kind: "unconnected",
          projectId: candidate.projectId,
          projectName: candidate.projectName,
          signedOut: { forge: "gitlab", host: resolution.host },
        });
        continue;
      }
      const split = splitPath(resolution.path);
      connections.set(key, {
        kind: "connected",
        projectId: candidate.projectId,
        projectName: candidate.projectName,
        forge: "gitlab",
        repositoryOwner: split.owner,
        repositoryName: split.name,
        host: String(resolution.host),
      });
      if (current === undefined) {
        freshness.set(key, { status: "empty" });
        continue;
      }
      freshness.set(key, current.freshness);
      if (current.freshness.status === "stale" && !current.signedOut) failed.add(key);
      const links = this.#linkedThreads(
        candidate.projectId,
        resolution,
        new Set(current.rows.map((row) => row.number)),
      );
      for (const row of current.rows)
        rows.push({ ...row, linkedThreads: links.get(row.number) ?? [] });
      truncated ||= current.truncated;
    }
    return { connections, rows, freshness, failed, truncated };
  }
}

/**
 * Whether a Project's remotes name a host GitLab's name vouches for, read
 * without glab. The refusals of what Octant does not do on GitLab yet use it
 * before the Project was ever resolved.
 */
export function remotesNameGitlab(
  remotes: ReadonlyArray<{ readonly fetchUrl: string; readonly pushUrl: string }>,
): boolean {
  return remotes.some((remote) =>
    [remote.fetchUrl, remote.pushUrl].some((url) => {
      const location = gitlabRemoteLocation(url);
      return location !== undefined && isRecognisedGitlabHost(location.host);
    }),
  );
}

function uniqueUrls(
  remotes: ReadonlyArray<{ readonly fetchUrl: string; readonly pushUrl: string }>,
): ReadonlyArray<string> {
  return [...new Set(remotes.flatMap((remote) => [remote.fetchUrl, remote.pushUrl]))].sort();
}

/**
 * A GitLab path as the views carry it: the namespace as owner, the last
 * segment as name. A repository path has at least two non-empty segments.
 */
function splitPath(path: ForgeRepositoryPath): { readonly owner: string; readonly name: string } {
  const slash = path.lastIndexOf("/");
  return { owner: path.slice(0, slash), name: path.slice(slash + 1) };
}

/** A resolved path as a repository path, or undefined when it is not one. */
function repositoryPath(path: string): ForgeRepositoryPath | undefined {
  try {
    return decodeForgeRepositoryPath(path);
  } catch {
    return undefined;
  }
}

function repositoryKey(resolution: {
  readonly host: ForgeHost;
  readonly path: ForgeRepositoryPath;
}): string {
  return `${String(resolution.host)}/${asciiLowerCase(resolution.path)}`;
}

function mergeRequestKey(repository: string, number: number): string {
  return `${repository}!${String(number)}`;
}

function detailKey(projectId: ProjectId, repository: string, number: number): string {
  return `${String(projectId)}:${mergeRequestKey(repository, number)}`;
}

function projectOfDetail(key: string): string {
  return key.slice(0, key.indexOf(":"));
}

/**
 * The Project's repository when the target names it: the Project must be
 * resolved as GitLab's, and `owner/name` must equal its path ignoring ASCII
 * case. No recorded alias or link widens this.
 */
function authorizedRepository(
  resolution: Resolution,
  target: CodeProjectPullRequestDetailQuery,
): string | undefined {
  if (target.forge !== "gitlab" || resolution.kind !== "resolved") return undefined;
  return asciiLowerCase(`${target.repositoryOwner}/${target.repositoryName}`) ===
    asciiLowerCase(resolution.path)
    ? repositoryKey(resolution)
    : undefined;
}

/** A failed list as its Project's stale reason; a refused sign-in reads as disconnected. */
function staleReasonOf(
  listed: ForgeActivePullRequestListResult,
): CodeProjectPullRequestStaleReason {
  switch (listed.status) {
    case "rate-limited":
      return "rate-limited";
    case "timeout":
      return "timeout";
    case "malformed":
    case "ok":
      return "malformed";
    case "disconnected":
    case "unauthorized":
      return "disconnected";
  }
}

function staleFreshness(
  reason: CodeProjectPullRequestStaleReason,
  previous: CodeProjectPullRequestFreshness | undefined,
  retryAfter: UtcTimestamp | undefined,
): CodeProjectPullRequestFreshness {
  return {
    status: "stale",
    staleReason: reason,
    ...(previous?.lastSuccessfulRefreshAt === undefined
      ? {}
      : { lastSuccessfulRefreshAt: previous.lastSuccessfulRefreshAt }),
    ...(retryAfter === undefined ? {} : { retryAfter }),
  };
}

function retryAfterTimestamp(
  result: { readonly retryAfterSeconds?: number },
  clock: () => string,
): UtcTimestamp | undefined {
  if (result.retryAfterSeconds === undefined) return undefined;
  const now = Date.parse(clock());
  if (!Number.isFinite(now)) return undefined;
  // A Retry-After far enough out has no ISO date, or one the timestamp schema
  // refuses; it then names no time rather than failing the refresh.
  try {
    return decodeUtcTimestamp(new Date(now + result.retryAfterSeconds * 1000).toISOString());
  } catch {
    return undefined;
  }
}

/**
 * A listed merge request as a view row. The router already bounded each field
 * to the row's schema; a row that still does not decode is left out rather
 * than failing the whole view.
 */
function mergeRequestRow(
  candidate: GitlabProjectCandidate,
  split: { readonly owner: string; readonly name: string },
  row: ForgeActivePullRequestRow,
): CodeProjectPullRequestRow | undefined {
  try {
    return decodeCodeProjectPullRequestRow({
      projectId: candidate.projectId,
      projectName: candidate.projectName,
      forge: "gitlab",
      repositoryOwner: split.owner,
      repositoryName: split.name,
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
      ...(row.checkCounts === undefined ? {} : { checkCounts: row.checkCounts }),
      ...(row.checkRuns === undefined || row.checkRuns.length === 0
        ? {}
        : {
            checkRuns: row.checkRuns.slice(0, MAX_PULL_REQUEST_CHECK_RUNS),
            ...(row.checkRunsTruncated === true ||
            row.checkRuns.length > MAX_PULL_REQUEST_CHECK_RUNS
              ? { checkRunsTruncated: true }
              : {}),
          }),
      linkedThreads: [],
    });
  } catch {
    return undefined;
  }
}
