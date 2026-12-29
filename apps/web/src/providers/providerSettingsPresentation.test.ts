import { decodeProviderInstance, decodeProviderObservedState } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  driverLabel,
  incompatibleReadinessFacts,
  providerProcessFailureSummary,
  providerRefusalCopy,
  providerRefusalGuidance,
  providerRowReadinessLabel,
  ownReviewerLabel,
  reviewVerdictsLabel,
  sessionRollbackLabel,
  turnModesLabel,
  windowsFolderlessThreadBoundaryLabel,
} from "./providerSettingsPresentation";

describe("provider Settings presentation", () => {
  it("tells a person with a stored fx provider why fx is not offered and that their data is kept", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000095",
      displayName: "fx local",
      driverKind: "fx",
      configuration: {
        kind: "fx-acp",
        binaryPath: "/Users/example/.local/bin/fx",
        authentication: "api-key",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });
    const blocked = decodeProviderObservedState({
      instanceId: instance.id,
      readiness: "unavailable",
      processState: "stopped",
      models: [],
      capabilities: Object.fromEntries(
        [
          "streaming",
          "resume",
          "interruption",
          "approvals",
          "userQuestions",
          "reasoning",
          "usage",
          "toolActivity",
          "fileChanges",
          "diffs",
          "taskProgress",
          "nativeChildAgents",
          "harnessAutoReview",
          "nativeAttachments",
          "nativeWebResearch",
          "appManagedTools",
          "citations",
        ].map((capability) => [capability, "unavailable"]),
      ),
      reason: "driver-not-admitted",
      message: "fx is not offered yet: the current fx release cannot load certificates.",
      observedAt: "2026-07-15T10:00:00.000Z",
    });
    const guidance = providerRefusalGuidance(instance, blocked);
    expect(guidance?.reason).toBe(blocked.message);
    expect(guidance?.nextStep).toMatch(/use another provider for new turns/);
  });

  it("names every image profile driver kind, not only chat and code runtimes", () => {
    expect(driverLabel("openai-image")).toBe("OpenAI Image");
    expect(driverLabel("gemini-native-image")).toBe("Gemini Image");
    expect(driverLabel("bfl-image")).toBe("Black Forest Labs Image");
    expect(driverLabel("ideogram-image")).toBe("Ideogram Image");
  });

  it("explains a retired driver without suggesting installation or a retry", () => {
    expect(driverLabel("outside-harness-endpoint")).toBe("Outside driver");
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000094",
      displayName: "Local chat server",
      driverKind: "outside-harness-endpoint",
      configuration: {
        kind: "outside-harness-endpoint",
        driver: {
          extensionId: "00000000-0000-4000-8000-000000000911",
          packageId: "00000000-0000-4000-8000-000000000912",
          componentId: "provider-driver",
          version: "1.2.0",
          digest: `sha256:${"a".repeat(64)}`,
        },
        baseUrl: "http://127.0.0.1:8080/",
        modelIds: ["local-model"],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });
    const blocked = decodeProviderObservedState({
      instanceId: instance.id,
      readiness: "unavailable",
      processState: "stopped",
      models: [],
      capabilities: Object.fromEntries(
        [
          "streaming",
          "resume",
          "interruption",
          "approvals",
          "userQuestions",
          "reasoning",
          "usage",
          "toolActivity",
          "fileChanges",
          "diffs",
          "taskProgress",
          "nativeChildAgents",
          "harnessAutoReview",
          "nativeAttachments",
          "nativeWebResearch",
          "appManagedTools",
          "citations",
        ].map((capability) => [capability, "unavailable"]),
      ),
      reason: "driver-not-admitted",
      observedAt: "2026-07-15T10:00:00.000Z",
    });
    const guidance = {
      reason: "Octant no longer supports this provider driver.",
      nextStep: "Choose another provider for new turns.",
    };
    expect(providerRefusalGuidance(instance, blocked)).toEqual(guidance);
    expect(providerRefusalGuidance(instance, undefined)).toEqual(guidance);
  });

  it("turns technical readiness states into compact next-action labels", () => {
    expect(providerRowReadinessLabel("unauthenticated", 0)).toBe("Sign in required");
    expect(providerRowReadinessLabel("incompatible", 0)).toBe("Incompatible");
    expect(providerRowReadinessLabel("degraded", 0)).toBe("Needs setup");
    expect(providerRowReadinessLabel("degraded", 4)).toBe("Limited");
    expect(providerRowReadinessLabel("ready", 4)).toBe("Ready");
  });

  it("maps a typed OpenCode probe refusal to reason-specific copy and next-step guidance", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000093",
      displayName: "OpenCode local",
      driverKind: "opencode",
      configuration: {
        kind: "opencode-cli",
        binaryPath: "/opt/homebrew/bin/opencode",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });
    const observed = decodeProviderObservedState({
      instanceId: instance.id,
      readiness: "incompatible",
      processState: "stopped",
      detectedVersion: "v0.0.0-beta-18721",
      models: [],
      capabilities: {
        streaming: "unavailable",
        resume: "unavailable",
        interruption: "unavailable",
        approvals: "unavailable",
        userQuestions: "unavailable",
        reasoning: "unavailable",
        usage: "unavailable",
        toolActivity: "unavailable",
        fileChanges: "unavailable",
        diffs: "unavailable",
        taskProgress: "unavailable",
        nativeChildAgents: "unavailable",
        harnessAutoReview: "unsupported",
        nativeAttachments: "unavailable",
        nativeWebResearch: "unavailable",
        appManagedTools: "unavailable",
        citations: "unavailable",
      },
      reason: "runtime-incompatible",
      observedAt: "2026-07-14T10:00:00.000Z",
    });
    expect(providerRefusalGuidance(instance, observed)).toEqual({
      reason: "The installed OpenCode runtime is incompatible.",
      nextStep: "Review the installed OpenCode version, then check the connection again.",
    });
    expect(incompatibleReadinessFacts(instance, observed)).toEqual(
      expect.arrayContaining([
        {
          label: "System check",
          value: "The installed OpenCode runtime is incompatible.",
        },
        { label: "Version", value: "v0.0.0-beta-18721" },
      ]),
    );
  });

  it("names the host incompatibility facts a connection check can record", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000092",
      displayName: "Claude local",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z",
    });
    const observed = decodeProviderObservedState({
      instanceId: instance.id,
      readiness: "incompatible",
      processState: "stopped",
      detectedVersion: "2.1.211",
      models: [],
      capabilities: {
        streaming: "unavailable",
        resume: "unavailable",
        interruption: "unavailable",
        approvals: "unavailable",
        userQuestions: "unavailable",
        reasoning: "unavailable",
        usage: "unavailable",
        toolActivity: "unavailable",
        fileChanges: "unavailable",
        diffs: "unavailable",
        taskProgress: "unavailable",
        nativeChildAgents: "unavailable",
        harnessAutoReview: "unsupported",
        nativeAttachments: "unavailable",
        nativeWebResearch: "unavailable",
        appManagedTools: "unavailable",
        citations: "unavailable",
      },
      message: "Claude initialization version did not match the configured binary.",
      diagnostic: {
        stage: "initialization",
        kind: "exited",
        exitCode: 78,
        stderrContext: "Provider process rejected its configured arguments.",
      },
      observedAt: "2026-07-14T10:00:00.000Z",
    });

    expect(incompatibleReadinessFacts(instance, observed)).toEqual([
      {
        label: "System check",
        value: "Claude initialization version did not match the configured binary.",
      },
      { label: "Program", value: "/opt/homebrew/bin/claude" },
      { label: "Version", value: "2.1.211" },
      { label: "Failure stage", value: "Initialization" },
      { label: "Process result", value: "Exited with code 78" },
      {
        label: "Safe stderr context",
        value: "Provider process rejected its configured arguments.",
      },
      { label: "Authentication", value: "Claude subscription" },
      { label: "Capabilities", value: "Not confirmed" },
    ]);
  });

  it("names how an unavailable provider process last failed and at which stage", () => {
    const observed = decodeProviderObservedState({
      instanceId: "90000000-0000-4000-8000-000000000010",
      readiness: "unavailable",
      processState: "stopped",
      models: [],
      capabilities: {
        streaming: "unavailable",
        resume: "unavailable",
        interruption: "unavailable",
        approvals: "unavailable",
        userQuestions: "unavailable",
        reasoning: "unavailable",
        usage: "unavailable",
        toolActivity: "unavailable",
        fileChanges: "unavailable",
        diffs: "unavailable",
        taskProgress: "unavailable",
        nativeChildAgents: "unavailable",
        harnessAutoReview: "unsupported",
        nativeAttachments: "unavailable",
        nativeWebResearch: "unavailable",
        appManagedTools: "unavailable",
        citations: "unavailable",
      },
      diagnostic: { stage: "launch", kind: "exited", exitCode: 65 },
      observedAt: "2026-07-14T10:00:00.000Z",
    });

    expect(providerProcessFailureSummary("OpenCode", observed)).toBe(
      "OpenCode exited with code 65 during launch.",
    );
    expect(providerProcessFailureSummary("OpenCode", undefined)).toBeUndefined();
  });
});

