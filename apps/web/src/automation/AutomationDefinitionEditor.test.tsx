import {
  decodeAgentProfile,
  decodeAutomationThreadDefinition,
  decodeProjectSummary,
  type AutomationThreadDefinitionDraft,
} from "@octant/contracts";
import { decodeBindingRevisionId, decodeProjectId } from "@octant/contracts/projects";
import type { ServerFolderProject } from "../projects/serverProjectEntries";
import { buildAutomationEditorCatalog } from "@octant/domain/automation-editor-catalog";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { utcInstantFromLocalInput } from "@octant/domain/local-date-time";
import { automationDraftKey, dropAutomationDraft } from "./automationEditorDraft";
import { AutomationDefinitionEditor } from "./AutomationDefinitionEditor";
import type { AutomationEditorCatalog } from "@octant/domain/automation-center-model";
import {
  AUTOMATION_UI_TEST_IDS,
  AUTOMATION_UI_TEST_NOW,
  automationFolderlessDraftFixture,
  automationCheckoutDraftFixture,
  automationFolderDraftFixture,
  automationDefinitionFixture,
} from "@octant/domain/automation-fixtures";

const folderDraft = automationFolderDraftFixture();
const checkoutDraft = automationCheckoutDraftFixture();
const folderlessDraft = automationFolderlessDraftFixture();

function authorityOf(draft: AutomationThreadDefinitionDraft) {
  return {
    ...draft.authorityProfile,
    profileId: String(draft.executionProfile.profileId) as never,
  };
}

function catalog(overrides: Partial<AutomationEditorCatalog> = {}): AutomationEditorCatalog {
  return {
    hosts: [{ hostId: "local", label: "This Mac" }],
    projects: [
      {
        projectId: folderDraft.projectId,
        name: "Docs Project",
        mode: "work",
        projectVersion: folderDraft.projectVersion,
        binding: folderDraft.binding,
      },
      {
        projectId: checkoutDraft.projectId,
        name: "Repo Project",
        mode: "code",
        projectVersion: checkoutDraft.projectVersion,
        binding: checkoutDraft.binding,
      },
      {
        projectId: folderlessDraft.projectId,
        name: "Briefings",
        mode: "chat",
        projectVersion: folderlessDraft.projectVersion,
        binding: folderlessDraft.binding,
      },
    ],
    executionProfiles: [
      { label: "Work default", receipt: folderDraft.executionProfile },
      { label: "Code default", receipt: checkoutDraft.executionProfile },
      { label: "Chat default", receipt: folderlessDraft.executionProfile },
    ],
    // One profile gives a run both receipts, as the real catalog builds them.
    authorityProfiles: [folderDraft, checkoutDraft, folderlessDraft].map((draft) => ({
      label: `Ask first ${draft.mode}`,
      receipt: authorityOf(draft),
    })),
    models: [folderDraft, checkoutDraft, folderlessDraft].map((draft) => ({
      mode: draft.mode,
      onServer: false,
      providerInstanceId: String(draft.executionProfile.providerInstanceId),
      modelId: String(draft.executionProfile.modelId),
      label: `${draft.mode} model`,
    })),
    actorId: AUTOMATION_UI_TEST_IDS.actor,
    ...overrides,
  };
}

function ordinaryWorkCatalog(): AutomationEditorCatalog {
  return buildAutomationEditorCatalog({
    hostId: "local",
    hostLabel: "This Mac",
    actorId: AUTOMATION_UI_TEST_IDS.actor,
    projects: [
      decodeProjectSummary({
        id: folderDraft.projectId,
        name: "Docs Project",
        type: "work",
        lifecycle: "active",
        pinned: false,
        rank: "0/1",
        version: 1,
        createdAt: AUTOMATION_UI_TEST_NOW,
        updatedAt: AUTOMATION_UI_TEST_NOW,
        binding: { canonicalRoot: "/tmp/docs" },
        bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
      }),
    ],
    profiles: [
      decodeAgentProfile({
        id: AUTOMATION_UI_TEST_IDS.executionProfile,
        displayName: "Work default",
        approvedSkillIds: [],
        toolConstraints: [],
        modelConstraints: ["approved-model"],
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        compatibleModes: ["work", "code"],
        version: 1,
        createdAt: AUTOMATION_UI_TEST_NOW,
        updatedAt: AUTOMATION_UI_TEST_NOW,
      }),
    ],
    providerChoicesByMode: {
      work: [
        { providerInstanceId: AUTOMATION_UI_TEST_IDS.providerInstance, modelId: "approved-model" },
      ],
      code: [],
    },
  });
}

const SERVER_WORK_PROJECT: ServerFolderProject = {
  projectId: decodeProjectId("5e7e0000-0000-4000-8000-0000000000a1"),
  name: "Build box",
  location: "devbox:/srv/app",
  folder: "/srv/app",
  bindingRevisionId: decodeBindingRevisionId("5e7e0000-0000-4000-8000-0000000000a2"),
};

/**
 * The real catalog as a window builds it, with the server Projects it read:
 * the host's own person reads the server catalog, and a restricted device's
 * read is refused, so it passes empty lists.
 */
function catalogWithServerProjects(
  work: ReadonlyArray<ServerFolderProject>,
): AutomationEditorCatalog {
  const ordinary = ordinaryWorkCatalog();
  const built = buildAutomationEditorCatalog({
    hostId: "local",
    hostLabel: "This Mac",
    actorId: AUTOMATION_UI_TEST_IDS.actor,
    projects: [],
    profiles: [
      decodeAgentProfile({
        id: AUTOMATION_UI_TEST_IDS.executionProfile,
        displayName: "Work default",
        approvedSkillIds: [],
        toolConstraints: [],
        modelConstraints: [],
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        compatibleModes: ["work", "code"],
        version: 1,
        createdAt: AUTOMATION_UI_TEST_NOW,
        updatedAt: AUTOMATION_UI_TEST_NOW,
      }),
    ],
    providerChoicesByMode: {
      work: [
        { providerInstanceId: "aa000000-0000-4000-8000-0000000000b1", modelId: "local-only-model" },
      ],
      code: [],
    },
    serverProjects: { code: [], work },
    serverProviderChoicesByMode: {
      work: [
        { providerInstanceId: "aa000000-0000-4000-8000-0000000000b2", modelId: "harness-model" },
      ],
      code: [],
    },
  });
  return { ...built, projects: [...ordinary.projects, ...built.projects] };
}

