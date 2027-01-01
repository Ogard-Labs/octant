import { WorkerOfStrip } from "../checkout/CoordinatorWorkersPanel";
import {
  decodePaneId,
  decodeWorkspaceLayoutNode,
  decodeWorkspaceTab,
  type PaneId,
  type WorkspaceLayoutNode,
} from "@octant/contracts/shell";
import { decodeThreadBoardPullRequestSummary } from "@octant/contracts";
import { decodeProjectAction } from "@octant/contracts/projects";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useContext } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitCallbacks, splitLayout } from "../App.test-fixtures";
import { ComposerRestContext } from "../composer/composerRest";
import { ThreadCoordinatorMenuItems } from "../projects/ThreadRowMenu";
import { SplitWorkspace, type SplitWorkspaceProps } from "./SplitWorkspace";
import { ThreadHeaderActionsContext } from "./draftHeaderTools";
import { controlsTheWindowTakes, runsTheWindowMisses } from "./topRowDrag.test-support";
import { PaneDockToolsContext, type PaneDockTools } from "./PaneDockTools";
import { ProjectActionButtons } from "../projects/ProjectActionButtons";
import { ProjectViewsSwitch } from "../projects/ProjectViewsSwitch";
import { useWorkspaceSurfaceDrag, type WorkspaceSurfaceDragHandle } from "./useWorkspaceTabDrag";
import type {
  WorkspaceSurfaceDragSource,
  WorkspaceSurfaceDropDestination,
} from "./workspaceTabDragGeometry";

const firstPaneId = decodePaneId("00000000-0000-4000-8000-000000000612");
const secondPaneId = decodePaneId("00000000-0000-4000-8000-000000000622");
const splitNodeId = "00000000-0000-4000-8000-000000000610";

function chatTab(index: number) {
  return {
    kind: "thread" as const,
    id: `00000000-0000-4000-8000-00000000094${String(index)}`,
    threadId: `00000000-0000-4000-8000-00000000095${String(index)}`,
    mode: "chat" as const,
    title: `Chat ${String(index)}`,
  };
}

/** The focused thread's controls: a checkout thread's, with Environment, unless `environment` is false. */
function paneTools(
  options: { readonly environment?: boolean; readonly sidePanelShown?: boolean } = {},
) {
  const tool = (
    id: "environment" | "files" | "terminal" | "vitals",
    label: string,
    pressed: boolean,
  ) => ({
    id,
    label,
    pressed,
    open: false,
    press: pressed ? ({ kind: "close", tabIds: [id] } as const) : ({ kind: "open" } as const),
    tabIds: pressed ? [id] : [],
    menu: [],
  });
  return {
    model: {
      buttons: [tool("terminal", "Terminal", false), tool("files", "Files", true)],
      more: [tool("vitals", "Vitals", false)],
      ...(options.environment === false
        ? {}
        : { environment: tool("environment", "Environment", false) }),
    },
    sidePanelShown: options.sidePanelShown ?? true,
    bottomPanelShown: false,
    onMenuAction: vi.fn<PaneDockTools["onMenuAction"]>(),
    onPress: vi.fn<PaneDockTools["onPress"]>(),
    onTogglePanel: vi.fn<PaneDockTools["onTogglePanel"]>(),
  } satisfies PaneDockTools;
}

/** The labels of the controls at the end of a pane's header, in order. */
function headerControls(pane: HTMLElement): ReadonlyArray<string | null> {
  const tools = pane.querySelector<HTMLElement>(".workspace-pane__header-tools");
  if (tools === null) return [];
  return within(tools)
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"));
}

function checkoutThreadTab() {
  return {
    kind: "thread" as const,
    id: "00000000-0000-4000-8000-000000000961",
    mode: "code" as const,
    threadId: "00000000-0000-4000-8000-000000000962",
    title: "Code task",
  };
}

/** Chat 0 focused on the left, and the given thread at rest on the right. */
function restingSplit(second: object) {
  return decodeWorkspaceLayoutNode({
    kind: "split",
    nodeId: splitNodeId,
    orientation: "horizontal",
    ratio: 0.5,
    first: {
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: chatTab(0),
    },
    second: {
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000621",
      paneId: String(secondPaneId),
      surface: second,
    },
  });
}

function threeChatTabs() {
  const layout = decodeWorkspaceLayoutNode({
    kind: "pane",
    nodeId: "00000000-0000-4000-8000-000000000611",
    paneId: String(firstPaneId),
    surface: chatTab(0),
  });
  const contentTabs = new Map([[firstPaneId, [chatTab(0), chatTab(1), chatTab(2)] as never]]);
  return { layout, contentTabs };
}

describe("tabs side by side", () => {
  it("distinguishes a thread from its same-named Canvas when switching and closing tabs", async () => {
    const user = userEvent.setup();
    const { layout } = threeChatTabs();
    const thread = decodeWorkspaceTab(chatTab(0));
    const canvas = decodeWorkspaceTab({
      kind: "canvas",
      id: chatTab(1).id,
      mode: "chat",
      title: thread.title,
      canvasId: "00000000-0000-4000-8000-000000000963",
      projectId: null,
    });
    const onActivateContentTab = vi.fn();
    const onCloseContentTab = vi.fn();
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        contentTabs={new Map([[firstPaneId, [thread, canvas]]])}
        layout={layout}
        mode="chat"
        showProviderIcons={false}
        onActivateContentTab={onActivateContentTab}
        onCloseContentTab={onCloseContentTab}
        renderSurface={(surface) => surface.title}
      />,
    );
    expect(screen.getByRole("tab", { name: "Chat 0, thread" })).toHaveTextContent("Chat 0");
    // The Canvas reads its own name; its accessible name adds the kind.
    expect(screen.getByRole("tab", { name: "Chat 0, Artifact" })).toHaveTextContent(/^Chat 0/);
    await user.click(screen.getByRole("tab", { name: "Chat 0, Artifact" }));
    expect(onActivateContentTab).toHaveBeenCalledWith(firstPaneId, canvas.id);
    expect(screen.getByRole("button", { name: "Close Chat 0, thread" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close Chat 0, Artifact" }));
    expect(onCloseContentTab).toHaveBeenCalledWith(firstPaneId, canvas.id);
  });

  it("names the thread a kept Canvas came from in its tooltip", () => {
    const { layout } = threeChatTabs();
    const thread = decodeWorkspaceTab(chatTab(0));
    const canvasTab = (index: number, title: string) =>
      decodeWorkspaceTab({
        kind: "canvas",
        id: chatTab(index).id,
        mode: "chat",
        title,
        canvasId: `00000000-0000-4000-8000-00000000097${String(index)}`,
        projectId: null,
      });
    const kept = canvasTab(1, "Search flow");
    const own = canvasTab(2, "Own notes");
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        canvasRevisionsById={
          new Map([
            [String(kept.kind === "canvas" ? kept.canvasId : ""), { originThreadId: "weekly" }],
            [
              String(own.kind === "canvas" ? own.canvasId : ""),
              { originThreadId: chatTab(0).threadId },
            ],
          ])
        }
        contentTabs={new Map([[firstPaneId, [thread, kept, own]]])}
        layout={layout}
        liveThreadTitles={new Map([["weekly", "Weekly signups"]])}
        mode="chat"
        showProviderIcons={false}
        renderSurface={(surface) => surface.title}
      />,
    );
    expect(screen.getByRole("tab", { name: "Search flow" })).toHaveAttribute(
      "title",
      "Search flow · from the thread Weekly signups",
    );
    expect(screen.getByRole("tab", { name: "Own notes" })).toHaveAttribute("title", "Own notes");
  });

  it("picks tabs with Cmd- and Shift-click, then shows them side by side from the menu", async () => {
    const user = userEvent.setup();
    const { layout, contentTabs } = threeChatTabs();
    const onActivateContentTab = vi.fn();
    const onArrangeSideBySide = vi.fn();
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        contentTabs={contentTabs}
        layout={layout}
        mode="chat"
        onActivateContentTab={onActivateContentTab}
        onArrangeSideBySide={onArrangeSideBySide}
        renderSurface={(surface) => surface.title}
      />,
    );
    const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });

    await user.keyboard("[MetaLeft>]");
    await user.click(tab("Chat 1"));
    await user.keyboard("[/MetaLeft]");
    expect(onActivateContentTab).not.toHaveBeenCalled();
    // The open tab joins a selection started from it.
    expect(tab("Chat 0")).toHaveAccessibleName("Chat 0, selected");
    expect(tab("Chat 1")).toHaveAccessibleName("Chat 1, selected");

    await user.keyboard("[ShiftLeft>]");
    await user.click(tab("Chat 2"));
    await user.keyboard("[/ShiftLeft]");
    expect(tab("Chat 2")).toHaveAccessibleName("Chat 2, selected");

    fireEvent.contextMenu(tab("Chat 2"));
    await user.click(await screen.findByRole("menuitem", { name: "Show side by side" }));
    expect(onArrangeSideBySide).toHaveBeenCalledWith(firstPaneId, [
      chatTab(0),
      chatTab(1),
      chatTab(2),
    ]);
  });

  it("puts a right-clicked tab beside the open one when nothing is selected", async () => {
    const user = userEvent.setup();
    const { layout, contentTabs } = threeChatTabs();
    const onArrangeSideBySide = vi.fn();
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        contentTabs={contentTabs}
        layout={layout}
        mode="chat"
        onArrangeSideBySide={onArrangeSideBySide}
        renderSurface={(surface) => surface.title}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Chat 2" }));
    await user.click(await screen.findByRole("menuitem", { name: "Show side by side" }));
    expect(onArrangeSideBySide).toHaveBeenCalledWith(firstPaneId, [chatTab(0), chatTab(2)]);
  });

  it("keeps a thread's tab on double click", async () => {
    const user = userEvent.setup();
    const { layout, contentTabs } = threeChatTabs();
    const onKeepContentTab = vi.fn();
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        contentTabs={contentTabs}
        layout={layout}
        mode="chat"
        onKeepContentTab={onKeepContentTab}
        renderSurface={(surface) => surface.title}
      />,
    );
    await user.dblClick(screen.getByRole("tab", { name: "Chat 1" }));
    expect(onKeepContentTab).toHaveBeenCalledWith(chatTab(1).threadId);
  });

  it("drags every tab of a pane that holds several as one leaving its row, the open one handing the pane to its neighbour", () => {
    const { layout, contentTabs } = threeChatTabs();
    const callbacks = splitCallbacks();
    render(
      <SplitWorkspace
        {...callbacks}
        contentTabs={contentTabs}
        layout={layout}
        mode="chat"
        renderSurface={(surface) => surface.title}
      />,
    );
    fireEvent.pointerDown(screen.getByRole("tab", { name: "Chat 0" }), { button: 0 });
    fireEvent.pointerDown(screen.getByRole("tab", { name: "Chat 2" }), { button: 0 });
    const sources = vi.mocked(callbacks.drag.onPointerDown).mock.calls.map(([, source]) => source);
    // The open tab leaves too, so it can split the pane it is in; the pane
    // then shows the neighbour a close would show.
    expect(sources[0]).toMatchObject({
      surface: chatTab(0),
      fromTab: { paneId: firstPaneId, tabId: chatTab(0).id },
      openTab: { paneId: firstPaneId },
    });
    expect(sources[0]).not.toHaveProperty("paneId");
    expect(sources[1]).toMatchObject({
      surface: chatTab(2),
      fromTab: { paneId: firstPaneId, tabId: chatTab(2).id },
    });
    expect(sources[1]).not.toHaveProperty("paneId");
    expect(sources[1]).not.toHaveProperty("openTab");
  });
});

