import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CANVAS_DESIGN_ASSETS_MAX_BYTES,
  CANVAS_DESIGN_FONT_MAX_BYTES,
  type CanvasDesignAssetMarks,
  type CanvasDesignAssetResolution,
  type CanvasDesignAssetUnavailableReason,
  type BrowserCaptureId,
  type CanvasDefinition,
  type CanvasDesignAsset,
  type CanvasDesignBlock,
  type CanvasId,
  type CanvasProvenance,
  type CanvasVersionId,
  type CanvasVersionImageDigest,
  type ImageArtifactId,
} from "@octant/contracts";
import { createHash } from "node:crypto";
import { CANVAS_SHARE_IMAGES_MAX_BYTES } from "@octant/contracts/canvas-share";
import {
  canonicalizeWorkRelativePath,
  canvasShareImageKey,
  canvasShareImageSources,
  sniffWoff2FontBytes,
  WorkConfinementRejected,
  type CanvasShareResolvedImage,
  type CanvasShareResolvedImages,
  type CanvasShareSlideStillSource,
} from "@octant/domain";
import { sniffGeneratedImageMediaType } from "../image/generatedImageStore";
import { isProtectedSecretPath } from "../process/secretGuard";
import { readConfinedWorkFile } from "../folder/workConfinedRead";
import type { WorkFilesystemPort } from "../folder/workFilesystemPort";
import { joinWorkPath, resolveContainedWorkPath } from "../folder/workPathConfinement";

/**
 * What one source read produced: the bytes, or why there are none. A port
 * never throws for an expected refusal; it answers with one of these.
 * `changedAt` is the file's change time (`ctimeNs`), reported by Project file
 * reads so version digest recording refuses a file altered after commit.
 */
export type CanvasDesignAssetRead =
  | {
      readonly status: "read";
      readonly bytes: Uint8Array;
      readonly changedAt?: bigint;
    }
  | {
      readonly status: "unavailable";
      /**
       * `not-an-image` is a capture the port knows is a video without reading
       * its bytes: a recording is drawn as a placeholder that says so.
       */
      readonly reason: "missing" | "refused" | "too-large" | "not-an-image";
    };

/**
 * The host reads a design's assets through. Each port re-derives authority
 * from durable host state on every call, from the Canvas version's own
 * provenance, and refuses rather than guesses: a host that cannot name a
 * thread's folder, or the Project an image was made in, reads nothing.
 */
export interface CanvasDesignAssetPorts {
  /**
   * A completed generated image, only when it was made in a thread of
   * `projectId`, or, for a Canvas owned by its thread (`projectId` null), in
   * `threadId` itself.
   */
  readonly generatedImage: (input: {
    readonly imageId: ImageArtifactId;
    readonly projectId: string | null;
    readonly threadId: string;
    readonly maximumBytes: number;
  }) => Promise<CanvasDesignAssetRead>;
  /**
   * A screenshot the Browser kept for `threadId` itself. Never called for
   * Chat, and never answers another thread's capture: a capture belongs to the
   * thread that took it, whatever Project the Canvas is in.
   */
  readonly browserCapture: (input: {
    readonly captureId: BrowserCaptureId;
    readonly threadId: string;
    readonly maximumBytes: number;
  }) => Promise<CanvasDesignAssetRead>;
  /**
   * A file under the folder a folder thread is bound to, or the checkout a Code
   * thread is bound to. Never called for Chat.
   */
  readonly projectFile: (input: {
    readonly mode: FolderBoundRoute;
    readonly projectId: string;
    readonly threadId: string;
    readonly path: string;
    readonly maximumBytes: number;
  }) => Promise<CanvasDesignAssetRead>;
  /**
   * A copy kept with `projectId` when an image block was written, checked
   * against its digest and size. Never called for Chat. A host that keeps no
   * copies leaves it out, and every kept image reads as refused.
   */
  readonly keptImage?: (input: {
    readonly projectId: string;
    readonly sha256: string;
    readonly byteLength: number;
    readonly maximumBytes: number;
  }) => Promise<CanvasDesignAssetRead>;
}

/**
 * Read one declared image under the authority of the Canvas version that
 * declares it: a generated image of its Project or its own thread, a capture
 * its own thread kept (never in Chat), or a file under the bound folder
 * (never in Chat, whose Project has no folder).
 */
