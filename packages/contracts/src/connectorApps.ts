import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/*
 * Connector apps on their own subpath, outside the root index: only the server
 * and the lazily loaded app view read them, so a renderer that never draws an
 * app does not load their schemas.
 */

const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

/**
 * Asks for the app a connector call's tool named, kept beside that call: its
 * row's facts, and with `run` a ticket for its page. The host finds the app
 * under the thread's own read authority and only where the call's step
 * carries its digest; nothing the request carries becomes the page.
 */
export const ConnectorAppRunRequest = Schema.Struct({
  mode: Schema.Literals(["chat", "work", "code"]),
  threadId: GuidString,
  /** A Chat attempt id, a Work turn's request id, or a Code operation id. */
  turnId: boundedNonEmptyText(255),
  toolCallId: boundedNonEmptyText(255),
  run: Schema.Boolean,
  /** Where the page is drawn, told to the app so it can lay itself out. */
  platform: Schema.Literals(["web", "desktop", "mobile"]),
  scheme: Schema.optional(Schema.Literals(["light", "dark"])),
  /** Redeem through the authenticated device transport for a native sandbox frame. */
  pairedPage: Schema.optional(Schema.Literal(true)),
});
export type ConnectorAppRunRequest = typeof ConnectorAppRunRequest.Type;

export const ConnectorAppPermission = Schema.Literals([
  "camera",
  "microphone",
  "geolocation",
  "clipboardWrite",
]);
export type ConnectorAppPermission = typeof ConnectorAppPermission.Type;

/**
 * A kept app's row facts and, when asked to run, its page. `strict` says the
 * page waits for Run and has no network; `hosts` are the declared hosts its
 * page may reach outside Strict, which the desktop's prototype host resolves
 * and nothing else; `frameOrigins` are the origins its policy lets it frame,
 * the only outside documents the phone's WebView lets a subframe load.
 */
export const ConnectorAppRunOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    serverName: boundedNonEmptyText(255),
    resourceUri: boundedNonEmptyText(4_096),
    pageBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    leftOut: Schema.Array(Schema.Literals(["input", "result"])),
    strict: Schema.Boolean,
    permissions: Schema.Array(ConnectorAppPermission),
    hosts: Schema.Array(boundedNonEmptyText(256)),
    frameOrigins: Schema.Array(boundedNonEmptyText(512)),
    /** Only the paired device can redeem this ticket, through design-page-document. */
    pairedPage: Schema.optional(Schema.Literal(true)),
    page: Schema.optional(
      Schema.String.check(
        Schema.isPattern(/^\/api\/canvas\/design-page\?ticket=[A-Za-z0-9_-]{43}$/),
      ),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    reason: boundedNonEmptyText(512),
  }),
]);
export type ConnectorAppRunOutcome = typeof ConnectorAppRunOutcome.Type;

export const decodeConnectorAppRunRequest = Schema.decodeUnknownSync(
  ConnectorAppRunRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectorAppRunOutcome = Schema.decodeUnknownSync(
  ConnectorAppRunOutcome,
  STRICT_DECODE_OPTIONS,
);

/*
 * A tool call a connector app's page asks for. The page posts an `app-call`
 * on the Canvas bridge channel (`{ type: "app-call", id, payload }`, the
 * payload JSON text of `{ name, arguments }`); the surface that draws the page
 * asks the host, and posts the answer back as an `app-result` with the same
 * id (the payload JSON text of `{ result, isError }` or `{ refused }`). Only a
 * page run from a connector-app ticket is listened to.
 */
/**
 * The Canvas bridge channel (`CANVAS_DESIGN_BRIDGE_CHANNEL`), repeated so the
 * phone need not load the Canvas schemas for one string; a test holds the two
 * equal.
 */
export const CONNECTOR_APP_BRIDGE_CHANNEL = "octant-design-frame@1";
/** Bridge calls start at one. Zero carries unsolicited host context on the reply channel. */
export const CONNECTOR_APP_CONTEXT_ID = 0;
export const CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES = 512 * 1024;
export const CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES = 2 * 1024 * 1024;
/** The calls one page may have waiting; the next is refused at once. */
export const CONNECTOR_APP_CALLS_IN_FLIGHT_MAX = 16;
/** Room the answer's envelope takes beside the tool's own result in an `app-result`. */
export const CONNECTOR_APP_TOOL_RESULT_MAX_BYTES = CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES - 1024;

export const ConnectorAppToolCallRequest = Schema.Struct({
  mode: Schema.Literals(["chat", "work", "code"]),
  threadId: GuidString,
  turnId: boundedNonEmptyText(255),
  /** The call whose kept app asks. */
  toolCallId: boundedNonEmptyText(255),
  /** The tool's name as its server lists it. */
  name: boundedNonEmptyText(255),
  inputJson: Schema.String.check(Schema.isMaxLength(CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES)),
});
export type ConnectorAppToolCallRequest = typeof ConnectorAppToolCallRequest.Type;

export const ConnectorAppToolCallRefusal = Schema.Literals([
  "not-allowed",
  "app-unavailable",
  "connector-not-connected",
  "tool-not-offered-to-apps",
  "input-invalid",
  "declined",
  "timed-out",
  "failed",
  "result-too-large",
  "too-many-at-once",
  /** A note, a message or a file over its bound. */
  "too-large",
  /** A link or full screen with no current click in the app, or a thread that takes no message now. */
  "not-now",
]);
export type ConnectorAppToolCallRefusal = typeof ConnectorAppToolCallRefusal.Type;

/** The tool's result as its server sent it, never framed for a model, or why the host refused. */
export const ConnectorAppToolCallOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("result"),
    resultJson: Schema.String.check(Schema.isMaxLength(CONNECTOR_APP_TOOL_RESULT_MAX_BYTES)),
    isError: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("refused"), reason: ConnectorAppToolCallRefusal }),
]);
export type ConnectorAppToolCallOutcome = typeof ConnectorAppToolCallOutcome.Type;

