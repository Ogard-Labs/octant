// Builds the fixed examples of the artifact library, for a reader in another
// codebase: `docs/design/connect-artifact-library.md`, "Exact forms". The keys
// in them are made from names and protect nothing. The checked-in copy is
// `docs/design/fixtures/connect-library/vectors.json`. Seals and salts are
// random, so each build of it differs and only what it says stays the same.

import {
  createCipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  sign,
  type KeyObject,
} from "node:crypto";
import { deflateRawSync } from "node:zlib";
import {
  CONNECT_LIBRARY_MAX_ENCLOSED_BYTES,
  CONNECT_LIBRARY_MAX_TEXT_BYTES,
  CONNECT_LIBRARY_PIECE_BYTES,
  decodeConnectLibraryLockedText,
  type ConnectLibraryKeyFile,
  type ConnectLibraryLockedText,
  type ConnectLibraryStatement,
  type ConnectLibraryStoredKeyFile,
} from "@octant/contracts/connect-library";
import type { ReplicaInstanceId } from "@octant/contracts/replica-entry";
import {
  LIBRARY_FIRST,
  libraryCodeHereText,
  libraryFileText,
  libraryPlaceText,
  libraryStatementText,
  writeLibraryCode,
} from "@octant/domain/connect-library-forms";
import type { LibraryKeyFilePlan } from "@octant/domain/connect-library-writing";
import { buildArtifactFormatVectors } from "../../replica/artifactFormatVectors.test-support";
import { replicaInstanceIdOf } from "../../replica/replicaDeviceKeyService";
import type { ConnectSealKey } from "../connectSeal";
import { libraryNoteOf, lockLibraryFile, writeLibraryKeyFile } from "./connectLibraryFiles";
import {
  libraryCodeKeys,
  libraryLockKeyOf,
  type LibraryLockKey,
  type LibrarySigner,
} from "./connectLibraryKeys";

export const CONNECT_LIBRARY_VECTORS_KIT = 2;

export interface ConnectLibraryVectorComputer {
  readonly name: string;
  /** The digest of the list entry that let it in. */
  readonly entry: string;
  readonly host: { readonly scalar: string; readonly publicKey: string };
  readonly row: string;
  readonly writing: { readonly seed: string; readonly publicKey: string };
  readonly receiving: { readonly scalar: string; readonly publicKey: string };
  readonly statement: ConnectLibraryStatement;
}

export interface ConnectLibraryVectorRefusal {
  readonly name: string;
  readonly row: string;
  readonly number: number;
  readonly why: "broken" | "no-key" | "unknown-computer";
  readonly file:
    | { readonly keys: ConnectLibraryStoredKeyFile }
    | { readonly locked: string /* base64 */ };
}

export interface ConnectLibraryVectors {
  readonly kit: number;
  readonly code: {
    readonly written: string;
    /** The same code, as a person may type it. */
    readonly typed: ReadonlyArray<string>;
    readonly mistyped: ReadonlyArray<string>;
    readonly signs: string;
    readonly receives: string;
  };
  readonly computers: ReadonlyArray<ConnectLibraryVectorComputer>;
  readonly lockKeys: ReadonlyArray<{ readonly key: string; readonly id: string }>;
  readonly keyFiles: ReadonlyArray<{
    readonly row: string;
    readonly number: number;
    readonly digest: string;
    readonly stored: ConnectLibraryStoredKeyFile;
    /** Who opens the ring, by a computer's name or "code", and the lock keys in it. */
    readonly opens: ReadonlyArray<{
      readonly by: string;
      readonly lockKeys: ReadonlyArray<string>;
    }>;
  }>;
  readonly lockedFiles: ReadonlyArray<{
    readonly row: string;
    readonly number: number;
    readonly digest: string;
    readonly bytes: number;
    readonly locked: string;
    readonly text: string;
    /** What follows the text of a piece, as base64. */
    readonly data?: string;
  }>;
  readonly refused: ReadonlyArray<ConnectLibraryVectorRefusal>;
}

