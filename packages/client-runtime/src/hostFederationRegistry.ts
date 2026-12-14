import { LOCAL_HOST_ID, decodeHostId, type HostId } from "@octant/contracts/host";
import { localHostDisplayName } from "./localHostDisplayName";
import { decodeListenerOriginTrust, type ListenerOriginTrust } from "./remoteListenerTrust";

/**
 * Client-local multi-host registry for Post-preview B.
 *
 * Stores host registration facts and **credential handles** only. Private keys
 * remain in `RemoteDeviceKeyStore` / platform secure storage
 * (`remotePairingClient`). Handles must never be joined across hosts.
 */

export type ClientHostKind = "local" | "remote";

/**
 * Opaque handle to a paired device credential for one host.
 * Fields mirror approved pairing metadata in `RemoteDeviceKeyMetadata`
 * without holding CryptoKey material.
 */
export interface ClientHostCredentialHandle {
  readonly keyId: string;
  readonly credentialGeneration: number;
  readonly hostKeyFingerprint: string;
  readonly deviceId?: string;
  /**
   * How the host's listener certificate is trusted, as recorded at pairing.
   * Absent for a host paired before listener pins existed, which relied on
   * platform trust.
   */
  readonly listenerTrust?: ListenerOriginTrust;
}

export interface ClientHostRegistration {
  readonly hostId: HostId;
  readonly kind: ClientHostKind;
  readonly displayName: string;
  /** Required for remote hosts; loopback/local may omit. */
  readonly origin?: string;
  readonly enabled: boolean;
  /**
   * Present for paired remote hosts. Local uses launch-session /
   * bridge authority instead of a remote device key and therefore has no handle.
   */
  readonly credential?: ClientHostCredentialHandle;
  /**
   * `hub` for a member of this window's hub that admitted this device because
   * the hub introduced it, not because its own person paired it. That member
   * holds the device to its Act item; the window lists it until the roster
   * drops it. Absent for a computer paired directly.
   */
  readonly through?: "hub";
  /**
   * `hub` for the hub itself among such computers: it holds this device to
   * its own Act list. Absent for every other computer.
   */
  readonly role?: "hub";
  readonly lastKnownCapabilities?: ReadonlyArray<string>;
  readonly cacheMetadata?: {
    readonly lastReadyAt?: string;
    readonly lastReplayCursor?: string;
  };
}

export interface ClientHostRegistryStorage {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
  readonly deleteItem: (key: string) => Promise<void>;
}

const REGISTRY_KEY = "octant.client.host-registry.v1";

export interface ClientHostRegistry {
  readonly list: () => Promise<ReadonlyArray<ClientHostRegistration>>;
  readonly get: (hostId: HostId | string) => Promise<ClientHostRegistration | undefined>;
  readonly upsertRemote: (
    registration: ClientHostRegistration,
    introducedKeyId?: string | null,
  ) => Promise<void | "superseded">;
  /**
   * Removes a remote host registration. Never removes the local host.
   * Returns the removed registration so callers can forget that host's
   * device key independently.
   */
  readonly removeRemote: (
    hostId: HostId | string,
    introducedKeyId?: string,
  ) => Promise<ClientHostRegistration | undefined>;
  /** Update display name / enabled / cache metadata for local or remote. */
  readonly update: (
    hostId: HostId | string,
    patch: Partial<
      Pick<
        ClientHostRegistration,
        "displayName" | "enabled" | "lastKnownCapabilities" | "cacheMetadata" | "credential"
      >
    >,
  ) => Promise<ClientHostRegistration>;
}

function localHostRegistration(): ClientHostRegistration {
  return {
    hostId: LOCAL_HOST_ID,
    kind: "local",
    displayName: localHostDisplayName(),
    enabled: true,
  };
}

