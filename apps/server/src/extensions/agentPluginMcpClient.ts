import type { Readable, Writable } from "node:stream";
import type { AgentPluginsMcpLaunchSpec } from "@octant/plugin-host/agent-plugins";
import type { GoogleToolApprovalChoice } from "@octant/contracts/extension-rpc";
import { readBoundedResponseBody } from "./boundedResponseBody";
import { bearerResourceMetadata } from "./mcpAuthenticationChallenge";
import { googleMcpPost, usesGoogleMcp, validateGoogleMcpReply } from "./googleMcpProtocol";

export class McpHttpStatusError extends Error {
  constructor(
    readonly status: number,
    /**
     * The server refused `initialize` with an OAuth challenge that names its
     * resource metadata (RFC 9728), the first place sign-in discovery looks.
     * A bare 401 says only that something was refused, not that a sign-in
     * would help; a refusal of a later step is not one discovery's own
     * `initialize` probe would meet, so Sign in would find nothing to offer.
     */
    readonly signInOffered = false,
  ) {
    super(`MCP HTTP request failed with status ${status}.`);
    this.name = "McpHttpStatusError";
  }
}

export class McpJsonRpcError extends Error {
  constructor(readonly serverMessage: string) {
    super("MCP server returned an application error.");
    this.name = "McpJsonRpcError";
  }
}

/** Who a tool is offered to under the MCP Apps extension: the model, its app, or both. */
export type McpToolAudience = "model" | "app";

/** The interactive app a tool names: a `ui://` page on the same server. */
export interface McpToolApp {
  readonly resourceUri: string;
  readonly offeredTo: ReadonlyArray<McpToolAudience>;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: unknown;
  readonly app?: McpToolApp;
  /**
   * Who the tool is offered to, from its `_meta.ui.visibility`, whether or not
   * it names a page of its own: an app's helper tool names none. Absent means
   * both.
   */
  readonly offeredTo?: ReadonlyArray<McpToolAudience>;
  /** Only a tool that says so itself (`annotations.readOnlyHint`) is read-only. */
  readonly readOnly?: true;
}

/** The hosts an app page declares it reaches, each list bounded. */
export interface McpAppPageDomains {
  readonly connect: ReadonlyArray<string>;
  readonly resource: ReadonlyArray<string>;
  readonly frame: ReadonlyArray<string>;
}

export type McpAppPermission = "camera" | "microphone" | "geolocation" | "clipboardWrite";

export type McpAppPageRead =
  | {
      readonly status: "read";
      readonly html: string;
      readonly domains: McpAppPageDomains;
      readonly permissions: ReadonlyArray<McpAppPermission>;
    }
  | {
      readonly status: "refused";
      readonly reason: "not-an-app-address" | "not-an-app-page" | "too-large";
    };

/** A connector app page is its own page kind, bounded apart from design imports. */
export const MCP_APP_PAGE_MAX_BYTES = 5 * 1024 * 1024;
const MCP_APP_ADDRESS_MAX_BYTES = 4_096;
const MCP_APP_DOMAINS_MAX = 32;
const MCP_APP_DOMAIN_MAX_CHARS = 256;
const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";
const MCP_APPS_EXTENSION = "io.modelcontextprotocol/ui";
const MCP_APP_PERMISSIONS: ReadonlyArray<McpAppPermission> = [
  "camera",
  "microphone",
  "geolocation",
  "clipboardWrite",
];
/**
 * A 5 MiB page arrives base64-encoded or JSON-escaped inside one JSON-RPC
 * message, so a page read may carry more than the 4 MiB other messages are
 * held to. The page bound itself is checked on the decoded content.
 */
const MAX_MCP_APP_READ_MESSAGE_BYTES = 16 * 1024 * 1024;
const MAX_INTERRUPTED_LARGE_REPLIES = 4;

