import { GIT_HOST_CREDENTIAL_REFERENCE } from "@octant/contracts";
import type { ProviderCredentialResolver } from "../providers/credentialBrokerClient";

const HANDLE_TTL_MS = 60_000;
const MAX_PENDING_HANDLES = 128;
const BROKER_SECRET_PREFIX = "secret:";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ResolvedShipCredentialHandle =
  | { readonly kind: "host-helper" }
  | { readonly kind: "broker-secret"; readonly secretId: string };

interface StoredHandle {
  readonly credential: ResolvedShipCredentialHandle;
  readonly expiresAtMs: number;
}

export interface ShipCredentialHandlesOptions {
  readonly uuid: () => string;
  readonly now?: () => number;
  readonly broker?: Pick<ProviderCredentialResolver, "has" | "resolve">;
}

/**
 * Bounded, purpose-scoped, single-use credential handles for delivery.
 *
 * Targets store only a credential reference — never a secret. Minting a handle
 * validates that the named reference can be satisfied (either the computer's
 * existing Git/SSH helper or a present broker secret) without returning the
 * secret value. The publisher takes the handle once at push time and resolves
 * any broker secret directly inside the host process.
 */
export class ShipCredentialHandles {
  readonly #uuid: () => string;
  readonly #now: () => number;
  readonly #broker: Pick<ProviderCredentialResolver, "has" | "resolve"> | undefined;
  readonly #handles = new Map<string, StoredHandle>();

  constructor(options: ShipCredentialHandlesOptions) {
    this.#uuid = options.uuid;
    this.#now = options.now ?? Date.now;
    this.#broker = options.broker;
  }

  async mint(reference: string): Promise<{ readonly handleId: string } | undefined> {
    const nowMs = this.#now();
    this.#prune(nowMs);
    if (this.#handles.size >= MAX_PENDING_HANDLES) {
      const oldest = this.#handles.keys().next().value;
      if (oldest !== undefined) this.#handles.delete(oldest);
    }

    if (reference === GIT_HOST_CREDENTIAL_REFERENCE) {
      const handleId = this.#uuid();
      this.#handles.set(handleId, {
        credential: { kind: "host-helper" },
        expiresAtMs: nowMs + HANDLE_TTL_MS,
      });
      return { handleId };
    }

    if (reference.startsWith(BROKER_SECRET_PREFIX)) {
      const secretId = reference.slice(BROKER_SECRET_PREFIX.length);
      if (!UUID_PATTERN.test(secretId) || this.#broker === undefined) return undefined;
      try {
        const present = await this.#broker.has(secretId);
        if (!present) return undefined;
      } catch {
        return undefined;
      }
      const handleId = this.#uuid();
      this.#handles.set(handleId, {
        credential: { kind: "broker-secret", secretId },
        expiresAtMs: nowMs + HANDLE_TTL_MS,
      });
      return { handleId };
    }

    return undefined;
  }

  take(handleId: string): ResolvedShipCredentialHandle | undefined {
    const entry = this.#handles.get(handleId);
    if (entry === undefined) return undefined;
    this.#handles.delete(handleId);
    if (this.#now() > entry.expiresAtMs) return undefined;
    return entry.credential;
  }

  async resolveSecret(secretId: string): Promise<string | undefined> {
    if (this.#broker === undefined) return undefined;
    try {
      return await this.#broker.resolve(secretId);
    } catch {
      return undefined;
    }
  }

  #prune(nowMs: number): void {
    for (const [handleId, entry] of this.#handles) {
      if (nowMs > entry.expiresAtMs) this.#handles.delete(handleId);
    }
  }
}
