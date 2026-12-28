import { describe, expect, it } from "vitest";
import {
  hasActionableDelivery,
  isAuthorizedCanvasDocument,
  isCurrentPlanArtifact,
  dockToolUnavailableReason,
  isDockToolLaunchable,
  isDockToolStillOpenable,
} from "./dockToolAvailability";

describe("which live tools the dock may offer", () => {
  it("treats only a current plan artifact as Plan, never a withdrawn or empty plan", () => {
    expect(isCurrentPlanArtifact(undefined)).toBe(false);
    expect(isCurrentPlanArtifact(null)).toBe(false);
    expect(isCurrentPlanArtifact({ status: "withdrawn" } as never)).toBe(false);
    expect(isCurrentPlanArtifact({ status: "proposed" } as never)).toBe(true);
    expect(isCurrentPlanArtifact({ status: "approved" } as never)).toBe(true);
  });

  it("offers Delivery only for an enabled target or an actionable publication plan", () => {
    expect(hasActionableDelivery({ targets: [] })).toBe(false);
    expect(hasActionableDelivery({ targets: [{ enabled: false }] })).toBe(false);
    expect(hasActionableDelivery({ targets: [{ enabled: true }] })).toBe(true);
    expect(
      hasActionableDelivery({
        targets: [{ enabled: false }],
        plan: { targetId: "target" } as never,
      }),
    ).toBe(true);
  });

  it("opens only an authorized Canvas document", () => {
    expect(isAuthorizedCanvasDocument({ status: "ready" })).toBe(true);
    expect(isAuthorizedCanvasDocument({ status: "limited" })).toBe(true);
    expect(isAuthorizedCanvasDocument({ status: "unauthorized" })).toBe(false);
    expect(isAuthorizedCanvasDocument({ status: "invalid" })).toBe(false);
    expect(isAuthorizedCanvasDocument({ status: "failed" })).toBe(false);
  });

  it("keeps Plan and Delivery off the launcher until the host confirms they exist", () => {
    const unknown = {
      hasPlanArtifact: "unknown" as const,
      hasDelivery: "unknown" as const,
      hasCanvasDocument: "unknown" as const,
      hasAppleSimulator: false,
      hasWrittenDocument: false,
      hasChildRuns: "unknown" as const,
      addAgentInvoked: false,
      hasExistingThread: false,
    };
    expect(isDockToolLaunchable("plan", unknown)).toBe(false);
    expect(isDockToolLaunchable("delivery", unknown)).toBe(false);
    expect(isDockToolLaunchable("artifacts", unknown)).toBe(true);
    expect(isDockToolStillOpenable("plan", unknown)).toBe(true);
    expect(
      isDockToolLaunchable("plan", {
        ...unknown,
        hasPlanArtifact: true,
      }),
    ).toBe(true);
    expect(
      isDockToolStillOpenable("plan", {
        ...unknown,
        hasPlanArtifact: false,
      }),
    ).toBe(false);
  });

  it("always lists iOS Simulator and says why it cannot be pressed without an iOS app", () => {
    const capabilities = {
      hasPlanArtifact: false,
      hasDelivery: false,
      hasCanvasDocument: false,
      hasAppleSimulator: false,
      hasWrittenDocument: false,
      hasChildRuns: false,
      addAgentInvoked: false,
      hasExistingThread: false,
    } as const;
    expect(isDockToolLaunchable("ios-simulator", capabilities)).toBe(true);
    expect(dockToolUnavailableReason("ios-simulator", capabilities, true)).toBe(
      "This Project has no iOS app",
    );
    expect(dockToolUnavailableReason("ios-simulator", capabilities, false)).toBe(
      "Choose a Project with an iOS app",
    );
    expect(
      dockToolUnavailableReason(
        "ios-simulator",
        { ...capabilities, hasAppleSimulator: true },
        true,
      ),
    ).toBeUndefined();
    expect(dockToolUnavailableReason("android-emulator", capabilities, true)).toBeUndefined();
    // An open simulator tab still closes when the Project has no iOS app.
    expect(isDockToolStillOpenable("ios-simulator", capabilities)).toBe(false);
  });

  it("offers Agents for an existing thread even before the first child exists", () => {
    const empty = {
      hasPlanArtifact: false,
      hasDelivery: false,
      hasCanvasDocument: false,
      hasAppleSimulator: false,
      hasWrittenDocument: false,
      hasChildRuns: false,
      addAgentInvoked: false,
      hasExistingThread: true,
    } as const;
    expect(isDockToolLaunchable("agents", empty)).toBe(true);
    expect(isDockToolStillOpenable("agents", empty)).toBe(true);
    expect(isDockToolLaunchable("agents", { ...empty, hasChildRuns: true })).toBe(true);
    expect(
      isDockToolLaunchable("agents", { ...empty, hasExistingThread: false, addAgentInvoked: true }),
    ).toBe(true);
    expect(
      isDockToolLaunchable("agents", { ...empty, hasExistingThread: false, hasChildRuns: false }),
    ).toBe(false);
    expect(
      isDockToolStillOpenable("agents", {
        ...empty,
        hasExistingThread: false,
        hasChildRuns: "unknown" as const,
      }),
    ).toBe(true);
  });

  it("keeps only the tools that act on nothing of this host for a thread in a server Project", () => {
    const capabilities = {
      hasPlanArtifact: true,
      hasDelivery: true,
      hasCanvasDocument: true,
      hasWrittenDocument: true,
      hasAppleSimulator: true,
      hasChildRuns: true,
      addAgentInvoked: true,
      hasExistingThread: true,
      serverCheckout: true,
    } as const;
    for (const surface of [
      "plan",
      "artifacts",
      "document",
      "side-chat",
      "agents",
      "terminal",
      "files",
      "tests",
      "review",
    ] as const) {
      expect(isDockToolLaunchable(surface as never, capabilities)).toBe(true);
    }
    for (const surface of ["delivery", "ios-simulator", "browser"] as const) {
      expect(isDockToolLaunchable(surface as never, capabilities)).toBe(false);
      expect(isDockToolStillOpenable(surface as never, capabilities)).toBe(false);
    }
  });

  it("offers server Work files while keeping host-backed tools unavailable", () => {
    const capabilities = {
      hasPlanArtifact: true,
      hasDelivery: true,
      hasCanvasDocument: true,
      hasWrittenDocument: true,
      hasAppleSimulator: true,
      hasChildRuns: true,
      addAgentInvoked: true,
      hasExistingThread: true,
      serverWork: true,
    } as const;
    for (const surface of [
      "plan",
      "artifacts",
      "document",
      "side-chat",
      "agents",
      "files",
    ] as const) {
      expect(isDockToolLaunchable(surface as never, capabilities)).toBe(true);
    }
    for (const surface of ["terminal", "tests", "review", "browser"] as const) {
      expect(isDockToolLaunchable(surface as never, capabilities)).toBe(false);
      expect(isDockToolStillOpenable(surface as never, capabilities)).toBe(false);
    }
  });

  it("offers Navigator as a thread dock tab only when the host serves Navigator", () => {
    const base = {
      hasPlanArtifact: false,
      hasDelivery: false,
      hasCanvasDocument: false,
      hasWrittenDocument: false,
      hasAppleSimulator: false,
      hasChildRuns: false,
      addAgentInvoked: false,
      hasExistingThread: true,
    } as const;
    expect(isDockToolLaunchable("navigator", base)).toBe(false);
    expect(isDockToolStillOpenable("navigator", base)).toBe(false);
    expect(isDockToolLaunchable("navigator", { ...base, hasNavigator: true })).toBe(true);
    expect(isDockToolStillOpenable("navigator", { ...base, hasNavigator: true })).toBe(true);
    expect(
      isDockToolLaunchable("navigator", { ...base, hasNavigator: true, serverCheckout: true }),
    ).toBe(true);
    expect(
      isDockToolLaunchable("navigator", { ...base, hasNavigator: true, serverWork: true }),
    ).toBe(true);
  });

  it("never lists Files in a Chat launcher and keeps it open only while a cited file was opened", () => {
    const chatBase = {
      hasPlanArtifact: false,
      hasDelivery: false,
      hasCanvasDocument: false,
      hasWrittenDocument: false,
      hasAppleSimulator: false,
      hasChildRuns: false,
      addAgentInvoked: false,
      hasExistingThread: true,
      folderlessMode: true,
    } as const;
    expect(isDockToolLaunchable("files", chatBase)).toBe(false);
    expect(isDockToolLaunchable("files", { ...chatBase, hasCitedFile: true })).toBe(false);
    expect(isDockToolStillOpenable("files", chatBase)).toBe(false);
    expect(isDockToolStillOpenable("files", { ...chatBase, hasCitedFile: true })).toBe(true);
  });
});
