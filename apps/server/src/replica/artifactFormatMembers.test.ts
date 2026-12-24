/**
 * Holds the member listing of the artifact format reference to the contracts
 * it is read from, and the sample store of the vectors to the listing.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, CANVAS_VERSION_FLOORS } from "@octant/contracts/canvas";
import { artifactKindForBlocks } from "@octant/domain";
import {
  ARTIFACT_FORMAT_MAP_KEYS,
  ARTIFACT_FORMAT_VERSION_RANGE,
  artifactFormatShapeForms,
  buildArtifactFormatMembers,
  encodeArtifactFormatMembers,
  followsArtifactFormatShape,
  isArtifactFormatChoice,
  isArtifactFormatList,
  isArtifactFormatStructure,
  type ArtifactFormatMembers,
  type ArtifactFormatShape,
} from "./artifactFormatMembers.test-support";
import { buildArtifactFormatVectors } from "./artifactFormatVectors.test-support";

const FIXTURE = fileURLToPath(
  new URL("../../../../docs/design/fixtures/artifact-format/members.json", import.meta.url),
);
const checkedIn = JSON.parse(readFileSync(FIXTURE, "utf8")) as ArtifactFormatMembers;
const members = buildArtifactFormatMembers();

/**
 * A copy of a JSON value in which the structure at a path has its first two
 * keys the other way round, and nothing else differs.
 */
function withFirstKeysSwapped(value: unknown, path: ReadonlyArray<string | number>): unknown {
  const [step, ...rest] = path;
  if (Array.isArray(value)) {
    return value.map((item, index) => (index === step ? withFirstKeysSwapped(item, rest) : item));
  }
  if (typeof value !== "object" || value === null) {
    throw new Error("The sample holds no structure at that path.");
  }
  if (step !== undefined) {
    return Object.fromEntries(
      Object.entries(value).map(([key, held]) => [
        key,
        key === step ? withFirstKeysSwapped(held, rest) : held,
      ]),
    );
  }
  const [first, second, ...later] = Object.entries(value);
  if (first === undefined || second === undefined) {
    throw new Error("The sample structure at that path has fewer than two keys.");
  }
  return Object.fromEntries([second, first, ...later]);
}

/** A copy of a structure with the keys at two places the other way round. */
function withKeysSwapped(value: Record<string, unknown>, left: number, right: number): unknown {
  const keys = Object.entries(value);
  const first = keys[left];
  const second = keys[right];
  if (first === undefined || second === undefined) {
    throw new Error("The sample structure has no key at that place.");
  }
  keys[left] = second;
  keys[right] = first;
  return Object.fromEntries(keys);
}

/** The keys of a structure as the listing states them, with the `?` of an optional key dropped. */
function keysOf(shape: ArtifactFormatShape): ReadonlyArray<string> {
  return isArtifactFormatStructure(shape)
    ? shape.keys.map(([name]) => name.replace(/\?$/, ""))
    : [];
}

/** The shape a structure gives one of its keys. */
function shapeAt(shape: ArtifactFormatShape, key: string): ArtifactFormatShape | undefined {
  return isArtifactFormatStructure(shape)
    ? shape.keys.find(([name]) => name === key)?.[1]
    : undefined;
}

/** Every map in a shape, by the path of keys that leads to it. */
function mapsIn(shape: ArtifactFormatShape, path: string): ReadonlyArray<string> {
  if (typeof shape === "string") return [];
  if (isArtifactFormatList(shape)) return shape.flatMap((item) => mapsIn(item, path));
  if (isArtifactFormatChoice(shape)) return shape["one of"].flatMap((form) => mapsIn(form, path));
  return shape.keys.flatMap(([name, held]) =>
    name === ARTIFACT_FORMAT_MAP_KEYS
      ? [path, ...mapsIn(held, path)]
      : mapsIn(held, `${path}/${name}`),
  );
}

/** Every text a JSON value holds, keys included. */
function textsIn(value: unknown): ReadonlyArray<string> {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, held]) => [key, ...textsIn(held)]);
}