async function chooseLabeledOption(label: string, optionName: string): Promise<void> {
  await userEvent.click(screen.getByLabelText(label));
  await userEvent.click(await screen.findByRole("option", { name: optionName }));
}

function editorProps(overrides: Record<string, unknown> = {}) {
  return {
    catalog: catalog(),
    onCancel: vi.fn(),
    onSubmit: vi.fn(async (_draft: AutomationThreadDefinitionDraft) => undefined),
    now: () => AUTOMATION_UI_TEST_NOW,
    generateId: () => AUTOMATION_UI_TEST_IDS.deliveryTargetRevision,
    ...overrides,
  };
}

let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
let consoleWarnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // A form left open keeps its text, also between tests.
  for (const initial of [undefined, automationDefinitionFixture()])
    dropAutomationDraft(automationDraftKey(initial));
  consoleErrorSpy = vi.spyOn(console, "error");
  consoleWarnSpy = vi.spyOn(console, "warn");
});

afterEach(() => {
  expect(consoleErrorSpy).not.toHaveBeenCalled();
  expect(consoleWarnSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("AutomationDefinitionEditor creation", () => {
  it("creates a contract-valid draft from exact host, mode, Project, profiles, and trigger", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);

    expect(screen.getByLabelText("Name")).toHaveFocus();
    await userEvent.type(screen.getByLabelText("Name"), "Weekly summary");
    await userEvent.type(
      screen.getByLabelText("Task for each run"),
      "Summarize the Project's open work.",
    );
    // The destination environment, named the way every other surface names it.
    expect(screen.getByLabelText("Environment")).toHaveTextContent("This Mac");
    await chooseLabeledOption("Project", "Docs Project");
    // Asked in the words a new thread uses; the profile stays behind them.
    expect(screen.getByLabelText("Model")).toHaveTextContent("work model");
    expect(screen.getByLabelText("Access")).toHaveTextContent("Ask first");
    expect(screen.queryByText(/profile/i)).not.toBeInTheDocument();

    await chooseLabeledOption("Starts", "Run once");
    fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2026-09-01T09:00" } });

    expect(screen.queryByLabelText("Delivery")).toBeNull();
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));

    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    const draft = (props.onSubmit as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as AutomationThreadDefinitionDraft;
    expect(draft.displayName).toBe("Weekly summary");
    expect(draft.hostId).toBe("local");
    expect(draft.mode).toBe("work");
    expect(draft.projectId).toBe(folderDraft.projectId);
    expect(draft.binding).toEqual(folderDraft.binding);
    expect(draft.executionProfile).toEqual(folderDraft.executionProfile);
    expect(draft.authorityProfile).toEqual(authorityOf(folderDraft));
    expect(draft.trigger).toEqual({
      kind: "once",
      scheduledAt: utcInstantFromLocalInput("2026-09-01T09:00"),
    });
    expect(draft.deliveryTarget.confirmed).toBe(true);
    expect(draft.deliveryTarget.revision).toBe(1);
    expect(draft.targetPolicy).toBe("new-thread");
    // Asking first is saved explicitly; the Project's mode is opted into.
    expect(draft.runLevel).toBe("ask-first");
    expect(draft.projectLevel).toBeUndefined();
  });

  it("creates a Work routine from the real catalog with one ordinary profile", async () => {
    const props = editorProps({ catalog: ordinaryWorkCatalog() });
    render(<AutomationDefinitionEditor {...props} />);
    await userEvent.type(screen.getByLabelText("Name"), "Weekly summary");
    await userEvent.type(screen.getByLabelText("Task for each run"), "Summarize open work.");
    await chooseLabeledOption("Project", "Docs Project");
    await chooseLabeledOption("Starts", "Run once");
    fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2026-09-01T09:00" } });
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    const draft = await savedDraft(props);
    expect(draft.authorityProfile.effective).toMatchObject({
      filesystem: true,
      shell: true,
      git: true,
      executionPolicy: "approval-gated",
    });
    expect(draft.runLevel).toBe("ask-first");
  });

  async function fillWorkRoutine(): Promise<void> {
    await userEvent.type(screen.getByLabelText("Name"), "Weekly summary");
    await userEvent.type(screen.getByLabelText("Task for each run"), "Summarize open work.");
    await chooseLabeledOption("Project", "Docs Project");
    await chooseLabeledOption("Starts", "Run once");
    fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2026-09-01T09:00" } });
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
  }

  async function savedDraft(props: ReturnType<typeof editorProps>) {
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    return (props.onSubmit as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as AutomationThreadDefinitionDraft;
  }

  it("previews a bounded Work file trigger and submits the chosen folder separately from readiness", async () => {
    const submit = vi.fn(async (_draft: AutomationThreadDefinitionDraft) => undefined);
    render(<AutomationDefinitionEditor {...editorProps({ onSubmit: submit })} />);
    await fillWorkRoutine();
    await chooseLabeledOption("Starts", "When files arrive or change");
    fireEvent.change(screen.getByLabelText("Input folder in this Project"), {
      target: { value: "Inbox" },
    });
    fireEvent.change(screen.getByLabelText("File suffixes"), { target: { value: "PDF, .txt" } });
    fireEvent.change(screen.getByLabelText("Excluded folders"), {
      target: { value: "output, processed" },
    });
    expect(screen.getByLabelText("Stop after this many runs")).toHaveValue(8);
    expect(screen.getByRole("region", { name: "File arrival preview" })).toHaveTextContent(
      "The first check only notes what is there and starts nothing.",
    );
    expect(screen.getByRole("region", { name: "File arrival preview" })).toHaveTextContent(
      "It stops after 8 runs until you review it and turn it on again",
    );
    expect(screen.getByRole("region", { name: "File arrival preview" })).toHaveTextContent(
      "wait for your review, because Octant cannot tell which program wrote them",
    );
    expect(screen.getByRole("region", { name: "File arrival preview" })).toHaveTextContent(
      "Nothing starts while the folder is too large or cannot be read, and a replaced folder waits for you.",
    );
    // Copies in a checkout belong to a Project that has one.
    expect(screen.queryByText(/its own copies of the files in its checkout/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      mode: "work",
      targetPolicy: "new-thread",
      trigger: {
        kind: "file-arrival",
        directory: "Inbox",
        includeExtensions: ["pdf", "txt"],
        excludeDirectories: ["output", "processed"],
        settleSeconds: 5,
        automaticStartLimit: 8,
      },
    });
  });

  it("keeps file choices and the task on unsafe-path or host preparation refusal", async () => {
    const submit = vi.fn(
      async (_draft: AutomationThreadDefinitionDraft) =>
        "The input folder was not available. Choose an existing Project folder.",
    );
    render(<AutomationDefinitionEditor {...editorProps({ onSubmit: submit })} />);
    await fillWorkRoutine();
    await chooseLabeledOption("Starts", "When files arrive or change");
    fireEvent.change(screen.getByLabelText("Input folder in this Project"), {
      target: { value: "../outside" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Input folder in this Project")).toHaveValue("../outside");
    fireEvent.change(screen.getByLabelText("Input folder in this Project"), {
      target: { value: "Inbox" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));
    await screen.findByText(
      "The input folder was not available. Choose an existing Project folder.",
    );
    expect(screen.getByLabelText("Input folder in this Project")).toHaveValue("Inbox");
    expect(screen.getByLabelText("Task for each run")).toHaveValue("Summarize open work.");
    expect(screen.getByLabelText("Stop after this many runs")).toHaveValue(8);
  });

  it("saves the selected contributed event source and filters beside the person's fixed task", async () => {
    const props = editorProps({
      catalog: catalog({
        eventSources: [
          {
            integrationId: "selected-connection",
            sourceId: "completed-ci",
            label: "Connected completed CI",
            fields: [{ id: "repository", label: "Repository", required: true }],
          },
        ],
      }),
    });
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();
    await chooseLabeledOption("Starts", "When an integration event arrives");
    await chooseLabeledOption("Event source", "Connected completed CI");
    fireEvent.change(screen.getByLabelText("Repository"), { target: { value: "example/project" } });
    fireEvent.change(screen.getByLabelText("Check every (minutes)"), { target: { value: "5" } });
    const draft = await savedDraft(props);
    expect(draft.trigger).toEqual({
      kind: "integration-event",
      integrationId: "selected-connection",
      sourceId: "completed-ci",
      sourceLabel: "Connected completed CI",
      filters: { repository: "example/project" },
      pollMinutes: 5,
      automaticStartLimit: 8,
    });
    expect(draft.taskPrompt).toBe("Summarize open work.");
    expect(draft.runLevel).toBe("ask-first");
  });

  it("starts an opened-item routine with no limit on automatic runs and saves one the person types", async () => {
    const props = editorProps({
      catalog: catalog({
        eventSources: [
          {
            integrationId: "repo-connector",
            sourceId: "repository.opened",
            label: "GitHub newly opened issues and pull requests",
            readsBack: true,
            fields: [{ id: "repository", label: "Repository name", required: true }],
          },
        ],
      }),
    });
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();
    await chooseLabeledOption("Starts", "When an integration event arrives");
    await chooseLabeledOption("Event source", "GitHub newly opened issues and pull requests");
    fireEvent.change(screen.getByLabelText("Repository name"), { target: { value: "project" } });
    expect(screen.getByLabelText("Stop after this many runs")).toHaveValue(null);
    expect(screen.getByLabelText("Hold for review after this many events")).toHaveValue(null);
    fireEvent.change(screen.getByLabelText("Stop after this many runs"), {
      target: { value: "50" },
    });
    const draft = await savedDraft(props);
    expect(draft.trigger).toEqual({
      kind: "integration-event",
      integrationId: "repo-connector",
      sourceId: "repository.opened",
      sourceLabel: "GitHub newly opened issues and pull requests",
      filters: { repository: "project" },
      pollMinutes: 1,
      automaticStartLimit: 50,
    });
  });

  const webhookCatalog = () =>
    catalog({
      eventSources: [
        {
          integrationId: "octant.webhooks",
          sourceId: "endpoint",
          label: "Webhook",
          fields: [
            { id: "endpoint", label: "Endpoint", required: true },
            ...Array.from({ length: 16 }, (_, index) => ({
              id: `when-${index + 1}`,
              label: `Condition ${index + 1}`,
              required: false,
            })),
          ],
        },
      ],
    });

  it("saves a webhook routine's conditions, filled in as rows, as the text the host reads", async () => {
    const props = editorProps({ catalog: webhookCatalog() });
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();
    await chooseLabeledOption("Starts", "When an integration event arrives");
    await chooseLabeledOption("Event source", "Webhook");
    // The source reads what the computer took in, so it never has a gap to decide about.
    expect(screen.queryByLabelText("Missed runs")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Endpoint"), { target: { value: "endpoint-id" } });
    const conditions = [
      ["body.action", "opened"],
      ["headers.x-github-event", "pull_request"],
    ] as const;
    for (const [index, [field, value]] of conditions.entries()) {
      await userEvent.click(screen.getByRole("button", { name: "Add condition" }));
      const name = `Condition ${index + 1}`;
      fireEvent.change(screen.getByLabelText(`${name} field`), { target: { value: field } });
      fireEvent.change(screen.getByLabelText(`${name} value`), { target: { value } });
    }
    const draft = await savedDraft(props);
    expect(draft.trigger).toMatchObject({
      filters: {
        endpoint: "endpoint-id",
        "when-1": "body.action is opened",
        "when-2": "headers.x-github-event is pull_request",
      },
    });
  });

  it("stops Save at a condition that is not finished, and says so there alone", async () => {
    const props = editorProps({ catalog: webhookCatalog() });
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();
    await chooseLabeledOption("Starts", "When an integration event arrives");
    await chooseLabeledOption("Event source", "Webhook");
    fireEvent.change(screen.getByLabelText("Endpoint"), { target: { value: "endpoint-id" } });
    await userEvent.click(screen.getByRole("button", { name: "Add condition" }));
    await userEvent.type(screen.getByLabelText("Condition 1 field"), "body.action");
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));
    expect(screen.getByLabelText("Condition 1 value")).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^Enter a value, or choose “is present”\.$/,
    );
    expect(props.onSubmit).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText("Condition 1 value"), "opened");
    expect((await savedDraft(props)).trigger).toMatchObject({
      filters: { "when-1": "body.action is opened" },
    });
  });

  it("leaves a condition that is too long to its own line, beside what else is missing", async () => {
    const props = editorProps({ catalog: webhookCatalog() });
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();
    await chooseLabeledOption("Starts", "When an integration event arrives");
    await chooseLabeledOption("Event source", "Webhook");
    fireEvent.change(screen.getByLabelText("Endpoint"), { target: { value: "endpoint-id" } });
    await userEvent.click(screen.getByRole("button", { name: "Add condition" }));
    fireEvent.change(screen.getByLabelText("Condition 1 field"), {
      target: { value: "body.repository.full_name" },
    });
    fireEvent.change(screen.getByLabelText("Condition 1 value"), {
      target: { value: "acme/some-repository, ".repeat(11) },
    });
    const save = screen.getByRole("button", { name: "Save automation" });
    await userEvent.click(save);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^This condition is too long\. Keep it to 256 characters\.$/,
    );
    expect(props.onSubmit).not.toHaveBeenCalled();
    // The rest of the source is still judged.
    const source = /Choose a connected event source/;
    expect(screen.queryByText(source)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Check every (minutes)"), { target: { value: "90" } });
    await userEvent.click(save);
    expect(screen.getByText(source)).toBeInTheDocument();
  });

  it("shows every numbered field of a source other than the Webhook source at once", async () => {
    const props = editorProps({
      catalog: catalog({
        eventSources: [
          {
            integrationId: "selected-connection",
            sourceId: "labels",
            label: "Labelled issues",
            fields: [
              { id: "label-1", label: "First label", required: false },
              { id: "label-2", label: "Second label", required: false },
            ],
          },
        ],
      }),
    });
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();
    await chooseLabeledOption("Starts", "When an integration event arrives");
    await chooseLabeledOption("Event source", "Labelled issues");
    expect(screen.getByLabelText("Missed runs")).toHaveAccessibleDescription(
      "Decides what happens to events that came while Octant was closed.",
    );
    expect(screen.getByLabelText("First label")).toBeVisible();
    expect(screen.getByLabelText("Second label")).toBeVisible();
  });

  it("says what a run can work with for each kind of thread", async () => {
    render(<AutomationDefinitionEditor {...editorProps()} />);
    await userEvent.click(screen.getByRole("button", { name: "General threads" }));
    expect(screen.getByText(/the Project's code, in a separate worktree/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Folder threads" }));
    expect(screen.getByText(/the files in the Project's folder/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Text conversations" }));
    expect(screen.getByText(/only writes an answer/)).toBeVisible();
  });

  it("offers file arrivals for Code and refuses them for Chat", async () => {
    render(<AutomationDefinitionEditor {...editorProps()} />);
    await userEvent.click(screen.getByRole("button", { name: "General threads" }));
    await userEvent.click(screen.getByLabelText("Starts"));
    expect(
      await screen.findByRole("option", { name: "When files arrive or change" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Text conversations" }));
    await userEvent.click(screen.getByLabelText("Starts"));
    expect(
      screen.queryByRole("option", { name: "When files arrive or change" }),
    ).not.toBeInTheDocument();
  });

  it("lists the person's server Projects, binds the one chosen, and offers no file trigger there", async () => {
    const props = editorProps({ catalog: catalogWithServerProjects([SERVER_WORK_PROJECT]) });
    render(<AutomationDefinitionEditor {...props} />);
    await userEvent.type(screen.getByLabelText("Name"), "Nightly build check");
    await userEvent.type(screen.getByLabelText("Task for each run"), "Check last night's build.");
    await chooseLabeledOption("Project", "Build box — devbox:/srv/app");
    expect(
      screen.getByText(
        "A file automation watches a folder on this computer, so a Project on a server offers no file trigger.",
      ),
    ).toBeVisible();
    await userEvent.click(screen.getByLabelText("Starts"));
    expect(
      screen.queryByRole("option", { name: "When files arrive or change" }),
    ).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("option", { name: "Run once" }));
    fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2026-09-01T09:00" } });
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    const draft = await savedDraft(props);
    expect(String(draft.projectId)).toBe(String(SERVER_WORK_PROJECT.projectId));
    expect(draft.binding).toMatchObject({
      kind: "work",
      projectVersion: 1,
      bindingRevisionId: SERVER_WORK_PROJECT.bindingRevisionId,
    });
    // A server Project's turn runs on the Octant Harness alone.
    expect(draft.executionProfile).toMatchObject({
      providerInstanceId: "aa000000-0000-4000-8000-0000000000b2",
      modelId: "harness-model",
    });
  });

  it("lists no server Project when the window could not read the server catalog", async () => {
    render(
      <AutomationDefinitionEditor {...editorProps({ catalog: catalogWithServerProjects([]) })} />,
    );
    await userEvent.click(screen.getByLabelText("Project"));
    expect(await screen.findByRole("option", { name: "Docs Project" })).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Build box — devbox:/srv/app" }),
    ).not.toBeInTheDocument();
  });

  it("opts into quiet results per automation and restores the choice when editing", async () => {
    const props = editorProps();
    const first = render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();
    const quiet = screen.getByRole("checkbox", { name: /Stay quiet/ });
    expect(quiet).not.toBeChecked();
    expect(quiet).toHaveAccessibleDescription(/no files changed and no requests are open/);
    await userEvent.click(quiet);
    const draft = await savedDraft(props);
    expect(draft.quietWhenNothingToDo).toBe(true);
    first.unmount();

    const edit = editorProps({
      initial: decodeAutomationThreadDefinition({ ...automationDefinitionFixture(), ...draft }),
    });
    render(<AutomationDefinitionEditor {...edit} />);
    const restored = screen.getByRole("checkbox", { name: /Stay quiet/ });
    expect(restored).toBeChecked();
    await userEvent.click(restored);
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(edit.onSubmit).toHaveBeenCalledOnce();
    expect(edit.onSubmit.mock.calls[0]?.[0].quietWhenNothingToDo).toBeUndefined();
  });

  it("records the person's choice to run at the Project's mode, Full access included", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();

    await chooseLabeledOption("Access", "The Project's access");

    const draft = await savedDraft(props);
    expect(draft.projectLevel).toBe("opted-in");
    expect(draft.runLevel).toBeUndefined();
  });

  it("records a level picked on the routine itself, apart from the Project's", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();

    await chooseLabeledOption("Access", "Accept edits");

    const draft = await savedDraft(props);
    expect(draft.runLevel).toBe("auto-accept-edits");
    expect(draft.projectLevel).toBeUndefined();
  });

  it("builds a Chat routine with Chat's authority and no level to pick", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);

    await userEvent.click(screen.getByRole("button", { name: "Text conversations" }));
    expect(screen.queryByLabelText("Access")).toBeNull();
    expect(screen.queryByLabelText(/Stay quiet/)).toBeNull();
    expect(screen.getByText(/It has no files, commands or Git/)).toBeVisible();
    // A Chat routine may also continue in a text thread of its Project.
    expect(screen.getByLabelText("Each run")).toHaveTextContent("Starts a new thread");
    await userEvent.type(screen.getByLabelText("Name"), "Morning briefing");
    await userEvent.type(screen.getByLabelText("Task for each run"), "Brief me on the day.");
    await chooseLabeledOption("Project", "Briefings");
    expect(screen.getByLabelText("Model")).toHaveTextContent("chat model");
    await chooseLabeledOption("Starts", "Run once");
    fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2026-09-01T09:00" } });
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));

    const draft = await savedDraft(props);
    expect(draft.mode).toBe("chat");
    expect(draft.binding.kind).toBe("chat");
    expect(draft.authorityProfile.effective).toMatchObject({
      filesystem: false,
      shell: false,
      git: false,
    });
    expect(draft.projectLevel).toBeUndefined();
    expect(draft.runLevel).toBeUndefined();
  });

  it("offers merging its pull requests only to a Code routine, and records the choice", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);

    await userEvent.type(screen.getByLabelText("Name"), "Nightly fix");
    await userEvent.type(screen.getByLabelText("Task for each run"), "Fix the flaky test.");
    await chooseLabeledOption("Project", "Docs Project");
    expect(screen.queryByLabelText("Merge the pull requests it opens")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "General threads" }));
    await chooseLabeledOption("Project", "Repo Project");
    await chooseLabeledOption("Starts", "Run once");
    fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2026-09-01T09:00" } });
    const optIn = screen.getByLabelText("Merge the pull requests it opens");
    expect(optIn).toHaveAccessibleDescription(/required checks passing/);
    await userEvent.click(optIn);
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));

    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    const draft = (props.onSubmit as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as AutomationThreadDefinitionDraft;
    expect(draft.agentMerge).toBe("allowed");
    expect(draft.runLevel).toBe("ask-first");
  });

  it("builds a weekly-local trigger with weekdays, wall time, and IANA timezone", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);

    await userEvent.type(screen.getByLabelText("Name"), "Weekly summary");
    await userEvent.type(screen.getByLabelText("Task for each run"), "Summarize open work.");
    await chooseLabeledOption("Project", "Docs Project");
    await chooseLabeledOption("Starts", "Weekly on chosen days");
    await userEvent.click(screen.getByRole("checkbox", { name: "Mon" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Wed" }));
    fireEvent.change(screen.getByLabelText("Time of day"), { target: { value: "09:30" } });
    fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "Europe/Oslo" } });
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));

    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    const draft = (props.onSubmit as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as AutomationThreadDefinitionDraft;
    expect(draft.trigger).toEqual({
      kind: "weekly-local",
      weekdays: [1, 3],
      localTime: "09:30",
      timeZone: "Europe/Oslo",
    });
  });

  it("refuses a repeat interval of zero minutes and saves one of a minute", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);

    await userEvent.type(screen.getByLabelText("Name"), "Heartbeat");
    await userEvent.type(screen.getByLabelText("Task for each run"), "Check the build.");
    await chooseLabeledOption("Project", "Docs Project");
    await chooseLabeledOption("Starts", "Repeat on an interval");
    fireEvent.change(screen.getByLabelText("Starts at"), { target: { value: "2026-09-01T09:00" } });
    const interval = screen.getByLabelText("Repeat every (minutes)");
    expect(interval).toHaveAttribute("min", "1");
    fireEvent.change(interval, { target: { value: "0" } });
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));

    expect(interval).toBeInvalid();
    expect(interval).toHaveFocus();
    expect(interval).toHaveAccessibleDescription(/Repeat intervals run from 1 minute to 30 days\./);
    expect(screen.getByText("Fill in the marked fields to save.")).toBeVisible();
    expect(props.onSubmit).not.toHaveBeenCalled();

    fireEvent.change(interval, { target: { value: "1" } });
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));

    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    const draft = (props.onSubmit as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as AutomationThreadDefinitionDraft;
    expect(draft.trigger).toMatchObject({ kind: "interval", intervalMinutes: 1 });
  });

  it("refuses to save without explicit run confirmation", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);

    await userEvent.type(screen.getByLabelText("Name"), "Weekly summary");
    await userEvent.type(screen.getByLabelText("Task for each run"), "Summarize open work.");
    await chooseLabeledOption("Project", "Docs Project");
    await chooseLabeledOption("Starts", "Run once");
    fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2026-09-01T09:00" } });
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Confirm the settings before you save.");
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("marks every field a save lacks and goes to the first of them", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);
    screen.getByLabelText("Project").focus();
    await userEvent.click(screen.getByRole("button", { name: "Save automation" }));

    expect(props.onSubmit).not.toHaveBeenCalled();
    const name = screen.getByLabelText("Name");
    expect(name).toHaveFocus();
    for (const label of ["Name", "Task for each run", "Project", "Run at"])
      expect(screen.getByLabelText(label)).toBeInvalid();
    expect(screen.getByLabelText("Project")).toHaveAccessibleDescription("Choose a Project.");
    expect(screen.getByLabelText("I confirm these settings for every run")).toBeInvalid();
    // Which models there are waits for the Project.
    expect(screen.getByLabelText("Model")).not.toBeInvalid();

    // A mark goes once its field is right, not at the next save.
    await userEvent.type(name, "Weekly summary");
    expect(name).not.toBeInvalid();
    expect(screen.getByLabelText("Task for each run")).toBeInvalid();
  });

  it("keeps what was typed when the person leaves the form, and forgets it on Cancel", async () => {
    const first = render(<AutomationDefinitionEditor {...editorProps()} />);
    await userEvent.type(screen.getByLabelText("Task for each run"), "Summarize open work.");
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    first.unmount();

    const second = render(<AutomationDefinitionEditor {...editorProps()} />);
    expect(screen.getByLabelText("Task for each run")).toHaveValue("Summarize open work.");
    // The confirmation is given for one save, so it is never kept.
    expect(screen.getByLabelText("I confirm these settings for every run")).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    second.unmount();

    render(<AutomationDefinitionEditor {...editorProps()} />);
    expect(screen.getByLabelText("Task for each run")).toHaveValue("");
  });

  it("starts a new schedule in the zone of the computer the person sits at", async () => {
    render(<AutomationDefinitionEditor {...editorProps({ timeZone: "Europe/Oslo" })} />);
    await chooseLabeledOption("Starts", "Weekly on chosen days");
    expect(screen.getByLabelText("Timezone")).toHaveValue("Europe/Oslo");
  });

  it("starts on the model a new thread starts on, and saves the one picked", async () => {
    const [first] = catalog().models ?? [];
    if (first === undefined) throw new Error("The fixture has no model.");
    const usual = { ...first, modelId: "usual-model", label: "Usual model" };
    const props = editorProps({
      catalog: catalog({
        models: [first, usual],
        defaultModels: {
          work: { providerInstanceId: usual.providerInstanceId, modelId: usual.modelId },
        },
      }),
    });
    render(<AutomationDefinitionEditor {...props} />);
    await fillWorkRoutine();
    expect(screen.getByLabelText("Model")).toHaveTextContent("Usual model");
    await chooseLabeledOption("Model", first.label);
    const draft = await savedDraft(props);
    expect(draft.executionProfile.modelId).toBe(first.modelId);
  });

  it("says a Project first needs a thread in its own worktree before an automation can use it", async () => {
    render(
      <AutomationDefinitionEditor
        {...editorProps({
          catalog: catalog({
            projects: [],
            workflowProjects: [{ projectId: "p-1", name: "Harbor", mode: "code" }] as never,
          }),
        })}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "General threads" }));
    expect(screen.getByLabelText("Project")).toHaveAccessibleDescription(
      "Harbor is not listed yet. Start a thread in it first, in a worktree of its own. An automation then runs there.",
    );
  });

  it("warns under Access when a run would have no sandbox and nobody to ask", async () => {
    render(<AutomationDefinitionEditor {...editorProps()} />);
    await chooseLabeledOption("Access", "Full access");
    expect(screen.getByLabelText("Access")).toHaveAccessibleDescription(
      "No sandbox and no questions: a run can change any file and run any command with nobody asked.",
    );
  });

  it("filters Projects by mode and resets stale selections when the mode changes", async () => {
    render(<AutomationDefinitionEditor {...editorProps()} />);

    await userEvent.click(screen.getByLabelText("Project"));
    expect(await screen.findByRole("option", { name: "Docs Project" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Repo Project" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("option", { name: "Docs Project" }));

    await userEvent.click(screen.getByRole("button", { name: "General threads" }));
    expect(screen.getByLabelText("Project")).toHaveTextContent("Choose a Project");
    await userEvent.click(screen.getByLabelText("Project"));
    expect(await screen.findByRole("option", { name: "Repo Project" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Docs Project" })).not.toBeInTheDocument();
  });

  it("says what to do when there is no Project and no model to choose", () => {
    render(
      <AutomationDefinitionEditor
        {...editorProps({
          catalog: catalog({ projects: [], models: [] }),
        })}
      />,
    );
    expect(
      screen.getByText(
        "No Project on this computer has folder threads. Add one, or choose another kind of thread.",
      ),
    ).toBeVisible();
    expect(screen.getByText(/^No model is ready for this\./)).toBeVisible();
    expect(screen.getByLabelText("Model")).toBeDisabled();
  });

  it("cancels from the keyboard without saving", async () => {
    const props = editorProps();
    render(<AutomationDefinitionEditor {...props} />);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    await userEvent.keyboard("{Enter}");
    expect(props.onCancel).toHaveBeenCalledOnce();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });
});

describe("AutomationDefinitionEditor editing", () => {
  const definition = automationDefinitionFixture();

  it("prefills the definition, requires re-confirmation, and increments the confirmation revision", async () => {
    const props = editorProps({ initial: definition });
    render(<AutomationDefinitionEditor {...props} />);

    expect(screen.getByLabelText("Name")).toHaveValue("Weekly summary");
    expect(screen.getByLabelText("Task for each run")).toHaveValue(
      "Summarize the Project's open work.",
    );
    expect(screen.getByLabelText("Project")).toHaveTextContent("Docs Project");
    expect(screen.queryByLabelText("Delivery")).toBeNull();
    const confirmation = screen.getByLabelText("I confirm these settings for every run");
    expect(confirmation).not.toBeChecked();

    await userEvent.click(confirmation);
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    const draft = (props.onSubmit as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as AutomationThreadDefinitionDraft;
    expect(draft.deliveryTarget.revision).toBe(definition.deliveryTarget.revision + 1);
    expect(draft.deliveryTarget.confirmedAt).toBe(AUTOMATION_UI_TEST_NOW);
  });

  const webhookRoutine = automationDefinitionFixture({
    trigger: {
      kind: "integration-event",
      integrationId: "octant.webhooks",
      sourceId: "endpoint",
      sourceLabel: "Webhook: Deploys",
      sourceIdentity: "c".repeat(64),
      filters: {
        endpoint: "endpoint-id",
        "when-1": "  body.action   is opened,reopened ",
        "when-2": "body.labels[0].name contains bug",
      },
      pollMinutes: 5,
    },
  } as never);
  const webhookSource = {
    integrationId: "octant.webhooks",
    sourceId: "endpoint",
    label: "Webhook",
    fields: [
      { id: "endpoint", label: "Endpoint", required: true },
      { id: "when-1", label: "Condition 1", required: false },
      { id: "when-2", label: "Condition 2", required: false },
    ],
  };

  it.each([
    ["while its source is offered", [webhookSource]],
    ["while no source is", []],
  ])("saves stored conditions nobody touched as they were, %s", async (_when, eventSources) => {
    const props = editorProps({ initial: webhookRoutine, catalog: catalog({ eventSources }) });
    render(<AutomationDefinitionEditor {...props} />);
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    const draft = (props.onSubmit as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as AutomationThreadDefinitionDraft;
    expect(draft.trigger).toEqual(webhookRoutine.trigger);
  });

  it("suggests the fields the routine's last deliveries held while its endpoint stays", async () => {
    const webhookDeliveries = vi.fn(async (automationId: unknown, deliveryId?: string) =>
      deliveryId === undefined
        ? {
            kind: "automation-webhook-deliveries",
            automationId,
            deliveries: [
              { at: 5, outcome: "accepted", deliveryId: "gone" },
              { at: 4, outcome: "bad-signature" },
              { at: 3, outcome: "accepted", deliveryId: "d-3" },
              { at: 2, outcome: "accepted", deliveryId: "d-2" },
              { at: 1, outcome: "accepted", deliveryId: "d-1" },
            ],
          }
        : deliveryId === "gone"
          ? Promise.reject(new Error("This delivery is no longer kept."))
          : {
              kind: "automation-webhook-delivery",
              automationId,
              deliveryId,
              request: {
                headers: {},
                query: {},
                body: JSON.stringify({ [`seen_${deliveryId}`]: "main" }),
                bodyCut: false,
              },
            },
    );
    const props = editorProps({
      initial: webhookRoutine,
      catalog: catalog({ eventSources: [webhookSource] }),
      webhookDeliveries,
    });
    render(<AutomationDefinitionEditor {...props} />);
    const suggested = () => {
      const id = screen.getByLabelText("Condition 1 field").getAttribute("list") ?? "";
      return [...(document.getElementById(id)?.querySelectorAll("option") ?? [])].map(
        (option) => option.value,
      );
    };
    await waitFor(() => expect(suggested()).toContain("body.seen_d-3"));
    expect(suggested().slice(0, 3)).toEqual([
      "body.seen_d-3",
      "body.seen_d-2",
      "headers.x-github-event",
    ]);
    fireEvent.change(screen.getByLabelText("Endpoint"), { target: { value: "another" } });
    await waitFor(() => expect(suggested()[0]).toBe("headers.x-github-event"));
  });

  it("shows an armed wait on another thread without fields and saves it unchanged", async () => {
    const definition = automationDefinitionFixture({
      trigger: {
        kind: "thread-finished",
        targetThreadId: "aa000000-0000-4000-8000-0000000000d1",
        targetMode: "work",
        targetProjectId: "aa000000-0000-4000-8000-0000000000d2",
        condition: "turn-finished",
        armedAt: "2026-08-10T09:00:00.000Z",
        expiresAt: "2026-08-17T09:00:00.000Z",
        baselineTurnId: "turn-1",
      } as never,
      nextDueAt: null,
    });
    const props = editorProps({ initial: definition });
    render(<AutomationDefinitionEditor {...props} />);
    expect(screen.queryByLabelText("Starts")).toBeNull();
    expect(screen.getByText(/^Runs once when the watched thread /)).toBeTruthy();
    const name = screen.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Renamed");
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledTimes(1));
    expect(props.onSubmit.mock.calls[0]?.[0]).toMatchObject({
      displayName: "Renamed",
      trigger: definition.trigger,
    });
  });

  it("repairs a Work routine's missing shell and Git only when the person saves it", async () => {
    const authority = { ...folderDraft.authorityProfile.effective, shell: false, git: false };
    const blocked = decodeAutomationThreadDefinition({
      ...automationDefinitionFixture(),
      authorityProfile: {
        ...folderDraft.authorityProfile,
        profileId: String(folderDraft.executionProfile.profileId),
        requested: authority,
        effective: authority,
      },
    });
    const props = editorProps({ catalog: ordinaryWorkCatalog(), initial: blocked });
    render(<AutomationDefinitionEditor {...props} />);
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(blocked.authorityProfile.effective.shell).toBe(false);
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    const [call] = props.onSubmit.mock.calls;
    expect(call?.[0]).toMatchObject({
      runLevel: "ask-first",
      authorityProfile: {
        effective: { filesystem: true, shell: true, git: true, executionPolicy: "approval-gated" },
      },
    });
    expect(blocked.authorityProfile.effective.shell).toBe(false);
  });

  it("shows the server's typed failure message and keeps the form open", async () => {
    const props = editorProps({
      initial: definition,
      onSubmit: vi.fn(async () => "The automation changed. Reload before editing."),
    });
    render(<AutomationDefinitionEditor {...props} />);

    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The automation changed. Reload before editing.");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });
});

describe("choosing where a routine runs", () => {
  const thisThread = "bb000000-0000-4000-8000-000000000001";
  const otherThread = "bb000000-0000-4000-8000-000000000002";
  const threads = [
    {
      threadId: thisThread,
      projectId: String(folderDraft.projectId),
      mode: "work" as const,
      title: "Inbox triage",
    },
    {
      threadId: otherThread,
      projectId: String(folderDraft.projectId),
      mode: "work" as const,
      title: "Release notes",
    },
    {
      threadId: "bb000000-0000-4000-8000-000000000003",
      projectId: String(checkoutDraft.projectId),
      mode: "code" as const,
      title: "Repo thread",
    },
  ];

  async function save(props: ReturnType<typeof editorProps>) {
    await userEvent.click(screen.getByLabelText("I confirm these settings for every run"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    return (props.onSubmit as ReturnType<typeof vi.fn>).mock.calls[0] as [
      AutomationThreadDefinitionDraft,
      { readonly targetThreadId: string } | undefined,
    ];
  }

  it("keeps a routine's target unless the person changes Each run, and offers Follow the thread as its level", async () => {
    const inThread = decodeAutomationThreadDefinition({
      ...automationDefinitionFixture(),
      targetPolicy: "same-thread",
      originThreadId: thisThread,
    });
    const kept = editorProps({ initial: inThread, catalog: catalog({ threads }) });
    const { unmount } = render(<AutomationDefinitionEditor {...kept} />);
    expect(screen.getByLabelText("Each run")).toHaveTextContent("Continues in a thread");
    expect(screen.getByLabelText("Thread")).toHaveTextContent("Inbox triage");
    expect(screen.getByLabelText("Access")).toHaveTextContent("Follow the thread");
    await userEvent.click(screen.getByLabelText("Thread"));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Inbox triage",
      "Release notes",
    ]);
    await userEvent.keyboard("{Escape}");
    const [keptDraft, keptPlacement] = await save(kept);
    expect(keptDraft.targetPolicy).toBe("same-thread");
    expect(keptDraft.runLevel).toBeUndefined();
    expect(keptDraft.projectLevel).toBeUndefined();
    expect(keptPlacement).toBeUndefined();
    unmount();

    // Moving it to another thread names that thread for the host to check.
    const moved = editorProps({ initial: inThread, catalog: catalog({ threads }) });
    const second = render(<AutomationDefinitionEditor {...moved} />);
    await chooseLabeledOption("Thread", "Release notes");
    const [, movedPlacement] = await save(moved);
    expect(movedPlacement).toEqual({ targetThreadId: otherThread });
    second.unmount();

    // Moving it out sends a new thread per run, asking first by default.
    const out = editorProps({ initial: inThread, catalog: catalog({ threads }) });
    render(<AutomationDefinitionEditor {...out} />);
    await chooseLabeledOption("Each run", "Starts a new thread");
    expect(screen.queryByLabelText("Thread")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Access")).toHaveTextContent("Ask first");
    const [outDraft, outPlacement] = await save(out);
    expect(outDraft.targetPolicy).toBe("new-thread");
    expect(outDraft.runLevel).toBe("ask-first");
    expect(outPlacement).toBeUndefined();
  });

  it("keeps the playbook a coordinator's routine starts when the person edits it", async () => {
    const withPlaybook = decodeAutomationThreadDefinition({
      ...automationDefinitionFixture(),
      ...checkoutDraft,
      targetPolicy: "same-thread",
      originThreadId: "bb000000-0000-4000-8000-000000000003",
      playbookName: "Triage",
    });
    const props = editorProps({ initial: withPlaybook, catalog: catalog({ threads }) });
    render(<AutomationDefinitionEditor {...props} />);
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Nightly triage, renamed");
    const [draft] = await save(props);
    expect(draft.displayName).toBe("Nightly triage, renamed");
    expect(draft.playbookName).toBe("Triage");
  });

  it("offers an in-thread automation its own mode or its thread's, and reads a stored Project mode as the thread's", async () => {
    const inThread = decodeAutomationThreadDefinition({
      ...automationDefinitionFixture(),
      targetPolicy: "same-thread",
      originThreadId: thisThread,
      projectLevel: "opted-in",
    });
    const props = editorProps({ initial: inThread, catalog: catalog({ threads }) });
    render(<AutomationDefinitionEditor {...props} />);
    expect(screen.getByLabelText("Access")).toHaveTextContent("Follow the thread");
    expect(screen.getByText(/Each run uses the access its thread has at the time/)).toBeVisible();
    await userEvent.click(screen.getByLabelText("Access"));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Follow the thread",
      "Ask first",
      "Accept edits",
      "Auto",
      "Full access",
    ]);
    await userEvent.keyboard("{Escape}");
    const [draft] = await save(props);
    expect(draft.projectLevel).toBeUndefined();
    expect(draft.runLevel).toBeUndefined();
  });

  it("drops the routine's current thread once the person picks another mode or Project", async () => {
    const inThread = decodeAutomationThreadDefinition({
      ...automationDefinitionFixture(),
      targetPolicy: "same-thread",
      originThreadId: thisThread,
    });
    const props = editorProps({ initial: inThread, catalog: catalog() });
    render(<AutomationDefinitionEditor {...props} />);
    expect(screen.getByLabelText("Thread")).toHaveTextContent("Current thread");
    await userEvent.click(screen.getByRole("button", { name: "General threads" }));
    expect(screen.getByLabelText("Thread")).toHaveTextContent("Choose a thread");
    await userEvent.click(screen.getByLabelText("Thread"));
    expect(screen.queryByRole("option", { name: "Current thread" })).not.toBeInTheDocument();
  });

  it("calls this window's own host Local rather than by its machine name", async () => {
    render(
      <AutomationDefinitionEditor
        catalog={{
          ...catalog(),
          hosts: [
            { hostId: "local", label: "This Mac" },
            { hostId: "devbox", label: "Devbox" },
          ],
        }}
        localHostId="local"
        onCancel={() => undefined}
        onSubmit={async () => undefined}
      />,
    );

    await userEvent.click(screen.getByLabelText("Environment"));
    const options = await screen.findAllByRole("option");

    expect(options.map((option) => option.textContent)).toEqual(["Local", "Devbox"]);
  });
});
