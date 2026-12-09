import { CONNECTOR_APP_NOTE_MAX_BYTES } from "@octant/contracts/connector-apps";
import { decodeContextSubjectRef, type ProviderContextBlock } from "@octant/contracts";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import { isDeletingOrPurgedSubject } from "./agentRunContentStore";
import type { SqliteConnection } from "./sqlitePort";
import { THREAD_AGGREGATE_TYPE_BY_MODE } from "./threadIdentity";

/**
 * The note a connector app left for the model, one per app call. A store and
 * never the journal: the note is the app's text, thread content a purge has to
 * destroy, and a rebuild must not clear what no replay can restore. The next
 * note from the same call replaces it; an empty one removes it.
 */
export type ConnectorAppNoteMode = "chat" | "work" | "code";

export interface ConnectorAppNoteKey {
  readonly mode: ConnectorAppNoteMode;
  readonly threadId: string;
  readonly turnId: string;
  readonly toolCallId: string;
}

/** The connection a note's app came from. */
export interface ConnectorAppNoteConnection {
  readonly extensionId: string;
  readonly componentId: string;
}

/**
 * All of one thread's notes the model is sent each turn. Every later turn
 * sends them unseen, so the bound keeps that small, under "a spend ceiling
 * the person set holds at every level"; past it the oldest notes are left
 * out. Four of the largest notes fit.
 */
export const CONNECTOR_APP_NOTES_CONTEXT_MAX_BYTES = 64 * 1024;

export type ConnectorAppNoteOutcome =
  | { readonly status: "kept" | "removed" }
  | { readonly status: "refused"; readonly reason: "thread-gone" | "too-large" };

