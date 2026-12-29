import { CONNECT_LIBRARY_PIECE_BYTES } from "@octant/contracts/connect-library";
import { describe, expect, it } from "vitest";
import {
  LibraryEnclosed,
  libraryEnclosuresDue,
  libraryHasRoomFor,
  libraryListRoom,
  libraryPiecesRoom,
  libraryPieceStarts,
  libraryRoomLevel,
  type LibraryEnclosedFile,
  type LibraryThing,
} from "./connectLibraryEnclosures";

const PIECE = CONNECT_LIBRARY_PIECE_BYTES;
const thing = (name: string, sha256: string, bytes = 100): LibraryThing => ({
  name,
  sha256,
  bytes,
});
const lists = (
  row: string,
  versionId: string,
  ...things: ReadonlyArray<LibraryThing>
): LibraryEnclosedFile => {
  return { kind: "shows", row, digest: `list/${versionId}`, canvasId: "page", versionId, things };
};
const piece = (
  row: string,
  { bytes, sha256 }: LibraryThing,
  from = 0,
  digest = `${sha256}/${String(from)}`,
): LibraryEnclosedFile => {
  return { kind: "piece", row, digest, canvasId: "page", sha256, bytes, from };
};

interface Given {
  /** The versions that were made by the computer that writes in row `a`. */
  readonly made?: ReadonlyArray<string>;
  /** Rows of computers that write nothing more. */
  readonly gone?: ReadonlyArray<string>;
  /** Rows, or files of one, of which it is not known that they have what they say. */
  readonly unsure?: ReadonlyArray<string>;
  readonly row?: string;
}
type Versions = ReadonlyArray<readonly [versionId: string, ...things: ReadonlyArray<LibraryThing>]>;

/** What the library lacks of what one computer has, for versions of one page, newest first. */
function lacking(
  files: ReadonlyArray<LibraryEnclosedFile>,
  versions: Versions,
  { gone = [], made, row = "a", unsure = [] }: Given = {},
) {
  const { leaves, says, sends } = libraryEnclosuresDue({
    row,
    enclosed: new LibraryEnclosed(files),
    versions: versions.map(([versionId, ...things]) => {
      const isMadeHere = made?.includes(versionId) ?? true;
      return { canvasId: "page", versionId, isMadeHere, things };
    }),
    whose: (each) => (each === row ? "own" : gone.includes(each) ? "gone" : "another"),
    isRight: (_canvasId, _sha256, { digest, row: of }) =>
      !unsure.includes(of) && !unsure.includes(digest),
  });
  const pieces = (some: typeof sends) => some.map(({ lacks, sha256 }) => [sha256, ...lacks]);
  return {
    says: says.map(({ things, versionId }) => [versionId, ...things.map(({ name }) => name)]),
    sends: pieces(sends),
    leaves: pieces(leaves),
  };
}
/** What the one that made these versions has to send. */
function due(...of: Parameters<typeof lacking>) {
  const { leaves, ...all } = lacking(...of);
  expect(leaves).toEqual([]);
  return all;
}

