import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { AutomationClient } from "@octant/client-runtime";
import type { AutomationSummary } from "@octant/contracts/automation";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTOMATION_UI_TEST_IDS,
  AUTOMATION_UI_TEST_NOW,
  automationDefinitionFixture,
  automationSummaryFixture,
} from "@octant/domain/automation-fixtures";
import { useState, type ComponentProps } from "react";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { EnvironmentAddMenu } from "./EnvironmentAddMenu";
import { EnvironmentRoutines } from "./EnvironmentRoutines";
import { useRoutineAdds } from "./useRoutineAdds";

const thisThread = "bb000000-0000-4000-8000-000000000001";
const otherThread = "bb000000-0000-4000-8000-000000000002";
// The quick picks are the person's local clock, so the expected instants are too.
const tomorrowNine = new Date(2026, 7, 11, 9, 0, 0).toISOString();

let idCounter = 100;
function nextId(): string {
  idCounter += 1;
  return `aa000000-0000-4000-8000-${String(idCounter).padStart(12, "0")}`;
}

function routine(overrides: Partial<AutomationSummary> = {}): AutomationSummary {
  return automationSummaryFixture({
    displayName: "Friday digest",
    originThreadId: thisThread,
    ...overrides,
  } as never);
}

/** A follow-up still to come: enabled, with no run yet. */
function followUp(overrides: Partial<AutomationSummary> = {}): AutomationSummary {
  const { latestRunLifecycle: _ran, ...summary } = automationSummaryFixture({
    displayName: "Check for the reply",
    originThreadId: thisThread,
    targetPolicy: "same-thread",
    trigger: { kind: "once", scheduledAt: tomorrowNine },
    nextDueAt: tomorrowNine,
  } as never);
  return { ...summary, ...overrides } as AutomationSummary;
}

/** A routine of this Project that some other thread, or the Automation Center, created. */
function projectRoutine(displayName: string, overrides: Partial<AutomationSummary> = {}) {
  const { originThreadId: _origin, ...summary } = routine({
    id: nextId(),
    displayName,
  } as never);
  return { ...summary, ...overrides } as AutomationSummary;
}

function client(initial: ReadonlyArray<AutomationSummary>) {
  let items = initial;
  const fake = {
    list: vi.fn(async () => ({ kind: "automation-list" as const, items })),
    execute: vi.fn(async (command: { readonly kind: string; readonly automationId: string }) => {
      if (command.kind === "archive-automation") {
        items = items.filter((item) => String(item.id) !== command.automationId);
        return { kind: "automation-archived" as const, automation: automationDefinitionFixture() };
      }
      const paused = command.kind === "pause-automation";
      items = items.map((item) =>
        String(item.id) === command.automationId
          ? automationSummaryFixture({
              ...item,
              lifecycle: paused ? "paused" : "enabled",
              version: item.version + 1,
            } as never)
          : item,
      );
      return {
        kind: paused ? ("automation-paused" as const) : ("automation-resumed" as const),
        automation: automationDefinitionFixture(),
      };
    }),
    followUp: vi.fn(async (request: { readonly scheduledAt: string }) => {
      items = [
        followUp({
          trigger: { kind: "once", scheduledAt: request.scheduledAt },
          nextDueAt: request.scheduledAt,
          version: 2,
        } as never),
      ];
      return { kind: "automation-created" as const, automation: automationDefinitionFixture() };
    }),
    createThreadRoutine: vi.fn(async () => {
      items = [...items, routine({ id: nextId(), displayName: "Morning check" } as never)];
      return { kind: "automation-created" as const, automation: automationDefinitionFixture() };
    }),
  };
  return fake as unknown as AutomationClient & typeof fake;
}

