import { connectAgentPluginMcpSession } from "./agentPluginMcpClient";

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

/** Capture the production client's discovery exchange without a network transport. */
export async function discoverDriveTools(
  resource: string,
  headers: Readonly<Record<string, string>>,
  post: (request: DriveCataloguePost) => unknown,
) {
  const fetchImpl = (async (input, init) => {
    const sent = new Headers(init?.headers);
    const reserved: Record<string, string> = {};
    for (const name of ["Mcp-Method", "Mcp-Name", "Mcp-Protocol-Version"]) {
      const value = sent.get(name);
      if (value !== null) reserved[name] = value;
    }
    return Response.json(
      post({
        resource: String(input),
        headers: reserved,
        message: JSON.parse(String(init?.body)),
      }),
    );
  }) as typeof fetch;
  const session = await connectAgentPluginMcpSession(
    { transport: "streamable-http", url: resource, name: "Drive", headers },
    { fetch: fetchImpl },
  );
  await session.close();
  return session.tools;
}
