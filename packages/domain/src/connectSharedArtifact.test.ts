import { CANVAS_SCHEMA_VERSION, type CanvasBlock, type CanvasDefinition } from "@octant/contracts";
import {
  decodeConnectSharedArtifact,
  type ConnectSharedArtifact,
} from "@octant/contracts/connect-shared-version";
import { describe, expect, it } from "vitest";
import { canvasEnclosures } from "./canvasEnclosures";
import { sourceIdsForBlock } from "./canvasPolicy";
import {
  connectSharedDeparture,
  connectSharedNameOf,
  connectSharedPlaceName,
  connectSharedReply,
  connectSharedReturn,
  readConnectSharedArtifact,
  type ConnectSharedPlaces,
} from "./connectSharedArtifact";
import {
  artifactOfHome,
  digestOf,
  HOME,
  homeId,
  placesThatPointHome,
} from "./connectSharedArtifact.test-support";

const PLACES: ConnectSharedPlaces = {
  share: "5a".repeat(16),
  canvasId: homeId(50),
  digestOf,
};

const leaving = (definition: CanvasDefinition, places = PLACES): ConnectSharedArtifact => {
  const departure = connectSharedDeparture(definition, places);
  if (departure.kind !== "ready") throw new Error(`Held back: ${departure.reason}`);
  return departure.artifact;
};

/** The same artifact with one block changed. */
const withBlock = (
  artifact: ConnectSharedArtifact,
  blockId: string,
  change: (block: CanvasBlock) => object,
): ConnectSharedArtifact =>
  decodeConnectSharedArtifact({
    ...artifact,
    blocks: artifact.blocks.map((block) =>
      block.blockId === blockId ? { ...block, ...change(block) } : block,
    ),
  });

const blockOf = (definition: CanvasDefinition | undefined, blockId: string) =>
  definition?.blocks.find((block) => block.blockId === blockId);

const HELD = "never leaves: an artifact with an action block is not shared";
const SWAPPED = "swapped";

// Whoever adds a field that can hold an id or a path decides here what becomes
// of it when the artifact is shared, and gives the sample one.
const DECIDED: Readonly<Record<string, string>> = {
  ".blocks[]<action>.command.selection[]<source>.sourceId": HELD,
  ".blocks[]<action>.command.sourceId": HELD,
  ".blocks[]<artifact-reference>.sourceId": SWAPPED,
  ".blocks[]<bar-list>.rows[].sourceId": SWAPPED,
  ".blocks[]<browser-reference>.sourceId": SWAPPED,
  ".blocks[]<choice>.candidates[].canvasId": SWAPPED,
  ".blocks[]<citation>.sourceId": SWAPPED,
  ".blocks[]<code-excerpt>.sourceId": SWAPPED,
  ".blocks[]<design>.assets[].source<browser-capture>.captureId": SWAPPED,
  ".blocks[]<design>.assets[].source<generated-image>.imageId": SWAPPED,
  ".blocks[]<design>.assets[].source<project-file>.path": SWAPPED,
  ".blocks[]<design>.fonts[].source<project-file>.path": SWAPPED,
  ".blocks[]<diff>.sourceId": SWAPPED,
  ".blocks[]<evidence-reference>.sourceId": SWAPPED,
  ".blocks[]<file-reference>.sourceId": SWAPPED,
  ".blocks[]<image>.browserCaptureId": SWAPPED,
  ".blocks[]<image>.generatedImageId": SWAPPED,
  ".blocks[]<image>.sourceId": SWAPPED,
  ".blocks[]<link>.href": "stays: an address on the web",
  ".blocks[]<plan>.tasks[].sourceIds[]": SWAPPED,
  ".blocks[]<preview-reference>.sourceId": SWAPPED,
  ".blocks[]<source-reference>.sourceId": SWAPPED,
  ".blocks[]<treemap>.nodes[].sourceId": SWAPPED,
  ".blocks[]<video>.generatedVideoJobId": SWAPPED,
  ".designSystem.fonts[].source<project-file>.path": SWAPPED,
  ".directions[].origin.versionId": SWAPPED,
};

/** Every place in a value that holds something, called as `placesThatPointHome` calls it. */
function placesIn(value: unknown, at = ""): ReadonlyArray<string> {
  if (Array.isArray(value)) return value.flatMap((item) => placesIn(item, `${at}[]`));
  if (typeof value !== "object" || value === null) return [at];
  const { kind } = value as { readonly kind?: unknown };
  const here = typeof kind === "string" ? `${at}<${kind}>` : at;
  return Object.entries(value).flatMap(([key, item]) => placesIn(item, `${here}.${key}`));
}

