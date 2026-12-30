// Keeps an artifact of this person's own and what others get of it in step.
// What somebody else wrote becomes a version of the artifact, put together
// with whatever was made here meanwhile, and what is made here goes to the
// share. Each of the person's computers that has the artifact does the same,
// and comes to the same. docs/design/connect-shared-artifacts.md, "What goes
// along" and "Editing", owns the rules.

import {
  CONNECT_SHARED_MAX_THING_BYTES,
  CONNECT_SHARED_MOST,
} from "@octant/contracts/connect-shared";
import type { CanvasDefinition, CanvasVersion } from "@octant/contracts";
import {
  canvasEnclosures,
  isCanvasFontNameOf,
  type CanvasEnclosure,
} from "@octant/domain/canvas-enclosures";
import { libraryHasRoomFor } from "@octant/domain/connect-library-enclosures";
import {
  connectSharedDeparture,
  connectSharedNameOf,
  connectSharedReturn,
  type ConnectSharedDeparture,
  type ConnectSharedPlaces,
} from "@octant/domain/connect-shared-artifact";
import { SHARED_OWNER, type SharedVersion } from "@octant/domain/connect-shared-book";
import {
  sharedIdOf,
  sharedMarkText,
  sharedMergedText,
  sharedOwnVersionText,
  sharedTakenInText,
} from "@octant/domain/connect-shared-forms";
import { mergeConnectSharedOwn, sameConnectShared } from "@octant/domain/connect-shared-merge";
import type { CanvasEnclosureCollector } from "../../canvas/canvasEnclosureCollector";
import type { CanvasEnclosureStore } from "../../canvas/canvasEnclosureStore";
import type { SharedArtifacts, SharedOwnArtifact } from "./connectSharedArtifacts";
import type { ConnectSharedClient } from "./connectSharedClient";
import type { SharedComputer } from "./connectSharedComputer";
import { sharedPiecesOf } from "./connectSharedFiles";
import { sharedDigestOf } from "./connectSharedKeys";
import {
  sendSharedVersion,
  type SharedBrings,
  type SharedShowing,
  type SharedSource,
} from "./connectSharedSending";
import type { KeptShare, SharedBoth } from "./connectSharedStore";
import type { SharedStop, SharedSync } from "./connectSharedSync";
import type { SharedVersionText } from "./connectSharedVersions";

export interface SharedHomeOptions {
  readonly artifacts: SharedArtifacts;
  readonly brings: SharedBrings;
  readonly client: Pick<ConnectSharedClient, "sendFile">;
  readonly computer: SharedComputer;
  readonly enclosures: {
    readonly store: CanvasEnclosureStore;
    readonly collector: CanvasEnclosureCollector;
  };
  readonly sync: SharedSync;
  readonly now: () => number;
}

/** How the artifact and the share stand to each other on this computer. */
export type SharedHomeState =
  | { readonly kind: "in-step" }
  /** It is in no thread of this computer. */
  | { readonly kind: "elsewhere" }
  /** Its thread is in Plan, or takes nothing now. */
  | { readonly kind: "stays"; readonly why: "plan" | "thread" }
  /** The computer with this card has a newer one, which does not come from the share. */
  | { readonly kind: "behind"; readonly card: string }
  /** What stands in the share takes a newer Octant. */
  | { readonly kind: "later" }
  /** No computer has handed on the present key to this one yet. */
  | { readonly kind: "no-key" }
  /** The version that stands here does not go to others. */
  | ({ readonly kind: "held-back" } & Omit<
      Extract<ConnectSharedDeparture, { readonly kind: "held-back" }>,
      "kind"
    >)
  /** Its text is larger than that of a shared version may be. */
  | { readonly kind: "too-large" }
  /** The artifact did not take what came. */
  | { readonly kind: "not-taken" }
  | { readonly kind: "stopped"; readonly stop: SharedStop };

/** What the version that stands here shows and others do not see. */
export interface SharedHomeLacks {
  /** It goes with a later version. */
  readonly coming: ReadonlyArray<Pick<SharedSource, "bytes">>;
  /** Not on this computer. */
  readonly missing: number;
  /** Larger than one thing may be. */
  readonly tooLarge: number;
}