describe("reviewVerdictsLabel", () => {
  const report = (harnessAutoReview: string, reviewVerdicts?: object) =>
    ({ harnessAutoReview, ...(reviewVerdicts === undefined ? {} : { reviewVerdicts }) }) as never;

  it("says plainly which verdicts a runtime's reviewer reports", () => {
    expect(
      reviewVerdictsLabel(report("supported", { allow: "supported", deny: "supported" })),
    ).toBe("Approvals and denials");
    expect(
      reviewVerdictsLabel(report("supported", { allow: "unsupported", deny: "supported" })),
    ).toBe("Denials only");
    expect(reviewVerdictsLabel(report("supported"))).toBe("Not reported");
  });

  it("says nothing for a runtime with no reviewer of its own", () => {
    expect(reviewVerdictsLabel(report("unsupported"))).toBeUndefined();
  });
});

describe("sessionRollbackLabel", () => {
  it("says honestly when a provider cannot cut its own session back, including when it never said", () => {
    expect(sessionRollbackLabel({ sessionRollback: "supported" } as never)).toContain(
      "continues its own session",
    );
    expect(sessionRollbackLabel({ sessionRollback: "unsupported" } as never)).toContain(
      "starts a fresh session with the kept turns as text",
    );
    expect(sessionRollbackLabel({} as never)).toMatch(/^None\./);
  });
});

