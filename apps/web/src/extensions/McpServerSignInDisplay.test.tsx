import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import {
  decodeMcpServerSignInView,
  type McpServerSignInView,
} from "@octant/contracts/extension-rpc";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { writeHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { McpServerSignInControl } from "./McpServerSignInControl";

const target = { extensionId: "44000000-0000-4000-8000-000000000002", componentId: "mcp-docs" };
const attempt = {
  attemptId: "55000000-0000-4000-8000-000000000001",
  expiresAt: "2026-11-20T12:10:00.000Z",
};
const computerName = "PrivateStudio";
const message = "Check with Opal on vault.outpost.";
const privateDetails = /PrivateStudio|Opal|outpost|private-code|127\.0\.0\.1|WXYZ-1234|href=/i;

function signIn(view: McpServerSignInView) {
  const openExternal = vi.fn();
  const mcpServerSignIn = vi.fn<ExtensionClient["mcpServerSignIn"]>().mockResolvedValue(view);
  const relayMcpServerSignIn = vi
    .fn<Required<ExtensionClient>["relayMcpServerSignIn"]>()
    .mockResolvedValue({ kind: "retry", remainingAttempts: 2, message });
  const client = { mcpServerSignIn, relayMcpServerSignIn };
  const control = (enabled: boolean) => (
    <SettingsDisplayMaskContext value={{ enabled, identities: ["Opal"] }}>
      <MarkdownLinkActionsContext value={{ openExternal }}>
        <McpServerSignInControl
          {...target}
          client={client}
          computerName={computerName}
          disabled={false}
          pollIntervalMs={60_000}
          registration={{
            guideUrl: "https://guide.outpost/private-code",
            setupSteps: ["Register for Opal."],
            requestedScopes: ["https://scope.outpost/private-code"],
            permissionNotice: "Opal must approve access.",
          }}
        />
      </MarkdownLinkActionsContext>
    </SettingsDisplayMaskContext>
  );
  const mounted = render(control(false));
  return {
    container: mounted.container,
    unmount: mounted.unmount,
    mask: (enabled: boolean) => mounted.rerender(control(enabled)),
    openExternal,
    mcpServerSignIn,
    relayMcpServerSignIn,
  };
}

describe("MCP sign-in in the Settings display scope", () => {
  it("protects the device code and both addresses while opening the exact verification link", async () => {
    const user = userEvent.setup();
    const url = "https://verify.outpost/device?user_code=WXYZ-1234";
    const view = decodeMcpServerSignInView({
      ...attempt,
      kind: "awaiting-device-code",
      issuerHost: "issuer.outpost",
      verificationUri: "https://verify.outpost/device",
      verificationUriComplete: url,
      userCode: "WXYZ-1234",
    });
    const { mask, container, openExternal, mcpServerSignIn } = signIn(view);
    expect(await screen.findByRole("link")).toHaveAttribute("href", url);
    mask(true);
    expect(container.innerHTML).not.toMatch(privateDetails);
    expect(screen.getByRole("code")).toHaveTextContent("••••");
    await user.click(screen.getByRole("button", { name: "Open verification page" }));
    expect(openExternal).toHaveBeenCalledWith(url);
    mask(false);
    expect(screen.getByRole("link")).toHaveAccessibleName(
      "Open verification page (https://verify.outpost/device)",
    );
    expect(screen.getByRole("code")).toHaveTextContent("WXYZ-1234");
    expect(mcpServerSignIn).toHaveBeenCalledTimes(1);
  });

  it("keeps the relay draft private and sends the original callback to the same attempt", async () => {
    const user = userEvent.setup();
    const authorizationUrl = "https://consent.outpost/authorize?state=private-code";
    const callbackUrl = "http://127.0.0.1:43125/oauth/callback?code=private-code";
    const { mask, container, openExternal, relayMcpServerSignIn } = signIn(
      decodeMcpServerSignInView({
        ...attempt,
        kind: "awaiting-consent",
        authorizationUrl,
        relayable: true,
        flow: "relay",
      }),
    );
    const field = await screen.findByLabelText("Callback address");
    await user.type(field, callbackUrl);
    mask(true);
    expect(field).toHaveValue("••••");
    expect(field).toHaveAttribute("readonly");
    expect(container.innerHTML).not.toMatch(privateDetails);
    await user.click(screen.getByRole("button", { name: "Open the sign-in page" }));
    expect(openExternal).toHaveBeenCalledWith(authorizationUrl);
    mask(false);
    expect(field).toHaveValue(callbackUrl);
    expect(screen.getByRole("link")).toHaveAttribute("href", authorizationUrl);
    mask(true);
    await user.click(screen.getByRole("button", { name: "Finish sign-in" }));
    expect(relayMcpServerSignIn).toHaveBeenCalledWith({
      attemptId: attempt.attemptId,
      callbackUrl,
    });
    expect(await screen.findByText(/Try again or cancel sign-in/)).toBeVisible();
    expect(container.innerHTML).not.toMatch(privateDetails);
    mask(false);
    expect(screen.getByText(message)).toBeVisible();
    expect(field).toHaveValue("");
  });

  it("keeps the signed-in account, issuer and grant details out of the DOM and signs out the original target", async () => {
    const user = userEvent.setup();
    const view = {
      kind: "signed-in",
      issuer: "login.outpost",
      account: { workspaceId: "Team42", userId: "U456", grantedScopes: ["private-code"] },
    } as const;
    const before = JSON.stringify(view);
    const { mask, container, mcpServerSignIn } = signIn(view);
    expect(await screen.findByText(/Team42/)).toBeVisible();
    mask(true);
    expect(container.innerHTML).not.toMatch(privateDetails);
    expect(container.innerHTML).not.toMatch(/Team42|U456/);
    expect(screen.getByRole("status")).toHaveTextContent("Signed in through ••••");
    mask(false);
    expect(screen.getByText(/U456/)).toBeVisible();
    expect(screen.getByText(/private-code/)).toBeVisible();
    expect(mcpServerSignIn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(view)).toBe(before);
    mask(true);
    mcpServerSignIn.mockResolvedValueOnce({ kind: "signed-out" });
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mcpServerSignIn).toHaveBeenLastCalledWith({ kind: "sign-out", ...target });
    expect(await screen.findByText("Not signed in")).toBeVisible();
    expect(container.innerHTML).not.toMatch(privateDetails);
  });

  it("keeps the account reveal preference separate and never reveals the account while masked", async () => {
    const user = userEvent.setup();
    writeHideAccountIdentities(true);
    const { mask, container, unmount } = signIn({
      kind: "signed-in",
      issuer: "login.outpost",
      account: { userId: "U456" },
    });
    try {
      await user.click(await screen.findByRole("button", { name: "Reveal account" }));
      expect(container).toHaveTextContent("U456");
      mask(true);
      expect(container.innerHTML).not.toContain("U456");
      expect(screen.queryByRole("button", { name: "Reveal account" })).toBeNull();
      mask(false);
      expect(await screen.findByRole("button", { name: "Reveal account" })).toBeVisible();
      expect(container.innerHTML).not.toContain("U456");
    } finally {
      unmount();
      writeHideAccountIdentities(false);
    }
  });

  it.each([
    { kind: "client-setup-required", message },
    { kind: "refused", reason: "denied", message },
    { kind: "cancel-pending", message },
    { kind: "status-unavailable", message },
    { kind: "sign-out-pending", message },
  ] as const)(
    "replaces the host's $kind message without requesting another status",
    async (view) => {
      const { mask, container, mcpServerSignIn } = signIn(view);
      expect(await screen.findByRole("status")).toHaveTextContent(message);
      mask(true);
      expect(screen.getByRole("status")).not.toBeEmptyDOMElement();
      expect(container.innerHTML).not.toMatch(privateDetails);
      mask(false);
      expect(screen.getByRole("status")).toHaveTextContent(message);
      expect(mcpServerSignIn).toHaveBeenCalledTimes(1);
    },
  );
});
