// A phone's part in "Accept once": asking to be let in, showing the code,
// following who is in, asking a computer to add it, and saying that it left.
// Only computers sign who is in; a phone signs nobody out but itself. The
// sealing matches
// apps/server/src/connect/connectSeal.ts. Rules: docs/design/octant-connect.md.

import type {
  ConnectDeviceKey,
  ConnectDeviceRecord,
  ConnectHostRefusalKind,
  ConnectJoinId,
  ConnectName,
  ConnectPlatform,
} from "@octant/contracts/octant-connect";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  CONNECT_CIRCLE_ROUTES,
  CONNECT_JOIN_LIFETIME_MS,
  decodeConnectAddedComputer,
  decodeConnectCircleState,
  decodeConnectIntroductionAnswer,
  type ConnectCircleMember,
  type ConnectCircleState,
  type ConnectHostAddAnswer,
  type ConnectHostAddRequest,
  type ConnectJoinStep,
} from "@octant/contracts/octant-connect-circle";
import {
  connectAcceptance,
  connectCircleComputers,
  connectCircleEntryText,
  connectCircleIsLive,
  connectIntroductionText,
  connectJoinCode,
  connectJoinCommitmentText,
  connectSealContext,
  connectSealedText,
  nextConnectCircleEntry,
  nextConnectCodesShown,
  readConnectCircle,
  type ConnectCircle,
  type ConnectCircleCrypto,
} from "@octant/domain/octant-connect-circle";
import type { ConnectReply } from "@octant/domain/octant-connect-policy";
import { base64UrlDecode, base64UrlEncode, hex, sha256 } from "./hubLinkSigning";

const ECDSA = { name: "ECDSA", namedCurve: "P-256" } as const;
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const NONCE_BYTES = 12;

export type ConnectDeviceStanding =
  | { readonly kind: "unknown" }
  /** Nobody can accept this phone. `left` when there is a list and the last computer on it signed out. */
  | { readonly kind: "no-computer"; readonly left?: true }
  | { readonly kind: "waiting"; readonly code?: string }
  /** It showed as many codes as it may for now, so a service that keeps changing them gets no further. */
  | { readonly kind: "stopped" }
  /**
   * Accepted into another circle than the one it was in. Someone in the
   * person's mail could have begun that one, so the person says whether they
   * typed this code on one of their own computers.
   */
  | { readonly kind: "confirm"; readonly code: string }
  /** `by` is the fingerprint of the computer that accepted this phone and `at` when, both by that computer's word. */
  | { readonly kind: "in"; readonly by?: string; readonly at?: string }
  | { readonly kind: "service-older" };

type SignedIn = NonNullable<ConnectDeviceRecord["signedIn"]>;
/** What changes in what the phone keeps: a key that is there is written, and `undefined` removes it. */
type KeptChange = Partial<Pick<SignedIn, "circle" | "joining" | "shown">>;

/** One request signed with the phone's Connect key. */
type Ask = <A>(request: {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: unknown;
  readonly timeoutMs?: number;
  readonly decode: (value: unknown) => A;
}) => Promise<ConnectReply<A>>;

export interface ConnectDeviceCirclePort {
  readonly signedIn: SignedIn;
  readonly now: number;
  readonly keep: (change: KeptChange) => Promise<void>;
  readonly ask: Ask;
}

export interface ConnectDeviceCircleReading {
  readonly standing: ConnectDeviceStanding;
  /** Present once this phone is in, with which entry on the account is whose. */
  readonly circle?: ConnectCircle;
  readonly members?: ConnectCircleState["members"];
  readonly refusal?: ConnectHostRefusalKind;
}

export const connectWebCrypto: ConnectCircleCrypto = {
  digest: async (input) =>
    hex(await sha256("text" in input ? input.text : base64UrlDecode(input.key))),
  holds: async ({ payload, publicKey, signature }) => {
    try {
      const key = await crypto.subtle.importKey("spki", base64UrlDecode(publicKey), ECDSA, false, [
        "verify",
      ]);
      return await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        base64UrlDecode(signature),
        new TextEncoder().encode(payload),
      );
    } catch {
      return false;
    }
  },
};

export async function signWithConnectKey(key: ConnectDeviceKey, payload: string): Promise<string> {
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    base64UrlDecode(key.privateKey),
    ECDSA,
    false,
    ["sign"],
  );
  return base64UrlEncode(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      new TextEncoder().encode(payload),
    ),
  );
}

