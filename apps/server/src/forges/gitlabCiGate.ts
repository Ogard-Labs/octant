import { stripVTControlCharacters } from "node:util";
import type {
  ForgeCiLogsResult as PluginLogs,
  ForgeCiRerunPlan as PluginPlan,
} from "@octant/plugin-host/ports/forge";
import type {
  ForgeCiLogEntry,
  ForgeCiLogsResult,
  ForgeCiRerunPlan,
  ForgeCiRerunResult,
  ForgeCiMissingLogReason,
  ForgePullRequestSwitchPort,
} from "../checkout/forgePullRequestPorts";
import { MAX_PULL_REQUEST_CI_RERUNS } from "../checkout/pullRequestCiPort";
import { redactHostSecrets } from "../process/secretRedaction";

export type CiPlan = Extract<ForgeCiRerunPlan, { status: "planned" }>;
export type CiLogsInput = Parameters<ForgePullRequestSwitchPort["readCiLogs"]>[1];
export type CiPlanInput = Parameters<ForgePullRequestSwitchPort["planCiRerun"]>[1];

export const MAX_TRACE_BYTES = 32 * 1024;
const MAX_TRACES = 5;
const JOB_READ = /^\/jobs\/([1-9]\d*)(?:\/trace\?byte_offset=(\d+)&byte_limit=([1-9]\d*))?$/u;
const unavailable = { status: "unavailable" } as const;

function object(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function id(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function safeName(name: string): string {
  return redactHostSecrets(name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim()).slice(
    0,
    512,
  );
}

/** Some GitLab hosts ignore the requested range and send the full artifact. */
async function readTraceTail(response: Response, size: number, limit: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const tail = new Uint8Array(limit);
  let total = 0;
  let next = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > size) {
        await reader.cancel().catch(() => undefined);
        return new Uint8Array();
      }
      const chunk = value.subarray(-limit);
      const split = limit - next;
      tail.set(chunk.subarray(0, split), next);
      tail.set(chunk.subarray(split));
      next = (next + chunk.length) % limit;
    }
  } finally {
    reader.releaseLock();
  }
  if (total <= limit) return tail.subarray(0, total);
  return Buffer.concat([tail.subarray(next), tail.subarray(0, next)]);
}

interface Job {
  readonly name: string;
  readonly status: string;
}

interface Head {
  readonly id: string;
  readonly sha: string;
  readonly project: number;
  readonly pipeline: number;
}

function onHead(row: unknown, head: Head) {
  return (
    object(row) &&
    row.id === head.pipeline &&
    row.project_id === head.project &&
    row.sha === head.sha &&
    typeof row.ref === "string" &&
    row.ref.length > 0 &&
    !/^refs\/merge-requests\/\d+\/train/u.test(row.ref)
  );
}

class Jobs {
  readonly #rows = new Map<number, Job>();
  #page = 1;
  #complete = false;

  get rows(): ReadonlyMap<number, Job> {
    return this.#rows;
  }
  get page(): number {
    return this.#page;
  }
  get complete(): boolean {
    return this.#complete;
  }

  add(body: unknown, headers: Headers, head: Head): boolean {
    if (this.complete || this.page > 6 || !Array.isArray(body) || body.length > 100) return false;
    for (const job of body) {
      if (
        !object(job) ||
        !id(job.id) ||
        this.rows.has(job.id) ||
        !onHead(job.pipeline, head) ||
        (job.commit !== undefined && (!object(job.commit) || job.commit.id !== head.sha)) ||
        typeof job.name !== "string" ||
        !job.name.trim() ||
        typeof job.status !== "string" ||
        !job.status
      )
        return false;
      this.#rows.set(job.id, { name: job.name, status: job.status });
    }
    const next = headers.get("x-next-page")?.trim();
    if (
      (next && next !== String(this.page + 1)) ||
      (headers.has("x-page") && Number(headers.get("x-page")) !== this.page)
    )
      return false;
    this.#complete = !next && body.length < 100;
    if (
      this.complete &&
      (/rel="next"/iu.test(headers.get("link") ?? "") ||
        (headers.has("x-total-pages") && Number(headers.get("x-total-pages")) > this.page) ||
        (headers.has("x-total") && Number(headers.get("x-total")) !== this.rows.size))
    )
      return false;
    this.#page++;
    return true;
  }
}

/**
 * Private evidence from one call's own REST answers. A plugin can ask for a
 * retry but cannot supply its own evidence, page filters or retry count.
 */
