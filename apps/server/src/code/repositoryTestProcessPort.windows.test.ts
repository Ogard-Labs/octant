import { EventEmitter } from "node:events";
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAvailableTools } from "../scaffold/scaffoldFilesystem";
import { RepositoryTestProcessPort } from "./repositoryTestProcessPort";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function folder(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-windows-test-run-")));
  directories.push(directory);
  return directory;
}

function fakeChild(pid: number) {
  const events = new EventEmitter();
  const child = Object.assign(events, {
    pid,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    close(code: number | null) {
      child.stdout.end();
      child.stderr.end();
      events.emit("close", code, null);
    },
  });
  return child;
}

const confinementThatMustNotRun = {
  prepare: () => {
    throw new Error("A Windows test run is never prepared through the confinement port.");
  },
};

describe("a repository test or scaffold on a Windows host", () => {
  it("refuses under Strict, with a sandbox policy kept, or when the launch does not say, before anything starts", async () => {
    const spawn = vi.fn();
    const port = new RepositoryTestProcessPort({
      platform: "win32",
      spawn,
      confinement: confinementThatMustNotRun,
    });
    for (const strict of [true, undefined]) {
      await expect(
        port.execute({
          argv: [process.execPath, "-e", "void 0"],
          cwd: folder(),
          environment: {},
          timeoutMs: 1_000,
          ...(strict === undefined ? {} : { strict }),
        }),
      ).resolves.toMatchObject({ termination: "unavailable", cleanupUncertain: false });
    }
    await expect(
      port.execute({
        argv: [process.execPath, "-e", "void 0"],
        cwd: folder(),
        environment: {},
        timeoutMs: 1_000,
        strict: false,
        networkAccess: "none",
      }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("runs the command unconfined outside Strict, with Windows' own environment, and ends its whole tree on timeout", async () => {
    const child = fakeChild(4242);
    const spawn = vi.fn((_command: string, _args: readonly string[], _options: object) => child);
    const stopWindowsTree = vi.fn(async () => {
      child.close(1);
      return "stopped" as const;
    });
    const killProcessGroup = vi.fn();
    vi.stubEnv("SystemRoot", "C:\\Windows");
    try {
      const port = new RepositoryTestProcessPort({
        platform: "win32",
        spawn,
        stopWindowsTree,
        killProcessGroup,
        processGroupExists: () => false,
        confinement: confinementThatMustNotRun,
      });
      const result = await port.execute({
        argv: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
        cwd: folder(),
        environment: { CI: "1" },
        timeoutMs: 20,
        strict: false,
      });
      expect(spawn).toHaveBeenCalledWith(
        process.execPath,
        ["-e", "setInterval(() => {}, 1000)"],
        expect.objectContaining({
          shell: false,
          detached: false,
          env: expect.objectContaining({ CI: "1", SYSTEMROOT: "C:\\Windows" }),
        }),
      );
      expect(stopWindowsTree).toHaveBeenCalledWith(4242);
      expect(killProcessGroup).not.toHaveBeenCalled();
      expect(result).toMatchObject({ termination: "timed-out", cleanupUncertain: false });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("leaves the result uncertain when the tree stop fails", async () => {
    const child = fakeChild(4343);
    const port = new RepositoryTestProcessPort({
      platform: "win32",
      spawn: () => child,
      stopWindowsTree: async () => "failed" as const,
      processGroupExists: () => true,
      confinement: confinementThatMustNotRun,
    });
    const result = await port.execute({
      argv: [process.execPath, "-e", "void 0"],
      cwd: folder(),
      environment: {},
      timeoutMs: 10,
      strict: false,
    });
    expect(result).toMatchObject({ termination: "timed-out", cleanupUncertain: true });
    child.close(null);
  });

  it.each([
    { receipt: "fails", processIdentity: async () => Promise.reject(new Error("unreadable")) },
    { receipt: "is kept", processIdentity: async () => `sha256:${"a".repeat(64)}` },
  ])(
    "never stops a tree by the pid of a leader that already exited, which Windows may have reused (receipt $receipt)",
    async ({ processIdentity }) => {
      const child = fakeChild(4444);
      const stopWindowsTree = vi.fn(async () => "stopped" as const);
      const port = new RepositoryTestProcessPort({
        platform: "win32",
        spawn: () => {
          setTimeout(() => {
            child.emit("exit", 1, null);
            child.close(1);
          }, 0);
          return child;
        },
        stopWindowsTree,
        receiptDirectory: join(folder(), "receipts"),
        processIdentity,
        // The pid answers again: another process now holds it.
        processGroupExists: () => true,
        gracefulTimeoutMs: 1,
        confinement: confinementThatMustNotRun,
      });
      const result = await port.execute({
        argv: [process.execPath, "-e", "process.exit(1)"],
        cwd: folder(),
        environment: {},
        timeoutMs: 2_000,
        strict: false,
      });
      expect(result).toMatchObject({ termination: "exited", exitCode: 1 });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(stopWindowsTree).not.toHaveBeenCalled();
    },
  );

  it.each([
    { close: "arrives", expected: { termination: "exited", exitCode: 1, cleanupUncertain: false } },
    {
      close: "never arrives",
      expected: { termination: "unavailable", launched: true, cleanupUncertain: true },
    },
  ] as const)(
    "waits only the grace for a command with no receipt whose leader already exited (close $close)",
    async ({ close, expected }) => {
      const child = fakeChild(4444);
      const stopWindowsTree = vi.fn(async () => "stopped" as const);
      const port = new RepositoryTestProcessPort({
        platform: "win32",
        spawn: () => child,
        stopWindowsTree,
        receiptDirectory: join(folder(), "receipts"),
        processIdentity: async () => {
          child.emit("exit", 1, null);
          // What the leader started may hold the pipes; a dead pid cannot stop it.
          if (close === "arrives") setTimeout(() => child.close(1), 5);
          throw new Error("unreadable");
        },
        processGroupExists: () => true,
        gracefulTimeoutMs: 50,
        confinement: confinementThatMustNotRun,
      });
      const started = Date.now();
      const result = await port.execute({
        argv: [process.execPath, "-e", "process.exit(1)"],
        cwd: folder(),
        environment: {},
        timeoutMs: 5_000,
        strict: false,
      });
      expect(result).toMatchObject(expected);
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(stopWindowsTree).not.toHaveBeenCalled();
      child.close(null);
    },
  );

  it.runIf(process.platform === "win32")(
    "runs a real program outside Strict and returns its output and exit code",
    async () => {
      const port = new RepositoryTestProcessPort({ receiptDirectory: join(folder(), "receipts") });
      const result = await port.execute({
        argv: [process.execPath, "-e", "console.log('tests passed'); process.exit(3)"],
        cwd: folder(),
        environment: {},
        timeoutMs: 60_000,
        strict: false,
      });
      expect(result).toMatchObject({ termination: "exited", exitCode: 3 });
      expect(new TextDecoder().decode(result.stdout)).toContain("tests passed");
    },
    90_000,
  );

  it.runIf(process.platform === "win32")(
    "ends a real timed-out program and the program it started",
    async () => {
      const port = new RepositoryTestProcessPort({ receiptDirectory: join(folder(), "receipts") });
      const script = [
        "const { spawn } = require('node:child_process');",
        "spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
        "setInterval(() => {}, 1000);",
      ].join(" ");
      const result = await port.execute({
        argv: [process.execPath, "-e", script],
        cwd: folder(),
        environment: {},
        timeoutMs: 3_000,
        strict: false,
      });
      expect(result).toMatchObject({ termination: "timed-out", cleanupUncertain: false });
    },
    90_000,
  );
});

describe("a scaffold generator's availability on a Windows host", () => {
  it("finds a tool by its PATHEXT extension, as Windows does, and never by the bare name", async () => {
    const bin = folder();
    // PATHEXT spells extensions in capitals; Windows matches them in any case.
    for (const name of ["bunx.EXE", "npx"]) {
      writeFileSync(join(bin, name), "");
      chmodSync(join(bin, name), 0o755);
    }
    await expect(
      resolveAvailableTools(["bunx", "npx"], bin, {
        platform: "win32",
        pathExtensions: ".COM;.EXE;.BAT;.CMD",
      }),
    ).resolves.toEqual(["bunx"]);
  });
});
