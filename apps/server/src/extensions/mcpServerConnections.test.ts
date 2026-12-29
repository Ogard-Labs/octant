import { describe, expect, it, vi } from "vitest";
import type {
  ExtensionPackageState,
  ExtensionSnapshot,
  McpServerSignInView,
} from "@octant/contracts";
import {
  listMcpServerConnections,
  transportOf,
  withoutServerSummaries,
} from "./mcpServerConnections";
import type { McpConnectionObservation } from "./agentPluginMcpSessionManager";

const extensionId = "44000000-0000-4000-8000-000000000002";
const catalogSourceRef = "user-added:connector-linear";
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

function server(
  componentId: string,
  overrides: Partial<ExtensionPackageState["components"][number]> = {},
): ExtensionPackageState["components"][number] {
  return {
    component: { id: componentId, kind: "mcp-server", displayName: componentId },
    activation,
    effectiveState: { kind: "effective" },
    ...overrides,
  } as never;
}

function snapshot(
  components: ReadonlyArray<ExtensionPackageState["components"][number]>,
  slug = "connector-linear",
) {
  return {
    sequence: 0,
    snapshotAt: "2026-11-07T12:00:00.000Z",
    collisions: [],
    packages: [
      {
        extensionId,
        packageId: "linear",
        displayName: "Linear",
        slug,
        source: { kind: "user-added", sourceRef: catalogSourceRef },
        version: "1.0.0",
        digest: `sha256:${"a".repeat(64)}`,
        components: [
          ...components,
          { component: { id: "notes", kind: "skill-instructions", displayName: "Notes" } },
        ],
      },
    ],
  } as unknown as ExtensionSnapshot;
}

async function list(input: {
  readonly components: ReadonlyArray<ExtensionPackageState["components"][number]>;
  readonly signIn?: Record<string, McpServerSignInView>;
  readonly observations?: ReadonlyArray<McpConnectionObservation>;
  readonly slug?: string;
  readonly remoteUrl?: string;
  readonly addedInSettings?: boolean;
  readonly failedStart?: ExtensionPackageState["failedStart"];
}) {
  const signInStatus = vi.fn(
    async (_extensionId: string, componentId: string): Promise<McpServerSignInView> =>
      input.signIn?.[componentId] ?? { kind: "not-applicable" },
  );
  const listing = await listMcpServerConnections({
    snapshot: () => {
      const read = snapshot(input.components, input.slug);
      return input.failedStart === undefined
        ? read
        : {
            ...read,
            packages: read.packages.map((entry) => ({ ...entry, failedStart: input.failedStart! })),
          };
    },
    observations: () => input.observations ?? [],
    signInStatus,
    addedInSettings: (sourceRef) =>
      (input.addedInSettings ?? true) && sourceRef === catalogSourceRef,
    readConfiguration: async (_packageState, componentId) =>
      componentId === "local"
        ? JSON.stringify({ mcpServers: { local: { command: "node", args: ["server.js"] } } })
        : JSON.stringify({
            mcpServers: { remote: { url: input.remoteUrl ?? "https://mcp.example.com/mcp" } },
          }),
  });
  return { listing, signInStatus };
}

