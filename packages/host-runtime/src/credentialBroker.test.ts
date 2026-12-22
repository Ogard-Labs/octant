import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import { startCredentialBroker } from "./credentialBroker";
import { CredentialPurgeFailure, type CredentialPurgeStore } from "./credentialStore";

const providerInstanceId = randomUUID();
const credential = "fixture-provider-credential";

function purgeInput(dryRun: boolean) {
  return { dryRun, providerInstanceIds: [providerInstanceId] };
}

function purgeStore(
  purge: CredentialPurgeStore["purge"] = async (input) =>
    input.dryRun
      ? { dryRun: true, matchedCount: 0 }
      : { dryRun: false, deletedCount: 0, failedCount: 0 },
): CredentialPurgeStore {
  return { purge };
}

function memoryStore(): CredentialStore {
  const credentials = new Map<string, string>([[providerInstanceId, credential]]);
  return {
    set: async (id, value) => void credentials.set(id, value),
    has: async (id) => credentials.has(id),
    resolve: async (id) => {
      const value = credentials.get(id);
      if (value === undefined) throw new CredentialStoreFailure("missing");
      return value;
    },
    delete: async (id) => void credentials.delete(id),
  };
}

function brokerRequest(url: string, token: string, path: string, init: RequestInit = {}): Request {
  const { body, headers, ...rest } = init;
  const resolvedBody =
    init.method === "GET" || init.method === "HEAD"
      ? undefined
      : body === undefined
        ? JSON.stringify({ providerInstanceId })
        : body;
  return new Request(new URL(path, url), {
    method: "POST",
    ...rest,
    ...(resolvedBody === undefined ? {} : { body: resolvedBody }),
    headers: {
      "content-type": "application/json",
      "x-octant-credential-broker-token": token,
      ...headers,
    },
  });
}