/** The row where it stands, with the Add menu at the panel's foot that opens its forms. */
function Panel(props: Omit<ComponentProps<typeof EnvironmentRoutines>, "request">) {
  const { adds, request, onRequestTaken } = useRoutineAdds(true);
  const [shown, setShown] = useState(true);
  return (
    <>
      <button onClick={() => setShown((current) => !current)} type="button">
        Environment
      </button>
      {shown ? (
        <EnvironmentRoutines {...props} onRequestTaken={onRequestTaken} request={request} />
      ) : null}
      <EnvironmentAddMenu items={adds} />
    </>
  );
}

function renderRoutines(
  automationClient: AutomationClient,
  options: {
    readonly mode?: ThreadRoute;
    readonly onOpenRoutine?: (automationId: string) => void;
    readonly coordinator?: boolean;
  } = {},
) {
  return render(
    <Panel
      client={automationClient}
      {...(options.coordinator === true ? { coordinator: true } : {})}
      mode={options.mode ?? "work"}
      {...(options.onOpenRoutine === undefined ? {} : { onOpenRoutine: options.onOpenRoutine })}
      projectId={AUTOMATION_UI_TEST_IDS.project}
      threadId={thisThread}
    />,
  );
}

async function choose(
  item: "New automation" | "Follow up later" | "Wait for another thread",
): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: "Add to this thread" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

/** A routine's actions live in the "…" menu at the end of its row. */
async function chooseFromRow(
  routineName: string,
  item: "Pause" | "Resume" | "Change time" | "Cancel follow-up" | "Open in Automations",
): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: `Actions for ${routineName}` }));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

function listedNames(): ReadonlyArray<string> {
  const list = screen.getByRole("list", { name: "Automations in this Project" });
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.getAttribute("aria-label") ?? "");
}