/** Reads the circle and does this phone's next step in it. `last` is what the look before this one said. */
export async function followConnectCircle(
  port: ConnectDeviceCirclePort,
  last?: ConnectDeviceStanding,
): Promise<ConnectDeviceCircleReading> {
  const { signedIn } = port;
  const reply = await port.ask({
    method: "GET",
    path: CONNECT_CIRCLE_ROUTES.circle,
    decode: decodeConnectCircleState,
  });
  if (reply.status === "refused") {
    if (reply.kind === "not-found") return { standing: { kind: "service-older" } };
    return { standing: await standingUnheard(port, last), refusal: reply.kind };
  }
  const { entries, joins, members } = reply.value;
  const circle = await readConnectCircle(entries, connectWebCrypto);
  if (circle === undefined && entries.length > 0) {
    return { standing: await standingUnheard(port, last), refusal: "not-connect" };
  }
  const held = signedIn.circle;
  // A service restored from a backup lacks its end until a computer puts it
  // back. Meanwhile nothing in it is used: it may still name what was removed.
  const isHeld = circle === undefined || circle.id === held?.id;
  if (held !== undefined && isHeld && (circle?.digests.length ?? 0) < held.length) {
    return { standing: { kind: "in" } };
  }
  // The one it holds stays kept, so the phone still asks its person before it
  // follows whoever begins the next.
  if (!connectCircleIsLive(circle)) {
    const left = circle === undefined ? {} : { left: true as const };
    return { standing: { kind: "no-computer", ...left } };
  }
  const own = await connectWebCrypto.digest({ key: signedIn.key.publicKey });
  if (
    held !== undefined &&
    circle.digests[held.length - 1] === held.head &&
    circle.members.has(own)
  ) {
    if (circle.digests.length > held.length || signedIn.joining !== undefined) {
      await keepCircle(port, circle);
    }
    return { ...isIn(port, circle), members };
  }
  const reading = await join(port, circle, joins, own);
  return reading.circle === undefined ? reading : { ...reading, members };
}

/**
 * Takes this phone out of the circle as it signs out, so that every computer
 * takes it off. Whatever circle it is shown, all it signs is that it is out.
 * Computers that hold another one than it was shown still accept it, and the
 * answer says so.
 */
export async function leaveConnectCircle(input: {
  readonly key: ConnectDeviceKey;
  readonly held: SignedIn["circle"];
  readonly ask: Ask;
  readonly now: number;
}): Promise<ConnectHostRefusalKind | undefined> {
  const { ask, held, key, now } = input;
  const own = await connectWebCrypto.digest({ key: key.publicKey });
  const path = CONNECT_CIRCLE_ROUTES.circle;
  let refusal: ConnectHostRefusalKind | undefined;
  // A computer may sign something in between; then once more, on top of it.
  for (let turn = 0; turn < 2; turn += 1) {
    const reply = await ask({ method: "GET", path, decode: decodeConnectCircleState });
    // An older service has no circle to leave.
    if (reply.status === "refused") return reply.kind === "not-found" ? undefined : reply.kind;
    const circle = await readConnectCircle(reply.value.entries, connectWebCrypto);
    const left =
      held === undefined || circle?.digests[held.length - 1] === held.head
        ? undefined
        : "still-accepted";
    if (circle?.members.has(own) !== true) return left;
    const next = nextConnectCircleEntry({
      circle,
      by: own,
      change: { kind: "remove", member: own },
      at: decodeUtcTimestamp(new Date(now).toISOString()),
    });
    const signature = await signWithConnectKey(key, connectCircleEntryText(next));
    const written = await ask({
      method: "POST",
      path,
      body: { after: circle.entries.length, entries: [{ ...next, signature }] },
      decode: decodeConnectCircleState,
    });
    refusal = written.status === "ok" ? left : written.kind;
    if (refusal !== "circle-changed") return refusal;
  }
  return refusal;
}

/** What the phone keeps says this much until Connect was asked. */
export const connectStandingOf = ({ circle, joining }: SignedIn): ConnectDeviceStanding => ({
  kind: joining !== undefined ? "waiting" : circle !== undefined ? "in" : "unknown",
});

/**
 * A look that failed says nothing new, so what the person saw stands. The code
 * is worked out from what was kept, which also brings it back in an app that
 * was closed, for as long as a computer could still take it.
 */
