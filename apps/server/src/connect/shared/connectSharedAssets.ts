// What a shared artifact shows (pictures, videos, and fonts): fetched in
// pieces when opened, checked against the book's digests, opened with each
// thing's own key, and handed to the ordinary Canvas renderers through
// `CanvasEnclosedCopies`. Nothing touches this computer's own files or
// network. docs/design/connect-shared-artifacts.md, "The files" and "What a
// computer keeps", owns the rules.

import { createHash } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CANVAS_SCHEMA_VERSION,
  canvasImageBlockAssets,
  canvasImageBlockDrawsPicture,
  decodeCanvasBlock,
  decodeCanvasDefinition,
  type CanvasBlock,
  type CanvasBlockId,
  type CanvasDefinition,
  type CanvasDesignAssetResolution,
  type CanvasDesignBlock,
  type CanvasDesignFontFaceResolution,
  type CanvasDesignRunOutcome,
  type CanvasDesignAssetsOutcome,
  type CanvasFrameTheme,
  type CanvasId,
  type CanvasVersionId,
  type CanvasVideoBlock,
} from "@octant/contracts/canvas";
import type { CanvasLookFontsOutcome } from "@octant/contracts/canvas-look-fonts";
import type { ConnectSharedHostMissingMedia } from "@octant/contracts/connect-shared-host";
import { canvasDesignPageData, referencedBundledDesignFonts } from "@octant/domain";
import { canvasLookFrameTheme } from "@octant/domain/canvas-design-system-policy";
import {
  canvasEnclosures,
  canvasFontFileName,
  canvasPictureName,
  canvasVideoName,
  isCanvasFontNameOf,
} from "@octant/domain/canvas-enclosures";
import { readConnectSharedArtifact } from "@octant/domain/connect-shared-artifact";
import type { LibraryThing } from "@octant/domain/connect-library-enclosures";
import {
  resolveCanvasDesignAssets,
  type CanvasDesignAssetPorts,
} from "../../canvas/canvasDesignAssets";
import { canvasDesignPagePath, type CanvasDesignRunTickets } from "../../canvas/canvasDesignPage";
import type { CanvasEnclosedCopies } from "../../canvas/canvasEnclosedCopies";
import { CANVAS_SHOWN_BY, type CanvasEnclosureStore } from "../../canvas/canvasEnclosureStore";
import type { CanvasFontCatalogService } from "../../canvas/canvasFontCatalogService";
import type { ConnectSharedClient } from "./connectSharedClient";
import { openSharedPiece } from "./connectSharedFiles";
import { sharedDigestOf } from "./connectSharedKeys";
import type { SharedKeptShown, SharedKeptWork, SharedStore } from "./connectSharedStore";

/** Combined wire-size cap matching `canvasRoutes.ts` so responses stay bounded. */
const DESIGN_ASSETS_RESPONSE_MAX_BYTES = 8 * 1_024 * 1_024 - 64 * 1_024;

/** A shared artifact never reads live files, captures, or generated images from this computer. */
const NO_LIVE_PORTS: CanvasDesignAssetPorts = {
  generatedImage: async () => ({ status: "unavailable", reason: "missing" }),
  browserCapture: async () => ({ status: "unavailable", reason: "missing" }),
  projectFile: async () => ({ status: "unavailable", reason: "missing" }),
  keptImage: async () => ({ status: "unavailable", reason: "missing" }),
};

export interface SharedAssetSource {
  readonly share: string;
  /** Present when reading a 30-day kept work item rather than an open share. */
  readonly workId?: string;
  /** Whether the service can still be asked for pieces that are not cached locally. */
  readonly canFetch: boolean;
  readonly shows: ReadonlyMap<string, SharedKeptShown>;
}

export interface SharedAssetDeps {
  readonly store: SharedStore;
  readonly client: Pick<ConnectSharedClient, "file">;
}

/** Fetches (when needed), verifies, and opens all pieces of one shown thing. */
export async function readSharedShownBytes(
  { client, store }: SharedAssetDeps,
  source: SharedAssetSource,
  shown: SharedKeptShown,
): Promise<Buffer | undefined> {
  if (shown.secret === undefined) return undefined;
  const content = { sha256: shown.sha256, bytes: shown.bytes, secret: shown.secret };
  const { canFetch, share, workId } = source;
  const pieces: Buffer[] = [];
  for (let index = 0; index < shown.files.length; index += 1) {
    const file = shown.files[index];
    if (file === undefined) return undefined;
    let locked =
      (workId === undefined ? undefined : store.workShown(workId, file.digest)) ??
      store.shown(share, file.digest);
    if (
      locked !== undefined &&
      (locked.byteLength !== file.bytes || sharedDigestOf(locked) !== file.digest)
    ) {
      locked = undefined;
    }
    if (locked === undefined) {
      if (!canFetch) return undefined;
      const reply = await client.file(share, file.digest);
      if (reply.status !== "ok") return undefined;
      const bytes = reply.value;
      if (bytes.byteLength !== file.bytes || sharedDigestOf(bytes) !== file.digest) {
        return undefined;
      }
      locked = Buffer.from(bytes);
      if (workId !== undefined) store.putWorkShown(workId, file.digest, locked);
      else store.putShown(share, file.digest, locked);
    }
    const opened = openSharedPiece(share, content, index, locked);
    if (opened === undefined) return undefined;
    pieces.push(opened);
  }
  const whole = Buffer.concat(pieces);
  if (whole.byteLength !== shown.bytes || sharedDigestOf(whole) !== shown.sha256) {
    return undefined;
  }
  return whole;
}

