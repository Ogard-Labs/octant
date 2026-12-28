import {
  decodeChildWorktreeSnapshotData,
  type ChildWorktreeSnapshotData,
  decodeProjectAction,
  type ProjectAction,
} from "@octant/contracts";
import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  unlink,
  link,
} from "node:fs/promises";
import { basename, isAbsolute, join, normalize, resolve } from "node:path";

const RECEIPTS_DIRECTORY = "managed-worktree-receipts";
/**
 * One small entry per receipt, in a folder named for its thread, so a reader
 * that asks about one thread never opens another thread's receipt. Receipts
 * written before the index have no entry; the host-start leftover sweep
 * still finds those by listing every receipt.
 */
/** The folder under each worktree receipt store that indexes receipts by thread. */
export const THREAD_INDEX_DIRECTORY = "by-thread";
const CLAIM_FILE_PATTERN = /^\.claim-[a-f0-9]{64}\.json$/;
const RECEIPT_VERSION = 1;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REPOSITORY_ID_PATTERN = /^repo_[a-f0-9]{64}$/;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const RECEIPT_STATES = [
  "creating",
  "ready",
  "cleanup-pending",
  "removed",
  "reclaimed",
  "restoring",
] as const;

export type ManagedWorktreeReceiptState = (typeof RECEIPT_STATES)[number];

export interface ManagedWorktreeSourceProvenance {
  readonly mode: "origin" | "local";
  readonly branch: string;
  readonly resolvedHead: string;
  readonly remoteName?: string;
  readonly fetchedAt?: string;
}

export interface CreateManagedWorktreeReceiptInput {
  readonly repositoryId: string;
  readonly threadId: string;
  readonly checkoutId: string;
  readonly canonicalRepositoryPath: string;
  readonly canonicalWorktreePath: string;
  /**
   * Canonical custom directory configured on this host when this worktree was
   * created outside the default sibling folder. Absent for default sibling
   * worktrees so older receipts stay byte-for-byte identical.
   */
  readonly customWorktreeRoot?: string;
  readonly branchIntent: string;
  readonly refIntent: string;
  readonly expectedHead: string;
  readonly source?: ManagedWorktreeSourceProvenance;
  readonly setupRecipe?: ProjectAction;
  readonly seed?: ChildWorktreeSnapshotData;
}

export type ManagedWorktreeReceiptLookup = Omit<
  CreateManagedWorktreeReceiptInput,
  "expectedHead" | "canonicalWorktreePath" | "customWorktreeRoot"
> & {
  /**
   * Optional worktree path filter. Omit when looking up a receipt across
   * possible host worktree locations; callers then verify the loaded receipt
   * with `recognizedManagedTargetPath(..., receipt.customWorktreeRoot)`.
   */
  readonly canonicalWorktreePath?: string;
};

/**
 * What a restorable cleanup recorded before it removed the folder: the branch
 * the worktree held and the commit it sat on. A restore brings the folder back
 * only while that branch still points at that commit.
 */
export interface ManagedWorktreeReclaim {
  readonly branch: string;
  readonly head: string;
  /**
   * Set just before this host asks Git to remove the folder. A folder with
   * tracked files missing is Git's own partial removal only after that; before
   * it, a missing file is something the person deleted while the cleanup sat
   * pending, and is theirs.
   */
  readonly removalStarted?: true;
}

