// Finds the pictures, videos and fonts that artifacts made on this computer
// show, wherever Octant has them, and keeps them with the artifact. So they go
// along to the person's other computers as they were when a version was made.
// docs/design/connect-artifact-library.md, "What an artifact shows", owns the
// rules.

import { createHash } from "node:crypto";
import {
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CANVAS_DESIGN_FONT_MAX_BYTES,
  type CanvasDefinition,
  type CanvasProvenance,
  type CanvasVersion,
  type CanvasVersionImagesRecorded,
  type VideoJobId,
} from "@octant/contracts";
import { sniffWoff2FontBytes } from "@octant/domain";
import {
  canvasEnclosures,
  canvasFontFaceName,
  isCanvasFontNameOf,
  type CanvasEnclosure,
  type CanvasFontFace,
} from "@octant/domain/canvas-enclosures";
import { libraryNameMayChange, type LibraryThing } from "@octant/domain/connect-library-enclosures";
import { sniffGeneratedImageMediaType } from "../image/generatedImageStore";
import { readCanvasDesignAssetSource, type CanvasDesignAssetPorts } from "./canvasDesignAssets";
import { isInItsOwnThread } from "./canvasEnclosedCopies";
import {
  CANVAS_SHOWN_BY,
  type CanvasEnclosedBytes,
  type CanvasEnclosedVersion,
  type CanvasEnclosureKept,
  type CanvasEnclosureStore,
} from "./canvasEnclosureStore";

export type CanvasGoogleFont = Extract<CanvasEnclosure, { readonly kind: "google-font" }>;

/** A version that was made on this computer. */
export interface CanvasMadeVersion extends CanvasEnclosedVersion {
  /** As it was made, with the thread that it was made in. */
  readonly definition: Pick<CanvasDefinition, "blocks" | "designSystem" | "provenance">;
  /** Octant's own database has it as made here, which one from before it does not. */
  readonly isLocal: boolean;
}

export interface CanvasEnclosureCollectorOptions {
  readonly store: CanvasEnclosureStore;
  readonly ports: CanvasDesignAssetPorts;
  /**
   * As it stands in a thread here, which says what may be read for it. Nothing
   * for an artifact that is open in none, and without a `version` for one that
   * the thread of its artifact does not have, or not yet.
   */
  readonly inThread: (
    canvasId: string,
    versionId: string,
  ) => { readonly version: CanvasVersion | undefined; readonly isCurrent: boolean } | undefined;
  /** The versions that one was made from, as far as this computer knows them, nearest first. */
  readonly madeFrom: (canvasId: string, versionId: string) => Iterable<string>;
  /** A thread in Plan lets nothing of its artifacts out. */
  readonly isPlan: (provenance: CanvasProvenance) => boolean;
  /** The digests that the files of a Project had when a version was made that shows them. */
  readonly recorded: (
    canvasId: string,
    versionId: string,
  ) => Promise<CanvasVersionImagesRecorded | undefined>;
  /** The faces that were downloaded to this computer. */
  readonly googleFaces: (
    font: CanvasGoogleFont,
  ) => Promise<ReadonlyArray<CanvasFontFace & { readonly bytes: Uint8Array }>>;
  /** A finished video, where the version may show it. */
  readonly video: (
    jobId: VideoJobId,
    provenance: CanvasProvenance,
  ) => (CanvasEnclosedBytes & { readonly path: string }) | undefined;
  readonly now?: () => number;
}

/** A file is taken for whole once nobody has written to it for so long. */
const WRITTEN_FOR_MS = 10_000;

