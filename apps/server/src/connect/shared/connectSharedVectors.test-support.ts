// Builds the fixed examples of an artifact that people share, for a reader in
// another codebase: `docs/design/connect-shared-artifacts.md`, "Exact forms".
// Everything is made here by hand, from JSON and what the runtime itself has,
// and with none of the code that the examples test. The keys in them are made
// from names and protect nothing. The checked-in copy is
// `docs/design/fixtures/connect-shared/vectors.json`. Only what a computer
// states of its card is signed with chance in it, so builds differ in that.

import {
  createCipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  hkdfSync,
  pbkdf2Sync,
} from "node:crypto";
import { deflateRawSync } from "node:zlib";
import type { ConnectSealKey } from "../connectSeal";
import {
  exampleCurveKey,
  exampleHostSignature,
  exampleSigner,
  hybrid,
} from "../library/connectLibraryVectors.test-support";

export const CONNECT_SHARED_VECTORS_KIT = 1;

export interface ConnectSharedVectorComputer {
  readonly name: string;
  readonly host: { readonly scalar: string; readonly publicKey: string };
  readonly signs: { readonly seed: string; readonly publicKey: string };
  readonly receives: { readonly scalar: string; readonly publicKey: string };
  /** The name of its card. */
  readonly card: string;
  /** The twenty digits that people compare. */
  readonly number: string;
  readonly statement: {
    /** The digest of the list entry that let it in. */
    readonly entry: string;
    readonly number: number;
    readonly card: { readonly signs: string; readonly receives: string };
    /** The entries that let in those of its person's others that it knows. */
    readonly knows: ReadonlyArray<string>;
    readonly signature: string;
  };
}

interface Seal {
  readonly key: number;
  readonly card: string;
  readonly sealedBy: string;
  readonly sealed: string;
}

interface Signed {
  readonly text: string;
  readonly signature: string;
}

interface Note {
  /** The computer that signs it. */
  readonly by: string;
  readonly text: string;
  readonly digest: string;
  readonly locked: string;
}

/** What each of the damaged twins is given to be read as. */
export type ConnectSharedVectorRefusal = { readonly name: string } & (
  | { readonly kind: "statement"; readonly by: string; readonly statement: object }
  | { readonly kind: "entry"; readonly by: string; readonly signed: Signed }
  | {
      readonly kind: "seal";
      readonly by: string;
      readonly share: string;
      readonly number: number;
      readonly seal: Seal;
    }
  | { readonly kind: "ring"; readonly number: number; readonly ring: string }
  | { readonly kind: "name"; readonly number: number; readonly locked: string }
  | {
      readonly kind: "offer" | "answer";
      /** The random bytes of the invitation that it is read as one of. */
      readonly random: string;
      readonly locked: string;
    }
  | {
      readonly kind: "text";
      readonly number: number;
      readonly locked: string;
      readonly why: "broken" | "later";
    }
  | {
      readonly kind: "piece";
      readonly share: string;
      readonly piece: number;
      readonly thing: ConnectSharedVectorThing;
      readonly locked: string;
    }
);

export interface ConnectSharedVectorThing {
  readonly sha256: string;
  readonly bytes: number;
  readonly secret: string;
}

export interface ConnectSharedVectors {
  readonly kit: number;
  readonly share: string;
  readonly computers: ReadonlyArray<ConnectSharedVectorComputer>;
  /** The keys of the share, by their numbers from 1. */
  readonly keys: ReadonlyArray<{ readonly key: string; readonly is: string }>;
  /** Every kind of entry, in one book. */
  readonly book: ReadonlyArray<
    Signed & { readonly by: string; readonly digest: string; readonly kind: string }
  >;
  readonly seals: ReadonlyArray<Seal>;
  /** What the names that the entries hold say, by the place of the entry. */
  readonly names: ReadonlyArray<{ readonly place: number; readonly name: string }>;
  readonly version: {
    readonly number: number;
    readonly locked: string;
    readonly digest: string;
    readonly text: string;
  };
  readonly pieces: ReadonlyArray<{
    readonly thing: ConnectSharedVectorThing;
    readonly is: string;
    readonly piece: number;
    readonly locked: string;
    readonly digest: string;
    readonly data: string;
  }>;
  readonly invitation: {
    readonly address: string;
    readonly random: string;
    readonly written: string;
    /** The same one, as it may arrive. */
    readonly arrives: ReadonlyArray<string>;
    readonly mistyped: ReadonlyArray<string>;
    readonly name: string;
    readonly key: string;
    readonly offer: Note;
    readonly answer: Note;
    /** Its random bytes, for another of the owner's computers. */
    readonly seal: { readonly by: string; readonly sealedBy: string; readonly sealed: string };
  };
  readonly refused: ReadonlyArray<ConnectSharedVectorRefusal>;
}

