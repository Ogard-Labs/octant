import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectRole } from "@octant/contracts/octant-connect";
import type {
  ConnectCircleEntry,
  ConnectCircleMember,
  ConnectJoin,
  ConnectJoinAnswer,
} from "@octant/contracts/octant-connect-circle";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { decodeStableHostId, type StableHostId } from "@octant/contracts/remote-access";
import {
  type ConnectCircle,
  type ConnectCircleCrypto,
  connectCircleEntryText,
  connectCircleLastText,
  connectComputerClaimText,
  connectJoinAnswerText,
  connectJoinCommitmentText,
  nextConnectCircleEntry,
  readConnectCircle,
} from "@octant/domain/octant-connect-circle";
import { Circles } from "./circles.ts";
import { registration, signText, testKey, type TestKey } from "./connect.test-support.ts";
import { keyFingerprint, sha256Hex, signatureHolds } from "./keys.ts";
import { ConnectStore, type StoredEntry } from "./store.ts";

const ME = "me@example.com";
const NONCE = "n".repeat(43);
let now = Date.parse("2026-12-22T08:00:00.000Z");
let folder = "";
let store: ConnectStore | undefined;
let told: string[] = [];
/** The entries that signed in with a passkey or the server's code a short while ago. */
let proven: ReadonlySet<string> = new Set();
let mailed: string[] = [];

afterEach(() => {
  store?.close();
  rmSync(folder, { recursive: true, force: true });
  told = [];
  proven = new Set();
  mailed = [];
});

function circles(): Circles {
  folder = mkdtempSync(join(tmpdir(), "octant-circles-"));
  store = new ConnectStore(folder, () => now);
  store.addAddress(ME);
  store.addAddress("other@example.com");
  return new Circles({
    store,
    clock: () => now,
    changed: (account) => told.push(account),
    proves: (entryId) => proven.has(entryId),
    passkeysRemoved: (email) => mailed.push(email),
  });
}

interface Party {
  readonly entry: StoredEntry;
  /** What it signs the circle with. */
  readonly key: TestKey;
  readonly member: ConnectCircleMember;
}

/** The entry as a request would find it now. */
function current({ entry: asking }: Party): StoredEntry {
  const found = store?.entry(asking.entryId);
  if (found === undefined) throw new Error("Signed out.");
  return found;
}

let hosts = 0;
function party(role: ConnectRole, email = ME): Party {
  if (store === undefined) throw new Error("No store.");
  const connectKey = testKey();
  const signedIn = store.signIn({
    email,
    registration: registration(connectKey, role, role),
    by: "email",
  });
  if (signedIn === undefined) throw new Error("Not signed in.");
  if (role === "device") {
    return {
      entry: signedIn,
      key: connectKey,
      member: { role: "device", publicKey: connectKey.spki },
    };
  }
  const key = testKey();
  hosts += 1;
  const hostId = decodeStableHostId(`11111111-1111-4111-8111-${String(hosts).padStart(12, "0")}`);
  const member = { role: "computer", publicKey: key.spki, hostId } as const;
  store.proveComputer(signedIn, { hostId, identityFingerprint: key.fingerprint });
  return { entry: current({ entry: signedIn, key, member }), key, member };
}

function hostOf({ member }: Party): StableHostId {
  if (member.role !== "computer") throw new Error("Not a computer.");
  return member.hostId;
}

const at = () => decodeUtcTimestamp(new Date(now).toISOString());

const CRYPTO: ConnectCircleCrypto = {
  digest: (input) => ("text" in input ? sha256Hex(input.text) : keyFingerprint(input.key)),
  holds: signatureHolds,
};

async function read(): Promise<ConnectCircle | undefined> {
  const accountId = told.at(-1) ?? "";
  return readConnectCircle(store?.circle(accountId) ?? [], CRYPTO);
}

