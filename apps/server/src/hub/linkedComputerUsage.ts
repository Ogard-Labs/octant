// Plan limits read from the computers this one is linked to directly, each over
// its own link and only where its person allowed it: the provider-reported
// windows, never a credential, a thread or a cost. The last reading of each is
// kept so a computer that is asleep still shows what it last said.

import {
  ProviderDriverKind,
  ProviderUsageLimitsSnapshot,
  decodeProviderUsageLimitsSnapshot,
  type HubMemberId,
} from "@octant/contracts";
import { Schema } from "effect";
import type { DirectComputerLinks } from "./directComputerLinks";
import { listenerPinFromDigest } from "./hubCrypto";
import {
  HUB_LINK_HEADER,
  HUB_PEER_KEY_HEADER,
  sendHubLinkRequest,
  type HubHostIdentity,
} from "./hubLink";
import { refused } from "./linkedRequestBody";
import type { HubTransport } from "./pinnedHubTransport";

export const LINKED_COMPUTER_USAGE_PATH = "/api/computers/usage";

const decodeDriverKind = Schema.decodeUnknownSync(ProviderDriverKind);
const encodeProviderUsageLimitsSnapshot = Schema.encodeSync(ProviderUsageLimitsSnapshot);

export interface LinkedComputerUsageProvider {
  readonly id: string;
  readonly displayName: string;
  readonly driverKind: ProviderDriverKind;
}

export interface LinkedComputerUsageReading {
  readonly through: "direct";
  readonly memberId: HubMemberId;
  readonly name: string;
  readonly freshness: "ready" | "stale" | "refused" | "unavailable";
  readonly limits?: ReturnType<typeof encodeProviderUsageLimitsSnapshot>;
  readonly providers?: ReadonlyArray<LinkedComputerUsageProvider>;
}

/** `hub-role-off` is the word released phone apps know for "no computer to read". */
export type LinkedComputersUsageOutcome =
  | { readonly status: "read"; readonly members: ReadonlyArray<LinkedComputerUsageReading> }
  | { readonly status: "refused"; readonly kind: "hub-role-off" };

interface UsageCacheEntry {
  readonly identityKeyFingerprint: string;
  readonly directVersion: number;
  reading?: {
    readonly limits: ReturnType<typeof encodeProviderUsageLimitsSnapshot>;
    readonly providers: ReadonlyArray<LinkedComputerUsageProvider>;
  };
}

export interface LinkedComputerUsageOptions {
  readonly links: () => Pick<DirectComputerLinks, "usageTargets">;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly now: () => number;
}

export class LinkedComputerUsage {
  readonly #options: LinkedComputerUsageOptions;
  readonly #cache = new Map<string, UsageCacheEntry>();

  constructor(options: LinkedComputerUsageOptions) {
    this.#options = options;
  }

