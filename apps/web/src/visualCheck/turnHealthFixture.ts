import type {
  HostHealthHistory,
  TurnDiagnosticsReport,
  TurnMetricsRecord,
  UsageDiagnosticsRequest,
} from "@octant/contracts";
import { buildTurnDiagnosticsReport } from "@octant/domain";
import { VISUAL_NOW } from "./fixtures";

const DAY_MS = 86_400_000;
const MODELS = ["claude-sonnet-5", "gpt-5.6-codex", "claude-haiku-5"] as const;
const TOOLS = ["Bash", "Edit", "Read"] as const;

/** Turns over a week that differ from each other the same way in every run. */
function turns(until: number): ReadonlyArray<TurnMetricsRecord> {
  return Array.from({ length: 64 }, (_, index) => {
    const ended = until - Math.floor((index * 7 * DAY_MS) / 64) - 3_600_000;
    const model = MODELS[index % 5 === 0 ? 2 : index % 2] ?? MODELS[0];
    const failed = index % 11 === 3;
    const wallMs = 6_000 + ((index * 37) % 19) * 2_400;
    const toolFailures = index % 4 === 1 ? 1 : 0;
    return {
      threadId: `66000000-0000-4000-8000-0000000000c${String(index % 4)}`,
      mode: "code",
      providerInstanceId: `66000000-0000-4000-8000-00000000000${String(model === MODELS[1] ? 2 : 1)}`,
      modelId: model,
      stopReason: failed ? "failed" : index % 13 === 5 ? "cancelled" : "end-of-turn",
      usage: {
        inputTokens: 18_000 + index * 310,
        outputTokens: 900 + ((index * 53) % 17) * 60,
        cacheReadInputTokens: 12_000,
        costUsd: 0.04 + (index % 6) * 0.01,
      },
      metrics: {
        precision: "exact",
        wallMs,
        timeToFirstTokenMs: 700 + ((index * 29) % 13) * 130,
        decodeOutputTokens: 900,
        decodeMs: 9_000 + ((index * 31) % 11) * 700,
        toolMs: 2_000,
        modelCalls: 2,
      },
      diagnostics: {
        toolCalls: 4,
        toolFailures,
        tools: TOOLS.map((toolName, place) => ({
          toolName,
          calls: place === 0 ? 2 : 1,
          failed: place === 0 ? toolFailures : 0,
          unfinished: 0,
          totalMs: 1_400 * (place + 1),
          maxMs: 900 * (place + 1),
        })),
        ...(failed
          ? {
              failure: {
                category: index % 2 === 0 ? "rate-limited" : "provider-failed",
                message: "The provider stopped answering before the turn was done.",
              },
            }
          : {}),
      },
      startedAt: new Date(ended - wallMs).toISOString(),
      endedAt: new Date(ended).toISOString(),
    } as unknown as TurnMetricsRecord;
  });
}

const HEALTH = {
  resolution: "hour",
  retentionDays: 14,
  restarts: [new Date(Date.parse(VISUAL_NOW) - 2 * DAY_MS).toISOString()],
  samples: Array.from({ length: 48 }, (_, index) => ({
    sampledAt: new Date(Date.parse(VISUAL_NOW) - (48 - index) * 3_600_000).toISOString(),
    windowMs: 60_000,
    processStartedAt: VISUAL_NOW,
    rssBytes: 160_000_000 + ((index * 41) % 23) * 6_000_000,
    heapUsedBytes: 80_000_000,
    databaseBytes: 48_000_000 + index * 90_000,
    eventLoopLagCount: index % 9 === 4 ? 6 : index % 3,
    eventLoopLagWorstMs: index % 9 === 4 ? 940 : 120,
    slowStatementCount: index % 12 === 7 ? 3 : 0,
    slowStatementWorstMs: 0,
    latency: [{ key: "rpc", label: "Requests", p95Ms: 20 + ((index * 17) % 29) }],
  })),
} as unknown as HostHealthHistory;

/** A week of turns, the week before it, and how Octant itself did. */
export const turnHealthClient = {
  diagnostics: async (request: UsageDiagnosticsRequest): Promise<TurnDiagnosticsReport> => {
    const now = Date.parse(VISUAL_NOW);
    const before = request.filter?.to !== undefined && Date.parse(request.filter.to) < now - DAY_MS;
    return buildTurnDiagnosticsReport(before ? turns(now - 7 * DAY_MS).slice(9) : turns(now), {
      generatedAt: VISUAL_NOW as never,
      bucket: request.bucket ?? "day",
      timeZone: "UTC",
    });
  },
  hostHealth: async () => HEALTH,
};