function assertRemoteRegistration(registration: ClientHostRegistration): {
  readonly origin: string;
  readonly credential: ClientHostCredentialHandle;
} {
  if (registration.kind !== "remote") {
    throw new Error("Only remote hosts may be upserted into the federation registry.");
  }
  if (registration.hostId === LOCAL_HOST_ID) {
    throw new Error("Remote registration cannot use the local host id.");
  }
  if (registration.origin === undefined || registration.origin.length === 0) {
    throw new Error("Remote hosts require an origin.");
  }
  if (registration.credential === undefined) {
    throw new Error("Remote hosts require an independent credential handle.");
  }
  if (registration.credential.keyId.length === 0) {
    throw new Error("Remote credential handle requires a keyId.");
  }
  return { origin: registration.origin, credential: registration.credential };
}

function parseStored(raw: string): ClientHostRegistration[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Host registry is corrupt.");
  }
  return parsed.map((entry) => {
    if (entry === null || typeof entry !== "object") {
      throw new Error("Host registry entry is corrupt.");
    }
    const record = entry as Record<string, unknown>;
    const hostId = decodeHostId(record.hostId);
    const kind = record.kind;
    if (kind !== "local" && kind !== "remote") {
      throw new Error("Host registry entry has an invalid kind.");
    }
    if (typeof record.displayName !== "string" || record.displayName.length === 0) {
      throw new Error("Host registry entry is missing displayName.");
    }
    if (typeof record.enabled !== "boolean") {
      throw new Error("Host registry entry is missing enabled.");
    }
    const lastKnownCapabilities = Array.isArray(record.lastKnownCapabilities)
      ? record.lastKnownCapabilities.filter((c): c is string => typeof c === "string")
      : undefined;
    const cacheMetadata =
      record.cacheMetadata !== undefined &&
      record.cacheMetadata !== null &&
      typeof record.cacheMetadata === "object"
        ? (record.cacheMetadata as NonNullable<ClientHostRegistration["cacheMetadata"]>)
        : undefined;
    if (kind === "remote") {
      if (typeof record.origin !== "string" || record.origin.length === 0) {
        throw new Error("Host registry remote entry is missing origin.");
      }
      if (
        record.credential === undefined ||
        record.credential === null ||
        typeof record.credential !== "object"
      ) {
        throw new Error("Host registry remote entry is missing credential.");
      }
      const credential = parseCredentialHandle(record.credential);
      return {
        hostId,
        kind,
        displayName: record.displayName,
        enabled: record.enabled,
        origin: record.origin,
        credential,
        ...(record.through === "hub" ? { through: "hub" as const } : {}),
        ...(record.through === "hub" && record.role === "hub" ? { role: "hub" as const } : {}),
        ...(lastKnownCapabilities !== undefined ? { lastKnownCapabilities } : {}),
        ...(cacheMetadata !== undefined ? { cacheMetadata } : {}),
      };
    }
    return {
      hostId,
      kind,
      displayName: record.displayName,
      enabled: record.enabled,
      ...(typeof record.origin === "string" && record.origin.length > 0
        ? { origin: record.origin }
        : {}),
      ...(lastKnownCapabilities !== undefined ? { lastKnownCapabilities } : {}),
      ...(cacheMetadata !== undefined ? { cacheMetadata } : {}),
    };
  });
}

function parseCredentialHandle(value: object): ClientHostCredentialHandle {
  const record = value as Record<string, unknown>;
  if (typeof record.keyId !== "string" || record.keyId.length === 0) {
    throw new Error("Host registry credential handle is missing keyId.");
  }
  if (
    typeof record.credentialGeneration !== "number" ||
    !Number.isSafeInteger(record.credentialGeneration) ||
    record.credentialGeneration < 0
  ) {
    throw new Error("Host registry credential handle has an invalid credentialGeneration.");
  }
  if (typeof record.hostKeyFingerprint !== "string" || record.hostKeyFingerprint.length === 0) {
    throw new Error("Host registry credential handle is missing hostKeyFingerprint.");
  }
  if (record.deviceId !== undefined && typeof record.deviceId !== "string") {
    throw new Error("Host registry credential handle has an invalid deviceId.");
  }
  let listenerTrust: ListenerOriginTrust | undefined;
  if (record.listenerTrust !== undefined) {
    // An unreadable trust is never read as a weaker one.
    listenerTrust = decodeListenerOriginTrust(record.listenerTrust);
    if (listenerTrust === undefined) {
      throw new Error("Host registry entry has an unreadable listener trust.");
    }
  }
  return {
    keyId: record.keyId,
    credentialGeneration: record.credentialGeneration,
    hostKeyFingerprint: record.hostKeyFingerprint,
    ...(record.deviceId !== undefined ? { deviceId: record.deviceId } : {}),
    ...(listenerTrust !== undefined ? { listenerTrust } : {}),
  };
}

