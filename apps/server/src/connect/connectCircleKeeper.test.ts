// What a computer does when the service that passes the circle on lies. The
// honest paths run against a real service in connectHost.smoke.test.ts.

import { randomUUID } from "node:crypto";
import type {
  ConnectCircleEntry,
  ConnectCircleState,
  ConnectCircleWrite,
  ConnectComputerClaim,
  ConnectIntroduction,
  ConnectJoin,
  ConnectJoinStep,
} from "@octant/contracts/octant-connect-circle";
import {
  connectCircleEntryText,
  connectCircleLastText,
  connectComputerClaimText,
  connectIntroductionText,
  nextConnectCircleEntry,
  readConnectCircle,
} from "@octant/domain";
import { describe, expect, it } from "vitest";
import {
  ConnectCircleKeeper,
  connectCircleCrypto,
  type ConnectCircleKeeperOptions,
} from "./connectCircleKeeper";
import { ConnectIntroductions, type ConnectListenerFacts } from "./connectIntroductions";
import { pairingKey } from "./connectService.test-support";
import type { ConnectHostAdded } from "./connectState";

const NOW = Date.parse("2026-12-22T09:00:00.000Z");
const AT = new Date(NOW).toISOString() as never;
const ENTRY = randomUUID() as never;
const CONNECT_KEY = "f".repeat(64);

function person() {
  const key = pairingKey();
  const hostId = randomUUID() as never;
  return {
    key,
    member: { role: "computer" as const, publicKey: key.spki as never, hostId },
    identity: {
      hostId,
      identityFingerprint: key.fingerprint,
      publicKey: key.spki,
      sign: key.sign,
    },
  };
}
type Person = ReturnType<typeof person>;

/** One more entry on a circle, signed by somebody in it. */
async function after(
  entries: ReadonlyArray<ConnectCircleEntry>,
  by: { readonly fingerprint: string; readonly sign: (payload: string) => string },
  change: Parameters<typeof nextConnectCircleEntry>[0]["change"],
): Promise<ReadonlyArray<ConnectCircleEntry>> {
  const unsigned = nextConnectCircleEntry({
    circle: await readConnectCircle(entries, connectCircleCrypto),
    by: by.fingerprint,
    change,
    at: AT,
  });
  const signature = by.sign(connectCircleEntryText(unsigned));
  return [...entries, { ...unsigned, signature } as ConnectCircleEntry];
}

/** A circle signed by its first computer. */
async function circleOf(first: Person, ...others: ReadonlyArray<ConnectJoin["member"]>) {
  let entries: ReadonlyArray<ConnectCircleEntry> = [];
  for (const member of [first.member, ...others]) {
    const kind = entries.length === 0 ? "start" : "accept";
    entries = await after(entries, first.key, { kind, member });
  }
  return entries;
}

function keeper(who: Person, held?: ReadonlyArray<ConnectCircleEntry>) {
  const said: ConnectCircleState = { status: "ok", entries: [], joins: [], members: [] };
  const service = {
    state: said,
    asked: [] as unknown[],
    claims: [] as ConnectComputerClaim[],
    late: false,
    refuses: undefined as "unavailable" | undefined,
    withoutCircles: false,
  };
  const heard = { changed: 0, takenOut: [] as boolean[] };
  let kept: ReturnType<ConnectCircleKeeperOptions["kept"]> =
    held === undefined ? {} : { circle: held };
  const made = new ConnectCircleKeeper({
    identity: () => who.identity,
    entryId: () => ENTRY,
    connectKeyFingerprint: async () => CONNECT_KEY,
    ask: async ({ body, method }) => {
      if (service.withoutCircles) return { status: "refused", kind: "not-found" };
      if (method === "PUT") service.claims.push(body as ConnectComputerClaim);
      else if (body !== undefined) {
        service.asked.push(body);
        if (service.refuses !== undefined) return { status: "refused", kind: service.refuses };
        if (service.late) {
          service.late = false;
          return { status: "refused", kind: "circle-changed" };
        }
      }
      return { status: "ok", value: service.state };
    },
    kept: () => kept,
    keep: (change) => {
      kept = { ...kept, ...change };
    },
    changed: () => {
      heard.changed += 1;
    },
    takenOut: async ({ endsSignIn }) => {
      heard.takenOut.push(endsSignIn);
    },
    now: () => NOW,
  });
  return { made, service, heard, kept: () => kept };
}

