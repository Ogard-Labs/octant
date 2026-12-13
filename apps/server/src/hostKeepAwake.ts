import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { win32 } from "node:path";
import {
  DEFAULT_KEEP_AWAKE_POLICY,
  type DesktopAgentWorkSnapshot,
  type HostKeepAwakeStatus,
  type KeepAwakePolicy,
} from "@octant/contracts";
import {
  formatKeepAwakeSummary,
  KEEP_AWAKE_RELEASE_DELAY_MS,
  keepAwakeDemand,
  nextKeepAwakeRetryDelayMs,
  type KeepAwakeDemand,
} from "@octant/domain";
import type { HostRuntimeServiceMode } from "@octant/host-runtime";
import { WINDOWS_PROCESS_ENVIRONMENT_NAMES } from "./process/windowsEnvironment";

/** How often the host rereads its running work, as the desktop app polls it. */
export const HOST_KEEP_AWAKE_CHECK_INTERVAL_MS = 5_000;
/**
 * Battery state is read at most this often, so a switch to battery under
 * `While on power` releases the hold within 30 s without a read every check.
 */
export const HOST_KEEP_AWAKE_BATTERY_READ_INTERVAL_MS = 30_000;
/**
 * How long a hold must last before it counts as kept and resets the retry
 * wait. A Linux lock logind refuses starts `systemd-inhibit`, which exits
 * moments later; resetting on every start would retry every 5 s for as long
 * as work runs instead of backing off.
 */
export const HOST_KEEP_AWAKE_SETTLED_HOLD_MS = 30_000;
/** A cold Windows PowerShell must start and compile the native call before it can confirm the hold. */
const READY_LINE_TIMEOUT_MS = 30_000;
/** How long a released Windows hold may take to exit before it is killed. */
const RELEASE_GRACE_MS = 2_000;
const BATTERY_READ_TIMEOUT_MS = 10_000;
/** How much of a failed inhibitor's stderr, and of its stdout, is kept for the warning. */
const STDERR_LIMIT_BYTES = 2_048;
/**
 * How long after a child exits its last stderr may still arrive. A grandchild
 * that inherited the pipe (the `cat` under `systemd-inhibit`) can hold it open,
 * so the exit is not held up longer than this.
 */
const EXIT_DRAIN_MS = 500;

/**
 * Whether this host process holds its own keep-awake inhibitor. A host the
 * desktop app owns leaves that to the desktop's hold; every other host
 * (`octant server run`, a service, a web host) holds its own, because nothing
 * else would keep the computer awake while its agents work.
 */
export function serverHoldsKeepAwake(
  serviceMode: Exclude<HostRuntimeServiceMode, "maintenance"> | undefined,
): boolean {
  return serviceMode !== "desktop";
}

/**
 * A Linux kernel whose release names Microsoft runs inside WSL. Read from the
 * kernel, not the environment: a host a systemd unit starts lacks the WSL
 * variables an interactive shell carries.
 */
export function isWslKernelRelease(release: string): boolean {
  return /microsoft/i.test(release);
}

/**
 * The Windows hold: `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)`
 * on PowerShell's pipeline thread, which then waits. Windows drops the request
 * when that thread's process exits. It never sets `ES_DISPLAY_REQUIRED`: the
 * display stays free to sleep. 2147483649 is 0x80000001, written in decimal
 * because Windows PowerShell reads `0x80000001` as a negative Int32.
 *
 * A native Windows host is waited on by its process id, as `caffeinate -w`
 * does, so the hold needs no pipe and ends when the host dies. Under WSL the
 * host's id is a Linux one Windows cannot see, so the hold waits for stdin to
 * close instead, which happens when the host releases it or dies.
 */
export function windowsKeepAwakeScript(waitFor: { readonly pid: number } | "stdin"): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -Namespace OctantKeepAwake -Name Power -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint esFlags);'",
    "if ([OctantKeepAwake.Power]::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }",
    "[Console]::Out.WriteLine('held')",
    "[Console]::Out.Flush()",
    waitFor === "stdin"
      ? "[void][Console]::In.ReadToEnd()"
      : `try { (Get-Process -Id ${String(Math.trunc(waitFor.pid))}).WaitForExit() } catch { }`,
  ].join("\n");
}

/**
 * Prints `PowerLineStatus`: `Offline` on battery, `Online` on power, `Unknown`
 * otherwise. It loads a shipped assembly rather than compiling a P/Invoke
 * with `Add-Type`, which would run the C# compiler on every read and is
 * refused under Constrained Language Mode.
 */
