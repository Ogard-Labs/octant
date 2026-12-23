import { describe, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import {
  PrivateListenerLifecycleError,
  type PrivateListenerHostStatus,
  type PrivateListenerLifecycleController,
} from "./privateListenerLifecycleController";
import { createPrivateListenerAdministrationRouteHandler } from "./privateListenerAdministrationRoutes";
import type { PrivateListenerSettingPort } from "./privateListenerSetting";

const windowId = decodeWindowId("33333333-3333-4333-8333-333333333333");
const capability = "A".repeat(43);
const secret = "desktop-secret";

const CERT = "-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----";
const KEY = "-----BEGIN PRIVATE KEY-----\nDEF\n-----END PRIVATE KEY-----";

function readyStatus(): PrivateListenerHostStatus {
  return {
    enabled: true,
    state: "ready",
    hostname: "192.168.1.20",
    port: 9443,
    origin: "https://192.168.1.20:9443",
    exposureClass: "lan-private",
    certificateFingerprint: "a".repeat(64),
    certificateReady: true,
    certificateSource: "pasted",
    tlsPin: null,
  };
}

function disabledStatus(): PrivateListenerHostStatus {
  return {
    enabled: false,
    state: "disabled",
    hostname: null,
    port: null,
    origin: null,
    exposureClass: null,
    certificateFingerprint: null,
    certificateReady: false,
    certificateSource: null,
    tlsPin: null,
  };
}

function setup(
  overrides: Partial<PrivateListenerLifecycleController> = {},
  onTurnedOff?: () => void,
) {
  const authority = new WindowAuthorityStore();
  authority.register({ windowId, capability, now: Date.now() });
  const control: PrivateListenerLifecycleController = {
    status: vi.fn(() => disabledStatus()),
    refreshRoutes: vi.fn(async () => undefined),
    enable: vi.fn(async () => readyStatus()),
    resume: vi.fn(async () => readyStatus()),
    disable: vi.fn(async () => disabledStatus()),
    restart: vi.fn(async () => readyStatus()),
    transitionKey: vi.fn(async () => readyStatus()),
    setTailnetCertificate: vi.fn(async () => ({ status: "applied" as const })),
    tailnetCertificateName: vi.fn(() => undefined),
    ...overrides,
  };
  const setting = {
    load: vi.fn((): ReturnType<PrivateListenerSettingPort["load"]> => undefined),
    save: vi.fn(),
    clear: vi.fn(),
  } satisfies PrivateListenerSettingPort;
  return {
    control,
    setting,
    handle: createPrivateListenerAdministrationRouteHandler({
      desktopBridgeSecret: secret,
      windowAuthorityStore: authority,
      hostIdentityFingerprint: () => "b".repeat(64),
      control,
      setting,
      ...(onTurnedOff === undefined ? {} : { onTurnedOff }),
      now: () => Date.parse("2026-08-01T10:00:00.000Z"),
    }),
  };
}

function request(path: string, init: RequestInit = {}) {
  return new Request(`http://127.0.0.1${path}`, {
    ...init,
    headers: {
      "x-octant-desktop-secret": secret,
      "x-octant-window-capability": capability,
      ...init.headers,
    },
  });
}

function enableBody() {
  return JSON.stringify({
    hostname: "192.168.1.20",
    port: 9443,
    origin: "https://192.168.1.20:9443",
    certificatePem: CERT,
    privateKeyPem: KEY,
  });
}

describe("private listener administration routes", () => {
  it("requires the local bridge and owned window before preparing or activating a listener key", async () => {
    const { handle, control } = setup();
    const path = "/api/desktop/private-listener/key-transition";
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "prepare" }),
    };
    for (const denied of [
      new Request(`http://127.0.0.1${path}`, init),
      request(path, { ...init, headers: { ...init.headers, origin: "http://127.0.0.1" } }),
      request(path, {
        ...init,
        headers: { ...init.headers, "x-octant-window-capability": "wrong" },
      }),
    ])
      expect((await handle(denied))?.status).toBe(401);
    expect(control.transitionKey).not.toHaveBeenCalled();
    expect((await handle(request(path, init)))?.status).toBe(200);
    expect(control.transitionKey).toHaveBeenCalledWith({ action: "prepare" });
    const activate = {
      ...init,
      body: JSON.stringify({ action: "activate", newPin: "sha256-new" }),
    };
    expect((await handle(request(path, activate)))?.status).toBe(200);
    expect(control.transitionKey).toHaveBeenLastCalledWith({
      action: "activate",
      newPin: "sha256-new",
    });
    const invalid = {
      ...init,
      body: JSON.stringify({ action: "prepare", hostname: "another-host" }),
    };
    expect((await handle(request(path, invalid)))?.status).toBe(400);
  });
  it("directs earlier group members to pair directly after a listener key change", async () => {
    const { handle } = setup({
      transitionKey: async () => ({ status: "refused", code: "roster-transition-required" }),
    });
    const response = await handle(
      request("/api/desktop/private-listener/key-transition", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "activate", newPin: "sha256-new" }),
      }),
    );
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({
      errorCode: "roster-transition-required",
      message: expect.stringMatching(/pair.*directly/i),
    });
  });

  it("returns the authoritative persisted host-key fingerprint without exposing SQLite", async () => {
    const { handle, control } = setup();
    const response = await handle(
      request("/api/desktop/private-listener/host-identity-fingerprint"),
    );

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ fingerprint: "b".repeat(64) });
    expect(control.status).not.toHaveBeenCalled();
  });

  it("returns the authoritative status to the owned loopback window", async () => {
    const { handle, control } = setup({ status: vi.fn(() => readyStatus()) });
    const response = await handle(request("/api/desktop/private-listener/status"));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ status: readyStatus() });
    expect(control.status).toHaveBeenCalledOnce();
  });

  it("answers the status with the remembered endpoint an off status cannot name", async () => {
    const { handle, setting } = setup();
    setting.load.mockReturnValue({
      hostname: "100.64.0.7",
      port: 8455,
      origin: "https://100.64.0.7:8455",
      tls: "self-made",
    });
    const response = await handle(request("/api/desktop/private-listener/status"));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      status: disabledStatus(),
      saved: { hostname: "100.64.0.7", port: 8455 },
    });
  });

  it("enables the private listener from a validated config and never echoes the key", async () => {
    const { handle, control } = setup();
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: enableBody(),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toEqual({ status: readyStatus() });
    expect(JSON.stringify(body)).not.toContain("PRIVATE KEY");
    expect(control.enable).toHaveBeenCalledWith({
      hostname: "192.168.1.20",
      port: 9443,
      origin: "https://192.168.1.20:9443",
      tls: { cert: CERT, key: KEY },
    });
  });

  it("re-enables the remembered settings, certificate and all, on a saved request", async () => {
    const { handle, control, setting } = setup();
    const stored = {
      hostname: "100.64.0.7",
      port: 8455,
      origin: "https://100.64.0.7:8455",
      tls: { cert: CERT, key: KEY },
    };
    setting.load.mockReturnValue(stored);
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ saved: true }),
      }),
    );
    expect(response?.status).toBe(200);
    expect(control.enable).toHaveBeenCalledWith(stored);
    const body = await response?.json();
    expect(JSON.stringify(body)).not.toContain("PRIVATE KEY");
  });

  it("refuses a saved enable when the host remembers no settings", async () => {
    const { handle, control, setting } = setup();
    setting.load.mockReturnValue(undefined);
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ saved: true }),
      }),
    );
    expect(response?.status).toBe(400);
    expect(control.enable).not.toHaveBeenCalled();
  });

  it("asks the host for its own certificate when neither PEM is sent and remembers no key", async () => {
    const { handle, control, setting } = setup();
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostname: "100.64.0.7",
          port: 8443,
          origin: "https://100.64.0.7:8443",
        }),
      }),
    );
    expect(response?.status).toBe(200);
    const selfMade = {
      hostname: "100.64.0.7",
      port: 8443,
      origin: "https://100.64.0.7:8443",
      tls: "self-made",
    };
    expect(control.enable).toHaveBeenCalledWith(selfMade);
    expect(setting.save).toHaveBeenCalledWith(selfMade);
  });

  it("refuses an enable that sends only one of the certificate and key", async () => {
    const { handle, control } = setup();
    for (const pem of [{ certificatePem: CERT }, { privateKeyPem: KEY }]) {
      const response = await handle(
        request("/api/desktop/private-listener/enable", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostname: "100.64.0.7",
            port: 8443,
            origin: "https://100.64.0.7:8443",
            ...pem,
          }),
        }),
      );
      expect(response?.status).toBe(400);
    }
    expect(control.enable).not.toHaveBeenCalled();
  });

  it("says plainly that a key other users can read was not used", async () => {
    const { handle } = setup({
      enable: vi.fn(async () => {
        throw new PrivateListenerLifecycleError("tls-key-exposed");
      }),
    });
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostname: "100.64.0.7",
          port: 8443,
          origin: "https://100.64.0.7:8443",
        }),
      }),
    );
    expect(response?.status).toBe(503);
    expect(await response?.json()).toEqual({
      category: "unavailable",
      errorCode: "tls-key-exposed",
      message:
        "The listener's certificate key can be read by other users on this computer, so Octant won't use it.",
    });
  });

  it("restarts and disables the private listener", async () => {
    const { handle, control } = setup();
    const restart = await handle(
      request("/api/desktop/private-listener/restart", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: enableBody(),
      }),
    );
    expect(restart?.status).toBe(200);
    expect(control.restart).toHaveBeenCalledOnce();

    const disable = await handle(
      request("/api/desktop/private-listener/disable", { method: "POST" }),
    );
    expect(disable?.status).toBe(200);
    expect(await disable?.json()).toEqual({ status: disabledStatus() });
    expect(control.disable).toHaveBeenCalledOnce();
  });

  it("turning the listener off tells agent access, even when the stop fails, and restarting does not", async () => {
    const turnedOff = vi.fn();
    const { handle } = setup({}, turnedOff);
    await handle(
      request("/api/desktop/private-listener/restart", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: enableBody(),
      }),
    );
    expect(turnedOff).not.toHaveBeenCalled();
    await handle(request("/api/desktop/private-listener/disable", { method: "POST" }));
    expect(turnedOff).toHaveBeenCalledOnce();

    const failing = vi.fn();
    const { handle: failingHandle } = setup(
      {
        disable: vi.fn(async () => {
          throw new PrivateListenerLifecycleError("shutdown-failed");
        }),
      },
      failing,
    );
    await failingHandle(request("/api/desktop/private-listener/disable", { method: "POST" }));
    expect(failing).toHaveBeenCalledOnce();
  });

  it("remembers the enabled listener so it comes back after a restart", async () => {
    const { handle, setting } = setup();
    for (const path of ["enable", "restart"]) {
      const response = await handle(
        request(`/api/desktop/private-listener/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: enableBody(),
        }),
      );
      expect(response?.status).toBe(200);
    }
    expect(setting.save).toHaveBeenCalledTimes(2);
    expect(setting.save).toHaveBeenLastCalledWith({
      hostname: "192.168.1.20",
      port: 9443,
      origin: "https://192.168.1.20:9443",
      tls: { cert: CERT, key: KEY },
    });
    expect(setting.clear).not.toHaveBeenCalled();
  });

  it("forgets the remembered listener only when it is disabled", async () => {
    const { handle, setting } = setup();
    await handle(request("/api/desktop/private-listener/status"));
    expect(setting.clear).not.toHaveBeenCalled();
    const response = await handle(
      request("/api/desktop/private-listener/disable", { method: "POST" }),
    );
    expect(response?.status).toBe(200);
    expect(setting.clear).toHaveBeenCalledOnce();
    expect(setting.save).not.toHaveBeenCalled();
  });

  it("keeps the remembered listener when an enable or disable fails", async () => {
    const { handle, setting } = setup({
      enable: vi.fn(async () => {
        throw new PrivateListenerLifecycleError("occupied-port");
      }),
      disable: vi.fn(async () => {
        throw new PrivateListenerLifecycleError("shutdown-failed");
      }),
    });
    await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: enableBody(),
      }),
    );
    await handle(request("/api/desktop/private-listener/disable", { method: "POST" }));
    expect(setting.save).not.toHaveBeenCalled();
    expect(setting.clear).not.toHaveBeenCalled();
  });

  it("says so and forgets the old listener when the new one cannot be remembered", async () => {
    const { handle, setting } = setup();
    setting.save.mockImplementation(() => {
      throw new Error("ENOSPC");
    });
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: enableBody(),
      }),
    );
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ category: "unavailable" });
    // The previously remembered address must not come back after a restart.
    expect(setting.clear).toHaveBeenCalledOnce();
  });

  it("maps a listener lifecycle failure to a typed retryable error", async () => {
    const { handle } = setup({
      enable: vi.fn(async () => {
        throw new PrivateListenerLifecycleError("occupied-port");
      }),
    });
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: enableBody(),
      }),
    );
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({
      category: "unavailable",
      errorCode: "occupied-port",
    });
  });

  it("maps an invalid bind failure to a 400", async () => {
    const { handle } = setup({
      enable: vi.fn(async () => {
        throw new PrivateListenerLifecycleError("invalid-bind");
      }),
    });
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: enableBody(),
      }),
    );
    expect(response?.status).toBe(400);
    expect(await response?.json()).toMatchObject({ errorCode: "invalid-bind" });
  });

  it("rejects a request that carries an Origin header", async () => {
    const { handle, control } = setup();
    const response = await handle(
      request("/api/desktop/private-listener/status", { headers: { origin: "https://evil.test" } }),
    );
    expect(response?.status).toBe(401);
    expect(control.status).not.toHaveBeenCalled();
  });

  it("rejects a mismatched desktop bridge secret", async () => {
    const { handle, control } = setup();
    const response = await handle(
      new Request("http://127.0.0.1/api/desktop/private-listener/status", {
        headers: {
          "x-octant-desktop-secret": "wrong",
          "x-octant-window-capability": capability,
        },
      }),
    );
    expect(response?.status).toBe(401);
    expect(control.status).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated window capability", async () => {
    const { handle } = setup();
    const response = await handle(
      new Request("http://127.0.0.1/api/desktop/private-listener/status", {
        headers: {
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": "B".repeat(43),
        },
      }),
    );
    expect(response?.status).toBe(401);
  });

  it("rejects a non-loopback hostname", async () => {
    const { handle, control } = setup();
    const response = await handle(
      new Request("http://192.168.1.50/api/desktop/private-listener/status", {
        headers: {
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
      }),
    );
    expect(response?.status).toBe(401);
    expect(control.status).not.toHaveBeenCalled();
  });

  it("reports unavailable when the controller is not composed", async () => {
    const authority = new WindowAuthorityStore();
    authority.register({ windowId, capability, now: Date.now() });
    const handle = createPrivateListenerAdministrationRouteHandler({
      desktopBridgeSecret: secret,
      windowAuthorityStore: authority,
      control: () => undefined,
    });
    const response = await handle(request("/api/desktop/private-listener/status"));
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ category: "unavailable" });
  });

  it("rejects a malformed enable body", async () => {
    const { handle } = setup();
    const response = await handle(
      request("/api/desktop/private-listener/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hostname: "192.168.1.20", port: 9443 }),
      }),
    );
    expect(response?.status).toBe(400);
  });

  it("ignores unrelated paths", async () => {
    const { handle } = setup();
    expect(await handle(request("/api/desktop/remote/devices"))).toBeUndefined();
  });
});
