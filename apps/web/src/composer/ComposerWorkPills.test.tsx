import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { buildChildRunStatusSummary } from "../agents/buildChildRunStatusSummary";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import type { ChildRunStatusController } from "../agents/useChildRunStatus";
import type { CoordinatorWorkerRow } from "../checkout/coordinatorWorkerPanel";
import type { CoordinatorWorkersSource } from "../checkout/CoordinatorWorkersPanel";
import { useCoordinatorWorkersPanel } from "../checkout/coordinatorWorkersPanelStore";
import type { ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import { usePublishThreadTaskList } from "../transcript/threadTaskLists";
import { ComposerWorkPills } from "./ComposerWorkPills";

const THREAD = "22222222-2222-4222-8222-222222222223";

/** The pane's read of its agents: one run for each task, with its status. */
function agents(
  runs: Readonly<Record<string, string>>,
  over: Partial<ChildRunStatusController> = {},
): ChildRunStatusController {
  const entries = Object.entries(runs).map(([task, lifecycleStatus], index) => ({
    runId: `33333333-3333-4333-8333-33333333333${String(index)}`,
    role: "research",
    task,
    lifecycleStatus,
    executionKind: "octant-managed",
    usageQuality: "provider-reported",
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 1,
    updatedAt: "2026-11-26T09:05:00.000Z",
  }));
  return {
    status: "ready",
    entries,
    observations: [],
    observationsTruncated: false,
    summary: buildChildRunStatusSummary(entries),
    reconnecting: false,
    busy: false,
    errorMessage: undefined,
    stopAll: async () => true,
    cancelRun: async () => true,
    acknowledge: async () => undefined,
    refresh: () => undefined,
    ...over,
  };
}

const task = (state: ThreadTaskProgress["tasks"][number]["state"], summary: string) => ({
  id: summary,
  summary,
  state,
});

function Published(props: { readonly progress: ThreadTaskProgress | undefined }) {
  usePublishThreadTaskList(THREAD, props.progress);
  return null;
}

function pills(props: {
  readonly working?: boolean;
  readonly agents?: ChildRunStatusController;
  readonly tasks?: ThreadTaskProgress;
  readonly onOpen?: (id?: string) => void;
  readonly workers?: CoordinatorWorkersSource;
}) {
  return (
    <ThreadSubagentsContext value={props.agents}>
      <ThreadSubagentOpenContext value={props.onOpen}>
        <Published progress={props.tasks} />
        <ComposerWorkPills
          threadId={THREAD}
          workers={props.workers}
          working={props.working ?? true}
        />
      </ThreadSubagentOpenContext>
    </ThreadSubagentsContext>
  );
}

const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent);

function worker(
  title: string,
  state: CoordinatorWorkerRow["state"],
  progress?: CoordinatorWorkerRow["progress"],
): CoordinatorWorkerRow {
  return {
    threadId: title,
    title,
    projectId: "p" as never,
    state,
    modelLabel: "Sonnet 5.5",
    ...(progress === undefined ? {} : { progress }),
  };
}

function workers(rows: ReadonlyArray<CoordinatorWorkerRow>, onOpenWorker = vi.fn()) {
  return { rows, onOpenWorker } satisfies CoordinatorWorkersSource;
}

/** The Workers panel's own switch, as the pane header holds it. */
function PanelSwitch() {
  const [open, setOpen] = useCoordinatorWorkersPanel(THREAD);
  return (
    <button onClick={() => setOpen(!open)} type="button">
      {open ? "Panel open" : "Panel closed"}
    </button>
  );
}

describe("a pill whose list is open", () => {
  const step = (state: "running" | "completed") => ({
    running: true,
    tasks: [task(state, "Read the schema"), task("waiting", "Run it")],
  });
  it.each([
    {
      title: "Workers",
      shown: () => pills({ workers: workers([worker("Migrate", "working")]) }),
      changed: () => pills({ workers: workers([worker("Migrate", "needs-you")]) }),
      gone: () => pills({ workers: workers([worker("Migrate", "idle")]) }),
    },
    {
      title: "Agents",
      shown: () => pills({ agents: agents({ Audit: "running" }) }),
      changed: () => pills({ agents: agents({ Audit: "waiting" }) }),
      gone: () => pills({ agents: agents({ Audit: "completed" }) }),
    },
    {
      title: "Tasks",
      shown: () => pills({ tasks: step("running") }),
      changed: () => pills({ tasks: step("completed") }),
      gone: () => pills({ tasks: { ...step("completed"), running: false } }),
    },
  ])(
    "keeps $title open while the work goes on, and closed when new work brings it back",
    async ({ title, shown, changed, gone }) => {
      const user = userEvent.setup();
      const view = render(shown());
      await user.click(screen.getByRole("button", { name: /Show/ }));
      expect(await screen.findByRole("dialog", { name: title })).toBeVisible();
      act(() => view.rerender(changed()));
      expect(screen.getByRole("dialog", { name: title })).toBeVisible();
      act(() => view.rerender(gone()));
      expect(screen.queryByRole("dialog", { name: title })).toBeNull();
      act(() => view.rerender(shown()));
      expect(screen.getByRole("button", { name: /Show/ })).toBeVisible();
      expect(screen.queryByRole("dialog", { name: title })).toBeNull();
    },
  );
});

