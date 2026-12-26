import type {
  GithubCloneOperation,
  GithubCloneProgress,
  GithubConnectedProfile,
  GithubProfileRef,
  GithubRepositoryRow,
} from "@octant/contracts";
import { t } from "../language/translate";

const SUBFOLDER_NAME_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const RESERVED_FOLDER_NAMES = new Set([".octant-incoming", ".octant-quarantine", ".git"]);
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,37}[A-Za-z0-9])?$/;
const NAME_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;

export interface MobileDestinationFolder {
  readonly id: string;
  readonly receiptId: string;
  readonly displayName: string;
  readonly spent?: boolean;
}

export interface MobileCloneQueueItem {
  readonly key: string;
  readonly repository: GithubRepositoryRow;
  readonly folderName: string;
  readonly destinationId?: string;
}

export interface MobileRepositoryReference {
  readonly host?: string;
  readonly owner: string;
  readonly name: string;
}

export type MobileCloneRunStatus =
  | { readonly kind: "queued" }
  | { readonly kind: "running"; readonly progressMessage?: string }
  | { readonly kind: "completed"; readonly addedProject: boolean }
  | { readonly kind: "cloned-without-project" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "cancelled" };

export interface MobileCloneRunEntry {
  readonly operation: GithubCloneOperation;
  readonly status: MobileCloneRunStatus;
}

/**
 * The clones a computer still holds for an earlier batch, so reopening the
 * screen shows that batch again. A request never confirmed is left out.
 */
export function mobileClonesInFlight(
  operations: ReadonlyArray<{
    readonly operation: GithubCloneOperation;
    readonly progress?: GithubCloneProgress | undefined;
  }>,
): ReadonlyArray<MobileCloneRunEntry> {
  return operations
    .filter((entry) => IN_FLIGHT_STATES.has(entry.operation.state))
    .map((entry) => ({
      operation: entry.operation,
      status: mobileCloneStatusOf(entry.operation, entry.progress),
    }));
}

/**
 * Where a batch stands when its confirm came back refused, unreadable, or not
 * at all. The computer may still have queued part of it: it starts what it
 * queued before a journal write failed, and a lost answer hides a batch it
 * took whole. A repository the computer took is followed from its record; one
 * still waiting for confirmation, or missing, fails with `message`. Without
 * the computer's list (`undefined`), every queued entry fails.
 */
export function settleUnansweredMobileBatch(
  entries: ReadonlyArray<MobileCloneRunEntry>,
  onComputer:
    | ReadonlyArray<{
        readonly operation: GithubCloneOperation;
        readonly progress?: GithubCloneProgress | undefined;
      }>
    | undefined,
  message: string,
): ReadonlyArray<MobileCloneRunEntry> {
  const byId = new Map(onComputer?.map((entry) => [entry.operation.requestId, entry]));
  return entries.map((entry): MobileCloneRunEntry => {
    if (entry.status.kind !== "queued") return entry;
    const taken = byId.get(entry.operation.requestId);
    if (taken === undefined || taken.operation.state === "awaiting-confirmation") {
      return { ...entry, status: { kind: "failed", message } };
    }
    return {
      operation: taken.operation,
      status: mobileCloneStatusOf(taken.operation, taken.progress),
    };
  });
}

const IN_FLIGHT_STATES: ReadonlySet<GithubCloneOperation["state"]> = new Set([
  "queued",
  "reserved",
  "cloning",
  "verifying",
  "attaching",
]);

export function mobileRepoKey(row: Pick<GithubRepositoryRow, "host" | "nodeId">): string {
  return `${(row.host ?? "github.com").toLowerCase()}|${row.nodeId}`;
}

export function mobileProfileKey(profile: Pick<GithubProfileRef, "host" | "login">): string {
  return `${profile.host.toLowerCase()}|${profile.login.toLowerCase()}`;
}

export function mobileProfileLabel(
  profile: Pick<GithubConnectedProfile, "host" | "login">,
): string {
  return profile.host === "github.com" ? profile.login : `${profile.login} · ${profile.host}`;
}

