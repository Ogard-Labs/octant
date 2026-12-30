import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { signHubLinkRequest, HUB_LINK_HEADER } from "./hubLink";
import {
  HUB_ADMINISTRATION_ROUTES,
  createHubAdministrationRouteHandler,
} from "./hubAdministrationRoutes";
import {
  HubTestNetwork,
  allowComputer,
  startHubTestHost,
  type HubTestHost,
} from "./hubHost.test-support";
import {
  TailscaleCertificateService,
  createTailscaleCertificateSetting,
  type TailscaleDaemonPort,
} from "./tailscaleCertificate";

const unreachableTailscaleDaemon: TailscaleDaemonPort = {
  certificateFor: async () => ({ status: "unavailable", kind: "daemon-not-reachable" }),
};

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const windowId = decodeWindowId("33333333-3333-4333-8333-333333333333");
const capability = "A".repeat(43);
const secret = "desktop-secret";

type RouteOptions = Parameters<typeof createHubAdministrationRouteHandler>[0];

async function setup(extra: Partial<RouteOptions> = {}, network = new HubTestNetwork()) {
  const host = await startHubTestHost({
    name: "Mac mini",
    address: "100.101.102.103",
    network,
    cleanups,
  });
  const authority = new WindowAuthorityStore();
  authority.register({ windowId, capability, now: Date.now() });
  const handle = createHubAdministrationRouteHandler({
    desktopBridgeSecret: secret,
    windowAuthorityStore: authority,
    usage: host.usage,
    provision: host.provision,
    spokeProvision: host.spokeProvision,
    signIn: host.signIn,
    spokeSignIn: host.spokeSignIn,
    certificate: new TailscaleCertificateService({
      setting: createTailscaleCertificateSetting(host.directory),
      daemon: unreachableTailscaleDaemon,
      sink: {
        install: async () => ({ status: "refused", kind: "could-not-apply" }),
        remove: async () => ({ status: "removed" }),
        holdsCertificate: () => false,
      },
      listener: () => host.listener,
      now: Date.now,
    }),
    ...extra,
  });
  return { host, handle };
}

