/**
 * OpenCode's own usage history, read from the databases OpenCode keeps.
 *
 * OpenCode 2 writes each response as a `session_message` row whose `data`
 * holds `tokens` (`input`, `output`, `reasoning`, `cache.read`,
 * `cache.write`), `cost` in US dollars, `model` (`id`, `providerID`) and
 * `time.created`; a `compaction` row carries the same fields. Older releases
 * keep a `message` table with the same `data` (`modelID` and `providerID` as
 * plain fields), and older still one JSON file per message under
 * `storage/message`. Checked against a real OpenCode 2 database, 2026-12.
 *
 * Every database is opened read-only with a short busy wait, so a running
 * OpenCode is never blocked, and only the message tables are read. A fork
 * copies a session's messages under new ids with the same data, so a
 * message's identity is its creation time, model and counts, never its id.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import {
  decodeLocalUsageHistoryCoverage,
  type LocalUsageHistoryRecord,
  type LocalUsageHistoryRequest,
  type ProviderFailure,
  type UtcTimestamp,
} from "@octant/contracts";
import type { ProviderLocalUsageHistorySource } from "@octant/provider-sdk";
import { openReadOnlySqlite } from "../persistence/sqlitePort";
import { stableUsageId } from "./localUsageHistoryReader";

/** Bounds one read; a larger history reads as partial, never as zero. */
const MAX_ROWS_PER_TABLE = 100_000;
const MAX_MESSAGE_FILES = 20_000;

/** OpenCode's data folder, as OpenCode resolves it from the XDG base directories. */
export function openCodeDataDirectory(environment: NodeJS.ProcessEnv = process.env): string {
  const dataHome = environment.XDG_DATA_HOME;
  return join(
    dataHome !== undefined && dataHome.length > 0 ? dataHome : join(homedir(), ".local", "share"),
    "opencode",
  );
}

/** OpenCode's default database first, then each release channel's in name order. */
export function openCodeDatabaseNames(names: ReadonlyArray<string>): ReadonlyArray<string> {
  const channels = names
    .filter((name) => name.startsWith("opencode-") && name.endsWith(".db"))
    .sort();
  return [...(names.includes("opencode.db") ? ["opencode.db"] : []), ...channels];
}

export interface OpenCodeUsageHistoryOptions {
  readonly dataDirectory: string;
  /** Runs one read-only query; tests pass a failing one to stand for a locked database. */
  readonly readDatabase?: (path: string, sql: string) => ReadonlyArray<unknown>;
}

function readOnlyRows(path: string, sql: string): ReadonlyArray<unknown> {
  const database = openReadOnlySqlite(path);
  try {
    database.exec("PRAGMA busy_timeout = 100");
    return database.all(sql);
  } finally {
    database.close();
  }
}

const TABLES_SQL =
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session_message', 'message')";

function rowsSql(table: "session_message" | "message", from: number, to: number): string {
  const kind =
    table === "session_message"
      ? "type IN ('assistant', 'compaction')"
      : "json_extract(data, '$.role') = 'assistant'";
  return `SELECT session_id AS sessionId, time_created AS timeCreated,
    json_extract(data, '$.tokens') AS tokens, json_extract(data, '$.cost') AS cost,
    json_extract(data, '$.model') AS model, json_extract(data, '$.modelID') AS modelID,
    json_extract(data, '$.providerID') AS providerID,
    json_extract(data, '$.time.created') AS created
    FROM ${table} WHERE ${kind} AND time_created >= ${from} AND time_created <= ${to}
    ORDER BY time_created DESC LIMIT ${MAX_ROWS_PER_TABLE + 1}`;
}

export function createOpenCodeLocalUsageHistorySource(
  options: OpenCodeUsageHistoryOptions,
): ProviderLocalUsageHistorySource {
  return {
    sourceKind: "opencode",
    read: (request: LocalUsageHistoryRequest) =>
      Effect.try({
        try: () => readOpenCodeUsage(options, request),
        catch: (): ProviderFailure => ({
          category: "provider-failed",
          message: "OpenCode local usage history could not be read.",
        }),
      }),
  };
}

