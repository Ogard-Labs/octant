import type { WorkspaceTab } from "@octant/contracts/shell";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../checkout/CodeWorkspaceTab", () => ({
  default: () => {
    throw new Error("chunk unavailable");
  },
}));

import { WorkspaceView, type WorkspaceViewProps } from "./WorkspaceView";
import { createCheckoutThreadControllers } from "../checkout/checkoutThreadControllers";
import { stubSurfaceDragHandle } from "../App.test-fixtures";

const ids = {
  pane: "20000000-0000-4000-8000-000000000001",
  node: "20000000-0000-4000-8000-000000000002",
  tab: "20000000-0000-4000-8000-000000000003",
  thread: "20000000-0000-4000-8000-000000000004",
  window: "20000000-0000-4000-8000-000000000005",
} as const;

describe("WorkspaceView Code chunk failure", () => {
  afterEach(() => vi.restoreAllMocks());

  it("directs a worktree preview to the native menu instead of reloading the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("octantHost", { worktreeFrontendReady: vi.fn() });
    try {
      render(<WorkspaceView {...props()} />);
      expect(
        await screen.findByText(/View → Reload Worktree Frontend or Restore Bundled UI/),
      ).toBeVisible();
      expect(screen.queryByRole("button", { name: "Reload Octant" })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the workspace usable with an actionable unavailable state", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<WorkspaceView {...props()} />);

    expect(
      await screen.findByRole("heading", { name: "View unavailable" }, { timeout: 5_000 }),
    ).toBeVisible();
    expect(screen.getByText("Reload Octant to try opening this view again.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Reload Octant" })).toBeVisible();
  });
});

function props(): WorkspaceViewProps {
  const checkoutThreadControllers = createCheckoutThreadControllers();
  checkoutThreadControllers.publish(ids.thread as never, {} as never);
  const tab = {
    id: ids.tab,
    kind: "thread",
    mode: "code",
    threadId: ids.thread,
    title: "Overview",
  } as WorkspaceTab;
  const layout = {
    kind: "pane",
    nodeId: ids.node,
    paneId: ids.pane,
    surface: tab,
  } as const;
  return {
    availabilityByProject: new Map(),
    folderlessThreadClient: {} as never,
    folderlessThreadController: {} as never,
    folderlessThreadReadCursorStore: {} as never,
    checkoutThreadController: {} as never,
    checkoutThreadControllers,
    workPromotionController: {
      pendingProposals: [],
      availableArtifactRefs: [],
      deliveryTargetsByProject: new Map(),
      proposing: false,
      reload: vi.fn(async () => undefined),
      propose: vi.fn(async () => undefined),
      approve: vi.fn(async () => undefined),
      dismiss: vi.fn(async () => false),
    },
    codeProviderChoices: [],
    drag: stubSurfaceDragHandle(),
    layout: layout as never,
    mode: "code",
    onActivatePane: vi.fn(),
    onArchiveProject: vi.fn(),
    onClearFocus: vi.fn(),
    onClosePane: vi.fn(),
    onCreateFolderlessThread: vi.fn(),
    onCommitResize: vi.fn(),
    onFocus: vi.fn(),
    onOpenCheckoutThread: vi.fn(),
    onOpenCodeSurface: vi.fn(),
    onPreviewResize: vi.fn(),
    onRelinkProject: vi.fn(),
    onRenameProject: vi.fn(),
    onSplitPane: vi.fn(),
    projects: [],
    providerController: {} as never,
    workspace: {
      windowId: ids.window,
      activeMode: "code",
      layouts: { chat: layout, work: layout, code: layout },
      activePaneIds: { chat: ids.pane, work: ids.pane, code: ids.pane },
      contextByMode: {
        chat: { host: "local", mode: "chat", projectId: null, boundRoot: null },
        work: { host: "local", mode: "work", projectId: null, boundRoot: null },
        code: { host: "local", mode: "code", projectId: null, boundRoot: null },
      },
      version: 1,
    } as never,
    projectServerUrl: "http://localhost:0",
    projectWindowCapability: "test-capability",
  };
}