describe("startCredentialBroker", () => {
  it("refuses a cancellation body that supplies a caller-selected grant reference", async () => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const response = await broker.fetchForTest(
        brokerRequest(broker.url, broker.token, "/v1/oauth/cancel", {
          body: JSON.stringify({
            attemptId: randomUUID(),
            actorId: randomUUID(),
            descriptorId: "mcp-fixture",
            credentialRef: providerInstanceId,
          }),
        }),
      );
      expect(response.status).toBe(400);
    } finally {
      await broker.close();
    }
  });
  it("binds a random loopback port and creates a distinct launch token", async () => {
    const first = await startCredentialBroker(memoryStore());
    const second = await startCredentialBroker(memoryStore());
    try {
      const firstUrl = new URL(first.url);
      const secondUrl = new URL(second.url);
      expect(firstUrl.hostname).toBe("127.0.0.1");
      expect(Number(firstUrl.port)).toBeGreaterThan(0);
      expect(secondUrl.hostname).toBe("127.0.0.1");
      expect(secondUrl.port).not.toBe(firstUrl.port);
      expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(second.token).not.toBe(first.token);
    } finally {
      await first.close();
      await second.close();
    }
  });

  it("rejects browser, unauthenticated, and non-loopback credential resolution", async () => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const browserRequest = brokerRequest(broker.url, broker.token, "/v1/credentials/resolve", {
        headers: { origin: "http://127.0.0.1:13773" },
      });
      const unauthenticated = brokerRequest(
        broker.url,
        `${broker.token.slice(0, -1)}x`,
        "/v1/credentials/resolve",
      );
      const remote = brokerRequest(broker.url, broker.token, "/v1/credentials/resolve");
      const oversizedWithoutAuthority = fetch(new URL("/v1/credentials/resolve", broker.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "x".repeat(4097),
      });

      expect((await broker.fetchForTest(browserRequest)).status).toBe(401);
      expect((await broker.fetchForTest(unauthenticated)).status).toBe(401);
      expect((await broker.fetchForTest(remote, "192.0.2.10")).status).toBe(401);
      expect((await oversizedWithoutAuthority).status).toBe(401);
    } finally {
      await broker.close();
    }
  });

  it("exposes only exact POST routes without query parameters", async () => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const get = brokerRequest(broker.url, broker.token, "/v1/credentials/has", {
        method: "GET",
      });
      const query = brokerRequest(broker.url, broker.token, "/v1/credentials/has?debug=true");
      const nested = brokerRequest(broker.url, broker.token, "/v1/credentials/has/");
      const unknown = brokerRequest(broker.url, broker.token, "/v1/credentials/rotate");

      expect((await broker.fetchForTest(get)).status).toBe(405);
      expect((await broker.fetchForTest(query)).status).toBe(400);
      expect((await broker.fetchForTest(nested)).status).toBe(404);
      expect((await broker.fetchForTest(unknown)).status).toBe(404);
    } finally {
      await broker.close();
    }
  });

  it("requires JSON with one canonical UUID and enforces the 16 KiB body limit", async () => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const wrongType = brokerRequest(broker.url, broker.token, "/v1/credentials/has", {
        headers: { "content-type": "text/plain" },
      });
      const extraKey = brokerRequest(broker.url, broker.token, "/v1/credentials/has", {
        body: JSON.stringify({ providerInstanceId, extra: true }),
      });
      const uppercase = brokerRequest(broker.url, broker.token, "/v1/credentials/has", {
        body: JSON.stringify({ providerInstanceId: providerInstanceId.toUpperCase() }),
      });
      const oversized = brokerRequest(broker.url, broker.token, "/v1/credentials/has", {
        body: JSON.stringify({ providerInstanceId, padding: "x".repeat(16 * 1024) }),
      });

      expect((await broker.fetchForTest(wrongType)).status).toBe(415);
      expect((await broker.fetchForTest(extraKey)).status).toBe(400);
      expect((await broker.fetchForTest(uppercase)).status).toBe(400);
      expect((await broker.fetchForTest(oversized)).status).toBe(413);
    } finally {
      await broker.close();
    }
  });

  it.each([
    ["array", [providerInstanceId]],
    ["object", { value: providerInstanceId }],
    ["number", 42],
    ["null", null],
  ])("rejects a non-string %s provider instance ID", async (_kind, value) => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const response = await broker.fetchForTest(
        brokerRequest(broker.url, broker.token, "/v1/credentials/has", {
          body: JSON.stringify({ providerInstanceId: value }),
        }),
      );

      expect(response.status).toBe(400);
    } finally {
      await broker.close();
    }
  });

  it("returns only presence or credential data to an authenticated loopback caller", async () => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const hasResponse = await fetch(new URL("/v1/credentials/has", broker.url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": broker.token,
        },
        body: JSON.stringify({ providerInstanceId }),
      });
      const resolveResponse = await fetch(new URL("/v1/credentials/resolve", broker.url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": broker.token,
        },
        body: JSON.stringify({ providerInstanceId }),
      });

      expect(hasResponse.status).toBe(200);
      expect(await hasResponse.json()).toEqual({ present: true });
      expect(resolveResponse.status).toBe(200);
      expect(await resolveResponse.json()).toEqual({ credential });

      const nextId = randomUUID();
      const setResponse = await fetch(new URL("/v1/credentials/set", broker.url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": broker.token,
        },
        body: JSON.stringify({ providerInstanceId: nextId, credential: "next-secret" }),
      });
      expect(setResponse.status).toBe(200);
      expect(await setResponse.json()).toEqual({ stored: true });
      const stored = await fetch(new URL("/v1/credentials/has", broker.url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": broker.token,
        },
        body: JSON.stringify({ providerInstanceId: nextId }),
      });
      expect(await stored.json()).toEqual({ present: true });
      const deleteResponse = await fetch(new URL("/v1/credentials/delete", broker.url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": broker.token,
        },
        body: JSON.stringify({ providerInstanceId: nextId }),
      });
      expect(deleteResponse.status).toBe(200);
      expect(await deleteResponse.json()).toEqual({ deleted: true });
    } finally {
      await broker.close();
    }
  });

  it("sanitizes credential-store failures", async () => {
    const privateFailure = "private keychain diagnostic";
    const store: CredentialStore = {
      ...memoryStore(),
      resolve: async () => {
        throw new Error(privateFailure);
      },
    };
    const broker = await startCredentialBroker(store);
    try {
      const response = await broker.fetchForTest(
        brokerRequest(broker.url, broker.token, "/v1/credentials/resolve"),
      );
      const output = await response.text();

      expect(response.status).toBe(503);
      expect(JSON.parse(output)).toEqual({ error: "failed" });
      expect(output).not.toContain(privateFailure);
      expect(output).not.toContain(credential);
    } finally {
      await broker.close();
    }
  });

  it("tells the caller why a Linux keyring refused, when the store knows", async () => {
    const locked = await startCredentialBroker({
      ...memoryStore(),
      resolve: async () => {
        throw new CredentialStoreFailure("unavailable", "locked");
      },
    });
    try {
      const response = await locked.fetchForTest(
        brokerRequest(locked.url, locked.token, "/v1/credentials/resolve"),
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "unavailable", cause: "locked" });
    } finally {
      await locked.close();
    }
  });

  it("returns the credential store's own category for a missing or unreadable secret", async () => {
    const missing = await startCredentialBroker({
      ...memoryStore(),
      resolve: async () => {
        throw new CredentialStoreFailure("missing");
      },
    });
    const unreadable = await startCredentialBroker({
      ...memoryStore(),
      resolve: async () => {
        throw new CredentialStoreFailure("unavailable");
      },
    });
    try {
      const missingResponse = await missing.fetchForTest(
        brokerRequest(missing.url, missing.token, "/v1/credentials/resolve"),
      );
      const unreadableResponse = await unreadable.fetchForTest(
        brokerRequest(unreadable.url, unreadable.token, "/v1/credentials/resolve"),
      );
      expect(missingResponse.status).toBe(404);
      expect(await missingResponse.json()).toEqual({ error: "missing" });
      expect(unreadableResponse.status).toBe(503);
      expect(await unreadableResponse.json()).toEqual({ error: "unavailable" });
    } finally {
      await missing.close();
      await unreadable.close();
    }
  });

  describe("/v1/credentials/purge", () => {
    function purgeRequest(url: string, token: string, body: unknown): Request {
      return new Request(new URL("/v1/credentials/purge", url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": token,
        },
        body: JSON.stringify(body),
      });
    }

    it("reports a dry-run match count without deleting anything", async () => {
      const broker = await startCredentialBroker(
        memoryStore(),
        purgeStore(async (input) => {
          expect(input).toEqual(purgeInput(true));
          return { dryRun: true, matchedCount: 5 };
        }),
      );
      try {
        const response = await broker.fetchForTest(
          purgeRequest(broker.url, broker.token, purgeInput(true)),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ dryRun: true, matchedCount: 5 });
      } finally {
        await broker.close();
      }
    });

    it("accepts the complete bounded batch of provider identities", async () => {
      const providerInstanceIds = Array.from(
        { length: 128 },
        (_, index) => `10000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
      );
      const broker = await startCredentialBroker(
        memoryStore(),
        purgeStore(async (input) => {
          expect(input).toEqual({ dryRun: true, providerInstanceIds });
          return { dryRun: true, matchedCount: providerInstanceIds.length };
        }),
      );
      try {
        const response = await broker.fetchForTest(
          purgeRequest(broker.url, broker.token, { dryRun: true, providerInstanceIds }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ dryRun: true, matchedCount: 128 });
      } finally {
        await broker.close();
      }
    });

    it("reports a completed and a partially failing purge without a plaintext fallback", async () => {
      const broker = await startCredentialBroker(
        memoryStore(),
        purgeStore(async () => ({ dryRun: false, deletedCount: 1, failedCount: 1 })),
      );
      try {
        const response = await broker.fetchForTest(
          purgeRequest(broker.url, broker.token, purgeInput(false)),
        );
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body).toEqual({ dryRun: false, deletedCount: 1, failedCount: 1 });
        expect(JSON.stringify(body)).not.toMatch(/[0-9a-f-]{36}/);
      } finally {
        await broker.close();
      }
    });

    it.each([
      ["locked", "locked", 423],
      ["unavailable", "unavailable", 503],
      ["indeterminate", "indeterminate", 500],
      ["failed", "failed", 500],
    ] as const)(
      "maps a %s Keychain purge failure to a typed status without raw diagnostics",
      async (category, expectedError, expectedStatus) => {
        const broker = await startCredentialBroker(
          memoryStore(),
          purgeStore(async () => {
            throw new CredentialPurgeFailure(category);
          }),
        );
        try {
          const response = await broker.fetchForTest(
            purgeRequest(broker.url, broker.token, purgeInput(false)),
          );
          const output = await response.text();

          expect(response.status).toBe(expectedStatus);
          expect(await JSON.parse(output)).toEqual({ error: expectedError });
        } finally {
          await broker.close();
        }
      },
    );

    it("rejects a request without a configured purge boundary", async () => {
      const broker = await startCredentialBroker(memoryStore());
      try {
        const response = await broker.fetchForTest(
          purgeRequest(broker.url, broker.token, purgeInput(true)),
        );

        expect(response.status).toBe(404);
      } finally {
        await broker.close();
      }
    });

    it("rejects an unauthenticated, non-boolean, or malformed purge request", async () => {
      const broker = await startCredentialBroker(memoryStore(), purgeStore());
      try {
        const unauthenticated = await broker.fetchForTest(
          purgeRequest(broker.url, `${broker.token.slice(0, -1)}x`, purgeInput(true)),
        );
        const nonBoolean = await broker.fetchForTest(
          purgeRequest(broker.url, broker.token, { ...purgeInput(true), dryRun: "true" }),
        );
        const extraKey = await broker.fetchForTest(
          purgeRequest(broker.url, broker.token, { dryRun: true, providerInstanceId }),
        );
        const duplicateProviderIds = await broker.fetchForTest(
          purgeRequest(broker.url, broker.token, {
            dryRun: true,
            providerInstanceIds: [providerInstanceId, providerInstanceId],
          }),
        );
        const malformedHostIdentityEvidence = await broker.fetchForTest(
          purgeRequest(broker.url, broker.token, {
            ...purgeInput(true),
            hostIdentityFingerprint: "not-a-fingerprint",
          }),
        );
        const missingKey = await broker.fetchForTest(purgeRequest(broker.url, broker.token, {}));

        expect(unauthenticated.status).toBe(401);
        expect(nonBoolean.status).toBe(400);
        expect(extraKey.status).toBe(400);
        expect(duplicateProviderIds.status).toBe(400);
        expect(malformedHostIdentityEvidence.status).toBe(400);
        expect(missingKey.status).toBe(400);
      } finally {
        await broker.close();
      }
    });
  });

  it("keeps replica device keys out of reach of a provider instance with the same id", async () => {
    const instanceId = randomUUID();
    const providers = memoryStore();
    const deviceKeys = memoryStore();
    const broker = await startCredentialBroker(providers, undefined, undefined, deviceKeys);
    try {
      const call = async (path: string, body: Record<string, string>) =>
        broker.fetchForTest(
          brokerRequest(broker.url, broker.token, path, { body: JSON.stringify(body) }),
        );
      expect(
        (await call("/v1/replica-device-keys/set", { instanceId, credential: "device-private" }))
          .status,
      ).toBe(200);

      // The provider routes name the same UUID and reach a different store.
      expect(
        (await call("/v1/credentials/resolve", { providerInstanceId: instanceId })).status,
      ).toBe(404);
      expect(
        await (await call("/v1/credentials/has", { providerInstanceId: instanceId })).json(),
      ).toEqual({ present: false });
      expect(
        (
          await call("/v1/credentials/set", {
            providerInstanceId: instanceId,
            credential: "provider-overwrite",
          })
        ).status,
      ).toBe(200);
      expect(
        (await call("/v1/credentials/delete", { providerInstanceId: instanceId })).status,
      ).toBe(200);

      expect(await deviceKeys.resolve(instanceId)).toBe("device-private");
      expect(await (await call("/v1/replica-device-keys/resolve", { instanceId })).json()).toEqual({
        credential: "device-private",
      });
      // A provider-shaped body is not a device-key request.
      expect(
        (await call("/v1/replica-device-keys/resolve", { providerInstanceId: instanceId })).status,
      ).toBe(400);
    } finally {
      await broker.close();
    }
  });

  it("keeps a sync bucket's key pair out of reach of a provider instance with the same id", async () => {
    const credentialRef = randomUUID();
    const providers = memoryStore();
    const deviceKeys = memoryStore();
    const bucketKeys = memoryStore();
    const broker = await startCredentialBroker(
      providers,
      undefined,
      undefined,
      deviceKeys,
      bucketKeys,
    );
    try {
      const call = async (path: string, body: Record<string, string>) =>
        broker.fetchForTest(
          brokerRequest(broker.url, broker.token, path, { body: JSON.stringify(body) }),
        );
      expect(
        (
          await call("/v1/replica-store-credentials/set", {
            credentialRef,
            credential: "bucket-key-pair",
          })
        ).status,
      ).toBe(200);

      // The provider and device-key routes name the same UUID and reach other stores.
      expect(
        (await call("/v1/credentials/resolve", { providerInstanceId: credentialRef })).status,
      ).toBe(404);
      expect(
        await (await call("/v1/credentials/has", { providerInstanceId: credentialRef })).json(),
      ).toEqual({ present: false });
      expect(
        (
          await call("/v1/credentials/set", {
            providerInstanceId: credentialRef,
            credential: "provider-overwrite",
          })
        ).status,
      ).toBe(200);
      expect(
        (await call("/v1/credentials/delete", { providerInstanceId: credentialRef })).status,
      ).toBe(200);
      expect(
        await (await call("/v1/replica-device-keys/has", { instanceId: credentialRef })).json(),
      ).toEqual({ present: false });
      expect(
        (await call("/v1/replica-device-keys/delete", { instanceId: credentialRef })).status,
      ).toBe(200);

      expect(await bucketKeys.resolve(credentialRef)).toBe("bucket-key-pair");
      expect(
        await (await call("/v1/replica-store-credentials/resolve", { credentialRef })).json(),
      ).toEqual({ credential: "bucket-key-pair" });
      // A provider-shaped or device-key-shaped body is not a bucket request.
      expect(
        (
          await call("/v1/replica-store-credentials/resolve", {
            providerInstanceId: credentialRef,
          })
        ).status,
      ).toBe(400);
      expect(
        (await call("/v1/replica-store-credentials/resolve", { instanceId: credentialRef })).status,
      ).toBe(400);
    } finally {
      await broker.close();
    }
  });

  it("keeps a public link's owner secret out of reach of the provider and sync key routes", async () => {
    const credentialRef = randomUUID();
    const linkSecrets = memoryStore();
    const broker = await startCredentialBroker(
      memoryStore(),
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
      linkSecrets,
    );
    try {
      const call = async (path: string, body: Record<string, string>) =>
        broker.fetchForTest(
          brokerRequest(broker.url, broker.token, path, { body: JSON.stringify(body) }),
        );
      expect(
        (
          await call("/v1/canvas-public-share-secrets/set", {
            credentialRef,
            credential: "owner-secret",
          })
        ).status,
      ).toBe(200);
      expect(
        (await call("/v1/credentials/resolve", { providerInstanceId: credentialRef })).status,
      ).toBe(404);
      expect((await call("/v1/replica-store-credentials/resolve", { credentialRef })).status).toBe(
        404,
      );
      expect(
        await (await call("/v1/canvas-public-share-secrets/resolve", { credentialRef })).json(),
      ).toEqual({ credential: "owner-secret" });
      expect(
        await (await call("/v1/canvas-public-share-secrets/delete", { credentialRef })).json(),
      ).toEqual({ deleted: true });
      expect(await linkSecrets.has(credentialRef)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("keeps a desktop provider's key out of reach of every other route that names the same id", async () => {
    const credentialRef = randomUUID();
    const desktopKeys = memoryStore();
    const broker = await startCredentialBroker(
      memoryStore(),
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      desktopKeys,
    );
    try {
      const call = async (path: string, body: Record<string, string>) =>
        broker.fetchForTest(
          brokerRequest(broker.url, broker.token, path, { body: JSON.stringify(body) }),
        );
      expect(
        (
          await call("/v1/desktop-provider-credentials/set", {
            credentialRef,
            credential: "desktop-api-key",
          })
        ).status,
      ).toBe(200);
      expect(
        (await call("/v1/credentials/resolve", { providerInstanceId: credentialRef })).status,
      ).toBe(404);
      for (const route of [
        "/v1/replica-store-credentials/resolve",
        "/v1/canvas-public-share-secrets/resolve",
      ]) {
        expect((await call(route, { credentialRef })).status).toBe(404);
      }
      expect(
        (await call("/v1/mcp-server-credentials/resolve", { secretId: credentialRef })).status,
      ).toBe(404);
      expect(
        await (await call("/v1/desktop-provider-credentials/resolve", { credentialRef })).json(),
      ).toEqual({ credential: "desktop-api-key" });
      expect(
        (
          await call("/v1/desktop-provider-credentials/resolve", {
            providerInstanceId: credentialRef,
          })
        ).status,
      ).toBe(400);
      expect(
        await (await call("/v1/desktop-provider-credentials/delete", { credentialRef })).json(),
      ).toEqual({ deleted: true });
      expect(await desktopKeys.has(credentialRef)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("keeps a hub's push credentials out of reach of every other route that names the same id", async () => {
    const credentialRef = randomUUID();
    const pushKeys = memoryStore();
    const broker = await startCredentialBroker(
      memoryStore(),
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      pushKeys,
    );
    try {
      const call = async (path: string, body: Record<string, string>) =>
        broker.fetchForTest(
          brokerRequest(broker.url, broker.token, path, { body: JSON.stringify(body) }),
        );
      expect(
        (await call("/v1/push-platform-credentials/set", { credentialRef, credential: "key" }))
          .status,
      ).toBe(200);
      expect(
        (await call("/v1/credentials/resolve", { providerInstanceId: credentialRef })).status,
      ).toBe(404);
      for (const route of [
        "/v1/desktop-provider-credentials/resolve",
        "/v1/replica-store-credentials/resolve",
      ]) {
        expect((await call(route, { credentialRef })).status).toBe(404);
      }
      expect(
        (await call("/v1/canvas-public-share-secrets/resolve", { credentialRef })).status,
      ).toBe(404);
      expect(
        (await call("/v1/mcp-server-credentials/resolve", { secretId: credentialRef })).status,
      ).toBe(404);
      expect(
        await (await call("/v1/push-platform-credentials/resolve", { credentialRef })).json(),
      ).toEqual({ credential: "key" });
      expect(
        await (await call("/v1/push-platform-credentials/delete", { credentialRef })).json(),
      ).toEqual({ deleted: true });
      expect(await pushKeys.has(credentialRef)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("keeps a web search backend's key in its own namespace and refuses callers without the broker token", async () => {
    const credentialRef = randomUUID();
    const searchKeys = memoryStore();
    const providerKeys = memoryStore();
    const broker = await startCredentialBroker(
      providerKeys,
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      undefined,
      memoryStore(),
      undefined,
      searchKeys,
    );
    try {
      const call = async (path: string, body: Record<string, string>, token = broker.token) =>
        broker.fetchForTest(brokerRequest(broker.url, token, path, { body: JSON.stringify(body) }));
      expect(
        (await call("/v1/web-search-credentials/set", { credentialRef, credential: "search-key" }))
          .status,
      ).toBe(200);
      expect(
        (await call("/v1/credentials/resolve", { providerInstanceId: credentialRef })).status,
      ).toBe(404);
      for (const route of [
        "/v1/desktop-provider-credentials/resolve",
        "/v1/push-platform-credentials/resolve",
      ]) {
        expect((await call(route, { credentialRef })).status).toBe(404);
      }
      expect(
        (await call("/v1/web-search-credentials/resolve", { credentialRef }, "wrong-token")).status,
      ).toBe(401);
      expect(
        (
          await broker.fetchForTest(
            brokerRequest(broker.url, broker.token, "/v1/web-search-credentials/resolve", {
              body: JSON.stringify({ credentialRef }),
            }),
            "192.0.2.10",
          )
        ).status,
      ).toBe(401);
      expect(
        (await call("/v1/web-search-credentials/resolve", { providerInstanceId: credentialRef }))
          .status,
      ).toBe(400);
      expect(
        await (await call("/v1/web-search-credentials/resolve", { credentialRef })).json(),
      ).toEqual({ credential: "search-key" });
      expect(
        await (await call("/v1/web-search-credentials/delete", { credentialRef })).json(),
      ).toEqual({ deleted: true });
      expect(await searchKeys.has(credentialRef)).toBe(false);
      expect(await providerKeys.has(credentialRef)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("answers the web search key routes as unknown when the host has no store for them", async () => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const response = await broker.fetchForTest(
        brokerRequest(broker.url, broker.token, "/v1/web-search-credentials/has", {
          body: JSON.stringify({ credentialRef: randomUUID() }),
        }),
      );
      expect(response.status).toBe(404);
    } finally {
      await broker.close();
    }
  });

  it("keeps a remembered thread secret in its own namespace and refuses callers without the broker token", async () => {
    const secretId = randomUUID();
    const threadSecrets = memoryStore();
    const providerKeys = memoryStore();
    const broker = await startCredentialBroker(
      providerKeys,
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      undefined,
      memoryStore(),
      undefined,
      memoryStore(),
      threadSecrets,
    );
    try {
      const call = async (path: string, body: Record<string, string>, token = broker.token) =>
        broker.fetchForTest(brokerRequest(broker.url, token, path, { body: JSON.stringify(body) }));
      expect(
        (await call("/v1/thread-secret-credentials/set", { secretId, credential: "remembered" }))
          .status,
      ).toBe(200);
      expect((await call("/v1/credentials/resolve", { providerInstanceId: secretId })).status).toBe(
        404,
      );
      for (const route of [
        "/v1/desktop-provider-credentials/resolve",
        "/v1/push-platform-credentials/resolve",
        "/v1/web-search-credentials/resolve",
      ]) {
        expect((await call(route, { credentialRef: secretId })).status).toBe(404);
      }
      expect(
        (await call("/v1/thread-secret-credentials/resolve", { secretId }, "wrong-token")).status,
      ).toBe(401);
      expect(
        (
          await broker.fetchForTest(
            brokerRequest(broker.url, broker.token, "/v1/thread-secret-credentials/resolve", {
              body: JSON.stringify({ secretId }),
            }),
            "192.0.2.10",
          )
        ).status,
      ).toBe(401);
      expect(
        (await call("/v1/thread-secret-credentials/resolve", { credentialRef: secretId })).status,
      ).toBe(400);
      expect(
        await (await call("/v1/thread-secret-credentials/resolve", { secretId })).json(),
      ).toEqual({ credential: "remembered" });
      expect(
        await (await call("/v1/thread-secret-credentials/delete", { secretId })).json(),
      ).toEqual({ deleted: true });
      expect(await threadSecrets.has(secretId)).toBe(false);
      expect(await providerKeys.has(secretId)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("keeps a thread secret and an MCP server secret with the same id apart", async () => {
    const secretId = randomUUID();
    const threadSecrets = memoryStore();
    const mcpSecrets = memoryStore();
    const broker = await startCredentialBroker(
      memoryStore(),
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
      memoryStore(),
      mcpSecrets,
      memoryStore(),
      memoryStore(),
      undefined,
      memoryStore(),
      undefined,
      memoryStore(),
      threadSecrets,
    );
    try {
      const call = async (path: string, body: Record<string, string>) =>
        broker.fetchForTest(
          brokerRequest(broker.url, broker.token, path, { body: JSON.stringify(body) }),
        );
      await call("/v1/thread-secret-credentials/set", { secretId, credential: "thread-value" });
      expect(
        await (await call("/v1/mcp-server-credentials/resolve", { secretId })).json(),
      ).not.toEqual({ credential: "thread-value" });
      expect(await mcpSecrets.has(secretId)).toBe(false);
      await call("/v1/mcp-server-credentials/set", { secretId, credential: "mcp-value" });
      expect(
        await (await call("/v1/thread-secret-credentials/resolve", { secretId })).json(),
      ).toEqual({ credential: "thread-value" });
      await call("/v1/mcp-server-credentials/delete", { secretId });
      expect(await threadSecrets.has(secretId)).toBe(true);
      await call("/v1/thread-secret-credentials/delete", { secretId });
      expect(await threadSecrets.has(secretId)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("answers the thread secret routes as unknown when the host has no store for them", async () => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const response = await broker.fetchForTest(
        brokerRequest(broker.url, broker.token, "/v1/thread-secret-credentials/has", {
          body: JSON.stringify({ secretId: randomUUID() }),
        }),
      );
      expect(response.status).toBe(404);
    } finally {
      await broker.close();
    }
  });

  it("keeps cloud machine credentials isolated in their own namespace", async () => {
    const credentialRef = randomUUID();
    const providerKeys = memoryStore();
    const desktopKeys = memoryStore();
    const cloudMachineKeys = memoryStore();
    const broker = await startCredentialBroker(
      providerKeys,
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      desktopKeys,
      memoryStore(),
      undefined,
      memoryStore(),
      undefined,
      memoryStore(),
      memoryStore(),
      cloudMachineKeys,
    );
    try {
      const call = async (path: string, body: Record<string, string>, token = broker.token) =>
        broker.fetchForTest(brokerRequest(broker.url, token, path, { body: JSON.stringify(body) }));
      expect(
        (
          await call("/v1/cloud-machine-credentials/set", {
            credentialRef,
            credential: "cloud-key",
          })
        ).status,
      ).toBe(200);
      expect(
        await (await call("/v1/cloud-machine-credentials/has", { credentialRef })).json(),
      ).toEqual({ present: true });
      expect(
        await (await call("/v1/cloud-machine-credentials/resolve", { credentialRef })).json(),
      ).toEqual({ credential: "cloud-key" });
      // Provider and desktop-provider namespaces cannot read the same UUID.
      expect(
        (await call("/v1/credentials/resolve", { providerInstanceId: credentialRef })).status,
      ).toBe(404);
      expect(
        (await call("/v1/desktop-provider-credentials/resolve", { credentialRef })).status,
      ).toBe(404);
      expect(
        (await call("/v1/cloud-machine-credentials/resolve", { credentialRef }, "wrong")).status,
      ).toBe(401);
      expect(
        await (await call("/v1/cloud-machine-credentials/delete", { credentialRef })).json(),
      ).toEqual({ deleted: true });
      expect(await cloudMachineKeys.has(credentialRef)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("keeps an Octant Connect key apart from every other credential", async () => {
    const credentialRef = randomUUID();
    const others = Array.from({ length: 11 }, memoryStore);
    const [provider, device, bucket, share, mcp, desktop, push, ssh, search, thread, cloud] =
      others;
    const connectKeys = memoryStore();
    const broker = await startCredentialBroker(
      provider!,
      undefined,
      undefined,
      device,
      bucket,
      share,
      mcp,
      desktop,
      push,
      undefined,
      ssh,
      undefined,
      search,
      thread,
      cloud,
      connectKeys,
    );
    try {
      const call = async (path: string, body: Record<string, string>, token = broker.token) =>
        broker.fetchForTest(brokerRequest(broker.url, token, path, { body: JSON.stringify(body) }));
      const stored = await call("/v1/connect-keys/set", { credentialRef, credential: "a-key" });
      expect(stored.status).toBe(200);
      expect(await (await call("/v1/connect-keys/resolve", { credentialRef })).json()).toEqual({
        credential: "a-key",
      });
      expect((await call("/v1/connect-keys/resolve", { credentialRef }, "wrong")).status).toBe(401);
      expect(await Promise.all(others.map((store) => store.has(credentialRef)))).not.toContain(
        true,
      );
      expect(await (await call("/v1/connect-keys/delete", { credentialRef })).json()).toEqual({
        deleted: true,
      });
      expect(await connectKeys.has(credentialRef)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("gives out an SSH key's public line and signs only its logins, never the key", async () => {
    const serverId = randomUUID();
    const sshKeys = memoryStore();
    const broker = await startCredentialBroker(
      memoryStore(),
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      memoryStore(),
      undefined,
      sshKeys,
    );
    try {
      const call = async (path: string, body: Record<string, string>) =>
        broker.fetchForTest(
          brokerRequest(broker.url, broker.token, path, { body: JSON.stringify(body) }),
        );
      expect((await call("/v1/ssh-keys/public", { serverId })).status).toBe(404);
      const ensured = (await (await call("/v1/ssh-keys/ensure", { serverId })).json()) as {
        readonly publicKey: string;
      };
      expect(ensured.publicKey).toMatch(/^ssh-ed25519 /);
      expect(await (await call("/v1/ssh-keys/public", { serverId })).json()).toEqual(ensured);
      // No route of any namespace reads the stored key back.
      expect((await call("/v1/ssh-keys/resolve", { serverId })).status).toBe(404);
      expect((await call("/v1/credentials/resolve", { providerInstanceId: serverId })).status).toBe(
        404,
      );
      const answer = await call("/v1/ssh-keys/sign", {
        serverId,
        data: Buffer.from("not a login").toString("base64"),
      });
      expect(answer.status).toBe(403);
      expect(JSON.stringify(await answer.json())).not.toContain("PRIVATE KEY");
      expect((await call("/v1/ssh-keys/sign", { serverId })).status).toBe(400);
      expect(await (await call("/v1/ssh-keys/delete", { serverId })).json()).toEqual({
        deleted: true,
      });
      expect(await sshKeys.has(serverId)).toBe(false);
    } finally {
      await broker.close();
    }
  });

  it("replaces and deletes a sync bucket's key pair", async () => {
    const credentialRef = randomUUID();
    const broker = await startCredentialBroker(
      memoryStore(),
      undefined,
      undefined,
      memoryStore(),
      memoryStore(),
    );
    try {
      const call = async (path: string, body: Record<string, string>) =>
        broker.fetchForTest(
          brokerRequest(broker.url, broker.token, path, { body: JSON.stringify(body) }),
        );
      await call("/v1/replica-store-credentials/set", { credentialRef, credential: "first" });
      expect(
        await (
          await call("/v1/replica-store-credentials/set", { credentialRef, credential: "second" })
        ).json(),
      ).toEqual({ stored: true });
      expect(
        await (await call("/v1/replica-store-credentials/resolve", { credentialRef })).json(),
      ).toEqual({ credential: "second" });

      expect(
        await (await call("/v1/replica-store-credentials/delete", { credentialRef })).json(),
      ).toEqual({ deleted: true });
      expect(
        await (await call("/v1/replica-store-credentials/has", { credentialRef })).json(),
      ).toEqual({ present: false });
      expect((await call("/v1/replica-store-credentials/resolve", { credentialRef })).status).toBe(
        404,
      );
    } finally {
      await broker.close();
    }
  });

  it("does not serve sync bucket routes when the host gave the broker no store for them", async () => {
    const broker = await startCredentialBroker(memoryStore(), undefined, undefined, memoryStore());
    try {
      const response = await broker.fetchForTest(
        brokerRequest(broker.url, broker.token, "/v1/replica-store-credentials/has", {
          body: JSON.stringify({ credentialRef: randomUUID() }),
        }),
      );
      expect(response.status).toBe(404);
    } finally {
      await broker.close();
    }
  });

  it("does not serve device-key routes when the host gave the broker no device-key store", async () => {
    const broker = await startCredentialBroker(memoryStore());
    try {
      const response = await broker.fetchForTest(
        brokerRequest(broker.url, broker.token, "/v1/replica-device-keys/has", {
          body: JSON.stringify({ instanceId: randomUUID() }),
        }),
      );
      expect(response.status).toBe(404);
    } finally {
      await broker.close();
    }
  });
});
