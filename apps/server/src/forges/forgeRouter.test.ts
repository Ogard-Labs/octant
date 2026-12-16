import { describe, expect, it, vi } from "vitest";
import type {
  ForgeAdapter,
  ForgeHostPort,
  ForgeKind,
  ForgeListResult,
} from "@octant/plugin-api/forge";
import type { ForgeAdapterEntry } from "@octant/plugin-host/forges";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-api/integration";
import type { CodeThreadId } from "@octant/contracts";
import type { GhCommandPort } from "../code/ghPullRequestPort";
import { createGithubForgeBridge, type GithubForgeBridgePorts } from "./githubForgeBridge";
import type { ForgeRequestCredential } from "./forgeHostPort";
import { createForgeRouter } from "./forgeRouter";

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
    const threadId = "thread-1" as CodeThreadId;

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
    const listChangeRequests = vi.fn(
      async (): Promise<ForgeListResult> => ({
        status: "listed",
        changeRequests: [],
      }),
    );
    const router = createForgeRouter({
      github: { claims: githubClaims },
      adapters: () => [plugin(pluginAdapter({ listChangeRequests }))],
      signIn: async () => ({ status: "refused", reason: "signed-out" }),
    });
    await expect(router.pullRequests.listActive({ ...gitlab, limit: 5 }, signal)).resolves.toEqual({
      status: "unauthorized",
    });
    expect(listChangeRequests).not.toHaveBeenCalled();
  });
});
