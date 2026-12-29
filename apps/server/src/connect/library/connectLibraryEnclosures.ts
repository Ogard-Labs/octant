// The pictures, videos and fonts that go along with the artifacts of one
// library: tells this computer which of them came from the others, and what it
// still has to send of its own. Which of them the library lacks is worked out
// by the domain, and where their bytes lie is the business of the store.
// docs/design/connect-artifact-library.md, "What an artifact shows", owns the
// rules.

import type { ArtifactBundle } from "@octant/contracts/artifact-bundle";
import type { CanvasId, CanvasVersionId } from "@octant/contracts/canvas";
import {
  CONNECT_LIBRARY_MAX_SHOWN,
  type ConnectLibraryPiece,
  type ConnectLibraryShows,
} from "@octant/contracts/connect-library";
import { canvasEnclosures, canvasShows } from "@octant/domain/canvas-enclosures";
import {
  LibraryEnclosed,
  libraryEnclosuresDue,
  libraryListRoom,
  libraryPiecesRoom,
  type LibraryEncloses,
  type LibraryEnclosuresDue,
  type LibraryLacking,
} from "@octant/domain/connect-library-enclosures";
import type {
  CanvasEnclosureCollector,
  CanvasMadeVersion,
} from "../../canvas/canvasEnclosureCollector";
import { CANVAS_SHOWN_BY, type CanvasEnclosureStore } from "../../canvas/canvasEnclosureStore";
import type { ConnectLibraryHostStatus } from "@octant/contracts/connect-library-host";
import type {
  ReplicaArtifactState,
  ReplicaQueuedArtifact,
} from "../../replica/replicaArtifactProjection";
import type { LibraryEnclosing } from "./connectLibraryComputer";
import {
  libraryEnclosedFiles,
  libraryLists,
  libraryRowMember,
  libraryVersions,
  type LibraryView,
} from "./connectLibraryReplica";

/** Where this computer keeps them, and what finds those of its own artifacts. */
export interface ConnectLibraryEnclosures {
  readonly store: CanvasEnclosureStore;
  readonly collector: Pick<
    CanvasEnclosureCollector,
    "collect" | "isHeldBack" | "isWorth" | "measure" | "onMore" | "unkept"
  >;
}

/** So long the others have to send what they are to, before this computer does it for them. */
const OTHERS_TURN_MS = 24 * 60 * 60_000;
/** After so long nobody waits any more for what was never sent. */
const WAITED_FOR_MS = 30 * 24 * 60 * 60_000;

/** Since when nothing came of what this computer leaves to others, and how many things that was. */
type Left = readonly [since: number, things: number];
/** Kept with the library, so that a restart does not begin that day anew. */
const LEFT = "left-to-others";

type Say = LibraryEnclosuresDue["says"][number];
interface Lacking extends LibraryEnclosuresDue {
  readonly enclosed: LibraryEnclosed;
}

interface Memo<A> {
  readonly of: ReadonlyArray<unknown>;
  readonly value: A;
}
function memo<A>(had: Memo<A> | undefined, of: ReadonlyArray<unknown>, make: () => A): Memo<A> {
  return had?.of.every((each, at) => each === of[at]) === true ? had : { of, value: make() };
}

/** One that was made here, as the collector takes it. */
const madeVersion = (
  canvasId: CanvasId,
  { definition, octant }: ArtifactBundle,
  isLocal: boolean,
): CanvasMadeVersion => ({
  canvasId: String(canvasId),
  versionId: String(octant.versionId),
  madeAt: Date.parse(octant.createdAt),
  definition,
  isLocal,
});

/**
 * A version that waits to go, where it was made here. One of another computer may wait as well,
 * since this one sends all that it has once the library was deleted.
 */
