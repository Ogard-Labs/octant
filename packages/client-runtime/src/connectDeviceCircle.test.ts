// What a phone does when the service that passes the circle on lies. The
// honest path runs against a real service in connectHost.smoke.test.ts.

import type {
  ConnectCircleEntry,
  ConnectCircleMember,
  ConnectCircleState,
  ConnectCircleWrite,
  ConnectJoin,
  ConnectJoinStep,
} from "@octant/contracts/octant-connect-circle";
import {
  connectCircleEntryText,
  connectIntroductionText,
  connectJoinCode,
  connectSealContext,
  connectSealedText,
  nextConnectCircleEntry,
  readConnectCircle,
} from "@octant/domain/octant-connect-circle";
import { describe, expect, it } from "vitest";
import {
  confirmConnectCircle,
  connectWebCrypto,
  followConnectCircle,
  introduceConnectDevice,
  leaveConnectCircle,
  signWithConnectKey,
  type ConnectDeviceCirclePort,
} from "./connectDeviceCircle";
import { base64UrlDecode, base64UrlEncode } from "./hubLinkSigning";

const AT = "2026-12-22T09:00:00.000Z" as never;
const ENTRY = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11" as never;
const JOIN = "b2a5cb44-7a55-4d1d-9a30-1d8f0f9d5c22" as never;
const RANDOM = "r".repeat(43) as never;

type SignedIn = ConnectDeviceCirclePort["signedIn"];

async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const publicKey = base64UrlEncode(await crypto.subtle.exportKey("spki", pair.publicKey));
  const privateKey = base64UrlEncode(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  return {
    key: { publicKey, privateKey } as SignedIn["key"],
    fingerprint: await connectWebCrypto.digest({ key: publicKey }),
  };
}
type Keys = Awaited<ReturnType<typeof keyPair>>;

async function computer() {
  const keys = await keyPair();
  const hostId = crypto.randomUUID() as never;
  const member = { role: "computer", publicKey: keys.key.publicKey, hostId } as ConnectCircleMember;
  return { ...keys, hostId, member };
}
type Computer = Awaited<ReturnType<typeof computer>>;

const deviceMember = ({ key }: Keys) =>
  ({ role: "device", publicKey: key.publicKey }) as ConnectCircleMember;

/** A circle signed by its first computer; `at` tells one with the same members from another. */
async function circleOf(
  first: Computer,
  others: ReadonlyArray<ConnectCircleMember> = [],
  at = AT,
): Promise<ReadonlyArray<ConnectCircleEntry>> {
  const entries: ConnectCircleEntry[] = [];
  for (const [index, member] of [first.member, ...others].entries()) {
    const unsigned = nextConnectCircleEntry({
      circle: await readConnectCircle(entries, connectWebCrypto),
      by: first.fingerprint,
      change: { kind: index === 0 ? "start" : "accept", member },
      at,
    });
    const signature = await signWithConnectKey(first.key, connectCircleEntryText(unsigned));
    entries.push({ ...unsigned, signature } as ConnectCircleEntry);
  }
  return entries;
}

async function heldAt(entries: ReadonlyArray<ConnectCircleEntry>) {
  const circle = await readConnectCircle(entries, connectWebCrypto);
  if (circle === undefined) throw new Error("The circle of this test does not hold.");
  const { digests, id } = circle;
  return { id, length: digests.length, head: digests.at(-1) } as NonNullable<SignedIn["circle"]>;
}

/** A phone and a service that says whatever the test says. */
function phone(keys: Keys, kept: Pick<SignedIn, "circle" | "joining"> = {}) {
  let now = kept;
  const steps: ConnectJoinStep[] = [];
  const service: { state: ConnectCircleState } = {
    state: { status: "ok", entries: [], joins: [], members: [] },
  };
  const port = (): ConnectDeviceCirclePort => ({
    signedIn: {
      address: "https://connect.example.com",
      entryId: ENTRY,
      key: keys.key,
      ...now,
    } as never as SignedIn,
    keep: async (change) => {
      now = change;
    },
    ask: async ({ body }) => {
      if (body !== undefined) {
        const step = body as ConnectJoinStep;
        steps.push(step);
        if (step.kind === "ask") {
          const { commitment, member } = step;
          service.state = { ...service.state, joins: [joinOf(member, { commitment })] };
        }
      }
      return { status: "ok", value: service.state as never };
    },
  });
  return { port, service, steps, kept: () => now, look: () => followConnectCircle(port()) };
}

