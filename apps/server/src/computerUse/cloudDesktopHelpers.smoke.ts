import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  decodeDesktopLeaseId,
  decodeDesktopRecipe,
  type DesktopCredentialRef,
  type DesktopHostTag,
  type DesktopLeaseId,
  type DesktopPlacementId,
  type DesktopProviderId,
  type DesktopRecipe,
  type EventActor,
} from "@octant/contracts";
import { desktopLeaseHoldsDesktop, desktopLeaseSpendEstimate } from "@octant/domain";
import type {
  DesktopDaemonPort,
  DesktopHttpsPort,
  DesktopProvider,
} from "@octant/plugin-host/ports/desktop-provider";
import type { DesktopLeaseProjection } from "./desktopLeaseProjection";
import type {
  DesktopLeaseCaller,
  DesktopLeaseReconciliation,
  DesktopLeaseService,
} from "./desktopLeaseService";
import {
  createE2bDesktopProvider,
  E2B_DESKTOP_HOSTS,
  E2B_DESKTOP_PROVIDER_ID,
} from "../plugins/e2bDesktop/e2bDesktopProvider";
import {
  BOAT_DESKTOP_HOSTS,
  BOAT_DESKTOP_PROVIDER_ID,
  createBoatDesktopProvider,
} from "../plugins/boatDesktop/boatDesktopProvider";
import {
  createCuaDesktopProvider,
  CUA_CLOUD_PLACEMENTS,
  CUA_DESKTOP_PROVIDER_ID,
  CUA_OTHER_MACHINE_PLACEMENT,
  CUA_THIS_MACHINE_PLACEMENT,
} from "../plugins/cuaDesktop/cuaDesktopProvider";

export type CloudSmokeTarget =
  | {
      readonly reach: "https";
      readonly id: DesktopProviderId;
      readonly hosts: ReadonlyArray<string>;
      readonly billed: true;
      readonly defaultHourlyCostUsdCents: number;
      readonly defaultMonthlyCapUsdCents: number;
      readonly billedIfHostStopsMinutes?: undefined;
      readonly create: (https: DesktopHttpsPort) => DesktopProvider;
    }
  | {
      readonly reach: "daemon";
      readonly id: DesktopProviderId;
      readonly placementId: DesktopPlacementId;
      readonly billed: boolean;
      readonly defaultHourlyCostUsdCents?: number;
      readonly defaultMonthlyCapUsdCents?: number;
      readonly billedIfHostStopsMinutes?: number;
      readonly create: (daemon: DesktopDaemonPort) => DesktopProvider;
    };

const cuaCloudTarget = (placementId: string): CloudSmokeTarget => {
  const cloud = CUA_CLOUD_PLACEMENTS.find((entry) => String(entry.id) === placementId);
  if (cloud === undefined) {
    throw new Error(`Unknown Cua cloud placement: ${placementId}`);
  }
  const defaultHourlyCostUsdCents = 100;
  const estimate = desktopLeaseSpendEstimate({
    hourlyCostUsdCents: defaultHourlyCostUsdCents,
    maximumLeaseMinutes: 40,
    billedIfHostStopsMinutes: cloud.stopsMinutes,
  });
  return {
    reach: "daemon",
    id: CUA_DESKTOP_PROVIDER_ID,
    placementId: cloud.id,
    billed: true,
    defaultHourlyCostUsdCents,
    defaultMonthlyCapUsdCents: Math.max(2_000, estimate + 500),
    billedIfHostStopsMinutes: cloud.stopsMinutes,
    create: (daemon) => createCuaDesktopProvider(daemon),
  };
};

export const CLOUD_DESKTOP_SMOKE_TARGETS: Readonly<Record<string, CloudSmokeTarget>> = {
  e2b: {
    reach: "https",
    id: E2B_DESKTOP_PROVIDER_ID,
    hosts: E2B_DESKTOP_HOSTS,
    billed: true,
    defaultHourlyCostUsdCents: 50,
    defaultMonthlyCapUsdCents: 500,
    create: (https) => createE2bDesktopProvider(https),
  },
  boat: {
    reach: "https",
    id: BOAT_DESKTOP_PROVIDER_ID,
    hosts: BOAT_DESKTOP_HOSTS,
    billed: true,
    defaultHourlyCostUsdCents: 4,
    defaultMonthlyCapUsdCents: 500,
    create: (https) => createBoatDesktopProvider(https),
  },
  cua: {
    reach: "daemon",
    id: CUA_DESKTOP_PROVIDER_ID,
    placementId: CUA_THIS_MACHINE_PLACEMENT,
    billed: false,
    create: (daemon) => createCuaDesktopProvider(daemon),
  },
  "cua-other-machine": {
    reach: "daemon",
    id: CUA_DESKTOP_PROVIDER_ID,
    placementId: CUA_OTHER_MACHINE_PLACEMENT,
    billed: false,
    create: (daemon) => createCuaDesktopProvider(daemon),
  },
  "cua-aws": cuaCloudTarget("aws"),
  "cua-gcp": cuaCloudTarget("gcp"),
  "cua-modal": cuaCloudTarget("modal"),
};

