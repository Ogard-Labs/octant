import {
  decodeBrowserCaptureId,
  decodeBrowserThreadId,
  MAX_BROWSER_RECORDING_BYTES,
  type BrowserCaptureId,
  type BrowserThreadId,
  type BrowserCaptureMediaType,
} from "@octant/contracts";
import { isBrowserRecordingPoster } from "@octant/domain";
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ManagedAttachmentStore } from "../attachments/managedAttachmentStore";
import { sniffGeneratedImageMediaType } from "../image/generatedImageStore";

const EBML_MAGIC = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3);
const WEBM_DOC_TYPE = Uint8Array.of(0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d);

/**
 * A picture's type, or `video/webm` for an EBML file whose header names the
 * WebM document type within its first bytes, as a recording's does.
 */
export function sniffBrowserCaptureMediaType(
  bytes: Uint8Array,
): BrowserCaptureMediaType | undefined {
  const image = sniffGeneratedImageMediaType(bytes);
  if (image !== undefined) return image;
  if (!EBML_MAGIC.every((value, index) => bytes[index] === value)) return undefined;
  const header = bytes.subarray(0, 64);
  for (let offset = 0; offset + WEBM_DOC_TYPE.length <= header.length; offset += 1) {
    if (WEBM_DOC_TYPE.every((value, index) => header[offset + index] === value))
      return "video/webm";
  }
  return undefined;
}

export class BrowserCaptureTooLarge extends Error {
  readonly category = "too-large" as const;

  constructor(readonly byteLength: number) {
    super(
      `Browser capture is too large (${byteLength} bytes). The maximum size is ${MAX_BROWSER_RECORDING_BYTES} bytes.`,
    );
    this.name = "BrowserCaptureTooLarge";
  }
}

export class BrowserCaptureInvalid extends Error {
  readonly category = "invalid" as const;

  constructor(message: string) {
    super(message);
    this.name = "BrowserCaptureInvalid";
  }
}

export interface BrowserCaptureStaged {
  readonly threadId: BrowserThreadId;
  readonly captureId: BrowserCaptureId;
  readonly size: number;
  readonly hash: string;
  readonly stagedAt: string;
}

export interface BrowserCaptureFinalized {
  readonly threadId: BrowserThreadId;
  readonly captureId: BrowserCaptureId;
  readonly size: number;
  readonly hash: string;
  readonly mime: BrowserCaptureMediaType;
  readonly finalizedAt: string;
}

/** The store keeps no per-capture name: a capture is identified by its id alone. */
const DISPLAY_NAME = "browser-capture";

/**
 * Bytes of the pictures a thread keeps, one managed-store scope per thread.
 * Staging, digest-checked finalization, and crash recovery live in the shared
 * managed store; this class decodes the browser identities and refuses bytes
 * that are not a recognised image or WebM video whatever the data URL declared. The store's
 * bound is a recording's, the larger kind; the service holds a screenshot to
 * the screenshot envelope before it gets here.
 */
export class BrowserCaptureStore {
  readonly #store: ManagedAttachmentStore;
  /**
   * A recording's poster lives beside the managed store as a plain file, not
   * in it: the journal names only the video's digest, and a poster is a
   * thumbnail the tile can do without, so one that is missing or not a JPEG
   * is simply not shown.
   */
  readonly #posters: string;

