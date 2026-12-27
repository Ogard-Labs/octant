// Whether a key file of an artifact library is right by itself: in the one
// form there is, in its place, signed by the key its row is named after, and
// stated by the computer that the signed list let in. A computer and Octant
// Connect both ask this, each with the cryptography it has;
// docs/design/connect-artifact-library.md, "A key file", owns the rules.

import {
  decodeConnectLibraryKeyFile,
  decodeConnectLibraryStoredKeyFile,
  type ConnectLibraryKeyFile,
  type ConnectLibraryStoredKeyFile,
} from "@octant/contracts/connect-library";
import {
  LIBRARY_FIRST,
  libraryCodeHereText,
  libraryFileText,
  libraryPlaceText,
  libraryStatementText,
} from "./connectLibraryForms";
import type { LibraryFile } from "./connectLibraryRows";

export interface LibraryKeyFileCrypto {
  /** SHA-256, lowercase hex. */
  readonly digestOf: (text: string) => string;
  /** The row that a writing key names. */
  readonly rowOf: (writingKey: string) => string;
  readonly isSigningKey: (publicKey: string) => boolean;
  readonly isReceivingKey: (publicKey: string) => boolean;
  /** Whether a row's key, or a recovery code's, signed this, written the one way there is. */
  readonly holds: (publicKey: string, text: string, signature: string) => boolean;
  /** The same for a host identity key. */
  readonly holdsByHost: (publicKey: string, text: string, signature: string) => boolean;
}

export type ReadLibraryKeyFile =
  | {
      readonly kind: "good";
      readonly file: LibraryFile & { readonly holds: { readonly kind: "keys" } };
      readonly keys: ConnectLibraryKeyFile;
    }
  | { readonly kind: "broken" }
  /** It names an acceptance that is on none of the lists held here, so nobody can say yet. */
  | { readonly kind: "unknown-computer" };

interface Place {
  readonly row: string;
  readonly number: number;
}

/** A row begins with a key file, and each file names the one before it and the key file before it. */
function isInItsPlace({ number, previous, previousKeys }: ConnectLibraryKeyFile): boolean {
  const isFirst = number === 1;
  return (
    (previous === LIBRARY_FIRST) === isFirst &&
    (previousKeys.digest === LIBRARY_FIRST) === isFirst &&
    (previousKeys.number === 0) === isFirst &&
    previousKeys.number < number &&
    (previousKeys.number !== number - 1 || previousKeys.digest === previous)
  );
}

/**
 * A code that is made in a file signs that file, so the service cannot take
 * its signature away without the file being missed.
 */
function hasItsCode(
  { codes, number, row }: ConnectLibraryKeyFile,
  code: ConnectLibraryStoredKeyFile["code"],
): boolean {
  const made = codes.filter((each) => each.made.row === row && each.made.number === number);
  return made.every(({ signs }) => signs === code?.signs);
}

/** `identityOf` gives the host identity key that a list entry let in, for a computer. */
export function readLibraryKeyFile(
  stored: unknown,
  place: Place,
  crypto: LibraryKeyFileCrypto,
  identityOf: (entry: string) => string | undefined,
): ReadLibraryKeyFile {
  let read: { readonly stored: ConnectLibraryStoredKeyFile; readonly keys: ConnectLibraryKeyFile };
  try {
    const decoded = decodeConnectLibraryStoredKeyFile(stored);
    read = { stored: decoded, keys: decodeConnectLibraryKeyFile(decoded.text) };
  } catch {
    return { kind: "broken" };
  }
  const { code, signature, text } = read.stored;
  const { keys } = read;
  const { statement } = keys;
  const { writingKey } = statement;
  const digest = crypto.digestOf(libraryPlaceText(keys, crypto.digestOf(text)));
  const isRight =
    keys.row === place.row &&
    keys.number === place.number &&
    isInItsPlace(keys) &&
    hasItsCode(keys, code) &&
    crypto.isSigningKey(writingKey) &&
    crypto.rowOf(writingKey) === place.row &&
    crypto.holds(writingKey, libraryFileText(digest), signature) &&
    crypto.isReceivingKey(statement.receivingKey) &&
    keys.codes.every(
      ({ receives, signs }) => crypto.isSigningKey(signs) && crypto.isReceivingKey(receives),
    ) &&
    [...keys.receivers, ...keys.codes].every(({ sealedBy }) => crypto.isReceivingKey(sealedBy)) &&
    (code === undefined ||
      (crypto.isSigningKey(code.signs) &&
        crypto.holds(code.signs, libraryCodeHereText(digest), code.signature)));
  if (!isRight) return { kind: "broken" };
  const publicKey = identityOf(statement.entry);
  if (publicKey === undefined) return { kind: "unknown-computer" };
  if (!crypto.holdsByHost(publicKey, libraryStatementText(statement), statement.signature)) {
    return { kind: "broken" };
  }
  const { list, number, previous } = keys;
  return {
    kind: "good",
    keys,
    file: { number, digest, previous, list, holds: { kind: "keys", keys, code: code?.signs } },
  };
}
