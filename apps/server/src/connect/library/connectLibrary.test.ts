// A whole library with real keys: signed lists, signed statements, sealed
// rings and locked files, kept by a service that has nothing but the bytes.
// Which files count is tried in every order in the domain's own tests.

import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decodeConnectLibraryLockedText,
  type ConnectLibraryListPoint,
  type ConnectLibraryLockedText,
  type ConnectLibraryStatement,
  type ConnectLibraryStoredKeyFile,
} from "@octant/contracts/connect-library";
import type { UtcTimestamp } from "@octant/contracts/events";
import type {
  ConnectCircleEntry,
  ConnectCircleMember,
} from "@octant/contracts/octant-connect-circle";
import { LIBRARY_FIRST, libraryStatementText } from "@octant/domain/connect-library-forms";
import { libraryByCode } from "@octant/domain/connect-library-recovery";
import {
  libraryExtentOf,
  libraryListOf,
  libraryRowOf,
  type LibraryExtent,
  type LibraryFile,
  type LibraryList,
  type LibraryRow,
} from "@octant/domain/connect-library-rows";
import {
  libraryStanding,
  type LibraryHeld,
  type LibraryStanding,
} from "@octant/domain/connect-library-standing";
import {
  libraryEndsOf,
  libraryLockKeysNamed,
  libraryMustWaitFor,
  planLibraryKeyFile,
} from "@octant/domain/connect-library-writing";
import {
  connectCircleEntryText,
  nextConnectCircleEntry,
  readConnectCircle,
  type ConnectCircle,
} from "@octant/domain/octant-connect-circle";
import { publicKeyFingerprint, verifySignature } from "../../hub/hubCrypto";
import {
  libraryNoteOf,
  lockLibraryFile,
  libraryLockKeyOf,
  openLibraryFile,
  readLibraryKeyFile,
  writeLibraryKeyFile,
} from "./connectLibraryFiles";
import {
  libraryCodeKeys,
  libraryDigestOf,
  makeLibraryCode,
  makeLibraryLockKey,
  makeLibraryRowKeys,
  openLibraryRing,
  type LibraryCodeKeys,
  type LibraryLockKey,
} from "./connectLibraryKeys";
import { exampleEntry, exampleHostSignature } from "./connectLibraryVectors.test-support";

const NOW = "2026-12-27T10:00:00.000Z" as UtcTimestamp;

/** What the service has: signed entries, and bytes at a place. */
class Kept {
  readonly lists: ConnectCircleEntry[][] = [];
  readonly rows = new Map<string, Map<number, ConnectLibraryStoredKeyFile | Buffer>>();

  put(row: string, number: number, file: ConnectLibraryStoredKeyFile | Buffer): void {
    this.rows.set(row, (this.rows.get(row) ?? new Map()).set(number, file));
  }
  async read(): Promise<ReadonlyArray<ConnectCircle>> {
    const read = await Promise.all(
      this.lists.map((entries) =>
        readConnectCircle(entries, {
          digest: (input) =>
            "text" in input ? libraryDigestOf(input.text) : publicKeyFingerprint(input.key),
          holds: verifySignature,
        }),
      ),
    );
    return read.map((circle) => {
      if (circle === undefined) throw new Error("A list does not hold.");
      return circle;
    });
  }
  /** Everything it could be searched for, as one text. */
  searched(): string {
    return JSON.stringify(
      [...this.rows.values()].flatMap((row) =>
        [...row.values()].map((file) =>
          Buffer.isBuffer(file) ? file.toString("latin1") : JSON.stringify(file),
        ),
      ),
    );
  }
}

class Host {
  readonly #kept: Kept;
  readonly #hostKey: KeyObject;
  readonly publicKey: string;
  readonly member: string;
  readonly #keys = makeLibraryRowKeys();
  readonly #lockKeys = new Map<string, LibraryLockKey>();
  #lockKey: LibraryLockKey | undefined;
  /** What its newest key file hands on. */
  #ring: ReadonlySet<string> = new Set();
  #statement: ConnectLibraryStatement | undefined;
  readonly knows = new Set<string>();
  own = "";
  #at = 0;
  #before: LibraryStanding | undefined;
  readonly texts = new Map<string, ConnectLibraryLockedText>();

