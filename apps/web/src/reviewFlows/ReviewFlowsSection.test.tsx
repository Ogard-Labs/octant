import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ReviewFlowsDocument } from "@octant/contracts/review-flows";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import {
  ReviewFlowsHarness,
  candidate,
  endpointA,
  endpointB,
  exampleFlows,
  flowsClient,
  local,
  router,
  routingClient,
  routingSettings,
  someRoles,
  type EndpointFixture,
} from "./reviewFlows.test-support";

type User = ReturnType<typeof userEvent.setup>;

function renderSection(
  input: {
    readonly flows?: ReturnType<typeof flowsClient>;
    readonly routing?: ReturnType<typeof routingClient>;
    readonly agentsOn?: boolean;
    readonly fixtures?: ReadonlyArray<EndpointFixture>;
  } = {},
) {
  const flows = input.flows ?? flowsClient();
  const routing = input.routing ?? routingClient();
  render(
    <ReviewFlowsHarness
      flows={flows}
      routing={routing}
      {...(input.agentsOn === undefined ? {} : { agentsOn: input.agentsOn })}
      {...(input.fixtures === undefined ? {} : { fixtures: input.fixtures })}
    />,
  );
  return { flows, routing };
}

const flow = (name: string) => screen.findByRole("group", { name });
const box = async (flowName: string, stage: RegExp) =>
  within(await flow(flowName)).getByRole("button", { name: stage });
