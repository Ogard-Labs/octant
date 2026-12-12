/**
 * Starting an Octant thread from one of the person's own OpenCode sessions,
 * and forking an Octant OpenCode session with OpenCode's own fork.
 *
 * OpenCode keeps every session in its own store, which a launch shares with
 * the person's own use (its data folder is the person's), so the sessions it
 * lists for a folder are the person's and Octant's alike. A server is started
 * for the folder outside any thread to list them (the readiness check's
 * launch, held as its own lease per folder).
 *
 * Which OpenCode sessions an Octant thread holds is the host's own journal:
 * every session an Octant thread starts, takes up or forks is recorded there
 * with its resume cursor, the adoption in one unit with the outside-content
 * mark. `heldSessions` reads that record through the provider SDK's
 * `ProviderSessionOwnership` port, for every OpenCode account, since they
 * share one session store. A session it names is never offered
 * and never taken up a second time, so two threads never drive one session.
 * Between the driver's claim and the host's record, the claim is held here.
 */
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ProviderFailure, ProviderInstanceId, ProviderResumeCursor } from "@octant/contracts";
import type {
  ProviderDriver,
  ProviderNativeSession,
  ProviderNativeSessionHistory,
  ProviderNativeSessionMessage,
  ProviderSessionForkRequest,
} from "@octant/provider-sdk/driver";
import { Effect } from "effect";
import { openReadOnlySqlite } from "../persistence/sqlitePort";
import type { OpenCodeClientPort } from "./openCodeDriver";
import { openCodeDatabaseNames } from "./openCodeUsageHistory";
import { providerResumeBinding } from "./resumeBinding";
import { nativeSessionsPage } from "./nativeSessionPaging";

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const MAX_LOCAL_HISTORY_MESSAGES = 500;
const MAX_LOCAL_PARTS_PER_READ = 4_000;
const MAX_LOCAL_MESSAGE_FILE_BYTES = 1024 * 1024;
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

/** Runs `use` against a server for the folder, started outside any thread. */
export type OpenCodeSessionClient = <A>(
  projectRoot: string,
  use: (client: OpenCodeClientPort) => Promise<A>,
) => Promise<A>;

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

function normalizedRoot(root: string): boolean {
  return isAbsolute(root) && resolve(root) === root;
}

function inFolder(directory: string, projectRoot: string): boolean {
  return isAbsolute(directory) && resolve(directory) === projectRoot;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function normalizeRole(value: unknown): "user" | "assistant" | undefined {
  return value === "user" || value === "assistant" ? value : undefined;
}

function normalizedPartsFromValue(value: unknown): ReadonlyArray<unknown> {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.length > 0) return [{ type: "text", text: value }];
  return [];
}

/**
 * Normalizes a message record from OpenCode 2's HTTP API or local store into
 * `{ role, parts }` for {@link openCodeSessionMessages}. Handles direct
 * `{ role | type, parts | content | text }`, wrapped `{ info, parts }`, and
 * SQLite `{ data }` payloads without throwing on unrecognized shapes.
 */
export function adaptOpenCodeSessionMessage(
  raw: unknown,
  externalParts: ReadonlyArray<unknown> = [],
): { readonly role: "user" | "assistant"; readonly parts: ReadonlyArray<unknown> } | undefined {
  const record = asRecord(raw);
  if (record === undefined) return undefined;
  const info = asRecord(record.info);
  const data = asRecord(record.data);
  const role =
    normalizeRole(record.role) ??
    normalizeRole(record.type) ??
    normalizeRole(info?.role) ??
    normalizeRole(info?.type) ??
    normalizeRole(data?.role) ??
    normalizeRole(data?.type);
  if (role === undefined) return undefined;
  const parts: unknown[] = [
    ...externalParts,
    ...normalizedPartsFromValue(record.parts),
    ...(record.parts === undefined ? normalizedPartsFromValue(record.content) : []),
    ...(record.parts === undefined && record.content === undefined
      ? normalizedPartsFromValue(record.text)
      : []),
    ...(data === undefined
      ? []
      : [
          ...normalizedPartsFromValue(data.parts),
          ...(data.parts === undefined ? normalizedPartsFromValue(data.content) : []),
          ...(data.parts === undefined && data.content === undefined
            ? normalizedPartsFromValue(data.text)
            : []),
        ]),
  ];
  return { role, parts };
}

