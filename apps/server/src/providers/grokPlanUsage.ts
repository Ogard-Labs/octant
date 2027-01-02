import { spawn, type ChildProcess } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type {
  AcpAgentAuthentication,
  ProviderFailure,
  ProviderInstanceId,
  ProviderRateLimitOverage,
  ProviderRateLimitWindow,
  UtcTimestamp,
} from "@octant/contracts";
import type { ProviderContextFactsSource } from "@octant/provider-sdk/context-facts";
import { Effect, type Scope } from "effect";
import { nothingLeftToSignal } from "../process/processGroupRunningMember";
import { stopWindowsProcessTree } from "../process/windowsProcessTree";
import { sanitizeAcpEnvironment, type AcpLaunchSpec } from "./acpProcess";
import { GROK_ACCOUNT_VARIABLE_PATTERN, accountAcpProfile } from "./acpProfiles";
import {
  accountUsageFailure,
  accountWindowLimits,
  isRecord,
  readAccountUsage,
  resetTimestamp,
  sharedAccountUsageReadings,
  usedPercentWindow,
  type AccountUsageReadings,
} from "./accountUsageEndpoint";

const MAX_USAGE_BYTES = 1_048_576;
const USAGE_COMMAND_TIMEOUT_MS = 15_000;

const GROK_PERIOD_WINDOW: Readonly<Record<string, string>> = {
  weekly: "seven_day",
  week: "seven_day",
  "7d": "seven_day",
  daily: "one_day",
  day: "one_day",
  "24h": "one_day",
  monthly: "monthly",
  month: "monthly",
  "30d": "monthly",
  five_hour: "five_hour",
  "5h": "five_hour",
  hourly: "one_hour",
  "1h": "one_hour",
};

export interface GrokUsageCommandRunnerInput {
  readonly binaryPath: string;
  readonly grokHome?: string;
  /** Confined launch specification prepared by `AcpProcessPort.prepareGrokPlanUsage`. */
  readonly launch?: AcpLaunchSpec;
  /** Inherited host environment override (tests). */
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export type GrokUsageCommandRunner = (input: GrokUsageCommandRunnerInput) => Promise<string>;

export interface GrokPlanUsageOptions {
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly authentication?: AcpAgentAuthentication;
  /** Isolated account's `.grok` home; omitted for the computer's shared `~/.grok`. */
  readonly grokHome?: string;
  /** Confined launch builder using the selected account profile and runtime network. */
  readonly prepareLaunch?: Effect.Effect<AcpLaunchSpec, ProviderFailure, Scope.Scope>;
  readonly runUsageCommand?: GrokUsageCommandRunner;
  readonly clock?: () => string;
  /** Where the last reading of each account is kept; shared across drivers by default. */
  readonly readings?: AccountUsageReadings;
}

function grokOverage(value: unknown): ProviderRateLimitOverage | undefined {
  if (!isRecord(value) || typeof value.mode !== "string") return undefined;
  const mode = value.mode.trim().toLowerCase();
  const usedCents = value.usedCents;
  const hasValidUsed =
    typeof usedCents === "number" && Number.isFinite(usedCents) && usedCents >= 0;
  const inUse = hasValidUsed && usedCents > 0;
  if (mode === "unlimited" || mode === "nopersonallimit") {
    return {
      status: "allowed",
      ...(inUse ? { inUse: true } : {}),
    };
  }
  if (mode === "limited") {
    const limitCents = value.limitCents;
    if (
      !hasValidUsed ||
      typeof limitCents !== "number" ||
      !Number.isFinite(limitCents) ||
      limitCents <= 0
    ) {
      return undefined;
    }
    const ratio = usedCents / limitCents;
    return {
      status: usedCents >= limitCents ? "exhausted" : ratio >= 0.8 ? "warning" : "allowed",
      ...(inUse ? { inUse: true } : {}),
    };
  }
  return undefined;
}

/**
 * Parses the structured JSON emitted by `grok usage --json` (Grok Build 2.0+).
 * `usedPercent` is on the 0–100 scale (`0.43` means ~0.43% of the period used).
 * Retains only rolling window utilization, reset timestamp, and overage
 * availability — never account identifiers or billing details.
 */
export function parseGrokUsageCommandPayload(
  rawText: string,
  observedAt: UtcTimestamp,
): ReadonlyArray<ProviderRateLimitWindow> | undefined {
  if (Buffer.byteLength(rawText, "utf8") > MAX_USAGE_BYTES) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || parsed.status !== "ok") return undefined;
  if (typeof parsed.period !== "string") return undefined;
  const windowId = GROK_PERIOD_WINDOW[parsed.period.trim().toLowerCase()];
  if (windowId === undefined) return undefined;
  if (typeof parsed.usedPercent !== "number") return undefined;
  const resetsAt = resetTimestamp(parsed.resetsAt);
  const base = usedPercentWindow(windowId, parsed.usedPercent, resetsAt, observedAt);
  if (base === undefined) return undefined;
  const overage = grokOverage(parsed.payAsYouGo);
  return [{ ...base, ...(overage === undefined ? {} : { overage }) }];
}

