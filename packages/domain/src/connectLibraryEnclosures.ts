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

function entryOf<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  const found = map.get(key) ?? make();
  map.set(key, found);
  return found;
}

/** What the library has of the things that artifacts show. */
export class LibraryEnclosed {
  /** By artifact and version: each name with the digests that lists give it. */
  readonly #ofVersion = new Map<string, Map<string, Set<string>>>();
  /** The same over all versions of an artifact. */
  readonly #ofArtifact = new Map<string, Map<string, Set<string>>>();
  /** By artifact and digest: the rows whose lists name it, and how large it is. */
  readonly #named = new Map<string, { readonly bytes: number; readonly rows: Set<string> }>();
  /** By artifact and digest: where the pieces of it begin that each row has. */
  readonly #pieces = new Map<string, Map<string, Set<number>>>();

  constructor(files: Iterable<LibraryEnclosedFile>) {
    for (const file of files) {
      const { canvasId, row } = file;
      if (file.kind === "piece") {
        const rows = entryOf(this.#pieces, at(canvasId, file.sha256), () => new Map());
        entryOf(rows, row, () => new Set<number>()).add(file.from);
        continue;
      }
      const ofVersion = entryOf(this.#ofVersion, at(canvasId, file.versionId), () => new Map());
      const ofArtifact = entryOf(this.#ofArtifact, canvasId, () => new Map());
      for (const { bytes, name, sha256 } of file.things) {
        entryOf(ofVersion, name, () => new Set<string>()).add(sha256);
        entryOf(ofArtifact, name, () => new Set<string>()).add(sha256);
        const named = entryOf(this.#named, at(canvasId, sha256), () => ({
          bytes,
          rows: new Set<string>(),
        }));
        named.rows.add(row);
      }
    }
  }

  /**
   * Whether a computer that reads the library can tell that a version shows
   * this: a list of that version says so, or the name means one thing always,
   * and every list of the artifact that has it says the same by it.
   */
  tells(canvasId: string, versionId: string, thing: LibraryThing): boolean {
    const { name, sha256 } = thing;
    if (this.#ofVersion.get(at(canvasId, versionId))?.get(name)?.has(sha256) === true) return true;
    const isNamed = this.#ofArtifact.get(canvasId)?.has(name) === true;
    return isNamed && !libraryNameMayChange(name) && this.agrees(canvasId, thing);
  }

  /** Whether no list of the artifact says anything else by that name. */
  agrees(canvasId: string, { name, sha256 }: LibraryThing): boolean {
    const all = this.#ofArtifact.get(canvasId)?.get(name);
    return all === undefined || (all.size === 1 && all.has(sha256));
  }

  /** Rows with a list that names it. */
  namedBy = (canvasId: string, sha256: string): Iterable<string> =>
    this.#named.get(at(canvasId, sha256))?.rows ?? [];

  /** Where the pieces of it begin that a row does not have. */
  lacks(canvasId: string, thing: Omit<LibraryThing, "name">, row: string): ReadonlyArray<number> {
    const has = this.#pieces.get(at(canvasId, thing.sha256))?.get(row);
    return libraryPieceStarts(thing.bytes).filter((from) => has?.has(from) !== true);
  }

  /** Whether some row has all of it, other than those that are known to have something else. */
  hasAll(
    canvasId: string,
    thing: Omit<LibraryThing, "name">,
    isWrong: (row: string) => boolean,
  ): boolean {
    const rows = this.#pieces.get(at(canvasId, thing.sha256))?.keys() ?? [];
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
  const sends = new Map<string, LibraryEnclosuresDue["sends"][number]>();
  /** What the lists that are about to go say, so that one goes for all that show the same. */
  const said = new Map<string, string>();
  for (const { canvasId, things, versionId } of versions) {
    const untold: LibraryThing[] = [];
    for (const thing of things) {
      const { bytes, name, sha256 } = thing;
      const isSaidNow =
        !libraryNameMayChange(name) &&
        said.get(at(canvasId, name)) === sha256 &&
        enclosed.agrees(canvasId, thing);
      const isTold = isSaidNow || enclosed.tells(canvasId, versionId, thing);
      if (!isTold) {
        untold.push(thing);
        if (!said.has(at(canvasId, name))) said.set(at(canvasId, name), sha256);
      }
      const isOwn = !isTold || [...enclosed.namedBy(canvasId, sha256)].some(answersFor);
      const key = at(canvasId, sha256);
      if (!isOwn || sends.has(key)) continue;
      if (enclosed.hasAll(canvasId, thing, (each) => isWrong(canvasId, sha256, each))) continue;
      const lacks = enclosed.lacks(canvasId, thing, row);
      // One that it sent wrongly it cannot send again in the same row.
      if (lacks.length > 0) sends.set(key, { canvasId, sha256, bytes, lacks });
    }
    if (untold.length > 0) says.push({ canvasId, versionId, things: untold });
  }
  return { says, sends: [...sends.values()] };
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
