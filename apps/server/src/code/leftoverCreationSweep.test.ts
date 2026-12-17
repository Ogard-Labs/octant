import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { link, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeCodeThreadId } from "@octant/contracts";
import { decodeThreadRetentionThreadId } from "@octant/contracts/thread-retention";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentRunChildBranchIntent } from "../agentRun/agentRunChildWorktreePort";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { ThreadRetentionService } from "../threadRetentionService";
import {
  hasThreadRecord,
  movedThreadBranchIntent,
  rollBackLeftoverCreations,
} from "./leftoverCreationSweep";
import { ManagedRootGrantStore } from "./managedRootGrantStore";
import { createManagedWorktreeNodePorts } from "./managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "./managedWorktreeReceiptStore";
import { ManagedWorktreeService } from "./managedWorktreeService";
import { ManagedWorktreeSetReceiptStore } from "./managedWorktreeSetReceiptStore";
import { ManagedWorktreeSetService } from "./managedWorktreeSetService";

const threadId = decodeCodeThreadId("70000000-0000-4000-8000-000000000001");
const checkoutId = "70000000-0000-4000-8000-000000000002";
const projectId = "70000000-0000-4000-8000-000000000003";
const branch = "feature/left-over";
const now = "2026-08-19T12:00:00.000Z";

let directory: string;
let connection: ReturnType<typeof openSqlite>;

function git(cwd: string, args: ReadonlyArray<string>): string {
  return execFileSync("git", [...args], { cwd, encoding: "utf8" }).trim();
}

beforeEach(async () => {
  directory = realpathSync(await mkdtemp(join(tmpdir(), "octant-leftover-")));
  connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
});

afterEach(async () => {
  connection.close();
  await rm(directory, { recursive: true, force: true });
});

async function fixture(options: { readonly branchIntent?: string } = {}) {
  const repositoryRoot = join(directory, "repository");
  mkdirSync(repositoryRoot);
  git(repositoryRoot, ["init", "-b", "main"]);
  git(repositoryRoot, ["config", "user.name", "Test"]);
  git(repositoryRoot, ["config", "user.email", "test@octant.test"]);
  writeFileSync(join(repositoryRoot, "a.txt"), "a\n");
  git(repositoryRoot, ["add", "a.txt"]);
  git(repositoryRoot, ["commit", "-m", "first"]);
  const head = git(repositoryRoot, ["rev-parse", "HEAD"]);
  const ports = createManagedWorktreeNodePorts();
  const observation = await ports.repository.observe(repositoryRoot, new AbortController().signal);
  if (observation.status !== "available") throw new Error("repository unavailable");
  const dataDirectory = join(directory, "data");
  const receipts = new ManagedWorktreeReceiptStore({ dataDirectory });
  const setReceipts = new ManagedWorktreeSetReceiptStore({ dataDirectory });
  const threadOnRecord = vi.fn((id: string) => hasThreadRecord(connection, id));
  const shared = {
    grants: new ManagedRootGrantStore(),
    ...ports,
    authority: {
      threadOnRecord,
      observeCleanupEligibility: async () => ({ status: "unavailable" as const }),
    },
  };
  const service = new ManagedWorktreeService({ ...shared, receipts });
  const setService = new ManagedWorktreeSetService({ ...shared, setReceipts });
  const branchIntent = options.branchIntent ?? branch;
  const worktree = join(directory, "worktree");
  const receiptInput = {
    repositoryId: observation.repositoryId,
    threadId: String(threadId),
    checkoutId,
    canonicalRepositoryPath: repositoryRoot,
    canonicalWorktreePath: worktree,
    branchIntent,
    refIntent: `refs/heads/${branchIntent}`,
    expectedHead: head,
  };
  git(repositoryRoot, ["worktree", "add", "-b", branchIntent, worktree, head]);
  const log = vi.fn();
  const sweep = () =>
    rollBackLeftoverCreations({
      receipts,
      setReceipts,
      service,
      setService,
      threadOnRecord,
      signal: new AbortController().signal,
      log,
    });
  return {
    repositoryRoot,
    worktree,
    receiptInput,
    receipts,
    setReceipts,
    service,
    dataDirectory,
    threadOnRecord,
    sweep,
    log,
  };
}

