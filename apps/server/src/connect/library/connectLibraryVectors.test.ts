// Holds the fixed examples of the artifact library to the code that writes and
// reads it. The first part reads them with nothing but JSON and the runtime's
// own SHA-256, HKDF, ECDH, AES-GCM and signatures, as a reader in another
// codebase would, and also what this build writes.

import {
  createDecipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  hkdfSync,
  randomBytes,
  verify,
  type KeyObject,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { MAX_ARTIFACT_BUNDLE_BYTES } from "@octant/contracts/artifact-mirror";
import {
  CONNECT_LIBRARY_MAX_ENCLOSED_BYTES,
  CONNECT_LIBRARY_MAX_FILE_BYTES,
  CONNECT_LIBRARY_PIECE_BYTES,
  decodeConnectLibraryLockedText,
  encodeConnectLibraryLockedText,
  type ConnectLibraryLockedText,
} from "@octant/contracts/connect-library";
import { LIBRARY_FIRST } from "@octant/domain/connect-library-forms";
import type { ConnectSealKey } from "../connectSeal";
import { lockLibraryFile, openLibraryFile, readLibraryKeyFile } from "./connectLibraryFiles";
import {
  isLibraryReceivingKey,
  libraryCodeKeys,
  libraryLockKeyOf,
  makeLibraryCode,
  makeLibraryRowKeys,
  openLibraryRing,
} from "./connectLibraryKeys";
import {
  buildConnectLibraryVectors,
  exampleCurveKey,
  exampleEntry,
  exampleSigner,
  hybrid,
  lockByHand,
  plainByHand,
  type ConnectLibraryVectors,
} from "./connectLibraryVectors.test-support";

const checkedIn = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL("../../../../../docs/design/fixtures/connect-library/vectors.json", import.meta.url),
    ),
    "utf8",
  ),
) as ConnectLibraryVectors;
const builds = [
  ["checked in", checkedIn],
  ["written by this build", buildConnectLibraryVectors()],
] as const;

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest();
/** The digest of a file, which is of its place, the one before it and its text. */
const digestIn = (place: { row: string; number: number; previous: string }, textDigest: string) =>
  sha256(
    `octant/library-place/v1|${place.row}|${String(place.number)}|${place.previous}|${textDigest}`,
  ).toString("hex");
const digestOf = (text: string) =>
  digestIn(JSON.parse(text) as Parameters<typeof digestIn>[0], sha256(text).toString("hex"));
const derive = (key: Uint8Array, use: string, bytes = 32, salt: Uint8Array | "" = "") =>
  Buffer.from(hkdfSync("sha256", key, salt, use, bytes));
const publicKeyOf = (der: Buffer) => createPublicKey({ key: der, format: "der", type: "spki" });
const isSigned = (publicKey: string, text: string, signature: string) =>
  verify(
    null,
    Buffer.from(text, "utf8"),
    publicKeyOf(Buffer.from(publicKey, "base64")),
    Buffer.from(signature, "base64"),
  );
const opened = (key: Buffer, nonce: Buffer, locked: Buffer, place?: string) => {
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  if (place !== undefined) decipher.setAAD(Buffer.from(place, "utf8"));
  decipher.setAuthTag(locked.subarray(-16));
  return Buffer.concat([decipher.update(locked.subarray(0, -16)), decipher.final()]);
};
const computerIn = (vectors: ConnectLibraryVectors, name: string) => {
  const found = vectors.computers.find((each) => each.name === name);
  if (found === undefined) throw new Error(`No computer of the examples is called ${name}.`);
  return found;
};
const curveKey = (scalar: string) => exampleCurveKey(Buffer.from(scalar, "hex"));

/** The two keys of a code, worked out from its letters alone. */
function codeByHand(written: string) {
  const letters = Buffer.from(written.replaceAll("-", "").slice(0, 26), "ascii");
  const order = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
  const wide = derive(letters, "octant/library-code-receive/v1", 48).toString("hex");
  const scalar = (BigInt(`0x${wide}`) % (order - 1n)) + 1n;
  return {
    receives: exampleCurveKey(Buffer.from(scalar.toString(16).padStart(64, "0"), "hex")),
    signs: exampleSigner(derive(letters, "octant/library-code-sign/v1")),
  };
}

