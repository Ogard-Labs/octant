// A computer's row of an artifact library as the service sees it: key files
// that are signed as they have to be, with random bytes where their keys are,
// and locked files that nobody can open.

import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign as signWith,
} from "node:crypto";
import {
  CONNECT_LIBRARY_KEY_FILE_FORMAT,
  type ConnectLibraryKeyFile,
  encodeConnectLibraryKeyFile,
} from "@octant/contracts/connect-library";
import {
  type ConnectLibraryOver,
  encodeConnectLibraryOverText,
} from "@octant/contracts/connect-library-store";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  LIBRARY_FIRST,
  libraryCodeHereText,
  libraryFileText,
  libraryOverText,
  libraryPlaceText,
  libraryStatementText,
} from "@octant/domain/connect-library-forms";
import { signText, testKey, type TestKey } from "./connect.test-support.ts";
import { LIBRARY_KEY_FILE_CRYPTO } from "./libraryKeys.ts";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** A row's writing key, or the half of a recovery code that signs. */
export class TestSigner {
  readonly publicKey: string;
  readonly #key: KeyObject;

  constructor() {
    const pair = generateKeyPairSync("ed25519");
    this.#key = pair.privateKey;
    this.publicKey = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  }

  sign(text: string): string {
    return signWith(null, Buffer.from(text), this.#key).toString("base64");
  }
}

/** A recovery code, and where it was made once it was. */
export interface TestCode {
  readonly signer: TestSigner;
  made?: { readonly row: string; readonly number: number };
}

export const testCode = (): TestCode => ({ signer: new TestSigner() });

/** Which signed list a computer is in on, and by which entry of it. */
export interface TestStanding {
  readonly identity: TestKey;
  readonly list: string;
  /** The digests of the list's entries, first to last. */
  readonly digests: ReadonlyArray<string>;
  readonly entry: string;
}

interface Says {
  /** The acceptances it gives its keys to. */
  readonly gives?: ReadonlyArray<string>;
  /** Codes that stand, and one that is made in this file. */
  readonly codes?: ReadonlyArray<TestCode>;
  readonly makes?: TestCode;
  readonly gone?: ReadonlyArray<readonly [TestCode, "replaced" | "used" | "taken-off"]>;
  /** A code that was typed on this computer. */
  readonly typed?: TestCode;
  /** Laid over the file before it is signed. */
  readonly change?: Partial<ConnectLibraryKeyFile>;
}

export class TestRow {
  readonly row: string;
  readonly statement: ConnectLibraryKeyFile["statement"];
  readonly standing: TestStanding;
  readonly #writes = new TestSigner();

  constructor(standing: TestStanding, number = 1) {
    this.standing = standing;
    this.row = LIBRARY_KEY_FILE_CRYPTO.rowOf(this.#writes.publicKey);
    const said = {
      entry: standing.entry,
      number,
      writingKey: this.#writes.publicKey,
      receivingKey: testKey().spki,
    } as Omit<ConnectLibraryKeyFile["statement"], "signature">;
    const signature = signText(standing.identity, libraryStatementText(said));
    this.statement = { ...said, signature } as ConnectLibraryKeyFile["statement"];
  }

  keys(number: number, says: Says = {}): Uint8Array {
    const { change, codes = [], gives = [], gone = [], makes, typed } = says;
    const { digests, list } = this.standing;
    if (makes !== undefined) makes.made = { row: this.row, number };
    const sealed = () => ({
      sealedBy: testKey().spki,
      sealed: randomBytes(60).toString("base64url"),
    });
    const first = { number: 0, digest: LIBRARY_FIRST };
    const text = encodeConnectLibraryKeyFile({
      format: CONNECT_LIBRARY_KEY_FILE_FORMAT,
      row: this.row,
      number,
      previous: number === 1 ? LIBRARY_FIRST : digest("the one before"),
      previousKeys: number === 1 ? first : { number: 1, digest: digest("the one before") },
      list: { id: list, entries: digests.length, last: digests.at(-1) ?? "" },
      statement: this.statement,
      lockKey: digest(this.row),
      ring: randomBytes(48).toString("base64url"),
      receivers: gives.map((entry) => ({ entry, statement: 1, ...sealed() })),
      knows: [],
      stopped: [],
      tookOff: [],
      codes: [...codes, ...(makes === undefined ? [] : [makes])].map(({ made, signer }) => ({
        signs: signer.publicKey,
        receives: testKey().spki,
        made: made ?? { row: this.row, number },
        ...sealed(),
      })),
      codesGone: gone.map(([{ signer }, why]) => ({ signs: signer.publicKey, why })),
      ...change,
    } as ConnectLibraryKeyFile);
    const { previous } = JSON.parse(text) as ConnectLibraryKeyFile;
    const its = digest(libraryPlaceText({ row: this.row, number, previous }, digest(text)));
    const code = (makes ?? typed)?.signer;
    return Buffer.from(
      JSON.stringify({
        text,
        signature: this.#writes.sign(libraryFileText(its)),
        ...(code === undefined
          ? {}
          : { code: { signs: code.publicKey, signature: code.sign(libraryCodeHereText(its)) } }),
      }),
    );
  }
}

/** A locked file of any size that one may have. */
export const lockedFile = (size = 4096): Uint8Array =>
  Buffer.concat([Buffer.from("octlib/1"), randomBytes(size - 8)]);

/** That these rows are over, by the computer that is in there. */
export function rowsAreOver(
  { entry, identity, list }: TestStanding,
  rows: ReadonlyArray<string>,
  at: number,
): ConnectLibraryOver {
  const over = {
    format: "octant.library-over/1",
    list,
    by: entry,
    rows: rows.map((row) => ({ row, number: 0 })),
    at: decodeUtcTimestamp(new Date(at).toISOString()),
  } as unknown as ConnectLibraryOver["over"];
  const text = libraryOverText(digest(encodeConnectLibraryOverText(over)));
  return { over, signature: signText(identity, text) as ConnectLibraryOver["signature"] };
}
