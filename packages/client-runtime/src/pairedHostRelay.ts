// A paired device's own choice of how it reaches a host when it is away, and
// the one rule for when it does. The choice is per host, off by default, and
// kept on the device: the host's public entrance, whose address the host told
// it on the private network, or the Octant Connect service the device is
// signed in to. The device relays only when the direct private connection
// failed before anything was sent. Inside the relay it runs the same pinned
// TLS and the same signed-hello check as at home; a refusal of the host's key
// is never retried through a relay. A plain browser has no relay: only the
// desktop app and the phone build one.

import { parseConnectDevicePayload } from "@octant/domain/octant-connect-policy";
import type { PairedComputerIdentity, PairedHostAwayRoute } from "@octant/contracts/desktop-bridge";
import {
  REMOTE_RELAY_ADDRESS_PATH,
  decodeRemoteRelayAddressAnswer,
  isRelayUrl,
  type RelayAddress,
} from "@octant/contracts";
import {
  parseRelayAdmissionPayload,
  type ListenerRelayRoute,
  type RelayAdmissionSignature,
  type RelayRoute,
} from "./relayTunnel";
import type { RemoteDeviceKeyStore } from "./remotePairingClient";
import type { HostFederationTransports } from "./hostFederationTransports";
import type { ConnectRelayRoute } from "./connectTunnel";
import { ListenerTrustRefused, ListenerUnreachable } from "./remoteListenerTrust";
import { dialledOriginOf, markCarriedByRelay } from "./hostConnectionFailure";

export interface PairedHostRelayChoice {
  /** Whether this device goes any way but the private network; off until the person turns it on. */
  readonly enabled: boolean;
  /** Through Octant Connect; absent, through the host's public entrance. */
  readonly via?: "connect";
  /** The relay address the host last told this device while on the private network. */
  readonly address?: RelayAddress;
  /** Ordered standby relay addresses learned previously, tried when the primary relay is unreachable. */
  readonly fallbacks?: ReadonlyArray<RelayAddress>;
}

/** The choice as the person made it. */
export function pairedHostAwayRoute(
  choice: PairedHostRelayChoice | undefined,
): PairedHostAwayRoute {
  if (choice?.enabled !== true) return "direct";
  return choice.via ?? "entrance";
}

/** The stored choice after the person made another; the entrance's address stays known. */
export function withPairedHostAwayRoute(
  previous: PairedHostRelayChoice | undefined,
  route: PairedHostAwayRoute,
): PairedHostRelayChoice {
  const { via: _via, ...known } = previous ?? { enabled: false };
  return {
    ...known,
    enabled: route !== "direct",
    ...(route === "connect" ? { via: "connect" as const } : {}),
  };
}

export interface RelayRouteInput {
  readonly choice: PairedHostRelayChoice | undefined;
  readonly signer?: {
    readonly targetMemberId: string;
    readonly admit: ListenerRelayRoute["admit"];
  };
  /** Starts a connection through Octant Connect; absent where this app cannot. */
  readonly connect?: ConnectRelayRoute["open"];
}

/**
 * The route a device relays through, or undefined: the choice off, no stored
 * address, no device key to sign with, or an address that is not a relay
 * route.
 */
export function relayRouteFor(input: RelayRouteInput): RelayRoute | undefined {
  return relayRoutesFor(input)[0];
}

/**
 * Ordered relay routes for a host (primary first, followed by valid standby
 * fallbacks deduplicated by URL). Empty when relay is off or no valid relay
 * address/signer is present.
 */
export function relayRoutesFor(input: RelayRouteInput): ReadonlyArray<RelayRoute> {
  if (input.choice?.enabled !== true || input.signer === undefined) return [];
  const signer = input.signer;
  if (input.choice.via === "connect") {
    return input.connect === undefined
      ? []
      : [{ hostId: signer.targetMemberId, open: input.connect, admit: signer.admit }];
  }
  const candidates: RelayAddress[] = [];
  if (input.choice.address !== undefined) candidates.push(input.choice.address);
  if (input.choice.fallbacks !== undefined) candidates.push(...input.choice.fallbacks);
  const seen = new Set<string>();
  const routes: RelayRoute[] = [];
  for (const candidate of candidates) {
    if (!isRelayUrl(candidate.relayUrl) || seen.has(candidate.relayUrl)) continue;
    seen.add(candidate.relayUrl);
    routes.push({
      url: candidate.relayUrl,
      targetMemberId: signer.targetMemberId,
      hubMemberId: String(candidate.hubMemberId),
      admit: signer.admit,
    });
  }
  return routes;
}

