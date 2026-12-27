// How a paired device reaches a host when it is away, and the one rule for
// when it does. The person picks nothing: the device uses the private network
// while it answers, and otherwise the Octant Connect service it is signed in
// to, or the host's public entrance, whose address the host told it on the
// private network. The host's own person decides who may come in that way. The
// device relays only when the direct private connection failed before anything
// was sent. Inside the relay it runs the same pinned TLS and the same
// signed-hello check as at home; a refusal of the host's key is never retried
// through a relay. A plain browser has no relay: only the desktop app and the
// phone build one.

import { parseConnectDevicePayload } from "@octant/domain/octant-connect-policy";
import type { PairedComputerIdentity } from "@octant/contracts/desktop-bridge";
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

/** The host's public entrance, as the host last told this device on the private network. */
export interface PairedHostEntrance {
  readonly address?: RelayAddress;
  /** Ordered standby addresses learned earlier, tried when the first is unreachable. */
  readonly fallbacks?: ReadonlyArray<RelayAddress>;
}

/**
 * The ways to a host from outside its private network, in the order to try
 * them: Octant Connect, which carries files as they are, then the entrance's
 * addresses. Empty without a device key to sign with, or while there is
 * neither a sign-in nor a readable address.
 */
export function relayRoutesFor(input: {
  readonly entrance: PairedHostEntrance | undefined;
  readonly signer?: {
    readonly targetMemberId: string;
    readonly admit: ListenerRelayRoute["admit"];
  };
  /** Starts a connection through Octant Connect; absent while this app is not signed in. */
  readonly connect?: ConnectRelayRoute["open"];
}): ReadonlyArray<RelayRoute> {
  const { connect, entrance, signer } = input;
  if (signer === undefined) return [];
  const { admit, targetMemberId } = signer;
  const routes: RelayRoute[] =
    connect === undefined ? [] : [{ hostId: targetMemberId, open: connect, admit }];
  const seen = new Set<string>();
  for (const { hubMemberId, relayUrl } of [
    ...(entrance?.address === undefined ? [] : [entrance.address]),
    ...(entrance?.fallbacks ?? []),
  ]) {
    if (!isRelayUrl(relayUrl) || seen.has(relayUrl)) continue;
    seen.add(relayUrl);
    routes.push({ url: relayUrl, targetMemberId, hubMemberId: String(hubMemberId), admit });
  }
  return routes;
}