export class GitlabCiGate {
  readonly #number: number;
  readonly #expectedId: string | undefined;
  #current = new Jobs();
  #history = new Jobs();
  readonly #sizes = new Map<number, number>();
  readonly #retried = new Map<number, string>();
  #writing = false;
  #head: Head | undefined;
  #pipelineReady = false;
  #running = false;
  #confirmed = false;
  #emptyHead: string | undefined;
  readonly #traceLimit: number;
  #invalid = false;
  #replaced = false;
  #traces = 0;
  #attempted = false;

  constructor(number: number, expectedId?: string, traceLimit = 0) {
    this.#traceLimit = traceLimit;
    this.#number = number;
    this.#expectedId = expectedId;
  }

  /** The only traces admitted are bounded tails of jobs on this call's head. */
  accepts(path: string): boolean {
    if (path === `/merge_requests/${this.#number}`) return true;
    if (!this.#head || this.#invalid || this.#replaced) return false;
    const pipeline = `/pipelines/${this.#head.pipeline}`;
    if (
      path === pipeline ||
      path === `${pipeline}/jobs?per_page=100&page=${this.#current.page}` ||
      path === `${pipeline}/jobs?per_page=100&page=${this.#history.page}&include_retried=true`
    )
      return true;
    if (!this.#traceLimit) return false;
    const match = JOB_READ.exec(path);
    if (
      !match ||
      !this.#current.complete ||
      this.#current.rows.get(Number(match[1]))?.status !== "failed"
    )
      return false;
    if (match[2] === undefined) return true;
    const size = this.#sizes.get(Number(match[1]));
    const limit = Number(match[3]);
    return (
      size !== undefined &&
      limit === this.#traceLimit &&
      Number(match[2]) === Math.max(0, size - limit) &&
      this.#traces < MAX_TRACES
    );
  }

  async read(path: string, response: Response): Promise<Response> {
    const job = JOB_READ.exec(path);
    if (job?.[2] !== undefined) {
      const size = this.#sizes.get(Number(job[1]));
      if (response.status !== 200 || size === undefined) {
        await response.body?.cancel().catch(() => undefined);
        return new Response(null, { status: response.status });
      }
      const bytes = await readTraceTail(response, size, Math.min(size, this.#traceLimit));
      // A nonzero offset may split a credential. Drop the partial line before
      // the plugin can read the tail, even when it is the only line returned.
      const start = Number(job[2]) === 0 ? 0 : bytes.indexOf(10) + 1 || bytes.length;
      const text = stripVTControlCharacters(new TextDecoder().decode(bytes.subarray(start)));
      return new Response(redactHostSecrets(text));
    }
    const body: unknown =
      response.status === 200
        ? await response
            .clone()
            .json()
            .catch(() => undefined)
        : undefined;
    if (path.startsWith("/merge_requests/")) {
      if (
        !object(body) ||
        body.iid !== this.#number ||
        !id(body.id) ||
        typeof body.sha !== "string" ||
        !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu.test(body.sha)
      ) {
        this.#invalid = true;
        return response;
      }
      const expected = this.#expectedId ?? this.#head?.id;
      if (expected !== undefined && String(body.id) !== expected) this.#replaced = true;
      const pipeline = body.head_pipeline;
      if (!this.#head && body.state === "opened" && pipeline === null) {
        this.#emptyHead = body.sha;
        return response;
      }
      if (
        body.state !== "opened" ||
        !id(body.target_project_id) ||
        body.source_project_id !== body.target_project_id ||
        (body.project_id !== undefined && body.project_id !== body.target_project_id) ||
        !object(pipeline) ||
        !id(pipeline.id)
      ) {
        this.#invalid = true;
        return response;
      }
      const head = {
        id: String(body.id),
        sha: body.sha,
        project: body.target_project_id,
        pipeline: pipeline.id,
      };
      if (
        !onHead(pipeline, head) ||
        (this.#head &&
          (head.sha !== this.#head.sha ||
            head.pipeline !== this.#head.pipeline ||
            head.project !== this.#head.project))
      )
        this.#invalid = true;
      this.#confirmed = this.#current.complete && this.#history.complete && this.#pipelineReady;
      this.#head = head;
      return response;
    }
    const head = this.#head;
    if (!head) return response;
    if (path.startsWith("/jobs/")) {
      const job = Number(path.slice(6));
      this.#sizes.delete(job);
      if (
        object(body) &&
        body.id === job &&
        body.status === "failed" &&
        body.name === this.#current.rows.get(job)?.name &&
        onHead(body.pipeline, head) &&
        Array.isArray(body.artifacts)
      ) {
        const trace: unknown = body.artifacts.find(
          (row: unknown) => object(row) && row.file_type === "trace",
        );
        if (object(trace) && id(trace.size)) this.#sizes.set(job, trace.size);
      }
    } else if (path.includes("/jobs?")) {
      const jobs = path.endsWith("&include_retried=true") ? this.#history : this.#current;
      if (!jobs.add(body, response.headers, head)) this.#invalid = true;
    } else {
      const known = object(body) && onHead(body, head) && typeof body.status === "string";
      this.#pipelineReady =
        known && ["success", "failed", "canceled", "skipped"].includes(String(body.status));
      this.#running = known && !this.#pipelineReady;
    }
    return response;
  }

  /** GitLab exposes no retries_count. Only an exact, complete superset proves the count. */
  #retries(): number | undefined {
    if (
      this.#invalid ||
      this.#replaced ||
      !this.#pipelineReady ||
      !this.#current.complete ||
      !this.#history.complete
    )
      return undefined;
    for (const [job, row] of this.#current.rows) {
      const seen = this.#history.rows.get(job);
      if (seen?.name !== row.name || seen.status !== row.status) return undefined;
    }
    for (const [job, row] of this.#history.rows) {
      if (
        !this.#current.rows.has(job) &&
        ![...this.#current.rows].some(([current, item]) => current > job && item.name === row.name)
      )
        return undefined;
    }
    return this.#history.rows.size - this.#current.rows.size;
  }

  permits(number: number, plan: CiPlan): boolean {
    return number === this.#number && !this.#writing && this.#confirmed && this.#matches(plan);
  }

  #matches(plan: CiPlan): boolean {
    const retries = this.#retries();
    const head = this.#head;
    return (
      retries !== undefined &&
      head !== undefined &&
      head.sha === plan.headSha &&
      head.id === plan.pullRequestNodeId &&
      plan.runs.length > 0 &&
      plan.runs.length - this.#retried.size + retries <=
        Math.min(plan.maxReruns, MAX_PULL_REQUEST_CI_RERUNS) &&
      new Set(plan.runs.map((run) => run.jobId)).size === plan.runs.length &&
      plan.runs.every((run) => {
        const id = Number(run.jobId);
        const written = this.#retried.has(id);
        if (written && this.#current.rows.has(id)) return false;
        const job = (written ? this.#history : this.#current).rows.get(id);
        return (
          run.runId === String(head.pipeline) &&
          run.attempt === retries - this.#retried.size + 1 &&
          job?.status === "failed" &&
          run.checks.length === 1 &&
          run.checks[0] === job.name &&
          safeName(job.name) === job.name
        );
      })
    );
  }

  plan(result: PluginPlan, input: CiPlanInput): ForgeCiRerunPlan {
    if (this.#replaced) return { status: "refused", reason: "pull-request-replaced" };
    if (result.status === "unavailable") return unavailable;
    if (result.status === "refused") {
      switch (result.reason) {
        case "not-open":
          return { status: "refused", reason: "not-open" };
        case "not-head":
          return { status: "refused", reason: "superseded-head" };
        case "not-finished":
          return { status: "refused", reason: "still-running" };
        case "cap-reached":
          return { status: "refused", reason: "rerun-limit" };
        case "no-such-check":
          return {
            status: "refused",
            reason:
              input.check === undefined
                ? "no-failed-checks"
                : [...this.#current.rows.values()].some((row) => row.name === input.check)
                  ? "not-failed"
                  : "no-such-check",
          };
        default:
          return unavailable;
      }
    }
    const head = this.#head;
    const retries = this.#retries();
    if (
      !head ||
      retries === undefined ||
      result.headSha !== head.sha ||
      (input.headSha !== undefined && head.sha !== input.headSha)
    )
      return unavailable;
    const runs = [...this.#current.rows]
      .filter(
        ([, job]) =>
          job.status === "failed" && (input.check === undefined || job.name === input.check),
      )
      .map(([id, job]) => ({
        runId: String(head.pipeline),
        jobId: String(id),
        checks: [job.name],
        attempt: retries + 1,
      }));
    const plan = {
      status: "planned",
      headSha: head.sha,
      pullRequestNodeId: head.id,
      maxReruns: input.maxReruns,
      runs,
    } as const;
    if (
      !this.#matches(plan) ||
      result.runs.length !== runs.length ||
      !runs.every((run, index) => {
        const proposed = result.runs[index];
        return (
          proposed?.id === `${run.runId}:${run.jobId}:${run.attempt}` &&
          proposed.checks.length === 1 &&
          proposed.checks[0] === run.checks[0]
        );
      })
    )
      return unavailable;
    return plan;
  }

  logs(result: PluginLogs, input: CiLogsInput): ForgeCiLogsResult {
    if (this.#replaced) return { status: "refused", reason: "pull-request-replaced" };
    if (result.status === "unavailable") return unavailable;
    if (result.status === "refused") return { status: "refused", reason: result.reason };
    if (
      !this.#invalid &&
      !this.#head &&
      this.#emptyHead === result.headSha &&
      result.logs.length === 0
    )
      return { status: "read", headSha: result.headSha, logs: [], running: [] };
    if (this.#invalid || result.headSha !== this.#head?.sha || !this.#current.complete)
      return unavailable;
    const running = [...this.#current.rows.values()]
      .filter((row) => !["success", "failed", "canceled", "skipped", "manual"].includes(row.status))
      .slice(0, 20)
      .map((row) => safeName(row.name));
    const selected = [...this.#current.rows.values()].filter((row) =>
      input.check === undefined ? row.status === "failed" : row.name === input.check,
    );
    if (result.logs.length !== selected.length) return unavailable;
    const budget = Math.floor(input.maxBytes / Math.max(1, Math.min(MAX_TRACES, selected.length)));
    const logs: ForgeCiLogEntry[] = [];
    for (const [index, job] of selected.entries()) {
      const row = result.logs[index];
      if (!row || row.check !== job.name) return unavailable;
      const check = safeName(row.check);
      if (row.status !== "log" || index >= MAX_TRACES || job.status !== "failed") {
        const reason: ForgeCiMissingLogReason =
          index >= MAX_TRACES
            ? "not-read"
            : running.includes(check)
              ? "running"
              : job.status === "failed"
                ? "unavailable"
                : "passed";
        logs.push({ status: "no-log", check, reason } as const);
        continue;
      }
      const lines = redactHostSecrets(stripVTControlCharacters(row.log))
        .replace(/\r\n?/gu, "\n")
        .replace(/\n$/u, "")
        .split("\n");
      const bytes = Buffer.from(lines.slice(-input.tailLines).join("\n"));
      let start = Math.max(0, bytes.length - budget);
      while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++;
      logs.push({
        status: "log",
        check,
        log: bytes.toString("utf8", start),
        truncated: row.truncated === true || lines.length > input.tailLines || start > 0,
      } as const);
    }
    return { status: "read", headSha: result.headSha, logs, running };
  }

  starting(path: string): void {
    if (path.includes("/trace?")) this.#traces++;
    if (path.endsWith("/retry")) {
      this.#confirmed = false;
      this.#attempted = true;
      this.#writing = true;
    }
  }

  written(jobId: string): void {
    const row = this.#current.rows.get(Number(jobId));
    if (!row) return;
    this.#retried.set(Number(jobId), row.name);
    // Our retry may put the pipeline back into running. Keep its validated
    // identity, but require both fresh job lists and a fresh head before POST.
    this.#writing = false;
    this.#confirmed = false;
    this.#current = new Jobs();
    this.#history = new Jobs();
  }

  outcome(plan: CiPlan, stale: boolean): ForgeCiRerunResult {
    if (this.#retried.size === plan.runs.length && this.#retried.size > 0)
      return { status: "rerun", checks: [...this.#retried.values()] };
    if (this.#attempted || this.#retried.size)
      return { status: "failed", rerun: [...this.#retried.values()] };
    if (this.#replaced) return { status: "refused", reason: "pull-request-replaced" };
    if (this.#running) return { status: "refused", reason: "still-running" };
    if (this.#head && this.#head.sha !== plan.headSha)
      return { status: "refused", reason: "superseded-head" };
    const retries = this.#retries();
    if (retries !== undefined && retries + plan.runs.length > plan.maxReruns)
      return { status: "refused", reason: "rerun-limit" };
    return stale ||
      this.#invalid ||
      (this.#head?.pipeline !== Number(plan.runs[0]?.runId) && this.#head !== undefined)
      ? { status: "refused", reason: "run-changed" }
      : unavailable;
  }
}