/**
 * Builds a minimal, sanitized environment for `grok usage --json`. Uses the
 * Grok ACP Strict allowlist, strips every Grok/Cursor credential or home
 * override so ambient host keys never supersede the chosen account, and pins
 * `GROK_HOME` to either the isolated account or `~/.grok`.
 */
export function grokUsageCommandEnvironment(
  grokHome: string | undefined,
  inherited: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const isolated = grokHome !== undefined;
  const managedHome = isolated ? dirname(grokHome) : homedir();
  const profile = accountAcpProfile("grok", isolated ? "isolated-account" : "subscription");
  const sanitized = sanitizeAcpEnvironment(profile, inherited, {
    managedHome,
    executionPolicy: "plan",
  });
  for (const key of Object.keys(sanitized)) {
    if (GROK_ACCOUNT_VARIABLE_PATTERN.test(key)) delete sanitized[key];
  }
  const pinnedHome =
    grokHome ??
    (profile.process.hostAuthentication?.kind === "directory"
      ? profile.process.hostAuthentication.defaultPath
      : join(homedir(), ".grok"));
  return {
    ...sanitized,
    NO_COLOR: "1",
    TERM: "dumb",
    GROK_HOME: pinnedHome,
    ...(isolated
      ? {
          HOME: managedHome,
          USERPROFILE: managedHome,
        }
      : {}),
  };
}

function usageProcessGroupExists(child: ChildProcess): boolean {
  if (child.pid === undefined) return false;
  try {
    process.kill(process.platform === "win32" ? child.pid : -child.pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (nothingLeftToSignal(error, child.pid)) return false;
    if (code === "EPERM" && (child.exitCode !== null || child.signalCode !== null)) return false;
    return true;
  }
}

function signalUsageProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    if (process.platform === "win32") void stopWindowsProcessTree(child.pid);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (!nothingLeftToSignal(error, child.pid)) {
      try {
        child.kill(signal);
      } catch {
        // Ignore already-exited child.
      }
    }
  }
}

/**
 * Runs the unmodified `grok usage --json` command (confined when `launch` is
 * provided) to read the signed-in account's plan allowance without sending a
 * prompt or spending tokens.
 */