describe("what goes along with a shared artifact", () => {
  it("has been decided for every place that can hold an id or a path", () => {
    expect(placesThatPointHome()).toEqual(Object.keys(DECIDED).sort());
  });

  it("is tried here for every place that is swapped", () => {
    const sample = artifactOfHome();
    const filled = new Set(placesIn(sample));
    const swapped = Object.entries(DECIDED).filter(([, decided]) => decided === SWAPPED);
    expect(swapped.map(([place]) => place).filter((place) => !filled.has(place))).toEqual([]);
  });

  it("says nothing of where it was made", () => {
    const text = JSON.stringify(leaving(artifactOfHome()));
    // Every id at home begins alike, and every path and name there says so.
    expect(text).not.toContain(homeId(0).slice(0, 8));
    expect(text).not.toMatch(/home/iu.exec("home/") === null ? /./u : /home[/ -]/u);
    for (const gone of ["presentation", "agentEdits", "provenance", "sourceManifest", "suggest"]) {
      expect(text).not.toContain(gone);
    }
  });

  it("holds everything else as it was", () => {
    const own = artifactOfHome();
    const shared = leaving(own);
    expect(shared.title).toBe(own.title);
    expect(shared.document).toEqual(own.document);
    expect(shared.blocks.map(({ blockId, kind }) => [blockId, kind])).toEqual(
      own.blocks.map(({ blockId, kind }) => [blockId, kind]),
    );
    for (const same of ["link", "kept"]) {
      expect(shared.blocks.find(({ blockId }) => blockId === same)).toEqual(blockOf(own, same));
    }
    // A presenter's notes go along, which a public link leaves out.
    expect(JSON.stringify(shared)).toContain("Say hello");
  });

  it("calls the same place the same each time, and another in another share", () => {
    const own = artifactOfHome();
    expect(leaving(own)).toEqual(leaving(own));
    const other = leaving(own, { ...PLACES, share: "5b".repeat(16) });
    expect(JSON.stringify(other)).not.toBe(JSON.stringify(leaving(own)));
    expect(connectSharedPlaceName(PLACES, "source", HOME.source(1))).not.toBe(
      connectSharedPlaceName({ ...PLACES, canvasId: homeId(51) }, "source", HOME.source(1)),
    );
  });

  it("calls what it shows by the names that its text has for them", () => {
    const own = artifactOfHome();
    const shared = readConnectSharedArtifact(leaving(own));
    const names = (of: CanvasDefinition | undefined) =>
      of === undefined ? [] : canvasEnclosures(of).map(({ name }) => name);
    expect(names(own).length).toBe(10);
    expect(names(shared)).toEqual(names(own).map((name) => connectSharedNameOf(PLACES, name)));
    expect(connectSharedNameOf(PLACES, "google-font:source serif 4|400|normal")).toBe(
      "google-font:source serif 4|400|normal",
    );
  });

  it("keeps the ending of a file, by which it is read", () => {
    expect(connectSharedPlaceName(PLACES, "project-file", HOME.fontPath)).toMatch(
      /^[0-9a-f]{16}\.woff2$/u,
    );
    expect(connectSharedPlaceName(PLACES, "project-file", "LICENSE")).toMatch(/^[0-9a-f]{16}$/u);
  });

  it("counts what others do not see", () => {
    const departure = connectSharedDeparture(artifactOfHome(), PLACES);
    expect(departure).toMatchObject({ kind: "ready", leftOut: { sources: 14, links: 4 } });
  });

  it("stays at home when it would act", () => {
    const own = artifactOfHome({
      blocks: [
        {
          blockId: "act",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "action",
          label: "Do it",
          command: { command: "canvas.request-refresh" },
        },
      ],
    });
    expect(connectSharedDeparture(own, PLACES)).toEqual({
      kind: "held-back",
      reason: "acts",
      blockId: "act",
    });
  });

  it("stays at home when the share filter stops any of its texts", () => {
    const words = (text: string) => [
      { blockId: "calm", schemaVersion: CANVAS_SCHEMA_VERSION, kind: "rich-text", text: "Calm" },
      { blockId: "tells", schemaVersion: CANVAS_SCHEMA_VERSION, kind: "rich-text", text },
    ];
    const plain = artifactOfHome({ blocks: words("Fine"), directions: undefined });
    expect(connectSharedDeparture(plain, PLACES).kind).toBe("ready");
    for (const text of ["It is in /Users/anna/plan.md", `Use ghp_${"a".repeat(36)}`]) {
      expect(
        connectSharedDeparture(
          artifactOfHome({ blocks: words(text), directions: undefined }),
          PLACES,
        ),
      ).toEqual({ kind: "held-back", reason: "private-text", blockId: "tells" });
    }
    const inHeader = { ...plain, document: { subtitle: "See /Users/anna/plan.md" } };
    expect(connectSharedDeparture(inHeader, PLACES)).toEqual({
      kind: "held-back",
      reason: "private-text",
    });
  });
});