export function isValidMobileSubfolderName(name: string): boolean {
  const trimmed = name.trim();
  if (!SUBFOLDER_NAME_PATTERN.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (RESERVED_FOLDER_NAMES.has(lower) || lower.endsWith(".git") || lower.endsWith(".")) {
    return false;
  }
  return true;
}

export function detectMobileFolderCollisions(
  items: ReadonlyArray<MobileCloneQueueItem>,
  defaultDestinationId: string | undefined,
): ReadonlySet<string> {
  const buckets = new Map<string, Array<string>>();
  for (const item of items) {
    const target = item.destinationId ?? defaultDestinationId;
    if (target === undefined) continue;
    const normalized = item.folderName.trim().toLowerCase();
    if (normalized === "") continue;
    const bucketKey = `${target}\0${normalized}`;
    const existing = buckets.get(bucketKey);
    if (existing === undefined) buckets.set(bucketKey, [item.key]);
    else existing.push(item.key);
  }
  const collisions = new Set<string>();
  for (const keys of buckets.values()) {
    if (keys.length > 1) {
      for (const key of keys) collisions.add(key);
    }
  }
  return collisions;
}

export function resolveMobileCollisions(
  items: ReadonlyArray<MobileCloneQueueItem>,
  defaultDestinationId: string | undefined,
): ReadonlyArray<MobileCloneQueueItem> {
  const collisions = detectMobileFolderCollisions(items, defaultDestinationId);
  if (collisions.size === 0) return items;
  const taken = new Map<string, Set<string>>();
  for (const item of items) {
    if (collisions.has(item.key)) continue;
    const target = item.destinationId ?? defaultDestinationId;
    if (target === undefined) continue;
    let used = taken.get(target);
    if (used === undefined) {
      used = new Set<string>();
      taken.set(target, used);
    }
    used.add(item.folderName.trim().toLowerCase());
  }
  return items.map((item) => {
    if (!collisions.has(item.key)) return item;
    const target = item.destinationId ?? defaultDestinationId;
    if (target === undefined) return item;
    let used = taken.get(target);
    if (used === undefined) {
      used = new Set<string>();
      taken.set(target, used);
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

export function parseMobileRepoReference(
  input: string,
  allowedHosts?: ReadonlyArray<string>,
): MobileRepositoryReference | undefined {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (trimmed === "") return undefined;

  const githubMatch = /^(?:https:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)\/([^/?#\s]+)$/i.exec(
    trimmed,
  );
  if (githubMatch !== null) {
    const ref = refFromParts(githubMatch[1] ?? "", githubMatch[2] ?? "");
    return ref === undefined ? undefined : { ...ref, host: "github.com" };
  }

  if (allowedHosts !== undefined && allowedHosts.length > 0) {
    const allowed = new Set(
      allowedHosts.map((host) => host.trim().toLowerCase()).filter((host) => host !== ""),
    );
    const hostMatch = /^(?:https:\/\/)?([a-z0-9.-]+)\/([^/?#\s]+)\/([^/?#\s]+)$/i.exec(trimmed);
    if (hostMatch !== null) {
      const matchedHost = (hostMatch[1] ?? "").toLowerCase();
      if (allowed.has(matchedHost)) {
        const ref = refFromParts(hostMatch[2] ?? "", hostMatch[3] ?? "");
        if (ref !== undefined) {
          return { ...ref, host: matchedHost };
        }
      }
    }
  }

  const parts = trimmed.split("/");
  if (parts.length === 2) {
    return refFromParts(parts[0] ?? "", parts[1] ?? "");
  }
  return undefined;
}

export function formatMobileCloneStatus(status: MobileCloneRunStatus): string {
  switch (status.kind) {
    case "queued":
      return t("Queued");
    case "running":
      return status.progressMessage ?? t("Cloning…");
    case "completed":
      return status.addedProject ? t("Added as Code Project") : t("Cloned to disk");
    case "cloned-without-project":
      return t("Cloned · not added as a Project");
    case "failed":
      return status.message;
    case "cancelled":
      return t("Cancelled");
  }
}

const PROGRESS_LABELS: Readonly<Record<GithubCloneProgress["phase"], string>> = {
  cloning: t("Cloning"),
  verifying: t("Verifying"),
  attaching: t("Attaching"),
};

/**
 * Where one repository of a batch the computer runs stands, from that
 * computer's own record. The phone only reads it: the computer clones and
 * makes the Projects whether or not this screen is still open.
 */
export function mobileCloneStatusOf(
  operation: GithubCloneOperation,
  progress: GithubCloneProgress | undefined,
): MobileCloneRunStatus {
  switch (operation.state) {
    case "awaiting-confirmation":
    case "queued":
      return { kind: "queued" };
    case "reserved":
    case "cloning":
    case "verifying":
    case "attaching":
      return progress === undefined
        ? { kind: "running" }
        : {
            kind: "running",
            progressMessage: `${PROGRESS_LABELS[progress.phase]}…${
              progress.message === undefined ? "" : ` ${progress.message}`
            }`,
          };
    case "completed":
      if (operation.projectId !== undefined) return { kind: "completed", addedProject: true };
      return operation.bindingIssued === true
        ? { kind: "cloned-without-project" }
        : { kind: "completed", addedProject: false };
    case "cancelled":
      return { kind: "cancelled" };
    case "failed":
      return {
        kind: "failed",
        message: operation.failure?.remediation ?? t("The clone did not complete."),
      };
    case "recovery-required":
      return { kind: "failed", message: t("This clone needs attention on the computer.") };
  }
}

function refFromParts(owner: string, rawName: string): MobileRepositoryReference | undefined {
  const name = rawName.replace(/\.git$/i, "");
  if (!OWNER_PATTERN.test(owner) || !NAME_PATTERN.test(name)) return undefined;
  return { owner, name };
}
