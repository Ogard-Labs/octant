import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { CONNECT_LIBRARY_PIECE_BYTES } from "@octant/contracts/connect-library";
import { libraryPieceStarts, type LibraryThing } from "@octant/domain/connect-library-enclosures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CANVAS_SHOWN_BY, CanvasEnclosureStore } from "./canvasEnclosureStore";

const { copyFile, link } = vi.hoisted(() => ({ copyFile: vi.fn(), link: vi.fn() }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  copyFile.mockImplementation(original.copyFile);
  link.mockImplementation(original.link);
  return { ...original, copyFile, link };
});

const CANVAS = "11111111-1111-4111-8111-111111111111";
const ROW = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ROW = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER = "22222222-2222-4222-8222-222222222222";
const DAY_MS = 24 * 60 * 60_000;
const PICTURE = "generated-image:cover";
const HERO = "project-file:hero.png";
const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const version = (versionId: string, madeAt = 1, canvasId = CANVAS) => ({
  canvasId,
  versionId,
  madeAt,
});

let folder: string;
let now: number;
let freeBytes: number;
let store: CanvasEnclosureStore;
const open = () => new CanvasEnclosureStore({ folder, now: () => now, freeBytes: () => freeBytes });

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "octant-enclosures-"));
  now = 1_000_000;
  freeBytes = Number.MAX_SAFE_INTEGER;
  store = open();
});
afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
});
function restart(): void {
  store.close();
  store = open();
}
const nameIt = (name: string, bytes: Uint8Array): LibraryThing => ({
  name,
  sha256: digestOf(bytes),
  bytes: bytes.byteLength,
});
/** A finished one, as Octant has it itself. */
function aVideo() {
  const bytes = randomBytes(5_000);
  const clip = join(folder, "clip.mp4");
  writeFileSync(clip, bytes);
  return { bytes, clip, what: { sha256: digestOf(bytes), bytes: bytes.byteLength } };
}
/** The file of a row with the piece that begins there, or one that has the same `again`. */
const fileOf = (row = ROW, from = 0, again = "") => ({ row, digest: `${from}${again}` });
/** Hands in what a row has of some bytes, those pieces only that are asked for. */
function pieces(
  bytes: Uint8Array,
  row = ROW,
  which = libraryPieceStarts(bytes.byteLength),
  again = "",
) {
  const { bytes: length, sha256 } = nameIt("", bytes);
  for (const from of which) {
    const piece = { canvasId: CANVAS, sha256, bytes: length, from };
    const data = bytes.subarray(from, from + CONNECT_LIBRARY_PIECE_BYTES);
    store.pieces.keep(fileOf(row, from, again), piece, data);
  }
  return sha256;
}
const lacks = (bytes: Uint8Array, row = ROW, from = 0, again = "") =>
  store.pieces.lacks(fileOf(row, from, again), {
    canvasId: CANVAS,
    sha256: digestOf(bytes),
    bytes: bytes.byteLength,
    from,
  });
/** Whether each file that a row has of it was found right. */
const isRight = (bytes: Uint8Array, row = ROW, again = "") =>
  libraryPieceStarts(bytes.byteLength).every((from) =>
    store.isRight(CANVAS, digestOf(bytes), fileOf(row, from, again)),
  );