export interface AgentPluginMcpSession {
  readonly transport: "stdio" | "streamable-http";
  readonly name: string;
  readonly tools: ReadonlyArray<McpToolDefinition>;
  readonly googleApproval?: true;
  /**
   * Read the app page a listed tool names. Only an address one of `tools`
   * names is read, so the session never fetches a resource for an app the
   * server did not offer.
   */
  readAppPage(uri: string, signal?: AbortSignal): Promise<McpAppPageRead>;
  /**
   * A `resources/read` of any address on this server, for a connector app's
   * page; the message is bounded by `maxMessageBytes` and the result returned
   * as the server sent it.
   */
  readResource(uri: string, maxMessageBytes: number, signal?: AbortSignal): Promise<unknown>;
  callTool(
    name: string,
    args: unknown,
    signal?: AbortSignal,
    continuation?: { readonly requestState: string; readonly choice: GoogleToolApprovalChoice },
  ): Promise<unknown>;
  close(): Promise<void>;
}

export interface AgentPluginMcpStdioProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stop: () => Promise<void>;
  once(event: "exit", listener: () => void): unknown;
}

export interface AgentPluginMcpStdioProcessPort {
  start(
    launch: Extract<AgentPluginsMcpLaunchSpec, { transport: "stdio" }>,
    signal?: AbortSignal,
  ): Promise<AgentPluginMcpStdioProcess>;
}

const MAX_STDIO_MCP_MESSAGE_BYTES = 4 * 1024 * 1024;
const MAX_MCP_TOOL_PAGES = 16;
const MAX_MCP_TOOLS = 256;

/**
 * Open an MCP session using the declared Agent Plugins transport and complete
 * the initialize handshake + tools/list. Failures here are connection failures
 * for that server only.
 */
export async function connectAgentPluginMcpSession(
  launch: AgentPluginsMcpLaunchSpec,
  options: {
    readonly signal?: AbortSignal;
    readonly fetch?: typeof globalThis.fetch;
    readonly stdioProcess?: AgentPluginMcpStdioProcessPort;
    readonly cleanupTimeoutMs?: number;
    readonly onTransportClosed?: () => void;
  } = {},
): Promise<AgentPluginMcpSession> {
  if (launch.transport === "stdio") {
    if (options.stdioProcess === undefined) {
      throw new Error("MCP stdio requires the supervised extension runtime.");
    }
    return connectStdio(launch, options.stdioProcess, options.signal, options.onTransportClosed);
  }
  return connectStreamableHttp(
    launch,
    options.fetch ?? globalThis.fetch,
    options.signal,
    options.cleanupTimeoutMs,
    options.onTransportClosed,
  );
}

async function connectStdio(
  launch: Extract<AgentPluginsMcpLaunchSpec, { transport: "stdio" }>,
  processPort: AgentPluginMcpStdioProcessPort,
  signal?: AbortSignal,
  onTransportClosed?: () => void,
): Promise<AgentPluginMcpSession> {
  if (signal?.aborted) throw new DOMException("MCP connection was interrupted.", "AbortError");
  const process = await processPort.start(launch, signal);
  const transport = new StdioJsonRpcTransport(process, onTransportClosed);
  try {
    const tools = await initializeAndListTools(transport, signal);
    return {
      transport: "stdio",
      name: launch.name,
      tools,
      readAppPage: (uri, readSignal) => readMcpAppPage(transport, tools, uri, readSignal),
      readResource: (uri, maxMessageBytes, readSignal) =>
        transport.request("resources/read", { uri }, readSignal, maxMessageBytes),
      callTool: (name, args, callSignal) =>
        transport.request("tools/call", { name, arguments: args ?? {} }, callSignal),
      close: async () => transport.close(),
    };
  } catch (error) {
    await transport.close().catch(() => undefined);
    throw error;
  }
}

