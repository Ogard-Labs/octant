import type { CredentialPurgeAttempt } from "@octant/domain";
import {
  credentialStoreFailureCauseOf,
  type CredentialStoreFailureCause,
  type KeyRejection,
} from "@octant/host-runtime";
import { noteIssuedSecret } from "../process/secretRedaction";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PURGE_FAILURE_KINDS = new Set(["locked", "unavailable", "indeterminate", "failed"]);

/**
 * One request's use of a stored API key. `reportRejected` tells the pool that
 * the provider refused this key, so the next attempt can use another one.
 */
export interface ProviderCredentialLease {
  readonly credential: string;
  readonly reportRejected: (rejection: KeyRejection) => void;
}

export interface ProviderCredentialResolver {
  readonly has: (providerInstanceId: string) => Promise<boolean>;
  readonly resolve: (providerInstanceId: string) => Promise<string>;
  /** Present when the store holds a key pool. Each attempt takes its own lease. */
  readonly lease?: ((providerInstanceId: string) => Promise<ProviderCredentialLease>) | undefined;
}

export interface CredentialBrokerClientOptions {
  readonly url: string;
  readonly token: string;
  readonly fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

export interface ProviderCredentialStore extends ProviderCredentialResolver {
  readonly set: (providerInstanceId: string, credential: string) => Promise<void>;
  readonly delete: (providerInstanceId: string) => Promise<void>;
}

export function makeCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/credentials/", "providerInstanceId");
}

/**
 * Replica device signing keys, through the broker's own device-key routes.
 * Those routes reach a separate credential namespace, so no provider instance
 * - whatever UUID it was created with - can read, replace, or delete a key.
 */
export function makeReplicaDeviceKeyBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/replica-device-keys/", "instanceId");
}

/**
 * Sync buckets' access key pairs, through the broker's own routes for them,
 * keyed by the settings' credential reference. Those routes reach a separate
 * credential namespace, so neither a provider instance nor a replica device
 * key with the same UUID can read, replace, or delete a key pair.
 */
export function makeReplicaStoreCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/replica-store-credentials/", "credentialRef");
}

/**
 * Public links' owner secrets, through the broker's own routes for them, keyed
 * by each link's credential reference. They sit apart from provider
 * credentials, so a provider purge never strands a link its owner can no
 * longer revoke.
 */
export function makeCanvasPublicShareSecretBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/canvas-public-share-secrets/", "credentialRef");
}

/**
 * The secret values a person gives an MCP server they added by hand, through
 * the broker's own routes for them, keyed by the secret id the package
 * references. Those routes reach a separate credential namespace, so neither
 * a provider instance nor a key pair with the same UUID can read one.
 */
export function makeMcpServerCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/mcp-server-credentials/", "secretId");
}

/**
 * Cloud desktop providers' API keys, through the broker's own routes for
 * them, keyed by the desktop recipe's credential reference. Those routes reach
 * a separate credential namespace, so a desktop driver's key and a model
 * provider's key can never stand in for each other.
 */
export function makeDesktopProviderCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/desktop-provider-credentials/", "credentialRef");
}

/**
 * The Apple and Google push credentials of a host that sends notifications
 * directly. They sit in a credential namespace of their own, so no provider
 * instance or other secret with the same UUID can read one.
 */
export function makePushPlatformCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/push-platform-credentials/", "credentialRef");
}

/**
 * Web search backends' API keys, through the broker's own routes for them,
 * keyed by the backend entry's credential reference. They sit apart from model
 * provider keys, so a search backend's key and a provider's can never stand in
 * for each other.
 */
export function makeWebSearchCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/web-search-credentials/", "credentialRef");
}

/**
 * Secrets a person chose to have Octant remember for a thread's agent, through
 * the broker's own routes for them, keyed by an opaque secret id. They sit
 * apart from every other credential, so a provider, connector or search key
 * with the same UUID can never read, replace or delete one.
 */
export function makeThreadSecretCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/thread-secret-credentials/", "secretId");
}

/**
 * Cloud machine targets' API keys, through the broker's own routes for them,
 * keyed by the cloud credential reference. They sit apart from every other
 * credential, so a provider, desktop driver or search key with the same UUID
 * can never read, replace or delete one.
 */
export function makeCloudMachineCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/cloud-machine-credentials/", "credentialRef");
}

/**
 * The key this host signs its Octant Connect requests with, through the
 * broker's own routes for it, keyed by the sign-in's key reference. It sits
 * apart from every other credential, so none can stand in for it.
 */