export function runGrokUsageCommand(options: GrokUsageCommandRunnerInput): Promise<string> {
  const timeoutMs = options.timeoutMs ?? USAGE_COMMAND_TIMEOUT_MS;
  return new Promise((resolveStdout, rejectStdout) => {
    if (options.signal?.aborted) {
      rejectStdout(new Error("Grok Build usage check was cancelled."));
      return;
    }

    const command = options.launch?.command ?? options.binaryPath;
    const args = options.launch ? [...options.launch.args] : ["usage", "--json"];
    const cwd = options.launch?.cwd ?? tmpdir();
    const env =
      options.launch?.environment ??
      grokUsageCommandEnvironment(options.grokHome, options.inheritedEnvironment);

    const child = spawn(command, args, {
      cwd,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;
    let terminating = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const clearKillTimer = () => {
      if (killTimer !== undefined) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
    };

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      options.signal?.removeEventListener("abort", onAbort);
    };

    const terminateChild = () => {
      if (terminating) return;
      terminating = true;
      if (!usageProcessGroupExists(child)) return;
      signalUsageProcessGroup(child, "SIGTERM");
      if (killTimer !== undefined) return;
      // Keep the SIGKILL escalation alive even if the direct launcher exits on
      // SIGTERM so any descendant ignoring SIGTERM in the process group is reaped.
      killTimer = setTimeout(() => {
        killTimer = undefined;
        if (!usageProcessGroupExists(child)) return;
        signalUsageProcessGroup(child, "SIGKILL");
      }, 500);
      killTimer.unref?.();
    };

    child.once("exit", () => {
      if (!terminating || !usageProcessGroupExists(child)) {
        clearKillTimer();
      }
    });

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectStdout(new Error(message));
    };

    const onAbort = () => {
      terminateChild();
      fail("Grok Build usage check was cancelled.");
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const timeoutTimer = setTimeout(() => {
      terminateChild();
      fail("Grok Build usage check timed out.");
    }, timeoutMs);
    timeoutTimer.unref?.();

    child.stdout?.on("data", (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_USAGE_BYTES) {
        terminateChild();
        fail("Grok Build usage output exceeded size limit.");
        return;
      }
      chunks.push(chunk);
    });
    // Drain stderr so the child cannot block on a full pipe.
    child.stderr?.resume();

    child.on("error", () => {
      clearKillTimer();
      fail("Could not launch `grok usage --json`.");
    });

    child.on("close", (code) => {
      if (!terminating || !usageProcessGroupExists(child)) {
        clearKillTimer();
      }
      if (settled) return;
      settled = true;
      cleanup();
      if (code !== 0) {
        rejectStdout(new Error("`grok usage --json` did not succeed."));
        return;
      }
      resolveStdout(Buffer.concat(chunks).toString("utf8"));
    });
  });
}

export function makeGrokPlanUsageFacts(options: GrokPlanUsageOptions): ProviderContextFactsSource {
  const runUsageCommand = options.runUsageCommand ?? runGrokUsageCommand;
  const clock = options.clock ?? (() => new Date().toISOString());
  const readings = options.readings ?? sharedAccountUsageReadings;
  const readUsage = Effect.scoped(
    Effect.gen(function* () {
      const launch =
        options.prepareLaunch === undefined
          ? undefined
          : yield* options.prepareLaunch.pipe(
              Effect.mapError((error) =>
                error.category === "unauthenticated"
                  ? error
                  : accountUsageFailure(
                      "unavailable",
                      "Grok Build plan usage is unavailable. Sign in and update to Grok Build 2.0 or newer.",
                    ),
              ),
            );
      const stdout = yield* Effect.tryPromise({
        try: (signal) =>
          runUsageCommand({
            binaryPath: options.binaryPath,
            ...(options.grokHome === undefined ? {} : { grokHome: options.grokHome }),
            ...(launch === undefined ? {} : { launch }),
            signal,
          }),
        catch: () =>
          accountUsageFailure(
            "unavailable",
            "Grok Build plan usage is unavailable. Sign in and update to Grok Build 2.0 or newer.",
          ),
      });
      const observedAt = new Date(clock()).toISOString() as UtcTimestamp;
      const windows = parseGrokUsageCommandPayload(stdout, observedAt);
      if (windows === undefined || windows.length === 0) {
        return yield* Effect.fail(
          accountUsageFailure("protocol", "Grok Build returned usage Octant cannot read."),
        );
      }
      return accountWindowLimits(options.instanceId, windows, observedAt);
    }),
  );
  return {
    observeModelLimits: () => Effect.succeed([]),
    observeServiceLimits: ({ instanceId, onDemand }) => {
      if (String(instanceId) !== String(options.instanceId)) {
        return Effect.fail(
          accountUsageFailure("invalid-configuration", "Provider instance does not match."),
        );
      }
      if (options.authentication === "api-key") {
        return Effect.fail(
          accountUsageFailure(
            "unavailable",
            "Grok Build API-key accounts do not report subscription plan limits.",
          ),
        );
      }
      return readAccountUsage(
        readings,
        `grok:${String(options.instanceId)}:${options.grokHome ?? "shared"}`,
        readUsage,
        onDemand === true,
        () => Date.parse(clock()),
      );
    },
  };
}
