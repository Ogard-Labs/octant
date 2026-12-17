/**
 * The bundled GitLab forge plugin. It holds the reach a third-party forge
 * plugin gets and nothing more: each call's host port, whose `fetch` reaches
 * only that request's GitLab API, and an opaque sign-in reference the host
 * swaps for the person's `glab` login. It never sees a token, runs no
 * command and reads no file.
 */
import { MAX_CODE_PULL_REQUEST_REVIEW_ITEMS } from "@octant/contracts/code-operations";
import { decodeForgeKind } from "@octant/contracts/forge-identity";
import { isRecognisedGitlabHost } from "@octant/domain/gitlab-remote-identity";
import {
  FORGE_ADAPTER_CONTRIBUTION_KIND,
  type ForgeAdapter,
  type ForgeChangeRequest,
  type ForgeCheck,
  type ForgeCheckState,
  type ForgeHostPort,
  type ForgeListRequest,
  type ForgeReadRequest,
  type ForgeRepositoryRequest,
  type ForgeReviewDecision,
  type ForgeThread,
  type ForgeUnavailable,
} from "@octant/plugin-api/forge";
import {
  INTEGRATION_CREDENTIAL_REF_HEADER,
  type IntegrationHostPort,
  type IntegrationSourceRegistration,
} from "@octant/plugin-api/integration";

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

type Answer =
  | { readonly status: "ok"; readonly body: unknown; readonly nextPage: boolean }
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
): Promise<Readonly<Record<string, unknown>> | undefined> {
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
  if (answer.status !== "ok" || !isRecord(answer.body)) return undefined;
  if (answer.body.errors !== undefined) return undefined;
  const project = isRecord(answer.body.data) ? answer.body.data.project : undefined;
  return isRecord(project) ? project : undefined;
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

function changeRequestFrom(value: unknown): ForgeChangeRequest | undefined {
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
  return {
    number: iid,
    ...(typeof id === "number" ? { forgeId: String(id) } : {}),
    url: web_url,
    title,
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
    ...(reviewers.length > 0 ? { reviewRequestedFrom: reviewers } : {}),
  };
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
    const nodes = project === undefined ? [] : nodesOf(project.mergeRequests);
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
      approvedBy(first: 1) { nodes { username } }
      reviewers { nodes { username mergeRequestInteraction { reviewState } } }
      ${jobs}
    }
  }
}`;
}

/** A GraphQL job (`webPath`, `allowFailure`) as one check. */
function jobCheck(job: Readonly<Record<string, unknown>>, webUrl: string): ForgeCheck | undefined {
  if (typeof job.name !== "string" || job.name.length === 0) return undefined;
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
    required: job.allowFailure !== true,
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
  return jobCheck(
    {
      name: job.name,
      status: job.status,
      allowFailure: job.allow_failure,
      ...(webPath === undefined ? {} : { webPath }),
    },
    webUrl,
  );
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
  request: ForgeReadRequest,
  pipelineId: number,
  webUrl: string,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<ReadonlyArray<ForgeCheck> | undefined> {
  const pipeline = `${projectPath(request)}/pipelines/${pipelineId}`;
  let pagesLeft = MAX_JOB_PAGES;
  const listing = async (
    kind: "jobs" | "trigger_jobs",
  ): Promise<ReadonlyArray<Readonly<Record<string, unknown>>> | undefined> => {
    const listed: Array<Readonly<Record<string, unknown>>> = [];
    for (let page = 1; pagesLeft > 0; page += 1) {
      pagesLeft -= 1;
      const answer = await read(
        port,
        `${pipeline}/${kind}?per_page=${MAX_PAGE}&page=${page}`,
        signal,
      );
      if (answer.status !== "ok" || !Array.isArray(answer.body)) return undefined;
      listed.push(...records(answer.body));
      if (!answer.nextPage) return listed;
    }
    return undefined;
  };
  const jobs = await listing("jobs");
  if (jobs === undefined) return undefined;
  const triggerJobs = await listing("trigger_jobs");
  if (triggerJobs === undefined) return undefined;
  const checks = [...jobs, ...latestAttempts(triggerJobs)].flatMap(
    (job) => restJobCheck(job, webUrl) ?? [],
  );
  return checks.length > MAX_CODE_PULL_REQUEST_REVIEW_ITEMS ? undefined : checks;
}

/** The database id at the end of a GraphQL global id (`gid://gitlab/Ci::Pipeline/501`). */
function globalIdNumber(value: unknown): number | undefined {
  const digits = typeof value === "string" ? /\/(\d+)$/.exec(value)?.[1] : undefined;
  return digits === undefined ? undefined : Number(digits);
}

/**
 * The checks and review decision. A pipeline that ran in the fork a merge
 * request comes from is reported as one "Pipeline" check from the merge
 * request's own `head_pipeline`, so no call names the fork; its jobs are not
 * read. A GraphQL answer GitLab rejects leaves both unread. A pipeline with
 * more jobs than one GraphQL page is read again through REST, but only when
 * GraphQL's head pipeline is the one the merge request read named: after a
 * push between the two reads, the REST id would name an older pipeline.
 */
