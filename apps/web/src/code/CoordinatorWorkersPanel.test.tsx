import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  CoordinatorWorkerCards,
  CoordinatorWorkersPanelSlot,
  CoordinatorWorkersToggle,
  WorkerOfStrip,
} from "./CoordinatorWorkersPanel";
import CoordinatorWorkersPanel from "./CoordinatorWorkersSidePanel";
import type { CoordinatorWorkerRow } from "./coordinatorWorkerPanel";

const NOW = Date.parse("2026-11-15T12:00:00.000Z");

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
    row("pr", "in-review", {
      pullRequest: { identity: { number: 12 }, state: "open", checks: "passing" },
    }),
    row("d1", "done"),
    row("d2", "done"),
  ];

  it("lists Needs you, Working, In review, then Done folded, with each row's title, state, model and time", async () => {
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
    ).toEqual(["Needs you · 1", "Working · 1", "In review · 1", "Done · 2"]);
    const askRow = within(panel).getByRole("button", { name: /Worker ask/ });
    expect(askRow).toHaveTextContent("Needs you");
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

  it("offers Playbooks only when it knows the host, and gives focus back when the dialog closes", async () => {
    const user = userEvent.setup();
    // The dialog's read fails here; the dialog still opens and closes.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    const panel = (playbookHost?: { serverUrl: string; windowCapability: string }) => (
      <CoordinatorWorkersPanel
        coordinatorThreadId="c"
        coordinatorTitle="Backlog"
        now={NOW}
        source={{ rows, onOpenWorker: vi.fn() }}
        {...(playbookHost === undefined ? {} : { playbookHost })}
      />
    );
    const { rerender } = render(panel());
    expect(screen.queryByRole("button", { name: "Playbooks" })).toBeNull();

    rerender(panel({ serverUrl: "http://127.0.0.1:1", windowCapability: "cap" }));
    const playbooks = screen.getByRole("button", { name: "Playbooks" });
    await user.click(playbooks);
    const dialog = await screen.findByRole("dialog", { name: "Playbooks" });
    await user.click(within(dialog).getByRole("button", { name: "Close playbooks" }));
    expect(screen.queryByRole("dialog", { name: "Playbooks" })).toBeNull();
    expect(playbooks).toHaveFocus();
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