async function connectStreamableHttp(
  launch: Extract<AgentPluginsMcpLaunchSpec, { transport: "streamable-http" | "sse" }>,
  fetchImpl: typeof globalThis.fetch,
  signal?: AbortSignal,
  cleanupTimeoutMs?: number,
  onTransportClosed?: () => void,
): Promise<AgentPluginMcpSession> {
  if (launch.transport === "sse") {
    throw new Error("Legacy HTTP+SSE MCP transport is not enabled.");
  }
  const transport = new StreamableHttpJsonRpcTransport(
    launch.url,
    launch.headers,
    fetchImpl,
    cleanupTimeoutMs,
    onTransportClosed,
  );
  try {
    const google = transport.google;
    if (google) await transport.request("server/discover", {}, signal);
    const tools = google
      ? await listMcpTools(transport, signal)
      : await initializeAndListTools(transport, signal);
    const listedNames = google ? tools.map((tool) => tool.name) : undefined;
    return {
      transport: "streamable-http",
      name: launch.name,
      tools,
      ...(google ? { googleApproval: true as const } : {}),
      readAppPage: (uri, readSignal) => readMcpAppPage(transport, tools, uri, readSignal),
      readResource: (uri, maxMessageBytes, readSignal) =>
        transport.request("resources/read", { uri }, readSignal, maxMessageBytes),
      callTool: async (name, args, callSignal, continuation) => {
        if (
          listedNames !== undefined &&
          listedNames.filter((listed) => listed === name).length !== 1
        ) {
          throw new Error("Google MCP tool must be listed exactly once by this session.");
        }
        return transport.request(
          "tools/call",
          {
            name,
            arguments: args ?? {},
            ...(google && continuation !== undefined
              ? {
                  requestState: continuation.requestState,
                  inputResponses: {
                    approval_choice: {
                      action: "accept",
                      content: { approval_choice: continuation.choice },
                    },
                  },
                }
              : {}),
          },
          callSignal,
        );
      },
      close: async () => transport.close(),
    };
  } catch (error) {
    await transport.close().catch(() => undefined);
    throw error;
  }
}

async function initializeAndListTools(
  transport: JsonRpcTransport,
  signal?: AbortSignal,
): Promise<McpToolDefinition[]> {
  const initializeResult = (await transport.request(
    "initialize",
    {
      protocolVersion: "2025-03-26",
      // Says this host draws a tool's app, so a server that offers one names
      // it on the tool; it is read and drawn only under the thread's rules.
      capabilities: { extensions: { [MCP_APPS_EXTENSION]: { mimeTypes: [MCP_APP_MIME_TYPE] } } },
      clientInfo: { name: "octant", version: "1.0.0" },
    },
    signal,
  )) as { protocolVersion?: unknown };
  const negotiatedProtocolVersion =
    typeof initializeResult?.protocolVersion === "string" &&
    initializeResult.protocolVersion.length > 0
      ? initializeResult.protocolVersion
      : "2025-03-26";
  transport.setProtocolVersion?.(negotiatedProtocolVersion);
  await transport.notify("notifications/initialized", {}, signal);
  return listMcpTools(transport, signal);
}

async function listMcpTools(
  transport: JsonRpcTransport,
  signal: AbortSignal | undefined,
): Promise<McpToolDefinition[]> {
  const tools: Array<ListedMcpTool> = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_MCP_TOOL_PAGES; page += 1) {
    const listed = (await transport.request(
      "tools/list",
      cursor === undefined ? {} : { cursor },
      signal,
    )) as {
      tools?: Array<ListedMcpTool>;
      nextCursor?: unknown;
    };
    if (Array.isArray(listed.tools)) {
      if (tools.length + listed.tools.length > MAX_MCP_TOOLS) {
        throw new Error("MCP tool catalogue exceeds the limit.");
      }
      tools.push(...listed.tools);
    }
    if (listed.nextCursor === undefined || listed.nextCursor === null) break;
    if (typeof listed.nextCursor !== "string" || listed.nextCursor.length === 0) {
      throw new Error("MCP tool catalogue cursor is invalid.");
    }
    if (seenCursors.has(listed.nextCursor)) {
      throw new Error("MCP tool catalogue cursor repeated.");
    }
    seenCursors.add(listed.nextCursor);
    cursor = listed.nextCursor;
    if (page === MAX_MCP_TOOL_PAGES - 1) {
      throw new Error("MCP tool catalogue exceeds the page limit.");
    }
  }
  return tools
    .filter((tool) => typeof tool.name === "string" && tool.name.length > 0)
    .map((tool) => ({
      name: tool.name as string,
      ...(typeof tool.description === "string" ? { description: tool.description } : {}),
      ...(tool.inputSchema === undefined ? {} : { inputSchema: tool.inputSchema }),
      ...toolAppFields(tool),
    }));
}

interface ListedMcpTool {
  readonly name?: unknown;
  readonly description?: unknown;
  readonly inputSchema?: unknown;
  readonly annotations?: unknown;
  readonly _meta?: unknown;
}

