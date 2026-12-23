import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  CONNECT_CIRCLE_MAX_ACCEPTED,
  CONNECT_CIRCLE_MAX_ENTRIES,
  type ConnectCircleEntry,
  type ConnectCircleMember,
  type ConnectJoin,
} from "@octant/contracts/octant-connect-circle";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { describe, expect, it } from "vitest";
import {
  compareConnectCircles,
  connectCircleComputers,
  connectCircleEntryText,
  connectCircleIsFull,
  connectCircleIsLive,
  connectCircleUntil,
  connectJoinAnswerText,
  connectJoinCode,
  connectJoinCommitmentText,
  connectMemberLeft,
  nextConnectCircleEntry,
  readConnectCircle,
  readConnectJoin,
  type ConnectCircle,
  type ConnectCircleCrypto,
} from "./octantConnectCircle";

const crypto: ConnectCircleCrypto = {
  digest: (input) =>
    createHash("sha256")
      .update("text" in input ? input.text : Buffer.from(input.key, "base64url"))
      .digest("hex"),
  holds: ({ payload, publicKey, signature }) => {
    try {
      return verify(
        "sha256",
        Buffer.from(payload),
        {
          key: createPublicKey({
            key: Buffer.from(publicKey, "base64url"),
            format: "der",
            type: "spki",
          }),
          dsaEncoding: "ieee-p1363",
        },
        Buffer.from(signature, "base64url"),
      );
    } catch {
      return false;
    }
  },
};

const NOW = Date.parse("2027-01-02T10:00:00.000Z");
const at = decodeUtcTimestamp(new Date(NOW).toISOString());

interface Party {
  readonly member: ConnectCircleMember;
  readonly key: string;
  readonly sign: (payload: string) => string;
}