/**
 * Exposes what a shared version shows through `CanvasEnclosedCopies` so the
 * ordinary design-asset, font, and video resolvers draw it without touching
 * anything local.
 */
export function sharedEnclosedCopies(
  deps: SharedAssetDeps,
  source: SharedAssetSource,
): CanvasEnclosedCopies {
  const byDigest = new Map<string, SharedKeptShown>();
  for (const shown of source.shows.values()) byDigest.set(shown.sha256, shown);
  const inFlight = new Map<string, Promise<Uint8Array | undefined>>();
  return {
    isFromElsewhere: true,
    names: () => new Set(source.shows.keys()),
    find: (name) => {
      const shown = source.shows.get(name);
      return shown === undefined
        ? undefined
        : { status: "here", sha256: shown.sha256, bytes: shown.bytes, isOfVersion: true };
    },
    read: async (sha256) => {
      const shown = byDigest.get(sha256);
      if (shown === undefined) return undefined;
      let pending = inFlight.get(sha256);
      if (pending === undefined) {
        pending = readSharedShownBytes(deps, source, shown).then((buf) =>
          buf === undefined ? undefined : new Uint8Array(buf),
        );
        inFlight.set(sha256, pending);
      }
      return await pending;
    },
  };
}

/** Resolves images and declared fonts for one design or image block of a shared artifact. */
export async function resolveSharedDesignAssets(input: {
  readonly deps: SharedAssetDeps;
  readonly source: SharedAssetSource;
  readonly definition: CanvasDefinition;
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly blockId: CanvasBlockId;
  readonly fontCatalog?: CanvasFontCatalogService | undefined;
}): Promise<CanvasDesignAssetsOutcome> {
  const { blockId, canvasId, definition, deps, fontCatalog, source, versionId } = input;
  const found = definition.blocks.find(
    (candidate) => String(candidate.blockId) === String(blockId),
  );
  const block =
    found?.kind === "design"
      ? found
      : found?.kind === "image" && canvasImageBlockDrawsPicture(found)
        ? { blockId: found.blockId, assets: canvasImageBlockAssets(found) }
        : undefined;
  if (block === undefined) {
    return {
      kind: "unavailable",
      canvasId,
      reason: "That design is not in this artifact version.",
    };
  }
  const copies = sharedEnclosedCopies(deps, source);
  const assets = await resolveCanvasDesignAssets(block, definition.provenance, NO_LIVE_PORTS, {
    copies,
  });
  const resolvedFonts =
    found?.kind === "design" && (found.fonts?.length ?? 0) > 0 && fontCatalog !== undefined
      ? await fontCatalog.resolveDesignFonts({ fonts: found.fonts }, undefined, undefined, copies)
      : undefined;
  const baseOutcome: Extract<CanvasDesignAssetsOutcome, { readonly kind: "ready" }> = {
    kind: "ready",
    canvasId,
    versionId,
    blockId: block.blockId,
    assets,
  };
  const boundedFonts = fitFontsToBudget(baseOutcome, resolvedFonts);
  return {
    ...baseOutcome,
    ...(boundedFonts === undefined ? {} : { resolvedFonts: boundedFonts }),
  };
}

/** Resolves fonts declared by a shared artifact's look from bundled and enclosed faces only. */
export async function resolveSharedLookFonts(input: {
  readonly deps: SharedAssetDeps;
  readonly source: SharedAssetSource;
  readonly definition: CanvasDefinition;
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly fontCatalog?: CanvasFontCatalogService | undefined;
}): Promise<CanvasLookFontsOutcome> {
  const { canvasId, definition, deps, fontCatalog, source, versionId } = input;
  const fonts = definition.designSystem?.fonts ?? [];
  const base = { kind: "ready" as const, canvasId, versionId };
  if (fonts.length === 0 || fontCatalog === undefined) {
    return { ...base, resolvedFonts: [] };
  }
  const copies = sharedEnclosedCopies(deps, source);
  const resolved = await fontCatalog.resolveDesignFonts({ fonts }, undefined, undefined, copies);
  return { ...base, resolvedFonts: fitFontsToBudget(base, resolved) ?? [] };
}

/**
 * Issues a single-use sandboxed page ticket for a running design in a shared
 * artifact. It always runs closed in with no network, using the share's own
 * enclosed images and fonts.
 */