export interface SharedHomeLook {
  readonly state: SharedHomeState;
  /** When there is something to do for it again. */
  readonly next?: number;
  readonly lacks?: SharedHomeLacks;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** A change goes once there was no other for so long, */
const QUIET_MS = 10 * SECOND;
/** and at the latest so long after the first one that did not go. */
const LATEST_MS = 2 * MINUTE;
/** One computer sends no more often than this. */
const PACE_MS = MINUTE;
/** What another of the person's computers made is for that one to send, while it is there. */
const OTHERS_MS = 5 * MINUTE;
/** Something was not taken, and is tried again after that. */
const RESTS_MS = 10 * MINUTE;
/** What a version shows comes with it up to this, the smallest first, and the rest with a later one. */
const GOES_ALONG_BYTES = 8_000_000;
/** Others may write at once each time that this computer does, and then the next look goes on. */
const TRIED_AT_MOST = 3;

const IN_STEP = { kind: "in-step" } as const;
const ELSEWHERE = { kind: "elsewhere" } as const;
const NO_KEY = { kind: "no-key" } as const;
const LATER = { kind: "later" } as const;
const NOT_TAKEN = { kind: "not-taken" } as const;

/** One of the artifact's versions, as far as what goes in and out needs it. */
interface Known {
  readonly versionId: string;
  readonly definition: CanvasDefinition;
  readonly createdAt: string;
}

/** A version in the book that can be used, and which one of the artifact's it is. */
interface Placed {
  readonly at: SharedVersion;
  readonly text: SharedVersionText;
  /** Nothing for one that another of the person's computers made, and that did not come here yet. */
  readonly versionId: string | undefined;
  /** It comes to the artifact from the share, and not as the artifact itself does. */
  readonly comesFromShare: boolean;
}

/** A share, its artifact, and how far that has taken in what is in the book. */
interface Standing {
  readonly kept: KeptShare;
  readonly canvasId: string;
  readonly here: SharedOwnArtifact;
  /** The last version in the book that is in the artifact. */
  readonly step: Placed | undefined;
  /** Those after it, the first one first. */
  readonly after: ReadonlyArray<Placed>;
}

/** This one's text is to be fetched first. */
interface Needs {
  readonly needs: SharedVersion;
}

const headOf = ({ versions }: SharedOwnArtifact): CanvasVersion => {
  const head = versions.at(-1);
  if (head === undefined) throw new Error("An artifact has a version.");
  return head;
};
const knownOf = ({ createdAt, definition, versionId }: CanvasVersion): Known => ({
  versionId: String(versionId),
  definition,
  createdAt,
});

/** By a person or an agent on this computer. One that was taken in goes by its own id as its author. */
export const isMadeHere = ({ createdBy, versionId }: CanvasVersion): boolean =>
  createdBy.kind !== "agent" || String(createdBy.actorId) !== String(versionId);

/** An artifact never goes back to an earlier format. */
const atLeast = (
  content: CanvasDefinition,
  { schemaVersion }: Pick<CanvasDefinition, "schemaVersion">,
): CanvasDefinition =>
  content.schemaVersion < schemaVersion ? { ...content, schemaVersion } : content;

interface Waiting {
  readonly versionId: string;
  /** When the first change was seen that did not go, and when this one was. */
  readonly since: number;
  readonly last: number;
}

export class SharedHome {
  readonly #options: SharedHomeOptions;
  readonly #computer: SharedComputer;
  readonly #artifacts: SharedArtifacts;
  /** The artifacts that were here, and the shares that were compared with all of them. */
  readonly #ids = new Set<string>();
  readonly #compared = new Set<string>();
  readonly #waiting = new Map<string, Waiting>();
  readonly #rests = new Map<string, { readonly until: number; readonly look: SharedHomeLook }>();
  /** What goes with a later version, by its share. */
  readonly #coming = new Map<string, ReadonlyArray<SharedSource>>();
  /** The shares in whose artifact it is noted that others write. */
  readonly #noted = new Set<string>();
  /** What came of taking in, by its share. */
  readonly #took = new Map<string, SharedHomeState["kind"]>();

  constructor(options: SharedHomeOptions) {
    this.#options = options;
    this.#computer = options.computer;
    this.#artifacts = options.artifacts;
  }

