import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createHash } from "node:crypto";
import { decodeContextSubjectRef, type ThreadConnectorAppReceipt } from "@octant/contracts";
import { isDeletingOrPurgedSubject } from "./agentRunContentStore";
import type { SqliteConnection } from "./sqlitePort";
import {
  copyThreadConnectorAppNotes,
  purgeThreadConnectorAppNotes,
} from "./threadConnectorAppNoteStore";
import { THREAD_STREAM_BY_ROUTE } from "./threadIdentity";

/**
 * The interactive app a connector's tool named, kept beside its call so the
 * transcript can draw it under the tool row.
 *
 * A store rather than a projection, and never the journal: the step carries
 * only the page digest, the page and the call's input and result are thread
 * content a purge has to destroy, and a rebuild must not clear what no replay
 * can restore. A page is kept once per thread, however many calls draw it.
 */
export type ThreadConnectorAppMode = ThreadRoute;

export type ConnectorAppPermission = "camera" | "microphone" | "geolocation" | "clipboardWrite";

export interface ConnectorAppDomains {
  readonly connect: ReadonlyArray<string>;
  readonly resource: ReadonlyArray<string>;
  readonly frame: ReadonlyArray<string>;
}

/**
 * What one connector call brought back for its app, held in memory between
 * the call and the turn that keeps it. Never journaled.
 */
export interface ConnectorAppCapture {
  readonly pageDigest: string;
  readonly html: string;
  readonly extensionId: string;
  readonly componentId: string;
  readonly packageVersion: string;
  /** The package digest the call ran under; an app's own calls go only to that package. */
  readonly packageDigest?: string;
  readonly serverName: string;
  readonly toolName: string;
  readonly resourceUri: string;
  readonly domains: ConnectorAppDomains;
  readonly permissions: ReadonlyArray<ConnectorAppPermission>;
  readonly inputJson: string;
  readonly resultJson: string;
}

export type ConnectorAppPart = "input" | "result";

/** A connector app page is its own page kind, bounded apart from design imports. */
export const CONNECTOR_APP_PAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Over either bound the app is still kept and shown; only that part is left out. */
export const CONNECTOR_APP_INPUT_MAX_BYTES = 512 * 1024;
export const CONNECTOR_APP_RESULT_MAX_BYTES = 2 * 1024 * 1024;
/**
 * What one thread's apps hold together: each page once, plus every call's
 * kept input and result. Distinct pages and results would otherwise grow one
 * thread's store without limit; past it the oldest calls are dropped, as the
 * tool-call records drop theirs. Eight of the largest apps fit.
 */
export const CONNECTOR_APP_THREAD_MAX_BYTES = 64 * 1024 * 1024;

export interface StoredConnectorApp {
  readonly mode: ThreadConnectorAppMode;
  readonly threadId: string;
  readonly turnId: string;
  readonly toolCallId: string;
  readonly pageDigest: string;
  readonly html: string;
  /** `undefined` when the part was over its bound and left out. */
  readonly inputJson: string | undefined;
  readonly resultJson: string | undefined;
  readonly leftOut: ReadonlyArray<ConnectorAppPart>;
  readonly extensionId: string;
  readonly componentId: string;
  readonly packageVersion: string;
  /** Absent for an app kept before digests were stored; such an app asks for no call. */
  readonly packageDigest?: string;
  readonly serverName: string;
  readonly toolName: string;
  readonly resourceUri: string;
  readonly domains: ConnectorAppDomains;
  readonly permissions: ReadonlyArray<ConnectorAppPermission>;
}

export type ConnectorAppKeepOutcome =
  | { readonly status: "kept"; readonly receipt: ThreadConnectorAppReceipt }
  | { readonly status: "refused"; readonly reason: "thread-gone" | "too-large" | "empty" };

const encoder = new TextEncoder();

export function connectorAppPageDigest(html: string): string {
  return createHash("sha256").update(html, "utf8").digest("hex");
}