export interface ManagedWorktreeReceipt extends CreateManagedWorktreeReceiptInput {
  readonly version: 1;
  readonly receiptId: string;
  readonly state: ManagedWorktreeReceiptState;
  /**
   * The branch and head the host last verified this worktree sits on. Both
   * start as the creation intent and change only when a host-authorized
   * branch switch reports the branch it actually landed on — never by an
   * external read, and never by rewriting `branchIntent`, which is the
   * branch this receipt owns and may delete.
   */
  readonly currentBranch?: string;
  readonly currentHead?: string;
  /**
   * Present from the moment a restorable cleanup begins until the checkout is
   * restored. `cleanup-pending` with it set is an interrupted restorable
   * cleanup, which only the reclaim path may finish; it is never a removal.
   */
  readonly reclaim?: ManagedWorktreeReclaim;
  /**
   * When a restore or an abandoned cleanup last handed the folder back to its
   * thread. Neither writes to the thread's own record or journal, so the
   * cleanup timer reads this to give the person a fresh window instead of
   * removing a worktree they just restored.
   */
  readonly readyAgainAt?: string;
  /**
   * Set when this receipt arrived with data imported from Octant. The folder is
   * Octant's checkout, so this host never removes it: no transition leaves the
   * receipt for a cleanup, and every write keeps the field.
   */
  readonly importedFrom?: "octant";
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** A thread's receipts, or the one file of that thread that could not be read. */
export type ManagedWorktreeThreadReceipts =
  | { readonly status: "ok"; readonly receipts: ReadonlyArray<ManagedWorktreeReceipt> }
  | { readonly status: "read-failed"; readonly file: string };

export interface ManagedWorktreeReceiptStoreOptions {
  readonly dataDirectory: string;
  readonly clock?: () => string;
  readonly uuid?: () => string;
}

const requiredReceiptFields = [
  "version",
  "receiptId",
  "repositoryId",
  "threadId",
  "checkoutId",
  "canonicalRepositoryPath",
  "canonicalWorktreePath",
  "branchIntent",
  "refIntent",
  "expectedHead",
  "state",
  "createdAt",
  "updatedAt",
] as const;

function invalidReceipt(): Error {
  return new Error("invalid managed worktree receipt");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function isCanonicalPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 4_096 &&
    !value.includes("\0") &&
    isAbsolute(value) &&
    resolve(value) === value &&
    normalize(value) === value
  );
}

function isIntent(value: unknown, maximumLength: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximumLength &&
    value.trim() === value &&
    !value.includes("\0")
  );
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !TIMESTAMP_PATTERN.test(value)) return false;
  const date = new Date(value);
  return Number.isSafeInteger(date.getTime()) && date.toISOString() === value;
}

function isState(value: unknown): value is ManagedWorktreeReceiptState {
  return typeof value === "string" && RECEIPT_STATES.includes(value as ManagedWorktreeReceiptState);
}

function isSource(value: unknown): value is ManagedWorktreeSourceProvenance {
  if (!isRecord(value)) return false;
  if (value.mode !== "origin" && value.mode !== "local") return false;
  if (!isIntent(value.branch, 512)) return false;
  if (
    typeof value.resolvedHead !== "string" ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.resolvedHead)
  ) {
    return false;
  }
  if (value.remoteName !== undefined && !isIntent(value.remoteName, 255)) return false;
  return value.fetchedAt === undefined || isTimestamp(value.fetchedAt);
}

function isReclaim(value: unknown): value is ManagedWorktreeReclaim {
  return (
    isRecord(value) &&
    Object.keys(value).length === (value.removalStarted === undefined ? 2 : 3) &&
    (value.removalStarted === undefined || value.removalStarted === true) &&
    isIntent(value.branch, 255) &&
    typeof value.head === "string" &&
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.head)
  );
}