export const WINDOWS_POWER_STATUS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Windows.Forms",
  "[Console]::Out.WriteLine([System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus)",
].join("\n");

/**
 * `-InputFormat None` stops Windows PowerShell 5.1 from reading a redirected
 * stdin as script input before it runs the command: without it the hold and
 * the battery read wait for stdin to close and time out (seen on the Windows
 * CI runner at 15 s).
 */
export const POWERSHELL_FLAGS = [
  "-NoLogo",
  "-NoProfile",
  "-NonInteractive",
  "-InputFormat",
  "None",
  "-EncodedCommand",
] as const;

function encodePowerShell(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * Windows' own PowerShell by absolute path, or `undefined` when `SystemRoot`
 * is not a drive path. Its environment is Windows' own system variables,
 * copied as the full-access shell copies them, so Octant's broker secrets and
 * the person's other variables stay out. A narrower set with a replaced
 * `PSModulePath` never printed within 15 s on the Windows CI runner, where
 * shells given these variables start in under a second.
 */
function windowsPowerShell(environment: Environment):
  | {
      readonly path: string;
      readonly env: Readonly<Record<string, string>>;
    }
  | undefined {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(environment)) {
    const name = key.toUpperCase();
    if (value !== undefined && WINDOWS_PROCESS_ENVIRONMENT_NAMES.has(name)) env[name] = value;
  }
  const systemRoot = env.SYSTEMROOT ?? "";
  if (!/^[A-Za-z]:\\/.test(systemRoot)) return undefined;
  return {
    path: win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    env,
  };
}

export type KeepAwakeInhibitorCommand =
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "spawn";
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      /** Replaces the child's environment; absent inherits the host's. */
      readonly env?: Readonly<Record<string, string>>;
      /** A piped stdin the hold reads until release closes it. */
      readonly stdin: "pipe" | "ignore";
      /** Counted as held only after the child prints a line; otherwise once it spawns. */
      readonly readyLine: boolean;
      /**
       * `terminate`: SIGTERM. `close-stdin-then-terminate`: end stdin, then
       * SIGTERM. `close-stdin-then-kill`: end stdin, and kill the child if it
       * has not exited within 2 s.
       */
      readonly release: "terminate" | "close-stdin-then-terminate" | "close-stdin-then-kill";
    };

/**
 * The one command that keeps this computer from sleeping, never the display,
 * and needs no privilege: no sudo, polkit, elevation or service.
 */
export function keepAwakeInhibitorCommand(
  platform: NodeJS.Platform,
  serverPid: number,
  environment: Environment,
  isWsl: boolean,
): KeepAwakeInhibitorCommand {
  if (platform === "darwin") {
    // `-i` prevents idle sleep only; `-w` ends the assertion if the host dies.
    return {
      kind: "spawn",
      command: "/usr/bin/caffeinate",
      args: ["-i", "-w", String(serverPid)],
      stdin: "ignore",
      readyLine: false,
      release: "terminate",
    };
  }
  if (platform === "linux" && isWsl) {
    // logind inside WSL cannot keep Windows awake, so the hold goes through
    // Windows' PowerShell by WSL interop. A host that dies closes the pipe.
    return {
      kind: "spawn",
      command: "powershell.exe",
      args: [...POWERSHELL_FLAGS, encodePowerShell(windowsKeepAwakeScript("stdin"))],
      stdin: "pipe",
      readyLine: true,
      release: "close-stdin-then-kill",
    };
  }
  if (platform === "linux") {
    // A sleep lock, held while `cat` waits on the pipe. No `--no-ask-password`:
    // systemd 252 and 255 (Debian 12, Ubuntu 24.04) refuse that option and
    // exit at once. With no terminal and no polkit agent there is nothing to
    // prompt on; if logind refuses the lock, the child exits and the holder
    // backs off and tries again.
    return {
      kind: "spawn",
      command: "systemd-inhibit",
      args: ["--what=sleep", "--mode=block", "--who=Octant", "--why=Agents are working", "cat"],
      stdin: "pipe",
      readyLine: false,
      release: "close-stdin-then-terminate",
    };
  }
  if (platform === "win32") {
    const powershell = windowsPowerShell(environment);
    if (powershell === undefined) return { kind: "unavailable" };
    return {
      kind: "spawn",
      command: powershell.path,
      args: [...POWERSHELL_FLAGS, encodePowerShell(windowsKeepAwakeScript({ pid: serverPid }))],
      env: powershell.env,
      stdin: "ignore",
      readyLine: true,
      release: "terminate",
    };
  }
  return { kind: "unavailable" };
}

