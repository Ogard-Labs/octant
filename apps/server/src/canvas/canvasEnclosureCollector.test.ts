import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CanvasBlock, CanvasVersion, CanvasVersionImagesRecorded } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasDesignAssetRead } from "./canvasDesignAssets";
import { CanvasEnclosureCollector, type CanvasMadeVersion } from "./canvasEnclosureCollector";
import {
  CANVAS_SHOWN_BY,
  CanvasEnclosureStore,
  type CanvasEnclosedVersion,
} from "./canvasEnclosureStore";

const CANVAS = "11111111-1111-4111-8111-111111111111";
const IMAGE = "22222222-2222-4222-8222-222222222222";
const JOB = "33333333-3333-4333-8333-333333333333";
const HERO = "art/hero.png";
const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const picture = () => Buffer.concat([PNG, randomBytes(500)]);
const font = () => Buffer.concat([Buffer.from("wOF2"), randomBytes(500)]);
const block = (kind: string, fields: object) =>
  ({ blockId: kind, schemaVersion: 58, kind, ...fields }) as unknown as CanvasBlock;
const image = (fields: object = { generatedImageId: IMAGE }) => block("image", fields);
const design = (fields: object) => block("design", { frames: [], ...fields });
const projectFile = (path: string) => ({ kind: "project-file", path }) as const;

let folder: string;
let store: CanvasEnclosureStore;
let versions: CanvasVersion[];
let isPlan: boolean;
let files: Map<string, { readonly bytes: Uint8Array; readonly changedAt?: number }>;
let images: Map<string, Uint8Array>;
let videos: Map<string, Uint8Array>;
let faces: Array<{ weight: string; style: "normal" | "italic"; bytes: Uint8Array }>;
let records: Map<string, CanvasVersionImagesRecorded>;
/** The versions that one was made from, nearest first. */
let madeFrom: Map<string, ReadonlyArray<string>>;
let freeBytes: number;
let now: number;
let collector: CanvasEnclosureCollector;

const read = (bytes: Uint8Array | undefined, changedAt?: number): CanvasDesignAssetRead =>
  bytes === undefined
    ? { status: "unavailable", reason: "missing" }
    : {
        status: "read",
        bytes,
        ...(changedAt === undefined ? {} : { changedAt: BigInt(changedAt) * 1_000_000n }),
      };

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "octant-collector-"));
  freeBytes = Number.MAX_SAFE_INTEGER;
  now = 1_000_000;
  store = new CanvasEnclosureStore({ folder: join(folder, "kept"), freeBytes: () => freeBytes });
  versions = [];
  isPlan = false;
  files = new Map();
  images = new Map();
  videos = new Map();
  faces = [];
  records = new Map();
  madeFrom = new Map();
  collector = new CanvasEnclosureCollector({
    store,
    ports: {
      generatedImage: async ({ imageId }) => read(images.get(String(imageId))),
      browserCapture: async ({ captureId }) => read(images.get(String(captureId))),
      projectFile: async ({ path }) => read(files.get(path)?.bytes, files.get(path)?.changedAt),
      keptImage: async ({ sha256 }) => read(images.get(sha256)),
    },
    inThread: (_canvasId, versionId) => {
      const version = versions.find((each) => String(each.versionId) === versionId);
      return version === undefined
        ? undefined
        : { version, isCurrent: version === versions.at(-1) };
    },
    madeFrom: (_canvasId, versionId) => madeFrom.get(versionId) ?? [],
    isPlan: () => isPlan,
    recorded: async (_canvasId, versionId) => records.get(versionId),
    googleFaces: async () => faces,
    video: (jobId) => {
      const bytes = videos.get(String(jobId));
      if (bytes === undefined) return undefined;
      const path = join(folder, `${String(jobId)}.mp4`);
      writeFileSync(path, bytes);
      return { path, sha256: digestOf(bytes), bytes: bytes.byteLength };
    },
    now: () => now,
  });
});
afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