describe("what is kept with an artifact", () => {
  it("is there after a restart, once however often it is kept, and for its artifact only", async () => {
    const bytes = randomBytes(2_000);
    const kept = store.keepBytes(CANVAS, bytes);
    expect(kept).toEqual({ sha256: digestOf(bytes), bytes: 2_000 });
    expect(store.keepBytes(CANVAS, bytes)).toEqual(kept);
    restart();
    expect(await store.read(CANVAS, digestOf(bytes))).toEqual(new Uint8Array(bytes));
    expect(store.has(randomUUID(), digestOf(bytes))).toBe(false);
    expect(readdirSync(join(folder, CANVAS))).toEqual([digestOf(bytes)]);
    // Nobody else who uses this computer reads it.
    expect(statSync(join(folder, CANVAS, digestOf(bytes))).mode & 0o077).toBe(0);
  });

  it("is let go of when its file is gone or is something else, so that it comes again", async () => {
    const bytes = randomBytes(2_000);
    const sha256 = digestOf(bytes);
    pieces(bytes);
    expect(lacks(bytes)).toBe(false);
    writeFileSync(join(folder, CANVAS, sha256), randomBytes(2_000));
    expect(await store.isIntact(CANVAS, sha256)).toBe(false);
    expect(store.has(CANVAS, sha256)).toBe(false);
    expect(lacks(bytes)).toBe(true);
    pieces(bytes);
    expect(await store.isIntact(CANVAS, sha256)).toBe(true);
    rmSync(join(folder, CANVAS, sha256));
    expect(await store.read(CANVAS, sha256)).toBeUndefined();
    expect(await store.pathOf(CANVAS, sha256)).toBeUndefined();
    expect(store.has(CANVAS, sha256)).toBe(false);
  });

  it("is looked over once more where its file was written to since", async () => {
    const [bytes, other] = [randomBytes(2_000), randomBytes(2_000)];
    const { sha256 = "" } = store.keepBytes(CANVAS, bytes) ?? {};
    for (let turn = 0; turn < 2; turn += 1) {
      expect(await store.isIntact(CANVAS, sha256)).toBe(true);
    }
    writeFileSync(join(folder, CANVAS, sha256), other);
    expect(await store.isIntact(CANVAS, sha256)).toBe(false);
  });

  it("is looked for once more where the version was made here, when the disk lost it", async () => {
    const [cover, other] = [randomBytes(300), randomBytes(300)];
    for (const bytes of [cover, other]) store.keepBytes(CANVAS, bytes);
    const { here } = CANVAS_SHOWN_BY;
    store.tell(version("v1"), [nameIt(PICTURE, cover)], here, { isAll: true });
    store.tell(version("v2"), [nameIt(PICTURE, other)], here, { isAll: true });
    rmSync(join(folder, CANVAS, digestOf(cover)));
    expect(await store.read(CANVAS, digestOf(cover))).toBeUndefined();
    restart();
    const isCollected = (versionId: string) => store.isCollected(CANVAS, versionId);
    expect(["v1", "v2"].map(isCollected)).toEqual([false, true]);
  });

  it("is a video under a second name, and nothing where that is not what it was said to be", async () => {
    const { bytes, clip, what } = aVideo();
    expect(await store.keepFile(CANVAS, clip, what)).toBe("kept");
    const path = await store.pathOf(CANVAS, what.sha256);
    expect(statSync(path ?? "").ino).toBe(statSync(clip).ino);
    rmSync(clip);
    expect(readFileSync(path ?? "").equals(bytes)).toBe(true);
    writeFileSync(clip, randomBytes(5_000));
    const other = { ...what, sha256: "0".repeat(64) };
    expect(await store.keepFile(CANVAS, clip, other)).toBe("failed");
    expect(await store.keepFile(CANVAS, join(folder, "none"), other)).toBe("failed");
    expect(readdirSync(join(folder, CANVAS))).toEqual([what.sha256]);
  });

  it("is not said to lack room where the video is gone or has another length", async () => {
    const { clip, what } = aVideo();
    freeBytes = 0;
    link.mockRejectedValueOnce(new Error("This disk has none."));
    expect(await store.keepFile(CANVAS, clip, what)).toBe("no-room");
    writeFileSync(clip, randomBytes(what.bytes - 1));
    expect(await store.keepFile(CANVAS, clip, what)).toBe("failed");
    rmSync(clip);
    expect(await store.keepFile(CANVAS, clip, what)).toBe("failed");
  });

  it("is said to lack room where somebody else took that while it was copied", async () => {
    const { clip, what } = aVideo();
    const fails = (left: number) => {
      link.mockRejectedValueOnce(new Error("This disk has none."));
      copyFile.mockImplementationOnce(async () => {
        freeBytes = left;
        throw new Error("It does not go on.");
      });
      return store.keepFile(CANVAS, clip, what);
    };
    expect(await fails(freeBytes)).toBe("failed");
    expect(await fails(0)).toBe("no-room");
    expect(readdirSync(join(folder, CANVAS))).toEqual([]);
  });

  it("is kept for each of several versions that show the same video and are looked at together", async () => {
    const { bytes, clip, what } = aVideo();
    link.mockClear();
    const kept = [1, 2, 3].map(() => store.keepFile(CANVAS, clip, what));
    expect(await Promise.all(kept)).toEqual(["kept", "kept", "kept"]);
    expect(link).toHaveBeenCalledTimes(1);
    expect(await store.isIntact(CANVAS, what.sha256)).toBe(true);
    expect(readFileSync(clip).equals(bytes)).toBe(true);
    expect(readdirSync(join(folder, CANVAS))).toEqual([what.sha256]);
  });

  it("is kept also where it comes from another computer in the middle of that", async () => {
    const { bytes, clip, what } = aVideo();
    const beside = join(folder, CANVAS, `${what.sha256}.new`);
    const kept = store.keepFile(CANVAS, clip, what);
    while (!existsSync(beside)) await setImmediate();
    pieces(bytes);
    expect(await kept).toBe("kept");
    expect(readdirSync(join(folder, CANVAS))).toEqual([what.sha256]);
  });

  it("is a copy of the video where the disk has no second names, while there is room for one", async () => {
    const none = new Error("This disk has none.");
    link.mockRejectedValueOnce(none).mockRejectedValueOnce(none);
    const { bytes, clip, what } = aVideo();
    freeBytes = 1024 ** 3 + what.bytes - 1;
    expect(await store.keepFile(CANVAS, clip, what)).toBe("no-room");
    expect(store.couldKeep(CANVAS, what)).toBe(false);
    freeBytes += 1;
    expect(store.couldKeep(CANVAS, what)).toBe(true);
    expect(await store.keepFile(CANVAS, clip, what)).toBe("kept");
    const path = (await store.pathOf(CANVAS, what.sha256)) ?? "";
    expect(statSync(path).ino).not.toBe(statSync(clip).ino);
    expect(readFileSync(path).equals(bytes)).toBe(true);
    // It is here now, however little room there is.
    freeBytes = 0;
    expect(store.couldKeep(CANVAS, what)).toBe(true);
  });

  it("never writes to the video itself, also where the disk made the second name and says it did not", async () => {
    link.mockImplementationOnce(async (from: string, to: string) => {
      linkSync(from, to);
      throw new Error("There was no answer.");
    });
    const { bytes, clip, what } = aVideo();
    expect(await store.keepFile(CANVAS, clip, what)).toBe("failed");
    expect(readFileSync(clip).equals(bytes)).toBe(true);
    expect(await store.keepFile(CANVAS, clip, what)).toBe("kept");
    expect(readdirSync(join(folder, CANVAS))).toEqual([what.sha256]);
  });

  it("is kept also after one that could not be", async () => {
    const { clip, what } = aVideo();
    const other = { ...what, sha256: "0".repeat(64) };
    store.onArrived(() => {
      throw new Error("Whoever is told does not cope with it.");
    });
    const first = store.keepFile(CANVAS, clip, what);
    const [wrong, again] = [other, what].map((each) => store.keepFile(CANVAS, clip, each));
    await expect(first).rejects.toThrow("does not cope");
    expect([await wrong, await again]).toEqual(["failed", "kept"]);
  });

  it("is none of those that still waited when Octant stopped", async () => {
    const { clip, what } = aVideo();
    const kept = [CANVAS, OTHER].map((canvasId) => store.keepFile(canvasId, clip, what));
    store.close();
    expect(await Promise.all(kept)).toEqual(["failed", "failed"]);
    expect([CANVAS, OTHER].filter((canvasId) => existsSync(join(folder, canvasId)))).toEqual([]);
    store = open();
  });

  it("is let go of where its file is not there when somebody's piece is compared with it", async () => {
    const video = randomBytes(CONNECT_LIBRARY_PIECE_BYTES + 10);
    const sha256 = pieces(video);
    await store.whenIdle();
    expect(isRight(video)).toBe(true);
    rmSync(join(folder, CANVAS, sha256));
    // Of what was found right before nothing is here any more either.
    pieces(video, ROW, [0]);
    expect(store.has(CANVAS, sha256)).toBe(false);
    expect([0, CONNECT_LIBRARY_PIECE_BYTES].map((from) => lacks(video, ROW, from))).toEqual([
      false,
      true,
    ]);
    pieces(video, ROW, [CONNECT_LIBRARY_PIECE_BYTES]);
    await store.whenIdle();
    expect(await store.isIntact(CANVAS, sha256)).toBe(true);
  });

  it("is not kept while this computer has less than a gigabyte to spare", () => {
    freeBytes = 1024 ** 3 + 1_999;
    const bytes = randomBytes(2_000);
    expect(store.keepBytes(CANVAS, bytes)).toBeUndefined();
    expect(lacks(bytes)).toBe(false);
    pieces(bytes);
    expect(store.has(CANVAS, digestOf(bytes))).toBe(false);
    freeBytes += 1;
    expect(lacks(bytes)).toBe(true);
    expect(store.keepBytes(CANVAS, bytes)).toBeDefined();
  });

  it("never keeps Octant from starting, whatever became of its folder", () => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
    // Something else lies where its folder should be.
    writeFileSync(folder, "");
    store = open();
    expect(store.keepBytes(CANVAS, randomBytes(2_000))).toBeUndefined();
    store.tell(version("v1"), [nameIt(PICTURE, randomBytes(20))], CANVAS_SHOWN_BY.sender);
    expect(store.find(CANVAS, "v1", PICTURE)).toMatchObject({ status: "comes" });
    expect(readFileSync(folder, "utf8")).toBe("");
  });

  it("begins anew, with the old one beside it, when its index does not open", () => {
    store.keepBytes(CANVAS, randomBytes(100));
    store.close();
    writeFileSync(join(folder, "index.sqlite"), "This is no index of anything.");
    store = open();
    expect(existsSync(join(folder, "index.sqlite.broken"))).toBe(true);
    expect(store.keepBytes(CANVAS, randomBytes(100))).toBeDefined();
  });

  it("goes on in memory and leaves its index as it is when the disk only fails just now", () => {
    const bytes = randomBytes(100);
    store.tell(version("v1"), [nameIt(PICTURE, bytes)], CANVAS_SHOWN_BY.here, { isAll: true });
    store.close();
    // Nothing can be written beside it.
    const beside = join(folder, "index.sqlite-wal");
    mkdirSync(beside);
    store = open();
    expect(store.find(CANVAS, "v1", PICTURE)).toBeUndefined();
    expect(store.keepBytes(CANVAS, bytes)).toBeDefined();
    store.close();
    rmSync(beside, { recursive: true });
    store = open();
    expect(existsSync(join(folder, "index.sqlite.broken"))).toBe(false);
    expect(store.isCollected(CANVAS, "v1")).toBe(true);
  });
});