export async function issueSharedDesignRunTicket(input: {
  readonly deps: SharedAssetDeps;
  readonly source: SharedAssetSource;
  readonly definition: CanvasDefinition;
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly blockId: CanvasBlockId;
  readonly frameId?: string | undefined;
  readonly frameTheme?: CanvasFrameTheme | undefined;
  readonly fontCatalog?: CanvasFontCatalogService | undefined;
  readonly tickets?: CanvasDesignRunTickets | undefined;
}): Promise<CanvasDesignRunOutcome> {
  const {
    blockId,
    canvasId,
    definition,
    deps,
    fontCatalog,
    frameId,
    frameTheme,
    source,
    tickets,
    versionId,
  } = input;
  const unavailable = (reason: string): CanvasDesignRunOutcome => ({
    kind: "unavailable",
    canvasId,
    reason,
  });
  if (tickets === undefined) return unavailable("This host does not run prototypes.");
  const block = definition.blocks.find(
    (candidate): candidate is CanvasDesignBlock =>
      candidate.kind === "design" && String(candidate.blockId) === String(blockId),
  );
  if (block === undefined || block.runsScript !== true) {
    return unavailable("That prototype is not in this artifact version.");
  }
  const startFrameId = frameId ?? block.frames[0]?.frameId;
  if (
    startFrameId === undefined ||
    !block.frames.some((frame) => String(frame.frameId) === String(startFrameId))
  ) {
    return unavailable("That screen is not in this prototype.");
  }
  const copies = sharedEnclosedCopies(deps, source);
  const sharedAssets: ReadonlyArray<CanvasDesignAssetResolution> =
    (block.assets?.length ?? 0) === 0
      ? []
      : await resolveCanvasDesignAssets(block, definition.provenance, NO_LIVE_PORTS, { copies });
  const runTheme = canvasLookFrameTheme(definition.designSystem) ?? frameTheme;
  const fontTarget = runTheme === undefined ? block : { ...block, frameTheme: runTheme };
  const sharedFonts =
    fontCatalog !== undefined &&
    ((block.fonts?.length ?? 0) > 0 || referencedBundledDesignFonts(fontTarget).length > 0)
      ? await fontCatalog.resolveDesignFonts(fontTarget, undefined, undefined, copies)
      : [];
  const ticket = tickets.issue({
    canvasId,
    versionId,
    blockId: block.blockId,
    startFrameId: String(startFrameId),
    ...(frameId === undefined ? {} : { soleFrame: true as const }),
    block,
    sharedAssets,
    sharedFonts,
    ...(block.data === undefined ? {} : { data: canvasDesignPageData(block, definition.blocks) }),
    ...(runTheme === undefined ? {} : { frameTheme: runTheme }),
  });
  return {
    kind: "ready",
    canvasId,
    versionId,
    blockId: block.blockId,
    page: canvasDesignPagePath(ticket),
  };
}

/** Opens a shared video block to a verified local playback file under the share's video cache. */
export async function readSharedVideoFile(input: {
  readonly deps: SharedAssetDeps;
  readonly source: SharedAssetSource;
  readonly definition: CanvasDefinition;
  readonly blockId: CanvasBlockId;
}): Promise<{ readonly path: string; readonly size: number } | undefined> {
  const { blockId, definition, deps, source } = input;
  const block = definition.blocks.find(
    (candidate): candidate is CanvasVideoBlock =>
      candidate.kind === "video" && String(candidate.blockId) === String(blockId),
  );
  if (block === undefined) return undefined;
  const name = canvasVideoName(String(block.generatedVideoJobId));
  const shown = source.shows.get(name);
  if (shown === undefined) return undefined;
  const bytes = await readSharedShownBytes(deps, source, shown);
  if (bytes === undefined) return undefined;
  const folder =
    source.workId !== undefined
      ? deps.store.workVideoCacheFolder(source.workId)
      : deps.store.videoCacheFolder(source.share);
  const path = join(folder, shown.sha256);
  const temp = `${path}.new`;
  writeFileSync(temp, bytes, { mode: 0o600 });
  renameSync(temp, path);
  return { path, size: bytes.byteLength };
}

/** Free disk space left untouched when caching shared media locally. */
export const SHARED_MEDIA_FREE_RESERVE_BYTES = 1024 * 1024 * 1024;
/** Max unverified bytes hashed synchronously in one status() sweep before deferring async. */
export const SYNC_STATUS_VERIFY_BUDGET_BYTES = 2 * 1_024 * 1_024;
/** Minimum age of file stat timestamps before trusting a cached verification (racy-stat guard). */
const RACY_STAT_WINDOW_MS = 50;
const VERIFIED_CACHE_MAX = 2_048;
const VERIFIED_PERSISTED_MAX = 512;
const VERIFIED_SHOWN_KEPT = "verified-shown";

interface VerifiedEntry {
  readonly fingerprint: string;
  readonly ok: boolean;
  readonly verifiedAtMs: number;
}

interface PersistedVerifiedEntry {
  readonly fingerprint: string;
  readonly verifiedAtMs: number;
}

interface QueuedVerifyTask {
  readonly key: string;
  readonly share: string;
  readonly shown: SharedKeptShown;
  readonly workId?: string;
}

interface StoreVerifyState {
  readonly entries: Map<string, VerifiedEntry>;
  readonly queuedKeys: Set<string>;
  readonly queue: QueuedVerifyTask[];
  running: boolean;
}

const verifiedStores = new WeakMap<SharedStore, StoreVerifyState>();

function verifyStateOf(store: SharedStore): StoreVerifyState {
  let state = verifiedStores.get(store);
  if (state !== undefined) return state;
  const entries = new Map<string, VerifiedEntry>();
  const persisted = store.kept.read<Record<string, PersistedVerifiedEntry>>(VERIFIED_SHOWN_KEPT);
  if (persisted !== undefined && typeof persisted === "object") {
    for (const [key, item] of Object.entries(persisted)) {
      if (
        item !== undefined &&
        typeof item.fingerprint === "string" &&
        typeof item.verifiedAtMs === "number"
      ) {
        entries.set(key, {
          fingerprint: item.fingerprint,
          ok: true,
          verifiedAtMs: item.verifiedAtMs,
        });
      }
    }
  }
  state = { entries, queuedKeys: new Set(), queue: [], running: false };
  verifiedStores.set(store, state);
  return state;
}