function entry(
  circle: ConnectCircle | undefined,
  signer: Party,
  change: Parameters<typeof nextConnectCircleEntry>[0]["change"],
): ConnectCircleEntry {
  const next = nextConnectCircleEntry({ circle, by: signer.key.fingerprint, change, at: at() });
  return {
    ...next,
    signature: signText(signer.key, connectCircleEntryText(next)),
  } as ConnectCircleEntry;
}

function claim(asking: StoredEntry, by: TestKey, member: ConnectCircleMember) {
  if (member.role !== "computer") throw new Error("Not a computer.");
  const text = connectComputerClaimText({ connectKeyFingerprint: asking.keyFingerprint, member });
  return { member, signature: signText(by, text) };
}

/** Puts a list with this computer alone in place of whatever is there. */
const startOver = (service: Circles, computer: Party) => {
  const first = entry(undefined, computer, { kind: "start", member: computer.member });
  return service.write(computer.entry, { after: 0, entries: [first], startOver: true });
};

async function begin(service: Circles, computer: Party): Promise<ConnectCircle> {
  expect(await startOver(service, computer)).toBeUndefined();
  const circle = await read();
  if (circle === undefined) throw new Error("It did not start.");
  return circle;
}

/** Adds one entry to the end of the list, as a computer or an app that leaves does. */
async function add(
  service: Circles,
  circle: ConnectCircle,
  signer: Party,
  change: Parameters<typeof entry>[2],
): Promise<ConnectCircle> {
  const write = { after: circle.entries.length, entries: [entry(circle, signer, change)] };
  expect(await service.write(signer.entry, write)).toBeUndefined();
  const next = await read();
  if (next === undefined) throw new Error("It does not hold.");
  return next;
}

/** What this sign-in is told of the list. */
const seen = (service: Circles, { entry: asking }: Party) => {
  const state = service.state(asking.entryId);
  if (state === undefined) throw new Error("Signed out.");
  return state;
};

const ask = (service: Circles, { entry: asking, member }: Party) =>
  service.step(asking, {
    kind: "ask",
    member,
    commitment: sha256Hex(connectJoinCommitmentText({ member, nonce: NONCE })),
  });

function answered(circle: ConnectCircle, held: ConnectJoin, by: Party): ConnectJoinAnswer {
  const answer = { by: by.key.fingerprint, random: "r".repeat(43), at: at() };
  const text = connectJoinAnswerText({ circleId: circle.id, join: held, answer });
  return { ...answer, signature: signText(by.key, text) };
}

const only = (service: Circles, asking: Party): ConnectJoin => {
  const [held] = seen(service, asking).joins;
  if (held === undefined) throw new Error("Nobody asks.");
  return held;
};

