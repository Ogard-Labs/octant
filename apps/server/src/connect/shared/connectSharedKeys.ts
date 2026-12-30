// The keys of what people share with each other: the two of a computer's card,
// the keys of each share with the seals and the ring that hand them on, and
// what an invitation is locked with. docs/design/connect-shared-artifacts.md,
// "The keys of a share" and "Exact forms", owns the rules.

import { createCipheriv, createDecipheriv, pbkdf2, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import {
  decodeConnectSharedAnswer,
  decodeConnectSharedEntry,
  decodeConnectSharedOffer,
  decodeConnectSharedStatement,
  encodeConnectSharedAnswer,
  encodeConnectSharedEntry,
  encodeConnectSharedOffer,
  type ConnectSharedAnswer,
  type ConnectSharedCard,
  type ConnectSharedEntry,
  type ConnectSharedOffer,
  type ConnectSharedSeal,
  type ConnectSharedSigned,
  type ConnectSharedStatement,
} from "@octant/contracts/connect-shared";
import {
  SHARED_INVITATION_USES,
  SHARED_KEY_USES,
  SHARED_NAME_BYTES,
  SHARED_NOTE_BYTES,
  SHARED_NUMBER,
  sharedCardText,
  sharedEntryText,
  sharedNoteText,
  sharedStatementText,
  writeSharedNumber,
  type ConnectInvitationCode,
} from "@octant/domain/connect-shared-forms";
import { verifySignature } from "../../hub/hubCrypto";
import {
  isCanonicalReplicaPublicKey,
  isReplicaSigningKey,
  verifyReplicaEntrySignature,
} from "../../replica/replicaDeviceKeyService";
import { openConnectBytes, sealConnectBytes, type ConnectSealKey } from "../connectSeal";
import {
  isLibraryReceivingKey,
  libraryDigestOf,
  libraryKeyFor,
  makeLibraryRow,
  readLibraryRow,
} from "../library/connectLibraryKeys";

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SIGNATURE_BYTES = 64;

/** SHA-256 in lowercase hex. */
export const sharedDigestOf = libraryDigestOf;

/** Whether a signature is written the one way there is and holds. */
const holds = (publicKeyBase64: string, text: string, signatureBase64: string): boolean =>
  Buffer.from(signatureBase64, "base64").toString("base64") === signatureBase64 &&
  verifyReplicaEntrySignature({
    publicKeyBase64,
    payload: Buffer.from(text, "utf8"),
    signatureBase64,
  });

// Cards.

/** What this computer goes by in shares, with the halves that only it has. */
export interface SharedCardKeys {
  readonly name: string;
  readonly card: ConnectSharedCard;
  readonly sign: (text: string) => string;
  readonly receives: ConnectSealKey;
}

export const sharedCardNameOf = (card: ConnectSharedCard): string =>
  sharedDigestOf(sharedCardText(card));

function cardOf({ receives, writes }: ReturnType<typeof readLibraryRow>): SharedCardKeys {
  const card = {
    signs: writes.publicKey,
    receives: receives.publicKey,
  } as ConnectSharedCard;
  return { name: sharedCardNameOf(card), card, sign: writes.sign, receives };
}

/** A new card, and the text that its computer keeps it as. Whoever has that is this computer. */
export function makeSharedCard(): { readonly keys: SharedCardKeys; readonly secret: string } {
  const { keys, secret } = makeLibraryRow();
  return { keys: cardOf(keys), secret };
}

/** Throws where the text is not one that a card was kept as. */
export const readSharedCard = (secret: string): SharedCardKeys => cardOf(readLibraryRow(secret));

/** Whether something can be signed and received with both keys, each written the one way there is. */
export const isSharedCard = ({ receives, signs }: ConnectSharedCard): boolean =>
  isCanonicalReplicaPublicKey(signs) &&
  isReplicaSigningKey(signs) &&
  isLibraryReceivingKey(receives);

const derive = promisify(pbkdf2);
/** The twenty digits that two people compare. It takes a moment, which is what makes it hard to forge. */
export async function sharedNumberOf(cardName: string): Promise<string> {
  const { bytes, rounds, salt } = SHARED_NUMBER;
  return writeSharedNumber(await derive(cardName, salt, rounds, bytes, "sha256"));
}

/** Says with the host identity key whose card it is, and which others that computer knows. */
export function stateSharedCard(
  of: Pick<ConnectSharedStatement, "entry" | "knows" | "number">,
  { card, name }: SharedCardKeys,
  sign: (text: string) => string,
): ConnectSharedStatement {
  const { entry, knows, number } = of;
  const signature = sign(sharedStatementText(of, name));
  return decodeConnectSharedStatement({ entry, number, card, knows, signature });
}

/** Whether the computer with this host identity said so. */
export const isSharedStatementOf = (
  { card, entry, knows, number, signature }: ConnectSharedStatement,
  publicKey: string,
): boolean =>
  isSharedCard(card) &&
  Buffer.from(signature, "base64url").toString("base64url") === signature &&
  verifySignature({
    payload: sharedStatementText({ entry, knows, number }, sharedCardNameOf(card)),
    signature,
    publicKey,
  });

// Entries.

export interface SharedEntryRead {
  readonly signed: ConnectSharedSigned;
  readonly digest: string;
  readonly entry: ConnectSharedEntry;
}

export function signSharedEntry(
  entry: Omit<typeof ConnectSharedEntry.Encoded, "card">,
  { name, sign }: Pick<SharedCardKeys, "name" | "sign">,
): SharedEntryRead {
  const text = encodeConnectSharedEntry({ ...entry, card: name });
  const digest = sharedDigestOf(text);
  const signed = { text, signature: sign(sharedEntryText(digest)) };
  return { signed, digest, entry: decodeConnectSharedEntry(text) };
}

/** Throws unless the text is an entry in its one form. Who signed it is asked apart from here. */
export const readSharedEntry = (signed: ConnectSharedSigned): SharedEntryRead => ({
  signed,
  digest: sharedDigestOf(signed.text),
  entry: decodeConnectSharedEntry(signed.text),
});

export const isSharedEntryBy = (
  { digest, signed }: Pick<SharedEntryRead, "digest" | "signed">,
  card: ConnectSharedCard,
): boolean => holds(card.signs, sharedEntryText(digest), signed.signature);

// The keys of a share.

/** One of its keys, and which it is. */
export interface SharedKeyAt {
  readonly share: string;
  readonly number: number;
  readonly key: Uint8Array;
}

/** The key that a book means: only that one is what the entry that began it says. */
export interface SharedKeyMeant {
  readonly share: string;
  readonly number: number;
  readonly is: string;
}

export const newSharedKey = (): Buffer => randomBytes(KEY_BYTES);

/** What only this key has, which the entry that begins it says. */
export const sharedKeyIs = ({ key, number, share }: SharedKeyAt): string =>
  libraryKeyFor(key, SHARED_KEY_USES.key({ share, number })).toString("hex");

/** The bytes, if they are the key that is meant. */
const keyIfMeant = (bytes: Buffer, { is, number, share }: SharedKeyMeant): Buffer | undefined =>
  bytes.byteLength === KEY_BYTES && sharedKeyIs({ share, number, key: bytes }) === is
    ? bytes
    : undefined;

export function sealSharedKey(
  { key, number, share }: SharedKeyAt,
  card: ConnectSharedCard,
): ConnectSharedSeal {
  const name = sharedCardNameOf(card);
  const sealed = sealConnectBytes({
    sealTo: card.receives,
    contextOf: (sealedBy) => SHARED_KEY_USES.seal({ share, number }, { sealedBy, card: name }),
    bytes: key,
  });
  return { key: number, card: name, ...sealed } as ConnectSharedSeal;
}

/** Nothing when it was sealed to another card, or holds another key than the one that is meant. */
export function openSharedSeal(
  { card, key: number, sealed, sealedBy }: ConnectSharedSeal,
  meant: SharedKeyMeant,
  own: SharedCardKeys,
): Buffer | undefined {
  if (card !== own.name || number !== meant.number || !isLibraryReceivingKey(sealedBy)) {
    return undefined;
  }
  const context = SHARED_KEY_USES.seal(meant, { sealedBy, card });
  try {
    return keyIfMeant(openConnectBytes({ key: own.receives, sealedBy, context, sealed }), meant);
  } catch {
    return undefined;
  }
}

function lockBytes(key: Uint8Array, plain: Uint8Array): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const body = [cipher.update(plain), cipher.final()];
  return Buffer.concat([nonce, ...body, cipher.getAuthTag()]).toString("base64url");
}

