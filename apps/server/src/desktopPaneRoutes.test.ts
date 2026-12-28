import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import {
  decodeDesktopMachineId,
  decodeDesktopProviderId,
  decodeDesktopViewId,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import type { DesktopLeaseService } from "./computerUse/desktopLeaseService";
import { createDesktopPaneRouteHandler } from "./desktopPaneRoutes";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const capability = `${"D".repeat(42)}A`;
const windowId = "60000000-0000-4000-8000-000000000001";
const threadId = "60000000-0000-4000-8000-000000000002";
const leaseId = "60000000-0000-4000-8000-000000000003";
const viewId = "60000000-0000-4000-8000-000000000004";
const localActorId = "60000000-0000-4000-8000-000000000005";
const deviceId = "22222222-2222-4222-8222-222222222222";
const remotePrincipal = createRemoteDevicePrincipal({
  hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
  deviceId: deviceId as DeviceId,
  credentialGeneration: 1,
  origin: "https://octant.example",
  protocolVersion: 1,
  capabilityDigest: "b".repeat(64),
  sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
});
const personPairedPrincipal = createRemoteDevicePrincipal({
  hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
  deviceId: deviceId as DeviceId,
  credentialGeneration: 1,
  origin: "https://octant.example",
  protocolVersion: 1,
  capabilityDigest: "b".repeat(64),
  sessionId: "33333333-3333-4333-8333-333333333334" as RemoteSessionId,
  admittedBy: "host-person",
});
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function post(
  path: string,
  payload: unknown,
  options: { remote?: boolean; personPaired?: boolean; capability?: string } = {},
) {
  const request = new Request(`http://127.0.0.1:13773${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(options.remote === true || options.personPaired === true
        ? {}
        : { "x-octant-window-capability": options.capability ?? capability }),
      origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify(payload),
  });
  if (options.remote === true) {
    bindPrincipalRouteContext(request, {
      principal: remotePrincipal,
      scopeId: remotePrincipal.deviceId as never,
    });
  }
  if (options.personPaired === true) {
    bindPrincipalRouteContext(request, {
      principal: personPairedPrincipal,
      abortSignal: request.signal,
      scopeId: personPairedPrincipal.deviceId as never,
    });
  }
  return request;
}

const leaseSettingsOf = (
  change: Parameters<DesktopLeaseService["setLeaseSettings"]>[0]["change"],
) => ({
  confirmBilledDesktops: change.confirmBilledDesktops ?? true,
  leasesPerThread: change.leasesPerThread ?? 2,
  hostLocalLeasesPerHost: change.hostLocalLeasesPerHost ?? 2,
});

function routes(
  recipeKey?: Parameters<typeof createDesktopPaneRouteHandler>[0]["recipeKey"],
  previews?: Parameters<typeof createDesktopPaneRouteHandler>[0]["previews"],
  hostDisplay?: Parameters<typeof createDesktopPaneRouteHandler>[0]["hostDisplay"],
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId: windowId as never, capability, now: 1 });
  const service = {
    overview: vi.fn<DesktopLeaseService["overview"]>(async () => ({
      status: "overview",
      leases: [],
      providers: [],
      start: { status: "refused", reason: "no-provider-configured" },
    })),
    acquire: vi.fn<DesktopLeaseService["acquire"]>(async () => ({
      status: "refused",
      reason: "no-provider-configured",
    })),
    release: vi.fn<DesktopLeaseService["release"]>(async () => ({
      status: "refused",
      reason: "lease-ended",
    })),
    retryRelease: vi.fn<DesktopLeaseService["retryRelease"]>(async () => ({
      status: "refused",
      reason: "lease-ended",
    })),
    extend: vi.fn<DesktopLeaseService["extend"]>(async () => ({
      status: "refused",
      reason: "lease-ended",
    })),
    openView: vi.fn<DesktopLeaseService["openView"]>(async () => ({
      status: "viewing",
      viewId: decodeDesktopViewId(viewId),
    })),
    closeView: vi.fn<DesktopLeaseService["closeView"]>(async () => ({ status: "view-closed" })),
    frame: vi.fn<DesktopLeaseService["frame"]>(async () => ({
      status: "frame",
      frame: { mediaType: "image/png", width: 1, height: 1, bytes: png },
    })),
    input: vi.fn<DesktopLeaseService["input"]>(async () => ({ status: "delivered" })),
    recipeMachines: vi.fn<DesktopLeaseService["recipeMachines"]>(
      async ({ actor, personPairedDevice }) =>
        actor.kind === "local-user" || personPairedDevice === true
          ? {
              status: "recipe-machines",
              machines: [
                {
                  machineId: decodeDesktopMachineId("host-studio"),
                  displayName: "studio",
                  online: true,
                },
              ],
            }
          : { status: "refused", reason: "not-permitted" },
    ),
    spend: vi.fn<DesktopLeaseService["spend"]>(({ actor, personPairedDevice }) =>
      actor.kind === "local-user" || personPairedDevice === true
        ? { status: "spend", summary: { month: "2026-10", spentUsdCents: 0 } }
        : { status: "refused", reason: "spend-cap-local-only" },
    ),
    setSpendCap: vi.fn<DesktopLeaseService["setSpendCap"]>(
      ({ actor, monthlyCapUsdCents, personPairedDevice }) =>
        actor.kind === "local-user" || personPairedDevice === true
          ? {
              status: "spend",
              summary: {
                month: "2026-10",
                spentUsdCents: 0,
                ...(monthlyCapUsdCents === undefined ? {} : { monthlyCapUsdCents }),
              },
            }
          : { status: "refused", reason: "spend-cap-local-only" },
    ),
    leaseSettings: vi.fn<DesktopLeaseService["leaseSettings"]>(({ actor, personPairedDevice }) =>
      actor.kind === "local-user" || personPairedDevice === true
        ? { status: "lease-settings", settings: leaseSettingsOf({}) }
        : { status: "refused", reason: "not-permitted" },
    ),
    setLeaseSettings: vi.fn<DesktopLeaseService["setLeaseSettings"]>(
      ({ actor, change, personPairedDevice }) =>
        actor.kind === "local-user" || personPairedDevice === true
          ? { status: "lease-settings", settings: leaseSettingsOf(change) }
          : { status: "refused", reason: "not-permitted" },
    ),
    destination: vi.fn<DesktopLeaseService["destination"]>(() => ({
      status: "leasable",
      kind: "disposable-desktop",
      leasable: [
        {
          providerId: decodeDesktopProviderId("host-local"),
          displayName: "This host",
          locality: "host-local",
          billed: false,
        },
      ],
    })),
  };
  const handler = createDesktopPaneRouteHandler({
    windowAuthorityStore: store,
    ...(hostDisplay === undefined ? {} : { hostDisplay, mayUseHostDisplay: () => true }),
    ...(previews === undefined ? {} : { previews }),
    service,
    localActorId,
    now: () => 2,
    ...(recipeKey === undefined ? {} : { recipeKey }),
  });
  return { handler, service };
}

describe("Desktop pane routes", () => {
  it("checks the paired person and current checkout thread before opening the host screen", async () => {
    const hostDisplay = vi.fn(
      async () => ({ status: "viewing", viewId: decodeDesktopViewId(viewId) }) as const,
    );
    const { handler, service } = routes(undefined, undefined, hostDisplay);
    const open = { kind: "host-display", action: "open", threadId };
    const restricted = await handler(post("/api/code/desktops", open, { remote: true }));
    expect(await restricted?.json()).toMatchObject({ status: "refused" });
    expect(hostDisplay).not.toHaveBeenCalled();
    const allowed = await handler(post("/api/code/desktops", open, { personPaired: true }));
    expect(await allowed?.json()).toMatchObject({ status: "viewing" });
    service.overview.mockResolvedValue({ status: "refused", reason: "not-permitted" });
    const revoked = await handler(post("/api/code/desktops", open, { personPaired: true }));
    expect(await revoked?.json()).toMatchObject({ status: "refused" });
    expect(hostDisplay).toHaveBeenCalledTimes(1);
  });
  it("answers a local window as the person at this machine and a paired device as that device's person", async () => {
    const { handler, service } = routes();
    const local = await handler(post("/api/code/desktops", { kind: "overview", threadId }));
    expect(local?.status).toBe(200);
    await expect(local?.json()).resolves.toMatchObject({
      status: "overview",
      start: { status: "refused", reason: "no-provider-configured" },
    });
    const remote = await handler(
      post("/api/code/desktops", { kind: "overview", threadId }, { remote: true }),
    );
    expect(remote?.status).toBe(200);
    expect(service.overview.mock.calls.map(([caller]) => caller)).toEqual([
      {
        owner: { mode: "code", threadId },
        actor: { kind: "local-user", actorId: localActorId },
        scopeId: windowId,
      },
      {
        owner: { mode: "code", threadId },
        actor: { kind: "remote-device", actorId: deviceId, deviceId },
        scopeId: deviceId,
      },
    ]);
  });

  it("sends a person's input to the lease service as theirs, with the event they sent", async () => {
    const { handler, service } = routes();
    const event = { kind: "pointer", action: "down", button: "left", x: 3, y: 4 };
    const response = await handler(
      post(
        "/api/code/desktops",
        { kind: "input", threadId, leaseId, viewId, event },
        { remote: true },
      ),
    );
    await expect(response?.json()).resolves.toEqual({ status: "delivered" });
    expect(service.input).toHaveBeenCalledWith({
      owner: { mode: "code", threadId },
      actor: { kind: "remote-device", actorId: deviceId, deviceId },
      scopeId: deviceId,
      leaseId,
      viewId,
      event,
    });
  });

  it("refuses a request with no window capability, and one that names a window or an actor", async () => {
    const { handler, service } = routes();
    const unknownWindow = await handler(
      post(
        "/api/code/desktops",
        { kind: "overview", threadId },
        { capability: `${"E".repeat(42)}A` },
      ),
    );
    expect(unknownWindow?.status).toBe(401);
    const namesWindow = await handler(
      post("/api/code/desktops", { kind: "overview", threadId, windowId }),
    );
    expect(namesWindow?.status).toBe(400);
    const namesActor = await handler(
      post("/api/code/desktops", {
        kind: "acquire",
        threadId,
        actor: { kind: "agent", actorId: localActorId },
      }),
    );
    expect(namesActor?.status).toBe(400);
    expect(service.overview).not.toHaveBeenCalled();
    expect(service.acquire).not.toHaveBeenCalled();
  });

  it("answers a frame as the image it is, and a refused frame as an answer", async () => {
    const { handler, service } = routes();
    const shown = await handler(post("/api/code/desktops/frame", { threadId, leaseId, viewId }));
    expect(shown?.status).toBe(200);
    expect(shown?.headers.get("content-type")).toBe("image/png");
    expect(shown?.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await (shown as Response).arrayBuffer())).toEqual(png);

    service.frame.mockResolvedValueOnce({ status: "refused", reason: "view-ended" });
    const ended = await handler(post("/api/code/desktops/frame", { threadId, leaseId, viewId }));
    expect(ended?.headers.get("content-type")).toContain("application/json");
    await expect(ended?.json()).resolves.toEqual({ status: "refused", reason: "view-ended" });
  });

  it("lists the providers a recipe may name, naming no thread, and none when the host offers none", async () => {
    const { handler, service } = routes();
    const listed = await handler(post("/api/code/desktops", { kind: "recipe-providers" }));
    await expect(listed?.json()).resolves.toEqual({
      status: "recipe-providers",
      providers: [
        {
          providerId: "host-local",
          displayName: "This host",
          locality: "host-local",
          billed: false,
        },
      ],
    });
    service.destination.mockReturnValue({ status: "unavailable", kind: "no-provider-configured" });
    const none = await handler(post("/api/code/desktops", { kind: "recipe-providers" }));
    await expect(none?.json()).resolves.toEqual({ status: "recipe-providers", providers: [] });
    expect(
      (await handler(post("/api/code/desktops", { kind: "recipe-providers", threadId })))?.status,
    ).toBe(400);
  });

  it("asks for the person's machines from a local window or person-paired device, never a hub-introduced device", async () => {
    const { handler, service } = routes();
    const request = { kind: "recipe-machines", providerId: "cua", placementId: "other-machine" };
    const local = await handler(post("/api/code/desktops", request));
    await expect(local?.json()).resolves.toEqual({
      status: "recipe-machines",
      machines: [{ machineId: "host-studio", displayName: "studio", online: true }],
    });
    const remote = await handler(post("/api/code/desktops", request, { remote: true }));
    await expect(remote?.json()).resolves.toEqual({ status: "refused", reason: "not-permitted" });
    const paired = await handler(post("/api/code/desktops", request, { personPaired: true }));
    await expect(paired?.json()).resolves.toEqual({
      status: "recipe-machines",
      machines: [{ machineId: "host-studio", displayName: "studio", online: true }],
    });
    expect(
      service.recipeMachines.mock.calls.map(([input]) => [
        input.actor.kind,
        input.personPairedDevice === true,
      ]),
    ).toEqual([
      ["local-user", false],
      ["remote-device", false],
      ["remote-device", true],
    ]);
    const namesActor = await handler(
      post(
        "/api/code/desktops",
        { ...request, actor: { kind: "local-user", actorId: localActorId } },
        { remote: true },
      ),
    );
    expect(namesActor?.status).toBe(400);
    expect(service.recipeMachines).toHaveBeenCalledTimes(3);
  });

  it("reads and sets the monthly spend cap for a local window or person-paired device, never a hub-introduced device", async () => {
    const { handler, service } = routes();
    const set = { kind: "set-spend-cap", monthlyCapUsdCents: 5_000 };
    const local = await handler(post("/api/code/desktops", set));
    await expect(local?.json()).resolves.toEqual({
      status: "spend",
      summary: { month: "2026-10", spentUsdCents: 0, monthlyCapUsdCents: 5_000 },
    });
    const remote = await handler(post("/api/code/desktops", set, { remote: true }));
    await expect(remote?.json()).resolves.toEqual({
      status: "refused",
      reason: "spend-cap-local-only",
    });
    const paired = await handler(post("/api/code/desktops", set, { personPaired: true }));
    await expect(paired?.json()).resolves.toEqual({
      status: "spend",
      summary: { month: "2026-10", spentUsdCents: 0, monthlyCapUsdCents: 5_000 },
    });
    expect(
      service.setSpendCap.mock.calls.map(([input]) => [
        input.actor.kind,
        input.personPairedDevice === true,
      ]),
    ).toEqual([
      ["local-user", false],
      ["remote-device", false],
      ["remote-device", true],
    ]);
    const read = await handler(post("/api/code/desktops", { kind: "spend" }, { remote: true }));
    await expect(read?.json()).resolves.toEqual({
      status: "refused",
      reason: "spend-cap-local-only",
    });
    const pairedRead = await handler(
      post("/api/code/desktops", { kind: "spend" }, { personPaired: true }),
    );
    await expect(pairedRead?.json()).resolves.toEqual({
      status: "spend",
      summary: { month: "2026-10", spentUsdCents: 0 },
    });
    // A body that names its own actor is refused before the service hears it.
    const namesActor = await handler(
      post("/api/code/desktops", {
        ...set,
        actor: { kind: "agent", actorId: localActorId },
      }),
    );
    expect(namesActor?.status).toBe(400);
    expect(service.setSpendCap).toHaveBeenCalledTimes(3);
  });

  it("changes the lease settings for a person at a local window or on a device they paired, as that device, never for a hub-introduced device", async () => {
    const { handler, service } = routes();
    const set = { kind: "set-lease-settings", confirmBilledDesktops: false, leasesPerThread: 4 };
    const local = await handler(post("/api/code/desktops", set));
    await expect(local?.json()).resolves.toEqual({
      status: "lease-settings",
      settings: { confirmBilledDesktops: false, leasesPerThread: 4, hostLocalLeasesPerHost: 2 },
    });
    const remote = await handler(post("/api/code/desktops", set, { remote: true }));
    await expect(remote?.json()).resolves.toEqual({ status: "refused", reason: "not-permitted" });
    const paired = await handler(post("/api/code/desktops", set, { personPaired: true }));
    await expect(paired?.json()).resolves.toMatchObject({ status: "lease-settings" });
    expect(
      service.setLeaseSettings.mock.calls.map(([input]) => [
        input.actor,
        input.personPairedDevice === true,
      ]),
    ).toEqual([
      [{ kind: "local-user", actorId: localActorId }, false],
      [{ kind: "remote-device", actorId: deviceId, deviceId }, false],
      [{ kind: "remote-device", actorId: deviceId, deviceId }, true],
    ]);
    const read = await handler(
      post("/api/code/desktops", { kind: "lease-settings" }, { remote: true }),
    );
    await expect(read?.json()).resolves.toEqual({ status: "refused", reason: "not-permitted" });
    const pairedRead = await handler(
      post("/api/code/desktops", { kind: "lease-settings" }, { personPaired: true }),
    );
    await expect(pairedRead?.json()).resolves.toMatchObject({ status: "lease-settings" });
    // A count outside what a person may set, or a body naming its own actor,
    // is refused before the service hears it.
    for (const body of [
      { kind: "set-lease-settings", leasesPerThread: 0 },
      { kind: "set-lease-settings", hostLocalLeasesPerHost: 9 },
      { ...set, actor: { kind: "agent", actorId: localActorId } },
    ]) {
      expect((await handler(post("/api/code/desktops", body)))?.status).toBe(400);
    }
    expect(service.setLeaseSettings).toHaveBeenCalledTimes(3);
  });

  it("says whether a Project's recipe has its key, never the key, to a window or a paired device", async () => {
    const projectId = "60000000-0000-4000-8000-000000000006";
    const recipeKey = vi.fn(async (_asked: string) => ({
      key: "rejected" as const,
      store: "available" as const,
    }));
    const { handler } = routes(recipeKey);
    for (const remote of [false, true]) {
      const answered = await handler(
        post("/api/code/desktops", { kind: "recipe-key", projectId }, { remote }),
      );
      await expect(answered?.json()).resolves.toEqual({
        status: "recipe-key",
        key: "rejected",
        store: "available",
      });
    }
    expect(recipeKey.mock.calls.map(([asked]) => String(asked))).toEqual([projectId, projectId]);
    const malformed = await handler(
      post("/api/code/desktops", { kind: "recipe-key", projectId: "not-a-project" }),
    );
    expect(malformed?.status).toBe(400);

    // A host that wires no desktop keys has none to report and no store to save one in.
    const { handler: keyless } = routes();
    const none = await keyless(post("/api/code/desktops", { kind: "recipe-key", projectId }));
    await expect(none?.json()).resolves.toEqual({
      status: "recipe-key",
      key: "none",
      store: "unavailable",
    });
  });

  it("leaves every other path to the routes that own it", async () => {
    const { handler } = routes();
    await expect(handler(post("/api/code/board", {}))).resolves.toBeUndefined();
  });
  it("allows preview decisions from a local window or person-paired device and refuses hub-introduced devices before dispatch", async () => {
    const previews = vi.fn<
      NonNullable<Parameters<typeof createDesktopPaneRouteHandler>[0]["previews"]>
    >(async () => ({ status: "preview-state", available: true }));
    const { handler } = routes(undefined, previews);
    const request = { kind: "preview-read", threadId, leaseId };
    const local = await handler(post("/api/code/desktops", request));
    await expect(local?.json()).resolves.toEqual({ status: "preview-state", available: true });
    const remote = await handler(post("/api/code/desktops", request, { remote: true }));
    await expect(remote?.json()).resolves.toEqual({
      status: "preview-refused",
      reason: "not-permitted",
    });
    const paired = await handler(post("/api/code/desktops", request, { personPaired: true }));
    await expect(paired?.json()).resolves.toEqual({ status: "preview-state", available: true });
    const forged = await handler(
      post(
        "/api/code/desktops",
        { ...request, actor: { kind: "local-user", actorId: localActorId } },
        { remote: true },
      ),
    );
    expect(forged?.status).toBe(400);
    expect(previews).toHaveBeenCalledTimes(2);
    expect(previews.mock.calls[0]?.[0]).toMatchObject({
      actor: { kind: "local-user" },
      scopeId: windowId,
      leaseId,
    });
    expect(previews.mock.calls[1]?.[0]).toMatchObject({
      actor: { kind: "remote-device", deviceId },
      scopeId: deviceId,
      leaseId,
      personPairedDevice: true,
    });
  });

  it("forwards mode: 'work' on folder thread desktop pane and frame requests while defaulting absent mode to code", async () => {
    const { handler, service } = routes();
    await handler(post("/api/code/desktops", { kind: "overview", threadId, mode: "work" }));
    expect(service.overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ owner: { mode: "work", threadId } }),
    );
    await handler(post("/api/code/desktops/frame", { threadId, leaseId, viewId, mode: "work" }));
    expect(service.frame).toHaveBeenLastCalledWith(
      expect.objectContaining({ owner: { mode: "work", threadId }, leaseId, viewId }),
    );
    await handler(post("/api/code/desktops", { kind: "overview", threadId }));
    expect(service.overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ owner: { mode: "code", threadId } }),
    );
  });
});
