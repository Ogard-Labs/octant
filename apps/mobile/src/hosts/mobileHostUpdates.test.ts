// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState, type AppStateStatus } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { decodeHostUpdateRequest, type HostUpdateRequest } from "@octant/contracts/host-update";
import { createStableTransports } from "../session/stableTransports";
import { ThemeProvider } from "../../design-system/theme";
import { createInMemoryMobileHostRegistryStorage } from "./HostRegistry";
import { HostUpdatesPanel, type HostUpdatesPanelProps } from "./HostUpdatesPanel";
import { HostFleetUpdates } from "./HostFleetUpdates";
import { createHostUpdateRequestStore } from "./hostUpdateRequestStore";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
const announce = vi.hoisted(() => vi.fn());
vi.mock("react-native", async () => {
  const native = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...native,
    Platform: { ...native.Platform, OS: "ios" },
    AccessibilityInfo: {
      ...native.AccessibilityInfo,
      announceForAccessibilityWithOptions: announce,
    },
  };
});
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

const now = "2026-12-18T12:00:00.000Z";
const id = "11111111-1111-4111-8111-111111111111";
const nextId = "22222222-2222-4222-8222-222222222222";
const device = {
  state: "active",
  deviceId: id,
  credentialGeneration: 1,
  deviceLabel: "Phone",
  origin: "https://host.example.test",
  createdAt: now,
  expiresAt: now,
  lastSeenAt: now,
  actsAsHostPerson: true,
  accessLevel: "full",
};
const idle = { ring: "stable", hostKind: "headless", state: "idle", fromVersion: "1.0.0" };
const running = { ...idle, requestId: id, toVersion: "2.0.0", state: "running" };

const offer = { ...running, state: "update-available" };

function host(hostId = "host") {
  const requests: HostUpdateRequest[] = [];
  const snapshot = {
    runningVersion: "1.0.0",
    availableVersion: "2.0.0",
    status: { ...idle },
    capabilities: {
      managementApiVersion: 1,
      minManagementApiVersion: 1,
      wireVersion: "1",
      minWireVersion: "1",
      maxWireVersion: "1",
      hostKind: "headless",
      owner: "self-managed",
      origin: "installer",
      canCheck: true,
      canSelfUpdate: true,
      canChangePolicy: true,
      canRollback: true,
      canRestart: true,
      canSchedule: true,
      supportedChannels: ["stable"],
    },
    policy: { schemaVersion: 1, mode: "manual", ring: "stable", cadenceHours: 24, updatedAt: now },
    workInFlightCount: 2,
    pendingApprovalCount: 1,
    history: [] as object[],
    quarantinedVersions: [] as string[],
  };
  const replies = {
    device: { ...device },
    inspect: async () => Response.json(snapshot),
    update: async (request: HostUpdateRequest) =>
      Response.json(request.action === "prepare" ? offer : running),
  };
  const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (request) => {
    if (request.path === "/api/remote/auth/device") return Response.json(replies.device);
    expect(request.path).toBe("/api/host-control/update");
    expect(request.method).toBe("POST");
    expect(request.headers).toBeUndefined();
    const body = decodeHostUpdateRequest(JSON.parse(String(request.body)));
    requests.push(body);
    if (body.action === "inspect") return replies.inspect();
    const response = await replies.update(body);
    if (body.action === "prepare" && response.ok) snapshot.status = await response.clone().json();
    return response;
  });
  return { snapshot, replies, requests, transport: { hostId, authenticatedFetch } };
}

