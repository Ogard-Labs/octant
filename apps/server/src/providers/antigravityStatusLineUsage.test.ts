import { spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderInstanceId, UtcTimestamp } from "@octant/contracts";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  AntigravityStatusLineBridge,
  antigravityQuotaFamily,
  antigravityRefusalUsageLimit,
  antigravityStatusLineLimits,
  canonicalAntigravityWindowId,
  makeAntigravityStatusLineUsageFacts,
  parseAntigravityStatusLinePayload,
  parseAntigravityUsageCommandPayload,
  readAntigravityRefusalUsageLimit,
  runAntigravityUsageCommand,
  type AntigravityStatusLineReading,
} from "./antigravityStatusLineUsage";

const instanceId = "11111111-1111-4111-8111-111111111111" as ProviderInstanceId;
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "octant-agy-statusline-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("antigravity status-line usage", () => {
  it("maps documented Antigravity bucket IDs to canonical scope:window names", () => {
    expect(canonicalAntigravityWindowId("gemini-5h")).toBe("gemini:five_hour");
    expect(canonicalAntigravityWindowId("gemini-weekly")).toBe("gemini:seven_day");
    expect(canonicalAntigravityWindowId("3p-5h")).toBe("claude_gpt:five_hour");
    expect(canonicalAntigravityWindowId("3p-weekly")).toBe("claude_gpt:seven_day");
    expect(canonicalAntigravityWindowId("claude-gpt-5h")).toBe("claude_gpt:five_hour");
  });

  it("parses live payloads, ignores epoch-0 resets, strips sensitive fields, and orders Gemini before partner buckets", () => {
    const now = new Date("2026-11-26T11:00:00.000Z");
    const reading = parseAntigravityStatusLinePayload(
      JSON.stringify({
        cwd: "/Users/secret/project",
        session_id: "conv-123",
        email: "person@example.com",
        plan_tier: "Google AI Ultra",
        quota: {
          "3p-weekly": { remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
          "3p-5h": { remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
          "gemini-weekly": { remaining_fraction: 0.98, reset_time: "2026-12-03T07:54:29Z" },
          "gemini-5h": { remaining_fraction: 0.96, reset_time: "2026-11-26T12:54:29Z" },
          "disabled-bucket": { remaining_fraction: 0.5, disabled: true },
        },
      }),
      now,
    );

    expect(reading).toEqual({
      recordedAt: "2026-11-26T11:00:00.000Z",
      planTier: "Google AI Ultra",
      buckets: [
        {
          id: "gemini-5h",
          remainingFraction: 0.96,
          resetsAt: "2026-11-26T12:54:29.000Z",
        },
        {
          id: "gemini-weekly",
          remainingFraction: 0.98,
          resetsAt: "2026-12-03T07:54:29.000Z",
        },
        { id: "3p-5h", remainingFraction: 1 },
        { id: "3p-weekly", remainingFraction: 1 },
      ],
    });
    expect(JSON.stringify(reading)).not.toContain("/Users/secret");
    expect(JSON.stringify(reading)).not.toContain("person@example.com");
    expect(JSON.stringify(reading)).not.toContain("conv-123");

    const limits = antigravityStatusLineLimits(
      instanceId,
      reading!,
      "2026-11-26T11:05:00.000Z" as UtcTimestamp,
    );
    expect(limits?.scope).toBe("model");
    expect(limits?.quota).toBe("unknown");
    expect(limits?.rateLimitWindows?.map((w) => w.window)).toEqual([
      "gemini:five_hour",
      "gemini:seven_day",
      "claude_gpt:five_hour",
      "claude_gpt:seven_day",
    ]);
    expect(limits?.rateLimitWindows?.[0]?.utilization).toBeCloseTo(0.04, 6);
    expect(limits?.rateLimitWindows?.[2]?.resetsAt).toBeUndefined();
  });

  it("keeps aggregate quota unknown when one model-family bucket is exhausted so unrelated models are not blocked", () => {
    const now = new Date("2026-11-26T11:00:00.000Z");
    const reading = parseAntigravityStatusLinePayload(
      JSON.stringify({
        quota: {
          "gemini-5h": { reset_time: "2026-11-26T12:00:00Z" },
          "gemini-weekly": { remaining_fraction: 0.5, reset_time: "2026-12-01T00:00:00Z" },
        },
      }),
      now,
    );
    expect(reading?.buckets[0]?.remainingFraction).toBe(0);

    const active = antigravityStatusLineLimits(
      instanceId,
      reading!,
      "2026-11-26T11:30:00.000Z" as UtcTimestamp,
    );
    expect(active?.quota).toBe("unknown");
    expect(active?.rateLimitWindows?.[0]?.status).toBe("exhausted");
    expect(active?.rateLimitWindows).toHaveLength(2);

    const after5hReset = antigravityStatusLineLimits(
      instanceId,
      reading!,
      "2026-11-26T12:05:00.000Z" as UtcTimestamp,
    );
    expect(after5hReset?.quota).toBe("unknown");
    expect(after5hReset?.rateLimitWindows?.map((w) => w.window)).toEqual(["gemini:seven_day"]);
  });

  it("reversibly installs into settings.json, chains an active command, executes the bridge script, and restores cleanly", () => {
    const root = makeTempDir();
    const dataDir = join(root, "octant-data");
    const configDir = join(root, "antigravity-cli");
    const settingsPath = join(configDir, "settings.json");

    const bridge = new AntigravityStatusLineBridge({
      dataDirectory: dataDir,
      configDirectory: configDir,
      nodeExecutable: process.execPath,
    });

    // Seed an existing active statusLine (e.g., a user-configured script) and unrelated settings.
    writeFileSync(
      join(root, "chained.sh"),
      "#!/bin/sh\ncat >/dev/null\nprintf 'CHAINED_OK:%s' \"${ELECTRON_RUN_AS_NODE:-unset}\"\n",
      { mode: 0o755 },
    );
    const chainedCommand = `'${join(root, "chained.sh")}'`;
    const seedSettings = {
      theme: "dark",
      statusLine: { type: "command", command: chainedCommand, enabled: true },
    };
    const origDir = makeTempDir();
    const bridge2 = new AntigravityStatusLineBridge({
      dataDirectory: dataDir,
      configDirectory: origDir,
      nodeExecutable: process.execPath,
    });
    writeFileSync(join(origDir, "settings.json"), JSON.stringify(seedSettings));

    const connected = bridge2.connect();
    expect(connected.connected).toBe(true);

    const edited = JSON.parse(readFileSync(join(origDir, "settings.json"), "utf8")) as {
      theme: string;
      statusLine: Record<string, unknown>;
    };
    expect(edited.theme).toBe("dark");
    expect(edited.statusLine.enabled).toBe(true);
    expect(edited.statusLine.command).toContain("ELECTRON_RUN_AS_NODE=1");
    expect(edited.statusLine.command).toContain("antigravity-statusline-bridge.mjs");

    // Execute the installed command via shell (matching how `agy` invokes statusLine)
    // and verify ELECTRON_RUN_AS_NODE is stripped before running the chained script.
    const samplePayload = JSON.stringify({
      cwd: "/private/should-not-save",
      plan_tier: "Google AI Ultra",
      quota: {
        "gemini-5h": { remaining_fraction: 0.91, reset_time: "2026-11-26T15:00:00Z" },
      },
    });
    const run = spawnSync("/bin/sh", ["-c", String(edited.statusLine.command)], {
      input: samplePayload,
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("CHAINED_OK:unset");

    const stored = bridge2.readReading();
    expect(stored?.planTier).toBe("Google AI Ultra");
    expect(stored?.buckets[0]?.remainingFraction).toBe(0.91);
    expect(statSync(bridge2.readingPath).mode & 0o777).toBe(0o600);

    // Disconnect restores the original statusLine command verbatim.
    const disconnected = bridge2.disconnect();
    expect(disconnected.restored).toBe(true);
    expect(disconnected.status.connected).toBe(false);
    const restored = JSON.parse(readFileSync(join(origDir, "settings.json"), "utf8"));
    expect(restored).toEqual(seedSettings);

    // Fresh config folder (no prior statusLine) enables stack_with_default and deletes statusLine on disconnect.
    expect(bridge.connect().connected).toBe(true);
    const freshSettings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
      statusLine?: Record<string, unknown>;
    };
    expect(freshSettings.statusLine?.stack_with_default).toBe(true);
    expect(bridge.disconnect().restored).toBe(true);
    const afterFreshDisconnect = JSON.parse(readFileSync(settingsPath, "utf8")) as {
      statusLine?: unknown;
    };
    expect(afterFreshDisconnect.statusLine).toBeUndefined();
  });

  it("leaves later user-edited statusLine commands untouched on disconnect and skips chaining disabled commands", () => {
    const root = makeTempDir();
    const dataDir = join(root, "octant-data");
    const configDir = join(root, "antigravity-cli");
    const bridge = new AntigravityStatusLineBridge({
      dataDirectory: dataDir,
      configDirectory: configDir,
      nodeExecutable: process.execPath,
    });
    bridge.connect();

    // Simulate a disabled statusLine before connect on another directory.
    const disabledDir = join(root, "disabled-cli");
    const disabledBridge = new AntigravityStatusLineBridge({
      dataDirectory: join(root, "disabled-data"),
      configDirectory: disabledDir,
      nodeExecutable: process.execPath,
    });
    const initialDisabled = {
      statusLine: { type: "command", command: "echo should-not-run", enabled: false },
    };
    mkdirSync(disabledDir, { recursive: true });
    writeFileSync(join(disabledDir, "settings.json"), JSON.stringify(initialDisabled));
    disabledBridge.connect();
    const disabledSettings = JSON.parse(
      readFileSync(join(disabledDir, "settings.json"), "utf8"),
    ) as { statusLine: Record<string, unknown> };
    expect(disabledSettings.statusLine.stack_with_default).toBe(true);
    const runDisabled = spawnSync(process.execPath, [disabledBridge.scriptPath], {
      input: JSON.stringify({ quota: { "gemini-5h": { remaining_fraction: 0.8 } } }),
      encoding: "utf8",
    });
    expect(runDisabled.stdout).toBe("");
    expect(disabledBridge.disconnect().restored).toBe(true);
    expect(JSON.parse(readFileSync(join(disabledDir, "settings.json"), "utf8"))).toEqual(
      initialDisabled,
    );

    // If user later replaces statusLine.command, disconnect keeps their command.
    writeFileSync(
      bridge.settingsPath,
      JSON.stringify({
        statusLine: { type: "command", command: "echo user-owned", enabled: true },
      }),
    );
    const result = bridge.disconnect();
    expect(result.restored).toBe(false);
    expect(
      (JSON.parse(readFileSync(bridge.settingsPath, "utf8")) as { statusLine: { command: string } })
        .statusLine.command,
    ).toBe("echo user-owned");
  });

  it("parses agy usage --json payloads and rejects non-success or invalid values", () => {
    const now = new Date("2026-12-02T20:45:00.000Z");
    const reading = parseAntigravityUsageCommandPayload(
      JSON.stringify({
        conversation_id: "",
        status: "SUCCESS",
        duration_seconds: 0,
        num_turns: 0,
        usage: { total_tokens: 0 },
        command: {
          name: "usage",
          data: {
            groups: [
              {
                name: "Gemini Models",
                buckets: [
                  {
                    id: "gemini-weekly",
                    window: "weekly",
                    remaining_fraction: 0.77,
                    reset_time: "2026-12-08T10:15:34Z",
                  },
                  {
                    id: "gemini-5h",
                    window: "5h",
                    remaining_fraction: 0.67,
                    reset_time: "2026-12-02T21:46:59Z",
                  },
                ],
              },
              {
                name: "Claude and GPT models",
                buckets: [
                  {
                    id: "3p-weekly",
                    window: "weekly",
                    remaining_fraction: 1,
                    reset_time: "1970-01-01T00:00:00Z",
                  },
                  {
                    id: "3p-5h",
                    window: "5h",
                    remaining_fraction: 1,
                    reset_time: "1970-01-01T00:00:00Z",
                  },
                ],
              },
            ],
          },
        },
      }),
      now,
    );
    expect(reading).toBeDefined();
    expect(reading?.buckets.map((bucket) => bucket.id)).toEqual([
      "gemini-5h",
      "gemini-weekly",
      "3p-5h",
      "3p-weekly",
    ]);
    expect(reading?.buckets[0]?.remainingFraction).toBeCloseTo(0.67, 6);
    expect(reading?.buckets[0]?.resetsAt).toBe("2026-12-02T21:46:59.000Z");
    expect(reading?.buckets[2]?.resetsAt).toBeUndefined();
    expect(reading?.buckets[3]?.resetsAt).toBeUndefined();

    expect(
      parseAntigravityUsageCommandPayload(
        JSON.stringify({
          status: "ERROR",
          command: { name: "usage", data: { groups: [] } },
        }),
        now,
      ),
    ).toBeUndefined();
    expect(
      parseAntigravityUsageCommandPayload(
        JSON.stringify({
          status: "SUCCESS",
          command: {
            name: "usage",
            data: { groups: [{ buckets: [{ id: "gemini-5h", remaining_fraction: 1.5 }] }] },
          },
        }),
        now,
      ),
    ).toBeUndefined();
  });

  it("runs agy usage --json directly against an executable and parses its structured output", async () => {
    const root = makeTempDir();
    const fakeAgy = join(root, "agy");
    writeFileSync(
      fakeAgy,
      `#!/bin/sh
if [ "$1" = "usage" ] && [ "$2" = "--json" ]; then
  printf '{"status":"SUCCESS","num_turns":0,"usage":{"total_tokens":0},"command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-5h","remaining_fraction":0.82,"reset_time":"2026-12-02T23:00:00Z"}]},{"name":"Claude and GPT models","buckets":[{"id":"3p-5h","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}\\n'
  exit 0
fi
exit 2
`,
      { encoding: "utf8" },
    );
    chmodSync(fakeAgy, 0o700);

    const reading = await runAntigravityUsageCommand({
      binaryPath: fakeAgy,
      timeoutMs: 5_000,
      now: () => new Date("2026-12-02T21:00:00.000Z"),
    });
    expect(reading.buckets.map((bucket) => bucket.id)).toEqual(["gemini-5h", "3p-5h"]);
    expect(reading.buckets[0]?.remainingFraction).toBeCloseTo(0.82, 6);
    expect(reading.buckets[1]?.resetsAt).toBeUndefined();

    // A stalled subprocess that ignores SIGTERM is escalated to SIGKILL instead of leaking.
    const pidFile = join(root, "stalled.pid");
    const stalledAgy = join(root, "stalled-agy");
    writeFileSync(
      stalledAgy,
      `#!/bin/sh
trap '' TERM
echo $$ > ${JSON.stringify(pidFile)}
while true; do sleep 1; done
`,
      { encoding: "utf8" },
    );
    chmodSync(stalledAgy, 0o700);
    await expect(
      runAntigravityUsageCommand({
        binaryPath: stalledAgy,
        // Give /bin/sh enough headroom under parallel test load to install the SIGTERM trap and write its pid file.
        timeoutMs: 600,
      }),
    ).rejects.toThrow(/timed out/i);
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    expect(Number.isInteger(pid) && pid > 0).toBe(true);
    let alive = true;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      try {
        process.kill(pid, 0);
      } catch {
        alive = false;
        break;
      }
    }
    expect(alive).toBe(false);
  });

  it("queries agy usage --json directly for personal sign-in, falls back to passive snapshots, and rejects api-key", async () => {
    const root = makeTempDir();
    const bridge = new AntigravityStatusLineBridge({
      dataDirectory: join(root, "data"),
      configDirectory: join(root, "config"),
      clock: () => "2026-11-26T11:05:00.000Z",
    });

    const apiKeyFacts = makeAntigravityStatusLineUsageFacts({
      instanceId,
      authentication: "api-key",
      bridge,
      readings: new Map(),
      runUsageCommand: async () => {
        throw new Error("should not be called for api-key");
      },
    });
    expect(apiKeyFacts.limitsCapture).toBeUndefined();
    const apiKeyResult = await Effect.runPromise(
      Effect.scoped(Effect.result(apiKeyFacts.observeServiceLimits({ instanceId }))),
    );
    expect(apiKeyResult._tag).toBe("Failure");
    if (apiKeyResult._tag === "Failure") expect(apiKeyResult.failure.category).toBe("unsupported");

    // Direct `agy usage --json` works out of the box without any statusLine bridge connected.
    let cliCalls = 0;
    const directFacts = makeAntigravityStatusLineUsageFacts({
      instanceId,
      authentication: "provider-owned",
      readings: new Map(),
      clock: () => "2026-11-26T11:05:00.000Z",
      runUsageCommand: async () => {
        cliCalls += 1;
        return {
          recordedAt: "2026-11-26T11:05:00.000Z" as UtcTimestamp,
          buckets: [
            {
              id: "gemini-5h",
              remainingFraction: 0.7,
              resetsAt: "2026-11-26T15:00:00.000Z" as UtcTimestamp,
            },
            {
              id: "3p-5h",
              remainingFraction: 1,
            },
          ],
        };
      },
    });
    expect(directFacts.limitsCapture).toBeUndefined();
    const directResult = await Effect.runPromise(
      Effect.scoped(
        Effect.result(directFacts.observeServiceLimits({ instanceId, onDemand: true })),
      ),
    );
    expect(cliCalls).toBe(1);
    expect(directResult._tag).toBe("Success");
    if (directResult._tag === "Success") {
      expect(directResult.success.rateLimitWindows?.map((window) => window.window)).toEqual([
        "gemini:five_hour",
        "claude_gpt:five_hour",
      ]);
      expect(directResult.success.rateLimitWindows?.[0]?.utilization).toBeCloseTo(0.3, 6);
    }

    // When `agy usage --json` fails (e.g. older agy < 1.5.22), falls back to a fresh passive reading.
    const fallbackFacts = makeAntigravityStatusLineUsageFacts({
      instanceId,
      authentication: "provider-owned",
      bridge,
      readings: new Map(),
      runUsageCommand: async () => {
        throw new Error("unknown command: usage");
      },
    });
    expect(fallbackFacts.limitsCapture).toBeUndefined();
    const beforeReading = await Effect.runPromise(
      Effect.scoped(
        Effect.result(fallbackFacts.observeServiceLimits({ instanceId, onDemand: true })),
      ),
    );
    expect(beforeReading._tag).toBe("Failure");
    if (beforeReading._tag === "Failure")
      expect(beforeReading.failure.category).toBe("unavailable");

    // Write a sanitized reading as the bridge script would.
    mkdirSync(join(root, "data"), { recursive: true });
    writeFileSync(
      bridge.readingPath,
      JSON.stringify({
        recordedAt: "2026-11-26T11:00:00.000Z",
        planTier: "Google AI Ultra",
        buckets: [
          {
            id: "gemini-5h",
            remainingFraction: 0.95,
            resetsAt: "2026-11-26T15:00:00.000Z",
          },
        ],
      }),
    );
    const afterReading = await Effect.runPromise(
      Effect.scoped(
        Effect.result(fallbackFacts.observeServiceLimits({ instanceId, onDemand: true })),
      ),
    );
    expect(afterReading._tag).toBe("Success");
    if (afterReading._tag === "Success") {
      expect(afterReading.success.rateLimitWindows?.[0]?.window).toBe("gemini:five_hour");
      expect(afterReading.success.rateLimitWindows?.[0]?.utilization).toBeCloseTo(0.05, 6);
    }
  });

  it("preserves symlinked settings.json, refuses cross-profile overwrite, falls back to reset_in_seconds in bridge script, and keeps Disconnect available after sign-in switch", () => {
    const root = makeTempDir();
    const dotfilesDir = join(root, "dotfiles");
    const configDir = join(root, "antigravity-cli");
    mkdirSync(dotfilesDir, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    const targetSettings = join(dotfilesDir, "settings.json");
    writeFileSync(targetSettings, JSON.stringify({ theme: "light" }), { mode: 0o644 });
    const linkSettings = join(configDir, "settings.json");
    symlinkSync(targetSettings, linkSettings);

    const primaryBridge = new AntigravityStatusLineBridge({
      dataDirectory: join(root, "primary-data"),
      configDirectory: configDir,
      nodeExecutable: process.execPath,
    });
    expect(primaryBridge.connect().connected).toBe(true);
    expect(lstatSync(linkSettings).isSymbolicLink()).toBe(true);
    expect(statSync(targetSettings).mode & 0o777).toBe(0o644);

    // Second host profile refuses to wrap the first host's bridge and does not write a script.
    const secondaryBridge = new AntigravityStatusLineBridge({
      dataDirectory: join(root, "secondary-data"),
      configDirectory: configDir,
      nodeExecutable: process.execPath,
    });
    expect(() => secondaryBridge.connect()).toThrow(/another Octant host profile/i);
    expect(() => statSync(secondaryBridge.scriptPath)).toThrow();

    // Deleting this host's own data (simulated reinstall) still allows clean reconnect + disconnect.
    rmSync(join(root, "primary-data"), { recursive: true, force: true });
    expect(primaryBridge.connect().connected).toBe(true);
    expect(primaryBridge.status().connected).toBe(true);

    // Installed bridge script falls back to reset_in_seconds on malformed nonblank reset_time.
    const runMalformedReset = spawnSync(process.execPath, [primaryBridge.scriptPath], {
      input: JSON.stringify({
        quota: {
          "gemini-5h": {
            remaining_fraction: 0.75,
            reset_time: "not-a-timestamp",
            reset_in_seconds: 1800,
          },
        },
      }),
      encoding: "utf8",
    });
    expect(runMalformedReset.status).toBe(0);
    expect(primaryBridge.readReading()?.buckets[0]?.resetsAt).toBeDefined();

    // Switching sign-in to api-key while connected still exposes Disconnect (without triggerRefresh).
    const switchedFacts = makeAntigravityStatusLineUsageFacts({
      instanceId,
      authentication: "api-key",
      bridge: primaryBridge,
    });
    expect(switchedFacts.limitsCapture?.status().connected).toBe(true);
    expect(switchedFacts.limitsCapture?.triggerRefresh).toBeUndefined();

    // Disconnect restores target file, preserves its mode, and keeps the symlink itself.
    expect(primaryBridge.disconnect().restored).toBe(true);
    expect(lstatSync(linkSettings).isSymbolicLink()).toBe(true);
    expect(statSync(targetSettings).mode & 0o777).toBe(0o644);
    expect(JSON.parse(readFileSync(targetSettings, "utf8"))).toEqual({ theme: "light" });

    // Dangling symlinks are refused instead of being replaced by a regular file.
    const danglingDir = join(root, "dangling-cli");
    mkdirSync(danglingDir, { recursive: true });
    const danglingLink = join(danglingDir, "settings.json");
    symlinkSync(join(root, "does-not-exist.json"), danglingLink);
    const danglingBridge = new AntigravityStatusLineBridge({
      dataDirectory: join(root, "dangling-data"),
      configDirectory: danglingDir,
      nodeExecutable: process.execPath,
    });
    expect(() => danglingBridge.connect()).toThrow(/dangling symlink/i);
    expect(lstatSync(danglingLink).isSymbolicLink()).toBe(true);
  });
});

describe("Antigravity refusal quota classification", () => {
  const now = new Date("2026-12-13T10:00:00.000Z");
  const reading = (
    buckets: AntigravityStatusLineReading["buckets"],
  ): AntigravityStatusLineReading => ({
    recordedAt: now.toISOString() as UtcTimestamp,
    buckets,
  });
  const at = (iso: string) => iso as UtcTimestamp;

  it("calls a Gemini refusal a usage limit when a Gemini bucket reads empty, with the later reset when both are spent", () => {
    const result = antigravityRefusalUsageLimit(
      reading([
        { id: "gemini-5h", remainingFraction: 0, resetsAt: at("2026-12-13T12:00:00.000Z") },
        { id: "gemini-weekly", remainingFraction: 0, resetsAt: at("2026-12-17T00:00:00.000Z") },
        { id: "3p-5h", remainingFraction: 1 },
      ]),
      "gemini-3-pro",
      now,
    );
    expect(result).toEqual({ kind: "exhausted", resetsAt: "2026-12-17T00:00:00.000Z" });
    expect(antigravityQuotaFamily("Gemini-3-pro")).toBe("gemini");
    expect(antigravityQuotaFamily("claude-sonnet-4-5")).toBe("claude_gpt");
    expect(antigravityQuotaFamily("gpt-oss-120b")).toBe("claude_gpt");
  });

  it("does not call a Gemini refusal a usage limit when only the Claude and GPT bucket is spent", () => {
    const buckets = [
      { id: "gemini-5h", remainingFraction: 0.4 },
      { id: "3p-5h", remainingFraction: 0, resetsAt: at("2026-12-13T12:00:00.000Z") },
    ];
    expect(antigravityRefusalUsageLimit(reading(buckets), "gemini-3-pro", now)).toBeUndefined();
    expect(antigravityRefusalUsageLimit(reading(buckets), "claude-sonnet-4-5", now)).toEqual({
      kind: "exhausted",
      resetsAt: "2026-12-13T12:00:00.000Z",
    });
  });

  it("does not call a refusal a usage limit for a model of neither quota family or when every bucket has quota left", () => {
    const spent = [{ id: "gemini-5h", remainingFraction: 0 }];
    expect(antigravityRefusalUsageLimit(reading(spent), "auto", now)).toBeUndefined();
    expect(
      antigravityRefusalUsageLimit(
        reading([{ id: "gemini-5h", remainingFraction: 0.2 }]),
        "gemini-3-pro",
        now,
      ),
    ).toBeUndefined();
    expect(
      antigravityRefusalUsageLimit(
        reading([
          { id: "gemini-5h", remainingFraction: 0, resetsAt: at("2026-12-13T09:00:00.000Z") },
        ]),
        "gemini-3-pro",
        now,
      ),
    ).toBeUndefined();
  });

  it("reads quota fresh with a five second limit and treats a failed read as no limit", async () => {
    let timeoutMs: number | undefined;
    const ok = await readAntigravityRefusalUsageLimit({
      binaryPath: "agy",
      modelId: "gemini-3-pro",
      signal: new AbortController().signal,
      now: () => now,
      runUsageCommand: async (options) => {
        timeoutMs = options.timeoutMs;
        return reading([{ id: "gemini-5h", remainingAmount: 0 }]);
      },
    });
    expect(timeoutMs).toBe(5_000);
    expect(ok).toEqual({ kind: "exhausted" });
    const failed = await readAntigravityRefusalUsageLimit({
      binaryPath: "agy",
      modelId: "gemini-3-pro",
      signal: new AbortController().signal,
      runUsageCommand: async () => {
        throw new Error("boom");
      },
    });
    expect(failed).toBeUndefined();
  });
});