  constructor(dataDirectory: string) {
    this.#posters = join(dataDirectory, "browser-capture-posters");
    this.#store = new ManagedAttachmentStore(dataDirectory, {
      scopesDirectory: "browser-captures",
      maxBytes: MAX_BROWSER_RECORDING_BYTES,
      decodeScopeId: (value) => String(decodeBrowserThreadId(value)),
      decodeAttachmentId: (value) => String(decodeBrowserCaptureId(value)),
      tooLarge: (byteLength) => new BrowserCaptureTooLarge(byteLength),
      empty: () => new BrowserCaptureInvalid("Browser capture must not be empty."),
      invalidDisplayName: (message) => new BrowserCaptureInvalid(message),
    });
  }

  async stage(input: {
    readonly threadId: BrowserThreadId;
    readonly captureId: BrowserCaptureId;
    readonly bytes: Uint8Array;
  }): Promise<BrowserCaptureStaged> {
    if (input.bytes.length > MAX_BROWSER_RECORDING_BYTES) {
      throw new BrowserCaptureTooLarge(input.bytes.length);
    }
    if (sniffBrowserCaptureMediaType(input.bytes) === undefined) {
      throw new BrowserCaptureInvalid("Browser capture bytes are not a recognized image or video.");
    }
    const staged = await this.#store.stage({
      scopeId: String(input.threadId),
      attachmentId: String(input.captureId),
      displayName: DISPLAY_NAME,
      bytes: input.bytes,
    });
    return {
      threadId: decodeBrowserThreadId(staged.scopeId),
      captureId: decodeBrowserCaptureId(staged.attachmentId),
      size: staged.size,
      hash: staged.hash,
      stagedAt: staged.stagedAt,
    };
  }

  async finalize(staged: BrowserCaptureStaged): Promise<BrowserCaptureFinalized> {
    const finalized = await this.#store.finalize({
      scopeId: String(staged.threadId),
      attachmentId: String(staged.captureId),
      displayName: DISPLAY_NAME,
      size: staged.size,
      hash: staged.hash,
      stagedAt: staged.stagedAt,
    });
    const bytes = await this.#store.read(finalized);
    const mime = sniffBrowserCaptureMediaType(bytes);
    if (mime === undefined) {
      throw new BrowserCaptureInvalid(
        "Finalized browser capture is not a recognized image or video.",
      );
    }
    return {
      threadId: decodeBrowserThreadId(finalized.scopeId),
      captureId: decodeBrowserCaptureId(finalized.attachmentId),
      size: finalized.size,
      hash: finalized.hash,
      mime,
      finalizedAt: finalized.finalizedAt,
    };
  }

  read(input: {
    readonly threadId: BrowserThreadId;
    readonly captureId: BrowserCaptureId;
    readonly size: number;
    readonly hash: string;
    readonly finalizedAt: string;
  }): Promise<Uint8Array> {
    return this.#store.read({
      scopeId: String(input.threadId),
      attachmentId: String(input.captureId),
      displayName: DISPLAY_NAME,
      size: input.size,
      hash: input.hash,
      finalizedAt: input.finalizedAt,
    });
  }

  /** The ids of the captures whose bytes this thread still holds. */
  held(threadId: BrowserThreadId): ReadonlySet<string> {
    return this.#store.attachmentIdsInScope(String(threadId));
  }

  /** Keep a recording's poster beside it; bytes that are not a poster are refused. */
  async writePoster(
    threadId: BrowserThreadId,
    captureId: BrowserCaptureId,
    bytes: Uint8Array,
  ): Promise<void> {
    if (!isBrowserRecordingPoster(bytes)) {
      throw new BrowserCaptureInvalid("A recording's poster must be a small JPEG.");
    }
    const directory = this.#posterDirectory(threadId);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const path = this.#posterPath(threadId, captureId);
    const staged = `${path}.staged`;
    await writeFile(staged, bytes, { mode: 0o600 });
    await rename(staged, path);
  }

  /** A recording's poster, or undefined when it has none or the file is not one. */
  async readPoster(
    threadId: BrowserThreadId,
    captureId: BrowserCaptureId,
  ): Promise<Uint8Array | undefined> {
    const path = this.#posterPath(threadId, captureId);
    try {
      const status = await lstat(path);
      if (!status.isFile()) return undefined;
      const bytes = new Uint8Array(await readFile(path));
      return isBrowserRecordingPoster(bytes) ? bytes : undefined;
    } catch {
      return undefined;
    }
  }

  async remove(threadId: BrowserThreadId, captureId: BrowserCaptureId): Promise<void> {
    await this.#store.remove(String(threadId), String(captureId));
    await rm(this.#posterPath(threadId, captureId), { force: true });
  }

  /**
   * Removes bytes the journal no longer retains, half-written staging left by
   * a crash, and posters whose recording is gone.
   */
  async recover(isRetained: (threadId: BrowserThreadId, captureId: BrowserCaptureId) => boolean) {
    await this.#store.recover({
      isFinalizedAttachmentReferenced: (scopeId, attachmentId) =>
        isRetained(decodeBrowserThreadId(scopeId), decodeBrowserCaptureId(attachmentId)),
    });
    for (const threadName of await namesIn(this.#posters)) {
      const threadId = decodeOrUndefined(decodeBrowserThreadId, threadName);
      if (threadId === undefined) continue;
      const held = this.held(threadId);
      for (const fileName of await namesIn(join(this.#posters, threadName))) {
        const captureId = fileName.endsWith(".jpg")
          ? decodeOrUndefined(decodeBrowserCaptureId, fileName.slice(0, -".jpg".length))
          : undefined;
        if (captureId !== undefined && held.has(fileName.slice(0, -".jpg".length))) {
          if (isRetained(threadId, captureId)) continue;
        }
        await rm(join(this.#posters, threadName, fileName), { force: true }).catch(() => undefined);
      }
    }
  }

  async purgeThread(threadId: BrowserThreadId): Promise<void> {
    await this.#store.purgeScope(String(threadId));
    await rm(this.#posterDirectory(threadId), { recursive: true, force: true });
  }

  #posterDirectory(threadId: BrowserThreadId): string {
    return join(this.#posters, String(decodeBrowserThreadId(threadId)));
  }

  #posterPath(threadId: BrowserThreadId, captureId: BrowserCaptureId): string {
    return join(
      this.#posterDirectory(threadId),
      `${String(decodeBrowserCaptureId(captureId))}.jpg`,
    );
  }
}

async function namesIn(directory: string): Promise<ReadonlyArray<string>> {
  try {
    const status = await lstat(directory);
    if (!status.isDirectory()) return [];
    return await readdir(directory);
  } catch {
    return [];
  }
}

function decodeOrUndefined<T>(decode: (value: unknown) => T, value: string): T | undefined {
  try {
    return decode(value);
  } catch {
    return undefined;
  }
}
