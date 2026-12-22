import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateListenerAddresses, type PrivateListenerAddress } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrivateListenerConfig } from "../privateListener";
import type { RemoteGatewayConfig } from "./remoteGateway";
import {
  createSelfMadeListenerCertificateStore,
  listenerTlsPin,
  SELF_MADE_LISTENER_KEY_FILE,
} from "./selfMadeListenerCertificate";
import {
  createPrivateListenerLifecycleController,
  privateListenerCertificateFingerprint,
  PrivateListenerLifecycleError,
  type PrivateListenerGatewayLifecycle,
} from "./privateListenerLifecycleController";

// A throwaway self-signed P-256 certificate, and a reissue of it for the same
// key under another name and serial. Only public material.
const CERT =
  "-----BEGIN CERTIFICATE-----\n" +
  "MIIBhDCCASugAwIBAgIUApBnaMxwXDjiJEFcUZmT1vEoiMUwCgYIKoZIzj0EAwIw\n" +
  "HzEdMBsGA1UEAwwUb2N0YW50LWxpc3RlbmVyLXRlc3QwIBcNMjYxMDE0MTU1MTQ4\n" +
  "WhgPMjEyNjA5MjAxNTUxNDhaMB8xHTAbBgNVBAMMFG9jdGFudC1saXN0ZW5lci10\n" +
  "ZXN0MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEjloqBB63xDIGRaEK1yipFl6l\n" +
  "oQCHcfTcNKtC/iJfvwcpghCu4QKWU7EbfC1eRuBlBK5FCAheLeG1dqn6VuWPvKND\n" +
  "MEEwHQYDVR0OBBYEFE5WdXRaXovmWB1O7JqcOePoJ+aQMA8GA1UdEwEB/wQFMAMB\n" +
  "Af8wDwYDVR0RBAgwBocEwKgBFDAKBggqhkjOPQQDAgNHADBEAiAVIfW93+rk2+cA\n" +
  "M3OQW5UyQ3pILnqTGkNUm4UGmbK0wgIgVK1hchGz7t4LkDk/lm/+Lp8VPzDEVe2m\n" +
  "k5kjFUP/KM0=\n" +
  "-----END CERTIFICATE-----";
const CERT_REISSUED_FOR_SAME_KEY =
  "-----BEGIN CERTIFICATE-----\n" +
  "MIIBhDCCASqgAwIBAgIUOmo+N8ZSGWod1GJxKSm4D1zoFRYwCgYIKoZIzj0EAwIw\n" +
  "JzElMCMGA1UEAwwcb2N0YW50LWxpc3RlbmVyLXRlc3QtcmVuZXdlZDAgFw0yNjEw\n" +
  "MTQxNTUxNTRaGA8yMTI2MDkyMDE1NTE1NFowJzElMCMGA1UEAwwcb2N0YW50LWxp\n" +
  "c3RlbmVyLXRlc3QtcmVuZXdlZDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABI5a\n" +
  "KgQet8QyBkWhCtcoqRZepaEAh3H03DSrQv4iX78HKYIQruECllOxG3wtXkbgZQSu\n" +
  "RQgIXi3htXap+lblj7yjMjAwMB0GA1UdDgQWBBROVnV0Wl6L5lgdTuyanDnj6Cfm\n" +
  "kDAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0gAMEUCIQDE1dGsTkaqXjXb\n" +
  "D8ni+x6cYyvvOicS2pMu0/66ywPgfQIgasWRq8iXCO2/ls89WvT+BAPVZczAGCXp\n" +
  "lj4Pp8sZ9Oc=\n" +
  "-----END CERTIFICATE-----";
const CERT_KEY_FINGERPRINT = "6439998429a39fc7b86f685ca4aac1beaf22985b03fecbe183e99beadef5d2ce";
const KEY = "-----BEGIN PRIVATE KEY-----\nDEF\n-----END PRIVATE KEY-----";

function lanConfig(overrides: Partial<PrivateListenerConfig> = {}): PrivateListenerConfig {
  return {
    hostname: "192.168.1.20",
    port: 9443,
    origin: "https://192.168.1.20:9443",
    tls: { cert: CERT, key: KEY },
    ...overrides,
  };
}

/**
 * A deterministic gateway lifecycle fake. It records every lifecycle call and
 * projects facts from the last config it was constructed/restarted with.
 */
function fakeGateway(overrides: Partial<PrivateListenerGatewayLifecycle> = {}) {
  let facts = { state: "disabled" as const, origin: "https://192.168.1.20:9443" };
  const calls: string[] = [];
  const gateway: PrivateListenerGatewayLifecycle = {
    facts: () => facts,
    start: vi.fn(async () => {
      calls.push("start");
      facts = { ...facts, state: "ready" as never };
    }),
    stop: vi.fn(async () => {
      calls.push("stop");
      facts = { ...facts, state: "disabled" as never };
    }),
    restart: vi.fn(async (config) => {
      calls.push(`restart:${config.listener.hostname}`);
      facts = {
        state: "ready" as never,
        origin: config.listener.origin ?? `https://${config.listener.hostname}`,
      };
    }),
    ...overrides,
  };
  return { gateway, calls, setFacts: (next: typeof facts) => (facts = next) };
}