async function readCanvasDesignAssetSource(
  source: CanvasDesignAsset["source"],
  provenance: Pick<CanvasProvenance, "mode" | "projectId" | "threadId">,
  ports: CanvasDesignAssetPorts,
  maximumBytes: number,
): Promise<CanvasDesignAssetRead> {
  if (source.kind === "generated-image") {
    return ports.generatedImage({
      imageId: source.imageId,
      projectId: provenance.projectId === null ? null : String(provenance.projectId),
      threadId: String(provenance.threadId),
      maximumBytes,
    });
  }
  if (source.kind === "browser-capture") {
    // Chat keeps no captures for a design: the Browser is a Work and Code tool.
    return provenance.mode === THREAD_ROUTE.text
      ? { status: "unavailable", reason: "refused" }
      : ports.browserCapture({
          captureId: source.captureId,
          threadId: String(provenance.threadId),
          maximumBytes,
        });
  }
  if (provenance.mode === THREAD_ROUTE.text || provenance.projectId === null) {
    // A memory Project is virtual: it has no folder for a path to name, and so
    // nothing was ever kept from one.
    return { status: "unavailable", reason: "refused" };
  }
  if (source.kind === "kept-image") {
    if (ports.keptImage === undefined) return { status: "unavailable", reason: "refused" };
    return ports.keptImage({
      projectId: String(provenance.projectId),
      sha256: source.sha256,
      byteLength: source.byteLength,
      maximumBytes,
    });
  }
  return ports.projectFile({
    mode: provenance.mode,
    projectId: String(provenance.projectId),
    threadId: String(provenance.threadId),
    path: source.path,
    maximumBytes,
  });
}

/**
 * Resolve every asset a design declares, under the authority of the Canvas
 * version that holds it.
 *
 * Nothing is cached: a reader asks again each time it draws the design, and
 * each ask runs the same authority checks, so a grant revoked a moment ago is
 * refused now. Assets resolve in declaration order and share one budget, so
 * the response stays bounded however many images are declared.
 *
 * Only raster images are admitted, read from the bytes rather than the name.
 * SVG is refused although a browser draws it inert in an image context: an
 * SVG file is markup, which content sniffing cannot tell apart from any other
 * XML or HTML text, and a design that wants vector art can already write it
 * inline, where the markup policy reads it.
 */
/**
 * Version context handed to the host's design-asset resolver so superseded
 * versions (and preview miniatures, even on the newest version) compare
 * Project image files against recorded SHA-256 digests.
 */
export interface CanvasDesignAssetVersionContext {
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly marks?: CanvasDesignAssetMarks;
  /**
   * Older clients omit `marks` and cannot decode `changed` or `mark`; downgrade
   * `changed` to `missing` and omit `mark` for them.
   */
  readonly legacyClient?: boolean;
}

export interface ResolveCanvasDesignAssetsOptions {
  /**
   * `live` (default): draw Project files as they stand now.
   * `compare`: compare Project files against `recorded` digests, withholding
   * changed files as `changed` (or `missing` for legacy clients) and marking
   * unrecorded versions with `mark: "unrecorded"`.
   */
  readonly mode?: "live" | "compare";
  /** Recorded digests for this block's Project images, keyed by `assetId`. */
  readonly recorded?: ReadonlyMap<string, CanvasVersionImageDigest>;
  /** Whether the caller decodes `changed` and `mark: "unrecorded"`. Defaults to `true`. */
  readonly clientSupportsMarks?: boolean;
}

