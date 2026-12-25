import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { google } from "../../../../docs/design/fixtures/cloud-document-access.json";
import { readGoogleMcpForm } from "./googleMcpForm";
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

const driveLaunch = {
  transport: "streamable-http",
  name: "Drive",
  url: google.resource,
  headers: {},
} as const;

it("keeps discovery, each page, the wire name, confirmation and cancellation in sync", async () => {
  const stop = new AbortController();
  const posts: unknown[] = [];
  const fetchImpl = (async (url, init) => {
    expect(url).toBe(google.resource);
    expect(init?.redirect).toBe("error");
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    const message = JSON.parse(String(init?.body)) as { id?: number };
    posts.push({ headers: Object.fromEntries(headers.entries()), message });
    if (message.id === undefined) return new Response(null, { status: 202 });
    if (message.id === 5) {
      stop.abort();
      throw new DOMException("Interrupted", "AbortError");
    }
    return Response.json(
      { jsonrpc: "2.0", id: message.id, result: google.posts[message.id - 1]?.result },
      { headers: { "mcp-session-id": "ignored-by-stateless-profile" } },
    );
  }) as typeof fetch;
  const session = await connectAgentPluginMcpSession(driveLaunch, { fetch: fetchImpl });
  expect(session.tools).toEqual([{ name: "fixture_edit", inputSchema: { type: "object" } }]);
  await expect(session.callTool("mcp_drive_fixture_edit", {})).rejects.toThrow(/listed/);
  const args = { item: "doc-A", revision: "v1" };
  const result = await session.callTool("fixture_edit", args);
  const form = readGoogleMcpForm(result);
  if (!form) throw new Error("Missing Google confirmation.");
  await expect(
    session.callTool("fixture_edit", args, stop.signal, {
      requestState: form.requestState,
      choice: "ALLOW_ONCE",
    }),
  ).rejects.toThrow(/Interrupted/);
  await session.close();
  expect(posts).toEqual(
    google.posts.map((step) => ({
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-method": step.headers["Mcp-Method"],
        "mcp-protocol-version": google.metadata["io.modelcontextprotocol/protocolVersion"],
        ...("Mcp-Name" in step.headers ? { "mcp-name": step.headers["Mcp-Name"] } : {}),
      },
      message: {
        jsonrpc: "2.0",
        ...(step.id === undefined ? {} : { id: step.id }),
        method: step.method,
        params: { ...step.params, _meta: google.metadata },
      },
    })),
  );
});

it.each(["Gå", "=?base64?literal?=", "bad\nname"])(
  "quotes %j in the header and preserves the listed name on the wire",
  async (name) => {
    const seen: string[] = [];
    const fetchImpl = (async (_input, init) => {
      const message = JSON.parse(String(init?.body));
      const result =
        message.method === "server/discover"
          ? google.posts[0]?.result
          : message.method === "tools/list"
            ? { tools: [{ name, inputSchema: { type: "object" } }] }
            : { content: [] };
      if (message.method === "tools/call") {
        seen.push(message.params.name);
        expect(new Headers(init?.headers).get("mcp-name")).toBe(
          `=?base64?${Buffer.from(name).toString("base64")}?=`,
        );
      }
      return Response.json({ jsonrpc: "2.0", id: message.id, result });
    }) as typeof fetch;
    const session = await connectAgentPluginMcpSession(driveLaunch, { fetch: fetchImpl });
    await session.callTool(name, {});
    expect(seen).toEqual([name]);
    await session.close();
  },
);

it("rejects ambiguous names and pre-cancelled calls without blocking unrelated tools", async () => {
  const tools = ["edit", "read", "edit"].map((name) => ({ name, inputSchema: { type: "object" } }));
  const server = fakeServer({
    "server/discover": () => google.posts[0]?.result,
    "tools/list": () => ({ tools }),
    "tools/call": () => ({ content: [] }),
  });
  const session = await connectAgentPluginMcpSession(driveLaunch, { fetch: server.fetchImpl });
  await expect(session.callTool("edit", {})).rejects.toThrow(/listed exactly once/);
  await expect(session.callTool("read", {}, AbortSignal.abort())).rejects.toThrow(/interrupted/);
  await expect(session.callTool("read", {})).resolves.toEqual({ content: [] });
  expect(server.requests.map(({ method }) => method)).toEqual([
    "server/discover",
    "tools/list",
    "tools/call",
  ]);
  await session.close();
});

it("does not fall back to initialize when the Google discovery request fails", async () => {
  const requests: string[] = [];
  const fetchImpl = (async (_input, init) => {
    requests.push(JSON.parse(String(init?.body)).method);
    return new Response(null, { status: 400 });
  }) as typeof fetch;
  await expect(connectAgentPluginMcpSession(driveLaunch, { fetch: fetchImpl })).rejects.toThrow(
    /400/,
  );
  expect(requests).toEqual(["server/discover"]);
});

