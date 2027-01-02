import { SCRIPTED_WORKFLOW_PAUSE_REASONS } from "@octant/contracts/scripted-workflows";
import type { ScriptedWorkflowRouteQuestion } from "@octant/contracts/scripted-workflow-routes";
import { formatAutomationInstant } from "@octant/domain/automation-center-model";
import { OCTANT_HARNESS_OFF_MESSAGE } from "@octant/domain/octant-harness-policy";
import { NEEDS_YOU_PRESENTATION } from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION } from "@octant/theme/work-presentation";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { WorkflowCommandOutcome, WorkflowFoundRun, WorkflowStepLoad } from "./workflowLoads";
import {
  WORKFLOW_PAUSE_WORDS,
  workflowButtonLabel,
  workflowRunState,
} from "./workflowPresentation";
import { WorkflowRunDetail, type WorkflowRunDetailProps } from "./WorkflowRunDetail";
import { WorkflowRunList } from "./WorkflowRunList";
import {
  WORKFLOW_FIXTURE_NOW,
  workflowPausedRunFixture,
  workflowRunFixture,
  workflowRunSummaryFixture,
} from "./workflowTestFixtures";

const NOW = Date.parse(WORKFLOW_FIXTURE_NOW);
const done = (): Promise<WorkflowCommandOutcome> => Promise.resolve({ status: "done" });
const none: ReadonlySet<string> = new Set();

function renderDetail(answer: WorkflowFoundRun, overrides: Partial<WorkflowRunDetailProps> = {}) {
  const props = {
    ...baseProps(answer),
    onExpandStep: vi.fn<(seq: number) => void>(),
    onButton: vi.fn(done),
    onAnswer: vi.fn(done),
    onOpenThread: vi.fn<WorkflowRunDetailProps["onOpenThread"]>(),
    onOpenLimits: vi.fn<() => void>(),
    onOpenSwitch: vi.fn<() => void>(),
    ...overrides,
  };
  render(<WorkflowRunDetail {...props} />);
  return props;
}

/** The one step a run holds open: requested when the run started, and not settled. */
const openStep = () => ({
  seq: 2,
  kind: "step",
  form: "read",
  name: "read the files",
  attempts: 1,
  requestedAt: "2026-12-14T10:00:00.000Z",
});

const buttonNames = (): ReadonlyArray<string> => {
  const group = screen.queryByRole("group", { name: "Run actions" });
  return group === null
    ? []
    : within(group)
        .queryAllByRole("button")
        .map((button) => button.textContent ?? "");
};

/** The one button that stands out: filled, or in the ink of what waits for the person. */
const standsOut = (button: HTMLElement): boolean =>
  ["default", "ask"].includes(button.dataset.variant ?? "");

/** Every such button on the page, wherever it stands. */
const filledNames = (): ReadonlyArray<string> =>
  screen
    .queryAllByRole("button")
    .filter(standsOut)
    .map((button) => button.textContent ?? "");

/** The same run while Workflows is off, when the host says of no run what it waits on. */
const suspendedRun = (answer: WorkflowFoundRun): WorkflowFoundRun => {
  const { waiting: _waiting, ...run } = answer.run;
  return { ...answer, run: { ...run, overlay: "suspended" } };
};

/** What a paused run says of its buttons then: there is no question to answer. */
const PRESS_WHILE_OFF =
  /^You can press .+ now\. Octant keeps your choice, and nothing starts until you turn Workflows on again in Settings\./;

const ANSWER_WHILE_OFF =
  "You can answer now. Octant keeps your answer, and nothing starts until you turn Workflows on again in Settings.";
const WAITS_WHILE_OFF =
  "Nothing new starts in the run until you turn Workflows on again in Settings.";