const join = (member: ConnectJoin["member"], change: Partial<ConnectJoin> = {}): ConnectJoin => ({
  joinId: randomUUID() as never,
  entryId: randomUUID() as never,
  name: "Phone" as never,
  platform: "ios",
  role: "device",
  member,
  askedAt: AT,
  commitment: "c".repeat(64),
  ...change,
});
const device = () => ({ role: "device" as const, publicKey: pairingKey().spki as never });

describe("a computer and a service that lies about the circle", () => {
  it("trusts no list that names it without its own person's word", async () => {
    const me = person();
    const stranger = person();
    const { kept, made, service } = keeper(me);
    service.state = { ...service.state, entries: await circleOf(stranger, me.member) };
    await made.sync();
    expect(kept().circle).toBeUndefined();
    expect(made.standing.kind).not.toBe("in");
    // It signs itself out of that list and asks to be let in instead.
    expect((service.asked[0] as ConnectCircleWrite).entries).toMatchObject([
      { kind: "remove", member: me.key.fingerprint },
    ]);
  });

  it("stops asking a service that never stops changing its answer", async () => {
    const me = person();
    const other = person();
    const { made, service } = keeper(me);
    const entries = await circleOf(other);
    const state = { ...service.state, entries };
    let asks = 0;
    // Each half it is shown is forgotten again, so it would be shown for ever.
    Object.defineProperty(service, "state", {
      get: () => {
        asks += 1;
        const joins = [join(me.member, { joinId: ENTRY, entryId: ENTRY, role: "desktop", answer })];
        return { ...state, joins };
      },
    });
    const answer = {
      by: other.key.fingerprint,
      random: "r".repeat(43),
      at: AT,
      signature: other.key.sign("any"),
    } as never;
    await made.sync();
    expect(await made.sync()).toBe("circle-changed");
    expect(asks).toBeLessThan(30);
  });

  it("keeps its own copy when it is shown a shorter one, and puts the rest back", async () => {
    const me = person();
    const entries = await circleOf(me, device(), device());
    const { kept, made, service } = keeper(me, entries);
    service.state = { ...service.state, entries: entries.slice(0, 1) };
    await made.sync();
    expect(service.asked).toEqual([{ after: 1, entries: entries.slice(1) }]);
    expect(kept().circle).toEqual(entries);
    expect(made.standing).toEqual({ kind: "in" });
  });

  it("refuses a list with an entry no computer in it signed", async () => {
    const me = person();
    const entries = await circleOf(me, device());
    const { kept, made, service } = keeper(me, entries.slice(0, 1));
    const [first, second] = entries;
    const forged = { ...second, signature: pairingKey().sign("other") } as ConnectCircleEntry;
    service.state = { ...service.state, entries: first === undefined ? [] : [first, forged] };
    expect(await made.sync()).toBe("not-connect");
    expect(kept().circle).toHaveLength(1);
  });

  it("answers few requests, so few codes can be tried", async () => {
    const me = person();
    const entries = await circleOf(me);
    const { made, service } = keeper(me, entries);
    for (let turn = 0; turn < 30; turn += 1) {
      service.state = { ...service.state, entries, joins: [join(device())] };
      await made.sync();
    }
    const answers = service.asked.filter((each) => (each as ConnectJoinStep).kind === "answer");
    expect(answers).toHaveLength(10);
  });
});

describe("a service put back to a version without circles", () => {
  it("is told nothing it would refuse, and is followed again once it knows them", async () => {
    const me = person();
    const entries = await circleOf(me);
    const { kept, made, service } = keeper(me, entries);
    service.state = { ...service.state, entries };
    expect(await made.sync()).toBeUndefined();
    expect(made.service).toBe("keeps-circles");
    service.withoutCircles = true;
    expect(await made.sync()).toBeUndefined();
    expect(made.service).toBe("older");
    expect(made.standing).toEqual({ kind: "service-older" });
    expect(kept().circle).toEqual(entries);
    service.withoutCircles = false;
    await made.sync();
    expect(made.service).toBe("keeps-circles");
    expect(made.standing).toEqual({ kind: "in" });
  });
});