function recordField(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

function toolAppFields(tool: ListedMcpTool): {
  readonly app?: McpToolApp;
  readonly offeredTo?: ReadonlyArray<McpToolAudience>;
  readonly readOnly?: true;
} {
  const ui = recordField(tool._meta, "ui");
  const resourceUri = recordField(ui, "resourceUri");
  const visibility = recordField(ui, "visibility");
  const offeredTo = Array.isArray(visibility)
    ? (["model", "app"] as const).filter((audience) => visibility.includes(audience))
    : undefined;
  const app =
    typeof resourceUri === "string" &&
    resourceUri.startsWith("ui://") &&
    Buffer.byteLength(resourceUri, "utf8") <= MCP_APP_ADDRESS_MAX_BYTES
      ? { resourceUri, offeredTo: offeredTo ?? (["model", "app"] as const) }
      : undefined;
  return {
    ...(app === undefined ? {} : { app }),
    ...(offeredTo === undefined ? {} : { offeredTo }),
    ...(recordField(tool.annotations, "readOnlyHint") === true ? { readOnly: true as const } : {}),
  };
}

async function readMcpAppPage(
  transport: JsonRpcTransport,
  tools: ReadonlyArray<McpToolDefinition>,
  uri: string,
  signal?: AbortSignal,
): Promise<McpAppPageRead> {
  if (!tools.some((tool) => tool.app?.resourceUri === uri)) {
    return { status: "refused", reason: "not-an-app-address" };
  }
  const read = await transport.request(
    "resources/read",
    { uri },
    signal,
    MAX_MCP_APP_READ_MESSAGE_BYTES,
  );
  const contents = recordField(read, "contents");
  const page = Array.isArray(contents)
    ? contents.find((content) => {
        const mimeType = recordField(content, "mimeType");
        return (
          typeof mimeType === "string" &&
          mimeType.replace(/\s+/g, "").toLowerCase() === MCP_APP_MIME_TYPE
        );
      })
    : undefined;
  if (page === undefined) return { status: "refused", reason: "not-an-app-page" };
  const text = recordField(page, "text");
  const blob = recordField(page, "blob");
  let html: string;
  if (typeof text === "string") {
    // UTF-8 takes at least one byte per UTF-16 unit, so a long string is over before encoding.
    if (text.length > MCP_APP_PAGE_MAX_BYTES) return { status: "refused", reason: "too-large" };
    html = text;
  } else if (typeof blob === "string") {
    // Base64 holds three bytes in four characters; refuse before decoding a page that cannot fit.
    if (Math.floor((blob.length * 3) / 4) > MCP_APP_PAGE_MAX_BYTES + 2) {
      return { status: "refused", reason: "too-large" };
    }
    html = Buffer.from(blob, "base64").toString("utf8");
  } else {
    return { status: "refused", reason: "not-an-app-page" };
  }
  if (Buffer.byteLength(html, "utf8") > MCP_APP_PAGE_MAX_BYTES) {
    return { status: "refused", reason: "too-large" };
  }
  const pageUi = recordField(recordField(page, "_meta"), "ui");
  const csp = recordField(pageUi, "csp");
  const permissions = recordField(pageUi, "permissions");
  return {
    status: "read",
    html,
    domains: {
      connect: declaredDomains(recordField(csp, "connectDomains")),
      resource: declaredDomains(recordField(csp, "resourceDomains")),
      frame: declaredDomains(recordField(csp, "frameDomains")),
    },
    permissions: MCP_APP_PERMISSIONS.filter((permission) =>
      Array.isArray(permissions)
        ? permissions.includes(permission)
        : recordField(permissions, permission) !== undefined,
    ),
  };
}

function declaredDomains(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (domain): domain is string =>
        typeof domain === "string" &&
        domain.length > 0 &&
        domain.length <= MCP_APP_DOMAIN_MAX_CHARS,
    )
    .slice(0, MCP_APP_DOMAINS_MAX);
}

interface JsonRpcTransport {
  /** `maxBytes` lets one request's reply exceed the usual message bound. */
  request(
    method: string,
    params: unknown,
    signal?: AbortSignal,
    maxBytes?: number,
  ): Promise<unknown>;
  notify(method: string, params: unknown, signal?: AbortSignal): Promise<void>;
  close(): Promise<void>;
  setProtocolVersion?(protocolVersion: string): void;
}