function post(path: string, body: unknown = undefined, headers: Record<string, string> = {}) {
  return new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: {
      "x-octant-desktop-secret": secret,
      "x-octant-window-capability": capability,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function read(path: string, headers: Record<string, string> = {}) {
  return new Request(`http://127.0.0.1${path}`, {
    headers: {
      "x-octant-desktop-secret": secret,
      "x-octant-window-capability": capability,
      ...headers,
    },
  });
}

describe("these settings over the loopback channel", () => {
  it("answers every route it registers and no other", async () => {
    const { handle } = await setup();

    for (const path of Object.values(HUB_ADMINISTRATION_ROUTES)) {
      const response = await handle(
        path === HUB_ADMINISTRATION_ROUTES.status ? read(path) : post(path),
      );
      expect(response, path).toBeDefined();
    }
    expect(await handle(post("/api/desktop/private-listener/enable"))).toBeUndefined();
  });

  it("knows none of the retired group's commands", async () => {
    const { host, handle } = await setup();

    for (const name of [
      "enable",
      "disable",
      "join",
      "join-code",
      "leave",
      "members/remove",
      "promote",
      "owners/add",
      "standby-order",
    ]) {
      expect(await handle(post(`/api/desktop/hub/${name}`)), name).toBeUndefined();
    }
    expect(host.records).toEqual([]);
  });

  it("answers a window the visitor view alone", async () => {
    const view = { links: [], published: true };
    const counts = { enabled: false, grants: 0, streams: 0 };
    const { handle } = await setup({
      visitors: { status: () => counts, setEnabled: vi.fn() },
      spokeVisitors: { view: () => view, share: vi.fn(), stop: vi.fn() },
    });
    const ask = (headers: Record<string, string> = {}) =>
      handle(read(HUB_ADMINISTRATION_ROUTES.visitorSwitch, headers));
    const answered = await ask();
    expect(answered?.status).toBe(200);
    expect(answered?.headers.get("cache-control")).toBe("no-store");
    expect(await answered?.json()).toEqual({ visitors: { hub: counts, spoke: view } });
    for (const headers of [
      { "x-octant-window-capability": "B".repeat(43) },
      { "x-octant-window-capability": "" },
      { "x-octant-desktop-secret": "wrong" },
      { origin: "http://127.0.0.1" },
    ]) {
      expect((await ask(headers))?.status).toBe(401);
    }
  });

  it("turns the Tailscale certificate on only for a window that sends the acknowledgement", async () => {
    const { handle } = await setup();
    const certificate = HUB_ADMINISTRATION_ROUTES.certificate;

    const unacknowledged = await handle(post(certificate, { action: "enable" }));
    expect(unacknowledged?.status).toBe(409);
    expect(await unacknowledged?.json()).toEqual({
      status: "refused",
      kind: "acknowledgement-required",
    });
    const guessed = await handle(
      post(certificate, { action: "enable", acknowledgedCertificateTransparency: "yes" }),
    );
    expect(guessed?.status).toBe(409);
    const unauthenticated = await handle(
      post(
        certificate,
        { action: "enable", acknowledgedCertificateTransparency: true },
        {
          "x-octant-window-capability": "B".repeat(43),
        },
      ),
    );
    expect(unauthenticated?.status).toBe(401);
    const status = await handle(
      new Request(`http://127.0.0.1${certificate}`, {
        headers: {
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
      }),
    );
    expect(await status?.json()).toMatchObject({ enabled: false });
  });

  it("sends a setup only from a window, only while sending is on, and refuses one that could carry a secret", async () => {
    const network = new HubTestNetwork();
    const { host, handle } = await setup({}, network);
    const target = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.104",
      network,
      cleanups,
    });
    await allowComputer(host, target, { incoming: "off", offerSetup: true });
    await allowComputer(target, host, { incoming: "off", receiveSetup: true });
    const computerId = target.hostId;
    const offer = { kind: "update-channel", channel: "preview" };
    const legacy = {
      kind: "plugin",
      catalogId: "octant",
      entryId: "review-helper",
      expectedDigest: `sha256:${"a".repeat(64)}`,
    };

    const switchedOff = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionOffer, { offer, computerId }),
    );
    expect(await switchedOff?.json()).toEqual({
      status: "refused",
      kind: "provision-service-off",
    });
    const unauthenticated = await handle(
      post(
        HUB_ADMINISTRATION_ROUTES.provisionOffer,
        { offer, computerId },
        { "x-octant-window-capability": "B".repeat(43) },
      ),
    );
    expect(unauthenticated?.status).toBe(401);

    // An older command's switch for its whole group turns nothing on here.
    const forGroup = await handle(post(HUB_ADMINISTRATION_ROUTES.provision, { enabled: true }));
    expect(forGroup?.status).toBe(400);
    expect(await forGroup?.json()).toMatchObject({
      message: expect.stringContaining("Groups of computers are gone, so nothing was changed."),
    });
    expect(host.provision.status().enabled).toBe(false);
    await handle(post(HUB_ADMINISTRATION_ROUTES.provision, { enabled: true, direct: true }));
    const retired = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionOffer, { offer: legacy, computerId }),
    );
    expect(await retired?.json()).toEqual({ status: "refused", kind: "kind-unsupported" });
    const secretField = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionOffer, {
        computerId,
        offer: {
          kind: "model-endpoint",
          family: "openai-compatible",
          displayName: "Gateway",
          baseUrl: "https://gateway.example.test/v1",
          protocol: "auto",
          authentication: "key",
          manualModelIds: [],
          apiKey: "x",
        },
      }),
    );
    expect(secretField?.status).toBe(400);
    expect(host.provision.status().offers).toEqual([]);
    const made = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionOffer, { offer, computerId }),
    );
    expect(await made?.json()).toMatchObject({ status: "offered" });

    const status = await handle(read(HUB_ADMINISTRATION_ROUTES.status));
    expect(await status?.json()).toMatchObject({
      provision: {
        targets: [{ memberId: computerId }],
        sent: { enabled: true, offers: [{}] },
      },
    });
    const [offered] = host.provision.status().offers;
    if (offered === undefined) throw new Error("No offer.");
    const withdrawn = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionWithdraw, { offerId: offered.offerId }),
    );
    expect(await withdrawn?.json()).toEqual({ status: "withdrawn" });
    expect(host.provision.status().offers).toEqual([]);
  });

  it("refuses to apply or dismiss a setup that is not here", async () => {
    const { handle } = await setup();

    for (const path of [
      HUB_ADMINISTRATION_ROUTES.provisionApply,
      HUB_ADMINISTRATION_ROUTES.provisionDismiss,
    ]) {
      const response = await handle(
        post(path, { offerId: "55555555-5555-4555-8555-555555555555" }),
      );
      expect(response?.status, path).toBe(409);
      expect(await response?.json(), path).toMatchObject({ status: "refused" });
    }
  });

  it("reads the plan limits of a linked computer that allows it, and refuses where none does", async () => {
    const network = new HubTestNetwork();
    const { host, handle } = await setup({}, network);
    const other = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.104",
      network,
      cleanups,
    });

    const alone = await handle(read(HUB_ADMINISTRATION_ROUTES.usage));
    expect(alone?.status).toBe(409);
    expect(await alone?.json()).toEqual({ status: "refused", kind: "hub-role-off" });

    await allowComputer(host, other, { incoming: "off", useUsage: true });
    await allowComputer(other, host, { incoming: "off", offerUsage: true });
    const answer = await handle(read(HUB_ADMINISTRATION_ROUTES.usage));
    expect(answer?.status).toBe(200);
    expect(await answer?.json()).toMatchObject({
      members: [{ memberId: other.hostId, name: "Laptop", through: "direct", freshness: "ready" }],
    });
  });

  it("refuses a request with a field it does not take", async () => {
    const { handle } = await setup();

    expect(
      (await handle(post(HUB_ADMINISTRATION_ROUTES.provision, { enabled: true, extra: 1 })))
        ?.status,
    ).toBe(400);
    expect(
      (await handle(post(HUB_ADMINISTRATION_ROUTES.provisionWithdraw, { offerId: 7 })))?.status,
    ).toBe(400);
  });
});

