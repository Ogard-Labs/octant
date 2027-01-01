import { describe, expect, it } from "vitest";
import {
  isDuplicateInstallation,
  groupByDriverKind,
  isScanStale,
  canAutoDetectDriverKind,
  requiresManualEndpoint,
  isUnclassifiedDriverKind,
  selectPreferredCandidate,
  shouldAutoRegisterCandidate,
  isFirstRunDiscoveryEnablementEligible,
  initialEnabledForDiscovery,
} from "./providerDiscoveryPolicy";
import type { DiscoveryCandidate, DiscoverySnapshot } from "@octant/contracts";

function makeCandidate(overrides?: Partial<DiscoveryCandidate>): DiscoveryCandidate {
  return {
    driverKind: "codex",
    displayName: "Codex",
    binaryPath: "/usr/local/bin/codex",
    readiness: "ready",
    pathSummary: "/usr/local/bin/codex",
    detectedAt: "2026-07-24T12:00:00.000Z",
    ...overrides,
  } as unknown as DiscoveryCandidate;
}

function makeSnapshot(candidates: DiscoveryCandidate[]): DiscoverySnapshot {
  return {
    hostId: "local",
    candidates,
    scannedAt: "2026-07-24T12:00:00.000Z",
    scanDurationMs: 100,
    status: "completed",
  } as unknown as DiscoverySnapshot;
}

describe("isDuplicateInstallation", () => {
  it("returns false for unique candidate", () => {
    const a = makeCandidate({ driverKind: "codex" });
    const b = makeCandidate({ driverKind: "claude", binaryPath: "/usr/local/bin/claude" as any });
    expect(isDuplicateInstallation(a, [b])).toBe(false);
  });

  it("returns true for same driver and path", () => {
    const a = makeCandidate();
    const b = makeCandidate();
    expect(isDuplicateInstallation(a, [b])).toBe(true);
  });
});

describe("groupByDriverKind", () => {
  it("groups candidates by driver kind", () => {
    const candidates = [
      makeCandidate({ driverKind: "codex" }),
      makeCandidate({
        driverKind: "claude",
        binaryPath: "/usr/local/bin/claude" as any,
      }),
      makeCandidate({
        driverKind: "codex",
        binaryPath: "/opt/homebrew/bin/codex" as any,
      }),
    ];
    const groups = groupByDriverKind(candidates);
    expect(groups.get("codex")).toHaveLength(2);
    expect(groups.get("claude")).toHaveLength(1);
  });
});

describe("isScanStale", () => {
  it("returns false within max age", () => {
    const snapshot = makeSnapshot([]);
    const scannedAt = new Date("2026-07-24T12:00:00.000Z").getTime();
    expect(isScanStale(snapshot, 60_000, scannedAt + 1_000)).toBe(false);
  });

  it("returns true after max age", () => {
    const snapshot = makeSnapshot([]);
    const scannedAt = new Date("2026-07-24T12:00:00.000Z").getTime();
    expect(isScanStale(snapshot, 60_000, scannedAt + 120_000)).toBe(true);
  });
});