describe.each(builds)("the examples that are %s, read by hand", (_which, vectors) => {
  const north = computerIn(vectors, "north");
  const south = computerIn(vectors, "south");

  it("name each row after its writing key, which its computer states", () => {
    for (const { host, row, statement, writing } of vectors.computers) {
      const id = sha256(Buffer.from(writing.publicKey, "base64")).subarray(0, 16);
      id[6] = ((id[6] ?? 0) & 0x0f) | 0x80;
      id[8] = ((id[8] ?? 0) & 0x3f) | 0x80;
      expect(row.replaceAll("-", "")).toBe(id.toString("hex"));
      const { entry, number, receivingKey, signature, writingKey } = statement;
      const text = `octant/library-keys/v1|${entry}|${String(number)}|${writingKey}|${receivingKey}`;
      const key = publicKeyOf(Buffer.from(host.publicKey, "base64url")) as KeyObject;
      expect(
        verify(
          "sha256",
          Buffer.from(text, "utf8"),
          { key, dsaEncoding: "ieee-p1363" },
          Buffer.from(signature, "base64url"),
        ),
      ).toBe(true);
    }
  });

  it("give a recovery code its check letters and its two keys", () => {
    const { code } = vectors;
    const [letters, check] = [
      code.written.replaceAll("-", "").slice(0, 26),
      code.written.replaceAll("-", "").slice(26),
    ];
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    const bits = sha256(`octant/library-code/v1|${letters}`).readUInt16BE(0) >> 6;
    expect(check).toBe(`${alphabet.charAt(bits >> 5)}${alphabet.charAt(bits & 31)}`);
    const { receives, signs } = codeByHand(code.written);
    expect(signs.publicKey).toBe(code.signs);
    expect(receives.publicKey).toBe(code.receives);
  });

  it("seal each key file's ring to its readers and nobody else", () => {
    const readers: Record<string, ConnectSealKey> = {
      north: curveKey(north.receiving.scalar),
      south: curveKey(south.receiving.scalar),
      code: codeByHand(vectors.code.written).receives,
    };
    for (const { digest, number, opens, row, stored } of vectors.keyFiles) {
      expect(digestOf(stored.text)).toBe(digest);
      expect(
        isSigned(north.writing.publicKey, `octant/library-file/v1|${digest}`, stored.signature),
      ).toBe(true);
      if (stored.code !== undefined) {
        const text = `octant/library-code-here/v1|${digest}`;
        expect(isSigned(vectors.code.signs, text, stored.code.signature)).toBe(true);
      }
      const file = JSON.parse(stored.text) as {
        readonly ring: string;
        readonly receivers: ReadonlyArray<{ entry: string; sealedBy: string; sealed: string }>;
        readonly codes: ReadonlyArray<{ signs: string; sealedBy: string; sealed: string }>;
      };
      expect(`${JSON.stringify(file, null, 2)}\n`).toBe(stored.text);
      for (const { by, lockKeys } of opens) {
        const mine = readers[by];
        const given =
          by === "code"
            ? file.codes[0]
            : file.receivers.find(({ entry }) => entry === computerIn(vectors, by).entry);
        if (given === undefined || mine === undefined) {
          expect(lockKeys).toEqual([]);
          continue;
        }
        const { sealed, sealedBy } = given;
        const secret = diffieHellman({
          privateKey: mine.privateKey,
          publicKey: publicKeyOf(Buffer.from(sealedBy, "base64url")),
        });
        const place = `${row}|${String(number)}`;
        const use = `octant/library-seal/v1|${place}|${sealedBy}|${mine.publicKey}`;
        const bytes = Buffer.from(sealed, "base64url");
        const ringKey = opened(derive(secret, use), bytes.subarray(0, 12), bytes.subarray(12));
        const ring = opened(
          derive(ringKey, `octant/library-ring/v1|${place}`),
          Buffer.alloc(12),
          Buffer.from(file.ring, "base64url"),
        );
        const keys = Array.from({ length: ring.byteLength / 32 }, (_, at) =>
          ring.subarray(at * 32, (at + 1) * 32),
        );
        expect(keys.map((key) => derive(key, "octant/library-key-id/v1").toString("hex"))).toEqual(
          lockKeys,
        );
        for (const key of keys) {
          expect(vectors.lockKeys.map((each) => each.key)).toContain(key.toString("hex"));
        }
      }
    }
  });

  it("hold in each locked file one signed text, filled up with zeros to a fixed step", () => {
    const sizes = [4096, 20 * 1024, 4096, 6 * 1024];
    expect(vectors.lockedFiles.map(({ bytes }) => bytes)).toEqual(sizes);
    for (const { bytes, data = "", digest, locked, number, row, text } of vectors.lockedFiles) {
      const file = Buffer.from(locked, "base64");
      expect(file.byteLength).toBe(bytes);
      expect(file.subarray(0, 8).toString("ascii")).toBe("octlib/1");
      const id = file.subarray(8, 40).toString("hex");
      const lockKey = vectors.lockKeys.find((each) => each.id === id)?.key ?? "";
      const place = `octant/library-lock/v1|${row}|${String(number)}|${id}`;
      const key = derive(Buffer.from(lockKey, "hex"), place, 32, file.subarray(40, 72));
      const plain = opened(key, Buffer.alloc(12), file.subarray(72), place);
      const end = 4 + plain.readUInt32BE(0);
      const whole = Buffer.concat([Buffer.from(text, "utf8"), Buffer.from(data, "base64")]);
      expect(inflateRawSync(plain.subarray(4, end)).equals(whole)).toBe(true);
      const at = JSON.parse(text) as Parameters<typeof digestIn>[0];
      expect(digestIn(at, sha256(whole).toString("hex"))).toBe(digest);
      const signature = plain.subarray(end, end + 64).toString("base64");
      expect(isSigned(north.writing.publicKey, `octant/library-file/v1|${digest}`, signature)).toBe(
        true,
      );
      expect(plain.subarray(end + 64).every((byte) => byte === 0)).toBe(true);
    }
  });
});