export function makeConnectKeyBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/connect-keys/", "credentialRef");
}

export function makeStorageAccountCredentialBrokerClient(
  options: CredentialBrokerClientOptions,
): ProviderCredentialStore {
  return makeBrokerCredentialClient(options, "/v1/storage-account-credentials/", "credentialRef");
}

function makeBrokerCredentialClient(
  options: CredentialBrokerClientOptions,
  routePrefix:
    | "/v1/credentials/"
    | "/v1/replica-device-keys/"
    | "/v1/replica-store-credentials/"
    | "/v1/canvas-public-share-secrets/"
    | "/v1/mcp-server-credentials/"
    | "/v1/desktop-provider-credentials/"
    | "/v1/push-platform-credentials/"
    | "/v1/web-search-credentials/"
    | "/v1/thread-secret-credentials/"
    | "/v1/cloud-machine-credentials/"
    | "/v1/connect-keys/"
    | "/v1/storage-account-credentials/",
  field: "providerInstanceId" | "instanceId" | "credentialRef" | "secretId",
): ProviderCredentialStore {
  const fetch = options.fetch ?? globalThis.fetch;
  const request = async (
    operation: "has" | "resolve" | "set" | "delete",
    providerInstanceId: string,
    credential?: string,
  ) => {
    if (!UUID_PATTERN.test(providerInstanceId)) throw brokerFailure();
    let response: Response;
    try {
      response = await fetch(new URL(`${routePrefix}${operation}`, options.url).toString(), {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": options.token,
        },
        body: JSON.stringify(
          credential === undefined
            ? { [field]: providerInstanceId }
            : { [field]: providerInstanceId, credential },
        ),
      });
    } catch {
      throw brokerFailure();
    }
    if (!response.ok) throw await refusedCredential(response);
    try {
      return (await response.json()) as unknown;
    } catch {
      throw brokerFailure();
    }
  };

  return Object.freeze({
    has: async (providerInstanceId: string): Promise<boolean> => {
      const value = await request("has", providerInstanceId);
      if (!hasExactKeys(value, ["present"]) || typeof value.present !== "boolean") {
        throw brokerFailure();
      }
      return value.present;
    },
    resolve: async (providerInstanceId: string): Promise<string> => {
      const value = await request("resolve", providerInstanceId);
      if (!hasExactKeys(value, ["credential"]) || typeof value.credential !== "string") {
        throw brokerFailure();
      }
      // A value the broker handed out is redacted wherever it later appears.
      noteIssuedSecret(value.credential);
      return value.credential;
    },
    set: async (providerInstanceId: string, credential: string): Promise<void> => {
      const value = await request("set", providerInstanceId, credential);
      if (!hasExactKeys(value, ["stored"]) || value.stored !== true) {
        throw brokerFailure();
      }
      noteIssuedSecret(credential);
    },
    delete: async (providerInstanceId: string): Promise<void> => {
      const value = await request("delete", providerInstanceId);
      if (!hasExactKeys(value, ["deleted"]) || value.deleted !== true) {
        throw brokerFailure();
      }
    },
  });
}

export interface CredentialCleanupClient {
  /**
   * Requests a Keychain purge through the host credential broker and always
   * resolves to a typed {@link CredentialPurgeAttempt} — it never throws, and
   * never carries a credential value or account identifier. Every network,
   * authentication, decode, or broker-reported failure resolves to the most
   * specific matching outcome. A lost or malformed destructive response is
   * `indeterminate`, so the caller can reconcile instead of restoring local
   * files after an unconfirmed purge.
   */
  readonly purge: (input: {
    readonly dryRun: boolean;
    readonly providerInstanceIds: readonly string[];
    readonly hostIdentityFingerprint?: string;
  }) => Promise<CredentialPurgeAttempt>;
}

