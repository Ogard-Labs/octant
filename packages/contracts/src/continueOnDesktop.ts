import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { CodeCheckoutId, CodeDigest, CodeRelativePath } from "./checkoutThreads";
import { ThreadRoute } from "./threadRoute";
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

/**
 * A design on a Canvas the thread made, for a phone to open. It names a place
 * only: the phone reads the Canvas under its own pairing's read authority and
 * runs a running design through its own single-use ticket, as it does from
 * the thread. Only a window on the computer sends one; a phone never does.
 */
export const ContinuationDesign = Schema.Struct({
  canvasId: GuidString,
  blockId: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(128),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  ),
});
export type ContinuationDesign = typeof ContinuationDesign.Type;

/** A location only. The host supplies the title and Project, never the sending screen. */
export const DesktopContinuationTarget = Schema.Struct({
  mode: ThreadRoute,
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
  canvas: Schema.optional(ContinuationDesign),
}).check(
  Schema.makeFilter(
    (target) =>
      (!target.message ||
        (target.turnId !== undefined &&
          (target.mode === THREAD_ROUTE.text) === (target.message.contentId !== undefined))) &&
      (target.diff === undefined ||
        (target.mode === THREAD_ROUTE.checkout && target.turnId === undefined)) &&
      (target.canvas === undefined || (target.turnId === undefined && target.diff === undefined)),
  ),
);
export type DesktopContinuationTarget = typeof DesktopContinuationTarget.Type;
export const decodeDesktopContinuationTarget = Schema.decodeUnknownSync(
  DesktopContinuationTarget,
  STRICT_DECODE_OPTIONS,
);

/** Where a place opens: the destination an offer names before anyone takes it. */
export function continuationDestination(
  target: DesktopContinuationTarget,
): "thread" | "turn" | "diff" | "design" {
  return target.canvas ? "design" : target.diff ? "diff" : target.turnId ? "turn" : "thread";
}

/** A place a phone sends to the computer: never a design, which only a window sends. */
const PhoneSentTarget = DesktopContinuationTarget.check(
  Schema.makeFilter((target) => target.canvas === undefined),
);
const DraftText = Schema.String.check(Schema.makeFilter((text) => text.trim().length > 0));
export const decodeDesktopOffer = Schema.decodeUnknownSync(
  Schema.Union([
    PhoneSentTarget,
    Schema.Struct({
      kind: Schema.Literal("offer"),
      target: PhoneSentTarget,
      draftText: DraftText,
    }),
  ]),
  STRICT_DECODE_OPTIONS,
);

const WorkspaceView = Schema.Literals(["conversation", "review"]);
const WorkspaceCommand = Schema.Struct({
  kind: Schema.Literal("workspace"),
  action: Schema.Literals(["visit", "read", "enable", "disable"]),
  mode: ThreadRoute,
  threadId: GuidString,
  view: WorkspaceView,
}).check(
  Schema.makeFilter((input) => input.view !== "review" || input.mode === THREAD_ROUTE.checkout),
);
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
      mode: ThreadRoute,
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
    }).check(
      // A design is offered as a place alone, never with a draft beside it.
      Schema.makeFilter(
        (input) => input.target.canvas === undefined || input.draftText === undefined,
      ),
    ),
    Schema.Struct({ kind: Schema.Literal("take") }),
    Answer,
  ]),
  STRICT_DECODE_OPTIONS,
);
export const DesktopContinuationOffer = Schema.Struct({
  requestId: GuidString,
  title: Schema.String,
  destination: Schema.Literals(["thread", "turn", "diff", "design"]),
  hasDraft: Schema.optional(Schema.Literal(true)),
});
export type DesktopContinuationOffer = typeof DesktopContinuationOffer.Type;

export const DesktopContinuation = Schema.Struct({
  target: DesktopContinuationTarget,
  title: Schema.String,
  projectId: Schema.optional(GuidString),
  draftText: Schema.optional(DraftText),
  view: Schema.optional(WorkspaceView),
}).check(
  Schema.makeFilter((input) => input.target.canvas === undefined || input.draftText === undefined),
);
export type DesktopContinuation = typeof DesktopContinuation.Type;
export const DesktopContinuationReceipt = Schema.Struct({ status: Schema.Literal("offered") });

export const ContinuationPhones = Schema.Array(
  Schema.Struct({ deviceId: GuidString, name: Schema.String }),
);
export const decodePhoneContinuationAnswer = Schema.decodeUnknownSync(
  Schema.Union([Answer, WorkspaceCommand, WorkspaceStatus, Resume]),
  STRICT_DECODE_OPTIONS,
);