export interface KeepAwakeHold {
  /** The inhibitor's process, for evidence that release leaves no child. */
  readonly pid: number | undefined;
  readonly release: () => void;
}

export interface KeepAwakeInhibitorPort {
  /**
   * Starts a hold. Resolves `undefined` when it cannot start. `onLost` runs at
   * most once, only after a hold was returned, if it ends without a release.
   */
  readonly acquire: (onLost: () => void) => Promise<KeepAwakeHold | undefined>;
}

/**
 * Runs one inhibitor command per hold, handling `error` on the child and every
 * pipe. A hold that fails to start or ends on its own reports the first part
 * of its stderr, so a refused lock can be diagnosed.
 */
export function createProcessKeepAwakeInhibitor(
  command: KeepAwakeInhibitorCommand,
  spawnProcess: typeof spawn = spawn,
  reportFailure: (detail: string) => void = () => undefined,
): KeepAwakeInhibitorPort {
  return {
    acquire: (onLost) =>
      new Promise((resolve) => {
        if (command.kind === "unavailable") {
          resolve(undefined);
          return;
        }
        let child: ChildProcess;
        try {
          child = spawnProcess(command.command, [...command.args], {
            stdio: [command.stdin, command.readyLine ? "pipe" : "ignore", "pipe"],
            shell: false,
            windowsHide: true,
            ...(command.env === undefined ? {} : { env: { ...command.env } }),
          });
        } catch {
          resolve(undefined);
          return;
        }
        let settled = false;
        let held = false;
        let released = false;
        let lostReported = false;
        let readyTimer: ReturnType<typeof setTimeout> | undefined;
        const clearReadyTimer = () => {
          if (readyTimer !== undefined) clearTimeout(readyTimer);
          readyTimer = undefined;
        };
        const exited = () => child.exitCode !== null || child.signalCode !== null;
        let stderr = "";
        let stdout = "";
        child.stderr?.setEncoding("utf8");
        child.stderr?.on("error", () => undefined);
        child.stderr?.on("data", (chunk: string) => {
          if (stderr.length < STDERR_LIMIT_BYTES) {
            stderr = (stderr + chunk).slice(0, STDERR_LIMIT_BYTES);
          }
        });
        // Reported at once, with whatever the child printed, so a caller that
        // sees no hold already has the reason.
        const report = (fallback: string) => {
          const parts = [fallback];
          const printedErr = stderr.trim().replace(/\s+/g, " ");
          const printedOut = stdout.trim().replace(/\s+/g, " ");
          if (printedErr !== "") parts.push(`stderr: ${printedErr}`);
          if (printedOut !== "") parts.push(`stdout: ${printedOut}`);
          try {
            reportFailure(parts.join("; "));
          } catch {
            // A report is best-effort.
          }
        };
        const release = () => {
          if (released) return;
          released = true;
          clearReadyTimer();
          if (exited()) return;
          if (command.release === "terminate") {
            child.kill("SIGTERM");
            return;
          }
          child.stdin?.end();
          if (command.release === "close-stdin-then-terminate") {
            child.kill("SIGTERM");
            return;
          }
          const grace = setTimeout(() => {
            if (!exited()) child.kill();
          }, RELEASE_GRACE_MS);
          grace.unref?.();
          child.once("exit", () => clearTimeout(grace));
        };
        const fail = (fallback: string) => {
          if (settled) return;
          settled = true;
          release();
          report(fallback);
          resolve(undefined);
        };
        const markHeld = () => {
          if (settled) return;
          settled = true;
          held = true;
          clearReadyTimer();
          resolve({ pid: child.pid, release });
        };
        const ended = (fallback: string) => {
          if (!held) {
            fail(fallback);
            return;
          }
          if (released || lostReported) return;
          lostReported = true;
          report(fallback);
          onLost();
        };
        child.on("error", (error) => ended(`could not start: ${error.message}`));
        child.once("exit", (code, signal) => {
          const fallback = `exited with ${code === null ? String(signal) : `code ${String(code)}`}`;
          // Its last stderr can arrive just after it exits; the pipes close once it has.
          const drained = setTimeout(() => ended(fallback), EXIT_DRAIN_MS);
          drained.unref?.();
          child.once("close", () => {
            clearTimeout(drained);
            ended(fallback);
          });
        });
        child.stdin?.on("error", () => undefined);
        child.stdout?.on("error", () => undefined);
        if (command.readyLine) {
          child.stdout?.setEncoding("utf8");
          child.stdout?.on("data", (chunk: string) => {
            if (held) return;
            stdout = (stdout + chunk).slice(0, STDERR_LIMIT_BYTES);
            if (stdout.includes("\n")) markHeld();
          });
          readyTimer = setTimeout(
            () =>
              fail(`did not say it held within ${String(READY_LINE_TIMEOUT_MS / 1000)} seconds`),
            READY_LINE_TIMEOUT_MS,
          );
          readyTimer.unref?.();
        } else {
          child.once("spawn", markHeld);
        }
      }),
  };
}

