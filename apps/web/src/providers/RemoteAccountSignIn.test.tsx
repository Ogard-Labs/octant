import { decodeHostId } from "@octant/contracts/host";
import {
  acpAgentProfile,
  decodeProviderInstance,
  decodeProviderRegistryCommand,
  type ProviderRegistryCommand,
} from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { readyPairedBridge } from "../host/pairedComputerTestBridge.test-support";
import { RemoteComputerProviderScope } from "../settings/RemoteComputerProviders";
import { ProviderSettingsView } from "./ProviderSettingsView";
import { providerSettingsViewProps } from "./providerSettingsViewProps";

const hostId = decodeHostId("70000000-0000-4000-8000-000000000001");
const instanceId = "70000000-0000-4000-8000-000000000002";

it.each([
  ["codex", "https://auth.openai.com/codex/device", "ABCD-12345"],
  ["claude", "https://claude.com/cai/oauth/authorize", undefined],
  ["antigravity", "https://accounts.google.com/o/oauth2/auth", undefined],
  ["isolated-google", "https://accounts.google.com/o/oauth2/auth", undefined],
  ["grok", "https://accounts.x.ai/oauth2/device", "ABCD-EFGH"],
  ["kimi-code", "https://www.kimi.com/code/authorize_device?user_code=ABCD-EFGH", "ABCD-EFGH"],
  ["kilo", "https://uts.kiloapps.io/device", "ABCD-EFGH"],
  [
    "devin",
    "https://windsurf.com/devin/account/login?response_type=code&code_challenge_method=S256&code_challenge=test&state=test",
    undefined,
  ],
] as const)(
  "runs %s account controls on the paired computer and opens the provider page here",
  async (login, signInUrl, userCode) => {
    const user = userEvent.setup();
    const driverKind = login === "isolated-google" ? "antigravity" : login;
    const separateAcp =
      driverKind !== "codex" && driverKind !== "claude" && driverKind !== "antigravity";
    const isolated = login === "isolated-google" || separateAcp;
    const displayName = login === "antigravity" ? "Personal" : "Team";
    const instance = decodeProviderInstance({
      id: instanceId,
      driverKind,
      displayName,
      configuration:
        driverKind === "codex"
          ? { kind: "codex-cli", binaryPath: "/opt/bin/codex", codexHome: "/profiles/team" }
          : driverKind === "claude"
            ? {
                kind: "claude-agent-sdk",
                binaryPath: "/opt/bin/claude",
                authentication: "subscription",
                configDirectory: "/profiles/team",
              }
            : {
                kind: `${driverKind}-acp`,
                binaryPath: `/opt/bin/${acpAgentProfile(driverKind).executable}`,
                ...(isolated
                  ? { authentication: separateAcp ? "isolated-account" : "isolated-google" }
                  : {}),
              },
      ...(separateAcp
        ? { isolatedAccountSignIn: true, isolatedAccountHome: "/profiles/team" }
        : {}),
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 2,
      createdAt: "2026-12-16T12:00:00.000Z",
      updatedAt: "2026-12-16T12:00:00.000Z",
    });
    const calls: ProviderRegistryCommand[] = [];
    let starts = 0;
    const openBrowserExternal = vi.fn(async () => undefined);
    const bridge = await readyPairedBridge([], {
      actsAsHostPerson: true,
      accessLevel: "full",
      handleProductRequest: ({ path, body }) => {
        if (path === "/api/providers/bootstrap") {
          return Response.json({
            instances: [instance],
            defaults: { permissionPersistence: "current-session", version: 1 },
            observedStates: [],
          });
        }
        if (path !== "/api/providers/commands") return undefined;
        const command = decodeProviderRegistryCommand(body);
        calls.push(command);
        switch (command.kind) {
          case "begin-provider-authentication":
            starts += 1;
            return Response.json({
              kind: "provider-authentication-started",
              instanceId,
              attempt: {
                attemptId: starts === 1 ? "attempt" : "retry",
                signInUrl,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                ...(userCode
                  ? { userCode: starts === 1 ? userCode : "RETR-Y123" }
                  : { codeEntry: true }),
              },
            });
          case "cancel-provider-authentication":
            return Response.json({ kind: "provider-authentication-cancelled", instanceId });
          case "sign-out-provider-cli":
            return Response.json({ kind: "provider-cli-signed-out", instanceId });
          case "complete-provider-authentication":
            return Response.json({
              kind: "provider-authentication-pending",
              instanceId,
              ...(login === "kilo" && command.attemptId === "attempt"
                ? { nextUserCode: "TEAM-5678" }
                : {}),
            });
          case "check-provider-latest-version":
            return Response.json({ kind: "provider-latest-version", instanceId });
          default:
            return undefined;
        }
      },
    });
    try {
      render(
        <RemoteComputerProviderScope
          externalUrlHost={{ openBrowserExternal }}
          slot={{
            hostId,
            kind: "remote",
            displayName: "Devbox",
            state: { kind: "ready", hostId: String(hostId), displayName: "Devbox" },
            bridge,
          }}
        >
          {(remote) => (
            <ProviderSettingsView
              {...providerSettingsViewProps(
                remote.providerController,
                remote.keyHost,
                remote.externalUrlHost,
              )}
              showManagedOpenCodeUpdate={false}
            />
          )}
        </RemoteComputerProviderScope>,
      );
      await user.click(await screen.findByRole("button", { name: `Details for ${displayName}` }));
      const choose = async (name: string) => {
        await user.click(screen.getByRole("button", { name: `More actions for ${displayName}` }));
        await user.click(await screen.findByRole("menuitem", { name }));
      };
      await choose("Sign in");
      const panel = await screen.findByRole("group", { name: `Sign in ${displayName}` });
      expect(calls).toContainEqual({
        kind: "begin-provider-authentication",
        instanceId,
        expectedVersion: instance.version,
      });
      expect(panel).toHaveTextContent("Devbox");
      await user.click(within(panel).getByRole("button", { name: "Open sign-in page" }));
      expect(openBrowserExternal).toHaveBeenCalledWith(signInUrl);
      const copy = within(panel).getByRole("button", { name: "Copy sign-in link" });
      if (userCode) {
        await user.click(copy);
        expect(await navigator.clipboard.readText()).toBe(signInUrl);
        expect(panel).toHaveTextContent(userCode);
        expect(within(panel).queryByLabelText("Code from the sign-in page")).toBeNull();
      } else {
        const write = vi
          .spyOn(navigator.clipboard, "writeText")
          .mockRejectedValueOnce(new Error("Unavailable"));
        await user.click(copy);
        write.mockRestore();
        const link = await within(panel).findByLabelText("Sign-in link to copy");
        expect(link).toHaveValue(signInUrl);
        expect(link).toHaveFocus();
        expect(link).toHaveAttribute("readonly");
        await user.type(within(panel).getByLabelText("Code from the sign-in page"), "answer");
        await user.click(within(panel).getByRole("button", { name: "Use code" }));
        await waitFor(() =>
          expect(calls).toContainEqual({
            kind: "complete-provider-authentication",
            instanceId,
            attemptId: "attempt",
            code: "answer",
          }),
        );
      }
      if (login === "kilo") {
        await within(panel).findByText("TEAM-5678", {}, { timeout: 5_000 });
        expect(panel).toHaveTextContent("To connect your organization, enter");
        expect(panel).not.toHaveTextContent("ABCD-EFGH");
        expect(starts).toBe(1);
        expect(calls.some((call) => call.kind === "cancel-provider-authentication")).toBe(false);
        await user.click(within(panel).getByRole("button", { name: "Open sign-in page" }));
        expect(openBrowserExternal).toHaveBeenLastCalledWith(signInUrl);
      }
      await user.click(within(panel).getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(calls).toContainEqual({
          kind: "cancel-provider-authentication",
          instanceId,
          attemptId: "attempt",
        }),
      );
      if (isolated) {
        // A standalone logout could affect a different account.
        await user.click(screen.getByRole("button", { name: `More actions for ${displayName}` }));
        expect(await screen.findByRole("menuitem", { name: "Sign in" })).toBeEnabled();
        expect(screen.queryByRole("menuitem", { name: "Sign out…" })).toBeNull();
        expect(calls.some((call) => call.kind === "sign-out-provider-cli")).toBe(false);
        if (login === "kilo") {
          await user.click(screen.getByRole("menuitem", { name: "Sign in" }));
          const retry = await screen.findByRole("group", { name: "Sign in Team" });
          expect(retry).toHaveTextContent("RETR-Y123");
          expect(retry).not.toHaveTextContent(/organization|TEAM-5678|ABCD-EFGH/);
          await user.click(within(retry).getByRole("button", { name: "Cancel" }));
        }
        return;
      }
      await choose("Sign out…");
      const confirm = await screen.findByRole("dialog", {
        name: `Sign out of ${displayName} on Devbox?`,
      });
      expect(calls.some((call) => call.kind === "sign-out-provider-cli")).toBe(false);
      await user.click(within(confirm).getByRole("button", { name: "Sign out" }));
      await waitFor(() =>
        expect(calls).toContainEqual({
          kind: "sign-out-provider-cli",
          instanceId,
          expectedVersion: 2,
        }),
      );
    } finally {
      bridge.disconnect();
    }
  },
);
