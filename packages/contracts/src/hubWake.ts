import { Schema } from "effect";
import { GuidString, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ComputerWakeMode } from "./computerLinks";
import { UtcTimestamp } from "./events";
import { HubMemberId } from "./hubAndSpokes";

const unique = <A>(items: ReadonlyArray<A>) => new Set(items.map(String)).size === items.length;
const uniqueMessage = { message: "Entries must not repeat." };

/**
 * The id a computer (`spoke` in these names) makes up for one routine when it
 * tells the linked computer that wakes it (`hub`) when the routine next runs.
 * Random per computer and mapped back only there, so
 * it names nothing: not the routine's own id, its Project, or its schedule.
 */
export const WakeRoutineId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{22,64}$/)),
  Schema.brand("WakeRoutineId"),
);
export type WakeRoutineId = typeof WakeRoutineId.Type;

/** A hardware (MAC) address as six lowercase hex pairs joined by colons. */
export const HardwareAddress = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/),
);
export type HardwareAddress = typeof HardwareAddress.Type;

/** One routine's next occurrence, as the hub learns it: an opaque id and a time. */
export const HubWakeTime = Schema.Struct({
  routineId: WakeRoutineId,
  nextAt: UtcTimestamp,
});
export type HubWakeTime = typeof HubWakeTime.Type;

/** How many routine times one computer reports. */
export const HUB_WAKE_MAX_TIMES_PER_SPOKE = 256;

const HubWakeSequence = PositiveInt;

const wakeTimes = Schema.Array(HubWakeTime).check(
  Schema.isMaxLength(HUB_WAKE_MAX_TIMES_PER_SPOKE),
  Schema.makeFilter((times) => unique(times.map((time) => time.routineId)), uniqueMessage),
);

/** A nudge names only the opaque id and the occurrence it is for. */
export const HubWakeNudge = Schema.Struct({
  routineId: WakeRoutineId,
  occurrenceAt: UtcTimestamp,
});
export type HubWakeNudge = typeof HubWakeNudge.Type;

// The reporting computer waits for a fresh offer before sending any schedule.
export const DirectWakeOffer = Schema.Struct({
  ticket: GuidString,
  version: PositiveInt,
  mode: ComputerWakeMode,
});
export const DirectWakeReport = Schema.Struct({
  ownerVersion: PositiveInt,
  times: wakeTimes,
  hardwareAddress: Schema.optional(HardwareAddress),
  expiresAt: Schema.optional(UtcTimestamp),
});
export type DirectWakeReport = typeof DirectWakeReport.Type;
export const DirectWakeRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("check"), ownerVersion: PositiveInt }),
  Schema.Struct({ kind: Schema.Literal("withdraw"), ownerVersion: PositiveInt }),
  Schema.Struct({ kind: Schema.Literal("report"), ticket: GuidString, report: DirectWakeReport }),
  Schema.Struct({
    kind: Schema.Literal("nudge"),
    ownerVersion: PositiveInt,
    senderVersion: PositiveInt,
    ...HubWakeNudge.fields,
  }),
]);
export type DirectWakeRequest = typeof DirectWakeRequest.Type;
export const decodeDirectWakeRequest = Schema.decodeUnknownSync(
  DirectWakeRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeDirectWakeReport = Schema.decodeUnknownSync(
  DirectWakeReport,
  STRICT_DECODE_OPTIONS,
);
export const decodeDirectWakeOffer = Schema.decodeUnknownSync(
  DirectWakeOffer,
  STRICT_DECODE_OPTIONS,
);

/** One computer's wake times as the computer that wakes it holds them. */
export const HubWakeSpokeTimes = Schema.Struct({
  memberId: HubMemberId,
  times: wakeTimes,
  hardwareAddress: Schema.optional(HardwareAddress),
  /** The sequence of the report these times came from, when they came from one. */
  sequence: Schema.optional(HubWakeSequence),
});
export type HubWakeSpokeTimes = typeof HubWakeSpokeTimes.Type;

export const HubWakeResult = Schema.Literals(["nudged", "ignored", "refused", "unreachable"]);
export type HubWakeResult = typeof HubWakeResult.Type;
