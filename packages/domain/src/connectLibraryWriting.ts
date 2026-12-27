// What a computer adds to its own row of an artifact library: when a key file
// is due, whom it gives its keys to, what it says of rows that stopped, and
// where it ends the row of one that it takes off. Making keys, sealing and
// signing happen on the computer; docs/design/connect-artifact-library.md
// owns the rules.

import type { ConnectLibraryKeyFile } from "@octant/contracts/connect-library";
import {
  libraryExtentOf,
  type LibraryAcceptance,
  type LibraryCode,
  type LibraryExtent,
  type LibraryFile,
  type LibraryHeld,
  type LibraryStanding,
} from "./connectLibraryStanding";

interface LibraryStop extends LibraryExtent {
  readonly row: string;
  readonly kind: "end" | "reading";
}

export interface LibraryKeyFilePlan {
  /** A new one when somebody who may have the old one may read no more. */
  readonly lockKey: "new" | "same";
  /** Before anything else is sent, or within the hour, so that several keys go together. */
  readonly when: "now" | "soon";
  readonly receivers: ReadonlyArray<{
    readonly entry: string;
    readonly statement: number;
    readonly receivingKey: string;
  }>;
  readonly knows: ReadonlyArray<string>;
  readonly stopped: ReadonlyArray<LibraryStop>;
  readonly tookOff: ConnectLibraryKeyFile["tookOff"];
  readonly codes: ReadonlyArray<LibraryCode>;
  readonly codesGone: ConnectLibraryKeyFile["codesGone"];
}

/** The key files that count in one computer's rows by one acceptance, first to last. */
function keyFilesOf(
  held: LibraryHeld,
  standing: LibraryStanding,
  entry: string,
): ReadonlyArray<{ readonly file: LibraryFile; readonly keys: ConnectLibraryKeyFile }> {
  return held.rows
    .filter((row) => row.entry === entry)
    .sort((one, other) => one.statement - other.statement || (one.row < other.row ? -1 : 1))
    .flatMap(({ row }) => standing.rows.get(row)?.counts ?? [])
    .flatMap((file) => (file.holds.kind === "keys" ? [{ file, keys: file.holds.keys }] : []));
}

/**
 * The next key file of this computer's row, or nothing when its newest one
 * still says all there is to say.
 */
export function planLibraryKeyFile(input: {
  readonly held: LibraryHeld;
  readonly standing: LibraryStanding;
  /** Its newest key file, and which lock keys that one hands on. Nothing before its row begins. */
  readonly newest?: { readonly keys: ConnectLibraryKeyFile; readonly ring: ReadonlySet<string> };
  /** Every lock key it has, by what each is shown by. */
  readonly lockKeys: ReadonlySet<string>;
  /** Where it ends the rows of a computer it is about to take off. */
  readonly ends?: ReadonlyArray<LibraryExtent & { readonly row: string }>;
  /** What stood on the list it went by before this one, whose rows it brings along. */
  readonly earlier?: LibraryStanding;
}): LibraryKeyFilePlan | undefined {
  const { earlier, ends = [], held, lockKeys, newest, standing } = input;
  const { computers } = held.list;
  const others = [...computers.values()].filter(
    ({ entry, off }) => off === undefined && entry !== held.own && standing.knows.has(entry),
  );
  const receivers = others.flatMap(({ entry }) => {
    const statement = keyFilesOf(held, standing, entry).at(-1)?.keys.statement;
    return statement === undefined
      ? []
      : [{ entry, statement: statement.number, receivingKey: statement.receivingKey }];
  });
  const codesGone = new Map([...(earlier?.codesGone ?? []), ...standing.codesGone]);
  const plan = {
    receivers: sorted(receivers, ({ entry }) => entry),
    knows: [...new Set([...standing.knows, ...(earlier?.knows ?? [])])].sort(),
    stopped: stoppedRows({ standing, ends, earlier }),
    tookOff: tookOff(held, standing),
    codes: standing.codes.filter(({ signs }) => !codesGone.has(signs)),
    codesGone: sorted(
      [...codesGone].map(([signs, why]) => ({ signs, why })),
      ({ signs }) => signs,
    ),
  };
  if (newest === undefined) return { ...plan, lockKey: "new", when: "now" };
  const { keys, ring } = newest;
  // Others hand its lock key on in rings of their own, to computers and codes that
  // this one never gave it to. So whoever went since the key was made may have it.
  const madeIn = keyFilesOf(held, standing, held.own).find(
    (each) => each.keys.lockKey === keys.lockKey,
  );
  const lost =
    madeIn === undefined ||
    madeIn.file.list.id !== held.list.id ||
    [...computers.values()].some(({ off }) => (off?.after ?? -1) >= madeIn.file.list.entries) ||
    plan.codesGone.some(({ signs }) => !madeIn.keys.codesGone.some((gone) => gone.signs === signs));
  const said = JSON.stringify([
    sorted(keys.receivers, ({ entry }) => entry).map(({ entry, statement }) => [entry, statement]),
    [...keys.knows].sort(),
    sorted(keys.stopped, ({ row }) => row).map(stopParts),
    sorted(keys.tookOff, ({ entry }) => entry).map(({ ended, entry }) => [entry, ended]),
    sorted(keys.codes, ({ signs }) => signs).map(({ signs }) => signs),
    sorted(keys.codesGone, ({ signs }) => signs).map(({ signs }) => signs),
  ]);
  const toSay = JSON.stringify([
    plan.receivers.map(({ entry, statement }) => [entry, statement]),
    plan.knows,
    plan.stopped.map(stopParts),
    plan.tookOff.map(({ ended, entry }) => [entry, ended]),
    plan.codes.map(({ signs }) => signs),
    plan.codesGone.map(({ signs }) => signs),
  ]);
  if (lost) return { ...plan, lockKey: "new", when: "now" };
  if (said !== toSay) return { ...plan, lockKey: "same", when: "now" };
  const lacks = [...lockKeys].some((key) => !ring.has(key));
  return lacks ? { ...plan, lockKey: "same", when: "soon" } : undefined;
}

