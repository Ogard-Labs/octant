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