it("rejects a mismatched Google call reply and retires the session without replay", async () => {
  const ids: number[] = [];
  const fetchImpl = (async (_input, init) => {
    const { id } = JSON.parse(String(init?.body)) as { id: number };
    ids.push(id);
    return Response.json({
      jsonrpc: "2.0",
      id: id === 4 ? 3 : id,
      result: google.posts[id - 1]?.result,
    });
  }) as typeof fetch;
  const session = await connectAgentPluginMcpSession(driveLaunch, { fetch: fetchImpl });
  await expect(session.callTool("fixture_edit", {})).rejects.toThrow(/reply/);
  await expect(session.callTool("fixture_edit", {})).rejects.toThrow(/closed/);
  expect(ids).toEqual([1, 2, 3, 4]);
});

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

describe("stopping one MCP request", () => {
  it("tells a stdio server the request was cancelled, drops its late reply, and keeps the session", async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const seen: Array<{
      readonly id?: number;
      readonly method?: string;
      readonly params?: unknown;
    }> = [];
    const reply = (id: number | undefined, result: unknown) =>
      stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
    stdin.setEncoding("utf8");
    let buffered = "";
    stdin.on("data", (chunk: string) => {
      buffered += chunk;
      let newline = buffered.indexOf("\n");
      while (newline >= 0) {
        const message = JSON.parse(buffered.slice(0, newline)) as {
          readonly id?: number;
          readonly method?: string;
          readonly params?: { readonly name?: string };
        };
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf("\n");
        seen.push(message);
        if (message.method === "initialize") reply(message.id, { protocolVersion: "x" });
        if (message.method === "tools/list") {
          reply(message.id, { tools: [{ name: "slow" }, { name: "fast" }] });
        }
        if (message.method === "tools/call" && message.params?.name === "fast") {
          reply(message.id, { content: [{ type: "text", text: "fast" }] });
        }
      }
    });
    const session = await connectAgentPluginMcpSession(
      {
        transport: "stdio",
        name: "local",
        command: process.execPath,
        args: [],
        env: {},
        cwd: process.cwd(),
      },
      {
        stdioProcess: {
          start: async () => ({
            stdin,
            stdout,
            stop: async () => undefined,
            once: () => undefined,
          }),
        },
      },
    );
    const stop = new AbortController();
    const slow = session.callTool("slow", {}, stop.signal);
    await vi.waitFor(() =>
      expect(seen.some((message) => message.method === "tools/call")).toBe(true),
    );
    const asked = seen.find((message) => message.method === "tools/call");
    stop.abort();
    await expect(slow).rejects.toThrow(/interrupted/);
    await vi.waitFor(() =>
      expect(seen.find((message) => message.method === "notifications/cancelled")).toMatchObject({
        params: { requestId: asked?.id },
      }),
    );
    // The server answers anyway; the reply finds no one waiting and is dropped.
    reply(asked?.id, { content: [{ type: "text", text: "late" }] });
    expect(await session.callTool("fast", {})).toEqual({
      content: [{ type: "text", text: "fast" }],
    });
    await session.close();
  });

  it("tells an HTTP server the request was cancelled and keeps the session", async () => {
    const posted: Array<{
      readonly id?: number;
      readonly method: string;
      readonly params: unknown;
    }> = [];
    const fetchImpl = (async (_input, init) => {
      if ((init?.method ?? "GET") === "DELETE") return new Response(null, { status: 204 });
      const message = JSON.parse(String(init?.body)) as {
        readonly id?: number;
        readonly method: string;
        readonly params: { readonly name?: string };
      };
      posted.push(message);
      if (message.id === undefined) return new Response(null, { status: 202 });
      if (message.method === "tools/call" && message.params.name === "slow") {
        return await new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        );
      }
      const result =
        message.method === "initialize"
          ? { protocolVersion: "x" }
          : message.method === "tools/list"
            ? { tools: [{ name: "slow" }, { name: "fast" }] }
            : { content: [{ type: "text", text: "fast" }] };
      return Response.json({ jsonrpc: "2.0", id: message.id, result });
    }) as typeof fetch;
    const session = await connectAgentPluginMcpSession(
      { transport: "streamable-http", name: "weather", url: "https://mcp.test/", headers: {} },
      { fetch: fetchImpl },
    );
    const stop = new AbortController();
    const slow = session.callTool("slow", {}, stop.signal);
    await vi.waitFor(() =>
      expect(posted.some((message) => message.method === "tools/call")).toBe(true),
    );
    const asked = posted.find((message) => message.method === "tools/call");
    stop.abort();
    await expect(slow).rejects.toThrow();
    await vi.waitFor(() =>
      expect(posted.find((message) => message.method === "notifications/cancelled")).toMatchObject({
        params: { requestId: asked?.id },
      }),
    );
    expect(await session.callTool("fast", {})).toEqual({
      content: [{ type: "text", text: "fast" }],
    });
    await session.close();
  });
});