/**
 * Ensure the local host is always first and present. Remote entries keep their
 * order. Local credential handles are never synthesized.
 */
function withLocalHost(hosts: ReadonlyArray<ClientHostRegistration>): ClientHostRegistration[] {
  const remotes = hosts.filter((host) => host.kind === "remote" && host.hostId !== LOCAL_HOST_ID);
  const existingLocal = hosts.find(
    (host) => host.hostId === LOCAL_HOST_ID && host.kind === "local",
  );
  const local: ClientHostRegistration = existingLocal
    ? {
        hostId: LOCAL_HOST_ID,
        kind: "local",
        displayName:
          existingLocal.displayName.length > 0 ? existingLocal.displayName : localHostDisplayName(),
        enabled: existingLocal.enabled,
        ...(existingLocal.lastKnownCapabilities !== undefined
          ? { lastKnownCapabilities: existingLocal.lastKnownCapabilities }
          : {}),
        ...(existingLocal.cacheMetadata !== undefined
          ? { cacheMetadata: existingLocal.cacheMetadata }
          : {}),
      }
    : localHostRegistration();
  return [local, ...remotes];
}

/**
 * True when two credential handles refer to distinct device credentials.
 * Used by tests and callers to prove no cross-host join.
 */
export function credentialHandlesAreIndependent(
  left: ClientHostCredentialHandle | undefined,
  right: ClientHostCredentialHandle | undefined,
): boolean {
  if (left === undefined || right === undefined) return true;
  return left.keyId !== right.keyId;
}

