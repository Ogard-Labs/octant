// The pictures, videos and fonts that go along with the artifacts of one
// library: tells this computer which of them came from the others, and what it
// still has to send of its own. Which of them the library lacks is worked out
// by the domain, and where their bytes lie is the business of the store.
// docs/design/connect-artifact-library.md, "What an artifact shows", owns the
// rules.

import type { CanvasId, CanvasVersionId } from "@octant/contracts/canvas";
import {
  CONNECT_LIBRARY_MAX_SHOWN,
  type ConnectLibraryPiece,
} from "@octant/contracts/connect-library";
import { canvasEnclosures } from "@octant/domain/canvas-enclosures";
import {
  LibraryEnclosed,
  libraryEnclosuresDue,
  libraryListRoom,
  libraryPiecesRoom,
  type LibraryEnclosuresDue,
} from "@octant/domain/connect-library-enclosures";
import type {
  CanvasEnclosureCollector,
  CanvasMadeVersion,
} from "../../canvas/canvasEnclosureCollector";
import { CANVAS_SHOWN_BY, type CanvasEnclosureStore } from "../../canvas/canvasEnclosureStore";
import type { ConnectLibraryHostStatus } from "@octant/contracts/connect-library-host";
import type { ReplicaArtifactState } from "../../replica/replicaArtifactProjection";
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
  readonly collector: Pick<CanvasEnclosureCollector, "collect" | "isWorth" | "measure" | "onMore">;
}

interface Memo<A> {
  readonly of: ReadonlyArray<unknown>;
  readonly value: A;
}
function memo<A>(had: Memo<A> | undefined, of: ReadonlyArray<unknown>, make: () => A): Memo<A> {
  return had?.of.every((each, at) => each === of[at]) === true ? had : { of, value: make() };
}

export class LibraryEnclosures {
  readonly #store: CanvasEnclosureStore;
  readonly #collector: ConnectLibraryEnclosures["collector"];
  /** Versions and lists that the store was told of. */
  readonly #settled = new Set<string>();
  /** Files that were looked over before any of them went out. */
  readonly #intact = new Set<string>();
  /** Files that the disk gave back otherwise a moment later. They wait until Octant starts again. */
  readonly #passedOver = new Set<string>();
  readonly #othersHadTheirTurn: () => boolean;
  #sentLast: string | undefined;
  #settledOf: Memo<undefined> | undefined;
  #versions: Memo<ReadonlySet<string>> | undefined;
  #due: Memo<LibraryEnclosuresDue> | undefined;

  constructor(
    { collector, store }: ConnectLibraryEnclosures,
    options: {
      /**
       * Whether it was turned on here long enough ago for the others to have
       * sent what their versions show. What they sent already cannot be told
       * before one of them hands on its keys.
       */
      readonly othersHadTheirTurn: () => boolean;
    },
  ) {
    this.#store = store;
    this.#collector = collector;
    this.#othersHadTheirTurn = options.othersHadTheirTurn;
  }