let root: Root;
let container: HTMLDivElement;
let active: (state: AppStateStatus) => void;
let store: ReturnType<typeof createHostUpdateRequestStore>;
let computer: ReturnType<typeof host>;
const record = { hostId: "host", requestId: id, targetVersion: "2.0.0", startedAt: now };
beforeEach(() => {
  announce.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  vi.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
    active = listener;
    return { remove: vi.fn() };
  });
  store = createHostUpdateRequestStore(createInMemoryMobileHostRegistryStorage());
  computer = host();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function show(overrides: Partial<HostUpdatesPanelProps> = {}) {
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(HostUpdatesPanel, {
          hostId: "host",
          hostLabel: "Studio",
          hostKeyFingerprint: "key",
          connectionState: "ready",
          transport: computer.transport,
          requestStore: store,
          ...overrides,
        }),
      ),
    ),
  );
}
function button(name: string) {
  return container.querySelector<HTMLElement>(
    '[data-testid="mobile-host-updates-' + name + '-host"]',
  );
}
async function tap(name: string, times = 1) {
  const control = button(name);
  expect(control).toBeTruthy();
  await act(async () => {
    for (let i = 0; i < times; i++) control?.click();
  });
}
async function tick(ms = 5000) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

it("makes no management request for an offline, mismatched, restricted or revoked pairing", async () => {
  await show({ connectionState: "unavailable" });
  await show({ hostId: "other" });
  expect(computer.transport.authenticatedFetch).not.toHaveBeenCalled();
  computer.replies.device.accessLevel = "approve-and-steer";
  await show();
  expect(container.textContent).toContain("Full access");
  computer.replies.device = { ...device, state: "revoked" };
  await show({ refreshKey: "again" });
  expect(button("apply")).toBeNull();
  expect(computer.requests).toEqual([]);
});

it.each([
  [{ managementApiVersion: 3, minManagementApiVersion: 2 }, /update this.*client/i],
  [{ wireVersion: "2", minWireVersion: "2", maxWireVersion: "2" }, /update this.*client/i],
  [{ maxWireVersion: "unknown" }, /protocol/i],
  [{ managementApiVersion: 0, minManagementApiVersion: 0 }, /octant update/],
] as const)("withdraws a previous computer's controls for %j", async (versions, guidance) => {
  await show();
  expect(button("check")).toBeTruthy();
  const second = host("second");
  Object.assign(second.snapshot.capabilities, versions);
  await show({ hostId: "second", transport: second.transport });
  expect(container.textContent).toMatch(guidance);
  expect(container.querySelector('[role="button"]')).toBeNull();
  expect(second.requests).toEqual([{ action: "inspect" }]);
});

it.each([401, 503])("allows a fresh access check after a %i device response", async (status) => {
  computer.transport.authenticatedFetch.mockResolvedValueOnce(new Response(null, { status }));
  await show();
  expect(button("check")).toBeNull();
  expect(computer.requests).toEqual([]);
  await tap("retry");
  expect(button("check")).toBeTruthy();
  expect(computer.requests).toEqual([{ action: "inspect" }]);
});

it("rechecks protocol support before confirming an offer and never starts on refusal", async () => {
  await show({ generateId: () => id });
  await tap("check");
  Object.assign(computer.snapshot.capabilities, {
    minManagementApiVersion: 2,
    managementApiVersion: 2,
  });
  await tap("apply");
  expect(container.textContent).toMatch(/update this.*client/i);
  expect(container.querySelector('[role="button"]')).toBeNull();
  expect(computer.requests.at(-1)).toEqual({ action: "inspect" });
  expect(await store.read("host")).toBeUndefined();
});

it("stops polling and names the protocol when the host omits a version", async () => {
  await store.save(record);
  computer.replies.inspect = async () =>
    Response.json({
      ...computer.snapshot,
      capabilities: { ...computer.snapshot.capabilities, minWireVersion: undefined },
    });
  await show();
  await tick(30000);
  expect(container.textContent).toContain("Check both versions");
  expect(button("apply")).toBeNull();
  expect(computer.requests).toEqual([{ action: "inspect" }]);
  expect(await store.read("host")).toEqual(record);
});

