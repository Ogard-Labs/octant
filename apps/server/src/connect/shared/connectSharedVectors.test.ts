// Holds the fixed examples of a shared artifact to the code that writes and
// reads it. The first part reads them with nothing but JSON and what the
// runtime itself has, as a reader in another codebase would, and the last part
// reads what this build writes in the same way.

import {
  createDecipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  hkdfSync,
  pbkdf2Sync,
  randomBytes,
  verify,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  CONNECT_SHARED_MAX_TEXT_FILE_BYTES,
  CONNECT_SHARED_PIECE_BYTES,
  decodeConnectSharedOffer,
  type ConnectSharedSeal,
  type ConnectSharedStatement,
} from "@octant/contracts/connect-shared";
import { decodeConnectSharedVersionText } from "@octant/contracts/connect-shared-version";
import { takeSharedEntry, type SharedBook } from "@octant/domain/connect-shared-book";
import { readSharedCode, writeSharedCode } from "@octant/domain/connect-shared-forms";
import type { ConnectSealKey } from "../connectSeal";
import {
  exampleCurveKey,
  exampleHostSignature,
  exampleSigner,
} from "../library/connectLibraryVectors.test-support";
import {
  lockSharedPiece,
  lockSharedText,
  newSharedSecret,
  openSharedPiece,
  openSharedText,
  sharedPiecesOf,
  sharedThingIs,
} from "./connectSharedFiles";
import {
  isSharedEntryBy,
  isSharedStatementOf,
  lockSharedName,
  lockSharedNote,
  lockSharedRing,
  makeSharedCard,
  newSharedInvitation,
  newSharedKey,
  openSharedInvitation,
  openSharedName,
  openSharedNote,
  openSharedRing,
  openSharedSeal,
  readSharedCard,
  readSharedEntry,
  sealSharedInvitation,
  sealSharedKey,
  sharedCardNameOf,
  sharedDigestOf,
  sharedInvitationOf,
  sharedKeyIs,
  sharedNumberOf,
  signSharedEntry,
  stateSharedCard,
  type SharedCardKeys,
} from "./connectSharedKeys";
import {
  buildConnectSharedVectors,
  type ConnectSharedVectorRefusal,
  type ConnectSharedVectors,
} from "./connectSharedVectors.test-support";

const checkedIn = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL("../../../../../docs/design/fixtures/connect-shared/vectors.json", import.meta.url),
    ),
    "utf8",
  ),
) as ConnectSharedVectors;
const builds = [
  ["checked in", checkedIn],
  ["written by this build", buildConnectSharedVectors()],
] as const;

// A reader that shares no code with the one that is tested.

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest();
const hex = (bytes: string | Uint8Array) => sha256(bytes).toString("hex");
const derive = (key: Uint8Array, use: string, salt: Uint8Array | "" = "") =>
  Buffer.from(hkdfSync("sha256", key, salt, use, 32));
const publicKeyOf = (der: Buffer) => createPublicKey({ key: der, format: "der", type: "spki" });
const isSigned = (signs: string, text: string, signature: string) =>
  verify(
    null,
    Buffer.from(text, "utf8"),
    publicKeyOf(Buffer.from(signs, "base64")),
    Buffer.from(signature, "base64"),
  );
