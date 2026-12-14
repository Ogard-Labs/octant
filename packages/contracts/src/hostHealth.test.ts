import { describe, expect, it } from "vitest";
import { decodeHostHealthSample } from "./hostHealth";

const olderSample = {
  sampledAt: "2026-11-07T10:01:00.000Z",
  windowMs: 60_000,
  processStartedAt: "2026-11-07T10:00:00.000Z",
  rssBytes: 1_000_000,
  heapUsedBytes: 400_000,
  eventLoopLagCount: 1,
  eventLoopLagWorstMs: 120,
  slowStatementCount: 0,
  slowStatementWorstMs: 0,
  latency: [],
};

describe("host health sample", () => {
  it("decodes a sample written before the stall split existed", () => {
    expect(decodeHostHealthSample(olderSample)).toMatchObject({ eventLoopLagCount: 1 });
  });

  it("decodes a sample that carries the stall split", () => {
    const sample = decodeHostHealthSample({
      ...olderSample,
      stallSqlMs: 300,
      stallProjectionMs: 0,
      stallGcMs: 5,
      stallUnattributedMs: 55,
    });
    expect(sample.stallSqlMs).toBe(300);
  });

  it("refuses a negative stall figure", () => {
    expect(() => decodeHostHealthSample({ ...olderSample, stallSqlMs: -1 })).toThrow();
  });
});