describe("what is still to be sent of what artifacts show", () => {
  const cover = thing("generated-image:cover", "c0");
  const hero = thing("project-file:hero.png", "40");

  it("is a list and the bytes, and nothing once both are there", () => {
    expect(due([], [["v1", cover]])).toEqual({
      says: [["v1", cover.name]],
      sends: [["c0", 0]],
    });
    expect(due([lists("a", "v1", cover)], [["v1", cover]])).toEqual({
      says: [],
      sends: [["c0", 0]],
    });
    expect(due([lists("a", "v1", cover), piece("a", cover)], [["v1", cover]])).toEqual({
      says: [],
      sends: [],
    });
  });

  it("is a list for each version that shows a picture, and its bytes once", () => {
    const versions = [
      ["v3", cover],
      ["v2", cover],
      ["v1", cover],
    ] as const;
    const says = versions.map(([versionId, { name }]) => [versionId, name]);
    expect(due([], versions)).toEqual({ says, sends: [["c0", 0]] });
    // Whoever deleted the first one for good learns by it what the others show.
    const there = [lists("a", "v1", cover), piece("a", cover)];
    expect(due(there, versions)).toEqual({ says: says.slice(0, 2), sends: [] });
  });

  it("is a list of what a file of the Project was then, and the bytes of each once", () => {
    const later = thing(hero.name, "41");
    expect(
      due(
        [],
        [
          ["v3", later],
          ["v2", hero],
          ["v1", hero],
        ],
      ),
    ).toEqual({
      says: [
        ["v3", hero.name],
        ["v2", hero.name],
        ["v1", hero.name],
      ],
      sends: [
        ["41", 0],
        ["40", 0],
      ],
    });
  });

  it("is said once more where another list has something else for that version", () => {
    const other = thing(cover.name, "ff");
    const there = [lists("b", "v3", other), piece("a", cover)];
    for (const made of [["v3"], []]) {
      expect(due(there, [["v3", cover]], { made }).says).toEqual([["v3", cover.name]]);
      const said = [...there, lists("a", "v3", cover)];
      expect(due(said, [["v3", cover]], { made }).says).toEqual([]);
      // Within one list the first word is what everybody reads.
      expect(due([lists("a", "v3", other, cover)], [["v3", cover]], { made }).says).toEqual([
        ["v3", cover.name],
      ]);
    }
  });

  it("is said and sent by the one that made the version, whoever says the same", () => {
    const video = thing("video:waves", "ee", 2 * PIECE);
    const there = [lists("b", "v1", cover, video), piece("b", video)];
    expect(due(there, [["v1", cover, video]])).toEqual({
      says: [["v1", cover.name, video.name]],
      sends: [
        ["c0", 0],
        ["ee", 0, PIECE],
      ],
    });
    // Also where a later version of another shows it, and that one is to send it.
    const later = [...there, lists("b", "v2", cover)];
    const versions = [
      ["v2", cover],
      ["v1", cover],
    ] as const;
    expect(due(later, versions, { made: ["v1"] })).toEqual({
      says: [["v1", cover.name]],
      sends: [["c0", 0]],
    });
  });

  it("is all of it where the pieces that are there are said to be of another length", () => {
    const longer = { ...cover, bytes: 3 * PIECE };
    const there = [
      lists("a", "v1", cover),
      lists("b", "v1", longer),
      ...libraryPieceStarts(longer.bytes).map((from) => piece("b", longer, from)),
    ];
    expect(due(there, [["v1", cover]]).sends).toEqual([["c0", 0]]);
  });

  it("names the versions that show it, and is read of the artifacts in question only", () => {
    const things = [cover];
    const unread = () => {
      throw new Error("Nobody asked about that one.");
    };
    const other = { ...lists("b", "w1"), canvasId: "other" };
    Object.defineProperty(other, "things", { get: unread });
    const { sends } = libraryEnclosuresDue({
      row: "a",
      enclosed: new LibraryEnclosed([lists("a", "v1", cover), other]),
      versions: ["v2", "v1"].map((versionId) => {
        return { canvasId: "page", versionId, isMadeHere: true, things };
      }),
      whose: (row) => (row === "a" ? "own" : "another"),
      isRight: () => true,
    });
    expect(sends.map(({ versionIds }) => versionIds)).toEqual([["v2", "v1"]]);
  });

  it("goes through each list once, however many versions and lists there are", () => {
    let read = 0;
    const counted = (file: LibraryEnclosedFile, things: ReadonlyArray<LibraryThing>) =>
      Object.defineProperty({ ...file }, "things", {
        get: () => {
          read += 1;
          return things;
        },
      });
    const all = Array.from({ length: 200 }, (_, at) => thing(`project-file:${at}.png`, `f${at}`));
    const versions = all.map((each, at) => [`v${at}`, each] as const);
    const files = versions.map(([versionId, each]) => counted(lists("b", versionId), [each]));
    expect(lacking(files, versions, { made: [] }).leaves).toHaveLength(200);
    expect(read).toBe(200);
    // As somebody might who wants it to take long.
    const false_ = all.map((each) => counted(lists("b", "v1"), [{ ...each, sha256: "ff" }]));
    expect(lacking(false_, [["v1", ...all]], { made: [] }).says).toHaveLength(1);
    expect(read).toBe(400);
  });

  it("is left to the computer that said it, unless that writes nothing more", () => {
    const there = [lists("b", "v1", cover)];
    const versions = [["v1", cover]] as const;
    expect(lacking(there, versions, { made: [] })).toEqual({
      says: [],
      sends: [],
      leaves: [["c0", 0]],
    });
    expect(due(there, versions, { made: [], gone: ["b"] }).sends).toEqual([["c0", 0]]);
    // It said the same itself, or says it now for a version that nobody spoke of.
    const said = [...there, lists("a", "v1", cover)];
    expect(due(said, versions, { made: [] }).sends).toEqual([["c0", 0]]);
    expect(due(there, [["v2", cover], ...versions], { made: [] })).toEqual({
      says: [["v2", cover.name]],
      sends: [["c0", 0]],
    });
  });

  it("begins with something else in each row where that is done for others, and with its own", () => {
    const some = ["1a", "5b", "9c", "dd"].map((sha256) => thing(`video:${sha256}`, sha256));
    const [first = cover] = some;
    const versions = some.map((each) => [`v-${each.sha256}`, each] as const);
    const there = versions.map(([versionId, each]) => lists("x", versionId, each));
    const order = (row: string, given: Given) =>
      lacking(there, versions, { made: [], row, ...given });
    const digests = (of: ReadonlyArray<ReadonlyArray<unknown>>) => of.map(([sha256]) => sha256);
    for (const [row, inOrder] of [
      ["00", ["1a", "5b", "9c", "dd"]],
      ["7f", ["9c", "dd", "1a", "5b"]],
      ["ff", ["1a", "5b", "9c", "dd"]],
    ] as const) {
      expect(digests(order(row, {}).leaves)).toEqual(inOrder);
      expect(digests(order(row, { gone: ["x"] }).sends)).toEqual(inOrder);
    }
    const own = order("7f", { gone: ["x"], made: [`v-${first.sha256}`] });
    expect(digests(own.sends)).toEqual(["1a", "9c", "dd", "5b"]);
  });

  it("goes on with the pieces that its own row lacks", () => {
    const video = thing("video:waves", "ee", 2 * PIECE + 1);
    const list = lists("a", "v1", video);
    expect(due([list, piece("a", video, PIECE)], [["v1", video]]).sends).toEqual([
      ["ee", 0, 2 * PIECE],
    ]);
    // Pieces of two rows are not one video, since one of them may be something else.
    const half = [list, piece("b", video, 0), piece("a", video, PIECE), piece("a", video, 0)];
    expect(due(half, [["v1", video]]).sends).toEqual([["ee", 2 * PIECE]]);
    const whole = [list, ...[0, PIECE, 2 * PIECE].map((from) => piece("b", video, from))];
    expect(due(whole, [["v1", video]]).sends).toEqual([]);
    // What that row has turned out to be something else, or was never looked at.
    const all = [["ee", 0, PIECE, 2 * PIECE]];
    expect(due(whole, [["v1", video]], { unsure: ["b"] }).sends).toEqual(all);
    // One file that nobody looked at yet may be what others get of that row.
    const more = [...whole, piece("b", video, PIECE, "more")];
    expect(due(more, [["v1", video]]).sends).toEqual([]);
    expect(due(more, [["v1", video]], { unsure: ["more"] }).sends).toEqual(all);
  });

  it("is not for ever what it sent wrongly itself", () => {
    const there = [lists("a", "v1", cover), piece("a", cover)];
    expect(due(there, [["v1", cover]], { unsure: ["a"] }).sends).toEqual([]);
  });

  it("keeps artifacts apart", () => {
    const { says, sends } = libraryEnclosuresDue({
      row: "a",
      enclosed: new LibraryEnclosed([lists("a", "v1", cover), piece("a", cover)]),
      versions: [{ canvasId: "other", versionId: "w1", isMadeHere: true, things: [cover] }],
      whose: (row) => (row === "a" ? "own" : "another"),
      isRight: () => true,
    });
    expect(says).toHaveLength(1);
    expect(sends).toHaveLength(1);
  });
});

