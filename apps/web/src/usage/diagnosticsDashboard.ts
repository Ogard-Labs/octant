import { toolDisplayName } from "@octant/domain/tool-kinds";
import type { TurnDiagnosticsReport, TurnFailureFacts } from "@octant/contracts";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBarListBlock,
  type CanvasMetricBlock,
} from "@octant/contracts/canvas";
import { displayModelName } from "../providers/providerModelLabel";
import type { UsageColumn } from "./UsageColumnChart";

/**
 * What Turn health opens on, from the host's report alone: figures and ranked
 * lists as artifact blocks, which bound and format them as every other visual,
 * and the range day by day or hour by hour. A figure the host did not measure is
 * left out rather than drawn as zero.
 */

const SPARKLINE_POINTS = 60;
const MAX_TREND_POINTS = 744;
const MAX_MODELS_CHARTED = 12;

const CATEGORY_WORDS: Readonly<Record<TurnFailureFacts["category"], string>> = {
  unavailable: "Provider unavailable",
  unauthenticated: "Not signed in",
  incompatible: "Incompatible runtime",
  unsupported: "Unsupported request",
  unauthorized: "Not authorized",
  interrupted: "Interrupted",
  "stale-resume": "Could not resume session",
  "invalid-configuration": "Invalid configuration",
  protocol: "Protocol error",
  "rate-limited": "Rate limited",
  "provider-failed": "Provider failed",
};

export interface DiagnosticsDashboard {
  readonly headline: ReadonlyArray<CanvasMetricBlock>;
  readonly more: ReadonlyArray<CanvasMetricBlock>;
  /** How each day's or hour's turns ended, and how fast they went. */
  readonly trend: ReadonlyArray<DiagnosticsTrendPoint>;
  readonly firstTokenByModel: CanvasBarListBlock | undefined;
  readonly speedByModel: CanvasBarListBlock | undefined;
  readonly failureCauses: CanvasBarListBlock | undefined;
  readonly toolFailures: CanvasBarListBlock | undefined;
}

/** One day or hour of the range. A reading nothing measured is left out, not zero. */
export interface DiagnosticsTrendPoint extends UsageColumn {
  readonly troubledShare: number;
  readonly firstTokenSeconds: number | undefined;
  readonly tokensPerSecond: number | undefined;
}

interface Figures {
  readonly turns: number;
  readonly successRate: number | undefined;
  readonly failed: number;
  readonly toolFailureRate: number | undefined;
  readonly firstTokenP50s: number | undefined;
  readonly firstTokenP95s: number | undefined;
  readonly turnP50s: number | undefined;
  readonly stopped: number;
  readonly cutOff: number;
  readonly speedP50: number | undefined;
  readonly turnP95s: number | undefined;
  readonly retries: number;
  readonly costUsd: number | undefined;
  readonly likelyCacheMisses: number;
}

function figures(report: TurnDiagnosticsReport, hideCosts: boolean): Figures {
  const { totals } = report;
  const finished = totals.stopReasons["end-of-turn"] + totals.stopReasons["max-tokens"];
  let cost: number | undefined;
  if (!hideCosts) {
    for (const model of report.models) {
      if (model.costUsd !== undefined) cost = (cost ?? 0) + model.costUsd;
    }
  }
  return {
    turns: report.turns,
    successRate: report.turns === 0 ? undefined : finished / report.turns,
    failed: totals.stopReasons.failed,
    toolFailureRate: totals.toolCalls === 0 ? undefined : totals.toolFailures / totals.toolCalls,
    firstTokenP50s: seconds(totals.timeToFirstTokenMs?.p50),
    firstTokenP95s: seconds(totals.timeToFirstTokenMs?.p95),
    turnP50s: seconds(totals.wallMs?.p50),
    stopped: totals.stopReasons.cancelled,
    cutOff: totals.stopReasons["max-tokens"],
    speedP50: totals.decodeTokensPerSecond?.p50,
    turnP95s: seconds(totals.wallMs?.p95),
    retries: totals.retries.reduce((sum, tally) => sum + tally.count, 0),
    costUsd: cost,
    likelyCacheMisses: totals.likelyCacheMisses,
  };
}

/**
 * `previous` is the same span immediately before, when there is one; each tile
 * then states its change, toned by whether up is good for that measure.
 */
