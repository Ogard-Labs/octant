import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  CoordinatorMenu,
  CoordinatorWorkerCards,
  CoordinatorWorkersPanelSlot,
  CoordinatorWorkersToggle,
  WorkerOfStrip,
} from "./CoordinatorWorkersPanel";
import CoordinatorWorkersPanel from "./CoordinatorWorkersSidePanel";
import type { CoordinatorWorkerRow } from "./coordinatorWorkerPanel";

const NOW = Date.parse("2026-11-15T12:00:00.000Z");
const menuProps = {
  thread: { threadId: "c", title: "Backlog", coordinator: true, messageWake: true },
  actions: {},
  serverUrl: "http://127.0.0.1:1",
  windowCapability: "cap",
  onOpenModelRouting: vi.fn(),
};

function row(id: string, state: CoordinatorWorkerRow["state"], extra = {}): CoordinatorWorkerRow {
  return {
    threadId: id,
    title: `Worker ${id}`,
    projectId: "p" as never,
    state,
    modelLabel: "Sonnet 5.5",
    updatedAt: "2026-11-15T11:00:00.000Z",
    ...extra,
  };
}

describe("the coordinator's Workers panel", () => {
  const rows = [
    row("ask", "needs-you"),
    row("run", "working"),
    row("quiet", "idle"),
    row("pr", "in-review", {
      pullRequest: { identity: { number: 12 }, state: "open", checks: "passing" },
    }),
    row("d1", "done"),
    row("d2", "done"),
  ];

  it("puts decisions first and names the state once above each group's titles, models and times", async () => {
    const onOpenWorker = vi.fn();
    const onSelectPullRequest = vi.fn();
    render(
      <CoordinatorWorkersPanel
        coordinatorThreadId="c"
        coordinatorTitle="Backlog"
        now={NOW}
        onSelectPullRequest={onSelectPullRequest}
        source={{ rows, onOpenWorker }}
      />,
    );
    const panel = screen.getByRole("complementary", { name: "Workers of Backlog" });
    expect(
      within(panel)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Needs you · 1", "Working · 2", "In review · 1", "Done · 2"]);
    expect(within(panel).getByRole("button", { name: /Worker quiet/ })).toHaveTextContent("Idle");
    const askRow = within(panel).getByRole("button", { name: /Worker ask/ });
    expect(askRow).not.toHaveTextContent("Needs you");
    expect(askRow).toHaveAccessibleDescription("Needs you · 1");
    expect(askRow).toHaveTextContent("Sonnet 5.5");
    expect(askRow).toHaveTextContent("1h ago");
    await userEvent.click(within(panel).getByRole("button", { name: "Pull request #12 · Open" }));
    expect(onSelectPullRequest).toHaveBeenCalledWith(expect.objectContaining({ threadId: "pr" }));
    // Done is folded until asked for.
    expect(within(panel).queryByRole("button", { name: /Worker d1/ })).toBeNull();

    await userEvent.click(within(panel).getByRole("button", { name: "Show more" }));
    await userEvent.click(within(panel).getByRole("button", { name: /Worker d1/ }));
    expect(onOpenWorker).toHaveBeenCalledWith("d1");
  });

  it("shows the review flow a worker was started with on its row, after the model, and nothing on a row without one", () => {
    render(
      <CoordinatorWorkersPanel
        coordinatorThreadId="c"
        coordinatorTitle="Backlog"
        now={NOW}
        source={{
          rows: [row("flow", "working", { flow: "Security" }), row("plain", "working")],
          onOpenWorker: vi.fn(),
        }}
      />,
    );
    const panel = screen.getByRole("complementary", { name: "Workers of Backlog" });
    const withFlow = within(panel).getByRole("button", { name: /Worker flow/ });
    expect(withFlow).toHaveTextContent("Sonnet 5.5Review flow: Security1h ago");
    expect(within(withFlow).getByTitle("Review flow: Security")).toHaveTextContent("Security");
    const plain = within(panel).getByRole("button", { name: /Worker plain/ });
    expect(plain).not.toHaveTextContent("Review flow");
    expect(plain).toHaveTextContent("Sonnet 5.51h ago");
  });

  it("keeps Workers visible and offers conditions, limits, wake and model routing in the Coordinator menu", async () => {
    const user = userEvent.setup();
    const onEditCoordinatorBounds = vi.fn();
    const onSetMessageWake = vi.fn();
    const onOpenModelRouting = vi.fn();
    render(
      <>
        <CoordinatorWorkersToggle coordinatorThreadId="c" needsYouCount={1} workerCount={3} />
        <CoordinatorMenu
          {...menuProps}
          actions={{ onEditCoordinatorBounds, onSetMessageWake }}
          doneWhenCount={2}
          onOpenModelRouting={onOpenModelRouting}
        />
      </>,
    );
    expect(screen.getByRole("button", { name: /Workers.*1 need you/ })).toBeVisible();
    expect(screen.queryByText(/Done when|Playbooks/)).toBeNull();
    const trigger = screen.getByRole("button", { name: "Coordinator" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    const menu = await screen.findByRole("menu", { name: "Coordinator" });
    const doneWhen = within(menu).getByRole("menuitem", { name: /Limits and Done when.*2/ });
    await waitFor(() => expect(doneWhen).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(onEditCoordinatorBounds).toHaveBeenCalledWith("c");
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.click(trigger);
    const wake = await screen.findByRole("menuitemcheckbox", {
      name: "Wake when a message arrives",
    });
    expect(wake).toBeChecked();
    await user.click(wake);
    expect(onSetMessageWake).toHaveBeenCalledWith("c", false);
    await user.click(await screen.findByRole("menuitem", { name: /Model routing/ }));
    expect(onOpenModelRouting).toHaveBeenCalledOnce();
  });

  it("keeps the board designation's Playbooks and wake switch without offering personal limits or conditions", async () => {
    const user = userEvent.setup();
    render(
      <CoordinatorMenu
        {...menuProps}
        thread={{ ...menuProps.thread, planner: true }}
        actions={{ onEditCoordinatorBounds: vi.fn(), onSetMessageWake: vi.fn() }}
        doneWhenCount={2}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Coordinator" }));
    const menu = await screen.findByRole("menu", { name: "Coordinator" });
    expect(within(menu).getByRole("menuitem", { name: "Playbooks" })).toBeVisible();
    expect(within(menu).getByRole("menuitemcheckbox")).toBeChecked();
    expect(within(menu).queryByText(/Done when|Coordinator limits|Stop coordinating/)).toBeNull();
  });

  it("opens Playbooks from the menu and gives focus back to Coordinator when the dialog closes", async () => {
    const user = userEvent.setup();
    // The dialog's read fails here; the dialog still opens and closes.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    render(<CoordinatorMenu {...menuProps} />);
    const trigger = screen.getByRole("button", { name: "Coordinator" });
    await user.click(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Playbooks" }));
    // The dialog loads on first open; on a loaded Mac that import took longer
    // than findByRole's default second (2026-12-14).
    const dialog = await screen.findByRole("dialog", { name: "Playbooks" }, { timeout: 10_000 });
    await user.click(within(dialog).getByRole("button", { name: "Close playbooks" }));
    expect(screen.queryByRole("dialog", { name: "Playbooks" })).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
    vi.unstubAllGlobals();
  });

  it("opens from the pane header's Workers button, says who needs you, and closes", async () => {
    render(
      <>
        <CoordinatorWorkersToggle coordinatorThreadId="toggle" needsYouCount={2} workerCount={5} />
        <CoordinatorWorkersPanelSlot
          coordinatorThreadId="toggle"
          coordinatorTitle="Backlog"
          source={{ rows, onOpenWorker: vi.fn() }}
        />
      </>,
    );
    const button = screen.getByRole("button", { name: /Workers/ });
    expect(button).toHaveTextContent("5");
    expect(button).toHaveAccessibleName(/2 need you/);
    expect(screen.queryByRole("complementary")).toBeNull();
    await userEvent.click(button);
    expect(await screen.findByRole("complementary", { name: "Workers of Backlog" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Close Workers" }));
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});

describe("worker cards in the coordinator's transcript", () => {
  it("follows the worker's live state and opens it", async () => {
    const onOpenWorker = vi.fn();
    const { rerender } = render(
      <CoordinatorWorkerCards onOpenWorker={onOpenWorker} rows={[row("w", "working")]} />,
    );
    const card = screen.getByRole("button", { name: "Worker Worker w, Working" });
    expect(card).toHaveTextContent("Sonnet 5.5");

    rerender(<CoordinatorWorkerCards onOpenWorker={onOpenWorker} rows={[row("w", "needs-you")]} />);
    await userEvent.click(screen.getByRole("button", { name: "Worker Worker w, Needs you" }));
    expect(onOpenWorker).toHaveBeenCalledWith("w");
  });
});

describe("a worker's pane header", () => {
  it("names its coordinator and offers the way back", async () => {
    const onBack = vi.fn();
    render(<WorkerOfStrip coordinatorTitle="Backlog" onBack={onBack} />);
    expect(screen.getByRole("img", { name: "Worker of Backlog" })).toBeVisible();
    expect(screen.getByText("Worker of Backlog")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Back to coordinator" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});