describe.each(builds)("what a version shows in the examples that are %s", (_which, vectors) => {
  it("is named with its digest and its size, and follows the text of the file after that", () => {
    const [, , list, piece] = vectors.lockedFiles;
    const { shows } = JSON.parse(list?.text ?? "") as {
      shows: { canvasId: string; things: ReadonlyArray<{ sha256: string; bytes: number }> };
    };
    const said = JSON.parse(piece?.text ?? "") as { previous: string; piece: object };
    const data = Buffer.from(piece?.data ?? "", "base64");
    const { bytes, sha256: digest } = shows.things[0] ?? {};
    expect(data.byteLength).toBe(bytes);
    expect(sha256(data).toString("hex")).toBe(digest);
    expect(said.piece).toEqual({ canvasId: shows.canvasId, sha256: digest, bytes, from: 0 });
    expect(said.previous).toBe(list?.digest);
  });
});

describe.each(builds)("the note in the examples that are %s", (_which, vectors) => {
  it("shows of each file that is gone which one came before it", () => {
    const [small, note] = vectors.lockedFiles;
    const { gone } = JSON.parse(note?.text ?? "") as {
      gone: { files: ReadonlyArray<Parameters<typeof digestIn>[0] & { text: string }> };
    };
    const [first, ...files] = gone.files;
    if (first === undefined || small === undefined) throw new Error("The note names no file.");
    expect(digestIn(first, first.text)).toBe(small.digest);
    const before = files.map((file) => digestIn(file, file.text));
    expect(files.slice(1).map(({ previous }) => previous)).toEqual(before.slice(0, -1));
  });
});