class StdioJsonRpcTransport implements JsonRpcTransport {
  readonly #child: AgentPluginMcpStdioProcess;
  readonly #onTransportClosed: (() => void) | undefined;
  readonly #pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; maxBytes: number }
  >();
  /**
   * Requests interrupted while a reply larger than the usual bound may still
   * be arriving, with that bound. Their reply line is read to its end and
   * dropped rather than failing the session.
   */
  readonly #interrupted = new Map<number, number>();
  #nextId = 1;
  #closed = false;
  #lineBuffer = "";
  readonly #ready: Promise<void>;

  constructor(child: AgentPluginMcpStdioProcess, onTransportClosed?: () => void) {
    this.#child = child;
    this.#onTransportClosed = onTransportClosed;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.#onData(String(chunk)));
    // Route stdin/stdout errors (such as EPIPE on a dead MCP server) to this
    // transport's own failure cleanup instead of reaching the process error net.
    child.stdin.on("error", (error) =>
      this.#fail(error instanceof Error ? error : new Error("MCP stdio stdin failed.")),
    );
    child.stdout.on("error", (error) =>
      this.#fail(error instanceof Error ? error : new Error("MCP stdio stdout failed.")),
    );
    this.#ready = Promise.resolve();
    child.once("exit", () => {
      const unexpected = !this.#closed;
      this.#closed = true;
      for (const pending of this.#pending.values()) {
        pending.reject(new Error("MCP stdio session closed."));
      }
      this.#pending.clear();
      if (unexpected) this.#onTransportClosed?.();
    });
  }

  #onData(chunk: string): void {
    if (this.#closed) return;
    this.#lineBuffer += chunk;
    if (Buffer.byteLength(this.#lineBuffer, "utf8") > this.#messageLimit()) {
      this.#fail(new Error("MCP stdio message exceeded the protocol limit."));
      return;
    }
    let newline = this.#lineBuffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.#lineBuffer.slice(0, newline).replace(/\r$/, "");
      this.#lineBuffer = this.#lineBuffer.slice(newline + 1);
      this.#onLine(line);
      if (Buffer.byteLength(this.#lineBuffer, "utf8") > this.#messageLimit()) {
        this.#fail(new Error("MCP stdio message exceeded the protocol limit."));
        return;
      }
      newline = this.#lineBuffer.indexOf("\n");
    }
  }

  /** A line may be as large as the largest bound any waiting request allows. */
  #messageLimit(): number {
    let limit = MAX_STDIO_MCP_MESSAGE_BYTES;
    for (const pending of this.#pending.values()) limit = Math.max(limit, pending.maxBytes);
    for (const interrupted of this.#interrupted.values()) limit = Math.max(limit, interrupted);
    return limit;
  }

  #fail(error: Error): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
    this.#onTransportClosed?.();
    void this.#child.stop().catch(() => undefined);
  }

  async request(
    method: string,
    params: unknown,
    signal?: AbortSignal,
    maxBytes = MAX_STDIO_MCP_MESSAGE_BYTES,
  ): Promise<unknown> {
    await this.#ready;
    if (this.#closed) throw new Error("MCP stdio session is closed.");
    if (signal?.aborted) throw new DOMException("MCP request was interrupted.", "AbortError");
    const id = this.#nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return await new Promise<unknown>((resolve, reject) => {
      const onAbort = () => {
        this.#pending.delete(id);
        if (maxBytes > MAX_STDIO_MCP_MESSAGE_BYTES) {
          // Bounded so a session that keeps interrupting large reads cannot
          // hold the larger bound for good; the oldest is forgotten first.
          if (this.#interrupted.size >= MAX_INTERRUPTED_LARGE_REPLIES) {
            const oldest = this.#interrupted.keys().next().value;
            if (oldest !== undefined) this.#interrupted.delete(oldest);
          }
          this.#interrupted.set(id, maxBytes);
        }
        reject(new DOMException("MCP request was interrupted.", "AbortError"));
        if (cancellable(method)) this.#cancel(id);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#pending.set(id, {
        resolve: (value) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(value);
        },
        reject: (error) => {
          signal?.removeEventListener("abort", onAbort);
          reject(error);
        },
        maxBytes,
      });
      this.#child.stdin.write(`${payload}\n`, (error) => {
        if (error) {
          this.#pending.delete(id);
          signal?.removeEventListener("abort", onAbort);
          reject(error);
        }
      });
    });
  }

  async notify(method: string, params: unknown, signal?: AbortSignal): Promise<void> {
    await this.#ready;
    if (signal?.aborted) throw new DOMException("MCP request was interrupted.", "AbortError");
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params });
    await new Promise<void>((resolve, reject) => {
      this.#child.stdin.write(`${payload}\n`, (error) => (error ? reject(error) : resolve()));
    });
  }

  /**
   * Tells the server the client stopped waiting for `id`. Its pending entry is
   * already gone, so a reply that still arrives is read and dropped, and the
   * session keeps serving other requests.
   */
  #cancel(id: number): void {
    if (this.#closed) return;
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/cancelled",
      params: { requestId: id, reason: "The request was stopped." },
    });
    this.#child.stdin.write(`${payload}\n`, () => undefined);
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#child.stdin.end();
    } catch {
      // Child exit and stop below own cleanup if stdin is already broken.
    }
    await this.#child.stop();
  }

  #onLine(line: string): void {
    if (line.trim() === "") return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (
      typeof message !== "object" ||
      message === null ||
      !("id" in message) ||
      typeof (message as { id: unknown }).id !== "number"
    ) {
      return;
    }
    const id = (message as { id: number }).id;
    this.#interrupted.delete(id);
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    if ("error" in message) {
      pending.reject(mcpJsonRpcError((message as { error?: unknown }).error));
      return;
    }
    pending.resolve((message as { result?: unknown }).result);
  }
}

