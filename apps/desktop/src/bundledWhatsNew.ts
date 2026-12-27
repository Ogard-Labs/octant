import type { BundledWhatsNewAnnouncement } from "@octant/contracts/desktop-bridge";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUNDLED_ANNOUNCEMENT_FILENAME,
  loadBundledAnnouncements,
} from "./bundledWhatsNewAnnouncement";

/**
 * Local notes for the running desktop build.
 *
 * Packaged next to the binary and read from disk. Opening What's new never
 * contacts a network; a missing or unreadable file is an empty state, not a
 * fetch.
 */
export const BUNDLED_WHATS_NEW_FILENAME = "whats-new.txt" as const;
export const WHATS_NEW_STATE_FILENAME = "octant-whats-new.json" as const;

/**
 * Larger than the signed-feed summary, still small enough that a swapped
 * giant file cannot be treated as notes.
 */
export const MAX_BUNDLED_WHATS_NEW_CHARS = 32_768;

export type WhatsNewDocument =
  | { readonly kind: "notes"; readonly text: string }
  | { readonly kind: "empty" };

export type BundledWhatsNew =
  | {
      readonly kind: "notes";
      readonly version: string;
      readonly text: string;
      readonly showAfterApply: boolean;
      readonly announcements?: ReadonlyArray<BundledWhatsNewAnnouncement>;
    }
  | {
      readonly kind: "empty";
      readonly version: string;
      readonly showAfterApply: false;
    };

export function resolveBundledWhatsNewPath(options: {
  readonly packaged: boolean;
  readonly appPath: string;
  readonly moduleUrl: string;
}): string {
  return resolveBundledResourcePath(options, BUNDLED_WHATS_NEW_FILENAME);
}

/** The announcement sits beside the notes; its picture sits beside it. */
export function resolveBundledAnnouncementPath(options: {
  readonly packaged: boolean;
  readonly appPath: string;
  readonly moduleUrl: string;
}): string {
  return resolveBundledResourcePath(options, BUNDLED_ANNOUNCEMENT_FILENAME);
}

function resolveBundledResourcePath(
  options: {
    readonly packaged: boolean;
    readonly appPath: string;
    readonly moduleUrl: string;
  },
  filename: string,
): string {
  return options.packaged
    ? resolve(options.appPath, "apps/desktop/resources", filename)
    : resolve(dirname(fileURLToPath(options.moduleUrl)), "../resources", filename);
}

export function resolveWhatsNewStatePath(userDataDirectory: string): string {
  return join(userDataDirectory, WHATS_NEW_STATE_FILENAME);
}

export function parseWhatsNewDocument(raw: string): WhatsNewDocument {
  const text = raw.trim();
  if (text === "" || text.length > MAX_BUNDLED_WHATS_NEW_CHARS) return { kind: "empty" };
  return { kind: "notes", text };
}

export interface LastShownWhatsNew {
  readonly version: string;
  /** The notes read with that version; absent in a record from before it was kept. */
  readonly notes?: string;
}

/** What the notes say, short enough to remember: the same text gives the same mark. */
export function whatsNewNotesMark(document: WhatsNewDocument): string | undefined {
  return document.kind === "notes"
    ? createHash("sha256").update(document.text).digest("hex")
    : undefined;
}

export function parseLastShown(raw: string): LastShownWhatsNew | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      !("schemaVersion" in parsed) ||
      parsed.schemaVersion !== 1 ||
      !("lastShownVersion" in parsed) ||
      typeof parsed.lastShownVersion !== "string" ||
      parsed.lastShownVersion.length === 0 ||
      parsed.lastShownVersion.length > 64
    ) {
      return undefined;
    }
    const notes =
      "lastShownNotes" in parsed &&
      typeof parsed.lastShownNotes === "string" &&
      /^[0-9a-f]{64}$/.test(parsed.lastShownNotes)
        ? parsed.lastShownNotes
        : undefined;
    return { version: parsed.lastShownVersion, ...(notes === undefined ? {} : { notes }) };
  } catch {
    return undefined;
  }
}

