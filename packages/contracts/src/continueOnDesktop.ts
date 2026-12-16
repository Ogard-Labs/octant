import { Schema } from "effect";
import { CodeCheckoutId, CodeRelativePath } from "./code";
import { OctantMode } from "./modes";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

export const CONTINUE_ON_PHONE_PATH = "/api/threads/continue-on-phone";
export const CONTINUE_ON_DESKTOP_PATH = "/api/threads/continue-on-desktop";
export const DESKTOP_CONTINUATION_WINDOW_PATH = `${CONTINUE_ON_DESKTOP_PATH}/window`;

/** A location only. The host supplies the title and Project, never the sending screen. */
export const DesktopContinuationTarget = Schema.Struct({
  mode: OctantMode,
  threadId: GuidString,
  turnId: Schema.optional(GuidString),
  diff: Schema.optional(Schema.Struct({ checkoutId: CodeCheckoutId, path: CodeRelativePath })),
}).check(
  Schema.makeFilter(
    (target) =>
      target.diff === undefined || (target.mode === "code" && target.turnId === undefined),
  ),
);
export type DesktopContinuationTarget = typeof DesktopContinuationTarget.Type;
export const decodeDesktopContinuationTarget = Schema.decodeUnknownSync(
  DesktopContinuationTarget,
  STRICT_DECODE_OPTIONS,
);

export const decodeDesktopContinuationCommand = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("phones") }),
    Schema.Struct({
      kind: Schema.Literal("offer"),
      deviceId: GuidString,
      target: DesktopContinuationTarget,
    }),
    Schema.Struct({ kind: Schema.Literal("take") }),
    Schema.Struct({ kind: Schema.Literal("open"), requestId: GuidString }),
  ]),
  STRICT_DECODE_OPTIONS,
);
export const DesktopContinuationOffer = Schema.Struct({
  requestId: GuidString,
  title: Schema.String,
  destination: Schema.Literals(["thread", "turn", "diff"]),
});
export type DesktopContinuationOffer = typeof DesktopContinuationOffer.Type;

export const DesktopContinuation = Schema.Struct({
  target: DesktopContinuationTarget,
  title: Schema.String,
  projectId: Schema.optional(GuidString),
});
export type DesktopContinuation = typeof DesktopContinuation.Type;
export const DesktopContinuationReceipt = Schema.Struct({ status: Schema.Literal("offered") });

export const ContinuationPhones = Schema.Array(
  Schema.Struct({ deviceId: GuidString, name: Schema.String }),
);
export const decodePhoneContinuationAnswer = Schema.decodeUnknownSync(
  Schema.Struct({ kind: Schema.Literals(["open", "dismiss"]), requestId: GuidString }),
  STRICT_DECODE_OPTIONS,
);
