import { describe, expect, it } from "vitest";
import {
  decodeGithubActionsSourceRead,
  decodeGithubActionsSourceResult,
  readGithubActionsSource,
  type GithubActionsSourceRead,
} from "./githubActionsSource";

const repository = { id: 777, nodeId: "R_fixture777", owner: "fixture-owner", name: "repo" };
const request = {
  credentialRef: "55000000-0000-4000-8000-000000000001",
  clientId: "owned-app",
  secretRef: "55000000-0000-4000-8000-000000000002",
  accountId: "12345",
  kind: "runs",
  repository,
  page: 1,
};
const result = {
  kind: "page",
  accountId: "12345",
  repository,
  totalCount: 1,
  runs: [
    {
      id: 456,
      attempt: 2,
      workflowId: 89,
      headSha: "a".repeat(40),
      branch: "development",
      conclusion: "failure",
      createdAt: "2026-11-03T10:00:00Z",
      updatedAt: "2026-11-03T10:01:00Z",
      url: "https://github.com/fixture-owner/repo/actions/runs/456",
    },
  ],
};

describe("closed GitHub Actions broker metadata", () => {
  it("decodes only a selected source read and completed-attempt metadata, not arbitrary HTTP", () => {
    expect(decodeGithubActionsSourceRead(request)).toEqual(request);
    expect(decodeGithubActionsSourceResult(result)).toEqual(result);
  });
  it.each([
    { ...request, url: "https://other.invalid" },
    { ...request, method: "POST" },
    { ...request, headers: { authorization: "synthetic" } },
    { ...request, accountId: "9007199254740992" },
    { ...request, secretRef: "guessed" },
    { ...request, page: 6 },
    { ...request, repository: { ...repository, owner: "user@host" } },
    { ...request, repository: { ...repository, name: "../another" } },
    { ...request, repository: { ...repository, id: Number.MAX_SAFE_INTEGER + 1 } },
    { ...request, branch: "bad\nbranch" },
    { ...request, workflowId: 0 },
  ])("refuses an invalid or broadened private request %#", (value) => {
    expect(decodeGithubActionsSourceRead(value)).toBeUndefined();
  });
  it.each([
    { ...result, accessToken: "must-never-escape" },
    { ...result, credentialRef: request.credentialRef },
    { ...result, nextPage: 7 },
    { ...result, totalCount: -1 },
    { ...result, runs: [{ ...result.runs[0], attempt: 0 }] },
    { ...result, runs: [{ ...result.runs[0], id: Number.MAX_SAFE_INTEGER + 1 }] },
    { ...result, runs: [{ ...result.runs[0], logs_url: "https://other.invalid" }] },
    {
      ...result,
      runs: [{ ...result.runs[0], url: "https://github.com/other/repo/actions/runs/456" }],
    },
    { ...result, runs: [{ ...result.runs[0], branch: "bad\0branch" }] },
    { ...result, runs: [{ ...result.runs[0], createdAt: "not-a-date" }] },
  ])("refuses excess, mismatched or malformed metadata %#", (value) => {
    expect(decodeGithubActionsSourceResult(value)).toBeUndefined();
  });
});

const owner = {
  credentialRef: request.credentialRef,
  clientId: request.clientId,
  secretRef: request.secretRef,
  accountId: request.accountId,
};
const openedRequest = (items: "issues" | "pull-requests", page = 1) =>
  ({ ...owner, kind: "opened-items", repository, items, page }) as const;
const issueRow = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  state: "open",
  title: `Issue ${number}`,
  user: { login: "stranger", email: "never-expose@example.invalid" },
  labels: [{ name: "bug", color: "ff0000" }],
  created_at: "2026-12-07T16:00:09Z",
  html_url: `https://github.com/fixture-owner/repo/issues/${number}`,
  repository_url: "https://api.github.com/repos/fixture-owner/repo",
  body: "Steps\nto reproduce",
  ...extra,
});
const pullRow = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  state: "open",
  title: `Pull ${number}`,
  user: { login: "stranger" },
  labels: [],
  created_at: "2026-12-07T16:00:09Z",
  html_url: `https://github.com/fixture-owner/repo/pull/${number}`,
  body: null,
  draft: false,
  base: { ref: "main", repo: { id: 777 } },
  head: { ref: "automation/abc", repo: { id: 777 } },
  ...extra,
});

/** A GitHub that answers identity, the repository and one list, recording every request. */
function github(list: () => Response) {
  const calls: URL[] = [];
  const fetchPort = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.href === "https://api.github.com/user") return Response.json({ id: 12345 });
    if (url.pathname === "/repos/fixture-owner/repo")
      return Response.json({
        id: 777,
        node_id: "R_fixture777",
        name: "repo",
        owner: { login: "fixture-owner" },
      });
    return list();
  }) as typeof fetch;
  return {
    calls,
    read: (input: GithubActionsSourceRead) =>
      readGithubActionsSource({
        request: input,
        accessToken: "synthetic-access",
        fetch: fetchPort,
        signal: new AbortController().signal,
        current: async () => true,
        now: () => Date.parse("2026-12-07T16:00:00Z"),
      }),
  };
}