function party(hostId?: string): Party {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const encoded = spki.toString("base64url");
  return {
    member:
      hostId === undefined
        ? { role: "device", publicKey: encoded }
        : { role: "computer", publicKey: encoded, hostId: decodeStableHostId(hostId) },
    key: createHash("sha256").update(spki).digest("hex"),
    sign: (payload) =>
      sign("sha256", Buffer.from(payload), {
        key: privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url"),
  };
}

const studio = party("11111111-1111-4111-8111-111111111111");
const mini = party("22222222-2222-4222-8222-222222222222");
const phone = party();

type Change = Parameters<typeof nextConnectCircleEntry>[0]["change"];

async function add(
  circle: ConnectCircle | undefined,
  signer: Party,
  change: Change,
): Promise<ConnectCircle> {
  const next = signed(circle, signer, change);
  const read = await readConnectCircle([...(circle?.entries ?? []), next], crypto);
  if (read === undefined) throw new Error("The entry did not hold.");
  return read;
}

function signed(circle: Pick<ConnectCircle, "digests"> | undefined, signer: Party, change: Change) {
  const entry = nextConnectCircleEntry({ circle, by: signer.key, change, at });
  return {
    ...entry,
    signature: signer.sign(connectCircleEntryText(entry)),
  } as ConnectCircleEntry;
}

const started = () => add(undefined, studio, { kind: "start", member: studio.member });
const withPhone = async () =>
  add(await started(), studio, { kind: "accept", member: phone.member });

describe("the circle", () => {
  it("starts with one computer, which accepts others that can accept in turn", async () => {
    const two = await add(await started(), studio, { kind: "accept", member: mini.member });
    const three = await add(two, mini, { kind: "accept", member: phone.member });
    expect([...three.members.keys()]).toEqual([studio.key, mini.key, phone.key]);
    expect(connectCircleComputers(three).map(({ fingerprint }) => fingerprint)).toEqual([
      studio.key,
      mini.key,
    ]);
    expect(three.id).toBe(two.id);
  });

  it("takes no entry from a phone, a stranger or a computer that was removed", async () => {
    const circle = await add(await withPhone(), studio, { kind: "accept", member: mini.member });
    const newcomer = party().member;
    for (const signer of [phone, party("33333333-3333-4333-8333-333333333333")]) {
      const entry = signed(circle, signer, { kind: "accept", member: newcomer });
      expect(await readConnectCircle([...circle.entries, entry], crypto)).toBeUndefined();
    }
    const without = await add(circle, studio, { kind: "remove", member: mini.key });
    const late = signed(without, mini, { kind: "accept", member: newcomer });
    expect(await readConnectCircle([...without.entries, late], crypto)).toBeUndefined();
  });

  it("does not hold when an entry is left out, reordered, changed or signed by another key", async () => {
    const circle = await add(await withPhone(), studio, { kind: "remove", member: phone.key });
    const [first, second, third] = circle.entries as [
      ConnectCircleEntry,
      ConnectCircleEntry,
      ConnectCircleEntry,
    ];
    const swapped = { ...second, member: mini.member } as ConnectCircleEntry;
    for (const entries of [
      [],
      [second],
      [first, third],
      [first, third, second],
      [first, swapped],
      [first, { ...second, signature: third.signature }],
    ]) {
      expect(await readConnectCircle(entries, crypto)).toBeUndefined();
    }
    // Its end can be held back, which a reader that saw it notices.
    const cut = await readConnectCircle([first, second], crypto);
    expect(cut && compareConnectCircles(circle, cut)).toBe("older");
  });

  it("tells a longer copy from another circle and from one that parted ways", async () => {
    const one = await started();
    const left = await add(one, studio, { kind: "accept", member: phone.member });
    const right = await add(one, studio, { kind: "accept", member: mini.member });
    expect(compareConnectCircles(one, left)).toBe("newer");
    expect(compareConnectCircles(left, one)).toBe("older");
    expect(compareConnectCircles(left, left)).toBe("same");
    expect(compareConnectCircles(left, right)).toBe("differs");
    const other = await add(undefined, mini, { kind: "start", member: mini.member });
    expect(compareConnectCircles(one, other)).toBe("differs");
  });

  it("lets a removed member be accepted again, and is not live once its last computer left", async () => {
    const gone = await add(await withPhone(), studio, { kind: "remove", member: phone.key });
    expect(gone.members.has(phone.key)).toBe(false);
    const back = await add(gone, studio, { kind: "accept", member: phone.member });
    expect(back.members.has(phone.key)).toBe(true);
    const alone = await add(back, studio, { kind: "remove", member: studio.key });
    expect(connectCircleIsLive(alone)).toBe(false);
    expect(connectCircleIsLive(back)).toBe(true);
    expect(connectCircleIsLive(undefined)).toBe(false);
  });
});

describe("taking someone out", () => {
  it("lets a device sign that it is out itself, and nothing else", async () => {
    const circle = await withPhone();
    const out = await add(circle, phone, { kind: "remove", member: phone.key });
    expect(out.members.has(phone.key)).toBe(false);
    expect(connectMemberLeft(out, phone.key)).toBe(true);
    for (const change of [
      { kind: "remove", member: studio.key },
      { kind: "accept", member: mini.member },
    ] as const) {
      const entries = [...circle.entries, signed(circle, phone, change)];
      expect(await readConnectCircle(entries, crypto)).toBeUndefined();
    }
    const taken = await add(circle, studio, { kind: "remove", member: phone.key });
    expect(connectMemberLeft(taken, phone.key)).toBe(false);
  });

  it("always has room, also on a list that takes nobody more", async () => {
    const entries: ConnectCircleEntry[] = [];
    const digests: string[] = [];
    const write = async (change: Change) => {
      const entry = signed({ digests }, studio, change);
      entries.push(entry);
      digests.push(await crypto.digest({ text: connectCircleEntryText(entry) }));
    };
    await write({ kind: "start", member: studio.member });
    // Each new phone in place of the last one.
    for (let phones = 2; phones < CONNECT_CIRCLE_MAX_ACCEPTED; phones += 1) {
      await write({ kind: "accept", member: phone.member });
      await write({ kind: "remove", member: phone.key });
    }
    expect(connectCircleIsFull({ entries })).toBe(false);
    await write({ kind: "accept", member: phone.member });
    expect(connectCircleIsFull({ entries })).toBe(true);
    const full = await readConnectCircle(entries, crypto);
    expect(full?.members.size).toBe(2);
    const more = signed({ digests }, studio, { kind: "accept", member: mini.member });
    expect(await readConnectCircle([...entries, more], crypto)).toBeUndefined();
    await write({ kind: "remove", member: phone.key });
    await write({ kind: "remove", member: studio.key });
    expect((await readConnectCircle(entries, crypto))?.members.size).toBe(0);
    expect(entries.length).toBeLessThanOrEqual(CONNECT_CIRCLE_MAX_ENTRIES);
  });

  it("shows a computer the list up to its own removal, and one that never was in it nothing", async () => {
    const both = await add(await withPhone(), studio, { kind: "accept", member: mini.member });
    const asked = { publicKey: mini.member.publicKey, fingerprint: mini.key };
    expect(connectCircleUntil(both.entries, asked)).toEqual(both.entries);
    const out = await add(both, studio, { kind: "remove", member: mini.key });
    const later = await add(out, studio, { kind: "remove", member: phone.key });
    expect(connectCircleUntil(later.entries, asked)).toEqual(out.entries);
    const back = await add(later, studio, { kind: "accept", member: mini.member });
    expect(connectCircleUntil(back.entries, asked)).toEqual(back.entries);
    const device = { publicKey: phone.member.publicKey, fingerprint: phone.key };
    expect(connectCircleUntil(both.entries, device)).toBeUndefined();
    const stranger = party("99999999-9999-4999-8999-999999999999");
    expect(
      connectCircleUntil(both.entries, {
        publicKey: stranger.member.publicKey,
        fingerprint: stranger.key,
      }),
    ).toBeUndefined();
  });
});

describe("asking to be accepted", () => {
  const nonce = "n".repeat(43);
  const random = "r".repeat(43);

  function asked(newcomer: Party, circle: ConnectCircle, by: Party = studio): ConnectJoin {
    const join = {
      joinId: "44444444-4444-4444-8444-444444444444",
      entryId: "55555555-5555-4555-8555-555555555555",
      name: "iPhone",
      platform: "ios",
      role: "device",
      member: newcomer.member,
      askedAt: at,
      commitment: crypto.digest({
        text: connectJoinCommitmentText({ member: newcomer.member, nonce }),
      }),
    } as ConnectJoin;
    const answer = { by: by.key, random, at };
    return {
      ...join,
      answer: {
        ...answer,
        signature: by.sign(connectJoinAnswerText({ circleId: circle.id, join, answer })),
      },
    };
  }

  it("shows one code on both screens, once the newcomer showed what it committed to", async () => {
    const circle = await started();
    const { answer: _, ...unanswered } = asked(phone, circle);
    const read = (join: ConnectJoin) => readConnectJoin({ circle, join, now: NOW }, crypto);
    expect(await read(unanswered)).toEqual({ status: "unanswered" });
    expect(await read(asked(phone, circle))).toEqual({ status: "answered" });
    const code = await connectJoinCode(
      { circleId: circle.id, member: phone.member, nonce, random },
      crypto,
    );
    expect(code).toMatch(/^\d{3} \d{3}$/);
    expect(await read({ ...asked(phone, circle), nonce })).toEqual({ status: "asks", code });
  });

  it("makes another code for a swapped key, another circle or another half", async () => {
    const circle = await started();
    const input = { circleId: circle.id, member: phone.member, nonce, random };
    const code = await connectJoinCode(input, crypto);
    for (const change of [
      { member: party().member },
      { circleId: "f".repeat(64) },
      { nonce: "m".repeat(43) },
      { random: "s".repeat(43) },
    ]) {
      expect(await connectJoinCode({ ...input, ...change }, crypto)).not.toBe(code);
    }
  });

  it("is void with another half, an old or foreign answer, or a member already in", async () => {
    const circle = await started();
    const read = (join: ConnectJoin, now = NOW) => readConnectJoin({ circle, join, now }, crypto);
    const join = asked(phone, circle);
    const void_ = { status: "void" };
    expect(await read({ ...join, nonce: "m".repeat(43) })).toEqual(void_);
    expect(await read({ ...join, member: party().member, nonce })).toEqual(void_);
    expect(await read({ ...join, nonce }, NOW + 31 * 60_000)).toEqual(void_);
    expect(await read({ ...asked(phone, circle, mini), nonce })).toEqual(void_);
    const accepted = await withPhone();
    expect(
      await readConnectJoin({ circle: accepted, join: asked(phone, accepted), now: NOW }, crypto),
    ).toEqual(void_);
  });
});
