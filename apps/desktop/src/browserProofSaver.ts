import { MAX_BROWSER_CAPTURES_PER_THREAD, MAX_BROWSER_RECORDING_BYTES } from "@octant/contracts";
import { constants } from "node:fs";
import { access, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, join } from "node:path";

export type BrowserProofSaverResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "saved"; count: number; folderName: string }>;

export class BrowserProofSaverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserProofSaverError";
  }
}

/** The most pictures a thread keeps, and the most one save may write. */
const MAX_FILES = MAX_BROWSER_CAPTURES_PER_THREAD;
/**
 * The largest capture is a recording, a WebM video of at most
 * `MAX_BROWSER_RECORDING_BYTES`; a screenshot is far below it. A recording an
 * earlier build kept as an animated PNG keeps `.png`, so it is named like any
 * other picture.
 */
const MAX_BASE64_CHARACTERS = Math.ceil(MAX_BROWSER_RECORDING_BYTES / 3) * 4;
const DATA_URL =
  /^data:(image\/png|image\/jpeg|image\/webp|image\/gif|video\/webm);base64,([A-Za-z0-9+/]+={0,2})$/;
const EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/webm": "webm",
} as const;

interface OwnedWindowPort {
  readonly isDestroyed: () => boolean;
  /** Electron's own: a window that closes says so once. */
  readonly once: (event: "closed", listener: () => void) => unknown;
}

interface DialogPort<TWindow extends OwnedWindowPort> {
  readonly showOpenDialog: (
    window: TWindow,
    options: {
      readonly title: string;
      readonly buttonLabel: string;
      readonly defaultPath: string;
      readonly properties: readonly ["openDirectory", "createDirectory", "dontAddToRecent"];
    },
  ) => Promise<{ readonly canceled: boolean; readonly filePaths: readonly string[] }>;
}

interface BrowserProofSaverOptions<TWindow extends OwnedWindowPort> {
  readonly dialog: DialogPort<TWindow>;
  /** The folder the dialog opens in, usually the person's Downloads. */
  readonly defaultDirectory: string;
  readonly resolveOwnedWindow: (sender: unknown) => TWindow | undefined;
  readonly exists?: (path: string) => Promise<boolean>;
  readonly write?: (path: string, bytes: Uint8Array) => Promise<void>;
}

type PictureKind = keyof typeof EXTENSIONS;

/** One save the person chose a folder for, waiting for its files one by one. */
interface ChosenSave<TWindow> {
  readonly window: TWindow;
  readonly folder: string;
  readonly count: number;
  /** The files still to come, by their place in the proof. */
  readonly pending: Map<number, { readonly fileName: string; readonly kind: PictureKind }>;
}

/**
 * Native folder picker for saving a thread's Browser proof screenshots and
 * recordings. The person picks the folder here, in the main process. The
 * renderer first names only each file's place in the proof and its media
 * type; the file names are made here from those, so the renderer names no
 * path and no file. Then it sends the files one per call, so no single
 * message carries every recording of a thread (up to 32 of up to 200 MiB
 * each). Nothing is overwritten, and nothing is written until the person
 * has chosen.
 *
 * Rationale: GitHub offers no way to put pictures into a pull request body,
 * and sending them to another host would send a page's picture off this
 * computer. Saving to a folder of the person's choosing lets them drag the
 * files in themselves.
 */