  #versionsThere({ computer, store }: LibraryView): ReadonlySet<string> {
    const make = () => libraryVersions({ computer, store });
    this.#versions = memo(this.#versions, [computer.stand()], make);
    return this.#versions.value;
  }

  // What came.

  /** Tells which versions came from the other computers, and what the lists say that they show. */
  settle(view: LibraryView, artifacts: ReplicaArtifactState): void {
    this.#settledOf = memo(this.#settledOf, [view.computer.stand(), artifacts], () => {
      this.#settle(view, artifacts);
      return undefined;
    });
  }

  #settle(view: LibraryView, { artifacts }: ReplicaArtifactState): void {
    const isThere = this.#versionsThere(view);
    const versions = new Map(
      artifacts.flatMap(({ canvasId, versions: all }) =>
        all.map(({ bundle, local, versionId, writtenBy }) => {
          const { createdAt } = bundle.octant;
          const at = { canvasId: String(canvasId), versionId: String(versionId) };
          const row = String(writtenBy.instanceId);
          return [
            at.versionId,
            { ...at, madeAt: Date.parse(createdAt), definition: bundle.definition, local, row },
          ] as const;
        }),
      ),
    );
    const came = [...versions.values()].filter((version) => {
      const { definition, local, versionId } = version;
      if (local || !isThere.has(versionId) || this.#settled.has(versionId)) return false;
      this.#settled.add(versionId);
      return canvasEnclosures(definition).length > 0;
    });
    if (came.length > 0) this.#store.came(came);
    const members = new Map<string, string | undefined>();
    const memberOf = (row: string) => {
      if (!members.has(row)) members.set(row, libraryRowMember(view, row));
      return members.get(row);
    };
    for (const { shows, slot } of libraryLists(view)) {
      const key = `${slot.instanceId}/${String(slot.sequence)}`;
      const version = versions.get(shows.versionId);
      // One that sync has not taken in yet is told of once it has.
      if (this.#settled.has(key) || version?.canvasId !== shows.canvasId) continue;
      this.#settled.add(key);
      const member = memberOf(shows.row);
      const isSender = member !== undefined && member === memberOf(version.row);
      const by = isSender ? CANVAS_SHOWN_BY.sender : CANVAS_SHOWN_BY.another;
      this.#store.tell(version, shows.things, by);
    }
  }

  // What goes out.

  /** Versions that were made here and whose pictures nobody looked for yet, newest first. */
  uncollected(
    view: LibraryView,
    { artifacts }: ReplicaArtifactState,
  ): ReadonlyArray<CanvasMadeVersion> {
    const isThere = this.#versionsThere(view);
    return artifacts
      .flatMap(({ canvasId, versions }) => {
        const all = versions.map(({ bundle, local, versionId }) => ({
          canvasId: String(canvasId),
          versionId: String(versionId),
          madeAt: Date.parse(bundle.octant.createdAt),
          definition: bundle.definition,
          local,
        }));
        const newest = Math.max(...all.map(({ madeAt }) => madeAt));
        return all.flatMap(({ local, ...version }) =>
          local && isThere.has(version.versionId) && this.#collector.isWorth(version)
            ? [{ ...version, isNewest: version.madeAt === newest }]
            : [],
        );
      })
      .sort((one, other) => other.madeAt - one.madeAt);
  }

  /** What the library lacks, of what is here and this computer has to send. */
  #lacking(view: LibraryView): LibraryEnclosuresDue {
    const { computer } = view;
    const { row } = computer;
    if (row === undefined) return { says: [], sends: [] };
    const isAnybodys = this.#othersHadTheirTurn();
    const of = [computer.stand(), this.#store.revision, row, isAnybodys, this.#passedOver.size];
    this.#due = memo(this.#due, of, () => {
      const isThere = this.#versionsThere(view);
      const members = new Map<string, boolean>();
      const { says, sends } = libraryEnclosuresDue({
        row,
        enclosed: new LibraryEnclosed(libraryEnclosedFiles(view)),
        versions: this.#store
          .offers()
          .filter(
            ({ isMadeHere, versionId }) => isThere.has(versionId) && (isMadeHere || isAnybodys),
          ),
        answersFor: (other) => {
          const known = members.get(other);
          if (known !== undefined) return known;
          const member = libraryRowMember(view, other);
          const isGone = member !== undefined && computer.acceptanceNow(member) === undefined;
          const answers = isGone || member === computer.own?.member;
          members.set(other, answers);
          return answers;
        },
        isWrong: this.#store.isWrong,
      });
      return { says, sends: sends.filter((each) => !this.#passedOver.has(fileOf(each))) };
    });
    return this.#due.value;
  }

  /** The disk gave back something else than was just read from it. */
  passOver(what: LibraryEnclosing): void {
    if ("piece" in what) this.#passedOver.add(fileOf(what.piece));
  }

  /** It is there. The same once more would mean that it did not count, and go on for ever. */
  wasSent(what: LibraryEnclosing): void {
    this.#sentLast = keyOf(what);
  }

  /** The next of it that has room there, or `waits` where nothing has that is still to go. */
  async next(view: LibraryView): Promise<LibraryEnclosing | "waits" | undefined> {
    const what = await this.#next(view);
    const isAgain = typeof what === "object" && keyOf(what) === this.#sentLast;
    return isAgain ? undefined : what;
  }

  async #next(view: LibraryView): Promise<LibraryEnclosing | "waits" | undefined> {
    const { sync } = view;
    const row = view.computer.row ?? "";
    for (;;) {
      const { says, sends } = this.#lacking(view);
      const [say] = says;
      if (say !== undefined) {
        const things = say.things.slice(0, CONNECT_LIBRARY_MAX_SHOWN);
        if (!sync.hasRoomFor(libraryListRoom(things))) return "waits";
        return {
          shows: {
            canvasId: say.canvasId as CanvasId,
            versionId: say.versionId as CanvasVersionId,
            things,
          },
        };
      }
      const send = sends.find(({ bytes, lacks }) =>
        sync.hasRoomFor(libraryPiecesRoom(bytes, lacks)),
      );
      if (send === undefined) return sends.length > 0 ? "waits" : undefined;
      const { bytes, canvasId, lacks, sha256 } = send;
      const key = fileOf(send);
      const piece = { canvasId, sha256, bytes, from: lacks[0] ?? 0 };
      const isIntact = this.#intact.has(key) || (await this.#store.isIntact(canvasId, sha256));
      const data = isIntact ? this.#store.pieces.read(row, piece) : undefined;
      if (data !== undefined) {
        this.#intact.add(key);
        return { piece: piece as ConnectLibraryPiece, data };
      }
      this.#intact.delete(key);
      // Looked over anew, the store lets go of one that is not here any more.
      await this.#store.isIntact(canvasId, sha256);
      if (this.#store.has(canvasId, sha256)) return undefined;
    }
  }

  /** What is not where it should be yet, or nothing where all of it is. */
  status(view: LibraryView): ConnectLibraryHostStatus["enclosures"] {
    const toSend = { things: 0, bytes: 0 };
    const withoutRoom = { things: 0, bytes: 0 };
    for (const { bytes, lacks } of this.#lacking(view).sends) {
      const room = libraryPiecesRoom(bytes, lacks);
      const of = view.sync.hasRoomFor(room) ? toSend : withoutRoom;
      of.things += 1;
      of.bytes += room;
    }
    const isThere = this.#versionsThere(view);
    const { hasRoom, ...toCome } = this.#store.coming((versionId) => isThere.has(versionId));
    if (toSend.things + withoutRoom.things + toCome.things === 0) return undefined;
    return {
      ...(toSend.things === 0 ? {} : { toSend }),
      ...(withoutRoom.things === 0 ? {} : { withoutRoom }),
      ...(toCome.things === 0 ? {} : { toCome }),
      ...(hasRoom ? {} : { isDiskFull: true as const }),
    };
  }
}

const fileOf = ({ canvasId, sha256 }: { readonly canvasId: string; readonly sha256: string }) =>
  `${canvasId}/${sha256}`;
const keyOf = (what: LibraryEnclosing): string =>
  JSON.stringify("shows" in what ? what.shows : what.piece);
