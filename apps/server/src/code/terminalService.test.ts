import { decodeProjectId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { holdSecretValue } from "../process/secretRedaction";
import {
  MAX_RETAINED_ENDED_TERMINALS,
  MAX_TERMINAL_TRANSCRIPT_BYTES,
  TerminalService,
} from "./terminalService";

describe("TerminalService", () => {
  it("uses the Project's login in a local terminal, preserves confinement and releases it on exit or launch failure", async () => {
    const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
    const proc = fakeProcess();
    const port = {
      start: vi
        .fn()
        .mockReturnValueOnce(proc)
        .mockImplementationOnce(() => {
          throw new Error("start failed");
        }),
    };
    const cleanup = vi.fn();
    const current = vi.fn(() => true);
    const githubLaunch = vi.fn(async () => ({
      github: { host: "github.com", configDirectory: "/isolated" },
      current,
      cleanup,
    }));
    const service = new TerminalService({
      port,
      githubLaunch,
      credentials: { resolve: async () => "unused" },
      inheritedEnvironment: { GH_TOKEN: "ignored" },
    });
    const request = {
      terminalId: "test",
      projectId,
      shell: "/bin/sh",
      cwd: "/repo",
      stateScope: "project:test",
      columns: 80,
      rows: 24,
      strict: true,
      credentialReferences: [],
    };
    await service.launch(request);
    expect(githubLaunch).toHaveBeenCalledWith(projectId);
    expect(port.start).toHaveBeenCalledWith(
      expect.objectContaining({
        strict: true,
        environment: expect.objectContaining({ GH_HOST: "github.com", GH_CONFIG_DIR: "/isolated" }),
      }),
    );
    expect(port.start.mock.calls[0]?.[0].environment).not.toHaveProperty("GH_TOKEN");
    expect(cleanup).not.toHaveBeenCalled();
    proc.emitExit({ exitCode: 0 });
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
    await expect(service.launch({ ...request, terminalId: "retry" })).rejects.toThrow(
      "start failed",
    );
    expect(cleanup).toHaveBeenCalledTimes(2);
    await expect(service.launch({ ...request, admit: () => false })).rejects.toThrow(
      "authority changed",
    );
    expect(githubLaunch).toHaveBeenCalledTimes(2);
    current.mockReturnValue(false);
    await expect(service.launch({ ...request, terminalId: "stale" })).rejects.toThrow("signed out");
    expect(port.start).toHaveBeenCalledTimes(2);
    expect(cleanup).toHaveBeenCalledTimes(3);
  });

  it("keeps the shell a terminal launched with and a run's command still running, until it is launched again", async () => {
    const first = fakeProcess();
    const second = fakeProcess();
    const port = { start: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second) };
    const service = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: { resolve: async () => "unused" },
    });
    const request = {
      terminalId: "agent-terminal",
      shell: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      cwd: "/repo",
      stateScope: "work:test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
    } as const;
    await service.launch(request);
    service.noteAgentCommand("agent-terminal", "oo1234");
    expect(service.agentCommand("agent-terminal")).toEqual({
      shell: request.shell,
      pending: "oo1234",
    });
    service.noteAgentInterrupt("agent-terminal");
    expect(service.agentCommand("agent-terminal")).toMatchObject({ interrupted: true });
    // A new run's command starts uninterrupted.
    service.noteAgentCommand("agent-terminal", "oo5678");
    expect(service.agentCommand("agent-terminal")).not.toHaveProperty("interrupted");
    first.emitExit({ exitCode: 0 });
    await service.launch({ ...request, shell: "/bin/zsh" });
    expect(service.agentCommand("agent-terminal")).toEqual({ shell: "/bin/zsh" });
  });

  it("says the shell is at its prompt only when it, not a program it started, holds the foreground", async () => {
    let foreground: string | undefined = "node";
    const port = { start: vi.fn(() => ({ ...fakeProcess(), foreground: () => foreground })) };
    const service = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: { resolve: async () => "unused" },
    });
    await service.launch({
      terminalId: "agent-terminal",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "work:test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
    });
    expect(service.agentCommand("agent-terminal")).toMatchObject({ shellAtPrompt: false });
    foreground = "zsh";
    expect(service.agentCommand("agent-terminal")).toMatchObject({ shellAtPrompt: true });
    // A platform that cannot say (a Windows console) claims nothing.
    foreground = undefined;
    expect(service.agentCommand("agent-terminal")).not.toHaveProperty("shellAtPrompt");
  });

  it("refuses to replace an exited terminal until its protection cleanup succeeds", async () => {
    const process = fakeProcess();
    const port = { start: vi.fn(() => process) };
    const cleanup = vi.fn<() => Promise<void>>().mockRejectedValue(new Error("Cleanup uncertain"));
    const service = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: { resolve: async () => "unused" },
    });
    const request = {
      terminalId: "protected-terminal",
      shell: "/bin/sh",
      cwd: "/repo",
      stateScope: "project:test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
      onClosed: cleanup,
    } as const;
    await service.launch(request);
    process.emitExit({ exitCode: 0 });
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
    await expect(service.launch(request)).rejects.toThrow("Cleanup uncertain");
    expect(port.start).toHaveBeenCalledOnce();
    cleanup.mockResolvedValue(undefined);
    await expect(service.launch(request)).resolves.toMatchObject({ status: "running" });
    expect(port.start).toHaveBeenCalledTimes(2);
  });
  it("retains failed protection cleanup after shell exit and retries it when the terminal is closed", async () => {
    const process = fakeProcess();
    const cleanup = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("Cleanup uncertain"))
      .mockResolvedValue(undefined);
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "unused" },
    });
    await service.launch({
      terminalId: "protected-terminal",
      shell: "/bin/sh",
      cwd: "/repo",
      stateScope: "project:test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
      onClosed: cleanup,
    });
    process.emitExit({ exitCode: 0 });
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
    expect((await service.terminate("protected-terminal")).status).toBe("exited");
    expect(cleanup).toHaveBeenCalledTimes(2);
  });
  it("refuses a command when its authority is revoked during credential resolution", async () => {
    const process = fakeProcess();
    const port = { start: vi.fn(() => process) };
    let current = true;
    const service = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: {
        resolve: async () => {
          current = false;
          return "synthetic";
        },
      },
    });
    await expect(
      service.launch({
        terminalId: "terminal-action",
        shell: "/bin/sh",
        command: "printf should-not-run",
        cwd: "/repo",
        stateScope: "action",
        columns: 80,
        rows: 24,
        credentialReferences: [
          { environmentName: "OCTANT_ACTION_CREDENTIAL", reference: "fixture" },
        ],
        admit: () => current,
      }),
    ).rejects.toThrow("authority changed");
    expect(port.start).not.toHaveBeenCalled();
  });

  it("launches with allowlisted environment plus launch-only credential references", async () => {
    const process = fakeProcess();
    const port = { start: vi.fn(() => process) };
    const service = new TerminalService({
      port,
      inheritedEnvironment: { PATH: "/usr/bin", HOME: "/private/home", AWS_SECRET: "ambient" },
      credentials: { resolve: vi.fn(async (reference) => `resolved-${reference}`) },
    });

    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/private/repo",
      stateScope: "repo_test",
      columns: 100,
      rows: 30,
      credentialReferences: [{ environmentName: "OCTANT_API_TOKEN", reference: "provider:a" }],
    });

    expect(port.start).toHaveBeenCalledWith(
      expect.objectContaining({
        shell: "/bin/zsh",
        cwd: "/private/repo",
        stateScope: "repo_test",
        environment: {
          PATH: "/usr/bin",
          HOME: "/private/home",
          OCTANT_API_TOKEN: "resolved-provider:a",
        },
      }),
    );
  });

  it("puts the launcher first on PATH and lets the shell read it only when the launch carries one", async () => {
    const process = fakeProcess();
    const port = { start: vi.fn(() => process) };
    const service = new TerminalService({
      port,
      inheritedEnvironment: { PATH: "/usr/bin:/bin" },
      credentials: { resolve: vi.fn(async (reference) => `resolved-${reference}`) },
    });
    const launch = {
      shell: "/bin/zsh",
      cwd: "/private/repo",
      stateScope: "repo_test",
      columns: 100,
      rows: 30,
      credentialReferences: [],
    };

    await service.launch({ ...launch, terminalId: "terminal-plain" });
    await service.launch({
      ...launch,
      terminalId: "terminal-granted",
      launcher: {
        directory: "/Applications/Octant.app/Contents/Resources/terminal-launcher",
        readRoots: [
          "/Applications/Octant.app/Contents/Resources/terminal-launcher",
          "/Applications/Octant.app/Contents/MacOS/Octant",
        ],
      },
    });

    const [plain, granted] = port.start.mock.calls.map((call) => (call as unknown[])[0]);
    expect(plain).toMatchObject({ environment: { PATH: "/usr/bin:/bin" } });
    expect(plain).not.toHaveProperty("additionalReadRoots");
    expect(granted).toMatchObject({
      environment: {
        PATH: "/Applications/Octant.app/Contents/Resources/terminal-launcher:/usr/bin:/bin",
      },
      additionalReadRoots: [
        "/Applications/Octant.app/Contents/Resources/terminal-launcher",
        "/Applications/Octant.app/Contents/MacOS/Octant",
      ],
    });
  });

  it("fails the launch when the ownership receipt cannot be persisted", async () => {
    const process = fakeProcess();
    process.receiptReady = Promise.reject(new Error("receipt unavailable"));
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });

    await expect(
      service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      }),
    ).rejects.toThrow("receipt unavailable");
    expect(process.close).toHaveBeenCalledOnce();
    expect(() => service.attach("terminal-1")).toThrow("Terminal does not exist");
  });

  it("records a PTY exit that occurs while receipt persistence is pending", async () => {
    const process = fakeProcess();
    let resolveReceipt!: () => void;
    process.receiptReady = new Promise<void>((resolve) => {
      resolveReceipt = resolve;
    });
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });

    const launch = service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
    });
    await Promise.resolve();
    process.emitExit({ exitCode: 17 });
    resolveReceipt();

    await expect(launch).resolves.toMatchObject({
      status: "exited",
      canRerun: true,
      exitCode: 17,
    });
  });

  it("retains bounded redacted 64 KiB chunks with an explicit truncation marker", async () => {
    const process = fakeProcess();
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "private-token" },
    });
    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [{ environmentName: "TOKEN", reference: "one" }],
    });

    process.emitData(`${"x".repeat(MAX_TERMINAL_TRANSCRIPT_BYTES + 70_000)}private-token`);
    const snapshot = service.attach("terminal-1");

    expect(snapshot.transcript.byteLength).toBeLessThanOrEqual(MAX_TERMINAL_TRANSCRIPT_BYTES);
    expect(snapshot.transcript.chunks.every((chunk) => Buffer.byteLength(chunk) <= 64 * 1024)).toBe(
      true,
    );
    expect(snapshot.transcript.truncated).toBe(true);
    expect(snapshot.transcript.chunks.join("")).toContain("[Octant terminal output truncated]");
    expect(snapshot.transcript.chunks.join("")).not.toContain("private-token");
  });

  it("redacts credentials split across arbitrary PTY output callbacks", async () => {
    const process = fakeProcess();
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "private-token" },
    });
    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [{ environmentName: "TOKEN", reference: "one" }],
    });

    process.emitData("private-");
    process.emitData("token");

    expect(service.attach("terminal-1").transcript.chunks.join("")).toBe("[REDACTED]");
    expect(process.pause).toHaveBeenCalledTimes(2);
    expect(process.resume).toHaveBeenCalledTimes(2);
  });

  it("redacts a credential split one character per callback after a large transcript", async () => {
    const process = fakeProcess();
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "private-token" },
    });
    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [{ environmentName: "TOKEN", reference: "one" }],
    });
    const observer = vi.fn();
    service.observe("terminal-1", observer, { windowMs: 0 });

    process.emitData("x".repeat(200_000));
    for (const character of "private-tok") process.emitData(character);
    process.emitData("enprivate-");
    process.emitData("token done");

    const transcript = service.attach("terminal-1").transcript.chunks.join("");
    expect(transcript).toBe(`${"x".repeat(200_000)}[REDACTED][REDACTED] done`);
    const published = observer.mock.calls.map((call) => String(call[0].text)).join("");
    expect(published).not.toContain("private-to");
    expect(published).toBe(transcript);
  });

  it("forgets the oldest ended terminals nobody observes past the retention bound", async () => {
    const processes: Array<ReturnType<typeof fakeProcess>> = [];
    const launching = new TerminalService({
      port: {
        start: () => {
          const process = fakeProcess();
          processes.push(process);
          return process;
        },
      },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    for (let index = 0; index <= MAX_RETAINED_ENDED_TERMINALS + 1; index += 1) {
      await launching.launch({
        terminalId: `terminal-${index}`,
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
    }
    const stopObserving = launching.observe("terminal-0", () => undefined);
    for (const process of processes) process.emitExit({ exitCode: 0 });

    // The observed terminal stays however old it is; the oldest unobserved one goes.
    expect(launching.attach("terminal-0").status).toBe("exited");
    expect(() => launching.attach("terminal-1")).toThrow("Terminal does not exist.");
    expect(launching.attach("terminal-2").status).toBe("exited");
    stopObserving();
    expect(() => launching.attach("terminal-0")).toThrow("Terminal does not exist.");
    expect(launching.attach(`terminal-${MAX_RETAINED_ENDED_TERMINALS + 1}`).status).toBe("exited");
  });

  it("echoes the first output of a quiet terminal without waiting for the coalescing window", async () => {
    // Held on the trailing edge, a single keypress echo waited the whole
    // window before it reached the pane, which is the entire perceived latency
    // of typing into an otherwise idle shell.
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "private-token" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
      const observer = vi.fn();
      service.observe("terminal-1", observer);

      process.emitData("l");
      await vi.advanceTimersByTimeAsync(0);
      expect(observer).toHaveBeenCalledOnce();
      expect(observer.mock.calls[0]?.[0]).toMatchObject({ text: "l", replace: false });

      // A terminal still inside its window batches rather than publishing per
      // chunk, so a flood does not cost one emission per PTY callback.
      process.emitData("s");
      process.emitData(" -la\n");
      expect(observer).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(50);
      expect(observer).toHaveBeenCalledTimes(2);
      expect(observer.mock.calls[1]?.[0]).toMatchObject({ text: "s -la\n" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("emits at most once per 50 ms window from a flooding terminal", async () => {
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "private-token" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
      const observer = vi.fn();
      service.observe("terminal-1", observer);

      // One leading-edge publish, then one per 50 ms window: 21 in a second.
      for (let ms = 0; ms < 1000; ms += 1) {
        process.emitData("x");
        await vi.advanceTimersByTimeAsync(1);
      }

      expect(observer.mock.calls.length).toBeLessThanOrEqual(21);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives each observer its own window, so frame-rate readers do not change how often the record is written", async () => {
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "private-token" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
      const record = vi.fn();
      const live = vi.fn();
      service.observe("terminal-1", record);
      service.observe("terminal-1", live, { windowMs: 16 });

      for (let ms = 0; ms < 1000; ms += 1) {
        process.emitData("x");
        await vi.advanceTimersByTimeAsync(1);
      }

      await vi.advanceTimersByTimeAsync(100);
      expect(record.mock.calls.length).toBeLessThanOrEqual(22);
      expect(live.mock.calls.length).toBeGreaterThan(55);
      // Different cadences, the same bytes.
      const text = (calls: ReadonlyArray<ReadonlyArray<{ text: string }>>) =>
        calls.map((call) => call[0]!.text).join("");
      expect(text(live.mock.calls)).toBe(text(record.mock.calls));
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends a bounded reader the live window rather than a chunk past its limit", async () => {
    const process = fakeProcess();
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "private-token" },
    });
    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
    });
    const bounded = vi.fn();
    service.observe("terminal-1", bounded, { maxDeltaCharacters: 1_000 });

    process.emitData("y".repeat(5_000));

    expect(bounded).toHaveBeenCalledOnce();
    expect(bounded.mock.calls[0]?.[0]).toMatchObject({ replace: true, characters: 5_000 });
    expect(bounded.mock.calls[0]?.[0].text.length).toBe(5_000);
  });

  it("a window that reattaches is replayed up to its scrollback setting, not a 64 KiB tail", async () => {
    const process = fakeProcess();
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "private-token" },
    });
    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
    });
    // 5,000 lines of 79 characters: about 390 KiB, six 64 KiB tails.
    const lines = Array.from(
      { length: 5_000 },
      (_, index) => `line ${String(index).padStart(5, "0")} ${"x".repeat(68)}\n`,
    );
    process.emitData(lines.join(""));
    const end = lines.join("").length;

    const tail = service.readSince("terminal-1", Number.MAX_SAFE_INTEGER);
    expect(tail.replace).toBe(true);
    expect(tail.text.length).toBeLessThanOrEqual(64 * 1024);

    const replayed = service.readSince("terminal-1", Number.MAX_SAFE_INTEGER, {
      replayLines: 3_000,
    });
    expect(replayed).toMatchObject({ replace: true, characters: end });
    expect(replayed.text).toBe(lines.slice(-3_000).join(""));

    // More lines than the transcript holds replays all of it.
    const whole = service.readSince("terminal-1", 0, { replayLines: 10_000 });
    expect(whole.text).toBe(lines.join(""));

    // A window still within its lines continues with only what it missed.
    const near = end - lines.slice(-10).join("").length;
    const resumed = service.readSince("terminal-1", near, { replayLines: 3_000 });
    expect(resumed).toMatchObject({ replace: false, text: lines.slice(-10).join("") });
    // One further back than its lines is replayed them as a replace.
    const behind = service.readSince("terminal-1", 100, { replayLines: 3_000 });
    expect(behind).toMatchObject({ replace: true, text: lines.slice(-3_000).join("") });
  });

  it("publishes debounced redacted snapshots to terminal output observers", async () => {
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "private-token" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [{ environmentName: "TOKEN", reference: "one" }],
      });
      const observer = vi.fn();
      service.observe("terminal-1", observer);

      process.emitData("result private-");
      process.emitData("token\n");
      await vi.advanceTimersByTimeAsync(50);

      // A credential split across two PTY callbacks is held back until it can
      // be redacted, so no observer ever sees it in the clear however the
      // publishes happen to be batched.
      const published = observer.mock.calls.map((call) => String(call[0].text)).join("");
      expect(published).toBe("result [REDACTED]\n");
      expect(observer.mock.calls.every((call) => call[0].replace === false)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps sending appends after the transcript passes its ceiling", async () => {
    // A terminal that has printed a few builds' worth of output crosses the
    // ceiling and never comes back under it. Every line after that used to be
    // published as a full-window replace, so the pane wiped and repainted 64 KiB
    // to show eight characters — the observed "terminal hangs and loses
    // scrollback" on a long-lived shell.
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
      const observer = vi.fn();
      service.observe("terminal-1", observer);

      const line = `${"x".repeat(1_000)}\n`;
      for (
        let index = 0;
        index < Math.ceil(MAX_TERMINAL_TRANSCRIPT_BYTES / line.length) + 20;
        index++
      ) {
        process.emitData(line);
      }
      await vi.advanceTimersByTimeAsync(2_000);
      expect(service.attach("terminal-1").transcript.truncated).toBe(true);

      observer.mockClear();
      process.emitData("done\n");
      await vi.advanceTimersByTimeAsync(2_000);

      expect(observer).toHaveBeenCalledOnce();
      expect(observer).toHaveBeenCalledWith(
        expect.objectContaining({ text: "done\n", replace: false }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("publishes a line at the ceiling as promptly as one below it", async () => {
    // The delay was raised to a second once the transcript reported truncated,
    // and nothing ever lowered it again, so a long-lived shell answered every
    // keystroke a second late for the rest of its life.
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
      const observer = vi.fn();
      service.observe("terminal-1", observer);
      const line = `${"x".repeat(1_000)}\n`;
      for (
        let index = 0;
        index < Math.ceil(MAX_TERMINAL_TRANSCRIPT_BYTES / line.length) + 20;
        index++
      ) {
        process.emitData(line);
      }
      await vi.advanceTimersByTimeAsync(2_000);
      observer.mockClear();

      process.emitData("prompt\n");
      await vi.advanceTimersByTimeAsync(50);

      expect(observer).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("replaces rather than appends for a reader the transcript ceiling left behind", async () => {
    // The one case a replace is still the honest answer: the reader's position
    // was discarded to stay under the ceiling, so there is no delta to send.
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
      const observer = vi.fn();
      service.observe("terminal-1", observer, { afterCharacters: 0 });

      const line = `${"x".repeat(1_000)}\n`;
      for (
        let index = 0;
        index < Math.ceil(MAX_TERMINAL_TRANSCRIPT_BYTES / line.length) + 20;
        index++
      ) {
        process.emitData(line);
      }
      await vi.advanceTimersByTimeAsync(2_000);

      // The flood is published in batches, so the reader is only left behind
      // once the ceiling slides past the position it had already been sent.
      // That emission is the one that must replace rather than append.
      const emissions = observer.mock.calls.map(
        (call) => call[0] as { replace: boolean; text: string },
      );
      const replaced = emissions.find((emission) => emission.replace);
      expect(replaced).toBeDefined();
      expect(replaced!.text.length).toBeLessThanOrEqual(64 * 1024);
      expect(replaced!.text).toContain("[Octant terminal output truncated]");
    } finally {
      vi.useRealTimers();
    }
  });

  it("publishes output buffered after the launch snapshot when the observer attaches", async () => {
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });

      process.emitData("ready before observer\n");
      const observer = vi.fn();
      service.observe("terminal-1", observer);
      await vi.advanceTimersByTimeAsync(50);

      expect(observer).toHaveBeenCalledOnce();
      expect(observer).toHaveBeenCalledWith(
        expect.objectContaining({ text: "ready before observer\n", replace: false }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("withholds unresolved credential prefixes from live output", async () => {
    vi.useFakeTimers();
    try {
      const process = fakeProcess();
      const service = new TerminalService({
        port: { start: () => process },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "private-token" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [{ environmentName: "TOKEN", reference: "one" }],
      });
      const observer = vi.fn();
      service.observe("terminal-1", observer);

      process.emitData("private-");
      await vi.advanceTimersByTimeAsync(50);
      expect(observer).not.toHaveBeenCalled();

      process.emitData("token");
      await vi.advanceTimersByTimeAsync(50);
      expect(observer).toHaveBeenCalledWith(
        expect.objectContaining({ text: "[REDACTED]", replace: false }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("reapplies the transcript ceiling after expanding credential redaction", async () => {
    const process = fakeProcess();
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "x" },
    });
    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [{ environmentName: "TOKEN", reference: "one" }],
    });

    process.emitData("x".repeat(MAX_TERMINAL_TRANSCRIPT_BYTES));

    const snapshot = service.attach("terminal-1");
    expect(snapshot.transcript.byteLength).toBeLessThanOrEqual(MAX_TERMINAL_TRANSCRIPT_BYTES);
    expect(snapshot.transcript.truncated).toBe(true);
    expect(snapshot.transcript.chunks.join("")).not.toContain("x");
  });

  it("reattaches to one live PTY, coalesces resize, and restores restart evidence without rerunning", async () => {
    const process = fakeProcess();
    const port = { start: vi.fn(() => process) };
    const service = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
    });
    service.resize("terminal-1", 100, 30);
    service.resize("terminal-1", 120, 40);
    await Promise.resolve();

    expect(service.attach("terminal-1").status).toBe("running");
    expect(port.start).toHaveBeenCalledOnce();
    expect(process.resize).toHaveBeenCalledOnce();
    expect(process.resize).toHaveBeenCalledWith(120, 40);

    const restored = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
      restored: [{ terminalId: "old", transcript: ["before restart"], exitCode: 1 }],
    });
    expect(restored.attach("old")).toMatchObject({
      status: "interrupted",
      canRerun: true,
      exitCode: 1,
    });
    expect(port.start).toHaveBeenCalledOnce();
  });

  it("contains a resize that races a native PTY exit", async () => {
    const process = fakeProcess();
    process.resize.mockImplementation(() => {
      throw new Error("pty already closed");
    });
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    await service.launch({
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
    });

    service.resize("terminal-1", 120, 40);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(process.resize).toHaveBeenCalledOnce();
    expect(service.attach("terminal-1").status).toBe("running");
  });

  it("reuses a stopped terminal slot only after an explicit relaunch", async () => {
    const firstProcess = fakeProcess();
    const secondProcess = fakeProcess();
    const port = {
      start: vi.fn().mockReturnValueOnce(firstProcess).mockReturnValueOnce(secondProcess),
    };
    const service = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    const request = {
      terminalId: "terminal-1",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
    } as const;

    await service.launch(request);
    firstProcess.emitExit({ exitCode: 0 });
    await expect(service.launch(request)).resolves.toMatchObject({ status: "running" });

    expect(port.start).toHaveBeenCalledTimes(2);
  });

  it("closes every live terminal during server shutdown and leaves exited terminals alone", async () => {
    const first = fakeProcess();
    const second = fakeProcess();
    const port = { start: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second) };
    const service = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    for (const terminalId of ["terminal-1", "terminal-2"]) {
      await service.launch({
        terminalId,
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
    }

    await service.closeAll();
    await service.closeAll();

    expect(first.close).toHaveBeenCalledOnce();
    expect(second.close).toHaveBeenCalledOnce();
    expect(service.attach("terminal-1").status).toBe("interrupted");
    expect(service.attach("terminal-2").status).toBe("interrupted");
  });

  it("serializes concurrent launches for the same terminal id so only one PTY starts", async () => {
    let releaseResolve: ((value: string) => void) | undefined;
    const first = fakeProcess();
    const second = fakeProcess();
    const port = { start: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second) };
    const service = new TerminalService({
      port,
      inheritedEnvironment: {},
      credentials: {
        resolve: () =>
          new Promise<string>((resolve) => {
            releaseResolve = resolve;
          }),
      },
    });
    const request = {
      terminalId: "terminal-race",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [{ environmentName: "TOKEN", reference: "cred-1" }],
    } as const;

    const firstLaunch = service.launch(request);
    const secondLaunch = service.launch(request);
    await Promise.resolve();
    releaseResolve?.("secret-value");

    await expect(firstLaunch).resolves.toMatchObject({ status: "running" });
    await expect(secondLaunch).rejects.toThrow("already in use");
    expect(port.start).toHaveBeenCalledOnce();
  });

  it("runs protection cleanup once when PTY exit races with terminate", async () => {
    const process = fakeProcess();
    let releaseCleanup: (() => void) | undefined;
    const onClosed = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseCleanup = resolve;
        }),
    );
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    await service.launch({
      terminalId: "terminal-cleanup-race",
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      columns: 80,
      rows: 24,
      credentialReferences: [],
      onClosed,
    });

    process.emitExit({ exitCode: 0 });
    const terminating = service.terminate("terminal-cleanup-race");
    await Promise.resolve();
    expect(onClosed).toHaveBeenCalledOnce();
    releaseCleanup?.();
    await terminating;
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it("redacts host-known secrets across PTY chunks even without launch credential references", async () => {
    const process = fakeProcess();
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    const release = holdSecretValue("octant-held-secret-9876543210");
    try {
      await service.launch({
        terminalId: "terminal-host-secrets",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
      process.emitData("held=octant-held-");
      process.emitData("secret-9876543210\n");
      process.emitData("gh=ghp_1234567890abcdef");
      process.emitData("1234567890abcdef1234\n");

      const transcript = service.attach("terminal-host-secrets").transcript.chunks.join("");
      expect(transcript).not.toContain("octant-held-secret-9876543210");
      expect(transcript).not.toContain("ghp_1234567890abcdef1234567890abcdef1234");
      expect(transcript).toContain("[redacted secret]");
    } finally {
      release();
    }
  });

  it("keeps incremental readers consistent when host-known or shaped secrets span PTY callbacks", async () => {
    const process = fakeProcess();
    const service = new TerminalService({
      port: { start: () => process },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    const release = holdSecretValue("octant-held-secret-9876543210");
    try {
      await service.launch({
        terminalId: "terminal-incremental-host-secrets",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });

      const emissions: Array<{ readonly text: string; readonly replace: boolean }> = [];
      let observedText = "";
      service.observe(
        "terminal-incremental-host-secrets",
        (emission) => {
          emissions.push({ text: emission.text, replace: emission.replace });
          observedText = emission.replace ? emission.text : observedText + emission.text;
        },
        { windowMs: 0 },
      );

      let polledCursor = 0;
      let polledText = "";
      const poll = () => {
        const read = service.readSince("terminal-incremental-host-secrets", polledCursor);
        polledCursor = read.characters;
        polledText = read.replace ? read.text : polledText + read.text;
        return read;
      };

      // Case 1: Host-known secret prefix withheld across callbacks so incremental
      // readers neither observe the partial secret nor a corrupted suffix.
      process.emitData("held=octant-held-");
      const firstHeldPoll = poll();
      expect(firstHeldPoll.text).toBe("held=");
      expect(observedText).toBe("held=");

      process.emitData("secret-9876543210\n");
      const secondHeldPoll = poll();
      expect(secondHeldPoll.replace).toBe(false);
      expect(polledText).toBe("held=[redacted secret]\n");
      expect(observedText).toBe("held=[redacted secret]\n");
      expect(emissions.every((emission) => !emission.text.includes("octant-held-"))).toBe(true);

      // Case 2: Redaction rewrites behind an already-consumed cursor where the
      // rewritten transcript is longer than the prior cursor (pattern-shaped secret
      // with trailing text, plus a 2-character prefix split of a held secret).
      process.emitData("gh=ghp_1234567890abcdef");
      poll();
      process.emitData("1234567890abcdef1234 ok\n");
      const shapedPoll = poll();
      expect(shapedPoll.replace).toBe(true);
      expect(polledText).toBe("held=[redacted secret]\ngh=[redacted secret] ok\n");
      expect(observedText).toBe("held=[redacted secret]\ngh=[redacted secret] ok\n");
      expect(polledText).not.toContain("[Octant terminal output truncated]");

      process.emitData("short=oc");
      poll();
      process.emitData("tant-held-secret-9876543210\n");
      const shortSplitPoll = poll();
      expect(shortSplitPoll.replace).toBe(true);
      expect(polledText).toBe(
        "held=[redacted secret]\ngh=[redacted secret] ok\nshort=[redacted secret]\n",
      );
      expect(observedText).toBe(polledText);

      // Subsequent ordinary output resumes incrementally without forcing replace.
      process.emitData("tail\n");
      const tailPoll = poll();
      expect(tailPoll.replace).toBe(false);
      expect(tailPoll.text).toBe("tail\n");
      expect(polledText).toBe(
        "held=[redacted secret]\ngh=[redacted secret] ok\nshort=[redacted secret]\ntail\n",
      );
      expect(observedText).toBe(polledText);
    } finally {
      release();
    }
  });
});

function fakeProcess() {
  let data: (value: string) => void = () => undefined;
  let exit: (event: { exitCode: number; signal?: number }) => void = () => undefined;
  return {
    write: vi.fn(),
    resize: vi.fn(),
    close: vi.fn(async () => undefined),
    onData: vi.fn((listener: (value: string) => void) => {
      data = listener;
      return () => undefined;
    }),
    onExit: vi.fn((listener: (event: { exitCode: number; signal?: number }) => void) => {
      exit = listener;
      return () => undefined;
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    receiptReady: Promise.resolve(),
    emitData: (value: string) => data(value),
    emitExit: (event: { exitCode: number; signal?: number }) => exit(event),
  };
}