describe("room for them", () => {
  it("is what the locked files take", () => {
    expect(libraryPieceStarts(1)).toEqual([0]);
    expect(libraryPieceStarts(PIECE)).toEqual([0]);
    expect(libraryPieceStarts(PIECE + 1)).toEqual([0, PIECE]);
    expect(libraryPiecesRoom(PIECE, [0])).toBe(4 * 1024 * 1024);
    expect(libraryPiecesRoom(2 * PIECE, [PIECE])).toBe(4 * 1024 * 1024);
    expect(libraryPiecesRoom(100, [0])).toBe(4096);
    expect(libraryListRoom([thing("video:waves", "ee")])).toBe(4096);
  });

  it("leaves some for texts, and less of it in a small library", () => {
    const large = { bytes: 80_000_000, mostBytes: 100_000_000 };
    expect(libraryHasRoomFor(large, 10_000_000)).toBe(true);
    expect(libraryHasRoomFor(large, 10_000_001)).toBe(false);
    const small = { bytes: 0, mostBytes: 1_000_000 };
    expect(libraryHasRoomFor(small, 900_000)).toBe(true);
    expect(libraryHasRoomFor(small, 900_001)).toBe(false);
    const huge = { bytes: 0, mostBytes: 25_000_000_000 };
    expect(libraryHasRoomFor(huge, 24_990_000_000)).toBe(true);
  });
});

describe("how near an account is to all its room", () => {
  const most = 100_000_000;

  it("is said from four fifths on, and once nothing is left", () => {
    const levelOf = (bytes: number) => libraryRoomLevel({ bytes, mostBytes: most }, false);
    expect(levelOf(0)).toBeUndefined();
    expect(levelOf(79_999_999)).toBeUndefined();
    expect(levelOf(80_000_000)).toBe("low");
    expect(levelOf(99_999_999)).toBe("low");
    expect(levelOf(most)).toBe("full");
    // Key files and notes still fit then.
    expect(levelOf(most + 1)).toBe("full");
  });

  it("is full where something waits for room, however much there is", () => {
    expect(libraryRoomLevel({ bytes: 0, mostBytes: most }, true)).toBe("full");
  });

  it("is full where an account may have nothing", () => {
    expect(libraryRoomLevel({ bytes: 0, mostBytes: 0 }, false)).toBe("full");
  });
});