describe("turnModesLabel", () => {
  it("says a runtime runs only in Work and Code outside Plan when this computer cannot confine it elsewhere", () => {
    expect(
      turnModesLabel({
        turnModes: {
          chat: "unsupported",
          plan: "unsupported",
          work: "supported",
          code: "supported",
          unsupportedReason: "host-confinement",
        },
      } as never),
    ).toBe(
      "Threads with folder access outside Plan. This computer’s sandbox limits where the provider can run.",
    );
    expect(turnModesLabel({} as never)).toBeUndefined();
  });
});

describe("ownReviewerLabel", () => {
  const report = (harnessAutoReview: string) => ({ harnessAutoReview }) as never;

  it("says an agent on the ACP bridge has no reviewer of its own", () => {
    expect(ownReviewerLabel("gemini", report("unsupported"))).toBe(
      "None. Octant Shield reviews at Auto.",
    );
  });

  it("says nothing for an agent that has a reviewer, and for a runtime that is not an ACP agent", () => {
    expect(ownReviewerLabel("mistral-vibe", report("supported"))).toBeUndefined();
    expect(ownReviewerLabel("claude", report("unsupported"))).toBeUndefined();
  });

  it("does not call a reviewer missing when the connection check could not say", () => {
    expect(ownReviewerLabel("mistral-vibe", report("unavailable"))).toBeUndefined();
  });
});

