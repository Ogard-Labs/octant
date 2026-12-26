import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { buildChildRunStatusSummary } from "../agents/buildChildRunStatusSummary";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import type { ChildRunStatusController } from "../agents/useChildRunStatus";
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
  readonly onOpen?: (id: string) => void;
}) {
  return (
    <ThreadSubagentsContext value={props.agents}>
      <ThreadSubagentOpenContext value={props.onOpen}>
        <Published progress={props.tasks} />
        <ComposerWorkPills threadId={THREAD} working={props.working ?? true} />
      </ThreadSubagentOpenContext>
    </ThreadSubagentsContext>
  );
}

const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent);

describe("the agents pill", () => {
  it("counts the agents at work and lists only those above it", async () => {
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
    expect(screen.getByRole("dialog", { name: "Agents" })).toHaveTextContent("2 working");
  });

  it("says that an agent waits on the person before how long the others ran", () => {
    const view = render(pills({ agents: agents({ Audit: "running", Migrate: "waiting" }) }));
    expect(screen.getByText("1 waiting")).toBeVisible();
    expect(view.container.querySelector(".work-pill")).toHaveAttribute("data-tone", "warning");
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
