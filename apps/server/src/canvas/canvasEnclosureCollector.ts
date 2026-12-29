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
import {
  CANVAS_SHOWN_BY,
  type CanvasEnclosedBytes,
  type CanvasEnclosedVersion,
  type CanvasEnclosureStore,
} from "./canvasEnclosureStore";

export type CanvasGoogleFont = Extract<CanvasEnclosure, { readonly kind: "google-font" }>;

/** A version that was made on this computer. */
export interface CanvasMadeVersion extends CanvasEnclosedVersion {
  readonly definition: Pick<CanvasDefinition, "blocks" | "designSystem">;
  /** No later one of the artifact is known here. */
  readonly isNewest: boolean;
}

export interface CanvasEnclosureCollectorOptions {
  readonly store: CanvasEnclosureStore;
  readonly ports: CanvasDesignAssetPorts;
  /** As it stands in a thread here, which says what may be read for it. */
  readonly inThread: (
    canvasId: string,
    versionId: string,
  ) => { readonly version: CanvasVersion; readonly isCurrent: boolean } | undefined;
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

/** Something that a version shows and that is not kept with it yet. */
interface Lacking {
  readonly enclosure: CanvasEnclosure;
  /** There is something here by its name. */
  readonly isHere: boolean;
  /** What this computer had no room to keep of it. */
  readonly withoutRoom: ReadonlyArray<LibraryThing>;
}
/** A version that lacked something when that was looked for the last time. */
interface Tried extends Pick<CanvasEnclosedVersion, "canvasId" | "versionId"> {
  readonly turn: number;
  /** How far the store had heard what the artifact's versions show. */
  heard: number;
  readonly lacks: ReadonlyArray<Lacking>;
}

/** What Octant has of something that a version shows, in memory or as a file of its own. */
type Found =
  | { readonly name: string; readonly bytes: Uint8Array; readonly changedAt?: bigint | undefined }
  | { readonly name: string; readonly file: CanvasEnclosedBytes & { readonly path: string } };

const keyOf = ({ canvasId, versionId }: Pick<CanvasEnclosedVersion, "canvasId" | "versionId">) =>
  `${canvasId}/${versionId}`;

const digestOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const isFont = (bytes: Uint8Array): boolean =>
  bytes.byteLength <= CANVAS_DESIGN_FONT_MAX_BYTES && sniffWoff2FontBytes(bytes);
const isPicture = (bytes: Uint8Array): boolean =>
  bytes.byteLength <= CANVAS_DESIGN_ASSET_MAX_BYTES &&
  sniffGeneratedImageMediaType(bytes) !== undefined;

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
    const { canvasId, definition, versionId } = version;
    const key = keyOf(version);
    if (this.#plain.has(key) || !this.#mayFindMore(version)) return false;
    if (this.#store.isCollected(canvasId, versionId)) return false;
    if (canvasEnclosures(definition).length === 0) {
      this.#plain.add(key);
      return false;
    }
    return !this.isHeldBack(canvasId, versionId);
  }

  /**
   * Whether there may be more to find than the last time: here, or because a
   * version that it was made from has brought along some of what was missing.
   * Another computer may only just have finished a video, for one.
   */
  #mayFindMore(version: CanvasMadeVersion): boolean {
    const { canvasId, versionId } = version;
    const tried = this.#tried.get(keyOf(version));
    if (tried?.turn !== this.#turn) return true;
    // Nobody tells when the disk has room again, or a file of the Project was written.
    const stands = this.#options.inThread(canvasId, versionId)?.isCurrent === true;
    const mayBeHere = ({ enclosure, withoutRoom }: Lacking) =>
      withoutRoom.length > 0
        ? withoutRoom.some((what) => this.#store.couldKeep(canvasId, what))
        : stands && libraryNameMayChange(enclosure.name);
    if (tried.lacks.some(mayBeHere)) return true;
    const heard = this.#store.heardOf(canvasId);
    if (tried.heard === heard) return false;
    const before = this.#broughtAlong(version);
    const isCurrent = this.#isCurrent(version);
    if (tried.lacks.some((each) => cameAlong(each, before, isCurrent).length > 0)) return true;
    tried.heard = heard;
    return false;
  }

  #isCurrent({ canvasId, isNewest, versionId }: CanvasMadeVersion): boolean {
    return this.#options.inThread(canvasId, versionId)?.isCurrent ?? isNewest;
  }

  /** What came with it and with the versions that it was made from. */
  #broughtAlong({ canvasId, versionId }: CanvasMadeVersion) {
    const before = this.#options.madeFrom(canvasId, versionId);
    return this.#store.shownBy(canvasId, [versionId, ...before]);
  }

