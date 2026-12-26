import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  decodeForgeHost,
  decodeForgeKind,
  decodeForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import type {
  ForgeChangeRequestResult,
  ForgeListResult,
  ForgeReviewRequest,
  ForgeWriteResult,
} from "@octant/plugin-host/ports/forge";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-host/ports/integration";
import { forgeAdapterDeclarationProblems } from "@octant/plugin-host/forges";
import {
  createForgeHostPort,
  type ForgeRequestCredential,
  type ForgeWriteReach,
} from "../../forges/forgeHostPort";
import { GITLAB_GRAPHQL_READS, GITLAB_WRITES } from "../../forges/gitlabSignIn";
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
  const forRoutine = (iid: number, overrides: Record<string, unknown> = {}) =>
    listed(iid, {
      created_at: "2026-12-15T10:00:00Z",
      labels: ["urgent"],
      description: "Details",
      ...overrides,
    });
  const newest = {
    repository,
    state: "all",
    order: "created",
    withBody: true,
    limit: 256,
  } as const;

  it("lists the newest 256 across all states with descriptions and without enriching them", async () => {
    const { port, fetch } = gitlab({
      [listRoute]: (request) => {
        const page = Number(new URL(request.url).searchParams.get("page") ?? 1);
        return Response.json(
          Array.from({ length: 100 }, (_, index) =>
            forRoutine(
              401 - 100 * page - index,
              index === 1 ? { state: "closed", description: null } : {},
            ),
          ),
          {
            headers: {
              "x-page": String(page),
              "x-next-page": page < 3 ? String(page + 1) : "",
              "x-total": "300",
            },
          },
        );
      },
    });
    const result = await gitlabForgeAdapter().listChangeRequests(newest, port(), signal);
    expect(rows(result)).toHaveLength(256);
    expect(rows(result)[0]).toMatchObject({
      number: 301,
      forgeId: "9301",
      createdAt: "2026-12-15T10:00:00Z",
      body: "Details",
      labels: ["urgent"],
      crossRepository: false,
    });
    expect(rows(result)[1]).toMatchObject({ state: "closed", body: "" });
    expect(rows(result).at(-1)?.number).toBe(46);
    expect(fetch.mock.calls).toHaveLength(3);
    for (const [request] of fetch.mock.calls) {
      expect(request.method).toBe("GET");
      expect(Object.fromEntries(new URL(request.url).searchParams)).toMatchObject({
        state: "all",
        order_by: "created_at",
        sort: "desc",
        per_page: "100",
      });
    }
  });

  it("keeps descriptions out of an ordinary list even when GitLab returns them", async () => {
    const { port } = gitlab({ [listRoute]: () => Response.json([forRoutine(12)]) });
    expect(rows(await list(port()))[0]).not.toHaveProperty("body");
  });

  it("refuses a malformed row or conflicting page evidence instead of shortening a routine's window", async () => {
    const page = Array.from({ length: 100 }, (_, index) => forRoutine(200 - index));
    for (const response of [
      Response.json([forRoutine(4), null]),
      Response.json([forRoutine(4, { description: undefined })]),
      Response.json([forRoutine(4, { labels: ["urgent", 2] })]),
      Response.json([forRoutine(4, { source_project_id: -1 })]),
      Response.json([forRoutine(4)], { status: 206 }),
      Response.json([forRoutine(4)], { headers: { "x-page": "2" } }),
      Response.json([forRoutine(4)], { headers: { "x-total": "5" } }),
      Response.json([], { headers: { "x-next-page": "2" } }),
      Response.json([forRoutine(4)], { headers: { link: '<https://code.acme.io/>; rel="next"' } }),
      Response.json(page, { headers: { "x-next-page": "3" } }),
      Response.json(page, { headers: { "x-next-page": "", "x-total-pages": "2" } }),
      Response.json([...page, forRoutine(1)]),
    ]) {
      const { port } = gitlab({ [listRoute]: () => response });
      expect(await gitlabForgeAdapter().listChangeRequests(newest, port(), signal)).toEqual({
        status: "unavailable",
        reason: "malformed",
      });
    }
  });

  it("keeps the retry time of a later page and never returns the first page alone", async () => {
    const { port } = gitlab({
      [listRoute]: (request) =>
        new URL(request.url).searchParams.has("page")
          ? new Response(null, { status: 429, headers: { "retry-after": "78" } })
          : Response.json(
              Array.from({ length: 100 }, (_, index) => forRoutine(200 - index)),
              {
                headers: { "x-next-page": "2" },
              },
            ),
    });
    expect(await gitlabForgeAdapter().listChangeRequests(newest, port(), signal)).toEqual({
      status: "unavailable",
      reason: "rate-limited",
      retryAfterSeconds: 78,
    });
  });

  it("rejects a short final page that contradicts an earlier total", async () => {
    const { port } = gitlab({
      [listRoute]: (request) =>
        new URL(request.url).searchParams.has("page")
          ? Response.json([forRoutine(19)])
          : Response.json(
              Array.from({ length: 100 }, (_, index) => forRoutine(200 - index)),
              {
                headers: { "x-next-page": "2", "x-total": "165" },
              },
            ),
    });
    expect(await gitlabForgeAdapter().listChangeRequests(newest, port(), signal)).toEqual({
      status: "unavailable",
      reason: "malformed",
    });
  });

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

  it("a list for one head branch asks GitLab for that source branch only", async () => {
    const { fetch, port } = gitlab({
      [`${listRoute}?state=opened&order_by=updated_at&per_page=100&source_branch=feature%2Fsearch`]:
        () => Response.json([listed(12, { source_branch: "feature/search" })]),
      "POST /api/graphql": () =>
        Response.json({ data: { project: { mergeRequests: { nodes: [] } } } }),
    });
    const result = await gitlabForgeAdapter().listChangeRequests(
      { repository, state: "open", limit: 100, headBranch: "feature/search" },
      port(),
      signal,
    );
    expect(rows(result).map((row) => row.number)).toEqual([12]);
    const listCalls = fetch.mock.calls.filter(([request]) => request.method === "GET");
    expect(listCalls).toHaveLength(1);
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
  head_pipeline: { id: 501, sha: "a".repeat(40), status: "failed", project_id: 7 },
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
    id: index,
    pipeline: { id: 501 },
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
                  id: "gid://gitlab/Ci::Pipeline/501",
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
          url.pathname === `/api/v4/projects/${encoded}` ||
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
            head_pipeline: { id: 777, sha: "a".repeat(40), status: "running", project_id: 99 },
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
                    id: "gid://gitlab/Ci::Pipeline/501",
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
        jobId: "120",
        runId: "501",
        kind: "job",
        state: "failed",
        required: true,
        url: `https://code.acme.io/${path}/-/jobs/120`,
      },
    ]);
    expect(result.checks?.find((check) => check.name === "job-3")).toEqual({
      name: "job-3",
      jobId: "3",
      runId: "501",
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

  it("a single page of jobs must be complete and belong to the pipeline read on the head", async () => {
    const id = "gid://gitlab/Ci::Pipeline/501";
    const pageInfo = { hasNextPage: false };
    const passed = { name: "lint", status: "SUCCESS", allowFailure: false };
    const jobs = { pageInfo, nodes: [passed] };
    for (const headPipeline of [
      { id: "gid://gitlab/Ci::Pipeline/502", jobs },
      { id, jobs: null },
      { id, jobs: { nodes: [passed] } },
      { id, jobs: { pageInfo, nodes: [passed, null] } },
      { id, jobs: { pageInfo, nodes: [passed, { status: "FAILED", allowFailure: false }] } },
    ]) {
      const { port } = gitlab({
        [detailRoute]: () => Response.json(single()),
        "POST /api/graphql": () =>
          Response.json({
            data: { project: { mergeRequest: graphqlNode(12, { headPipeline }) } },
          }),
      });
      const result = await read(port());
      if (result.status !== "read") throw new Error("not read");
      expect(result.checks).toBeUndefined();
      expect(result.reviewDecision).toBe("none");
    }
  });

  it("a malformed trigger job leaves the whole pipeline unread", async () => {
    const bridges = [{ id: 7001, status: "failed", allow_failure: false }];
    const result = await read(pagedPipeline(150, { bridges }, 0).port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toBeUndefined();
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
      allow_failure: false,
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

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const START = "c".repeat(40);
const MOVED = "d".repeat(40);
const mergeRequestPath = `/api/v4/projects/${encoded}/merge_requests/12`;
const writeCredential: ForgeRequestCredential = { ...credential, writes: GITLAB_WRITES };

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/**
 * A GitLab that answers `routes` by method and path (search first), through
 * the real host port of a write call with `reach`, so every write the adapter
 * sends must pass GitLab's write rules. It records what reached it.
 */
function gitlabWrites(reach: ForgeWriteReach, routes: Readonly<Record<string, Route>>) {
  const sent: Sent[] = [];
  const fetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    const text = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
    sent.push({
      method: request.method,
      path: `${url.pathname}${url.search}`,
      body: text === "" ? undefined : JSON.parse(text),
    });
    const route =
      routes[`${request.method} ${url.pathname}${url.search}`] ??
      routes[`${request.method} ${url.pathname}`];
    return route === undefined ? new Response(null, { status: 404 }) : route(request, text);
  });
  const { port } = createForgeHostPort({
    host,
    effective: () => true,
    fetch,
    credential: writeCredential,
    readScope: { repositoryPath: path },
    write: reach,
  });
  const writes = () => sent.filter((item) => item.method !== "GET" && item.method !== "HEAD");
  return { fetch, port, sent, writes };
}

/** A GitLab list answered a page at a time: 20 to a page unless the call asks, at most 100. */
const paged = (request: Request, items: ReadonlyArray<unknown>) => {
  const params = new URL(request.url).searchParams;
  const perPage = Math.min(Number(params.get("per_page") ?? "20"), 100);
  const page = Number(params.get("page") ?? "1");
  return Response.json(items.slice((page - 1) * perPage, page * perPage), {
    headers: { "x-next-page": page * perPage < items.length ? String(page + 1) : "" },
  });
};

const mergeRequest = (overrides: Record<string, unknown> = {}) =>
  single({
    sha: HEAD,
    diff_refs: { base_sha: BASE, start_sha: START, head_sha: HEAD },
    ...overrides,
  });

/**
 * One file's hunk, with GitLab's line positions:
 * old 10 / new 10 context, old 11 removed, new 11 and 12 added,
 * old 12 / new 13 and old 13 / new 14 context.
 */
const reviewedFile = (name: string, overrides: Record<string, unknown> = {}) => ({
  old_path: name,
  new_path: name,
  new_file: false,
  renamed_file: false,
  deleted_file: false,
  collapsed: false,
  too_large: false,
  diff: "@@ -10,4 +10,5 @@ function search\n context10\n-removed11\n+added11\n+added12\n context12\n context13\n",
  ...overrides,
});

const sha1 = (text: string) => createHash("sha1").update(text).digest("hex");

interface ReviewGitlab {
  /** What each read of the merge request answers, in turn; the last repeats. */
  readonly heads?: ReadonlyArray<string>;
  /** Pages of file diffs. */
  readonly pages?: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>;
  /** Drafts the person already has, and one that appears at the second listing. */
  readonly pending?: ReadonlyArray<Record<string, unknown>>;
  readonly appearing?: Record<string, unknown>;
  readonly approvals?: Record<string, unknown>;
  /** The draft (counted from one) GitLab refuses. */
  readonly failingDraft?: number;
  readonly approveStatus?: number;
  readonly reviewersBefore?: ReadonlyArray<Record<string, unknown>>;
  readonly reviewersAfter?: ReadonlyArray<Record<string, unknown>>;
  /**
   * The reviewers once the call made a draft and before it publishes: GitLab
   * moves the person's own row to `review_started` when they add a draft.
   */
  readonly reviewersDrafting?: ReadonlyArray<Record<string, unknown>>;
  /** Runs after each draft GitLab keeps. */
  readonly afterDraft?: () => void;
}

/** A GitLab merge request under review, which keeps the drafts the call makes. */
function reviewGitlab(reach: ForgeWriteReach, options: ReviewGitlab = {}) {
  const drafts = new Map<number, Record<string, unknown>>();
  let heads = options.heads ?? [HEAD];
  let draftNumber = 0;
  let listings = 0;
  let published = false;
  const pages = options.pages ?? [[reviewedFile("src/search.ts")]];
  const nextHead = () => {
    const [head = HEAD, ...rest] = heads;
    if (rest.length > 0) heads = rest;
    return head;
  };
  return gitlabWrites(reach, {
    [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest({ sha: nextHead() })),
    [`GET ${mergeRequestPath}/diffs`]: (request) => {
      const page = Number(new URL(request.url).searchParams.get("page") ?? "1");
      return Response.json(pages[page - 1] ?? [], {
        headers: { "x-next-page": page < pages.length ? String(page + 1) : "" },
      });
    },
    [`GET ${mergeRequestPath}/draft_notes`]: () => {
      listings += 1;
      return Response.json([
        ...(options.pending ?? []),
        ...[...drafts.entries()].map(([id, draft]) => ({ id, ...draft })),
        ...(listings > 1 && options.appearing !== undefined ? [options.appearing] : []),
      ]);
    },
    [`GET ${mergeRequestPath}/approvals`]: () =>
      Response.json(options.approvals ?? { user_can_approve: true, user_has_approved: false }),
    [`GET ${mergeRequestPath}/reviewers`]: (request) =>
      paged(
        request,
        (published
          ? options.reviewersAfter
          : draftNumber > 0
            ? options.reviewersDrafting
            : options.reviewersBefore) ??
          options.reviewersBefore ??
          [],
      ),
    [`POST ${mergeRequestPath}/draft_notes`]: (_request, text) => {
      draftNumber += 1;
      if (draftNumber === options.failingDraft) {
        return Response.json({ message: "position is invalid" }, { status: 400 });
      }
      const id = 700 + draftNumber;
      const draft = JSON.parse(text) as Record<string, unknown>;
      drafts.set(id, draft);
      options.afterDraft?.();
      return Response.json({ id, author_id: 5, ...draft }, { status: 201 });
    },
    ...Object.fromEntries(
      Array.from({ length: 6 }, (_unused, index) => [
        `DELETE ${mergeRequestPath}/draft_notes/${701 + index}`,
        () => {
          drafts.delete(701 + index);
          return new Response(null, { status: 204 });
        },
      ]),
    ),
    [`POST ${mergeRequestPath}/draft_notes/bulk_publish`]: () => {
      drafts.clear();
      published = true;
      return new Response(null, { status: 204 });
    },
    [`POST ${mergeRequestPath}/approve`]: () => {
      const status = options.approveStatus ?? 201;
      if (status === 201) {
        drafts.clear();
        published = true;
        return Response.json({ approved: true }, { status });
      }
      return Response.json({ message: "SHA does not match HEAD of source branch" }, { status });
    },
  });
}

const reviewReach = (
  event: "comment" | "approve" | "request-changes",
  lineComments: number,
  generalDraft = false,
): ForgeWriteReach => ({
  action: "review",
  number: 12,
  event,
  headSha: HEAD,
  lineComments,
  generalDraft,
});

async function review(
  port: ReturnType<typeof gitlabWrites>["port"],
  request: Omit<ForgeReviewRequest, "repository" | "changeRequest" | "headSha">,
): Promise<ForgeWriteResult> {
  const adapter = gitlabForgeAdapter();
  if (adapter.review === undefined) throw new Error("the GitLab adapter reviews");
  return adapter.review(
    { repository, changeRequest: { number: 12 }, headSha: HEAD, ...request },
    port,
    signal,
  );
}

const draftPosts = (sent: ReadonlyArray<Sent>) =>
  sent.filter((item) => item.method === "POST" && item.path === `${mergeRequestPath}/draft_notes`);

describe("GitLab adapter, merge request reviews", () => {
  it("line comments post as one GitLab review anchored to the head the person read", async () => {
    const gitlab = reviewGitlab(reviewReach("comment", 3));
    const result = await review(gitlab.port, {
      event: "comment",
      body: "A few notes.",
      comments: [
        { path: "src/search.ts", side: "right", line: 12, body: "Name this." },
        { path: "src/search.ts", side: "right", startLine: 13, line: 14, body: "Fold these." },
        { path: "src/search.ts", side: "left", line: 11, body: "Why remove it?" },
      ],
    });
    expect(result).toEqual({ status: "done" });
    const file = sha1("src/search.ts");
    const anchored = { base_sha: BASE, start_sha: START, head_sha: HEAD, position_type: "text" };
    const paths = { old_path: "src/search.ts", new_path: "src/search.ts" };
    expect(draftPosts(gitlab.sent).map((item) => item.body)).toEqual([
      {
        note: "Name this.",
        position: {
          ...anchored,
          ...paths,
          new_line: 12,
          line_range: {
            start: { line_code: `${file}_12_12`, type: "new", new_line: 12 },
            end: { line_code: `${file}_12_12`, type: "new", new_line: 12 },
          },
        },
      },
      {
        note: "Fold these.",
        position: {
          ...anchored,
          ...paths,
          old_line: 13,
          new_line: 14,
          line_range: {
            start: { line_code: `${file}_12_13`, old_line: 12, new_line: 13 },
            end: { line_code: `${file}_13_14`, old_line: 13, new_line: 14 },
          },
        },
      },
      {
        note: "Why remove it?",
        position: {
          ...anchored,
          ...paths,
          old_line: 11,
          line_range: {
            start: { line_code: `${file}_11_11`, type: "old", old_line: 11 },
            end: { line_code: `${file}_11_11`, type: "old", old_line: 11 },
          },
        },
      },
    ]);
    const publishes = gitlab.sent.filter((item) => item.path.endsWith("/bulk_publish"));
    expect(publishes).toEqual([
      {
        method: "POST",
        path: `${mergeRequestPath}/draft_notes/bulk_publish`,
        body: { note: "A few notes." },
      },
    ]);
    expect(gitlab.sent.some((item) => item.path.endsWith("/notes"))).toBe(false);
  });

  it("a review on a moved head answers stale", async () => {
    const comments = [
      { path: "src/search.ts", side: "right", line: 12, body: "Name this." },
    ] as const;

    // The head moved before the review began: nothing is written.
    const before = reviewGitlab(reviewReach("comment", 1), { heads: [MOVED] });
    await expect(review(before.port, { event: "comment", comments })).resolves.toEqual({
      status: "stale",
      currentHeadSha: MOVED,
    });
    expect(before.writes()).toEqual([]);

    // The head moved while the drafts were posted: they are deleted, nothing is published.
    const during = reviewGitlab(reviewReach("comment", 1), { heads: [HEAD, MOVED] });
    await expect(review(during.port, { event: "comment", comments })).resolves.toEqual({
      status: "stale",
      currentHeadSha: MOVED,
    });
    expect(during.writes().map((item) => `${item.method} ${item.path}`)).toEqual([
      `POST ${mergeRequestPath}/draft_notes`,
      `DELETE ${mergeRequestPath}/draft_notes/701`,
    ]);

    // GitLab refused the approval for a head that moved after the last read:
    // it checks the head before it publishes, so the drafts are still there
    // and are deleted.
    const approving = reviewGitlab(reviewReach("approve", 1), {
      heads: [HEAD, HEAD, MOVED],
      approveStatus: 409,
    });
    await expect(review(approving.port, { event: "approve", comments })).resolves.toEqual({
      status: "stale",
      currentHeadSha: MOVED,
    });
    expect(approving.writes().map((item) => `${item.method} ${item.path}`)).toEqual([
      `POST ${mergeRequestPath}/draft_notes`,
      `POST ${mergeRequestPath}/approve`,
      `DELETE ${mergeRequestPath}/draft_notes/701`,
    ]);
  });

  it("a comment review does not lift your earlier change request", async () => {
    const gitlab = reviewGitlab(reviewReach("comment", 0));
    await expect(review(gitlab.port, { event: "comment", body: "Looks closer." })).resolves.toEqual(
      { status: "done" },
    );
    expect(gitlab.writes()).toEqual([
      {
        method: "POST",
        path: `${mergeRequestPath}/draft_notes/bulk_publish`,
        body: { note: "Looks closer." },
      },
    ]);
  });

  it("approving with line comments publishes and approves in one call guarded by the head", async () => {
    const gitlab = reviewGitlab(reviewReach("approve", 1, true));
    const result = await review(gitlab.port, {
      event: "approve",
      body: "Ship it.",
      comments: [{ path: "src/search.ts", side: "right", line: 11, body: "Nice." }],
    });
    expect(result).toEqual({ status: "done" });
    expect(gitlab.writes().map((item) => [item.path, item.body])).toEqual([
      [`${mergeRequestPath}/draft_notes`, expect.objectContaining({ note: "Nice." })],
      [`${mergeRequestPath}/draft_notes`, { note: "Ship it." }],
      [`${mergeRequestPath}/approve`, { sha: HEAD, publish_review: true }],
    ]);
  });

  it("approving where GitLab does not let you is refused before any draft", async () => {
    const comments = [{ path: "src/search.ts", side: "right", line: 11, body: "Nice." }] as const;
    const notAllowed = reviewGitlab(reviewReach("approve", 1), {
      approvals: { user_can_approve: false, user_has_approved: false },
    });
    await expect(review(notAllowed.port, { event: "approve", comments })).resolves.toEqual({
      status: "refused",
      reason: "not-allowed",
    });
    expect(notAllowed.writes()).toEqual([]);

    const already = reviewGitlab(reviewReach("approve", 0), {
      approvals: { user_can_approve: true, user_has_approved: true },
    });
    await expect(review(already.port, { event: "approve" })).resolves.toEqual({
      status: "refused",
      reason: "invalid",
    });
    expect(already.writes()).toEqual([]);
  });

  it("an approval GitLab answers 401 to is refused, not signed out", async () => {
    const gitlab = reviewGitlab(reviewReach("approve", 0), { approveStatus: 401 });
    await expect(review(gitlab.port, { event: "approve" })).resolves.toEqual({
      status: "refused",
      reason: "not-allowed",
    });
    expect(gitlab.writes()).toEqual([
      { method: "POST", path: `${mergeRequestPath}/approve`, body: { sha: HEAD } },
    ]);
  });

  it("a line comment on the 121st file of a merge request posts", async () => {
    const page = (first: number) =>
      Array.from({ length: 100 }, (_unused, index) => reviewedFile(`src/file-${first + index}.ts`));
    const gitlab = reviewGitlab(reviewReach("comment", 1), { pages: [page(1), page(101)] });
    const result = await review(gitlab.port, {
      event: "comment",
      comments: [{ path: "src/file-121.ts", side: "right", line: 12, body: "Here." }],
    });
    expect(result).toEqual({ status: "done" });
    expect(draftPosts(gitlab.sent)).toHaveLength(1);
    expect(gitlab.sent.filter((item) => item.path.includes("/diffs")).length).toBe(2);
  });

  it("a line comment on a file GitLab collapsed is refused with a reason", async () => {
    for (const file of [
      reviewedFile("src/search.ts", { collapsed: true, diff: "" }),
      reviewedFile("src/search.ts", { too_large: true, diff: "" }),
      reviewedFile("src/other.ts"),
    ]) {
      const gitlab = reviewGitlab(reviewReach("comment", 1), { pages: [[file]] });
      await expect(
        review(gitlab.port, {
          event: "comment",
          comments: [{ path: "src/search.ts", side: "right", line: 12, body: "Here." }],
        }),
      ).resolves.toEqual({ status: "refused", reason: "invalid" });
      expect(gitlab.writes()).toEqual([]);
    }
  });

  it("a line comment on a line the diff does not show is refused before any draft", async () => {
    for (const comment of [
      { path: "src/search.ts", side: "right", line: 40, body: "Here." },
      { path: "src/search.ts", side: "left", line: 12, startLine: 14, body: "Here." },
      { path: "src/search.ts", side: "right", line: 11, startLine: 12, body: "Here." },
    ] as const) {
      const gitlab = reviewGitlab(reviewReach("comment", 1));
      await expect(review(gitlab.port, { event: "comment", comments: [comment] })).resolves.toEqual(
        { status: "refused", reason: "invalid" },
      );
      expect(gitlab.writes()).toEqual([]);
    }
  });

  it("a review that runs out of time before publishing deletes the drafts it made", async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const gitlab = reviewGitlab(reviewReach("comment", 2), {
        afterDraft: () => {
          now += 41_000;
        },
      });
      const result = await review(gitlab.port, {
        event: "comment",
        comments: [
          { path: "src/search.ts", side: "right", line: 11, body: "One." },
          { path: "src/search.ts", side: "right", line: 12, body: "Two." },
        ],
      });
      expect(result).toEqual({ status: "unavailable", reason: "timeout" });
      expect(gitlab.writes().map((item) => `${item.method} ${item.path}`)).toEqual([
        `POST ${mergeRequestPath}/draft_notes`,
        `DELETE ${mergeRequestPath}/draft_notes/701`,
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  it("a draft that appears during a review stops the publish and removes this call's drafts", async () => {
    const gitlab = reviewGitlab(reviewReach("comment", 1), {
      appearing: { id: 99, note: "Written in GitLab" },
    });
    const result = await review(gitlab.port, {
      event: "comment",
      comments: [{ path: "src/search.ts", side: "right", line: 12, body: "Here." }],
    });
    expect(result).toEqual({ status: "refused", reason: "invalid" });
    expect(gitlab.writes().map((item) => `${item.method} ${item.path}`)).toEqual([
      `POST ${mergeRequestPath}/draft_notes`,
      `DELETE ${mergeRequestPath}/draft_notes/701`,
    ]);
  });

  it("a review is refused while the person has their own pending drafts on the merge request", async () => {
    const gitlab = reviewGitlab(reviewReach("comment", 1), {
      pending: [{ id: 55, note: "Started in GitLab" }],
    });
    const result = await review(gitlab.port, {
      event: "comment",
      body: "Notes.",
      comments: [{ path: "src/search.ts", side: "right", line: 12, body: "Here." }],
    });
    expect(result).toEqual({ status: "refused", reason: "invalid" });
    expect(gitlab.writes()).toEqual([]);
  });

  it("a draft that fails to post removes the drafts this call made", async () => {
    const gitlab = reviewGitlab(reviewReach("comment", 2), { failingDraft: 2 });
    const result = await review(gitlab.port, {
      event: "comment",
      comments: [
        { path: "src/search.ts", side: "right", line: 11, body: "One." },
        { path: "src/search.ts", side: "right", line: 12, body: "Two." },
      ],
    });
    expect(result).toEqual({ status: "refused", reason: "invalid" });
    expect(gitlab.writes().map((item) => `${item.method} ${item.path}`)).toEqual([
      `POST ${mergeRequestPath}/draft_notes`,
      `POST ${mergeRequestPath}/draft_notes`,
      `DELETE ${mergeRequestPath}/draft_notes/701`,
    ]);
  });

  it("a request for changes GitLab records answers done", async () => {
    const me = { id: 5, username: "grace" };
    const gitlab = reviewGitlab(reviewReach("request-changes", 0, true), {
      reviewersBefore: [{ user: me, state: "unreviewed" }],
      reviewersAfter: [{ user: me, state: "requested_changes" }],
    });
    await expect(
      review(gitlab.port, { event: "request-changes", body: "Please split this." }),
    ).resolves.toEqual({ status: "done" });
    expect(gitlab.writes()).toEqual([
      {
        method: "POST",
        path: `${mergeRequestPath}/draft_notes`,
        body: { note: "Please split this." },
      },
      {
        method: "POST",
        path: `${mergeRequestPath}/draft_notes/bulk_publish`,
        body: { reviewer_state: "requested_changes" },
      },
    ]);
  });

  it("a repeated request for changes with only a message is recorded", async () => {
    const me = { id: 5, username: "grace" };
    const gitlab = reviewGitlab(reviewReach("request-changes", 0, true), {
      reviewersBefore: [{ user: me, state: "requested_changes" }],
      reviewersDrafting: [{ user: me, state: "review_started" }],
      reviewersAfter: [{ user: me, state: "requested_changes" }],
    });
    await expect(
      review(gitlab.port, { event: "request-changes", body: "Still needs a split." }),
    ).resolves.toEqual({ status: "done" });
    expect(gitlab.writes()).toEqual([
      {
        method: "POST",
        path: `${mergeRequestPath}/draft_notes`,
        body: { note: "Still needs a split." },
      },
      {
        method: "POST",
        path: `${mergeRequestPath}/draft_notes/bulk_publish`,
        body: { reviewer_state: "requested_changes" },
      },
    ]);
  });

  it("a request for changes is seen when the person's reviewer row is past GitLab's first page", async () => {
    const me = { id: 5, username: "grace" };
    const others = Array.from({ length: 20 }, (_unused, index) => ({
      user: { id: 100 + index, username: `reviewer${index}` },
      state: "unreviewed",
    }));
    const gitlab = reviewGitlab(reviewReach("request-changes", 0, true), {
      reviewersBefore: [...others, { user: me, state: "unreviewed" }],
      reviewersAfter: [...others, { user: me, state: "requested_changes" }],
    });
    await expect(
      review(gitlab.port, { event: "request-changes", body: "Please split this." }),
    ).resolves.toEqual({ status: "done" });
  });

  it("a request for changes GitLab records as reviewed answers refused, not done", async () => {
    const me = { id: 5, username: "grace" };
    const gitlab = reviewGitlab(reviewReach("request-changes", 0, true), {
      reviewersBefore: [{ user: me, state: "unreviewed" }],
      reviewersAfter: [{ user: me, state: "reviewed" }],
    });
    await expect(
      review(gitlab.port, { event: "request-changes", body: "Please split this." }),
    ).resolves.toEqual({ status: "refused", reason: "not-allowed" });
  });

  it("a review with a line that would run a GitLab quick action is refused before anything is sent", async () => {
    const gitlab = reviewGitlab(reviewReach("comment", 1));
    await expect(
      review(gitlab.port, {
        event: "comment",
        comments: [{ path: "src/search.ts", side: "right", line: 12, body: "ok\r\n/merge" }],
      }),
    ).resolves.toEqual({ status: "refused", reason: "invalid" });
    expect(gitlab.fetch).not.toHaveBeenCalled();
  });
});

describe("GitLab adapter, merge request writes", () => {
  const adapter = gitlabForgeAdapter();

  it("declares the actions it performs, and the host accepts the declaration", () => {
    expect([...adapter.capabilities].sort()).toEqual(
      [
        "change-request.create",
        "change-request.edit",
        "comment",
        "thread.resolve",
        "review",
        "review.request-changes",
        "review.line-comments",
        "review.unapprove",
        "reviewers",
        "change-request.retarget",
        "merge",
        "merge.auto",
        "merge.queue",
        "ci.logs",
        "ci.rerun",
        "watch",
        "viewer-permissions",
      ].sort(),
    );
    expect(forgeAdapterDeclarationProblems(adapter)).toEqual([]);
  });

  it("creating a draft merge request opens it with the Draft title prefix", async () => {
    const gitlab = gitlabWrites(
      { action: "create", head: "search", base: "main" },
      {
        [`POST /api/v4/projects/${encoded}/merge_requests`]: () =>
          Response.json(listed(13), { status: 201 }),
      },
    );
    const result = await adapter.createChangeRequest?.(
      {
        repository,
        baseBranch: "main",
        headBranch: "search",
        title: "Add search",
        body: "Adds search.",
        draft: true,
      },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "done" });
    expect(gitlab.writes()).toEqual([
      {
        method: "POST",
        path: `/api/v4/projects/${encoded}/merge_requests`,
        body: {
          source_branch: "search",
          target_branch: "main",
          title: "Draft: Add search",
          description: "Adds search.",
        },
      },
    ]);
  });

  it("creating a merge request for a branch that already has one is refused", async () => {
    const gitlab = gitlabWrites(
      { action: "create", head: "search", base: "main" },
      {
        [`POST /api/v4/projects/${encoded}/merge_requests`]: () =>
          Response.json(
            { message: ["Another open merge request already exists"] },
            { status: 409 },
          ),
      },
    );
    const result = await adapter.createChangeRequest?.(
      {
        repository,
        baseBranch: "main",
        headBranch: "search",
        title: "Add",
        body: "",
        draft: false,
      },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "refused", reason: "invalid" });
    expect(gitlab.writes().map((item) => item.body)).toEqual([
      { source_branch: "search", target_branch: "main", title: "Add" },
    ]);
  });

  it("turning a draft ready removes every stacked draft prefix", async () => {
    const gitlab = gitlabWrites(
      { action: "draft", number: 12 },
      {
        [`GET ${mergeRequestPath}`]: () =>
          Response.json(
            mergeRequest({ title: "[Draft] (draft) DRAFT:   Add search", draft: true }),
          ),
        [`PUT ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
      },
    );
    const result = await adapter.updateChangeRequest?.(
      { repository, changeRequest: { number: 12 }, change: { kind: "draft", draft: false } },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "done" });
    expect(gitlab.writes()).toEqual([
      { method: "PUT", path: mergeRequestPath, body: { title: "Add search" } },
    ]);
  });

  it("marking a merge request as a draft adds the prefix once", async () => {
    for (const [title, sent] of [
      ["Add search", [{ title: "Draft: Add search" }]],
      ["(Draft) Add search", []],
    ] as const) {
      const gitlab = gitlabWrites(
        { action: "draft", number: 12 },
        {
          [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest({ title })),
          [`PUT ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
        },
      );
      const result = await adapter.updateChangeRequest?.(
        { repository, changeRequest: { number: 12 }, change: { kind: "draft", draft: true } },
        gitlab.port,
        signal,
      );
      expect(result).toEqual({ status: "done" });
      expect(gitlab.writes().map((item) => item.body)).toEqual(sent);
    }
  });

  it("editing a draft's title keeps it a draft", async () => {
    const gitlab = gitlabWrites(
      { action: "edit", number: 12 },
      {
        [`GET ${mergeRequestPath}`]: () =>
          Response.json(mergeRequest({ title: "Draft: Old", draft: true })),
        [`PUT ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
      },
    );
    const result = await adapter.updateChangeRequest?.(
      {
        repository,
        changeRequest: { number: 12 },
        change: { kind: "edit", title: "New", body: "Body." },
      },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "done" });
    expect(gitlab.writes()).toEqual([
      {
        method: "PUT",
        path: mergeRequestPath,
        body: { title: "Draft: New", description: "Body." },
      },
    ]);
  });

  it("closing and reopening a merge request sends its state event", async () => {
    for (const [state, current, sent] of [
      ["closed", "opened", "close"],
      ["open", "closed", "reopen"],
    ] as const) {
      const gitlab = gitlabWrites(
        { action: "state", number: 12, state },
        {
          [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest({ state: current })),
          [`PUT ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
        },
      );
      const result = await adapter.updateChangeRequest?.(
        { repository, changeRequest: { number: 12 }, change: { kind: "state", state } },
        gitlab.port,
        signal,
      );
      expect(result).toEqual({ status: "done" });
      expect(gitlab.writes().map((item) => item.body)).toEqual([{ state_event: sent }]);
    }
  });

  it("a stack layer is retargeted to the base it was fixed to, and only once", async () => {
    const gitlab = gitlabWrites(
      { action: "retarget", number: 12, base: "release" },
      {
        [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
        [`PUT ${mergeRequestPath}`]: () =>
          Response.json(mergeRequest({ target_branch: "release" })),
      },
    );
    const result = await adapter.updateChangeRequest?.(
      {
        repository,
        changeRequest: { number: 12 },
        change: { kind: "retarget", baseBranch: "release" },
      },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "done" });
    expect(gitlab.writes()).toEqual([
      { method: "PUT", path: mergeRequestPath, body: { target_branch: "release" } },
    ]);

    const merged = gitlabWrites(
      { action: "retarget", number: 12, base: "release" },
      { [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest({ state: "merged" })) },
    );
    await expect(
      adapter.updateChangeRequest?.(
        {
          repository,
          changeRequest: { number: 12 },
          change: { kind: "retarget", baseBranch: "release" },
        },
        merged.port,
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "merged" });
    expect(merged.writes()).toEqual([]);
  });

  it("a comment, a reply and a resolve each send their one request", async () => {
    const thread = "f".repeat(40);
    const comment = gitlabWrites(
      { action: "comment", number: 12 },
      { [`POST ${mergeRequestPath}/notes`]: () => Response.json({ id: 1 }, { status: 201 }) },
    );
    await expect(
      adapter.comment?.(
        { repository, changeRequest: { number: 12 }, body: "Thanks." },
        comment.port,
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    const reply = gitlabWrites(
      { action: "reply", number: 12, threadId: thread },
      {
        [`POST ${mergeRequestPath}/discussions/${thread}/notes`]: () =>
          Response.json({ id: 2 }, { status: 201 }),
      },
    );
    await expect(
      adapter.comment?.(
        { repository, changeRequest: { number: 12 }, body: "Done.", threadId: thread },
        reply.port,
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    const resolve = gitlabWrites(
      { action: "resolve", number: 12, threadId: thread, resolved: true },
      { [`PUT ${mergeRequestPath}/discussions/${thread}`]: () => Response.json({ id: thread }) },
    );
    await expect(
      adapter.resolveThread?.(
        { repository, changeRequest: { number: 12 }, threadId: thread, resolved: true },
        resolve.port,
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    expect([...comment.writes(), ...reply.writes(), ...resolve.writes()]).toEqual([
      { method: "POST", path: `${mergeRequestPath}/notes`, body: { body: "Thanks." } },
      {
        method: "POST",
        path: `${mergeRequestPath}/discussions/${thread}/notes`,
        body: { body: "Done." },
      },
      {
        method: "PUT",
        path: `${mergeRequestPath}/discussions/${thread}`,
        body: { resolved: true },
      },
    ]);
  });

  it("a comment with a line that would run a GitLab quick action, or a reply to a malformed thread, is refused before it is sent", async () => {
    const gitlab = gitlabWrites({ action: "comment", number: 12 }, {});
    await expect(
      adapter.comment?.(
        { repository, changeRequest: { number: 12 }, body: "Fine\n\r/approve" },
        gitlab.port,
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "invalid" });
    await expect(
      adapter.comment?.(
        { repository, changeRequest: { number: 12 }, body: "Done.", threadId: "../../approve" },
        gitlab.port,
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "invalid" });
    expect(gitlab.fetch).not.toHaveBeenCalled();
  });

  it("withdrawing an approval you have not given is refused", async () => {
    for (const [status, answer] of [
      [201, { status: "done" }],
      [404, { status: "refused", reason: "invalid" }],
      [401, { status: "refused", reason: "not-allowed" }],
    ] as const) {
      const gitlab = gitlabWrites(
        { action: "unapprove", number: 12 },
        {
          [`POST ${mergeRequestPath}/unapprove`]: () => Response.json({}, { status }),
        },
      );
      await expect(
        adapter.unapprove?.({ repository, changeRequest: { number: 12 } }, gitlab.port, signal),
      ).resolves.toEqual(answer);
    }
  });

  const reviewers = (
    search: ReadonlyArray<Record<string, unknown>>,
    current: ReadonlyArray<Record<string, unknown>> = [
      { user: { id: 3, username: "lin" }, state: "unreviewed" },
      { user: { id: 4, username: "bo" }, state: "reviewed" },
    ],
  ) =>
    gitlabWrites(
      { action: "reviewers", number: 12 },
      {
        [`GET ${mergeRequestPath}/reviewers`]: (request) => paged(request, current),
        [`GET /api/v4/projects/${encoded}/users`]: () => Response.json(search),
        [`PUT ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
      },
    );

  it("requesting a reviewer by username replaces the set with the union", async () => {
    const gitlab = reviewers([
      { id: 9, username: "grace_h" },
      { id: 8, username: "grace" },
    ]);
    const result = await adapter.requestReviewers?.(
      { repository, changeRequest: { number: 12 }, add: ["Grace"], remove: ["bo"] },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "done" });
    expect(gitlab.writes()).toEqual([
      { method: "PUT", path: mergeRequestPath, body: { reviewer_ids: [3, 8] } },
    ]);
  });

  it("an unknown reviewer is refused", async () => {
    const gitlab = reviewers([{ id: 9, username: "grace_h" }]);
    const result = await adapter.requestReviewers?.(
      { repository, changeRequest: { number: 12 }, add: ["grace"], remove: [] },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "refused", reason: "not-found" });
    expect(gitlab.writes()).toEqual([]);
  });

  const reviewerRows = (count: number) =>
    Array.from({ length: count }, (_unused, index) => ({
      user: { id: index + 1, username: `reviewer${index + 1}` },
      state: "unreviewed",
    }));

  it("removing a reviewer keeps every other reviewer, however many pages GitLab lists them on", async () => {
    const gitlab = reviewers([], reviewerRows(150));
    const result = await adapter.requestReviewers?.(
      { repository, changeRequest: { number: 12 }, add: [], remove: ["reviewer1"] },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "done" });
    expect(gitlab.writes()).toEqual([
      {
        method: "PUT",
        path: mergeRequestPath,
        body: { reviewer_ids: Array.from({ length: 149 }, (_unused, index) => index + 2) },
      },
    ]);
  });

  it("a reviewer list longer than GitLab allows is not written back from part of it", async () => {
    const gitlab = reviewers([], reviewerRows(301));
    const result = await adapter.requestReviewers?.(
      { repository, changeRequest: { number: 12 }, add: [], remove: ["reviewer1"] },
      gitlab.port,
      signal,
    );
    expect(result).toEqual({ status: "unavailable", reason: "failed" });
    expect(gitlab.writes()).toEqual([]);
  });
});

const projectRoute = `GET /api/v4/projects/${encoded}`;
const REBASED = "e".repeat(40);
const OLDER = "9".repeat(40);

/** The project's merge settings as GitLab's project read answers them. */
const gitlabProject = (overrides: Record<string, unknown> = {}) => ({
  id: 7,
  path_with_namespace: path,
  merge_method: "merge",
  squash_option: "default_off",
  automatic_rebase_enabled: false,
  only_allow_merge_if_pipeline_succeeds: false,
  ...overrides,
});

/** Answers each read with the next of `answers`; the last repeats. */
function inTurn(answers: ReadonlyArray<Record<string, unknown>>): Route {
  let index = 0;
  return () => {
    const answer = answers[Math.min(index, answers.length - 1)];
    index += 1;
    return Response.json(answer);
  };
}

type MergeReach = Extract<ForgeWriteReach, { readonly action: "merge" }>;

const mergeReach = (overrides: Partial<Omit<MergeReach, "action">> = {}): MergeReach => ({
  action: "merge",
  number: 12,
  headSha: HEAD,
  squash: false,
  autoMerge: false,
  rebase: false,
  ...overrides,
});

const needsRebase = (overrides: Record<string, unknown> = {}) =>
  mergeRequest({ detailed_merge_status: "need_rebase", rebase_in_progress: false, ...overrides });

/**
 * Runs a call that waits on GitLab between reads, moving a fake clock a
 * second at a time until it settles, so a rebase wait takes no real time.
 */
async function onClock<T>(run: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    let settled = false;
    const pending = run().finally(() => {
      settled = true;
    });
    for (let step = 0; step < 120 && !settled; step += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    return await pending;
  } finally {
    vi.useRealTimers();
  }
}

describe("GitLab adapter, merges", () => {
  const adapter = gitlabForgeAdapter();
  const merge = (
    port: ReturnType<typeof gitlabWrites>["port"],
    method: "merge" | "squash" | "rebase" = "merge",
  ) =>
    adapter.merge?.(
      { repository, changeRequest: { number: 12 }, method, expectedHeadSha: HEAD },
      port,
      signal,
    );
  const autoMerge = (port: ReturnType<typeof gitlabWrites>["port"], enabled: boolean) =>
    adapter.setAutoMerge?.(
      {
        repository,
        changeRequest: { number: 12 },
        enabled,
        method: "merge",
        expectedHeadSha: HEAD,
      },
      port,
      signal,
    );

  it("a merge refuses when the head moved", async () => {
    const before = gitlabWrites(mergeReach(), {
      [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest({ sha: MOVED })),
      [projectRoute]: () => Response.json(gitlabProject()),
    });
    await expect(merge(before.port)).resolves.toEqual({ status: "stale", currentHeadSha: MOVED });
    expect(before.writes()).toEqual([]);

    // GitLab checks `sha` itself and answers 409 when a push landed after the read.
    const during = gitlabWrites(mergeReach(), {
      [`GET ${mergeRequestPath}`]: inTurn([mergeRequest(), mergeRequest({ sha: MOVED })]),
      [projectRoute]: () => Response.json(gitlabProject()),
      [`PUT ${mergeRequestPath}/merge`]: () =>
        Response.json(
          { message: `SHA does not match HEAD of source branch: ${MOVED}` },
          {
            status: 409,
          },
        ),
    });
    await expect(merge(during.port)).resolves.toEqual({ status: "stale", currentHeadSha: MOVED });
    expect(during.writes()).toEqual([
      { method: "PUT", path: `${mergeRequestPath}/merge`, body: { sha: HEAD } },
    ]);
  });

  it("a merge sends the head it was read at and answers merged with GitLab's commit", async () => {
    const plain = gitlabWrites(mergeReach(), {
      [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
      [projectRoute]: () => Response.json(gitlabProject()),
      [`PUT ${mergeRequestPath}/merge`]: () =>
        Response.json(mergeRequest({ state: "merged", merge_commit_sha: "f".repeat(40) })),
    });
    await expect(merge(plain.port)).resolves.toEqual({
      status: "merged",
      mergeCommit: "f".repeat(40),
    });
    expect(plain.writes()).toEqual([
      { method: "PUT", path: `${mergeRequestPath}/merge`, body: { sha: HEAD } },
    ]);

    const squashed = gitlabWrites(mergeReach({ squash: true }), {
      [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
      [projectRoute]: () => Response.json(gitlabProject()),
      [`PUT ${mergeRequestPath}/merge`]: () =>
        Response.json(
          mergeRequest({ state: "merged", merge_commit_sha: null, squash_commit_sha: START }),
        ),
    });
    await expect(merge(squashed.port, "squash")).resolves.toEqual({
      status: "merged",
      mergeCommit: START,
    });
    expect(squashed.writes()).toEqual([
      { method: "PUT", path: `${mergeRequestPath}/merge`, body: { sha: HEAD, squash: true } },
    ]);
  });

  it("a merge GitLab refuses answers why, and a 401 is a refusal rather than a sign-out", async () => {
    for (const [status, answer] of [
      [405, { status: "refused", reason: "invalid" }],
      [422, { status: "refused", reason: "failed" }],
      [401, { status: "refused", reason: "not-allowed" }],
      [403, { status: "refused", reason: "not-allowed" }],
    ] as const) {
      const gitlab = gitlabWrites(mergeReach(), {
        [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
        [projectRoute]: () => Response.json(gitlabProject()),
        [`PUT ${mergeRequestPath}/merge`]: () => Response.json({}, { status }),
      });
      await expect(merge(gitlab.port)).resolves.toEqual(answer);
    }
  });

  it("a merge of a merge request that is merged, closed or a draft is refused before anything is sent", async () => {
    for (const [overrides, reason] of [
      [{ state: "merged" }, "merged"],
      [{ state: "closed" }, "not-open"],
      [{ draft: true }, "invalid"],
    ] as const) {
      const gitlab = gitlabWrites(mergeReach(), {
        [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest(overrides)),
        [projectRoute]: () => Response.json(gitlabProject()),
      });
      await expect(merge(gitlab.port)).resolves.toEqual({ status: "refused", reason });
      expect(gitlab.writes()).toEqual([]);
    }
  });

  it("the merge methods follow the project's merge method and squash option", async () => {
    const methods = async (project: Record<string, unknown>, own: Record<string, unknown> = {}) => {
      const { port } = gitlab({
        [detailRoute]: () => Response.json(single(own)),
        [projectRoute]: () => Response.json(gitlabProject(project)),
      });
      const result = await gitlabForgeAdapter().readChangeRequest(
        { repository, changeRequest: { number: 12 }, sections: [], maxDiffBytes: 0 },
        port(),
        signal,
      );
      if (result.status !== "read") throw new Error("not read");
      return result.mergeMethods;
    };
    // `rebase_merge` makes a merge commit after rebasing; only `ff` makes none.
    await expect(methods({ merge_method: "merge" })).resolves.toEqual(["merge", "squash"]);
    await expect(methods({ merge_method: "rebase_merge" })).resolves.toEqual(["merge", "squash"]);
    await expect(methods({ merge_method: "ff" })).resolves.toEqual(["rebase", "squash"]);
    await expect(methods({ squash_option: "always" })).resolves.toEqual(["squash"]);
    await expect(methods({ merge_method: "ff", squash_option: "never" })).resolves.toEqual([
      "rebase",
    ]);
    await expect(methods({ merge_method: "fast_forward_later" })).resolves.toBeUndefined();
  });

  it("a merge request set to squash offers only squash", async () => {
    for (const squashOption of ["default_on", "default_off"]) {
      const { port } = gitlab({
        [detailRoute]: () => Response.json(single({ squash: true })),
        [projectRoute]: () => Response.json(gitlabProject({ squash_option: squashOption })),
      });
      const result = await gitlabForgeAdapter().readChangeRequest(
        { repository, changeRequest: { number: 12 }, sections: [], maxDiffBytes: 0 },
        port(),
        signal,
      );
      expect(result.status === "read" ? result.mergeMethods : undefined).toEqual(["squash"]);
    }
  });

  it("a read says whether GitLab needs a rebase and whether merges join a train", async () => {
    const options = async (project: Record<string, unknown>, own: Record<string, unknown>) => {
      const { port } = gitlab({
        [detailRoute]: () => Response.json(single(own)),
        [projectRoute]: () => Response.json(gitlabProject(project)),
      });
      const result = await gitlabForgeAdapter().readChangeRequest(
        { repository, changeRequest: { number: 12 }, sections: [], maxDiffBytes: 0 },
        port(),
        signal,
      );
      if (result.status !== "read") throw new Error("not read");
      return {
        rebaseNeeded: result.rebaseNeeded,
        train: result.train,
        queue: result.changeRequest.queue,
      };
    };
    const behind = { detailed_merge_status: "need_rebase" };
    await expect(options({ merge_method: "ff" }, behind)).resolves.toEqual({
      rebaseNeeded: true,
      train: false,
      queue: undefined,
    });
    await expect(
      options({ merge_method: "ff", automatic_rebase_enabled: true }, behind),
    ).resolves.toEqual({ rebaseNeeded: false, train: false, queue: undefined });
    // A train rebases on its own, and holds a merge request it accepted.
    await expect(
      options(
        { merge_method: "ff", merge_trains_enabled: true },
        { ...behind, merge_when_pipeline_succeeds: true },
      ),
    ).resolves.toEqual({ rebaseNeeded: false, train: true, queue: { kind: "merge-train" } });
  });

  it("a squash merge GitLab would refuse is refused before squash is stored", async () => {
    const gitlab = gitlabWrites(mergeReach({ squash: true }), {
      [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
      [projectRoute]: () => Response.json(gitlabProject({ squash_option: "never" })),
    });
    await expect(merge(gitlab.port, "squash")).resolves.toEqual({
      status: "refused",
      reason: "invalid",
    });
    expect(gitlab.writes()).toEqual([]);
  });

  it("a merge that needs a rebase refuses a moved head before rebasing, then answers the rebased head as stale", async () => {
    const moved = gitlabWrites(mergeReach({ rebase: true }), {
      [`GET ${mergeRequestPath}`]: () => Response.json(needsRebase({ sha: MOVED })),
      [projectRoute]: () => Response.json(gitlabProject({ merge_method: "ff" })),
    });
    await expect(merge(moved.port, "rebase")).resolves.toEqual({
      status: "stale",
      currentHeadSha: MOVED,
    });
    expect(moved.writes()).toEqual([]);

    const rebased = gitlabWrites(mergeReach({ rebase: true }), {
      [`GET ${mergeRequestPath}`]: inTurn([
        needsRebase(),
        needsRebase({ rebase_in_progress: true }),
        mergeRequest({ sha: REBASED, rebase_in_progress: false }),
      ]),
      [projectRoute]: () => Response.json(gitlabProject({ merge_method: "ff" })),
      [`PUT ${mergeRequestPath}/rebase`]: () =>
        Response.json({ rebase_in_progress: true }, { status: 202 }),
    });
    await expect(onClock(async () => merge(rebased.port, "rebase"))).resolves.toEqual({
      status: "stale",
      currentHeadSha: REBASED,
    });
    expect(rebased.writes()).toEqual([
      { method: "PUT", path: `${mergeRequestPath}/rebase`, body: undefined },
    ]);
    // Every read asks GitLab whether its rebase is still running.
    expect(
      rebased.sent
        .filter((item) => item.method === "GET" && item.path.startsWith(mergeRequestPath))
        .every((item) => item.path === `${mergeRequestPath}?include_rebase_in_progress=true`),
    ).toBe(true);
  });

  it("a rebase merge waits until GitLab reports the rebased head", async () => {
    // GitLab can read the rebase as finished before its job starts, and keeps
    // an earlier rebase's error until a new one replaces it.
    const earlier = { merge_error: "Rebase failed: earlier conflict" };
    const gitlab = gitlabWrites(mergeReach({ rebase: true }), {
      [`GET ${mergeRequestPath}`]: inTurn([
        needsRebase(earlier),
        needsRebase(earlier),
        needsRebase(earlier),
        mergeRequest({ ...earlier, sha: REBASED, rebase_in_progress: false }),
      ]),
      [projectRoute]: () => Response.json(gitlabProject({ merge_method: "rebase_merge" })),
      [`PUT ${mergeRequestPath}/rebase`]: () =>
        Response.json({ rebase_in_progress: true }, { status: 202 }),
    });
    await expect(onClock(async () => merge(gitlab.port))).resolves.toEqual({
      status: "stale",
      currentHeadSha: REBASED,
    });
    expect(gitlab.writes().map((item) => item.path)).toEqual([`${mergeRequestPath}/rebase`]);
  });

  it("a rebase GitLab reports as failed merges nothing", async () => {
    const failed = gitlabWrites(mergeReach({ rebase: true }), {
      [`GET ${mergeRequestPath}`]: inTurn([
        needsRebase(),
        needsRebase({ rebase_in_progress: true }),
        needsRebase({ merge_error: "Rebase failed: conflict in src/search.ts" }),
      ]),
      [projectRoute]: () => Response.json(gitlabProject({ merge_method: "ff" })),
      [`PUT ${mergeRequestPath}/rebase`]: () =>
        Response.json({ rebase_in_progress: true }, { status: 202 }),
    });
    await expect(onClock(async () => merge(failed.port, "rebase"))).resolves.toEqual({
      status: "refused",
      reason: "failed",
    });
    expect(failed.writes().map((item) => item.path)).toEqual([`${mergeRequestPath}/rebase`]);

    const endless = gitlabWrites(mergeReach({ rebase: true }), {
      [`GET ${mergeRequestPath}`]: inTurn([
        needsRebase(),
        needsRebase({ rebase_in_progress: true }),
      ]),
      [projectRoute]: () => Response.json(gitlabProject({ merge_method: "ff" })),
      [`PUT ${mergeRequestPath}/rebase`]: () =>
        Response.json({ rebase_in_progress: true }, { status: 202 }),
    });
    await expect(onClock(async () => merge(endless.port, "rebase"))).resolves.toEqual({
      status: "refused",
      reason: "failed",
    });
    expect(endless.writes().map((item) => item.path)).toEqual([`${mergeRequestPath}/rebase`]);

    for (const [status, reason] of [
      [403, "not-allowed"],
      [409, "failed"],
    ] as const) {
      const refused = gitlabWrites(mergeReach({ rebase: true }), {
        [`GET ${mergeRequestPath}`]: () => Response.json(needsRebase()),
        [projectRoute]: () => Response.json(gitlabProject({ merge_method: "ff" })),
        [`PUT ${mergeRequestPath}/rebase`]: () => Response.json({}, { status }),
      });
      await expect(merge(refused.port, "rebase")).resolves.toEqual({ status: "refused", reason });
      expect(refused.writes().map((item) => item.path)).toEqual([`${mergeRequestPath}/rebase`]);
    }
  });

  it("a squash merge on a fast-forward project rebases first", async () => {
    const gitlab = gitlabWrites(mergeReach({ squash: true, rebase: true }), {
      [`GET ${mergeRequestPath}`]: inTurn([
        needsRebase(),
        mergeRequest({ sha: REBASED, rebase_in_progress: false }),
      ]),
      [projectRoute]: () => Response.json(gitlabProject({ merge_method: "ff" })),
      [`PUT ${mergeRequestPath}/rebase`]: () =>
        Response.json({ rebase_in_progress: true }, { status: 202 }),
    });
    await expect(onClock(async () => merge(gitlab.port, "squash"))).resolves.toEqual({
      status: "stale",
      currentHeadSha: REBASED,
    });
    expect(gitlab.writes().map((item) => item.path)).toEqual([`${mergeRequestPath}/rebase`]);
  });

  it("a merge on a merge train project never rebases the branch, and joins the train as queued", async () => {
    const gitlab = gitlabWrites(mergeReach({ autoMerge: true, rebase: true }), {
      [`GET ${mergeRequestPath}`]: () => Response.json(needsRebase()),
      [projectRoute]: () =>
        Response.json(gitlabProject({ merge_method: "ff", merge_trains_enabled: true })),
      [`PUT ${mergeRequestPath}/merge`]: () =>
        Response.json(mergeRequest({ merge_when_pipeline_succeeds: true })),
    });
    await expect(merge(gitlab.port, "rebase")).resolves.toEqual({
      status: "queued",
      queue: { kind: "merge-train" },
    });
    expect(gitlab.writes()).toEqual([
      { method: "PUT", path: `${mergeRequestPath}/merge`, body: { sha: HEAD, auto_merge: true } },
    ]);
  });

  it("a merge request from a fork is never rebased", async () => {
    const gitlab = gitlabWrites(mergeReach({ rebase: true }), {
      [`GET ${mergeRequestPath}`]: () => Response.json(needsRebase({ source_project_id: 99 })),
      [projectRoute]: () => Response.json(gitlabProject({ merge_method: "ff" })),
    });
    await expect(merge(gitlab.port, "rebase")).resolves.toEqual({
      status: "refused",
      reason: "not-allowed",
    });
    expect(gitlab.writes()).toEqual([]);
  });

  it("a merge on a project without merge trains is never turned into auto-merge", async () => {
    const gitlab = gitlabWrites(mergeReach({ autoMerge: true }), {
      [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
      [projectRoute]: () => Response.json(gitlabProject()),
      [`PUT ${mergeRequestPath}/merge`]: () =>
        Response.json(mergeRequest({ merge_when_pipeline_succeeds: true })),
    });
    await expect(merge(gitlab.port)).resolves.toEqual({ status: "refused", reason: "failed" });
    expect(gitlab.writes()).toEqual([
      { method: "PUT", path: `${mergeRequestPath}/merge`, body: { sha: HEAD } },
    ]);
  });

  it("turning auto-merge on answers queued on a merge train project and enabled otherwise", async () => {
    const reach: ForgeWriteReach = {
      action: "auto-merge",
      number: 12,
      headSha: HEAD,
      squash: false,
    };
    for (const [project, answer, result] of [
      [gitlabProject(), { merge_when_pipeline_succeeds: true }, { status: "enabled" }],
      [
        gitlabProject({ merge_trains_enabled: true }),
        { merge_when_pipeline_succeeds: true },
        { status: "queued", queue: { kind: "merge-train" } },
      ],
      // GitLab merges at once when the pipeline already allows it.
      [gitlabProject(), { state: "merged" }, { status: "done" }],
    ] as const) {
      const gitlab = gitlabWrites(reach, {
        [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
        [projectRoute]: () => Response.json(project),
        [`PUT ${mergeRequestPath}/merge`]: () => Response.json(mergeRequest(answer)),
      });
      await expect(autoMerge(gitlab.port, true)).resolves.toEqual(result);
      expect(gitlab.writes()).toEqual([
        { method: "PUT", path: `${mergeRequestPath}/merge`, body: { sha: HEAD, auto_merge: true } },
      ]);
    }
  });

  it("a 200 that left auto-merge off answers refused", async () => {
    const gitlab = gitlabWrites(
      { action: "auto-merge", number: 12, headSha: HEAD, squash: false },
      {
        [`GET ${mergeRequestPath}`]: () => Response.json(mergeRequest()),
        [projectRoute]: () => Response.json(gitlabProject()),
        [`PUT ${mergeRequestPath}/merge`]: () =>
          Response.json(mergeRequest({ merge_when_pipeline_succeeds: false })),
      },
    );
    await expect(autoMerge(gitlab.port, true)).resolves.toEqual({
      status: "refused",
      reason: "failed",
    });
  });

  it("turning auto-merge on refuses while GitLab needs a rebase", async () => {
    const gitlab = gitlabWrites(
      { action: "auto-merge", number: 12, headSha: HEAD, squash: false },
      {
        [`GET ${mergeRequestPath}`]: () => Response.json(needsRebase()),
        [projectRoute]: () => Response.json(gitlabProject({ merge_method: "rebase_merge" })),
      },
    );
    await expect(autoMerge(gitlab.port, true)).resolves.toEqual({
      status: "refused",
      reason: "invalid",
    });
    expect(gitlab.writes()).toEqual([]);
  });

  it("turning auto-merge off re-reads the merge request rather than trusting the answer", async () => {
    const cancel = `${mergeRequestPath}/cancel_merge_when_pipeline_succeeds`;
    const reach: ForgeWriteReach = { action: "auto-merge-off", number: 12 };
    const on = mergeRequest({ merge_when_pipeline_succeeds: true });
    const off = mergeRequest({ merge_when_pipeline_succeeds: false });

    const dropped = gitlabWrites(reach, {
      [`GET ${mergeRequestPath}`]: inTurn([on, off]),
      [`POST ${cancel}`]: () => Response.json({ status: "success" }, { status: 201 }),
    });
    await expect(autoMerge(dropped.port, false)).resolves.toEqual({ status: "disabled" });
    expect(dropped.writes()).toEqual([{ method: "POST", path: cancel, body: undefined }]);

    // GitLab 19.4 answers 201 even when it kept auto-merge on.
    const kept = gitlabWrites(reach, {
      [`GET ${mergeRequestPath}`]: () => Response.json(on),
      [`POST ${cancel}`]: () =>
        Response.json(
          { status: "error", message: "Can't cancel the automatic merge", http_status: 406 },
          { status: 201 },
        ),
    });
    await expect(autoMerge(kept.port, false)).resolves.toEqual({
      status: "refused",
      reason: "failed",
    });

    const already = gitlabWrites(reach, {
      [`GET ${mergeRequestPath}`]: () => Response.json(off),
    });
    await expect(autoMerge(already.port, false)).resolves.toEqual({ status: "disabled" });
    expect(already.writes()).toEqual([]);

    const notAllowed = gitlabWrites(reach, {
      [`GET ${mergeRequestPath}`]: () => Response.json(on),
      [`POST ${cancel}`]: () => Response.json({}, { status: 401 }),
    });
    await expect(autoMerge(notAllowed.port, false)).resolves.toEqual({
      status: "refused",
      reason: "not-allowed",
    });
  });

  it("the viewer's merge permission comes from GitLab's can_merge", async () => {
    for (const [canMerge, canApprove] of [
      [true, false],
      [false, true],
    ] as const) {
      const { port } = gitlab({
        [detailRoute]: () => Response.json(single({ user: { can_merge: canMerge } })),
        [`GET ${mergeRequestPath}/approvals`]: () =>
          Response.json({ user_can_approve: canApprove, user_has_approved: false }),
      });
      await expect(
        gitlabForgeAdapter().viewerPermissions?.(
          { repository, changeRequest: { number: 12 } },
          port(),
          signal,
        ),
      ).resolves.toEqual({
        status: "read",
        permissions: { merge: canMerge, approve: canApprove, pushToHead: false },
      });
    }
  });

  it("an older commit's pipeline reads as pending for the current head", async () => {
    const graphqlQueries: string[] = [];
    const { port } = gitlab({
      [detailRoute]: () =>
        Response.json(
          single({ head_pipeline: { id: 400, sha: OLDER, status: "success", project_id: 7 } }),
        ),
      [projectRoute]: () => Response.json(gitlabProject()),
      "POST /api/graphql": (_request, body) => {
        graphqlQueries.push((JSON.parse(body) as { query: string }).query);
        return Response.json({
          data: {
            project: { mergeRequest: { approvedBy: { nodes: [] }, reviewers: { nodes: [] } } },
          },
        });
      },
    });
    const result = await read(port());
    if (result.status !== "read") throw new Error("not read");
    expect(result.checks).toEqual([
      { name: "Pipeline for the current head", kind: "run", state: "pending", required: true },
    ]);
    expect(result.changeRequest.checks).toBe("pending");
    expect(graphqlQueries.every((query) => !query.includes("jobs"))).toBe(true);
  });

  it("a merge request with no pipeline has no checks only where GitLab merges without one", async () => {
    const checks = async (project: Record<string, unknown> | undefined, withheld = false) => {
      const { port } = gitlab({
        [detailRoute]: () => Response.json(single({ head_pipeline: withheld ? undefined : null })),
        ...(project === undefined ? {} : { [projectRoute]: () => Response.json(project) }),
        "POST /api/graphql": () =>
          Response.json({
            data: {
              project: {
                mergeRequest: {
                  approvedBy: { nodes: [] },
                  reviewers: { nodes: [] },
                  headPipeline: null,
                },
              },
            },
          }),
      });
      const result = await read(port());
      if (result.status !== "read") throw new Error("not read");
      return result.checks;
    };
    await expect(checks(gitlabProject())).resolves.toEqual([]);
    await expect(checks(gitlabProject(), true)).resolves.toBeUndefined();
    await expect(
      checks(gitlabProject({ only_allow_merge_if_pipeline_succeeds: true })),
    ).resolves.toBeUndefined();
    await expect(checks(undefined)).resolves.toBeUndefined();
  });

  it("an observation reads GitLab's auto-merge and train from the merge request as it is now", async () => {
    const observe = async (own: Record<string, unknown>, project: Record<string, unknown>) => {
      const { port } = gitlab({
        [detailRoute]: () => Response.json(single(own)),
        [projectRoute]: () => Response.json(gitlabProject(project)),
        [`GET ${mergeRequestPath}/discussions`]: () =>
          Response.json([
            {
              id: "d1",
              notes: [
                {
                  body: "Why?",
                  system: false,
                  resolvable: true,
                  resolved: false,
                  author: { username: "grace" },
                },
              ],
            },
          ]),
        "POST /api/graphql": () =>
          Response.json({
            data: {
              project: {
                mergeRequest: {
                  approvedBy: { nodes: [{ username: "grace" }] },
                  reviewers: { nodes: [] },
                  headPipeline: {
                    id: "gid://gitlab/Ci::Pipeline/501",
                    status: "FAILED",
                    jobs: {
                      pageInfo: { hasNextPage: false },
                      nodes: [{ name: "test", status: "FAILED", allowFailure: false }],
                    },
                  },
                },
              },
            },
          }),
      });
      return gitlabForgeAdapter().observe?.(
        { repository, changeRequest: { number: 12 } },
        port(),
        signal,
      );
    };
    const dropped = await observe({ merge_when_pipeline_succeeds: false }, {});
    if (dropped?.status !== "observed") throw new Error("not observed");
    expect(dropped.autoMerge).toBe(false);
    expect(dropped.changeRequest.queue).toBeUndefined();
    expect(dropped.reviewDecision).toBe("approved");
    expect(dropped.unresolvedThreads.map((thread) => thread.id)).toEqual(["d1"]);
    expect(dropped.checks.map(({ name, state, required }) => ({ name, state, required }))).toEqual([
      { name: "test", state: "failed", required: true },
    ]);

    const held = await observe(
      { merge_when_pipeline_succeeds: true },
      { merge_trains_enabled: true },
    );
    if (held?.status !== "observed") throw new Error("not observed");
    expect(held.autoMerge).toBe(true);
    expect(held.changeRequest.queue).toEqual({ kind: "merge-train" });
  });
});

describe("GitLab watch activity", () => {
  const project = `GET /api/v4/projects/${encoded}`;
  const members = `${project}/members/all`;
  const jobs = `${project}/pipelines/501/jobs`;
  const discussions = `${detailRoute}/discussions`;
  const notes = `${detailRoute}/notes`;
  const at = "2026-12-16T10:01:00.123Z";
  const note = (id: number, authorId = id) => ({
    id,
    created_at: at,
    body: "Feedback",
    system: false,
    internal: false,
    resolvable: false,
    author: { id: authorId, username: `user${authorId}` },
  });
  const mr = (changes: Record<string, unknown> = {}) =>
    single({
      merge_when_pipeline_succeeds: false,
      labels: ["Ready to ship"],
      target_branch: "release/2",
      head_pipeline: { id: 501, project_id: 7, sha: HEAD, status: "success" },
      ...changes,
    });
  const job = { id: 31, name: "Build / Linux", status: "success", allow_failure: false };
  const getReview = (changes: Record<string, unknown> = {}) =>
    Response.json({
      data: { project: { mergeRequest: graphqlNode(12, changes) } },
    });
  function fixture(routes: Readonly<Record<string, Route>> = {}) {
    const { port, fetch } = gitlab({
      [detailRoute]: () => Response.json(mr()),
      [project]: () => Response.json({ id: 7, merge_trains_enabled: true }),
      [notes]: () => Response.json([]),
      [discussions]: () => Response.json([]),
      [jobs]: () => Response.json([job]),
      [`${project}/pipelines/501/trigger_jobs`]: () => Response.json([]),
      "POST /api/graphql": () => getReview(),
      ...routes,
    });
    const observe = (activity = true) =>
      gitlabForgeAdapter().observe?.(
        { repository, changeRequest: { number: 12 }, ...(activity ? { activity: true } : {}) },
        port(),
        signal,
      );
    return { observe, fetch };
  }

  it("reports a merge-train removal from GitLab's system note with its reason", async () => {
    const removal = "removed this merge request from the merge train";
    const { observe } = fixture({
      [notes]: () =>
        Response.json([
          { ...note(5), system: true, body: `${removal} because pipeline failed` },
          { ...note(4), system: true, body: removal },
          { ...note(3), system: true, body: "started a [merge train](https://code.acme.io/train)" },
          { ...note(2), body: removal },
          {
            ...note(1),
            system: true,
            body: "aborted automatic add to merge train because checks failed",
          },
        ]),
    });
    await expect(observe()).resolves.toMatchObject({
      status: "observed",
      changeRequest: {
        forgeId: "9012",
        baseBranch: "release/2",
        labels: ["Ready to ship"],
        checks: "passing",
        review: "none",
      },
      activity: {
        complete: true,
        checksComplete: true,
        reviewComplete: true,
        discussionsComplete: true,
        mergeBlockers: [],
        comments: [{ id: "2", at, body: removal, authorRole: "outside" }],
        queueEnqueues: [{ id: "3", at }],
        queueRemovals: [
          { id: "5", at, reason: "pipeline failed" },
          { id: "4", at },
          { id: "1", at, reason: "checks failed" },
        ],
      },
    });
  });

  it("reports need_rebase as behind and a blocking manual job as awaiting approval", async () => {
    const { observe } = fixture({
      [detailRoute]: () => Response.json(mr({ detailed_merge_status: "need_rebase" })),
      [jobs]: () => Response.json([job, { ...job, id: 32, name: "deploy", status: "manual" }]),
    });
    await expect(observe()).resolves.toMatchObject({
      checks: [
        { name: job.name, state: "passed", required: true, jobId: "31", runId: "501" },
        { name: "deploy", state: "awaiting-approval", required: true },
      ],
      activity: { behind: true, workflowApproval: true, mergeBlockers: ["rebase"] },
    });
    const optional = fixture({
      [jobs]: () => Response.json([{ ...job, status: "manual", allow_failure: true }]),
    });
    await expect(optional.observe()).resolves.toMatchObject({
      checks: [{ state: "skipped", required: false }],
      activity: { workflowApproval: false, complete: true },
    });
  });

  it("marks a comment from a project member as member and any other as outside", async () => {
    const feedback = { ...note(1), resolvable: true, resolved: false };
    const member = (id: number, extra: Record<string, unknown> = {}) =>
      Response.json({
        id,
        username: `user${id}`,
        state: "active",
        access_level: 30,
        ...extra,
      });
    const { observe, fetch } = fixture({
      [notes]: () =>
        Response.json([
          feedback,
          note(2),
          note(3),
          note(4),
          note(5),
          note(6),
          note(7),
          { ...note(8), internal: true },
          { ...note(9), author: { id: 9, username: "project_9_bot" } },
          note(10, 1),
        ]),
      [discussions]: () =>
        Response.json([
          { id: "inline", notes: [feedback] },
          { id: "untrusted", notes: [{ ...note(2), resolvable: true, resolved: false }] },
          {
            id: "comment",
            individual_note: true,
            notes: [{ ...note(3), resolvable: true, resolved: false }],
          },
          { id: "private", notes: [{ ...feedback, id: 8, internal: true }] },
        ]),
      [`${members}/1`]: () => member(1),
      [`${members}/2`]: () => member(2, { access_level: 20, bot: true }),
      [`${members}/3`]: () => member(3, { access_level: 10, user_type: "project_bot" }),
      [`${members}/4`]: () => member(4, { access_level: 20, user_type: "group_bot" }),
      [`${members}/5`]: () => member(1),
      [`${members}/6`]: () => member(6, { state: "blocked" }),
      [`${members}/7`]: () => new Response(null, { status: 403 }),
    });
    const answer = await observe();
    if (answer?.status !== "observed") throw new Error("not observed");
    expect(answer.activity?.comments.map(({ id, authorRole }) => [id, authorRole])).toEqual([
      ["1", "member"],
      ["2", "outside"],
      ["3", "bot"],
      ["4", "bot"],
      ["5", "outside"],
      ["6", "outside"],
      ["7", "outside"],
      ["9", "outside"],
      ["10", "member"],
    ]);
    expect(answer.activity?.comments[0]?.threadId).toBe("inline");
    expect(answer.unresolvedThreads).toMatchObject([
      { id: "inline", authorRole: "member" },
      { id: "untrusted", authorRole: "outside" },
    ]);
    expect(
      fetch.mock.calls.filter(([request]) => request.url.includes("/members/all/1")),
    ).toHaveLength(1);
    expect(fetch.mock.calls.some(([request]) => request.url.endsWith("/members/all/8"))).toBe(
      false,
    );
  });

  it("ignores notes and reviews for a different merge request before reading authors", async () => {
    const { observe, fetch } = fixture({
      [notes]: () =>
        Response.json([
          { ...note(1), project_id: 8 },
          { ...note(2), noteable_id: 9013 },
          { ...note(3), noteable_iid: 13 },
        ]),
      [discussions]: () =>
        Response.json([
          {
            id: "foreign",
            notes: [{ ...note(4), project_id: 8, resolvable: true, resolved: false }],
          },
        ]),
      "POST /api/graphql": () =>
        getReview({ iid: "13", approvedBy: { nodes: [{ username: "ada" }] } }),
    });
    await expect(observe()).resolves.toMatchObject({
      status: "observed",
      unresolvedThreads: [],
      activity: {
        comments: [],
        complete: false,
        reviewComplete: false,
        discussionsComplete: false,
      },
    });
    expect(fetch.mock.calls.some(([request]) => request.url.includes("/members/"))).toBe(false);
  });

  it("reports a merged head and its commit even when there are no checks or labels", async () => {
    const sha = "c".repeat(40);
    const { observe } = fixture({
      [project]: () => Response.json({ id: 7, only_allow_merge_if_pipeline_succeeds: false }),
      [detailRoute]: () =>
        Response.json(
          mr({ state: "merged", merge_commit_sha: sha, head_pipeline: null, labels: [] }),
        ),
    });
    await expect(observe()).resolves.toMatchObject({
      status: "observed",
      changeRequest: { state: "merged", labels: [] },
      checks: [],
      activity: { mergeCommit: sha, checksComplete: true },
    });
  });

  it("reads at most the latest 100 notes and 20 distinct project members per activity call", async () => {
    const { observe, fetch } = fixture({
      [notes]: () =>
        Response.json(
          Array.from({ length: 101 }, (_, i) => note(i + 1)),
          { headers: { "x-next-page": "2" } },
        ),
      [`${members}/21`]: () =>
        Response.json({ id: 21, username: "user21", access_level: 40, state: "active" }),
    });
    await observe(false);
    expect(fetch.mock.calls.some(([r]) => /\/members\/|\/notes|\/jobs/.test(r.url))).toBe(false);
    const answer = await observe();
    if (answer?.status !== "observed") throw new Error("not observed");
    expect(answer.activity?.comments).toHaveLength(100);
    expect(answer.activity?.complete).toBe(false);
    expect(answer.activity?.comments[20]?.authorRole).toBe("outside");
    expect(fetch.mock.calls.filter(([r]) => r.url.includes("/notes")).map(([r]) => r.url)).toEqual([
      `https://code.acme.io${mergeRequestPath}/notes?sort=desc&order_by=created_at&per_page=100`,
    ]);
    expect(
      fetch.mock.calls.filter(([r]) => r.url.includes("/members/")).map(([r]) => r.url),
    ).toEqual(
      Array.from(
        { length: 20 },
        (_, i) => `https://code.acme.io/api/v4/projects/${encoded}/members/all/${i + 1}`,
      ),
    );
  });

  it("distinguishes missing checks, labels and reviews and a failed later discussion page from an empty read", async () => {
    const { observe } = fixture({
      [detailRoute]: () => Response.json(mr({ labels: null, head_pipeline: undefined })),
      "POST /api/graphql": () => getReview({ approvedBy: null }),
      [discussions]: (request) =>
        new URL(request.url).searchParams.get("page") === "1"
          ? Response.json([{ id: "top", notes: [note(1)] }], { headers: { "x-next-page": "2" } })
          : new Response(null, { status: 500 }),
    });
    const answer = await observe();
    if (answer?.status !== "observed") throw new Error("not observed");
    expect(answer.changeRequest.labels).toBeUndefined();
    expect(answer.changeRequest.checks).toBeUndefined();
    expect(answer.changeRequest.review).toBeUndefined();
    expect(answer.activity).toMatchObject({
      complete: false,
      checksComplete: false,
      reviewComplete: false,
      discussionsComplete: false,
    });
    expect(answer.activity?.mergeBlockers).not.toEqual([]);
  });

  it("withholds readiness for partial reviewers, invalid jobs and unknown merge status", async () => {
    for (const routes of [
      { [detailRoute]: () => Response.json(mr({ reviewers: [{ username: "absent" }] })) },
      { [jobs]: () => Response.json([{ ...job, allow_failure: null }]) },
      { [detailRoute]: () => Response.json(mr({ detailed_merge_status: "checking" })) },
      { [detailRoute]: () => Response.json(mr({ draft: undefined })) },
      { [notes]: () => new Response(null, { status: 503 }) },
      { [discussions]: () => Response.json([{ id: "partial", notes: [] }]) },
    ]) {
      const answer = await fixture(routes).observe();
      if (answer?.status !== "observed") throw new Error("not observed");
      expect(answer.activity).toBeDefined();
      expect(answer.activity?.mergeBlockers).not.toEqual([]);
    }
  });

  it("rejects a replacement pipeline with the same SHA or a push during the read", async () => {
    for (const update of [
      { sha: "c".repeat(40) },
      { head_pipeline: { ...single().head_pipeline, id: 502, status: "success" } },
      { target_branch: "other" },
      { id: 9031 },
    ]) {
      let reads = 0;
      const { observe } = fixture({
        [detailRoute]: () => Response.json(mr(++reads === 1 ? {} : update)),
      });
      await expect(observe()).resolves.toMatchObject({ status: "unavailable" });
    }
  });

  it("preserves rate limits and lost sign-in on secondary reads", async () => {
    for (const path of [jobs, discussions, "POST /api/graphql", notes, `${members}/1`]) {
      for (const status of [429, 401]) {
        const { observe } = fixture({
          [notes]: () => Response.json([note(1)]),
          [path]: () => new Response(null, { status, headers: { "retry-after": "42" } }),
        });
        await expect(observe(), path).resolves.toEqual(
          status === 401
            ? { status: "unavailable", reason: "signed-out" }
            : { status: "unavailable", reason: "rate-limited", retryAfterSeconds: 42 },
        );
      }
    }
  });
});