export function resolveSmokeTarget(name: string): CloudSmokeTarget | undefined {
  return CLOUD_DESKTOP_SMOKE_TARGETS[name];
}

export function parsePositiveCentsEnv(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const parsed = Number(raw.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1) return undefined;
  return parsed;
}

export function buildSmokeRecipe(input: {
  readonly target: CloudSmokeTarget;
  readonly credentialRef: DesktopCredentialRef;
  readonly machine?: { readonly machineId: string; readonly displayName: string } | undefined;
  /** Pass `null` to omit the hourly rate deliberately (e.g. verifying spend-unestimated). */
  readonly hourlyCostUsdCents?: number | null | undefined;
}): DesktopRecipe {
  const hourlyCostUsdCents =
    input.hourlyCostUsdCents === null
      ? undefined
      : (input.hourlyCostUsdCents ??
        (input.target.billed ? input.target.defaultHourlyCostUsdCents : undefined));
  return decodeDesktopRecipe({
    providerId: String(input.target.id),
    ...(input.target.reach === "https"
      ? { credentialRef: String(input.credentialRef) }
      : { placementId: String(input.target.placementId) }),
    ...(input.machine === undefined ? {} : { machine: input.machine }),
    screen: { width: 1024, height: 768 },
    network: "none",
    leaseMinutes: 10,
    maximumLeaseMinutes: 40,
    idleMinutes: 15,
    ...(hourlyCostUsdCents === undefined ? {} : { hourlyCostUsdCents }),
  });
}

export function prepareSmokeSpendCap(input: {
  readonly service: Pick<DesktopLeaseService, "setSpendCap">;
  readonly actor: EventActor;
  readonly target: CloudSmokeTarget;
  readonly monthlyCapUsdCents?: number | undefined;
}) {
  if (!input.target.billed && input.monthlyCapUsdCents === undefined) return undefined;
  const monthlyCapUsdCents = input.monthlyCapUsdCents ?? input.target.defaultMonthlyCapUsdCents;
  if (monthlyCapUsdCents === undefined) return undefined;
  return input.service.setSpendCap({
    actor: input.actor,
    monthlyCapUsdCents,
  });
}

export function buildSmokeAcquireInput(input: {
  readonly caller: DesktopLeaseCaller;
  readonly target: CloudSmokeTarget;
  readonly recipe: DesktopRecipe;
}): Parameters<DesktopLeaseService["acquire"]>[0] {
  const confirmedEstimateUsdCents =
    input.target.billed && input.recipe.hourlyCostUsdCents !== undefined
      ? desktopLeaseSpendEstimate({
          hourlyCostUsdCents: input.recipe.hourlyCostUsdCents,
          maximumLeaseMinutes: input.recipe.maximumLeaseMinutes,
          billedIfHostStopsMinutes: input.target.billedIfHostStopsMinutes,
        })
      : undefined;
  return {
    ...input.caller,
    confirmedProvider: input.target.id,
    ...(input.target.reach === "daemon" ? { confirmedPlacement: input.target.placementId } : {}),
    ...(input.recipe.machine === undefined
      ? {}
      : { confirmedMachine: input.recipe.machine.machineId }),
    ...(confirmedEstimateUsdCents === undefined ? {} : { confirmedEstimateUsdCents }),
  };
}

export interface SmokeKillMarker {
  readonly runId: string;
  readonly providerName: string;
  readonly providerId: string;
  readonly hostTag: string;
  readonly leaseId: string;
  readonly resource: string;
  readonly createdAt: string;
}

export function smokeKillMarkerPath(stateDirectory: string): string {
  return join(stateDirectory, "kill-marker.json");
}

function readSmokeKillMarker(path: string): SmokeKillMarker | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const candidate = parsed as Record<string, unknown>;
    if (
      typeof candidate.runId !== "string" ||
      typeof candidate.providerName !== "string" ||
      typeof candidate.providerId !== "string" ||
      typeof candidate.hostTag !== "string" ||
      typeof candidate.leaseId !== "string" ||
      typeof candidate.resource !== "string" ||
      typeof candidate.createdAt !== "string"
    ) {
      return undefined;
    }
    return {
      runId: candidate.runId,
      providerName: candidate.providerName,
      providerId: candidate.providerId,
      hostTag: candidate.hostTag,
      leaseId: candidate.leaseId,
      resource: candidate.resource,
      createdAt: candidate.createdAt,
    };
  } catch {
    return undefined;
  }
}

export type RecordSmokeKillMarkerResult =
  | { readonly status: "recorded"; readonly marker: SmokeKillMarker }
  | {
      readonly status: "failed";
      readonly reason: "listing-failed" | "resource-not-listed";
      readonly message: string;
    };

/**
 * Confirms the provider actually lists the created desktop before the kill
 * phase terminates this host, and records the run, lease, and resource so
 * `restart` must account for that specific desktop rather than passing on an
 * empty account.
 */