/** A version in a thread here, made at that time in milliseconds. */
function made(
  versionId: string,
  blocks: ReadonlyArray<CanvasBlock>,
  madeAt = 1_000,
): CanvasMadeVersion {
  const definition = {
    blocks,
    provenance: { mode: "work", projectId: "project", threadId: "thread" },
  } as unknown as CanvasVersion["definition"];
  const createdAt = new Date(madeAt).toISOString();
  versions.push({ canvasId: CANVAS, versionId, createdAt, definition } as unknown as CanvasVersion);
  return { canvasId: CANVAS, versionId, madeAt, definition, isNewest: true };
}
/** What the version is said to show, by name. */
const shown = (versionId: string) =>
  Object.fromEntries(
    store
      .offers()
      .filter((each) => each.versionId === versionId)
      .flatMap(({ things }) => things.map(({ name, sha256 }) => [name, sha256])),
  );

describe("what is found for a version that was made here", () => {
  it("is each picture, font and video, and it is not looked for twice", async () => {
    const all = { cover: picture(), capture: picture(), hero: picture(), own: font() };
    const waves = randomBytes(3_000);
    images.set(IMAGE, all.cover);
    images.set(JOB, all.capture);
    files.set(HERO, { bytes: all.hero });
    files.set("own.woff2", { bytes: all.own });
    videos.set(JOB, waves);
    const inter = font();
    faces = [{ weight: "400 700", style: "normal", bytes: inter }];
    const version = made("v1", [
      image(),
      image({ browserCaptureId: JOB }),
      block("video", { generatedVideoJobId: JOB }),
      design({
        assets: [{ assetId: "hero", source: projectFile(HERO) }],
        fonts: [
          { family: "Own", source: projectFile("own.woff2") },
          { family: "Inter", source: { kind: "google-font" } },
        ],
      }),
    ]);
    expect(collector.isWorth(version)).toBe(true);
    await collector.collect(version);
    expect(shown("v1")).toEqual({
      [`generated-image:${IMAGE}`]: digestOf(all.cover),
      [`browser-capture:${JOB}`]: digestOf(all.capture),
      [`video:${JOB}`]: digestOf(waves),
      [`project-file:${HERO}`]: digestOf(all.hero),
      "project-file:own.woff2": digestOf(all.own),
      "google-font:inter|400 700|normal": digestOf(inter),
    });
    expect(store.isCollected(CANVAS, "v1")).toBe(true);
    expect(collector.isWorth(version)).toBe(false);
  });

  it("is nothing that is not a picture or a font, whatever a design names", async () => {
    files.set(".env", { bytes: Buffer.from("TOKEN=secret") });
    files.set("notes.png", { bytes: Buffer.from("<svg onload=alert(1)>") });
    files.set("large.png", { bytes: Buffer.concat([PNG, randomBytes(3 * 1024 * 1024)]) });
    files.set("large.woff2", { bytes: Buffer.concat([Buffer.from("wOF2"), randomBytes(600_000)]) });
    files.set("picture.woff2", { bytes: picture() });
    images.set(IMAGE, Buffer.from("no picture"));
    const version = made("v1", [
      image(),
      design({
        assets: [".env", "notes.png", "large.png", "large.woff2"].map((path) => ({
          assetId: path,
          source: projectFile(path),
        })),
        fonts: [{ family: "Own", source: projectFile("picture.woff2") }],
      }),
    ]);
    await collector.collect(version);
    expect(shown("v1")).toEqual({});
    expect(store.isCollected(CANVAS, "v1")).toBe(false);
  });

  it("is nothing while its thread is in Plan, and nothing for one of text", async () => {
    images.set(IMAGE, picture());
    const plain = made("v0", [block("rich-text", { text: "Plan" })]);
    expect(collector.isWorth(plain)).toBe(false);
    isPlan = true;
    const version = made("v1", [image()]);
    expect(collector.isWorth(version)).toBe(false);
    await collector.collect(version);
    expect(shown("v1")).toEqual({});
    expect(collector.isHeldBack(CANVAS, "v1")).toBe(true);
    // One that stands in no thread here is in no Plan.
    expect(collector.isHeldBack(CANVAS, "elsewhere")).toBe(false);
    isPlan = false;
    expect(collector.isWorth(version)).toBe(true);
    expect(collector.isHeldBack(CANVAS, "v1")).toBe(false);
  });

  it("is looked for once more when the disk lost some of it", async () => {
    images.set(IMAGE, picture());
    const version = made("v1", [image()]);
    await collector.collect(version);
    const [sha256 = ""] = Object.values(shown("v1"));
    rmSync(join(folder, "kept", CANVAS, sha256));
    expect(await store.read(CANVAS, sha256)).toBeUndefined();
    expect(collector.isWorth(version)).toBe(true);
    await collector.collect(version);
    expect(store.has(CANVAS, sha256)).toBe(true);
  });

  it("is looked for again only once there may be more to find", async () => {
    const told = vi.fn();
    collector.onMore(told);
    images.set(IMAGE, picture());
    const version = made("v1", [image(), block("video", { generatedVideoJobId: JOB })]);
    await collector.collect(version);
    expect(Object.keys(shown("v1"))).toEqual([`generated-image:${IMAGE}`]);
    expect(collector.isWorth(version)).toBe(false);
    videos.set(JOB, randomBytes(3_000));
    collector.sourcesChanged();
    expect(told).toHaveBeenCalledTimes(1);
    expect(collector.isWorth(version)).toBe(true);
    await collector.collect(version);
    expect(Object.keys(shown("v1"))).toHaveLength(2);
    expect(store.isCollected(CANVAS, "v1")).toBe(true);
  });
});

