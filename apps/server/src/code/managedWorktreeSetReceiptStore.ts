import { decodeProjectAction, type ProjectAction } from "@octant/contracts";
import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  unlink,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, normalize, resolve } from "node:path";
import { managedWorktreeHostScope } from "./managedWorktreeHostScope";
import {
  takeTargetClaim,
  THREAD_INDEX_DIRECTORY,
  type ManagedWorktreeSourceProvenance,
} from "./managedWorktreeReceiptStore";

/**
 * Dedicated directory for multi-repository worktree-set receipts and member
 * receipts. Kept strictly separate from `managed-worktree-receipts` because
 * `threadArtifactPurge.ts` refuses to delete any thread's worktree while an
 * unrecognized receipt shares that directory, and older builds reject extra
 * keys on single-repository receipts.
 */
export const WORKTREE_SET_RECEIPTS_DIRECTORY = "managed-worktree-set-receipts";
const RECEIPT_VERSION = 1;
/**
 * One small entry per set receipt, in a folder named for its thread, so a
 * reader that asks about one thread never opens another thread's set. Sets
 * written before the index have no entry; the host-start leftover sweep still
 * finds those by listing every set.
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REPOSITORY_ID_PATTERN = /^repo_[a-f0-9]{64}$/;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const OID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SET_STATES = ["creating", "ready", "cleanup-pending", "removed"] as const;
const SUBMODULE_STATES = ["none", "ready", "failed"] as const;

export type ManagedWorktreeSetState = (typeof SET_STATES)[number];

export interface ManagedWorktreeSetSubmoduleStatus {
  readonly state: (typeof SUBMODULE_STATES)[number];
  readonly message?: string;
  readonly updatedAt: string;
}

export interface ManagedWorktreeSetReceipt {
  readonly version: 1;
  readonly kind: "worktree-set";
  readonly setId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly projectMainRoot: string;
  readonly layoutRoot: string;
  /**
   * Canonical custom worktree base folder when this set was created under a
   * host-configured location rather than beside `projectMainRoot`. Persisted
   * so cleanup and thread purge keep recognizing the set if settings change.
   */
  readonly customWorktreeRoot?: string;
  readonly memberReceiptIds: ReadonlyArray<string>;
  readonly state: ManagedWorktreeSetState;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateManagedWorktreeSetMemberInput {
  readonly setId: string;
  readonly receiptId?: string;
  readonly relativePath: string;
  readonly label: string;
  readonly repositoryId: string;
  readonly threadId: string;
  readonly checkoutId: string;
  readonly canonicalRepositoryPath: string;
  readonly canonicalWorktreePath: string;
  readonly branchIntent: string;
  readonly refIntent: string;
  readonly expectedHead: string;
  readonly source?: ManagedWorktreeSourceProvenance;
  readonly setupRecipe?: ProjectAction;
}

export interface ManagedWorktreeSetMemberReceipt extends Omit<
  CreateManagedWorktreeSetMemberInput,
  "receiptId"