/** Throws where the key is another, or something in it was changed. */
function openBytes(key: Uint8Array, locked: string): Buffer {
  const bytes = Buffer.from(locked, "base64url");
  const nonce = bytes.subarray(0, NONCE_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
  return Buffer.concat([
    decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES)),
    decipher.final(),
  ]);
}

const LOST = Buffer.alloc(KEY_BYTES);

/** The earlier keys that a new one holds, in their order. One that nobody here has stands as zeros. */
export const lockSharedRing = (
  { key, number, share }: SharedKeyAt,
  earlier: ReadonlyArray<Uint8Array | undefined>,
): string =>
  lockBytes(
    libraryKeyFor(key, SHARED_KEY_USES.ring({ share, number })),
    Buffer.concat(earlier.map((each) => each ?? LOST)),
  );

/** The earlier keys that a ring holds, by their numbers. One that is not what is meant is lost. */
export function openSharedRing(
  { key, number, share }: SharedKeyAt,
  ring: string,
  holds: ReadonlyArray<SharedKeyMeant>,
): ReadonlyMap<number, Buffer> {
  const found = new Map<number, Buffer>();
  let keys: Buffer;
  try {
    keys = openBytes(libraryKeyFor(key, SHARED_KEY_USES.ring({ share, number })), ring);
  } catch {
    return found;
  }
  for (const [at, meant] of holds.entries()) {
    const each = Buffer.from(keys.subarray(at * KEY_BYTES, (at + 1) * KEY_BYTES));
    const known = keyIfMeant(each, meant);
    if (known !== undefined) found.set(meant.number, known);
  }
  return found;
}

