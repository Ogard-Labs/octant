import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  CONNECT_CIRCLE_MAX_ACCEPTED,
  CONNECT_CIRCLE_MAX_ENTRIES,
  CONNECT_JOIN_LIFETIME_MS,
  type ConnectCircleEntry,
  type ConnectCircleMember,
  type ConnectJoin,
} from "@octant/contracts/octant-connect-circle";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { describe, expect, it } from "vitest";
import {
  compareConnectCircles,
  connectAcceptance,
  connectCameAfter,
  connectCircleComputers,
  connectCircleEntryText,
  connectCircleIsFull,
  connectCircleIsLive,
  connectCircleUntil,
  connectJoinAnswerText,
  connectJoinCode,
  connectJoinCommitmentText,
  connectListPutUpAgain,
  connectListStanding,
  connectMayStartOver,
  connectMemberLeft,
  connectStoredMembers,
  nextConnectCircleEntry,
  nextConnectCodesShown,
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
  when = at,
): Promise<ConnectCircle> {
  const next = signed(circle, signer, change, when);
  const read = await readConnectCircle([...(circle?.entries ?? []), next], crypto);
  if (read === undefined) throw new Error("The entry did not hold.");
  return read;
}

function signed(
  circle: Pick<ConnectCircle, "digests"> | undefined,
  signer: Party,
  change: Change,
  when = at,
) {
  const entry = nextConnectCircleEntry({ circle, by: signer.key, change, at: when });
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

describe("a list the service stored", () => {
  const digestKey = (publicKey: string) =>
    createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex");
  const members = (circle: ConnectCircle) => connectStoredMembers(circle.entries, digestKey);

  it("reads the same members without the signatures as with them", async () => {
    const both = await add(await withPhone(), studio, { kind: "accept", member: mini.member });
    const out = await add(both, mini, { kind: "remove", member: phone.key });
    const without = await add(out, mini, { kind: "remove", member: studio.key });
    const back = await add(without, mini, { kind: "accept", member: phone.member });
    for (const circle of [both, out, without, back]) {
      expect([...members(circle)]).toEqual([...circle.members]);
    }
    expect([...members(back).keys()]).toEqual([mini.key, phone.key]);
    expect(connectStoredMembers([], digestKey).size).toBe(0);
  });

  it("has a sign-in in, waiting, or with nobody on it to wait for", async () => {
    const circle = await withPhone();
    expect(connectListStanding(members(circle), studio.key)).toBe("in");
    expect(connectListStanding(members(circle), phone.key)).toBe("in");
    expect(connectListStanding(members(circle), mini.key)).toBe("waiting");
    // One that only says which computer it is has shown no key.
    expect(connectListStanding(members(circle), undefined)).toBe("waiting");
    const alone = await add(circle, studio, { kind: "remove", member: studio.key });
    for (const key of [phone.key, mini.key, undefined]) {
      expect(connectListStanding(members(alone), key)).toBe("no-list");
      expect(connectListStanding(new Map(), key)).toBe("no-list");
    }
  });

  describe("replaced by another", () => {
    const listed = async () => {
      const both = await add(await withPhone(), studio, { kind: "accept", member: mini.member });
      return { members: both.members, at: NOW };
    };
    const newcomer = party("66666666-6666-4666-8666-666666666666");
    const asks = {
      own: newcomer.key,
      signedInAt: NOW + 1,
      signedIn: new Set([newcomer.key, studio.key]),
      proven: false,
    };

    it("takes more than a mailed code while a listed computer is signed in", async () => {
      const stored = await listed();
      expect(connectMayStartOver({ ...asks, stored })).toBe(false);
      // Being on the list does not make one computer of the person's outrank another.
      const own = { own: mini.key, signedIn: new Set([mini.key, studio.key]) };
      expect(connectMayStartOver({ ...asks, ...own, stored })).toBe(false);
      expect(connectMayStartOver({ ...asks, stored, proven: true })).toBe(true);
    });

    it("works as before once no listed computer but the asking one has a sign-in left", async () => {
      const stored = await listed();
      const signedIn = new Set([newcomer.key]);
      expect(connectMayStartOver({ ...asks, signedIn, stored })).toBe(true);
      expect(
        connectMayStartOver({ ...asks, own: mini.key, signedIn: new Set([mini.key]), stored }),
      ).toBe(true);
      // A phone cannot accept anyone, so it stands in nobody's way.
      const phoneToo = new Set([newcomer.key, phone.key]);
      expect(connectMayStartOver({ ...asks, signedIn: phoneToo, stored })).toBe(true);
    });

    it("with nobody's computer on it, takes a sign-in made after it was written", async () => {
      const emptied = await add(await withPhone(), studio, { kind: "remove", member: studio.key });
      const stored = { members: emptied.members, at: NOW };
      expect(connectMayStartOver({ ...asks, stored })).toBe(true);
      const parked = { ...asks, stored, signedInAt: NOW - 1 };
      expect(connectMayStartOver(parked)).toBe(false);
      expect(connectMayStartOver({ ...parked, signedIn: new Set([newcomer.key]) })).toBe(false);
      expect(connectMayStartOver({ ...parked, proven: true })).toBe(true);
    });

    it("needs nothing where there is none", () => {
      expect(connectMayStartOver({ ...asks, stored: undefined, signedInAt: 0 })).toBe(true);
    });
  });
});

describe("a list put up again", () => {
  const evil = party("77777777-7777-4777-8777-777777777777");
  const both = async () => add(await withPhone(), studio, { kind: "accept", member: mini.member });
  const asked = { earlier: false, closed: false, own: mini.key, proven: false };

  it("stays ended once everyone was signed out, however long the copy and whoever asks", async () => {
    const list = await both();
    let last = await add(list, studio, { kind: "remove", member: phone.key });
    last = await add(last, studio, { kind: "remove", member: mini.key });
    last = await add(last, studio, { kind: "remove", member: studio.key });
    // The stolen computer's own key goes on from where it still was in.
    const put = await add(list, mini, { kind: "accept", member: evil.member });
    for (const proven of [false, true]) {
      expect(connectListPutUpAgain({ ...asked, last, put, proven })).toBe("ended");
      expect(connectListPutUpAgain({ ...asked, last, put: list, proven })).toBe("ended");
      expect(connectListPutUpAgain({ ...asked, last: list, put, proven, closed: true })).toBe(
        "ended",
      );
    }
  });

  it("keeps the longer copy, so nobody who was taken off comes back", async () => {
    const list = await both();
    const without = await add(list, studio, { kind: "remove", member: phone.key });
    const put = { ...asked, last: without };
    expect(connectListPutUpAgain({ ...put, put: list })).toBe(without);
    expect(connectListPutUpAgain({ ...asked, last: list, put: without })).toBe(without);
    // Nor does one that was taken off itself: for that one it has ended.
    const last = await add(list, studio, { kind: "remove", member: mini.key });
    expect(connectListPutUpAgain({ ...asked, last, put: list, proven: true })).toBe("ended");
  });

  it("needs the person where two copies part ways", async () => {
    const list = await both();
    const last = await add(list, studio, { kind: "remove", member: phone.key });
    const put = await add(list, mini, { kind: "accept", member: evil.member });
    expect(connectListPutUpAgain({ ...asked, last, put })).toBe("not-allowed");
    expect(connectListPutUpAgain({ ...asked, last, put, proven: true })).toBe(put);
  });

  it("needs the person once another list stands in its place", async () => {
    const list = await both();
    const longer = await add(list, mini, { kind: "accept", member: evil.member });
    for (const put of [list, longer]) {
      const again = { ...asked, earlier: true, last: list, put };
      expect(connectListPutUpAgain(again)).toBe("not-allowed");
      expect(connectListPutUpAgain({ ...again, proven: true })).toBe(put);
    }
  });

  it("is not put up by a computer that was taken off, from a copy made before that", async () => {
    const list = await both();
    const last = await add(list, studio, { kind: "remove", member: mini.key });
    const put = await add(list, mini, { kind: "accept", member: evil.member });
    expect(connectListPutUpAgain({ ...asked, last, put })).toBe("not-allowed");
    expect(connectListPutUpAgain({ ...asked, last, put, proven: true })).toBe("ended");
  });
});

describe("when a member was let in", () => {
  const minutes = (count: number) =>
    decodeUtcTimestamp(new Date(NOW + count * 60_000).toISOString());

  it("counts from the last time, by whoever signed then", async () => {
    const both = await add(await withPhone(), studio, { kind: "accept", member: mini.member });
    expect(connectAcceptance(both, studio.member.publicKey)).toEqual({ at, by: studio.key });
    expect(connectAcceptance(both, phone.member.publicKey)).toEqual({ at, by: studio.key });
    const out = await add(both, studio, { kind: "remove", member: phone.key }, minutes(1));
    const back = await add(out, mini, { kind: "accept", member: phone.member }, minutes(2));
    expect(connectAcceptance(back, phone.member.publicKey)).toEqual({
      at: minutes(2),
      by: mini.key,
    });
    expect(connectAcceptance(back, party().member.publicKey)).toBeUndefined();
  });

  it("goes by the order on the list, whatever each signer's clock said", async () => {
    const [first, second, ada] = [studio, mini, phone].map(({ member }) => member.publicKey) as [
      string,
      string,
      string,
    ];
    const accepted = await withPhone();
    // This computer's clock is an hour behind.
    const both = await add(accepted, studio, { kind: "accept", member: mini.member }, minutes(-60));
    expect(connectCameAfter(both, second, ada)).toBe(true);
    expect(connectCameAfter(both, ada, second)).toBe(false);
    expect(connectCameAfter(both, ada, first)).toBe(true);
    expect(connectCameAfter(both, ada, ada)).toBe(false);
    const out = await add(both, studio, { kind: "remove", member: phone.key });
    const back = await add(out, studio, { kind: "accept", member: phone.member });
    expect(connectCameAfter(back, ada, second)).toBe(true);
    const stranger = party().member.publicKey;
    expect(connectCameAfter(back, stranger, first)).toBe(false);
    expect(connectCameAfter(back, ada, stranger)).toBe(false);
  });
});

describe("how many codes a new device shows", () => {
  const minute = 60_000;

  it("stops at the fourth within the time one request lasts", () => {
    let shown: ReadonlyArray<number> = [];
    for (const now of [NOW, NOW + minute, NOW + 2 * minute]) {
      shown = nextConnectCodesShown(shown, now) ?? [];
    }
    expect(shown).toEqual([NOW, NOW + minute, NOW + 2 * minute]);
    expect(nextConnectCodesShown(shown, NOW + 3 * minute)).toBeUndefined();
    expect(nextConnectCodesShown(shown, NOW + CONNECT_JOIN_LIFETIME_MS - 1)).toBeUndefined();
    // The oldest is that old now, and only it makes room.
    const later = NOW + CONNECT_JOIN_LIFETIME_MS;
    const next = nextConnectCodesShown(shown, later);
    expect(next).toEqual([NOW + minute, NOW + 2 * minute, later]);
    expect(nextConnectCodesShown(next ?? [], later)).toBeUndefined();
  });

  it("gives no more when the clock is set back", () => {
    const shown = [NOW, NOW + minute, NOW + 2 * minute];
    expect(nextConnectCodesShown(shown, NOW - 24 * 60 * minute)).toBeUndefined();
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

  it("gives the computer the newcomer's code, once that one showed what it committed to", async () => {
    const circle = await started();
    const { answer: _, ...unanswered } = asked(phone, circle);
    const read = (join: ConnectJoin) => readConnectJoin({ circle, join, now: NOW }, crypto);
    expect(await read(unanswered)).toEqual({ status: "unanswered" });
    expect(await read(asked(phone, circle))).toEqual({ status: "answered" });
    const code = await connectJoinCode(
      { circleId: circle.id, member: phone.member, nonce, random },
      crypto,
    );
    expect(code).toMatch(/^\d{4} \d{4}$/);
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
    // An app that knows only six digits works from another name, so no part of these fits it.
    const value = async (version: string) => {
      const member = ["device", "-", phone.member.publicKey];
      const parts = [`octant/connect-join-code/${version}`, circle.id, ...member, nonce, random];
      const digest = await crypto.digest({ text: parts.join("|") });
      return Number.parseInt(digest.slice(0, 12), 16) % 100_000_000;
    };
    expect(code.replace(" ", "")).toBe(String(await value("v2")).padStart(8, "0"));
    expect((await value("v1")) % 1_000_000).not.toBe((await value("v2")) % 1_000_000);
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