describe("what comes back to the owner", () => {
  it("is what the owner had when nobody changed it", () => {
    const own = artifactOfHome();
    expect(connectSharedReturn(leaving(own), own, PLACES)).toEqual(own);
  });

  it("has the owner's own wherever somebody moved it", () => {
    const own = artifactOfHome();
    const shared = leaving(own);
    const moved = decodeConnectSharedArtifact({
      ...shared,
      title: "Another name",
      blocks: [...shared.blocks].reverse(),
    });
    const back = connectSharedReturn(moved, own, PLACES);
    expect(back).toEqual({ ...own, title: "Another name", blocks: [...own.blocks].reverse() });
  });

  it("has it in a text that somebody wrote on", () => {
    const own = artifactOfHome();
    const changed = withBlock(leaving(own), "words", (block) => ({
      text: `First. ${block.kind === "rich-text" ? block.text : ""} Last.`,
    }));
    const text = own.blocks[0]?.kind === "rich-text" ? own.blocks[0].text : "";
    expect(blockOf(connectSharedReturn(changed, own, PLACES), "words")).toMatchObject({
      text: `First. ${text} Last.`,
    });
  });

  it("never has a path or an id that only somebody else wrote", () => {
    const own = artifactOfHome();
    const guess = "home/secret/keys.png";
    const changed = withBlock(leaving(own), "design", () => ({
      assets: [
        { assetId: "one", source: { kind: "project-file", path: guess } },
        // The owner's real one, which its writer has no way to know.
        { assetId: "two", source: { kind: "project-file", path: HOME.picturePath } },
        { assetId: "three", source: { kind: "generated-image", imageId: HOME.picture } },
      ],
      fonts: [{ family: "Own", source: { kind: "project-file", path: HOME.fontPath } }],
    }));
    const back = JSON.stringify(blockOf(connectSharedReturn(changed, own, PLACES), "design"));
    for (const each of [guess, HOME.picturePath, HOME.picture, HOME.fontPath]) {
      expect(back).not.toContain(each);
    }
  });

  it("never has a picture by its content that only somebody else named", () => {
    const own = artifactOfHome();
    const shared = leaving(own);
    const [guess, known] = ["cd".repeat(32), "ab".repeat(32)];
    const showing = (blockId: string, sha256: string) => ({
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      keptImage: { sha256, byteLength: 5 },
      alt: "One by its content",
    });
    const changed = decodeConnectSharedArtifact({
      ...shared,
      blocks: [...shared.blocks, showing("guessed", guess), showing("again", known)],
    });
    const back = connectSharedReturn(changed, own, PLACES);
    expect(blockOf(back, "guessed")).toMatchObject({ keptImage: { byteLength: 5 } });
    expect(JSON.stringify(back)).not.toContain(guess);
    // The one that the owner's version shows may stand anywhere.
    expect(blockOf(back, "again")).toMatchObject({ keptImage: { sha256: known } });
  });

  it("has what an earlier shared version had, when somebody goes back to that", () => {
    const early = artifactOfHome();
    const [words] = early.blocks;
    const own = artifactOfHome({
      blocks: words === undefined ? [] : [words],
      sourceManifest: early.sourceManifest.slice(0, 1),
      designSystem: undefined,
      directions: undefined,
    });
    const middle = artifactOfHome({ blocks: own.blocks, title: "In between" });
    const back = connectSharedReturn(leaving(early), own, PLACES, [middle, early]);
    expect(back?.blocks).toEqual(early.blocks);
    expect(back?.directions).toEqual(early.directions);
    // Each block has its source, and nothing is there that no block names.
    const named = new Set(early.blocks.flatMap(sourceIdsForBlock));
    expect(new Set(back?.sourceManifest.map(({ sourceId }) => sourceId))).toEqual(
      new Set([...own.sourceManifest.map(({ sourceId }) => sourceId), ...named]),
    );
    // Without that one nobody can say what it was.
    expect(connectSharedReturn(leaving(early), own, PLACES)?.blocks).not.toEqual(early.blocks);
  });

  it("says in words what points to nothing of the owner's", () => {
    const own = artifactOfHome();
    const strange = homeId(999);
    const shared = leaving(own);
    const changed = decodeConnectSharedArtifact({
      ...shared,
      blocks: [
        {
          blockId: "said",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "citation",
          sourceId: strange,
          label: "Somebody",
          quote: "Said so",
        },
        {
          blockId: "seen",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "image",
          sourceId: strange,
          alt: "What it shows",
        },
        {
          blockId: "code",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "code-excerpt",
          language: "ts",
          code: "let b",
          sourceId: strange,
        },
        {
          blockId: "words",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          text: `[a talk](octant:thread/${strange}), \`octant:canvas/${strange}\``,
        },
      ],
      directions: undefined,
    });
    const back = connectSharedReturn(changed, own, PLACES);
    expect(blockOf(back, "said")).toMatchObject({ kind: "rich-text", text: "Somebody\n\nSaid so" });
    expect(blockOf(back, "seen")).toMatchObject({ kind: "rich-text", text: "What it shows" });
    expect(blockOf(back, "code")).toEqual({
      blockId: "code",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "code-excerpt",
      language: "ts",
      code: "let b",
    });
    expect(blockOf(back, "words")).toMatchObject({
      text: `a talk, \`octant:canvas/${connectSharedPlaceName(PLACES, "canvas", strange)}\``,
    });
  });

  it("is nothing when the owner's artifact has no place for it", () => {
    // Somebody writes a picture from a folder into an artifact that has none.
    const own = artifactOfHome({
      provenance: { ...artifactOfHome().provenance, mode: "chat" },
      directions: undefined,
      blocks: [
        { blockId: "words", schemaVersion: CANVAS_SCHEMA_VERSION, kind: "rich-text", text: "Hi" },
      ],
    });
    const changed = decodeConnectSharedArtifact({
      ...leaving(own),
      blocks: [
        {
          blockId: "kept",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "image",
          keptImage: { sha256: "cd".repeat(32), byteLength: 4 },
          alt: "One from a folder",
        },
      ],
    });
    expect(readConnectSharedArtifact(changed)).toBeDefined();
    expect(connectSharedReturn(changed, own, PLACES)).toBeUndefined();
  });
});