describe("EnvironmentRoutines", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(AUTOMATION_UI_TEST_NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("draws no row for a Project with no routines, and opens the form the Add menu asked for", async () => {
    const fake = client([]);
    renderRoutines(fake);
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    expect(screen.queryByText("Automations")).toBeNull();

    await choose("Follow up later");
    expect(screen.getByRole("button", { name: "Automations" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // The menu stands at the panel's foot, so the form takes the keyboard.
    await waitFor(() => expect(screen.getByRole("button", { name: "In 1 hour" })).toHaveFocus());

    // Asked again for something else, the row changes to that form.
    await choose("New automation");
    expect(screen.getByRole("form", { name: "New automation" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "In 1 hour" })).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());

    // Given up, the empty row goes again and the menu has the keyboard back.
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Automations")).toBeNull();
    expect(screen.getByRole("button", { name: "Add to this thread" })).toHaveFocus();
  });

  it("says the automations are not available when the first read failed, until one succeeds", async () => {
    const fake = client([]);
    fake.list.mockRejectedValueOnce(new Error("The host did not answer."));
    renderRoutines(fake);
    expect(await screen.findByText("Not available")).toBeVisible();
    expect(screen.getByText("Automations")).toBeVisible();

    // Coming back to the window reads again, and none is an answer.
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(screen.queryByText("Automations")).toBeNull());
    expect(fake.list).toHaveBeenCalledTimes(2);

    // A later failure keeps that answer.
    fake.list.mockRejectedValueOnce(new Error("The host did not answer."));
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(fake.list).toHaveBeenCalledTimes(3));
    expect(screen.queryByText("Not available")).toBeNull();
  });

  it("does not open an asked form again when Environment is closed and opened", async () => {
    const fake = client([]);
    renderRoutines(fake);
    await choose("New automation");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));

    const environment = screen.getByRole("button", { name: "Environment" });
    await userEvent.click(environment);
    await userEvent.click(environment);
    await waitFor(() => expect(fake.list).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("form", { name: "New automation" })).toBeNull();

    // The next press is a new request, also for the same form.
    await choose("New automation");
    expect(screen.getByRole("form", { name: "New automation" })).toBeInTheDocument();
  });

  it.each(["work", "code"] as const)(
    "lists the Project's routines in a %s thread: its follow-ups, then its routines, then the rest",
    async (mode) => {
      const fake = client([
        projectRoutine("Nightly build check"),
        routine({ id: nextId(), displayName: "Friday digest" } as never),
        followUp({ id: nextId() } as never),
        projectRoutine("Paused weekly plan", { lifecycle: "paused" } as never),
        projectRoutine("Archived report", { lifecycle: "archived" } as never),
      ]);
      renderRoutines(fake, { mode });

      await userEvent.click(await screen.findByRole("button", { name: "Automations 4" }));

      expect(listedNames()).toEqual([
        "Check for the reply",
        "Friday digest",
        "Nightly build check",
        "Paused weekly plan",
      ]);
      expect(screen.getByText("Follow-up here")).toBeInTheDocument();
      expect(screen.getByText("From this thread")).toBeInTheDocument();
      expect(
        within(screen.getByRole("listitem", { name: "Paused weekly plan" })).getByText("Paused"),
      ).toBeInTheDocument();
      expect(fake.list).toHaveBeenCalledWith(
        { mode, projectId: AUTOMATION_UI_TEST_IDS.project, limit: 100 },
        expect.anything(),
      );
    },
  );

  it("reads every page so an older routine of this thread is not crowded out", async () => {
    const fake = client([]);
    fake.list
      .mockResolvedValueOnce({
        kind: "automation-list",
        items: [projectRoutine("Recently changed")],
        nextCursor: "page-2",
      } as never)
      .mockResolvedValueOnce({ kind: "automation-list", items: [routine()] } as never);
    renderRoutines(fake);

    await userEvent.click(await screen.findByRole("button", { name: "Automations 2" }));

    expect(listedNames()).toEqual(["Friday digest", "Recently changed"]);
    expect(fake.list).toHaveBeenCalledWith(
      { mode: "work", projectId: AUTOMATION_UI_TEST_IDS.project, limit: 100, cursor: "page-2" },
      expect.anything(),
    );
  });

  it("shows the first five and the rest on Show all", async () => {
    const fake = client(
      Array.from({ length: 7 }, (_, index) => projectRoutine(`Routine ${String(index + 1)}`)),
    );
    renderRoutines(fake);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 7" }));

    expect(listedNames()).toHaveLength(5);
    await userEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    expect(listedNames()).toHaveLength(7);
  });

  it("pauses a routine with its current version and then shows it paused", async () => {
    const fake = client([routine()]);
    renderRoutines(fake);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));

    await chooseFromRow("Friday digest", "Pause");

    expect(fake.execute).toHaveBeenCalledWith({
      kind: "pause-automation",
      automationId: AUTOMATION_UI_TEST_IDS.automation,
      expectedVersion: 1,
    });
    expect(await screen.findByText("Paused")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Friday digest" }));
    expect(await screen.findByRole("menuitem", { name: "Resume" })).toBeInTheDocument();
  });

  it("keeps a routine to its name and one quiet schedule line, with every action behind its menu", async () => {
    renderRoutines(client([routine()]), { onOpenRoutine: vi.fn() });
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));

    const row = screen.getByRole("listitem", { name: "Friday digest" });
    expect(within(row).getAllByRole("button")).toHaveLength(1);
    expect(within(row).queryByText("Active")).not.toBeInTheDocument();
    await userEvent.click(within(row).getByRole("button", { name: "Actions for Friday digest" }));
    expect(await screen.findByRole("menuitem", { name: "Pause" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Open in Automations" })).toBeInTheDocument();
  });

  it("says so when a pause did not reach the host", async () => {
    const fake = client([routine()]);
    fake.execute.mockRejectedValueOnce(new Error("offline"));
    renderRoutines(fake);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));

    await chooseFromRow("Friday digest", "Pause");

    expect(await screen.findByRole("alert")).toHaveTextContent("did not reach this computer");
    expect(screen.queryByText("Paused")).not.toBeInTheDocument();
  });

  it("opens a routine in Automations from its menu", async () => {
    const onOpenRoutine = vi.fn();
    renderRoutines(client([routine()]), { onOpenRoutine });
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));

    await chooseFromRow("Friday digest", "Open in Automations");

    expect(onOpenRoutine).toHaveBeenCalledWith(AUTOMATION_UI_TEST_IDS.automation);
  });

  it.each(["work", "code"] as const)(
    "creates a routine from a %s thread for this thread's Project and mode",
    async (mode) => {
      const fake = client([]);
      renderRoutines(fake, { mode });
      await waitFor(() => expect(fake.list).toHaveBeenCalled());

      await choose("New automation");
      const form = screen.getByRole("form", { name: "New automation" });
      await userEvent.type(within(form).getByLabelText("Name"), "Morning check");
      await userEvent.type(
        within(form).getByLabelText("Task for each run"),
        "Summarise what changed overnight.",
      );
      const quiet = within(form).getByRole("checkbox", { name: /Stay quiet/ });
      expect(quiet).not.toBeChecked();
      await userEvent.click(quiet);
      await userEvent.clear(within(form).getByLabelText("Timezone"));
      await userEvent.type(within(form).getByLabelText("Timezone"), "Europe/Oslo");
      await userEvent.click(within(form).getByRole("button", { name: "Create automation" }));

      expect(fake.createThreadRoutine).toHaveBeenCalledWith({
        kind: "create-thread-routine",
        quietWhenNothingToDo: true,
        threadId: thisThread,
        mode,
        projectId: AUTOMATION_UI_TEST_IDS.project,
        displayName: "Morning check",
        taskPrompt: "Summarise what changed overnight.",
        trigger: {
          kind: "weekly-local",
          weekdays: [1, 2, 3, 4, 5],
          localTime: "09:00",
          timeZone: "Europe/Oslo",
        },
        missedRunPolicy: "skip",
      });
      expect(await screen.findByRole("listitem", { name: "Morning check" })).toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "New automation" })).not.toBeInTheDocument();
    },
  );

  it("sends nothing while the new routine has no name", async () => {
    const fake = client([]);
    renderRoutines(fake);
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    await choose("New automation");

    await userEvent.click(screen.getByRole("button", { name: "Create automation" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Name the automation.");
    expect(fake.createThreadRoutine).not.toHaveBeenCalled();
  });

  it("refuses a repeat interval of zero minutes and creates one of a minute", async () => {
    const fake = client([]);
    renderRoutines(fake);
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    await choose("New automation");
    const form = screen.getByRole("form", { name: "New automation" });
    await userEvent.type(within(form).getByLabelText("Name"), "Heartbeat");
    await userEvent.type(within(form).getByLabelText("Task for each run"), "Check the build.");
    await userEvent.click(within(form).getByLabelText("Starts"));
    await userEvent.click(await screen.findByRole("option", { name: "Repeat on an interval" }));
    fireEvent.change(within(form).getByLabelText("Starts at"), {
      target: { value: "2026-09-01T09:00" },
    });
    const interval = within(form).getByLabelText("Repeat every (minutes)");
    expect(interval).toHaveAttribute("min", "1");
    fireEvent.change(interval, { target: { value: "0" } });
    await userEvent.click(within(form).getByRole("button", { name: "Create automation" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Repeat intervals run from 1 minute to 30 days.",
    );
    expect(fake.createThreadRoutine).not.toHaveBeenCalled();

    fireEvent.change(interval, { target: { value: "1" } });
    await userEvent.click(within(form).getByRole("button", { name: "Create automation" }));

    expect(fake.createThreadRoutine).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: expect.objectContaining({ kind: "interval", intervalMinutes: 1 }),
      }),
    );
  });

  it("sets up a follow-up for tomorrow at 9:00 in this thread with the person's prompt", async () => {
    const fake = client([]);
    renderRoutines(fake);
    await waitFor(() => expect(fake.list).toHaveBeenCalled());

    await choose("Follow up later");
    expect(screen.getByRole("button", { name: "Tomorrow at 9:00" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const prompt = screen.getByLabelText("What to check");
    await userEvent.clear(prompt);
    await userEvent.type(prompt, "Did the reply arrive?");
    await userEvent.click(screen.getByRole("button", { name: "Schedule follow-up" }));

    expect(fake.followUp).toHaveBeenCalledWith({
      kind: "schedule-follow-up",
      threadId: thisThread,
      mode: "work",
      projectId: AUTOMATION_UI_TEST_IDS.project,
      scheduledAt: tomorrowNine,
      taskPrompt: "Did the reply arrive?",
    });
    expect(await screen.findByText(/^Follows up tomorrow at/)).toBeInTheDocument();
  });

  it("sets up a follow-up from a text thread", async () => {
    const fake = client([]);
    renderRoutines(fake, { mode: "chat" });
    await waitFor(() => expect(fake.list).toHaveBeenCalled());

    await choose("Follow up later");
    await userEvent.click(screen.getByRole("button", { name: "Schedule follow-up" }));

    expect(fake.followUp).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "schedule-follow-up", mode: "chat", threadId: thisThread }),
    );
  });

  it("offers an hour from now", async () => {
    const fake = client([]);
    renderRoutines(fake);
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    await choose("Follow up later");
    await userEvent.click(screen.getByRole("button", { name: "In 1 hour" }));
    await userEvent.click(screen.getByRole("button", { name: "Schedule follow-up" }));
    expect(fake.followUp).toHaveBeenCalledWith(
      expect.objectContaining({ scheduledAt: "2026-08-10T13:00:00.000Z" }),
    );
  });

  it("moves a pending follow-up to another time", async () => {
    const fake = client([followUp()]);
    renderRoutines(fake);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));
    expect(screen.getByText(/^Follows up tomorrow at/)).toBeInTheDocument();

    await chooseFromRow("Check for the reply", "Change time");
    await userEvent.click(screen.getByRole("button", { name: "In 1 hour" }));
    await userEvent.click(screen.getByRole("button", { name: "Move follow-up" }));

    expect(fake.followUp).toHaveBeenCalledWith({
      kind: "reschedule-follow-up",
      automationId: AUTOMATION_UI_TEST_IDS.automation,
      expectedVersion: 1,
      scheduledAt: "2026-08-10T13:00:00.000Z",
    });
  });

  it("cancels a pending follow-up through the ordinary archive command", async () => {
    const fake = client([followUp()]);
    renderRoutines(fake);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));

    await chooseFromRow("Check for the reply", "Cancel follow-up");

    expect(fake.execute).toHaveBeenCalledWith({
      kind: "archive-automation",
      automationId: AUTOMATION_UI_TEST_IDS.automation,
      expectedVersion: 1,
    });
    await waitFor(() =>
      expect(screen.queryByText(/^Follows up tomorrow at/)).not.toBeInTheDocument(),
    );
  });

  it("stops listing a follow-up once its turn has been sent", async () => {
    const fake = client([followUp({ latestRunLifecycle: "running" } as never)]);
    renderRoutines(fake);
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByRole("button", { name: /^Automations/ })).toBeNull();
  });

  it("keeps listing an in-thread routine after its first run", async () => {
    const fake = client([
      routine({
        displayName: "Hourly triage",
        targetPolicy: "same-thread",
        trigger: { kind: "interval", anchorAt: tomorrowNine, intervalMinutes: 60 },
        latestRunLifecycle: "completed",
      } as never),
      projectRoutine("Weekly sweep", {
        originThreadId: otherThread,
        targetPolicy: "same-thread",
      } as never),
    ]);
    renderRoutines(fake);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 2" }));

    expect(listedNames()).toEqual(["Hourly triage", "Weekly sweep"]);
    expect(screen.getByText("Runs in this thread")).toBeInTheDocument();
    expect(screen.getByText("Runs in another thread")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Hourly triage" }));
    expect(await screen.findByRole("menuitem", { name: "Pause" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Change time" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Cancel follow-up" })).not.toBeInTheDocument();
  });

  it("creates a text thread's routine to run in that thread", async () => {
    const fake = client([]);
    renderRoutines(fake, { mode: "chat" });
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    await choose("New automation");
    const form = screen.getByRole("form", { name: "New automation" });
    await userEvent.type(within(form).getByLabelText("Name"), "Morning notes");
    await userEvent.type(within(form).getByLabelText("Task for each run"), "Summarise overnight.");
    expect(
      within(form).getByText("Each run is a new turn in this thread with this task."),
    ).toBeInTheDocument();
    await userEvent.click(within(form).getByLabelText("Each run"));
    expect(await screen.findByRole("option", { name: /Starts a new thread/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(form).getByLabelText("Start a fresh session each run"));
    expect(within(form).getByText(/on a fresh session\. Your next message/)).toBeInTheDocument();
    await userEvent.click(within(form).getByRole("button", { name: "Create automation" }));
    expect(fake.createThreadRoutine).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "chat",
        targetPolicy: "same-thread",
        sessionPolicy: "fresh-each-run",
      }),
    );
  });

  it("names a playbook only for a coordinator thread's routine that continues in it", async () => {
    const continueHere = async (form: HTMLElement) => {
      await userEvent.click(within(form).getByLabelText("Each run"));
      await userEvent.click(
        await screen.findByRole("option", { name: "Continues in this thread" }),
      );
    };
    // A checkout thread that does not coordinate offers no playbook.
    const plain = client([]);
    const first = renderRoutines(plain, { mode: "code" });
    await waitFor(() => expect(plain.list).toHaveBeenCalled());
    await choose("New automation");
    await continueHere(screen.getByRole("form", { name: "New automation" }));
    expect(screen.queryByLabelText("Playbook to run (optional)")).toBeNull();
    first.unmount();

    const fake = client([]);
    renderRoutines(fake, { mode: "code", coordinator: true });
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    await choose("New automation");
    const form = screen.getByRole("form", { name: "New automation" });
    expect(within(form).queryByLabelText("Playbook to run (optional)")).toBeNull();
    await userEvent.type(within(form).getByLabelText("Name"), "Nightly triage");
    await userEvent.type(within(form).getByLabelText("Task for each run"), "Triage failures.");
    await continueHere(form);
    await userEvent.type(within(form).getByLabelText("Playbook to run (optional)"), "Triage");
    await userEvent.click(within(form).getByRole("button", { name: "Create automation" }));
    expect(fake.createThreadRoutine).toHaveBeenCalledWith(
      expect.objectContaining({ targetPolicy: "same-thread", playbookName: "Triage" }),
    );
  });

  it("shows that each run is a turn in this thread", async () => {
    const fake = client([]);
    renderRoutines(fake, { mode: "code" });
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    await choose("New automation");
    const form = screen.getByRole("form", { name: "New automation" });
    await userEvent.type(within(form).getByLabelText("Name"), "Triage");
    await userEvent.type(within(form).getByLabelText("Task for each run"), "Triage new issues.");
    await userEvent.click(within(form).getByLabelText("Each run"));
    await userEvent.click(await screen.findByRole("option", { name: "Continues in this thread" }));

    expect(
      within(form).getByText(
        "Each run is a new turn in this thread with this task, at this thread's level when it runs.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(within(form).getByRole("button", { name: "Create automation" }));
    expect(fake.createThreadRoutine).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "code", targetPolicy: "same-thread" }),
    );
  });

  it("moves off a one-time schedule and refuses to pick it again once a run continues in this thread", async () => {
    const fake = client([]);
    renderRoutines(fake, { mode: "code" });
    await waitFor(() => expect(fake.list).toHaveBeenCalled());
    await choose("New automation");
    const form = screen.getByRole("form", { name: "New automation" });
    expect(
      within(form).getByText(/in this Project with this task, asking first\./),
    ).toBeInTheDocument();
    await userEvent.click(within(form).getByLabelText("Starts"));
    await userEvent.click(await screen.findByRole("option", { name: "Run once" }));
    expect(within(form).getByLabelText("Run at")).toBeInTheDocument();

    await userEvent.click(within(form).getByLabelText("Each run"));
    await userEvent.click(await screen.findByRole("option", { name: "Continues in this thread" }));

    expect(within(form).queryByLabelText("Run at")).not.toBeInTheDocument();
    await userEvent.click(within(form).getByLabelText("Starts"));
    expect(await screen.findByRole("option", { name: /Run once/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("lists another thread's follow-up with the Project's routines, labelled as such", async () => {
    const fake = client([followUp({ originThreadId: otherThread } as never)]);
    renderRoutines(fake);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));

    expect(screen.getByText("Follow-up in another thread")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Check for the reply" }));
    expect(await screen.findByRole("menuitem", { name: "Pause" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Change time" })).not.toBeInTheDocument();
  });

  it("gives a finish-wait form the keyboard while its threads are still being read", async () => {
    const fake = {
      ...client([]),
      listFinishWaitTargets: vi.fn(() => new Promise<never>(() => {})),
    };
    renderRoutines(fake);
    await choose("Wait for another thread");

    await screen.findByRole("form", { name: "Wait for another thread" });
    expect(screen.getByRole("combobox", { name: "Watch thread" })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "When" })).toHaveFocus());
  });

  it("arms a thread-finish follow-up through the picker and surfaces missed waits with Run now and Cancel", async () => {
    const waitId = "cc000000-0000-4000-8000-000000000001";
    const missed = automationSummaryFixture({
      displayName: "Follow up after build",
      originThreadId: thisThread,
      targetPolicy: "same-thread",
      trigger: { kind: "thread-finished", condition: "turn-finished" },
      nextDueAt: null,
      finishWait: {
        waitId,
        targetThreadId: otherThread,
        targetMode: "code",
        targetProjectId: AUTOMATION_UI_TEST_IDS.project,
        condition: "turn-finished",
        armedAt: "2026-08-01T10:00:00.000Z",
        expiresAt: "2026-08-18T10:00:00.000Z",
        state: "missed",
        updatedAt: "2026-08-10T10:00:00.000Z",
      },
    } as never);
    const base = client([missed]);
    const fake = {
      ...base,
      listFinishWaitTargets: vi.fn(async () => ({
        kind: "automation-finish-wait-targets" as const,
        targets: [
          {
            threadId: otherThread,
            mode: "code" as const,
            projectId: AUTOMATION_UI_TEST_IDS.project as never,
            projectName: "Reports",
            title: "Build migration",
            status: "idle" as const,
            alreadyTurnFinished: true,
            alreadyDone: false,
            hostId: "local" as never,
          },
        ],
      })),
    };
    const first = renderRoutines(fake);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));
    expect(screen.getByText(/Missed — needs your decision/)).toBeInTheDocument();

    // Open the picker and submit a new thread-finish follow-up.
    await choose("Wait for another thread");
    expect(await screen.findByText(/already finished its last turn/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Wait for thread" }));
    expect(fake.followUp).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "arm-thread-finish-follow-up",
        threadId: thisThread,
        targetThreadId: otherThread,
        condition: "turn-finished",
      }),
    );

    // Run now on the missed wait sends run-missed-finish-wait with its waitId.
    first.unmount();
    const fakeMissed = client([missed]);
    renderRoutines(fakeMissed);
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Follow up after build" }),
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: "Run now" }));
    expect(fakeMissed.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "run-missed-finish-wait",
        automationId: AUTOMATION_UI_TEST_IDS.automation,
        waitId,
      }),
    );
  });

  it("shows the remote computer name for armed, missed, and unavailable cross-host finish waits", async () => {
    const armedRemote = automationSummaryFixture({
      id: nextId(),
      displayName: "Continue after Workstation build",
      originThreadId: thisThread,
      targetPolicy: "same-thread",
      trigger: {
        kind: "thread-finished",
        targetThreadId: otherThread,
        targetMode: "code",
        targetProjectId: AUTOMATION_UI_TEST_IDS.project,
        targetMemberId: "host-workstation-01",
        targetMemberName: "Workstation",
        condition: "turn-finished",
        armedAt: "2026-08-10T10:00:00.000Z",
        expiresAt: "2026-08-17T10:00:00.000Z",
      },
      nextDueAt: null,
      finishWait: {
        waitId: "cc000000-0000-4000-8000-000000000002",
        targetThreadId: otherThread,
        targetMode: "code",
        targetProjectId: AUTOMATION_UI_TEST_IDS.project,
        targetMemberId: "host-workstation-01",
        targetMemberName: "Workstation",
        condition: "turn-finished",
        armedAt: "2026-08-10T10:00:00.000Z",
        expiresAt: "2026-08-17T10:00:00.000Z",
        state: "armed",
        updatedAt: "2026-08-10T10:00:00.000Z",
      },
    } as never);
    const unavailableRemote = automationSummaryFixture({
      id: nextId(),
      displayName: "Verify after Laptop tests",
      originThreadId: thisThread,
      targetPolicy: "same-thread",
      trigger: {
        kind: "thread-finished",
        targetThreadId: otherThread,
        targetMode: "code",
        targetProjectId: AUTOMATION_UI_TEST_IDS.project,
        targetMemberId: "host-laptop-02",
        targetMemberName: "Laptop",
        condition: "turn-finished",
        armedAt: "2026-08-10T10:00:00.000Z",
        expiresAt: "2026-08-17T10:00:00.000Z",
      },
      nextDueAt: null,
      finishWait: {
        waitId: "cc000000-0000-4000-8000-000000000003",
        targetThreadId: otherThread,
        targetMode: "code",
        targetProjectId: AUTOMATION_UI_TEST_IDS.project,
        targetMemberId: "host-laptop-02",
        targetMemberName: "Laptop",
        condition: "turn-finished",
        armedAt: "2026-08-10T10:00:00.000Z",
        expiresAt: "2026-08-17T10:00:00.000Z",
        state: "unavailable",
        updatedAt: "2026-08-10T11:00:00.000Z",
      },
    } as never);

    renderRoutines(client([armedRemote, unavailableRemote]));
    await userEvent.click(await screen.findByRole("button", { name: "Automations 2" }));

    expect(
      within(screen.getByRole("listitem", { name: "Continue after Workstation build" })).getByText(
        /Waiting on thread bb000000 on Workstation/,
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("listitem", { name: "Verify after Laptop tests" })).getByText(
        /Cannot be checked on Laptop/,
      ),
    ).toBeInTheDocument();
  });

  it("names the thread it waits on by its title, where this window lists it", async () => {
    const target = {
      targetThreadId: otherThread,
      targetMode: "code",
      targetProjectId: AUTOMATION_UI_TEST_IDS.project,
      condition: "turn-finished",
      armedAt: "2026-08-10T10:00:00.000Z",
      expiresAt: "2026-08-17T10:00:00.000Z",
    };
    const waiting = automationSummaryFixture({
      id: nextId(),
      displayName: "Continue after the build",
      originThreadId: thisThread,
      targetPolicy: "same-thread",
      trigger: { kind: "thread-finished", ...target },
      nextDueAt: null,
      finishWait: {
        waitId: "cc000000-0000-4000-8000-000000000004",
        ...target,
        state: "armed",
        updatedAt: "2026-08-10T10:00:00.000Z",
      },
    } as never);
    render(
      <ThreadReferencesContext.Provider
        value={
          {
            chat: [],
            work: [],
            code: [{ threadId: otherThread, title: "Build the importer" }],
            withProviderMark: (thread: unknown) => thread,
            projects: [],
            onOpen: vi.fn(),
          } as never
        }
      >
        <Panel
          client={client([waiting])}
          mode="work"
          projectId={AUTOMATION_UI_TEST_IDS.project}
          threadId={thisThread}
        />
      </ThreadReferencesContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Automations 1" }));
    expect(
      within(screen.getByRole("listitem", { name: "Continue after the build" })).getByText(
        /Waiting on “Build the importer”/,
      ),
    ).toBeInTheDocument();
  });
});