it("never offers to retry a refused start that omitted its request id", async () => {
  computer.replies.update = async (req) =>
    Response.json(
      req.action === "start" ? { ...idle, state: "refused", message: "Blocked." } : offer,
    );
  await show({ generateId: () => id });
  await tap("check");
  await tap("apply");
  expect(container.textContent).toContain("Blocked.");
  await tick(35000);
  expect(await store.read("host")).toBeUndefined();
  expect(button("apply")).toBeNull();
  expect(computer.requests.filter((r) => r.action === "start")).toHaveLength(1);
});

it("withdraws the offer and policy controls if confirmation finds a missing endpoint", async () => {
  await show({ generateId: () => id });
  await tap("check");
  computer.replies.inspect = async () => new Response(null, { status: 405 });
  await tap("apply");
  expect(container.textContent).toContain("octant update");
  expect(container.querySelector('[role="button"]')).toBeNull();
  expect(computer.requests.at(-1)).toEqual({ action: "inspect" });
  expect(await store.read("host")).toBeUndefined();
});

it("shows a persistent work mismatch instead of claiming a saved update restored compatibility", async () => {
  await store.save(record);
  Object.assign(computer.snapshot.capabilities, {
    wireVersion: "0",
    minWireVersion: "0",
    maxWireVersion: "0",
  });
  computer.snapshot.runningVersion = "2.0.0";
  computer.replies.update = async () => Response.json({ ...running, state: "updated" });
  await show({ connectionState: "incompatible" });
  expect(container.textContent).toContain("still incompatible");
  expect(container.textContent).not.toContain("Updated to");
  expect(computer.requests.map((r) => r.action)).toEqual(["inspect", "status"]);
});

it("does not restore a cached offer when the host rejects a check without a request id", async () => {
  await store.save(record);
  computer.snapshot.status = { ...idle, state: "refused" };
  computer.replies.update = async () => Response.json(offer);
  await show();
  expect(container.textContent).toContain("Update refused");
  expect(button("apply")).toBeNull();
  expect(computer.requests).toEqual([{ action: "inspect" }, { action: "status", requestId: id }]);
  expect(await store.read("host")).toEqual(record);
  await tick(35000);
  await tap("stop");
  expect(await store.read("host")).toBeUndefined();
});

it("does not restore a rejected offer from a saved request", async () => {
  await store.save(record);
  computer.snapshot.status = { ...running, state: "refused" };
  computer.replies.update = async () => Response.json(offer);
  await show();
  expect(container.textContent).toContain("Update refused");
  expect(button("apply")).toBeNull();
  expect(computer.requests).toEqual([{ action: "inspect" }]);
  expect(await store.read("host")).toBeUndefined();
});

it("does not restore a cached target after a refused preparation", async () => {
  computer.replies.update = async () =>
    Response.json({ ...offer, state: "refused", message: "Pinned." });
  await show({ generateId: () => id });
  await tap("check");
  expect(container.textContent).toContain("Pinned.");
  expect(button("apply")).toBeNull();
  expect(computer.requests.at(-1)?.action).toBe("prepare");
});

it("ignores a late policy response after switching to a refused computer", async () => {
  const saving = Promise.withResolvers<Response>();
  computer.replies.update = () => saving.promise;
  await show();
  await act(async () =>
    container
      .querySelector<HTMLElement>('[data-testid="mobile-host-updates-mode-notify"]')
      ?.click(),
  );
  expect(computer.requests.at(-1)?.action).toBe("set-policy");
  const second = host("second");
  second.replies.inspect = async () => new Response(null, { status: 403 });
  await show({ hostId: "second", transport: second.transport });
  await act(async () => saving.resolve(Response.json(computer.snapshot)));
  expect(container.textContent).toContain("Full access");
  expect(button("check")).toBeNull();
});