const sha256 = (text: string | Uint8Array): Buffer => createHash("sha256").update(text).digest();
const named = (what: string): Buffer => sha256(`octant artifact library example: ${what}`);

/** An Ed25519 key from its seed, apart from the code that is tested. */
export function exampleSigner(seed: Uint8Array): LibrarySigner {
  const privateKey = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
    format: "der",
    type: "pkcs8",
  });
  const der = createPublicKey(privateKey.export({ format: "pem", type: "pkcs8" })).export({
    format: "der",
    type: "spki",
  });
  return {
    publicKey: der.toString("base64"),
    sign: (text) => sign(null, Buffer.from(text, "utf8"), privateKey).toString("base64"),
  };
}

/** A P-256 key from its number, apart from the code that is tested. */
export function exampleCurveKey(scalar: Uint8Array): ConnectSealKey {
  const curve = createECDH("prime256v1");
  curve.setPrivateKey(scalar);
  const point = curve.getPublicKey();
  const [d, x, y] = [scalar, point.subarray(1, 33), point.subarray(33)].map((part) =>
    Buffer.from(part).toString("base64url"),
  );
  const prefix = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");
  return {
    privateKey: createPrivateKey({
      key: { kty: "EC", crv: "P-256", ...(d && x && y ? { d, x, y } : {}) },
      format: "jwk",
    }),
    publicKey: Buffer.concat([prefix, point]).toString("base64url"),
  };
}