function shownCacheKey(share: string, shown: SharedKeptShown, workId?: string): string {
  return `${workId ?? ""}|${share}|${shown.sha256}|${String(shown.bytes)}`;
}

function shownStatFingerprint(
  store: SharedStore,
  share: string,
  shown: SharedKeptShown,
  workId?: string,
): { readonly fingerprint: string; readonly latestStatMs: number } | undefined {
  if (shown.secret === undefined) return undefined;
  const parts: string[] = [sharedDigestOf(shown.secret)];
  let latestStatMs = 0;
  for (const file of shown.files) {
    const workStat = workId === undefined ? undefined : store.workShownStat(workId, file.digest);
    const stat = workStat ?? store.shownStat(share, file.digest);
    if (stat === undefined || stat.size !== file.bytes) return undefined;
    const from = workStat !== undefined ? "w" : "s";
    parts.push(
      `${from}:${file.digest}:${String(stat.size)}:${String(stat.mtimeNs)}:${String(stat.ctimeNs)}:${String(stat.ino)}`,
    );
    const mtimeMs = Number(stat.mtimeNs / 1_000_000n);
    const ctimeMs = Number(stat.ctimeNs / 1_000_000n);
    if (mtimeMs > latestStatMs) latestStatMs = mtimeMs;
    if (ctimeMs > latestStatMs) latestStatMs = ctimeMs;
  }
  return { fingerprint: parts.join("|"), latestStatMs };
}

function recordVerifiedShown(
  store: SharedStore,
  key: string,
  fingerprint: string,
  ok: boolean,
): void {
  const state = verifyStateOf(store);
  const verifiedAtMs = Date.now();
  const prev = state.entries.get(key);
  if (state.entries.size >= VERIFIED_CACHE_MAX && !state.entries.has(key)) {
    const oldest = state.entries.keys().next().value;
    if (oldest !== undefined) state.entries.delete(oldest);
  }
  state.entries.set(key, { fingerprint, ok, verifiedAtMs });
  if (ok && (prev?.fingerprint !== fingerprint || !prev.ok)) {
    try {
      const persisted = {
        ...(store.kept.read<Record<string, PersistedVerifiedEntry>>(VERIFIED_SHOWN_KEPT) ?? {}),
      };
      persisted[key] = { fingerprint, verifiedAtMs };
      const keys = Object.keys(persisted);
      if (keys.length > VERIFIED_PERSISTED_MAX) {
        for (const drop of keys.slice(0, keys.length - VERIFIED_PERSISTED_MAX)) {
          delete persisted[drop];
        }
      }
      store.kept.write(VERIFIED_SHOWN_KEPT, persisted);
    } catch {
      // Ignore persistence errors (for example if the store is closing).
    }
  }
}

function verifyShownPiecesSync(
  store: SharedStore,
  share: string,
  shown: SharedKeptShown,
  workId?: string,
): boolean {
  if (shown.secret === undefined) return false;
  const content = { sha256: shown.sha256, bytes: shown.bytes, secret: shown.secret };
  const hash = createHash("sha256");
  let totalBytes = 0;
  for (let index = 0; index < shown.files.length; index += 1) {
    const file = shown.files[index];
    if (file === undefined) return false;
    const locked =
      (workId === undefined ? undefined : store.workShown(workId, file.digest)) ??
      store.shown(share, file.digest);
    if (
      locked === undefined ||
      locked.byteLength !== file.bytes ||
      sharedDigestOf(locked) !== file.digest
    ) {
      return false;
    }
    const opened = openSharedPiece(share, content, index, locked);
    if (opened === undefined) return false;
    hash.update(opened);
    totalBytes += opened.byteLength;
  }
  return totalBytes === shown.bytes && hash.digest("hex") === shown.sha256;
}

const yieldTick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function verifyShownPiecesAsync(
  store: SharedStore,
  share: string,
  shown: SharedKeptShown,
  workId?: string,
): Promise<boolean> {
  if (shown.secret === undefined) return false;
  const content = { sha256: shown.sha256, bytes: shown.bytes, secret: shown.secret };
  const hash = createHash("sha256");
  let totalBytes = 0;
  for (let index = 0; index < shown.files.length; index += 1) {
    // Yield before EVERY piece (including single-piece assets) so verifying a batch
    // of separate assets never monopolizes the event loop.
    await yieldTick();
    const file = shown.files[index];
    if (file === undefined) return false;
    const locked =
      (workId === undefined ? undefined : store.workShown(workId, file.digest)) ??
      store.shown(share, file.digest);
    if (
      locked === undefined ||
      locked.byteLength !== file.bytes ||
      sharedDigestOf(locked) !== file.digest
    ) {
      return false;
    }
    const opened = openSharedPiece(share, content, index, locked);
    if (opened === undefined) return false;
    hash.update(opened);
    totalBytes += opened.byteLength;
  }
  return totalBytes === shown.bytes && hash.digest("hex") === shown.sha256;
}