function sorted<T>(all: ReadonlyArray<T>, by: (one: T) => string): ReadonlyArray<T> {
  return [...all].sort((one, other) => (by(one) < by(other) ? -1 : 1));
}
const stopParts = ({ digest, kind, number, row }: LibraryStop) => [row, number, digest, kind];

/** Every row that goes no further, as far as this computer can say. One that waits is left out. */
function stoppedRows(input: {
  readonly standing: LibraryStanding;
  readonly ends: ReadonlyArray<LibraryExtent & { readonly row: string }>;
  readonly earlier?: LibraryStanding | undefined;
}): ReadonlyArray<LibraryStop> {
  const { earlier, ends, standing } = input;
  const stopped = new Map<string, LibraryStop>();
  const say = (row: string, kind: LibraryStop["kind"], { digest, keys, number }: LibraryExtent) =>
    stopped.set(row, { row, number, digest, keys, kind });
  // On another list every row of the one before has stopped, also those of computers that were in.
  for (const [row, { counts, reach }] of earlier?.rows ?? []) {
    if (reach.kind === "end") say(row, "end", reach.to);
    else say(row, "reading", reach.kind === "whole" ? libraryExtentOf(counts) : reach.to);
  }
  for (const [row, { reach }] of standing.rows) {
    if (reach.kind === "end" || reach.kind === "reading") say(row, reach.kind, reach.to);
  }
  for (const { row, ...to } of ends) say(row, "end", to);
  return sorted([...stopped.values()], ({ row }) => row);
}

/** Whom this computer took off, and whether it set an end before that. */
function tookOff(held: LibraryHeld, standing: LibraryStanding): LibraryKeyFilePlan["tookOff"] {
  return sorted(
    [...held.list.computers.values()].flatMap(({ entry, off }) =>
      off === undefined || off.by !== held.own || entry === held.own
        ? []
        : [
            {
              entry: off.entry,
              ended: held.rows.some(
                (row) => row.entry === entry && standing.rows.get(row.row)?.reach.kind === "end",
              ),
            },
          ],
    ),
    ({ entry }) => entry,
  );
}

/**
 * Where this computer ends the rows of one it is about to take off: at the
 * last file it read and found good. Nothing when it cannot say, since it does
 * not know that computer or was never given the key its row began with.
 */
export function libraryEndsOf(input: {
  readonly held: LibraryHeld;
  readonly standing: LibraryStanding;
  readonly lockKeys: ReadonlySet<string>;
  readonly acceptance: LibraryAcceptance;
}):
  | {
      readonly ends: ReadonlyArray<LibraryExtent & { readonly row: string }>;
      /** Files past an end only because this computer was not given their key yet. */
      readonly leftOut: number;
    }
  | undefined {
  const { acceptance, held, lockKeys, standing } = input;
  const ends: Array<LibraryExtent & { readonly row: string }> = [];
  let leftOut = 0;
  for (const { entry, files, row, shut } of held.rows) {
    if (entry !== acceptance.entry) continue;
    const first = files.get(1)?.holds;
    const read = standing.rows.get(row);
    if (first?.kind !== "keys" || read === undefined || !lockKeys.has(first.keys.lockKey)) {
      return undefined;
    }
    // One that is there and does not open is past the end, and so is all that follows.
    const past = Math.min(Infinity, ...(shut?.keys() ?? []));
    ends.push({ row, ...libraryExtentOf(read.counts.filter((file) => file.number < past)) });
    leftOut += [...(shut?.values() ?? [])].filter((why) => why === "no-key").length;
  }
  return ends.length === 0 ? undefined : { ends, leftOut };
}

/** Why a computer may not add a locked file to its row yet, or nothing. */
export function libraryMustWaitFor(input: {
  readonly standing: LibraryStanding;
  readonly plan: LibraryKeyFilePlan | undefined;
}): "list" | "key-file" | undefined {
  // Somebody it knows had more of the list, so somebody may have been taken off.
  if ([...input.standing.rows.values()].some(({ ahead }) => ahead)) return "list";
  return input.plan?.when === "now" ? "key-file" : undefined;
}
