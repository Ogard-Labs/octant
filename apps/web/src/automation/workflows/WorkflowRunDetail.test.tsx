import { SCRIPTED_WORKFLOW_PAUSE_REASONS } from "@octant/contracts/scripted-workflows";
import type { ScriptedWorkflowRouteQuestion } from "@octant/contracts/scripted-workflow-routes";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION } from "@octant/theme/work-presentation";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { WorkflowCommandOutcome, WorkflowFoundRun, WorkflowStepLoad } from "./workflowLoads";
import {
  WORKFLOW_BUTTON_WORDS,
  WORKFLOW_PAUSE_WORDS,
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
    ...overrides,
  };
  render(<WorkflowRunDetail {...props} />);
  return props;
}

const buttonNames = (): ReadonlyArray<string> => {
  const group = screen.queryByRole("group", { name: "Run actions" });
  return group === null
    ? []
    : within(group)
        .queryAllByRole("button")
        .map((button) => button.textContent ?? "");
};

describe("the workflow run detail", () => {
  it.each(SCRIPTED_WORKFLOW_PAUSE_REASONS)(
    "a %s pause shows its words and exactly the buttons the host admits",
    (reason) => {
      const answer = workflowPausedRunFixture(reason);
      renderDetail(answer);
      expect(screen.getByRole("heading", { name: /Paused/ }).textContent).toContain(
        WORKFLOW_PAUSE_WORDS[reason].label,
      );
      expect(screen.getByText(WORKFLOW_PAUSE_WORDS[reason].explanation)).toBeTruthy();
      expect(buttonNames()).toEqual(
        (answer.run.admits ?? []).map((button) => WORKFLOW_BUTTON_WORDS[button].label),
      );
    },
  );

  it.each(SCRIPTED_WORKFLOW_PAUSE_REASONS)(
    "a %s pause fills one button, the first the pause offers, and never Stop run",
    (reason) => {
      const answer = workflowPausedRunFixture(reason, { validReset: true });
      renderDetail(answer);
      const group = screen.getByRole("group", { name: "Run actions" });
      const filled = within(group)
        .getAllByRole("button")
        .filter((button) => button.className.includes("octant-button-ink"))
        .map((button) => button.textContent);
      const first = (answer.run.admits ?? []).find((button) => button !== "cancel");
      expect(filled).toEqual(first === undefined ? [] : [WORKFLOW_BUTTON_WORDS[first].label]);
    },
  );

  it("a pause that offers only Stop run fills no button", () => {
    renderDetail(workflowPausedRunFixture("limit", { limitAtMaximum: true }));
    expect(
      within(screen.getByRole("group", { name: "Run actions" }))
        .getAllByRole("button")
        .filter((button) => button.className.includes("octant-button-ink")),
    ).toEqual([]);
  });

  it("a waiting question fills its first choice only", () => {
    renderDetail(workflowRunFixture("needs-you"));
    const filled = within(screen.getByRole("region", { name: "Question" }))
      .getAllByRole("button")
      .filter((button) => button.className.includes("octant-button-ink"))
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
    await user.click(screen.getByRole("button", { name: "Run again" }));
    expect(props.onButton).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/step may repeat/i)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Run again" }));
    expect(props.onButton).toHaveBeenCalledWith("run-again");
  });

  it("Stop run says it ends the run and sends only once that is confirmed", async () => {
    const user = userEvent.setup();
    const props = renderDetail(workflowPausedRunFixture("step-failed"));
    await user.click(screen.getByRole("button", { name: "Stop run" }));
    const dialog = screen.getByRole("dialog", { name: "Stop run?" });
    expect(within(dialog).getByText("Ends the run. Nothing more of it runs.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Stop run" })).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(props.onButton).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Stop run" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Stop run" }));
    expect(props.onButton).toHaveBeenCalledExactlyOnceWith("cancel");
  });

  it("Stop run stands last and quiet, whatever order the host lists its buttons in", () => {
    const answer = workflowPausedRunFixture("step-failed");
    renderDetail({ ...answer, run: { ...answer.run, admits: ["cancel", "retry"] } });
    expect(buttonNames()).toEqual(["Retry", "Stop run"]);
    expect(screen.getByRole("button", { name: "Stop run" })).toHaveAttribute(
      "data-variant",
      "ghost",
    );
  });

  it("a limit pause links to Settings to raise it, and offers Stop run beside Continue", async () => {
    const user = userEvent.setup();
    const first = renderDetail(workflowPausedRunFixture("limit"));
    expect(buttonNames()).toEqual(["Continue", "Stop run"]);
    await user.click(screen.getByRole("button", { name: "Open Limits in Settings" }));
    expect(first.onOpenLimits).toHaveBeenCalledOnce();
  });

  it("a limit pause at its maximum offers Stop run alone and no link", () => {
    renderDetail(workflowPausedRunFixture("limit", { limitAtMaximum: true }));
    expect(buttonNames()).toEqual(["Stop run"]);
    expect(screen.queryByRole("button", { name: "Open Limits in Settings" })).toBeNull();
    expect(screen.getByText(/only Stop run is left/i)).toBeTruthy();
  });

  it("a suspended run keeps its pause underneath and a revoked run offers Reauthorize", () => {
    const { unmount } = render(
      <WorkflowRunDetail {...baseProps(workflowRunFixture("suspended"))} />,
    );
    expect(screen.getByRole("heading", { name: "Suspended" })).toBeTruthy();
    expect(screen.getByText(WORKFLOW_PAUSE_WORDS["cut-off"].explanation)).toBeTruthy();
    unmount();
    render(<WorkflowRunDetail {...baseProps(workflowRunFixture("revoked"))} />);
    expect(screen.getByRole("heading", { name: "Revoked" })).toBeTruthy();
    expect(buttonNames()).toEqual(["Reauthorize", "Stop run"]);
  });

  it("answers a question in place, asking for a reason where the choice needs one", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn<WorkflowRunDetailProps["onAnswer"]>(done);
    renderDetail(workflowRunFixture("needs-you"), { onAnswer });
    expect(screen.getByText("Send the reply?")).toBeTruthy();
    const hold = screen.getByRole("button", { name: "Hold" });
    expect((hold as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByRole("textbox", { name: "Reason" }), "Not yet");
    expect((hold as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "Send" }));
    const question = onAnswer.mock.calls[0]?.[0] as ScriptedWorkflowRouteQuestion;
    expect(question.requestId).toBe("ask-1");
    expect(onAnswer.mock.calls[0]?.[1]).toBe("send");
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
    expect(screen.getByRole("heading", { name: /Waiting for a pull request/ })).toBeTruthy();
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
    expect(screen.getAllByText("Needs you in its thread").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Open thread" }));
    expect(props.onOpenThread).toHaveBeenCalledWith({
      mode: "work",
      threadId: "thread-fixture-1",
      title: "draft the reply",
    });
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
  it("shows title, workflow, revision, Project, status, start, origin and agent turns", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <WorkflowRunList
        runs={[
          workflowRunSummaryFixture({
            label: { title: "Triage the inbox", subject: "https://example.com/issues/4" },
            agentTurns: 3,
          }),
        ]}
        projectNames={new Map([["1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f", "Docs Project"]])}
        hasMore
        threadsAwaitingPerson={none}
        onSelect={onSelect}
        onLoadMore={vi.fn()}
      />,
    );
    const row = screen.getByRole("button", { name: /Triage the inbox/ });
    for (const text of [
      "triage",
      "3e9c6d85",
      "Docs Project",
      "Working",
      "Person",
      "3 agent turns",
    ]) {
      expect(row.textContent).toContain(text);
    }
    expect(screen.getByRole("link", { name: /example.com\/issues\/4/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
    await user.click(row);
    expect(onSelect).toHaveBeenCalledWith("0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e");
  });

  it("names what a waiting run waits for", () => {
    const state = (waiting: Parameters<typeof workflowRunState>[0]["waiting"]) =>
      workflowRunState(workflowRunSummaryFixture(waiting === undefined ? {} : { waiting }), none);
    expect(state({ on: "question" })).toEqual(ASK_PRESENTATION["user-input"]);
    expect(state({ on: "command" }).label).toBe("Running a command");
    expect(state({ on: "signal" })).toMatchObject({
      tone: "neutral",
      label: "Waiting for a signal",
    });
    expect(state({ on: "child" }).label).toBe("Waiting for a child workflow");
  });

  it("a Code step waiting on its thread reads as needing the person only when the pending request is a Code one", () => {
    const run = workflowRunSummaryFixture({
      waiting: { on: "turn", threadId: "code-thread-1", mode: "code" },
    });
    expect(workflowRunState(run, new Set(["code:code-thread-1"]))).toMatchObject({
      tone: "held",
      label: "Needs you in its thread",
    });
    expect(workflowRunState(run, new Set(["work:code-thread-1"]))).toEqual(
      RUN_STATUS_PRESENTATION.running,
    );
  });

  it("holds the person's amber for a run that goes on only when they say so", () => {
    const paused = workflowPausedRunFixture("step-failed").run;
    expect(workflowRunState(paused, none)).toMatchObject({
      tone: "held",
      glyph: "pause",
      label: "Paused: Step failed",
    });
    expect(
      workflowRunState(workflowRunSummaryFixture({ overlay: "suspended" }), none),
    ).toMatchObject({ tone: "neutral", label: "Suspended" });
    expect(
      workflowRunState(workflowRunSummaryFixture({ status: "ended", outcome: "completed" }), none),
    ).toEqual(RUN_STATUS_PRESENTATION.completed);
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
  };
}
