import { Schema } from "effect";
import { CodeCheckoutId, CodeDigest, CodeRelativePath } from "./code";
import { OctantMode } from "./modes";
import { GuidString, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

export const CONTINUE_ON_PHONE_PATH = "/api/threads/continue-on-phone";
export const CONTINUE_ON_DESKTOP_PATH = "/api/threads/continue-on-desktop";
export const DESKTOP_CONTINUATION_WINDOW_PATH = `${CONTINUE_ON_DESKTOP_PATH}/window`;

const ContinuationMessage = Schema.Struct({
  role: Schema.Literals(["user", "assistant"]),
  contentId: Schema.optional(GuidString),
});
export type ContinuationMessage = typeof ContinuationMessage.Type;
const ContinuationLine = Schema.Struct({
  side: Schema.Literals(["original", "modified"]),
  number: PositiveInt,
  stateToken: CodeDigest,
});
export type ContinuationLine = typeof ContinuationLine.Type;

/** A location only. The host supplies the title and Project, never the sending screen. */
export const DesktopContinuationTarget = Schema.Struct({
  mode: OctantMode,
  threadId: GuidString,
  turnId: Schema.optional(GuidString),
  message: Schema.optional(ContinuationMessage),
  diff: Schema.optional(
    Schema.Struct({
      checkoutId: CodeCheckoutId,
      path: CodeRelativePath,
      line: Schema.optional(ContinuationLine),
    }),
  ),
}).check(
  Schema.makeFilter(
    (target) =>
      (!target.message ||
        (target.turnId !== undefined &&
          (target.mode === "chat") === (target.message.contentId !== undefined))) &&
      (target.diff === undefined || (target.mode === "code" && target.turnId === undefined)),
  ),
);
export type DesktopContinuationTarget = typeof DesktopContinuationTarget.Type;
export const decodeDesktopContinuationTarget = Schema.decodeUnknownSync(
  DesktopContinuationTarget,
  STRICT_DECODE_OPTIONS,
);

const DraftText = Schema.String.check(Schema.makeFilter((text) => text.trim().length > 0));
export const decodeDesktopOffer = Schema.decodeUnknownSync(
  Schema.Union([
    DesktopContinuationTarget,
    Schema.Struct({
      kind: Schema.Literal("offer"),
      target: DesktopContinuationTarget,
      draftText: DraftText,
    }),
  ]),
  STRICT_DECODE_OPTIONS,
);

const WorkspaceView = Schema.Literals(["conversation", "review"]);
const WorkspaceCommand = Schema.Struct({
  kind: Schema.Literal("workspace"),
  action: Schema.Literals(["visit", "read", "enable", "disable"]),
  mode: OctantMode,
  threadId: GuidString,
  view: WorkspaceView,
}).check(Schema.makeFilter((input) => input.view !== "review" || input.mode === "code"));
export type WorkspaceCommand = typeof WorkspaceCommand.Type;
const WorkspaceStatus = Schema.Struct({ kind: Schema.Literal("workspace-status") });
const Resume = Schema.Struct({ kind: Schema.Literal("resume"), requestId: GuidString });
export const WorkspaceContinuity = Schema.Struct({
  enabled: Schema.Boolean,
  lastDevice: Schema.optional(Schema.String),
  recent: Schema.optional(
    Schema.Struct({
      requestId: GuidString,
      title: Schema.String,
      device: Schema.String,
      view: WorkspaceView,
      mode: OctantMode,
    }),
  ),
});
export type WorkspaceContinuity = typeof WorkspaceContinuity.Type;

const Answer = Schema.Struct({
  kind: Schema.Literals(["open", "open-with-draft", "dismiss"]),
  requestId: GuidString,
});
export const decodeDesktopContinuationCommand = Schema.decodeUnknownSync(
  Schema.Union([
    WorkspaceCommand,
    WorkspaceStatus,
    Resume,
    Schema.Struct({ kind: Schema.Literal("phones") }),
    Schema.Struct({
      kind: Schema.Literal("offer"),
      deviceId: GuidString,
      target: DesktopContinuationTarget,
      draftText: Schema.optional(DraftText),
    }),
    Schema.Struct({ kind: Schema.Literal("take") }),
    Answer,
  ]),
  STRICT_DECODE_OPTIONS,
);
export const DesktopContinuationOffer = Schema.Struct({
  requestId: GuidString,
  title: Schema.String,
  destination: Schema.Literals(["thread", "turn", "diff"]),
  hasDraft: Schema.optional(Schema.Literal(true)),
});
export type DesktopContinuationOffer = typeof DesktopContinuationOffer.Type;

export const DesktopContinuation = Schema.Struct({
  target: DesktopContinuationTarget,
  title: Schema.String,
  projectId: Schema.optional(GuidString),
  draftText: Schema.optional(DraftText),
  view: Schema.optional(WorkspaceView),
});
export type DesktopContinuation = typeof DesktopContinuation.Type;
export const DesktopContinuationReceipt = Schema.Struct({ status: Schema.Literal("offered") });

export const ContinuationPhones = Schema.Array(
  Schema.Struct({ deviceId: GuidString, name: Schema.String }),
);
export const decodePhoneContinuationAnswer = Schema.decodeUnknownSync(
  Schema.Union([Answer, WorkspaceCommand, WorkspaceStatus, Resume]),
  STRICT_DECODE_OPTIONS,
);
