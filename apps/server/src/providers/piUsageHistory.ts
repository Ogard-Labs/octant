/**
 * Pi and Oh My Pi usage history, read from their respective session files.
 *
 * Pi stores each response as a `message` entry whose assistant message names
 * its `model` and carries `usage` (`input`, `output`, `cacheRead`,
 * `cacheWrite`, `cost.total`), and model work outside the conversation as a
 * `usage` entry with the same fields. Oh My Pi calls the latter `model_usage`.
 *
 * The person's sessions and Octant's managed Pi homes are read together.
 * Adopting a session, a Code fork and a rewind each copy entries into a new
 * file under a new header id, so an entry's identity comes from its own `id`,
 * timestamp, model and counts, and the source keeps the first copy it reads.
 */
import { Effect } from "effect";
import type {
  LocalUsageHistoryRecord,
  LocalUsageHistoryRequest,
  ProviderFailure,
  UtcTimestamp,
} from "@octant/contracts";
import type { ProviderLocalUsageHistorySource } from "@octant/provider-sdk";
import {
  readLocalUsageHistory,
  stableUsageId,
  type LocalUsageHistoryReaderOptions,
  type LocalUsageHistoryLineParser,
} from "./localUsageHistoryReader";
import { mergeLocalUsageHistoryReads } from "./localUsageHistoryMerge";

type PiSource = "pi" | "oh-my-pi";

export function createPiLocalUsageHistorySource(
  options: Omit<LocalUsageHistoryReaderOptions, "sourceKind" | "providerKey" | "root"> & {
    readonly driverKind?: PiSource;
    readonly roots: ReadonlyArray<string>;
  },
): ProviderLocalUsageHistorySource {
  const { roots, driverKind: sourceKind = "pi", ...readerOptions } = options;
  // One installation per runtime across all roots, so forks and adoptions count once.
  const installationId = stableUsageId(sourceKind, "local-installation");
  const parse: LocalUsageHistoryLineParser = (input) =>
    parsePiLine(input, sourceKind, installationId);
  return {
    sourceKind,
    read: (request: LocalUsageHistoryRequest) =>
      Effect.tryPromise({
        try: async (effectSignal) => {
          const reads = [];
          for (const root of roots) {
            reads.push(
              await readLocalUsageHistory(
                { ...readerOptions, root, sourceKind, providerKey: sourceKind },
                request,
                parse,
                effectSignal,
              ),
            );
          }
          return mergeLocalUsageHistoryReads(sourceKind, installationId, reads);
        },
        catch: (): ProviderFailure => ({
          category: "provider-failed",
          message:
            sourceKind === "pi"
              ? "Pi local usage history could not be read."
              : "Oh My Pi local usage history could not be read.",
        }),
      }),
  };
}

function parsePiLine(
  input: {
    readonly line: string;
    readonly sourceSessionIdHint: string;
  },
  sourceKind: PiSource,
  installationId: string,
): LocalUsageHistoryRecord | undefined {
  const entry = record(parseJson(input.line));
  if (entry === undefined) return undefined;
  let holder: Record<string, unknown> | undefined;
  if (entry.type === "message") {
    const message = record(entry.message);
    if (message?.role !== "assistant") return undefined;
    holder = message;
  } else if (entry.type === (sourceKind === "pi" ? "usage" : "model_usage")) {
    holder = entry;
  } else {
    return undefined;
  }
  // An aborted response can end without usage; there is nothing to count.
  if (holder.usage === undefined) return undefined;
  const usage = record(holder.usage);
  const uncachedInputTokens = nonNegativeInt(usage?.input);
  const outputTokens = nonNegativeInt(usage?.output);
  const cacheReadInputTokens = nonNegativeInt(usage?.cacheRead);
  const cacheWriteInputTokens = nonNegativeInt(usage?.cacheWrite);
  const modelId = text(holder.model);
  const observedAt =
    timestamp(entry.timestamp) ?? millisecondsTimestamp(record(entry.message)?.timestamp);
  // Thrown, so the reader counts the entry as omitted and coverage turns partial.
  if (
    usage === undefined ||
    uncachedInputTokens === undefined ||
    outputTokens === undefined ||
    modelId === undefined ||
    observedAt === undefined
  )
    throw new Error("malformed Pi usage entry");
  const inputTokens =
    uncachedInputTokens + (cacheReadInputTokens ?? 0) + (cacheWriteInputTokens ?? 0);
  if (!Number.isSafeInteger(inputTokens)) throw new Error("malformed Pi usage entry");
  const costUsd = nonNegativeNumber(record(usage.cost)?.total);
  return {
    sourceKind,
    sourceInstallationId: installationId,
    sourceSessionId: piSessionId(input.sourceSessionIdHint),
    sourceEventId: stableUsageId(
      sourceKind,
      text(entry.id) ?? "",
      observedAt,
      modelId,
      String(uncachedInputTokens),
      String(outputTokens),
      String(cacheReadInputTokens ?? ""),
      String(cacheWriteInputTokens ?? ""),
    ),
    providerKey: sourceKind,
    modelId,
    observedAt,
    inputTokens,
    uncachedInputTokens,
    ...(cacheReadInputTokens === undefined ? {} : { cacheReadInputTokens }),
    ...(cacheWriteInputTokens === undefined ? {} : { cacheWriteInputTokens }),
    outputTokens,
    ...(costUsd === undefined
      ? {}
      : {
          cost: { amount: costUsd, currency: "USD" as const, kind: "provider-recorded" as const },
        }),
  };
}

/** Pi names a person's session file `<timestamp>_<id>`; Octant's own files are `<id>`. */
function piSessionId(hint: string): string {
  const separator = hint.indexOf("_");
  const id = separator === -1 ? hint : hint.slice(separator + 1);
  return (id.length > 0 ? id : hint).slice(0, 512);
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim().slice(0, 255)
    : undefined;
}

function timestamp(value: unknown): UtcTimestamp | undefined {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return undefined;
  return new Date(value).toISOString() as UtcTimestamp;
}

function millisecondsTimestamp(value: unknown): UtcTimestamp | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? (new Date(value).toISOString() as UtcTimestamp)
    : undefined;
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
