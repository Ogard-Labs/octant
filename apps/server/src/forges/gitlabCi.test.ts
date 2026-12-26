import { describe, expect, it, vi } from "vitest";
import type { ForgeAdapter } from "@octant/plugin-host/ports/forge";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-host/ports/integration";
import { gitlabForgeAdapter } from "../plugins/gitlab/gitlabForgeAdapter";
import { holdSecretValue, redactHostSecrets } from "../process/secretRedaction";
import { createForgeRouter } from "./forgeRouter";
import { GITLAB_WRITES } from "./gitlabSignIn";

const target = { host: "gitlab.com", path: "group/team/project", number: 4 };
const signal = new AbortController().signal;
const sha = "a".repeat(40);
const base = `/api/v4/projects/${encodeURIComponent(target.path)}`;
const pipeline = { id: 36, project_id: 7, sha, ref: "topic", status: "failed" };
const mr = {
  id: 104,
  iid: 4,
  title: "Build",
  sha,
  state: "opened",
  source_project_id: 7,
  target_project_id: 7,
  head_pipeline: pipeline,
};
const job = (id: number, name: string, status = "failed") => ({
  id,
  name,
  status,
  pipeline,
  commit: { id: sha },
});
const build = job(32, "build");
const lint = job(33, "lint");
const expected = { expectedPullRequestNodeId: "104" };
const input = { ...expected, maxReruns: 3 };
const logs = { ...expected, tailLines: 2, maxBytes: 32768 };
const token = "opaque-test-credential-57246";

function gitlab(overrides: Partial<ForgeAdapter> = {}) {
  const adapter = { ...gitlabForgeAdapter(), ...overrides };
  const state = {
    mr: { ...mr, head_pipeline: pipeline as typeof pipeline | null },
    pipeline,
    jobs: [build, lint],
    previous: [] as Array<typeof build>,
    trace: "failure" as string | Response,
    size: 7 as number | undefined,
    failure: 0,
    page: 100,
    brokenHistory: false,
    moveAfterHistory: false,
    concurrentRetry: false,
  };
  const writes: string[] = [];
  const traces: string[] = [];
  const renew = vi.fn(async () => true);
  const readSignIns = vi.fn(async () => undefined);
  const signIn = vi.fn(async () => ({
    status: "signed-in" as const,
    credential: {
      origin: "https://gitlab.com",
      prefix: "/team",
      apiPaths: ["/api/v4/"],
      writes: GITLAB_WRITES,
      authorization: () => `Bearer ${token}`,
      renew,
      release: holdSecretValue(token),
    },
  }));
  const fetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    expect(request.headers.get("authorization")).toBe(`Bearer ${token}`);
    const path = url.pathname.slice(`/team${base}`.length);
    if (request.method === "POST") {
      writes.push(`${path}${url.search}${await request.text()}`);
      if (state.failure && path === "/jobs/33/retry")
        return new Response(null, { status: state.failure });
      if (path === "/jobs/32/retry") {
        state.jobs = [job(120, "build", "pending"), lint];
        state.previous.push(build);
        if (state.concurrentRetry) state.previous.push(job(121, "build"));
      }
      return Response.json({ id: 120 }, { status: 201 });
    }
    if (path === "/merge_requests/4") return Response.json(state.mr);
    if (path === "/pipelines/36") return Response.json(state.pipeline);
    if (path === "/pipelines/36/jobs") {
      const history = url.searchParams.get("include_retried") === "true";
      const page = Number(url.searchParams.get("page") ?? 1);
      if (history && state.brokenHistory && page === 2) return new Response(null, { status: 500 });
      if (history && state.moveAfterHistory)
        state.mr = { ...mr, head_pipeline: { ...pipeline, id: 37 } };
      const jobs = history ? [...state.jobs, ...state.previous] : state.jobs;
      return Response.json(jobs.slice((page - 1) * state.page, page * state.page), {
        headers: { "x-next-page": page * state.page < jobs.length ? String(page + 1) : "" },
      });
    }
    for (const item of state.jobs) {
      if (path === `/jobs/${item.id}`)
        return Response.json({ ...item, artifacts: [{ file_type: "trace", size: state.size }] });
      if (path === `/jobs/${item.id}/trace`) {
        traces.push(path + url.search);
        return state.trace instanceof Response ? state.trace : new Response(state.trace);
      }
    }
    return new Response(null, { status: 404 });
  });
  const { forgeWrites: ci } = createForgeRouter({
    github: { claims: () => false },
    adapters: () => [
      { pluginId: "gitlab", adapter, facts: { installed: true, trusted: true, enabled: true } },
    ],
    signIn,
    readSignIns,
    fetch,
  });
  const plan = async (check?: string) => {
    const result = await ci.planCiRerun?.(
      target,
      { ...input, ...(check === undefined ? {} : { check }) },
      signal,
    );
    if (result?.status !== "planned") throw new Error(`No CI plan: ${JSON.stringify(result)}`);
    return result;
  };
  return { state, ci, plan, writes, traces, signIn, readSignIns, renew };
}