  constructor(kept: Kept) {
    this.#kept = kept;
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.#hostKey = privateKey;
    this.publicKey = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
    this.member = publicKeyFingerprint(this.publicKey);
  }
  get row(): string {
    return this.#keys.row;
  }

  // The signed list.

  async #sign(
    entries: ConnectCircleEntry[],
    change:
      | { readonly kind: "start" | "accept"; readonly member: ConnectCircleMember }
      | { readonly kind: "remove"; readonly member: string },
  ): Promise<string> {
    const circle = (await this.#kept.read())[this.#kept.lists.indexOf(entries)];
    const next = nextConnectCircleEntry({
      circle: entries.length === 0 ? undefined : circle,
      by: this.member,
      change,
      at: NOW,
    });
    const text = connectCircleEntryText(next);
    const signature = exampleHostSignature(this.#hostKey, text);
    entries.push({ ...next, signature } as ConnectCircleEntry);
    return libraryDigestOf(text);
  }
  #asMember(): ConnectCircleMember {
    return {
      role: "computer",
      publicKey: this.publicKey,
      hostId: "local",
    } as unknown as ConnectCircleMember;
  }
  async startList(): Promise<void> {
    const entries: ConnectCircleEntry[] = [];
    this.#at = this.#kept.lists.length;
    this.own = await this.#sign(entries, { kind: "start", member: this.#asMember() });
    this.#kept.lists.push(entries);
  }
  /** With eight digits, so the two know each other. */
  async accept(other: Host): Promise<void> {
    const entries = this.#kept.lists[this.#at] ?? [];
    other.#at = this.#at;
    other.own = await this.#sign(entries, { kind: "accept", member: other.#asMember() });
    this.knows.add(other.own);
    other.knows.add(this.own);
  }

  // Reading.

  async #lists(): Promise<ReadonlyArray<LibraryList>> {
    return (await this.#kept.read()).map((circle) => libraryListOf(circle, publicKeyFingerprint));
  }
  #rows(lists: ReadonlyArray<LibraryList>): ReadonlyArray<LibraryRow> {
    const identityOf = (entry: string) =>
      lists.flatMap(({ computers }) => computers.get(entry)?.publicKey ?? [])[0];
    return [...this.#kept.rows].flatMap(([row, stored]) => {
      const files = new Map<number, LibraryFile>();
      const shut = new Map<number, "no-key" | "broken">();
      const locks = new Set<string>();
      let writingKey = "";
      for (const [number, file] of [...stored].sort(([one], [other]) => one - other)) {
        if (Buffer.isBuffer(file)) {
          locks.add(libraryLockKeyOf(file) ?? "");
          const read = openLibraryFile(
            file,
            { row, number },
            { lockKeys: this.#lockKeys, writingKey },
          );
          if (read.kind === "shut") shut.set(number, read.why);
          else {
            files.set(number, read.file);
            this.texts.set(read.file.digest, read.text);
          }
          continue;
        }
        const read = readLibraryKeyFile(file, { row, number }, identityOf);
        if (read.kind !== "good") {
          shut.set(number, "broken");
          continue;
        }
        writingKey = read.keys.statement.writingKey;
        files.set(number, read.file);
      }
      return libraryRowOf({ row, lists, files, shut, locks }) ?? [];
    });
  }
  #takeKeys(
    held: ReadonlyArray<LibraryRow>,
    { rows }: LibraryStanding,
    code?: LibraryCodeKeys,
  ): boolean {
    const had = this.#lockKeys.size;
    const { receives } = this.#keys;
    const named = libraryLockKeysNamed(held);
    for (const { counts } of rows.values()) {
      for (const { holds } of counts) {
        if (holds.kind !== "keys") continue;
        const reader = code === undefined ? { entry: this.own, statement: 1, receives } : { code };
        for (const key of openLibraryRing(holds.keys, reader)) {
          if (named.has(key.id)) this.#lockKeys.set(key.id, key);
        }
      }
    }
    return this.#lockKeys.size > had;
  }
  async held(): Promise<LibraryHeld> {
    const lists = await this.#lists();
    const list = lists[this.#at];
    if (list === undefined) throw new Error("It is on no list.");
    return {
      list,
      earlier: lists.filter((each) => each !== list),
      own: this.own,
      knows: this.knows,
      rows: this.#rows(lists),
      read: new Map(),
    };
  }
  async stand(): Promise<{ readonly held: LibraryHeld; readonly standing: LibraryStanding }> {
    for (;;) {
      const held = await this.held();
      const standing = libraryStanding(held);
      if (!this.#takeKeys(held.rows, standing)) return { held, standing };
    }
  }
  /** The projects that the artifacts it can read are from, which stand for what is in them. */
  async reads(): Promise<ReadonlyArray<string>> {
    const { standing } = await this.stand();
    return [...standing.rows.values()]
      .flatMap(({ counts }) => counts.flatMap(({ digest }) => this.texts.get(digest) ?? []))
      .flatMap((text) => ("entry" in text ? [text.entry.artifact.projectName] : []))
      .sort();
  }

  // Writing.

  #place(held: LibraryHeld) {
    const files = [...(held.rows.find(({ row }) => row === this.row)?.files.values() ?? [])];
    const last = files.at(-1);
    return {
      row: this.row,
      number: (last?.number ?? 0) + 1,
      previous: last?.digest ?? LIBRARY_FIRST,
      previousKeys: libraryExtentOf(files).keys,
    };
  }
  #point({ list }: LibraryHeld): ConnectLibraryListPoint {
    const last = list.digests.at(-1) ?? LIBRARY_FIRST;
    return { id: list.id, entries: list.digests.length, last };
  }
  async writeKeys(
    say: {
      readonly ends?: ReadonlyArray<LibraryExtent & { readonly row: string }>;
      /** A new code, or one that was typed. */
      readonly makes?: LibraryCodeKeys;
      readonly typed?: LibraryCodeKeys;
    } = {},
  ): Promise<void> {
    const { held, standing } = await this.stand();
    const files = held.rows.find(({ row }) => row === this.row)?.files ?? new Map();
    const newest = ([...files.values()] as LibraryFile[]).findLast(
      ({ holds }) => holds.kind === "keys",
    )?.holds;
    const plan = planLibraryKeyFile({
      held,
      standing,
      lockKeys: new Set(this.#lockKeys.keys()),
      ...(newest?.kind === "keys" ? { newest: { keys: newest.keys, ring: this.#ring } } : {}),
      ...(say.ends === undefined ? {} : { ends: say.ends }),
      ...(this.#before === undefined ? {} : { earlier: this.#before }),
    });
    if (plan === undefined && say.makes === undefined) return;
    const says = plan ?? planLibraryKeyFile({ held, standing, lockKeys: new Set() });
    if (says === undefined) throw new Error("There is always something to say anew.");
    if (this.#lockKey === undefined || plan?.lockKey === "new") {
      this.#lockKey = makeLibraryLockKey();
      this.#lockKeys.set(this.#lockKey.id, this.#lockKey);
    }
    const place = this.#place(held);
    const { receives, writes } = this.#keys;
    const unsigned = {
      entry: this.own,
      number: 1,
      writingKey: writes.publicKey,
      receivingKey: receives.publicKey,
    };
    const signature = exampleHostSignature(this.#hostKey, libraryStatementText(unsigned));
    const { makes, typed } = say;
    const code = makes ?? typed;
    const { ring, stored } = writeLibraryKeyFile({
      place,
      list: this.#point(held),
      statement: this.#statement ?? (this.#statement = { ...unsigned, signature }),
      says: {
        ...says,
        ...(makes === undefined
          ? {}
          : {
              codes: [
                {
                  signs: makes.signs.publicKey,
                  receives: makes.receives.publicKey,
                  made: { row: this.row, number: place.number },
                },
              ],
            }),
      },
      lockKey: this.#lockKey,
      lockKeys: [...this.#lockKeys.values()],
      writes,
      ...(code === undefined ? {} : { code: code.signs }),
    });
    this.#before = undefined;
    this.#ring = ring;
    this.#kept.put(this.row, place.number, stored);
  }

  /** Writes key files until there is nothing more to say. */
  async sync(): Promise<void> {
    for (let round = 0; round < 3; round += 1) await this.writeKeys();
  }
  async write(projectName: string, evenIfItMustWait = false): Promise<number> {
    const { held, standing } = await this.stand();
    if (!evenIfItMustWait)
      expect(libraryMustWaitFor({ standing, plan: undefined })).toBeUndefined();
    const { writes } = this.#keys;
    const { number, previous, row } = this.#place(held);
    const sample = exampleEntry("canvas-comment", { row, number, publicKey: writes.publicKey }) as {
      artifact: object;
    };
    const entry = { ...sample, artifact: { ...sample.artifact, projectName } };
    const head = { format: "octant.library-file/1", row, number, previous };
    const file = { ...head, list: this.#point(held), seen: [], entry };
    const text = decodeConnectLibraryLockedText(`${JSON.stringify(file, null, 2)}\n`);
    if (this.#lockKey === undefined) throw new Error("It has no row.");
    const locked = lockLibraryFile({ text, lockKey: this.#lockKey, writes });
    if (locked === undefined) throw new Error("It is too large.");
    this.#kept.put(row, number, locked.bytes);
    return number;
  }
  /** Says that files were deleted for good. */
  async note(files: ReadonlyArray<ReturnType<typeof libraryNoteOf>>): Promise<void> {
    const { held } = await this.stand();
    const { number, previous, row } = this.#place(held);
    const artifact = { canvasId: randomUUID(), hostId: row, projectName: "Gone" };
    const text = decodeConnectLibraryLockedText(
      `${JSON.stringify(
        {
          format: "octant.library-file/1",
          row,
          number,
          previous,
          list: this.#point(held),
          seen: [],
          gone: { artifact, files },
        },
        null,
        2,
      )}\n`,
    );
    if (this.#lockKey === undefined) throw new Error("It has no row.");
    const locked = lockLibraryFile({ text, lockKey: this.#lockKey, writes: this.#keys.writes });
    this.#kept.put(row, number, locked?.bytes ?? Buffer.alloc(0));
  }
  async takeOff(other: Host): Promise<void> {
    const { held, standing } = await this.stand();
    const acceptance = held.list.computers.get(other.own);
    if (acceptance === undefined) throw new Error("It is not on the list.");
    const lockKeys = new Set(this.#lockKeys.keys());
    const found = libraryEndsOf({ held, standing, lockKeys, acceptance });
    if (found === undefined) throw new Error("It can set no end.");
    await this.writeKeys({ ends: found.ends });
    await this.#sign(this.#kept.lists[this.#at] ?? [], { kind: "remove", member: other.member });
    await this.sync();
  }

  /** Everything it can open of one row with every key it has or can get. */
  async opens(row: string): Promise<ReadonlyArray<number>> {
    const { held } = await this.stand();
    const read = held.rows.find((each) => each.row === row);
    return [...(read?.files.values() ?? [])].flatMap(({ holds, number }) =>
      holds.kind === "keys" ? [] : [number],
    );
  }
  async recover(code: LibraryCodeKeys): Promise<void> {
    for (;;) {
      const lists = await this.#lists();
      const rows = this.#rows(lists);
      const signs = code.signs.publicKey;
      const found = libraryByCode({ signs, lists, rows, hadAfterwards: new Set() });
      if (found === undefined) throw new Error("The code opens nothing.");
      if (this.#takeKeys(rows, found.standing, code)) continue;
      this.#before = found.standing;
      for (const entry of found.standing.knows) this.knows.add(entry);
      break;
    }
    await this.writeKeys({ typed: code });
    await this.sync();
  }
}

/** Three computers with a library, each let in by the first with eight digits. */
async function three() {
  const kept = new Kept();
  const [a, b, c] = [new Host(kept), new Host(kept), new Host(kept)];
  await a.startList();
  await a.accept(b);
  await a.accept(c);
  const all = [a, b, c];
  const settle = async (hosts: ReadonlyArray<Host> = all) => {
    for (let round = 0; round < 3; round += 1) for (const each of hosts) await each.sync();
  };
  await settle();
  return { kept, a, b, c, settle };
}

describe("a library with real keys", () => {
  it("is read by everybody that is in, and by nobody that has only the bytes", async () => {
    const { a, b, c, kept } = await three();
    await a.write("Lighthouse");
    await b.write("Orchard");
    await c.write("Windmill");
    for (const each of [a, b, c]) {
      expect(await each.reads()).toEqual(["Lighthouse", "Orchard", "Windmill"]);
    }
    for (const word of ["Lighthouse", "Orchard", "Windmill", "canvas-comment"]) {
      expect(kept.searched()).not.toContain(word);
    }
    // One that signs in as the same person and was accepted by nobody.
    const stranger = new Host(kept);
    await stranger.startList();
    for (const { own } of [a, b, c]) stranger.knows.add(own);
    await stranger.sync();
    expect(await stranger.reads()).toEqual([]);
    expect(await a.reads()).toHaveLength(3);
  });

  it("goes on without one that was taken off, which neither reads nor adds more", async () => {
    const { a, b, c, settle } = await three();
    await c.write("Before");
    await settle();
    await b.takeOff(c);
    await settle([a, b]);
    // The service lets it go on as if nothing had happened.
    await c.write("Too late", true);
    const number = await a.write("After");
    expect(await a.reads()).toEqual(["After", "Before"]);
    expect(await b.reads()).toEqual(["After", "Before"]);
    expect(await b.opens(a.row)).toContain(number);
    expect(await c.opens(a.row)).not.toContain(number);
  });

  it("does not take files that the service moves, mixes up or changes", async () => {
    const { a, b, c, kept } = await three();
    const [one, two] = [await a.write("One"), await a.write("Two")];
    const row = kept.rows.get(a.row) as Map<number, Buffer>;
    const [first, second] = [row.get(one), row.get(two)] as [Buffer, Buffer];
    row.set(one, second).set(two, first);
    expect(await b.reads()).toEqual([]);
    row.set(one, first).set(two, second);
    expect(await b.reads()).toEqual(["One", "Two"]);
    // A file of a's in c's row, where c's own should be.
    const number = await c.write("Three");
    kept.put(c.row, number, first);
    expect(await b.reads()).toEqual(["One", "Two"]);
  });

  it("goes on past what was deleted for good, and is told nothing false of what was before it", async () => {
    const { a, b, c, kept, settle } = await three();
    const number = await a.write("Deleted");
    await a.write("After it");
    await settle();
    const { standing } = await b.stand();
    const file = standing.rows.get(a.row)?.counts.find((each) => each.number === number);
    const text = b.texts.get(file?.digest ?? "");
    if (file === undefined || text === undefined) throw new Error("b has not read it.");
    const named = libraryNoteOf(text);
    // c says that another file came before it, which is then said of another file.
    await c.note([{ ...named, previous: named.text }]);
    kept.rows.get(a.row)?.delete(number);
    const d = new Host(kept);
    await a.accept(d);
    await settle([a, d]);
    const missing = async () => (await d.stand()).standing.rows.get(a.row)?.missing;
    expect(await missing()).toEqual([{ from: number, to: number }]);
    await b.note([named]);
    expect(await missing()).toEqual([]);
    const held = await d.held();
    const files = held.rows.find(({ row }) => row === b.row)?.files.values() ?? [];
    const gone = [...files].flatMap(({ holds }) => (holds.kind === "note" ? holds.gone : []));
    expect(gone).toEqual([{ row: a.row, number, digest: file.digest, previous: file.previous }]);
    expect(await d.reads()).toEqual(["After it"]);
  });

  it("comes back with the recovery code once every computer is lost", async () => {
    const { a, b, c, kept, settle } = await three();
    await a.write("Before the code");
    const written = makeLibraryCode();
    const code = libraryCodeKeys(written);
    if (code === undefined) throw new Error("A new code was not taken.");
    await b.writeKeys({ makes: code });
    await settle();
    await c.write("After the code");
    expect(kept.searched()).not.toContain(written);

    const found = new Host(kept);
    await found.startList();
    expect(await found.reads()).toEqual([]);
    await found.recover(libraryCodeKeys(written.toLowerCase()) ?? code);
    expect(await found.reads()).toEqual(["After the code", "Before the code"]);
    // The code is used up, so what comes now is not for whoever finds it.
    const number = await found.write("On the new computer");
    const finder = new Host(kept);
    await finder.startList();
    await finder.recover(code);
    expect(await finder.opens(found.row)).not.toContain(number);
    // Nor does one that was still there somewhere give it any more.
    await settle([a, b, c]);
    const later = await a.write("Not for the code");
    await finder.recover(code);
    expect(await finder.opens(a.row)).not.toContain(later);
    expect(await b.opens(a.row)).toContain(later);
  }, 30_000);
});
