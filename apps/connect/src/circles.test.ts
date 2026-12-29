import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectRole, ConnectSignInMethod } from "@octant/contracts/octant-connect";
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
  return serviceIn(folder);
}
/** Another server, which knows nobody yet. */
function circlesOnNewServer(): Circles {
  store?.close();
  return serviceIn(join(folder, "new"));
}
function serviceIn(dataDir: string): Circles {
  store = new ConnectStore(dataDir, () => now);
  store.addAddress(ME);
  store.addAddress("other@example.com");
  return new Circles({
    store,
    clock: () => now,
    changed: (account) => told.push(account),
    proves: (entryId) => proven.has(entryId),
    tellWaysIn: (email, what) => mailed.push(`${email}: ${what}`),
    tellStays: (email) => mailed.push(`${email}: stays`),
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
function party(role: ConnectRole, email = ME, by: ConnectSignInMethod = "email"): Party {
  if (store === undefined) throw new Error("No store.");
  const connectKey = testKey();
  const signedIn = store.signIn({
    email,
    registration: registration(connectKey, role, role),
    by,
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

/** Signs in anew, and shows that it is the computer it was. */
function signInAgain(service: Circles, { key, member }: Party, email = ME): Party {
  const { entry: anew } = party("desktop", email);
  expect(service.prove(anew, claim(anew, key, member))).toBeUndefined();
  return { entry: current({ entry: anew, key, member }), key, member };
}

/** Puts up a whole list in place of whatever is there. */
const putUp = (service: Circles, by: Party, entries: ReadonlyArray<ConnectCircleEntry>) =>
  service.write(by.entry, { after: 0, entries: [...entries], startOver: true });

/** Studio, and the two computers it accepted. */
async function three(service: Circles) {
  const [studio, stolen, attic] = [party("desktop"), party("desktop"), party("computer")];
  let list = await begin(service, studio);
  for (const { member } of [stolen, attic]) {
    list = await add(service, list, studio, { kind: "accept", member });
  }
  return { studio, stolen, attic, list };
}

/** Takes everyone off the list, whoever does it last, and ends every sign-in. */
async function signOutEverywhere(service: Circles, list: ConnectCircle, by: Party) {
  const others = [...list.members.keys()].filter((key) => key !== by.key.fingerprint);
  let ended = list;
  for (const member of [...others, by.key.fingerprint]) {
    ended = await add(service, ended, by, { kind: "remove", member });
  }
  store?.signOutAccount(by.entry);
  now += 60_000;
  return ended;
}

/** Keeps a passkey that this one added. */
function addPasskey({ entry: { accountId }, key }: Party): string {
  const { fingerprint, spki } = testKey();
  store?.addPasskey({
    credentialId: fingerprint,
    publicKey: spki,
    algorithm: -7,
    backupEligible: true,
    accountId,
    addedOn: "A computer",
    addedBy: key.fingerprint,
  });
  return fingerprint;
}

let backups = 0;
function backup(): string {
  backups += 1;
  const file = join(folder, `backup-${String(backups)}.sqlite`);
  store?.backup(file);
  return file;
}

/** What a computer whose sign-in ended is told of a list it was on. */
function lastOf(
  service: Circles,
  circleId: string,
  by: Party,
  options: { readonly at?: number; readonly address?: string } = {},
) {
  const asked = { circleId, at: options.at ?? now };
  const text = connectCircleLastText({ ...asked, address: options.address ?? "https://c.test" });
  const request = { ...asked, publicKey: by.key.spki, signature: signText(by.key, text) };
  return service.last(request, "https://c.test");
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
    const attic = party("computer");
    const foreign = entry(undefined, attic, { kind: "start", member: attic.member });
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
    // There is nothing it could show that would make this one its own.
    expect(await putUp(service, stranger, mine.entries)).toBe("not-found");
    expect(await putUp(service, attic, mine.entries)).toBe("not-allowed");
    expect((await read())?.id).toBe(theirs.id);
    proven = new Set([attic.entry.entryId]);
    expect(await putUp(service, attic, mine.entries)).toBeUndefined();
    expect((await read())?.entries).toEqual(mine.entries);
  });

  test("is one account's alone, comes back from a backup and goes with the account", async () => {
    const service = circles();
    const studio = party("desktop");
    const other = party("device", "other@example.com");
    const circle = await begin(service, studio);
    expect(seen(service, other).entries).toEqual([]);
    const file = backup();
    store?.deleteAccount(ME);
    expect(service.state(studio.entry.entryId)).toBeUndefined();
    expect(store?.circle(studio.entry.accountId)).toEqual([]);
    // Where it was deleted it does not come back.
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(studio.entry.accountId)).toEqual([]);
    circlesOnNewServer();
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(studio.entry.accountId)).toEqual(circle.entries);
  });
});

describe("a list another one took the place of", () => {
  test("is not taken again once everyone was signed out of it, however it is asked", async () => {
    const service = circles();
    const { list, stolen, studio } = await three(service);
    const theirs = party("computer");
    await signOutEverywhere(service, list, studio);
    const thief = signInAgain(service, stolen);
    // Its key was good for one more entry where the list still had it.
    const accept = entry(list, stolen, { kind: "accept", member: theirs.member });
    const longer = [...list.entries, accept];
    expect(await putUp(service, thief, longer)).toBe("not-found");
    const own = await begin(service, thief);
    expect(await putUp(service, thief, longer)).toBe("not-found");
    proven = new Set([thief.entry.entryId]);
    expect(await putUp(service, thief, longer)).toBe("not-found");
    expect(await putUp(service, thief, list.entries)).toBe("not-found");
    expect((await read())?.id).toBe(own.id);
  });

  test("is not taken into another account", async () => {
    const service = circles();
    const { list, stolen, studio } = await three(service);
    await signOutEverywhere(service, list, studio);
    await begin(service, signInAgain(service, studio));
    const elsewhere = signInAgain(service, stolen, "other@example.com");
    proven = new Set([elsewhere.entry.entryId]);
    const out = entry(list, stolen, { kind: "remove", member: studio.key.fingerprint });
    const longer = [...list.entries, out];
    expect(await putUp(service, elsewhere, longer)).toBe("not-allowed");
    expect(await service.write(elsewhere.entry, { after: 0, entries: longer })).toBe("not-allowed");
    expect(store?.circle(elsewhere.entry.accountId)).toEqual([]);
  });

  test("still tells a computer that was away how it ended", async () => {
    const service = circles();
    const { attic, list, stolen, studio } = await three(service);
    const ended = await signOutEverywhere(service, list, studio);
    const until = ended.entries.findIndex(
      (each) => each.kind === "remove" && each.member === attic.key.fingerprint,
    );
    // The first to sign in again begins another before that one is back.
    const again = await begin(service, signInAgain(service, studio));
    const told = { status: "ok", entries: ended.entries.slice(0, until + 1) } as const;
    expect(lastOf(service, list.id, attic)).toEqual(told);
    expect(lastOf(service, list.id, party("computer"))).toMatchObject({ kind: "not-found" });
    // The same after a backup, also on this server with one from before these were kept.
    const file = backup();
    const older = new Database(file);
    const outcomes = [];
    for (const drop of [false, true]) {
      if (drop) older.exec("DROP TABLE past_circles");
      expect(store?.restore(file).status).toBe("restored");
      expect(store?.circle(studio.entry.accountId)).toEqual(again.entries);
      expect(lastOf(service, list.id, attic)).toEqual(told);
      outcomes.push(await putUp(service, signInAgain(service, stolen), list.entries));
    }
    older.close();
    expect(outcomes).toEqual(["not-found", "not-found"]);
    store?.deleteAccount(ME);
    expect(store?.circleNamed(again.id)).toBeUndefined();
  });

  test("is put back as it last stood, so nobody who was taken off comes back", async () => {
    const service = circles();
    const { attic, list, stolen, studio } = await three(service);
    const off = { kind: "remove", member: stolen.key.fingerprint } as const;
    const latest = await add(service, list, studio, off);
    const stranger = party("desktop");
    proven = new Set([stranger.entry.entryId]);
    await begin(service, stranger);
    proven = new Set([attic.entry.entryId, stolen.entry.entryId]);
    expect(await putUp(service, stolen, list.entries)).toBe("not-found");
    // Nor by a copy from before that, longer by a computer of its own.
    const own = entry(list, stolen, { kind: "accept", member: stranger.member });
    expect(await putUp(service, stolen, [...list.entries, own])).toBe("not-found");
    // This one was away when the other was taken off.
    expect(await putUp(service, attic, list.entries)).toBeUndefined();
    expect((await read())?.entries).toEqual(latest.entries);
    // Two that part ways take the person, also when no other computer is signed in.
    for (const { entry: each } of [studio, stranger]) {
      store?.signOut(each.accountId, each.entryId);
    }
    proven = new Set();
    await begin(service, attic);
    const accept = entry(list, attic, { kind: "accept", member: stranger.member });
    const fork = [...list.entries, accept];
    expect(await putUp(service, attic, fork)).toBe("not-allowed");
    proven = new Set([attic.entry.entryId]);
    expect(await putUp(service, attic, fork)).toBeUndefined();
    expect((await read())?.entries).toEqual(fork);
  });

  test("takes the person to put back, also when nobody is left on the other", async () => {
    const service = circles();
    const { list, stolen, studio } = await three(service);
    proven = new Set([studio.entry.entryId]);
    now += 1000;
    await begin(service, studio);
    store?.signOutAddress(ME);
    now += 60_000;
    const thief = signInAgain(service, stolen);
    const longer = [
      ...list.entries,
      entry(list, stolen, { kind: "accept", member: party("computer").member }),
    ];
    expect(await putUp(service, thief, longer)).toBe("not-allowed");
    expect(await putUp(service, thief, list.entries)).toBe("not-allowed");
    // Whoever has the mail may still begin another one then.
    await begin(service, thief);
  });

  test("ends for good only when everyone is signed out on a computer that was on it", async () => {
    const service = circles();
    const { attic, list, studio } = await three(service);
    const stranger = party("desktop");
    proven = new Set([stranger.entry.entryId]);
    const theirs = await begin(service, stranger);
    const putBack = async () => {
      const again = signInAgain(service, attic);
      proven = new Set([again.entry.entryId]);
      return await putUp(service, again, list.entries);
    };
    // Connect's own page signs in as a device.
    store?.signOutAccount(party("device").entry);
    expect(store?.entries(stranger.entry.accountId)).toEqual([]);
    expect(await putBack()).toBeUndefined();
    const back = signInAgain(service, stranger);
    proven = new Set([back.entry.entryId]);
    expect(await putUp(service, back, theirs.entries)).toBeUndefined();
    await signOutEverywhere(service, theirs, back);
    expect(await putBack()).toBeUndefined();

    const again = signInAgain(service, studio);
    proven = new Set([again.entry.entryId]);
    now += 1;
    await signOutEverywhere(service, await begin(service, again), again);
    expect(await putBack()).toBe("not-found");
    await begin(service, signInAgain(service, attic));
  });

  test("takes with it, once put back, what was added to sign in with meanwhile", async () => {
    const service = circles();
    const { attic, list, studio } = await three(service);
    const { accountId } = studio.entry;
    const link = (subject: string) =>
      store?.linkProvider(accountId, { issuer: "https://id.test", subject, name: "Example ID" });
    const before = addPasskey(studio);
    link("person");
    const ways = () => [
      store?.passkeys(accountId).map(({ credentialId }) => credentialId),
      store?.providerLinks(accountId).length,
    ];
    now += 1000;
    const stranger = party("desktop");
    proven = new Set([stranger.entry.entryId, attic.entry.entryId]);
    const theirs = await begin(service, stranger);
    const added = [addPasskey(stranger), addPasskey(stranger)];
    link("stranger");
    await add(service, theirs, stranger, { kind: "accept", member: party("device").member });
    expect(ways()).toEqual([[before, ...added], 2]);
    expect(mailed).toEqual([]);
    expect(await putUp(service, attic, list.entries)).toBeUndefined();
    expect(ways()).toEqual([[before], 1]);
    expect(mailed).toEqual([`${ME}: passkey-removed`, `${ME}: provider-unlinked`]);
  });
});

describe("a new list", () => {
  const DAY = 24 * 60 * 60 * 1000;

  test("is begun ten times a day, and ten more by whoever proved to be the person", async () => {
    const service = circles();
    const studio = party("desktop");
    const beginAgain = () => {
      now += 1000;
      return startOver(service, studio);
    };
    const first = await begin(service, studio);
    for (let begun = 1; begun < 10; begun += 1) expect(await beginAgain()).toBeUndefined();
    expect(await beginAgain()).toBe("too-many");
    // Another account has its own ten.
    await begin(service, party("desktop", "other@example.com"));
    proven = new Set([studio.entry.entryId]);
    for (let begun = 0; begun < 10; begun += 1) expect(await beginAgain()).toBeUndefined();
    expect(await beginAgain()).toBe("too-many");
    // One the service has had is no new one.
    expect(await putUp(service, studio, first.entries)).toBeUndefined();
    // Somebody with a passkey cannot use up the way back that takes the server itself.
    const byServer = party("desktop", ME, "server");
    now += 1000;
    expect(await startOver(service, byServer)).toBe("not-allowed");
    proven = new Set([byServer.entry.entryId]);
    for (let begun = 0; begun < 11; begun += 1) {
      now += 1000;
      expect(await startOver(service, byServer)).toBeUndefined();
    }
    store?.signOut(byServer.entry.accountId, byServer.entry.entryId);
    proven = new Set();
    now += DAY;
    expect(await beginAgain()).toBeUndefined();
  });

  test("that is refused for another reason uses none of them up", async () => {
    const service = circles();
    const [studio, mini] = [party("desktop"), party("desktop")];
    const { id } = await begin(service, studio);
    for (let tried = 0; tried < 10; tried += 1) {
      now += 1000;
      expect(await startOver(service, mini)).toBe("not-allowed");
    }
    store?.signOut(studio.entry.accountId, studio.entry.entryId);
    expect((await begin(service, mini)).id).not.toBe(id);
  });
});

describe("a restored backup", () => {
  test("changes no list there is, so none that ended comes back, nor a key that was on it", async () => {
    const service = circles();
    const { attic, list, stolen, studio } = await three(service);
    const theirs = party("computer");
    const file = backup();
    const ended = await signOutEverywhere(service, list, studio);
    const replacedAt = now;
    const again = await begin(service, signInAgain(service, studio));
    now += 1000;
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(studio.entry.accountId)).toEqual(again.entries);
    expect(store?.circleNamed(list.id)).toMatchObject({ entries: ended.entries, replacedAt });
    const thief = signInAgain(service, stolen);
    proven = new Set([thief.entry.entryId]);
    const accept = entry(list, stolen, { kind: "accept", member: theirs.member });
    expect(await service.write(thief.entry, { after: 3, entries: [accept] })).toBe(
      "circle-changed",
    );
    expect(await putUp(service, thief, [...list.entries, accept])).toBe("not-found");
    const last = lastOf(service, list.id, attic);
    expect(last.status === "ok" && last.entries.length > list.entries.length).toBe(true);
  });

  test("leaves everyone signed out who was, also of an earlier list", async () => {
    const service = circles();
    const { list, stolen, studio } = await three(service);
    const file = backup();
    proven = new Set([studio.entry.entryId]);
    now += 1000;
    const other = await signOutEverywhere(service, await begin(service, studio), studio);
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(studio.entry.accountId)).toEqual(other.entries);
    expect(store?.circleNamed(list.id)).toMatchObject({ entries: list.entries, closed: true });
    const thief = signInAgain(service, stolen);
    proven = new Set([thief.entry.entryId]);
    expect(await putUp(service, thief, list.entries)).toBe("not-found");
    await begin(service, thief);
  });

  test("leaves the list that was put back since where it is, and the other one behind it", async () => {
    const service = circles();
    const { attic, list, stolen, studio } = await three(service);
    const stranger = party("desktop");
    proven = new Set([stranger.entry.entryId, attic.entry.entryId]);
    const theirs = await begin(service, stranger);
    const file = backup();
    now += 1000;
    await putUp(service, attic, list.entries);
    const replacedAt = now;
    const off = { kind: "remove", member: stolen.key.fingerprint } as const;
    const latest = await add(service, list, studio, off);
    now += 1000;
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(studio.entry.accountId)).toEqual(latest.entries);
    expect(store?.circleNamed(theirs.id)).toMatchObject({ closed: false, replacedAt });
  });

  test("stands where the server has none, and the longer copy counts where it has", async () => {
    const { list, stolen, studio } = await three(circles());
    const file = backup();
    const { accountId } = studio.entry;
    const service = circlesOnNewServer();
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(accountId)).toEqual(list.entries);
    const [before, back] = [backup(), signInAgain(service, studio)];
    const off = { kind: "remove", member: stolen.key.fingerprint } as const;
    const latest = await add(service, list, back, off);
    const after = backup();
    for (const each of [before, after]) {
      expect(store?.restore(each).status).toBe("restored");
      expect(store?.circle(accountId)).toEqual(latest.entries);
    }
    // One taken before is put back on another server, and then the one from after.
    const elsewhere = new ConnectStore(join(folder, "elsewhere"), () => now);
    for (const [each, entries] of [
      [before, list.entries],
      [after, latest.entries],
    ] as const) {
      expect(elsewhere.restore(each).status).toBe("restored");
      expect(elsewhere.circle(accountId)).toEqual(entries);
    }
    elsewhere.close();
  });

  test("keeps the copy there is where two part ways, and takes no list of another account's", async () => {
    const service = circles();
    const { attic, list, stolen, studio } = await three(service);
    const other = party("desktop", "other@example.com");
    const off = { kind: "remove", member: stolen.key.fingerprint } as const;
    const latest = await add(service, list, studio, off);
    const file = backup();
    now += 1000;
    proven = new Set([attic.entry.entryId]);
    await begin(service, attic);
    const fork = [...list.entries, entry(list, attic, { kind: "accept", member: other.member })];
    expect(await putUp(service, attic, fork)).toBeUndefined();
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(studio.entry.accountId)).toEqual(fork);

    // Where nobody has it, a computer that was on it may put it up in another account.
    const anew = circlesOnNewServer();
    const moved = signInAgain(anew, attic, "other@example.com");
    expect(await putUp(anew, moved, latest.entries)).toBeUndefined();
    await add(anew, latest, moved, { kind: "accept", member: other.member });
    store?.addAddress("later@example.com");
    const later = party("desktop", "later@example.com");
    const theirs = await signOutEverywhere(anew, await begin(anew, later), later);
    expect(store?.restore(file).status).toBe("restored");
    expect(store?.circle(studio.entry.accountId)).toEqual(latest.entries);
    expect(store?.circle(moved.entry.accountId)).toEqual([]);
    // Nor is anything kept for an account the backup does not have.
    expect(store?.circleNamed(theirs.id)).toBeUndefined();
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
    const last = (by: Party, options?: Parameters<typeof lastOf>[3]) =>
      lastOf(service, circle.id, by, options);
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
    const file = backup();
    store?.deleteAccount(ME);
    expect(last(mini)).toEqual({ status: "refused", kind: "not-found" });
    const anew = circlesOnNewServer();
    expect(store?.restore(file).status).toBe("restored");
    expect(lastOf(anew, circle.id, mini)).toEqual({ status: "ok", entries: until });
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
    const left = () => store?.passkeys(accountId).map(({ addedBy }) => addedBy);
    const accept = { kind: "accept", member: mini.member } as const;
    let circle = await add(service, await begin(service, studio), studio, accept);
    addPasskey(studio);
    addPasskey(mini);
    // It signs itself out, and its person signs in again with what it added.
    const off = { kind: "remove", member: mini.key.fingerprint } as const;
    circle = await add(service, circle, mini, off);
    expect(left()).toEqual([studio.key.fingerprint, mini.key.fingerprint]);
    expect(mailed).toEqual([]);
    circle = await add(service, circle, studio, accept);
    circle = await add(service, circle, studio, off);
    expect(left()).toEqual([studio.key.fingerprint]);
    expect(mailed).toEqual([`${ME}: passkey-removed`]);
    // Signing out everywhere leaves the way back in.
    circle = await add(service, circle, studio, accept);
    addPasskey(mini);
    const all = entry(circle, studio, off);
    const without = await readConnectCircle([...circle.entries, all], CRYPTO);
    const last = entry(without, studio, { kind: "remove", member: studio.key.fingerprint });
    const write = { after: circle.entries.length, entries: [all, last] };
    expect(await service.write(studio.entry, write)).toBeUndefined();
    expect(left()).toHaveLength(2);
  });

  test("an account stays when another one takes off what had ordered it to go", async () => {
    const service = circles();
    const [studio, phone, spare] = [party("desktop"), party("device"), party("device")];
    const { accountId } = studio.entry;
    const isGoing = () => store?.departures.order(accountId) !== undefined;
    let circle = await begin(service, studio);
    for (const { member } of [phone, spare]) {
      circle = await add(service, circle, studio, { kind: "accept", member });
    }
    const off = ({ key }: Party) => ({ kind: "remove", member: key.fingerprint }) as const;
    store?.departures.setOrder(accountId, phone.key.fingerprint);
    // Another one's end says nothing about it, and neither does its own.
    circle = await add(service, circle, studio, off(spare));
    circle = await add(service, circle, phone, off(phone));
    expect([isGoing(), mailed]).toEqual([true, []]);
    circle = await add(service, circle, studio, { kind: "accept", member: phone.member });
    circle = await add(service, circle, studio, off(phone));
    expect([isGoing(), mailed]).toEqual([false, [`${ME}: stays`]]);
    // Whoever signs out everywhere may well mean both.
    circle = await add(service, circle, studio, { kind: "accept", member: phone.member });
    store?.departures.setOrder(accountId, phone.key.fingerprint);
    const first = entry(circle, studio, off(phone));
    const without = await readConnectCircle([...circle.entries, first], CRYPTO);
    const write = {
      after: circle.entries.length,
      entries: [first, entry(without, studio, off(studio))],
    };
    expect(await service.write(studio.entry, write)).toBeUndefined();
    expect(isGoing()).toBe(true);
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
    expect(only(service, studio)).toMatchObject({
      name: "iPhone or iPad",
      nonce: NONCE,
      answer,
    });
    const accept = entry(circle, studio, { kind: "accept", member: phone.member });
    expect(await service.write(studio.entry, { after: 1, entries: [accept] })).toBeUndefined();
    const state = seen(service, phone);
    expect(state.joins).toEqual([]);
    expect(state.members).toEqual([
      { entryId: studio.entry.entryId as never, key: studio.key.fingerprint },
      { entryId: phone.entry.entryId as never, key: phone.key.fingerprint },
    ]);
  });

  test("names whoever asks by what it is, whatever it calls itself", async () => {
    const service = circles();
    const studio = party("desktop");
    const phone = party("device");
    await begin(service, studio);
    for (const name of ["Ada's iPhone 17", "iPhone, code 582 779"]) {
      store?.updateEntry(phone.entry.entryId, { name, computer: null });
      await ask(service, { ...phone, entry: current(phone) });
      expect(only(service, studio).name).toBe("iPhone or iPad" as never);
    }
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