export const exampleHostSignature = (privateKey: KeyObject, text: string): string =>
  sign("sha256", Buffer.from(text, "utf8"), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");

function computer(name: string, entry: string, number = 1): ConnectLibraryVectorComputer {
  const [host, writing, receiving] = ["host", "writing", "receiving"].map((what) =>
    named(`${name} ${what}`),
  ) as [Buffer, Buffer, Buffer];
  const hostKey = exampleCurveKey(host);
  const writes = exampleSigner(writing);
  const receives = exampleCurveKey(receiving);
  const unsigned = {
    entry,
    number,
    writingKey: writes.publicKey,
    receivingKey: receives.publicKey,
  };
  const signature = exampleHostSignature(hostKey.privateKey, libraryStatementText(unsigned));
  return {
    name,
    entry,
    host: { scalar: host.toString("hex"), publicKey: hostKey.publicKey },
    row: replicaInstanceIdOf(writes.publicKey),
    writing: { seed: writing.toString("hex"), publicKey: writes.publicKey },
    receiving: { scalar: receiving.toString("hex"), publicKey: receives.publicKey },
    statement: { ...unsigned, signature },
  };
}

/** Locks what is given and nothing else, whether or not it is as it should be. */
export function lockByHand(input: {
  readonly plain: Uint8Array;
  readonly row: string;
  readonly number: number;
  readonly lockKey: LibraryLockKey;
}): Buffer {
  const { lockKey, number, plain, row } = input;
  const salt = named("salt");
  const place = `octant/library-lock/v1|${row}|${String(number)}|${lockKey.id}`;
  const key = Buffer.from(hkdfSync("sha256", lockKey.key, salt, place, 32));
  const cipher = createCipheriv("aes-256-gcm", key, Buffer.alloc(12));
  cipher.setAAD(Buffer.from(place, "utf8"));
  const body = [cipher.update(plain), cipher.final()];
  const head = [Buffer.from("octlib/1", "ascii"), Buffer.from(lockKey.id, "hex"), salt];
  return Buffer.concat([...head, ...body, cipher.getAuthTag()]);
}

/** The digest of a file by what its own text says of its place, whether or not that is right. */
export function digestByHand(text: string, data: Uint8Array = new Uint8Array()): string {
  const place = JSON.parse(text) as { row: string; number: number; previous: string };
  const whole = Buffer.concat([Buffer.from(text, "utf8"), data]);
  return sha256(libraryPlaceText(place, sha256(whole).toString("hex"))).toString("hex");
}

/** What stands inside a locked file, made by hand from any text. */
export function plainByHand(
  text: string,
  signer: LibrarySigner,
  odd: {
    /** What follows the text. */
    readonly data?: Uint8Array;
    readonly length?: number;
    readonly after?: Uint8Array;
    readonly packedMore?: Uint8Array;
    readonly bytes?: number;
  } = {},
): Buffer {
  const whole = Buffer.concat([Buffer.from(text, "utf8"), odd.data ?? Buffer.alloc(0)]);
  const packed = Buffer.concat([deflateRawSync(whole), odd.packedMore ?? Buffer.alloc(0)]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(odd.length ?? packed.byteLength);
  const signed = libraryFileText(digestByHand(text, odd.data));
  const signature = Buffer.from(signer.sign(signed), "base64");
  const all = Buffer.concat([length, packed, signature, odd.after ?? Buffer.alloc(0)]);
  return Buffer.concat([all, Buffer.alloc(Math.max(0, (odd.bytes ?? 4096) - 88 - all.byteLength))]);
}

/** A sample entry of the replica format, as one computer of these examples would write it. */
export function exampleEntry(
  kind: "artifact-version" | "canvas-comment",
  at: { readonly row: string; readonly number: number; readonly publicKey: string },
): unknown {
  const { store } = buildArtifactFormatVectors();
  const found = store
    .filter(({ key }) => key.endsWith(".json"))
    .map(({ text }) => JSON.parse(text) as { kind: string; origin: object })
    .find((entry) => entry.kind === kind);
  if (found === undefined) throw new Error(`The sample store holds no ${kind}.`);
  const { number, publicKey, row } = at;
  return {
    ...found,
    origin: { ...found.origin, instanceId: row, sequence: number, publicKey },
  };
}

const flipped = (bytes: Uint8Array, at: number): Buffer => {
  const twin = Buffer.from(bytes);
  const index = at < 0 ? twin.byteLength + at : at;
  twin[index] = (twin[index] ?? 0) ^ 1;
  return twin;
};

export function buildConnectLibraryVectors(): ConnectLibraryVectors {
  const list = {
    id: named("list").toString("hex"),
    entries: 2,
    last: named("south in").toString("hex"),
  };
  const north = computer("north", list.id);
  const south = computer("south", list.last);
  const [writes, others] = [north, south].map(({ writing }) =>
    exampleSigner(Buffer.from(writing.seed, "hex")),
  ) as [LibrarySigner, LibrarySigner];
  const [first, second, unknown] = ["first", "second", "unknown"].map((name) =>
    libraryLockKeyOf(named(`${name} lock key`)),
  ) as [LibraryLockKey, LibraryLockKey, LibraryLockKey];

  const written = writeLibraryCode(
    [...named("code").subarray(0, 26)].map((byte) => byte % 32),
    (text) => sha256(text).toString("hex"),
  );
  const code = libraryCodeKeys(written);
  if (code === undefined) throw new Error("The example's recovery code cannot be read.");

  const place = {
    row: north.row,
    previous: LIBRARY_FIRST,
    previousKeys: { number: 0, digest: LIBRARY_FIRST },
  };
  const says: Omit<LibraryKeyFilePlan, "lockKey" | "when"> = {
    ring: [],
    receivers: [{ entry: south.entry, statement: 1, receivingKey: south.receiving.publicKey }],
    knows: [north.entry, south.entry].sort(),
    stopped: [],
    tookOff: [],
    codes: [],
    codesGone: [],
  };
  const begins = writeLibraryKeyFile({
    place: { ...place, number: 1 },
    list,
    statement: north.statement,
    says,
    lockKey: first,
    lockKeys: [first],
    writes,
  });
  const lockedText = (number: number, previous: string, holds: object): ConnectLibraryLockedText =>
    decodeConnectLibraryLockedText(
      `${JSON.stringify(
        {
          format: "octant.library-file/1",
          row: north.row,
          number,
          previous,
          list,
          seen: [],
          ...holds,
        },
        null,
        2,
      )}\n`,
    );
  const entryAt = (kind: Parameters<typeof exampleEntry>[0], number: number) =>
    exampleEntry(kind, { row: north.row, number, publicKey: north.writing.publicKey });
  const lock = (text: ConnectLibraryLockedText, lockKey: LibraryLockKey, data?: Buffer) => {
    const locked = lockLibraryFile({ text, data, lockKey, writes });
    if (locked === undefined) throw new Error("An example is larger than a locked file may be.");
    return { ...locked, text };
  };
  const small = lock(lockedText(2, begins.digest, { entry: entryAt("canvas-comment", 2) }), first);
  // Text that does not get smaller, so that the file goes past the smallest size.
  const gone = [libraryNoteOf(small.text)];
  let previous = named("south 1").toString("hex");
  for (let number = 2; number < 242; number += 1) {
    const text = named(`file ${String(number)}`).toString("hex");
    const file = { row: south.row as ReplicaInstanceId, number, previous, text };
    gone.push(file);
    previous = sha256(libraryPlaceText(file, text)).toString("hex");
  }
  const artifact = {
    canvasId: "3f0c2d5e-8a41-4b7c-9d26-51e7a8b0c4f2",
    hostId: north.row,
    projectName: "Examples",
  };
  const withCode = writeLibraryKeyFile({
    place: {
      row: north.row,
      number: 3,
      previous: small.digest,
      previousKeys: { number: 1, digest: begins.digest },
    },
    list,
    statement: north.statement,
    says: {
      ...says,
      ring: [first.id],
      stopped: [
        {
          row: south.row,
          number: 1,
          digest: named("south 1").toString("hex"),
          keys: { number: 1, digest: named("south 1").toString("hex") },
          kind: "end",
        },
      ],
      codes: [
        {
          signs: code.signs.publicKey,
          receives: code.receives.publicKey,
          made: { row: north.row, number: 3 },
        },
      ],
    },
    lockKey: second,
    // One that no row names is had and not handed on.
    lockKeys: [unknown, second, first],
    writes,
    code: code.signs,
  });
  const stepped = lock(lockedText(4, withCode.digest, { gone: { artifact, files: gone } }), second);
  // A picture that a version shows: which one it is, and then the picture itself.
  const picture = Buffer.concat(
    Array.from({ length: 160 }, (_, at) => named(`picture ${String(at)}`)),
  );
  const { canvasId } = artifact;
  const thing = { sha256: sha256(picture).toString("hex"), bytes: picture.byteLength };
  const shows = {
    format: "octant.library-enclosure/1",
    shows: {
      canvasId,
      versionId: "9b1d6c3a-27e4-4f58-8c0b-6a5d41f7e902",
      things: [{ name: "project-file:shots/before.png", ...thing }],
    },
  };
  const isPiece = {
    format: "octant.library-enclosure/1",
    piece: { canvasId, ...thing, from: 0 },
  };
  const shown = lock(lockedText(5, stepped.digest, shows), second);
  const piece = lock(lockedText(6, shown.digest, isPiece), second, picture);

  // The damaged twins.
  const refused: ConnectLibraryVectorRefusal[] = [];
  const refuse = (
    name: string,
    file: ConnectLibraryVectorRefusal["file"],
    at: {
      readonly row?: string;
      readonly number?: number;
      readonly why?: "no-key" | "unknown-computer";
    } = {},
  ) =>
    refused.push({
      name,
      row: at.row ?? north.row,
      number: at.number ?? ("keys" in file ? 1 : 2),
      why: at.why ?? "broken",
      file,
    });
  const { stored } = begins;
  /** Changed, and then signed again as its writer would. */
  const again = (
    change: (file: ConnectLibraryKeyFile) => object,
    { keys } = begins,
  ): { readonly keys: ConnectLibraryStoredKeyFile } =>
    signedKeys(`${JSON.stringify({ ...keys, ...change(keys) }, null, 2)}\n`, writes);
  const signedKeys = (text: string, signer: LibrarySigner) => ({
    keys: { text, signature: signer.sign(libraryFileText(digestByHand(text))) },
  });
  refuse("a key file at another number", { keys: stored }, { number: 2 });
  refuse("a key file in another row", { keys: stored }, { row: south.row });
  refuse(
    "a key file that says another row inside",
    again(() => ({ row: south.row })),
  );
  refuse(
    "a key file in a row that is not named after its writing key",
    again(() => ({ row: south.row })),
    { row: south.row },
  );
  refuse("a key file with one letter changed after it was signed", {
    keys: { ...stored, text: stored.text.replace(begins.keys.lockKey, second.id) },
  });
  refuse("a key file signed by another row's key", signedKeys(stored.text, others));
  refuse("a key file with a signature written another way", {
    keys: { ...stored, signature: spareBits(stored.signature) },
  });
  refuse("a key file that is not in its one form", signedKeys(`${stored.text}\n`, writes));
  refuse(
    "a key file with something more in it",
    again(() => ({ more: true })),
  );
  refuse(
    "a key file with another computer's statement",
    again(() => ({ statement: south.statement })),
  );
  refuse(
    "a key file whose statement was made for another acceptance",
    again(({ statement }) => ({ statement: { ...statement, entry: south.entry } })),
  );
  refuse(
    "a key file whose statement has another number",
    again(({ statement }) => ({ statement: { ...statement, number: 2 } })),
  );
  refuse(
    "a key file whose computer is on no list",
    again(({ statement }) => {
      const changed = { ...statement, entry: named("nobody").toString("hex") };
      return { statement: changed };
    }),
    { why: "unknown-computer" },
  );
  const oddReceiving = {
    entry: north.entry,
    number: 1,
    writingKey: north.writing.publicKey,
    receivingKey: hybrid(north.receiving.scalar),
  };
  const northHost = exampleCurveKey(Buffer.from(north.host.scalar, "hex"));
  refuse(
    "a key file with a receiving key written in another form",
    again(() => ({
      statement: {
        ...oddReceiving,
        signature: exampleHostSignature(northHost.privateKey, libraryStatementText(oddReceiving)),
      },
    })),
  );
  refuse(
    "a key file with a recovery code whose receiving key is written in another form",
    again(() => ({
      codes: withCode.keys.codes.map((each) => ({
        ...each,
        receives: hybrid(south.receiving.scalar),
      })),
    })),
  );
  refuse(
    "a key file with a recovery code's signature on another file",
    {
      keys: {
        ...withCode.stored,
        code: {
          signs: code.signs.publicKey,
          signature: code.signs.sign(libraryCodeHereText(begins.digest)),
        },
      },
    },
    { number: 3 },
  );

  // The service holds the code's signature beside the file, so it could take it away.
  const { code: signedByCode, ...withoutCode } = withCode.stored;
  refuse(
    "a key file that a recovery code was made in, without that code's signature",
    { keys: withoutCode },
    { number: 3 },
  );
  refuse(
    "a key file that a recovery code was made in, signed by another code",
    {
      keys: {
        ...withoutCode,
        code: {
          signs: others.publicKey,
          signature: others.sign(libraryCodeHereText(withCode.digest)),
        },
      },
    },
    { number: 3 },
  );
  refuse(
    "a key file with a recovery code's signature written another way",
    {
      keys: {
        ...withoutCode,
        code: {
          signs: code.signs.publicKey,
          signature: spareBits(signedByCode?.signature ?? ""),
        },
      },
    },
    { number: 3 },
  );
  refuse(
    "a key file with a statement whose signature is written another way",
    again(({ statement }) => ({
      statement: { ...statement, signature: spareBits(statement.signature) },
    })),
  );
  refuse(
    "a key file with a ring key sealed by a key that is written in another form",
    again(({ receivers }) => ({
      receivers: receivers.map((each) => ({
        ...each,
        sealedBy: hybrid(south.receiving.scalar),
      })),
    })),
  );
  const digest = named("another").toString("hex");
  const third = (change: object) => again(() => ({ codes: [], ...change }), withCode);
  refuse(
    "a first file that names one before it",
    again(() => ({ previous: digest })),
  );
  refuse(
    "a first file that names a key file before it",
    again(() => ({ previousKeys: { number: 1, digest } })),
  );
  refuse("a later key file that names none before it", third({ previous: LIBRARY_FIRST }), {
    number: 3,
  });
  refuse(
    "a later key file that names no key file before it",
    third({ previousKeys: { number: 0, digest: LIBRARY_FIRST } }),
    { number: 3 },
  );
  for (const previousKeys of [
    { number: 0, digest },
    { number: 1, digest: LIBRARY_FIRST },
  ]) {
    const what = previousKeys.number === 0 ? "without its number" : "without its digest";
    refuse(`a key file that names the key file before it ${what}`, third({ previousKeys }), {
      number: 3,
    });
  }
  refuse(
    "a key file that names a later one as the one before it",
    third({ previousKeys: { number: 4, digest } }),
    { number: 3 },
  );
  refuse(
    "a key file that names two files for the place before it",
    third({ previousKeys: { number: 2, digest } }),
    { number: 3 },
  );

  const { bytes, text } = small;
  const smallText = encodeText(text);
  const byHand = (plain: Uint8Array, lockKey = first) => ({
    locked: lockByHand({ plain, row: north.row, number: 2, lockKey }).toString("base64"),
  });
  const locked = (twin: Uint8Array) => ({ locked: Buffer.from(twin).toString("base64") });
  refuse("a locked file at another number", locked(bytes), { number: 4 });
  refuse("a locked file in another row", locked(bytes), { row: south.row });
  refuse("a locked file with another mark in front", locked(flipped(bytes, 7)));
  refuse(
    "a locked file that names another lock key",
    locked(
      Buffer.concat([bytes.subarray(0, 8), Buffer.from(second.id, "hex"), bytes.subarray(40)]),
    ),
  );
  refuse("a locked file with another salt", locked(flipped(bytes, 40)));
  refuse("a locked file with one bit changed", locked(flipped(bytes, 200)));
  refuse("a locked file with another tag", locked(flipped(bytes, -1)));
  refuse("a locked file that was cut short", locked(bytes.subarray(0, -1)));
  refuse("a locked file that is nearly nothing", locked(bytes.subarray(0, 60)));
  refuse(
    "a locked file under a key that nobody here was given",
    byHand(plainByHand(smallText, writes), unknown),
    { why: "no-key" },
  );
  refuse("a locked file signed by another row's key", byHand(plainByHand(smallText, others)));
  refuse(
    "a locked file with something after the signature",
    byHand(plainByHand(smallText, writes, { after: Buffer.from([0, 0, 1]) })),
  );
  refuse(
    "a locked file with something after the packed text",
    byHand(plainByHand(smallText, writes, { packedMore: Buffer.from([0]) })),
  );
  refuse(
    "a locked file that is a step larger than it has to be",
    byHand(plainByHand(smallText, writes, { bytes: 4608 })),
  );
  refuse(
    "a locked file whose signature is of its text alone, and not of its place",
    byHand(
      plainByHand(smallText, {
        ...writes,
        sign: () => writes.sign(libraryFileText(sha256(smallText).toString("hex"))),
      }),
    ),
  );
  refuse(
    "a locked file with a length past its end",
    byHand(plainByHand(smallText, writes, { length: 0xffffffff })),
  );
  refuse(
    "a locked file with a length that is one too small",
    byHand(plainByHand(smallText, writes, { length: deflateRawSync(smallText).byteLength - 1 })),
  );
  refuse(
    "a locked file that would unpack to more than one may hold",
    byHand(plainByHand(`${smallText}${" ".repeat(CONNECT_LIBRARY_MAX_TEXT_BYTES)}`, writes)),
  );
  refuse(
    "a locked file that is not in its one form",
    byHand(plainByHand(`${smallText}\n`, writes)),
  );
  const changed = (change: object) =>
    byHand(plainByHand(`${JSON.stringify({ ...text, ...change }, null, 2)}\n`, writes));
  refuse("a locked file that says another number inside", changed({ number: 4 }));
  refuse("a locked file that names none before it", changed({ previous: LIBRARY_FIRST }));
  refuse("a locked file that says another row inside", changed({ row: south.row }));
  refuse(
    "a note that says another number inside",
    changed({ entry: undefined, gone: { artifact, files: gone.slice(0, 1) }, number: 4 }),
  );
  refuse(
    "a note that says another row inside",
    changed({ entry: undefined, gone: { artifact, files: gone.slice(0, 1) }, row: south.row }),
  );
  refuse(
    "a locked file with an entry that names another row and this one's writing key",
    changed({
      entry: exampleEntry("canvas-comment", {
        row: south.row,
        number: 2,
        publicKey: north.writing.publicKey,
      }),
    }),
  );
  refuse(
    "a locked file with an entry from another row",
    changed({
      entry: exampleEntry("canvas-comment", {
        row: south.row,
        number: 2,
        publicKey: south.writing.publicKey,
      }),
    }),
  );
  refuse(
    "a locked file with an entry from another place",
    changed({ entry: entryAt("canvas-comment", 5) }),
  );
  refuse(
    "a locked file with an entry that names another writing key",
    changed({
      entry: exampleEntry("canvas-comment", {
        row: north.row,
        number: 2,
        publicKey: south.writing.publicKey,
      }),
    }),
  );

  // Of what a version shows.
  const enclosure = (file: { readonly text: ConnectLibraryLockedText }, change: object) =>
    `${JSON.stringify({ ...file.text, ...change }, null, 2)}\n`;
  const refuseText = (name: string, text: string, data?: Buffer) => {
    const { number } = JSON.parse(text) as { number: number };
    const plain = plainByHand(text, writes, data === undefined ? {} : { data });
    const bytes = lockByHand({ plain, row: north.row, number, lockKey: second });
    refuse(name, { locked: bytes.toString("base64") }, { number });
  };
  const listOf = (things: ReadonlyArray<object>) =>
    enclosure(shown, { shows: { ...shows.shows, things } });
  const [before] = shows.shows.things;
  refuseText(
    "a list of what a version shows in a file that says it holds a change",
    enclosure(shown, { format: "octant.library-file/1" }),
  );
  refuseText("a list of what a version shows that names nothing", listOf([]));
  refuseText("a list with something of no bytes", listOf([{ ...before, bytes: 0 }]));
  refuseText("a list with something without a name", listOf([{ ...before, name: "" }]));
  refuseText(
    "a list with something larger than may be sent along",
    listOf([{ ...before, bytes: CONNECT_LIBRARY_MAX_ENCLOSED_BYTES + 1 }]),
  );
  refuseText(
    "a list that says more of something than its name, its digest and its size",
    listOf([{ ...before, mediaType: "image/png" }]),
  );
  refuseText("a list with something after its text", listOf([{ ...before }]), picture);
  refuseText("a change with something after its text", smallText, picture);
  const pieceOf = (change: object) => enclosure(piece, { piece: { ...isPiece.piece, ...change } });
  refuseText("a piece with nothing after its text", pieceOf({}));
  refuseText("a piece that is one byte short", pieceOf({}), picture.subarray(0, -1));
  refuseText(
    "a piece with one byte too many",
    pieceOf({}),
    Buffer.concat([picture, Buffer.from([0])]),
  );
  refuseText("a piece that begins where none does", pieceOf({ from: 1 }), picture.subarray(1));
  refuseText(
    "a piece that begins after the end",
    pieceOf({ from: CONNECT_LIBRARY_PIECE_BYTES }),
    picture,
  );
  refuseText(
    "a piece in a file that says it holds a change",
    enclosure(piece, { format: "octant.library-file/1" }),
    picture,
  );
  refuseText(
    "a file that is a list and a piece",
    enclosure(piece, { shows: shows.shows }),
    picture,
  );
  // Its bytes are part of what was signed.
  const pieceText = encodeText(piece.text);
  const signedFor = (data: Buffer): LibrarySigner => ({
    ...writes,
    sign: () => writes.sign(libraryFileText(digestByHand(pieceText, data))),
  });
  const lockPiece = (signer: LibrarySigner, data: Buffer) =>
    locked(
      lockByHand({
        plain: plainByHand(pieceText, signer, { data }),
        row: north.row,
        number: 6,
        lockKey: second,
      }),
    );
  refuse(
    "a piece with one byte of what follows changed after it was signed",
    lockPiece(signedFor(picture), flipped(picture, 100)),
    { number: 6 },
  );
  refuse(
    "a piece whose signature is of its text alone",
    lockPiece(signedFor(Buffer.alloc(0)), picture),
    { number: 6 },
  );

  const keysOf = (keys: ReadonlyArray<LibraryLockKey>) => keys.map(({ id }) => id);
  return {
    kit: CONNECT_LIBRARY_VECTORS_KIT,
    code: {
      written,
      typed: [
        written.toLowerCase(),
        written.replaceAll("-", " "),
        written.replaceAll("0", "O").replaceAll("1", "l"),
      ],
      mistyped: [
        written.slice(0, -1),
        `${written}0`,
        `${written.startsWith("2") ? "3" : "2"}${written.slice(1)}`,
        `${written.slice(0, -1)}${written.endsWith("2") ? "3" : "2"}`,
        `U${written.slice(1)}`,
      ],
      signs: code.signs.publicKey,
      receives: code.receives.publicKey,
    },
    computers: [north, south],
    lockKeys: [first, second].map(({ id, key }) => ({ key: Buffer.from(key).toString("hex"), id })),
    keyFiles: [
      {
        row: north.row,
        number: 1,
        digest: begins.digest,
        stored,
        opens: [
          { by: "south", lockKeys: keysOf([first]) },
          { by: "north", lockKeys: [] },
        ],
      },
      {
        row: north.row,
        number: 3,
        digest: withCode.digest,
        stored: withCode.stored,
        opens: [
          { by: "south", lockKeys: keysOf([second, first]) },
          { by: "code", lockKeys: keysOf([second, first]) },
        ],
      },
    ],
    lockedFiles: [small, stepped, shown, piece].map((file) => ({
      row: north.row,
      number: file.text.number,
      digest: file.digest,
      bytes: file.bytes.byteLength,
      locked: file.bytes.toString("base64"),
      text: encodeText(file.text),
      ...(file.data === undefined ? {} : { data: Buffer.from(file.data).toString("base64") }),
    })),
    refused,
  };
}

const encodeText = (text: ConnectLibraryLockedText): string => `${JSON.stringify(text, null, 2)}\n`;

/** The same 64 bytes, with bits set that base64 has no use for. */
function spareBits(signature: string): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  // The last of 86 letters holds two bits that count, in front of four that do not.
  const at = letters.indexOf(signature.charAt(85));
  return `${signature.slice(0, 85)}${letters.charAt(at + 1)}${signature.slice(86)}`;
}

/** The public half of a P-256 key with its point in the hybrid form, which only some runtimes take. */
export function hybrid(scalar: string): string {
  const curve = createECDH("prime256v1");
  curve.setPrivateKey(Buffer.from(scalar, "hex"));
  const point = curve.getPublicKey();
  point[0] = 6 + ((point.at(-1) ?? 0) & 1);
  const prefix = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");
  return Buffer.concat([prefix, point]).toString("base64url");
}