// Words that are filled up, so that their length says nothing.

const LENGTH_BYTES = 4;
const readText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function filled(size: number, parts: ReadonlyArray<Uint8Array>): Buffer {
  const plain = Buffer.alloc(size);
  let at = 0;
  for (const part of parts) {
    plain.set(part, at);
    at += part.byteLength;
  }
  return plain;
}

const lengthOf = (bytes: Uint8Array): Buffer => {
  const length = Buffer.alloc(LENGTH_BYTES);
  length.writeUInt32BE(bytes.byteLength);
  return length;
};

/** The words, and what is written behind them. Throws where the rest is not zeros. */
function wordsIn(plain: Buffer, behind = 0): { readonly text: string; readonly rest: Buffer } {
  const end = LENGTH_BYTES + plain.readUInt32BE(0);
  const last = end + behind;
  if (last > plain.byteLength || plain.subarray(last).some((byte) => byte !== 0)) {
    throw new Error("What is filled up has a length and zeros after it.");
  }
  return {
    text: readText.decode(plain.subarray(LENGTH_BYTES, end)),
    rest: plain.subarray(end, last),
  };
}

export function lockSharedName({ key, number, share }: SharedKeyAt, name: string): string {
  const text = Buffer.from(name, "utf8");
  const plain = filled(SHARED_NAME_BYTES, [lengthOf(text), text]);
  return lockBytes(libraryKeyFor(key, SHARED_KEY_USES.words({ share, number })), plain);
}

export function openSharedName(
  { key, number, share }: SharedKeyAt,
  locked: string,
): string | undefined {
  try {
    const use = SHARED_KEY_USES.words({ share, number });
    return wordsIn(openBytes(libraryKeyFor(key, use), locked)).text;
  } catch {
    return undefined;
  }
}

// Invitations.

export interface SharedInvitationKeys extends ConnectInvitationCode {
  /** What the service calls it. */
  readonly name: string;
  /** Locks the offer and the answers. */
  readonly key: Uint8Array;
}

export const newSharedInvitation = (address: string): SharedInvitationKeys =>
  sharedInvitationOf({ address, random: randomBytes(KEY_BYTES).toString("base64url") });

