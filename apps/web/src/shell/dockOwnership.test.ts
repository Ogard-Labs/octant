import { decodeAgentRunId, decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import { LOCAL_HOST_ID, decodeHostId } from "@octant/contracts/host";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeWorkspaceTabId, type WorkspaceTab } from "@octant/contracts/shell";
import { describe, expect, it } from "vitest";
import { deriveDockPanelPresentation, resolveDockOwner } from "./dockOwnership";
import type { DockToolCapabilities } from "./dockToolAvailability";
import { threadUtilityDockKey, type ThreadUtilityDockState } from "./rightUtilityDockSelection";

const threadIdA = decodeThreadId("10000000-0000-4000-8000-000000000001");
const threadIdB = decodeThreadId("10000000-0000-4000-8000-000000000002");
const checkoutIdA = decodeCodeCheckoutId("20000000-0000-4000-8000-000000000001");
const remoteHostId = decodeHostId("30000000-0000-4000-8000-000000000001");

function threadSurface(threadId: typeof threadIdA, hostId?: typeof remoteHostId): WorkspaceTab {
  return {
    id: decodeWorkspaceTabId("40000000-0000-4000-8000-000000000001"),
    kind: "thread",
    mode: "code",
    threadId,
    title: "Thread",
    ...(hostId === undefined ? {} : { hostId }),
  };
}

const fullCapabilities: DockToolCapabilities = {
  hasPlanArtifact: true,
  hasDelivery: true,
  hasCanvasDocument: true,
  hasWrittenDocument: false,
  hasAppleSimulator: false,
  hasChildRuns: true,
  addAgentInvoked: false,
  hasExistingThread: true,
  hasNavigator: true,
};

function basePresentationInput(
  overrides: Partial<Parameters<typeof deriveDockPanelPresentation>[0]> = {},
): Parameters<typeof deriveDockPanelPresentation>[0] {
  const key = threadUtilityDockKey("code", String(threadIdA));
  return {
    activeMode: "code",
    dockThreadId: String(threadIdA),
    dockThreadKey: key,
    projectPullRequestReviewOpen: false,
    connectionState: "connected",
    dockToolCapabilities: fullCapabilities,
    dockState: {
      tabs: [
        { id: "review", surface: "review" },
        { id: "terminal", surface: "terminal" },
      ],
      active: "review",
      split: { start: "review", end: "terminal", share: 0.5 },
    },
    bottomPanelStatesByThread: new Map(),
    bottomPanelPresentationOpen: false,
    fallbackBottomPanelState: { tabs: [] },
    showDeveloperTools: true,
    showGitTools: true,
    isNarrow: false,
    pageOpen: false,
    settingsOpen: false,
    threadsCovered: false,
    windowVisible: true,
    ...overrides,
  };
}