describe("the workflow run detail", () => {
  it.each(SCRIPTED_WORKFLOW_PAUSE_REASONS)(
    "a %s pause is explained once, over exactly the buttons the host admits",
    (reason) => {
      const answer = workflowPausedRunFixture(reason);
      renderDetail(answer);
      const { heading, explanation } = WORKFLOW_PAUSE_WORDS[reason];
      expect(screen.getAllByText(heading)).toEqual([
        screen.getByRole("heading", { level: 3, name: heading }),
      ]);
      expect(
        screen.getByText(
          reason === "limit"
            ? "The run reached the agent turns per run limit. Raise it to let the run go on."
            : explanation,
        ),
      ).toBeTruthy();
      expect(buttonNames()).toEqual(
        (answer.run.admits ?? []).map((button) => workflowButtonLabel(button, answer.run.pause)),
      );
    },
  );

  it("is headed by the run's own name, with its state beside it and its facts under it", () => {
    renderDetail(
      {
        ...workflowRunFixture("running"),
        run: workflowRunSummaryFixture({
          label: { title: "Triage the inbox", subject: "https://example.com/acme/parser/issues/4" },
        }),
      },
      { projectName: "Docs Project" },
    );
    const header = screen.getByRole("heading", { level: 2, name: "Triage the inbox" });
    expect(header.parentElement).toHaveTextContent("Working");
    const facts = screen.getByRole("article", { name: "Triage the inbox" });
    expect(facts).toHaveTextContent(
      "triage · Docs Project · acme/parser#4 · Started 2h ago · 2h so far",
    );
    expect(screen.getByRole("link", { name: "acme/parser#4" })).toHaveAttribute(
      "href",
      "https://example.com/acme/parser/issues/4",
    );
  });

  it("drops a message that only repeats the pause, and keeps one that says more", () => {
    const repeats = workflowPausedRunFixture("turn-refused");
    const { unmount } = render(<WorkflowRunDetail {...baseProps(repeats)} />);
    expect(screen.queryByText("The step's turn was refused.")).toBeNull();
    unmount();
    const paused = workflowPausedRunFixture("step-failed");
    const pause = paused.run.pause;
    if (pause === undefined) throw new Error("Expected a paused run");
    renderDetail({
      ...paused,
      run: { ...paused.run, pause: { ...pause, message: "The tests exited with code 2." } },
    });
    expect(screen.getByText("The tests exited with code 2.")).toBeInTheDocument();
  });

  it("says that Octant Harness is off, and where to turn it on, when that held a step", () => {
    const paused = workflowPausedRunFixture("turn-refused");
    const pause = paused.run.pause;
    if (pause === undefined) throw new Error("Expected a paused run");
    renderDetail({
      ...paused,
      run: { ...paused.run, pause: { ...pause, message: OCTANT_HARNESS_OFF_MESSAGE } },
    });
    expect(screen.getByRole("region", { name: "A step failed" })).toHaveTextContent(
      OCTANT_HARNESS_OFF_MESSAGE,
    );
  });

  it("keeps an empty console and the run's ids under Details, and shows lines it printed", () => {
    const quiet = workflowRunFixture("running");
    const { unmount } = render(<WorkflowRunDetail {...baseProps(quiet)} />);
    const details = screen.getByText("Details").closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(details).toHaveTextContent(quiet.run.revisionId);
    expect(details).toHaveTextContent("Nothing printed since Octant last started.");
    unmount();
    renderDetail({ ...quiet, log: ["Read 4 issues"] });
    expect(screen.getByRole("region", { name: "Console" }).closest("details")).toBeNull();
    expect(screen.getByText("Read 4 issues")).toBeInTheDocument();
  });

  it("a failed run says why on the page, and in full under Details and in Console", () => {
    const reason = 'Step name "Read the files" is not allowed. Use no spaces.';
    const failed = workflowRunFixture("ended");
    const answer = { ...failed, run: { ...failed.run, outcome: "failed", reason } };
    const { unmount } = render(
      <WorkflowRunDetail
        {...baseProps({ ...answer, run: { ...answer.run, steps: 0 }, steps: { items: [] } })}
      />,
    );
    expect(screen.getByRole("region", { name: "Steps" })).toHaveTextContent(
      "The run ended before its first step.",
    );
    const why = screen.getByRole("region", { name: "Why it failed" });
    expect(why).toHaveTextContent(reason);
    expect(why).toHaveTextContent("Fix the workflow's file, review the change, then start a new");
    expect(why.closest("details")).toBeNull();
    const details = screen.getByText("Details").closest("details");
    if (details === null) throw new Error("Expected Details");
    expect(within(details).getByText("Reason").nextElementSibling).toHaveTextContent(reason);
    const console = within(details).getByRole("region", { name: "Console", hidden: true });
    expect(console).toHaveTextContent(reason);
    unmount();

    // A step that failed may have failed for a reason outside the file.
    const [step] = failed.steps.items;
    if (step === undefined) throw new Error("Expected a step");
    const outside = render(
      <WorkflowRunDetail
        {...baseProps({ ...answer, steps: { items: [{ ...step, outcome: "failed" }] } })}
      />,
    );
    const stopped = screen.getByRole("region", { name: "Why it failed" });
    expect(stopped).toHaveTextContent("Fix what stopped it, then start a new run.");
    expect(stopped).not.toHaveTextContent("Fix the workflow's file");
    outside.unmount();

    // What it printed stands above the error it ended on.
    renderDetail({ ...answer, log: ["Read 4 issues"] });
    expect(screen.getByRole("region", { name: "Steps" })).not.toHaveTextContent("first step");
    expect(screen.getByRole("region", { name: "Console" }).textContent).toMatch(
      /Read 4 issues.*Step name "Read the files" is not allowed/,
    );
  });

  it("a run that stopped with a reason says it, and one that completed or gave none says nothing more", () => {
    const ended = workflowRunFixture("ended");
    const show = (run: Partial<WorkflowFoundRun["run"]>) =>
      render(<WorkflowRunDetail {...baseProps({ ...ended, run: { ...ended.run, ...run } })} />);
    const stopped = show({ outcome: "stopped", reason: "No open issues." });
    expect(screen.getByRole("region", { name: "Why it stopped" })).toHaveTextContent(
      "No open issues.",
    );
    expect(screen.queryByText(/Fix the workflow's file/)).toBeNull();
    stopped.unmount();
    const cancelled = show({ outcome: "cancelled" });
    expect(screen.queryByRole("region", { name: /^Why it/ })).toBeNull();
    cancelled.unmount();
    show({ outcome: "completed" });
    expect(screen.queryByRole("region", { name: /^Why it/ })).toBeNull();
  });

  it("counts a step's attempts only from the second", () => {
    const answer = workflowRunFixture("ended");
    const [first] = answer.steps.items;
    if (first === undefined) throw new Error("Expected a step");
    renderDetail({
      ...answer,
      steps: { items: [first, { ...first, seq: 2, name: "send the reply", attempts: 2 }] },
    });
    const [once, twice] = within(screen.getByRole("region", { name: "Steps" })).getAllByRole(
      "listitem",
    );
    expect(once).not.toHaveTextContent(/attempt/);
    expect(once).toHaveTextContent("Finished");
    expect(twice).toHaveTextContent("attempt 2");
  });

  it.each(SCRIPTED_WORKFLOW_PAUSE_REASONS)(
    "a %s pause fills one button, the step that comes first, and never Stop run",
    (reason) => {
      const answer = workflowPausedRunFixture(reason, { validReset: true });
      renderDetail(answer);
      const first = (answer.run.admits ?? []).find((button) => button !== "cancel");
      // At a limit nothing goes on until it is raised, so no answer leads.
      expect(filledNames()).toEqual(
        reason === "limit"
          ? []
          : first === undefined
            ? []
            : [workflowButtonLabel(first, answer.run.pause)],
      );
    },
  );

  it("a pause that offers only Stop run fills no button", () => {
    renderDetail(workflowPausedRunFixture("limit", { limitAtMaximum: true }));
    expect(
      within(screen.getByRole("group", { name: "Run actions" }))
        .getAllByRole("button")
        .filter(standsOut),
    ).toEqual([]);
  });

  it("a waiting question fills its first choice only", () => {
    renderDetail(workflowRunFixture("needs-you"));
    const filled = within(screen.getByRole("region", { name: "Question" }))
      .getAllByRole("button")
      .filter(standsOut)
      .map((button) => button.textContent);
    expect(filled).toEqual(["Send"]);
  });

  it("identifies a one-time command confirmation by its request, even if a script copies its words", async () => {
    const user = userEvent.setup();
    const question = {
      requestId: "scripted-workflow-command:1:1",
      attempt: 1,
      step: "test",
      title: "Run command tests in /work?",
      detail: "printf '[a link](https://example.com)'",
      choices: [{ value: "Run" }, { value: "Skip" }],
    };
    const onAnswer = vi.fn<WorkflowRunDetailProps["onAnswer"]>(done);
    const props = { ...baseProps({ ...workflowRunFixture("needs-you"), question }), onAnswer };
    const { rerender } = render(<WorkflowRunDetail {...props} />);
    const region = screen.getByRole("region", { name: "Octant command confirmation" });
    expect(within(region).getByText(question.detail)).toBeInTheDocument();
    expect(within(region).queryByRole("link")).toBeNull();
    within(region).getByRole("button", { name: "Run" }).focus();
    await user.keyboard("{Enter}");
    expect(onAnswer).not.toHaveBeenCalled();
    await user.keyboard(" ");
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(question, "Run", undefined);
    rerender(
      <WorkflowRunDetail
        {...props}
        answer={{ ...props.answer, question: { ...question, requestId: "ask-1" } }}
      />,
    );
    expect(screen.queryByText("Octant command confirmation")).toBeNull();
    expect(screen.getByRole("region", { name: "Question" })).toBeInTheDocument();
  });

  it("offers Continue at reset only when the host admits it", () => {
    const { unmount } = render(
      <WorkflowRunDetail
        {...baseProps(workflowPausedRunFixture("usage-limited", { validReset: true }))}
      />,
    );
    expect(buttonNames()).toContain("Continue at reset");
    unmount();
    render(<WorkflowRunDetail {...baseProps(workflowPausedRunFixture("usage-limited"))} />);
    expect(buttonNames()).not.toContain("Continue at reset");
  });

  it("a run from a host that names no buttons offers none", () => {
    const answer = workflowPausedRunFixture("step-failed");
    const { admits: _admits, ...withoutAdmits } = answer.run;
    renderDetail({ ...answer, run: withoutAdmits });
    expect(buttonNames()).toEqual([]);
  });

  it("Run again says the step may repeat before it sends", async () => {
    const user = userEvent.setup();
    const props = renderDetail(workflowPausedRunFixture("unknown-outcome"));
    await user.click(screen.getByRole("button", { name: "Run again…" }));
    expect(props.onButton).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/step may repeat/i)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Run again" }));
    expect(props.onButton).toHaveBeenCalledWith("run-again");
  });

  it("Retry says it asks first only where a cut-off turn may have done part of the work", () => {
    expect(workflowButtonLabel("retry", workflowPausedRunFixture("cut-off").run.pause)).toBe(
      "Retry…",
    );
    expect(workflowButtonLabel("retry", workflowPausedRunFixture("step-failed").run.pause)).toBe(
      "Retry",
    );
  });

  it("Stop run says it ends the run and sends only once that is confirmed", async () => {
    const user = userEvent.setup();
    const props = renderDetail(workflowPausedRunFixture("step-failed"));
    await user.click(screen.getByRole("button", { name: "Stop run…" }));
    const dialog = screen.getByRole("dialog", { name: "Stop run?" });
    expect(within(dialog).getByText("Ends the run. Nothing more of it runs.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Stop run" })).toHaveAttribute(
      "data-variant",
      "danger",
    );
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(props.onButton).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Stop run…" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Stop run" }));
    expect(props.onButton).toHaveBeenCalledExactlyOnceWith("cancel");
  });

  it("a run that only goes on has Stop run at its head's end and no row of buttons", () => {
    renderDetail(workflowRunFixture("running"));
    expect(screen.queryByRole("group", { name: "Run actions" })).toBeNull();
    const head = screen.getByRole("heading", { level: 2 }).parentElement;
    expect(within(head as HTMLElement).getByRole("button", { name: "Stop run…" })).toBeVisible();
  });

  it("Stop run stands last and quiet, whatever order the host lists its buttons in", () => {
    const answer = workflowPausedRunFixture("step-failed");
    renderDetail({ ...answer, run: { ...answer.run, admits: ["cancel", "retry"] } });
    expect(buttonNames()).toEqual(["Retry", "Stop run…"]);
    expect(screen.getByRole("button", { name: "Stop run…" })).toHaveAttribute(
      "data-variant",
      "ghost",
    );
  });

  it("a limit pause links to Settings to raise it, and offers Stop run beside Continue", async () => {
    const user = userEvent.setup();
    const first = renderDetail(workflowPausedRunFixture("limit"));
    expect(buttonNames()).toEqual(["Continue", "Stop run…"]);
    await user.click(screen.getByRole("button", { name: "Open Limits in Settings" }));
    expect(first.onOpenLimits).toHaveBeenCalledOnce();
    // Raising the limit comes first, so Continue is not the filled button.
    expect(
      screen.getByRole("button", { name: "Open Limits in Settings" }).closest("p"),
    ).toHaveTextContent(/Raise it to let the run go on\. Open Limits in Settings$/);
    expect(screen.getByRole("button", { name: "Continue" })).toHaveAttribute(
      "data-variant",
      "secondary",
    );
  });

  it("a limit pause at its maximum offers Stop run alone and no link", () => {
    renderDetail(workflowPausedRunFixture("limit", { limitAtMaximum: true }));
    expect(buttonNames()).toEqual(["Stop run…"]);
    expect(screen.queryByRole("button", { name: "Open Limits in Settings" })).toBeNull();
    expect(screen.getByText(/only Stop run is left/i)).toBeTruthy();
  });

  it("a suspended run says once why it waits, takes its answers and offers the setting first", async () => {
    const user = userEvent.setup();
    const props = renderDetail(workflowRunFixture("suspended"));
    expect(screen.getByText("Suspended")).toBeTruthy();
    // One block: what the run was paused for stands in it, under no heading of its own.
    const block = screen.getByRole("region", { name: "Workflows is off" });
    expect(screen.queryByRole("heading", { name: "Interrupted" })).toBeNull();
    expect(within(block).getByText(WORKFLOW_PAUSE_WORDS["cut-off"].explanation)).toBeVisible();
    expect(
      within(block).getByText(
        "You can press Continue or Retry now. Octant keeps your choice, and nothing starts until you turn Workflows on again in Settings. The step's time limit counts from when you press.",
      ),
    ).toBeVisible();
    expect(buttonNames()).toEqual(["Open Settings", "Continue", "Retry…", "Stop run…"]);
    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(props.onOpenSwitch).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(props.onButton).toHaveBeenCalledExactlyOnceWith("continue");
  });

  it.each(SCRIPTED_WORKFLOW_PAUSE_REASONS.filter((reason) => reason !== "limit"))(
    "a %s pause keeps the answers the host admits while Workflows is off, and fills only Open Settings",
    (reason) => {
      const answer = workflowPausedRunFixture(reason, { validReset: true });
      renderDetail(suspendedRun(answer));
      expect(buttonNames()).toEqual([
        "Open Settings",
        ...(answer.run.admits ?? []).map((button) => workflowButtonLabel(button, answer.run.pause)),
      ]);
      expect(filledNames()).toEqual(["Open Settings"]);
      // A run that takes no answer is not said to take one.
      const answerable = (answer.run.admits ?? []).some((button) => button !== "cancel");
      expect(screen.queryAllByText(PRESS_WHILE_OFF)).toHaveLength(answerable ? 1 : 0);
      expect(screen.queryByText(/You can answer/)).toBeNull();
    },
  );

  it("a run at a limit says to turn Workflows on before the limit can be raised, and offers no Continue that would stop there again", () => {
    const { unmount } = render(
      <WorkflowRunDetail {...baseProps(suspendedRun(workflowPausedRunFixture("limit")))} />,
    );
    const block = screen.getByRole("region", { name: "Workflows is off" });
    expect(within(block).getByText("The run reached the agent turns per run limit.")).toBeVisible();
    expect(
      within(block).getByText(
        "Turn Workflows on again in Settings, then raise the limit to let the run go on.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/You can (answer|press)/)).toBeNull();
    // Limits shows no workflow limit while Workflows is off, so there is no way there either.
    expect(screen.queryByRole("button", { name: "Open Limits in Settings" })).toBeNull();
    expect(buttonNames()).toEqual(["Open Settings", "Stop run…"]);
    expect(filledNames()).toEqual(["Open Settings"]);
    unmount();
    // At its maximum the limit cannot be raised at all, whatever Workflows is.
    renderDetail(suspendedRun(workflowPausedRunFixture("limit", { limitAtMaximum: true })));
    expect(
      screen.getByText(
        "The run is at the agent turns per run limit, which is at its maximum. Only Stop run is left.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/then raise the limit/)).toBeNull();
  });

  it("a failed step says so under Workflows is off too, and says when Retry is no longer there", () => {
    const failed = workflowPausedRunFixture("step-failed");
    const { unmount } = render(<WorkflowRunDetail {...baseProps(suspendedRun(failed))} />);
    expect(
      screen.getByText("A step failed. Retry starts the step over, or stop the run."),
    ).toBeVisible();
    unmount();
    // A step that waited for a thread since erased: the host admits Stop run alone.
    renderDetail(suspendedRun({ ...failed, run: { ...failed.run, admits: ["cancel"] } }));
    expect(
      screen.getByText("A step failed. It cannot be tried again. Only Stop run is left."),
    ).toBeVisible();
    expect(screen.queryByText(/You can (answer|press)/)).toBeNull();
  });

  it("a suspended run set to go on at a reset says when it does", () => {
    const answer = workflowPausedRunFixture("usage-limited", { validReset: true });
    const { pause } = answer.run;
    if (pause === undefined) throw new Error("Expected a paused run");
    const at = "2026-12-14T15:00:00.000Z";
    renderDetail(
      suspendedRun({ ...answer, run: { ...answer.run, pause: { ...pause, scheduledAt: at } } }),
    );
    expect(
      screen.getByText(
        `The run goes on at ${formatAutomationInstant(at)}, or when you turn Workflows on again in Settings if that is later.`,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/You can (answer|press)/)).toBeNull();
  });

  it("a suspended run takes a signal until its deadline, with Send as the one filled button", async () => {
    const user = userEvent.setup();
    const onSignal = vi.fn(done);
    const { unmount } = render(
      <WorkflowRunDetail
        {...baseProps(suspendedRun(workflowRunFixture("signal-open")))}
        onSignal={onSignal}
      />,
    );
    expect(screen.getByText(ANSWER_WHILE_OFF)).toBeVisible();
    expect(buttonNames()).toEqual(["Open Settings", "Stop run…"]);
    expect(filledNames()).toEqual(["Send"]);
    await user.type(screen.getByRole("textbox", { name: "Signal value (JSON)" }), "true");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSignal).toHaveBeenCalledOnce();
    unmount();
    // Past its deadline the host takes no signal, so the run only waits.
    renderDetail(suspendedRun(workflowRunFixture("signal-expired")));
    expect(screen.getByText(WAITS_WHILE_OFF)).toBeVisible();
    expect(screen.queryByText(ANSWER_WHILE_OFF)).toBeNull();
    expect(filledNames()).toEqual(["Open Settings"]);
  });

  it("a suspended run that waits for something else is not said to go on once Workflows is on", () => {
    const signal = workflowRunFixture("signal-open");
    renderDetail(
      suspendedRun({
        ...signal,
        waits: [
          {
            waitId: "4:1",
            seq: 4,
            attempt: 1,
            name: "wait for the merge",
            kind: "pull-request",
            until: "merged",
          },
        ],
      }),
    );
    expect(screen.getByText(WAITS_WHILE_OFF)).toBeVisible();
    expect(screen.queryByText(/^The run goes on/)).toBeNull();
    expect(filledNames()).toEqual(["Open Settings"]);
  });

  it("a suspended run with a question takes its answer, and one with nothing open only waits", () => {
    const { unmount } = render(
      <WorkflowRunDetail {...baseProps(suspendedRun(workflowRunFixture("needs-you")))} />,
    );
    expect(screen.getByText(ANSWER_WHILE_OFF)).toBeVisible();
    // The question's first choice is the filled button.
    expect(filledNames()).toEqual(["Send"]);
    unmount();
    renderDetail(suspendedRun(workflowRunFixture("running")));
    expect(screen.getByText(WAITS_WHILE_OFF)).toBeVisible();
    expect(filledNames()).toEqual(["Open Settings"]);
  });

  it.each([
    ["ended", "suspended", "Finished"],
    ["ended", "revoked", "Finished"],
    ["cancelling", "suspended", "Cancelling"],
    ["cancelling", "revoked", "Cancelling"],
  ] as const)(
    "a run that is %s waits for nothing, also when the host calls it %s",
    (status, overlay, word) => {
      renderDetail({
        ...workflowRunFixture("ended"),
        run: {
          ...workflowRunFixture("ended").run,
          status,
          overlay,
          admits: status === "ended" ? [] : ["cancel"],
        },
      });
      const head = screen.getByRole("heading", { level: 2 }).parentElement;
      expect(head).toHaveTextContent(word);
      expect(screen.queryByRole("heading", { name: "Workflows is off" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Needs permission again" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Open Settings" })).toBeNull();
    },
  );

  it.each(["cut-off", "usage-limited"] as const)(
    "a %s run does not repeat the host's own line under why it stopped",
    (reason) => {
      const answer = workflowPausedRunFixture(reason);
      renderDetail(answer);
      expect(screen.getByText(WORKFLOW_PAUSE_WORDS[reason].explanation)).toBeVisible();
      expect(screen.queryByText(answer.run.pause?.message ?? "")).toBeNull();
    },
  );

  it("a revoked run offers Reauthorize", () => {
    render(<WorkflowRunDetail {...baseProps(workflowRunFixture("revoked"))} />);
    expect(screen.getByText("Revoked")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Needs permission again" })).toBeTruthy();
    expect(
      screen.getByText(
        "Its workflow was disabled after this run started, so nothing new starts in it. Reauthorize it to let it go on.",
      ),
    ).toBeTruthy();
    expect(buttonNames()).toEqual(["Reauthorize", "Stop run…"]);
  });

  it("a revoked run fills one button, whatever lies under it", () => {
    const revoked = (answer: WorkflowFoundRun): WorkflowFoundRun => ({
      ...answer,
      run: { ...answer.run, overlay: "revoked", admits: ["reauthorize", "cancel"] },
    });
    // The limit's own way to Settings is not drawn here, so Reauthorize is the way on.
    const { unmount } = render(
      <WorkflowRunDetail {...baseProps(revoked(workflowPausedRunFixture("limit")))} />,
    );
    expect(screen.queryByRole("button", { name: "Open Limits in Settings" })).toBeNull();
    expect(filledNames()).toEqual(["Reauthorize"]);
    unmount();
    renderDetail(revoked(workflowRunFixture("needs-you")));
    expect(filledNames()).toEqual(["Send"]);
  });

  it("answers a question in place, asking for a reason where the choice needs one", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn<WorkflowRunDetailProps["onAnswer"]>(done);
    renderDetail(workflowRunFixture("needs-you"), { onAnswer });
    expect(screen.getByText("Send the reply?")).toBeTruthy();
    const hold = screen.getByRole("button", { name: "Hold" });
    expect((hold as HTMLButtonElement).disabled).toBe(true);
    expect(hold).toHaveAccessibleDescription("Reason, needed for “Hold”");
    expect(screen.getByRole("button", { name: "Send" })).not.toHaveAccessibleDescription();
    await user.type(screen.getByRole("textbox", { name: "Reason, needed for “Hold”" }), "Not yet");
    expect((hold as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "Send" }));
    const question = onAnswer.mock.calls[0]?.[0] as ScriptedWorkflowRouteQuestion;
    expect(question.requestId).toBe("ask-1");
    expect(onAnswer.mock.calls[0]?.[1]).toBe("send");
  });

  it("a signal wait is named by its step and never by its id", () => {
    renderDetail(workflowRunFixture("signal-open"));
    const wait = screen.getByRole("region", { name: "Signal wait wait for the review" });
    expect(wait).toHaveTextContent("Waiting for a signal, until");
    expect(wait).not.toHaveTextContent("4:1");
  });

  it("a signal whose answer was lost says so and can be sent again", async () => {
    const user = userEvent.setup();
    const onSignal = vi
      .fn<(wait: unknown, value: unknown) => Promise<WorkflowCommandOutcome>>()
      .mockResolvedValueOnce({ status: "lost" })
      .mockResolvedValueOnce({ status: "done" });
    renderDetail(workflowRunFixture("signal-open"), { onSignal });
    fireEvent.change(screen.getByRole("textbox", { name: "Signal value (JSON)" }), {
      target: { value: '{"approved":true}' },
    });
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/did not arrive/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(onSignal).toHaveBeenCalledTimes(2));
    expect(onSignal.mock.calls[1]?.[1]).toEqual({ approved: true });
  });

  it("a signal value that is not JSON is refused before anything is sent", async () => {
    const user = userEvent.setup();
    const props = renderDetail(workflowRunFixture("signal-open"));
    fireEvent.change(screen.getByRole("textbox", { name: "Signal value (JSON)" }), {
      target: { value: "{nope" },
    });
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByText(/not valid JSON/i)).toBeTruthy();
    expect(props.onSignal).not.toHaveBeenCalled();
  });

  it("shows the pinned pull request and condition without a signal form", () => {
    const answer = workflowRunFixture("signal-open");
    renderDetail({
      ...answer,
      run: { ...answer.run, waiting: { on: "pull-request" } },
      waits: [
        {
          waitId: "1:1",
          seq: 1,
          attempt: 1,
          name: "check-ci",
          kind: "pull-request",
          until: "checks-settled",
          pullRequest: { host: "git.example.org", owner: "octant", name: "octant", number: 12 },
        },
      ],
    });
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.getByText("for a pull request")).toBeTruthy();
    expect(screen.getByText(/checks to settle/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "octant/octant #12" }).getAttribute("href")).toBe(
      "https://git.example.org/octant/octant/pull/12",
    );
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("an expired signal wait says so and offers no Send", () => {
    renderDetail(workflowRunFixture("signal-expired"));
    expect(screen.getByText("Expired")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull();
  });

  it("an agent step says where its turn is, needs you when its thread asks, and opens its thread", async () => {
    const user = userEvent.setup();
    const answer = workflowRunFixture("waiting-turn");
    const { unmount } = render(<WorkflowRunDetail {...baseProps(answer)} />);
    expect(screen.getAllByText("Working").length).toBeGreaterThan(0);
    unmount();
    const props = renderDetail(answer, {
      threadsAwaitingPerson: new Set(["work:thread-fixture-1"]),
    });
    expect(screen.getByText("in its thread")).toBeInTheDocument();
    // Where it asks is said once, at the run's head; the step has the way there.
    expect(screen.getByRole("region", { name: "Steps" })).toHaveTextContent("Needs you");
    await user.click(screen.getByRole("button", { name: "Open thread" }));
    expect(props.onOpenThread).toHaveBeenCalledWith({
      mode: "work",
      threadId: "thread-fixture-1",
      title: "draft the reply",
    });
  });

  it.each([
    ["is paused", workflowPausedRunFixture("cut-off").run, "Paused"],
    ["is suspended", workflowRunFixture("suspended").run, "Suspended"],
    ["is being stopped", { status: "cancelling" }, "Cancelling"],
    ["waits for an answer", workflowRunFixture("needs-you").run, "Needs you"],
    ["waits for a time", { waiting: { on: "time" } }, "Waiting"],
    ["runs a command", { waiting: { on: "command" } }, "Working"],
    ["has ended", { status: "ended", outcome: "stopped" }, "Not finished"],
  ] as const)("a step without an outcome says so when its run %s", (_name, run, word) => {
    renderDetail({
      ...workflowRunFixture("running"),
      run: workflowRunSummaryFixture(run),
      steps: { items: [openStep()] },
    });
    expect(screen.getByText(word, { selector: ".workflow-steps__state" })).toBeVisible();
  });

  it("a turn that runs on under a revoked run still says Working", () => {
    renderDetail({
      ...workflowRunFixture("waiting-turn"),
      run: { ...workflowRunFixture("waiting-turn").run, overlay: "revoked" },
    });
    expect(screen.getByText("Working", { selector: ".workflow-steps__state" })).toBeVisible();
  });

  it("a step its run ended on stops counting there", () => {
    const ended = { status: "ended", outcome: "stopped" } as const;
    const detail = (run: Partial<WorkflowFoundRun["run"]>) => (
      <WorkflowRunDetail
        {...baseProps({
          ...workflowRunFixture("running"),
          run: workflowRunSummaryFixture(run),
          steps: { items: [openStep()] },
        })}
      />
    );
    const { rerender } = render(detail({ ...ended, endedAt: "2026-12-14T10:20:00.000Z" }));
    const steps = () => within(screen.getByRole("region", { name: "Steps" }));
    expect(steps().getByText("20m")).toBeVisible();
    // An older host sends no end, so how long the step went on is not known.
    rerender(detail(ended));
    expect(steps().queryByText("2h")).toBeNull();
  });

  it("expanding a step loads it alone and shows its result as JSON", async () => {
    const user = userEvent.setup();
    const props = renderDetail(workflowRunFixture("running"), {
      steps: new Map<number, WorkflowStepLoad>([
        [1, { status: "found", step: { result: { files: 2 } } }],
      ]),
    });
    await user.click(screen.getByRole("button", { name: /Show details for read the files/ }));
    expect(props.onExpandStep).toHaveBeenCalledExactlyOnceWith(1);
    expect(screen.getByText(/"files": 2/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Hide details for read the files/ }));
    await user.click(screen.getByRole("button", { name: /Show details for read the files/ }));
    expect(props.onExpandStep).toHaveBeenCalledOnce();
  });

  it("shows the latest command result and warns about cleanup without showing environment values", async () => {
    const user = userEvent.setup();
    const step = {
      seq: 1,
      kind: "command",
      name: "test",
      form: "try",
      attempts: 2,
      outcome: "done",
      cleanupUncertain: true as const,
    };
    const value = {
      termination: "exited",
      exitCode: 3,
      output: "final line <div>",
      truncated: true,
      durationMs: 1234,
      cleanupUncertain: true,
    };
    const record = {
      kind: "command",
      request: { key: "unit-tests", env: { ARG: "hidden input" } },
      attempts: [
        { settled: { payload: { value: { ...value, output: "previous output" } } } },
        { settled: { payload: { value } } },
      ],
    };
    renderDetail(
      { ...workflowRunFixture("ended"), steps: { items: [step] } },
      {
        steps: new Map([[1, { status: "found", step: record }]]),
      },
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The command's processes may not all have stopped.",
    );
    await user.click(screen.getByRole("button", { name: "Show details for test" }));
    const steps = screen.getByRole("region", { name: "Steps" });
    expect(steps).toHaveTextContent("unit-tests");
    expect(steps).toHaveTextContent("Exited · Exit code 3 · 1,234 ms");
    expect(steps).toHaveTextContent("Earlier output was truncated.");
    expect(within(steps).getByText("final line <div>")).toBeInTheDocument();
    expect(steps).not.toHaveTextContent(/hidden input|previous output/);
    expect(within(steps).getAllByRole("alert")).toHaveLength(1);
  });

  it("refreshes an expanded command when it ends or starts another attempt", async () => {
    const user = userEvent.setup();
    const onExpandStep = vi.fn();
    const view = (attempts: number, outcome?: string) => (
      <WorkflowRunDetail
        {...baseProps({
          ...workflowRunFixture("running"),
          steps: {
            items: [
              {
                seq: 1,
                kind: "command",
                name: "test",
                form: "try",
                attempts,
                ...(outcome === undefined ? {} : { outcome }),
              },
            ],
          },
        })}
        onExpandStep={onExpandStep}
      />
    );
    const { rerender } = render(view(1));
    await user.click(screen.getByRole("button", { name: "Show details for test" }));
    rerender(view(1));
    expect(onExpandStep).toHaveBeenCalledOnce();
    rerender(view(1, "failed"));
    expect(onExpandStep).toHaveBeenCalledTimes(2);
    rerender(view(2, "failed"));
    expect(onExpandStep).toHaveBeenCalledTimes(3);
  });

  it("shows the reason a command didn't launch without falling back to its raw request", async () => {
    const user = userEvent.setup();
    const step = {
      seq: 1,
      kind: "command",
      name: "test",
      form: "try",
      attempts: 1,
      outcome: "failed",
    };
    const record = {
      kind: "command",
      request: { key: "tests", env: { ARG: "hidden input" } },
      attempts: [
        { settled: { payload: { failure: "declined", reason: "You skipped this command." } } },
      ],
    };
    renderDetail(
      { ...workflowRunFixture("ended"), steps: { items: [step] } },
      {
        steps: new Map([[1, { status: "found", step: record }]]),
      },
    );
    await user.click(screen.getByRole("button", { name: "Show details for test" }));
    expect(screen.getByText("You skipped this command.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Steps" })).not.toHaveTextContent("hidden input");
  });
});

