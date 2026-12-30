// Which version of a shared artifact stands: the last one in its book that can
// be used. A version is judged by its file and the book alone, so everybody
// who has the key comes to the same. docs/design/connect-shared-artifacts.md,
// "The files", owns the rules.

import type {
  ConnectSharedArtifact,
  ConnectSharedShown,
} from "@octant/contracts/connect-shared-version";
import {
  writeSharedNumbers,
  type SharedBook,
  type SharedVersion,
} from "@octant/domain/connect-shared-book";
import { readConnectSharedArtifact } from "@octant/domain/connect-shared-artifact";
import { openSharedText, sharedPiecesOf, sharedThingIs } from "./connectSharedFiles";

/** A version that can be used. */
export interface SharedVersionText {
  /** Where the book has it. */
  readonly at: SharedVersion;
  readonly artifact: ConnectSharedArtifact;
  /** By which the owner's computers find it among their own. */
  readonly own?: string;
  /** What it shows, by the name that the artifact has for it. */
  readonly shows: ReadonlyMap<string, ConnectSharedShown>;
}

export type SharedVersionRead =
  | { readonly kind: "good"; readonly text: SharedVersionText }
  /** It is no use to anybody, and is passed over. */
  | { readonly kind: "broken" }
  /** It takes a newer Octant. */
  | { readonly kind: "later" };

const BROKEN = { kind: "broken" } as const;

/** Reads the file of a version, which has the digest and the size that the book says. */
export function readSharedVersion(
  { share, things }: Pick<SharedBook, "share" | "things">,
  at: SharedVersion,
  key: Uint8Array,
  file: Uint8Array,
): SharedVersionRead {
  const read = openSharedText({ share, number: at.key, key }, file);
  if (read.kind !== "good") return read;
  const { artifact, own, shows } = read.version;
  // What it says that it shows is what the book says, each by its description there.
  const numbers = writeSharedNumbers(shows.map(({ thing }) => thing));
  const isInBook =
    JSON.stringify(numbers) === JSON.stringify(at.shows) &&
    shows.every((shown) => {
      const thing = things[shown.thing];
      return (
        thing?.is === sharedThingIs(share, shown) && thing.files.length === sharedPiecesOf(shown)
      );
    });
  const named = new Map(shows.map((shown) => [shown.name, shown]));
  if (!isInBook || named.size !== shows.length || !isWhole(artifact)) return BROKEN;
  return {
    kind: "good",
    text: { at, artifact, ...(own === undefined ? {} : { own }), shows: named },
  };
}

const isWhole = (artifact: ConnectSharedArtifact): boolean =>
  readConnectSharedArtifact(artifact) !== undefined;

export type SharedStanding =
  | { readonly kind: "stands"; readonly text: SharedVersionText }
  /** There is none that can be used. */
  | { readonly kind: "none" }
  /** The last one takes a newer Octant. */
  | { readonly kind: "later"; readonly at: SharedVersion }
  /** Its file or its key is not here yet. */
  | { readonly kind: "waits"; readonly at: SharedVersion };

/**
 * The version that stands, and those after it that nobody can use. `read`
 * answers nothing for one whose file or key may still come.
 */
export function sharedStanding(
  { versions }: Pick<SharedBook, "versions">,
  read: (version: SharedVersion) => SharedVersionRead | undefined,
): { readonly standing: SharedStanding; readonly passedOver: ReadonlyArray<SharedVersion> } {
  const passedOver: SharedVersion[] = [];
  for (const at of versions.toReversed()) {
    const found = read(at);
    if (found === undefined) return { standing: { kind: "waits", at }, passedOver };
    if (found.kind === "later") return { standing: { kind: "later", at }, passedOver };
    if (found.kind === "good") {
      return { standing: { kind: "stands", text: found.text }, passedOver };
    }
    passedOver.push(at);
  }
  return { standing: { kind: "none" }, passedOver };
}