async function drainVerifyQueue(store: SharedStore, state: StoreVerifyState): Promise<void> {
  try {
    for (;;) {
      const task = state.queue.shift();
      if (task === undefined) break;
      try {
        const statBefore = shownStatFingerprint(store, task.share, task.shown, task.workId);
        if (statBefore === undefined) continue;
        const ok = await verifyShownPiecesAsync(store, task.share, task.shown, task.workId);
        const statAfter = shownStatFingerprint(store, task.share, task.shown, task.workId);
        if (statAfter !== undefined && statAfter.fingerprint === statBefore.fingerprint) {
          recordVerifiedShown(store, task.key, statAfter.fingerprint, ok);
        }
      } catch {
        // Ignore background errors (e.g. store closed mid-verification).
      } finally {
        state.queuedKeys.delete(task.key);
      }
    }
  } finally {
    state.running = false;
    if (state.queue.length > 0) {
      state.running = true;
      void drainVerifyQueue(store, state);
    }
  }
}

function scheduleAsyncShownVerify(
  store: SharedStore,
  share: string,
  shown: SharedKeptShown,
  workId?: string,
): void {
  const key = shownCacheKey(share, shown, workId);
  const state = verifyStateOf(store);
  if (state.queuedKeys.has(key)) return;
  state.queuedKeys.add(key);
  state.queue.push({ key, share, shown, ...(workId === undefined ? {} : { workId }) });
  if (state.running) return;
  state.running = true;
  void drainVerifyQueue(store, state);
}

/**
 * Fetches (when needed and within free-space reserve / optional fetch budget),
 * verifies piece-by-piece with streaming SHA-256, and caches one shown thing
 * without retaining large collections in memory. Always verifies authoritatively
 * from disk, reports fetched bytes piece-by-piece via `onPieceFetched`, and
 * updates the stat-fingerprinted verification cache with the result.
 */
export async function verifyAndCacheSharedShown(
  { client, store }: SharedAssetDeps,
  source: SharedAssetSource,
  shown: SharedKeptShown,
  options?: {
    readonly freeReserveBytes?: number;
    readonly goesOn?: () => boolean;
    readonly maxFetchBytes?: number;
    readonly onPieceFetched?: (bytes: number) => void;
  },
): Promise<"ok" | "waits" | "missing" | "no-room" | "budget"> {
  if (shown.secret === undefined) return "missing";
  const content = { sha256: shown.sha256, bytes: shown.bytes, secret: shown.secret };
  const { canFetch, share, workId } = source;
  const freeReserve = options?.freeReserveBytes ?? SHARED_MEDIA_FREE_RESERVE_BYTES;
  const hash = createHash("sha256");
  let totalBytes = 0;
  let fetchedBytes = 0;
  for (let index = 0; index < shown.files.length; index += 1) {
    await yieldTick();
    if (options?.goesOn !== undefined && !options.goesOn()) return "waits";
    const file = shown.files[index];
    if (file === undefined) return "missing";
    let locked =
      (workId === undefined ? undefined : store.workShown(workId, file.digest)) ??
      store.shown(share, file.digest);
    if (
      locked !== undefined &&
      (locked.byteLength !== file.bytes || sharedDigestOf(locked) !== file.digest)
    ) {
      locked = undefined;
    }
    let opened: Buffer | undefined;
    if (locked === undefined) {
      if (!canFetch) {
        const stat = shownStatFingerprint(store, share, shown, workId);
        if (stat !== undefined) {
          recordVerifiedShown(store, shownCacheKey(share, shown, workId), stat.fingerprint, false);
        }
        return "missing";
      }
      const expectedPlaintext = Math.min(file.bytes, Math.max(0, shown.bytes - totalBytes));
      if (
        options?.maxFetchBytes !== undefined &&
        fetchedBytes + expectedPlaintext > options.maxFetchBytes
      ) {
        return "budget";
      }
      if (freeReserve > 0 && store.freeBytes() - file.bytes < freeReserve) {
        return "no-room";
      }
      const reply = await client.file(share, file.digest);
      if (reply.status !== "ok") return "missing";
      const bytes = reply.value;
      if (bytes.byteLength !== file.bytes || sharedDigestOf(bytes) !== file.digest) {
        fetchedBytes += bytes.byteLength;
        options?.onPieceFetched?.(bytes.byteLength);
        return "missing";
      }
      locked = Buffer.from(bytes);
      opened = openSharedPiece(share, content, index, locked);
      // Charge downloaded bytes BEFORE the fallible disk write so cache-write errors
      // can never bypass the download budget across retries.
      const charged = opened !== undefined ? opened.byteLength : file.bytes;
      fetchedBytes += charged;
      options?.onPieceFetched?.(charged);
      if (opened === undefined) return "missing";
      try {
        if (workId !== undefined) store.putWorkShown(workId, file.digest, locked);
        else store.putShown(share, file.digest, locked);
      } catch {
        return "no-room";
      }
    } else {
      opened = openSharedPiece(share, content, index, locked);
      if (opened === undefined) {
        const stat = shownStatFingerprint(store, share, shown, workId);
        if (stat !== undefined) {
          recordVerifiedShown(store, shownCacheKey(share, shown, workId), stat.fingerprint, false);
        }
        return "missing";
      }
    }
    hash.update(opened);
    totalBytes += opened.byteLength;
  }
  const ok = totalBytes === shown.bytes && hash.digest("hex") === shown.sha256;
  const stat = shownStatFingerprint(store, share, shown, workId);
  if (stat !== undefined) {
    recordVerifiedShown(store, shownCacheKey(share, shown, workId), stat.fingerprint, ok);
  }
  return ok ? "ok" : "missing";
}

/**
 * Whether every piece of `shown` is present locally, decrypts cleanly with its
 * vault-protected secret, and matches both piece and complete SHA-256 digests.
 * Uses a stat-fingerprinted cache (with a racy-stat guard) so routine status
 * reads avoid re-hashing unchanged files, while `fresh: true` always verifies
 * from disk.
 */