> {
  readonly version: 1;
  readonly kind: "worktree-set-member";
  readonly receiptId: string;
  readonly state: ManagedWorktreeSetState;
  readonly currentBranch?: string;
  readonly currentHead?: string;
  readonly submoduleStatus?: ManagedWorktreeSetSubmoduleStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoadedManagedWorktreeSet {
  readonly set: ManagedWorktreeSetReceipt;
  readonly members: ReadonlyArray<ManagedWorktreeSetMemberReceipt>;
}

export interface ReadyManagedWorktreeSet {
  readonly set: ManagedWorktreeSetReceipt;
  readonly primary: ManagedWorktreeSetMemberReceipt;
  readonly linked: ReadonlyArray<ManagedWorktreeSetMemberReceipt>;
  readonly members: ReadonlyArray<ManagedWorktreeSetMemberReceipt>;
}

/** A thread's sets with their members, or the one file of that thread that could not be read. */
export type ManagedWorktreeThreadSets =
  | { readonly status: "ok"; readonly sets: ReadonlyArray<LoadedManagedWorktreeSet> }
  | { readonly status: "read-failed"; readonly file: string };

export interface ManagedWorktreeSetReceiptStoreOptions {
  readonly dataDirectory: string;
  readonly clock?: () => string;
  readonly uuid?: () => string;
}

/**
 * The directory under this host's managed-worktrees folder that holds shared
 * thread folders for multi-repository worktree sets of one Code Project.
 */
export function managedWorktreeSetRoot(
  projectMainRoot: string,
  projectId: string,
  customWorktreeRoot?: string,
): string {
  const base = customWorktreeRoot ?? dirname(projectMainRoot);
  return join(base, managedWorktreeHostScope().folderName, "sets", projectId);
}

/**
 * Every directory a Code Project's worktree sets on this host may sit under
 * (including any recognized predecessor host scope folder and recorded custom
 * worktree root).
 */
export function recognizedManagedWorktreeSetRoots(
  projectMainRoot: string,
  projectId: string,
  customWorktreeRoot?: string,
): ReadonlyArray<string> {
  const bases = [dirname(projectMainRoot)];
  if (
    customWorktreeRoot !== undefined &&
    isAbsolute(customWorktreeRoot) &&
    resolve(customWorktreeRoot) !== dirname(resolve(customWorktreeRoot))
  ) {
    const resolved = resolve(customWorktreeRoot);
    if (!bases.includes(resolved)) bases.push(resolved);
  }
  return bases.flatMap((base) =>
    managedWorktreeHostScope().recognized.map((names) =>
      join(base, names.folderName, "sets", projectId),
    ),
  );
}

/**
 * The shared thread folder for one multi-repository worktree set. Each chosen
 * repository gets a linked worktree inside this folder so relative references
 * like `../lib` keep working. The shared thread folder itself is NEVER bound as
 * a write root.
 */
export function managedWorktreeSetLayoutRoot(
  projectMainRoot: string,
  projectId: string,
  threadId: string,
  customWorktreeRoot?: string,
): string {
  return join(managedWorktreeSetRoot(projectMainRoot, projectId, customWorktreeRoot), threadId);
}

export function recognizedManagedWorktreeSetLayoutRoot(
  projectMainRoot: string,
  projectId: string,
  threadId: string,
  layoutRoot: string,
  customWorktreeRoot?: string,
): boolean {
  return recognizedManagedWorktreeSetRoots(projectMainRoot, projectId, customWorktreeRoot).some(
    (root) => join(root, threadId) === layoutRoot,
  );
}

/**
 * Derives deterministic, collision-free single-segment relative folder names
 * for each chosen repository inside a shared thread folder. Preserves each
 * repository's folder basename so relative references such as `../lib` work.
 */
export function deriveSetMemberRelativePaths(
  repositories: ReadonlyArray<{ readonly canonicalRoot: string }>,
): ReadonlyArray<string> {
  const used = new Set<string>();
  return repositories.map((repo, index) => {
    const raw = basename(repo.canonicalRoot).replace(/[^A-Za-z0-9._-]/g, "-");
    const base =
      raw.length === 0 || raw === "." || raw === ".." ? `repo-${index + 1}` : raw.slice(0, 80);
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/**
 * Resolves a worktree set ONLY when the set receipt and EVERY member receipt
 * are in `ready` state and every member sits inside `layoutRoot`. A half-made,
 * cleaning-up, or partially-ready set returns `undefined` so it can never run
 * a turn or resolve confinement roots.
 */
export function readyWorktreeSet(
  loaded: LoadedManagedWorktreeSet | undefined,
): ReadyManagedWorktreeSet | undefined {
  if (loaded === undefined) return undefined;
  const { set, members } = loaded;
  if (set.state !== "ready") return undefined;
  if (members.length === 0 || members.length !== set.memberReceiptIds.length) return undefined;
  for (let index = 0; index < set.memberReceiptIds.length; index += 1) {
    const member = members[index];
    if (
      member === undefined ||
      member.receiptId !== set.memberReceiptIds[index] ||
      member.setId !== set.setId ||
      member.threadId !== set.threadId ||
      member.state !== "ready" ||
      member.canonicalWorktreePath !== join(set.layoutRoot, member.relativePath)
    ) {
      return undefined;
    }
  }
  const [primary, ...linked] = members;
  if (primary === undefined) return undefined;
  return { set, primary, linked, members };
}

function invalidSetReceipt(): Error {
  return new Error("invalid managed worktree set receipt");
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

function isSafeRelativeSegment(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    value !== "." &&
    value !== ".." &&
    !value.includes("/") &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    value.trim() === value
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

function isSetState(value: unknown): value is ManagedWorktreeSetState {
  return typeof value === "string" && SET_STATES.includes(value as ManagedWorktreeSetState);
}

function isSource(value: unknown): value is ManagedWorktreeSourceProvenance {
  if (!isRecord(value)) return false;
  if (value.mode !== "origin" && value.mode !== "local") return false;
  if (!isIntent(value.branch, 512)) return false;
  if (typeof value.resolvedHead !== "string" || !OID_PATTERN.test(value.resolvedHead)) return false;
  if (value.remoteName !== undefined && !isIntent(value.remoteName, 255)) return false;
  return value.fetchedAt === undefined || isTimestamp(value.fetchedAt);
}

function isSubmoduleStatus(value: unknown): value is ManagedWorktreeSetSubmoduleStatus {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.some((key) => key !== "state" && key !== "message" && key !== "updatedAt")) {
    return false;
  }
  if (
    typeof value.state !== "string" ||
    !SUBMODULE_STATES.includes(value.state as ManagedWorktreeSetSubmoduleStatus["state"])
  ) {
    return false;
  }
  if (value.message !== undefined && !isIntent(value.message, 512)) return false;
  return isTimestamp(value.updatedAt);
}

const requiredSetFields = [
  "version",
  "kind",
  "setId",
  "threadId",
  "projectId",
  "projectMainRoot",
  "layoutRoot",
  "memberReceiptIds",
  "state",
  "createdAt",
  "updatedAt",
] as const;

export function decodeManagedWorktreeSetReceipt(value: unknown): ManagedWorktreeSetReceipt {
  if (
    !isRecord(value) ||
    requiredSetFields.some((field) => !(field in value)) ||
    Object.keys(value).some(
      (field) =>
        !(requiredSetFields as readonly string[]).includes(field) && field !== "customWorktreeRoot",
    ) ||
    value.version !== RECEIPT_VERSION ||
    value.kind !== "worktree-set" ||
    !isUuid(value.setId) ||
    !isUuid(value.threadId) ||
    !isUuid(value.projectId) ||
    !isCanonicalPath(value.projectMainRoot) ||
    !isCanonicalPath(value.layoutRoot) ||
    (value.customWorktreeRoot !== undefined && !isCanonicalPath(value.customWorktreeRoot)) ||
    !Array.isArray(value.memberReceiptIds) ||
    value.memberReceiptIds.length < 1 ||
    value.memberReceiptIds.length > 16 ||
    !value.memberReceiptIds.every((id) => isUuid(id)) ||
    new Set(value.memberReceiptIds).size !== value.memberReceiptIds.length ||
    !isSetState(value.state) ||
    !isTimestamp(value.createdAt) ||
    !isTimestamp(value.updatedAt)
  ) {
    throw invalidSetReceipt();
  }
  return {
    version: RECEIPT_VERSION,
    kind: "worktree-set",
    setId: value.setId,
    threadId: value.threadId,
    projectId: value.projectId,
    projectMainRoot: value.projectMainRoot,
    layoutRoot: value.layoutRoot,
    ...(value.customWorktreeRoot === undefined
      ? {}
      : { customWorktreeRoot: value.customWorktreeRoot as string }),
    memberReceiptIds: [...value.memberReceiptIds],
    state: value.state,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

const requiredMemberFields = [
  "version",
  "kind",
  "setId",
  "receiptId",
  "relativePath",
  "label",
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

const optionalMemberFields = new Set([
  "source",
  "setupRecipe",
  "currentBranch",
  "currentHead",
  "submoduleStatus",
]);

export function decodeManagedWorktreeSetMemberReceipt(
  value: unknown,
): ManagedWorktreeSetMemberReceipt {
  if (
    !isRecord(value) ||
    requiredMemberFields.some((field) => !(field in value)) ||
    Object.keys(value).some(
      (field) =>
        !requiredMemberFields.includes(field as (typeof requiredMemberFields)[number]) &&
        !optionalMemberFields.has(field),
    ) ||
    value.version !== RECEIPT_VERSION ||
    value.kind !== "worktree-set-member" ||
    !isUuid(value.setId) ||
    !isUuid(value.receiptId) ||
    !isSafeRelativeSegment(value.relativePath) ||
    !isIntent(value.label, 255) ||
    typeof value.repositoryId !== "string" ||
    !REPOSITORY_ID_PATTERN.test(value.repositoryId) ||
    !isUuid(value.threadId) ||
    !isUuid(value.checkoutId) ||
    !isCanonicalPath(value.canonicalRepositoryPath) ||
    !isCanonicalPath(value.canonicalWorktreePath) ||
    !isIntent(value.branchIntent, 255) ||
    !isIntent(value.refIntent, 512) ||
    typeof value.expectedHead !== "string" ||
    !OID_PATTERN.test(value.expectedHead) ||
    !isSetState(value.state) ||
    !isTimestamp(value.createdAt) ||
    !isTimestamp(value.updatedAt) ||
    (value.source !== undefined && !isSource(value.source)) ||
    (value.currentBranch !== undefined && !isIntent(value.currentBranch, 255)) ||
    (value.currentHead !== undefined &&
      (typeof value.currentHead !== "string" || !OID_PATTERN.test(value.currentHead))) ||
    (value.submoduleStatus !== undefined && !isSubmoduleStatus(value.submoduleStatus))
  ) {
    throw invalidSetReceipt();
  }

  return {
    version: RECEIPT_VERSION,
    kind: "worktree-set-member",
    setId: value.setId,
    receiptId: value.receiptId,
    relativePath: value.relativePath,
    label: value.label,
    repositoryId: value.repositoryId,
    threadId: value.threadId,
    checkoutId: value.checkoutId,
    canonicalRepositoryPath: value.canonicalRepositoryPath,
    canonicalWorktreePath: value.canonicalWorktreePath,
    branchIntent: value.branchIntent,
    refIntent: value.refIntent,
    expectedHead: value.expectedHead,
    state: value.state,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(value.source === undefined
      ? {}
      : { source: value.source as ManagedWorktreeSourceProvenance }),
    ...(value.setupRecipe === undefined
      ? {}
      : { setupRecipe: decodeProjectAction(value.setupRecipe) }),
    ...(value.currentBranch === undefined ? {} : { currentBranch: value.currentBranch as string }),
    ...(value.currentHead === undefined ? {} : { currentHead: value.currentHead as string }),
    ...(value.submoduleStatus === undefined
      ? {}
      : { submoduleStatus: value.submoduleStatus as ManagedWorktreeSetSubmoduleStatus }),
  };
}

function canTransition(current: ManagedWorktreeSetState, next: ManagedWorktreeSetState): boolean {
  return (
    current === next ||
    (current === "creating" && (next === "ready" || next === "cleanup-pending")) ||
    (current === "ready" && next === "cleanup-pending") ||
    (current === "cleanup-pending" && next === "removed")
  );
}

export class ManagedWorktreeSetReceiptStore {
  readonly #root: string;
  readonly #clock: () => string;
  readonly #uuid: () => string;

  constructor(options: ManagedWorktreeSetReceiptStoreOptions) {
    this.#root = join(options.dataDirectory, WORKTREE_SET_RECEIPTS_DIRECTORY);
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#uuid = options.uuid ?? randomUUID;
  }

  get directory(): string {
    return this.#root;
  }

  allocateId(): string {
    return this.#uuid();
  }

  async createSet(input: {
    readonly setId?: string;
    readonly threadId: string;
    readonly projectId: string;
    readonly projectMainRoot: string;
    readonly layoutRoot: string;
    readonly customWorktreeRoot?: string;
    readonly memberReceiptIds: ReadonlyArray<string>;
  }): Promise<ManagedWorktreeSetReceipt> {
    const setId = input.setId ?? this.#uuid();
    const timestamp = this.#clock();
    const receipt = decodeManagedWorktreeSetReceipt({
      version: RECEIPT_VERSION,
      kind: "worktree-set",
      setId,
      threadId: input.threadId,
      projectId: input.projectId,
      projectMainRoot: input.projectMainRoot,
      layoutRoot: input.layoutRoot,
      ...(input.customWorktreeRoot === undefined
        ? {}
        : { customWorktreeRoot: input.customWorktreeRoot }),
      memberReceiptIds: [...input.memberReceiptIds],
      state: "creating",
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await this.#ensureRoot();
    // The index entry goes first: a crash after it leaves an entry with no set
    // receipt, which reads as nothing, never a set no index can find.
    await this.#writeIndexEntry(receipt).catch((error: unknown) => {
      throw hasErrorCode(error, "EEXIST")
        ? new Error("managed worktree set receipt already exists")
        : error;
    });
    const temporaryPath = await this.#writeTemporary(`set-${setId}`, receipt);
    try {
      await link(temporaryPath, this.#setPath(setId));
      await this.#syncRoot();
    } catch (error) {
      if (hasErrorCode(error, "EEXIST")) {
        throw new Error("managed worktree set receipt already exists");
      }
      throw error;
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
    return receipt;
  }

  async createMember(
    input: CreateManagedWorktreeSetMemberInput,
  ): Promise<ManagedWorktreeSetMemberReceipt> {
    const receiptId = input.receiptId ?? this.#uuid();
    const timestamp = this.#clock();
    const { receiptId: _ignored, ...rest } = input;
    const receipt = decodeManagedWorktreeSetMemberReceipt({
      version: RECEIPT_VERSION,
      kind: "worktree-set-member",
      receiptId,
      ...rest,
      state: "creating",
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await this.#ensureRoot();
    const temporaryPath = await this.#writeTemporary(`member-${receiptId}`, receipt);
    try {
      await this.#claimMemberTarget(temporaryPath, receipt);
      await link(temporaryPath, this.#memberPath(receiptId));
      await this.#syncRoot();
    } catch (error) {
      if (hasErrorCode(error, "EEXIST")) {
        throw new Error("managed worktree set member receipt already exists");
      }
      throw error;
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
    return receipt;
  }

  /**
   * Takes a member folder's claim for a new receipt. A claim whose receipt was
   * removed holds nothing: a creation that was rolled back is made again at the
   * same folder (a step's thread keeps its id when it is claimed again), so
   * that claim gives way once. So does a claim whose member receipt was never
   * written, while its folder does not exist: a crash between the claim and
   * the member receipt leaves it, recovery finds no member to roll back, and
   * the folder shows no checkout was made there. A live claim still refuses.
   */
  async #claimMemberTarget(
    temporaryPath: string,
    receipt: ManagedWorktreeSetMemberReceipt,
  ): Promise<void> {
    const taken = await takeTargetClaim(
      temporaryPath,
      this.#memberClaimPath(receipt),
      async (path) => {
        const parsed = await this.#readJson(path);
        if (parsed === undefined) return undefined;
        const claimed = decodeManagedWorktreeSetMemberReceipt(parsed);
        const current = await this.loadMember(claimed.receiptId);
        if (current !== undefined) {
          return current.state === "removed" ? claimed.receiptId : undefined;
        }
        return (await pathExists(claimed.canonicalWorktreePath)) ? undefined : claimed.receiptId;
      },
    );
    if (!taken) throw new Error("managed worktree set member receipt already exists");
  }

  async loadSet(setId: string): Promise<ManagedWorktreeSetReceipt | undefined> {
    if (!isUuid(setId)) throw invalidSetReceipt();
    const parsed = await this.#readJson(this.#setPath(setId));
    if (parsed === undefined) return undefined;
    const decoded = decodeManagedWorktreeSetReceipt(parsed);
    if (decoded.setId !== setId) throw invalidSetReceipt();
    return decoded;
  }

  async loadMember(receiptId: string): Promise<ManagedWorktreeSetMemberReceipt | undefined> {
    if (!isUuid(receiptId)) throw invalidSetReceipt();
    const parsed = await this.#readJson(this.#memberPath(receiptId));
    if (parsed === undefined) return undefined;
    const decoded = decodeManagedWorktreeSetMemberReceipt(parsed);
    if (decoded.receiptId !== receiptId) throw invalidSetReceipt();
    return decoded;
  }

  async listSets(
    onUnreadable?: (setId: string) => void,
  ): Promise<ReadonlyArray<ManagedWorktreeSetReceipt>> {
    let entries: string[];
    try {
      entries = await readdir(this.#root);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return [];
      throw error;
    }
    const sets: ManagedWorktreeSetReceipt[] = [];
    for (const entry of entries) {
      if (!/^set-[0-9a-f-]{36}\.json$/i.test(entry)) continue;
      try {
        const parsed = await this.#readJson(join(this.#root, entry));
        if (parsed !== undefined) sets.push(decodeManagedWorktreeSetReceipt(parsed));
      } catch {
        // Skip unreadable set receipts on listing; callers fail closed individually.
        onUnreadable?.(entry.slice("set-".length, -".json".length));
      }
    }
    return sets;
  }

  async findSetByThreadId(threadId: string): Promise<ManagedWorktreeSetReceipt | undefined> {
    const sets = await this.listSets();
    return (
      sets.find((candidate) => candidate.threadId === threadId && candidate.state !== "removed") ??
      sets.find((candidate) => candidate.threadId === threadId)
    );
  }

  async findSetByMemberReceiptId(
    receiptId: string,
  ): Promise<ManagedWorktreeSetReceipt | undefined> {
    const member = await this.loadMember(receiptId).catch(() => undefined);
    if (member === undefined) return undefined;
    return this.loadSet(member.setId).catch(() => undefined);
  }

  async loadSetWithMembers(setId: string): Promise<LoadedManagedWorktreeSet | undefined> {
    const set = await this.loadSet(setId);
    if (set === undefined) return undefined;
    const members: ManagedWorktreeSetMemberReceipt[] = [];
    for (const memberReceiptId of set.memberReceiptIds) {
      const member = await this.loadMember(memberReceiptId);
      if (member !== undefined) members.push(member);
    }
    return { set, members };
  }

  /**
   * Every set the thread's index names, with its members, reading no other
   * thread's files. An index entry whose set receipt was never linked is a
   * creation that stopped before it, and is left out. Any file of this thread
   * that cannot be read answers `read-failed` with that file.
   */
  async listSetsForThread(threadId: string): Promise<ManagedWorktreeThreadSets> {
    if (!isUuid(threadId)) return { status: "ok", sets: [] };
    const folder = join(this.#root, THREAD_INDEX_DIRECTORY, threadId);
    let entries: string[];
    try {
      entries = await readdir(folder);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return { status: "ok", sets: [] };
      return { status: "read-failed", file: folder };
    }
    const sets: LoadedManagedWorktreeSet[] = [];
    for (const entry of entries.toSorted()) {
      if (!/^[0-9a-f-]{36}\.json$/i.test(entry)) continue;
      const entryPath = join(folder, entry);
      const setId = entry.slice(0, -".json".length);
      try {
        const parsed: unknown = JSON.parse(await readFile(entryPath, "utf8"));
        if (
          !isRecord(parsed) ||
          Object.keys(parsed).length !== 3 ||
          parsed.version !== RECEIPT_VERSION ||
          parsed.threadId !== threadId ||
          parsed.setId !== setId
        ) {
          throw invalidSetReceipt();
        }
      } catch {
        return { status: "read-failed", file: entryPath };
      }
      let set: ManagedWorktreeSetReceipt | undefined;
      try {
        set = await this.loadSet(setId);
      } catch {
        return { status: "read-failed", file: this.#setPath(setId) };
      }
      if (set === undefined) continue;
      if (set.threadId !== threadId) return { status: "read-failed", file: this.#setPath(setId) };
      const members: ManagedWorktreeSetMemberReceipt[] = [];
      for (const memberReceiptId of set.memberReceiptIds) {
        try {
          const member = await this.loadMember(memberReceiptId);
          if (member !== undefined) members.push(member);
        } catch {
          return { status: "read-failed", file: this.#memberPath(memberReceiptId) };
        }
      }
      sets.push({ set, members });
    }
    return { status: "ok", sets };
  }

  async loadSetForThread(threadId: string): Promise<LoadedManagedWorktreeSet | undefined> {
    const set = await this.findSetByThreadId(threadId);
    if (set === undefined) return undefined;
    return this.loadSetWithMembers(set.setId);
  }

  async transitionSet(
    setId: string,
    state: ManagedWorktreeSetState,
  ): Promise<ManagedWorktreeSetReceipt> {
    const current = await this.loadSet(setId);
    if (current === undefined || !canTransition(current.state, state)) {
      throw new Error("invalid managed worktree set receipt transition");
    }
    if (current.state === state) return current;
    const next = decodeManagedWorktreeSetReceipt({
      ...current,
      state,
      updatedAt: this.#clock(),
    });
    await this.#replace(this.#setPath(setId), `set-${setId}`, next);
    return next;
  }

  async transitionMember(
    receiptId: string,
    state: ManagedWorktreeSetState,
  ): Promise<ManagedWorktreeSetMemberReceipt> {
    const current = await this.loadMember(receiptId);
    if (current === undefined || !canTransition(current.state, state)) {
      throw new Error("invalid managed worktree set member receipt transition");
    }
    if (current.state === state) return current;
    const next = decodeManagedWorktreeSetMemberReceipt({
      ...current,
      state,
      updatedAt: this.#clock(),
    });
    await this.#replace(this.#memberPath(receiptId), `member-${receiptId}`, next);
    return next;
  }

  async recordMemberVerifiedBranch(
    receiptId: string,
    branch: string,
    head: string,
  ): Promise<ManagedWorktreeSetMemberReceipt> {
    const current = await this.loadMember(receiptId);
    if (current === undefined || current.state === "removed") {
      throw invalidSetReceipt();
    }
    const next = decodeManagedWorktreeSetMemberReceipt({
      ...current,
      currentBranch: branch,
      currentHead: head,
      updatedAt: this.#clock(),
    });
    await this.#replace(this.#memberPath(receiptId), `member-${receiptId}`, next);
    return next;
  }

  async recordMemberSubmoduleStatus(
    receiptId: string,
    status: Omit<ManagedWorktreeSetSubmoduleStatus, "updatedAt">,
  ): Promise<ManagedWorktreeSetMemberReceipt> {
    const current = await this.loadMember(receiptId);
    if (current === undefined || current.state === "removed") {
      throw invalidSetReceipt();
    }
    const now = this.#clock();
    const next = decodeManagedWorktreeSetMemberReceipt({
      ...current,
      submoduleStatus: {
        state: status.state,
        ...(status.message === undefined ? {} : { message: status.message.slice(0, 512) }),
        updatedAt: now,
      },
      updatedAt: now,
    });
    await this.#replace(this.#memberPath(receiptId), `member-${receiptId}`, next);
    return next;
  }

  /** Every non-removed member worktree path owned by this host's sets. */
  async activeMemberWorktreePaths(): Promise<ReadonlySet<string>> {
    const owned = new Set<string>();
    const sets = await this.listSets();
    for (const set of sets) {
      if (set.state === "removed") continue;
      for (const memberReceiptId of set.memberReceiptIds) {
        const member = await this.loadMember(memberReceiptId).catch(() => undefined);
        if (member !== undefined && member.state !== "removed") {
          owned.add(member.canonicalWorktreePath);
        }
      }
    }
    return owned;
  }

  async #writeIndexEntry(set: ManagedWorktreeSetReceipt): Promise<void> {
    const folder = join(this.#root, THREAD_INDEX_DIRECTORY, set.threadId);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const metadata = await lstat(folder);
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      throw new Error("managed worktree set receipt directory is unavailable");
    }
    const temporaryPath = await this.#writeTemporary(`index-${set.setId}`, {
      version: RECEIPT_VERSION,
      threadId: set.threadId,
      setId: set.setId,
    });
    try {
      await link(temporaryPath, join(folder, `${set.setId}.json`));
      const handle = await open(folder, "r");
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }

  #setPath(setId: string): string {
    return join(this.#root, `set-${setId}.json`);
  }

  #memberPath(receiptId: string): string {
    return join(this.#root, `member-${receiptId}.json`);
  }

  #memberClaimPath(
    input: Pick<CreateManagedWorktreeSetMemberInput, "repositoryId" | "canonicalWorktreePath">,
  ): string {
    const claim = createHash("sha256")
      .update("octant.managed-worktree-set-member-claim.v1\0")
      .update(input.repositoryId)
      .update("\0")
      .update(input.canonicalWorktreePath)
      .digest("hex");
    return join(this.#root, `.claim-${claim}.json`);
  }

  async #readJson(path: string): Promise<unknown> {
    let contents: string;
    try {
      contents = await readFile(path, "utf8");
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return undefined;
      throw error;
    }
    try {
      return JSON.parse(contents);
    } catch {
      throw invalidSetReceipt();
    }
  }

  async #replace(targetPath: string, prefix: string, value: unknown): Promise<void> {
    await this.#ensureRoot();
    const temporaryPath = await this.#writeTemporary(prefix, value);
    try {
      await rename(temporaryPath, targetPath);
      await this.#syncRoot();
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }

  async #ensureRoot(): Promise<void> {
    await mkdir(this.#root, { recursive: true, mode: 0o700 });
    const metadata = await lstat(this.#root);
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      throw new Error("managed worktree set receipt directory is unavailable");
    }
    await chmod(this.#root, 0o700);
  }

  async #writeTemporary(prefix: string, value: unknown): Promise<string> {
    const path = join(this.#root, `.${prefix}.${process.pid}.${randomUUID()}.tmp`);
    const handle = await open(path, "wx", 0o600);
    try {
      await chmod(path, 0o600);
      await handle.writeFile(`${JSON.stringify(value)}\n`, "utf8");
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

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return false;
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