describe("private listener lifecycle controller", () => {
  it("starts disabled with no endpoint facts and no secrets", () => {
    const controller = createPrivateListenerLifecycleController({
      createGateway: () => fakeGateway().gateway,
    });
    const status = controller.status();
    expect(status).toEqual({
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
    });
    expect(JSON.stringify(status)).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(status)).not.toContain("BEGIN CERTIFICATE");
  });

  it("enables the real gateway and projects authoritative status only", async () => {
    const { gateway, calls } = fakeGateway();
    const createGateway = vi.fn(() => gateway);
    const controller = createPrivateListenerLifecycleController({ createGateway });

    const status = await controller.enable(lanConfig());
    expect(createGateway).toHaveBeenCalledWith({ listener: lanConfig() });
    expect(calls).toEqual(["start"]);
    expect(status).toEqual({
      enabled: true,
      state: "ready",
      hostname: "192.168.1.20",
      port: 9443,
      origin: "https://192.168.1.20:9443",
      exposureClass: "lan-private",
      certificateFingerprint: CERT_KEY_FINGERPRINT,
      certificateReady: true,
      certificateSource: "pasted",
      tlsPin: null,
      addresses: [
        {
          address: "192.168.1.20",
          origin: "https://192.168.1.20:9443",
          addressClass: "lan-private",
          primary: true,
          serving: "served",
        },
      ],
    });
    expect(JSON.stringify(status)).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(status)).not.toContain(KEY);
  });

  it("classifies a Tailscale bind and derives its exposure class", async () => {
    const { gateway } = fakeGateway({
      restart: vi.fn(),
      start: vi.fn(async () => undefined),
      facts: () => ({ state: "ready", origin: "https://100.64.1.2:9443" }),
    });
    const controller = createPrivateListenerLifecycleController({
      createGateway: () => gateway,
    });
    const status = await controller.enable(
      lanConfig({ hostname: "100.64.1.2", origin: "https://100.64.1.2:9443" }),
    );
    expect(status.exposureClass).toBe("tailscale");
  });

  it("fails closed and stays disabled when gateway construction rejects TLS", async () => {
    const createGateway = vi.fn(() => {
      throw Object.assign(new Error("bad tls path=/tmp/secret"), { code: "invalid-tls" });
    });
    const controller = createPrivateListenerLifecycleController({ createGateway });

    await expect(controller.enable(lanConfig())).rejects.toMatchObject({ code: "invalid-tls" });
    const status = controller.status();
    expect(status).toMatchObject({ enabled: false, state: "failed", errorCode: "invalid-tls" });
    expect(status.hostname).toBeNull();
    expect(JSON.stringify(status)).not.toContain("secret");
  });

  it("maps an occupied port on start to a bounded retryable failure", async () => {
    const start = vi.fn(async () => {
      throw Object.assign(new Error("EADDRINUSE /private/path"), { code: "occupied-port" });
    });
    const createGateway = vi.fn(() => fakeGateway({ start }).gateway);
    const controller = createPrivateListenerLifecycleController({ createGateway });

    await expect(controller.enable(lanConfig())).rejects.toBeInstanceOf(
      PrivateListenerLifecycleError,
    );
    expect(controller.status()).toMatchObject({ state: "failed", errorCode: "occupied-port" });
    // A retry re-creates a fresh gateway generation (the failed one was dropped).
    const okGateway = fakeGateway();
    createGateway.mockReturnValueOnce(okGateway.gateway);
    const status = await controller.enable(lanConfig());
    expect(status.state).toBe("ready");
    expect(createGateway).toHaveBeenCalledTimes(2);
  });

  it("maps an unavailable interface on start to interface-unavailable", async () => {
    const start = vi.fn(async () => {
      throw Object.assign(new Error("EADDRNOTAVAIL"), { code: "interface-unavailable" });
    });
    const controller = createPrivateListenerLifecycleController({
      createGateway: () => fakeGateway({ start }).gateway,
    });
    await expect(controller.enable(lanConfig())).rejects.toMatchObject({
      code: "interface-unavailable",
    });
    expect(controller.status()).toMatchObject({
      state: "failed",
      errorCode: "interface-unavailable",
    });
  });

  it("restarts an enabled listener onto a new interface without recreating the gateway", async () => {
    const { gateway, calls } = fakeGateway();
    const createGateway = vi.fn(() => gateway);
    const controller = createPrivateListenerLifecycleController({ createGateway });

    await controller.enable(
      lanConfig({ hostname: "100.100.10.2", origin: "https://100.100.10.2:9443" }),
    );
    const status = await controller.restart(
      lanConfig({ hostname: "100.100.10.3", origin: "https://100.100.10.3:9443" }),
    );
    expect(createGateway).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["start", "restart:100.100.10.3"]);
    expect(status).toMatchObject({
      state: "ready",
      hostname: "100.100.10.3",
      origin: "https://100.100.10.3:9443",
      exposureClass: "tailscale",
    });
  });

  it("projects interface loss as a failed status when a restart rejects", async () => {
    const restart = vi.fn(async () => {
      throw Object.assign(new Error("EADDRNOTAVAIL"), { code: "interface-unavailable" });
    });
    const { gateway } = fakeGateway({ restart });
    const controller = createPrivateListenerLifecycleController({
      createGateway: () => gateway,
    });
    await controller.enable(lanConfig());
    await expect(controller.restart(lanConfig({ hostname: "192.168.1.30" }))).rejects.toMatchObject(
      { code: "interface-unavailable" },
    );
    expect(controller.status()).toMatchObject({
      state: "failed",
      errorCode: "interface-unavailable",
    });
  });

  it("retains the gateway handle when a restart shutdown fails so a later disable can unbind", async () => {
    const restart = vi
      .fn<(config: { readonly listener: PrivateListenerConfig }) => Promise<void>>()
      .mockRejectedValueOnce(
        Object.assign(new Error("shutdown failed during restart"), { code: "shutdown-failed" }),
      );
    const stop = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const { gateway } = fakeGateway({ restart, stop });
    const createGateway = vi.fn(() => gateway);
    const controller = createPrivateListenerLifecycleController({ createGateway });

    await controller.enable(lanConfig());
    await expect(controller.restart(lanConfig({ hostname: "192.168.1.30" }))).rejects.toMatchObject(
      { code: "shutdown-failed" },
    );
    expect(controller.status()).toMatchObject({ state: "failed", errorCode: "shutdown-failed" });

    // The retained handle must still be reachable: disable finishes the unbind
    // against the same gateway rather than reporting disabled without stop().
    const status = await controller.disable();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(createGateway).toHaveBeenCalledTimes(1);
    expect(status.state).toBe("disabled");
  });

  it("serializes concurrent enable calls so only one gateway generation starts", async () => {
    let releaseStart: (() => void) | undefined;
    const calls: string[] = [];
    const gateway: PrivateListenerGatewayLifecycle = {
      facts: () => ({ state: "ready", origin: "https://192.168.1.20:9443" }),
      start: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            calls.push("start");
            releaseStart = resolve;
          }),
      ),
      stop: vi.fn(async () => {
        calls.push("stop");
      }),
      restart: vi.fn(async () => {
        calls.push("restart");
      }),
    };
    const createGateway = vi.fn(() => gateway);
    const controller = createPrivateListenerLifecycleController({ createGateway });

    const first = controller.enable(lanConfig());
    const second = controller.enable(
      lanConfig({ hostname: "192.168.1.30", origin: "https://192.168.1.30:9443" }),
    );
    // Let the first mutation reach its blocking start() before releasing it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(createGateway).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["start"]);
    releaseStart?.();
    await Promise.all([first, second]);

    // The second enable ran only after the first committed, observed the owned
    // gateway, and restarted it — no orphaned second generation was created.
    expect(createGateway).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["start", "restart"]);
  });

  it("serializes a disable issued while an enable is still in flight", async () => {
    let releaseStart: (() => void) | undefined;
    const calls: string[] = [];
    const gateway: PrivateListenerGatewayLifecycle = {
      facts: () => ({ state: "ready", origin: "https://192.168.1.20:9443" }),
      start: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            calls.push("start");
            releaseStart = resolve;
          }),
      ),
      stop: vi.fn(async () => {
        calls.push("stop");
      }),
      restart: vi.fn(async () => {
        calls.push("restart");
      }),
    };
    const controller = createPrivateListenerLifecycleController({
      createGateway: () => gateway,
    });

    const enabling = controller.enable(lanConfig());
    const disabling = controller.disable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Disable must not run until enable commits; the listener is still starting.
    expect(calls).toEqual(["start"]);
    releaseStart?.();
    const [, disabledStatus] = await Promise.all([enabling, disabling]);

    expect(calls).toEqual(["start", "stop"]);
    expect(disabledStatus.state).toBe("disabled");
  });

  it("disables an enabled listener and clears endpoint facts", async () => {
    const { gateway, calls } = fakeGateway();
    const controller = createPrivateListenerLifecycleController({
      createGateway: () => gateway,
    });
    await controller.enable(lanConfig());
    const status = await controller.disable();
    expect(calls).toEqual(["start", "stop"]);
    expect(status).toEqual({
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
    });
  });

  it("retains the gateway on a failed shutdown so a later disable can retry", async () => {
    const stop = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(
        Object.assign(new Error("shutdown failed"), { code: "shutdown-failed" }),
      )
      .mockResolvedValueOnce(undefined);
    const { gateway } = fakeGateway({ stop });
    const createGateway = vi.fn(() => gateway);
    const controller = createPrivateListenerLifecycleController({ createGateway });

    await controller.enable(lanConfig());
    await expect(controller.disable()).rejects.toMatchObject({ code: "shutdown-failed" });
    expect(controller.status()).toMatchObject({ state: "failed", errorCode: "shutdown-failed" });
    // Retry the disable — the retained gateway handle is reused, not recreated.
    const status = await controller.disable();
    expect(stop).toHaveBeenCalledTimes(2);
    expect(createGateway).toHaveBeenCalledTimes(1);
    expect(status.state).toBe("disabled");
  });

  it("classifies a cancelled start as a bounded failure", async () => {
    const start = vi.fn(async () => {
      throw Object.assign(new Error("cancelled"), { code: "cancelled" });
    });
    const controller = createPrivateListenerLifecycleController({
      createGateway: () => fakeGateway({ start }).gateway,
    });
    await expect(controller.enable(lanConfig())).rejects.toMatchObject({ code: "cancelled" });
    expect(controller.status()).toMatchObject({ state: "failed", errorCode: "cancelled" });
  });

  it("treats disable on an already-disabled controller as a no-op", async () => {
    const createGateway = vi.fn(() => fakeGateway().gateway);
    const controller = createPrivateListenerLifecycleController({ createGateway });
    const status = await controller.disable();
    expect(status.state).toBe("disabled");
    expect(createGateway).not.toHaveBeenCalled();
  });

  it("fingerprints the certificate's public key, so a reissue for the same key keeps it", () => {
    const spki = new X509Certificate(CERT).publicKey.export({ format: "der", type: "spki" });
    expect(privateListenerCertificateFingerprint(CERT)).toBe(
      createHash("sha256").update(spki).digest("hex"),
    );
    expect(privateListenerCertificateFingerprint(CERT)).toBe(CERT_KEY_FINGERPRINT);
    expect(privateListenerCertificateFingerprint(CERT_REISSUED_FOR_SAME_KEY)).toBe(
      CERT_KEY_FINGERPRINT,
    );
  });

  it("refuses a certificate it cannot read as invalid TLS", () => {
    expect(() =>
      privateListenerCertificateFingerprint(
        "-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----",
      ),
    ).toThrow(PrivateListenerLifecycleError);
  });
});

