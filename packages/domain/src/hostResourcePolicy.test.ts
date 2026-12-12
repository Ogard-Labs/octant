import { describe, expect, it } from "vitest";
import type { HostResourcePolicy } from "@octant/contracts";
import { decodeDesktopAgentWorkSnapshot, type DesktopAgentWorkSnapshot } from "@octant/contracts";
import {
  decideHostResourceLimits,
  effectiveKeepAwakePolicy,
  KEEP_AWAKE_RELEASE_DELAY_MS,
  KEEP_AWAKE_RETRY_MAX_MS,
  keepAwakeDemand,
  nextKeepAwakeRetryDelayMs,
} from "./hostResourcePolicy";

const policy: HostResourcePolicy = {
  mode: "automatic" as const,
  cpuTargetPercent: 60,
  memoryReservePercent: 20,
  maxCommands: 4,
  maxWorkers: 4,
  maxAgents: 4,
};
const idle = {
  cores: 8,
  totalMemoryBytes: 16 * 2 ** 30,
  availableMemoryBytes: 12 * 2 ** 30,
  cpuPercent: 10,
  load: 0.5,
};
describe("host resource admission", () => {
  it("uses macOS pressure when available bytes cannot be measured", () => {
    expect(
      decideHostResourceLimits(policy, {
        ...idle,
        cpuPercent: 99,
        availableMemoryBytes: undefined,
        memoryPressure: "unknown",
      }),
    ).toMatchObject({ commands: 0, reason: "cpu-pressure" });
    expect(
      decideHostResourceLimits(policy, {
        ...idle,
        availableMemoryBytes: undefined,
        memoryPressure: "normal",
      }),
    ).toMatchObject({ commands: 4, reason: "ready" });
    expect(
      decideHostResourceLimits(policy, {
        ...idle,
        availableMemoryBytes: undefined,
        memoryPressure: "warning",
      }),
    ).toMatchObject({ commands: 0, reason: "memory-pressure" });
    expect(
      decideHostResourceLimits(policy, {
        ...idle,
        availableMemoryBytes: undefined,
        memoryPressure: "unknown",
      }),
    ).toMatchObject({ commands: 1, reason: "unavailable" });
  });
  it("reserves hardware capacity and honours lower manual ceilings", () => {
    expect(decideHostResourceLimits(policy, idle)).toMatchObject({
      commands: 4,
      workers: 4,
      agents: 4,
      reason: "ready",
    });
    expect(
      decideHostResourceLimits({ ...policy, maxCommands: 1, maxWorkers: 2, maxAgents: 1 }, idle),
    ).toMatchObject({ commands: 1, workers: 2, agents: 1 });
    expect(
      decideHostResourceLimits(policy, {
        ...idle,
        cores: 2,
        totalMemoryBytes: 4 * 2 ** 30,
        availableMemoryBytes: 3 * 2 ** 30,
      }),
    ).toMatchObject({ commands: 1, workers: 1, agents: 1 });
  });
  it("holds new work when another application consumes CPU or memory", () => {
    expect(decideHostResourceLimits(policy, { ...idle, cpuPercent: 95 })).toMatchObject({
      commands: 0,
      agents: 0,
      reason: "cpu-pressure",
    });
    expect(
      decideHostResourceLimits(policy, { ...idle, availableMemoryBytes: 300 * 2 ** 20 }),
    ).toMatchObject({ commands: 0, agents: 0, reason: "memory-pressure" });
    expect(decideHostResourceLimits(policy, { ...idle, load: 20 })).toMatchObject({
      commands: 0,
      reason: "cpu-pressure",
    });
  });
  it("manual mode retains ceilings and pause holds new launches", () => {
    expect(
      decideHostResourceLimits({ ...policy, mode: "manual" }, { ...idle, cpuPercent: 99 }),
    ).toMatchObject({ commands: 4, workers: 4, agents: 4 });
    expect(decideHostResourceLimits({ ...policy, mode: "paused" }, idle)).toMatchObject({
      commands: 0,
      agents: 0,
      reason: "paused",
    });
  });
  it("uses conservative limits when a hardware reading is unavailable", () => {
    expect(decideHostResourceLimits(policy, { ...idle, cpuPercent: NaN })).toMatchObject({
      commands: 1,
      workers: 1,
      agents: 1,
      reason: "unavailable",
    });
  });

  it("a host with no saved choice keeps the computer awake on battery too", () => {
    expect(effectiveKeepAwakePolicy(undefined)).toBe("always");
    expect(effectiveKeepAwakePolicy(policy)).toBe("always");
    expect(effectiveKeepAwakePolicy({ keepAwake: "on-power" })).toBe("on-power");
    expect(effectiveKeepAwakePolicy({ keepAwake: "always" })).toBe("always");
    expect(effectiveKeepAwakePolicy({ keepAwake: "never" })).toBe("never");
  });
});

describe("keep-awake demand", () => {
  const nowMs = Date.parse("2026-12-08T12:00:00.000Z");
  const snapshot = (
    overrides: Partial<Record<keyof DesktopAgentWorkSnapshot, unknown>> = {},
  ): DesktopAgentWorkSnapshot =>
    decodeDesktopAgentWorkSnapshot({
      keepAwake: "always",
      turns: { chat: 0, work: 0, code: 0 },
      childRuns: 0,
      coordinatorWorkers: 0,
      nextRoutineDueAt: null,
      observedAt: new Date(nowMs).toISOString(),
      ...overrides,
    });

  it("counts turns, child runs and workers, and a routine due within five minutes", () => {
    expect(keepAwakeDemand(snapshot(), nowMs)).toEqual({
      totalTurns: 0,
      childRuns: 0,
      coordinatorWorkers: 0,
      routineDueSoon: false,
      hasWork: false,
    });
    expect(
      keepAwakeDemand(snapshot({ turns: { chat: 1, work: 0, code: 2 }, childRuns: 1 }), nowMs),
    ).toMatchObject({ totalTurns: 3, childRuns: 1, hasWork: true });
    const inFour = new Date(nowMs + 4 * 60_000).toISOString();
    const inSix = new Date(nowMs + 6 * 60_000).toISOString();
    expect(keepAwakeDemand(snapshot({ nextRoutineDueAt: inFour }), nowMs)).toMatchObject({
      routineDueSoon: true,
      hasWork: true,
    });
    expect(keepAwakeDemand(snapshot({ nextRoutineDueAt: inSix }), nowMs).hasWork).toBe(false);
  });

  it("releases a minute after work ends and retries after 5 s, doubling to at most 10 minutes", () => {
    expect(KEEP_AWAKE_RELEASE_DELAY_MS).toBe(60_000);
    expect(nextKeepAwakeRetryDelayMs(undefined)).toBe(5_000);
    expect(nextKeepAwakeRetryDelayMs(5_000)).toBe(10_000);
    expect(nextKeepAwakeRetryDelayMs(400_000)).toBe(KEEP_AWAKE_RETRY_MAX_MS);
    expect(KEEP_AWAKE_RETRY_MAX_MS).toBe(600_000);
  });
});