export function createClientHostRegistry(storage: ClientHostRegistryStorage): ClientHostRegistry {
  // Serialize async read-modify-write mutations so concurrent callers cannot
  // clobber each other's updates against asynchronous storage.
  let queue: Promise<void> = Promise.resolve();
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const readAll = async (): Promise<ClientHostRegistration[]> => {
    const raw = await storage.getItem(REGISTRY_KEY);
    if (raw === null || raw.length === 0) {
      return withLocalHost([]);
    }
    return withLocalHost(parseStored(raw));
  };

  const writeAll = async (hosts: ReadonlyArray<ClientHostRegistration>): Promise<void> => {
    const normalized = withLocalHost(hosts);
    await storage.setItem(REGISTRY_KEY, JSON.stringify(normalized));
  };

  return {
    async list() {
      await queue;
      return readAll();
    },

    async get(hostId) {
      const id = decodeHostId(hostId);
      await queue;
      return (await readAll()).find((host) => host.hostId === id);
    },

    upsertRemote(registration, introducedKeyId) {
      return serialize(async () => {
        const { origin, credential } = assertRemoteRegistration(registration);
        const hostId = decodeHostId(registration.hostId);
        const hosts = await readAll();
        const index = hosts.findIndex((host) => host.hostId === hostId);
        const current = hosts[index];
        // Admission can outlast a fresh pairing, dismissal or another refresh.
        // Compare inside the same serialized mutation that saves the answer.
        if (
          registration.through === "hub" &&
          ((current && current.through !== "hub") ||
            (introducedKeyId !== undefined &&
              (current?.credential?.keyId ?? null) !== introducedKeyId))
        )
          return "superseded" as const;
        const conflicting = hosts.find(
          (host) =>
            host.hostId !== hostId &&
            host.credential !== undefined &&
            host.credential.keyId === credential.keyId,
        );
        if (conflicting !== undefined) {
          throw new Error(
            `Credential keyId is already bound to host ${conflicting.hostId}; credentials must not join across hosts.`,
          );
        }
        const nextRemote: ClientHostRegistration = {
          ...registration,
          hostId,
          kind: "remote",
          origin,
          credential,
        };
        if (index >= 0) {
          const existing = hosts[index];
          if (existing?.kind === "local") {
            throw new Error("Cannot replace the local host with a remote registration.");
          }
          hosts[index] = nextRemote;
        } else {
          hosts.push(nextRemote);
        }
        await writeAll(hosts);
      });
    },

    removeRemote(hostId, introducedKeyId) {
      return serialize(async () => {
        const id = decodeHostId(hostId);
        if (id === LOCAL_HOST_ID) {
          throw new Error("Cannot remove the local host from the federation registry.");
        }
        const hosts = await readAll();
        const removed = hosts.find((host) => host.hostId === id && host.kind === "remote");
        if (
          removed === undefined ||
          (introducedKeyId !== undefined &&
            (removed.through !== "hub" || removed.credential?.keyId !== introducedKeyId))
        )
          return undefined;
        await writeAll(hosts.filter((host) => host.hostId !== id));
        return removed;
      });
    },

    update(hostId, patch) {
      return serialize(async () => {
        const id = decodeHostId(hostId);
        const hosts = await readAll();
        const index = hosts.findIndex((host) => host.hostId === id);
        const current = index >= 0 ? hosts[index] : undefined;
        if (current === undefined) {
          throw new Error(`Unknown host ${id}.`);
        }
        const patchCredential = patch.credential;
        if (current.kind === "local" && patchCredential !== undefined) {
          throw new Error("The local host cannot carry a remote device credential handle.");
        }
        if (patchCredential !== undefined) {
          const conflicting = hosts.find(
            (host) =>
              host.hostId !== id &&
              host.credential !== undefined &&
              host.credential.keyId === patchCredential.keyId,
          );
          if (conflicting !== undefined) {
            throw new Error(
              `Credential keyId is already bound to host ${conflicting.hostId}; credentials must not join across hosts.`,
            );
          }
        }
        const resolvedCredential = patchCredential ?? current.credential;
        if (current.kind === "remote" && resolvedCredential === undefined) {
          throw new Error(`Remote host ${id} is missing a credential handle.`);
        }
        const updated: ClientHostRegistration = {
          hostId: current.hostId,
          kind: current.kind,
          displayName: patch.displayName ?? current.displayName,
          enabled: patch.enabled ?? current.enabled,
          ...(current.origin !== undefined ? { origin: current.origin } : {}),
          ...(current.through === undefined ? {} : { through: current.through }),
          ...(current.role === undefined ? {} : { role: current.role }),
          ...(patch.lastKnownCapabilities !== undefined
            ? { lastKnownCapabilities: patch.lastKnownCapabilities }
            : current.lastKnownCapabilities !== undefined
              ? { lastKnownCapabilities: current.lastKnownCapabilities }
              : {}),
          ...(patch.cacheMetadata !== undefined
            ? { cacheMetadata: patch.cacheMetadata }
            : current.cacheMetadata !== undefined
              ? { cacheMetadata: current.cacheMetadata }
              : {}),
          ...(current.kind === "remote" && resolvedCredential !== undefined
            ? { credential: resolvedCredential }
            : {}),
        };
        hosts[index] = updated;
        await writeAll(hosts);
        const saved = (await readAll()).find((host) => host.hostId === id);
        if (saved === undefined) {
          throw new Error(`Host ${id} could not be read back after update.`);
        }
        return saved;
      });
    },
  };
}

export function createInMemoryClientHostRegistryStorage(): ClientHostRegistryStorage {
  const values = new Map<string, string>();
  return {
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
    async deleteItem(key) {
      values.delete(key);
    },
  };
}

/**
 * Forget one host's device key by handle without touching other hosts' keys.
 * Reuses `RemoteDeviceKeyStore.remove` — no cross-host credential join.
 */
export async function forgetHostCredential(
  store: { readonly remove: (keyId: string) => Promise<void> },
  handle: ClientHostCredentialHandle | undefined,
): Promise<void> {
  if (handle === undefined) return;
  await store.remove(handle.keyId);
}