async function checksAndReview(
  request: ForgeReadRequest,
  mergeRequest: Readonly<Record<string, unknown>>,
  webUrl: string,
  port: ForgeHostPort,
  signal: AbortSignal,
): Promise<{
  readonly checks?: ReadonlyArray<ForgeCheck>;
  readonly reviewDecision?: ForgeReviewDecision;
}> {
  const pipeline = isRecord(mergeRequest.head_pipeline) ? mergeRequest.head_pipeline : undefined;
  const forkPipeline =
    pipeline !== undefined &&
    typeof pipeline.project_id === "number" &&
    typeof mergeRequest.target_project_id === "number" &&
    pipeline.project_id !== mergeRequest.target_project_id;
  const project = await graphql(
    port,
    detailQuery(!forkPipeline),
    { fullPath: String(request.repository.path), iid: String(request.changeRequest.number) },
    signal,
  );
  const node =
    project !== undefined && isRecord(project.mergeRequest) ? project.mergeRequest : undefined;
  const reviewDecision = node === undefined ? undefined : reviewDecisionOf(node);
  let checks: ReadonlyArray<ForgeCheck> | undefined;
  if (forkPipeline) {
    checks = [
      { name: "Pipeline", kind: "run", state: checkState(pipeline.status), required: true },
    ];
  } else if (node !== undefined) {
    const headPipeline = isRecord(node.headPipeline) ? node.headPipeline : undefined;
    const jobs = headPipeline?.jobs;
    const pageInfo = isRecord(jobs) && isRecord(jobs.pageInfo) ? jobs.pageInfo : undefined;
    if (pageInfo?.hasNextPage === true) {
      checks =
        pipeline !== undefined &&
        typeof pipeline.id === "number" &&
        globalIdNumber(headPipeline?.id) === pipeline.id
          ? await readPipelineJobs(request, pipeline.id, webUrl, port, signal)
          : undefined;
    } else {
      checks = nodesOf(jobs).flatMap((job) => jobCheck(job, webUrl) ?? []);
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
): Promise<ReadonlyArray<Readonly<Record<string, unknown>>> | undefined> {
  const discussions: Array<Readonly<Record<string, unknown>>> = [];
  for (let page = 1; page <= MAX_DISCUSSION_PAGES; page += 1) {
    const answer = await read(
      port,
      `${base}/discussions?per_page=${MAX_PAGE}&page=${page}`,
      signal,
    );
    if (answer.status !== "ok" || !Array.isArray(answer.body)) {
      return page === 1 ? undefined : discussions;
    }
    discussions.push(...records(answer.body));
    if (!answer.nextPage) break;
  }
  return discussions;
}

export function gitlabForgeAdapter(): ForgeAdapter {
  return {
    kind: FORGE_ADAPTER_CONTRIBUTION_KIND,
    forge: decodeForgeKind("gitlab"),
    displayName: "GitLab",
    // Actions arrive with the layers that build them; until then the host
    // refuses every write on GitLab before any call.
    capabilities: [],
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
      for (let page = 1; changeRequests.length < request.limit; page += 1) {
        const query = new URLSearchParams({
          state: MERGE_REQUEST_STATE[request.state],
          order_by: "updated_at",
          per_page: String(Math.max(1, Math.min(request.limit, MAX_PAGE))),
          ...(page === 1 ? {} : { page: String(page) }),
        });
        const answer = await read(port, `${projectPath(request)}/merge_requests?${query}`, signal);
        if (answer.status !== "ok") return answer;
        if (!Array.isArray(answer.body)) return { status: "unavailable", reason: "malformed" };
        for (const item of answer.body as ReadonlyArray<unknown>) {
          const changeRequest = changeRequestFrom(item);
          if (changeRequest !== undefined) changeRequests.push(changeRequest);
        }
        // An empty page ends the list even if GitLab names another.
        if (!answer.nextPage || answer.body.length === 0) break;
      }
      return {
        status: "listed",
        changeRequests: await enrich(request, changeRequests.slice(0, request.limit), port, signal),
      };
    },
    readChangeRequest: async (request, port, signal) => {
      const base = `${projectPath(request)}/merge_requests/${request.changeRequest.number}`;
      const answer = await read(port, base, signal);
      if (answer.status !== "ok") return answer;
      const mergeRequest = answer.body;
      const listed = changeRequestFrom(mergeRequest);
      if (!isRecord(mergeRequest) || listed === undefined) {
        return { status: "unavailable", reason: "malformed" };
      }
      const sections = new Set(request.sections);
      const pipeline = isRecord(mergeRequest.head_pipeline)
        ? mergeRequest.head_pipeline.status
        : undefined;
      const checks = pipelineSummary(pipeline);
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
        ? await readDiscussions(base, port, signal)
        : undefined;
      const review =
        sections.has("checks") || sections.has("reviews")
          ? await checksAndReview(request, mergeRequest, listed.url, port, signal)
          : {};
      const fileDiffs = diffs?.status === "ok" ? records(diffs.body) : undefined;

      return {
        status: "read",
        changeRequest: {
          ...listed,
          ...(checks === undefined ? {} : { checks }),
          ...(review.reviewDecision === undefined ? {} : { review: review.reviewDecision }),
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
      };
    },
  };
}

/** Registers the GitLab adapter through the integration host port's forge slot. */
export function contributeGitlabForge(
  host: IntegrationHostPort,
): IntegrationSourceRegistration | undefined {
  return host.registerForgeAdapter?.(gitlabForgeAdapter());
}
