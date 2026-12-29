// What a window or `octant connect library` is told about the artifact library
// on this computer. It only reads what was worked out already.
// docs/design/connect-artifact-library.md, "Where it appears", owns the rules.

import type {
  ConnectLibraryHostCode,
  ConnectLibraryHostComputer,
  ConnectLibraryHostQuestion,
  ConnectLibraryHostRoomLevel,
  ConnectLibraryHostStatus,
  ConnectLibraryStanding,
} from "@octant/contracts/connect-library-host";
import type { ConnectLibraryState } from "@octant/contracts/connect-library-store";
import type { UtcTimestamp } from "@octant/contracts/events";
import type { ConnectEntryId, ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import { libraryRoomLevel } from "@octant/domain/connect-library-enclosures";
import type { LibraryQuestion } from "@octant/domain/connect-library-recovery";
import type { LibraryStanding } from "@octant/domain/connect-library-standing";
import type { LibraryComputer } from "./connectLibraryComputer";
import { libraryRowMember, libraryRowName } from "./connectLibraryReplica";
import type { LibraryStore } from "./connectLibraryStore";
import type { LibraryDeleted, LibraryStop, LibrarySync } from "./connectLibrarySync";

/** What a stop is called that the sign-in does not know of. */
export type LibraryOwnStop = Exclude<LibraryStop, ConnectHostRefusalKind>;
/** What stands in its way, which may be this computer itself, as when its disk is full. */
export type LibraryWhy = LibraryStop | "library-failed";

export interface LibraryStatusGiven {
  readonly address: string | undefined;
  /** This computer is signed in, as far as it knows. */
  readonly isSignedIn: boolean;
  readonly isOn: boolean;
  /** Sync goes through a folder or a bucket instead, and whether it is in a replica there. */
  readonly otherStore: ConnectLibraryHostStatus["otherStore"];
  /** Something that was here before it was turned on has not been sent yet. */
  readonly hasMoreToSend: boolean;
  /** How many changes made here wait to be sent. */
  readonly waiting: number;
  /** How far artifact sync has come with what was read, while it is not done. */
  readonly takingIn: { readonly done: number; readonly total: number } | undefined;
  readonly lookedAt: number | undefined;
  readonly why: LibraryWhy | undefined;
  /** How little room the person was told is left. */
  readonly roomSaid: ConnectLibraryHostRoomLevel | undefined;
  /** What of the pictures, videos and fonts is not where it should be yet. */
  readonly enclosures: ConnectLibraryHostStatus["enclosures"];
  readonly deleted: LibraryDeleted | undefined;
  /** What each computer last called itself, by its host identity key. */
  readonly names: ReadonlyMap<string, string>;
  /** What the service said to one that has no library here. */
  readonly there: { readonly state: ConnectLibraryState; readonly earlier: number } | undefined;
  readonly open:
    | {
        readonly store: LibraryStore;
        readonly computer: LibraryComputer;
        readonly sync: LibrarySync;
        /** When each recovery code was first seen here. */
        readonly codesSeen: Readonly<Record<string, string>>;
      }
    | undefined;
  readonly entryOf: (member: string) => ConnectEntryId | undefined;
}
type Open = NonNullable<LibraryStatusGiven["open"]>;
type Computers = ReadonlyArray<ConnectLibraryHostComputer>;

const OWN_STOPS: ReadonlySet<string> = new Set([
  "off",
  "full",
  "not-next",
  "over",
  "broken",
  "too-large",
  "reading",
  "waits",
  "new-row",
] satisfies ReadonlyArray<LibraryOwnStop>);
export const isLibraryOwnStop = (why: LibraryWhy): why is LibraryOwnStop => OWN_STOPS.has(why);

export function libraryHostStatus(given: LibraryStatusGiven): ConnectLibraryHostStatus {
  const { address, deleted, isOn, lookedAt, names, open, there, waiting, why } = given;
  const state = there?.state ?? open?.sync.state;
  const computers = open === undefined ? [] : computersOf(open, names, given.entryOf);
  const standing = standingOf(given, computers);
  const reading = standing === "reading" ? readingOf(given) : undefined;
  const problem = why === undefined || isLibraryOwnStop(why) ? "unavailable" : why;
  return {
    standing,
    ...(state === undefined ? {} : { offered: state.takes || state.rows.length > 0 }),
    ...(standing === "trouble" ? { problem } : {}),
    ...(address === undefined ? {} : { address }),
    ...(lookedAt === undefined ? {} : { lookedAt: timeOf(lookedAt) }),
    waiting: isOn ? waiting : 0,
    ...(reading === undefined ? {} : { reading }),
    ...(state === undefined ? {} : { space: spaceOf(state, given) }),
    ...(given.enclosures === undefined || !isOn ? {} : { enclosures: given.enclosures }),
    computers,
    // One that was in what somebody deleted opens nothing.
    code:
      deleted !== undefined
        ? { kind: "none" }
        : open === undefined
          ? { kind: "unread" }
          : codeOf(open, names),
    earlier: there?.earlier ?? (open === undefined ? 0 : earlierOf(open)),
    ...(deleted === undefined
      ? {}
      : { deleted: deletedBy(deleted, names, open?.computer.own?.member) }),
    ...(state?.goesAt === undefined ? {} : { goesAt: state.goesAt }),
    ...(given.otherStore === undefined || isOn ? {} : { otherStore: given.otherStore }),
  };
}

function spaceOf(
  { space: { bytes, mostBytes } }: ConnectLibraryState,
  { enclosures, isOn, roomSaid, why }: LibraryStatusGiven,
): NonNullable<ConnectLibraryHostStatus["space"]> {
  const waits = why === "full" || enclosures?.withoutRoom !== undefined;
  const level = isOn ? libraryRoomLevel({ bytes, mostBytes }, waits) : undefined;
  if (level === undefined) return { bytes, mostBytes };
  return { bytes, mostBytes, level, ...(roomSaid === level ? { isSaid: true as const } : {}) };
}

const timeOf = (at: number): UtcTimestamp => new Date(at).toISOString() as UtcTimestamp;

function readingOf({ open, takingIn }: LibraryStatusGiven) {
  const progress = open?.sync.progress;
  if (progress !== undefined && progress.done < progress.total) return progress;
  return takingIn ?? progress;
}

function standingOf(given: LibraryStatusGiven, computers: Computers): ConnectLibraryStanding {
  const { hasMoreToSend, isOn, isSignedIn, lookedAt, open, takingIn, waiting, why } = given;
  if (!isOn) return "off";
  if (!isSignedIn || why === "not-allowed" || why === "no-sign-in") return "signed-out";
  if (why === "full") return "full";
  if (why === "off") return "paused";
  if (why !== undefined && (!isLibraryOwnStop(why) || why === "broken")) return "trouble";
  if (why === "reading") return why;
  if (lookedAt === undefined || open?.computer.list === undefined) return "reading";
  const has = (standing: ConnectLibraryHostComputer["standing"]) =>
    computers.some((each) => each.standing === standing);
  if (has("needs-digits")) return "needs-digits";
  if (has("needs-keys")) return "needs-keys";
  if (open.computer.row !== undefined && open.computer.waitsFor() === "list") return "needs-list";
  if (open.sync.heldBack().length > 0) return "missing";
  if (takingIn !== undefined) return "reading";
  const isSending = hasMoreToSend || waiting > 0 || given.enclosures?.toSend !== undefined;
  return isSending ? "sending" : "in-step";
}

function computersOf(
  { computer, store, sync }: Open,
  names: ReadonlyMap<string, string>,
  entryOf: LibraryStatusGiven["entryOf"],
): Computers {
  const { list, own } = computer;
  if (list === undefined) return [];
  const { rows: standing } = computer.stand();
  const heads = Map.groupBy(sync.state?.rows ?? [], ({ entry }) => String(entry));
  const heldBack = new Set(sync.heldBack());
  let used: ReadonlySet<string> | undefined;
  const isShut = (row: string) =>
    [...(store.rows.get(row)?.values() ?? [])].some((kept) => {
      if (kept.kind !== "shut" || kept.why !== "no-key") return false;
      used ??= lockKeysInUse(store, computer);
      // Under any other it is no file of theirs, and no key to it will ever come.
      return kept.lockKey !== undefined && used.has(kept.lockKey);
    });
  return [...list.computers.values()].flatMap(({ entry, member, off }) => {
    if (off !== undefined) return [];
    const rows = heads.get(entry) ?? [];
    const isOwn = member === own?.member;
    const place = (): ConnectLibraryHostComputer["standing"] => {
      if (rows.length === 0) return "none";
      if (isOwn) return "in-step";
      if (!computer.knows(entry)) return "needs-digits";
      return rows.some(({ row }) => isShut(row)) ? "needs-keys" : "in-step";
    };
    const name = names.get(member);
    const entryId = entryOf(member);
    const sentAt = rows
      .map((head) => head.sentAt)
      .sort()
      .at(-1);
    return [
      {
        member: member as ConnectLibraryHostComputer["member"],
        ...(entryId === undefined ? {} : { entryId }),
        ...(name === undefined ? {} : { name }),
        ...(isOwn ? { own: true as const } : {}),
        standing: place(),
        ...(sentAt === undefined ? {} : { sentAt }),
        ...(rows.some(({ row }) => heldBack.has(row)) ? { missing: true as const } : {}),
        ...(rows.some(({ row }) => standing.get(row)?.copied === true)
          ? { copied: true as const }
          : {}),
      },
    ];
  });
}

/** The lock keys that computers which are in say, in a key file, that they lock with. */
function lockKeysInUse(store: LibraryStore, computer: LibraryComputer): ReadonlySet<string> {
  const computers = [...(computer.list?.computers.values() ?? [])];
  const areIn = new Set(
    computers.flatMap(({ member, off }) => (off === undefined ? [member] : [])),
  );
  const used = new Set<string>();
  for (const [row, files] of store.rows) {
    if (!areIn.has(libraryRowMember({ computer, store }, row) ?? "")) continue;
    for (const kept of files.values()) {
      if (kept.kind === "keys" && kept.file.holds.kind === "keys") {
        used.add(kept.file.holds.keys.lockKey);
      }
    }
  }
  return used;
}

/** Working it out reads the library once more, and a window asks every few seconds. */
const reached = new WeakMap<
  LibraryStanding,
  { readonly state: ConnectLibraryState | undefined; readonly reaches: boolean }
>();

function codeOf(
  { codesSeen, computer, store, sync }: Open,
  names: ReadonlyMap<string, string>,
): ConnectLibraryHostCode {
  // From what is kept here alone it cannot be told what the code would bring back today.
  if (computer.list === undefined || sync.state === undefined) return { kind: "unread" };
  const standing = computer.stand();
  const waiting = computer.waiting();
  const isWaiting = standing.codes.some(({ made }) =>
    waiting.some(({ number, row }) => row === made.row && number === made.number),
  );
  if (isWaiting) return { kind: "waits" };
  const code = standing.codes.at(-1);
  if (code === undefined) {
    const gone = [...standing.codesGone.values()].at(-1);
    return { kind: "none", ...(gone === undefined ? {} : { gone }) };
  }
  let found = reached.get(standing);
  if (found === undefined || found.state !== sync.state) {
    found = { state: sync.state, reaches: computer.isReachedByCode(sync.isThere) };
    reached.set(standing, found);
  }
  const member = libraryRowMember({ computer, store }, code.made.row);
  const on = names.get(member ?? "");
  const at = codesSeen[code.signs];
  return {
    kind: "stands",
    ...(member === undefined ? {} : { by: member as ConnectLibraryHostComputer["member"] }),
    ...(on === undefined ? {} : { on }),
    ...(member !== undefined && member === computer.own?.member ? { here: true as const } : {}),
    ...(at === undefined ? {} : { at: at as UtcTimestamp }),
    reaches: found.reaches,
  };
}

/** Rows that were begun on an earlier list, by computers that this one does not know. */
function earlierOf({ computer, sync }: Open): number {
  const { list } = computer;
  if (list === undefined) return 0;
  return (sync.state?.rows ?? []).filter(
    (head) => head.list !== list.id && !computer.knows(head.entry),
  ).length;
}

function deletedBy(
  { at, by, doubted }: LibraryDeleted,
  names: ReadonlyMap<string, string>,
  own: string | undefined,
): NonNullable<ConnectLibraryHostStatus["deleted"]> {
  const on = names.get(by ?? "");
  return {
    at: at as UtcTimestamp,
    ...(by === undefined ? {} : { by: by as ConnectLibraryHostComputer["member"] }),
    ...(by !== undefined && by === own ? { here: true as const } : {}),
    ...(on === undefined ? {} : { on }),
    ...(doubted === true ? { doubted: true as const } : {}),
  };
}

/** What each computer called itself last in the files that are here. */
export function libraryNames({
  computer,
  store,
}: Pick<Open, "computer" | "store">): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const row of store.rows.keys()) {
    const member = libraryRowMember({ computer, store }, row);
    const name = libraryRowName(store, row);
    if (member !== undefined && name !== undefined) names.set(member, name.slice(0, 200));
  }
  return names;
}

/** Whether the person had a computer after somebody took it off, which only they know. */
export function libraryQuestions(
  { computer, store }: Pick<Open, "computer" | "store">,
  asks: ReadonlyArray<LibraryQuestion>,
): ReadonlyArray<ConnectLibraryHostQuestion> {
  const names = libraryNames({ computer, store });
  const lists = store.lists();
  return asks.map(({ list, member, off }) => {
    const offAt = lists.get(list)?.[off.after]?.at;
    const by = computer.acceptance(off.by)?.member;
    const name = names.get(member);
    const offBy = by === member ? undefined : names.get(by ?? "");
    return {
      member: member as ConnectLibraryHostQuestion["member"],
      ...(name === undefined ? {} : { name }),
      ...(offAt === undefined ? {} : { offAt }),
      ...(offBy === undefined ? {} : { offBy }),
      ...(offBy === undefined ? {} : { by: by as ConnectLibraryHostQuestion["member"] }),
    };
  });
}
