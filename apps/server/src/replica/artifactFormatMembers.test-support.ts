/**
 * The member listing of the artifact format reference
 * (`docs/design/artifact-format.md`): every structure an entry, a bundle, a
 * comment change, or a choice-answer change is made of, with its keys in the
 * order the contracts declare them.
 *
 * A host writes these structures by decoding them, and decoding puts a
 * structure's keys in declared order. A content hash and a signature are
 * taken over the bytes that result. So the order of a struct's fields in a
 * contract is part of the format: moving one changes the bytes of every
 * document already written that carries it, and a store then holds entries
 * this build no longer reads. The vectors pin that for the handful of block
 * kinds their sample uses. This listing pins it for every kind, and tells a
 * writer in another codebase the order to write in.
 *
 * An entry's own keys are written by `encodeReplicaEntry`, which states
 * their order itself: `format`, `kind`, and `origin` first, whatever order a
 * contract declares those three in, and then the keys of the kind. The
 * listing puts the same three first and takes the rest as declared, and the
 * test holds every record of the vectors, which that function wrote, to it.
 *
 * The checked-in copy is `docs/design/fixtures/artifact-format/members.json`.
 * It follows the contracts: it is rewritten whenever a kind or a field is
 * added, and the diff of that file is the change to the format.
 */

import { SchemaAST } from "effect";
import { ArtifactBundle } from "@octant/contracts/artifact-bundle";
import {
  CANVAS_SCHEMA_VERSION,
  CANVAS_VERSION_FLOORS,
  CanvasBlock,
  CanvasDefinition,
} from "@octant/contracts/canvas";
import {
  ReplicaChoiceAnswerChange,
  ReplicaCommentChange,
  ReplicaEntry,
} from "@octant/contracts/replica-entry";
import { artifactKindForBlocks, type ArtifactKindBlockSample } from "@octant/domain";

/** The layout of the members file. It changes only when the notation below does. */
export const ARTIFACT_FORMAT_MEMBERS_KIT = 1;

/**
 * One shape as the listing states it.
 *
 * - `{ "keys": [[name, shape], ...] }` is a structure: its keys in declared
 *   order, each with the shape of its value. A name ending in `?` is optional,
 *   and the name `[string]` stands for the keys of a map, which have no
 *   declared order. The order is that of a JSON array, which every reader
 *   keeps. The members of a JSON object have no order, and common tools
 *   reorder them, so no order in this file rides on one.
 * - A list holding one shape is a list of that shape, of any length.
 * - `{ "one of": [...] }` is a choice between shapes.
 * - A text is a JSON type (`string`, `number`, `boolean`, `null`), a literal,
 *   alternatives joined by ` | `, `1 to canvasSchemaVersion` for a schema
 *   version, or `<name>` for another section of the file: `<bundle>` and
 *   `<definition>` for those two, and `<block>`, `<commentChange>`, and
 *   `<choiceAnswerChange>` for one shape of `blocks`, `commentChanges`, and
 *   `choiceAnswerChanges`. A literal is text
 *   in single quotes, or a number, `true`, or `false` written as it is: a bare
 *   `true` admits `true` alone.
 */
export type ArtifactFormatShape =
  | string
  | readonly [ArtifactFormatShape]
  | ArtifactFormatStructure
  | ArtifactFormatChoice;

/** A structure: its keys in declared order, each with the shape of its value. */
export interface ArtifactFormatStructure {
  readonly keys: ReadonlyArray<readonly [name: string, shape: ArtifactFormatShape]>;
}

/** A choice between shapes. */
export interface ArtifactFormatChoice {
  readonly "one of": ReadonlyArray<ArtifactFormatShape>;
}

/** The name the listing gives the keys of a map. */
export const ARTIFACT_FORMAT_MAP_KEYS = "[string]";

