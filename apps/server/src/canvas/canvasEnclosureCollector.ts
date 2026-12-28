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
}

/** What could not be found of a version. */
interface Tried {
  readonly turn: number;
  /** How far the store had heard what the artifact's versions show. */
  heard: number;
  readonly lacks: ReadonlyArray<CanvasEnclosure>;
}

/** What Octant has of something that a version shows, in memory or as a file of its own. */
type Found =
  | { readonly name: string; readonly bytes: Uint8Array; readonly changedAt?: bigint | undefined }
  | { readonly name: string; readonly file: CanvasEnclosedBytes & { readonly path: string } };

const keyOf = ({ canvasId, versionId }: Pick<CanvasEnclosedVersion, "canvasId" | "versionId">) =>
  `${canvasId}/${versionId}`;

const isFont = (bytes: Uint8Array): boolean =>
  bytes.byteLength <= CANVAS_DESIGN_FONT_MAX_BYTES && sniffWoff2FontBytes(bytes);
const isPicture = (bytes: Uint8Array): boolean =>
  bytes.byteLength <= CANVAS_DESIGN_ASSET_MAX_BYTES &&
  sniffGeneratedImageMediaType(bytes) !== undefined;

export class CanvasEnclosureCollector {
  readonly #options: CanvasEnclosureCollectorOptions;
  readonly #store: CanvasEnclosureStore;
  /** Versions that something could not be found of. */
  readonly #tried = new Map<string, Tried>();
  /** Versions that show nothing but their text. */
  readonly #plain = new Set<string>();
  readonly #going = new Map<string, Promise<void>>();
  readonly #told = new Set<() => void>();
  #turn = 0;

  constructor(options: CanvasEnclosureCollectorOptions) {
    this.#options = options;
    this.#store = options.store;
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
    const tried = this.#tried.get(keyOf(version));
    if (tried?.turn !== this.#turn) return true;
    const heard = this.#store.heardOf(version.canvasId);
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
    // As of now, since more may come while this goes on.
    const asOf = { turn: this.#turn, heard: this.#store.heardOf(canvasId) };
    this.#tried.set(key, { ...asOf, lacks: [] });
    this.#store.wereMade([version]);
    const inThread = this.#options.inThread(canvasId, versionId);
    const isCurrent = this.#isCurrent(version);
    const things: LibraryThing[] = [];
    const lacks: CanvasEnclosure[] = [];
    let before: ReadonlyMap<string, CanvasEnclosedBytes> | undefined;
    for (const each of canvasEnclosures(definition)) {
      let of: ReadonlyArray<LibraryThing> = [];
      if (inThread !== undefined) {
        const found = await this.#find(each, inThread.version.definition.provenance);
        const asMade: Found[] = [];
        for (const one of found) {
          if (isCurrent || (await this.#isAsMade(one, inThread.version))) asMade.push(one);
        }
        of = await this.#keep(canvasId, asMade);
      }
      if (of.length === 0) {
        before ??= this.#broughtAlong(version);
        of = cameAlong(each, before, isCurrent);
      }
      if (of.length === 0) lacks.push(each);
      things.push(...of);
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

  /** A file of the Project may have become something else after an earlier version was made. */
  async #isAsMade(found: Found, version: CanvasVersion): Promise<boolean> {
    if (!libraryNameMayChange(found.name) || !("bytes" in found)) return true;
    const { bytes, changedAt, name } = found;
    const madeAt = BigInt(Date.parse(version.createdAt));
    if (changedAt === undefined || changedAt / 1_000_000n <= madeAt) return true;
    const { canvasId, definition, versionId } = version;
    const record = await this.#options.recorded(String(canvasId), String(versionId));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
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

  async #keep(canvasId: string, found: ReadonlyArray<Found>): Promise<ReadonlyArray<LibraryThing>> {
    const things: LibraryThing[] = [];
    for (const one of found) {
      if ("bytes" in one) {
        const kept = this.#store.keepBytes(canvasId, one.bytes);
        if (kept !== undefined) things.push({ name: one.name, ...kept });
        continue;
      }
      const { path, ...what } = one.file;
      if (await this.#store.keepFile(canvasId, path, what))
        things.push({ name: one.name, ...what });
    }
    return things;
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
  each: CanvasEnclosure,
  before: ReadonlyMap<string, CanvasEnclosedBytes>,
  isCurrent: boolean,
): ReadonlyArray<LibraryThing> {
  const names =
    each.kind === "google-font"
      ? [...before.keys()].filter((name) => isCanvasFontNameOf(each, name))
      : [each.name];
  return names.flatMap((name) => {
    const what = before.get(name);
    // An earlier version of this computer's own may have shown something else.
    const isUnsure = !isCurrent && libraryNameMayChange(name);
    return what === undefined || isUnsure ? [] : [{ name, ...what }];
  });
}