function readOpenCodeUsage(
  options: OpenCodeUsageHistoryOptions,
  request: LocalUsageHistoryRequest,
) {
  const readDatabase = options.readDatabase ?? readOnlyRows;
  const sourceInstallationId = stableUsageId("opencode", options.dataDirectory);
  const from = Date.parse(String(request.from));
  const to = Date.parse(String(request.to));
  const records: LocalUsageHistoryRecord[] = [];
  const seen = new Set<string>();
  let scanned = 0;
  let omitted = 0;
  let failed = false;
  let truncated = false;
  const accept = (row: OpenCodeUsageRow) => {
    // A response that ended in an error before any tokens has nothing to count.
    if (row.tokens === null || row.tokens === undefined) return;
    const parsed = openCodeRecord(row, sourceInstallationId);
    if (parsed === undefined) {
      omitted += 1;
      return;
    }
    const observedAt = Date.parse(String(parsed.observedAt));
    if (observedAt < from || observedAt > to || seen.has(parsed.sourceEventId)) return;
    seen.add(parsed.sourceEventId);
    records.push(parsed);
  };

  let names: ReadonlyArray<string> = [];
  try {
    names = readdirSync(options.dataDirectory);
  } catch {
    names = [];
  }
  for (const name of openCodeDatabaseNames(names)) {
    const path = join(options.dataDirectory, name);
    scanned += 1;
    try {
      const tables = readDatabase(path, TABLES_SQL).flatMap((row) => {
        const table = record(row)?.name;
        return table === "session_message"
          ? (["session_message"] as const)
          : table === "message"
            ? (["message"] as const)
            : [];
      });
      for (const table of tables) {
        const rows = readDatabase(path, rowsSql(table, from, to));
        if (rows.length > MAX_ROWS_PER_TABLE) truncated = true;
        for (const row of rows.slice(0, MAX_ROWS_PER_TABLE)) accept(openCodeRow(record(row)));
      }
    } catch {
      // A locked or unreadable database: the others still count.
      failed = true;
    }
  }

  const messageFolder = join(options.dataDirectory, "storage", "message");
  let sessions: ReadonlyArray<string> = [];
  try {
    sessions = readdirSync(messageFolder);
  } catch {
    sessions = [];
  }
  let files = 0;
  for (const session of sessions) {
    if (truncated) break;
    let messages: ReadonlyArray<string>;
    try {
      messages = readdirSync(join(messageFolder, session)).filter((file) => file.endsWith(".json"));
    } catch {
      failed = true;
      continue;
    }
    for (const file of messages) {
      if (files >= MAX_MESSAGE_FILES) {
        truncated = true;
        break;
      }
      files += 1;
      scanned += 1;
      const path = join(messageFolder, session, file);
      try {
        const stat = statSync(path);
        if (stat.mtimeMs < from) continue;
        const data = record(JSON.parse(readFileSync(path, "utf8")) as unknown);
        if (data?.role !== "assistant") continue;
        const time = record(data.time);
        accept({
          sessionId: data.sessionID ?? session,
          timeCreated: time?.created,
          tokens: data.tokens,
          cost: data.cost,
          model: data.model,
          modelID: data.modelID,
          providerID: data.providerID,
          created: time?.created,
        });
      } catch {
        omitted += 1;
      }
    }
  }

  const range = records.reduce<{ from?: string; to?: string }>(
    (current, entry) => ({
      from:
        current.from === undefined || entry.observedAt < current.from
          ? entry.observedAt
          : current.from,
      to: current.to === undefined || entry.observedAt > current.to ? entry.observedAt : current.to,
    }),
    {},
  );
  const status =
    scanned === 0 ? "unavailable" : failed || omitted > 0 || truncated ? "partial" : "ready";
  return {
    records,
    coverage: decodeLocalUsageHistoryCoverage({
      sourceKind: "opencode",
      sourceInstallationId,
      status,
      scannedFileCount: scanned,
      acceptedRecordCount: records.length,
      omittedRecordCount: omitted + (failed ? 1 : 0),
      ...(range.from === undefined ? {} : { coveredFrom: range.from }),
      ...(range.to === undefined ? {} : { coveredTo: range.to }),
      truncated,
      hasMore: false,
      detail:
        status === "unavailable"
          ? "The provider history directory is unavailable."
          : status === "partial"
            ? "Some OpenCode usage could not be read."
            : "OpenCode usage was read.",
    }),
  };
}

interface OpenCodeUsageRow {
  readonly sessionId: unknown;
  readonly timeCreated: unknown;
  readonly tokens: unknown;
  readonly cost: unknown;
  readonly model: unknown;
  readonly modelID: unknown;
  readonly providerID: unknown;
  readonly created: unknown;
}

function openCodeRow(row: Record<string, unknown> | undefined): OpenCodeUsageRow {
  return {
    sessionId: row?.sessionId,
    timeCreated: row?.timeCreated,
    tokens: jsonValue(row?.tokens),
    cost: row?.cost,
    model: jsonValue(row?.model),
    modelID: row?.modelID,
    providerID: row?.providerID,
    created: row?.created,
  };
}

function openCodeRecord(
  row: OpenCodeUsageRow,
  sourceInstallationId: string,
): LocalUsageHistoryRecord | undefined {
  const tokens = record(row.tokens);
  const cache = record(tokens?.cache);
  const input = nonNegativeInt(tokens?.input);
  const output = nonNegativeInt(tokens?.output);
  const reasoning = nonNegativeInt(tokens?.reasoning) ?? 0;
  const cacheRead = nonNegativeInt(cache?.read);
  const cacheWrite = nonNegativeInt(cache?.write);
  const model = record(row.model);
  const modelId = text(model?.id) ?? text(row.modelID) ?? text(row.model);
  const providerId = text(model?.providerID) ?? text(row.providerID) ?? "";
  const created = milliseconds(row.created) ?? milliseconds(row.timeCreated);
  const sessionId = text(row.sessionId);
  if (
    input === undefined ||
    output === undefined ||
    modelId === undefined ||
    created === undefined ||
    sessionId === undefined
  )
    return undefined;
  const inputTokens = input + (cacheRead ?? 0) + (cacheWrite ?? 0);
  const outputTokens = output + reasoning;
  if (!Number.isSafeInteger(inputTokens) || !Number.isSafeInteger(outputTokens)) return undefined;
  const observedAt = new Date(created).toISOString() as UtcTimestamp;
  const costUsd = nonNegativeNumber(row.cost);
  return {
    sourceKind: "opencode",
    sourceInstallationId,
    sourceSessionId: sessionId,
    sourceEventId: stableUsageId(
      "opencode",
      observedAt,
      modelId,
      providerId,
      String(input),
      String(output),
      String(reasoning),
      String(cacheRead ?? ""),
      String(cacheWrite ?? ""),
    ),
    providerKey: "opencode",
    modelId,
    observedAt,
    inputTokens,
    uncachedInputTokens: input,
    ...(cacheRead === undefined ? {} : { cacheReadInputTokens: cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWriteInputTokens: cacheWrite }),
    outputTokens,
    reasoningTokens: reasoning,
    ...(costUsd === undefined
      ? {}
      : {
          cost: { amount: costUsd, currency: "USD" as const, kind: "provider-recorded" as const },
        }),
  };
}

function jsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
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

function milliseconds(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