/**
 * What the host's private route told this device, as the address to keep:
 * undefined when the host lets no relay through for it, and also when the
 * answer is a refusal (the route was asked through the relay) or does not
 * read, so a device never learns an address anywhere but at home.
 */
export async function relayAddressFromResponse(
  response: Response,
): Promise<RelayAddress | undefined | "unchanged"> {
  if (response.status !== 200) return "unchanged";
  try {
    const answer = decodeRemoteRelayAddressAnswer(await response.json());
    return answer.status === "available"
      ? { hubMemberId: answer.hubMemberId, relayUrl: answer.relayUrl }
      : undefined;
  } catch {
    return "unchanged";
  }
}

export { REMOTE_RELAY_ADDRESS_PATH };

/**
 * Asks every connected paired host where its hub's relay is, and hands each
 * answer to `remember`. A host reached through the relay refuses the route,
 * which leaves what was kept unchanged, so the address is learned only at
 * home. One host failing never stops the others.
 */
export async function learnRelayAddresses(input: {
  readonly transports: Pick<HostFederationTransports, "list" | "remoteTransportFor">;
  readonly remember: (origin: string, address: RelayAddress | undefined) => void | Promise<void>;
}): Promise<void> {
  await Promise.allSettled(
    input.transports.list().map(async (slot) => {
      const origin = slot.origin;
      const transport = input.transports.remoteTransportFor(slot.hostId);
      if (origin === undefined || transport === undefined) return;
      const learned = await relayAddressFromResponse(
        await transport.authenticatedFetch({
          method: "GET",
          // Written out for the wiring check, which finds a route's callers by
          // their literal paths; the type keeps it equal to the contract's.
          path: "/api/remote/relay-address" satisfies typeof REMOTE_RELAY_ADDRESS_PATH,
        }),
      );
      if (learned !== "unchanged") await input.remember(origin, learned);
    }),
  );
}

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** How often a device that reaches its host through the relay looks for it on the private network. */
export const RELAY_LOOK_HOME_MS = 30_000;
/** How long an answer from the private network vouches for the next request there. */
export const HOME_FRESH_MS = 10_000;
/** How long a request waits to hear whether the private network still answers. */
export const HOME_WAIT_MS = 2_500;
/** A look nobody waits for ends by itself, so a silent address holds nothing open. */
const HOME_LOOK_TIMEOUT_MS = 8_000;

/**
 * What a device remembers about one host between requests: whether it goes
 * through the relay, and when the private network last answered. A caller that
 * builds a fetch per request keeps one of these per host and drops it when the
 * pairing, the choice, or the stored relay address changes.
 */
export interface RelayAwayMemory {
  away: boolean;
  homeAnsweredAt: number;
  lookedAt: number;
  /** The look under way, shared by every request that needs its answer. */
  looking: Promise<HomeLook> | undefined;
  /** Whether the host answered on another of its private addresses, for the next hello to use. */
  elsewhere: boolean;
}

/** `refused`: something answered there under another key. */
type HomeLook = "answered" | "refused" | "silent";

export function createRelayAwayMemory(): RelayAwayMemory {
  return {
    away: false,
    homeAnsweredAt: Number.NEGATIVE_INFINITY,
    lookedAt: Number.NEGATIVE_INFINITY,
    looking: undefined,
    elsewhere: false,
  };
}

/**
 * A `fetch` to one paired host that uses the private network while it answers
 * and the hub's relay, or Octant Connect, while it does not. The person picks
 * nothing and waits for no address that is out of reach:
 *
 * - Through the relay, requests keep going there. A look at the private network
 *   runs beside them now and then, and they move home once it answers.
 * - At home, a request goes straight there while an answer is recent. After a
 *   pause it looks first. A look carries nothing and can be given up on, while
 *   a request that was cut off may have arrived.
 *
 * `relayed` is asked only when the relay may be needed, so a choice turned off
 * takes effect at once. A request that may have left on one way fails rather
 * than being sent a second time on the other.
 */
