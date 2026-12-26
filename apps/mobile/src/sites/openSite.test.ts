import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createInMemoryDeviceKeyStore,
  type ListenerOriginTrust,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import type { RemoteServerGrantSource } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { openSite, type OpenSiteInput, type SitePorts } from "./openSite";
import { SITES_COPY } from "./sitesCopy";

const ORIGIN = "https://100.101.102.103:8443";
const SECOND = "https://192.168.1.20:8443";
const PIN = `sha256-${Buffer.alloc(32, 1).toString("base64url")}`;
const NEXT_PIN = `sha256-${Buffer.alloc(32, 2).toString("base64url")}`;
const GRANT = `rsg_${"ab".repeat(32)}`;

const seams = vi.hoisted(() => ({
  openGrant: vi.fn(),
  forget: vi.fn(),
  openForwarder: vi.fn(),
  issueSession: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  createRemoteConnection: () => ({ issueServerProxySession: seams.issueSession }),
}));
vi.mock("@octant/client-runtime/remote-server-proxy-client", () => ({
  createRemoteServerProxyClient: (options: { readonly issueSession: () => Promise<unknown> }) => ({
    openGrant: async (...input: unknown[]) => {
      await options.issueSession();
      return seams.openGrant(...input);
    },
    signRelayRequest: vi.fn(),
    forget: seams.forget,
  }),
}));
vi.mock("@octant/client-runtime/mobile-site-forwarder", () => ({
  openMobileSiteForwarder: seams.openForwarder,
}));

function storeWith(trust: ListenerOriginTrust | undefined) {
  const kept: { trust: ListenerOriginTrust | undefined } = { trust };
  const store: RemoteDeviceKeyStore = {
    ...createInMemoryDeviceKeyStore(),
    findByOrigin: async (origin) =>
      kept.trust === undefined || origin !== ORIGIN
        ? undefined
        : {
            keyId: "key",
            origin,
            hostId: decodeStableHostId("11111111-1111-4111-8111-111111111111"),
            deviceId: "device",
            credentialGeneration: 1,
            hostKeyFingerprint: "f".repeat(64),
            listenerTrust: kept.trust,
          },
    updateListenerTrust: async (_keyId, _previous, next) => {
      kept.trust = next;
      return true;
    },
  };
  return { kept, store };
}

function setup(
  overrides: Partial<OpenSiteInput> = {},
  trust: ListenerOriginTrust | undefined = { current: { kind: "pinned", pin: PIN } },
) {
  const pinnedFetch = vi.fn(async (..._input: Parameters<typeof fetch>) => new Response("page"));
  const forgetPages = vi.fn();
  const upgrade = vi.fn<SitePorts["upgrade"]>(() => vi.fn());
  const pinnedTransport = vi.fn<SitePorts["pinnedTransport"]>(() => ({
    status: "available",
    fetch: pinnedFetch,
  }));
  const { kept, store } = storeWith(trust);
  const abort = new AbortController();
  const input: OpenSiteInput = {
    ports: { pinnedTransport, listen: vi.fn(), upgrade, forgetPages },
    host: { origin: ORIGIN, label: "Studio Mac" },
    deviceKeyStore: store,
    routesFor: async () => undefined,
    webBuildVersion: "0.1.0",
    source: { surface: "local-servers" } as RemoteServerGrantSource,
    signal: abort.signal,
    onEnded: vi.fn(),
    ...overrides,
  };
  return { abort, forgetPages, input, kept, pinnedFetch, pinnedTransport, upgrade };
}

beforeEach(() => {
  vi.clearAllMocks();
  seams.issueSession.mockResolvedValue({ origin: ORIGIN });
  seams.openGrant.mockResolvedValue({ status: "opened", grant: { grantId: GRANT, port: 5173 } });
  seams.openForwarder.mockResolvedValue({
    pageOrigin: "http://127.0.0.1:50123",
    entryUrl: () => "http://127.0.0.1:50123/.octant/open/ab",
    stop: seams.stop,
  });
});

