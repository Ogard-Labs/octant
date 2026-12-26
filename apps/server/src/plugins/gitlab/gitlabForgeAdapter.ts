/**
 * The bundled GitLab forge plugin. It holds the reach a third-party forge
 * plugin gets and nothing more: each call's host port, whose `fetch` reaches
 * only that request's GitLab API, and an opaque sign-in reference the host
 * swaps for the person's `glab` login. It never sees a token, runs no
 * command and reads no file.
 */
import { MAX_CODE_PULL_REQUEST_REVIEW_ITEMS } from "@octant/contracts/code-operations";
import { decodeForgeKind } from "@octant/contracts/forge-identity";
import { asciiLowerCase } from "@octant/domain/forge-remote-identity";
import { hasGitlabQuickActionLine } from "@octant/domain/gitlab-quick-actions";
import { isRecognisedGitlabHost } from "@octant/domain/gitlab-remote-identity";
import {
  FORGE_ADAPTER_CONTRIBUTION_KIND,
  type ForgeAdapter,
  type ForgeAutoMergeRequest,
  type ForgeAutoMergeResult,
  type ForgeChangeRequest,
  type ForgeChangeRequestRequest,
  type ForgeChangeRequestResult,
  type ForgeCheck,
  type ForgeCheckState,
  type ForgeCiLogsRequest,
  type ForgeCiLogsResult,
  type ForgeCiRerunPlan,
  type ForgeCiRerunRequest,
  type ForgeCiRerunResult,
  type ForgeCiRerunStart,
  type ForgeCommentRequest,
  type ForgeCreateRequest,
  type ForgeHostPort,
  type ForgeLineComment,
  type ForgeListRequest,
  type ForgeMergeMethod,
  type ForgeMergeQueueState,
  type ForgeMergeRequest,
  type ForgeMergeResult,
  type ForgeObservation,
  type ForgeObserveRequest,
  type ForgeReadRequest,
  type ForgeRepositoryRequest,
  type ForgeResolveThreadRequest,
  type ForgeReviewDecision,
  type ForgeReviewersRequest,
  type ForgeReviewRequest,
  type ForgeThread,
  type ForgeUnavailable,
  type ForgeUpdateRequest,
  type ForgeViewerPermissionsResult,
  type ForgeWriteRefusal,
  type ForgeWriteResult,
} from "@octant/plugin-host/ports/forge";
import {
  INTEGRATION_CREDENTIAL_REF_HEADER,
  type IntegrationHostPort,
  type IntegrationSourceRegistration,
} from "@octant/plugin-host/ports/integration";
import { mergeBlockers, positiveId, readFeedback, stopsObservation } from "./gitlabActivity";

const MAX_PAGE = 100;
/**
 * Merge requests per GraphQL enrichment query. GitLab caps a query's
 * complexity; twenty merge requests with their pipeline, approvers and
 * reviewers stay well under it. A live read of a project with many merge
 * requests sets the final size.
 */
const GRAPHQL_BATCH = 20;
/** Discussion pages read for one merge request, at 100 a page. */
const MAX_DISCUSSION_PAGES = 5;
/**
 * Pipeline job and trigger-job pages read for one merge request, together, at
 * 100 a page: room for the 500 checks a review carries. A pipeline with more
 * reads as unread checks.
 */
const MAX_JOB_PAGES = 6;
/**
 * Reviewer pages read for one merge request, at 100 a page. GitLab allows 200
 * reviewers on a merge request; a list still running past these pages reads
 * as failed rather than as a shorter set.
 */
const MAX_REVIEWER_PAGES = 3;

type Answer =
  | {
      readonly status: "ok";
      readonly body: unknown;
      readonly nextPage: boolean;
      readonly headers: Headers;
      readonly httpStatus: number;
    }
  | ForgeUnavailable;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> {
  return Array.isArray(value) ? (value as ReadonlyArray<unknown>).filter(isRecord) : [];
}

function nodesOf(value: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> {
  return isRecord(value) ? records(value.nodes) : [];
}

/** Whether a GraphQL connection was read: GitLab answers `null` for one it withholds. */
function hasNodes(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.nodes);
}

/** One request through the call's host port, answered as the seam reads it. */
async function send(port: ForgeHostPort, request: Request, signal: AbortSignal): Promise<Answer> {
  let response: Response;
  try {
    response = await port.fetch(request);
  } catch {
    return { status: "unavailable", reason: signal.aborted ? "timeout" : "failed" };
  }
  if (response.status === 401) return { status: "unavailable", reason: "signed-out" };
  if (response.status === 403) return { status: "unavailable", reason: "forbidden" };
  if (response.status === 404) return { status: "unavailable", reason: "not-found" };
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after"));
    return Number.isSafeInteger(retry) && retry > 0
      ? { status: "unavailable", reason: "rate-limited", retryAfterSeconds: retry }
      : { status: "unavailable", reason: "rate-limited" };
  }
  if (!response.ok) return { status: "unavailable", reason: "failed" };
  try {
    return {
      status: "ok",
      body: await response.json(),
      headers: response.headers,
      httpStatus: response.status,
      nextPage: (response.headers.get("x-next-page") ?? "").trim() !== "",
    };
  } catch {
    return { status: "unavailable", reason: "malformed" };
  }
}

function headers(port: ForgeHostPort): Headers {
  const result = new Headers({ accept: "application/json" });
  if (port.signIn !== undefined) result.set(INTEGRATION_CREDENTIAL_REF_HEADER, port.signIn);
  return result;
}

/** One GitLab REST read through the call's host port. */
async function read(port: ForgeHostPort, path: string, signal: AbortSignal): Promise<Answer> {
  return send(
    port,
    new Request(`https://${String(port.host)}/api/v4/${path}`, { headers: headers(port), signal }),
    signal,
  );
}

/**
 * One GraphQL query. Its text holds no string literal: the project's path and
 * the iids travel as variables, which is all a read call's port admits. An
 * answer that carries `errors` is not used at all, so a rejected or partial
 * query leaves what it would have said unknown.
 */