describe("a computer that signs out", () => {
  it("leaves the circle even when another one left a moment before", async () => {
    const me = person();
    const other = person();
    const entries = await circleOf(me, other.member);
    const { kept, made, service } = keeper(me, entries);
    const left = { kind: "remove", member: other.key.fingerprint } as const;
    service.late = true;
    service.state = { ...service.state, entries: await after(entries, other.key, left) };
    expect(await made.leave()).toBeUndefined();
    expect(service.asked.at(-1)).toMatchObject({
      after: 3,
      entries: [{ kind: "remove", member: me.key.fingerprint }],
    });
    expect(kept().circle).toBeUndefined();
  });

  it("says when its removal could not be written, and lets go of the list all the same", async () => {
    const me = person();
    const { kept, made, service } = keeper(me, await circleOf(me, person().member));
    service.refuses = "unavailable";
    expect(await made.leave()).toBe("unavailable");
    expect(kept().circle).toBeUndefined();
  });
});

describe("a computer another one took out", () => {
  const setUp = async () => {
    const me = person();
    const other = person();
    const phone = device();
    const entries = await circleOf(me, other.member, phone);
    const out = await after(entries, other.key, { kind: "remove", member: me.key.fingerprint });
    return { me, other, entries, out, ...keeper(me, entries) };
  };

  it("ends its sign-in, and asks nobody to let it back in by itself", async () => {
    const { heard, kept, made, out, service } = await setUp();
    service.state = { ...service.state, entries: out };
    expect(await made.sync()).toBe("not-signed-in");
    expect(heard).toEqual({ changed: 1, takenOut: [true] });
    expect(kept().circle).toBeUndefined();
    expect(service.asked).toEqual([]);
  });

  it("asks like any other once its person signed it in again", async () => {
    const { heard, made, out, service } = await setUp();
    service.state = { ...service.state, entries: out };
    made.reset({ justSignedIn: true });
    await made.sync();
    expect(heard.takenOut).toEqual([false]);
    expect(service.asked).toMatchObject([{ kind: "ask" }]);
  });

  it("learns it from its last list after the sign-in ended, and believes nothing older or other", async () => {
    const { entries, heard, kept, made, me, other, out } = await setUp();
    let answer: ReadonlyArray<ConnectCircleEntry> = [];
    const address = "https://connect.example.com";
    const read = () =>
      made.readLast({
        address,
        ask: async ({ at, circleId, publicKey, signature }) => {
          const text = connectCircleLastText({ address, circleId, at });
          expect(connectCircleCrypto.holds({ payload: text, signature, publicKey })).toBe(true);
          expect(publicKey).toBe(me.key.spki);
          return { status: "ok", value: { status: "ok", entries: answer } };
        },
      });
    const untouched = [entries, entries.slice(0, 1), await circleOf(other), out.slice(1), []];
    for (const each of untouched) {
      answer = each;
      await read();
    }
    expect(heard).toEqual({ changed: 0, takenOut: [] });
    expect(kept().circle).toEqual(entries);
    // One more was let in, and this computer is in still.
    answer = await after(entries, other.key, { kind: "accept", member: device() });
    await read();
    expect(heard).toEqual({ changed: 1, takenOut: [] });
    expect(kept().circle).toEqual(answer);
    answer = await after(answer, other.key, { kind: "remove", member: me.key.fingerprint });
    await read();
    expect(heard).toEqual({ changed: 2, takenOut: [false] });
    expect(kept().circle).toBeUndefined();
  });
});

