import { THREAD_COMMAND_PATH } from "@octant/contracts/thread-protocol";
import type { UsageLatencyStats } from "@octant/contracts";

const SAMPLE_LIMIT = 256;
const TOOLCHAIN_PREFIXES: ReadonlyArray<string> = [
  "/api/github/clone",
  "/api/scaffolds",
  "/api/extensions/import-local",
  "/api/extensions/user-servers",
  "/api/extensions/discovered",
  "/api/extensions/sign-in",
  "/api/extensions/mcp-sign-in/relay",
  "/api/extensions/project-pins",
  "/api/apple/toolchain",
  "/api/apple/artifacts",
  "/api/providers/discovery/scan",
  "/api/code/local-servers/commands",
  "/api/ship/commands",
  "/api/chat/attachments",
  "/api/code/attachments",
  "/api/work/attachments",
  "/api/threads/export",
  "/api/usage/export",
  "/api/diagnostics/export",
];

type MeasurementKey =
  | "rpc"
  | "rpc-navigation"
  | "rpc-thread-read"
  | "rpc-evidence"
  | "rpc-environment"
  | "rpc-toolchain"
  | "provider-runtime-acquire"
  | "provider-runtime-reuse"
  | "projection-catch-up";

interface Measurement {
  readonly key: MeasurementKey;
  readonly label: string;
  readonly slowThresholdMs: number | undefined;
}

const MEASUREMENTS: ReadonlyArray<Measurement> = [
  { key: "rpc", label: "Request handling", slowThresholdMs: 15_000 },
  { key: "rpc-navigation", label: "Navigation snapshot", slowThresholdMs: 1_000 },
  { key: "rpc-thread-read", label: "Thread snapshot", slowThresholdMs: 1_000 },
  { key: "rpc-evidence", label: "Conversation evidence", slowThresholdMs: 1_000 },
  { key: "rpc-environment", label: "Environment observation", slowThresholdMs: 2_500 },
  { key: "rpc-toolchain", label: "Toolchain request handling", slowThresholdMs: 120_000 },
  { key: "provider-runtime-acquire", label: "Provider runtime start", slowThresholdMs: undefined },
  { key: "provider-runtime-reuse", label: "Provider runtime reuse", slowThresholdMs: undefined },
  { key: "projection-catch-up", label: "Projection catch-up", slowThresholdMs: undefined },
];

export type ObservedLatency = MeasurementKey;

interface LatencyReading {
  observationCount: number;
  maxMs: number;
  slowCount: number;
  samples: Array<number>;
  nextSampleIndex: number;
}

function nearestRank(samples: ReadonlyArray<number>, percentile: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil(percentile * sorted.length));
  return sorted[rank - 1] ?? 0;
}

/** Observations kept per measurement between two host-health samples. */
const WINDOW_SAMPLE_LIMIT = 1_024;

export interface LatencyWindow {
  readonly key: ObservedLatency;
  readonly count: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

export class LatencyStatsProjection {
  readonly #readings = new Map<ObservedLatency, LatencyReading>();
  readonly #window = new Map<
    ObservedLatency,
    { count: number; maxMs: number; samples: number[] }
  >();

  slowThresholdMs(measurement: ObservedLatency): number | undefined {
    return MEASUREMENTS.find((entry) => entry.key === measurement)?.slowThresholdMs;
  }

  record(measurement: ObservedLatency, durationMs: number): void {
    const duration = Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0;
    const reading = this.#reading(measurement);
    reading.observationCount += 1;
    reading.maxMs = Math.max(reading.maxMs, duration);
    const threshold = MEASUREMENTS.find((entry) => entry.key === measurement)?.slowThresholdMs;
    if (threshold !== undefined && duration >= threshold) reading.slowCount += 1;
    const window = this.#window.get(measurement) ?? { count: 0, maxMs: 0, samples: [] };
    window.count += 1;
    window.maxMs = Math.max(window.maxMs, duration);
    if (window.samples.length < WINDOW_SAMPLE_LIMIT) window.samples.push(duration);
    this.#window.set(measurement, window);
    if (reading.samples.length < SAMPLE_LIMIT) {
      reading.samples.push(duration);
    } else {
      reading.samples[reading.nextSampleIndex] = duration;
      reading.nextSampleIndex = (reading.nextSampleIndex + 1) % SAMPLE_LIMIT;
    }
  }

