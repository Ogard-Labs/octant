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

/** One such file among those of the library that count and were not deleted. */
export type LibraryEnclosedFile = { readonly row: string } & LibraryEncloses;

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

/** What a list says, by name, and every digest in it. */
interface Said {
  readonly byName: ReadonlyMap<string, string>;
  readonly digests: ReadonlySet<string>;
}

/** A list never changes, and it is asked about each time that anything comes or goes. */
const SAID = new WeakMap<ReadonlyArray<LibraryThing>, Said>();
function saidIn(things: ReadonlyArray<LibraryThing>): Said {
  const had = SAID.get(things);
  if (had !== undefined) return had;
  const byName = new Map<string, string>();
  // The first word stays, as it does with whoever reads the list.
  for (const { name, sha256 } of things) if (!byName.has(name)) byName.set(name, sha256);
  const said = { byName, digests: new Set(byName.values()) };
  SAID.set(things, said);
  return said;
}

/** What the library has of the things that artifacts show. */
export class LibraryEnclosed {
  /** By artifact: the rows that its lists are in, and what they say. */
  readonly #lists = new Map<string, Array<{ readonly row: string; readonly said: () => Said }>>();
  /** By artifact and version: what the lists of that version say. */
  readonly #ofVersion = new Map<string, Array<() => Said>>();
  /** By artifact, digest and length: where the pieces of it begin that each row has. */
  readonly #pieces = new Map<string, Map<string, Set<number>>>();

  constructor(files: Iterable<LibraryEnclosedFile>) {
    for (const file of files) {
      const { canvasId, row } = file;
      if (file.kind === "piece") {
        const rows = entryOf(this.#pieces, whatOf(canvasId, file), () => new Map());
        entryOf(rows, row, () => new Set<number>()).add(file.from);
        continue;
      }
      // Read only once somebody asks about that artifact.
      const said = () => saidIn(file.things);
      entryOf(this.#lists, canvasId, () => []).push({ row, said });
      entryOf(this.#ofVersion, at(canvasId, file.versionId), () => []).push(said);
    }
  }

  /** Whether a computer that reads the library can tell that a version shows this by that name. */
  tells(canvasId: string, versionId: string, { name, sha256 }: LibraryThing): boolean {
    const lists = this.#ofVersion.get(at(canvasId, versionId)) ?? [];
    return lists.some((said) => said().byName.get(name) === sha256);
  }

  /** Rows with a list of the artifact that names it. */
  namedBy = (canvasId: string, sha256: string): ReadonlyArray<string> =>
    (this.#lists.get(canvasId) ?? []).flatMap(({ row, said }) =>
      said().digests.has(sha256) ? [row] : [],
    );

  /** Where the pieces of it begin that a row does not have. */
  lacks(canvasId: string, thing: Omit<LibraryThing, "name">, row: string): ReadonlyArray<number> {
    const has = this.#pieces.get(whatOf(canvasId, thing))?.get(row);
    return libraryPieceStarts(thing.bytes).filter((from) => has?.has(from) !== true);
  }

  /** Whether some row has all of it, other than those that are known to have something else. */
  hasAll(
    canvasId: string,
    thing: Omit<LibraryThing, "name">,
    isWrong: (row: string) => boolean,
  ): boolean {
    const rows = this.#pieces.get(whatOf(canvasId, thing))?.keys() ?? [];
    return [...rows].some((row) => !isWrong(row) && this.lacks(canvasId, thing, row).length === 0);
  }
}

/** What a computer still has to send of what artifacts show, first to last. */
export interface LibraryEnclosuresDue {
  readonly says: ReadonlyArray<{
    readonly canvasId: string;
    readonly versionId: string;
    readonly things: ReadonlyArray<LibraryThing>;
  }>;
  readonly sends: ReadonlyArray<{
    readonly canvasId: string;
    readonly sha256: string;
    readonly bytes: number;
    /** Where the pieces begin that are still to go. */
    readonly lacks: ReadonlyArray<number>;
    /** Those of the versions that show it. */
    readonly versionIds: ReadonlyArray<string>;
  }>;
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
    readonly things: ReadonlyArray<LibraryThing>;
  }>;
  /** Rows of its own, and of computers that write nothing more. */
  readonly answersFor: (row: string) => boolean;
  /** Rows that sent something else than what they said it was. */
  readonly isWrong: (canvasId: string, sha256: string, row: string) => boolean;
}): LibraryEnclosuresDue {
  const { answersFor, enclosed, isWrong, row, versions } = given;
  const says: Array<LibraryEnclosuresDue["says"][number]> = [];
  /** What each thing lacks, or nothing where it is all there or cannot be sent. */
  const sends = new Map<
    string,
    { readonly lacks: ReadonlyArray<number>; readonly versionIds: string[]; isOwn: boolean } & Pick<
      LibraryEnclosuresDue["sends"][number],
      "bytes" | "canvasId" | "sha256"
    >
  >();
  for (const { canvasId, things, versionId } of versions) {
    // Each version has a list of its own: whoever deleted the earlier ones here for good, or
    // never had them, still learns what this one shows.
    const untold = things.filter((thing) => !enclosed.tells(canvasId, versionId, thing));
    if (untold.length > 0) says.push({ canvasId, versionId, things: untold });
    const isUntold = new Set(untold);
    for (const thing of things) {
      const { bytes, sha256 } = thing;
      const due = entryOf(sends, whatOf(canvasId, thing), () => {
        const isThere = enclosed.hasAll(canvasId, thing, (each) => isWrong(canvasId, sha256, each));
        // One that it sent wrongly it cannot send again in the same row.
        const lacks = isThere ? [] : enclosed.lacks(canvasId, thing, row);
        const isOwn = lacks.length > 0 && enclosed.namedBy(canvasId, sha256).some(answersFor);
        return { canvasId, sha256, bytes, lacks, versionIds: [], isOwn };
      });
      due.versionIds.push(versionId);
      due.isOwn ||= isUntold.has(thing);
    }
  }
  return {
    says,
    sends: [...sends.values()].flatMap(({ isOwn, ...due }) =>
      isOwn && due.lacks.length > 0 ? [due] : [],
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