it.each(["before confirmation", "while saving"] as const)(
  "never reuses an offer after silent session renewal %s",
  async (when) => {
    const state = { kind: "ready", hostId: "host", displayName: "Linux" } as const;
    const registration = { hostId: "host", hostKeyFingerprint: "key", credentialGeneration: 1 };
    let session = { hostId: "host" };
    const connection = {
      session: () => session,
      renewIfSpent: async () => undefined,
      deviceIdentity: () => ({ ...registration, deviceId: id }),
      authenticatedFetch: computer.transport.authenticatedFetch,
    };
    const [transport] = createStableTransports()([
      { registration, bridge: { connection: () => connection, getState: () => state }, state },
    ]);
    session = { hostId: "host" };
    await show({ transport, generateId: () => id });
    await tap("check");
    if (when === "before confirmation") session = { hostId: "host" };
    else {
      const save = store.save;
      vi.spyOn(store, "save").mockImplementationOnce(async (request) => {
        const result = await save(request);
        session = { hostId: "host" };
        return result;
      });
    }
    await tap("apply");
    expect(button("apply")).toBeNull();
    expect(computer.requests.some((r) => r.action === "start")).toBe(false);
    expect(await store.read("host")).toBeUndefined();
    await tap("retry");
    expect(button("check")).toBeTruthy();
    expect(computer.requests.at(-1)).toEqual({ action: "inspect" });
  },
);

it("allows a fresh check after rejecting a quarantined offer without starting it", async () => {
  await show({ generateId: () => id });
  await tap("check");
  computer.snapshot.quarantinedVersions.push("2.0.0");
  await tap("apply");
  expect(container.textContent).toContain("quarantined");
  expect(button("apply")).toBeNull();
  computer.replies.update = async () => Response.json({ ...offer, toVersion: "3.0.0" });
  await tap("check");
  expect(button("apply")?.textContent).toContain("3.0.0");
  expect(computer.requests.some((r) => r.action === "start")).toBe(false);
  expect(await store.read("host")).toBeUndefined();
});

it("fails closed on incompatible management versions and prevents disabled actions", async () => {
  computer.snapshot.capabilities.managementApiVersion = 2;
  computer.snapshot.capabilities.minManagementApiVersion = 2;
  await show();
  expect(container.textContent).toContain("Update this");
  computer.snapshot.capabilities.minManagementApiVersion = 1;
  computer.snapshot.capabilities.canSelfUpdate = false;
  computer.snapshot.capabilities.canChangePolicy = false;
  await show({ refreshKey: "new" });
  expect(button("apply")?.getAttribute("aria-disabled")).toBe("true");
  await tap("apply");
  expect(computer.requests.map((request) => request.action)).toEqual(["inspect", "inspect"]);
});

it("saves one exact target before sending, pauses in the background and confirms success on resume", async () => {
  const generateId = vi.fn(() => id);
  let savedAtStart;
  computer.replies.update = async (request) => {
    if (request.action === "prepare") return Response.json(offer);
    if (request.action === "start") savedAtStart = await store.read("host");
    return Response.json(running);
  };
  await show({ generateId });
  await tap("check");
  await tap("apply", 2);
  expect(savedAtStart).toMatchObject(record);
  expect(computer.requests.filter((r) => r.action === "start")).toEqual([
    {
      action: "start",
      requestId: id,
      expectedCurrentVersion: "1.0.0",
      targetVersion: "2.0.0",
      ring: "stable",
      drain: { kind: "wait", minutes: 10 },
    },
  ]);
  expect(button("apply")?.getAttribute("aria-disabled")).toBe("true");
  await act(async () => active("background"));
  const count = computer.requests.length;
  await tick(60000);
  expect(computer.requests).toHaveLength(count);
  computer.replies.update = async () => Response.json({ ...running, state: "updated" });
  await act(async () => active("active"));
  expect(await store.read("host")).toBeDefined();
  expect(container.textContent).not.toContain("Updated to");
  computer.snapshot.runningVersion = "2.0.0";
  await tick();
  expect(container.textContent).toContain("Updated to 2.0.0");
  expect(await store.read("host")).toBeUndefined();
  const final = computer.requests.length;
  await tick(60000);
  expect(computer.requests).toHaveLength(final);
});