export interface ArtifactFormatMembers {
  readonly kit: number;
  /** The latest Canvas schema version the contracts read and write. */
  readonly canvasSchemaVersion: number;
  /** What a document may carry only from a version on, in the order the schema checks them. */
  readonly floors: ReadonlyArray<{ readonly since: number; readonly requirement: string }>;
  readonly bundle: ArtifactFormatShape;
  readonly definition: ArtifactFormatShape;
  /** By block kind. */
  readonly blocks: Readonly<Record<string, ArtifactFormatShape>>;
  /** The `change` of a `canvas-comment` entry, by its kind. */
  readonly commentChanges: Readonly<Record<string, ArtifactFormatShape>>;
  /** The `change` of a `canvas-choice-answer` entry, by its kind. */
  readonly choiceAnswerChanges: Readonly<Record<string, ArtifactFormatShape>>;
  /** An entry's own keys, by its kind, from `format` on. */
  readonly entries: Readonly<Record<string, ArtifactFormatShape>>;
  /**
   * What an artifact mostly is, as a library reads it from the blocks of the
   * version it shows. The reference states how the counts settle.
   */
  readonly artifactKinds: {
    /** By block kind: what a block of that kind counts toward, or null when it counts toward nothing. */
    readonly counts: Readonly<Record<string, string | null>>;
    /** A design block counts by what it carries: the first of these that applies. */
    readonly design: ReadonlyArray<{ readonly carries: string; readonly counts: string }>;
    /** Lists of block kinds, each with the kind an artifact of those blocks is. */
    readonly examples: ReadonlyArray<{
      readonly blocks: ReadonlyArray<string>;
      readonly kind: string;
    }>;
  };
}

/** How the listing writes a block's or a document's schema version. */
export const ARTIFACT_FORMAT_VERSION_RANGE = "1 to canvasSchemaVersion";

/** Whether a shape is a list of one shape. */
export function isArtifactFormatList(
  shape: ArtifactFormatShape,
): shape is readonly [ArtifactFormatShape] {
  return Array.isArray(shape);
}

/** Whether a shape is a structure. */
export function isArtifactFormatStructure(
  shape: ArtifactFormatShape,
): shape is ArtifactFormatStructure {
  // A list is an object too, and has a method of this name.
  return typeof shape === "object" && !isArtifactFormatList(shape) && "keys" in shape;
}

/** Whether a shape is a choice between shapes. */
export function isArtifactFormatChoice(shape: ArtifactFormatShape): shape is ArtifactFormatChoice {
  return typeof shape === "object" && !isArtifactFormatList(shape) && "one of" in shape;
}

/** The alternatives of a choice between shapes, or the shape itself when it is not one. */
export function artifactFormatShapeForms(
  shape: ArtifactFormatShape,
): ReadonlyArray<ArtifactFormatShape> {
  return isArtifactFormatChoice(shape) ? shape["one of"] : [shape];
}

type Sections = ReadonlyMap<SchemaAST.AST, string>;

function literalText(literal: unknown): string {
  if (typeof literal === "string") return `'${literal}'`;
  if (typeof literal === "number" || typeof literal === "boolean") return String(literal);
  throw new Error(`The member listing has no text for the literal ${String(literal)}.`);
}

function isVersionRange(types: ReadonlyArray<SchemaAST.AST>): boolean {
  return (
    types.length === CANVAS_SCHEMA_VERSION &&
    types.every((type, index) => type._tag === "Literal" && type.literal === index + 1)
  );
}

function sameShape(left: ArtifactFormatShape, right: ArtifactFormatShape): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * The shape of one schema node. It throws on anything it cannot state, so a
 * contract that starts to use a construct this listing has no text for fails
 * the test instead of being listed wrongly.
 */
