import { HostUpdateClientError } from "@octant/client-runtime/host-update-client";
import type { FederatedHostLifecycleSnapshot } from "@octant/client-runtime/host-federation-lifecycle";
import { decodeHostId } from "@octant/contracts";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import { ProviderClientFailure } from "@octant/client-runtime/provider-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type {
  AggregateId,
  HostId,
  HubMemberId,
  ProviderInstanceId,
  ProviderRegistrySnapshot,
  UtcTimestamp,
} from "@octant/contracts";
import type { AppUpdateState } from "@octant/contracts/app-updates";
import { decodeHostUpdateRequest, type HostUpdateRequest } from "@octant/contracts/host-update";
import type {
  MemberInstallCommand,
  MemberInstallResult,
  MemberUpdateDrain,
  ShieldServer,
} from "@octant/contracts/shield-servers";
import { planFleetUpdate } from "@octant/domain/fleet-update-policy";
import { describe, expect, it, vi } from "vitest";
import { makeSnapshot } from "./hostUpdateManagement.test-support";
import { pairedHostUpdateClient } from "./pairedHostUpdateClient";
import {
  collectFleetUpdateInventory,
  retryFleetUpdateStep,
  runFleetUpdatePlan,
  type FleetUpdateSources,
  type FleetUpdateStepState,
} from "./fleetUpdateEngine";

const SERVER_A_ID = "70000000-0000-4000-8000-000000000001" as AggregateId;
const SERVER_B_ID = "70000000-0000-4000-8000-000000000002" as AggregateId;
const MEMBER_A_ID = "70000000-0000-4000-8000-000000000011" as HubMemberId;
const MEMBER_B_ID = "70000000-0000-4000-8000-000000000012" as HubMemberId;
const PLAN_A_ID = "70000000-0000-4000-8000-000000000021" as AggregateId;
const PLAN_B_ID = "70000000-0000-4000-8000-000000000022" as AggregateId;
const PLAN_A_RETRY_ID = "70000000-0000-4000-8000-000000000023" as AggregateId;
const UPDATE_A_ID = "70000000-0000-4000-8000-000000000031" as AggregateId;
const UPDATE_B_ID = "70000000-0000-4000-8000-000000000032" as AggregateId;
const LOCAL_CLAUDE_ID = "80000000-0000-4000-8000-000000000001" as ProviderInstanceId;
const REMOTE_CODEX_ID = "80000000-0000-4000-8000-000000000002" as ProviderInstanceId;

function localAppState(overrides: Partial<AppUpdateState> = {}): AppUpdateState {
  return {
    status: "available",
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
    ...overrides,
  };
}

function providerSnapshot(
  instanceId: ProviderInstanceId,
  driverKind: "claude" | "codex",
  displayName: string,
  detectedVersion: string,
): ProviderRegistrySnapshot {
  return {
    instances: [
      {
        id: instanceId,
        driverKind,
        displayName,
        enabled: true,
      },
    ],
    observedStates: [
      {
        instanceId,
        readiness: "ready",
        detectedVersion,
      },
    ],
  } as unknown as ProviderRegistrySnapshot;
}

function shieldServer(serverId: AggregateId, alias: string): ShieldServer {
  return {
    serverId,
    alias,
    user: "deploy",
    profile: "operate",
    deployCommands: [],
  };
}