export async function recordSmokeKillMarker(input: {
  readonly stateDirectory: string;
  readonly providerName: string;
  readonly target: CloudSmokeTarget;
  readonly hostTag: DesktopHostTag;
  readonly account: DesktopCredentialRef | undefined;
  readonly leaseId: DesktopLeaseId;
  readonly driver: Pick<DesktopProvider, "listOwned">;
}): Promise<RecordSmokeKillMarkerResult> {
  const listed = await input.driver.listOwned(input.hostTag, input.account);
  if (listed.status !== "listed") {
    return {
      status: "failed",
      reason: "listing-failed",
      message: `The provider could not list desktops for this host before kill: ${JSON.stringify(listed)}`,
    };
  }
  const owned = listed.resources.find(
    (entry) =>
      String(entry.hostTag) === String(input.hostTag) &&
      String(entry.handle.leaseId) === String(input.leaseId),
  );
  if (owned === undefined) {
    return {
      status: "failed",
      reason: "resource-not-listed",
      message: `The provider did not list lease ${String(input.leaseId)} under host tag ${String(input.hostTag)}.`,
    };
  }
  const marker: SmokeKillMarker = {
    runId: randomUUID(),
    providerName: input.providerName,
    providerId: String(input.target.id),
    hostTag: String(input.hostTag),
    leaseId: String(input.leaseId),
    resource: owned.handle.resource,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(smokeKillMarkerPath(input.stateDirectory), JSON.stringify(marker, null, 2), {
    mode: 0o600,
  });
  return { status: "recorded", marker };
}

export type SmokeRestartVerification =
  | {
      readonly status: "passed";
      readonly leaseId: string;
      readonly resource: string;
      readonly reconciled: DesktopLeaseReconciliation;
    }
  | {
      readonly status: "failed";
      readonly reason:
        | "missing-kill-marker"
        | "lease-not-unreleased"
        | "lease-not-released"
        | "listing-failed"
        | "desktops-remain";
      readonly message: string;
      readonly reconciled?: DesktopLeaseReconciliation;
    };

/**
 * Verifies restart recovery after a real `kill` phase: requires the recorded
 * kill marker, confirms the lease was unreleased before reconciliation, runs
 * `service.start()`, confirms the journal transitioned that exact lease to
 * `released` (`host-restart`), and confirms the provider lists zero remaining
 * desktops for this host. Clears the marker only on pass.
 */
export async function verifySmokeRestartRecovery(input: {
  readonly stateDirectory: string;
  readonly providerName: string;
  readonly target: CloudSmokeTarget;
  readonly hostTag: DesktopHostTag;
  readonly account: DesktopCredentialRef | undefined;
  readonly driver: Pick<DesktopProvider, "listOwned">;
  readonly projection: Pick<DesktopLeaseProjection, "get">;
  readonly service: Pick<DesktopLeaseService, "start">;
}): Promise<SmokeRestartVerification> {
  const markerPath = smokeKillMarkerPath(input.stateDirectory);
  const marker = readSmokeKillMarker(markerPath);
  if (
    marker === undefined ||
    marker.providerName !== input.providerName ||
    marker.providerId !== String(input.target.id) ||
    marker.hostTag !== String(input.hostTag)
  ) {
    return {
      status: "failed",
      reason: "missing-kill-marker",
      message:
        "No matching kill marker found in the smoke state directory. Run the `kill` phase before `restart`.",
    };
  }
  const leaseId = decodeDesktopLeaseId(marker.leaseId);
  const before = input.projection.get(leaseId);
  if (before === undefined || !desktopLeaseHoldsDesktop(before.lease.state)) {
    return {
      status: "failed",
      reason: "lease-not-unreleased",
      message: `Lease ${marker.leaseId} is not unreleased in the journal before restart (state: ${before?.lease.state ?? "missing"}).`,
    };
  }
  const reconciled = await input.service.start();
  const after = input.projection.get(leaseId);
  if (
    after === undefined ||
    after.lease.state !== "released" ||
    after.lease.endReason !== "host-restart" ||
    reconciled.stillRunning !== 0
  ) {
    return {
      status: "failed",
      reason: "lease-not-released",
      message: `Restart did not release lease ${marker.leaseId} cleanly (state: ${after?.lease.state ?? "missing"}, endReason: ${after?.lease.endReason ?? "none"}, stillRunning: ${reconciled.stillRunning}).`,
      reconciled,
    };
  }
  const listed = await input.driver.listOwned(input.hostTag, input.account);
  if (listed.status !== "listed") {
    return {
      status: "failed",
      reason: "listing-failed",
      message: `The provider could not list desktops for this host after restart: ${JSON.stringify(listed)}`,
      reconciled,
    };
  }
  const owned = listed.resources.filter((entry) => String(entry.hostTag) === String(input.hostTag));
  if (owned.length > 0) {
    return {
      status: "failed",
      reason: "desktops-remain",
      message: `${owned.length} desktop(s) of host ${String(input.hostTag)} still remain after restart.`,
      reconciled,
    };
  }
  rmSync(markerPath, { force: true });
  return {
    status: "passed",
    leaseId: marker.leaseId,
    resource: marker.resource,
    reconciled,
  };
}
