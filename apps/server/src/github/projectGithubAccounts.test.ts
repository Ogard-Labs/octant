import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeProjectId, type GithubProfileList, type GithubProfileRef } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import type { GhCommandPort, GhCommandResult } from "../code/ghPullRequestPort";
import { createForgeRouter } from "../forges/forgeRouter";
import { createGithubForgeBridge } from "../forges/githubForgeBridge";
import { GhAuthenticationPort } from "./ghAuthenticationPort";
import { GhIssueWritePort } from "./ghIssueWritePort";
import { githubLaunchEnvironment } from "./ghProfileEnvironment";
import { GithubCapabilityService } from "./githubCapabilityService";
import { ProjectGithubAccounts } from "./projectGithubAccounts";

const signal = new AbortController().signal;
const host = "github.com";
const repository = { host, owner: "acme", repository: "app" };
const personal = { host, login: "personal" };
const work = { host, login: "work" };
const first = decodeProjectId("10000000-0000-4000-8000-000000000001");
const second = decodeProjectId("10000000-0000-4000-8000-000000000002");
const pull = { host, owner: "acme", name: "app", number: 7 };

function fixture(viewer?: GhCommandResult) {
  const profiles = vi.fn(
    async (): Promise<GithubProfileList> => ({
      status: "ready",
      profiles: [personal, work, { ...work, host: "code.example.com" }].map((entry, index) => ({
        ...entry,
        active: index === 0,
        gitProtocol: "https",
        scopes: [],
        state: "ready",
      })),
    }),
  );
  const calls: Array<{ login: string; args: readonly string[]; directory: string }> = [];
  const command: GhCommandPort = {
    async run(args, { environment }) {
      const directory = environment.GH_CONFIG_DIR ?? "";
      const file = readFileSync(join(directory, "hosts.yml"), "utf8");
      const login = /user: "([^"]+)"/.exec(file)?.[1] ?? "";
      calls.push({ login, args, directory });
      if (args.includes("user")) return viewer ?? { exitCode: 0, stdout: login };
      if (args.includes("repos/acme/app"))
        return { exitCode: login === "work" ? 0 : 1, stdout: "acme/app" };
      return { exitCode: 0, stdout: "" };
    },
  };
  const accounts = new ProjectGithubAccounts({ profiles }, command);
  const profile = vi.fn((id: typeof first): GithubProfileRef | undefined =>
    id === first ? personal : work,
  );
  const router = createForgeRouter({
    github: createGithubForgeBridge({
      command,
      admittedHosts: () => new Set([host]),
      projects: {
        accounts,
        profile,
        threadProject: () => second,
      },
    }),
  });
  return { accounts, calls, command, profile, profiles, router };
}

