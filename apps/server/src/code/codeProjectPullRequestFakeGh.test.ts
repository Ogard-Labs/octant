import { decodeProjectId, decodeWindowId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  CodeProjectPullRequestService,
  type CodeProjectPullRequestAuthorizedProject,
} from "./codeProjectPullRequestService";
import { GhPullRequestPort, type GhCommandPort, type GhCommandResult } from "./ghPullRequestPort";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectA = decodeProjectId("10000000-0000-4000-8000-000000000001");
const projectB = decodeProjectId("10000000-0000-4000-8000-000000000002");
const now = "2026-08-22T08:00:00.000Z";

function codeProject(input: {
  readonly id: typeof projectA;
  readonly name: string;
  readonly root: string;
}): CodeProjectPullRequestAuthorizedProject {
  return {
    id: input.id,
    name: input.name,
    type: "code",
    lifecycle: "active",
    binding: { canonicalRoot: input.root },
  };
}

function activeListJson(number: number, host = "github.com"): string {
  return JSON.stringify([
    {
      number,
      title: `Active ${number}`,
      isDraft: false,
      state: "OPEN",
      mergeable: "MERGEABLE",
      author: { login: "octocat" },
      updatedAt: "2026-08-22T07:00:00Z",
      url: `https://${host}/octant/r${number}/pull/${number}`,
      baseRefName: "development",
      headRefName: "feature/manual-refresh",
      statusCheckRollup: [{ state: "SUCCESS" }],
      reviewDecision: "APPROVED",
    },
  ]);
}

function detailJson(number: number): string {
  return JSON.stringify({
    number,
    title: `Active ${number}`,
    state: "OPEN",
    isDraft: false,
    body: "Verified implementation.",
    author: { login: "octocat" },
    baseRefName: "development",
    headRefName: "feature/manual-refresh",
    headRefOid: "a".repeat(40),
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    url: `https://github.com/octant/r${number}/pull/${number}`,
    commits: [
      { oid: "a".repeat(40), messageHeadline: "feat: refresh", authors: [{ login: "octocat" }] },
    ],
    files: [{ path: "apps/server/src/x.ts", additions: 5, deletions: 1 }],
    statusCheckRollup: [
      { __typename: "CheckRun", name: "web tests", status: "COMPLETED", conclusion: "SUCCESS" },
    ],
    reviews: [{ author: { login: "reviewer" }, state: "APPROVED", body: "LGTM" }],
    comments: [{ author: { login: "octocat" }, body: "Ready." }],
  });
}

