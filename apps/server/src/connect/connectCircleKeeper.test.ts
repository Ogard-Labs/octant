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
  connectJoinAnswerText,
  connectJoinCode,
  connectJoinCommitmentText,
  nextConnectCircleEntry,
  readConnectCircle,
} from "@octant/domain";
import { describe, expect, it } from "vitest";
import {
  ConnectCircleKeeper,
  connectCircleCrypto,
  type ConnectCircleKeeperOptions,
} from "./connectCircleKeeper";
import {
  ConnectIntroductions,
  type ConnectListenerFacts,
  type ConnectPairedDevice,
} from "./connectIntroductions";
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

type Kept = ReturnType<ConnectCircleKeeperOptions["kept"]>;

function keeper(who: Person, held?: ReadonlyArray<ConnectCircleEntry>, before: Kept = {}) {
  const said: ConnectCircleState = { status: "ok", entries: [], joins: [], members: [] };
  const service = {
    state: said,
    asked: [] as unknown[],
    claims: [] as ConnectComputerClaim[],
    late: false,
    refuses: undefined as "unavailable" | "not-allowed" | undefined,
    withoutCircles: false,
    silent: false,
  };
  const heard = { changed: 0, takenOut: [] as boolean[] };
  const clock = { now: NOW };
  let kept: Kept = held === undefined ? before : { ...before, circle: held };
  const made = new ConnectCircleKeeper({
    identity: () => who.identity,
    entryId: () => ENTRY,
    connectKeyFingerprint: async () => CONNECT_KEY,
    ask: async ({ body, method }) => {
      if (service.silent) return { status: "refused", kind: "unreachable" };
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
    now: () => clock.now,
  });
  return { made, service, heard, clock, kept: () => kept };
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
const RANDOM = "r".repeat(43);

/** A request one of the person's computers has answered, and the code its screen shows. */
async function asks(
  by: Person,
  entries: ReadonlyArray<ConnectCircleEntry>,
  change: Partial<ConnectJoin> = {},
) {
  const { member } = join(device(), change);
  const circleId = (await readConnectCircle(entries, connectCircleCrypto))?.id ?? "";
  const commitment = await connectCircleCrypto.digest({
    text: connectJoinCommitmentText({ member, nonce: RANDOM }),
  });
  const asked = join(member, { commitment, nonce: RANDOM as never, ...change });
  const answer = { by: by.key.fingerprint, random: RANDOM as never, at: AT };
  const signature = by.key.sign(connectJoinAnswerText({ circleId, join: asked, answer })) as never;
  return {
    join: { ...asked, answer: { ...answer, signature } },
    code: await connectJoinCode(
      { circleId, member, nonce: RANDOM, random: RANDOM },
      connectCircleCrypto,
    ),
  };
}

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

  it("answers one key three times, so it cannot use up what the person's own devices need", async () => {
    const me = person();
    const entries = await circleOf(me);
    const { clock, made, service } = keeper(me, entries);
    const pushy = device();
    const answersTo = async (member: ConnectJoin["member"]) => {
      const { joinId, ...rest } = join(member);
      service.asked.length = 0;
      service.state = { ...service.state, entries, joins: [{ ...rest, joinId }] };
      await made.sync();
      return service.asked.length;
    };
    const answers: number[] = [];
    for (let turn = 0; turn < 5; turn += 1) answers.push(await answersTo(pushy));
    expect(answers).toEqual([1, 1, 1, 0, 0]);
    expect(await answersTo(device())).toBe(1);
    clock.now += 11 * 60_000;
    expect(await answersTo(pushy)).toBe(1);
  });
});

