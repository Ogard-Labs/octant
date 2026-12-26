import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRecognisedGithubHost } from "@octant/domain/github-remote-identity";
import type { ForgeAdapter } from "@octant/plugin-host/ports/forge";
import type { ForgeAdapterEntry } from "@octant/plugin-host/forges";
import type { GithubForgeBridgePorts } from "./githubForgeBridge";
import { ForgeAdapterRegistry } from "./forgeAdapterRegistry";
import { createForgeHostPort } from "./forgeHostPort";
import { createForgeRouter } from "./forgeRouter";
import { createGitlabForgeHost, type GitlabForgeHost } from "./gitlabForgeHost";
import { GlabLogin } from "./glabLogin";
import {
  decodeForgeHost,
  decodeForgeKind,
  decodeForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import { gitlabForgeAdapter } from "../plugins/gitlab/gitlabForgeAdapter";

const TOKEN = `glpat-${"Zq9Xw8Vt".repeat(4)}`;
const RENEWED = `glpat-${"Rn7Yu6Ts".repeat(4)}`;
const signal = new AbortController().signal;
const project = {
  host: "gitlab.acme.example",
  owner: "platform",
  name: "tools",
  limit: 5,
} as const;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "octant-gitlab-forge-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** A fake glab whose first credential read answers TOKEN and every later one RENEWED. */
function fakeGlab(instanceUrl = "https://gitlab.acme.example"): GlabLogin {
  const path = join(folder, "glab");
  const answer = (token: string) =>
    `echo '{"type":"success","instance_url":"${instanceUrl}","token":{"type":"oauth2","token":"${token}"}}'`;
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `echo "$@" >> "${folder}/runs"`,
      'if [ "$1" = "--version" ]; then echo "glab 1.140.0 (4f7fcdcd0)"; exit 0; fi',
      'if [ "$1" = "config" ]; then exit 0; fi',
      `if [ -f "${folder}/read-once" ]; then ${answer(RENEWED)}; exit 0; fi`,
      `touch "${folder}/read-once"`,
      answer(TOKEN),
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return new GlabLogin({
    resolveExecutable: () => path,
    workFolder: folder,
    inherited: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: folder },
    platform: "darwin",
  });
}

const glabRuns = () =>
  existsSync(join(folder, "runs"))
    ? readFileSync(join(folder, "runs"), "utf8").trim().split("\n")
    : [];

const mergeRequest = {
  id: 9001,
  iid: 12,
  web_url: "https://gitlab.acme.example/platform/tools/-/merge_requests/12",
  title: "Search the index",
  state: "opened",
  draft: false,
  author: { username: "ada" },
  target_branch: "main",
  source_branch: "search",
  sha: "4f7fcdcd0",
  source_project_id: 7,
  target_project_id: 7,
  updated_at: "2026-12-16T10:00:00Z",
};

/**
 * GitLab, served from `prefix`: `refused` tokens answer 401 everywhere; the
 * merge-request list refuses `expired` ones and lists `listed`.
 */
function gitlab(
  options: {
    readonly expired?: ReadonlySet<string>;
    readonly prefix?: string;
    readonly listed?: ReadonlyArray<typeof mergeRequest>;
  } = {},
) {
  const prefix = options.prefix ?? "";
  return vi.fn(async (request: Request) => {
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    const path = new URL(request.url).pathname;
    if (path === `${prefix}/api/v4/version`) return Response.json({ version: "19.6.0-ee" });
    if (options.expired?.has(token) === true) return new Response(null, { status: 401 });
    if (path === `${prefix}/api/v4/user`) return Response.json({ username: "ada" });
    if (path === `${prefix}/api/v4/projects/platform%2Ftools/merge_requests`) {
      return Response.json(options.listed ?? [mergeRequest]);
    }
    if (path === `${prefix}/api/v4/projects/platform%2Ftools`) {
      return Response.json({ id: 7, path_with_namespace: "platform/tools" });
    }
    return new Response(null, { status: 404 });
  });
}