const hero = (versionId: string, madeAt: number) =>
  made(versionId, [design({ assets: [{ assetId: "hero", source: projectFile(HERO) }] })], madeAt);

describe("a file of the Project", () => {
  const name = `project-file:${HERO}`;

  it("is what an earlier version showed where it did not change since", async () => {
    const bytes = picture();
    const first = hero("v1", 1_000);
    const second = hero("v2", 5_000);
    files.set(HERO, { bytes, changedAt: 900 });
    await collector.collect(first);
    await collector.collect(second);
    expect(shown("v1")).toEqual({ [name]: digestOf(bytes) });
    expect(shown("v2")).toEqual({ [name]: digestOf(bytes) });
  });

  it("is left out of an earlier version where it may have changed", async () => {
    const first = hero("v1", 1_000);
    const second = hero("v2", 5_000);
    const bytes = picture();
    files.set(HERO, { bytes, changedAt: 3_000 });
    await collector.collect(first);
    await collector.collect(second);
    expect(shown("v1")).toEqual({});
    expect(shown("v2")).toEqual({ [name]: digestOf(bytes) });
  });

  it("is what an earlier version showed where its digest was written down then", async () => {
    const bytes = picture();
    files.set(HERO, { bytes, changedAt: 3_000 });
    const record = (sha256: string) =>
      ({
        images: [{ blockId: "design", assetId: "hero", status: "recorded", sha256 }],
      }) as unknown as CanvasVersionImagesRecorded;
    const first = hero("v1", 1_000);
    const second = hero("v2", 2_000);
    hero("v3", 5_000);
    records.set("v1", record(digestOf(bytes)));
    records.set("v2", record("0".repeat(64)));
    await collector.collect(first);
    await collector.collect(second);
    expect(shown("v1")).toEqual({ [name]: digestOf(bytes) });
    expect(shown("v2")).toEqual({});
  });

  it("goes along with the version that stands also where it is written only later", async () => {
    const [first, second] = [hero("v1", 1_000), hero("v2", 2_000)];
    for (const each of [first, second]) await collector.collect(each);
    expect([first, second].map((each) => collector.isWorth(each))).toEqual([false, true]);
    // One from before the version was made is all there, however short a time before that was.
    const third = hero("v3", now);
    const justBefore = picture();
    files.set(HERO, { bytes: justBefore, changedAt: now });
    await collector.collect(third);
    expect(shown("v3")).toEqual({ [name]: digestOf(justBefore) });
    versions.pop();
    // Somebody is still at it, so this may not be all of it.
    files.set(HERO, { bytes: picture(), changedAt: now - 9_999 });
    await collector.collect(second);
    expect(shown("v2")).toEqual({});
    expect(collector.isWorth(second)).toBe(true);
    const bytes = picture();
    files.set(HERO, { bytes, changedAt: now - 10_000 });
    await collector.collect(second);
    expect(shown("v2")).toEqual({ [name]: digestOf(bytes) });
    expect(shown("v1")).toEqual({});
    expect(collector.isWorth(second)).toBe(false);
  });

  it("is not taken for what came along while somebody writes it", async () => {
    const came = store.keepBytes(CANVAS, picture()) ?? { sha256: "", bytes: 0 };
    const before = { canvasId: CANVAS, versionId: "v1", madeAt: 1 };
    store.came([before]);
    store.tell(before, [{ name, ...came }], CANVAS_SHOWN_BY.sender);
    const version = hero("v2", 1_000);
    madeFrom.set("v2", ["v1"]);
    const bytes = picture();
    files.set(HERO, { bytes, changedAt: now });
    await collector.collect(version);
    expect(shown("v2")).toEqual({});
    // The clock where the file lies may be ahead.
    files.set(HERO, { bytes, changedAt: now + 60 * 60_000 });
    await collector.collect(version);
    expect(shown("v2")).toEqual({ [name]: digestOf(bytes) });
  });

  it("stays as it was where something else is still looked for", async () => {
    const [bytes, changed] = [picture(), picture()];
    files.set(HERO, { bytes, changedAt: 900 });
    const assets = [HERO, "art/late.png"].map((path) => {
      return { assetId: path, source: projectFile(path) };
    });
    const version = made("v1", [design({ assets })]);
    await collector.collect(version);
    files.set(HERO, { bytes: changed, changedAt: 2_000 });
    await collector.collect(version);
    expect(shown("v1")).toEqual({ [name]: digestOf(bytes) });
    // Nor is there a copy of it that no version shows.
    expect(store.has(CANVAS, digestOf(changed))).toBe(false);
  });
});

