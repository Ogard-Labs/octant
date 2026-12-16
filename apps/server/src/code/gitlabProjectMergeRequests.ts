/**
 * GitLab merge requests on the Pull requests views, read on a path of their
 * own beside GitHub's.
 *
 * A Project whose remotes name a GitLab project stays `unconnected` in the
 * GitHub service's own resolution, so no GitHub read, revocation, cadence,
 * snapshot or link ever sees it. This module resolves those Projects through
 * the GitLab host (glab's login, never a token of Octant's), lists and opens
 * their merge requests through the forge router, and keeps what it read in
 * memory only: nothing is journaled, and a restart shows GitLab Projects
 * unchecked until the next refresh.
 *
 * Every router call names the Project's resolved address and path, never a
 * caller's strings. A failure marks only that Project stale: GitLab has no
 * host-wide sign-out here, so one project that refuses leaves the others, and
 * GitHub, as they were.
 */
import type {
  CodeProjectPullRequestConnection,
  CodeProjectPullRequestDetailQuery,
  CodeProjectPullRequestFreshness,
  CodeProjectPullRequestRow,
  CodeProjectPullRequestStaleReason,
  ProjectId,
  UtcTimestamp,
} from "@octant/contracts";
import {
  decodeCodeProjectPullRequestRow,
  MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES,
  MAX_PULL_REQUEST_CHECK_RUNS,
  UtcTimestamp as UtcTimestampSchema,
} from "@octant/contracts";
import { asciiLowerCase } from "@octant/domain/forge-remote-identity";
import {
  gitlabRemoteLocation,
  isRecognisedGitlabHost,
} from "@octant/domain/gitlab-remote-identity";
import type { ForgeHost } from "@octant/plugin-api/forge";
import { Schema } from "effect";
import type { GitlabRemoteRepository } from "../forges/gitlabSignIn";
import { mapConcurrentOrdered } from "./boundedReads";
import type {
  ForgeActivePullRequestListResult,
  ForgeActivePullRequestRow,
  ForgePullRequestReviewResult,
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
/** One page of open merge requests per Project; GitLab pages at most 100. */
const LIST_LIMIT = 100;

/** What the host offers this module: the GitLab host and the forge router's reads. */
export interface GitlabMergeRequestReads {
  /** Whether the GitLab plugin is installed, trusted and enabled. */
  readonly isEffective: () => boolean;
  readonly remoteRepository: (
    remote: string,
    signal: AbortSignal,
  ) => Promise<GitlabRemoteRepository | undefined>;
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
      readonly observed?: GitlabObservedReview;
      readonly freshness: CodeProjectPullRequestFreshness;
    };

type Resolution =
  | { readonly kind: "resolved"; readonly host: ForgeHost; readonly path: string }
  | { readonly kind: "signed-out"; readonly host: ForgeHost }
  | { readonly kind: "none" };

interface Remembered {
  readonly atMs: number;
  readonly remotes: string;
  readonly resolution: Resolution;
}

interface ListedProject {
  readonly repository: string;
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly freshness: CodeProjectPullRequestFreshness;
}

interface HeldDetail {
  readonly observed?: GitlabObservedReview;
  readonly freshness: CodeProjectPullRequestFreshness;
}

export class GitlabProjectMergeRequests {
  readonly #reads: GitlabMergeRequestReads;
  readonly #clock: () => string;
  readonly #resolutions = new Map<string, Remembered>();
  readonly #listed = new Map<string, ListedProject>();
  readonly #details = new Map<string, HeldDetail>();

  constructor(options: { readonly reads: GitlabMergeRequestReads; readonly clock?: () => string }) {
    this.#reads = options.reads;
    this.#clock = options.clock ?? (() => new Date().toISOString());
  }

  /** Whether the GitLab plugin is effective now. */
  get effective(): boolean {
    return this.#reads.isEffective();
  }

  /**
   * Whether this Project was last resolved as GitLab's, from memory alone:
   * the refusals of what Octant does not do on GitLab yet ask it without
   * waiting on glab.
   */
  remembersGitlab(projectId: ProjectId): boolean {
    const kind = this.#resolutions.get(String(projectId))?.resolution.kind;
    return kind === "resolved" || kind === "signed-out";
  }

  /**
   * The view's GitLab additions from what was last read. A Project with no
   * remembered resolution is resolved now; no merge request is read.
   */
  async overlay(
    candidates: ReadonlyArray<GitlabProjectCandidate>,
    options: { readonly includeRows: boolean; readonly signal: AbortSignal },
  ): Promise<GitlabOverlay> {
    const resolved = await this.#resolveAll(candidates, "remembered", options.signal);
    return this.#overlayOf(resolved, options.includeRows);
  }

  /**
   * Lists the open merge requests of every candidate, or of `projectId`
   * alone, resolving each first, and answers the view's additions for all.
   */
  async refresh(
    candidates: ReadonlyArray<GitlabProjectCandidate>,
    projectId: ProjectId | undefined,
    signal: AbortSignal,
  ): Promise<GitlabOverlay> {
    const selected = new Set(
      candidates
        .filter(
          (candidate) =>
            projectId === undefined || String(candidate.projectId) === String(projectId),
        )
        .map((candidate) => String(candidate.projectId)),
    );
    const resolved = await mapConcurrentOrdered(candidates, RESOLVE_CONCURRENCY, (candidate) =>
      this.#resolve(
        candidate,
        selected.has(String(candidate.projectId)) ? "fresh" : "remembered",
        signal,
      ).then((resolution) => ({ candidate, resolution })),
    );
    await mapConcurrentOrdered(
      resolved.filter(
        ({ candidate, resolution }) =>
          selected.has(String(candidate.projectId)) && resolution.kind === "resolved",
      ),
      LIST_CONCURRENCY,
      async ({ candidate, resolution }) => {
        if (resolution.kind !== "resolved") return;
        await this.#list(candidate, resolution, signal);
      },
    );
    return this.#overlayOf(resolved, true);
  }

  /** Whether this Project resolves as GitLab's, asked of its remotes now. */
  async isGitlabProject(candidate: GitlabProjectCandidate, signal: AbortSignal): Promise<boolean> {
    const resolution = await this.#resolve(candidate, "fresh", signal);
    return resolution.kind !== "none";
  }

  /** The last read of one merge request's detail, never reaching GitLab for it. */
  async queryDetail(
    candidate: GitlabProjectCandidate,
    target: CodeProjectPullRequestDetailQuery,
    signal: AbortSignal,
  ): Promise<GitlabDetailRead> {
    const resolution = await this.#resolve(candidate, "remembered", signal);
    const repository = authorizedRepository(resolution, target);
    if (repository === undefined) return { status: "refused" };
    const held = this.#details.get(detailKey(candidate.projectId, repository, target.number));
    return held === undefined
      ? { status: "read", freshness: { status: "empty" } }
      : { status: "read", ...held };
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
    const split = splitPath(resolution.path);
    const observed =
      split === undefined
        ? ({ status: "unavailable" } as const)
        : await this.#reads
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
    const now = decodeUtcTimestamp(this.#clock());
    const previous = this.#details.get(key);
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
      return { status: "read", ...held };
    }
    const held: HeldDetail = {
      observed,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: now },
    };
    this.#details.set(key, held);
    return { status: "read", ...held };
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
   */
  async #resolve(
    candidate: GitlabProjectCandidate,
    mode: "remembered" | "fresh",
    signal: AbortSignal,
  ): Promise<Resolution> {
    const key = String(candidate.projectId);
    const urls = uniqueUrls(candidate.remotes);
    const remotes = urls.join("\n");
    const remembered = this.#resolutions.get(key);
    const nowMs = Date.parse(this.#clock());
    if (
      remembered !== undefined &&
      remembered.remotes === remotes &&
      (mode === "remembered" || nowMs - remembered.atMs < RESOLUTION_MAX_AGE_MS)
    ) {
      return remembered.resolution;
    }
    const resolution = await this.#resolveRemotes(candidate, urls, signal);
    this.#resolutions.set(key, { atMs: nowMs, remotes, resolution });
    return resolution;
  }

  async #resolveRemotes(
    candidate: GitlabProjectCandidate,
    urls: ReadonlyArray<string>,
    signal: AbortSignal,
  ): Promise<Resolution> {
    if (!this.#reads.isEffective() || urls.length === 0) return { kind: "none" };
    if (candidate.remotes.some((remote) => remote.credentialed === true)) return { kind: "none" };
    const answers: Array<GitlabRemoteRepository | undefined> = [];
    for (const url of urls) {
      const answer = await this.#reads.remoteRepository(url, signal).catch(() => undefined);
      if (answer === undefined) return { kind: "none" };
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
    const path = asciiLowerCase(first.path);
    return answers.every(
      (answer) => answer?.status === "resolved" && asciiLowerCase(answer.path) === path,
    )
      ? { kind: "resolved", host: first.host, path: first.path }
      : { kind: "none" };
  }

  async #list(
    candidate: GitlabProjectCandidate,
    resolution: Extract<Resolution, { readonly kind: "resolved" }>,
    signal: AbortSignal,
  ): Promise<void> {
    const key = String(candidate.projectId);
    const repository = repositoryKey(resolution);
    const previous = this.#listed.get(key);
    const kept = previous?.repository === repository ? previous : undefined;
    const split = splitPath(resolution.path);
    const listed: ForgeActivePullRequestListResult =
      split === undefined
        ? { status: "malformed" }
        : await this.#reads
            .listActive(
              {
                host: String(resolution.host),
                owner: split.owner,
                name: split.name,
                limit: LIST_LIMIT,
              },
              signal,
            )
            .catch((): ForgeActivePullRequestListResult => ({ status: "disconnected" }));
    if (listed.status !== "ok" || split === undefined) {
      const retryAfter =
        listed.status === "rate-limited" ? retryAfterTimestamp(listed, this.#clock) : undefined;
      this.#listed.set(key, {
        repository,
        rows: kept?.rows ?? [],
        freshness: staleFreshness(staleReasonOf(listed), kept?.freshness, retryAfter),
      });
      return;
    }
    const rows = listed.rows.flatMap((row) => {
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
    });
  }

  #overlayOf(
    resolved: ReadonlyArray<{
      readonly candidate: GitlabProjectCandidate;
      readonly resolution: Resolution;
    }>,
    includeRows: boolean,
  ): GitlabOverlay {
    const connections = new Map<string, CodeProjectPullRequestConnection>();
    const freshness = new Map<string, CodeProjectPullRequestFreshness>();
    const rows: CodeProjectPullRequestRow[] = [];
    for (const { candidate, resolution } of resolved) {
      const key = String(candidate.projectId);
      if (resolution.kind === "signed-out") {
        connections.set(key, {
          kind: "unconnected",
          projectId: candidate.projectId,
          projectName: candidate.projectName,
          signedOut: { forge: "gitlab", host: resolution.host },
        });
        continue;
      }
      if (resolution.kind !== "resolved") continue;
      const split = splitPath(resolution.path);
      if (split === undefined) continue;
      connections.set(key, {
        kind: "connected",
        projectId: candidate.projectId,
        projectName: candidate.projectName,
        forge: "gitlab",
        repositoryOwner: split.owner,
        repositoryName: split.name,
        host: String(resolution.host),
      });
      const listed = this.#listed.get(key);
      if (listed === undefined || listed.repository !== repositoryKey(resolution)) {
        freshness.set(key, { status: "empty" });
        continue;
      }
      freshness.set(key, listed.freshness);
      if (includeRows) rows.push(...listed.rows);
    }
    return { connections, rows, freshness };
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

/** A GitLab path as the views carry it: the namespace as owner, the last segment as name. */
function splitPath(path: string): { readonly owner: string; readonly name: string } | undefined {
  const slash = path.lastIndexOf("/");
  if (slash <= 0 || slash === path.length - 1) return undefined;
  return { owner: path.slice(0, slash), name: path.slice(slash + 1) };
}

function repositoryKey(resolution: { readonly host: ForgeHost; readonly path: string }): string {
  return `${String(resolution.host)}/${asciiLowerCase(resolution.path)}`;
}

function detailKey(projectId: ProjectId, repository: string, number: number): string {
  return `${String(projectId)}:${repository}!${String(number)}`;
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
  return decodeUtcTimestamp(new Date(now + result.retryAfterSeconds * 1000).toISOString());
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
