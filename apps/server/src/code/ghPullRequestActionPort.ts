import { createHash } from "node:crypto";
import type { RequiredChecksState } from "@octant/domain/code-pull-request-action-policy";
import {
  MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DESCRIPTION_BYTES,
  MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS,
  type CodeCheckoutId,
  type CodeProjectPullRequestReviewLineComment,
  type CodePullRequestReactionContent,
  type CodeThreadId,
} from "@octant/contracts";
import type { CodeOperationPullRequestPort } from "./codeOperationService";
import {
  ghHostnameArguments,
  ghRepositoryArguments,
  GhPullRequestPort,
  sanitizeGhEnvironment,
  validRepository,
  type GhCommandPort,
  type GhCommandResult,
} from "./ghPullRequestPort";
import type {
  ForgePullRequestActionPort,
  ForgeDeliveryTarget,
  ForgePullRequestActionContextResult,
  ForgePullRequestActionResult,
  ForgePullRequestIdentityRequest,
  ForgePullRequestListResult,
  ForgePullRequestListRow,
  ForgePullRequestMergeResult,
  ForgePullRequestOwnCommentsResult,
  ForgePullRequestHeadPushTarget,
  ForgePullRequestSummaryResult,
} from "./forgePullRequestPorts";

const MAX_COMMENT_BYTES = 65_536;
const MAX_TITLE_BYTES = 1_024;
const MAX_LABELS = 20;
const MAX_REVIEWERS = 20;
const NODE_ID_PATTERN = /^[A-Za-z0-9_=-]{1,128}$/;
const REVIEWER_LOGIN_PATTERN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,126}[A-Za-z0-9])?(?:\/[A-Za-z0-9_.-]{1,100})?$/;
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const VALID_REACTION_CONTENTS: ReadonlySet<string> = new Set([
  "THUMBS_UP",
  "THUMBS_DOWN",
  "LAUGH",
  "HOORAY",
  "CONFUSED",
  "HEART",
  "ROCKET",
  "EYES",
]);

const CONTEXT_THREADS_QUERY =
  "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){assignableUsers(first:100){nodes{login}} pullRequest(number:$number){author{login} reviewRequests(first:32){nodes{requestedReviewer{... on User{login}}}} reviewThreads(first:50){nodes{id isResolved isOutdated path comments(first:1){nodes{author{login} body}}}}}}}";

const OWN_COMMENTS_QUERY =
  "query($owner:String!,$name:String!,$number:Int!){viewer{login} repository(owner:$owner,name:$name){pullRequest(number:$number){comments(last:100){nodes{author{login} body}}}}}";

const VIEWER_LOGIN_QUERY = "query{viewer{login}}";

const OWN_REPLIES_QUERY =
  "query($thread:ID!){viewer{login} node(id:$thread){... on PullRequestReviewThread{pullRequest{number repository{name owner{login}}} comments(last:100){nodes{author{login} body}}}}}";

const THREAD_OWNER_QUERY =
  "query($thread:ID!){node(id:$thread){... on PullRequestReviewThread{pullRequest{number repository{name owner{login}}}}}}";

const REPLY_MUTATION =
  "mutation($thread:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){comment{id}}}";

const RESOLVE_REVIEW_THREAD_MUTATION =
  "mutation($thread:ID!){resolveReviewThread(input:{threadId:$thread}){thread{id isResolved}}}";

const UNRESOLVE_REVIEW_THREAD_MUTATION =
  "mutation($thread:ID!){unresolveReviewThread(input:{threadId:$thread}){thread{id isResolved}}}";

const SUBJECT_OWNER_QUERY =
  "query($subject:ID!){node(id:$subject){... on PullRequest{number repository{name owner{login}}} ... on IssueComment{issue{number repository{name owner{login}}}} ... on PullRequestReview{pullRequest{number repository{name owner{login}}}} ... on PullRequestReviewComment{pullRequest{number repository{name owner{login}}}}}}";

const ADD_REACTION_MUTATION =
  "mutation($subject:ID!,$content:ReactionContent!){addReaction(input:{subjectId:$subject,content:$content}){reaction{content}}}";

const REMOVE_REACTION_MUTATION =
  "mutation($subject:ID!,$content:ReactionContent!){removeReaction(input:{subjectId:$subject,content:$content}){reaction{content}}}";

/**
 * The forge calls behind the person's pull-request actions (labels, comments,
 * review replies, close, reopen), through the host's own `gh` login. Every call
 * names a pull request by repository and number; nothing here creates a
 * repository-wide label, deletes a branch, or approves a pull request.
 */
export class GhPullRequestActionPort implements ForgePullRequestActionPort {
  readonly #command: GhCommandPort;
  readonly #environment: NodeJS.ProcessEnv;

  constructor(options: {
    readonly command: GhCommandPort;
    readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  }) {
    this.#command = options.command;
    this.#environment = sanitizeGhEnvironment(options.inheritedEnvironment ?? process.env);
  }