describe("the server connection listing", () => {
  it("lists only MCP servers, naming their package and transport", async () => {
    const { listing } = await list({ components: [server("remote"), server("local")] });
    expect(listing.servers).toEqual([
      expect.objectContaining({
        packageName: "Linear",
        serverName: "remote",
        transport: "streamable-http",
        state: "ready",
      }),
      expect.objectContaining({ serverName: "local", transport: "stdio", state: "ready" }),
    ]);
  });

  it("tells the host's own person what a server runs and the tools an open connection lists", async () => {
    const { listing } = await list({
      components: [server("remote"), server("local")],
      observations: [
        { extensionId, componentId: "local", state: "connected", tools: ["search", "read"] },
      ],
    });
    expect(listing.servers).toMatchObject([
      { summary: "https://mcp.example.com/mcp" },
      { summary: "node server.js", tools: ["search", "read"] },
    ]);
    expect(listing.servers[0]).not.toHaveProperty("tools");
    const told = withoutServerSummaries(listing).servers;
    expect(told.map((entry) => "summary" in entry)).toEqual([false, false]);
    expect(told[1]).toMatchObject({ serverName: "local", state: "connected" });
  });

  it("guides an older catalog Asana connection to the new setup without changing a hand-added server", async () => {
    const old = {
      components: [server("remote")],
      slug: "connector-asana",
      remoteUrl: "https://mcp.asana.com/mcp",
    };
    expect((await list(old)).listing.servers[0]).toMatchObject({
      state: "blocked",
      catalogSetupChanged: true,
      reason: expect.stringContaining("Asana v2"),
    });
    expect((await list({ ...old, addedInSettings: false })).listing.servers[0]).not.toHaveProperty(
      "catalogSetupChanged",
    );
    expect(
      (await list({ ...old, remoteUrl: "https://mcp.asana.com/v2/mcp" })).listing.servers[0],
    ).not.toHaveProperty("catalogSetupChanged");
  });

  it("says a switched-off server is off before anything else", async () => {
    const { listing } = await list({
      components: [
        server("remote", {
          activation: { ...activation, componentDesired: false },
          effectiveState: { kind: "blocked", reason: "component-disabled" },
        }),
      ],
      signIn: { remote: { kind: "sign-in-again", reason: "expired" } },
    });
    expect(listing.servers[0]).toMatchObject({ state: "off", reason: "Switched off." });
  });

  it("flags a missing or expired sign-in in plain words", async () => {
    const { listing } = await list({
      components: [server("remote"), server("local")],
      signIn: {
        remote: { kind: "sign-in-again", reason: "revoked" },
        local: { kind: "signed-out" },
      },
      observations: [
        {
          extensionId,
          componentId: "remote",
          state: "failed",
          reason: "401",
          at: "2026-11-07T11:00:00.000Z",
        },
      ],
    });
    expect(listing.servers[0]).toMatchObject({
      state: "needs-sign-in",
      reason: "The sign-in was revoked. Sign in again.",
      checkedAt: "2026-11-07T11:00:00.000Z",
    });
    expect(listing.servers[1]).toMatchObject({ state: "needs-sign-in", reason: "Not signed in." });
  });

  it.each([
    ["status-unavailable", "Sign-in status is unavailable."],
    ["cancel-pending", "Sign-in cancellation is not confirmed."],
  ] as const)(
    "keeps asking for an attempt left %s, so its control stays in reach",
    async (kind, message) => {
      const { listing } = await list({
        components: [server("remote")],
        slug: "by-hand",
        signIn: { remote: { kind, message } },
      });
      expect(listing.servers[0]).toMatchObject({ state: "needs-sign-in", reason: message });
    },
  );

  it("reports what the last connection attempt saw: connected, connecting, or failed with its reason", async () => {
    const { listing } = await list({
      components: [server("remote"), server("local"), server("third")],
      observations: [
        {
          extensionId,
          componentId: "remote",
          state: "connected",
          at: "2026-11-07T11:30:00.000Z",
        },
        { extensionId, componentId: "local", state: "connecting" },
        {
          extensionId,
          componentId: "third",
          state: "failed",
          reason: "fetch failed",
          at: "2026-11-07T11:45:00.000Z",
        },
      ],
    });
    expect(listing.servers.map((entry) => entry.state)).toEqual([
      "connected",
      "connecting",
      "failed",
    ]);
    expect(listing.servers[2]).toMatchObject({
      reason: "Could not connect: fetch failed",
      checkedAt: "2026-11-07T11:45:00.000Z",
    });
  });

  it("names a lifecycle block and keeps an idle server's last connection time", async () => {
    const { listing } = await list({
      components: [
        server("remote", { effectiveState: { kind: "blocked", reason: "quarantined" } }),
        server("local"),
      ],
      observations: [
        { extensionId, componentId: "local", state: "idle", at: "2026-11-07T10:00:00.000Z" },
      ],
    });
    expect(listing.servers[0]).toMatchObject({
      state: "blocked",
      reason: "Octant is holding it back after a problem. Remove it and add it again.",
    });
    expect(listing.servers[1]).toMatchObject({
      state: "ready",
      checkedAt: "2026-11-07T10:00:00.000Z",
    });
  });

  it("says a server that failed to start is not connecting, and keeps every other hold blocked", async () => {
    const held = (reason: "broken" | "quarantined" | "untrusted") =>
      server("local", { effectiveState: { kind: "blocked", reason } });
    const only = async (reason: "broken" | "quarantined" | "untrusted", failed: boolean) =>
      (
        await list({
          components: [held(reason)],
          // What the closed connection said is for a log, not for a person.
          ...(failed && reason === "broken"
            ? {
                observations: [
                  {
                    extensionId,
                    componentId: "local",
                    state: "failed" as const,
                    reason: "MCP transport closed.",
                    at: "2026-11-07T11:00:00.000Z",
                  },
                ],
              }
            : {}),
          ...(failed ? { failedStart: "ended" as const } : {}),
        })
      ).listing.servers[0];
    expect(await only("broken", true)).toMatchObject({
      state: "failed",
      reason: "It stopped by itself.",
    });
    expect(await only("broken", false)).toMatchObject({
      state: "blocked",
      reason: "It is broken. Remove it and add it again.",
    });
    expect(await only("untrusted", true)).toMatchObject({ state: "blocked" });
  });

  it("asks only for the stored sign-in status, once per server", async () => {
    const { signInStatus } = await list({ components: [server("remote")] });
    expect(signInStatus).toHaveBeenCalledTimes(1);
    expect(signInStatus).toHaveBeenCalledWith(extensionId, "remote");
  });

  it("does not flag signed out for a server that works without a sign-in, or one that is connected", async () => {
    const keyed = await list({
      components: [server("remote")],
      signIn: { remote: { kind: "signed-out" } },
      slug: "my-own-server",
    });
    expect(keyed.listing.servers[0]?.state).toBe("ready");
    const connected = await list({
      components: [server("remote")],
      signIn: { remote: { kind: "signed-out" } },
      observations: [{ extensionId, componentId: "remote", state: "connected" }],
    });
    expect(connected.listing.servers[0]?.state).toBe("connected");
  });

  it("asks a signed-out catalog connector to sign in although the installed snapshot carries no Settings mark", async () => {
    const { listing } = await list({
      components: [server("remote")],
      signIn: { remote: { kind: "signed-out" } },
    });
    expect(listing.servers[0]).toMatchObject({ state: "needs-sign-in", reason: "Not signed in." });
  });

  it("does not take a connector slug the host did not write for a sign-in connector", async () => {
    const { listing } = await list({
      components: [server("remote")],
      signIn: { remote: { kind: "signed-out" } },
      addedInSettings: false,
    });
    expect(listing.servers[0]?.state).toBe("ready");
  });

  it("asks a signed-out server added by hand to sign in once its own refusal offered one", async () => {
    const offered = await list({
      components: [server("remote")],
      signIn: { remote: { kind: "signed-out" } },
      slug: "my-own-server",
      observations: [
        {
          extensionId,
          componentId: "remote",
          state: "failed",
          reason: "MCP HTTP request failed with status 401.",
          signInOffered: true,
        },
      ],
    });
    expect(offered.listing.servers[0]).toMatchObject({
      state: "needs-sign-in",
      reason: "Not signed in.",
    });
    const bare = await list({
      components: [server("remote")],
      signIn: { remote: { kind: "signed-out" } },
      slug: "my-own-server",
      observations: [
        {
          extensionId,
          componentId: "remote",
          state: "failed",
          reason: "MCP HTTP request failed with status 401.",
        },
      ],
    });
    expect(bare.listing.servers[0]?.state).toBe("failed");
  });

  it("reads only the servers it is asked about", async () => {
    const signInStatus = vi.fn(async (): Promise<McpServerSignInView> => ({ kind: "signed-out" }));
    const readConfiguration = vi.fn(async () => "");
    const listing = await listMcpServerConnections({
      snapshot: () => snapshot([server("remote"), server("local")]),
      observations: () => [],
      signInStatus,
      readConfiguration,
      addedInSettings: () => true,
      only: (_extensionId, componentId) => componentId === "remote",
    });
    expect(listing.servers.map((entry) => entry.serverName)).toEqual(["remote"]);
    expect(signInStatus).toHaveBeenCalledTimes(1);
    expect(readConfiguration).toHaveBeenCalledTimes(1);
  });

  it("reads the transport of the entry this component runs from a shared mcp.json", () => {
    const shared = JSON.stringify({
      mcpServers: {
        docs: { url: "https://mcp.example.com/mcp" },
        "Local Tools": { command: "node", args: ["server.js"] },
      },
    });
    expect(transportOf(shared, "Local Tools", "mcp-local-tools")).toBe("stdio");
    expect(transportOf(shared, "Docs", "mcp-docs")).toBe("streamable-http");
    expect(transportOf(shared, "Other", "mcp-other")).toBe("unknown");
  });

  it("asks for client setup on a connector whose sign-in app is not registered yet", async () => {
    const { listing } = await list({
      components: [server("remote")],
      signIn: {
        remote: {
          kind: "client-setup-required",
          message: "Set up your registered app before signing in.",
        },
      },
    });
    expect(listing.servers[0]).toMatchObject({
      state: "needs-sign-in",
      reason: "Set up your registered app before signing in.",
    });
  });

  it("blocks a sign-in connector on a host that cannot sign in, naming why", async () => {
    const { listing } = await list({
      components: [server("remote")],
      signIn: {
        remote: {
          kind: "refused",
          reason: "unavailable",
          message: "Signing in needs the Octant app open on this computer.",
        },
      },
    });
    expect(listing.servers[0]).toMatchObject({
      state: "blocked",
      reason: "Signing in needs the Octant app open on this computer.",
    });
  });
});
