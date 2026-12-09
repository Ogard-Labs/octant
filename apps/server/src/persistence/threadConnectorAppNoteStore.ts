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

export type ConnectorAppNoteOutcome =
  | { readonly status: "kept" | "removed" }
  | { readonly status: "refused"; readonly reason: "thread-gone" | "too-large" };

export function writeThreadConnectorAppNote(
  connection: SqliteConnection,
  input: ConnectorAppNoteKey & {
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
        (mode, thread_id, turn_id, tool_call_id, server_name, note_text, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(...key, input.serverName, input.text, input.recordedAt);
  return { status: "kept" };
}

/** The thread's notes, oldest first, each with the server whose app left it. */
export function readThreadConnectorAppNotes(
  connection: SqliteConnection,
  mode: ConnectorAppNoteMode,
  threadId: string,
): ReadonlyArray<{ readonly serverName: string; readonly text: string }> {
  return (
    connection
      .prepare(
        `SELECT server_name, note_text FROM thread_connector_app_note_store
         WHERE mode = ? AND thread_id = ? ORDER BY recorded_at, turn_id, tool_call_id`,
      )
      .all(mode, threadId) as ReadonlyArray<{
      readonly server_name: string;
      readonly note_text: string;
    }>
  ).map((row) => ({ serverName: row.server_name, text: row.note_text }));
}

/**
 * The thread's notes as one block for the model's next turn, framed as
 * outside content: the app wrote them, not the person. Empty when there are none.
 */
export function connectorAppNotesContext(
  connection: SqliteConnection,
  mode: ConnectorAppNoteMode,
  threadId: string,
): ReadonlyArray<ProviderContextBlock> {
  const notes = readThreadConnectorAppNotes(connection, mode, threadId);
  if (notes.length === 0) return [];
  const framed = frameExternalContentForModel({
    origin: "external-content",
    sourceLabel: "mcp-app-note",
    body: notes.map((note) => `App from ${note.serverName}:\n${note.text}`).join("\n\n"),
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
        (mode, thread_id, turn_id, tool_call_id, server_name, note_text, recorded_at)
       SELECT note.mode, ?, carried.value ->> '$[1]', note.tool_call_id, note.server_name,
         note.note_text, note.recorded_at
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