/** Something that a version shows and that is not here with it, or not all of it. */
interface Lacking {
  readonly enclosure: CanvasEnclosure;
  readonly isHere: boolean;
  readonly unfitAt: bigint | undefined;
  /** What this computer had no room to keep of it. */
  readonly withoutRoom: ReadonlyArray<LibraryThing>;
}
/** A version that lacked something when it was looked at the last time. */
interface Tried extends Pick<CanvasEnclosedVersion, "canvasId" | "versionId"> {
  readonly turn: number;
  /** Whether it was in a thread by then, without which nothing is read for it. */
  readonly isInThread: boolean;
  /** What the disk had lost of the artifact by then, as the store counts it. */
  readonly lost: number | undefined;
  /** How far the store had heard what the artifact's versions show. */
  heard: number;
  /** Each by its name, as it was when that was looked for the last time. */
  readonly lacks: ReadonlyMap<string, Lacking>;
}

/** What Octant has of something that a version shows, in memory or as a file of its own. */
type Found =
  | {
      readonly name: string;
      readonly bytes: Uint8Array;
      readonly changedAt?: bigint | undefined;
      readonly isLinked?: true | undefined;
    }
  | { readonly name: string; readonly file: CanvasEnclosedBytes & { readonly path: string } };
interface Look {
  readonly found: ReadonlyArray<Found>;
  /** There is something here by its name, also what may not go, or nobody can tell just now. */
  readonly isHere: boolean;
  /** The change time of a file that is nothing a design draws, for as long as it has that. */
  readonly unfitAt?: bigint | undefined;
}

const keyOf = ({ canvasId, versionId }: Pick<CanvasEnclosedVersion, "canvasId" | "versionId">) =>
  `${canvasId}/${versionId}`;

const digestOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const isFont = (bytes: Uint8Array): boolean =>
  bytes.byteLength <= CANVAS_DESIGN_FONT_MAX_BYTES && sniffWoff2FontBytes(bytes);
const isPicture = (bytes: Uint8Array): boolean =>
  bytes.byteLength <= CANVAS_DESIGN_ASSET_MAX_BYTES &&
  sniffGeneratedImageMediaType(bytes) !== undefined;

function thingOf(found: Found): LibraryThing {
  const { name } = found;
  if (!("bytes" in found)) return { name, sha256: found.file.sha256, bytes: found.file.bytes };
  return { name, sha256: digestOf(found.bytes), bytes: found.bytes.byteLength };
}
const isIn = (things: ReadonlyArray<LibraryThing>, name: string): boolean =>
  things.some((each) => each.name === name);

export class CanvasEnclosureCollector {
  readonly #options: CanvasEnclosureCollectorOptions;
  readonly #store: CanvasEnclosureStore;
  readonly #now: () => number;
  readonly #tried = new Map<string, Tried>();
  /** Versions that show nothing but their text. */
  readonly #plain = new Set<string>();
  readonly #going = new Map<string, Promise<void>>();
  readonly #told = new Set<() => void>();
  #turn = 0;

  constructor(options: CanvasEnclosureCollectorOptions) {
    this.#options = options;
    this.#store = options.store;
    this.#now = options.now ?? Date.now;
  }

  /** Told when something that was not to be found may be there now. */
  onMore(told: () => void): void {
    this.#told.add(told);
  }

  /** A video is finished, or a font was downloaded. */
  sourcesChanged(): void {
    this.#turn += 1;
    for (const told of this.#told) told();
  }

  /** Whether looking for what it shows may bring anything. */
  isWorth(version: CanvasMadeVersion): boolean {
    return this.#due(version) !== undefined;
  }

  /** What is worth looking for of all that a version shows, or nothing where that brings nothing. */
  #due(version: CanvasMadeVersion): ReadonlyArray<CanvasEnclosure> | undefined {
    const { canvasId, definition, versionId } = version;
    const key = keyOf(version);
    if (this.#plain.has(key) || this.#store.isCollected(canvasId, versionId)) return undefined;
    if (this.isHeldBack(canvasId, versionId)) return undefined;
    const tried = this.#lastTime(version);
    if (tried !== undefined) {
      const due = this.#dueAgain(version, tried);
      return due.length === 0 ? undefined : due;
    }
    const all = canvasEnclosures(definition);
    if (all.length === 0) {
      this.#plain.add(key);
      return undefined;
    }
    // A font may have more faces than those that it has already.
    return all.filter(({ kind, name }) => kind === "google-font" || !this.#isKept(version, name));
  }

  /** Whether it has what it shows by a name, which stays as it was then whatever its file is by now. */
  #isKept({ canvasId, versionId }: CanvasMadeVersion, name: string): boolean {
    const said = this.#store.ownWord(canvasId, versionId, name);
    return said !== undefined && this.#store.has(canvasId, said.sha256);
  }

  /** What came of it then, for as long as nothing was finished, downloaded, opened or lost since. */
  #lastTime(version: CanvasMadeVersion): Tried | undefined {
    const tried = this.#tried.get(keyOf(version));
    const isSame =
      tried?.turn === this.#turn &&
      tried.lost === this.#store.lostOf(version.canvasId) &&
      tried.isInThread === this.#isInThread(version);
    return isSame ? tried : undefined;
  }