function shapeOf(ast: SchemaAST.AST, sections: Sections, optional = false): ArtifactFormatShape {
  const section = sections.get(ast);
  if (section !== undefined) return `<${section}>`;
  // A transformed field is written in another form than it decodes to, and
  // the host writes what it decoded; the listing would describe neither.
  if (ast.encoding !== undefined) {
    throw new Error("The member listing cannot state a field that is transformed on decode.");
  }
  switch (ast._tag) {
    case "String":
      return "string";
    case "Number":
      return "number";
    case "Boolean":
      return "boolean";
    case "Null":
      return "null";
    case "Literal":
      return literalText(ast.literal);
    case "Union": {
      if (isVersionRange(ast.types)) return ARTIFACT_FORMAT_VERSION_RANGE;
      // An optional key is left out when it has no value, so `undefined` is
      // not one of the things it can be written as.
      const types = ast.types
        .filter((type) => !(optional && type._tag === "Undefined"))
        .map((type) => shapeOf(type, sections));
      const [only] = types;
      if (types.length === 1 && only !== undefined) return only;
      return types.every((type) => typeof type === "string")
        ? types.join(" | ")
        : { "one of": types };
    }
    case "Arrays": {
      const [rest, ...later] = ast.rest;
      if (later.length > 0) {
        throw new Error("The member listing cannot state a list with fixed places after its rest.");
      }
      const places = ast.elements.map((element) => shapeOf(element, sections));
      const item = rest === undefined ? undefined : shapeOf(rest, sections);
      // A list that must have a first item declares that item as a place.
      if (item !== undefined && places.every((place) => sameShape(place, item))) return [item];
      throw new Error("The member listing cannot state a list with a shape of its own per place.");
    }
    case "Objects": {
      const keys: Array<readonly [string, ArtifactFormatShape]> = [];
      for (const signature of ast.propertySignatures) {
        if (typeof signature.name !== "string") {
          throw new Error("The member listing cannot state a key that is not text.");
        }
        // A declared key that ends as an optional one is marked, or reads as
        // a map's, would be taken for what it is not.
        if (signature.name.endsWith("?") || signature.name === ARTIFACT_FORMAT_MAP_KEYS) {
          throw new Error(`The member listing cannot state a key named ${signature.name}.`);
        }
        const absent = SchemaAST.isOptional(signature.type);
        keys.push([
          absent ? `${signature.name}?` : signature.name,
          shapeOf(signature.type, sections, absent),
        ]);
      }
      for (const index of ast.indexSignatures) {
        if (shapeOf(index.parameter, sections) !== "string") {
          throw new Error("The member listing cannot state a map whose keys are not text.");
        }
        keys.push([ARTIFACT_FORMAT_MAP_KEYS, shapeOf(index.type, sections)]);
      }
      return { keys };
    }
    default:
      throw new Error(`The member listing has no text for a ${ast._tag} field.`);
  }
}