it("keeps a lost start across reconnect, recognizes rollback and retries with a fresh check", async () => {
  computer.replies.update = async (request) => {
    if (request.action === "prepare") return Response.json(offer);
    throw new Error("timeout");
  };
  await show({ generateId: () => id });
  await tap("check");
  await tap("apply");
  expect(await store.read("host")).toMatchObject(record);
  await show({ connectionState: "connecting" });
  expect(container.textContent).toContain("2.0.0");
  computer.replies.update = async (request) =>
    Response.json({
      ...running,
      requestId: "requestId" in request ? request.requestId : id,
      state: request.action === "prepare" ? "update-available" : "rolled-back",
    });
  await show({ generateId: () => nextId });
  expect(container.textContent).toContain("Rolled back");
  await tap("check");
  expect(computer.requests.at(-1)).toMatchObject({ action: "prepare", requestId: nextId });
  expect(computer.requests.filter((r) => r.action === "start")).toHaveLength(1);
});

it("discards late results from the previous connection and stops observation on refusal", async () => {
  await store.save(record);
  const late = Promise.withResolvers<Response>();
  computer.replies.update = () => late.promise;
  await show();
  const replacement = host();
  replacement.replies.update = async () => new Response(null, { status: 403 });
  await show({ transport: replacement.transport });
  await act(async () => late.resolve(Response.json({ ...running, state: "rolled-back" })));
  expect(container.textContent).toContain("Full access");
  expect(container.textContent).not.toContain("Rolled back");
  expect(button("check")).toBeNull();
  await tick(60000);
  expect(replacement.requests.filter((r) => r.action === "status")).toHaveLength(1);
  expect(await store.read("host")).toEqual(record);
});

it("recovers the requested terminal result from history after the host has restarted again", async () => {
  await store.save(record);
  computer.replies.update = async () => Response.json(idle);
  computer.snapshot.history = [
    {
      ...running,
      ring: "stable",
      actorKind: "remote-device",
      outcome: "recovery-required",
      step: "roll-back",
      recordedAt: now,
    },
  ];
  await show();
  expect(container.textContent).toContain("Recovery required");
  expect(button("apply")?.getAttribute("aria-disabled")).toBe("true");
  expect(computer.requests.map((r) => r.action)).toContain("status");
});

it("does not replay an unknown start, and explicitly retries the same request only after a new status read", async () => {
  const saved = {
    ...record,
    fromVersion: "1.0.0",
    ring: "stable" as const,
    hostKeyFingerprint: "key",
  };
  await store.save(saved);
  computer.snapshot.status = offer;
  computer.replies.update = async (request) =>
    Response.json(request.action === "start" ? running : offer);
  await show();
  expect(button("apply")?.getAttribute("aria-disabled")).toBe("true");
  await tick(35000);
  expect(computer.requests.some((request) => request.action === "start")).toBe(false);
  expect(button("apply")?.textContent).toContain("Retry update");
  await tap("apply", 2);
  expect(computer.requests.slice(-2)).toMatchObject([
    { action: "status", requestId: id },
    { action: "start", requestId: id, targetVersion: "2.0.0" },
  ]);
  expect(await store.read("host")).toEqual(saved);
});

it("rejects the wrong fingerprint and ignores a terminal status for another request", async () => {
  await store.save({ ...record, hostKeyFingerprint: "key" });
  await show({ hostKeyFingerprint: "replacement" });
  expect(computer.transport.authenticatedFetch).not.toHaveBeenCalled();
  computer.replies.update = async () =>
    Response.json({ ...running, requestId: nextId, state: "failed" });
  await show();
  expect(container.textContent).toContain("does not match");
  expect(await store.read("host")).toBeDefined();
  expect(button("apply")?.getAttribute("aria-disabled")).toBe("true");
});

