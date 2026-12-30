// Which of its person's other computers one knows, and what it states of that,
// with a signed list and a service that only this test speaks for.

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectSharedFile, ConnectSharedStatement } from "@octant/contracts/connect-shared";
import { decodeConnectSharedArtifact } from "@octant/contracts/connect-shared-version";
import type { LibraryAcceptance } from "@octant/domain/connect-library-rows";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSqlite } from "../../persistence/sqlitePort";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import {
  exampleCurveKey,
  exampleHostSignature,
} from "../library/connectLibraryVectors.test-support";
import { LibraryVault } from "../library/connectLibraryVault";
import {
  inspectWorkMedia,
  inspectWorkMediaAsync,
  isSharedShownCachedLocally,
  readSharedShownBytes,
  verifyAndCacheSharedShown,
} from "./connectSharedAssets";
import { SharedComputer } from "./connectSharedComputer";
import {
  lockSharedPiece,
  newSharedSecret,
  sharedPieceBytes,
  sharedThingIs,
} from "./connectSharedFiles";
import {
  makeSharedCard,
  sharedCardNameOf,
  sharedDigestOf,
  stateSharedCard,
} from "./connectSharedKeys";
import { SharedPeople } from "./connectSharedPeople";
import { SharedRun } from "./connectSharedRun";
import {
  sharedShownSecretsAt,
  SharedStore,
  workShownSecretsAt,
  type SharedKeptShown,
} from "./connectSharedStore";

const cleanUp: Array<() => void> = [];
afterEach(() => cleanUp.splice(0).forEach((each) => each()));

const sha256 = (text: string) => createHash("sha256").update(text).digest();
const credentials = {
  resolve: async () => Promise.reject(new Error("Not there.")),
  set: async () => undefined,
  delete: async () => undefined,
} as never as ProviderCredentialStore;

/** A computer of the person's, as the others see it. */
class Other {
  readonly entry: string;
  readonly member: string;
  readonly #key: ReturnType<typeof exampleCurveKey>;
  readonly #card = makeSharedCard().keys;

  constructor(name: string) {
    this.entry = sha256(`${name} was let in`).toString("hex");
    this.member = name;
    this.#key = exampleCurveKey(sha256(name));
  }