function journal(aggregateType: string, aggregateId: string): void {
  connection
    .prepare(
      `INSERT INTO event_journal (
        event_id, aggregate_type, aggregate_id, aggregate_version, event_name, event_version,
        correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
      ) VALUES (?, ?, ?, 1, 'fixture.planted@1', 1, ?, 'system', ?, ?, '{}', 'local')`,
    )
    .run(randomUUID(), aggregateType, aggregateId, randomUUID(), randomUUID(), now);
}

/** Records the thread, then erases it the way a person's purge does. */
async function purgeThread(): Promise<void> {
  journal("code-thread", String(threadId));
  connection
    .prepare(
      `INSERT INTO code_thread_projection (
        thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
        aggregate_version, updated_at, last_sequence
      ) VALUES (?, ?, ?, 'archived', 1, '{}', 1, ?, 1)`,
    )
    .run(String(threadId), projectId, checkoutId, now);
  const runtime = createPhase1RuntimeRegistries();
  const retention = new ThreadRetentionService({
    connection,
    journal: new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => now,
    }),
    clock: () => now,
    uuid: randomUUID,
    listWorkThreads: () => [],
    forgetWorkThread: () => undefined,
  });
  await retention.purge(
    {
      scope: {
        kind: "thread",
        mode: "code",
        threadId: decodeThreadRetentionThreadId(String(threadId)),
      },
      confirm: true,
    },
    "local-window",
  );
  expect(
    connection.prepare("SELECT 1 FROM event_journal WHERE aggregate_id = ?").get(String(threadId)),
  ).toBeUndefined();
}

