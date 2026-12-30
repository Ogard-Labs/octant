import { render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  CoordinatorChoices,
  NativeHarnessRoutingConfiguration,
  ProviderInstance,
  ProviderObservedState,
} from "@octant/contracts";
import type { ReviewFlowsView } from "@octant/contracts/review-flows";
import { buildModelPickerGroups } from "@octant/domain";
import { useAgentsModelSettingsReading } from "../providers/agentsModelSettings";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import CoordinatorModelRoutingDialog, {
  type CoordinatorModelRoutingDialogProps,
} from "./CoordinatorModelRoutingDialog";

const hostId = "00000000-0000-0000-0000-000000000001";
const now = "2026-11-15T12:00:00.000Z";
const endpoint = "10000000-0000-4000-8000-00000000000a";
const projectId = "20000000-0000-4000-8000-000000000001";
const models = ["scribe-1", "scribe-2", "scribe-3"];

const candidate = (modelId: string) => ({
  hostId: hostId as never,
  providerInstanceId: endpoint as never,
  modelId: modelId as never,
});
const configuration = (
  slots: Readonly<Record<string, ReadonlyArray<string>>>,
): NativeHarnessRoutingConfiguration => ({
  slots: Object.entries(slots).map(([id, ids]) => ({
    id: id as never,
    candidates: ids.map(candidate),
  })),
  jobSlots: [],
});
const hostSettings = (config: NativeHarnessRoutingConfiguration, version = 1) => ({
  configuration: config,
  version: version as never,
  updatedAt: now as never,
});
const role = (id: string, ids: ReadonlyArray<string>) => ({
  id: id as never,
  candidates: ids.map(candidate),
});