const sha256 = (text: string | Uint8Array): Buffer => createHash("sha256").update(text).digest();
const hex = (text: string | Uint8Array): string => sha256(text).toString("hex");
const named = (what: string): Buffer => sha256(`octant shared artifact example: ${what}`);
const derive = (key: Uint8Array, use: string, salt: Uint8Array | "" = ""): Buffer =>
  Buffer.from(hkdfSync("sha256", key, salt, use, 32));
const canonical = (value: object): string => `${JSON.stringify(value, null, 2)}\n`;

/** What a computer of the examples has, apart from what it says. */
export interface ExampleComputer {
  readonly public: ConnectSharedVectorComputer;
  readonly sign: (text: string) => string;
  readonly receives: ConnectSealKey;
}

const letIn = (name: string): string => named(`${name} was let in`).toString("hex");

/** The computer that these examples call by this name, and those of its person's that it knows. */
export function exampleComputer(name: string, others: ReadonlyArray<string> = []): ExampleComputer {
  const [host, seed, scalar] = ["host", "signs", "receives"].map((what) =>
    named(`${name} ${what}`),
  ) as [Buffer, Buffer, Buffer];
  const hostKey = exampleCurveKey(host);
  const signs = exampleSigner(seed);
  const receives = exampleCurveKey(scalar);
  const card = { signs: signs.publicKey, receives: receives.publicKey };
  const cardName = hex(`octant/share-card/v1|${card.signs}|${card.receives}`);
  const drawn = pbkdf2Sync(cardName, "octant/share-number/v1", 65_536, 16, "sha256");
  const digits = String(BigInt(`0x${drawn.toString("hex")}`) % 10n ** 20n).padStart(20, "0");
  const entry = letIn(name);
  const knows = others.map(letIn);
  return {
    public: {
      name,
      host: { scalar: host.toString("hex"), publicKey: hostKey.publicKey },
      signs: { seed: seed.toString("hex"), publicKey: card.signs },
      receives: { scalar: scalar.toString("hex"), publicKey: card.receives },
      card: cardName,
      number: (digits.match(/.{4}/g) ?? []).join(" "),
      statement: {
        entry,
        number: 1,
        card,
        knows,
        signature: exampleHostSignature(
          hostKey.privateKey,
          ["octant/share-card-of/v1", entry, "1", cardName, ...knows].join("|"),
        ),
      },
    },
    sign: signs.sign,
    receives,
  };
}

/** AES-256-GCM: what is locked, and the tag after it. */
function lockedWith(
  key: Uint8Array,
  plain: Uint8Array,
  nonce: Uint8Array = Buffer.alloc(12),
  aad?: string,
): Buffer {
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, "utf8"));
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

/** With a nonce before it that is of these words, which here stands for one of chance. */
const lockedLetters = (key: Uint8Array, plain: Uint8Array, nonce: string): string => {
  const drawn = named(nonce).subarray(0, 12);
  return Buffer.concat([drawn, lockedWith(key, plain, drawn)]).toString("base64url");
};

const publicKeyOf = (written: string) =>
  createPublicKey({ key: Buffer.from(written, "base64url"), format: "der", type: "spki" });