describe("the workflow run list", () => {
  const listProps = {
    now: NOW,
    hasMore: false,
    threadsAwaitingPerson: none,
    onSelect: vi.fn(),
    onLoadMore: vi.fn(),
  };

  it("says what each run is, what it is about, where it stands, when it started and how long it took", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <WorkflowRunList
        {...listProps}
        hasMore
        onSelect={onSelect}
        runs={[
          workflowRunSummaryFixture({
            label: {
              title: "Triage the inbox",
              subject: "https://example.com/acme/parser/issues/4",
            },
            status: "ended",
            outcome: "completed",
            endedAt: "2026-12-14T10:05:00.000Z",
          }),
        ]}
      />,
    );
    const row = screen.getByRole("button", { name: /Triage the inbox/ });
    for (const text of ["triage · acme/parser#4", "Finished", "2h ago", "5m"]) {
      expect(row).toHaveTextContent(text);
    }
    expect(within(row).getByText("2h ago")).toHaveAttribute("title", expect.stringMatching(/2026/));
    // Ids, hashes and what the person did themselves are not what a run is.
    expect(row).not.toHaveTextContent(/3e9c6d85|5d6e|Person/);
    expect(screen.getByRole("link", { name: "Open acme/parser#4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
    await user.click(row);
    expect(onSelect).toHaveBeenCalledWith("0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e");
  });

  it("tells runs without a title apart by the end of their id, and names a start that was not the person's", () => {
    render(
      <WorkflowRunList
        {...listProps}
        runs={[
          workflowRunSummaryFixture(),
          workflowRunSummaryFixture({
            runId: "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6f",
            origin: "agent",
          }),
        ]}
      />,
    );
    const [mine, agents] = screen.getAllByRole("listitem");
    expect(mine).toHaveTextContent("#4c5d6e");
    expect(mine).not.toHaveTextContent(/Started by/);
    expect(agents).toHaveTextContent("#4c5d6f · Started by an agent");
  });

  it("says a duration is unknown when an ended run's host sent no end", () => {
    render(
      <WorkflowRunList
        {...listProps}
        runs={[workflowRunSummaryFixture({ status: "ended", outcome: "failed" })]}
      />,
    );
    expect(screen.getByRole("listitem")).toHaveTextContent("Duration unknown");
  });

  it("names what a waiting run waits for", () => {
    const state = (waiting: Parameters<typeof workflowRunState>[0]["waiting"]) =>
      workflowRunState(workflowRunSummaryFixture(waiting === undefined ? {} : { waiting }), none);
    expect(state({ on: "question" })).toEqual({ state: NEEDS_YOU_PRESENTATION });
    expect(state({ on: "command" })).toEqual({
      state: RUN_STATUS_PRESENTATION.running,
      note: "on a command",
    });
    expect(state({ on: "signal" })).toEqual({
      state: RUN_STATUS_PRESENTATION.waiting,
      note: "for a signal",
    });
    expect(state({ on: "child" }).note).toBe("for another workflow");
  });

  it("a Code step waiting on its thread reads as needing the person only when the pending request is a Code one", () => {
    const run = workflowRunSummaryFixture({
      waiting: { on: "turn", threadId: "code-thread-1", mode: "code" },
    });
    expect(workflowRunState(run, new Set(["code:code-thread-1"]))).toMatchObject({
      state: { tone: "held", label: "Needs you" },
      note: "in its thread",
    });
    expect(workflowRunState(run, new Set(["work:code-thread-1"]))).toEqual({
      state: RUN_STATUS_PRESENTATION.running,
    });
  });

  it("holds the person's ember for a run that goes on only when they say so", () => {
    const paused = workflowPausedRunFixture("step-failed").run;
    expect(workflowRunState(paused, none)).toMatchObject({
      state: { tone: "held", glyph: "pause", label: "Paused" },
      note: "A step failed",
    });
    expect(
      workflowRunState(workflowRunSummaryFixture({ overlay: "suspended" }), none),
    ).toMatchObject({ state: { tone: "neutral", label: "Suspended" }, note: "Workflows is off" });
    expect(workflowRunState(workflowRunSummaryFixture({ overlay: "revoked" }), none)).toMatchObject(
      {
        state: { tone: "held", label: "Revoked" },
        note: "Needs permission again",
      },
    );
    expect(
      workflowRunState(workflowRunSummaryFixture({ status: "ended", outcome: "completed" }), none),
    ).toEqual({ state: RUN_STATUS_PRESENTATION.completed });
  });
});

function baseProps(answer: WorkflowFoundRun): WorkflowRunDetailProps {
  return {
    answer,
    now: NOW,
    threadsAwaitingPerson: none,
    steps: new Map(),
    hasMoreSteps: false,
    onExpandStep: vi.fn(),
    onLoadMoreSteps: vi.fn(),
    onButton: vi.fn(done),
    onAnswer: vi.fn(done),
    onSignal: vi.fn(done),
    onOpenThread: vi.fn(),
    onOpenLimits: vi.fn(),
    onOpenSwitch: vi.fn(),
  };
}