async function standingUnheard(
  { now, signedIn }: ConnectDeviceCirclePort,
  last: ConnectDeviceStanding | undefined,
): Promise<ConnectDeviceStanding> {
  const { joining, key, shown = [] } = signedIn;
  // A question the person said yes to meanwhile is not asked again.
  const saidYes = last?.kind === "confirm" && joining?.again !== true;
  if (last !== undefined && last.kind !== "waiting" && !saidYes) return last;
  const shownAt = shown.at(-1);
  if (joining?.answered === undefined || shownAt === undefined) return connectStandingOf(signedIn);
  if (now - shownAt >= CONNECT_JOIN_LIFETIME_MS) return { kind: "waiting" };
  const member: ConnectCircleMember = { role: "device", publicKey: key.publicKey };
  return { kind: "waiting", code: await codeOf(member, joining, joining.answered) };
}

const isIn = (
  { signedIn }: ConnectDeviceCirclePort,
  circle: ConnectCircle,
): ConnectDeviceCircleReading => ({
  standing: { kind: "in", ...connectAcceptance(circle, signedIn.key.publicKey) },
  circle,
});

/** Being in ends any request. The codes it showed stay counted, or a service could begin the count again. */
async function keepCircle(port: ConnectDeviceCirclePort, circle: ConnectCircle): Promise<void> {
  const head = circle.digests.at(-1);
  if (head === undefined) return;
  await port.keep({
    circle: { id: circle.id, length: circle.digests.length, head },
    joining: undefined,
  });
}

async function join(
  port: ConnectDeviceCirclePort,
  circle: ConnectCircle,
  joins: ConnectCircleState["joins"],
  own: string,
): Promise<ConnectDeviceCircleReading> {
  const { entryId, joining, key, shown = [] } = port.signedIn;
  const member: ConnectCircleMember = { role: "device", publicKey: key.publicKey };
  const answered = joining?.answered?.circleId === circle.id ? joining.answered : undefined;
  if (joining !== undefined && answered !== undefined && circle.members.has(own)) {
    if (joining.again === true) {
      return { standing: { kind: "confirm", code: await codeOf(member, joining, answered) } };
    }
    await keepCircle(port, circle);
    return isIn(port, circle);
  }
  const open = joins.find((each) => each.entryId === entryId);
  const starts =
    joining === undefined ||
    open?.joinId !== joining.joinId ||
    // The circle was started over after its answer.
    (joining.answered !== undefined && answered === undefined);
  // The code it shows already is no new one. Any other is, and a service that
  // swaps this phone's key gets one chance in a million with each.
  const codes = starts || answered === undefined ? nextConnectCodesShown(shown, port.now) : shown;
  if (codes === undefined) return { standing: { kind: "stopped" } };
  if (circle.members.has(own)) {
    // On a list it did not follow, such as an earlier one that was put back. No
    // computer asks for someone who is on its list, so the phone steps off it
    // and asks like any other.
    const { ask, now } = port;
    const refusal = await leaveConnectCircle({ key, held: undefined, ask, now });
    if (refusal !== undefined) return { standing: { kind: "waiting" }, refusal };
    return await askToJoin(port, member);
  }
  if (starts || open === undefined) return await askToJoin(port, member);
  if (open.answer === undefined) return { standing: { kind: "waiting" } };
  const random = answered?.random ?? open.answer.random;
  const { nonce } = joining;
  const code = await codeOf(member, joining, { circleId: circle.id, random });
  const standing = { kind: "waiting", code } as const;
  if (answered === undefined) {
    // Kept and counted before this half is shown: a service that could change
    // the other half afterwards could choose the code.
    await port.keep({
      joining: { ...joining, answered: { circleId: circle.id, random } },
      shown: codes,
    });
  }
  if (open.nonce !== undefined) return { standing };
  const revealed = await step(port, { kind: "reveal", joinId: open.joinId, nonce });
  return revealed.status === "ok" ? { standing } : { standing, refusal: revealed.kind };
}

type Joining = NonNullable<SignedIn["joining"]>;

const codeOf = (
  member: ConnectCircleMember,
  { nonce }: Joining,
  { circleId, random }: NonNullable<Joining["answered"]>,
): Promise<string> => connectJoinCode({ circleId, member, nonce, random }, connectWebCrypto);

/** The person typed this code on one of their own computers. The next look lets the phone in. */
export async function confirmConnectCircle(
  port: ConnectDeviceCirclePort,
  code: string,
): Promise<ConnectHostRefusalKind | undefined> {
  const { joining, key } = port.signedIn;
  const member: ConnectCircleMember = { role: "device", publicKey: key.publicKey };
  if (joining?.again !== true || joining.answered === undefined) return "not-found";
  if ((await codeOf(member, joining, joining.answered)) !== code) return "not-found";
  const { again: _again, ...confirmed } = joining;
  await port.keep({ joining: confirmed });
  return undefined;
}

