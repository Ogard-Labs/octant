import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HostPlatformContext } from "../platform";
import { SecretStoresClientContext } from "../settings/SecretStoresClientContext";
import { AddMcpServerDialog } from "./AddMcpServerDialog";

describe("Add MCP server", () => {
  it("keeps environment and header drafts separate and never writes a projected value", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi
      .fn()
      .mockRejectedValue(new Error("Server failed for user-alias on private.outpost."));
    const client = { addUserMcpServer };
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <AddMcpServerDialog
          client={client}
          onAdded={vi.fn()}
          onClose={vi.fn()}
          open
          secretsAvailable
        />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    const form = screen.getByRole("form", { name: "Add an MCP server" });
    await user.type(within(form).getByLabelText("Name"), "user-alias");
    await user.type(within(form).getByLabelText("Command"), "/home/ada/tool");
    await user.click(within(form).getByRole("button", { name: "Add variable" }));
    await user.type(within(form).getByLabelText("Value"), "sample-env");
    mounted.rerender(preview(true));
    expect(form.innerHTML).not.toMatch(/sample-env|\/ada\//);
    mounted.rerender(preview(false));
    expect(within(form).getByLabelText("Value")).toHaveValue("sample-env");
    await user.click(within(form).getByText("Address"));
    await user.type(within(form).getByLabelText("Address"), "https://private.outpost/mcp");
    await user.click(within(form).getByRole("button", { name: "Add header" }));
    await user.type(within(form).getByLabelText("Header name"), "X-Test");
    await user.type(within(form).getByLabelText("Value"), "sample-header");
    mounted.rerender(preview(true));
    expect(addUserMcpServer).not.toHaveBeenCalled();
    await user.click(within(form).getByRole("button", { name: "Add server" }));
    expect(await within(form).findByRole("alert")).not.toHaveTextContent("private.outpost");
    expect(form.innerHTML).not.toMatch(/sample-header|user-alias|private\.outpost/);
    expect(addUserMcpServer).toHaveBeenCalledWith({
      name: "user-alias",
      server: {
        type: "streamable-http",
        url: "https://private.outpost/mcp",
        headers: [{ name: "X-Test", value: "sample-header", secret: false }],
      },
    });
    mounted.rerender(preview(false));
    expect(within(form).getByLabelText("Value")).toHaveValue("sample-header");
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "Server failed for user-alias on private.outpost.",
    );
  });

  it("sends a command server with its arguments and a secret variable, then reports it added", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn(async () => ({ kind: "extension-state-updated" }) as never);
    const onAdded = vi.fn();
    render(
      <AddMcpServerDialog
        client={{ addUserMcpServer }}
        onAdded={onAdded}
        onClose={vi.fn()}
        open
        secretsAvailable
      />,
    );
    const form = screen.getByRole("form", { name: "Add an MCP server" });
    await user.type(within(form).getByLabelText("Name"), "Docs search");
    await user.type(within(form).getByLabelText("Command"), "npx");
    await user.type(within(form).getByLabelText("Arguments"), "-y\ndocs-search-mcp");
    await user.click(within(form).getByRole("button", { name: "Add variable" }));
    await user.type(within(form).getByLabelText("Variable name"), "DOCS_TOKEN");
    await user.type(within(form).getByLabelText("Value"), "private-value");
    await user.click(within(form).getByRole("checkbox", { name: "Secret" }));
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(addUserMcpServer).toHaveBeenCalledWith({
      name: "Docs search",
      server: {
        type: "stdio",
        command: "npx",
        args: ["-y", "docs-search-mcp"],
        env: [{ name: "DOCS_TOKEN", value: "private-value", secret: true }],
      },
    });
  });

  it("adds a server without trusting it or turning it on when Add only is pressed", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn(async () => ({ kind: "extension-state-updated" }) as never);
    const onAdded = vi.fn();
    render(
      <AddMcpServerDialog
        client={{ addUserMcpServer }}
        onAdded={onAdded}
        onClose={vi.fn()}
        open
        secretsAvailable
      />,
    );
    const form = screen.getByRole("form", { name: "Add an MCP server" });
    expect(form).toHaveTextContent("Add server also trusts it and turns it on");
    expect(form).toHaveTextContent(
      "One sign-in here reaches every agent that can carry Octant's tools",
    );
    await user.type(within(form).getByLabelText("Name"), "Docs search");
    await user.type(within(form).getByLabelText("Command"), "npx");
    await user.click(within(form).getByRole("button", { name: "Add only" }));

    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(addUserMcpServer).toHaveBeenCalledWith({
      name: "Docs search",
      installOnly: true,
      server: { type: "stdio", command: "npx", args: [], env: [] },
    });
  });

  it("sends a secret that comes from a linked store as an item reference with no value", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn(async () => ({ kind: "extension-state-updated" }) as never);
    const onAdded = vi.fn();
    const secretStores = {
      read: vi.fn(async () => ({
        kind: "secret-stores-view" as const,
        brokerAvailable: true,
        stores: [
          {
            kind: "onepassword" as const,
            label: "1Password",
            linked: true,
            tool: "ready" as const,
          },
        ],
      })),
      execute: vi.fn(),
    };
    const dialog = (
      <SecretStoresClientContext.Provider value={secretStores as never}>
        <AddMcpServerDialog
          client={{ addUserMcpServer }}
          onAdded={onAdded}
          onClose={vi.fn()}
          open
          secretsAvailable
        />
      </SecretStoresClientContext.Provider>
    );
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>{dialog}</SettingsDisplayMaskContext>
    );
    const mounted = render(pane(false));
    const form = screen.getByRole("form", { name: "Add an MCP server" });
    await user.type(within(form).getByLabelText("Name"), "Docs search");
    await user.type(within(form).getByLabelText("Command"), "npx");
    await user.click(within(form).getByRole("button", { name: "Add variable" }));
    await user.type(within(form).getByLabelText("Variable name"), "DOCS_TOKEN");
    await user.click(within(form).getByRole("checkbox", { name: "Secret" }));
    await user.click(await within(form).findByRole("checkbox", { name: "From 1Password" }));
    await user.type(within(form).getByLabelText("Item reference"), "op://Private/Docs/credential");
    mounted.rerender(pane(true));
    expect(within(form).getByRole("checkbox", { name: "From ••••" })).toBeChecked();
    expect(form.innerHTML).not.toMatch(/1Password|op:\/\/|Private\/Docs/);
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(addUserMcpServer).toHaveBeenCalledWith({
      name: "Docs search",
      server: {
        type: "stdio",
        command: "npx",
        args: [],
        env: [
          {
            name: "DOCS_TOKEN",
            value: "",
            secret: true,
            linked: { store: "onepassword", reference: "op://Private/Docs/credential" },
          },
        ],
      },
    });
  });

  it("names the credential store of the host's computer, not the window's", () => {
    // A Mac window driving a Linux host: the host keeps the secret, so the
    // host's own report names its computer.
    Object.defineProperty(window.navigator, "platform", {
      value: "MacIntel",
      configurable: true,
    });
    try {
      const dialog = (
        <AddMcpServerDialog
          client={{ addUserMcpServer: vi.fn() as never }}
          onAdded={vi.fn()}
          onClose={vi.fn()}
          open
          secretsAvailable
        />
      );
      const { unmount } = render(
        <HostPlatformContext.Provider value="linux">{dialog}</HostPlatformContext.Provider>,
      );
      expect(
        screen.getByText(/A secret value is kept in this computer's credential store/),
      ).toBeInTheDocument();
      unmount();

      render(<HostPlatformContext.Provider value="darwin">{dialog}</HostPlatformContext.Provider>);
      expect(
        screen.getByText(/A secret value is kept in this Mac's credential store/),
      ).toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(window.navigator, "platform");
    }
  });

  it("sends an address server with a header and shows the host's refusal in its own words", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn(
      async () =>
        ({
          kind: "extension-command-failed",
          failure: { category: "conflict", message: "A server with this name is already added." },
        }) as never,
    );
    render(
      <AddMcpServerDialog
        client={{ addUserMcpServer }}
        onAdded={vi.fn()}
        onClose={vi.fn()}
        open
        secretsAvailable={false}
      />,
    );
    const form = screen.getByRole("form", { name: "Add an MCP server" });
    await user.type(within(form).getByLabelText("Name"), "Remote");
    await user.click(within(form).getByRole("button", { name: "Address" }));
    await user.type(within(form).getByLabelText("Address"), "https://mcp.example/mcp");
    await user.click(within(form).getByRole("button", { name: "Add header" }));
    await user.type(within(form).getByLabelText("Header name"), "X-Team");
    await user.type(within(form).getByLabelText("Value"), "docs");
    expect(within(form).getByRole("checkbox", { name: "Secret" })).toBeDisabled();
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    expect(
      await screen.findByText("A server with this name is already added."),
    ).toBeInTheDocument();
    expect(addUserMcpServer).toHaveBeenCalledWith({
      name: "Remote",
      server: {
        type: "streamable-http",
        url: "https://mcp.example/mcp",
        headers: [{ name: "X-Team", value: "docs", secret: false }],
      },
    });
  });

  it("never sends a variable typed for a command as a header after switching to Address", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn(async () => ({ kind: "extension-state-updated" }) as never);
    render(
      <AddMcpServerDialog
        client={{ addUserMcpServer }}
        onAdded={vi.fn()}
        onClose={vi.fn()}
        open
        secretsAvailable
      />,
    );
    const form = screen.getByRole("form", { name: "Add an MCP server" });
    await user.type(within(form).getByLabelText("Name"), "Docs search");
    await user.click(within(form).getByRole("button", { name: "Add variable" }));
    await user.type(within(form).getByLabelText("Variable name"), "DOCS_TOKEN");
    await user.type(within(form).getByLabelText("Value"), "local-only-value");
    await user.click(within(form).getByRole("checkbox", { name: "Secret" }));

    await user.click(within(form).getByRole("button", { name: "Address" }));
    expect(within(form).queryByLabelText("Header name")).not.toBeInTheDocument();
    await user.type(within(form).getByLabelText("Address"), "https://mcp.example/mcp");
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    await waitFor(() => expect(addUserMcpServer).toHaveBeenCalled());
    expect(addUserMcpServer).toHaveBeenCalledWith({
      name: "Docs search",
      server: { type: "streamable-http", url: "https://mcp.example/mcp", headers: [] },
    });
    expect(JSON.stringify(addUserMcpServer.mock.calls)).not.toContain("local-only-value");

    // The variable is still there for the command if the person switches back.
    await user.click(within(form).getByRole("button", { name: "Command" }));
    expect(within(form).getByLabelText("Variable name")).toHaveValue("DOCS_TOKEN");
  });

  it("keeps a variable's name and value side by side on a phone instead of overlapping", () => {
    // Observed at 390px: the value sat in an auto-sized column that began
    // inside the name field, so the two inputs overlapped by 46px.
    const styles = readFileSync(
      resolve(process.cwd(), "src/styles/extensions-settings.css"),
      "utf8",
    ).replace(/\s+/g, " ");
    const narrow = /@container settings-content \(max-width: 640px\) \{(.*?)\} \}/.exec(
      styles.slice(styles.indexOf(".mcp-server-values__row")),
    )?.[1];
    expect(narrow).toMatch(
      /\.mcp-server-values__row \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); \}/,
    );
    expect(narrow).toMatch(/\.mcp-server-values__row > input \{ min-width: 0; \}/);
  });

  it("explains which launchers Strict blocks on macOS and how it treats the network opt-in", () => {
    render(
      <AddMcpServerDialog
        client={{ addUserMcpServer: vi.fn() }}
        onAdded={vi.fn()}
        onClose={vi.fn()}
        open
        secretsAvailable
      />,
    );
    expect(screen.getByRole("textbox", { name: "Command" })).toHaveAccessibleDescription(
      /Strict runs supported commands offline\. On macOS, Strict blocks launchers such as npx and uvx\./,
    );
    expect(
      screen.getByRole("checkbox", { name: "Allow outbound network access outside Strict" }),
    ).toHaveAccessibleDescription(/Strict ignores this setting\./);
  });

  it("keeps outbound network access unchecked by default and sends allowNetwork when opted in", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn(async () => ({
      kind: "extension-state-updated" as const,
      snapshot: {
        sequence: 1 as never,
        snapshotAt: "2026-07-28T12:00:00.000Z" as never,
        packages: [],
        collisions: [],
      },
    }));

    render(
      <AddMcpServerDialog
        client={{ addUserMcpServer }}
        onAdded={vi.fn()}
        onClose={vi.fn()}
        open
        secretsAvailable
      />,
    );

    const form = screen.getByRole("form", { name: "Add an MCP server" });
    const allowNet = within(form).getByRole("checkbox", {
      name: /Allow outbound network access outside Strict/,
    });
    expect(allowNet).not.toBeChecked();

    await user.type(within(form).getByLabelText("Name"), "Docs MCP");
    await user.type(within(form).getByLabelText("Command"), "npx");
    await user.type(within(form).getByLabelText("Arguments"), "-y\n@example/docs-mcp");
    await user.click(allowNet);
    await user.click(within(form).getByRole("button", { name: "Add server" }));

    expect(addUserMcpServer).toHaveBeenCalledWith({
      name: "Docs MCP",
      server: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@example/docs-mcp"],
        env: [],
        allowNetwork: true,
      },
    });
  });

  it.each([
    ["Add server", {}],
    ["Add only", { installOnly: true }],
  ])(
    "hands on the choice to offer the server in every new thread with %s",
    async (button, extra) => {
      const user = userEvent.setup();
      const added = {
        extensionId: "15000000-0000-4000-8000-000000000001",
        componentId: "server",
      } as never;
      const addUserMcpServer = vi.fn(
        async () =>
          ({ kind: "extension-state-updated", snapshot: {}, addedPackage: added }) as never,
      );
      const onAdded = vi.fn();
      render(
        <AddMcpServerDialog
          canOffer
          client={{ addUserMcpServer }}
          onAdded={onAdded}
          onClose={vi.fn()}
          open
          secretsAvailable
        />,
      );
      const choice = screen.getByRole("checkbox", { name: "Offer in every new thread" });
      expect(choice).not.toBeChecked();
      await user.type(screen.getByLabelText("Name"), "Docs");
      await user.type(screen.getByLabelText("Command"), "docs");
      await user.click(choice);
      await user.click(screen.getByRole("button", { name: button }));
      expect(addUserMcpServer).toHaveBeenCalledWith({
        name: "Docs",
        server: { type: "stdio", command: "docs", args: [], env: [] },
        ...extra,
      });
      expect(onAdded).toHaveBeenCalledWith(added, true);
    },
  );
});