  /** Whether the thread that it stands in here is in Plan now, so that nothing of it goes out. */
  isHeldBack(canvasId: string, versionId: string): boolean {
    const found = this.#options.inThread(canvasId, versionId);
    return found !== undefined && this.#options.isPlan(found.version.definition.provenance);
  }

  /** What this computer has no room to keep, each thing once, of the versions that are meant. */
  unkept(isMeant: (canvasId: string, versionId: string) => boolean): {
    readonly things: number;
    readonly bytes: number;
  } {
    const all = new Map<string, number>();
    for (const { canvasId, lacks, versionId } of this.#tried.values()) {
      const left = lacks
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
    if (!this.isWorth(version)) return;
    const work = this.#collect(version).finally(() => this.#going.delete(key));
    this.#going.set(key, work);
    await work;
  }

  async #collect(version: CanvasMadeVersion): Promise<void> {
    const { canvasId, definition, versionId } = version;
    const key = keyOf(version);
    const tried = this.#tried.get(key);
    // What it has already stays as it was then, whatever its file is by now.
    const wanted =
      tried?.turn === this.#turn
        ? tried.lacks.map(({ enclosure }) => enclosure)
        : canvasEnclosures(definition);
    // As of now, since more may come while this goes on.
    const asOf = { canvasId, versionId, turn: this.#turn, heard: this.#store.heardOf(canvasId) };
    this.#tried.set(key, { ...asOf, lacks: [] });
    this.#store.wereMade([version]);
    const inThread = this.#options.inThread(canvasId, versionId);
    const isCurrent = this.#isCurrent(version);
    const things: LibraryThing[] = [];
    const lacks: Lacking[] = [];
    let before: ReadonlyMap<string, CanvasEnclosedBytes> | undefined;
    for (const enclosure of wanted) {
      const asMade: Found[] = [];
      let isHere = false;
      if (inThread !== undefined) {
        const found = await this.#find(enclosure, inThread.version.definition.provenance);
        isHere = found.length > 0;
        for (const one of found) if (await this.#isAsMade(one, inThread)) asMade.push(one);
      }
      const { kept, withoutRoom } = await this.#keep(canvasId, asMade);
      let came: ReadonlyArray<LibraryThing> = [];
      if (kept.length === 0) {
        before ??= this.#broughtAlong(version);
        came = cameAlong({ enclosure, isHere }, before, isCurrent);
      }
      things.push(...kept, ...came);
      const left = withoutRoom.filter(({ name }) => !came.some((each) => each.name === name));
      if (left.length > 0 || kept.length + came.length === 0) {
        lacks.push({ enclosure, isHere, withoutRoom: left });
      }
    }
    const isAll = lacks.length === 0;
    this.#store.tell(version, things, CANVAS_SHOWN_BY.here, isAll ? { isAll } : {});
    // Should the disk lose any of it, it is worth looking for once more.
    if (isAll) this.#tried.delete(key);
    else this.#tried.set(key, { ...asOf, lacks });
  }

  /** Reads it where Octant has it, by what the version's thread may read. */
  async #find(each: CanvasEnclosure, provenance: CanvasProvenance): Promise<ReadonlyArray<Found>> {
    const { googleFaces, ports, video } = this.#options;
    switch (each.kind) {
      case "google-font":
        return (await googleFaces(each)).flatMap(({ bytes, ...face }) =>
          isFont(bytes) ? [{ name: canvasFontFaceName(each.family, face), bytes }] : [],
        );
      case "video": {
        const file = video(each.jobId, provenance);
        return file === undefined ? [] : [{ name: each.name, file }];
      }
      case "font-file":
      case "picture": {
        const { name } = each;
        const source =
          each.kind === "picture"
            ? each.source
            : ({ kind: "project-file", path: each.path } as const);
        const most = CANVAS_DESIGN_ASSET_MAX_BYTES;
        const read = await readCanvasDesignAssetSource(source, provenance, ports, most);
        if (read.status !== "read") return [];
        const { bytes, changedAt } = read;
        // Only what a design draws, so one that names some other file never sends that along.
        const mayGo =
          (each.kind === "picture" && isPicture(bytes)) ||
          (source.kind === "project-file" && isFont(bytes));
        return mayGo ? [{ name, bytes, changedAt }] : [];
      }
    }
  }

  /**
   * A file of the Project may have become something else after an earlier
   * version was made. The one that stands shows what there is now, once that
   * is not being written any more.
   */
  async #isAsMade(
    found: Found,
    { isCurrent, version }: { readonly version: CanvasVersion; readonly isCurrent: boolean },
  ): Promise<boolean> {
    if (!libraryNameMayChange(found.name) || !("bytes" in found)) return true;
    const { bytes, name } = found;
    const changedAt = Number((found.changedAt ?? 0n) / 1_000_000n);
    if (changedAt <= Date.parse(version.createdAt)) return true;
    // Where the file lies the clock may be ahead of this one.
    if (isCurrent) return Math.abs(this.#now() - changedAt) >= WRITTEN_FOR_MS;
    const { canvasId, definition, versionId } = version;
    const record = await this.#options.recorded(String(canvasId), String(versionId));
    const sha256 = digestOf(bytes);
    return (record?.images ?? []).some((image) => {
      if (image.status !== "recorded" || image.sha256 !== sha256) return false;
      const blocks = definition.blocks.filter(({ blockId }) => blockId === image.blockId);
      return blocks.some(
        (block) =>
          block.kind === "design" &&
          block.assets?.some(
            ({ assetId, source }) =>
              assetId === image.assetId &&
              source.kind === "project-file" &&
              name === `project-file:${source.path}`,
          ),
      );
    });
  }

  async #keep(
    canvasId: string,
    found: ReadonlyArray<Found>,
  ): Promise<{
    readonly kept: ReadonlyArray<LibraryThing>;
    readonly withoutRoom: ReadonlyArray<LibraryThing>;
  }> {
    const kept: LibraryThing[] = [];
    const withoutRoom: LibraryThing[] = [];
    for (const one of found) {
      const { name } = one;
      const what = await this.#keepOne(canvasId, one);
      if (what !== undefined) {
        kept.push({ name, ...what });
        continue;
      }
      const { bytes, sha256 } =
        "bytes" in one ? { sha256: digestOf(one.bytes), bytes: one.bytes.byteLength } : one.file;
      const thing = { name, sha256, bytes };
      // Where there is room for it the disk did not take it, or it is not what it was said to be.
      if (!this.#store.couldKeep(canvasId, thing)) withoutRoom.push(thing);
    }
    return { kept, withoutRoom };
  }

  async #keepOne(canvasId: string, found: Found): Promise<CanvasEnclosedBytes | undefined> {
    if ("bytes" in found) return this.#store.keepBytes(canvasId, found.bytes);
    const { path, ...what } = found.file;
    return (await this.#store.keepFile(canvasId, path, what)) ? what : undefined;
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
        for (const one of await this.#find(each, version.definition.provenance)) {
          bytes += "bytes" in one ? one.bytes.byteLength : one.file.bytes;
        }
      }
      return bytes;
    };
  }
}

/** What it is in the versions that this one was made from, which brought it along. */
function cameAlong(
  { enclosure, isHere }: Pick<Lacking, "enclosure" | "isHere">,
  before: ReadonlyMap<string, CanvasEnclosedBytes>,
  isCurrent: boolean,
): ReadonlyArray<LibraryThing> {
  const names =
    enclosure.kind === "google-font"
      ? [...before.keys()].filter((name) => isCanvasFontNameOf(enclosure, name))
      : [enclosure.name];
  return names.flatMap((name) => {
    const what = before.get(name);
    // An earlier version of this computer's own may have shown something else, and one whose
    // file is here shows that.
    const isUnsure = (!isCurrent || isHere) && libraryNameMayChange(name);
    return what === undefined || isUnsure ? [] : [{ name, ...what }];
  });
}
