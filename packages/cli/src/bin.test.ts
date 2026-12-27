import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { desktopIdentity } from "@octant/host-runtime";
import { describe, expect, it, vi } from "vitest";
import { hasInvalidLifecyclePositionals, parseArgs } from "./bin";
import { agentShorthand, refusesOnWindows, runCli } from "./cli";

describe("starting the agent without a subcommand", () => {
  it("keeps the prompt's words in order around the agent's switches", () => {
    expect(parseArgs(["agent", "compare", "A", "--plain", "B", "--last", "C"])).toEqual({
      command: "agent",
      flags: { plain: true, last: true },
      positional: ["compare", "A", "B", "C"],
    });
    // Other commands keep the general rule: a flag takes the next word.
    expect(parseArgs(["web", "--port", "4000"])?.flags).toEqual({ port: "4000" });
  });

  it("opens the agent for a bare command at a terminal and prints the usage without one", () => {
    expect(agentShorthand([], true)).toEqual(["agent"]);
    expect(agentShorthand([], false)).toEqual([]);
  });

  it("treats a leading agent flag or a quoted prompt as the agent, and leaves commands alone", () => {
    expect(agentShorthand(["--last"], false)).toEqual(["agent", "--last"]);
    expect(agentShorthand(["fix the tests"], false)).toEqual(["agent", "fix the tests"]);
    expect(agentShorthand(["status"], true)).toEqual(["status"]);
    expect(agentShorthand(["--version"], true)).toEqual(["--version"]);
  });
});

it("rejects plugin commands as unknown while keeping agent and MCP usage", async () => {
  const writes: string[] = [];
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    writes.push(String(chunk));
    return true;
  });
  try {
    expect(await runCli(["plugin", "check", "."], desktopIdentity("stable"))).toBe(1);
    const usage = writes.join("");
    expect(usage).toContain("octant agent ");
    expect(usage).toContain("octant mcp");
    expect(usage).not.toContain("octant plugin ");
  } finally {
    stdout.mockRestore();
  }
});

describe("server lifecycle CLI positionals", () => {
  it("takes one explicit list of thread settings groups and refuses repeated selectors", () => {
    const select = ["connect", "thread-settings", "on", "--groups", "settle,archive"];
    expect(parseArgs(select)).toEqual({
      command: "connect",
      positional: ["thread-settings", "on"],
      flags: { groups: "settle,archive" },
    });
    expect(parseArgs([...select, "--groups", "limits"])).toBeUndefined();
  });

  it("refuses to be told twice what the artifact library sends", () => {
    const turnOn = ["connect", "library", "on", "--send", "new"];
    expect(parseArgs(turnOn)?.flags).toEqual({ send: "new" });
    expect(parseArgs([...turnOn, "--send", "everything"])).toBeUndefined();
  });

  it("rejects an extra lifecycle positional before dispatch", () => {
    const args = parseArgs(["server", "disable", "typo"]);

    expect(args).toBeDefined();
    expect(hasInvalidLifecyclePositionals(args!.command, args!.positional)).toBe(true);
  });

  it("accepts exactly one lifecycle positional", () => {
    const args = parseArgs(["server", "disable"]);

    expect(args).toBeDefined();
    expect(hasInvalidLifecyclePositionals(args!.command, args!.positional)).toBe(false);
  });
});