export const decodeConnectorAppToolCallRequest = Schema.decodeUnknownSync(
  ConnectorAppToolCallRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectorAppToolCallOutcome = Schema.decodeUnknownSync(
  ConnectorAppToolCallOutcome,
  STRICT_DECODE_OPTIONS,
);

/*
 * The app's other requests. The adapter maps each MCP Apps request to one of
 * these and posts it as an `app-call` whose payload is the JSON text of
 * `{ request }`; the answer comes back as an `app-result` the same way a tool
 * call's does. A link and full screen are the surface's to grant; the rest the
 * surface asks the host.
 */
/** A note for the model, kept per app call; the next replaces it and an empty one removes it. */
export const CONNECTOR_APP_NOTE_MAX_BYTES = 16 * 1024;
/** The card that asks shows the whole message, so it is held to what a card shows. */
export const CONNECTOR_APP_MESSAGE_MAX_BYTES = 16 * 1024;
export const CONNECTOR_APP_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const CONNECTOR_APP_FILES_MAX = 8;

const resourceAddress = boundedNonEmptyText(4_096);

/** One file an app asks to save: bytes it holds, or a resource of its own server. */
export const ConnectorAppFile = Schema.Struct({
  name: boundedNonEmptyText(255),
  mimeType: Schema.optional(boundedNonEmptyText(255)),
  text: Schema.optional(Schema.String),
  base64: Schema.optional(Schema.String),
  uri: Schema.optional(resourceAddress),
});
export type ConnectorAppFile = typeof ConnectorAppFile.Type;

/** What the host is asked, each under the call that kept the app. */
export const ConnectorAppHostAsk = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("read-resource"), uri: resourceAddress }),
  Schema.Struct({ kind: Schema.Literal("message"), text: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("note"), text: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("save-files"),
    files: Schema.Array(ConnectorAppFile).check(Schema.isMaxLength(CONNECTOR_APP_FILES_MAX)),
  }),
]);
export type ConnectorAppHostAsk = typeof ConnectorAppHostAsk.Type;

export const ConnectorAppPageRequest = Schema.Union([
  ...ConnectorAppHostAsk.members,
  Schema.Struct({ kind: Schema.Literal("open-link"), url: resourceAddress }),
  Schema.Struct({
    kind: Schema.Literal("display-mode"),
    mode: Schema.Literals(["inline", "fullscreen", "pip"]),
  }),
]);
export type ConnectorAppPageRequest = typeof ConnectorAppPageRequest.Type;

export const ConnectorAppHostRequest = Schema.Struct({
  mode: Schema.Literals(["chat", "work", "code"]),
  threadId: GuidString,
  turnId: boundedNonEmptyText(255),
  toolCallId: boundedNonEmptyText(255),
  request: ConnectorAppHostAsk,
});
export type ConnectorAppHostRequest = typeof ConnectorAppHostRequest.Type;

/** A file the person allowed saving, as bytes for the surface's own save. */
export const ConnectorAppSavedFile = Schema.Struct({
  name: boundedNonEmptyText(255),
  mimeType: boundedNonEmptyText(255),
  base64: Schema.String,
});
export type ConnectorAppSavedFile = typeof ConnectorAppSavedFile.Type;

export const ConnectorAppHostOutcome = Schema.Union([
  ...ConnectorAppToolCallOutcome.members,
  Schema.Struct({ kind: Schema.Literal("files"), files: Schema.Array(ConnectorAppSavedFile) }),
]);
export type ConnectorAppHostOutcome = typeof ConnectorAppHostOutcome.Type;

export const decodeConnectorAppPageRequest = Schema.decodeUnknownSync(
  ConnectorAppPageRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectorAppHostRequest = Schema.decodeUnknownSync(
  ConnectorAppHostRequest,
  STRICT_DECODE_OPTIONS,
);