export function libraryVersionWaiting(
  { artifact: { canvasId }, bundle, kind }: ReplicaQueuedArtifact,
  state: Pick<ReplicaArtifactState, "artifact">,
  store: Pick<CanvasEnclosureStore, "isMadeHere">,
): CanvasMadeVersion | undefined {
  if (kind !== "artifact-version") return undefined;
  const versionId = String(bundle.octant.versionId);
  const { versions = [] } = state.artifact(canvasId) ?? {};
  const had = versions.find((each) => String(each.versionId) === versionId);
  const isLocal = had?.local !== false;
  const isMadeHere = isLocal || store.isMadeHere(String(canvasId), versionId);
  return isMadeHere ? madeVersion(canvasId, bundle, isLocal) : undefined;
}

export class LibraryEnclosures {
  readonly #store: CanvasEnclosureStore;
  readonly #collector: ConnectLibraryEnclosures["collector"];
  /** Versions and lists that the store was told of. */
  readonly #settled = new Set<string>();
  /**
   * Files that the disk does not give back as they are, and whatever went out
   * and does not count. They wait until Octant starts again, and keep nothing
   * else waiting.
   */
  readonly #passedOver = new Set<string>();
  readonly #onSince: () => number | undefined;
  readonly #now: () => number;
  #settledOf: Memo<undefined> | undefined;
  #versions: Memo<ReadonlySet<string>> | undefined;
  #lacks: Memo<Lacking> | undefined;

  constructor(
    { collector, store }: ConnectLibraryEnclosures,
    options: {
      /** When the person turned the library on here. */
      readonly onSince: () => number | undefined;
      readonly now: () => number;
    },
  ) {
    this.#store = store;
    this.#collector = collector;
    this.#onSince = options.onSince;
    this.#now = options.now;
  }

  /** Something was deleted here for good. It may come again, as the same version too. */
  forget(): void {
    this.#settled.clear();
  }