describe("fake-gh project pull-request port", () => {
  it("executes zero gh commands on query, and on refresh only one bounded list and one read-only merge-queue query per repository", async () => {
    const calls: string[][] = [];
    const command: GhCommandPort = {
      run: vi.fn(async (arguments_) => {
        calls.push([...arguments_]);
        // The merge-queue read: no queue here, so nothing is queued.
        if (arguments_[0] === "api") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ data: { repository: { pullRequests: { nodes: [] } } } }),
          } satisfies GhCommandResult;
        }
        const repo = arguments_[3] ?? "github.com/octant/unknown";
        const suffix = repo.split("/").at(-1) ?? "1";
        const number = Number(suffix.replace(/\D/g, "")) || 1;
        return { exitCode: 0, stdout: activeListJson(number) } satisfies GhCommandResult;
      }),
    };
    const port = new GhPullRequestPort({
      command,
      resolveTarget: async () => undefined,
    });
    const service = new CodeProjectPullRequestService({
      projects: {
        bootstrap: async () => ({
          active: [
            codeProject({ id: projectA, name: "One", root: "/repos/1" }),
            codeProject({ id: projectB, name: "Two", root: "/repos/2" }),
          ],
        }),
      },
      remotes: {
        remotes: async (root) => [
          {
            name: "origin",
            fetchUrl:
              root === "/repos/1"
                ? "https://github.com/octant/r1.git"
                : "https://github.com/octant/r2.git",
            pushUrl:
              root === "/repos/1"
                ? "https://github.com/octant/r1.git"
                : "https://github.com/octant/r2.git",
          },
        ],
      },
      list: port,
      detail: port,
      threads: { list: async () => [] },
      clock: () => now,
    });

    await service.query(windowId, { version: 1 });
    expect(calls).toEqual([]);

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const lists = calls.filter((arguments_) => arguments_[0] === "pr");
    const queueReads = calls.filter((arguments_) => arguments_[0] === "api");
    expect(lists).toHaveLength(2);
    expect(lists[0]).toEqual([
      "pr",
      "list",
      "--repo",
      "github.com/octant/r1",
      "--state",
      "open",
      "--limit",
      "101",
      "--json",
      "id,number,title,isDraft,state,mergeable,author,createdAt,updatedAt,url,baseRefName,headRefName,headRefOid,isCrossRepository,statusCheckRollup,reviewDecision,reviewRequests,additions,deletions,autoMergeRequest",
    ]);
    expect(lists[1]?.[3]).toBe("github.com/octant/r2");
    expect(lists.every((arguments_) => arguments_[1] === "list")).toBe(true);
    // Besides the lists, a refresh reads the merge queue: at most one query
    // per repository, a GraphQL query and never a mutation, with the owner
    // and name passed as variables.
    expect(queueReads.length).toBeLessThanOrEqual(2);
    expect(calls).toHaveLength(lists.length + queueReads.length);
    for (const read of queueReads) {
      expect(read.slice(0, 2)).toEqual(["api", "graphql"]);
      expect(read.some((argument) => argument.startsWith("query=query"))).toBe(true);
      expect(read.some((argument) => /mutation/i.test(argument))).toBe(false);
      expect(read).toContain("owner=octant");
    }
    expect(
      calls.some(
        (arguments_) =>
          arguments_[0] === "pr" &&
          (arguments_[1] === "merge" ||
            arguments_[1] === "review" ||
            arguments_[1] === "comment" ||
            arguments_[1] === "close" ||
            arguments_[1] === "create" ||
            arguments_[1] === "edit"),
      ),
    ).toBe(false);
  });

  function enterpriseBoard(
    enterpriseList: (repo: string) => GhCommandResult,
    githubList: () => GhCommandResult = () => ({ exitCode: 0, stdout: activeListJson(1) }),
    admitted: {
      readonly hosts: () => ReadonlySet<string>;
      readonly read?: () => Promise<void>;
    } = { hosts: () => new Set(["code.example.com"]) },
    overrides: {
      /** Undefined is a remote read that failed, as a git timeout does. */
      readonly remote?: (root: string) => string | undefined;
      readonly clock?: () => string;
      readonly withoutProjectB?: () => boolean;
      readonly enterpriseHost?: string;
    } = {},
  ) {
    const enterpriseHost = overrides.enterpriseHost ?? "code.example.com";
    const calls: string[][] = [];
    const command: GhCommandPort = {
      run: vi.fn(async (arguments_) => {
        calls.push([...arguments_]);
        if (arguments_[0] === "api") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ data: { repository: { pullRequests: { nodes: [] } } } }),
          } satisfies GhCommandResult;
        }
        const repo = arguments_[3] ?? "";
        if (repo.startsWith(`${enterpriseHost}/`)) return enterpriseList(repo);
        return githubList();
      }),
    };
    const port = new GhPullRequestPort({ command, resolveTarget: async () => undefined });
    const remote =
      overrides.remote ??
      ((root: string) =>
        root === "/repos/1"
          ? "https://github.com/octant/r1.git"
          : `git@${enterpriseHost}:octant/r2.git`);
    const service = new CodeProjectPullRequestService({
      projects: {
        bootstrap: async () => ({
          active: [
            codeProject({ id: projectA, name: "One", root: "/repos/1" }),
            ...(overrides.withoutProjectB?.() === true
              ? []
              : [codeProject({ id: projectB, name: "Two", root: "/repos/2" })]),
          ],
        }),
      },
      remotes: {
        remotes: async (root) => {
          const url = remote(root);
          return url === undefined ? undefined : [{ name: "origin", fetchUrl: url, pushUrl: url }];
        },
      },
      // The person's gh is signed in to this Enterprise host.
      admittedHosts: admitted.hosts,
      ...(admitted.read === undefined ? {} : { admittedHostsRead: admitted.read }),
      list: port,
      detail: port,
      threads: { list: async () => [] },
      clock: overrides.clock ?? (() => now),
    });
    return { calls, service };
  }

  it("lists a Project on an Enterprise host gh is signed in to beside one on github.com, naming each host", async () => {
    const { calls, service } = enterpriseBoard(() => ({
      exitCode: 0,
      stdout: activeListJson(2, "code.example.com"),
    }));

    const view = await service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );

    expect(
      calls.filter((arguments_) => arguments_[0] === "pr").map((arguments_) => arguments_[3]),
    ).toEqual(["github.com/octant/r1", "code.example.com/octant/r2"]);
    for (const read of calls.filter((arguments_) => arguments_[0] === "api")) {
      expect(read.slice(-2)).toEqual([
        "--hostname",
        read.includes("name=r2") ? "code.example.com" : "github.com",
      ]);
    }
    expect(view.projects.map((project) => project.kind)).toEqual(["connected", "connected"]);
    expect(view.rows.map((row) => [String(row.projectId), row.number])).toEqual([
      [String(projectA), 1],
      [String(projectB), 2],
    ]);
    expect(service.repositoryHost(projectB)).toBe("code.example.com");
  });

  it("quiets only the Enterprise host's Projects when its gh login is signed out", async () => {
    const { service } = enterpriseBoard(() => ({
      exitCode: 1,
      stdout: "",
      stderr: "HTTP 401: Bad credentials",
    }));

    const refreshed = await service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );

    expect(refreshed.freshness.staleReason).not.toBe("disconnected");
    expect(refreshed.rows.map((row) => String(row.projectId))).toEqual([String(projectA)]);
    const freshness = new Map(
      (refreshed.projectFreshness ?? []).map((entry) => [String(entry.projectId), entry.freshness]),
    );
    expect(freshness.get(String(projectB))).toMatchObject({
      status: "stale",
      staleReason: "disconnected",
    });
    expect(freshness.get(String(projectA))?.status).toBe("fresh");
    expect(service.connectionRevoked("code.example.com")).toBe(true);
    expect(service.connectionRevoked("github.com")).toBe(false);
    expect(
      await service.authorizePullRequest(windowId, {
        projectId: projectB,
        repositoryOwner: "octant",
        repositoryName: "r2",
        number: 2,
      }),
    ).toEqual({ status: "disconnected" });
  });

  it("keeps the Enterprise host's Projects when only github.com's gh login is signed out", async () => {
    const { service } = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "code.example.com") }),
      () => ({ exitCode: 1, stdout: "", stderr: "HTTP 401: Bad credentials" }),
    );

    const refreshed = await service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );

    expect(refreshed.rows.map((row) => String(row.projectId))).toEqual([String(projectB)]);
    expect(service.connectionRevoked("github.com")).toBe(true);
    expect(service.connectionRevoked("code.example.com")).toBe(false);
    expect(
      await service.authorizePullRequest(windowId, {
        projectId: projectB,
        repositoryOwner: "octant",
        repositoryName: "r2",
        number: 2,
      }),
    ).toMatchObject({ status: "authorized", host: "code.example.com" });
  });

  it("keeps a signed-in Enterprise host when github.com answers signed out while one github.com Project refreshes alone", async () => {
    let githubSignedIn = true;
    const { service } = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "code.example.com") }),
      () =>
        githubSignedIn
          ? { exitCode: 0, stdout: activeListJson(1) }
          : { exitCode: 1, stdout: "", stderr: "HTTP 401: Bad credentials" },
    );
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    githubSignedIn = false;

    const refreshed = await service.refresh(
      windowId,
      { kind: "refresh-project", projectId: projectA },
      new AbortController().signal,
    );

    expect(refreshed.rows.map((row) => String(row.projectId))).toEqual([String(projectB)]);
    expect(service.connectionRevoked("github.com")).toBe(true);
    expect(service.connectionRevoked("code.example.com")).toBe(false);
    expect(
      await service.authorizePullRequest(windowId, {
        projectId: projectB,
        repositoryOwner: "octant",
        repositoryName: "r2",
        number: 2,
      }),
    ).toMatchObject({ status: "authorized", host: "code.example.com" });
  });

  it("revokes every host when github.com signs out after the only Enterprise Project is removed", async () => {
    let removed = false;
    let githubSignedIn = true;
    const { service } = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "code.example.com") }),
      () =>
        githubSignedIn
          ? { exitCode: 0, stdout: activeListJson(1) }
          : { exitCode: 1, stdout: "", stderr: "HTTP 401: Bad credentials" },
      undefined,
      { withoutProjectB: () => removed },
    );
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    removed = true;
    githubSignedIn = false;

    await service.refresh(
      windowId,
      { kind: "refresh-project", projectId: projectA },
      new AbortController().signal,
    );

    expect(service.connectionRevoked("code.example.com")).toBe(true);
  });

  it("shows a Project on a recognised host as signed out with its sign-in command when gh has no usable profile there", async () => {
    // github.acme.example is a recognised GitHub host, so its remote connects
    // with no gh profile; gh is signed in to github.com alone.
    const { calls, service } = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "github.acme.example") }),
      undefined,
      { hosts: () => new Set(["github.com"]) },
      { enterpriseHost: "github.acme.example" },
    );

    const refreshed = await service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );

    // Connected, not unconnected: the view names the host it signs in to.
    await expect(service.resolveRepositoryHost(projectB)).resolves.toBe("github.acme.example");
    expect(calls.some((call) => call.some((arg) => arg.includes("github.acme.example")))).toBe(
      false,
    );
    const freshness = new Map(
      (refreshed.projectFreshness ?? []).map((entry) => [String(entry.projectId), entry.freshness]),
    );
    expect(freshness.get(String(projectB))).toMatchObject({
      status: "stale",
      staleReason: "disconnected",
    });
    expect(freshness.get(String(projectA))?.status).toBe("fresh");
    expect(service.connectionRevoked("github.acme.example")).toBe(true);
    expect(service.connectionRevoked("github.com")).toBe(false);
    expect(
      await service.authorizePullRequest(windowId, {
        projectId: projectB,
        repositoryOwner: "octant",
        repositoryName: "r2",
        number: 2,
      }),
    ).toEqual({ status: "disconnected" });
  });

  it("hides github.com's pull requests once its gh login is found signed out, keeping the Enterprise host's", async () => {
    const { service } = enterpriseBoard(() => ({
      exitCode: 0,
      stdout: activeListJson(2, "code.example.com"),
    }));
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    await service.revokeGithubDotCom();

    const view = await service.query(windowId, { version: 1 });
    expect(view.rows.map((row) => String(row.projectId))).toEqual([String(projectB)]);
    expect(
      await service.authorizePullRequest(windowId, {
        projectId: projectA,
        repositoryOwner: "octant",
        repositoryName: "r1",
        number: 1,
      }),
    ).toEqual({ status: "disconnected" });
    expect(
      await service.authorizePullRequest(windowId, {
        projectId: projectB,
        repositoryOwner: "octant",
        repositoryName: "r2",
        number: 2,
      }),
    ).toMatchObject({ status: "authorized" });
  });

  it("finds an Enterprise Project's host for a forge call made before any window read the Project", async () => {
    const { calls, service } = enterpriseBoard(() => ({
      exitCode: 0,
      stdout: activeListJson(2, "code.example.com"),
    }));

    expect(service.repositoryHost(projectB)).toBe("github.com");
    await expect(service.resolveRepositoryHost(projectB)).resolves.toBe("code.example.com");
    expect(service.repositoryHost(projectB)).toBe("code.example.com");
    expect(calls).toEqual([]);
  });

  it("names no host for a Project whose remote is on a host nobody is signed in to, so nothing reaches github.com", async () => {
    const { calls, service } = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "ghe.example.com") }),
      undefined,
      { hosts: () => new Set() },
      {
        remote: (root) =>
          root === "/repos/1"
            ? "https://github.com/octant/r1.git"
            : "git@ghe.example.com:octant/r2.git",
      },
    );

    await expect(service.resolveRepositoryHost(projectB)).resolves.toBeUndefined();
    await expect(service.projectHost(projectB)).resolves.toEqual({
      status: "unresolved",
      host: "ghe.example.com",
    });
    await expect(service.projectHost(projectA)).resolves.toEqual({
      status: "resolved",
      host: "github.com",
    });
    expect(
      await service.observeViewerLogin(projectB, new AbortController().signal),
    ).toBeUndefined();
    // Home lists it apart from the connected repositories, with the host to sign in to.
    await expect(service.listSignedOutHosts(windowId)).resolves.toEqual([
      { projectId: projectB, host: "ghe.example.com" },
    ]);
    expect((await service.listConnectedRepositories(windowId)).map((entry) => entry.host)).toEqual([
      "github.com",
    ]);
    expect(calls).toEqual([]);
  });

  it("forgets a Project's host once its remote moves off it, after the unconnected memory runs out", async () => {
    let remoteB = "git@code.example.com:octant/r2.git";
    let clockMs = Date.parse(now);
    const { service } = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "code.example.com") }),
      undefined,
      undefined,
      {
        remote: (root) => (root === "/repos/1" ? "https://github.com/octant/r1.git" : remoteB),
        clock: () => new Date(clockMs).toISOString(),
      },
    );
    await expect(service.resolveRepositoryHost(projectB)).resolves.toBe("code.example.com");

    remoteB = "/srv/git/r2.git";
    clockMs += 120_000;
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    expect(service.knownRepositoryHost(projectB)).toBeUndefined();
    await expect(service.projectHost(projectB)).resolves.toEqual({ status: "none" });

    // Within the memory the remotes are not read again.
    remoteB = "git@code.example.com:octant/r2.git";
    clockMs += 10_000;
    await expect(service.resolveRepositoryHost(projectB)).resolves.toBeUndefined();
    // Past both the memory and the remembered remotes, the remote is read again.
    clockMs += 60_000;
    await expect(service.resolveRepositoryHost(projectB)).resolves.toBe("code.example.com");
  });

  it("keeps a Project's Enterprise host through a failed remote read, and never places an unread or oddly written remote on github.com", async () => {
    let remoteB: string | undefined = "git@code.example.com:octant/r2.git";
    let clockMs = Date.parse(now);
    const { service, calls } = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "code.example.com") }),
      undefined,
      undefined,
      {
        remote: (root) => (root === "/repos/1" ? "https://github.com/octant/r1.git" : remoteB),
        clock: () => new Date(clockMs).toISOString(),
      },
    );
    await expect(service.resolveRepositoryHost(projectB)).resolves.toBe("code.example.com");

    remoteB = undefined;
    clockMs += 120_000;
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    await expect(service.forgeHost(projectB)).resolves.toEqual({
      status: "host",
      host: "code.example.com",
    });

    // A Project whose remote was never read, or names a host only loosely, is signed out.
    const fresh = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "code.example.com") }),
      undefined,
      undefined,
      { remote: (root) => (root === "/repos/1" ? "https://github.com/octant/r1.git" : undefined) },
    );
    await expect(fresh.service.forgeHost(projectB)).resolves.toEqual({ status: "signed-out" });
    const loose = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "code.example.com") }),
      undefined,
      { hosts: () => new Set() },
      {
        remote: (root) =>
          root === "/repos/1"
            ? "https://github.com/octant/r1.git"
            : "https://token@ghe.corp.example/octant/r2.git",
      },
    );
    await expect(loose.service.forgeHost(projectB)).resolves.toEqual({ status: "signed-out" });
    expect([...calls, ...loose.calls].flat().join(" ")).not.toContain("github.com/octant/r2");
  });

  it("lists each connected repository with its own host, so Home reads none on another host", async () => {
    const { service } = enterpriseBoard(() => ({
      exitCode: 0,
      stdout: activeListJson(2, "code.example.com"),
    }));

    const listed = await service.listConnectedRepositories(windowId);

    expect(listed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ projectId: projectA, repositoryName: "r1", host: "github.com" }),
        expect.objectContaining({
          projectId: projectB,
          repositoryName: "r2",
          host: "code.example.com",
        }),
      ]),
    );
  });

  it("waits for gh's first profile read before naming an Enterprise Project's host after a restart", async () => {
    let hosts: ReadonlySet<string> = new Set();
    const { service } = enterpriseBoard(
      () => ({ exitCode: 0, stdout: activeListJson(2, "code.example.com") }),
      undefined,
      {
        hosts: () => hosts,
        read: async () => {
          await Promise.resolve();
          hosts = new Set(["code.example.com"]);
        },
      },
    );

    await expect(service.resolveRepositoryHost(projectB)).resolves.toBe("code.example.com");
  });

  it("executes zero gh commands on detail query and only gh pr view plus gh pr diff on detail refresh", async () => {
    const calls: string[][] = [];
    const command: GhCommandPort = {
      run: vi.fn(async (arguments_) => {
        calls.push([...arguments_]);
        if (arguments_[1] === "list") {
          return { exitCode: 0, stdout: activeListJson(12) } satisfies GhCommandResult;
        }
        if (arguments_[1] === "view") {
          return { exitCode: 0, stdout: detailJson(12) } satisfies GhCommandResult;
        }
        if (arguments_[1] === "diff") {
          return { exitCode: 0, stdout: "diff --git a/x b/x\n" } satisfies GhCommandResult;
        }
        return { exitCode: 1, stdout: "" } satisfies GhCommandResult;
      }),
    };
    const port = new GhPullRequestPort({
      command,
      resolveTarget: async () => undefined,
    });
    const service = new CodeProjectPullRequestService({
      projects: {
        bootstrap: async () => ({
          active: [codeProject({ id: projectA, name: "One", root: "/repos/1" })],
        }),
      },
      remotes: {
        remotes: async () => [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/r1.git",
            pushUrl: "https://github.com/octant/r1.git",
          },
        ],
      },
      list: port,
      detail: port,
      threads: { list: async () => [] },
      clock: () => now,
    });
    const detailQuery = {
      projectId: projectA,
      repositoryOwner: "octant",
      repositoryName: "r1",
      number: 12,
    } as const;

    await service.queryDetail(windowId, detailQuery);
    expect(calls).toEqual([]);

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    expect(calls.map((arguments_) => `${arguments_[0]} ${arguments_[1]}`)).toEqual([
      "pr view",
      "pr diff",
      "api graphql",
    ]);
  });
});