it("checks fresh permissions before a policy write and stops before a disabled host mutation", async () => {
  await show();
  computer.replies.device.state = "revoked";
  await act(async () =>
    container
      .querySelector<HTMLElement>('[data-testid="mobile-host-updates-mode-notify"]')
      ?.click(),
  );
  expect(computer.requests.map((request) => request.action)).toEqual(["inspect"]);
  expect(button("apply")).toBeNull();
});

it("reviews a mixed fleet, starts only prepared eligible computers and keeps results separate", async () => {
  const other = host("other");
  const restricted = host("restricted");
  const offline = host("offline");
  const pinned = host("pinned");
  pinned.snapshot.policy.mode = "pinned";
  restricted.replies.device.accessLevel = "read-only";
  const desktop = host("desktop");
  desktop.snapshot.capabilities.hostKind = "desktop";
  const computers = [computer, other, restricted, offline, pinned, desktop].map(
    ({ transport, replies }, index): HostUpdatesPanelProps => {
      const requestId = index === 0 ? id : nextId;
      let started = false;
      replies.update = async (request) => {
        if (request.action === "start") started = true;
        return Response.json({
          ...running,
          requestId,
          state: !started
            ? "update-available"
            : request.action === "start"
              ? "running"
              : index === 0
                ? "updated"
                : "failed",
        });
      };
      return {
        hostId: transport.hostId,
        hostLabel: transport.hostId,
        hostKeyFingerprint: "key",
        transport,
        connectionState: transport.hostId === "offline" ? "unavailable" : "ready",
        requestStore: store,
        generateId: () => requestId,
      };
    },
  );
  await act(async () =>
    root.render(createElement(ThemeProvider, null, createElement(HostFleetUpdates, { computers }))),
  );
  const press = (key: string) =>
    act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-fleet-' + key + '"]')?.click(),
    );
  await press("updates");
  expect(container.textContent).toContain("Full access");
  expect(container.textContent).toContain("Connect to this computer");
  expect(container.textContent).toContain("pinned");
  expect(container.textContent).toContain("Update on the desktop");
  await press("check");
  expect(container.textContent).toContain("Update 2 computers");
  expect(container.textContent).toContain("1.0.0 → 2.0.0 · 2 active · 1 pending approval");
  expect(
    container.querySelector('[data-testid="mobile-fleet-apply"]')?.getAttribute("aria-label"),
  ).toContain("Unfinished work may be interrupted");
  await press("apply");
  expect(await store.read("host")).toMatchObject({ requestId: id });
  expect(await store.read("other")).toMatchObject({ requestId: nextId });
  expect(restricted.requests).toEqual([]);
  expect(desktop.requests).toEqual([{ action: "inspect" }]);
  expect(offline.transport.authenticatedFetch).not.toHaveBeenCalled();
  expect(pinned.requests.map((request) => request.action)).toEqual(["inspect"]);
  computer.snapshot.runningVersion = "2.0.0";
  await tick();
  expect(container.textContent).toContain("Updated to 2.0.0");
  expect(container.textContent).toContain("Update failed");
  expect(container.querySelector('[aria-label^="other. Update failed"]')).toBeTruthy();
  expect(await store.read("host")).toBeUndefined();
  expect(announce).toHaveBeenCalledWith("host. Updated to 2.0.0.", { queue: true });
  expect(announce).toHaveBeenCalledWith(expect.stringContaining("other. Update failed"), {
    queue: true,
  });
  expect(await store.read("other")).toBeUndefined();
});

it("withdraws a prepared offer if its status is refused without a request id", async () => {
  computer.replies.update = async (request) =>
    Response.json(
      request.action === "prepare"
        ? { ...offer, state: "preparing" }
        : { ...idle, state: "refused", message: "Blocked." },
    );
  await show({ generateId: () => id });
  await tap("check");
  computer.snapshot.status = offer;
  await tick();
  expect(container.textContent).toContain("Blocked.");
  expect(button("apply")).toBeNull();
  expect(computer.requests.map((r) => r.action)).toEqual([
    "inspect",
    "inspect",
    "prepare",
    "inspect",
    "status",
  ]);
});