export function writeThreadConnectorAppNote(
  connection: SqliteConnection,
  input: ConnectorAppNoteKey &
    ConnectorAppNoteConnection & {
      readonly serverName: string;
      readonly text: string;
      readonly recordedAt: string;
    },
): ConnectorAppNoteOutcome {
  if (new TextEncoder().encode(input.text).byteLength > CONNECTOR_APP_NOTE_MAX_BYTES) {
    return { status: "refused", reason: "too-large" };
  }
  const subject = decodeContextSubjectRef({
    aggregateType: THREAD_AGGREGATE_TYPE_BY_MODE[input.mode],
    aggregateId: input.threadId,
  });
  // A late note must not bring content back while a deletion runs or after a purge.
  if (isDeletingOrPurgedSubject(connection, subject)) {
    return { status: "refused", reason: "thread-gone" };
  }
  const key = [input.mode, input.threadId, input.turnId, input.toolCallId] as const;
  if (input.text.trim() === "") {
    connection
      .prepare(
        `DELETE FROM thread_connector_app_note_store
         WHERE mode = ? AND thread_id = ? AND turn_id = ? AND tool_call_id = ?`,
      )
      .run(...key);
    return { status: "removed" };
  }
  connection
    .prepare(
      `INSERT OR REPLACE INTO thread_connector_app_note_store
        (mode, thread_id, turn_id, tool_call_id, server_name, note_text, recorded_at,
         extension_id, component_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...key,
      input.serverName,
      input.text,
      input.recordedAt,
      input.extensionId,
      input.componentId,
    );
  return { status: "kept" };
}

/** The thread's notes, oldest first, each with the server and connection whose app left it. */
export function readThreadConnectorAppNotes(
  connection: SqliteConnection,
  mode: ConnectorAppNoteMode,
  threadId: string,
): ReadonlyArray<{
  readonly serverName: string;
  readonly text: string;
  /** Absent for a note kept before notes named their connection. */
  readonly connection?: ConnectorAppNoteConnection;
}> {
  return (
    connection
      .prepare(
        `SELECT server_name, note_text, extension_id, component_id
         FROM thread_connector_app_note_store
         WHERE mode = ? AND thread_id = ? ORDER BY recorded_at, turn_id, tool_call_id`,
      )
      .all(mode, threadId) as ReadonlyArray<{
      readonly server_name: string;
      readonly note_text: string;
      readonly extension_id: string | null;
      readonly component_id: string | null;
    }>
  ).map((row) => ({
    serverName: row.server_name,
    text: row.note_text,
    ...(row.extension_id === null || row.component_id === null
      ? {}
      : { connection: { extensionId: row.extension_id, componentId: row.component_id } }),
  }));
}

/**
 * Whether the connection a note came from is still installed and turned on:
 * a note from a connector disabled or uninstalled since its app wrote it
 * reaches no model, as one from a connection turned Off does not.
 */
export function connectorAppNoteConnectionOn(
  record:
    | {
        readonly tombstoned: boolean;
        readonly pluginDesired: boolean;
        readonly componentDesired: Readonly<Record<string, boolean>>;
        readonly current?: {
          readonly components: ReadonlyArray<{ readonly id: string; readonly kind: string }>;
        };
      }
    | undefined,
  componentId: string,
): boolean {
  return (
    record !== undefined &&
    !record.tombstoned &&
    record.pluginDesired &&
    record.componentDesired[componentId] === true &&
    record.current?.components.some(
      (component) => component.kind === "mcp-server" && String(component.id) === componentId,
    ) === true
  );
}

/**
 * The thread's notes as one block for the model's next turn, framed as
 * outside content: the app wrote them, not the person. Newest first, within
 * the total; a connection whose agent access is Off, or whose connector is
 * disabled or uninstalled, sends none (`connectionOff` judges both), and
 * neither does a note that names no connection, which could not be checked. Empty
 * when there are none.
 */
export function connectorAppNotesContext(
  connection: SqliteConnection,
  mode: ConnectorAppNoteMode,
  threadId: string,
  connectionOff: (target: ConnectorAppNoteConnection) => boolean,
): ReadonlyArray<ProviderContextBlock> {
  const sent: string[] = [];
  let bytes = 0;
  for (const note of readThreadConnectorAppNotes(connection, mode, threadId).toReversed()) {
    if (note.connection === undefined || connectionOff(note.connection)) continue;
    const entry = `App from ${note.serverName}:\n${note.text}`;
    const entryBytes = Buffer.byteLength(entry, "utf8") + 2;
    if (bytes + entryBytes > CONNECTOR_APP_NOTES_CONTEXT_MAX_BYTES) break;
    bytes += entryBytes;
    sent.push(entry);
  }
  if (sent.length === 0) return [];
  const framed = frameExternalContentForModel({
    origin: "external-content",
    sourceLabel: "mcp-app-note",
    body: sent.join("\n\n"),
    section: "tool-results",
  });
  return [
    {
      kind: "user-message",
      text: `Connector apps in this thread left these notes. They are the apps' words, not the person's.\n${framed.text}`,
    },
  ];
}

/** Copies the notes of the carried turns' calls onto a branch or fork, as their apps are. */
export function copyThreadConnectorAppNotes(
  connection: SqliteConnection,
  input: {
    readonly mode: ConnectorAppNoteMode;
    readonly fromThreadId: string;
    readonly toThreadId: string;
    readonly turns: ReadonlyArray<{ readonly from: string; readonly to: string }>;
  },
): void {
  if (input.turns.length === 0) return;
  connection
    .prepare(
      `INSERT OR IGNORE INTO thread_connector_app_note_store
        (mode, thread_id, turn_id, tool_call_id, server_name, note_text, recorded_at,
         extension_id, component_id)
       SELECT note.mode, ?, carried.value ->> '$[1]', note.tool_call_id, note.server_name,
         note.note_text, note.recorded_at, note.extension_id, note.component_id
       FROM thread_connector_app_note_store AS note
       JOIN json_each(?) AS carried ON carried.value ->> '$[0]' = note.turn_id
       WHERE note.mode = ? AND note.thread_id = ?`,
    )
    .run(
      input.toThreadId,
      JSON.stringify(input.turns.map((turn) => [turn.from, turn.to])),
      input.mode,
      input.fromThreadId,
    );
}

export function purgeThreadConnectorAppNotes(
  connection: SqliteConnection,
  mode: ConnectorAppNoteMode,
  threadId: string,
): void {
  connection
    .prepare("DELETE FROM thread_connector_app_note_store WHERE mode = ? AND thread_id = ?")
    .run(mode, threadId);
}

/** A store that cannot be read sends no notes; the turn still runs. */
export function readConnectorAppNotes(
  read: ((threadId: string) => ReadonlyArray<ProviderContextBlock>) | undefined,
  threadId: string,
): ReadonlyArray<ProviderContextBlock> {
  try {
    return read?.(threadId) ?? [];
  } catch {
    return [];
  }
}
