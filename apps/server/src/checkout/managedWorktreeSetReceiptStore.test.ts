import { link, mkdtemp, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ManagedWorktreeSetReceiptStore } from "./managedWorktreeSetReceiptStore";

const directories: string[] = [];
const threadId = "51000000-0000-4000-8000-000000000001";
const otherThreadId = "51000000-0000-4000-8000-000000000002";
const setId = "51000000-0000-4000-8000-000000000003";
const memberId = "51000000-0000-4000-8000-000000000004";
const otherSetId = "51000000-0000-4000-8000-000000000005";
const projectId = "51000000-0000-4000-8000-000000000006";
const createdAt = "2026-07-20T12:00:00.000Z";

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function dataDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "octant-worktree-set-receipts-"));
  directories.push(directory);
  return directory;
}

function store(directory: string) {
  return new ManagedWorktreeSetReceiptStore({ dataDirectory: directory, clock: () => createdAt });
}

async function createSet(
  receipts: ManagedWorktreeSetReceiptStore,
  input: {
    readonly setId: string;
    readonly threadId: string;
    readonly memberId: string;
    readonly layoutRoot?: string;
  },
) {
  const layoutRoot =
    input.layoutRoot ?? `/Users/octant/.octant-worktrees/sets/${projectId}/${input.threadId}`;
  const set = await receipts.createSet({
    setId: input.setId,
    threadId: input.threadId,
    projectId,
    projectMainRoot: "/Users/octant/repository",
    layoutRoot,
    memberReceiptIds: [input.memberId],
  });
  const member = await createMember(receipts, { ...input, layoutRoot });
  return { set, member };
}

function createMember(
  receipts: ManagedWorktreeSetReceiptStore,
  input: {
    readonly setId: string;
    readonly threadId: string;
    readonly memberId: string;
    readonly layoutRoot: string;
  },
) {
  return receipts.createMember({
    setId: input.setId,
    receiptId: input.memberId,
    relativePath: "repository",
    label: "repository",
    repositoryId: `repo_${"a".repeat(64)}`,
    threadId: input.threadId,
    checkoutId: "51000000-0000-4000-8000-000000000007",
    canonicalRepositoryPath: "/Users/octant/repository",
    canonicalWorktreePath: join(input.layoutRoot, "repository"),
    branchIntent: "octant/set",
    refIntent: "refs/heads/main",
    expectedHead: "a".repeat(40),
  });
}

describe("a thread's worktree sets", () => {
  it("a set is found by its thread through the index, and a damaged index names its file", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    const { set, member } = await createSet(receipts, { setId, threadId, memberId });
    await createSet(receipts, {
      setId: otherSetId,
      threadId: otherThreadId,
      memberId: "51000000-0000-4000-8000-000000000008",
    });
    // Another thread's damaged set receipt is never read for this thread.
    await writeFile(join(receipts.directory, `set-${otherSetId}.json`), "not json");

    await expect(receipts.listSetsForThread(threadId)).resolves.toEqual({
      status: "ok",
      sets: [{ set, members: [member] }],
    });

    const entry = join(receipts.directory, "by-thread", threadId, `${setId}.json`);
    await writeFile(entry, "not json");
    await expect(receipts.listSetsForThread(threadId)).resolves.toEqual({
      status: "read-failed",
      file: entry,
    });
  });

  it("names the set receipt of the thread it cannot read", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    await createSet(receipts, { setId, threadId, memberId });
    const file = join(receipts.directory, `set-${setId}.json`);
    await writeFile(file, "not json");

    await expect(receipts.listSetsForThread(threadId)).resolves.toEqual({
      status: "read-failed",
      file,
    });
  });

  it("finds no set for a thread that never had one", async () => {
    const directory = await dataDirectory();
    await expect(store(directory).listSetsForThread(threadId)).resolves.toEqual({
      status: "ok",
      sets: [],
    });
  });
});

describe("a set member folder's claim", () => {
  const againId = "51000000-0000-4000-8000-000000000009";

  it("only one of several creators takes the claim of a removed member at once", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    const layoutRoot = join(directory, "sets", threadId);
    await createSet(receipts, { setId, threadId, memberId, layoutRoot });
    await receipts.transitionMember(memberId, "cleanup-pending");
    await receipts.transitionMember(memberId, "removed");

    const ids = Array.from(
      { length: 8 },
      (_, index) => `51000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
    );
    const outcomes = await Promise.allSettled(
      ids.map((id) => createMember(receipts, { setId, threadId, memberId: id, layoutRoot })),
    );

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
  });

  it("a claim whose member receipt was never written refuses even while its folder does not exist", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    const layoutRoot = join(directory, "sets", threadId);
    await createSet(receipts, { setId, threadId, memberId, layoutRoot });
    // A live creator has linked the claim and not yet its member receipt; a
    // crash at that point leaves the same files.
    await unlink(join(receipts.directory, `member-${memberId}.json`));

    await expect(
      createMember(receipts, { setId, threadId, memberId: againId, layoutRoot }),
    ).rejects.toThrow("managed worktree set member receipt already exists");
  });

  it("a takeover a crash abandoned stops refusing the claim once the host starts again", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    const layoutRoot = join(directory, "sets", threadId);
    await createSet(receipts, { setId, threadId, memberId, layoutRoot });
    await receipts.transitionMember(memberId, "cleanup-pending");
    await receipts.transitionMember(memberId, "removed");
    const [claim] = (await readdir(receipts.directory)).filter((entry) =>
      entry.startsWith(".claim-"),
    );
    if (claim === undefined) throw new Error("expected the member's claim");
    // A creator crashed while it held the right to replace the stale claim.
    await link(
      join(receipts.directory, claim),
      join(receipts.directory, `${claim}.taking-${memberId}`),
    );
    await expect(
      createMember(receipts, { setId, threadId, memberId: againId, layoutRoot }),
    ).rejects.toThrow("managed worktree set member receipt already exists");

    await receipts.removeAbandonedClaimTakeovers();

    await expect(
      createMember(receipts, { setId, threadId, memberId: againId, layoutRoot }),
    ).resolves.toMatchObject({ receiptId: againId, state: "creating" });
    expect((await readdir(receipts.directory)).some((entry) => entry.includes(".taking-"))).toBe(
      false,
    );
  });

  it("a live member's claim refuses another receipt for its folder", async () => {
    const directory = await dataDirectory();
    const receipts = store(directory);
    const layoutRoot = join(directory, "sets", threadId);
    await createSet(receipts, { setId, threadId, memberId, layoutRoot });

    await expect(
      createMember(receipts, { setId, threadId, memberId: againId, layoutRoot }),
    ).rejects.toThrow("managed worktree set member receipt already exists");
  });
});