describe("a pane's tab bar", () => {
  const tab = (index: number) => ({
    kind: "thread" as const,
    id: `00000000-0000-4000-8000-00000000074${String(index)}`,
    threadId: `00000000-0000-4000-8000-00000000075${String(index)}`,
    mode: "chat" as const,
    title: `Thread ${String(index)}`,
  });

  it("holds only the tabs, names the Project in the handle's tooltip, and marks a running tab", () => {
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: tab(0),
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        contentTabs={new Map([[firstPaneId, [tab(0), tab(1)] as never]])}
        layout={layout}
        mode="chat"
        paneFactsByThreadId={new Map([[tab(0).threadId, { projectName: "auroradocs-mcp" }]])}
        renderSurface={(surface) => surface.title}
        runningThreadIds={new Set([tab(1).threadId])}
      />,
    );
    const header = document.querySelector(".workspace-pane__header");
    expect(header).not.toHaveTextContent("auroradocs-mcp");
    expect(document.querySelector(".workspace-pane__grip")).toHaveAttribute(
      "title",
      "auroradocs-mcp · Drag to move or split",
    );
    // The running thread's own tab says so; the bar carries no separate chip.
    expect(screen.getByRole("tab", { name: /^Thread 1/ })).toHaveAccessibleName(
      "Thread 1, working",
    );
    expect(document.querySelector(".workspace-pane__status")).toBeNull();
  });

  it("gives a thread's own tab what its row says, and leaves a file its mark", () => {
    const file = {
      kind: "code-file" as const,
      id: "00000000-0000-4000-8000-000000000760",
      mode: "code" as const,
      threadId: tab(1).threadId,
      title: "README.md",
      relativePath: "README.md",
    };
    const states = {
      runningThreadIds: new Set([tab(1).threadId]),
      waitingThreadAsks: new Map([[tab(2).threadId, "approval" as const]]),
      endedThreadStates: new Map([
        [tab(0).threadId, "unread" as const],
        [tab(3).threadId, "failed" as const],
      ]),
    };
    const drawn = (activePaneId: string) => (
      <SplitWorkspace
        {...splitCallbacks()}
        activePaneId={activePaneId as never}
        contentTabs={new Map([[firstPaneId, [tab(0), tab(1), file, tab(2), tab(3)] as never]])}
        layout={decodeWorkspaceLayoutNode({
          kind: "pane",
          nodeId: "00000000-0000-4000-8000-000000000611",
          paneId: String(firstPaneId),
          surface: tab(0),
        })}
        mode="chat"
        renderSurface={(surface) => surface.title}
        {...states}
      />
    );
    const name = (title: string) => screen.getByRole("tab", { name: new RegExp(`^${title}`) });
    const { rerender } = render(drawn(String(firstPaneId)));
    // The person is looking at this one, so that it finished is no news.
    expect(name("Thread 0")).toHaveAccessibleName("Thread 0");
    expect(name("Thread 1")).toHaveAccessibleName("Thread 1, working");
    expect(name("README.md")).toHaveAccessibleName("README.md");
    expect(name("Thread 2")).toHaveAccessibleName("Thread 2, needs you: permission");
    expect(name("Thread 3")).toHaveAccessibleName("Thread 3, failed");
    rerender(drawn(String(secondPaneId)));
    expect(name("Thread 0")).toHaveAccessibleName("Thread 0, finished");
  });
});