  /**
   * Percentiles cover the most recent samples; count, max, and slow are lifetime
   * figures for this host process.
   */
  read(): UsageLatencyStats {
    return {
      measurements: MEASUREMENTS.flatMap((entry) => {
        const reading = this.#readings.get(entry.key);
        if (reading === undefined || reading.observationCount === 0) return [];
        return [
          {
            key: entry.key,
            label: entry.label,
            observationCount: reading.observationCount,
            p50Ms: nearestRank(reading.samples, 0.5),
            p95Ms: nearestRank(reading.samples, 0.95),
            maxMs: reading.maxMs,
            ...(entry.slowThresholdMs === undefined
              ? {}
              : { slowThresholdMs: entry.slowThresholdMs, slowCount: reading.slowCount }),
          },
        ];
      }),
    };
  }

  /**
   * What each measurement saw since the previous call, then starts a new
   * window. Percentiles cover the first observations of a busy window; count
   * and max cover all of them.
   */
  takeWindow(): ReadonlyArray<LatencyWindow> {
    const windows = MEASUREMENTS.flatMap((entry) => {
      const window = this.#window.get(entry.key);
      if (window === undefined || window.count === 0) return [];
      return [
        {
          key: entry.key,
          count: window.count,
          p50Ms: nearestRank(window.samples, 0.5),
          p95Ms: nearestRank(window.samples, 0.95),
          maxMs: window.maxMs,
        },
      ];
    });
    this.#window.clear();
    return windows;
  }

  #reading(measurement: ObservedLatency): LatencyReading {
    const existing = this.#readings.get(measurement);
    if (existing !== undefined) return existing;
    const created: LatencyReading = {
      observationCount: 0,
      maxMs: 0,
      slowCount: 0,
      samples: [],
      nextSampleIndex: 0,
    };
    this.#readings.set(measurement, created);
    return created;
  }
}

export function observedRpcLatency(pathname: string): ObservedLatency | undefined {
  if (!pathname.startsWith("/api/")) return undefined;
  // Chat send, edit, retry, and resume await the provider attempt before the
  // HTTP response. Measuring that duration as host RPC mixes model time into
  // Request handling and fires the 15s slow-request warning on ordinary turns.
  if (pathname === THREAD_COMMAND_PATH.text) return undefined;
  // A thread's event replay buffers that thread's subscription and answers only
  // once it has collected enough frames or the caller aborts, so its duration
  // is how long the subscription was held. Measuring it counted an idle thread
  // as a slow request - 50s and 282s warnings for ordinary use - and inflated
  // the host's own slow count.
  if (
    /^\/api\/code\/threads\/[^/]+\/events$/.test(pathname) ||
    /^\/api\/code\/threads\/[^/]+\/operations\/[^/]+\/events$/.test(pathname)
  ) {
    return undefined;
  }
  if (
    pathname === "/api/chat/navigation" ||
    pathname === "/api/work/navigation" ||
    pathname === "/api/code/navigation"
  ) {
    return "rpc-navigation";
  }
  if (
    pathname.startsWith("/api/work/turns/transcript/") ||
    /^\/api\/chat\/threads\/[^/]+$/.test(pathname) ||
    /^\/api\/code\/threads\/[^/]+(?:\/conversation)?$/.test(pathname)
  ) {
    return "rpc-thread-read";
  }
  if (pathname === "/api/code/evidence/batch") return "rpc-evidence";
  if (/^\/api\/projects\/[^/]+\/environment$/.test(pathname)) return "rpc-environment";
  return TOOLCHAIN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
    ? "rpc-toolchain"
    : "rpc";
}

export function withServerTiming(
  response: Response,
  measurement: ObservedLatency,
  durationMs: number,
): Response {
  const duration = Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0;
  const headers = new Headers(response.headers);
  headers.set("server-timing", `octant;dur=${String(duration)};desc="${measurement}"`);
  headers.set("x-octant-latency-class", measurement);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * A long token holding a digit or an uppercase letter. Route words in Octant
 * are lowercase and hyphenated, so `xcode-build-data` stays readable while a
 * generated id does not.
 */
const OPAQUE_SEGMENT = /^(?=.*[0-9A-Z])[A-Za-z0-9_-]{16,}$/;

/**
 * A segment holding `%` or `.` is a decoded value (an email address, a file
 * name), not a route word, and would otherwise reach the host log verbatim.
 */
export function slowRequestRoute(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) =>
      UUID_SEGMENT.test(segment) ||
      OPAQUE_SEGMENT.test(segment) ||
      segment.includes("%") ||
      segment.includes(".") ||
      segment.includes("@")
        ? ":id"
        : segment,
    )
    .join("/");
}