describe("server lifecycle CLI output", () => {
  it("leads with direct pairing and keeps existing group commands in their own help", async () => {
    const writes: string[] = [];
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk: string | Uint8Array) => {
        writes.push(String(chunk));
        return true;
      });
    try {
      expect(await runCli(["--help"], desktopIdentity("stable"))).toBe(0);
      expect(writes.join("")).toContain("octant pair [--source");
      expect(writes.join("")).toContain("octant server start --create-service");
      expect(writes.join("")).toContain("octant connect thread-settings on [--groups <list>]");
      expect(writes.join("")).toContain("octant connect library [--json]");
      expect(writes.join("")).toContain(
        "default settle,archive, choose from settle,archive,limits,compaction",
      );
      expect(writes.join("")).toContain("octant public on [--funnel");
      expect(writes.join("")).toContain("octant public visitor share");
      expect(writes.join("")).toContain("octant hub --help");
      expect(writes.join("")).not.toContain("octant hub enable");
      expect(writes.join("")).not.toContain("octant plugin ");
      expect(writes.join("")).toContain("  octant mcp\n");
      writes.length = 0;
      expect(await runCli(["plugin", "create", "demo"], desktopIdentity("stable"))).toBe(1);
      expect(await runCli(["plugin", "install", "npm:demo"], desktopIdentity("stable"))).toBe(1);
      expect(await runCli(["plugin", "check", "."], desktopIdentity("stable"))).toBe(1);
      writes.length = 0;
      expect(await runCli(["hub", "--help"], desktopIdentity("stable"))).toBe(0);
      expect(writes.join("")).toContain("octant hub leave");
      expect(writes.join("")).toContain("octant hub status");
      expect(writes.join("")).not.toMatch(/hub (enable|join|promote|stand-in join-code)/);
    } finally {
      stdout.mockRestore();
    }
  });

  it("directs former group setup commands to pairing before opening a computer", async () => {
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      for (const args of [
        ["hub", "enable"],
        ["hub", "join", "old"],
        ["hub", "join-code"],
        ["hub", "promote", "--confirm"],
        ["hub", "read-threads", "project"],
      ]) {
        expect(await runCli(args, desktopIdentity("stable"))).toBe(1);
        expect(err).toHaveBeenLastCalledWith(expect.stringContaining("octant pair"));
      }
    } finally {
      err.mockRestore();
    }
  });

  // A cold CLI subprocess can take more than Vitest's 15 seconds when the
  // other workspace suites are running. Keep the child itself bounded.
  it("prints a bounded human status report", { timeout: 40_000 }, async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "octant-cli-status-"));
    try {
      const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>(
        (resolve, reject) => {
          execFile(
            "bun",
            [new URL("./bin.ts", import.meta.url).pathname, "server", "status"],
            { env: { ...process.env, OCTANT_DATA_DIR: dataDirectory }, timeout: 30_000 },
            (error, stdout, stderr) => {
              if (error === null) resolve({ stdout, stderr });
              else reject(error);
            },
          );
        },
      );

      expect(stdout).toContain("Octant server service:");
      expect(stderr).toBe("");
    } finally {
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  it("rejects invalid --port values on `octant status` with usage and exit code 1", async () => {
    for (const argv of [
      ["status", "--port", "abc"],
      ["status", "--port", "0"],
      ["status", "--port", "70000"],
      ["status", "--port"],
    ]) {
      const writes: string[] = [];
      const stdoutSpy = vi
        .spyOn(process.stdout, "write")
        .mockImplementation((chunk: string | Uint8Array) => {
          writes.push(String(chunk));
          return true;
        });
      try {
        const code = await runCli(argv, desktopIdentity("stable"));
        expect(code).toBe(1);
        expect(writes.join("")).toContain("octant status");
      } finally {
        stdoutSpy.mockRestore();
      }
    }
  });
});

/** Every file below a folder, relative to it; folders alone do not count. */
async function filesUnder(folder: string): Promise<ReadonlyArray<string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    .sort();
}

/** Nightly's window storage under a test HOME, where its Data choice lives. */
function nightlyStorage(home: string): string {
  return process.platform === "darwin"
    ? join(home, "Library", "Application Support", "Octant Nightly")
    : join(home, ".config", "Octant Nightly");
}

/** Points Nightly at Octant's host; with no choice it uses its own data. */
async function chooseOctantData(home: string): Promise<void> {
  if (process.platform === "win32") return;
  await mkdir(nightlyStorage(home), { recursive: true });
  await writeFile(join(nightlyStorage(home), "data-choice.json"), '{"data":"octant"}\n');
}

function runNightly(
  args: ReadonlyArray<string>,
  home: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const env: Record<string, string | undefined> = { ...process.env, HOME: home };
  delete env.OCTANT_DATA_DIR;
  delete env.OCTANT_SERVER_PORT;
  delete env.OCTANT_DESKTOP_BRIDGE_SECRET;
  // Nightly's window storage and own data then follow HOME on every platform.
  delete env.XDG_CONFIG_HOME;
  delete env.XDG_DATA_HOME;
  delete env.XDG_STATE_HOME;
  return new Promise((resolve) => {
    execFile(
      "bun",
      [new URL("./nightly/bin.ts", import.meta.url).pathname, ...args],
      { env },
      (error, stdout, stderr) =>
        resolve({ code: error === null ? 0 : Number(error.code ?? 1), stdout, stderr }),
    );
  });
}

