import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { decodeThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { RevealHiddenStepsContext } from "../transcript/revealHiddenSteps";
import {
  CoordinatorMenu,
  CoordinatorWorkerCards,
  CoordinatorWorkerGroup,
  CoordinatorWorkersPanelSlot,
  CoordinatorWorkersToggle,
  placeWorkerGroups,
  WorkerOfStrip,
  type CoordinatorModelRoutingSource,
} from "./CoordinatorWorkersPanel";
import CoordinatorWorkersPanel from "./CoordinatorWorkersSidePanel";
import type { CoordinatorWorkerRow } from "./coordinatorWorkerPanel";

const NOW = Date.parse("2026-11-15T12:00:00.000Z");
/** What the Model routing dialog reads: Settings with one Builder model, no Project choice, no flows. */
const modelRouting = (): CoordinatorModelRoutingSource => ({
  choices: undefined,
  client: {
    routing: async () => ({
      configuration: {
        slots: [
          {
            id: "default",
            candidates: [{ hostId: "h", providerInstanceId: "p", modelId: "scribe-1" }],
          },
        ],
        jobSlots: [],
      },
      version: 1,
      updatedAt: "2026-11-15T11:00:00.000Z",
    }),
    updateRouting: vi.fn(),
    projectRoutingState: async () => ({ override: null, version: 0 }),
  } as never,
  groups: [],
  hostId: "h",
  onEditInSettings: vi.fn(),
  onSave: vi.fn(async () => ({ status: "ok" as const })),
  projectId: "p",
  projectReviewFlowsOff: false,
  reviewFlowsClient: {
    read: async () =>
      ({
        kind: "review-flows",
        document: { flows: [], otherChecks: [] },
        version: 1,
        canChange: true,
      }) as never,
  },
});
const menuProps = {
  thread: { threadId: "c", title: "Backlog", coordinator: true, messageWake: true },
  actions: {},
  serverUrl: "http://127.0.0.1:1",
  windowCapability: "cap",
  modelRouting,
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
    row("end", "finished"),
    row("quiet", "idle"),
    row("pr", "in-review", {
      pullRequest: { identity: { number: 12 }, state: "open", checks: "passing" },
    }),
    row("d1", "settled"),
    row("d2", "settled"),
  ];

  it("keeps a row handed back in its place, so a second press takes no other one", () => {
    const onHandBack = vi.fn();
    const all = ["one", "two", "three"].map((id) => row(id, "idle", { directed: true }));
    const panel = (left: ReadonlyArray<CoordinatorWorkerRow>) => (
      <CoordinatorWorkersPanel
        coordinatorThreadId="c"
        coordinatorTitle="Backlog"
        now={NOW}
        source={{ rows: left, onOpenWorker: vi.fn(), onHandBack }}
      />
    );
    const { rerender } = render(panel(all));
    const places = () =>
      screen.getAllByRole("listitem").map((item) => within(item).getAllByRole("button")[0]);
    const button = (id: string) => screen.getByRole("button", { name: `Hand back Worker ${id}` });
    const press = (id: string) => fireEvent.click(button(id), { detail: 1 });
    press("one");
    rerender(panel(all.slice(1)));
    expect(places()).toHaveLength(3);
    expect(places()[0]).toHaveTextContent("Handed back");
    expect(button("one")).toBeDisabled();
    press("one");
    press("two");
    rerender(panel(all.slice(2)));
    expect(onHandBack.mock.calls).toEqual([["one"], ["two"]]);
    expect(places()[1]).toHaveTextContent("Worker two");
    // Once the pointer is elsewhere nothing can be hit by mistake.
    fireEvent.pointerLeave(screen.getByRole("complementary", { name: "Workers of Backlog" }));
    expect(places()).toHaveLength(1);
  });

  it("hands back only a thread a person put there, and combines no branch of it", async () => {
    const onHandBack = vi.fn();
    const shipped = { createdAt: "2026-11-15T10:01:00.000Z" };
    const mine = row("mine", "in-review", { ...shipped, directed: true });
    const started = row("started", "in-review", shipped);
    render(
      <CoordinatorWorkersPanel
        coordinatorThreadId="c"
        coordinatorTitle="Backlog"
        now={NOW}
        onPreviewBranches={vi.fn()}
        source={{ rows: [started, mine], onOpenWorker: vi.fn(), onHandBack }}
      />,
    );
    expect(screen.getByRole("button", { name: /^Worker mine/ })).toHaveTextContent("Added by you");
    expect(screen.getByRole("button", { name: /^Worker started/ })).not.toHaveTextContent(
      "Added by you",
    );
    expect(screen.queryByRole("button", { name: "Preview branches" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Hand back/ }));
    expect(onHandBack).toHaveBeenCalledExactlyOnceWith("mine");
    // It has no place in the transcript either: no turn there started it.
    const turns = [{ startedAt: "2026-11-15T10:00:00.000Z", endKey: "reply" }];
    const groups = placeWorkerGroups(
      { rows: [mine], onOpenWorker: vi.fn() },
      turns,
      new Set<string>(),
    );
    const { container } = render(
      <>
        {groups.afterRow("reply")}
        {groups.atEnd}
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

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
    ).toEqual([
      "Needs you · 1",
      "Working · 1",
      "Finished · 1",
      "Idle · 1",
      "In review · 1",
      "Settled · 2",
    ]);
    // The heading is the only place a state is named.
    expect(within(panel).getByRole("button", { name: /Worker quiet/ })).not.toHaveTextContent(
      "Idle",
    );
    const askRow = within(panel).getByRole("button", { name: /Worker ask/ });
    expect(askRow).not.toHaveTextContent("Needs you");
    expect(askRow).toHaveAccessibleDescription("Needs you · 1");
    expect(askRow).toHaveTextContent("Sonnet 5.5");
    expect(askRow).toHaveTextContent("1h ago");
    await userEvent.click(within(panel).getByRole("button", { name: "Pull request #12 · Open" }));
    expect(onSelectPullRequest).toHaveBeenCalledWith(expect.objectContaining({ threadId: "pr" }));
    // Settled is folded until asked for.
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

  it("says how far down its task list a worker is under its title, and nothing on one without a list", () => {
    render(
      <CoordinatorWorkersPanel
        coordinatorThreadId="c"
        coordinatorTitle="Backlog"
        now={NOW}
        source={{
          rows: [
            row("listed", "working", { progress: { count: "2 of 5", step: "Running the tests" } }),
            row("plain", "working"),
          ],
          onOpenWorker: vi.fn(),
        }}
      />,
    );
    const panel = screen.getByRole("complementary", { name: "Workers of Backlog" });
    expect(within(panel).getByRole("button", { name: /Worker listed/ })).toHaveTextContent(
      "Worker listed2 of 5 tasks done · Running the testsSonnet 5.51h ago",
    );
    expect(within(panel).getByRole("button", { name: /Worker plain/ })).toHaveTextContent(
      "Worker plainSonnet 5.51h ago",
    );
  });

  it("keeps Workers visible and offers conditions, limits, wake and model routing in the Coordinator menu", async () => {
    const user = userEvent.setup();
    const onEditCoordinatorBounds = vi.fn();
    const onSetMessageWake = vi.fn();
    render(
      <>
        <CoordinatorWorkersToggle coordinatorThreadId="c" needsYouCount={1} workerCount={3} />
        <CoordinatorMenu
          {...menuProps}
          actions={{ onEditCoordinatorBounds, onSetMessageWake }}
          doneWhenCount={2}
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
    expect(await screen.findByRole("menuitem", { name: "Model routing…" })).toBeVisible();
  });

  it("opens Model routing for this coordinator from the menu and gives focus back to Coordinator when the dialog closes", async () => {
    const user = userEvent.setup();
    render(<CoordinatorMenu {...menuProps} />);
    const trigger = screen.getByRole("button", { name: "Coordinator" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    const item = await screen.findByRole("menuitem", { name: "Model routing…" });
    item.focus();
    await user.keyboard("{Enter}");
    // The dialog loads on first open, as Playbooks does.
    const dialog = await screen.findByRole(
      "dialog",
      { name: "Model routing" },
      { timeout: 10_000 },
    );
    expect(dialog).toHaveAccessibleDescription(
      "The models and review flows Backlog and its workers use.",
    );
    expect(await within(dialog).findByRole("group", { name: "Builder" })).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Model routing" })).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("drops the menu, its Model routing item and an open dialog once the thread stops coordinating", async () => {
    const user = userEvent.setup();
    // A pane header draws the menu only while the thread's row says coordinator.
    const header = (coordinator: boolean) =>
      coordinator ? <CoordinatorMenu {...menuProps} /> : null;
    const { rerender } = render(header(true));
    await user.click(screen.getByRole("button", { name: "Coordinator" }));
    await user.click(await screen.findByRole("menuitem", { name: "Model routing…" }));
    await screen.findByRole("dialog", { name: "Model routing" }, { timeout: 10_000 });

    rerender(header(false));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Model routing" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Coordinator" })).toBeNull();
    expect(screen.queryByText(/Model routing/)).toBeNull();
  });

  it("offers Model routing alone on the Project conversation, where the dialog only shows what is in force", async () => {
    const user = userEvent.setup();
    render(
      <CoordinatorMenu
        {...menuProps}
        actions={{ onEditCoordinatorBounds: vi.fn(), onSetMessageWake: vi.fn() }}
        modelRouting={() => ({ ...modelRouting(), keepsNone: "project-conversation" })}
        routingOnly
      />,
    );
    await user.click(screen.getByRole("button", { name: "Coordinator" }));
    const menu = await screen.findByRole("menu", { name: "Coordinator" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Model routing…"]);
    expect(within(menu).queryByRole("menuitemcheckbox")).toBeNull();
    await user.click(within(menu).getByRole("menuitem", { name: "Model routing…" }));
    const dialog = await screen.findByRole(
      "dialog",
      { name: "Model routing" },
      { timeout: 10_000 },
    );
    expect(dialog).toHaveAccessibleDescription(
      "The Project conversation uses the Project's models and review flows. They are changed in Settings.",
    );
    expect(await within(dialog).findByRole("group", { name: "Builder" })).toBeVisible();
    expect(
      within(dialog).queryByRole("combobox", { name: /^Builder for this coordinator/ }),
    ).toBeNull();
  });

  it("opens Projects & folders from the Coordinator menu, and not on a Project conversation", async () => {
    const user = userEvent.setup();
    const onEditCoordinatorPlaces = vi.fn();
    const { rerender } = render(
      <CoordinatorMenu {...menuProps} actions={{ onEditCoordinatorPlaces }} />,
    );
    const open = async () => {
      await user.click(screen.getByRole("button", { name: "Coordinator" }));
      return await screen.findByRole("menu", { name: "Coordinator" });
    };
    await user.click(within(await open()).getByRole("menuitem", { name: "Projects & folders…" }));
    expect(onEditCoordinatorPlaces).toHaveBeenCalledExactlyOnceWith(menuProps.thread.threadId);
    rerender(<CoordinatorMenu {...menuProps} actions={{ onEditCoordinatorPlaces }} routingOnly />);
    expect(
      within(await open()).queryByRole("menuitem", { name: "Projects & folders…" }),
    ).toBeNull();
  });

  it("offers Limits and Done when beside Model routing on a Project conversation when allowWatches is set", async () => {
    const user = userEvent.setup();
    const onEditCoordinatorBounds = vi.fn();
    render(
      <CoordinatorMenu
        {...menuProps}
        actions={{ onEditCoordinatorBounds, onSetMessageWake: vi.fn() }}
        allowWatches
        doneWhenCount={2}
        modelRouting={() => ({ ...modelRouting(), keepsNone: "project-conversation" })}
        routingOnly
      />,
    );
    await user.click(screen.getByRole("button", { name: "Coordinator" }));
    const menu = await screen.findByRole("menu", { name: "Coordinator" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Limits and Done when (2)…", "Model routing…"]);
    await user.click(within(menu).getByRole("menuitem", { name: "Limits and Done when (2)…" }));
    expect(onEditCoordinatorBounds).toHaveBeenCalledWith("c");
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
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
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

  it("counts the finished tasks after the state of one that keeps a list", () => {
    render(
      <CoordinatorWorkerCards
        onOpenWorker={vi.fn()}
        rows={[row("w", "working", { progress: { count: "2 of 5", step: "Running the tests" } })]}
      />,
    );
    const card = screen.getByRole("button", {
      name: "Worker Worker w, Working, 2 of 5 tasks done",
    });
    expect(card).toHaveTextContent("Working · 2 of 5");
    expect(card).not.toHaveTextContent("Running the tests");
  });

  it("shows a lone worker as its card, with no line to open", () => {
    render(
      <CoordinatorWorkerGroup
        onOpenWorker={vi.fn()}
        openedWorkers={new Set()}
        rows={[row("w", "working")]}
      />,
    );
    expect(
      screen.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Worker Worker w, Working"]);
  });

  it("folds workers started together into one line that says where they stand and opens to each", async () => {
    const user = userEvent.setup();
    const onOpenWorker = vi.fn();
    const openedWorkers = new Set<string>();
    const group = (...rows: ReadonlyArray<CoordinatorWorkerRow>) => (
      <CoordinatorWorkerGroup
        onOpenWorker={onOpenWorker}
        openedWorkers={openedWorkers}
        rows={rows}
      />
    );
    const { rerender } = render(
      group(row("a", "working"), row("b", "needs-you"), row("d", "working")),
    );
    const line = screen.getByRole("button", { name: "3 workers, 1 needs you, 2 working" });
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Worker / })).toBeNull();

    await user.click(line);
    expect(line).toHaveAttribute("aria-expanded", "true");
    const cards = screen.getByRole("group", { name: "Workers" });
    expect(within(cards).getAllByRole("button")).toHaveLength(3);
    await user.click(within(cards).getByRole("button", { name: "Worker Worker b, Needs you" }));
    expect(onOpenWorker).toHaveBeenCalledWith("b");

    // The line follows the workers, and stays open while the person reads it.
    rerender(group(row("a", "finished"), row("b", "finished"), row("d", "finished")));
    expect(screen.getByRole("button", { name: "3 workers, Finished" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "3 workers, Finished" }));
    expect(screen.queryByRole("group", { name: "Workers" })).toBeNull();
  });

  it("stays as the person left it when its turn gets another row and its workers come and go", async () => {
    const user = userEvent.setup();
    const openedWorkers = new Set<string>();
    const first = row("a", "working", { createdAt: "2026-11-15T10:01:00.000Z" });
    const second = row("b", "working", { createdAt: "2026-11-15T10:02:00.000Z" });
    const third = row("d", "working", { createdAt: "2026-11-15T10:03:00.000Z" });
    const transcript = (lastRow: string, ...workers: ReadonlyArray<CoordinatorWorkerRow>) => {
      const groups = placeWorkerGroups(
        { rows: workers, onOpenWorker: vi.fn() },
        [{ startedAt: "2026-11-15T10:00:00.000Z", endKey: lastRow }],
        openedWorkers,
      );
      return ["reply", "answer"].map((key) => (
        <article aria-label={key} key={key}>
          {groups.afterRow(key)}
        </article>
      ));
    };
    const { rerender } = render(transcript("reply", second, first));
    await user.click(screen.getByRole("button", { name: "2 workers, Working" }));

    rerender(transcript("answer", first, third, second));
    expect(
      within(screen.getByRole("article", { name: "answer" })).getByRole("button", {
        name: "3 workers, Working",
      }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Worker Worker d, Working" })).toBeVisible();

    // Its first worker is put away, and the line the person opened stays open.
    rerender(transcript("answer", third, second));
    expect(screen.getByRole("button", { name: "2 workers, Working" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    rerender(transcript("answer", first, third, second));
    await user.click(screen.getByRole("button", { name: "3 workers, Working" }));
    rerender(transcript("reply", first, third, second));
    expect(screen.getByRole("button", { name: "3 workers, Working" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    // Those of no loaded turn stand in the order they last changed.
    const atEnd = (...workers: ReadonlyArray<CoordinatorWorkerRow>) =>
      placeWorkerGroups({ rows: workers, onOpenWorker: vi.fn() }, [], openedWorkers).atEnd;
    rerender(atEnd(first, second));
    await user.click(screen.getByRole("button", { name: "2 workers, Working" }));
    rerender(atEnd(third, second, first));
    expect(screen.getByRole("button", { name: "3 workers, Working" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("stands open while Find searches, so a folded worker's title is found", () => {
    const group = (finding: boolean) => (
      <RevealHiddenStepsContext.Provider value={finding}>
        <CoordinatorWorkerGroup
          onOpenWorker={vi.fn()}
          openedWorkers={new Set()}
          rows={[row("a", "working"), row("b", "working")]}
        />
      </RevealHiddenStepsContext.Provider>
    );
    const { rerender } = render(group(true));
    expect(screen.getByRole("button", { name: "Worker Worker b, Working" })).toBeVisible();
    rerender(group(false));
    expect(screen.queryByRole("button", { name: "Worker Worker b, Working" })).toBeNull();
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

  it("calls a thread a person put there directed, not a worker", () => {
    render(<WorkerOfStrip coordinatorTitle="Backlog" directed onBack={vi.fn()} />);
    expect(screen.getByText("Directed by Backlog")).toBeVisible();
    expect(screen.queryByRole("img", { name: /Worker of/ })).toBeNull();
  });
});

describe("branch combination preview from Workers panel", () => {
  it("opens the inline branch preview dialog and sends a verified integration plan to the coordinator", async () => {
    const projectId = "10000000-0000-4000-8000-000000000001";
    const coordinatorId = "20000000-0000-4000-8000-000000000001";
    const workerAId = "20000000-0000-4000-8000-000000000002";
    const workerBId = "20000000-0000-4000-8000-000000000003";
    const checkoutCoord = "30000000-0000-4000-8000-000000000001";
    const checkoutA = "30000000-0000-4000-8000-000000000002";
    const checkoutB = "30000000-0000-4000-8000-000000000003";
    const workerCId = "20000000-0000-4000-8000-000000000004";
    const checkoutC = "30000000-0000-4000-8000-000000000004";
    const bindingId = "40000000-0000-4000-8000-000000000001";
    const providerId = "50000000-0000-4000-8000-000000000001";
    const repoId = `repo_${"a".repeat(64)}`;
    const ts = "2026-11-15T12:00:00.000Z";
    const makeThread = (
      id: string,
      checkoutId: string,
      title: string,
      branch: string,
      parent?: string,
    ) =>
      decodeThreadWithCheckout({
        id,
        projectId,
        bindingRevisionId: bindingId,
        repositoryId: repoId,
        checkoutId,
        title,
        lifecycle: "active",
        providerInstanceId: providerId,
        modelId: "model-a",
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: branch,
          remoteName: "origin",
          proposedBaseRepository: "origin",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: ts,
        },
        ...(parent === undefined ? { coordinator: true } : { coordinatorThreadId: parent }),
        version: 1,
        createdAt: ts,
        updatedAt: ts,
      });

    const coordinatorThread = makeThread(coordinatorId, checkoutCoord, "Backlog", "octant/coord");
    const workerA = makeThread(workerAId, checkoutA, "API changes", "octant/api", coordinatorId);
    const workerB = makeThread(workerBId, checkoutB, "UI changes", "octant/ui", coordinatorId);
    const workerC = makeThread(workerCId, checkoutC, "Docs", "octant/docs", coordinatorId);
    const previewBranches = vi.fn(async (): Promise<unknown> => ({
      kind: "preview" as const,
      revision: "rev-1",
      base: { branch: "main", commit: "1111111111111111111111111111111111111111" },
      sources: [
        {
          branch: "octant/api",
          commit: "2222222222222222222222222222222222222222",
          state: "clean" as const,
          dependsOn: [],
        },
        {
          branch: "octant/ui",
          commit: "3333333333333333333333333333333333333333",
          state: "clean" as const,
          dependsOn: [],
        },
      ],
    }));
    const putEvidence = vi.fn(async () => ({
      contentId: "60000000-0000-4000-8000-000000000001",
      digest: "b".repeat(64),
      byteLength: 120,
    }));
    const executeOperation = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "operation-failed" as const,
        operationId: "70000000-0000-4000-8000-000000000091",
        failure: { category: "unavailable", message: "Coordinator turn refused." },
      })
      .mockResolvedValueOnce({
        kind: "provider-turn-state" as const,
        state: "running" as const,
      });

    const user = userEvent.setup();
    render(
      <CoordinatorWorkersPanel
        branchPreview={{
          projectId: coordinatorThread.projectId,
          projectName: "Octant",
          coordinatorThread,
          checkoutThreadClient: { previewBranches, putEvidence, executeOperation } as never,
          threads: [coordinatorThread, workerA, workerB, workerC],
          checkouts: [
            {
              id: workerA.checkoutId,
              repositoryId: repoId as never,
              kind: "managed-worktree",
              availability: "available",
              head: {
                kind: "branch",
                name: "octant/api" as never,
                oid: "2222222222222222222222222222222222222222" as never,
              },
              ownershipReceiptId: "70000000-0000-4000-8000-000000000001" as never,
              observedAt: ts as never,
            },
            {
              id: workerB.checkoutId,
              repositoryId: repoId as never,
              kind: "managed-worktree",
              availability: "available",
              head: {
                kind: "branch",
                name: "octant/ui" as never,
                oid: "3333333333333333333333333333333333333333" as never,
              },
              ownershipReceiptId: "70000000-0000-4000-8000-000000000002" as never,
              observedAt: ts as never,
            },
            {
              id: workerC.checkoutId,
              repositoryId: repoId as never,
              kind: "managed-worktree",
              availability: "available",
              head: {
                kind: "branch",
                name: "octant/docs" as never,
                oid: "4444444444444444444444444444444444444444" as never,
              },
              ownershipReceiptId: "70000000-0000-4000-8000-000000000003" as never,
              observedAt: ts as never,
            },
          ],
        }}
        coordinatorThreadId={coordinatorId}
        coordinatorTitle="Backlog"
        now={NOW}
        source={{
          rows: [
            row(workerAId, "in-review"),
            row(workerBId, "finished"),
            row(workerCId, "working"),
          ],
          onOpenWorker: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Preview branches" }));
    const dialog = await screen.findByRole("dialog", { name: "Preview branches" });
    await user.type(
      within(dialog).getByLabelText("Acceptance criteria"),
      "bun run test passes cleanly",
    );
    // A worker still running cannot be combined, so it is listed with its state
    // and left out; the ones with a result are chosen.
    expect(within(dialog).getByLabelText("Select octant/api from API changes")).toBeChecked();
    expect(within(dialog).getByLabelText("Select octant/ui from UI changes")).toBeChecked();
    const running = within(dialog).getByLabelText("Select octant/docs from Docs");
    expect(running).not.toBeChecked();
    expect(running).toBeDisabled();
    expect(within(dialog).getByText(/^Working/)).toBeVisible();

    // The host refuses a place in the order; the dialog names the worker.
    previewBranches.mockResolvedValueOnce({
      kind: "refused",
      step: 2,
      message: "This branch conflicts with the base branch.",
    });
    await user.click(within(dialog).getByRole("button", { name: "Check branches" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "UI changes: This branch conflicts with the base branch.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Check branches" }));

    const sendPlan = await within(dialog).findByRole("button", {
      name: "Send integration plan to coordinator",
    });
    // First attempt returns operation-failed: dialog stays open and shows the failure.
    await user.click(sendPlan);
    expect(
      await within(dialog).findByText(
        "Couldn't send the integration plan to the coordinator. Coordinator turn refused.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Preview branches" })).toBeVisible();

    // Second attempt succeeds: dialog closes and generated prompt omits typedByPerson.
    await user.click(sendPlan);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Preview branches" })).toBeNull(),
    );
    expect(putEvidence).toHaveBeenCalledTimes(2);
    expect(putEvidence).toHaveBeenCalledWith(
      coordinatorThread.id,
      expect.stringContaining("octant/api"),
    );
    expect(putEvidence).toHaveBeenCalledWith(
      coordinatorThread.id,
      expect.stringContaining("bun run test passes cleanly"),
    );
    expect(executeOperation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "start-provider-turn",
        threadId: coordinatorThread.id,
      }),
    );
    expect(executeOperation.mock.calls[1]?.[0]).not.toHaveProperty("typedByPerson");
  });

  it("names the Project of a worker elsewhere, and combines branches of the home Project alone", () => {
    const panelWith = (rows: ReadonlyArray<CoordinatorWorkerRow>) => (
      <CoordinatorWorkersPanel
        coordinatorThreadId="c-elsewhere"
        coordinatorTitle="Release 2.0"
        now={NOW}
        onPreviewBranches={vi.fn()}
        source={{ rows, homeProjectId: "home", onOpenWorker: vi.fn() }}
      />
    );
    const home = row("w-home", "in-review");
    const { rerender } = render(
      panelWith([home, row("w-away", "in-review", { projectName: "Website" })]),
    );
    const panel = screen.getByRole("complementary", { name: "Workers of Release 2.0" });
    expect(within(panel).getByRole("button", { name: /Worker w-away/ })).toHaveTextContent(
      "Works in Website",
    );
    expect(within(panel).getByRole("button", { name: /Worker w-home/ })).not.toHaveTextContent(
      "Works in",
    );
    expect(within(panel).queryByRole("button", { name: "Preview branches" })).toBeNull();
    rerender(panelWith([home, row("w-second", "in-review")]));
    expect(within(panel).getByRole("button", { name: "Preview branches" })).toBeVisible();
  });

  it("offers no branch of a worker in another Project to combine", async () => {
    const ts = "2026-11-15T12:00:00.000Z";
    const HOME = "10000000-0000-4000-8000-000000000001";
    const AWAY = "10000000-0000-4000-8000-000000000002";
    const id = (group: number, index: number) =>
      `${group}0000000-0000-4000-8000-00000000000${index}`;
    const coordinatorId = id(2, 1);
    const thread = (index: number, projectId: string, branch: string) =>
      decodeThreadWithCheckout({
        id: id(2, index),
        projectId,
        bindingRevisionId: id(4, 1),
        repositoryId: `repo_${"a".repeat(64)}`,
        checkoutId: id(3, index),
        title: `Work ${branch}`,
        lifecycle: "active",
        providerInstanceId: id(5, 1),
        modelId: "model-a",
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: `octant/${branch}`,
          remoteName: "origin",
          proposedBaseRepository: "origin",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: ts,
        },
        ...(index === 1 ? { coordinator: true } : { coordinatorThreadId: coordinatorId }),
        version: 1,
        createdAt: ts,
        updatedAt: ts,
      });
    const coordinatorThread = thread(1, HOME, "coordinator");
    const workers = [thread(2, HOME, "api"), thread(3, HOME, "ui"), thread(4, AWAY, "site")];
    const panelWith = (shown: typeof workers) => (
      <CoordinatorWorkersPanel
        branchPreview={{
          projectId: coordinatorThread.projectId,
          projectName: "Octant",
          coordinatorThread,
          checkoutThreadClient: { previewBranches: vi.fn() } as never,
          threads: [coordinatorThread, ...shown],
          checkouts: shown.map((worker) => ({
            id: worker.checkoutId,
            repositoryId: worker.repositoryId,
            kind: "managed-worktree" as const,
            availability: "available" as const,
            head: {
              kind: "branch" as const,
              name: worker.deliveryTarget.branchIntent as never,
              oid: "2".repeat(40) as never,
            },
            ownershipReceiptId: "70000000-0000-4000-8000-000000000001" as never,
            observedAt: ts as never,
          })),
        }}
        coordinatorThreadId={coordinatorId}
        coordinatorTitle="Backlog"
        now={NOW}
        source={{
          rows: shown.map((worker) =>
            row(
              String(worker.id),
              "in-review",
              String(worker.projectId) === AWAY ? { projectName: "Website" } : {},
            ),
          ),
          homeProjectId: HOME,
          onOpenWorker: vi.fn(),
        }}
      />
    );
    const { rerender } = render(panelWith([workers[0]!, workers[2]!]));
    // One branch here and one elsewhere are nothing to combine.
    expect(screen.queryByRole("button", { name: "Preview branches" })).toBeNull();
    rerender(panelWith(workers));
    await userEvent.setup().click(screen.getByRole("button", { name: "Preview branches" }));
    const dialog = await screen.findByRole("dialog", { name: "Preview branches" });
    expect(within(dialog).getByLabelText("Select octant/api from Work api")).toBeChecked();
    expect(within(dialog).getByLabelText("Select octant/ui from Work ui")).toBeChecked();
    expect(dialog).not.toHaveTextContent("octant/site");
  });

  it("does not name a Project the window may not see on work that waits", async () => {
    const queued = (id: string, projectId: string, extra: Record<string, unknown>) => ({
      assignmentId: id,
      kind: "queued",
      status: "queued",
      title: `Assignment ${id}`,
      destination: { projectId, ...extra },
      modelName: "Sonnet 5.6",
      waitingReason: { kind: "capacity-wait", message: "Waiting for worker capacity." },
    });
    const coordinatorId = "20000000-0000-4000-8000-000000000001";
    render(
      <CoordinatorWorkersPanel
        coordinatorThreadId={coordinatorId}
        coordinatorTitle="Release 2.0"
        graphContext={{
          coordinatorThreadId: coordinatorId as never,
          client: {
            readCoordinatorGraph: vi.fn(async () => ({
              coordinatorThreadId: coordinatorId,
              nodes: [
                queued("closed", "p-closed", { projectName: "Secret merger", restricted: true }),
                queued("open", "p-open", { projectName: "Website" }),
                queued("home", "p-home", { projectName: "Octant" }),
              ],
              edges: [],
              fallbackReviews: [],
              doneWhen: [],
              automaticRecords: [],
            })),
          } as never,
        }}
        now={NOW}
        source={{ rows: [], homeProjectId: "p-home", onOpenWorker: vi.fn() }}
      />,
    );
    const panel = screen.getByRole("complementary", { name: "Workers of Release 2.0" });
    const row = (name: RegExp) => within(panel).findByRole("button", { name });
    expect(await row(/Assignment closed/)).toHaveTextContent("Will work in another Project");
    expect(await row(/Assignment open/)).toHaveTextContent("Will work in Website");
    expect(await row(/Assignment home/)).not.toHaveTextContent("Will work in");
    expect(document.body.innerHTML).not.toContain("Secret merger");
  });

  it("gives way whole from the end of a directed row, and keeps what it says of a handback", () => {
    const rows = [
      row("plain", "idle", { directed: true }),
      row("reviewed", "idle", {
        directed: true,
        pullRequest: { identity: { number: 12 }, state: "open", checks: "passing" },
      }),
    ];
    const panel = (left: ReadonlyArray<CoordinatorWorkerRow>) => (
      <CoordinatorWorkersPanel
        coordinatorThreadId="c"
        coordinatorTitle="Backlog"
        now={NOW}
        source={{ rows: left, onOpenWorker: vi.fn(), onHandBack: vi.fn() }}
      />
    );
    /** The facts that always stand, then those that go when the line is short, last first. */
    const facts = () =>
      [...document.querySelectorAll(".coordinator-workers-panel__facts")].map((line) => {
        const all = [...line.querySelectorAll<HTMLElement>("[data-fact]")];
        const gives = (fact: HTMLElement) =>
          fact.closest(".coordinator-workers-panel__gives") !== null;
        const names = (of: ReadonlyArray<HTMLElement>) => of.map(({ dataset }) => dataset["fact"]);
        return [names(all.filter((fact) => !gives(fact))), names(all.filter(gives))];
      });
    const { rerender } = render(panel(rows));
    expect(facts()).toEqual([
      [["model"], ["time", "added"]],
      [["model"], ["time", "added"]],
    ]);
    for (const name of ["plain", "reviewed"])
      fireEvent.click(screen.getByRole("button", { name: `Hand back Worker ${name}` }), {
        detail: 1,
      });
    rerender(panel([]));
    expect(facts()).toEqual([
      [["handed-back"], ["model", "time"]],
      [["handed-back"], ["model", "time"]],
    ]);
  });

  it("shows the Project name whole beside the model", () => {
    render(
      <CoordinatorWorkersPanel
        coordinatorThreadId="c-long"
        coordinatorTitle="Release 2.0"
        now={NOW}
        source={{
          rows: [row("w", "working", { projectName: "A Project with a very long name" })],
          onOpenWorker: vi.fn(),
        }}
      />,
    );
    const model = document.querySelector('.coordinator-workers-panel__model[data-fact="model"]');
    expect(model).toHaveTextContent(row("w", "working").modelLabel);
    const css = readFileSync(join(process.cwd(), "src/checkout/coordinator-workers.css"), "utf8");
    // A name longer than the line takes another one. It is never cut.
    const rule = /\.coordinator-workers-panel__model\[data-fact="project"\],[^{]*\{([^}]*)\}/.exec(
      css,
    );
    expect(rule?.[1]).toContain("white-space: normal;");
    expect(rule?.[1]).toContain("text-overflow: clip;");
  });

  it("shows flat inline waiting reasons on worker list rows and omits the List/Graph toggle when graphContext is absent", () => {
    render(
      <CoordinatorWorkersPanel
        coordinatorThreadId="c-waiting"
        coordinatorTitle="Release 2.0"
        now={NOW}
        source={{
          rows: [
            row("w-wait", "needs-you", {
              waitingReason: "Waiting on prerequisites: Build release candidate",
            }),
            row("w-plain", "working"),
          ],
          onOpenWorker: vi.fn(),
        }}
      />,
    );
    const panel = screen.getByRole("complementary", { name: "Workers of Release 2.0" });
    // Without graphContext, header stays compact with no List/Graph segmented control (matching visual baseline).
    expect(within(panel).queryByRole("group", { name: "Workers view" })).toBeNull();
    const waitRow = within(panel).getByRole("button", { name: /Worker w-wait/ });
    expect(waitRow).toHaveTextContent("Waiting on prerequisites: Build release candidate");
    const plainRow = within(panel).getByRole("button", { name: /Worker w-plain/ });
    expect(plainRow).not.toHaveTextContent("Waiting on prerequisites");
  });
});
