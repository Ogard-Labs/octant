import { Schema } from "effect";
import {
  CANVAS_SCHEMA_VERSION,
  CanvasDefinition,
  canvasCarriesNoLaterFloor,
  canvasLaterFloorMessage,
} from "./canvas";
import {
  CONNECT_SHARED_MAX_THING_BYTES,
  CONNECT_SHARED_MOST,
  ConnectSharedId,
} from "./connectShared";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// What the locked file of a version of a shared artifact holds: the artifact
// without where it was made, and what it shows. Rules:
// docs/design/connect-shared-artifacts.md, "The files" and "What goes along".

export const CONNECT_SHARED_VERSION_FORMAT = "octant.share-version/1" as const;

const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

const { blocks, designSystem, directions, document, schemaVersion, title } =
  CanvasDefinition.fields;

/**
 * An artifact as it leaves its owner's computer. Who and what made it, its
 * sources, how it was asked to be presented and how its agent's edits are held
 * are not in it.
 */
export const ConnectSharedArtifact = Schema.Struct({
  schemaVersion,
  title,
  designSystem,
  document,
  directions,
  blocks,
}).check(
  Schema.makeFilter((artifact) =>
    canvasCarriesNoLaterFloor(artifact) ? true : canvasLaterFloorMessage(artifact),
  ),
);
export type ConnectSharedArtifact = typeof ConnectSharedArtifact.Type;

/** What a version shows, by the name that its text has for it, and how to open it. */
export const ConnectSharedShown = Schema.Struct({
  name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(1_200)),
  /** Its number in the book. */
  thing: PositiveInt,
  sha256: Digest,
  bytes: PositiveInt.check(Schema.isLessThanOrEqualTo(CONNECT_SHARED_MAX_THING_BYTES)),
  /** 32 random bytes that its pieces are locked by. */
  secret: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)),
});
export type ConnectSharedShown = typeof ConnectSharedShown.Type;

export const ConnectSharedVersionText = Schema.Struct({
  format: Schema.Literal(CONNECT_SHARED_VERSION_FORMAT),
  share: ConnectSharedId,
  /** By which the owner's other computers find the version among their own. */
  own: Schema.optional(Digest),
  artifact: ConnectSharedArtifact,
  shows: Schema.Array(ConnectSharedShown).check(Schema.isMaxLength(CONNECT_SHARED_MOST.shown)),
});
export type ConnectSharedVersionText = typeof ConnectSharedVersionText.Type;

const decodeText = Schema.decodeUnknownSync(ConnectSharedVersionText, STRICT_DECODE_OPTIONS);
export const decodeConnectSharedArtifact = Schema.decodeUnknownSync(
  ConnectSharedArtifact,
  STRICT_DECODE_OPTIONS,
);

const canonical = (value: object): string => `${JSON.stringify(value, null, 2)}\n`;

/** Decoding puts the keys in the order the contract declares, so everybody writes the same text. */
export const encodeConnectSharedVersionText = (text: ConnectSharedVersionText): string =>
  canonical(decodeText(JSON.parse(JSON.stringify(text))));

/** Throws unless the text is a version, and is written the one way there is. */
export function decodeConnectSharedVersionText(text: string): ConnectSharedVersionText {
  const version = decodeText(JSON.parse(text));
  if (canonical(version) !== text) throw new Error("A shared version is not in its one form.");
  return version;
}

/** Whether the artifact in a text is of a newer format than this Octant knows. */
export function isLaterConnectSharedVersion(text: string): boolean {
  try {
    const version = JSON.parse(text) as {
      readonly artifact?: { readonly schemaVersion?: unknown };
    } | null;
    const floor = version?.artifact?.schemaVersion;
    return typeof floor === "number" && floor > CANVAS_SCHEMA_VERSION;
  } catch {
    return false;
  }
}
