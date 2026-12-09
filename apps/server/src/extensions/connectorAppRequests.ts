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
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import type {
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

export type ConnectorAppRequests = (
  caller: ConnectorAppToolCallCaller,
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
    readonly sessions: Pick<AgentPluginMcpSessionManager, "readResourceForApp" | "appPackage">;
    readonly approvals: Pick<ExtensionToolApprovalService, "request">;
    readonly writeNote: (
      note: ConnectorAppNoteKey & { readonly serverName: string; readonly text: string },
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
    if (ask.kind === "note") {
      // Refused before it is recorded, so the thread is marked only by a note it keeps.
      if (Buffer.byteLength(ask.text, "utf8") > CONNECTOR_APP_NOTE_MAX_BYTES) {
        return refused("too-large");
      }
      const recorded = ask.text.trim() === "" || markNote(deps, request.threadId, ask.text);
      if (!recorded) return refused("failed");
      const kept = deps.writeNote({ ...request, serverName: app.serverName, text: ask.text });
      if (kept.status !== "refused") return done;
      return refused(kept.reason === "too-large" ? "too-large" : "app-unavailable");
    }
    if (app.packageDigest === undefined) return refused("connector-not-connected");
    const match = {
      thread,
      extensionId: app.extensionId,
      componentId: app.componentId,
      version: app.packageVersion,
      digest: app.packageDigest,
    };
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
    } else if (ask.files.some((file) => embeddedBytes(file) > CONNECTOR_APP_FILE_MAX_BYTES)) {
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
    for (const file of ask.files) {
      const saved = await savedFile(file, async (uri) => {
        const read = await deps.sessions.readResourceForApp({
          ...match,
          uri,
          // The whole read result, which holds the file base64-encoded.
          maxBytes: Math.ceil((CONNECTOR_APP_FILE_MAX_BYTES * 4) / 3) + 64 * 1024,
          mark: false,
          ...(signal === undefined ? {} : { signal }),
        });
        return read.kind === "read" ? read.result : read;
      });
      if ("kind" in saved) return saved;
      files.push(saved);
    }
    return { kind: "files", files };
  };
}

/** A note is outside content in the thread: it is recorded before it is kept. */
function markNote(
  deps: Pick<Parameters<typeof createConnectorAppRequests>[0], "recordIngestion" | "uuid">,
  threadId: string,
  text: string,
): boolean {
  try {
    const recorded = deps.recordIngestion({
      threadId,
      provenance: { origin: "external-content", sourceLabel: "mcp-app-note" },
      contentReference: `mcp-app-note-${createHash("sha256").update(text).digest("hex")}`,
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

function embeddedBytes(file: ConnectorAppFile): number {
  if (file.text !== undefined) return encoder.encode(file.text).byteLength;
  if (file.base64 !== undefined) return Math.floor((file.base64.length * 3) / 4);
  return 0;
}

/** A name with no folder, no control characters, and nothing a file system reads as special. */
function fileName(file: ConnectorAppFile): string {
  const base = Array.from(file.name.split(/[\\/]/).pop() ?? "", (char) =>
    char.charCodeAt(0) < 0x20 || char === "\u007f" || '<>:"|?*'.includes(char) ? "_" : char,
  )
    .join("")
    .replace(/^\.+/, "")
    .trim();
  return base === "" ? "download" : base.slice(0, 255);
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