function groups() {
  const instance = {
    id: endpoint,
    displayName: "Scribe Local",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "http://127.0.0.1:11434/v1/",
      authentication: "none",
      protocol: "responses",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as unknown as ProviderInstance;
  const observed = {
    instanceId: endpoint,
    readiness: "ready",
    processState: "running",
    models: models.map((id) => ({
      id,
      displayName: id,
      reasoning: "unsupported",
      inputModalities: ["text"],
      options: [],
      source: "discovered",
      verification: "verified",
    })),
    capabilities: {
      streaming: "supported",
      resume: "unsupported",
      interruption: "supported",
      approvals: "unsupported",
      userQuestions: "unsupported",
      reasoning: "unsupported",
      usage: "supported",
      toolActivity: "supported",
      fileChanges: "unsupported",
      diffs: "unsupported",
      taskProgress: "unsupported",
      nativeChildAgents: "unsupported",
      harnessAutoReview: "unsupported",
      nativeAttachments: "unsupported",
      nativeWebResearch: "unsupported",
      appManagedTools: "supported",
      citations: "unsupported",
    },
    observedAt: now,
  } as unknown as ProviderObservedState;
  return buildModelPickerGroups({
    instances: [instance],
    observedByInstance: new Map([[endpoint as never, observed]]),
    mode: "chat",
  });
}

/** Normal is Settings' default; Security has the Scout check its build. */
const FLOWS = {
  kind: "review-flows",
  document: {
    flows: [
      { name: "Normal", default: true, steps: [[{ kind: "build", modelRole: "default" }]] },
      {
        name: "Security",
        steps: [
          [{ kind: "build", modelRole: "deep" }],
          [{ kind: "role-check", name: "Threat review", modelRole: "task" }],
        ],
      },
    ],
    otherChecks: [],
  },
  version: 1,
  canChange: true,
} as unknown as ReviewFlowsView;

const saved = () => vi.fn(async () => ({ status: "ok" as const }));

function renderDialog(
  input: {
    readonly host?: NativeHarnessRoutingConfiguration;
    readonly project?: NativeHarnessRoutingConfiguration;
    readonly flows?: ReviewFlowsView;
    readonly updateRouting?: ReturnType<typeof vi.fn>;
  } & Partial<CoordinatorModelRoutingDialogProps> = {},
) {
  const { host, project, flows, updateRouting, ...props } = input;
  const client = {
    routing: vi.fn(async () =>
      hostSettings(host ?? configuration({ default: ["scribe-1", "scribe-2"] })),
    ),
    updateRouting: updateRouting ?? vi.fn(),
    projectRoutingState: vi.fn(async () => ({
      override:
        project === undefined
          ? null
          : {
              projectId: projectId as never,
              configuration: project,
              version: 1 as never,
              updatedAt: now as never,
            },
      version: project === undefined ? 0 : 1,
    })),
  };
  const onSave = props.onSave ?? saved();
  const onClose = props.onClose ?? vi.fn();
  const onEditInSettings = props.onEditInSettings ?? vi.fn();
  render(
    <CoordinatorModelRoutingDialog
      choices={undefined}
      client={client as never}
      groups={groups()}
      hostId={hostId}
      projectId={projectId}
      projectReviewFlowsOff={false}
      reviewFlowsClient={{ read: async () => flows ?? FLOWS }}
      serverUrl="http://127.0.0.1:1"
      title="Backlog"
      windowCapability="cap"
      {...props}
      onClose={onClose}
      onEditInSettings={onEditInSettings}
      onSave={onSave}
    />,
  );
  return { client, onClose, onEditInSettings, onSave };
}

describe("a coordinator's Model routing dialog", () => {
  it("shows the role card: the worker roles and every role a flow's stage names, each with its list in force, its state and where it comes from", async () => {
    renderDialog({
      host: configuration({
        default: ["scribe-1", "scribe-2"],
        slow: ["scribe-2"],
        task: ["scribe-3"],
      }),
      project: configuration({ default: ["scribe-1"] }),
      readiness: new Map([[endpoint, "unauthenticated"]]),
    });

    const dialog = await screen.findByRole("dialog", { name: "Model routing" });
    expect(dialog).toHaveAccessibleDescription(
      "The models and review flows Backlog and its workers use.",
    );
    const builder = await within(dialog).findByRole("group", { name: "Builder" });
    // Builder, Quick edit, Hard problems, Reviewer, then Scout, which Security's check names.
    expect(
      within(dialog)
        .getAllByRole("group")
        .map((group) => group.getAttribute("aria-labelledby"))
        .filter((id) => id !== null),
    ).toEqual([
      "model-role-default",
      "model-role-quick",
      "model-role-deep",
      "model-role-slow",
      "model-role-task",
    ]);

    // The Project chose the Builder's list, so it is the one in force.
    expect(within(builder).getByText("scribe-1")).toBeVisible();
    expect(within(builder).queryByText("scribe-2")).toBeNull();
    expect(within(builder).getByText("Not signed in")).toBeVisible();
    expect(within(builder).queryByRole("button", { name: /Remove/ })).toBeNull();
    const reviewer = within(dialog).getByRole("group", { name: "Reviewer" });
    expect(builder).toHaveTextContent("From the Project");
    expect(reviewer).toHaveTextContent("From Settings");
    expect(within(reviewer).getByText("scribe-2")).toBeVisible();
    for (const name of ["Builder", "Quick edit", "Hard problems", "Reviewer", "Scout"]) {
      expect(
        within(dialog).getByRole("combobox", { name: `${name} for this coordinator` }),
      ).toHaveTextContent("Use the Project's");
    }
    expect(
      within(dialog).getByRole("combobox", { name: "Review flows for this coordinator" }),
    ).toHaveTextContent("Use the Project's");
    expect(
      within(dialog).getByRole("combobox", { name: "Default flow for this coordinator" }),
    ).toHaveTextContent("Settings' default (Normal)");
  });

  it("saves a coordinator's choice from the list in force, a change to it, and its return to the Project's", async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog();

    const choice = await screen.findByRole("combobox", { name: "Builder for this coordinator" });
    await chooseSelectFieldOption(user, choice, "Choose for this coordinator");
    expect(onSave).toHaveBeenLastCalledWith({
      modelRoles: [role("default", ["scribe-1", "scribe-2"])],
    });

    await user.click(
      await screen.findByRole("button", { name: "More actions for scribe-2 in Builder" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    expect(onSave).toHaveBeenLastCalledWith({ modelRoles: [role("default", ["scribe-1"])] });

    await user.click(await screen.findByRole("checkbox", { name: "Ask before using" }));
    expect(onSave).toHaveBeenLastCalledWith({
      modelRoles: [{ ...role("default", ["scribe-1"]), askBeforeUsing: true }],
    });

    await waitFor(() => expect(choice).toBeEnabled());
    await chooseSelectFieldOption(user, choice, "Use the Project's");
    expect(onSave).toHaveBeenLastCalledWith({});
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Builder" })).toHaveTextContent("From Settings"),
    );
    expect(onSave).toHaveBeenCalledTimes(4);
  });

  it("shows why a model Settings does not list is refused, under its role, and adds it in Settings too", async () => {
    const user = userEvent.setup();
    const updateRouting = vi.fn(async () => ({
      kind: "routing-settings" as const,
      settings: hostSettings(configuration({ default: ["scribe-1", "scribe-3"] }), 2),
    }));
    const { onSave } = renderDialog({
      host: configuration({ default: ["scribe-1"] }),
      choices: { modelRoles: [role("default", ["scribe-1"])] },
      updateRouting,
    });
    // What else in the window reads the roles, as a model picker does.
    const elsewhere = {
      routing: vi.fn(async () => hostSettings(configuration({ default: ["scribe-1"] }))),
    };
    renderHook(() => useAgentsModelSettingsReading(elsewhere));

    await user.click(await screen.findByRole("button", { name: "Add a fallback for Builder" }));
    await user.click(screen.getByRole("button", { name: "Builder, new fallback" }));
    await user.click(await screen.findByRole("option", { name: "Scribe 3" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(elsewhere.routing).toHaveBeenCalledOnce();
    const builder = screen.getByRole("group", { name: "Builder" });
    expect(
      within(builder).getByText(
        "scribe-3 is not in Settings for Builder. A coordinator can use only the models Settings lists.",
      ),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Add in Settings too" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(updateRouting).toHaveBeenCalledWith({
      configuration: configuration({ default: ["scribe-1", "scribe-3"] }),
      expectedVersion: 1,
    });
    expect(elsewhere.routing).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenCalledWith({
      modelRoles: [role("default", ["scribe-1", "scribe-3"])],
    });
  });

  it("holds a change while a kept model has left Settings, says so under that role, and makes it once Settings lists the model", async () => {
    const user = userEvent.setup();
    const updateRouting = vi.fn(async () => ({
      kind: "routing-settings" as const,
      settings: hostSettings(configuration({ default: ["scribe-1", "scribe-3"] }), 2),
    }));
    const choices: CoordinatorChoices = { modelRoles: [role("default", ["scribe-1", "scribe-3"])] };
    const { onSave } = renderDialog({
      host: configuration({ default: ["scribe-1"] }),
      choices,
      updateRouting,
    });

    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Review flows for this coordinator" }),
      "Off",
    );
    expect(onSave).not.toHaveBeenCalled();
    const notice = screen.getByRole("group", { name: "Add scribe-3 in Settings" });
    expect(notice).toHaveTextContent(
      "scribe-3 is not in Settings for Builder. A coordinator can use only the models Settings lists.",
    );
    expect(notice.parentElement).toContainElement(screen.getByRole("group", { name: "Builder" }));

    await user.click(within(notice).getByRole("button", { name: "Add in Settings too" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...choices, reviewFlows: "off" }));
    expect(updateRouting).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Add scribe-3 in Settings" })).toBeNull(),
    );
  });

  it("turns review flows off and names a default flow, and uses Settings' default where the named flow is gone and says so", async () => {
    const user = userEvent.setup();
    const { onSave } = renderDialog({ choices: { defaultFlow: "Release" as never } });

    const defaultFlow = await screen.findByRole("combobox", {
      name: "Default flow for this coordinator",
    });
    expect(defaultFlow).toHaveTextContent("Release");
    expect(defaultFlow).toHaveAccessibleDescription(
      "No flow is named “Release” any more, so Settings' default (Normal) is used.",
    );

    await chooseSelectFieldOption(user, defaultFlow, "Security");
    expect(onSave).toHaveBeenLastCalledWith({ defaultFlow: "Security" });
    await waitFor(() => expect(defaultFlow).toHaveTextContent("Security"));
    expect(screen.queryByText(/No flow is named/)).toBeNull();

    await waitFor(() => expect(defaultFlow).toBeEnabled());
    await chooseSelectFieldOption(user, defaultFlow, "Settings' default (Normal)");
    expect(onSave).toHaveBeenLastCalledWith({});

    const reviewFlows = screen.getByRole("combobox", { name: "Review flows for this coordinator" });
    await waitFor(() => expect(reviewFlows).toBeEnabled());
    await chooseSelectFieldOption(user, reviewFlows, "Off");
    expect(onSave).toHaveBeenLastCalledWith({ reviewFlows: "off" });
    await waitFor(() => expect(reviewFlows).toHaveTextContent("Off"));
  });

  it("says the Project has review flows off while the coordinator uses the Project's", async () => {
    renderDialog({ projectReviewFlowsOff: true });
    expect(
      await screen.findByRole("combobox", { name: "Review flows for this coordinator" }),
    ).toHaveAccessibleDescription("This Project has review flows off.");
  });

  it.each([
    [
      "project-conversation",
      "The Project conversation uses the Project's models and review flows. They are changed in Settings.",
    ],
    [
      "designated-planner",
      "The thread that surveys the board uses the Project's models and review flows. They are changed in Settings.",
    ],
  ] as const)(
    "only shows what is in force and where it comes from on a thread that keeps none (%s)",
    async (keepsNone, sentence) => {
      const user = userEvent.setup();
      const { onSave } = renderDialog({
        project: configuration({ default: ["scribe-1"] }),
        keepsNone,
      });

      const dialog = await screen.findByRole("dialog", { name: "Model routing" });
      expect(dialog).toHaveAccessibleDescription(sentence);
      const builder = await within(dialog).findByRole("group", { name: "Builder" });
      expect(within(builder).getByText("scribe-1")).toBeVisible();
      expect(builder).toHaveTextContent("From the Project");
      expect(within(dialog).getByRole("group", { name: "Reviewer" })).toHaveTextContent(
        "From Settings",
      );
      // Nothing offers a choice of its own here, and nothing is held.
      expect(within(dialog).queryByRole("combobox")).toBeNull();
      expect(within(dialog).queryByRole("button", { name: /Remove|Add a fallback/ })).toBeNull();
      expect(within(dialog).getByRole("group", { name: "Review flows" })).toHaveTextContent(
        /On.*From the Project/,
      );
      expect(within(dialog).getByRole("group", { name: "Default flow" })).toHaveTextContent(
        "From Settings",
      );
      // A role that follows another list says it in words; it holds no form.
      expect(within(builder).queryByRole("checkbox")).toBeNull();

      await user.click(within(dialog).getByRole("button", { name: "Done" }));
      expect(onSave).not.toHaveBeenCalled();
    },
  );

  it("says what runs, and what to do, while no Builder and no review flows are set up", async () => {
    renderDialog({
      host: configuration({}),
      flows: { ...FLOWS, document: { ...FLOWS.document, flows: [] } },
      keepsNone: "project-conversation",
    });
    const dialog = await screen.findByRole("dialog", { name: "Model routing" });
    expect(
      await within(dialog).findByText(/workers run on the same model as this conversation/),
    ).toBeVisible();
    const flows = within(dialog).getByRole("group", { name: "Review flows" });
    expect(flows).toHaveTextContent(/before it is done\..*None made yet.*made in Settings/);
    expect(flows).not.toHaveTextContent("On");
  });

  it("shows the host's reason for a refused change and reads the roles again", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => ({
      status: "refused" as const,
      message: "This thread changed since it was read. Reload it and try again.",
    }));
    const { client } = renderDialog({ onSave });

    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Builder for this coordinator" }),
      "Choose for this coordinator",
    );

    expect(
      await screen.findByText("This thread changed since it was read. Reload it and try again."),
    ).toBeVisible();
    await waitFor(() => expect(client.routing).toHaveBeenCalledTimes(2));
    expect(
      screen.getByRole("combobox", { name: "Builder for this coordinator" }),
    ).toHaveTextContent("Use the Project's");
  });

  it("takes the record's choices when another window changes them", async () => {
    const props = {
      client: {
        routing: async () => hostSettings(configuration({ default: ["scribe-1", "scribe-2"] })),
        updateRouting: vi.fn(),
        projectRoutingState: async () => ({ override: null, version: 0 }),
      } as never,
      groups: groups(),
      hostId,
      onClose: vi.fn(),
      onEditInSettings: vi.fn(),
      onSave: saved(),
      projectId,
      projectReviewFlowsOff: false,
      reviewFlowsClient: { read: async () => FLOWS },
      serverUrl: "http://127.0.0.1:1",
      title: "Backlog",
      windowCapability: "cap",
    };
    const { rerender } = render(<CoordinatorModelRoutingDialog {...props} choices={undefined} />);
    expect(
      await screen.findByRole("combobox", { name: "Builder for this coordinator" }),
    ).toHaveTextContent("Use the Project's");

    rerender(
      <CoordinatorModelRoutingDialog
        {...props}
        choices={{ modelRoles: [role("default", ["scribe-2"])], reviewFlows: "off" }}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Builder for this coordinator" }),
      ).toHaveTextContent("Choose for this coordinator"),
    );
    expect(screen.getByRole("button", { name: "Remove scribe-2 from Builder" })).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Review flows for this coordinator" }),
    ).toHaveTextContent("Off");
  });

  it("works by keyboard: a role's choice, a model's order, Escape and Edit in Settings", async () => {
    const user = userEvent.setup();
    const { onClose, onEditInSettings, onSave } = renderDialog();

    const choice = await screen.findByRole("combobox", { name: "Builder for this coordinator" });
    choice.focus();
    await user.keyboard("{Enter}");
    const option = await screen.findByRole("option", { name: "Choose for this coordinator" });
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(option).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        modelRoles: [role("default", ["scribe-1", "scribe-2"])],
      }),
    );

    const more = await screen.findByRole("button", {
      name: "More actions for scribe-1 in Builder",
    });
    await waitFor(() => expect(more).toBeEnabled());
    more.focus();
    await user.keyboard("{Enter}");
    const moveDown = await screen.findByRole("menuitem", { name: "Move down" });
    // The first model cannot move up, so the menu opens on what it can do.
    expect(screen.getByRole("menuitem", { name: "Move up" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await waitFor(() => expect(moveDown).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith({
        modelRoles: [role("default", ["scribe-2", "scribe-1"])],
      }),
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());

    // Settings opens in the dialog's place, so the roles are read again on the way back.
    screen.getByRole("button", { name: "Edit in Settings" }).focus();
    await user.keyboard("{Enter}");
    expect(onEditInSettings).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