/** Bytes that only the computer with this receiving key opens. */
function sealedTo(
  receives: string,
  useOf: (sealedBy: string) => string,
  bytes: Uint8Array,
  isWrittenAnotherWay = false,
): { readonly sealedBy: string; readonly sealed: string } {
  const scalar = named(`sealed for ${useOf("")}`);
  const made = exampleCurveKey(scalar);
  const secret = diffieHellman({
    privateKey: made.privateKey,
    publicKey: publicKeyOf(receives),
  });
  const sealedBy = isWrittenAnotherWay ? hybrid(scalar.toString("hex")) : made.publicKey;
  const key = derive(secret, useOf(sealedBy));
  return { sealedBy, sealed: lockedLetters(key, bytes, `nonce of ${useOf(sealedBy)}`) };
}

const lengthOf = (length: number): Buffer => {
  const four = Buffer.alloc(4);
  four.writeUInt32BE(length);
  return four;
};
/** A length, then the bytes, what follows them, and zeros or whatever is said to stand there. */
const filledTo = (
  size: number,
  bytes: Uint8Array,
  odd: { readonly after?: Uint8Array; readonly length?: number; readonly rest?: Uint8Array } = {},
): Buffer => {
  const parts = [lengthOf(odd.length ?? bytes.byteLength), bytes, odd.after ?? Buffer.alloc(0)];
  const all = Buffer.concat([...parts, odd.rest ?? Buffer.alloc(0)]);
  return Buffer.concat([all, Buffer.alloc(size - all.byteLength)]);
};
/** 4 KB, and above that the next eighth of a power of two. */
const stepAbove = (needed: number): number => {
  if (needed <= 4_096) return 4_096;
  const step = 2 ** (Math.ceil(Math.log2(needed)) - 1) / 8;
  return Math.ceil(needed / step) * step;
};

const flipped = (bytes: Uint8Array, at: number): Buffer => {
  const twin = Buffer.from(bytes);
  const index = at < 0 ? twin.byteLength + at : at;
  twin[index] = (twin[index] ?? 0) ^ 1;
  return twin;
};
const flippedLetters = (written: string, at: number): string =>
  flipped(Buffer.from(written, "base64url"), at).toString("base64url");

/** The same 64 bytes, with bits set that their letters have no use for. */
function spareBits(signature: string, letters: string): string {
  const at = letters.indexOf(signature.charAt(85));
  return `${signature.slice(0, 85)}${letters.charAt(at + 1)}${signature.slice(86)}`;
}
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const SHARE = named("share").toString("hex").slice(0, 32);
const NEXT_SHARE = named("next share").toString("hex").slice(0, 32);
const AT = "2026-12-29T10:00:00.000Z";
const ADDRESS = "https://connect.example.org";

const MADE = {
  text: (number: number) => `octant/share-text/v1|${SHARE}|${String(number)}`,
  words: (number: number) => `octant/share-words/v1|${SHARE}|${String(number)}`,
  ring: (number: number) => `octant/share-ring/v1|${SHARE}|${String(number)}`,
  key: (number: number) => `octant/share-key/v1|${SHARE}|${String(number)}`,
};

