// The exact forms of a shared artifact: what each key signs, what each derived
// key and name is made from, how large a locked file is, and how an invitation
// is written. Every use has a name of its own, so nothing made for one fits
// another. Hashing, signing and locking happen where the keys are;
// docs/design/connect-shared-artifacts.md, "Exact forms", owns the rules.

import type { ConnectSharedCard, ConnectSharedStatement } from "@octant/contracts/connect-shared";
import { libraryFileBytes } from "./connectLibraryForms";

/** The digest that the first entry of a book names as the one before it. */
export const SHARED_FIRST = "0".repeat(64);

const joined = (...parts: ReadonlyArray<string | number>): string => parts.join("|");

// Cards.

/** The text whose digest is a card's name. */
export const sharedCardText = ({ receives, signs }: ConnectSharedCard): string =>
  joined("octant/share-card/v1", signs, receives);

/** The text a computer's host identity key signs for its card, by the card's name. */
export const sharedStatementText = (
  { entry, knows, number }: Pick<ConnectSharedStatement, "entry" | "knows" | "number">,
  card: string,
): string => joined("octant/share-card-of/v1", entry, number, card, ...knows);

/** How a card's number is worked out from its name: slowly, so that no other card is made to fit. */
export const SHARED_NUMBER = {
  salt: "octant/share-number/v1",
  rounds: 65_536,
  bytes: 16,
} as const;

/** Twenty digits in groups of four, from the bytes that the card's name gives. */
export function writeSharedNumber(bytes: Uint8Array): string {
  if (bytes.length !== SHARED_NUMBER.bytes) throw new Error("A card's number takes 16 bytes.");
  const whole = bytes.reduce((sum, byte) => sum * 256n + BigInt(byte), 0n);
  const digits = String(whole % 10n ** 20n).padStart(20, "0");
  return digits.replace(/(.{4})(?=.)/g, "$1 ");
}

// Entries and keys.

/** The text a card signs for an entry, by the digest of the entry's text. */
export const sharedEntryText = (digest: string): string => joined("octant/share-entry/v1", digest);

interface SharedKeyPlace {
  readonly share: string;
  readonly number: number;
}

/** What each derived key is derived for. */
export const SHARED_KEY_USES = {
  /** Shows which key it is, without giving it away. */
  key: ({ number, share }: SharedKeyPlace): string => joined("octant/share-key/v1", share, number),
  seal: (
    { number, share }: SharedKeyPlace,
    { card, sealedBy }: { readonly sealedBy: string; readonly card: string },
  ): string => joined("octant/share-seal/v1", share, number, sealedBy, card),
  ring: ({ number, share }: SharedKeyPlace): string =>
    joined("octant/share-ring/v1", share, number),
  words: ({ number, share }: SharedKeyPlace): string =>
    joined("octant/share-words/v1", share, number),
  text: ({ number, share }: SharedKeyPlace): string =>
    joined("octant/share-text/v1", share, number),
  /** Which piece it is counts from 0. */
  piece: (share: string, piece: number): string => joined("octant/share-piece/v1", share, piece),
} as const;

// Files.

/** What a file begins with. A version's has its salt after that. */
export const SHARED_FILE_START = "octshr/1";
/** A name is filled up to this, so that its length says nothing. */
export const SHARED_NAME_BYTES = 256;
/** An offer and an answer as well. */
export const SHARED_NOTE_BYTES = 2_048;

/** How large the inside of a locked file is made: as the library's. */
export const sharedFilledBytes = (needed: number): number => libraryFileBytes(needed);

/** The text whose digest is the description of a thing that a version shows. */
export const sharedThingText = (
  share: string,
  thing: { readonly sha256: string; readonly bytes: number; readonly secret: string },
): string => joined("octant/share-thing/v1", share, thing.sha256, thing.bytes, thing.secret);

// Marks and names that only the owner's computers can tell the meaning of.

/** The text of the mark by which the owner's computers find the artifact among their own. */
export const sharedMarkText = (share: string, canvasId: string): string =>
  joined("octant/share-artifact/v1", share, canvasId);

/** The text of the mark by which they find a version of theirs. */
export const sharedOwnVersionText = (share: string, versionId: string): string =>
  joined("octant/share-own-version/v1", share, versionId);

/** The text that the id of a version that was taken in is made from. */
export const sharedTakenInText = (share: string, entry: string): string =>
  joined("octant/share-taken-in/v1", share, entry);

/** The text that the id of a version is made from that puts two together which were made at once. */
export const sharedMergedText = (
  share: string,
  { base, first, second }: Readonly<Record<"base" | "first" | "second", string>>,
): string => joined("octant/share-merged/v1", share, base, first, second);

/** What in an artifact points home. Those that a version shows are called as their names begin. */
export type ConnectSharedPlaceKind =
  | "source"
  | "canvas"
  | "thread"
  | "version"
  | "file"
  | "generated-image"
  | "browser-capture"
  | "video"
  | "project-file"
  | "kept-image";