function decodeReceipt(value: unknown): ManagedWorktreeReceipt {
  if (
    !isRecord(value) ||
    Object.keys(value).length < requiredReceiptFields.length ||
    Object.keys(value).length > requiredReceiptFields.length + 9 ||
    requiredReceiptFields.some((field) => !(field in value)) ||
    Object.keys(value).some(
      (field) =>
        !requiredReceiptFields.includes(field as (typeof requiredReceiptFields)[number]) &&
        field !== "customWorktreeRoot" &&
        field !== "source" &&
        field !== "setupRecipe" &&
        field !== "seed" &&
        field !== "currentBranch" &&
        field !== "currentHead" &&
        field !== "reclaim" &&
        field !== "readyAgainAt" &&
        field !== "importedFrom",
    ) ||
    value.version !== RECEIPT_VERSION ||
    !isUuid(value.receiptId) ||
    typeof value.repositoryId !== "string" ||
    !REPOSITORY_ID_PATTERN.test(value.repositoryId) ||
    !isUuid(value.threadId) ||
    !isUuid(value.checkoutId) ||
    !isCanonicalPath(value.canonicalRepositoryPath) ||
    !isCanonicalPath(value.canonicalWorktreePath) ||
    (value.customWorktreeRoot !== undefined && !isCanonicalPath(value.customWorktreeRoot)) ||
    !isIntent(value.branchIntent, 255) ||
    !isIntent(value.refIntent, 512) ||
    typeof value.expectedHead !== "string" ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.expectedHead) ||
    !isState(value.state) ||
    !isTimestamp(value.createdAt) ||
    !isTimestamp(value.updatedAt) ||
    (value.source !== undefined && !isSource(value.source)) ||
    (value.reclaim !== undefined && !isReclaim(value.reclaim)) ||
    (value.readyAgainAt !== undefined && !isTimestamp(value.readyAgainAt)) ||
    (value.importedFrom !== undefined && value.importedFrom !== "octant") ||
    (value.currentBranch !== undefined && !isIntent(value.currentBranch, 255)) ||
    (value.currentHead !== undefined &&
      (typeof value.currentHead !== "string" ||
        !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.currentHead)))
  ) {
    throw invalidReceipt();
  }

  return {
    version: RECEIPT_VERSION,
    receiptId: value.receiptId,
    repositoryId: value.repositoryId,
    threadId: value.threadId,
    checkoutId: value.checkoutId,
    canonicalRepositoryPath: value.canonicalRepositoryPath,
    canonicalWorktreePath: value.canonicalWorktreePath,
    ...(value.customWorktreeRoot === undefined
      ? {}
      : { customWorktreeRoot: value.customWorktreeRoot as string }),
    branchIntent: value.branchIntent,
    refIntent: value.refIntent,
    expectedHead: value.expectedHead,
    state: value.state,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(value.seed === undefined ? {} : { seed: decodeChildWorktreeSnapshotData(value.seed) }),
    ...(value.setupRecipe === undefined
      ? {}
      : { setupRecipe: decodeProjectAction(value.setupRecipe) }),
    ...(value.source === undefined
      ? {}
      : { source: value.source as ManagedWorktreeSourceProvenance }),
    ...(value.reclaim === undefined ? {} : { reclaim: value.reclaim as ManagedWorktreeReclaim }),
    ...(value.readyAgainAt === undefined ? {} : { readyAgainAt: value.readyAgainAt as string }),
    ...(value.currentBranch === undefined ? {} : { currentBranch: value.currentBranch as string }),
    ...(value.currentHead === undefined ? {} : { currentHead: value.currentHead as string }),
    ...(value.importedFrom === undefined ? {} : { importedFrom: "octant" as const }),
  };
}

/** Whether this host must leave the receipt's folder alone; see `importedFrom`. */
export function isImportedReceipt(receipt: Pick<ManagedWorktreeReceipt, "importedFrom">): boolean {
  return receipt.importedFrom === "octant";
}

function canTransition(
  current: ManagedWorktreeReceiptState,
  next: ManagedWorktreeReceiptState,
): boolean {
  return (
    current === next ||
    (current === "creating" && (next === "ready" || next === "cleanup-pending")) ||
    (current === "ready" && next === "cleanup-pending") ||
    (current === "cleanup-pending" && next === "removed") ||
    // A restorable cleanup ends in a checkout that can come back, not a removal.
    (current === "cleanup-pending" && next === "reclaimed") ||
    (current === "reclaimed" && next === "restoring") ||
    (current === "restoring" && (next === "ready" || next === "reclaimed"))
  );
}

/**
 * The folder a receipt names, only while a thread may use it. A cleaned-up,
 * restoring or cleanup-pending checkout has no folder to run in, so a reader
 * that would hand the path to a turn, a tool or a child run goes through this.
 */
