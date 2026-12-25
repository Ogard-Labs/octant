import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeProjectId, type GithubProfileList } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import type { GhCommandPort } from "../code/ghPullRequestPort";
import { createForgeRouter } from "../forges/forgeRouter";
import { createGithubForgeBridge } from "../forges/githubForgeBridge";
import { githubLaunchEnvironment } from "./ghProfileEnvironment";
import { ProjectGithubAccounts } from "./projectGithubAccounts";

const signal = new AbortController().signal;
const host = "github.com";
const repository = { host, owner: "acme", repository: "app" };
const personal = { host, login: "personal" };
const work = { host, login: "work" };
const first = decodeProjectId("10000000-0000-4000-8000-000000000001");
const second = decodeProjectId("10000000-0000-4000-8000-000000000002");
const pull = { host, owner: "acme", name: "app", number: 7 };

function fixture(viewer?: string) {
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
      if (args.includes("user")) return { exitCode: 0, stdout: viewer ?? login };
      if (args.includes("repos/acme/app"))
        return { exitCode: login === "work" ? 0 : 1, stdout: "acme/app" };
      return { exitCode: 0, stdout: "" };
    },
  };
  const accounts = new ProjectGithubAccounts({ profiles }, command);
  const router = createForgeRouter({
    github: createGithubForgeBridge({
      command,
      admittedHosts: () => new Set([host]),
      projects: {
        accounts,
        profile: (id) => (id === first ? personal : work),
        threadProject: () => second,
      },
    }),
  });
  return { accounts, calls, profiles, router };
}

describe("Project GitHub logins", () => {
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
  it("refuses a legacy keyring fallback and never substitutes the active account after sign-out", async () => {
    const { accounts, router, calls, profiles } = fixture("personal");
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
