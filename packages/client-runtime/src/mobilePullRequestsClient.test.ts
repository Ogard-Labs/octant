import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  actOnMobilePullRequest,
  listMobilePullRequests,
  loadMobilePullRequestDetail,
  readMobileGithubLogin,
  readMobileForgeAccounts,
  readMobilePullRequestActionContext,
  setMobilePullRequestBabysit,
  startMobilePullRequestImplementationThread,
} from "./mobilePullRequestsClient";

const hostId = "11111111-1111-4111-8111-111111111111";
const projectId = "20000000-0000-4000-8000-000000000002";

const view = {
  version: 1,
  query: { version: 1 },
  projects: [
    {
      kind: "connected",
      projectId,
      projectName: "Octant",
      repositoryOwner: "octocat",
      repositoryName: "octant",
    },
  ],
  rows: [
    {
      projectId,
      projectName: "Octant",
      repositoryOwner: "octocat",
      repositoryName: "octant",
      number: 812,
      title: "Polish the review loop",
      draft: false,
      state: "open",
      mergeability: "mergeable",
      author: "octocat",
      baseBranch: "main",
      headBranch: "feature/review-loop",
      updatedAt: "2026-11-20T09:00:00Z",
      checks: "failing",
      review: "approved",
      failingChecks: [{ name: "typecheck" }],
      linkedThreads: [{ threadId: "60000000-0000-4000-8000-000000000001", title: "Review loop" }],
    },
  ],
  repositoriesTruncated: false,
  pullRequestsTruncated: true,
  freshness: { status: "fresh" },
  generatedAt: "2026-11-20T09:01:00.000Z",
};

function host(answer: () => Response | Promise<Response>) {
  const sent: Array<{ path: string; body: unknown; contentType: string | undefined }> = [];
  const transport: MobileRemoteTransport = {
    hostId,
    authenticatedFetch: async (request) => {
      sent.push({
        path: request.path,
        body: JSON.parse(String(request.body)),
        contentType: request.contentType,
      });
      return answer();
    },
  };
  return { transport, sent };
}

describe("listing a computer's pull requests from the phone", () => {
  it("reads the cached overview for every Project, and asks for a refresh of all of them on pull", async () => {
    const { transport, sent } = host(() => Response.json(view));
    const cached = await listMobilePullRequests(transport);
    const refreshed = await listMobilePullRequests(transport, { refresh: true });

    expect(sent).toEqual([
      {
        path: "/api/code/project-pull-requests",
        body: { version: 1 },
        contentType: "application/json",
      },
      {
        path: "/api/code/project-pull-requests/refresh",
        body: { kind: "refresh-all" },
        contentType: "application/json",
      },
    ]);
    expect(cached).toMatchObject({ status: "ready", hostId, truncated: true });
    expect(cached.status === "ready" ? cached.rows.map((row) => row.number) : []).toEqual([812]);
    expect(refreshed.status).toBe("ready");
  });

  it("says a computer refused, could not be reached, or answered unreadably, as values", async () => {
    expect(
      (await listMobilePullRequests(host(() => new Response("", { status: 403 })).transport))
        .status,
    ).toBe("refused");
    expect(
      (await listMobilePullRequests(host(() => new Response("", { status: 503 })).transport))
        .status,
    ).toBe("unavailable");
    expect(
      (
        await listMobilePullRequests(
          host(() => {
            throw new TypeError("offline");
          }).transport,
        )
      ).status,
    ).toBe("unavailable");
    expect(
      (await listMobilePullRequests(host(() => Response.json({ rows: "nope" })).transport)).status,
    ).toBe("unavailable");
  });
});