describe("what comes in pieces", () => {
  const video = randomBytes(2 * CONNECT_LIBRARY_PIECE_BYTES + 10);
  const [first = 0, second = 0, third = 0] = libraryPieceStarts(video.byteLength);

  it("is here once all of them are, in whatever order and across a restart", async () => {
    const arrived: string[] = [];
    store.onArrived((canvasId) => arrived.push(canvasId));
    const sha256 = pieces(video, ROW, [third, first]);
    expect([first, second, third].map((from) => lacks(video, ROW, from))).toEqual([
      false,
      true,
      false,
    ]);
    restart();
    store.onArrived((canvasId) => arrived.push(canvasId));
    pieces(video, ROW, [second]);
    await store.whenIdle();
    expect(store.has(CANVAS, sha256)).toBe(true);
    expect(arrived).toEqual([CANVAS]);
    expect(readdirSync(join(folder, CANVAS))).toEqual([sha256]);
    expect(await store.isIntact(CANVAS, sha256)).toBe(true);
    // It can be handed back from here in the same pieces.
    const piece = { canvasId: CANVAS, sha256, bytes: video.byteLength, from: second };
    const back = store.pieces.read(OTHER_ROW, piece);
    expect(back?.byteLength).toBe(CONNECT_LIBRARY_PIECE_BYTES);
    expect(digestOf(back ?? new Uint8Array())).toBe(
      digestOf(video.subarray(second, second + CONNECT_LIBRARY_PIECE_BYTES)),
    );
  });

  it("is looked over when Octant starts, where it was whole and stopped before that", async () => {
    const sha256 = pieces(video);
    // Before it had the time for it.
    restart();
    await store.whenIdle();
    expect(store.has(CANVAS, sha256)).toBe(true);
  });

  it("comes again from the start where the disk lost what was there before all of it was", async () => {
    pieces(video, ROW, [first, second]);
    rmSync(join(folder, CANVAS), { recursive: true });
    pieces(video, ROW, [third]);
    rmSync(join(folder, CANVAS), { recursive: true });
    await store.whenIdle();
    restart();
    expect([first, second, third].map((from) => lacks(video, ROW, from))).toEqual([
      true,
      true,
      true,
    ]);
    const sha256 = pieces(video);
    await store.whenIdle();
    expect(store.has(CANVAS, sha256)).toBe(true);
  });

  it("is nothing where one row has something else, and is taken from another", async () => {
    const wrong = Buffer.from(video);
    wrong.writeUInt8(wrong.readUInt8(7) ^ 1, 7);
    const sha256 = digestOf(video);
    const at = (from: number) => ({ canvasId: CANVAS, sha256, bytes: video.byteLength, from });
    for (const from of [first, second, third]) {
      const data = wrong.subarray(from, from + CONNECT_LIBRARY_PIECE_BYTES);
      store.pieces.keep(fileOf(ROW, from), at(from), data);
    }
    await store.whenIdle();
    expect(store.has(CANVAS, sha256)).toBe(false);
    expect(store.isWrong(CANVAS, sha256, ROW)).toBe(true);
    expect(lacks(video)).toBe(false);
    expect(lacks(video, OTHER_ROW)).toBe(true);
    restart();
    expect(store.isWrong(CANVAS, sha256, ROW)).toBe(true);
    pieces(video, OTHER_ROW);
    await store.whenIdle();
    expect(store.has(CANVAS, sha256)).toBe(true);
    // Still known, so that the computer which has the right one sends it to the others.
    expect(store.isWrong(CANVAS, sha256, ROW)).toBe(true);
    expect(readdirSync(join(folder, CANVAS))).toEqual([sha256]);
  });

  it("comes once from each row, also where it is here already, to be compared with that", async () => {
    const sha256 = pieces(video);
    await store.whenIdle();
    // It is what the first row had. Of the other nothing is known before its pieces came.
    for (let turn = 0; turn < 2; turn += 1) {
      expect([ROW, OTHER_ROW].map((row) => isRight(video, row))).toEqual([true, false]);
      expect([lacks(video), lacks(video, OTHER_ROW)]).toEqual([false, true]);
      restart();
      await store.whenIdle();
      expect(store.has(CANVAS, sha256)).toBe(true);
    }
    // That takes up no room.
    freeBytes = 0;
    expect(lacks(video, OTHER_ROW)).toBe(true);
    pieces(video, OTHER_ROW, [first, third]);
    restart();
    expect(isRight(video, OTHER_ROW)).toBe(false);
    expect(lacks(video, OTHER_ROW, first)).toBe(false);
    pieces(video, OTHER_ROW, [second]);
    expect(isRight(video, OTHER_ROW)).toBe(true);
    expect(readdirSync(join(folder, CANVAS))).toEqual([sha256]);
  });

  it("comes again in another file of the same row, which may have something else", async () => {
    const sha256 = pieces(video);
    await store.whenIdle();
    pieces(video, OTHER_ROW);
    for (const row of [ROW, OTHER_ROW]) {
      expect([isRight(video, row, "again"), lacks(video, row, second, "again")]).toEqual([
        false,
        true,
      ]);
    }
    pieces(video, ROW, undefined, "again");
    restart();
    expect([isRight(video, ROW, "again"), lacks(video, ROW, second, "again")]).toEqual([
      true,
      false,
    ]);
    expect(isRight(video)).toBe(true);
    const at = { canvasId: CANVAS, sha256, bytes: video.byteLength, from: second };
    const file = fileOf(OTHER_ROW, second, "again");
    store.pieces.keep(file, at, randomBytes(CONNECT_LIBRARY_PIECE_BYTES));
    expect([isRight(video, OTHER_ROW), store.isWrong(CANVAS, sha256, OTHER_ROW)]).toEqual([
      false,
      true,
    ]);
    expect(await store.isIntact(CANVAS, sha256)).toBe(true);
    // Until it is here whole one file of each piece will do.
    const other = randomBytes(CONNECT_LIBRARY_PIECE_BYTES + 10);
    pieces(other, ROW, [first]);
    expect(lacks(other, ROW, first, "again")).toBe(false);
    pieces(other, ROW, [second]);
    await store.whenIdle();
    expect(lacks(other, ROW, first, "again")).toBe(true);
  });

  it("is compared from the start where only some of it came before it was here", async () => {
    pieces(video, OTHER_ROW, [first, second]);
    pieces(video);
    await store.whenIdle();
    restart();
    expect(isRight(video, OTHER_ROW)).toBe(false);
    expect([first, second].map((from) => lacks(video, OTHER_ROW, from))).toEqual([true, true]);
    pieces(video, OTHER_ROW);
    await store.whenIdle();
    expect(isRight(video, OTHER_ROW)).toBe(true);
    // What was made here is no row's before one was compared with it.
    const made = randomBytes(300);
    store.keepBytes(CANVAS, made);
    expect(isRight(made)).toBe(false);
    pieces(made);
    expect(isRight(made)).toBe(true);
  });

  it("is wrong at once where it is one piece, or is said to be of two sizes", () => {
    const small = randomBytes(500);
    const at = { canvasId: CANVAS, sha256: digestOf(small), bytes: 500, from: 0 };
    store.pieces.keep(fileOf(), at, randomBytes(500));
    expect(store.isWrong(CANVAS, at.sha256, ROW)).toBe(true);
    pieces(video, ROW, [first]);
    const sha256 = digestOf(video);
    const other = { canvasId: CANVAS, sha256, bytes: video.byteLength + 1, from: second };
    const data = video.subarray(second, second + CONNECT_LIBRARY_PIECE_BYTES);
    store.pieces.keep(fileOf(ROW, second), other, data);
    expect(store.isWrong(CANVAS, sha256, ROW)).toBe(true);
  });

  it("never takes the place of what is here, whatever is said of its length", async () => {
    const small = randomBytes(500);
    const sha256 = digestOf(small);
    store.keepBytes(CANVAS, small);
    store.tell(version("v1"), [nameIt(PICTURE, small)], CANVAS_SHOWN_BY.here, { isAll: true });
    for (const [row, bytes] of [
      [ROW, 3 * CONNECT_LIBRARY_PIECE_BYTES],
      [OTHER_ROW, 400],
    ] as const) {
      const longer = { canvasId: CANVAS, sha256, bytes, from: 0 };
      const data = randomBytes(Math.min(bytes, CONNECT_LIBRARY_PIECE_BYTES));
      store.pieces.keep(fileOf(row), longer, data);
      expect(store.isWrong(CANVAS, sha256, row)).toBe(true);
    }
    expect(await store.read(CANVAS, sha256)).toEqual(new Uint8Array(small));
    expect(store.isCollected(CANVAS, "v1")).toBe(true);
    // The word of whoever said the length goes for nothing either.
    const longer = { ...nameIt(HERO, small), bytes: 3 * CONNECT_LIBRARY_PIECE_BYTES };
    store.tell(version("v2", 2), [longer], CANVAS_SHOWN_BY.sender);
    expect(store.find(CANVAS, "v2", HERO)).toMatchObject({ status: "here", bytes: 500 });
    expect(store.offers().flatMap(({ things }) => things.map(({ bytes }) => bytes))).toEqual([
      500, 500,
    ]);
  });

  it("takes room for what is left of it, and not for all of it each time", async () => {
    // Enough for all of it, and less than that once some of it is here.
    freeBytes = 1024 ** 3 + video.byteLength;
    pieces(video, ROW, [first]);
    freeBytes -= CONNECT_LIBRARY_PIECE_BYTES;
    store.tell(version("v1"), [nameIt("video:waves", video)], CANVAS_SHOWN_BY.sender);
    const left = video.byteLength - CONNECT_LIBRARY_PIECE_BYTES;
    expect(store.coming(() => true)).toEqual({ things: 1, bytes: left, hasRoom: true });
    expect(lacks(video, ROW, second)).toBe(true);
    // Of another row nothing is here yet.
    expect(lacks(video, OTHER_ROW, second)).toBe(false);
    pieces(video, ROW, [second]);
    freeBytes -= CONNECT_LIBRARY_PIECE_BYTES;
    pieces(video, ROW, [third]);
    await store.whenIdle();
    expect(store.has(CANVAS, digestOf(video))).toBe(true);
  });

  it("never lies anywhere but in the folder of its artifact", () => {
    const small = randomBytes(500);
    const sha256 = digestOf(small);
    const at = { canvasId: CANVAS, sha256, bytes: 500, from: 0 };
    const before = readdirSync(folder).sort();
    store.pieces.keep(fileOf(), { ...at, canvasId: "../outside" }, small);
    store.pieces.keep(fileOf(), { ...at, canvasId: `${CANVAS}/../../outside` }, small);
    store.pieces.keep(fileOf("../outside"), { ...at, bytes: 900 }, small);
    store.pieces.keep(fileOf(), { ...at, sha256: "../outside" }, small);
    expect(store.keepBytes("..", small)).toBeUndefined();
    store.tell(version("v1"), [{ name: PICTURE, sha256: "../outside", bytes: 5 }], 0);
    expect(store.find(CANVAS, "v1", PICTURE)).toBeUndefined();
    expect(readdirSync(folder).sort()).toEqual(before);
  });
});