const flowAction = async (user: User, flowName: string, action: string) => {
  await user.click(await screen.findByRole("button", { name: `More actions for ${flowName}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
};
const flowNames = () =>
  screen
    .getAllByRole("list")
    .map((list) => list.getAttribute("aria-label"))
    .filter((label): label is string => label?.endsWith(" stages") === true)
    .map((label) => label.replace(/ stages$/, ""));
/** The stages of the document last sent, flow by flow, as "Build | Diff review + Second review". */
const sentStages = (flows: ReturnType<typeof flowsClient>, flowName: string) =>
  flows
    .saved()
    .flows.find((entry) => entry.name === flowName)
    ?.steps.map((step) =>
      step.map((stage) => (stage.kind === "build" ? "Build" : stage.name)).join(" + "),
    );

describe("Review flows: the strip", () => {
  it("draws each flow as its name, its when line and the strip of its stages", async () => {
    renderSection();

    const normal = await flow("Normal");
    expect(within(normal).getByText("Most changes.")).toBeVisible();
    expect(within(normal).getByText("Default")).toBeVisible();
    expect(within(await flow("Trivial")).queryByText("Default")).not.toBeInTheDocument();
    expect(flowNames()).toEqual(["Trivial", "Normal", "Security", "UI"]);

    // A role's box names its main model and its reasoning level.
    const build = within(normal).getByRole("button", { name: "Build: Builder, Scribe 2" });
    expect(build).toHaveTextContent("Build");
    expect(build).toHaveTextContent("Scribe 2");
    expect(build).toHaveAttribute("data-kind", "build");
    const review = within(normal).getByRole("button", {
      name: "Diff review: Reviewer, Router Text, high",
    });
    expect(review).toHaveTextContent("Router Text");
    expect(review).toHaveTextContent("high");

    // A role with no model of its own borrows the Builder, as its chooser says in Model roles.
    const security = await flow("Security");
    expect(
      within(security).getByRole("button", {
        name: "Design review: Hard problems, Same as Builder",
      }),
    ).toHaveTextContent("Same as Builder");
    // The lead thread's check is said in words, in a box of its own kind.
    const lead = within(security).getByRole("button", {
      name: "Fact check: By the lead thread",
    });
    expect(lead).toHaveAttribute("data-kind", "lead-check");
    // The stages of one step share a column; the steps keep their order.
    const steps = within(within(security).getByRole("list")).getAllByRole("listitem");
    expect(steps.map((step) => within(step).queryAllByRole("button").length).slice(0, 4)).toEqual([
      1, 1, 2, 1,
    ]);
  });

  it("reads Choose a role where a stage's role is gone", async () => {
    const document: ReviewFlowsDocument = {
      flows: [
        {
          name: "Normal",
          when: "Most changes.",
          default: true,
          steps: [
            [{ kind: "build", modelRole: "default" as never }],
            [{ kind: "role-check", name: "Live QA", modelRole: "live-qa" as never }],
          ],
        },
      ],
      otherChecks: [],
    };
    const user = userEvent.setup();
    renderSection({ flows: flowsClient(document) });

    const gone = await box("Normal", /^Live QA:/);
    expect(gone).toHaveAccessibleName("Live QA: Choose a role");
    await user.click(gone);
    expect(screen.getByRole("combobox", { name: "Live QA, done by" })).toHaveTextContent(
      "Choose a role",
    );
  });

  it("shows a role of the person's own by the name they gave it", async () => {
    const routing = routingClient(
      routingSettings({
        slots: [
          ...someRoles.configuration.slots,
          {
            id: "live-qa" as never,
            label: "Browser checks",
            candidates: [candidate(endpointB, "router-vision")],
          },
        ],
        jobSlots: [],
      }),
    );
    const document: ReviewFlowsDocument = {
      flows: [
        {
          name: "UI",
          when: "Visible behavior.",
          default: true,
          steps: [
            [{ kind: "build", modelRole: "default" as never }],
            [{ kind: "role-check", name: "Live QA", modelRole: "live-qa" as never }],
          ],
        },
      ],
      otherChecks: [],
    };
    const user = userEvent.setup();
    renderSection({ flows: flowsClient(document), routing });

    await user.click(await box("UI", /^Live QA: Browser checks, Router Vision/));
    expect(screen.getByRole("combobox", { name: "Live QA, done by" })).toHaveTextContent(
      "Browser checks",
    );
    expect(screen.getByRole("group", { name: "Browser checks models" })).toHaveTextContent(
      "Browser checks is one role.",
    );
  });
});

describe("Review flows: opening a stage", () => {
  it("opens one stage at a time, and Escape closes it and hands focus back to its box", async () => {
    const user = userEvent.setup();
    renderSection();

    const review = await box("Normal", /^Diff review:/);
    expect(review).toHaveAttribute("aria-expanded", "false");
    await user.click(review);
    expect(review).toHaveAttribute("aria-expanded", "true");
    const opened = screen.getByRole("group", { name: "Diff review stage" });
    expect(within(opened).getByRole("textbox", { name: "Name" })).toHaveValue("Diff review");
    expect(
      within(opened).getByRole("combobox", { name: "Diff review, done by" }),
    ).toHaveTextContent("Reviewer");
    expect(within(opened).getByRole("textbox", { name: "Note" })).toHaveValue("");
    expect(within(opened).getByText(/is one role\./)).toHaveTextContent(
      "Reviewer is one role. A change here also applies in Security, UI.",
    );

    // Another stage, in another flow, takes its place.
    const liveQa = await box("UI", /^Live QA:/);
    await user.click(liveQa);
    expect(screen.queryByRole("group", { name: "Diff review stage" })).not.toBeInTheDocument();
    expect(review).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("group", { name: "Live QA stage" })).toBeVisible();

    await user.click(screen.getByRole("textbox", { name: "Note" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Live QA stage" })).not.toBeInTheDocument();
    await waitFor(() => expect(liveQa).toHaveFocus());
  });

  it("lets Build name only the three roles a worker runs on, with no name or note to edit", async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await box("Normal", /^Build:/));
    const opened = screen.getByRole("group", { name: "Build stage" });
    expect(within(opened).queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument();
    expect(within(opened).queryByRole("textbox", { name: "Note" })).not.toBeInTheDocument();
    expect(within(opened).queryByRole("button", { name: "Remove Build" })).not.toBeInTheDocument();
    expect(
      within(opened).queryByRole("button", { name: "Add a stage beside Build" }),
    ).not.toBeInTheDocument();
    await user.click(within(opened).getByRole("combobox", { name: "Build, done by" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Quick edit",
      "Builder",
      "Hard problems",
    ]);
  });
});

describe("Review flows: saving an edit", () => {
  it("renames a flow and its when line through the one versioned command", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    await flowAction(user, "Normal", "Rename");
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(name).toHaveFocus();
    await user.clear(name);
    await user.type(name, "Everyday");
    const when = screen.getByRole("textbox", { name: "When" });
    await user.clear(when);
    await user.type(when, "Ordinary changes.{Enter}");

    await waitFor(() => expect(flows.change).toHaveBeenCalledOnce());
    const sent = flows.change.mock.calls[0]?.[0];
    expect(sent?.expectedVersion).toBe(1);
    expect(sent?.document.flows.map((entry) => entry.name)).toEqual([
      "Trivial",
      "Everyday",
      "Security",
      "UI",
    ]);
    expect(sent?.document.flows[1]?.when).toBe("Ordinary changes.");
    expect(within(await flow("Everyday")).getByText("Ordinary changes.")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More actions for Everyday" })).toHaveFocus(),
    );
  });

  it("has nothing to save until the name or the when line changed", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    await flowAction(user, "Normal", "Rename");
    const name = await screen.findByRole("textbox", { name: "Name" });
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.type(name, "{Enter}");
    expect(name).toBeVisible();
    expect(flows.change).not.toHaveBeenCalled();

    await user.type(name, "s");
    expect(save).toBeEnabled();
    await user.type(name, "{Backspace}");
    expect(save).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "When" }), " Daily.");
    await user.click(save);
    await waitFor(() => expect(flows.change).toHaveBeenCalledOnce());
  });

  it("makes a flow the default, moves it and deletes it", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    await flowAction(user, "Security", "Make default");
    await waitFor(() =>
      expect(flows.saved().flows.find((entry) => entry.default === true)?.name).toBe("Security"),
    );
    expect(within(await flow("Security")).getByText("Default")).toBeVisible();
    expect(within(await flow("Normal")).queryByText("Default")).not.toBeInTheDocument();

    await flowAction(user, "Security", "Move up");
    await waitFor(() => expect(flowNames()).toEqual(["Trivial", "Security", "Normal", "UI"]));
    await flowAction(user, "Trivial", "Move down");
    await waitFor(() => expect(flowNames()).toEqual(["Security", "Trivial", "Normal", "UI"]));

    await flowAction(user, "Trivial", "Delete…");
    // Deleting asks first, and nothing is saved until the answer.
    const calls = flows.change.mock.calls.length;
    const confirm = await screen.findByRole("dialog", { name: "Delete Trivial?" });
    expect(flows.change).toHaveBeenCalledTimes(calls);
    await user.click(within(confirm).getByRole("button", { name: "Delete flow" }));
    await waitFor(() => expect(flowNames()).toEqual(["Security", "Normal", "UI"]));
    expect(flows.saved().flows.map((entry) => entry.name)).toEqual(["Security", "Normal", "UI"]);
  });

  it("adds a stage after a step and beside a stage, and opens it with its name ready", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    await user.click(
      within(await flow("Normal")).getByRole("button", { name: "Add a stage to Normal" }),
    );
    await waitFor(() =>
      expect(sentStages(flows, "Normal")).toEqual(["Build", "Diff review", "New check"]),
    );
    const name = await screen.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(name).toHaveFocus());
    await user.keyboard("Smoke test{Enter}");
    await waitFor(() =>
      expect(sentStages(flows, "Normal")).toEqual(["Build", "Diff review", "Smoke test"]),
    );

    await user.click(screen.getByRole("button", { name: "Add a stage beside Smoke test" }));
    await waitFor(() =>
      expect(sentStages(flows, "Normal")).toEqual([
        "Build",
        "Diff review",
        "Smoke test + New check",
      ]),
    );

    // Add stage on an opened stage puts the new step right after it.
    await user.click(await box("Normal", /^Build:/));
    await user.click(screen.getByRole("button", { name: "Add a stage after Build" }));
    await waitFor(() =>
      expect(sentStages(flows, "Normal")).toEqual([
        "Build",
        "New check",
        "Diff review",
        "Smoke test + New check",
      ]),
    );
  });

  it("moves a stage among the steps, Build like any other, and removes one", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    await user.click(await box("Security", /^Second review:/));
    // A stage that shares its step leaves it for a step of its own.
    await user.click(screen.getByRole("button", { name: "Move Second review later" }));
    await waitFor(() =>
      expect(sentStages(flows, "Security")).toEqual([
        "Design review",
        "Build",
        "Diff review",
        "Second review",
        "Fact check",
      ]),
    );
    expect(screen.getByRole("group", { name: "Second review stage" })).toBeVisible();

    await user.click(await box("Security", /^Build:/));
    await user.click(screen.getByRole("button", { name: "Move Build earlier" }));
    await waitFor(() => expect(sentStages(flows, "Security")?.[0]).toBe("Build"));
    expect(screen.getByRole("button", { name: "Move Build earlier" })).toBeDisabled();

    await user.click(await box("Security", /^Fact check:/));
    await user.click(screen.getByRole("button", { name: "Remove Fact check" }));
    await waitFor(() =>
      expect(sentStages(flows, "Security")).toEqual([
        "Build",
        "Design review",
        "Diff review",
        "Second review",
      ]),
    );
    expect(screen.queryByRole("group", { name: "Fact check stage" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add a stage to Security" })).toHaveFocus(),
    );
  });

  it("changes what does a stage, to another role and to the lead thread, and saves its note", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();
    const stage = () => flows.saved().flows[1]?.steps[1]?.[0];

    await user.click(await box("Normal", /^Diff review:/));
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Diff review, done by" }),
      "Hard problems",
    );
    await waitFor(() =>
      expect(stage()).toEqual({ kind: "role-check", name: "Diff review", modelRole: "deep" }),
    );

    const note = screen.getByRole("textbox", { name: "Note" });
    await user.type(note, "Read the whole diff.");
    await user.tab();
    await waitFor(() =>
      expect(stage()).toEqual({
        kind: "role-check",
        name: "Diff review",
        modelRole: "deep",
        note: "Read the whole diff.",
      }),
    );

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Diff review, done by" }),
      "The lead thread",
    );
    await waitFor(() =>
      expect(stage()).toEqual({
        kind: "lead-check",
        name: "Diff review",
        note: "Read the whole diff.",
      }),
    );
    expect(await box("Normal", /^Diff review: By the lead thread/)).toBeVisible();
    // The lead thread is no role, so there are no models to list.
    expect(screen.queryByText(/is one role\./)).not.toBeInTheDocument();
  });

  it("lands two quick edits, each made to what the one before it left", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    await user.click(await box("Normal", /^Diff review:/));
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Review");
    await user.click(screen.getByRole("textbox", { name: "Note" }));
    await user.keyboard("Every file.");
    await user.tab();

    await waitFor(() =>
      expect(flows.saved().flows[1]?.steps[1]?.[0]).toEqual({
        kind: "role-check",
        name: "Review",
        modelRole: "slow",
        note: "Every file.",
      }),
    );
    expect(flows.change.mock.calls.map((call) => call[0].expectedVersion)).toEqual([1, 2]);
  });

  it("says a change made elsewhere won, and reads the flows again", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();
    await flow("Normal");
    flows.changeElsewhere({
      flows: exampleFlows.flows.filter((entry) => entry.name !== "Trivial"),
      otherChecks: [],
    });

    await flowAction(user, "Security", "Make default");

    expect(
      await screen.findByText("Changed elsewhere. Reloaded; make your change again."),
    ).toBeVisible();
    expect(flows.read).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(flowNames()).toEqual(["Normal", "Security", "UI"]));
    expect(within(await flow("Normal")).getByText("Default")).toBeVisible();
  });
});

describe("Review flows: problems", () => {
  it("says a problem under the field it is in, and keeps what was typed", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    await flowAction(user, "Normal", "Rename");
    const name = await screen.findByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Security{Enter}");

    const problem = await screen.findByText('Another flow is named "Security".');
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription('Another flow is named "Security".');
    expect(problem.closest('[data-slot="field"]')).toContainElement(name);
    expect(name).toHaveValue("Security");
    expect(flows.change).not.toHaveBeenCalled();
  });

  it("says where the host located a problem the window did not find first", async () => {
    const user = userEvent.setup();
    const flows = flowsClient();
    flows.change.mockResolvedValueOnce({
      kind: "review-flows-refused",
      reason: "text-too-long",
      message: "A note is at most 160 characters.",
      at: { kind: "stage", flow: 1, step: 1, stage: 0, field: "note" },
    });
    renderSection({ flows });

    await user.click(await box("Normal", /^Diff review:/));
    const note = screen.getByRole("textbox", { name: "Note" });
    await user.type(note, "Every file.");
    await user.tab();

    await screen.findByText("A note is at most 160 characters.");
    expect(note).toHaveAttribute("aria-invalid", "true");
    expect(note).toHaveAccessibleDescription("A note is at most 160 characters.");
    expect(note).toHaveValue("Every file.");
    expect(screen.getByRole("textbox", { name: "Name" })).not.toHaveAttribute("aria-invalid");
  });

  it("names the bound a change ran into, where the change was made", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection({
      flows: flowsClient({ ...exampleFlows, bounds: { stepsPerFlow: 3 } }),
    });

    await user.click(within(await flow("UI")).getByRole("button", { name: "Add a stage to UI" }));

    expect(
      await within(await flow("UI")).findByText("The limit is 3 steps in a flow."),
    ).toBeVisible();
    expect(flows.change).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument();
  });

  it("warns that a when line or a note looks like a secret, and keeps the text as written", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();
    const key = "sk-live-0123456789abcdefghijklmnopqrstuvwxyz";

    await user.click(await box("Normal", /^Diff review:/));
    const note = screen.getByRole("textbox", { name: "Note" });
    await user.type(note, `Use ${key}`);
    expect(await screen.findByText(/This looks like it holds a key or password\./)).toBeVisible();
    expect(note).toHaveAccessibleDescription(/This looks like it holds a key or password\./);
    await user.tab();
    await waitFor(() =>
      expect(flows.saved().flows[1]?.steps[1]?.[0]).toMatchObject({ note: `Use ${key}` }),
    );

    await user.keyboard("{Escape}");
    await flowAction(user, "Normal", "Rename");
    const when = await screen.findByRole("textbox", { name: "When" });
    expect(screen.queryByText(/This looks like it holds a key or password\./)).toBeNull();
    await user.type(when, ` ${key}`);
    expect(when).toHaveAccessibleDescription(/This looks like it holds a key or password\./);
  });
});

describe("Review flows: a role edited from a stage", () => {
  it("lists the role's models as Model roles does and saves them through the roles' command", async () => {
    const user = userEvent.setup();
    const { flows, routing } = renderSection();

    await user.click(await box("Normal", /^Diff review:/));
    const models = screen.getByRole("group", { name: "Reviewer models" });
    expect(within(models).getByText("Main")).toBeVisible();
    await user.click(within(models).getByRole("button", { name: "Reviewer, main" }));
    await user.click(await screen.findByRole("option", { name: "Scribe 2 Mini" }));

    await waitFor(() => expect(routing.updateRouting).toHaveBeenCalledOnce());
    expect(routing.updateRouting).toHaveBeenCalledWith({
      configuration: {
        slots: [
          someRoles.configuration.slots[0],
          { id: "slow", candidates: [candidate(endpointA, "scribe-2-mini")] },
        ],
        jobSlots: [],
      },
      expectedVersion: 1,
    });
    // The flows are another record, and a role's models are not in it.
    expect(flows.change).not.toHaveBeenCalled();
    // Every stage that names the role shows the change at once.
    expect(await box("Normal", /^Diff review: Reviewer, Scribe 2 Mini/)).toBeVisible();
    expect(await box("UI", /^Live QA: Reviewer, Scribe 2 Mini/)).toBeVisible();

    await user.click(within(models).getByRole("button", { name: "Add a fallback for Reviewer" }));
    await user.click(within(models).getByRole("button", { name: "Reviewer, new fallback" }));
    await user.click(await screen.findByRole("option", { name: "Router Text" }));
    await waitFor(() => expect(routing.updateRouting).toHaveBeenCalledTimes(2));
    expect(await within(models).findByText("Fallback 1")).toBeVisible();
    expect(
      within(models).getByRole("button", { name: "More actions for router-text in Reviewer" }),
    ).toBeEnabled();
    // The role's two choices stay in Model roles.
    expect(within(models).queryByText("Ask before using")).not.toBeInTheDocument();
  });

  it("makes a new role from a stage: its name, its first model, then the stage names it", async () => {
    const user = userEvent.setup();
    const { flows, routing } = renderSection();

    await user.click(await box("UI", /^Live QA:/));
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Live QA, done by" }),
      "New role…",
    );
    const form = await screen.findByRole("group", { name: "New role" });
    const name = within(form).getByRole("textbox", { name: "Role name" });
    await waitFor(() => expect(name).toHaveFocus());

    // A name that leaves no id, and one a role already has, are said under the field.
    await user.type(name, "123");
    await user.click(within(form).getByRole("button", { name: "Add role" }));
    expect(await within(form).findByText("Start the name with a letter.")).toBeVisible();
    expect(within(form).getByText("Choose the role's first model.")).toBeVisible();
    await user.clear(name);
    await user.type(name, "Quick");
    await user.click(within(form).getByRole("button", { name: "New role, main model" }));
    await user.click(await screen.findByRole("option", { name: "Router Vision" }));
    await user.click(within(form).getByRole("button", { name: "Add role" }));
    expect(await within(form).findByText("A role already has that name.")).toBeVisible();
    expect(routing.updateRouting).not.toHaveBeenCalled();

    await user.clear(name);
    await user.type(name, "Browser checks");
    await user.click(within(form).getByRole("button", { name: "Add role" }));

    await waitFor(() => expect(routing.updateRouting).toHaveBeenCalledOnce());
    expect(routing.updateRouting.mock.calls[0]?.[0].configuration.slots.at(-1)).toEqual({
      id: "browser-checks",
      label: "Browser checks",
      candidates: [candidate(endpointB, "router-vision")],
    });
    await waitFor(() =>
      expect(flows.saved().flows[3]?.steps[2]?.[0]).toEqual({
        kind: "role-check",
        name: "Live QA",
        modelRole: "browser-checks",
      }),
    );
    expect(await box("UI", /^Live QA: Browser checks, Router Vision/)).toBeVisible();
    expect(screen.queryByRole("group", { name: "New role" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Browser checks models" })).toBeVisible();
  });

  it("gives a new role no endpoint's model while Octant Harness is off, and keeps a saved one's name", async () => {
    const user = userEvent.setup();
    renderSection({
      fixtures: [
        { ...router, off: true },
        { ...local, driverKind: "claude" },
      ],
    });

    // The Reviewer's saved model is an endpoint's: the box still says which.
    await user.click(await box("UI", /^Live QA: Reviewer, Router Text/));
    expect(await screen.findByRole("group", { name: "Reviewer models" })).toHaveTextContent(
      "Octant Harness is off",
    );
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Live QA, done by" }),
      "New role…",
    );
    const form = await screen.findByRole("group", { name: "New role" });
    await user.click(within(form).getByRole("button", { name: "New role, main model" }));
    expect(await screen.findByRole("option", { name: "Scribe 2" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Router Vision" })).toBeNull();
  });

  it("asks before a role of the person's own goes with its last model, naming the flows", async () => {
    const user = userEvent.setup();
    const routing = routingClient(
      routingSettings({
        slots: [
          ...someRoles.configuration.slots,
          {
            id: "live-qa" as never,
            label: "Browser checks",
            candidates: [candidate(endpointB, "router-vision")],
          },
        ],
        jobSlots: [],
      }),
    );
    const document: ReviewFlowsDocument = {
      flows: exampleFlows.flows.map((entry) =>
        entry.name === "UI"
          ? {
              ...entry,
              steps: [
                ...entry.steps.slice(0, 2),
                [{ kind: "role-check", name: "Live QA", modelRole: "live-qa" as never }],
              ],
            }
          : entry,
      ),
      otherChecks: [],
    };
    renderSection({ flows: flowsClient(document), routing });

    await user.click(await box("UI", /^Live QA:/));
    await user.click(
      screen.getByRole("button", { name: "Remove router-vision from Browser checks" }),
    );
    const confirm = await screen.findByRole("dialog", { name: "Remove Browser checks?" });
    expect(confirm).toHaveTextContent("This role does checks in UI.");
    expect(routing.updateRouting).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: "Remove role" }));
    await waitFor(() => expect(routing.updateRouting).toHaveBeenCalledOnce());
    expect(await box("UI", /^Live QA: Choose a role/)).toBeVisible();
  });
});

describe("Review flows: starting, and the checks outside the flows", () => {
  it("keeps its heading and note while the flows load", async () => {
    const flows = flowsClient();
    const read = Promise.withResolvers<Awaited<ReturnType<typeof flows.read>>>();
    const loaded = await flows.read();
    flows.read.mockReturnValueOnce(read.promise);
    renderSection({ flows });

    const heading = screen.getByRole("heading", { name: "Review flows" });
    expect(heading).toBeVisible();
    expect(screen.queryByText("No flows yet.")).toBeNull();
    read.resolve(loaded);
    await flow("Normal");
    expect(screen.getByRole("heading", { name: "Review flows" })).toBeVisible();
  });

  it("offers Add flow and the examples while there is no flow, and saves nothing until Use these flows", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection({ flows: flowsClient({ flows: [], otherChecks: [] }) });

    expect(await screen.findByText("No flows yet.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Add flow" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Outside the flows" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Start from examples…" }));

    const preview = await screen.findByRole("dialog", { name: "Use these example flows?" });
    const listed = within(preview).getByRole("list", { name: "Example flows" });
    expect(
      within(listed)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Trivial: The builder checks its own change.Build (Quick edit)",
      "Normal (default): Most changes.Build (Builder), Diff review (Reviewer)",
      "Security: Rights, money or data.Design review (Hard problems), Build (Builder), Diff review (Reviewer) beside Second review (Hard problems), Fact check (the lead thread)",
      "UI: Visible behavior, checked in a browser.Build (Builder), Diff review (Reviewer), Live QA (Reviewer)",
    ]);
    expect(flows.change).not.toHaveBeenCalled();

    await user.click(within(preview).getByRole("button", { name: "Cancel" }));
    expect(flows.change).not.toHaveBeenCalled();
    expect(screen.getByText("No flows yet.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Start from examples…" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Use these flows" }),
    );
    await waitFor(() => expect(flowNames()).toEqual(["Trivial", "Normal", "Security", "UI"]));
    expect(flows.change).toHaveBeenCalledOnce();
    expect(screen.queryByText("No flows yet.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start from examples…" })).not.toBeInTheDocument();
  });

  it("adds a flow of the person's own, which holds the work alone", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection({ flows: flowsClient({ flows: [], otherChecks: [] }) });

    await user.click(await screen.findByRole("button", { name: "Add flow" }));
    const form = await screen.findByRole("group", { name: "New flow" });
    await user.type(within(form).getByRole("textbox", { name: "Name" }), "Docs");
    await user.type(within(form).getByRole("textbox", { name: "When" }), "Words only.");
    await user.click(within(form).getByRole("button", { name: "Add flow" }));

    await waitFor(() =>
      expect(flows.saved().flows).toEqual([
        {
          name: "Docs",
          when: "Words only.",
          default: true,
          steps: [[{ kind: "build", modelRole: "default" }]],
        },
      ]),
    );
    expect(within(await flow("Docs")).getByText("Default")).toBeVisible();
  });

  it("keeps the checks outside the flows in a group of their own, each a box with its when line", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection({
      flows: flowsClient({
        ...exampleFlows,
        otherChecks: [
          { name: "Hostile review", when: "The change is risky.", modelRole: "deep" as never },
        ],
      }),
    });

    const outside = await screen.findByRole("group", { name: "Outside the flows" });
    expect(within(outside).getByText("Used when one applies, whatever the flow.")).toBeVisible();
    expect(within(outside).getByText("The change is risky.")).toBeVisible();
    await user.click(within(outside).getByRole("button", { name: /^Hostile review:/ }));
    const opened = within(outside).getByRole("group", { name: "Hostile review stage" });
    // A check outside the flows is done by a role; the lead thread is not offered.
    await user.click(within(opened).getByRole("combobox", { name: "Hostile review, done by" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Builder",
      "Reviewer",
      "Scout",
      "Quick edit",
      "Hard problems",
      "New role…",
    ]);
    await user.click(screen.getByRole("option", { name: "Reviewer" }));
    await waitFor(() => expect(flows.saved().otherChecks[0]?.modelRole).toBe("slow"));

    const when = within(opened).getByRole("textbox", { name: "When" });
    await user.clear(when);
    await user.type(when, "Money moves.{Enter}");
    await waitFor(() => expect(flows.saved().otherChecks[0]?.when).toBe("Money moves."));

    await user.click(within(outside).getByRole("button", { name: "Add check" }));
    await waitFor(() =>
      expect(flows.saved().otherChecks.map((check) => check.name)).toEqual([
        "Hostile review",
        "New check",
      ]),
    );
    await user.click(await screen.findByRole("button", { name: "Remove New check" }));
    await waitFor(() => expect(flows.saved().otherChecks).toHaveLength(1));
  });
});

describe("Review flows: where they apply and their limits", () => {
  it("chooses which threads read flows", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    const useIn = await screen.findByRole("combobox", { name: "Use flows in" });
    expect(useIn).toHaveTextContent("Coordinator threads");
    await chooseSelectFieldOption(user, useIn, "Every general thread");
    await waitFor(() => expect(flows.saved().useFlowsIn).toBe(THREAD_PROTOCOL.everyCheckoutThread));
    expect(screen.getByText("Default Coordinator threads")).toBeVisible();
  });

  it("holds the six bounds in a fold that says how many were changed, each naming its default once changed", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();

    const fold = (await screen.findByText("Limits")).closest("details");
    expect(fold).not.toHaveAttribute("open");
    expect(fold).toHaveTextContent("Defaults");
    await user.click(screen.getByText("Limits"));
    expect(
      within(fold as HTMLElement)
        .getAllByRole("spinbutton")
        .map((field) => [field.getAttribute("aria-label"), (field as HTMLInputElement).value]),
    ).toEqual([
      ["Flows", "12"],
      ["Steps in a flow", "8"],
      ["Stages in a step", "3"],
      ["Checks outside the flows", "8"],
      ["Size of the flows", "6000"],
      ["Fixes after a failed check", "1"],
    ]);

    const fixes = screen.getByRole("spinbutton", { name: "Fixes after a failed check" });
    await user.clear(fixes);
    await user.type(fixes, "0");
    await waitFor(() => expect(flows.saved().bounds).toEqual({ fixesAfterFailedCheck: 0 }));
    const row = fixes.closest('[data-testid="setting-row"]');
    expect(row).toHaveAccessibleDescription(/Default 1/);
    await waitFor(() => expect(fold).toHaveTextContent("1 changed"));

    // Back at its default, the bound is no longer stored and the fold says so.
    await user.clear(fixes);
    await user.type(fixes, "1");
    await waitFor(() => expect(flows.saved().bounds).toBeUndefined());
    await waitFor(() => expect(fold).toHaveTextContent("Defaults"));
  });

  it("shows the size of the flows beside the title once it passes half its bound", async () => {
    const user = userEvent.setup();
    renderSection();

    await flow("Normal");
    expect(screen.queryByText(/of 6,000 characters/)).not.toBeInTheDocument();
    await user.click(screen.getByText("Limits"));
    const size = screen.getByRole("spinbutton", { name: "Size of the flows" });
    await user.clear(size);
    await user.type(size, "2000");
    expect(await screen.findByText(/^[\d,]+ of 2,000 characters$/)).toBeVisible();
  });

  it("says checks by a role do not run while agents are off, and goes to that setting", async () => {
    const user = userEvent.setup();
    renderSection({ agentsOn: false });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Agents are off, so checks by a role do not run.");
    await user.click(within(alert).getByRole("button", { name: "Open Agents" }));
    expect(screen.getByRole("button", { name: "Let threads start agents" })).toHaveFocus();
  });

  it("says nothing about agents while they are on", async () => {
    renderSection({ agentsOn: true });

    await flow("Normal");
    expect(screen.queryByText(/Agents are off/)).not.toBeInTheDocument();
  });
});

describe("Review flows: a window that cannot change them", () => {
  it("shows the flows read-only, with nothing to add, move or save", async () => {
    const user = userEvent.setup();
    const flows = flowsClient(
      {
        ...exampleFlows,
        otherChecks: [
          { name: "Hostile review", when: "The change is risky.", modelRole: "deep" as never },
        ],
      },
      { canChange: false },
    );
    renderSection({ flows });

    expect(
      await screen.findByText(
        "Only you can change these, from a window on this computer or a device you paired.",
      ),
    ).toBeVisible();
    expect(flowNames()).toEqual(["Trivial", "Normal", "Security", "UI"]);
    expect(screen.queryByRole("button", { name: /More actions for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add/ })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Use flows in" })).toBeDisabled();
    await user.click(screen.getByText("Limits"));
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();

    // A stage still opens, to be read.
    await user.click(await box("Normal", /^Diff review:/));
    const opened = screen.getByRole("group", { name: "Diff review stage" });
    expect(within(opened).getByRole("textbox", { name: "Name" })).toHaveAttribute("readonly");
    expect(within(opened).getByRole("combobox", { name: "Diff review, done by" })).toBeDisabled();
    expect(within(opened).queryByRole("button", { name: /Move|Remove|Add/ })).toBeNull();
    expect(within(opened).getByRole("combobox", { name: "Reviewer, main" })).toBeDisabled();
    expect(flows.change).not.toHaveBeenCalled();
  });
});

describe("Review flows: a record that could not be read", () => {
  it("says under its own title that the flows could not be read", async () => {
    const flows = flowsClient();
    flows.read.mockRejectedValue(new Error("offline"));
    renderSection({ flows });

    expect(await screen.findByText("Review flows are unavailable.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Review flows" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Normal" })).not.toBeInTheDocument();
  });

  it("says the flows need the model roles when those could not be read", async () => {
    const routing = routingClient();
    routing.routing.mockRejectedValue(new Error("offline"));
    renderSection({ routing });

    expect(
      await screen.findByText("Review flows need the model roles, which could not be read."),
    ).toBeVisible();
    expect(screen.queryByRole("group", { name: "Normal" })).not.toBeInTheDocument();
  });
});

describe("Review flows: by keyboard alone", () => {
  it("reaches a flow's menu, a stage and every action on it without a pointer", async () => {
    const user = userEvent.setup();
    const { flows } = renderSection();
    await flow("Normal");

    // A flow's menu: Move down, by the keys.
    screen.getByRole("button", { name: "More actions for Trivial" }).focus();
    await user.keyboard("{Enter}");
    const moveDown = await screen.findByRole("menuitem", { name: "Move down" });
    moveDown.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(flowNames()).toEqual(["Normal", "Trivial", "Security", "UI"]));

    // A box is a button: Enter opens the stage, and Tab walks into it.
    const review = await box("Normal", /^Diff review:/);
    review.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("group", { name: "Diff review stage" })).toBeVisible();
    expect(review).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Add a stage to Normal" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(review).toHaveFocus());

    // Each action is a button in the tab order. One that can run again keeps
    // focus; one that has nowhere further to go hands focus to the stage's box.
    const design = await box("Security", /^Design review:/);
    design.focus();
    await user.keyboard(" ");
    const later = screen.getByRole("button", { name: "Move Design review later" });
    later.focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(sentStages(flows, "Security")?.slice(0, 2)).toEqual(["Build", "Design review"]),
    );
    expect(later).toHaveFocus();
    const earlier = screen.getByRole("button", { name: "Move Design review earlier" });
    earlier.focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(sentStages(flows, "Security")?.slice(0, 2)).toEqual(["Design review", "Build"]),
    );
    await waitFor(() => expect(earlier).toBeDisabled());
    await waitFor(() =>
      expect(
        within(screen.getByRole("group", { name: "Security" })).getByRole("button", {
          name: /^Design review:/,
        }),
      ).toHaveFocus(),
    );

    for (const name of [
      "Move Design review later",
      "Add a stage after Design review",
      "Add a stage beside Design review",
      "Remove Design review",
      "Close Design review",
    ]) {
      const button = screen.getByRole("button", { name });
      expect(button).toBeEnabled();
      expect(button.tabIndex).toBe(0);
    }
    screen.getByRole("button", { name: "Close Design review" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("group", { name: "Design review stage" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole("group", { name: "Security" })).getByRole("button", {
          name: /^Design review:/,
        }),
      ).toHaveFocus(),
    );
  });
});