  /** Finds the artifacts of the shares that this person's other computers began. */
  find(): void {
    this.#forgetOver();
    const fresh = [...this.#artifacts.ids()].filter((id) => !this.#ids.has(id));
    const all = [...this.#ids, ...fresh];
    for (const kept of this.#computer.shares.values()) {
      const { mark, share } = kept.book;
      if (kept.home !== undefined || kept.isMet !== true || !this.#computer.isOwnersIn(kept)) {
        continue;
      }
      const canvasId = (this.#compared.has(share) ? fresh : all).find(
        (id) => sharedDigestOf(sharedMarkText(share, id)) === mark,
      );
      this.#compared.add(share);
      if (canvasId !== undefined) this.#computer.setHome(share, { canvasId });
    }
    for (const id of fresh) this.#ids.add(id);
  }

  #forgetOver(): void {
    const isOver = (share: string): boolean => this.#computer.share(share)?.end !== undefined;
    const isGone = (share: string): boolean => this.#computer.share(share) === undefined;
    for (const one of [this.#waiting, this.#rests, this.#coming]) {
      for (const share of one.keys()) if (isOver(share) || isGone(share)) one.delete(share);
    }
    for (const one of [this.#compared, this.#noted, this.#took]) {
      for (const share of one.keys()) if (isGone(share)) one.delete(share);
    }
  }

  /**
   * Whether a share that is over has something that the artifact does not have
   * yet, and may take in once its thread or another computer lets it.
   */
  isWaiting(share: string): boolean {
    const took = this.#took.get(share);
    return took !== undefined && took !== "in-step" && took !== "elsewhere" && took !== "no-key";
  }

  /** A version of an artifact was made here just now. Answers when it goes, if it goes anywhere. */
  made(canvasId: string): number | undefined {
    const now = this.#options.now();
    const due = [...this.#computer.shares.values()].flatMap(({ book, end, home }) => {
      if (home?.canvasId !== canvasId || end !== undefined) return [];
      const at = this.#standing(book.share);
      if ("needs" in at) return [now];
      return "kind" in at ? [] : [this.#dueAt(at) ?? now];
    });
    return due.length === 0 ? undefined : Math.min(...due);
  }

  /** Does all that there is to do for a share now. `goesOn` says whether nothing else is waiting. */
  async tend(share: string, goesOn: () => boolean = () => true): Promise<SharedHomeLook> {
    for (let time = 0; time < TRIED_AT_MOST; time += 1) {
      const came = await this.take(share);
      if (came.kind !== "in-step") return { state: came };
      const rests = this.#rests.get(share);
      if (rests !== undefined && rests.until > this.#options.now()) return rests.look;
      this.#rests.delete(share);
      const sent = await this.#send(share, goesOn);
      if (sent !== "behind") return sent;
    }
    return { state: IN_STEP, next: this.#options.now() + PACE_MS };
  }

  // In.

  /**
   * Takes in what others wrote, also in a share that is over, as far as that
   * was read before. Everything after the texts were fetched is done in one go.
   */
  async take(share: string): Promise<SharedHomeState> {
    for (;;) {
      const came = this.#takeIn(share);
      if (!("needs" in came)) {
        this.#took.set(share, came.kind);
        return came;
      }
      const stop = await this.#options.sync.fetch(share, came.needs);
      if (stop !== undefined) return { kind: "stopped", stop };
    }
  }

  #takeIn(share: string): SharedHomeState | Needs {
    const now = this.#standing(share);
    if ("kind" in now || "needs" in now) return now;
    if (!this.#noteOthers(now)) return NOT_TAKEN;
    const { after, canvasId, kept, step } = now;
    // What was left in the middle comes first, and then there is something else here.
    if (kept.home?.due !== undefined) return this.#finish(now) ? this.#takeIn(share) : NOT_TAKEN;
    if (after.length === 0) return this.#isLater(kept) ? LATER : IN_STEP;
    const own = this.#ownBefore(now);
    if ("needs" in own) return own;

    const { here } = now;
    const places = placesOf(share, canvasId);
    const head = knownOf(this.#headNow(canvasId));
    // Without one nobody knows what these were made from.
    const base = step === undefined ? head : this.#homeOf(now, step, head);
    const isChanged = base.versionId !== head.versionId;
    let last = base;
    let took = false;
    const begins = (): void => {
      if (took || !isChanged) return;
      this.#setDue(share, { base: base.versionId, second: head.versionId });
    };
    for (const { at, comesFromShare, text, versionId } of after) {
      if (versionId === undefined) {
        if (took && isChanged && !this.#merge(now, { base, first: last, second: head })) {
          return NOT_TAKEN;
        }
        return { kind: "behind", card: at.card };
      }
      if (!comesFromShare) {
        begins();
        if (!this.#artifacts.adopt(canvasId, versionId)) return NOT_TAKEN;
        // A synced version adopted from a share may carry another person's prototype changes.
        this.#artifacts.revokeNetwork?.(canvasId);
        last = knownOf(this.#headNow(canvasId));
        took = true;
        continue;
      }
      const before = own.versions.filter(({ place }) => place < at.place);
      const [nearest, ...earlier] = before.toReversed().map(({ definition }) => definition);
      const content = connectSharedReturn(
        text.artifact,
        nearest ?? last.definition,
        places,
        earlier,
      );
      // Others can use it, and this artifact cannot. So what stands here goes to them again.
      if (content === undefined) continue;
      begins();
      const came = { versionId, definition: atLeast(content, headOf(here)), createdAt: at.at };
      if (!this.#append(canvasId, came, [last.versionId])) return NOT_TAKEN;
      // What the person allowed before a change by somebody else is asked again.
      this.#artifacts.revokeNetwork?.(canvasId);
      last = came;
      took = true;
    }
    if (took && isChanged && !this.#merge(now, { base, first: last, second: head })) {
      return NOT_TAKEN;
    }
    return this.#isLater(kept) ? LATER : IN_STEP;
  }

  /**
   * Before anything that somebody else wrote is in the artifact, and also where
   * it comes here from another of the person's computers.
   */
  #noteOthers({ canvasId, kept }: Standing): boolean {
    const { share, versions } = kept.book;
    if (this.#noted.has(share)) return true;
    const isTheirs = (at: SharedVersion): boolean =>
      at.person !== SHARED_OWNER && this.#computer.version(kept, at)?.kind !== "broken";
    if (!versions.some(isTheirs)) return true;
    if (!this.#artifacts.noteOthers(canvasId, share)) return false;
    this.#noted.add(share);
    return true;
  }

  /** Where the artifact is, and what of the book is in it. Nothing is changed by asking. */
  #standing(share: string): Standing | SharedHomeState | Needs {
    const there = this.#computer.share(share);
    if (there === undefined) return ELSEWHERE;
    const { end } = there;
    // Of one that is over, what was read before counts for as long as that is here.
    const kept = end?.before === undefined ? there : { ...there, book: end.before };
    const canvasId = kept.home?.canvasId;
    const here = canvasId === undefined ? undefined : this.#artifacts.read(canvasId);
    if (canvasId === undefined || here === undefined) return ELSEWHERE;
    if (end !== undefined && end.before === undefined) return ELSEWHERE;
    if (here.stays !== undefined) return { kind: "stays", why: here.stays };
    if (!this.#computer.hasPresentKey(kept)) return NO_KEY;
    const after: Placed[] = [];
    let step: Placed | undefined;
    for (const at of kept.book.versions.toReversed()) {
      const text = this.#textOf(kept, at);
      if (text === "needs") return { needs: at };
      if (text === undefined) continue;
      const placed = this.#place(kept, here, text);
      if (placed.versionId !== undefined && here.contains.has(placed.versionId)) {
        step = placed;
        break;
      }
      after.unshift(placed);
    }
    return { kept, canvasId, here, step, after };
  }

  /** What a version says, or nothing for one that is no use here. */
  #textOf(kept: KeptShare, at: SharedVersion): SharedVersionText | "needs" | undefined {
    const read = this.#computer.version(kept, at);
    if (read !== undefined) return read.kind === "good" ? read.text : undefined;
    // One that did not come before the end never does.
    return kept.end === undefined ? "needs" : undefined;
  }

  #isLater = (kept: KeptShare): boolean => this.#computer.standing(kept).standing.kind === "later";

  #place(kept: KeptShare, here: SharedOwnArtifact, text: SharedVersionText): Placed {
    const { at, own: mark } = text;
    const { cards, share } = kept.book;
    const isOwners = at.person === SHARED_OWNER && mark !== undefined;
    const versionId = isOwners ? markedBy(share, here, mark) : undefined;
    // One of this computer's own is not here only where its journal was put back from a backup.
    const comes = isOwners && cards[at.card] !== undefined && at.card !== this.#computer.own?.name;
    if (versionId !== undefined || comes) return { at, text, versionId, comesFromShare: false };
    const takenIn = sharedIdOf(sharedDigestOf(sharedTakenInText(share, at.entry)));
    return { at, text, versionId: takenIn, comesFromShare: true };
  }

  /** What the owner's versions in the book are in the artifact, from which the rest is put back. */
  #ownBefore({ here, kept }: Standing):
    | Needs
    | {
        readonly versions: ReadonlyArray<{
          readonly place: number;
          readonly definition: CanvasDefinition;
        }>;
      } {
    const versions: { place: number; definition: CanvasDefinition }[] = [];
    for (const at of kept.book.versions) {
      if (at.person !== SHARED_OWNER) continue;
      const text = this.#textOf(kept, at);
      if (text === "needs") return { needs: at };
      const versionId = text?.own && markedBy(kept.book.share, here, text.own);
      const definition = versionId ? definitionOf(here, versionId) : undefined;
      if (definition !== undefined) versions.push({ place: at.place, definition });
    }
    return { versions };
  }

  /** The version of the artifact that one in the book is. */
  #homeOf({ canvasId, here, kept }: Standing, step: Placed, head: Known): Known {
    const { at, text, versionId = head.versionId } = step;
    const local = here.versions.find((each) => String(each.versionId) === versionId);
    if (local !== undefined) return knownOf(local);
    const places = placesOf(kept.book.share, canvasId);
    // It may be known by its id alone, as one that something here was made from.
    const definition =
      here.synced.get(versionId) ??
      connectSharedReturn(text.artifact, head.definition, places) ??
      head.definition;
    return { versionId, definition, createdAt: at.at };
  }

  #headNow(canvasId: string): CanvasVersion {
    const here = this.#artifacts.read(canvasId);
    if (here === undefined) throw new Error("The artifact is not there any more.");
    return headOf(here);
  }

  #append(
    canvasId: string,
    { createdAt, definition: content, versionId }: Known,
    parents: ReadonlyArray<string>,
  ): boolean {
    return this.#artifacts.append({ canvasId, versionId, content, createdAt, parents });
  }

  // Together.

  #setDue(share: string, due: { readonly base: string; readonly second: string }): void {
    const home = this.#computer.share(share)?.home;
    if (home !== undefined) this.#computer.setHome(share, { ...home, due });
  }

  /** Puts what came and what was made here into one version, which then stands. */
  #merge(
    now: Pick<Standing, "canvasId" | "kept">,
    { base, first, second }: Readonly<Record<"base" | "first" | "second", Known>>,
  ): boolean {
    const { canvasId, kept } = now;
    const { share } = kept.book;
    const merge = mergeConnectSharedOwn({
      base: base.definition,
      first: first.definition,
      second: second.definition,
      digestOf: sharedDigestOf,
    });
    const versionId = mergedId(share, {
      base: base.versionId,
      first: first.versionId,
      second: second.versionId,
    });
    const made = {
      versionId,
      definition: atLeast(
        merge.kind === "merged" ? merge.made : first.definition,
        this.#headNow(canvasId),
      ),
      createdAt: first.createdAt > second.createdAt ? first.createdAt : second.createdAt,
    };
    if (!this.#append(canvasId, made, [first.versionId, second.versionId])) return false;
    const { twice = [], aside = [] } = merge.kind === "merged" ? merge : {};
    const both: SharedBoth = {
      versionId,
      twice,
      aside,
      ...(merge.kind === "merged" ? {} : { isAside: true }),
    };
    const isPlain = merge.kind === "merged" && twice.length === 0 && aside.length === 0;
    const { due: _due, ...home } = this.#computer.share(share)?.home ?? { canvasId };
    this.#computer.setHome(share, { ...home, ...(isPlain ? {} : { both }) });
    return true;
  }

  /** Octant may have stopped after something came, and before both were put together. */
  #finish({ canvasId, here, kept }: Standing): boolean {
    const { due, ...home } = kept.home ?? { canvasId };
    if (due === undefined) return true;
    const { share } = kept.book;
    const ids = here.versions.map(({ versionId }) => String(versionId));
    const later = ids.slice(ids.indexOf(due.second) + 1);
    const isDone = later.some((first) => ids.includes(mergedId(share, { ...due, first })));
    const base = definitionOf(here, due.base);
    const second = here.versions.find(({ versionId }) => String(versionId) === due.second);
    if (isDone || later.length === 0 || base === undefined || second === undefined) {
      this.#computer.setHome(share, home);
      return true;
    }
    return this.#merge(
      { canvasId, kept },
      {
        base: { versionId: due.base, definition: base, createdAt: second.createdAt },
        first: knownOf(headOf(here)),
        second: knownOf(second),
      },
    );
  }

  // Out.

  async #send(share: string, goesOn: () => boolean): Promise<SharedHomeLook | "behind"> {
    const { brings, client, now, sync } = this.#options;
    const at = this.#standing(share);
    if ("needs" in at) return "behind";
    if ("kind" in at) return { state: at };
    const { canvasId, kept } = at;
    const { head: there, trouble } = sync.there(share);
    const isOpen = there !== undefined && there.held !== true && there.stopped !== true;
    if (kept.end !== undefined || trouble !== undefined || !isOpen) return { state: IN_STEP };
    const due = this.#dueAt(at);
    if (due !== undefined && due > now()) return { state: IN_STEP, next: due };

    const version = headOf(at.here);
    const { standing } = this.#computer.standing(kept);
    const stands = standing.kind === "stands" ? standing.text : undefined;
    const leaves =
      due === undefined && stands !== undefined
        ? { kind: "ready" as const, artifact: stands.artifact }
        : connectSharedDeparture(version.definition, placesOf(share, canvasId));
    if (leaves.kind === "held-back") {
      const { kind: _kind, ...why } = leaves;
      return { state: { kind: "held-back", ...why } };
    }
    const shown = await this.#shown(at, stands);
    const paced = this.#pacedAt(kept);
    const isTextThere = stands !== undefined && sameConnectShared(stands.artifact, leaves.artifact);
    const [along, coming] = this.#goingAlong(share, shown.fresh);
    this.#coming.set(share, coming);
    const lacks = { coming, missing: shown.missing, tooLarge: shown.tooLarge };
    const isAllThere =
      along.length === 0 &&
      shown.known.every(({ name, sha256 }) => stands?.shows.get(name)?.sha256 === sha256);
    if (isTextThere && isAllThere) {
      this.#waiting.delete(share);
      return { state: IN_STEP, lacks };
    }
    if (paced > now()) return { state: IN_STEP, next: paced, lacks };

    const shows: SharedShowing[] = [...shown.known];
    for (const { name, ...source } of along) {
      const brought = await brings.bring(share, source, goesOn);
      if (brought.status === "waits") return { state: IN_STEP, next: now(), lacks };
      if (brought.status === "unread") continue;
      if (brought.status !== "there") return this.#stopped(share, brought, lacks);
      const { bytes, sha256 } = source;
      shows.push({ name, sha256, bytes, secret: brought.secret, files: brought.files });
    }
    const own = sharedDigestOf(sharedOwnVersionText(share, String(version.versionId)));
    const after = kept.book.versions.at(-1)?.entry;
    const going = { artifact: leaves.artifact, own, after, shows };
    const sent = await sendSharedVersion(
      { client, computer: this.#computer, sync },
      share,
      going,
      goesOn,
    );
    if (sent.status === "behind") return "behind";
    if (sent.status === "too-large") return { state: { kind: "too-large" }, lacks };
    if (sent.status !== "sent") return this.#stopped(share, sent, lacks);
    this.#waiting.delete(share);
    for (const thing of along) brings.forget(share, thing);
    return { state: IN_STEP, lacks };
  }

  /** What was not taken is let be for a while. What is wrong with the service as a whole is not. */
  #stopped(share: string, stop: SharedStop, lacks: SharedHomeLacks): SharedHomeLook {
    const until = this.#options.now() + RESTS_MS;
    const look = { state: { kind: "stopped", stop }, next: until, lacks } as const;
    if (stop.status === "refused" && stop.kind !== "not-allowed") {
      return { state: look.state, lacks };
    }
    this.#rests.set(share, { until, look });
    return look;
  }

  /** When what stands here goes, or nothing where it is what the book has already. */
  #dueAt(at: Standing): number | undefined {
    const { after, here, kept, step } = at;
    const { share, versions } = kept.book;
    const now = this.#options.now();
    const versionId = String(headOf(here).versionId);
    if (after.length === 0 && step?.versionId === versionId) {
      this.#waiting.delete(share);
      return undefined;
    }
    // The first one, and one that stands in the place of another that this artifact cannot take.
    if (versions.length === 0 || after.length > 0) return this.#pacedAt(kept);
    const before = this.#waiting.get(share);
    const waiting =
      before?.versionId === versionId
        ? before
        : { versionId, since: before?.since ?? now, last: now };
    this.#waiting.set(share, waiting);
    const isMine = this.#madeSince(at) !== undefined;
    const [quiet, latest] = isMine ? [QUIET_MS, LATEST_MS] : [OTHERS_MS, OTHERS_MS];
    const due = Math.min(waiting.last + quiet, waiting.since + latest);
    return Math.max(due, this.#pacedAt(kept));
  }

  /**
   * The last version that was made on this computer after the owner's last one
   * in the book. What others wrote may have come after it.
   */
  #madeSince({ here, kept }: Standing): CanvasVersion | undefined {
    const at = kept.book.versions.findLast(({ person }) => person === SHARED_OWNER);
    const text = at === undefined ? undefined : this.#textOf(kept, at);
    const last = typeof text === "object" ? this.#place(kept, here, text).versionId : undefined;
    const place = here.versions.findIndex(({ versionId }) => String(versionId) === last);
    return here.versions.slice(place + 1).findLast(isMadeHere);
  }