describe("artifact format member listing", () => {
  it("is what the contracts declare today", () => {
    // A difference here is a change to the format: a kind or a field was
    // added, or a field moved, which changes the bytes of every document that
    // carries it. Rewrite the file when the change is meant:
    //   bun --no-install docs/design/fixtures/artifact-format.ts members
    // The file is compared as text written the one way, which holds the
    // order of its sections as well as that of every structure's keys.
    expect(encodeArtifactFormatMembers(checkedIn)).toBe(encodeArtifactFormatMembers(members));
  });

  it("names each key of a structure once, in text any reader of JSON takes", () => {
    // The order of a structure's keys is the order of a list, which every
    // reader of JSON keeps. A name written twice would give a key two places.
    const structuresIn = (shape: ArtifactFormatShape): ReadonlyArray<ReadonlyArray<string>> => {
      if (typeof shape === "string") return [];
      if (isArtifactFormatList(shape)) return structuresIn(shape[0]);
      if (isArtifactFormatChoice(shape)) return shape["one of"].flatMap(structuresIn);
      return [keysOf(shape), ...shape.keys.flatMap(([, held]) => structuresIn(held))];
    };
    const structures = [
      checkedIn.bundle,
      checkedIn.definition,
      ...Object.values(checkedIn.blocks),
      ...Object.values(checkedIn.commentChanges),
      ...Object.values(checkedIn.choiceAnswerChanges),
      ...Object.values(checkedIn.entries),
    ].flatMap(structuresIn);
    expect(structures.length).toBeGreaterThan(Object.keys(checkedIn.blocks).length);
    for (const names of structures) {
      expect(new Set(names).size, names.join(" ")).toBe(names.length);
    }
    // No half of a surrogate pair, which a strict reader of JSON refuses.
    for (const text of textsIn(checkedIn)) {
      expect(Buffer.from(text, "utf8").toString("utf8"), text).toBe(text);
    }
  });

  it("gives every floor a version a document can declare and a sentence", () => {
    expect(checkedIn.canvasSchemaVersion).toBe(CANVAS_SCHEMA_VERSION);
    expect(checkedIn.floors).toHaveLength(CANVAS_VERSION_FLOORS.length);
    for (const floor of checkedIn.floors) {
      // Every document declares version 1 or later, so a floor there holds nothing.
      expect(Number.isInteger(floor.since), floor.requirement).toBe(true);
      expect(floor.since, floor.requirement).toBeGreaterThan(1);
      expect(floor.since, floor.requirement).toBeLessThanOrEqual(CANVAS_SCHEMA_VERSION);
      expect(floor.requirement.trim()).not.toBe("");
    }
  });

  it("starts every block with its id and version, and puts the kind third or last", () => {
    const kindLast: string[] = [];
    for (const [kind, shape] of Object.entries(members.blocks)) {
      for (const form of artifactFormatShapeForms(shape)) {
        const keys = keysOf(form);
        expect(keys.slice(0, 2), kind).toEqual(["blockId", "schemaVersion"]);
        expect(shapeAt(form, "schemaVersion"), kind).toBe(ARTIFACT_FORMAT_VERSION_RANGE);
        if (keys[2] === "kind") continue;
        expect(keys.at(-1), kind).toBe("kind");
        kindLast.push(kind);
      }
    }
    // The five kinds that point at a source declare their kind after the
    // fields they share, so it is the last key of each in a file.
    expect(kindLast).toEqual([
      "artifact-reference",
      "file-reference",
      "preview-reference",
      "browser-reference",
      "evidence-reference",
    ]);
  });

  it("names every map, the one place a file's key order is not the declared order", () => {
    expect([
      ...mapsIn(members.definition, "definition"),
      ...Object.entries(members.blocks).flatMap(([kind, shape]) => mapsIn(shape, kind)),
      ...mapsIn(members.bundle, "bundle"),
      ...Object.values(members.commentChanges).flatMap((shape) => mapsIn(shape, "comment")),
      ...Object.values(members.choiceAnswerChanges).flatMap((shape) => mapsIn(shape, "answer")),
      ...Object.values(members.entries).flatMap((shape) => mapsIn(shape, "entry")),
    ]).toEqual([
      "definition/designSystem?/brand",
      "mockup/nodes/overrides?",
      "mockup/definitions?/nodes/overrides?",
      "design/brand?",
      "treemap/nodes/values?",
      "flow/scenarios?/initialValues?",
      "flow/scenarios?/edgeOutcomes?",
    ]);
  });

  it("says what each block kind counts toward as the library reads it", () => {
    const { counts, design, examples } = members.artifactKinds;
    expect(Object.keys(counts)).toEqual(Object.keys(members.blocks));
    // Asked again with two of the block, so a kind that counts is told apart
    // from one that does not by more than the listing's own question.
    for (const [kind, toward] of Object.entries(counts)) {
      const twice = artifactKindForBlocks([{ kind }, { kind }, { kind: "table" }] as never);
      expect(twice, kind).toBe(toward ?? "table");
    }
    expect(design.map((entry) => entry.counts)).toEqual(["video", "prototype", "design"]);
    expect(artifactKindForBlocks([{ kind: "design", motion: {}, runsScript: true }])).toBe("video");
    expect(examples.map((example) => example.kind)).toEqual([
      "document",
      "document",
      "chart",
      "chart",
      "mixed",
      "chart",
      "mixed",
      "chart",
      "document",
      "mixed",
      "chart",
    ]);
  });

  it("is followed by every bundle and change of the sample store, and by no copy with two keys the other way round", () => {
    // The sample store holds some of the block kinds. For the others the
    // listing rests on its generator: a contract's struct is decoded into its
    // declared order whatever its kind, and the kinds here show that the
    // generator reads that order right.
    const vectors = buildArtifactFormatVectors();
    let bundles = 0;
    let changes = 0;
    let anchors = 0;
    for (const row of vectors.entries) {
      const text = vectors.store.find((file) => file.key === row.key)?.text ?? "";
      const entry = JSON.parse(text) as {
        readonly kind: string;
        readonly bundle?: unknown;
        readonly change?: { readonly kind: string; readonly anchor?: unknown };
      };
      if (entry.bundle !== undefined) {
        bundles += 1;
        expect(followsArtifactFormatShape(entry.bundle, members.bundle, members), row.key).toBe(
          true,
        );
        // One level at a time, so the order is held at each of them and not
        // only where a reader meets the first key.
        for (const path of [[], ["octant"], ["definition"], ["definition", "blocks", 0]]) {
          expect(
            followsArtifactFormatShape(
              withFirstKeysSwapped(entry.bundle, path),
              members.bundle,
              members,
            ),
            `${row.key} ${path.join("/")}`,
          ).toBe(false);
        }
      }
      if (entry.change !== undefined) {
        changes += 1;
        const shapes =
          entry.kind === "canvas-comment" ? members.commentChanges : members.choiceAnswerChanges;
        const shape = shapes[entry.change.kind];
        if (shape === undefined) throw new Error(`The listing has no ${entry.change.kind} change.`);
        expect(followsArtifactFormatShape(entry.change, shape, members), row.key).toBe(true);
        const paths = entry.change.anchor === undefined ? [[]] : [[], ["anchor"]];
        anchors += paths.length - 1;
        for (const path of paths) {
          expect(
            followsArtifactFormatShape(withFirstKeysSwapped(entry.change, path), shape, members),
            `${row.key} ${path.join("/")}`,
          ).toBe(false);
        }
      }
    }
    expect(bundles).toBeGreaterThan(0);
    expect(changes).toBeGreaterThan(0);
    expect(anchors).toBeGreaterThan(0);
  });

  it("gives every kind of entry its keys in the order a host writes them", () => {
    // The listing reads an entry's keys from the contract and puts the head
    // first. The host writes them in an order `encodeReplicaEntry` states by
    // hand, and every record of the sample store was written by that function.
    const vectors = buildArtifactFormatVectors();
    const kinds = new Set<string>();
    let bodies = 0;
    for (const row of vectors.entries) {
      const text = vectors.store.find((file) => file.key === row.key)?.text ?? "";
      const entry = JSON.parse(text) as Record<string, unknown>;
      const shape = members.entries[row.kind];
      if (shape === undefined) throw new Error(`The listing has no ${row.kind} entry.`);
      kinds.add(row.kind);
      expect(keysOf(shape).slice(0, 3), row.kind).toEqual(["format", "kind", "origin"]);
      expect(followsArtifactFormatShape(entry, shape, members), row.key).toBe(true);
      // Out of order at each level: the head, the writer, and, where a kind
      // has two or more keys after the head, the first two of those.
      const swapped = [withFirstKeysSwapped(entry, []), withFirstKeysSwapped(entry, ["origin"])];
      if (Object.keys(entry).length >= 5) {
        bodies += 1;
        swapped.push(withKeysSwapped(entry, 3, 4));
      }
      for (const [index, copy] of swapped.entries()) {
        expect(followsArtifactFormatShape(copy, shape, members), `${row.key} ${index}`).toBe(false);
      }
    }
    expect(bodies).toBeGreaterThan(0);
    // Every kind the contract declares has a record in the sample.
    expect([...kinds].sort()).toEqual(Object.keys(members.entries).sort());
    expect(Object.keys(members.entries)).toHaveLength(10);
  });
});
