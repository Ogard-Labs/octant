// What goes along with the artifacts in a library: the pictures, videos and
// fonts that they show. Decides which of them the library does not have yet,
// who sends those, in what order, and whether there is room for them.
// docs/design/connect-artifact-library.md, "What an artifact shows", owns the
// rules.

import { CONNECT_LIBRARY_PIECE_BYTES } from "@octant/contracts/connect-library";
import { libraryFileBytes } from "./connectLibraryForms";

/** One thing that a version shows, and which bytes that is. */
export interface LibraryThing {
  readonly name: string;
  readonly sha256: string;
  readonly bytes: number;
}

/** Some of the bytes of one thing. */
export interface LibraryPiece {
  readonly canvasId: string;
  /** Of all of it, and how long all of it is. */
  readonly sha256: string;
  readonly bytes: number;
  /** Where in it this one begins. */
  readonly from: number;
}

/** What a locked file that is no change to an artifact holds of what one shows. */
export type LibraryEncloses =
  | {
      readonly kind: "shows";
      readonly canvasId: string;
      readonly versionId: string;
      readonly things: ReadonlyArray<LibraryThing>;
    }
  | ({ readonly kind: "piece" } & LibraryPiece);

/** A file of the library, by the row that it is in and the digest of what was signed. */
export interface LibraryFileId {
  readonly row: string;
  readonly digest: string;
}
/** One such file among those of the library that count and were not deleted. */
export type LibraryEnclosedFile = LibraryFileId & LibraryEncloses;

/** Where the pieces of something begin. */
export const libraryPieceStarts = (bytes: number): ReadonlyArray<number> =>
  Array.from(
    { length: Math.ceil(bytes / CONNECT_LIBRARY_PIECE_BYTES) },
    (_, turn) => turn * CONNECT_LIBRARY_PIECE_BYTES,
  );

/** Whether a version may show other bytes by this name than the one before it did. */
export const libraryNameMayChange = (name: string): boolean => name.startsWith("project-file:");

const at = (canvasId: string, what: string): string => `${canvasId}/${what}`;
/** One that says another length of the same bytes speaks of something that never was. */
const whatOf = (canvasId: string, { bytes, sha256 }: Omit<LibraryThing, "name">): string =>
  `${canvasId}/${sha256}/${String(bytes)}`;

function entryOf<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  const found = map.get(key) ?? make();
  map.set(key, found);
  return found;
}

/** The digest that a list has for each name. */
type Said = ReadonlyMap<string, string>;

/** A list never changes, and it is asked about each time that anything comes or goes. */
const SAID = new WeakMap<ReadonlyArray<LibraryThing>, Said>();
function saidIn(things: ReadonlyArray<LibraryThing>): Said {
  const had = SAID.get(things);
  if (had !== undefined) return had;
  const said = new Map<string, string>();
  // The first word stays, as it does with whoever reads the list.
  for (const { name, sha256 } of things) if (!said.has(name)) said.set(name, sha256);
  SAID.set(things, said);
  return said;
}

/** What the library has of the things that artifacts show. */
export class LibraryEnclosed {
  /** By artifact and version: its lists, each with the row that it is in. */
  readonly #lists = new Map<string, Array<{ readonly row: string; readonly said: () => Said }>>();
  /** By artifact, digest and length, and by row: the files with pieces of it, and where each begins. */
  readonly #pieces = new Map<string, Map<string, Map<string, number>>>();