/**
 * OpenCode's messages as imported messages: the text parts of each user and
 * assistant message, with an assistant's `tool` parts named. Synthetic and
 * ignored text, reasoning, files and step markers are left out.
 */
export function openCodeSessionMessages(
  messages: ReadonlyArray<{ readonly role: string; readonly parts: ReadonlyArray<unknown> }>,
): ReadonlyArray<ProviderNativeSessionMessage> {
  return messages.flatMap((message) => {
    if (message.role !== "user" && message.role !== "assistant") return [];
    const texts: string[] = [];
    const tools: string[] = [];
    for (const candidate of message.parts) {
      if (typeof candidate !== "object" || candidate === null) continue;
      const part = candidate as Readonly<Record<string, unknown>>;
      if (
        part.type === "text" &&
        typeof part.text === "string" &&
        part.synthetic !== true &&
        part.ignored !== true
      ) {
        texts.push(part.text);
      } else if (message.role === "assistant") {
        const toolName =
          part.type === "tool"
            ? (nonEmptyString(part.tool) ?? nonEmptyString(part.name))
            : part.type === "tool-invocation" || part.type === "tool_use"
              ? (nonEmptyString(part.toolName) ??
                nonEmptyString(part.tool) ??
                nonEmptyString(part.name))
              : undefined;
        if (toolName !== undefined) tools.push(toolName);
      }
    }
    if (texts.length === 0 && tools.length === 0) return [];
    return [
      {
        role: message.role === "user" ? ("person" as const) : ("agent" as const),
        text: texts.join("\n"),
        ...(tools.length === 0 ? {} : { tools }),
      },
    ];
  });
}

function parseJsonObject(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof value !== "string") return asRecord(value);
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return undefined;
  }
}

async function readBoundedJsonFile(
  rootRealPath: string,
  filePath: string,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  try {
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_LOCAL_MESSAGE_FILE_BYTES) {
      return undefined;
    }
    const resolved = await realpath(filePath);
    const rel = relative(rootRealPath, resolved);
    if (rel === "" || rel.startsWith("..") || rel.includes(`..${sep}`) || isAbsolute(rel)) {
      return undefined;
    }
    const handle = await open(resolved, constants.O_RDONLY | NO_FOLLOW);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > MAX_LOCAL_MESSAGE_FILE_BYTES) return undefined;
      const buffer = Buffer.alloc(info.size);
      const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
      return parseJsonObject(buffer.subarray(0, bytesRead).toString("utf8"));
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

function tableColumns(
  db: ReturnType<typeof openReadOnlySqlite>,
  tableName: string,
): ReadonlySet<string> {
  const rows = db.all(`PRAGMA table_info(${tableName})`);
  const columns = new Set<string>();
  for (const row of rows) {
    const name = nonEmptyString(asRecord(row)?.name);
    if (name !== undefined) columns.add(name);
  }
  return columns;
}

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function readPartsFromSqlite(
  db: ReturnType<typeof openReadOnlySqlite>,
  tables: ReadonlySet<string>,
  sessionId: string,
  messageIds: ReadonlySet<string>,
): ReadonlyMap<string, ReadonlyArray<unknown>> {
  const partTable = tables.has("session_part")
    ? "session_part"
    : tables.has("part")
      ? "part"
      : undefined;
  if (partTable === undefined || messageIds.size === 0) return new Map();
  const columns = tableColumns(db, partTable);
  if (!columns.has("message_id") || !columns.has("data")) return new Map();
  const orderBy = columns.has("time_created")
    ? "ORDER BY time_created ASC, rowid ASC"
    : "ORDER BY rowid ASC";
  // Restrict to the selected newest message IDs before applying LIMIT so a
  // long session with >4,000 older parts never crowds out recent messages.
  const messageFilter = `message_id IN (${[...messageIds].map(sqlLiteral).join(", ")})`;
  const whereClause = columns.has("session_id")
    ? `session_id = ${sqlLiteral(sessionId)} AND ${messageFilter}`
    : messageFilter;
  const rows = db.all(
    `SELECT message_id AS messageId, data FROM ${partTable} WHERE ${whereClause} ${orderBy} LIMIT ${MAX_LOCAL_PARTS_PER_READ}`,
  );
  const grouped = new Map<string, unknown[]>();
  for (const row of rows) {
    const rec = asRecord(row);
    const messageId = nonEmptyString(rec?.messageId);
    if (messageId === undefined || !messageIds.has(messageId)) continue;
    const part = parseJsonObject(rec?.data);
    if (part === undefined) continue;
    const list = grouped.get(messageId) ?? [];
    list.push(part);
    grouped.set(messageId, list);
  }
  return grouped;
}

