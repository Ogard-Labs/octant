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
 * OpenCode is never blocked, and only the message tables are read. Rows come
 * in chunks along OpenCode's `time_created` index, newest first, and the read
 * yields to the event loop between chunks, so a large history never holds up
 * the host's other requests. A message file is read only when it is a
 * regular file inside the message folder (never through a link) and no
 * larger than 1 MiB. A fork
 * copies a session's messages under new ids with the same data, so a
 * message's identity is its creation time, model and counts, never its id.
 */
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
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
/** One synchronous query reads at most this many rows before the read yields. */
const ROWS_PER_CHUNK = 1_000;
/** A message file is a few kilobytes; anything past this is not one. */
const MAX_MESSAGE_FILE_BYTES = 1024 * 1024;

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

const TABLES_SQL =
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session_message', 'message')";

interface RowsCursor {
  readonly timeCreated: number;
  readonly rowId: number;
}

function rowsSql(
  table: "session_message" | "message",
  from: number,
  to: number,
  after: RowsCursor | undefined,
): string {
  const kind =
    table === "session_message"
      ? "type IN ('assistant', 'compaction')"
      : "json_extract(data, '$.role') = 'assistant'";
  // Every interpolated value is a number the host computed, never text.
  const resume =
    after === undefined
      ? ""
      : ` AND (time_created < ${after.timeCreated} OR (time_created = ${after.timeCreated} AND rowid < ${after.rowId}))`;
  return `SELECT rowid AS rowId, session_id AS sessionId, time_created AS timeCreated,
    json_extract(data, '$.tokens') AS tokens, json_extract(data, '$.cost') AS cost,
    json_extract(data, '$.model') AS model, json_extract(data, '$.modelID') AS modelID,
    json_extract(data, '$.providerID') AS providerID,
    json_extract(data, '$.time.created') AS created
    FROM ${table} WHERE ${kind} AND time_created >= ${from} AND time_created <= ${to}${resume}
    ORDER BY time_created DESC, rowid DESC LIMIT ${ROWS_PER_CHUNK}`;
}

export function createOpenCodeLocalUsageHistorySource(
  options: OpenCodeUsageHistoryOptions,
): ProviderLocalUsageHistorySource {
  return {
    sourceKind: "opencode",
    read: (request: LocalUsageHistoryRequest) =>
      Effect.tryPromise({
        try: () => readOpenCodeUsage(options, request),
        catch: (): ProviderFailure => ({
          category: "provider-failed",
          message: "OpenCode local usage history could not be read.",
        }),
      }),
  };
}

async function readOpenCodeUsage(
  options: OpenCodeUsageHistoryOptions,
  request: LocalUsageHistoryRequest,
) {
  const customReadDatabase = options.readDatabase;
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
    names = await readdir(options.dataDirectory);
  } catch {
    names = [];
  }
  for (const name of openCodeDatabaseNames(names)) {
    const path = join(options.dataDirectory, name);
    scanned += 1;
    let openedDatabase: ReturnType<typeof openReadOnlySqlite> | undefined;
    try {
      let queryRows: (sql: string) => ReadonlyArray<unknown>;
      if (customReadDatabase !== undefined) {
        queryRows = (sql) => customReadDatabase(path, sql);
      } else {
        openedDatabase = openReadOnlySqlite(path);
        openedDatabase.exec("PRAGMA busy_timeout = 100");
        const db = openedDatabase;
        queryRows = (sql) => db.all(sql);
      }
      const tables = queryRows(TABLES_SQL).flatMap((row) => {
        const table = record(row)?.name;
        return table === "session_message"
          ? (["session_message"] as const)
          : table === "message"
            ? (["message"] as const)
            : [];
      });
      for (const table of tables) {
        let read = 0;
        // Each table has its own cap; an earlier table that hit it must not cut this one short.
        let tableTruncated = false;
        let after: RowsCursor | undefined;
        for (;;) {
          const rows = queryRows(rowsSql(table, from, to, after));
          for (const row of rows) {
            if (read >= MAX_ROWS_PER_TABLE) {
              tableTruncated = true;
              truncated = true;
              break;
            }
            read += 1;
            accept(openCodeRow(record(row)));
          }
          const last = record(rows.at(-1));
          const timeCreated = last?.timeCreated;
          const rowId = last?.rowId;
          if (
            tableTruncated ||
            rows.length < ROWS_PER_CHUNK ||
            typeof timeCreated !== "number" ||
            typeof rowId !== "number"
          )
            break;
          after = { timeCreated, rowId };
          await yieldToEventLoop();
        }
      }
    } catch {
      // A locked or unreadable database: the others still count.
      failed = true;
    } finally {
      openedDatabase?.close();
    }
  }

  const messageFolder = join(options.dataDirectory, "storage", "message");
  let folderRoot: string | undefined;
  let sessions: ReadonlyArray<string> = [];
  try {
    folderRoot = await realpath(messageFolder);
    sessions = await readdir(folderRoot);
  } catch {
    sessions = [];
  }
  let files = 0;
  for (const session of sessions) {
    if (truncated || folderRoot === undefined) break;
    const sessionFolder = join(folderRoot, session);
    let messages: ReadonlyArray<string>;
    try {
      // A link out of the folder is never followed.
      if (!(await lstat(sessionFolder)).isDirectory()) continue;
      messages = (await readdir(sessionFolder)).filter((file) => file.endsWith(".json"));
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
      const data = await readMessageFile(folderRoot, join(sessionFolder, file), from);
      if (data === "skip") continue;
      if (data === undefined) {
        omitted += 1;
        continue;
      }
      if (data.role !== "assistant") continue;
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

/**
 * One message file's JSON, or "skip" for a file older than the range or not a
 * plain file, or undefined when it cannot be read as a message.
 */
async function readMessageFile(
  root: string,
  path: string,
  from: number,
): Promise<Record<string, unknown> | "skip" | undefined> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const entry = await lstat(path);
    if (!entry.isFile()) return "skip";
    if (entry.mtimeMs < from) return "skip";
    const resolved = await realpath(path);
    const inside = relative(root, resolved);
    if (inside.startsWith("..") || inside.startsWith(sep)) return undefined;
    handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_MESSAGE_FILE_BYTES) return undefined;
    const text = await handle.readFile({ encoding: "utf8" });
    return record(JSON.parse(text) as unknown);
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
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