function setup(
  options: {
    readonly effective?: () => boolean;
    readonly fetch?: ReturnType<typeof gitlab>;
    readonly github?: GithubForgeBridgePorts;
    readonly inspect?: (entry: ForgeAdapterEntry) => ForgeAdapterEntry;
    readonly githubClaims?: (host: string) => boolean;
    readonly hostsSettled?: () => Promise<void>;
    readonly remotes?: ReadonlyArray<string>;
    readonly instanceUrl?: string;
  } = {},
) {
  const githubClaims = options.githubClaims ?? isRecognisedGithubHost;
  const registry = new ForgeAdapterRegistry();
  const inspectedAdapters = new Map<ForgeAdapter, ForgeAdapter>();
  const fetch = options.fetch ?? gitlab();
  const host = createGitlabForgeHost({
    registry,
    isEffective: options.effective ?? (() => true),
    otherForgeClaims: githubClaims,
    projectRemotes: async () => options.remotes ?? ["git@gitlab.acme.example:platform/tools.git"],
    ...(options.hostsSettled === undefined ? {} : { otherForgeHostsSettled: options.hostsSettled }),
    dataDirectory: folder,
    environment: {},
    platform: "darwin",
    login: fakeGlab(options.instanceUrl),
    fetch,
  });
  const router = createForgeRouter({
    github: {
      claims: githubClaims,
      ...(options.github === undefined ? {} : { ports: options.github }),
      ...(options.hostsSettled === undefined ? {} : { hostsSettled: options.hostsSettled }),
    },
    // The router knows an offered adapter by identity, so one inspected copy is kept.
    adapters: () =>
      registry.entries().map((entry) => {
        if (options.inspect === undefined) return entry;
        const inspected = inspectedAdapters.get(entry.adapter) ?? options.inspect(entry).adapter;
        inspectedAdapters.set(entry.adapter, inspected);
        return { ...entry, adapter: inspected };
      }),
    ...host.router,
    fetch,
  });
  return { host, router, fetch };
}

/** The project a remote resolves to, or undefined when it resolves to none or reads signed out. */
async function resolvedProject(
  host: Pick<GitlabForgeHost, "remoteRepository">,
  remote: string,
  signal: AbortSignal,
) {
  const answer = await host.remoteRepository(remote, signal);
  return answer?.status === "resolved" ? answer : undefined;
}