export function diagnosticsDashboard(
  report: TurnDiagnosticsReport,
  previous: TurnDiagnosticsReport | undefined,
  previousLabel: string | undefined,
  display: { readonly enabled: boolean; readonly label: (value: string) => string } = {
    enabled: false,
    label: (value) => value,
  },
): DiagnosticsDashboard {
  const now = figures(report, display.enabled);
  const before =
    previous === undefined || previous.turns === 0 ? undefined : figures(previous, display.enabled);
  const trend = report.trend.slice(-SPARKLINE_POINTS);
  const caption = before === undefined ? undefined : previousLabel;

  const tile = (
    id: string,
    label: string,
    value: number | undefined,
    options: {
      readonly format?: CanvasMetricBlock["format"];
      readonly unit?: string;
      readonly good?: CanvasMetricBlock["goodDirection"];
      readonly prior?: number | undefined;
      readonly sparkline?: ReadonlyArray<number>;
      /** Decimal places kept; a small cost or a sub-second wait must not round to zero. */
      readonly digits?: number;
    } = {},
  ): CanvasMetricBlock | undefined => {
    if (value === undefined) return undefined;
    const delta =
      options.prior === undefined
        ? undefined
        : round(value - options.prior, options.format, options.digits);
    return metricBlock({
      blockId: `diagnostics-kpi-${id}`,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label,
      value: round(value, options.format, options.digits),
      ...(options.format === undefined ? {} : { format: options.format }),
      ...(options.unit === undefined ? {} : { unit: options.unit }),
      ...(delta === undefined ? {} : { delta }),
      ...(options.good === undefined ? {} : { goodDirection: options.good }),
      ...(options.sparkline === undefined || options.sparkline.length < 2
        ? {}
        : { sparkline: options.sparkline }),
      ...(caption === undefined || delta === undefined ? {} : { caption }),
    });
  };

  const headline = [
    tile("speed", "Speed, typical", now.speedP50, {
      format: "number",
      unit: "tok/s",
      good: "up",
      prior: before?.speedP50,
      sparkline: trend.flatMap((bucket) =>
        bucket.decodeTokensPerSecondP50 === undefined ? [] : [bucket.decodeTokensPerSecondP50],
      ),
    }),
    tile("first-token", "First token, typical", now.firstTokenP50s, {
      format: "number",
      unit: "s",
      digits: 2,
      good: "down",
      prior: before?.firstTokenP50s,
      sparkline: trend.flatMap((bucket) =>
        bucket.timeToFirstTokenP50Ms === undefined ? [] : [bucket.timeToFirstTokenP50Ms / 1_000],
      ),
    }),
    tile("success", "Finished", now.successRate, {
      format: "percent",
      good: "up",
      prior: before?.successRate,
      sparkline: trend.map((bucket) => bucket.finished / bucket.turns),
    }),
    tile("failed", "Failed turns", now.failed, {
      format: "number",
      good: "down",
      prior: before?.failed,
      sparkline: trend.map((bucket) => bucket.failed),
    }),
  ].filter((block) => block !== undefined);
  const more = [
    tile("turns", "Turns", now.turns, {
      format: "number",
      good: "neutral",
      prior: before?.turns,
      sparkline: trend.map((bucket) => bucket.turns),
    }),
    tile("tool-failures", "Tool failure rate", now.toolFailureRate, {
      format: "percent",
      good: "down",
      prior: before?.toolFailureRate,
      sparkline: trend.flatMap((bucket) =>
        bucket.toolCalls === 0 ? [] : [bucket.toolFailures / bucket.toolCalls],
      ),
    }),
    tile("first-token-p95", "First token, slow", now.firstTokenP95s, {
      format: "number",
      unit: "s",
      digits: 2,
      good: "down",
      prior: before?.firstTokenP95s,
    }),
    tile("turn-p50", "Turn length, typical", now.turnP50s, {
      format: "duration",
      good: "down",
      prior: before?.turnP50s,
    }),
    tile("turn-p95", "Turn length, slow", now.turnP95s, {
      format: "duration",
      good: "down",
      prior: before?.turnP95s,
    }),
    tile("stopped", "Stopped turns", now.stopped, {
      format: "number",
      good: "down",
      prior: before?.stopped,
      sparkline: trend.map((bucket) => bucket.cancelled),
    }),
    tile("cut-off", "Cut at output limit", now.cutOff, {
      format: "number",
      good: "down",
      prior: before?.cutOff,
    }),
    tile("retries", "Retries", now.retries, {
      format: "number",
      good: "down",
      prior: before?.retries,
      sparkline: trend.map((bucket) => bucket.retries),
    }),
    tile("cost", "Provider-reported cost", now.costUsd, {
      format: "number",
      unit: "USD",
      digits: 3,
      good: "down",
      prior: before?.costUsd,
    }),
    tile("cache-misses", "Likely cache misses", now.likelyCacheMisses, {
      format: "number",
      good: "down",
      prior: before?.likelyCacheMisses,
    }),
  ].filter((block) => block !== undefined);

  const trendPoints = report.trend
    .slice(-MAX_TREND_POINTS)
    .map((bucket): DiagnosticsTrendPoint => ({
      at: Date.parse(bucket.key),
      parts: [
        { key: "finished", value: bucket.finished },
        { key: "stopped", value: bucket.cancelled, tone: "quiet" },
        { key: "failed", value: bucket.failed, tone: "danger" },
        // Turns still waiting for an answer are neither finished nor failed.
        {
          key: "waiting",
          value: bucket.turns - bucket.finished - bucket.failed - bucket.cancelled,
          tone: "wait",
        },
      ],
      troubledShare: (bucket.failed + bucket.cancelled) / bucket.turns,
      firstTokenSeconds: seconds(bucket.timeToFirstTokenP50Ms),
      tokensPerSecond: bucket.decodeTokensPerSecondP50,
    }));

  const models = [...report.models]
    .sort((left, right) => right.turns - left.turns)
    .slice(0, MAX_MODELS_CHARTED);
  // A model is named in words, as the tables name it. Two ids that read alike
  // ("openai/gpt-5" and "azure/gpt-5") keep their ids, which tell them apart.
  const modelNames = models.map((row) => displayModelName(row.modelId, display.label));
  const modelLabel = (index: number): string => {
    const name = modelNames[index] ?? "";
    return modelNames.indexOf(name) === modelNames.lastIndexOf(name)
      ? name
      : display.label(models[index]?.modelId ?? name);
  };
  const ttftModels = models.flatMap((row, index) =>
    row.timeToFirstTokenMs === undefined
      ? []
      : [
          {
            label: modelLabel(index),
            p50: row.timeToFirstTokenMs.p50,
            p95: row.timeToFirstTokenMs.p95,
          },
        ],
  );
  const speedModels = models.flatMap((row, index) =>
    row.decodeTokensPerSecond === undefined
      ? []
      : [
          {
            label: modelLabel(index),
            p50: row.decodeTokensPerSecond.p50,
            p95: row.decodeTokensPerSecond.p95,
          },
        ],
  );

  const failureRows = report.failureGroups.map((group) => ({
    label: `${CATEGORY_WORDS[group.category]}${group.processKind === undefined ? "" : ` · ${group.processKind}`}`,
    value: group.count,
  }));
  const toolRows = report.tools
    .filter((tool) => tool.failed > 0)
    .map((tool) => ({
      label: display.label(toolDisplayName(tool.toolName)),
      value: tool.failed / tool.calls,
      secondaryValue: tool.calls,
    }));

  return {
    headline,
    more,
    trend: trendPoints,
    firstTokenByModel:
      ttftModels.length === 0
        ? undefined
        : barList(
            "first-token-by-model",
            ttftModels.map((row) => ({
              label: row.label,
              value: round(row.p50 / 1_000, "duration"),
              secondaryValue: round(row.p95 / 1_000, "duration"),
            })),
            "Typical",
            "Slow",
            "neutral",
          ),
    speedByModel:
      speedModels.length === 0
        ? undefined
        : barList(
            "speed-by-model",
            speedModels.map((row) => ({
              label: row.label,
              value: row.p50,
              secondaryValue: row.p95,
            })),
            "Typical",
            "Fast",
            "neutral",
          ),
    failureCauses:
      failureRows.length === 0
        ? undefined
        : barList("failure-causes", failureRows, "Turns", undefined, "neutral"),
    toolFailures:
      toolRows.length === 0
        ? undefined
        : barList("tool-failures", toolRows, "Failed", "Calls", "neutral", "percent"),
  };
}

