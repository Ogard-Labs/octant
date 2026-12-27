// What a phone does when the service that passes the circle on lies. The
// honest path runs against a real service in connectHost.smoke.test.ts.

import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import type {
  ConnectCircleEntry,
  ConnectCircleMember,
  ConnectCircleState,
  ConnectCircleWrite,
  ConnectJoin,
  ConnectJoinStep,
} from "@octant/contracts/octant-connect-circle";
import { CONNECT_CIRCLE_ROUTES } from "@octant/contracts/octant-connect-circle";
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
  type ConnectDeviceStanding,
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

/** The same list once its first computer signed itself out, so that nobody is left to accept anyone. */
async function emptied(first: Computer, entries: ReadonlyArray<ConnectCircleEntry>) {
  const unsigned = nextConnectCircleEntry({
    circle: await readConnectCircle(entries, connectWebCrypto),
    by: first.fingerprint,
    change: { kind: "remove", member: first.fingerprint },
    at: AT,
  });
  const signature = await signWithConnectKey(first.key, connectCircleEntryText(unsigned));
  return [...entries, { ...unsigned, signature } as ConnectCircleEntry];
}

/** A phone and a service that says whatever the test says. */
function phone(keys: Keys, start: Pick<SignedIn, "circle" | "joining" | "shown"> = {}) {
  let kept = start;
  let last: ConnectDeviceStanding | undefined;
  const clock = { now: Date.parse(AT) };
  const steps: ConnectJoinStep[] = [];
  const service: { state: ConnectCircleState; refuses?: ConnectHostRefusalKind | undefined } = {
    state: { status: "ok", entries: [], joins: [], members: [] },
  };
  const port = (): ConnectDeviceCirclePort => ({
    signedIn: {
      address: "https://connect.example.com",
      entryId: ENTRY,
      key: keys.key,
      ...kept,
    } as never as SignedIn,
    now: clock.now,
    keep: async (change) => {
      kept = { ...kept, ...change };
    },
    ask: async ({ body, path }) => {
      if (service.refuses !== undefined) return { status: "refused", kind: service.refuses };
      if (body !== undefined && path === CONNECT_CIRCLE_ROUTES.circle) {
        const { entries } = service.state;
        const { after, entries: added } = body as ConnectCircleWrite;
        if (after !== entries.length) return { status: "refused", kind: "circle-changed" };
        show([...entries, ...added]);
      } else if (body !== undefined) {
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
  /** The computer's half, for the request that stands. */
  const answer = (by: Computer, random: string = RANDOM) => {
    const [asked] = service.state.joins;
    if (asked === undefined) throw new Error("The phone does not ask.");
    const signature = "s".repeat(86);
    const answered = { by: by.fingerprint, random, at: AT, signature } as never;
    service.state = { ...service.state, joins: [{ ...asked, answer: answered }] };
  };
  const show = (entries: ReadonlyArray<ConnectCircleEntry>) => {
    service.state = { ...service.state, entries };
  };
  return {
    answer,
    clock,
    port,
    service,
    show,
    steps,
    kept: () => kept,
    look: async () => {
      const reading = await followConnectCircle(port(), last);
      last = reading.standing;
      return reading;
    },
    /** The app opened again, with nothing left but what it kept. */
    reopen: () => {
      last = undefined;
    },
    /** Who the list that stands names. */
    named: async () => {
      const circle = await readConnectCircle(service.state.entries, connectWebCrypto);
      return [...(circle?.members.keys() ?? [])];
    },
  };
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
    const first = await computer();
    const made = phone(keys);
    made.show(await circleOf(first, [deviceMember(keys)]));
    const { circle, standing } = await made.look();
    expect(standing).toEqual({ kind: "waiting" });
    expect(circle).toBeUndefined();
    expect(made.kept().circle).toBeUndefined();
    expect(made.steps.map(({ kind }) => kind)).toEqual(["ask"]);
    expect(await made.named()).toEqual([first.fingerprint]);
  });

  it("keeps the half it was answered with, so the code cannot be chosen afterwards", async () => {
    const keys = await keyPair();
    const first = await computer();
    const made = phone(keys);
    const entries = await circleOf(first);
    made.service.state = { ...made.service.state, entries };
    await made.look();
    made.answer(first);
    const shown = await made.look();
    const nonce = made.kept().joining?.nonce ?? "";
    const { id } = await heldAt(entries);
    const member = deviceMember(keys);
    const code = await connectJoinCode(
      { circleId: id, member, nonce, random: RANDOM },
      connectWebCrypto,
    );
    expect(shown.standing).toEqual({ kind: "waiting", code });
    made.answer(first, "q".repeat(43));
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
    expect(other.kept()).toMatchObject({ circle: held, joining: { again: true } });
  });

  it("holds its own list while another stands in its place, and is in at once when it is back", async () => {
    const keys = await keyPair();
    const first = await computer();
    const entries = await circleOf(first, [deviceMember(keys)]);
    const held = await heldAt(entries);
    const stranger = await computer();
    const made = phone(keys, { circle: held });
    made.show(await circleOf(stranger));
    await made.look();
    made.answer(stranger);
    expect((await made.look()).standing).toMatchObject({
      kind: "waiting",
      code: expect.any(String),
    });
    expect(made.kept()).toMatchObject({ circle: held, shown: [Date.parse(AT)] });
    made.show(entries);
    expect((await made.look()).standing).toEqual({ kind: "in", by: first.fingerprint, at: AT });
    expect(made.kept().joining).toBeUndefined();
    // The code it showed meanwhile still counts, or turning back and forth would begin the count again.
    expect(made.kept()).toMatchObject({ circle: held, shown: [Date.parse(AT)] });
  });

  it("asks its person before it follows a list begun after its own was left empty", async () => {
    const keys = await keyPair();
    const first = await computer();
    const entries = await circleOf(first, [deviceMember(keys)]);
    const made = phone(keys, { circle: await heldAt(entries) });
    made.show(await emptied(first, entries));
    expect((await made.look()).standing).toEqual({ kind: "no-computer", left: true });
    made.show([]);
    await made.look();
    expect(made.kept()).toEqual({ circle: await heldAt(entries) });

    const stranger = await computer();
    made.show(await circleOf(stranger));
    await made.look();
    made.answer(stranger);
    await made.look();
    made.show(await circleOf(stranger, [deviceMember(keys)]));
    expect((await made.look()).standing.kind).toBe("confirm");
    expect(made.kept().circle).toEqual(await heldAt(entries));
  });

  it("steps off an earlier list that was put back, and asks to be accepted on it again", async () => {
    const keys = await keyPair();
    const first = await computer();
    const earlier = await circleOf(first, [deviceMember(keys)]);
    // Another list was begun, and this phone was accepted there and follows it.
    const held = await heldAt(await circleOf(await computer(), [deviceMember(keys)]));
    const made = phone(keys, { circle: held });
    made.show(earlier);
    expect(await made.look()).toEqual({ standing: { kind: "waiting" } });
    expect(await made.named()).toEqual([first.fingerprint]);
    expect(made.kept()).toMatchObject({ circle: held, joining: { again: true } });
    made.answer(first);
    expect((await made.look()).standing).toEqual({ kind: "waiting", code: expect.any(String) });
    expect(made.steps.map(({ kind }) => kind)).toEqual(["ask", "reveal"]);
    expect(made.service.state.entries).toHaveLength(earlier.length + 1);
  });

  it("stays on a list it may show no code for, and does not ask before it stepped off", async () => {
    const keys = await keyPair();
    const first = await computer();
    const entries = await circleOf(first, [deviceMember(keys)]);
    const now = Date.parse(AT);
    const full = phone(keys, { shown: [now, now, now] });
    full.show(entries);
    expect(await full.look()).toEqual({ standing: { kind: "stopped" } });
    expect(full.service.state.entries).toEqual(entries);

    const { port } = phone(keys);
    const asked: unknown[] = [];
    const refused = await followConnectCircle({
      ...port(),
      ask: async ({ body }) => {
        if (body !== undefined) {
          asked.push(body);
          return { status: "refused", kind: "unavailable" };
        }
        const state: ConnectCircleState = { status: "ok", entries, joins: [], members: [] };
        return { status: "ok", value: state as never };
      },
    });
    expect(refused).toEqual({ standing: { kind: "waiting" }, refusal: "unavailable" });
    expect(asked).toMatchObject([{ after: entries.length }]);
  });

  it("keeps the code on its screen while a look fails, for as long as it can be typed", async () => {
    const keys = await keyPair();
    const first = await computer();
    const made = phone(keys);
    made.show(await circleOf(first));
    await made.look();
    made.answer(first);
    const { standing } = await made.look();
    expect(standing).toEqual({ kind: "waiting", code: expect.any(String) });
    made.service.refuses = "unreachable";
    expect(await made.look()).toEqual({ standing, refusal: "unreachable" });
    // Also in an app that was closed on the way to the computer.
    made.reopen();
    expect(await made.look()).toEqual({ standing, refusal: "unreachable" });
    // A list that does not hold is no answer either.
    made.service.refuses = undefined;
    const { entries } = made.service.state;
    made.show([...entries, ...entries]);
    expect(await made.look()).toEqual({ standing, refusal: "not-connect" });

    // No computer takes it any more after half an hour.
    made.clock.now += 30 * 60_000;
    expect((await made.look()).standing).toEqual({ kind: "waiting" });
  });

  it("goes on saying what it said while a look fails, and brings back no code after it stopped", async () => {
    const keys = await keyPair();
    const first = await computer();
    const made = phone(keys, { shown: [Date.parse(AT), Date.parse(AT)] });
    made.show(await circleOf(first));
    await made.look();
    made.answer(first);
    await made.look();
    made.service.state = { ...made.service.state, joins: [] };
    expect((await made.look()).standing).toEqual({ kind: "stopped" });
    made.service.refuses = "unreachable";
    expect((await made.look()).standing).toEqual({ kind: "stopped" });

    const held = await heldAt(await circleOf(first, [deviceMember(keys)]));
    const alone = phone(keys, { circle: held });
    alone.show(await emptied(first, await circleOf(first)));
    const { standing } = await alone.look();
    alone.service.refuses = "unreachable";
    expect(await alone.look()).toEqual({ standing, refusal: "unreachable" });
  });

  it("shows three codes in half an hour and no fourth, until the time is up", async () => {
    const keys = await keyPair();
    const first = await computer();
    const made = phone(keys);
    made.show(await circleOf(first));
    /** A service that wants another code for the key it swaps in drops the request and lets it be asked again. */
    const another = async (random: string) => {
      made.service.state = { ...made.service.state, joins: [] };
      await made.look();
      made.answer(first, random);
      return (await made.look()).standing;
    };
    const codes = new Set<unknown>();
    for (const letter of ["a", "b", "c"]) {
      const standing = await another(letter.repeat(43));
      codes.add(standing.kind === "waiting" ? standing.code : undefined);
      made.clock.now += 60_000;
    }
    expect(codes.has(undefined)).toBe(false);
    // The third is still good, and showing it again is no fourth.
    expect((await made.look()).standing.kind).toBe("waiting");
    const steps = made.steps.length;
    made.service.state = { ...made.service.state, joins: [] };
    expect(await made.look()).toEqual({ standing: { kind: "stopped" } });
    expect(made.steps).toHaveLength(steps);

    made.clock.now = Date.parse(AT) + 30 * 60_000;
    expect((await made.look()).standing).toEqual({ kind: "waiting" });
    expect(made.steps.at(-1)?.kind).toBe("ask");
  });

  it("counts a code whose half the service claims to have already, and shows none it may not", async () => {
    const keys = await keyPair();
    const first = await computer();
    const made = phone(keys, { shown: [Date.parse(AT), Date.parse(AT)] });
    made.show(await circleOf(first));
    await made.look();
    made.answer(first);
    const [asked] = made.service.state.joins;
    const joins = [{ ...asked, nonce: "n".repeat(43) } as ConnectJoin];
    made.service.state = { ...made.service.state, joins };
    expect((await made.look()).standing).toMatchObject({ code: expect.any(String) });
    expect(made.kept().shown).toHaveLength(3);

    const full = phone(keys, { ...made.kept(), joining: { joinId: JOIN, nonce: RANDOM } });
    full.service.state = made.service.state;
    expect((await full.look()).standing).toEqual({ kind: "stopped" });
    expect(full.kept().joining?.answered).toBeUndefined();
    expect(full.steps).toEqual([]);
  });

  it("asks its person before it follows another list than the one it was in", async () => {
    const keys = await keyPair();
    const before = await heldAt(await circleOf(await computer(), [deviceMember(keys)]));
    const second = await computer();
    const entries = await circleOf(second, [deviceMember(keys)]);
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
    expect(made.kept().circle).toEqual(before);
    if (standing.kind !== "confirm") throw new Error(`It is ${standing.kind}.`);

    made.service.refuses = "unreachable";
    expect((await made.look()).standing).toEqual(standing);
    made.service.refuses = undefined;
    const wrong = standing.code === "0000 0000" ? "0000 0001" : "0000 0000";
    expect(await confirmConnectCircle(made.port(), wrong)).toBe("not-found");
    expect((await made.look()).standing.kind).toBe("confirm");
    expect(await confirmConnectCircle(made.port(), standing.code)).toBeUndefined();
    // Answered, it is not asked again, also when the look after it fails.
    made.service.refuses = "unreachable";
    expect((await made.look()).standing.kind).toBe("waiting");
    made.service.refuses = undefined;
    expect((await made.look()).standing).toEqual({ kind: "in", by: second.fingerprint, at: AT });
    expect(made.kept().circle?.id).toBe(id);
    expect(made.kept().joining).toBeUndefined();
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
        held: undefined,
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

  it("says that its computers still accept it when the list it was shown is not the one it was on", async () => {
    const keys = await keyPair();
    const own = await circleOf(await computer(), [deviceMember(keys)]);
    const others = await circleOf(await computer(), [deviceMember(keys)]);
    const written: ConnectCircleWrite[] = [];
    const leave = async (entries: ReadonlyArray<ConnectCircleEntry>) =>
      await leaveConnectCircle({
        key: keys.key,
        held: await heldAt(own),
        now: Date.parse(AT),
        ask: async ({ body }) => {
          if (body !== undefined) written.push(body as ConnectCircleWrite);
          const state = { status: "ok", entries, joins: [], members: [] };
          return { status: "ok", value: state as never };
        },
      });
    // Written off the other one all the same, and none at all is no answer about its own.
    expect(await leave(others)).toBe("still-accepted");
    expect(written).toHaveLength(1);
    expect(await leave([])).toBe("still-accepted");
    expect(await leave(own)).toBeUndefined();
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
