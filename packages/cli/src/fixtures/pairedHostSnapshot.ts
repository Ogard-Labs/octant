import { decodeHostUpdateManagementSnapshot } from "@octant/contracts/host-update";

export const pairedHostSnapshot = decodeHostUpdateManagementSnapshot({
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
    supportedChannels: ["stable"],
  },
  status: { hostKind: "headless", state: "idle", fromVersion: "0.2.0" },
  policy: {
    schemaVersion: 1,
    mode: "manual",
    ring: "stable",
    cadenceHours: 24,
    updatedAt: "2026-12-18T12:00:00.000Z",
  },
  history: [],
  runningVersion: "0.2.0",
  quarantinedVersions: [],
  workInFlightCount: 0,
  pendingApprovalCount: 0,
});