export function sharedInvitationOf({
  address,
  random,
}: ConnectInvitationCode): SharedInvitationKeys {
  const bytes = Buffer.from(random, "base64url");
  const name = libraryKeyFor(bytes, SHARED_INVITATION_USES.name(address));
  return {
    address,
    random,
    name: name.subarray(0, 16).toString("hex"),
    key: libraryKeyFor(bytes, SHARED_INVITATION_USES.key(address)),
  };
}

/** Another of the owner's computers can go on with the invitation by this. */
export function sealSharedInvitation(
  { name, random }: SharedInvitationKeys,
  card: ConnectSharedCard,
): { readonly sealedBy: string; readonly sealed: string } {
  const to = sharedCardNameOf(card);
  return sealConnectBytes({
    sealTo: card.receives,
    contextOf: (sealedBy) => SHARED_INVITATION_USES.seal(name, { sealedBy, card: to }),
    bytes: Buffer.from(random, "base64url"),
  });
}

/** Nothing when it is not of the invitation with that name, or was sealed to another card. */
export function openSharedInvitation(
  { address, name }: { readonly address: string; readonly name: string },
  { sealed, sealedBy }: { readonly sealedBy: string; readonly sealed: string },
  own: SharedCardKeys,
): SharedInvitationKeys | undefined {
  if (!isLibraryReceivingKey(sealedBy)) return undefined;
  try {
    const context = SHARED_INVITATION_USES.seal(name, { sealedBy, card: own.name });
    const bytes = openConnectBytes({ key: own.receives, sealedBy, context, sealed });
    const found = sharedInvitationOf({ address, random: bytes.toString("base64url") });
    return bytes.byteLength === KEY_BYTES && found.name === name ? found : undefined;
  } catch {
    return undefined;
  }
}

interface Notes {
  readonly offer: ConnectSharedOffer;
  readonly answer: ConnectSharedAnswer;
}
const NOTES: {
  readonly [Kind in keyof Notes]: {
    readonly write: (note: Omit<Notes[Kind], "card"> & Pick<Notes[Kind], "card">) => string;
    readonly read: (text: string) => Notes[Kind];
  };
} = {
  offer: { write: encodeConnectSharedOffer, read: decodeConnectSharedOffer },
  answer: { write: encodeConnectSharedAnswer, read: decodeConnectSharedAnswer },
};

export interface SharedNoteRead<Kind extends keyof Notes> {
  readonly says: Notes[Kind];
  /** The digest of its text. */
  readonly digest: string;
}

/** An offer or an answer, signed by the card that it names. */
export function lockSharedNote<Kind extends keyof Notes>(
  kind: Kind,
  { key, name }: SharedInvitationKeys,
  says: Notes[Kind],
  { sign }: Pick<SharedCardKeys, "sign">,
): { readonly locked: string; readonly digest: string } {
  const text = NOTES[kind].write(says);
  const digest = sharedDigestOf(text);
  const signature = Buffer.from(sign(sharedNoteText(kind, name, digest)), "base64");
  const bytes = Buffer.from(text, "utf8");
  if (LENGTH_BYTES + bytes.byteLength + SIGNATURE_BYTES > SHARED_NOTE_BYTES) {
    throw new Error("An offer or an answer is larger than it can be.");
  }
  const plain = filled(SHARED_NOTE_BYTES, [lengthOf(bytes), bytes, signature]);
  return { locked: lockBytes(key, plain), digest };
}

/** Nothing unless it is one, of this invitation, signed by the card that it names. */
export function openSharedNote<Kind extends keyof Notes>(
  kind: Kind,
  { key, name }: SharedInvitationKeys,
  locked: string,
): SharedNoteRead<Kind> | undefined {
  try {
    const { rest, text } = wordsIn(openBytes(key, locked), SIGNATURE_BYTES);
    const says = NOTES[kind].read(text);
    const digest = sharedDigestOf(text);
    const isGood =
      says.invitation === name &&
      isSharedCard(says.card) &&
      holds(says.card.signs, sharedNoteText(kind, name, digest), rest.toString("base64"));
    return isGood ? { says, digest } : undefined;
  } catch {
    return undefined;
  }
}
