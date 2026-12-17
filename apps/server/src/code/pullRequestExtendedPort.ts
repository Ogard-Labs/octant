import type { CodeMergeStandingSource, CodeThreadId, WindowId } from "@octant/contracts";
import type { GitlabCommentClaim, GitlabMergeClaim } from "./gitlabMergeRequestActions";

export type PullRequestIncludeSection = "body" | "checks" | "threads" | "comments" | "diff";

export type PullRequestListState = "all" | "open" | "closed" | "merged";

export type PullRequestInvolvement = "all" | "reviewing" | "authored";

/**
 * `unapprove` withdraws the agent's own approval where a forge keeps
 * approvals apart from reviews (GitLab); GitHub has none and refuses it.
 */
export type PullRequestReviewVerdict = "approve" | "request-changes" | "comment" | "unapprove";

export type PullRequestWatchUntil = "checks" | "merged";

export type PullRequestLinkedState = "open" | "closed" | "merged";

export interface PullRequestReviewLineInput {
  readonly path: string;
  readonly line: number;
  readonly startLine?: number;
  readonly side?: "new" | "old";
  readonly body: string;
}

export interface PullRequestExtendedOutcome {
  readonly result: unknown;
  readonly isError: boolean;
}

export interface ParsedPullRequestUrl {
  readonly owner: string;
  readonly repository: string;
  readonly number: number;
  readonly url: string;
}

const PR_URL_PATH_PATTERN =
  /^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/(\d{1,9})(?:\/(?:files|commits|checks)?)?(?:[?#].*)?$/i;

/**
 * Parses a pull-request URL on the Project's GitHub host (github.com unless
 * the Project's repository lives on an Enterprise host) into owner,
 * repository, and pull-request number. A URL on any other host is refused, so
 * a github.com link never resolves against a same-named Enterprise
 * repository. Rejects non-PR URLs and invalid numbers.
 */
export function parseGithubPullRequestUrl(
  raw: string,
  host = "github.com",
): ParsedPullRequestUrl | undefined {
  const trimmed = raw.trim();
  const prefix = `https://${host}`;
  if (trimmed.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) return undefined;
  const match = PR_URL_PATH_PATTERN.exec(trimmed.slice(prefix.length));
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
    return undefined;
  }
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number <= 0) return undefined;
  return {
    owner: match[1],
    repository: match[2],
    number,
    url: `https://${host}/${match[1]}/${match[2]}/pull/${String(number)}`,
  };
}

/**
 * Extended pull-request capabilities for `octant_pull_request` beyond the
 * thread's single branch-create/update/comment/merge path: reading and listing
 * repository PRs, submitting structured reviews, resolving review threads,
 * requesting/removing reviewers, auto/stack/fast-forward merges, multi-PR
 * linking/unlinking, and batch review-guide generation.
 *
 * Kept behind a narrow port so `codeAppManagedTools` stays decoupled from the
 * concrete GitHub/Project PR services.
 */
export interface CodePullRequestExtendedPort {
  readonly read: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number?: number;
      readonly include?: ReadonlyArray<PullRequestIncludeSection>;
      readonly includeResolved?: boolean;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly list: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly state?: PullRequestListState;
      readonly involvement?: PullRequestInvolvement;
      readonly query?: string;
      readonly limit?: number;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly review: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number?: number;
      readonly verdict: PullRequestReviewVerdict;
      readonly body?: string;
      readonly expectedHeadSha?: string;
      readonly comments?: ReadonlyArray<PullRequestReviewLineInput>;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly respondThread: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number?: number;
      readonly reviewThreadId?: string;
      readonly body?: string;
      readonly resolved?: boolean;
      /**
       * Why the post may go ahead, as the tool decided it. GitLab's own
       * authority holds the claim to the Project's choice again; GitHub's
       * extended calls do not read it.
       */
      readonly claim?: GitlabCommentClaim;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly updateExtended: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number?: number;
      readonly title?: string;
      readonly body?: string;
      readonly draft?: boolean;
      readonly addLabels?: ReadonlyArray<string>;
      readonly removeLabels?: ReadonlyArray<string>;
      readonly requestReviewers?: ReadonlyArray<string>;
      readonly removeReviewers?: ReadonlyArray<string>;
      readonly state?: "open" | "closed";
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly mergeExtended: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number?: number;
      readonly method: "merge" | "squash" | "rebase" | "fast-forward";
      readonly headSha: string;
      readonly auto?: boolean;
      readonly stack?: boolean;
      /**
       * GitHub's stored choice the agent's call relied on instead of asking. The
       * host reads that choice again before anything reaches the forge.
       * Absent means the person approved this act.
       */
      readonly standing?: CodeMergeStandingSource;
      /** GitLab's authority checks the approval or stored choice again on the host. */
      readonly claim?: GitlabMergeClaim;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly watchExtended?: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number?: number;
      readonly until?: PullRequestWatchUntil;
      readonly current?: () => boolean;
      readonly prompt?: string;
      readonly base?: string;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly unwatchExtended?: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number?: number;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly link: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly numbers?: ReadonlyArray<number>;
      readonly urls?: ReadonlyArray<string>;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly unlink: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number?: number;
      readonly url?: string;
      readonly states?: ReadonlyArray<PullRequestLinkedState>;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly listLinked: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly states?: ReadonlyArray<PullRequestLinkedState>;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly writeGuides?: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly numbers: ReadonlyArray<number>;
      readonly confirm?: (numbers: ReadonlyArray<number>) => Promise<boolean>;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;

  readonly readGuide?: (
    input: {
      readonly windowId: WindowId;
      readonly threadId: CodeThreadId;
      readonly number: number;
    },
    signal?: AbortSignal,
  ) => Promise<PullRequestExtendedOutcome>;
}
