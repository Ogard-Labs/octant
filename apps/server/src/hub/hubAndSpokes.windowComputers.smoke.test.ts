// A hub and three spokes in one process, each the real remote gateway behind a
// real TLS listener serving a certificate it made itself. A desktop window on
// spoke A runs the client runtime's own hub-window sync: A's loopback hub
// route asks the hub to list the window as a guest, and the window then asks
// every other member and the hub, directly, for a device of its own, and opens
// a session on each with the client runtime's federation transports. The
// window's channel stands in for the desktop's main process: it holds each
// origin to the pin A's own answer named, and to nothing the window chose.
// Member B and the hub serve the real Code route behind the real authenticated
// product dispatch, B's Act item read from B's real spoke link and the hub's
// Act list from the hub's real state; only each Code service is a stand-in
// that keeps the threads it was asked to create. Each ask carries the note the
// window's own host signs, as the desktop window does: where that host is an
// owner the member lists, the window reaches the member as its person.

import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeThreadWithCheckout,
  decodeHubWindowComputers,
  decodeHubWindowNoteAnswer,
  decodeWindowId,
  HubMemberId,
  type HubGrant,
  type HubWindowGuestRequest,
} from "@octant/contracts";
import { hubRosterSigningPayload } from "@octant/domain";
import {
  createClientHostRegistry,
  createHostFederationLifecycle,
  createHostFederationTransports,
  createHubWindowDismissalStore,
  createHubWindowIdentityStore,
  createInMemoryClientHostRegistryStorage,
  createInMemoryDeviceKeyStore,
  admitGuestOnSpoke,
  createGuestSigner,
  syncHubWindowComputers,
  type GuestSigner,
  type PinnedListenerTransportPort,
} from "@octant/client-runtime";
import { principalActsAsHostPerson } from "../clientPrincipal";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import { createCheckoutThreadRouteHandler } from "../checkoutThreadRoutes";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { hubActScopeFromHost } from "./hubActScope";
import { createHubAdministrationRouteHandler } from "./hubAdministrationRoutes";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { publicKeyFingerprint } from "./hubCrypto";
import { softwareAuthenticator } from "./hubOwner.test-support";
import { signHubWindowNote } from "./hubWindowNote";
import { createPinnedHubTransport } from "./pinnedHubTransport";
import { createRosterSigningKeyStore } from "./rosterSigningKey";
import {
  TailscaleCertificateService,
  createTailscaleCertificateSetting,
} from "./tailscaleCertificate";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const windowId = decodeWindowId("33333333-3333-4333-8333-333333333333");
const capability = "A".repeat(43);
const secret = "desktop-secret";
const ACT_PROJECT = "00000000-0000-4000-8000-000000000906";
const OTHER_PROJECT = "30000000-0000-4000-8000-0000000000aa";
const OTHER_THREAD = "00000000-0000-4000-8000-0000000009a2";
const now = "2026-07-20T22:00:00.000Z";
const thread = decodeThreadWithCheckout({
  id: "00000000-0000-4000-8000-000000000902",
  projectId: ACT_PROJECT,
  bindingRevisionId: "00000000-0000-4000-8000-000000000907",
  repositoryId: `repo_${"b".repeat(64)}`,
  checkoutId: "00000000-0000-4000-8000-000000000903",
  title: "Started from another computer",
  lifecycle: "active",
  providerInstanceId: "00000000-0000-4000-8000-000000000908",
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/from-another-computer",
    remoteName: "origin",
    proposedBaseRepository: "octant/octant",
    proposedBaseBranch: "main",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
});

async function joinSpoke(hub: HubTestHost, spoke: HubTestHost, unlockPublicKey?: string) {
  const minted = hub.hub.mintJoinCode({ owner: unlockPublicKey !== undefined });
  if (minted.status !== "minted") throw new Error(minted.status);
  const started = await spoke.spoke.startJoin({ code: minted.code });
  if (started.status !== "awaiting-approval") throw new Error(JSON.stringify(started));
  const [pending] = hub.administration.listPendingPairings();
  if (pending === undefined) throw new Error("The hub shows no pairing to approve.");
  hub.administration.approvePairing({ ticketId: pending.ticketId });
  const finished = await spoke.spoke.finishJoin(
    window,
    unlockPublicKey === undefined ? {} : { unlockPublicKey },
  );
  if (finished.status !== "joined") throw new Error(JSON.stringify(finished));
}

/** The loopback hub routes a desktop window on this host reaches through main. */
function hubAdministration(host: HubTestHost) {
  const authority = new WindowAuthorityStore();
  authority.register({ windowId, capability, now: Date.now() });
  return createHubAdministrationRouteHandler({
    desktopBridgeSecret: secret,
    windowAuthorityStore: authority,
    hub: host.hub,
    spoke: host.spoke,
    pairedMergeUnlock: host.pairedMergeUnlock,
    ownerApprovalAnswerUnlock: host.ownerApprovalAnswerUnlock,
    failover: host.failover,
    wake: host.wake,
    spokeWake: host.spokeWake,
    push: host.push,
    spokePush: host.spokePush,
    directPush: host.directPush,
    provision: host.provision,
    spokeProvision: host.spokeProvision,
    signIn: host.signIn,
    spokeSignIn: host.spokeSignIn,
    certificate: new TailscaleCertificateService({
      setting: createTailscaleCertificateSetting(host.directory),
      daemon: {
        certificateFor: async () => ({ status: "unavailable", kind: "daemon-not-reachable" }),
      },
      sink: {
        install: async () => ({ status: "refused", kind: "could-not-apply" }),
        remove: async () => ({ status: "removed" }),
        holdsCertificate: () => false,
      },
      listener: () => host.listener,
      now: Date.now,
    }),
  });
}

/**
 * A desktop window on `host`: its federation stack, and a channel that holds
 * each origin to the pin the host's own answer named, as the desktop's main
 * process does. The window names no pin.
 */