/** The text that the name is made from which stands for something that points home. */
export const sharedPlaceText = (
  { canvasId, share }: { readonly share: string; readonly canvasId: string },
  kind: ConnectSharedPlaceKind,
  name: string,
): string => joined("octant/share-place/v1", share, canvasId, kind, name);

/** The first 16 bytes of a digest, written as an id. */
export function sharedIdOf(digest: string): string {
  const [, ...parts] = /^(.{8})(.{4})(.{4})(.{4})(.{12})/.exec(digest) ?? [];
  if (parts.length === 0) throw new Error("An id is made from a digest.");
  return parts.join("-");
}

// An invitation.

export interface ConnectInvitationCode {
  /** The Connect address that it belongs to. */
  readonly address: string;
  /** 32 random bytes, base64url. */
  readonly random: string;
}

const RANDOM_LETTERS = 43;
const CHECK_LETTERS = 4;
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** What an invitation's name and its key are derived for, from its random bytes. */
export const SHARED_INVITATION_USES = {
  name: (address: string): string => joined("octant/share-invitation-name/v1", address),
  key: (address: string): string => joined("octant/share-invitation-key/v1", address),
  /** The random bytes, sealed to another of the owner's computers. */
  seal: (
    invitation: string,
    { card, sealedBy }: { readonly sealedBy: string; readonly card: string },
  ): string => joined("octant/share-invitation-seal/v1", invitation, sealedBy, card),
} as const;

/** The text a card signs for an offer or an answer, by the digest of its text. */
export const sharedNoteText = (
  note: "offer" | "answer",
  invitation: string,
  digest: string,
): string => joined(`octant/share-${note}/v1`, invitation, digest);

/** The first 24 bits of a digest, as four letters. */
function codeCheck(
  { address, random }: ConnectInvitationCode,
  digestOf: (text: string) => string,
): string {
  const bits = Number.parseInt(
    digestOf(joined("octant/share-invitation/v1", address, random)).slice(0, 6),
    16,
  );
  return [18, 12, 6, 0].map((by) => BASE64URL.charAt((bits >> by) & 63)).join("");
}

const CODE_START = "octant-share";

/**
 * The code in an invitation. Its brackets and its words show where it begins
 * and ends, and no mail or chat program makes a link of it.
 */
export function writeSharedCode(
  code: ConnectInvitationCode,
  digestOf: (text: string) => string,
): string {
  if (code.random.length !== RANDOM_LETTERS) throw new Error("A code takes 32 random bytes.");
  const address = letters(new TextEncoder().encode(code.address));
  return `[${CODE_START} ${code.random}${address}${codeCheck(code, digestOf)}]`;
}

/**
 * Finds the code in whatever was pasted: the whole message, or the code alone.
 * Line breaks, spaces and quote marks that a mail program put into it are no
 * part of it. Nothing when there is none, or when it was copied wrong.
 */
export function readSharedCode(
  pasted: string,
  digestOf: (text: string) => string,
): ConnectInvitationCode | undefined {
  const inBrackets = new RegExp(`\\[[\\s>]*${CODE_START}([^\\]]*)\\]`, "u").exec(pasted)?.[1];
  const written = (inBrackets ?? pasted).replace(/[\s>]/gu, "");
  const alone = written.startsWith(CODE_START) ? written.slice(CODE_START.length) : written;
  if (!/^[A-Za-z0-9_-]+$/u.test(alone)) return undefined;
  const random = alone.slice(0, RANDOM_LETTERS);
  const address = textOf(alone.slice(RANDOM_LETTERS, -CHECK_LETTERS));
  if (address === undefined || address === "") return undefined;
  const code = { address, random };
  return codeCheck(code, digestOf) === alone.slice(-CHECK_LETTERS) ? code : undefined;
}

/** Bytes as base64url, which a browser and a computer write alike. */
function letters(bytes: Uint8Array): string {
  let out = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const [one = 0, two = 0, three = 0] = bytes.slice(at, at + 3);
    const bits = (one << 16) | (two << 8) | three;
    const count = Math.min(bytes.length - at, 3) + 1;
    for (let letter = 0; letter < count; letter += 1) {
      out += BASE64URL.charAt((bits >> (18 - 6 * letter)) & 63);
    }
  }
  return out;
}

/** The text that these letters say, if they are written the one way there is. */
function textOf(written: string): string | undefined {
  const bytes: number[] = [];
  let bits = 0;
  let held = 0;
  for (const letter of written) {
    bits = ((bits << 6) | BASE64URL.indexOf(letter)) & 0xffff;
    held += 6;
    if (held < 8) continue;
    held -= 8;
    bytes.push((bits >> held) & 255);
  }
  const all = Uint8Array.from(bytes);
  if (letters(all) !== written) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(all);
  } catch {
    return undefined;
  }
}