describe("private listener lifecycle controller with a self-made certificate", () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  function setup(allowKeyActivation?: () => boolean) {
    const directory = mkdtempSync(join(tmpdir(), "octant-listener-self-made-"));
    directories.push(directory);
    const served: RemoteGatewayConfig[] = [];
    const { gateway } = fakeGateway({
      facts: () => ({ state: "ready", origin: "https://100.64.0.7:8443" }),
      restart: vi.fn(async (config: RemoteGatewayConfig) => {
        served.push(config);
      }),
    });
    const controller = createPrivateListenerLifecycleController({
      createGateway: (config) => {
        served.push(config);
        return gateway;
      },
      selfMadeCertificate: createSelfMadeListenerCertificateStore({ dataDirectory: directory }),
      hostId: () => "11111111-1111-4111-8111-111111111111",
      ...(allowKeyActivation === undefined ? {} : { allowKeyActivation }),
    });
    return { directory, served, controller, gateway };
  }

  const SELF_MADE = {
    hostname: "100.64.0.7",
    port: 8443,
    origin: "https://100.64.0.7:8443",
    tls: "self-made",
  } as const;

  it("advertises preparation without restarting and activates only the exact displayed new key", async () => {
    const { served, controller } = setup();
    const before = await controller.enable(SELF_MADE);
    const prepared = await controller.transitionKey({ action: "prepare" });
    if ("status" in prepared) throw new Error("unexpected refusal");
    const transition = prepared.keyTransition;
    if (transition === undefined) throw new Error("expected visible transition");
    expect(prepared.tlsPin).toBe(before.tlsPin);
    expect(transition.oldPin).toBe(before.tlsPin);
    expect(served).toHaveLength(1);
    await expect(
      controller.transitionKey({ action: "activate", newPin: transition.oldPin }),
    ).rejects.toMatchObject({ code: "invalid-tls" });
    expect(served).toHaveLength(1);
    const activated = await controller.transitionKey({
      action: "activate",
      newPin: transition.newPin,
    });
    if ("status" in activated) throw new Error("unexpected refusal");
    expect(activated.tlsPin).toBe(transition.newPin);
    expect(served).toHaveLength(2);
    expect(listenerTlsPin(String(served[1]?.listener.tls.cert))).toBe(transition.newPin);
    expect(JSON.stringify(activated)).not.toContain("PRIVATE KEY");
    await expect(controller.transitionKey({ action: "cancel" })).rejects.toMatchObject({
      code: "invalid-tls",
    });
  });

  it("withdraws preparation while retaining the old key and refuses pasted or disabled listeners", async () => {
    const { controller } = setup();
    await expect(controller.transitionKey({ action: "prepare" })).rejects.toMatchObject({
      code: "invalid-tls",
    });
    const before = await controller.enable(SELF_MADE);
    await controller.transitionKey({ action: "prepare" });
    const cancelled = await controller.transitionKey({ action: "cancel" });
    if ("status" in cancelled) throw new Error("unexpected refusal");
    expect(cancelled.tlsPin).toBe(before.tlsPin);
    expect(cancelled.keyTransition).toBeUndefined();
    await controller.restart(lanConfig());
    await expect(controller.transitionKey({ action: "prepare" })).rejects.toMatchObject({
      code: "invalid-tls",
    });
  });

  it("does not activate over a hub roster pin and rechecks membership immediately before changing the key", async () => {
    let permitted = true;
    const { controller, served } = setup(() => permitted);
    const before = await controller.enable(SELF_MADE);
    const prepared = await controller.transitionKey({ action: "prepare" });
    if ("status" in prepared || prepared.keyTransition === undefined)
      throw new Error("expected preparation");
    permitted = false;
    expect(
      await controller.transitionKey({ action: "activate", newPin: prepared.keyTransition.newPin }),
    ).toEqual({ status: "refused", code: "roster-transition-required" });
    expect(controller.status().tlsPin).toBe(before.tlsPin);
    expect(served).toHaveLength(1);
    permitted = true;
    const activated = await controller.transitionKey({
      action: "activate",
      newPin: prepared.keyTransition.newPin,
    });
    if ("status" in activated) throw new Error("unexpected refusal");
    expect(activated.tlsPin).toBe(prepared.keyTransition.newPin);
  });

  it("serves the key the status pins and keeps that pin across a restart", async () => {
    const { served, controller } = setup();
    const status = await controller.enable(SELF_MADE);
    const first = served[0]?.listener.tls;
    if (first === undefined) throw new Error("the gateway was not given a certificate");
    expect(status).toMatchObject({
      state: "ready",
      certificateSource: "self-made",
      tlsPin: listenerTlsPin(String(first.cert)),
    });
    expect(status.tlsPin).toMatch(/^sha256-[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(status)).not.toContain(String(first.key));

    const restarted = await controller.restart(SELF_MADE);
    expect(restarted.tlsPin).toBe(status.tlsPin);
    expect(served[1]?.listener.tls).toEqual(first);
  });

  it("serves a pasted certificate exactly as given and leaves the self-made key unused", async () => {
    const { directory, served, controller } = setup();
    await controller.enable(SELF_MADE);
    const selfMadeKey = String(served[0]?.listener.tls.key);
    const status = await controller.restart(lanConfig());
    expect(served[1]).toEqual({ listener: lanConfig() });
    expect(status).toMatchObject({ certificateSource: "pasted", tlsPin: null });
    expect(existsSync(join(directory, "remote", SELF_MADE_LISTENER_KEY_FILE))).toBe(true);

    // Back to self-made: the key kept on disk brings the same pin back.
    await controller.restart(SELF_MADE);
    expect(String(served[2]?.listener.tls.key)).toBe(selfMadeKey);
  });

  it("never makes a key for a pasted certificate", async () => {
    const { directory, controller } = setup();
    await controller.enable(lanConfig());
    expect(existsSync(join(directory, "remote"))).toBe(false);
  });

  it("serves nothing and reports why when the key is refused", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-listener-self-made-"));
    directories.push(directory);
    const { gateway, calls } = fakeGateway();
    const createGateway = vi.fn(() => gateway);
    const refusing = {
      ...createSelfMadeListenerCertificateStore({ dataDirectory: directory }),
      ensure: () => ({ status: "refused", code: "tls-key-exposed" }) as const,
      ensureRoute: () => ({ status: "refused", code: "tls-key-exposed" }) as const,
    };
    const controller = createPrivateListenerLifecycleController({
      createGateway,
      selfMadeCertificate: refusing,
    });
    await expect(controller.enable(SELF_MADE)).rejects.toMatchObject({ code: "tls-key-exposed" });
    expect(createGateway).not.toHaveBeenCalled();
    expect(controller.status()).toMatchObject({
      state: "failed",
      errorCode: "tls-key-exposed",
      tlsPin: null,
    });

    // A running listener asked to move onto a refused key is stopped, not left serving.
    const running = createPrivateListenerLifecycleController({
      createGateway: () => gateway,
      selfMadeCertificate: refusing,
    });
    await running.enable(lanConfig());
    await expect(running.restart(SELF_MADE)).rejects.toMatchObject({ code: "tls-key-exposed" });
    expect(calls).toEqual(["start", "stop"]);
    expect(running.status()).toMatchObject({ state: "failed", errorCode: "tls-key-exposed" });
  });

  it("refuses a public, unspecified, or malformed address before any key or certificate is made", async () => {
    const { directory, controller } = setup();
    for (const hostname of ["8.8.8.8", "0.0.0.0", "fe80::1%en0", "a\u0000b"]) {
      await expect(
        controller.enable({ ...SELF_MADE, hostname, origin: `https://${hostname}:8443` }),
      ).rejects.toMatchObject({ code: "invalid-bind" });
    }
    await expect(
      controller.enable({ ...SELF_MADE, origin: "https://100.64.0.8:8443" }),
    ).rejects.toMatchObject({ code: "invalid-origin" });
    expect(existsSync(join(directory, "remote"))).toBe(false);
  });

  it("refuses a self-made listener when the host has no certificate store", async () => {
    const controller = createPrivateListenerLifecycleController({
      createGateway: () => fakeGateway().gateway,
    });
    await expect(controller.enable(SELF_MADE)).rejects.toMatchObject({ code: "invalid-tls" });
  });
});