  #isInThread = ({ canvasId, versionId }: CanvasMadeVersion): boolean =>
    this.#options.inThread(canvasId, versionId)?.version !== undefined;

  /** What may be there by now of all that a version lacked the last time. */
  #dueAgain(version: CanvasMadeVersion, tried: Tried): ReadonlyArray<CanvasEnclosure> {
    const { canvasId, versionId } = version;
    const heard = this.#store.heardOf(canvasId);
    // Another computer may only just have finished a video, for one.
    const brought = tried.heard === heard ? undefined : this.#broughtAlong(version);
    const stands = this.#inItsOwn(version)?.isCurrent === true;
    const due = [...tried.lacks.values()].filter((each) => {
      const { enclosure, withoutRoom } = each;
      if (brought !== undefined && this.#cameAlong(version, each, brought).length > 0) return true;
      // Nobody tells when the disk has room again, or a file of the Project was written.
      if (withoutRoom.length > 0) {
        return withoutRoom.some((what) => this.#store.couldKeep(canvasId, what));
      }
      const isSaid = this.#store.ownWord(canvasId, versionId, enclosure.name) !== undefined;
      return stands && !isSaid && libraryNameMayChange(enclosure.name);
    });
    if (due.length === 0) tried.heard = heard;
    return due.map(({ enclosure }) => enclosure);
  }

  /** What came with it and with the versions that it was made from. */
  #broughtAlong({ canvasId, versionId }: CanvasMadeVersion) {
    const before = this.#options.madeFrom(canvasId, versionId);
    return this.#store.shownBy(canvasId, [versionId, ...before]);
  }