  /**
   * Resolves the signed-in GitHub login for the host's active `gh` session, or
   * `undefined` when unavailable or unauthenticated.
   */
  async viewerLogin(host: string, signal: AbortSignal): Promise<string | undefined> {
    const result = await this.#run(
      ["api", "graphql", "-f", `query=${VIEWER_LOGIN_QUERY}`, ...ghHostnameArguments(host)],
      undefined,
      signal,
    );
    if (result === undefined || result.exitCode !== 0) return undefined;
    const value = parseJson(result.stdout);
    const login = pathOf(value, ["data", "viewer", "login"]);
    return typeof login === "string" && login.trim().length > 0 ? login.trim() : undefined;
  }

  /**
   * Lists pull requests in one specific GitHub repository across open, closed,
   * merged, or all states using the host's authenticated `gh` session.
   */
  async listPullRequests(
    request: {
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly state: "open" | "closed" | "merged" | "all";
      readonly limit?: number;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestListResult> {
    const { host } = request;
    const repository = repositoryOf({ host, owner: request.owner, name: request.name, number: 1 });
    if (repository === undefined) return { status: "unavailable" };
    const limit = Math.min(100, Math.max(1, Math.trunc(request.limit ?? 50)));
    const result = await this.#run(
      [
        "pr",
        "list",
        ...ghRepositoryArguments(host, repository),
        "--state",
        request.state,
        "--limit",
        String(limit),
        "--json",
        "number,title,url,isDraft,state,author,headRefName,baseRefName,headRefOid,reviewRequests,updatedAt",
      ],
      undefined,
      signal,
    );
    if (result === undefined || result.exitCode !== 0) return { status: "unavailable" };
    const parsed = parseJson(result.stdout);
    if (!Array.isArray(parsed)) return { status: "unavailable" };
    const rows: ForgePullRequestListRow[] = [];
    for (const item of parsed) {
      if (!isRecord(item)) continue;
      const number = item.number;
      const title = item.title;
      const rawState = typeof item.state === "string" ? item.state.toLowerCase() : "";
      const headBranch = item.headRefName;
      const baseBranch = item.baseRefName;
      const updatedAt = item.updatedAt;
      if (
        typeof number !== "number" ||
        !Number.isSafeInteger(number) ||
        number < 1 ||
        typeof title !== "string" ||
        (rawState !== "open" && rawState !== "closed" && rawState !== "merged") ||
        typeof headBranch !== "string" ||
        typeof baseBranch !== "string" ||
        typeof updatedAt !== "string"
      ) {
        continue;
      }
      const author = isRecord(item.author) ? loginText(item.author.login) : "";
      const url =
        typeof item.url === "string" && item.url.length > 0
          ? item.url
          : `https://${host}/${repository}/pull/${number}`;
      const headSha =
        typeof item.headRefOid === "string" && item.headRefOid.trim().length > 0
          ? item.headRefOid.trim()
          : undefined;
      const rawRequests = Array.isArray(item.reviewRequests) ? item.reviewRequests : [];
      const requested: string[] = [];
      for (const req of rawRequests) {
        if (!isRecord(req)) continue;
        if (typeof req.login === "string" && req.login.trim().length > 0) {
          requested.push(req.login.trim());
        } else if (typeof req.slug === "string" && req.slug.trim().length > 0) {
          requested.push(req.slug.trim());
        }
      }
      rows.push({
        number,
        title,
        url,
        draft: item.isDraft === true,
        state: rawState,
        author,
        headBranch,
        baseBranch,
        ...(headSha === undefined ? {} : { headSha }),
        ...(requested.length === 0 ? {} : { reviewRequestedFrom: requested }),
        updatedAt,
      });
    }
    return { status: "listed", rows };
  }

  async summary(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestSummaryResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined) return { status: "unavailable" };
    const result = await this.#run(
      [
        "pr",
        "view",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--json",
        "id,title,url,state,headRefName,baseRefName,headRefOid,baseRefOid,mergeable,body,updatedAt,isCrossRepository,headRepositoryOwner",
      ],
      undefined,
      signal,
    );
    if (result === undefined || result.exitCode !== 0) return { status: "unavailable" };
    const value = parseJson(result.stdout);
    if (!isRecord(value)) return { status: "unavailable" };
    const pullRequestNodeId =
      typeof value.id === "string" && NODE_ID_PATTERN.test(value.id) ? value.id : undefined;
    const state =
      value.state === "OPEN"
        ? "open"
        : value.state === "CLOSED"
          ? "closed"
          : value.state === "MERGED"
            ? "merged"
            : undefined;
    if (
      state === undefined ||
      typeof value.headRefName !== "string" ||
      typeof value.baseRefName !== "string" ||
      typeof value.headRefOid !== "string"
    ) {
      return { status: "unavailable" };
    }
    const baseSha =
      typeof value.baseRefOid === "string" &&
      /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(value.baseRefOid)
        ? value.baseRefOid
        : undefined;
    const title =
      typeof value.title === "string" && value.title.trim().length > 0
        ? value.title.trim().slice(0, MAX_TITLE_BYTES)
        : undefined;
    const url =
      typeof value.url === "string" && value.url.startsWith("https://") ? value.url : undefined;
    const headOwner =
      isRecord(value.headRepositoryOwner) && typeof value.headRepositoryOwner.login === "string"
        ? value.headRepositoryOwner.login.trim().slice(0, 255)
        : undefined;
    const crossRepository =
      typeof value.isCrossRepository === "boolean" ? value.isCrossRepository : undefined;
    const bodySha256 =
      typeof value.body === "string"
        ? createHash("sha256").update(value.body, "utf8").digest("hex")
        : undefined;
    const updatedAt =
      typeof value.updatedAt === "string" && ISO_UTC_PATTERN.test(value.updatedAt)
        ? value.updatedAt
        : undefined;
    return {
      status: "read",
      ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
      ...(title === undefined ? {} : { title }),
      ...(url === undefined ? {} : { url }),
      state,
      headBranch: value.headRefName,
      baseBranch: value.baseRefName,
      headSha: value.headRefOid,
      ...(baseSha === undefined ? {} : { baseSha }),
      ...(headOwner === undefined || headOwner.length === 0 ? {} : { headOwner }),
      ...(crossRepository === undefined ? {} : { crossRepository }),
      ...(bodySha256 === undefined ? {} : { bodySha256 }),
      ...(updatedAt === undefined ? {} : { updatedAt }),
      mergeability:
        value.mergeable === "MERGEABLE"
          ? "mergeable"
          : value.mergeable === "CONFLICTING"
            ? "conflicting"
            : "unknown",
    };
  }

  /**
   * What the person's controls name: the pull request's labels, the labels the
   * repository already has, and its review threads. Nothing here writes.
   */
  async readContext(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionContextResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined) return { status: "unavailable", reason: "unavailable" };
    const [view, labels, threads] = await Promise.all([
      this.#run(
        [
          "pr",
          "view",
          String(request.number),
          ...ghRepositoryArguments(host, repository),
          "--json",
          "labels",
        ],
        undefined,
        signal,
      ),
      this.#run(
        [
          "label",
          "list",
          ...ghRepositoryArguments(host, repository),
          "--limit",
          "100",
          "--json",
          "name",
        ],
        undefined,
        signal,
      ),
      this.#run(
        [
          "api",
          "graphql",
          "-f",
          `query=${CONTEXT_THREADS_QUERY}`,
          // -f keeps owner and name strings: -F would turn a repository named
          // `true` or `2048` into a boolean or integer GraphQL rejects.
          "-f",
          `owner=${request.owner}`,
          "-f",
          `name=${request.name}`,
          "-F",
          `number=${request.number}`,
          ...ghHostnameArguments(host),
        ],
        undefined,
        signal,
      ),
    ]);
    for (const result of [view, labels, threads]) {
      if (result === undefined) return { status: "unavailable", reason: "disconnected" };
      if (result.exitCode !== 0) {
        const diagnostic = `${result.stderr ?? ""}\n${result.stdout}`;
        return /HTTP 401|bad credentials|authentication required|not logged in/i.test(diagnostic)
          ? { status: "unavailable", reason: "unauthenticated" }
          : { status: "unavailable", reason: "unavailable" };
      }
    }
    const viewValue = parseJson(view?.stdout ?? "");
    const labelsValue = parseJson(labels?.stdout ?? "");
    const graphqlValue = parseJson(threads?.stdout ?? "");
    const nodes = pathOf(graphqlValue, [
      "data",
      "repository",
      "pullRequest",
      "reviewThreads",
      "nodes",
    ]);
    if (!isRecord(viewValue) || !Array.isArray(labelsValue) || !Array.isArray(nodes)) {
      return { status: "unavailable", reason: "unavailable" };
    }
    const authorLogin = pathOf(graphqlValue, [
      "data",
      "repository",
      "pullRequest",
      "author",
      "login",
    ]);
    const excludedAuthor =
      typeof authorLogin === "string" ? authorLogin.trim().toLowerCase() : undefined;
    const requestNodes = pathOf(graphqlValue, [
      "data",
      "repository",
      "pullRequest",
      "reviewRequests",
      "nodes",
    ]);
    const assignableNodes = pathOf(graphqlValue, [
      "data",
      "repository",
      "assignableUsers",
      "nodes",
    ]);
    const requestedReviewers = Array.isArray(requestNodes)
      ? uniqueReviewerLogins(
          requestNodes.map((entry) =>
            isRecord(entry) && isRecord(entry.requestedReviewer)
              ? entry.requestedReviewer.login
              : undefined,
          ),
          32,
        )
      : undefined;
    const candidateReviewers = Array.isArray(assignableNodes)
      ? uniqueReviewerLogins(
          assignableNodes.map((entry) => (isRecord(entry) ? entry.login : undefined)),
          100,
          excludedAuthor,
        )
      : undefined;
    return {
      status: "read",
      labels: labelNames(viewValue.labels).slice(0, 50),
      repositoryLabels: labelNames(labelsValue).slice(0, 100),
      reviewThreads: nodes.flatMap((node) => {
        if (!isRecord(node) || typeof node.id !== "string" || !NODE_ID_PATTERN.test(node.id)) {
          return [];
        }
        const first = pathOf(node, ["comments", "nodes", "0"]);
        return [
          {
            id: node.id,
            resolved: node.isResolved === true,
            outdated: node.isOutdated === true,
            path: typeof node.path === "string" ? node.path.slice(0, 1_024) : "",
            author: isRecord(first) && isRecord(first.author) ? loginText(first.author.login) : "",
            excerpt:
              isRecord(first) && typeof first.body === "string" ? first.body.slice(0, 400) : "",
          },
        ];
      }),
      ...(requestedReviewers === undefined ? {} : { requestedReviewers }),
      ...(candidateReviewers === undefined ? {} : { candidateReviewers }),
    };
  }

  /**
   * The required checks of the pull request: `none` when the repository
   * requires none, `unknown` when the forge could not be read. `gh` exits
   * non-zero while a check fails or is pending, so the exit code alone says
   * nothing; only the buckets do.
   */
  async requiredChecks(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<RequiredChecksState> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined) return "unknown";
    const result = await this.#run(
      [
        "pr",
        "checks",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--required",
        "--json",
        "name,bucket",
      ],
      undefined,
      signal,
    );
    if (result === undefined) return "unknown";
    const value = parseJson(result.stdout);
    if (!Array.isArray(value)) {
      return /no required checks|no checks reported/i.test(
        `${result.stderr ?? ""}\n${result.stdout}`,
      )
        ? "none"
        : "unknown";
    }
    if (value.length === 0) return "none";
    let pending = false;
    for (const entry of value) {
      if (!isRecord(entry)) return "unknown";
      if (entry.bucket === "fail" || entry.bucket === "cancel") return "failing";
      if (entry.bucket === "pending") pending = true;
      else if (entry.bucket !== "pass" && entry.bucket !== "skipping") return "unknown";
    }
    return pending ? "pending" : "passing";
  }

  /**
   * Adds and removes labels that already exist in the repository. A label the
   * repository lacks is refused as `label-not-found`: `gh` does not create it,
   * and neither does Octant.
   */
  async editLabels(
    request: ForgePullRequestIdentityRequest & {
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    const labels = [...request.add, ...request.remove];
    if (
      repository === undefined ||
      labels.length === 0 ||
      labels.length > MAX_LABELS ||
      !labels.every(validLabel)
    ) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "pr",
        "edit",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        ...(request.add.length === 0 ? [] : ["--add-label", request.add.join(",")]),
        ...(request.remove.length === 0 ? [] : ["--remove-label", request.remove.join(",")]),
      ],
      undefined,
      signal,
    );
  }

  async comment(
    request: ForgePullRequestIdentityRequest & { readonly body: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined || !validComment(request.body)) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "pr",
        "comment",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--body-file",
        "-",
      ],
      request.body,
      signal,
    );
  }

  /**
   * Submits a pull-request review (comment with inline line comments, approve,
   * or request changes) on the named head through the review API, so the forge
   * records the review on that commit and refuses one for a head that has
   * since moved. The review is posted under the person's name.
   */
  async review(
    request: ForgePullRequestIdentityRequest & {
      readonly event: "comment" | "approve" | "request-changes";
      readonly headSha: string;
      readonly body?: string;
      readonly comments?: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    const comments = request.comments ?? [];
    if (
      repository === undefined ||
      !/^[0-9a-f]{40}$/.test(request.headSha) ||
      (request.body !== undefined && !validComment(request.body)) ||
      comments.length > MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS ||
      !comments.every(validLineComment) ||
      (request.event === "request-changes" &&
        request.body === undefined &&
        comments.length === 0) ||
      (request.event === "comment" && request.body === undefined && comments.length === 0)
    ) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "api",
        "--method",
        "POST",
        `repos/${repository}/pulls/${request.number}/reviews`,
        "--input",
        "-",
        ...ghHostnameArguments(host),
      ],
      JSON.stringify({
        event:
          request.event === "approve"
            ? "APPROVE"
            : request.event === "request-changes"
              ? "REQUEST_CHANGES"
              : "COMMENT",
        commit_id: request.headSha,
        ...(request.body === undefined ? {} : { body: request.body }),
        ...(comments.length === 0
          ? {}
          : {
              comments: comments.map((entry) => ({
                path: entry.path,
                side: entry.side,
                line: entry.line,
                ...(entry.startLine !== undefined && entry.startLine < entry.line
                  ? { start_line: entry.startLine, start_side: entry.side }
                  : {}),
                body: entry.body,
              })),
            }),
      }),
      signal,
    );
  }

  /**
   * Requests or removes reviewers by GitHub login.
   */
  async requestReviewers(
    request: ForgePullRequestIdentityRequest & {
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    const logins = [...request.add, ...request.remove];
    if (
      repository === undefined ||
      logins.length === 0 ||
      logins.length > MAX_REVIEWERS ||
      !logins.every(validReviewer)
    ) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "pr",
        "edit",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        ...(request.add.length === 0 ? [] : ["--add-reviewer", request.add.join(",")]),
        ...(request.remove.length === 0 ? [] : ["--remove-reviewer", request.remove.join(",")]),
      ],
      undefined,
      signal,
    );
  }

  /**
   * Edits a pull request's title and/or description body. Optimistic conflict
   * detection against the live body hash / updated timestamp happens in the
   * action service before this call runs.
   */
  async edit(
    request: ForgePullRequestIdentityRequest & {
      readonly title?: string;
      readonly body?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined || (request.title === undefined && request.body === undefined)) {
      return { status: "refused", reason: "invalid" };
    }
    if (
      request.title !== undefined &&
      (request.title.trim().length === 0 ||
        request.title.includes("\0") ||
        Buffer.byteLength(request.title) > MAX_TITLE_BYTES)
    ) {
      return { status: "refused", reason: "invalid" };
    }
    if (
      request.body !== undefined &&
      (request.body.includes("\0") ||
        Buffer.byteLength(request.body) > MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DESCRIPTION_BYTES)
    ) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "pr",
        "edit",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        ...(request.title === undefined ? [] : ["--title", request.title.trim()]),
        ...(request.body === undefined ? [] : ["--body-file", "-"]),
      ],
      request.body,
      signal,
    );
  }

  /**
   * Adds or removes a reaction on the pull request body, a review, or a
   * comment. Verifies the subject node ID belongs to the named pull request
   * first because GraphQL node IDs are global.
   */
  async react(
    request: ForgePullRequestIdentityRequest & {
      readonly subjectId: string;
      readonly content: CodePullRequestReactionContent;
      readonly remove?: boolean;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    if (
      repositoryOf(request) === undefined ||
      !NODE_ID_PATTERN.test(request.subjectId) ||
      !VALID_REACTION_CONTENTS.has(request.content)
    ) {
      return { status: "refused", reason: "invalid" };
    }
    const owner = await this.#run(
      [
        "api",
        "graphql",
        "-f",
        `query=${SUBJECT_OWNER_QUERY}`,
        "-F",
        `subject=${request.subjectId}`,
        ...ghHostnameArguments(host),
      ],
      undefined,
      signal,
    );
    if (owner === undefined || owner.exitCode !== 0) {
      return { status: "unavailable", reason: "unavailable" };
    }
    if (!subjectBelongsTo(parseJson(owner.stdout), request)) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "api",
        "graphql",
        "-f",
        `query=${request.remove === true ? REMOVE_REACTION_MUTATION : ADD_REACTION_MUTATION}`,
        "-F",
        `subject=${request.subjectId}`,
        "-f",
        `content=${request.content}`,
        ...ghHostnameArguments(host),
      ],
      undefined,
      signal,
    );
  }

  /**
   * Replies in one review thread by the thread's node id. The thread is read
   * first and must belong to the named pull request: a node id is global, so
   * an id from another pull request or repository would otherwise post under
   * the person's name outside the scope they approved.
   */
  async replyToReviewThread(
    request: ForgePullRequestIdentityRequest & {
      readonly threadNodeId: string;
      readonly body: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    if (
      repositoryOf(request) === undefined ||
      !NODE_ID_PATTERN.test(request.threadNodeId) ||
      !validComment(request.body)
    ) {
      return { status: "refused", reason: "invalid" };
    }
    const owner = await this.#run(
      [
        "api",
        "graphql",
        "-f",
        `query=${THREAD_OWNER_QUERY}`,
        "-F",
        `thread=${request.threadNodeId}`,
        ...ghHostnameArguments(host),
      ],
      undefined,
      signal,
    );
    if (owner === undefined || owner.exitCode !== 0) {
      return { status: "unavailable", reason: "unavailable" };
    }
    if (!threadBelongsTo(parseJson(owner.stdout), request)) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "api",
        "graphql",
        "-f",
        `query=${REPLY_MUTATION}`,
        "-F",
        `thread=${request.threadNodeId}`,
        "-F",
        "body=@-",
        ...ghHostnameArguments(host),
      ],
      request.body,
      signal,
    );
  }

  /**
   * Resolves or reopens one review thread after confirming the node id belongs
   * to the named pull request.
   */
  async resolveReviewThread(
    request: ForgePullRequestIdentityRequest & {
      readonly threadNodeId: string;
      readonly resolved: boolean;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    if (repositoryOf(request) === undefined || !NODE_ID_PATTERN.test(request.threadNodeId)) {
      return { status: "refused", reason: "invalid" };
    }
    const owner = await this.#run(
      [
        "api",
        "graphql",
        "-f",
        `query=${THREAD_OWNER_QUERY}`,
        "-F",
        `thread=${request.threadNodeId}`,
        ...ghHostnameArguments(host),
      ],
      undefined,
      signal,
    );
    if (owner === undefined || owner.exitCode !== 0) {
      return { status: "unavailable", reason: "unavailable" };
    }
    if (!threadBelongsTo(parseJson(owner.stdout), request)) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "api",
        "graphql",
        "-f",
        `query=${request.resolved ? RESOLVE_REVIEW_THREAD_MUTATION : UNRESOLVE_REVIEW_THREAD_MUTATION}`,
        "-F",
        `thread=${request.threadNodeId}`,
        ...ghHostnameArguments(host),
      ],
      undefined,
      signal,
    );
  }

  /**
   * Advances the pull request's base branch strictly by fast-forward to the
   * exact reviewed head commit (`force: false`). Refuses if the pull request
   * is no longer open or its head moved.
   */
  async fastForwardMerge(
    request: ForgePullRequestIdentityRequest & {
      readonly headSha: string;
      readonly baseBranch?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined || !/^[0-9a-f]{40}$/i.test(request.headSha)) {
      return { status: "refused", reason: "invalid" };
    }
    const current = await this.summary(request, signal);
    if (current.status !== "read") return { status: "unavailable", reason: "unavailable" };
    if (current.state === "merged") return { status: "refused", reason: "merged" };
    if (current.state !== "open") return { status: "refused", reason: "not-open" };
    if (current.headSha.toLowerCase() !== request.headSha.toLowerCase()) {
      return { status: "refused", reason: "stale" };
    }
    if (request.baseBranch !== undefined && current.baseBranch !== request.baseBranch) {
      return { status: "refused", reason: "stale" };
    }
    const baseBranch = current.baseBranch;
    if (!validBranch(baseBranch)) return { status: "refused", reason: "invalid" };
    const encodedRef = baseBranch
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    return this.#act(
      [
        "api",
        "--method",
        "PATCH",
        `repos/${repository}/git/refs/heads/${encodedRef}`,
        "--input",
        "-",
        ...ghHostnameArguments(host),
      ],
      JSON.stringify({ sha: current.headSha, force: false }),
      signal,
    );
  }

  /**
   * Executes a fast-forward merge and normalizes the outcome to
   * `ForgePullRequestMergeResult` so `CodeProjectPullRequestService.merge` can
   * authorize, journal, and re-observe it through the authoritative merge path.
   */
  async fastForwardMergeByIdentity(
    request: ForgePullRequestIdentityRequest & {
      readonly headSha: string;
      readonly expectedBaseBranch?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestMergeResult> {
    const res = await this.fastForwardMerge(
      {
        host: request.host,
        owner: request.owner,
        name: request.name,
        number: request.number,
        headSha: request.headSha,
        ...(request.expectedBaseBranch === undefined
          ? {}
          : { baseBranch: request.expectedBaseBranch }),
      },
      signal,
    );
    if (res.status === "done") return { status: "merged" };
    if (res.status === "unavailable") return res;
    if (res.reason === "merged" || res.reason === "not-open") {
      return { status: "refused", reason: "not-open" };
    }
    if (res.reason === "stale") return { status: "refused", reason: "stale" };
    if (res.reason === "invalid") return { status: "refused", reason: "not-mergeable" };
    return { status: "refused", reason: "failed" };
  }

  /**
   * The bodies of the newest comments the signed-in person wrote on the pull
   * request, or in one of its review threads. A comment whose posting the host
   * lost is looked for here before it is posted again. Only the last 100 are
   * read, so a comment buried under more than that is reported absent.
   */
  async ownComments(
    request: ForgePullRequestIdentityRequest & { readonly threadNodeId?: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestOwnCommentsResult> {
    const { host } = request;
    if (repositoryOf(request) === undefined) return { status: "unavailable" };
    const thread = request.threadNodeId;
    if (thread !== undefined && !NODE_ID_PATTERN.test(thread)) return { status: "unavailable" };
    const result = await this.#run(
      thread === undefined
        ? [
            "api",
            "graphql",
            "-f",
            `query=${OWN_COMMENTS_QUERY}`,
            "-f",
            `owner=${request.owner}`,
            "-f",
            `name=${request.name}`,
            "-F",
            `number=${request.number}`,
            ...ghHostnameArguments(host),
          ]
        : [
            "api",
            "graphql",
            "-f",
            `query=${OWN_REPLIES_QUERY}`,
            "-F",
            `thread=${thread}`,
            ...ghHostnameArguments(host),
          ],
      undefined,
      signal,
    );
    if (result === undefined || result.exitCode !== 0) return { status: "unavailable" };
    const value = parseJson(result.stdout);
    if (thread !== undefined && !threadBelongsTo(value, request)) return { status: "unavailable" };
    const viewer = pathOf(value, ["data", "viewer", "login"]);
    const nodes =
      thread === undefined
        ? pathOf(value, ["data", "repository", "pullRequest", "comments", "nodes"])
        : pathOf(value, ["data", "node", "comments", "nodes"]);
    if (typeof viewer !== "string" || viewer === "" || !Array.isArray(nodes))
      return { status: "unavailable" };
    return {
      status: "read",
      bodies: nodes.flatMap((node) =>
        isRecord(node) &&
        isRecord(node.author) &&
        node.author.login === viewer &&
        typeof node.body === "string"
          ? [node.body]
          : [],
      ),
    };
  }

  /**
   * Points a stacked pull request at the branch the stack lands on, so merging
   * its parent first does not strand it on the parent's branch.
   */
  async retarget(
    request: ForgePullRequestIdentityRequest & { readonly baseBranch: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined || !validBranch(request.baseBranch)) {
      return { status: "refused", reason: "invalid" };
    }
    return this.#act(
      [
        "pr",
        "edit",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--base",
        request.baseBranch,
      ],
      undefined,
      signal,
    );
  }

  /**
   * Closes an open pull request, or reopens a closed one that was not merged.
   * The state is read first so a merged pull request is refused by name, and
   * the branch is never deleted.
   */
  async setState(
    request: ForgePullRequestIdentityRequest & { readonly state: "closed" | "open" },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined) return { status: "refused", reason: "invalid" };
    const current = await this.summary(request, signal);
    if (current.status !== "read") return { status: "unavailable", reason: "unavailable" };
    if (current.state === "merged") return { status: "refused", reason: "merged" };
    if (request.state === "closed" && current.state !== "open") {
      return { status: "refused", reason: "not-open" };
    }
    if (request.state === "open" && current.state !== "closed") {
      return { status: "refused", reason: "not-closed" };
    }
    return this.#act(
      [
        "pr",
        request.state === "closed" ? "close" : "reopen",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
      ],
      undefined,
      signal,
    );
  }

  /**
   * Marks a draft pull request ready for review (`draft: false`) or converts
   * an open pull request back into a draft (`draft: true`).
   */
  async setDraft(
    request: ForgePullRequestIdentityRequest & { readonly draft: boolean },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined) return { status: "refused", reason: "invalid" };
    return this.#act(
      [
        "pr",
        "ready",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        ...(request.draft ? ["--undo"] : []),
      ],
      undefined,
      signal,
    );
  }

  async #act(
    arguments_: readonly string[],
    stdin: string | undefined,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        arguments_,
        { environment: this.#environment, stdin },
        signal,
      );
    } catch {
      return { status: "unavailable", reason: "disconnected" };
    }
    if (result.timedOut === true) return { status: "unavailable", reason: "disconnected" };
    if (result.exitCode === 0) return { status: "done" };
    const diagnostic = `${result.stderr ?? ""}\n${result.stdout}`;
    if (/HTTP 401|bad credentials|authentication required|not logged in/i.test(diagnostic)) {
      return { status: "unavailable", reason: "unauthenticated" };
    }
    if (
      /Could not resolve host|no such host|connection refused|network is unreachable|TLS handshake|connection reset/i.test(
        diagnostic,
      )
    ) {
      return { status: "unavailable", reason: "disconnected" };
    }
    if (/label.*not found|could not add label|could not remove label/i.test(diagnostic)) {
      return { status: "refused", reason: "label-not-found" };
    }
    if (
      /could not add reviewer|could not remove reviewer|not a collaborator|reviewer.*not found|could not resolve to a User/i.test(
        diagnostic,
      )
    ) {
      return { status: "refused", reason: "reviewer-not-found" };
    }
    if (/own pull request|review cannot be requested from pull request author/i.test(diagnostic)) {
      return { status: "refused", reason: "own-pull-request" };
    }
    if (/commit_id|commit.*(not found|not part|no longer)/i.test(diagnostic)) {
      return { status: "refused", reason: "stale" };
    }
    if (
      /line could not be resolved|path could not be resolved|is not part of the pull request/i.test(
        diagnostic,
      )
    ) {
      return { status: "refused", reason: "invalid" };
    }
    return { status: "refused", reason: "failed" };
  }

  async headPushTarget(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestHeadPushTarget> {
    const { host } = request;
    const repository = repositoryOf(request);
    if (repository === undefined) return { status: "unavailable" };
    const viewed = await this.#run(
      [
        "pr",
        "view",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--json",
        "isCrossRepository,headRepository,headRepositoryOwner,maintainerCanModify",
      ],
      undefined,
      signal,
    );
    if (viewed === undefined || viewed.exitCode !== 0) return { status: "unavailable" };
    const value = parseJson(viewed.stdout);
    if (!isRecord(value) || typeof value.isCrossRepository !== "boolean")
      return { status: "unavailable" };
    if (!value.isCrossRepository) {
      // A same-repository head is pushed where the person already delivers;
      // the push itself is the check, and a refusal is reported as such.
      return {
        status: "read",
        owner: request.owner,
        name: request.name,
        crossRepository: false,
        pushable: true,
      };
    }
    const owner =
      isRecord(value.headRepositoryOwner) && typeof value.headRepositoryOwner.login === "string"
        ? value.headRepositoryOwner.login
        : undefined;
    const name =
      isRecord(value.headRepository) && typeof value.headRepository.name === "string"
        ? value.headRepository.name
        : undefined;
    if (owner === undefined || name === undefined || !validRepository(`${owner}/${name}`))
      return { status: "unavailable" };
    if (value.maintainerCanModify === true)
      return { status: "read", owner, name, crossRepository: true, pushable: true };
    const permissions = await this.#run(
      ["api", `repos/${owner}/${name}`, "--jq", ".permissions.push", ...ghHostnameArguments(host)],
      undefined,
      signal,
    );
    if (permissions === undefined) return { status: "unavailable" };
    // GitHub answers 404 for a fork the person cannot see, which is a real
    // denial: trying again cannot change it.
    if (permissions.exitCode !== 0 && /\bHTTP 404\b/.test(permissions.stderr ?? ""))
      return { status: "read", owner, name, crossRepository: true, pushable: false };
    // Any other read that failed is not a denial: the person is asked to try
    // again rather than told no.
    const answer = permissions.stdout.trim();
    if (permissions.exitCode !== 0 || (answer !== "true" && answer !== "false"))
      return { status: "permissions-unreadable" };
    return { status: "read", owner, name, crossRepository: true, pushable: answer === "true" };
  }

  async defaultBranch(
    request: Omit<ForgePullRequestIdentityRequest, "number">,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const repository = repositoryOf({ ...request, number: 1 });
    if (repository === undefined) return undefined;
    const viewed = await this.#run(
      [
        "repo",
        "view",
        ...ghRepositoryArguments(request.host, repository),
        "--json",
        "defaultBranchRef",
        "--jq",
        ".defaultBranchRef.name",
      ],
      undefined,
      signal,
    );
    const name = viewed?.exitCode === 0 ? viewed.stdout.trim() : "";
    return validBranch(name) ? name : undefined;
  }

  async #run(
    arguments_: readonly string[],
    stdin: string | undefined,
    signal: AbortSignal,
  ): Promise<GhCommandResult | undefined> {
    try {
      const result = await this.#command.run(
        arguments_,
        { environment: this.#environment, stdin },
        signal,
      );
      return result.timedOut === true ? undefined : result;
    } catch {
      return undefined;
    }
  }
}