describe.each(builds)("this build, with the examples that are %s", (_which, vectors) => {
  const identityOf = (entry: string) =>
    vectors.computers.find((each) => each.entry === entry)?.host.publicKey;
  const lockKeys = new Map(
    vectors.lockKeys.map(({ id, key }) => [id, libraryLockKeyOf(Buffer.from(key, "hex"))]),
  );
  const writingKeyOf = (row: string) =>
    vectors.computers.find((each) => each.row === row)?.writing.publicKey ?? "";

  it("reads each key file, and opens its ring as whom it is for", () => {
    for (const { digest, number, opens, row, stored } of vectors.keyFiles) {
      const read = readLibraryKeyFile(stored, { row, number }, identityOf);
      if (read.kind !== "good") throw new Error("A good key file was not taken.");
      expect(read.file).toMatchObject({ number, digest, holds: { code: stored.code?.signs } });
      for (const { by, lockKeys: ids } of opens) {
        const code = libraryCodeKeys(vectors.code.written);
        if (code === undefined) throw new Error("The recovery code was not taken.");
        const { entry, receiving } = computerIn(vectors, by === "code" ? "north" : by);
        const receives = curveKey(receiving.scalar);
        const reader = by === "code" ? { code } : { entry, statement: 1, receives };
        expect(openLibraryRing(read.keys, reader).map(({ id }) => id)).toEqual(ids);
        if (by === "code") continue;
        // Not by another statement, and not with another key.
        expect(openLibraryRing(read.keys, { entry, statement: 2, receives })).toEqual([]);
        const { receives: another } = makeLibraryRowKeys();
        expect(openLibraryRing(read.keys, { entry, statement: 1, receives: another })).toEqual([]);
      }
    }
  });

  it("opens each locked file", () => {
    for (const { data, digest, locked, number, row, text } of vectors.lockedFiles) {
      const read = openLibraryFile(
        Buffer.from(locked, "base64"),
        { row, number },
        { lockKeys, writingKey: writingKeyOf(row) },
      );
      expect(read).toMatchObject({ kind: "good", file: { number, digest } });
      expect(read.kind === "good" && read.text).toEqual(decodeConnectLibraryLockedText(text));
      const follows = read.kind === "good" ? read.signed.data : undefined;
      expect(follows && Buffer.from(follows).toString("base64")).toBe(data);
      const { gone } = JSON.parse(text) as {
        gone?: { files: ReadonlyArray<Parameters<typeof digestIn>[0] & { text: string }> };
      };
      if (gone === undefined) continue;
      const names = gone.files.map(({ text: of, ...place }) => ({
        ...place,
        digest: digestIn(place, of),
      }));
      expect(read.kind === "good" && read.file.holds).toMatchObject({ kind: "note", gone: names });
    }
  });

  it("knows the recovery code however it is typed, and no other for it", () => {
    const { mistyped, receives, signs, typed, written } = vectors.code;
    for (const text of [written, ...typed]) {
      const keys = libraryCodeKeys(text);
      expect(keys?.signs.publicKey).toBe(signs);
      expect(keys?.receives.publicKey).toBe(receives);
    }
    for (const text of mistyped) expect(libraryCodeKeys(text), text).toBeUndefined();
  });

  it.each(vectors.refused.map((each) => [each.name, each] as const))(
    "refuses %s",
    (_name, twin) => {
      const { file, number, row, why } = twin;
      if ("keys" in file) {
        expect(readLibraryKeyFile(file.keys, { row, number }, identityOf)).toEqual({ kind: why });
        return;
      }
      const given = { lockKeys, writingKey: writingKeyOf(row) };
      expect(openLibraryFile(Buffer.from(file.locked, "base64"), { row, number }, given)).toEqual({
        kind: "shut",
        why,
      });
    },
  );
});

describe("a key that something is sealed to", () => {
  it("is written in one form only, and is a point on the curve", () => {
    const { publicKey } = makeLibraryRowKeys().receives;
    expect(isLibraryReceivingKey(publicKey)).toBe(true);
    const der = Buffer.from(publicKey, "base64url");
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const spare = letters.charAt(letters.indexOf(publicKey.slice(-1)) + 1);
    const beside = Buffer.from(der);
    beside[90] = (beside[90] ?? 0) ^ 1;
    const others = [
      "",
      `${publicKey.slice(0, -1)}${spare}`,
      Buffer.concat([der, Buffer.alloc(1)]).toString("base64url"),
      der.subarray(0, -1).toString("base64url"),
      beside.toString("base64url"),
      hybrid(sha256("hybrid").toString("hex")),
      exampleSigner(sha256("another kind")).publicKey,
    ];
    for (const other of others) expect(isLibraryReceivingKey(other), other).toBe(false);
  });
});