/**
 * Runs a short read with stdin closed, so Windows PowerShell never waits on
 * it, and gives up after the read timeout.
 */
function runForText(
  file: string,
  args: ReadonlyArray<string>,
  env?: Readonly<Record<string, string>>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(file, [...args], {
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
        ...(env === undefined ? {} : { env: { ...env } }),
      });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(() =>
        reject(new Error(`${file} did not answer within ${BATTERY_READ_TIMEOUT_MS} ms`)),
      );
    }, BATTERY_READ_TIMEOUT_MS);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("error", () => undefined);
    child.stderr?.on("error", () => undefined);
    child.stdout?.on("data", (chunk: string) => {
      if (stdout.length < 64 * 1024) stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(0, STDERR_LIMIT_BYTES);
    });
    child.on("error", (error) => finish(() => reject(error)));
    child.once("close", (code, signal) =>
      finish(() =>
        code === 0
          ? resolve(stdout)
          : reject(
              new Error(
                `${file} exited with ${code === null ? String(signal) : `code ${String(code)}`}: ${stderr.trim()}`,
              ),
            ),
      ),
    );
  });
}

/** Windows' `PowerLineStatus` (`Online`, `Offline` or `Unknown`), read through its own PowerShell. */
export async function readWindowsPowerLineStatus(environment: Environment): Promise<string> {
  const powershell = windowsPowerShell(environment);
  if (powershell === undefined) return "Unknown";
  const text = await runForText(
    powershell.path,
    [...POWERSHELL_FLAGS, encodePowerShell(WINDOWS_POWER_STATUS_SCRIPT)],
    powershell.env,
  );
  return text.trim();
}

/**
 * Whether this computer runs on battery. Unreadable counts as on power, as
 * the desktop's hold reads it, so an unknown state never drops a hold.
 */
export function createHostBatteryReader(
  platform: NodeJS.Platform,
  environment: Environment,
): () => Promise<boolean> {
  const read = async (): Promise<boolean> => {
    if (platform === "darwin") {
      return (await runForText("/usr/bin/pmset", ["-g", "batt"])).includes("'Battery Power'");
    }
    if (platform === "linux") {
      // A wireless mouse or keyboard registers a supply that always reads
      // Discharging (scope Device), so only the computer's own battery counts,
      // and mains power that is online wins over any battery.
      const field = (supply: string, name: string) =>
        readFile(`/sys/class/power_supply/${supply}/${name}`, "utf8").then(
          (text) => text.trim(),
          () => "",
        );
      let discharging = false;
      for (const supply of await readdir("/sys/class/power_supply")) {
        const type = await field(supply, "type");
        if (type === "Mains" && (await field(supply, "online")) === "1") return false;
        if (
          type === "Battery" &&
          (await field(supply, "scope")) !== "Device" &&
          (await field(supply, "status")) === "Discharging"
        )
          discharging = true;
      }
      return discharging;
    }
    if (platform === "win32") return (await readWindowsPowerLineStatus(environment)) === "Offline";
    return false;
  };
  return () => read().catch(() => false);
}

export interface HostKeepAwakeOptions {
  readonly inhibitor: KeepAwakeInhibitorPort;
  readonly readOnBattery: () => Promise<boolean>;
  readonly now?: () => number;
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
}

function scheduleWithTimeout(run: () => void, delayMs: number): () => void {
  const timer = setTimeout(run, delayMs);
  timer.unref?.();
  return () => clearTimeout(timer);
}

function sameStatus(left: HostKeepAwakeStatus, right: HostKeepAwakeStatus): boolean {
  if (left.state !== right.state) return false;
  if (left.state === "active" && right.state === "active") return left.summary === right.summary;
  if (left.state === "idle" && right.state === "idle") return left.reason === right.reason;
  return true;
}

