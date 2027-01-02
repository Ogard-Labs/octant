import { Schema } from "effect";
import { ArtifactKind } from "./artifactLibrary";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

const Key = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,128}$/));
const Label = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(4096));
const Reference = Schema.Struct({
  id: Key,
  generation: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export const ArtifactDestination = Schema.Struct({
  ...Reference.fields,
  name: Label,
  online: Schema.optional(Schema.Boolean),
});
export type ArtifactDestination = typeof ArtifactDestination.Type;
export const ArtifactOutputFormat = Schema.Literals([
  "auto",
  "docx",
  "xlsx",
  "pptx",
  "csv",
  "markdown",
  "html",
  "pdf",
  "png",
  "original",
  "bundle",
]);
export type ArtifactOutputFormat = typeof ArtifactOutputFormat.Type;
export const ArtifactTarget = Schema.Struct({
  ...Reference.fields,
  layout: Schema.String.check(Schema.isMaxLength(256)),
  format: ArtifactOutputFormat,
  cadence: Schema.Literals(["manual", "versioned", "latest"]),
});
export type ArtifactTarget = typeof ArtifactTarget.Type;
export const ArtifactRoute = Schema.Struct({
  projectId: Schema.optional(Key),
  kind: Schema.optional(ArtifactKind),
  artifactId: Schema.optional(Key),
  includeUnfiled: Schema.Boolean,
  enabled: Schema.Boolean,
  keepMirror: Schema.Boolean,
  targets: Schema.Array(ArtifactTarget).check(Schema.isMaxLength(8)),
}).check(
  Schema.makeFilter(
    (rule) =>
      (!rule.enabled || rule.targets.length > 0) &&
      !(rule.projectId && rule.includeUnfiled) &&
      !(rule.artifactId && (rule.projectId || rule.kind)) &&
      new Set(rule.targets.map((t) => t.id)).size === rule.targets.length,
  ),
);
export type ArtifactRoute = typeof ArtifactRoute.Type;
const Named = Schema.Struct({ id: Key, name: Label });
const Version = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const ArtifactDeliveryStatus = Schema.Literals([
  "saved-local",
  "saved-online",
  "conflict",
  "unavailable",
  "unconfirmed",
  "unsupported",
  "paused",
]);
export const ArtifactRoutingView = Schema.Struct({
  version: Version,
  rules: Schema.Array(ArtifactRoute).check(Schema.isMaxLength(64)),
  destinations: Schema.Array(ArtifactDestination),
  projects: Schema.Array(Named),
  artifacts: Schema.Array(
    Schema.Struct({
      ...Named.fields,
      projectId: Schema.NullOr(Key),
      kind: ArtifactKind,
      unsaved: Schema.Boolean,
    }),
  ),
  receipts: Schema.Array(
    Schema.Struct({
      id: Key,
      destination: Key,
      source: Key,
      sequence: Version,
      status: ArtifactDeliveryStatus,
      at: Label,
    }),
  ),
  review: Schema.optional(
    Schema.Struct({ id: Key, paths: Schema.Array(Label), warnings: Schema.Array(Label) }),
  ),
});
export type ArtifactRoutingView = typeof ArtifactRoutingView.Type;
export const ArtifactRoutingCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("review"), version: Version, rule: ArtifactRoute }),
  Schema.Struct({ kind: Schema.Literal("confirm"), version: Version, id: Key }),
  Schema.Struct({ kind: Schema.Literals(["pause", "remove"]), version: Version, index: Version }),
  Schema.Struct({
    kind: Schema.Literal("review-file"),
    version: Version,
    artifactId: Key,
    index: Version,
  }),
]);
export type ArtifactRoutingCommand = typeof ArtifactRoutingCommand.Type;
export const decodeArtifactRoutingCommand = Schema.decodeUnknownSync(
  ArtifactRoutingCommand,
  STRICT_DECODE_OPTIONS,
);
