import { describe, expect, it, vi } from "vitest";
import { decodeForgeHost, decodeForgeRepositoryPath } from "@octant/contracts/forge-identity";
import type {
  ForgeAdapter,
  ForgeChangeRequestResult,
  ForgeCheck,
  ForgeHost,
  ForgeHostPort,
  ForgeKind,
  ForgeListResult,
} from "@octant/plugin-host/ports/forge";
import type { ForgeAdapterEntry } from "@octant/plugin-host/forges";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-host/ports/integration";
import {
  decodeCodeProjectPullRequestRow,
  decodeProjectId,
  decodeWindowId,
  type ThreadId,
} from "@octant/contracts";
import type { GhCommandPort } from "../checkout/ghPullRequestPort";
import { GitlabMergeRequestActions } from "../checkout/gitlabMergeRequestActions";
import { gitlabRespond } from "../checkout/pullRequestExtendedGitlab";
import { createGithubForgeBridge, type GithubForgeBridgePorts } from "./githubForgeBridge";
import type { ForgeRequestCredential } from "./forgeHostPort";
import { createForgeRouter } from "./forgeRouter";
import { GITLAB_GRAPHQL_READS, GITLAB_WRITES } from "./gitlabSignIn";
import { gitlabForgeAdapter } from "../plugins/gitlab/gitlabForgeAdapter";

const signal = new AbortController().signal;
const github = { host: "github.com", owner: "acme", name: "app" } as const;
const change = { ...github, number: 7 } as const;
const gitlab = { host: "gitlab.example", owner: "group", name: "app" } as const;

/** Fake `gh` ports that record every call and answer with a value unique to it. */
function recordingPorts() {
  const calls: Array<{ readonly method: string; readonly args: ReadonlyArray<unknown> }> = [];
  const port = (name: string) =>
    new Proxy(
      {},
      {
        get:
          (_target, method) =>
          async (...args: ReadonlyArray<unknown>) => {
            calls.push({ method: `${name}.${String(method)}`, args });
            return { answeredBy: `${name}.${String(method)}` };
          },
      },
    );
  const ports = {
    pullRequests: port("pullRequests"),
    actions: port("actions"),
    switches: port("switches"),
    viewed: port("viewed"),
    threadPort: () => port("thread"),
  } as unknown as GithubForgeBridgePorts;
  return { calls, ports };
}

const unused = vi.fn(async (): Promise<never> => {
  throw new Error("never called");
});

function pluginAdapter(overrides: Partial<ForgeAdapter> = {}): ForgeAdapter {
  return {
    kind: "forge-adapter",
    forge: "gitlab" as ForgeKind,
    displayName: "GitLab",
    capabilities: [],
    hosts: { claims: (host) => host === "gitlab.example", segments: { min: 2, max: 22 } },
    readRepository: unused,
    viewer: unused,
    listChangeRequests: unused,
    readChangeRequest: unused,
    ...overrides,
  };
}

const ready = { installed: true, trusted: true, enabled: true };

function plugin(adapter: ForgeAdapter, facts = ready): ForgeAdapterEntry {
  return { pluginId: "example.gitlab", adapter, facts };
}

const githubClaims = (host: string) => host === "github.com";

/** An open change request on `url`, as an adapter lists it. */
function listedAt(number: number, url: string) {
  return {
    number,
    url,
    title: `Change ${number}`,
    state: "open",
    draft: false,
    author: "ada",
    baseBranch: "main",
    headBranch: `change-${number}`,
    updatedAt: "2026-12-15T10:00:00Z",
  } as const;
}

/** A host-held sign-in whose requests go to `origin` and `prefix`. */
function signedInAt(origin: string, prefix: string) {
  const credential: ForgeRequestCredential = {
    origin,
    prefix,
    viewerLogin: async () => "viewer",
    apiPaths: ["/api/v4/"],
    authorization: () => "Bearer test",
    renew: async () => false,
    release: () => undefined,
  };
  return async () => ({ status: "signed-in" as const, credential });
}