function repositoryOf(request: ForgePullRequestIdentityRequest): string | undefined {
  const repository = `${request.owner}/${request.name}`;
  return validRepository(repository) && Number.isSafeInteger(request.number) && request.number > 0
    ? repository
    : undefined;
}

function validBranch(branch: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(branch) && !branch.includes("..");
}

function threadBelongsTo(value: unknown, request: ForgePullRequestIdentityRequest): boolean {
  if (!isRecord(value) || !isRecord(value.data) || !isRecord(value.data.node)) return false;
  const pullRequest = value.data.node.pullRequest;
  return pullRequestRecordMatches(pullRequest, request);
}

function subjectBelongsTo(value: unknown, request: ForgePullRequestIdentityRequest): boolean {
  if (!isRecord(value) || !isRecord(value.data) || !isRecord(value.data.node)) return false;
  const node = value.data.node;
  if (pullRequestRecordMatches(node, request)) return true;
  if (pullRequestRecordMatches(node.pullRequest, request)) return true;
  if (pullRequestRecordMatches(node.issue, request)) return true;
  return false;
}

function pullRequestRecordMatches(
  candidate: unknown,
  request: ForgePullRequestIdentityRequest,
): boolean {
  if (!isRecord(candidate) || !isRecord(candidate.repository)) return false;
  const owner = candidate.repository.owner;
  return (
    candidate.number === request.number &&
    candidate.repository.name === request.name &&
    isRecord(owner) &&
    owner.login === request.owner
  );
}

