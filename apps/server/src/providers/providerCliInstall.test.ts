import { describe, expect, it, vi } from "vitest";
import type { DiscoveryCandidate } from "@octant/contracts";
import {
  fetchHttpsScript,
  makeProviderCliInstaller,
  PROVIDER_CLI_INSTALL_TIMEOUT_MS,
  type InstallerRun,
  type ProviderCliInstallPorts,
} from "./providerCliInstall";
import { runProviderCliUpdate } from "./providerCliUpdate";

const candidate = (driverKind: "claude" | "codex", version: string) =>
  ({
    driverKind,
    displayName: driverKind === "claude" ? "Claude Code" : "Codex",
    binaryPath: `/Users/person/.local/bin/${driverKind}`,
    version,
    readiness: "ready",
    pathSummary: "~/.local/bin",
    detectedAt: "2026-12-09T10:00:00.000Z",
  }) as unknown as DiscoveryCandidate;

function ports(overrides: Partial<ProviderCliInstallPorts> = {}) {
  let installed: DiscoveryCandidate | undefined;
  const removed: string[] = [];
  const base = {
    platform: "darwin",
    isFetchAllowed: () => true,
    fetchScript: vi.fn(async () => new TextEncoder().encode("#!/bin/sh\necho install\n")),
    findExecutable: vi.fn(async (name: string) => `/bin/${name}`),
    writeScript: vi.fn(async (_bytes: Uint8Array, extension: string) => {
      const path = `/data/provider-cli-installers/install-1/install${extension}`;
      return { path, remove: async () => void removed.push(path) };
    }),
    run: vi.fn(
      async (input: {
        readonly program: string;
        readonly args: ReadonlyArray<string>;
      }): Promise<InstallerRun> => {
        installed = candidate(input.program.endsWith("bash") ? "claude" : "codex", "1.2.3");
        return { status: "exited", exitCode: 0 };
      },
    ),
    scan: vi.fn(async () => (installed === undefined ? [] : [installed])),
    log: vi.fn(),
  };
  const all = { ...base, ...overrides };
  return { ports: all as ProviderCliInstallPorts, mocks: all, removed };
}

