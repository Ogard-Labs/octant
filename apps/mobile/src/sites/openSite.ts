import {
  createPairingDeviceKeyAdapter,
  createRemoteConnection,
  type ListenerOriginTrust,
  type ListenerUpgrade,
  type PinnedListenerTransportPort,
  type RemoteDeviceKeyStore,
  type RemoteSessionFacts,
} from "@octant/client-runtime";
import {
  openMobileSiteForwarder,
  type LoopbackListenerPort,
  type MobileSiteEnd,
} from "@octant/client-runtime/mobile-site-forwarder";
import { createRemoteServerProxyClient } from "@octant/client-runtime/remote-server-proxy-client";
import type { RemoteServerGrantSource } from "@octant/contracts";
import type { MobileHostRegistration, MobileHostRegistry } from "../hosts/HostRegistry";
import { createMobileListenerFetch, listenerTrustKeeper } from "../runtime/mobileListenerFetch";
import { SITES_COPY } from "./sitesCopy";

/** What a build of the app needs to show a site: a pinned way to the computer and a port of its own. */
export interface SitePorts {
  readonly pinnedTransport: PinnedListenerTransportPort;
  readonly listen: LoopbackListenerPort;
  /** Carries a page's live reload. */
  readonly upgrade: (input: {
    readonly origin: string;
    readonly trust: () => ListenerOriginTrust;
  }) => ListenerUpgrade;
  /** Forgets what pages left behind, where the platform's web views share one store. */
  readonly forgetPages: () => void;
}

export interface OpenSite {
  /** The server's port on its own computer. */
  readonly serverPort: number;
  /** The page's origin on this phone. */
  readonly pageOrigin: string;
  /** An address that opens `path` once. Each view that shows the page asks for its own. */
  readonly entryUrl: (path?: string) => string;
  /** The page's stand-in in the sample workspace, which has no computer to load it from. */
  readonly sample?: string;
  /** Ends the page: its port, its connections and this phone's proxy session. */
  readonly close: () => void;
}

export type SiteOpening =
  | { readonly status: "opened"; readonly site: OpenSite }
  | { readonly status: "refused"; readonly message: string };

export interface OpenSiteInput {
  readonly ports: SitePorts | undefined;
  readonly host: Pick<MobileHostRegistration, "origin" | "label">;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly routesFor: MobileHostRegistry["routesFor"];
  readonly webBuildVersion: string;
  readonly source: RemoteServerGrantSource;
  readonly signal: AbortSignal;
  readonly onEnded: (reason: MobileSiteEnd) => void;
}

const refused = (message: string): SiteOpening => ({ status: "refused", message });

/**
 * Opens one server of a thread: a proxy session and a grant from the computer,
 * then the phone's own forwarder for it. The computer decides which servers
 * may open, so its refusal is what the person reads.
 *
 * It goes to the computer directly and never through a relay, which the
 * computer refuses to serve sites over.
 */
export async function openSite(input: OpenSiteInput): Promise<SiteOpening> {
  const { ports, host, deviceKeyStore, routesFor } = input;
  if (ports === undefined) return refused(SITES_COPY.needsNewApp);
  const record = await deviceKeyStore.findByOrigin(host.origin);
  if (record === undefined) return refused(SITES_COPY.notPaired(host.label));
  if (record.listenerTrust.current.kind !== "pinned") {
    return refused(SITES_COPY.notPinned(host.label));
  }
  const direct = createMobileListenerFetch({
    deviceKeyStore,
    pinnedTransport: ports.pinnedTransport,
    // Every request here goes to the pinned computer. One that would not is a fault.
    platformFetch: () => Promise.reject(new TypeError("A site is reached only by its pin.")),
    routesFor,
  });
  const deviceKey = createPairingDeviceKeyAdapter(deviceKeyStore, record.keyId);
  const connection = createRemoteConnection({
    origin: host.origin,
    webBuildVersion: input.webBuildVersion,
    fetch: direct,
    deviceKey,
    knownDevice: {
      hostId: String(record.hostId),
      deviceId: record.deviceId,
      credentialGeneration: record.credentialGeneration,
      hostKeyFingerprint: record.hostKeyFingerprint,
    },
  });
  let facts: RemoteSessionFacts | undefined;
  const client = createRemoteServerProxyClient({
    hostName: host.label,
    fetch: direct,
    issueSession: async () => (facts = await connection.issueServerProxySession()),
    sign: (payload) => deviceKey.sign(payload),
  });
  const opening = await client.openGrant(input.source, input.signal);
  if (opening.status === "refused") {
    switch (opening.reason) {
      case "device-revoked":
        return refused(SITES_COPY.revoked(host.label));
      case "host-unreachable":
        return refused(SITES_COPY.notDirect(host.label));
      case "host-busy":
        return refused(SITES_COPY.hostBusy(host.label));
      default:
        return refused(opening.message);
    }
  }
  // Read again: signing in may have taken up a key the computer was changing to.
  const current = await deviceKeyStore.findByOrigin(host.origin);
  if (facts === undefined || current?.keyId !== record.keyId) {
    return refused(SITES_COPY.notPaired(host.label));
  }
  // The session is bound to the address that answered, so the page stays on
  // it. One transport serves the whole page: a page asks for a hundred files,
  // and the phone's secure storage is not read for each.
  const { origin } = facts;
  let trust = current.listenerTrust;
  const keep = listenerTrustKeeper(deviceKeyStore, host.origin, record.keyId);
  const transport = ports.pinnedTransport({
    origin,
    ...(origin === host.origin ? {} : { pairedOrigin: host.origin }),
    trust,
    hostId: record.hostId,
    onTrust: async (previous, next) => {
      await keep(previous, next);
      trust = next;
    },
  });
  if (transport.status === "unavailable") return refused(SITES_COPY.needsNewApp);
  // A page the platform ended with the app open never got to forget itself.
  ports.forgetPages();
  const { grant } = opening;
  const forwarder = await openMobileSiteForwarder({
    grant: { grantId: String(grant.grantId), port: grant.port },
    listenerOrigin: origin,
    listen: ports.listen,
    sign: client.signRelayRequest,
    sendToHost: (request) =>
      transport.fetch(`${origin}${request.pathQuery}`, {
        method: request.method,
        headers: request.headers.map(([name, value]): [string, string] => [name, value]),
        ...(request.body === undefined ? {} : { body: request.body.slice() }),
        signal: request.signal,
      }),
    upgradeToHost: ports.upgrade({ origin, trust: () => trust }),
    copy: {
      ...SITES_COPY.page,
      download: SITES_COPY.page.download(host.label),
      unreachable: SITES_COPY.page.unreachable(host.label),
      serverSilent: SITES_COPY.page.serverSilent(host.label),
      ended: SITES_COPY.ended(host.label),
    },
    onEnded: input.onEnded,
  });
  if (forwarder === undefined) return refused(SITES_COPY.noPort);
  const close = (): void => {
    forwarder.stop();
    client.forget();
    ports.forgetPages();
  };
  if (input.signal.aborted) {
    close();
    return refused(SITES_COPY.noPort);
  }
  return {
    status: "opened",
    site: {
      serverPort: grant.port,
      pageOrigin: forwarder.pageOrigin,
      entryUrl: forwarder.entryUrl,
      close,
    },
  };
}
