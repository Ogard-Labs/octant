import { randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type {
  BrowserProfilePasskeyCleanupStatus,
  StoredBrowserProfile,
} from "@octant/contracts/browser-profiles";
import { browserProfilePartitionFolder } from "@octant/domain";
import { isOctantPasskeyKeychainGroup } from "./browserPasskeyCeremony";

/**
 * Deletes only the Touch ID WebAuthn Keychain entries inside Octant's own
 * Keychain access group that belong to this exact profile's metadata secret.
 * Never touches sibling profiles or the person's system Safari/Chrome passkeys.
 */
export type ProfilePasskeyKeychainRemover = (input: {
  readonly keychainAccessGroup: string;
  readonly partitionFolder: string;
  readonly metadataSecret: string;
}) => Promise<
  | { readonly status: "removed" }
  | { readonly status: "unavailable" }
  | { readonly status: "failed" }
>;

export interface ProfilePasskeyCleanupSession {
  clearAuthCache?(): Promise<void>;
}

export interface BrowserProfilePasskeyCleanupInput {
  readonly partitionsDirectory: string;
  readonly profile: StoredBrowserProfile;
  readonly session: ProfilePasskeyCleanupSession;
  readonly platform?: NodeJS.Platform;
  /** Octant's `<TEAM_ID>.app.octant.desktop.webauthn` group, when signed with it. */
  readonly keychainAccessGroup?: string;
  readonly removeKeychainPasskeys?: ProfilePasskeyKeychainRemover;
}

export interface BrowserProfilePasskeyCleanupResult {
  readonly status: BrowserProfilePasskeyCleanupStatus;
}

const FLAT_METADATA_SECRET_KEYS = [
  "webauthn.touchid.metadata_secret",
  "electron.webauthn.touchid.metadata_secret",
] as const;

const NESTED_METADATA_SECRET_PATHS: ReadonlyArray<readonly string[]> = [
  ["webauthn", "touchid", "metadata_secret"],
  ["electron", "webauthn", "touchid", "metadata_secret"],
];

/**
 * Removes Chromium/Electron's per-partition Touch ID WebAuthn metadata secret
 * from a parsed `Preferences` JSON object without altering any other setting.
 *
 * Electron isolates Touch ID passkeys per session partition by persisting a
 * per-session metadata secret in `<partition>/Preferences`. Removing that
 * secret revokes this partition's binding to its Touch ID passkeys while
 * leaving every sibling partition and all system passkeys untouched.
 */
export function stripWebAuthnTouchIdMetadataSecret(preferences: unknown): {
  readonly changed: boolean;
  readonly secret: string | undefined;
  readonly next: unknown;
} {
  if (!isPlainObject(preferences)) {
    return { changed: false, secret: undefined, next: preferences };
  }
  let changed = false;
  let secret: string | undefined;
  let current: Record<string, unknown> = { ...preferences };

  for (const flatKey of FLAT_METADATA_SECRET_KEYS) {
    if (!Object.hasOwn(current, flatKey)) continue;
    const raw = current[flatKey];
    if (typeof raw === "string" && raw.trim().length > 0 && secret === undefined) {
      secret = raw;
    }
    delete current[flatKey];
    changed = true;
  }

  for (const path of NESTED_METADATA_SECRET_PATHS) {
    const stripped = removeNestedKey(current, path);
    if (!stripped.changed) continue;
    if (
      typeof stripped.removed === "string" &&
      stripped.removed.trim().length > 0 &&
      secret === undefined
    ) {
      secret = stripped.removed;
    }
    current = stripped.next;
    changed = true;
  }

  return { changed, secret, next: changed ? current : preferences };
}

/**
 * Cleans up profile-scoped passkey and WebAuthn credential state for one stored
 * Browser profile.
 *
 * Scope and safety invariants:
 * - Operates strictly on this profile's own session and partition folder;
 *   sibling profile folders and system passkeys are never read or modified.
 * - Always clears the partition's Touch ID metadata secret from `Preferences`
 *   atomically even when platform Keychain deletion is unavailable or fails, so
 *   no dangling Octant metadata remains on disk.
 * - Reports `"unavailable"` or `"partial-failure"` honestly instead of silently
 *   claiming complete Keychain deletion.
 * - Idempotent: calling again on an already-cleaned profile is a clean no-op.
 * - Never returns or logs a secret, credential id, user handle, account or site.
 */
export async function cleanupBrowserProfilePasskeys(
  input: BrowserProfilePasskeyCleanupInput,
): Promise<BrowserProfilePasskeyCleanupResult> {
  const platform = input.platform ?? process.platform;
  const folder = browserProfilePartitionFolder(input.profile);
  const partitionsRoot = resolve(input.partitionsDirectory);
  const partitionPath = resolve(partitionsRoot, folder);
  const rel = relative(partitionsRoot, partitionPath);
  if (rel === "" || rel.startsWith("..") || rel.includes(sep)) {
    return { status: "partial-failure" };
  }

  let partialFailure = false;
  let keychainUnavailable = false;

  if (input.session.clearAuthCache !== undefined) {
    try {
      await input.session.clearAuthCache();
    } catch {
      partialFailure = true;
    }
  }

  const preferencesPath = join(partitionPath, "Preferences");
  let rawPreferences: string | undefined;
  try {
    rawPreferences = await readFile(preferencesPath, "utf8");
  } catch (error) {
    if (!isMissingFileError(error)) {
      partialFailure = true;
    }
  }

  let metadataSecretFound = false;
  if (rawPreferences !== undefined) {
    let parsed: unknown;
    let parsedOk = true;
    try {
      parsed = JSON.parse(rawPreferences);
    } catch {
      parsedOk = false;
      partialFailure = true;
    }
    if (parsedOk) {
      const stripped = stripWebAuthnTouchIdMetadataSecret(parsed);
      if (stripped.changed) {
        metadataSecretFound = true;
        if (
          stripped.secret !== undefined &&
          platform === "darwin" &&
          isOctantPasskeyKeychainGroup(input.keychainAccessGroup)
        ) {
          if (input.removeKeychainPasskeys === undefined) {
            // Electron does not expose a per-partition macOS Keychain WebAuthn
            // deletion API; strip the local metadata secret below so the
            // partition loses access, and report platform unavailability honestly.
            keychainUnavailable = true;
          } else {
            try {
              const removed = await input.removeKeychainPasskeys({
                keychainAccessGroup: input.keychainAccessGroup,
                partitionFolder: folder,
                metadataSecret: stripped.secret,
              });
              if (removed.status === "unavailable") keychainUnavailable = true;
              else if (removed.status === "failed") partialFailure = true;
            } catch {
              partialFailure = true;
            }
          }
        }
        const written = await writeFileAtomically(preferencesPath, JSON.stringify(stripped.next));
        if (!written) partialFailure = true;
      }
    }
  }

  if (partialFailure) return { status: "partial-failure" };
  if (keychainUnavailable) return { status: "unavailable" };
  if (platform !== "darwin" && !metadataSecretFound) return { status: "not-applicable" };
  return { status: "cleared" };
}

async function writeFileAtomically(targetPath: string, content: string): Promise<boolean> {
  const temporary = `${targetPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
    await rename(temporary, targetPath);
    return true;
  } catch {
    await unlink(temporary).catch(() => undefined);
    return false;
  }
}

function removeNestedKey(
  record: Record<string, unknown>,
  path: readonly string[],
): {
  readonly changed: boolean;
  readonly removed: unknown;
  readonly next: Record<string, unknown>;
} {
  const [head, ...tail] = path;
  if (head === undefined || !Object.hasOwn(record, head)) {
    return { changed: false, removed: undefined, next: record };
  }
  if (tail.length === 0) {
    const next = { ...record };
    const removed = next[head];
    delete next[head];
    return { changed: true, removed, next };
  }
  const child = record[head];
  if (!isPlainObject(child)) {
    return { changed: false, removed: undefined, next: record };
  }
  const nested = removeNestedKey(child, tail);
  if (!nested.changed) return { changed: false, removed: undefined, next: record };
  const next = { ...record };
  if (Object.keys(nested.next).length === 0) {
    delete next[head];
  } else {
    next[head] = nested.next;
  }
  return { changed: true, removed: nested.removed, next };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMissingFileError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