function barList(
  id: string,
  rows: ReadonlyArray<{
    readonly label: string;
    readonly value: number;
    readonly secondaryValue?: number;
  }>,
  valueLabel: string,
  secondaryLabel?: string,
  scale: CanvasBarListBlock["scale"] = "sequential",
  format: "number" | "percent" = "number",
): CanvasBarListBlock | undefined {
  if (rows.length === 0) return undefined;
  const block = decoded({
    blockId: `diagnostics-${id}`,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "bar-list",
    rows,
    valueLabel,
    ...(secondaryLabel === undefined ? {} : { secondaryLabel, secondaryFormat: "number" }),
    format,
    scale,
  });
  return block?.kind === "bar-list" ? block : undefined;
}

function metricBlock(raw: Readonly<Record<string, unknown>>): CanvasMetricBlock | undefined {
  const block = decoded(raw);
  return block?.kind === "metric" ? block : undefined;
}

/**
 * Every block passes the Canvas schema before it is drawn, so a label past a
 * bound or a series the chart type refuses drops that one visual rather than
 * breaking the page.
 */
function decoded(
  raw: Readonly<Record<string, unknown>>,
): ReturnType<typeof decodeCanvasBlock> | undefined {
  try {
    return decodeCanvasBlock(raw);
  } catch {
    return undefined;
  }
}

function seconds(ms: number | undefined): number | undefined {
  return ms === undefined ? undefined : ms / 1_000;
}

/** Keeps a tile's value and delta at the precision its format shows. */
function round(value: number, format: CanvasMetricBlock["format"], digits?: number): number {
  const places = digits ?? (format === "percent" ? 3 : format === "duration" ? 2 : 1);
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}