export function isSharedShownCachedLocally(
  store: SharedStore,
  share: string,
  shown: SharedKeptShown,
  workId?: string,
  options?: {
    readonly fresh?: boolean;
    readonly syncBudget?: { spent: number; readonly limit: number };
  },
): boolean {
  const stat = shownStatFingerprint(store, share, shown, workId);
  if (stat === undefined) return false;
  const key = shownCacheKey(share, shown, workId);
  const state = verifyStateOf(store);
  const cached = state.entries.get(key);
  if (
    options?.fresh !== true &&
    cached !== undefined &&
    cached.fingerprint === stat.fingerprint &&
    cached.verifiedAtMs - stat.latestStatMs >= RACY_STAT_WINDOW_MS
  ) {
    return cached.ok;
  }
  const budget = options?.syncBudget;
  if (
    options?.fresh !== true &&
    budget !== undefined &&
    budget.spent + shown.bytes > budget.limit
  ) {
    scheduleAsyncShownVerify(store, share, shown, workId);
    // Keep any known-corrupt verdict for the exact same stat fingerprint; otherwise avoid
    // blocking the event loop until background verification completes.
    if (cached !== undefined && cached.fingerprint === stat.fingerprint && !cached.ok) {
      return false;
    }
    return true;
  }
  const ok = verifyShownPiecesSync(store, share, shown, workId);
  if (budget !== undefined) budget.spent += shown.bytes;
  recordVerifiedShown(store, key, stat.fingerprint, ok);
  return ok;
}

/** Non-blocking async version of `isSharedShownCachedLocally` that yields between pieces. */
export async function isSharedShownCachedLocallyAsync(
  store: SharedStore,
  share: string,
  shown: SharedKeptShown,
  workId?: string,
  options?: { readonly fresh?: boolean },
): Promise<boolean> {
  const stat = shownStatFingerprint(store, share, shown, workId);
  if (stat === undefined) return false;
  const key = shownCacheKey(share, shown, workId);
  const state = verifyStateOf(store);
  const cached = state.entries.get(key);
  if (
    options?.fresh !== true &&
    cached !== undefined &&
    cached.fingerprint === stat.fingerprint &&
    cached.verifiedAtMs - stat.latestStatMs >= RACY_STAT_WINDOW_MS
  ) {
    return cached.ok;
  }
  const ok = await verifyShownPiecesAsync(store, share, shown, workId);
  const statAfter = shownStatFingerprint(store, share, shown, workId);
  if (statAfter !== undefined && statAfter.fingerprint === stat.fingerprint) {
    recordVerifiedShown(store, key, statAfter.fingerprint, ok);
  }
  return ok;
}

/** Deterministic SHA-256 digest over a set of missing shown descriptors. */
export function missingMediaDigestOf(
  missing: ReadonlyArray<Pick<SharedKeptShown, "name" | "sha256" | "bytes">>,
): string {
  const canonical = missing
    .map(({ bytes, name, sha256 }) => `${name}|${sha256}|${String(bytes)}`)
    .toSorted()
    .join("\n");
  return sharedDigestOf(`octant/share-missing-media/v1\n${canonical}`);
}

/** Classifies a shown descriptor by enclosure kind (image, video, font). */
function shownKindOf(
  shown: SharedKeptShown,
  definition: CanvasDefinition | undefined,
): "video" | "image" | "font" | "other" {
  if (shown.name.startsWith("video:")) return "video";
  if (shown.name.startsWith("google-font:")) return "font";
  if (definition !== undefined) {
    for (const enclosure of canvasEnclosures(definition)) {
      if (enclosure.kind === "video" && enclosure.name === shown.name) return "video";
      if (enclosure.kind === "picture" && enclosure.name === shown.name) return "image";
      if (enclosure.kind === "font-file" && enclosure.name === shown.name) return "font";
      if (enclosure.kind === "google-font" && isCanvasFontNameOf(enclosure, shown.name)) {
        return "font";
      }
    }
  }
  return "image";
}

/** Inspects which media declared by a 30-day kept work item is missing on this computer. */
export function inspectWorkMedia(input: {
  readonly store: SharedStore;
  readonly work: SharedKeptWork;
  readonly canFetch: boolean;
  readonly fresh?: boolean;
  readonly syncBudget?: { spent: number; readonly limit: number };
}): ConnectSharedHostMissingMedia | undefined {
  const { canFetch, fresh, store, syncBudget, work } = input;
  const verifyOptions = {
    ...(fresh === undefined ? {} : { fresh }),
    ...(syncBudget === undefined ? {} : { syncBudget }),
  };
  const missing = work.shows.filter(
    (shown) => !isSharedShownCachedLocally(store, work.share, shown, work.workId, verifyOptions),
  );
  if (missing.length === 0) return undefined;
  return summarizeMissingMedia(missing, readConnectSharedArtifact(work.artifact), canFetch);
}