export function createBrowserProofSaver<TWindow extends OwnedWindowPort>(
  options: BrowserProofSaverOptions<TWindow>,
) {
  const exists =
    options.exists ??
    (async (path: string) => {
      try {
        await access(path, constants.F_OK);
        return true;
      } catch {
        return false;
      }
    });
  const write =
    options.write ??
    (async (path: string, bytes: Uint8Array) => {
      // "wx": a file that appeared since the check is never replaced.
      await writeFile(path, bytes, { flag: "wx" });
    });
  // One save at a time per window: choosing again replaces an unfinished one.
  const saves = new Map<string, ChosenSave<TWindow>>();
  // A window closed in the middle of a save leaves it unfinished; its entry,
  // which holds the window, goes when the window does.
  const watchedWindows = new WeakSet<TWindow>();
  const forgetSavesOf = (window: TWindow) => {
    for (const [saveId, chosen] of saves) if (chosen.window === window) saves.delete(saveId);
  };
  const ownedWindow = (sender: unknown): TWindow => {
    const window = options.resolveOwnedWindow(sender);
    if (window === undefined || window.isDestroyed()) {
      throw new BrowserProofSaverError("Octant rejected an unauthorized screenshot save request.");
    }
    return window;
  };
  const choose = async (
    event: { readonly sender: unknown },
    files: unknown,
  ): Promise<BrowserProofSaverChoice> => {
    const window = ownedWindow(event.sender);
    const named = decodeFileList(files);
    forgetSavesOf(window);

    let selection: { readonly canceled: boolean; readonly filePaths: readonly string[] };
    try {
      selection = await options.dialog.showOpenDialog(window, {
        title: "Save Browser screenshots",
        buttonLabel: "Save here",
        defaultPath: options.defaultDirectory,
        properties: ["openDirectory", "createDirectory", "dontAddToRecent"],
      });
    } catch {
      throw new BrowserProofSaverError("Octant could not open the folder picker.");
    }
    if (selection.canceled) return Object.freeze({ kind: "cancelled" });
    const folder = selection.filePaths.length === 1 ? selection.filePaths[0] : undefined;
    if (folder === undefined || folder.length === 0) {
      throw new BrowserProofSaverError("Octant did not receive a valid folder.");
    }

    // Check every name first so a clash leaves the folder as it was.
    for (const file of named.values()) {
      if (await exists(join(folder, file.fileName))) {
        throw new BrowserProofSaverError(
          `A file named ${file.fileName} is already in that folder. Nothing was written.`,
        );
      }
    }
    // Closed while the picker or the checks were answered: a closed window
    // says so only once, before a listener added now, so its save would stay.
    if (window.isDestroyed()) return Object.freeze({ kind: "cancelled" });
    const saveId = randomUUID();
    saves.set(saveId, { window, folder, count: named.size, pending: named });
    if (!watchedWindows.has(window)) {
      watchedWindows.add(window);
      window.once("closed", () => forgetSavesOf(window));
    }
    return Object.freeze({ kind: "chosen", saveId });
  };
  const writeOne = async (
    event: { readonly sender: unknown },
    file: unknown,
  ): Promise<BrowserProofSaverResult | Readonly<{ kind: "written" }>> => {
    const window = ownedWindow(event.sender);
    const picture = decodePicture(file);
    const chosen = saves.get(picture.saveId);
    const expected = chosen?.pending.get(picture.fileNumber);
    if (chosen === undefined || chosen.window !== window || expected?.kind !== picture.kind) {
      throw new BrowserProofSaverError("Octant rejected an invalid screenshot save request.");
    }
    chosen.pending.delete(picture.fileNumber);
    try {
      await write(join(chosen.folder, expected.fileName), picture.bytes);
    } catch {
      saves.delete(picture.saveId);
      throw new BrowserProofSaverError("Octant could not write the screenshots.");
    }
    if (chosen.pending.size > 0) return Object.freeze({ kind: "written" });
    saves.delete(picture.saveId);
    return Object.freeze({
      kind: "saved",
      count: chosen.count,
      folderName: basename(chosen.folder),
    });
  };
  return { choose, write: writeOne };
}

export type BrowserProofSaverChoice =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "chosen"; saveId: string }>;

function invalid(): BrowserProofSaverError {
  return new BrowserProofSaverError("Octant rejected an invalid screenshot save request.");
}

/** The files a save will write: each one's place in the proof and its media type. */
function decodeFileList(
  value: unknown,
): Map<number, { readonly fileName: string; readonly kind: PictureKind }> {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FILES) throw invalid();
  const named = new Map<number, { readonly fileName: string; readonly kind: PictureKind }>();
  for (const entry of value as ReadonlyArray<unknown>) {
    if (typeof entry !== "object" || entry === null) throw invalid();
    const record = entry as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const number = record.fileNumber;
    const kind = record.mime;
    if (
      keys.length !== 2 ||
      keys[0] !== "fileNumber" ||
      keys[1] !== "mime" ||
      typeof number !== "number" ||
      !Number.isInteger(number) ||
      number < 1 ||
      number > MAX_FILES ||
      named.has(number) ||
      typeof kind !== "string" ||
      !Object.hasOwn(EXTENSIONS, kind)
    ) {
      throw invalid();
    }
    const known = kind as PictureKind;
    named.set(number, {
      fileName: `browser-check-${String(number).padStart(2, "0")}.${EXTENSIONS[known]}`,
      kind: known,
    });
  }
  return named;
}

function decodePicture(value: unknown): {
  readonly saveId: string;
  readonly fileNumber: number;
  readonly kind: PictureKind;
  readonly bytes: Uint8Array;
} {
  if (typeof value !== "object" || value === null) throw invalid();
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const number = record.fileNumber;
  const saveId = record.saveId;
  const match = typeof record.dataUrl === "string" ? DATA_URL.exec(record.dataUrl) : null;
  const kind = match?.[1];
  const encoded = match?.[2];
  if (
    keys.length !== 3 ||
    keys[0] !== "dataUrl" ||
    keys[1] !== "fileNumber" ||
    keys[2] !== "saveId" ||
    typeof saveId !== "string" ||
    typeof number !== "number" ||
    !Number.isInteger(number) ||
    kind === undefined ||
    encoded === undefined ||
    encoded.length > MAX_BASE64_CHARACTERS ||
    !Object.hasOwn(EXTENSIONS, kind)
  ) {
    throw invalid();
  }
  return {
    saveId,
    fileNumber: number,
    kind: kind as PictureKind,
    bytes: Buffer.from(encoded, "base64"),
  };
}