  async read(): Promise<LinkedComputersUsageOutcome> {
    const targets = new Map(
      this.#options
        .links()
        .usageTargets()
        .map((target) => [String(target.member.memberId), target]),
    );
    for (const id of this.#cache.keys()) {
      if (!targets.has(id)) this.#cache.delete(id);
    }
    if (targets.size === 0) return { status: "refused", kind: "hub-role-off" };
    const identity = this.#options.identity();
    const current = (id: string) => targets.get(id)?.current() === true;
    const checked = new Map<string, UsageCacheEntry>();
    const readings = await Promise.all(
      Array.from(targets, async ([key, grant]): Promise<LinkedComputerUsageReading> => {
        const { member } = grant;
        const host = {
          memberId: member.memberId,
          name: member.name,
          through: "direct" as const,
        };
        // A refusal invalidates all outstanding requests against this same
        // cache entry. A later approval starts with no prior reading.
        const previous = this.#cache.get(key);
        const cache: UsageCacheEntry =
          previous &&
          previous.identityKeyFingerprint === member.identityKeyFingerprint &&
          previous.directVersion === grant.version
            ? previous
            : {
                identityKeyFingerprint: member.identityKeyFingerprint,
                directVersion: grant.version,
              };
        this.#cache.set(key, cache);
        checked.set(key, cache);
        const valid = () => this.#cache.get(key) === cache && current(key);
        const stale = (): LinkedComputerUsageReading =>
          !valid() || !cache.reading
            ? { ...host, freshness: "unavailable" }
            : { ...host, freshness: "stale", ...cache.reading };
        const answer = await sendHubLinkRequest({
          transport: this.#options.transport,
          target: {
            origin: grant.origin,
            pin: listenerPinFromDigest(member.listenerPin),
            ...(grant.routes ? { routes: grant.routes } : {}),
            current: valid,
          },
          signHostPayload: identity.signing.signHostPayload,
          senderMemberId: String(identity.hostId),
          recipientMemberId: key,
          headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
          method: "GET",
          path: LINKED_COMPUTER_USAGE_PATH,
          maxResponseBytes: 524_288,
          now: this.#options.now(),
        });
        if (answer.status !== "answered") {
          if (!answer.transportRefused) return stale();
          // Never show a private cache for a route that failed listener verification.
          if (valid()) this.#cache.delete(key);
          return { ...host, freshness: "unavailable" };
        }
        if (answer.response.status === 401 || answer.response.status === 403) {
          if (valid()) this.#cache.delete(key);
          return { ...host, freshness: "refused" };
        }
        if (!answer.response.ok) return stale();
        try {
          const body = (await answer.response.json()) as {
            readonly limits?: unknown;
            readonly providers?: unknown;
          };
          const limits = encodeProviderUsageLimitsSnapshot(
            decodeProviderUsageLimitsSnapshot(body.limits),
          );
          const providers = parseUsageProviders(body.providers);
          if (!valid()) return { ...host, freshness: "refused" };
          cache.reading = { limits, providers };
          grant.used();
          return { ...host, freshness: "ready", limits, providers };
        } catch {
          return stale();
        }
      }),
    );
    // A fast computer's grant can disappear while another is still answering.
    const members = readings.filter(
      (item) =>
        current(item.memberId) &&
        (item.limits === undefined ||
          this.#cache.get(item.memberId) === checked.get(item.memberId)),
    );
    return { status: "read", members };
  }
}

function parseUsageProviders(value: unknown): ReadonlyArray<LinkedComputerUsageProvider> {
  if (!Array.isArray(value)) return [];
  const providers: LinkedComputerUsageProvider[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as {
      readonly id?: unknown;
      readonly displayName?: unknown;
      readonly driverKind?: unknown;
    };
    if (typeof record.id !== "string" || typeof record.displayName !== "string") continue;
    try {
      const driverKind = decodeDriverKind(record.driverKind);
      providers.push({ id: record.id, displayName: record.displayName, driverKind });
    } catch {
      continue;
    }
  }
  return providers;
}

/** Answers a linked computer that asks for this one's plan limits, where its person allowed it. */
export function createLinkedComputerUsageRoute(options: {
  readonly links: () => Pick<DirectComputerLinks, "authorizeUsage">;
  readonly readUsageLimits: () => ProviderUsageLimitsSnapshot;
  /** Non-secret display names and driver kinds for the accounts in `readUsageLimits`. */
  readonly readUsageProviders?: () => ReadonlyArray<LinkedComputerUsageProvider>;
}) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== LINKED_COMPUTER_USAGE_PATH) return undefined;
    if (request.method !== "GET" || url.search !== "") return refused(405, "invalid");
    const used = options.links().authorizeUsage({
      header: request.headers.get(HUB_LINK_HEADER),
      publicKey: request.headers.get(HUB_PEER_KEY_HEADER),
      method: "GET",
      path: LINKED_COMPUTER_USAGE_PATH,
      body: "",
    });
    if (!used) return refused(403, "item-not-granted");
    const limits = encodeProviderUsageLimitsSnapshot(options.readUsageLimits());
    const reported = new Set(limits.entries.map((entry) => String(entry.providerInstanceId)));
    const providers = options
      .readUsageProviders?.()
      .filter((provider) => reported.has(provider.id));
    const response = Response.json(
      { limits, ...(providers === undefined ? {} : { providers }) },
      { headers: { "cache-control": "no-store" } },
    );
    used();
    return response;
  };
}