describe("selectPreferredCandidate", () => {
  it("selects the first candidate as preferred within a driver group", () => {
    const preferred = selectPreferredCandidate([
      makeCandidate({
        driverKind: "codex",
        binaryPath: "/opt/homebrew/bin/codex" as DiscoveryCandidate["binaryPath"],
      }),
      makeCandidate({
        driverKind: "codex",
        binaryPath: "/usr/local/bin/codex" as DiscoveryCandidate["binaryPath"],
      }),
    ]);
    expect(preferred?.binaryPath).toBe("/opt/homebrew/bin/codex");
  });

  it("prefers the released OpenCode executable when both OpenCode names are discovered", () => {
    const preferred = selectPreferredCandidate([
      makeCandidate({
        driverKind: "opencode",
        displayName: "OpenCode 2 preview",
        binaryPath: "/Users/test/.local/bin/opencode2" as DiscoveryCandidate["binaryPath"],
      }),
      makeCandidate({
        driverKind: "opencode",
        displayName: "OpenCode",
        binaryPath: "/usr/local/bin/opencode" as DiscoveryCandidate["binaryPath"],
      }),
    ]);

    expect(preferred?.displayName).toBe("OpenCode");
    expect(preferred?.binaryPath).toBe("/usr/local/bin/opencode");
  });

  it("prefers the beta executable when only the beta name is discovered", () => {
    const preferred = selectPreferredCandidate([
      makeCandidate({
        driverKind: "codex",
        binaryPath: "/usr/local/bin/codex" as DiscoveryCandidate["binaryPath"],
      }),
      makeCandidate({
        driverKind: "opencode",
        displayName: "OpenCode 2 preview",
        binaryPath: "/Users/test/.local/bin/opencode2" as DiscoveryCandidate["binaryPath"],
      }),
    ]);

    expect(preferred?.binaryPath).toBe("/Users/test/.local/bin/opencode2");
  });

  it("identifies the OpenCode 2 runtime by its executable name even after the row is renamed", () => {
    const preferred = selectPreferredCandidate([
      makeCandidate({
        driverKind: "opencode",
        // A person renamed the instance; the display name is not identity.
        displayName: "My renamed runtime",
        binaryPath: "C:\\tools\\OpenCode.exe" as DiscoveryCandidate["binaryPath"],
      }),
      makeCandidate({
        driverKind: "opencode",
        displayName: "OpenCode 2 preview",
        binaryPath: "/usr/local/bin/opencode2" as DiscoveryCandidate["binaryPath"],
      }),
    ]);

    expect(preferred?.displayName).toBe("My renamed runtime");
  });

  it("does not let a preview label on an unrelated path win over a real OpenCode executable", () => {
    const preferred = selectPreferredCandidate([
      makeCandidate({
        driverKind: "opencode",
        displayName: "OpenCode 2 preview",
        binaryPath: "/opt/tools/not-opencode" as DiscoveryCandidate["binaryPath"],
      }),
      makeCandidate({
        driverKind: "opencode",
        displayName: "OpenCode",
        binaryPath: "/opt/homebrew/bin/opencode2" as DiscoveryCandidate["binaryPath"],
      }),
    ]);

    expect(preferred?.binaryPath).toBe("/opt/homebrew/bin/opencode2");
  });

  it("prefers the newest Grok Build semver over an older legacy binary earlier on PATH", () => {
    const preferred = selectPreferredCandidate([
      makeCandidate({
        driverKind: "grok",
        displayName: "Grok Build",
        binaryPath: "/opt/homebrew/bin/grok" as DiscoveryCandidate["binaryPath"],
        version: "grok 1.0.104 (abc123)",
      }),
      makeCandidate({
        driverKind: "grok",
        displayName: "Grok Build",
        binaryPath: "/Users/test/.local/bin/grok" as DiscoveryCandidate["binaryPath"],
        version: "grok 2.0.31 (6601fc1d2a9d, public 1.0.122) [unified]",
      }),
    ]);

    expect(preferred?.binaryPath).toBe("/Users/test/.local/bin/grok");
  });

  it("prefers stable Grok Build releases over prereleases with the same core and ignores malformed versions", () => {
    const stableOverPrerelease = selectPreferredCandidate([
      makeCandidate({
        driverKind: "grok",
        displayName: "Grok Build",
        binaryPath: "/opt/beta/grok" as DiscoveryCandidate["binaryPath"],
        version: "grok 2.0.31-alpha.1 (abc123)",
      }),
      makeCandidate({
        driverKind: "grok",
        displayName: "Grok Build",
        binaryPath: "/Users/test/.local/bin/grok" as DiscoveryCandidate["binaryPath"],
        version: "grok 2.0.31 (6601fc1d2a9d)",
      }),
    ]);
    expect(stableOverPrerelease?.binaryPath).toBe("/Users/test/.local/bin/grok");

    const validOverMalformed = selectPreferredCandidate([
      makeCandidate({
        driverKind: "grok",
        displayName: "Grok Build",
        binaryPath: "/opt/broken/grok" as DiscoveryCandidate["binaryPath"],
        version: "grok dev-snapshot",
      }),
      makeCandidate({
        driverKind: "grok",
        displayName: "Grok Build",
        binaryPath: "/Users/test/.local/bin/grok" as DiscoveryCandidate["binaryPath"],
        version: "grok 2.0.31+build.4 (6601fc1d2a9d)",
      }),
    ]);
    expect(validOverMalformed?.binaryPath).toBe("/Users/test/.local/bin/grok");

    const equalVersionsKeepOrder = selectPreferredCandidate([
      makeCandidate({
        driverKind: "grok",
        displayName: "Grok Build",
        binaryPath: "/first/grok" as DiscoveryCandidate["binaryPath"],
        version: "grok 2.0.31 (aaa)",
      }),
      makeCandidate({
        driverKind: "grok",
        displayName: "Grok Build",
        binaryPath: "/second/grok" as DiscoveryCandidate["binaryPath"],
        version: "grok 2.0.31 (bbb)",
      }),
    ]);
    expect(equalVersionsKeepOrder?.binaryPath).toBe("/first/grok");
  });
});