describe("fleetUpdateEngine", () => {
  it("matches a direct SSH installation by proven host identity even if its old address is reused", async () => {
    const inventory = await collectFleetUpdateInventory({
      localApp: { displayName: "Laptop", state: localAppState() },
      hostFederationLifecycle: {
        list: () =>
          [MEMBER_B_ID, MEMBER_A_ID].map((id) => ({
            hostId: decodeHostId(String(id)),
            kind: "remote" as const,
            displayName: id === MEMBER_B_ID ? "New machine" : "Devbox",
            origin: id === MEMBER_B_ID ? "https://100.64.0.10:8443" : "https://192.168.1.11:8443",
            state: "ready" as const,
            health: "healthy" as const,
            actions: { canReconnect: false, canRevoke: true, canRemove: true },
          })),
      },
      shieldServersClient: {
        read: async () => ({
          servers: [shieldServer(SERVER_A_ID, "Devbox")],
          sshAgent: "available",
        }),
        memberInstall: async (command) =>
          command.kind === "list-member-computers"
            ? {
                kind: "member-computers",
                members: [
                  {
                    serverId: SERVER_A_ID,
                    target: "linux-x64",
                    artifactVersion: "0.1.0",
                    listenAddress: "100.64.0.10",
                    listenPort: 8443,
                    direct: {
                      hostId: MEMBER_A_ID,
                      pin: "sha256-" + "A".repeat(43),
                      fingerprint: "a".repeat(64),
                    },
                  },
                ],
              }
            : { kind: "member-install-refused", reason: "not-a-member", message: "Offline" },
      },
    });
    expect(
      inventory.hosts
        .filter((host) => host.octant.kind === "ssh-member")
        .map((host) => host.hostId),
    ).toEqual([MEMBER_A_ID]);
  });
  it("runs provider CLIs via update-provider-cli first, then over-SSH headless servers, then this local app last", async () => {
    const events: string[] = [];
    const localCommands: string[] = [];
    const remoteCommands: string[] = [];

    const localProviderClient: Pick<ProviderClient, "bootstrap" | "execute"> = {
      bootstrap: vi.fn(async () =>
        providerSnapshot(LOCAL_CLAUDE_ID, "claude", "Claude Code", "2.1.300"),
      ),
      execute: vi.fn(async (command) => {
        localCommands.push(command.kind);
        if (command.kind === "check-provider-latest-version") {
          return {
            kind: "provider-latest-version" as const,
            instanceId: command.instanceId,
            latestVersion: "2.1.314",
          };
        }
        events.push(`provider:local:${command.kind}`);
        return {
          kind: "provider-cli-updated" as const,
          instanceId: command.instanceId,
          status: "updated" as const,
          previousVersion: "2.1.300",
          currentVersion: "2.1.314",
        };
      }),
    };

    const remoteProviderClient: Pick<ProviderClient, "bootstrap" | "execute"> = {
      bootstrap: vi.fn(async () => providerSnapshot(REMOTE_CODEX_ID, "codex", "Codex", "0.25.0")),
      execute: vi.fn(async (command) => {
        remoteCommands.push(command.kind);
        events.push(`provider:remote:${command.kind}`);
        return {
          kind: "provider-cli-updated" as const,
          instanceId: command.instanceId,
          status: "updated" as const,
          previousVersion: "0.25.0",
          currentVersion: "0.26.0",
        };
      }),
    };

    const memberInstall = vi.fn(
      async (command: MemberInstallCommand): Promise<MemberInstallResult> => {
        if (command.kind === "list-member-computers") {
          return {
            kind: "member-computers",
            members: [
              {
                serverId: SERVER_A_ID,
                target: "linux-x64",
                artifactVersion: "0.1.0",
                listenAddress: "100.64.0.10",
                listenPort: 8443,
                memberId: MEMBER_A_ID,
              },
            ],
          };
        }
        if (command.kind === "prepare-member-update") {
          return {
            kind: "member-update-plan",
            plan: {
              planId: PLAN_A_ID,
              serverId: SERVER_A_ID,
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
          events.push(`ssh:devbox01:${command.drain.kind}`);
          return {
            kind: "member-update-progress",
            progress: {
              updateId: UPDATE_A_ID,
              serverId: SERVER_A_ID,
              state: "running",
              steps: [],
            },
          };
        }
        if (command.kind === "read-member-update") {
          events.push("ssh:devbox01:updated");
          return {
            kind: "member-update-progress",
            progress: {
              updateId: UPDATE_A_ID,
              serverId: SERVER_A_ID,
              state: "updated",
              steps: [],
            },
          };
        }
        throw new Error(`Unexpected command ${command.kind}`);
      },
    );

    const downloadAppUpdate = vi.fn(async () => {
      events.push("local-app:download");
      return localAppState({ status: "ready" });
    });
    const installAppUpdate = vi.fn(async () => {
      events.push("local-app:install");
      return { kind: "installing" as const };
    });

    const sources: FleetUpdateSources = {
      localApp: {
        displayName: "This Mac",
        state: localAppState(),
        downloadAppUpdate,
        installAppUpdate,
      },
      localProviderClient,
      shieldServersClient: {
        read: vi.fn(async () => ({
          servers: [shieldServer(SERVER_A_ID, "devbox01")],
          sshAgent: "available" as const,
        })),
        memberInstall,
      },
      sleep: async () => undefined,
      pollMs: 0,
    };

    const inventory = await collectFleetUpdateInventory(sources);
    // Attach a person-paired remote host with an outdated provider CLI to prove
    // remote provider execution runs in Phase 1 alongside local providers.
    const remoteHostId = "remote-studio";
    const extendedInventory = {
      ...inventory,
      hosts: [
        {
          hostId: remoteHostId,
          displayName: "Studio Mac",
          kind: "remote" as const,
          connectionState: "ready" as const,
          actsAsHostPerson: true,
          currentVersion: "0.1.0",
          octant: { kind: "remote-desktop" as const, currentVersion: "0.1.0" },
          providers: [
            {
              instanceId: String(REMOTE_CODEX_ID),
              displayName: "Codex",
              driverKind: "codex",
              currentVersion: "0.25.0",
              latestVersion: "0.26.0",
              supportsCliUpdate: true,
              outdated: true,
            },
          ],
        },
        ...inventory.hosts,
      ],
      remoteProviderClients: new Map([[remoteHostId, remoteProviderClient]]),
    };

    const plan = planFleetUpdate(extendedInventory.hosts);
    const drain: MemberUpdateDrain = { kind: "wait", minutes: 10 };
    const finalStates = await runFleetUpdatePlan({
      plan,
      inventory: extendedInventory,
      sources,
      drain,
      onStepStatesChange: () => undefined,
    });

    // Strict phase order: provider CLIs first, then remote SSH server, then local app last.
    const providerIndices = [
      events.indexOf("provider:local:update-provider-cli"),
      events.indexOf("provider:remote:update-provider-cli"),
    ];
    const sshStartIndex = events.indexOf("ssh:devbox01:wait");
    const sshDoneIndex = events.indexOf("ssh:devbox01:updated");
    const localDownloadIndex = events.indexOf("local-app:download");
    const localInstallIndex = events.indexOf("local-app:install");

    expect(Math.max(...providerIndices)).toBeLessThan(sshStartIndex);
    expect(sshStartIndex).toBeLessThan(sshDoneIndex);
    expect(sshDoneIndex).toBeLessThan(localDownloadIndex);
    expect(localDownloadIndex).toBeLessThan(localInstallIndex);

    // Fleet execution posts only update-provider-cli (never arbitrary commands).
    expect(remoteCommands).toEqual(["update-provider-cli"]);
    expect(localCommands.filter((kind) => kind !== "check-provider-latest-version")).toEqual([
      "update-provider-cli",
    ]);
    expect(finalStates.every((state) => state.status === "succeeded")).toBe(true);
  });

  it("re-reads the observed version on a provider channel timeout instead of re-posting update-provider-cli", async () => {
    const execute = vi.fn(async () => {
      throw new ProviderClientFailure({
        category: "unavailable",
        message: "That computer's answer was too large or too slow.",
      });
    });
    const bootstrap = vi.fn(async () =>
      providerSnapshot(REMOTE_CODEX_ID, "codex", "Codex", "0.26.0"),
    );

    const sources: FleetUpdateSources = {
      localApp: { displayName: "This Mac", state: localAppState({ status: "up-to-date" }) },
      sleep: async () => undefined,
      pollMs: 0,
    };
    const hosts = [
      {
        hostId: "remote-1",
        displayName: "Build Box",
        kind: "remote" as const,
        connectionState: "ready" as const,
        actsAsHostPerson: true,
        currentVersion: "0.1.0",
        octant: { kind: "standalone-headless" as const, currentVersion: "0.1.0" },
        providers: [
          {
            instanceId: String(REMOTE_CODEX_ID),
            displayName: "Codex",
            driverKind: "codex",
            currentVersion: "0.25.0",
            latestVersion: "0.26.0",
            supportsCliUpdate: true,
            outdated: true,
          },
        ],
      },
    ];
    const plan = planFleetUpdate(hosts);
    const states = await runFleetUpdatePlan({
      plan,
      inventory: {
        hosts,
        remoteProviderClients: new Map([["remote-1", { bootstrap, execute }]]),
        remoteHostControlClients: new Map(),
        sshServersById: new Map(),
      },
      sources,
      drain: { kind: "stop-now" },
      onStepStatesChange: () => undefined,
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith({
      kind: "update-provider-cli",
      instanceId: REMOTE_CODEX_ID,
    });
    expect(bootstrap).toHaveBeenCalledTimes(1);
    expect(states[0]?.status).toBe("succeeded");
    expect(states[0]?.message).toContain("0.26.0");
  });

  it("lets another host finish when one SSH server rolls back, holds local relaunch, and retries the failed server", async () => {
    let retryPrepared = false;
    const memberInstall = vi.fn(
      async (command: MemberInstallCommand): Promise<MemberInstallResult> => {
        if (command.kind === "prepare-member-update" && command.serverId === SERVER_A_ID) {
          retryPrepared = true;
          return {
            kind: "member-update-plan",
            plan: {
              planId: PLAN_A_RETRY_ID,
              serverId: SERVER_A_ID,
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
          if (command.planId === PLAN_A_ID) {
            return {
              kind: "member-update-progress",
              progress: {
                updateId: UPDATE_A_ID,
                serverId: SERVER_A_ID,
                state: "rolled-back",
                rollbackReason: "health-check-failed",
                steps: [],
              },
            };
          }
          if (command.planId === PLAN_A_RETRY_ID) {
            return {
              kind: "member-update-progress",
              progress: {
                updateId: UPDATE_A_ID,
                serverId: SERVER_A_ID,
                state: "updated",
                steps: [],
              },
            };
          }
          return {
            kind: "member-update-progress",
            progress: {
              updateId: UPDATE_B_ID,
              serverId: SERVER_B_ID,
              state: "updated",
              steps: [],
            },
          };
        }
        throw new Error(`Unexpected command ${command.kind}`);
      },
    );

    const installAppUpdate = vi.fn(async () => ({ kind: "installing" as const }));
    const sources: FleetUpdateSources = {
      localApp: {
        displayName: "This Mac",
        state: localAppState({ status: "ready" }),
        downloadAppUpdate: vi.fn(async () => localAppState({ status: "ready" })),
        installAppUpdate,
      },
      shieldServersClient: {
        read: vi.fn(async () => ({ servers: [], sshAgent: "available" as const })),
        memberInstall,
      },
      sleep: async () => undefined,
      pollMs: 0,
    };

    const hosts = [
      {
        hostId: String(MEMBER_A_ID),
        displayName: "devbox01",
        kind: "remote" as const,
        isHeadless: true,
        connectionState: "ready" as const,
        actsAsHostPerson: false,
        currentVersion: "0.1.0",
        octant: {
          kind: "ssh-member" as const,
          serverId: String(SERVER_A_ID),
          alias: "devbox01",
          target: "linux-x64",
          fromVersion: "0.1.0",
          toVersion: "0.2.0",
          ring: "stable" as const,
          planId: String(PLAN_A_ID),
          storeMigration: false,
          state: "update-available" as const,
        },
        providers: [],
      },
      {
        hostId: String(MEMBER_B_ID),
        displayName: "devbox02",
        kind: "remote" as const,
        isHeadless: true,
        connectionState: "ready" as const,
        actsAsHostPerson: false,
        currentVersion: "0.1.0",
        octant: {
          kind: "ssh-member" as const,
          serverId: String(SERVER_B_ID),
          alias: "devbox02",
          target: "linux-x64",
          fromVersion: "0.1.0",
          toVersion: "0.2.0",
          ring: "stable" as const,
          planId: String(PLAN_B_ID),
          storeMigration: false,
          state: "update-available" as const,
        },
        providers: [],
      },
      {
        hostId: "local",
        displayName: "This Mac",
        kind: "local" as const,
        connectionState: "ready" as const,
        actsAsHostPerson: true,
        currentVersion: "0.1.0",
        octant: {
          kind: "local-app" as const,
          status: "ready" as const,
          currentVersion: "0.1.0",
          availableVersion: "0.2.0",
          ring: "stable" as const,
        },
        providers: [],
      },
    ];

    const inventory = {
      hosts,
      remoteProviderClients: new Map(),
      remoteHostControlClients: new Map(),
      sshServersById: new Map(),
    };
    const plan = planFleetUpdate(hosts);
    let latest: ReadonlyArray<FleetUpdateStepState> = [];
    await runFleetUpdatePlan({
      plan,
      inventory,
      sources,
      drain: { kind: "stop-now" },
      onStepStatesChange: (next) => {
        latest = next;
      },
    });

    const byHost = new Map(latest.map((entry) => [entry.step.hostId, entry]));
    expect(byHost.get(String(MEMBER_A_ID))?.status).toBe("failed");
    expect(byHost.get(String(MEMBER_A_ID))?.message).toContain("rolled back to 0.1.0");
    // The second headless server still completed despite the first rolling back.
    expect(byHost.get(String(MEMBER_B_ID))?.status).toBe("succeeded");
    // Local app was held rather than forced to relaunch over a failed remote update.
    expect(byHost.get("local")?.status).toBe("held");
    expect(installAppUpdate).not.toHaveBeenCalled();

    // Retrying the failed server re-prepares and succeeds cleanly.
    const failedStep = byHost.get(String(MEMBER_A_ID))?.step;
    expect(failedStep).toBeDefined();
    if (failedStep !== undefined) {
      const retried = await retryFleetUpdateStep({
        step: failedStep,
        inventory,
        sources,
        drain: { kind: "stop-now" },
      });
      expect(retryPrepared).toBe(true);
      expect(retried.status).toBe("succeeded");
    }
  });

  it("includes hub-introduced computers as pair-to-update while still updating an over-SSH server through this hub", async () => {
    const memberInstall: ShieldServersClient["memberInstall"] = vi.fn(
      async (command: MemberInstallCommand): Promise<MemberInstallResult> => {
        if (command.kind === "list-member-computers") {
          return {
            kind: "member-computers",
            members: [
              {
                serverId: SERVER_A_ID,
                target: "linux-x64",
                artifactVersion: "0.1.0",
                listenAddress: "100.64.0.10",
                listenPort: 8443,
                memberId: MEMBER_A_ID,
              },
            ],
          };
        }
        return {
          kind: "member-update-plan",
          plan: {
            planId: PLAN_A_ID,
            serverId: SERVER_A_ID,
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
      },
    );

    const inventory = await collectFleetUpdateInventory({
      localApp: { displayName: "This Mac", state: localAppState({ status: "up-to-date" }) },
      hostFederationLifecycle: {
        list: () => [
          {
            hostId: MEMBER_A_ID as unknown as HostId,
            kind: "remote",
            displayName: "devbox01",
            origin: "https://100.64.0.10:8443",
            serverBuildVersion: "0.1.0",
            through: "hub",
            state: "ready",
            health: "healthy",
            actions: { canReconnect: false, canRevoke: true, canRemove: true },
          },
          {
            hostId: MEMBER_B_ID as unknown as HostId,
            kind: "remote",
            displayName: "hub-peer",
            origin: "https://100.64.0.20:8443",
            serverBuildVersion: "0.1.0",
            through: "hub",
            state: "ready",
            health: "healthy",
            actions: { canReconnect: false, canRevoke: true, canRemove: true },
          },
        ],
      },
      shieldServersClient: {
        read: vi.fn(async () => ({
          servers: [shieldServer(SERVER_A_ID, "devbox01")],
          sshAgent: "available" as const,
        })),
        memberInstall,
      },
      sleep: async () => undefined,
      pollMs: 0,
    });

    const plan = planFleetUpdate(inventory.hosts);
    const devbox = plan.machines.find((machine) => machine.displayName === "devbox01");
    const peer = plan.machines.find((machine) => machine.displayName === "hub-peer");

    expect(devbox?.disposition).toBe("will-update");
    expect(devbox?.octantAction).toBe("remote-octant-ssh");
    expect(peer?.disposition).toBe("skipped");
    expect(peer?.skipReason).toBe("pair-to-update");
  });

  it("waits for the native updater subscription to finish staging when downloadAppUpdate returns downloading", async () => {
    let listener: ((state: AppUpdateState) => void) | undefined;
    const subscribeAppUpdateState = vi.fn((cb: (state: AppUpdateState) => void) => {
      listener = cb;
      return () => {
        listener = undefined;
      };
    });
    const downloadAppUpdate = vi.fn(async () => {
      setTimeout(() => {
        listener?.(localAppState({ status: "ready" }));
      }, 0);
      return localAppState({ status: "downloading" });
    });
    const installAppUpdate = vi.fn(async () => ({ kind: "installing" as const }));

    const sources: FleetUpdateSources = {
      localApp: {
        displayName: "This Mac",
        state: localAppState({ status: "available" }),
        downloadAppUpdate,
        subscribeAppUpdateState,
        installAppUpdate,
        localDownloadTimeoutMs: 5_000,
      },
      sleep: async () => undefined,
      pollMs: 0,
    };

    const inventory = await collectFleetUpdateInventory(sources);
    const plan = planFleetUpdate(inventory.hosts);
    const states = await runFleetUpdatePlan({
      plan,
      inventory,
      sources,
      drain: { kind: "stop-now" },
      onStepStatesChange: () => undefined,
    });

    expect(subscribeAppUpdateState).toHaveBeenCalledTimes(1);
    expect(downloadAppUpdate).toHaveBeenCalledTimes(1);
    expect(installAppUpdate).toHaveBeenCalledTimes(1);
    expect(states.find((entry) => entry.step.phase === "local-app")?.status).toBe("succeeded");
  });

  it("treats not-ready from installAppUpdate as a retryable failure instead of success", async () => {
    const downloadAppUpdate = vi.fn(async () => localAppState({ status: "ready" }));
    const installAppUpdate = vi.fn(async () => ({ kind: "not-ready" as const }));
    const sources: FleetUpdateSources = {
      localApp: {
        displayName: "This Mac",
        state: localAppState({ status: "ready" }),
        downloadAppUpdate,
        installAppUpdate,
      },
      sleep: async () => undefined,
      pollMs: 0,
    };

    const inventory = await collectFleetUpdateInventory(sources);
    const plan = planFleetUpdate(inventory.hosts);
    const states = await runFleetUpdatePlan({
      plan,
      inventory,
      sources,
      drain: { kind: "stop-now" },
      onStepStatesChange: () => undefined,
    });

    const localStep = states.find((entry) => entry.step.phase === "local-app");
    expect(localStep?.status).toBe("failed");
    expect(localStep?.retryable).toBe(true);
  });

  it("marks an SSH step failed and holds the local app when refreshing an expired plan throws", async () => {
    const installAppUpdate = vi.fn(async () => ({ kind: "installing" as const }));
    let prepareCount = 0;
    const memberInstall: ShieldServersClient["memberInstall"] = vi.fn(
      async (command: MemberInstallCommand): Promise<MemberInstallResult> => {
        if (command.kind === "list-member-computers") {
          return {
            kind: "member-computers",
            members: [
              {
                serverId: SERVER_A_ID,
                target: "linux-x64",
                artifactVersion: "0.1.0",
                listenAddress: "100.64.0.10",
                listenPort: 8443,
                memberId: MEMBER_A_ID,
              },
            ],
          };
        }
        if (command.kind === "prepare-member-update") {
          prepareCount += 1;
          if (prepareCount === 1) {
            return {
              kind: "member-update-plan",
              plan: {
                planId: PLAN_A_ID,
                serverId: SERVER_A_ID,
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
          throw new Error("transport disconnected");
        }
        return {
          kind: "member-install-refused",
          reason: "plan-expired",
          message: "Plan expired",
        };
      },
    );

    const sources: FleetUpdateSources = {
      localApp: {
        displayName: "This Mac",
        state: localAppState({ status: "ready" }),
        downloadAppUpdate: vi.fn(async () => localAppState({ status: "ready" })),
        installAppUpdate,
      },
      shieldServersClient: {
        read: vi.fn(async () => ({
          servers: [shieldServer(SERVER_A_ID, "devbox01")],
          sshAgent: "available" as const,
        })),
        memberInstall,
      },
      sleep: async () => undefined,
      pollMs: 0,
    };

    const inventory = await collectFleetUpdateInventory(sources);
    const plan = planFleetUpdate(inventory.hosts);
    const states = await runFleetUpdatePlan({
      plan,
      inventory,
      sources,
      drain: { kind: "stop-now" },
      onStepStatesChange: () => undefined,
    });

    const sshStep = states.find((entry) => entry.step.phase === "remote-octant-ssh");
    const localStep = states.find((entry) => entry.step.phase === "local-app");
    expect(sshStep?.status).toBe("failed");
    expect(sshStep?.retryable).toBe(true);
    expect(localStep?.status).toBe("held");
    expect(installAppUpdate).not.toHaveBeenCalled();
  });

  const makeBridgeFor = (
    handler: (path: string, body: unknown) => { readonly status: number; readonly json: unknown },
    hostId = String(MEMBER_A_ID),
  ) => {
    const authenticatedFetch = vi.fn(
      async (input: { readonly path: string; readonly body?: string | Uint8Array }) => {
        const parsed =
          typeof input.body === "string"
            ? JSON.parse(input.body)
            : input.body instanceof Uint8Array
              ? JSON.parse(new TextDecoder().decode(input.body))
              : undefined;
        const result = handler(input.path, parsed);
        return new Response(JSON.stringify(result.json), {
          status: result.status,
          headers: { "content-type": "application/json" },
        });
      },
    );
    let session = { hostId, sessionId: "fixture" };
    const renewIfSpent = vi.fn(async () => undefined);
    return {
      getState: () => ({ kind: "ready" as const, hostId }),
      reconnect: vi.fn(),
      replaceSession: () => {
        session = { hostId, sessionId: "replacement" };
      },
      connection: () => ({
        session: () => session,
        renewIfSpent,
        authenticatedFetch,
      }),
    };
  };

  const standingTransport = {
    authenticatedFetch: vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            deviceId: "22222222-2222-4222-8222-222222222222",
            deviceLabel: "This Mac",
            origin: "https://remote.example.test",
            credentialGeneration: 1,
            createdAt: "2026-11-01T00:00:00.000Z",
            expiresAt: "2027-11-01T00:00:00.000Z",
            lastSeenAt: "2026-11-28T07:00:00.000Z",
            state: "active",
            actsAsHostPerson: true,
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        ),
    ),
  };

  type PairedState = Pick<
    FederatedHostLifecycleSnapshot,
    "state" | "serverBuildVersion" | "reason" | "reasonCode"
  >;
  function pairedFleet(
    bridge: ReturnType<typeof makeBridgeFor>,
    lifecycle: () => PairedState,
    standing = standingTransport,
  ): FleetUpdateSources {
    return {
      localApp: { displayName: "Browser", state: undefined },
      hostFederationLifecycle: {
        list: () => [
          {
            hostId: decodeHostId(String(MEMBER_A_ID)),
            displayName: "Linux",
            kind: "remote",
            health: "incompatible",
            actions: { canReconnect: true, canRevoke: true, canRemove: true },
            ...lifecycle(),
          },
        ],
      },
      hostFederationTransports: {
        get: vi.fn().mockReturnValue({ bridge }),
        remoteTransportFor: () => ({ hostId: String(MEMBER_A_ID), ...standing }),
      },
      sleep: async () => undefined,
    };
  }

  it.each([
    ["incompatible", 404, {}, /octant update/],
    ["incompatible", 403, {}, /permission/],
    ["incompatible", 503, {}, /could not check/i],
    [
      "incompatible",
      200,
      { wireVersion: "2", minWireVersion: "2", maxWireVersion: "2" },
      /update this.*client/i,
    ],
    ["incompatible", 200, { wireVersion: "?", minWireVersion: "?" }, /protocol/i],
    ["ready", 200, { minManagementApiVersion: 2, managementApiVersion: 3 }, /update this.*client/i],
    ["incompatible", 200, { minManagementApiVersion: 0, managementApiVersion: 0 }, /octant update/],
  ] as const)(
    "refuses an unsupported %s host before preparation (%i, %j)",
    async (state, status, versions, guidance) => {
      const requests: string[] = [];
      const bridge = makeBridgeFor((path, body) => {
        if (path !== "/api/host-control/update") return { status: 404, json: {} };
        requests.push((body as { action: string }).action);
        return { status, json: { ...makeSnapshot().capabilities, ...versions } };
      });
      const sources = pairedFleet(bridge, () => ({ state, serverBuildVersion: "0.2.0" }));
      const inventory = await collectFleetUpdateInventory(sources);
      const plan = planFleetUpdate(inventory.hosts);
      expect(requests).toEqual(["capabilities"]);
      expect(plan.steps).toEqual([]);
      expect(plan.machines[0]?.skipMessage).toMatch(guidance);
    },
  );

  it("keeps the handshake guidance when the paired transport is unavailable", async () => {
    const reason = "Update this Octant client first.";
    const bridge = makeBridgeFor(() => ({ status: 200, json: makeSnapshot().capabilities }));
    const inventory = await collectFleetUpdateInventory({
      ...pairedFleet(bridge, () => ({ state: "incompatible", reason })),
      hostFederationTransports: undefined,
    });
    const plan = planFleetUpdate(inventory.hosts);
    expect(plan.steps).toEqual([]);
    expect(plan.machines[0]).toMatchObject({ skipReason: "incompatible", skipMessage: reason });
    expect(bridge.connection().authenticatedFetch).not.toHaveBeenCalled();
  });

  it("does not probe or update a computer when its authenticated standing is refused", async () => {
    const bridge = makeBridgeFor(() => ({ status: 200, json: makeSnapshot().capabilities }));
    const sources = pairedFleet(
      bridge,
      () => ({ state: "incompatible", serverBuildVersion: "0.2.0" }),
      {
        authenticatedFetch: vi.fn(async () => new Response(null, { status: 403 })),
      },
    );
    const inventory = await collectFleetUpdateInventory(sources);
    const plan = planFleetUpdate(inventory.hosts);
    expect(plan.steps).toEqual([]);
    expect(plan.machines[0]?.skipReason).toBe("no-permission");
    expect(bridge.connection().authenticatedFetch).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "rechecks a renewed session before fleet inventory (Full access %s)",
    async (allowed) => {
      const bridge = makeBridgeFor(() => ({ status: 404, json: {} }));
      const standing = vi
        .fn(async () =>
          allowed ? standingTransport.authenticatedFetch() : new Response(null, { status: 403 }),
        )
        .mockImplementationOnce(async () => {
          bridge.replaceSession();
          return standingTransport.authenticatedFetch();
        });
      const sources = pairedFleet(
        bridge,
        () => ({ state: "incompatible", serverBuildVersion: "0.2.0" }),
        {
          authenticatedFetch: standing,
        },
      );
      const inventory = await collectFleetUpdateInventory(sources);
      expect(standing).toHaveBeenCalledTimes(2);
      expect(bridge.connection().authenticatedFetch).toHaveBeenCalledTimes(allowed ? 1 : 0);
      expect(inventory.hosts[0]?.octant).toMatchObject({
        state: allowed ? "manual-update-required" : "no-permission",
      });
    },
  );

  it.each(["before dispatch", "after a timeout", "during a refused renewal"])(
    "withdraws the fleet provider retry when its session changes %s",
    async (when) => {
      const bridge = makeBridgeFor((path) => {
        if (path === "/api/host-control/update")
          return { status: 200, json: { ...makeSnapshot().capabilities, canSelfUpdate: false } };
        return {
          status: 200,
          json: {
            instances: [],
            observedStates: [],
            defaults: { permissionPersistence: "current-session", version: 1 },
          },
        };
      });
      const sources = pairedFleet(bridge, () => ({ state: "ready", serverBuildVersion: "0.2.0" }));
      const inventory = await collectFleetUpdateInventory(sources);
      const hostId = String(MEMBER_A_ID);
      expect(inventory.remoteProviderClients.has(hostId)).toBe(true);
      const plan = planFleetUpdate(
        inventory.hosts.map((host) =>
          host.hostId !== hostId
            ? host
            : {
                ...host,
                providers: [
                  {
                    instanceId: String(REMOTE_CODEX_ID),
                    displayName: "Codex",
                    driverKind: "codex",
                    currentVersion: "0.25.0",
                    latestVersion: "0.26.0",
                    supportsCliUpdate: true,
                    outdated: true,
                  },
                ],
              },
        ),
      );
      const [step] = plan.steps;
      if (step?.phase !== "provider-cli") throw new Error("Expected a provider update");
      const drain = { kind: "stop-now" } as const;
      bridge.connection().authenticatedFetch.mockClear();
      if (when === "before dispatch") bridge.replaceSession();
      else
        bridge.connection().authenticatedFetch.mockImplementationOnce(async () => {
          if (when === "during a refused renewal") {
            bridge.connection().renewIfSpent.mockImplementationOnce(async () => {
              bridge.replaceSession();
              throw new Error("Session refused");
            });
          } else bridge.replaceSession();
          throw new Error("Timed out");
        });
      const [result] = await runFleetUpdatePlan({
        plan,
        inventory,
        sources,
        drain,
        onStepStatesChange: () => undefined,
      });
      expect(result).toMatchObject({
        status: "failed",
        retryable: false,
        message: expect.stringMatching(/reopen/i),
      });
      const retry = await retryFleetUpdateStep({ step, inventory, sources, drain });
      expect(retry.retryable).toBe(false);
      expect(bridge.connection().authenticatedFetch).toHaveBeenCalledTimes(
        when === "before dispatch" ? 0 : 1,
      );
    },
  );

  it("refuses the old panel offer but allows a fresh inspection after silent renewal", async () => {
    let version = "0.3.0";
    const bridge = makeBridgeFor(() => ({
      status: 200,
      json: makeSnapshot({ availableVersion: version }),
    }));
    const sources = pairedFleet(bridge, () => ({ state: "ready", serverBuildVersion: "0.2.0" }));
    const client = pairedHostUpdateClient(sources, String(MEMBER_A_ID));
    if (!client) throw new Error("Expected a paired client");
    expect((await client.inspect()).availableVersion).toBe("0.3.0");
    bridge.replaceSession();
    await expect(client.inspect({ forConfirmation: true })).rejects.toMatchObject({
      statusCode: 403,
    });
    const retry = await client.providerPort.fetch("http://127.0.0.1/api/providers/commands", {
      method: "POST",
      body: JSON.stringify({ kind: "update-provider-cli" }),
    });
    expect(retry.status).toBe(403);
    await expect(
      client.update({
        action: "start",
        requestId: UPDATE_A_ID,
        expectedCurrentVersion: "0.2.0",
        drain: { kind: "stop-now" },
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(bridge.connection().authenticatedFetch).toHaveBeenCalledOnce();
    version = "0.4.0";
    expect((await client.inspect()).availableVersion).toBe(version);
    expect((await client.inspect({ forConfirmation: true })).availableVersion).toBe(version);
  });

  it("rechecks Full access on the session renewed by the first panel inspection", async () => {
    const bridge = makeBridgeFor(() => ({ status: 200, json: makeSnapshot() }));
    bridge.connection().renewIfSpent.mockImplementationOnce(async () => {
      bridge.replaceSession();
      return undefined;
    });
    const standing = vi
      .fn(() => standingTransport.authenticatedFetch())
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    const sources = pairedFleet(bridge, () => ({ state: "incompatible" }), {
      authenticatedFetch: standing,
    });
    const client = pairedHostUpdateClient(sources, String(MEMBER_A_ID));
    if (!client) throw new Error("Expected a paired client");
    await expect(client.inspect()).rejects.toMatchObject({ statusCode: 403 });
    expect(standing).toHaveBeenCalledOnce();
    expect(bridge.connection().authenticatedFetch).not.toHaveBeenCalled();
    await expect(client.inspect({ forConfirmation: true })).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(client.inspect()).resolves.toMatchObject({ runningVersion: "0.2.0" });
    expect(bridge.connection().authenticatedFetch).toHaveBeenCalledOnce();
  });

  it("discards an inspection if the paired session changes before the response arrives", async () => {
    const bridge = makeBridgeFor(() => {
      bridge.replaceSession();
      return { status: 200, json: makeSnapshot({ availableVersion: "0.3.0" }) };
    });
    const sources = pairedFleet(bridge, () => ({ state: "ready" }));
    const client = pairedHostUpdateClient(sources, String(MEMBER_A_ID));
    if (!client) throw new Error("Expected a paired client");
    await expect(client.inspect()).rejects.toMatchObject({ statusCode: 403 });
    await expect(client.inspect({ forConfirmation: true })).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(bridge.connection().authenticatedFetch).toHaveBeenCalledOnce();
  });

  it.each(["bridge", "session", "during inspection"] as const)(
    "does not prepare after a host identity or standing failure (%s)",
    async (failure) => {
      let state: PairedState["state"] = "ready";
      const requests: string[] = [];
      const bridge = makeBridgeFor((path, body) => {
        if (path !== "/api/host-control/update") return { status: 404, json: {} };
        requests.push((body as { action: string }).action);
        if (failure === "during inspection") state = "unauthorized";
        return { status: 200, json: makeSnapshot().capabilities };
      });
      if (failure === "bridge")
        bridge.getState = () => ({ kind: "ready", hostId: String(MEMBER_B_ID) });
      if (failure === "session") bridge.connection().session().hostId = String(MEMBER_B_ID);
      const inventory = await collectFleetUpdateInventory(
        pairedFleet(bridge, () => ({ state, serverBuildVersion: "0.2.0" })),
      );
      expect(requests).toEqual(failure === "during inspection" ? ["capabilities"] : []);
      expect(planFleetUpdate(inventory.hosts).steps).toEqual([]);
    },
  );

  it.each(["unavailable", "revoked"] as const)(
    "discards a recovery offer if preparation becomes %s",
    async (cause) => {
      let state: PairedState["state"] = "ready";
      const bridge = makeBridgeFor((path, body) => {
        if (path !== "/api/host-control/update") throw new Error("Unexpected work endpoint");
        if ((body as { action: string }).action === "capabilities")
          return {
            status: 200,
            json: {
              ...makeSnapshot().capabilities,
              wireVersion: "0",
              minWireVersion: "0",
              maxWireVersion: "0",
            },
          };
        if (cause === "unavailable") return { status: 503, json: {} };
        state = "unauthorized";
        return {
          status: 200,
          json: { ...makeSnapshot().status, state: "update-available", toVersion: "0.3.0" },
        };
      });
      const inventory = await collectFleetUpdateInventory(
        pairedFleet(bridge, () => ({ state, serverBuildVersion: "0.2.0" })),
      );
      expect(bridge.connection().authenticatedFetch).toHaveBeenCalledTimes(2);
      expect(planFleetUpdate(inventory.hosts).steps).toEqual([]);
      expect(inventory.remoteHostControlClients.size).toBe(0);
    },
  );

  it.each([
    "reconnected",
    "stale session",
    "revoked",
    "rolled-back",
    "still incompatible",
    "still reports older work",
    "wrong version",
    "changed identity",
    "before installation",
    "late ready hello",
    "changed support",
    "changed offer",
    "retry up-to-date",
    "delayed hello",
  ] as const)(
    "waits for the same computer and the expected version after recovery (%s)",
    async (outcome) => {
      const requests: string[] = [];
      let lifecycle: PairedState = {
        state: outcome === "delayed hello" ? "incompatible" : "ready",
        serverBuildVersion: "0.2.0",
      };
      let reviewed = false;
      let polls = 0;
      const bridge = makeBridgeFor((path, body) => {
        if (path !== "/api/host-control/update") {
          requests.push(path);
          throw new Error("Unexpected work request");
        }
        const { action, requestId } = body as { action: string; requestId?: string };
        requests.push(action);
        if (action === "capabilities" && polls > 0 && outcome !== "still reports older work")
          return { status: 200, json: makeSnapshot().capabilities };
        if (action === "capabilities")
          return {
            status: 200,
            json: {
              ...makeSnapshot().capabilities,
              wireVersion: "0",
              minWireVersion: "0",
              maxWireVersion: "0",
              ...(reviewed && outcome === "changed support"
                ? { managementApiVersion: 2, minManagementApiVersion: 2 }
                : {}),
            },
          };
        const status = {
          requestId,
          hostKind: "headless",
          fromVersion: "0.2.0",
          toVersion: "0.3.0",
        };
        if (action === "prepare" && reviewed && outcome === "retry up-to-date")
          return { status: 200, json: { ...status, state: "up-to-date" } };
        if (action === "prepare" || (action === "status" && !requests.includes("start")))
          return {
            status: 200,
            json: {
              ...status,
              state: "update-available",
              ...(reviewed && outcome === "changed offer" ? { toVersion: "0.4.0" } : {}),
            },
          };
        if (action === "start") return { status: 200, json: { ...status, state: "installing" } };
        polls++;
        if (polls === 1) {
          if (outcome === "stale session" || outcome === "revoked") {
            if (outcome === "revoked") lifecycle = { state: "unauthorized", reasonCode: "revoked" };
            return { status: 401, json: {} };
          }
          if (outcome === "delayed hello" || outcome === "late ready hello")
            return { status: 200, json: { ...status, state: "updated" } };
          lifecycle = { state: "connecting", serverBuildVersion: "0.2.0" };
          throw new Error("Restarting");
        }
        if (outcome === "rolled-back") {
          lifecycle = { state: "incompatible", serverBuildVersion: "0.2.0" };
          return {
            status: 200,
            json: { ...status, state: "rolled-back", message: "Rolled back." },
          };
        }
        lifecycle = {
          state: outcome === "still incompatible" ? "incompatible" : "ready",
          serverBuildVersion: outcome === "wrong version" ? "0.4.0" : "0.3.0",
        };
        if (outcome === "changed identity")
          bridge.connection().session().hostId = String(MEMBER_B_ID);
        return { status: 200, json: { ...status, state: "updated" } };
      });
      const sources = pairedFleet(bridge, () => lifecycle);
      const inventory = await collectFleetUpdateInventory(sources);
      const plan = planFleetUpdate(inventory.hosts);
      expect(requests).toEqual(["capabilities", "prepare"]);
      reviewed = true;
      if (outcome === "before installation")
        bridge.connection().session().hostId = String(MEMBER_B_ID);
      const [step] = plan.steps;
      if (step?.phase !== "remote-octant-host-control") throw new Error("Expected recovery");
      const drain = { kind: "stop-now" } as const;
      const result =
        outcome === "changed support" || outcome === "retry up-to-date"
          ? await retryFleetUpdateStep({ step, inventory, sources, drain })
          : (
              await runFleetUpdatePlan({
                plan,
                inventory,
                sources,
                drain,
                onStepStatesChange: () => undefined,
              })
            )[0];
      if (outcome === "before installation") {
        expect(result?.retryable).toBe(false);
        expect(result?.message).toMatch(/reopen/i);
      }
      if (outcome === "changed support")
        expect(requests).toEqual(["capabilities", "prepare", "capabilities"]);
      if (
        outcome === "changed support" ||
        outcome === "retry up-to-date" ||
        outcome === "changed offer" ||
        outcome === "before installation"
      )
        expect(requests).not.toContain("start");
      else expect(polls).toBe(outcome === "revoked" ? 1 : 2);
      expect(bridge.reconnect).toHaveBeenCalledTimes(outcome === "stale session" ? 1 : 0);
      expect(result?.status).toBe(
        outcome === "reconnected" ||
          outcome === "stale session" ||
          outcome === "delayed hello" ||
          outcome === "late ready hello"
          ? "succeeded"
          : "failed",
      );
      if (outcome === "rolled-back") expect(result?.message).toContain("Rolled back");
      if (outcome === "still incompatible" || outcome === "still reports older work")
        expect(result?.message).toMatch(/incompatible|protocol/i);
    },
  );

  it.each([
    "pinned",
    "changed channel",
    "changed version",
    "lost access before retry",
    "lost access after prepare",
    "matching offer",
  ])("rechecks the paired host's policy and reviewed offer on retry (%s)", async (outcome) => {
    const snapshot = makeSnapshot();
    const requests: HostUpdateRequest[] = [];
    const standing = vi.fn(async () => standingTransport.authenticatedFetch());
    let retry = false;
    const bridge = makeBridgeFor((path, body) => {
      if (path === "/api/providers/bootstrap")
        return {
          status: 200,
          json: {
            instances: [],
            observedStates: [],
            defaults: { permissionPersistence: "current-session", version: 1 },
          },
        };
      const request = decodeHostUpdateRequest(body);
      if (request.action === "capabilities") return { status: 200, json: snapshot.capabilities };
      if (request.action !== "prepare" && request.action !== "start")
        throw new Error("Unexpected update action");
      requests.push(request);
      const savedRing = retry && outcome === "changed channel" ? "candidate" : "stable";
      const status = {
        ...snapshot.status,
        requestId: request.requestId,
        ring: request.ring ?? savedRing,
      };
      // An explicit channel can inspect releases even while the host is pinned.
      if (
        retry &&
        outcome === "pinned" &&
        (request.ring === undefined || request.action === "start")
      )
        return {
          status: 200,
          json: { ...status, state: "refused", failureReason: "pinned", message: "Pinned." },
        };
      if (retry && outcome === "lost access after prepare")
        standing.mockResolvedValue(new Response(null, { status: 403 }));
      return {
        status: 200,
        json: {
          ...status,
          state: request.action === "prepare" ? "update-available" : "updated",
          toVersion: retry && outcome === "changed version" ? "0.4.0" : "0.3.0",
        },
      };
    });
    const sources = pairedFleet(
      bridge,
      () => ({ state: "ready", serverBuildVersion: snapshot.runningVersion }),
      { authenticatedFetch: standing },
    );
    const inventory = await collectFleetUpdateInventory(sources);
    const [step] = planFleetUpdate(inventory.hosts).steps;
    if (step?.phase !== "remote-octant-host-control") throw new Error("Expected a paired host");
    const drain = { kind: "wait", minutes: 10 } as const;
    retry = true;
    if (outcome === "lost access before retry")
      standing.mockResolvedValue(new Response(null, { status: 403 }));
    const result = await retryFleetUpdateStep({ step, inventory, sources, drain });
    const matching = outcome === "matching offer";
    expect(result.status).toBe(matching ? "succeeded" : "failed");
    if (outcome === "lost access before retry") {
      expect(result.message).toContain("Full access");
      expect(requests).toHaveLength(1);
      return;
    }
    if (outcome === "pinned") expect(result.message).toBe("Pinned.");
    if (outcome === "changed channel" || outcome === "changed version")
      expect(result.message).toContain("review");
    const prepared = requests[1];
    if (prepared?.action !== "prepare") throw new Error("Expected a fresh prepare");
    expect(prepared.requestId).not.toBe(step.requestId);
    const expectedCurrentVersion = snapshot.runningVersion;
    expect(requests).toEqual([
      { action: "prepare", requestId: step.requestId, expectedCurrentVersion },
      { action: "prepare", requestId: prepared.requestId, expectedCurrentVersion },
      ...(matching
        ? [{ action: "start", requestId: prepared.requestId, expectedCurrentVersion, drain }]
        : []),
    ]);
  });

  it.each(["pinned", "externally-managed", "no-permission", "manual-update-required"])(
    "skips a serving host with reason %s before requesting a download",
    async (reason) => {
      const inspect = async () => {
        if (reason === "no-permission") throw new HostUpdateClientError("Denied", 403);
        if (reason === "manual-update-required")
          throw new HostUpdateClientError("Unknown route", 404);
        return {
          runningVersion: "0.1.0",
          policy: { mode: reason === "pinned" ? "pinned" : "manual", ring: "stable" },
          capabilities: {
            ...makeSnapshot().capabilities,
            canCheck: true,
            canSelfUpdate: reason !== "externally-managed",
          },
        };
      };
      const update = vi.fn();
      const inventory = await collectFleetUpdateInventory({
        localApp: { displayName: "Browser", state: undefined },
        servingHostUpdateClient: { inspect: vi.fn().mockImplementation(inspect), update },
      });
      const plan = planFleetUpdate(inventory.hosts);
      expect(plan.machines).toMatchObject([{ skipReason: reason }]);
      expect(plan.steps).toEqual([]);
      expect(update).not.toHaveBeenCalled();
    },
  );

  it.each(["newer work", "newer management", "older work"] as const)(
    "does not use serving-host work endpoints during recovery (%s)",
    async (kind) => {
      const snapshot = makeSnapshot();
      let installed = false;
      const inspect = async () => ({
        ...snapshot,
        ...(installed
          ? { runningVersion: "0.3.0" }
          : {
              capabilities: {
                ...snapshot.capabilities,
                ...(kind === "newer management"
                  ? { minManagementApiVersion: 2, managementApiVersion: 2 }
                  : kind === "newer work"
                    ? { wireVersion: "2", minWireVersion: "2", maxWireVersion: "2" }
                    : { wireVersion: "0", minWireVersion: "0", maxWireVersion: "0" }),
              },
            }),
      });
      const update = vi.fn().mockImplementation(async (request) => {
        if (request.action === "start") installed = true;
        return {
          ...snapshot.status,
          state: installed ? "updated" : "update-available",
          toVersion: "0.3.0",
        };
      });
      const localProviderClient = {
        bootstrap: vi.fn().mockRejectedValue(new Error("no work")),
        execute: vi.fn(),
      };
      const sources: FleetUpdateSources = {
        localApp: { displayName: "Browser", state: undefined },
        servingHostUpdateClient: { inspect, update },
        localProviderClient,
      };
      const inventory = await collectFleetUpdateInventory(sources);
      const plan = planFleetUpdate(inventory.hosts);
      const result = await runFleetUpdatePlan({
        plan,
        inventory,
        sources,
        drain: { kind: "stop-now" },
        onStepStatesChange: () => undefined,
      });
      expect(localProviderClient.bootstrap).not.toHaveBeenCalled();
      expect(localProviderClient.execute).not.toHaveBeenCalled();
      if (kind === "older work") {
        expect(result[0]?.status).toBe("succeeded");
        expect(installed).toBe(true);
      } else {
        expect(plan.steps).toEqual([]);
        expect(update).not.toHaveBeenCalled();
      }
    },
  );

  it("rechecks serving-host management support before a retry", async () => {
    const snapshot = makeSnapshot();
    const inspect = vi
      .fn()
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce({
        ...snapshot,
        capabilities: {
          ...snapshot.capabilities,
          managementApiVersion: 2,
          minManagementApiVersion: 2,
        },
      });
    const update = vi
      .fn()
      .mockResolvedValue({ ...snapshot.status, state: "update-available", toVersion: "0.3.0" });
    const sources: FleetUpdateSources = {
      localApp: { displayName: "Browser", state: undefined },
      servingHostUpdateClient: { inspect, update },
    };
    const inventory = await collectFleetUpdateInventory(sources);
    const [step] = planFleetUpdate(inventory.hosts).steps;
    if (step?.phase !== "remote-octant-host-control") throw new Error("Expected a serving host");
    const result = await retryFleetUpdateStep({
      inventory,
      sources,
      step,
      drain: { kind: "stop-now" },
    });
    expect(result.status).toBe("failed");
    expect(result.message).toMatch(/update this.*client/i);
    expect(update).toHaveBeenCalledOnce();
  });

  it.each(["restart", "channel change", "retry"])(
    "requires a new review when the serving host loses its offer after %s",
    async (cause) => {
      const inspect = vi.fn().mockResolvedValue({
        runningVersion: "0.1.0",
        policy: { mode: "manual", ring: "candidate" },
        capabilities: { ...makeSnapshot().capabilities, canCheck: true, canSelfUpdate: true },
      });
      const offer = {
        hostKind: "headless",
        fromVersion: "0.1.0",
        state: "update-available",
        ring: "candidate",
      };
      const update = vi
        .fn()
        .mockResolvedValueOnce({ ...offer, toVersion: "0.2.0" })
        .mockResolvedValueOnce(
          cause === "restart"
            ? { hostKind: "headless", state: "idle", fromVersion: "0.1.0" }
            : cause === "channel change"
              ? { ...offer, toVersion: "0.2.0", ring: "stable" }
              : { ...offer, toVersion: "0.3.0" },
        );
      const sources: FleetUpdateSources = {
        localApp: { displayName: "Browser", state: undefined },
        servingHostUpdateClient: { inspect, update },
      };
      const inventory = await collectFleetUpdateInventory(sources);
      const plan = planFleetUpdate(inventory.hosts);
      const [step] = plan.steps;
      if (step?.phase !== "remote-octant-host-control")
        throw new Error("Expected a serving host update.");
      if (cause !== "retry") {
        const [result] = await runFleetUpdatePlan({
          plan,
          inventory,
          sources,
          drain: { kind: "wait", minutes: 10 },
          onStepStatesChange: () => undefined,
        });
        expect(result?.status).toBe("failed");
        expect(result?.message).toContain("review");
        expect(update).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenLastCalledWith({ action: "status", requestId: step.requestId });
        return;
      }
      const result = await retryFleetUpdateStep({
        inventory,
        sources,
        step,
        drain: { kind: "wait", minutes: 10 },
      });
      expect(result.status).toBe("failed");
      expect(result.message).toContain("available version changed");
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: "prepare", ring: "candidate" }),
      );
    },
  );

  it("updates standalone headless hosts and remote desktop apps via /api/host-control/update, maps 404 to manual-update-required, and isolates failures", async () => {
    const installAppUpdate = vi.fn(async () => ({ kind: "installing" as const }));
    const executionOrder: string[] = [];

    const headlessBridge = makeBridgeFor((path, body) => {
      if (path === "/api/providers/bootstrap") {
        return {
          status: 200,
          json: {
            instances: [],
            observedStates: [],
            defaults: { permissionPersistence: "current-session", version: 1 },
          },
        };
      }
      if (path === "/api/host-control/update") {
        const req = body as { readonly action: string; readonly requestId?: string };
        if (req.action === "capabilities")
          return { status: 200, json: makeSnapshot().capabilities };
        if (req.action === "prepare" || req.action === "status") {
          return {
            status: 200,
            json: {
              requestId: req.requestId,
              hostKind: "headless",
              state: "update-available",
              fromVersion: "0.1.0",
              toVersion: "0.2.0",
              ring: "stable",
              storeMigration: false,
            },
          };
        }
        if (req.action === "start") {
          executionOrder.push("headless-start");
          return {
            status: 200,
            json: {
              requestId: req.requestId,
              hostKind: "headless",
              state: "updated",
              fromVersion: "0.1.0",
              toVersion: "0.2.0",
              ring: "stable",
            },
          };
        }
      }
      return { status: 404, json: { message: "not found" } };
    }, "headless-1");

    let desktopStatusPolls = 0;
    let desktopStarted = false;
    const remoteDesktopBridge = makeBridgeFor((path, body) => {
      if (path === "/api/providers/bootstrap") {
        return {
          status: 200,
          json: {
            instances: [],
            observedStates: [],
            defaults: { permissionPersistence: "current-session", version: 1 },
          },
        };
      }
      if (path === "/api/host-control/update") {
        const req = body as { readonly action: string; readonly requestId?: string };
        if (req.action === "capabilities")
          return { status: 200, json: makeSnapshot().capabilities };
        if (req.action === "prepare" || (req.action === "status" && !desktopStarted)) {
          return {
            status: 200,
            json: {
              requestId: req.requestId,
              hostKind: "desktop",
              state: "update-available",
              fromVersion: "0.1.0",
              toVersion: "0.2.0",
              ring: "stable",
            },
          };
        }
        if (req.action === "start") {
          desktopStarted = true;
          executionOrder.push("desktop-start");
          return {
            status: 200,
            json: {
              requestId: req.requestId,
              hostKind: "desktop",
              state: "installing",
              fromVersion: "0.1.0",
              toVersion: "0.2.0",
              ring: "stable",
            },
          };
        }
        if (req.action === "status") {
          desktopStatusPolls += 1;
          return {
            status: 200,
            json: {
              requestId: req.requestId,
              hostKind: "desktop",
              state: "idle",
              fromVersion: "0.2.0",
            },
          };
        }
      }
      return { status: 404, json: { message: "not found" } };
    }, "desktop-2");

    const olderHostBridge = makeBridgeFor((path) => {
      if (path === "/api/providers/bootstrap") {
        return {
          status: 200,
          json: {
            instances: [],
            observedStates: [],
            defaults: { permissionPersistence: "current-session", version: 1 },
          },
        };
      }
      // Older host does not know `/api/host-control/update` -> 404.
      return { status: 404, json: { message: "Not Found" } };
    }, "older-3");

    const snapshots = [
      {
        hostId: "headless-1",
        displayName: "Linux Box",
        kind: "remote" as const,
        state: "ready" as const,
        serverBuildVersion: "0.1.0",
      },
      {
        hostId: "desktop-2",
        displayName: "Studio Mac",
        kind: "remote" as const,
        state: "ready" as const,
        serverBuildVersion: "0.1.0",
      },
      {
        hostId: "older-3",
        displayName: "Older Box",
        kind: "remote" as const,
        state: "ready" as const,
        serverBuildVersion: "0.0.9",
      },
    ];
    const bridges = new Map([
      ["headless-1", { bridge: headlessBridge, serverBuildVersion: "0.1.0" }],
      ["desktop-2", { bridge: remoteDesktopBridge, serverBuildVersion: "0.1.0" }],
      ["older-3", { bridge: olderHostBridge, serverBuildVersion: "0.0.9" }],
    ]);

    const sources: FleetUpdateSources = {
      localApp: {
        displayName: "This Mac",
        state: localAppState({ status: "ready" }),
        downloadAppUpdate: vi.fn(async () => localAppState({ status: "ready" })),
        installAppUpdate: vi.fn(async () => {
          executionOrder.push("local-app");
          return installAppUpdate();
        }),
      },
      hostFederationLifecycle: {
        list: () => snapshots as never,
      },
      hostFederationTransports: {
        get: (id) => bridges.get(id) as never,
        remoteTransportFor: (id) => ({ hostId: String(id), ...standingTransport }),
      },
      sleep: async () => undefined,
      pollMs: 0,
    };

    const inventory = await collectFleetUpdateInventory(sources);
    const plan = planFleetUpdate(inventory.hosts);
    const byId = new Map(plan.machines.map((m) => [m.hostId, m]));

    // Neither headless nor remote desktop is skipped; older host gets exact 404 guidance.
    expect(byId.get("headless-1")?.disposition).toBe("will-update");
    expect(byId.get("headless-1")?.octantAction).toBe("remote-octant-host-control");
    expect(byId.get("desktop-2")?.disposition).toBe("will-update");
    expect(byId.get("desktop-2")?.octantAction).toBe("remote-octant-host-control");
    expect(byId.get("older-3")?.disposition).toBe("skipped");
    expect(byId.get("older-3")?.skipReason).toBe("manual-update-required");
    expect(byId.get("older-3")?.skipMessage).toContain("octant update");
    expect(plan.machines.every((m) => m.skipReason !== ("headless" as string))).toBe(true);

    const states = await runFleetUpdatePlan({
      plan,
      inventory,
      sources,
      drain: { kind: "wait", minutes: 10 },
      onStepStatesChange: () => undefined,
    });
    expect(states.every((s) => s.status === "succeeded")).toBe(true);
    // Remote headless + remote desktop run BEFORE this local app restarts last.
    expect(executionOrder.at(-1)).toBe("local-app");
    expect(executionOrder).toContain("headless-start");
    expect(executionOrder).toContain("desktop-start");
    expect(desktopStatusPolls).toBeGreaterThan(0);
  });

  it("keeps observing a relaunching remote desktop host and holds local app relaunch if the replacement has an incompatible protocol range", async () => {
    let remoteLifecycleState: "ready" | "reconnecting" | "incompatible" = "ready";
    let statusCalls = 0;
    const installAppUpdate = vi.fn(async () => ({ kind: "installing" as const }));

    const sources: FleetUpdateSources = {
      localApp: {
        displayName: "This Mac",
        state: localAppState({ status: "ready" }),
        downloadAppUpdate: vi.fn(async () => localAppState({ status: "ready" })),
        installAppUpdate,
      },
      hostFederationLifecycle: {
        list: () =>
          [
            {
              hostId: "desktop-incompat",
              displayName: "Studio Mac",
              kind: "remote" as const,
              state: remoteLifecycleState,
              serverBuildVersion: "0.1.0",
            },
          ] as never,
      },
      sleep: async () => undefined,
      pollMs: 0,
    };

    const hosts = [
      {
        hostId: "desktop-incompat",
        displayName: "Studio Mac",
        kind: "remote" as const,
        isHeadless: false,
        connectionState: "ready" as const,
        actsAsHostPerson: true,
        currentVersion: "0.1.0",
        octant: {
          kind: "remote-desktop" as const,
          currentVersion: "0.1.0",
          availableVersion: "0.3.0",
          requestId: "33333333-3333-4333-8333-333333333333",
          state: "update-available" as const,
        },
        providers: [],
      },
      {
        hostId: "local",
        displayName: "This Mac",
        kind: "local" as const,
        isHeadless: false,
        connectionState: "ready" as const,
        actsAsHostPerson: true,
        currentVersion: "0.1.0",
        octant: {
          kind: "local-app" as const,
          status: "ready" as const,
          currentVersion: "0.1.0",
          availableVersion: "0.2.0",
        },
        providers: [],
      },
    ];
    const plan = planFleetUpdate(hosts);
    const states = await runFleetUpdatePlan({
      plan,
      inventory: {
        hosts,
        remoteProviderClients: new Map(),
        remoteHostControlClients: new Map([
          [
            "desktop-incompat",
            {
              update: async (req) => {
                if (req.action === "start") {
                  // Remote desktop main accepted relaunch, while federation still sees the old compatible host.
                  return {
                    hostKind: "desktop",
                    state: "installing",
                    fromVersion: "0.1.0",
                    toVersion: "0.3.0",
                  };
                }
                statusCalls += 1;
                if (statusCalls === 1) {
                  remoteLifecycleState = "reconnecting";
                  throw new Error("remote host restarting");
                }
                // Replacement host came back with an incompatible protocol range.
                remoteLifecycleState = "incompatible";
                throw new Error("protocol incompatible");
              },
            },
          ],
        ]),
        sshServersById: new Map(),
      },
      sources,
      drain: { kind: "wait", minutes: 10 },
      onStepStatesChange: () => undefined,
    });

    const byHost = new Map(states.map((s) => [s.step.hostId, s]));
    expect(statusCalls).toBeGreaterThanOrEqual(2);
    expect(byHost.get("desktop-incompat")?.status).toBe("failed");
    expect(byHost.get("desktop-incompat")?.message).toBe(
      "This computer's protocol range does not cover this app.",
    );
    expect(byHost.get("local")?.status).toBe("held");
    expect(installAppUpdate).not.toHaveBeenCalled();
  });

  it("reports post-update protocol incompatibility clearly without stopping other hosts", async () => {
    let incompatibleNow = false;
    const sources: FleetUpdateSources = {
      localApp: {
        displayName: "This Mac",
        state: localAppState({ status: "up-to-date" }),
      },
      hostFederationLifecycle: {
        list: () =>
          [
            {
              hostId: "headless-incompat",
              displayName: "Newer Host",
              kind: "remote" as const,
              state: incompatibleNow ? ("incompatible" as const) : ("ready" as const),
              serverBuildVersion: "0.1.0",
            },
            {
              hostId: "headless-ok",
              displayName: "Healthy Host",
              kind: "remote" as const,
              state: "ready" as const,
              serverBuildVersion: "0.1.0",
            },
          ] as never,
      },
      sleep: async () => undefined,
      pollMs: 0,
    };

    const hosts = [
      {
        hostId: "headless-incompat",
        displayName: "Newer Host",
        kind: "remote" as const,
        isHeadless: true,
        connectionState: "ready" as const,
        actsAsHostPerson: true,
        currentVersion: "0.1.0",
        octant: {
          kind: "standalone-headless" as const,
          currentVersion: "0.1.0",
          toVersion: "0.3.0",
          requestId: "11111111-1111-4111-8111-111111111111",
          state: "update-available" as const,
        },
        providers: [],
      },
      {
        hostId: "headless-ok",
        displayName: "Healthy Host",
        kind: "remote" as const,
        isHeadless: true,
        connectionState: "ready" as const,
        actsAsHostPerson: true,
        currentVersion: "0.1.0",
        octant: {
          kind: "standalone-headless" as const,
          currentVersion: "0.1.0",
          toVersion: "0.2.0",
          requestId: "22222222-2222-4222-8222-222222222222",
          state: "update-available" as const,
        },
        providers: [],
      },
    ];
    const plan = planFleetUpdate(hosts);
    const states = await runFleetUpdatePlan({
      plan,
      inventory: {
        hosts,
        remoteProviderClients: new Map(),
        remoteHostControlClients: new Map([
          [
            "headless-incompat",
            {
              update: async () => {
                incompatibleNow = true;
                return {
                  hostKind: "headless",
                  state: "updated",
                  fromVersion: "0.1.0",
                  toVersion: "0.3.0",
                };
              },
            },
          ],
          [
            "headless-ok",
            {
              update: async () => ({
                hostKind: "headless",
                state: "updated",
                fromVersion: "0.1.0",
                toVersion: "0.2.0",
              }),
            },
          ],
        ]),
        sshServersById: new Map(),
      },
      sources,
      drain: { kind: "stop-now" },
      onStepStatesChange: () => undefined,
    });
    const byHost = new Map(states.map((s) => [s.step.hostId, s]));
    expect(byHost.get("headless-incompat")?.status).toBe("failed");
    expect(byHost.get("headless-incompat")?.message).toBe(
      "This computer's protocol range does not cover this app.",
    );
    expect(byHost.get("headless-ok")?.status).toBe("succeeded");
  });
});
