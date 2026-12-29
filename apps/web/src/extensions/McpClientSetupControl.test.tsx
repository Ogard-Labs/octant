import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { McpServerSignInView } from "@octant/contracts/extension-rpc";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { SecretStoresClientContext } from "../settings/SecretStoresClientContext";
import { McpServerSignInControl } from "./McpServerSignInControl";

const target = { extensionId: "44000000-0000-4000-8000-000000000002", componentId: "mcp-docs" };
const prepared: Extract<McpServerSignInView, { kind: "client-setup" }> = {
  kind: "client-setup",
  resource: "https://mcp.example/mcp",
  issuer: "https://auth.example",
  tokenEndpoint: "https://auth.example/token",
  callback: "http://127.0.0.1:43125/oauth/callback",
  metadataClientSupported: true,
  authenticationMethods: ["none", "client_secret_post", "client_secret_basic"],
  secretStoreAvailable: true,
};

const binding = {
  resource: prepared.resource,
  issuer: prepared.issuer,
  tokenEndpoint: prepared.tokenEndpoint,
  callback: prepared.callback,
};

function setup(
  options: {
    readonly view?: typeof prepared;
    readonly refuseSave?: boolean;
    readonly removed?: boolean;
    readonly linked?: boolean;
    readonly disabled?: boolean;
  } = {},
) {
  const mcpServerSignIn = vi.fn<ExtensionClient["mcpServerSignIn"]>(async (request) => {
    if (request.kind === "prepare-client") return options.view ?? prepared;
    if (request.kind === "save-client" && options.removed) return { kind: "not-applicable" };
    if (request.kind === "save-client" && options.refuseSave)
      return {
        kind: "refused",
        reason: "unavailable",
        message: "Unlock the linked store and try again.",
      };
    return request.kind === "save-client" ? { kind: "client-configured" } : { kind: "signed-out" };
  });
  const control = (
    <McpServerSignInControl
      client={{ mcpServerSignIn }}
      {...target}
      disabled={options.disabled ?? false}
    />
  );
  const content = options.linked ? (
    <SecretStoresClientContext.Provider
      value={
        {
          read: async () => ({
            kind: "secret-stores-view",
            stores: [{ kind: "onepassword", linked: true, label: "1Password" }],
          }),
        } as never
      }
    >
      {control}
    </SecretStoresClientContext.Provider>
  ) : (
    control
  );
  const pane = (enabled: boolean) => (
    <SettingsDisplayMaskContext value={{ enabled }}>{content}</SettingsDisplayMaskContext>
  );
  const mounted = render(pane(false));
  return { mcpServerSignIn, mask: (enabled: boolean) => mounted.rerender(pane(enabled)) };
}