describe("private listener lifecycle controller with a tailnet certificate", () => {
  const NAME = "mini.tail1234.ts.net";
  const OTHER_NAME = "other.tail1234.ts.net";
  const SELF_MADE_TAILNET = {
    hostname: NAME,
    port: 8443,
    origin: `https://${NAME}:8443`,
    tls: "self-made",
  } as const;
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  function directory(): string {
    const made = mkdtempSync(join(tmpdir(), "octant-listener-tailnet-"));
    directories.push(made);
    return made;
  }

  function tailnetCertificate(name = NAME) {
    const made = createSelfMadeListenerCertificateStore({ dataDirectory: directory() }).ensure(
      name,
    );
    if (made.status !== "ready") throw new Error("expected a certificate");
    return { cert: made.tls.cert, key: made.tls.key, serverName: name };
  }

  function setup(failRestartsWithTailnet = false) {
    const served: RemoteGatewayConfig[] = [];
    const { gateway } = fakeGateway({
      facts: () => ({ state: "ready", origin: `https://${NAME}:8443` }),
      restart: vi.fn(async (config: RemoteGatewayConfig) => {
        if (failRestartsWithTailnet && config.listener.tailnetTls !== undefined) {
          throw new PrivateListenerLifecycleError("bind-failed");
        }
        served.push(config);
      }),
    });
    const controller = createPrivateListenerLifecycleController({
      createGateway: (config) => {
        served.push(config);
        return gateway;
      },
      selfMadeCertificate: createSelfMadeListenerCertificateStore({ dataDirectory: directory() }),
    });
    return { served, controller, gateway };
  }

  it("serves the tailnet certificate beside the pinned one and keeps the pin", async () => {
    const { served, controller } = setup();
    const before = await controller.enable(SELF_MADE_TAILNET);
    const tailnet = tailnetCertificate();

    expect(await controller.setTailnetCertificate(tailnet)).toEqual({ status: "applied" });

    const config = served.at(-1)?.listener;
    expect(config?.tailnetTls).toEqual(tailnet);
    expect(config?.tls).toEqual(served[0]?.listener.tls);
    expect(controller.status().tlsPin).toBe(before.tlsPin);
    expect(controller.status().certificateFingerprint).toBe(before.certificateFingerprint);
    expect(controller.tailnetCertificateName()).toBe(NAME);
  });

  it("refuses a certificate that fails its checks and leaves the listener serving", async () => {
    const { served, controller, gateway } = setup();
    const before = await controller.enable(SELF_MADE_TAILNET);
    const good = tailnetCertificate();
    const other = tailnetCertificate();

    expect(await controller.setTailnetCertificate({ ...good, key: other.key })).toEqual({
      status: "refused",
      kind: "invalid-certificate",
    });
    expect(
      await controller.setTailnetCertificate({
        ...tailnetCertificate(OTHER_NAME),
        serverName: NAME,
      }),
    ).toEqual({ status: "refused", kind: "invalid-certificate" });

    expect(gateway.restart).not.toHaveBeenCalled();
    expect(served).toHaveLength(1);
    expect(controller.status()).toEqual(before);
    expect(controller.tailnetCertificateName()).toBeUndefined();
  });

  it("goes back to one certificate when the tailnet certificate is turned off", async () => {
    const { served, controller } = setup();
    const before = await controller.enable(SELF_MADE_TAILNET);
    await controller.setTailnetCertificate(tailnetCertificate());

    expect(await controller.setTailnetCertificate(undefined)).toEqual({ status: "applied" });

    expect(served.at(-1)?.listener.tailnetTls).toBeUndefined();
    expect(controller.status().tlsPin).toBe(before.tlsPin);
    expect(controller.tailnetCertificateName()).toBeUndefined();
  });

  it("restarts onto the pinned certificate alone when serving the second one fails", async () => {
    const { served, controller } = setup(true);
    const before = await controller.enable(SELF_MADE_TAILNET);

    expect(await controller.setTailnetCertificate(tailnetCertificate())).toEqual({
      status: "refused",
      kind: "could-not-apply",
    });

    expect(served.at(-1)?.listener.tailnetTls).toBeUndefined();
    expect(controller.status()).toEqual(before);
    expect(controller.tailnetCertificateName()).toBeUndefined();
  });

  it("serves a certificate set while the listener is off once the listener is enabled", async () => {
    const { served, controller } = setup();
    const tailnet = tailnetCertificate();

    await controller.setTailnetCertificate(tailnet);
    expect(served).toHaveLength(0);
    await controller.enable(SELF_MADE_TAILNET);

    expect(served[0]?.listener.tailnetTls).toEqual(tailnet);
  });

  it("does not serve the certificate under a listener that has another name", async () => {
    const { served, controller } = setup();
    await controller.setTailnetCertificate(tailnetCertificate());

    await controller.enable({
      ...SELF_MADE_TAILNET,
      hostname: OTHER_NAME,
      origin: `https://${OTHER_NAME}:8443`,
    });

    expect(served[0]?.listener.tailnetTls).toBeUndefined();
  });

  it("stops reporting a certificate held for a name the listener no longer has", async () => {
    const { served, controller } = setup();
    await controller.enable(SELF_MADE_TAILNET);
    await controller.setTailnetCertificate(tailnetCertificate());

    await controller.restart({
      ...SELF_MADE_TAILNET,
      hostname: OTHER_NAME,
      origin: `https://${OTHER_NAME}:8443`,
    });

    expect(served.at(-1)?.listener.tailnetTls).toBeUndefined();
    expect(controller.tailnetCertificateName()).toBeUndefined();
  });
});