describe("the workers pill", () => {
  it("counts the workers in hand and how many need the person, whether or not a turn runs", () => {
    const rows = [
      worker("Migrate", "working"),
      worker("Audit", "needs-you"),
      worker("Docs", "working"),
      worker("Old", "settled"),
      worker("Resting", "idle"),
    ];
    const view = render(pills({ working: false, workers: workers(rows) }));
    expect(buttons()).toEqual(["3 workers · 1 needs you"]);
    expect(screen.getByRole("button", { name: "3 workers, 1 needs you. Show them" })).toBeVisible();
    expect(view.container.querySelector(".work-pill")).toHaveAttribute("data-tone", "warning");

    view.rerender(pills({ working: true, workers: workers([worker("Migrate", "working")]) }));
    expect(screen.getByRole("button", { name: "1 worker working. Show it" })).toBeVisible();
    expect(view.container.querySelector(".work-pill")).not.toHaveAttribute("data-tone", "warning");
  });

  it("goes once no worker is at work or waits, and never stands on another thread", () => {
    const over = workers([worker("Old", "settled"), worker("Resting", "idle")]);
    const view = render(pills({ working: false, workers: over }));
    expect(buttons()).toEqual([]);
    view.rerender(pills({ working: false }));
    expect(buttons()).toEqual([]);
  });

  it("lists them above it, each with its progress or its state, and opens the one chosen", async () => {
    const user = userEvent.setup();
    const onOpenWorker = vi.fn();
    render(
      pills({
        working: false,
        workers: workers(
          [
            worker("Migrate", "working", { count: "2 of 5", step: "Running the tests" }),
            worker("Docs", "working"),
            worker("Audit", "needs-you"),
          ],
          onOpenWorker,
        ),
      }),
    );
    await user.click(screen.getByRole("button", { name: "3 workers, 1 needs you. Show them" }));
    const popover = await screen.findByRole("dialog", { name: "Workers" });
    const list = await within(popover).findByRole("list", { name: "Active workers" });
    expect(popover).toHaveTextContent("1 needs you, 2 working");
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "AuditSonnet 5.5Needs you",
      "MigrateSonnet 5.52 of 5 · Running the tests",
      "DocsSonnet 5.5Working",
    ]);
    await user.click(
      within(list).getByRole("button", {
        name: "Migrate. Sonnet 5.5. Working, 2 of 5 tasks done, now: Running the tests",
      }),
    );
    expect(onOpenWorker).toHaveBeenCalledExactlyOnceWith("Migrate");
    expect(screen.queryByRole("dialog", { name: "Workers" })).toBeNull();
  });

  it("opens the Workers panel from its foot, which is gone while that panel is open", async () => {
    const user = userEvent.setup();
    render(
      <>
        <PanelSwitch />
        {pills({ working: false, workers: workers([worker("Migrate", "working")]) })}
      </>,
    );
    await user.click(screen.getByRole("button", { name: "1 worker working. Show it" }));
    await user.click(await screen.findByRole("button", { name: "Open in side panel" }));
    expect(screen.getByRole("button", { name: "Panel open" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "1 worker working. Show it" }));
    await screen.findByRole("list", { name: "Active workers" });
    expect(screen.queryByRole("button", { name: "Open in side panel" })).toBeNull();
    // The switch is kept for the window, so the next test starts from closed.
    await user.click(screen.getByText("Panel open"));
  });
});

