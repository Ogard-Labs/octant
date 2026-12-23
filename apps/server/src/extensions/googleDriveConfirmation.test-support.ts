import { randomUUID } from "node:crypto";
import { decodeWindowId } from "@octant/contracts";
import { decodeExtensionEffectiveSnapshot } from "@octant/contracts/extension-rpc";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { onTestFinished, vi } from "vitest";
import { google } from "../../../../docs/design/fixtures/cloud-document-access.json";
import { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import { ExtensionToolApprovalService } from "./extensionToolApprovalService";
import { askForGoogleToolApproval } from "./extensionToolCallAuthorizer";
import type { McpServerSignIn } from "./mcpServerSignIn";

const activation = {
  installed: true,
  trusted: true,
  pluginDesired: true,
  componentDesired: true,
  compatible: true,
  policyAllowed: true,
  quarantined: false,
  draining: false,
  broken: false,
  unavailable: false,
  interrupted: false,
  waiting: false,
};

function driveSnapshot(extensionId: string, mode: "work" | "code") {
  return decodeExtensionEffectiveSnapshot({
    sequence: 1,
    snapshotAt: "2026-12-17T12:00:00.000Z",
    scope: {
      hostId: "local",
      mode,
      projectId: randomUUID(),
      threadId: randomUUID(),
      providerFamily: "openai-compatible",
    },
    catalogEpoch: `sha256:${"a".repeat(64)}`,
    catalogStatus: "available",
    stale: false,
    packages: [
      {
        extensionId,
        packageId: randomUUID(),
        slug: "drive",
        displayName: "Drive",
        stateVersion: 1,
        version: "1.0.0",
        digest: `sha256:${"c".repeat(64)}`,
        source: { kind: "local-folder", sourceRef: "fixture-drive" },
        compatibility: { platforms: ["linux"], modes: [mode], providerFamilies: [] },
        activation,
        diagnostics: [],
        components: [
          {
            component: {
              id: "mcp-drive",
              kind: "mcp-server",
              displayName: "drive",
              declaredCapabilities: ["mcp"],
              entryPoint: "mcp.json",
            },
            activation,
            effectiveState: { kind: "effective" },
            policy: {
              revision: 1,
              projectRevision: 1,
              threadRevision: 1,
              hostAllowed: true,
              modeAllowed: true,
              projectAllowed: true,
              threadAllowed: true,
              policyAllowed: true,
            },
            contextContribution: { kind: "zero", reason: "not-selected" },
          },
        ],
      },
    ],
    collisions: [],
  });
}

interface DriveMessage {
  readonly id?: number;
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/** Reopen the synthetic broker grant and exercise the host's real approval and HTTP paths. */
export async function driveConfirmationSession(
  extensionId: string,
  mode: "work" | "code",
  reopen: (invalidate: (extension: string, component: string) => Promise<void>) => McpServerSignIn,
) {
  const snapshot = driveSnapshot(extensionId, mode);
  const windowId = decodeWindowId(randomUUID());
  const person = { kind: "local-window", scopeId: windowId } as const;
  let asked = Promise.withResolvers<void>();
  const approvals = new ExtensionToolApprovalService({
    uuid: randomUUID,
    now: Date.now,
    onAsked: () => asked.resolve(),
  });
  const posts: DriveMessage[] = [];
  const prompt = vi.fn((): unknown => google.posts[3]?.result);
  const continuation = vi.fn(async (id: number) =>
    Response.json({
      jsonrpc: "2.0",
      id,
      result: { resultType: "complete", content: [{ type: "text", text: "Drive answered" }] },
    }),
  );
  const fetch = Object.assign(
    async (url: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
      if (String(url) !== google.resource || init?.method !== "POST" || init.redirect !== "error")
        throw new Error("Unexpected Drive request.");
      const headers = new Headers(init.headers);
      if (
        headers.get("mcp-protocol-version") !==
          google.metadata["io.modelcontextprotocol/protocolVersion"] ||
        !headers.get("authorization")?.startsWith("Bearer fixture-token-")
      )
        throw new Error("Missing Drive session headers.");
      const message = JSON.parse(String(init.body)) as DriveMessage;
      posts.push(message);
      if (message.method === "notifications/cancelled") return new Response(null, { status: 202 });
      const { id, method, params } = message;
      if (id === undefined) throw new Error("Missing Drive request ID.");
      if (method === "tools/call" && "inputResponses" in params) return continuation(id);
      const result = method === "tools/call" ? prompt() : google.posts[id - 1]?.result;
      return Response.json({ jsonrpc: "2.0", id, result });
    },
    { preconnect: () => undefined },
  );
  const signIn: McpServerSignIn = reopen((extension, component) =>
    manager.invalidateAuthentication(extension, component),
  );
  const ingest = vi.fn(
    () =>
      ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: ["mcp-tool"] },
      }) as const,
  );
  const manager = new AgentPluginMcpSessionManager({
    store: {
      contentRoot: () => "/tmp/fixture-drive",
      pluginDataRoot: () => "/tmp/fixture-drive",
      readVerifiedConfiguration: async () =>
        JSON.stringify({
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: { drive: { type: "streamable-http", url: google.resource } },
        }),
    },
    fetch,
    isUserAddedSource: (source) => source === "fixture-drive",
    resolveUserAddedSecrets: (launch, target) =>
      signIn.attachBearer(target.extensionId, target.componentId, launch),
    bindUserAddedAuthentication: (launch, target) =>
      signIn.bindAuthentication(target.extensionId, target.componentId, launch),
    authorizeToolCall: async () => true,
    authorizeGoogleToolCall: (call, approval) =>
      askForGoogleToolApproval(approvals, call, approval),
    recordExternalContentIngestion: ingest,
  });
  onTestFinished(() => manager.drainAll());
  const reconcile = () => manager.reconcile(snapshot);
  await reconcile();
  const [tool] = manager.toolDefinitions();
  if (!tool) throw new Error("Expected the Drive edit tool on the second page.");
  const stop = new AbortController();
  const invoke = (planTurn = false) =>
    manager.createToolExecutionPort().execute({
      windowId,
      thread: {
        id: String(snapshot.scope.threadId),
        projectId: String(snapshot.scope.projectId),
        planTurn,
      },
      name: tool.name,
      inputJson: JSON.stringify({ item: "doc-A", revision: "v1" }),
      signal: stop.signal,
    });
  const pending = () => approvals.list(person);
  async function start() {
    asked = Promise.withResolvers<void>();
    const outcome = invoke();
    await Promise.race([asked.promise, outcome]);
    const [card] = pending();
    if (!card || "kind" in card) throw new Error("Expected a Google confirmation.");
    return {
      card,
      outcome,
      answer: (decision: "approved" | "denied") =>
        approvals.decide(person, { approvalId: card.approvalId, decision }),
    };
  }
  return {
    start,
    invoke,
    pending,
    stop,
    signIn,
    posts,
    prompt,
    continuation,
    ingest,
    reconcile,
    manager,
  };
}