describe("forge router", () => {
  it("routes every pull-request call on a GitHub host to the gh adapter with the same arguments and answer", async () => {
    const { calls, ports } = recordingPorts();
    const router = createForgeRouter({ github: { claims: githubClaims, ports } });
    const plan = { status: "planned" } as never;
    const cases: ReadonlyArray<readonly [string, () => Promise<unknown>, ReadonlyArray<unknown>]> =
      [
        [
          "pullRequests.listActive",
          () => router.pullRequests.listActive({ ...github, limit: 5 }, signal),
          [{ ...github, limit: 5 }, signal],
        ],
        [
          "pullRequests.mergeByIdentity",
          () =>
            router.pullRequests.mergeByIdentity(
              { ...change, method: "squash", headSha: "a" },
              signal,
            ),
          [{ ...change, method: "squash", headSha: "a" }, signal],
        ],
        [
          "pullRequests.observeBaseRepository",
          () => router.pullRequests.observeBaseRepository(github, signal),
          [github, signal],
        ],
        [
          "pullRequests.observeIssueClosure",
          () =>
            router.pullRequests.observeIssueClosure(
              { ...github, issueNumber: 1, closerNumber: 7 },
              signal,
            ),
          [{ ...github, issueNumber: 1, closerNumber: 7 }, signal],
        ],
        [
          "pullRequests.observeReviewByIdentity",
          () =>
            router.pullRequests.observeReviewByIdentity({ ...change, maxDiffBytes: 10 }, signal),
          [{ ...change, maxDiffBytes: 10 }, signal],
        ],
        [
          "pullRequests.observeViewerLogin",
          () => router.pullRequests.observeViewerLogin("github.com", signal),
          ["github.com", signal],
        ],
        [
          "actions.comment",
          () => router.actions.comment({ ...change, body: "b" }, signal),
          [{ ...change, body: "b" }, signal],
        ],
        [
          "actions.edit",
          () => router.actions.edit({ ...change, title: "t" }, signal),
          [{ ...change, title: "t" }, signal],
        ],
        [
          "actions.editLabels",
          () => router.actions.editLabels({ ...change, add: ["x"], remove: [] }, signal),
          [{ ...change, add: ["x"], remove: [] }, signal],
        ],
        [
          "actions.fastForwardMergeByIdentity",
          () => router.actions.fastForwardMergeByIdentity({ ...change, headSha: "a" }, signal),
          [{ ...change, headSha: "a" }, signal],
        ],
        [
          "actions.listPullRequests",
          () => router.actions.listPullRequests({ ...github, state: "all" }, signal),
          [{ ...github, state: "all" }, signal],
        ],
        [
          "actions.react",
          () =>
            router.actions.react({ ...change, subjectId: "s", content: "HEART" as never }, signal),
          [{ ...change, subjectId: "s", content: "HEART" }, signal],
        ],
        ["actions.readContext", () => router.actions.readContext(change, signal), [change, signal]],
        [
          "actions.replyToReviewThread",
          () =>
            router.actions.replyToReviewThread({ ...change, threadNodeId: "n", body: "b" }, signal),
          [{ ...change, threadNodeId: "n", body: "b" }, signal],
        ],
        [
          "actions.requestReviewers",
          () => router.actions.requestReviewers({ ...change, add: ["a"], remove: [] }, signal),
          [{ ...change, add: ["a"], remove: [] }, signal],
        ],
        [
          "actions.requiredChecks",
          () => router.actions.requiredChecks(change, signal),
          [change, signal],
        ],
        [
          "actions.resolveReviewThread",
          () =>
            router.actions.resolveReviewThread(
              { ...change, threadNodeId: "n", resolved: true },
              signal,
            ),
          [{ ...change, threadNodeId: "n", resolved: true }, signal],
        ],
        [
          "actions.retarget",
          () => router.actions.retarget({ ...change, baseBranch: "main" }, signal),
          [{ ...change, baseBranch: "main" }, signal],
        ],
        [
          "actions.review",
          () => router.actions.review({ ...change, event: "approve", headSha: "a" }, signal),
          [{ ...change, event: "approve", headSha: "a" }, signal],
        ],
        [
          "actions.setDraft",
          () => router.actions.setDraft({ ...change, draft: false }, signal),
          [{ ...change, draft: false }, signal],
        ],
        [
          "actions.setState",
          () => router.actions.setState({ ...change, state: "closed" }, signal),
          [{ ...change, state: "closed" }, signal],
        ],
        ["actions.summary", () => router.actions.summary(change, signal), [change, signal]],
        [
          "actions.headPushTarget",
          () => router.actions.headPushTarget(change, signal),
          [change, signal],
        ],
        [
          "actions.defaultBranch",
          () => router.actions.defaultBranch(github, signal),
          [github, signal],
        ],
        [
          "actions.viewerLogin",
          () => router.actions.viewerLogin("github.com", signal),
          ["github.com", signal],
        ],
        ["actions.ownComments", () => router.actions.ownComments(change, signal), [change, signal]],
        [
          "switches.readAutoMergeSettings",
          () => router.switches.readAutoMergeSettings(github, signal),
          [github, signal],
        ],
        [
          "switches.enableAutoMerge",
          () =>
            router.switches.enableAutoMerge({ ...change, method: "merge", headSha: "a" }, signal),
          [{ ...change, method: "merge", headSha: "a" }, signal],
        ],
        [
          "switches.disableAutoMerge",
          () => router.switches.disableAutoMerge(change, signal),
          [change, signal],
        ],
        [
          "switches.observe",
          () => router.switches.observe(change, signal, { checks: true } as never),
          [change, signal, { checks: true }],
        ],
        [
          "switches.observePullRequestCondition",
          () =>
            router.switches.observePullRequestCondition(change, { requiredChecks: true }, signal),
          [change, { requiredChecks: true }, signal],
        ],
        [
          "switches.readPullRequestMerge",
          () => router.switches.readPullRequestMerge(change, signal),
          [change, signal],
        ],
        [
          "switches.readCiLogs",
          () => router.switches.readCiLogs(change, { tailLines: 5, maxBytes: 10 }, signal),
          [change, { tailLines: 5, maxBytes: 10 }, signal],
        ],
        [
          "switches.planCiRerun",
          () => router.switches.planCiRerun(change, { maxReruns: 3 }, signal),
          [change, { maxReruns: 3 }, signal],
        ],
        [
          "switches.rerunCi",
          () => router.switches.rerunCi(change, plan, signal),
          [change, plan, signal],
        ],
        ["viewed.read", () => router.viewed.read(change, signal), [change, signal]],
        [
          "viewed.write",
          () => router.viewed.write({ ...change, path: "a.ts", viewed: true }, signal),
          [{ ...change, path: "a.ts", viewed: true }, signal],
        ],
      ];
    for (const [method, call, args] of cases) {
      calls.length = 0;
      await expect(call(), method).resolves.toEqual({ answeredBy: method });
      expect(calls, method).toEqual([{ method, args }]);
    }
  });

  it.each(["signed-out", "timeout", "rate-limited", "disconnected", "malformed"] as const)(
    "preserves only confirmed Project sign-out on a refused pull request detail read (%s)",
    async (reason) => {
      const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
      const profile = { host: github.host, login: "work" };
      const resolve = vi.fn(async () => ({ status: "unavailable" as const, reason }));
      const router = createForgeRouter({
        github: createGithubForgeBridge({
          command: { run: unused },
          admittedHosts: () => new Set(),
          projects: {
            accounts: { resolve },
            profile: (id) => (id === projectId ? profile : undefined),
            threadProject: () => undefined,
          },
        }),
      });
      const result = await router.pullRequests.observeReviewByIdentity(
        { ...change, projectId, maxDiffBytes: 100 },
        signal,
      );
      expect(resolve).toHaveBeenCalledWith(profile, signal);
      expect(result).toEqual(
        reason === "signed-out"
          ? { status: "unauthorized", signedOut: true }
          : { status: "unavailable" },
      );
    },
  );

  it("claims github.com without reading the hosts the person's gh admits, and an Enterprise host by reading them", () => {
    const admittedHosts = vi.fn(() => new Set(["ghe.example"]));
    const bridge = createGithubForgeBridge({ admittedHosts });
    expect(bridge.claims("github.com")).toBe(true);
    expect(admittedHosts).not.toHaveBeenCalled();
    expect(bridge.claims("ghe.example")).toBe(true);
    expect(bridge.claims("gitlab.example")).toBe(false);
  });

  it("a GitHub Project's pull requests keep working with every forge plugin switched off", async () => {
    const { calls, ports } = recordingPorts();
    const router = createForgeRouter({
      github: { claims: githubClaims, ports },
      adapters: () => [plugin(pluginAdapter(), { ...ready, enabled: false })],
    });
    await expect(router.pullRequests.listActive({ ...github, limit: 5 }, signal)).resolves.toEqual({
      answeredBy: "pullRequests.listActive",
    });
    expect(calls).toHaveLength(1);
  });

  it("refuses an action the adapter does not declare before any forge call", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    const adapter = pluginAdapter({ listChangeRequests: vi.fn(unused) });
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(adapter)],
      fetch,
    });
    await expect(
      router.pullRequests.mergeByIdentity(
        { ...gitlab, number: 3, method: "merge", headSha: "a" },
        signal,
      ),
    ).resolves.toEqual({ status: "unavailable", reason: "unavailable" });
    await expect(router.switches.observe({ ...gitlab, number: 3 }, signal)).resolves.toEqual({
      status: "unavailable",
    });
    await expect(
      router.actions.editLabels({ ...gitlab, number: 3, add: ["x"], remove: [] }, signal),
    ).resolves.toEqual({
      status: "unavailable",
      reason: "unavailable",
    });
    expect(adapter.listChangeRequests).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("removes a disabled forge plugin from lookup before any network or credential use", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    const claims = vi.fn(() => true);
    const adapter = pluginAdapter({
      hosts: { claims, segments: { min: 2, max: 22 } },
      listChangeRequests: vi.fn(unused),
    });
    let facts = ready;
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(adapter, facts)],
      fetch,
    });
    facts = { ...ready, enabled: false };
    await expect(router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal)).resolves.toEqual({
      status: "disconnected",
    });
    expect(claims).not.toHaveBeenCalled();
    expect(adapter.listChangeRequests).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a host no offered adapter claims, or two claim, without a forge call", async () => {
    const { calls, ports } = recordingPorts();
    const adapter = pluginAdapter({
      forge: "gitea" as ForgeKind,
      hosts: { claims: (host) => host === "github.com", segments: { min: 2, max: 22 } },
      listChangeRequests: vi.fn(unused),
    });
    const hostsSettled = vi.fn(async () => undefined);
    const router = createForgeRouter({
      github: { claims: githubClaims, ports, hostsSettled },
      adapters: () => [plugin(adapter)],
    });
    await expect(
      router.pullRequests.listActive(
        { host: "example.org", owner: "a", name: "b", limit: 5 },
        signal,
      ),
    ).resolves.toEqual({ status: "disconnected" });
    // An Enterprise host may be admitted by the first read of the gh profiles.
    expect(hostsSettled).toHaveBeenCalledOnce();
    await expect(router.pullRequests.listActive({ ...github, limit: 5 }, signal)).resolves.toEqual({
      status: "disconnected",
    });
    await expect(
      router.pullRequests.observeViewerLogin("github.com", signal),
    ).resolves.toBeUndefined();
    expect(calls).toEqual([]);
    expect(adapter.listChangeRequests).not.toHaveBeenCalled();
  });

  it("lists a plugin forge's change requests through the seam and drops rows naming another host", async () => {
    const listed: ForgeListResult = {
      status: "listed",
      changeRequests: [
        {
          number: 12,
          url: "https://gitlab.example/group/app/-/merge_requests/12",
          title: "Add search",
          state: "open",
          draft: false,
          author: "ada",
          baseBranch: "main",
          headBranch: "search",
          updatedAt: "2026-12-15T10:00:00Z",
          review: "approved",
        },
        {
          number: 13,
          url: "https://elsewhere.example/group/app/-/merge_requests/13",
          title: "Elsewhere",
          state: "open",
          draft: false,
          author: "eve",
          baseBranch: "main",
          headBranch: "x",
          updatedAt: "2026-12-15T10:00:00Z",
        },
      ],
    };
    const listChangeRequests = vi.fn<ForgeAdapter["listChangeRequests"]>(async () => listed);
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(pluginAdapter({ listChangeRequests }))],
    });
    const result = await router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal);
    expect(listChangeRequests).toHaveBeenCalledOnce();
    expect(listChangeRequests.mock.calls[0]?.[0]).toEqual({
      repository: { forge: "gitlab", host: "gitlab.example", path: "group/app" },
      state: "open",
      limit: 5,
    });
    expect(result).toEqual({
      status: "ok",
      rows: [
        {
          number: 12,
          title: "Add search",
          draft: false,
          state: "open",
          mergeability: "unknown",
          author: "ada",
          baseBranch: "main",
          headBranch: "search",
          updatedAt: "2026-12-15T10:00:00Z",
          url: "https://gitlab.example/group/app/-/merge_requests/12",
          checks: "unknown",
          review: "approved",
          reviewRequestedFrom: [],
          failingChecks: [],
          crossRepository: false,
        },
      ],
    });
  });

  it("a host the forge's wiring names as an alias is routed, signed in and checked as its canonical host", async () => {
    const seen: Array<{ readonly repositoryHost: string; readonly portHost: string }> = [];
    const listChangeRequests = vi.fn<ForgeAdapter["listChangeRequests"]>(async (request, port) => {
      seen.push({ repositoryHost: String(request.repository.host), portHost: String(port.host) });
      return {
        status: "listed",
        changeRequests: [listedAt(12, "https://gitlab.example/group/app/-/merge_requests/12")],
      };
    });
    const signIn = vi.fn(
      async (_pluginId: string, _host: string, _path: string, _signal: AbortSignal) => undefined,
    );
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(pluginAdapter({ listChangeRequests }))],
      canonicalHost: (host) => (host === "alias.gitlab.example" ? "gitlab.example" : host),
      signIn,
    });
    const result = await router.pullRequests.listActive(
      { ...gitlab, host: "alias.gitlab.example", limit: 5 },
      signal,
    );
    expect(result).toMatchObject({ status: "ok", rows: [{ number: 12 }] });
    expect(signIn.mock.calls.map(([, host]) => String(host))).toEqual(["gitlab.example"]);
    expect(seen).toEqual([{ repositoryHost: "gitlab.example", portHost: "gitlab.example" }]);
  });

  it("a GitHub host reaches gh unchanged when a forge's wiring names aliases", async () => {
    const { calls, ports } = recordingPorts();
    const canonicalHost = vi.fn((host: string) =>
      host === "alias.gitlab.example" ? "gitlab.example" : host,
    );
    const router = createForgeRouter({
      github: { claims: githubClaims, ports },
      adapters: () => [plugin(pluginAdapter())],
      canonicalHost,
    });
    const request = { ...github, limit: 5 };
    await router.pullRequests.listActive(request, signal);
    expect(calls).toEqual([{ method: "pullRequests.listActive", args: [request, signal] }]);
  });

  it("lists merge requests whose links sit under the sign-in's subfolder and drops those outside it", async () => {
    const listChangeRequests = vi.fn<ForgeAdapter["listChangeRequests"]>(async () => ({
      status: "listed",
      changeRequests: [
        listedAt(12, "https://gitlab.example/gitlab/group/app/-/merge_requests/12"),
        listedAt(13, "https://gitlab.example/group/app/-/merge_requests/13"),
        listedAt(14, "https://gitlab.example/other/group/app/-/merge_requests/14"),
        // URL paths are case-sensitive: another spelling of the subfolder is not the instance.
        listedAt(15, "https://gitlab.example/GITLAB/group/app/-/merge_requests/15"),
        // The repository path is compared ignoring ASCII case, as forges store it.
        listedAt(16, "https://gitlab.example/gitlab/Group/App/-/merge_requests/16"),
      ],
    }));
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(pluginAdapter({ listChangeRequests }))],
      signIn: signedInAt("https://gitlab.example", "/gitlab"),
    });
    const result = await router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal);
    expect(result).toMatchObject({ status: "ok", rows: [{ number: 12 }, { number: 16 }] });
    expect(result.status === "ok" ? result.rows.map((row) => row.number) : []).toEqual([12, 16]);
  });

  it("keeps the merge requests of an instance served over plain http that glab's login names", async () => {
    const listChangeRequests = vi.fn<ForgeAdapter["listChangeRequests"]>(async () => ({
      status: "listed",
      changeRequests: [
        listedAt(12, "http://gitlab.example/group/app/-/merge_requests/12"),
        listedAt(13, "http://gitlab.example:8080/group/app/-/merge_requests/13"),
      ],
    }));
    const signedIn = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(pluginAdapter({ listChangeRequests }))],
      signIn: signedInAt("http://gitlab.example", ""),
    });
    await expect(
      signedIn.pullRequests.listActive({ ...gitlab, limit: 5 }, signal),
    ).resolves.toMatchObject({ status: "ok", rows: [{ number: 12 }] });
    // Without a host-held sign-in only the forge host's HTTPS links are trusted.
    const unsigned = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(pluginAdapter({ listChangeRequests }))],
    });
    await expect(
      unsigned.pullRequests.listActive({ ...gitlab, limit: 5 }, signal),
    ).resolves.toEqual({ status: "ok", rows: [] });
  });

  it("resolves a thread-scoped call's delivery target once, and never hands gh a target on another forge", async () => {
    const run = vi.fn<GhCommandPort["run"]>(async () => ({ exitCode: 1, stdout: "" }));
    const bridge = createGithubForgeBridge({ command: { run }, admittedHosts: () => new Set() });
    const router = createForgeRouter({ github: bridge });
    const target = (host: string) => ({
      authorization: "confirmed-delivery-target" as const,
      host,
      baseRepository: "acme/app",
      baseBranch: "main",
      head: "acme:feature",
    });
    const threadId = "thread-1" as ThreadId;

    const onGithub = vi.fn(async () => target("github.com"));
    await router.threadScoped(onGithub).ensure({ threadId, title: "Title", body: "" }, signal);
    expect(onGithub).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalled();

    run.mockClear();
    const elsewhere = vi.fn(async () => target("gitlab.example"));
    await expect(
      router.threadScoped(elsewhere).ensure({ threadId, title: "Title", body: "" }, signal),
    ).resolves.toEqual({ status: "unavailable", code: "invalid-target" });
    expect(elsewhere).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });

  it("an adapter that ignores its abort signal ends at the call deadline and its port is refused", async () => {
    let port: ForgeHostPort | undefined;
    const hanging = pluginAdapter({
      listChangeRequests: async (_request, granted) => {
        port = granted;
        return new Promise<never>(() => undefined);
      },
    });
    const fetch = vi.fn(async (_request: Request) => new Response("[]"));
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(hanging)],
      fetch,
      callDeadlineMs: 50,
    });
    await expect(router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal)).resolves.toEqual({
      status: "timeout",
    });
    await expect(port?.fetch(new Request("https://gitlab.example/api/v4/version"))).rejects.toThrow(
      /refused/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("an adapter's read reaches only its own project, and only to read", async () => {
    const outcomes: string[] = [];
    const listChangeRequests = vi.fn<ForgeAdapter["listChangeRequests"]>(async (_request, port) => {
      for (const [method, path] of [
        ["GET", "/api/v4/projects/group%2Fapp/merge_requests"],
        ["GET", "/api/v4/projects/group%2Fother/merge_requests"],
        ["GET", "/api/v4/user"],
        ["DELETE", "/api/v4/projects/group%2Fapp/merge_requests/1"],
      ] as const) {
        const headers = new Headers();
        if (port.signIn !== undefined) headers.set(INTEGRATION_CREDENTIAL_REF_HEADER, port.signIn);
        outcomes.push(
          await port.fetch(new Request(`https://gitlab.example${path}`, { method, headers })).then(
            () => `${method} ${path}: sent`,
            () => `${method} ${path}: refused`,
          ),
        );
      }
      return { status: "listed", changeRequests: [] };
    });
    const fetch = vi.fn(async (_request: Request) => new Response("[]"));
    const entry = plugin(pluginAdapter({ listChangeRequests }));
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [entry],
      signIn: signedInAt("https://gitlab.example", ""),
      fetch,
    });
    await router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal);
    expect(outcomes).toEqual([
      "GET /api/v4/projects/group%2Fapp/merge_requests: sent",
      "GET /api/v4/projects/group%2Fother/merge_requests: refused",
      "GET /api/v4/user: refused",
      "DELETE /api/v4/projects/group%2Fapp/merge_requests/1: refused",
    ]);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("a sign-in the host refuses ends the call before the adapter runs", async () => {
    const listChangeRequests = vi.fn(async (): Promise<ForgeListResult> => ({
      status: "listed",
      changeRequests: [],
    }));
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(pluginAdapter({ listChangeRequests }))],
      signIn: async () => ({ status: "refused", reason: "signed-out" }),
    });
    await expect(router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal)).resolves.toEqual({
      status: "unauthorized",
      signedOut: true,
    });
    await expect(
      router.pullRequests.observeReviewByIdentity(
        { ...gitlab, number: 12, maxDiffBytes: 100 },
        signal,
      ),
    ).resolves.toEqual({ status: "unauthorized", signedOut: true });
    expect(listChangeRequests).not.toHaveBeenCalled();
  });
});

