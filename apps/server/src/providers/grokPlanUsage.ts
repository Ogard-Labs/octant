import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import type {
  AcpAgentAuthentication,
  ProviderInstanceId,
  ProviderRateLimitOverage,
  ProviderRateLimitWindow,
  UtcTimestamp,
} from "@octant/contracts";
import type { ProviderContextFactsSource } from "@octant/provider-sdk/context-facts";
import { Effect } from "effect";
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

const ISOLATED_ENV_STRIP =
  /^(?:GROK_HOME|GROK_AUTH_PROVIDER_COMMAND|GROK_OIDC_ISSUER|GROK_OIDC_CLIENT_ID|XAI_API_KEY|GROK_API_KEY)$/iu;

export interface GrokUsageCommandRunnerInput {
  readonly binaryPath: string;
  readonly grokHome?: string;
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
  readonly runUsageCommand?: GrokUsageCommandRunner;
  readonly clock?: () => string;
  /** Where the last reading of each account is kept; shared across drivers by default. */
  readonly readings?: AccountUsageReadings;
}

function grokOverage(value: unknown): ProviderRateLimitOverage | undefined {
  if (!isRecord(value) || typeof value.mode !== "string") return undefined;
  const mode = value.mode.trim().toLowerCase();
  if (mode !== "unlimited") return undefined;
  const usedCents = value.usedCents;
  const inUse = typeof usedCents === "number" && Number.isFinite(usedCents) && usedCents > 0;
  return {
    status: "allowed",
    ...(inUse ? { inUse: true } : {}),
  };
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

function usageCommandEnvironment(grokHome: string | undefined): NodeJS.ProcessEnv {
  const base: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (grokHome !== undefined && ISOLATED_ENV_STRIP.test(key)) continue;
    base[key] = value;
  }
  return {
    ...base,
    NO_COLOR: "1",
    TERM: "dumb",
    GROK_DISABLE_AUTOUPDATER: "1",
    GROK_TELEMETRY_ENABLED: "0",
    GROK_TELEMETRY_TRACE_UPLOAD: "0",
    GROK_TELEMETRY_MIXPANEL_ENABLED: "0",
    GROK_FEEDBACK_ENABLED: "0",
    ...(grokHome === undefined
      ? {}
      : {
          HOME: dirname(grokHome),
          USERPROFILE: dirname(grokHome),
          GROK_HOME: grokHome,
        }),
  };
}

/**
 * Runs the unmodified `grok usage --json` command to read the signed-in
 * account's plan allowance without sending a prompt or spending tokens.
 */
export function runGrokUsageCommand(options: GrokUsageCommandRunnerInput): Promise<string> {
  const timeoutMs = options.timeoutMs ?? USAGE_COMMAND_TIMEOUT_MS;
  return new Promise((resolveStdout, rejectStdout) => {
    if (options.signal?.aborted) {
      rejectStdout(new Error("Grok Build usage check was cancelled."));
      return;
    }

    const child = spawn(options.binaryPath, ["usage", "--json"], {
      cwd: tmpdir(),
      stdio: ["ignore", "pipe", "pipe"],
      env: usageCommandEnvironment(options.grokHome),
    });

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;
    let exited = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const clearKillTimer = () => {
      exited = true;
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
      if (exited) return;
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited child.
      }
      if (killTimer !== undefined) return;
      killTimer = setTimeout(() => {
        killTimer = undefined;
        if (exited) return;
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore already-exited child.
        }
      }, 500);
      killTimer.unref?.();
    };

    child.once("exit", clearKillTimer);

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
      clearKillTimer();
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
  const readUsage = Effect.gen(function* () {
    const stdout = yield* Effect.tryPromise({
      try: (signal) =>
        runUsageCommand({
          binaryPath: options.binaryPath,
          ...(options.grokHome === undefined ? {} : { grokHome: options.grokHome }),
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
  });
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
