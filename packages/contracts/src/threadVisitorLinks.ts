import { ThreadRoute } from "./threadRoute";
import { Schema } from "effect";
import { VISITOR_LINK_MAX_LIFETIME_MS, VisitorLinkId, VisitorLinkScope } from "./hubPublic";
import { GuidString, NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/**
 * One thread's live, read-only visitor links, as the host's own person reads
 * and changes them away from Settings: at a window on this host, or on a
 * device they paired directly at Full. The host's link list, the hub's switch
 * and the public entrance stay on the desktop's own routes.
 */
export const THREAD_VISITOR_LINKS_PATH = "/api/thread-visitor-links";
export const THREAD_VISITOR_LINK_SHARE_PATH = "/api/thread-visitor-links/share";
export const THREAD_VISITOR_LINK_STOP_PATH = "/api/thread-visitor-links/stop";

const thread = { mode: ThreadRoute, threadId: GuidString };

export const ThreadVisitorLinksTarget = Schema.Struct(thread);
export type ThreadVisitorLinksTarget = typeof ThreadVisitorLinksTarget.Type;
export const decodeThreadVisitorLinksTarget = Schema.decodeUnknownSync(
  ThreadVisitorLinksTarget,
  STRICT_DECODE_OPTIONS,
);

export const ThreadVisitorLink = Schema.Struct({
  linkId: VisitorLinkId,
  scope: VisitorLinkScope,
  expiresAt: NonNegativeInt,
  /** A browser has opened the link; no other browser can. */
  opened: Schema.Boolean,
});
export type ThreadVisitorLink = typeof ThreadVisitorLink.Type;

/**
 * Whether this host can share now. `no-hub`: no public entrance is set up.
 * `not-allowed`: there is one, and visitor links are off in it. `no-address`:
 * a link can be made, but the entrance's public address is not known yet, so
 * the host can only give its path.
 */
export const ThreadVisitorSetup = Schema.Literals(["ready", "no-hub", "not-allowed", "no-address"]);
export type ThreadVisitorSetup = typeof ThreadVisitorSetup.Type;

export const ThreadVisitorLinks = Schema.Struct({
  setup: ThreadVisitorSetup,
  links: Schema.Array(ThreadVisitorLink),
  /** False while the hub has not taken this host's latest links. */
  published: Schema.Boolean,
});
export type ThreadVisitorLinks = typeof ThreadVisitorLinks.Type;

export const ThreadVisitorShareCommand = Schema.Struct({
  ...thread,
  lifetimeMs: Schema.Int.check(
    Schema.isBetween({ minimum: 60_000, maximum: VISITOR_LINK_MAX_LIFETIME_MS }),
  ),
});
export type ThreadVisitorShareCommand = typeof ThreadVisitorShareCommand.Type;
export const decodeThreadVisitorShareCommand = Schema.decodeUnknownSync(
  ThreadVisitorShareCommand,
  STRICT_DECODE_OPTIONS,
);

export const ThreadVisitorShareResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("shared"),
    linkId: VisitorLinkId,
    /** A whole link, or its path alone while the public address is unknown. Shown once. */
    url: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024)),
    expiresAt: NonNegativeInt,
    published: Schema.Boolean,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    kind: Schema.Literals(["public-not-granted", "not-a-member", "unknown-thread", "full"]),
  }),
]);
export type ThreadVisitorShareResult = typeof ThreadVisitorShareResult.Type;

export const ThreadVisitorStopCommand = Schema.Struct({ ...thread, linkId: VisitorLinkId });
export type ThreadVisitorStopCommand = typeof ThreadVisitorStopCommand.Type;
export const decodeThreadVisitorStopCommand = Schema.decodeUnknownSync(
  ThreadVisitorStopCommand,
  STRICT_DECODE_OPTIONS,
);

export const ThreadVisitorStopResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("stopped") }),
  Schema.Struct({ status: Schema.Literal("refused"), kind: Schema.Literal("unknown-link") }),
]);
export type ThreadVisitorStopResult = typeof ThreadVisitorStopResult.Type;
