// One person's computers with real keys, each with files of its own, and an
// Octant Connect that keeps the bytes in memory. It checks what the real one
// does about places and statements, and can lose, hide or refuse things.

import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReplicaInstanceId } from "@octant/contracts/replica-entry";
import type {
  ConnectLibraryNotTakenWhy,
  ConnectLibraryOver,
  ConnectLibraryPart,
  ConnectLibraryState,
} from "@octant/contracts/connect-library-store";
import type { UtcTimestamp } from "@octant/contracts/events";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import type {
  ConnectCircleEntry,
  ConnectCircleMember,
} from "@octant/contracts/octant-connect-circle";
import { libraryListOf } from "@octant/domain/connect-library-rows";
import {
  connectCircleEntryText,
  nextConnectCircleEntry,
  readConnectCircle,
  type ConnectCircle,
} from "@octant/domain/octant-connect-circle";
import { CanvasEnclosureStore } from "../../canvas/canvasEnclosureStore";
import { publicKeyFingerprint } from "../../hub/hubCrypto";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import { connectCircleCrypto } from "../connectCircleKeeper";
import type { ConnectLibraryClient, LibraryReply } from "./connectLibraryClient";
import { LibraryComputer, type LibraryOutgoing } from "./connectLibraryComputer";
import { libraryDigestOf } from "./connectLibraryKeys";
import { LibraryStore } from "./connectLibraryStore";
import { LibrarySync, type LibraryService } from "./connectLibrarySync";
import { LibraryVault } from "./connectLibraryVault";
import { exampleEntry, exampleHostSignature } from "./connectLibraryVectors.test-support";

interface Kept {
  readonly kind: "keys" | "locked" | "dropped";
  readonly bytes: Uint8Array;
  /** Its turn among all that was ever sent. */
  readonly turn: number;
  readonly by: string;
}
interface KeptRow {
  readonly list: string;
  readonly entry: string;
  readonly statement: number;
  readonly files: Map<number, Kept>;
  newest: number;
}
type Answer = LibraryReply<ConnectLibraryNotTakenWhy | "done">;

const ok = <A>(value: A) => ({ status: "ok", value }) as const;
const refused = (kind: ConnectHostRefusalKind) => ({ status: "refused", kind }) as const;
/** So that a row comes in more than one answer. */
const FILES_AT_ONCE = 3;

export class TestService {
  /** Every list that was ever started, the one that stands last. */
  lists: ConnectCircleEntry[][] = [];
  rows = new Map<string, KeptRow>();
  over: ConnectLibraryOver[] = [];
  /** The statements of rows that are over, by acceptance. */
  readonly #spent = new Map<string, number[]>();
  readonly #overRows = new Set<string>();
  takes = true;
  isFull = false;
  /** Of locked files. More than that is refused, as `isFull` does with any. */
  mostBytes = 100_000_000;
  /** What every request is answered with. */
  down: ConnectHostRefusalKind | undefined;
  /** Nothing is answered before this is over. */
  holds: Promise<void> | undefined;
  /** The next file is kept, and its answer does not come back. */
  losesAnswer = false;
  /** How many more files arrive before the connection is gone. */
  sendsLeft: number | undefined;
  /** The next change is told to wait, and this happens before it is sent again. */
  whileItWaits: (() => void) | undefined;
  /** What the state, and nothing else, is answered with. */
  stateDown: ConnectHostRefusalKind | undefined;
  /** A key file is answered as if somebody had the row deleted a moment ago. */
  endsWithKeys = false;
  asked = 0;
  /** How long each answer takes. */
  takesMs = 0;
  /** Somebody had all of it go after seven days. */
  goesAt: UtcTimestamp | undefined;
  now = Date.parse("2026-12-27T10:00:00.000Z");
  /** Files that it does not hand out. */
  readonly hides = new Set<string>();
  /** Rows that nobody but the computer whose they are has a right to. */
  readonly keepsApart = new Set<string>();
  /** The next files that are dropped are gone, and that answer does not come back. */
  losesDrop = false;
  /** What a request to drop files, and nothing else, is answered with. */
  dropDown: ConnectHostRefusalKind | undefined;
  #turns = 0;