export function encodeLastShown(shown: LastShownWhatsNew): string {
  return `${JSON.stringify({
    schemaVersion: 1,
    lastShownVersion: shown.version,
    ...(shown.notes === undefined ? {} : { lastShownNotes: shown.notes }),
  })}\n`;
}

/**
 * Whether this launch should open What's new after an applied update.
 *
 * First launch of an install records the running version and stays quiet —
 * first-run setup is not a release blog. A later version with bundled notes
 * is what the person chose to install. A version that brings the notes already
 * read stays quiet too: a card that said "New" over the same words after every
 * update taught people to dismiss it unread.
 */
export function decideWhatsNewPresentation(input: {
  readonly currentVersion: string;
  readonly lastShown: LastShownWhatsNew | undefined;
  readonly document: WhatsNewDocument;
}): {
  readonly showAfterApply: boolean;
  readonly recordOnRead: boolean;
} {
  if (input.lastShown === undefined) {
    return { showAfterApply: false, recordOnRead: true };
  }
  if (input.lastShown.version === input.currentVersion) {
    return { showAfterApply: false, recordOnRead: false };
  }
  const notes = whatsNewNotesMark(input.document);
  if (notes !== undefined && notes === input.lastShown.notes) {
    return { showAfterApply: false, recordOnRead: false };
  }
  return {
    showAfterApply: input.document.kind === "notes",
    recordOnRead: false,
  };
}

export async function loadBundledWhatsNew(options: {
  readonly currentVersion: string;
  readonly notesPath: string;
  readonly statePath: string;
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, contents: string) => Promise<void>;
  /** Without it a release carries notes only. */
  readonly announcement?: {
    readonly path: string;
    readonly readBounded: (path: string, maxBytes: number) => Promise<Uint8Array>;
  };
}): Promise<BundledWhatsNew> {
  const document = await readDocument(options.notesPath, options.readFile);
  const lastShown = await readLastShown(options.statePath, options.readFile);
  const decision = decideWhatsNewPresentation({
    currentVersion: options.currentVersion,
    lastShown,
    document,
  });
  if (decision.recordOnRead) {
    try {
      await options.writeFile(
        options.statePath,
        encodeLastShown(shownNow(options.currentVersion, document)),
      );
    } catch {
      // Remembering the version is best-effort. Failing the read would either
      // skip notes or turn every launch into a prompt.
    }
  }
  if (document.kind === "empty") {
    return { kind: "empty", version: options.currentVersion, showAfterApply: false };
  }
  // Only read when the notes are due: the pictures cross IPC as data URLs,
  // and Settings reads the same answer on every open.
  const announcements =
    decision.showAfterApply && options.announcement !== undefined
      ? await loadBundledAnnouncements({
          announcementPath: options.announcement.path,
          readBounded: options.announcement.readBounded,
        })
      : undefined;
  return {
    kind: "notes",
    version: options.currentVersion,
    text: document.text,
    showAfterApply: decision.showAfterApply,
    ...(announcements === undefined ? {} : { announcements }),
  };
}

export async function acknowledgeWhatsNew(options: {
  readonly currentVersion: string;
  readonly notesPath: string;
  readonly statePath: string;
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, contents: string) => Promise<void>;
}): Promise<void> {
  const document = await readDocument(options.notesPath, options.readFile);
  await options.writeFile(
    options.statePath,
    encodeLastShown(shownNow(options.currentVersion, document)),
  );
}

function shownNow(version: string, document: WhatsNewDocument): LastShownWhatsNew {
  const notes = whatsNewNotesMark(document);
  return { version, ...(notes === undefined ? {} : { notes }) };
}

async function readDocument(
  path: string,
  readFile: (path: string) => Promise<string>,
): Promise<WhatsNewDocument> {
  try {
    return parseWhatsNewDocument(await readFile(path));
  } catch {
    return { kind: "empty" };
  }
}

async function readLastShown(
  path: string,
  readFile: (path: string) => Promise<string>,
): Promise<LastShownWhatsNew | undefined> {
  try {
    return parseLastShown(await readFile(path));
  } catch {
    return undefined;
  }
}