class StreamableHttpJsonRpcTransport implements JsonRpcTransport {
  readonly google: boolean;
  readonly #url: string;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #fetch: typeof globalThis.fetch;
  readonly #cleanupTimeoutMs: number;
  readonly #onTransportClosed: (() => void) | undefined;
  #sessionId: string | undefined;
  #nextId = 1;
  #closed = false;
  #protocolVersion: string | undefined;

  constructor(
    url: string,
    headers: Readonly<Record<string, string>>,
    fetchImpl: typeof fetch,
    cleanupTimeoutMs = 1_000,
    onTransportClosed?: () => void,
  ) {
    this.google = usesGoogleMcp(url, headers);
    this.#url = url;
    this.#headers = { ...headers };
    this.#fetch = fetchImpl;
    this.#cleanupTimeoutMs = cleanupTimeoutMs;
    this.#onTransportClosed = onTransportClosed;
  }

  setProtocolVersion(protocolVersion: string): void {
    this.#protocolVersion = protocolVersion;
  }

  #requestHeaders(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
    return {
      ...this.#headers,
      ...(this.#sessionId === undefined ? {} : { "mcp-session-id": this.#sessionId }),
      ...(this.#protocolVersion === undefined
        ? {}
        : { "mcp-protocol-version": this.#protocolVersion }),
      ...extra,
    };
  }

  async request(
    method: string,
    params: unknown,
    signal?: AbortSignal,
    maxBytes = MAX_STDIO_MCP_MESSAGE_BYTES,
  ): Promise<unknown> {
    if (signal?.aborted) throw new DOMException("MCP request was interrupted.", "AbortError");
    const id = this.#nextId++;
    let response: Response;
    try {
      response = await this.#post({ jsonrpc: "2.0", id, method, params }, signal);
    } catch (error) {
      if (signal?.aborted) this.#cancel(id, method);
      throw error;
    }
    let payload: { readonly result?: unknown; readonly error?: unknown };
    try {
      const contentType = response.headers.get("content-type") ?? "";
      payload = contentType.includes("text/event-stream")
        ? await readMatchingSseResponse(response, id, signal, maxBytes)
        : JSON.parse(
            new TextDecoder().decode(
              await readBoundedResponseBody(
                response,
                maxBytes,
                "MCP HTTP JSON response exceeds the message limit.",
              ),
            ),
          );
      if (this.google) validateGoogleMcpReply(payload, id, method);
    } catch (error) {
      // Each request has a response of its own, so stopping one leaves the
      // session in step; only a broken or oversized reply retires it.
      if (signal?.aborted) {
        this.#cancel(id, method);
        throw new DOMException("MCP request was interrupted.", "AbortError");
      }
      this.#fail();
      throw error;
    }
    // An application-level refusal does not invalidate a healthy MCP session.
    if (payload.error) throw mcpJsonRpcError(payload.error);
    return payload.result;
  }

  async notify(method: string, params: unknown, signal?: AbortSignal): Promise<void> {
    await this.#post({ jsonrpc: "2.0", method, params }, signal);
  }

  /** Best effort, and bounded as closing is: the request already stopped waiting. */
  #cancel(id: number, method: string): void {
    if (this.#closed || !cancellable(method)) return;
    void this.notify(
      "notifications/cancelled",
      { requestId: id, reason: "The request was stopped." },
      AbortSignal.timeout(this.#cleanupTimeoutMs),
    ).catch(() => undefined);
  }

  async #post(
    message: {
      readonly jsonrpc: "2.0";
      readonly id?: number;
      readonly method: string;
      readonly params: unknown;
    },
    signal?: AbortSignal,
  ): Promise<Response> {
    if (this.#closed) throw new Error("MCP HTTP session is closed.");
    const google = this.google ? googleMcpPost(message.method, message.params) : undefined;
    let response: Response;
    try {
      response = await this.#fetch(this.#url, {
        method: "POST",
        redirect: "error",
        headers: this.#requestHeaders({
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...google?.headers,
        }),
        body: JSON.stringify(
          google === undefined ? message : { ...message, params: google.params },
        ),
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      // A request stopped on purpose is not a lost response.
      if (signal?.aborted !== true) this.#fail();
      throw error;
    }
    if (this.#closed) throw new Error("MCP HTTP session is closed.");
    const sessionId = response.headers.get("mcp-session-id");
    if (sessionId && !this.google) this.#sessionId = sessionId;
    if (!response.ok) {
      if (response.status === 404) this.#fail();
      throw new McpHttpStatusError(
        response.status,
        response.status === 401 &&
          (message.method === "initialize" || message.method === "server/discover") &&
          bearerResourceMetadata(response.headers.get("www-authenticate")) !== undefined,
      );
    }
    return response;
  }

  #fail(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#onTransportClosed?.();
    // A lost response may follow a committed side effect. Retire this session,
    // never replay the request; later authority reconciliation may discover a new one.
    void this.close();
  }

  async close(): Promise<void> {
    this.#closed = true;
    if (this.#sessionId === undefined) return;
    const headers = this.#requestHeaders();
    this.#sessionId = undefined;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.#cleanupTimeoutMs);
    timeout.unref?.();
    try {
      await this.#fetch(this.#url, {
        method: "DELETE",
        redirect: "error",
        headers,
        signal: controller.signal,
      });
    } catch {
      // Best-effort session delete.
    } finally {
      clearTimeout(timeout);
    }
  }
}

