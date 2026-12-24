import type { HostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import {
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import {
  createProviderClient,
  ProviderClientFailure,
  type ProviderClient,
} from "@octant/client-runtime/provider-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import { LOCAL_HOST_ID, type AggregateId, type ProviderInstanceId } from "@octant/contracts";
import type { AppUpdateState } from "@octant/contracts/app-updates";
import type { HostUpdateCapabilities, HostUpdateStatus } from "@octant/contracts/host-update";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type {
  MemberBuildDownload,
  MemberComputer,
  MemberUpdateDrain,
  MemberUpdateFailure,
  MemberUpdatePlan,
  MemberUpdateProgress,
  ShieldServer,
} from "@octant/contracts/shield-servers";
import {
  classifyAuthenticatedHostUpdate,
  MANUAL_HOST_UPDATE_MESSAGE,
  isNewerProviderRelease,
  providerLatestVersionNpmPackage,
  supportsProviderCliUpdate,
} from "@octant/domain";
import {
  resolveProviderCliChannelTimeout,
  type FleetUpdateHostInventory,
  type FleetUpdateOctantInventory,
  type FleetUpdatePlan,
  type FleetUpdateProviderInventoryItem,
  type FleetUpdateStep,
} from "@octant/domain/fleet-update-policy";
import type { AppUpdateInstallOutcome } from "../shell/hostBridge";

import {
  incompatibleHostGuidance,
  pairedHostUpdateClient,
  type PairedHostUpdateClient,
} from "./pairedHostUpdateClient";

type FleetHostUpdateClient =
  | (Pick<HostUpdateClient, "update"> & Partial<Pick<HostUpdateClient, "inspect">>)
  | PairedHostUpdateClient;

const DEFAULT_POLL_MS = 1_000;
const DEFAULT_LOCAL_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1_000;
const MAX_DOWNLOAD_POLLS = 900;
const MAX_UPDATE_POLLS = 1_200;

export interface FleetUpdateLocalAppSource {
  readonly displayName: string;
  readonly state: AppUpdateState | undefined;
  readonly checkForAppUpdate?: (() => Promise<AppUpdateState>) | undefined;
  readonly downloadAppUpdate?: (() => Promise<AppUpdateState>) | undefined;
  readonly subscribeAppUpdateState?:
    | ((listener: (state: AppUpdateState) => void) => () => void)
    | undefined;
  readonly installAppUpdate?: (() => Promise<AppUpdateInstallOutcome>) | undefined;
  /** Test seam for waiting on native updater staging. Defaults to 10 minutes. */
  readonly localDownloadTimeoutMs?: number | undefined;
}

export interface FleetUpdateSources {
  readonly localApp: FleetUpdateLocalAppSource;
  readonly servingHostUpdateClient?: Pick<HostUpdateClient, "inspect" | "update"> | undefined;
  readonly localProviderClient?: Pick<ProviderClient, "bootstrap" | "execute"> | undefined;
  readonly localProviderSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly localLatestVersions?: ReadonlyMap<ProviderInstanceId, string> | undefined;
  readonly hostFederationLifecycle?: Pick<HostFederationLifecycle, "list"> | undefined;
  readonly hostFederationTransports?:
    | Pick<HostFederationTransports, "get" | "remoteTransportFor">
    | undefined;
  readonly shieldServersClient?: Pick<ShieldServersClient, "read" | "memberInstall"> | undefined;
  /** Test seam for polling waits. Defaults to `setTimeout`. */
  readonly sleep?: ((milliseconds: number) => Promise<void>) | undefined;
  /** Test seam for poll interval. Defaults to 1 s. */
  readonly pollMs?: number | undefined;
}

export interface FleetUpdateInventorySnapshot {
  readonly hosts: ReadonlyArray<FleetUpdateHostInventory>;
  readonly remoteProviderClients: ReadonlyMap<
    string,
    Pick<ProviderClient, "bootstrap" | "execute">
  >;
  readonly remoteHostControlClients: ReadonlyMap<string, FleetHostUpdateClient>;
  readonly sshServersById: ReadonlyMap<string, ShieldServer>;
}

export type FleetUpdateStepStatus =
  | "waiting"
  | "running"
  | "succeeded"
  | "failed"
  | "held"
  | "waiting-for-work";

export interface FleetUpdateStepState {
  readonly step: FleetUpdateStep;
  readonly status: FleetUpdateStepStatus;
  readonly message?: string;
  readonly retryable?: boolean;
}

export const SSH_ROLLBACK_REASONS: Readonly<Record<MemberUpdateFailure, string>> = {
  "server-unreachable": "the server could not be reached",
  "digest-mismatch": "the copy did not match the build checked here",
  "build-mismatch": "what arrived was not the build checked here",
  "command-failed": "the update did not apply",
  "timed-out": "a step did not finish in time",
  "recovery-required": "its store needs restoring",
  "rollback-unsafe": "its store was migrated",
  "health-check-failed": "it did not pass its health check",
  "hello-unproven": "its hello was not signed by its own key",
  "version-mismatch": "its hello named another version",
  "protocol-not-covered": "its protocol range does not cover this computer",
};

function defaultSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function readProvidersInventory(input: {
  readonly client: Pick<ProviderClient, "bootstrap" | "execute">;
  readonly snapshot?: ProviderRegistrySnapshot | undefined;
  readonly cachedLatest?: ReadonlyMap<ProviderInstanceId, string> | undefined;
}): Promise<ReadonlyArray<FleetUpdateProviderInventoryItem>> {
  let snapshot = input.snapshot;
  if (snapshot === undefined) {
    try {
      snapshot = await input.client.bootstrap();
    } catch {
      return [];
    }
  }
  const observedById = new Map(
    snapshot.observedStates.map((state) => [String(state.instanceId), state]),
  );
  const latestById = new Map<string, string>();
  if (input.cachedLatest !== undefined) {
    for (const [id, version] of input.cachedLatest) {
      latestById.set(String(id), version);
    }
  }

  const checkTargets = snapshot.instances.filter(
    (instance) =>
      instance.enabled &&
      providerLatestVersionNpmPackage(instance.driverKind) !== undefined &&
      !latestById.has(String(instance.id)),
  );
  await Promise.allSettled(
    checkTargets.map(async (instance) => {
      const result = await input.client.execute({
        kind: "check-provider-latest-version",
        instanceId: instance.id,
      });
      if (result.kind === "provider-latest-version" && result.latestVersion !== undefined) {
        latestById.set(String(instance.id), result.latestVersion);
      }
    }),
  );

  return snapshot.instances
    .filter((instance) => instance.enabled && supportsProviderCliUpdate(instance.driverKind))
    .map((instance) => {
      const currentVersion = observedById.get(String(instance.id))?.detectedVersion;
      const latestVersion = latestById.get(String(instance.id));
      const outdated =
        currentVersion !== undefined &&
        latestVersion !== undefined &&
        isNewerProviderRelease(latestVersion, currentVersion);
      return {
        instanceId: String(instance.id),
        displayName: instance.displayName,
        driverKind: instance.driverKind,
        ...(currentVersion === undefined ? {} : { currentVersion }),
        ...(latestVersion === undefined ? {} : { latestVersion }),
        supportsCliUpdate: true,
        outdated,
      };
    });
}

async function waitForMemberBuildDownload(input: {
  readonly client: Pick<ShieldServersClient, "memberInstall">;
  readonly initial: MemberBuildDownload;
  readonly signal?: AbortSignal | undefined;
  readonly sleep: (ms: number) => Promise<void>;
  readonly pollMs: number;
}): Promise<MemberBuildDownload> {
  let download = input.initial;
  for (let attempt = 0; attempt < MAX_DOWNLOAD_POLLS; attempt += 1) {
    if (download.state === "ready" || download.state === "refused") return download;
    if (input.signal?.aborted) {
      await input.client
        .memberInstall({ kind: "leave-member-build-download", downloadId: download.downloadId })
        .catch(() => undefined);
      return download;
    }
    try {
      await input.sleep(input.pollMs);
    } catch {
      await input.client
        .memberInstall({ kind: "leave-member-build-download", downloadId: download.downloadId })
        .catch(() => undefined);
      return download;
    }
    try {
      const next = await input.client.memberInstall(
        { kind: "read-member-build-download", downloadId: download.downloadId },
        input.signal,
      );
      if (next.kind === "member-build-download") {
        download = next.download;
      } else if (next.kind === "member-install-refused") {
        return {
          ...download,
          state: "refused",
          refusal: "unreachable",
          message: next.message,
        };
      }
    } catch {
      if (input.signal?.aborted) {
        await input.client
          .memberInstall({ kind: "leave-member-build-download", downloadId: download.downloadId })
          .catch(() => undefined);
        return download;
      }
    }
  }
  return {
    ...download,
    state: "refused",
    refusal: "unreachable",
    message: "Timed out waiting for the signed headless build download.",
  };
}

async function prepareSshMemberOctantInventory(input: {
  readonly client: Pick<ShieldServersClient, "memberInstall">;
  readonly member: MemberComputer;
  readonly server: ShieldServer | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly sleep: (ms: number) => Promise<void>;
  readonly pollMs: number;
}): Promise<Extract<FleetUpdateOctantInventory, { readonly kind: "ssh-member" }>> {
  const alias = input.server?.alias ?? input.member.listenAddress;
  const base = {
    kind: "ssh-member" as const,
    serverId: String(input.member.serverId),
    alias,
    target: input.member.target,
    fromVersion: input.member.artifactVersion,
  };

  for (let pass = 0; pass < 2; pass += 1) {
    let result;
    try {
      result = await input.client.memberInstall(
        { kind: "prepare-member-update", serverId: input.member.serverId },
        input.signal,
      );
    } catch {
      return {
        ...base,
        state: "unavailable",
        message: "Octant could not read this server over SSH.",
      };
    }

    if (result.kind === "member-update-plan") {
      return sshInventoryFromPlan(result.plan);
    }
    if (result.kind === "member-build-download") {
      const settled = await waitForMemberBuildDownload({
        client: input.client,
        initial: result.download,
        signal: input.signal,
        sleep: input.sleep,
        pollMs: input.pollMs,
      });
      if (settled.state === "ready") continue;
      if (settled.refusal === "no-release") {
        return {
          ...base,
          ring: settled.ring,
          state: "ring-no-headless-build",
          ...(settled.message === undefined ? {} : { message: settled.message }),
        };
      }
      if (settled.refusal === "no-newer-release") {
        return { ...base, ring: settled.ring, state: "up-to-date" };
      }
      return {
        ...base,
        ring: settled.ring,
        state: "unavailable",
        ...(settled.message === undefined ? {} : { message: settled.message }),
      };
    }
    if (result.kind === "member-install-refused") {
      switch (result.reason) {
        case "no-newer-build":
          return { ...base, state: "up-to-date" };
        case "already-installing":
          return { ...base, state: "already-updating", message: result.message };
        case "not-the-person":
          return { ...base, state: "no-permission", message: result.message };
        case "server-unreachable":
          return { ...base, state: "offline", message: result.message };
        case "no-build":
          return { ...base, state: "ring-no-headless-build", message: result.message };
        default:
          return { ...base, state: "unavailable", message: result.message };
      }
    }
  }

  return {
    ...base,
    state: "unavailable",
    message: "Octant could not prepare the server update.",
  };
}

function sshInventoryFromPlan(
  plan: MemberUpdatePlan,
): Extract<FleetUpdateOctantInventory, { readonly kind: "ssh-member" }> {
  return {
    kind: "ssh-member",
    serverId: String(plan.serverId),
    alias: plan.alias,
    target: plan.target,
    fromVersion: plan.fromVersion,
    toVersion: plan.toVersion,
    ring: plan.ring,
    planId: String(plan.planId),
    storeMigration: plan.storeMigration,
    state: "update-available",
  };
}

const INCOMPATIBLE_PROTOCOL_MESSAGE = "This computer's protocol range does not cover this app.";

function newRequestId(): AggregateId {
  return crypto.randomUUID() as AggregateId;
}

async function prepareHostControlOctantInventory(input: {
  readonly client: Pick<HostUpdateClient, "inspect" | "update"> &
    Partial<Pick<HostUpdateClient, "capabilities">>;
  readonly workIncompatible?: boolean;
  readonly current?: () => boolean;
  readonly currentVersion: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly sleep: (ms: number) => Promise<void>;
  readonly pollMs: number;
}): Promise<{
  readonly octant: Extract<
    FleetUpdateOctantInventory,
    { readonly kind: "standalone-headless" | "remote-desktop" }
  >;
  readonly isHeadless: boolean;
  readonly workIncompatible?: boolean;
}> {
  let workIncompatible = false;
  let version = input.currentVersion;
  const requestId = newRequestId();
  let status: HostUpdateStatus;
  try {
    // A browser has no desktop version. Ask its authenticated host for the
    // running version and policy before preparing anything on its behalf.
    let ring: HostUpdateStatus["ring"];
    let capabilities: HostUpdateCapabilities;
    let pinned = false;
    if (version === undefined || input.client.capabilities === undefined) {
      const snapshot = await input.client.inspect();
      version = snapshot.runningVersion;
      capabilities = snapshot.capabilities;
      ring = snapshot.policy.ring;
      pinned = snapshot.policy.mode === "pinned" || snapshot.policy.pinnedVersion !== undefined;
    } else {
      capabilities = await input.client.capabilities();
    }
    if (input.current?.() === false) throw new HostUpdateClientError("Session changed.", 403);
    const compatibility = classifyAuthenticatedHostUpdate(capabilities, input.workIncompatible);
    workIncompatible = compatibility.kind === "work-incompatible-management-supported";
    if (
      compatibility.kind !== "compatible" &&
      compatibility.kind !== "work-incompatible-management-supported"
    ) {
      return {
        octant: {
          kind: capabilities.hostKind === "desktop" ? "remote-desktop" : "standalone-headless",
          currentVersion: version,
          state:
            compatibility.kind === "host-too-old-manual"
              ? "manual-update-required"
              : "incompatible",
          message: compatibility.message,
        },
        isHeadless: capabilities.hostKind === "headless",
      };
    }
    if (pinned || !capabilities.canCheck || !capabilities.canSelfUpdate) {
      return {
        octant: {
          kind: "standalone-headless",
          currentVersion: version,
          state: pinned
            ? "pinned"
            : !capabilities.canCheck
              ? "ring-no-headless-build"
              : "externally-managed",
          ...(pinned || capabilities.skipReason === undefined
            ? {}
            : { message: capabilities.skipReason }),
        },
        isHeadless: true,
      };
    }
    input.signal?.throwIfAborted();
    status = await input.client.update({
      action: "prepare",
      requestId,
      expectedCurrentVersion: version,
      ...(ring === undefined ? {} : { ring }),
    });
  } catch (error) {
    if (error instanceof HostUpdateClientError) {
      if (
        error.statusCode === 400 ||
        error.statusCode === 404 ||
        error.statusCode === 405 ||
        error.statusCode === 501
      ) {
        return {
          octant: {
            kind: "standalone-headless",
            ...(version === undefined ? {} : { currentVersion: version }),
            state: "manual-update-required",
            message: MANUAL_HOST_UPDATE_MESSAGE,
          },
          isHeadless: true,
        };
      }
      if (error.statusCode === 403 || error.statusCode === 401) {
        return {
          octant: {
            kind: "standalone-headless",
            ...(version === undefined ? {} : { currentVersion: version }),
            state: "no-permission",
          },
          isHeadless: true,
        };
      }
    }
    return {
      octant: {
        kind: "standalone-headless",
        ...(version === undefined ? {} : { currentVersion: version }),
        state: "unavailable",
        message: "Octant could not check updates on this computer.",
      },
      isHeadless: true,
      workIncompatible,
    };
  }

  for (
    let attempt = 0;
    attempt < MAX_DOWNLOAD_POLLS && status.state === "preparing";
    attempt += 1
  ) {
    if (input.signal?.aborted) break;
    await input.sleep(input.pollMs);
    try {
      status = await input.client.update({ action: "status", requestId });
    } catch {
      break;
    }
  }

  return {
    ...mapHostControlStatusToInventory(status, version, String(requestId)),
    workIncompatible,
  };
}

function mapHostControlStatusToInventory(
  status: HostUpdateStatus,
  fallbackVersion: string,
  fallbackRequestId: string,
): {
  readonly octant: Extract<
    FleetUpdateOctantInventory,
    { readonly kind: "standalone-headless" | "remote-desktop" }
  >;
  readonly isHeadless: boolean;
} {
  const currentVersion = status.fromVersion ?? fallbackVersion;
  const requestId = status.requestId === undefined ? fallbackRequestId : String(status.requestId);

  if (status.hostKind === "desktop") {
    if (status.state === "update-available" && status.toVersion !== undefined) {
      return {
        octant: {
          kind: "remote-desktop",
          currentVersion,
          availableVersion: status.toVersion,
          ...(status.ring === undefined ? {} : { ring: status.ring }),
          requestId,
          state: "update-available",
        },
        isHeadless: false,
      };
    }
    if (status.state === "up-to-date") {
      return {
        octant: {
          kind: "remote-desktop",
          currentVersion,
          ...(status.ring === undefined ? {} : { ring: status.ring }),
          state: "up-to-date",
        },
        isHeadless: false,
      };
    }
    const state =
      status.failureReason === "already-updating"
        ? "already-updating"
        : status.failureReason === "unsupported-install" || status.failureReason === "not-writable"
          ? "manual-update-required"
          : "unavailable";
    return {
      octant: {
        kind: "remote-desktop",
        currentVersion,
        ...(status.ring === undefined ? {} : { ring: status.ring }),
        state,
        ...(status.message === undefined ? {} : { message: status.message }),
      },
      isHeadless: false,
    };
  }

  if (status.state === "update-available" && status.toVersion !== undefined) {
    return {
      octant: {
        kind: "standalone-headless",
        currentVersion,
        toVersion: status.toVersion,
        ...(status.ring === undefined ? {} : { ring: status.ring }),
        requestId,
        ...(status.storeMigration === undefined ? {} : { storeMigration: status.storeMigration }),
        state: "update-available",
      },
      isHeadless: true,
    };
  }
  if (status.state === "up-to-date") {
    return {
      octant: {
        kind: "standalone-headless",
        currentVersion,
        ...(status.ring === undefined ? {} : { ring: status.ring }),
        state: "up-to-date",
      },
      isHeadless: true,
    };
  }
  const state =
    status.failureReason === "ring-no-headless-build"
      ? "ring-no-headless-build"
      : status.failureReason === "already-updating"
        ? "already-updating"
        : status.failureReason === "pinned"
          ? "pinned"
          : status.failureReason === "externally-managed"
            ? "externally-managed"
            : status.failureReason === "unsupported-install"
              ? "manual-update-required"
              : "unavailable";
  return {
    octant: {
      kind: "standalone-headless",
      currentVersion,
      ...(status.ring === undefined ? {} : { ring: status.ring }),
      state,
      ...(status.message === undefined ? {} : { message: status.message }),
    },
    isHeadless: true,
  };
}

/**
 * Collect the fleet update inventory across this computer, every connected
 * paired or hub computer, and every over-SSH headless server installed by this
 * hub. Each host is read independently so one unreachable host never blocks
 * another.
 */
export async function collectFleetUpdateInventory(
  sources: FleetUpdateSources,
  signal?: AbortSignal,
): Promise<FleetUpdateInventorySnapshot> {
  const pollMs = sources.pollMs ?? DEFAULT_POLL_MS;
  const sleep = sources.sleep ?? ((ms: number) => defaultSleep(ms, signal));
  const remoteProviderClients = new Map<string, Pick<ProviderClient, "bootstrap" | "execute">>();
  const remoteHostControlClients = new Map<string, FleetHostUpdateClient>();
  const sshServersById = new Map<string, ShieldServer>();

  // 1. Read local desktop update state (refreshing check if desktop bridge supports it).
  let localAppState = sources.localApp.state;
  if (
    sources.localApp.checkForAppUpdate !== undefined &&
    (localAppState === undefined ||
      localAppState.status === "idle" ||
      localAppState.status === "up-to-date" ||
      localAppState.status === "failed")
  ) {
    try {
      localAppState = await sources.localApp.checkForAppUpdate();
    } catch {
      // Keep the last observed app update state when the check fails.
    }
  }

  // 2. Read installations managed over SSH.
  const sshMembersPromise = (async (): Promise<
    ReadonlyArray<{
      readonly member: MemberComputer;
      readonly server: ShieldServer | undefined;
      readonly octant: Extract<FleetUpdateOctantInventory, { readonly kind: "ssh-member" }>;
    }>
  > => {
    const shieldClient = sources.shieldServersClient;
    if (shieldClient === undefined) return [];
    try {
      const [serversView, membersResult] = await Promise.all([
        shieldClient.read().catch(() => undefined),
        shieldClient.memberInstall({ kind: "list-member-computers" }, signal),
      ]);
      for (const server of serversView?.servers ?? []) {
        sshServersById.set(String(server.serverId), server);
      }
      if (membersResult.kind !== "member-computers") return [];
      const prepared = await Promise.all(
        membersResult.members.map(async (member) => {
          const server = sshServersById.get(String(member.serverId));
          const octant = await prepareSshMemberOctantInventory({
            client: shieldClient,
            member,
            server,
            signal,
            sleep,
            pollMs,
          });
          return { member, server, octant };
        }),
      );
      return prepared;
    } catch {
      return [];
    }
  })();

  const servingClient = sources.servingHostUpdateClient;
  const [sshMembers, servingHost] = await Promise.all([
    sshMembersPromise,
    servingClient === undefined
      ? undefined
      : prepareHostControlOctantInventory({
          client: servingClient,
          currentVersion: undefined,
          signal,
          sleep,
          pollMs,
        }),
  ]);
  if (servingClient !== undefined && servingHost?.octant.state === "update-available") {
    remoteHostControlClients.set(String(LOCAL_HOST_ID), servingClient);
  }

  const servingWorkBlocked =
    servingHost?.workIncompatible ||
    servingHost?.octant.state === "incompatible" ||
    servingHost?.octant.state === "manual-update-required" ||
    servingHost?.octant.state === "no-permission";
  const localProviders =
    sources.localProviderClient === undefined || servingWorkBlocked
      ? []
      : await readProvidersInventory({
          client: sources.localProviderClient,
          snapshot: sources.localProviderSnapshot,
          cachedLatest: sources.localLatestVersions,
        });

  const localOctant: FleetUpdateOctantInventory =
    servingHost?.octant ??
    (sources.localApp.downloadAppUpdate === undefined ||
    sources.localApp.installAppUpdate === undefined
      ? {
          kind: "local-app",
          status: "unsupported",
          ...(localAppState?.currentVersion === undefined
            ? {}
            : { currentVersion: String(localAppState.currentVersion) }),
          message: "This copy of Octant is not the desktop app, so it does not update itself.",
        }
      : {
          kind: "local-app",
          status: localAppState?.status ?? "idle",
          ...(localAppState?.currentVersion === undefined
            ? {}
            : { currentVersion: String(localAppState.currentVersion) }),
          ...(localAppState?.available?.version === undefined
            ? {}
            : { availableVersion: String(localAppState.available.version) }),
          ...(localAppState?.ring === undefined ? {} : { ring: localAppState.ring }),
          ...(localAppState?.message === undefined ? {} : { message: localAppState.message }),
        });

  const localHost: FleetUpdateHostInventory = {
    hostId: String(LOCAL_HOST_ID),
    displayName:
      servingHost === undefined ? sources.localApp.displayName : "The computer serving this page",
    kind: "local",
    isHeadless: servingHost?.isHeadless ?? false,
    connectionState: servingWorkBlocked ? "incompatible" : "ready",
    actsAsHostPerson: true,
    ...(localOctant.currentVersion === undefined
      ? {}
      : { currentVersion: localOctant.currentVersion }),
    octant: localOctant,
    providers: localProviders,
  };

  // 3. Read federated remote computers and merge with over-SSH members.
  const matchedSshServerIds = new Set<string>();
  const federatedRemotes = (sources.hostFederationLifecycle?.list() ?? []).filter(
    (snapshot) => snapshot.kind === "remote",
  );

  const remoteHosts = await Promise.all(
    federatedRemotes.map(async (snapshot): Promise<FleetUpdateHostInventory> => {
      const hostId = String(snapshot.hostId);
      // A reused IP address cannot authorize an update to the computer that replaced it.
      const matchedSsh = sshMembers.find(
        ({ member }) => String(member.direct?.hostId ?? member.memberId ?? "") === hostId,
      );
      if (matchedSsh !== undefined) {
        matchedSshServerIds.add(String(matchedSsh.member.serverId));
      }

      let actsAsHostPerson = false;
      let providers: ReadonlyArray<FleetUpdateProviderInventoryItem> = [];
      let preparedHostControl:
        | Awaited<ReturnType<typeof prepareHostControlOctantInventory>>
        | undefined;
      const slot = sources.hostFederationTransports?.get(hostId);
      const currentVersion =
        snapshot.serverBuildVersion ?? slot?.serverBuildVersion ?? matchedSsh?.octant.fromVersion;

      if (
        (snapshot.state === "ready" || snapshot.state === "incompatible") &&
        snapshot.through !== "hub" &&
        sources.hostFederationTransports?.remoteTransportFor(hostId) !== undefined
      ) {
        const client = pairedHostUpdateClient(sources, hostId);
        if (client !== undefined && (await client.authorizeInventory())) {
          actsAsHostPerson = true;
          if (matchedSsh === undefined) {
            preparedHostControl = await prepareHostControlOctantInventory({
              client,
              current: client.current,
              currentVersion,
              workIncompatible: snapshot.state === "incompatible",
              signal,
              sleep,
              pollMs,
            });
            if (!client.current()) {
              actsAsHostPerson = false;
              preparedHostControl = {
                octant: { kind: "standalone-headless", state: "no-permission" },
                isHeadless: preparedHostControl.isHeadless,
              };
            } else if (preparedHostControl.octant.state === "update-available") {
              remoteHostControlClients.set(hostId, client);
            }
          }
          // Even a ready session can report a work protocol this client cannot use.
          if (
            snapshot.state === "ready" &&
            !preparedHostControl?.workIncompatible &&
            preparedHostControl?.octant.state !== "incompatible" &&
            preparedHostControl?.octant.state !== "manual-update-required" &&
            preparedHostControl?.octant.state !== "no-permission" &&
            client.current()
          ) {
            const remoteClient = createProviderClient(client.providerPort);
            remoteProviderClients.set(hostId, remoteClient);
            providers = await readProvidersInventory({ client: remoteClient });
          }
        } else if (snapshot.state === "incompatible") {
          preparedHostControl = {
            octant: { kind: "standalone-headless", state: "no-permission" },
            isHeadless: true,
          };
        }
      }

      const octant: FleetUpdateOctantInventory =
        matchedSsh !== undefined
          ? matchedSsh.octant
          : preparedHostControl !== undefined
            ? preparedHostControl.octant
            : {
                kind: "standalone-headless",
                ...(snapshot.state === "incompatible"
                  ? {
                      state: "incompatible",
                      message: incompatibleHostGuidance(snapshot),
                    }
                  : {}),
                ...(currentVersion === undefined ? {} : { currentVersion }),
              };

      const isHeadless =
        matchedSsh !== undefined
          ? true
          : preparedHostControl !== undefined
            ? preparedHostControl.isHeadless
            : false;

      return {
        hostId,
        displayName: snapshot.displayName,
        kind: "remote",
        isHeadless,
        connectionState: preparedHostControl?.workIncompatible ? "incompatible" : snapshot.state,
        ...(snapshot.through === undefined ? {} : { through: snapshot.through }),
        actsAsHostPerson,
        ...(currentVersion === undefined ? {} : { currentVersion }),
        octant,
        providers,
      };
    }),
  );

  // 4. Add any over-SSH headless servers not already present in the federation list.
  const unmatchedSshHosts: FleetUpdateHostInventory[] = sshMembers
    .filter(({ member }) => !matchedSshServerIds.has(String(member.serverId)))
    .map(({ member, server, octant }) => ({
      hostId: String(member.direct?.hostId ?? member.memberId ?? `ssh-server:${member.serverId}`),
      displayName: server?.alias ?? member.listenAddress,
      kind: "remote",
      isHeadless: true,
      ...(member.direct ? {} : { through: "hub" as const }),
      connectionState: octant.state === "offline" ? "unavailable" : "ready",
      actsAsHostPerson: false,
      currentVersion: octant.fromVersion,
      octant,
      providers: [],
    }));

  return {
    hosts: [...remoteHosts, ...unmatchedSshHosts, localHost],
    remoteProviderClients,
    remoteHostControlClients,
    sshServersById,
  };
}

async function runProviderCliStep(input: {
  readonly step: Extract<FleetUpdateStep, { readonly phase: "provider-cli" }>;
  readonly client: Pick<ProviderClient, "bootstrap" | "execute"> | undefined;
}): Promise<{
  readonly status: "succeeded" | "failed";
  readonly message: string;
  readonly retryable?: boolean;
}> {
  const { step, client } = input;
  if (client === undefined) {
    return {
      status: "failed",
      message: `Cannot reach ${step.hostDisplayName} to update ${step.providerDisplayName}.`,
    };
  }
  const instanceId = step.instanceId as ProviderInstanceId;
  try {
    const result = await client.execute({ kind: "update-provider-cli", instanceId });
    if (result.kind !== "provider-cli-updated") {
      return {
        status: "failed",
        message: `${step.providerDisplayName} returned an unexpected update result.`,
      };
    }
    if (result.status === "probe-failed") {
      return {
        status: "failed",
        message:
          result.message ??
          `${step.providerDisplayName} finished updating, but its readiness check failed.`,
      };
    }
    const version = result.currentVersion ?? step.toVersion;
    return {
      status: "succeeded",
      message:
        version === undefined
          ? `${step.providerDisplayName} updated.`
          : `${step.providerDisplayName} is now on ${version}.`,
    };
  } catch (error) {
    // If the paired channel timed out or dropped, re-read the observed version
    // instead of posting `update-provider-cli` again.
    const channelTimeout =
      !(error instanceof ProviderClientFailure) || error.category === "unavailable";
    if (channelTimeout) {
      try {
        const snapshot = await client.bootstrap();
        const observed = snapshot.observedStates.find(
          (item) => String(item.instanceId) === step.instanceId,
        )?.detectedVersion;
        const resolved = resolveProviderCliChannelTimeout({
          providerDisplayName: step.providerDisplayName,
          ...(step.fromVersion === undefined ? {} : { previousVersion: step.fromVersion }),
          ...(step.toVersion === undefined ? {} : { targetVersion: step.toVersion }),
          ...(observed === undefined ? {} : { observedVersion: observed }),
        });
        return {
          status: resolved.status === "observed-updated" ? "succeeded" : "failed",
          message: resolved.message,
        };
      } catch (readError) {
        if (
          step.hostKind === "remote" &&
          readError instanceof ProviderClientFailure &&
          readError.category === "unauthorized"
        ) {
          return { status: "failed", message: readError.message, retryable: false };
        }
        return {
          status: "failed",
          message: `The connection timed out while updating ${step.providerDisplayName}.`,
        };
      }
    }
    return {
      status: "failed",
      message: error.message,
      retryable: step.hostKind !== "remote" || error.category !== "unauthorized",
    };
  }
}

async function pollSshMemberUpdate(input: {
  readonly client: Pick<ShieldServersClient, "memberInstall">;
  readonly initial: MemberUpdateProgress;
  readonly alias: string;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly sleep: (ms: number) => Promise<void>;
  readonly pollMs: number;
}): Promise<{ readonly status: "succeeded" | "failed"; readonly message: string }> {
  let progress = input.initial;
  for (let attempt = 0; attempt < MAX_UPDATE_POLLS; attempt += 1) {
    if (progress.state === "updated") {
      return { status: "succeeded", message: `${input.alias} runs Octant ${input.toVersion}.` };
    }
    if (progress.state === "rolled-back") {
      const reason =
        progress.rollbackReason === undefined
          ? "the update did not apply"
          : SSH_ROLLBACK_REASONS[progress.rollbackReason];
      return {
        status: "failed",
        message: `${input.alias} rolled back to ${input.fromVersion} because ${reason}.`,
      };
    }
    if (progress.state === "failed") {
      const failedStep = progress.steps.find((item) => item.state === "failed");
      return {
        status: "failed",
        message:
          failedStep?.message ??
          `${input.alias} could not finish updating and stayed on ${input.fromVersion}.`,
      };
    }
    await input.sleep(input.pollMs);
    try {
      const next = await input.client.memberInstall({
        kind: "read-member-update",
        updateId: progress.updateId,
      });
      if (next.kind === "member-update-progress") {
        progress = next.progress;
      } else if (next.kind === "member-install-refused") {
        return { status: "failed", message: next.message };
      }
    } catch {
      // Transient read error while the server restarts; keep polling.
    }
  }
  return {
    status: "failed",
    message: `Timed out waiting for ${input.alias} to confirm Octant ${input.toVersion}.`,
  };
}

async function runSshMemberStep(input: {
  readonly step: Extract<FleetUpdateStep, { readonly phase: "remote-octant-ssh" }>;
  readonly client: Pick<ShieldServersClient, "memberInstall"> | undefined;
  readonly drain: MemberUpdateDrain;
  readonly reprepareFirst: boolean;
  readonly sleep: (ms: number) => Promise<void>;
  readonly pollMs: number;
}): Promise<{ readonly status: "succeeded" | "failed"; readonly message: string }> {
  const { step, client, drain } = input;
  if (client === undefined) {
    return { status: "failed", message: "Server update control is unavailable on this computer." };
  }
  let planId = step.planId;
  const confirm = async (id: string) =>
    client.memberInstall({
      kind: "confirm-member-update",
      planId: id as MemberUpdatePlan["planId"],
      drain,
    });

  if (input.reprepareFirst) {
    let refreshed;
    try {
      refreshed = await client.memberInstall({
        kind: "prepare-member-update",
        serverId: step.serverId as MemberUpdatePlan["serverId"],
      });
    } catch {
      return { status: "failed", message: `Octant could not prepare an update for ${step.alias}.` };
    }
    if (refreshed.kind === "member-update-plan") {
      planId = String(refreshed.plan.planId);
    } else if (refreshed.kind === "member-install-refused") {
      return { status: "failed", message: refreshed.message };
    } else {
      return {
        status: "failed",
        message: `${step.alias} is not ready to retry yet. Open the dialog again to download its build.`,
      };
    }
  }

  let confirmed;
  try {
    confirmed = await confirm(planId);
  } catch {
    return { status: "failed", message: `Octant could not start updating ${step.alias}.` };
  }

  if (confirmed.kind === "member-install-refused" && confirmed.reason === "plan-expired") {
    let refreshed;
    try {
      refreshed = await client.memberInstall({
        kind: "prepare-member-update",
        serverId: step.serverId as MemberUpdatePlan["serverId"],
      });
    } catch {
      return {
        status: "failed",
        message: `Octant could not refresh the expired update plan for ${step.alias}.`,
      };
    }
    if (
      refreshed.kind === "member-update-plan" &&
      refreshed.plan.fromVersion === step.fromVersion &&
      refreshed.plan.toVersion === step.toVersion
    ) {
      try {
        confirmed = await confirm(String(refreshed.plan.planId));
      } catch {
        return { status: "failed", message: `Octant could not start updating ${step.alias}.` };
      }
    } else if (refreshed.kind === "member-install-refused") {
      return { status: "failed", message: refreshed.message };
    } else {
      return {
        status: "failed",
        message: `The update plan for ${step.alias} changed while waiting. Close and try again.`,
      };
    }
  }

  if (confirmed.kind === "member-install-refused") {
    return { status: "failed", message: confirmed.message };
  }
  if (confirmed.kind !== "member-update-progress") {
    return { status: "failed", message: `Octant could not start updating ${step.alias}.` };
  }
  return pollSshMemberUpdate({
    client,
    initial: confirmed.progress,
    alias: step.alias,
    fromVersion: step.fromVersion,
    toVersion: step.toVersion,
    sleep: input.sleep,
    pollMs: input.pollMs,
  });
}

function remoteHostSnapshot(
  lifecycle: FleetUpdateSources["hostFederationLifecycle"],
  hostId: string,
) {
  return lifecycle?.list().find((item) => String(item.hostId) === hostId);
}

async function runHostControlUpdateStep(input: {
  readonly step: Extract<FleetUpdateStep, { readonly phase: "remote-octant-host-control" }>;
  readonly inventory: FleetUpdateInventorySnapshot;
  readonly hostFederationLifecycle: FleetUpdateSources["hostFederationLifecycle"];
  readonly drain: MemberUpdateDrain;
  readonly reprepareFirst: boolean;
  readonly sleep: (ms: number) => Promise<void>;
  readonly pollMs: number;
}): Promise<{
  readonly status: "succeeded" | "failed" | "waiting-for-work";
  readonly message: string;
}> {
  const { step, inventory, drain } = input;
  const client = inventory.remoteHostControlClients.get(step.hostId);
  if (client === undefined) {
    return {
      status: "failed",
      message: `Cannot reach ${step.hostDisplayName} to start the update.`,
    };
  }

  const host = inventory.hosts.find((item) => item.hostId === step.hostId);
  const original = host?.octant;
  const recovering = host?.connectionState === "incompatible";
  const current = remoteHostSnapshot(input.hostFederationLifecycle, step.hostId);
  if (
    current?.state === "unauthorized" ||
    current?.through === "hub" ||
    (!recovering && current?.state === "incompatible")
  ) {
    return {
      status: "failed",
      message: current.reason ?? "Check this computer’s connection and access before updating.",
    };
  }
  const reviewedRing =
    original?.kind === "standalone-headless" || original?.kind === "remote-desktop"
      ? original.ring
      : undefined;
  const paired = "current" in client ? client : undefined;
  const servingHost = step.hostId === String(LOCAL_HOST_ID);
  if (paired !== undefined || servingHost) {
    if (paired !== undefined && !(await paired.authorized()))
      return {
        status: "failed",
        message: paired.current()
          ? "Check this computer’s connection and Full access before updating."
          : "The paired session changed.",
      };
    try {
      const serving = servingHost ? await client.inspect?.({ forConfirmation: true }) : undefined;
      const capabilities = paired ? await paired.capabilities() : serving?.capabilities;
      if (
        capabilities === undefined ||
        serving?.policy.mode === "pinned" ||
        serving?.policy.pinnedVersion !== undefined
      )
        return {
          status: "failed",
          message: "The available update changed. Check for updates again to review it.",
        };
      const compatibility = classifyAuthenticatedHostUpdate(capabilities, recovering);
      if (
        compatibility.kind !== "compatible" &&
        compatibility.kind !== "work-incompatible-management-supported"
      )
        return { status: "failed", message: compatibility.message };
      if (
        (paired !== undefined && !paired.current()) ||
        !capabilities.canCheck ||
        !capabilities.canSelfUpdate ||
        recovering !== (compatibility.kind === "work-incompatible-management-supported")
      )
        return {
          status: "failed",
          message: "This computer’s update support changed. Check for updates again.",
        };
    } catch {
      return {
        status: "failed",
        message: "Octant could not verify update support on this computer.",
      };
    }
  }
  const requestId = (input.reprepareFirst ? newRequestId() : step.requestId) as AggregateId;
  // A paired host must apply its current channel and pin on retry. Sending
  // the reviewed ring would turn that check into an explicit channel choice.
  const selector = servingHost && reviewedRing !== undefined ? { ring: reviewedRing } : {};
  if (input.reprepareFirst || servingHost || paired !== undefined) {
    // The serving process may have restarted since review. A start with an
    // unknown request could otherwise select a different cached build.
    let prepared: HostUpdateStatus;
    try {
      prepared = input.reprepareFirst
        ? await client.update({
            action: "prepare",
            requestId,
            expectedCurrentVersion: step.fromVersion,
            ...selector,
          })
        : await client.update({ action: "status", requestId });
      for (
        let attempt = 0;
        attempt < MAX_DOWNLOAD_POLLS && prepared.state === "preparing";
        attempt += 1
      ) {
        await input.sleep(input.pollMs);
        prepared = await client.update({ action: "status", requestId });
      }
    } catch (error) {
      if (
        error instanceof HostUpdateClientError &&
        (error.statusCode === 404 || error.statusCode === 405)
      ) {
        return { status: "failed", message: MANUAL_HOST_UPDATE_MESSAGE };
      }
      return {
        status: "failed",
        message: `Octant could not prepare an update on ${step.hostDisplayName}.`,
      };
    }
    if (prepared.state === "up-to-date") {
      if (recovering) {
        const snapshot = remoteHostSnapshot(input.hostFederationLifecycle, step.hostId);
        if (
          snapshot?.state !== "ready" ||
          snapshot.serverBuildVersion !== step.toVersion ||
          !paired?.verified()
        )
          return {
            status: "failed",
            message: "Octant could not confirm the expected version on the paired computer.",
          };
      }
      return {
        status: "succeeded",
        message: `${step.hostDisplayName} is already up to date.`,
      };
    }
    if (
      prepared.state === "idle" ||
      (prepared.state === "update-available" &&
        (prepared.toVersion !== step.toVersion ||
          prepared.fromVersion !== step.fromVersion ||
          (prepared.requestId !== undefined && String(prepared.requestId) !== String(requestId)) ||
          (reviewedRing !== undefined && prepared.ring !== reviewedRing)))
    ) {
      return {
        status: "failed",
        message: "The available version changed. Check for updates again to review it.",
      };
    }
    if (prepared.state !== "update-available") {
      return {
        status: "failed",
        message:
          prepared.message ?? `Octant could not prepare an update on ${step.hostDisplayName}.`,
      };
    }
  }

  if (paired !== undefined && !paired.current()) {
    return { status: "failed", message: "The paired session changed. Check for updates again." };
  }
  let status: HostUpdateStatus;
  try {
    status = await client.update({
      action: "start",
      requestId,
      expectedCurrentVersion: step.fromVersion,
      ...selector,
      drain,
    });
  } catch (error) {
    if (
      error instanceof HostUpdateClientError &&
      (error.statusCode === 404 || error.statusCode === 405)
    ) {
      return { status: "failed", message: MANUAL_HOST_UPDATE_MESSAGE };
    }
    return {
      status: "failed",
      message: `Octant could not start updating ${step.hostDisplayName}.`,
    };
  }

  let sawInstalling = false;
  let sawRestart = false;
  let renewedAfterRestart = false;
  for (let attempt = 0; attempt < MAX_UPDATE_POLLS; attempt += 1) {
    const snapshot = remoteHostSnapshot(input.hostFederationLifecycle, step.hostId);
    if (status.state === "waiting-for-work") {
      return {
        status: "waiting-for-work",
        message:
          status.message ??
          `${step.hostDisplayName} is waiting for running work to finish before relaunching.`,
      };
    }
    if (
      status.state === "rolled-back" ||
      status.state === "recovery-required" ||
      status.state === "refused" ||
      status.state === "failed"
    ) {
      return {
        status: "failed",
        message:
          status.message ??
          `${step.hostDisplayName} could not finish updating and stayed on ${step.fromVersion}.`,
      };
    }
    if (
      snapshot?.state === "unauthorized" ||
      snapshot?.through === "hub" ||
      (snapshot?.state === "ready" && paired !== undefined && !paired.verified())
    ) {
      return {
        status: "failed",
        message: "Octant could not verify this computer and your access after the restart.",
      };
    }

    // The old host stays incompatible until it restarts. Its original hello
    // cannot confirm or disprove recovery, even if the update reports success.
    const finished =
      status.state === "updated" ||
      (status.state === "idle" && status.fromVersion === step.toVersion);
    if (snapshot?.state !== "ready" && snapshot?.state !== "incompatible") sawRestart = true;
    const replacement =
      sawRestart ||
      (snapshot?.serverBuildVersion !== undefined &&
        snapshot.serverBuildVersion !== step.fromVersion);
    if (snapshot?.state === "incompatible" && (!recovering || replacement)) {
      return { status: "failed", message: snapshot.reason ?? INCOMPATIBLE_PROTOCOL_MESSAGE };
    }
    if (status.state === "installing") sawInstalling = true;
    if (
      recovering &&
      replacement &&
      finished &&
      snapshot?.state === "ready" &&
      snapshot.serverBuildVersion !== undefined &&
      snapshot.serverBuildVersion !== step.toVersion
    ) {
      return {
        status: "failed",
        message: `${step.hostDisplayName} reconnected on Octant ${snapshot.serverBuildVersion}. Expected ${step.toVersion}.`,
      };
    }
    if (recovering && servingHost && finished) {
      const fresh = await client.inspect?.().catch(() => undefined);
      if (fresh?.runningVersion === step.toVersion) {
        if (classifyAuthenticatedHostUpdate(fresh.capabilities).kind !== "compatible")
          return { status: "failed", message: INCOMPATIBLE_PROTOCOL_MESSAGE };
        return {
          status: "succeeded",
          message: `${step.hostDisplayName} runs Octant ${step.toVersion}.`,
        };
      }
    }
    const confirmed = snapshot?.state === "ready" && snapshot.serverBuildVersion === step.toVersion;
    if ((finished && !recovering) || ((finished || sawInstalling) && confirmed)) {
      if (recovering) {
        // A ready session also carried the original work mismatch. Recheck the
        // advertised work protocol on the verified replacement before claiming success.
        const capabilities = await paired?.replacementCapabilities().catch(() => undefined);
        const latest = remoteHostSnapshot(input.hostFederationLifecycle, step.hostId);
        if (
          !paired?.verified() ||
          latest?.state !== "ready" ||
          latest.through === "hub" ||
          latest.serverBuildVersion !== step.toVersion ||
          capabilities === undefined
        )
          return {
            status: "failed",
            message: "Octant could not verify this computer after the restart.",
          };
        if (classifyAuthenticatedHostUpdate(capabilities).kind !== "compatible")
          return { status: "failed", message: INCOMPATIBLE_PROTOCOL_MESSAGE };
      }
      return {
        status: "succeeded",
        message: `${step.hostDisplayName} runs Octant ${confirmed ? step.toVersion : (status.toVersion ?? step.toVersion)}.`,
      };
    }
    await input.sleep(input.pollMs);
    try {
      status = await client.update({ action: "status", requestId });
    } catch (error) {
      // A restart invalidates the old short-lived session. Reauthenticate
      // once for a status read, never replay the update or retry a revocation.
      if (
        error instanceof HostUpdateClientError &&
        error.statusCode === 401 &&
        paired !== undefined &&
        !renewedAfterRestart &&
        remoteHostSnapshot(input.hostFederationLifecycle, step.hostId)?.state !== "unauthorized"
      ) {
        renewedAfterRestart = true;
        paired.reconnectAfterRestart();
        continue;
      }
      if (
        error instanceof HostUpdateClientError &&
        (error.statusCode === 401 || error.statusCode === 403)
      ) {
        return {
          status: "failed",
          message: "This device no longer has permission to check the update.",
        };
      }
      // A restart can interrupt status. Check the next signed hello for this host.
    }
  }
  return {
    status: "failed",
    message: `Timed out waiting for ${step.hostDisplayName} to confirm Octant ${step.toVersion}.`,
  };
}

async function waitForStagedLocalAppUpdate(
  localApp: FleetUpdateLocalAppSource,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  if (localApp.downloadAppUpdate === undefined) {
    return { ok: false, message: "Octant could not download the app update." };
  }
  // Subscribe before kicking off the native download so a fast transition from
  // "downloading" to "ready" or "failed" cannot land in the gap between calls.
  let observedAfterStart: AppUpdateState | undefined;
  let sawDownloading = false;
  let resolveWait: ((state: AppUpdateState) => void) | undefined;
  let downloadStarted = false;
  const unsubscribe = localApp.subscribeAppUpdateState?.((next) => {
    if (!downloadStarted) return;
    if (next.status === "downloading") {
      sawDownloading = true;
      return;
    }
    if (
      sawDownloading ||
      next.status === "ready" ||
      next.status === "failed" ||
      next.status === "refused"
    ) {
      observedAfterStart = next;
      resolveWait?.(next);
    }
  });

  try {
    downloadStarted = true;
    const downloaded = await localApp.downloadAppUpdate();
    if (downloaded.status === "ready") {
      return { ok: true };
    }
    if (downloaded.status !== "downloading") {
      return {
        ok: false,
        message: downloaded.message ?? "Octant could not stage the app update.",
      };
    }
    sawDownloading = true;
    if (observedAfterStart !== undefined) {
      if (observedAfterStart.status === "ready") {
        return { ok: true };
      }
      return {
        ok: false,
        message: observedAfterStart.message ?? "Octant could not stage the app update.",
      };
    }
    if (unsubscribe === undefined) {
      return {
        ok: false,
        message: downloaded.message ?? "Octant could not stage the app update.",
      };
    }
    const timeoutMs = localApp.localDownloadTimeoutMs ?? DEFAULT_LOCAL_DOWNLOAD_TIMEOUT_MS;
    const settled = await new Promise<AppUpdateState | "timed-out">((resolve) => {
      const timer = setTimeout(() => {
        resolveWait = undefined;
        resolve("timed-out");
      }, timeoutMs);
      resolveWait = (next) => {
        clearTimeout(timer);
        resolveWait = undefined;
        resolve(next);
      };
    });
    if (settled === "timed-out") {
      return {
        ok: false,
        message: "The app update did not finish staging in time. Try again.",
      };
    }
    if (settled.status === "ready") {
      return { ok: true };
    }
    return {
      ok: false,
      message: settled.message ?? "Octant could not stage the app update.",
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Octant could not download the app update.",
    };
  } finally {
    resolveWait = undefined;
    unsubscribe?.();
  }
}

async function runLocalAppStep(input: {
  readonly step: Extract<FleetUpdateStep, { readonly phase: "local-app" }>;
  readonly localApp: FleetUpdateLocalAppSource;
}): Promise<{
  readonly status: "succeeded" | "failed" | "waiting-for-work";
  readonly message: string;
}> {
  const { step, localApp } = input;
  if (localApp.installAppUpdate === undefined) {
    return {
      status: "failed",
      message: "This copy of Octant does not update itself.",
    };
  }
  if (!step.readyToInstall) {
    const staged = await waitForStagedLocalAppUpdate(localApp);
    if (!staged.ok) {
      return { status: "failed", message: staged.message };
    }
  }
  try {
    const outcome = await localApp.installAppUpdate();
    switch (outcome.kind) {
      case "wait":
        return {
          status: "waiting-for-work",
          message:
            outcome.activeAgentCount > 0
              ? `Octant will not relaunch while ${outcome.activeAgentCount} ${outcome.activeAgentCount === 1 ? "agent is" : "agents are"} still working. Let the work finish or checkpoint it, then relaunch.`
              : "Octant could not check what is running, so it did not relaunch. Try again in a moment.",
        };
      case "installing":
        return {
          status: "succeeded",
          message:
            step.toVersion === undefined
              ? "Relaunching this app…"
              : `Relaunching this app to ${step.toVersion}…`,
        };
      case "not-ready":
        return {
          status: "failed",
          message: "The app update is not ready to install. Try again to stage and relaunch.",
        };
    }
  } catch (error) {
    return {
      status: "failed",
      message: error instanceof Error ? error.message : "Octant could not install the app update.",
    };
  }
}

export interface RunFleetUpdateInput {
  readonly plan: FleetUpdatePlan;
  readonly inventory: FleetUpdateInventorySnapshot;
  readonly sources: FleetUpdateSources;
  readonly drain: MemberUpdateDrain;
  readonly onStepStatesChange: (states: ReadonlyArray<FleetUpdateStepState>) => void;
}

function remoteUpdateResult(
  step: Extract<
    FleetUpdateStep,
    { readonly phase: "remote-octant-ssh" | "remote-octant-host-control" }
  >,
  inventory: FleetUpdateInventorySnapshot,
  outcome: Awaited<ReturnType<typeof runHostControlUpdateStep>>,
) {
  const client = inventory.remoteHostControlClients.get(step.hostId);
  if (
    step.phase === "remote-octant-host-control" &&
    outcome.status !== "succeeded" &&
    client !== undefined &&
    "current" in client &&
    !client.current()
  ) {
    return {
      status: outcome.status,
      message: `${outcome.message} Close and reopen Update all computers to check again.`,
      retryable: false,
    };
  }
  return { ...outcome, retryable: outcome.status !== "succeeded" };
}

/**
 * Execute the fleet update plan in strict phase order:
 * 1. Provider CLIs (per host, isolated so one host failing never stops another)
 * 2. Remote Octant servers over SSH (isolated per server)
 * 3. This local app last (held if a remote server failed so the person can
 *    review and retry instead of losing the dialog to an immediate relaunch)
 */
export async function runFleetUpdatePlan(
  input: RunFleetUpdateInput,
): Promise<ReadonlyArray<FleetUpdateStepState>> {
  const pollMs = input.sources.pollMs ?? DEFAULT_POLL_MS;
  const sleep = input.sources.sleep ?? ((ms: number) => defaultSleep(ms));
  const states: FleetUpdateStepState[] = input.plan.steps.map((step) => ({
    step,
    status: "waiting",
  }));
  const emit = () => input.onStepStatesChange([...states]);
  const updateState = (
    stepId: string,
    patch: Partial<Omit<FleetUpdateStepState, "step">>,
  ): void => {
    const index = states.findIndex((item) => item.step.stepId === stepId);
    if (index === -1) return;
    const current = states[index];
    if (current === undefined) return;
    states[index] = { ...current, ...patch };
    emit();
  };

  emit();

  // Phase 1: provider CLIs — hosts run concurrently; instances on one host run
  // sequentially so two instances sharing a binary never collide.
  const providerSteps = input.plan.steps.filter(
    (step): step is Extract<FleetUpdateStep, { readonly phase: "provider-cli" }> =>
      step.phase === "provider-cli",
  );
  const providersByHost = new Map<
    string,
    Array<Extract<FleetUpdateStep, { readonly phase: "provider-cli" }>>
  >();
  for (const step of providerSteps) {
    const list = providersByHost.get(step.hostId) ?? [];
    list.push(step);
    providersByHost.set(step.hostId, list);
  }
  await Promise.allSettled(
    Array.from(providersByHost.entries()).map(async ([hostId, hostSteps]) => {
      for (const step of hostSteps) {
        updateState(step.stepId, { status: "running" });
        const client =
          step.hostKind === "local"
            ? input.sources.localProviderClient
            : input.inventory.remoteProviderClients.get(hostId);
        let outcome: Awaited<ReturnType<typeof runProviderCliStep>>;
        try {
          outcome = await runProviderCliStep({ step, client });
        } catch (error) {
          outcome = {
            status: "failed",
            message:
              error instanceof Error
                ? error.message
                : `Octant could not update ${step.providerDisplayName} on ${step.hostDisplayName}.`,
          };
        }
        updateState(step.stepId, {
          status: outcome.status,
          message: outcome.message,
          retryable: outcome.retryable ?? outcome.status === "failed",
        });
      }
    }),
  );

  // Phase 2: remote Octant updates (over-SSH headless servers, standalone
  // headless hosts, and remote desktop apps) — run concurrently per computer so
  // one computer failing or rolling back never stops another.
  const remoteOctantSteps = input.plan.steps.filter(
    (
      step,
    ): step is Extract<
      FleetUpdateStep,
      { readonly phase: "remote-octant-ssh" | "remote-octant-host-control" }
    > => step.phase === "remote-octant-ssh" || step.phase === "remote-octant-host-control",
  );
  let anyRemoteServerFailed = false;
  await Promise.allSettled(
    remoteOctantSteps.map(async (step) => {
      updateState(step.stepId, { status: "running" });
      let outcome: {
        readonly status: "succeeded" | "failed" | "waiting-for-work";
        readonly message: string;
      };
      try {
        outcome =
          step.phase === "remote-octant-ssh"
            ? await runSshMemberStep({
                step,
                client: input.sources.shieldServersClient,
                drain: input.drain,
                reprepareFirst: false,
                sleep,
                pollMs,
              })
            : await runHostControlUpdateStep({
                step,
                inventory: input.inventory,
                hostFederationLifecycle: input.sources.hostFederationLifecycle,
                drain: input.drain,
                reprepareFirst: false,
                sleep,
                pollMs,
              });
      } catch (error) {
        outcome = {
          status: "failed",
          message:
            error instanceof Error
              ? error.message
              : `Octant could not finish updating ${step.hostDisplayName}.`,
        };
      }
      if (outcome.status !== "succeeded") anyRemoteServerFailed = true;
      updateState(step.stepId, remoteUpdateResult(step, input.inventory, outcome));
    }),
  );

  // Phase 3: local app last.
  const localStep = input.plan.steps.find(
    (step): step is Extract<FleetUpdateStep, { readonly phase: "local-app" }> =>
      step.phase === "local-app",
  );
  if (localStep !== undefined) {
    if (anyRemoteServerFailed) {
      updateState(localStep.stepId, {
        status: "held",
        message:
          "Held while a remote server update failed. Retry the failed server or relaunch this app.",
        retryable: true,
      });
    } else {
      updateState(localStep.stepId, { status: "running" });
      const outcome = await runLocalAppStep({
        step: localStep,
        localApp: input.sources.localApp,
      });
      updateState(localStep.stepId, {
        status: outcome.status,
        message: outcome.message,
        retryable: outcome.status !== "succeeded",
      });
    }
  }

  return [...states];
}

/** Retry a single failed or held step without re-running steps that already succeeded. */
export async function retryFleetUpdateStep(input: {
  readonly step: FleetUpdateStep;
  readonly inventory: FleetUpdateInventorySnapshot;
  readonly sources: FleetUpdateSources;
  readonly drain: MemberUpdateDrain;
}): Promise<Omit<FleetUpdateStepState, "step">> {
  const pollMs = input.sources.pollMs ?? DEFAULT_POLL_MS;
  const sleep = input.sources.sleep ?? ((ms: number) => defaultSleep(ms));
  if (input.step.phase === "provider-cli") {
    const client =
      input.step.hostKind === "local"
        ? input.sources.localProviderClient
        : input.inventory.remoteProviderClients.get(input.step.hostId);
    const outcome = await runProviderCliStep({ step: input.step, client });
    return {
      status: outcome.status,
      message: outcome.message,
      retryable: outcome.retryable ?? outcome.status === "failed",
    };
  }
  if (input.step.phase === "remote-octant-ssh") {
    const outcome = await runSshMemberStep({
      step: input.step,
      client: input.sources.shieldServersClient,
      drain: input.drain,
      reprepareFirst: true,
      sleep,
      pollMs,
    });
    return {
      status: outcome.status,
      message: outcome.message,
      retryable: outcome.status === "failed",
    };
  }
  if (input.step.phase === "remote-octant-host-control") {
    const outcome = await runHostControlUpdateStep({
      inventory: input.inventory,
      step: input.step,
      hostFederationLifecycle: input.sources.hostFederationLifecycle,
      drain: input.drain,
      reprepareFirst: true,
      sleep,
      pollMs,
    });
    return remoteUpdateResult(input.step, input.inventory, outcome);
  }
  const outcome = await runLocalAppStep({
    step: input.step,
    localApp: input.sources.localApp,
  });
  return {
    status: outcome.status,
    message: outcome.message,
    retryable: outcome.status !== "succeeded",
  };
}