describe("a shared artifact that somebody reads", () => {
  it("is not usable when it would act, names where its look is from, or is not whole", () => {
    const shared = leaving(artifactOfHome());
    expect(readConnectSharedArtifact(shared)?.blocks).toEqual(shared.blocks);
    const [first] = shared.blocks;
    const twice = {
      ...shared,
      blocks: [...shared.blocks, ...(first === undefined ? [] : [first])],
    };
    expect(readConnectSharedArtifact(twice)).toBeUndefined();
    const { designSystem } = shared;
    if (designSystem === undefined) throw new Error("The sample has a look.");
    const told = { ...shared, designSystem: { ...designSystem, source: "from there" } };
    expect(readConnectSharedArtifact(told)).toBeUndefined();
    const acting = decodeConnectSharedArtifact({
      ...shared,
      blocks: [
        {
          blockId: "act",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "action",
          label: "Do it",
          command: { command: "canvas.request-refresh" },
        },
      ],
      directions: undefined,
    });
    expect(readConnectSharedArtifact(acting)).toBeUndefined();
  });
});

describe("what somebody it is shared with writes", () => {
  it("goes as it is, but for addresses of their own", () => {
    const shared = leaving(artifactOfHome());
    const mine = homeId(777);
    expect(connectSharedReply(shared, shared, PLACES)).toEqual(shared);
    const written = withBlock(shared, "words", (block) => ({
      text: `${block.kind === "rich-text" ? block.text : ""}\n\nAsk [my thread](octant:thread/${mine}).`,
    }));
    const reply = connectSharedReply(written, shared, PLACES);
    expect(JSON.stringify(reply)).not.toContain(mine);
    const before = shared.blocks[0]?.kind === "rich-text" ? shared.blocks[0].text : "";
    expect(reply?.blocks[0]).toMatchObject({ text: `${before}\n\nAsk my thread.` });
  });
});
