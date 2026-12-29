import type { ScriptedWorkflowClient } from "@octant/client-runtime/scripted-workflow-client";
import type {
  ScriptedWorkflowRouteCommand,
  ScriptedWorkflowRouteRunsAnswer,
  ScriptedWorkflowRouteRunSummary,
} from "@octant/contracts/scripted-workflow-routes";
import { SCRIPTED_WORKFLOW_PAUSE_REASONS } from "@octant/contracts/scripted-workflows";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, type Mock } from "vitest";
import { WorkflowsView, type WorkflowsViewProps } from "./WorkflowsView";
import { WORKFLOW_BUTTON_WORDS, workflowButtonLabel } from "./workflowPresentation";
import {
  WORKFLOW_FIXTURE_NOW,
  workflowDefinitionFixture,
  workflowDefinitionsPageFixture,
  workflowPausedRunFixture,
  workflowRevisionFixture,
  workflowRunFixture,
  workflowRunSummaryFixture,
} from "./workflowTestFixtures";

const PROJECT_ID = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";
const OTHER_PROJECT_ID = "9a7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";
const NOW = Date.parse(WORKFLOW_FIXTURE_NOW);

const COMMAND_DONE = {
  status: "done" as const,
  repeated: false,
  outcome: { aggregateType: "run", aggregateId: "a", aggregateVersion: 1 },
};

function runsPage(items: ReadonlyArray<ScriptedWorkflowRouteRunSummary>) {
  return { status: "page", items } satisfies ScriptedWorkflowRouteRunsAnswer;
}

type FakeClient = {
  readonly [K in keyof ScriptedWorkflowClient]: Mock<ScriptedWorkflowClient[K]>;
};

function fakeClient(overrides: Partial<ScriptedWorkflowClient> = {}): FakeClient {
  const defaults: ScriptedWorkflowClient = {
    definitions: async () => workflowDefinitionsPageFixture(),
    definition: async () => workflowDefinitionFixture("needs-review"),
    runs: async () => runsPage([workflowRunSummaryFixture()]),
    run: async () => workflowRunFixture("running"),
    step: async () => ({ status: "found", step: {} }),
    revision: async () => workflowRevisionFixture(),
    turnOwner: async () => ({ status: "not-owned" }),
    command: async () => COMMAND_DONE,
  };
  const impl = { ...defaults, ...overrides };
  return {
    definitions: vi.fn(impl.definitions),
    definition: vi.fn(impl.definition),
    runs: vi.fn(impl.runs),
    run: vi.fn(impl.run),
    step: vi.fn(impl.step),
    revision: vi.fn(impl.revision),
    turnOwner: vi.fn(impl.turnOwner),
    command: vi.fn(impl.command),
  };
}

function commandsOf(client: FakeClient) {
  return client.command.mock.calls.map(([command]) => command);
}

function renderView(client: FakeClient, overrides: Partial<WorkflowsViewProps> = {}) {
  let counter = 0;
  const props: WorkflowsViewProps = {
    client,
    projects: [
      { projectId: PROJECT_ID, name: "Docs Project", mode: "work" },
      { projectId: OTHER_PROJECT_ID, name: "Build Project", mode: "code" },
    ],
    offered: [
      {
        projectId: PROJECT_ID,
        providerInstanceId: "provider-1",
        modelId: "model-1",
        label: "Model One",
      },
    ],
    settings: { workflowsEnabled: true, workflowAgentTurnsPerRunLimit: 50 },
    platform: "darwin",
    threadsAwaitingPerson: new Set<string>(),
    onOpenThread: vi.fn(),
    onOpenSettings: vi.fn(),
    now: () => NOW,
    generateId: () => `id-${String((counter += 1))}`,
    ...overrides,
  };
  const { rerender } = render(<WorkflowsView {...props} />);
  return {
    ...props,
    resize: (narrow: boolean) => rerender(<WorkflowsView {...props} narrow={narrow} />),
  };
}

async function openRun(user: ReturnType<typeof userEvent.setup>) {
  const list = await screen.findByRole("list", { name: "Workflow runs" });
  await user.click(within(list).getAllByRole("button")[0] as HTMLElement);
}

