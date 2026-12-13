import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChildProcess, type spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import {
  decodeDesktopAgentWorkSnapshot,
  type DesktopAgentWorkSnapshot,
  type KeepAwakePolicy,
} from "@octant/contracts";
import {
  createProcessKeepAwakeInhibitor,
  HOST_KEEP_AWAKE_CHECK_INTERVAL_MS,
  HOST_KEEP_AWAKE_SETTLED_HOLD_MS,
  HostKeepAwake,
  isWslKernelRelease,
  keepAwakeInhibitorCommand,
  POWERSHELL_FLAGS,
  serverHoldsKeepAwake,
  windowsKeepAwakeScript,
  type KeepAwakeHold,
  type KeepAwakeInhibitorPort,
} from "./hostKeepAwake";

const BASE_NOW_MS = Date.parse("2026-12-08T12:00:00.000Z");

function work(
  overrides: {
    readonly keepAwake?: KeepAwakePolicy;
    readonly chat?: number;
    readonly code?: number;
    readonly nextRoutineDueAt?: string | null;
  } = {},
): DesktopAgentWorkSnapshot {
  return decodeDesktopAgentWorkSnapshot({
    keepAwake: overrides.keepAwake ?? "always",
    turns: { chat: overrides.chat ?? 0, work: 0, code: overrides.code ?? 0 },
    childRuns: 0,
    coordinatorWorkers: 0,
    nextRoutineDueAt: overrides.nextRoutineDueAt ?? null,
    observedAt: new Date(Date.now()).toISOString(),
  });
}

function fakeInhibitor() {
  let refuse = false;
  const held = new Set<number>();
  const lost = new Map<number, () => void>();
  let next = 1;
  let acquires = 0;
  const port: KeepAwakeInhibitorPort = {
    acquire: async (onLost) => {
      acquires += 1;
      if (refuse) return undefined;
      const id = next;
      next += 1;
      held.add(id);
      lost.set(id, () => {
        held.delete(id);
        onLost();
      });
      const hold: KeepAwakeHold = { pid: id, release: () => held.delete(id) };
      return hold;
    },
  };
  return {
    port,
    held,
    acquires: () => acquires,
    refuse: (value: boolean) => {
      refuse = value;
    },
    endOnItsOwn: (id: number) => lost.get(id)?.(),
  };
}