describe("the circle an account's computers sign", () => {
  test("is started by a computer, added to in order, and takes nothing that does not hold", async () => {
    const service = circles();
    const studio = party("desktop");
    const mini = party("computer");
    const phone = party("device");
    const circle = await begin(service, studio);
    const accept = entry(circle, studio, { kind: "accept", member: mini.member });
    expect(await service.write(phone.entry, { after: 1, entries: [accept] })).toBe("not-allowed");
    expect(await service.write(studio.entry, { after: 1, entries: [accept] })).toBeUndefined();
    // The other computer had not seen that one.
    const late = entry(circle, studio, { kind: "accept", member: phone.member });
    expect(await service.write(studio.entry, { after: 1, entries: [late] })).toBe("circle-changed");
    expect(await service.write(studio.entry, { after: 2, entries: [late] })).toBe("invalid");
    expect((await read())?.members.size).toBe(2);
    expect(told).toHaveLength(2);
  });

  test("starts over only from a computer that is then on it", async () => {
    const service = circles();
    const studio = party("desktop");
    const mini = party("computer");
    const phone = party("device");
    proven = new Set([mini.entry.entryId, phone.entry.entryId]);
    const { id } = await begin(service, studio);
    const foreign = entry(undefined, studio, { kind: "start", member: studio.member });
    const write = { after: 0, entries: [foreign], startOver: true as const };
    expect(await service.write(mini.entry, write)).toBe("invalid");
    expect(await service.write(phone.entry, write)).toBe("not-allowed");
    const own = entry(undefined, mini, { kind: "start", member: mini.member });
    expect(await service.write(mini.entry, { ...write, after: 1, entries: [own] })).toBe("invalid");
    expect((await read())?.id).toBe(id);
  });

  test("starts over while a listed computer is signed in only for whoever showed who they are", async () => {
    const service = circles();
    const studio = party("desktop");
    const mini = party("computer");
    const { id } = await begin(service, studio);
    expect(await startOver(service, mini)).toBe("not-allowed");
    expect((await read())?.id).toBe(id);
    proven = new Set([mini.entry.entryId]);
    expect((await begin(service, mini)).id).not.toBe(id);
  });

  test("starts over as before once no other listed computer has a sign-in left", async () => {
    const service = circles();
    const studio = party("desktop");
    const attic = party("computer");
    const { id } = await add(service, await begin(service, studio), studio, {
      kind: "accept",
      member: attic.member,
    });
    const mini = party("computer");
    store?.signOut(studio.entry.accountId, studio.entry.entryId);
    expect(await startOver(service, mini)).toBe("not-allowed");
    // Of the two on the list, the one that asks does not stand in its own way.
    now += 1;
    expect((await begin(service, attic)).id).not.toBe(id);
    store?.signOut(attic.entry.accountId, attic.entry.entryId);
    await begin(service, mini);
  });

  test("a list nobody's computer is on is replaced only by a sign-in made after it", async () => {
    const service = circles();
    const studio = party("desktop");
    const parked = party("computer");
    const circle = await begin(service, studio);
    now += 60_000;
    await add(service, circle, studio, { kind: "remove", member: studio.key.fingerprint });
    expect(await startOver(service, parked)).toBe("not-allowed");
    now += 60_000;
    await begin(service, party("computer"));
  });

  test("a computer puts back the list it is on, and nobody else's", async () => {
    const service = circles();
    const studio = party("desktop");
    const attic = party("computer");
    const mine = await add(service, await begin(service, studio), studio, {
      kind: "accept",
      member: attic.member,
    });
    const stranger = party("computer");
    proven = new Set([stranger.entry.entryId]);
    const theirs = await begin(service, stranger);
    const write = { after: 0, entries: [...mine.entries], startOver: true as const };
    expect(await service.write(stranger.entry, write)).toBe("invalid");
    expect(await service.write(attic.entry, write)).toBe("not-allowed");
    expect((await read())?.id).toBe(theirs.id);
    proven = new Set([attic.entry.entryId]);
    expect(await service.write(attic.entry, write)).toBeUndefined();
    expect((await read())?.entries).toEqual(mine.entries);
  });

  test("is one account's alone, comes back from a backup and goes with the account", async () => {
    const service = circles();
    const studio = party("desktop");
    const other = party("device", "other@example.com");
    const circle = await begin(service, studio);
    expect(seen(service, other).entries).toEqual([]);
    const file = join(folder, "backup.sqlite");
    store?.backup(file);
    store?.deleteAccount(ME);
    expect(service.state(studio.entry.entryId)).toBeUndefined();
    expect(store?.circle(studio.entry.accountId)).toEqual([]);
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(studio.entry.accountId)).toEqual(circle.entries);
  });
});

