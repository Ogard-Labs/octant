import { createHash, createPrivateKey, randomBytes, sign } from "node:crypto";
import { AGENT_PROOF_HEADER, type AgentConnectionFile } from "@octant/contracts";
import { agentProofHeader, agentProofPayload } from "@octant/domain";
import { agentListenerFetch, type AgentListenerFetch } from "./agentAccessTransport";
import { failure, messagesFrom, type JsonObject } from "./mcpCommand";

export const AGENT_MCP_PATH = "/api/agent-access/mcp";
export const AGENT_CLAIM_PATH = "/api/agent-access/claim";

const REFUSED_CREDENTIAL =
  "Octant refused this agent's credential: the grant is revoked or expired, or its key is not confirmed yet. Ask the person to check Settings › Computers & devices › Agent access.";

export interface AgentMcpBridgePorts {
  readonly connection: AgentConnectionFile;
  /** The MCP client's messages, one JSON message per line. */
  readonly input: AsyncIterable<string | Uint8Array>;
  /** Protocol frames only. */
  readonly stdout: { readonly write: (chunk: string) => unknown };
  readonly stderr: { readonly write: (chunk: string) => unknown };
  /** Absent, the connection file's listener origin, held to its pin. */
  readonly fetch?: AgentListenerFetch;
  readonly now?: () => number;
}

/**
 * `octant agent mcp --connection <file>`: the stdio MCP server an MCP client on
 * another machine starts. It answers nothing itself: every message goes to
 * the host's agent-access endpoint, signed with the key this machine made when
 * it joined, over a connection held to the listener's certificate pin. The
 * host decides everything; this command holds no policy. With `--local`, an
 * MCP client on the host's own computer sends the same signed messages to the
 * host's loopback server instead (see `agentLoopbackFetch`).
 */
export async function runAgentMcpBridge(ports: AgentMcpBridgePorts): Promise<number> {
  const listener =
    ports.fetch ??
    agentListenerFetch({
      origin: ports.connection.origin,
      ...(ports.connection.pin === undefined ? {} : { pin: ports.connection.pin }),
    });
  const privateKey = createPrivateKey(ports.connection.privateKey);
  const now = ports.now ?? Date.now;
  const inFlight = new Set<Promise<void>>();
  const streams = new Map<string | number, AbortController>();
  const write = (message: unknown) => ports.stdout.write(`${JSON.stringify(message)}\n`);
  for await (const message of messagesFrom(ports.input)) {
    if (message.kind === "malformed") {
      write(message.answer);
      continue;
    }
    const { id, body, method, params } = message;
    if (method === "notifications/cancelled") {
      const requestId = params?.["requestId"];
      if (typeof requestId === "string" || typeof requestId === "number")
        streams.get(requestId)?.abort();
      continue;
    }
    const controller =
      method === "events/stream" && id !== undefined ? new AbortController() : undefined;
    if (controller !== undefined && id !== undefined) {
      streams.get(id)?.abort();
      streams.set(id, controller);
    }
    const metadata = params?.["_meta"];
    const protocol =
      typeof metadata === "object" &&
      metadata !== null &&
      "io.modelcontextprotocol/protocolVersion" in metadata
        ? metadata["io.modelcontextprotocol/protocolVersion"]
        : undefined;
    const name = params?.["name"];
    const signed = signedHeaders(ports.connection, privateKey, body, now());
    const forwarded = listener({
      path: AGENT_MCP_PATH,
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        [AGENT_PROOF_HEADER]: signed,
        ...(typeof protocol === "string" && typeof method === "string"
          ? { "mcp-protocol-version": protocol, "mcp-method": method }
          : {}),
        ...(typeof name === "string" ? { "mcp-name": visibleHeader(name) } : {}),
      },
      body,
      ...(controller === undefined
        ? {}
        : {
            signal: controller.signal,
            onEvent: (frame: string) => {
              if (controller.signal.aborted) return;
              for (const answer of answersIn("text/event-stream", frame)) write(answer);
            },
          }),
    })
      .then((response) => {
        if (controller?.signal.aborted === true) return;
        if (response.status === 202) return;
        if (response.status === 200) {
          for (const answer of answersIn(response.contentType, response.body)) write(answer);
          return;
        }
        if (id === undefined) return;
        if (response.status === 401) write(failure(id, -32001, REFUSED_CREDENTIAL));
        else if (response.status === 429) {
          write(
            failure(
              id,
              -32002,
              "Octant's limit for this agent is reached for now; try again in a minute.",
            ),
          );
        } else {
          const [answer] = answersIn(response.contentType, response.body);
          write(answer ?? failure(id, -32603, `Octant answered ${response.status}.`));
        }
      })
      .catch((error: unknown) => {
        if (controller?.signal.aborted === true) return;
        const reason = error instanceof Error ? error.message : String(error);
        ports.stderr.write(`${reason}\n`);
        if (id !== undefined) write(failure(id, -32603, `Octant could not be reached: ${reason}`));
      })
      .finally(() => {
        if (id !== undefined && controller !== undefined && streams.get(id) === controller)
          streams.delete(id);
      });
    inFlight.add(forwarded);
    void forwarded.finally(() => inFlight.delete(forwarded));
  }
  for (const stream of streams.values()) stream.abort();
  await Promise.all(inFlight);
  return 0;
}

function visibleHeader(name: string): string {
  return /^[\x21-\x7e]+$/.test(name) && !name.startsWith("=?base64?")
    ? name
    : `=?base64?${Buffer.from(name).toString("base64")}?=`;
}

/** The proof header for one request body, signed with this machine's key. */
export function signedHeaders(
  connection: Pick<AgentConnectionFile, "grantId" | "fingerprint" | "hostId">,
  privateKey: ReturnType<typeof createPrivateKey>,
  body: string,
  at: number,
): string {
  const timestamp = String(at);
  const nonce = randomBytes(18).toString("base64url");
  const payload = agentProofPayload({
    method: "POST",
    pathWithQuery: AGENT_MCP_PATH,
    bodyDigest: createHash("sha256").update(body, "utf8").digest("hex"),
    timestamp,
    nonce,
    hostId: connection.hostId,
    grantId: String(connection.grantId),
    fingerprint: connection.fingerprint,
  });
  const signature = sign("sha256", Buffer.from(payload, "utf8"), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return agentProofHeader({
    grantId: String(connection.grantId),
    fingerprint: connection.fingerprint,
    timestamp,
    nonce,
    signature,
  });
}

/** The JSON-RPC messages in a JSON body, or in each event of a server-sent stream. */
function answersIn(contentType: string, body: string): ReadonlyArray<JsonObject> {
  const parse = (text: string): JsonObject | undefined => {
    try {
      const value: unknown = JSON.parse(text);
      return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as JsonObject)
        : undefined;
    } catch {
      return undefined;
    }
  };
  if (!contentType.includes("text/event-stream")) {
    const single = parse(body);
    return single === undefined ? [] : [single];
  }
  return body
    .replaceAll("\r\n", "\n")
    .split("\n\n")
    .flatMap((event) => {
      const data = event
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length).replace(/^ /, ""))
        .join("\n");
      const message = data === "" ? undefined : parse(data);
      return message === undefined ? [] : [message];
    });
}
