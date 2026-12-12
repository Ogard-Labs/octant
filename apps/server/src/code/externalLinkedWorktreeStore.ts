import {
  decodeBindingRevisionId,
  decodeCodeCheckoutId,
  decodeCodeRepositoryId,
  decodeProjectId,
  type BindingRevisionId,
  type CodeCheckoutId,
  type CodeRepositoryId,
  type ProjectId,
} from "@octant/contracts";
import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { chmod, mkdir, open, rename, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { deriveExistingWorktreeCheckoutId } from "./repositoryIdentity";

/**
 * Host-local read-only path bindings for imported outside CLI sessions that
 * ran in user-created linked Git worktrees. Kept strictly separate from
 * `managed-worktree-receipts` and `managed-worktree-set-receipts` so worktree
 * cleanup, archive reclamation, restorable cleanup, Restore, disk-cleanup
 * ownership checks, and thread-purge directory removal never touch or claim a
 * user's worktree.
 */
export const EXTERNAL_LINKED_WORKTREES_DIRECTORY = "external-linked-worktrees";

const BINDING_VERSION = 1;
const MAX_BINDING_BYTES = 16_384;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REPOSITORY_ID_PATTERN = /^repo_[a-f0-9]{64}$/;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export interface ExternalLinkedWorktreeBinding {
  readonly version: 1;
  readonly kind: "external-linked-worktree";
  readonly checkoutId: CodeCheckoutId;
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly repositoryId: CodeRepositoryId;
  readonly canonicalRepositoryPath: string;
  readonly canonicalWorktreePath: string;
  readonly createdAt: string;
}

export interface RecordExternalLinkedWorktreeInput {
  readonly checkoutId: CodeCheckoutId;
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly repositoryId: CodeRepositoryId;
  readonly canonicalRepositoryPath: string;
  readonly canonicalWorktreePath: string;
  readonly createdAt?: string;
}

export interface ExternalLinkedWorktreeStoreOptions {
  readonly dataDirectory: string;
  readonly clock?: () => string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validAbsolutePath(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && !value.includes("\0") && isAbsolute(value)
  );
}

function parseBinding(
  raw: unknown,
  expectedCheckoutId: string,
): ExternalLinkedWorktreeBinding | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.version !== BINDING_VERSION || raw.kind !== "external-linked-worktree") return undefined;
  if (
    typeof raw.checkoutId !== "string" ||
    raw.checkoutId !== expectedCheckoutId ||
    !UUID_PATTERN.test(raw.checkoutId) ||
    typeof raw.projectId !== "string" ||
    !UUID_PATTERN.test(raw.projectId) ||
    typeof raw.bindingRevisionId !== "string" ||
    !UUID_PATTERN.test(raw.bindingRevisionId) ||
    typeof raw.repositoryId !== "string" ||
    !REPOSITORY_ID_PATTERN.test(raw.repositoryId) ||
    !validAbsolutePath(raw.canonicalRepositoryPath) ||
    !validAbsolutePath(raw.canonicalWorktreePath) ||
    raw.canonicalWorktreePath === raw.canonicalRepositoryPath ||
    typeof raw.createdAt !== "string" ||
    !TIMESTAMP_PATTERN.test(raw.createdAt)
  ) {
    return undefined;
  }
  const expectedDerived = deriveExistingWorktreeCheckoutId({
    projectId: raw.projectId,
    bindingRevisionId: raw.bindingRevisionId,
    repositoryId: raw.repositoryId,
    canonicalRoot: raw.canonicalWorktreePath,
  });
  if (String(expectedDerived) !== raw.checkoutId) return undefined;
  try {
    return {
      version: BINDING_VERSION,
      kind: "external-linked-worktree",
      checkoutId: decodeCodeCheckoutId(raw.checkoutId),
      projectId: decodeProjectId(raw.projectId),
      bindingRevisionId: decodeBindingRevisionId(raw.bindingRevisionId),
      repositoryId: decodeCodeRepositoryId(raw.repositoryId),
      canonicalRepositoryPath: raw.canonicalRepositoryPath,
      canonicalWorktreePath: raw.canonicalWorktreePath,
      createdAt: raw.createdAt,
    };
  } catch {
    return undefined;
  }
}