const joinOf = (member: ConnectCircleMember, change: Partial<ConnectJoin> = {}): ConnectJoin => ({
  joinId: JOIN,
  entryId: ENTRY,
  name: "Phone" as never,
  platform: "ios",
  role: "device",
  member,
  askedAt: AT,
  commitment: "c".repeat(64),
  ...change,
});

describe("a phone and a service that lies about the circle", () => {
  it("is in no list that names it before a computer showed its code", async () => {
    const keys = await keyPair();
    const made = phone(keys);
    made.service.state = {
      ...made.service.state,
      entries: await circleOf(await computer(), [deviceMember(keys)]),
    };
    const { circle, standing } = await made.look();
    expect(standing).toEqual({ kind: "waiting" });
    expect(circle).toBeUndefined();
    expect(made.kept().circle).toBeUndefined();
    expect(made.steps.map(({ kind }) => kind)).toEqual(["ask"]);
  });

  it("keeps the half it was answered with, so the code cannot be chosen afterwards", async () => {
    const keys = await keyPair();
    const first = await computer();
    const made = phone(keys);
    const entries = await circleOf(first);
    made.service.state = { ...made.service.state, entries };
    await made.look();
    const answer = (random: string) =>
      ({ by: first.fingerprint, random, at: AT, signature: "s".repeat(86) }) as never;
    const asked = made.service.state.joins[0] as ConnectJoin;
    made.service.state = { ...made.service.state, joins: [{ ...asked, answer: answer(RANDOM) }] };
    const shown = await made.look();
    const nonce = made.kept().joining?.nonce ?? "";
    const { id } = await heldAt(entries);
    const member = deviceMember(keys);
    const code = await connectJoinCode(
      { circleId: id, member, nonce, random: RANDOM },
      connectWebCrypto,
    );
    expect(shown.standing).toEqual({ kind: "waiting", code });
    made.service.state = {
      ...made.service.state,
      joins: [{ ...asked, answer: answer("q".repeat(43)) }],
    };
    expect((await made.look()).standing).toEqual({ kind: "waiting", code });
  });

  it("uses no list shorter than the one it knows, and none that parts from it", async () => {
    const keys = await keyPair();
    const first = await computer();
    const members = [deviceMember(keys), (await computer()).member];
    const entries = await circleOf(first, members);
    const held = await heldAt(entries);

    const shorter = phone(keys, { circle: held });
    shorter.service.state = { ...shorter.service.state, entries: entries.slice(0, 2) };
    expect(await shorter.look()).toEqual({ standing: { kind: "in" } });
    expect(shorter.kept().circle).toEqual(held);

    const other = phone(keys, { circle: held });
    other.service.state = {
      ...other.service.state,
      entries: await circleOf(first, members, "2026-12-22T09:00:01.000Z" as never),
    };
    const { circle, standing } = await other.look();
    expect(standing.kind).toBe("waiting");
    expect(circle).toBeUndefined();
  });

  it("asks its person before it follows another list than the one it was in", async () => {
    const keys = await keyPair();
    const before = await heldAt(await circleOf(await computer(), [deviceMember(keys)]));
    const entries = await circleOf(await computer(), [deviceMember(keys)]);
    const { id } = await heldAt(entries);
    const made = phone(keys, {
      circle: before,
      joining: {
        joinId: JOIN,
        nonce: "n".repeat(43) as never,
        answered: { circleId: id as never, random: RANDOM },
        again: true,
      },
    });
    made.service.state = { ...made.service.state, entries };
    const { circle, standing } = await made.look();
    expect(circle).toBeUndefined();
    if (standing.kind !== "confirm") throw new Error(`It is ${standing.kind}.`);

    const wrong = standing.code === "000 000" ? "000 001" : "000 000";
    expect(await confirmConnectCircle(made.port(), wrong)).toBe("not-found");
    expect((await made.look()).standing.kind).toBe("confirm");
    expect(await confirmConnectCircle(made.port(), standing.code)).toBeUndefined();
    expect((await made.look()).standing).toEqual({ kind: "in" });
    expect(made.kept().circle?.id).toBe(id);
  });
});