describe("a listener on every private address", () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0))
      rmSync(directory, { recursive: true, force: true });
  });

  function setup(initial: ReadonlyArray<PrivateListenerAddress>, primaryOrigin: string) {
    const directory = mkdtempSync(join(tmpdir(), "octant-listener-routes-"));
    directories.push(directory);
    let addresses = initial;
    let routes: ReadonlyArray<PrivateListenerConfig> = [];
    let waiting = false;
    const served: RemoteGatewayConfig[] = [];
    const rereads: Array<() => void> = [];
    const { gateway } = fakeGateway({
      facts: () => ({
        state: "ready",
        origin: primaryOrigin,
        routeOrigins: routes.map((route) => route.origin ?? ""),
        ...(waiting ? { waiting } : {}),
      }),
      stopWaiting: vi.fn(async () => {
        waiting = false;
      }),
      setRoutes: vi.fn(async (next: ReadonlyArray<PrivateListenerConfig>) => {
        routes = next;
      }),
    });
    const store = createSelfMadeListenerCertificateStore({ dataDirectory: directory });
    const controller = createPrivateListenerLifecycleController({
      createGateway: (config) => {
        served.push(config);
        waiting = config.listener.waits === true;
        return gateway;
      },
      selfMadeCertificate: store,
      readAddresses: () => addresses,
      everyReread: (reread) => {
        rereads.push(reread);
        return () => undefined;
      },
    });
    return {
      controller,
      served,
      store,
      rereads,
      routes: () => routes,
      setAddresses: (next: ReadonlyArray<PrivateListenerAddress>) => (addresses = next),
    };
  }

  const TAILSCALE = { address: "100.64.0.7", addressClass: "tailscale" } as const;
  const LAN = { address: "192.168.1.20", addressClass: "lan-private" } as const;
  const SELF_MADE = {
    hostname: "100.64.0.7",
    port: 8443,
    origin: "https://100.64.0.7:8443",
    tls: "self-made",
  } as const;

  it("lists the addresses it would serve while off, so enabling can name them", () => {
    const { controller } = setup([TAILSCALE, LAN], "https://100.64.0.7:8443");
    expect(controller.status().addresses).toEqual([
      { ...TAILSCALE, origin: null, primary: false, serving: "not-served" },
      { ...LAN, origin: null, primary: false, serving: "not-served" },
    ]);
  });

  it("is ready without its saved address after a start elsewhere, and binds it once it is back", async () => {
    const { controller, rereads, served, setAddresses } = setup([LAN], SELF_MADE.origin);
    const away = await controller.resume(SELF_MADE);
    expect(away).toMatchObject({ enabled: true, origin: SELF_MADE.origin });
    expect(served[0]?.listener.waits).toBe(true);
    expect(away.addresses).toEqual([
      { ...TAILSCALE, origin: SELF_MADE.origin, primary: true, serving: "not-served" },
      { ...LAN, origin: "https://192.168.1.20:8443", primary: false, serving: "served" },
    ]);
    setAddresses([TAILSCALE, LAN]);
    rereads[0]?.();
    await vi.waitFor(() =>
      expect(controller.status().addresses?.[0]).toMatchObject({ serving: "served" }),
    );
  });

  it("binds its saved address at once when this computer has it", async () => {
    const { controller, served } = setup([TAILSCALE], SELF_MADE.origin);
    await controller.resume(SELF_MADE);
    expect(served[0]?.listener.waits).toBeUndefined();
  });

  it("serves a second private address on the same key and pin", async () => {
    const { controller, served, routes } = setup([TAILSCALE, LAN], "https://100.64.0.7:8443");
    const status = await controller.enable(SELF_MADE);
    const [route] = routes();
    expect(routes()).toHaveLength(1);
    expect(route).toMatchObject({
      hostname: "192.168.1.20",
      port: 8443,
      origin: "https://192.168.1.20:8443",
    });
    expect(route?.tls.key).toBe(served[0]?.listener.tls.key);
    expect(listenerTlsPin(String(route?.tls.cert))).toBe(status.tlsPin);
    // Each address shows a certificate naming itself alone, so a peer on the
    // LAN never reads the host's Tailscale address before signing in.
    const onLan = new X509Certificate(String(route?.tls.cert));
    expect(onLan.checkIP("192.168.1.20")).toBe("192.168.1.20");
    expect(onLan.checkIP("100.64.0.7")).toBeUndefined();
    const onPrimary = new X509Certificate(String(served[0]?.listener.tls.cert));
    expect(onPrimary.checkIP("100.64.0.7")).toBe("100.64.0.7");
    expect(onPrimary.checkIP("192.168.1.20")).toBeUndefined();
    expect(controller.status().addresses).toEqual([
      {
        address: "100.64.0.7",
        origin: "https://100.64.0.7:8443",
        addressClass: "tailscale",
        primary: true,
        serving: "served",
      },
      {
        address: "192.168.1.20",
        origin: "https://192.168.1.20:8443",
        addressClass: "lan-private",
        primary: false,
        serving: "served",
      },
    ]);
  });

  it("serves an address that appears while the listener runs and stops serving one that goes away", async () => {
    const { controller, rereads, routes, setAddresses } = setup(
      [TAILSCALE],
      "https://100.64.0.7:8443",
    );
    const pin = (await controller.enable(SELF_MADE)).tlsPin;
    expect(routes()).toEqual([]);
    expect(rereads).toHaveLength(1);

    setAddresses([TAILSCALE, { address: "10.0.0.5", addressClass: "lan-private" }]);
    rereads[0]?.();
    await controller.refreshRoutes();
    expect(routes().map((route) => route.origin)).toEqual(["https://10.0.0.5:8443"]);
    expect(listenerTlsPin(String(routes()[0]?.tls.cert))).toBe(pin);
    expect(controller.status().tlsPin).toBe(pin);

    setAddresses([TAILSCALE]);
    await controller.refreshRoutes();
    expect(routes()).toEqual([]);
    expect(controller.status().addresses?.map((each) => each.address)).toEqual(["100.64.0.7"]);
  });

  it("with a pasted certificate serves only the addresses it names", async () => {
    const { controller, store, routes } = setup(
      [LAN, { address: "10.0.0.5", addressClass: "lan-private" }],
      "https://192.168.1.20:9443",
    );
    // A certificate the person made for two of the host's addresses.
    const made = store.ensure("192.168.1.20", ["10.0.0.5"]);
    if (made.status !== "ready") throw new Error("no certificate");
    const pasted = lanConfig({ tls: made.tls });
    await controller.enable(pasted);
    expect(routes().map((route) => route.origin)).toEqual(["https://10.0.0.5:9443"]);

    const { controller: other, routes: otherRoutes } = setup(
      [LAN, { address: "10.0.0.9", addressClass: "lan-private" }],
      "https://192.168.1.20:9443",
    );
    const status = await other.enable(pasted);
    expect(otherRoutes()).toEqual([]);
    expect(status.addresses?.find((each) => each.address === "10.0.0.9")).toMatchObject({
      serving: "not-named",
    });
    expect(status.state).toBe("ready");
  });

  it("never serves a public or link-local address", async () => {
    const found = privateListenerAddresses({
      en0: [
        { address: "100.64.0.7", family: "IPv4", internal: false },
        { address: "203.0.113.9", family: "IPv4", internal: false },
        { address: "169.254.10.1", family: "IPv4", internal: false },
        { address: "fe80::1", family: "IPv6", internal: false },
        { address: "127.0.0.1", family: "IPv4", internal: true },
        { address: "192.168.1.30", family: "IPv4", internal: false },
      ],
    });
    const { controller, routes } = setup(found, "https://100.64.0.7:8443");
    await controller.enable(SELF_MADE);
    expect(routes().map((route) => route.hostname)).toEqual(["192.168.1.30"]);
  });
});