describe("first-run discovery enablement", () => {
  it("allows first-run enablement only while onboarding is pending and no provider choice is recorded", () => {
    expect(
      isFirstRunDiscoveryEnablementEligible({
        firstRunOnboarding: "pending",
        existingInstanceCount: 0,
      }),
    ).toBe(true);
    expect(
      isFirstRunDiscoveryEnablementEligible({
        firstRunOnboarding: "pending",
        existingInstanceCount: 1,
      }),
    ).toBe(false);
    expect(
      isFirstRunDiscoveryEnablementEligible({
        firstRunOnboarding: "completed",
        existingInstanceCount: 0,
      }),
    ).toBe(false);
    expect(
      isFirstRunDiscoveryEnablementEligible({
        firstRunOnboarding: "skipped",
        existingInstanceCount: 0,
      }),
    ).toBe(false);
  });

  it("enables only Claude Code and Codex when the scan is first-run eligible", () => {
    expect(
      initialEnabledForDiscovery({ driverKind: "claude", firstRunEnablementEligible: true }),
    ).toBe(true);
    expect(
      initialEnabledForDiscovery({ driverKind: "codex", firstRunEnablementEligible: true }),
    ).toBe(true);
    expect(
      initialEnabledForDiscovery({ driverKind: "opencode", firstRunEnablementEligible: true }),
    ).toBe(false);
    expect(
      initialEnabledForDiscovery({ driverKind: "grok", firstRunEnablementEligible: true }),
    ).toBe(false);
  });

  it("keeps every driver disabled when the host is not first-run eligible", () => {
    expect(
      initialEnabledForDiscovery({ driverKind: "claude", firstRunEnablementEligible: false }),
    ).toBe(false);
    expect(
      initialEnabledForDiscovery({ driverKind: "codex", firstRunEnablementEligible: false }),
    ).toBe(false);
  });
});

describe("shouldAutoRegisterCandidate", () => {
  it("denies auto-register when the driver family already has an instance", () => {
    const decision = shouldAutoRegisterCandidate({
      candidate: makeCandidate({
        driverKind: "claude",
        binaryPath: "/opt/homebrew/bin/claude" as DiscoveryCandidate["binaryPath"],
      }),
      existingInstances: [{ driverKind: "claude", binaryPath: "/old/claude" }],
    });
    expect(decision.kind).toBe("denied");
  });

  it("denies auto-register when the canonical path is already configured", () => {
    const decision = shouldAutoRegisterCandidate({
      candidate: makeCandidate({
        driverKind: "opencode",
        binaryPath: "/bin/opencode" as DiscoveryCandidate["binaryPath"],
      }),
      existingInstances: [{ driverKind: "opencode", binaryPath: "/bin/opencode" }],
    });
    expect(decision.kind).toBe("denied");
  });

  it("allows auto-register for a new preferred family path", () => {
    const decision = shouldAutoRegisterCandidate({
      candidate: makeCandidate({
        driverKind: "codex",
        binaryPath: "/bin/codex" as DiscoveryCandidate["binaryPath"],
      }),
      existingInstances: [],
    });
    expect(decision).toEqual({ kind: "allowed" });
  });

  it("denies auto-register for direct API driver kinds even with no existing instances", () => {
    const decision = shouldAutoRegisterCandidate({
      candidate: makeCandidate({
        driverKind: "openai-compatible",
        displayName: "OpenAI Compatible",
        binaryPath: "" as DiscoveryCandidate["binaryPath"],
      }),
      existingInstances: [],
    });
    expect(decision.kind).toBe("denied");
  });
});

describe("driver classification", () => {
  it("classifies CLI drivers as auto-detectable", () => {
    expect(canAutoDetectDriverKind("codex")).toBe(true);
    expect(canAutoDetectDriverKind("claude")).toBe(true);
  });

  it("classifies HTTP endpoint drivers as manual", () => {
    expect(requiresManualEndpoint("openai-compatible")).toBe(true);
    expect(requiresManualEndpoint("azure-foundry")).toBe(true);
  });

  it("reports no unclassified known drivers", () => {
    expect(isUnclassifiedDriverKind("codex")).toBe(false);
    expect(isUnclassifiedDriverKind("openai-compatible")).toBe(false);
    expect(isUnclassifiedDriverKind("openai-image")).toBe(false);
    expect(isUnclassifiedDriverKind("gemini-native-image")).toBe(false);
  });

  it("does not treat image profiles as auto-detected or URL-configured endpoints", () => {
    expect(canAutoDetectDriverKind("openai-image")).toBe(false);
    expect(canAutoDetectDriverKind("gemini-native-image")).toBe(false);
    expect(requiresManualEndpoint("openai-image")).toBe(false);
    expect(requiresManualEndpoint("gemini-native-image")).toBe(false);
  });
});
