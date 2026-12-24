import { describe, expect, it, vi } from "vitest";
import { google } from "../docs/design/fixtures/cloud-document-access.json";
import { GOOGLE_WORKSPACE_SERVICES } from "../packages/domain/src/googleWorkspaceConnectors";
import {
  connectorCatalog,
  type ConnectorCatalogEntry,
} from "../packages/domain/src/connectorCatalog";
import { probeConnector, probeGoogleDiscovery, type ProbeFetch } from "./check-connector-catalog";

type Route = {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
};

function fakeNetwork(routes: Record<string, Route>): ProbeFetch {
  return async (url) => {
    const route = routes[url] ?? { status: 404 };
    return new Response(route.body === undefined ? null : JSON.stringify(route.body), {
      status: route.status,
      headers: route.headers ?? {},
    });
  };
}

const signIn: ConnectorCatalogEntry = {
  id: "example",
  displayName: "Example",
  description: "An example service.",
  category: "business",
  url: "https://mcp.example.com/mcp",
  docs: "https://example.com/docs/mcp",
  auth: { kind: "sign-in" },
};

const challenge: Route = {
  status: 401,
  headers: {
    "www-authenticate":
      'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"',
  },
};
const resource: Route = {
  status: 200,
  body: { authorization_servers: ["https://auth.example.com"] },
};
const mcpAnswer: Route = {
  status: 200,
  body: { jsonrpc: "2.0", id: 1, result: {} },
  headers: { "content-type": "application/json" },
};
const metadataUrl = "https://auth.example.com/.well-known/oauth-authorization-server";

describe("the connector catalog probe", () => {
  it("passes a sign-in server that challenges and publishes PKCE and registration", async () => {
    const result = await probeConnector(
      signIn,
      fakeNetwork({
        [signIn.url]: challenge,
        "https://mcp.example.com/.well-known/oauth-protected-resource/mcp": resource,
        [metadataUrl]: {
          status: 200,
          body: {
            code_challenge_methods_supported: ["S256"],
            registration_endpoint: "https://auth.example.com/register",
          },
        },
        [signIn.docs]: { status: 200 },
      }),
    );
    expect(result).toEqual({ status: "ok", id: "example" });
  });

  it("refuses an open sign-in server without registration, but not one that needs a registered client", async () => {
    const routes = {
      [signIn.url]: challenge,
      "https://mcp.example.com/.well-known/oauth-protected-resource/mcp": resource,
      [metadataUrl]: { status: 200, body: { code_challenge_methods_supported: ["S256"] } },
      [signIn.docs]: { status: 200 },
    };
    expect(await probeConnector(signIn, fakeNetwork(routes))).toMatchObject({
      status: "refused",
      reason: expect.stringContaining("no dynamic client registration"),
    });
    const registered: ConnectorCatalogEntry = {
      ...signIn,
      auth: { kind: "sign-in", clientSetup: "registered" },
    };
    expect(await probeConnector(registered, fakeNetwork(routes))).toEqual({
      status: "ok",
      id: "example",
    });
  });

  it("refuses a key server that answers without a key and a docs page that is gone", async () => {
    const keyed: ConnectorCatalogEntry = {
      ...signIn,
      auth: { kind: "key", header: "Authorization", keyPage: "https://example.com/keys" },
    };
    expect(
      await probeConnector(
        keyed,
        fakeNetwork({ [keyed.url]: mcpAnswer, [keyed.docs]: { status: 200 } }),
      ),
    ).toMatchObject({
      status: "refused",
      reason: expect.stringContaining("expected 401 without a key"),
    });
    expect(
      await probeConnector(
        keyed,
        fakeNetwork({ [keyed.url]: { status: 401 }, [keyed.docs]: { status: 404 } }),
      ),
    ).toMatchObject({ status: "refused", reason: "docs page answered 404" });
  });

  it("refuses an open server whose address now serves a web page", async () => {
    const open: ConnectorCatalogEntry = { ...signIn, auth: { kind: "none" } };
    expect(
      await probeConnector(
        open,
        fakeNetwork({
          [open.url]: { status: 200, headers: { "content-type": "text/html" } },
          [open.docs]: { status: 200 },
        }),
      ),
    ).toMatchObject({ status: "refused", reason: expect.stringContaining("no MCP answer") });
  });

  it("notes a docs page behind a bot wall without failing the entry", async () => {
    const open: ConnectorCatalogEntry = { ...signIn, auth: { kind: "none" } };
    expect(
      await probeConnector(
        open,
        fakeNetwork({ [open.url]: mcpAnswer, [open.docs]: { status: 403 } }),
      ),
    ).toEqual({ status: "ok", id: "example", note: "docs answered 403 to the probe" });
  });
});