export function createRelayFallbackFetch(input: {
  readonly direct: Fetch;
  /** Asks the host for nothing in particular on the origin requests go to; any answer will do. */
  readonly lookHome: (signal: AbortSignal) => Promise<Response>;
  /** Whether the host answers on another of its private addresses. Only a hello can move there. */
  readonly lookElsewhere?: (signal: AbortSignal) => Promise<boolean>;
  readonly relayed: () => Fetch | undefined;
  /** Optional ordered fallback relay fetches (primary + standbys); falls back to `relayed()` when absent. */
  readonly relayedCandidates?: () => ReadonlyArray<Fetch>;
  readonly now?: () => number;
  /** Shared by every fetch built for the same host; absent, this fetch keeps its own. */
  readonly away?: RelayAwayMemory;
}): Fetch {
  const now = input.now ?? Date.now;
  const memory = input.away ?? createRelayAwayMemory();
  const candidates = (): ReadonlyArray<Fetch> => {
    const listed = input.relayedCandidates?.();
    if (listed !== undefined && listed.length > 0) return listed;
    const single = input.relayed();
    return single === undefined ? [] : [single];
  };
  const throughRelay = async (
    relays: ReadonlyArray<Fetch>,
    request: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    let lastError: unknown;
    const homeAnsweredAt = memory.homeAnsweredAt;
    for (const relay of relays) {
      try {
        const response = await relay(request, init);
        // Home may have answered a look while this was under way.
        if (!memory.away && memory.homeAnsweredAt <= homeAnsweredAt) {
          memory.away = true;
          memory.lookedAt = now();
        }
        return markCarriedByRelay(response);
      } catch (relayError) {
        lastError = markRelayFailure(relayError);
        if (!(relayError instanceof ListenerUnreachable)) break;
      }
    }
    throw lastError;
  };
  const cameHome = (): void => {
    memory.away = false;
    memory.homeAnsweredAt = now();
  };
  /** Beside requests that go through the relay: finds the way back without holding any of them. */
  const lookAround = (): void => {
    void look();
    if (input.lookElsewhere === undefined) return;
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), HOME_LOOK_TIMEOUT_MS);
    void input
      .lookElsewhere(deadline.signal)
      .then(
        (answered) => {
          memory.elsewhere = answered;
        },
        () => undefined,
      )
      .finally(() => clearTimeout(timer));
  };
  const look = (): Promise<HomeLook> => {
    if (memory.looking !== undefined) return memory.looking;
    memory.lookedAt = now();
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), HOME_LOOK_TIMEOUT_MS);
    const looking = input
      .lookHome(deadline.signal)
      .then(
        (response): HomeLook => {
          void response.body?.cancel().catch(() => undefined);
          cameHome();
          return "answered";
        },
        (error: unknown): HomeLook =>
          error instanceof ListenerTrustRefused ? "refused" : "silent",
      )
      .finally(() => {
        clearTimeout(timer);
        if (memory.looking === looking) memory.looking = undefined;
      });
    memory.looking = looking;
    return looking;
  };
  /** Whether a request should go to the private network now. A refused key is for the request to report. */
  const homeAnswers = async (): Promise<boolean> => {
    if (now() - memory.homeAnsweredAt < HOME_FRESH_MS) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<HomeLook>((resolve) => {
      timer = setTimeout(() => resolve("silent"), HOME_WAIT_MS);
    });
    const found = await Promise.race([look(), waited]);
    clearTimeout(timer);
    return found !== "silent";
  };
  return async (request, init) => {
    const hello = isHello(request);
    if (memory.away && !(hello && memory.elsewhere)) {
      const relays = candidates();
      if (relays.length > 0) {
        if (now() - memory.lookedAt >= RELAY_LOOK_HOME_MS) lookAround();
        try {
          return await throughRelay(relays, request, init);
        } catch (error) {
          // A request the caller gave up on says nothing about the relay.
          if (init?.signal?.aborted === true) throw error;
          memory.lookedAt = Number.NEGATIVE_INFINITY;
          if (!(error instanceof ListenerUnreachable) || !(await homeAnswers())) throw error;
          stopIfAborted(init?.signal);
        }
      }
    } else if (!hello && now() - memory.homeAnsweredAt >= HOME_FRESH_MS) {
      const relays = candidates();
      if (relays.length > 0 && !(await homeAnswers())) {
        stopIfAborted(init?.signal);
        try {
          return await throughRelay(relays, request, init);
        } catch (error) {
          // Neither way is quick: the private network gets the time that is left.
          if (!(error instanceof ListenerUnreachable)) throw error;
        }
      }
    }
    let unreachable: ListenerUnreachable;
    try {
      const response = await input.direct(request, init);
      // A hello may have been answered on another address, which says nothing about this one.
      const answeredAt = dialledOriginOf(response);
      if (answeredAt === undefined || answeredAt === new URL(urlOf(request)).origin) cameHome();
      return response;
    } catch (error) {
      memory.homeAnsweredAt = Number.NEGATIVE_INFINITY;
      if (hello) memory.elsewhere = false;
      if (!(error instanceof ListenerUnreachable)) throw error;
      unreachable = error;
    }
    const relays = candidates();
    if (relays.length === 0) throw unreachable;
    return await throughRelay(relays, request, init);
  };
}