describe("Babysit from the phone", () => {
  const threadId = "60000000-0000-4000-8000-000000000001";
  const target = { projectId, repositoryOwner: "octocat", repositoryName: "octant", number: 812 };
  const stoppedAt = "2026-11-26T08:00:00.000Z";
  const switchesView = (autoFix: unknown) => ({
    version: 1,
    target,
    mergeWhenReady: { status: "off" },
    autoFix,
    generatedAt: "2026-11-26T09:00:00.000Z",
  });
  function host(answers: Record<string, (body: unknown) => Response>) {
    const sent: Array<{ readonly path: string; readonly body: unknown }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ path, body }) => {
        const parsed: unknown = body === undefined ? undefined : JSON.parse(String(body));
        sent.push({ path, body: parsed });
        const answer = answers[path];
        return answer === undefined ? new Response("", { status: 404 }) : answer(parsed);
      },
    };
    return { sent, transport };
  }

  it("restarts a stopped Babysit only from the stop the phone just read", async () => {
    const on = { status: "on", threadId, enabledAt: "2026-11-26T09:00:00.000Z" };
    const { sent, transport } = host({
      "/api/code/project-pull-requests/switches": () =>
        Response.json(
          switchesView({ status: "stopped", threadId, stoppedAt, reason: "attempt-limit" }),
        ),
      "/api/code/project-pull-requests/auto-fix": () =>
        Response.json({ status: "applied", view: switchesView(on) }),
    });
    const change = await setMobilePullRequestBabysit(transport, {
      ...target,
      on: true,
      threadId,
      checks: "all",
    });
    expect(change).toMatchObject({ status: "applied", autoFix: { status: "on", threadId } });
    expect(sent.at(-1)).toEqual({
      path: "/api/code/project-pull-requests/auto-fix",
      body: {
        kind: "enable",
        target,
        threadId,
        babysit: { checks: "all" },
        expectedStoppedAt: stoppedAt,
      },
    });
  });

  it("says why the computer refused, and that a device without the right may not change it", async () => {
    const refused = host({
      "/api/code/project-pull-requests/auto-fix": () =>
        Response.json({ status: "refused", reason: "thread-not-linked" }),
    });
    expect(
      await setMobilePullRequestBabysit(refused.transport, { ...target, on: false, threadId }),
    ).toEqual({
      status: "refused",
      message: "That thread is no longer linked to this pull request.",
    });
    expect(refused.sent).toEqual([
      {
        path: "/api/code/project-pull-requests/auto-fix",
        body: { kind: "disable", target, threadId },
      },
    ]);
    const forbidden = host({
      "/api/code/project-pull-requests/auto-fix": () => new Response("", { status: 403 }),
    });
    expect(
      await setMobilePullRequestBabysit(forbidden.transport, { ...target, on: false }),
    ).toEqual({
      status: "refused",
      message: "This phone may not change Babysit for this pull request.",
    });
  });
});