describe("recently opened issues and pull requests through the broker", () => {
  it("decodes an opened-items read and refuses a URL or any extra key", () => {
    expect(decodeGithubActionsSourceRead(openedRequest("issues"))).toEqual(openedRequest("issues"));
    expect(decodeGithubActionsSourceRead(openedRequest("pull-requests"))).toEqual(
      openedRequest("pull-requests"),
    );
    for (const broadened of [
      { ...openedRequest("issues"), url: "https://api.github.com/repos/other/repo/issues" },
      { ...openedRequest("issues"), labels: "bug" },
      { ...openedRequest("issues"), page: 6 },
      { ...openedRequest("issues"), query: "is:open" },
      { ...openedRequest("issues"), items: "commits" },
      { ...openedRequest("issues"), headers: { accept: "text/plain" } },
    ])
      expect(decodeGithubActionsSourceRead(broadened)).toBeUndefined();
    const result = {
      kind: "opened-items",
      accountId: "12345",
      repository,
      atLimit: false,
      items: [
        {
          number: 7,
          pullRequest: false,
          open: true,
          title: "Title",
          author: "stranger",
          labels: ["bug"],
          createdAt: "2026-12-07T16:00:09Z",
          url: "https://github.com/fixture-owner/repo/issues/7",
          body: "line\nline",
          bodyTruncated: false,
        },
      ],
    };
    expect(decodeGithubActionsSourceResult(result)).toEqual(result);
    for (const excess of [
      { ...result, token: "never" },
      { ...result, items: [{ ...result.items[0], email: "never" }] },
      { ...result, items: [{ ...result.items[0], url: "https://github.com/other/repo/issues/7" }] },
      { ...result, items: [{ ...result.items[0], title: "bad\0title" }] },
      { ...result, items: [result.items[0], result.items[0]] },
    ])
      expect(decodeGithubActionsSourceResult(excess)).toBeUndefined();
  });

  it("reads the page the caller names and still refuses any other caller value", async () => {
    expect(decodeGithubActionsSourceRead(openedRequest("pull-requests", 5))).toEqual(
      openedRequest("pull-requests", 5),
    );
    const { page: _page, ...withoutPage } = openedRequest("issues");
    for (const refused of [
      withoutPage,
      openedRequest("issues", 0),
      openedRequest("issues", 6),
      { ...openedRequest("issues"), page: 1.5 },
      { ...openedRequest("issues"), page: "2" },
      { ...openedRequest("issues", 2), per_page: 500 },
    ])
      expect(decodeGithubActionsSourceRead(refused)).toBeUndefined();
    const pulls = github(() => Response.json([pullRow(3)]));
    await pulls.read(openedRequest("pull-requests", 3));
    expect(Object.fromEntries(pulls.calls[2]?.searchParams ?? [])).toEqual({
      state: "all",
      sort: "created",
      direction: "desc",
      per_page: "50",
      page: "3",
    });
  });

  it("asks for the hundred newest issues, or the fifty newest pull requests, after confirming account and repository", async () => {
    const issues = github(() => Response.json([issueRow(2), issueRow(1)]));
    expect(await issues.read(openedRequest("issues"))).toMatchObject({
      kind: "opened-items",
      atLimit: false,
      items: [{ number: 2 }, { number: 1 }],
    });
    expect(issues.calls.map((url) => url.pathname)).toEqual([
      "/user",
      "/repos/fixture-owner/repo",
      "/repos/fixture-owner/repo/issues",
    ]);
    expect(Object.fromEntries(issues.calls[2]?.searchParams ?? [])).toEqual({
      state: "all",
      sort: "created",
      direction: "desc",
      per_page: "100",
      page: "1",
    });
    const pulls = github(() =>
      Response.json(Array.from({ length: 50 }, (_, index) => pullRow(100 - index))),
    );
    const page = await pulls.read(openedRequest("pull-requests"));
    expect(page).toMatchObject({ kind: "opened-items", atLimit: true });
    expect(pulls.calls[2]?.pathname).toBe("/repos/fixture-owner/repo/pulls");
    expect(pulls.calls[2]?.searchParams.get("per_page")).toBe("50");
    if (page.kind !== "opened-items") throw new Error("Expected a page");
    expect(page.items[0]).toEqual({
      number: 100,
      pullRequest: true,
      open: true,
      title: "Pull 100",
      author: "stranger",
      labels: [],
      createdAt: "2026-12-07T16:00:09Z",
      url: "https://github.com/fixture-owner/repo/pull/100",
      body: "",
      bodyTruncated: false,
      draft: false,
      baseBranch: "main",
      headBranch: "automation/abc",
      headInRepository: true,
    });
    const linked = github(
      () =>
        new Response(JSON.stringify([issueRow(1)]), {
          headers: {
            link: '<https://api.github.com/repositories/777/issues?page=2>; rel="next"',
          },
        }),
    );
    expect(await linked.read(openedRequest("issues"))).toMatchObject({ atLimit: true });
    const changed = github(() => Response.json([]));
    expect(
      await changed.read({
        ...openedRequest("issues"),
        repository: { ...repository, id: 778 },
      }),
    ).toEqual({ kind: "refused", reason: "repository-changed" });
    expect(changed.calls).toHaveLength(2);
  });

  it("marks a pull request in the issues list instead of dropping it", async () => {
    const issues = github(() =>
      Response.json([
        issueRow(3, {
          html_url: "https://github.com/fixture-owner/repo/pull/3",
          pull_request: { url: "https://api.github.com/repos/fixture-owner/repo/pulls/3" },
        }),
        issueRow(2, { state: "closed" }),
      ]),
    );
    expect(await issues.read(openedRequest("issues"))).toMatchObject({
      items: [
        { number: 3, pullRequest: true, url: "https://github.com/fixture-owner/repo/pull/3" },
        { number: 2, pullRequest: false, open: false },
      ],
    });
  });

  it("cleans and cuts an odd title and body instead of failing the read, keeping the body's line breaks", async () => {
    const long = `${"x".repeat(65_535)}😀tail`;
    const issues = github(() =>
      Response.json([
        issueRow(5, {
          title: `  \u001b[31mred\u0007 ${"t".repeat(400)}`,
          user: { login: "bad\nlogin" },
          labels: [
            { name: "needs\ttriage" },
            "plain",
            { name: "\u0000" },
            { name: "a\u202edc\u200bb\u0085\u2066x\u061c\ufeff" },
          ],
          body: "first\r\nsecond\tcolumn\u0000end",
        }),
        issueRow(4, { body: long, title: null, user: null }),
      ]),
    );
    const page = await issues.read(openedRequest("issues"));
    if (page.kind !== "opened-items") throw new Error(`Expected a page, got ${page.kind}`);
    const [odd, huge] = page.items;
    expect(odd?.title.startsWith(" [31mred  t".trim())).toBe(true);
    expect(odd?.title.length).toBeLessThanOrEqual(256);
    expect(odd?.author).toBe("bad login");
    // Bidi overrides and zero-width characters go; a C1 control becomes a space.
    expect(odd?.labels).toEqual(["needs triage", "plain", "adcb x"]);
    expect(odd?.body).toBe("first\nsecond\tcolumn end");
    expect(odd?.bodyTruncated).toBe(false);
    expect(huge).toMatchObject({ title: "", author: "", bodyTruncated: true });
    // The cut never leaves half of a surrogate pair behind.
    expect(huge?.body).toBe("x".repeat(65_535));
    expect(decodeGithubActionsSourceResult(page)).toEqual(page);
  });

  it.each([
    [
      "another repository",
      () => [issueRow(1, { repository_url: "https://api.github.com/repos/other/repo" })],
      "issues",
    ],
    [
      "a pull request based elsewhere",
      () => [pullRow(1, { base: { ref: "main", repo: { id: 9 } } })],
      "pull-requests",
    ],
    ["a malformed number", () => [issueRow(0)], "issues"],
    ["a repeated number", () => [issueRow(1), issueRow(1)], "issues"],
    [
      "a foreign address",
      () => [issueRow(1, { html_url: "https://example.invalid/issues/1" })],
      "issues",
    ],
    ["a malformed time", () => [issueRow(1, { created_at: "yesterday" })], "issues"],
    [
      "more rows than asked for",
      () => Array.from({ length: 51 }, (_, index) => pullRow(index + 1)),
      "pull-requests",
    ],
  ] as const)("refuses the read when a row has %s", async (_name, rows, items) => {
    const source = github(() => Response.json(rows()));
    expect(await source.read(openedRequest(items))).toEqual({
      kind: "refused",
      reason: "source-unavailable",
    });
  });

  it("reports a rate limit as retryable with its delay", async () => {
    const limited = github(
      () =>
        new Response("{}", {
          status: 403,
          headers: { "x-ratelimit-remaining": "0", "retry-after": "90" },
        }),
    );
    expect(await limited.read(openedRequest("issues"))).toEqual({
      kind: "refused",
      reason: "rate-limited",
      retryAfterSeconds: 90,
    });
  });
});
