// The exact forms of the artifact library: what each key of it signs, what
// each derived key is derived for, how a locked file is filled up, and how a
// recovery code is written. Every use has a name of its own, so nothing made
// for one fits another. Hashing, signing and locking happen where the keys
// are; docs/design/connect-artifact-library.md, "Exact forms", owns the rules.

import type { ConnectLibraryStatement } from "@octant/contracts/connect-library";

/** The digest a row's first file names as the one before it. */
export const LIBRARY_FIRST = "0".repeat(64);

/** The text a computer's host identity key signs under its writing and receiving key. */
export function libraryStatementText(
  statement: Omit<ConnectLibraryStatement, "signature">,
): string {
  const { entry, number, receivingKey, writingKey } = statement;
  return ["octant/library-keys/v1", entry, String(number), writingKey, receivingKey].join("|");
}

interface LibraryPlace {
  readonly row: string;
  readonly number: number;
}

/**
 * The text that the digest of a file of either kind is made of: where it is,
 * the digest of the file before it and the one of its own text. So whoever is
 * told these of a file that is gone can check them by its digest.
 */
export const libraryPlaceText = (
  { number, previous, row }: LibraryPlace & { readonly previous: string },
  textDigest: string,
): string => ["octant/library-place/v1", row, String(number), previous, textDigest].join("|");

/** The text a row's writing key signs for a file of either kind, by its digest. */
export const libraryFileText = (digest: string): string => `octant/library-file/v1|${digest}`;

/** The text a host identity key signs to say that rows are over, by the digest of which they are. */
export const libraryOverText = (digest: string): string => `octant/library-over/v1|${digest}`;

/** The text a recovery code signs beside it, where it was at hand. */
export const libraryCodeHereText = (digest: string): string =>
  `octant/library-code-here/v1|${digest}`;

/** What each derived key is derived for. */
export const LIBRARY_KEY_USES = {
  /** Shows which lock key a file is locked with, without giving it away. */
  keyId: "octant/library-key-id/v1",
  /** The recovery code's two halves. */
  codeReceives: "octant/library-code-receive/v1",
  codeSigns: "octant/library-code-sign/v1",
  ring: ({ number, row }: LibraryPlace): string =>
    ["octant/library-ring/v1", row, String(number)].join("|"),
  seal: (
    { number, row }: LibraryPlace,
    { sealTo, sealedBy }: { readonly sealedBy: string; readonly sealTo: string },
  ): string => ["octant/library-seal/v1", row, String(number), sealedBy, sealTo].join("|"),
  lock: ({ number, row }: LibraryPlace, lockKey: string): string =>
    ["octant/library-lock/v1", row, String(number), lockKey].join("|"),
} as const;

const SMALLEST_FILE_BYTES = 4096;

/**
 * How large a locked file is made, so that its size says little: 4 KB, and
 * above that the next eighth of a power of two. At most an eighth is spent.
 */
export function libraryFileBytes(needed: number): number {
  if (needed <= SMALLEST_FILE_BYTES) return SMALLEST_FILE_BYTES;
  // The largest power of two below it.
  const step = 2 ** Math.floor(Math.log2(needed - 1)) / 8;
  return Math.ceil(needed / step) * step;
}

// The recovery code.

/** Digits and capitals without I, L, O and U, which are misread. Five bits each. */
const CODE_LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_RANDOM = 26;
const CODE_CHECK = 2;
/** Random numbers below 32 a new code takes. */
export const LIBRARY_CODE_RANDOM_LETTERS = CODE_RANDOM;

const codeCheckText = (random: string): string => `octant/library-code/v1|${random}`;

/** The first ten bits of the digest, as two letters. */
function codeCheck(digest: string): string {
  const bits = Number.parseInt(digest.slice(0, 3), 16) >> 2;
  return `${CODE_LETTERS.charAt(bits >> 5)}${CODE_LETTERS.charAt(bits & 31)}`;
}

/** The code a person writes down, seven groups of four, from its random letters. */
export function writeLibraryCode(
  random: ReadonlyArray<number>,
  digestOf: (text: string) => string,
): string {
  if (random.length !== CODE_RANDOM || random.some((at) => CODE_LETTERS.charAt(at) === "")) {
    throw new Error("A recovery code takes 26 numbers below 32.");
  }
  const letters = random.map((at) => CODE_LETTERS.charAt(at)).join("");
  const whole = `${letters}${codeCheck(digestOf(codeCheckText(letters)))}`;
  return whole.replace(/(.{4})(?=.)/g, "$1-");
}

const codeLetters = (typed: string): string =>
  typed.replace(/[\s-]/g, "").toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0");

/** Whether these are the last two groups of a code, which show that the person has it. */
export const isLibraryCodeEnd = (code: string, typed: string): boolean =>
  codeLetters(typed) === codeLetters(code).slice(-8);

/**
 * The letters its keys are worked out from, or nothing when what was typed
 * cannot be a code. Small letters, I and L for 1 and O for 0 are the same code.
 */
export function readLibraryCode(
  typed: string,
  digestOf: (text: string) => string,
): string | undefined {
  const whole = codeLetters(typed);
  if (whole.length !== CODE_RANDOM + CODE_CHECK) return undefined;
  if ([...whole].some((letter) => !CODE_LETTERS.includes(letter))) return undefined;
  const letters = whole.slice(0, CODE_RANDOM);
  return codeCheck(digestOf(codeCheckText(letters))) === whole.slice(CODE_RANDOM)
    ? letters
    : undefined;
}