describe("SplitWorkspace", () => {
  it("keeps a restored file closable even when it is the only content tab", async () => {
    const user = userEvent.setup();
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "code-file",
        id: "00000000-0000-4000-8000-000000000613",
        mode: "code",
        threadId: "00000000-0000-4000-8000-000000000614",
        title: "README.md",
        relativePath: "README.md",
      },
    });
    const onCloseContentTab = vi.fn();
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={layout}
        onCloseContentTab={onCloseContentTab}
        renderSurface={() => <p>File content</p>}
      />,
    );
    expect(screen.getByRole("tab", { name: "README.md" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Close README.md" }));
    expect(onCloseContentTab).toHaveBeenCalledWith(
      firstPaneId,
      "00000000-0000-4000-8000-000000000613",
    );
  });

  it("keeps the current pane surface visible when remembered content is stale", () => {
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-0000-0000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "code-file",
        id: "00000000-0000-0000-0000-000000000613",
        mode: "code",
        threadId: "00000000-0000-0000-0000-000000000614",
        title: "Current file",
        relativePath: "current-file.ts",
      },
    });
    const contentTabs = new Map([
      [
        firstPaneId,
        [
          {
            kind: "code-file",
            id: "00000000-0000-0000-0000-000000000631",
            mode: "code",
            threadId: "00000000-0000-0000-0000-000000000632",
            title: "Closed file",
            relativePath: "closed-file.ts",
          },
          {
            kind: "code-file",
            id: "00000000-0000-0000-0000-000000000633",
            mode: "code",
            threadId: "00000000-0000-0000-0000-000000000634",
            title: "Another closed file",
            relativePath: "another-closed-file.ts",
          },
        ] as never,
      ],
    ]);
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        contentTabs={contentTabs}
        layout={layout}
        renderSurface={(surface) => surface.title}
      />,
    );

    expect(screen.getByRole("tab", { name: "Current file" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: "Closed file" })).not.toBeInTheDocument();
  });

  it.each([
    ["chat", "Welcome to Chat", "New thread"],
    ["work", "Welcome to Work", "New thread"],
    ["code", "Welcome to Code", "New thread"],
    ["code", "New task", "New thread"],
    ["work", "Welcome to Code", "Welcome to Code"],
    ["chat", "Second", "Second"],
  ])("presents the %s welcome pane %s as %s", (mode, title, label) => {
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "welcome",
        id: "00000000-0000-4000-8000-000000000613",
        mode,
        title,
      },
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={layout}
        renderSurface={() => <p>Composer</p>}
      />,
    );
    expect(screen.getByRole("region", { name: `Workspace pane: ${label}` })).toBeVisible();
    if (title !== label) expect(screen.queryByText(title)).not.toBeInTheDocument();
  });

  it.each([false, true])(
    "says nothing of this computer on a thread pane, keeping provider marks for its tabs (multiple tabs: %s)",
    (multiple) => {
      const handlers = splitCallbacks();
      const layout = decodeWorkspaceLayoutNode({
        kind: "pane",
        nodeId: "00000000-0000-4000-8000-000000000611",
        paneId: String(firstPaneId),
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000613",
          mode: "chat",
          threadId: "00000000-0000-4000-8000-000000000614",
          title: "A thread",
        },
      });
      if (layout.kind !== "pane") throw new Error("Expected a pane");
      const other = decodeWorkspaceLayoutNode({
        kind: "pane",
        nodeId: "00000000-0000-4000-8000-000000000621",
        paneId: String(firstPaneId),
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000623",
          mode: "chat",
          threadId: "00000000-0000-4000-8000-000000000624",
          title: "Another thread",
        },
      });
      if (other.kind !== "pane") throw new Error("Expected a pane");
      render(
        <SplitWorkspace
          {...handlers}
          layout={layout}
          {...(multiple
            ? { contentTabs: new Map([[firstPaneId, [layout.surface, other.surface]]]) }
            : {})}
          providerByThreadId={
            new Map([
              [
                "00000000-0000-4000-8000-000000000614",
                { displayName: "Claude", driverKind: "claude" },
              ],
            ])
          }
          renderSurface={(surface) => surface.title}
          showProviderIcons
          contextLabel="repro-work"
        />,
      );

      const handle = screen.getByTitle(/Drag to move or split$/);
      // This computer is the usual one, so nothing says it.
      expect(within(handle).queryByRole("img", { name: /^Runs on/ })).toBeNull();
      if (multiple) {
        // The bar is tabs alone; the Project moves to the handle's tooltip.
        expect(within(handle).queryByText("repro-work")).toBeNull();
        expect(handle).toHaveAttribute("title", "repro-work · Drag to move or split");
        expect(screen.getByRole("tab", { name: "A thread" })).toContainElement(
          screen.getByTitle("Claude"),
        );
      } else {
        // The composer names the model; the title row no longer repeats it.
        expect(screen.queryByTitle("Claude")).not.toBeInTheDocument();
        expect(within(handle).getByText("A thread")).toBeVisible();
        expect(within(handle).getByText("repro-work")).toBeVisible();
      }
      expect(screen.getByRole("region", { name: "Workspace pane: A thread" })).toBeVisible();
    },
  );

  it("names the remote host a thread runs on, and says so even when the host is unnamed", () => {
    const threadId = "00000000-0000-4000-8000-000000000614";
    const hostId = "22222222-3333-4444-8555-666666666666";
    const surface = {
      kind: "thread",
      id: "00000000-0000-4000-8000-000000000613",
      mode: "code",
      threadId,
      title: "Remote change",
      hostId,
    };
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface,
    });
    const { rerender } = render(
      <SplitWorkspace
        {...splitCallbacks()}
        environmentNames={new Map([[hostId, "Studio devbox"]])}
        layout={layout}
        paneFactsByThreadId={new Map([[threadId, { projectName: "Octant" }]])}
        renderSurface={(tab) => tab.title}
      />,
    );

    expect(screen.getByRole("img", { name: "Runs on Studio devbox" })).toBeVisible();
    expect(screen.queryByRole("img", { name: "Runs on this computer" })).not.toBeInTheDocument();
    // The Project leads the breadcrumb before the title.
    expect(screen.getByText("Octant")).toHaveClass("workspace-pane__context-name");
    // The thread's title is a name in navigation, the Project beside it is meta.
    const title = screen.getByText("Remote change", { selector: ".workspace-pane__title" });
    expect(title).toHaveClass("oct-nav-name");
    expect(title).not.toHaveClass("oct-page-title");

    rerender(
      <SplitWorkspace {...splitCallbacks()} layout={layout} renderSurface={(tab) => tab.title} />,
    );
    expect(screen.getByRole("img", { name: "Runs on a remote host" })).toBeVisible();
  });

  /** What the header of a split's thread says at its right end, the pane in use being the other one. */
  function restingState(states: Partial<SplitWorkspaceProps>) {
    const { container } = render(
      <SplitWorkspace
        {...splitCallbacks()}
        activePaneId={firstPaneId}
        layout={restingSplit(checkoutThreadTab())}
        mode="chat"
        renderSurface={(surface) => surface.title}
        {...states}
      />,
    );
    const header = container.querySelector(
      `[data-workspace-pane-id="${String(secondPaneId)}"] .workspace-pane__header`,
    );
    return header?.querySelector<HTMLElement>(".workspace-pane__status") ?? null;
  }
  const { threadId: besideId } = checkoutThreadTab();

  it("says Working at the end of a split thread's header while its turn runs, and nothing else", () => {
    const state = restingState({ runningThreadIds: new Set([besideId]) });
    // The host says a turn is executing but not when it began, so the header
    // claims no elapsed time.
    expect(state).toHaveTextContent(/^Working$/);
    expect(state).toHaveAttribute("title", "Working");
    // It stands after the free run, not in the handle beside the title.
    expect(state?.previousElementSibling).toHaveClass("workspace-pane__window-drag-space");
  });

  it.each(["approval", "user-input"] as const)(
    "says Needs you at the end of a split thread's header when it asks for %s",
    (ask) => {
      const state = restingState({ waitingThreadAsks: new Map([[besideId, ask]]) });
      expect(state).toHaveTextContent(/^Needs you$/);
      expect(state?.querySelector("[data-tone]")).toHaveAttribute("data-tone", "held");
      // It states the wait; it has no spinner to suggest work is going on.
      expect(state?.querySelector(".octant-spinner")).toBeNull();
    },
  );

  it.each([
    ["unread", "Finished"],
    ["failed", "Failed"],
    ["limited", "Limited"],
  ] as const)("says how a turn ended in a pane one is not in: %s", (ended, word) => {
    expect(restingState({ endedThreadStates: new Map([[besideId, ended]]) })).toHaveTextContent(
      new RegExp(`^${word}$`, "u"),
    );
  });

  it("does not repeat how a turn ended in the pane in use, whose thread shows it", () => {
    expect(
      restingState({
        activePaneId: secondPaneId,
        endedThreadStates: new Map([[besideId, "failed"]]),
      }),
    ).toBeNull();
  });

  it("leaves the state of a thread with the window to itself to its card, its last line and the sidebar", () => {
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={decodeWorkspaceLayoutNode({
          kind: "pane",
          nodeId: "00000000-0000-4000-8000-000000000611",
          paneId: String(firstPaneId),
          surface: checkoutThreadTab(),
        })}
        renderSurface={(surface) => surface.title}
        waitingThreadAsks={new Map([[besideId, "approval"]])}
      />,
    );
    expect(screen.queryByText("Needs you")).toBeNull();
  });

  it("shows a thread's new title on a pane that was opened under its old one", () => {
    const threadId = "00000000-0000-4000-8000-000000000614";
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "thread",
        id: "00000000-0000-4000-8000-000000000613",
        mode: "code",
        threadId,
        title: "Faster issue validation",
      },
    });
    const { rerender } = render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={layout}
        liveThreadTitles={new Map([[threadId, "Faster issue validation"]])}
        renderSurface={() => <p>Transcript</p>}
      />,
    );
    expect(screen.getByTitle("Drag to move or split")).toHaveTextContent("Faster issue validation");

    rerender(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={layout}
        liveThreadTitles={new Map([[threadId, "Validate issues in the background"]])}
        renderSurface={() => <p>Transcript</p>}
      />,
    );
    expect(screen.getByTitle("Drag to move or split")).toHaveTextContent(
      "Validate issues in the background",
    );
    expect(screen.queryByText("Faster issue validation")).not.toBeInTheDocument();
  });

  it("claims no environment for a surface that is not a thread", () => {
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        contextLabel="Octant"
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );

    expect(screen.queryByRole("img", { name: /^Runs on/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Octant")).not.toBeInTheDocument();
  });

  it("claims no environment for a Browser utility opened for a thread", () => {
    // A Browser tab optionally carries the threadId it was opened for
    // (BrowserWorkspaceTab), but the tab itself is a utility, not the
    // thread's own pane, so it must not pick up the thread's mark.
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "browser",
        id: "00000000-0000-4000-8000-000000000613",
        mode: "code",
        title: "Browser",
        threadId: "00000000-0000-4000-8000-000000000614",
      },
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={layout}
        renderSurface={(surface) => surface.title}
      />,
    );

    expect(screen.queryByRole("img", { name: /^Runs on/ })).not.toBeInTheDocument();
  });

  it("opens the pull request a pane tab names in the dock", async () => {
    const user = userEvent.setup();
    const onSelectPullRequest = vi.fn();
    const threadId = "00000000-0000-4000-8000-000000000614";
    const summary = decodeThreadBoardPullRequestSummary({
      identity: {
        projectId: "10000000-0000-4000-8000-000000000001",
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 917,
      },
      title: "Faster issue validation",
      state: "open",
      checks: "failing",
      review: "pending",
      mergeability: "mergeable",
      freshness: "fresh",
      readyToMerge: false,
    });
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "thread",
        id: "00000000-0000-4000-8000-000000000613",
        mode: "code",
        threadId,
        title: "Faster issue validation",
      },
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={layout}
        onSelectPullRequest={onSelectPullRequest}
        paneFactsByThreadId={new Map([[threadId, { pullRequest: summary }]])}
        renderSurface={(surface) => surface.title}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Pull request #917 · Open" }));
    expect(onSelectPullRequest).toHaveBeenCalledWith(summary.identity);
  });

  it("opens an inline checks popover from the pane header without opening the pull request", async () => {
    const user = userEvent.setup();
    const onSelectPullRequest = vi.fn();
    const threadId = "00000000-0000-4000-8000-000000000614";
    const summary = decodeThreadBoardPullRequestSummary({
      identity: {
        projectId: "10000000-0000-4000-8000-000000000001",
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 917,
      },
      title: "Faster issue validation",
      state: "open",
      checks: "pending",
      checkCounts: { passed: 3, total: 5 },
      checkRuns: [
        {
          name: "web tests",
          state: "pending",
          detailsUrl: "https://github.com/octant/octant/actions/runs/917/job/1",
        },
        {
          name: "server tests",
          state: "pending",
          detailsUrl: "https://github.com/octant/octant/actions/runs/917/job/2",
        },
        { name: "lint", state: "success" },
      ],
      review: "approved",
      mergeability: "mergeable",
      freshness: "fresh",
      readyToMerge: false,
    });
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "thread",
        id: "00000000-0000-4000-8000-000000000613",
        mode: "code",
        threadId,
        title: "Faster issue validation",
      },
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={layout}
        onSelectPullRequest={onSelectPullRequest}
        paneFactsByThreadId={new Map([[threadId, { pullRequest: summary }]])}
        renderSurface={(surface) => surface.title}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Checks for pull request #917: 2 of 5 running" }),
    );
    expect(onSelectPullRequest).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", {
      name: "Some checks haven't completed yet",
    });
    expect(within(dialog).getByText("2 of 5 running")).toBeVisible();
    expect(within(dialog).getByText("web tests")).toBeVisible();
  });

  it("does not offer Terminal or Browser as Code pane add-tab surfaces", () => {
    const layout = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "thread",
        id: "00000000-0000-4000-8000-000000000613",
        mode: "code",
        threadId: "00000000-0000-4000-8000-000000000614",
        title: "Implementation",
      },
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={layout}
        mode="code"
        renderSurface={(surface) => surface.title}
      />,
    );

    expect(screen.queryByRole("button", { name: "Add tab" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Terminal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Browser" })).not.toBeInTheDocument();
  });

  it("marks the focused pane and puts pane operations in a keyboard disclosure", async () => {
    const user = userEvent.setup();
    const handlers = splitCallbacks();
    render(
      <SplitWorkspace
        {...handlers}
        focusedPaneId={firstPaneId}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );

    expect(screen.getByRole("region", { name: "Workspace pane: First" })).toHaveAttribute(
      "data-focused",
      "true",
    );
    expect(screen.getByRole("region", { name: "Workspace pane: Second" })).toHaveAttribute(
      "data-focused",
      "false",
    );
    expect(screen.queryByRole("menuitem", { name: "Show all panes" })).not.toBeInTheDocument();

    await openPaneMenu(user, "First");
    // A focused pane is presented alone, so splitting it now would land hidden.
    expect(screen.queryByRole("menuitem", { name: "Split right" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitem", { name: "Show all panes" }));
    expect(handlers.onClearFocus).toHaveBeenCalledOnce();
  });

  it("tells assistive technology when the pane header's own menu is open", async () => {
    const user = userEvent.setup();
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );

    const header = screen
      .getByRole("region", { name: "Workspace pane: First" })
      .querySelector<HTMLElement>(".workspace-pane__header")!;
    expect(header).toHaveAttribute("aria-haspopup", "menu");
    expect(header).toHaveAttribute("aria-expanded", "false");

    await openPaneMenu(user, "First");

    // A header that keeps reporting `false` here says the menu is closed while
    // it is open, which misleads a screen reader rather than informing it.
    expect(header).toHaveAttribute("aria-expanded", "true");
  });

  it("closes an inactive pane without first activating and moving its header", async () => {
    const user = userEvent.setup();
    const handlers = splitCallbacks();
    render(
      <SplitWorkspace
        {...handlers}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Close Second" }));
    expect(handlers.onClosePane).toHaveBeenCalledWith(secondPaneId);
    expect(handlers.onActivatePane).not.toHaveBeenCalled();
  });

  it("offers focus, split, and close from a right-click over the pane's header", async () => {
    const user = userEvent.setup();
    const handlers = splitCallbacks();
    render(
      <SplitWorkspace
        {...handlers}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );

    await openPaneMenu(user, "Second");
    // Every row of the menu has its icon, so the names start on one line.
    for (const row of await screen.findAllByRole("menuitem")) {
      expect(row.querySelector("svg"), row.textContent ?? "").not.toBeNull();
    }
    await user.click(await screen.findByRole("menuitem", { name: "Focus this pane" }));
    expect(handlers.onFocus).toHaveBeenCalledWith(secondPaneId);

    await openPaneMenu(user, "Second");
    await user.click(await screen.findByRole("menuitem", { name: "Split down" }));
    expect(handlers.onSplitPane).toHaveBeenCalledWith(secondPaneId, "vertical", "after");

    await openPaneMenu(user, "Second");
    await user.click(await screen.findByRole("menuitem", { name: "Split right" }));
    expect(handlers.onSplitPane).toHaveBeenCalledWith(secondPaneId, "horizontal", "after");

    await openPaneMenu(user, "Second");
    await user.click(await screen.findByRole("menuitem", { name: "Close pane" }));
    expect(handlers.onClosePane).toHaveBeenCalledWith(secondPaneId);
  });

  it("puts a thread's header controls beside its title, and nothing in other panes", () => {
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
        threadHeader={(surface) =>
          "title" in surface && surface.title === "Second" ? (
            <WorkerOfStrip coordinatorTitle="Backlog" onBack={vi.fn()} />
          ) : undefined
        }
      />,
    );
    expect(screen.getAllByText("Worker of Backlog")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Back to coordinator" })).toHaveLength(1);
  });

  it("ends a thread pane's header with its own controls, after its title", async () => {
    const user = userEvent.setup();
    const tools = paneTools({ sidePanelShown: false });
    render(
      <PaneDockToolsContext.Provider value={tools}>
        <SplitWorkspace
          {...splitCallbacks()}
          activePaneId={firstPaneId}
          layout={decodeWorkspaceLayoutNode({
            kind: "pane",
            nodeId: "00000000-0000-4000-8000-000000000611",
            paneId: String(firstPaneId),
            surface: checkoutThreadTab(),
          })}
          mode="code"
          renderSurface={(surface) => surface.title}
        />
      </PaneDockToolsContext.Provider>,
    );
    const pane = screen.getByRole("region", { name: "Workspace pane: Code task" });
    const header = pane.querySelector<HTMLElement>(".workspace-pane__header");
    if (header === null) throw new Error("Expected the pane's header");
    const lead = header.querySelector(":scope > .workspace-pane__lead");
    const controls = header.querySelector(".workspace-pane__header-tools");
    expect(lead?.lastElementChild).toBe(controls);
    expect(headerControls(pane)).toEqual(["Environment", "Show bottom panel", "Show side panel"]);
    // The tools open from the side panel's +, so the header names none of them.
    expect(within(header).queryByRole("button", { name: "Files" })).toBeNull();
    expect(within(header).queryByRole("toolbar")).toBeNull();

    const side = within(header).getByRole("button", { name: "Show side panel" });
    await user.click(side);
    expect(tools.onTogglePanel).toHaveBeenCalledWith("side", side);
  });

  it("offers a text thread and a checkout thread a place in their header for their own menu, before the panel toggles", () => {
    function ThreadMenu() {
      const place = useContext(ThreadHeaderActionsContext);
      if (place === undefined) return <span>No place offered</span>;
      return place === null
        ? null
        : createPortal(<button type="button">Thread actions</button>, place);
    }
    const single = (surface: object) =>
      decodeWorkspaceLayoutNode({
        kind: "pane",
        nodeId: "00000000-0000-4000-8000-000000000611",
        paneId: String(firstPaneId),
        surface,
      });
    const { rerender } = render(
      <PaneDockToolsContext.Provider
        value={paneTools({ environment: false, sidePanelShown: false })}
      >
        <SplitWorkspace
          {...splitCallbacks()}
          activePaneId={firstPaneId}
          layout={single(chatTab(0))}
          mode="chat"
          renderSurface={() => <ThreadMenu />}
        />
      </PaneDockToolsContext.Provider>,
    );
    const pane = screen.getByRole("region", { name: "Workspace pane: Chat 0" });
    const place = within(pane)
      .getByRole("button", { name: "Thread actions" })
      .closest(".workspace-pane__thread-actions");
    expect(place?.parentElement).toBe(pane.querySelector(".workspace-pane__lead"));
    expect(place?.nextElementSibling).toBe(pane.querySelector(".workspace-pane__header-tools"));

    rerender(
      <PaneDockToolsContext.Provider
        value={paneTools({ environment: false, sidePanelShown: false })}
      >
        <SplitWorkspace
          {...splitCallbacks()}
          activePaneId={firstPaneId}
          layout={single(checkoutThreadTab())}
          mode="code"
          renderSurface={() => <ThreadMenu />}
        />
      </PaneDockToolsContext.Provider>,
    );
    // A checkout thread's Share as link, Export and Hand off stand in the same place.
    expect(screen.queryByText("No place offered")).toBeNull();
    const codePane = screen.getByRole("region", { name: "Workspace pane: Code task" });
    const codePlace = within(codePane)
      .getByRole("button", { name: "Thread actions" })
      .closest(".workspace-pane__thread-actions");
    expect(codePlace?.parentElement).toBe(codePane.querySelector(".workspace-pane__lead"));
    expect(codePlace?.nextElementSibling).toBe(
      codePane.querySelector(".workspace-pane__header-tools"),
    );
  });

  it("keeps every button for the pane in use, and gives the other its × alone", () => {
    function ThreadMenu() {
      const place = useContext(ThreadHeaderActionsContext);
      if (place === undefined) return <span>No place offered</span>;
      return place === null
        ? null
        : createPortal(<button type="button">Thread actions</button>, place);
    }
    const split = (activePaneId: PaneId) => (
      <PaneDockToolsContext.Provider value={paneTools({ sidePanelShown: false })}>
        <SplitWorkspace
          {...splitCallbacks()}
          activePaneId={activePaneId}
          layout={restingSplit(checkoutThreadTab())}
          mode="chat"
          renderSurface={() => <ThreadMenu />}
        />
      </PaneDockToolsContext.Provider>
    );
    const buttons = (name: string) =>
      within(
        screen
          .getByRole("region", { name: `Workspace pane: ${name}` })
          .querySelector<HTMLElement>(".workspace-pane__header")!,
      )
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    const { rerender } = render(split(firstPaneId));
    const inUse = ["Thread actions", "Environment", "Show bottom panel", "Show side panel"];
    expect(buttons("Chat 0")).toEqual([...inUse, "Close Chat 0"]);
    expect(buttons("Code task")).toEqual(["Close Code task"]);
    // A thread without a place would draw its menu on a row of its own.
    expect(screen.queryByText("No place offered")).toBeNull();

    rerender(split(secondPaneId));
    expect(buttons("Chat 0")).toEqual(["Close Chat 0"]);
    expect(buttons("Code task")).toEqual([...inUse, "Close Code task"]);
  });

  it("tells the message box of a pane one is not in to rest, with whose thread it is, and no other", () => {
    const provider = { displayName: "Claude", driverKind: "claude-code" };
    const rests = new Map<string, unknown>();
    function Box(props: { readonly title: string }) {
      rests.set(props.title, useContext(ComposerRestContext));
      return null;
    }
    const split = (props: Partial<SplitWorkspaceProps>) => (
      <SplitWorkspace
        {...splitCallbacks()}
        activePaneId={firstPaneId}
        layout={restingSplit(checkoutThreadTab())}
        mode="chat"
        providerByThreadId={new Map([[besideId, provider]])}
        renderSurface={(surface) => <Box title={surface.title} />}
        {...props}
      />
    );
    const { rerender } = render(split({}));
    expect(rests.get("Chat 0")).toBeUndefined();
    expect(rests.get("Code task")).toEqual({ provider });
    // Provider marks can be turned off; the line is the same without one.
    rerender(split({ showProviderIcons: false }));
    expect(rests.get("Code task")).toEqual({ provider: undefined });
    rerender(split({ activePaneId: secondPaneId }));
    expect(rests.get("Chat 0")).toEqual({ provider: undefined });
    expect(rests.get("Code task")).toBeUndefined();
  });

  it("draws controls in the focused pane only when the other pane shows no thread", () => {
    // Settings in both panes: neither a thread nor a start screen, whose
    // header ends with the draft's Environment alone.
    const settingsPane = (paneId: string, nodeId: string, id: string, title: string) => ({
      kind: "pane",
      nodeId,
      paneId,
      surface: { kind: "settings", id, title },
    });
    const layout = decodeWorkspaceLayoutNode({
      kind: "split",
      nodeId: splitNodeId,
      orientation: "horizontal",
      ratio: 0.5,
      first: settingsPane(
        String(firstPaneId),
        "00000000-0000-4000-8000-000000000611",
        "00000000-0000-4000-8000-000000000974",
        "First",
      ),
      second: settingsPane(
        String(secondPaneId),
        "00000000-0000-4000-8000-000000000621",
        "00000000-0000-4000-8000-000000000975",
        "Second",
      ),
    });
    render(
      <PaneDockToolsContext.Provider value={paneTools()}>
        <SplitWorkspace
          {...splitCallbacks()}
          activePaneId={firstPaneId}
          layout={layout}
          renderSurface={(surface) => surface.title}
        />
      </PaneDockToolsContext.Provider>,
    );
    expect(document.querySelectorAll(".workspace-pane__header-tools")).toHaveLength(1);
    expect(
      headerControls(screen.getByRole("region", { name: "Workspace pane: First" })),
    ).not.toHaveLength(0);
  });

  it("adds a thread's coordinator items to its pane's header menu, and nothing to other panes", async () => {
    const user = userEvent.setup();
    const onSetCoordinator = vi.fn();
    const onSetMessageWake = vi.fn();
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
        threadMenuItems={(surface) =>
          "title" in surface && surface.title === "Second" ? (
            <ThreadCoordinatorMenuItems
              actions={{ onSetCoordinator, onSetMessageWake }}
              thread={{ threadId: "thread-two", title: "Second", coordinator: true }}
            />
          ) : undefined
        }
      />,
    );

    await openPaneMenu(user, "Second");
    await user.click(await screen.findByRole("menuitem", { name: "Stop coordinating" }));
    expect(onSetCoordinator).toHaveBeenCalledWith("thread-two", false);
    await openPaneMenu(user, "Second");
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "Wake when a message arrives" }),
    );
    expect(onSetMessageWake).toHaveBeenCalledWith("thread-two", true);

    await openPaneMenu(user, "First");
    await screen.findByRole("menuitem", { name: "Close pane" });
    expect(screen.queryByRole("menuitem", { name: "Stop coordinating" })).toBeNull();
  });

  it("activates whichever pane a pointer lands in", () => {
    const handlers = splitCallbacks();
    render(
      <SplitWorkspace
        {...handlers}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );

    const secondPanel = screen
      .getByRole("region", { name: "Workspace pane: Second" })
      .querySelector(".workspace-pane__panel")!;
    fireEvent.pointerDown(secondPanel);
    expect(handlers.onActivatePane).toHaveBeenCalledWith(secondPaneId);
  });

  it("gives exactly one pane a visible and accessible active state", () => {
    const handlers = splitCallbacks();
    const { rerender } = render(
      <SplitWorkspace
        {...handlers}
        activePaneId={firstPaneId}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );

    const first = screen.getByRole("region", { name: "Workspace pane: First" });
    const second = screen.getByRole("region", { name: "Workspace pane: Second" });
    expect(first).toHaveAttribute("data-active", "true");
    expect(first).toHaveAttribute("aria-current", "true");
    expect(second).toHaveAttribute("data-active", "false");
    expect(second).not.toHaveAttribute("aria-current");
    expect(
      screen
        .getAllByRole("region", { name: /Workspace pane:/ })
        .filter((pane) => pane.getAttribute("aria-current")),
    ).toHaveLength(1);

    rerender(
      <SplitWorkspace
        {...handlers}
        activePaneId={secondPaneId}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );
    expect(screen.getByRole("region", { name: "Workspace pane: First" })).toHaveAttribute(
      "data-active",
      "false",
    );
    expect(screen.getByRole("region", { name: "Workspace pane: Second" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("activates whichever pane receives keyboard input", () => {
    const handlers = splitCallbacks();
    render(
      <SplitWorkspace
        {...handlers}
        layout={splitLayout()}
        renderSurface={(surface) => <button type="button">Write in {surface.title}</button>}
      />,
    );

    fireEvent.keyDown(screen.getByRole("button", { name: "Write in Second" }), { key: "a" });
    expect(handlers.onActivatePane).toHaveBeenCalledWith(secondPaneId);
  });

  it("leaves a pane header's empty run to the window, and its breadcrumb, its tabs and its controls to the person", () => {
    const { contentTabs } = threeChatTabs();
    render(
      <PaneDockToolsContext.Provider value={paneTools()}>
        <SplitWorkspace {...splitCallbacks()} layout={splitLayout()} renderSurface={() => null} />
        <SplitWorkspace
          {...splitCallbacks()}
          contentTabs={contentTabs}
          layout={restingSplit(chatTab(5))}
          mode="chat"
          renderSurface={() => null}
        />
      </PaneDockToolsContext.Provider>,
    );

    const headers = [...document.querySelectorAll(".workspace-pane__header")];
    expect(headers.map((header) => header.getAttribute("data-header-kind"))).toEqual([
      "title",
      "title",
      "tabs",
      "title",
    ]);
    for (const header of headers) {
      expect(header.querySelector("button")).not.toBeNull();
      // Each control subtracts its own box from the window's one drag layer,
      // and nothing as wide as the header does, so the run between them drags.
      expect(controlsTheWindowTakes(header)).toEqual([]);
      expect(runsTheWindowMisses(header)).toEqual([]);
      // The layer is the shell's; the header adds no region of its own.
      expect(header).not.toHaveClass("window-drag-region");
      expect(header.querySelector(".window-drag-region")).toBeNull();
      // A pane is picked up by its breadcrumb.
      expect(header.querySelector(".workspace-pane__grip")).toHaveClass("window-no-drag");
    }
    // And a tab by the whole of its chip, with the close it holds.
    const chips = [...document.querySelectorAll(".workspace-pane__header .content-tab")];
    expect(chips).toHaveLength(3);
    for (const chip of chips) expect(chip).toHaveClass("window-no-drag");
  });

  it("keeps the splitter keyboard-operable inside a quiet hit target", () => {
    const handlers = splitCallbacks();
    const { container } = render(
      <SplitWorkspace
        {...handlers}
        layout={splitLayout("horizontal", 0.5)}
        renderSurface={(surface) => surface.title}
      />,
    );

    const resize = screen.getByRole("slider", { name: "Resize split" });
    expect(resize.closest("label")).toHaveClass("workspace-split__resize");
    fireEvent.change(resize, { target: { value: "0.6" } });
    fireEvent.keyUp(resize, { key: "ArrowRight", target: { value: "0.6" } });
    expect(handlers.onPreviewResize).toHaveBeenCalledWith(splitNodeId, 0.6);
    expect(handlers.onCommitResize).toHaveBeenCalledWith(splitNodeId, 0.6);
    expect(screen.getAllByRole("region", { name: /Workspace pane:/ })).toHaveLength(2);
    expect(screen.getAllByRole("slider", { name: "Resize split" })).toHaveLength(1);
    expect(container.querySelector(".workspace-split--contextual")).not.toBeInTheDocument();
  });

  it("measures repeated pointer resizes against the full split instead of the narrow gutter", () => {
    const handlers = splitCallbacks();
    render(
      <SplitWorkspace
        {...handlers}
        layout={splitLayout("horizontal", 0.5)}
        renderSurface={(surface) => surface.title}
      />,
    );

    const split = screen.getByRole("group", { name: "horizontal workspace split" });
    const resize = screen.getByRole("slider", { name: "Resize split" }).closest("label")!;
    Object.assign(split, { getBoundingClientRect: () => rect(0, 0, 800, 600) });
    Object.assign(resize, {
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
      setPointerCapture: vi.fn(),
    });

    fireEvent.pointerDown(resize, { button: 0, clientX: 400, pointerId: 41 });
    fireEvent.pointerMove(resize, { clientX: 520, pointerId: 41 });
    expect(handlers.onPreviewResize).toHaveBeenLastCalledWith(splitNodeId, 0.65);
    fireEvent.pointerUp(resize, { clientX: 520, pointerId: 41 });
    expect(handlers.onCommitResize).toHaveBeenLastCalledWith(splitNodeId, 0.65);

    fireEvent.pointerDown(resize, { button: 0, clientX: 520, pointerId: 42 });
    fireEvent.pointerMove(resize, { clientX: 360, pointerId: 42 });
    expect(handlers.onPreviewResize).toHaveBeenLastCalledWith(splitNodeId, 0.45);
    fireEvent.pointerUp(resize, { clientX: 360, pointerId: 42 });
    expect(handlers.onCommitResize).toHaveBeenLastCalledWith(splitNodeId, 0.45);
  });

  it("restores the committed ratio on Escape and permits a fresh resize", () => {
    const handlers = splitCallbacks();
    render(
      <SplitWorkspace
        {...handlers}
        layout={splitLayout("horizontal", 0.5)}
        renderSurface={(surface) => surface.title}
      />,
    );

    const split = screen.getByRole("group", { name: "horizontal workspace split" });
    const resize = screen.getByRole("slider", { name: "Resize split" }).closest("label")!;
    Object.assign(split, { getBoundingClientRect: () => rect(0, 0, 800, 600) });

    fireEvent.pointerDown(resize, { button: 0, clientX: 400, pointerId: 43 });
    fireEvent.pointerMove(resize, { clientX: 520, pointerId: 43 });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(handlers.onPreviewResize).toHaveBeenLastCalledWith(splitNodeId, 0.5);
    expect(handlers.onCommitResize).not.toHaveBeenCalled();

    fireEvent.pointerDown(resize, { button: 0, clientX: 400, pointerId: 44 });
    fireEvent.pointerMove(resize, { clientX: 480, pointerId: 44 });
    fireEvent.pointerUp(resize, { clientX: 480, pointerId: 44 });
    expect(handlers.onCommitResize).toHaveBeenCalledOnce();
    expect(handlers.onCommitResize).toHaveBeenCalledWith(splitNodeId, 0.6);
  });

  it("renders orientation and preview ratio as geometry and commits resize only on release", () => {
    const callbacks = splitCallbacks();
    const { rerender } = render(
      <SplitWorkspace
        {...callbacks}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
      />,
    );
    const horizontal = screen.getByRole("group", { name: "horizontal workspace split" });
    expect(horizontal).toHaveStyle({
      display: "grid",
      gridTemplateColumns: "minmax(0, 0.3fr) auto minmax(0, 0.7fr)",
      height: "100%",
      minHeight: "0",
      minWidth: "0",
      width: "100%",
    });

    const resize = screen.getByRole("slider", { name: "Resize split" });
    expect(resize).toHaveClass("workspace-split__resize-input");
    fireEvent.change(resize, { target: { value: "0.7" } });
    expect(callbacks.onPreviewResize).toHaveBeenCalledWith(splitNodeId, 0.7);
    expect(callbacks.onCommitResize).not.toHaveBeenCalled();

    rerender(
      <SplitWorkspace
        {...callbacks}
        layout={splitLayout("vertical", 0.6)}
        renderSurface={(surface) => surface.title}
      />,
    );
    const vertical = screen.getByRole("group", { name: "vertical workspace split" });
    expect(vertical).toHaveStyle({
      display: "grid",
      gridTemplateRows: "minmax(0, 0.6fr) auto minmax(0, 0.4fr)",
    });
    Object.assign(vertical, {
      getBoundingClientRect: () => ({ height: 600, left: 0, top: 0, width: 800 }),
    });
    const verticalResize = screen.getByRole("slider", { name: "Resize split" }).closest("label")!;
    fireEvent.pointerDown(verticalResize, { button: 0, clientY: 360, pointerId: 51 });
    fireEvent.pointerMove(verticalResize, { clientY: 420, pointerId: 51 });
    fireEvent.pointerUp(verticalResize, { clientY: 420, pointerId: 51 });
    expect(callbacks.onCommitResize).toHaveBeenCalledWith(splitNodeId, 0.7);
  });

  it("disables edge docking when the workspace-wide pane limit is reached", () => {
    const handlers = splitCallbacks();
    const { container } = render(
      <SplitWorkspace
        {...handlers}
        layout={splitLayout()}
        renderSurface={(surface) => surface.title}
        totalWorkspacePaneCount={8}
      />,
    );

    expect(
      container.querySelector(`[data-workspace-pane-id="${String(secondPaneId)}"]`),
    ).toHaveAttribute("data-workspace-can-split", "false");
    expect(screen.queryByRole("button", { name: "Split right" })).not.toBeInTheDocument();
  });

  it("starts a grip drag after the pointer threshold and commits one directional drop", () => {
    const onDrop = vi.fn();
    const { container } = render(<DragWorkspace layout={splitLayout()} onDrop={onDrop} />);
    const grips = prepareDragGeometry(container);

    fireEvent.pointerDown(grips[0]!, { button: 0, clientX: 50, clientY: 16, pointerId: 7 });
    fireEvent.pointerMove(grips[0]!, { clientX: 53, clientY: 18, pointerId: 7 });
    expect(onDrop).not.toHaveBeenCalled();
    fireEvent.pointerMove(grips[0]!, { clientX: 410, clientY: 300, pointerId: 7 });
    expect(screen.getByRole("status")).toHaveTextContent(/Split left and open First/i);
    fireEvent.pointerUp(grips[0]!, { clientX: 410, clientY: 300, pointerId: 7 });

    expect(onDrop).toHaveBeenCalledOnce();
    const [source, destination] = onDrop.mock.calls[0]!;
    expect(source).toMatchObject({ paneId: firstPaneId, title: "First" });
    expect(destination).toEqual({ kind: "edge", targetPaneId: secondPaneId, edge: "left" });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("moves a thread pane when the drag starts on the mark of another computer", () => {
    const onDrop = vi.fn();
    const split = splitLayout();
    if (split.kind !== "split" || split.first.kind !== "pane") throw new Error("Expected a split");
    const layout = decodeWorkspaceLayoutNode({
      kind: "split",
      nodeId: split.nodeId,
      orientation: split.orientation,
      ratio: split.ratio,
      first: {
        kind: "pane",
        nodeId: split.first.nodeId,
        paneId: split.first.paneId,
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000613",
          mode: "work",
          threadId: "00000000-0000-4000-8000-000000000614",
          title: "Quarterly notes",
          hostId: "studio",
        },
      },
      second: split.second,
    });
    const { container } = render(<DragWorkspace layout={layout} onDrop={onDrop} />);
    prepareDragGeometry(container);
    const mark = screen.getByRole("img", { name: /^Runs on/ });

    fireEvent.pointerDown(mark, { button: 0, clientX: 20, clientY: 16, pointerId: 9 });
    fireEvent.pointerMove(mark, { clientX: 410, clientY: 300, pointerId: 9 });
    expect(screen.getByRole("status")).toHaveTextContent(/Split left and open Quarterly notes/i);
    fireEvent.pointerUp(mark, { clientX: 410, clientY: 300, pointerId: 9 });

    expect(onDrop).toHaveBeenCalledOnce();
    expect(onDrop.mock.calls[0]?.[0]).toMatchObject({
      paneId: firstPaneId,
      title: "Quarterly notes",
    });
  });

  it("chooses a Project view from the header without picking the pane up", () => {
    const onDrop = vi.fn();
    const onSelect = vi.fn();
    const split = splitLayout();
    if (split.kind !== "split" || split.first.kind !== "pane") throw new Error("Expected a split");
    const layout = decodeWorkspaceLayoutNode({
      kind: "split",
      nodeId: split.nodeId,
      orientation: split.orientation,
      ratio: split.ratio,
      first: {
        kind: "pane",
        nodeId: split.first.nodeId,
        paneId: split.first.paneId,
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000971",
          projectId: "00000000-0000-4000-8000-000000000972",
          mode: "code",
          title: "Octant",
        },
      },
      second: split.second,
    });
    const { container } = render(
      <DragWorkspace
        layout={layout}
        onDrop={onDrop}
        projectViews={(surface) =>
          surface.kind === "project" ? (
            <ProjectViewsSwitch current="overview" onSelect={onSelect} />
          ) : null
        }
      />,
    );
    prepareDragGeometry(container);
    const conversation = screen.getByRole("button", { name: "Conversation" });

    // The switch stands in the pane's drag handle, and names no drag itself.
    expect(conversation.closest(".workspace-pane__grip")).not.toBeNull();
    expect(screen.getByRole("navigation", { name: "Project views" })).toHaveAttribute("title", "");
    fireEvent.pointerDown(conversation, { button: 0, clientX: 80, clientY: 16, pointerId: 11 });
    fireEvent.pointerMove(conversation, { clientX: 600, clientY: 300, pointerId: 11 });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.pointerUp(conversation, { clientX: 600, clientY: 300, pointerId: 11 });
    fireEvent.click(conversation);

    expect(onDrop).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledWith("conversation");
  });

  it("cancels an active grip drag on Escape without committing", () => {
    const onDrop = vi.fn();
    const { container } = render(<DragWorkspace layout={splitLayout()} onDrop={onDrop} />);
    const grips = prepareDragGeometry(container);

    fireEvent.pointerDown(grips[0]!, { button: 0, clientX: 50, clientY: 16, pointerId: 8 });
    fireEvent.pointerMove(grips[0]!, { clientX: 600, clientY: 300, pointerId: 8 });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(grips[0]!, { clientX: 600, clientY: 300, pointerId: 8 });

    expect(onDrop).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  describe("the active thread's actions", () => {
    const dev = decodeProjectAction({
      id: crypto.randomUUID(),
      name: "Dev",
      command: "bun run dev",
      directory: ".",
    });

    function renderSplit(children: React.ReactNode) {
      return render(
        <>
          <SplitWorkspace
            {...splitCallbacks()}
            activePaneId={secondPaneId}
            layout={restingSplit(checkoutThreadTab())}
            mode="code"
            renderSurface={(surface) => surface.title}
          />
          {children}
        </>,
      );
    }
    const projectActions = <ProjectActionButtons actions={[dev]} onRun={vi.fn()} />;

    it("puts the Project actions in the active thread's header, and in no other pane's", () => {
      renderSplit(projectActions);
      const active = screen.getByRole("region", { name: "Workspace pane: Code task" });
      const resting = screen.getByRole("region", { name: "Workspace pane: Chat 0" });
      const header = active.querySelector(".workspace-pane__header")!;

      const group = screen.getByRole("group", { name: "Project actions" });
      const actions = header.querySelector(".workspace-pane__actions");
      expect(actions).not.toBeNull();
      expect(actions).toContainElement(group);
      // After the title and the thread's own controls, before the drag space.
      const title = within(header as HTMLElement).getByText("Code task");
      expect(
        title.compareDocumentPosition(actions!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      const space = header.querySelector(".workspace-pane__window-drag-space")!;
      expect(
        actions!.compareDocumentPosition(space) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(resting.querySelector(".workspace-pane__actions")).toBeNull();
    });

    it("draws the Project actions in the active thread's header and on the Project's own page, and in no other pane's header", () => {
      const surfaces = [
        {
          kind: "project" as const,
          id: "00000000-0000-4000-8000-000000000971",
          projectId: "00000000-0000-4000-8000-000000000972",
          mode: "code" as const,
          title: "Octant",
        },
        {
          kind: "settings" as const,
          id: "00000000-0000-4000-8000-000000000973",
          title: "Settings",
        },
      ];
      for (const surface of surfaces) {
        const { unmount } = render(
          <>
            <SplitWorkspace
              {...splitCallbacks()}
              activePaneId={secondPaneId}
              layout={restingSplit(surface)}
              mode="code"
              renderSurface={(tab) => tab.title}
            />
            {projectActions}
          </>,
        );
        // A split gives every pane a header, yet only a thread's holds the places.
        expect(document.querySelector(".workspace-pane__actions")).toBeNull();
        expect(screen.queryByRole("group", { name: "Project actions" })).toBeNull();
        unmount();
      }
    });

    it("hands the places to the pane that becomes active, and takes them from the one that rests", () => {
      const { rerender } = renderSplit(projectActions);
      expect(
        within(screen.getByRole("region", { name: "Workspace pane: Code task" })).getByRole(
          "group",
          {
            name: "Project actions",
          },
        ),
      ).toBeInTheDocument();
      rerender(
        <>
          <SplitWorkspace
            {...splitCallbacks()}
            activePaneId={firstPaneId}
            layout={restingSplit(checkoutThreadTab())}
            mode="code"
            renderSurface={(surface) => surface.title}
          />
          {projectActions}
        </>,
      );
      expect(
        within(screen.getByRole("region", { name: "Workspace pane: Chat 0" })).getByRole("group", {
          name: "Project actions",
        }),
      ).toBeInTheDocument();
      expect(screen.getAllByRole("group", { name: "Project actions" })).toHaveLength(1);
    });
  });
});

describe("a thread header that runs out of room", () => {
  let observers: Array<() => void> = [];
  let free = 200;
  let truncated = false;

  beforeEach(() => {
    observers = [];
    free = 200;
    truncated = false;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        #callback: () => void;
        constructor(callback: () => void) {
          this.#callback = callback;
        }
        observe() {
          observers.push(this.#callback);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    // jsdom lays nothing out: a button is 80px wide, the Project's name 60px,
    // and the header's spare room and its title's truncation are what the
    // test says they are.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const width = this.matches("[data-slot='button']")
        ? 80
        : this.matches(".workspace-pane__context-name")
          ? 60
          : 0;
      return { width, height: 28, left: 0, right: width, top: 0, bottom: 28 } as DOMRect;
    });
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches(".workspace-pane__title") && truncated ? 300 : 100;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches(".workspace-pane__window-drag-space") ? free : 100;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // @ts-expect-error The test's own accessors, removed with the prototype's.
    delete HTMLElement.prototype.scrollWidth;
    // @ts-expect-error As above.
    delete HTMLElement.prototype.clientWidth;
  });

  const dev = (name: string) =>
    decodeProjectAction({
      id: crypto.randomUUID(),
      name,
      command: `bun run ${name.toLowerCase()}`,
      directory: ".",
    });
  const resize = () => act(() => observers.forEach((notify) => notify()));

  it("gives way in order: the actions fold, then the Project's name drops to its mark, then the title truncates, and back in reverse", () => {
    render(
      <>
        <SplitWorkspace
          {...splitCallbacks()}
          activePaneId={secondPaneId}
          contextLabel="Octant"
          layout={restingSplit(checkoutThreadTab())}
          mode="code"
          renderSurface={(surface) => surface.title}
        />
        <ProjectActionButtons actions={["Run", "Test", "Dev"].map(dev)} onRun={vi.fn()} />
      </>,
    );
    const pane = screen.getByRole("region", { name: "Workspace pane: Code task" });
    const header = pane.querySelector<HTMLElement>(".workspace-pane__header")!;
    const group = () => within(pane).getByRole("group", { name: "Project actions" });
    const inline = () =>
      within(group())
        .getAllByRole("button")
        .map((button) => button.textContent);
    const nameFolded = () => header.dataset["nameFolded"] === "true";
    expect(inline()).toEqual(["Run", "Test", "Dev"]);
    expect(nameFolded()).toBe(false);

    // The free run is gone and the title would truncate: actions go first,
    // one at a time, and the name stays while any action stands inline.
    truncated = true;
    resize();
    // Their menu has no word: "More" says less than the title it would take
    // the room from.
    expect(inline()).toEqual(["Run", "Test", ""]);
    expect(nameFolded()).toBe(false);
    resize();
    expect(inline()).toEqual(["Run", ""]);
    expect(nameFolded()).toBe(false);
    resize();
    expect(inline()).toEqual([""]);
    expect(nameFolded()).toBe(false);

    // Only with no action inline does the name drop, and its mark stays.
    resize();
    expect(nameFolded()).toBe(true);
    expect(header.querySelector(".workspace-pane__context .project-mark")).not.toBeNull();
    expect(within(header).getByText("Code task")).toBeVisible();
    expect(within(header).getByText("Code task")).toHaveAttribute("tabindex", "0");
    resize();
    expect(nameFolded()).toBe(true);
    expect(inline()).toEqual([""]);

    // Coming back: the name needs its width, the gap and a margin over.
    truncated = false;
    free = 60 + 8;
    resize();
    expect(within(header).getByText("Code task")).not.toHaveAttribute("tabindex");
    expect(nameFolded()).toBe(true);
    free = 200;
    resize();
    expect(nameFolded()).toBe(false);
    // An action returns only while the name is shown, so not in that pass.
    expect(inline()).toEqual([""]);
    resize();
    expect(inline()).toEqual(["Run", ""]);
    expect(nameFolded()).toBe(false);
  });

  it("drops the Project's name to its mark where the Project has no actions", () => {
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        activePaneId={secondPaneId}
        contextLabel="Octant"
        layout={restingSplit(checkoutThreadTab())}
        mode="code"
        renderSurface={(surface) => surface.title}
      />,
    );
    const header = document.querySelector<HTMLElement>(
      '[data-workspace-pane-id="' + String(secondPaneId) + '"] .workspace-pane__header',
    )!;
    truncated = true;
    resize();
    expect(header.dataset["nameFolded"]).toBe("true");
  });

  it("keeps the Project's name folded where the free run the header keeps leaves the handle no room for it", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const width = this.matches(".workspace-pane__context-name") ? 40 : 0;
      return { width, height: 28, left: 0, right: width, top: 0, bottom: 28 } as DOMRect;
    });
    let handle = 100;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches(".workspace-pane__grip") ? handle : 0;
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        activePaneId={secondPaneId}
        contextLabel="Octant"
        layout={restingSplit(checkoutThreadTab())}
        mode="code"
        renderSurface={(surface) => surface.title}
      />,
    );
    const header = document.querySelector<HTMLElement>(
      '[data-workspace-pane-id="' + String(secondPaneId) + '"] .workspace-pane__header',
    )!;
    const lead = header.querySelector<HTMLElement>(".workspace-pane__lead")!;
    // The lead is 100px wide here and keeps a fifth of it free.
    lead.style.setProperty("--pane-free-run", "24px");
    truncated = true;
    resize();
    expect(header.dataset["nameFolded"]).toBe("true");
    // The run between the title and the tools is wide, but none of it is the
    // handle's: unfolded there, the name would be cut and fold again at once.
    truncated = false;
    free = 200;
    handle = 80;
    resize();
    expect(header.dataset["nameFolded"]).toBe("true");
    handle = 20;
    resize();
    expect(header.dataset["nameFolded"]).toBeUndefined();
  });
});

function DragWorkspace(props: {
  readonly layout: WorkspaceLayoutNode;
  readonly onDrop: (
    source: WorkspaceSurfaceDragSource,
    destination: WorkspaceSurfaceDropDestination,
  ) => void;
  readonly projectViews?: SplitWorkspaceProps["projectViews"];
}) {
  const drag: WorkspaceSurfaceDragHandle = useWorkspaceSurfaceDrag({ onDrop: props.onDrop });
  const { drag: _stub, ...handlers } = splitCallbacks();
  return (
    <SplitWorkspace
      {...handlers}
      drag={drag}
      layout={props.layout}
      {...(props.projectViews === undefined ? {} : { projectViews: props.projectViews })}
      renderSurface={(surface) => surface.title}
    />
  );
}

/** Gives the root and both panes real geometry, and returns the pane grips. */
function prepareDragGeometry(container: HTMLElement): NodeListOf<HTMLElement> {
  const root = container.querySelector<HTMLElement>(".workspace-root")!;
  const panes = container.querySelectorAll<HTMLElement>("[data-workspace-pane-id]");
  Object.assign(root, { getBoundingClientRect: () => rect(0, 0, 800, 600) });
  Object.assign(panes[0]!, { getBoundingClientRect: () => rect(0, 0, 400, 600) });
  Object.assign(panes[1]!, { getBoundingClientRect: () => rect(400, 0, 400, 600) });
  const grips = container.querySelectorAll<HTMLElement>(".workspace-pane__grip");
  Object.assign(grips[0]!, {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
  });
  return grips;
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    bottom: top + height,
    height,
    left,
    right: left + width,
    top,
    width,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

/** Right-clicks a pane's header, which is where its own actions live. */
async function openPaneMenu(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
): Promise<void> {
  const header = screen
    .getByRole("region", { name: `Workspace pane: ${title}` })
    .querySelector<HTMLElement>(".workspace-pane__header")!;
  await user.pointer({ target: header, keys: "[MouseRight]" });
}

describe("SplitWorkspace in a window showing several Projects", () => {
  const workTab = (index: number) => ({
    kind: "thread" as const,
    id: `00000000-0000-4000-8000-00000000070${String(index)}`,
    threadId: `00000000-0000-4000-8000-00000000071${String(index)}`,
    mode: "work" as const,
    title: `Work thread ${String(index)}`,
  });
  const otherProjectId = "00000000-0000-4000-8000-000000000720";
  const layout = decodeWorkspaceLayoutNode({
    kind: "split",
    nodeId: splitNodeId,
    orientation: "horizontal",
    ratio: 0.5,
    first: {
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: workTab(0),
    },
    second: {
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000621",
      paneId: String(secondPaneId),
      surface: workTab(1),
      context: { host: "local", mode: "work", projectId: otherProjectId, boundRoot: "/other" },
    },
  });

  it("names a Project's page by its Project alone, with its views where a thread's title stands", () => {
    const projectId = "00000000-0000-4000-8000-000000000972";
    const page = decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: String(firstPaneId),
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000971",
        projectId,
        mode: "code",
        title: "Octant",
      },
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={page}
        mode="code"
        projectNamesById={new Map([[projectId, "Octant"]])}
        projectViews={(surface) =>
          surface.kind === "project" ? <nav aria-label="Project views" /> : null
        }
        renderSurface={() => "The page"}
      />,
    );

    // The Project's name stands once, where a thread's header names its
    // Project, so the row does not shift between a thread and its Project. No
    // title repeats it and no separator follows it; the views take that place.
    const grip = document.querySelector<HTMLElement>(".workspace-pane__grip");
    expect(grip).not.toBeNull();
    if (grip === null) return;
    expect(within(grip).getAllByText("Octant")).toHaveLength(1);
    expect(within(grip).getByText("Octant")).toHaveClass("workspace-pane__context-name");
    expect(grip.querySelector(".workspace-pane__title")).toBeNull();
    expect(grip.querySelector(".workspace-pane__crumb")).toBeNull();
    expect(within(grip).getByRole("navigation", { name: "Project views" })).toBeInTheDocument();
  });

  it("names each pane's own Project, never the lead's for the other pane", () => {
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        contextLabel="Lead notes"
        layout={layout}
        mode="work"
        projectNamesById={new Map([[otherProjectId, "Other notes"]])}
        renderSurface={(surface) => surface.title}
      />,
    );
    const lead = screen.getByRole("region", { name: "Workspace pane: Lead notes, Work thread 0" });
    const other = screen.getByRole("region", {
      name: "Workspace pane: Other notes, Work thread 1",
    });
    expect(within(lead).getByText("Lead notes")).toBeInTheDocument();
    expect(within(other).getByText("Other notes")).toBeInTheDocument();
    expect(within(other).queryByText("Lead notes")).toBeNull();
    expect(document.querySelectorAll('[data-mixed-projects="true"]')).toHaveLength(2);
  });

  it("marks only the true top-left pane across nested splits", () => {
    const thirdPaneId = decodePaneId("00000000-0000-4000-8000-000000000632");
    const nestedLayout = decodeWorkspaceLayoutNode({
      kind: "split",
      nodeId: "00000000-0000-4000-8000-000000000630",
      orientation: "horizontal",
      ratio: 0.6,
      first: {
        kind: "split",
        nodeId: splitNodeId,
        orientation: "horizontal",
        ratio: 0.5,
        first: {
          kind: "pane",
          nodeId: "00000000-0000-4000-8000-000000000611",
          paneId: String(firstPaneId),
          surface: chatTab(0),
        },
        second: {
          kind: "pane",
          nodeId: "00000000-0000-4000-8000-000000000621",
          paneId: String(secondPaneId),
          surface: chatTab(1),
        },
      },
      second: {
        kind: "pane",
        nodeId: "00000000-0000-4000-8000-000000000631",
        paneId: String(thirdPaneId),
        surface: chatTab(2),
      },
    });
    render(
      <SplitWorkspace
        {...splitCallbacks()}
        layout={nestedLayout}
        mode="chat"
        renderSurface={(surface) => surface.title}
      />,
    );
    const markedPanes = document.querySelectorAll('.workspace-pane[data-top-left-pane="true"]');
    expect(markedPanes).toHaveLength(1);
    expect(markedPanes[0]).toHaveAttribute("data-workspace-pane-id", String(firstPaneId));
    expect(
      document.querySelector(`[data-workspace-pane-id="${String(thirdPaneId)}"]`),
    ).not.toHaveAttribute("data-top-left-pane");
  });
});