  constructor(files: Iterable<LibraryEnclosedFile>) {
    for (const file of files) {
      const { canvasId, digest, row } = file;
      if (file.kind === "piece") {
        const rows = entryOf(this.#pieces, whatOf(canvasId, file), () => new Map());
        entryOf(rows, row, () => new Map<string, number>()).set(digest, file.from);
        continue;
      }
      // Read only once somebody asks about that version.
      const said = () => saidIn(file.things);
      entryOf(this.#lists, at(canvasId, file.versionId), () => []).push({ row, said });
    }
  }

  /** The rows whose lists say of a version that it shows each of these by its name. */
  toldBy(
    canvasId: string,
    versionId: string,
    things: ReadonlyArray<LibraryThing>,
  ): ReadonlyMap<LibraryThing, ReadonlySet<string>> {
    const told = new Map<LibraryThing, Set<string>>();
    const lists = this.#lists.get(at(canvasId, versionId));
    if (lists === undefined) return told;
    const byName = new Map(things.map((thing) => [thing.name, thing]));
    for (const { row, said } of lists) {
      const says = said();
      // Somebody may send very many lists, or very long ones.
      for (const name of (says.size < byName.size ? says : byName).keys()) {
        const thing = byName.get(name);
        if (thing === undefined || says.get(name) !== thing.sha256) continue;
        entryOf(told, thing, () => new Set<string>()).add(row);
      }
    }
    return told;
  }

  /** Where the pieces of it begin that a row does not have. */
  lacks(canvasId: string, thing: Omit<LibraryThing, "name">, row: string): ReadonlyArray<number> {
    const has = new Set(this.#pieces.get(whatOf(canvasId, thing))?.get(row)?.values());
    return libraryPieceStarts(thing.bytes).filter((from) => !has.has(from));
  }

  /**
   * Whether some row has all of it, and nothing for it that is not known to be
   * right: whoever reads that row may get any of its files.
   */
  hasAll(
    canvasId: string,
    thing: Omit<LibraryThing, "name">,
    isRight: (file: LibraryFileId) => boolean,
  ): boolean {
    const rows = this.#pieces.get(whatOf(canvasId, thing)) ?? [];
    return [...rows].some(
      ([row, files]) =>
        this.lacks(canvasId, thing, row).length === 0 &&
        [...files.keys()].every((digest) => isRight({ row, digest })),
    );
  }
}

/** One thing that the library does not have whole. */
export interface LibraryLacking {
  readonly canvasId: string;
  readonly sha256: string;
  readonly bytes: number;
  /** Where the pieces begin that are still to go. */
  readonly lacks: ReadonlyArray<number>;
  /** Those of the versions that show it. */
  readonly versionIds: ReadonlyArray<string>;
}

/** What the library lacks of what a computer has, first to last. */
export interface LibraryEnclosuresDue {
  readonly says: ReadonlyArray<{
    readonly canvasId: string;
    readonly versionId: string;
    readonly things: ReadonlyArray<LibraryThing>;
  }>;
  readonly sends: ReadonlyArray<LibraryLacking>;
  /** What it leaves to others, for as long as they may still send it. */
  readonly leaves: ReadonlyArray<LibraryLacking>;
}

/**
 * In the order of the computer that writes in this row. Several may do the
 * same in the place of another, so each of them begins somewhere else.
 */
function inTurnOf(row: string, some: ReadonlyArray<LibraryLacking>): ReadonlyArray<LibraryLacking> {
  const turnOf = ({ sha256 }: LibraryLacking) => `${sha256 < row ? 1 : 0}${sha256}`;
  return some.toSorted((one, other) => {
    const [first, second] = [turnOf(one), turnOf(other)];
    return first < second ? -1 : first > second ? 1 : 0;
  });
}

export function libraryEnclosuresDue(given: {
  /** The row that this computer writes in. */
  readonly row: string;
  readonly enclosed: LibraryEnclosed;
  /**
   * The versions that are in the library, newest first, with those of the
   * things each shows that this computer has whole.
   */
  readonly versions: Iterable<{
    readonly canvasId: string;
    readonly versionId: string;
    /** On this computer, whose word on it goes before any other. */
    readonly isMadeHere: boolean;
    /** Each by a name of its own. */
    readonly things: ReadonlyArray<LibraryThing>;
  }>;
  /** Whether a row is one of its own, of a computer that writes nothing more, or of another. */
  readonly whose: (row: string) => "own" | "gone" | "another";
  /** Files whose piece was found to be what it says it is. */
  readonly isRight: (canvasId: string, sha256: string, file: LibraryFileId) => boolean;
}): LibraryEnclosuresDue {
  const { enclosed, isRight, row, versions, whose } = given;
  const says: Array<LibraryEnclosuresDue["says"][number]> = [];
  const things = new Map<
    string,
    {
      readonly what: LibraryLacking;
      readonly versionIds: string[];
      isMadeHere: boolean;
      isDue: boolean;
    }
  >();
  for (const version of versions) {
    const { canvasId, isMadeHere, versionId } = version;
    // Each version has a list of its own: whoever deleted the earlier ones here for good, or
    // never had them, still learns what this one shows.
    const told = enclosed.toldBy(canvasId, versionId, version.things);
    const isToldBy = (thing: LibraryThing, by: ReadonlyArray<ReturnType<typeof whose>>) =>
      [...(told.get(thing) ?? [])].some((each) => by.includes(whose(each)));
    // The word of another is second best, and is there only for as long as its row counts.
    const isTold = (thing: LibraryThing) =>
      isMadeHere ? isToldBy(thing, ["own"]) : told.has(thing);
    const untold = version.things.filter((thing) => !isTold(thing));
    if (untold.length > 0) says.push({ canvasId, versionId, things: untold });
    for (const thing of version.things) {
      const { bytes, sha256 } = thing;
      const each = entryOf(things, whatOf(canvasId, thing), () => {
        const isThere = enclosed.hasAll(canvasId, thing, (one) => isRight(canvasId, sha256, one));
        // One that it sent wrongly it cannot send again in the same row.
        const lacks = isThere ? [] : enclosed.lacks(canvasId, thing, row);
        const versionIds: string[] = [];
        const what = { canvasId, sha256, bytes, lacks, versionIds };
        return { what, versionIds, isMadeHere: false, isDue: false };
      });
      each.versionIds.push(versionId);
      each.isMadeHere ||= isMadeHere;
      each.isDue ||= !isTold(thing) || isToldBy(thing, ["own", "gone"]);
    }
  }
  const lacking = [...things.values()].filter(({ what }) => what.lacks.length > 0);
  const those = (isMeant: (each: (typeof lacking)[number]) => boolean) =>
    lacking.filter(isMeant).map(({ what }) => what);
  return {
    says,
    sends: [
      ...those(({ isMadeHere }) => isMadeHere),
      ...inTurnOf(
        row,
        those(({ isDue, isMadeHere }) => isDue && !isMadeHere),
      ),
    ],
    leaves: inTurnOf(
      row,
      those(({ isDue, isMadeHere }) => !isDue && !isMadeHere),
    ),
  };
}

/** What is around the bytes of a piece, about: its text, and what every locked file has. */
const AROUND_PIECE_BYTES = 1_024;
/** A name, a digest and a size, about, in the text of a list. */
const LISTED_BYTES = 300;

/** How much room a list takes. */
export const libraryListRoom = (things: ReadonlyArray<LibraryThing>): number =>
  libraryFileBytes(AROUND_PIECE_BYTES + things.length * LISTED_BYTES);

/** How much room pieces of something take, by where they begin. */
export const libraryPiecesRoom = (bytes: number, lacks: ReadonlyArray<number>): number =>
  lacks.reduce((room, from) => {
    const length = Math.min(CONNECT_LIBRARY_PIECE_BYTES, bytes - from);
    return room + libraryFileBytes(length + AROUND_PIECE_BYTES);
  }, 0);

/** What is always left for the texts of artifacts, however much their pictures and videos take. */
const LEFT_FOR_TEXTS_BYTES = 10_000_000;

/**
 * Whether there is room for all that is still to go of one thing. It begins
 * only then, so that no half of a video takes up what the rest would need.
 */
export function libraryHasRoomFor(
  space: { readonly bytes: number; readonly mostBytes: number },
  room: number,
): boolean {
  const left = Math.min(LEFT_FOR_TEXTS_BYTES, Math.floor(space.mostBytes / 10));
  return space.bytes + room <= space.mostBytes - left;
}

/**
 * How near an account is to all its room, which a person is told from four
 * fifths on. It is full where something `waits` for some, as pictures and
 * videos do a little before texts.
 */
export function libraryRoomLevel(
  { bytes, mostBytes }: { readonly bytes: number; readonly mostBytes: number },
  waits: boolean,
): "low" | "full" | undefined {
  if (waits || bytes >= mostBytes) return "full";
  return bytes * 5 >= mostBytes * 4 ? "low" : undefined;
}