function readBindingFileSync(
  filePath: string,
  checkoutId: string,
): ExternalLinkedWorktreeBinding | undefined {
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return undefined;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size <= 0 || info.size > MAX_BINDING_BYTES) return undefined;
    const text = readFileSync(fd, "utf8");
    const parsed: unknown = JSON.parse(text);
    return parseBinding(parsed, checkoutId);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

async function readBindingFile(
  filePath: string,
  checkoutId: string,
): Promise<ExternalLinkedWorktreeBinding | undefined> {
  let handle;
  try {
    handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return undefined;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size <= 0 || info.size > MAX_BINDING_BYTES) return undefined;
    const text = await handle.readFile("utf8");
    const parsed: unknown = JSON.parse(text);
    return parseBinding(parsed, checkoutId);
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/**
 * Host-side read-only store mapping an external linked-worktree checkout id to
 * the canonical worktree path discovered from `git worktree list --porcelain -z`.
 *
 * This store holds metadata only and never creates, modifies, reclaims, or
 * deletes any Git worktree folder or branch on disk.
 */
export class ExternalLinkedWorktreeStore {
  readonly #directory: string;
  readonly #clock: () => string;

  constructor(options: ExternalLinkedWorktreeStoreOptions) {
    this.#directory = join(options.dataDirectory, EXTERNAL_LINKED_WORKTREES_DIRECTORY);
    this.#clock = options.clock ?? (() => new Date().toISOString());
  }

  #filePath(checkoutId: string): string | undefined {
    if (!UUID_PATTERN.test(checkoutId)) return undefined;
    return join(this.#directory, `${checkoutId}.json`);
  }

  /**
   * Persists the read-only path binding for a verified user-created linked
   * worktree. Idempotent when multiple sessions from the same linked worktree
   * are imported onto the same derived `checkoutId`.
   */
  async record(input: RecordExternalLinkedWorktreeInput): Promise<ExternalLinkedWorktreeBinding> {
    const checkoutId = String(input.checkoutId);
    const filePath = this.#filePath(checkoutId);
    if (filePath === undefined) {
      throw new Error("External linked worktree checkout id is invalid.");
    }
    const candidate: ExternalLinkedWorktreeBinding = {
      version: BINDING_VERSION,
      kind: "external-linked-worktree",
      checkoutId: input.checkoutId,
      projectId: input.projectId,
      bindingRevisionId: input.bindingRevisionId,
      repositoryId: input.repositoryId,
      canonicalRepositoryPath: input.canonicalRepositoryPath,
      canonicalWorktreePath: input.canonicalWorktreePath,
      createdAt: input.createdAt ?? this.#clock(),
    };
    const validated = parseBinding(candidate, checkoutId);
    if (validated === undefined) {
      throw new Error("External linked worktree binding is invalid.");
    }
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    const existing = await readBindingFile(filePath, checkoutId);
    if (
      existing !== undefined &&
      existing.canonicalWorktreePath === validated.canonicalWorktreePath &&
      existing.canonicalRepositoryPath === validated.canonicalRepositoryPath &&
      String(existing.projectId) === String(validated.projectId) &&
      String(existing.bindingRevisionId) === String(validated.bindingRevisionId) &&
      String(existing.repositoryId) === String(validated.repositoryId)
    ) {
      return existing;
    }
    const staged = join(this.#directory, `.${checkoutId}.${randomUUID()}.tmp`);
    const payload = `${JSON.stringify(validated, null, 2)}\n`;
    const handle = await open(
      staged,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      0o600,
    );
    try {
      await handle.writeFile(payload, "utf8");
      await handle.sync();
    } catch (error) {
      await handle.close().catch(() => undefined);
      await unlink(staged).catch(() => undefined);
      throw error;
    }
    await handle.close();
    await chmod(staged, 0o600);
    await rename(staged, filePath);
    return validated;
  }

  async load(checkoutId: string): Promise<ExternalLinkedWorktreeBinding | undefined> {
    const filePath = this.#filePath(checkoutId);
    if (filePath === undefined) return undefined;
    return readBindingFile(filePath, checkoutId);
  }

  loadSync(checkoutId: string): ExternalLinkedWorktreeBinding | undefined {
    const filePath = this.#filePath(checkoutId);
    if (filePath === undefined) return undefined;
    return readBindingFileSync(filePath, checkoutId);
  }
}
