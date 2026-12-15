import { describe, expect, it } from "vitest";
import {
  decodeAutomationThreadId,
  decodeProviderInstance,
  decodeUtcTimestamp,
} from "@octant/contracts";
import { nextThreadRun, promptCacheAfterTurn, promptCacheRules } from "./promptCache";

const id = "80000000-0000-4000-8000-000000000931";
const now = "2026-12-13T10:00:00.000Z";
const soon = "2026-12-13T10:02:00.000Z";
const later = decodeUtcTimestamp("2026-12-13T13:00:00.000Z");

describe("compacting a warm Claude session", () => {
  it("runs the before-expiry rule only when the person chose it", () => {
    expect(promptCacheRules({})).toEqual({ expiry: false, schedule: false });
    expect(promptCacheRules({ claudeQuietCompaction: "when-you-return" }).expiry).toBe(false);
    expect(promptCacheRules({ claudeQuietCompaction: "never" }).expiry).toBe(false);
    expect(promptCacheRules({ claudeQuietCompaction: "before-cache-expiry" }).expiry).toBe(true);
    // An older record's switch keeps its meaning until the person picks again.
    expect(promptCacheRules({ claudeCacheCompaction: true }).expiry).toBe(true);
    expect(
      promptCacheRules({ claudeCacheCompaction: true, claudeQuietCompaction: "when-you-return" })
        .expiry,
    ).toBe(false);
    expect(promptCacheRules({ claudeScheduleCompaction: true })).toEqual({
      expiry: false,
      schedule: true,
    });
  });

  it("estimates a cache lifetime only after the account reports actual cache use", () => {
    const usage = { inputTokens: 30_000, outputTokens: 200 };
    for (const [authentication, minutes] of [
      ["subscription", 60],
      ["api-key", 5],
    ] as const) {
      const account = decodeProviderInstance({
        id,
        displayName: "Claude",
        driverKind: "claude",
        configuration: { kind: "claude-agent-sdk", binaryPath: "claude", authentication },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      expect(promptCacheAfterTurn(account, undefined)).toBeUndefined();
      expect(promptCacheAfterTurn(account, usage)).toBeUndefined();
      expect(promptCacheAfterTurn(account, { ...usage, cacheReadInputTokens: 900 })).toEqual({
        providerInstanceId: id,
        minutes,
      });
      expect(promptCacheAfterTurn(account, { ...usage, cacheWriteInputTokens: 900 })).toEqual({
        providerInstanceId: id,
        minutes,
      });
    }
  });

  it("uses the earliest continuation of this thread across scheduled runs and timed wake-ups", () => {
    const routine = {
      lifecycle: "enabled",
      mode: "work",
      originThreadId: decodeAutomationThreadId(id),
      targetPolicy: "same-thread",
      nextDueAt: later,
    } as const;
    const wake = { status: "pending", schedule: { kind: "delay" }, nextFireAt: soon };
    expect(nextThreadRun("work", id, [routine], [wake])).toBe(Date.parse(soon));
    expect(nextThreadRun("work", id, [routine], [{ ...wake, status: "missed" }])).toBe(
      Date.parse(later),
    );
    expect(
      nextThreadRun(
        "work",
        id,
        [
          { ...routine, targetPolicy: "new-thread" },
          { ...routine, lifecycle: "paused" },
          { ...routine, mode: "chat" },
          { ...routine, nextDueAt: null },
        ],
        [{ ...wake, schedule: { kind: "pull-request-merged" } }],
      ),
    ).toBeUndefined();
    expect(nextThreadRun("work", "other", [routine], [])).toBeUndefined();
    const fresh = {
      ...routine,
      sessionPolicy: "fresh-each-run",
      nextDueAt: decodeUtcTimestamp(soon),
    } as const;
    expect(nextThreadRun("work", id, [fresh, routine], [])).toBeUndefined();
    expect(nextThreadRun("work", id, [{ ...fresh, nextDueAt: later }], [wake])).toBe(
      Date.parse(soon),
    );
  });
});