describe("forge router, merge request reads", () => {
  const mergeRequestUrl = (number: number) =>
    `https://gitlab.example/group/app/-/merge_requests/${number}`;
  const detailRequest = { ...gitlab, number: 12, maxDiffBytes: 1_000 } as const;

  /** A router over one plugin adapter, kept by identity as the router expects. */
  function routerOver(
    adapter: ForgeAdapter,
    extra: Partial<Parameters<typeof createForgeRouter>[0]> = {},
  ) {
    const entry = plugin(adapter);
    return createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [entry],
      ...extra,
    });
  }

  const readAnswer = (overrides: Record<string, unknown> = {}): ForgeChangeRequestResult => ({
    status: "read",
    changeRequest: {
      ...listedAt(12, mergeRequestUrl(12)),
      headSha: "a".repeat(40),
      mergeability: "mergeable",
      crossRepository: false,
    },
    body: "Adds search.",
    commits: [{ sha: "c".repeat(40), title: "Add search" }],
    files: [{ path: "src/search.ts" }, { path: "src/unseen.ts" }],
    diff: {
      text: "diff --git a/src/search.ts b/src/search.ts\n--- a/src/search.ts\n+++ b/src/search.ts\n@@ -1 +1,2 @@\n-old\n+new\n+more\n",
      truncated: false,
    },
    checks: [
      { name: "test", kind: "job", state: "failed", required: true },
      { name: "lint", kind: "job", state: "failed", required: false },
      { name: "deploy", kind: "job", state: "awaiting-approval", required: true },
      { name: "build", kind: "job", state: "passed", required: true },
      { name: "docs", kind: "job", state: "cancelled", required: true },
      { name: "pages", kind: "job", state: "skipped", required: true },
    ],
    reviewDecision: "changes-requested",
    threads: [
      {
        id: "d1",
        resolved: false,
        outdated: false,
        path: "src/search.ts",
        author: "grace",
        excerpt: "Why this index?",
      },
    ],
    ...overrides,
  });

  it("a GitLab merge request lists with its pipeline state and review decision", async () => {
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v4/projects/group%2Fapp/merge_requests") {
        return Response.json([
          {
            id: 9012,
            iid: 12,
            web_url: mergeRequestUrl(12),
            title: "Add search",
            state: "opened",
            draft: false,
            author: { username: "ada" },
            target_branch: "main",
            source_branch: "search",
            updated_at: "2026-12-16T10:00:00.000Z",
            detailed_merge_status: "not_approved",
            reviewers: [{ username: "grace" }],
          },
        ]);
      }
      if (url.pathname === "/api/graphql") {
        return Response.json({
          data: {
            project: {
              mergeRequests: {
                nodes: [
                  {
                    iid: "12",
                    headPipeline: { status: "SUCCESS" },
                    approvedBy: { nodes: [{ username: "grace" }] },
                    reviewers: { nodes: [] },
                  },
                ],
              },
            },
          },
        });
      }
      return new Response(null, { status: 404 });
    });
    // The real GitLab adapter, claiming the test's host as a glab login would,
    // with the sign-in (and its GraphQL allowlist) the GitLab host holds.
    const credential: ForgeRequestCredential = {
      origin: "https://gitlab.example",
      prefix: "",
      apiPaths: ["/api/v4/", "/api/graphql"],
      graphqlReads: GITLAB_GRAPHQL_READS,
      authorization: () => "Bearer test",
      renew: async () => false,
      release: () => undefined,
    };
    const exampleRouter = routerOver(
      { ...gitlabForgeAdapter(), hosts: { claims: () => true, segments: { min: 2, max: 22 } } },
      { fetch, signIn: async () => ({ status: "signed-in", credential }) },
    );
    await expect(
      exampleRouter.pullRequests.listActive({ ...gitlab, limit: 5 }, signal),
    ).resolves.toEqual({
      status: "ok",
      rows: [
        {
          number: 12,
          pullRequestNodeId: "9012",
          title: "Add search",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "ada",
          baseBranch: "main",
          headBranch: "search",
          updatedAt: "2026-12-16T10:00:00.000Z",
          url: mergeRequestUrl(12),
          checks: "passing",
          review: "approved",
          reviewRequestedFrom: ["grace"],
          failingChecks: [],
          crossRepository: false,
        },
      ],
    });
  });

  it("a failing GitLab merge request names failed jobs and trigger jobs from beyond its pipeline's first hundred", async () => {
    const mergeRequest = {
      id: 9012,
      iid: 12,
      web_url: mergeRequestUrl(12),
      title: "Add search",
      state: "opened",
      draft: false,
      author: { username: "ada" },
      target_branch: "main",
      source_branch: "search",
      updated_at: "2026-12-16T10:00:00.000Z",
      detailed_merge_status: "ci_must_pass",
      reviewers: [],
      source_project_id: 7,
      target_project_id: 7,
      sha: "a".repeat(40),
      head_pipeline: { id: 501, sha: "a".repeat(40), status: "failed", project_id: 7 },
    };
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v4/projects/group%2Fapp/merge_requests") {
        return Response.json([mergeRequest]);
      }
      if (url.pathname === "/api/v4/projects/group%2Fapp/merge_requests/12") {
        return Response.json(mergeRequest);
      }
      if (url.pathname === "/api/v4/projects/group%2Fapp/pipelines/501/jobs") {
        const page = Number(url.searchParams.get("page"));
        const first = (page - 1) * 100 + 1;
        return Response.json(
          Array.from({ length: page === 1 ? 100 : 50 }, (_unused, index) => ({
            name: `job-${first + index}`,
            status: first + index === 120 ? "failed" : "success",
            allow_failure: false,
          })),
          { headers: { "x-next-page": page === 1 ? "2" : "" } },
        );
      }
      if (url.pathname === "/api/v4/projects/group%2Fapp/pipelines/501/trigger_jobs") {
        return Response.json(
          [{ id: 7001, name: "deploy-downstream", status: "failed", allow_failure: false }],
          { headers: { "x-next-page": "" } },
        );
      }
      if (url.pathname === "/api/graphql") {
        const { query } = (await request.json()) as { query: string };
        const reviewed = { approvedBy: { nodes: [] }, reviewers: { nodes: [] } };
        return Response.json({
          data: {
            project: query.includes("mergeRequests")
              ? {
                  mergeRequests: {
                    nodes: [{ iid: "12", headPipeline: { status: "FAILED" }, ...reviewed }],
                  },
                }
              : {
                  mergeRequest: {
                    ...reviewed,
                    headPipeline: {
                      id: "gid://gitlab/Ci::Pipeline/501",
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
        });
      }
      return new Response(null, { status: 404 });
    });
    const credential: ForgeRequestCredential = {
      origin: "https://gitlab.example",
      prefix: "",
      apiPaths: ["/api/v4/", "/api/graphql"],
      graphqlReads: GITLAB_GRAPHQL_READS,
      authorization: () => "Bearer test",
      renew: async () => false,
      release: () => undefined,
    };
    const exampleRouter = routerOver(
      { ...gitlabForgeAdapter(), hosts: { claims: () => true, segments: { min: 2, max: 22 } } },
      { fetch, signIn: async () => ({ status: "signed-in", credential }) },
    );
    const result = await exampleRouter.pullRequests.listActive({ ...gitlab, limit: 5 }, signal);
    if (result.status !== "ok") throw new Error(result.status);
    expect(result.rows[0]?.checks).toBe("failing");
    expect(result.rows[0]?.failingChecks).toEqual([
      { name: "job-120" },
      { name: "deploy-downstream" },
    ]);
    expect(result.rows[0]?.checkCounts).toEqual({ passed: 149, total: 151 });
  });

  it("a merge request with a long non-ASCII title lists with its title shortened, and the view still decodes", async () => {
    const title = `  ${"Søk i indeksen ✓ ".repeat(40)}`;
    const router = routerOver(
      pluginAdapter({
        listChangeRequests: async () => ({
          status: "listed",
          changeRequests: [
            {
              ...listedAt(12, mergeRequestUrl(12)),
              title,
              reviewRequestedFrom: [
                "grace",
                "Grace",
                "",
                "x".repeat(129),
                ...Array.from({ length: 40 }, (_unused, index) => `reviewer-${index}`),
              ],
            },
          ],
        }),
      }),
    );
    const result = await router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal);
    if (result.status !== "ok") throw new Error(result.status);
    const [row] = result.rows;
    if (row === undefined) throw new Error("no row");
    expect(new TextEncoder().encode(row.title).byteLength).toBeLessThanOrEqual(256);
    expect(row.title).toBe(row.title.trim());
    expect(row.title.includes("�")).toBe(false);
    expect(row.reviewRequestedFrom).toHaveLength(32);
    expect(row.reviewRequestedFrom[0]).toBe("grace");
    expect(row.reviewRequestedFrom.includes("Grace")).toBe(false);
    expect(
      decodeCodeProjectPullRequestRow({
        projectId: "10000000-0000-4000-8000-000000000001",
        projectName: "App",
        forge: "gitlab",
        repositoryOwner: gitlab.owner,
        repositoryName: gitlab.name,
        number: row.number,
        title: row.title,
        draft: row.draft,
        state: row.state,
        mergeability: row.mergeability,
        author: row.author,
        baseBranch: row.baseBranch,
        headBranch: row.headBranch,
        updatedAt: row.updatedAt,
        checks: row.checks,
        review: row.review,
        reviewRequestedFrom: row.reviewRequestedFrom,
        linkedThreads: [],
      }),
    ).toMatchObject({ number: 12 });
  });

  it("rows the Pull requests view would refuse are dropped and the rest still list", async () => {
    const router = routerOver(
      pluginAdapter({
        listChangeRequests: async () => ({
          status: "listed",
          changeRequests: [
            { ...listedAt(1, mergeRequestUrl(1)), author: "a".repeat(129) },
            { ...listedAt(2, mergeRequestUrl(2)), headBranch: "two words" },
            { ...listedAt(3, mergeRequestUrl(3)), baseBranch: "main..dev" },
            { ...listedAt(4, mergeRequestUrl(4)), updatedAt: "yesterday" },
            { ...listedAt(5, mergeRequestUrl(5)), title: "   " },
            listedAt(6, mergeRequestUrl(6)),
          ],
        }),
      }),
    );
    const result = await router.pullRequests.listActive({ ...gitlab, limit: 10 }, signal);
    expect(result.status === "ok" ? result.rows.map((row) => row.number) : []).toEqual([6]);
  });

  it("a timestamp with an offset is normalised to UTC", async () => {
    const router = routerOver(
      pluginAdapter({
        listChangeRequests: async () => ({
          status: "listed",
          changeRequests: [
            {
              ...listedAt(12, mergeRequestUrl(12)),
              updatedAt: "2026-12-16T11:30:00.123+01:00",
              createdAt: "2026-12-01T08:00:00-05:00",
            },
          ],
        }),
      }),
    );
    const result = await router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal);
    expect(result.status === "ok" ? result.rows[0] : undefined).toMatchObject({
      updatedAt: "2026-12-16T10:30:00.123Z",
      createdAt: "2026-12-01T13:00:00.000Z",
    });
  });

  it("a failing merge request's failed jobs are read for at most five rows, two at a time", async () => {
    let running = 0;
    let most = 0;
    const readChangeRequest = vi.fn<ForgeAdapter["readChangeRequest"]>(async (request) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      expect(request.sections).toEqual(["checks"]);
      if (request.changeRequest.number === 3) return { status: "unavailable", reason: "failed" };
      return readAnswer({ changeRequest: listedAt(request.changeRequest.number, "") });
    });
    const router = routerOver(
      pluginAdapter({
        listChangeRequests: async () => ({
          status: "listed",
          changeRequests: [
            ...Array.from({ length: 7 }, (_unused, index) => ({
              ...listedAt(index + 1, mergeRequestUrl(index + 1)),
              checks: "failing" as const,
            })),
            { ...listedAt(8, mergeRequestUrl(8)), checks: "passing" as const },
          ],
        }),
        readChangeRequest,
      }),
    );
    const result = await router.pullRequests.listActive({ ...gitlab, limit: 10 }, signal);
    if (result.status !== "ok") throw new Error(result.status);
    expect(readChangeRequest).toHaveBeenCalledTimes(5);
    expect(most).toBe(2);
    const byNumber = new Map(result.rows.map((row) => [row.number, row]));
    expect(byNumber.get(1)?.failingChecks).toEqual([{ name: "test" }]);
    expect(byNumber.get(1)?.checkCounts).toEqual({ passed: 1, total: 4 });
    expect(byNumber.get(1)?.checkRuns?.map((run) => [run.name, run.state])).toEqual([
      ["docs", "failure"],
      ["test", "failure"],
      ["deploy", "pending"],
      ["lint", "neutral"],
      ["pages", "neutral"],
      ["build", "success"],
    ]);
    expect(byNumber.get(3)?.failingChecks).toEqual([]);
    expect(byNumber.get(3)?.checkRuns).toBeUndefined();
    expect(byNumber.get(6)?.failingChecks).toEqual([]);
    expect(byNumber.get(8)?.failingChecks).toEqual([]);
  });

  it("a merge request opens with its sections, jobs as checks and review decision", async () => {
    const readChangeRequest = vi.fn<ForgeAdapter["readChangeRequest"]>(async () => readAnswer());
    const router = routerOver(pluginAdapter({ readChangeRequest }));
    const result = await router.pullRequests.observeReviewByIdentity(detailRequest, signal);
    expect(readChangeRequest.mock.calls[0]?.[0]).toEqual({
      repository: { forge: "gitlab", host: "gitlab.example", path: "group/app" },
      changeRequest: { number: 12 },
      sections: ["description", "commits", "files", "diff", "checks", "reviews", "threads"],
      maxDiffBytes: 1_000,
    });
    expect(result).toEqual({
      status: "observed",
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      pullRequest: {
        number: 12,
        url: mergeRequestUrl(12),
        title: "Change 12",
        state: "open",
        baseRepository: "group/app",
        baseBranch: "main",
        headRepository: "group/app",
        headBranch: "change-12",
        headSha: "a".repeat(40),
        author: "ada",
        mergeability: "mergeable",
        updatedAt: "2026-12-15T10:00:00Z",
        matchesDeliveryBranch: false,
        checkCounts: { passed: 1, total: 4 },
      },
      description: "Adds search.",
      diff: expect.stringContaining("+more\n"),
      diffTruncated: false,
      commits: [{ oid: "c".repeat(40), messageHeadline: "Add search", author: "" }],
      files: [
        { path: "src/search.ts", additions: 2, deletions: 1 },
        { path: "src/unseen.ts", additions: 0, deletions: 0 },
      ],
      checks: [
        { name: "test", state: "failure" },
        { name: "lint", state: "neutral" },
        { name: "deploy", state: "pending" },
        { name: "build", state: "success" },
        { name: "docs", state: "failure" },
        { name: "pages", state: "neutral" },
      ],
      reviews: [],
      comments: [{ author: "grace", body: "Why this index?" }],
      reviewDecision: "changes-requested",
    });
  });

  it("a merge request's draft, fork head and unread sections are stated", async () => {
    const router = routerOver(
      pluginAdapter({
        readChangeRequest: async () => {
          const answer = readAnswer();
          if (answer.status !== "read") return answer;
          return {
            status: "read",
            changeRequest: { ...answer.changeRequest, draft: true, crossRepository: true },
            diff: { text: answer.diff?.text ?? "", truncated: true },
            files: answer.files ?? [],
          };
        },
      }),
    );
    const result = await router.pullRequests.observeReviewByIdentity(detailRequest, signal);
    if (result.status !== "observed") throw new Error(result.status);
    expect(result.pullRequest.state).toBe("draft");
    expect(result.pullRequest.headRepository).toBe("");
    expect(result.freshness).toBe("stale");
    expect([...result.staleSections].sort()).toEqual(
      ["checks", "comments", "commits", "description", "files", "reviews"].sort(),
    );
    expect(result.diffTruncated).toBe(true);
    expect(result.reviewDecision).toBeUndefined();
  });

  it("preserves a signed-out answer from the merge request adapter", async () => {
    const router = routerOver(
      pluginAdapter({
        readChangeRequest: async () => ({ status: "unavailable", reason: "signed-out" }),
      }),
    );
    await expect(
      router.pullRequests.observeReviewByIdentity(detailRequest, signal),
    ).resolves.toEqual({ status: "unauthorized", signedOut: true });
  });

  it("a merge request's detail is checked against its forge's address and repository", async () => {
    for (const changed of [
      { url: "https://elsewhere.example/group/app/-/merge_requests/12" },
      { url: "https://gitlab.example/group/other/-/merge_requests/12" },
      { url: "https://ada:secret@gitlab.example/group/app/-/merge_requests/12" },
      { number: 13 },
      { headBranch: "two words" },
      { updatedAt: "not a time" },
    ]) {
      const router = routerOver(
        pluginAdapter({
          readChangeRequest: async () => {
            const answer = readAnswer();
            return answer.status === "read"
              ? { ...answer, changeRequest: { ...answer.changeRequest, ...changed } }
              : answer;
          },
        }),
      );
      await expect(
        router.pullRequests.observeReviewByIdentity(detailRequest, signal),
        JSON.stringify(changed),
      ).resolves.toEqual({ status: "unavailable" });
    }
    const router = routerOver(
      pluginAdapter({
        readChangeRequest: async () => ({ status: "unavailable", reason: "forbidden" }),
      }),
    );
    await expect(
      router.pullRequests.observeReviewByIdentity(detailRequest, signal),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("a merge request served over plain http opens as unavailable", async () => {
    const readChangeRequest = vi.fn<ForgeAdapter["readChangeRequest"]>(async () =>
      readAnswer({
        changeRequest: {
          ...listedAt(12, "http://gitlab.example/group/app/-/merge_requests/12"),
        },
      }),
    );
    const router = routerOver(pluginAdapter({ readChangeRequest }), {
      signIn: signedInAt("http://gitlab.example", ""),
    });
    await expect(
      router.pullRequests.observeReviewByIdentity(detailRequest, signal),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("a diff over the byte limit is cut and marked truncated", async () => {
    const long = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,200 @@\n${"+line\n".repeat(200)}`;
    const router = routerOver(
      pluginAdapter({
        readChangeRequest: async () =>
          readAnswer({ diff: { text: long, truncated: false }, files: [{ path: "a.ts" }] }),
      }),
    );
    const result = await router.pullRequests.observeReviewByIdentity(
      { ...detailRequest, maxDiffBytes: 300 },
      signal,
    );
    if (result.status !== "observed") throw new Error(result.status);
    expect(new TextEncoder().encode(result.diff).byteLength).toBeLessThanOrEqual(300);
    expect(result.diff.endsWith("\n")).toBe(true);
    expect(result.diffTruncated).toBe(true);
    expect(result.staleSections).toContain("files");
  });

  it("a self-managed merge request opens after the login cache expires", async () => {
    const signedIn = new Set<ForgeHost>();
    const readSignIns = vi.fn(async (host: string, path: string) => {
      expect(path).toBe("group/app");
      signedIn.add(decodeForgeHost(host));
    });
    const readChangeRequest = vi.fn<ForgeAdapter["readChangeRequest"]>(async () =>
      readAnswer({
        changeRequest: {
          ...listedAt(12, "https://code.acme.io/group/app/-/merge_requests/12"),
        },
      }),
    );
    const router = routerOver(
      pluginAdapter({
        hosts: {
          claims: (host, hosts) => hosts.has(host),
          segments: { min: 2, max: 22 },
        },
        readChangeRequest,
      }),
      {
        signedIn: () => signedIn,
        readSignIns,
      },
    );
    const result = await router.pullRequests.observeReviewByIdentity(
      { ...detailRequest, host: "code.acme.io" },
      signal,
    );
    expect(readSignIns).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ status: "observed", pullRequest: { number: 12 } });
    expect(String(readChangeRequest.mock.calls[0]?.[0].repository.host)).toBe("code.acme.io");
  });
});

describe("forge router, GitLab writes", () => {
  const target = { host: "gitlab.example", path: "group/app", number: 12 } as const;
  const headSha = "a".repeat(40);
  const mergeRequestUrl = (number: number) =>
    `https://gitlab.example/group/app/-/merge_requests/${number}`;

  function routerOver(
    adapter: ForgeAdapter,
    extra: Partial<Parameters<typeof createForgeRouter>[0]> = {},
  ) {
    const entry = plugin(adapter);
    return createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [entry],
      ...extra,
    });
  }

  it("says that GitLab was not reached when its sign-in or the action got no usable answer", async () => {
    const send = (comment: ForgeAdapter["comment"], signIn: Parameters<typeof routerOver>[1]) =>
      routerOver(
        pluginAdapter({ capabilities: ["comment"], ...(comment && { comment }) }),
        signIn,
      ).forgeWrites.comment({ ...target, body: "Hi" }, signal);
    for (const reason of ["timeout", "failed", "rate-limited"] as const) {
      const refused = { signIn: async () => ({ status: "refused", reason }) as const };
      await expect(
        send(async () => ({ status: "done" }), refused),
        reason,
      ).resolves.toEqual({
        status: "unavailable",
        reason: "disconnected",
      });
    }
    const signIn = signedInAt("https://gitlab.example", "");
    for (const [reason, said] of [
      ["timeout", { status: "unavailable", reason: "disconnected" }],
      ["failed", { status: "unavailable", reason: "disconnected" }],
      ["rate-limited", { status: "unavailable", reason: "disconnected" }],
      ["malformed", { status: "unavailable", reason: "disconnected" }],
      ["signed-out", { status: "unavailable", reason: "unauthenticated" }],
      ["forbidden", { status: "refused", reason: "failed" }],
      ["not-found", { status: "refused", reason: "failed" }],
    ] as const) {
      const comment = async () => ({ status: "unavailable", reason }) as const;
      await expect(send(comment, { signIn }), reason).resolves.toEqual(said);
    }
  });

  it("refuses a write the adapter does not declare even when the adapter has the method, before reading the sign-in", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    const signIn = vi.fn(signedInAt("https://gitlab.example", ""));
    const review = vi.fn<NonNullable<ForgeAdapter["review"]>>(async () => ({ status: "done" }));
    const comment = vi.fn<NonNullable<ForgeAdapter["comment"]>>(async () => ({ status: "done" }));
    const router = routerOver(
      pluginAdapter({
        capabilities: ["review", "change-request.edit"],
        review,
        comment,
        updateChangeRequest: vi.fn(unused),
      }),
      { fetch, signIn },
    );
    const lineComment = { path: "src/a.ts", side: "RIGHT", line: 3, body: "Why?" } as const;
    for (const request of [
      { ...target, event: "request-changes", headSha, body: "No." },
      { ...target, event: "comment", headSha, comments: [lineComment] },
    ] as const) {
      await expect(router.forgeWrites.review(request, signal)).resolves.toEqual({
        status: "unavailable",
        reason: "unavailable",
      });
    }
    await expect(router.forgeWrites.comment({ ...target, body: "Hi" }, signal)).resolves.toEqual({
      status: "unavailable",
      reason: "unavailable",
    });
    const requestChangesOnly = routerOver(
      pluginAdapter({ capabilities: ["review", "review.request-changes"], review }),
      { fetch, signIn },
    );
    await expect(
      requestChangesOnly.forgeWrites.review(
        { ...target, event: "request-changes", headSha, comments: [lineComment] },
        signal,
      ),
    ).resolves.toEqual({ status: "unavailable", reason: "unavailable" });
    expect(review).not.toHaveBeenCalled();
    expect(comment).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();

    await expect(
      router.forgeWrites.review({ ...target, event: "approve", headSha }, signal),
    ).resolves.toEqual({ status: "done" });
    expect(review).toHaveBeenCalledOnce();
  });

  it("the shared pull-request actions still refuse a plugin forge that declares every capability", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    const signIn = vi.fn(signedInAt("https://gitlab.example", ""));
    const done = async () => ({ status: "done" }) as const;
    const methods = {
      createChangeRequest: vi.fn(done),
      updateChangeRequest: vi.fn(done),
      comment: vi.fn(done),
      resolveThread: vi.fn(done),
      review: vi.fn(done),
      unapprove: vi.fn(done),
      requestReviewers: vi.fn(done),
      readChangeRequest: vi.fn(unused),
    };
    const { calls, ports } = recordingPorts();
    const entry = plugin(
      pluginAdapter({
        capabilities: [
          "change-request.create",
          "change-request.edit",
          "comment",
          "thread.resolve",
          "review",
          "review.request-changes",
          "review.line-comments",
          "review.unapprove",
          "reviewers",
        ],
        ...methods,
      }),
    );
    const router = createForgeRouter({
      github: { claims: githubClaims, ports },
      adapters: () => [entry],
      fetch,
      signIn,
    });
    const change = { ...gitlab, number: 12 };
    const refused = { status: "unavailable", reason: "unavailable" };
    await expect(router.actions.comment({ ...change, body: "Hi" }, signal)).resolves.toEqual(
      refused,
    );
    await expect(
      router.actions.review({ ...change, event: "approve", headSha }, signal),
    ).resolves.toEqual(refused);
    await expect(router.actions.setState({ ...change, state: "closed" }, signal)).resolves.toEqual(
      refused,
    );
    await expect(
      router.actions.replyToReviewThread({ ...change, threadNodeId: "d1", body: "Hi" }, signal),
    ).resolves.toEqual(refused);
    await expect(router.actions.summary(change, signal)).resolves.toEqual({
      status: "unavailable",
    });
    const scoped = router.threadScoped(async () => undefined);
    await expect(scoped.actions?.comment({ ...change, body: "Hi" }, signal)).resolves.toEqual(
      refused,
    );
    for (const method of Object.values(methods)) expect(method).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  /** The real GitLab adapter over a fake GitLab, signed in with GitLab's write rules. */
  function gitlabRouter(fetch: (request: Request) => Promise<Response>) {
    const credential: ForgeRequestCredential = {
      origin: "https://gitlab.example",
      prefix: "",
      apiPaths: ["/api/v4/", "/api/graphql"],
      graphqlReads: GITLAB_GRAPHQL_READS,
      writes: GITLAB_WRITES,
      authorization: () => "Bearer test",
      renew: async () => false,
      release: () => undefined,
    };
    return routerOver(
      { ...gitlabForgeAdapter(), hosts: { claims: () => true, segments: { min: 2, max: 22 } } },
      { fetch, signIn: async () => ({ status: "signed-in", credential }) },
    );
  }

  const openMergeRequest = (iid: number, sourceBranch: string) => ({
    id: 9000 + iid,
    iid,
    web_url: mergeRequestUrl(iid),
    title: `Change ${iid}`,
    state: "opened",
    draft: false,
    author: { username: "ada" },
    target_branch: "main",
    source_branch: sourceBranch,
    source_project_id: 5,
    target_project_id: 5,
    updated_at: "2026-12-16T10:00:00.000Z",
  });

  const createRequest = {
    host: "gitlab.example",
    path: "group/app",
    baseBranch: "main",
    headBranch: "search",
    title: "Add search",
    body: "Adds search.",
    draft: true,
  } as const;

  it("a created GitLab merge request is reported by its number and address", async () => {
    let created = false;
    const writes: Array<{
      readonly method: string;
      readonly path: string;
      readonly body: unknown;
    }> = [];
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (
        request.method === "POST" &&
        url.pathname === "/api/v4/projects/group%2Fapp/merge_requests"
      ) {
        writes.push({ method: request.method, path: url.pathname, body: await request.json() });
        created = true;
        return Response.json({ iid: 14 }, { status: 201 });
      }
      if (
        request.method === "GET" &&
        url.pathname === "/api/v4/projects/group%2Fapp/merge_requests"
      ) {
        return Response.json(
          created
            ? [openMergeRequest(14, "search"), openMergeRequest(9, "other")]
            : [openMergeRequest(9, "other")],
        );
      }
      return new Response(null, { status: 404 });
    });
    await expect(gitlabRouter(fetch).forgeWrites.create(createRequest, signal)).resolves.toEqual({
      status: "created",
      number: 14,
      url: mergeRequestUrl(14),
      forgeId: "9014",
      baseBranch: "main",
    });
    expect(writes).toEqual([
      {
        method: "POST",
        path: "/api/v4/projects/group%2Fapp/merge_requests",
        body: {
          source_branch: "search",
          target_branch: "main",
          title: "Draft: Add search",
          description: "Adds search.",
        },
      },
    ]);
  });

  it("an existing open merge request for the branch is reported as existing", async () => {
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (
        request.method === "GET" &&
        url.pathname === "/api/v4/projects/group%2Fapp/merge_requests"
      ) {
        return Response.json([openMergeRequest(11, "search")]);
      }
      return new Response(null, { status: 404 });
    });
    await expect(gitlabRouter(fetch).forgeWrites.create(createRequest, signal)).resolves.toEqual({
      status: "existing",
      number: 11,
      url: mergeRequestUrl(11),
      forgeId: "9011",
      baseBranch: "main",
    });
    expect(
      fetch.mock.calls.some(
        ([request]) => request.method === "POST" && !request.url.includes("graphql"),
      ),
    ).toBe(false);
  });

  it("two open merge requests for one branch answer unavailable", async () => {
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (
        request.method === "GET" &&
        url.pathname === "/api/v4/projects/group%2Fapp/merge_requests"
      ) {
        return Response.json([openMergeRequest(11, "search"), openMergeRequest(13, "search")]);
      }
      return new Response(null, { status: 404 });
    });
    await expect(gitlabRouter(fetch).forgeWrites.create(createRequest, signal)).resolves.toEqual({
      status: "unavailable",
      reason: "unavailable",
    });
    expect(
      fetch.mock.calls.some(
        ([request]) => request.method === "POST" && !request.url.includes("graphql"),
      ),
    ).toBe(false);
  });

  it("a merge request GitLab says already exists is reported as existing", async () => {
    let listed = 0;
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (
        request.method === "POST" &&
        url.pathname === "/api/v4/projects/group%2Fapp/merge_requests"
      ) {
        return Response.json(
          { message: ["Another open merge request already exists"] },
          { status: 409 },
        );
      }
      if (
        request.method === "GET" &&
        url.pathname === "/api/v4/projects/group%2Fapp/merge_requests"
      ) {
        listed += 1;
        return Response.json(listed === 1 ? [] : [openMergeRequest(11, "search")]);
      }
      return new Response(null, { status: 404 });
    });
    await expect(gitlabRouter(fetch).forgeWrites.create(createRequest, signal)).resolves.toEqual({
      status: "existing",
      number: 11,
      url: mergeRequestUrl(11),
      forgeId: "9011",
      baseBranch: "main",
    });
  });

  /**
   * A GitLab with a hundred open merge requests updated after the one on
   * `search`, which GitLab lists only when asked for that source branch.
   */
  function crowdedGitlab(posted: Array<{ readonly path: string; readonly body: unknown }> = []) {
    return vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      const list = "/api/v4/projects/group%2Fapp/merge_requests";
      if (request.method === "GET" && url.pathname === list) {
        return Response.json(
          url.searchParams.get("source_branch") === "search"
            ? [openMergeRequest(11, "search")]
            : Array.from({ length: 100 }, (_unused, index) =>
                openMergeRequest(100 + index, `newer-${index}`),
              ),
        );
      }
      if (request.method === "POST" && url.pathname === `${list}/11/notes`) {
        posted.push({ path: url.pathname, body: await request.json() });
        return Response.json({ id: 1 }, { status: 201 });
      }
      if (request.method === "POST" && url.pathname === list) {
        return Response.json(
          { message: ["Another open merge request already exists"] },
          { status: 409 },
        );
      }
      return new Response(null, { status: 404 });
    });
  }

  it("create reports the existing merge request for the branch even when a hundred newer ones are open", async () => {
    const fetch = crowdedGitlab();
    await expect(gitlabRouter(fetch).forgeWrites.create(createRequest, signal)).resolves.toEqual({
      status: "existing",
      number: 11,
      url: mergeRequestUrl(11),
      forgeId: "9011",
      baseBranch: "main",
    });
    expect(
      fetch.mock.calls.some(
        ([request]) => request.method === "POST" && !request.url.includes("graphql"),
      ),
    ).toBe(false);
  });

  it("an agent comment without a number finds the thread's merge request beyond the hundred newest", async () => {
    const posted: Array<{ readonly path: string; readonly body: unknown }> = [];
    const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
    const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
    const threadId = "thread-1" as ThreadId;
    const actions = new GitlabMergeRequestActions({
      writes: gitlabRouter(crowdedGitlab(posted)).forgeWrites,
      repository: async () => ({
        host: decodeForgeHost("gitlab.example"),
        path: decodeForgeRepositoryPath("group/app"),
      }),
      record: () => undefined,
      agentStanding: async () => ({
        projectId,
        posture: "approval-gated",
        projectAllowsComments: true,
        readOutsideContent: false,
        headBranch: "search",
      }),
    });
    const outcome = await gitlabRespond(
      { forge: async () => "gitlab", actions },
      { windowId, threadId, body: "Looks good.", claim: "asked" },
      signal,
    );
    expect(outcome).toEqual({
      result: { status: "commented", number: 11, forge: "gitlab", reference: "!11" },
      isError: false,
    });
    expect(posted).toEqual([
      {
        path: "/api/v4/projects/group%2Fapp/merge_requests/11/notes",
        body: { body: "Looks good." },
      },
    ]);
  });

  it("a GitLab write on a GitHub host answers unavailable without reaching gh", async () => {
    const { calls, ports } = recordingPorts();
    const router = createForgeRouter({ github: { claims: githubClaims, ports } });
    await expect(
      router.forgeWrites.comment(
        { host: "github.com", path: "acme/app", number: 7, body: "Hi" },
        signal,
      ),
    ).resolves.toEqual({ status: "unavailable", reason: "unavailable" });
    expect(calls).toEqual([]);
  });
});