function validLabel(label: string): boolean {
  return (
    label.length >= 1 &&
    label.length <= 50 &&
    !label.includes("\0") &&
    !/[\n\r,]/.test(label) &&
    label.trim() === label
  );
}

function validReviewer(login: string): boolean {
  return REVIEWER_LOGIN_PATTERN.test(login);
}

function validLineComment(comment: CodeProjectPullRequestReviewLineComment): boolean {
  return (
    comment.path.trim().length > 0 &&
    comment.path.trim() === comment.path &&
    Buffer.byteLength(comment.path) <= 1_024 &&
    !comment.path.includes("\0") &&
    !comment.path.startsWith("/") &&
    !comment.path.includes("\\") &&
    !comment.path.split("/").includes("..") &&
    (comment.side === "LEFT" || comment.side === "RIGHT") &&
    Number.isSafeInteger(comment.line) &&
    comment.line > 0 &&
    (comment.startLine === undefined ||
      (Number.isSafeInteger(comment.startLine) &&
        comment.startLine > 0 &&
        comment.startLine <= comment.line)) &&
    validComment(comment.body)
  );
}

function uniqueReviewerLogins(
  values: ReadonlyArray<unknown>,
  maximum: number,
  excludeLower?: string,
): string[] {
  const logins: string[] = [];
  const seen = new Set<string>();
  for (const entry of values) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!validReviewer(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (excludeLower !== undefined && key === excludeLower) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    logins.push(trimmed);
    if (logins.length >= maximum) break;
  }
  return logins;
}