describe("a computer whose person types a code", () => {
  const setUp = async (count = 1) => {
    const me = person();
    const entries = await circleOf(me);
    const asking = [];
    for (let each = 0; each < count; each += 1) asking.push(await asks(me, entries));
    const { made, service, ...rest } = keeper(me, entries);
    service.state = { ...service.state, entries, joins: asking.map((each) => each.join) };
    await made.sync();
    return { me, entries, asking, made, service, ...rest };
  };
  /** Six digits that are none of these. */
  const wrong = (asking: ReadonlyArray<{ readonly code: string }>) =>
    ["000 000", "111 111", "222 222"].find((code) => !asking.some((each) => each.code === code)) ??
    "";

  it("lets in whose screen shows it, and shows nobody's code itself", async () => {
    const { asking, kept, made, service } = await setUp(2);
    const [, second] = asking;
    if (second === undefined) throw new Error("Nobody asks.");
    expect(made.asking).toHaveLength(2);
    const said = JSON.stringify([made.asking, made.standing]);
    for (const { code } of asking) {
      expect(said).not.toContain(code);
      expect(said).not.toContain(code.replace(" ", ""));
    }
    expect(await made.accept(second.code)).toEqual({
      accepted: { name: "Phone", computer: false },
    });
    expect(service.asked[0]).toMatchObject({
      after: 1,
      entries: [{ kind: "accept", member: second.join.member }],
    });
    expect(kept().circle).toHaveLength(2);
  });

  it("signs nobody in or out for a code that fits none", async () => {
    const { asking, entries, heard, kept, made, service } = await setUp();
    expect(await made.accept(wrong(asking))).toEqual({ refusal: "wrong-code" });
    expect(service.asked).toEqual([]);
    expect(kept().circle).toEqual(entries);
    expect(heard).toEqual({ changed: 0, takenOut: [] });
    expect(made.asking).toHaveLength(1);
  });

  it("takes five wrong codes in ten minutes, and then not the right one either", async () => {
    const { asking, clock, made } = await setUp();
    const [first] = asking;
    if (first === undefined) throw new Error("Nobody asks.");
    for (let turn = 0; turn < 5; turn += 1) {
      expect(await made.accept(wrong(asking))).toEqual({ refusal: "wrong-code" });
    }
    expect(await made.accept(first.code)).toEqual({ refusal: "too-many" });
    // Signing in again gives no more tries.
    made.reset({ justSignedIn: true });
    expect(await made.accept(first.code)).toEqual({ refusal: "too-many" });
    clock.now += 10 * 60_000;
    await made.sync();
    expect(await made.accept(first.code)).toMatchObject({ accepted: { computer: false } });
  });

  it("counts a code the service was silent about, so silence gives no more tries", async () => {
    const { asking, made, service } = await setUp();
    service.silent = true;
    for (let turn = 0; turn < 5; turn += 1) {
      expect(await made.accept(wrong(asking))).toEqual({ refusal: "unreachable" });
    }
    expect(await made.accept(wrong(asking))).toEqual({ refusal: "too-many" });
  });

  it("takes no code that was shown too long ago", async () => {
    const { asking, clock, made } = await setUp();
    clock.now += 31 * 60_000;
    expect(await made.accept(asking[0]?.code ?? "")).toEqual({ refusal: "wrong-code" });
  });
});

