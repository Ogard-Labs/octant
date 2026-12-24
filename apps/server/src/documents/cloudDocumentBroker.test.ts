import { randomUUID } from "node:crypto";
import {
  startCredentialBroker,
  type CredentialStore,
  CredentialStoreFailure,
} from "@octant/host-runtime";
import { describe, it, expect, vi } from "vitest";
import { createCloudDocumentBroker, type CloudDocumentConnect } from "./cloudDocumentBroker";

const input: CloudDocumentConnect = {
  route: "personal",
  service: "drive",
  offline: true,
  picker: true,
  windowId: randomUUID(),
  permission: "read-write",
  clientId: "app.apps.googleusercontent.com",
};
function store(): CredentialStore {
  const data = new Map<string, string>();
  return {
    has: async (id) => data.has(id),
    set: async (id, value) => void data.set(id, value),
    delete: async (id) => void data.delete(id),
    resolve: async (id) => {
      const value = data.get(id);
      if (value === undefined) throw new CredentialStoreFailure("missing");
      return value;
    },
  };
}
describe("host document broker client", () => {
  it("authenticates loopback requests, keeps grants out of generic credentials and restricts bearer access to the active generation", async () => {
    const scope = "https://www.googleapis.com/auth/drive.file";
    const issuer = "https://accounts.google.com";
    const provider: typeof fetch = Object.assign(
      async (url: RequestInfo | URL) => {
        switch (String(url)) {
          case "https://www.googleapis.com/discovery/v1/apis/drive/v3/rest?fields=id,rootUrl,servicePath,auth(oauth2(scopes))":
            return Response.json({
              id: "drive:v3",
              rootUrl: "https://www.googleapis.com/",
              servicePath: "drive/v3/",
              auth: { oauth2: { scopes: { [scope]: {} } } },
            });
          case issuer + "/.well-known/openid-configuration":
            return Response.json({
              issuer,
              authorization_endpoint: issuer + "/o/oauth2/v2/auth",
              token_endpoint: "https://oauth2.googleapis.com/token",
              code_challenge_methods_supported: ["S256"],
            });
          case "https://oauth2.googleapis.com/token":
            return Response.json({
              scope,
              access_token: "synthetic-access",
              refresh_token: "synthetic-refresh",
              token_type: "Bearer",
              expires_in: 300,
            });
          case "https://www.googleapis.com/drive/v3/about?fields=user(permissionId)":
            return Response.json({ user: { permissionId: "user123" } });
          default:
            throw new Error("Unexpected request");
        }
      },
      { preconnect: fetch.preconnect },
    );
    const documents = store();
    const providerStore = store();
    const broker = await startCredentialBroker(
      providerStore,
      undefined,
      { fetch: provider },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { store: documents, installationId: randomUUID() },
    );
    try {
      const dropped = new Set(["status", "receipt"]);
      const api = createCloudDocumentBroker({
        baseUrl: broker.url,
        token: broker.token,
        fetch: async (url, init) => {
          const response = await fetch(url, init);
          if (dropped.delete(new URL(String(url)).pathname.split("/").at(-1) ?? "")) {
            await response.body?.cancel();
            throw new Error("Reply lost");
          }
          return response;
        },
      });
      const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
        broker.fetchForTest(
          new Request(new URL(path, broker.url), {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-octant-credential-broker-token": broker.token,
              ...headers,
            },
            body: JSON.stringify(body),
          }),
        );
      expect(
        (await post("/v1/cloud-documents/start", input, { origin: "https://example.invalid" }))
          .status,
      ).toBe(401);
      expect(
        (
          await post("/v1/cloud-documents/start", input, {
            "x-octant-credential-broker-token": "wrong",
          })
        ).status,
      ).toBe(401);
      const begin = await api.start(input);
      if (!begin) throw new Error("Start refused");
      const auth = new URL(begin.authorizationUrl);
      expect(auth.searchParams.has("resource")).toBe(false);
      const url = new URL(auth.searchParams.get("redirect_uri") ?? "");
      url.searchParams.set("state", auth.searchParams.get("state") ?? "");
      url.searchParams.set("code", "synthetic-code");
      url.searchParams.set("picked_file_ids", "candidate");
      await fetch(url);
      expect(await api.status(begin.attemptId)).toEqual({ status: "pending" });
      expect(await api.list()).toEqual([]);
      const status = await api.status(begin.attemptId);
      expect(dropped.size).toBe(0);
      if (status.status !== "connected") throw new Error("Connect refused");
      const { connectionId, generation } = status.grant;
      expect(await documents.has(connectionId)).toBe(true);
      expect(await api.list()).toEqual([status.grant]);
      expect(JSON.stringify(status)).not.toMatch(/synthetic/);
      expect(await api.access(connectionId, generation + 1)).toBeUndefined();
      expect((await api.access(connectionId, generation))?.accessToken).toBe("synthetic-access");
      for (const operation of ["has", "set", "resolve", "delete"]) {
        const response = await post("/v1/credentials/" + operation, {
          providerInstanceId: connectionId,
          ...(operation === "set" ? { credential: "other" } : {}),
        });
        expect(await response.text()).not.toContain("synthetic");
      }
      expect(await documents.has(connectionId)).toBe(true);
      for (const operation of ["fetch", "access"]) {
        const response = await post("/v1/cloud-documents/" + operation, {
          connectionId,
          generation,
          url: "https://other.invalid",
        });
        expect(response.ok).toBe(false);
      }
      expect(await api.disconnect(connectionId)).toBe(true);
      expect(await api.access(connectionId, generation)).toBeUndefined();
      expect(await documents.has(connectionId)).toBe(false);
    } finally {
      await broker.close();
    }
  });
  it("retires a completed grant if cancellation wins the race with status delivery", async () => {
    const attemptId = randomUUID();
    const connectionId = randomUUID();
    const delayed = Promise.withResolvers<Response>();
    const calls: string[] = [];
    const api = createCloudDocumentBroker({
      baseUrl: "http://127.0.0.1:1234/",
      token: "private",
      fetch: async (url) => {
        const operation = new URL(String(url)).pathname.split("/").at(-1);
        calls.push(operation ?? "");
        if (operation === "start")
          return Response.json({
            attemptId,
            authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=x",
          });
        if (operation === "status") return delayed.promise;
        return Response.json(true);
      },
    });
    await api.start(input);
    const pending = api.status(attemptId);
    await api.cancel(attemptId);
    delayed.resolve(
      Response.json({
        status: "connected",
        candidates: ["file"],
        grant: {
          route: input.route,
          service: input.service,
          clientId: input.clientId,
          permission: input.permission,
          picker: true,
          offline: true,
          connectionId,
          account: "verified",
          generation: 1,
          scopes: ["https://www.googleapis.com/auth/drive.file"],
        },
      }),
    );
    expect(await pending).toEqual({ status: "cancelled" });
    expect(calls).toEqual(["start", "status", "cancel", "disconnect"]);
  });
  it.each([true, false])(
    "cleans up only the candidate after ambiguous receipts (deletion confirmed: %s)",
    async (deleted) => {
      const attemptId = randomUUID();
      const connectionId = randomUUID();
      const generation = 41;
      const receipts: unknown[] = [];
      const removals: unknown[] = [];
      const api = createCloudDocumentBroker({
        baseUrl: "http://127.0.0.1:1234/",
        token: "private",
        fetch: async (url, init) => {
          const operation = new URL(String(url)).pathname.split("/").at(-1);
          const body: unknown = JSON.parse(String(init?.body));
          if (operation === "start")
            return Response.json({
              attemptId,
              authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=x",
            });
          if (operation === "status")
            return Response.json({
              status: "connected",
              candidates: ["file"],
              grant: {
                route: input.route,
                service: input.service,
                clientId: input.clientId,
                permission: input.permission,
                picker: true,
                offline: true,
                connectionId,
                account: "verified",
                generation,
                scopes: ["https://www.googleapis.com/auth/drive.file"],
              },
            });
          if (operation === "receipt") receipts.push(body);
          if (operation === "disconnect") {
            removals.push(body);
            if (deleted) return Response.json(true);
          }
          throw new Error("Transport unavailable");
        },
      });
      await api.start(input);
      expect(await api.status(attemptId)).toEqual({
        status: "refused",
        ...(!deleted && { cleanupId: connectionId }),
      });
      expect(receipts).toEqual(
        Array(2).fill({ attemptId, windowId: input.windowId, connectionId, generation }),
      );
      expect(removals).toEqual([{ connectionId }]);
      expect(await api.status(attemptId)).toEqual({ status: "refused" });
    },
  );
  it("distinguishes an authoritative empty list from a failed, unreadable or incomplete answer", async () => {
    const fetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
    const api = createCloudDocumentBroker({
      baseUrl: "http://127.0.0.1:1234/",
      token: "private",
      fetch,
    });
    fetch
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json([], { status: 503 }))
      .mockResolvedValueOnce(Response.json([{}]))
      .mockRejectedValueOnce(new Error("unavailable"));
    expect(await api.list()).toEqual([]);
    for (let i = 0; i < 4; i++) expect(await api.list()).toBeUndefined();
  });
  it("never forwards the broker header off loopback or accepts a token in public status", async () => {
    const fetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () =>
        Response.json({
          attemptId: randomUUID(),
          authorizationUrl: "https://accounts.google.com",
          accessToken: "synthetic-access",
        }),
    );
    const unsafe = createCloudDocumentBroker({
      baseUrl: "https://example.invalid/",
      token: "private",
      fetch,
    });
    expect(await unsafe.start(input)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    const local = createCloudDocumentBroker({
      baseUrl: "http://127.0.0.1:1234/",
      token: "private",
      fetch,
    });
    expect(await local.start(input)).toBeUndefined();
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe("error");
  });
});