describe("opening a paired computer's site on the phone", () => {
  it("shows the granted server through the phone's own port, and leaves nothing when closed", async () => {
    const { forgetPages, input } = setup();
    const opening = await openSite(input);
    if (opening.status !== "opened") throw new Error(opening.message);
    expect(opening.site).toMatchObject({ serverPort: 5173, pageOrigin: "http://127.0.0.1:50123" });
    expect(seams.openForwarder).toHaveBeenCalledWith(
      expect.objectContaining({
        grant: { grantId: GRANT, port: 5173 },
        listenerOrigin: ORIGIN,
        listen: input.ports?.listen,
      }),
    );
    expect(seams.stop).not.toHaveBeenCalled();
    // What a page left when the platform ended the app goes before the next one opens.
    expect(forgetPages).toHaveBeenCalledTimes(1);
    expect(forgetPages.mock.invocationCallOrder[0]).toBeLessThan(
      seams.openForwarder.mock.invocationCallOrder[0] ?? 0,
    );
    opening.site.close();
    expect(seams.stop).toHaveBeenCalledTimes(1);
    expect(seams.forget).toHaveBeenCalledTimes(1);
    expect(forgetPages).toHaveBeenCalledTimes(2);
  });

  it("sends the page's requests to the address that made its session, under the pairing's pin", async () => {
    seams.issueSession.mockResolvedValue({ origin: SECOND });
    const { input, kept, pinnedFetch, pinnedTransport, upgrade } = setup();
    await openSite(input);
    const [transport] = pinnedTransport.mock.lastCall ?? [];
    expect(transport).toMatchObject({
      origin: SECOND,
      pairedOrigin: ORIGIN,
      trust: { current: { kind: "pinned", pin: PIN } },
    });
    const [options] = seams.openForwarder.mock.lastCall ?? [];
    await options.sendToHost({
      method: "GET",
      pathQuery: `/api/server-proxy/${GRANT}/a?b=1`,
      headers: [["accept", "text/html"]],
      body: undefined,
      signal: input.signal,
    });
    expect(pinnedFetch.mock.lastCall?.[0]).toBe(`${SECOND}/api/server-proxy/${GRANT}/a?b=1`);

    // A key the computer changes to is kept with the pairing, and live reload follows it.
    const next: ListenerOriginTrust = { current: { kind: "pinned", pin: NEXT_PIN } };
    await transport?.onTrust?.({ current: { kind: "pinned", pin: PIN } }, next);
    expect(kept.trust).toEqual(next);
    expect(upgrade.mock.lastCall?.[0].origin).toBe(SECOND);
    expect(upgrade.mock.lastCall?.[0].trust()).toEqual(next);
  });

  it("asks the computer nothing where the app or the pairing cannot carry a site", async () => {
    for (const [message, over, trust] of [
      [SITES_COPY.needsNewApp, { ports: undefined }, { current: { kind: "pinned", pin: PIN } }],
      [SITES_COPY.notPaired("Studio Mac"), { host: { origin: SECOND, label: "Studio Mac" } }],
      [SITES_COPY.notPinned("Studio Mac"), {}, { current: { kind: "public" } }],
    ] as ReadonlyArray<[string, Partial<OpenSiteInput>, (ListenerOriginTrust | undefined)?]>) {
      const { input } = trust === undefined ? setup(over) : setup(over, trust);
      await expect(openSite(input)).resolves.toEqual({ status: "refused", message });
    }
    expect(seams.openGrant).not.toHaveBeenCalled();
  });

  it("says what stopped it, in the computer's words where the computer decided", async () => {
    for (const [reason, message] of [
      ["device-revoked", SITES_COPY.revoked("Studio Mac")],
      ["host-unreachable", SITES_COPY.notDirect("Studio Mac")],
      ["host-busy", SITES_COPY.hostBusy("Studio Mac")],
      ["not-octant-owned", "Octant didn't start this server."],
    ]) {
      seams.openGrant.mockResolvedValue({
        status: "refused",
        reason,
        message: "Octant didn't start this server.",
      });
      await expect(openSite(setup().input)).resolves.toEqual({ status: "refused", message });
    }
    expect(seams.openForwarder).not.toHaveBeenCalled();
  });

  it("closes what it opened when the person left meanwhile, and says when the phone gave no port", async () => {
    const left = setup();
    seams.openForwarder.mockImplementationOnce(async () => {
      left.abort.abort();
      return { pageOrigin: "", entryUrl: () => "", stop: seams.stop };
    });
    await expect(openSite(left.input)).resolves.toMatchObject({ status: "refused" });
    expect(seams.stop).toHaveBeenCalledTimes(1);

    seams.openForwarder.mockResolvedValueOnce(undefined);
    await expect(openSite(setup().input)).resolves.toEqual({
      status: "refused",
      message: SITES_COPY.noPort,
    });
  });
});