describe("the host's own keep-awake hold", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds an inhibitor while a turn runs and releases it a minute after work ends", async () => {
    const inhibitor = fakeInhibitor();
    let current = work({ chat: 1 });
    const holder = new HostKeepAwake({
      inhibitor: inhibitor.port,
      readOnBattery: async () => false,
    });
    holder.start(() => current);
    await vi.advanceTimersByTimeAsync(0);
    expect(inhibitor.held.size).toBe(1);
    expect(holder.status()).toEqual({ state: "active", summary: "Kept awake: 1 turn running" });

    current = work();
    await vi.advanceTimersByTimeAsync(HOST_KEEP_AWAKE_CHECK_INTERVAL_MS);
    expect(inhibitor.held.size).toBe(1);
    expect(holder.status()).toEqual({ state: "active", summary: "Kept awake: recent work" });

    await vi.advanceTimersByTimeAsync(59_999);
    expect(inhibitor.held.size).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(inhibitor.held.size).toBe(0);
    expect(holder.status()).toEqual({ state: "idle", reason: "no-work" });
    holder.dispose();
  });

  it("holds for a routine due within five minutes", async () => {
    const inhibitor = fakeInhibitor();
    let current = work({ nextRoutineDueAt: new Date(BASE_NOW_MS + 6 * 60_000).toISOString() });
    const holder = new HostKeepAwake({
      inhibitor: inhibitor.port,
      readOnBattery: async () => false,
    });
    holder.start(() => current);
    await vi.advanceTimersByTimeAsync(0);
    expect(inhibitor.held.size).toBe(0);

    current = work({ nextRoutineDueAt: new Date(BASE_NOW_MS + 4 * 60_000).toISOString() });
    await vi.advanceTimersByTimeAsync(HOST_KEEP_AWAKE_CHECK_INTERVAL_MS);
    expect(inhibitor.held.size).toBe(1);
    expect(holder.status()).toEqual({ state: "active", summary: "Kept awake: routine due soon" });
    holder.dispose();
  });

  it("holds nothing on battery under While on power, and says so", async () => {
    const inhibitor = fakeInhibitor();
    let onBattery = true;
    const readOnBattery = vi.fn(async () => onBattery);
    const holder = new HostKeepAwake({ inhibitor: inhibitor.port, readOnBattery });
    holder.start(() => work({ keepAwake: "on-power", code: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(inhibitor.acquires()).toBe(0);
    expect(holder.status()).toEqual({ state: "idle", reason: "on-battery" });

    // Battery is read at most every 30 s, so a switch shows within that.
    onBattery = false;
    await vi.advanceTimersByTimeAsync(HOST_KEEP_AWAKE_CHECK_INTERVAL_MS);
    expect(inhibitor.held.size).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000 - HOST_KEEP_AWAKE_CHECK_INTERVAL_MS);
    expect(inhibitor.held.size).toBe(1);
    expect(readOnBattery).toHaveBeenCalledTimes(2);

    onBattery = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(inhibitor.held.size).toBe(0);
    expect(holder.status()).toEqual({ state: "idle", reason: "on-battery" });

    // Always holds on battery without reading it.
    const always = new HostKeepAwake({ inhibitor: inhibitor.port, readOnBattery });
    always.start(() => work({ keepAwake: "always", code: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(always.status()).toMatchObject({ state: "active" });
    always.dispose();
    holder.dispose();
  });

  it("releases at once when the setting becomes Never", async () => {
    const inhibitor = fakeInhibitor();
    let current = work({ chat: 1 });
    const holder = new HostKeepAwake({
      inhibitor: inhibitor.port,
      readOnBattery: async () => false,
    });
    holder.start(() => current);
    await vi.advanceTimersByTimeAsync(0);
    expect(inhibitor.held.size).toBe(1);

    current = work({ keepAwake: "never", chat: 1 });
    await holder.checkNow();
    expect(inhibitor.held.size).toBe(0);
    expect(holder.status()).toEqual({ state: "idle", reason: "disabled" });
    holder.dispose();
  });

  it("reports unavailable, never active, when the inhibitor cannot start", async () => {
    const inhibitor = fakeInhibitor();
    inhibitor.refuse(true);
    const holder = new HostKeepAwake({
      inhibitor: inhibitor.port,
      readOnBattery: async () => false,
    });
    const seen: string[] = [];
    holder.start(() => work({ chat: 1 }));
    for (let step = 0; step < 4; step += 1) {
      await vi.advanceTimersByTimeAsync(HOST_KEEP_AWAKE_CHECK_INTERVAL_MS);
      seen.push(holder.status().state);
    }
    expect(seen.every((state) => state === "unavailable")).toBe(true);

    const nowhere = new HostKeepAwake({
      inhibitor: createProcessKeepAwakeInhibitor({ kind: "unavailable" }),
      readOnBattery: async () => false,
    });
    nowhere.start(() => work({ chat: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(nowhere.status()).toEqual({ state: "unavailable" });
    nowhere.dispose();
    holder.dispose();
  });

  it("tries a failed inhibitor again, with a growing wait, while work continues", async () => {
    const inhibitor = fakeInhibitor();
    inhibitor.refuse(true);
    const holder = new HostKeepAwake({
      inhibitor: inhibitor.port,
      readOnBattery: async () => false,
    });
    holder.start(() => work({ code: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(inhibitor.acquires()).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(inhibitor.acquires()).toBe(2);
    // The wait doubles to 10 s: the check 5 s later does not try.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(inhibitor.acquires()).toBe(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(inhibitor.acquires()).toBe(3);

    inhibitor.refuse(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(inhibitor.held.size).toBe(1);
    expect(holder.status()).toMatchObject({ state: "active" });

    // A hold that lasted, then ended on its own while work continues, reads
    // unavailable and is tried again after 5 s: the kept hold reset the wait.
    await vi.advanceTimersByTimeAsync(HOST_KEEP_AWAKE_SETTLED_HOLD_MS);
    const [id] = [...inhibitor.held];
    inhibitor.endOnItsOwn(id ?? 0);
    expect(holder.status()).toEqual({ state: "unavailable" });
    const before = inhibitor.acquires();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(inhibitor.acquires()).toBe(before + 1);
    expect(inhibitor.held.size).toBe(1);
    holder.dispose();
  });

  it("keeps backing off when each hold ends as soon as it starts", async () => {
    // logind refusing the lock: systemd-inhibit starts, then exits at once.
    const inhibitor = fakeInhibitor();
    const holder = new HostKeepAwake({
      inhibitor: inhibitor.port,
      readOnBattery: async () => false,
    });
    holder.start(() => work({ code: 1 }));
    const tries: number[] = [];
    for (let second = 0; second <= 40; second += 5) {
      await vi.advanceTimersByTimeAsync(second === 0 ? 0 : 5_000);
      for (const id of inhibitor.held) inhibitor.endOnItsOwn(id);
      tries.push(inhibitor.acquires());
    }
    // Tries at 0, 5, 15 and 35 s: the wait doubles instead of resetting.
    expect(tries).toEqual([1, 2, 2, 3, 3, 3, 3, 4, 4]);
    expect(holder.status()).toEqual({ state: "unavailable" });
    holder.dispose();
  });

  it("releases when the host stops", async () => {
    const inhibitor = fakeInhibitor();
    const holder = new HostKeepAwake({
      inhibitor: inhibitor.port,
      readOnBattery: async () => false,
    });
    holder.start(() => work({ chat: 2 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(inhibitor.held.size).toBe(1);
    holder.dispose();
    expect(inhibitor.held.size).toBe(0);
    expect(holder.status()).toEqual({ state: "idle", reason: "no-work" });
    await vi.advanceTimersByTimeAsync(HOST_KEEP_AWAKE_CHECK_INTERVAL_MS * 3);
    expect(inhibitor.acquires()).toBe(1);
  });

  it("a host the desktop app owns starts no inhibitor of its own", () => {
    expect(serverHoldsKeepAwake("desktop")).toBe(false);
    expect(serverHoldsKeepAwake("foreground")).toBe(true);
    expect(serverHoldsKeepAwake("service")).toBe(true);
    expect(serverHoldsKeepAwake("web")).toBe(true);
    expect(serverHoldsKeepAwake(undefined)).toBe(true);
  });
});

describe("the keep-awake inhibitor command", () => {
  const windowsEnvironment = { SystemRoot: "C:\\Windows", TEMP: "C:\\Temp" };

  function decodedScript(args: ReadonlyArray<string>): string {
    return Buffer.from(args.at(-1) ?? "", "base64").toString("utf16le");
  }

  it("each platform's inhibitor keeps the display free to sleep", () => {
    expect(keepAwakeInhibitorCommand("darwin", 4242, {}, false)).toMatchObject({
      kind: "spawn",
      command: "/usr/bin/caffeinate",
      args: ["-i", "-w", "4242"],
    });
    const linux = keepAwakeInhibitorCommand("linux", 4242, {}, false);
    expect(linux).toMatchObject({
      kind: "spawn",
      command: "systemd-inhibit",
      stdin: "pipe",
    });
    if (linux.kind !== "spawn") throw new Error("expected a Linux command");
    expect(linux.args).toContain("--what=sleep");
    // systemd 252 and 255 (Debian 12, Ubuntu 24.04) exit at once on an option they do not know.
    expect(linux.args.filter((arg) => arg.startsWith("--"))).toEqual([
      "--what=sleep",
      "--mode=block",
      "--who=Octant",
      "--why=Agents are working",
    ]);
    expect(linux.args.join(" ")).not.toMatch(/idle|handle-lid|sudo|pkexec/);

    const windows = keepAwakeInhibitorCommand("win32", 4242, windowsEnvironment, false);
    if (windows.kind !== "spawn") throw new Error("expected a Windows command");
    expect(windows.command).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    // `-InputFormat None` keeps Windows PowerShell 5.1 from waiting on a redirected stdin.
    expect(windows.args.slice(0, 6)).toEqual([
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-InputFormat",
      "None",
      "-EncodedCommand",
    ]);
    expect(windows.readyLine).toBe(true);
    // A native host is waited on by its process id, as caffeinate does, with no pipe.
    expect(windows).toMatchObject({ stdin: "ignore", release: "terminate" });
    const script = decodedScript(windows.args);
    expect(script).toBe(windowsKeepAwakeScript({ pid: 4242 }));
    expect(script).toContain("Get-Process -Id 4242");
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED, never ES_DISPLAY_REQUIRED (0x2).
    expect(script).toContain("SetThreadExecutionState([uint32]2147483649)");
    expect(2147483649).toBe(0x80000001);
    expect(2147483649 & 0x2).toBe(0);
    expect(script).not.toMatch(/DISPLAY|2147483651|0x80000003/i);

    expect(keepAwakeInhibitorCommand("win32", 1, {}, false)).toEqual({ kind: "unavailable" });
    expect(keepAwakeInhibitorCommand("win32", 1, { SystemRoot: "Windows" }, false)).toEqual({
      kind: "unavailable",
    });
    expect(keepAwakeInhibitorCommand("freebsd", 1, {}, false)).toEqual({ kind: "unavailable" });
  });

  it("gives Windows PowerShell Windows' own system variables and none of Octant's secrets", () => {
    const windows = keepAwakeInhibitorCommand(
      "win32",
      4242,
      {
        SystemRoot: "C:\\Windows",
        Path: "C:\\Windows\\System32;C:\\Tools",
        PSModulePath: "C:\\Program Files\\WindowsPowerShell\\Modules",
        ComSpec: "C:\\Windows\\System32\\cmd.exe",
        OCTANT_BROKER_TOKEN: "secret",
        GH_TOKEN: "secret",
      },
      false,
    );
    if (windows.kind !== "spawn") throw new Error("expected a Windows command");
    expect(windows.env).toEqual({
      SYSTEMROOT: "C:\\Windows",
      PATH: "C:\\Windows\\System32;C:\\Tools",
      PSMODULEPATH: "C:\\Program Files\\WindowsPowerShell\\Modules",
      COMSPEC: "C:\\Windows\\System32\\cmd.exe",
    });
  });

  it("under WSL the hold goes through Windows PowerShell, not logind", () => {
    expect(isWslKernelRelease("5.15.167.4-microsoft-standard-WSL2\n")).toBe(true);
    expect(isWslKernelRelease("4.4.0-19041-Microsoft")).toBe(true);
    expect(isWslKernelRelease("6.8.0-49-generic")).toBe(false);
    const wsl = keepAwakeInhibitorCommand("linux", 4242, {}, true);
    if (wsl.kind !== "spawn") throw new Error("expected a WSL command");
    expect(wsl.command).toBe("powershell.exe");
    // The host's Linux process id means nothing to Windows, so the hold waits on the pipe.
    expect(wsl.stdin).toBe("pipe");
    expect(wsl.args.slice(0, POWERSHELL_FLAGS.length)).toEqual([...POWERSHELL_FLAGS]);
    expect(wsl.args.join(" ")).not.toContain("systemd-inhibit");
    expect(decodedScript(wsl.args)).toBe(windowsKeepAwakeScript("stdin"));
  });

  it("reports a command that cannot start as no hold", async () => {
    const inhibitor = createProcessKeepAwakeInhibitor({
      kind: "spawn",
      command: "/nonexistent/octant-keep-awake",
      args: [],
      stdin: "pipe",
      readyLine: false,
      release: "close-stdin-then-terminate",
    });
    await expect(inhibitor.acquire(() => undefined)).resolves.toBeUndefined();
  });

  it.each([true, false])(
    "allows a cold PowerShell start but releases a silent child (ready %s)",
    async (ready) => {
      vi.useFakeTimers();
      try {
        const child = new ChildProcess();
        const stdout = new PassThrough();
        const kill = vi.fn();
        Object.assign(child, { stdout, kill, pid: 42 });
        const acquire = createProcessKeepAwakeInhibitor(
          keepAwakeInhibitorCommand("win32", 4242, windowsEnvironment, false),
          (() => child) as typeof spawn,
        ).acquire(vi.fn());
        await vi.advanceTimersByTimeAsync(16_000);
        expect(kill).not.toHaveBeenCalled();
        if (ready) stdout.write("held\n");
        await vi.advanceTimersByTimeAsync(14_000);
        const hold = await acquire;
        if (ready) {
          expect(hold?.pid).toBe(42);
          expect(kill).not.toHaveBeenCalled();
          hold?.release();
        } else expect(hold).toBeUndefined();
        expect(kill).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.runIf(process.platform !== "win32")(
    "reports what a refused hold printed, so the refusal can be diagnosed",
    async () => {
      const failures: string[] = [];
      const inhibitor = createProcessKeepAwakeInhibitor(
        {
          kind: "spawn",
          command: "/bin/sh",
          args: ["-c", "printf 'Loading'; echo 'Failed to inhibit: Access denied' >&2; exit 1"],
          stdin: "pipe",
          readyLine: true,
          release: "close-stdin-then-terminate",
        },
        undefined,
        (detail) => failures.push(detail),
      );
      await expect(inhibitor.acquire(() => undefined)).resolves.toBeUndefined();
      // Reported before the hold resolves, with everything the child printed.
      expect(failures).toEqual([
        "exited with code 1; stderr: Failed to inhibit: Access denied; stdout: Loading",
      ]);
    },
  );

  it.runIf(process.platform === "darwin")(
    "the real inhibitor starts caffeinate and leaves no child after release",
    async () => {
      const inhibitor = createProcessKeepAwakeInhibitor(
        keepAwakeInhibitorCommand("darwin", process.pid, process.env, false),
      );
      const lost = vi.fn();
      const hold = await inhibitor.acquire(lost);
      if (hold?.pid === undefined) throw new Error("caffeinate did not start");
      const pid = hold.pid;
      expect(() => process.kill(pid, 0)).not.toThrow();
      hold.release();
      await vi.waitFor(
        () => {
          expect(() => process.kill(pid, 0)).toThrow();
        },
        { timeout: 5_000 },
      );
      expect(lost).not.toHaveBeenCalled();
    },
  );
});
