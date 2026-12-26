import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import { usePublishThreadTaskList } from "../transcript/threadTaskLists";
import type { DockToolButton } from "./dockToolButtonsModel";
import type { ChatThreadNavigationItem } from "./navigationModel";
import { SidePanelEmptyPicker } from "./SidePanelTabBar";
import { useDockToolStates, type DockLiveThread } from "./useDockToolStates";

afterEach(cleanup);

const threadId = "10000000-0000-4000-8000-000000000001";
const projectId = "20000000-0000-4000-8000-000000000001";
const identity = {
  projectId: projectId as never,
  repositoryOwner: "acme",
  repositoryName: "storefront",
  number: 42,
};

const LABELS = {
  terminal: "Terminal",
  review: "Review",
  tasks: "Tasks",
  agents: "Agents",
  files: "Files",
} as const;
const tools = (["terminal", "review", "tasks", "agents", "files"] as const).map(
  (id): DockToolButton => ({
    id,
    label: LABELS[id],
    pressed: false,
    open: false,
    press: { kind: "open" },
    tabIds: [],
    menu: [],
  }),
);

const tasks: ThreadTaskProgress = {
  running: true,
  tasks: [
    { id: "1", state: "completed", summary: "Read the failing test" },
    { id: "2", state: "running", summary: "Fix the parser" },
    { id: "3", state: "pending", summary: "Write the test" },
  ],
};

const row: ChatThreadNavigationItem = {
  threadId,
  projectId,
  title: "Fix the parser",
  runningTerminalCount: 1,
  runningSubagentCount: 2,
  pullRequests: {
    items: [{ identity, title: "Speed up the storefront", state: "open" }],
    more: 0,
  } as never,
};

function board(changed: object) {
  return vi.fn(async () => ({ cards: [{ threadId, changedFiles: changed }] }) as never);
}

function Launcher(props: {
  readonly thread: DockLiveThread | undefined;
  readonly counting?: boolean;
  readonly tasks?: ThreadTaskProgress;
}) {
  usePublishThreadTaskList(threadId, props.tasks);
  const live = useDockToolStates(props.thread, props.counting ?? true);
  return (
    <SidePanelEmptyPicker
      onChoose={vi.fn()}
      references={live.pullRequests}
      states={live.states}
      tools={tools}
    />
  );
}

describe("the launcher's live words", () => {
  it("says what is going on in each tool and lists the thread's own pull request", async () => {
    const onOpenPullRequest = vi.fn();
    const loadBoard = board({ kind: "observed", freshness: "current", changedPathCount: 4 });
    render(
      <Launcher
        tasks={tasks}
        thread={{ threadId, row, loadBoard, changeRevision: 1, onOpenPullRequest }}
      />,
    );
    const launcher = screen.getByRole("region", { name: "Open a tool" });
    const tool = (name: string) => within(launcher).getByRole("button", { name });
    await waitFor(() => expect(tool("Review 4 files")).toBeVisible());
    expect(tool("Terminal running")).toBeVisible();
    expect(tool("Tasks 2 open")).toBeVisible();
    expect(tool("Agents 2 working")).toBeVisible();
    // A tool with nothing going on says nothing.
    expect(tool("Files")).toBeVisible();
    await userEvent.click(tool("#42 Speed up the storefront"));
    expect(onOpenPullRequest).toHaveBeenCalledWith(identity, "Speed up the storefront");
  });

  it("leads with the common tools and the live ones, and folds the rest behind More tools", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    const button = (id: DockToolButton["id"], label: string): DockToolButton => ({
      ...tools[0]!,
      id,
      label,
    });
    render(
      <SidePanelEmptyPicker
        onChoose={onChoose}
        states={{ tasks: "2 open" }}
        tools={[
          button("terminal", "Terminal"),
          button("tasks", "Tasks"),
          button("tests", "Tests"),
          button("vitals", "Vitals"),
          button("desktop", "Desktop"),
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Terminal" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Tasks 2 open" })).toBeVisible();
    // Three tools have nothing going on, so they wait behind one row.
    const more = screen.getByRole("button", { name: "More tools 3" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Tests" })).toBeNull();
    await user.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Devices")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Tests" }));
    expect(onChoose).toHaveBeenCalledWith("tests");
  });

  it("counts changed files only while the launcher shows, and leaves out a count it cannot trust", async () => {
    const quiet = { threadId, changeRevision: 1, onOpenPullRequest: vi.fn() };
    const unread = board({ kind: "observed", freshness: "current", changedPathCount: 4 });
    const { rerender } = render(
      <Launcher counting={false} thread={{ ...quiet, row, loadBoard: unread }} />,
    );
    expect(unread).not.toHaveBeenCalled();

    const stale = board({ kind: "observed", freshness: "stale", changedPathCount: 4 });
    rerender(<Launcher thread={{ ...quiet, row, loadBoard: stale }} />);
    await waitFor(() => expect(stale).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Review" })).toBeVisible();
  });

  it("stays a plain list of tools while the window holds nothing about the thread", () => {
    render(<Launcher thread={undefined} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(
      expect.arrayContaining(["TerminalT", "ReviewR", "FilesF"]),
    );
    expect(screen.queryByText("Pull request")).toBeNull();
  });
});