const isStated = (publicKey: string, text: string, signature: string) =>
  verify(
    "sha256",
    Buffer.from(text, "utf8"),
    { key: publicKeyOf(Buffer.from(publicKey, "base64url")), dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
const opened = (key: Buffer, nonce: Buffer, locked: Buffer, use?: string) => {
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  if (use !== undefined) decipher.setAAD(Buffer.from(use, "utf8"));
  decipher.setAuthTag(locked.subarray(-16));
  return Buffer.concat([decipher.update(locked.subarray(0, -16)), decipher.final()]);
};
/** Its nonce stands before it. */
const openedLetters = (key: Buffer, letters: string) => {
  const bytes = Buffer.from(letters, "base64url");
  return opened(key, bytes.subarray(0, 12), bytes.subarray(12));
};
const unsealed = (
  receives: ConnectSealKey,
  use: string,
  { sealed, sealedBy }: { readonly sealedBy: string; readonly sealed: string },
) => {
  const secret = diffieHellman({
    privateKey: receives.privateKey,
    publicKey: publicKeyOf(Buffer.from(sealedBy, "base64url")),
  });
  return openedLetters(derive(secret, use), sealed);
};
/** What stands after a length, and that there is nothing but zeros after that. */
const filledWith = (plain: Buffer, behind = 0) => {
  const end = 4 + plain.readUInt32BE(0);
  expect(plain.subarray(end + behind).every((byte) => byte === 0)).toBe(true);
  return { inside: plain.subarray(4, end), after: plain.subarray(end, end + behind) };
};
const nameByHand = (share: string, number: number, key: Buffer, locked: string) => {
  const use = `octant/share-words/v1|${share}|${String(number)}`;
  const plain = openedLetters(derive(key, use), locked);
  expect(plain.byteLength).toBe(256);
  return filledWith(plain).inside.toString("utf8");
};
const textByHand = (share: string, number: number, key: Buffer, file: Buffer) => {
  expect(file.subarray(0, 8).toString("ascii")).toBe("octshr/1");
  const use = `octant/share-text/v1|${share}|${String(number)}`;
  const inner = derive(key, use, file.subarray(8, 40));
  const plain = opened(inner, Buffer.alloc(12), file.subarray(40), use);
  return inflateRawSync(filledWith(plain).inside).toString("utf8");
};
const pieceByHand = (
  share: string,
  { bytes, secret }: { readonly bytes: number; readonly secret: string },
  piece: number,
  file: Buffer,
) => {
  expect(file.subarray(0, 8).toString("ascii")).toBe("octshr/1");
  const use = `octant/share-piece/v1|${share}|${String(piece)}`;
  const key = derive(Buffer.from(secret, "base64url"), use);
  const plain = opened(key, Buffer.alloc(12), file.subarray(8), use);
  const length = Math.min(4 * 1024 * 1024 - 16 * 1024, bytes - piece * (4 * 1024 * 1024 - 16_384));
  expect(plain.subarray(length).every((byte) => byte === 0)).toBe(true);
  return plain.subarray(0, length);
};
const noteByHand = (kind: "offer" | "answer", name: string, key: Buffer, locked: string) => {
  const { after, inside } = filledWith(openedLetters(key, locked), 64);
  const text = inside.toString("utf8");
  const says = JSON.parse(text) as { card: { signs: string } };
  const signed = `octant/share-${kind}/v1|${name}|${hex(text)}`;
  expect(isSigned(says.card.signs, signed, after.toString("base64"))).toBe(true);
  return text;
};

const computerIn = (vectors: ConnectSharedVectors, name: string) => {
  const found = vectors.computers.find((each) => each.name === name);
  if (found === undefined) throw new Error(`No computer of the examples is called ${name}.`);
  return found;
};
/** The keys of one of the computers, as it holds them itself. */
const keysOf = (vectors: ConnectSharedVectors, name: string): SharedCardKeys => {
  const { card, receives, signs, statement } = computerIn(vectors, name);
  return {
    name: card,
    card: statement.card as SharedCardKeys["card"],
    sign: exampleSigner(Buffer.from(signs.seed, "hex")).sign,
    receives: exampleCurveKey(Buffer.from(receives.scalar, "hex")),
  };
};
const keyOf = ({ keys }: ConnectSharedVectors, number: number) =>
  Buffer.from(keys[number - 1]?.key ?? "", "hex");

interface EntryText {
  readonly share: string;
  readonly place: number;
  readonly previous: string;
  readonly card: string;
  readonly says: {
    readonly kind: string;
    readonly name?: string;
    readonly key?: string;
    readonly ring?: string;
    readonly answer?: string;
    readonly number?: number;
    readonly file?: { readonly digest: string; readonly bytes: number };
    readonly brings?: ReadonlyArray<{
      readonly is: string;
      readonly files: ReadonlyArray<{ readonly digest: string; readonly bytes: number }>;
    }>;
  };
}
const entryIn = ({ book }: ConnectSharedVectors, place: number) =>
  JSON.parse(book[place - 1]?.text ?? "") as EntryText;

describe.each(builds)("the examples that are %s, read by hand", (_which, vectors) => {
  const { invitation, share } = vectors;

  it("name each card after its two keys, give it a number, and are stated by its computer", () => {
    for (const { card, host, number, statement } of vectors.computers) {
      const { receives, signs } = statement.card;
      expect(hex(`octant/share-card/v1|${signs}|${receives}`)).toBe(card);
      const drawn = pbkdf2Sync(card, "octant/share-number/v1", 65_536, 16, "sha256");
      const digits = (BigInt(`0x${drawn.toString("hex")}`) % 10n ** 20n).toString();
      expect(number.replaceAll(" ", "")).toBe(digits.padStart(20, "0"));
      expect(number).toMatch(/^(\d{4} ){4}\d{4}$/);
      const { entry, knows, signature } = statement;
      const text = ["octant/share-card-of/v1", entry, statement.number, card, ...knows].join("|");
      expect(isStated(host.publicKey, text, signature)).toBe(true);
    }
    const [desk, laptop, ben] = vectors.computers.map(({ statement }) => statement);
    expect(desk?.knows).toEqual([laptop?.entry]);
    expect(laptop?.knows).toEqual([desk?.entry]);
    expect(ben?.knows).toHaveLength(2);
  });

  it("are one book, in which each entry names the one before it and is signed by its card", () => {
    expect(new Set(vectors.book.map(({ kind }) => kind)).size).toBe(10);
    let previous = "0".repeat(64);
    for (const [at, { by, digest, kind, signature, text }] of vectors.book.entries()) {
      const entry = JSON.parse(text) as EntryText;
      expect(`${JSON.stringify(entry, null, 2)}\n`).toBe(text);
      expect(entry).toMatchObject({ share, place: at + 1, previous, says: { kind } });
      expect(hex(text)).toBe(digest);
      const { card, signs } = computerIn(vectors, by);
      expect(entry.card).toBe(card);
      expect(isSigned(signs.publicKey, `octant/share-entry/v1|${digest}`, signature)).toBe(true);
      previous = digest;
    }
  });

  it("hand each key to the cards that are in, and the earlier one with the new one", () => {
    const isOf = (number: number, key: Buffer) =>
      derive(key, `octant/share-key/v1|${share}|${String(number)}`).toString("hex");
    expect(entryIn(vectors, 1).says.key).toBe(vectors.keys[0]?.is);
    expect(entryIn(vectors, 7).says.key).toBe(vectors.keys[1]?.is);
    for (const seal of vectors.seals) {
      const to = vectors.computers.find(({ card }) => card === seal.card);
      if (to === undefined) throw new Error("A seal is for nobody.");
      const use = `octant/share-seal/v1|${share}|${String(seal.key)}|${seal.sealedBy}|${seal.card}`;
      const key = unsealed(keysOf(vectors, to.name).receives, use, seal);
      expect(isOf(seal.key, key)).toBe(vectors.keys[seal.key - 1]?.is);
    }
    const ring = openedLetters(
      derive(keyOf(vectors, 2), `octant/share-ring/v1|${share}|2`),
      entryIn(vectors, 7).says.ring ?? "",
    );
    expect(ring.toString("hex")).toBe(vectors.keys[0]?.key);
  });

  it("lock the names with the key of their place", () => {
    for (const { name, place } of vectors.names) {
      const number = place < 7 ? 1 : 2;
      const locked = entryIn(vectors, place).says.name ?? "";
      expect(nameByHand(share, number, keyOf(vectors, number), locked)).toBe(name);
    }
  });

  it("hold a version and what it shows in files that the book names", () => {
    const { version } = vectors;
    const { says } = entryIn(vectors, 3);
    const file = Buffer.from(version.locked, "base64");
    expect(says.file).toEqual({ digest: hex(file), bytes: file.byteLength });
    expect(version.digest).toBe(hex(file));
    expect(textByHand(share, version.number, keyOf(vectors, version.number), file)).toBe(
      version.text,
    );
    const { shows } = JSON.parse(version.text) as {
      shows: ReadonlyArray<{ thing: number; sha256: string; bytes: number; secret: string }>;
    };
    for (const { data, digest, is, locked, piece, thing } of vectors.pieces) {
      expect(shows).toContainEqual(expect.objectContaining({ ...thing, thing: 1 }));
      const { bytes, secret, sha256: content } = thing;
      expect(hex(`octant/share-thing/v1|${share}|${content}|${String(bytes)}|${secret}`)).toBe(is);
      const pieceFile = Buffer.from(locked, "base64");
      expect(says.brings?.[0]).toEqual({
        is,
        files: [{ digest: hex(pieceFile), bytes: pieceFile.byteLength }],
      });
      expect(digest).toBe(hex(pieceFile));
      const plain = pieceByHand(share, thing, piece, pieceFile);
      expect(plain.toString("base64")).toBe(data);
      expect(hex(plain)).toBe(content);
    }
  });

  it("carry one invitation from its code to the entry that lets somebody in", () => {
    const { address, answer, name, offer, random, written } = invitation;
    const inside = /^\[octant-share ([A-Za-z0-9_-]+)\]$/.exec(written)?.[1] ?? "";
    expect(inside.slice(0, 43)).toBe(random);
    expect(Buffer.from(inside.slice(43, -4), "base64url").toString("utf8")).toBe(address);
    const check = sha256(`octant/share-invitation/v1|${address}|${random}`).subarray(0, 3);
    expect(inside.slice(-4)).toBe(check.toString("base64url"));
    const bytes = Buffer.from(random, "base64url");
    const named = derive(bytes, `octant/share-invitation-name/v1|${address}`).subarray(0, 16);
    expect(named.toString("hex")).toBe(name);
    const key = derive(bytes, `octant/share-invitation-key/v1|${address}`);
    expect(key.toString("hex")).toBe(invitation.key);
    expect(noteByHand("offer", name, key, offer.locked)).toBe(offer.text);
    expect(noteByHand("answer", name, key, answer.locked)).toBe(answer.text);
    expect(JSON.parse(offer.text)).toMatchObject({ share, first: vectors.book[0]?.digest });
    expect(JSON.parse(answer.text)).toMatchObject({ offer: hex(offer.text) });
    // As it was sent, locked, so that the book does not say what the answer says.
    expect(entryIn(vectors, 4).says.answer).toBe(hex(answer.locked));
    const { by, ...sealed } = invitation.seal;
    const { card } = computerIn(vectors, by);
    const use = `octant/share-invitation-seal/v1|${name}|${sealed.sealedBy}|${card}`;
    expect(unsealed(keysOf(vectors, by).receives, use, sealed).toString("base64url")).toBe(random);
  });
});

/** The book of the examples as this build reads it, with each of its states. */
function booksOf(vectors: ConnectSharedVectors): ReadonlyArray<SharedBook> {
  let book: SharedBook | undefined;
  return vectors.book.map(({ by, digest, signature, text }) => {
    const read = readSharedEntry({ text, signature });
    expect(read.digest).toBe(digest);
    expect(isSharedEntryBy(read, keysOf(vectors, by).card)).toBe(true);
    const step = takeSharedEntry({ book, entry: read.entry, digest, digestOf: sharedDigestOf });
    if (step.kind !== "taken") throw new Error(`An entry was not taken: ${step.because}.`);
    book = step.book;
    return step.book;
  });
}

describe.each(builds)("this build, with the examples that are %s", (_which, vectors) => {
  const { invitation, share } = vectors;
  const meant = (number: number) => ({ share, number, is: vectors.keys[number - 1]?.is ?? "" });
  const keyAt = (number: number) => ({ share, number, key: keyOf(vectors, number) });

  it("knows each card and its number", async () => {
    for (const { card, host, number, statement } of vectors.computers) {
      const given = statement as ConnectSharedStatement;
      expect(sharedCardNameOf(given.card)).toBe(card);
      expect(isSharedStatementOf(given, host.publicKey)).toBe(true);
      expect(await sharedNumberOf(card)).toBe(number);
    }
  });

  it("reads the book to its end by the rules", () => {
    const last = booksOf(vectors).at(-1);
    expect(last).toMatchObject({ place: 12, closed: {}, key: { number: 2, holds: [1] } });
    expect(last?.people.map(({ isIn, may }) => ({ isIn, may }))).toEqual([
      { isIn: true, may: "own" },
      { isIn: false, may: "edit" },
      { isIn: false, may: "view" },
    ]);
  });

  it("opens each seal as whom it is for, and nobody else's", () => {
    for (const seal of vectors.seals as ReadonlyArray<ConnectSharedSeal>) {
      for (const { card, name } of vectors.computers) {
        const key = openSharedSeal(seal, meant(seal.key), keysOf(vectors, name));
        const expected = card === seal.card ? vectors.keys[seal.key - 1]?.key : undefined;
        expect(key?.toString("hex")).toBe(expected);
      }
    }
    const ring = entryIn(vectors, 7).says.ring ?? "";
    expect(openSharedRing(keyAt(2), ring, [meant(1)])).toEqual(new Map([[1, keyOf(vectors, 1)]]));
  });

  it("opens the names, the version and its picture", () => {
    for (const { name, place } of vectors.names) {
      const number = place < 7 ? 1 : 2;
      expect(openSharedName(keyAt(number), entryIn(vectors, place).says.name ?? "")).toBe(name);
    }
    const { locked, number, text } = vectors.version;
    expect(openSharedText(keyAt(number), Buffer.from(locked, "base64"))).toEqual({
      kind: "good",
      version: decodeConnectSharedVersionText(text),
    });
    for (const { data, digest, is, locked: file, piece, thing } of vectors.pieces) {
      expect(sharedThingIs(share, thing)).toBe(is);
      const plain = openSharedPiece(share, thing, piece, Buffer.from(file, "base64"));
      expect(plain?.toString("base64")).toBe(data);
      // The very same file again.
      const again = lockSharedPiece(share, thing, piece, Buffer.from(data, "base64"));
      expect(again).toMatchObject({ digest, bytes: Buffer.from(file, "base64").byteLength });
    }
  });

  it("knows the invitation however it arrives, and reads what lies under it", () => {
    const { address, random, written } = invitation;
    for (const text of [written, ...invitation.arrives]) {
      expect(readSharedCode(text, sharedDigestOf), text).toEqual({ address, random });
    }
    for (const text of invitation.mistyped) {
      expect(readSharedCode(text, sharedDigestOf), text).toBeUndefined();
    }
    expect(writeSharedCode({ address, random }, sharedDigestOf)).toBe(written);
    const keys = sharedInvitationOf({ address, random });
    expect(keys.name).toBe(invitation.name);
    for (const kind of ["offer", "answer"] as const) {
      const { by, digest, locked, text } = invitation[kind];
      const read = openSharedNote(kind, keys, locked);
      expect(read).toEqual({ says: JSON.parse(text), digest });
      expect(read?.says.card).toEqual(computerIn(vectors, by).statement.card);
    }
    const { by, ...seal } = invitation.seal;
    const at = { address, name: invitation.name };
    expect(openSharedInvitation(at, seal, keysOf(vectors, by))).toEqual(keys);
    expect(openSharedInvitation(at, seal, keysOf(vectors, "anna desk"))).toBeUndefined();
  });

  it.each(vectors.refused.map((each) => [each.name, each] as const))("refuses %s", (_name, twin) =>
    expect(read(twin)).toEqual(twin.kind === "text" ? twin.why : undefined),
  );

  /** What this build makes of a damaged twin: nothing, or why a version is no use. */
  function read(twin: ConnectSharedVectorRefusal): unknown {
    switch (twin.kind) {
      case "statement": {
        const { publicKey } = computerIn(vectors, twin.by).host;
        const statement = twin.statement as ConnectSharedStatement;
        return isSharedStatementOf(statement, publicKey) ? statement : undefined;
      }
      case "entry":
        try {
          const entry = readSharedEntry(twin.signed);
          return isSharedEntryBy(entry, keysOf(vectors, twin.by).card) ? entry : undefined;
        } catch {
          return undefined;
        }
      case "seal": {
        const at = { ...meant(twin.number), share: twin.share };
        return openSharedSeal(twin.seal as ConnectSharedSeal, at, keysOf(vectors, twin.by));
      }
      case "ring": {
        const { number } = twin;
        const at = { share, number, key: keyOf(vectors, 2) };
        const found = openSharedRing(at, twin.ring, [meant(1)]);
        return found.size === 0 ? undefined : found;
      }
      case "name":
        return openSharedName(keyAt(twin.number), twin.locked);
      case "offer":
      case "answer": {
        const { address } = invitation;
        const keys = sharedInvitationOf({ address, random: twin.random });
        // Read as one of the invitation that the others are of, whichever key opens it.
        return openSharedNote(twin.kind, keys, twin.locked);
      }
      case "text": {
        const found = openSharedText(keyAt(twin.number), Buffer.from(twin.locked, "base64"));
        return found.kind === "good" ? found.version : found.kind;
      }
      case "piece": {
        const { locked, piece, share: of, thing } = twin;
        return openSharedPiece(of, thing, piece, Buffer.from(locked, "base64"));
      }
    }
  }
});

describe("what this build makes, read by hand", () => {
  const share = randomBytes(16).toString("hex");
  const { keys: own, secret } = makeSharedCard();
  const { keys: other } = makeSharedCard();
  const key = newSharedKey();
  const at = { share, number: 3, key };

  it("keeps a card as one text, and states it", () => {
    expect(readSharedCard(secret)).toMatchObject({ name: own.name, card: own.card });
    expect(() => readSharedCard(secret.slice(0, 40))).toThrow();
    const host = exampleCurveKey(randomBytes(32));
    const [entry, knows] = [hex("let in"), [hex("another one"), hex("a third one")]];
    const statement = stateSharedCard({ entry, number: 2, knows }, own, (text) =>
      exampleHostSignature(host.privateKey, text),
    );
    const text = `octant/share-card-of/v1|${entry}|2|${own.name}|${knows.join("|")}`;
    expect(isStated(host.publicKey, text, statement.signature)).toBe(true);
    expect(isSharedStatementOf(statement, host.publicKey)).toBe(true);
  });

  it("signs entries, seals keys and locks names", () => {
    const said = signSharedEntry(
      {
        format: "octant.share-entry/1",
        share,
        place: 2,
        previous: hex("the one before"),
        at: "2026-12-29T10:00:00.000Z",
        says: { kind: "left" },
      },
      own,
    );
    expect(said.entry.card).toBe(own.name);
    expect(said.digest).toBe(hex(said.signed.text));
    const { signature } = said.signed;
    expect(isSigned(own.card.signs, `octant/share-entry/v1|${said.digest}`, signature)).toBe(true);

    const seal = sealSharedKey(at, other.card);
    const use = `octant/share-seal/v1|${share}|3|${seal.sealedBy}|${other.name}`;
    expect(unsealed(other.receives, use, seal).equals(key)).toBe(true);
    const is = derive(key, `octant/share-key/v1|${share}|3`).toString("hex");
    expect(sharedKeyIs(at)).toBe(is);
    expect(openSharedSeal(seal, { share, number: 3, is }, other)?.equals(key)).toBe(true);

    const earlier = [newSharedKey(), undefined, newSharedKey()];
    const ring = lockSharedRing(at, earlier);
    const plain = openedLetters(derive(key, `octant/share-ring/v1|${share}|3`), ring);
    expect(plain.equals(Buffer.concat(earlier.map((each) => each ?? Buffer.alloc(32))))).toBe(true);
    const holds = earlier.map((each, index) => {
      const number = index + 1;
      return { share, number, is: sharedKeyIs({ share, number, key: each ?? key }) };
    });
    expect([...openSharedRing(at, ring, holds)]).toEqual([
      [1, earlier[0]],
      [3, earlier[2]],
    ]);

    const longest = "å".repeat(64);
    expect(nameByHand(share, 3, key, lockSharedName(at, longest))).toBe(longest);
    // Its length says nothing.
    expect(lockSharedName(at, "A").length).toBe(lockSharedName(at, longest).length);
  });

  it("makes an invitation with an offer that has room for the longest name", () => {
    const address = `https://${"long-name.".repeat(20)}example.org`;
    const invitation = newSharedInvitation(address);
    const offer = decodeConnectSharedOffer(
      `${JSON.stringify(
        {
          format: "octant.share-offer/1",
          invitation: invitation.name,
          share,
          first: hex("first"),
          may: "view",
          card: own.card,
          name: "\u{1f984}".repeat(32),
          until: "2027-01-05T10:00:00.000Z",
        },
        null,
        2,
      )}\n`,
    );
    const { digest, locked } = lockSharedNote("offer", invitation, offer, own);
    const text = noteByHand("offer", invitation.name, Buffer.from(invitation.key), locked);
    expect(hex(text)).toBe(digest);
    expect(openSharedNote("offer", invitation, locked)).toEqual({ says: offer, digest });
    const sealed = sealSharedInvitation(invitation, other.card);
    const at = { address, name: invitation.name };
    expect(openSharedInvitation(at, sealed, other)).toEqual(invitation);
    expect(openSharedInvitation({ ...at, name: "0".repeat(32) }, sealed, other)).toBeUndefined();
  });

  it("locks a version with a salt of its own each time, and nothing that is too large", () => {
    const versionWith = (text: string) =>
      decodeConnectSharedVersionText(
        `${JSON.stringify(
          {
            format: "octant.share-version/1",
            share,
            artifact: {
              schemaVersion: 58,
              title: "Words",
              blocks: Array.from({ length: 120 }, (_, block) => ({
                blockId: `b${String(block)}`,
                schemaVersion: 58,
                kind: "rich-text",
                text,
              })),
            },
            shows: [],
          },
          null,
          2,
        )}\n`,
      );
    const version = versionWith("Some words.");
    const first = lockSharedText(at, version);
    const second = lockSharedText(at, version);
    expect(first?.digest).not.toBe(second?.digest);
    for (const file of [first, second]) {
      expect(file?.digest).toBe(hex(file?.data ?? ""));
      const text = textByHand(share, 3, key, file?.data ?? Buffer.alloc(0));
      expect(decodeConnectSharedVersionText(text)).toEqual(version);
    }
    const noise = randomBytes(25_000).toString("base64").slice(0, 32_768);
    expect(lockSharedText(at, versionWith(noise))).toBeDefined();
    // It would pack to little, and is still more than a reader unpacks.
    expect(lockSharedText(at, versionWith("\u0001".repeat(32_768)))).toBeUndefined();
    expect((first?.bytes ?? 0) < CONNECT_SHARED_MAX_TEXT_FILE_BYTES).toBe(true);
  });

  it("cuts a thing into pieces, and fills up only the last one", () => {
    const data = randomBytes(CONNECT_SHARED_PIECE_BYTES * 2 + 10_000);
    const thing = { sha256: hex(data), bytes: data.byteLength, secret: newSharedSecret() };
    const pieces = Array.from({ length: sharedPiecesOf(thing) }, (_, piece) => {
      const from = piece * CONNECT_SHARED_PIECE_BYTES;
      return data.subarray(from, from + CONNECT_SHARED_PIECE_BYTES);
    });
    const files = pieces.map((each, piece) => lockSharedPiece(share, thing, piece, each));
    expect(files.map(({ bytes }) => bytes)).toEqual([
      CONNECT_SHARED_PIECE_BYTES + 24,
      CONNECT_SHARED_PIECE_BYTES + 24,
      10_240,
    ]);
    const back = files.map((file, piece) => pieceByHand(share, thing, piece, file.data));
    expect(Buffer.concat(back).equals(data)).toBe(true);
    for (const [piece, file] of files.entries()) {
      expect(openSharedPiece(share, thing, piece, file.data)).toEqual(back[piece]);
    }
    expect(() => lockSharedPiece(share, thing, 2, data.subarray(0, 9_999))).toThrow();
  });
});