it("checks the saved request before stopping even when an unrelated check was refused", async () => {
  await store.save(record);
  computer.snapshot.status = { ...idle, state: "refused" };
  computer.replies.update = async () => Response.json(idle);
  await show();
  await tick(35000);
  computer.replies.update = async () => Response.json(running);
  await tap("stop");
  expect(computer.requests.at(-1)).toEqual({ action: "status", requestId: id });
  expect(await store.read("host")).toEqual(record);
  expect(container.textContent).toContain("Updating to 2.0.0");
  expect(button("stop")).toBeNull();
  await tick();
  expect(button("stop")).toBeNull();
  expect(container.textContent).toContain("Updating to 2.0.0");
  computer.snapshot.runningVersion = "2.0.0";
  computer.replies.update = async () => Response.json({ ...running, state: "updated" });
  await tick();
  expect(container.textContent).toContain("Updated to 2.0.0");
  expect(await store.read("host")).toBeUndefined();
});

it("lets fleet checks retry expired and unavailable sessions while leaving denied devices alone", async () => {
  const outage = host("outage");
  const denied = host("denied");
  const computers = [computer, outage, denied].map(
    ({ transport }, index): HostUpdatesPanelProps => {
      transport.authenticatedFetch.mockResolvedValueOnce(
        new Response(null, { status: [401, 503, 403][index] ?? 403 }),
      );
      return {
        hostId: transport.hostId,
        hostLabel: transport.hostId,
        hostKeyFingerprint: "key",
        connectionState: "ready",
        transport,
        requestStore: store,
      };
    },
  );
  await act(async () =>
    root.render(createElement(ThemeProvider, null, createElement(HostFleetUpdates, { computers }))),
  );
  for (const name of ["updates", "check"]) {
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-fleet-' + name + '"]')?.click(),
    );
  }
  expect(computer.requests).toEqual([{ action: "inspect" }]);
  expect(outage.requests).toEqual([{ action: "inspect" }]);
  expect(denied.transport.authenticatedFetch).toHaveBeenCalledOnce();
  expect(denied.requests).toEqual([]);
});

it("polls preparation without installing and refuses a changed offer before the start", async () => {
  computer.replies.update = async (request) =>
    Response.json({
      ...running,
      state: request.action === "prepare" ? "preparing" : "update-available",
    });
  await show({ generateId: () => id });
  await tap("check");
  await tick();
  expect(computer.requests.at(-1)).toEqual({ action: "status", requestId: id });
  expect(button("apply")?.getAttribute("aria-label")).toContain("2.0.0 on Studio");
  Object.assign(computer.snapshot.status, { ...offer, requestId: nextId, toVersion: "3.0.0" });
  await tap("apply");
  expect(container.textContent).toContain("offer changed");
  expect(await store.read("host")).toBeUndefined();
  expect(computer.requests.some((r) => r.action === "start")).toBe(false);
});

it("stops before an update when the phone cannot save the request", async () => {
  vi.spyOn(store, "save").mockRejectedValueOnce(new Error("storage unavailable"));
  await show({ generateId: () => id });
  await tap("check");
  await tap("apply");
  expect(computer.requests.some((r) => r.action === "start")).toBe(false);
  expect(button("retry")).toBeTruthy();
});

it("requires a new check and never starts a cached or older release", async () => {
  computer.snapshot.status = offer;
  await show({ generateId: () => id });
  await tap("apply");
  expect(computer.requests).toEqual([{ action: "inspect" }]);
  computer.replies.update = async () => Response.json({ ...offer, toVersion: "0.9.0" });
  await tap("check");
  expect(container.textContent).toContain("Only a newer release");
  await tap("apply");
  expect(computer.requests.some((request) => request.action === "start")).toBe(false);
});

