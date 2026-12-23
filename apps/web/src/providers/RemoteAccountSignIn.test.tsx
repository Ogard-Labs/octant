import { decodeHostId } from "@octant/contracts/host";
import {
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

it.each(["codex", "claude", "antigravity", "isolated-google"] as const)(
  "runs %s account controls on the paired computer and opens the provider page here",
  async (login) => {
    const user = userEvent.setup();
    const codex = login === "codex";
    const isolated = login === "isolated-google";
    const driverKind = isolated ? "antigravity" : login;
    const displayName = login === "antigravity" ? "Personal" : "Team";
    const instance = decodeProviderInstance({
      id: instanceId,
      driverKind,
      displayName,
      configuration: codex
        ? { kind: "codex-cli", binaryPath: "/opt/bin/codex", codexHome: "/profiles/team" }
        : login === "claude"
          ? {
              kind: "claude-agent-sdk",
              binaryPath: "/opt/bin/claude",
              authentication: "subscription",
              configDirectory: "/profiles/team",
            }
          : {
              kind: "antigravity-acp",
              binaryPath: "/opt/bin/agy",
              ...(isolated ? { authentication: login } : {}),
            },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 2,
      createdAt: "2026-12-16T12:00:00.000Z",
      updatedAt: "2026-12-16T12:00:00.000Z",
    });
    const signInUrl = codex
      ? "https://auth.openai.com/codex/device"
      : login === "claude"
        ? "https://claude.com/cai/oauth/authorize"
        : "https://accounts.google.com/o/oauth2/auth";
    const calls: ProviderRegistryCommand[] = [];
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
            return Response.json({
              kind: "provider-authentication-started",
              instanceId,
              attempt: {
                attemptId: "attempt",
                signInUrl,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                ...(codex ? { userCode: "ABCD-12345" } : { codeEntry: true }),
              },
            });
          case "cancel-provider-authentication":
            return Response.json({ kind: "provider-authentication-cancelled", instanceId });
          case "sign-out-provider-cli":
            return Response.json({ kind: "provider-cli-signed-out", instanceId });
          case "complete-provider-authentication":
            return Response.json({ kind: "provider-authentication-pending", instanceId });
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
      if (codex) {
        await user.click(copy);
        expect(await navigator.clipboard.readText()).toBe(signInUrl);
        expect(panel).toHaveTextContent("ABCD-12345");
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
      await user.click(within(panel).getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(calls).toContainEqual({
          kind: "cancel-provider-authentication",
          instanceId,
          attemptId: "attempt",
        }),
      );
      if (isolated) {
        // Only the standalone CLI can log out, and that would sign out the personal account.
        await user.click(screen.getByRole("button", { name: `More actions for ${displayName}` }));
        expect(await screen.findByRole("menuitem", { name: "Sign in" })).toBeEnabled();
        expect(screen.queryByRole("menuitem", { name: "Sign out…" })).toBeNull();
        expect(calls.some((call) => call.kind === "sign-out-provider-cli")).toBe(false);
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