export function readyWorktreePath(
  receipt: Pick<ManagedWorktreeReceipt, "state" | "canonicalWorktreePath"> | undefined,
): string | undefined {
  return receipt?.state === "ready" ? receipt.canonicalWorktreePath : undefined;
}

export class ManagedWorktreeReceiptStore {
  readonly #root: string;
  readonly #clock: () => string;
  readonly #uuid: () => string;

  constructor(options: ManagedWorktreeReceiptStoreOptions) {
    this.#root = join(options.dataDirectory, RECEIPTS_DIRECTORY);
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#uuid = options.uuid ?? randomUUID;
  }

  async create(input: CreateManagedWorktreeReceiptInput): Promise<ManagedWorktreeReceipt> {
    const receiptId = this.#uuid();
    const timestamp = this.#clock();
    const receipt = decodeReceipt({
      version: RECEIPT_VERSION,
      receiptId,
      ...input,
      state: "creating",
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await this.#ensureRoot();

    // The index entry goes first: a crash after it leaves an entry with no
    // receipt, which reads as nothing, never a receipt no index can find.
    await this.#writeIndexEntry(receipt).catch((error: unknown) => {
      throw hasErrorCode(error, "EEXIST")
        ? new Error("managed worktree receipt already exists")
        : error;
    });
    const temporaryPath = await this.#writeTemporary(receipt);
    try {
      await this.#claimTarget(temporaryPath, receipt);
      await link(temporaryPath, this.#receiptPath(receipt.receiptId));
      await this.#syncRoot();
    } catch (error) {
      if (hasErrorCode(error, "EEXIST")) {
        throw new Error("managed worktree receipt already exists");
      }
      throw error;
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
    return receipt;
  }

  /**
   * Takes the target folder's claim for a new receipt. A claim whose receipt
   * was removed holds nothing: a creation that was rolled back is made again
   * at the same folder (a step's thread keeps its id when it is claimed
   * again), so that claim gives way once. A live claim still refuses.
   */
  async #claimTarget(temporaryPath: string, receipt: ManagedWorktreeReceipt): Promise<void> {
    const taken = await takeTargetClaim(temporaryPath, this.#claimPath(receipt), async (path) => {
      const claimed = await this.#readReceipt(path);
      if (claimed === undefined) return undefined;
      const current = await this.load(claimed.receiptId);
      return (current ?? claimed).state === "removed" ? claimed.receiptId : undefined;
    });
    if (!taken) throw new Error("managed worktree receipt already exists");
  }