describe("forge router, GitLab merges", () => {
  const target = { host: "gitlab.example", path: "group/app", number: 12 } as const;
  const headSha = "a".repeat(40);
  const rebasedSha = "e".repeat(40);
  const mergeRequestUrl = `https://gitlab.example/group/app/-/merge_requests/12`;
  const MERGE_CAPABILITIES = [
    "merge",
    "merge.auto",
    "merge.queue",
    "change-request.retarget",
    "watch",
    "viewer-permissions",
  ] as const;

  function routerOver(
    adapter: ForgeAdapter,
    extra: Partial<Parameters<typeof createForgeRouter>[0]> = {},
  ) {
    const entry = plugin(adapter);
    return createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [entry],
      signIn: signedInAt("https://gitlab.example", ""),
      ...extra,
    });
  }

  /** One change request as an adapter reads it, with how it may be merged. */
  const readAnswer = (
    overrides: Partial<Extract<ForgeChangeRequestResult, { readonly status: "read" }>> = {},
  ): ForgeChangeRequestResult => ({
    status: "read",
    changeRequest: { ...listedAt(12, mergeRequestUrl), headSha },
    mergeMethods: ["merge", "squash"],
    rebaseNeeded: false,
    train: false,
    ...overrides,
  });

  type Router = ReturnType<typeof createForgeRouter>;
  const undeclared: ReadonlyArray<{
    readonly what: string;
    readonly capability: (typeof MERGE_CAPABILITIES)[number];
    readonly call: (router: Router) => Promise<unknown>;
    readonly refused: unknown;
  }> = [
    {
      what: "a merge",
      capability: "merge",
      call: (router) => router.forgeWrites.merge({ ...target, method: "merge", headSha }, signal),
      refused: { status: "unavailable", reason: "unavailable" },
    },
    {
      what: "an auto-merge",
      capability: "merge.auto",
      call: (router) =>
        router.forgeWrites.setAutoMerge(
          { ...target, enabled: true, method: "merge", headSha },
          signal,
        ),
      refused: { status: "unavailable", reason: "unavailable" },
    },
    {
      what: "a retarget",
      capability: "change-request.retarget",
      call: (router) => router.forgeWrites.retarget({ ...target, baseBranch: "main" }, signal),
      refused: { status: "unavailable", reason: "unavailable" },
    },
    {
      what: "an observation",
      capability: "watch",
      call: (router) => router.forgeWrites.observe(target, signal),
      refused: { status: "unavailable" },
    },
    {
      what: "an activity observation",
      capability: "watch",
      call: async (router) => router.forgeWrites.observeActivity?.(target, signal),
      refused: { status: "unavailable", reason: "failed" },
    },
    {
      what: "a viewer-permission read",
      capability: "viewer-permissions",
      call: (router) => router.forgeWrites.viewerPermissions(target, signal),
      refused: { status: "unavailable" },
    },
    {
      what: "a merge-option read",
      capability: "merge",
      call: (router) => router.forgeWrites.mergeOptions(target, signal),
      refused: { status: "unavailable" },
    },
    {
      what: "a required-checks read",
      capability: "merge",
      call: (router) => router.forgeWrites.requiredChecks({ ...target, headSha }, signal),
      refused: "unknown",
    },
  ];

  for (const { what, capability, call, refused } of undeclared) {
    it(`refuses ${what} the adapter does not declare, before reading the sign-in`, async () => {
      const fetch = vi.fn(async () => new Response("{}"));
      const signIn = vi.fn(signedInAt("https://gitlab.example", ""));
      const methods = {
        readChangeRequest: vi.fn(async () => readAnswer()),
        merge: vi.fn(unused),
        setAutoMerge: vi.fn(unused),
        observe: vi.fn(unused),
        viewerPermissions: vi.fn(unused),
        updateChangeRequest: vi.fn(unused),
      };
      const router = routerOver(
        pluginAdapter({
          capabilities: MERGE_CAPABILITIES.filter((declared) => declared !== capability),
          ...methods,
        }),
        { fetch, signIn },
      );
      await expect(call(router)).resolves.toEqual(refused);
      for (const method of Object.values(methods)) expect(method).not.toHaveBeenCalled();
      expect(signIn).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    });
  }

  it("a merged or queued adapter answer reaches the merge caller as merged or queued", async () => {
    const merge = vi
      .fn<NonNullable<ForgeAdapter["merge"]>>()
      .mockResolvedValueOnce({ status: "merged", mergeCommit: "f".repeat(40) })
      .mockResolvedValueOnce({ status: "queued", queue: { kind: "merge-train" } });
    const router = routerOver(
      pluginAdapter({
        capabilities: ["merge"],
        readChangeRequest: async () => readAnswer(),
        merge,
      }),
    );
    await expect(
      router.forgeWrites.merge({ ...target, method: "squash", headSha }, signal),
    ).resolves.toEqual({ status: "merged", mergeCommit: "f".repeat(40) });
    await expect(
      router.forgeWrites.merge({ ...target, method: "merge", headSha }, signal),
    ).resolves.toEqual({ status: "queued", queue: { kind: "merge-train" } });
    expect(merge.mock.calls.map(([request]) => [request.method, request.expectedHeadSha])).toEqual([
      ["squash", headSha],
      ["merge", headSha],
    ]);
  });

  it("an adapter's merge answer the host does not know reads as unavailable", async () => {
    const router = routerOver(
      pluginAdapter({
        capabilities: ["merge"],
        readChangeRequest: async () => readAnswer(),
        merge: async () => ({ status: "done" }),
      }),
    );
    await expect(
      router.forgeWrites.merge({ ...target, method: "merge", headSha }, signal),
    ).resolves.toEqual({ status: "unavailable", reason: "unavailable" });
  });

  it("required checks fold the head's own jobs, and a read for another head is unknown", async () => {
    const job = (name: string, state: ForgeCheck["state"], required = true): ForgeCheck => ({
      name,
      kind: "job",
      state,
      required,
    });
    const answers: ReadonlyArray<readonly [ForgeChangeRequestResult, string]> = [
      [readAnswer(), "unknown"],
      [readAnswer({ checks: [] }), "none"],
      [readAnswer({ checks: [job("test", "passed"), job("lint", "skipped")] }), "passing"],
      [readAnswer({ checks: [job("test", "pending"), job("lint", "failed", false)] }), "pending"],
      [readAnswer({ checks: [job("test", "pending"), job("lint", "failed")] }), "failing"],
      [
        readAnswer({
          changeRequest: { ...listedAt(12, mergeRequestUrl), headSha: "d".repeat(40) },
          checks: [job("test", "passed")],
        }),
        "unknown",
      ],
      [readAnswer({ checks: [{ name: "test", state: "green" }] as never }), "unknown"],
    ];
    for (const [answer, folded] of answers) {
      const readChangeRequest = vi.fn<ForgeAdapter["readChangeRequest"]>(async () => answer);
      const router = routerOver(
        pluginAdapter({ capabilities: ["merge"], readChangeRequest, merge: vi.fn(unused) }),
      );
      await expect(
        router.forgeWrites.requiredChecks({ ...target, headSha }, signal),
      ).resolves.toEqual(folded);
      expect(readChangeRequest.mock.calls.map(([request]) => request.sections)).toEqual([
        ["checks"],
      ]);
    }
  });

  it("requests activity only for a watch and retains the scoped merge request identity and failures", async () => {
    const observe = vi.fn<NonNullable<ForgeAdapter["observe"]>>();
    const router = routerOver(pluginAdapter({ capabilities: ["watch"], observe }));
    const row = {
      ...listedAt(12, mergeRequestUrl),
      headSha,
      forgeId: "9012",
      baseBranch: "release",
    };
    const observed = {
      status: "observed",
      changeRequest: row,
      reviewDecision: "none",
      checks: [],
      unresolvedThreads: [],
      autoMerge: false,
    } as const;
    observe.mockResolvedValueOnce(observed).mockResolvedValueOnce(observed);
    await router.forgeWrites.observe(target, signal);
    await expect(router.forgeWrites.observeActivity?.(target, signal)).resolves.toEqual(observed);
    expect(observe.mock.calls.map(([request]) => request.activity)).toEqual([undefined, true]);
    const active = {
      ...observed,
      changeRequest: { ...row, review: "none", labels: ["ready"] },
      activity: {
        complete: true,
        checksComplete: true,
        reviewComplete: true,
        discussionsComplete: true,
        comments: [],
        queueRemovals: [],
        behind: false,
        workflowApproval: false,
        mergeBlockers: [],
      },
    } as const;
    observe.mockResolvedValueOnce(active).mockResolvedValueOnce({
      ...active,
      activity: { ...active.activity, checksComplete: false },
    });
    await expect(router.forgeWrites.observeActivity?.(target, signal)).resolves.toEqual(active);
    await expect(router.forgeWrites.observeActivity?.(target, signal)).resolves.toEqual({
      status: "unavailable",
      reason: "malformed",
    });
    for (const change of [
      { url: "https://gitlab.example/group/app/other/-/merge_requests/12" },
      { url: "https://other.example/group/app/-/merge_requests/12" },
      { number: 13 },
      { forgeId: "gid://gitlab/MergeRequest/9012" },
    ]) {
      observe.mockResolvedValueOnce({ ...observed, changeRequest: { ...row, ...change } });
      await expect(router.forgeWrites.observeActivity?.(target, signal)).resolves.toEqual({
        status: "unavailable",
        reason: "malformed",
      });
    }
    observe.mockResolvedValueOnce({
      ...active,
      activity: {
        ...active.activity,
        comments: [
          {
            id: "21",
            at: "2026-12-16T10:00:00Z",
            body: "own reply",
            author: "Viewer",
            authorRole: "member",
          },
          {
            id: "22",
            at: "2026-12-16T10:00:00Z",
            body: "🌊".repeat(1024),
            author: "sam",
            authorRole: "member",
          },
        ],
      },
    });
    const bounded = await router.forgeWrites.observeActivity?.(target, signal);
    expect(bounded?.status === "observed" && bounded.activity?.comments).toHaveLength(1);
    expect(bounded?.status === "observed" && bounded.activity?.comments[0]?.body).toBe(
      "🌊".repeat(512),
    );
    const limited = {
      status: "unavailable",
      reason: "rate-limited",
      retryAfterSeconds: 67,
    } as const;
    observe.mockResolvedValueOnce(limited);
    await expect(router.forgeWrites.observeActivity?.(target, signal)).resolves.toEqual(limited);
    observe.mockResolvedValueOnce(limited);
    await expect(router.forgeWrites.observe(target, signal)).resolves.toEqual(limited);
    const disconnected = routerOver(pluginAdapter({ capabilities: ["watch"], observe }), {
      signIn: async () => ({ status: "refused", reason: "signed-out" }),
    });
    await expect(disconnected.forgeWrites.observeActivity?.(target, signal)).resolves.toEqual({
      status: "unavailable",
      reason: "signed-out",
    });
  });

  it("an observation and the viewer's permissions read what GitLab says of the merge request", async () => {
    const router = routerOver(
      pluginAdapter({
        capabilities: ["watch", "viewer-permissions"],
        observe: async () => ({
          status: "observed",
          changeRequest: {
            ...listedAt(12, mergeRequestUrl),
            headSha,
            queue: { kind: "merge-train" },
          },
          checks: [],
          reviewDecision: "none",
          unresolvedThreads: [],
          autoMerge: true,
        }),
        viewerPermissions: async () => ({
          status: "read",
          permissions: { merge: false, approve: true, pushToHead: false },
        }),
      }),
    );
    await expect(router.forgeWrites.observe(target, signal)).resolves.toEqual({
      status: "observed",
      state: "open",
      headSha,
      autoMerge: true,
      queued: true,
    });
    await expect(router.forgeWrites.viewerPermissions(target, signal)).resolves.toEqual({
      status: "read",
      merge: false,
      approve: true,
    });
  });

  /** The real GitLab adapter over a fake GitLab, signed in with GitLab's write rules. */
  function gitlabRouter(fetch: (request: Request) => Promise<Response>) {
    const credential: ForgeRequestCredential = {
      origin: "https://gitlab.example",
      prefix: "",
      apiPaths: ["/api/v4/", "/api/graphql"],
      graphqlReads: GITLAB_GRAPHQL_READS,
      writes: GITLAB_WRITES,
      authorization: () => "Bearer test",
      renew: async () => false,
      release: () => undefined,
    };
    return routerOver(
      { ...gitlabForgeAdapter(), hosts: { claims: () => true, segments: { min: 2, max: 22 } } },
      { fetch, signIn: async () => ({ status: "signed-in", credential }) },
    );
  }

  const gitlabMergeRequest = (overrides: Record<string, unknown> = {}) => ({
    id: 9012,
    iid: 12,
    web_url: mergeRequestUrl,
    title: "Change 12",
    state: "opened",
    draft: false,
    author: { username: "ada" },
    target_branch: "main",
    source_branch: "search",
    source_project_id: 5,
    target_project_id: 5,
    updated_at: "2026-12-16T10:00:00.000Z",
    sha: headSha,
    detailed_merge_status: "mergeable",
    merge_when_pipeline_succeeds: false,
    ...overrides,
  });

  const gitlabProject = (overrides: Record<string, unknown> = {}) => ({
    id: 5,
    path_with_namespace: "group/app",
    merge_method: "merge",
    squash_option: "default_off",
    automatic_rebase_enabled: false,
    only_allow_merge_if_pipeline_succeeds: false,
    ...overrides,
  });

  /** A fake GitLab whose merge request reads `reads` in turn, recording every write. */
  function fakeGitlab(options: {
    readonly project: Record<string, unknown>;
    readonly reads: ReadonlyArray<Record<string, unknown>>;
    readonly merged?: Record<string, unknown>;
  }) {
    const writes: Array<{
      readonly method: string;
      readonly path: string;
      readonly body: unknown;
    }> = [];
    let read = 0;
    const base = "/api/v4/projects/group%2Fapp";
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === base) {
        return Response.json(options.project);
      }
      if (request.method === "GET" && url.pathname === `${base}/merge_requests/12`) {
        const answer = options.reads[Math.min(read, options.reads.length - 1)];
        read += 1;
        return Response.json(answer);
      }
      if (request.method === "GET") return new Response(null, { status: 404 });
      const text = await request.text();
      writes.push({
        method: request.method,
        path: url.pathname,
        body: text === "" ? undefined : JSON.parse(text),
      });
      if (url.pathname.endsWith("/rebase")) {
        return Response.json({ rebase_in_progress: true }, { status: 202 });
      }
      return Response.json(options.merged ?? {});
    });
    return { fetch, writes };
  }

  it("a merge reach asks for auto-merge only when the project's merge trains are on", async () => {
    const train = fakeGitlab({
      project: gitlabProject({ merge_trains_enabled: true }),
      reads: [gitlabMergeRequest()],
      merged: gitlabMergeRequest({ merge_when_pipeline_succeeds: true }),
    });
    await expect(
      gitlabRouter(train.fetch).forgeWrites.merge({ ...target, method: "merge", headSha }, signal),
    ).resolves.toEqual({ status: "queued", queue: { kind: "merge-train" } });
    expect(train.writes).toEqual([
      {
        method: "PUT",
        path: "/api/v4/projects/group%2Fapp/merge_requests/12/merge",
        body: { sha: headSha, auto_merge: true },
      },
    ]);

    const plain = fakeGitlab({
      project: gitlabProject(),
      reads: [gitlabMergeRequest()],
      merged: gitlabMergeRequest({ state: "merged", merge_commit_sha: "f".repeat(40) }),
    });
    await expect(
      gitlabRouter(plain.fetch).forgeWrites.merge({ ...target, method: "squash", headSha }, signal),
    ).resolves.toEqual({ status: "merged", mergeCommit: "f".repeat(40) });
    expect(plain.writes).toEqual([
      {
        method: "PUT",
        path: "/api/v4/projects/group%2Fapp/merge_requests/12/merge",
        body: { sha: headSha, squash: true },
      },
    ]);
  });

  it("offers a GitLab rebase only for a branch confirmed to belong to the target project", async () => {
    for (const source of [5, 6, null, undefined]) {
      const gitlab = fakeGitlab({
        project: gitlabProject({ merge_method: "ff" }),
        reads: [
          gitlabMergeRequest({ source_project_id: source, detailed_merge_status: "need_rebase" }),
        ],
      });
      await expect(
        gitlabRouter(gitlab.fetch).forgeWrites.mergeOptions(target, signal),
      ).resolves.toMatchObject({
        status: "read",
        rebaseNeeded: source === 5,
      });
    }
  });

  it("a merge GitLab needed rebased answers the rebased head as stale and says Octant rebased it", async () => {
    const needsRebase = gitlabMergeRequest({
      detailed_merge_status: "need_rebase",
      rebase_in_progress: false,
    });
    const gitlab = fakeGitlab({
      project: gitlabProject({ merge_method: "ff" }),
      reads: [
        needsRebase,
        needsRebase,
        needsRebase,
        gitlabMergeRequest({ sha: rebasedSha, rebase_in_progress: false }),
      ],
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      let settled = false;
      const pending = gitlabRouter(gitlab.fetch)
        .forgeWrites.merge({ ...target, method: "rebase", headSha }, signal)
        .finally(() => {
          settled = true;
        });
      for (let step = 0; step < 60 && !settled; step += 1) {
        await new Promise((resolve) => setImmediate(resolve));
        await vi.advanceTimersByTimeAsync(1_000);
      }
      await expect(pending).resolves.toEqual({
        status: "stale",
        currentHeadSha: rebasedSha,
        rebased: true,
      });
    } finally {
      vi.useRealTimers();
    }
    expect(gitlab.writes).toEqual([
      {
        method: "PUT",
        path: "/api/v4/projects/group%2Fapp/merge_requests/12/rebase",
        body: undefined,
      },
    ]);

    const moved = fakeGitlab({
      project: gitlabProject(),
      reads: [gitlabMergeRequest({ sha: "d".repeat(40) })],
    });
    await expect(
      gitlabRouter(moved.fetch).forgeWrites.merge({ ...target, method: "merge", headSha }, signal),
    ).resolves.toEqual({ status: "stale", currentHeadSha: "d".repeat(40), rebased: false });
    expect(moved.writes).toEqual([]);
  });

  it("a stack layer is retargeted only to the base the router fixed", async () => {
    const gitlab = fakeGitlab({
      project: gitlabProject(),
      reads: [gitlabMergeRequest({ target_branch: "search-base" })],
      merged: gitlabMergeRequest({ target_branch: "main" }),
    });
    await expect(
      gitlabRouter(gitlab.fetch).forgeWrites.retarget({ ...target, baseBranch: "main" }, signal),
    ).resolves.toEqual({ status: "done" });
    expect(gitlab.writes).toEqual([
      {
        method: "PUT",
        path: "/api/v4/projects/group%2Fapp/merge_requests/12",
        body: { target_branch: "main" },
      },
    ]);
  });

  it("the shared pull-request merge and switches still refuse a plugin forge that declares every capability", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    const signIn = vi.fn(signedInAt("https://gitlab.example", ""));
    const methods = {
      readChangeRequest: vi.fn(async () => readAnswer()),
      merge: vi.fn(unused),
      setAutoMerge: vi.fn(unused),
      observe: vi.fn(unused),
      viewerPermissions: vi.fn(unused),
      updateChangeRequest: vi.fn(unused),
    };
    const { calls, ports } = recordingPorts();
    const entry = plugin(pluginAdapter({ capabilities: [...MERGE_CAPABILITIES], ...methods }));
    const router = createForgeRouter({
      github: { claims: githubClaims, ports },
      adapters: () => [entry],
      fetch,
      signIn,
    });
    const change = { ...gitlab, number: 12 };
    const refused = { status: "unavailable", reason: "unavailable" };
    await expect(
      router.pullRequests.mergeByIdentity({ ...change, method: "merge", headSha }, signal),
    ).resolves.toEqual(refused);
    await expect(
      router.actions.retarget({ ...change, baseBranch: "main" }, signal),
    ).resolves.toEqual(refused);
    await expect(router.actions.requiredChecks(change, signal)).resolves.toEqual("unknown");
    await expect(
      router.switches.enableAutoMerge({ ...change, method: "merge", headSha }, signal),
    ).resolves.toEqual(refused);
    await expect(router.switches.disableAutoMerge(change, signal)).resolves.toEqual(refused);
    await expect(router.switches.observe(change, signal)).resolves.toEqual({
      status: "unavailable",
    });
    for (const method of Object.values(methods)) expect(method).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});