  #versionsThere({ computer, store }: LibraryView): ReadonlySet<string> {
    const make = () => libraryVersions({ computer, store });
    this.#versions = memo(this.#versions, [computer.stand()], make);
    return this.#versions.value;
  }

  // What came.

  /** Tells which versions are from here and which came, and what the lists say that they show. */
  settle(view: LibraryView, artifacts: ReplicaArtifactState): void {
    this.#settledOf = memo(this.#settledOf, [view.computer.stand(), artifacts], () => {
      this.#settle(view, artifacts);
      return undefined;
    });
  }

  #settle(view: LibraryView, { artifacts }: ReplicaArtifactState): void {
    const isThere = this.#versionsThere(view);
    const members = new Map<string, string | undefined>();
    const memberOf = (row: string) => {
      if (!members.has(row)) members.set(row, libraryRowMember(view, row));
      return members.get(row);
    };
    const own = view.computer.own?.member;
    const versions = new Map(
      artifacts.flatMap(({ canvasId, versions: all }) =>
        all.map(({ bundle, local, versionId, writtenBy }) => {
          const { definition, octant } = bundle;
          const at = { canvasId: String(canvasId), versionId: String(versionId) };
          const row = String(writtenBy.instanceId);
          // Once an older journal was put back, what this computer sent since comes from its row.
          const isFromHere = local || (own !== undefined && memberOf(row) === own);
          return [
            at.versionId,
            { ...at, madeAt: Date.parse(octant.createdAt), definition, isFromHere, row },
          ] as const;
        }),
      ),
    );
    const those = [...versions.values()].filter(
      ({ versionId }) => isThere.has(versionId) && !this.#settled.has(versionId),
    );
    const showing = those.filter(({ definition }) => canvasEnclosures(definition).length > 0);
    // Before any list is read, so that none has the word on what this computer made.
    const made = showing.filter(({ isFromHere }) => isFromHere);
    if (made.length > 0) this.#store.wereMade(made);
    const came = showing.filter(({ isFromHere }) => !isFromHere);
    if (came.length > 0) {
      this.#store.came(came.map((version) => ({ ...version, maker: memberOf(version.row) })));
    }
    // What the disk does not take now is told once more.
    for (const { versionId } of those) this.#settled.add(versionId);
    for (const { shows, slot } of libraryLists(view)) {
      const key = `${slot.instanceId}/${String(slot.sequence)}`;
      const version = versions.get(shows.versionId);
      // One that sync has not taken in yet is told of once it has.
      if (this.#settled.has(key) || version?.canvasId !== shows.canvasId) continue;
      // Its text may have come with an earlier library, whose rows are not here any more. What
      // this computer said of its own holds also once its copies of that are lost.
      const maker = version.isFromHere
        ? own
        : this.#store.makerOf(version.canvasId, version.versionId);
      const isSender = maker !== undefined && maker === memberOf(shows.row);
      const { another, here, sender } = CANVAS_SHOWN_BY;
      const by = !isSender ? another : version.isFromHere ? here : sender;
      // Whatever else a list names is nothing that the version could show.
      const isShown = canvasShows(version.definition);
      const things = shows.things.filter(({ name }) => isShown(name));
      this.#store.tell(version, things, by);
      this.#settled.add(key);
    }
  }

  // What goes out.

  /**
   * Versions that were made here and whose pictures were not all found yet,
   * newest first, also one whose text still waits to go.
   */
  uncollected(view: LibraryView, state: ReplicaArtifactState): ReadonlyArray<CanvasMadeVersion> {
    // What this computer has said of them already holds, whatever is found now.
    this.settle(view, state);
    const { artifacts, outbox } = state;
    const isThere = this.#versionsThere(view);
    const all = [
      ...artifacts.flatMap(({ canvasId, versions }) =>
        versions.flatMap(({ bundle, local, versionId: id }) => {
          const versionId = String(id);
          // Octant's own database may be an older one, which knows nothing of having made it.
          const isMadeHere = local || this.#store.isMadeHere(String(canvasId), versionId);
          const isOurs = isMadeHere && isThere.has(versionId);
          return isOurs ? [madeVersion(canvasId, bundle, local)] : [];
        }),
      ),
      ...outbox.flatMap((queued) => libraryVersionWaiting(queued, state, this.#store) ?? []),
    ];
    return all
      .filter((version) => this.#collector.isWorth(version))
      .sort((one, other) => other.madeAt - one.madeAt);
  }

  /**
   * What the library lacks, of what is here. Of versions from others only once
   * they had their turn: what they sent already cannot be told before one of
   * them hands on its keys.
   */
  #lacking(view: LibraryView): Lacking {
    const { computer } = view;
    const { row } = computer;
    if (row === undefined) {
      return { enclosed: new LibraryEnclosed([]), leaves: [], says: [], sends: [] };
    }
    const isAnybodys = this.#now() - (this.#onSince() ?? Infinity) >= OTHERS_TURN_MS;
    const of = [computer.stand(), this.#store.revision, row, isAnybodys, this.#passedOver.size];
    this.#lacks = memo(this.#lacks, of, () => {
      const isThere = this.#versionsThere(view);
      const enclosed = new LibraryEnclosed(libraryEnclosedFiles(view));
      const { leaves, says, sends } = libraryEnclosuresDue({
        row,
        enclosed,
        versions: this.#store
          .offers()
          .filter(
            ({ isMadeHere, versionId }) => isThere.has(versionId) && (isMadeHere || isAnybodys),
          ),
        whose: whoseIn(view),
        isRight: this.#store.isRight,
      });
      const isLeft = (each: { readonly canvasId: string } & Partial<Named>) =>
        !this.#passedOver.has(nameOf(each));
      return {
        enclosed,
        leaves: leaves.filter(isLeft),
        says: says.filter(isLeft),
        sends: sends.filter(isLeft),
      };
    });
    return this.#lacks.value;
  }

  /** All that this computer sends now, with that of others once nothing of it came for a day. */
  #due(view: LibraryView): Pick<LibraryEnclosuresDue, "says" | "sends"> {
    const { leaves, says, sends } = this.#lacking(view);
    return { says, sends: this.#isTheirTurn(view) ? sends : [...sends, ...leaves] };
  }

  #isTheirTurn({ store }: LibraryView): boolean {
    const left = store.read<Left>(LEFT);
    return left === undefined || this.#now() - left[0] < OTHERS_TURN_MS;
  }

  /** Once it is not their turn any more it stays so, until none of it is left. */
  #noteLeft(view: LibraryView): void {
    const { store } = view;
    const mayGo = this.#mayGo();
    const { leaves } = this.#lacking(view);
    const things = leaves.filter(({ canvasId, versionIds }) => mayGo(canvasId, versionIds)).length;
    const [since, had] = store.read<Left>(LEFT) ?? [this.#now(), 0];
    if (things === had || (things > 0 && !this.#isTheirTurn(view))) return;
    const left: Left = [things < had ? this.#now() : since, things];
    store.write(LEFT, things === 0 ? undefined : left);
  }

  /** It cannot go out as it is, or went and does not count. */
  passOver(what: LibraryEnclosing): void {
    this.#passedOver.add(nameOf("piece" in what ? what.piece : what.shows));
  }

  /**
   * Whether it was signed before the thread of every version that shows it was
   * put in Plan here, or before that was deleted. Then it does not go out.
   */
  isHeldBack(encloses: LibraryEncloses): boolean {
    const { canvasId } = encloses;
    if (encloses.kind === "shows") {
      return this.#collector.isHeldBack(canvasId, encloses.versionId);
    }
    return this.#store
      .offers()
      .every(
        (each) =>
          each.canvasId !== canvasId ||
          !each.things.some(({ sha256 }) => sha256 === encloses.sha256) ||
          this.#collector.isHeldBack(canvasId, each.versionId),
      );
  }

  /** Tells what may go out now, as `isHeldBack` does of one that was signed. */
  #mayGo(): (canvasId: string, versionIds: ReadonlyArray<string>) => boolean {
    const known = new Map<string, boolean>();
    return (canvasId, versionIds) =>
      versionIds.some((versionId) => {
        const mayGo = known.get(versionId) ?? !this.#collector.isHeldBack(canvasId, versionId);
        known.set(versionId, mayGo);
        return mayGo;
      });
  }

  /** It is there. Where that is still lacking it does not count, and would be sent for ever. */
  wasSent(view: LibraryView, what: LibraryEnclosing): void {
    const { leaves, says, sends } = this.#lacking(view);
    if ("shows" in what) {
      const { things, versionId } = what.shows;
      const said = new Set(things.map(({ name }) => name));
      const untold = says.find((say) => say.versionId === versionId)?.things ?? [];
      if (untold.some(({ name }) => said.has(name))) this.passOver(what);
      return;
    }
    const { canvasId, from, sha256 } = what.piece;
    const isLacking = [...sends, ...leaves].some(
      (each) => each.canvasId === canvasId && each.sha256 === sha256 && each.lacks.includes(from),
    );
    if (isLacking) this.passOver(what);
  }

  /** The next of it that has room there. */
  async next(view: LibraryView): Promise<LibraryEnclosing | undefined> {
    this.#noteLeft(view);
    const row = view.computer.row ?? "";
    const mayGo = this.#mayGo();
    for (;;) {
      const { says, sends } = this.#due(view);
      const lists = says.filter(({ canvasId, versionId }) => mayGo(canvasId, [versionId]));
      const say = lists.find((each) => hasRoomForList(view, each));
      if (say !== undefined) return { shows: nextListOf(say) };
      // None of these has room.
      const unlisted = new Set(lists.map(({ versionId }) => versionId));
      const send = sends.find((each) => {
        const versionIds = each.versionIds.filter((id) => mayGo(each.canvasId, [id]));
        return hasRoomForPieces(view, { ...each, versionIds }, unlisted);
      });
      if (send === undefined) return undefined;
      const { bytes, canvasId, lacks, sha256 } = send;
      const piece = { canvasId, sha256, bytes, from: lacks[0] ?? 0 };
      const isIntact = await this.#store.isIntact(canvasId, sha256);
      const data = isIntact ? this.#store.pieces.read(row, piece) : undefined;
      if (data !== undefined) return { piece: piece as ConnectLibraryPiece, data };
      // The store let go of one that is not here any more. Any other does not read just now.
      if (this.#store.has(canvasId, sha256)) this.#passedOver.add(nameOf(piece));
    }
  }

  /** What is not where it should be yet, or nothing where all of it is. */
  status(view: LibraryView): ConnectLibraryHostStatus["enclosures"] {
    const toSend = { things: 0, bytes: 0 };
    const withoutRoom = { things: 0, bytes: 0 };
    const mayGo = this.#mayGo();
    const { says, sends } = this.#due(view);
    const unlisted = new Set(
      says.flatMap((say) => {
        const waits = mayGo(say.canvasId, [say.versionId]) && !hasRoomForList(view, say);
        return waits ? [say.versionId] : [];
      }),
    );
    for (const each of sends) {
      const versionIds = each.versionIds.filter((id) => mayGo(each.canvasId, [id]));
      if (versionIds.length === 0) continue;
      const hasRoom = hasRoomForPieces(view, { ...each, versionIds }, unlisted);
      const of = hasRoom ? toSend : withoutRoom;
      of.things += 1;
      of.bytes += libraryPiecesRoom(each.bytes, each.lacks);
    }
    const isThere = this.#versionsThere(view);
    const { enclosed } = this.#lacking(view);
    const { hasRoom, ...toCome } = this.#store.coming(({ canvasId, since, versionId }, what) => {
      if (!isThere.has(versionId)) return false;
      if (this.#now() - since < WAITED_FOR_MS) return true;
      const isWrong = (row: string) => this.#store.isWrong(canvasId, what.sha256, row);
      return enclosed.hasAll(canvasId, what, ({ row }) => !isWrong(row));
    });
    const unkept = this.#collector.unkept(
      (canvasId, versionId) => isThere.has(versionId) && mayGo(canvasId, [versionId]),
    );
    if ([toSend, withoutRoom, toCome, unkept].every(({ things }) => things === 0)) return undefined;
    return {
      ...(toSend.things === 0 ? {} : { toSend }),
      ...(withoutRoom.things === 0 ? {} : { withoutRoom }),
      ...(toCome.things === 0 ? {} : { toCome }),
      ...(hasRoom ? {} : { isDiskFull: true as const }),
      ...(unkept.things === 0 ? {} : { unkept }),
    };
  }
}