  /** See `removeAbandonedClaimTakeovers`; the host's start-up pass runs it. */
  removeAbandonedClaimTakeovers(): Promise<void> {
    return removeAbandonedClaimTakeovers(this.#root);
  }

  async load(receiptId: string): Promise<ManagedWorktreeReceipt | undefined> {
    if (!isUuid(receiptId)) throw invalidReceipt();
    const direct = await this.#readReceipt(this.#receiptPath(receiptId));
    if (direct !== undefined) {
      if (direct.receiptId !== receiptId) throw invalidReceipt();
      return direct;
    }
    let entries: string[];
    try {
      entries = await readdir(this.#root);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return undefined;
      throw error;
    }
    let claimed: ManagedWorktreeReceipt | undefined;
    for (const entry of entries) {
      if (!/^\.claim-[a-f0-9]{64}\.json$/.test(entry)) continue;
      const receipt = await this.#readReceipt(join(this.#root, entry));
      if (receipt?.receiptId !== receiptId) continue;
      if (claimed !== undefined) throw new Error("ambiguous managed worktree receipt");
      claimed = receipt;
    }
    return claimed;
  }

  /**
   * Every receipt the thread's index names, reading no other thread's files.
   * An index entry whose receipt was never linked is a creation that stopped
   * before its receipt existed, and is left out. Any file of this thread that
   * cannot be read answers `read-failed` with that file, so a caller never
   * mistakes an unreadable receipt for no receipt.
   */
  async listForThread(threadId: string): Promise<ManagedWorktreeThreadReceipts> {
    if (!isUuid(threadId)) return { status: "ok", receipts: [] };
    const folder = join(this.#root, THREAD_INDEX_DIRECTORY, threadId);
    let entries: string[];
    try {
      entries = await readdir(folder);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return { status: "ok", receipts: [] };
      return { status: "read-failed", file: folder };
    }
    const receipts: ManagedWorktreeReceipt[] = [];
    for (const entry of entries.toSorted()) {
      if (!/^[0-9a-f-]{36}\.json$/i.test(entry)) continue;
      const entryPath = join(folder, entry);
      let indexed: { readonly receiptId: string; readonly claim: string };
      try {
        indexed = decodeIndexEntry(
          JSON.parse(await readFile(entryPath, "utf8")),
          threadId,
          entry.slice(0, -".json".length),
        );
      } catch {
        return { status: "read-failed", file: entryPath };
      }
      const receiptPath = this.#receiptPath(indexed.receiptId);
      let receipt: ManagedWorktreeReceipt | undefined;
      try {
        receipt = await this.#readReceipt(receiptPath);
      } catch {
        return { status: "read-failed", file: receiptPath };
      }
      if (receipt === undefined) {
        // A crash between the claim and the receipt leaves only the claim.
        const claimPath = join(this.#root, indexed.claim);
        let claimed: ManagedWorktreeReceipt | undefined;
        try {
          claimed = await this.#readReceipt(claimPath);
        } catch {
          return { status: "read-failed", file: claimPath };
        }
        if (claimed?.receiptId !== indexed.receiptId) continue;
        receipt = claimed;
      }
      if (receipt.receiptId !== indexed.receiptId || receipt.threadId !== threadId) {
        return { status: "read-failed", file: receiptPath };
      }
      receipts.push(receipt);
    }
    return { status: "ok", receipts };
  }

  /**
   * The folder of every receipt that came with data imported from Octant,
   * whatever its state and whether or not a thread still points at it: each
   * names Octant's checkout, which this host never removes. A receipt that
   * cannot be read is skipped here; it names no folder this host may act on.
   */
  async importedWorktreePaths(): Promise<ReadonlySet<string>> {
    let entries: string[];
    try {
      entries = await readdir(this.#root);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return new Set();
      throw error;
    }
    const paths = new Set<string>();
    for (const entry of entries) {
      if (!/^[0-9a-f-]{36}\.json$/i.test(entry)) continue;
      const receipt = await this.#readReceipt(join(this.#root, entry)).catch(() => undefined);
      if (receipt !== undefined && isImportedReceipt(receipt)) {
        paths.add(receipt.canonicalWorktreePath);
      }
    }
    return paths;
  }

  /** Every receipt on this host. One that cannot be read is reported by id and left out. */
  async list(
    onUnreadable: (receiptId: string) => void,
  ): Promise<ReadonlyArray<ManagedWorktreeReceipt>> {
    let entries: string[];
    try {
      entries = await readdir(this.#root);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return [];
      throw error;
    }
    const receipts: ManagedWorktreeReceipt[] = [];
    for (const entry of entries) {
      if (!/^[0-9a-f-]{36}\.json$/i.test(entry)) continue;
      try {
        const receipt = await this.#readReceipt(join(this.#root, entry));
        if (receipt !== undefined) receipts.push(receipt);
      } catch {
        onUnreadable(entry.slice(0, -".json".length));
      }
    }
    return receipts;
  }

  async findActive(
    input: ManagedWorktreeReceiptLookup,
  ): Promise<ManagedWorktreeReceipt | undefined> {
    if (input.canonicalWorktreePath !== undefined) {
      const claimed = await this.#readReceipt(
        this.#claimPath({
          repositoryId: input.repositoryId,
          canonicalWorktreePath: input.canonicalWorktreePath,
        }),
      );
      if (claimed === undefined) return undefined;
      const receipt = (await this.load(claimed.receiptId)) ?? claimed;
      if (receipt !== undefined && !sameReceiptLookup(receipt, input)) {
        throw new Error("conflicting managed worktree receipt");
      }
      return receipt.state === "removed" ? undefined : receipt;
    }
    let entries: string[];
    try {
      entries = await readdir(this.#root);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return undefined;
      throw error;
    }
    let match: ManagedWorktreeReceipt | undefined;
    for (const entry of entries) {
      if (!/^[0-9a-f-]{36}\.json$/i.test(entry)) continue;
      const receipt = await this.#readReceipt(join(this.#root, entry)).catch(() => undefined);
      if (receipt === undefined || receipt.state === "removed") continue;
      if (!sameReceiptLookup(receipt, input)) continue;
      if (match !== undefined) {
        throw new Error("conflicting managed worktree receipt");
      }
      match = receipt;
    }
    return match;
  }

  async transition(
    receiptId: string,
    state: ManagedWorktreeReceiptState,
  ): Promise<ManagedWorktreeReceipt> {
    const current = await this.load(receiptId);
    if (current === undefined || !canTransition(current.state, state)) {
      throw new Error("invalid managed worktree receipt transition");
    }
    if (current.state === state) return current;
    // The backstop for a caller that did not check first: an imported folder is
    // never headed for removal.
    if (isImportedReceipt(current) && state === "cleanup-pending") {
      throw new Error("managed worktree receipt imported from Octant is never cleaned up");
    }

    // Once the checkout is back, or gone for good, the record of how to bring
    // it back is spent.
    const { reclaim: _spent, ...rest } = current;
    const kept = state === "ready" || state === "removed" ? rest : current;
    const now = this.#clock();
    // Only a restore finishing hands the folder back; a first `ready` is creation.
    const handedBack = state === "ready" && current.state === "restoring";
    const next = decodeReceipt({
      ...kept,
      state,
      updatedAt: now,
      ...(handedBack ? { readyAgainAt: now } : {}),
    });
    await this.#write(next);
    return next;
  }

  /**
   * Starts a restorable cleanup: the receipt leaves `ready`, so no turn can
   * resolve the folder, and records the branch and commit a restore must find
   * again. Repeating it with the same record continues an interrupted cleanup.
   */
  async beginReclaim(
    receiptId: string,
    reclaim: ManagedWorktreeReclaim,
  ): Promise<ManagedWorktreeReceipt> {
    const current = await this.load(receiptId);
    const sameRecord =
      current?.reclaim?.branch === reclaim.branch && current.reclaim.head === reclaim.head;
    if (
      current === undefined ||
      !(current.state === "ready" || (current.state === "cleanup-pending" && sameRecord))
    ) {
      throw new Error("invalid managed worktree receipt transition");
    }
    if (isImportedReceipt(current)) {
      throw new Error("managed worktree receipt imported from Octant is never cleaned up");
    }
    if (current.state === "cleanup-pending") return current;
    const next = decodeReceipt({
      ...current,
      state: "cleanup-pending",
      reclaim,
      updatedAt: this.#clock(),
    });
    await this.#write(next);
    return next;
  }

  /** Records that this host is about to ask Git to remove the folder; see `removalStarted`. */
  async markRemovalStarted(receiptId: string): Promise<ManagedWorktreeReceipt> {
    const current = await this.load(receiptId);
    if (current?.state !== "cleanup-pending" || current.reclaim === undefined) {
      throw new Error("invalid managed worktree receipt transition");
    }
    if (current.reclaim.removalStarted === true) return current;
    const next = decodeReceipt({
      ...current,
      reclaim: { ...current.reclaim, removalStarted: true },
      updatedAt: this.#clock(),
    });
    await this.#write(next);
    return next;
  }

  /**
   * Returns an interrupted or abandoned restorable cleanup to `ready` while
   * its folder is still there, so the thread can take turns again.
   */
  async abortReclaim(receiptId: string): Promise<ManagedWorktreeReceipt> {
    const current = await this.load(receiptId);
    if (current?.state !== "cleanup-pending" || current.reclaim === undefined) {
      throw new Error("invalid managed worktree receipt transition");
    }
    const { reclaim: _spent, ...rest } = current;
    const now = this.#clock();
    const next = decodeReceipt({ ...rest, state: "ready", updatedAt: now, readyAgainAt: now });
    await this.#write(next);
    return next;
  }

  async #write(next: ManagedWorktreeReceipt): Promise<void> {
    await this.#ensureRoot();
    const temporaryPath = await this.#writeTemporary(next);
    try {
      await rename(temporaryPath, this.#receiptPath(next.receiptId));
      await this.#syncRoot();
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }

  /**
   * Records the branch and head a host-authorized switch verified the
   * worktree now sits on. `branchIntent` — the branch this receipt owns and
   * may delete — never moves with it.
   */
  async recordVerifiedBranch(
    receiptId: string,
    branch: string,
    head: string,
  ): Promise<ManagedWorktreeReceipt> {
    const current = await this.load(receiptId);
    if (current === undefined || current.state === "removed") {
      throw new Error("invalid managed worktree receipt");
    }
    const next = decodeReceipt({
      ...current,
      currentBranch: branch,
      currentHead: head,
      updatedAt: this.#clock(),
    });
    await this.#ensureRoot();
    const temporaryPath = await this.#writeTemporary(next);
    try {
      await rename(temporaryPath, this.#receiptPath(receiptId));
      await this.#syncRoot();
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
    return next;
  }

  async #writeIndexEntry(receipt: ManagedWorktreeReceipt): Promise<void> {
    const folder = join(this.#root, THREAD_INDEX_DIRECTORY, receipt.threadId);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const metadata = await lstat(folder);
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      throw new Error("managed worktree receipt directory is unavailable");
    }
    const temporaryPath = join(
      this.#root,
      `.index-${receipt.receiptId}.${process.pid}.${randomUUID()}.tmp`,
    );
    const handle = await open(temporaryPath, "wx", 0o600);
    try {
      await chmod(temporaryPath, 0o600);
      await handle.writeFile(
        `${JSON.stringify({
          version: RECEIPT_VERSION,
          threadId: receipt.threadId,
          receiptId: receipt.receiptId,
          claim: basename(this.#claimPath(receipt)),
        })}\n`,
        "utf8",
      );
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temporaryPath, join(folder, `${receipt.receiptId}.json`));
      await syncDirectory(folder);
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }

  #receiptPath(receiptId: string): string {
    return join(this.#root, `${receiptId}.json`);
  }

  #claimPath(
    input: Pick<CreateManagedWorktreeReceiptInput, "repositoryId" | "canonicalWorktreePath">,
  ): string {
    const claim = createHash("sha256")
      .update("octant.managed-worktree-claim.v1\0")
      .update(input.repositoryId)
      .update("\0")
      .update(input.canonicalWorktreePath)
      .digest("hex");
    return join(this.#root, `.claim-${claim}.json`);
  }

  async #readReceipt(path: string): Promise<ManagedWorktreeReceipt | undefined> {
    let contents: string;
    try {
      contents = await readFile(path, "utf8");
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return undefined;
      throw error;
    }
    try {
      return decodeReceipt(JSON.parse(contents));
    } catch {
      throw invalidReceipt();
    }
  }

  async #ensureRoot(): Promise<void> {
    await mkdir(this.#root, { recursive: true, mode: 0o700 });
    const metadata = await lstat(this.#root);
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      throw new Error("managed worktree receipt directory is unavailable");
    }
    await chmod(this.#root, 0o700);
  }

  async #writeTemporary(receipt: ManagedWorktreeReceipt): Promise<string> {
    const path = join(this.#root, `.${receipt.receiptId}.${process.pid}.${randomUUID()}.tmp`);
    const handle = await open(path, "wx", 0o600);
    try {
      await chmod(path, 0o600);
      await handle.writeFile(`${JSON.stringify(receipt)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    return path;
  }

  async #syncRoot(): Promise<void> {
    const handle = await open(this.#root, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}

function decodeIndexEntry(
  value: unknown,
  threadId: string,
  receiptId: string,
): { readonly receiptId: string; readonly claim: string } {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 4 ||
    value.version !== RECEIPT_VERSION ||
    value.threadId !== threadId ||
    value.receiptId !== receiptId ||
    typeof value.claim !== "string" ||
    !CLAIM_FILE_PATTERN.test(value.claim)
  ) {
    throw invalidReceipt();
  }
  return { receiptId, claim: value.claim };
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function sameReceiptLookup(
  receipt: ManagedWorktreeReceipt,
  input: ManagedWorktreeReceiptLookup,
): boolean {
  return (
    receipt.repositoryId === input.repositoryId &&
    receipt.threadId === input.threadId &&
    receipt.checkoutId === input.checkoutId &&
    receipt.canonicalRepositoryPath === input.canonicalRepositoryPath &&
    (input.canonicalWorktreePath === undefined ||
      receipt.canonicalWorktreePath === input.canonicalWorktreePath) &&
    receipt.branchIntent === input.branchIntent &&
    receipt.refIntent === input.refIntent
  );
}

/**
 * Links a new receipt as a folder's claim, giving way to a claim whose
 * receipt `givesWay` names as holding nothing; answers whether the claim was
 * taken. Two creators can both read the same stale claim (a thread's creation
 * is not locked per thread id in the process, and a removed receipt's claim
 * outlives it), so a plain unlink and link would let each unlink the other's
 * fresh claim and both hold the folder; the loser's forced rollback would
 * then remove the winner's checkout. So the right to replace a stale claim is
 * itself a link only one creator can make, named for that receipt and made
 * from the claim as it is then; the claim is replaced only when that link
 * still holds the stale receipt. A crash while holding it leaves the claim
 * refusing, never shared, until the host's next start removes the abandoned
 * right (`removeAbandonedClaimTakeovers`).
 */
export async function takeTargetClaim(
  temporaryPath: string,
  claimPath: string,
  givesWay: (claimPath: string) => Promise<string | undefined>,
): Promise<boolean> {
  if (await linkedIfFree(temporaryPath, claimPath)) return true;
  const stale = await givesWay(claimPath);
  if (stale === undefined) return false;
  const taking = `${claimPath}.taking-${stale}`;
  try {
    if (!(await linkedIfFree(claimPath, taking))) return false;
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) throw error;
    // Another creator already removed the stale claim; the free name goes to
    // whoever links it first.
    return linkedIfFree(temporaryPath, claimPath);
  }
  try {
    if ((await givesWay(taking)) !== stale) return false;
    await unlink(claimPath).catch((error: unknown) => {
      if (!hasErrorCode(error, "ENOENT")) throw error;
    });
    return await linkedIfFree(temporaryPath, claimPath);
  } finally {
    await unlink(taking).catch(() => undefined);
  }
}

/**
 * Removes the rights to replace a stale claim that a crashed creator left in
 * a receipt folder. Each one refuses every later takeover of its stale claim,
 * so the thread id it was made for could never be created at that folder
 * again. Only safe before the host accepts commands, while no creator can
 * hold one.
 */
export async function removeAbandonedClaimTakeovers(root: string): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return;
    throw error;
  }
  for (const entry of entries) {
    if (!/^\.claim-[0-9a-f]{64}\.json\.taking-[0-9a-f-]{36}$/i.test(entry)) continue;
    await unlink(join(root, entry)).catch((error: unknown) => {
      if (!hasErrorCode(error, "ENOENT")) throw error;
    });
  }
}

async function linkedIfFree(temporaryPath: string, claimPath: string): Promise<boolean> {
  try {
    await link(temporaryPath, claimPath);
    return true;
  } catch (error) {
    if (hasErrorCode(error, "EEXIST")) return false;
    throw error;
  }
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}