/**
 * The host's own keep-awake hold, for a host the desktop app does not own.
 *
 * Checks running work every 5 s and holds the platform inhibitor while turns,
 * child runs, coordinator workers or a routine due within 5 minutes are
 * active and the policy permits it. Releases a minute after the last work
 * ends, and at once on `never`, on battery under `on-power`, and on dispose.
 * An inhibitor that cannot start, or ends while held, reads `unavailable` and
 * is tried again while work continues, after 5 s and then with a doubling wait
 * of at most 10 minutes; a hold that starts resets the wait.
 */
export class HostKeepAwake {
  readonly #inhibitor: KeepAwakeInhibitorPort;
  readonly #readOnBattery: () => Promise<boolean>;
  readonly #now: () => number;
  readonly #schedule: (run: () => void, delayMs: number) => () => void;

  #readSnapshot: (() => DesktopAgentWorkSnapshot | undefined) | undefined;
  #disposed = false;
  #hold: KeepAwakeHold | undefined;
  #holdToken: object | undefined;
  #heldSinceMs = 0;
  #hadWork = false;
  #retryNotBeforeMs = 0;
  #retryDelayMs: number | undefined;
  #batteryReadAtMs: number | undefined;
  #onBattery = false;
  #checking: Promise<void> | undefined;
  #cancelCheck: (() => void) | undefined;
  #cancelRelease: (() => void) | undefined;
  #status: HostKeepAwakeStatus = Object.freeze({ state: "idle", reason: "no-work" });

  constructor(options: HostKeepAwakeOptions) {
    this.#inhibitor = options.inhibitor;
    this.#readOnBattery = options.readOnBattery;
    this.#now = options.now ?? Date.now;
    this.#schedule = options.schedule ?? scheduleWithTimeout;
  }

  status(): HostKeepAwakeStatus {
    return this.#status;
  }