describe("who an entry is", () => {
  test("is what its identity key signed for this sign-in, not what it calls itself", async () => {
    const service = circles();
    const studio = party("desktop");
    const circle = await begin(service, studio);
    // Somebody else on the account says it is the same computer.
    const other = party("computer");
    store?.updateEntry(other.entry.entryId, {
      name: "Studio",
      computer: { hostId: hostOf(studio), identityFingerprint: studio.key.fingerprint },
    });
    expect(seen(service, studio).members).toEqual([
      { entryId: studio.entry.entryId as never, key: studio.key.fingerprint },
    ]);
    expect(await ask(service, { ...other, entry: current(other), member: studio.member })).toBe(
      "invalid",
    );
    // Neither its own signature nor one made for another sign-in helps.
    const stolen = claim(studio.entry, studio.key, studio.member);
    expect(service.prove(current(other), stolen)).toBe("invalid");
    expect(service.prove(current(other), claim(current(other), other.key, studio.member))).toBe(
      "invalid",
    );
    const phone = party("device");
    await ask(service, phone);
    const { joinId } = only(service, phone);
    expect(await service.step(current(other), { kind: "decline", joinId })).toBe("not-allowed");
    const theirs = entry(undefined, studio, { kind: "start", member: studio.member });
    const write = { after: 0, entries: [theirs], startOver: true as const };
    expect(await service.write(current(other), write)).toBe("invalid");
    expect((await read())?.id).toBe(circle.id);
  });

  test("moves to a computer's newest sign-in", async () => {
    const service = circles();
    const studio = party("desktop");
    const again = party("desktop");
    expect(
      service.prove(again.entry, claim(again.entry, studio.key, studio.member)),
    ).toBeUndefined();
    expect(seen(service, studio).members).toEqual([
      { entryId: again.entry.entryId as never, key: studio.key.fingerprint },
    ]);
    expect(current(studio).memberKey).toBeUndefined();
    // Naming itself otherwise ends it.
    store?.updateEntry(again.entry.entryId, { name: "Studio", computer: null });
    expect(seen(service, studio).members).toEqual([]);
  });
});

