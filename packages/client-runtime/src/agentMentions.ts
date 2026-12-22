import {
  decodeAgentMentionCatalog,
  decodeAgentMentionRequest,
  type AgentMentionCatalog,
  type AgentMentionRequest,
} from "@octant/contracts/agent-mentions";
import { bindFetchPort } from "./bindFetchPort";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import type { ProviderClientOptions } from "./providerClient";

const PATH = "/api/thread-mentions/agents";

export type ReadAgentMentions = (
  request: AgentMentionRequest,
  signal?: AbortSignal,
) => Promise<AgentMentionCatalog | undefined>;

/** Unknown hosts, a denied read and canceled requests offer no choices. */
async function readCatalog(
  request: AgentMentionRequest,
  signal: AbortSignal | undefined,
  send: (body: string) => Promise<Response> | undefined,
): Promise<AgentMentionCatalog | undefined> {
  try {
    if (signal?.aborted) return undefined;
    const response = await send(JSON.stringify(decodeAgentMentionRequest(request)));
    if (!response?.ok) return undefined;
    const answer: unknown = await response.json();
    return signal?.aborted ? undefined : decodeAgentMentionCatalog(answer);
  } catch {
    return undefined;
  }
}

export function readMobileAgentMentions(
  transport: MobileRemoteTransport,
  request: AgentMentionRequest,
  signal?: AbortSignal,
): Promise<AgentMentionCatalog | undefined> {
  return readCatalog(request, signal, (body) =>
    transport.authenticatedFetch({
      method: "POST",
      path: PATH,
      body,
      ...(signal === undefined ? {} : { signal }),
    }),
  );
}

/** The paired renderer's product bridge also uses a loopback base with its own fetch. */
export function readAgentMentions(
  options: ProviderClientOptions,
  request: AgentMentionRequest,
  signal?: AbortSignal,
): Promise<AgentMentionCatalog | undefined> {
  return readCatalog(request, signal, (body) => {
    const url = new URL(PATH, options.baseUrl);
    if (
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      (url.protocol !== "http:" && url.protocol !== "https:")
    ) {
      return undefined;
    }
    return bindFetchPort(options.fetch)(url.toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": options.windowCapability,
      },
      redirect: "error",
      body,
      ...(signal === undefined ? {} : { signal }),
    });
  });
}
