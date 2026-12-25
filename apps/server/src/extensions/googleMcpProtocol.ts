import { Schema } from "effect";
import { isGoogleWorkspaceMcpHost, googleWorkspaceServiceForResource } from "@octant/domain";
import { GOOGLE_MCP_PROTOCOL, GOOGLE_MCP_REQUEST_METADATA } from "./googleMcpForm";

/** Never try the legacy handshake on an altered Google Workspace resource. */
export function usesGoogleMcp(
  resource: string,
  headers: Readonly<Record<string, string>>,
): boolean {
  if (googleWorkspaceServiceForResource(resource) === undefined) {
    if (isGoogleWorkspaceMcpHost(resource)) {
      throw new Error("Invalid Google Workspace MCP resource.");
    }
    return false;
  }
  if (
    Object.keys(headers).some((key) =>
      /^mcp-(?:method$|name$|protocol-version$|session-id$|param-)/i.test(key),
    )
  ) {
    throw new Error("Reserved Google MCP header in server configuration.");
  }
  return true;
}

/** The MCP sentinel also quotes names which would themselves look encoded. */
function headerName(value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error("Missing Google MCP name.");
  return /^[ -~]+$/.test(value) &&
    value.trim() === value &&
    !(value.startsWith("=?base64?") && value.endsWith("?="))
    ? value
    : `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/** The version in the envelope and headers comes from the same supported profile. */
export function googleMcpPost(method: string, params: unknown) {
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    throw new Error("Invalid Google MCP parameters.");
  }
  const name =
    method === "tools/call"
      ? headerName("name" in params ? params.name : undefined)
      : method === "resources/read"
        ? headerName("uri" in params ? params.uri : undefined)
        : undefined;
  return {
    headers: {
      "mcp-method": method,
      "mcp-protocol-version": GOOGLE_MCP_PROTOCOL,
      ...(name === undefined ? {} : { "mcp-name": name }),
    },
    params: { ...params, _meta: GOOGLE_MCP_REQUEST_METADATA },
  };
}

const isReply = Schema.is(Schema.Struct({ jsonrpc: Schema.Literal("2.0"), id: Schema.Number }));
const isRpcError = Schema.is(Schema.Struct({ code: Schema.Int, message: Schema.String }));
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

/** Malformed replies retire the transport. Correlated application errors keep it usable. */
export function validateGoogleMcpReply(value: unknown, id: number, method: string): void {
  if (!isReply(value) || value.id !== id || "method" in value) {
    throw new Error("Uncorrelated Google MCP reply.");
  }
  if ("error" in value && !("result" in value) && isRpcError(value.error)) return;
  if (
    !("result" in value) ||
    "error" in value ||
    typeof value.result !== "object" ||
    value.result === null ||
    Array.isArray(value.result)
  ) {
    throw new Error("Invalid Google MCP reply.");
  }
  const result = value.result;
  const complete = !("resultType" in result) || result.resultType === "complete";
  if (
    method === "server/discover" &&
    (!complete || !isDiscovery(result) || !result.supportedVersions.includes(GOOGLE_MCP_PROTOCOL))
  ) {
    throw new Error("Incompatible Google MCP discovery.");
  }
  if (method === "tools/list" && (!complete || !isToolPage(result))) {
    throw new Error("Invalid Google MCP tool page.");
  }
}
