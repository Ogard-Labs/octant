import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRecognisedGithubHost } from "@octant/domain/github-remote-identity";
import type { ForgeAdapter } from "@octant/plugin-api/forge";
import type { ForgeAdapterEntry } from "@octant/plugin-host/forges";
import type { GithubForgeBridgePorts } from "./githubForgeBridge";
import { ForgeAdapterRegistry } from "./forgeAdapterRegistry";
import { createForgeRouter } from "./forgeRouter";
import { createGitlabForgeHost } from "./gitlabForgeHost";
import { GlabLogin } from "./glabLogin";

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
function fakeGlab(): GlabLogin {
  const path = join(folder, "glab");
  const answer = (token: string) =>
    `echo '{"type":"success","instance_url":"https://gitlab.acme.example","token":{"type":"oauth2","token":"${token}"}}'`;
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

/** GitLab: `refused` tokens answer 401 everywhere; the merge-request list refuses `expired` ones. */
function gitlab(options: { readonly expired?: ReadonlySet<string> } = {}) {
  return vi.fn(async (request: Request) => {
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    const path = new URL(request.url).pathname;
    if (path === "/api/v4/version") return Response.json({ version: "19.6.0-ee" });
    if (options.expired?.has(token) === true) return new Response(null, { status: 401 });
    if (path === "/api/v4/user") return Response.json({ username: "ada" });
    if (path === "/api/v4/projects/platform%2Ftools/merge_requests") {
      return Response.json([mergeRequest]);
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
  } = {},
) {
  const registry = new ForgeAdapterRegistry();
  const inspectedAdapters = new Map<ForgeAdapter, ForgeAdapter>();
  const fetch = options.fetch ?? gitlab();
  const host = createGitlabForgeHost({
    registry,
    isEffective: options.effective ?? (() => true),
    otherForgeClaims: isRecognisedGithubHost,
    projectRemotes: async () => ["git@gitlab.acme.example:platform/tools.git"],
    dataDirectory: folder,
    environment: {},
    platform: "darwin",
    login: fakeGlab(),
    fetch,
  });
  const router = createForgeRouter({
    github: {
      claims: isRecognisedGithubHost,
      ...(options.github === undefined ? {} : { ports: options.github }),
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

describe("GitLab forge host", () => {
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

  it("an OAuth login that expires during a request is read again once, and a second refusal shows signed out", async () => {
    const fetch = gitlab({ expired: new Set([TOKEN, RENEWED]) });
    const { router, host } = setup({ fetch });

    await expect(router.pullRequests.listActive(project, signal)).resolves.toEqual({
      status: "unauthorized",
    });
    const listCalls = fetch.mock.calls
      .map(([request]) => request)
      .filter((request) => request.url.includes("/merge_requests"));
    expect(listCalls.map((request) => request.headers.get("authorization"))).toEqual([
      `Bearer ${TOKEN}`,
      `Bearer ${RENEWED}`,
    ]);
    expect(glabRuns().filter((run) => run.startsWith("auth credential-helper"))).toHaveLength(2);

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
});