describe("MCP application identity setup", () => {
  it("projects setup fields and refusals while copying and saving the originals", async () => {
    const user = userEvent.setup();
    const { mcpServerSignIn, mask } = setup({ linked: true });
    const clientId = "client-537";
    const reference = "op://Vault/Team7/client secret";
    const failure = "Client setup for Team7 was refused.";
    const refusal = { kind: "refused", reason: "unavailable", message: failure } as const;
    const prepare = await screen.findByRole("button", { name: "Client setup" });
    mcpServerSignIn.mockResolvedValueOnce(refusal);
    await user.click(prepare);
    expect(await screen.findByText(failure)).toBeVisible();
    mask(true);
    expect(document.body.innerHTML).not.toContain("Team7");
    mask(false);
    await user.click(prepare);
    await user.type(await screen.findByLabelText("Client ID"), clientId);
    await user.click(screen.getByRole("button", { name: "Client secret (POST)" }));
    const secret = screen.getByLabelText("Client secret item reference");
    await waitFor(() => expect(secret).toBeEnabled());
    await user.type(secret, reference);
    mask(true);
    const privateDetails = /Team7|client-537|mcp\.example|auth\.example|127\.0\.0\.1|43125/;
    expect(document.body.innerHTML).not.toMatch(privateDetails);
    for (const input of screen.getAllByRole("textbox")) {
      expect(input).toHaveValue("••••");
      expect(input).toHaveAttribute("readonly");
    }
    await user.click(screen.getByRole("button", { name: "Copy callback" }));
    expect(await navigator.clipboard.readText()).toBe(prepared.callback);
    mcpServerSignIn.mockResolvedValueOnce(refusal);
    await user.click(screen.getByRole("button", { name: "Save client setup" }));
    expect(await screen.findByRole("alert")).not.toHaveTextContent(failure);
    expect(document.body.innerHTML).not.toMatch(privateDetails);
    expect(mcpServerSignIn).toHaveBeenLastCalledWith({
      kind: "save-client",
      ...target,
      setup: {
        binding,
        kind: "registered",
        clientId,
        authentication: "client_secret_post",
        secret: { store: "onepassword", reference },
      },
    });
    mask(false);
    expect(screen.getByRole("alert")).toHaveTextContent(failure);
    expect(screen.getByLabelText("Client ID")).toHaveValue(clientId);
    expect(secret).toHaveValue(reference);
    expect(secret).not.toHaveAttribute("readonly");
    expect(mcpServerSignIn).toHaveBeenCalledTimes(4);
  });

  it("uses an agentic Desktop public client for Google and describes optional write access before saving", async () => {
    const user = userEvent.setup();
    const google = {
      ...prepared,
      resource: "https://gmailmcp.googleapis.com/mcp/v1",
      issuer: "https://accounts.google.com",
      tokenEndpoint: "https://oauth2.googleapis.com/token",
      metadataClientSupported: false,
      authenticationMethods: ["none"] as const,
      secretStoreAvailable: false,
    };
    const { mcpServerSignIn } = setup({ view: google });
    await user.click(await screen.findByRole("button", { name: "Client setup" }));
    expect(await screen.findByText(/Google requires a Cloud project/)).toBeVisible();
    expect(
      screen.getByText("Search and read mail, with optional permission to create drafts and send."),
    ).toBeVisible();
    expect(screen.getByText(/AI-powered agent/)).toBeVisible();
    expect(screen.queryByLabelText("Client secret item reference")).toBeNull();
    await user.type(
      screen.getByLabelText("Desktop client ID"),
      "123-test.apps.googleusercontent.com",
    );
    await user.click(screen.getByRole("button", { name: "Save client setup" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mcpServerSignIn).toHaveBeenCalledWith({
      kind: "save-client",
      ...target,
      setup: {
        kind: "registered",
        binding: {
          resource: google.resource,
          issuer: google.issuer,
          tokenEndpoint: google.tokenEndpoint,
          callback: google.callback,
        },
        clientId: "123-test.apps.googleusercontent.com",
        authentication: "none",
      },
    });
    expect(mcpServerSignIn.mock.calls.some(([request]) => request.kind === "begin")).toBe(false);
  });
  it("explains creator-only Personal setup and keeps an existing Desktop client separate from file consent", async () => {
    const user = userEvent.setup();
    const { mcpServerSignIn, mask } = setup({
      view: {
        ...prepared,
        resource: "https://drivemcp.googleapis.com/mcp/v1",
        issuer: "https://accounts.google.com",
        tokenEndpoint: "https://oauth2.googleapis.com/token",
        suggestedGoogleClientId: "123-existing.apps.googleusercontent.com",
        authenticationMethods: ["none"],
        secretStoreAvailable: false,
      },
    });
    await user.click(await screen.findByRole("button", { name: "Client setup" }));
    expect(await screen.findByLabelText("Desktop client ID")).toHaveValue(
      "123-existing.apps.googleusercontent.com",
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Client setup" })).toHaveFocus(),
    );
    expect(screen.getByText(/Personal mode.*creator/)).toBeVisible();
    expect(screen.getByText(/Internal or External.*organization/)).toBeVisible();
    expect(screen.getByText(/drive.readonly.*drive.file/)).toBeVisible();
    expect(screen.getByText(/Choose files.*Cloud documents/)).toBeVisible();
    mask(true);
    expect(document.body.innerHTML).not.toMatch(/123-existing|127\.0\.0\.1|43125/);
    expect(screen.getByLabelText("Desktop client ID")).toHaveAttribute("readonly");
    expect(screen.getByRole("link", { name: "Google Desktop client setup" })).toHaveAttribute(
      "href",
      "https://developers.google.com/workspace/guides/configure-mcp-servers",
    );
    mask(false);
    expect(screen.getByLabelText("Desktop client ID")).toHaveValue(
      "123-existing.apps.googleusercontent.com",
    );
    await user.keyboard("{Escape}");
    expect(mcpServerSignIn.mock.calls.map(([request]) => request.kind)).toEqual([
      "status",
      "prepare-client",
    ]);
  });

  it.each([
    ["docs", "documents"],
    ["sheets", "spreadsheets"],
    ["slides", "presentations"],
  ])("shows both %s scope choices without starting sign-in", async (service, scope) => {
    const { mcpServerSignIn } = setup({
      view: {
        ...prepared,
        resource: "https://" + service + "mcp.googleapis.com/mcp/v1",
        issuer: "https://accounts.google.com",
        tokenEndpoint: "https://oauth2.googleapis.com/token",
        authenticationMethods: ["none"],
        secretStoreAvailable: false,
      },
    });
    await userEvent.setup().click(await screen.findByRole("button", { name: "Client setup" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Read-only access requests " + scope + ".readonly");
    expect(dialog).toHaveTextContent("Editing requests " + scope + ".");
    expect(screen.getByRole("link", { name: "Google Desktop client setup" })).toHaveAttribute(
      "href",
      "https://developers.google.com/workspace/" + service + "/api/guides/configure-mcp-server",
    );
    expect(screen.queryByLabelText("Client secret item reference")).toBeNull();
    expect(mcpServerSignIn.mock.calls.map(([request]) => request.kind)).toEqual([
      "status",
      "prepare-client",
    ]);
  });

  it("selects the only advertised confidential method and saves the exact displayed localhost callback separately from consent", async () => {
    const user = userEvent.setup();
    const slack = {
      ...prepared,
      resource: "https://mcp.slack.com",
      issuer: "https://mcp.slack.com",
      tokenEndpoint: "https://slack.com/api/oauth.v2.user.access",
      callback: "http://localhost:43125/oauth/callback",
      metadataClientSupported: false,
      authenticationMethods: ["client_secret_post"] as const,
    };
    const { mcpServerSignIn } = setup({ linked: true, view: slack });
    await user.click(await screen.findByRole("button", { name: "Client setup" }));
    expect(await screen.findByLabelText("Callback address")).toHaveValue(slack.callback);
    await user.type(screen.getByLabelText("Client ID"), "owned-slack-client");
    const item = await screen.findByLabelText("Client secret item reference");
    await waitFor(() => expect(item).toBeEnabled());
    await user.type(item, "op://Private/Slack/client secret");
    await user.click(screen.getByRole("button", { name: "Save client setup" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mcpServerSignIn).toHaveBeenCalledWith({
      kind: "save-client",
      ...target,
      setup: {
        binding: {
          resource: slack.resource,
          issuer: slack.issuer,
          tokenEndpoint: slack.tokenEndpoint,
          callback: slack.callback,
        },
        kind: "registered",
        clientId: "owned-slack-client",
        authentication: "client_secret_post",
        secret: { store: "onepassword", reference: "op://Private/Slack/client secret" },
      },
    });
    expect(mcpServerSignIn.mock.calls.some(([request]) => request.kind === "begin")).toBe(false);
  });
  it("discovers only after a click, shows and copies the exact callback, and saves separately from consent", async () => {
    const user = userEvent.setup();
    const { mcpServerSignIn } = setup();
    await screen.findByText("Not signed in");
    expect(mcpServerSignIn).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Client setup" }));
    expect(await screen.findByRole("dialog", { name: "Client setup" })).toBeInTheDocument();
    expect(screen.getByLabelText("Callback address")).toHaveValue(prepared.callback);
    expect(screen.getByLabelText("Authorization server")).toHaveValue(prepared.issuer);
    await user.click(screen.getByRole("button", { name: "Copy callback" }));
    expect(await navigator.clipboard.readText()).toBe(prepared.callback);
    await user.click(screen.getByRole("button", { name: "Save client setup" }));
    expect(screen.getByLabelText("Client ID")).toHaveFocus();
    await user.type(screen.getByLabelText("Client ID"), "owned-public-client");
    await user.click(screen.getByRole("button", { name: "Save client setup" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Client setup saved.")).toBeInTheDocument();
    expect(mcpServerSignIn).toHaveBeenCalledWith({
      kind: "save-client",
      ...target,
      setup: {
        binding,
        kind: "registered",
        clientId: "owned-public-client",
        authentication: "none",
      },
    });
    expect(mcpServerSignIn.mock.calls.some(([request]) => request.kind === "begin")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(mcpServerSignIn).toHaveBeenLastCalledWith({ kind: "begin", ...target });
  });

  it("offers advertised metadata identity and preserves input on a refused save", async () => {
    const user = userEvent.setup();
    const { mcpServerSignIn } = setup({ refuseSave: true });
    await user.click(await screen.findByRole("button", { name: "Client setup" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Client metadata URL" }));
    await user.type(
      screen.getByLabelText("Client metadata URL"),
      "https://client.example/app.json",
    );
    await user.click(screen.getByRole("button", { name: "Save client setup" }));
    expect(await screen.findByText("Unlock the linked store and try again.")).toBeInTheDocument();
    expect(screen.getByLabelText("Client metadata URL")).toHaveValue(
      "https://client.example/app.json",
    );
    expect(mcpServerSignIn).toHaveBeenCalledWith({
      kind: "save-client",
      ...target,
      setup: {
        binding,
        kind: "metadata-document",
        clientId: "https://client.example/app.json",
        authentication: "none",
      },
    });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "Client setup" })).toHaveFocus());
  });

  it("disables unadvertised metadata and unavailable secret setup with a reason", async () => {
    const user = userEvent.setup();
    setup({ view: { ...prepared, metadataClientSupported: false, secretStoreAvailable: false } });
    await user.click(await screen.findByRole("button", { name: "Client setup" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("button", { name: "Client metadata URL" })).toBeDisabled();
    expect(
      screen.getByText("This authorization server does not advertise client metadata URLs."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Client secret (POST)" }));
    expect(screen.getByLabelText("Client secret item reference")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save client setup" })).toBeDisabled();
    expect(screen.getByText(/Link a password manager in Settings to choose/)).toBeInTheDocument();
  });

  it("says where a client secret is chosen when no store can be read here, rather than that none is linked", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: "Client setup" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Client secret (POST)" }));
    expect(
      screen.getByText(
        "A client secret is chosen in Settings › MCP & Connectors on that computer's own window.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Link a password manager/)).not.toBeInTheDocument();
  });

  it("uses a linked item address without exposing a broker id or a raw-secret input", async () => {
    const user = userEvent.setup();
    const { mcpServerSignIn } = setup({ linked: true });
    await user.click(await screen.findByRole("button", { name: "Client setup" }));
    await screen.findByRole("dialog");
    await user.type(screen.getByLabelText("Client ID"), "owned-confidential-client");
    await user.click(screen.getByRole("button", { name: "Client secret (Basic)" }));
    const item = await screen.findByLabelText("Client secret item reference");
    await waitFor(() => expect(item).toBeEnabled());
    await user.type(item, "op://Private/My app/client secret");
    await user.click(screen.getByRole("button", { name: "Save client setup" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mcpServerSignIn).toHaveBeenCalledWith({
      kind: "save-client",
      ...target,
      setup: {
        binding,
        kind: "registered",
        clientId: "owned-confidential-client",
        authentication: "client_secret_basic",
        secret: { store: "onepassword", reference: "op://Private/My app/client secret" },
      },
    });
  });
  it("does not acknowledge a removed target as saved application setup", async () => {
    const user = userEvent.setup();
    setup({ removed: true });
    await user.click(await screen.findByRole("button", { name: "Client setup" }));
    await screen.findByRole("dialog");
    await user.type(screen.getByLabelText("Client ID"), "kept-client");
    await user.click(screen.getByRole("button", { name: "Save client setup" }));
    expect(
      await screen.findByText("The server is no longer available for client setup."),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Client ID")).toHaveValue("kept-client");
    expect(screen.queryByText("Client setup saved.")).not.toBeInTheDocument();
  });
});
