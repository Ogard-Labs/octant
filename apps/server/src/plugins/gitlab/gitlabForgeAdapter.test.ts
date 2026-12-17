import { describe, expect, it, vi } from "vitest";
import {
  decodeForgeHost,
  decodeForgeKind,
  decodeForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import type { ForgeChangeRequestResult, ForgeListResult } from "@octant/plugin-api/forge";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-api/integration";
import { createForgeHostPort, type ForgeRequestCredential } from "../../forges/forgeHostPort";
import { GITLAB_GRAPHQL_READS } from "../../forges/gitlabSignIn";
import { gitlabForgeAdapter } from "./gitlabForgeAdapter";

const signal = new AbortController().signal;
const host = decodeForgeHost("code.acme.io");
const path = "acme/platform/app";
const encoded = encodeURIComponent(path);
const repository = {
  forge: decodeForgeKind("gitlab"),
  host,
  path: decodeForgeRepositoryPath(path),
};
const TOKEN = `glpat-${"Zq9Xw8Vt".repeat(4)}`;

const credential: ForgeRequestCredential = {
  origin: "https://code.acme.io",
  prefix: "",
  apiPaths: ["/api/v4/", "/api/graphql"],
  graphqlReads: GITLAB_GRAPHQL_READS,
  authorization: () => `Bearer ${TOKEN}`,
  renew: async () => false,
  release: () => undefined,
};

type Route = (request: Request, body: string) => Response | Promise<Response>;

/**
 * A GitLab that answers `routes` by method and path (search included), and
 * 404 for everything else. Requests go through the real read port, so a call
 * that names another project or writes is refused before it gets here.
 */
function gitlab(routes: Readonly<Record<string, Route>>) {
  const fetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    const body = request.method === "POST" ? await request.text() : "";
    const route =
      routes[`${request.method} ${url.pathname}${url.search}`] ??
      routes[`${request.method} ${url.pathname}`];
    return route === undefined ? new Response(null, { status: 404 }) : route(request, body);
  });
  const port = () =>
    createForgeHostPort({
      host,
      effective: () => true,
      fetch,
      credential,
      readScope: { repositoryPath: path },
    }).port;
  return { fetch, port };
}

const listed = (iid: number, overrides: Record<string, unknown> = {}) => ({
  id: 9000 + iid,
  iid,
  web_url: `https://code.acme.io/${path}/-/merge_requests/${iid}`,
  title: `Change ${iid}`,
  state: "opened",
  draft: false,
  author: { username: "ada" },
  target_branch: "main",
  source_branch: `change-${iid}`,
  sha: "a".repeat(40),
  source_project_id: 7,
  target_project_id: 7,
  updated_at: "2026-12-16T10:00:00.000Z",
  detailed_merge_status: "mergeable",
  has_conflicts: false,
  reviewers: [],
  ...overrides,
});

const graphqlNode = (iid: number, overrides: Record<string, unknown> = {}) => ({
  iid: String(iid),
  headPipeline: { status: "SUCCESS" },
  approvedBy: { nodes: [] },
  reviewers: { nodes: [] },
  ...overrides,
});

const listRoute = `GET /api/v4/projects/${encoded}/merge_requests`;

async function list(port: ReturnType<ReturnType<typeof gitlab>["port"]>, limit = 50) {
  return gitlabForgeAdapter().listChangeRequests(
    { repository, state: "open", limit },
    port,
    signal,
  );
}

function rows(result: ForgeListResult) {
  return result.status === "listed" ? result.changeRequests : [];
}

