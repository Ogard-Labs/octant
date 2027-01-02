import { randomBytes, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, onTestFinished, vi } from "vitest";
import { openSqlite } from "../../persistence/sqlitePort";
import { FileHistory, type HistoryScope } from "./fileHistory";
import { pinLocalRoot, readLocal, writeLocal } from "./localStorage";

const allowed = () => true;
const scope: HistoryScope = {
  threadId: randomUUID(),
  target: "private-account/private-item",
  grant: "private-grant",
};
function change(text: string, restoredFrom?: string) {
  return {
    operationId: randomUUID(),
    actor: "person" as const,
    turnId: randomUUID(),
    revision: randomUUID(),
    bytes: Buffer.from(text),
    ...(restoredFrom ? { restoredFrom } : {}),
  };
}
function fixture(limit?: number) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-history-")));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "history");
  const now = { value: Date.now() };
  const key = randomBytes(32);
  const record = vi.fn(() => {});
  const options = {
    directory,
    record,
    key: async () => key,
    now: () => now.value,
    ...(limit !== undefined ? { maximumBytes: limit } : {}),
  };
  const open = () => new FileHistory(options);
  return { record, root, directory, open, options, history: open(), now, key };
}

describe("private file history", () => {
  it.skipIf(process.platform !== "linux" && process.platform !== "darwin")(
    "protects the displaced version when restoring a synced report, including after restart",
    async () => {
      const { root, open, record } = fixture();
      const folder = join(root, "Jottacloud Sync");
      mkdirSync(folder);
      const local = await pinLocalRoot(folder);
      const path = "report.md";
      writeFileSync(join(folder, path), "A");
      writeFileSync(join(folder, "other"), "unrelated");
      const revision = async (text: string, restore?: string) => {
        const history = open();
        const old = await readLocal(local, path, allowed);
        const capture = change(old.bytes.toString(), restore);
        const id = await history.capture(
          scope,
          { ...capture, bytes: old.bytes, revision: old.revision },
          allowed,
        );
        const payload = restore ? await history.read(scope, restore, allowed) : Buffer.from(text);
        const saved = await writeLocal(local, path, payload, old, allowed);
        await history.confirm(scope, id, saved.revision, allowed);
        expect(readFileSync(join(folder, path), "utf8")).toBe(text);
        return id;
      };
      const a = await revision("B");
      await revision("C");
      expect(Buffer.from(await open().read(scope, a, allowed)).toString()).toBe("A");
      const c = await revision("A", a);
      await revision("C", c);
      const history = open();
      expect((await history.list(scope, allowed)).map((x) => x.phase)).toEqual([
        "restored",
        "restored",
        "confirmed",
        "confirmed",
      ]);
      expect((await history.list(scope, allowed))[0]?.restoredFrom).toBe(c);
      expect(record).toHaveBeenCalledTimes(8);
      await history.clear(scope.threadId);
      expect(await open().list(scope, allowed)).toEqual([]);
      await expect(open().read(scope, a, allowed)).rejects.toThrow();
      expect(readFileSync(join(folder, path), "utf8")).toBe("C");
      expect(readFileSync(join(folder, "other"), "utf8")).toBe("unrelated");
    },
  );

  it("keeps protected contents and bindings outside the journal and requires the key and original scope", async () => {
    const { history, options, directory, record } = fixture();
    const region = { ...scope, region: "private-region" };
    const draft = change("private paragraph");
    const id = await history.capture(region, draft, allowed);
    await history.confirm(region, id, "verified-revision", allowed);
    const [entry] = await history.list(region, allowed);
    expect(entry).toMatchObject({
      turnId: draft.turnId,
      actor: "person",
      size: draft.bytes.length,
    });
    for (const text of [
      "private paragraph",
      "private-region",
      scope.target,
      scope.grant,
      draft.turnId,
    ]) {
      expect(JSON.stringify(record.mock.calls)).not.toContain(text);
      for (const file of readdirSync(directory))
        expect(readFileSync(join(directory, file)).includes(text)).toBe(false);
    }
    for (const other of [
      scope,
      { ...region, grant: "new" },
      { ...region, threadId: randomUUID() },
      { ...region, target: "other" },
    ]) {
      expect(await history.list(other, allowed)).toEqual([]);
      await expect(history.read(other, id, allowed)).rejects.toThrow();
    }
    await expect(history.read(region, id, () => false)).rejects.toThrow();
    const locked = new FileHistory({ ...options, key: async () => randomBytes(32) });
    await expect(locked.read(region, id, allowed)).rejects.toThrow();
    await expect(locked.capture(region, change("no"), allowed)).rejects.toThrow();
    expect(Buffer.from(await history.read(region, id, allowed)).toString()).toBe(
      "private paragraph",
    );
  });

  it("keeps five prior versions, protects the restore source and expires at seven days", async () => {
    const { history, now } = fixture();
    const ids: string[] = [];
    for (const n of [0, 1, 2, 3, 4, 5]) {
      const id = await history.capture(scope, change("value" + n), allowed);
      await history.confirm(scope, id, randomUUID(), allowed);
      ids.unshift(id);
    }
    expect((await history.list(scope, allowed)).map((x) => x.id)).toEqual(ids.slice(0, 5));
    const earliest = ids.at(4) ?? "";
    const restore = await history.capture(scope, change("current", earliest), allowed);
    expect((await history.list(scope, allowed)).map((x) => x.id)).toContain(earliest);
    await history.confirm(scope, restore, randomUUID(), allowed);
    now.value += 7 * 24 * 3600 * 1000 - 1;
    expect(await history.list(scope, allowed)).toHaveLength(5);
    now.value += 1;
    expect(await history.list(scope, allowed)).toEqual([]);
    await expect(history.read(scope, restore, allowed)).rejects.toThrow();
  });

  it("bounds the host across threads and protects uncertain saves until reconciled", async () => {
    const { history, open } = fixture(8);
    const other = { ...scope, target: randomUUID(), threadId: randomUUID() };
    const id = await history.capture(scope, change("12345678"), allowed);
    await expect(history.read(scope, id, allowed)).rejects.toThrow();
    await expect(open().capture(other, change("abc"), allowed)).rejects.toThrow();
    await expect(open().capture(scope, change("same target"), allowed)).rejects.toThrow();
    await open().confirm(scope, id, randomUUID(), allowed);
    const next = await history.capture(other, change("1234"), allowed);
    expect(await history.list(scope, allowed)).toEqual([]);
    await history.discard(other, next, allowed);
    expect(await history.list(other, allowed)).toEqual([]);
    await expect(history.capture(scope, change("123456789"), allowed)).rejects.toThrow();
  });

  it("blocks protected saves on credential, journal, authorization or capture failures", async () => {
    const { options, history, record, directory } = fixture();
    expect(existsSync(directory)).toBe(false);
    await expect(history.capture(scope, change("secret"), () => false)).rejects.toThrow();
    await expect(
      new FileHistory({ ...options, key: async () => new Uint8Array() }).capture(
        scope,
        change("secret"),
        allowed,
      ),
    ).rejects.toThrow();
    expect(record).not.toHaveBeenCalled();
    record.mockImplementationOnce(() => {
      throw new Error("failed");
    });
    await expect(history.capture(scope, change("secret"), allowed)).rejects.toThrow();
    expect(await history.list(scope, allowed)).toEqual([]);
    await expect(history.capture(scope, change("secret", randomUUID()), allowed)).rejects.toThrow();
    expect(await history.list(scope, allowed)).toEqual([]);
    expect(JSON.stringify(record.mock.calls)).not.toContain("secret");
  });

  it("honors a removal in the journal even if an old private index is put back", async () => {
    const { directory, options } = fixture();
    const tombstones = new Set<string>();
    const history = new FileHistory({
      ...options,
      isRetired: (id) => tombstones.has(id),
      record: (entry) => {
        if (entry.phase === "removed") tombstones.add(entry.entryId);
      },
    });
    const id = await history.capture(scope, change("a"), allowed);
    await history.confirm(scope, id, randomUUID(), allowed, Buffer.from("b"));
    const path = join(directory, "history.sqlite");
    const copy = readFileSync(path);
    await history.clear(scope.threadId);
    writeFileSync(path, copy);
    await expect(history.read(scope, id, allowed)).rejects.toThrow();
    expect(await history.list(scope, allowed)).toEqual([]);
  });

  it("refuses corrupt contents, wrong regions, missing anchors and agent restores", async () => {
    const { directory, history } = fixture();
    const region = { ...scope, region: "one" };
    const id = await history.capture(region, change("a"), allowed);
    await history.confirm(region, id, randomUUID(), allowed);
    await expect(history.capture({ ...scope, region: "" }, change("b"), allowed)).rejects.toThrow();
    await expect(history.capture(region, change("x".repeat(65537)), allowed)).rejects.toThrow();
    await expect(
      history.capture({ ...scope, region: "two" }, change("b", id), allowed),
    ).rejects.toThrow();
    await expect(
      history.capture(region, { ...change("b", id), actor: "agent" }, allowed),
    ).rejects.toThrow();
    const database = openSqlite(join(directory, "history.sqlite"));
    try {
      database
        .prepare("UPDATE snapshots SET contents=zeroblob(length(contents)) WHERE id=?")
        .run(id);
    } finally {
      database.close();
    }
    await expect(history.read(region, id, allowed)).rejects.toThrow();
    await expect(history.capture(region, change("b", id), allowed)).rejects.toThrow();
  });

  it.skipIf(process.platform === "win32")("refuses substituted recovery directories", async () => {
    const { directory, root, history } = fixture();
    const outside = join(root, "outside");
    mkdirSync(outside);
    symlinkSync(outside, directory);
    await expect(history.capture(scope, change("secret"), allowed)).rejects.toThrow();
    expect(readdirSync(outside)).toEqual([]);
  });
});