function desktopWindow(host: HubTestHost, network: HubTestNetwork) {
  const administration = hubAdministration(host);
  const pins = new Map<string, string>();
  const pinned = createPinnedHubTransport(network.network);
  const channelFetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const pin = pins.get(new URL(url).origin);
    if (pin === undefined) throw new Error("Octant isn't paired with that computer.");
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    // A session request signs its body as bytes; the pinned transport sends text.
    const body =
      typeof init?.body === "string"
        ? init.body
        : init?.body instanceof Uint8Array
          ? new TextDecoder().decode(init.body)
          : undefined;
    return pinned({ origin: new URL(url).origin, pin })(url, {
      ...(init?.method === undefined ? {} : { method: init.method }),
      headers,
      ...(body === undefined ? {} : { body }),
      ...(init?.signal === undefined || init.signal === null ? {} : { signal: init.signal }),
    });
  };
  const transport: PinnedListenerTransportPort = () => ({
    status: "available",
    fetch: channelFetch,
  });
  const storage = createInMemoryClientHostRegistryStorage();
  const registry = createClientHostRegistry(storage);
  const deviceKeyStore = createInMemoryDeviceKeyStore();
  const transports = createHostFederationTransports({
    registry,
    deviceKeyStore,
    fetch: channelFetch,
  });
  const lifecycle = createHostFederationLifecycle({ registry, transports, deviceKeyStore });
  const introductions: HubWindowGuestRequest[] = [];
  const dismissals = createHubWindowDismissalStore(storage);
  const introduce = async (request: HubWindowGuestRequest) => {
    introductions.push(request);
    const response = await administration(
      new Request("http://127.0.0.1/api/desktop/hub/window-guest", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(request),
      }),
    );
    if (response === undefined) throw new Error("No hub administration route answered.");
    const answer = decodeHubWindowComputers(await response.json());
    // Main keeps a pin only for the members the host itself named.
    pins.clear();
    if (answer.membership === "member") {
      for (const member of answer.members) pins.set(member.origin, member.pin);
    }
    return answer;
  };
  /** What this host answers its window's ask for a note, as the window reads it. */
  const askNote = async (request: {
    readonly memberId: string;
    readonly devicePublicKey: string;
  }) => {
    const response = await administration(
      new Request("http://127.0.0.1/api/desktop/hub/window-note", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(request),
      }),
    );
    if (response === undefined) throw new Error("No hub administration route answered.");
    return decodeHubWindowNoteAnswer(await response.json());
  };
  const note = async (request: { readonly memberId: string; readonly devicePublicKey: string }) => {
    const answer = await askNote(request);
    return answer.status === "signed" ? answer.note : undefined;
  };
  const sync = async () => {
    const outcome = await syncHubWindowComputers({
      introduce,
      // As the desktop window does: a fresh note from this host before each ask.
      windowNote: note,
      transport,
      registry,
      deviceKeyStore,
      identity: createHubWindowIdentityStore(storage),
      dismissals,
      deviceLabel: `${host.name} window`,
      removeHost: lifecycle.removeLocal,
      retryDelay: async () => undefined,
    });
    // As the window does: a member that issued a new device gets a new session with it.
    if (outcome.status === "synced") {
      for (const hostId of outcome.replaced) await transports.disconnectHost(hostId);
    }
    await lifecycle.sync();
    return outcome;
  };
  return {
    sync,
    registry,
    transports,
    lifecycle,
    introductions,
    dismissals,
    introduce,
    askNote,
    note,
    transport,
  };
}

/** A host's Code route as production builds it, over a Code service that keeps the threads it starts. */
function memberCheckoutThreadRoutes(member: { current?: HubTestHost }) {
  const started: Array<{ readonly projectId: string }> = [];
  const operated: Array<{ readonly kind: string; readonly threadId: string }> = [];
  const routes = createCheckoutThreadRouteHandler({
    service: {
      navigation: async () => ({ threads: started, activity: [], runtime: [] }),
      execute: async (_window: unknown, command: { readonly kind: string; thread?: unknown }) => {
        if (command.kind === THREAD_COMMAND.checkout.create) {
          started.push(command.thread as { readonly projectId: string });
        }
        return { kind: "thread-created" };
      },
      // B's two threads: this file's in the named Project, the other outside it.
      read: async (_window: unknown, threadId: string) => ({
        // A thread this host started is read as it was created.
        thread:
          started.find((entry) => (entry as { id?: string }).id === threadId) ??
          (threadId === OTHER_THREAD ? { ...thread, projectId: OTHER_PROJECT } : thread),
        checkout: { checkoutId: thread.checkoutId },
        lastSequence: 0,
      }),
      executeOperation: async (
        _window: unknown,
        operation: {
          readonly kind: string;
          readonly threadId: string;
          readonly operationId: string;
        },
      ) => {
        operated.push({ kind: operation.kind, threadId: operation.threadId });
        return { kind: "operation-accepted", operationId: operation.operationId };
      },
    } as never,
    windowAuthorityStore: new WindowAuthorityStore(),
    hubActScope: () =>
      member.current === undefined
        ? undefined
        : hubActScopeFromHost({ hub: member.current.hub, spoke: member.current.spoke }),
  });
  const productDispatch = createAuthenticatedProductDispatch({
    dispatch: (request) => routes(request),
  });
  return { started, operated, productDispatch };
}

async function startWorld() {
  const network = new HubTestNetwork();
  const bHost: { current?: HubTestHost } = {};
  const bCode = memberCheckoutThreadRoutes(bHost);
  const hubHost: { current?: HubTestHost } = {};
  const hubCode = memberCheckoutThreadRoutes(hubHost);
  const hub = await startHubTestHost({
    name: "Mac mini",
    address: "100.101.102.103",
    network,
    cleanups,
    productDispatch: hubCode.productDispatch,
  });
  hubHost.current = hub;
  const a = await startHubTestHost({
    name: "Laptop",
    address: "100.101.102.104",
    network,
    cleanups,
  });
  const b = await startHubTestHost({
    name: "Studio",
    address: "100.101.102.105",
    network,
    cleanups,
    productDispatch: bCode.productDispatch,
  });
  bHost.current = b;
  const c = await startHubTestHost({
    name: "Mini PC",
    address: "100.101.102.106",
    network,
    cleanups,
  });
  hub.hub.enable(window);
  for (const spoke of [a, b, c]) await joinSpoke(hub, spoke);
  return { network, hub, a, b, c, bCode, hubCode };
}

function grantWithAct(host: HubTestHost, actProjects: ReadonlyArray<string>): HubGrant {
  const status = host.spoke.status();
  if (status.membership === "none") throw new Error(`${host.name} is in no hub.`);
  return {
    ...status.grant,
    items: [...status.grant.items.filter((item) => item !== "act"), "act"],
    actProjects: actProjects as HubGrant["actProjects"],
  };
}

/** The devices a member holds for the window's key. */
function windowDevices(member: HubTestHost, fingerprint: string) {
  return member.administration
    .listDevices()
    .filter((device) => device.deviceKeyFingerprint === fingerprint);
}

