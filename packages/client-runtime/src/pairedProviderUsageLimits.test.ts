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
  it("keeps identical account ids distinct across directly paired computers and connected hub members", async () => {
    const hubMember: ClientHostRegistration = {
      ...paired,
      hostId: decodeHostId("hub-member"),
      displayName: "Studio",
      through: "hub",
    };
    const fetch = vi.fn<FederatedRemoteTransport["authenticatedFetch"]>(async ({ path }) =>
      Response.json(path === "/api/provider-usage-limits" ? snapshot : catalog),
    );
    const remoteTransportFor = vi.fn((hostId) => ({
      hostId: String(hostId),
      authenticatedFetch: fetch,
    }));
    const read = createPairedProviderUsageLimits({
      registry: {
        list: async () => [
          paired,
          hubMember,
          { ...paired, hostId: decodeHostId("disabled"), enabled: false },
        ],
      },
      transports: { get: () => undefined, remoteTransportFor },
    });

    const hosts = await read();
    const local = providerLimitAccounts(LOCAL_HOST_ID, snapshot, [instance]);
    const { accounts } = mergeProviderLimitAccounts(local, hosts, ALL_ENVIRONMENTS);
    expect(accounts.map(({ displayName }) => displayName)).toEqual([
      "Personal",
      "Personal · Mini",
      "Personal · Studio",
    ]);
    expect(new Set(accounts.map(({ key }) => key)).size).toBe(3);
    expect(hosts.find((host) => host.hostId === hubMember.hostId)?.through).toBe("hub");
    expect(
      mergeProviderLimitAccounts(local, hosts, {
        kind: "some",
        hostIds: new Set([String(hubMember.hostId)]),
      }).accounts.map(({ displayName }) => displayName),
    ).toEqual(["Personal · Studio"]);
    expect(remoteTransportFor.mock.calls.map(([hostId]) => hostId)).toEqual([
      paired.hostId,
      hubMember.hostId,
    ]);
    expect(fetch.mock.calls.map(([request]) => [request.method, request.path]).sort()).toEqual([
      ["GET", "/api/provider-usage-limits"],
      ["GET", "/api/provider-usage-limits"],
      ["GET", "/api/providers/bootstrap"],
      ["GET", "/api/providers/bootstrap"],
    ]);
  });

  it("merges hub-role spoke usage readings, deduplicates overlapping hosts, and keeps unread spokes free of fake zeros", async () => {
    const spokeId = decodeHostId("spoke-mac");
    const offlineSpokeId = decodeHostId("offline-mac");
    const refusedSpokeId = decodeHostId("refused-mac");
    const read = createPairedProviderUsageLimits({
      registry: {
        list: async () => [
          {
            ...paired,
            hostId: spokeId,
            displayName: "Spoke Mac",
            through: "hub",
          },
        ],
      },
      transports: {
        get: () => undefined,
        // Direct federated read refused, while the hub's Usage grant succeeded.
        remoteTransportFor: () => ({
          hostId: String(spokeId),
          authenticatedFetch: async () => new Response(null, { status: 403 }),
        }),
      },
      readHubMembersUsage: async () => [
        {
          memberId: String(spokeId),
          name: "Spoke Mac",
          freshness: "ready",
          limits: snapshot,
          providers: [{ id, displayName: "Personal", driverKind: "codex" }],
        },
        {
          memberId: String(offlineSpokeId),
          name: "Offline Mac",
          freshness: "unavailable",
        },
        {
          memberId: String(refusedSpokeId),
          name: "Private Mac",
          freshness: "refused",
        },
      ],
    });

    const hosts = await read();
    expect(hosts).toHaveLength(3);
    expect(hosts.find((host) => host.hostId === spokeId)).toMatchObject({
      hostDisplayName: "Spoke Mac",
      freshness: "ready",
      through: "hub",
      accounts: [expect.objectContaining({ displayName: "Personal · Spoke Mac", stale: false })],
    });
    expect(hosts.find((host) => host.hostId === offlineSpokeId)).toEqual({
      hostId: offlineSpokeId,
      hostDisplayName: "Offline Mac",
      freshness: "unavailable",
      through: "hub",
      accounts: [],
    });
    expect(hosts.find((host) => host.hostId === refusedSpokeId)).toEqual({
      hostId: refusedSpokeId,
      hostDisplayName: "Private Mac",
      freshness: "unauthorized",
      through: "hub",
      accounts: [],
    });
  });

  it("shows linked readings without a membership and never revives stale rows after a refusal", async () => {
    let online = true;
    let refused = false;
    const read = createPairedProviderUsageLimits({
      registry: { list: async () => [paired] },
      transports: {
        get: () => undefined,
        remoteTransportFor: () =>
          online
            ? {
                hostId: String(paired.hostId),
                authenticatedFetch: async ({ path }) =>
                  Response.json(path === "/api/provider-usage-limits" ? snapshot : catalog),
              }
            : undefined,
      },
      readHubMembersUsage: async () => [
        {
          memberId: String(paired.hostId),
          name: paired.displayName,
          through: "direct",
          freshness: refused ? "refused" : "ready",
          limits: snapshot,
          providers: [{ id, displayName: "Personal", driverKind: "codex" }],
        },
      ],
    });
    expect((await read())[0]?.accounts).toHaveLength(1);
    online = false;
    expect(await read()).toMatchObject([
      { through: "direct", freshness: "ready", accounts: [{ stale: false }] },
    ]);
    refused = true;
    expect(await read()).toMatchObject([
      { through: "direct", freshness: "unauthorized", accounts: [] },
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
