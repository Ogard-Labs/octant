import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DiscoveredAgentToolingListing } from "@octant/contracts/extension-rpc";
import { describe, expect, it, vi } from "vitest";
import { HostPlatformContext } from "../platform";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { DiscoveredToolingSection } from "./DiscoveredToolingSection";

const listing: DiscoveredAgentToolingListing = {
  servers: [
    {
      id: "claude-00000000000000000000000000000001" as never,
      origin: "claude-code",
      scope: "user",
      name: "docs",
      transport: "stdio",
      summary: "npx -y docs-mcp",
      needsValues: [],
      unsupportedPlaceholders: [],
      secretNames: ["DOCS_TOKEN"],
      alsoFound: [],
    },
    {
      id: "claude-00000000000000000000000000000003" as never,
      origin: "claude-code",
      scope: "user",
      name: "remote",
      transport: "streamable-http",
      summary: "https://mcp.example/mcp",
      needsValues: ["MCP_TOKEN"],
      unsupportedPlaceholders: ["API_HOST"],
      secretNames: [],
      alsoFound: [{ origin: "grok", scope: "user" }],
    },
  ],
  plugins: [],
  notes: ["legacy (Claude Code): its sse transport is not one Octant connects to."],
};

describe("Found on the host's computer", () => {
  it("lists MCP servers the other tools know and adds a server with one click", async () => {
    const user = userEvent.setup();
    const applyDiscoveredTooling = vi.fn(
      async () => ({ kind: "extension-state-updated" }) as never,
    );
    const onServerAdded = vi.fn();
    render(
      <DiscoveredToolingSection
        client={{ listDiscoveredTooling: async () => listing, applyDiscoveredTooling }}
        disabled={false}
        onServerAdded={onServerAdded}
        revision={0}
      />,
    );
    const servers = await screen.findByRole("list", { name: "Servers found on this computer" });
    expect(within(servers).getByText("docs")).toBeInTheDocument();
    expect(within(servers).getByText(/Claude Code · npx -y docs-mcp/)).toBeInTheDocument();
    expect(
      within(servers).getByText(/Claude Code, Grok Build · https:\/\/mcp.example\/mcp/),
    ).toBeInTheDocument();
    expect(
      within(servers).getByText(/Kept in the credential store: DOCS_TOKEN/),
    ).toBeInTheDocument();
    expect(within(servers).getByRole("note")).toHaveTextContent("Uses API_HOST");
    const buttons = within(servers).getAllByRole("button", { name: "Add to Octant" });
    expect(buttons[1]).toBeDisabled();
    expect(screen.getByRole("list", { name: "Left out" })).toHaveTextContent(
      "legacy (Claude Code)",
    );

    await user.click(buttons[0] as HTMLElement);
    await waitFor(() => expect(onServerAdded).toHaveBeenCalled());
    expect(applyDiscoveredTooling).toHaveBeenCalledWith({
      kind: "add-server",
      id: "claude-00000000000000000000000000000001",
    });
  });

  it("masks discovered server details through refresh and refusal without changing the add target", async () => {
    const user = userEvent.setup();
    const message = "Could not read the settings on private.outpost.";
    const client = {
      listDiscoveredTooling: vi
        .fn()
        .mockResolvedValueOnce(listing)
        .mockResolvedValue({ ...listing, servers: [...listing.servers].reverse() }),
      applyDiscoveredTooling: vi.fn().mockResolvedValue({
        kind: "extension-command-failed",
        failure: { category: "unavailable", message },
      }),
    };
    const pane = (enabled: boolean, revision: number) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <DiscoveredToolingSection
          client={client}
          disabled={false}
          onServerAdded={vi.fn()}
          revision={revision}
        />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(pane(true, 0));
    const servers = await screen.findByRole("list", { name: "Servers found on this computer" });
    expect(servers).toHaveTextContent(/Discovered server 1.*Discovered server 2/);
    mounted.rerender(pane(true, 1));
    await waitFor(() =>
      expect(servers).toHaveTextContent(/Discovered server 2.*Discovered server 1/),
    );
    const buttons = within(servers).getAllByRole("button", { name: "Add to Octant" });
    expect(buttons[0]).toBeDisabled();
    await user.click(buttons[1] as HTMLElement);
    expect(client.applyDiscoveredTooling).toHaveBeenCalledWith({
      kind: "add-server",
      id: listing.servers[0]?.id,
    });
    expect(await within(servers).findByRole("alert")).toBeVisible();
    expect(mounted.container.innerHTML).not.toMatch(
      /docs|remote|npx|mcp\.example|DOCS_TOKEN|API_HOST|MCP_TOKEN|legacy|outpost/i,
    );
    mounted.rerender(pane(false, 1));
    expect(within(servers).getByRole("alert")).toHaveTextContent(message);
    expect(servers).toHaveTextContent("npx -y docs-mcp");
    expect(servers).toHaveTextContent("DOCS_TOKEN");
    expect(screen.getByRole("list", { name: "Left out" })).toHaveTextContent("legacy");
  });

  it("shows nothing when the other tools know nothing", async () => {
    const { container } = render(
      <DiscoveredToolingSection
        client={{
          listDiscoveredTooling: async () => ({ servers: [], plugins: [], notes: [] }),
          applyDiscoveredTooling: vi.fn(),
        }}
        disabled={false}
        onServerAdded={vi.fn()}
        revision={0}
      />,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("names the computer the host reports, not the window's", async () => {
    // The scan reads the host's files, so a Mac window driving a Linux host
    // must not say "this Mac".
    Object.defineProperty(window.navigator, "platform", { value: "MacIntel", configurable: true });
    try {
      const section = (
        <DiscoveredToolingSection
          client={{ listDiscoveredTooling: async () => listing, applyDiscoveredTooling: vi.fn() }}
          disabled={false}
          onServerAdded={vi.fn()}
          revision={0}
        />
      );
      const { unmount } = render(
        <HostPlatformContext.Provider value="linux">{section}</HostPlatformContext.Provider>,
      );
      expect(
        await screen.findByRole("heading", { name: "Found on this computer" }),
      ).toBeInTheDocument();
      expect(screen.getByText(/other agent tools on this computer already use/)).toBeVisible();
      expect(
        screen.getByText(/One sign-in then reaches every agent that can carry Octant's tools/),
      ).toBeVisible();
      unmount();

      render(<HostPlatformContext.Provider value="darwin">{section}</HostPlatformContext.Provider>);
      expect(await screen.findByRole("heading", { name: "Found on this Mac" })).toBeInTheDocument();
      expect(screen.getByRole("list", { name: "Servers found on this Mac" })).toBeVisible();
    } finally {
      Reflect.deleteProperty(window.navigator, "platform");
    }
  });

  it("labels servers found in a Project's .mcp.json with the Project's name", async () => {
    const projectListing = {
      servers: [
        {
          id: `project-${"d".repeat(32)}`,
          origin: "project-mcp-json" as const,
          scope: "project" as const,
          projectName: "Octant Web",
          alsoFound: [],
          name: "repo-tools",
          transport: "stdio" as const,
          summary: "npx -y @example/repo-tools",
          needsValues: [],
          unsupportedPlaceholders: [],
          secretNames: [],
        },
      ],
      plugins: [],
      notes: [],
    };
    render(
      <DiscoveredToolingSection
        client={{
          listDiscoveredTooling: async () => projectListing,
          applyDiscoveredTooling: vi.fn(),
        }}
        disabled={false}
        onServerAdded={vi.fn()}
        revision={0}
      />,
    );
    expect(
      await screen.findByText(/Project \.mcp\.json · Octant Web · npx -y @example\/repo-tools/),
    ).toBeVisible();
  });
});
