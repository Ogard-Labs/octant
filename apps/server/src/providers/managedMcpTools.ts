import {
  OCTANT_CREDENTIAL_TOOL,
  OCTANT_REQUEST_SECRET_TOOL,
} from "@octant/contracts/credential-request";
import type { ProviderToolDefinition } from "@octant/provider-sdk/driver";
import type { ManagedToolAnswer } from "./managedToolAnswer";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TransportSendOptions } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ToolSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

const ALWAYS_LISTED_TOOLS: ReadonlySet<string> = new Set([
  OCTANT_CREDENTIAL_TOOL.name,
  OCTANT_REQUEST_SECRET_TOOL.name,
]);

export type { ManagedToolAnswer } from "./managedToolAnswer";

export interface ManagedToolCallContext {
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface ForwardedTransportSendOptions {
  relatedRequestId?: NonNullable<TransportSendOptions["relatedRequestId"]>;
  resumptionToken?: NonNullable<TransportSendOptions["resumptionToken"]>;
  onresumptiontoken?: NonNullable<TransportSendOptions["onresumptiontoken"]>;
}

/**
 * Strips `undefined`-valued keys from `TransportSendOptions` so bridges satisfy
 * `exactOptionalPropertyTypes` while preserving every defined send option.
 */
export function forwardTransportSendOptions(
  options: TransportSendOptions | undefined,
): ForwardedTransportSendOptions | undefined {
  if (options === undefined) return undefined;
  const forwarded: ForwardedTransportSendOptions = {};
  let hasOption = false;
  if (options.relatedRequestId !== undefined) {
    forwarded.relatedRequestId = options.relatedRequestId;
    hasOption = true;
  }
  if (options.resumptionToken !== undefined) {
    forwarded.resumptionToken = options.resumptionToken;
    hasOption = true;
  }
  if (options.onresumptiontoken !== undefined) {
    forwarded.onresumptiontoken = options.onresumptiontoken;
    hasOption = true;
  }
  return hasOption ? forwarded : undefined;
}

/** The transport supplies the caller; execution belongs to the app's tool policy. */
export function createManagedMcpTools(
  definitions: ReadonlyArray<ProviderToolDefinition>,
  execute: (
    name: string,
    inputJson: string,
    signal: AbortSignal,
    context?: ManagedToolCallContext,
  ) => Promise<ManagedToolAnswer>,
): { readonly kind: "ready"; readonly server: McpServer } | { readonly kind: "invalid" } {
  const tools: Tool[] = [];
  const names = new Set<string>();
  for (const definition of definitions) {
    const parsed = ToolSchema.safeParse(definition);
    if (!parsed.success || names.has(definition.name)) return { kind: "invalid" };
    names.add(definition.name);
    tools.push(
      ALWAYS_LISTED_TOOLS.has(definition.name)
        ? { ...parsed.data, _meta: { ...parsed.data._meta, "anthropic/alwaysLoad": true } }
        : parsed.data,
    );
  }
  const server = new McpServer({ name: "octant", version: "1" }, { capabilities: { tools: {} } });
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    if (!names.has(request.params.name))
      return { content: [{ type: "text", text: '{"error":"tool-unavailable"}' }], isError: true };
    const metadata = request.params._meta;
    const inputJson = JSON.stringify(request.params.arguments ?? {});
    const answer =
      metadata === undefined
        ? await execute(request.params.name, inputJson, extra.signal)
        : await execute(request.params.name, inputJson, extra.signal, { metadata });
    return {
      content: [
        { type: "text", text: answer.resultJson },
        ...(answer.questionFiles ?? []).map((file) => ({
          type: "text" as const,
          text: JSON.stringify(file),
        })),
        ...(answer.images ?? []).map((image) => ({ type: "image" as const, ...image })),
      ],
      isError: answer.isError,
    };
  });
  return { kind: "ready", server };
}
