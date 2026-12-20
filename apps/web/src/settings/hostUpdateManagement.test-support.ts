import type { HostUpdateManagementSnapshot } from "@octant/contracts/host-update";

const NOW = "2026-12-18T12:00:00.000Z";

export function makeSnapshot(
  overrides: Partial<HostUpdateManagementSnapshot> = {},
): HostUpdateManagementSnapshot {
  return {
    capabilities: {
      managementApiVersion: 1,
      minManagementApiVersion: 1,
      wireVersion: "1",
      minWireVersion: "1",
      maxWireVersion: "1",
      hostKind: "headless",
      owner: "self-managed",
      origin: "installer-script",
      canCheck: true,
      canSelfUpdate: true,
      canChangePolicy: true,
      canRollback: true,
      canRestart: true,
      canSchedule: true,
      supportedChannels: ["stable", "candidate", "preview"],
    },
    status: { hostKind: "headless", state: "idle", fromVersion: "0.2.0" },
    policy: {
      schemaVersion: 1,
      mode: "manual",
      ring: "stable",
      cadenceHours: 24,
      updatedAt: NOW as never,
    },
    history: [
      {
        requestId: "11111111-1111-4111-8111-111111111111" as never,
        actorKind: "local-user",
        fromVersion: "0.1.0",
        toVersion: "0.2.0",
        ring: "stable",
        outcome: "succeeded",
        step: "health-check",
        recordedAt: NOW as never,
      },
    ],
    runningVersion: "0.2.0",
    quarantinedVersions: [],
    rollbackCandidate: { version: "0.1.0", storeVersion: 2, compatible: true },
    workInFlightCount: 0,
    pendingApprovalCount: 0,
    ...overrides,
  };
}