/** A fetch over one of those ways, whose answers say which one carried them. */
export function relayNamedFetch(route: RelayRoute, fetch: Fetch): Fetch {
  const relay = "open" in route ? "connect" : "entrance";
  return async (request, init) => markCarriedByRelay(await fetch(request, init), relay);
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
type Relays = ReadonlyArray<Fetch>;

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
 * pairing or the ways around the private network change.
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

/**
 * A hello still under way on the private network after its share of the
 * handshake ran out. It runs on beside the relay, and the first answer wins: a
 * hello carries no authority, so both may arrive.
 */
export interface SlowHello {
  readonly answer: Promise<Response>;
  readonly stop: () => void;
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
 * `relays` is asked only when one may be needed, so signing out takes effect at
 * once. A request that may have left on one way fails rather
 * than being sent a second time on the other.
 */
export function createRelayFallbackFetch(input: {
  readonly direct: Fetch;
  /** Asks the host for nothing in particular on the origin requests go to; any answer will do. */
  readonly lookHome: (signal: AbortSignal) => Promise<Response>;
  /** Whether the host answers on another of its private addresses. Only a hello can move there. */
  readonly lookElsewhere?: (signal: AbortSignal) => Promise<boolean>;
  /** The ways around the private network, in the order to try them. */
  readonly relays: () => Relays | Promise<Relays>;
  /** The hello that `direct` gave up waiting for, while it is still under way. */
  readonly slowHello?: () => SlowHello | undefined;
  readonly now?: () => number;
  /** Shared by every fetch built for the same host; absent, this fetch keeps its own. */
  readonly away?: RelayAwayMemory;
}): Fetch {
  const now = input.now ?? Date.now;
  const memory = input.away ?? createRelayAwayMemory();
  const throughRelay = async (
    relays: Relays,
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
  /** Whether an answer says the private network is there on the origin requests go to. */
  const answeredAtHome = (request: RequestInfo | URL, response: Response): void => {
    // A hello may have been answered on another address, which says nothing about this one.
    const answeredAt = dialledOriginOf(response);
    if (answeredAt === undefined || answeredAt === new URL(urlOf(request)).origin) cameHome();
  };
  const besideRelay = (
    relays: Relays,
    slow: SlowHello,
    request: RequestInfo | URL,
    init: RequestInit | undefined,
  ): Promise<Response> => {
    const relaying = new AbortController();
    const unfollow = followAbort(init?.signal, relaying);
    return new Promise<Response>((resolve, reject) => {
      let settled = false;
      const failed: { relay?: unknown; direct?: unknown } = {};
      const both = (): void => {
        if (!("relay" in failed) || !("direct" in failed)) return;
        settled = true;
        reject(failed.relay);
      };
      void throughRelay(relays, request, { ...init, signal: relaying.signal }).then(
        (response) => {
          if (settled) return void response.body?.cancel().catch(() => undefined);
          settled = true;
          slow.stop();
          resolve(response);
        },
        (error: unknown) => {
          unfollow();
          failed.relay = error;
          if (!settled) both();
        },
      );
      const stopRelay = (): void => {
        settled = true;
        unfollow();
        relaying.abort();
      };
      void slow.answer.then(
        (response) => {
          if (settled) return void response.body?.cancel().catch(() => undefined);
          stopRelay();
          answeredAtHome(request, response);
          resolve(response);
        },
        (error: unknown) => {
          failed.direct = error;
          if (settled) return;
          // A refusal of the host's key ends it, whichever way was quicker.
          if (error instanceof ListenerTrustRefused) {
            stopRelay();
            reject(error);
          } else both();
        },
      );
    });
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
  /**
   * A hello through the relay, given up for a look at the private network that
   * answers first: undefined then, and the hello goes home. It carries no
   * authority, so it may have left on both ways. Without this the first
   * request after coming home would wait out a relay that no longer answers.
   */
  const helloThroughRelay = async (
    relays: Relays,
    request: RequestInfo | URL,
    init: RequestInit | undefined,
  ): Promise<Response | undefined> => {
    const relaying = new AbortController();
    const unfollow = followAbort(init?.signal, relaying);
    const relayed = throughRelay(relays, request, { ...init, signal: relaying.signal });
    relayed.catch(unfollow);
    const found = await Promise.race([
      relayed,
      look().then((home) => (home === "answered" ? undefined : relayed)),
    ]);
    if (found !== undefined) return found;
    unfollow();
    relaying.abort();
    void relayed.then(
      (response) => response.body?.cancel(),
      () => undefined,
    );
    return undefined;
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
      const relays = await input.relays();
      if (relays.length > 0) {
        if (hello || now() - memory.lookedAt >= RELAY_LOOK_HOME_MS) lookAround();
        try {
          const relayed = await (hello ? helloThroughRelay : throughRelay)(relays, request, init);
          if (relayed !== undefined) return relayed;
        } catch (error) {
          // A request the caller gave up on says nothing about the relay.
          if (init?.signal?.aborted === true) throw error;
          memory.lookedAt = Number.NEGATIVE_INFINITY;
          if (!(error instanceof ListenerUnreachable) || !(await homeAnswers())) throw error;
          stopIfAborted(init?.signal);
        }
      }
    } else if (!hello && now() - memory.homeAnsweredAt >= HOME_FRESH_MS) {
      const relays = await input.relays();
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
      answeredAtHome(request, response);
      return response;
    } catch (error) {
      memory.homeAnsweredAt = Number.NEGATIVE_INFINITY;
      if (hello) memory.elsewhere = false;
      if (!(error instanceof ListenerUnreachable)) throw error;
      unreachable = error;
    }
    const relays = await input.relays();
    if (relays.length === 0) throw unreachable;
    const slow = input.slowHello?.();
    return await (slow === undefined
      ? throughRelay(relays, request, init)
      : besideRelay(relays, slow, request, init));
  };
}

/** Aborts with the caller's own signal; the phone's runtime has no `AbortSignal.any`. */
export function followAbort(
  outer: AbortSignal | null | undefined,
  controller: AbortController,
): () => void {
  if (outer === null || outer === undefined) return () => undefined;
  if (outer.aborted) {
    controller.abort(outer.reason);
    return () => undefined;
  }
  const follow = (): void => controller.abort(outer.reason);
  outer.addEventListener("abort", follow, { once: true });
  return () => outer.removeEventListener("abort", follow);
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