describe("dockOwnership", () => {
  it("resolves distinct subject keys and refuses local tool ownership for colliding thread IDs on another computer", () => {
    const localOwner = resolveDockOwner({
      activeMode: "code",
      activePaneSurface: threadSurface(threadIdA),
      dockThreadId: String(threadIdA),
      dockCheckoutId: checkoutIdA,
      projectPullRequestReviewOpen: false,
      baseConnectionState: "connected",
    });
    const remoteOwner = resolveDockOwner({
      activeMode: "code",
      activePaneSurface: threadSurface(threadIdA, remoteHostId),
      dockThreadId: String(threadIdA),
      dockCheckoutId: checkoutIdA,
      projectPullRequestReviewOpen: false,
      baseConnectionState: "connected",
    });

    expect(localOwner.hostId).toBe(String(LOCAL_HOST_ID));
    expect(localOwner.isLocalHost).toBe(true);
    expect(localOwner.connectionState).toBe("connected");
    expect(localOwner.ownerKind).toBe("thread");

    expect(remoteOwner.hostId).toBe(String(remoteHostId));
    expect(remoteOwner.isLocalHost).toBe(false);
    expect(remoteOwner.connectionState).toBe("disconnected");
    expect(remoteOwner.subjectKey).not.toBe(localOwner.subjectKey);

    // Local files, review and terminal must not open for another computer's thread.
    const remotePresentation = deriveDockPanelPresentation(
      basePresentationInput({ connectionState: remoteOwner.connectionState }),
    );
    expect(remotePresentation.dockResolveSurface("files").kind).toBe("closed");
    expect(remotePresentation.dockResolveSurface("review").kind).toBe("closed");
    expect(remotePresentation.dockResolveSurface("terminal").kind).toBe("closed");
    expect(remotePresentation.dockShownTabs).toEqual([]);
    expect(remotePresentation.bottomPanelOpen).toBe(false);
  });

  it("preserves the separate Project pull-request review path when no thread is active", () => {
    const prOwner = resolveDockOwner({
      activeMode: "code",
      activePaneSurface: undefined,
      dockThreadId: undefined,
      dockCheckoutId: undefined,
      projectPullRequestReviewOpen: true,
      baseConnectionState: "connected",
    });
    expect(prOwner.ownerKind).toBe("project-pull-request");
    expect(prOwner.connectionState).toBe("connected");

    const presentation = deriveDockPanelPresentation(
      basePresentationInput({
        dockThreadId: undefined,
        dockThreadKey: undefined,
        projectPullRequestReviewOpen: true,
        dockState: { tabs: [{ id: "review", surface: "review" }], active: "review" },
      }),
    );
    expect(presentation.dockResolveSurface("review")).toMatchObject({
      kind: "surface",
      surface: { id: "review" },
    });
  });

  it("keeps bottom-panel ownership per thread, excludes held tools from side panel, and withholds only presentation when covered", () => {
    const keyA = threadUtilityDockKey("code", String(threadIdA));
    const keyB = threadUtilityDockKey("code", String(threadIdB));
    const bottomStates = new Map<typeof keyA, ThreadUtilityDockState>([
      [keyA, { tabs: [{ id: "terminal", surface: "terminal" }], active: "terminal" }],
    ]);

    // Thread A holds Terminal in bottom panel -> side panel keeps Review alone.
    const threadA = deriveDockPanelPresentation(
      basePresentationInput({
        dockThreadId: String(threadIdA),
        dockThreadKey: keyA,
        bottomPanelStatesByThread: bottomStates,
        bottomPanelPresentationOpen: true,
      }),
    );
    expect(threadA.bottomPanelOpen).toBe(true);
    expect(threadA.bottomPanelDrawn).toBe(true);
    expect(threadA.bottomPanelPresentedOpen).toBe(true);
    expect(threadA.bottomHeldSurfaces).toEqual(["terminal"]);
    expect(threadA.displayedDockState.tabs.map((tab) => tab.surface)).toEqual(["review"]);
    expect(threadA.optionalReadsPaused).toBe(false);

    // Switching focus to Thread B (which never opened the bottom panel) does not inherit A's bottom panel.
    const threadB = deriveDockPanelPresentation(
      basePresentationInput({
        dockThreadId: String(threadIdB),
        dockThreadKey: keyB,
        bottomPanelStatesByThread: bottomStates,
        bottomPanelPresentationOpen: true,
      }),
    );
    expect(threadB.bottomPanelOpen).toBe(false);
    expect(threadB.bottomHeldSurfaces).toEqual([]);

    // Covering Thread A with a reader page keeps ownership (`bottomPanelOpen`) while hiding presentation and pausing optional reads.
    const coveredByReader = deriveDockPanelPresentation(
      basePresentationInput({
        dockThreadId: String(threadIdA),
        dockThreadKey: keyA,
        bottomPanelStatesByThread: bottomStates,
        bottomPanelPresentationOpen: true,
        pageOpen: true,
        threadsCovered: true,
      }),
    );
    expect(coveredByReader.bottomPanelOpen).toBe(true);
    expect(coveredByReader.bottomPanelDrawn).toBe(false);
    expect(coveredByReader.bottomPanelPresentedOpen).toBe(false);
    expect(coveredByReader.bottomHeldSurfaces).toEqual(["terminal"]);
    expect(coveredByReader.optionalReadsPaused).toBe(true);

    // Covering with Settings keeps bottomPanelDrawn true (kept mounted) while bottomPanelPresentedOpen is false.
    const coveredBySettings = deriveDockPanelPresentation(
      basePresentationInput({
        dockThreadId: String(threadIdA),
        dockThreadKey: keyA,
        bottomPanelStatesByThread: bottomStates,
        bottomPanelPresentationOpen: true,
        settingsOpen: true,
        threadsCovered: true,
      }),
    );
    expect(coveredBySettings.bottomPanelOpen).toBe(true);
    expect(coveredBySettings.bottomPanelDrawn).toBe(true);
    expect(coveredBySettings.bottomPanelPresentedOpen).toBe(false);
    expect(coveredBySettings.optionalReadsPaused).toBe(true);

    // Hiding the window pauses optional reads while leaving tabs and split intact.
    const hiddenWindow = deriveDockPanelPresentation(
      basePresentationInput({
        windowVisible: false,
      }),
    );
    expect(hiddenWindow.optionalReadsPaused).toBe(true);
    expect(hiddenWindow.dockTileColumns).toBe(2);
    expect(hiddenWindow.dockShownTabs.map((tab) => tab.surface)).toEqual(["review", "terminal"]);
  });

  it("restores a side-panel split with both tabs at wide width and collapses cleanly at narrow width", () => {
    const wide = deriveDockPanelPresentation(basePresentationInput({ isNarrow: false }));
    expect(wide.dockTileColumns).toBe(2);
    expect(wide.dockShownTabs.map((tab) => tab.surface)).toEqual(["review", "terminal"]);

    const narrow = deriveDockPanelPresentation(basePresentationInput({ isNarrow: true }));
    expect(narrow.dockTileColumns).toBe(1);
    expect(narrow.dockShownTabs.map((tab) => tab.surface)).toEqual(["review"]);
    expect(narrow.bottomPanelOpen).toBe(false);
  });

  it("keeps local dock tools connected while a pane shows a subagent content tab owned by the thread", () => {
    const subagentTabSurface: WorkspaceTab = {
      id: decodeWorkspaceTabId("40000000-0000-4000-8000-000000000009"),
      kind: "agent-run",
      mode: "code",
      title: "Review parser",
      parentThreadId: decodeAgentRunParentThreadId(String(threadIdA)),
      runId: decodeAgentRunId("50000000-0000-4000-8000-000000000009"),
    };
    const owner = resolveDockOwner({
      activeMode: "code",
      activePaneSurface: subagentTabSurface,
      dockThreadId: String(threadIdA),
      dockCheckoutId: checkoutIdA,
      projectPullRequestReviewOpen: false,
      baseConnectionState: "connected",
    });

    expect(owner.ownerKind).toBe("thread");
    expect(owner.hostId).toBeUndefined();
    expect(owner.connectionState).toBe("connected");
    expect(owner.subjectKey).toBe(`${String(LOCAL_HOST_ID)}:code:${String(threadIdA)}`);
  });
});