describe("what this computer has too little free space for", () => {
  const cover = `generated-image:${IMAGE}`;
  const everything = () => true;
  const none = { things: 0, bytes: 0 };

  it("is kept once there is more, and counted until then, each thing once", async () => {
    const bytes = picture();
    images.set(IMAGE, bytes);
    freeBytes = 1024 ** 3 + bytes.byteLength - 1;
    const [first, second] = [made("v1", [image()]), made("v2", [image()])];
    for (const each of [first, second]) await collector.collect(each);
    expect(shown("v2")).toEqual({});
    expect(collector.unkept(everything)).toEqual({ things: 1, bytes: bytes.byteLength });
    expect(collector.unkept((_, versionId) => versionId === "v3")).toEqual(none);
    expect([first, second].map((each) => collector.isWorth(each))).toEqual([false, false]);

    freeBytes += 1;
    expect([first, second].map((each) => collector.isWorth(each))).toEqual([true, true]);
    await collector.collect(second);
    // That took all there was, and the first one shows the same.
    freeBytes = 0;
    expect(collector.unkept(everything)).toEqual(none);
    await collector.collect(first);
    for (const versionId of ["v1", "v2"]) {
      expect(shown(versionId)).toEqual({ [cover]: digestOf(bytes) });
      expect(store.isCollected(CANVAS, versionId)).toBe(true);
    }
  });

  it("is not counted any more once its artifact is deleted here for good", async () => {
    images.set(IMAGE, picture());
    freeBytes = 0;
    await collector.collect(made("v1", [image()]));
    expect(collector.unkept(everything)).toMatchObject({ things: 1 });
    store.forget([CANVAS]);
    expect(collector.unkept(everything)).toEqual(none);
  });

  it("is nothing that the disk has room for and does not take", async () => {
    videos.set(JOB, randomBytes(3_000));
    vi.spyOn(store, "keepFile").mockResolvedValue(false);
    const version = made("v1", [block("video", { generatedVideoJobId: JOB })]);
    await collector.collect(version);
    expect(collector.unkept(everything)).toEqual(none);
    // A whole video is read for each time that this is tried.
    expect(collector.isWorth(version)).toBe(false);
  });

  it("is never said to be what an earlier version showed, where it may be something else", async () => {
    const [before, changed, drawn] = [picture(), picture(), picture()];
    files.set(HERO, { bytes: before, changedAt: 900 });
    await collector.collect(hero("v1", 1_000));
    const came = { canvasId: CANVAS, versionId: "v2", madeAt: 2_000 };
    store.came([came]);
    const said = { name: cover, sha256: digestOf(drawn), bytes: drawn.byteLength };
    store.tell(came, [said], CANVAS_SHOWN_BY.sender);

    freeBytes = 0;
    images.set(IMAGE, drawn);
    files.set(HERO, { bytes: changed, changedAt: 2_900 });
    const asset = { assetId: "hero", source: projectFile(HERO) };
    const version = made("v3", [image(), design({ assets: [asset] })], 3_000);
    madeFrom.set("v3", ["v2", "v1"]);
    await collector.collect(version);
    // A generated picture is the same everywhere, so another computer has said which one it is.
    const { bytes, sha256 } = said;
    expect([...store.shownBy(CANVAS, ["v3"])]).toEqual([[cover, { bytes, sha256 }]]);
    expect(collector.unkept(everything)).toEqual({ things: 1, bytes: changed.byteLength });

    freeBytes = Number.MAX_SAFE_INTEGER;
    await collector.collect(version);
    expect(shown("v3")).toEqual({ [`project-file:${HERO}`]: digestOf(changed) });
    expect(shown("v1")).toEqual({ [`project-file:${HERO}`]: digestOf(before) });
  });

  it("is looked for again where only some faces of a font had room", async () => {
    const [regular, bold] = [font(), Buffer.concat([font(), randomBytes(400)])];
    faces = [
      { weight: "400", style: "normal", bytes: regular },
      { weight: "700", style: "normal", bytes: bold },
    ];
    freeBytes = 1024 ** 3 + regular.byteLength;
    const inter = { family: "Inter", source: { kind: "google-font" } };
    const version = made("v1", [design({ fonts: [inter] })]);
    await collector.collect(version);
    expect(Object.values(shown("v1"))).toEqual([digestOf(regular)]);
    expect(collector.unkept(everything)).toEqual({ things: 1, bytes: bold.byteLength });
    freeBytes = Number.MAX_SAFE_INTEGER;
    await collector.collect(version);
    expect(Object.values(shown("v1"))).toEqual([regular, bold].map(digestOf));
    expect(store.isCollected(CANVAS, "v1")).toBe(true);
  });

  it("is looked for again where only some faces of a font came along", async () => {
    const [regular, bold] = [font(), font()];
    faces = [
      { weight: "400", style: "normal", bytes: regular },
      { weight: "700", style: "normal", bytes: bold },
    ];
    const before = { canvasId: CANVAS, versionId: "v1", madeAt: 1 };
    store.came([before]);
    const what = { sha256: digestOf(regular), bytes: regular.byteLength };
    store.tell(before, [{ name: "google-font:inter|400|normal", ...what }], CANVAS_SHOWN_BY.sender);
    freeBytes = 0;
    const inter = { family: "Inter", source: { kind: "google-font" } };
    const version = made("v2", [design({ fonts: [inter] })]);
    madeFrom.set("v2", ["v1"]);
    await collector.collect(version);
    expect([...store.shownBy(CANVAS, ["v2"]).values()]).toEqual([what]);
    expect(collector.unkept(everything)).toEqual({ things: 1, bytes: bold.byteLength });
    freeBytes = Number.MAX_SAFE_INTEGER;
    await collector.collect(version);
    expect(Object.values(shown("v2"))).toEqual([regular, bold].map(digestOf));
  });
});

