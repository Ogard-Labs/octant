import { describe, expect, it } from "vitest";
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  channelNameForRing,
  defaultHostUpdatePolicy,
  evaluateAutoUpdateCycle,
  evaluateChannelTransition,
  isInsideMaintenanceWindow,
  ringForChannelName,
  shouldQuarantineVersion,
} from "./headlessAutoUpdatePolicy";
import { classifyHostCompatibility } from "./hostCompatibilityPolicy";

const TS = decodeUtcTimestamp("2026-12-18T10:00:00.000Z");

describe("headless auto-update and compatibility policies", () => {
  it("defaults to manual mode with zero background checks and maps channels cleanly", () => {
    const policy = defaultHostUpdatePolicy(TS);
    expect(policy.mode).toBe("manual");
    expect(policy.ring).toBe("stable");
    expect(ringForChannelName("preview")).toBe("candidate");
    expect(ringForChannelName("nightly")).toBe("preview");
    expect(channelNameForRing("candidate")).toBe("preview");

    const decision = evaluateAutoUpdateCycle({
      hostId: "host-1",
      policy,
      installOwner: "self-managed",
      nowMs: Date.parse("2026-12-19T12:00:00Z"),
      installedVersion: "1.0.0",
      installedStoreVersion: 10,
      consecutiveFailures: 0,
      quarantinedVersions: [],
      workInFlightCount: 0,
      pendingApprovalCount: 0,
      updateInFlight: false,
      maxJitterMs: 0,
    });
    expect(decision).toEqual({ kind: "idle", reason: "manual" });
  });

  it("defers on active work, pending approval, outside window, quarantine and store downgrade", () => {
    const nowMs = Date.parse("2026-12-18T10:30:00Z"); // Friday
    const base = {
      hostId: "host-1",
      installOwner: "self-managed" as const,
      nowMs,
      lastCheckAtMs: nowMs - 60_000,
      installedVersion: "1.0.0",
      installedStoreVersion: 10,
      available: { version: "1.1.0", ring: "stable" as const, storeVersion: 10, downloaded: true },
      consecutiveFailures: 0,
      quarantinedVersions: [] as string[],
      workInFlightCount: 0,
      pendingApprovalCount: 0,
      updateInFlight: false,
      maxJitterMs: 0,
    };
    const idlePolicy = { ...defaultHostUpdatePolicy(TS), mode: "install-when-idle" as const };
    expect(evaluateAutoUpdateCycle({ ...base, policy: idlePolicy, workInFlightCount: 1 })).toEqual({
      kind: "defer",
      reason: "busy",
      version: "1.1.0",
    });
    expect(
      evaluateAutoUpdateCycle({ ...base, policy: idlePolicy, pendingApprovalCount: 1 }),
    ).toEqual({
      kind: "defer",
      reason: "pending-approval",
      version: "1.1.0",
    });
    expect(
      evaluateAutoUpdateCycle({ ...base, policy: idlePolicy, quarantinedVersions: ["1.1.0"] }),
    ).toEqual({
      kind: "defer",
      reason: "quarantined",
      version: "1.1.0",
    });
    expect(
      evaluateAutoUpdateCycle({
        ...base,
        policy: idlePolicy,
        available: { ...base.available, storeVersion: 9 },
      }),
    ).toEqual({ kind: "defer", reason: "store-downgrade", version: "1.1.0" });
    expect(evaluateAutoUpdateCycle({ ...base, policy: idlePolicy })).toEqual({
      kind: "install",
      version: "1.1.0",
      ring: "stable",
    });

    // External owners and pinned hosts never auto-update.
    expect(
      evaluateAutoUpdateCycle({ ...base, policy: idlePolicy, installOwner: "package-manager" }),
    ).toEqual({
      kind: "idle",
      reason: "external-owner",
    });
    expect(
      evaluateAutoUpdateCycle({
        ...base,
        policy: { ...idlePolicy, mode: "pinned", pinnedVersion: "1.0.0" },
      }),
    ).toEqual({ kind: "idle", reason: "pinned" });

    // Notify and download modes stop at their boundary.
    expect(
      evaluateAutoUpdateCycle({
        ...base,
        policy: { ...idlePolicy, mode: "notify" },
        available: { ...base.available, downloaded: false },
      }),
    ).toEqual({ kind: "defer", reason: "notify-only", version: "1.1.0" });
    expect(
      evaluateAutoUpdateCycle({
        ...base,
        policy: { ...idlePolicy, mode: "download" },
        available: { ...base.available, downloaded: false },
      }),
    ).toEqual({ kind: "download", version: "1.1.0", ring: "stable" });
    expect(
      evaluateAutoUpdateCycle({ ...base, policy: { ...idlePolicy, mode: "download" } }),
    ).toEqual({
      kind: "defer",
      reason: "download-only",
      version: "1.1.0",
    });

    // Backoff after failures, and clock moving backward triggers check.
    const backoff = evaluateAutoUpdateCycle({
      ...base,
      policy: idlePolicy,
      consecutiveFailures: 2,
      lastFailureAtMs: nowMs - 60_000,
    });
    expect(backoff.kind).toBe("idle");
    if (backoff.kind === "idle") expect(backoff.reason).toBe("backoff");

    expect(
      evaluateAutoUpdateCycle({ ...base, policy: idlePolicy, lastCheckAtMs: nowMs + 60_000 }),
    ).toEqual({
      kind: "check",
      ring: "stable",
    });
  });

  it("evaluates maintenance windows across midnight and DST and quarantines failing builds", () => {
    const overnight = {
      daysOfWeek: [5], // Friday
      startHour: 23,
      startMinute: 0,
      durationMinutes: 120,
      timeZone: "UTC",
    };
    expect(isInsideMaintenanceWindow(Date.parse("2026-12-18T23:30:00Z"), overnight)).toBe(true);
    expect(isInsideMaintenanceWindow(Date.parse("2026-12-19T00:30:00Z"), overnight)).toBe(true);
    expect(isInsideMaintenanceWindow(Date.parse("2026-12-19T01:30:00Z"), overnight)).toBe(false);
    expect(
      isInsideMaintenanceWindow(Date.parse("2026-12-18T23:30:00Z"), {
        ...overnight,
        timeZone: "Invalid/Zone",
      }),
    ).toBe(false);

    expect(shouldQuarantineVersion({ outcome: "rolled-back", consecutiveFailures: 1 })).toBe(true);
    expect(shouldQuarantineVersion({ outcome: "failed", consecutiveFailures: 2 })).toBe(false);
    expect(shouldQuarantineVersion({ outcome: "failed", consecutiveFailures: 3 })).toBe(true);
  });

  it("blocks silent downgrades and older store versions during channel transitions", () => {
    expect(
      evaluateChannelTransition({
        currentRing: "preview",
        currentVersion: "1.2.0-preview.20261218.5",
        currentStoreVersion: 50,
        targetRing: "stable",
        targetVersion: "1.1.0",
        targetStoreVersion: 48,
      }).kind,
    ).toBe("hold-until-newer");

    expect(
      evaluateChannelTransition({
        currentRing: "stable",
        currentVersion: "1.1.0",
        currentStoreVersion: 48,
        targetRing: "candidate",
        targetVersion: "1.2.0-candidate.20261218.1",
        targetStoreVersion: 49,
      }),
    ).toMatchObject({ kind: "install", storeMigration: true, crossChannel: true });
  });

  it("classifies protocol compatibility while enforcing identity, revocation and authorization first", () => {
    const caps = {
      managementApiVersion: 1,
      minManagementApiVersion: 1,
      wireVersion: "1",
      minWireVersion: "1",
      maxWireVersion: "1",
      hostKind: "headless" as const,
      owner: "self-managed" as const,
      origin: "installer-script",
      canCheck: true,
      canSelfUpdate: true,
      canChangePolicy: true,
      canRollback: true,
      canRestart: true,
      canSchedule: true,
      supportedChannels: ["stable" as const, "candidate" as const, "preview" as const],
    };
    const paired = {
      clientWireVersion: 2,
      hostCapabilities: caps,
      identityVerified: true,
      revoked: false,
      authorizedForUpdate: true,
      hasVerifiedSshRoute: false,
    };
    const classify = (overrides: Partial<Parameters<typeof classifyHostCompatibility>[0]>) =>
      classifyHostCompatibility({ ...paired, ...overrides });

    for (const clientWireVersion of [1, 2]) {
      expect(classify({ clientWireVersion, identityVerified: false }).kind).toBe(
        "refused-identity-mismatch",
      );
      expect(classify({ clientWireVersion, revoked: true }).kind).toBe("refused-revoked");
      expect(classify({ clientWireVersion, authorizedForUpdate: false }).kind).toBe(
        "refused-unauthorized",
      );
      expect(
        classify({
          clientWireVersion,
          hostCapabilities: { ...caps, minManagementApiVersion: 2, managementApiVersion: 3 },
        }),
      ).toMatchObject({
        kind: "unsupported-management-protocol",
        message: expect.stringMatching(/update this.*client/i),
      });
      expect(
        classify({
          clientWireVersion,
          hostCapabilities: { ...caps, minManagementApiVersion: 0, managementApiVersion: 0 },
        }),
      ).toMatchObject({ kind: "host-too-old-manual", command: "octant update" });
    }

    expect(classify({ clientWireVersion: 1 }).kind).toBe("compatible");
    expect(classify({ clientMinWireVersion: 1 }).kind).toBe("compatible");
    expect(classify({}).kind).toBe("work-incompatible-management-supported");
    expect(classify({ hostCapabilities: { ...caps, canCheck: false } }).kind).toBe(
      "host-too-old-manual",
    );
    for (const invalid of [
      { minWireVersion: "unknown" },
      { minWireVersion: "2", maxWireVersion: "1" },
      { wireVersion: "9" },
      { minManagementApiVersion: 2, managementApiVersion: 1 },
    ]) {
      expect(classify({ hostCapabilities: { ...caps, ...invalid } }).kind).toBe("unknown-protocol");
    }
    const oldHost = {
      clientWireVersion: 2,
      hostWireVersion: 1,
      identityVerified: true,
      revoked: false,
      authorizedForUpdate: true,
      hasVerifiedSshRoute: false,
    };
    expect(classifyHostCompatibility(oldHost)).toMatchObject({
      kind: "host-too-old-manual",
      message: expect.stringContaining("octant update"),
    });
    expect(classifyHostCompatibility({ ...oldHost, hasVerifiedSshRoute: true })).toMatchObject({
      kind: "host-too-old-ssh-available",
      message: expect.stringMatching(/verified SSH.*octant update/),
    });
    expect(
      classifyHostCompatibility({ ...oldHost, hostWireVersion: 3, hasVerifiedSshRoute: true }),
    ).toMatchObject({
      kind: "client-too-old",
      message: expect.not.stringContaining("octant update"),
    });
  });
});
