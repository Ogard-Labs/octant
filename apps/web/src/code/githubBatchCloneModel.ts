import type { GithubProfileRef, GithubRepositoryRow } from "@octant/contracts";

/**
 * Pure state helpers for multi-repository bulk cloning across connected `gh`
 * profiles. Keeps selection keys, folder-name validation, and intra-batch
 * collision detection testable without React or host I/O.
 */

const SUBFOLDER_NAME_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const RESERVED_FOLDER_NAMES = new Set([".octant-incoming", ".octant-quarantine", ".git"]);

export interface NamedDestinationFolder {
  readonly id: string;
  readonly receiptId: string;
  readonly displayName: string;
  /** True once consumed by a batch request; must be re-picked before another request. */
  readonly spent?: boolean;
}

export interface GithubBatchQueueItem {
  readonly key: string;
  readonly repository: GithubRepositoryRow;
  readonly folderName: string;
  /**
   * References `NamedDestinationFolder.id` when overridden for this repository.
   * Absent means "follow the batch's default destination".
   */
  readonly destinationId?: string;
}

export function repoSelectionKey(row: Pick<GithubRepositoryRow, "host" | "nodeId">): string {
  return `${(row.host ?? "github.com").toLowerCase()}|${row.nodeId}`;
}

export function profileKey(profile: GithubProfileRef): string {
  return `${profile.host.toLowerCase()}|${profile.login.toLowerCase()}`;
}

export function isValidSubfolderName(name: string): boolean {
  const trimmed = name.trim();
  if (!SUBFOLDER_NAME_PATTERN.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (RESERVED_FOLDER_NAMES.has(lower) || lower.endsWith(".git") || lower.endsWith(".")) {
    return false;
  }
  return true;
}

export function effectiveDestinationKey(
  item: GithubBatchQueueItem,
  defaultDestinationId: string | undefined,
): string {
  return item.destinationId ?? defaultDestinationId ?? "__managed__";
}

/**
 * Returns the keys of queued items that collide case-insensitively on the same
 * target parent folder (e.g. `orgA/docs` and `orgB/docs` both targeting `~/Repos`).
 * Items targeting the host's managed inventory never collide across different
 * owners because the server nests them under `<host>/<owner>/<name>`.
 */
export function detectBatchFolderCollisions(
  items: ReadonlyArray<GithubBatchQueueItem>,
  defaultDestinationId: string | undefined,
): ReadonlySet<string> {
  const buckets = new Map<string, Array<string>>();
  for (const item of items) {
    const destination = effectiveDestinationKey(item, defaultDestinationId);
    if (destination === "__managed__") continue;
    const normalizedName = item.folderName.trim().toLowerCase();
    if (normalizedName === "") continue;
    const bucketKey = `${destination}\0${normalizedName}`;
    const existing = buckets.get(bucketKey);
    if (existing === undefined) {
      buckets.set(bucketKey, [item.key]);
    } else {
      existing.push(item.key);
    }
  }
  const collisions = new Set<string>();
  for (const keys of buckets.values()) {
    if (keys.length > 1) {
      for (const key of keys) collisions.add(key);
    }
  }
  return collisions;
}

/**
 * Renames colliding items to `<owner>-<name>` (adding `-2`, `-3`, ... if
 * needed) so two repositories with the same name can clone cleanly into the
 * same parent folder without manual editing.
 */
export function resolveCollisionsWithOwnerPrefix(
  items: ReadonlyArray<GithubBatchQueueItem>,
  defaultDestinationId: string | undefined,
): ReadonlyArray<GithubBatchQueueItem> {
  const collisions = detectBatchFolderCollisions(items, defaultDestinationId);
  if (collisions.size === 0) return items;
  const taken = new Map<string, Set<string>>();
  for (const item of items) {
    if (collisions.has(item.key)) continue;
    const destination = effectiveDestinationKey(item, defaultDestinationId);
    if (destination === "__managed__") continue;
    let used = taken.get(destination);
    if (used === undefined) {
      used = new Set<string>();
      taken.set(destination, used);
    }
    used.add(item.folderName.trim().toLowerCase());
  }
  return items.map((item) => {
    if (!collisions.has(item.key)) return item;
    const destination = effectiveDestinationKey(item, defaultDestinationId);
    if (destination === "__managed__") return item;
    let used = taken.get(destination);
    if (used === undefined) {
      used = new Set<string>();
      taken.set(destination, used);
    }
    const rawBase = `${item.repository.owner}-${item.repository.name}`
      .slice(0, 92)
      .replace(/\.+$/, "");
    const base = rawBase === "" || rawBase.toLowerCase().endsWith(".git") ? "repo" : rawBase;
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${base}-${String(suffix)}`;
      suffix += 1;
    }
    used.add(candidate.toLowerCase());
    return { ...item, folderName: candidate };
  });
}