describe("windowsFolderlessThreadBoundaryLabel", () => {
  it("explains OpenCode's own permission rules in text conversations on Windows outside Strict", () => {
    const label = windowsFolderlessThreadBoundaryLabel("opencode", "win32");
    expect(label).toMatch(
      /OpenCode’s own permission rules keep its file and shell tools off in text conversations/,
    );
    expect(label).toMatch(/command templates and plugins run as they do in OpenCode itself/);
    expect(label).toMatch(/Strict stays unavailable/);
  });

  it("explains an ACP agent's own permission handling in text conversations on Windows outside Strict", () => {
    for (const kind of ["mistral-vibe", "kilo", "acp-agent"] as const) {
      const label = windowsFolderlessThreadBoundaryLabel(kind, "win32");
      expect(label).toMatch(/the agent controls permissions in text conversations/);
      expect(label).toMatch(/Strict stays unavailable/);
    }
  });

  it("says nothing on macOS, Linux, or other providers", () => {
    expect(windowsFolderlessThreadBoundaryLabel("opencode", "darwin")).toBeUndefined();
    expect(windowsFolderlessThreadBoundaryLabel("opencode", "linux")).toBeUndefined();
    expect(windowsFolderlessThreadBoundaryLabel("mistral-vibe", "darwin")).toBeUndefined();
    expect(windowsFolderlessThreadBoundaryLabel("claude", "win32")).toBeUndefined();
    expect(windowsFolderlessThreadBoundaryLabel("codex", "win32")).toBeUndefined();
    expect(windowsFolderlessThreadBoundaryLabel("pi", "win32")).toBeUndefined();
  });
});

describe("sign-in recovery advice", () => {
  const antigravity = (configuration: Record<string, unknown>) =>
    decodeProviderInstance({
      id: "80000000-0000-4000-8000-0000000000a9",
      displayName: "Antigravity",
      driverKind: "antigravity",
      configuration: {
        kind: "antigravity-acp",
        binaryPath: "/opt/homebrew/bin/agy",
        ...configuration,
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-11-22T10:00:00.000Z",
      updatedAt: "2026-11-22T10:00:00.000Z",
    });

  it("sends a refused Gemini API key back to the key, not to a CLI login", () => {
    expect(
      providerRefusalCopy("authentication-required", antigravity({ authentication: "api-key" })),
    ).toEqual({
      reason: "Google Antigravity authentication is required.",
      nextStep: "Check the API key, then check the connection again.",
    });
  });

  it("sends a refused Agent Platform sign-in to its project and Application Default Credentials", () => {
    expect(
      providerRefusalCopy(
        "authentication-required",
        antigravity({
          authentication: "agent-platform",
          googleCloud: { project: "octant-example-1", location: "us-central1" },
        }),
      ),
    ).toEqual({
      reason: "Google Antigravity authentication is required.",
      nextStep: "Check the project and location and run gcloud auth application-default login.",
    });
  });

  it("keeps the CLI login advice for the personal sign-in", () => {
    expect(providerRefusalCopy("authentication-required", antigravity({})).nextStep).toBe(
      "Sign in to Google Antigravity with its provider-owned login, then check the connection again.",
    );
  });

  it("a missing Antigravity sign-in method tells the person to update the CLI, not to check the key", () => {
    expect(
      providerRefusalCopy("sign-in-not-offered", antigravity({ authentication: "api-key" })),
    ).toEqual({
      reason: "Your agy doesn't offer this sign-in.",
      nextStep: "Update the Antigravity CLI, or choose another sign-in.",
    });
  });

  it("a missing sign-in method on another driver names that provider's update", () => {
    const kimi = decodeProviderInstance({
      id: "80000000-0000-4000-8000-0000000000b1",
      displayName: "Kimi",
      driverKind: "kimi-code",
      configuration: { kind: "kimi-code-acp", binaryPath: "/usr/local/bin/kimi" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-11-22T10:00:00.000Z",
      updatedAt: "2026-11-22T10:00:00.000Z",
    });
    expect(providerRefusalCopy("sign-in-not-offered", kimi)).toEqual({
      reason: "Kimi Code doesn't offer this sign-in.",
      nextStep: "Update Kimi Code, or choose another sign-in.",
    });
  });
});