describe("what this build makes", () => {
  it("gives every recovery code its own two keys, which it can use", () => {
    const codes = Array.from({ length: 50 }, makeLibraryCode);
    expect(new Set(codes).size).toBe(50);
    for (const written of codes) {
      expect(written).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
      const keys = libraryCodeKeys(written);
      expect(keys?.signs.publicKey).toBe(codeByHand(written).signs.publicKey);
      expect(isLibraryReceivingKey(keys?.receives.publicKey ?? "")).toBe(true);
    }
  });

  it("has room for the largest artifact that a host publishes, and says when one is too large", () => {
    const { row, writes } = makeLibraryRowKeys();
    const lockKey = libraryLockKeyOf(sha256("largest"));
    const entry = exampleEntry("artifact-version", { row, number: 2, publicKey: writes.publicKey });
    /** As many blocks as there may be, each with a text that hardly packs. */
    const textWith = (textOf: () => string): ConnectLibraryLockedText => {
      const { bundle, ...rest } = entry as { bundle: { definition: { schemaVersion: number } } };
      const { schemaVersion } = bundle.definition;
      const blocks = Array.from({ length: 128 }, (_, at) => ({
        blockId: `noise-${String(at)}`,
        schemaVersion,
        kind: "rich-text",
        text: textOf(),
      }));
      const text = {
        format: "octant.library-file/1",
        row,
        number: 2,
        previous: lockKey.id,
        list: { id: LIBRARY_FIRST, entries: 1, last: LIBRARY_FIRST },
        seen: [],
        entry: {
          ...rest,
          bundle: { ...bundle, definition: { ...bundle.definition, blocks } },
        },
      };
      return decodeConnectLibraryLockedText(`${JSON.stringify(text, null, 2)}\n`);
    };
    const each = MAX_ARTIFACT_BUNDLE_BYTES / 128 - 200;
    const largest = textWith(() => randomBytes(each).toString("base64").slice(0, each));
    const given = {
      lockKeys: new Map([[lockKey.id, lockKey]]),
      writingKey: writes.publicKey,
    };
    const locked = lockLibraryFile({ text: largest, lockKey, writes });
    expect(locked?.bytes.byteLength).toBeLessThan(CONNECT_LIBRARY_MAX_FILE_BYTES);
    const read = openLibraryFile(locked?.bytes ?? Buffer.alloc(0), { row, number: 2 }, given);
    expect(read).toMatchObject({ kind: "good", file: { digest: locked?.digest } });
    // Three bytes a letter, of more letters than a packer can make much of.
    const manyLetters = () =>
      String.fromCharCode(
        ...Array.from(new Uint16Array(randomBytes(64_000).buffer), (at) => 0x3400 + (at % 0x9000)),
      );
    expect(lockLibraryFile({ text: textWith(manyLetters), lockKey, writes })).toBeUndefined();
    // One that packs well and is a good file in every other way. A reader stops at its size.
    const vast = textWith(() => "\u0001".repeat(32_768));
    expect(lockLibraryFile({ text: vast, lockKey, writes })).toBeUndefined();
    const plain = plainByHand(encodeConnectLibraryLockedText(vast), writes);
    const byHand = lockByHand({ plain, row, number: 2, lockKey });
    expect(byHand.byteLength).toBeLessThan(CONNECT_LIBRARY_MAX_FILE_BYTES);
    expect(openLibraryFile(byHand, { row, number: 2 }, given)).toEqual({
      kind: "shut",
      why: "broken",
    });
    // Packing several artifacts of the largest size takes seconds on a busy computer.
  }, 30_000);

  it("locks a full piece of a video to 4 MB, which leaves room for all that it says beside it", () => {
    const { row, writes } = makeLibraryRowKeys();
    const lockKey = libraryLockKeyOf(sha256("piece"));
    const digest = sha256("of all of it").toString("hex");
    const all = CONNECT_LIBRARY_MAX_ENCLOSED_BYTES;
    // It had read as many other rows as one may name.
    const seen = Array.from({ length: 1_000 }, (_, at) => ({
      row: `${at.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`,
      number: 1_000_000,
      digest,
    }));
    const lockedWith = (rows: typeof seen) => {
      const text = decodeConnectLibraryLockedText(
        `${JSON.stringify(
          {
            format: "octant.library-enclosure/1",
            row,
            number: 200_000,
            previous: lockKey.id,
            list: { id: LIBRARY_FIRST, entries: 2_000, last: LIBRARY_FIRST },
            seen: rows,
            piece: {
              canvasId: "3f0c2d5e-8a41-4b7c-9d26-51e7a8b0c4f2",
              sha256: digest,
              bytes: all,
              from: all - (all % CONNECT_LIBRARY_PIECE_BYTES) - CONNECT_LIBRARY_PIECE_BYTES,
            },
          },
          null,
          2,
        )}\n`,
      );
      const data = randomBytes(CONNECT_LIBRARY_PIECE_BYTES);
      const file = lockLibraryFile({ text, data, lockKey, writes });
      const given = {
        lockKeys: new Map([[lockKey.id, lockKey]]),
        writingKey: writes.publicKey,
      };
      const read = openLibraryFile(file?.bytes ?? Buffer.alloc(0), { row, number: 200_000 }, given);
      const follows = read.kind === "good" ? read.signed.data : undefined;
      expect(data.equals(follows ?? new Uint8Array())).toBe(true);
      return file?.bytes.byteLength;
    };
    expect(lockedWith(seen.slice(0, 40))).toBe(4 * 1024 * 1024);
    expect(lockedWith(seen)).toBeLessThanOrEqual(CONNECT_LIBRARY_MAX_FILE_BYTES);
  });
});