describe("GitLab routine reads", () => {
  const target = { host: project.host, path: "platform/tools" };
  const origin = `https://${target.host}/GitLab`;
  const repository = {
    id: 7,
    path_with_namespace: "Platform/Tools",
    web_url: `${origin}/Platform/Tools`,
  };
  const row = {
    ...mergeRequest,
    web_url: `${repository.web_url}/-/merge_requests/12`,
    created_at: "2026-12-15T12:00:00+02:00",
    labels: ["important"],
    description: "Body",
    state: "closed",
  };

  function routine(
    answers: {
      readonly version?: () => Response;
      readonly user?: () => Response;
      readonly project?: () => Response;
      readonly list?: () => Response;
      readonly effective?: () => boolean;
    } = {},
  ) {
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (!request.headers.has("authorization") || !url.href.startsWith(`${origin}/api/v4/`))
        return new Response(null, { status: 403 });
      if (url.pathname.endsWith("/version"))
        return answers.version?.() ?? Response.json({ version: "19.4.0" });
      if (url.pathname.endsWith("/user"))
        return answers.user?.() ?? Response.json({ username: "ada", id: 81 });
      if (url.pathname.endsWith("/projects/platform%2Ftools"))
        return answers.project?.() ?? Response.json(repository);
      if (url.pathname.endsWith("/projects/platform%2Ftools/merge_requests"))
        return answers.list?.() ?? Response.json([row]);
      return new Response(null, { status: 404 });
    });
    const { router } = setup({
      fetch,
      instanceUrl: origin,
      effective: answers.effective ?? (() => true),
    });
    return {
      read: (limit = 20, abort = signal) =>
        router.forgeWrites.readRoutineMergeRequests?.(target, limit, abort),
      fetch,
    };
  }

  it("binds fresh numeric account and project IDs, then reads closed requests on the same instance without enrichment", async () => {
    let id = 53;
    const { read, fetch } = routine({ user: () => Response.json({ id, username: "ada" }) });
    expect(await read(0)).toEqual({
      status: "read",
      instance: origin,
      accountId: "53",
      projectId: "7",
      changeRequests: [],
    });
    expect(fetch.mock.calls.map(([request]) => new URL(request.url).pathname)).toEqual([
      "/GitLab/api/v4/version",
      "/GitLab/api/v4/user",
      "/GitLab/api/v4/projects/platform%2Ftools",
    ]);
    id = 81;
    expect(await read()).toMatchObject({
      status: "read",
      instance: origin,
      accountId: "81",
      projectId: "7",
      changeRequests: [
        {
          number: 12,
          forgeId: "9001",
          url: row.web_url,
          state: "closed",
          createdAt: "2026-12-15T10:00:00.000Z",
          labels: ["important"],
          body: "Body",
          crossRepository: false,
        },
      ],
    });
    expect(fetch.mock.calls).toHaveLength(6);
    expect(fetch.mock.calls.every(([request]) => request.method === "GET")).toBe(true);
  });

  it("leaves a deleted source project unknown and does not mistake a fork for a local branch", async () => {
    const { read } = routine({
      list: () =>
        Response.json([
          { ...row, source_project_id: null },
          {
            ...row,
            source_project_id: 9,
            id: 9000,
            iid: 11,
            web_url: row.web_url.replace(/12$/, "11"),
          },
        ]),
    });
    const answer = await read();
    expect(answer?.status).toBe("read");
    if (answer?.status !== "read") return;
    expect(answer.changeRequests[0]).not.toHaveProperty("crossRepository");
    expect(answer.changeRequests[1]?.crossRepository).toBe(true);
  });

  it("refuses a missing account ID or a mismatched project before listing anything", async () => {
    for (const answers of [
      { user: () => Response.json({ username: "ada" }) },
      { user: () => Response.json({ username: "ada", id: Number.MAX_SAFE_INTEGER + 1 }) },
      { project: () => Response.json({ ...repository, id: 4.5 }) },
      { project: () => Response.json({ ...repository, path_with_namespace: "elsewhere/tools" }) },
      {
        project: () =>
          Response.json({ ...repository, web_url: "https://other.example/Platform/Tools" }),
      },
    ]) {
      const { read, fetch } = routine(answers);
      expect(await read()).toEqual({ status: "unavailable" });
      expect(fetch.mock.calls.some(([request]) => request.url.includes("merge_requests"))).toBe(
        false,
      );
    }
  });

  it("refuses the entire window on foreign, malformed, ambiguous or out-of-order merge requests", async () => {
    const next = { ...row, id: 9000, iid: 11, web_url: row.web_url.replace(/12$/, "11") };
    for (const override of [
      { id: row.id },
      { iid: row.iid, web_url: row.web_url },
      { id: 0 },
      { target_project_id: 8 },
      { project_id: 5 },
      { created_at: "2026-12-16T00:00:00Z" },
      { created_at: "2026-02-30T00:00:00Z" },
      { updated_at: "2026-22-22T00:00:00Z" },
      { created_at: undefined },
      { web_url: row.web_url },
      { web_url: next.web_url.replace("/Platform/", "/other/") },
      { web_url: next.web_url.replace(project.host, "elsewhere.example") },
    ]) {
      const { read } = routine({ list: () => Response.json([row, { ...next, ...override }]) });
      expect(await read(), JSON.stringify(override)).toEqual({ status: "unavailable" });
    }
  });

  it("refuses to mix two accounts if the login changes during a retry", async () => {
    let id = 81;
    const { read } = routine({
      user: () => Response.json({ id, username: "ada" }),
      list: () => (id++ === 81 ? new Response(null, { status: 401 }) : Response.json([row])),
    });
    expect(await read()).toEqual({ status: "unavailable" });
  });

  it("passes through a rate limit at any stage of the read", async () => {
    const limited = () => new Response(null, { status: 429, headers: { "retry-after": "83" } });
    for (const stage of ["version", "user", "project", "list"]) {
      expect(await routine({ [stage]: limited }).read()).toEqual({
        status: "unavailable",
        retryAfterSeconds: 83,
      });
    }
    let refreshed = false;
    const { read } = routine({
      user: () => (refreshed ? limited() : Response.json({ id: 81, username: "ada" })),
      project: () => {
        refreshed = true;
        return new Response(null, { status: 401 });
      },
    });
    expect(await read()).toEqual({ status: "unavailable", retryAfterSeconds: 83 });
  });

  it("discards retired or cancelled results and refuses invalid limits before signing in", async () => {
    let enabled = true;
    const { read, fetch } = routine({
      effective: () => enabled,
      list: () => {
        enabled = false;
        return Response.json([row]);
      },
    });
    for (const limit of [-1, 0.5, 257])
      expect(await read(limit)).toEqual({ status: "unavailable" });
    expect(await read(20, AbortSignal.abort())).toEqual({ status: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
    expect(await read()).toEqual({ status: "unavailable" });
    expect(enabled).toBe(false);
    fetch.mockClear();
    expect(await read()).toEqual({ status: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("GitLab forge host", () => {
  it("the GitLab adapter claims GitLab's names, and another host only where glab holds a login", () => {
    const claims = gitlabForgeAdapter().hosts.claims;
    const none = new Set<ReturnType<typeof decodeForgeHost>>();
    for (const name of ["gitlab.com", "gitlab.acme.example"]) {
      expect(claims(decodeForgeHost(name), none), name).toBe(true);
    }
    for (const name of ["gitlab.com.evil.com", "github.gitlab.example", "code.acme.example"]) {
      expect(claims(decodeForgeHost(name), none), name).toBe(false);
    }
    const code = decodeForgeHost("code.acme.example");
    expect(claims(code, new Set([code]))).toBe(true);
  });

  it("a GitLab request carries the host's glab login and the token appears in no journal, log or plugin input", async () => {
    const logged = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const pluginInputs: string[] = [];
    const { router, fetch } = setup({
      inspect: (entry) => ({
        ...entry,
        adapter: {
          ...entry.adapter,
          listChangeRequests: (request, port, callSignal) => {
            pluginInputs.push(JSON.stringify({ request, port }), String(port.signIn));
            return entry.adapter.listChangeRequests(request, port, callSignal);
          },
        },
      }),
    });

    const listed = await router.pullRequests.listActive(project, signal);

    expect(listed).toMatchObject({
      status: "ok",
      rows: [{ number: 12, title: "Search the index" }],
    });
    const sent = fetch.mock.calls.map(([request]) => request);
    const list = sent.find((request) => request.url.includes("/merge_requests"));
    expect(list?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(list?.headers.has("x-octant-credential-ref")).toBe(false);
    expect(pluginInputs.length).toBeGreaterThan(0);
    expect(pluginInputs.join("\n")).not.toContain(TOKEN);
    expect(JSON.stringify(listed)).not.toContain(TOKEN);
    for (const spy of logged) expect(JSON.stringify(spy.mock.calls)).not.toContain(TOKEN);
    // Every request went to the Project's own host.
    expect(sent.every((request) => new URL(request.url).host === "gitlab.acme.example")).toBe(true);
  });

  it("merge requests of an altssh.gitlab.com remote are listed as gitlab.com's", async () => {
    const asked: Array<{ readonly repositoryHost: string; readonly portHost: string }> = [];
    const fetch = gitlab({
      listed: [
        { ...mergeRequest, web_url: "https://gitlab.com/platform/tools/-/merge_requests/12" },
      ],
    });
    const { router, host } = setup({
      fetch,
      instanceUrl: "https://gitlab.com",
      remotes: ["ssh://git@altssh.gitlab.com:443/platform/tools.git"],
      inspect: (entry) => ({
        ...entry,
        adapter: {
          ...entry.adapter,
          listChangeRequests: (request, port, callSignal) => {
            asked.push({
              repositoryHost: String(request.repository.host),
              portHost: String(port.host),
            });
            return entry.adapter.listChangeRequests(request, port, callSignal);
          },
        },
      }),
    });

    await expect(
      router.pullRequests.listActive({ ...project, host: "altssh.gitlab.com" }, signal),
    ).resolves.toMatchObject({ status: "ok", rows: [{ number: 12 }] });
    expect(asked).toEqual([{ repositoryHost: "gitlab.com", portHost: "gitlab.com" }]);
    const sent = fetch.mock.calls.map(([request]) => new URL(request.url).host);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((sentTo) => sentTo === "gitlab.com")).toBe(true);
    await expect(host.settings.snapshot(signal)).resolves.toMatchObject({
      hosts: [{ state: "connected", host: "gitlab.com" }],
    });
  });

  it("merge requests on a GitLab in a subfolder are listed with their subfolder links", async () => {
    const fetch = gitlab({
      prefix: "/gitlab",
      listed: [
        {
          ...mergeRequest,
          web_url: "https://gitlab.acme.example/gitlab/platform/tools/-/merge_requests/12",
        },
      ],
    });
    const { router } = setup({ fetch, instanceUrl: "https://gitlab.acme.example/gitlab" });

    await expect(router.pullRequests.listActive(project, signal)).resolves.toMatchObject({
      status: "ok",
      rows: [
        {
          number: 12,
          url: "https://gitlab.acme.example/gitlab/platform/tools/-/merge_requests/12",
        },
      ],
    });
    expect(fetch.mock.calls.map(([request]) => new URL(request.url).pathname)).toContain(
      "/gitlab/api/v4/projects/platform%2Ftools/merge_requests",
    );
  });

  it("a Project's HTTPS remote under the instance's subfolder and its SSH remote list and read the same project", async () => {
    const subfolderLink = "https://gitlab.acme.example/gitlab/platform/tools/-/merge_requests/12";
    for (const remote of [
      "https://gitlab.acme.example/gitlab/platform/tools.git",
      "git@gitlab.acme.example:platform/tools.git",
      "ssh://git@gitlab.acme.example/platform/tools.git",
    ]) {
      const fetch = gitlab({
        prefix: "/gitlab",
        listed: [{ ...mergeRequest, web_url: subfolderLink }],
      });
      const { host, router } = setup({
        fetch,
        instanceUrl: "https://gitlab.acme.example/gitlab",
        remotes: [remote],
      });

      const repository = await resolvedProject(host, remote, signal);
      expect(
        repository && { host: String(repository.host), path: repository.path },
        remote,
      ).toEqual({ host: "gitlab.acme.example", path: "platform/tools" });
      if (repository === undefined) continue;
      const segments = repository.path.split("/");
      const name = segments.pop() ?? "";
      await expect(
        router.pullRequests.listActive(
          { host: String(repository.host), owner: segments.join("/"), name, limit: 5 },
          signal,
        ),
        remote,
      ).resolves.toMatchObject({ status: "ok", rows: [{ number: 12, url: subfolderLink }] });

      // Any other adapter call names the same project under the same sign-in.
      const signIn = await host.router.signIn("gitlab", repository.host, repository.path, signal);
      if (signIn?.status !== "signed-in") throw new Error(`no sign-in for ${remote}`);
      const call = createForgeHostPort({
        host: repository.host,
        effective: () => true,
        fetch,
        credential: signIn.credential,
      });
      await expect(
        gitlabForgeAdapter().readRepository(
          {
            repository: {
              forge: decodeForgeKind("gitlab"),
              host: repository.host,
              path: decodeForgeRepositoryPath(repository.path),
            },
          },
          call.port,
          signal,
        ),
        remote,
      ).resolves.toMatchObject({ status: "read", forgeId: "7" });
      call.settle();
      expect(
        fetch.mock.calls.map(([request]) => new URL(request.url).pathname),
        remote,
      ).toEqual(
        expect.arrayContaining([
          "/gitlab/api/v4/projects/platform%2Ftools/merge_requests",
          "/gitlab/api/v4/projects/platform%2Ftools",
        ]),
      );
    }
  });

  it("an SSH remote whose top-level group shares the subfolder's name keeps that group", async () => {
    const { host } = setup({ instanceUrl: "https://gitlab.acme.example/gitlab" });
    const repository = await resolvedProject(
      host,
      "git@gitlab.acme.example:gitlab/tools.git",
      signal,
    );
    expect(repository?.path).toBe("gitlab/tools");
  });

  it("an HTTPS remote outside the instance's subfolder, or on a host whose glab login names another instance, names no project", async () => {
    const { host } = setup({ instanceUrl: "https://gitlab.acme.example/gitlab" });
    for (const remote of [
      "https://gitlab.acme.example/platform/tools.git",
      "https://gitlab.acme.example/Gitlab/platform/tools.git",
      "https://gitlab.com.evil.com/platform/tools.git",
    ]) {
      await expect(resolvedProject(host, remote, signal), remote).resolves.toBeUndefined();
    }
  });

  it("an altssh.gitlab.com remote names gitlab.com's project", async () => {
    const { host } = setup({ instanceUrl: "https://gitlab.com" });
    const repository = await resolvedProject(
      host,
      "ssh://git@altssh.gitlab.com:443/platform/tools.git",
      signal,
    );
    expect(repository && String(repository.host)).toBe("gitlab.com");
  });

  it("an HTTPS gitlab.com remote names its project while glab holds no login", async () => {
    // glab's login names another instance, so it could not vouch for gitlab.com.
    const { host } = setup({ instanceUrl: "https://gitlab.acme.example" });
    const repository = await resolvedProject(host, "https://gitlab.com/platform/tools.git", signal);
    expect(repository && { host: String(repository.host), path: repository.path }).toEqual({
      host: "gitlab.com",
      path: "platform/tools",
    });
    expect(glabRuns()).toEqual([]);
  });

  it("an HTTPS remote on a self-managed host whose subfolder no glab login of its own names stays unresolved", async () => {
    const { host } = setup({ instanceUrl: "https://gitlab.acme.example" });
    await expect(
      resolvedProject(host, "https://code.gitlab.example/platform/tools.git", signal),
    ).resolves.toBeUndefined();
  });

  it("an OAuth login that expires during a request is read again once, and a second refusal shows signed out", async () => {
    const fetch = gitlab({ expired: new Set([TOKEN, RENEWED]) });
    const { router, host } = setup({ fetch });

    await expect(router.pullRequests.listActive(project, signal)).resolves.toEqual({
      status: "unauthorized",
      signedOut: true,
    });
    const listCalls = fetch.mock.calls
      .map(([request]) => request)
      .filter((request) => request.url.includes("/merge_requests"));
    expect(listCalls.map((request) => request.headers.get("authorization"))).toEqual([
      `Bearer ${TOKEN}`,
      `Bearer ${RENEWED}`,
    ]);
    expect(glabRuns().filter((run) => run.startsWith("auth credential-helper"))).toHaveLength(2);
    // The second refusal itself marks the host signed out, before glab is asked again.
    expect([...host.router.signedIn("gitlab")].map(String)).not.toContain("gitlab.acme.example");

    const settings = await host.settings.snapshot(signal);
    expect(settings.hosts).toEqual([
      expect.objectContaining({
        state: "signed-out",
        host: "gitlab.acme.example",
        reason: "refused",
        signInCommand: "glab auth login --hostname gitlab.acme.example",
      }),
    ]);
  });

  it("a switched-off GitLab plugin runs no glab and makes no request", async () => {
    const fetch = gitlab();
    const { router, host } = setup({ effective: () => false, fetch });

    await expect(router.pullRequests.listActive(project, signal)).resolves.toEqual({
      status: "disconnected",
    });
    await expect(
      router.pullRequests.listActive({ ...project, host: "code.acme.example" }, signal),
    ).resolves.toEqual({ status: "disconnected" });
    await expect(host.settings.snapshot(signal)).resolves.toMatchObject({ hosts: [] });
    await expect(host.settings.checkAgain(signal)).resolves.toMatchObject({ hosts: [] });
    expect(glabRuns()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("Settings shows one row per GitLab host a Project's remote names", async () => {
    const { host } = setup();
    await expect(host.settings.snapshot(signal)).resolves.toEqual({
      glab: { status: "installed", version: "1.140.0" },
      minimumGlabVersion: "1.130.0",
      gitlabVersionFloor: "19.4",
      hosts: [
        {
          state: "connected",
          host: "gitlab.acme.example",
          login: "ada",
          gitlabVersion: "19.6",
          tokenKind: "oauth2",
          encrypted: true,
          line: "Signed in to gitlab.acme.example as @ada",
        },
      ],
    });
  });

  it("leaves GitHub's hosts with GitHub while the GitLab plugin is on", async () => {
    const listActive = vi.fn(async () => ({ status: "ok" as const, rows: [] }));
    const github = new Proxy(
      {},
      { get: (_target, name) => (name === "pullRequests" ? { listActive } : {}) },
    ) as GithubForgeBridgePorts;
    const fetch = gitlab();
    const { router } = setup({ fetch, github });
    for (const host of ["github.com", "github.acme.example", "acme.ghe.com"]) {
      await expect(
        router.pullRequests.listActive({ ...project, host }, signal),
        host,
      ).resolves.toEqual({ status: "ok", rows: [] });
    }
    expect(listActive).toHaveBeenCalledTimes(3);
    expect(glabRuns()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a GitHub Enterprise host with a gitlab label that gh signs in to keeps working as GitHub", async () => {
    const listActive = vi.fn(async () => ({ status: "ok" as const, rows: [] }));
    const github = new Proxy(
      {},
      { get: (_target, name) => (name === "pullRequests" ? { listActive } : {}) },
    ) as GithubForgeBridgePorts;
    const enterprise = "code.gitlab.acme.com";
    // gh's hosts are not read yet when the first call arrives.
    const admitted = new Set<string>();
    const fetch = gitlab();
    const { router, host } = setup({
      fetch,
      github,
      githubClaims: (name) => isRecognisedGithubHost(name) || admitted.has(name),
      hostsSettled: async () => {
        admitted.add(enterprise);
      },
      remotes: [`git@${enterprise}:platform/tools.git`],
    });
    for (const when of ["before gh's hosts are read", "after"]) {
      await expect(
        router.pullRequests.listActive({ ...project, host: enterprise }, signal),
        when,
      ).resolves.toEqual({ status: "ok", rows: [] });
    }
    expect(listActive).toHaveBeenCalledTimes(2);
    await expect(host.settings.snapshot(signal)).resolves.toMatchObject({ hosts: [] });
    expect(glabRuns().filter((run) => run.startsWith("auth"))).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("Settings read before gh's hosts are known runs no glab for a GitHub Enterprise host with a gitlab label", async () => {
    const enterprise = "code.gitlab.acme.com";
    const admitted = new Set<string>();
    const fetch = gitlab();
    const { host } = setup({
      fetch,
      githubClaims: (name) => isRecognisedGithubHost(name) || admitted.has(name),
      hostsSettled: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        admitted.add(enterprise);
      },
      remotes: [`git@${enterprise}:platform/tools.git`],
    });
    await expect(host.settings.snapshot(signal)).resolves.toMatchObject({ hosts: [] });
    expect(glabRuns().filter((run) => run.startsWith("auth"))).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
