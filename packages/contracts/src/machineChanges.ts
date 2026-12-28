import { THREAD_NAVIGATION_TOPIC } from "./threadProtocol";
import { Schema } from "effect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

export const MachineChangeTopic = Schema.Literals([
  THREAD_NAVIGATION_TOPIC.text,
  THREAD_NAVIGATION_TOPIC.folder,
  THREAD_NAVIGATION_TOPIC.checkout,
  "projects",
  "extensions",
  "computer-use",
  "image-jobs",
  "browser-captures",
  "tool-approvals",
  "thread-follow-ups",
  "thread-message-queue",
  "todos",
  "canvas-choice-answers",
  "access-activity",
  "change-notices",
]);
export type MachineChangeTopic = typeof MachineChangeTopic.Type;

/**
 * The host process a frame's sequence belongs to, minted at every start.
 * Sequences restart at 1 with each process, so a cursor is only meaningful
 * with the epoch it came from: without it, a client's cursor from before a
 * restart that sat at or below the new head was accepted and the changes
 * between were missed. Optional so a client still reads an older host.
 */
export const MachineChangeEpoch = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,64}$/));
export type MachineChangeEpoch = typeof MachineChangeEpoch.Type;

export const MachineChangeFrame = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("changed"),
    sequence: PositiveInt,
    topics: Schema.Array(MachineChangeTopic).check(Schema.isMaxLength(15)),
    // Work defaults share the navigation notice for compatibility. If absent,
    // a reader must assume any Work navigation change can include a save.
    workSettingsChanged: Schema.optional(Schema.Boolean),
    epoch: Schema.optional(MachineChangeEpoch),
  }),
  Schema.Struct({
    kind: Schema.Literal("snapshot-required"),
    sequence: NonNegativeInt,
    epoch: Schema.optional(MachineChangeEpoch),
  }),
]);
export type MachineChangeFrame = typeof MachineChangeFrame.Type;

export const decodeMachineChangeFrame = Schema.decodeUnknownSync(
  MachineChangeFrame,
  STRICT_DECODE_OPTIONS,
);