function readSessionFromSqlite(
  dbPath: string,
  projectRoot: string,
  sessionId: string,
): ProviderNativeSessionHistory | undefined {
  let db: ReturnType<typeof openReadOnlySqlite> | undefined;
  try {
    db = openReadOnlySqlite(dbPath);
    db.exec("PRAGMA busy_timeout = 100");
    const tables = new Set<string>();
    for (const row of db.all("SELECT name FROM sqlite_master WHERE type = 'table'")) {
      const name = nonEmptyString(asRecord(row)?.name);
      if (name !== undefined) tables.add(name);
    }
    if (tables.has("session")) {
      const sessionColumns = tableColumns(db, "session");
      if (sessionColumns.has("id") && sessionColumns.has("directory")) {
        const sessionRow = asRecord(
          db.all(
            `SELECT id, directory FROM session WHERE id = ${sqlLiteral(sessionId)} LIMIT 1`,
          )[0],
        );
        if (sessionRow !== undefined) {
          const dir = nonEmptyString(sessionRow.directory);
          if (dir === undefined || !inFolder(dir, projectRoot)) return undefined;
        }
      }
    }
    const messageTable = tables.has("session_message")
      ? "session_message"
      : tables.has("message")
        ? "message"
        : undefined;
    if (messageTable === undefined) return undefined;
    const columns = tableColumns(db, messageTable);
    if (!columns.has("session_id") || !columns.has("data")) return undefined;
    const idSelect = columns.has("id") ? "id" : "CAST(rowid AS TEXT) AS id";
    const typeSelect = columns.has("type") ? ", type" : "";
    const orderBy = columns.has("time_created")
      ? "ORDER BY time_created DESC, rowid DESC"
      : "ORDER BY rowid DESC";
    const rows = db.all(
      `SELECT ${idSelect}${typeSelect}, data FROM ${messageTable} WHERE session_id = ${sqlLiteral(sessionId)} ${orderBy} LIMIT ${MAX_LOCAL_HISTORY_MESSAGES + 1}`,
    );
    if (rows.length === 0) return undefined;
    const hasMore = rows.length > MAX_LOCAL_HISTORY_MESSAGES;
    const newestFirst = hasMore ? rows.slice(0, MAX_LOCAL_HISTORY_MESSAGES) : rows;
    const chronological = [...newestFirst].reverse();
    const messageIds = new Set<string>();
    for (const row of chronological) {
      const id = nonEmptyString(asRecord(row)?.id);
      if (id !== undefined) messageIds.add(id);
    }
    const partsByMessage = readPartsFromSqlite(db, tables, sessionId, messageIds);
    const adapted: Array<{
      readonly role: "user" | "assistant";
      readonly parts: ReadonlyArray<unknown>;
    }> = [];
    for (const row of chronological) {
      const rec = asRecord(row);
      if (rec === undefined) continue;
      const id = nonEmptyString(rec.id);
      const data = parseJsonObject(rec.data);
      const normalized = adaptOpenCodeSessionMessage(
        {
          ...data,
          ...(rec.type !== undefined && data?.type === undefined ? { type: rec.type } : {}),
        },
        id === undefined ? [] : (partsByMessage.get(id) ?? []),
      );
      if (normalized !== undefined) adapted.push(normalized);
    }
    const messages = openCodeSessionMessages(adapted);
    if (messages.length === 0) return undefined;
    let omitted = 0;
    if (hasMore) {
      const countRow = asRecord(
        db.all(
          `SELECT COUNT(*) AS total FROM ${messageTable} WHERE session_id = ${sqlLiteral(sessionId)}`,
        )[0],
      );
      const total = typeof countRow?.total === "number" ? countRow.total : 0;
      omitted = Math.max(1, total - chronological.length);
    }
    return {
      status: "read",
      messages,
      ...(omitted > 0 ? { omitted } : {}),
    };
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

async function readSessionFromStorageFiles(
  dataDirectory: string,
  sessionId: string,
): Promise<ProviderNativeSessionHistory | undefined> {
  const messageBase = join(dataDirectory, "storage", "message");
  let messageRoot: string;
  try {
    messageRoot = await realpath(messageBase);
  } catch {
    return undefined;
  }
  const sessionFolder = join(messageRoot, sessionId);
  let files: ReadonlyArray<string>;
  try {
    const stat = await lstat(sessionFolder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return undefined;
    files = (await readdir(sessionFolder)).filter((name) => name.endsWith(".json")).sort();
  } catch {
    return undefined;
  }
  if (files.length === 0) return undefined;
  const partBase = join(dataDirectory, "storage", "part");
  let partRoot: string | undefined;
  try {
    partRoot = await realpath(partBase);
  } catch {
    partRoot = undefined;
  }
  const records: Array<{
    readonly created: number;
    readonly id: string;
    readonly data: Readonly<Record<string, unknown>>;
  }> = [];
  for (const file of files.slice(-(MAX_LOCAL_HISTORY_MESSAGES * 2))) {
    const parsed = await readBoundedJsonFile(messageRoot, join(sessionFolder, file));
    if (parsed === undefined) continue;
    const id = nonEmptyString(parsed.id) ?? file.replace(/\.json$/u, "");
    const time = asRecord(parsed.time);
    const created = typeof time?.created === "number" ? time.created : 0;
    records.push({ created, id, data: parsed });
  }
  records.sort((left, right) => left.created - right.created || left.id.localeCompare(right.id));
  const omitted = Math.max(0, files.length - Math.min(records.length, MAX_LOCAL_HISTORY_MESSAGES));
  const kept = records.slice(-MAX_LOCAL_HISTORY_MESSAGES);
  const adapted: Array<{
    readonly role: "user" | "assistant";
    readonly parts: ReadonlyArray<unknown>;
  }> = [];
  for (const item of kept) {
    const externalParts: unknown[] = [];
    if (partRoot !== undefined && SESSION_ID.test(item.id)) {
      const partFolder = join(partRoot, item.id);
      try {
        const stat = await lstat(partFolder);
        if (stat.isDirectory() && !stat.isSymbolicLink()) {
          const partFiles = (await readdir(partFolder))
            .filter((name) => name.endsWith(".json"))
            .sort()
            .slice(0, 64);
          for (const partFile of partFiles) {
            const parsedPart = await readBoundedJsonFile(partRoot, join(partFolder, partFile));
            if (parsedPart !== undefined) externalParts.push(parsedPart);
          }
        }
      } catch {
        // Missing or unreadable part folder leaves inline text/content intact.
      }
    }
    const normalized = adaptOpenCodeSessionMessage(item.data, externalParts);
    if (normalized !== undefined) adapted.push(normalized);
  }
  const messages = openCodeSessionMessages(adapted);
  if (messages.length === 0) return undefined;
  return {
    status: "read",
    messages,
    ...(omitted > 0 ? { omitted } : {}),
  };
}

/**
 * Reads an OpenCode session's prior messages directly from OpenCode's local
 * data directory without mutating any file or database. Returns undefined
 * when the store is absent, unreadable, or holds no matching session.
 */
export async function readOpenCodeLocalSessionHistory(options: {
  readonly dataDirectory: string;
  readonly projectRoot: string;
  readonly sessionId: string;
}): Promise<ProviderNativeSessionHistory | undefined> {
  if (!SESSION_ID.test(options.sessionId) || !normalizedRoot(options.projectRoot)) return undefined;
  let names: ReadonlyArray<string> = [];
  try {
    names = await readdir(options.dataDirectory);
  } catch {
    return undefined;
  }
  for (const name of openCodeDatabaseNames(names)) {
    const found = readSessionFromSqlite(
      join(options.dataDirectory, name),
      options.projectRoot,
      options.sessionId,
    );
    if (found !== undefined) return found;
  }
  return readSessionFromStorageFiles(options.dataDirectory, options.sessionId);
}

/** Adoptions of one OpenCode session waiting their turn, so a check and its claim are one step. */
const adoptionsInFlight = new Map<string, Promise<unknown>>();

async function oneAtATime<A>(key: string, run: () => Promise<A>): Promise<A> {
  const before = adoptionsInFlight.get(key) ?? Promise.resolve();
  const mine = before.catch(() => undefined).then(run);
  adoptionsInFlight.set(key, mine);
  try {
    return await mine;
  } finally {
    if (adoptionsInFlight.get(key) === mine) adoptionsInFlight.delete(key);
  }
}

export function makeOpenCodeNativeSessions(options: {
  readonly instanceId: ProviderInstanceId;
  /** The OpenCode sessions the host's journal records an Octant thread holding. */
  readonly heldSessions: () => ReadonlySet<string>;
  readonly withClient: OpenCodeSessionClient;
  /** OpenCode's local data directory for read-only fallback history import. */
  readonly dataDirectory?: string;
}): NonNullable<ProviderDriver["nativeSessions"]> {
  // OpenCode session id -> the Octant session that claimed it, until the host
  // records the adoption or the driver gives the claim back.
  const claims = new Map<string, string>();
  // Only these sentences reach the person; anything else thrown on the way is
  // reduced to one generic sentence.
  const refusals = new WeakSet<ProviderFailure>();
  const refuse = (category: ProviderFailure["category"], message: string) => {
    const refusal = failure(category, message);
    refusals.add(refusal);
    return refusal;
  };
  const refusalOr = (error: unknown, fallback: ProviderFailure): ProviderFailure =>
    typeof error === "object" && error !== null && refusals.has(error as ProviderFailure)
      ? (error as ProviderFailure)
      : fallback;
  const wrongInstance = (instanceId: ProviderInstanceId) =>
    String(instanceId) !== String(options.instanceId);
  const held = (sessionId: string) =>
    claims.has(sessionId) || options.heldSessions().has(sessionId);
  return {
    list: ({ instanceId, projectRoot, before }) =>
      wrongInstance(instanceId)
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.tryPromise({
            try: async () => {
              if (!normalizedRoot(projectRoot))
                throw refuse("invalid-configuration", "This thread's folder is unavailable.");
              const listed = await options.withClient(projectRoot, async (client) => {
                if (client.listSessions === undefined)
                  throw refuse("unsupported", "This OpenCode does not list its sessions.");
                return client.listSessions();
              });
              const holds = options.heldSessions();
              const sessions: ProviderNativeSession[] = [];
              for (const session of listed.sessions) {
                // A subagent's or a fork's session belongs to the session it
                // came from, which is the one offered.
                if (
                  session.parentId !== undefined ||
                  !SESSION_ID.test(session.id) ||
                  !inFolder(session.directory, projectRoot) ||
                  claims.has(session.id) ||
                  holds.has(session.id)
                )
                  continue;
                const title = session.title?.trim();
                sessions.push({
                  nativeSessionId: session.id,
                  lastModified: Math.max(0, Math.trunc(session.updated)),
                  ...(title === undefined || title.length === 0
                    ? {}
                    : { title: Array.from(title).slice(0, 256).join("") }),
                });
              }
              return nativeSessionsPage(sessions, before, !listed.complete);
            },
            catch: (error) =>
              refusalOr(error, failure("unavailable", "OpenCode's sessions could not be read.")),
          }),
    adopt: (input) =>
      Effect.tryPromise({
        try: () =>
          oneAtATime(`${String(options.instanceId)}\u0000${input.nativeSessionId}`, async () => {
            if (wrongInstance(input.instanceId))
              throw refuse("invalid-configuration", "Provider instance does not match driver.");
            if (!SESSION_ID.test(input.nativeSessionId) || !normalizedRoot(input.projectRoot))
              throw refuse("stale-resume", "That OpenCode session is not one of this folder's.");
            if (held(input.nativeSessionId))
              throw refuse(
                "unavailable",
                "That OpenCode session already belongs to an Octant thread.",
              );
            const session = await options.withClient(input.projectRoot, (client) =>
              client.getSession(input.nativeSessionId).catch(() => undefined),
            );
            if (
              session === undefined ||
              session.id !== input.nativeSessionId ||
              !inFolder(session.directory, input.projectRoot)
            )
              throw refuse("stale-resume", "That OpenCode session is not one of this folder's.");
            // Read again: the journal may have recorded it while OpenCode answered.
            if (held(input.nativeSessionId))
              throw refuse(
                "unavailable",
                "That OpenCode session already belongs to an Octant thread.",
              );
            claims.set(input.nativeSessionId, String(input.sessionId));
            return {
              driverKind: "opencode",
              value: input.nativeSessionId,
              binding: providerResumeBinding({
                instanceId: options.instanceId,
                sessionId: input.sessionId,
                projectRoot: input.projectRoot,
                mode: input.mode,
                modelId: input.modelId,
              }),
            } satisfies ProviderResumeCursor;
          }),
        catch: (error) =>
          refusalOr(error, failure("unavailable", "The OpenCode session could not be taken up.")),
      }),
    history: (input) =>
      wrongInstance(input.instanceId)
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.tryPromise({
            try: async (): Promise<ProviderNativeSessionHistory> => {
              if (!SESSION_ID.test(input.nativeSessionId) || !normalizedRoot(input.projectRoot)) {
                return { status: "unsupported" };
              }
              let clientError: unknown;
              let clientSupported = false;
              try {
                const live = await options.withClient(input.projectRoot, async (client) => {
                  const sessionMessages = client.sessionMessages;
                  if (sessionMessages === undefined) return undefined;
                  clientSupported = true;
                  return sessionMessages(input.nativeSessionId);
                });
                if (live !== undefined) {
                  const messages = openCodeSessionMessages(live.messages);
                  if (messages.length > 0 || options.dataDirectory === undefined) {
                    return {
                      status: "read",
                      messages,
                      ...(live.omitted !== undefined && live.omitted > 0
                        ? { omitted: live.omitted }
                        : {}),
                    };
                  }
                }
              } catch (error) {
                clientError = error;
              }
              if (options.dataDirectory !== undefined) {
                const local = await readOpenCodeLocalSessionHistory({
                  dataDirectory: options.dataDirectory,
                  projectRoot: input.projectRoot,
                  sessionId: input.nativeSessionId,
                });
                if (local !== undefined) return local;
              }
              if (clientError !== undefined) throw clientError;
              return clientSupported ? { status: "read", messages: [] } : { status: "unsupported" };
            },
            catch: () =>
              failure("unavailable", "The OpenCode session's messages could not be read."),
          }),
    // Taken in turn with adoptions of the same session, so a release never
    // gives back a claim a later adoption made.
    release: (input) =>
      wrongInstance(input.instanceId)
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.promise(() =>
            oneAtATime(`${String(options.instanceId)}\u0000${input.nativeSessionId}`, async () => {
              if (claims.get(input.nativeSessionId) === String(input.sessionId))
                claims.delete(input.nativeSessionId);
            }),
          ),
  };
}

/**
 * A fork's or rewind's first session through OpenCode's own fork: a new
 * session holding the source's history through the turn's anchor (its last
 * assistant message), cut before the message that follows it, or the whole
 * history when the anchor is the newest. The source is not changed. Only a
 * session this instance opened for the same folder and mode is forked;
 * anything else, a runtime that cannot fork, or an anchor OpenCode no longer
 * holds is undefined, so the host hands the conversation over as text.
 */
export function forkOpenCodeSession(
  options: { readonly instanceId: ProviderInstanceId; readonly withClient: OpenCodeSessionClient },
  input: ProviderSessionForkRequest,
): Effect.Effect<ProviderResumeCursor | undefined, ProviderFailure> {
  const binding = input.source.binding;
  if (
    String(input.instanceId) !== String(options.instanceId) ||
    input.source.driverKind !== "opencode" ||
    binding === undefined ||
    String(binding.instanceId) !== String(options.instanceId) ||
    binding.projectRoot !== input.projectRoot ||
    binding.mode !== input.mode ||
    !normalizedRoot(input.projectRoot)
  )
    return Effect.succeed(undefined);
  return Effect.promise(() =>
    options
      .withClient(input.projectRoot, async (client) => {
        const messageAfter = client.messageAfter;
        const fork = client.forkSession;
        if (messageAfter === undefined || fork === undefined) return undefined;
        const after = await messageAfter(input.source.value, input.anchor);
        if (after.status === "missing") return undefined;
        const copied = await fork(input.source.value, after.next);
        if (copied.id === input.source.value) return undefined;
        const discard = async () => {
          await client.deleteSession(copied.id).catch(() => undefined);
          return undefined;
        };
        if (!inFolder(copied.directory, input.projectRoot)) return discard();
        // A whole-session fork ends at the anchor only while nothing follows
        // it. The source may have moved on between the read and the fork (its
        // own thread running a turn), so it is read again after the fork: a
        // message after the anchor now means the copy may hold it too, and
        // the copy is removed for the text handoff instead.
        if (after.next === undefined) {
          const again = await messageAfter(input.source.value, input.anchor).catch(() => undefined);
          if (again?.status !== "found" || again.next !== undefined) return discard();
        }
        return {
          driverKind: "opencode" as const,
          value: copied.id,
          binding: providerResumeBinding({
            instanceId: options.instanceId,
            sessionId: input.sessionId,
            projectRoot: input.projectRoot,
            mode: input.mode,
            modelId: input.modelId,
          }),
        };
      })
      .catch(() => undefined),
  );
}