describe("a computer whose list was started over somewhere else", () => {
  const setUp = async () => {
    const me = person();
    const other = person();
    const entries = await circleOf(me, device());
    const theirs = await circleOf(other);
    const set = keeper(me, entries);
    set.service.state = { ...set.service.state, entries: theirs };
    return { me, other, entries, theirs, ...set };
  };

  it("gives nothing up and asks nobody before its person says it was them", async () => {
    const { entries, heard, kept, made, service, theirs } = await setUp();
    expect(await made.sync()).toBeUndefined();
    expect(made.standing).toEqual({ kind: "replaced", at: AT, kept: false });
    // Nor when it is asked again, and nobody is let in to a list that is not there.
    await made.sync();
    expect(await made.accept("482 915")).toEqual({ refusal: "not-allowed" });
    expect(service.asked).toEqual([]);
    expect(heard).toEqual({ changed: 0, takenOut: [] });
    expect(kept().circle).toEqual(entries);
    const { id } = (await readConnectCircle(theirs, connectCircleCrypto)) ?? {};
    expect(kept().other).toEqual({ id });
  });

  it("asks to be let in once they said yes, and keeps its own list until it is", async () => {
    const { entries, heard, kept, made, me, other, service, theirs } = await setUp();
    await made.sync();
    service.state = { ...service.state, joins: [join(me.member, { entryId: ENTRY })] };
    expect(await made.answerReplaced(true)).toBeUndefined();
    expect(service.asked).toMatchObject([{ kind: "ask" }]);
    expect(kept().circle).toEqual(entries);
    expect(heard.changed).toBe(0);
    // Let in there, and confirmed here: only now is the old one gone.
    const { joining } = kept();
    if (joining === undefined) throw new Error("It did not ask.");
    const commitment = await connectCircleCrypto.digest({
      text: connectJoinCommitmentText({ member: me.member, nonce: joining.nonce }),
    });
    const { join: answered } = await asks(other, theirs, {
      member: me.member,
      joinId: joining.joinId as never,
      entryId: ENTRY,
      role: "desktop",
      commitment,
    });
    const { nonce: _nonce, ...unread } = answered;
    service.state = { ...service.state, joins: [unread] };
    await made.sync();
    expect(kept().joining?.answered).toBeDefined();
    const accepted = await after(theirs, other.key, { kind: "accept", member: me.member });
    service.state = { ...service.state, entries: accepted, joins: [] };
    await made.sync();
    if (made.standing.kind !== "confirm") throw new Error(made.standing.kind);
    expect(heard.changed).toBe(0);
    expect(await made.confirm(made.standing.code)).toBeUndefined();
    expect(made.standing).toEqual({ kind: "in" });
    expect(heard.changed).toBeGreaterThan(0);
    expect(kept()).toMatchObject({ circle: accepted, other: undefined, joining: undefined });
  });

  it("puts its own list back when they said no, and asks for proof first", async () => {
    const { entries, kept, made, service } = await setUp();
    await made.sync();
    expect(await made.answerReplaced(false)).toBeUndefined();
    expect(made.standing).toEqual({ kind: "replaced", at: AT, kept: true });
    expect(service.asked).toEqual([]);
    service.refuses = "not-allowed";
    expect(await made.putListBack()).toBe("needs-proof");
    expect(made.standing).toMatchObject({ kind: "replaced", kept: true });
    service.refuses = undefined;
    service.asked.length = 0;
    service.state = { ...service.state, entries };
    expect(await made.putListBack()).toBeUndefined();
    expect(service.asked).toEqual([{ after: 0, entries, startOver: true }]);
    expect(made.standing).toEqual({ kind: "in" });
    expect(kept()).toMatchObject({ circle: entries, other: undefined });
  });

  it("asks again when yet another list takes that one's place", async () => {
    const { made, service } = await setUp();
    await made.sync();
    await made.answerReplaced(true);
    service.asked.length = 0;
    service.state = { ...service.state, entries: await circleOf(person()) };
    await made.sync();
    expect(made.standing).toMatchObject({ kind: "replaced", kept: false });
    expect(service.asked).toEqual([]);
  });

  it("does not take the place of an emptied list by itself", async () => {
    const { kept, entries, made, other, service, theirs } = await setUp();
    const out = { kind: "remove", member: other.key.fingerprint } as const;
    service.state = { ...service.state, entries: await after(theirs, other.key, out) };
    await made.sync();
    expect(made.standing.kind).toBe("replaced");
    expect(service.asked).toEqual([]);
    expect(kept().circle).toEqual(entries);
  });
});

describe("a computer that waits to be let in", () => {
  /** A service that forgets the request each time, so another code would be shown each time. */
  const setUp = async () => {
    const me = person();
    const other = person();
    const entries = await circleOf(other);
    const set = keeper(me);
    const { made, service } = set;
    service.state = { ...service.state, entries };
    const turn = async () => {
      service.state = { ...service.state, joins: [join(me.member, { entryId: ENTRY })] };
      await made.sync();
      const { joining } = set.kept();
      if (made.standing.kind !== "waiting" || joining === undefined) return made.standing;
      const commitment = await connectCircleCrypto.digest({
        text: connectJoinCommitmentText({ member: me.member, nonce: joining.nonce }),
      });
      const { join: answered } = await asks(other, entries, {
        member: me.member,
        joinId: joining.joinId as never,
        entryId: ENTRY,
        commitment,
      });
      const { nonce: _nonce, ...unread } = answered;
      service.state = { ...service.state, joins: [unread] };
      await made.sync();
      const shown = service.asked.some((each) => (each as ConnectJoinStep).kind === "reveal");
      service.asked.length = 0;
      // Its own half is out; the next look is what tells the code.
      service.state = { ...service.state, joins: [{ ...unread, nonce: joining.nonce as never }] };
      await made.sync();
      return { ...made.standing, shown };
    };
    return { ...set, turn };
  };

  it("shows three codes in half an hour and then none before its person asks for more", async () => {
    const { clock, kept, made, service, turn } = await setUp();
    for (let each = 0; each < 3; each += 1) {
      expect(await turn()).toMatchObject({
        kind: "waiting",
        shown: true,
        code: expect.any(String),
      });
      clock.now += 60_000;
    }
    expect(await turn()).toEqual({ kind: "stopped" });
    // It neither shows its half nor asks anew.
    expect(service.asked).toEqual([]);
    expect(await turn()).toEqual({ kind: "stopped" });
    // What was shown is kept, so running Octant again gives no more.
    expect(kept().shown).toHaveLength(3);
    expect(await made.askAgain()).toBeUndefined();
    service.asked.length = 0;
    expect(await turn()).toMatchObject({ kind: "waiting", shown: true });
  });

  it("shows codes again by itself once the first of them is old enough", async () => {
    const { clock, turn } = await setUp();
    for (let each = 0; each < 3; each += 1) await turn();
    expect(await turn()).toEqual({ kind: "stopped" });
    clock.now += 31 * 60_000;
    expect((await turn()).kind).toBe("waiting");
  });
});