describe("Project GitHub logins", () => {
  it("keeps keyring logins selectable with an ambient token, without passing it to gh", async () => {
    const { command, calls } = fixture();
    const run = vi.spyOn(command, "run");
    const status = vi.fn(async () => ({
      exitCode: 0,
      stdout: JSON.stringify({
        hosts: {
          [host]: [
            { ...work, active: false, tokenSource: "keyring", gitProtocol: "https" },
            { ...personal, active: true, tokenSource: "plaintext", gitProtocol: "https" },
          ],
        },
      }),
    }));
    const service = new GithubCapabilityService(
      new GhAuthenticationPort({
        command: { run: status },
        inheritedEnvironment: { GITHUB_TOKEN: "ignored" },
      }),
    );
    const accounts = new ProjectGithubAccounts(service, command);
    expect(await service.resolveReadyProfile(work, signal)).toEqual({
      status: "refused",
      reason: "external-token",
    });
    expect(await accounts.storedProfile(work, signal)).toEqual({
      status: "ready",
      target: { ...work, active: false },
    });
    expect((await accounts.storedProfile(personal, signal)).status).toBe("refused");
    expect(await accounts.choices(repository, work, signal)).toEqual({
      profiles: [work],
      status: "ready",
    });
    const launch = await accounts.launch(work, signal);
    try {
      expect(launch?.github.host).toBe(host);
      expect(calls.map(({ login }) => login)).toEqual(["work", "work", "work"]);
      expect(status).toHaveBeenCalledWith(
        ["auth", "status", "--json", "hosts"],
        expect.objectContaining({
          environment: expect.not.objectContaining({ GITHUB_TOKEN: expect.anything() }),
        }),
        expect.anything(),
      );
      for (const [, { environment }] of run.mock.calls)
        expect(Object.keys(environment)).not.toContain("GITHUB_TOKEN");
    } finally {
      launch?.cleanup();
    }
  });
  it.each([
    [{ exitCode: 1, stdout: "", timedOut: true }, "unavailable"],
    [{ exitCode: 1, stdout: "", stderr: "HTTP 429" }, "rate-limited"],
    [{ exitCode: 4, stdout: "" }, "unauthorized"],
  ] as const)(
    "refuses issue tools with an accurate capability state (%s)",
    async (viewer, state) => {
      const { accounts } = fixture(viewer);
      const probe = vi.fn(async () => ({ state: "ready" as const, capabilities: [] }));
      expect(await accounts.snapshot(work, signal, probe)).toEqual({ state, capabilities: [] });
      expect(probe).not.toHaveBeenCalled();
    },
  );
  it("holds the verified configuration only while checking the selected Project's capabilities", async () => {
    const { accounts, calls } = fixture();
    await accounts.snapshot(work, signal, async (environment) => {
      expect(environment.GH_CONFIG_DIR).toBe(calls[0]?.directory);
      expect(existsSync(calls[0]?.directory ?? "")).toBe(true);
      return { state: "ready", capabilities: [] };
    });
    expect(existsSync(calls[0]?.directory ?? "")).toBe(false);
  });
  it.each([
    [{ exitCode: 1, stdout: "", timedOut: true }, { status: "timeout" }],
    [
      { exitCode: 1, stdout: "", stderr: "API rate limit exceeded. Retry-After: 18" },
      { status: "rate-limited", retryAfterSeconds: 18 },
    ],
    [{ exitCode: 1, stdout: "", stderr: "could not resolve host" }, { status: "disconnected" }],
    [
      { exitCode: 1, stdout: "", stderr: "HTTP 401" },
      { status: "unauthorized", signedOut: true },
    ],
    [
      { exitCode: 0, stdout: "personal" },
      { status: "unauthorized", signedOut: true },
    ],
  ] as const)(
    "preserves a refused viewer check's cause for a Project refresh (%j)",
    async (viewer, expected) => {
      const { router, calls } = fixture(viewer);
      expect(
        await router.pullRequests.listActive({ ...pull, projectId: second, limit: 5 }, signal),
      ).toEqual(expected);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.args).toContain("user");
      expect(existsSync(calls[0]?.directory ?? "")).toBe(false);
    },
  );
  it("distinguishes a missing login from an unavailable profile list", async () => {
    const { router, calls, profiles } = fixture();
    const request = { ...pull, projectId: second, limit: 5 };
    profiles.mockResolvedValueOnce({ status: "unavailable", profiles: [] });
    expect(await router.pullRequests.listActive(request, signal)).toEqual({
      status: "disconnected",
    });
    profiles.mockResolvedValueOnce({ status: "ready", profiles: [] });
    expect(await router.pullRequests.listActive(request, signal)).toEqual({
      status: "unauthorized",
      signedOut: true,
    });
    expect(calls).toHaveLength(0);
  });
  it("offers only verified logins with access, even when the active login cannot read the repository", async () => {
    const { accounts, calls } = fixture();
    expect(await accounts.choices(repository, undefined, signal)).toEqual({
      profiles: [work],
      status: "ready",
    });
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.args.slice(0, 3)).toEqual(["api", "--hostname", host]);
      expect(existsSync(call.directory)).toBe(false);
    }
  });
  it("keeps concurrent writes to the same repository isolated even for today's active login", async () => {
    const { router, calls } = fixture();
    await Promise.all(
      [first, second].map((projectId) =>
        router.actions.comment({ ...pull, projectId, body: "ok" }, signal),
      ),
    );
    const writes = calls.filter((call) => call.args.includes("comment"));
    expect(writes.map((call) => call.login).sort()).toEqual(["personal", "work"]);
    expect(new Set(writes.map((call) => call.directory)).size).toBe(2);
    expect(
      calls.some(
        (call) =>
          call.args.includes("switch") || call.args.includes("token") || existsSync(call.directory),
      ),
    ).toBe(false);
  });
  it.each([personal, undefined])(
    "refuses a comment when the Project login changes to %j during viewer verification",
    async (next) => {
      const { router, calls, command, profile } = fixture();
      const run = command.run;
      vi.spyOn(command, "run").mockImplementationOnce(async (...args) => {
        const viewer = await run(...args);
        profile.mockReturnValue(next);
        return viewer;
      });
      const result = await router.actions.comment(
        { ...pull, projectId: second, body: "ok" },
        signal,
      );
      expect(calls.map(({ args }) => args.includes("user"))).toEqual([true]);
      expect(result.status).toBe("unavailable");
      expect(existsSync(calls[0]?.directory ?? "")).toBe(false);
    },
  );
  it.each([work, undefined])(
    "refuses a review reply after switching from %j between the ownership check and the post",
    async (initial) => {
      const { router, command, profile } = fixture();
      profile.mockReturnValue(initial);
      const pullRequest = { number: 7, repository: { name: "app", owner: { login: "acme" } } };
      const run = vi.spyOn(command, "run").mockImplementation(async (args) => {
        if (args.includes("user")) return { exitCode: 0, stdout: "work" };
        profile.mockReturnValue(personal);
        return { exitCode: 0, stdout: JSON.stringify({ data: { node: { pullRequest } } }) };
      });
      const result = await router.actions.replyToReviewThread(
        { ...pull, projectId: second, threadNodeId: "PRRT_abc", body: "Fixed." },
        signal,
      );
      const commands = run.mock.calls.filter(([args]) => !args.includes("user"));
      expect(commands).toHaveLength(1);
      expect(commands[0]?.[0]).toContain("thread=PRRT_abc");
      expect(result.status).toBe("unavailable");
      const directory = commands[0]?.[1].environment.GH_CONFIG_DIR;
      if (initial) {
        expect(directory).toBeDefined();
        expect(existsSync(directory ?? "")).toBe(false);
      }
    },
  );
  it("refuses a legacy keyring fallback and never substitutes the active account after sign-out", async () => {
    const { accounts, router, calls, profiles } = fixture({ exitCode: 0, stdout: "personal" });
    expect(await accounts.prepare(work, signal)).toBeUndefined();
    expect(existsSync(calls[0]?.directory ?? "")).toBe(false);
    profiles.mockResolvedValue({ status: "ready", profiles: [] });
    expect(await accounts.choices(repository, work, signal)).toEqual({
      status: "signed-out",
      profiles: [],
    });
    await router.actions.comment({ ...pull, projectId: second, body: "ok" }, signal);
    expect(calls).toHaveLength(1);
  });
  it.each([work, undefined])(
    "stops a linked issue write if its %j login changes after the permission check",
    async (initial) => {
      const { accounts, command, profile } = fixture();
      profile.mockReturnValue(initial);
      const run = vi.spyOn(command, "run").mockImplementation(async (args) => {
        if (args.includes("user")) return { exitCode: 0, stdout: "work" };
        profile.mockReturnValue(personal);
        return { exitCode: 0, stdout: JSON.stringify({ push: true }) };
      });
      const issues = new GhIssueWritePort({
        command: accounts.commandFor(initial, () => profile(second)),
      });
      expect(await issues.close({ ...repository, number: 7 }, signal)).toEqual({
        status: "failed",
        reason: "unavailable",
      });
      expect(run.mock.calls.filter(([args]) => !args.includes("user"))).toHaveLength(1);
    },
  );
  it("releases the verified login if the Project changes while preparing an issue command", async () => {
    const { accounts, calls, command, profile } = fixture();
    const run = command.run;
    vi.spyOn(command, "run").mockImplementationOnce(async (...args) => {
      const viewer = await run(...args);
      profile.mockReturnValue(undefined);
      return viewer;
    });
    const issues = new GhIssueWritePort({
      command: accounts.commandFor(work, () => profile(second)),
    });
    expect(await issues.close({ ...repository, number: 7 }, signal)).toEqual({
      status: "failed",
      reason: "unavailable",
    });
    expect(calls.map(({ args }) => args.includes("user"))).toEqual([true]);
    expect(existsSync(calls[0]?.directory ?? "")).toBe(false);
  });
  it("passes only a temporary selector into an already filtered launch environment", async () => {
    const { accounts } = fixture();
    const launch = await accounts.launch(work, signal);
    if (!launch) throw new Error("Expected login");
    try {
      const base = {
        PATH: "/bin",
        gh_Token: "ignored",
        GITHUB_TOKEN: "ignored",
        GH_HOST: "wrong",
        GH_REPO: "wrong",
        GH_ENTERPRISE_TOKEN: "ignored",
        GITHUB_ENTERPRISE_TOKEN: "ignored",
      };
      expect(githubLaunchEnvironment(base, undefined)).toBe(base);
      expect(githubLaunchEnvironment(base, launch.github)).toEqual({
        PATH: "/bin",
        GH_HOST: host,
        GH_CONFIG_DIR: launch.github.configDirectory,
      });
      expect(readFileSync(join(launch.github.configDirectory, "hosts.yml"), "utf8")).toContain(
        'user: "work"',
      );
    } finally {
      launch.cleanup();
    }
    expect(existsSync(launch.github.configDirectory)).toBe(false);
  });
});
