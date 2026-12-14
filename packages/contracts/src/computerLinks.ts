import { Schema } from "effect";
import { HubMemberId, PeerProjectScope } from "./hubAndSpokes";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { ProjectId } from "./projects";

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const version = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** Public fields of a host, read over an existing owner connection. */
export const ComputerEndpoint = Schema.Struct({
  id: HubMemberId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  origin: Schema.String.check(Schema.isMaxLength(320)),
  pin: digest,
  fingerprint: digest,
});
export type ComputerEndpoint = typeof ComputerEndpoint.Type;

export const ComputerLinkAccess = Schema.Struct({
  incoming: Schema.Literals(["off", "view", "ask", "full"]),
  outgoing: Schema.Boolean,
  projects: PeerProjectScope,
  sendMoves: Schema.Boolean,
  receiveMoves: Schema.Boolean,
  expiresAt: Schema.optional(UtcTimestamp),
});
export type ComputerLinkAccess = typeof ComputerLinkAccess.Type;

export const ComputerLinkCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("inspect") }),
  Schema.Struct({ kind: Schema.Literal("revoke"), id: HubMemberId, expectedVersion: version }),
  Schema.Struct({
    kind: Schema.Literal("approve"),
    peer: ComputerEndpoint,
    access: ComputerLinkAccess,
    expectedVersion: version,
  }),
]);
export type ComputerLinkCommand = typeof ComputerLinkCommand.Type;
export const decodeComputerLinkCommand = Schema.decodeUnknownSync(
  ComputerLinkCommand,
  STRICT_DECODE_OPTIONS,
);

export const COMPUTER_LINK_CHANGED = "remote.computer-link-changed@1";
export const ComputerLinkChanged = Schema.Struct({
  localId: HubMemberId,
  localKey: digest,
  peer: ComputerEndpoint,
  /** A revocation supersedes all grants, including older introductions. */
  access: Schema.NullOr(ComputerLinkAccess),
  changedAt: UtcTimestamp,
});
export type ComputerLinkChanged = typeof ComputerLinkChanged.Type;
export const decodeComputerLinkChanged = Schema.decodeUnknownSync(
  ComputerLinkChanged,
  STRICT_DECODE_OPTIONS,
);

export const ComputerLinkInventory = Schema.Struct({
  endpoint: Schema.NullOr(ComputerEndpoint),
  projects: Schema.Array(Schema.Struct({ id: ProjectId, name: Schema.String })),
  links: Schema.Array(
    Schema.Struct({ peer: ComputerEndpoint, access: Schema.NullOr(ComputerLinkAccess), version }),
  ),
});
export type ComputerLinkInventory = typeof ComputerLinkInventory.Type;
export const decodeComputerLinkInventory = Schema.decodeUnknownSync(
  ComputerLinkInventory,
  STRICT_DECODE_OPTIONS,
);