interface Named {
  readonly versionId: string;
  readonly sha256: string;
}
/** Of the list of a version, or of all the pieces of one file. */
const nameOf = ({ canvasId, sha256, versionId }: { readonly canvasId: string } & Partial<Named>) =>
  `${canvasId}/${sha256 ?? versionId ?? ""}`;

/** Whose each row is, for this computer: one that is off writes nothing more in its own. */
function whoseIn(view: LibraryView): Parameters<typeof libraryEnclosuresDue>[0]["whose"] {
  const { computer } = view;
  const known = new Map<string, "own" | "gone" | "another">();
  return (row) => {
    const had = known.get(row);
    if (had !== undefined) return had;
    const member = libraryRowMember(view, row);
    const isGone = member !== undefined && computer.acceptanceNow(member) === undefined;
    const isOwn = member !== undefined && member === computer.own?.member;
    const whose = isOwn ? "own" : isGone ? "gone" : "another";
    known.set(row, whose);
    return whose;
  };
}

/** One file of what a version shows, which may take several. */
const nextListOf = ({ canvasId, things, versionId }: Say): ConnectLibraryShows => ({
  canvasId: canvasId as CanvasId,
  versionId: versionId as CanvasVersionId,
  things: things.slice(0, CONNECT_LIBRARY_MAX_SHOWN),
});
const hasRoomForList = ({ sync }: LibraryView, say: Say): boolean =>
  sync.hasRoomFor(libraryListRoom(nextListOf(say).things));

/**
 * Of one thing, for the versions that show it and may go. Nobody could tell
 * what it is while all of those wait with their lists, which are `unlisted`.
 */
const hasRoomForPieces = (
  { sync }: LibraryView,
  { bytes, lacks, versionIds }: LibraryLacking,
  unlisted: ReadonlySet<string>,
): boolean =>
  versionIds.some((versionId) => !unlisted.has(versionId)) &&
  sync.hasRoomFor(libraryPiecesRoom(bytes, lacks));