describe("an artifact that came from another computer", () => {
  it("goes on with what came along, where a version was made here", async () => {
    const cover = picture();
    const before = { canvasId: CANVAS, versionId: "v1", madeAt: 1 };
    store.came([before]);
    const what = store.keepBytes(CANVAS, cover);
    const inter = store.keepBytes(CANVAS, font());
    store.tell(
      before,
      [
        { name: `generated-image:${IMAGE}`, ...(what ?? { sha256: "", bytes: 0 }) },
        { name: "google-font:inter|600|normal", ...(inter ?? { sha256: "", bytes: 0 }) },
        { name: "google-font:inter|900|normal", ...(inter ?? { sha256: "", bytes: 0 }) },
      ],
      CANVAS_SHOWN_BY.sender,
    );
    const version = made("v2", [
      image(),
      design({
        assets: [{ assetId: "hero", source: projectFile(HERO) }],
        fonts: [{ family: "Inter", source: { kind: "google-font", weights: [600] } }],
      }),
    ]);
    madeFrom.set("v2", ["v1"]);
    await collector.collect(version);
    expect(shown("v2")).toEqual({
      [`generated-image:${IMAGE}`]: digestOf(cover),
      "google-font:inter|600|normal": inter?.sha256,
    });
  });

  it("goes on with what comes along only later, and is looked for no more often than that", async () => {
    const name = `generated-image:${IMAGE}`;
    const cover = store.keepBytes(CANVAS, picture()) ?? { sha256: "", bytes: 0 };
    const [first, beside] = ["v1", "v9"].map((versionId) => {
      return { canvasId: CANVAS, versionId, madeAt: 1 };
    }) as [CanvasEnclosedVersion, CanvasEnclosedVersion];
    store.came([first, beside]);
    const asset = { assetId: "hero", source: projectFile(HERO) };
    const earlier = { ...made("v2", [design({ assets: [asset] })]), isNewest: false };
    const version = made("v3", [image()]);
    for (const { versionId } of [earlier, version]) madeFrom.set(versionId, ["v1"]);
    for (const each of [earlier, version]) await collector.collect(each);

    store.tell(first, [{ name, ...cover }], CANVAS_SHOWN_BY.another);
    store.tell(beside, [{ name, ...cover }], CANVAS_SHOWN_BY.sender);
    // An earlier version of this computer may have shown something else by that path.
    store.tell(first, [{ name: `project-file:${HERO}`, ...cover }], CANVAS_SHOWN_BY.sender);
    for (const each of [earlier, version]) expect(collector.isWorth(each)).toBe(false);

    store.tell(first, [{ name, ...cover }], CANVAS_SHOWN_BY.sender);
    // It stays so until that was done, as when nothing may go out just then.
    isPlan = true;
    expect(collector.isWorth(version)).toBe(false);
    isPlan = false;
    expect([earlier, version].map((each) => collector.isWorth(each))).toEqual([false, true]);
    await collector.collect(version);
    expect(shown("v3")).toEqual({ [name]: cover.sha256 });
    expect(collector.isWorth(version)).toBe(false);
  });

  it("goes on with what comes along while it is being looked for", async () => {
    const name = `generated-image:${IMAGE}`;
    const cover = store.keepBytes(CANVAS, picture()) ?? { sha256: "", bytes: 0 };
    const before = { canvasId: CANVAS, versionId: "v1", madeAt: 1 };
    store.came([before]);
    const version = made("v2", [image(), block("video", { generatedVideoJobId: JOB })]);
    madeFrom.set("v2", ["v1"]);
    // The picture was looked for already by then.
    vi.spyOn(videos, "get").mockImplementation(() => {
      store.tell(before, [{ name, ...cover }], CANVAS_SHOWN_BY.sender);
      return undefined;
    });
    await collector.collect(version);
    expect(shown("v2")).toEqual({});
    expect(collector.isWorth(version)).toBe(true);
    await collector.collect(version);
    expect(shown("v2")).toEqual({ [name]: cover.sha256 });
    expect(collector.isWorth(version)).toBe(false);
  });

  it("is kept as it came where nothing of it is open in a thread", async () => {
    const cover = picture();
    const before = { canvasId: CANVAS, versionId: "v1", madeAt: 1 };
    store.came([before]);
    const what = store.keepBytes(CANVAS, cover) ?? { sha256: "", bytes: 0 };
    const all = [`generated-image:${IMAGE}`, `project-file:${HERO}`];
    store.tell(
      before,
      all.map((name) => ({ name, ...what })),
      CANVAS_SHOWN_BY.sender,
    );
    // Restored from the library, so that it is a version of this computer.
    const { definition } = made("v1", [
      image(),
      design({ assets: [{ assetId: "hero", source: projectFile(HERO) }] }),
    ]);
    versions = [];
    const given = { canvasId: CANVAS, definition };
    for (const versionId of ["v2", "v3"]) madeFrom.set(versionId, ["v1"]);
    await collector.collect({ ...given, versionId: "v3", madeAt: 3, isNewest: true });
    expect(Object.keys(shown("v3")).sort()).toEqual(all.sort());
    await collector.collect({ ...given, versionId: "v2", madeAt: 2, isNewest: false });
    expect(Object.keys(shown("v2"))).toEqual([`generated-image:${IMAGE}`]);
  });

  it("takes nobody's word for what a version of this computer shows", async () => {
    const forged = store.keepBytes(CANVAS, picture()) ?? { sha256: "", bytes: 0 };
    const clip = store.keepBytes(CANVAS, randomBytes(900)) ?? { sha256: "", bytes: 0 };
    const version = made("v1", [image(), block("video", { generatedVideoJobId: JOB })]);
    await collector.collect(version);
    const things = [
      { name: `generated-image:${IMAGE}`, ...forged },
      { name: `video:${JOB}`, ...clip },
    ];
    // Of this very version, and of one that it was not made from.
    store.tell(version, things, CANVAS_SHOWN_BY.another);
    const beside = { canvasId: CANVAS, versionId: "v9", madeAt: 9_000 };
    store.came([beside]);
    store.tell(beside, things, CANVAS_SHOWN_BY.sender);
    collector.sourcesChanged();
    await collector.collect(version);
    expect(store.isCollected(CANVAS, "v1")).toBe(false);
    const own = picture();
    images.set(IMAGE, own);
    const waves = randomBytes(3_000);
    videos.set(JOB, waves);
    collector.sourcesChanged();
    await collector.collect(version);
    expect(store.isCollected(CANVAS, "v1")).toBe(true);
    expect(shown("v1")).toEqual({
      [`generated-image:${IMAGE}`]: digestOf(own),
      [`video:${JOB}`]: digestOf(waves),
    });
  });
});

it("says how much there is of what versions show, each thing once", async () => {
  const cover = picture();
  images.set(IMAGE, cover);
  videos.set(JOB, randomBytes(3_000));
  made("v1", [image()]);
  made("v2", [image(), block("video", { generatedVideoJobId: JOB })]);
  const measure = collector.measure();
  expect(await measure(CANVAS, "v1")).toBe(cover.byteLength);
  expect(await measure(CANVAS, "v2")).toBe(3_000);
  expect(await measure(CANVAS, "v2")).toBe(0);
  expect(await measure(CANVAS, "elsewhere")).toBe(0);
  expect(store.offers()).toEqual([]);
});