  /** Starts checking `readSnapshot` now and every 5 s until dispose. */
  start(readSnapshot: () => DesktopAgentWorkSnapshot | undefined): void {
    if (this.#disposed || this.#readSnapshot !== undefined) return;
    this.#readSnapshot = readSnapshot;
    this.#tick();
  }

  /** Runs one check now, after any check already running; resolves when it is done. */
  checkNow(): Promise<void> {
    if (this.#disposed) return Promise.resolve();
    const previous = this.#checking ?? Promise.resolve();
    const next = previous.then(() => this.#check());
    this.#checking = next;
    return next.finally(() => {
      if (this.#checking === next) this.#checking = undefined;
    });
  }

  /** Releases any hold at once and stops checking. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#cancelCheck?.();
    this.#cancelCheck = undefined;
    this.#cancelReleaseTimer();
    this.#releaseNow();
    this.#setStatus({ state: "idle", reason: "no-work" });
  }

  #tick(): void {
    if (this.#disposed) return;
    if (this.#checking === undefined) void this.checkNow();
    this.#cancelCheck = this.#schedule(() => this.#tick(), HOST_KEEP_AWAKE_CHECK_INTERVAL_MS);
  }

  async #check(): Promise<void> {
    if (this.#disposed || this.#readSnapshot === undefined) return;
    let snapshot: DesktopAgentWorkSnapshot | undefined;
    try {
      snapshot = this.#readSnapshot();
    } catch {
      snapshot = undefined;
    }
    const nowMs = this.#now();
    const policy: KeepAwakePolicy = snapshot?.keepAwake ?? DEFAULT_KEEP_AWAKE_POLICY;
    const demand = keepAwakeDemand(snapshot, nowMs);
    if (demand.hasWork && !this.#hadWork) this.#resetRetry();
    this.#hadWork = demand.hasWork;

    if (policy === "never") {
      this.#cancelReleaseTimer();
      this.#releaseNow();
      this.#setStatus({ state: "idle", reason: "disabled" });
      return;
    }
    if (!demand.hasWork) {
      if (this.#hold === undefined) {
        this.#setStatus({ state: "idle", reason: "no-work" });
        return;
      }
      this.#scheduleRelease();
      this.#setStatus({ state: "active", summary: formatKeepAwakeSummary(demand) });
      return;
    }
    this.#cancelReleaseTimer();
    if (policy === "on-power" && (await this.#batteryNow(nowMs))) {
      if (this.#disposed) return;
      this.#releaseNow();
      this.#setStatus({ state: "idle", reason: "on-battery" });
      return;
    }
    if (this.#disposed) return;
    if (this.#hold !== undefined) {
      this.#setStatus({ state: "active", summary: formatKeepAwakeSummary(demand) });
      return;
    }
    if (nowMs < this.#retryNotBeforeMs) {
      this.#setStatus({ state: "unavailable" });
      return;
    }
    await this.#acquire(demand);
  }

  async #acquire(demand: KeepAwakeDemand): Promise<void> {
    const token = {};
    let hold: KeepAwakeHold | undefined;
    try {
      hold = await this.#inhibitor.acquire(() => this.#holdLost(token));
    } catch {
      hold = undefined;
    }
    if (this.#disposed) {
      hold?.release();
      return;
    }
    if (hold === undefined) {
      this.#retryLater();
      this.#setStatus({ state: "unavailable" });
      return;
    }
    this.#hold = hold;
    this.#holdToken = token;
    this.#heldSinceMs = this.#now();
    this.#setStatus({ state: "active", summary: formatKeepAwakeSummary(demand) });
  }

  #holdLost(token: object): void {
    if (this.#disposed || this.#holdToken !== token) return;
    this.#hold = undefined;
    this.#holdToken = undefined;
    this.#cancelReleaseTimer();
    if (!this.#hadWork) {
      this.#setStatus({ state: "idle", reason: "no-work" });
      return;
    }
    // Only a hold that lasted counts as working; one that ended at once keeps
    // the wait growing.
    if (this.#now() - this.#heldSinceMs >= HOST_KEEP_AWAKE_SETTLED_HOLD_MS) this.#resetRetry();
    this.#retryLater();
    this.#setStatus({ state: "unavailable" });
  }

  async #batteryNow(nowMs: number): Promise<boolean> {
    if (
      this.#batteryReadAtMs === undefined ||
      nowMs - this.#batteryReadAtMs >= HOST_KEEP_AWAKE_BATTERY_READ_INTERVAL_MS
    ) {
      this.#batteryReadAtMs = nowMs;
      try {
        this.#onBattery = await this.#readOnBattery();
      } catch {
        this.#onBattery = false;
      }
    }
    return this.#onBattery;
  }

  #retryLater(): void {
    this.#retryDelayMs = nextKeepAwakeRetryDelayMs(this.#retryDelayMs);
    this.#retryNotBeforeMs = this.#now() + this.#retryDelayMs;
  }

  #resetRetry(): void {
    this.#retryDelayMs = undefined;
    this.#retryNotBeforeMs = 0;
  }

  #scheduleRelease(): void {
    if (this.#cancelRelease !== undefined) return;
    this.#cancelRelease = this.#schedule(() => {
      this.#cancelRelease = undefined;
      if (this.#disposed || this.#hadWork) return;
      this.#releaseNow();
      this.#setStatus({ state: "idle", reason: "no-work" });
    }, KEEP_AWAKE_RELEASE_DELAY_MS);
  }

  #cancelReleaseTimer(): void {
    this.#cancelRelease?.();
    this.#cancelRelease = undefined;
  }

  #releaseNow(): void {
    const hold = this.#hold;
    this.#hold = undefined;
    this.#holdToken = undefined;
    try {
      hold?.release();
    } catch {
      // Best-effort release; never throw during a policy change or shutdown.
    }
  }

  #setStatus(next: HostKeepAwakeStatus): void {
    const frozen = Object.freeze(next);
    if (sameStatus(this.#status, frozen)) return;
    this.#status = frozen;
  }
}

function readKernelRelease(): string {
  try {
    return readFileSync("/proc/sys/kernel/osrelease", "utf8");
  } catch {
    return "";
  }
}

/**
 * Warns once per distinct failure, so a lock that keeps being refused while
 * the holder backs off does not repeat the same line.
 */
function warnOnceEach(): (detail: string) => void {
  let last: string | undefined;
  return (detail) => {
    if (detail === last) return;
    last = detail;
    console.warn(`Octant could not keep this computer awake: ${detail}`);
  };
}

/** Builds the host's own hold for this process and platform. */
export function createHostKeepAwake(
  platform: NodeJS.Platform = process.platform,
  environment: Environment = process.env,
): HostKeepAwake {
  const isWsl = platform === "linux" && isWslKernelRelease(readKernelRelease());
  return new HostKeepAwake({
    inhibitor: createProcessKeepAwakeInhibitor(
      keepAwakeInhibitorCommand(platform, process.pid, environment, isWsl),
      spawn,
      warnOnceEach(),
    ),
    readOnBattery: createHostBatteryReader(platform, environment),
  });
}