describe("installing a missing provider CLI", () => {
  it("installs Codex through the installer it fetched from chatgpt.com, without a prompt, and reports the version the scan finds", async () => {
    const { ports: installPorts, mocks, removed } = ports();
    const result = await makeProviderCliInstaller(installPorts).install("codex");
    expect(result).toEqual({
      kind: "provider-cli-installed",
      driverKind: "codex",
      status: "installed",
      version: "1.2.3",
    });
    expect(mocks.fetchScript).toHaveBeenCalledWith(
      "https://chatgpt.com/codex/install.sh",
      1024 * 1024,
      expect.any(AbortSignal),
    );
    expect(mocks.run).toHaveBeenCalledWith({
      program: "/bin/sh",
      args: ["/data/provider-cli-installers/install-1/install.sh"],
      environment: { CODEX_NON_INTERACTIVE: "1" },
      timeoutMs: PROVIDER_CLI_INSTALL_TIMEOUT_MS,
      signal: expect.any(AbortSignal),
    });
    expect(removed).toEqual(["/data/provider-cli-installers/install-1/install.sh"]);
    expect(mocks.log).toHaveBeenCalledWith("Installing Codex: installed.");
  });

  it("runs the Claude Code installer it fetched over HTTPS from claude.ai, without a shell", async () => {
    const { ports: installPorts, mocks } = ports();
    const result = await makeProviderCliInstaller(installPorts).install("claude");
    expect(result).toMatchObject({ status: "installed", version: "1.2.3" });
    expect(vi.mocked(mocks.fetchScript).mock.calls[0]?.[0]).toBe("https://claude.ai/install.sh");
    // The fetched file is the only argument: no `-c`, no command string, no pipe.
    expect(mocks.run).toHaveBeenCalledWith(
      expect.objectContaining({
        program: "/bin/bash",
        args: ["/data/provider-cli-installers/install-1/install.sh"],
        environment: {},
      }),
    );
  });

  it("installs Antigravity from Google with bash and requires a matching scan", async () => {
    const { ports: installPorts, mocks } = ports({
      scan: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            ...candidate("claude", "1.5.30"),
            driverKind: "antigravity",
            displayName: "Google Antigravity",
          },
        ]),
    });
    const result = await makeProviderCliInstaller(installPorts).install("antigravity");
    expect(result).toMatchObject({
      driverKind: "antigravity",
      status: "installed",
      version: "1.5.30",
    });
    expect(mocks.fetchScript).toHaveBeenCalledWith(
      "https://antigravity.google/cli/install.sh",
      1024 * 1024,
      expect.any(AbortSignal),
    );
    expect(mocks.run).toHaveBeenCalledWith(
      expect.objectContaining({
        program: "/bin/bash",
        args: ["/data/provider-cli-installers/install-1/install.sh"],
      }),
    );
  });

  it("starts the installers on Windows without a shell", async () => {
    for (const [driverKind, url] of [
      ["claude", "https://claude.ai/install.ps1"],
      ["antigravity", "https://antigravity.google/cli/install.ps1"],
      ["codex", "https://chatgpt.com/codex/install.ps1"],
    ] as const) {
      const { ports: installPorts, mocks } = ports({
        platform: "win32",
        run: vi.fn(async () => ({ status: "exited" as const, exitCode: 0 })),
        scan: vi.fn(async () => []),
      });
      await makeProviderCliInstaller(installPorts).install(driverKind);
      expect(vi.mocked(mocks.fetchScript).mock.calls[0]?.[0]).toBe(url);
      expect(mocks.findExecutable).toHaveBeenCalledWith("powershell.exe");
      expect(mocks.run).toHaveBeenCalledWith(
        expect.objectContaining({
          program: "/bin/powershell.exe",
          args: [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            "/data/provider-cli-installers/install-1/install.ps1",
          ],
        }),
      );
    }
  });

  it("makes no request while Marketplace fetches is off", async () => {
    const { ports: installPorts, mocks } = ports({ isFetchAllowed: () => false });
    expect(await makeProviderCliInstaller(installPorts).install("codex")).toMatchObject({
      status: "refused",
      reason: "fetches-off",
    });
    expect(mocks.fetchScript).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("says the installer is missing when no program to run the script is found", async () => {
    const { ports: installPorts, mocks } = ports({ findExecutable: vi.fn(async () => undefined) });
    expect(await makeProviderCliInstaller(installPorts).install("claude")).toMatchObject({
      status: "refused",
      reason: "installer-missing",
      message: "This computer has no program to run the installer.",
    });
    expect(mocks.fetchScript).not.toHaveBeenCalled();
  });

  it("reports a failed install without its output or paths", async () => {
    const { ports: installPorts, removed } = ports({
      run: vi.fn(async () => ({ status: "exited" as const, exitCode: 3 })),
    });
    const result = await makeProviderCliInstaller(installPorts).install("codex");
    expect(result).toEqual({
      kind: "provider-cli-installed",
      driverKind: "codex",
      status: "failed",
      reason: "installer-failed",
      message: "The installer did not finish. Try again, or install it from its maker.",
    });
    expect(JSON.stringify(result)).not.toContain("/data");
    expect(removed).toHaveLength(1);
    const notFound = ports({
      run: vi.fn(async () => ({ status: "exited" as const, exitCode: 0 })),
    });
    expect(await makeProviderCliInstaller(notFound.ports).install("codex")).toMatchObject({
      status: "failed",
      reason: "not-found-after-install",
    });
    const download = ports({ fetchScript: vi.fn(async () => undefined) });
    expect(await makeProviderCliInstaller(download.ports).install("codex")).toMatchObject({
      reason: "download-failed",
    });
    expect(download.mocks.run).not.toHaveBeenCalled();
  });

  it("runs no installer for a runtime the scan already finds", async () => {
    const { ports: installPorts, mocks } = ports({
      scan: vi.fn(async () => [candidate("claude", "2.0.0")]),
    });
    expect(await makeProviderCliInstaller(installPorts).install("claude")).toEqual({
      kind: "provider-cli-installed",
      driverKind: "claude",
      status: "installed",
      version: "2.0.0",
    });
    expect(mocks.fetchScript).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("answers installing before a connection could idle out, and the next ask waits on the same installer", async () => {
    let finish: (run: InstallerRun) => void = () => undefined;
    const { ports: installPorts, mocks } = ports({
      answerWithinMs: 10,
      run: vi.fn(() => new Promise<InstallerRun>((resolve) => (finish = resolve))),
    });
    const installer = makeProviderCliInstaller(installPorts);
    expect(await installer.install("codex")).toEqual({
      kind: "provider-cli-installed",
      driverKind: "codex",
      status: "installing",
    });
    const again = installer.install("codex", { waiting: true });
    finish({ status: "exited", exitCode: 1 });
    expect(await again).toMatchObject({ status: "failed", reason: "installer-failed" });
    expect(mocks.run).toHaveBeenCalledTimes(1);
    expect(mocks.fetchScript).toHaveBeenCalledTimes(1);
  });

  it("tells every client that waits how an install that finished between two asks ended", async () => {
    let finish: (run: InstallerRun) => void = () => undefined;
    let clock = 0;
    const { ports: installPorts, mocks } = ports({
      answerWithinMs: 10,
      now: () => clock,
      run: vi.fn(() => new Promise<InstallerRun>((resolve) => (finish = resolve))),
    });
    const installer = makeProviderCliInstaller(installPorts);
    expect(await installer.install("claude")).toMatchObject({ status: "installing" });
    finish({ status: "exited", exitCode: 2 });
    await vi.waitFor(() => expect(mocks.log).toHaveBeenCalled());
    const waiting = { waiting: true };
    expect(await installer.install("claude", waiting)).toMatchObject({
      reason: "installer-failed",
    });
    // A second client, such as a phone, sees the same outcome: reading does not consume it.
    expect(await installer.install("claude", waiting)).toMatchObject({
      reason: "installer-failed",
    });
    clock = 5 * 60_000 + 1;
    expect(await installer.install("claude", waiting)).toMatchObject({
      status: "refused",
      reason: "not-running",
      message: "No install of this runtime is running.",
    });
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });

  it("starts a new install when Try again asks after a failure instead of answering the old outcome", async () => {
    const run = vi.fn<ProviderCliInstallPorts["run"]>(async () => ({
      status: "exited",
      exitCode: 1,
    }));
    const { ports: installPorts } = ports({ run });
    const installer = makeProviderCliInstaller(installPorts);
    expect(await installer.install("codex")).toMatchObject({ reason: "installer-failed" });
    expect(await installer.install("codex")).toMatchObject({ reason: "installer-failed" });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("refuses a waiting ask when nothing runs and nothing ended", async () => {
    const { ports: installPorts, mocks } = ports();
    expect(
      await makeProviderCliInstaller(installPorts).install("codex", { waiting: true }),
    ).toMatchObject({ status: "refused", reason: "not-running" });
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("refuses to install a runtime again after an installer could not be confirmed stopped", async () => {
    const run = vi.fn<ProviderCliInstallPorts["run"]>(async () => ({
      status: "cleanup-unconfirmed",
    }));
    const { ports: installPorts } = ports({ run });
    const installer = makeProviderCliInstaller(installPorts);
    expect(await installer.install("codex")).toMatchObject({ reason: "cleanup-unconfirmed" });
    expect(await installer.install("codex")).toMatchObject({
      status: "refused",
      reason: "cleanup-unconfirmed",
      message:
        "Octant could not confirm the installer stopped. Restart Octant before trying again.",
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(await installer.install("claude")).toMatchObject({ reason: "cleanup-unconfirmed" });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("stops every running install when the host closes, and starts none after", async () => {
    const run = vi.fn(
      (input: { readonly signal: AbortSignal }) =>
        new Promise<InstallerRun>((resolve) =>
          input.signal.addEventListener("abort", () => resolve({ status: "stopped" })),
        ),
    );
    const { ports: installPorts } = ports({ run });
    const installer = makeProviderCliInstaller(installPorts);
    const codex = installer.install("codex");
    const claude = installer.install("claude");
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    await installer.stopAll();
    expect(await codex).toMatchObject({ reason: "stopped" });
    expect(await claude).toMatchObject({ reason: "stopped" });
    expect(installer.stop("codex")).toBe(false);
    // An ask that arrives while the host closes starts nothing.
    expect(await installer.install("codex")).toMatchObject({
      status: "refused",
      reason: "stopped",
    });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("closes at once when no install runs, and as soon as a running one ends, leaving no timer to hold the process", async () => {
    // A ten-second timer left behind kept every closing host process alive.
    const timers = () =>
      process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;
    const idle = makeProviderCliInstaller(ports({}).ports);
    const before = timers();
    await idle.stopAll();
    expect(timers()).toBe(before);

    const run = vi.fn(
      (input: { readonly signal: AbortSignal }) =>
        new Promise<InstallerRun>((resolve) =>
          input.signal.addEventListener("abort", () => resolve({ status: "stopped" })),
        ),
    );
    const installer = makeProviderCliInstaller(ports({ run }).ports);
    void installer.install("codex");
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    const started = performance.now();
    const running = timers();
    await installer.stopAll();
    // The installer ended on the abort; the ten-second bound was neither waited out nor left behind.
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(timers()).toBeLessThanOrEqual(running);
  });

  it("stops the installer and its children when the person stops it", async () => {
    const { ports: installPorts } = ports({
      run: vi.fn(
        (input: { readonly signal: AbortSignal }) =>
          new Promise<InstallerRun>((resolve) =>
            input.signal.addEventListener("abort", () => resolve({ status: "stopped" })),
          ),
      ),
    });
    const installer = makeProviderCliInstaller(installPorts);
    expect(installer.stop("codex")).toBe(false);
    const running = installer.install("codex");
    await vi.waitFor(() => expect(installPorts.run).toHaveBeenCalled());
    expect(installer.stop("codex")).toBe(true);
    expect(await running).toMatchObject({ status: "failed", reason: "stopped" });
  });

  it("does not start the installer when Stop lands while its script is being written", async () => {
    const installer: { current?: ReturnType<typeof makeProviderCliInstaller> } = {};
    const {
      ports: installPorts,
      mocks,
      removed,
    } = ports({
      writeScript: vi.fn(async () => {
        installer.current?.stop("codex");
        return {
          path: "/data/provider-cli-installers/install-1/install.sh",
          remove: async () =>
            void removed.push("/data/provider-cli-installers/install-1/install.sh"),
        };
      }),
    });
    installer.current = makeProviderCliInstaller(installPorts);
    expect(await installer.current.install("codex")).toMatchObject({ reason: "stopped" });
    expect(mocks.run).not.toHaveBeenCalled();
    expect(removed).toHaveLength(1);
  });

  it.skipIf(process.platform === "win32")(
    "ends a running installer's process tree on stop",
    async () => {
      const controller = new AbortController();
      const started = Date.now();
      const run = runProviderCliUpdate({
        binaryPath: "/bin/sh",
        args: ["-c", "sleep 30 & sleep 30; wait"],
        cwd: "/",
        timeoutMs: 60_000,
        signal: controller.signal,
      });
      setTimeout(() => controller.abort(), 100);
      await expect(run).rejects.toMatchObject({
        category: "interrupted",
        diagnostic: { kind: "signaled" },
      });
      expect(Date.now() - started).toBeLessThan(10_000);
    },
  );
});

describe("fetching an installer script", () => {
  const respond = (status: number, init: { location?: string; body?: string } = {}) =>
    new Response(init.body ?? null, {
      status,
      headers: init.location === undefined ? {} : { location: init.location },
    });

  it("follows HTTPS redirects and refuses one that leaves HTTPS or a body past the limit", async () => {
    const signal = new AbortController().signal;
    const follows = vi.fn(async (url: string | URL | Request) =>
      String(url) === "https://claude.ai/install.sh"
        ? respond(302, { location: "https://downloads.claude.ai/bootstrap.sh" })
        : respond(200, { body: "echo ok" }),
    );
    expect(
      new TextDecoder().decode(
        await fetchHttpsScript("https://claude.ai/install.sh", 1024, signal, follows as never),
      ),
    ).toBe("echo ok");
    const downgrade = vi.fn(async () => respond(301, { location: "http://claude.ai/install.sh" }));
    expect(
      await fetchHttpsScript("https://claude.ai/install.sh", 1024, signal, downgrade as never),
    ).toBeUndefined();
    expect(downgrade).toHaveBeenCalledTimes(1);
    const malformed = vi.fn(async () => respond(302, { location: "http://[" }));
    expect(
      await fetchHttpsScript("https://claude.ai/install.sh", 1024, signal, malformed as never),
    ).toBeUndefined();
    const stalled = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    );
    expect(
      await fetchHttpsScript("https://claude.ai/install.sh", 1024, signal, stalled as never, 20),
    ).toBeUndefined();
    const large = vi.fn(async () => respond(200, { body: "x".repeat(2048) }));
    expect(
      await fetchHttpsScript("https://claude.ai/install.sh", 1024, signal, large as never),
    ).toBeUndefined();
  });
});