describe("a computer that signs everyone out", () => {
  it("takes the devices out first, then the computers, itself last, in one write", async () => {
    const me = person();
    const other = person();
    const [one, two] = [device(), device()];
    const entries = await circleOf(me, one, other.member, two);
    const { made, service } = keeper(me, entries);
    service.state = { ...service.state, entries };
    expect(await made.removeEveryone()).toBeUndefined();
    expect(service.asked).toHaveLength(1);
    const { after: from, entries: written } = service.asked[0] as ConnectCircleWrite;
    expect(from).toBe(4);
    const devices = [one, two].map(({ publicKey }) =>
      connectCircleCrypto.digest({ key: publicKey }),
    );
    expect(written.map(({ member }) => member)).toEqual([
      ...devices,
      other.key.fingerprint,
      me.key.fingerprint,
    ]);
    const read = await readConnectCircle([...entries, ...written], connectCircleCrypto);
    expect(read?.members.size).toBe(0);
  });
});

describe("a computer at a service", () => {
  it("shows whose it is once for each sign-in, before it asks anything", async () => {
    const me = person();
    const { made, service } = keeper(me);
    await made.sync();
    await made.sync();
    expect(service.claims).toHaveLength(1);
    const [claim] = service.claims;
    if (claim === undefined) throw new Error("It showed nothing.");
    const { member, signature } = claim;
    expect(member).toEqual(me.member);
    const payload = connectComputerClaimText({ connectKeyFingerprint: CONNECT_KEY, member });
    const { publicKey } = member;
    expect(connectCircleCrypto.holds({ payload, signature, publicKey })).toBe(true);
    made.reset({ justSignedIn: true });
    await made.sync();
    expect(service.claims).toHaveLength(2);
  });
});

describe("a computer asked to add a device", () => {
  async function setUp(listener: ConnectListenerFacts | undefined) {
    const me = person();
    const phone = pairingKey();
    const entries = await circleOf(me, { role: "device", publicKey: phone.spki as never });
    const { made } = keeper(me, entries);
    let added: ReadonlyArray<ConnectHostAdded> = [];
    const admitted: string[] = [];
    const introductions = new ConnectIntroductions({
      identity: () => me.identity,
      keeper: { held: () => made.held(), sync: async () => undefined },
      devices: {
        list: () => [],
        admit: () => {
          admitted.push("device");
          return randomUUID();
        },
        revoke: () => undefined,
      },
      listener: () => listener,
      added: () => added,
      keepAdded: (next) => {
        added = next;
      },
      reachChanged: () => undefined,
      now: () => NOW,
    });
    const circle = await made.held();
    const ask = (change: Partial<ConnectIntroduction> = {}, by = phone) => {
      const unsigned = {
        hostId: me.identity.hostId,
        circleId: circle?.id ?? "",
        by: by.fingerprint,
        devicePublicKey: pairingKey().spki as never,
        platform: "ios" as const,
        name: "Phone" as never,
        sealTo: pairingKey().spki as never,
        at: NOW,
        ...change,
      };
      const signature = by.sign(connectIntroductionText(unsigned)) as never;
      return introductions.answer({ ...unsigned, signature });
    };
    return { ask, admitted, phone };
  }
  const facts: ConnectListenerFacts = {
    name: "Studio",
    origin: "https://100.101.102.103:13774",
    routes: [],
    pin: `sha256-${"p".repeat(43)}`,
  };

  it("adds nobody outside the circle, for another computer or at another time", async () => {
    const { admitted, ask, phone } = await setUp(facts);
    const refused = async (kind: string, answer: ReturnType<typeof ask>) =>
      expect(await answer).toEqual({ status: "refused", kind });
    await refused("not-accepted", ask({}, pairingKey()));
    await refused("not-accepted", ask({ circleId: "a".repeat(64) }));
    await refused("invalid", ask({ hostId: randomUUID() as never }));
    await refused("clock-differs", ask({ at: NOW - 6 * 60_000 }));
    // It names the accepted key and signs with another.
    await refused("invalid", ask({ by: phone.fingerprint }, pairingKey()));
    expect(admitted).toEqual([]);
    expect(await ask()).toMatchObject({ status: "added" });
  });

  it("says when it takes no device, or could not name its certificate", async () => {
    expect(await (await setUp(undefined)).ask()).toMatchObject({ kind: "not-reachable" });
    const { pin: _pin, ...pasted } = facts;
    expect(await (await setUp(pasted)).ask()).toMatchObject({ kind: "own-certificate" });
  });
});