// Every case here starts fresh CLI processes; on a hosted Linux runner each
// cold start took about 2 s, so the default 15 s per test ran out. The
// refusal case starts about eight in a row and took 57 s and then 60.05 s on
// the "Package tests" job in November 2026, so 60 s was not enough headroom.
describe("octant-nightly", { timeout: 180_000 }, () => {
  it("names itself from Nightly's identity record and lists only commands that attach", async () => {
    const home = await mkdtemp(join(tmpdir(), "octant-nightly-home-"));
    try {
      const help = await runNightly(["--help"], home);
      const version = await runNightly(["--version"], home);

      expect(help.code).toBe(0);
      expect(help.stdout.startsWith("Octant Nightly CLI\n")).toBe(true);
      expect(help.stdout).toContain("  octant-nightly agent ");
      expect(help.stdout).toContain("  octant-nightly server status");
      expect(help.stdout).not.toMatch(/^ {2}octant /m);
      expect(help.stdout).not.toContain("server start");
      expect(help.stdout).not.toContain("--dev");
      expect(version.stdout).toBe("octant-nightly development\n");
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it("refuses when Octant's host is not running and never starts one on Octant's data", async () => {
    const home = await mkdtemp(join(tmpdir(), "octant-nightly-home-"));
    try {
      await chooseOctantData(home);
      const agent = await runNightly(["agent", "--prompt", "hello", "--plain"], home);
      const start = await runNightly(["server", "start"], home);

      expect(agent.code).toBe(1);
      expect(agent.stderr).toBe(
        "Octant is not running on this host. Open Octant, or start its host with `octant server start`; octant-nightly never starts a host on Octant's data.\n",
      );
      expect(start.code).toBe(1);
      expect(start.stderr).toContain(
        "octant-nightly never starts, stops, installs or upgrades a host.",
      );
      for (const administers of [
        ["server", "run"],
        ["server", "install", "--artifact", home, "--pair"],
        ["web", "--dev", "--no-open"],
        ["hub", "enable", "--install-service"],
        ["hub", "disable", "--remove-service"],
      ]) {
        const refused = await runNightly(administers, home);
        expect(refused.code).toBe(1);
        expect(refused.stderr).toContain(
          "octant-nightly never starts, stops, installs or upgrades a host.",
        );
      }
      // No host wrote anything: no receipt, secret, journal or service file.
      expect(await filesUnder(join(home, "Library", "Application Support"))).toEqual(
        process.platform === "darwin" ? ["Octant Nightly/data-choice.json"] : [],
      );
      expect(await filesUnder(join(home, "Library", "LaunchAgents"))).toEqual([]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")(
    "names Nightly's own host when no Data choice is stored and that host is not running",
    async () => {
      const home = await mkdtemp(join(tmpdir(), "octant-nightly-home-"));
      try {
        const project = await runNightly(["project", "add", home], home);

        expect(project.code).toBe(1);
        expect(project.stderr).toBe(
          "Octant Nightly's own host is not running. Open Octant Nightly to start it; octant-nightly never starts a host.\n",
        );
        const logs = await runNightly(["server", "logs"], home);
        expect(logs.code).toBe(1);
        expect(logs.stderr).toBe(
          `Octant Nightly's own host has no service. Use \`octant-nightly status\` for its state; its log is ${join(home, "Library", "Logs", "Octant Nightly")}/service.log.\n`,
        );
        expect(await filesUnder(join(home, "Library", "Application Support"))).toEqual([]);
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    },
  );
});

describe("the CLI on Windows", () => {
  const refusal = (...argv: string[]) => {
    const args = parseArgs(argv);
    return args === undefined ? "unparsed" : refusesOnWindows(args);
  };

  it("runs the service commands, headless lifecycle commands, the foreground host and the web launcher", () => {
    for (const action of [
      "start",
      "stop",
      "restart",
      "status",
      "enable",
      "disable",
      "logs",
      "run",
      "install",
      "upgrade",
      "rollback",
      "uninstall",
    ])
      expect(refusal("server", action)).toBeUndefined();
    for (const cmd of ["up", "update", "rollback", "uninstall", "doctor"])
      expect(refusal(cmd)).toBeUndefined();
    expect(refusal("server", "status", "--port", "13773")).toBeUndefined();
    expect(refusal("web")).toBeUndefined();
    expect(refusal("web", "--no-open")).toBeUndefined();
  });

  it("names what it cannot do on Windows yet instead of failing on a POSIX path", () => {
    for (const argv of [
      ["agent", "fix the tests"],
      ["project", "list"],
      ["server", "start", "--pair"],
      ["web", "--dev"],
      ["web", "--port", "4000"],
      ["hub", "enable"],
    ])
      expect(refusal(...argv)).toMatch(/not available on Windows yet/);
  });
});
