import type {
  AggregateId,
  HostId,
  HubMemberId,
  ProviderInstanceId,
  ProviderRegistryCommand,
  ProviderRegistryCommandResult,
  ProviderRegistrySnapshot,
  UtcTimestamp,
} from "@octant/contracts";
import type { AppUpdateState } from "@octant/contracts/app-updates";
import type { MemberInstallCommand, MemberInstallResult } from "@octant/contracts/shield-servers";
import { UPDATE_CLIENT_MESSAGE } from "@octant/domain";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { FleetUpdateDialog } from "./FleetUpdateDialog";
import type { FleetUpdateSources } from "./fleetUpdateEngine";
import { makeSnapshot } from "./hostUpdateManagement.test-support";

const SERVER_ID = "70000000-0000-4000-8000-000000000001" as AggregateId;
const MEMBER_ID = "70000000-0000-4000-8000-000000000011" as HubMemberId;
const PLAN_ID = "70000000-0000-4000-8000-000000000021" as AggregateId;
const UPDATE_ID = "70000000-0000-4000-8000-000000000031" as AggregateId;
const LOCAL_CLAUDE_ID = "80000000-0000-4000-8000-000000000001" as ProviderInstanceId;

function makeSources(overrides: Partial<FleetUpdateSources> = {}): {
  readonly sources: FleetUpdateSources;
  readonly installAppUpdate: ReturnType<typeof vi.fn>;
  readonly memberInstall: ReturnType<typeof vi.fn>;
  readonly providerExecute: ReturnType<typeof vi.fn>;
} {
  const installAppUpdate = vi.fn(async () => ({ kind: "installing" as const }));
  const providerExecute = vi.fn(
    async (command: ProviderRegistryCommand): Promise<ProviderRegistryCommandResult> => {
      if (command.kind === "check-provider-latest-version") {
        return {
          kind: "provider-latest-version",
          instanceId: command.instanceId,
          latestVersion: "2.1.314",
        };
      }
      if (command.kind === "update-provider-cli") {
        return {
          kind: "provider-cli-updated",
          instanceId: command.instanceId,
          status: "updated",
          previousVersion: "2.1.300",
          currentVersion: "2.1.314",
        };
      }
      throw new Error(`Unexpected provider command ${command.kind}`);
    },
  );
  const memberInstall = vi.fn(
    async (command: MemberInstallCommand): Promise<MemberInstallResult> => {
      if (command.kind === "list-member-computers") {
        return {
          kind: "member-computers",
          members: [
            {
              serverId: SERVER_ID,
              target: "linux-x64",
              artifactVersion: "0.1.0",
              listenAddress: "100.64.0.10",
              listenPort: 8443,
              memberId: MEMBER_ID,
            },
          ],
        };
      }
      if (command.kind === "prepare-member-update") {
        return {
          kind: "member-update-plan",
          plan: {
            planId: PLAN_ID,
            serverId: SERVER_ID,
            alias: "devbox01",
            user: "deploy",
            target: "linux-x64",
            fromVersion: "0.1.0",
            toVersion: "0.2.0",
            ring: "stable",
            signature: "verified",
            installRoot: "/home/deploy/.local/state/octant/install",
            storeMigration: false,
            drains: ["wait", "stop-now"],
          },
        };
      }
      if (command.kind === "confirm-member-update") {
        return {
          kind: "member-update-progress",
          progress: {
            updateId: UPDATE_ID,
            serverId: SERVER_ID,
            state: "updated",
            steps: [],
          },
        };
      }
      throw new Error(`Unexpected command ${command.kind}`);
    },
  );

  const localState: AppUpdateState = {
    status: "ready",
    currentVersion: "0.1.0" as AppUpdateState["currentVersion"],
    automaticChecks: true,
    ring: "stable",
    available: {
      product: "octant",
      version: "0.2.0" as AppUpdateState["currentVersion"],
      platform: "darwin",
      arch: "arm64",
      ring: "stable",
      url: "https://updates.example.test/Octant.zip",
      sha256: "a".repeat(64),
      releasedAt: "2026-11-28T09:00:00.000Z" as UtcTimestamp,
    },
  };

  const sources: FleetUpdateSources = {
    localApp: {
      displayName: "This Mac",
      state: localState,
      downloadAppUpdate: vi.fn(async () => localState),
      installAppUpdate,
    },
    localProviderClient: {
      bootstrap: vi.fn(
        async () =>
          ({
            instances: [
              {
                id: LOCAL_CLAUDE_ID,
                driverKind: "claude",
                displayName: "Claude Code",
                enabled: true,
              },
            ],
            observedStates: [
              {
                instanceId: LOCAL_CLAUDE_ID,
                readiness: "ready",
                detectedVersion: "2.1.300",
              },
            ],
          }) as unknown as ProviderRegistrySnapshot,
      ),
      execute: providerExecute,
    },
    hostFederationLifecycle: {
      list: () => [
        {
          hostId: "offline-box" as HostId,
          kind: "remote",
          displayName: "Offline Box",
          origin: "https://100.64.0.99:8443",
          serverBuildVersion: "0.1.0",
          state: "unavailable",
          health: "unavailable",
          actions: { canReconnect: true, canRevoke: false, canRemove: true },
        },
      ],
    },
    shieldServersClient: {
      read: vi.fn(async () => ({
        servers: [
          {
            serverId: SERVER_ID,
            alias: "devbox01",
            user: "deploy",
            profile: "operate" as const,
            deployCommands: [],
          },
        ],
        sshAgent: "available" as const,
      })),
      memberInstall,
    },
    sleep: async () => undefined,
    pollMs: 0,
    ...overrides,
  };

  return { sources, installAppUpdate, memberInstall, providerExecute };
}

