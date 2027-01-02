/**
 * Shared validation, scope verification, and IPC protocol for Octant's managed
 * 1Password Service Account helper.
 *
 * The helper runs in its own killable child process so the broker can enforce
 * hard SIGKILL deadlines, strip ambient OP_* variables, intercept every SDK
 * fetch, and expose only read-only vault/item/field operations.
 */

export const MANAGED_ONEPASSWORD_MAX_TOKEN_BYTES = 2_560;
export const MANAGED_ONEPASSWORD_MAX_VALUE_BYTES = 4_096;
export const MANAGED_ONEPASSWORD_MAX_HTTP_RESPONSE_BYTES = 2 * 1_024 * 1_024;
export const MANAGED_ONEPASSWORD_MAX_IPC_LINE_BYTES = 2 * 1_024 * 1_024;
export const MANAGED_ONEPASSWORD_REQUEST_TIMEOUT_MS = 15_000;
export const MANAGED_ONEPASSWORD_IDLE_TIMEOUT_MS = 5 * 60_000;
export const MANAGED_ONEPASSWORD_MAX_ITEMS = 1_000;
export const MANAGED_ONEPASSWORD_MAX_ITEM_TITLE_LENGTH = 300;
export const MANAGED_ONEPASSWORD_MAX_BINDINGS = 16;

/** Permission bitmasks published by `@1password/sdk`. */
export const ONEPASSWORD_PERMISSION = {
  RECOVER_VAULT: 1,
  MANAGE_VAULT: 2,
  REVEAL_ITEM_PASSWORD: 16,
  READ_ITEMS: 32,
  UPDATE_ITEMS: 64,
  CREATE_ITEMS: 128,
  ARCHIVE_ITEMS: 256,
  DELETE_ITEMS: 512,
  UPDATE_ITEM_HISTORY: 1_024,
  IMPORT_ITEMS: 2_097_152,
} as const;

export const ONEPASSWORD_WRITE_OR_MANAGE_BITS =
  ONEPASSWORD_PERMISSION.RECOVER_VAULT |
  ONEPASSWORD_PERMISSION.MANAGE_VAULT |
  ONEPASSWORD_PERMISSION.UPDATE_ITEMS |
  ONEPASSWORD_PERMISSION.CREATE_ITEMS |
  ONEPASSWORD_PERMISSION.ARCHIVE_ITEMS |
  ONEPASSWORD_PERMISSION.DELETE_ITEMS |
  ONEPASSWORD_PERMISSION.UPDATE_ITEM_HISTORY |
  ONEPASSWORD_PERMISSION.IMPORT_ITEMS;

const ALLOWED_HOST_SUFFIXES = [".1password.com", ".1password.eu", ".1password.ca"] as const;
const BUILTIN_VAULT_TITLES = new Set(["personal", "private", "employee", "shared"]);
const STORE_ID_PATTERN = /^[a-z0-9]{26}$/i;
const FIELD_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;

/** Strictly HTTPS on an official 1Password tenant host; no port override, auth or hash. */
export function isAllowedOnePasswordApiUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "" || url.hash !== "") return false;
  if (url.port !== "" && url.port !== "443") return false;
  return isAllowedOnePasswordHost(url.hostname);
}

function stripTrailingDots(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0x2e) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function isAllowedOnePasswordHost(rawHost: string): boolean {
  const host = stripTrailingDots(rawHost.trim().toLowerCase());
  if (host.length === 0 || host.length > 128) return false;
  if (!/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(host) || host.includes("..")) return false;
  return ALLOWED_HOST_SUFFIXES.some(
    (suffix) => host.endsWith(suffix) && host.length > suffix.length,
  );
}

export function isManagedOnePasswordId(value: string): boolean {
  return STORE_ID_PATTERN.test(value);
}

export function isManagedOnePasswordFieldId(value: string): boolean {
  return FIELD_ID_PATTERN.test(value);
}

/**
 * Normalizes a 1Password vault item title for non-secret display: trims outer
 * whitespace, clamps to the contract length bound, and falls back to the item
 * ID when a vault item has an empty or whitespace-only title.
 */
export function normalizeManagedItemTitle(rawTitle: unknown, fallbackId: string): string {
  const trimmed = typeof rawTitle === "string" ? rawTitle.trim() : "";
  if (trimmed.length === 0) return fallbackId;
  const clamped =
    trimmed.length > MANAGED_ONEPASSWORD_MAX_ITEM_TITLE_LENGTH
      ? trimmed.slice(0, MANAGED_ONEPASSWORD_MAX_ITEM_TITLE_LENGTH).trim()
      : trimmed;
  return clamped.length > 0 ? clamped : fallbackId;
}

function hasWhitespaceOrControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /\s/.test(value);
}

function isServiceAccountEmail(value: string): boolean {
  if (value.length === 0 || value.length > 254 || hasWhitespaceOrControlChar(value)) return false;
  const atIndex = value.indexOf("@");
  return atIndex > 0 && atIndex === value.lastIndexOf("@") && atIndex < value.length - 1;
}

/**
 * Validates the local shape of a 1Password Service Account token (`ops_...`)
 * without touching the network or retaining the token. Enforces the Win32
 * Credential Manager byte cap so the same token policy holds on every platform.
 */
export function validateManagedOnePasswordToken(
  token: string,
): { readonly ok: true; readonly signInHost: string } | { readonly ok: false } {
  if (typeof token !== "string" || token.length === 0) return { ok: false };
  if (Buffer.byteLength(token, "utf8") > MANAGED_ONEPASSWORD_MAX_TOKEN_BYTES) return { ok: false };
  if (hasWhitespaceOrControlChar(token) || !token.startsWith("ops_")) return { ok: false };
  const encoded = token.slice(4);
  if (encoded.length === 0 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(encoded)) return { ok: false };
  let parsed: unknown;
  try {
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = Buffer.from(normalized, "base64").toString("utf8");
    parsed = JSON.parse(decoded);
  } catch {
    return { ok: false };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false };
  const payload = parsed as Record<string, unknown>;
  const signInAddress = payload["signInAddress"];
  const email = payload["email"];
  const deviceUuid = payload["deviceUuid"];
  if (
    typeof signInAddress !== "string" ||
    typeof email !== "string" ||
    typeof deviceUuid !== "string" ||
    deviceUuid.trim().length === 0
  ) {
    return { ok: false };
  }
  if (!isServiceAccountEmail(email.trim())) return { ok: false };
  const signInHost = extractSignInHost(signInAddress);
  if (signInHost === undefined) return { ok: false };
  return { ok: true, signInHost };
}

function extractSignInHost(signInAddress: string): string | undefined {
  const trimmed = signInAddress.trim();
  if (trimmed.includes("://")) {
    if (!isAllowedOnePasswordApiUrl(trimmed)) return undefined;
    const url = new URL(trimmed);
    if (url.pathname !== "/" && url.pathname !== "") return undefined;
    return stripTrailingDots(url.hostname.toLowerCase());
  }
  if (!isAllowedOnePasswordHost(trimmed)) return undefined;
  return stripTrailingDots(trimmed.toLowerCase());
}

const HELPER_ALLOWED_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "USERPROFILE",
  "TMPDIR",
  "TMP",
  "TEMP",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "TZ",
  "LANG",
  "LC_ALL",
]);

/**
 * Minimal clean environment for the managed 1Password helper child. Drops all
 * `OP_*`, `OCTANT_*`, loader, proxy and arbitrary ambient variables so the
 * helper never inherits another account's CLI session or Octant secrets.
 */
export function sanitizedManagedHelperEnv(
  source: NodeJS.ProcessEnv,
  options: { readonly electronRunAsNode?: boolean } = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (upper.startsWith("OP_") || upper.startsWith("OCTANT_")) continue;
    if (HELPER_ALLOWED_ENV_KEYS.has(upper)) env[key] = value;
  }
  if (options.electronRunAsNode === true) {
    env["ELECTRON_RUN_AS_NODE"] = "1";
  }
  return env;
}

export interface ManagedHelperVaultOverview {
  readonly id: string;
  readonly title: string;
  readonly vaultType: string;
  readonly activeItemCount: number;
}

export interface ManagedHelperVaultAccess {
  readonly accessorType: string;
  readonly permissions: number;
}

export interface ManagedHelperVaultDetail {
  readonly id: string;
  readonly title: string;
  readonly vaultType: string;
  readonly activeItemCount: number;
  readonly access?: ReadonlyArray<ManagedHelperVaultAccess>;
  /** Set only when a provider or test explicitly reports the caller's own bitmask. */
  readonly callerPermissions?: number;
}

export interface ManagedHelperItemOverview {
  readonly id: string;
  readonly title: string;
}

export type ManagedHelperErrorCode = "invalid-token" | "rate-limited" | "missing" | "unavailable";

export interface ManagedVaultInspection {
  readonly vaults: ReadonlyArray<ManagedHelperVaultOverview>;
  readonly detail?: ManagedHelperVaultDetail;
}

export type ManagedVaultScopeVerification =
  | {
      readonly ok: true;
      readonly vault: {
        readonly id: string;
        readonly title: string;
        readonly activeItemCount: number;
      };
    }
  | {
      readonly ok: false;
      readonly reason: "unverified-scope" | "write-access-refused";
    };

