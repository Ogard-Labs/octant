import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  LatencyStatsProjection,
  observedRpcLatency,
  withServerTiming,
  slowRequestRoute,
} from "./latencyStatsProjection";

describe("LatencyStatsProjection", () => {
  it("reports nearest-rank percentiles and lifetime slow counts", () => {
    const projection = new LatencyStatsProjection();
    projection.record("rpc", 1);
    projection.record("rpc", 2);
    projection.record("rpc", 15_000);
    projection.record("provider-runtime-acquire", -4.4);
    projection.record("provider-runtime-reuse", 3);

    expect(projection.read()).toEqual({
      measurements: [
        {
          key: "rpc",
          label: "Request handling",
          observationCount: 3,
          p50Ms: 2,
          p95Ms: 15_000,
          maxMs: 15_000,
          slowThresholdMs: 15_000,
          slowCount: 1,
        },
        {
          key: "provider-runtime-acquire",
          label: "Provider runtime start",
          observationCount: 1,
          p50Ms: 0,
          p95Ms: 0,
          maxMs: 0,
        },
        {
          key: "provider-runtime-reuse",
          label: "Provider runtime reuse",
          observationCount: 1,
          p50Ms: 3,
          p95Ms: 3,
          maxMs: 3,
        },
      ],
    });
  });

  it("hands each host-health window what it saw since the last one, and leaves lifetime figures alone", () => {
    const projection = new LatencyStatsProjection();
    projection.record("rpc", 10);
    projection.record("rpc", 30);

    expect(projection.takeWindow()).toEqual([
      { key: "rpc", count: 2, p50Ms: 10, p95Ms: 30, maxMs: 30 },
    ]);
    expect(projection.takeWindow()).toEqual([]);
    expect(projection.read().measurements[0]?.observationCount).toBe(2);
  });

  it("keeps percentiles bounded to the newest 256 samples", () => {
    const projection = new LatencyStatsProjection();
    for (let duration = 0; duration < 512; duration += 1) {
      projection.record("rpc", duration);
    }

    expect(projection.read().measurements[0]).toEqual({
      key: "rpc",
      label: "Request handling",
      observationCount: 512,
      p50Ms: 383,
      p95Ms: 499,
      maxMs: 511,
      slowThresholdMs: 15_000,
      slowCount: 0,
    });
  });

  it("counts toolchain observations at the slow threshold", () => {
    const projection = new LatencyStatsProjection();
    projection.record("rpc-toolchain", 120_000);

    expect(projection.read().measurements).toContainEqual({
      key: "rpc-toolchain",
      label: "Toolchain request handling",
      observationCount: 1,
      p50Ms: 120_000,
      p95Ms: 120_000,
      maxMs: 120_000,
      slowThresholdMs: 120_000,
      slowCount: 1,
    });
  });
});

describe("observedRpcLatency", () => {
  it("classifies product RPCs and excludes non-RPC paths", () => {
    expect(observedRpcLatency("/api/chat/commands")).toBeUndefined();
    expect(observedRpcLatency("/api/code/commands")).toBe("rpc");
    expect(observedRpcLatency("/api/code/navigation")).toBe("rpc-navigation");
    expect(observedRpcLatency("/api/work/turns/transcript/thread-id")).toBe("rpc-thread-read");
    expect(observedRpcLatency("/api/code/threads/thread-id/conversation")).toBe("rpc-thread-read");
    expect(observedRpcLatency("/api/code/evidence/batch")).toBe("rpc-evidence");
    expect(observedRpcLatency("/api/projects/project-id/environment")).toBe("rpc-environment");
    expect(observedRpcLatency("/api/chat/attachments/file")).toBe("rpc-toolchain");
    expect(observedRpcLatency("/api/usage/export")).toBe("rpc-toolchain");
    expect(observedRpcLatency("/api/extensions/import-local")).toBe("rpc-toolchain");
    expect(observedRpcLatency("/api/extensions/import-local-receipts")).toBe("rpc");
    // A thread's event replay holds its request open until it has collected
    // frames or the caller gives up, so its duration is a subscription's
    // lifetime rather than the time a response took to produce.
    expect(observedRpcLatency("/api/code/threads/thread-id/events")).toBeUndefined();
    expect(
      observedRpcLatency("/api/code/threads/thread-id/operations/operation-id/events"),
    ).toBeUndefined();
    expect(observedRpcLatency("/health")).toBeUndefined();
    expect(observedRpcLatency("/assets/app.js")).toBeUndefined();
  });

  it("adds browser-readable server timing without changing the response", async () => {
    const response = withServerTiming(Response.json({ ok: true }), "rpc-thread-read", 17);

    expect(response.headers.get("server-timing")).toBe('octant;dur=17;desc="rpc-thread-read"');
    expect(response.headers.get("x-octant-latency-class")).toBe("rpc-thread-read");
    await expect(response.json()).resolves.toEqual({ ok: true });
  });
});

describe("slowRequestRoute", () => {
  it("replaces identifiers without changing the route shape", () => {
    expect(
      slowRequestRoute(
        "/api/chat/threads/66000000-0000-4000-8000-000000000001/messages/opaque-token-value-123456",
      ),
    ).toBe("/api/chat/threads/:id/messages/:id");
  });

  it("keeps the route words of a long path", () => {
    expect(slowRequestRoute("/api/apple/xcode-build-data")).toBe("/api/apple/xcode-build-data");
  });

  it("replaces mixed-case tokens and percent-encoded or dotted segments", () => {
    expect(slowRequestRoute("/api/files/Abc123Def456Ghi789Jk")).toBe("/api/files/:id");
    expect(slowRequestRoute("/api/users/jane%40example.com/profile")).toBe(
      "/api/users/:id/profile",
    );
    expect(slowRequestRoute("/api/users/jane@example.com")).toBe("/api/users/:id");
    expect(slowRequestRoute("/api/files/report.final.pdf")).toBe("/api/files/:id");
  });

  it("keeps every route prefix the product dispatches", () => {
    const sources = readdirSync(dirname(fileURLToPath(import.meta.url)), { recursive: true })
      .map(String)
      .filter((name) => /Routes\.ts$/.test(name) || name === "wiring/routes.ts");
    const literals = new Set<string>();
    for (const name of sources) {
      const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), name), "utf8");
      for (const match of text.matchAll(/"(\/api\/[a-z0-9][a-z0-9/-]*)"/g)) {
        if (match[1] !== undefined) literals.add(match[1]);
      }
      for (const match of text.matchAll(/segments:\s*\[((?:"[a-z0-9-]+",?\s*)+)\]/g)) {
        const words = [...(match[1] ?? "").matchAll(/"([a-z0-9-]+)"/g)].map((word) => word[1]);
        literals.add(`/api/${words.join("/")}`);
      }
    }
    expect(literals.size).toBeGreaterThan(20);
    for (const route of literals) expect(slowRequestRoute(route)).toBe(route);
  });
});