  /** When this computer may send the next one. */
  #pacedAt({ book }: KeptShare): number {
    const own = this.#computer.own?.name;
    const last = book.versions.findLast(({ card }) => card === own);
    return last === undefined ? 0 : Date.parse(last.at) + PACE_MS;
  }

  // What it shows.

  /**
   * What the version that stands here shows, by its names in the share. What
   * was made here since the owner's last one in the book goes first, then what
   * stands in the share, since another of the person's computers may know it better.
   */
  async #shown(
    at: Standing,
    stands: SharedVersionText | undefined,
  ): Promise<{
    /** The book has these. */
    readonly known: ReadonlyArray<SharedShowing>;
    readonly fresh: ReadonlyArray<SharedSource & { readonly name: string }>;
    readonly missing: number;
    readonly tooLarge: number;
  }> {
    const { canvasId, here, kept } = at;
    const { collector, store } = this.#options.enclosures;
    const places = placesOf(kept.book.share, canvasId);
    const head = headOf(here);
    const made = here.versions.findLast(isMadeHere);
    if (made !== undefined) {
      const { createdAt, definition, versionId } = made;
      await collector.collect({
        canvasId,
        versionId: String(versionId),
        madeAt: Date.parse(createdAt),
        definition,
        isLocal: true,
      });
    }
    const newest = this.#madeSince(at);
    const shown = this.#shownBefore(kept);
    const known: SharedShowing[] = [];
    const fresh: (SharedSource & { readonly name: string })[] = [];
    let missing = 0;
    let tooLarge = 0;
    const headAt = Date.parse(head.createdAt);
    const namesHere = store.namesOf(canvasId);
    for (const enclosure of canvasEnclosures(head.definition)) {
      const names = namesFor(enclosure, [...namesHere, ...(stands?.shows.keys() ?? [])]);
      if (names.length === 0) missing += 1;
      for (const own of names) {
        const name = connectSharedNameOf(places, own);
        const isHere = (sha256: string | undefined) =>
          sha256 !== undefined && store.has(canvasId, sha256);
        const word =
          newest === undefined ? undefined : store.ownWord(canvasId, String(newest.versionId), own);
        const found = store.find(canvasId, String(head.versionId), own, headAt);
        const before = stands?.shows.get(name);
        const what =
          (isHere(word?.sha256) ? word : undefined) ??
          before ??
          (found?.status === "here" ? found : undefined);
        if (what === undefined) {
          missing += 1;
          continue;
        }
        const { bytes, sha256 } = what;
        const had = before?.sha256 === sha256 ? before : shown.get(`${sha256}/${String(bytes)}`);
        if (had !== undefined) {
          known.push({ name, sha256, bytes, secret: had.secret });
          continue;
        }
        if (bytes > CONNECT_SHARED_MAX_THING_BYTES) {
          tooLarge += 1;
          continue;
        }
        const isIntact = await store.isIntact(canvasId, sha256);
        const path = isIntact ? await store.pathOf(canvasId, sha256) : undefined;
        if (path === undefined) missing += 1;
        else fresh.push({ name, sha256, bytes, path });
      }
    }
    return { known, fresh, missing, tooLarge };
  }

  /** What the versions in the book that were read here show, by its content. */
  #shownBefore(kept: KeptShare): ReadonlyMap<string, { readonly secret: string }> {
    const shown = new Map<string, { readonly secret: string }>();
    for (const at of kept.book.versions) {
      const read = this.#computer.version(kept, at);
      if (read?.kind !== "good") continue;
      for (const { bytes, secret, sha256, thing } of read.text.shows.values()) {
        const isThere = kept.book.things[thing] !== undefined;
        if (isThere) shown.set(`${sha256}/${String(bytes)}`, { secret });
      }
    }
    return shown;
  }

  /** Those that go with the next version, and those that have to be sent before a later one. */
  #goingAlong(
    share: string,
    fresh: ReadonlyArray<SharedSource & { readonly name: string }>,
  ): readonly [
    ReadonlyArray<SharedSource & { readonly name: string }>,
    ReadonlyArray<SharedSource>,
  ] {
    const { brings } = this.#options;
    const along: (SharedSource & { readonly name: string })[] = [];
    const coming = new Map<string, SharedSource>();
    let bytes = 0;
    let files = 0;
    for (const thing of fresh.toSorted((one, other) => one.bytes - other.bytes)) {
      const isThere = brings.there(share, thing) !== undefined;
      const pieces = sharedPiecesOf(thing);
      const hasPlace =
        along.length < CONNECT_SHARED_MOST.brought &&
        files + pieces <= CONNECT_SHARED_MOST.broughtFiles;
      if (hasPlace && (isThere || bytes + thing.bytes <= GOES_ALONG_BYTES)) {
        along.push(thing);
        files += pieces;
        if (!isThere) bytes += thing.bytes;
      } else {
        const { bytes: size, path, sha256 } = thing;
        coming.set(sha256, { sha256, bytes: size, path });
      }
    }
    return [along, [...coming.values()]];
  }

  /**
   * Sends one of the large things that what stands in the share lacks, so that
   * the next version has it. Answers whether there is another one after it.
   */
  async bring(
    share: string,
    goesOn: () => boolean,
  ): Promise<{ readonly status: "more" | "nothing" | "waits" } | SharedStop> {
    const { brings, sync } = this.#options;
    const space = sync.state?.space;
    const coming = (this.#coming.get(share) ?? []).filter(
      (each) => brings.there(share, each) === undefined,
    );
    // Where it has no room for the largest there may be some for another.
    const next = coming.find(({ bytes }) => space !== undefined && libraryHasRoomFor(space, bytes));
    if (next === undefined) return { status: "nothing" };
    const brought = await brings.bring(share, next, goesOn);
    if (brought.status === "there") return { status: "more" };
    if (brought.status === "waits") return { status: "waits" };
    this.#coming.set(
      share,
      coming.filter((each) => each !== next),
    );
    return brought.status === "unread" ? { status: "more" } : brought;
  }
}

