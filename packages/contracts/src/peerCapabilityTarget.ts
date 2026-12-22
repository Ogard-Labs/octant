import { Schema } from "effect";
import { NonNegativeInt } from "./schemaPrimitives";

/** Model facts shared by linked-computer capabilities and the composer's agent picker. */
export const PeerCapabilityModelOption = Schema.Union([
  Schema.Struct({
    id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    kind: Schema.Literal("selection"),
    values: Schema.Array(Schema.String.check(Schema.isMaxLength(256))).check(
      Schema.isMaxLength(64),
    ),
    defaultValue: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  }),
  Schema.Struct({
    id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    kind: Schema.Literal("boolean"),
    values: Schema.Array(Schema.Boolean).check(Schema.isMaxLength(4)),
    defaultValue: Schema.optional(Schema.Boolean),
  }),
]);
export type PeerCapabilityModelOption = typeof PeerCapabilityModelOption.Type;

export const PeerCapabilityModel = Schema.Struct({
  id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  options: Schema.optional(Schema.Array(PeerCapabilityModelOption).check(Schema.isMaxLength(32))),
});
export type PeerCapabilityModel = typeof PeerCapabilityModel.Type;

export const PeerCapabilityTarget = Schema.Struct({
  providerInstanceId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  driverKind: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  modelIds: Schema.Array(Schema.String.check(Schema.isMaxLength(256))).check(
    Schema.isMaxLength(512),
  ),
  reasoningByModel: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Array(Schema.String.check(Schema.isMaxLength(64))).check(Schema.isMaxLength(32)),
    ),
  ),
  models: Schema.optional(Schema.Array(PeerCapabilityModel).check(Schema.isMaxLength(512))),
  omittedModels: Schema.optional(NonNegativeInt),
});
export type PeerCapabilityTarget = typeof PeerCapabilityTarget.Type;
