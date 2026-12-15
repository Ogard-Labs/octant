import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { formatHostInteractionMark } from "../apps/desktop/src/interactionTrace";
import {
  PACKAGED_SMOKE_PROCESS_PROBE_TIMEOUT_MS,
  PACKAGED_SMOKE_SERVER_PORT,
  packagedSmokeServerPort,
  PACKAGED_SMOKE_SERVER_URL,
  cleanupPackagedProcess,
  coldLaunchPhases,
  collectHostInteractionMarks,
  formatColdLaunchPhases,
  packagedServerEnvironment,
  rendererLaunchPhases,
  runBoundedCommand,
  sanitizedPackagedEnvironment,
  stagePackagedAppBundle,
  waitForProcessCleanup,
  type BoundedCommandHandle,
} from "./packaged-smoke-process";

describe("stagePackagedAppBundle", () => {
  it("copies the bundle outside the checkout it was built in", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-stage-source."));
    const source = join(root, "Octant.app");
    await mkdir(join(source, "Contents", "MacOS"), { recursive: true });
    await writeFile(join(source, "Contents", "MacOS", "Octant"), "#!/bin/sh\n", "utf8");
    await writeFile(join(source, "Contents", "Info.plist"), "<plist/>\n", "utf8");

    const staged = stagePackagedAppBundle(source);

    expect(staged).not.toBe(source);
    expect(dirname(staged)).not.toBe(root);
    expect(await readFile(join(staged, "Contents", "MacOS", "Octant"), "utf8")).toBe("#!/bin/sh\n");
    await rm(root, { recursive: true, force: true });
  });

  it("leaves a checkout without a built bundle to the smoke's own precondition", () => {
    expect(stagePackagedAppBundle("/tmp/octant-no-such-bundle/Octant.app")).toBe(
      "/tmp/octant-no-such-bundle/Octant.app",
    );
  });
});

describe("sanitizedPackagedEnvironment", () => {
  it("keeps only portable host values and excludes Bun-specific environment", () => {
    expect(
      sanitizedPackagedEnvironment(
        {
          HOME: "/Users/test",
          TMPDIR: "/tmp/",
          LANG: "en_US.UTF-8",
          PATH: "/opt/homebrew/bin:/usr/bin",
          BUN_INSTALL: "/Users/test/.bun",
          OCTANT_WEB_URL: "http://127.0.0.1:5173",
        },
        "/tmp/octant-data",
      ),
    ).toEqual({
      HOME: "/Users/test",
      TMPDIR: "/tmp/",
      LANG: "en_US.UTF-8",
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      OCTANT_DATA_DIR: "/tmp/octant-data",
    });
  });

  it("adds the deterministic server port used by packaged provider smokes", () => {
    expect(packagedServerEnvironment({ HOME: "/Users/test" }, "/tmp/octant-data")).toEqual({
      HOME: "/Users/test",
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      OCTANT_DATA_DIR: "/tmp/octant-data",
      OCTANT_SERVER_PORT: String(PACKAGED_SMOKE_SERVER_PORT),
    });
    expect(PACKAGED_SMOKE_SERVER_URL).toBe(`http://127.0.0.1:${PACKAGED_SMOKE_SERVER_PORT}`);
  });
});

describe("coldLaunchPhases", () => {
  it("reports each cold launch phase from the app's start and names the ones that never happened", () => {
    const stderr = new PassThrough();
    const marks = collectHostInteractionMarks(stderr);
    const line = (layer: "server" | "native-window" | "renderer", name: string, at: number) =>
      `${formatHostInteractionMark({ layer, name, at })}\n`;
    // A mark split across two chunks, and app output between marks, still read.
    const startLine = line("server", "host-start", 1_200);
    stderr.write(startLine.slice(0, 10));
    stderr.write(`${startLine.slice(10)}[server] unrelated output\n`);
    stderr.write(line("native-window", "ready-to-show", 9_000));
    stderr.write(line("renderer", "chat-bootstrap-sent", 9_400));
    stderr.write(line("renderer", "chat-bootstrap-sent", 40_000));

    const phases = coldLaunchPhases({
      launchedAt: 1_000,
      marks: marks(),
      hostListeningAt: 3_000,
      serverReadyAt: 3_100,
    });

    expect(phases).toEqual([
      { phase: "desktop starts the host", sinceLaunchMs: 200 },
      { phase: "host listening", sinceLaunchMs: 2_000 },
      { phase: "server.ready", sinceLaunchMs: 2_100 },
      { phase: "window opened", sinceLaunchMs: 8_000 },
      { phase: "Chat bootstrap request sent", sinceLaunchMs: 8_400 },
      { phase: "Chat bootstrap answered", sinceLaunchMs: undefined },
    ]);
    expect(formatColdLaunchPhases(phases)).toContain("Chat bootstrap answered: not observed");
  });
});