/** The phone's runtime has no `throwIfAborted`. */
function stopIfAborted(signal: AbortSignal | null | undefined): void {
  if (signal?.aborted === true) throw signal.reason ?? new ListenerUnreachable();
}

function urlOf(request: RequestInfo | URL): string {
  return typeof request === "string"
    ? request
    : request instanceof URL
      ? request.href
      : request.url;
}

function isHello(request: RequestInfo | URL): boolean {
  return new URL(urlOf(request)).pathname === "/api/remote/hello";
}

function markRelayFailure(error: unknown): unknown {
  return typeof error === "object" && error !== null ? markCarriedByRelay(error) : error;
}

/**
 * The device key's side of a relay admission, for the process that holds the
 * key (the desktop window, the phone). It signs only text that reads exactly
 * as `octant/relay/v1|<challenge>|<host>|<hub>`, or as a host's question
 * through Octant Connect, only for the origin it is asked about, and only
 * when that origin's pairing is with the host the text names; anything else
 * is undefined and nothing is signed. The key never leaves: the answer is the
 * signature and the key's public SPKI.
 */
export function createRelayAdmissionSigner(
  store: Pick<RemoteDeviceKeyStore, "findByOrigin" | "get">,
): (request: {
  readonly origin: unknown;
  readonly payload: unknown;
}) => Promise<RelayAdmissionSignature | undefined> {
  return async ({ origin, payload }) => {
    const hostId = relayAdmissionHost(payload);
    if (hostId === undefined || typeof origin !== "string") return undefined;
    const record = await store.findByOrigin(origin);
    if (record === undefined || String(record.hostId) !== hostId) return undefined;
    const keyPair = await store.get(record.keyId);
    if (keyPair === undefined) return undefined;
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keyPair.privateKey,
      new TextEncoder().encode(payload as string),
    );
    const spki = await crypto.subtle.exportKey("spki", keyPair.publicKey);
    return {
      signature: base64Url(new Uint8Array(signature)),
      deviceSpki: base64Url(new Uint8Array(spki)),
    };
  };
}

/** The host a relay admission is for, when the text is exactly one; nothing else is ever signed. */
export function relayAdmissionHost(payload: unknown): string | undefined {
  return (
    parseRelayAdmissionPayload(payload)?.targetMemberId ??
    (typeof payload === "string" ? parseConnectDevicePayload(payload)?.hostId : undefined)
  );
}

/**
 * What Octant Connect finds a pairing by, read in the process that holds the
 * device key: the digests of the host's identity key, as this device knows it
 * from pairing, and of the key it paired with. Both are public and grant
 * nothing.
 */
export function createPairingIdentifier(
  store: Pick<RemoteDeviceKeyStore, "findByOrigin" | "get">,
): (origin: unknown) => Promise<PairedComputerIdentity | undefined> {
  return async (origin) => {
    if (typeof origin !== "string") return undefined;
    const record = await store.findByOrigin(origin);
    if (record === undefined) return undefined;
    const keyPair = await store.get(record.keyId);
    if (keyPair === undefined) return undefined;
    const spki = await crypto.subtle.exportKey("spki", keyPair.publicKey);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", spki));
    return {
      identityFingerprint: record.hostKeyFingerprint,
      pairingKeyFingerprint: Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
        "",
      ),
    };
  };
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