describe("a phone that signs out", () => {
  it("signs that it is out itself, on top of what a computer signed meanwhile", async () => {
    const keys = await keyPair();
    const first = await computer();
    const members = [deviceMember(keys), (await computer()).member];
    let entries = await circleOf(first, members.slice(0, 1));
    const later = await circleOf(first, members);
    const written: ConnectCircleWrite[] = [];
    const leave = () =>
      leaveConnectCircle({
        key: keys.key,
        now: Date.parse(AT),
        ask: async ({ body }) => {
          if (body === undefined) {
            const state = { status: "ok", entries, joins: [], members: [] };
            return { status: "ok", value: state as never };
          }
          const write = body as ConnectCircleWrite;
          written.push(write);
          if (write.after !== later.length) {
            entries = later;
            return { status: "refused", kind: "circle-changed" };
          }
          entries = [...entries, ...write.entries];
          return { status: "ok", value: undefined as never };
        },
      });
    expect(await leave()).toBeUndefined();
    expect(written.map(({ after, entries: signed }) => [after, signed.length])).toEqual([
      [2, 1],
      [3, 1],
    ]);
    const left = await readConnectCircle(entries, connectWebCrypto);
    expect(left?.members.size).toBe(2);
    expect(left?.members.has(keys.fingerprint)).toBe(false);
    // Out already, it signs nothing more.
    expect(await leave()).toBeUndefined();
    expect(written).toHaveLength(2);
  });
});

describe("a phone asking a computer to add it", () => {
  it("takes the answer of that computer alone", async () => {
    const keys = await keyPair();
    const asked = await computer();
    const other = await computer();
    const entries = await circleOf(asked, [other.member, deviceMember(keys)]);
    const circle = await readConnectCircle(entries, connectWebCrypto);
    if (circle === undefined) throw new Error("The circle of this test does not hold.");
    const add = async (options: { readonly by: Computer; readonly named?: Computer }) => {
      const { by, named = asked } = options;
      const port: ConnectDeviceCirclePort = {
        ...phone(keys).port(),
        ask: async ({ body }) => {
          const { introduction } = body as { introduction: Parameters<typeof answerFor>[0] };
          return { status: "ok", value: (await answerFor(introduction, by, named)) as never };
        },
      };
      return await introduceConnectDevice(port, {
        circle,
        request: { hostId: asked.hostId, devicePublicKey: keys.key.publicKey } as never,
        name: "Phone" as never,
        platform: "ios",
        now: Date.parse(AT),
      });
    };
    expect(await add({ by: asked })).toMatchObject({
      status: "added",
      computer: { hostId: asked.hostId, identityFingerprint: asked.fingerprint },
    });
    // Sealed by whoever holds another key, or by the right one naming another.
    expect(await add({ by: other })).toEqual({ status: "refused", kind: "not-connect" });
    expect(await add({ by: asked, named: other })).toEqual({
      status: "refused",
      kind: "not-connect",
    });
  });
});

/** The answer a computer seals, as apps/server/src/connect/connectSeal.ts does. */
async function answerFor(
  introduction: Parameters<typeof connectIntroductionText>[0] & { readonly sealTo: string },
  by: Computer,
  named: Computer,
) {
  const requestDigest = await connectWebCrypto.digest({
    text: connectIntroductionText(introduction),
  });
  const ecdh = { name: "ECDH", namedCurve: "P-256" } as const;
  const mine = await crypto.subtle.generateKey(ecdh, true, ["deriveBits"]);
  const theirs = await crypto.subtle.importKey(
    "spki",
    base64UrlDecode(introduction.sealTo),
    ecdh,
    false,
    [],
  );
  const secret = await crypto.subtle.deriveBits(
    { name: "ECDH", public: theirs },
    mine.privateKey,
    256,
  );
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(connectSealContext(requestDigest)),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const computer = {
    hostId: named.hostId,
    name: "Studio Mac",
    origin: "https://100.64.0.7:8443",
    routes: [],
    pin: `sha256-${"A".repeat(43)}`,
    identityFingerprint: named.fingerprint,
    deviceId: crypto.randomUUID(),
  };
  const text = new TextEncoder().encode(JSON.stringify(computer));
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, text));
  const sealed = base64UrlEncode(new Uint8Array([...iv, ...box]));
  const sealedBy = base64UrlEncode(await crypto.subtle.exportKey("spki", mine.publicKey));
  const payload = connectSealedText({ requestDigest, sealedBy, sealed });
  return {
    status: "added",
    sealedBy,
    sealed,
    signature: await signWithConnectKey(by.key, payload),
  };
}