export function makeCredentialCleanupClient(
  options: CredentialBrokerClientOptions,
): CredentialCleanupClient {
  const fetch = options.fetch ?? globalThis.fetch;

  const requestPurge = async (input: {
    readonly dryRun: boolean;
    readonly providerInstanceIds: readonly string[];
    readonly hostIdentityFingerprint: string | null;
  }): Promise<CredentialPurgeAttempt> => {
    let response: Response;
    try {
      response = await fetch(new URL("/v1/credentials/purge", options.url).toString(), {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": options.token,
        },
        body: JSON.stringify(input),
      });
    } catch {
      // A lost response after dispatch cannot prove whether the native helper
      // committed the purge. The caller must reconcile this idempotent
      // operation before it restores or discards the SQLite store.
      return input.dryRun ? { kind: "unavailable" } : { kind: "indeterminate" };
    }

    if (!response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return { kind: "failed" };
      }
      const errorKind = isRecord(body) && typeof body.error === "string" ? body.error : undefined;
      if (errorKind !== undefined && PURGE_FAILURE_KINDS.has(errorKind)) {
        return {
          kind: errorKind as "locked" | "unavailable" | "indeterminate" | "failed",
        };
      }
      return { kind: "failed" };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return input.dryRun ? { kind: "failed" } : { kind: "indeterminate" };
    }

    if (!isRecord(body) || typeof body.dryRun !== "boolean") {
      return input.dryRun ? { kind: "failed" } : { kind: "indeterminate" };
    }
    if (body.dryRun !== input.dryRun) {
      return input.dryRun ? { kind: "failed" } : { kind: "indeterminate" };
    }
    if (body.dryRun) {
      if (
        typeof body.matchedCount !== "number" ||
        !Number.isInteger(body.matchedCount) ||
        body.matchedCount < 0
      ) {
        return { kind: "failed" };
      }
      return { kind: "dry-run", matchedCount: body.matchedCount };
    }
    if (
      typeof body.deletedCount !== "number" ||
      !Number.isInteger(body.deletedCount) ||
      body.deletedCount < 0 ||
      typeof body.failedCount !== "number" ||
      !Number.isInteger(body.failedCount) ||
      body.failedCount < 0
    ) {
      return { kind: "indeterminate" };
    }
    return body.failedCount > 0
      ? {
          kind: "partial",
          deletedCount: body.deletedCount,
          failedCount: body.failedCount,
        }
      : { kind: "completed", deletedCount: body.deletedCount };
  };

  return Object.freeze({
    purge: async (input: {
      readonly dryRun: boolean;
      readonly providerInstanceIds: readonly string[];
      readonly hostIdentityFingerprint?: string;
    }): Promise<CredentialPurgeAttempt> => {
      const providerInstanceIds = normalizeProviderInstanceIds(input.providerInstanceIds);
      const hostIdentityFingerprint = normalizeHostIdentityFingerprint(
        input.hostIdentityFingerprint,
      );
      if (providerInstanceIds === undefined || hostIdentityFingerprint === undefined) {
        return { kind: "failed" };
      }
      const batches = providerInstanceIdBatches(providerInstanceIds);
      let matchedCount = 0;
      let deletedCount = 0;
      let completedDestructiveBatch = false;
      for (const [index, batch] of batches.entries()) {
        // The host identity is one Keychain record, not one per provider
        // batch. Passing its ownership evidence only with the first request
        // prevents a dry-run from counting it repeatedly and preserves the
        // helper's exact selected-store proof requirement.
        const result = await requestPurge({
          dryRun: input.dryRun,
          providerInstanceIds: batch,
          hostIdentityFingerprint: index === 0 ? hostIdentityFingerprint : null,
        });
        if (input.dryRun) {
          if (result.kind !== "dry-run") return result;
          matchedCount += result.matchedCount;
          continue;
        }
        if (result.kind === "completed") {
          deletedCount += result.deletedCount;
          completedDestructiveBatch = true;
          continue;
        }
        if (result.kind === "partial") {
          // A prior batch has already deleted selected credentials, while the
          // current batch did not finish. The aggregate outcome cannot prove
          // that the selected Keychain and staged SQLite store still agree.
          // Return indeterminate so the lifecycle boundary keeps the SQLite
          // artifacts staged and performs its idempotent reconciliation pass.
          if (completedDestructiveBatch) return { kind: "indeterminate" };
          return {
            kind: "partial",
            deletedCount: deletedCount + result.deletedCount,
            failedCount: result.failedCount,
          };
        }
        // Once any destructive batch completed, a later typed failure cannot
        // safely restore the staged SQLite store: it may describe credentials
        // already removed in the completed batch. Reconcile from staging
        // rather than reporting a non-mutating failure.
        if (completedDestructiveBatch) return { kind: "indeterminate" };
        return result;
      }
      return input.dryRun ? { kind: "dry-run", matchedCount } : { kind: "completed", deletedCount };
    },
  });
}

function normalizeHostIdentityFingerprint(value: string | undefined): string | null | undefined {
  if (value === undefined) return null;
  return /^[0-9a-f]{64}$/.test(value) ? value : undefined;
}

