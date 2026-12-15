import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stallAttribution } from "../stallAttribution";
import { HostHealthRecorder } from "./hostHealthRecorder";

const directories: string[] = [];
const stops: Array<() => void> = [];

afterEach(() => {
  while (stops.length > 0) stops.pop()?.();
  while (directories.length > 0) {
    rmSync(directories.pop() ?? "", { recursive: true, force: true });
  }
});

function recorder(
  path: string,
  clock: () => string,
  slowStatementWindow: () => { readonly count: number; readonly worstMs: number } = () => ({
    count: 0,
    worstMs: 0,
  }),
) {
  const created = new HostHealthRecorder({
    path,
    clock,
    slowStatementWindow,
    memory: () => ({ rss: 1_000_000, heapUsed: 400_000 }),
    databaseBytes: () => 8_192,
    latencyWindow: () => [{ key: "rpc", count: 3, p50Ms: 4, p95Ms: 9, maxMs: 12 }],
  });
  stops.push(created.start.bind(created)());
  return created;
}

/** A slow-statement window that reports one statement, then none, like the host's tally. */
function oneSlowStatement(
  worstMs: number,
): () => { readonly count: number; readonly worstMs: number } {
  let pending = true;
  return () => {
    if (!pending) return { count: 0, worstMs: 0 };
    pending = false;
    return { count: 1, worstMs };
  };
}

function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-host-health-"));
  directories.push(directory);
  return join(directory, "host-health.sqlite3");
}

describe("the host health recorder", () => {
  it("keeps a minute's figures and reads them back after a restart", () => {
    const path = scratch();
    let now = Date.parse("2026-11-07T10:00:00.000Z");
    const clock = () => new Date(now).toISOString();
    const first = recorder(path, clock, oneSlowStatement(45));
    now += 60_000;
    first.sample();

    const restarted = recorder(path, clock);
    const history = restarted.read({});

    expect(history.resolution).toBe("minute");
    expect(history.retentionDays).toBe(14);
    expect(history.samples).toHaveLength(1);
    expect(history.samples[0]).toMatchObject({
      sampledAt: "2026-11-07T10:01:00.000Z",
      windowMs: 60_000,
      processStartedAt: "2026-11-07T10:00:00.000Z",
      rssBytes: 1_000_000,
      databaseBytes: 8_192,
      slowStatementCount: 1,
      slowStatementWorstMs: 45,
      latency: [{ key: "rpc", count: 3, p50Ms: 4, p95Ms: 9, maxMs: 12 }],
    });
  });

  it("stores the stall split as numbers only, never the statement or route behind it", () => {
    const path = scratch();
    let now = Date.parse("2026-11-07T10:00:00.000Z");
    const health = recorder(path, () => new Date(now).toISOString());
    stallAttribution.recordSpan(
      "sql",
      0,
      200,
      "SELECT secret_column FROM private_table WHERE x = ?",
    );
    stallAttribution.recordSpan("route", 0, 200, "GET /api/chat/threads/:id");
    stallAttribution.attribute(0, 250);
    now += 60_000;
    const sample = health.sample();

    expect(sample?.stallSqlMs).toBeGreaterThanOrEqual(200);
    expect(sample?.stallUnattributedMs).toBeGreaterThanOrEqual(50);
    const stored = JSON.stringify(health.read({}).samples);
    expect(stored).not.toContain("secret_column");
    expect(stored).not.toContain("/api/chat");
  });

  it("reports how far the batched search views lag while the host runs", () => {
    const path = scratch();
    let now = Date.parse("2026-12-15T10:00:00.000Z");
    const created = new HostHealthRecorder({
      path,
      clock: () => new Date(now).toISOString(),
      memory: () => ({ rss: 1_000_000, heapUsed: 400_000 }),
      latencyWindow: () => [],
      slowStatementWindow: () => ({ count: 0, worstMs: 0 }),
      derivedViewLag: () => ({
        pendingEvents: 12,
        oldestPendingMs: 2_400.4,
        consecutiveFailures: 3,
        lastFlushAt: "2026-12-15T09:59:58.000Z",
      }),
    });
    stops.push(created.start());
    now += 60_000;

    expect(created.sample()).toMatchObject({
      derivedViewPendingEvents: 12,
      derivedViewOldestPendingMs: 2_400,
      derivedViewFlushFailures: 3,
      derivedViewLastFlushAt: "2026-12-15T09:59:58.000Z",
    });
  });

  it("counts a restart inside the range when the previous process was last sampled before it", () => {
    const path = scratch();
    let now = Date.parse("2026-11-07T08:00:00.000Z");
    const clock = () => new Date(now).toISOString();
    const first = recorder(path, clock);
    now += 60_000;
    first.sample();
    now = Date.parse("2026-11-07T10:00:00.000Z");
    const second = recorder(path, clock);
    now += 60_000;
    second.sample();

    const inRange = second.read({ from: "2026-11-07T09:00:00.000Z" as never });
    const wholeSpan = second.read({ from: "2026-11-07T07:00:00.000Z" as never });
    const afterRestart = second.read({ from: "2026-11-07T10:00:30.000Z" as never });

    expect(inRange.restarts).toEqual(["2026-11-07T10:00:00.000Z"]);
    expect(wholeSpan.restarts).toEqual(["2026-11-07T10:00:00.000Z"]);
    expect(afterRestart.restarts).toEqual([]);
  });

  it("counts a slow statement in one window only", () => {
    const path = scratch();
    let now = Date.parse("2026-11-07T10:00:00.000Z");
    const health = recorder(path, () => new Date(now).toISOString(), oneSlowStatement(30));
    now += 60_000;
    health.sample();
    now += 60_000;
    health.sample();

    expect(health.read({}).samples.map((sample) => sample.slowStatementCount)).toEqual([1, 0]);
  });

  it("forgets samples older than two weeks", () => {
    const path = scratch();
    let now = Date.parse("2026-10-01T10:00:00.000Z");
    const health = recorder(path, () => new Date(now).toISOString());
    health.sample();
    now = Date.parse("2026-11-07T10:00:00.000Z");
    for (let minute = 0; minute < 60; minute += 1) {
      now += 60_000;
      health.sample();
    }

    const all = health.read({ from: "2026-01-01T00:00:00.000Z" as never });

    expect(all.samples.every((sample) => sample.sampledAt >= "2026-11-01")).toBe(true);
  });

  it("prunes on its first sample, so a host that restarts often still forgets old samples", () => {
    const path = scratch();
    let now = Date.parse("2026-10-01T10:00:00.000Z");
    const clock = () => new Date(now).toISOString();
    recorder(path, clock).sample();
    now = Date.parse("2026-11-07T10:00:00.000Z");
    recorder(path, clock).sample();

    const all = recorder(path, clock).read({ from: "2026-01-01T00:00:00.000Z" as never });

    expect(all.samples.map((sample) => sample.sampledAt)).toEqual(["2026-11-07T10:00:00.000Z"]);
  });

  it("neither writes nor reopens its file once stopped", () => {
    const path = scratch();
    const health = new HostHealthRecorder({ path, latencyWindow: () => [] });
    const stop = health.start();
    expect(health.sample()).toBeDefined();
    stop();

    expect(health.sample()).toBeUndefined();
    expect(health.read({}).samples).toEqual([]);
  });

  it("never throws into the host when its file cannot be written", () => {
    const health = new HostHealthRecorder({
      path: "/nonexistent-octant-dir/host-health.sqlite3",
      latencyWindow: () => [],
    });

    expect(health.sample()).toBeUndefined();
    expect(health.read({}).samples).toEqual([]);
  });
});