describe("pull request detail, actions, and login from the phone", () => {
  const target = { projectId, repositoryOwner: "octocat", repositoryName: "octant", number: 812 };

  it("reads cached and refreshed detail snapshots and preserves host refusal wording", async () => {
    const sent: string[] = [];
    const detailView = {
      version: 1,
      query: target,
      detail: { state: "empty" },
      freshness: { status: "empty" },
      linkedThreads: [],
      generatedAt: "2026-11-26T09:00:00.000Z",
    };
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ path }) => {
        sent.push(path);
        return Response.json(detailView);
      },
    };
    const cached = await loadMobilePullRequestDetail(transport, target);
    const refreshed = await loadMobilePullRequestDetail(transport, target, { refresh: true });
    expect(sent).toEqual([
      "/api/code/project-pull-requests/detail",
      "/api/code/project-pull-requests/detail/refresh",
    ]);
    expect(cached.status).toBe("ready");
    expect(refreshed.status).toBe("ready");

    const refused = await loadMobilePullRequestDetail(
      {
        hostId,
        authenticatedFetch: async () =>
          Response.json({ message: "Host denied detail read." }, { status: 403 }),
      },
      target,
    );
    expect(refused).toEqual({ status: "refused", message: "Host denied detail read." });
  });

  it("reads action context and sends pull request actions preserving host refusal messages", async () => {
    const sent: Array<{ path: string; body: unknown }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ path, body }) => {
        sent.push({ path, body: body === undefined ? undefined : JSON.parse(String(body)) });
        if (path === "/api/code/project-pull-requests/action-context") {
          return Response.json({
            status: "read",
            labels: ["mobile"],
            repositoryLabels: ["mobile", "bug"],
            reviewThreads: [],
          });
        }
        if (path === "/api/code/project-pull-requests/actions") {
          return Response.json({ status: "done" });
        }
        return new Response("", { status: 404 });
      },
    };
    const context = await readMobilePullRequestActionContext(transport, target);
    expect(context).toMatchObject({ status: "read", labels: ["mobile"] });

    const outcome = await actOnMobilePullRequest(transport, {
      kind: "approve",
      projectId: target.projectId as never,
      repositoryOwner: target.repositoryOwner as never,
      repositoryName: target.repositoryName as never,
      number: target.number as never,
      headSha: "a".repeat(40),
    });
    expect(outcome).toEqual({ status: "done" });
    expect(sent.map((entry) => entry.path)).toEqual([
      "/api/code/project-pull-requests/action-context",
      "/api/code/project-pull-requests/actions",
    ]);

    const denied = await actOnMobilePullRequest(
      {
        hostId,
        authenticatedFetch: async () =>
          Response.json(
            { message: "Pull-request actions require the local user." },
            { status: 403 },
          ),
      },
      {
        kind: "close",
        projectId: target.projectId as never,
        repositoryOwner: target.repositoryOwner as never,
        repositoryName: target.repositoryName as never,
        number: target.number as never,
      },
    );
    expect(denied).toEqual({
      status: "refused",
      reason: "not-authorized",
      hostMessage: "Pull-request actions require the local user.",
    });
  });

  it("reads the host's signed-in GitHub login when available", async () => {
    const login = await readMobileGithubLogin({
      hostId,
      authenticatedFetch: async () =>
        Response.json({
          state: "ready",
          account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
          capabilities: [{ kind: "pull-requests-read", available: true }],
        }),
    });
    expect(login).toBe("octocat");
  });

  it("starts a PR-branch worktree checkout thread and preserves host refusal wording", async () => {
    const threadId = "60000000-0000-4000-8000-000000000099";
    const created = await startMobilePullRequestImplementationThread(
      {
        hostId,
        authenticatedFetch: async ({ path }) => {
          expect(path).toBe("/api/code/project-pull-requests/work-thread");
          return Response.json({
            status: "created",
            threadId,
            projectId,
            title: "PR #812: Polish",
            branch: "pr/812/polish",
            crossRepository: true,
          });
        },
      },
      target,
    );
    expect(created).toMatchObject({ status: "created", threadId, crossRepository: true });

    const refused = await startMobilePullRequestImplementationThread(
      {
        hostId,
        authenticatedFetch: async () =>
          Response.json(
            { message: "Working on a pull request requires the local user." },
            { status: 403 },
          ),
      },
      target,
    );
    expect(refused).toEqual({
      status: "refused",
      reason: "not-authorized",
      hostMessage: "Working on a pull request requires the local user.",
    });
  });
});