function normalizeProviderInstanceIds(values: readonly string[]): readonly string[] | undefined {
  const normalized = values.map((value) => value.toLowerCase());
  if (
    normalized.some((providerInstanceId) => !UUID_PATTERN.test(providerInstanceId)) ||
    new Set(normalized).size !== normalized.length
  ) {
    return undefined;
  }
  return [...normalized].sort();
}

function providerInstanceIdBatches(values: readonly string[]): ReadonlyArray<readonly string[]> {
  if (values.length === 0) return [[]];
  const batches: string[][] = [];
  for (let offset = 0; offset < values.length; offset += 128) {
    batches.push(values.slice(offset, offset + 128));
  }
  return batches;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: unknown,
  expected: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === expected.length && keys.every((key) => expected.includes(key));
}

function brokerFailure(): Error {
  return new Error("Octant credential resolution failed.");
}

// A credential-store refusal is the provider's authentication state. A transport
// or decode failure stays the generic broker error so a down broker is not
// reported as a missing key, and a missing key is not reported as the provider
// service itself being down.
async function refusedCredential(response: Response): Promise<never> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw brokerFailure();
  }
  const cause =
    body !== null && typeof body === "object" ? (body as { cause?: unknown }).cause : undefined;
  const knownCause: string | undefined =
    credentialStoreFailureCauseOf(cause) ??
    (typeof cause === "string" && Object.hasOwn(LINKED_SECRET_MESSAGES, cause) ? cause : undefined);
  if (
    !isRecord(body) ||
    typeof body.error !== "string" ||
    Object.keys(body).length !== (knownCause === undefined ? 1 : 2)
  ) {
    throw brokerFailure();
  }
  // A key pointed at a linked secret store says what is wrong with that store,
  // in words that name the store and never an item or a value.
  const linkedMessage = knownCause === undefined ? undefined : LINKED_SECRET_MESSAGES[knownCause];
  if (body.error === "missing") {
    throw {
      category: "unauthenticated",
      message: linkedMessage ?? "The provider credential is missing or unavailable.",
    };
  }
  if (body.error === "unavailable" || body.error === "failed" || body.error === "invalid") {
    throw {
      category: "unavailable",
      message: linkedMessage ?? "The provider credential store is unavailable.",
      ...(knownCause === undefined ? {} : { cause: knownCause }),
    };
  }
  throw brokerFailure();
}

const LINKED_SECRET_MESSAGES: Readonly<Record<string, string>> = {
  "linked-store-locked":
    "The linked password manager is locked. Unlock it so Octant can read this provider's key.",
  "linked-store-unavailable":
    "The linked password manager could not be reached, so this provider's key could not be read.",
  "linked-store-not-linked":
    "This provider's key points at a password manager that is no longer linked. Link it again in Settings.",
  "linked-item-missing":
    "The item this provider's key points at was not found in the linked password manager.",
};

/** Whether a provider's stored key is a pointer into a linked secret store. */
export type ProviderKeyReference =
  | { readonly status: "linked" | "none" }
  | { readonly status: "unavailable"; readonly cause?: CredentialStoreFailureCause };

/**
 * Reads only the kind of a provider's stored key, never the key or the
 * linked item. A broker started without linked secret stores answers its
 * secret-store routes 404, which means nothing can be linked; a store
 * failure keeps the keyring's own cause so the person is told what to fix.
 */
export function makeProviderKeyReferenceReader(
  options: CredentialBrokerClientOptions,
): (providerInstanceId: string) => Promise<ProviderKeyReference> {
  const fetch = options.fetch ?? globalThis.fetch;
  return async (providerInstanceId) => {
    if (!UUID_PATTERN.test(providerInstanceId)) return { status: "unavailable" };
    let response: Response;
    let value: unknown;
    try {
      response = await fetch(new URL("/v1/secret-stores/reference", options.url).toString(), {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": options.token,
        },
        body: JSON.stringify({ namespace: "provider", id: providerInstanceId }),
      });
      value = await response.json();
    } catch {
      return { status: "unavailable" };
    }
    const record =
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    if (response.ok) {
      return record.status === "linked" || record.status === "none"
        ? { status: record.status }
        : { status: "unavailable" };
    }
    if (response.status === 404 && record.error === "not-found") return { status: "none" };
    const cause = credentialStoreFailureCauseOf(record.cause);
    return cause === undefined ? { status: "unavailable" } : { status: "unavailable", cause };
  };
}
