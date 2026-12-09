import { createHash } from "node:crypto";
import {
  CONNECTOR_APP_FILE_MAX_BYTES,
  CONNECTOR_APP_MESSAGE_MAX_BYTES,
  CONNECTOR_APP_NOTE_MAX_BYTES,
  CONNECTOR_APP_TOOL_RESULT_MAX_BYTES,
  type ConnectorAppFile,
  type ConnectorAppHostOutcome,
  type ConnectorAppHostRequest,
  type ConnectorAppSavedFile,
  type ConnectorAppToolCallRefusal,
} from "@octant/contracts/connector-apps";
import type { ContentProvenance } from "@octant/contracts";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import type {
  ConnectorAppNoteConnection,
  ConnectorAppNoteKey,
  ConnectorAppNoteOutcome,
} from "../persistence/threadConnectorAppNoteStore";
import type { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import {
  findCallerApp,
  type ConnectorAppReadsSlot,
  type ConnectorAppToolCallCaller,
  type createConnectorAppToolCalls,
} from "./connectorAppToolCalls";
import type { ExtensionToolApprovalService } from "./extensionToolApprovalService";

/** The caller of an app's request, and how large an answer can reach it. */
export interface ConnectorAppRequestCaller extends ConnectorAppToolCallCaller {
  /**
   * The largest answer that reaches the caller: a paired device's is the
   * gateway's bound; a local window has none beyond the save's own total.
   */
  readonly answerMaxBytes?: number;
}

export type ConnectorAppRequests = (
  caller: ConnectorAppRequestCaller,
  request: ConnectorAppHostRequest,
  signal?: AbortSignal,
) => Promise<ConnectorAppHostOutcome>;

const encoder = new TextEncoder();
const refused = (reason: ConnectorAppToolCallRefusal): ConnectorAppHostOutcome => ({
  kind: "refused",
  reason,
});
const done: ConnectorAppHostOutcome = { kind: "result", resultJson: "{}", isError: false };

/**
 * All of one save's files together, decoded. The host holds every file of a
 * save in memory, base64-encoded in one JSON answer, so without a total eight
 * files of 25 MiB would be buffered at once. Like the per-file bound it is a
 * memory bound on the host and protects no hard line: it is the size of one
 * largest file, so any single file the per-file bound allows still saves.
 */
export const CONNECTOR_APP_SAVE_MAX_BYTES = 25 * 1024 * 1024;

/**
 * A connector app's requests other than a tool call, each checked as an app's
 * tool call is before anything happens: the host's own person who may drive
 * the thread, and the app the call kept.
 *
 * - A resource read reaches only the app's own server, through a live session
 *   of the thread's scope, and never asks. Its result marks the thread and
 *   goes back to the page, never to the model.
 * - A message asks every time, and on allow is sent as the person's message.
 * - A note for the model never asks; it is kept beside the call, marks the
 *   thread, and reaches later turns framed as outside content.
 * - Saving files asks every time, naming the files and the server; a file the
 *   server holds is read only after the person allows it.
 *
 * No answer is remembered, because the host cannot tell a person's click in
 * the page from the page's own script.
 */
export function createConnectorAppRequests(
  deps: Pick<
    Parameters<typeof createConnectorAppToolCalls>[0],
    "mayDrive" | "findApp" | "thread"
  > & {
    readonly sessions: Pick<
      AgentPluginMcpSessionManager,
      "readResourceForApp" | "appPackage" | "appContentSource"
    >;
    readonly approvals: Pick<ExtensionToolApprovalService, "request">;
    readonly writeNote: (
      note: ConnectorAppNoteKey &
        ConnectorAppNoteConnection & { readonly serverName: string; readonly text: string },
    ) => ConnectorAppNoteOutcome;
    readonly recordIngestion: (
      input: RecordExternalContentIngestionInput,
    ) => ExternalContentIngestionResult;
    readonly sendMessage: () => ConnectorAppReadsSlot["sendMessage"];
    readonly uuid: () => string;
  },
): ConnectorAppRequests {
  return async (caller, request, signal) => {
    const found = await findCallerApp(deps, caller, request);
    if (found.kind === "refused") return found;
    const { app, thread } = found;
    const ask = request.request;
    if (app.packageDigest === undefined) return refused("connector-not-connected");
    const match = {
      thread,
      extensionId: app.extensionId,
      componentId: app.componentId,
      version: app.packageVersion,
      digest: app.packageDigest,
    };
    if (ask.kind === "note") {
      // Refused before it is recorded, so the thread is marked only by a note it keeps.
      if (Buffer.byteLength(ask.text, "utf8") > CONNECTOR_APP_NOTE_MAX_BYTES) {
        return refused("too-large");
      }
      // As for a message or a save: a package disabled or removed for the
      // thread since its app was drawn leaves no note for the model.
      if (deps.sessions.appPackage(match) === undefined) {
        return refused("connector-not-connected");
      }
      const recorded =
        ask.text.trim() === "" ||
        markNote(
          deps,
          request.threadId,
          ask.text,
          await deps.sessions.appContentSource({
            extensionId: app.extensionId,
            componentId: app.componentId,
          }),
        );
      if (!recorded) return refused("failed");
      const kept = deps.writeNote({
        ...request,
        serverName: app.serverName,
        extensionId: app.extensionId,
        componentId: app.componentId,
        text: ask.text,
      });
      if (kept.status !== "refused") return done;
      return refused(kept.reason === "too-large" ? "too-large" : "app-unavailable");
    }
    if (ask.kind === "read-resource") {
      const read = await deps.sessions.readResourceForApp({
        ...match,
        uri: ask.uri,
        maxBytes: CONNECTOR_APP_TOOL_RESULT_MAX_BYTES,
        mark: true,
        ...(signal === undefined ? {} : { signal }),
      });
      return read.kind === "refused"
        ? read
        : { kind: "result", resultJson: read.resultJson, isError: false };
    }
    if (ask.kind === "message") {
      if (ask.text.trim() === "") return refused("input-invalid");
      if (encoder.encode(ask.text).byteLength > CONNECTOR_APP_MESSAGE_MAX_BYTES) {
        return refused("too-large");
      }
    } else if (ask.files.length === 0 || !ask.files.every(oneSource)) {
      return refused("input-invalid");
    } else if (
      ask.files.some((file) => embeddedBytes(file) > CONNECTOR_APP_FILE_MAX_BYTES) ||
      !withinSave(caller, ask.files.filter((file) => file.uri === undefined).map(embeddedShare))
    ) {
      // Refused before the ask where the sizes are known, so the person is
      // never asked about a save that cannot reach them.
      return refused("too-large");
    }
    const owner = deps.sessions.appPackage(match);
    if (owner === undefined) return refused("connector-not-connected");
    const approved = await deps.approvals.request({
      windowId: caller.scopeId,
      threadId: thread.id,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      extensionId: app.extensionId,
      packageId: owner.packageId,
      componentId: app.componentId,
      serverName: app.serverName,
      providerToolName: app.toolName,
      mcpToolName: app.toolName,
      inputJson:
        ask.kind === "message" ? ask.text : ask.files.map((file) => fileName(file)).join("\n"),
      answerCovers: "call",
      askedByApp: true,
      appAsks: ask.kind === "message" ? "message" : "save-files",
      ...(signal === undefined ? {} : { signal }),
    });
    if (!approved || signal?.aborted === true) return refused("declined");
    if (ask.kind === "message") {
      const send = deps.sendMessage();
      if (send === undefined) return refused("not-now");
      const sent = await send({
        windowId: String(caller.scopeId),
        mode: request.mode,
        threadId: request.threadId,
        prompt: ask.text,
      }).catch(() => false);
      return sent ? done : refused("not-now");
    }
    const files: ConnectorAppSavedFile[] = [];
    // Embedded files are counted first, so a server's file is read only
    // within what is left of the total and of the caller's answer.
    const spent = ask.files.filter((file) => file.uri === undefined).map(embeddedShare);
    for (const file of ask.files) {
      const saved = await savedFile(file, async (uri) => {
        const room = Math.min(CONNECTOR_APP_FILE_MAX_BYTES, saveRoomLeft(caller, spent));
        const read = await deps.sessions.readResourceForApp({
          ...match,
          uri,
          // The whole read result, which holds the file base64-encoded.
          maxBytes: Math.ceil((room * 4) / 3) + 64 * 1024,
          mark: false,
          ...(signal === undefined ? {} : { signal }),
        });
        if (read.kind === "read") return read.result;
        return read.reason === "result-too-large" ? refused("too-large") : read;
      });
      if ("kind" in saved) return saved;
      if (file.uri !== undefined) spent.push(savedShare(saved));
      files.push(saved);
    }
    // Refused after reading, before the answer is built, when the server's
    // files took the save over its total or past what reaches the caller.
    if (!withinSave(caller, files.map(savedShare))) return refused("too-large");
    return { kind: "files", files };
  };
}

/**
 * A note is outside content in the thread: it is recorded before it is kept,
 * under the connection it came from, as the app's call results and reads are.
 */
function markNote(
  deps: Pick<Parameters<typeof createConnectorAppRequests>[0], "recordIngestion" | "uuid">,
  threadId: string,
  text: string,
  connectorSource: ContentProvenance["connectorSource"],
): boolean {
  const digest = createHash("sha256")
    .update(connectorSource === undefined ? text : JSON.stringify([connectorSource, text]))
    .digest("hex");
  try {
    const recorded = deps.recordIngestion({
      threadId,
      provenance: {
        origin: "external-content",
        sourceLabel: "mcp-app-note",
        ...(connectorSource === undefined ? {} : { connectorSource }),
      },
      contentReference: `mcp-app-note-${digest}`,
      correlationId: deps.uuid(),
      authorized: true,
    });
    return recorded.kind !== "refused";
  } catch {
    return false;
  }
}

function oneSource(file: ConnectorAppFile): boolean {
  return [file.text, file.base64, file.uri].filter((part) => part !== undefined).length === 1;
}

/** One saved file's share of a save: its bytes, and its part of the answer. */
interface FileShare {
  readonly bytes: number;
  readonly answerBytes: number;
}

/** The JSON around a save's files in its answer, with room for the gateway's framing. */
const SAVE_ANSWER_ENVELOPE_BYTES = 4 * 1024;

/** A file's part of the answer: its base64 and the JSON that names it. */
function shareOf(name: string, mimeType: string, bytes: number): FileShare {
  const envelope = Buffer.byteLength(JSON.stringify({ name, mimeType, base64: "" }), "utf8");
  return { bytes, answerBytes: Math.ceil(bytes / 3) * 4 + envelope + 1 };
}

/** An embedded file's share, known before the ask. */
function embeddedShare(file: ConnectorAppFile): FileShare {
  const mimeType = (file.mimeType ?? "application/octet-stream").slice(0, 255);
  return shareOf(fileName(file), mimeType, embeddedBytes(file));
}

function savedShare(file: ConnectorAppSavedFile): FileShare {
  return shareOf(file.name, file.mimeType, Buffer.byteLength(file.base64, "base64"));
}

/** The bytes a save may still take, within its total and the answer that reaches the caller. */
function saveRoomLeft(caller: ConnectorAppRequestCaller, spent: ReadonlyArray<FileShare>): number {
  const bytes = spent.reduce((total, file) => total + file.bytes, 0);
  const answer = spent.reduce((total, file) => total + file.answerBytes, 0);
  const reach =
    caller.answerMaxBytes === undefined
      ? Number.POSITIVE_INFINITY
      : Math.floor(((caller.answerMaxBytes - SAVE_ANSWER_ENVELOPE_BYTES - answer) * 3) / 4);
  return Math.max(0, Math.min(CONNECTOR_APP_SAVE_MAX_BYTES - bytes, reach));
}

function withinSave(caller: ConnectorAppRequestCaller, files: ReadonlyArray<FileShare>): boolean {
  if (files.reduce((total, file) => total + file.bytes, 0) > CONNECTOR_APP_SAVE_MAX_BYTES) {
    return false;
  }
  if (caller.answerMaxBytes === undefined) return true;
  const answer = files.reduce((total, file) => total + file.answerBytes, 0);
  return answer + SAVE_ANSWER_ENVELOPE_BYTES <= caller.answerMaxBytes;
}

function embeddedBytes(file: ConnectorAppFile): number {
  if (file.text !== undefined) return encoder.encode(file.text).byteLength;
  if (file.base64 !== undefined) return Math.floor((file.base64.length * 3) / 4);
  return 0;
}

/**
 * Direction controls that make a name read other than it is (`txt.exe`
 * shown as `exe.txt`): the embeddings, overrides and isolates, and the marks.
 */
const BIDI_CONTROLS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Device names Windows opens instead of a file, whatever extension follows. */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** A name with no folder, no control characters, and nothing a file system reads as special. */
function fileName(file: ConnectorAppFile): string {
  let name = Array.from(file.name.split(/[\\/]/).pop() ?? "", (char) =>
    char.charCodeAt(0) < 0x20 || char === "\u007f" || '<>:"|?*'.includes(char) ? "_" : char,
  )
    .join("")
    .replace(BIDI_CONTROLS, "")
    // Spaces go with the dots, so `" .bashrc"` is not saved as `.bashrc`.
    .replace(/^[.\s]+/, "");
  // The clamp counts UTF-16 code units, so it can split a character's pair,
  // expose a trailing dot or space, or leave a device name; each is cleaned
  // after it. A prefixed name is never a device name, so this ends.
  for (;;) {
    let clamped = name.slice(0, 255);
    if (clamped.length < name.length && /[\ud800-\udbff]$/.test(clamped)) {
      clamped = clamped.slice(0, -1);
    }
    // Windows drops trailing dots and spaces, so `a.exe.` would save as `a.exe`.
    name = clamped.replace(/[.\s]+$/, "");
    if (!WINDOWS_RESERVED.test(name)) break;
    name = `_${name}`;
  }
  return name === "" ? "download" : name;
}

/** A file as bytes to save: its own, or its server's resource, each within the bound. */
async function savedFile(
  file: ConnectorAppFile,
  read: (uri: string) => Promise<unknown>,
): Promise<ConnectorAppSavedFile | Extract<ConnectorAppHostOutcome, { kind: "refused" }>> {
  const name = fileName(file);
  let mimeType = file.mimeType ?? "application/octet-stream";
  let base64: string;
  if (file.text !== undefined) base64 = Buffer.from(file.text, "utf8").toString("base64");
  else if (file.base64 !== undefined) base64 = file.base64;
  else {
    const result = await read(file.uri ?? "");
    if (isRefusal(result)) return result;
    const content = firstContent(result);
    if (content === undefined) return { kind: "refused", reason: "failed" };
    if (typeof content.mimeType === "string" && file.mimeType === undefined) {
      mimeType = content.mimeType;
    }
    base64 =
      typeof content.blob === "string"
        ? content.blob
        : Buffer.from(String(content.text), "utf8").toString("base64");
  }
  if (Buffer.byteLength(base64, "base64") > CONNECTOR_APP_FILE_MAX_BYTES) {
    return { kind: "refused", reason: "too-large" };
  }
  return { name, mimeType: mimeType.slice(0, 255), base64 };
}

function isRefusal(value: unknown): value is Extract<ConnectorAppHostOutcome, { kind: "refused" }> {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "refused";
}

function firstContent(
  result: unknown,
): { readonly mimeType?: unknown; readonly blob?: unknown; readonly text?: unknown } | undefined {
  if (typeof result !== "object" || result === null || !("contents" in result)) return undefined;
  const { contents } = result;
  if (!Array.isArray(contents)) return undefined;
  const first: unknown = contents[0];
  if (typeof first !== "object" || first === null) return undefined;
  return "blob" in first || "text" in first ? first : undefined;
}