describe("the agents pill", () => {
  it("counts the agents at work and lists them above it, over the ones that finished", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(
      pills({
        agents: agents({ "Read the queue": "running", Migrate: "running", Audit: "completed" }),
        onOpen,
      }),
    );
    await user.click(screen.getByRole("button", { name: "2 agents working. Show them" }));
    const list = await screen.findByRole("list", { name: "Working agents" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).queryByText("Audit")).toBeNull();
    const popover = screen.getByRole("dialog", { name: "Agents" });
    expect(popover).toHaveTextContent("2 working, 1 finished");
    const finished = within(popover).getByRole("list", { name: "Finished agents" });
    expect(within(finished).getAllByRole("listitem")).toHaveLength(1);
    await user.click(within(finished).getByRole("button", { name: /^Audit\./ }));
    expect(onOpen).toHaveBeenLastCalledWith("33333333-3333-4333-8333-333333333332");
  });

  it("opens the Agents tool from its foot, and stops them all only when told twice", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const stopAll = vi.fn(async () => true);
    render(pills({ agents: agents({ Read: "running", Migrate: "waiting" }, { stopAll }), onOpen }));
    await user.click(screen.getByRole("button", { name: "2 agents working. Show them" }));
    await user.click(await screen.findByRole("button", { name: "Open in side panel" }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith();
    await user.click(screen.getByRole("button", { name: "Stop all" }));
    const ask = screen.getByRole("group", { name: "Stop 2 agents?" });
    expect(ask).toHaveTextContent("Work they have not reported yet is lost");
    expect(within(ask).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(stopAll).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Stop all" }));
    await user.click(screen.getByRole("button", { name: "Stop 2 agents" }));
    expect(stopAll).toHaveBeenCalledOnce();
  });

  it("says that an agent waits on the person before how long the others ran", () => {
    const view = render(pills({ agents: agents({ Audit: "running", Migrate: "waiting" }) }));
    expect(screen.getByText("1 waiting")).toBeVisible();
    expect(view.container.querySelector(".work-pill")).toHaveAttribute("data-tone", "warning");
  });

  it("is calm about an agent that starts by itself", () => {
    const read = agents({ Audit: "running", Migrate: "waiting" });
    const view = render(
      pills({
        agents: {
          ...read,
          entries: read.entries.map((entry) =>
            entry.lifecycleStatus === "waiting"
              ? { ...entry, heldBeforeStart: true as const, startsByItself: true as const }
              : entry,
          ),
        },
      }),
    );
    expect(screen.getByText("1 waiting")).toBeVisible();
    expect(view.container.querySelector(".work-pill")).not.toHaveAttribute("data-tone", "warning");
  });

  it("stands only while a turn runs and an agent is at work", () => {
    const view = render(pills({ working: false, agents: agents({ Audit: "running" }) }));
    expect(buttons()).toEqual([]);
    view.rerender(pills({ agents: agents({ Audit: "completed" }) }));
    expect(buttons()).toEqual([]);
    view.rerender(pills({ agents: agents({ Audit: "running" }, { status: "loading" }) }));
    expect(buttons()).toEqual([]);
    view.rerender(pills({}));
    expect(buttons()).toEqual([]);
    view.rerender(pills({ agents: agents({ Audit: "running" }) }));
    expect(screen.getByRole("button", { name: "1 agent working. Show it" })).toBeVisible();
  });
});

describe("the tasks pill", () => {
  it("counts the finished steps, names the one in hand and opens the whole list", async () => {
    const user = userEvent.setup();
    render(
      pills({
        tasks: {
          running: true,
          tasks: [
            task("completed", "Read the schema"),
            task("running", "Write the migration"),
            task("waiting", "Run it twice"),
          ],
        },
      }),
    );
    await user.click(
      screen.getByRole("button", {
        name: "1 of 3 tasks done, now Write the migration. Show the list",
      }),
    );
    const list = await screen.findByRole("dialog", { name: "Tasks" });
    expect(await within(list).findByText("Read the schema")).toBeVisible();
    expect(within(list).getByText("Run it twice")).toBeVisible();
  });

  it("goes once every step is done or the turn has ended", () => {
    const steps = [task("completed", "Read the schema"), task("waiting", "Run it")];
    const view = render(pills({ tasks: { running: true, tasks: steps } }));
    expect(buttons()).toHaveLength(1);
    act(() => view.rerender(pills({ tasks: { running: false, tasks: steps } })));
    expect(buttons()).toEqual([]);
    act(() =>
      view.rerender(
        pills({ tasks: { running: true, tasks: [task("completed", "Read the schema")] } }),
      ),
    );
    expect(buttons()).toEqual([]);
  });
});
