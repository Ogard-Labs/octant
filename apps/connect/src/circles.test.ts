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

afterEach(() => {
  store?.close();
  rmSync(folder, { recursive: true, force: true });
  told = [];
});

function circles(): Circles {
  folder = mkdtempSync(join(tmpdir(), "octant-circles-"));
  store = new ConnectStore(folder, () => now);
  store.addAddress(ME);
  store.addAddress("other@example.com");
  return new Circles({ store, clock: () => now, changed: (account) => told.push(account) });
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

async function read(): Promise<ConnectCircle | undefined> {
  const accountId = told.at(-1) ?? "";
  return readConnectCircle(store?.circle(accountId) ?? [], {
    digest: (input) => ("text" in input ? sha256Hex(input.text) : keyFingerprint(input.key)),
    holds: signatureHolds,
  });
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

async function begin(service: Circles, computer: Party): Promise<ConnectCircle> {
  const first = entry(undefined, computer, { kind: "start", member: computer.member });
  const write = { after: 0, entries: [first], startOver: true as const };
  expect(await service.write(computer.entry, write)).toBeUndefined();
  const circle = await read();
  if (circle === undefined) throw new Error("It did not start.");
  return circle;
}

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

const only = (service: Circles, { entry: asking }: Party): ConnectJoin => {
  const [held] = service.state(asking.accountId).joins;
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

  test("starts over only from the computer that then stands first", async () => {
    const service = circles();
    const studio = party("desktop");
    const mini = party("computer");
    const before = await begin(service, studio);
    const foreign = entry(undefined, studio, { kind: "start", member: studio.member });
    const startOver = { after: 0, entries: [foreign], startOver: true as const };
    expect(await service.write(mini.entry, startOver)).toBe("invalid");
    expect((await begin(service, mini)).id).not.toBe(before.id);
  });

  test("is one account's alone, comes back from a backup and goes with the account", async () => {
    const service = circles();
    const studio = party("desktop");
    const other = party("device", "other@example.com");
    const circle = await begin(service, studio);
    expect(service.state(other.entry.accountId).entries).toEqual([]);
    const file = join(folder, "backup.sqlite");
    store?.backup(file);
    store?.deleteAccount(ME);
    expect(service.state(studio.entry.accountId).entries).toEqual([]);
    expect(store?.restore(file).status).toBe("restored");
    expect(service.state(studio.entry.accountId).entries).toEqual([...circle.entries]);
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
    expect(service.state(studio.entry.accountId).members).toEqual([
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
    const startOver = entry(undefined, studio, { kind: "start", member: studio.member });
    const write = { after: 0, entries: [startOver], startOver: true as const };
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
    expect(service.state(studio.entry.accountId).members).toEqual([
      { entryId: again.entry.entryId as never, key: studio.key.fingerprint },
    ]);
    expect(current(studio).memberKey).toBeUndefined();
    // Naming itself otherwise ends it.
    store?.updateEntry(again.entry.entryId, { name: "Studio", computer: null });
    expect(service.state(studio.entry.accountId).members).toEqual([]);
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

  test("a removed computer cannot have its own list read in place of the person's", async () => {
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
    // Out of the person's list, it goes on from an old copy in an account of its own.
    const removed = entry(circle, studio, { kind: "remove", member: stolen.key.fingerprint });
    await service.write(studio.entry, { after: before.length, entries: [removed] });
    const elsewhere = party("desktop", "other@example.com");
    const claimed = claim(elsewhere.entry, stolen.key, stolen.member);
    expect(service.prove(elsewhere.entry, claimed)).toBeUndefined();
    const own = party("device", "other@example.com");
    const longer = entry(circle, stolen, { kind: "accept", member: own.member });
    const forged = { after: 0, entries: [...before, longer] };
    expect(await service.write(current(elsewhere), forged)).toBeUndefined();
    const out = { kind: "remove", member: mini.key.fingerprint } as const;
    const last = entry(await read(), stolen, out);
    const end = { after: before.length + 1, entries: [last] };
    expect(await service.write(current(elsewhere), end)).toBeUndefined();
    const asked = { circleId: circle.id, at: now };
    const text = connectCircleLastText({ ...asked, address: "https://c.test" });
    const request = { ...asked, publicKey: mini.key.spki, signature: signText(mini.key, text) };
    expect(service.last(request, "https://c.test")).toEqual({
      status: "ok",
      entries: [...before, removed],
    });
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
    const state = service.state(phone.entry.accountId);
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
    expect(service.state(phone.entry.accountId).joins).toEqual([]);
    await ask(service, phone);
    const decline = { kind: "decline", joinId: only(service, phone).joinId } as const;
    expect(await service.step(phone.entry, decline)).toBe("not-allowed");
    expect(await service.step(studio.entry, decline)).toBeUndefined();
    expect(store?.entry(phone.entry.entryId)).toBeUndefined();
    expect(service.state(phone.entry.accountId).joins).toEqual([]);
  });
});
