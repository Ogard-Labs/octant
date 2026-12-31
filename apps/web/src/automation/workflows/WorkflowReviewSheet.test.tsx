import { decodeScriptedWorkflowTriggerChoices } from "@octant/contracts/scripted-workflow-triggers";
import type {
  ScriptedWorkflowRouteChoices,
  ScriptedWorkflowRouteDefinitionAnswer,
} from "@octant/contracts/scripted-workflow-routes";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WorkflowReauthorizeSheet } from "./WorkflowReauthorizeSheet";
import { WorkflowReviewSheet, type WorkflowReviewSheetProps } from "./WorkflowReviewSheet";
import type { WorkflowCommandOutcome, WorkflowOfferedModel, WorkflowsLoad } from "./workflowLoads";
import { workflowDefinitionFixture, workflowRevisionFixture } from "./workflowTestFixtures";

const PROJECT = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";
const OFFERED: ReadonlyArray<WorkflowOfferedModel> = [
  { projectId: PROJECT, providerInstanceId: "provider-1", modelId: "model-1", label: "Model One" },
  { projectId: PROJECT, providerInstanceId: "provider-2", modelId: "model-2", label: "Model Two" },
];
const CHOICES: ScriptedWorkflowRouteChoices = {
  level: "ask-first",
  defaultModel: { providerInstanceId: "provider-1", model: "model-1" },
  models: {},
};

function ready(
  value: ScriptedWorkflowRouteDefinitionAnswer,
): WorkflowsLoad<ScriptedWorkflowRouteDefinitionAnswer> {
  return { status: "ready", value };
}

function sheet(overrides: Partial<WorkflowReviewSheetProps> = {}) {
  const props: WorkflowReviewSheetProps = {
    open: true,
    read: ready(workflowDefinitionFixture("needs-review")),
    offered: OFFERED,
    agentTurnLimit: 20,
    choices: CHOICES,
    onChoicesChange: vi.fn(),
    onEnable: vi.fn(async (): Promise<WorkflowCommandOutcome> => ({ status: "done" })),
    onClose: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<WorkflowReviewSheet {...props} />) };
}

