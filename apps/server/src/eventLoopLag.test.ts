import { describe, expect, it } from "vitest";
import {
  DEFAULT_EVENT_LOOP_LAG_MS,
  eventLoopLagThresholdFromEnvironment,
  readEventLoopLagCounters,
  startEventLoopLagDetector,
  takeEventLoopLagWindow,
} from "./eventLoopLag";
import { createStallAttribution, type StallAttribution } from "./stallAttribution";

function harness(thresholdMs: number, attribution?: StallAttribution) {
  let clock = 0;
  let tick: () => void = () => undefined;
  let unrefCalls = 0;
  const lines: Array<string> = [];
  const stop = startEventLoopLagDetector({
    thresholdMs,
    intervalMs: 50,
    now: () => clock,
    ...(attribution === undefined ? {} : { attribution }),
    log: (line) => lines.push(line),
    setTimer: (callback) => {
      tick = callback;
      return {
        unref: () => {
          unrefCalls += 1;
        },
      };
    },
  });
  return {
    lines,
    stop,
    unrefCalls: () => unrefCalls,
    // The detector attributes a stall a little after the late tick, so a
    // test waits past that before reading the log or the window.
    fire: async (atMs: number) => {
      clock = atMs;
      tick();
      await new Promise<void>((resolve) =>
        setImmediate(() => setImmediate(() => setImmediate(resolve))),
      );
    },
  };
}

describe("event loop lag detector", () => {
  it("logs and counts a late tick once, and ignores on-time ticks", async () => {
    const before = readEventLoopLagCounters();
    const h = harness(100);
    await h.fire(55);
    expect(h.lines).toEqual([]);
    await h.fire(405);
    expect(h.lines).toHaveLength(1);
    const after = readEventLoopLagCounters();
    expect(after.count).toBe(before.count + 1);
    expect(after.worstMs).toBeGreaterThanOrEqual(300);
  });

  it("hands each host-health window only the stalls since the last one, keeping the lifetime tally", async () => {
    takeEventLoopLagWindow();
    const before = readEventLoopLagCounters();
    const h = harness(100);
    await h.fire(405);

    expect(takeEventLoopLagWindow()).toEqual({ count: 1, worstMs: 355 });
    expect(takeEventLoopLagWindow()).toEqual({ count: 0, worstMs: 0 });
    expect(readEventLoopLagCounters().count).toBe(before.count + 1);
    h.stop();
  });

  it("does not keep the process alive", async () => {
    const h = harness(100);
    expect(h.unrefCalls()).toBe(1);
  });

  it("reads its threshold from the variable with a default", async () => {
    expect(eventLoopLagThresholdFromEnvironment({})).toBe(DEFAULT_EVENT_LOOP_LAG_MS);
    expect(eventLoopLagThresholdFromEnvironment({ OCTANT_EVENT_LOOP_LAG_MS: "250" })).toBe(250);
  });

  it("logs the statement shape a stall ran and counts it as database time in the next window", async () => {
    const attribution = createStallAttribution();
    const h = harness(100, attribution);
    attribution.recordSpan("sql", 100, 400, "SELECT payload FROM events WHERE id = ?");
    attribution.recordSpan("route", 60, 405, "GET /api/chat/threads/:id/messages");
    await h.fire(405);

    expect(h.lines).toHaveLength(1);
    expect(h.lines[0]).toContain("SELECT payload FROM events WHERE id = ?");
    expect(h.lines[0]).toContain("GET /api/chat/threads/:id/messages");
    expect(attribution.takeWindow()).toEqual({
      sqlMs: 300,
      projectionMs: 0,
      gcMs: 0,
      unattributedMs: 55,
    });
    expect(attribution.takeWindow()).toEqual({
      sqlMs: 0,
      projectionMs: 0,
      gcMs: 0,
      unattributedMs: 0,
    });
    h.stop();
  });

  it("counts a stall with nothing recorded in its window as unattributed", async () => {
    const attribution = createStallAttribution();
    const h = harness(100, attribution);
    attribution.recordSpan("sql", 1_000, 1_200, "SELECT 1");
    await h.fire(405);

    expect(attribution.takeWindow()).toEqual({
      sqlMs: 0,
      projectionMs: 0,
      gcMs: 0,
      unattributedMs: 355,
    });
    h.stop();
  });

  it("does not count a statement twice when a projection apply ran it", async () => {
    const attribution = createStallAttribution();
    const h = harness(100, attribution);
    attribution.recordSpan("projection", 100, 300, "thread-summary");
    attribution.recordSpan("sql", 150, 250, "UPDATE thread_summary SET title = ?");
    await h.fire(405);

    expect(attribution.takeWindow()).toEqual({
      sqlMs: 100,
      projectionMs: 100,
      gcMs: 0,
      unattributedMs: 155,
    });
    expect(h.lines[0]).toContain("thread-summary");
    h.stop();
  });

  it("counts a collection pause inside a projection apply as collection time", async () => {
    const attribution = createStallAttribution();
    const h = harness(100, attribution);
    attribution.recordSpan("projection", 100, 300, "thread-summary");
    attribution.recordSpan("gc", 150, 200, "major");
    await h.fire(405);

    expect(attribution.takeWindow()).toEqual({
      sqlMs: 0,
      projectionMs: 150,
      gcMs: 50,
      unattributedMs: 155,
    });
    h.stop();
  });

  it("ignores spans too short to explain a stall", async () => {
    const attribution = createStallAttribution();
    const h = harness(100, attribution);
    attribution.recordSpan("sql", 100, 103, "SELECT 1");
    await h.fire(405);

    expect(attribution.takeWindow().sqlMs).toBe(0);
    h.stop();
  });

  it("counts a collection pause the runtime reports after the late tick as collection time", async () => {
    const attribution = createStallAttribution();
    const h = harness(100, attribution);
    // Node hands a collection pause to its observer two check phases after the
    // pause ended (measured under Node 24): one to make the entry, one to
    // deliver it. The late tick runs before either.
    setImmediate(() => setImmediate(() => attribution.recordSpan("gc", 100, 400, "gc")));
    await h.fire(405);

    expect(h.lines[0]).toContain("gc 300 ms");
    expect(attribution.takeWindow()).toEqual({
      sqlMs: 0,
      projectionMs: 0,
      gcMs: 300,
      unattributedMs: 55,
    });
    h.stop();
  });

  it("names a route still waiting on its response when the stall is detected as in flight", async () => {
    const attribution = createStallAttribution();
    const h = harness(100, attribution);
    attribution.routeStarted(60, () => "GET /api/chat/threads/:id/messages");
    const finished = attribution.routeStarted(70, () => "POST /api/shell");
    finished(72);
    await h.fire(405);

    expect(h.lines[0]).toContain("in flight: GET /api/chat/threads/:id/messages");
    expect(h.lines[0]).not.toContain("POST /api/shell");
    h.stop();
  });
});