function validComment(body: string): boolean {
  return body.trim() !== "" && !body.includes("\0") && Buffer.byteLength(body) <= MAX_COMMENT_BYTES;
}

function labelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) =>
    isRecord(entry) && typeof entry.name === "string" && validLabel(entry.name) ? [entry.name] : [],
  );
}

function loginText(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 255) : "";
}

function pathOf(value: unknown, path: ReadonlyArray<string>): unknown {
  let current = value;
  for (const key of path) {
    if (Array.isArray(current)) current = current[Number(key)];
    else if (isRecord(current)) current = current[key];
    else return undefined;
  }
  return current;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The production pull-request port: the thread-scoped calls and the
 * identity-scoped actions over one `gh` command port. Each call goes through
 * its instance, because a class-backed port reads private state through `this`.
 */
export function createGhPullRequestPort(options: {
  readonly command: GhCommandPort;
  readonly resolveTarget: (
    threadId: CodeThreadId,
    checkoutId?: CodeCheckoutId,
  ) => Promise<ForgeDeliveryTarget | undefined>;
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
}): CodeOperationPullRequestPort {
  const inherited =
    options.inheritedEnvironment === undefined
      ? {}
      : { inheritedEnvironment: options.inheritedEnvironment };
  const port = new GhPullRequestPort({
    command: options.command,
    resolveTarget: options.resolveTarget,
    ...inherited,
  });
  const actions = new GhPullRequestActionPort({ command: options.command, ...inherited });
  return {
    ensure: (input, signal) => port.ensure(input, signal),
    update: (input, signal) => port.update(input, signal),
    observeReview: (input, signal) => port.observeReview(input, signal),
    locate: (threadId, state, signal, checkoutId) =>
      port.locate(threadId, state, signal, checkoutId),
    actions: {
      defaultBranch: async (input, signal) => {
        const target = await options.resolveTarget(input.threadId, input.checkoutId);
        const parts = target?.baseRepository.split("/") ?? [];
        const [owner, name] = parts;
        return target === undefined ||
          parts.length !== 2 ||
          owner === undefined ||
          name === undefined
          ? undefined
          : actions.defaultBranch({ host: target.host, owner, name }, signal);
      },
      editLabels: (input, signal) => actions.editLabels(input, signal),
      comment: (input, signal) => actions.comment(input, signal),
      replyToReviewThread: (input, signal) => actions.replyToReviewThread(input, signal),
      ownComments: (input, signal) => actions.ownComments(input, signal),
      retarget: (input, signal) => actions.retarget(input, signal),
      setState: (input, signal) => actions.setState(input, signal),
      summary: (input, signal) => actions.summary(input, signal),
      requiredChecks: (input, signal) => actions.requiredChecks(input, signal),
      merge: (input, signal) => port.mergeByIdentity(input, signal),
    },
  };
}