describe("what a version shows", () => {
  const cover = randomBytes(300);
  const other = randomBytes(300);
  const { another, here, sender } = CANVAS_SHOWN_BY;

  it("is what it is said to, by the best of those who say it", () => {
    store.keepBytes(CANVAS, cover);
    store.came([version("v1")]);
    const find = () => store.find(CANVAS, "v1", PICTURE);
    store.tell(version("v1"), [nameIt(PICTURE, other)], another);
    expect(find()).toMatchObject({ status: "comes", said: { sha256: digestOf(other) } });
    store.tell(version("v1"), [nameIt(PICTURE, cover)], sender);
    expect(find()).toMatchObject({ status: "here", sha256: digestOf(cover), isOfVersion: true });
    // Of two that are as good, the first.
    store.tell(version("v1"), [nameIt(PICTURE, other)], sender);
    store.tell(version("v1"), [nameIt(PICTURE, other)], another);
    expect(find()).toMatchObject({ sha256: digestOf(cover) });
    store.tell(version("v1"), [nameIt(PICTURE, other)], here);
    restart();
    expect(find()).toMatchObject({ status: "comes", said: { sha256: digestOf(other) } });
  });

  it("is what another version shows by a name that always means the same", () => {
    store.keepBytes(CANVAS, cover);
    store.came([version("v1", 1), version("v2", 2)]);
    expect(store.find(CANVAS, "v2", PICTURE)).toEqual({ status: "comes" });
    store.tell(version("v1", 1), [nameIt(PICTURE, cover)], sender);
    expect(store.find(CANVAS, "v2", PICTURE)).toMatchObject({
      status: "here",
      isOfVersion: false,
    });
    expect(store.find(CANVAS, "v2", "generated-image:none")).toEqual({ status: "comes" });
    now += 10 * 60_000;
    expect(store.find(CANVAS, "v2", "generated-image:none")).toBeUndefined();
  });

  it("waits a while for its own word on a file of the Project", () => {
    store.keepBytes(CANVAS, cover);
    store.keepBytes(CANVAS, other);
    store.came([version("v1", 1), version("v2", 2), version("v3", 3)]);
    store.tell(version("v1", 1), [nameIt(HERO, cover)], sender);
    store.tell(version("v3", 3), [nameIt(HERO, other)], sender);
    expect(store.find(CANVAS, "v2", HERO)).toEqual({ status: "comes" });
    now += 10 * 60_000;
    // It was most likely made from the one before it.
    expect(store.find(CANVAS, "v2", HERO)).toMatchObject({
      sha256: digestOf(cover),
      isOfVersion: false,
    });
    expect(store.find(CANVAS, "v1", HERO)).toMatchObject({ sha256: digestOf(cover) });
  });

  it("is what the version nearest before it shows, or else the first after it", () => {
    const those = [cover, other, randomBytes(300), randomBytes(300)];
    for (const [at, bytes] of those.entries()) {
      store.keepBytes(CANVAS, bytes);
      store.tell(version(`v${10 * (at + 1)}`, 10 * (at + 1)), [nameIt(HERO, bytes)], sender);
    }
    const shown = (versionId: string, madeAt?: number) => {
      const found = store.find(CANVAS, versionId, HERO, madeAt);
      return found?.status === "here" ? those.map(digestOf).indexOf(found.sha256) : undefined;
    };
    for (const [madeAt, at] of [
      [5, 0],
      [15, 0],
      [30, 2],
      [35, 2],
      [99, 3],
    ] as const) {
      // One that was made in Plan is not known here, and whoever asks knows when that was.
      expect(shown("in-plan", madeAt)).toBe(at);
      store.wereMade([version(`w${madeAt}`, madeAt)]);
      expect(shown(`w${madeAt}`)).toBe(at);
    }
    expect(shown("unknown")).toBe(3);
    expect(store.find(CANVAS, "unknown", PICTURE)).toBeUndefined();
  });

  it("is from the computer that it first came from, whatever is known of that later", () => {
    const makers = () => ["v1", "v2"].map((versionId) => store.makerOf(CANVAS, versionId));
    store.came([{ ...version("v1"), maker: "laptop" }, version("v2")]);
    expect(makers()).toEqual(["laptop", undefined]);
    store.came([
      { ...version("v1"), maker: "mini" },
      { ...version("v2"), maker: "mini" },
    ]);
    store.came([version("v1"), version("v2")]);
    restart();
    expect(makers()).toEqual(["laptop", "mini"]);
  });

  it("is not on its way for a version that was made here", () => {
    store.wereMade([version("v1")]);
    expect(store.find(CANVAS, "v1", PICTURE)).toBeUndefined();
    expect(store.isCollected(CANVAS, "v1")).toBe(false);
    store.tell(version("v1"), [nameIt(PICTURE, cover)], here, { isAll: true });
    restart();
    expect(store.isCollected(CANVAS, "v1")).toBe(true);
  });

  it("is offered to the others where it is here, newest first, and counted where it is not", () => {
    store.keepBytes(CANVAS, cover);
    store.tell(version("v1", 1), [nameIt(PICTURE, cover), nameIt(HERO, other)], here);
    store.tell(version("v2", 2), [nameIt(HERO, cover)], here);
    expect(store.offers().map(({ things, versionId }) => [versionId, things.length])).toEqual([
      ["v2", 1],
      ["v1", 1],
    ]);
    expect(store.coming(() => true)).toEqual({ things: 1, bytes: 300, hasRoom: true });
    expect(store.coming(() => false)).toEqual({ things: 0, bytes: 0, hasRoom: true });
    store.came([version("v3", 3)]);
    store.tell(version("v3", 3), [nameIt(HERO, other)], sender);
    const asked: unknown[] = [];
    store.coming(({ canvasId, since, versionId }, { bytes, sha256 }) => {
      asked.push([canvasId, versionId, since, sha256, bytes]);
      return true;
    });
    // One that was made here is known since then.
    expect(asked).toEqual([
      [CANVAS, "v1", 1, digestOf(other), 300],
      [CANVAS, "v3", now, digestOf(other), 300],
    ]);
    freeBytes = 0;
    expect(store.coming(() => true).hasRoom).toBe(false);
    expect([...store.namesOf(CANVAS)].sort()).toEqual([PICTURE, HERO].sort());
  });

  it("is never offered as this computer's own word where only another one says it", () => {
    for (const bytes of [cover, other]) store.keepBytes(CANVAS, bytes);
    store.tell(version("v1", 1), [nameIt(HERO, other)], another);
    store.wereMade([version("v1", 1), version("v2", 2)]);
    store.tell(version("v2", 2), [nameIt(PICTURE, cover)], here);
    store.tell(version("v2", 2), [nameIt(HERO, other)], another);
    store.came([version("v3", 3)]);
    store.tell(version("v3", 3), [nameIt(HERO, other)], another);
    const offered = () =>
      store
        .offers()
        .map(({ isMadeHere, things, versionId }) => [
          versionId,
          isMadeHere,
          ...things.map(({ name }) => name),
        ]);
    const news = ["v3", false, HERO];
    expect(offered()).toEqual([news, ["v2", true, PICTURE]]);
    restart();
    expect(offered()).toEqual([news, ["v2", true, PICTURE]]);
    // It said so itself, before its own copies were lost.
    store.tell(version("v1", 1), [nameIt(HERO, other)], sender);
    expect(offered()).toEqual([news, ["v2", true, PICTURE], ["v1", true, HERO]]);
  });

  it("is said of the versions that one was made from by nobody but whom they are from", () => {
    store.tell(version("v1", 1), [nameIt(PICTURE, cover), nameIt(HERO, cover)], sender);
    store.tell(version("v2", 2), [nameIt(HERO, other)], here);
    store.tell(version("v3", 3), [nameIt(HERO, cover), nameIt("video:waves", other)], another);
    const shown = store.shownBy(CANVAS, ["v3", "v2", "v1", "v0"]);
    expect([...shown].map(([name, { sha256 }]) => [name, sha256])).toEqual([
      [HERO, digestOf(other)],
      [PICTURE, digestOf(cover)],
    ]);
  });

  it("was heard of once more only when somebody who is believed says something new of it", () => {
    const [cover, hero] = [nameIt(PICTURE, randomBytes(20)), nameIt(HERO, randomBytes(20))];
    const heard = [store.heardOf(CANVAS)];
    const tells = (things: ReadonlyArray<LibraryThing>, by: 0 | 1 | 2) => {
      store.tell(version("v1"), things, by);
      const now = store.heardOf(CANVAS);
      const isNew = !heard.includes(now);
      heard.push(now);
      return isNew;
    };
    expect(tells([cover], another)).toBe(false);
    expect(tells([cover], sender)).toBe(true);
    expect(tells([cover], sender)).toBe(false);
    expect(tells([cover, hero], sender)).toBe(true);
    expect(tells([hero], here)).toBe(true);
    expect(tells([hero], here)).toBe(false);
    expect(store.heardOf(OTHER)).toBe(0);
  });

  it("is said by this computer itself, or it is not its own word", () => {
    const [cover, hero] = [nameIt(PICTURE, randomBytes(20)), nameIt(HERO, randomBytes(20))];
    store.tell(version("v1"), [cover], here);
    store.tell(version("v1"), [hero], sender);
    store.tell(version("v2"), [cover], another);
    const own = ["v1", "v2"].flatMap((versionId) =>
      [PICTURE, HERO].map((name) => store.ownWord(CANVAS, versionId, name)?.sha256),
    );
    expect(own).toEqual([cover.sha256, undefined, undefined, undefined]);
    expect(store.ownWord(OTHER, "v1", PICTURE)).toBeUndefined();
  });

  it("was lost once more only when the disk lost some of it, or it began anew", async () => {
    const [cover, other] = [randomBytes(300), randomBytes(300)];
    expect(store.lostOf(CANVAS)).toBeUndefined();
    store.wereMade([version("v1")]);
    for (const bytes of [cover, other]) store.keepBytes(CANVAS, bytes);
    store.tell(version("v1"), [nameIt(PICTURE, cover)], here);
    const before = store.lostOf(CANVAS);
    expect(before).toBeDefined();
    expect(await store.read(CANVAS, digestOf(cover))).toBeDefined();
    expect(store.lostOf(CANVAS)).toBe(before);
    rmSync(join(folder, CANVAS, digestOf(cover)));
    expect(await store.read(CANVAS, digestOf(cover))).toBeUndefined();
    const after = store.lostOf(CANVAS);
    expect(after).not.toBe(before);
    store.forget([CANVAS]);
    expect(store.lostOf(CANVAS)).toBeUndefined();
    store.wereMade([version("v1")]);
    expect([before, after]).not.toContain(store.lostOf(CANVAS));
  });
});