describe("leaving", () => {
  test("a device takes itself out, and nobody else and nothing more", async () => {
    const service = circles();
    const studio = party("desktop");
    const phone = party("device");
    const tablet = party("device");
    let circle = await begin(service, studio);
    for (const { member } of [phone, tablet]) {
      const entries = [entry(circle, studio, { kind: "accept", member })];
      await service.write(studio.entry, { after: circle.entries.length, entries });
      circle = (await read()) ?? circle;
    }
    const itself = entry(circle, phone, { kind: "remove", member: phone.key.fingerprint });
    const other = entry(circle, phone, { kind: "remove", member: tablet.key.fingerprint });
    expect(await service.write(phone.entry, { after: 3, entries: [other] })).toBe("not-allowed");
    expect(await service.write(phone.entry, { after: 3, entries: [] })).toBe("not-allowed");
    expect(await service.write(tablet.entry, { after: 3, entries: [itself] })).toBe("not-allowed");
    const over = { after: 0, entries: [itself], startOver: true as const };
    expect(await service.write(phone.entry, over)).toBe("not-allowed");
    expect(await service.write(phone.entry, { after: 3, entries: [itself] })).toBeUndefined();
    expect([...((await read())?.members.keys() ?? [])]).toEqual([
      studio.key.fingerprint,
      tablet.key.fingerprint,
    ]);
  });

  test("a computer whose sign-in ended reads the list as it was when it was taken out", async () => {
    const service = circles();
    const studio = party("desktop");
    const mini = party("computer");
    const phone = party("device");
    let circle = await begin(service, studio);
    const sign = async (change: Parameters<typeof entry>[2]) => {
      const entries = [entry(circle, studio, change)];
      await service.write(studio.entry, { after: circle.entries.length, entries });
      circle = (await read()) ?? circle;
    };
    await sign({ kind: "accept", member: mini.member });
    const last = (by: Party, options: { readonly at?: number; readonly address?: string } = {}) => {
      const asked = { circleId: circle.id, at: options.at ?? now };
      const text = connectCircleLastText({
        ...asked,
        address: options.address ?? "https://c.test",
      });
      const request = { ...asked, publicKey: by.key.spki, signature: signText(by.key, text) };
      return service.last(request, "https://c.test");
    };
    expect(last(mini)).toEqual({ status: "ok", entries: [...circle.entries] });
    await sign({ kind: "remove", member: mini.key.fingerprint });
    const until = [...circle.entries];
    await sign({ kind: "accept", member: phone.member });
    store?.signOut(mini.entry.accountId, mini.entry.entryId);
    expect(last(mini)).toEqual({ status: "ok", entries: until });
    expect(last(phone)).toEqual({ status: "refused", kind: "not-found" });
    expect(last(party("computer"))).toEqual({ status: "refused", kind: "not-found" });
    expect(last(mini, { at: now - 60 * 60_000 })).toMatchObject({ kind: "clock-differs" });
    expect(last(mini, { address: "https://other.test" })).toMatchObject({ kind: "bad-proof" });
    const file = join(folder, "backup.sqlite");
    store?.backup(file);
    store?.deleteAccount(ME);
    expect(last(mini)).toEqual({ status: "refused", kind: "not-found" });
    expect(store?.restore(file).status).toBe("restored");
    expect(last(mini)).toEqual({ status: "ok", entries: until });
  });

  test("a removed computer cannot go on from the person's list in an account of its own", async () => {
    const service = circles();
    const studio = party("desktop");
    const mini = party("computer");
    const stolen = party("desktop");
    let circle = await begin(service, studio);
    for (const { member } of [mini, stolen]) {
      const entries = [entry(circle, studio, { kind: "accept", member })];
      await service.write(studio.entry, { after: circle.entries.length, entries });
      circle = (await read()) ?? circle;
    }
    const before = circle.entries;
    const removed = entry(circle, studio, { kind: "remove", member: stolen.key.fingerprint });
    await service.write(studio.entry, { after: before.length, entries: [removed] });
    const elsewhere = party("desktop", "other@example.com");
    service.prove(elsewhere.entry, claim(elsewhere.entry, stolen.key, stolen.member));
    const out = entry(circle, stolen, { kind: "remove", member: mini.key.fingerprint });
    const forged = { after: 0, entries: [...before, out] };
    expect(await service.write(current(elsewhere), forged)).toBe("not-allowed");
    expect(seen(service, elsewhere).entries).toEqual([]);
    expect(seen(service, studio).entries).toEqual([...before, removed]);
  });

  test("a computer another one takes off loses the passkeys it added, and nobody else's go", async () => {
    const service = circles();
    const studio = party("desktop");
    const mini = party("desktop");
    const { accountId } = studio.entry;
    const passkeyOf = ({ key }: Party) => {
      const publicKey = testKey();
      store?.addPasskey({
        credentialId: publicKey.fingerprint,
        publicKey: publicKey.spki,
        algorithm: -7,
        backupEligible: true,
        accountId,
        addedOn: "A computer",
        addedBy: key.fingerprint,
      });
    };
    const left = () => store?.passkeys(accountId).map(({ addedBy }) => addedBy);
    const accept = { kind: "accept", member: mini.member } as const;
    let circle = await add(service, await begin(service, studio), studio, accept);
    passkeyOf(studio);
    passkeyOf(mini);
    // It signs itself out, and its person signs in again with what it added.
    const off = { kind: "remove", member: mini.key.fingerprint } as const;
    circle = await add(service, circle, mini, off);
    expect(left()).toEqual([studio.key.fingerprint, mini.key.fingerprint]);
    expect(mailed).toEqual([]);
    circle = await add(service, circle, studio, accept);
    circle = await add(service, circle, studio, off);
    expect(left()).toEqual([studio.key.fingerprint]);
    expect(mailed).toEqual([ME]);
    // Signing out everywhere leaves the way back in.
    circle = await add(service, circle, studio, accept);
    passkeyOf(mini);
    const all = entry(circle, studio, off);
    const without = await readConnectCircle([...circle.entries, all], CRYPTO);
    const last = entry(without, studio, { kind: "remove", member: studio.key.fingerprint });
    const write = { after: circle.entries.length, entries: [all, last] };
    expect(await service.write(studio.entry, write)).toBeUndefined();
    expect(left()).toHaveLength(2);
  });
});