export async function resolveCanvasDesignAssets(
  block: Pick<CanvasDesignBlock, "assets">,
  provenance: Pick<CanvasProvenance, "mode" | "projectId" | "threadId">,
  ports: CanvasDesignAssetPorts,
  options?: ResolveCanvasDesignAssetsOptions,
): Promise<ReadonlyArray<CanvasDesignAssetResolution>> {
  const resolutions: CanvasDesignAssetResolution[] = [];
  const compare = options?.mode === "compare";
  const clientSupportsMarks = options?.clientSupportsMarks ?? true;
  let spent = 0;
  for (const asset of block.assets ?? []) {
    const unavailable = (reason: CanvasDesignAssetUnavailableReason) => {
      resolutions.push({ assetId: asset.assetId, status: "unavailable", reason });
    };
    const remaining = CANVAS_DESIGN_ASSETS_MAX_BYTES - spent;
    const maximumBytes = Math.min(CANVAS_DESIGN_ASSET_MAX_BYTES, remaining);
    const read = await readCanvasDesignAssetSource(asset.source, provenance, ports, maximumBytes);
    if (read.status === "unavailable") {
      // Past the design's remaining budget but within the image's own is the
      // design's fault, not the image's.
      unavailable(
        read.reason === "too-large" && maximumBytes < CANVAS_DESIGN_ASSET_MAX_BYTES
          ? "design-budget"
          : read.reason,
      );
      continue;
    }
    if (read.bytes.byteLength > maximumBytes) {
      unavailable(maximumBytes < CANVAS_DESIGN_ASSET_MAX_BYTES ? "design-budget" : "too-large");
      continue;
    }
    const imageMediaType = sniffGeneratedImageMediaType(read.bytes);
    const fontMediaType =
      imageMediaType === undefined &&
      asset.source.kind === "project-file" &&
      read.bytes.byteLength <= CANVAS_DESIGN_FONT_MAX_BYTES &&
      sniffWoff2FontBytes(read.bytes)
        ? ("font/woff2" as const)
        : undefined;
    const mediaType = imageMediaType ?? fontMediaType;
    if (mediaType === undefined) {
      unavailable("not-an-image");
      continue;
    }
    if (compare && asset.source.kind === "project-file") {
      if (options?.recorded !== undefined) {
        const expected = options.recorded.get(String(asset.assetId));
        const actualSha256 = createHash("sha256").update(read.bytes).digest("hex");
        if (expected?.status !== "recorded" || expected.sha256 !== actualSha256) {
          unavailable(clientSupportsMarks ? "changed" : "missing");
          continue;
        }
      } else {
        spent += read.bytes.byteLength;
        resolutions.push({
          assetId: asset.assetId,
          status: "resolved",
          mediaType,
          data: Buffer.from(read.bytes).toString("base64"),
          ...(clientSupportsMarks ? { mark: "unrecorded" as const } : {}),
        });
        continue;
      }
    }
    spent += read.bytes.byteLength;
    resolutions.push({
      assetId: asset.assetId,
      status: "resolved",
      mediaType,
      data: Buffer.from(read.bytes).toString("base64"),
    });
  }
  return resolutions;
}

/**
 * The images a share of this version carries: every image the document
 * displays, resolved under the version's own provenance exactly as a
 * reader's draw resolves it, and sniffed as raster images (maintainer
 * decision, 2026-11-22). An image that does not resolve, is not a raster
 * image, or would pass the share's budget is left out; its block then reads
 * as its description, or its frame draws a placeholder, in the share.
 */