/** Non-blocking async inspection of missing media for a 30-day kept work item. */
export async function inspectWorkMediaAsync(input: {
  readonly store: SharedStore;
  readonly work: SharedKeptWork;
  readonly canFetch: boolean;
  readonly fresh?: boolean;
}): Promise<ConnectSharedHostMissingMedia | undefined> {
  const { canFetch, fresh, store, work } = input;
  const missing: SharedKeptShown[] = [];
  for (const shown of work.shows) {
    const cached = await isSharedShownCachedLocallyAsync(
      store,
      work.share,
      shown,
      work.workId,
      fresh === undefined ? undefined : { fresh },
    );
    if (!cached) missing.push(shown);
  }
  if (missing.length === 0) return undefined;
  return summarizeMissingMedia(missing, readConnectSharedArtifact(work.artifact), canFetch);
}

/** Builds a missing-media summary and manifest digest from an explicit list of missing items. */
export function summarizeMissingMedia(
  missing: ReadonlyArray<SharedKeptShown>,
  definition: CanvasDefinition | undefined,
  canFetch: boolean,
): ConnectSharedHostMissingMedia | undefined {
  if (missing.length === 0) return undefined;
  let images = 0;
  let videos = 0;
  let fonts = 0;
  for (const shown of missing) {
    const kind = shownKindOf(shown, definition);
    if (kind === "video") videos += 1;
    else if (kind === "font") fonts += 1;
    else if (kind === "image") images += 1;
  }
  return {
    images,
    videos,
    fonts,
    total: missing.length,
    digest: missingMediaDigestOf(missing),
    canFetch,
  } as ConnectSharedHostMissingMedia;
}

/** Inspects uncached media on an open share that can be downloaded for offline use. */
export function inspectUncachedMedia(
  store: SharedStore,
  source: SharedAssetSource,
): { readonly count: number; readonly bytes: number } | undefined {
  if (!source.canFetch) return undefined;
  let count = 0;
  let bytes = 0;
  const seen = new Set<string>();
  for (const shown of source.shows.values()) {
    const key = `${shown.sha256}/${String(shown.bytes)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!isSharedShownCachedLocally(store, source.share, shown, source.workId)) {
      count += 1;
      bytes += shown.bytes;
    }
  }
  return count === 0 ? undefined : { count, bytes };
}

/** Non-blocking async inspection of uncached media on an open share. */
export async function inspectUncachedMediaAsync(
  store: SharedStore,
  source: SharedAssetSource,
): Promise<{ readonly count: number; readonly bytes: number } | undefined> {
  if (!source.canFetch) return undefined;
  let count = 0;
  let bytes = 0;
  const seen = new Set<string>();
  for (const shown of source.shows.values()) {
    const key = `${shown.sha256}/${String(shown.bytes)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!(await isSharedShownCachedLocallyAsync(store, source.share, shown, source.workId))) {
      count += 1;
      bytes += shown.bytes;
    }
  }
  return count === 0 ? undefined : { count, bytes };
}

/**
 * Replaces missing images and videos with inert descriptive placeholders and
 * drops missing font/design asset references without ever introducing live
 * local paths, generated assets, or remote URLs.
 */
export function sanitizeDefinitionForMissingMedia(
  definition: CanvasDefinition,
  missingNames: ReadonlySet<string>,
): CanvasDefinition | undefined {
  const blocks: CanvasBlock[] = [];
  for (const block of definition.blocks) {
    if (block.kind === "image") {
      const assets = canvasImageBlockAssets(block);
      const isMissing = assets.some(({ source }) => missingNames.has(canvasPictureName(source)));
      if (isMissing) {
        const label = block.title ?? block.caption ?? block.alt;
        const captionNote =
          block.caption !== undefined && block.caption !== label ? ` ${block.caption}` : "";
        const altNote = block.alt !== label && block.alt !== block.caption ? ` (${block.alt})` : "";
        blocks.push(
          decodeCanvasBlock({
            blockId: block.blockId,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "callout",
            tone: "warning",
            ...(block.title === undefined ? {} : { title: block.title }),
            text: `Missing picture placeholder: ${label}${altNote}.${captionNote} This picture was not saved on this computer before the share ended.`,
          }),
        );
        continue;
      }
      blocks.push(block);
      continue;
    }
    if (block.kind === "video") {
      const videoName = canvasVideoName(String(block.generatedVideoJobId));
      if (missingNames.has(videoName)) {
        const label = block.caption ?? block.alt;
        const altNote = block.alt !== label ? ` (${block.alt})` : "";
        blocks.push(
          decodeCanvasBlock({
            blockId: block.blockId,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "callout",
            tone: "warning",
            text: `Missing video placeholder: ${label}${altNote}. This video was not saved on this computer before the share ended.`,
          }),
        );
        continue;
      }
      blocks.push(block);
      continue;
    }
    if (block.kind === "design") {
      const filteredAssets = block.assets?.filter(
        (asset) => !missingNames.has(canvasPictureName(asset.source)),
      );
      const filteredFonts = block.fonts?.filter((font) => !isFontMissing(font, missingNames));
      const { assets: _assets, fonts: _fonts, ...restBlock } = block;
      blocks.push({
        ...restBlock,
        ...(filteredAssets !== undefined && filteredAssets.length > 0
          ? { assets: filteredAssets }
          : {}),
        ...(filteredFonts !== undefined && filteredFonts.length > 0
          ? { fonts: filteredFonts }
          : {}),
      });
      continue;
    }
    blocks.push(block);
  }

  let designSystem = definition.designSystem;
  if (designSystem?.fonts !== undefined) {
    const keptFonts = designSystem.fonts.filter((font) => !isFontMissing(font, missingNames));
    const { fonts: _oldFonts, ...restLook } = designSystem;
    designSystem = keptFonts.length > 0 ? { ...restLook, fonts: keptFonts } : restLook;
  }

  try {
    const { designSystem: _oldLook, ...restDef } = definition;
    return decodeCanvasDefinition({
      ...restDef,
      ...(designSystem === undefined ? {} : { designSystem }),
      blocks,
    });
  } catch {
    return undefined;
  }
}