  get entries(): ConnectCircleEntry[] {
    return this.lists.at(-1) ?? [];
  }
  async standing(): Promise<ConnectCircle> {
    const circle = await readConnectCircle(this.entries, connectCircleCrypto);
    if (circle === undefined) throw new Error("The list does not hold.");
    return circle;
  }
  /** How large everything is that it keeps. */
  get bytes(): number {
    const files = [...this.rows.values()].flatMap((row) => [...row.files.values()]);
    return files.reduce((sum, { bytes }) => sum + bytes.byteLength, 0);
  }
  /** As a disk that lost some files leaves it. */
  lose(row: string, ...numbers: ReadonlyArray<number>): void {
    for (const number of numbers) this.rows.get(row)?.files.delete(number);
  }
  /** Everything it could be searched for, as one text. */
  searched(): string {
    return [...this.rows.values()]
      .flatMap(({ files }) => [...files.values()])
      .map(({ bytes }) => Buffer.from(bytes).toString("latin1"))
      .join("\n");
  }
  backup(): () => void {
    const rows = structuredClone(this.rows);
    const over = [...this.over];
    return () => {
      this.rows = structuredClone(rows);
      this.over = over;
    };
  }

  /** What it answers one computer, by its host identity key. */
  for(member: string): LibraryService & Pick<ConnectLibraryClient, "order"> {
    const asking = async <A>(
      answer: (own: string) => LibraryReply<A> | Promise<LibraryReply<A>>,
    ): Promise<LibraryReply<A>> => {
      this.asked += 1;
      this.now += this.takesMs;
      await this.holds;
      if (this.down !== undefined) return refused(this.down);
      const { computers } = libraryListOf(await this.standing(), publicKeyFingerprint);
      const own = [...computers.values()].find(
        (each) => each.member === member && each.off === undefined,
      );
      return own === undefined ? refused("not-allowed") : await answer(own.entry);
    };
    return {
      circle: () => asking(() => ok(this.entries)),
      state: () =>
        asking(() => (this.stateDown === undefined ? ok(this.#state()) : refused(this.stateDown))),
      list: (id) =>
        asking(async () => {
          for (const entries of this.lists) {
            const circle = await readConnectCircle(entries, connectCircleCrypto);
            if (circle?.id === id) return ok(entries);
          }
          return refused("not-found");
        }),
      files: (row, after) => asking(() => this.#files(row, after)),
      send: (file, goesOn) => {
        const { whileItWaits } = this;
        if (whileItWaits !== undefined && file.kind === "change") {
          this.whileItWaits = undefined;
          whileItWaits();
          if (!goesOn()) return Promise.resolve(refused("too-many"));
        }
        if (this.endsWithKeys && file.kind === "keys") this.forget(file.row);
        if (this.sendsLeft === 0) this.down = "unreachable";
        this.sendsLeft = this.sendsLeft ? this.sendsLeft - 1 : undefined;
        return asking((own) => this.#add(file, own));
      },
      over: (said) => asking(() => this.#end(said)),
      drop: (asked) => asking((own) => this.#drop(asked, own)),
      order: (goes) =>
        asking(() => {
          const at = this.now + 7 * 24 * 60 * 60_000;
          this.goesAt = goes ? (new Date(at).toISOString() as UtcTimestamp) : undefined;
          return ok("done" as const);
        }),
    };
  }

  #state(): ConnectLibraryState {
    const at = new Date(this.now).toISOString() as UtcTimestamp;
    const there = [...this.rows.values()].flatMap(({ files }) =>
      [...files.values()].filter(({ kind }) => kind !== "dropped"),
    );
    const { bytes, mostBytes } = this;
    return {
      status: "ok",
      takes: this.takes,
      space: { bytes, mostBytes, files: there.length, mostFiles: 1_000 },
      rows: [...this.rows].map(([row, { entry, files, list, newest, statement }]) => ({
        row: row as ReplicaInstanceId,
        list,
        entry,
        statement,
        newest,
        empty: newest - files.size,
        sentAt: at,
      })),
      over: this.over,
      ...(this.goesAt === undefined ? {} : { goesAt: this.goesAt }),
    };
  }

  #files(row: string, after: number): LibraryReply<ReadonlyArray<ConnectLibraryPart>> {
    const found = this.rows.get(row);
    if (found === undefined) return refused("not-found");
    const all = [...found.files].filter(([number]) => number > after).sort(([a], [b]) => a - b);
    const some = all.slice(0, FILES_AT_ONCE);
    const last = some.at(-1)?.[0] ?? after;
    const parts = some.flatMap(([number, { bytes, kind }]): ReadonlyArray<ConnectLibraryPart> => {
      if (this.hides.has(`${row}/${String(number)}`)) return [];
      return [kind === "dropped" ? { kind, number } : { kind, number, bytes }];
    });
    const isMore = all.length > some.length;
    return ok([...parts, { kind: isMore ? "more" : "end", number: isMore ? last : found.newest }]);
  }

  #add({ bytes, kind, number, row }: LibraryOutgoing, own: string): Answer {
    if (this.#overRows.has(row)) return ok("over");
    if (kind === "change" && !this.takes) return ok("off");
    const isTooMuch = this.bytes + bytes.byteLength > this.mostBytes;
    if (kind === "change" && (this.isFull || isTooMuch)) return ok("full");
    let found = this.rows.get(row);
    if (found === undefined) {
      if (kind !== "keys" || number !== 1) return ok("not-next");
      const { text } = JSON.parse(Buffer.from(bytes).toString("utf8")) as { text: string };
      const { list, statement } = JSON.parse(text) as {
        list: { id: string };
        statement: { entry: string; number: number };
      };
      const others = [
        ...(this.#spent.get(statement.entry) ?? []),
        ...[...this.rows.values()].flatMap((each) =>
          each.entry === statement.entry ? [each.statement] : [],
        ),
      ];
      const isOwn = statement.entry === own;
      if (isOwn && others.some((other) => other >= statement.number)) return ok("not-next");
      const { entry, number: said } = statement;
      found = { list: list.id, entry, statement: said, files: new Map(), newest: 0 };
      this.rows.set(row, found);
    }
    if (found.entry !== own && this.keepsApart.has(row)) return refused("not-allowed");
    if (found.entry === own && number > found.newest + 1) return ok("not-next");
    if (found.files.has(number)) return ok("taken");
    this.#turns += 1;
    const turn = this.#turns;
    found.files.set(number, { kind: kind === "keys" ? "keys" : "locked", bytes, turn, by: own });
    found.newest = Math.max(found.newest, number);
    if (this.losesAnswer) {
      this.losesAnswer = false;
      return refused("unreachable");
    }
    return ok("done");
  }

  /** What the real one checks of it, but for how a computer came by its right to a row. */
  #drop({ files, note }: Parameters<ConnectLibraryClient["drop"]>[0], own: string): Answer {
    if (this.dropDown !== undefined) return refused(this.dropDown);
    const says = this.rows.get(note.row);
    const saying = says?.files.get(note.number);
    if (says === undefined || saying === undefined) return refused("not-found");
    if (says.entry !== own || saying.by !== own || saying.kind !== "locked") {
      return refused("not-allowed");
    }
    const gone: Array<() => void> = [];
    for (const { number, row } of files) {
      const its = this.rows.get(row);
      const mayDrop = its?.entry === own || !this.keepsApart.has(row);
      if (its === undefined || !mayDrop) return refused("not-allowed");
      const file = its.files.get(number);
      if (file === undefined || file.kind === "dropped") continue;
      const isBefore = row === note.row ? number < note.number : file.turn <= saying.turn;
      if (file.kind === "keys" || !isBefore) return refused("not-allowed");
      const dropped = { ...file, kind: "dropped", bytes: new Uint8Array() } as const;
      gone.push(() => its.files.set(number, dropped));
    }
    for (const drop of gone) drop();
    if (this.losesDrop) {
      this.losesDrop = false;
      return refused("unreachable");
    }
    return ok("done");
  }

  #end(said: ConnectLibraryOver): Answer {
    this.over.push(said);
    for (const { row } of said.over.rows) this.forget(row);
    return ok("done");
  }

  /** Without anybody's word for it, as when somebody without a computer ordered it. */
  forget(row: string): void {
    const found = this.rows.get(row);
    if (found !== undefined) {
      this.#spent.set(found.entry, [...(this.#spent.get(found.entry) ?? []), found.statement]);
    }
    this.#overRows.add(row);
    this.rows.delete(row);
  }
}

const folders: string[] = [];
const folder = (prefix: string): string => {
  const made = mkdtempSync(join(tmpdir(), prefix));
  folders.push(made);
  return made;
};
/** After each test, whatever became of it. */
export function forgetTestFolders(): void {
  for (const each of folders.splice(0)) rmSync(each, { recursive: true, force: true });
}

export class TestComputer {
  readonly #service: TestService;
  readonly #hostKey: KeyObject;
  readonly publicKey: string;
  readonly member: string;
  readonly #folder = folder("octant-library-");
  readonly credentials = new Map<string, string>();
  readonly matched = new Set<string>();
  /** The signed list as far as its host has read it. */
  circle: ConnectCircle | undefined;
  isOn = true;
  /** The threads of its artifacts are in Plan. */
  isPlan = false;
  mostParts: number | undefined;
  /** How much its disk has to spare. */
  freeBytes = Number.MAX_SAFE_INTEGER;
  computer!: LibraryComputer;
  store!: LibraryStore;
  enclosures!: CanvasEnclosureStore;
  vault!: LibraryVault;
  sync!: LibrarySync;
  client!: ReturnType<TestService["for"]>;

  private constructor(service: TestService) {
    this.#service = service;
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.#hostKey = privateKey;
    this.publicKey = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
    this.member = publicKeyFingerprint(this.publicKey);
  }
  get identity() {
    const { publicKey } = this;
    return { publicKey, sign: (text: string) => exampleHostSignature(this.#hostKey, text) };
  }
  static async make(service: TestService): Promise<TestComputer> {
    const made = new TestComputer(service);
    await made.open();
    return made;
  }
  /** On the signed list only: whoever makes it has the library itself. */
  static onList(service: TestService): TestComputer {
    return new TestComputer(service);
  }

  // Running.

  async open(): Promise<void> {
    const credentials: ProviderCredentialStore = {
      resolve: async (ref) => this.credentials.get(ref) ?? Promise.reject(new Error("Not there.")),
      has: async (ref) => this.credentials.has(ref),
      set: async (ref, secret) => void this.credentials.set(ref, secret),
      delete: async (ref) => void this.credentials.delete(ref),
    } as ProviderCredentialStore;
    this.store = new LibraryStore(join(this.#folder, "library.sqlite"));
    this.enclosures = new CanvasEnclosureStore({
      folder: join(this.#folder, "enclosures"),
      now: () => this.#service.now,
      freeBytes: () => this.freeBytes,
    });
    const [ref] = this.credentials.keys();
    this.vault = await (ref === undefined
      ? LibraryVault.make(credentials)
      : LibraryVault.open(credentials, ref));
    const { store, vault } = this;
    this.computer = await LibraryComputer.open({
      store,
      vault,
      pieces: this.enclosures.pieces,
      synced: { isDoneWith: () => true, hasVersion: () => false },
      identity: this.identity,
    });
    this.client = this.#service.for(this.member);
    this.sync = new LibrarySync({
      computer: this.computer,
      store,
      vault,
      client: this.client,
      circle: async () => this.circle,
      circleIsNewer: () => undefined,
      isOn: () => this.isOn,
      isHeldBack: ({ encloses }) => encloses !== undefined && this.isPlan,
      matched: () => this.matched,
      now: () => this.#service.now,
      ...(this.mostParts === undefined ? {} : { mostParts: this.mostParts }),
    });
  }
  close(): void {
    this.store.close();
    this.enclosures.close();
  }
  /** Its files as they are now, without what its credential store holds. */
  async backup(): Promise<() => Promise<void>> {
    const copy = folder("octant-library-copy-");
    this.close();
    cpSync(this.#folder, copy, { recursive: true });
    await this.open();
    return async () => {
      this.close();
      rmSync(this.#folder, { recursive: true });
      cpSync(copy, this.#folder, { recursive: true });
      await this.open();
    };
  }

  // The signed list.

  async #sign(
    entries: ConnectCircleEntry[],
    change:
      | { readonly kind: "start" | "accept"; readonly member: ConnectCircleMember }
      | { readonly kind: "remove"; readonly member: string },
  ): Promise<string> {
    const next = nextConnectCircleEntry({
      circle:
        entries.length === 0 ? undefined : await readConnectCircle(entries, connectCircleCrypto),
      by: this.member,
      change,
      at: new Date(this.#service.now).toISOString() as UtcTimestamp,
    });
    const text = connectCircleEntryText(next);
    const signature = exampleHostSignature(this.#hostKey, text);
    entries.push({ ...next, signature } as ConnectCircleEntry);
    return libraryDigestOf(text);
  }
  #asMember(): ConnectCircleMember {
    const { publicKey } = this;
    return { role: "computer", publicKey, hostId: "local" } as unknown as ConnectCircleMember;
  }
  /** Its host reads the list that stands. */
  async hear(): Promise<void> {
    this.circle = await this.#service.standing();
  }
  async start(): Promise<void> {
    const entries: ConnectCircleEntry[] = [];
    // Two that one computer starts at the same moment would be the same list.
    this.#service.now += 1;
    await this.#sign(entries, { kind: "start", member: this.#asMember() });
    this.#service.lists.push(entries);
    await this.hear();
  }
  /** With eight digits the two know each other from then on. */
  async accept(other: TestComputer, digits: 6 | 8 = 8): Promise<void> {
    const own = libraryListOf(await this.#service.standing(), publicKeyFingerprint);
    const by = [...own.computers.values()].findLast(({ member }) => member === this.member);
    const change = { kind: "accept", member: other.#asMember() } as const;
    const entry = await this.#sign(this.#service.entries, change);
    if (digits === 8) this.matched.add(entry);
    if (digits === 8 && by !== undefined) other.matched.add(by.entry);
    await this.hear();
    await other.hear();
  }
  async remove(other: TestComputer): Promise<void> {
    await this.#sign(this.#service.entries, { kind: "remove", member: other.member });
    await this.hear();
  }

  // The library.

  get row(): string {
    return this.computer.row ?? "";
  }
  async look(): ReturnType<LibrarySync["look"]> {
    return await this.sync.look({ begins: this.isOn });
  }
  /** One change, named by the Project it is from, which stands for what is in it. */
  async write(projectName: string, queueId = randomUUID()): ReturnType<LibrarySync["publish"]> {
    return await this.sync.publish(this.#change(projectName, queueId));
  }
  /** Signs a change whatever the others have said since, as one that was changed to do so might. */
  forge(projectName: string): LibraryOutgoing {
    this.computer.write(this.#change(projectName, randomUUID()));
    const [place] = this.computer.waiting();
    const file = place && this.computer.outgoing(place);
    if (file === undefined) throw new Error("It wrote nothing.");
    return file;
  }
  #change(projectName: string, queueId: string): Parameters<LibrarySync["publish"]>[0] {
    return {
      queueId,
      displayName: "Computer",
      build: (origin) => {
        const { instanceId, publicKey, sequence } = origin;
        const at = { row: instanceId, number: sequence, publicKey };
        const sample = exampleEntry("canvas-comment", at) as { readonly artifact: object };
        return { ...sample, artifact: { ...sample.artifact, projectName } } as never;
      },
    };
  }
  /** Every change that counts here. */
  reads(): ReadonlyArray<string> {
    return [...this.computer.stand().rows]
      .flatMap(([row, { counts }]) =>
        counts.flatMap(({ number }) => {
          if (this.store.file(row, number)?.kind !== "locked") return [];
          const signed = this.store.signed(row, number);
          if (signed === undefined) return [];
          const text = JSON.parse(signed.text) as { entry?: { artifact: { projectName: string } } };
          return text.entry === undefined ? [] : [text.entry.artifact.projectName];
        }),
      )
      .sort();
  }
}

/** Each looks in turn, until all have heard of what the others said. */
export async function settle(...computers: ReadonlyArray<TestComputer>): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    for (const each of computers) {
      const why = await each.look();
      if (why !== undefined) throw new Error(`A computer could not go on: ${why}.`);
    }
  }
}

/** So many computers with a library, each let in by the first. */
export async function library(count: number): Promise<{
  readonly service: TestService;
  readonly computers: ReadonlyArray<TestComputer>;
}> {
  const service = new TestService();
  const computers: TestComputer[] = [];
  for (let at = 0; at < count; at += 1) computers.push(await TestComputer.make(service));
  const [first, ...others] = computers;
  await first?.start();
  for (const other of others) await first?.accept(other);
  for (const each of computers) await each.hear();
  await settle(...computers);
  return { service, computers };
}