async function readySession(desktop: ReturnType<typeof desktopWindow>, member: HubTestHost) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const remote = desktop.transports.remoteTransportFor(member.hostId);
    if (remote !== undefined) return remote;
    if (Date.now() > deadline) {
      throw new Error(`No session on ${member.name}: ${JSON.stringify(desktop.lifecycle.list())}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function createIn(projectId: string): string {
  return JSON.stringify({
    kind: THREAD_COMMAND.checkout.create,
    thread: { ...thread, id: crypto.randomUUID(), projectId },
  });
}

describe("a desktop window on a hub member", () => {
  it("a desktop window connected to a hub lists every other member as a computer and reaches it directly with that member's own credential", async () => {
    const { network, hub, a, b, c } = await startWorld();
    const desktop = desktopWindow(a, network);

    const outcome = await desktop.sync();

    expect(outcome).toMatchObject({ status: "synced", refused: [], unreachable: [] });
    const listed = (await desktop.registry.list()).filter((host) => host.kind === "remote");
    expect(listed.map((host) => [host.displayName, host.through]).sort()).toEqual([
      ["Mac mini", "hub"],
      ["Mini PC", "hub"],
      ["Studio", "hub"],
    ]);
    // The hub listed the window as a guest of its own, named for A's window.
    const [asked] = desktop.introductions;
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    const fingerprint = publicKeyFingerprint(asked.devicePublicKey);
    const guest = hub.hub
      .status()
      .roster?.roster.members.find((member) => member.identityKeyFingerprint === fingerprint);
    expect(guest).toMatchObject({ role: "guest", name: "Laptop window" });
    // Each member and the hub issued its own device for the window's key, and
    // A, whose window it is, holds none.
    const onB = windowDevices(b, fingerprint);
    const onC = windowDevices(c, fingerprint);
    const onHub = windowDevices(hub, fingerprint);
    expect(onB).toHaveLength(1);
    expect(onC).toHaveLength(1);
    expect(onHub).toHaveLength(1);
    expect(new Set([onB[0]?.deviceId, onC[0]?.deviceId, onHub[0]?.deviceId]).size).toBe(3);
    expect(windowDevices(a, fingerprint)).toEqual([]);
    expect(listed.find((host) => host.displayName === "Studio")?.credential?.deviceId).toBe(
      onB[0]?.deviceId,
    );
    expect(b.records.filter((entry) => entry.change === "guest-admitted")).toHaveLength(1);

    // The sessions run between the window and each member; the hub sees none of it.
    await readySession(desktop, hub);
    const hubRequestsBefore = hub.requests.length;
    const onStudio = await readySession(desktop, b);
    await readySession(desktop, c);
    const read = await onStudio.authenticatedFetch({ method: "GET", path: "/api/code/navigation" });
    expect(read.status).toBe(200);
    expect(hub.requests.slice(hubRequestsBefore)).toEqual([]);

    // Asking again keeps the same devices and the same guest.
    const again = await desktop.sync();
    expect(again).toMatchObject({ status: "synced", replaced: [], removed: [] });
    expect(windowDevices(b, fingerprint)).toHaveLength(1);
    expect(
      hub.hub.status().roster?.roster.members.filter((member) => member.role === "guest"),
    ).toHaveLength(1);
  }, 60_000);

  it("saves a member again with its current address when its listener moved but its device did not", async () => {
    const { network, a, b } = await startWorld();
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const studio = await desktop.registry.get(b.hostId);
    if (studio?.kind !== "remote") throw new Error("Studio was not listed.");
    // The address the window saved before the member's listener moved.
    await desktop.registry.upsertRemote({ ...studio, origin: "https://100.101.102.199:8443" });

    const again = await desktop.sync();

    expect(again).toMatchObject({ status: "synced", replaced: [b.hostId], removed: [] });
    expect((await desktop.registry.get(b.hostId))?.origin).toBe(studio.origin);
    expect((await desktop.registry.get(b.hostId))?.credential?.deviceId).toBe(
      studio.credential?.deviceId,
    );
  }, 60_000);

  it("opens a session at a member's new address after its listener moved, with the device it holds there", async () => {
    const { network, a, b } = await startWorld();
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    await readySession(desktop, b);
    const before = await desktop.registry.get(b.hostId);
    if (before?.kind !== "remote") throw new Error("Studio was not listed.");

    // Studio's network changed: its listener now answers at another private
    // address, and the roster Laptop holds lists Studio there.
    await b.moveListener("100.101.102.111");
    const state = a.state.load();
    if (state.link === undefined) throw new Error("Laptop holds no roster.");
    a.state.save({
      ...state,
      link: {
        ...state.link,
        roster: {
          ...state.link.roster,
          roster: {
            ...state.link.roster.roster,
            members: state.link.roster.roster.members.map((member) =>
              String(member.memberId) === b.hostId
                ? { ...member, addresses: ["100.101.102.111"] }
                : member,
            ),
          },
        },
      },
    });

    const again = await desktop.sync();

    expect(again).toMatchObject({ status: "synced", replaced: [b.hostId], removed: [] });
    const after = await desktop.registry.get(b.hostId);
    expect(after?.origin).toBe("https://100.101.102.111:8443");
    const onStudio = await readySession(desktop, b);
    const read = await onStudio.authenticatedFetch({ method: "GET", path: "/api/code/navigation" });
    expect(read.status).toBe(200);
    // The device registered at the old address no longer signs in.
    const old = b.administration
      .listDevices()
      .find((device) => device.deviceId === before.credential?.deviceId);
    expect(old?.state).toBe("revoked");
  }, 60_000);

  it("lists the spokes on the hub's own window, which the hub introduces itself", async () => {
    const { network, hub } = await startWorld();
    const desktop = desktopWindow(hub, network);

    await desktop.sync();

    // The hub's own window does not list the hub it runs on.
    expect(
      (await desktop.registry.list())
        .filter((host) => host.kind === "remote")
        .map((host) => [host.displayName, host.role])
        .sort(),
    ).toEqual([
      ["Laptop", undefined],
      ["Mini PC", undefined],
      ["Studio", undefined],
    ]);
    expect(hub.records.filter((entry) => entry.change === "member-added").at(-1)).toMatchObject({
      actingPrincipal: { kind: "local-window" },
    });
  }, 60_000);

  it("starts a checkout thread on another member only in a Project that member's Act item names, and that member's list shows it", async () => {
    const { network, a, b, bCode } = await startWorld();
    expect(b.spoke.setGrant(grantWithAct(b, [ACT_PROJECT]), window).status).toBe("changed");
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const onStudio = await readySession(desktop, b);
    const prepare = (projectId: string) =>
      onStudio.authenticatedFetch({
        method: "POST",
        path: "/api/code/commands",
        body: JSON.stringify({ kind: "prepare-code-project-checkout", projectId }),
      });

    // The start's first step, preparing the checkout, is held to the Act item too.
    expect((await prepare(ACT_PROJECT)).status).toBe(200);
    expect((await prepare(OTHER_PROJECT)).status).toBe(403);
    const created = createIn(ACT_PROJECT);
    const createdThreadId = (JSON.parse(created) as { thread: { id: string } }).thread.id;
    const named = await onStudio.authenticatedFetch({
      method: "POST",
      path: "/api/code/commands",
      body: created,
    });
    // Its first message is a turn in that thread, sent in the named Project.
    const firstTurn = await onStudio.authenticatedFetch({
      method: "POST",
      path: "/api/code/commands",
      body: JSON.stringify({
        kind: "start-provider-turn",
        operationId: crypto.randomUUID(),
        threadId: createdThreadId,
        checkoutId: thread.checkoutId,
        sessionId: "00000000-0000-4000-8000-0000000009a6",
        prompt: {
          contentId: "00000000-0000-4000-8000-0000000009a7",
          digest: "d".repeat(64),
          byteLength: 42,
        },
      }),
    });
    expect(firstTurn.status, await firstTurn.clone().text()).toBe(200);
    expect(bCode.operated).toEqual([{ kind: "start-provider-turn", threadId: createdThreadId }]);
    const unnamed = await onStudio.authenticatedFetch({
      method: "POST",
      path: "/api/code/commands",
      body: createIn(OTHER_PROJECT),
    });

    expect(named.status, await named.clone().text()).toBe(200);
    expect(unnamed.status).toBe(403);
    expect(await unnamed.json()).toMatchObject({
      message:
        "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot start threads in it here.",
    });
    expect(bCode.started.map((started) => started.projectId)).toEqual([ACT_PROJECT]);
    const listed = await onStudio.authenticatedFetch({
      method: "GET",
      path: "/api/code/navigation",
    });
    expect(
      ((await listed.json()) as { threads: Array<{ projectId: string }> }).threads.map(
        (entry) => entry.projectId,
      ),
    ).toEqual([ACT_PROJECT]);
  }, 60_000);

  it("answers an approval and stops a turn on another member only in a Project that member's Act item names", async () => {
    const { network, a, b, bCode } = await startWorld();
    expect(b.spoke.setGrant(grantWithAct(b, [ACT_PROJECT]), window).status).toBe("changed");
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const onStudio = await readySession(desktop, b);
    const operate = (body: Record<string, unknown>) =>
      onStudio.authenticatedFetch({
        method: "POST",
        path: "/api/code/commands",
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          checkoutId: thread.checkoutId,
          ...body,
        }),
      });
    const approve = (threadId: string) =>
      operate({
        kind: "answer-provider-approval",
        threadId,
        approvalId: "00000000-0000-4000-8000-0000000009a3",
        decision: "approved",
      });
    const stop = (threadId: string) => operate({ kind: "cancel-provider-turn", threadId });

    const named = [await approve(thread.id), await stop(thread.id)];
    const unnamed = [await approve(OTHER_THREAD), await stop(OTHER_THREAD)];

    expect(named.map((response) => response.status)).toEqual([200, 200]);
    expect(unnamed.map((response) => response.status)).toEqual([403, 403]);
    expect(await unnamed[0]?.json()).toMatchObject({
      message:
        "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot answer approvals or questions in it here.",
    });
    expect(bCode.operated).toEqual([
      { kind: "answer-provider-approval", threadId: thread.id },
      { kind: "cancel-provider-turn", threadId: thread.id },
    ]);
  }, 60_000);

  it("removing the Act item refuses the next create and ends the device's open sessions on that member", async () => {
    const { network, a, b, c, bCode } = await startWorld();
    expect(b.spoke.setGrant(grantWithAct(b, [ACT_PROJECT]), window).status).toBe("changed");
    expect(c.spoke.setGrant(grantWithAct(c, [ACT_PROJECT]), window).status).toBe("changed");
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const onStudio = await readySession(desktop, b);
    const onMiniPc = await readySession(desktop, c);
    const read = { method: "GET", path: "/api/remote/auth/device" } as const;
    expect((await onStudio.authenticatedFetch(read)).status).toBe(200);

    const status = b.spoke.status();
    if (status.membership === "none") throw new Error("B is in no hub.");
    const withoutAct: HubGrant = {
      items: status.grant.items.filter((item) => item !== "act"),
      actProjects: [],
    };
    expect(b.spoke.setGrant(withoutAct, window).status).toBe("changed");

    // The session the window had open on B is over; C, whose Act item stands, is untouched.
    expect((await onStudio.authenticatedFetch(read)).status).toBe(401);
    expect((await onMiniPc.authenticatedFetch(read)).status).toBe(200);
    // The device is still B's to admit: a new session opens, and B refuses its next start.
    await desktop.transports.disconnectHost(b.hostId);
    await desktop.lifecycle.sync();
    const renewed = await readySession(desktop, b);
    const refused = await renewed.authenticatedFetch({
      method: "POST",
      path: "/api/code/commands",
      body: createIn(ACT_PROJECT),
    });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      message:
        "This computer has not ticked Act for its hub, so a device the hub introduced cannot start threads here.",
    });
    expect(bCode.started).toEqual([]);
  }, 60_000);

  it("a member removed from the hub leaves the computer list", async () => {
    const { network, hub, a, b, c } = await startWorld();
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const [asked] = desktop.introductions;
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    const fingerprint = publicKeyFingerprint(asked.devicePublicKey);

    expect((await hub.hub.removeMember({ memberId: c.hostId }, window)).status).toBe("removed");
    const after = await desktop.sync();

    expect(after).toMatchObject({ status: "synced", removed: [c.hostId] });
    expect(
      (await desktop.registry.list())
        .filter((host) => host.kind === "remote")
        .map((host) => host.displayName)
        .sort(),
    ).toEqual(["Mac mini", "Studio"]);

    // A member's window leaves with that member: B lets the window's device go.
    expect((await hub.hub.removeMember({ memberId: a.hostId }, window)).status).toBe("removed");
    expect(
      hub.hub
        .status()
        .roster?.roster.members.some((member) => member.identityKeyFingerprint === fingerprint),
    ).toBe(false);
    expect(windowDevices(b, fingerprint).map((device) => device.state)).toEqual(["revoked"]);
    expect(windowDevices(hub, fingerprint).map((device) => device.state)).toEqual(["revoked"]);
  }, 60_000);

  it("a member the person removed from the window stays off it when the roster is read again", async () => {
    const { network, a, c } = await startWorld();
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    await desktop.dismissals.dismiss(c.hostId);
    await desktop.lifecycle.removeLocal(c.hostId);
    await desktop.sync();
    expect(
      (await desktop.registry.list())
        .filter((host) => host.kind === "remote")
        .map((host) => host.displayName)
        .sort(),
    ).toEqual(["Mac mini", "Studio"]);
  }, 60_000);

  it("a member's window lists the hub as a computer labelled hub", async () => {
    const { network, hub, a } = await startWorld();
    const desktop = desktopWindow(a, network);

    await desktop.sync();

    const onHub = await desktop.registry.get(hub.hostId);
    expect(onHub).toMatchObject({ displayName: "Mac mini", through: "hub", role: "hub" });
    const [asked] = desktop.introductions;
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    // The hub admitted the window as one of its own devices, with no person's approval.
    const fingerprint = publicKeyFingerprint(asked.devicePublicKey);
    expect(onHub?.credential?.deviceId).toBe(windowDevices(hub, fingerprint)[0]?.deviceId);
    expect(hub.records.filter((entry) => entry.change === "guest-admitted")).toHaveLength(1);
    const session = await readySession(desktop, hub);
    expect(
      (await session.authenticatedFetch({ method: "GET", path: "/api/code/navigation" })).status,
    ).toBe(200);
  }, 60_000);

  it("a member's window starts a thread on the hub only in a Project the hub's Act list names, and answers and stops only there", async () => {
    const { network, hub, a, hubCode } = await startWorld();
    const onTheHub = hubAdministration(hub);
    const named = await onTheHub(
      new Request("http://127.0.0.1/api/desktop/hub/act-projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ actProjects: [ACT_PROJECT] }),
      }),
    );
    expect(await named?.json()).toEqual({ status: "changed", actProjects: [ACT_PROJECT] });
    expect(hub.records.at(-1)).toMatchObject({
      change: "hub-act-changed",
      actingPrincipal: { kind: "local-window" },
    });
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const onHub = await readySession(desktop, hub);
    const operate = (body: Record<string, unknown>) =>
      onHub.authenticatedFetch({
        method: "POST",
        path: "/api/code/commands",
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          checkoutId: thread.checkoutId,
          ...body,
        }),
      });
    const answer = (threadId: string) =>
      operate({
        kind: "answer-provider-approval",
        threadId,
        approvalId: "00000000-0000-4000-8000-0000000009a3",
        decision: "approved",
      });
    const stop = (threadId: string) => operate({ kind: "cancel-provider-turn", threadId });
    const start = (projectId: string) =>
      onHub.authenticatedFetch({
        method: "POST",
        path: "/api/code/commands",
        body: createIn(projectId),
      });

    const allowed = [await start(ACT_PROJECT), await answer(thread.id), await stop(thread.id)];
    const refused = [
      await start(OTHER_PROJECT),
      await answer(OTHER_THREAD),
      await stop(OTHER_THREAD),
    ];

    expect(allowed.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(refused.map((response) => response.status)).toEqual([403, 403, 403]);
    expect(await Promise.all(refused.map((response) => response.json()))).toEqual([
      expect.objectContaining({
        message:
          "This hub's Act list does not name this Project, so a member's window cannot start threads in it here.",
      }),
      expect.objectContaining({
        message:
          "This hub's Act list does not name this Project, so a member's window cannot answer approvals or questions in it here.",
      }),
      expect.objectContaining({
        message:
          "This hub's Act list does not name this Project, so a member's window cannot stop turns in it here.",
      }),
    ]);
    expect(hubCode.started.map((started) => started.projectId)).toEqual([ACT_PROJECT]);
    expect(hubCode.operated).toEqual([
      { kind: "answer-provider-approval", threadId: thread.id },
      { kind: "cancel-provider-turn", threadId: thread.id },
    ]);
  }, 60_000);

  it("with no hub Projects ticked, the hub is listed with nothing to start", async () => {
    const { network, hub, a, hubCode } = await startWorld();
    const desktop = desktopWindow(a, network);

    await desktop.sync();

    expect(await desktop.registry.get(hub.hostId)).toMatchObject({ role: "hub" });
    const onHub = await readySession(desktop, hub);
    const refused = await onHub.authenticatedFetch({
      method: "POST",
      path: "/api/code/commands",
      body: createIn(ACT_PROJECT),
    });
    expect(refused.status).toBe(403);
    expect(hubCode.started).toEqual([]);

    // With the hub role off, no Act list bounds the window's device there, so it goes.
    const [asked] = desktop.introductions;
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    const fingerprint = publicKeyFingerprint(asked.devicePublicKey);
    expect(hub.hub.disable(window).status).toBe("disabled");
    expect(windowDevices(hub, fingerprint).map((device) => device.state)).toEqual(["revoked"]);
  }, 60_000);

  it("a window device the person revoked on the hub stays refused after the hub role is turned off and on", async () => {
    const { network, hub, a } = await startWorld();
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const [asked] = desktop.introductions;
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    const fingerprint = publicKeyFingerprint(asked.devicePublicKey);
    const [device] = windowDevices(hub, fingerprint);
    if (device === undefined) throw new Error("The hub issued the window no device.");

    hub.administration.revokeDevice({ deviceId: device.deviceId });
    expect(hub.hub.disable(window).status).toBe("disabled");
    expect(hub.hub.enable(window).status).toBe("enabled");
    await desktop.sync();

    expect(windowDevices(hub, fingerprint).map((each) => each.state)).toEqual(["revoked"]);
  }, 60_000);

  it("a member's window being listed raises the new-device alert on every connected device", async () => {
    const { network, a, b, c } = await startWorld();
    const desktop = desktopWindow(a, network);

    await desktop.sync();

    const [asked] = desktop.introductions;
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    const fingerprint = publicKeyFingerprint(asked.devicePublicKey);
    for (const member of [a, b, c]) {
      const status = member.spoke.status();
      if (status.membership === "none") throw new Error(`${member.name} is in no hub.`);
      // One alert for the window, beside the ones for members that joined before.
      expect(
        status.alerts.filter((alert) => String(alert.memberId) === String(asked.memberId)),
        member.name,
      ).toEqual([
        expect.objectContaining({
          memberId: asked.memberId,
          name: "Laptop window",
          role: "guest",
          identityKeyFingerprint: fingerprint,
        }),
      ]);
    }
  }, 60_000);

  it("the hub tells its own devices of a member's window it admitted, by name and private address, and Remove there revokes it", async () => {
    const { network, hub, a } = await startWorld();
    const desktop = desktopWindow(a, network);

    await desktop.sync();

    const [asked] = desktop.introductions;
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    const [device] = windowDevices(hub, publicKeyFingerprint(asked.devicePublicKey));
    if (device === undefined) throw new Error("The hub issued the window no device.");
    expect(hub.pairedDeviceAlerts.list()).toEqual([
      expect.objectContaining({
        deviceId: device.deviceId,
        name: "Laptop window",
        privateAddress: "100.101.102.250",
      }),
    ]);

    // The window asks again on every refresh; the device it already holds raises nothing new.
    await desktop.sync();
    expect(hub.pairedDeviceAlerts.list()).toHaveLength(1);

    hub.administration.revokeDevice({ deviceId: device.deviceId });
    expect(hub.pairedDeviceAlerts.list()).toEqual([]);
    await desktop.sync();
    expect(
      windowDevices(hub, publicKeyFingerprint(asked.devicePublicKey)).map((each) => each.state),
    ).toEqual(["revoked"]);
  }, 60_000);

  it("with Act unticked, a hub-introduced window lists and reads checkout threads directly while send, answer, and Stop refuse", async () => {
    const { network, a, b, bCode } = await startWorld();
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const onStudio = await readySession(desktop, b);

    const navigation = await onStudio.authenticatedFetch({
      method: "GET",
      path: "/api/code/navigation",
    });
    expect(navigation.status).toBe(200);

    const threadRead = await onStudio.authenticatedFetch({
      method: "GET",
      path: `/api/code/threads/${thread.id}`,
    });
    expect(threadRead.status).toBe(200);
    expect(await threadRead.json()).toMatchObject({
      thread: { id: thread.id, projectId: ACT_PROJECT },
    });

    const operate = (body: Record<string, unknown>) =>
      onStudio.authenticatedFetch({
        method: "POST",
        path: "/api/code/commands",
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          checkoutId: thread.checkoutId,
          ...body,
        }),
      });

    const sendTurn = await operate({
      kind: "start-provider-turn",
      threadId: thread.id,
      sessionId: "00000000-0000-4000-8000-0000000009a6",
      prompt: {
        contentId: "00000000-0000-4000-8000-0000000009a7",
        digest: "d".repeat(64),
        byteLength: 42,
      },
    });
    const answerApproval = await operate({
      kind: "answer-provider-approval",
      threadId: thread.id,
      approvalId: "00000000-0000-4000-8000-0000000009a3",
      decision: "approved",
    });
    const stopTurn = await operate({
      kind: "cancel-provider-turn",
      threadId: thread.id,
    });

    expect([sendTurn.status, answerApproval.status, stopTurn.status]).toEqual([403, 403, 403]);
    expect(await Promise.all([sendTurn.json(), answerApproval.json(), stopTurn.json()])).toEqual([
      expect.objectContaining({
        message:
          "This computer has not ticked Act for its hub, so a device the hub introduced cannot send turns here.",
      }),
      expect.objectContaining({
        message:
          "This computer has not ticked Act for its hub, so a device the hub introduced cannot answer approvals or questions here.",
      }),
      expect.objectContaining({
        message:
          "This computer has not ticked Act for its hub, so a device the hub introduced cannot stop turns here.",
      }),
    ]);
    expect(bCode.operated).toEqual([]);
  }, 60_000);

  it("a window guest the hub removed stays off the roster when the window asks again", async () => {
    const { network, hub, a, b } = await startWorld();
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const [asked] = desktop.introductions;
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    const fingerprint = publicKeyFingerprint(asked.devicePublicKey);

    expect((await hub.hub.removeMember({ memberId: String(asked.memberId) }, window)).status).toBe(
      "removed",
    );
    await desktop.sync();

    expect(
      hub.hub
        .status()
        .roster?.roster.members.some((member) => member.identityKeyFingerprint === fingerprint),
    ).toBe(false);
    expect(windowDevices(b, fingerprint).every((device) => device.state === "revoked")).toBe(true);
  }, 60_000);
});

type ProductDispatch = NonNullable<Parameters<typeof startHubTestHost>[0]["productDispatch"]>;
const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);

/** A product surface that records, for each request, which device asked and whether it was the person. */
function personRecorder() {
  const handed: Array<{ readonly deviceId: string; readonly asPerson: boolean }> = [];
  const productDispatch: ProductDispatch = async (handoff) => {
    handed.push({
      deviceId: String(handoff.principal.deviceId),
      asPerson: principalActsAsHostPerson(handoff.principal),
    });
    return Response.json({});
  };
  return { handed, productDispatch };
}

/**
 * A hub, the laptop whose desktop window this is, and Studio. The laptop joins
 * with an owner code and an unlock key when `laptopIsOwner`, so the hub lists
 * it as its first owner and Studio's person can confirm it too.
 */
async function startOwnerWindowWorld(input: { readonly laptopIsOwner: boolean }) {
  const network = new HubTestNetwork();
  const onHub = personRecorder();
  const onStudio = personRecorder();
  const hub = await startHubTestHost({
    name: "Mac mini",
    address: "100.101.102.103",
    network,
    cleanups,
    productDispatch: onHub.productDispatch,
  });
  const a = await startHubTestHost({
    name: "Laptop",
    address: "100.101.102.104",
    network,
    cleanups,
  });
  const b = await startHubTestHost({
    name: "Studio",
    address: "100.101.102.105",
    network,
    cleanups,
    productDispatch: onStudio.productDispatch,
  });
  hub.hub.enable(window);
  const authenticator = softwareAuthenticator();
  await joinSpoke(hub, a, input.laptopIsOwner ? authenticator.publicKey : undefined);
  await joinSpoke(hub, b);
  /** Studio's person confirms the laptop as an owner, by name and both fingerprints. */
  const listLaptop = () =>
    b.spoke.addOwners(
      [
        {
          memberId: decodeMemberId(a.hostId),
          identityKeyFingerprint: publicKeyFingerprint(a.hostPublicKey),
          unlockKeyFingerprint: authenticator.fingerprint,
        },
      ],
      window,
    );
  return { network, hub, a, b, onHub, onStudio, listLaptop };
}

function windowOf(desktop: ReturnType<typeof desktopWindow>) {
  const [asked] = desktop.introductions;
  if (asked === undefined) throw new Error("The window asked for no introduction.");
  return {
    memberId: String(asked.memberId),
    fingerprint: publicKeyFingerprint(asked.devicePublicKey),
  };
}

function deviceOf(member: HubTestHost, fingerprint: string): string {
  const [device] = windowDevices(member, fingerprint);
  if (device === undefined) throw new Error(`${member.name} holds no device for the window.`);
  return device.deviceId;
}

/** A member as a window reaches it: at its listener, held to its pin. */
function targetOf(member: HubTestHost) {
  const pin = member.listener.tlsPin;
  if (pin === null) throw new Error(`${member.name} has no pinned certificate.`);
  return {
    memberId: member.hostId,
    name: member.name,
    role: "spoke" as const,
    origin: member.origin,
    pin,
  };
}

type OwnerWindowWorld = Awaited<ReturnType<typeof startOwnerWindowWorld>>;

function grantWithOwners(member: HubTestHost): HubGrant {
  const status = member.spoke.status();
  if (status.membership === "none") throw new Error(`${member.name} is in no hub.`);
  return {
    ...status.grant,
    items: [...status.grant.items.filter((item) => item !== "owners"), "owners"],
  };
}

function grantWithoutOwners(member: HubTestHost): HubGrant {
  const granted = grantWithOwners(member);
  return { ...granted, items: granted.items.filter((item) => item !== "owners") };
}

const projects = { method: "GET", path: "/api/projects" } as const;
const ownDevice = { method: "GET", path: "/api/remote/auth/device" } as const;

describe("an owner computer's desktop window", () => {
  it("reaches a member that lists its computer as an owner as the person, from a signed-in session with no unlock, and the hub likewise", async () => {
    const { network, hub, a, b, onHub, onStudio, listLaptop } = await startOwnerWindowWorld({
      laptopIsOwner: true,
    });
    expect(listLaptop().status).toBe("changed");
    // The hub listed the laptop as its first owner when it joined with an owner code.
    expect(hub.hub.listOwners().map((owner) => String(owner.memberId))).toEqual([a.hostId]);
    const desktop = desktopWindow(a, network);

    expect(await desktop.sync()).toMatchObject({ status: "synced", refused: [], unreachable: [] });

    const asked = windowOf(desktop);
    const studio = await readySession(desktop, b);
    await studio.authenticatedFetch(projects);
    expect(onStudio.handed).toEqual([{ deviceId: deviceOf(b, asked.fingerprint), asPerson: true }]);
    const onTheHub = await readySession(desktop, hub);
    await onTheHub.authenticatedFetch(projects);
    expect(onHub.handed).toEqual([{ deviceId: deviceOf(hub, asked.fingerprint), asPerson: true }]);
    // Each host journals that it took the laptop's note, as the laptop's act.
    for (const host of [b, hub]) {
      expect(
        host.records
          .filter((record) => record.change === "owner-window-accepted")
          .map((record) => [record.actingPrincipal, String(record.memberId)]),
      ).toEqual([[{ kind: "peer", memberId: a.hostId }, asked.memberId]]);
    }
    // Each owner list says the laptop's window acts as the person there.
    const held = b.spoke.status();
    if (held.membership !== "member") throw new Error("Studio is in no hub.");
    expect(held.owners).toEqual([
      expect.objectContaining({ name: "Laptop", windowActsAsPerson: true }),
    ]);
    expect(hub.hub.listOwners()).toEqual([
      expect.objectContaining({ name: "Laptop", windowActsAsPerson: true }),
    ]);
    // A later read with a fresh note changes nothing and journals nothing new.
    expect(await desktop.sync()).toMatchObject({ status: "synced", replaced: [] });
    expect(b.records.filter((record) => record.change === "owner-window-accepted")).toHaveLength(1);
  }, 60_000);

  it("is admitted as a guest when its note is missing, expired, signed by another key, or names another window key or another hub", async () => {
    const { network, hub, a, b, listLaptop } = await startOwnerWindowWorld({ laptopIsOwner: true });
    expect(listLaptop().status).toBe("changed");
    const desktop = desktopWindow(a, network);
    // The laptop's window, listed through the laptop's own loopback route as the window lists itself.
    const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const signer: GuestSigner = await createGuestSigner({ memberId: randomUUID(), keyPair });
    const introduced = await desktop.introduce({
      memberId: decodeMemberId(signer.memberId),
      devicePublicKey: signer.publicKey,
      deviceLabel: "Laptop window",
    });
    expect(introduced).toMatchObject({ membership: "member", introduction: "introduced" });
    const knock = async (member: HubTestHost, windowNote: string | undefined) => {
      const admitted = await admitGuestOnSpoke({
        target: targetOf(member),
        signer,
        deviceLabel: "Laptop window",
        transport: desktop.transport,
        ...(windowNote === undefined ? {} : { windowNote }),
      });
      if (admitted.status !== "admitted") throw new Error(JSON.stringify(admitted));
      return admitted.deviceId;
    };
    const actsAsPerson = (member: HubTestHost, deviceId: string) =>
      member === hub
        ? hub.hub.ownerDeviceActsAsPerson(deviceId)
        : member.spoke.ownerDeviceActsAsPerson(deviceId);
    const stranger = softwareAuthenticator();
    const laptopNote = (overrides: Partial<Parameters<typeof signHubWindowNote>[0]> = {}) =>
      signHubWindowNote({
        hubMemberId: decodeMemberId(hub.hostId),
        computerMemberId: decodeMemberId(a.hostId),
        windowMemberId: decodeMemberId(signer.memberId),
        windowKeyFingerprint: signer.fingerprint,
        computerPublicKey: a.hostPublicKey,
        sign: a.signHostPayload,
        now: Date.now(),
        ...overrides,
      });
    const refusedNotes: ReadonlyArray<readonly [string, string | undefined]> = [
      ["missing", undefined],
      ["expired", laptopNote({ now: Date.now() - 7 * 60_000 })],
      [
        "signed by another key",
        laptopNote({ computerPublicKey: stranger.publicKey, sign: stranger.sign }),
      ],
      ["carrying the laptop's key but signed by another", laptopNote({ sign: stranger.sign })],
      ["naming another window key", laptopNote({ windowKeyFingerprint: "f".repeat(64) })],
      ["naming another hub", laptopNote({ hubMemberId: decodeMemberId(b.hostId) })],
    ];

    for (const member of [b, hub]) {
      for (const [said, note] of refusedNotes) {
        expect([said, actsAsPerson(member, await knock(member, note))]).toEqual([said, false]);
      }
      // The note the laptop signs now makes the same window the person there.
      const signed = await desktop.note({
        memberId: signer.memberId,
        devicePublicKey: signer.publicKey,
      });
      expect(actsAsPerson(member, await knock(member, signed))).toBe(true);
      // Asking again without one makes it the guest it is from then on.
      expect(actsAsPerson(member, await knock(member, undefined))).toBe(false);
      expect(
        member.records.filter((record) => record.change === "owner-window-accepted"),
      ).toHaveLength(1);
    }
  }, 60_000);

  it("is never made of the hub's own guest, whatever roster or note the hub presents", async () => {
    const { network, hub, a, b, listLaptop } = await startOwnerWindowWorld({ laptopIsOwner: true });
    expect(listLaptop().status).toBe("changed");
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    // A note the hub saw when the laptop's real window asked it for a device.
    const real = desktop.introductions[0];
    if (real === undefined) throw new Error("The window asked for no introduction.");
    const replayed = await desktop.note({
      memberId: String(real.memberId),
      devicePublicKey: real.devicePublicKey,
    });
    if (replayed === undefined) throw new Error("The laptop signed no note.");
    // The hub's own guest, under a key the hub holds, listed by the hub itself.
    const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const guest = await createGuestSigner({ memberId: randomUUID(), keyPair });
    expect(
      (
        await hub.hub.introduceWindowGuest(
          {
            memberId: decodeMemberId(guest.memberId),
            devicePublicKey: guest.publicKey,
            introducedBy: hub.hostId,
          },
          window,
        )
      ).status,
    ).toBe("introduced");
    const hubKey = softwareAuthenticator();
    const signedByTheHub = signHubWindowNote({
      hubMemberId: decodeMemberId(hub.hostId),
      computerMemberId: decodeMemberId(a.hostId),
      windowMemberId: decodeMemberId(guest.memberId),
      windowKeyFingerprint: guest.fingerprint,
      computerPublicKey: hubKey.publicKey,
      sign: hubKey.sign,
      now: Date.now(),
    });
    const knock = async (windowNote: string) => {
      const admitted = await admitGuestOnSpoke({
        target: targetOf(b),
        signer: guest,
        deviceLabel: "Laptop window",
        transport: desktop.transport,
        windowNote,
      });
      if (admitted.status !== "admitted") throw new Error(JSON.stringify(admitted));
      return b.spoke.ownerDeviceActsAsPerson(admitted.deviceId);
    };

    expect(await knock(replayed)).toBe(false);
    expect(await knock(signedByTheHub)).toBe(false);

    // A roster the hub signs again, naming the laptop with the hub's key.
    const held = b.spoke.status();
    if (held.membership !== "member") throw new Error("Studio is in no hub.");
    const roster = {
      ...held.roster.roster,
      sequence: held.roster.roster.sequence + 1,
      members: held.roster.roster.members.map((member) =>
        String(member.memberId) === a.hostId
          ? { ...member, identityKeyFingerprint: hubKey.fingerprint }
          : member,
      ),
    };
    expect(
      b.spoke.receiveRoster({
        roster,
        signedBy: { kind: "hub", memberId: decodeMemberId(hub.hostId) },
        signature: createRosterSigningKeyStore(hub.directory)
          .signer()
          .sign(hubRosterSigningPayload(roster)),
      }).status,
    ).toBe("accepted");

    expect(await knock(signedByTheHub)).toBe(false);
    expect(
      b.records
        .filter((record) => record.change === "owner-window-accepted")
        .map((record) => String(record.memberId)),
    ).toEqual([String(real.memberId)]);
  }, 60_000);

  it.each([
    {
      change: "its computer is removed as an owner",
      take: (world: OwnerWindowWorld) => world.b.spoke.removeOwner(world.a.hostId, window),
      restore: (world: OwnerWindowWorld) => world.listLaptop(),
    },
    {
      change: "Owners is unticked",
      take: (world: OwnerWindowWorld) =>
        world.b.spoke.setGrant(grantWithoutOwners(world.b), window),
      restore: (world: OwnerWindowWorld) =>
        world.b.spoke.setGrant(grantWithOwners(world.b), window),
    },
    {
      change: "an unlock is required of its computer",
      take: (world: OwnerWindowWorld) =>
        world.b.spoke.setOwnerRequiresUnlock(world.a.hostId, true, window),
      restore: (world: OwnerWindowWorld) =>
        world.b.spoke.setOwnerRequiresUnlock(world.a.hostId, false, window),
    },
  ])(
    "loses its standing at its next request once $change, and its open session ends",
    async ({ take, restore }) => {
      const world = await startOwnerWindowWorld({ laptopIsOwner: true });
      const { network, a, b, onStudio, listLaptop } = world;
      expect(listLaptop().status).toBe("changed");
      const desktop = desktopWindow(a, network);
      await desktop.sync();
      const deviceId = deviceOf(b, windowOf(desktop).fingerprint);
      const asks = async (session: Awaited<ReturnType<typeof readySession>>) => {
        await session.authenticatedFetch(projects);
        return onStudio.handed.at(-1)?.asPerson;
      };
      const opened = await readySession(desktop, b);
      expect(await asks(opened)).toBe(true);

      expect(take(world)).toMatchObject({ status: "changed" });

      // What the window had open as the person ended with that standing.
      expect((await opened.authenticatedFetch(ownDevice)).status).toBe(401);
      expect(b.spoke.ownerDeviceActsAsPerson(deviceId)).toBe(false);
      await desktop.transports.disconnectHost(b.hostId);
      await desktop.lifecycle.sync();
      const again = await readySession(desktop, b);
      expect(await asks(again)).toBe(false);
      // Judged at each request: the same session is the person again once restored.
      expect(restore(world)).toMatchObject({ status: "changed" });
      expect(await asks(again)).toBe(true);
    },
    60_000,
  );

  it("signs a note only for the window the hub confirmed this computer introduced, never for another guest on the roster", async () => {
    const { network, hub, a, listLaptop } = await startOwnerWindowWorld({ laptopIsOwner: true });
    expect(listLaptop().status).toBe("changed");
    const desktop = desktopWindow(a, network);
    await desktop.sync();
    const own = desktop.introductions[0];
    if (own === undefined) throw new Error("The window asked for no introduction.");
    // Another guest the laptop's roster lists, under a key that is not its window's.
    const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const other = await createGuestSigner({ memberId: randomUUID(), keyPair });
    expect(
      (
        await hub.hub.introduceWindowGuest(
          {
            memberId: decodeMemberId(other.memberId),
            devicePublicKey: other.publicKey,
            introducedBy: hub.hostId,
          },
          window,
        )
      ).status,
    ).toBe("introduced");
    const held = a.spoke.status();
    if (held.membership !== "member") throw new Error("The laptop is in no hub.");
    expect(
      held.roster.roster.members.some((member) => String(member.memberId) === other.memberId),
    ).toBe(true);

    expect(
      await desktop.askNote({ memberId: other.memberId, devicePublicKey: other.publicKey }),
    ).toEqual({ status: "refused", kind: "not-own-window" });
    expect(
      await desktop.askNote({
        memberId: String(own.memberId),
        devicePublicKey: other.publicKey,
      }),
    ).toEqual({ status: "refused", kind: "not-in-roster" });
    expect(
      (
        await desktop.askNote({
          memberId: String(own.memberId),
          devicePublicKey: own.devicePublicKey,
        })
      ).status,
    ).toBe("signed");
  }, 90_000);

  it("gains nothing where its computer is not an owner, and the hub's own window presents no note", async () => {
    const owner = await startOwnerWindowWorld({ laptopIsOwner: true });
    // The laptop is the hub's owner but Studio's person never confirmed it.
    const desktop = desktopWindow(owner.a, owner.network);
    await desktop.sync();
    const studio = await readySession(desktop, owner.b);
    await studio.authenticatedFetch(projects);
    const onTheHub = await readySession(desktop, owner.hub);
    await onTheHub.authenticatedFetch(projects);
    expect(owner.onStudio.handed.map((entry) => entry.asPerson)).toEqual([false]);
    expect(owner.onHub.handed.map((entry) => entry.asPerson)).toEqual([true]);
    expect(owner.b.records.some((record) => record.change === "owner-window-accepted")).toBe(false);
    const asked = desktop.introductions[0];
    if (asked === undefined) throw new Error("The window asked for no introduction.");
    expect(
      await desktopWindow(owner.hub, owner.network).askNote({
        memberId: String(asked.memberId),
        devicePublicKey: asked.devicePublicKey,
      }),
    ).toEqual({ status: "refused", kind: "hub-window" });

    // A laptop that joined with no unlock key can be no host's owner, so its window stays a guest everywhere.
    const plain = await startOwnerWindowWorld({ laptopIsOwner: false });
    expect(plain.listLaptop()).toMatchObject({ status: "refused", kind: "no-unlock-key-listed" });
    const plainWindow = desktopWindow(plain.a, plain.network);
    await plainWindow.sync();
    await (await readySession(plainWindow, plain.b)).authenticatedFetch(projects);
    await (await readySession(plainWindow, plain.hub)).authenticatedFetch(projects);
    expect(plain.onStudio.handed.map((entry) => entry.asPerson)).toEqual([false]);
    expect(plain.onHub.handed.map((entry) => entry.asPerson)).toEqual([false]);
    for (const host of [plain.b, plain.hub]) {
      expect(host.records.some((record) => record.change === "owner-window-accepted")).toBe(false);
    }
  }, 90_000);
});