export function buildConnectSharedVectors(): ConnectSharedVectors {
  const desk = exampleComputer("anna desk", ["anna laptop"]);
  const laptop = exampleComputer("anna laptop", ["anna desk"]);
  const ben = exampleComputer("ben desk", ["ben laptop", "ben studio"]);
  const cara = exampleComputer("cara desk");
  const keys = ["key 1", "key 2"].map(named) as [Buffer, Buffer];
  const is = keys.map((key, at) => derive(key, MADE.key(at + 1)).toString("hex"));

  const lockedName = (number: 1 | 2, plain: Uint8Array): string =>
    lockedLetters(
      derive(keys[number - 1] ?? Buffer.alloc(0), MADE.words(number)),
      plain,
      `name ${hex(plain)}`,
    );
  const nameOf = (number: 1 | 2, name: string): string =>
    lockedName(number, filledTo(256, Buffer.from(name, "utf8")));
  const sealOf = (
    number: 1 | 2,
    to: ExampleComputer,
    odd: { readonly bytes?: Uint8Array; readonly isWrittenAnotherWay?: boolean } = {},
  ): Seal => ({
    key: number,
    card: to.public.card,
    ...sealedTo(
      to.public.receives.publicKey,
      (by) => `octant/share-seal/v1|${SHARE}|${String(number)}|${by}|${to.public.card}`,
      odd.bytes ?? keys[number - 1] ?? Buffer.alloc(0),
      odd.isWrittenAnotherWay,
    ),
  });

  // What the version shows, in one piece.
  const picture = Buffer.concat(
    Array.from({ length: 20 }, (_, at) => named(`picture ${String(at)}`)),
  );
  const thing: ConnectSharedVectorThing = {
    sha256: hex(picture),
    bytes: picture.byteLength,
    secret: named("the picture's own").toString("base64url"),
  };
  const isThing = hex(
    `octant/share-thing/v1|${SHARE}|${thing.sha256}|${String(thing.bytes)}|${thing.secret}`,
  );
  const lockPiece = (plain: Uint8Array, piece = 0): Buffer => {
    const use = `octant/share-piece/v1|${SHARE}|${String(piece)}`;
    const key = derive(Buffer.from(thing.secret, "base64url"), use);
    return Buffer.concat([
      Buffer.from("octshr/1", "ascii"),
      lockedWith(key, plain, Buffer.alloc(12), use),
    ]);
  };
  const filledPicture = Buffer.concat([picture, Buffer.alloc(4_096 - 8 - 16 - picture.byteLength)]);
  const piece = lockPiece(filledPicture);

  // The version.
  const versionText = canonical({
    format: "octant.share-version/1",
    share: SHARE,
    own: hex(`octant/share-own-version/v1|${SHARE}|9b1d6c3a-27e4-4f58-8c0b-6a5d41f7e902`),
    artifact: {
      schemaVersion: 58,
      title: "What we found",
      blocks: [
        { blockId: "head", schemaVersion: 58, kind: "heading", level: 1, text: "What we found" },
        {
          blockId: "words",
          schemaVersion: 58,
          kind: "rich-text",
          text: "Two of the **three** pumps — see below.",
        },
        {
          blockId: "shot",
          schemaVersion: 58,
          kind: "image",
          keptImage: { sha256: thing.sha256, byteLength: thing.bytes },
          alt: "The third pump",
        },
      ],
    },
    shows: [{ name: `kept-image:${thing.sha256}`, thing: 1, ...thing }],
  });
  /** What stands inside the file of a version, whether or not it is as it should be. */
  const plainOf = (
    text: string,
    odd: {
      readonly length?: number;
      readonly after?: Uint8Array;
      readonly packedMore?: Uint8Array;
      readonly bytes?: number;
    } = {},
  ): Buffer => {
    const packed = Buffer.concat([deflateRawSync(text), odd.packedMore ?? Buffer.alloc(0)]);
    const size = odd.bytes ?? stepAbove(8 + 32 + 4 + packed.byteLength + 16);
    return filledTo(size - 8 - 32 - 16, packed, odd);
  };
  const salt = named("salt");
  const lockText = (plain: Uint8Array, number: 1 | 2 = 1): Buffer => {
    const use = MADE.text(number);
    const key = derive(keys[number - 1] ?? Buffer.alloc(0), use, salt);
    return Buffer.concat([
      Buffer.from("octshr/1", "ascii"),
      salt,
      lockedWith(key, plain, Buffer.alloc(12), use),
    ]);
  };
  const version = lockText(plainOf(versionText));
  const byBen = lockText(
    plainOf(versionText.replace("**three**", "**four**").replace(/ {2}"own".*\n/, "")),
    2,
  );
  const fileOf = (file: Buffer) => ({ digest: hex(file), bytes: file.byteLength });

  // The invitation.
  const random = named("random");
  const letters = random.toString("base64url");
  const invitation = derive(random, `octant/share-invitation-name/v1|${ADDRESS}`)
    .subarray(0, 16)
    .toString("hex");
  const invitationKey = derive(random, `octant/share-invitation-key/v1|${ADDRESS}`);
  const check = sha256(`octant/share-invitation/v1|${ADDRESS}|${letters}`)
    .subarray(0, 3)
    .toString("base64url");
  const inside = `${letters}${Buffer.from(ADDRESS, "utf8").toString("base64url")}${check}`;
  const written = `[octant-share ${inside}]`;
  const noteSigned = (kind: "offer" | "answer", text: string) =>
    `octant/share-${kind}/v1|${invitation}|${hex(text)}`;
  /** An offer or an answer, whether or not it is as it should be. */
  const lockNote = (
    kind: "offer" | "answer",
    text: string,
    by: Pick<ExampleComputer, "sign">,
    odd: { readonly rest?: Uint8Array; readonly length?: number } = {},
  ): string =>
    lockedLetters(
      invitationKey,
      filledTo(2_048, Buffer.from(text, "utf8"), {
        ...odd,
        after: Buffer.from(by.sign(noteSigned(kind, text)), "base64"),
      }),
      `${kind} ${hex(text)}`,
    );
  const noteBy = (kind: "offer" | "answer", by: ExampleComputer, text: string): Note => ({
    by: by.public.name,
    text,
    digest: hex(text),
    locked: lockNote(kind, text, by),
  });

  // The book, with every kind of entry.
  const book: ConnectSharedVectors["book"][number][] = [];
  const entryText = (by: ExampleComputer, says: object, change: object = {}): string =>
    canonical({
      format: "octant.share-entry/1",
      share: SHARE,
      place: book.length + 1,
      previous: book.at(-1)?.digest ?? "0".repeat(64),
      at: AT,
      card: by.public.card,
      says,
      ...change,
    });
  const signedBy = (by: Pick<ExampleComputer, "sign">, text: string): Signed => ({
    text,
    signature: by.sign(`octant/share-entry/v1|${hex(text)}`),
  });
  const say = (
    by: ExampleComputer,
    says: { readonly kind: string; readonly [field: string]: unknown },
  ) => {
    const text = entryText(by, says);
    book.push({
      kind: says.kind,
      by: by.public.name,
      digest: hex(text),
      ...signedBy(by, text),
    });
  };
  say(desk, {
    kind: "open",
    rules: 1,
    cards: [desk.public.statement.card],
    mark: hex(`octant/share-artifact/v1|${SHARE}|3f0c2d5e-8a41-4b7c-9d26-51e7a8b0c4f2`),
    key: is[0],
    name: nameOf(1, "Anna"),
  });
  say(desk, { kind: "admit", cards: [laptop.public.statement.card] });
  say(desk, {
    kind: "version",
    file: fileOf(version),
    brings: [{ is: isThing, files: [fileOf(piece)] }],
    shows: [[1, 1]],
  });
  const offer = noteBy(
    "offer",
    desk,
    canonical({
      format: "octant.share-offer/1",
      invitation,
      share: SHARE,
      first: book[0]?.digest,
      may: "view",
      card: desk.public.statement.card,
      name: "Anna",
      until: "2027-01-05T10:00:00.000Z",
    }),
  );
  const answer = noteBy(
    "answer",
    ben,
    canonical({
      format: "octant.share-answer/1",
      invitation,
      offer: offer.digest,
      card: ben.public.statement.card,
      name: "Ben Ågård",
    }),
  );
  say(desk, {
    kind: "give",
    person: 1,
    may: "view",
    cards: [ben.public.statement.card],
    answer: hex(answer.locked),
    name: nameOf(1, "Ben Ågård"),
  });
  say(desk, { kind: "right", person: 1, may: "edit" });
  say(desk, { kind: "drop", cards: [laptop.public.card] });
  const ringPlain = keys[0];
  const ring = lockedLetters(derive(keys[1], MADE.ring(2)), ringPlain, "ring 2");
  say(ben, { kind: "key", number: 2, key: is[1], ring });
  say(ben, { kind: "version", file: fileOf(byBen), shows: [[1, 1]] });
  say(desk, {
    kind: "give",
    person: 2,
    may: "view",
    cards: [cara.public.statement.card],
    name: nameOf(2, "Cara"),
  });
  say(cara, { kind: "left" });
  say(desk, { kind: "end", person: 1 });
  say(desk, { kind: "close", next: NEXT_SHARE });

  const seals = [
    ...[desk, laptop, ben].map((to) => sealOf(1, to)),
    ...[desk, ben, cara].map((to) => sealOf(2, to)),
  ];

  // The damaged twins, each for one thing.
  const refused: ConnectSharedVectorRefusal[] = [];
  const { statement } = ben.public;
  const hostSigned = (change: object, text: string) => ({
    ...statement,
    ...change,
    signature: exampleHostSignature(
      exampleCurveKey(Buffer.from(ben.public.host.scalar, "hex")).privateKey,
      text,
    ),
  });
  const refuseStatement = (name: string, given: object, by = ben) =>
    refused.push({ name, kind: "statement", by: by.public.name, statement: given });
  refuseStatement("a card that another computer stated", statement, cara);
  refuseStatement("a card stated for another acceptance", {
    ...statement,
    entry: cara.public.statement.entry,
  });
  refuseStatement("a card stated with another number", { ...statement, number: 2 });
  refuseStatement("a card whose computer knows one more than was stated", {
    ...statement,
    knows: [...statement.knows, letIn("mallory desk")],
  });
  refuseStatement("a card whose computer knows one less than was stated", {
    ...statement,
    knows: statement.knows.slice(1),
  });
  refuseStatement("a card with another key to receive with than was stated", {
    ...statement,
    card: { ...statement.card, receives: cara.public.receives.publicKey },
  });
  refuseStatement("a card stated with a signature written another way", {
    ...statement,
    signature: spareBits(statement.signature, BASE64URL),
  });
  const odd = { ...statement.card, receives: hybrid(ben.public.receives.scalar) };
  const oddName = hex(`octant/share-card/v1|${odd.signs}|${odd.receives}`);
  const statedAs = (use: string, card: string): string =>
    [use, statement.entry, "1", card, ...statement.knows].join("|");
  refuseStatement(
    "a card with a key to receive with that is written another way",
    hostSigned({ card: odd }, statedAs("octant/share-card-of/v1", oddName)),
  );
  refuseStatement(
    "a card stated in words that are meant for something else",
    hostSigned({}, statedAs("octant/library-keys/v1", ben.public.card)),
  );

  const [first, , , given] = book;
  if (first === undefined || given === undefined) throw new Error("The book is too short.");
  const refuseEntry = (name: string, signed: Signed, by = desk) =>
    refused.push({ name, kind: "entry", by: by.public.name, signed });
  refuseEntry("an entry signed by another card", signedBy(cara, first.text));
  refuseEntry("an entry with one letter changed after it was signed", {
    ...given,
    text: given.text.replace('"may": "view"', '"may": "edit"'),
  });
  refuseEntry("an entry with a signature written another way", {
    ...first,
    signature: spareBits(first.signature, BASE64),
  });
  refuseEntry("an entry signed for something else", {
    ...first,
    signature: desk.sign(`octant/share-offer/v1|${hex(first.text)}`),
  });
  refuseEntry("an entry that is not in its one form", signedBy(desk, `${first.text}\n`));
  refuseEntry(
    "an entry with something more in it",
    signedBy(desk, entryText(desk, { kind: "left", more: true })),
  );
  refuseEntry(
    "an entry of a kind that these rules do not know",
    signedBy(desk, entryText(desk, { kind: "rename", name: nameOf(1, "Anna") })),
  );
  refuseEntry(
    "an entry of another format",
    signedBy(desk, entryText(desk, { kind: "left" }, { format: "octant.share-entry/2" })),
  );

  const good = sealOf(2, ben);
  const refuseSeal = (name: string, seal: Seal, change: object = {}) =>
    refused.push({
      name,
      kind: "seal",
      by: "ben desk",
      share: SHARE,
      number: 2,
      seal,
      ...change,
    });
  refuseSeal("a seal for another card", sealOf(2, cara));
  refuseSeal("a seal for another card that says it is for this one", {
    ...sealOf(2, cara),
    card: ben.public.card,
  });
  refuseSeal("a seal of another key of the share", sealOf(1, ben));
  refuseSeal("a seal of another key that says it is this one", { ...sealOf(1, ben), key: 2 });
  refuseSeal("a seal of a key of another share", good, { share: NEXT_SHARE });
  refuseSeal(
    "a seal that holds another key than the book means",
    sealOf(2, ben, { bytes: keys[0] }),
  );
  refuseSeal("a seal with one bit changed", { ...good, sealed: flippedLetters(good.sealed, 20) });
  refuseSeal(
    "a seal made with a key that is written another way",
    sealOf(2, ben, { isWrittenAnotherWay: true }),
  );

  const refuseRing = (name: string, given: string, number = 2) =>
    refused.push({ name, kind: "ring", number, ring: given });
  refuseRing("the earlier keys with one bit changed", flippedLetters(ring, 40));
  refuseRing("the earlier keys as those of another new key", ring, 1);
  refuseRing(
    "an earlier key that is not the one that the book means",
    lockedLetters(derive(keys[1], MADE.ring(2)), named("another key"), "ring of another"),
  );
  refuseRing(
    "an earlier key that its writer did not have",
    lockedLetters(derive(keys[1], MADE.ring(2)), Buffer.alloc(32), "ring of zeros"),
  );

  const anna = Buffer.from("Anna", "utf8");
  const refuseName = (name: string, locked: string, number = 1) =>
    refused.push({ name, kind: "name", number, locked });
  refuseName("a name under another key", nameOf(1, "Anna"), 2);
  refuseName("a name with one bit changed", flippedLetters(nameOf(1, "Anna"), 30));
  refuseName(
    "a name with something after it",
    lockedName(1, filledTo(256, anna, { rest: Buffer.from([0, 0, 1]) })),
  );
  refuseName(
    "a name with a length past its end",
    lockedName(1, filledTo(256, anna, { length: 253 })),
  );
  refuseName("a name that is no text", lockedName(1, filledTo(256, Buffer.from([0xc3, 0x28]))));

  const refuseNote = (
    name: string,
    kind: "offer" | "answer",
    locked: string,
    secret: Uint8Array = random,
  ) => refused.push({ name, kind, random: Buffer.from(secret).toString("base64url"), locked });
  refuseNote("an offer of another invitation", "offer", offer.locked, named("another invitation"));
  refuseNote("an offer with one bit changed", "offer", flippedLetters(offer.locked, 100));
  refuseNote("an offer signed by another card", "offer", lockNote("offer", offer.text, cara));
  refuseNote(
    "an offer that says another invitation inside",
    "offer",
    lockNote("offer", offer.text.replace(invitation, NEXT_SHARE), desk),
  );
  refuseNote(
    "an offer that is not in its one form",
    "offer",
    lockNote("offer", `${offer.text}\n`, desk),
  );
  refuseNote(
    "an offer with something after its signature",
    "offer",
    lockNote("offer", offer.text, desk, { rest: Buffer.from([1]) }),
  );
  refuseNote(
    "an offer with a length past its end",
    "offer",
    lockNote("offer", offer.text, desk, { length: 0xffffffff }),
  );
  refuseNote("an answer that is given as an offer", "offer", answer.locked);
  refuseNote("an offer that is given as an answer", "answer", offer.locked);
  refuseNote("an answer signed as an offer", "answer", lockNote("offer", answer.text, ben));
  refuseNote("an answer signed by another card", "answer", lockNote("answer", answer.text, cara));

  const refuseText = (
    name: string,
    file: Uint8Array,
    {
      number = 1,
      why = "broken",
    }: { readonly number?: number; readonly why?: "broken" | "later" } = {},
  ) =>
    refused.push({
      name,
      kind: "text",
      number,
      locked: Buffer.from(file).toString("base64"),
      why,
    } as ConnectSharedVectorRefusal);
  refuseText("a version under another key", version, { number: 2 });
  refuseText("a version with another mark in front", flipped(version, 7));
  refuseText("a version with another salt", flipped(version, 8));
  refuseText("a version with one bit changed", flipped(version, 200));
  refuseText("a version with another tag", flipped(version, -1));
  refuseText("a version that was cut short", version.subarray(0, -1));
  refuseText("a version that is nearly nothing", version.subarray(0, 60));
  refuseText(
    "a version with something after its text",
    lockText(plainOf(versionText, { after: Buffer.from([0, 0, 1]) })),
  );
  refuseText(
    "a version with something after the packed text",
    lockText(plainOf(versionText, { packedMore: Buffer.from([0]) })),
  );
  refuseText(
    "a version that is a step larger than it has to be",
    lockText(plainOf(versionText, { bytes: 4_608 })),
  );
  refuseText(
    "a version with a length past its end",
    lockText(plainOf(versionText, { length: 0xffffffff })),
  );
  refuseText(
    "a version with a length that is one too small",
    lockText(plainOf(versionText, { length: deflateRawSync(versionText).byteLength - 1 })),
  );
  refuseText(
    "a version that would unpack to more than one may hold",
    lockText(plainOf(`${versionText}${" ".repeat(16 * 1024 * 1024)}`)),
  );
  refuseText("a version that is not in its one form", lockText(plainOf(`${versionText}\n`)));
  refuseText(
    "a version that says another share inside",
    lockText(plainOf(versionText.replace(SHARE, NEXT_SHARE))),
  );
  refuseText(
    "a version that says where the artifact was made",
    lockText(
      plainOf(
        versionText.replace(
          '"title": "What we found",',
          '"title": "What we found",\n    "presentation": "inline",',
        ),
      ),
    ),
  );
  refuseText(
    "a version of a newer artifact format",
    lockText(plainOf(versionText.replaceAll('"schemaVersion": 58', '"schemaVersion": 1000000'))),
    { why: "later" },
  );

  const refusePiece = (
    name: string,
    file: Uint8Array,
    change: { readonly share?: string; readonly piece?: number; readonly thing?: object } = {},
  ) =>
    refused.push({
      name,
      kind: "piece",
      share: SHARE,
      piece: 0,
      locked: Buffer.from(file).toString("base64"),
      ...change,
      thing: { ...thing, ...change.thing },
    });
  refusePiece("a piece in another share", piece, { share: NEXT_SHARE });
  refusePiece("a piece in another place", lockPiece(filledPicture, 1));
  refusePiece("a piece of a thing with other random bytes", piece, {
    thing: { secret: named("another").toString("base64url") },
  });
  refusePiece("a piece of a thing that is one byte shorter", piece, {
    thing: { bytes: thing.bytes - 1 },
  });
  refusePiece("a piece of a thing that takes another size of file", piece, {
    thing: { bytes: 5_000 },
  });
  refusePiece("a piece with one bit changed", flipped(piece, 100));
  refusePiece("a piece with another mark in front", flipped(piece, 7));
  refusePiece("a piece that was cut short", piece.subarray(0, -1));
  refusePiece("a piece with something after its bytes", lockPiece(flipped(filledPicture, -1)));

  return {
    kit: CONNECT_SHARED_VECTORS_KIT,
    share: SHARE,
    computers: [desk, laptop, ben, cara].map((each) => each.public),
    keys: keys.map((key, at) => ({ key: key.toString("hex"), is: is[at] ?? "" })),
    book,
    seals,
    names: [
      { place: 1, name: "Anna" },
      { place: 4, name: "Ben Ågård" },
      { place: 9, name: "Cara" },
    ],
    version: {
      number: 1,
      locked: version.toString("base64"),
      digest: hex(version),
      text: versionText,
    },
    pieces: [
      {
        thing,
        is: isThing,
        piece: 0,
        locked: piece.toString("base64"),
        digest: hex(piece),
        data: picture.toString("base64"),
      },
    ],
    invitation: {
      address: ADDRESS,
      random: letters,
      written,
      arrives: [
        `Hello Ben,\n\nI want to share something with you.\n${written}\n\nAnna`,
        inside,
        `> [octant-\n> share ${inside.slice(0, 40)}\n> ${inside.slice(40)}]`.replace(
          "octant-\n> share",
          "octant-share",
        ),
        ` ${written} `,
      ],
      mistyped: [
        written.replace(inside, inside.slice(1)),
        written.replace(inside, inside.slice(0, -1)),
        written.replace(inside, `${letters.startsWith("A") ? "B" : "A"}${inside.slice(1)}`),
        written.replace(inside, `${inside}A`),
        "[octant-share ]",
        "Hello",
      ],
      name: invitation,
      key: invitationKey.toString("hex"),
      offer,
      answer,
      seal: {
        by: "anna laptop",
        ...sealedTo(
          laptop.public.receives.publicKey,
          (by) => `octant/share-invitation-seal/v1|${invitation}|${by}|${laptop.public.card}`,
          random,
        ),
      },
    },
    refused,
  };
}