describe("GitLab adapter, merge request lists", () => {
  it("a GitLab merge request lists with its pipeline state and review decision", async () => {
    const graphqlBodies: unknown[] = [];
    const { fetch, port } = gitlab({
      [listRoute]: () =>
        Response.json([
          listed(12, { reviewers: [{ username: "grace" }, { username: "Grace" }] }),
          listed(13, { detailed_merge_status: "not_approved" }),
          listed(14, { has_conflicts: true, detailed_merge_status: "mergeable" }),
          listed(15, { detailed_merge_status: "conflict" }),
        ]),
      "POST /api/graphql": (_request, body) => {
        graphqlBodies.push(JSON.parse(body));
        return Response.json({
          data: {
            project: {
              mergeRequests: {
                nodes: [
                  graphqlNode(12, {
                    approvedBy: { nodes: [{ username: "grace" }] },
                    reviewers: {
                      nodes: [
                        {
                          username: "grace",
                          mergeRequestInteraction: { reviewState: "REVIEWED" },
                        },
                      ],
                    },
                  }),
                  graphqlNode(13, {
                    headPipeline: { status: "FAILED" },
                    approvedBy: { nodes: [{ username: "grace" }] },
                    reviewers: {
                      nodes: [
                        {
                          username: "lin",
                          mergeRequestInteraction: { reviewState: "REQUESTED_CHANGES" },
                        },
                      ],
                    },
                  }),
                  graphqlNode(14, {
                    headPipeline: { status: "RUNNING" },
                    reviewers: {
                      nodes: [
                        { username: "lin", mergeRequestInteraction: { reviewState: "UNREVIEWED" } },
                      ],
                    },
                  }),
                  graphqlNode(15, { headPipeline: { status: "SKIPPED" } }),
                ],
              },
            },
          },
        });
      },
    });
    const result = await list(port());
    expect(result.status).toBe("listed");
    expect(
      rows(result).map(({ number, checks, review, mergeability }) => ({
        number,
        checks,
        review,
        mergeability,
      })),
    ).toEqual([
      { number: 12, checks: "passing", review: "approved", mergeability: "mergeable" },
      { number: 13, checks: "failing", review: "changes-requested", mergeability: "mergeable" },
      { number: 14, checks: "pending", review: "pending", mergeability: "conflicting" },
      { number: 15, checks: undefined, review: "none", mergeability: "conflicting" },
    ]);
    // The host, not the adapter, folds logins that differ only in case.
    expect(rows(result)[0]?.reviewRequestedFrom).toEqual(["grace", "Grace"]);

    const [listCall, graphqlCall] = fetch.mock.calls.map(([request]) => request);
    expect(listCall?.url).toBe(
      `https://code.acme.io/api/v4/projects/${encoded}/merge_requests?state=opened&order_by=updated_at&per_page=50`,
    );
    expect(graphqlCall?.url).toBe("https://code.acme.io/api/graphql");
    expect(graphqlCall?.method).toBe("POST");
    for (const request of [listCall, graphqlCall]) {
      expect(request?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      expect(request?.headers.has(INTEGRATION_CREDENTIAL_REF_HEADER)).toBe(false);
    }
    expect(graphqlBodies).toEqual([
      {
        query: expect.stringContaining("mergeRequests(iids: $iids"),
        variables: { fullPath: path, iids: ["12", "13", "14", "15"] },
      },
    ]);
  });

  it("a merge status that may hide a conflict, or one GitLab adds later, reads as unknown", async () => {
    const { port } = gitlab({
      [listRoute]: () =>
        Response.json([
          listed(1, { detailed_merge_status: "broken_status" }),
          listed(2, { detailed_merge_status: "need_rebase" }),
          listed(3, { detailed_merge_status: "checking" }),
          listed(4, { detailed_merge_status: "a_status_from_next_year" }),
          listed(5, { detailed_merge_status: undefined }),
          listed(6, { detailed_merge_status: "ci_still_running" }),
        ]),
    });
    expect(rows(await list(port())).map((row) => [row.number, row.mergeability])).toEqual([
      [1, "conflicting"],
      [2, "unknown"],
      [3, "unknown"],
      [4, "unknown"],
      [5, "unknown"],
      [6, "mergeable"],
    ]);
  });

  it("a GraphQL answer with errors leaves pipeline and review unknown", async () => {
    for (const answer of [
      () =>
        Response.json({
          data: { project: { mergeRequests: { nodes: [graphqlNode(12)] } } },
          errors: [{ message: "Query has complexity of 300, which exceeds max complexity of 250" }],
        }),
      () => new Response(null, { status: 500 }),
      () => new Response(null, { status: 429, headers: { "retry-after": "30" } }),
      () => new Response("not json"),
    ]) {
      const { port } = gitlab({
        [listRoute]: () => Response.json([listed(12)]),
        "POST /api/graphql": answer,
      });
      const result = await list(port());
      expect(result.status).toBe("listed");
      expect(rows(result)).toHaveLength(1);
      expect(rows(result)[0]?.checks).toBeUndefined();
      expect(rows(result)[0]?.review).toBeUndefined();
    }
  });

  it("a reviewers or approvers list GitLab withholds leaves the review unknown, while an empty one reads as none", async () => {
    const { port } = gitlab({
      [listRoute]: () => Response.json([listed(1, { reviewers: null }), listed(2), listed(3)]),
      "POST /api/graphql": () =>
        Response.json({
          data: {
            project: {
              mergeRequests: {
                nodes: [
                  graphqlNode(1, { reviewers: null }),
                  graphqlNode(2, { approvedBy: null }),
                  graphqlNode(3),
                ],
              },
            },
          },
        }),
    });
    const listedRows = rows(await list(port()));
    expect(listedRows.map((row) => [row.number, row.review, row.checks])).toEqual([
      [1, undefined, "passing"],
      [2, undefined, "passing"],
      [3, "none", "passing"],
    ]);
    expect(listedRows[0]).not.toHaveProperty("reviewRequestedFrom");
  });

  it("merge requests beyond one GraphQL batch are read in batches of twenty", async () => {
    const batches: string[][] = [];
    const { port } = gitlab({
      [listRoute]: () =>
        Response.json(Array.from({ length: 45 }, (_unused, index) => listed(index + 1))),
      "POST /api/graphql": (_request, body) => {
        const iids = (JSON.parse(body) as { variables: { iids: string[] } }).variables.iids;
        batches.push(iids);
        return Response.json({
          data: {
            project: { mergeRequests: { nodes: iids.map((iid) => graphqlNode(Number(iid))) } },
          },
        });
      },
    });
    const result = await list(port());
    expect(batches.map((batch) => batch.length)).toEqual([20, 20, 5]);
    expect(rows(result).every((row) => row.checks === "passing")).toBe(true);
  });

  it("a list asked for more than GitLab's page reads the next page, and only while GitLab says there is one", async () => {
    const pageOf = (first: number, count: number, next: string) =>
      Response.json(
        Array.from({ length: count }, (_unused, index) => listed(first + index)),
        { headers: { "x-next-page": next } },
      );
    const { fetch, port } = gitlab({
      [`${listRoute}?state=opened&order_by=updated_at&per_page=100`]: () => pageOf(1, 100, "2"),
      [`${listRoute}?state=opened&order_by=updated_at&per_page=100&page=2`]: () =>
        pageOf(101, 100, "3"),
      "POST /api/graphql": () =>
        Response.json({ data: { project: { mergeRequests: { nodes: [] } } } }),
    });
    const result = await list(port(), 101);
    expect(rows(result).map((row) => row.number)).toEqual(
      Array.from({ length: 101 }, (_unused, index) => index + 1),
    );
    const listCalls = fetch.mock.calls.filter(([request]) => request.method === "GET");
    expect(listCalls).toHaveLength(2);

    const short = gitlab({
      [`${listRoute}?state=opened&order_by=updated_at&per_page=100`]: () => pageOf(1, 40, ""),
      "POST /api/graphql": () =>
        Response.json({ data: { project: { mergeRequests: { nodes: [] } } } }),
    });
    expect(rows(await list(short.port(), 101))).toHaveLength(40);
    expect(short.fetch.mock.calls.filter(([request]) => request.method === "GET")).toHaveLength(1);
  });

  it("a rate-limited list says when to try again", async () => {
    const { port } = gitlab({
      [listRoute]: () => new Response(null, { status: 429, headers: { "retry-after": "60" } }),
    });
    await expect(list(port())).resolves.toEqual({
      status: "unavailable",
      reason: "rate-limited",
      retryAfterSeconds: 60,
    });
  });
});

const detailRoute = `GET /api/v4/projects/${encoded}/merge_requests/12`;
const single = (overrides: Record<string, unknown> = {}) => ({
  ...listed(12),
  description: "Adds search.",
  head_pipeline: { id: 501, status: "failed", project_id: 7 },
  diff_refs: { base_sha: "b".repeat(40), head_sha: "a".repeat(40), start_sha: "b".repeat(40) },
  ...overrides,
});

const fileDiff = (name: string, lines: number) => ({
  old_path: name,
  new_path: name,
  a_mode: "100644",
  b_mode: "100644",
  new_file: false,
  renamed_file: false,
  deleted_file: false,
  diff: `@@ -1,${lines} +1,${lines} @@\n${Array.from({ length: lines }, (_unused, line) => `+line ${line}`).join("\n")}\n`,
});

interface PagedPipeline {
  readonly restCalls?: string[];
  /** A job page GitLab refuses. */
  readonly failingPage?: number;
  /** The pipeline's trigger jobs, as GitLab lists them, retried attempts included. */
  readonly bridges?: ReadonlyArray<Record<string, unknown>>;
  /** Whether GitLab refuses the trigger jobs' page. */
  readonly bridgesFail?: boolean;
  /** The pipeline GraphQL names as the head, when it differs from REST's 501. */
  readonly graphqlPipelineId?: string;
}

/**
 * A merge request whose pipeline 501 has `count` jobs, of which `job-120`
 * fails unless `failingJob` names another: GraphQL answers its first hundred
 * and names another page, REST answers every job page and the trigger jobs.
 */
function pagedPipeline(
  count: number,
  {
    restCalls = [],
    failingPage,
    bridges = [],
    bridgesFail = false,
    graphqlPipelineId = "gid://gitlab/Ci::Pipeline/501",
  }: PagedPipeline = {},
  failingJob = 120,
) {
  const job = (index: number) => ({
    name: `job-${index}`,
    status: index === failingJob ? "failed" : "success",
    allow_failure: false,
    web_url: `https://code.acme.io/${path}/-/jobs/${index}`,
  });
  const pages = Math.ceil(count / 100);
  const logged = (request: Request) => {
    const url = new URL(request.url);
    restCalls.push(`${url.pathname}${url.search}`);
    return url;
  };
  return gitlab({
    [detailRoute]: () => Response.json(single()),
    "POST /api/graphql": () =>
      Response.json({
        data: {
          project: {
            mergeRequest: {
              approvedBy: { nodes: [] },
              reviewers: { nodes: [] },
              headPipeline: {
                id: graphqlPipelineId,
                status: "FAILED",
                jobs: {
                  pageInfo: { hasNextPage: true },
                  nodes: Array.from({ length: 100 }, (_unused, index) => ({
                    name: `job-${index + 1}`,
                    status: "SUCCESS",
                    allowFailure: false,
                  })),
                },
              },
            },
          },
        },
      }),
    [`GET /api/v4/projects/${encoded}/pipelines/501/jobs`]: (request) => {
      const page = Number(logged(request).searchParams.get("page"));
      if (page === failingPage) return new Response(null, { status: 500 });
      const first = (page - 1) * 100 + 1;
      return Response.json(
        Array.from({ length: Math.max(0, Math.min(100, count - first + 1)) }, (_unused, index) =>
          job(first + index),
        ),
        { headers: { "x-next-page": page < pages ? String(page + 1) : "" } },
      );
    },
    [`GET /api/v4/projects/${encoded}/pipelines/501/trigger_jobs`]: (request) => {
      logged(request);
      return bridgesFail
        ? new Response(null, { status: 500 })
        : Response.json(bridges, { headers: { "x-next-page": "" } });
    },
  });
}

async function read(
  port: ReturnType<ReturnType<typeof gitlab>["port"]>,
  maxDiffBytes = 1_000_000,
): Promise<ForgeChangeRequestResult> {
  return gitlabForgeAdapter().readChangeRequest(
    {
      repository,
      changeRequest: { number: 12 },
      sections: ["description", "commits", "files", "diff", "checks", "reviews", "threads"],
      maxDiffBytes,
    },
    port,
    signal,
  );
}

describe("GitLab adapter, one merge request", () => {
  it("a merge request opens with its description, diff, files, commits, discussions and pipeline jobs", async () => {
    const graphqlBodies: Array<{ readonly query: string; readonly variables: unknown }> = [];
    const { fetch, port } = gitlab({
      [detailRoute]: () => Response.json(single()),
      [`GET /api/v4/projects/${encoded}/merge_requests/12/commits`]: () =>
        Response.json([
          { id: "c".repeat(40), title: "Second" },
          { id: "d".repeat(40), title: "First" },
        ]),
      [`GET /api/v4/projects/${encoded}/merge_requests/12/diffs`]: () =>
        Response.json([
          fileDiff("src/search.ts", 2),
          { ...fileDiff("src/new.ts", 1), old_path: "src/new.ts", new_file: true, a_mode: "0" },
        ]),
      [`GET /api/v4/projects/${encoded}/merge_requests/12/discussions`]: () =>
        Response.json([
          {
            id: "d1",
            notes: [
              {
                body: "Why this index?",
                system: false,
                resolvable: true,
                resolved: false,
                author: { username: "grace" },
                position: { new_path: "src/search.ts", head_sha: "a".repeat(40) },
              },
              {
                body: "Speed.",
                system: false,
                resolvable: true,
                resolved: false,
                author: { username: "ada" },
              },
            ],
          },
          {
            id: "d2",
            notes: [{ body: "added 1 commit", system: true, author: { username: "ada" } }],
          },
          {
            id: "d3",
            notes: [
              {
                body: "Old note",
                system: false,
                resolvable: true,
                resolved: true,
                author: { username: "lin" },
                position: { new_path: "src/old.ts", head_sha: "e".repeat(40) },
              },
            ],
          },
        ]),
      "POST /api/graphql": (_request, body) => {
        graphqlBodies.push(JSON.parse(body));
        return Response.json({
          data: {
            project: {
              mergeRequest: {
                approvedBy: { nodes: [] },
                reviewers: {
                  nodes: [
                    { username: "grace", mergeRequestInteraction: { reviewState: "UNREVIEWED" } },
                  ],
                },
                headPipeline: {
                  status: "FAILED",
                  jobs: {
                    pageInfo: { hasNextPage: false },
                    nodes: [
                      {
                        name: "test",
                        status: "FAILED",
                        allowFailure: false,
                        webPath: `/${path}/-/jobs/1`,
                      },
                      {
                        name: "lint",
                        status: "FAILED",
                        allowFailure: true,
                        webPath: `/${path}/-/jobs/2`,
                      },
                      { name: "deploy", status: "MANUAL", allowFailure: false },
                      { name: "build", status: "SUCCESS", allowFailure: false },
                      { name: "docs", status: "CANCELED", allowFailure: false },
                      { name: "pages", status: "SKIPPED", allowFailure: false },
                      { name: "e2e", status: "RUNNING", allowFailure: false },
                    ],
                  },
                },
              },
            },
          },
        });
      },
    });
    const result = await read(port());
    if (result.status !== "read") throw new Error(`not read: ${JSON.stringify(result)}`);
    expect(result.changeRequest).toMatchObject({
      number: 12,
      url: `https://code.acme.io/${path}/-/merge_requests/12`,
      checks: "failing",
      review: "pending",
      mergeability: "mergeable",
    });
    expect(result.body).toBe("Adds search.");
    expect(result.commits).toEqual([
      { sha: "d".repeat(40), title: "First" },
      { sha: "c".repeat(40), title: "Second" },
    ]);
    expect(result.files).toEqual([{ path: "src/search.ts" }, { path: "src/new.ts" }]);
    expect(result.diff?.truncated).toBe(false);
    expect(result.diff?.text).toBe(
      [
        "diff --git a/src/search.ts b/src/search.ts",
        "--- a/src/search.ts",
        "+++ b/src/search.ts",
        "@@ -1,2 +1,2 @@",
        "+line 0",
        "+line 1",
        "diff --git a/src/new.ts b/src/new.ts",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/src/new.ts",
        "@@ -1,1 +1,1 @@",
        "+line 0",
        "",
      ].join("\n"),
    );
    expect(result.threads).toEqual([
      {
        id: "d1",
        resolved: false,
        outdated: false,
        path: "src/search.ts",
        author: "grace",
        excerpt: "Why this index?",
      },
      {
        id: "d3",
        resolved: true,
        outdated: true,
        path: "src/old.ts",
        author: "lin",
        excerpt: "Old note",
      },
    ]);
    expect(result.checks).toEqual([
      {
        name: "test",
        kind: "job",
        state: "failed",
        required: true,
        url: `https://code.acme.io/${path}/-/jobs/1`,
      },
      {
        name: "lint",
        kind: "job",
        state: "failed",
        required: false,
        url: `https://code.acme.io/${path}/-/jobs/2`,
      },
      { name: "deploy", kind: "job", state: "awaiting-approval", required: true },
      { name: "build", kind: "job", state: "passed", required: true },
      { name: "docs", kind: "job", state: "cancelled", required: true },
      { name: "pages", kind: "job", state: "skipped", required: true },
      { name: "e2e", kind: "job", state: "pending", required: true },
    ]);
    expect(result.reviewDecision).toBe("pending");
    expect(graphqlBodies).toEqual([
      {
        query: expect.stringContaining("jobs(retried: false"),
        variables: { fullPath: path, iid: "12" },
      },
    ]);
    // Every call names the project's own path on its own host.
    for (const [request] of fetch.mock.calls) {
      const url = new URL(request.url);
      expect(url.host).toBe("code.acme.io");
      expect(
        url.pathname === "/api/graphql" ||
          url.pathname.startsWith(`/api/v4/projects/${encoded}/merge_requests/12`),
        url.pathname,
      ).toBe(true);
    }
  });

  it("a diff over the byte limit is cut and marked truncated", async () => {
    const diffs = [fileDiff("a.ts", 50), fileDiff("b.ts", 50)];
    const { port } = gitlab({
      [detailRoute]: () => Response.json(single()),
      [`GET /api/v4/projects/${encoded}/merge_requests/12/diffs`]: () => Response.json(diffs),
    });
    const result = await read(port(), 400);
    if (result.status !== "read") throw new Error("not read");
    expect(result.diff?.truncated).toBe(true);
    expect(new TextEncoder().encode(result.diff?.text).byteLength).toBeLessThanOrEqual(400);
    expect(result.diff?.text.startsWith("diff --git a/a.ts b/a.ts\n")).toBe(true);
    expect(result.diff?.text.endsWith("\n")).toBe(true);

    for (const marked of [
      { collapsed: true, diff: "" },
      { too_large: true, diff: "" },
    ]) {
      const flagged = gitlab({
        [detailRoute]: () => Response.json(single()),
        [`GET /api/v4/projects/${encoded}/merge_requests/12/diffs`]: () =>
          Response.json([fileDiff("a.ts", 1), { ...fileDiff("big.bin", 1), ...marked }]),
      });
      const flaggedResult = await read(flagged.port());
      expect(flaggedResult.status === "read" && flaggedResult.diff?.truncated).toBe(true);
    }

    const paged = gitlab({
      [detailRoute]: () => Response.json(single()),
      [`GET /api/v4/projects/${encoded}/merge_requests/12/diffs`]: () =>
        Response.json([fileDiff("a.ts", 1)], { headers: { "x-next-page": "2" } }),
    });
    const pagedResult = await read(paged.port());
    expect(pagedResult.status === "read" && pagedResult.diff?.truncated).toBe(true);
  });

  it("a pipeline in a fork is reported from the merge request's own status and no call names the fork", async () => {
    const graphqlQueries: string[] = [];
    const { fetch, port } = gitlab({
      [detailRoute]: () =>
        Response.json(
          single({
            source_project_id: 99,
            head_pipeline: { id: 777, status: "running", project_id: 99 },
          }),
        ),
      "POST /api/graphql": (_request, body) => {
        graphqlQueries.push((JSON.parse(body) as { query: string }).query);
        return Response.json({
          data: {
            project: {
              mergeRequest: {
                approvedBy: { nodes: [{ username: "grace" }] },
                reviewers: { nodes: [] },
              },
            },
          },
        });
      },
    });
    const result = await read(port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toEqual([
      { name: "Pipeline", kind: "run", state: "pending", required: true },
    ]);
    expect(result.reviewDecision).toBe("approved");
    expect(result.changeRequest.crossRepository).toBe(true);
    expect(graphqlQueries.every((query) => !query.includes("jobs"))).toBe(true);
    for (const [request] of fetch.mock.calls) {
      expect(request.url).not.toContain("99");
      expect(request.url).not.toContain("777");
    }
  });

  it("a reviewers or approvers list GitLab withholds leaves the detail's review unknown, while an empty one reads as none", async () => {
    for (const [withheld, decision] of [
      [{ reviewers: null }, undefined],
      [{ approvedBy: null }, undefined],
      [{}, "none"],
    ] as const) {
      const { port } = gitlab({
        [detailRoute]: () => Response.json(single({ reviewers: null })),
        "POST /api/graphql": () =>
          Response.json({
            data: {
              project: {
                mergeRequest: {
                  approvedBy: { nodes: [] },
                  reviewers: { nodes: [] },
                  headPipeline: {
                    status: "SUCCESS",
                    jobs: { pageInfo: { hasNextPage: false }, nodes: [] },
                  },
                  ...withheld,
                },
              },
            },
          }),
      });
      const result = await read(port());
      if (result.status !== "read") throw new Error("not read");
      expect(result.reviewDecision).toBe(decision);
      expect(result.changeRequest.review).toBe(decision);
      expect(result.changeRequest).not.toHaveProperty("reviewRequestedFrom");
      expect(result.checks).toEqual([]);
    }
  });

  it("a pipeline with more jobs than one GraphQL page reads them all, so a failing job on a later page fails the checks", async () => {
    const restCalls: string[] = [];
    const { port } = pagedPipeline(150, { restCalls });
    const result = await read(port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toHaveLength(150);
    expect(result.checks?.filter((check) => check.state === "failed")).toEqual([
      {
        name: "job-120",
        kind: "job",
        state: "failed",
        required: true,
        url: `https://code.acme.io/${path}/-/jobs/120`,
      },
    ]);
    expect(result.checks?.find((check) => check.name === "job-3")).toEqual({
      name: "job-3",
      kind: "job",
      state: "passed",
      required: true,
      url: `https://code.acme.io/${path}/-/jobs/3`,
    });
    expect(restCalls).toEqual([
      `/api/v4/projects/${encoded}/pipelines/501/jobs?per_page=100&page=1`,
      `/api/v4/projects/${encoded}/pipelines/501/jobs?per_page=100&page=2`,
      `/api/v4/projects/${encoded}/pipelines/501/trigger_jobs?per_page=100&page=1`,
    ]);
  });

  it("a failed trigger job in a pipeline read through REST fails the checks under its own name", async () => {
    const restCalls: string[] = [];
    const { port } = pagedPipeline(
      150,
      {
        restCalls,
        bridges: [
          {
            id: 7001,
            name: "deploy-downstream",
            status: "failed",
            allow_failure: false,
            web_url: `https://code.acme.io/${path}/-/jobs/7001`,
          },
        ],
      },
      0,
    );
    const result = await read(port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toHaveLength(151);
    expect(result.checks?.filter((check) => check.state === "failed")).toEqual([
      {
        name: "deploy-downstream",
        kind: "job",
        state: "failed",
        required: true,
        url: `https://code.acme.io/${path}/-/jobs/7001`,
      },
    ]);
  });

  it("a trigger job retried after it failed counts once, as its latest attempt", async () => {
    const bridge = (id: number, status: string) => ({
      id,
      name: "deploy-downstream",
      status,
      allow_failure: false,
    });
    const { port } = pagedPipeline(
      150,
      { bridges: [bridge(7002, "success"), bridge(7001, "failed")] },
      0,
    );
    const result = await read(port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toHaveLength(151);
    expect(result.checks?.filter((check) => check.name === "deploy-downstream")).toEqual([
      { name: "deploy-downstream", kind: "job", state: "passed", required: true },
    ]);
    expect(result.checks?.some((check) => check.state === "failed")).toBe(false);
  });

  it("a pipeline whose trigger jobs cannot be read leaves the checks unread", async () => {
    const result = await read(pagedPipeline(150, { bridgesFail: true }).port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toBeUndefined();
    expect(result.reviewDecision).toBe("none");
  });

  it("a GraphQL head pipeline newer than the merge request's read leaves the checks unread without reading its jobs", async () => {
    const restCalls: string[] = [];
    const { port } = pagedPipeline(150, {
      restCalls,
      graphqlPipelineId: "gid://gitlab/Ci::Pipeline/502",
    });
    const result = await read(port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toBeUndefined();
    expect(restCalls).toEqual([]);
  });

  it("a pipeline with more jobs and trigger jobs than a review carries, or a job page that fails, leaves the checks unread", async () => {
    const tooMany = await read(pagedPipeline(600).port());
    if (tooMany.status !== "read") throw new Error("not read");
    expect(tooMany.checks).toBeUndefined();
    expect(tooMany.reviewDecision).toBe("none");

    const bridges = Array.from({ length: 51 }, (_unused, index) => ({
      id: 8000 + index,
      name: `trigger-${index}`,
      status: "success",
    }));
    const withTriggers = await read(pagedPipeline(450, { bridges }).port());
    if (withTriggers.status !== "read") throw new Error("not read");
    expect(withTriggers.checks).toBeUndefined();

    const failed = await read(pagedPipeline(150, { failingPage: 2 }).port());
    if (failed.status !== "read") throw new Error("not read");
    expect(failed.checks).toBeUndefined();
  });

  it("a GraphQL answer with errors leaves the detail's checks and review decision unread", async () => {
    const { port } = gitlab({
      [detailRoute]: () => Response.json(single()),
      "POST /api/graphql": () =>
        Response.json({
          data: null,
          errors: [{ message: "Field 'jobs' doesn't accept argument" }],
        }),
    });
    const result = await read(port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toBeUndefined();
    expect(result.reviewDecision).toBeUndefined();
    expect(result.body).toBe("Adds search.");
  });

  it("a merge request GitLab refuses or rate-limits answers unavailable with its reason", async () => {
    for (const [status, reason, retry] of [
      [401, "signed-out", undefined],
      [403, "forbidden", undefined],
      [404, "not-found", undefined],
      [429, "rate-limited", 45],
    ] as const) {
      const { port } = gitlab({
        [detailRoute]: () =>
          new Response(null, {
            status,
            headers: retry === undefined ? {} : { "retry-after": String(retry) },
          }),
      });
      await expect(read(port())).resolves.toEqual({
        status: "unavailable",
        reason,
        ...(retry === undefined ? {} : { retryAfterSeconds: retry }),
      });
    }
  });
});