describe("asking to be accepted", () => {
  test("goes one step at a time, and ends once the newcomer is in", async () => {
    const service = circles();
    const studio = party("desktop");
    const phone = party("device");
    const circle = await begin(service, studio);
    expect(await ask(service, phone)).toBeUndefined();
    const held = only(service, phone);
    const { joinId } = held;
    const reveal = { kind: "reveal", joinId, nonce: NONCE } as const;
    // Shown before a computer answered, it could be used to try codes.
    expect(await service.step(phone.entry, reveal)).toBe("circle-changed");
    const answer = answered(circle, held, studio);
    expect(await service.step(phone.entry, { kind: "answer", joinId, answer })).toBe("not-allowed");
    expect(
      await service.step(studio.entry, {
        kind: "answer",
        joinId,
        answer: { ...answer, random: "s".repeat(43) },
      }),
    ).toBe("invalid");
    expect(await service.step(studio.entry, { kind: "answer", joinId, answer })).toBeUndefined();
    expect(await service.step(studio.entry, { kind: "answer", joinId, answer })).toBe(
      "circle-changed",
    );
    expect(await service.step(studio.entry, reveal)).toBe("not-allowed");
    expect(await service.step(phone.entry, { ...reveal, nonce: "m".repeat(43) })).toBe("invalid");
    expect(await service.step(phone.entry, reveal)).toBeUndefined();
    expect(only(service, studio)).toMatchObject({ name: "device", nonce: NONCE, answer });
    const accept = entry(circle, studio, { kind: "accept", member: phone.member });
    expect(await service.write(studio.entry, { after: 1, entries: [accept] })).toBeUndefined();
    const state = seen(service, phone);
    expect(state.joins).toEqual([]);
    expect(state.members).toEqual([
      { entryId: studio.entry.entryId as never, key: studio.key.fingerprint },
      { entryId: phone.entry.entryId as never, key: phone.key.fingerprint },
    ]);
  });

  test("is refused with a key that is not the asker's own, and ends when it is late or declined", async () => {
    const service = circles();
    const studio = party("desktop");
    const phone = party("device");
    await begin(service, studio);
    expect(await ask(service, { ...phone, member: party("device").member })).toBe("invalid");
    expect(await ask(service, { ...phone, member: studio.member })).toBe("invalid");
    await ask(service, phone);
    now += 31 * 60_000;
    expect(seen(service, phone).joins).toEqual([]);
    await ask(service, phone);
    const decline = { kind: "decline", joinId: only(service, phone).joinId } as const;
    expect(await service.step(phone.entry, decline)).toBe("not-allowed");
    expect(await service.step(studio.entry, decline)).toBeUndefined();
    expect(store?.entry(phone.entry.entryId)).toBeUndefined();
    expect(seen(service, studio).joins).toEqual([]);
  });

  test("tells one that waits of its own request alone, and everyone while no list is there", async () => {
    const service = circles();
    const phone = party("device");
    const tablet = party("device");
    await ask(service, phone);
    await ask(service, tablet);
    expect(service.standing(phone.entry)).toBe("no-list");
    expect(seen(service, phone).joins).toHaveLength(2);
    const studio = party("desktop");
    const circle = await begin(service, studio);
    await ask(service, phone);
    await ask(service, tablet);
    expect(service.standing(phone.entry)).toBe("waiting");
    const own = { entryId: phone.entry.entryId as never, key: phone.key.fingerprint };
    const waits = seen(service, phone);
    expect(waits.joins.map(({ entryId }) => entryId)).toEqual([own.entryId]);
    expect(waits.members).toEqual([own]);
    // The list itself is whole: the phone checks all of it once it is in.
    expect(waits.entries).toEqual([...circle.entries]);
    expect(seen(service, studio).joins).toHaveLength(2);
    expect(seen(service, studio).members).toHaveLength(3);
    await add(service, circle, studio, { kind: "accept", member: phone.member });
    expect(service.standing(phone.entry)).toBe("in");
    expect(seen(service, phone).members).toHaveLength(3);
  });
});