describe("the Workflows page", () => {
  it("distinguishes runs of the same revision started in the same minute", async () => {
    const first = workflowRunSummaryFixture();
    const second = workflowRunSummaryFixture({ runId: "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6f" });
    renderView(fakeClient({ runs: async () => runsPage([first, second]) }), { narrow: true });

    const list = await screen.findByRole("list", { name: "Workflow runs" });
    for (const run of [first, second]) {
      const row = within(list).getByRole("button", { name: new RegExp(run.runId.slice(-6)) });
      expect(within(row).getByText("2h ago")).toBeVisible();
      expect(within(row).getAllByText(/triage/)).toHaveLength(1);
    }
  });

  it("searches the runs by what their rows say", async () => {
    const user = userEvent.setup();
    const sorted = workflowRunSummaryFixture({
      runId: "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6f",
      label: { title: "Sort new reports", subject: "https://example.com/acme/parser/issues/4" },
    });
    renderView(fakeClient({ runs: async () => runsPage([workflowRunSummaryFixture(), sorted]) }));
    const list = await screen.findByRole("list", { name: "Workflow runs" });
    await user.type(screen.getByRole("searchbox", { name: "Search runs" }), "parser sort");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(list).toHaveTextContent("Sort new reports");
    await user.type(screen.getByRole("searchbox", { name: "Search runs" }), " nothing");
    expect(screen.getByText("No matching runs")).toBeInTheDocument();
  });

  it("asks the host for one workflow's or one state's runs from the one Filter menu", async () => {
    const user = userEvent.setup();
    const client = fakeClient();
    renderView(client);
    await screen.findByRole("list", { name: "Workflow runs" });
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Paused" }));
    await waitFor(() =>
      expect(client.runs).toHaveBeenLastCalledWith(
        expect.objectContaining({ projectId: PROJECT_ID, status: "paused" }),
        expect.anything(),
      ),
    );
    expect(await screen.findByRole("menuitem", { name: "Reset filters" })).toBeInTheDocument();
  });

  it("returns to the search field when a linked run is outside the list", async () => {
    const user = userEvent.setup();
    const runId = workflowRunSummaryFixture().runId;
    renderView(fakeClient({ runs: async () => runsPage([]) }), {
      narrow: true,
      focusRun: { projectId: PROJECT_ID, runId },
    });
    expect(await screen.findByRole("article")).toBeVisible();
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to runs" }));
    expect(screen.getByRole("searchbox", { name: "Search runs" })).toHaveFocus();
  });

  it("keeps Back focused while a narrow run loads and returns to the run that opened it", async () => {
    const user = userEvent.setup();
    const first = workflowRunSummaryFixture();
    const second = workflowRunSummaryFixture({ runId: "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6f" });
    const pending = Promise.withResolvers<ReturnType<typeof workflowRunFixture>>();
    renderView(
      fakeClient({ runs: async () => runsPage([first, second]), run: () => pending.promise }),
      { narrow: true },
    );
    const row = { name: /#4c5d6f/ };
    (await screen.findByRole("button", row)).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Reading the run.")).toBeVisible();
    const back = screen.getByRole("button", { name: "Back to runs" });
    expect(back).toHaveFocus();
    pending.resolve({ ...workflowRunFixture("running"), run: second });
    expect(await screen.findByRole("article")).toBeVisible();
    expect(back).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("button", row)).toHaveFocus();
  });

  it("keeps the keyboard on the same run across pane changes without taking focus from the toolbar", async () => {
    const user = userEvent.setup();
    const second = workflowRunSummaryFixture({ runId: "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6f" });
    const { resize } = renderView(
      fakeClient({
        runs: async () => runsPage([workflowRunSummaryFixture(), second]),
        run: async () => ({ ...workflowRunFixture("running"), run: second }),
      }),
    );
    const row = { name: /#4c5d6f/ };
    await user.click(await screen.findByRole("button", row));
    expect(await screen.findByRole("article")).toBeVisible();
    resize(true);
    expect(screen.getByRole("button", { name: "Back to runs" })).toHaveFocus();
    resize(false);
    expect(screen.getByRole("button", row)).toHaveFocus();
    screen.getByRole("searchbox", { name: "Search runs" }).focus();
    resize(true);
    expect(screen.getByRole("button", { name: "Back to runs" })).toHaveFocus();
    const project = screen.getByRole("combobox", { name: "Project" });
    project.focus();
    resize(false);
    expect(project).toHaveFocus();
    resize(true);
    expect(project).toHaveFocus();
  });

  it("returns to the search field only when a refresh removes the focused run", async () => {
    vi.useFakeTimers();
    try {
      const client = fakeClient();
      await act(async () => {
        renderView(client);
      });
      const row = screen.getByRole("button", { name: /#4c5d6e/ });
      row.focus();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(row).toHaveFocus();
      client.runs.mockResolvedValue(runsPage([]));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(screen.queryByRole("button", { name: /#4c5d6e/ })).toBeNull();
      expect(screen.getByRole("searchbox", { name: "Search runs" })).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves focus on the selected run while both panes are visible", async () => {
    const user = userEvent.setup();
    renderView(fakeClient());
    const list = await screen.findByRole("list", { name: "Workflow runs" });
    const row = within(list).getByRole("button");
    row.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("article")).toBeVisible();
    expect(row).toHaveFocus();
  });

  it("uses the enabled input schema even when a saved action is no longer available for review", async () => {
    const user = userEvent.setup();
    const found = workflowDefinitionFixture("enabled");
    if (found.enabled === undefined) throw new Error("Expected an enabled revision");
    const enabled = {
      ...found.enabled,
      declaration: {
        input: { type: "object", required: ["count"], properties: { count: { type: "number" } } },
      },
    };
    const client = fakeClient({
      definition: async () => ({
        ...found,
        enabled,
        state: "changed-since-review",
        declaration: { status: "invalid", message: "Unknown action" },
      }),
    });
    renderView(client);
    await user.click(screen.getByRole("tab", { name: "Definitions" }));
    const row = await screen.findByRole("listitem", { name: "triage" });
    await user.click(within(row).getByRole("button", { name: "Start" }));
    const dialog = await screen.findByRole("dialog", { name: /Start triage/ });
    await user.click(within(dialog).getByRole("button", { name: "Start" }));
    expect(client.command).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("alert").textContent).toContain("count");
  });

  it("enables a reviewed workflow and shows its digest", async () => {
    const user = userEvent.setup();
    const client = fakeClient();
    renderView(client);
    await user.click(screen.getByRole("tab", { name: "Definitions" }));
    const row = await screen.findByRole("listitem", { name: "release-notes" });
    await user.click(within(row).getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("dialog", { name: /Review/ });
    const read = workflowDefinitionFixture("needs-review");
    await waitFor(() => {
      expect(within(dialog).getAllByTitle(read.file.digest).length).toBeGreaterThan(0);
    });
    const enable = within(dialog).getByRole("button", { name: "Enable" });
    await waitFor(() => expect((enable as HTMLButtonElement).disabled).toBe(false));
    const readsBefore = client.definition.mock.calls.length;
    await user.click(enable);
    await waitFor(() => expect(client.command).toHaveBeenCalledTimes(1));
    const [command] = commandsOf(client);
    expect(command).toMatchObject({
      kind: "enable",
      projectId: PROJECT_ID,
      name: "release-notes",
      sourceDigest: read.file.digest,
      declarationDigest: "sha256:" + "b".repeat(64),
      factsDigest: "sha256:" + "c".repeat(64),
    });
    expect(client.definition.mock.calls.length).toBe(readsBefore);
    expect(command).not.toHaveProperty("commandsReviewed");
  });

  it("sends the command acknowledgment with Enable when the sheet showed the exact text", async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      definition: async () => ({
        ...workflowDefinitionFixture("needs-review"),
        declaration: {
          status: "described",
          declaration: { commands: { check: { run: "bun run test" } } },
          digest: `sha256:${"b".repeat(64)}`,
        },
      }),
    });
    renderView(client);
    await user.click(screen.getByRole("tab", { name: "Definitions" }));
    const row = await screen.findByRole("listitem", { name: "release-notes" });
    await user.click(within(row).getByRole("button", { name: "Review" }));
    await user.click(await screen.findByRole("combobox", { name: "Access" }));
    await user.click(await screen.findByRole("option", { name: "Auto" }));
    expect(await screen.findByLabelText("Command check")).toHaveTextContent("bun run test");
    await user.click(screen.getByRole("button", { name: "Enable" }));
    expect(commandsOf(client)).toEqual([
      expect.objectContaining({ kind: "enable", commandsReviewed: true }),
    ]);
  });

  it("shows call sites as a count, not a limit", async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      definition: vi.fn(async () => ({
        ...workflowDefinitionFixture("needs-review"),
        callSites: { agent: 2, ask: 1 },
      })),
    });
    renderView(client);
    await user.click(screen.getByRole("tab", { name: "Definitions" }));
    const row = await screen.findByRole("listitem", { name: "release-notes" });
    await user.click(within(row).getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("dialog", { name: /Review/ });
    expect(
      await within(dialog).findByText("Starts an agent turn from 2 places in the file."),
    ).toBeTruthy();
    expect(within(dialog).getByText(/places in the file, not a limit/)).toBeTruthy();
  });

  it("answers a question in place", async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([workflowRunFixture("needs-you").run])),
      run: vi.fn(async () => workflowRunFixture("needs-you")),
    });
    renderView(client);
    await openRun(user);
    await user.click(await screen.findByRole("button", { name: "Send" }));
    await waitFor(() => expect(client.command).toHaveBeenCalled());
    expect(commandsOf(client)[0]).toMatchObject({
      kind: "answer",
      requestId: "ask-1",
      attempt: 1,
      choice: "send",
    });
    expect(commandsOf(client)[0]).not.toHaveProperty("commandConfirmation");
  });

  it("marks a command confirmation sent from the run", async () => {
    const user = userEvent.setup();
    const answer = workflowRunFixture("needs-you");
    const question = {
      requestId: "scripted-workflow-command:2:1",
      attempt: 1,
      step: "test",
      title: "Run command tests?",
      choices: [{ value: "Run" }, { value: "Skip" }],
      detail: "bun run test",
    };
    const client = fakeClient({ run: async () => ({ ...answer, question }) });
    renderView(client);
    await openRun(user);
    await user.click(await screen.findByRole("button", { name: "Run" }));
    expect(commandsOf(client)[0]).toMatchObject({
      kind: "answer",
      requestId: question.requestId,
      choice: "Run",
      commandConfirmation: true,
    });
  });

  it("sends a signal, reloads after a lost answer and shows an expired wait", async () => {
    const user = userEvent.setup();
    const open = workflowRunFixture("signal-open");
    const sent: string[] = [];
    let failures = 1;
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([open.run])),
      run: vi.fn(async () => open),
      command: vi.fn(async (command: ScriptedWorkflowRouteCommand) => {
        if (command.kind === "signal") sent.push(command.signalId);
        if (failures > 0) {
          failures -= 1;
          const { ScriptedWorkflowClientFailure } =
            await import("@octant/client-runtime/scripted-workflow-client");
          throw new ScriptedWorkflowClientFailure("network", "offline");
        }
        return COMMAND_DONE;
      }),
    });
    renderView(client);
    await openRun(user);
    const send = await screen.findByRole("button", { name: /Send/ });
    await user.type(screen.getByRole("textbox"), '"go"');
    const runReads = client.run.mock.calls.length;
    await user.click(send);
    await waitFor(() => expect(client.run.mock.calls.length).toBeGreaterThan(runReads));
    await user.click(await screen.findByRole("button", { name: /Send/ }));
    await waitFor(() => expect(sent.length).toBe(2));
    expect(sent[1]).toBe(sent[0]);
  });

  it("shows an expired signal wait as Expired", async () => {
    const user = userEvent.setup();
    const expired = workflowRunFixture("signal-expired");
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([expired.run])),
      run: vi.fn(async () => expired),
    });
    renderView(client);
    await openRun(user);
    expect(await screen.findByText(/Expired/)).toBeTruthy();
  });

  it.each(SCRIPTED_WORKFLOW_PAUSE_REASONS)(
    "a %s pause offers its buttons and each sends the pause it answers",
    async (reason) => {
      const user = userEvent.setup();
      const paused = workflowPausedRunFixture(reason, { validReset: true });
      const client = fakeClient({
        runs: vi.fn(async () => runsPage([paused.run])),
        run: vi.fn(async () => paused),
      });
      renderView(client);
      await openRun(user);
      const group = await screen.findByRole("group", { name: "Run actions" });
      const names = within(group)
        .getAllByRole("button")
        .map((button) => button.textContent);
      expect(names).toEqual(
        (paused.run.admits ?? []).map((button) => workflowButtonLabel(button, paused.run.pause)),
      );
      const version = paused.run.pause?.version;
      for (const button of paused.run.admits ?? []) {
        if (button === "reauthorize" || button === "run-again") continue;
        client.command.mockClear();
        await user.click(
          within(screen.getByRole("group", { name: "Run actions" })).getByRole("button", {
            name: workflowButtonLabel(button, paused.run.pause),
          }),
        );
        if (button === "cancel" || (button === "retry" && reason === "cut-off")) {
          const dialog = await screen.findByRole("dialog");
          expect(client.command).not.toHaveBeenCalled();
          await user.click(
            within(dialog).getByRole("button", { name: WORKFLOW_BUTTON_WORDS[button].label }),
          );
        }
        await waitFor(() => expect(client.command).toHaveBeenCalled());
        const [command] = commandsOf(client);
        expect(command?.kind).toBe(button);
        if (button === "cancel") expect(command).not.toHaveProperty("pausedAt");
        else expect(command).toMatchObject({ pausedAt: version });
      }
    },
  );

  it("offers continue at reset only for a valid reset", async () => {
    const withReset = workflowPausedRunFixture("usage-limited", { validReset: true });
    const without = workflowPausedRunFixture("usage-limited", { validReset: false });
    expect(withReset.run.admits).toContain("continue-at-reset");
    expect(without.run.admits).not.toContain("continue-at-reset");
    const user = userEvent.setup();
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([without.run])),
      run: vi.fn(async () => without),
    });
    renderView(client);
    await openRun(user);
    await screen.findByRole("group", { name: "Run actions" });
    expect(screen.queryByRole("button", { name: "Continue at reset" })).toBeNull();
  });

  it("reauthorizes a revoked run from its own revision", async () => {
    const user = userEvent.setup();
    const revoked = workflowRunFixture("revoked");
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([revoked.run])),
      run: vi.fn(async () => revoked),
    });
    renderView(client);
    await openRun(user);
    await user.click(await screen.findByRole("button", { name: "Reauthorize" }));
    const dialog = await screen.findByRole("dialog");
    const revision = workflowRevisionFixture();
    await waitFor(() => expect(client.revision).toHaveBeenCalledWith({ runId: revoked.run.runId }));
    // The approved model reads by the name the Project offers it under, and a switch as On or Off.
    expect(await within(dialog).findByText("Model One")).toBeTruthy();
    expect(within(dialog).queryByText("model-1")).toBeNull();
    expect(within(dialog).getByText("Off")).toBeTruthy();
    const confirm = await within(dialog).findByRole("button", { name: "Reauthorize" });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    await user.click(confirm);
    await waitFor(() => expect(client.command).toHaveBeenCalled());
    const [command] = commandsOf(client);
    expect(command).toMatchObject({
      kind: "reauthorize",
      runId: revoked.run.runId,
      revisionId: revision.revisionId,
      factsDigest: "sha256:" + "d".repeat(64),
    });
    expect(command).not.toHaveProperty("pausedAt");
  });

  it("shows a suspended run while Workflows is off and a revoked run after Disable", async () => {
    const user = userEvent.setup();
    const suspended = workflowRunFixture("suspended");
    const revoked = workflowRunFixture("revoked");
    let disabled = false;
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([disabled ? revoked.run : suspended.run])),
      run: vi.fn(async () => (disabled ? revoked : suspended)),
      command: vi.fn(async () => {
        disabled = true;
        return COMMAND_DONE;
      }),
    });
    const props = renderView(client, {
      settings: { workflowsEnabled: false, workflowAgentTurnsPerRunLimit: 50 },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Workflows is off.");
    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(props.onOpenSettings).toHaveBeenCalledWith("workflows-switch");
    const list = await screen.findByRole("list", { name: "Workflow runs" });
    expect(within(list).getByText("Suspended")).toBeTruthy();
    // The open run says why it waits and has the way to the setting, once.
    await user.click(within(list).getByRole("button", { name: /triage/ }));
    expect(await screen.findByRole("heading", { name: "Workflows is off" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Open Settings" })).toHaveLength(1);

    await user.click(screen.getByRole("tab", { name: "Definitions" }));
    const row = await screen.findByRole("listitem", { name: "triage" });
    await user.click(within(row).getByRole("button", { name: /^More actions for/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Disable…" }));
    await user.click(await screen.findByRole("button", { name: "Disable workflow" }));
    await waitFor(() => expect(client.command).toHaveBeenCalled());
    expect(commandsOf(client)[0]).toMatchObject({
      kind: "disable",
      projectId: PROJECT_ID,
      name: "triage",
    });
    await user.click(screen.getByRole("tab", { name: "Runs" }));
    expect(await screen.findAllByText("Revoked")).not.toHaveLength(0);
  });

  it("sends the answer to a suspended run's pause, and reads Reauthorize's sheet, while Workflows is off", async () => {
    const user = userEvent.setup();
    const paused = workflowPausedRunFixture("authority-changed");
    const suspended = { ...paused, run: { ...paused.run, overlay: "suspended" as const } };
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([suspended.run])),
      run: vi.fn(async () => suspended),
      command: vi.fn(async () => COMMAND_DONE),
    });
    renderView(client, {
      settings: { workflowsEnabled: false, workflowAgentTurnsPerRunLimit: 50 },
    });
    await openRun(user);
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    await waitFor(() => expect(client.command).toHaveBeenCalled());
    expect(commandsOf(client)[0]).toMatchObject({ kind: "continue", pausedAt: 4 });
    await user.click(screen.getByRole("button", { name: "Reauthorize" }));
    await waitFor(() => expect(client.revision).toHaveBeenCalledWith({ runId: paused.run.runId }));
  });

  it("a finished run stays finished while Workflows is off, under the page's own line", async () => {
    const user = userEvent.setup();
    const ended = workflowRunFixture("ended");
    // The host names the overlay for every run it lists.
    const run = { ...ended.run, overlay: "suspended" as const };
    renderView(
      fakeClient({
        runs: vi.fn(async () => runsPage([run])),
        run: vi.fn(async () => ({ ...ended, run })),
      }),
      { settings: { workflowsEnabled: false, workflowAgentTurnsPerRunLimit: 50 } },
    );
    const list = await screen.findByRole("list", { name: "Workflow runs" });
    expect(within(list).getByText("Finished")).toBeVisible();
    expect(within(list).queryByText("Suspended")).toBeNull();
    await openRun(user);
    expect(await screen.findByRole("heading", { level: 2, name: "triage" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Workflows is off.");
    expect(screen.queryByText(/The run goes on when/)).toBeNull();
  });

  it("an empty page while Workflows is off offers Open Settings as its one way on", async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([])),
      definitions: vi.fn(async () => ({ status: "page" as const, items: [] })),
    });
    const props = renderView(client, {
      settings: { workflowsEnabled: false, workflowAgentTurnsPerRunLimit: 50 },
    });
    expect(await screen.findByText("No workflows yet")).toBeTruthy();
    expect(screen.queryByText(/Workflows is off/)).toBeNull();
    expect(screen.queryByRole("tab", { name: "Definitions" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(props.onOpenSettings).toHaveBeenCalledWith("workflows-switch");
  });

  it("an empty page says where workflow files live and opens a thread that writes one", async () => {
    const user = userEvent.setup();
    const onStartThread = vi.fn();
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([])),
      definitions: vi.fn(async () => ({ status: "no-folder" as const })),
    });
    renderView(client, { onStartThread });
    expect(await screen.findByText("No workflows yet")).toBeTruthy();
    expect(screen.getByText(/\.octant\/workflows/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Describe a workflow" }));
    expect(onStartThread).toHaveBeenLastCalledWith({
      projectId: PROJECT_ID,
      mode: "work",
      prompt: expect.stringContaining("writing-workflows skill"),
    });
    const suggested = screen.getByRole("region", { name: "Suggested workflows" });
    expect(within(suggested).getAllByRole("button")).toHaveLength(3);
    await user.click(within(suggested).getByRole("button", { name: /Triage new issues/ }));
    expect(onStartThread).toHaveBeenLastCalledWith(
      expect.objectContaining({ prompt: expect.stringContaining("read each new issue") }),
    );
  });

  it("says Workflows is not running yet when the host refuses with workflows-unavailable", async () => {
    const refused = { status: "refused" as const, reason: "workflows-unavailable" };
    const client = fakeClient({
      runs: vi.fn(async () => refused),
      definitions: vi.fn(async () => refused),
    });
    renderView(client);
    expect(await screen.findByText("Workflows is not running yet.")).toBeTruthy();
  });

  it("starts on a Project this window holds", async () => {
    const client = fakeClient();
    renderView(client, { heldProjectIds: new Set([OTHER_PROJECT_ID]) });
    await waitFor(() =>
      expect(client.runs).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: OTHER_PROJECT_ID }),
        expect.anything(),
      ),
    );
  });

  it("says a Project is not open in this window and offers to open it", async () => {
    const user = userEvent.setup();
    const refused = { status: "refused" as const, reason: "not-held" };
    const client = fakeClient({
      runs: vi.fn(async () => refused),
      definitions: vi.fn(async () => refused),
    });
    const onOpenProject = vi.fn();
    renderView(client, { onOpenProject });
    expect(await screen.findByText("Docs Project is not open in this window.")).toBeTruthy();
    expect(screen.queryByText(/refused/)).toBeNull();
    expect(screen.queryByRole("tab", { name: "Runs" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open Docs Project" }));
    expect(onOpenProject).toHaveBeenCalledWith(PROJECT_ID);
  });

  it("notes a workflow file too large to list instead of saying there are no workflows", async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([])),
      definitions: vi.fn(async () => ({
        status: "item-too-large" as const,
        item: "huge.ts",
        bytes: 9_000_000,
      })),
    });
    renderView(client);
    await user.click(await screen.findByRole("tab", { name: "Definitions" }));
    expect(
      await screen.findByText("1 workflow file is too large to show here and is left out."),
    ).toBeTruthy();
    expect(screen.queryByText("No workflows yet")).toBeNull();
  });

  it("on Windows the page says workflows are not supported yet", () => {
    const client = fakeClient();
    renderView(client, { platform: "win32" });
    expect(screen.getByText("Workflows are not supported on Windows yet.")).toBeTruthy();
    expect(client.runs).not.toHaveBeenCalled();
  });

  it("opens the run it was asked to focus", async () => {
    const focused = workflowRunFixture("needs-you");
    const client = fakeClient({
      runs: vi.fn(async () => runsPage([focused.run])),
      run: vi.fn(async () => focused),
    });
    renderView(client, { focusRun: { runId: focused.run.runId, projectId: OTHER_PROJECT_ID } });
    await waitFor(() =>
      expect(client.run).toHaveBeenCalledWith({ runId: focused.run.runId }, expect.anything()),
    );
    expect(client.runs).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: OTHER_PROJECT_ID }),
      expect.anything(),
    );
    expect(await screen.findByRole("button", { name: "Send" })).toBeTruthy();
  });
});
