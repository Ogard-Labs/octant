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
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  type ConnectCircle,
  connectCircleEntryText,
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
  const computer = { hostId, identityFingerprint: key.fingerprint };
  store.updateEntry(signedIn.entryId, { name: signedIn.name, computer });
  return {
    entry: { ...signedIn, computer },
    key,
    member: { role: "computer", publicKey: key.spki, hostId },
  };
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
    expect(state.devices).toEqual([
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