  get acceptance(): LibraryAcceptance {
    return { entry: this.entry, member: this.member, publicKey: this.#key.publicKey };
  }
  readonly sign = (text: string): string => exampleHostSignature(this.#key.privateKey, text);

  states(knows: ReadonlyArray<Other>, sign = this.sign): ConnectSharedStatement {
    const of = { entry: this.entry, number: 1, knows: knows.map(({ entry }) => entry) };
    return stateSharedCard(of, this.#card, sign);
  }
}

const [one, two, three, four, five, six] = ["one", "two", "three", "four", "five", "six"].map(
  (name) => new Other(name),
) as [Other, Other, Other, Other, Other, Other];
const all = [one, two, three, four, five, six];

const list = (off: ReadonlyArray<Other> = [], on: ReadonlyArray<Other> = all) => ({
  own: one.acceptance,
  list: {
    id: "list",
    digests: [],
    computers: new Map(
      on.map((each) => {
        const goes = { after: 9, entry: "off", by: one.entry };
        return [each.entry, { ...each.acceptance, ...(off.includes(each) ? { off: goes } : {}) }];
      }),
    ),
  },
});

/** The first of them, which `restarts` with what is on its disk. */
async function computerOfOne() {
  const folder = mkdtempSync(join(tmpdir(), "octant-shared-computer-"));
  const store = new SharedStore(folder);
  cleanUp.push(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const vault = await LibraryVault.make(credentials);
  const restarts = () => new SharedComputer({ store, vault, sign: one.sign, now: Date.now });
  return { computer: restarts(), folder, restarts, store, vault };
}

const said = ({ card, knows, number }: ConnectSharedStatement) => ({
  card: sharedCardNameOf(card),
  number,
  knows,
});

describe("whom a computer knows of its person's", () => {
  it("is who it matched digits with, and outward from there whom those know", async () => {
    const { computer, restarts } = await computerOfOne();
    const stated = [
      three.states([four]),
      two.states([one, three]),
      four.states([]),
      five.states([one, six]),
      six.states([five, one]),
    ];
    computer.goBy(list(), { knows: [two.entry], statements: stated });
    // The two that only know each other, and say that they know this one, prove nothing.
    expect(computer.strangers(stated)).toEqual(["five", "six"]);
    expect(computer.card(stated).knows).toEqual(
      [two, three, four].map(({ entry }) => entry).sort(),
    );
    const again = restarts();
    again.goBy(list(), { knows: [], statements: stated });
    expect(again.strangers(stated)).toEqual(["five", "six"]);
  });

  it("is learned from nobody who is off, whose word is not theirs or who is not on the list", async () => {
    const { computer } = await computerOfOne();
    const stated = [two.states([three]), three.states([four]), four.states([])];
    const known = { knows: [two.entry], statements: stated };
    computer.goBy(list([three]), known);
    expect(computer.strangers(stated)).toEqual(["four"]);
    const forged = [two.states([five], six.sign), five.states([])];
    computer.goBy(list(), { knows: [two.entry], statements: forged });
    expect(computer.strangers(forged)).toEqual(["five"]);
    computer.goBy(list([], [one, two]), { knows: [], statements: [two.states([five])] });
    computer.goBy(list(), { knows: [], statements: forged });
    expect(computer.strangers(forged)).toEqual(["five"]);
    // What it learned while that one was in, it knows from then on.
    computer.goBy(list(), known);
    computer.goBy(list([three]), known);
    expect(computer.strangers(stated)).toEqual([]);
    // It says so of those that are in.
    expect(computer.card(stated).knows).toEqual([two, four].map(({ entry }) => entry).sort());
  });
});

describe("the card that a computer goes by", () => {
  it("is stated once more when it knows one more, and not when one has gone", async () => {
    const { computer, restarts } = await computerOfOne();
    computer.goBy(list(), { knows: [], statements: [] });
    const first = computer.card([]);
    expect(first).toMatchObject({ entry: one.entry, number: 1, knows: [] });
    expect(computer.card([first])).toBe(first);
    // Its answer got lost, or the service was put back from before that.
    expect(computer.card([])).toBe(first);

    computer.goBy(list(), { knows: [two.entry, three.entry], statements: [first] });
    const second = computer.card([first]);
    const knows = [two.entry, three.entry].sort();
    expect(said(second)).toEqual({ ...said(first), number: 2, knows });
    expect(computer.card([first])).toBe(second);
    expect(computer.card([second])).toBe(second);
    computer.goBy(list([two]), { knows: [], statements: [second] });
    expect(computer.card([second])).toBe(second);

    const again = restarts();
    again.goBy(list(), { knows: [], statements: [second] });
    expect(again.card([second])).toEqual(second);
    expect(again.own?.name).toBe(sharedCardNameOf(second.card));
  });

  it("stays after a backup, with what it had said since, and is a new one where another was stated", async () => {
    const { computer } = await computerOfOne();
    computer.goBy(list(), { knows: [], statements: [] });
    const first = computer.card([]);
    const { own } = computer;
    if (own === undefined) throw new Error("It has a card.");
    // It had said more before what is on its disk was put back.
    const since = stateSharedCard(
      { entry: one.entry, number: 4, knows: [two.entry] },
      own,
      one.sign,
    );
    computer.goBy(list(), { knows: [], statements: [since] });
    const next = computer.card([since]);
    expect(said(next)).toEqual({ ...said(first), number: 5, knows: [two.entry] });

    const elsewhere = stateSharedCard(
      { entry: one.entry, number: 6, knows: [] },
      makeSharedCard().keys,
      one.sign,
    );
    computer.goBy(list(), { knows: [], statements: [elsewhere] });
    const other = computer.card([elsewhere]);
    expect(other).toMatchObject({ number: 7, knows: [two.entry] });
    expect([own.name, sharedCardNameOf(elsewhere.card)]).not.toContain(
      sharedCardNameOf(other.card),
    );
    expect(computer.own?.name).toBe(sharedCardNameOf(other.card));
  });

  it("is one more for each time that it was let in, and is not begun with for whom it does not know", async () => {
    const { computer } = await computerOfOne();
    const stated = [two.states([]), three.states([]), four.states([])];
    computer.goBy(list([three]), { knows: [two.entry, three.entry], statements: stated });
    const first = computer.card(stated);
    expect(computer.cardsToBegin([...stated, first])).toEqual([first.card, stated[0]?.card]);

    const again = new Other("one");
    const { list: before } = list([one]);
    const acceptance = { ...again.acceptance, entry: sha256("let in once more").toString("hex") };
    const computers = new Map([...before.computers, [acceptance.entry, acceptance] as const]);
    computer.goBy(
      { own: acceptance, list: { ...before, computers } },
      { knows: [], statements: [] },
    );
    expect(computer.own).toBeUndefined();
    const next = computer.card([first]);
    expect(next).toMatchObject({ entry: acceptance.entry, number: 1 });
    expect(sharedCardNameOf(next.card)).not.toBe(sharedCardNameOf(first.card));
  });
});

describe("recipient trust, vault-protected attachment secrets, and active-share pruning", () => {
  const sampleArtifact = decodeConnectSharedArtifact({
    schemaVersion: 1,
    title: "Shared note",
    blocks: [{ blockId: "t1", schemaVersion: 1, kind: "rich-text", text: "Hello" }],
  });

  it("never enumerates or grants from an unmet owner share book", async () => {
    const { computer, store } = await computerOfOne();
    computer.goBy(list(), { knows: [], statements: [] });
    computer.card([]);
    const own = computer.own;
    if (own === undefined) throw new Error("expected local card");

    const share = "ab".repeat(16);
    const guestCard = makeSharedCard().keys;
    const run = new SharedRun({ share, own, at: () => "2026-12-29T10:00:00.000Z" });
    run.open({ cards: [own.card], mark: "1".repeat(64), name: "Anna" });
    run.give({ may: "view", cards: [guestCard.card], name: "Spoofed Guest" });
    computer.wrote(share, { entries: run.request.entries, keys: run.made });
    // Explicitly ensure the book is NOT met (e.g., injected by Connect before trust is established).
    const unmet = computer.share(share);
    if (unmet === undefined) throw new Error("expected book");
    expect(unmet.isMet).toBeUndefined();

    const say = { say: async () => undefined } as never;
    const people = new SharedPeople({ computer, sync: say });
    expect(people.known()).toEqual([]);
    expect(
      await people.give("cd".repeat(16), { share: share as never, person: 1 }, "view"),
    ).toEqual({
      status: "not-met",
    });

    // Once the book is established (`isMet: true`), the guest appears as a known recipient.
    store.put({ ...unmet, isMet: true });
    expect(people.known()).toEqual([{ share, person: 1, name: "Spoofed Guest" }]);
  });

  it("protects draft, lastSent, and kept-work attachment secrets in the vault, migrates legacy rows, and fails closed on credential loss", async () => {
    const folder = mkdtempSync(join(tmpdir(), "octant-shared-vault-"));
    cleanUp.push(() => rmSync(folder, { recursive: true, force: true }));
    const savedCreds = new Map<string, string>();
    const creds: ProviderCredentialStore = {
      has: async (ref: string) => savedCreds.has(ref),
      resolve: async (ref: string) => savedCreds.get(ref) ?? Promise.reject(new Error("Missing")),
      set: async (ref: string, secret: string) => void savedCreds.set(ref, secret),
      delete: async (ref: string) => void savedCreds.delete(ref),
    } as never;

    const share = "ef".repeat(16);
    const workId = "work-secret-1";
    const plainBytes = Buffer.from("secret-attachment-bytes");
    const secret = newSharedSecret();
    const content = {
      sha256: sharedDigestOf(plainBytes),
      bytes: plainBytes.byteLength,
      secret,
    };
    const locked = lockSharedPiece(share, content, 0, plainBytes);
    const shown: SharedKeptShown = {
      name: "generated-image:img-1",
      thing: 1,
      sha256: content.sha256,
      bytes: content.bytes,
      secret,
      files: [{ digest: locked.digest, bytes: locked.bytes }],
    };

    const store1 = new SharedStore(folder);
    const vault1 = await LibraryVault.of(creds, store1.kept, () => store1.kept.forgetSecrets());
    const comp1 = new SharedComputer({
      store: store1,
      vault: vault1,
      sign: one.sign,
      now: Date.now,
    });
    comp1.goBy(list(), { knows: [], statements: [] });
    comp1.card([]);
    const run = new SharedRun({ share, own: comp1.own!, at: () => "2026-12-29T10:00:00.000Z" });
    run.open({ cards: [comp1.own!.card], mark: "2".repeat(64), name: "Anna" });
    comp1.wrote(share, { entries: run.request.entries, keys: run.made });

    store1.putShown(share, locked.digest, locked.data);
    store1.putWorkShown(workId, locked.digest, locked.data);
    comp1.setGuest(share, {
      draft: {
        revision: 1,
        sequence: 2,
        baseEntry: "",
        base: sampleArtifact,
        artifact: sampleArtifact,
        shows: [shown],
        since: 1,
        last: 2,
      },
      lastSent: {
        entry: "a".repeat(64),
        place: 2,
        at: "2026-12-29T10:00:00.000Z",
        artifact: sampleArtifact,
        shows: [shown],
      },
    });
    store1.putWork({
      workId,
      share,
      kind: "unsent",
      title: "Shared note",
      writtenAt: "2026-12-29T10:00:00.000Z",
      keptAt: "2026-12-29T10:00:00.000Z",
      artifact: sampleArtifact,
      shows: [shown],
    });
    store1.close();

    // Raw SQLite JSON must NOT contain the plaintext attachment secret anywhere.
    const rawDb = openSqlite(join(folder, "shares.sqlite"));
    const shareJson = (
      rawDb.prepare("SELECT kept FROM shares WHERE share = ?").get(share) as { kept: string }
    ).kept;
    const workJson = (
      rawDb.prepare("SELECT kept FROM work WHERE work_id = ?").get(workId) as { kept: string }
    ).kept;
    expect(shareJson).not.toContain(secret);
    expect(workJson).not.toContain(secret);
    rawDb.close();

    // Reopening with the same vault hydrates the secrets and decrypts the attachment cleanly.
    const store2 = new SharedStore(folder);
    const vault2 = await LibraryVault.of(creds, store2.kept, () => store2.kept.forgetSecrets());
    store2.attachVault(vault2);
    expect(store2.shares.get(share)?.guest?.draft?.shows[0]?.secret).toBe(secret);
    expect(store2.shares.get(share)?.guest?.lastSent?.shows[0]?.secret).toBe(secret);
    expect(store2.work(workId)?.shows[0]?.secret).toBe(secret);
    const decrypted = await readSharedShownBytes(
      { store: store2, client: { file: async () => ({ status: "refused", kind: "not-found" }) } },
      {
        share,
        workId,
        canFetch: false,
        shows: new Map([[shown.name, store2.work(workId)!.shows[0]!]]),
      },
      store2.work(workId)!.shows[0]!,
    );
    expect(decrypted?.toString("utf8")).toBe("secret-attachment-bytes");
    store2.close();

    // Legacy migration: write a legacy plaintext secret into SQLite JSON and verify attachVault scrubs & migrates it.
    const legacyDb = openSqlite(join(folder, "shares.sqlite"));
    const legacySecret = newSharedSecret();
    const legacyWork = {
      workId: "work-legacy-1",
      share,
      kind: "unsent",
      title: "Legacy",
      writtenAt: "2026-12-29T10:00:00.000Z",
      keptAt: "2026-12-29T10:00:00.000Z",
      artifact: sampleArtifact,
      shows: [{ ...shown, secret: legacySecret }],
    };
    legacyDb
      .prepare("INSERT INTO work VALUES (?, ?)")
      .run("work-legacy-1", JSON.stringify(legacyWork));
    legacyDb.close();

    const store3 = new SharedStore(folder);
    const vault3 = await LibraryVault.of(creds, store3.kept, () => store3.kept.forgetSecrets());
    store3.attachVault(vault3);
    expect(store3.work("work-legacy-1")?.shows[0]?.secret).toBe(legacySecret);
    store3.close();
    const afterMigrateDb = openSqlite(join(folder, "shares.sqlite"));
    const migratedJson = (
      afterMigrateDb.prepare("SELECT kept FROM work WHERE work_id = ?").get("work-legacy-1") as {
        kept: string;
      }
    ).kept;
    expect(migratedJson).not.toContain(legacySecret);
    afterMigrateDb.close();

    // Credential loss: clearing credential broker resets vault secrets; text stays readable, attachment fails closed.
    savedCreds.clear();
    const store4 = new SharedStore(folder);
    const vault4 = await LibraryVault.of(creds, store4.kept, () => store4.kept.forgetSecrets());
    store4.attachVault(vault4);
    expect(store4.work(workId)?.artifact.title).toBe("Shared note");
    expect(store4.work(workId)?.shows[0]?.secret).toBeUndefined();
    const failedRead = await readSharedShownBytes(
      { store: store4, client: { file: async () => ({ status: "refused", kind: "not-found" }) } },
      {
        share,
        workId,
        canFetch: false,
        shows: new Map([[shown.name, store4.work(workId)!.shows[0]!]]),
      },
      store4.work(workId)!.shows[0]!,
    );
    expect(failedRead).toBeUndefined();

    // Deletion cleans up secrets prefixes.
    store4.deleteWork(workId);
    expect(store4.kept.secrets(vault4, workShownSecretsAt(workId)).size).toBe(0);
    store4.forget(share);
    expect(store4.kept.secrets(vault4, sharedShownSecretsAt(share)).size).toBe(0);
    store4.close();
  });

  it("prunes cached attachment pieces and decoded video files on active shares when versions roll past 50", async () => {
    const { computer, store } = await computerOfOne();
    computer.goBy(list(), { knows: [], statements: [] });
    computer.card([]);
    const own = computer.own!;
    const share = "12".repeat(16);

    const oldBytes = Buffer.from("old-video-bytes");
    const oldSecret = newSharedSecret();
    const oldContent = {
      sha256: sharedDigestOf(oldBytes),
      bytes: oldBytes.byteLength,
      secret: oldSecret,
    };
    const oldPiece = lockSharedPiece(share, oldContent, 0, oldBytes);

    const keptBytes = Buffer.from("kept-video-bytes");
    const keptSecret = newSharedSecret();
    const keptContent = {
      sha256: sharedDigestOf(keptBytes),
      bytes: keptBytes.byteLength,
      secret: keptSecret,
    };
    const keptPiece = lockSharedPiece(share, keptContent, 0, keptBytes);

    const run = new SharedRun({ share, own, at: () => "2026-12-29T10:00:00.000Z" });
    run.open({ cards: [own.card], mark: "3".repeat(64), name: "Anna" });
    const dummyFile = (i: number): ConnectSharedFile => ({
      digest: sharedDigestOf(`version-${String(i)}`),
      bytes: 4096 as ConnectSharedFile["bytes"],
    });
    // Version 1 brings thing 1 (oldPiece) and thing 2 (keptPiece).
    run.version({
      file: dummyFile(1),
      brings: [
        {
          is: sharedThingIs(share, oldContent),
          files: [{ digest: oldPiece.digest, bytes: oldPiece.bytes }],
        },
        {
          is: sharedThingIs(share, keptContent),
          files: [{ digest: keptPiece.digest, bytes: keptPiece.bytes }],
        },
      ],
      shows: [[1, 2]],
    });
    computer.wrote(share, { entries: run.request.entries, keys: run.made });
    store.putShown(share, oldPiece.digest, oldPiece.data);
    store.putShown(share, keptPiece.digest, keptPiece.data);
    const oldVideoPath = join(store.videoCacheFolder(share), oldContent.sha256);
    writeFileSync(oldVideoPath, oldBytes);
    expect(store.hasShown(share, oldPiece.digest)).toBe(true);
    expect(existsSync(oldVideoPath)).toBe(true);

    // Append 50 more versions showing only thing 2 (keptPiece), pushing version 1 (and thing 1) out of the 50-version window.
    for (let i = 2; i <= 51; i += 1) {
      const kept = computer.share(share)!;
      const nextRun = new SharedRun({
        share,
        book: kept.book,
        keys: computer.keys(share),
        own,
        at: () => "2026-12-29T10:01:00.000Z",
      });
      nextRun.version({ file: dummyFile(i), shows: [[2, 2]] });
      computer.wrote(share, { entries: nextRun.request.entries, keys: nextRun.made });
    }

    // Active share sweep prunes oldPiece (no longer in book.things) while keeping keptPiece!
    computer.sweep(new Set([share]), { needs: () => false, shown: () => new Set() });
    expect(store.hasShown(share, oldPiece.digest)).toBe(false);
    expect(store.hasShown(share, keptPiece.digest)).toBe(true);
  });

  it("caches verified media by stat fingerprint for routine status reads while detecting mutations and honoring fresh verification", async () => {
    const folder = mkdtempSync(join(tmpdir(), "octant-shared-verify-cache-"));
    cleanUp.push(() => rmSync(folder, { recursive: true, force: true }));
    const store = new SharedStore(folder);
    cleanUp.push(() => store.close());

    const share = "5".repeat(32);
    const bytes = Buffer.from("verified-picture-payload-bytes");
    const secret = newSharedSecret();
    const content = { sha256: sharedDigestOf(bytes), bytes: bytes.byteLength, secret };
    const piece = lockSharedPiece(share, content, 0, bytes);
    store.putShown(share, piece.digest, piece.data);

    // Wait past the 50ms racy-stat guard so mtime and ctime are settled before caching.
    const piecePath = join(folder, "shown", share, piece.digest);
    await new Promise((resolve) => setTimeout(resolve, 65));

    const shown: SharedKeptShown = {
      thing: 1,
      name: "picture:cached",
      sha256: content.sha256,
      bytes: content.bytes,
      secret,
      files: [{ digest: piece.digest, bytes: piece.bytes }],
    };

    const readSpy = vi.spyOn(store, "shown");
    // First call verifies from disk and populates cache.
    expect(isSharedShownCachedLocally(store, share, shown)).toBe(true);
    expect(readSpy).toHaveBeenCalledTimes(1);

    // Routine subsequent call uses the stat-fingerprinted cache with zero file reads.
    expect(isSharedShownCachedLocally(store, share, shown)).toBe(true);
    expect(readSpy).toHaveBeenCalledTimes(1);

    // Authoritative fresh verification always reads and checks from disk.
    expect(isSharedShownCachedLocally(store, share, shown, undefined, { fresh: true })).toBe(true);
    expect(readSpy).toHaveBeenCalledTimes(2);

    // Corrupting the cached file on disk (even with identical byte length) invalidates the cache.
    const corrupt = Buffer.from(piece.data);
    corrupt[0] = (corrupt[0] ?? 0) ^ 0xff;
    writeFileSync(piecePath, corrupt);
    expect(isSharedShownCachedLocally(store, share, shown)).toBe(false);

    // With syncBudget limit 0 on a brand-new unverified piece, synchronous reads are skipped.
    const bigBytes = Buffer.from("another-unverified-payload");
    const bigSecret = newSharedSecret();
    const bigContent = {
      sha256: sharedDigestOf(bigBytes),
      bytes: bigBytes.byteLength,
      secret: bigSecret,
    };
    const bigPiece = lockSharedPiece(share, bigContent, 0, bigBytes);
    store.putShown(share, bigPiece.digest, bigPiece.data);
    const bigShown: SharedKeptShown = {
      thing: 2,
      name: "video:big",
      sha256: bigContent.sha256,
      bytes: bigContent.bytes,
      secret: bigSecret,
      files: [{ digest: bigPiece.digest, bytes: bigPiece.bytes }],
    };
    readSpy.mockClear();
    expect(
      isSharedShownCachedLocally(store, share, bigShown, undefined, {
        syncBudget: { spent: 0, limit: 0 },
      }),
    ).toBe(true);
    expect(readSpy).not.toHaveBeenCalled();
  });

  it("charges partially downloaded multi-piece assets against the fetch budget as pieces arrive", async () => {
    const folder = mkdtempSync(join(tmpdir(), "octant-shared-partial-budget-"));
    cleanUp.push(() => rmSync(folder, { recursive: true, force: true }));
    const store = new SharedStore(folder);
    cleanUp.push(() => store.close());

    const share = "6".repeat(32);
    const BUDGET = 8 * 1024 * 1024;
    const ASSET_BYTES = 5 * 1024 * 1024; // 2 pieces (piece 0 + remainder piece 1)
    const filesByDigest = new Map<string, Buffer>();
    const assets: SharedKeptShown[] = [];
    let firstPieceSize = 0;

    for (let i = 0; i < 3; i += 1) {
      const payload = Buffer.alloc(ASSET_BYTES, i + 1);
      const secret = newSharedSecret();
      const content = { sha256: sharedDigestOf(payload), bytes: payload.byteLength, secret };
      const piece0Len = sharedPieceBytes(content, 0);
      firstPieceSize = piece0Len;
      const piece0 = lockSharedPiece(share, content, 0, payload.subarray(0, piece0Len));
      const piece1 = lockSharedPiece(share, content, 1, payload.subarray(piece0Len));
      // Only piece 0 is served; piece 1 fails on every asset.
      filesByDigest.set(piece0.digest, piece0.data);
      assets.push({
        thing: i + 1,
        name: `picture:partial-${String(i)}`,
        sha256: content.sha256,
        bytes: content.bytes,
        secret,
        files: [
          { digest: piece0.digest, bytes: piece0.bytes },
          { digest: piece1.digest, bytes: piece1.bytes },
        ],
      });
    }

    let spent = 0;
    let totalServedBytes = 0;
    const client = {
      file: async (_s: string, digest: string) => {
        const found = filesByDigest.get(digest);
        if (found === undefined)
          return { status: "refused" as const, kind: "unavailable" as const };
        totalServedBytes += found.byteLength;
        return { status: "ok" as const, value: found };
      },
    } as never;

    const source = {
      share,
      canFetch: true,
      shows: new Map(assets.map((each) => [each.name, each])),
    };

    for (const shown of assets) {
      const remaining = BUDGET - spent;
      if (remaining <= 0) break;
      const missingLocked = shown.files.reduce(
        (sum, f) => (store.shownStat(share, f.digest)?.size === f.bytes ? sum : sum + f.bytes),
        0,
      );
      if (Math.min(shown.bytes, missingLocked) > remaining) continue;
      await verifyAndCacheSharedShown({ client, store }, source, shown, {
        freeReserveBytes: 0,
        maxFetchBytes: remaining,
        onPieceFetched: (bytes) => {
          spent += bytes;
        },
      });
    }

    // Piece 0 of asset 0 (~4 MiB) was charged immediately, blocking assets 1 and 2 from fetching!
    expect(spent).toBe(firstPieceSize);
    expect(spent).toBeLessThanOrEqual(BUDGET);
    expect(totalServedBytes).toBeLessThan(5 * 1024 * 1024);

    // Cache-write failures (e.g. ENOSPC in putShown) MUST still charge downloaded bytes
    // before failing so retries can never bypass the 8 MB budget.
    const writeFailFolder = mkdtempSync(join(tmpdir(), "octant-shared-writefail-budget-"));
    cleanUp.push(() => rmSync(writeFailFolder, { recursive: true, force: true }));
    const writeFailStore = new SharedStore(writeFailFolder);
    cleanUp.push(() => writeFailStore.close());
    const putSpy = vi.spyOn(writeFailStore, "putShown").mockImplementation(() => {
      throw new Error("ENOSPC");
    });

    let writeFailSpent = 0;
    let writeFailServed = 0;
    const writeFailClient = {
      file: async (_s: string, digest: string) => {
        const found = filesByDigest.get(digest);
        if (found === undefined)
          return { status: "refused" as const, kind: "unavailable" as const };
        writeFailServed += found.byteLength;
        return { status: "ok" as const, value: found };
      },
    } as never;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      for (const shown of assets) {
        const remaining = BUDGET - writeFailSpent;
        if (remaining <= 0) break;
        const missingLocked = shown.files.reduce(
          (sum, f) =>
            writeFailStore.shownStat(share, f.digest)?.size === f.bytes ? sum : sum + f.bytes,
          0,
        );
        if (Math.min(shown.bytes, missingLocked) > remaining) continue;
        const outcome = await verifyAndCacheSharedShown(
          { client: writeFailClient, store: writeFailStore },
          source,
          shown,
          {
            freeReserveBytes: 0,
            maxFetchBytes: remaining,
            onPieceFetched: (bytes) => {
              writeFailSpent += bytes;
            },
          },
        );
        if (outcome === "no-room") break;
      }
    }
    putSpy.mockRestore();
    expect(writeFailSpent).toBe(firstPieceSize);
    expect(writeFailSpent).toBeLessThanOrEqual(BUDGET);
    expect(writeFailServed).toBeLessThan(5 * 1024 * 1024);
  });

  it("yields to the event loop across batches of single-piece assets during async and background verification", async () => {
    const folder = mkdtempSync(join(tmpdir(), "octant-shared-yield-"));
    cleanUp.push(() => rmSync(folder, { recursive: true, force: true }));
    const store = new SharedStore(folder);
    cleanUp.push(() => store.close());

    const share = "7".repeat(32);
    const workId = "work-yield-test";
    const shows: SharedKeptShown[] = [];
    for (let i = 0; i < 16; i += 1) {
      const bytes = Buffer.alloc(1024 * 1024, i + 10);
      const secret = newSharedSecret();
      const content = { sha256: sharedDigestOf(bytes), bytes: bytes.byteLength, secret };
      const piece = lockSharedPiece(share, content, 0, bytes);
      store.putWorkShown(workId, piece.digest, piece.data);
      shows.push({
        thing: i + 1,
        name: `picture:batch-${String(i)}`,
        sha256: content.sha256,
        bytes: content.bytes,
        secret,
        files: [{ digest: piece.digest, bytes: piece.bytes }],
      });
    }

    const work = {
      workId,
      share,
      kind: "unsent" as const,
      title: "Batch",
      writtenAt: "2026-12-29T10:00:00.000Z",
      keptAt: "2026-12-29T10:00:00.000Z",
      artifact: sampleArtifact,
      shows,
    };

    // 1. Async page inspection yields between single-piece assets so a scheduled timer fires mid-batch.
    let readsAtTimer = 0;
    let totalReads = 0;
    const workSpy = vi.spyOn(store, "workShown").mockImplementation((w, d) => {
      totalReads += 1;
      return SharedStore.prototype.workShown.call(store, w, d);
    });
    const timerPromise = new Promise<void>((resolve) => {
      setTimeout(() => {
        readsAtTimer = totalReads;
        resolve();
      }, 0);
    });
    const missing = await inspectWorkMediaAsync({ store, work, canFetch: false, fresh: true });
    await timerPromise;
    expect(missing).toBeUndefined();
    expect(totalReads).toBe(16);
    expect(readsAtTimer).toBeLessThan(16);

    // 2. Background verification from syncBudget limit 0 runs serially with yields, never blocking synchronously.
    totalReads = 0;
    let bgReadsAtTimer = 0;
    const syncResult = inspectWorkMedia({
      store,
      work,
      canFetch: false,
      syncBudget: { spent: 0, limit: 0 },
    });
    expect(syncResult).toBeUndefined();
    // Zero synchronous reads during status().
    expect(totalReads).toBe(0);
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        bgReadsAtTimer = totalReads;
        resolve();
      }, 0);
    });
    expect(bgReadsAtTimer).toBeLessThan(16);
    workSpy.mockRestore();
  });
});