export async function resolveCanvasShareImages(
  definition: Pick<CanvasDefinition, "blocks" | "provenance">,
  ports: CanvasDesignAssetPorts,
  drawStills?: CanvasShareStillDrawer,
): Promise<CanvasShareResolvedImages> {
  const resolved = new Map<string, CanvasShareResolvedImage>();
  let spent = 0;
  const keep = (key: string, bytes: Uint8Array): boolean => {
    const mediaType = sniffGeneratedImageMediaType(bytes);
    if (mediaType === undefined || bytes.byteLength > CANVAS_SHARE_IMAGES_MAX_BYTES - spent) {
      return false;
    }
    spent += bytes.byteLength;
    resolved.set(key, {
      mediaType,
      data: Buffer.from(bytes).toString("base64"),
      byteLength: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    return true;
  };
  const stills: CanvasShareSlideStillSource[] = [];
  for (const source of canvasShareImageSources(definition)) {
    // A slide's still is drawn, not read: it is taken below, after every
    // image a block shows has had its share of the budget.
    if (source.kind === "slide-still") {
      stills.push(source);
      continue;
    }
    const remaining = CANVAS_SHARE_IMAGES_MAX_BYTES - spent;
    if (remaining <= 0) break;
    const read = await readCanvasDesignAssetSource(
      source,
      definition.provenance,
      ports,
      Math.min(CANVAS_DESIGN_ASSET_MAX_BYTES, remaining),
    );
    if (read.status !== "read") continue;
    keep(canvasShareImageKey(source), read.bytes);
  }
  if (stills.length === 0 || drawStills === undefined || spent >= CANVAS_SHARE_IMAGES_MAX_BYTES) {
    return resolved;
  }
  // A still the host cannot draw, or one past the budget, leaves its slide
  // without one; the share is still made.
  let drawn: ReadonlyMap<string, Uint8Array>;
  try {
    drawn = await drawStills(stills);
  } catch {
    return resolved;
  }
  for (const source of stills) {
    const key = canvasShareImageKey(source);
    const bytes = drawn.get(key);
    if (bytes !== undefined && bytes.byteLength <= CANVAS_DESIGN_ASSET_MAX_BYTES) keep(key, bytes);
  }
  return resolved;
}

/**
 * Draws the stills of a version's slides that run script, as PNG bytes by
 * the key `canvasShareImageKey` gives each, for a share of that version. The
 * host draws them as it draws a deck's PNG export: in its own browser, with
 * no route out, from the slides' running pages.
 */
export type CanvasShareStillDrawer = (
  stills: ReadonlyArray<CanvasShareSlideStillSource>,
) => Promise<ReadonlyMap<string, Uint8Array>>;

/**
 * Read one file under a bound folder through the Work confinement sequence:
 * the path is canonicalized (no absolute path, `..`, or backslash), resolved
 * with symlinks followed only while they stay inside the root, and read from
 * one handle that must be the object that resolution saw, capped at
 * `maximumBytes`.
 */
export async function readCanvasDesignAssetFile(input: {
  readonly filesystem: WorkFilesystemPort;
  readonly root: string;
  readonly path: string;
  readonly maximumBytes: number;
  readonly pathRefused?: (absolutePath: string) => boolean;
}): Promise<CanvasDesignAssetRead> {
  const prepared = await prepareCanvasDesignAssetFile({
    ...input,
    pathRefused: input.pathRefused ?? isProtectedSecretPath,
  });
  if (prepared.status === "unavailable") return prepared;
  const bytes = await prepared.read();
  return bytes === undefined
    ? { status: "unavailable", reason: "refused" }
    : {
        status: "read",
        bytes,
        ...(prepared.changedAt === undefined ? {} : { changedAt: prepared.changedAt }),
      };
}

export async function prepareCanvasDesignAssetFile(input: {
  readonly filesystem: WorkFilesystemPort;
  readonly root: string;
  readonly path: string;
  readonly maximumBytes: number;
  readonly pathRefused?: (absolutePath: string) => boolean;
}): Promise<
  | Extract<CanvasDesignAssetRead, { status: "unavailable" }>
  | {
      readonly status: "ready";
      readonly size: number;
      readonly changedAt?: bigint;
      readonly read: () => Promise<Uint8Array | undefined>;
    }
> {
  let relative: string;
  try {
    relative = canonicalizeWorkRelativePath(input.path);
  } catch (error) {
    if (error instanceof WorkConfinementRejected) {
      return { status: "unavailable", reason: "refused" };
    }
    throw error;
  }
  let canonicalRoot: string;
  try {
    canonicalRoot = await input.filesystem.realpath(input.root);
  } catch {
    return { status: "unavailable", reason: "missing" };
  }
  const candidate = joinWorkPath(canonicalRoot, relative);
  // Track the latest change time across symlink components and the resolved
  // file so retargeting a symlink to an older file after a Canvas version
  // commits still reads as changed after commit, without treating an unrelated
  // sibling file added to an ordinary parent directory as a change to this image.
  let latestChangedAt: bigint | undefined;
  let currentSegmentPath = canonicalRoot;
  for (const segment of relative.split("/")) {
    currentSegmentPath = joinWorkPath(currentSegmentPath, segment);
    try {
      const segmentStat = await input.filesystem.lstat(currentSegmentPath);
      if (
        segmentStat.isSymbolicLink &&
        segmentStat.changedAt !== undefined &&
        (latestChangedAt === undefined || segmentStat.changedAt > latestChangedAt)
      ) {
        latestChangedAt = segmentStat.changedAt;
      }
    } catch {
      return { status: "unavailable", reason: "missing" };
    }
  }
  const resolved = await resolveContainedWorkPath(input.filesystem, canonicalRoot, candidate);
  if (resolved === undefined || !resolved.stat.isFile) {
    return { status: "unavailable", reason: "refused" };
  }
  if (
    resolved.stat.changedAt !== undefined &&
    (latestChangedAt === undefined || resolved.stat.changedAt > latestChangedAt)
  ) {
    latestChangedAt = resolved.stat.changedAt;
  }
  const pathRefused = (canonical: string) =>
    input.pathRefused?.(candidate) === true || input.pathRefused?.(canonical) === true;
  if (pathRefused(resolved.canonical)) return { status: "unavailable", reason: "refused" };
  if (resolved.stat.size > input.maximumBytes) {
    return { status: "unavailable", reason: "too-large" };
  }
  return {
    status: "ready",
    size: resolved.stat.size,
    ...(latestChangedAt === undefined ? {} : { changedAt: latestChangedAt }),
    read: async () => {
      if ((await input.filesystem.realpath(input.root).catch(() => undefined)) !== canonicalRoot)
        return undefined;
      const current = await resolveContainedWorkPath(input.filesystem, canonicalRoot, candidate);
      if (current?.canonical !== resolved.canonical || pathRefused(current.canonical))
        return undefined;
      return readConfinedWorkFile({
        filesystem: input.filesystem,
        canonicalPath: resolved.canonical,
        expected: resolved.stat,
        maximumBytes: resolved.stat.size,
        ...(resolved.stat.changedAt === undefined
          ? {}
          : { unchangedSince: resolved.stat.changedAt }),
      });
    },
  };
}
