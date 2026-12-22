// What a computer does when the service that passes the circle on lies. The
// honest paths run against a real service in connectHost.smoke.test.ts.

import { randomUUID } from "node:crypto";
import type {
  ConnectCircleEntry,
  ConnectCircleState,
  ConnectCircleWrite,
  ConnectIntroduction,
  ConnectJoin,
  ConnectJoinStep,
} from "@octant/contracts/octant-connect-circle";
import {
  connectCircleEntryText,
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

/** A circle signed by its first computer. */
async function circleOf(first: Person, ...others: ReadonlyArray<ConnectJoin["member"]>) {
  const entries: ConnectCircleEntry[] = [];
  for (const [index, member] of [first.member, ...others].entries()) {
    const unsigned = nextConnectCircleEntry({
      circle: await readConnectCircle(entries, connectCircleCrypto),
      by: first.key.fingerprint,
      change: { kind: index === 0 ? "start" : "accept", member },
      at: AT,
    });
    const signature = first.key.sign(connectCircleEntryText(unsigned));
    entries.push({ ...unsigned, signature } as ConnectCircleEntry);
  }
  return entries;
}

function keeper(who: Person, held?: ReadonlyArray<ConnectCircleEntry>) {
  const said: ConnectCircleState = { status: "ok", entries: [], joins: [], devices: [] };
  const service = { state: said, asked: [] as unknown[], late: false };
  let kept: ReturnType<ConnectCircleKeeperOptions["kept"]> =
    held === undefined ? {} : { circle: held };
  const made = new ConnectCircleKeeper({
    identity: () => who.identity,
    entryId: () => ENTRY,
    ask: async ({ body }) => {
      if (body !== undefined) {
        service.asked.push(body);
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
    changed: () => undefined,
    now: () => NOW,
  });
  return { made, service, kept: () => kept };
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

describe("a computer that signs out", () => {
  it("leaves the circle even when another one left a moment before", async () => {
    const me = person();
    const other = person();
    const entries = await circleOf(me, other.member);
    const { kept, made, service } = keeper(me, entries);
    const unsigned = nextConnectCircleEntry({
      circle: await readConnectCircle(entries, connectCircleCrypto),
      by: other.key.fingerprint,
      change: { kind: "remove", member: other.key.fingerprint },
      at: AT,
    });
    const left = { ...unsigned, signature: other.key.sign(connectCircleEntryText(unsigned)) };
    service.late = true;
    service.state = { ...service.state, entries: [...entries, left as ConnectCircleEntry] };
    await made.leave();
    expect(service.asked.at(-1)).toMatchObject({
      after: 3,
      entries: [{ kind: "remove", member: me.key.fingerprint }],
    });
    expect(kept().circle).toBeUndefined();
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