describe("an artifact that goes", () => {
  const cover = randomBytes(300);

  it("takes everything along, and only a version of it brings it back", () => {
    store.came([version("v1")]);
    pieces(cover);
    store.tell(version("v1"), [nameIt(PICTURE, cover)], CANVAS_SHOWN_BY.sender);
    store.forget([CANVAS]);
    expect(existsSync(join(folder, CANVAS))).toBe(false);
    for (let turn = 0; turn < 2; turn += 1) {
      expect(store.find(CANVAS, "v1", PICTURE)).toBeUndefined();
      // What still lies on Octant Connect is not asked for any more.
      expect(lacks(cover)).toBe(false);
      pieces(cover);
      store.tell(version("v1"), [nameIt(PICTURE, cover)], CANVAS_SHOWN_BY.sender);
      expect(store.has(CANVAS, digestOf(cover))).toBe(false);
      restart();
    }
    // It was made or sent once more.
    store.came([version("v2")]);
    expect(lacks(cover)).toBe(true);
    pieces(cover);
    expect(store.has(CANVAS, digestOf(cover))).toBe(true);
  });

  it("is swept away when Octant starts, and a day after it came where no version did", () => {
    const [known, deleted] = [randomUUID(), randomUUID()];
    for (const canvasId of [CANVAS, known, deleted]) store.keepBytes(canvasId, cover);
    store.came([version("v1", 1, deleted)]);
    const isKnown = (canvasId: string) => canvasId === known;
    const isHere = () =>
      [CANVAS, known, deleted].map((canvasId) => store.has(canvasId, digestOf(cover)));
    store.sweep(isKnown);
    // One that had a version here was deleted. Of the other that may still be on its way.
    expect(isHere()).toEqual([true, true, false]);
    now += DAY_MS;
    store.sweep(isKnown);
    expect(isHere()).toEqual([false, true, false]);
  });

  it("stays where Octant stops before it could be swept away", () => {
    store.came([version("v1")]);
    store.keepBytes(CANVAS, cover);
    store.close();
    // The journal, which would say what is known, is closed by then as well.
    const isKnown = vi.fn(() => false);
    store.sweep(isKnown);
    expect(isKnown).not.toHaveBeenCalled();
    store = open();
    expect(store.has(CANVAS, digestOf(cover))).toBe(true);
  });

  it("goes for good also where the disk did not let go of it at first", () => {
    for (const canvasId of [CANVAS, OTHER]) store.keepBytes(canvasId, cover);
    const [kept, left] = [join(folder, OTHER), join(folder, CANVAS)];
    store.forget([CANVAS]);
    // As when a file of it was open somewhere, or Octant stopped in the middle.
    mkdirSync(left);
    writeFileSync(join(left, digestOf(cover)), cover);
    writeFileSync(join(kept, `${digestOf(cover)}.new`), cover);
    restart();
    store.sweep(() => true);
    expect(existsSync(left)).toBe(false);
    expect(readdirSync(kept)).toEqual([digestOf(cover)]);
  });

  it("never keeps whoever deletes it from going on, and leaves no name of it behind", () => {
    writeFileSync(join(folder, "index.sqlite.broken"), "project-file:plans/secret.png");
    store.keepBytes(CANVAS, cover);
    store.forget([CANVAS]);
    expect(existsSync(join(folder, "index.sqlite.broken"))).toBe(false);
    store.close();
    expect(() => store.forget([OTHER])).not.toThrow();
    store = open();
  });
});