function structuresOf(ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Objects> {
  if (ast._tag === "Objects") return [ast];
  if (ast._tag === "Union") return ast.types.flatMap(structuresOf);
  throw new Error(`The member listing expected a structure and found a ${ast._tag}.`);
}

function kindOf(structure: SchemaAST.Objects): string {
  const kind = structure.propertySignatures.find((signature) => signature.name === "kind")?.type;
  if (kind?._tag !== "Literal" || typeof kind.literal !== "string") {
    throw new Error("The member listing expected every structure of a union to name its kind.");
  }
  return kind.literal;
}

/** The structures of a union by their `kind`; a kind with several forms is a choice between them. */
function byKind(
  ast: SchemaAST.AST,
  sections: Sections,
): Readonly<Record<string, ArtifactFormatShape>> {
  const forms = new Map<string, ArtifactFormatShape[]>();
  for (const structure of structuresOf(ast)) {
    const kind = kindOf(structure);
    forms.set(kind, [...(forms.get(kind) ?? []), shapeOf(structure, sections)]);
  }
  return Object.fromEntries(
    [...forms].map(([kind, shapes]) => {
      const [only] = shapes;
      return [kind, shapes.length === 1 && only !== undefined ? only : { "one of": shapes }];
    }),
  );
}

/** The keys every entry starts with, in the order `encodeReplicaEntry` writes them. */
const ENTRY_HEAD: ReadonlyArray<string> = ["format", "kind", "origin"];

/** An entry's own keys by its kind: the head first, then the keys of the kind as declared. */
function entriesByKind(sections: Sections): Readonly<Record<string, ArtifactFormatShape>> {
  return Object.fromEntries(
    Object.entries(byKind(ReplicaEntry.ast, sections)).map(([kind, shape]) => {
      if (!isArtifactFormatStructure(shape)) {
        throw new Error(`The member listing expected one form of a ${kind} entry.`);
      }
      const head = ENTRY_HEAD.map((name) => {
        const key = shape.keys.find(([candidate]) => candidate === name);
        if (key === undefined) throw new Error(`A ${kind} entry declares no ${name}.`);
        return key;
      });
      const rest = shape.keys.filter(([name]) => !ENTRY_HEAD.includes(name));
      return [kind, { keys: [...head, ...rest] }];
    }),
  );
}

/**
 * What one block counts toward, asked of the host's own reading: alone, and
 * beside one block of two kinds that count. A block that counts toward
 * nothing leaves the other block's kind standing both times.
 */
function countsToward(sample: ArtifactKindBlockSample): string | null {
  const alone = artifactKindForBlocks([sample]);
  const besideChart = artifactKindForBlocks([sample, { kind: "chart" }]);
  const besideTable = artifactKindForBlocks([sample, { kind: "table" }]);
  return alone === "document" && besideChart === "chart" && besideTable === "table" ? null : alone;
}

/** Lists that show how the counts settle: nothing counted, one kind, a clear lead, and a near tie. */
const ARTIFACT_KIND_EXAMPLES: ReadonlyArray<ReadonlyArray<ArtifactKindBlockSample["kind"]>> = [
  [],
  ["heading", "link", "divider"],
  ["chart"],
  ["heading", "chart", "status"],
  ["chart", "table"],
  ["chart", "chart", "table"],
  ["chart", "chart", "chart", "table", "table"],
  ["metric", "timeline", "table"],
  ["rich-text", "callout", "diagram"],
  ["chart", "table", "diagram"],
  ["chart", "chart", "chart", "chart", "table", "table", "diagram", "diagram"],
];

function artifactKinds(): ArtifactFormatMembers["artifactKinds"] {
  const kinds = [...new Set(CanvasBlock.members.map((member) => member.fields.kind.literal))];
  return {
    counts: Object.fromEntries(kinds.map((kind) => [kind, countsToward({ kind })])),
    design: [
      { carries: "motion", sample: { kind: "design" as const, motion: {} } },
      { carries: "runsScript: true", sample: { kind: "design" as const, runsScript: true } },
      { carries: "neither", sample: { kind: "design" as const } },
    ].map(({ carries, sample }) => ({ carries, counts: artifactKindForBlocks([sample]) })),
    examples: ARTIFACT_KIND_EXAMPLES.map((blocks) => ({
      blocks,
      kind: artifactKindForBlocks(blocks.map((kind) => ({ kind }))),
    })),
  };
}

/** The member listing as the contracts declare it today. */
export function buildArtifactFormatMembers(): ArtifactFormatMembers {
  const block: Sections = new Map([[CanvasBlock.ast, "block"]]);
  const definition: Sections = new Map([[CanvasDefinition.ast, "definition"]]);
  const none: Sections = new Map();
  const carried: Sections = new Map<SchemaAST.AST, string>([
    [ArtifactBundle.ast, "bundle"],
    [ReplicaCommentChange.ast, "commentChange"],
    [ReplicaChoiceAnswerChange.ast, "choiceAnswerChange"],
  ]);
  return {
    kit: ARTIFACT_FORMAT_MEMBERS_KIT,
    canvasSchemaVersion: CANVAS_SCHEMA_VERSION,
    floors: CANVAS_VERSION_FLOORS.map(({ since, requirement }) => ({ since, requirement })),
    bundle: shapeOf(ArtifactBundle.ast, definition),
    definition: shapeOf(CanvasDefinition.ast, block),
    blocks: byKind(CanvasBlock.ast, none),
    commentChanges: byKind(ReplicaCommentChange.ast, none),
    choiceAnswerChanges: byKind(ReplicaChoiceAnswerChange.ast, none),
    entries: entriesByKind(carried),
    artifactKinds: artifactKinds(),
  };
}

/**
 * The text of a member listing. Two listings are compared as this text, which
 * holds the order of the file's sections too.
 */
export function encodeArtifactFormatMembers(members: ArtifactFormatMembers): string {
  return `${JSON.stringify(members, null, 2)}\n`;
}

/**
 * Whether a JSON value is written the way a shape of the listing says: every
 * key it carries is one the structure declares, required keys are present,
 * and keys come in declared order. It reads leaf types loosely - a text for
 * `string`, any of the alternatives - because limits are not in the listing.
 */
export function followsArtifactFormatShape(
  value: unknown,
  shape: ArtifactFormatShape,
  members: ArtifactFormatMembers,
): boolean {
  if (typeof shape === "string") {
    if (shape === "<definition>")
      return followsArtifactFormatShape(value, members.definition, members);
    if (shape === "<bundle>") return followsArtifactFormatShape(value, members.bundle, members);
    const section =
      shape === "<block>"
        ? members.blocks
        : shape === "<commentChange>"
          ? members.commentChanges
          : shape === "<choiceAnswerChange>"
            ? members.choiceAnswerChanges
            : undefined;
    if (section !== undefined) {
      return Object.values(section).some((form) =>
        followsArtifactFormatShape(value, form, members),
      );
    }
    if (shape === ARTIFACT_FORMAT_VERSION_RANGE) {
      return (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= members.canvasSchemaVersion
      );
    }
    const scalar =
      typeof value === "string"
        ? `'${value}'`
        : typeof value === "number" || typeof value === "boolean"
          ? String(value)
          : undefined;
    return shape.split(" | ").some((alternative) => {
      if (alternative === "string") return typeof value === "string";
      if (alternative === "number") return typeof value === "number";
      if (alternative === "boolean") return typeof value === "boolean";
      if (alternative === "null") return value === null;
      return scalar === alternative;
    });
  }
  if (isArtifactFormatList(shape)) {
    const [item] = shape;
    return (
      Array.isArray(value) &&
      value.every((element) => followsArtifactFormatShape(element, item, members))
    );
  }
  if (isArtifactFormatChoice(shape)) {
    return shape["one of"].some((alternative) =>
      followsArtifactFormatShape(value, alternative, members),
    );
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const declared = shape.keys;
  let next = 0;
  for (const [key, held] of Object.entries(value)) {
    // A key is looked for from the last one found on, so a key out of
    // declared order is a key the structure does not have at that place.
    let found = false;
    for (; next < declared.length && !found; next += 1) {
      const [name, inner] = declared[next] ?? ["", ""];
      if (name === key || name === `${key}?` || name === ARTIFACT_FORMAT_MAP_KEYS) {
        if (!followsArtifactFormatShape(held, inner, members)) return false;
        found = true;
        // A map's keys all match its one declared place.
        if (name === ARTIFACT_FORMAT_MAP_KEYS) next -= 1;
      } else if (!name.endsWith("?") && name !== ARTIFACT_FORMAT_MAP_KEYS) {
        return false;
      }
    }
    if (!found) return false;
  }
  return declared
    .slice(next)
    .every(([name]) => name.endsWith("?") || name === ARTIFACT_FORMAT_MAP_KEYS);
}