function isFontMissing(
  font: NonNullable<CanvasDesignBlock["fonts"]>[number],
  missingNames: ReadonlySet<string>,
): boolean {
  if (font.source.kind === "project-file") {
    return missingNames.has(canvasFontFileName(font.source.path));
  }
  const lower = font.family.trim().toLowerCase();
  const prefix = `google-font:${lower}|`;
  for (const name of missingNames) {
    if (name.startsWith(prefix)) return true;
  }
  return false;
}

export type SharedEnclosureCopyOutcome =
  | { readonly status: "ok" }
  | { readonly status: "failed"; readonly reason: "missing-asset" | "no-room" };

/**
 * Reads and verifies every shown picture, video, and font declared by a shared artifact
 * source. Returns `undefined` if any declared asset is missing or fails to fetch.
 */
export async function readAllSharedShownBytes(
  deps: SharedAssetDeps,
  source: SharedAssetSource,
): Promise<ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }> | undefined> {
  const fetched: Array<{ readonly name: string; readonly bytes: Uint8Array }> = [];
  for (const [name, shown] of source.shows) {
    const bytes = await readSharedShownBytes(deps, source, shown);
    if (bytes === undefined) return undefined;
    fetched.push({ name, bytes });
  }
  return fetched;
}

/**
 * Copies verified shown pictures, videos, and fonts into the person's own
 * enclosure store one item at a time. Refuses atomically if any requested asset
 * cannot be verified or cannot be stored locally.
 */
export async function copySharedEnclosuresToLocal(input: {
  readonly deps: SharedAssetDeps;
  readonly source: SharedAssetSource;
  readonly targetCanvasId: string;
  readonly targetVersionId: string;
  readonly madeAt: number;
  readonly enclosures: CanvasEnclosureStore;
  readonly prefetched?: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>;
  readonly onlyNames?: ReadonlySet<string>;
}): Promise<SharedEnclosureCopyOutcome> {
  const {
    deps,
    enclosures,
    madeAt,
    onlyNames,
    prefetched,
    source,
    targetCanvasId,
    targetVersionId,
  } = input;
  const things: LibraryThing[] = [];
  if (prefetched !== undefined) {
    for (const { bytes, name } of prefetched) {
      if (onlyNames !== undefined && !onlyNames.has(name)) continue;
      const kept = enclosures.keepBytes(targetCanvasId, bytes);
      if (kept === undefined) {
        enclosures.forget([targetCanvasId]);
        return { status: "failed", reason: "no-room" };
      }
      things.push({ name, sha256: kept.sha256, bytes: kept.bytes });
    }
  } else {
    for (const [name, shown] of source.shows) {
      if (onlyNames !== undefined && !onlyNames.has(name)) continue;
      const bytes = await readSharedShownBytes(deps, source, shown);
      if (bytes === undefined) {
        enclosures.forget([targetCanvasId]);
        return { status: "failed", reason: "missing-asset" };
      }
      const kept = enclosures.keepBytes(targetCanvasId, bytes);
      if (kept === undefined) {
        enclosures.forget([targetCanvasId]);
        return { status: "failed", reason: "no-room" };
      }
      things.push({ name, sha256: kept.sha256, bytes: kept.bytes });
    }
  }
  const version = { canvasId: targetCanvasId, versionId: targetVersionId, madeAt };
  enclosures.wereMade([version]);
  enclosures.tell(version, things, CANVAS_SHOWN_BY.here, { isAll: true });
  return { status: "ok" };
}

function fitFontsToBudget(
  baseOutcome: object,
  resolvedFonts: ReadonlyArray<CanvasDesignFontFaceResolution> | undefined,
): ReadonlyArray<CanvasDesignFontFaceResolution> | undefined {
  if (resolvedFonts === undefined || resolvedFonts.length === 0) return undefined;
  const baseBytes = Buffer.byteLength(JSON.stringify(baseOutcome), "utf8");
  let spent = baseBytes + Buffer.byteLength(',"resolvedFonts":[]', "utf8");
  const kept: CanvasDesignFontFaceResolution[] = [];
  const omittedFamilies = new Set<string>();
  for (const face of resolvedFonts) {
    const faceBytes = Buffer.byteLength(JSON.stringify(face), "utf8") + (kept.length > 0 ? 1 : 0);
    if (spent + faceBytes <= DESIGN_ASSETS_RESPONSE_MAX_BYTES) {
      spent += faceBytes;
      kept.push(face);
      continue;
    }
    if (face.status === "resolved" && !omittedFamilies.has(face.family)) {
      const unavailable: CanvasDesignFontFaceResolution = {
        family: face.family,
        status: "unavailable",
        reason: "design-budget",
      };
      const unavailableBytes =
        Buffer.byteLength(JSON.stringify(unavailable), "utf8") + (kept.length > 0 ? 1 : 0);
      if (spent + unavailableBytes <= DESIGN_ASSETS_RESPONSE_MAX_BYTES) {
        spent += unavailableBytes;
        kept.push(unavailable);
        omittedFamilies.add(face.family);
      }
    }
  }
  return kept.length === 0 ? undefined : kept;
}