const placesOf = (share: string, canvasId: string): ConnectSharedPlaces => ({
  share,
  canvasId,
  digestOf: sharedDigestOf,
});

const mergedId = (
  share: string,
  of: Readonly<Record<"base" | "first" | "second", string>>,
): string => sharedIdOf(sharedDigestOf(sharedMergedText(share, of)));

/** Which version of the artifact goes by a mark, among all that this computer knows. */
function markedBy(share: string, here: SharedOwnArtifact, mark: string): string | undefined {
  const isIt = (id: string) => sharedDigestOf(sharedOwnVersionText(share, id)) === mark;
  // Nearly always one of the last.
  const last = here.versions.findLast(({ versionId }) => isIt(String(versionId)));
  if (last !== undefined) return String(last.versionId);
  return [...here.synced.keys()].findLast(isIt) ?? [...here.contains].find(isIt);
}

const definitionOf = (here: SharedOwnArtifact, versionId: string): CanvasDefinition | undefined =>
  here.versions.find((each) => String(each.versionId) === versionId)?.definition ??
  here.synced.get(versionId);

/** Its own name, or for a Google font those of its faces among `names`. */
const namesFor = (
  enclosure: CanvasEnclosure,
  names: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  enclosure.kind === "google-font"
    ? [...new Set(names)].filter((name) => isCanvasFontNameOf(enclosure, name))
    : [enclosure.name];