describe("rendererLaunchPhases", () => {
  it("a traced launch reports when the first thread rows are painted", () => {
    const stderr = new PassThrough();
    const marks = collectHostInteractionMarks(stderr);
    const line = (layer: "renderer" | "native-window", name: string, at: number) =>
      `${formatHostInteractionMark({ layer, name, at })}\n`;
    stderr.write(line("native-window", "ready-to-show", 1_400));
    stderr.write(line("renderer", "entry-evaluated", 1_650));
    stderr.write(line("renderer", "thread-rows-painted", 3_100));
    // A later list that paints again says nothing about launch.
    stderr.write(line("renderer", "thread-rows-painted", 9_000));

    expect(rendererLaunchPhases({ launchedAt: 1_000, marks: marks() })).toEqual([
      { phase: "renderer entry evaluated", sinceLaunchMs: 650 },
      { phase: "thread rows painted", sinceLaunchMs: 2_100 },
    ]);
  });

  it("names a launch whose list never painted rows as not observed", () => {
    expect(rendererLaunchPhases({ launchedAt: 1_000, marks: [] })).toEqual([
      { phase: "renderer entry evaluated", sinceLaunchMs: undefined },
      { phase: "thread rows painted", sinceLaunchMs: undefined },
    ]);
  });
});

describe("packagedSmokeServerPort", () => {
  it("keeps the default port unless the developer moves the smoke", () => {
    expect(packagedSmokeServerPort({})).toBe(13_773);
    expect(packagedSmokeServerPort({ OCTANT_SMOKE_SERVER_PORT: "" })).toBe(13_773);
    expect(packagedSmokeServerPort({ OCTANT_SMOKE_SERVER_PORT: "23456" })).toBe(23_456);
  });

  it("refuses a value that is not a TCP port", () => {
    for (const value of ["abc", "0", "70000", "12.5", "-1"]) {
      expect(() => packagedSmokeServerPort({ OCTANT_SMOKE_SERVER_PORT: value })).toThrow(
        "OCTANT_SMOKE_SERVER_PORT",
      );
    }
  });
});

describe("cleanupPackagedProcess", () => {
  it("polls transient process residue within a hard cleanup bound", async () => {
    const assertNoProcesses = vi
      .fn()
      .mockRejectedValueOnce(new Error("transient renderer"))
      .mockResolvedValue(undefined);

    await waitForProcessCleanup(assertNoProcesses, {
      timeoutMs: 20_000,
      intervalMs: 0,
      sleep: async () => undefined,
    });

    expect(assertNoProcesses).toHaveBeenCalledTimes(2);
    expect(assertNoProcesses).toHaveBeenNthCalledWith(1, PACKAGED_SMOKE_PROCESS_PROBE_TIMEOUT_MS);
  });

  it("terminates and awaits one timed-out cleanup subprocess before rejecting", async () => {
    let resolveExit: ((exitCode: number | null) => void) | undefined;
    let finalized = false;
    const exit = new Promise<number | null>((resolve) => {
      resolveExit = resolve;
    }).finally(() => {
      finalized = true;
    });
    const terminate = vi.fn(async () => {
      resolveExit?.(null);
      await exit;
    });
    const startCommand = vi.fn(
      (): BoundedCommandHandle => ({
        exit,
        stdout: Promise.resolve(""),
        stderr: Promise.resolve(""),
        terminate,
      }),
    );
    let probes = 0;

    await expect(
      waitForProcessCleanup(
        async (remainingMs) => {
          probes += 1;
          await runBoundedCommand("/bin/ps", [], {}, remainingMs, startCommand);
        },
        {
          timeoutMs: 10,
          probeTimeoutMs: 10,
          intervalMs: 0,
        },
      ),
    ).rejects.toThrow("timed out");

    expect(startCommand).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
    expect(finalized).toBe(true);
    expect(probes).toBe(1);
  });

  it("awaits process-group fallback and verifies child/listener cleanup after failure", async () => {
    const child = { exitCode: null, signalCode: null, pid: 42 };
    const requestQuit = vi.fn().mockRejectedValue(new Error("window unavailable"));
    const waitForExit = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const signalGroup = vi.fn();
    const waitForServerCleanup = vi.fn().mockResolvedValue(undefined);
    const assertNoProcesses = vi.fn().mockResolvedValue(undefined);

    await cleanupPackagedProcess({
      child,
      requestQuit,
      waitForExit,
      signalGroup,
      waitForServerCleanup,
      assertNoProcesses,
      gracefulTimeoutMs: 10,
      forceTimeoutMs: 5,
    });

    expect(requestQuit).toHaveBeenCalledOnce();
    expect(waitForExit.mock.calls).toEqual([
      [child, 10],
      [child, 10],
    ]);
    expect(signalGroup).toHaveBeenCalledWith(42, "SIGTERM");
    expect(waitForServerCleanup).toHaveBeenCalledOnce();
    expect(assertNoProcesses).toHaveBeenCalledOnce();
  });

  it("escalates the process group to SIGKILL when SIGTERM does not exit", async () => {
    const child = { exitCode: null, signalCode: null, pid: 84 };
    const waitForExit = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const signalGroup = vi.fn();

    await cleanupPackagedProcess({
      child,
      requestQuit: vi.fn().mockRejectedValue(new Error("window unavailable")),
      waitForExit,
      signalGroup,
      waitForServerCleanup: vi.fn().mockResolvedValue(undefined),
      assertNoProcesses: vi.fn().mockResolvedValue(undefined),
      gracefulTimeoutMs: 10,
      forceTimeoutMs: 5,
    });

    expect(signalGroup.mock.calls).toEqual([
      [84, "SIGTERM"],
      [84, "SIGKILL"],
    ]);
    expect(waitForExit.mock.calls.map((call) => call[1])).toEqual([10, 10, 5]);
  });
});