describe("a computer that starts a list over", () => {
  it("does it in one write when it is the only one there and lost its own copy", async () => {
    const me = person();
    const entries = await circleOf(me, device());
    const { made, service } = keeper(me);
    service.state = { ...service.state, entries };
    await made.sync();
    expect(service.asked).toMatchObject([
      { after: 0, startOver: true, entries: [{ kind: "start", member: me.member }] },
    ]);
  });

  it("asks for proof when the service will not, and only waits when its person did not ask", async () => {
    const me = person();
    const { made, service } = keeper(me);
    service.state = { ...service.state, entries: await circleOf(me) };
    service.refuses = "not-allowed";
    expect(await made.sync()).toBeUndefined();
    expect(made.standing).toEqual({ kind: "waiting" });
    expect(await made.startOver()).toBe("needs-proof");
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

  it("writes nothing to its own list while another stands in its place", async () => {
    const me = person();
    const { kept, made, service } = keeper(me, await circleOf(me, person().member));
    service.state = { ...service.state, entries: await circleOf(person()) };
    await made.sync();
    expect(await made.leave()).toBeUndefined();
    expect(service.asked).toEqual([]);
    expect(kept()).toMatchObject({ circle: undefined, other: undefined });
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
  async function setUp(
    listener: ConnectListenerFacts | undefined,
    { first }: { readonly first?: Person } = {},
  ) {
    const me = person();
    const phone = pairingKey();
    const member = { role: "device" as const, publicKey: phone.spki as never };
    // The phone was there before this computer when somebody else began the list.
    const entries = await (first === undefined
      ? circleOf(me, member)
      : circleOf(first, member, me.member));
    const { made } = keeper(me, entries);
    let added: ReadonlyArray<ConnectHostAdded> = [];
    const admitted: string[] = [];
    const announced: string[] = [];
    const paired: ConnectPairedDevice[] = [];
    const introductions = new ConnectIntroductions({
      identity: () => me.identity,
      keeper: { held: () => made.held(), sync: async () => undefined },
      devices: {
        list: () => paired,
        admit: ({ label, publicKeyPem }) => {
          const deviceId = randomUUID();
          const der = publicKeyPem.replace(/-----[^-]+-----|\s/g, "");
          const fingerprint = connectCircleCrypto.digest({
            key: Buffer.from(der, "base64").toString("base64url"),
          }) as string;
          paired.push({ deviceId, label, fingerprint, origin: facts.origin, state: "active" });
          admitted.push(deviceId);
          return deviceId;
        },
        announce: (deviceId) => announced.push(deviceId),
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
    return { ask, admitted, announced, paired, phone };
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

  it("tells its person once about a device accepted after this computer", async () => {
    const { admitted, announced, ask } = await setUp(facts);
    const devicePublicKey = pairingKey().spki as never;
    await ask({ devicePublicKey });
    await ask({ devicePublicKey });
    expect(announced).toEqual([admitted[0]]);
    // The app was put on it again: another pairing key for the same device.
    await ask();
    expect(admitted).toHaveLength(2);
    expect(announced).toHaveLength(1);
  });

  it("says nothing about one that was there first, or that was paired with a code", async () => {
    const earlier = await setUp(facts, { first: person() });
    expect(await earlier.ask()).toMatchObject({ status: "added" });
    expect(earlier.admitted).toHaveLength(1);
    expect(earlier.announced).toEqual([]);
    const known = await setUp(facts);
    const key = pairingKey();
    const { fingerprint } = key;
    const { origin } = facts;
    known.paired.push({ deviceId: "paired", label: "Phone", fingerprint, origin, state: "active" });
    expect(await known.ask({ devicePublicKey: key.spki as never })).toMatchObject({
      status: "added",
    });
    expect(known.admitted).toEqual([]);
    expect(known.announced).toEqual([]);
  });

  it("says when it takes no device, or could not name its certificate", async () => {
    expect(await (await setUp(undefined)).ask()).toMatchObject({ kind: "not-reachable" });
    const { pin: _pin, ...pasted } = facts;
    expect(await (await setUp(pasted)).ask()).toMatchObject({ kind: "own-certificate" });
  });
});