describe("WorkflowReviewSheet", () => {
  it("shows what the saved action now runs even when the workflow source has not changed", async () => {
    const user = userEvent.setup();
    const digest = `sha256:${"e".repeat(64)}` as const;
    const found = {
      ...workflowDefinitionFixture("enabled"),
      declaration: {
        status: "described" as const,
        declaration: {
          commands: {
            check: {
              action: "Run tests",
              run: "bun run test --filter 'one two'",
              folder: "apps/web",
              where: "agent-checkout",
              env: ["CI", "TEST_GROUP"],
              timeout: "25 minutes",
            },
            build: { run: "bun run build" },
          },
        },
        digest,
      },
    };
    const { props, rerender } = sheet({ read: ready(found) });
    expect(screen.getByText(/file is unchanged.*declaration changed/i)).toBeInTheDocument();
    expect(screen.queryByText(/file is the enabled revision/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Command check").textContent).toBe(
      "bun run test --filter 'one two'",
    );
    expect(screen.getByText("check · Run tests")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Runs in apps/web in the agent's checkout, reading CI and TEST_GROUP from the environment, for at most 25 minutes.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Command build")).toHaveTextContent("bun run build");
    expect(
      screen.getByText("Runs in the Project's folder, for at most 10 minutes."),
    ).toBeInTheDocument();
    expect(screen.getByText(/Project.*code.*may change/i)).toBeInTheDocument();
    expect(screen.getByText(/choose Auto or Full access/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enable" })).toBeDisabled();
    rerender(<WorkflowReviewSheet {...props} choices={{ ...CHOICES, level: "auto" }} />);
    expect(screen.getByText(/outside content.*each command/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enable" }));
    expect(props.onEnable).toHaveBeenCalledWith(
      expect.objectContaining({ declarationDigest: digest, commandsReviewed: true }),
    );
    rerender(<WorkflowReviewSheet {...props} choices={{ ...CHOICES, level: "full-access" }} />);
    expect(screen.getByText(/without asking/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enable" })).toBeEnabled();
  });

  it("saves triggers against the enabled command and level even after a saved action changes", async () => {
    const user = userEvent.setup();
    const found = workflowDefinitionFixture("enabled");
    if (found.enabled === undefined) throw new Error("Expected an enabled revision.");
    const action = (run: string) => ({ commands: { check: { action: "Check", run } } });
    const onChangeTriggers = vi.fn(async (): Promise<WorkflowCommandOutcome> => ({
      status: "done",
    }));
    const { props } = sheet({
      triggersOnly: true,
      onChangeTriggers,
      choices: { ...CHOICES, level: "auto" },
      read: ready({
        ...found,
        state: "changed-since-review",
        enabled: {
          ...found.enabled,
          declaration: action("bun run reviewed"),
          snapshot: { ...found.enabled.snapshot, level: "full-access" },
        },
        declaration: {
          status: "described",
          declaration: action("bun run edited"),
          digest: `sha256:${"e".repeat(64)}`,
        },
        triggers: {
          generation: 3,
          items: decodeScriptedWorkflowTriggerChoices([
            { trigger: { kind: "interval", minutes: 30 } },
          ]),
          incomplete: false,
          bindings: [],
        },
      }),
    });
    expect(screen.getByLabelText("Command check")).toHaveTextContent("bun run reviewed");
    expect(
      screen.getByText(/Full access runs reviewed commands without asking/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Access" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Default model" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^More actions for / }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Save trigger changes" }));
    expect(onChangeTriggers).toHaveBeenCalledWith({
      expectedRevisionId: found.enabled.revisionId,
      expectedGeneration: 3,
      triggers: [],
    });
    expect(props.onEnable).not.toHaveBeenCalled();
  });

  it("cannot enable a command whose resolved text is missing", () => {
    sheet({
      choices: { ...CHOICES, level: "auto" },
      read: ready({
        ...workflowDefinitionFixture("needs-review"),
        declaration: {
          status: "described",
          declaration: { commands: { test: { action: "Unit tests" } } },
          digest: `sha256:${"b".repeat(64)}`,
        },
      }),
    });
    expect(screen.getByText(/could not show every command/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enable" })).toBeDisabled();
  });

  it("shows the file's digest shortened with the whole value in its tooltip, the redacted source and its diff", () => {
    sheet({ read: ready(workflowDefinitionFixture("changed-since-review")) });
    expect(screen.getByTitle(`sha256:${"a".repeat(64)}`)).toHaveTextContent(/^a{8}$/);
    expect(screen.getByText(".octant/workflows/triage.ts")).toBeInTheDocument();
    expect(screen.getByLabelText("Source")).toHaveTextContent(
      'export default workflow("triage", async () => {});',
    );
    expect(screen.getByLabelText("Removed lines")).toHaveTextContent(
      'export default workflow("triage", async () => {});',
    );
    expect(screen.getByLabelText("Added lines")).toHaveTextContent(
      'export default workflow("triage", async (ctx) => {});',
    );
    // Each changed line is its own span, which the stylesheet marks − or +.
    for (const label of ["Removed lines", "Added lines"]) {
      expect(screen.getByLabelText(label).querySelectorAll(".workflow-sheet__line")).toHaveLength(
        1,
      );
    }
  });

  it("shows call sites as a count of places in the file, not a limit", () => {
    const found = {
      ...workflowDefinitionFixture("needs-review"),
      callSites: { agent: 2, command: 1, ask: 1, wait: 0, start: 0 },
    };
    sheet({ read: ready(found) });
    expect(screen.getByText("Starts an agent turn from 2 places in the file.")).toBeInTheDocument();
    expect(
      screen.getByText("Runs a reviewed command from 1 place in the file."),
    ).toBeInTheDocument();
    expect(screen.getByText(/not a limit/i)).toBeInTheDocument();
  });

  it("does not crash on a declaration or call sites of an unexpected shape", () => {
    const found = {
      ...workflowDefinitionFixture("needs-review"),
      callSites: "many",
      declaration: {
        status: "described" as const,
        declaration: [1, 2],
        digest: `sha256:${"b".repeat(64)}` as const,
      },
    };
    sheet({ read: ready(found) });
    expect(screen.getByRole("button", { name: "Enable" })).toBeInTheDocument();
  });

  it("does not offer a provider that refuses unattended turns", async () => {
    const user = userEvent.setup();
    const found = {
      ...workflowDefinitionFixture("needs-review"),
      refusesUnattended: ["provider-2"],
    };
    sheet({ read: ready(found) });
    await user.click(screen.getByRole("combobox", { name: "Default model" }));
    expect(await screen.findByRole("option", { name: "Model One" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Model Two" })).not.toBeInTheDocument();
  });

  it("says no model is available and keeps Enable off when every provider refuses", () => {
    const found = {
      ...workflowDefinitionFixture("needs-review"),
      refusesUnattended: ["provider-1", "provider-2"],
    };
    sheet({ read: ready(found) });
    expect(screen.getByText(/no model is available/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enable" })).toBeDisabled();
  });

  it("enables with exactly the digests the sheet showed", async () => {
    const user = userEvent.setup();
    const { props } = sheet();
    await user.click(screen.getByRole("button", { name: "Enable" }));
    expect(props.onEnable).toHaveBeenCalledWith({
      sourceDigest: `sha256:${"a".repeat(64)}`,
      declarationDigest: `sha256:${"b".repeat(64)}`,
      factsDigest: `sha256:${"c".repeat(64)}`,
    });
  });

  it("keeps Enable off while the read is loading and when redaction changed the source", () => {
    const { rerender, props } = sheet({ read: { status: "loading" } });
    expect(screen.getByRole("button", { name: "Enable" })).toBeDisabled();
    rerender(
      <WorkflowReviewSheet
        {...props}
        read={ready({ ...workflowDefinitionFixture("needs-review"), redactionChanged: true })}
      />,
    );
    expect(screen.getByRole("button", { name: "Enable" })).toBeDisabled();
    expect(screen.getByText(/redaction changed/i)).toBeInTheDocument();
  });

  it("a facts-changed refusal shows the new facts and asks again with them", async () => {
    const user = userEvent.setup();
    const newDigest = `sha256:${"f".repeat(64)}` as const;
    const onEnable = vi
      .fn<WorkflowReviewSheetProps["onEnable"]>()
      .mockResolvedValueOnce({
        status: "refused",
        reason: "facts-changed",
        refusal: {
          status: "refused",
          reason: "facts-changed",
          facts: { network: "on" },
          factsDigest: newDigest,
        },
      })
      .mockResolvedValue({ status: "done" });
    sheet({ onEnable });
    await user.click(screen.getByRole("button", { name: "Enable" }));
    await waitFor(() => expect(screen.getByTitle(newDigest)).toBeInTheDocument());
    expect(screen.getByText("on")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enable" }));
    expect(onEnable).toHaveBeenLastCalledWith(expect.objectContaining({ factsDigest: newDigest }));
  });

  it("names the part that changed since the review", async () => {
    const user = userEvent.setup();
    const onEnable = vi.fn(async (): Promise<WorkflowCommandOutcome> => ({
      status: "refused",
      reason: "changed-since-review",
      refusal: { status: "refused", reason: "changed-since-review", changed: "declaration" },
    }));
    sheet({ onEnable });
    await user.click(screen.getByRole("button", { name: "Enable" }));
    expect(
      await screen.findByText(/declaration changed since you opened this/i),
    ).toBeInTheDocument();
  });

  it("a file never described says why it has no declaration", () => {
    sheet({ read: ready(workflowDefinitionFixture("not-described")) });
    expect(screen.getByText(/Workflows is off/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enable" })).toBeDisabled();
  });

  it("asks for the models first when the facts need choices", () => {
    const found = {
      ...workflowDefinitionFixture("needs-review"),
      facts: { status: "choices-needed" as const },
    };
    sheet({ read: ready(found) });
    expect(screen.getByText(/pick the models first/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enable" })).toBeDisabled();
  });

  it("asks one picker per declared model key and sends the whole choice", async () => {
    const user = userEvent.setup();
    const found = {
      ...workflowDefinitionFixture("needs-review"),
      declaration: {
        status: "described" as const,
        declaration: { name: "triage", models: { fast: { effort: "low" } } },
        digest: `sha256:${"b".repeat(64)}` as const,
      },
    };
    const { props } = sheet({ read: ready(found) });
    await user.click(screen.getByRole("combobox", { name: "Model for fast" }));
    await user.click(await screen.findByRole("option", { name: "Model Two" }));
    expect(props.onChoicesChange).toHaveBeenCalledWith({
      ...CHOICES,
      models: { fast: { providerInstanceId: "provider-2", model: "model-2", effort: "low" } },
    });
  });
});

describe("WorkflowReauthorizeSheet", () => {
  it("reauthorize leads with what was approved and what changed, the sources behind Details", async () => {
    const user = userEvent.setup();
    const revision = workflowRevisionFixture();
    const onReauthorize = vi.fn(async (): Promise<WorkflowCommandOutcome> => ({ status: "done" }));
    const { rerender } = render(
      <WorkflowReauthorizeSheet
        open
        onClose={vi.fn()}
        onReauthorize={onReauthorize}
        read={{
          status: "ready",
          value: {
            ...revision,
            current: { status: "unreadable", source: "the Project's folder" },
            currentRevision: {
              revisionId: "revision-2",
              source: "export default workflow('triage-v2');\n",
              declaration: {},
              snapshot: revision.approved.snapshot,
            },
          },
        }}
      />,
    );
    expect(screen.getByText("The workflow file changed since this run started.")).toBeVisible();
    expect(screen.getByLabelText("This run's source")).toHaveTextContent('workflow("triage"');
    expect(screen.getByLabelText("Current source")).toHaveTextContent("triage-v2");
    expect(screen.getByText(/the Project's folder/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reauthorize" })).toBeDisabled();

    rerender(
      <WorkflowReauthorizeSheet
        open
        onClose={vi.fn()}
        onReauthorize={onReauthorize}
        read={{ status: "ready", value: revision }}
      />,
    );
    expect(screen.getByText("Network was off and is now on.")).toBeVisible();
    expect(screen.getByText("Ask first")).toBeVisible();
    expect(screen.queryByText(revision.revisionId)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reauthorize" }));
    expect(onReauthorize).toHaveBeenCalledWith({
      revisionId: revision.revisionId,
      factsDigest: `sha256:${"d".repeat(64)}`,
    });
  });

  it("says that a disabled workflow's run goes on once it is reauthorized", () => {
    render(
      <WorkflowReauthorizeSheet
        open
        onClose={vi.fn()}
        onReauthorize={vi.fn(async (): Promise<WorkflowCommandOutcome> => ({ status: "done" }))}
        read={{
          status: "ready",
          value: { ...workflowRevisionFixture(), definitionActive: false },
        }}
      />,
    );
    // The host lifts the hold for this run alone, so nobody has to enable the workflow first.
    expect(
      screen.getByText(
        "The workflow is disabled and starts no new runs. Reauthorizing lets this one run go on.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/until it is enabled/)).toBeNull();
  });

  it("says which hard refusal stopped a reauthorize", async () => {
    const user = userEvent.setup();
    render(
      <WorkflowReauthorizeSheet
        open
        onClose={vi.fn()}
        onReauthorize={vi.fn(async (): Promise<WorkflowCommandOutcome> => ({
          status: "refused",
          reason: "provider-refuses-unattended",
        }))}
        read={{ status: "ready", value: workflowRevisionFixture() }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Reauthorize" }));
    expect(await screen.findByText(/refuses unattended turns/i)).toBeInTheDocument();
  });
});

it("confirms a proposed schedule and its fixed input in the review sheet", async () => {
  const user = userEvent.setup();
  const found = workflowDefinitionFixture("needs-review");
  if (found.status !== "found") throw new Error("Expected a workflow sheet.");
  const proposed = { kind: "weekly-local", weekdays: [1, 3, 5], localTime: "07:00" };
  const { props } = sheet({
    read: ready({
      ...found,
      declaration: {
        status: "described",
        declaration: { triggers: [proposed] },
        digest: `sha256:${"b".repeat(64)}`,
      },
    }),
    onChangeTriggers: vi.fn(async (): Promise<WorkflowCommandOutcome> => ({ status: "done" })),
  });
  expect(
    screen.getByText("Schedules use the time zone of the computer running this workflow."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Use proposed schedule" }));
  await user.click(screen.getByRole("button", { name: "Fixed input" }));
  const input = screen.getByLabelText("Fixed input (JSON)");
  await user.clear(input);
  await user.paste('{"label":"weekday"}');
  await user.click(screen.getByRole("button", { name: "Set input" }));
  await user.click(screen.getByRole("button", { name: /^Enable$/ }));
  expect(props.onEnable).toHaveBeenCalledWith(
    expect.objectContaining({
      triggers: [{ trigger: proposed, missedRunPolicy: "skip", input: { label: "weekday" } }],
    }),
  );
});

it("keeps the reviewed triggers and their generation through a model choice refresh", async () => {
  const user = userEvent.setup();
  const found = workflowDefinitionFixture("changed-since-review");
  if (found.status !== "found") throw new Error("Expected a workflow sheet.");
  const view = {
    generation: 1,
    items: decodeScriptedWorkflowTriggerChoices([{ trigger: { kind: "interval", minutes: 30 } }]),
    incomplete: false,
    bindings: [],
  };
  const { props, rerender } = sheet({
    read: ready({ ...found, triggers: view }),
    onChangeTriggers: vi.fn(),
  });
  rerender(<WorkflowReviewSheet {...props} read={{ status: "loading" }} />);
  rerender(
    <WorkflowReviewSheet
      {...props}
      read={ready({ ...found, triggers: { ...view, generation: 2, items: [] } })}
    />,
  );
  expect(screen.getByRole("button", { name: /^More actions for / })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Review and enable" }));
  expect(props.onEnable).toHaveBeenCalledWith({
    sourceDigest: found.file.digest,
    declarationDigest: `sha256:${"b".repeat(64)}`,
    factsDigest: `sha256:${"c".repeat(64)}`,
    expectedGeneration: 1,
  });
});

it("keeps the approved revision when a second Enable also has no triggers", async () => {
  const user = userEvent.setup();
  const found = workflowDefinitionFixture("enabled");
  if (found.enabled === undefined) throw new Error("Expected an enabled revision.");
  const trigger = { kind: "interval", minutes: 30 };
  const approved = {
    ...found.enabled,
    snapshot: { ...found.enabled.snapshot, level: "auto" as const },
    declaration: { commands: { check: { run: "bun run first" } }, triggers: [trigger] },
  };
  const onChangeTriggers = vi.fn(async (): Promise<WorkflowCommandOutcome> => ({
    status: "refused",
    reason: "stale-generation",
  }));
  const { props, rerender } = sheet({
    read: ready({ ...found, enabled: approved }),
    triggersOnly: true,
    onChangeTriggers,
  });
  await user.click(screen.getByRole("button", { name: "Use proposed schedule" }));
  rerender(
    <WorkflowReviewSheet
      {...props}
      read={ready({
        ...found,
        enabled: {
          ...approved,
          revisionId: "ce2cad48-88bb-4704-a72c-94948bc4eb75",
          snapshot: { ...approved.snapshot, level: "full-access" },
          declaration: { commands: { check: { run: "bun run second" } } },
        },
      })}
    />,
  );
  expect(screen.getByLabelText("Command check")).toHaveTextContent("bun run first");
  expect(screen.getByText("Auto")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save trigger changes" }));
  expect(onChangeTriggers).toHaveBeenCalledWith({
    expectedRevisionId: approved.revisionId,
    expectedGeneration: 0,
    triggers: [{ trigger, missedRunPolicy: "skip" }],
  });
  expect(await screen.findByText(/The workflow or its triggers changed/)).toBeInTheDocument();
});

it("keeps standalone Save and Repair tied to the trigger generation shown when the sheet opened", async () => {
  const user = userEvent.setup();
  const found = workflowDefinitionFixture("enabled");
  const view = {
    generation: 1,
    items: decodeScriptedWorkflowTriggerChoices([{ trigger: { kind: "interval", minutes: 30 } }]),
    incomplete: true,
    bindings: [],
  };
  const onChangeTriggers = vi.fn(async (): Promise<WorkflowCommandOutcome> => ({ status: "done" }));
  const onRepairTriggers = vi.fn(async (): Promise<WorkflowCommandOutcome> => ({ status: "done" }));
  const { props, rerender } = sheet({
    read: ready({ ...found, triggers: view }),
    triggersOnly: true,
    onChangeTriggers,
    onRepairTriggers,
  });
  await user.click(screen.getByRole("button", { name: /^More actions for / }));
  await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
  rerender(
    <WorkflowReviewSheet
      {...props}
      read={ready({ ...found, triggers: { ...view, generation: 2 } })}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Repair triggers" }));
  expect(onRepairTriggers).toHaveBeenCalledWith(1);
  await user.click(screen.getByRole("button", { name: "Save trigger changes" }));
  expect(onChangeTriggers).toHaveBeenCalledWith({
    expectedRevisionId: found.enabled?.revisionId,
    expectedGeneration: 1,
    triggers: [],
  });
});