describe("credential-free Google discovery", () => {
  it.each(GOOGLE_WORKSPACE_SERVICES)(
    "lists every $displayName page without invoking a tool",
    async (service) => {
      const calls: string[] = [];
      const result = await probeGoogleDiscovery(service.resource, async (url, init) => {
        const message = JSON.parse(String(init?.body));
        const headers = new Headers(init?.headers);
        expect(url).toBe(service.resource);
        expect(init?.method).toBe("POST");
        expect(init?.redirect).toBe("error");
        expect(init?.credentials).toBe("omit");
        expect(headers.has("authorization")).toBe(false);
        expect(headers.has("cookie")).toBe(false);
        expect(headers.get("mcp-method")).toBe(message.method);
        expect(headers.get("mcp-protocol-version")).toBe(
          google.metadata["io.modelcontextprotocol/protocolVersion"],
        );
        expect(message.params._meta).toEqual(google.metadata);
        calls.push(message.method);
        return Response.json({
          jsonrpc: "2.0",
          id: message.id,
          result: google.posts[calls.length - 1]?.result,
        });
      });
      expect(result).toMatchObject({
        status: "ok",
        id: service.id,
        note: expect.stringContaining("1 tool"),
      });
      expect(calls).toEqual(["server/discover", "tools/list", "tools/list"]);
    },
  );

  it.each(["valid", "wrong-resource", "wrong-issuer", "missing-scope"] as const)(
    "uses fixed metadata addresses on the full Google probe (%s)",
    async (profile) => {
      const drive = connectorCatalog().find((entry) => entry.url === google.resource);
      if (!drive) throw new Error("Drive is absent from the catalog.");
      const contacted: string[] = [];
      const issuer = "https://accounts.google.com";
      const protectedUrl =
        "https://drivemcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1";
      const metadataUrl = issuer + "/.well-known/openid-configuration";
      const result = await probeConnector(drive, async (url, init) => {
        contacted.push(url);
        if (url === drive.docs) return new Response();
        expect(init?.redirect).toBe("error");
        if (url === google.resource) {
          const { id, method } = JSON.parse(String(init?.body));
          expect(method).toBe(google.posts[id - 1]?.method);
          return Response.json({ jsonrpc: "2.0", id, result: google.posts[id - 1]?.result });
        }
        if (url === protectedUrl) {
          return Response.json({
            resource: profile === "wrong-resource" ? google.resource + "/" : google.resource,
            authorization_servers: [
              profile === "wrong-issuer" ? "https://other.invalid" : issuer + "/",
            ],
            scopes_supported:
              profile === "missing-scope"
                ? ["https://www.googleapis.com/auth/drive.file"]
                : [
                    "https://www.googleapis.com/auth/drive.file",
                    "https://www.googleapis.com/auth/drive.readonly",
                  ],
          });
        }
        if (url === metadataUrl) {
          return Response.json({
            issuer,
            authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
            token_endpoint: "https://oauth2.googleapis.com/token",
            code_challenge_methods_supported: ["S256"],
          });
        }
        throw new Error("Unexpected probe destination.");
      });
      expect(result.status).toBe(profile === "valid" ? "ok" : "refused");
      expect(contacted).toEqual([
        google.resource,
        google.resource,
        google.resource,
        protectedUrl,
        ...(profile === "valid" ? [metadataUrl, drive.docs] : []),
      ]);
    },
  );

  it.each(["https://gmailmcp.googleapis.com/mcp/v1", "https://other.invalid/mcp/v1"])(
    "rejects a Drive entry pointing to %s before any discovery",
    async (url) => {
      const fetcher = vi.fn();
      const entry = { ...signIn, id: "google-drive", url };
      await expect(probeConnector(entry, fetcher)).resolves.toMatchObject({ status: "refused" });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it("rejects unknown addresses before the probe can send a request", async () => {
    const fetcher = vi.fn();
    await expect(probeGoogleDiscovery(google.resource + "?other", fetcher)).resolves.toMatchObject({
      status: "refused",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("reports refused discovery without disclosing remote content", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "private data" } }),
    );
    const result = await probeGoogleDiscovery(google.resource, fetcher);
    expect(result).toMatchObject({ status: "refused", id: "google-drive" });
    expect(JSON.stringify(result)).not.toContain("private data");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects an empty catalogue and never calls a tool", async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      const { id } = JSON.parse(String(init?.body));
      return Response.json({
        jsonrpc: "2.0",
        id,
        result: id === 1 ? google.posts[0]?.result : { tools: [] },
      });
    });
    await expect(probeGoogleDiscovery(google.resource, fetcher)).resolves.toMatchObject({
      status: "refused",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