  /** How it stands in the thread that it was made in, for as long as it is open in that one. */
  #inItsOwn({ canvasId, definition, versionId }: CanvasMadeVersion) {
    const inThread = this.#options.inThread(canvasId, versionId);
    const open = inThread?.version?.definition;
    return open !== undefined && isInItsOwnThread(definition, open) ? inThread : undefined;
  }

  /** What was brought along of something that a version lacks, and that nothing is said of yet. */
  #cameAlong(
    version: CanvasMadeVersion,
    { enclosure, isHere }: Pick<Lacking, "enclosure" | "isHere">,
    brought: ReadonlyMap<string, CanvasEnclosedBytes>,
  ): ReadonlyArray<LibraryThing> {
    const { canvasId, isLocal, versionId } = version;
    // One that does not stand may have shown something else, and so may one that has a file of its
    // own here, whatever is the matter with that. One that is in no thread of its own was restored
    // from what came along, but after an older backup nobody can tell.
    const own = this.#inItsOwn(version);
    const isAsBefore = own === undefined ? isLocal : own.isCurrent && !isHere;
    if (!isAsBefore && libraryNameMayChange(enclosure.name)) return [];
    const names =
      enclosure.kind === "google-font"
        ? [...brought.keys()].filter((name) => isCanvasFontNameOf(enclosure, name))
        : [enclosure.name];
    return names.flatMap((name) => {
      const what = brought.get(name);
      const isSaid = this.#store.ownWord(canvasId, versionId, name) !== undefined;
      return what === undefined || isSaid ? [] : [{ name, ...what }];
    });
  }

  /** Whether the thread that it stands in here is in Plan now, so that nothing of it goes out. */
  isHeldBack(canvasId: string, versionId: string): boolean {
    const version = this.#options.inThread(canvasId, versionId)?.version;
    return version !== undefined && this.#options.isPlan(version.definition.provenance);
  }

  /** What this computer has no room to keep, each thing once, of the versions that are meant. */
  unkept(isMeant: (canvasId: string, versionId: string) => boolean): {
    readonly things: number;
    readonly bytes: number;
  } {
    const all = new Map<string, number>();
    for (const { canvasId, lacks, versionId } of this.#tried.values()) {
      const left = [...lacks.values()]
        .flatMap(({ withoutRoom }) => withoutRoom)
        .filter(({ sha256 }) => !this.#store.has(canvasId, sha256));
      // It may have been deleted here for good since.
      if (left.length === 0 || !this.#store.isMadeHere(canvasId, versionId)) continue;
      if (!isMeant(canvasId, versionId)) continue;
      for (const { bytes, sha256 } of left) all.set(`${canvasId}/${sha256}`, bytes);
    }
    return { things: all.size, bytes: [...all.values()].reduce((sum, each) => sum + each, 0) };
  }

  /** Keeps all of what it shows that is here. */
  async collect(version: CanvasMadeVersion): Promise<void> {
    const key = keyOf(version);
    const going = this.#going.get(key);
    if (going !== undefined) return await going;
    const due = this.#due(version);
    if (due === undefined) return;
    const work = this.#collect(version, due).finally(() => this.#going.delete(key));
    this.#going.set(key, work);
    await work;
  }

  /** Where this fails halfway nothing is noted, so that it is done once more. */
  async #collect(version: CanvasMadeVersion, due: ReadonlyArray<CanvasEnclosure>): Promise<void> {
    const { canvasId, versionId } = version;
    // What need not be looked for again stays as it was.
    const lacks = new Map(this.#lastTime(version)?.lacks);
    this.#store.wereMade([version]);
    // As of now, since more may come while this goes on.
    const asOf = {
      canvasId,
      versionId,
      turn: this.#turn,
      isInThread: this.#isInThread(version),
      lost: this.#store.lostOf(canvasId),
      heard: this.#store.heardOf(canvasId),
    };
    let brought: ReadonlyMap<string, CanvasEnclosedBytes> | undefined;
    const things: LibraryThing[] = [];
    for (const enclosure of due) {
      const { lacking, shown } = await this.#lookFor(
        version,
        { enclosure, unfitAt: lacks.get(enclosure.name)?.unfitAt },
        () => (brought ??= this.#broughtAlong(version)),
      );
      things.push(...shown);
      if (lacking === undefined) lacks.delete(enclosure.name);
      else lacks.set(enclosure.name, lacking);
    }
    // Should the disk lose any of it, now or later, it is worth looking for once more.
    const isAll = lacks.size === 0 && this.#store.lostOf(canvasId) === asOf.lost;
    // Nothing is said of one that was deleted here for good meanwhile.
    if (this.#store.isMadeHere(canvasId, versionId)) {
      this.#store.tell(version, things, CANVAS_SHOWN_BY.here, isAll ? { isAll } : {});
    }
    if (isAll) this.#tried.delete(keyOf(version));
    else this.#tried.set(keyOf(version), { ...asOf, lacks });
  }

  /** Keeps what is here of one thing that a version shows, and else goes by what came along. */
  async #lookFor(
    version: CanvasMadeVersion,
    { enclosure, unfitAt: wasUnfitAt }: Pick<Lacking, "enclosure" | "unfitAt">,
    brought: () => ReadonlyMap<string, CanvasEnclosedBytes>,
  ): Promise<{ readonly shown: ReadonlyArray<LibraryThing>; readonly lacking?: Lacking }> {
    const { canvasId, versionId } = version;
    const { found, isHere, unfitAt } = await this.#look(version, enclosure, wasUnfitAt);
    const kept: LibraryThing[] = [];
    const noRoom: LibraryThing[] = [];
    for (const one of found) {
      const thing = thingOf(one);
      const said = this.#store.ownWord(canvasId, versionId, thing.name);
      // What was said of it holds, so only the very same is kept once more.
      const isIts =
        said === undefined
          ? await this.#isAsMade(version, one, thing)
          : said.sha256 === thing.sha256;
      const how = isIts ? await this.#keep(version, one, thing) : "failed";
      if (how === "kept") kept.push(thing);
      if (how === "no-room") noRoom.push(thing);
    }
    const isFont = enclosure.kind === "google-font";
    const names = isFont ? found.map(({ name }) => name) : [enclosure.name];
    const left = names.filter((name) => !isIn(kept, name) && !this.#isKept(version, name));
    // Nobody knows how many faces a font has that was not downloaded to this computer.
    const mayBeMore = isFont && !isHere;
    if (left.length === 0 && !mayBeMore) return { shown: kept };
    const came = this.#cameAlong(version, { enclosure, isHere }, brought()).filter(
      ({ name }) => !isIn(kept, name),
    );
    const shown = [...kept, ...came];
    const isAllHere = left.every((name) =>
      came.some((each) => each.name === name && this.#store.has(canvasId, each.sha256)),
    );
    if (isAllHere && !mayBeMore) return { shown };
    const withoutRoom = noRoom.filter(({ name }) => !isIn(came, name));
    return { shown, lacking: { enclosure, isHere, unfitAt, withoutRoom } };
  }

  async #look(
    version: CanvasMadeVersion,
    enclosure: CanvasEnclosure,
    wasUnfitAt?: bigint,
  ): Promise<Look> {
    const open = this.#options.inThread(version.canvasId, version.versionId)?.version;
    const isInItsOwn = this.#inItsOwn(version) !== undefined;
    // The Project of another thread may have another file by the same path.
    if (open === undefined || (!isInItsOwn && libraryNameMayChange(enclosure.name))) {
      return { found: [], isHere: false };
    }
    return await this.#find(enclosure, open.definition.provenance, wasUnfitAt);
  }

  /** Reads it where Octant has it, by what the version's thread may read. */
  async #find(
    each: CanvasEnclosure,
    provenance: CanvasProvenance,
    wasUnfitAt?: bigint,
  ): Promise<Look> {
    const { googleFaces, ports, video } = this.#options;
    switch (each.kind) {
      case "google-font": {
        const found = (await googleFaces(each)).flatMap(({ bytes, ...face }) =>
          isFont(bytes) ? [{ name: canvasFontFaceName(each.family, face), bytes }] : [],
        );
        return { found, isHere: found.length > 0 };
      }
      case "video": {
        const file = video(each.jobId, provenance);
        const found = file === undefined ? [] : [{ name: each.name, file }];
        return { found, isHere: found.length > 0 };
      }
      case "font-file":
      case "picture": {
        const { name } = each;
        const source =
          each.kind === "picture"
            ? each.source
            : ({ kind: "project-file", path: each.path } as const);
        const most = CANVAS_DESIGN_ASSET_MAX_BYTES;
        const read = await readCanvasDesignAssetSource(source, provenance, ports, most, wasUnfitAt);
        if (read.status !== "read") {
          const unfitAt = read.reason === "not-an-image" ? wasUnfitAt : undefined;
          return { found: [], isHere: read.hasNoFile !== true, unfitAt };
        }
        const { bytes, changedAt, isLinked } = read;
        // Only what a design draws, so one that names some other file never sends that along.
        const mayGo =
          (each.kind === "picture" && isPicture(bytes)) ||
          (source.kind === "project-file" && isFont(bytes));
        if (mayGo) return { found: [{ name, bytes, changedAt, isLinked }], isHere: true };
        // While somebody writes it, it may become something else and keep that time.
        const isWhole = changedAt !== undefined && this.#isQuiet(changedAt);
        return { found: [], isHere: true, unfitAt: isWhole ? changedAt : undefined };
      }
    }
  }

  /** Whether nobody writes to a file any more. Where it lies the clock may be ahead of this one. */
  #isQuiet(changedAt: bigint): boolean {
    return Math.abs(this.#now() - Number(changedAt / 1_000_000n)) >= WRITTEN_FOR_MS;
  }

  /**
   * A file of the Project may have become something else after an earlier
   * version was made. For a picture of a design it was written down then which
   * one it was. Any other goes by its time, which says nothing of where a link
   * leads. The version that stands shows what there is now, once that is not
   * being written any more.
   */
  async #isAsMade(
    { canvasId, versionId }: CanvasMadeVersion,
    found: Found,
    { name, sha256 }: LibraryThing,
  ): Promise<boolean> {
    if (!libraryNameMayChange(name) || !("bytes" in found)) return true;
    // Asked only now, as the next version may have been made while the file was read.
    const inThread = this.#options.inThread(canvasId, versionId);
    if (inThread?.version === undefined) return false;
    const { isCurrent, version } = inThread;
    const { changedAt = 0n, isLinked } = found;
    const isAsOld = Number(changedAt / 1_000_000n) <= Date.parse(version.createdAt);
    if (isCurrent) return isAsOld || this.#isQuiet(changedAt);
    const were = isFont(found.bytes) ? [] : await this.#recordedOf(version, name);
    return were.length === 0 ? isAsOld && isLinked !== true : were.includes(sha256);
  }

  /** The digests of that picture when the version was made, or nothing for one that was not there. */
  async #recordedOf(
    version: CanvasVersion,
    name: string,
  ): Promise<ReadonlyArray<string | undefined>> {
    const { canvasId, definition, versionId } = version;
    const record = await this.#options.recorded(String(canvasId), String(versionId));
    return (record?.images ?? []).flatMap((image) => {
      const isIts = definition.blocks.some(
        (block) =>
          block.kind === "design" &&
          block.blockId === image.blockId &&
          block.assets?.some(
            ({ assetId, source }) =>
              assetId === image.assetId &&
              source.kind === "project-file" &&
              name === `project-file:${source.path}`,
          ),
      );
      return isIts ? [image.status === "recorded" ? image.sha256 : undefined] : [];
    });
  }

  async #keep(
    { canvasId, versionId }: CanvasMadeVersion,
    found: Found,
    thing: LibraryThing,
  ): Promise<CanvasEnclosureKept> {
    // It may have been deleted here for good while that was read.
    if (!this.#store.isMadeHere(canvasId, versionId)) return "failed";
    if (!("bytes" in found)) return await this.#store.keepFile(canvasId, found.file.path, thing);
    if (this.#store.keepBytes(canvasId, found.bytes) !== undefined) return "kept";
    // Where there is room for it the disk did not take it.
    return this.#store.couldKeep(canvasId, thing) ? "failed" : "no-room";
  }

  /**
   * Tells of one version after another how much there is of what it shows and
   * none before it did.
   */
  measure(): (canvasId: string, versionId: string) => Promise<number> {
    const seen = new Set<string>();
    return async (canvasId, versionId) => {
      const version = this.#options.inThread(canvasId, versionId)?.version;
      if (version === undefined) return 0;
      let bytes = 0;
      for (const each of canvasEnclosures(version.definition)) {
        const key = `${canvasId}/${each.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        for (const one of (await this.#find(each, version.definition.provenance)).found) {
          bytes += "bytes" in one ? one.bytes.byteLength : one.file.bytes;
        }
      }
      return bytes;
    };
  }
}