describe("who may change these settings", () => {
  async function refusedEverywhere(
    host: HubTestHost,
    handle: Awaited<ReturnType<typeof setup>>["handle"],
    init: (path: string) => Request,
  ) {
    for (const path of Object.values(HUB_ADMINISTRATION_ROUTES)) {
      const response = await handle(init(path));
      expect(response?.status, path).toBe(401);
    }
    // Nothing changed on the host.
    expect(host.provision.status().enabled).toBe(false);
    expect(host.records).toEqual([]);
  }

  it("refuses a request without the desktop secret or without a window capability", async () => {
    const { host, handle } = await setup();

    await refusedEverywhere(host, handle, (path) =>
      post(path, undefined, { "x-octant-desktop-secret": "wrong" }),
    );
    await refusedEverywhere(host, handle, (path) =>
      post(path, undefined, { "x-octant-window-capability": "B".repeat(43) }),
    );
  });

  it("refuses a remote device, whatever session it holds", async () => {
    const { host, handle } = await setup();

    await refusedEverywhere(
      host,
      handle,
      (path) =>
        new Request(`http://127.0.0.1${path}`, {
          method: "POST",
          headers: { cookie: "octant-remote-session=abc", "x-octant-csrf": "x" },
        }),
    );
  });

  it("refuses a request that carries a browser origin or names another host", async () => {
    const { host, handle } = await setup();

    await refusedEverywhere(host, handle, (path) =>
      post(path, undefined, { origin: "https://100.101.102.103:8443" }),
    );
    await refusedEverywhere(
      host,
      handle,
      (path) =>
        new Request(`https://100.101.102.103:8443${path}`, {
          method: "POST",
          headers: {
            "x-octant-desktop-secret": secret,
            "x-octant-window-capability": capability,
          },
        }),
    );
  });

  it("refuses another computer, which signs with its own key and carries no window", async () => {
    const { host, handle } = await setup();
    const header = signHubLinkRequest({
      signHostPayload: host.signHostPayload,
      senderMemberId: host.hostId,
      recipientMemberId: host.hostId,
      method: "POST",
      path: HUB_ADMINISTRATION_ROUTES.provision,
      body: "",
      now: Date.now(),
    });

    await refusedEverywhere(
      host,
      handle,
      (path) =>
        new Request(`http://127.0.0.1${path}`, {
          method: "POST",
          headers: { [HUB_LINK_HEADER]: header },
        }),
    );
  });
});