/**
 * Verifies the scope of a managed 1Password Service Account using the vault
 * metadata 1Password exposes without ever executing a write probe:
 * - requires explicit owner attestation (`ownerConfirmedReadOnlyScope: true`)
 * - requires exactly one visible vault of type `userCreated`
 * - refuses built-in Personal/Private/Employee/Shared vault names
 * - refuses `write-access-refused` when explicit caller permissions include
 *   write/manage bits, or when the vault's `user` accessors contain no
 *   read-only entry (proving the Service Account itself must hold write bits)
 */
export function verifyManagedVaultScope(input: {
  readonly inspection: ManagedVaultInspection;
  readonly ownerConfirmedReadOnlyScope: boolean;
}): ManagedVaultScopeVerification {
  if (!input.ownerConfirmedReadOnlyScope) {
    return { ok: false, reason: "unverified-scope" };
  }
  const { vaults, detail } = input.inspection;
  if (vaults.length !== 1) {
    return { ok: false, reason: "unverified-scope" };
  }
  const vault = vaults[0];
  if (
    vault === undefined ||
    !isManagedOnePasswordId(vault.id) ||
    vault.vaultType !== "userCreated" ||
    vault.title.trim().length === 0 ||
    BUILTIN_VAULT_TITLES.has(vault.title.trim().toLowerCase()) ||
    !Number.isInteger(vault.activeItemCount) ||
    vault.activeItemCount < 0
  ) {
    return { ok: false, reason: "unverified-scope" };
  }
  if (detail === undefined || detail.id !== vault.id || detail.vaultType !== "userCreated") {
    return { ok: false, reason: "unverified-scope" };
  }
  if (detail.callerPermissions !== undefined) {
    if (!Number.isInteger(detail.callerPermissions) || detail.callerPermissions < 0) {
      return { ok: false, reason: "unverified-scope" };
    }
    if ((detail.callerPermissions & ONEPASSWORD_WRITE_OR_MANAGE_BITS) !== 0) {
      return { ok: false, reason: "write-access-refused" };
    }
    if ((detail.callerPermissions & ONEPASSWORD_PERMISSION.READ_ITEMS) === 0) {
      return { ok: false, reason: "unverified-scope" };
    }
  } else {
    if (!Array.isArray(detail.access) || detail.access.length === 0) {
      return { ok: false, reason: "unverified-scope" };
    }
    const userAccessors = detail.access.filter(
      (entry) =>
        entry.accessorType === "user" &&
        Number.isInteger(entry.permissions) &&
        entry.permissions >= 0,
    );
    if (userAccessors.length === 0) {
      return { ok: false, reason: "unverified-scope" };
    }
    const hasReadOnlyUserAccessor = userAccessors.some(
      (entry) =>
        (entry.permissions & ONEPASSWORD_PERMISSION.READ_ITEMS) !== 0 &&
        (entry.permissions & ONEPASSWORD_WRITE_OR_MANAGE_BITS) === 0,
    );
    if (!hasReadOnlyUserAccessor) {
      return { ok: false, reason: "write-access-refused" };
    }
  }
  return {
    ok: true,
    vault: {
      id: vault.id,
      title: vault.title.trim(),
      activeItemCount: vault.activeItemCount,
    },
  };
}

export type ManagedHelperRequest =
  | { readonly id: string; readonly op: "init"; readonly token: string }
  | { readonly id: string; readonly op: "inspect-vaults" }
  | { readonly id: string; readonly op: "list-items"; readonly vaultId: string }
  | {
      readonly id: string;
      readonly op: "read-field";
      readonly vaultId: string;
      readonly itemId: string;
      readonly fieldId: string;
      readonly otp?: boolean;
    }
  | { readonly id: string; readonly op: "close" };

export type ManagedHelperResponse =
  | { readonly id: string; readonly ok: true; readonly op: "init" }
  | {
      readonly id: string;
      readonly ok: true;
      readonly op: "inspect-vaults";
      readonly inspection: ManagedVaultInspection;
    }
  | {
      readonly id: string;
      readonly ok: true;
      readonly op: "list-items";
      readonly items: ReadonlyArray<ManagedHelperItemOverview>;
      readonly truncated: boolean;
    }
  | {
      readonly id: string;
      readonly ok: true;
      readonly op: "read-field";
      readonly value: string;
    }
  | { readonly id: string; readonly ok: true; readonly op: "close" }
  | { readonly id: string; readonly ok: false; readonly error: ManagedHelperErrorCode };