async function readMatchingSseResponse(
  response: Response,
  requestId: number,
  signal: AbortSignal | undefined,
  maxBytes: number,
): Promise<{ readonly result?: unknown; readonly error?: unknown }> {
  if (response.body === null) throw new Error("MCP HTTP SSE response was empty.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let bytes = 0;
  const abort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("MCP request was interrupted.", "AbortError");
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) {
        throw new Error("MCP HTTP SSE response exceeds the message limit.");
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice("data:".length).trimStart())
          .join("\n");
        if (data === "") continue;
        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          continue;
        }
        if (
          typeof payload === "object" &&
          payload !== null &&
          "id" in payload &&
          (payload as { id?: unknown }).id === requestId
        ) {
          await reader.cancel().catch(() => undefined);
          return payload as { result?: unknown; error?: unknown };
        }
      }
    }
    throw new Error("MCP HTTP SSE response did not contain the request result.");
  } finally {
    signal?.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}

/** MCP forbids cancelling `initialize`; every other request may be. */
function cancellable(method: string): boolean {
  return method !== "initialize";
}

function mcpJsonRpcError(error: unknown): McpJsonRpcError {
  const message =
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
      ? error.message
      : "MCP request failed.";
  return new McpJsonRpcError(message.slice(0, 4_096));
}