async function askToJoin(
  port: ConnectDeviceCirclePort,
  member: ConnectCircleMember,
): Promise<ConnectDeviceCircleReading> {
  const { circle, entryId, joining } = port.signedIn;
  // An app before this one dropped the circle it held as it asked, and kept only that it had one.
  const again = circle !== undefined || joining?.again === true;
  const standing = { kind: "waiting" } as const;
  const nonce = base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const commitment = await connectWebCrypto.digest({
    text: connectJoinCommitmentText({ member, nonce }),
  });
  const asked = await step(port, { kind: "ask", member, commitment });
  if (asked.status === "refused") return { standing, refusal: asked.kind };
  const joinId: ConnectJoinId | undefined = asked.value.joins.find(
    (each) => each.entryId === entryId,
  )?.joinId;
  if (joinId === undefined) return { standing, refusal: "not-connect" };
  await port.keep({ joining: { joinId, nonce, ...(again ? { again: true as const } : {}) } });
  return { standing };
}

const step = (port: ConnectDeviceCirclePort, body: ConnectJoinStep) =>
  port.ask({
    method: "POST",
    path: CONNECT_CIRCLE_ROUTES.join,
    body,
    decode: decodeConnectCircleState,
  });

/** Connect waits fifteen seconds for the computer. */
const INTRODUCTION_WAIT_MS = 20_000;

/** Asks one of the person's computers to add this phone under a key made for that computer. */
export async function introduceConnectDevice(
  port: ConnectDeviceCirclePort,
  input: {
    readonly circle: ConnectCircle;
    readonly request: ConnectHostAddRequest;
    readonly name: ConnectName;
    readonly platform: ConnectPlatform;
    readonly now: number;
  },
): Promise<ConnectHostAddAnswer> {
  const { circle, name, now, platform, request } = input;
  const refused = (kind: ConnectHostRefusalKind) => ({ status: "refused", kind }) as const;
  const target = connectCircleComputers(circle).find(({ hostId }) => hostId === request.hostId);
  if (target === undefined) return refused("not-found");
  const { key } = port.signedIn;
  const seal = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  const unsigned = {
    hostId: request.hostId,
    circleId: circle.id,
    by: await connectWebCrypto.digest({ key: key.publicKey }),
    devicePublicKey: request.devicePublicKey,
    platform,
    name,
    sealTo: base64UrlEncode(await crypto.subtle.exportKey("spki", seal.publicKey)),
    at: now,
  };
  const payload = connectIntroductionText(unsigned);
  const reply = await port.ask({
    method: "POST",
    path: CONNECT_CIRCLE_ROUTES.introduction,
    body: {
      identityFingerprint: target.fingerprint,
      introduction: { ...unsigned, signature: await signWithConnectKey(key, payload) },
    },
    timeoutMs: INTRODUCTION_WAIT_MS,
    decode: decodeConnectIntroductionAnswer,
  });
  if (reply.status === "refused") return reply;
  if (reply.value.status === "refused") return reply.value;
  const { sealed, sealedBy, signature } = reply.value;
  const requestDigest = await connectWebCrypto.digest({ text: payload });
  const signed = await connectWebCrypto.holds({
    payload: connectSealedText({ requestDigest, sealedBy, sealed }),
    signature,
    publicKey: target.key,
  });
  if (!signed) return refused("not-connect");
  try {
    const computer = decodeConnectAddedComputer(
      await openSealed(seal.privateKey, sealedBy, connectSealContext(requestDigest), sealed),
    );
    return computer.hostId === target.hostId && computer.identityFingerprint === target.fingerprint
      ? { status: "added", computer }
      : refused("not-connect");
  } catch {
    return refused("not-connect");
  }
}

async function openSealed(
  mine: CryptoKey,
  sealedBy: string,
  context: string,
  sealed: string,
): Promise<string> {
  const theirs = await crypto.subtle.importKey("spki", base64UrlDecode(sealedBy), ECDH, false, []);
  const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine, 256);
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(context),
    },
    material,
    256,
  );
  const key = await crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["decrypt"]);
  const bytes = base64UrlDecode(sealed);
  const opened = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, NONCE_BYTES), tagLength: 128 },
    key,
    bytes.slice(NONCE_BYTES),
  );
  return new TextDecoder().decode(opened);
}
