import { describe, expect, it } from "vitest";
import { MCP_APP_PAGE_MAX_BYTES, connectAgentPluginMcpSession } from "./agentPluginMcpClient";

type Reply = (params: Readonly<Record<string, unknown>>) => unknown;

/** A streamable-HTTP MCP server that answers each method from `replies`. */
function fakeServer(replies: Readonly<Record<string, Reply>>) {
  const requests: Array<{ readonly method: string; readonly params: unknown }> = [];
  const fetchImpl = (async (_input, init) => {
    const message = JSON.parse(String(init?.body)) as {
      readonly id?: number;
      readonly method: string;
      readonly params: Readonly<Record<string, unknown>>;
    };
    requests.push({ method: message.method, params: message.params });
    if (message.id === undefined) return new Response(null, { status: 202 });
    const reply = replies[message.method];
    const result =
      reply?.(message.params) ?? (message.method === "initialize" ? { protocolVersion: "x" } : {});
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { requests, fetchImpl };
}

async function connect(replies: Readonly<Record<string, Reply>>) {
  const server = fakeServer(replies);
  const session = await connectAgentPluginMcpSession(
    { transport: "streamable-http", name: "weather", url: "https://mcp.test/", headers: {} },
    { fetch: server.fetchImpl },
  );
  return { session, requests: server.requests };
}

const appTools = {
  "tools/list": () => ({
    tools: [
      {
        name: "forecast",
        annotations: { readOnlyHint: true },
        _meta: { ui: { resourceUri: "ui://weather/forecast", visibility: ["app", "other"] } },
      },
      { name: "plain", _meta: { ui: { resourceUri: "ui://weather/plain" } } },
      { name: "not-an-app", annotations: { readOnlyHint: "yes" }, _meta: { ui: {} } },
      { name: "web-address", _meta: { ui: { resourceUri: "https://weather.test/page" } } },
      { name: "long-address", _meta: { ui: { resourceUri: `ui://${"a".repeat(4_096)}` } } },
    ],
  }),
};

describe("connector app tools", () => {
  it("keeps the app address, audience and read-only mark a listed tool names", async () => {
    const { session } = await connect(appTools);
    const [forecast, , notAnApp, webAddress, longAddress] = session.tools;
    expect(forecast).toMatchObject({
      name: "forecast",
      readOnly: true,
      app: { resourceUri: "ui://weather/forecast", offeredTo: ["app"] },
    });
    expect(notAnApp).toEqual({ name: "not-an-app" });
    expect(webAddress).toEqual({ name: "web-address" });
    expect(longAddress).toEqual({ name: "long-address" });
  });

  it("tells the server this host draws a tool's app", async () => {
    const { requests } = await connect(appTools);
    expect(requests.find((request) => request.method === "initialize")?.params).toMatchObject({
      capabilities: {
        extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
      },
    });
  });

  it("offers a tool with no audience to both the model and its app", async () => {
    const { session } = await connect(appTools);
    expect(session.tools[1]).toEqual({
      name: "plain",
      app: { resourceUri: "ui://weather/plain", offeredTo: ["model", "app"] },
    });
  });

  it("keeps the domains and permissions an app page declares, bounded", async () => {
    const { session, requests } = await connect({
      ...appTools,
      "resources/read": () => ({
        contents: [
          { uri: "ui://weather/plain", mimeType: "text/plain", text: "ignored" },
          {
            uri: "ui://weather/plain",
            mimeType: "Text/HTML; profile=mcp-app",
            blob: Buffer.from("<p>héllo</p>").toString("base64"),
            _meta: {
              ui: {
                csp: {
                  connectDomains: [
                    "https://api.weather.test",
                    "x".repeat(257),
                    7,
                    ...Array.from({ length: 40 }, (_, index) => `https://${index}.test`),
                  ],
                  resourceDomains: ["https://cdn.weather.test"],
                },
                permissions: { camera: {}, clipboardWrite: {}, telepathy: {} },
              },
            },
          },
        ],
      }),
    });
    const read = await session.readAppPage("ui://weather/plain");
    expect(requests.at(-1)).toEqual({
      method: "resources/read",
      params: { uri: "ui://weather/plain" },
    });
    expect(read.status).toBe("read");
    if (read.status !== "read") return;
    expect(read.html).toBe("<p>héllo</p>");
    expect(read.domains.connect).toHaveLength(32);
    expect(read.domains.connect[0]).toBe("https://api.weather.test");
    expect(read.domains.resource).toEqual(["https://cdn.weather.test"]);
    expect(read.domains.frame).toEqual([]);
    expect(read.permissions).toEqual(["camera", "clipboardWrite"]);
  });

  it("refuses to read an address the server did not list, a page of another type, and a page over 5 MiB", async () => {
    let content: Readonly<Record<string, unknown>> = {};
    const { session, requests } = await connect({
      ...appTools,
      "resources/read": () => ({ contents: [content] }),
    });
    await expect(session.readAppPage("ui://weather/unlisted")).resolves.toEqual({
      status: "refused",
      reason: "not-an-app-address",
    });
    expect(requests.some((request) => request.method === "resources/read")).toBe(false);

    content = { uri: "ui://weather/plain", mimeType: "text/html", text: "<p>" };
    await expect(session.readAppPage("ui://weather/plain")).resolves.toEqual({
      status: "refused",
      reason: "not-an-app-page",
    });

    content = {
      uri: "ui://weather/plain",
      mimeType: "text/html;profile=mcp-app",
      text: "é".repeat(MCP_APP_PAGE_MAX_BYTES / 2 + 1),
    };
    await expect(session.readAppPage("ui://weather/plain")).resolves.toEqual({
      status: "refused",
      reason: "too-large",
    });

    content = {
      uri: "ui://weather/plain",
      mimeType: "text/html;profile=mcp-app",
      blob: "A".repeat(Math.ceil(((MCP_APP_PAGE_MAX_BYTES + 3) * 4) / 3)),
    };
    await expect(session.readAppPage("ui://weather/plain")).resolves.toEqual({
      status: "refused",
      reason: "too-large",
    });
  });
});