async function graphql(
  port: ForgeHostPort,
  query: string,
  variables: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<Read<Readonly<Record<string, unknown>>>> {
  const request = headers(port);
  request.set("content-type", "application/json");
  const answer = await send(
    port,
    new Request(`https://${String(port.host)}/api/graphql`, {
      method: "POST",
      headers: request,
      body: JSON.stringify({ query, variables }),
      signal,
    }),
    signal,
  );
  if (answer.status !== "ok") return answer;
  if (!isRecord(answer.body) || answer.body.errors !== undefined) {
    return { status: "unavailable", reason: "failed" };
  }
  const project = isRecord(answer.body.data) ? answer.body.data.project : undefined;
  return isRecord(project)
    ? { status: "read", value: project }
    : { status: "unavailable", reason: "malformed" };
}

const projectPath = (request: ForgeRepositoryRequest) =>
  `projects/${encodeURIComponent(String(request.repository.path))}`;

const MERGE_REQUEST_STATE: Readonly<Record<ForgeListRequest["state"], string>> = {
  open: "opened",
  closed: "closed",
  merged: "merged",
  all: "all",
};

/**
 * `detailed_merge_status` values that say nothing about a git conflict: the
 * merge request is blocked, if at all, by something other than its diff.
 * Every other value, including `need_rebase`, `checking` and any value GitLab
 * adds later, reads as unknown rather than as mergeable.
 */
const MERGEABLE_STATUSES: ReadonlySet<string> = new Set([
  "mergeable",
  "draft_status",
  "not_approved",
  "ci_must_pass",
  "ci_still_running",
  "discussions_not_resolved",
  "blocked_status",
  "requested_changes",
  "external_status_checks",
  "jira_association_missing",
  "title_regex",
  "merge_time",
  "security_policy_violations",
  "locked_paths",
  "locked_lfs_files",
]);
/** `broken_status` is GitLab's "can't merge due to a potential conflict". */
const CONFLICT_STATUSES: ReadonlySet<string> = new Set(["conflict", "broken_status"]);

function mergeabilityOf(
  value: Readonly<Record<string, unknown>>,
): "mergeable" | "conflicting" | "unknown" {
  const status = value.detailed_merge_status;
  if (value.has_conflicts === true) return "conflicting";
  if (typeof status !== "string") return "unknown";
  if (CONFLICT_STATUSES.has(status)) return "conflicting";
  return MERGEABLE_STATUSES.has(status) ? "mergeable" : "unknown";
}

/**
 * The requested reviewers' usernames as GitLab lists them. The host bounds
 * and de-duplicates them, as it must for any plugin's answer.
 */
function reviewersOf(value: unknown): ReadonlyArray<string> {
  return records(value).flatMap((reviewer) =>
    typeof reviewer.username === "string" && reviewer.username.length > 0
      ? [reviewer.username]
      : [],
  );
}

/** A pipeline's status (GraphQL's upper case or REST's lower case) as a row's summary. */
function pipelineSummary(status: unknown): ForgeChangeRequest["checks"] {
  if (typeof status !== "string") return undefined;
  switch (status.toUpperCase()) {
    case "SUCCESS":
      return "passing";
    case "FAILED":
    case "CANCELED":
    case "CANCELING":
      return "failing";
    case "SKIPPED":
      return undefined;
    default:
      return "pending";
  }
}

/** A job's or pipeline's status as one check's state. */
function checkState(status: unknown): ForgeCheckState {
  switch (typeof status === "string" ? status.toUpperCase() : "") {
    case "SUCCESS":
      return "passed";
    case "FAILED":
      return "failed";
    case "CANCELED":
    case "CANCELING":
      return "cancelled";
    case "SKIPPED":
      return "skipped";
    case "MANUAL":
      return "awaiting-approval";
    default:
      return "pending";
  }
}

/**
 * The review decision, first match wins: a reviewer who asked for changes,
 * then any approval, then a reviewer who has not finished. GitLab's own
 * `approved` flag is not used alone: it is true on a project with no approval
 * rules even when nobody approved. GitLab answers `null` for a connection the
 * account cannot read and `{ nodes: [] }` for one that is empty, so a `null`
 * reviewers or approvers connection leaves the decision unknown rather than
 * reading as "No review requested".
 */
function reviewDecisionOf(
  mergeRequest: Readonly<Record<string, unknown>>,
): ForgeReviewDecision | undefined {
  if (!hasNodes(mergeRequest.reviewers) || !hasNodes(mergeRequest.approvedBy)) return undefined;
  const states = nodesOf(mergeRequest.reviewers).map((reviewer) =>
    isRecord(reviewer.mergeRequestInteraction)
      ? reviewer.mergeRequestInteraction.reviewState
      : undefined,
  );
  if (states.includes("REQUESTED_CHANGES")) return "changes-requested";
  if (nodesOf(mergeRequest.approvedBy).length > 0) return "approved";
  if (states.includes("UNREVIEWED") || states.includes("REVIEW_STARTED")) return "pending";
  return "none";
}

function changeRequestFrom(value: unknown, withBody = false): ForgeChangeRequest | undefined {
  if (!isRecord(value)) return undefined;
  const { iid, id, web_url, title, target_branch, source_branch, updated_at } = value;
  const author = isRecord(value.author) ? value.author.username : undefined;
  const state =
    value.state === "opened"
      ? "open"
      : value.state === "merged"
        ? "merged"
        : value.state === "closed" || value.state === "locked"
          ? "closed"
          : undefined;
  if (
    typeof iid !== "number" ||
    typeof web_url !== "string" ||
    typeof title !== "string" ||
    typeof target_branch !== "string" ||
    typeof source_branch !== "string" ||
    typeof updated_at !== "string" ||
    typeof author !== "string" ||
    state === undefined
  ) {
    return undefined;
  }
  const reviewers = reviewersOf(value.reviewers);
  const labels = value.labels;
  if (
    withBody &&
    (!positiveId(id) ||
      !positiveId(iid) ||
      !positiveId(value.target_project_id) ||
      (value.project_id !== undefined && value.project_id !== value.target_project_id) ||
      (value.source_project_id != null && !positiveId(value.source_project_id)) ||
      typeof value.created_at !== "string" ||
      (value.description !== null && typeof value.description !== "string") ||
      !Array.isArray(labels) ||
      !labels.every((label) => typeof label === "string"))
  )
    return undefined;
  return {
    number: iid,
    ...(typeof id === "number" ? { forgeId: String(id) } : {}),
    url: web_url,
    title,
    ...(withBody && { body: typeof value.description === "string" ? value.description : "" }),
    state,
    draft: value.draft === true || value.work_in_progress === true,
    author,
    baseBranch: target_branch,
    headBranch: source_branch,
    ...(typeof value.sha === "string" ? { headSha: value.sha } : {}),
    ...(typeof value.source_project_id === "number" && typeof value.target_project_id === "number"
      ? { crossRepository: value.source_project_id !== value.target_project_id }
      : {}),
    ...(typeof value.created_at === "string" ? { createdAt: value.created_at } : {}),
    updatedAt: updated_at,
    mergeability: mergeabilityOf(value),
    ...(Array.isArray(labels) && labels.every((label): label is string => typeof label === "string")
      ? { labels }
      : {}),
    ...(reviewers.length > 0 ? { reviewRequestedFrom: reviewers } : {}),
  };
}

interface ListTotals {
  readonly total: string | null;
  readonly pages: string | null;
}

/** Keep page evidence across the whole look, even if a later page omits the totals. */
function listTotals(
  answer: Extract<Answer, { status: "ok" }>,
  page: number,
  perPage: number,
  count: number,
  limit: number,
  previous: ListTotals | undefined,
): ListTotals | undefined {
  const { headers, nextPage } = answer;
  const end = (page - 1) * perPage + count;
  const total = previous?.total ?? headers.get("x-total");
  const pages = previous?.pages ?? headers.get("x-total-pages");
  if (
    answer.httpStatus !== 200 ||
    count > perPage ||
    (page > 1 && !count) ||
    (headers.has("x-total") && headers.get("x-total") !== total) ||
    (headers.has("x-total-pages") && headers.get("x-total-pages") !== pages) ||
    (headers.has("x-page") && headers.get("x-page") !== String(page)) ||
    (headers.has("x-per-page") && headers.get("x-per-page") !== String(perPage)) ||
    (nextPage && (headers.get("x-next-page") !== String(page + 1) || count !== perPage)) ||
    (!nextPage && /rel\s*=\s*"?next\b/iu.test(headers.get("link") ?? "")) ||
    (total !== null &&
      pages !== null &&
      end > 0 &&
      Math.ceil(Number(total) / perPage) !== Number(pages)) ||
    (total !== null &&
      (!/^\d+$/u.test(total) || (nextPage ? Number(total) <= end : Number(total) !== end))) ||
    (pages !== null &&
      (!/^\d+$/u.test(pages) ||
        (nextPage
          ? Number(pages) <= page
          : Number(pages) !== page && !(end === 0 && pages === "0"))))
  )
    return undefined;
  // Without pagination headers, a full page proves only the requested prefix.
  if (
    end < limit &&
    count === perPage &&
    !headers.has("x-next-page") &&
    total === null &&
    pages === null
  )
    return undefined;
  return { total, pages };
}

const LIST_ENRICHMENT_QUERY = `query($fullPath: ID!, $iids: [String!]) {
  project(fullPath: $fullPath) {
    mergeRequests(iids: $iids, first: ${GRAPHQL_BATCH}) {
      nodes {
        iid
        headPipeline { status }
        approvedBy(first: 1) { nodes { username } }
        reviewers { nodes { username mergeRequestInteraction { reviewState } } }
      }
    }
  }
}`;

/**
 * Each listed merge request's pipeline state and review decision, read in
 * batches. A batch GitLab refuses or answers with errors leaves those merge
 * requests' pipeline and review unknown; it never fails the list.
 */
async function enrich(
  request: ForgeListRequest,
  changeRequests: ReadonlyArray<ForgeChangeRequest>,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ReadonlyArray<ForgeChangeRequest>> {
  const facts = new Map<string, Pick<ForgeChangeRequest, "checks" | "review">>();
  for (let start = 0; start < changeRequests.length; start += GRAPHQL_BATCH) {
    if (signal.aborted) break;
    const iids = changeRequests
      .slice(start, start + GRAPHQL_BATCH)
      .map((changeRequest) => String(changeRequest.number));
    const project = await graphql(
      port,
      LIST_ENRICHMENT_QUERY,
      { fullPath: String(request.repository.path), iids },
      signal,
    );
    const nodes = project.status === "read" ? nodesOf(project.value.mergeRequests) : [];
    for (const node of nodes) {
      if (typeof node.iid !== "string" || !iids.includes(node.iid)) continue;
      const pipeline = isRecord(node.headPipeline) ? node.headPipeline.status : undefined;
      const checks = pipelineSummary(pipeline);
      const review = reviewDecisionOf(node);
      facts.set(node.iid, {
        ...(checks === undefined ? {} : { checks }),
        ...(review === undefined ? {} : { review }),
      });
    }
  }
  return changeRequests.map((changeRequest) => ({
    ...changeRequest,
    ...facts.get(String(changeRequest.number)),
  }));
}

const encoder = new TextEncoder();

/**
 * One file's part of a unified diff. GitLab sends each file's hunks; the
 * `diff --git` header and its mode and rename lines are written here, and the
 * `---`/`+++` lines too unless GitLab's unified answer already carries them.
 */
function fileDiffText(file: Readonly<Record<string, unknown>>): string | undefined {
  const oldPath = file.old_path;
  const newPath = file.new_path;
  if (typeof oldPath !== "string" || typeof newPath !== "string") return undefined;
  const lines = [`diff --git a/${oldPath} b/${newPath}`];
  if (file.new_file === true) {
    lines.push(`new file mode ${typeof file.b_mode === "string" ? file.b_mode : "100644"}`);
  } else if (file.deleted_file === true) {
    lines.push(`deleted file mode ${typeof file.a_mode === "string" ? file.a_mode : "100644"}`);
  } else if (
    typeof file.a_mode === "string" &&
    typeof file.b_mode === "string" &&
    file.a_mode !== file.b_mode
  ) {
    lines.push(`old mode ${file.a_mode}`, `new mode ${file.b_mode}`);
  }
  if (file.renamed_file === true) lines.push(`rename from ${oldPath}`, `rename to ${newPath}`);
  const hunks = typeof file.diff === "string" ? file.diff : "";
  if (!hunks.startsWith("--- ") && hunks !== "") {
    lines.push(
      file.new_file === true ? "--- /dev/null" : `--- a/${oldPath}`,
      file.deleted_file === true ? "+++ /dev/null" : `+++ b/${newPath}`,
    );
  }
  const header = `${lines.join("\n")}\n`;
  return hunks === "" ? header : `${header}${hunks.endsWith("\n") ? hunks : `${hunks}\n`}`;
}

/**
 * The merge request's unified diff from its first page of file diffs, cut at
 * the last whole line within `maxBytes`. It is truncated when it was cut, when
 * GitLab has more pages, or when GitLab left a file out as collapsed or too
 * large.
 */
function diffFrom(
  files: ReadonlyArray<Readonly<Record<string, unknown>>>,
  morePages: boolean,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  let text = "";
  let bytes = 0;
  let truncated = morePages;
  for (const file of files) {
    if (file.collapsed === true || file.too_large === true) truncated = true;
    const part = fileDiffText(file);
    if (part === undefined) continue;
    const size = encoder.encode(part).byteLength;
    if (bytes + size <= maxBytes) {
      text += part;
      bytes += size;
      continue;
    }
    truncated = true;
    const room = encoder.encode(part).subarray(0, maxBytes - bytes);
    const fitting = new TextDecoder().decode(room);
    const lastLine = fitting.lastIndexOf("\n");
    if (lastLine >= 0) text += fitting.slice(0, lastLine + 1);
    break;
  }
  return { text, truncated };
}

/**
 * The merge request's discussions as threads, first note first. System notes
 * (GitLab's "added 1 commit") are not discussion. A thread is resolved when
 * every note in it that can be resolved is, and outdated when its position was
 * taken on another head than the merge request's current one.
 */
function threadsFrom(
  discussions: ReadonlyArray<Readonly<Record<string, unknown>>>,
  headSha: string | undefined,
): ReadonlyArray<ForgeThread> {
  const threads: ForgeThread[] = [];
  for (const discussion of discussions) {
    const notes = records(discussion.notes);
    const [first] = notes;
    if (first === undefined || first.system === true || typeof discussion.id !== "string") continue;
    const author = isRecord(first.author) ? first.author.username : undefined;
    const resolvable = notes.filter((note) => note.resolvable === true);
    const position = isRecord(first.position) ? first.position : undefined;
    threads.push({
      id: discussion.id,
      resolved: resolvable.length > 0 && resolvable.every((note) => note.resolved === true),
      outdated:
        position !== undefined &&
        typeof position.head_sha === "string" &&
        headSha !== undefined &&
        position.head_sha !== headSha,
      ...(typeof position?.new_path === "string" ? { path: position.new_path } : {}),
      author: typeof author === "string" ? author : "",
      excerpt: typeof first.body === "string" ? first.body : "",
    });
  }
  return threads;
}

function detailQuery(withJobs: boolean): string {
  const jobs = withJobs
    ? `headPipeline {
        id
        status
        jobs(retried: false, first: ${MAX_PAGE}) {
          pageInfo { hasNextPage }
          nodes { name status allowFailure webPath }
        }
      }`
    : "";
  return `query($fullPath: ID!, $iid: String!) {
  project(fullPath: $fullPath) {
    mergeRequest(iid: $iid) {
      iid
      approvedBy(first: 1) { nodes { username } }
      reviewers { nodes { username mergeRequestInteraction { reviewState } } }
      ${jobs}
    }
  }
}`;
}

/** A GraphQL job (`webPath`, `allowFailure`) as one check. */
function jobCheck(job: Readonly<Record<string, unknown>>, webUrl: string): ForgeCheck | undefined {
  if (
    typeof job.name !== "string" ||
    job.name.trim().length === 0 ||
    typeof job.status !== "string" ||
    job.status.length === 0 ||
    typeof job.allowFailure !== "boolean"
  )
    return undefined;
  let url: string | undefined;
  if (typeof job.webPath === "string" && job.webPath.startsWith("/")) {
    try {
      url = new URL(job.webPath, webUrl).href;
    } catch {
      url = undefined;
    }
  }
  return {
    name: job.name,
    kind: "job",
    state: checkState(job.status),
    required: !job.allowFailure,
    ...(url === undefined ? {} : { url }),
  };
}

/**
 * A REST job (`web_url`, `allow_failure`) as the same check its GraphQL node
 * gives. A link is kept only on the merge request's own origin, as a GraphQL
 * `webPath` resolved against the merge request's link always is.
 */
function restJobCheck(
  job: Readonly<Record<string, unknown>>,
  webUrl: string,
): ForgeCheck | undefined {
  let webPath: string | undefined;
  if (typeof job.web_url === "string") {
    try {
      const url = new URL(job.web_url);
      if (url.origin === new URL(webUrl).origin) webPath = `${url.pathname}${url.search}`;
    } catch {
      webPath = undefined;
    }
  }
  const check = jobCheck(
    {
      name: job.name,
      status: job.status,
      allowFailure: job.allow_failure,
      ...(webPath === undefined ? {} : { webPath }),
    },
    webUrl,
  );
  return check && positiveId(job.id) && isRecord(job.pipeline) && positiveId(job.pipeline.id)
    ? { ...check, jobId: String(job.id), runId: String(job.pipeline.id) }
    : check;
}

/**
 * The trigger jobs GitLab lists, one per name: the attempt with the highest
 * id. The trigger-jobs listing takes no `include_retried`, and GitLab does not
 * say it drops retried attempts, while GraphQL's `jobs(retried: false)` counts
 * a retried trigger once, as its latest attempt.
 */
function latestAttempts(
  bridges: ReadonlyArray<Readonly<Record<string, unknown>>>,
): ReadonlyArray<Readonly<Record<string, unknown>>> {
  const latest = new Map<unknown, Readonly<Record<string, unknown>>>();
  const idOf = (bridge: Readonly<Record<string, unknown>>) =>
    typeof bridge.id === "number" ? bridge.id : -1;
  for (const bridge of bridges) {
    const kept = latest.get(bridge.name);
    if (kept === undefined || idOf(bridge) > idOf(kept)) latest.set(bridge.name, bridge);
  }
  return [...latest.values()];
}

/**
 * Every latest job of a pipeline with more than one GraphQL page of them,
 * read through REST. The host admits no cursor variable in a GraphQL read.
 * GraphQL's `jobs` holds trigger jobs too, but REST lists them apart: `jobs`
 * leaves them out, so `trigger_jobs` is read as well, or a failed downstream
 * trigger would drop out and the checks could read green. REST `jobs` lists
 * only each job's latest attempt unless `include_retried` is set, as
 * `jobs(retried: false)` does. A failed page, pages left after
 * `MAX_JOB_PAGES`, or more checks than a review carries leaves the checks
 * unread: a part shown as the whole pipeline could hide a failing job.
 */
async function readPipelineJobs(
  request: ForgeObserveRequest,
  pipelineId: number,
  webUrl: string,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<Read<ReadonlyArray<ForgeCheck>>> {
  const pipeline = `${projectPath(request)}/pipelines/${pipelineId}`;
  const malformed = { status: "unavailable", reason: "malformed" } as const;
  let pagesLeft = MAX_JOB_PAGES;
  const listing = async (
    kind: "jobs" | "trigger_jobs",
  ): Promise<Read<ReadonlyArray<Readonly<Record<string, unknown>>>>> => {
    const listed: Array<Readonly<Record<string, unknown>>> = [];
    for (let page = 1; pagesLeft > 0; page += 1) {
      pagesLeft -= 1;
      const answer = await read(
        port,
        `${pipeline}/${kind}?per_page=${MAX_PAGE}&page=${page}`,
        signal,
      );
      if (answer.status !== "ok") return answer;
      if (!Array.isArray(answer.body)) return malformed;
      const items = records(answer.body);
      if (items.length !== answer.body.length || (answer.nextPage && items.length === 0))
        return malformed;
      if (kind === "trigger_jobs" && items.some((job) => !Number.isSafeInteger(job.id))) {
        return malformed;
      }
      listed.push(...items);
      if (!answer.nextPage) return { status: "read", value: listed };
    }
    return { status: "unavailable", reason: "failed" };
  };
  const jobs = await listing("jobs");
  if (jobs.status !== "read") return jobs;
  const triggerJobs = await listing("trigger_jobs");
  if (triggerJobs.status !== "read") return triggerJobs;
  const checks = [...jobs.value, ...latestAttempts(triggerJobs.value)].map((job) => {
    const check = restJobCheck(job, webUrl);
    if ((!request.activity && !request.checksOnly) || check === undefined) return check;
    if (!positiveId(job.id) || (isRecord(job.pipeline) && job.pipeline.id !== pipelineId))
      return undefined;
    return { ...check, jobId: String(job.id), runId: String(pipelineId) };
  });
  return checks.length <= MAX_CODE_PULL_REQUEST_REVIEW_ITEMS &&
    checks.every((check) => check !== undefined)
    ? { status: "read", value: checks }
    : malformed;
}

/**
 * The merge request's `head_pipeline` when it ran on the merge request's
 * current head, `older` when it ran on another commit, and `none` when GitLab
 * names none. GitLab itself trusts the head pipeline only when its sha matches
 * (`diff_head_pipeline`), but the REST answer names it either way. REST does
 * not expose a merged-results pipeline's source sha, so such a pipeline reads
 * as `older`: its checks are not known to belong to the head.
 */
function headPipelineOf(
  mergeRequest: Readonly<Record<string, unknown>>,
):
  | { readonly status: "head"; readonly pipeline: Readonly<Record<string, unknown>> }
  | { readonly status: "older" | "none" | "unknown" } {
  const pipeline = mergeRequest.head_pipeline;
  // GitLab omits the field when the viewer cannot see pipelines.
  if (pipeline === null) return { status: "none" };
  if (!isRecord(pipeline)) return { status: "unknown" };
  return typeof pipeline.sha === "string" && pipeline.sha === mergeRequest.sha
    ? { status: "head", pipeline }
    : { status: "older" };
}

/**
 * Stands for a pipeline that has not run on the merge request's current head,
 * so a required-checks read waits rather than passing on an earlier commit's
 * jobs.
 */
const CURRENT_HEAD_PENDING: ForgeCheck = {
  name: "Pipeline for the current head",
  kind: "run",
  state: "pending",
  required: true,
};

/**
 * The checks and review decision. Checks come only from a pipeline that ran
 * on the merge request's current head: an earlier commit's pipeline reads as
 * one pending check, so its green jobs never stand for the head. With no
 * pipeline, there are no checks only where the project merges without one
 * (`only_allow_merge_if_pipeline_succeeds` false); otherwise, or when the
 * project was not read, they are unknown. A pipeline that ran in the fork a
 * merge request comes from is reported as one "Pipeline" check from the merge
 * request's own `head_pipeline`, so no call names the fork; its jobs are not
 * read. A GraphQL answer GitLab rejects leaves both unread. A push between
 * reads can change the pipeline, so even a single page of jobs must match
 * the pipeline whose SHA was checked in REST.
 */
async function checksAndReview(
  request: ForgeReadRequest,
  mergeRequest: Readonly<Record<string, unknown>>,
  gitlabProject: Readonly<Record<string, unknown>> | undefined,
  webUrl: string,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<{
  readonly checks?: ReadonlyArray<ForgeCheck>;
  readonly reviewDecision?: ForgeReviewDecision;
}> {
  const head = headPipelineOf(mergeRequest);
  const pipeline = head.status === "head" ? head.pipeline : undefined;
  const forkPipeline =
    pipeline !== undefined &&
    typeof pipeline.project_id === "number" &&
    typeof mergeRequest.target_project_id === "number" &&
    pipeline.project_id !== mergeRequest.target_project_id
      ? pipeline
      : undefined;
  const project = await graphql(
    port,
    detailQuery(pipeline !== undefined && forkPipeline === undefined),
    { fullPath: String(request.repository.path), iid: String(request.changeRequest.number) },
    signal,
  );
  const node =
    project.status === "read" && isRecord(project.value.mergeRequest)
      ? project.value.mergeRequest
      : undefined;
  const reviewDecision = node === undefined ? undefined : reviewDecisionOf(node);
  let checks: ReadonlyArray<ForgeCheck> | undefined;
  if (head.status === "older") {
    checks = [CURRENT_HEAD_PENDING];
  } else if (head.status === "none") {
    checks = gitlabProject?.only_allow_merge_if_pipeline_succeeds === false ? [] : undefined;
  } else if (forkPipeline !== undefined) {
    checks = [
      { name: "Pipeline", kind: "run", state: checkState(forkPipeline.status), required: true },
    ];
  } else if (
    pipeline !== undefined &&
    typeof pipeline.id === "number" &&
    Number.isSafeInteger(pipeline.id) &&
    pipeline.id > 0 &&
    isRecord(node?.headPipeline) &&
    node.headPipeline.id === `gid://gitlab/Ci::Pipeline/${pipeline.id}`
  ) {
    const jobs = node.headPipeline.jobs;
    if (isRecord(jobs) && isRecord(jobs.pageInfo) && Array.isArray(jobs.nodes)) {
      if (jobs.pageInfo.hasNextPage === true) {
        const jobsRead = await readPipelineJobs(request, pipeline.id, webUrl, port, signal);
        if (jobsRead.status === "read") checks = jobsRead.value;
      } else if (jobs.pageInfo.hasNextPage === false && jobs.nodes.length <= MAX_PAGE) {
        const page = records(jobs.nodes).map((job) => jobCheck(job, webUrl));
        if (page.length === jobs.nodes.length && page.every((check) => check !== undefined)) {
          checks = page;
        }
      }
    }
  }
  return {
    ...(checks === undefined ? {} : { checks }),
    ...(reviewDecision === undefined ? {} : { reviewDecision }),
  };
}

async function readDiscussions(
  base: string,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<{
  readonly items?: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly failure?: ForgeUnavailable;
}> {
  const discussions: Array<Readonly<Record<string, unknown>>> = [];
  for (let page = 1; page <= MAX_DISCUSSION_PAGES; page += 1) {
    const answer = await read(
      port,
      `${base}/discussions?per_page=${MAX_PAGE}&page=${page}`,
      signal,
    );
    if (
      answer.status !== "ok" ||
      !Array.isArray(answer.body) ||
      !answer.body.every(isRecord) ||
      (answer.nextPage && answer.body.length === 0)
    ) {
      return {
        ...(page === 1 ? {} : { items: discussions }),
        failure:
          answer.status === "unavailable" ? answer : { status: "unavailable", reason: "malformed" },
      };
    }
    discussions.push(...answer.body);
    if (!answer.nextPage) return { items: discussions };
  }
  return { items: discussions, failure: { status: "unavailable", reason: "failed" } };
}

// Writes. Every write goes through the call's host port, which admits only
// the one action the router fixed for the call; the checks below answer a
// request the port would refuse with a reason before anything is sent.

/** GitLab's longest merge request title, in characters. */
const MAX_TITLE_CHARACTERS = 255;
/**
 * How long a review may spend before it publishes. The router aborts a call
 * after 60 s; stopping drafting at 40 s leaves time to delete the drafts this
 * call made, which a call aborted mid-request cannot.
 */
const REVIEW_BUDGET_MS = 40_000;
/** Pages of file diffs read to place line comments, at 100 files a page. */
const MAX_DIFF_PAGES = 50;
/**
 * A discussion id that can only name a discussion, as the host's write rules
 * require: letters and digits, so no separator reaches another endpoint.
 */
const DISCUSSION_ID = /^[0-9A-Za-z]{1,64}$/;
/**
 * GitLab's draft title prefix at v19.4: `Gitlab::Regex.merge_request_draft`
 * (`[draft]`, `(draft)` or `draft:`, any case) one or more times, then
 * whitespace, as `MergeRequest::DRAFT_REGEX` matches it. Ruby's `\s` is ASCII
 * whitespace only, so it is spelled out.
 */
const DRAFT_PREFIX = /^(?:\[draft\]|\(draft\)|draft:)+[ \t\r\n\f\v]*/i;
/** GitLab stops stripping stacked prefixes after this many (`MAX_DRAFT_PREFIX_STRIPS`). */
const MAX_DRAFT_PREFIX_STRIPS = 20;

function isDraftTitle(title: string): boolean {
  return DRAFT_PREFIX.test(title);
}

/** The title without its draft prefixes, removed as GitLab's `draftless_title` removes them. */
function draftlessTitle(title: string): string {
  let current = title;
  for (let strip = 0; strip < MAX_DRAFT_PREFIX_STRIPS; strip += 1) {
    const next = current.replace(DRAFT_PREFIX, "");
    if (next === current) break;
    current = next;
  }
  return current;
}

/**
 * The title GitLab should hold for this draft state. GitLab reads a draft
 * from the title alone, so a prefix the text carries would otherwise make a
 * merge request a draft, or keep it one, against the request.
 */
function titleFor(title: string, draft: boolean): string | undefined {
  const plain = draftlessTitle(title);
  const result = draft ? `Draft: ${plain}` : plain;
  return plain.trim() === "" || [...result].length > MAX_TITLE_CHARACTERS ? undefined : result;
}

type WriteFailure = Exclude<ForgeWriteResult, { readonly status: "done" | "stale" }>;

type Written =
  | { readonly status: "written"; readonly body: unknown }
  /** GitLab's 409: a head that moved, or a merge request that already exists. */
  | { readonly status: "conflict" }
  | WriteFailure;

function refusedWith(reason: ForgeWriteRefusal): WriteFailure {
  return { status: "refused", reason };
}

/** A written answer as a result, where a 409 means the request no longer fits. */
function settled(answer: Written): ForgeWriteResult {
  if (answer.status === "written") return { status: "done" };
  return answer.status === "conflict" ? refusedWith("invalid") : answer;
}

/** How one write reads GitLab's answers that mean different things per endpoint. */
interface WriteAnswers {
  /**
   * GitLab answers 401 to a person it will not let approve, unapprove, merge,
   * rebase or cancel auto-merge, so for those a 401 is not allowed rather
   * than a signed-out login.
   */
  readonly unauthorizedRefuses?: boolean;
  /**
   * A merge: GitLab answers 405 when the merge request cannot be merged now
   * (a draft, a conflict, unfinished checks) and 422 when the merge itself
   * failed.
   */
  readonly merge?: boolean;
}

/** One GitLab REST write through the call's host port. */
async function write(
  port: ForgeHostPort,
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body: Readonly<Record<string, unknown>> | undefined,
  signal: AbortSignal,
  answers: WriteAnswers = {},
): Promise<Written> {
  const requestHeaders = headers(port);
  if (body !== undefined) requestHeaders.set("content-type", "application/json");
  let response: Response;
  try {
    response = await port.fetch(
      new Request(`https://${String(port.host)}/api/v4/${path}`, {
        method,
        headers: requestHeaders,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal,
      }),
    );
  } catch (error) {
    if (error instanceof TypeError && error.message.includes("quick action")) {
      return refusedWith("invalid");
    }
    return { status: "unavailable", reason: signal.aborted ? "timeout" : "failed" };
  }
  switch (response.status) {
    case 200:
    case 201:
    // A rebase is queued, and answered 202.
    case 202:
    case 204: {
      const text = await response.text().catch(() => "");
      if (text === "") return { status: "written", body: undefined };
      try {
        return { status: "written", body: JSON.parse(text) };
      } catch {
        return { status: "written", body: undefined };
      }
    }
    case 400:
      return refusedWith("invalid");
    case 405:
      return answers.merge === true
        ? refusedWith("invalid")
        : { status: "unavailable", reason: "failed" };
    case 422:
      return refusedWith(answers.merge === true ? "failed" : "invalid");
    case 401:
      return answers.unauthorizedRefuses === true
        ? refusedWith("not-allowed")
        : { status: "unavailable", reason: "signed-out" };
    case 403:
      return refusedWith("not-allowed");
    case 404:
      return refusedWith("not-found");
    case 409:
      return { status: "conflict" };
    case 429: {
      const retry = Number(response.headers.get("retry-after"));
      return Number.isSafeInteger(retry) && retry > 0
        ? { status: "unavailable", reason: "rate-limited", retryAfterSeconds: retry }
        : { status: "unavailable", reason: "rate-limited" };
    }
    default:
      return { status: "unavailable", reason: "failed" };
  }
}

const mergeRequestBase = (request: ForgeChangeRequestRequest) =>
  `${projectPath(request)}/merge_requests/${request.changeRequest.number}`;

type Read<T> = { readonly status: "read"; readonly value: T } | ForgeUnavailable;

async function readMergeRequest(
  request: ForgeChangeRequestRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<Read<Readonly<Record<string, unknown>>>> {
  const answer = await read(port, mergeRequestBase(request), signal);
  if (answer.status !== "ok") return answer;
  return isRecord(answer.body) && typeof answer.body.title === "string"
    ? { status: "read", value: answer.body }
    : { status: "unavailable", reason: "malformed" };
}

async function readList(
  port: ForgeHostPort,
  path: string,
  signal: AbortSignal,
): Promise<Read<ReadonlyArray<Readonly<Record<string, unknown>>>>> {
  const answer = await read(port, path, signal);
  if (answer.status !== "ok") return answer;
  return Array.isArray(answer.body)
    ? { status: "read", value: records(answer.body) }
    : { status: "unavailable", reason: "malformed" };
}

/**
 * Every reviewer of a merge request. GitLab lists them 20 to a page unless
 * asked for more, so a set written back from the first page alone drops the
 * rest, and a request for changes read back from it can miss the person's row.
 */
async function readReviewers(
  base: string,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<Read<ReadonlyArray<Readonly<Record<string, unknown>>>>> {
  const reviewers: Array<Readonly<Record<string, unknown>>> = [];
  for (let page = 1; page <= MAX_REVIEWER_PAGES; page += 1) {
    const answer = await read(port, `${base}/reviewers?per_page=${MAX_PAGE}&page=${page}`, signal);
    if (answer.status !== "ok") return answer;
    if (!Array.isArray(answer.body)) return { status: "unavailable", reason: "malformed" };
    reviewers.push(...records(answer.body));
    if (!answer.nextPage) return { status: "read", value: reviewers };
  }
  return { status: "unavailable", reason: "failed" };
}

async function createMergeRequest(
  request: ForgeCreateRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeWriteResult> {
  const title = titleFor(request.title, request.draft);
  if (title === undefined || hasGitlabQuickActionLine(request.body)) return refusedWith("invalid");
  // A 409 names a merge request that already exists for the branch; the
  // router reads the list again to report it.
  return settled(
    await write(
      port,
      "POST",
      `${projectPath(request)}/merge_requests`,
      {
        source_branch: request.headBranch,
        target_branch: request.baseBranch,
        title,
        ...(request.body === "" ? {} : { description: request.body }),
      },
      signal,
    ),
  );
}

async function updateMergeRequest(
  request: ForgeUpdateRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeWriteResult> {
  const change = request.change;
  if (change.kind === "edit") {
    if (change.title === undefined && change.body === undefined) return refusedWith("invalid");
    if (change.body !== undefined && hasGitlabQuickActionLine(change.body)) {
      return refusedWith("invalid");
    }
  }
  const current = await readMergeRequest(request, port, signal);
  if (current.status !== "read") return current;
  const { title, state } = current.value;
  if (typeof title !== "string") return { status: "unavailable", reason: "malformed" };
  const base = mergeRequestBase(request);
  switch (change.kind) {
    case "retarget": {
      // Only a stack merge retargets: the layer above the one that merged
      // moves to the branch that layer merged into.
      if (state === "merged") return refusedWith("merged");
      if (state !== "opened") return refusedWith("not-open");
      if (current.value.target_branch === change.baseBranch) return { status: "done" };
      return settled(await write(port, "PUT", base, { target_branch: change.baseBranch }, signal));
    }
    case "edit": {
      // An edit keeps the merge request's draft state: GitLab reads it from
      // the title.
      const edited =
        change.title === undefined ? undefined : titleFor(change.title, isDraftTitle(title));
      if (change.title !== undefined && edited === undefined) return refusedWith("invalid");
      return settled(
        await write(
          port,
          "PUT",
          base,
          {
            ...(edited === undefined ? {} : { title: edited }),
            ...(change.body === undefined ? {} : { description: change.body }),
          },
          signal,
        ),
      );
    }
    case "draft": {
      if (isDraftTitle(title) === change.draft) return { status: "done" };
      const next = titleFor(title, change.draft);
      if (next === undefined) return refusedWith("invalid");
      return settled(await write(port, "PUT", base, { title: next }, signal));
    }
    case "state": {
      if (state === "merged") return refusedWith("merged");
      if (change.state === "closed" && state !== "opened") return refusedWith("not-open");
      if (change.state === "open" && state !== "closed") return refusedWith("not-closed");
      return settled(
        await write(
          port,
          "PUT",
          base,
          { state_event: change.state === "closed" ? "close" : "reopen" },
          signal,
        ),
      );
    }
  }
}

async function commentOnMergeRequest(
  request: ForgeCommentRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeWriteResult> {
  if (request.threadId !== undefined && !DISCUSSION_ID.test(request.threadId)) {
    return refusedWith("invalid");
  }
  if (request.body.trim() === "" || hasGitlabQuickActionLine(request.body)) {
    return refusedWith("invalid");
  }
  const base = mergeRequestBase(request);
  const path =
    request.threadId === undefined
      ? `${base}/notes`
      : `${base}/discussions/${request.threadId}/notes`;
  return settled(await write(port, "POST", path, { body: request.body }, signal));
}

async function resolveDiscussion(
  request: ForgeResolveThreadRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeWriteResult> {
  if (!DISCUSSION_ID.test(request.threadId)) return refusedWith("invalid");
  return settled(
    await write(
      port,
      "PUT",
      `${mergeRequestBase(request)}/discussions/${request.threadId}`,
      { resolved: request.resolved },
      signal,
    ),
  );
}

async function unapproveMergeRequest(
  request: ForgeChangeRequestRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeWriteResult> {
  const answer = await write(
    port,
    "POST",
    `${mergeRequestBase(request)}/unapprove`,
    undefined,
    signal,
    { unauthorizedRefuses: true },
  );
  // GitLab answers 404 when the person has no approval to withdraw.
  return answer.status === "refused" && answer.reason === "not-found"
    ? refusedWith("invalid")
    : settled(answer);
}

/**
 * Sets the requested reviewers to the current ones with `add` and without
 * `remove`. GitLab replaces the whole set on one PUT and takes user ids, so
 * each new login is looked up among the project's users, matched exactly
 * apart from ASCII case: GitLab's search also matches names and parts. One
 * page of that search is enough, because GitLab sorts an exact username match
 * ahead of every partial one.
 */
async function setReviewers(
  request: ForgeReviewersRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeWriteResult> {
  const base = mergeRequestBase(request);
  const current = await readReviewers(base, port, signal);
  if (current.status !== "read") return current;
  const reviewers = current.value.flatMap((entry) =>
    isRecord(entry.user) &&
    typeof entry.user.id === "number" &&
    typeof entry.user.username === "string"
      ? [{ id: entry.user.id, login: asciiLowerCase(entry.user.username) }]
      : [],
  );
  const removed = new Set(request.remove.map(asciiLowerCase));
  const ids = reviewers.filter((reviewer) => !removed.has(reviewer.login)).map(({ id }) => id);
  for (const login of request.add) {
    const wanted = asciiLowerCase(login);
    if (removed.has(wanted) || reviewers.some((reviewer) => reviewer.login === wanted)) continue;
    const query = new URLSearchParams({ search: login, per_page: String(MAX_PAGE) });
    const users = await readList(port, `${projectPath(request)}/users?${query}`, signal);
    if (users.status !== "read") return users;
    const user = users.value.find(
      (candidate) =>
        typeof candidate.username === "string" &&
        asciiLowerCase(candidate.username) === wanted &&
        typeof candidate.id === "number",
    );
    if (user === undefined || typeof user.id !== "number") return refusedWith("not-found");
    if (!ids.includes(user.id)) ids.push(user.id);
  }
  const unchanged =
    ids.length === reviewers.length && reviewers.every((reviewer) => ids.includes(reviewer.id));
  if (unchanged) return { status: "done" };
  return settled(await write(port, "PUT", base, { reviewer_ids: ids }, signal));
}

interface DiffLine {
  readonly kind: "context" | "added" | "removed";
  /** GitLab's running line counters, which its line codes are made of. */
  readonly oldPosition: number;
  readonly newPosition: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** A file's diff lines with GitLab's positions, counted as its diff parser counts them. */
function diffLines(diff: string): ReadonlyArray<DiffLine> {
  const lines: DiffLine[] = [];
  let oldPosition = 1;
  let newPosition = 1;
  let inHunk = false;
  const text = diff.endsWith("\n") ? diff.slice(0, -1) : diff;
  for (const line of text.split("\n")) {
    const hunk = HUNK_HEADER.exec(line);
    if (hunk !== null) {
      inHunk = true;
      oldPosition = Number(hunk[1]);
      newPosition = Number(hunk[2]);
      continue;
    }
    if (!inHunk || line.startsWith("\\")) continue;
    if (line.startsWith("+")) {
      lines.push({ kind: "added", oldPosition, newPosition });
      newPosition += 1;
    } else if (line.startsWith("-")) {
      lines.push({ kind: "removed", oldPosition, newPosition });
      oldPosition += 1;
    } else {
      lines.push({ kind: "context", oldPosition, newPosition });
      oldPosition += 1;
      newPosition += 1;
    }
  }
  return lines;
}

function lineOn(
  lines: ReadonlyArray<DiffLine>,
  side: ForgeLineComment["side"],
  line: number,
): number {
  return lines.findIndex((candidate) =>
    side === "right"
      ? candidate.kind !== "removed" && candidate.newPosition === line
      : candidate.kind !== "added" && candidate.oldPosition === line,
  );
}

async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** One end of a line range, as GitLab's own diff view sends it. */
function rangeEnd(fileHash: string, line: DiffLine): Readonly<Record<string, unknown>> {
  return {
    line_code: `${fileHash}_${line.oldPosition}_${line.newPosition}`,
    ...(line.kind === "added" ? { type: "new" } : line.kind === "removed" ? { type: "old" } : {}),
    ...(line.kind === "added" ? {} : { old_line: line.oldPosition }),
    ...(line.kind === "removed" ? {} : { new_line: line.newPosition }),
  };
}

interface DiffRefs {
  readonly base_sha: string;
  readonly start_sha: string;
  readonly head_sha: string;
}

/**
 * A line comment's draft-note position on the diff the person read, or
 * undefined when the diff does not show that line or range. GitLab accepts
 * any position as a draft and drops a note it cannot place only when it
 * publishes, so every line is checked against the diff here.
 */
async function positionFor(
  comment: ForgeLineComment,
  file: Readonly<Record<string, unknown>>,
  refs: DiffRefs,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  const { old_path: oldPath, new_path: newPath, diff } = file;
  if (typeof oldPath !== "string" || typeof newPath !== "string" || typeof diff !== "string") {
    return undefined;
  }
  const lines = diffLines(diff);
  const endIndex = lineOn(lines, comment.side, comment.line);
  const startIndex =
    comment.startLine === undefined || comment.startLine === comment.line
      ? endIndex
      : comment.startLine < comment.line
        ? lineOn(lines, comment.side, comment.startLine)
        : -1;
  const end = lines[endIndex];
  const start = lines[startIndex];
  if (end === undefined || start === undefined) return undefined;
  const fileHash = await sha1Hex(newPath === "" ? oldPath : newPath);
  return {
    position_type: "text",
    base_sha: refs.base_sha,
    start_sha: refs.start_sha,
    head_sha: refs.head_sha,
    old_path: oldPath,
    new_path: newPath,
    ...(end.kind === "added" ? {} : { old_line: end.oldPosition }),
    ...(end.kind === "removed" ? {} : { new_line: end.newPosition }),
    line_range: { start: rangeEnd(fileHash, start), end: rangeEnd(fileHash, end) },
  };
}

/**
 * The diffs of the files `paths` name, paged until each is found or GitLab
 * has no more pages. A file GitLab collapsed or found too large has no lines
 * to place a comment on, so it answers as missing.
 */
async function filesNamed(
  base: string,
  paths: ReadonlySet<string>,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<Read<ReadonlyMap<string, Readonly<Record<string, unknown>>>>> {
  const found = new Map<string, Readonly<Record<string, unknown>>>();
  for (let page = 1; page <= MAX_DIFF_PAGES && found.size < paths.size; page += 1) {
    const answer = await read(port, `${base}/diffs?per_page=${MAX_PAGE}&page=${page}`, signal);
    if (answer.status !== "ok") return answer;
    if (!Array.isArray(answer.body)) return { status: "unavailable", reason: "malformed" };
    for (const file of records(answer.body)) {
      if (file.collapsed === true || file.too_large === true) continue;
      for (const name of [file.new_path, file.old_path]) {
        if (typeof name === "string" && paths.has(name) && !found.has(name)) found.set(name, file);
      }
    }
    if (!answer.nextPage || answer.body.length === 0) break;
  }
  return { status: "read", value: found };
}

function diffRefsOf(mergeRequest: Readonly<Record<string, unknown>>): DiffRefs | undefined {
  const refs = mergeRequest.diff_refs;
  return isRecord(refs) &&
    typeof refs.base_sha === "string" &&
    typeof refs.start_sha === "string" &&
    typeof refs.head_sha === "string"
    ? { base_sha: refs.base_sha, start_sha: refs.start_sha, head_sha: refs.head_sha }
    : undefined;
}

/** Each reviewer's state by user id, as GitLab lists the merge request's reviewers. */
function reviewerStates(
  entries: ReadonlyArray<Readonly<Record<string, unknown>>>,
): ReadonlyMap<number, unknown> {
  return new Map(
    entries.flatMap((entry) =>
      isRecord(entry.user) && typeof entry.user.id === "number"
        ? [[entry.user.id, entry.state] as const]
        : [],
    ),
  );
}

/**
 * Whether a request for changes took: some reviewer moved into
 * `requested_changes` across the publish. A read call reaches only the
 * project, not the person's own user, so the reviewer whose state moved is
 * taken as the person. The review's drafts move the person's row to
 * `review_started` before the first read, so a person who had already
 * requested changes is seen too. GitLab answers success even when it records only
 * `reviewed` (a role or plan that may not request changes, from 19.6) or
 * nothing (a person who may not update the merge request, before 19.6).
 */
function recordedChangeRequest(
  before: ReadonlyMap<number, unknown>,
  after: ReadonlyMap<number, unknown>,
): boolean {
  return [...after].some(
    ([id, state]) => state === "requested_changes" && before.get(id) !== "requested_changes",
  );
}

/**
 * A review as one GitLab review anchored to the head the person read. Line
 * comments become draft notes placed on the diff read at that head, and one
 * call publishes them: `bulk_publish`, or for an approval `approve` with the
 * head, which GitLab checks before it publishes anything. GitLab before 19.7
 * publishes every draft the person has, so a review refuses while the person
 * has drafts of their own, and reads the drafts and the head again just
 * before publishing. Any failure before publishing deletes the drafts this
 * call made.
 */
async function reviewMergeRequest(
  request: ForgeReviewRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeWriteResult> {
  const deadline = Date.now() + REVIEW_BUDGET_MS;
  const comments = request.comments ?? [];
  const body = request.body ?? "";
  const hasBody = body.trim() !== "";
  if (hasGitlabQuickActionLine(body) || comments.some((c) => hasGitlabQuickActionLine(c.body))) {
    return refusedWith("invalid");
  }
  if (request.event === "comment" && !hasBody && comments.length === 0) {
    return refusedWith("invalid");
  }
  const base = mergeRequestBase(request);

  const first = await readMergeRequest(request, port, signal);
  if (first.status !== "read") return first;
  const { state, sha } = first.value;
  if (state === "merged") return refusedWith("merged");
  if (state !== "opened") return refusedWith("not-open");
  if (typeof sha !== "string") return { status: "unavailable", reason: "malformed" };
  if (sha !== request.headSha) return { status: "stale", currentHeadSha: sha };

  const pending = await readList(port, `${base}/draft_notes`, signal);
  if (pending.status !== "read") return pending;
  if (pending.value.length > 0) return refusedWith("invalid");

  if (request.event === "approve") {
    const approvals = await read(port, `${base}/approvals`, signal);
    if (approvals.status !== "ok") return approvals;
    if (!isRecord(approvals.body)) return { status: "unavailable", reason: "malformed" };
    if (approvals.body.user_has_approved === true) return refusedWith("invalid");
    if (approvals.body.user_can_approve !== true) return refusedWith("not-allowed");
  }

  const drafts: Array<Readonly<Record<string, unknown>>> = [];
  if (comments.length > 0) {
    // Right after a push GitLab may not have computed the new diff yet.
    const refs = diffRefsOf(first.value);
    if (refs === undefined || refs.head_sha !== request.headSha) {
      return { status: "unavailable", reason: "failed" };
    }
    const files = await filesNamed(base, new Set(comments.map((c) => c.path)), port, signal);
    if (files.status !== "read") return files;
    for (const comment of comments) {
      const file = files.value.get(comment.path);
      const position = file === undefined ? undefined : await positionFor(comment, file, refs);
      if (position === undefined) return refusedWith("invalid");
      drafts.push({ note: comment.body, position });
    }
  }
  // An approval carries its body as one more draft, which the approval
  // publishes with the line comments. A request for changes does too: adding
  // a draft moves the person's own reviewer row to `review_started`, so the
  // read-back below sees it move to `requested_changes` even when the person
  // had already requested changes, which a summary note on the publish
  // leaves unchanged.
  const bodyAsDraft =
    hasBody && (request.event === "approve" || request.event === "request-changes");
  if (bodyAsDraft) drafts.push({ note: body });

  const created: number[] = [];
  const discard = async (): Promise<void> => {
    for (const id of created) {
      await write(port, "DELETE", `${base}/draft_notes/${id}`, undefined, signal);
    }
  };
  const failed = async (result: ForgeWriteResult): Promise<ForgeWriteResult> => {
    await discard();
    return result;
  };
  const outOfTime = () => Date.now() > deadline || signal.aborted;

  for (const draft of drafts) {
    if (outOfTime()) return failed({ status: "unavailable", reason: "timeout" });
    const answer = await write(port, "POST", `${base}/draft_notes`, draft, signal);
    if (answer.status !== "written") return failed(settled(answer));
    const id = isRecord(answer.body) ? answer.body.id : undefined;
    if (typeof id !== "number" || !Number.isSafeInteger(id)) {
      return failed({ status: "unavailable", reason: "malformed" });
    }
    created.push(id);
  }

  if (outOfTime()) return failed({ status: "unavailable", reason: "timeout" });
  const again = await readMergeRequest(request, port, signal);
  if (again.status !== "read") return failed(again);
  if (again.value.sha !== request.headSha) {
    return typeof again.value.sha === "string"
      ? failed({ status: "stale", currentHeadSha: again.value.sha })
      : failed({ status: "unavailable", reason: "malformed" });
  }
  const listed = await readList(port, `${base}/draft_notes`, signal);
  if (listed.status !== "read") return failed(listed);
  if (listed.value.some((draft) => typeof draft.id !== "number" || !created.includes(draft.id))) {
    return failed(refusedWith("invalid"));
  }

  if (request.event === "approve") {
    const answer = await write(
      port,
      "POST",
      `${base}/approve`,
      { sha: request.headSha, ...(created.length > 0 ? { publish_review: true } : {}) },
      signal,
      { unauthorizedRefuses: true },
    );
    if (answer.status === "written") return { status: "done" };
    if (answer.status !== "conflict") return failed(answer);
    // GitLab checks the head before it publishes, so the drafts are still
    // there to delete.
    await discard();
    const moved = await readMergeRequest(request, port, signal);
    if (moved.status !== "read") return moved;
    return typeof moved.value.sha === "string"
      ? { status: "stale", currentHeadSha: moved.value.sha }
      : { status: "unavailable", reason: "malformed" };
  }

  let before: ReadonlyMap<number, unknown> = new Map();
  if (request.event === "request-changes") {
    const reviewers = await readReviewers(base, port, signal);
    if (reviewers.status !== "read") return failed(reviewers);
    before = reviewerStates(reviewers.value);
  }
  // A comment never sends `reviewer_state`: GitLab's `reviewed` would lift
  // the person's own earlier request for changes.
  const published = await write(
    port,
    "POST",
    `${base}/draft_notes/bulk_publish`,
    {
      ...(hasBody && !bodyAsDraft ? { note: body } : {}),
      ...(request.event === "request-changes" ? { reviewer_state: "requested_changes" } : {}),
    },
    signal,
  );
  if (published.status !== "written") return failed(settled(published));
  if (request.event === "comment") return { status: "done" };
  const after = await readReviewers(base, port, signal);
  if (after.status !== "read") return refusedWith("failed");
  return recordedChangeRequest(before, reviewerStates(after.value))
    ? { status: "done" }
    : refusedWith("not-allowed");
}

// Merges. GitLab's merge endpoint takes the head the caller saw (`sha`) and
// answers 409 when it moved; its rebase endpoint takes no head at all, so a
// rebase is sent only after this call read the expected head, and the call
// then stops: the rebased head is one nobody has reviewed, so it is answered
// as stale and the next merge pins it.

/** How long a merge call waits for GitLab's rebase, inside the router's 60 s call. */
const REBASE_BUDGET_MS = 40_000;
/** How often a merge call reads the merge request while GitLab rebases it. */
const REBASE_POLL_MS = 1_000;

/** The project's settings, which decide the merge methods, the rebase and the train. */
async function readProject(
  request: ForgeRepositoryRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<Read<Readonly<Record<string, unknown>>>> {
  const answer = await read(port, projectPath(request), signal);
  if (answer.status !== "ok") return answer;
  return isRecord(answer.body)
    ? { status: "read", value: answer.body }
    : { status: "unavailable", reason: "malformed" };
}

/**
 * The method that merges without squashing. GitLab's `rebase_merge` rebases
 * and then makes a merge commit, so it is Octant's `merge`; only `ff` makes
 * no merge commit, as a rebase merge does. A method GitLab adds later is
 * unknown.
 */
function plainMethodOf(
  project: Readonly<Record<string, unknown>>,
): Exclude<ForgeMergeMethod, "squash"> | undefined {
  switch (project.merge_method) {
    case "merge":
    case "rebase_merge":
      return "merge";
    case "ff":
      return "rebase";
    default:
      return undefined;
  }
}

/**
 * The methods this merge request may be merged with. A merge request whose
 * own `squash` is set squashes whatever the merge sends, because `squash:
 * false` does not clear it, so it offers squash alone.
 */
function mergeMethodsOf(
  project: Readonly<Record<string, unknown>>,
  mergeRequest: Readonly<Record<string, unknown>>,
): ReadonlyArray<ForgeMergeMethod> | undefined {
  const plain = plainMethodOf(project);
  if (plain === undefined) return undefined;
  switch (project.squash_option) {
    case "always":
      return ["squash"];
    case "never":
      return [plain];
    case "default_on":
    case "default_off":
      return mergeRequest.squash === true ? ["squash"] : [plain, "squash"];
    default:
      return undefined;
  }
}

const trainsOn = (project: Readonly<Record<string, unknown>>) =>
  project.merge_trains_enabled === true;

/**
 * Whether GitLab will merge only after the branch is rebased: a project that
 * fast-forwards (`ff` or `rebase_merge`), does not rebase on its own, and has
 * no merge train (a train rebases internally), on a merge request GitLab says
 * is behind. Squashing does not change it.
 */
function rebaseNeededOf(
  project: Readonly<Record<string, unknown>>,
  mergeRequest: Readonly<Record<string, unknown>>,
): boolean {
  return (
    (project.merge_method === "ff" || project.merge_method === "rebase_merge") &&
    project.automatic_rebase_enabled !== true &&
    !trainsOn(project) &&
    mergeRequest.detailed_merge_status === "need_rebase"
  );
}

/** A merge train holds a merge request whose auto-merge is on in a project with trains. */
function queueOf(
  project: Readonly<Record<string, unknown>> | undefined,
  mergeRequest: Readonly<Record<string, unknown>>,
): ForgeMergeQueueState | undefined {
  return project !== undefined &&
    trainsOn(project) &&
    mergeRequest.merge_when_pipeline_succeeds === true
    ? { kind: "merge-train" }
    : undefined;
}

/** The merge request with whether GitLab is rebasing it, which GitLab names only when asked. */
async function readRebaseState(
  request: ForgeChangeRequestRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<Read<Readonly<Record<string, unknown>>>> {
  const answer = await read(
    port,
    `${mergeRequestBase(request)}?include_rebase_in_progress=true`,
    signal,
  );
  if (answer.status !== "ok") return answer;
  return isRecord(answer.body) && typeof answer.body.sha === "string"
    ? { status: "read", value: answer.body }
    : { status: "unavailable", reason: "malformed" };
}

type MergeReady =
  | {
      readonly status: "ready";
      readonly mergeRequest: Readonly<Record<string, unknown>>;
      readonly project: Readonly<Record<string, unknown>>;
      readonly headSha: string;
    }
  | WriteFailure
  | { readonly status: "stale"; readonly currentHeadSha: string };

/**
 * Reads the merge request and its project, and answers what GitLab would
 * refuse before anything is sent: a merge request that is not open, a moved
 * head, or a method the project does not allow. Refusing a disallowed
 * squash here matters: GitLab stores `squash` on the merge request before it
 * checks anything else, so a merge it then refuses would still leave the
 * merge request set to squash.
 */
async function readyToMerge(
  request: ForgeMergeRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<MergeReady> {
  const mergeRequest = await readRebaseState(request, port, signal);
  if (mergeRequest.status !== "read") return mergeRequest;
  const project = await readProject(request, port, signal);
  if (project.status !== "read") return project;
  const { state, sha } = mergeRequest.value;
  if (state === "merged") return refusedWith("merged");
  if (state !== "opened") return refusedWith("not-open");
  if (typeof sha !== "string") return { status: "unavailable", reason: "malformed" };
  if (sha !== request.expectedHeadSha) return { status: "stale", currentHeadSha: sha };
  const methods = mergeMethodsOf(project.value, mergeRequest.value);
  if (methods === undefined) return { status: "unavailable", reason: "malformed" };
  if (!methods.includes(request.method)) return refusedWith("invalid");
  return {
    status: "ready",
    mergeRequest: mergeRequest.value,
    project: project.value,
    headSha: sha,
  };
}

/** Waits `ms`, or less once the call is aborted. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * Rebases the branch and waits until GitLab shows the rebased head, which is
 * answered as stale: this call never merges it. GitLab can read the rebase as
 * finished before its job starts, and the merge request's `sha` can still be
 * the old head after the job ends, so only a new `sha` ends the wait. A
 * `merge_error` is this rebase's failure only once the rebase was seen
 * running or the error differs from the one read before: GitLab keeps an
 * earlier error until a new one replaces it.
 */
async function rebaseThenStop(
  request: ForgeMergeRequest,
  before: Readonly<Record<string, unknown>>,
  headSha: string,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeMergeResult> {
  const started = await write(
    port,
    "PUT",
    `${mergeRequestBase(request)}/rebase`,
    undefined,
    signal,
    { unauthorizedRefuses: true },
  );
  // GitLab answers 409 when a rebase of this merge request is already running.
  if (started.status === "conflict") return refusedWith("failed");
  if (started.status !== "written") return started;
  const deadline = Date.now() + REBASE_BUDGET_MS;
  let seenRunning = false;
  while (Date.now() < deadline) {
    await pause(REBASE_POLL_MS, signal);
    if (signal.aborted) return { status: "unavailable", reason: "timeout" };
    const now = await readRebaseState(request, port, signal);
    if (now.status !== "read") return now;
    const { sha, rebase_in_progress: running, merge_error: error } = now.value;
    if (running === true) {
      seenRunning = true;
      continue;
    }
    if (typeof sha === "string" && sha !== headSha) {
      return { status: "stale", currentHeadSha: sha };
    }
    if (
      typeof error === "string" &&
      error !== "" &&
      (seenRunning || error !== before.merge_error)
    ) {
      return refusedWith("failed");
    }
  }
  return refusedWith("failed");
}

/** A 409 from the merge endpoint: the head moved after this call read it. */
async function movedHead(
  request: ForgeChangeRequestRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeWriteResult> {
  const moved = await readMergeRequest(request, port, signal);
  if (moved.status !== "read") return moved;
  return typeof moved.value.sha === "string"
    ? { status: "stale", currentHeadSha: moved.value.sha }
    : { status: "unavailable", reason: "malformed" };
}

/** GitLab's merge commit, or its squash commit when it squashed without one. */
function mergeCommitOf(mergeRequest: Readonly<Record<string, unknown>>): string | undefined {
  if (typeof mergeRequest.merge_commit_sha === "string") return mergeRequest.merge_commit_sha;
  return typeof mergeRequest.squash_commit_sha === "string"
    ? mergeRequest.squash_commit_sha
    : undefined;
}

/**
 * Sends one merge at the head the caller saw. `auto_merge` is sent only on a
 * project with merge trains, so a merge joins the train there and is never
 * turned into a wait on a pipeline elsewhere.
 */
async function sendMerge(
  request: ForgeMergeRequest,
  headSha: string,
  autoMerge: boolean,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<
  | { readonly status: "answered"; readonly mergeRequest: Readonly<Record<string, unknown>> }
  | ForgeWriteResult
> {
  const answer = await write(
    port,
    "PUT",
    `${mergeRequestBase(request)}/merge`,
    {
      sha: headSha,
      ...(request.method === "squash" ? { squash: true } : {}),
      ...(autoMerge ? { auto_merge: true } : {}),
    },
    signal,
    { unauthorizedRefuses: true, merge: true },
  );
  if (answer.status === "conflict") return movedHead(request, port, signal);
  if (answer.status !== "written") return answer;
  // A 200 is ambiguous: GitLab answers it too when it set nothing up.
  return isRecord(answer.body)
    ? { status: "answered", mergeRequest: answer.body }
    : { status: "unavailable", reason: "malformed" };
}

async function mergeMergeRequest(
  request: ForgeMergeRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeMergeResult> {
  const ready = await readyToMerge(request, port, signal);
  if (ready.status !== "ready") return ready;
  const { mergeRequest, project, headSha } = ready;
  if (mergeRequest.draft === true || mergeRequest.work_in_progress === true) {
    return refusedWith("invalid");
  }
  if (rebaseNeededOf(project, mergeRequest)) {
    // A fork's branch lives in another project, which the rebase would
    // rewrite; the person rebases it on GitLab.
    if (mergeRequest.source_project_id !== mergeRequest.target_project_id) {
      return refusedWith("not-allowed");
    }
    if (mergeRequest.rebase_in_progress === true) return refusedWith("failed");
    return rebaseThenStop(request, mergeRequest, headSha, port, signal);
  }
  const trains = trainsOn(project);
  const sent = await sendMerge(request, headSha, trains, port, signal);
  if (sent.status !== "answered") return sent;
  const after = sent.mergeRequest;
  if (after.state === "merged") {
    const mergeCommit = mergeCommitOf(after);
    return mergeCommit === undefined ? { status: "merged" } : { status: "merged", mergeCommit };
  }
  const queue = queueOf(project, after);
  return queue === undefined ? refusedWith("failed") : { status: "queued", queue };
}

/**
 * Turns GitLab's auto-merge on or off. On, it is one merge with `auto_merge`
 * at the head the caller saw; GitLab joins the train on a project with one.
 * Auto-merge does not wait for a rebase, so it is refused while GitLab needs
 * one. Off, GitLab 19.4 answers the cancel with a status hash rather than
 * the merge request, even when it kept auto-merge on, so the merge request is
 * read again and only that read counts.
 */
async function setMergeRequestAutoMerge(
  request: ForgeAutoMergeRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeAutoMergeResult> {
  if (!request.enabled) return cancelAutoMerge(request, port, signal);
  const ready = await readyToMerge(request, port, signal);
  if (ready.status !== "ready") return ready;
  const { mergeRequest, project, headSha } = ready;
  if (rebaseNeededOf(project, mergeRequest)) return refusedWith("invalid");
  const sent = await sendMerge(request, headSha, true, port, signal);
  if (sent.status !== "answered") return sent;
  const after = sent.mergeRequest;
  // GitLab merged at once: the pipeline already allowed it.
  if (after.state === "merged") return { status: "done" };
  if (after.merge_when_pipeline_succeeds !== true) return refusedWith("failed");
  const queue = queueOf(project, after);
  return queue === undefined ? { status: "enabled" } : { status: "queued", queue };
}

async function cancelAutoMerge(
  request: ForgeChangeRequestRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeAutoMergeResult> {
  const before = await readMergeRequest(request, port, signal);
  if (before.status !== "read") return before;
  if (before.value.state === "merged") return refusedWith("merged");
  if (before.value.state !== "opened") return refusedWith("not-open");
  if (before.value.merge_when_pipeline_succeeds !== true) return { status: "disabled" };
  const answer = await write(
    port,
    "POST",
    `${mergeRequestBase(request)}/cancel_merge_when_pipeline_succeeds`,
    undefined,
    signal,
    { unauthorizedRefuses: true },
  );
  if (answer.status !== "written")
    return answer.status === "conflict" ? refusedWith("failed") : answer;
  const after = await readMergeRequest(request, port, signal);
  if (after.status !== "read") return after;
  return after.value.merge_when_pipeline_succeeds === false
    ? { status: "disabled" }
    : refusedWith("failed");
}

/**
 * What this person may do on the merge request, as GitLab tells them:
 * `can_merge` is GitLab's own check on this merge request, and
 * `user_can_approve` its approval rules. Pushing to the head is not read;
 * nothing hides on it.
 */
async function readViewerPermissions(
  request: ForgeChangeRequestRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeViewerPermissionsResult> {
  const mergeRequest = await readMergeRequest(request, port, signal);
  if (mergeRequest.status !== "read") return mergeRequest;
  const user = isRecord(mergeRequest.value.user) ? mergeRequest.value.user : undefined;
  const approvals = await read(port, `${mergeRequestBase(request)}/approvals`, signal);
  return {
    status: "read",
    permissions: {
      merge: user?.can_merge === true,
      approve:
        approvals.status === "ok" &&
        isRecord(approvals.body) &&
        approvals.body.user_can_approve === true,
      pushToHead: false,
    },
  };
}

type GitlabDetail = Extract<ForgeChangeRequestResult, { readonly status: "read" }>;

/**
 * One merge request as the seam reads it, with what an observation needs
 * beside it: whether GitLab's auto-merge is on, and whether its discussions
 * were read.
 */
async function readDetail(
  request: ForgeReadRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<
  | {
      readonly status: "read";
      readonly result: GitlabDetail;
      readonly autoMerge: boolean;
      readonly threadsRead: boolean;
    }
  | ForgeUnavailable
> {
  const base = `${projectPath(request)}/merge_requests/${request.changeRequest.number}`;
  const answer = await read(port, base, signal);
  if (answer.status !== "ok") return answer;
  const mergeRequest = answer.body;
  const listed = changeRequestFrom(mergeRequest);
  if (!isRecord(mergeRequest) || listed === undefined) {
    return { status: "unavailable", reason: "malformed" };
  }
  // The project decides the merge methods, the rebase, the train and
  // whether a merge request with no pipeline has checks at all; a project
  // GitLab does not answer leaves each of them unknown.
  const projectRead = await readProject(request, port, signal);
  const project = projectRead.status === "read" ? projectRead.value : undefined;
  const sections = new Set(request.sections);
  const head = headPipelineOf(mergeRequest);
  const checks =
    head.status === "head"
      ? pipelineSummary(head.pipeline.status)
      : head.status === "older"
        ? "pending"
        : undefined;
  const queue = queueOf(project, mergeRequest);
  const mergeMethods = project === undefined ? undefined : mergeMethodsOf(project, mergeRequest);
  const diffRefs = isRecord(mergeRequest.diff_refs) ? mergeRequest.diff_refs : undefined;
  const headSha = typeof diffRefs?.head_sha === "string" ? diffRefs.head_sha : listed.headSha;

  const commits = sections.has("commits")
    ? await read(port, `${base}/commits?per_page=${MAX_PAGE}`, signal)
    : undefined;
  const diffs =
    sections.has("diff") || sections.has("files")
      ? await read(port, `${base}/diffs?unidiff=true&per_page=${MAX_PAGE}`, signal)
      : undefined;
  const discussions = sections.has("threads")
    ? (await readDiscussions(base, port, signal)).items
    : undefined;
  const review =
    sections.has("checks") || sections.has("reviews")
      ? await checksAndReview(request, mergeRequest, project, listed.url, port, signal)
      : {};
  const fileDiffs = diffs?.status === "ok" ? records(diffs.body) : undefined;

  const result: GitlabDetail = {
    status: "read",
    changeRequest: {
      ...listed,
      ...(checks === undefined ? {} : { checks }),
      ...(review.reviewDecision === undefined ? {} : { review: review.reviewDecision }),
      ...(queue === undefined ? {} : { queue }),
    },
    ...(sections.has("description")
      ? {
          body: typeof mergeRequest.description === "string" ? mergeRequest.description : "",
        }
      : {}),
    ...(commits?.status === "ok" && Array.isArray(commits.body)
      ? {
          // GitLab lists the newest commit first; a review reads oldest first.
          commits: records(commits.body)
            .flatMap((commit) =>
              typeof commit.id === "string"
                ? [
                    {
                      sha: commit.id,
                      title: typeof commit.title === "string" ? commit.title : "",
                    },
                  ]
                : [],
            )
            .reverse(),
        }
      : {}),
    ...(fileDiffs !== undefined && sections.has("files")
      ? {
          files: fileDiffs.flatMap((file) =>
            typeof file.new_path === "string" ? [{ path: file.new_path }] : [],
          ),
        }
      : {}),
    ...(fileDiffs !== undefined && diffs?.status === "ok" && sections.has("diff")
      ? { diff: diffFrom(fileDiffs, diffs.nextPage, request.maxDiffBytes) }
      : {}),
    ...(review.checks === undefined ? {} : { checks: review.checks }),
    ...(review.reviewDecision === undefined ? {} : { reviewDecision: review.reviewDecision }),
    ...(discussions === undefined ? {} : { threads: threadsFrom(discussions, headSha) }),
    ...(mergeMethods === undefined ? {} : { mergeMethods }),
    ...(project === undefined
      ? {}
      : { rebaseNeeded: rebaseNeededOf(project, mergeRequest), train: trainsOn(project) }),
  };
  return {
    status: "read",
    result,
    autoMerge: mergeRequest.merge_when_pipeline_succeeds === true,
    threadsRead: discussions !== undefined,
  };
}

/**
 * The GraphQL call asks for just one approver, since the decision needs only
 * evidence of any approval. Reviewers, however, can veto it. Compare their
 * connection with the REST roster so a cut page cannot hide a veto.
 */
function activityReview(
  mr: Readonly<Record<string, unknown>>,
  node: unknown,
): ForgeReviewDecision | undefined {
  if (
    !isRecord(node) ||
    node.iid !== String(mr.iid) ||
    !Array.isArray(mr.reviewers) ||
    !isRecord(node.reviewers) ||
    !Array.isArray(node.reviewers.nodes) ||
    !isRecord(node.approvedBy) ||
    !Array.isArray(node.approvedBy.nodes)
  ) {
    return undefined;
  }
  const roster = new Set(reviewersOf(mr.reviewers));
  if (
    roster.size !== mr.reviewers.length ||
    node.reviewers.nodes.length !== roster.size ||
    !node.approvedBy.nodes.every(
      (user: unknown) =>
        isRecord(user) && typeof user.username === "string" && user.username.length > 0,
    )
  )
    return undefined;
  for (const reviewer of node.reviewers.nodes as ReadonlyArray<unknown>) {
    if (
      !isRecord(reviewer) ||
      typeof reviewer.username !== "string" ||
      !roster.delete(reviewer.username) ||
      !isRecord(reviewer.mergeRequestInteraction)
    )
      return undefined;
    const state = reviewer.mergeRequestInteraction.reviewState;
    if (
      typeof state !== "string" ||
      ![
        "APPROVED",
        "REQUESTED_CHANGES",
        "REVIEWED",
        "REVIEW_STARTED",
        "UNAPPROVED",
        "UNREVIEWED",
      ].includes(state)
    )
      return undefined;
  }
  return reviewDecisionOf(node);
}

/** A push or replacement pipeline invalidates even a checks-only read. */
function samePipelineTarget(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): boolean {
  const pipeline = (mr: Readonly<Record<string, unknown>>) =>
    isRecord(mr.head_pipeline)
      ? [
          mr.head_pipeline.id,
          mr.head_pipeline.project_id,
          mr.head_pipeline.sha,
          mr.head_pipeline.status,
        ]
      : mr.head_pipeline;
  return (
    ["id", "iid", "web_url", "project_id", "target_project_id", "sha", "state"].every(
      (key) => before[key] === after[key],
    ) && JSON.stringify(pipeline(before)) === JSON.stringify(pipeline(after))
  );
}

/** A watch must also hold the same branches and merge gates across its reads. */
function sameActivityTarget(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): boolean {
  return (
    samePipelineTarget(before, after) &&
    [
      "source_project_id",
      "target_branch",
      "source_branch",
      "merge_when_pipeline_succeeds",
      "detailed_merge_status",
      "has_conflicts",
      "draft",
      "work_in_progress",
      "updated_at",
      "merge_commit_sha",
      "squash_commit_sha",
    ].every((key) => before[key] === after[key]) &&
    JSON.stringify(before.labels) === JSON.stringify(after.labels) &&
    JSON.stringify(before.reviewers) === JSON.stringify(after.reviewers)
  );
}

async function observeActivity(
  request: ForgeObserveRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeObservation> {
  const initial = await readMergeRequest(request, port, signal);
  if (initial.status !== "read") return initial;
  const mr = initial.value;
  const listed = changeRequestFrom(mr);
  const malformed = { status: "unavailable", reason: "malformed" } as const;
  if (
    listed === undefined ||
    listed.number !== request.changeRequest.number ||
    !positiveId(mr.id) ||
    (request.changeRequest.forgeId !== undefined &&
      String(request.changeRequest.forgeId) !== listed.forgeId) ||
    !positiveId(mr.target_project_id) ||
    (mr.project_id !== undefined && mr.project_id !== mr.target_project_id) ||
    (!request.checksOnly && typeof mr.merge_when_pipeline_succeeds !== "boolean")
  )
    return malformed;
  const project = request.checksOnly ? undefined : await readProject(request, port, signal);
  if (project && project.status !== "read") return project;
  if (
    project &&
    (project.value.id !== mr.target_project_id ||
      (typeof project.value.path_with_namespace === "string" &&
        asciiLowerCase(project.value.path_with_namespace) !==
          asciiLowerCase(String(request.repository.path))))
  )
    return malformed;
  const head = headPipelineOf(mr);
  let checks: ReadonlyArray<ForgeCheck> | undefined;
  let summary: ForgeChangeRequest["checks"];
  if (head.status === "none" && project?.value.only_allow_merge_if_pipeline_succeeds === false) {
    checks = [];
  } else if (head.status === "older") {
    summary = "pending";
  } else if (head.status === "head" && (!request.checksOnly || listed.state === "open")) {
    const pipeline = head.pipeline;
    summary = pipelineSummary(pipeline.status);
    if (positiveId(pipeline.id) && pipeline.project_id === mr.target_project_id) {
      const jobs = await readPipelineJobs(request, pipeline.id, listed.url, port, signal);
      if (jobs.status === "unavailable") {
        if (stopsObservation(jobs)) return jobs;
      } else if (
        jobs.value.length > 0 &&
        new Set(jobs.value.map((job) => job.jobId)).size === jobs.value.length
      ) {
        checks = jobs.value.map((job) =>
          !job.required && job.state === "awaiting-approval" ? { ...job, state: "skipped" } : job,
        );
      }
    }
  }
  const checksComplete = checks !== undefined && (head.status === "none" || summary !== undefined);
  const workflowApproval =
    checks?.some((job) => job.required && job.state === "awaiting-approval") ?? false;
  if (request.checksOnly) {
    if (checksComplete) {
      const latest = await readMergeRequest(request, port, signal);
      if (latest.status !== "read") return latest;
      if (!samePipelineTarget(mr, latest.value)) return { status: "unavailable", reason: "failed" };
    }
    return {
      status: "observed",
      changeRequest: { ...listed, ...(summary === undefined ? {} : { checks: summary }) },
      checks: checks ?? [],
      reviewDecision: "pending",
      unresolvedThreads: [],
      autoMerge: mr.merge_when_pipeline_succeeds === true,
      activity: {
        complete: false,
        checksComplete,
        reviewComplete: false,
        discussionsComplete: false,
        workflowApproval,
        comments: [],
        queueRemovals: [],
        behind: false,
      },
    };
  }
  const queue = queueOf(project?.value, mr);
  const base = mergeRequestBase(request);
  const review = await graphql(
    port,
    detailQuery(false),
    {
      fullPath: String(request.repository.path),
      iid: String(listed.number),
    },
    signal,
  );
  if (review.status === "unavailable" && stopsObservation(review)) return review;
  const decision =
    review.status === "read" ? activityReview(mr, review.value.mergeRequest) : undefined;

  const discussions = await readDiscussions(base, port, signal);
  if (discussions.failure !== undefined && stopsObservation(discussions.failure))
    return discussions.failure;
  const notes = await read(
    port,
    `${base}/notes?sort=desc&order_by=created_at&per_page=${MAX_PAGE}`,
    signal,
  );
  if (notes.status === "unavailable" && stopsObservation(notes)) return notes;
  const recent: ReadonlyArray<unknown> | undefined =
    notes.status === "ok" && Array.isArray(notes.body) ? notes.body : undefined;
  const feedback = await readFeedback(
    mr,
    recent?.slice(0, MAX_PAGE) ?? [],
    discussions.items ?? [],
    (discussion) => threadsFrom([discussion], listed.headSha)[0],
    (id) => read(port, `${projectPath(request)}/members/all/${id}`, signal),
  );
  if (feedback.status !== "read") return feedback;
  const latest = await readMergeRequest(request, port, signal);
  if (latest.status !== "read") return latest;
  if (!sameActivityTarget(mr, latest.value)) return { status: "unavailable", reason: "failed" };

  const discussionsComplete = discussions.failure === undefined && feedback.discussionsComplete;
  const complete =
    checksComplete &&
    decision !== undefined &&
    discussionsComplete &&
    recent !== undefined &&
    recent.length <= MAX_PAGE &&
    feedback.notesComplete &&
    typeof mr.draft === "boolean" &&
    typeof mr.has_conflicts === "boolean" &&
    typeof listed.headSha === "string" &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(listed.headSha) &&
    (!isRecord(mr.diff_refs) || mr.diff_refs.head_sha === listed.headSha);
  const blockers = mergeBlockers(mr, complete);
  const mergeCommit = mergeCommitOf(mr);
  return {
    status: "observed",
    changeRequest: {
      ...listed,
      ...(summary === undefined ? {} : { checks: summary }),
      ...(decision === undefined ? {} : { review: decision }),
      ...(queue === undefined ? {} : { queue }),
    },
    checks: checks ?? [CURRENT_HEAD_PENDING],
    reviewDecision: decision ?? "pending",
    unresolvedThreads: feedback.unresolvedThreads,
    autoMerge: mr.merge_when_pipeline_succeeds === true,
    activity: {
      complete,
      checksComplete,
      reviewComplete: decision !== undefined,
      discussionsComplete,
      workflowApproval,
      comments: feedback.comments,
      queueEnqueues: feedback.queueEnqueues,
      queueRemovals: feedback.queueRemovals,
      behind: mr.detailed_merge_status === "need_rebase",
      ...(mergeCommit === undefined ? {} : { mergeCommit }),
      ...(blockers === undefined ? {} : { mergeBlockers: blockers }),
    },
  };
}

/**
 * The merge request as it is now, for the host's watch and its "turned off by
 * GitLab" check. Checks GitLab did not let the call read stand as one pending
 * check, and a review decision it withheld as pending, so neither reads as
 * passing.
 */
async function observeMergeRequest(
  request: ForgeObserveRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeObservation> {
  if (request.activity || request.checksOnly) return observeActivity(request, port, signal);
  const detail = await readDetail(
    { ...request, sections: ["checks", "reviews", "threads"], maxDiffBytes: 0 },
    port,
    signal,
  );
  if (detail.status !== "read") return detail;
  if (!detail.threadsRead) return { status: "unavailable", reason: "failed" };
  const { result } = detail;
  return {
    status: "observed",
    changeRequest: result.changeRequest,
    checks: result.checks ?? [CURRENT_HEAD_PENDING],
    reviewDecision: result.reviewDecision ?? "pending",
    unresolvedThreads: (result.threads ?? []).filter((thread) => !thread.resolved),
    autoMerge: detail.autoMerge,
  };
}

const CI_TRACE_BYTES = 32 * 1024;
const CI_TRACES = 5;

interface CiJob {
  readonly id: number;
  readonly name: string;
  readonly status: string;
}

interface CiHead {
  readonly sha: string;
  readonly pipeline: number;
  readonly project: number;
}

function ciJob(value: unknown, head: CiHead): CiJob | undefined {
  if (!isRecord(value)) return undefined;
  const { id, name, status, pipeline, commit } = value;
  if (
    !positiveId(id) ||
    typeof name !== "string" ||
    !name.trim() ||
    typeof status !== "string" ||
    !isRecord(pipeline) ||
    pipeline.id !== head.pipeline ||
    pipeline.sha !== head.sha ||
    pipeline.project_id !== head.project ||
    (commit !== undefined && (!isRecord(commit) || commit.id !== head.sha))
  )
    return undefined;
  return { id, name, status };
}

/** CI needs job ids, including the superseded ones GitLab omits from the ordinary listing. */
async function ciJobs(
  request: ForgeChangeRequestRequest,
  head: CiHead,
  history: boolean,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<Read<ReadonlyMap<number, CiJob>>> {
  const rows = new Map<number, CiJob>();
  const path = `${projectPath(request)}/pipelines/${head.pipeline}/jobs`;
  for (let page = 1; page <= MAX_JOB_PAGES; page += 1) {
    const result = await read(
      port,
      `${path}?per_page=${MAX_PAGE}&page=${page}${history ? "&include_retried=true" : ""}`,
      signal,
    );
    if (result.status !== "ok") return result;
    if (!Array.isArray(result.body) || result.body.length > MAX_PAGE)
      return { status: "unavailable", reason: "malformed" };
    for (const item of result.body) {
      const job = ciJob(item, head);
      if (!job || rows.has(job.id)) return { status: "unavailable", reason: "malformed" };
      rows.set(job.id, job);
    }
    if (!result.nextPage && result.body.length < MAX_PAGE) return { status: "read", value: rows };
  }
  return { status: "unavailable", reason: "failed" };
}

async function ciHead(
  request: ForgeChangeRequestRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<
  | { readonly status: "head"; readonly head: CiHead }
  | { readonly status: "none" | "not-open" | "not-head"; readonly sha: string }
  | ForgeUnavailable
> {
  const answer = await read(port, mergeRequestBase(request), signal);
  if (answer.status !== "ok") return answer;
  const row = answer.body;
  if (
    !isRecord(row) ||
    row.iid !== request.changeRequest.number ||
    !positiveId(row.id) ||
    typeof row.sha !== "string" ||
    !row.sha
  )
    return { status: "unavailable", reason: "malformed" };
  const sha = row.sha;
  if (row.state !== "opened") return { status: "not-open", sha };
  if (
    request.changeRequest.forgeId !== undefined &&
    String(row.id) !== String(request.changeRequest.forgeId)
  )
    return { status: "not-head", sha };
  const current = headPipelineOf(row);
  if (current.status === "none") return { status: "none", sha };
  if (
    current.status !== "head" ||
    !positiveId(current.pipeline.id) ||
    !positiveId(row.target_project_id) ||
    current.pipeline.project_id !== row.target_project_id ||
    row.source_project_id !== row.target_project_id ||
    typeof current.pipeline.ref !== "string" ||
    /^refs\/merge-requests\/\d+\/train/u.test(current.pipeline.ref)
  )
    return { status: "not-head", sha };
  return {
    status: "head",
    head: { sha, pipeline: current.pipeline.id, project: row.target_project_id },
  };
}

type CiLog = Extract<ForgeCiLogsResult, { status: "read" }>["logs"][number];

async function traceTail(
  request: ForgeCiLogsRequest,
  head: CiHead,
  job: CiJob,
  budget: number,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<CiLog> {
  const check = job.name;
  const missing = { check, status: "no-log" } as const;
  const path = `${projectPath(request)}/jobs/${job.id}`;
  const detail = await read(port, path, signal);
  if (detail.status !== "ok" || !isRecord(detail.body)) return missing;
  const actual = ciJob(detail.body, head);
  if (actual?.id !== job.id || actual.name !== check || actual.status !== "failed") return missing;
  const size = records(detail.body.artifacts).find((row) => row.file_type === "trace")?.size;
  if (!positiveId(size)) return missing;
  const limit = Math.min(request.maxBytes, CI_TRACE_BYTES);
  const offset = Math.max(0, size - limit);
  const url = `https://${port.host}/api/v4/${path}/trace?byte_offset=${offset}&byte_limit=${limit}`;
  try {
    const requestHeaders = headers(port);
    requestHeaders.set("accept", "text/plain");
    const response = await port.fetch(new Request(url, { headers: requestHeaders, signal }));
    if (response.status !== 200) return missing;
    const text = (await response.text())
      .replace(/section_(?:start|end):\d+:[^\r\n]*\r/gu, "")
      .replace(/\r\n?/gu, "\n")
      .replace(/\n$/u, "");
    if (!text) return missing;
    const lines = text.split("\n");
    const tail = lines.slice(-request.tailLines).join("\n");
    const bytes = new TextEncoder().encode(tail);
    let start = Math.max(0, bytes.length - budget);
    while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++;
    return {
      check,
      status: "log",
      log: new TextDecoder().decode(bytes.subarray(start)),
      truncated: offset > 0 || start > 0 || lines.length > request.tailLines,
    };
  } catch {
    return missing;
  }
}

async function readCiLogs(
  request: ForgeCiLogsRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeCiLogsResult> {
  const current = await ciHead(request, port, signal);
  if (current.status === "unavailable") return current;
  if (current.status === "not-open") return { status: "refused", reason: "not-open" };
  if (current.status !== "head")
    return request.check !== undefined
      ? { status: "refused", reason: "no-such-check" }
      : { status: "read", headSha: current.sha, logs: [] };
  const jobs = await ciJobs(request, current.head, false, port, signal);
  if (jobs.status !== "read") return jobs;
  const selected = [...jobs.value.values()].filter((job) =>
    request.check === undefined ? job.status === "failed" : job.name === request.check,
  );
  if (request.check !== undefined && !selected.length)
    return { status: "refused", reason: "no-such-check" };
  const logs: CiLog[] = [];
  const count = Math.min(CI_TRACES, selected.filter((job) => job.status === "failed").length);
  const budget = Math.floor(Math.min(request.maxBytes, CI_TRACE_BYTES) / Math.max(1, count));
  let fetched = 0;
  for (const job of selected) {
    if (job.status !== "failed" || fetched >= count || budget < 1) {
      logs.push({ check: job.name, status: "no-log" });
      continue;
    }
    fetched++;
    logs.push(await traceTail(request, current.head, job, budget, port, signal));
  }
  return { status: "read", headSha: current.head.sha, logs };
}

async function planCiRerun(
  request: ForgeCiRerunRequest,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeCiRerunPlan> {
  const current = await ciHead(request, port, signal);
  if (current.status === "unavailable") return current;
  if (current.status !== "head")
    return {
      status: "refused",
      reason: current.status === "none" ? "no-such-check" : current.status,
    };
  const { head } = current;
  if (request.headSha !== undefined && head.sha !== request.headSha)
    return { status: "refused", reason: "not-head" };
  return failedJobs(request, head, port, signal);
}

async function failedJobs(
  request: ForgeCiRerunRequest | ForgeCiRerunStart,
  head: CiHead,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeCiRerunPlan> {
  const check = "plan" in request ? undefined : request.check;
  const answer = await read(port, `${projectPath(request)}/pipelines/${head.pipeline}`, signal);
  if (answer.status !== "ok") return answer;
  const pipeline = answer.body;
  if (
    !isRecord(pipeline) ||
    pipeline.id !== head.pipeline ||
    pipeline.project_id !== head.project ||
    pipeline.sha !== head.sha ||
    typeof pipeline.ref !== "string" ||
    /^refs\/merge-requests\/\d+\/train/u.test(pipeline.ref)
  )
    return { status: "refused", reason: "not-head" };
  if (!["failed", "success", "canceled", "skipped"].includes(String(pipeline.status)))
    return { status: "refused", reason: "not-finished" };
  const jobs = await ciJobs(request, head, false, port, signal);
  if (jobs.status !== "read") return jobs;
  const selected = [...jobs.value.values()].filter(
    (job) => check === undefined || check === job.name,
  );
  if (check !== undefined && selected.some((job) => checkState(job.status) === "pending"))
    return { status: "refused", reason: "not-finished" };
  const failed = selected.filter((job) => job.status === "failed");
  if (!failed.length) return { status: "refused", reason: "no-such-check" };
  const history = await ciJobs(request, head, true, port, signal);
  if (history.status !== "read") return history;
  for (const job of jobs.value.values()) {
    const same = history.value.get(job.id);
    if (same?.name !== job.name || same.status !== job.status)
      return { status: "unavailable", reason: "malformed" };
  }
  const retries = history.value.size - jobs.value.size;
  if ("maxReruns" in request && retries + failed.length > request.maxReruns)
    return { status: "refused", reason: "cap-reached" };
  return {
    status: "planned",
    headSha: head.sha,
    runs: failed.map((job) => ({
      id: `${head.pipeline}:${job.id}:${retries + 1}`,
      checks: [job.name],
    })),
  };
}

async function rerunCi(
  request: ForgeCiRerunStart,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ForgeCiRerunResult> {
  const { plan } = request;
  const current = await ciHead(request, port, signal);
  if (current.status === "unavailable") return current;
  if (current.status !== "head" || current.head.sha !== plan.headSha)
    return {
      status: "stale",
      currentHeadSha: current.status === "head" ? current.head.sha : current.sha,
    };
  const fresh = await failedJobs(request, current.head, port, signal);
  if (fresh.status === "unavailable") return fresh;
  if (
    fresh.status !== "planned" ||
    !plan.runs.length ||
    plan.runs.some(
      (run) =>
        run.checks.length !== 1 ||
        !fresh.runs.some((job) => job.id === run.id && job.checks[0] === run.checks[0]),
    )
  )
    return { status: "stale", currentHeadSha: current.head.sha };
  const checks: string[] = [];
  for (const run of plan.runs) {
    if (checks.length > 0) {
      const jobs = await ciJobs(request, current.head, false, port, signal);
      if (jobs.status !== "read") return jobs;
      const history = await ciJobs(request, current.head, true, port, signal);
      if (history.status !== "read") return history;
      const [, id, attempt] = run.id.split(":");
      const job = jobs.value.get(Number(id));
      if (
        job?.status !== "failed" ||
        job.name !== run.checks[0] ||
        history.value.size - jobs.value.size !== Number(attempt) - 1 + checks.length
      )
        return { status: "stale", currentHeadSha: current.head.sha };
    }
    // Retry has no expected-SHA parameter. Recheck the head after paging
    // and between jobs, since the forge may already have replaced it.
    const latest = await ciHead(request, port, signal);
    if (latest.status === "unavailable") return latest;
    if (
      latest.status !== "head" ||
      latest.head.sha !== plan.headSha ||
      latest.head.pipeline !== current.head.pipeline
    )
      return {
        status: "stale",
        currentHeadSha: latest.status === "head" ? latest.head.sha : latest.sha,
      };
    const id = run.id.split(":")[1];
    const answer = await write(
      port,
      "POST",
      `${projectPath(request)}/jobs/${id}/retry`,
      undefined,
      signal,
      { unauthorizedRefuses: true },
    );
    if (answer.status !== "written")
      return {
        status: "unavailable",
        reason: answer.status === "refused" ? "forbidden" : "failed",
      };
    checks.push(...run.checks);
  }
  return { status: "rerun", checks };
}

export function gitlabForgeAdapter(): ForgeAdapter {
  return {
    kind: FORGE_ADAPTER_CONTRIBUTION_KIND,
    forge: decodeForgeKind("gitlab"),
    displayName: "GitLab",
    capabilities: [
      "change-request.create",
      "change-request.edit",
      "change-request.retarget",
      "comment",
      "thread.resolve",
      "review",
      "review.request-changes",
      "review.line-comments",
      "review.unapprove",
      "reviewers",
      "merge",
      "merge.auto",
      "merge.queue",
      "watch",
      "ci.logs",
      "ci.rerun",
      "viewer-permissions",
    ],
    hosts: {
      claims: (host, signedIn) => isRecognisedGitlabHost(String(host)) || signedIn.has(host),
      segments: { min: 2, max: 22 },
    },
    readRepository: async (request, port, signal) => {
      const answer = await read(port, projectPath(request), signal);
      if (answer.status !== "ok") return answer;
      const body = answer.body;
      if (!isRecord(body) || typeof body.id !== "number") {
        return { status: "unavailable", reason: "malformed" };
      }
      return {
        status: "read",
        forgeId: String(body.id),
        ...(typeof body.path_with_namespace === "string" ? { path: body.path_with_namespace } : {}),
        ...(typeof body.default_branch === "string" ? { defaultBranch: body.default_branch } : {}),
      };
    },
    viewer: async (_request, port, signal) => {
      const answer = await read(port, "user", signal);
      if (answer.status !== "ok") return answer;
      const login = isRecord(answer.body) ? answer.body.username : undefined;
      return typeof login === "string" && login.length > 0
        ? { status: "read", login }
        : { status: "unavailable", reason: "malformed" };
    },
    listChangeRequests: async (request, port, signal) => {
      // A caller that asks for one more than it shows learns that its list
      // was cut, so a limit past GitLab's page reads the next page, while
      // GitLab names one.
      const changeRequests: ForgeChangeRequest[] = [];
      const perPage = Math.max(1, Math.min(request.limit, MAX_PAGE));
      let totals: ListTotals | undefined;
      for (let page = 1; changeRequests.length < request.limit; page += 1) {
        const query = new URLSearchParams({
          state: MERGE_REQUEST_STATE[request.state],
          order_by: request.order === "created" ? "created_at" : "updated_at",
          ...(request.order === "created" && { sort: "desc" }),
          per_page: String(perPage),
          ...(page === 1 ? {} : { page: String(page) }),
          ...(request.headBranch === undefined ? {} : { source_branch: request.headBranch }),
        });
        const answer = await read(port, `${projectPath(request)}/merge_requests?${query}`, signal);
        if (answer.status !== "ok") return answer;
        if (!Array.isArray(answer.body)) return { status: "unavailable", reason: "malformed" };
        if (request.withBody) {
          totals = listTotals(answer, page, perPage, answer.body.length, request.limit, totals);
          if (!totals) return { status: "unavailable", reason: "malformed" };
        }
        for (const item of answer.body as ReadonlyArray<unknown>) {
          const changeRequest = changeRequestFrom(item, request.withBody);
          if (request.withBody && !changeRequest)
            return { status: "unavailable", reason: "malformed" };
          if (changeRequest !== undefined) changeRequests.push(changeRequest);
        }
        // An empty page ends the list even if GitLab names another.
        if (!answer.nextPage || answer.body.length === 0) break;
      }
      const rows = changeRequests.slice(0, request.limit);
      return {
        status: "listed",
        changeRequests: request.withBody ? rows : await enrich(request, rows, port, signal),
      };
    },
    readChangeRequest: async (request, port, signal) => {
      const detail = await readDetail(request, port, signal);
      return detail.status === "read" ? detail.result : detail;
    },
    createChangeRequest: createMergeRequest,
    updateChangeRequest: updateMergeRequest,
    comment: commentOnMergeRequest,
    resolveThread: resolveDiscussion,
    review: reviewMergeRequest,
    unapprove: unapproveMergeRequest,
    requestReviewers: setReviewers,
    merge: mergeMergeRequest,
    setAutoMerge: setMergeRequestAutoMerge,
    readCiLogs,
    planCiRerun,
    rerunCi,
    observe: observeMergeRequest,
    viewerPermissions: readViewerPermissions,
  };
}

/** Registers the GitLab adapter through the integration host port's forge slot. */
export function contributeGitlabForge(
  host: IntegrationHostPort,
): IntegrationSourceRegistration | undefined {
  return host.registerForgeAdapter?.(gitlabForgeAdapter());
}
