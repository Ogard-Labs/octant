import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ManagedWorktreeReceiptStore,
  readyWorktreePath,
  type CreateManagedWorktreeReceiptInput,
} from "./managedWorktreeReceiptStore";

const directories: string[] = [];
const receiptId = "50000000-0000-4000-8000-000000000001";
const createdAt = "2026-07-20T12:00:00.000Z";
const repositoryId = `repo_${"a".repeat(64)}`;
const input: CreateManagedWorktreeReceiptInput = {
  repositoryId,
  threadId: "50000000-0000-4000-8000-000000000002",
  checkoutId: "50000000-0000-4000-8000-000000000003",
  canonicalRepositoryPath: "/Users/octant/repository",
  canonicalWorktreePath: "/Users/octant/.octant-worktrees/repository/thread",
  branchIntent: "octant/thread",
  refIntent: "refs/heads/development",
  expectedHead: "a".repeat(40),
};

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function dataDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "octant-worktree-receipts-"));
  directories.push(directory);
  return directory;
}

function store(directory: string, uuid = () => receiptId) {
  return new ManagedWorktreeReceiptStore({
    dataDirectory: directory,
    clock: () => createdAt,
    uuid,
  });
}

function receiptPath(directory: string, id = receiptId): string {
  return join(directory, "managed-worktree-receipts", `${id}.json`);
}

