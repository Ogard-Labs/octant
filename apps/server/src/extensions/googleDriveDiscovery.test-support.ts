import { Schema } from "effect";
import { googleWorkspaceServiceForResource } from "@octant/domain";
import { listMcpTools } from "./agentPluginMcpClient";
import { GOOGLE_MCP_PROTOCOL, GOOGLE_MCP_REQUEST_METADATA } from "./googleMcpForm";

export interface DriveCataloguePost {
  readonly resource: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly message: {
    readonly jsonrpc: "2.0";
    readonly id: number;
    readonly method: "server/discover" | "tools/list";
    readonly params: unknown;
  };
}

const isReply = Schema.is(
  Schema.Struct({
    jsonrpc: Schema.Literal("2.0"),
    id: Schema.Number,
    result: Schema.Unknown,
  }),
);
const isDiscovery = Schema.is(
  Schema.Struct({
    supportedVersions: Schema.Array(Schema.String),
    capabilities: Schema.Struct({ tools: Schema.Record(Schema.String, Schema.Unknown) }),
  }),
);
const isToolPage = Schema.is(
  Schema.Struct({
    tools: Schema.Array(
      Schema.Struct({
        name: Schema.NonEmptyString,
        inputSchema: Schema.Struct({ type: Schema.Literal("object") }),
      }),
    ),
  }),
);

/** Proposed profile only. The supplied exchange is local and has no default transport. */
export async function discoverDriveTools(
  resource: string,
  headers: Readonly<Record<string, string>>,
  post: (request: DriveCataloguePost) => unknown,
) {
  if (
    googleWorkspaceServiceForResource(resource)?.id !== "google-drive" ||
    Object.keys(headers).some((key) => /^mcp-(method|name|protocol-version)$/i.test(key))
  ) {
    throw new Error("Invalid Drive resource or reserved header.");
  }
  let nextId = 1;
  function request(method: DriveCataloguePost["message"]["method"], params: unknown) {
    const message = { jsonrpc: "2.0", id: nextId++, method, params } as const;
    const reply = post({
      resource,
      headers: {
        ...headers,
        "Mcp-Method": message.method,
        "Mcp-Protocol-Version": GOOGLE_MCP_PROTOCOL,
      },
      message,
    });
    if (!isReply(reply) || reply.id !== message.id || "error" in reply) {
      throw new Error("Invalid Drive reply.");
    }
    return reply.result;
  }

  const discovery = request("server/discover", { _meta: GOOGLE_MCP_REQUEST_METADATA });
  if (!isDiscovery(discovery) || !discovery.supportedVersions.includes(GOOGLE_MCP_PROTOCOL)) {
    throw new Error("Incompatible Drive discovery.");
  }
  return listMcpTools(
    {
      async request(method, params) {
        if (method !== "tools/list") throw new Error("Expected Drive tool listing.");
        const result = request(method, params);
        if (!isToolPage(result)) throw new Error("Invalid Drive tool page.");
        return result;
      },
    },
    undefined,
    GOOGLE_MCP_REQUEST_METADATA,
  );
}