describe("GitLab on the phone", () => {
  const target = {
    forge: "gitlab" as const,
    projectId,
    repositoryOwner: "octocat/tools",
    repositoryName: "octant",
    number: 12,
  };

  it("opts into merge requests alongside pull requests on both the list and its refresh", async () => {
    const { transport, sent } = host(() =>
      Response.json({
        ...view,
        query: { version: 1, forges: ["gitlab"] },
        rows: [...view.rows, { ...view.rows[0], ...target, reviewRequestedFrom: ["rory"] }],
      }),
    );
    for (const refresh of [false, true]) {
      const list = await listMobilePullRequests(transport, { refresh, forges: ["gitlab"] });
      expect(list).toMatchObject({ status: "ready", rows: [{ number: 812 }, target] });
    }
    expect(sent.map(({ body }) => body)).toEqual([
      { version: 1, forges: ["gitlab"] },
      { kind: "refresh-all", forges: ["gitlab"] },
    ]);
  });

  it("keeps the GitHub list on older hosts that reject the forge selection and never retries an access refusal", async () => {
    for (const refresh of [true, false]) {
      let older = true;
      const { transport, sent } = host(() => {
        if (!older) return Response.json(view);
        older = false;
        return new Response(null, { status: 400 });
      });
      expect(
        await listMobilePullRequests(transport, { refresh, forges: ["gitlab"] }),
      ).toMatchObject({ status: "ready", rows: [{ number: 812 }] });
      expect(sent[1]?.body).toEqual(refresh ? { kind: "refresh-all" } : { version: 1 });
    }
    const denied = host(() => new Response(null, { status: 403 }));
    expect(await listMobilePullRequests(denied.transport, { forges: ["gitlab"] })).toMatchObject({
      status: "refused",
    });
    expect(denied.sent).toHaveLength(1);
  });

  it("reads the signed-in accounts and falls back to GitHub profiles only on an older host", async () => {
    const accounts = [{ forge: "gitlab", host: "gitlab.example.org", login: "rory" }];
    const paths: string[] = [];
    const read = (answer: Response) =>
      readMobileForgeAccounts({
        hostId,
        authenticatedFetch: async ({ path }) => {
          paths.push(path);
          if (path === "/api/code/forge-accounts") return answer;
          return Response.json({
            status: "ready",
            profiles: [
              {
                host: "github.example.org",
                login: "sam",
                active: true,
                gitProtocol: "ssh",
                scopes: [],
                state: "ready",
              },
              {
                host: "github.example.org",
                login: "other",
                active: false,
                gitProtocol: "ssh",
                scopes: [],
                state: "ready",
              },
            ],
          });
        },
      });
    expect(await read(Response.json(accounts))).toEqual(accounts);
    expect(await read(Response.json([]))).toEqual([]);
    expect(await read(new Response(null, { status: 403 }))).toEqual([]);
    expect(paths).toEqual(Array(3).fill("/api/code/forge-accounts"));
    expect(await read(new Response(null, { status: 404 }))).toEqual([
      { forge: "github", host: "github.example.org", login: "sam" },
    ]);
    expect(paths.at(-1)).toBe("/api/github/profiles");
    const requested: string[] = [];
    expect(
      await readMobileForgeAccounts({
        hostId,
        authenticatedFetch: async ({ path }) => {
          requested.push(path);
          return path === "/api/code/forge-accounts"
            ? new Response(null, { status: 404 })
            : Response.json({ status: "ready", profiles: [] });
        },
      }),
    ).toEqual([]);
    expect(requested).toEqual(["/api/code/forge-accounts", "/api/github/profiles"]);
  });

  it("keeps detail, discussion and repair targets on GitLab and rejects a different forge's snapshot", async () => {
    const threadId = "60000000-0000-4000-8000-000000000001";
    const switches = {
      version: 1,
      target,
      mergeWhenReady: { status: "off" },
      autoFix: { status: "off" },
      generatedAt: view.generatedAt,
    };
    const detail = {
      version: 1,
      query: target,
      detail: { state: "empty" },
      freshness: { status: "empty" },
      linkedThreads: [],
      generatedAt: view.generatedAt,
    };
    const answers = [
      detail,
      { status: "read", labels: [], repositoryLabels: [], reviewThreads: [] },
      switches,
      { status: "applied", view: switches },
      switches,
      { status: "applied", view: switches },
    ];
    const { transport, sent } = host(() => Response.json(answers.shift()));
    expect((await loadMobilePullRequestDetail(transport, target)).status).toBe("ready");
    await readMobilePullRequestActionContext(transport, target);
    await setMobilePullRequestBabysit(transport, { ...target, on: true, threadId, checks: "all" });
    await setMobilePullRequestBabysit(transport, { ...target, on: true, threadId });
    expect(sent.map(({ body }) => body)).toEqual([
      target,
      target,
      target,
      { kind: "enable", target, threadId, babysit: { checks: "all" } },
      target,
      { kind: "enable", target, threadId },
    ]);
    const twoParts = { ...target, repositoryOwner: "octocat" };
    const wrong = host(() =>
      Response.json({ ...detail, query: { ...twoParts, forge: undefined } }),
    );
    expect((await loadMobilePullRequestDetail(wrong.transport, twoParts)).status).toBe(
      "unavailable",
    );
  });
});