export function writeThreadConnectorApp(
  connection: SqliteConnection,
  input: {
    readonly mode: ThreadConnectorAppMode;
    readonly threadId: string;
    readonly turnId: string;
    readonly toolCallId: string;
    readonly app: ConnectorAppCapture;
    readonly recordedAt: string;
    /** Applied to the input and result before anything is stored, as records are. */
    readonly redact: (text: string) => string;
    /**
     * The call's input named a protected secret file, or could not be judged:
     * its result is left out whole, because redaction finds only secrets of a
     * known shape and a protected file's content may have none.
     */
    readonly withholdResult?: boolean;
    /** The thread's total; only tests pass a smaller one. */
    readonly threadMaxBytes?: number;
  },
): ConnectorAppKeepOutcome {
  const subject = decodeContextSubjectRef({
    aggregateType: THREAD_STREAM_BY_ROUTE[input.mode],
    aggregateId: input.threadId,
  });
  // A late call must not bring content back while a deletion runs or after a purge.
  if (isDeletingOrPurgedSubject(connection, subject)) {
    return { status: "refused", reason: "thread-gone" };
  }
  if (input.turnId.trim() === "" || input.toolCallId.trim() === "") {
    return { status: "refused", reason: "empty" };
  }
  const pageBytes = encoder.encode(input.app.html).byteLength;
  if (pageBytes > CONNECTOR_APP_PAGE_MAX_BYTES) return { status: "refused", reason: "too-large" };
  const pageDigest = connectorAppPageDigest(input.app.html);
  const inputJson = input.redact(input.app.inputJson);
  const resultJson = input.redact(input.app.resultJson);
  const keptInput =
    encoder.encode(inputJson).byteLength <= CONNECTOR_APP_INPUT_MAX_BYTES ? inputJson : null;
  const keptResult =
    input.withholdResult !== true &&
    encoder.encode(resultJson).byteLength <= CONNECTOR_APP_RESULT_MAX_BYTES
      ? resultJson
      : null;
  const leftOut: ConnectorAppPart[] = [];
  if (keptInput === null) leftOut.push("input");
  if (keptResult === null) leftOut.push("result");
  const storedBytes =
    (keptInput === null ? 0 : encoder.encode(keptInput).byteLength) +
    (keptResult === null ? 0 : encoder.encode(keptResult).byteLength);
  connection.transaction(() => {
    const previous = connection
      .prepare(
        `SELECT page_digest FROM thread_connector_app_store
         WHERE mode = ? AND thread_id = ? AND turn_id = ? AND tool_call_id = ?`,
      )
      .get(input.mode, input.threadId, input.turnId, input.toolCallId) as
      | { readonly page_digest: string }
      | undefined;
    connection
      .prepare(
        `INSERT OR IGNORE INTO thread_connector_app_page_store
          (mode, thread_id, page_digest, page_html, page_bytes) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(input.mode, input.threadId, pageDigest, input.app.html, pageBytes);
    connection
      .prepare(
        `INSERT OR REPLACE INTO thread_connector_app_store (
          mode, thread_id, turn_id, tool_call_id, page_digest, input_json, result_json,
          left_out_json, extension_id, component_id, package_version, server_name, tool_name,
          resource_uri, domains_json, permissions_json, stored_bytes, recorded_at, package_digest
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.mode,
        input.threadId,
        input.turnId,
        input.toolCallId,
        pageDigest,
        keptInput,
        keptResult,
        JSON.stringify(leftOut),
        input.app.extensionId,
        input.app.componentId,
        input.app.packageVersion,
        input.app.serverName,
        input.app.toolName,
        input.app.resourceUri,
        JSON.stringify(input.app.domains),
        JSON.stringify(input.app.permissions),
        storedBytes,
        input.recordedAt,
        input.app.packageDigest ?? null,
      );
    // A rewrite that names another page would otherwise leave the old one
    // stored with no call to draw it, counted against the thread's total.
    if (previous !== undefined && previous.page_digest !== pageDigest) {
      dropPageIfUnused(connection, input.mode, input.threadId, previous.page_digest);
    }
    dropOldestPastTotal(
      connection,
      input.mode,
      input.threadId,
      input.threadMaxBytes ?? CONNECTOR_APP_THREAD_MAX_BYTES,
      { turnId: input.turnId, toolCallId: input.toolCallId },
    );
  })();
  return { status: "kept", receipt: { pageDigest } };
}

function dropOldestPastTotal(
  connection: SqliteConnection,
  mode: ThreadConnectorAppMode,
  threadId: string,
  maximumBytes: number,
  current: { readonly turnId: string; readonly toolCallId: string },
): void {
  // A page counts once, however many calls draw it, because it is stored once.
  const total = connection.prepare(
    `SELECT
      (SELECT coalesce(sum(stored_bytes), 0) FROM thread_connector_app_store
        WHERE mode = ? AND thread_id = ?)
      + (SELECT coalesce(sum(page_bytes), 0) FROM thread_connector_app_page_store
        WHERE mode = ? AND thread_id = ?) AS bytes`,
  );
  const oldest = connection.prepare(
    `SELECT rowid AS row_id, page_digest FROM thread_connector_app_store
     WHERE mode = ? AND thread_id = ? AND NOT (turn_id = ? AND tool_call_id = ?)
     ORDER BY rowid LIMIT 1`,
  );
  const drop = connection.prepare("DELETE FROM thread_connector_app_store WHERE rowid = ?");
  while (
    (total.get(mode, threadId, mode, threadId) as { readonly bytes: number }).bytes > maximumBytes
  ) {
    const row = oldest.get(mode, threadId, current.turnId, current.toolCallId) as
      | { readonly row_id: number; readonly page_digest: string }
      | undefined;
    // The call being written is the newest; it is never dropped for itself.
    if (row === undefined) return;
    drop.run(row.row_id);
    dropPageIfUnused(connection, mode, threadId, row.page_digest);
  }
}

/** A page goes only with the last call that draws it. */
function dropPageIfUnused(
  connection: SqliteConnection,
  mode: ThreadConnectorAppMode,
  threadId: string,
  pageDigest: string,
): void {
  connection
    .prepare(
      `DELETE FROM thread_connector_app_page_store
       WHERE mode = ? AND thread_id = ? AND page_digest = ? AND NOT EXISTS (
         SELECT 1 FROM thread_connector_app_store
         WHERE mode = ? AND thread_id = ? AND page_digest = ?
       )`,
    )
    .run(mode, threadId, pageDigest, mode, threadId, pageDigest);
}

interface Row {
  readonly mode: ThreadConnectorAppMode;
  readonly thread_id: string;
  readonly turn_id: string;
  readonly tool_call_id: string;
  readonly page_digest: string;
  readonly page_html: string;
  readonly input_json: string | null;
  readonly result_json: string | null;
  readonly left_out_json: string;
  readonly extension_id: string;
  readonly component_id: string;
  readonly package_version: string;
  readonly package_digest: string | null;
  readonly server_name: string;
  readonly tool_name: string;
  readonly resource_uri: string;
  readonly domains_json: string;
  readonly permissions_json: string;
}

function stringList(text: string): ReadonlyArray<string> {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

function domainsOf(text: string): ConnectorAppDomains {
  try {
    const parsed = JSON.parse(text) as Partial<Record<keyof ConnectorAppDomains, unknown>>;
    const list = (value: unknown) =>
      Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === "string")
        : [];
    return {
      connect: list(parsed.connect),
      resource: list(parsed.resource),
      frame: list(parsed.frame),
    };
  } catch {
    return { connect: [], resource: [], frame: [] };
  }
}

const PERMISSIONS: ReadonlyArray<ConnectorAppPermission> = [
  "camera",
  "microphone",
  "geolocation",
  "clipboardWrite",
];

/** The app one call kept, with its page, or `undefined` when none was kept. */
export function readThreadConnectorApp(
  connection: SqliteConnection,
  key: {
    readonly mode: ThreadConnectorAppMode;
    readonly threadId: string;
    readonly turnId: string;
    readonly toolCallId: string;
  },
): StoredConnectorApp | undefined {
  const row = connection
    .prepare(
      `SELECT app.*, page.page_html FROM thread_connector_app_store AS app
       JOIN thread_connector_app_page_store AS page
         ON page.mode = app.mode AND page.thread_id = app.thread_id
        AND page.page_digest = app.page_digest
       WHERE app.mode = ? AND app.thread_id = ? AND app.turn_id = ? AND app.tool_call_id = ?`,
    )
    .get(key.mode, key.threadId, key.turnId, key.toolCallId) as Row | undefined;
  if (row === undefined) return undefined;
  const permissions = stringList(row.permissions_json);
  return {
    mode: row.mode,
    threadId: row.thread_id,
    turnId: row.turn_id,
    toolCallId: row.tool_call_id,
    pageDigest: row.page_digest,
    html: row.page_html,
    inputJson: row.input_json ?? undefined,
    resultJson: row.result_json ?? undefined,
    leftOut: stringList(row.left_out_json).filter(
      (part): part is ConnectorAppPart => part === "input" || part === "result",
    ),
    extensionId: row.extension_id,
    componentId: row.component_id,
    packageVersion: row.package_version,
    ...(row.package_digest === null ? {} : { packageDigest: row.package_digest }),
    serverName: row.server_name,
    toolName: row.tool_name,
    resourceUri: row.resource_uri,
    domains: domainsOf(row.domains_json),
    permissions: PERMISSIONS.filter((permission) => permissions.includes(permission)),
  };
}

/**
 * Copies the apps of the calls a branch or fork carries, and the pages they
 * use, onto the new thread. Each carried turn names its id in the source and
 * in the copy (a Chat branch gives its attempts new ids; a Code fork keeps
 * its operation ids); calls of turns not carried stay with the source. The
 * notes those calls' apps left for the model go with them.
 */
export function copyThreadConnectorApps(
  connection: SqliteConnection,
  input: {
    readonly mode: ThreadConnectorAppMode;
    readonly fromThreadId: string;
    readonly toThreadId: string;
    readonly turns: ReadonlyArray<{ readonly from: string; readonly to: string }>;
  },
): number {
  if (input.turns.length === 0) return 0;
  return connection.transaction(() => {
    const turns = JSON.stringify(input.turns.map((turn) => [turn.from, turn.to]));
    const copied = connection
      .prepare(
        `INSERT OR IGNORE INTO thread_connector_app_store (
          mode, thread_id, turn_id, tool_call_id, page_digest, input_json, result_json,
          left_out_json, extension_id, component_id, package_version, server_name, tool_name,
          resource_uri, domains_json, permissions_json, stored_bytes, recorded_at, package_digest
        )
        SELECT app.mode, ?, carried.value ->> '$[1]', app.tool_call_id, app.page_digest,
          app.input_json, app.result_json, app.left_out_json, app.extension_id,
          app.component_id, app.package_version, app.server_name, app.tool_name,
          app.resource_uri, app.domains_json, app.permissions_json, app.stored_bytes,
          app.recorded_at, app.package_digest
        FROM thread_connector_app_store AS app
        JOIN json_each(?) AS carried ON carried.value ->> '$[0]' = app.turn_id
        WHERE app.mode = ? AND app.thread_id = ?`,
      )
      .run(input.toThreadId, turns, input.mode, input.fromThreadId).changes;
    connection
      .prepare(
        `INSERT OR IGNORE INTO thread_connector_app_page_store
          (mode, thread_id, page_digest, page_html, page_bytes)
        SELECT mode, ?, page_digest, page_html, page_bytes FROM thread_connector_app_page_store
        WHERE mode = ? AND thread_id = ? AND page_digest IN (
          SELECT page_digest FROM thread_connector_app_store WHERE mode = ? AND thread_id = ?
        )`,
      )
      .run(input.toThreadId, input.mode, input.fromThreadId, input.mode, input.toThreadId);
    copyThreadConnectorAppNotes(connection, input);
    return copied;
  })();
}

/** Removes every app, page and note one thread holds. */
export function purgeThreadConnectorApps(
  connection: SqliteConnection,
  mode: ThreadConnectorAppMode,
  threadId: string,
): void {
  connection
    .prepare("DELETE FROM thread_connector_app_store WHERE mode = ? AND thread_id = ?")
    .run(mode, threadId);
  connection
    .prepare("DELETE FROM thread_connector_app_page_store WHERE mode = ? AND thread_id = ?")
    .run(mode, threadId);
  purgeThreadConnectorAppNotes(connection, mode, threadId);
}

export type ConnectorAppKeeper = (call: {
  readonly mode: ThreadConnectorAppMode;
  readonly threadId: string;
  readonly turnId: string;
  readonly toolCallId: string;
  readonly app: ConnectorAppCapture;
}) => ThreadConnectorAppReceipt | undefined;

/**
 * Keeps a call's app when the person keeps tool-call records: the app holds
 * the call's input and result, so it follows the same setting, read at every
 * write. It never throws: the app is evidence, not the turn.
 */
export function connectorAppKeeper(options: {
  readonly connection: SqliteConnection;
  readonly enabled: () => boolean;
  readonly clock: () => string;
  readonly redact: (text: string) => string;
  /**
   * Whether an input names a protected secret file, the same judgement the
   * tool-call records make. Judged on the whole input before redaction; a
   * judgement that throws withholds the result.
   */
  readonly namesProtectedPath: (text: string) => boolean;
}): ConnectorAppKeeper {
  return (call) => {
    try {
      if (!options.enabled()) return undefined;
      let withholdResult = true;
      try {
        withholdResult = options.namesProtectedPath(call.app.inputJson);
      } catch {
        // No verdict is not a safe verdict: the result stays withheld.
      }
      const outcome = writeThreadConnectorApp(options.connection, {
        ...call,
        recordedAt: options.clock(),
        redact: options.redact,
        withholdResult,
      });
      return outcome.status === "kept" ? outcome.receipt : undefined;
    } catch {
      return undefined;
    }
  };
}
