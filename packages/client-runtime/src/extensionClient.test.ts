import { describe, expect, it, vi } from "vitest";
import { createExtensionClient, ExtensionClientFailure } from "./extensionClient";

const capability = "window-capability";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("extension client", () => {
  it("bounds a never-settling MCP sign-in response without replaying it or adopting a late response", async () => {
    vi.useFakeTimers();
    const held = Promise.withResolvers<Response>();
    let calls = 0;
    let signal: AbortSignal | null | undefined;
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1:9",
      windowCapability: capability,
      fetch: async (_input, init) => {
        signal = init?.signal;
        return calls++ === 0 ? held.promise : response({ kind: "signed-out" });
      },
    });
    const target = {
      extensionId: "44000000-0000-4000-8000-000000000002" as never,
      componentId: "mcp-fixture" as never,
    };
    let observed: unknown;
    const pending = client.mcpServerSignIn({ kind: "sign-out", ...target }).catch((error) => {
      observed = error;
    });
    try {
      await vi.advanceTimersByTimeAsync(30_001);
      await pending;
      expect(observed).toBeInstanceOf(ExtensionClientFailure);
      expect(observed).toMatchObject({ category: "unavailable" });
      expect(signal?.aborted).toBe(true);
      expect(calls).toBe(1);
      held.resolve(response({ kind: "signed-in", issuer: "late.example" }));
      await Promise.resolve();
      expect(observed).toBeInstanceOf(ExtensionClientFailure);
      expect(await client.mcpServerSignIn({ kind: "status", ...target })).toEqual({
        kind: "signed-out",
      });
      expect(calls).toBe(2);
    } finally {
      held.resolve(response({ kind: "signed-out" }));
      await pending;
      vi.useRealTimers();
    }
  });
  it("resolves only an opaque local native skill receipt without installing or changing settings", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return response({ folderPath: "/tmp/skills" });
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });
    const abort = new AbortController();
    expect(await client.resolveSkillFolder?.("R".repeat(43), abort.signal)).toBe("/tmp/skills");
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1/api/extensions/skill-folder-selection",
        init: {
          method: "POST",
          headers: { "x-octant-window-capability": capability, "content-type": "application/json" },
          body: JSON.stringify({ receiptId: "R".repeat(43) }),
          signal: abort.signal,
        },
      },
    ]);
    const remote = createExtensionClient({
      baseUrl: "https://remote.example",
      fetch,
      windowCapability: capability,
    });
    await expect(remote.resolveSkillFolder?.("R".repeat(43))).rejects.toBeInstanceOf(
      ExtensionClientFailure,
    );
    expect(calls).toHaveLength(1);
  });
  it("resolves only an opaque local native worktree folder receipt and refuses remote origins", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return response({ folderPath: "/Volumes/Data/Worktrees" });
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });
    const abort = new AbortController();
    expect(await client.resolveWorktreeFolder?.("W".repeat(43), abort.signal)).toBe(
      "/Volumes/Data/Worktrees",
    );
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1/api/extensions/worktree-folder-selection",
        init: {
          method: "POST",
          headers: { "x-octant-window-capability": capability, "content-type": "application/json" },
          body: JSON.stringify({ receiptId: "W".repeat(43) }),
          signal: abort.signal,
        },
      },
    ]);
    const remote = createExtensionClient({
      baseUrl: "https://remote.example",
      fetch,
      windowCapability: capability,
    });
    await expect(remote.resolveWorktreeFolder?.("W".repeat(43))).rejects.toBeInstanceOf(
      ExtensionClientFailure,
    );
    expect(calls).toHaveLength(1);
  });
  it("routes catalog, preview, inspect, lifecycle, and snapshot requests through the typed API", async () => {
    const urls: Array<string> = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      urls.push(new URL(String(input)).pathname);
      expect(init?.headers).toMatchObject({ "x-octant-window-capability": capability });
      if (urls.at(-1) === "/api/extensions/snapshot") {
        return response({
          sequence: 0,
          snapshotAt: "2026-07-28T12:00:00.000Z",
          packages: [],
          collisions: [],
        });
      }
      if (urls.at(-1) === "/api/extensions/catalog") {
        return response({ kind: "catalog-search-results", entries: [] });
      }
      if (urls.at(-1) === "/api/extensions/preview") {
        return response({
          kind: "package-preview",
          preview: { entry: catalogEntry(), review: packageReview(), diagnostics: [] },
        });
      }
      return response({
        kind: "package-inspected",
        preview: { entry: catalogEntry(), review: packageReview(), diagnostics: [] },
      });
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });
    const source = { kind: "local-folder", sourceRef: "fixture" } as never;

    await client.snapshot();
    await client.execute({ kind: "search-catalog", query: "fixture" });
    await client.execute({ kind: "preview-package", source });
    await client.execute({ kind: "inspect-package", source });
    await client.execute({ kind: "resolve-npm-package", packageName: "demo-plugin" });
    await client.execute({
      kind: "check-npm-update",
      extensionId: "44000000-0000-4000-8000-000000000002" as never,
    });
    await client.execute({
      kind: "uninstall-package",
      extensionId: "44000000-0000-4000-8000-000000000002" as never,
      packageId: "44000000-0000-4000-8000-000000000003" as never,
    });

    expect(urls).toEqual([
      "/api/extensions/snapshot",
      "/api/extensions/catalog",
      "/api/extensions/preview",
      "/api/extensions/inspect",
      "/api/extensions/npm",
      "/api/extensions/npm",
      "/api/extensions/lifecycle",
    ]);
  });

  it("keeps the HTTP status of a refused request so a caller can tell a missing route from a refusal", async () => {
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1:9",
      windowCapability: capability,
      fetch: async () => response({ error: "not found" }, 404),
    });
    await expect(client.snapshot()).rejects.toMatchObject({
      category: "invalid",
      httpStatus: 404,
    });
  });

  it("reports transport failures without exposing response content", async () => {
    const fetch: typeof globalThis.fetch = async () => response({ secret: "must-not-leak" }, 500);
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });

    await expect(client.snapshot()).rejects.toEqual(
      expect.objectContaining({
        name: "ExtensionClientFailure",
        category: "unavailable",
        message: "Extension request failed.",
      } satisfies Partial<ExtensionClientFailure>),
    );
  });

  it("submits only an opaque native-picker receipt for local plugin import", async () => {
    const receiptId = "R".repeat(43);
    const fetch: typeof globalThis.fetch = async (input, init) => {
      expect(new URL(String(input)).pathname).toBe("/api/extensions/import-local");
      expect(JSON.parse(String(init?.body))).toEqual({ receiptId });
      expect(String(init?.body)).not.toContain("/Users/");
      return response({
        kind: "package-inspected",
        preview: { entry: catalogEntry(), review: packageReview(), diagnostics: [] },
      });
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });

    await expect(client.importLocalPluginReceipt(receiptId)).resolves.toMatchObject({
      kind: "package-inspected",
    });
    await expect(client.importLocalPluginReceipt("/Users/demo/plugin")).rejects.toMatchObject({
      category: "invalid",
    });
  });

  it("synchronizes scoped effective state through the authenticated state route", async () => {
    const scope = {
      hostId: "local",
      mode: "code",
      projectId: null,
      threadId: null,
      providerFamily: "ollama",
    } as const;
    const catalogEpoch = `sha256:${"b".repeat(64)}`;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      expect(new URL(String(input)).pathname).toBe("/api/extensions/state");
      expect(init?.headers).toMatchObject({
        "content-type": "application/json",
        "x-octant-window-capability": capability,
      });
      expect(JSON.parse(String(init?.body))).toEqual({
        kind: "query-effective-state",
        commandVersion: 1,
        scope,
        expectedCatalogEpoch: catalogEpoch,
      });
      return response({
        kind: "extension-effective-state",
        snapshot: {
          sequence: 4,
          snapshotAt: "2026-07-28T12:00:00.000Z",
          scope,
          catalogEpoch,
          catalogStatus: "available",
          stale: false,
          packages: [],
          collisions: [],
        },
      });
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });

    await expect(
      client.effectiveState({ scope, expectedCatalogEpoch: catalogEpoch } as never),
    ).resolves.toMatchObject({ catalogEpoch, scope, stale: false });
  });

  it("forwards cancellation to extension command requests", async () => {
    const controller = new AbortController();
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      expect(init?.signal).toBe(controller.signal);
      return response({ kind: "skill-search-results", entries: [] });
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });

    await client.execute({ kind: "search-skills", query: "review" }, controller.signal);
  });

  it("lists and decides pending extension tool approvals", async () => {
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.kind === "list") return response([]);
      expect(body).toEqual({
        kind: "decide",
        approvalId: "44000000-0000-4000-8000-000000000010",
        decision: "denied",
      });
      return response({ accepted: true });
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });

    await expect(client.listToolApprovals()).resolves.toEqual([]);
    await expect(
      client.decideToolApproval({
        approvalId: "44000000-0000-4000-8000-000000000010",
        decision: "denied",
      }),
    ).resolves.toBe(true);
  });

  it("lists remembered tool approvals and revokes one, and can ask for nothing that adds one", async () => {
    const grantId = `sha256:${"b".repeat(64)}`;
    const grant = {
      grantId,
      projectId: "44000000-0000-4000-8000-000000000020",
      extensionId: "44000000-0000-4000-8000-000000000002",
      packageId: "44000000-0000-4000-8000-000000000003",
      componentId: "mcp-notes",
      mcpToolName: "search",
      version: "1.0.0",
      digest: `sha256:${"a".repeat(64)}`,
      definitionDigest: `sha256:${"c".repeat(64)}`,
      grantedAt: "2026-10-12T10:00:00.000Z",
    };
    const requests: Array<{ readonly url: string; readonly body: unknown }> = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body));
      requests.push({ url: String(input), body });
      return response(body.kind === "list" ? [grant] : { revoked: requests.length === 2 });
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1",
      fetch,
      windowCapability: capability,
    });

    await expect(client.listToolGrants()).resolves.toEqual([grant]);
    await expect(client.revokeToolGrant(grantId)).resolves.toBe(true);
    // Already gone: the grant is not there either way.
    await expect(client.revokeToolGrant(grantId)).resolves.toBe(false);
    expect(requests).toEqual([
      { url: "http://127.0.0.1/api/extensions/tool-grants", body: { kind: "list" } },
      { url: "http://127.0.0.1/api/extensions/tool-grants", body: { kind: "revoke", grantId } },
      { url: "http://127.0.0.1/api/extensions/tool-grants", body: { kind: "revoke", grantId } },
    ]);
    await expect(client.revokeToolGrant("not-a-grant-id")).rejects.toMatchObject({
      category: "invalid",
    });
    expect(requests).toHaveLength(3);
  });

  it("offers remembered tool approvals to a local window and to no other host", async () => {
    const calls: Array<string> = [];
    const fetch: typeof globalThis.fetch = async (input) => {
      calls.push(String(input));
      return response([]);
    };
    const local = createExtensionClient({
      baseUrl: "http://localhost:4100",
      fetch,
      windowCapability: capability,
    });
    const remote = createExtensionClient({
      baseUrl: "https://octant.example.net",
      fetch,
      windowCapability: capability,
    });

    expect(local.toolGrantsAvailable).toBe(true);
    expect(remote.toolGrantsAvailable).toBe(false);
    // Over a paired device's session the base URL only shapes the path, so
    // the host's word on the session decides, not the URL.
    const carried = { baseUrl: "http://127.0.0.1", fetch, windowCapability: "" };
    expect(
      createExtensionClient({ ...carried, session: { actsAsHostPerson: true } })
        .toolGrantsAvailable,
    ).toBe(true);
    const restricted = createExtensionClient({
      ...carried,
      session: { actsAsHostPerson: false },
    });
    expect(restricted.toolGrantsAvailable).toBe(false);
    await expect(restricted.listToolGrants()).rejects.toMatchObject({ category: "unavailable" });
    await expect(remote.listToolGrants()).rejects.toMatchObject({ category: "unavailable" });
    await expect(remote.revokeToolGrant(`sha256:${"b".repeat(64)}`)).rejects.toMatchObject({
      category: "unavailable",
    });
    expect(calls).toEqual([]);
  });
});

function catalogEntry() {
  return {
    extensionId: "44000000-0000-4000-8000-000000000002",
    packageId: "44000000-0000-4000-8000-000000000003",
    slug: "fixture",
    displayName: "Fixture",
    version: "1.0.0",
    digest: `sha256:${"a".repeat(64)}`,
    source: { kind: "local-folder", sourceRef: "fixture" },
  };
}

function packageReview() {
  return {
    provenance: {
      canonicalUrl: "https://example.com/fixture",
      publisher: "Example Publisher",
      reviewed: false,
    },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: { platforms: ["macos"], modes: ["code"], providerFamilies: [] },
    declaredCapabilities: ["mcp"],
    components: [
      {
        id: "server",
        kind: "mcp-server",
        displayName: "Server",
        declaredCapabilities: ["mcp"],
      },
    ],
  };
}
