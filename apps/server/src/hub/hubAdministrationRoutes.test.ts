import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { signHubLinkRequest, HUB_LINK_HEADER } from "./hubLink";
import {
  HUB_ADMINISTRATION_ROUTES,
  createHubAdministrationRouteHandler,
} from "./hubAdministrationRoutes";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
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

async function setup(
  listenerStatus?: Parameters<typeof startHubTestHost>[0]["listenerStatus"],
  network = new HubTestNetwork(),
  delegationAccepting?: { read: () => boolean; set: (accepting: boolean) => void },
  visitorServices: Pick<
    Parameters<typeof createHubAdministrationRouteHandler>[0],
    "visitors" | "spokeVisitors"
  > = {},
  peerGrantChanged?: (memberId: string) => Promise<void>,
) {
  const host = await startHubTestHost({
    name: "Mac mini",
    address: "100.101.102.103",
    network,
    cleanups,
    ...(listenerStatus === undefined ? {} : { listenerStatus }),
  });
  const authority = new WindowAuthorityStore();
  authority.register({ windowId, capability, now: Date.now() });
  const handle = createHubAdministrationRouteHandler({
    desktopBridgeSecret: secret,
    windowAuthorityStore: authority,
    hub: host.hub,
    spoke: host.spoke,
    ...(delegationAccepting === undefined ? {} : { delegationAccepting }),
    ...visitorServices,
    ...(peerGrantChanged === undefined ? {} : { peerGrantChanged }),
    pairedMergeUnlock: host.pairedMergeUnlock,
    ownerApprovalAnswerUnlock: host.ownerApprovalAnswerUnlock,
    failover: host.failover,
    wake: host.wake,
    spokeWake: host.spokeWake,
    push: host.push,
    spokePush: host.spokePush,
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

describe("hub administration over the loopback channel", () => {
  it("answers every route it registers and no other", async () => {
    const { handle } = await setup();

    for (const path of Object.values(HUB_ADMINISTRATION_ROUTES)) {
      const response = await handle(
        path === HUB_ADMINISTRATION_ROUTES.status
          ? new Request(`http://127.0.0.1${path}`, {
              headers: {
                "x-octant-desktop-secret": secret,
                "x-octant-window-capability": capability,
              },
            })
          : post(path, path === HUB_ADMINISTRATION_ROUTES.grant ? {} : undefined),
      );
      expect(response, path).toBeDefined();
    }
    expect(await handle(post("/api/desktop/hub/members"))).toBeUndefined();
    expect(await handle(post("/api/desktop/private-listener/enable"))).toBeUndefined();
  });

  it("lets a window stop and resume taking delegated work, and reads the switch in the status", async () => {
    let accepting = true;
    const { handle } = await setup(undefined, new HubTestNetwork(), {
      read: () => accepting,
      set: (value) => {
        accepting = value;
      },
    });
    const status = async () =>
      (await (
        await handle(
          new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.status}`, {
            headers: {
              "x-octant-desktop-secret": secret,
              "x-octant-window-capability": capability,
            },
          }),
        )
      )?.json()) as { delegation?: { accepting: boolean } };

    expect((await status()).delegation).toEqual({ accepting: true });
    const off = await handle(
      post(HUB_ADMINISTRATION_ROUTES.delegationAccepting, { accepting: false }),
    );
    expect(off?.status).toBe(200);
    expect(accepting).toBe(false);
    expect((await status()).delegation).toEqual({ accepting: false });
    // The window channel's secret is what admits it; without it nothing changes.
    const unsigned = await handle(
      post(
        HUB_ADMINISTRATION_ROUTES.delegationAccepting,
        { accepting: true },
        {
          "x-octant-desktop-secret": "wrong",
        },
      ),
    );
    expect(unsigned?.status).not.toBe(200);
    expect(accepting).toBe(false);
  });

  it("answers a window the visitor view alone", async () => {
    const view = { links: [], comments: [], published: true };
    const counts = { enabled: false, grants: 0, streams: 0 };
    const { handle } = await setup(undefined, new HubTestNetwork(), undefined, {
      visitors: { status: () => counts, setEnabled: vi.fn() },
      spokeVisitors: { view: () => view, share: vi.fn(), stop: vi.fn(), decideComment: vi.fn() },
    });
    const read = (headers: Record<string, string> = {}) =>
      handle(
        new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.visitorSwitch}`, {
          headers: {
            "x-octant-desktop-secret": secret,
            "x-octant-window-capability": capability,
            ...headers,
          },
        }),
      );
    const answered = await read();
    expect(answered?.status).toBe(200);
    expect(answered?.headers.get("cache-control")).toBe("no-store");
    expect(await answered?.json()).toEqual({ visitors: { hub: counts, spoke: view } });
    for (const headers of [
      { "x-octant-window-capability": "B".repeat(43) },
      { "x-octant-window-capability": "" },
      { "x-octant-desktop-secret": "wrong" },
      { origin: "http://127.0.0.1" },
    ]) {
      expect((await read(headers))?.status).toBe(401);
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

  it("turns the hub role on and off for a window and journals each change with its principal", async () => {
    const { host, handle } = await setup();

    const enabled = await handle(post(HUB_ADMINISTRATION_ROUTES.enable));
    expect(enabled?.status).toBe(200);
    expect(host.hub.status().enabled).toBe(true);
    const disabled = await handle(post(HUB_ADMINISTRATION_ROUTES.disable));
    expect(disabled?.status).toBe(200);

    expect(host.records.map((record) => [record.change, record.actingPrincipal.kind])).toEqual([
      ["hub-role-enabled", "local-window"],
      ["hub-role-disabled", "local-window"],
    ]);
  });

  it("turns the owner unlock before a paired client's merge on and off for a window, and shows it in the status", async () => {
    const { host, handle } = await setup();
    const status = async () =>
      (
        await handle(
          new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.status}`, {
            headers: {
              "x-octant-desktop-secret": secret,
              "x-octant-window-capability": capability,
            },
          }),
        )
      )?.json();

    expect(await status()).toMatchObject({ pairedMergeUnlock: false });
    const on = await handle(post(HUB_ADMINISTRATION_ROUTES.pairedMergeUnlock, { enabled: true }));
    expect(await on?.json()).toEqual({ status: "changed", enabled: true });
    expect(await status()).toMatchObject({ pairedMergeUnlock: true });
    await handle(post(HUB_ADMINISTRATION_ROUTES.pairedMergeUnlock, { enabled: false }));

    expect(host.pairedMergeUnlock.required()).toBe(false);
    expect(host.records.map((record) => [record.change, record.actingPrincipal.kind])).toEqual([
      ["paired-merge-unlock-on", "local-window"],
      ["paired-merge-unlock-off", "local-window"],
    ]);
  });

  it("lets a window ask for an owner unlock per approval answer, reports it in the status, and journals each change", async () => {
    const { host, handle } = await setup();
    const status = async () =>
      (
        await handle(
          new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.status}`, {
            headers: {
              "x-octant-desktop-secret": secret,
              "x-octant-window-capability": capability,
            },
          }),
        )
      )?.json();

    expect(await status()).toMatchObject({ ownerApprovalAnswerUnlock: false });
    const on = await handle(
      post(HUB_ADMINISTRATION_ROUTES.ownerApprovalAnswerUnlock, { enabled: true }),
    );
    expect(await on?.json()).toEqual({ status: "changed", enabled: true });
    expect(await status()).toMatchObject({ ownerApprovalAnswerUnlock: true });
    await handle(post(HUB_ADMINISTRATION_ROUTES.ownerApprovalAnswerUnlock, { enabled: false }));

    expect(host.ownerApprovalAnswerUnlock.required()).toBe(false);
    expect(host.records.map((record) => [record.change, record.actingPrincipal.kind])).toEqual([
      ["owner-approval-answer-unlock-on", "local-window"],
      ["owner-approval-answer-unlock-off", "local-window"],
    ]);
  });

  it("turns the wake service on and off only for a window, only on a hub, and journals it with its principal", async () => {
    const { host, handle } = await setup();

    const beforeTheHub = await handle(post(HUB_ADMINISTRATION_ROUTES.wake, { enabled: true }));
    expect(beforeTheHub?.status).toBe(409);
    expect(await beforeTheHub?.json()).toEqual({ status: "refused", kind: "hub-role-off" });

    await handle(post(HUB_ADMINISTRATION_ROUTES.enable));
    const unauthenticated = await handle(
      post(
        HUB_ADMINISTRATION_ROUTES.wake,
        { enabled: true },
        { "x-octant-window-capability": "B".repeat(43) },
      ),
    );
    expect(unauthenticated?.status).toBe(401);
    expect(host.wake.status().enabled).toBe(false);

    const on = await handle(post(HUB_ADMINISTRATION_ROUTES.wake, { enabled: true }));
    expect(await on?.json()).toEqual({ status: "changed", enabled: true });
    expect(host.wake.status().enabled).toBe(true);
    const status = await handle(
      new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.status}`, {
        headers: { "x-octant-desktop-secret": secret, "x-octant-window-capability": capability },
      }),
    );
    expect(await status?.json()).toMatchObject({
      wake: { hub: { enabled: true, spokes: [] }, spoke: { sharing: false, reported: 0 } },
    });
    await handle(post(HUB_ADMINISTRATION_ROUTES.wake, { enabled: false }));
    expect(host.records.map((record) => [record.change, record.actingPrincipal.kind])).toEqual([
      ["hub-role-enabled", "local-window"],
      ["wake-switch-changed", "local-window"],
      ["wake-switch-changed", "local-window"],
    ]);
  });

  it("turns the push sender on and off only for a window, only on a hub, and journals it with its principal", async () => {
    const { host, handle } = await setup();

    const beforeTheHub = await handle(post(HUB_ADMINISTRATION_ROUTES.push, { enabled: true }));
    expect(beforeTheHub?.status).toBe(409);
    expect(await beforeTheHub?.json()).toEqual({ status: "refused", kind: "hub-role-off" });

    await handle(post(HUB_ADMINISTRATION_ROUTES.enable));
    const unauthenticated = await handle(
      post(
        HUB_ADMINISTRATION_ROUTES.push,
        { enabled: true },
        { "x-octant-window-capability": "B".repeat(43) },
      ),
    );
    expect(unauthenticated?.status).toBe(401);
    expect(host.push.status().enabled).toBe(false);
    const malformed = await handle(post(HUB_ADMINISTRATION_ROUTES.push, { enabled: true, x: 1 }));
    expect(malformed?.status).toBe(400);

    const on = await handle(post(HUB_ADMINISTRATION_ROUTES.push, { enabled: true }));
    expect(await on?.json()).toEqual({ status: "changed", enabled: true });
    expect(host.push.status().enabled).toBe(true);
    const status = await handle(
      new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.status}`, {
        headers: { "x-octant-desktop-secret": secret, "x-octant-window-capability": capability },
      }),
    );
    expect(await status?.json()).toMatchObject({
      push: { hub: { enabled: true, spokes: [] }, spoke: { handing: false } },
    });
    await handle(post(HUB_ADMINISTRATION_ROUTES.push, { enabled: false }));
    expect(host.records.map((record) => [record.change, record.actingPrincipal.kind])).toEqual([
      ["hub-role-enabled", "local-window"],
      ["push-switch-changed", "local-window"],
      ["push-switch-changed", "local-window"],
    ]);
  });

  it("makes offers only in a window on a hub whose offer switch is on, and refuses an offer that could carry a secret", async () => {
    const { host, handle } = await setup();
    const offer = {
      kind: "plugin",
      catalogId: "octant",
      entryId: "review-helper",
      expectedDigest: `sha256:${"a".repeat(64)}`,
    };

    const beforeTheHub = await handle(post(HUB_ADMINISTRATION_ROUTES.provision, { enabled: true }));
    expect(await beforeTheHub?.json()).toEqual({ status: "refused", kind: "hub-role-off" });
    await handle(post(HUB_ADMINISTRATION_ROUTES.enable));
    const switchedOff = await handle(post(HUB_ADMINISTRATION_ROUTES.provisionOffer, { offer }));
    expect(await switchedOff?.json()).toEqual({
      status: "refused",
      kind: "provision-service-off",
    });
    const unauthenticated = await handle(
      post(
        HUB_ADMINISTRATION_ROUTES.provisionOffer,
        { offer },
        { "x-octant-window-capability": "B".repeat(43) },
      ),
    );
    expect(unauthenticated?.status).toBe(401);

    await handle(post(HUB_ADMINISTRATION_ROUTES.provision, { enabled: true }));
    const secretField = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionOffer, {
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
    const made = await handle(post(HUB_ADMINISTRATION_ROUTES.provisionOffer, { offer }));
    expect(await made?.json()).toMatchObject({ status: "offered", delivered: 0 });
    expect(host.provision.status().offers).toHaveLength(1);

    const status = await handle(
      new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.status}`, {
        headers: { "x-octant-desktop-secret": secret, "x-octant-window-capability": capability },
      }),
    );
    expect(await status?.json()).toMatchObject({
      provision: { hub: { enabled: true }, spoke: { offering: false, proposals: [] } },
    });
    const [offered] = host.provision.status().offers;
    if (offered === undefined) throw new Error("No offer.");
    const withdrawn = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionWithdraw, { offerId: offered.offerId }),
    );
    expect(await withdrawn?.json()).toEqual({ status: "withdrawn" });
    expect(host.provision.status().offers).toEqual([]);
  });

  it("applies, dismisses, and sets applying on arrival only for a window, and only for the three kinds", async () => {
    const { handle } = await setup();

    const notJoined = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionApply, {
        offerId: "55555555-5555-4555-8555-555555555555",
      }),
    );
    expect(await notJoined?.json()).toEqual({ status: "refused", kind: "not-a-spoke" });
    const dismissed = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionDismiss, {
        offerId: "55555555-5555-4555-8555-555555555555",
      }),
    );
    expect(await dismissed?.json()).toEqual({ status: "refused", kind: "not-a-spoke" });
    const routine = await handle(
      post(HUB_ADMINISTRATION_ROUTES.provisionAutoApply, { kind: "routine", enabled: true }),
    );
    expect(routine?.status).toBe(400);
    const unauthenticated = await handle(
      post(
        HUB_ADMINISTRATION_ROUTES.provisionAutoApply,
        { kind: "plugin", enabled: true },
        { "x-octant-window-capability": "B".repeat(43) },
      ),
    );
    expect(unauthenticated?.status).toBe(401);
  });

  it("enters a hardware address only on a spoke and only when it is one", async () => {
    const { handle } = await setup();

    const notJoined = await handle(
      post(HUB_ADMINISTRATION_ROUTES.wakeHardwareAddress, { address: "aa:bb:cc:00:11:22" }),
    );
    expect(notJoined?.status).toBe(409);
    expect(await notJoined?.json()).toEqual({ status: "refused", kind: "not-a-spoke" });
    const malformed = await handle(
      post(HUB_ADMINISTRATION_ROUTES.wakeHardwareAddress, {
        address: "aa:bb:cc:00:11:22",
        extra: 1,
      }),
    );
    expect(malformed?.status).toBe(400);
  });

  it("holds a member's threads to its grant after each change the person makes to it, and only after a change", async () => {
    const network = new HubTestNetwork();
    const held: string[] = [];
    const { host, handle } = await setup(undefined, network, undefined, {}, async (memberId) => {
      held.push(memberId);
    });
    const hub = await startHubTestHost({
      name: "Hub",
      address: "100.101.102.1",
      network,
      cleanups,
    });
    hub.hub.enable({ kind: "local-window" });
    const laptop = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.2",
      network,
      cleanups,
    });
    for (const spoke of [host, laptop]) {
      const minted = hub.hub.mintJoinCode({ owner: false });
      if (minted.status !== "minted") throw new Error(minted.status);
      const started = await spoke.spoke.startJoin({ code: minted.code });
      if (started.status !== "awaiting-approval") throw new Error(started.status);
      const [pending] = hub.administration.listPendingPairings();
      if (pending === undefined) throw new Error("expected pending pairing");
      hub.administration.approvePairing({ ticketId: pending.ticketId });
      const finished = await spoke.spoke.finishJoin({ kind: "local-window" });
      if (finished.status !== "joined") throw new Error(finished.status);
    }
    await vi.waitFor(() => {
      const joined = host.spoke.status();
      if (joined.membership !== "member") throw new Error("not yet joined");
      expect(joined.acceptedMemberIds).toContain(laptop.hostId);
    });

    const lowered = await handle(
      post(HUB_ADMINISTRATION_ROUTES.peerGrantLevel, { memberId: laptop.hostId, level: "plan" }),
    );
    expect(lowered?.status).toBe(200);
    expect(held).toEqual([laptop.hostId]);
    const off = await handle(
      post(HUB_ADMINISTRATION_ROUTES.peerThreadActions, { memberId: laptop.hostId, projects: [] }),
    );
    expect(off?.status).toBe(200);
    expect(held).toEqual([laptop.hostId, laptop.hostId]);
    // A change refused changes no grant, and holds nothing.
    const stranger = await handle(
      post(HUB_ADMINISTRATION_ROUTES.peerGrantLevel, {
        memberId: "44444444-4444-4444-8444-444444444444",
        level: "plan",
      }),
    );
    expect(stranger?.status).not.toBe(200);
    expect(held).toHaveLength(2);
  });

  it("refuses to turn the hub role on while the listener has a public address", async () => {
    const { host, handle } = await setup({
      hostname: "203.0.113.7",
      origin: "https://203.0.113.7:8443",
    });

    const response = await handle(post(HUB_ADMINISTRATION_ROUTES.enable));

    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({ status: "refused", kind: "listener-not-private" });
    expect(host.hub.status().enabled).toBe(false);
    expect(host.records).toEqual([]);
  });

  it("refuses to turn the hub role on while the listener is off", async () => {
    const { handle } = await setup({ state: "disabled", enabled: false });

    const response = await handle(post(HUB_ADMINISTRATION_ROUTES.enable));

    expect(await response?.json()).toEqual({ status: "refused", kind: "listener-not-running" });
  });

  it("accepts a join code only from a window and refuses one for a hub that is not on", async () => {
    const { handle } = await setup();

    const response = await handle(post(HUB_ADMINISTRATION_ROUTES.joinCode, { owner: true }));

    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({ status: "refused", kind: "hub-role-off" });
  });

  it("refuses a join code that names a public hub address before contacting it", async () => {
    const { handle } = await setup();
    const forged = `octant-pair-1.${Buffer.from(
      JSON.stringify({
        origin: "https://203.0.113.7:8443",
        ticketId: "11111111-1111-4111-8111-111111111111",
        ticketProof: "A".repeat(43),
        pin: `sha256-${Buffer.alloc(32, 1).toString("base64url")}`,
      }),
    ).toString("base64url")}`;

    const response = await handle(post(HUB_ADMINISTRATION_ROUTES.join, { code: forged }));

    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({ status: "refused", kind: "hub-origin-not-private" });
  });

  it("refuses a request with a field it does not take", async () => {
    const { handle } = await setup();

    expect(
      (await handle(post(HUB_ADMINISTRATION_ROUTES.joinCode, { owner: true, extra: 1 })))?.status,
    ).toBe(400);
    expect((await handle(post(HUB_ADMINISTRATION_ROUTES.remove, { memberId: 7 })))?.status).toBe(
      400,
    );
    expect(
      (await handle(post(HUB_ADMINISTRATION_ROUTES.grant, { items: ["root"], actProjects: [] })))
        ?.status,
    ).toBe(400);
  });
});

describe("who may administer the hub role", () => {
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
    expect(host.hub.status().enabled).toBe(false);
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

  it("refuses the hub and a peer, which are signed with a member key and carry no window", async () => {
    const { host, handle } = await setup();
    const header = signHubLinkRequest({
      signHostPayload: host.signHostPayload,
      senderMemberId: host.hostId,
      recipientMemberId: host.hostId,
      method: "POST",
      path: "/api/desktop/hub/enable",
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

  it("lets a window decide a host's owners and refuses a window-less request for any owner route", async () => {
    const { host, handle } = await setup();
    host.hub.enable({ kind: "local-window" });
    const candidate = {
      memberId: "44444444-4444-4444-8444-444444444444",
      identityKeyFingerprint: "a".repeat(64),
      unlockKeyFingerprint: "b".repeat(64),
    };

    const unknown = await handle(
      post(HUB_ADMINISTRATION_ROUTES.ownersAdd, { owners: [candidate] }),
    );
    const removed = await handle(
      post(HUB_ADMINISTRATION_ROUTES.ownersRemove, { memberId: candidate.memberId }),
    );
    const unlockOfNobody = await handle(
      post(HUB_ADMINISTRATION_ROUTES.ownersUnlockRequirement, {
        memberId: candidate.memberId,
        required: true,
      }),
    );
    const unauthenticated = await handle(
      post(
        HUB_ADMINISTRATION_ROUTES.ownersAdd,
        { owners: [candidate] },
        { "x-octant-window-capability": "B".repeat(43) },
      ),
    );

    expect(unknown?.status).toBe(409);
    expect(await unknown?.json()).toMatchObject({ status: "refused", kind: "not-in-roster" });
    expect(removed?.status).toBe(409);
    expect(await removed?.json()).toMatchObject({ status: "refused", kind: "not-an-owner" });
    expect(unlockOfNobody?.status).toBe(409);
    expect(await unlockOfNobody?.json()).toMatchObject({ status: "refused", kind: "not-an-owner" });
    expect(unauthenticated?.status).toBe(401);
    expect(host.hub.listOwners()).toEqual([]);
  });

  it("sends a window's owner changes to the spoke list once a former hub has joined another hub", async () => {
    const network = new HubTestNetwork();
    const { host, handle } = await setup(undefined, network);
    const otherHub = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.104",
      network,
      cleanups,
    });
    host.hub.enable({ kind: "local-window" });
    host.hub.disable({ kind: "local-window" });
    otherHub.hub.enable({ kind: "local-window" });
    const minted = otherHub.hub.mintJoinCode({ owner: false });
    if (minted.status !== "minted") throw new Error(minted.status);
    expect((await host.spoke.startJoin({ code: minted.code })).status).toBe("awaiting-approval");
    const [pending] = otherHub.administration.listPendingPairings();
    if (pending === undefined) throw new Error("The hub shows no pairing to approve.");
    otherHub.administration.approvePairing({ ticketId: pending.ticketId });
    expect((await host.spoke.finishJoin({ kind: "local-window" })).status).toBe("joined");
    const hubRemove = vi.spyOn(host.hub, "removeOwner");
    const spokeRemove = vi.spyOn(host.spoke, "removeOwner");

    const removed = await handle(
      post(HUB_ADMINISTRATION_ROUTES.ownersRemove, {
        memberId: "44444444-4444-4444-8444-444444444444",
      }),
    );

    expect(removed?.status).toBe(409);
    expect(spokeRemove).toHaveBeenCalledTimes(1);
    expect(hubRemove).not.toHaveBeenCalled();
  });

  it("refuses to confirm a member or dismiss an alert on a host that is not a spoke", async () => {
    const { handle } = await setup();

    const confirmed = await handle(
      post(HUB_ADMINISTRATION_ROUTES.confirmMember, {
        memberId: "44444444-4444-4444-8444-444444444444",
      }),
    );
    const dismissed = await handle(
      post(HUB_ADMINISTRATION_ROUTES.alertDismiss, {
        alertId: "55555555-5555-4555-8555-555555555555",
      }),
    );
    const setting = await handle(
      post(HUB_ADMINISTRATION_ROUTES.confirmNewMembers, { enabled: true }),
    );

    for (const response of [confirmed, dismissed, setting]) {
      expect(response?.status).toBe(409);
      expect(await response?.json()).toMatchObject({ status: "refused", kind: "not-a-spoke" });
    }
  });
});

describe("who may set the standby order, promote a standby, and accept a new hub", () => {
  const failoverRoutes = [
    HUB_ADMINISTRATION_ROUTES.standbyOrder,
    HUB_ADMINISTRATION_ROUTES.promote,
    HUB_ADMINISTRATION_ROUTES.acceptNewHub,
    HUB_ADMINISTRATION_ROUTES.standInJoinCode,
    HUB_ADMINISTRATION_ROUTES.standInRemove,
  ] as const;
  const memberId = "44444444-4444-4444-8444-444444444444";
  const bodies: Record<(typeof failoverRoutes)[number], unknown> = {
    [HUB_ADMINISTRATION_ROUTES.standbyOrder]: { memberIds: [memberId] },
    [HUB_ADMINISTRATION_ROUTES.promote]: { confirmed: true },
    [HUB_ADMINISTRATION_ROUTES.acceptNewHub]: { hubMemberId: memberId },
    [HUB_ADMINISTRATION_ROUTES.standInJoinCode]: undefined,
    [HUB_ADMINISTRATION_ROUTES.standInRemove]: { memberId },
  };

  it("refuses a remote device, a hub, a peer, and a standby on every one of them", async () => {
    const { host, handle } = await setup();
    host.hub.enable({ kind: "local-window" });
    const recorded = host.records.length;
    // A member of any kind signs its request with its identity key and carries no window.
    const signed = (path: string) =>
      signHubLinkRequest({
        signHostPayload: host.signHostPayload,
        senderMemberId: host.hostId,
        recipientMemberId: host.hostId,
        method: "POST",
        path,
        body: JSON.stringify(bodies[path as (typeof failoverRoutes)[number]] ?? ""),
        now: Date.now(),
      });

    for (const path of failoverRoutes) {
      const body = bodies[path];
      const asDevice = await handle(
        new Request(`http://127.0.0.1${path}`, {
          method: "POST",
          headers: { cookie: "octant-remote-session=abc", "x-octant-csrf": "x" },
        }),
      );
      const asMember = await handle(
        new Request(`http://127.0.0.1${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [HUB_LINK_HEADER]: signed(path),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
      const overTheListener = await handle(
        new Request(`https://100.101.102.103:8443${path}`, {
          method: "POST",
          headers: { "x-octant-desktop-secret": secret, "x-octant-window-capability": capability },
        }),
      );
      expect(asDevice?.status, path).toBe(401);
      expect(asMember?.status, path).toBe(401);
      expect(overTheListener?.status, path).toBe(401);
    }
    expect(host.records).toHaveLength(recorded);
  });

  it("turns a window's order away while the hub role is off and needs the confirmation to promote", async () => {
    const { host, handle } = await setup();

    const order = await handle(
      post(HUB_ADMINISTRATION_ROUTES.standbyOrder, { memberIds: [memberId] }),
    );
    const unconfirmed = await handle(post(HUB_ADMINISTRATION_ROUTES.promote, {}));
    const denied = await handle(post(HUB_ADMINISTRATION_ROUTES.promote, { confirmed: false }));
    const promoted = await handle(post(HUB_ADMINISTRATION_ROUTES.promote, { confirmed: true }));
    const repeated = await handle(
      post(HUB_ADMINISTRATION_ROUTES.standbyOrder, { memberIds: [memberId, memberId] }),
    );

    expect(order?.status).toBe(409);
    expect(await order?.json()).toMatchObject({ status: "refused", kind: "hub-role-off" });
    expect(unconfirmed?.status).toBe(400);
    expect(denied?.status).toBe(400);
    expect(promoted?.status).toBe(409);
    expect(await promoted?.json()).toMatchObject({ status: "refused", kind: "not-a-spoke" });
    expect(repeated?.status).toBe(400);
    expect(host.hub.status().enabled).toBe(false);
  });

  it("lets a window configure thread-read sharing on a hub and on a spoke, refusing unauthenticated callers", async () => {
    const network = new HubTestNetwork();
    const { host: hubHost, handle: hubHandle } = await setup(undefined, network);
    const spokeHost = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.104",
      network,
      cleanups,
    });
    const spokeAuthority = new WindowAuthorityStore();
    spokeAuthority.register({ windowId, capability, now: Date.now() });
    const spokeHandle = createHubAdministrationRouteHandler({
      desktopBridgeSecret: secret,
      windowAuthorityStore: spokeAuthority,
      hub: spokeHost.hub,
      spoke: spokeHost.spoke,
      pairedMergeUnlock: spokeHost.pairedMergeUnlock,
      ownerApprovalAnswerUnlock: spokeHost.ownerApprovalAnswerUnlock,
      failover: spokeHost.failover,
      wake: spokeHost.wake,
      spokeWake: spokeHost.spokeWake,
      push: spokeHost.push,
      spokePush: spokeHost.spokePush,
      provision: spokeHost.provision,
      spokeProvision: spokeHost.spokeProvision,
      signIn: spokeHost.signIn,
      spokeSignIn: spokeHost.spokeSignIn,
      certificate: new TailscaleCertificateService({
        setting: createTailscaleCertificateSetting(spokeHost.directory),
        daemon: unreachableTailscaleDaemon,
        sink: {
          install: async () => ({ status: "refused", kind: "could-not-apply" }),
          remove: async () => ({ status: "removed" }),
          holdsCertificate: () => false,
        },
        listener: () => spokeHost.listener,
        now: Date.now,
      }),
    });
    const hubProjectId = "11111111-1111-4111-8111-111111111111";
    const spokeProjectId = "22222222-2222-4222-8222-222222222222";

    // Hub read-threads before hub role is on -> 409 hub-role-off.
    const beforeEnable = await hubHandle(
      post(HUB_ADMINISTRATION_ROUTES.readThreads, {
        projects: [hubProjectId],
        depth: "status",
      }),
    );
    expect(beforeEnable?.status).toBe(409);
    expect(await beforeEnable?.json()).toEqual({ status: "refused", kind: "hub-role-off" });

    await hubHandle(post(HUB_ADMINISTRATION_ROUTES.enable));
    const unauth = await hubHandle(
      post(
        HUB_ADMINISTRATION_ROUTES.readThreads,
        { projects: [hubProjectId], depth: "status" },
        { "x-octant-window-capability": "B".repeat(43) },
      ),
    );
    expect(unauth?.status).toBe(401);

    const setHub = await hubHandle(
      post(HUB_ADMINISTRATION_ROUTES.readThreads, {
        projects: [hubProjectId],
        depth: "status-and-text",
      }),
    );
    expect(setHub?.status).toBe(200);
    expect(await setHub?.json()).toEqual({
      status: "changed",
      readThreads: { projects: [hubProjectId], depth: "status-and-text" },
    });
    expect(hubHost.hub.ownReadThreads()).toEqual({
      projects: [hubProjectId],
      depth: "status-and-text",
    });

    const clearHub = await hubHandle(
      post(HUB_ADMINISTRATION_ROUTES.readThreads, { projects: [], depth: "status" }),
    );
    expect(clearHub?.status).toBe(200);
    expect(hubHost.hub.ownReadThreads()).toBeUndefined();

    // Join spoke to hub so spoke can grant the hub readThreads on a named Project.
    const code = hubHost.hub.mintJoinCode({ owner: false });
    if (code.status !== "minted") throw new Error("expected minted code");
    const started = await spokeHost.spoke.startJoin({ code: code.code });
    expect(started.status).toBe("awaiting-approval");
    const [pending] = hubHost.administration.listPendingPairings();
    if (pending === undefined) throw new Error("expected pending pairing");
    hubHost.administration.approvePairing({ ticketId: pending.ticketId });
    const joined = await spokeHost.spoke.finishJoin({ kind: "local-window" });
    expect(joined.status).toBe("joined");

    const setPeer = await spokeHandle(
      post(HUB_ADMINISTRATION_ROUTES.peerReadThreads, {
        memberId: hubHost.hostId,
        projects: [spokeProjectId],
        depth: "status",
      }),
    );
    expect(setPeer?.status).toBe(200);
    const afterSet = spokeHost.spoke.status();
    expect(afterSet.membership === "member" ? afterSet.peerReadThreads : []).toEqual([
      { memberId: hubHost.hostId, projects: [spokeProjectId], depth: "status" },
    ]);

    const clearPeer = await spokeHandle(
      post(HUB_ADMINISTRATION_ROUTES.peerReadThreads, {
        memberId: hubHost.hostId,
        projects: [],
        depth: "status",
      }),
    );
    expect(clearPeer?.status).toBe(200);
    const afterClear = spokeHost.spoke.status();
    expect(afterClear.membership === "member" ? afterClear.peerReadThreads : []).toEqual([]);
  });

  it("reads spoke usage limits only when the hub role is on, preserves stale cache while offline, and clears cache on refusal", async () => {
    const network = new HubTestNetwork();
    const { host: hubHost, handle: hubHandle } = await setup(undefined, network);
    const spokeHost = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.104",
      network,
      cleanups,
    });
    const spokeAuthority = new WindowAuthorityStore();
    spokeAuthority.register({ windowId, capability, now: Date.now() });
    const spokeHandle = createHubAdministrationRouteHandler({
      desktopBridgeSecret: secret,
      windowAuthorityStore: spokeAuthority,
      hub: spokeHost.hub,
      spoke: spokeHost.spoke,
      pairedMergeUnlock: spokeHost.pairedMergeUnlock,
      ownerApprovalAnswerUnlock: spokeHost.ownerApprovalAnswerUnlock,
      failover: spokeHost.failover,
      wake: spokeHost.wake,
      spokeWake: spokeHost.spokeWake,
      push: spokeHost.push,
      spokePush: spokeHost.spokePush,
      provision: spokeHost.provision,
      spokeProvision: spokeHost.spokeProvision,
      signIn: spokeHost.signIn,
      spokeSignIn: spokeHost.spokeSignIn,
      certificate: new TailscaleCertificateService({
        setting: createTailscaleCertificateSetting(spokeHost.directory),
        daemon: unreachableTailscaleDaemon,
        sink: {
          install: async () => ({ status: "refused", kind: "could-not-apply" }),
          remove: async () => ({ status: "removed" }),
          holdsCertificate: () => false,
        },
        listener: () => spokeHost.listener,
        now: Date.now,
      }),
    });
    const readUsage = (handle: typeof hubHandle) =>
      handle(
        new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.usage}`, {
          headers: {
            "x-octant-desktop-secret": secret,
            "x-octant-window-capability": capability,
          },
        }),
      );

    // Hub role off refuses usage reads (a spoke or standby never serves hub usage).
    expect((await readUsage(hubHandle))?.status).toBe(409);
    expect((await readUsage(spokeHandle))?.status).toBe(409);

    expect((await hubHandle(post(HUB_ADMINISTRATION_ROUTES.enable)))?.status).toBe(200);
    const code = hubHost.hub.mintJoinCode({ owner: false });
    if (code.status !== "minted") throw new Error("expected minted code");
    expect((await spokeHost.spoke.startJoin({ code: code.code })).status).toBe("awaiting-approval");
    const [pending] = hubHost.administration.listPendingPairings();
    if (pending === undefined) throw new Error("expected pending pairing");
    hubHost.administration.approvePairing({ ticketId: pending.ticketId });
    expect((await spokeHost.spoke.finishJoin({ kind: "local-window" })).status).toBe("joined");

    // Default hub grant has Usage unticked -> refused with no fake zeros.
    const defaultAnswer = await readUsage(hubHandle);
    expect(defaultAnswer?.status).toBe(200);
    expect(await defaultAnswer?.json()).toEqual({
      members: [
        {
          memberId: spokeHost.hostId,
          name: "Laptop",
          freshness: "refused",
        },
      ],
    });

    // Ticking Usage allows reading the spoke's live limits snapshot.
    spokeHost.spoke.setGrant(
      { items: ["roster", "usage"], actProjects: [] },
      { kind: "local-window" },
    );
    const readyAnswer = await readUsage(hubHandle);
    expect(readyAnswer?.status).toBe(200);
    const readyBody = (await readyAnswer?.json()) as {
      readonly members: ReadonlyArray<{
        readonly memberId: string;
        readonly freshness: string;
        readonly limits?: { readonly entries: unknown[] };
      }>;
    };
    expect(readyBody.members).toEqual([
      expect.objectContaining({
        memberId: spokeHost.hostId,
        freshness: "ready",
        limits: expect.objectContaining({ entries: expect.any(Array) }),
      }),
    ]);

    // When the spoke is offline, the last verified reading stays honestly marked stale.
    network.stop(spokeHost.address);
    const staleAnswer = await readUsage(hubHandle);
    expect(staleAnswer?.status).toBe(200);
    expect(await staleAnswer?.json()).toEqual({
      members: [
        expect.objectContaining({
          memberId: spokeHost.hostId,
          freshness: "stale",
          limits: expect.objectContaining({ entries: expect.any(Array) }),
        }),
      ],
    });

    // Bringing the spoke back with Usage unticked immediately clears the cached reading.
    network.start(spokeHost.address);
    spokeHost.spoke.setGrant({ items: ["roster"], actProjects: [] }, { kind: "local-window" });
    const clearedAnswer = await readUsage(hubHandle);
    expect(clearedAnswer?.status).toBe(200);
    expect(await clearedAnswer?.json()).toEqual({
      members: [
        {
          memberId: spokeHost.hostId,
          name: "Laptop",
          freshness: "refused",
        },
      ],
    });
  });

  it("reports hub new-member alerts in status and settles dismiss and remove from the hub window", async () => {
    const network = new HubTestNetwork();
    const { host: hubHost, handle: hubHandle } = await setup(undefined, network);
    const spokeA = await startHubTestHost({
      name: "Spoke A",
      address: "100.101.102.131",
      network,
      cleanups,
    });
    const spokeB = await startHubTestHost({
      name: "Spoke B",
      address: "100.101.102.132",
      network,
      cleanups,
    });
    await hubHandle(post(HUB_ADMINISTRATION_ROUTES.enable));

    for (const spoke of [spokeA, spokeB]) {
      const minted = hubHost.hub.mintJoinCode({ owner: false });
      if (minted.status !== "minted") throw new Error(minted.status);
      await spoke.spoke.startJoin({ code: minted.code });
      const [pending] = hubHost.administration.listPendingPairings();
      if (pending === undefined) throw new Error("expected pending pairing");
      hubHost.administration.approvePairing({ ticketId: pending.ticketId });
      const finished = await spoke.spoke.finishJoin({ kind: "local-window" });
      expect(finished.status).toBe("joined");
    }

    const readStatus = async () =>
      (await (
        await hubHandle(
          new Request(`http://127.0.0.1${HUB_ADMINISTRATION_ROUTES.status}`, {
            headers: {
              "x-octant-desktop-secret": secret,
              "x-octant-window-capability": capability,
            },
          }),
        )
      )?.json()) as {
        readonly hub: {
          readonly alerts: ReadonlyArray<{
            readonly alertId: string;
            readonly name: string;
            readonly privateAddress?: string;
          }>;
        };
      };

    const initial = await readStatus();
    expect(initial.hub.alerts).toMatchObject([
      { name: "Spoke A", privateAddress: "100.101.102.131" },
      { name: "Spoke B", privateAddress: "100.101.102.132" },
    ]);

    const dismissed = await hubHandle(
      post(HUB_ADMINISTRATION_ROUTES.alertDismiss, { alertId: initial.hub.alerts[0]?.alertId }),
    );
    expect(dismissed?.status).toBe(200);
    expect((await readStatus()).hub.alerts.map((alert) => alert.name)).toEqual(["Spoke B"]);

    const removed = await hubHandle(
      post(HUB_ADMINISTRATION_ROUTES.alertRemove, { alertId: initial.hub.alerts[1]?.alertId }),
    );
    expect(removed?.status).toBe(200);
    expect((await readStatus()).hub.alerts).toEqual([]);
    expect(
      hubHost.hub
        .status()
        .roster?.roster.members.some((member) => String(member.memberId) === spokeB.hostId),
    ).toBe(false);
  });
});
