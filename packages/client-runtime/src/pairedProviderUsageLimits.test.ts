import { decodeHostId, LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeProviderInstance, decodeProviderUsageLimitsSnapshot } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { ALL_ENVIRONMENTS } from "./environmentSelection";
import type { ClientHostRegistration } from "./hostFederationRegistry";
import type { FederatedRemoteTransport } from "./hostFederationTransports";
import {
  createPairedProviderUsageLimits,
  mergeProviderLimitAccounts,
  providerLimitAccounts,
} from "./pairedProviderUsageLimits";

const id = "11111111-1111-4111-8111-111111111111";
const now = "2026-12-01T12:00:00.000Z";
const instance = decodeProviderInstance({
  id,
  driverKind: "codex",
  displayName: "Personal",
  enabled: true,
  environmentPolicy: "inherit-host",
  configuration: { kind: "codex-cli", binaryPath: "/usr/bin/codex" },
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const snapshot = decodeProviderUsageLimitsSnapshot({
  version: 1,
  refreshedAt: now,
  entries: [
    {
      providerInstanceId: id,
      observedAt: now,
      source: "provider-runtime",
      status: "unavailable",
      reason: "not-ready",
    },
  ],
});
const catalog = {
  instances: [instance],
  defaults: { permissionPersistence: "current-session", version: 0 },
  observedStates: [],
};
const paired: ClientHostRegistration = {
  hostId: decodeHostId("mini"),
  displayName: "Mini",
  kind: "remote",
  enabled: true,
  origin: "https://mini.example",
  credential: { keyId: "device-a", credentialGeneration: 1, hostKeyFingerprint: "mini-key" },
};

describe("paired-computer limits", () => {
  it("keeps identical account ids distinct across computers and reads only directly paired hosts", async () => {
    const fetch = vi.fn<FederatedRemoteTransport["authenticatedFetch"]>(async ({ path }) =>
      Response.json(path === "/api/provider-usage-limits" ? snapshot : catalog),
    );
    const remoteTransportFor = vi.fn(() => ({
      hostId: String(paired.hostId),
      authenticatedFetch: fetch,
    }));
    const read = createPairedProviderUsageLimits({
      registry: {
        list: async () => [
          paired,
          { ...paired, hostId: decodeHostId("hub-member"), through: "hub" },
          { ...paired, hostId: decodeHostId("disabled"), enabled: false },
        ],
      },
      transports: { get: () => undefined, remoteTransportFor },
    });

    const hosts = await read();
    const local = providerLimitAccounts(LOCAL_HOST_ID, snapshot, [instance]);
    const { accounts } = mergeProviderLimitAccounts(local, hosts, ALL_ENVIRONMENTS);
    expect(accounts.map(({ displayName }) => displayName)).toEqual(["Personal", "Personal · Mini"]);
    expect(new Set(accounts.map(({ key }) => key)).size).toBe(2);
    expect(
      mergeProviderLimitAccounts(local, hosts, {
        kind: "some",
        hostIds: new Set([String(paired.hostId)]),
      }).accounts.map(({ displayName }) => displayName),
    ).toEqual(["Personal · Mini"]);
    expect(remoteTransportFor).toHaveBeenCalledExactlyOnceWith(paired.hostId);
    expect(fetch.mock.calls.map(([request]) => [request.method, request.path])).toEqual([
      ["GET", "/api/provider-usage-limits"],
      ["GET", "/api/providers/bootstrap"],
    ]);
  });

  it("keeps an offline computer’s last reading and drops it when access is refused or the pairing changes", async () => {
    let registration = paired;
    let status = 200;
    let reachable = true;
    const read = createPairedProviderUsageLimits({
      registry: { list: async () => [registration] },
      transports: {
        get: () => undefined,
        remoteTransportFor: () =>
          reachable
            ? {
                hostId: String(paired.hostId),
                authenticatedFetch: async ({ path }) =>
                  status !== 200
                    ? new Response(null, { status })
                    : Response.json(path === "/api/provider-usage-limits" ? snapshot : catalog),
              }
            : undefined,
      },
    });
    expect(await read()).toMatchObject([{ freshness: "ready", accounts: [{ stale: false }] }]);
    reachable = false;
    expect(await read()).toMatchObject([{ freshness: "stale", accounts: [{ stale: true }] }]);
    reachable = true;
    status = 403;
    expect(await read()).toMatchObject([{ freshness: "unauthorized", accounts: [] }]);
    reachable = false;
    expect(await read()).toMatchObject([{ freshness: "unavailable", accounts: [] }]);
    reachable = true;
    status = 200;
    expect(await read()).toMatchObject([{ freshness: "ready" }]);
    registration = {
      ...paired,
      credential: { keyId: "device-b", credentialGeneration: 1, hostKeyFingerprint: "mini-key" },
    };
    reachable = false;
    expect(await read()).toMatchObject([{ freshness: "unavailable", accounts: [] }]);
  });

  it.each([401, 403])(
    "clears the last reading when the provider catalog refuses access with %s",
    async (refusal) => {
      let catalogStatus = 200;
      const read = createPairedProviderUsageLimits({
        registry: { list: async () => [paired] },
        transports: {
          get: () => undefined,
          remoteTransportFor: () => ({
            hostId: String(paired.hostId),
            authenticatedFetch: async ({ path }) => {
              if (path === "/api/provider-usage-limits") return Response.json(snapshot);
              if (catalogStatus !== 200) return new Response(null, { status: catalogStatus });
              return Response.json(catalog);
            },
          }),
        },
      });

      expect(await read()).toMatchObject([{ freshness: "ready", accounts: [{ stale: false }] }]);
      catalogStatus = 503;
      expect(await read()).toMatchObject([{ freshness: "stale", accounts: [{ stale: true }] }]);

      catalogStatus = refusal;
      expect(await read()).toMatchObject([{ freshness: "unauthorized", accounts: [] }]);
      catalogStatus = 503;
      expect(await read()).toMatchObject([{ freshness: "unavailable", accounts: [] }]);
    },
  );
});