describe("FleetUpdateDialog", () => {
  it.each(["pinned", "externally-managed", "private note"] as const)(
    "preserves only fixed Octant explanations when just the provider updates (%s)",
    async (reason) => {
      const base = makeSnapshot();
      const managed = "This computer is managed by a package manager, container, or desktop app.";
      const privateNote = "This installation runs in a container on Meadow.";
      const snapshot = makeSnapshot({
        policy: reason === "pinned" ? { ...base.policy, mode: "pinned" } : base.policy,
        capabilities: {
          ...base.capabilities,
          canSelfUpdate: reason === "pinned",
          ...(reason === "private note" ? { skipReason: privateNote } : {}),
        },
      });
      const { sources } = makeSources({
        localApp: { displayName: "Browser", state: undefined },
        servingHostUpdateClient: { inspect: async () => snapshot, update: vi.fn() },
      });
      const dialog = (enabled: boolean) => (
        <SettingsDisplayMaskContext.Provider value={{ enabled }}>
          <FleetUpdateDialog onClose={vi.fn()} open sources={sources} />
        </SettingsDisplayMaskContext.Provider>
      );
      const { rerender } = render(dialog(true));
      expect(await screen.findByText(/Provider CLIs: Claude Code/)).toBeVisible();
      expect(
        screen.getByText(
          reason === "pinned" ? "This computer is pinned to a specific version." : managed,
        ),
      ).toBeVisible();
      if (reason === "private note") {
        expect(document.body.innerHTML).not.toContain("Meadow");
        rerender(dialog(false));
        expect(screen.getByText(privateNote)).toBeVisible();
      }
    },
  );

  it("preserves fixed compatibility guidance and masks inventory failures", async () => {
    const detail = "Meadow reports an issue with support@example.test";
    const list = vi
      .fn()
      .mockReturnValueOnce([
        {
          hostId: "fixture",
          kind: "remote",
          displayName: "Meadow",
          state: "incompatible",
          reason: UPDATE_CLIENT_MESSAGE,
        },
      ])
      .mockImplementation(() => {
        throw new Error(detail);
      });
    const sources = {
      localApp: { displayName: "Browser", state: undefined },
      hostFederationLifecycle: { list },
    };
    const dialog = (enabled: boolean, open = true) => (
      <SettingsDisplayMaskContext.Provider value={{ enabled }}>
        <FleetUpdateDialog onClose={vi.fn()} open={open} sources={sources} />
      </SettingsDisplayMaskContext.Provider>
    );
    const { rerender } = render(dialog(true));
    expect(await screen.findByText(UPDATE_CLIENT_MESSAGE)).toBeVisible();
    expect(document.body.innerHTML).not.toContain("Meadow");
    rerender(dialog(true, false));
    rerender(dialog(true));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Octant could not check connected computers.");
    expect(document.body.innerHTML).not.toMatch(/Meadow|support@/);
    rerender(dialog(false));
    expect(alert).toHaveTextContent(detail);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("uses the reviewed aliases for progress and retries the original SSH plan while masked", async () => {
    const base = makeSources();
    const shield = base.sources.shieldServersClient;
    if (!shield) throw new Error("Expected a server fixture");
    const detail = "devbox01 could not reach Orchard at deploy@example.test";
    let refuse = true;
    const memberInstall = vi.fn(
      async (command: MemberInstallCommand): Promise<MemberInstallResult> => {
        if (command.kind === "confirm-member-update" && refuse) {
          refuse = false;
          return { kind: "member-install-refused", reason: "server-unreachable", message: detail };
        }
        return shield.memberInstall(command);
      },
    );
    const sources = {
      ...base.sources,
      localApp: { ...base.sources.localApp, displayName: "Orchard" },
      shieldServersClient: { ...shield, memberInstall },
    };
    const dialog = (enabled: boolean) => (
      <SettingsDisplayMaskContext.Provider value={{ enabled }}>
        <FleetUpdateDialog onClose={vi.fn()} open sources={sources} />
      </SettingsDisplayMaskContext.Provider>
    );
    const { rerender } = render(dialog(false));
    await screen.findByText("devbox01");
    rerender(dialog(true));
    const machines = screen.getByRole("list", { name: "Connected computers" });
    const privateText = /devbox01|Orchard|Offline Box|deploy@/;
    expect(document.body.innerHTML).not.toMatch(privateText);
    expect(machines).toHaveTextContent("Computer 1");
    expect(machines).toHaveTextContent("Computer 2");
    expect(machines).toHaveTextContent("This computer is offline.");
    fireEvent.click(screen.getByRole("radio", { name: "Stop now" }));
    fireEvent.click(screen.getByRole("button", { name: "Update 2 computers" }));
    const progress = screen.getByRole("list", { name: "Update progress" });
    const retry = await within(progress).findByRole("button", { name: "Retry" });
    expect(progress).toHaveTextContent("Computer 2 · Octant 0.1.0 → 0.2.0");
    expect(progress).toHaveTextContent("Failed");
    expect(progress).toHaveTextContent("Held");
    expect(document.body.innerHTML).not.toMatch(privateText);
    rerender(dialog(false));
    expect(progress).toHaveTextContent(detail);
    rerender(dialog(true));
    fireEvent.click(retry);
    await waitFor(() => expect(within(progress).queryByText("Failed")).toBeNull());
    await waitFor(() => expect(within(progress).getAllByText("Done")).toHaveLength(2));
    expect(memberInstall).toHaveBeenLastCalledWith({
      kind: "confirm-member-update",
      planId: PLAN_ID,
      drain: { kind: "stop-now" },
    });
    expect(base.providerExecute).toHaveBeenCalledWith({
      kind: "update-provider-cli",
      instanceId: LOCAL_CLAUDE_ID,
    });
    expect(base.installAppUpdate).not.toHaveBeenCalled();
    expect(document.body.innerHTML).not.toMatch(privateText);
    rerender(dialog(false));
    expect(progress).toHaveTextContent("devbox01 runs Octant 0.2.0.");
    expect(shield.read).toHaveBeenCalledOnce();
  });

  it("does not claim that an unchecked computer is up to date", async () => {
    render(
      <FleetUpdateDialog
        open
        onClose={vi.fn()}
        sources={{
          localApp: { displayName: "Browser", state: undefined },
          servingHostUpdateClient: {
            inspect: vi.fn().mockRejectedValue(new Error("Offline")),
            update: vi.fn(),
          },
        }}
      />,
    );
    await screen.findByRole("list", { name: "Connected computers" });
    expect(screen.queryByText("Everything reachable is up to date.")).toBeNull();
    expect(screen.getByText("Skipped")).toBeVisible();
  });

  it.each([false, true])(
    "distinguishes a failed check from an offline computer while masked (provider update: %s)",
    async (providerUpdate) => {
      const { sources } = makeSources();
      const update = vi.fn();
      render(
        <SettingsDisplayMaskContext.Provider value={{ enabled: true }}>
          <FleetUpdateDialog
            open
            onClose={vi.fn()}
            sources={{
              localApp: { displayName: "Browser", state: undefined },
              hostFederationLifecycle: sources.hostFederationLifecycle,
              ...(providerUpdate ? { localProviderClient: sources.localProviderClient } : {}),
              servingHostUpdateClient: {
                inspect: vi.fn().mockRejectedValue(new Error("Invalid manifest on Meadow")),
                update,
              },
            }}
          />
        </SettingsDisplayMaskContext.Provider>,
      );
      const list = await screen.findByRole("list", { name: "Connected computers" });
      const [offline, serving] = within(list).getAllByRole("listitem");
      expect(offline).toHaveTextContent("This computer is offline.");
      expect(serving).toHaveTextContent("Octant could not check updates on this computer.");
      expect(serving).not.toHaveTextContent(/offline|up to date/i);
      expect(serving).toHaveAttribute(
        "data-disposition",
        providerUpdate ? "will-update" : "skipped",
      );
      if (providerUpdate) expect(serving).toHaveTextContent(/Provider CLIs: Claude Code/);
      else expect(serving).toHaveTextContent("Skipped");
      expect(document.body.innerHTML).not.toContain("Meadow");
      expect(update).not.toHaveBeenCalled();
    },
  );

  it("lists connected machines, over-SSH headless servers, provider CLIs, and skip reasons without ever skipping for headless", async () => {
    const { sources } = makeSources();
    render(<FleetUpdateDialog onClose={vi.fn()} open sources={sources} />);

    const list = await screen.findByRole("list", { name: "Connected computers" });
    const rows = within(list).getAllByRole("listitem");
    const rowByName = (name: string) => {
      const match = rows.find((row) => within(row).queryByText(name) !== null);
      expect(match).toBeDefined();
      return match!;
    };

    const devboxRow = rowByName("devbox01");
    expect(within(devboxRow).getByText("Headless server")).toBeTruthy();
    expect(within(devboxRow).getByText("Octant 0.1.0 → 0.2.0")).toBeTruthy();
    expect(devboxRow).toHaveAttribute("data-disposition", "will-update");

    const localRow = rowByName("This Mac");
    expect(within(localRow).getByText("This app, restarts last")).toBeTruthy();
    expect(within(localRow).getByText("Octant 0.1.0 → 0.2.0")).toBeTruthy();
    expect(within(localRow).getByText(/Claude Code 2\.1\.300 → 2\.1\.314/)).toBeTruthy();

    const offlineRow = rowByName("Offline Box");
    expect(within(offlineRow).getByText("Skipped")).toBeTruthy();
    expect(within(offlineRow).getByText("This computer is offline.")).toBeTruthy();
    expect(within(offlineRow).queryByText("Headless server")).toBeNull();

    // Single drain choice reuses Wait up to N minutes / Stop now.
    expect(screen.getByRole("radio", { name: /Wait up to 10 minutes/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Stop now" })).toBeTruthy();
    // Headless is never presented as a skip reason.
    expect(within(devboxRow).queryByText("Skipped")).toBeNull();
    expect(offlineRow.textContent).not.toMatch(/headless/i);
  });

  it("defers only this local app when Later is clicked, still updating providers and over-SSH servers with the chosen drain", async () => {
    const { sources, installAppUpdate, memberInstall, providerExecute } = makeSources();
    render(<FleetUpdateDialog onClose={vi.fn()} open sources={sources} />);

    await screen.findByRole("list", { name: "Connected computers" });
    fireEvent.click(screen.getByRole("radio", { name: "Stop now" }));
    fireEvent.click(screen.getByRole("button", { name: "Later" }));

    await waitFor(() => expect(screen.getByText(/This app's restart was deferred/)).toBeTruthy());
    expect(providerExecute).toHaveBeenCalledWith({
      kind: "update-provider-cli",
      instanceId: LOCAL_CLAUDE_ID,
    });
    expect(memberInstall).toHaveBeenCalledWith({
      kind: "confirm-member-update",
      planId: PLAN_ID,
      drain: { kind: "stop-now" },
    });
    expect(installAppUpdate).not.toHaveBeenCalled();
  });

  it("preserves an active fleet run and its retry controls when hidden and reopened", async () => {
    let releaseConfirm: ((result: MemberInstallResult) => void) | undefined;
    const base = makeSources();
    const baseShield = base.sources.shieldServersClient;
    if (baseShield === undefined) throw new Error("Expected shieldServersClient fixture");
    const read = vi.fn(() => baseShield.read());
    const memberInstall = vi.fn(
      async (command: MemberInstallCommand): Promise<MemberInstallResult> => {
        if (command.kind === "confirm-member-update") {
          return new Promise<MemberInstallResult>((resolve) => {
            releaseConfirm = resolve;
          });
        }
        return baseShield.memberInstall(command);
      },
    );
    const sources: FleetUpdateSources = {
      ...base.sources,
      shieldServersClient: { read, memberInstall },
    };

    const view = render(<FleetUpdateDialog onClose={vi.fn()} open sources={sources} />);
    await screen.findByRole("list", { name: "Connected computers" });
    expect(read).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Update \d+ computers/ }));
    await screen.findByRole("button", { name: "Hide" });
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));

    // Hide the dialog while the SSH update is still running, then let it fail.
    view.rerender(<FleetUpdateDialog onClose={vi.fn()} open={false} sources={sources} />);
    await waitFor(() => expect(releaseConfirm).toBeDefined());
    releaseConfirm?.({
      kind: "member-install-refused",
      reason: "server-unreachable",
      message: "devbox01 could not be reached",
    });

    // Reopening restores the completed hidden run with its Retry button and does
    // not start a second inventory collection.
    view.rerender(<FleetUpdateDialog onClose={vi.fn()} open sources={sources} />);
    expect(await screen.findByText("devbox01 could not be reached")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1);
  });
});