describe("GitLab CI through the private forge router", () => {
  it("checks both capabilities before reading a credential", async () => {
    const { ci, signIn, readSignIns } = gitlab({ capabilities: [] });
    expect(await ci.readCiLogs?.(target, logs, signal)).toEqual({ status: "unavailable" });
    expect(await ci.planCiRerun?.(target, input, signal)).toEqual({ status: "unavailable" });
    expect(
      await ci.rerunCi?.(
        target,
        { status: "planned", headSha: sha, runs: [], maxReruns: 3 },
        signal,
      ),
    ).toEqual({ status: "unavailable" });
    const selfManaged = { ...target, host: "code.example.org" };
    expect(await ci.readCiLogs?.(selfManaged, logs, signal)).toEqual({ status: "unavailable" });
    expect(await ci.planCiRerun?.(selfManaged, input, signal)).toEqual({ status: "unavailable" });
    expect(readSignIns).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("withholds an incomplete first line when a trace tail starts inside a value", async () => {
    const { ci, state } = gitlab();
    state.size = 40000;
    state.trace = "sensitive-suffix";
    expect(
      JSON.stringify(await ci.readCiLogs?.(target, { ...logs, check: "lint" }, signal)),
    ).not.toContain("sensitive-suffix");
  });

  it("redacts a bounded trace before the adapter and sanitizes the answer again before releasing the login", async () => {
    const seen: string[] = [];
    const { ci, state, traces } = gitlab({
      readCiLogs: async (request, port, abort) => {
        const read = gitlabForgeAdapter().readCiLogs;
        if (!read) throw new Error("missing logs");
        const result = await read(
          request,
          {
            ...port,
            fetch: async (r) => {
              const response = await port.fetch(r);
              if (r.url.includes("/trace?")) seen.push(await response.clone().text());
              return response;
            },
          },
          abort,
        );
        if (result.status !== "read") return result;
        return {
          ...result,
          logs: result.logs.map((row) =>
            row.status === "log" ? { ...row, log: row.log + " " + token } : row,
          ),
        };
      },
    });
    state.jobs = [build, job(45, "test", "running")];
    state.size = 40000;
    state.trace = `partial\nold\n\x1b[31mfailed\x1b[0m ${token}\nglpat-${"F".repeat(22)} bottom\n`;
    const result = await ci.readCiLogs?.(target, logs, signal);
    expect(traces).toEqual(["/jobs/32/trace?byte_offset=7232&byte_limit=32768"]);
    expect(seen).toHaveLength(1);
    for (const value of [JSON.stringify(seen), JSON.stringify(result)]) {
      expect(value).not.toContain(token);
      expect(value).not.toContain("glpat-");
    }
    expect(result).toMatchObject({
      status: "read",
      headSha: sha,
      running: ["test"],
      logs: [
        {
          check: "build",
          status: "log",
          truncated: true,
          log: expect.stringMatching(/^failed .*\n.*bottom /),
        },
      ],
    });
    expect(redactHostSecrets(token)).toBe(token);
  });

  it("keeps at most five failed log tails with one combined UTF-8 byte budget", async () => {
    const { ci, state, traces } = gitlab();
    state.jobs = Array.from({ length: 6 }, (_, i) => job(60 + i, `job ${i}`));
    state.trace = "😀".repeat(8000) + "end";
    state.size = Buffer.byteLength(state.trace);
    const result = await ci.readCiLogs?.(target, { ...logs, maxBytes: 65536 }, signal);
    expect(traces).toHaveLength(5);
    expect(traces[0]).toContain("byte_offset=0&byte_limit=32768");
    const text =
      result?.status === "read"
        ? result.logs.flatMap((row) => (row.status === "log" ? [row.log] : []))
        : [];
    expect(text).toHaveLength(5);
    expect(text.every((t) => t.endsWith("end") && !t.includes("�"))).toBe(true);
    expect(Buffer.byteLength(text.join(""))).toBeLessThanOrEqual(32768);
  });

  it("never requests a trace without its size or reads through a replacement merge request", async () => {
    const { ci, state, traces } = gitlab();
    state.size = undefined;
    expect(await ci.readCiLogs?.(target, { ...logs, check: "build" }, signal)).toMatchObject({
      status: "read",
      logs: [{ status: "no-log", reason: "unavailable" }],
    });
    state.mr = { ...mr, id: 105 };
    expect(await ci.readCiLogs?.(target, logs, signal)).toEqual({
      status: "refused",
      reason: "pull-request-replaced",
    });
    expect(await ci.planCiRerun?.(target, input, signal)).toEqual({
      status: "refused",
      reason: "pull-request-replaced",
    });
    expect(traces).toEqual([]);
  });

  it("keeps the redacted failure tail when GitLab sends the entire trace in chunks", async () => {
    const { ci, state, traces } = gitlab();
    const chunks = [
      "old output\n" + "x".repeat(50000),
      "y".repeat(26000) + "\nfailed " + token.slice(0, 8),
      token.slice(8) + "\nexit 1\n",
    ];
    state.size = Buffer.byteLength(chunks.join(""));
    state.trace = new Response(
      new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(Buffer.from(chunk));
          controller.close();
        },
      }),
      { headers: { "content-length": String(state.size) } },
    );
    const result = await ci.readCiLogs?.(target, { ...logs, check: "lint", tailLines: 10 }, signal);
    expect(result).toMatchObject({
      status: "read",
      logs: [
        {
          status: "log",
          check: "lint",
          log: expect.stringMatching(/^failed .+\nexit 1$/u),
          truncated: true,
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain(token);
    expect(traces).toEqual([
      `/jobs/33/trace?byte_offset=${state.size - logs.maxBytes}&byte_limit=32768`,
    ]);
  });

  it.each([64, 40000])(
    "cancels a trace exceeding the job's reported %i bytes without exposing partial output",
    async (size) => {
      const { ci, state } = gitlab();
      state.size = size;
      const cancel = vi.fn();
      state.trace = new Response(
        new ReadableStream(
          {
            start(controller) {
              controller.enqueue(Buffer.from("x".repeat(size) + "\npartial failure"));
            },
            pull(controller) {
              controller.close();
            },
            cancel,
          },
          { highWaterMark: 0 },
        ),
      );
      expect(await ci.readCiLogs?.(target, { ...logs, check: "lint" }, signal)).toMatchObject({
        status: "read",
        logs: [{ status: "no-log", reason: "unavailable" }],
      });
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it("withholds a partial first line even when it fills the entire returned tail", async () => {
    const { ci, state, traces } = gitlab();
    state.size = 90000;
    state.trace = "x".repeat(state.size);
    expect(await ci.readCiLogs?.(target, { ...logs, check: "lint" }, signal)).toMatchObject({
      status: "read",
      logs: [{ status: "no-log", reason: "unavailable" }],
    });
    expect(traces).toEqual(["/jobs/33/trace?byte_offset=57232&byte_limit=32768"]);
  });

  it("checks the merge request again after pagination before spending an approval", async () => {
    const { ci, state, plan, writes } = gitlab();
    const approved = await plan("build");
    state.moveAfterHistory = true;
    expect(await ci.rerunCi?.(target, approved, signal)).toEqual({
      status: "refused",
      reason: "run-changed",
    });
    expect(writes).toEqual([]);
  });

  it("reports an empty log read for an open merge request with no pipeline", async () => {
    const { ci, state, traces } = gitlab();
    state.mr.head_pipeline = null;
    expect(await ci.readCiLogs?.(target, logs, signal)).toEqual({
      status: "read",
      headSha: sha,
      logs: [],
      running: [],
    });
    expect(traces).toEqual([]);
  });

  it("refuses an old head, a fork, a train and a pipeline still running", async () => {
    const { ci, state } = gitlab();
    for (const row of [
      { ...mr, sha: "b".repeat(40) },
      { ...mr, source_project_id: 2 },
      { ...mr, head_pipeline: { ...pipeline, ref: "refs/merge-requests/4/train" } },
    ]) {
      state.mr = row;
      expect(await ci.planCiRerun?.(target, input, signal)).toEqual({
        status: "refused",
        reason: "superseded-head",
      });
    }
    state.mr = mr;
    state.pipeline = { ...pipeline, status: "running" };
    expect(await ci.planCiRerun?.(target, input, signal)).toEqual({
      status: "refused",
      reason: "still-running",
    });
  });

  it("counts retries across all jobs and refuses an over-budget plan or incomplete history", async () => {
    const { ci, state, plan } = gitlab();
    state.page = 1;
    state.previous = [job(28, "lint"), job(27, "lint")];
    expect(await ci.planCiRerun?.(target, { ...input, maxReruns: 50 }, signal)).toEqual({
      status: "refused",
      reason: "rerun-limit",
    });
    expect(await plan("build")).toMatchObject({
      pullRequestNodeId: "104",
      maxReruns: 3,
      headSha: sha,
      runs: [{ runId: "36", jobId: "32", checks: ["build"], attempt: 3 }],
    });
    state.brokenHistory = true;
    expect(await ci.planCiRerun?.(target, { ...input, check: "build" }, signal)).toEqual({
      status: "unavailable",
    });
    state.brokenHistory = false;
    state.previous = [build];
    expect(await ci.planCiRerun?.(target, input, signal)).toEqual({ status: "unavailable" });
  });

  it("binds every approval to the original merge request, pipeline, failed jobs, names and retry count", async () => {
    const { ci, state, plan, writes } = gitlab();
    const approved = await plan("build");
    for (const changes of [
      { mr: { ...mr, id: 105 } },
      { mr: { ...mr, head_pipeline: { ...pipeline, id: 37 } } },
      { mr: { ...mr, sha: "c".repeat(40) } },
      { mr: { ...mr, state: "closed" } },
      { pipeline: { ...pipeline, project_id: 33 } },
      { pipeline: { ...pipeline, ref: "refs/merge-requests/4/train" } },
      { jobs: [job(32, "renamed")] },
      { jobs: [job(32, "build", "success")] },
      { jobs: [job(40, "build")] },
      { previous: [job(12, "lint")] },
    ]) {
      Object.assign(state, { mr, pipeline, jobs: [build, lint], previous: [] }, changes);
      expect(await ci.rerunCi?.(target, approved, signal)).toMatchObject({ status: "refused" });
    }
    expect(writes).toEqual([]);
  });

  it("serializes duplicate approvals and never retries the pipeline or any other job", async () => {
    const { ci, plan, writes } = gitlab();
    const approved = await plan("lint");
    const results = await Promise.all([
      ci.rerunCi?.(target, approved, signal),
      ci.rerunCi?.(target, approved, signal),
    ]);
    expect(results).toContainEqual({ status: "rerun", checks: ["lint"] });
    expect(results).toContainEqual(expect.objectContaining({ status: "refused" }));
    expect(writes).toEqual(["/jobs/33/retry"]);
  });

  it("stops when another retry consumes the final pipeline allowance between approved jobs", async () => {
    const { ci, state, plan, writes } = gitlab();
    state.previous = [job(30, "build")];
    state.concurrentRetry = true;
    expect(await ci.rerunCi?.(target, await plan(), signal)).toEqual({
      status: "failed",
      rerun: ["build"],
    });
    expect(writes).toEqual(["/jobs/32/retry"]);
  });

  it("reports only the jobs already retried and never renews a refused retry", async () => {
    const { ci, state, plan, writes, renew } = gitlab();
    state.failure = 401;
    expect(await ci.rerunCi?.(target, await plan(), signal)).toEqual({
      status: "failed",
      rerun: ["build"],
    });
    expect(writes).toEqual(["/jobs/32/retry", "/jobs/33/retry"]);
    expect(renew).not.toHaveBeenCalled();
  });

  it("refuses a plugin's unverified retry and rejects inputs, queries, pipeline retries, extra jobs and duplicates after revalidation", async () => {
    const rejected: string[] = [];
    const { ci, plan, writes } = gitlab({
      rerunCi: async (request, port, abort) => {
        const headers = new Headers({ "content-type": "application/json" });
        if (port.signIn) headers.set(INTEGRATION_CREDENTIAL_REF_HEADER, port.signIn);
        const post = async (path: string, body?: string) => {
          try {
            await port.fetch(
              new Request(`https://gitlab.com${base}${path}`, {
                method: "POST",
                headers,
                ...(body === undefined ? {} : { body }),
              }),
            );
          } catch {
            rejected.push(path);
          }
        };
        await post("/jobs/32/retry");
        const run = gitlabForgeAdapter().rerunCi;
        if (!run) throw new Error("missing rerun");
        const result = await run(
          request,
          {
            ...port,
            fetch: async (r) => {
              if (r.method === "POST") {
                await post("/jobs/32/retry", '{"inputs":{"ship":true}}');
                await post("/jobs/32/retry?inputs=1");
                await post("/pipelines/36/retry");
                await post("/jobs/33/retry");
              }
              return port.fetch(r);
            },
          },
          abort,
        );
        await post("/jobs/32/retry");
        return result;
      },
    });
    expect(await ci.rerunCi?.(target, await plan("build"), signal)).toEqual({
      status: "rerun",
      checks: ["build"],
    });
    expect(rejected).toHaveLength(6);
    expect(writes).toEqual(["/jobs/32/retry"]);
  });
});