it.each(["legacy", "superseded"])(
  "lets the person stop tracking an inconclusive %s record without replay",
  async (scenario) => {
    await store.save(record);
    if (scenario === "superseded") computer.snapshot.runningVersion = "3.0.0";
    computer.replies.update = async () =>
      Response.json(scenario === "legacy" ? idle : { ...running, state: "updated" });
    await show();
    await tick(35000);
    expect(container.textContent).not.toContain("Updated to");
    await tap("stop");
    expect(await store.read("host")).toBeUndefined();
    expect(computer.requests.every((r) => r.action === "inspect" || r.action === "status")).toBe(
      true,
    );
    expect(button("check")?.getAttribute("aria-disabled")).not.toBe("true");
  },
);

it("announces each distinct result with the computer name only once across polls", async () => {
  await store.save(record);
  await show();
  await tick(15000);
  expect(announce.mock.calls).toEqual([["Studio. Updating to 2.0.0…", { queue: true }]]);
  computer.replies.update = async () => Response.json({ ...running, state: "failed" });
  await tick();
  expect(announce).toHaveBeenCalledTimes(2);
  expect(announce).toHaveBeenLastCalledWith(expect.stringContaining("Studio. Update failed"), {
    queue: true,
  });
});

it("prepares a request on native runtimes without a global UUID generator", async () => {
  vi.stubGlobal("crypto", undefined);
  computer.replies.update = async (request) =>
    Response.json({ ...offer, requestId: "requestId" in request ? request.requestId : undefined });
  await show();
  await tap("check");
  expect(computer.requests.at(-1)).toMatchObject({
    action: "prepare",
    requestId: expect.any(String),
  });
  expect(button("apply")?.getAttribute("aria-disabled")).not.toBe("true");
});

it("changes supported channels only after checking that the option remains available", async () => {
  computer.snapshot.capabilities.supportedChannels = ["stable", "candidate"];
  await show({ generateId: () => id });
  await tap("check");
  const preview = () =>
    container.querySelector<HTMLElement>('[data-testid="mobile-host-updates-channel-preview"]');
  expect(preview()?.getAttribute("aria-label")).toContain("preview");
  expect(container.querySelector('[data-testid="mobile-host-updates-channel-nightly"]')).toBeNull();
  computer.snapshot.capabilities.supportedChannels = ["stable"];
  await act(async () => preview()?.click());
  expect(computer.requests.some((request) => request.action === "set-policy")).toBe(false);
  computer.snapshot.capabilities.supportedChannels = ["stable", "candidate"];
  await show({ refreshKey: "recheck" });
  computer.replies.update = async () =>
    Response.json({
      ...computer.snapshot,
      policy: { ...computer.snapshot.policy, ring: "candidate" },
    });
  await act(async () => preview()?.click());
  expect(computer.requests.at(-1)).toEqual({ action: "set-policy", policy: { ring: "candidate" } });
  expect(preview()?.getAttribute("aria-disabled")).toBe("true");
  expect(button("apply")?.getAttribute("aria-disabled")).toBe("true");
});

it("drops a prepared offer if Full access is revoked while the person reviews it", async () => {
  await show({ generateId: () => id });
  await tap("check");
  computer.replies.device.state = "revoked";
  await tap("apply", 2);
  expect(container.textContent).toContain("Full access");
  expect(computer.requests.map((request) => request.action)).toEqual([
    "inspect",
    "inspect",
    "prepare",
  ]);
  expect(await store.read("host")).toBeUndefined();
});

it("does not stop tracking when the update is found active on the last read", async () => {
  await store.save(record);
  computer.replies.update = async () => Response.json(idle);
  await show();
  await tick(35000);
  computer.replies.update = async () => Response.json(running);
  await tap("stop");
  expect(await store.read("host")).toEqual(record);
  expect(button("stop")).toBeNull();
  expect(computer.requests.at(-1)).toEqual({ action: "status", requestId: id });
  expect(container.textContent).toContain("Updating to 2.0.0");
});
