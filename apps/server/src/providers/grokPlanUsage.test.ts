import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { decodeProviderInstanceId, type UtcTimestamp } from "@octant/contracts";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { invalidateAccountUsageReadings, type AccountUsageReadings } from "./accountUsageEndpoint";
import {
  grokUsageCommandEnvironment,
  makeGrokPlanUsageFacts,
  parseGrokUsageCommandPayload,
  runGrokUsageCommand,
} from "./grokPlanUsage";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000390");
const otherId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000391");
const observedAt = "2027-01-01T21:00:00.000Z" as UtcTimestamp;

const SAMPLE_USAGE = JSON.stringify({
  status: "ok",
  plan: "Ultra",
  period: "weekly",
  usedPercent: 0.4314468814874989,
  resetsAt: "2027-01-06T10:45:04Z",
  payAsYouGo: { mode: "unlimited", usedCents: 0 },
  partialFailure: null,
});

describe("Grok Build plan usage", () => {
  it("parses grok usage --json on the 0–100 percent scale with unlimited PAYG overage", () => {
    const windows = parseGrokUsageCommandPayload(SAMPLE_USAGE, observedAt);
    expect(windows).toEqual([
      {
        window: "seven_day",
        status: "allowed",
        utilization: 0.004314468814874989,
        resetsAt: "2027-01-06T10:45:04.000Z",
        observedAt,
        overage: { status: "allowed" },
      },
    ]);
  });

  it("marks PAYG inUse when usedCents is positive and reflects warning/exhausted thresholds", () => {
    const warning = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "daily",
        usedPercent: 85,
        resetsAt: "2027-01-02T00:00:00Z",
      }),
      observedAt,
    );
    expect(warning).toEqual([
      {
        window: "one_day",
        status: "warning",
        utilization: 0.85,
        resetsAt: "2027-01-02T00:00:00.000Z",
        observedAt,
      },
    ]);

    const overage = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "weekly",
        usedPercent: 100,
        resetsAt: "2027-01-06T10:45:04Z",
        payAsYouGo: { mode: "unlimited", usedCents: 250 },
      }),
      observedAt,
    );
    expect(overage).toEqual([
      {
        window: "seven_day",
        status: "exhausted",
        utilization: 1,
        resetsAt: "2027-01-06T10:45:04.000Z",
        observedAt,
        overage: { status: "allowed", inUse: true },
      },
    ]);
  });

  it("rejects non-ok status, unknown periods, out-of-range percentages, and malformed JSON", () => {
    expect(parseGrokUsageCommandPayload("not json", observedAt)).toBeUndefined();
    expect(
      parseGrokUsageCommandPayload(
        JSON.stringify({ status: "error", period: "weekly", usedPercent: 10 }),
        observedAt,
      ),
    ).toBeUndefined();
    expect(
      parseGrokUsageCommandPayload(
        JSON.stringify({ status: "ok", period: "quarterly", usedPercent: 10 }),
        observedAt,
      ),
    ).toBeUndefined();
    expect(
      parseGrokUsageCommandPayload(
        JSON.stringify({ status: "ok", period: "weekly", usedPercent: 105 }),
        observedAt,
      ),
    ).toBeUndefined();
  });

  it("returns account-scoped service limits on demand and caches across reads", async () => {
    const runUsageCommand = vi.fn(async () => SAMPLE_USAGE);
    const facts = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "subscription",
      runUsageCommand,
      clock: () => observedAt,
      readings: new Map(),
    });

    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId, onDemand: true })),
    );
    expect(limits).toMatchObject({
      providerInstanceId: instanceId,
      scope: "account",
      quota: "available",
      rateLimitWindows: [
        expect.objectContaining({
          window: "seven_day",
          status: "allowed",
          overage: { status: "allowed" },
        }),
      ],
    });
    expect(runUsageCommand).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ binaryPath: "/usr/local/bin/grok" }),
    );

    const cached = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(cached).toEqual(limits);
    expect(runUsageCommand).toHaveBeenCalledTimes(1);
  });

  it("keeps quota available when weekly allowance is 100% used with unlimited PAYG", async () => {
    const facts = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "subscription",
      runUsageCommand: async () =>
        JSON.stringify({
          status: "ok",
          period: "weekly",
          usedPercent: 100,
          resetsAt: "2027-01-06T10:45:04Z",
          payAsYouGo: { mode: "unlimited", usedCents: 120 },
        }),
      clock: () => observedAt,
      readings: new Map(),
    });

    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId, onDemand: true })),
    );
    expect(limits.quota).toBe("available");
  });

  it("passes grokHome for isolated accounts and refuses api-key or mismatched instances", async () => {
    const runUsageCommand = vi.fn(async () => SAMPLE_USAGE);
    const isolated = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "isolated-account",
      grokHome: "/accounts/grok-1/.grok",
      runUsageCommand,
      clock: () => observedAt,
      readings: new Map(),
    });
    await Effect.runPromise(
      Effect.scoped(isolated.observeServiceLimits({ instanceId, onDemand: true })),
    );
    expect(runUsageCommand).toHaveBeenCalledWith(
      expect.objectContaining({ grokHome: "/accounts/grok-1/.grok" }),
    );

    const apiKey = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "api-key",
      runUsageCommand,
      clock: () => observedAt,
      readings: new Map(),
    });
    await expect(
      Effect.runPromise(Effect.scoped(apiKey.observeServiceLimits({ instanceId, onDemand: true }))),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(runUsageCommand).toHaveBeenCalledTimes(1);

    await expect(
      Effect.runPromise(
        Effect.scoped(isolated.observeServiceLimits({ instanceId: otherId, onDemand: true })),
      ),
    ).rejects.toMatchObject({ category: "invalid-configuration" });
  });

  it("fails with fixed safe messages when the CLI fails or returns unreadable data", async () => {
    const failing = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      runUsageCommand: async () => {
        throw new Error("secret-token-leaked-in-stderr");
      },
      clock: () => observedAt,
      readings: new Map(),
    });
    await expect(
      Effect.runPromise(
        Effect.scoped(failing.observeServiceLimits({ instanceId, onDemand: true })),
      ),
    ).rejects.toMatchObject({
      category: "unavailable",
      message: expect.not.stringContaining("secret-token"),
    });

    const malformed = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      runUsageCommand: async () => '{"status":"ok","period":"unknown"}',
      clock: () => observedAt,
      readings: new Map(),
    });
    await expect(
      Effect.runPromise(
        Effect.scoped(malformed.observeServiceLimits({ instanceId, onDemand: true })),
      ),
    ).rejects.toMatchObject({ category: "protocol" });
  });

  it("supports noPersonalLimit and limited PAYG modes with remaining vs exhausted caps", () => {
    const noPersonalLimit = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "weekly",
        usedPercent: 100,
        payAsYouGo: { mode: "noPersonalLimit", usedCents: 150 },
      }),
      observedAt,
    );
    expect(noPersonalLimit?.[0]?.overage).toEqual({ status: "allowed", inUse: true });

    const limitedAllowed = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "weekly",
        usedPercent: 100,
        payAsYouGo: { mode: "limited", usedCents: 200, limitCents: 1000 },
      }),
      observedAt,
    );
    expect(limitedAllowed?.[0]?.overage).toEqual({ status: "allowed", inUse: true });

    const limitedWarning = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "weekly",
        usedPercent: 100,
        payAsYouGo: { mode: "limited", usedCents: 850, limitCents: 1000 },
      }),
      observedAt,
    );
    expect(limitedWarning?.[0]?.overage).toEqual({ status: "warning", inUse: true });

    const limitedExhausted = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "weekly",
        usedPercent: 100,
        payAsYouGo: { mode: "limited", usedCents: 1000, limitCents: 1000 },
      }),
      observedAt,
    );
    expect(limitedExhausted?.[0]?.overage).toEqual({ status: "exhausted", inUse: true });

    const disabled = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "weekly",
        usedPercent: 100,
        payAsYouGo: { mode: "disabled", usedCents: 0 },
      }),
      observedAt,
    );
    expect(disabled?.[0]?.overage).toBeUndefined();
  });

  it("sanitizes host secrets and pins GROK_HOME for both shared and isolated usage commands", () => {
    const hostileEnv: NodeJS.ProcessEnv = {
      PATH: "/usr/bin:/bin",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      OCTANT_INTERNAL_SECRET: "octant-secret",
      XAI_API_KEY: "xai-host-key",
      GROK_API_KEY: "grok-host-key",
      GROK_CODE_XAI_API_KEY: "legacy-xai-key",
      CURSOR_API_KEY: "cursor-key",
      CURSOR_AUTH_TOKEN: "cursor-token",
      GROK_AUTH: "grok-auth",
      GROK_AUTH_PATH: "/other/auth.json",
      GROK_HOME: "/hijacked/grok-home",
      XDG_CONFIG_HOME: "/hijacked/xdg",
    };

    const shared = grokUsageCommandEnvironment(undefined, hostileEnv);
    expect(shared.GROK_HOME).toBe(join(homedir(), ".grok"));
    expect(shared.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(shared.OCTANT_INTERNAL_SECRET).toBeUndefined();
    expect(shared.XAI_API_KEY).toBeUndefined();
    expect(shared.GROK_API_KEY).toBeUndefined();
    expect(shared.GROK_CODE_XAI_API_KEY).toBeUndefined();
    expect(shared.CURSOR_API_KEY).toBeUndefined();
    expect(shared.CURSOR_AUTH_TOKEN).toBeUndefined();
    expect(shared.GROK_AUTH).toBeUndefined();
    expect(shared.GROK_AUTH_PATH).toBeUndefined();
    expect(shared.XDG_CONFIG_HOME).toBeUndefined();

    const isolated = grokUsageCommandEnvironment("/accounts/grok-2/.grok", hostileEnv);
    expect(isolated.GROK_HOME).toBe("/accounts/grok-2/.grok");
    expect(isolated.HOME).toBe("/accounts/grok-2");
    expect(isolated.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(isolated.XAI_API_KEY).toBeUndefined();
    expect(isolated.CURSOR_API_KEY).toBeUndefined();
    expect(isolated.CURSOR_AUTH_TOKEN).toBeUndefined();
    expect(isolated.GROK_CODE_XAI_API_KEY).toBeUndefined();
    expect(isolated.XDG_CONFIG_HOME).toBe("/accounts/grok-2/.config");
  });

  it("spawns prepared confined usage commands with sanitized env and terminates on timeout", async () => {
    const stdout = await runGrokUsageCommand({
      binaryPath: process.execPath,
      launch: {
        command: process.execPath,
        args: [
          "-e",
          "process.stdout.write(JSON.stringify({ home: process.env.GROK_HOME, leaked: process.env.XAI_API_KEY ?? null }))",
        ],
        cwd: process.cwd(),
        environment: grokUsageCommandEnvironment("/accounts/grok-3/.grok", {
          PATH: process.env.PATH,
          XAI_API_KEY: "should-not-leak",
        }),
      },
    });
    expect(JSON.parse(stdout)).toEqual({ home: "/accounts/grok-3/.grok", leaked: null });

    await expect(
      runGrokUsageCommand({
        binaryPath: process.execPath,
        launch: {
          command: process.execPath,
          args: ["-e", "setTimeout(() => {}, 10_000)"],
          cwd: process.cwd(),
          environment: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
        },
        timeoutMs: 120,
      }),
    ).rejects.toThrow(/timed out/i);
  });

  it("discards cached and in-flight usage readings when authentication is invalidated", async () => {
    const readings: AccountUsageReadings = new Map();
    let resolveFirst!: (value: string) => void;
    let callCount = 0;
    const runUsageCommand = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          callCount += 1;
          if (callCount === 1) {
            resolveFirst = resolve;
            return;
          }
          resolve(
            JSON.stringify({
              status: "ok",
              period: "weekly",
              usedPercent: 12,
              resetsAt: "2027-01-08T00:00:00Z",
            }),
          );
        }),
    );

    const facts = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "subscription",
      runUsageCommand,
      clock: () => observedAt,
      readings,
    });

    // Kick off a background refresh for account A (returns unavailable while in-flight).
    await expect(
      Effect.runPromise(Effect.scoped(facts.observeServiceLimits({ instanceId }))),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(runUsageCommand).toHaveBeenCalledTimes(1);

    // Account changes while account A's request is still in-flight.
    invalidateAccountUsageReadings(readings, instanceId);

    // Account A's stale response arrives late and must be discarded.
    resolveFirst(
      JSON.stringify({
        status: "ok",
        period: "weekly",
        usedPercent: 99,
        resetsAt: "2027-01-06T00:00:00Z",
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    // A non-on-demand read immediately after the late response must NOT return
    // account A's stale 99% reading; it reports unavailable and starts a fresh
    // background refresh for account B.
    await expect(
      Effect.runPromise(Effect.scoped(facts.observeServiceLimits({ instanceId }))),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(runUsageCommand).toHaveBeenCalledTimes(2);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Once the fresh background refresh settles, subsequent reads return account B's 12%.
    const fresh = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(fresh.rateLimitWindows?.[0]?.utilization).toBe(0.12);
    expect(runUsageCommand).toHaveBeenCalledTimes(2);
  });

  it.skipIf(process.platform === "win32")(
    "escalates to SIGKILL for SIGTERM-ignoring descendants in the usage process group after launcher exits",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "octant-grok-usage-pg-"));
      const pidFile = join(dir, "child.pid");
      try {
        await expect(
          runGrokUsageCommand({
            binaryPath: process.execPath,
            launch: {
              command: process.execPath,
              args: [
                "-e",
                `const { spawn } = require("node:child_process");
                 const fs = require("node:fs");
                 const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setTimeout(() => {}, 10000);"], { stdio: "ignore" });
                 fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
                 process.on("SIGTERM", () => process.exit(0));
                 setTimeout(() => {}, 10000);`,
              ],
              cwd: dir,
              environment: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
            },
            timeoutMs: 250,
          }),
        ).rejects.toThrow(/timed out/i);

        const grandchildPid = Number(readFileSync(pidFile, "utf8").trim());
        expect(Number.isInteger(grandchildPid) && grandchildPid > 0).toBe(true);

        // Wait past the 500ms SIGKILL escalation window and confirm the descendant is dead.
        await new Promise((resolve) => setTimeout(resolve, 750));
        let alive = true;
        try {
          process.kill(grandchildPid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") alive = false;
        }
        expect(alive).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