describe("leftover creation checkouts at host start", () => {
  it.each(["creating", "ready", "cleanup-pending"] as const)(
    "removes the folder and branch of a %s creation no thread was made for",
    async (state) => {
      const made = await fixture();
      const receipt = await made.receipts.create(made.receiptInput);
      if (state !== "creating") await made.receipts.transition(receipt.receiptId, state);

      await made.sweep();

      expect(existsSync(made.worktree)).toBe(false);
      expect(git(made.repositoryRoot, ["branch", "--list", branch])).toBe("");
      expect((await made.receipts.load(receipt.receiptId))?.state).toBe("removed");
    },
  );

  it("frees a removed checkout's folder whose takeover a crash abandoned", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    await made.receipts.transition(receipt.receiptId, "cleanup-pending");
    await made.receipts.transition(receipt.receiptId, "removed");
    const root = join(made.dataDirectory, "managed-worktree-receipts");
    const [claim] = (await readdir(root)).filter((entry) => entry.startsWith(".claim-"));
    if (claim === undefined) throw new Error("expected the folder's claim");
    // A creator crashed while it held the right to replace the stale claim.
    await link(join(root, claim), join(root, `${claim}.taking-${receipt.receiptId}`));
    await expect(made.receipts.create(made.receiptInput)).rejects.toThrow(
      "managed worktree receipt already exists",
    );

    await made.sweep();

    await expect(made.receipts.create(made.receiptInput)).resolves.toMatchObject({
      state: "creating",
    });
    expect((await readdir(root)).some((entry) => entry.includes(".taking-"))).toBe(false);
  });

  it("removes a creation that stopped after its checkout record and before its thread", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    await made.receipts.transition(receipt.receiptId, "ready");
    journal("code-checkout", checkoutId);

    await made.sweep();

    expect(existsSync(made.worktree)).toBe(false);
  });

  it("leaves a checkout whose thread is on record", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    journal("code-thread", String(threadId));

    await made.sweep();

    expect(existsSync(made.worktree)).toBe(true);
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("creating");
  });

  it.each(["ready", "cleanup-pending"] as const)(
    "never removes a purged thread's %s checkout",
    async (state) => {
      const made = await fixture();
      const receipt = await made.receipts.create(made.receiptInput);
      await made.receipts.transition(receipt.receiptId, state);
      writeFileSync(join(made.worktree, "a.txt"), "uncommitted work\n");
      await purgeThread();

      await made.sweep();

      expect(existsSync(made.worktree)).toBe(true);
      expect((await made.receipts.load(receipt.receiptId))?.state).toBe(state);
    },
  );

  it("does not resume an archive cleanup after its thread is purged", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    await made.receipts.transition(receipt.receiptId, "cleanup-pending");
    await purgeThread();

    await expect(
      made.service.rollbackCreation(receipt.receiptId, new AbortController().signal),
    ).resolves.toEqual({ status: "refused" });
    expect(existsSync(made.worktree)).toBe(true);
  });

  it("changes nothing when the thread record cannot be read", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    made.threadOnRecord.mockImplementation(() => {
      throw new Error("journal unreadable");
    });

    await made.sweep();

    expect(existsSync(made.worktree)).toBe(true);
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("creating");
  });

  it.each([
    ["a moved conversation waiting to be activated", movedThreadBranchIntent(String(threadId))],
    ["a delegated child's own worktree", agentRunChildBranchIntent(String(threadId))],
  ])("keeps %s, which has no thread on purpose", async (_, branchIntent) => {
    const made = await fixture({ branchIntent });
    await made.receipts.create(made.receiptInput);

    await made.sweep();

    expect(existsSync(made.worktree)).toBe(true);
  });

  it("keeps a leftover someone has committed in since it was made", async () => {
    const made = await fixture();
    const receipt = await made.receipts.create(made.receiptInput);
    await made.receipts.transition(receipt.receiptId, "ready");
    git(made.worktree, ["commit", "--allow-empty", "-m", "later work"]);

    await made.sweep();

    expect(existsSync(made.worktree)).toBe(true);
    expect((await made.receipts.load(receipt.receiptId))?.state).toBe("ready");
  });

  it("keeps every member of a worktree set when someone has committed in one of them", async () => {
    const made = await fixture();
    const second = join(directory, "second");
    const secondBranch = `${branch}-second`;
    git(made.repositoryRoot, [
      "worktree",
      "add",
      "-b",
      secondBranch,
      second,
      made.receiptInput.expectedHead,
    ]);
    const setId = made.setReceipts.allocateId();
    const firstId = made.setReceipts.allocateId();
    const secondId = made.setReceipts.allocateId();
    await made.setReceipts.createSet({
      setId,
      threadId: String(threadId),
      projectId,
      projectMainRoot: made.repositoryRoot,
      layoutRoot: directory,
      memberReceiptIds: [firstId, secondId],
    });
    await made.setReceipts.createMember({
      ...made.receiptInput,
      setId,
      receiptId: firstId,
      relativePath: "worktree",
      label: "first",
    });
    await made.setReceipts.createMember({
      ...made.receiptInput,
      setId,
      receiptId: secondId,
      relativePath: "second",
      label: "second",
      canonicalWorktreePath: second,
      branchIntent: secondBranch,
      refIntent: `refs/heads/${secondBranch}`,
    });
    // Rollback goes last member first, so the untouched one would go before this one.
    git(made.worktree, ["commit", "--allow-empty", "-m", "later work"]);

    await made.sweep();

    expect(existsSync(made.worktree)).toBe(true);
    expect(existsSync(second)).toBe(true);
    expect((await made.setReceipts.loadSet(setId))?.state).toBe("creating");
  });

  it.each([
    ["a changed file", "a.txt"],
    ["an untracked file", "notes.txt"],
  ])(
    "keeps a folder holding %s even when no thread is on record, as after a database reset",
    async (_, file) => {
      const made = await fixture();
      const receipt = await made.receipts.create(made.receiptInput);
      await made.receipts.transition(receipt.receiptId, "ready");
      writeFileSync(join(made.worktree, file), "uncommitted work\n");

      await made.sweep();

      expect(existsSync(join(made.worktree, file))).toBe(true);
      expect((await made.receipts.load(receipt.receiptId))?.state).toBe("ready");
    },
  );

  it("skips and logs a receipt it cannot read, and still handles the rest", async () => {
    const made = await fixture();
    await made.receipts.create(made.receiptInput);
    const unreadable = "70000000-0000-4000-8000-000000000009";
    writeFileSync(
      join(made.dataDirectory, "managed-worktree-receipts", `${unreadable}.json`),
      "not json",
    );

    await made.sweep();

    expect(made.log).toHaveBeenCalledWith(expect.stringContaining(unreadable));
    expect(existsSync(made.worktree)).toBe(false);
  });

  it("removes a leftover worktree set no thread was made for", async () => {
    const made = await fixture();
    const setId = made.setReceipts.allocateId();
    const receiptId = made.setReceipts.allocateId();
    await made.setReceipts.createSet({
      setId,
      threadId: String(threadId),
      projectId,
      projectMainRoot: made.repositoryRoot,
      layoutRoot: directory,
      memberReceiptIds: [receiptId],
    });
    await made.setReceipts.createMember({
      ...made.receiptInput,
      setId,
      receiptId,
      relativePath: "worktree",
      label: "repository",
    });

    await made.sweep();

    expect(existsSync(made.worktree)).toBe(false);
    expect((await made.setReceipts.loadSet(setId))?.state).toBe("removed");
  });
});