describe("ManagedWorktreeReceiptStore", () => {
  it("writes a creating receipt atomically outside the worktree with private modes", async () => {
    const directory = await dataDirectory();
    const created = await store(directory).create(input);

    expect(created).toEqual({
      version: 1,
      receiptId,
      ...input,
      state: "creating",
      createdAt,
      updatedAt: createdAt,
    });
    expect(JSON.parse(await readFile(receiptPath(directory), "utf8"))).toEqual(created);
    expect((await stat(join(directory, "managed-worktree-receipts"))).mode & 0o777).toBe(0o700);
    expect((await stat(receiptPath(directory))).mode & 0o777).toBe(0o600);
  });

  it("persists and reloads the exact source provenance for replay", async () => {
    const directory = await dataDirectory();
    const source = {
      mode: "origin" as const,
      branch: "development",
      remoteName: "origin",
      resolvedHead: "a".repeat(40),
      fetchedAt: createdAt,
    };
    const created = await store(directory).create({ ...input, source });

    expect(created.source).toEqual(source);
    const reloaded = await new ManagedWorktreeReceiptStore({ dataDirectory: directory }).load(
      receiptId,
    );
    expect(reloaded?.source).toEqual(source);
  });

  it("ignores an interrupted temporary write and reloads committed state", async () => {
    const directory = await dataDirectory();
    const receipts = join(directory, "managed-worktree-receipts");
    await mkdir(receipts, { recursive: true, mode: 0o700 });
    await writeFile(join(receipts, `.${receiptId}.interrupted.tmp`), "partial", { mode: 0o600 });

    const created = await store(directory).create(input);
    const reloaded = await new ManagedWorktreeReceiptStore({ dataDirectory: directory }).load(
      receiptId,
    );

    expect(reloaded).toEqual(created);
  });

  it.each([
    ["malformed", "not json"],
    [
      "excess fields",
      JSON.stringify({
        version: 1,
        receiptId,
        ...input,
        state: "creating",
        createdAt,
        updatedAt: createdAt,
        unexpected: true,
      }),
    ],
  ])("fails closed for %s persisted receipts", async (_label, contents) => {
    const directory = await dataDirectory();
    const receipts = join(directory, "managed-worktree-receipts");
    await mkdir(receipts, { recursive: true, mode: 0o700 });
    await writeFile(receiptPath(directory), contents, { mode: 0o600 });

    await expect(store(directory).load(receiptId)).rejects.toThrow(
      "invalid managed worktree receipt",
    );
  });

  it("refuses receipt identity collisions without overwriting the first receipt", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    const created = await receipts.create(input);

    await expect(receipts.create({ ...input, branchIntent: "octant/other" })).rejects.toThrow(
      "already exists",
    );

    expect(await receipts.load(receiptId)).toEqual(created);
  });

  it("atomically reserves one receipt owner for each canonical managed target", async () => {
    const directory = await dataDirectory();
    const competingId = "50000000-0000-4000-8000-000000000099";

    const results = await Promise.allSettled([
      store(directory, () => receiptId).create(input),
      store(directory, () => competingId).create({
        ...input,
        checkoutId: "50000000-0000-4000-8000-000000000098",
        branchIntent: "octant/competing",
      }),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
  });

  it("lets a new creation take the target of a receipt that was removed, and still refuses a live one", async () => {
    const directory = await dataDirectory();
    const secondId = "50000000-0000-4000-8000-000000000002";
    const ids = [receiptId, secondId, "50000000-0000-4000-8000-000000000003"];
    const receipts = store(directory, () => ids.shift() ?? receiptId);
    await receipts.create(input);
    await receipts.transition(receiptId, "cleanup-pending");
    await receipts.transition(receiptId, "removed");

    // A rolled-back creation of the thread is made again at the same folder.
    const again = await receipts.create(input);
    expect(again).toMatchObject({ receiptId: secondId, state: "creating" });
    expect(
      await receipts.findActive({ ...input, canonicalWorktreePath: input.canonicalWorktreePath }),
    ).toMatchObject({ receiptId: secondId });
    await expect(receipts.create(input)).rejects.toThrow("already exists");
    expect(await receipts.load(receiptId)).toMatchObject({ state: "removed" });
  });

  it("lets only one of several creations at once take the target of a receipt that was removed", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    await receipts.create(input);
    await receipts.transition(receiptId, "cleanup-pending");
    await receipts.transition(receiptId, "removed");

    const ids = Array.from(
      { length: 8 },
      (_, index) => `50000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
    );
    const outcomes = await Promise.allSettled(
      ids.map((id) => store(directory, () => id).create(input)),
    );

    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  });

  it("allows only forward lifecycle transitions and persists them across reload", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    await receipts.create(input);

    await expect(receipts.transition(receiptId, "ready")).resolves.toMatchObject({
      state: "ready",
    });
    await expect(receipts.transition(receiptId, "cleanup-pending")).resolves.toMatchObject({
      state: "cleanup-pending",
    });
    await expect(receipts.transition(receiptId, "removed")).resolves.toMatchObject({
      state: "removed",
    });
    await expect(receipts.transition(receiptId, "ready")).rejects.toThrow(
      "invalid managed worktree receipt transition",
    );
    await expect(
      new ManagedWorktreeReceiptStore({ dataDirectory: directory }).load(receiptId),
    ).resolves.toMatchObject({
      state: "removed",
    });
  });

  it("keeps an imported receipt's mark on every write and never lets it head for removal", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    await receipts.create(input);
    const file = receiptPath(directory);
    const stored = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    await writeFile(file, `${JSON.stringify({ ...stored, importedFrom: "octant" })}\n`);

    await expect(receipts.transition(receiptId, "ready")).resolves.toMatchObject({
      importedFrom: "octant",
    });
    await expect(
      receipts.recordVerifiedBranch(receiptId, "octant/other", "b".repeat(40)),
    ).resolves.toMatchObject({ importedFrom: "octant" });
    await expect(receipts.transition(receiptId, "cleanup-pending")).rejects.toThrow(
      "never cleaned up",
    );
    await expect(
      receipts.beginReclaim(receiptId, { branch: "octant/other", head: "b".repeat(40) }),
    ).rejects.toThrow("never cleaned up");
    await expect(receipts.load(receiptId)).resolves.toMatchObject({
      state: "ready",
      importedFrom: "octant",
    });
  });

  it("decodes a receipt written before the imported mark existed", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    await receipts.create(input);
    expect((await receipts.load(receiptId))?.importedFrom).toBeUndefined();
  });

  it("records the verified branch and head a host switch landed on, never the owned intent", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    await receipts.create(input);

    const recorded = await receipts.recordVerifiedBranch(
      receiptId,
      "octant/switched",
      "b".repeat(40),
    );
    expect(recorded.currentBranch).toBe("octant/switched");
    expect(recorded.currentHead).toBe("b".repeat(40));
    // The owned branch, its deletion intent, and the minted head never move
    // with the switch — those are the fields a discard must still match.
    expect(recorded.branchIntent).toBe(input.branchIntent);
    expect(recorded.refIntent).toBe(input.refIntent);
    expect(recorded.expectedHead).toBe(input.expectedHead);

    await expect(
      new ManagedWorktreeReceiptStore({ dataDirectory: directory }).load(receiptId),
    ).resolves.toMatchObject({
      currentBranch: "octant/switched",
      currentHead: "b".repeat(40),
    });

    await expect(receipts.recordVerifiedBranch(receiptId, "", "b".repeat(40))).rejects.toThrow(
      "invalid managed worktree receipt",
    );
    await expect(
      receipts.recordVerifiedBranch(
        "99999999-0000-4000-8000-000000000099",
        "octant/x",
        "b".repeat(40),
      ),
    ).rejects.toThrow("invalid managed worktree receipt");
  });

  it("finds one exact active receipt for crash recovery and fails closed on conflict", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    const created = await receipts.create(input);

    await expect(receipts.findActive(input)).resolves.toEqual(created);
    await expect(receipts.findActive({ ...input, branchIntent: "octant/other" })).rejects.toThrow(
      "conflicting",
    );
  });

  it("enforces private modes on existing receipt directories and receipt files", async () => {
    const directory = await dataDirectory();
    const receipts = join(directory, "managed-worktree-receipts");
    await mkdir(receipts, { recursive: true, mode: 0o755 });
    await store(directory).create(input);

    expect((await stat(receipts)).mode & 0o777).toBe(0o700);
    expect((await stat(receiptPath(directory))).mode & 0o777).toBe(0o600);
  });

  describe("a cleanup that can be undone", () => {
    const record = { branch: "octant/thread", head: "c".repeat(40) };

    it("keeps how to restore across a restart and spends it once the checkout is back", async () => {
      const directory = await dataDirectory();
      const receipts = store(directory);
      await receipts.create(input);
      await receipts.transition(receiptId, "ready");
      const pending = await receipts.beginReclaim(receiptId, record);
      expect(pending).toMatchObject({ state: "cleanup-pending", reclaim: record });
      // Repeating it with the same record continues an interrupted cleanup.
      await expect(receipts.beginReclaim(receiptId, record)).resolves.toEqual(pending);

      const afterRestart = store(directory);
      await afterRestart.transition(receiptId, "reclaimed");
      expect(await store(directory).load(receiptId)).toMatchObject({
        state: "reclaimed",
        reclaim: record,
      });
      await afterRestart.transition(receiptId, "restoring");
      expect(await afterRestart.load(receiptId)).toMatchObject({
        state: "restoring",
        reclaim: record,
      });
      const restored = await afterRestart.transition(receiptId, "ready");
      expect(restored.state).toBe("ready");
      expect(restored.reclaim).toBeUndefined();
      expect(JSON.parse(await readFile(receiptPath(directory), "utf8"))).not.toHaveProperty(
        "reclaim",
      );
    });

    it("records when the checkout became usable again after a restore or an abandoned cleanup, and for nothing else", async () => {
      const directory = await dataDirectory();
      const later = "2026-07-21T12:00:00.000Z";
      const receipts = new ManagedWorktreeReceiptStore({
        dataDirectory: directory,
        clock: () => later,
        uuid: () => receiptId,
      });
      await receipts.create(input);
      const first = await receipts.transition(receiptId, "ready");
      expect(first.readyAgainAt).toBeUndefined();
      await receipts.beginReclaim(receiptId, record);
      const abandoned = await receipts.abortReclaim(receiptId);
      expect(abandoned.readyAgainAt).toBe(later);

      const other = await dataDirectory();
      const written = store(other);
      await written.create(input);
      await written.transition(receiptId, "ready");
      await written.beginReclaim(receiptId, record);
      await written.transition(receiptId, "reclaimed");
      await written.transition(receiptId, "restoring");
      const restoredAt = new ManagedWorktreeReceiptStore({
        dataDirectory: other,
        clock: () => later,
        uuid: () => receiptId,
      });
      expect((await restoredAt.transition(receiptId, "ready")).readyAgainAt).toBe(later);
      const switched = await restoredAt.recordVerifiedBranch(receiptId, "octant/x", "d".repeat(40));
      expect(switched.readyAgainAt).toBe(later);
    });

    it("refuses a different record for a cleanup already under way, and any step that skips one", async () => {
      const directory = await dataDirectory();
      const receipts = store(directory);
      await receipts.create(input);
      await receipts.transition(receiptId, "ready");
      await receipts.beginReclaim(receiptId, record);
      await expect(
        receipts.beginReclaim(receiptId, { ...record, head: "d".repeat(40) }),
      ).rejects.toThrow("invalid managed worktree receipt transition");
      await expect(receipts.transition(receiptId, "restoring")).rejects.toThrow(
        "invalid managed worktree receipt transition",
      );
      await receipts.transition(receiptId, "reclaimed");
      await expect(receipts.transition(receiptId, "removed")).rejects.toThrow(
        "invalid managed worktree receipt transition",
      );
      await expect(receipts.transition(receiptId, "ready")).rejects.toThrow(
        "invalid managed worktree receipt transition",
      );
    });

    it("returns an abandoned cleanup to ready, and only an abandoned one", async () => {
      const directory = await dataDirectory();
      const receipts = store(directory);
      await receipts.create(input);
      await receipts.transition(receiptId, "ready");
      await expect(receipts.abortReclaim(receiptId)).rejects.toThrow(
        "invalid managed worktree receipt transition",
      );
      await receipts.beginReclaim(receiptId, record);
      const back = await receipts.abortReclaim(receiptId);
      expect(back.state).toBe("ready");
      expect(back.reclaim).toBeUndefined();
    });

    it("fails closed on a receipt whose restore record is malformed", async () => {
      const directory = await dataDirectory();
      const receipts = store(directory);
      await receipts.create(input);
      const path = receiptPath(directory);
      const stored = JSON.parse(await readFile(path, "utf8"));
      for (const reclaim of [
        { branch: "x" },
        { branch: "x", head: "nope" },
        "x",
        { branch: "x", head: "c".repeat(40), extra: 1 },
      ]) {
        await writeFile(path, JSON.stringify({ ...stored, state: "reclaimed", reclaim }));
        await expect(receipts.load(receiptId)).rejects.toThrow("invalid managed worktree receipt");
      }
    });
  });
});

describe("a thread's receipts", () => {
  const otherThreadId = "50000000-0000-4000-8000-000000000012";
  const otherReceiptId = "50000000-0000-4000-8000-000000000011";

  it("reading a thread's receipts fails on that thread's unreadable receipt and ignores another thread's", async () => {
    const directory = await dataDirectory();
    const created = await store(directory).create(input);
    await store(directory, () => otherReceiptId).create({
      ...input,
      threadId: otherThreadId,
      checkoutId: "50000000-0000-4000-8000-000000000013",
      canonicalWorktreePath: "/Users/octant/.octant-worktrees/repository/other",
      branchIntent: "octant/other",
    });

    // Another thread's damaged receipt is never read for this thread.
    await writeFile(receiptPath(directory, otherReceiptId), "not json");
    await expect(store(directory).listForThread(input.threadId)).resolves.toEqual({
      status: "ok",
      receipts: [created],
    });

    await writeFile(receiptPath(directory), "not json");
    await expect(store(directory).listForThread(input.threadId)).resolves.toEqual({
      status: "read-failed",
      file: receiptPath(directory),
    });
  });

  it("finds nothing for a thread that never had a receipt, and nothing for an index entry whose receipt was never linked", async () => {
    const directory = await dataDirectory();
    await expect(store(directory).listForThread(input.threadId)).resolves.toEqual({
      status: "ok",
      receipts: [],
    });

    const index = join(directory, "managed-worktree-receipts", "by-thread", input.threadId);
    await mkdir(index, { recursive: true });
    await writeFile(
      join(index, `${receiptId}.json`),
      JSON.stringify({
        version: 1,
        threadId: input.threadId,
        receiptId,
        claim: `.claim-${"b".repeat(64)}.json`,
      }),
    );
    await expect(store(directory).listForThread(input.threadId)).resolves.toEqual({
      status: "ok",
      receipts: [],
    });
  });

  it("names a damaged index entry of the thread", async () => {
    const directory = await dataDirectory();
    await store(directory).create(input);
    const entry = join(
      directory,
      "managed-worktree-receipts",
      "by-thread",
      input.threadId,
      `${receiptId}.json`,
    );
    await writeFile(entry, "not json");

    await expect(store(directory).listForThread(input.threadId)).resolves.toEqual({
      status: "read-failed",
      file: entry,
    });
  });
});

describe("the folder a receipt lets a thread use", () => {
  it("is the worktree only while the receipt is ready", () => {
    const path = input.canonicalWorktreePath;
    expect(readyWorktreePath({ state: "ready", canonicalWorktreePath: path })).toBe(path);
    for (const state of [
      "creating",
      "cleanup-pending",
      "reclaimed",
      "restoring",
      "removed",
    ] as const) {
      expect(readyWorktreePath({ state, canonicalWorktreePath: path }), state).toBeUndefined();
    }
    expect(readyWorktreePath(undefined)).toBeUndefined();
  });
});
