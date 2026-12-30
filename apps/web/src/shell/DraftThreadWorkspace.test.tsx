import {
  decodeNativeHarnessProjectRoutingOverride,
  decodeNativeHarnessRoutingSettings,
  decodeProjectWorkingFolderId,
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModelId,
} from "@octant/contracts";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { noticePill } from "../composer/composerNotices.test-support";
import {
  createNewTaskDrafts,
  discardNewThreadDraft,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  newThreadDraftScope,
} from "../composer/useNewTaskPrompt";
import { ToolsOffStartContext, toolsOffGroups } from "../composer/toolsOffStart";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import { modelPickerGroups } from "../visualCheck/fixtures";
import { DraftThreadWorkspace, type DraftThreadWorkspaceProps } from "./DraftThreadWorkspace";
import type { CoordinatorDraftChoices } from "./CoordinatorOption";
import { NewThreadLoading } from "./NewThreadLoading";
import { setProjectDeveloperControls } from "../projects/projectDeveloperControls";
import { ServerCodeProjectsContext } from "../projects/serverProjectEntries";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type {
  GithubCatalogueReadResponse,
  GithubCloneCommandResponse,
  GithubCloneOperation,
} from "@octant/contracts";
import type { CheckoutSettings } from "@octant/contracts/checkout-threads";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { chooseFromPlus, plusMenuRows } from "../composer/plusMenuTestSupport";

const checkoutProjectId = "00000000-0000-4000-8000-000000000111" as ProjectId;
const folderProjectId = "00000000-0000-4000-8000-000000000112" as ProjectId;
const memoryProjectId = "00000000-0000-4000-8000-000000000113" as ProjectId;

const projects = [
  {
    id: checkoutProjectId,
    type: "code",
    name: "Octant",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: "2026-07-28T12:00:00.000Z",
    updatedAt: "2026-07-28T12:00:00.000Z",
    binding: { canonicalRoot: "/Users/example/Dev/Repos/octant" },
    codeAccessPersistence: "current-session",
  },
  {
    id: folderProjectId,
    type: "work",
    name: "Knowledge",
    lifecycle: "active",
    pinned: false,
    rank: "1/1",
    version: 1,
    createdAt: "2026-07-28T12:00:00.000Z",
    updatedAt: "2026-07-28T12:00:00.000Z",
    binding: { canonicalRoot: "/Users/example/Knowledge" },
  },
  {
    id: memoryProjectId,
    type: "chat",
    name: "Audit Chat",
    lifecycle: "active",
    pinned: false,
    rank: "2/1",
    version: 1,
    createdAt: "2026-07-28T12:00:00.000Z",
    updatedAt: "2026-07-28T12:00:00.000Z",
    binding: { canonicalRoot: "" },
  },
] as unknown as ReadonlyArray<ProjectSummary>;

const checkoutSettings = {
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
} as CheckoutSettings;

const baseProps = {
  mode: "chat" as const,
  providerGroups: [],
  onSelectProvider: vi.fn(),
  onCreateThread: vi.fn(),
  onCancel: vi.fn(),
};

function makeLinearClient(
  options: {
    readonly snapshot?: {
      readonly state: "ready" | "unauthorized";
      readonly capabilities: ReadonlyArray<{
        readonly operationId: string;
        readonly available: boolean;
      }>;
    };
  } = {},
): IntegrationClient {
  const snapshot = options.snapshot ?? {
    state: "ready" as const,
    capabilities: [{ operationId: "list-issues", available: true }],
  };
  return {
    authenticationSnapshot: async () => snapshot,
    executeAuthenticationCommand: async () => snapshot,
    executeOperation: async () => ({ kind: "refused", reason: "not used" }),
    listIssues: async () => ({
      rows: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          identifier: "ENG-12",
          title: "Browse issues in the workspace",
          state: { name: "In Progress", type: "started" },
          url: "https://linear.app/ogard-labs/issue/ENG-12",
        },
      ],
      hasNextPage: false,
    }),
    getIssue: async () => {
      throw new Error("not used");
    },
    listIssueFilters: async () => ({ teams: [], states: [], assignees: [], projects: [] }),
    storePersonalCredential: async () => {},
    deletePersonalCredential: async () => {},
  };
}

describe("DraftThreadWorkspace", () => {
  it("keeps the words and Tools off after a refusal, remount and loss of local authority", async () => {
    const user = userEvent.setup();
    const drafts = createNewTaskDrafts();
    const scope = newThreadDraftScope("code");
    const onCreate = vi.fn(async () => false);
    const onCreateCheckoutThread = vi.fn();
    const groups = modelPickerGroups();
    const plain = groups.map((group) => ({
      ...group,
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((picker) => ({ ...picker, toolCapable: false })),
      })),
    }));
    const draft = (available: boolean) => (
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value={scope}>
          <ToolsOffStartContext.Provider
            value={available ? { groups: plain, onCreate } : undefined}
          >
            <DraftThreadWorkspace
              {...baseProps}
              mode="code"
              projects={[]}
              providerGroups={[]}
              codeScratchFolders
              onCreateCheckoutThread={onCreateCheckoutThread}
            />
          </ToolsOffStartContext.Provider>
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>
    );
    const view = render(draft(true));
    const field = () => screen.getByRole("textbox", { name: "First message" });
    await user.type(field(), "Plan a ski trip");
    // Off is a choice in the plus menu, and the strip says it only while it is on.
    expect(screen.queryByRole("button", { name: /Tools off/ })).toBeNull();
    await chooseFromPlus(user, "Turn tools off");
    expect(await screen.findByRole("button", { name: "Tools off, turn tools on" })).toBeVisible();
    // The strip names the place as it did a moment ago, folder glyph and all.
    expect(document.querySelector(".composer-place .project-mark[data-neutral]")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Project:/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreate).toHaveBeenCalledWith("Plan a ski trip", drafts.readToolsOff(scope)?.selection);
    expect(onCreateCheckoutThread).not.toHaveBeenCalled();
    expect(drafts.read(scope)).toBe("Plan a ski trip");
    view.unmount();
    const restored = render(draft(false));
    expect(screen.getByText(/Tools off is unavailable/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Create thread" })).toBeDisabled();
    expect(drafts.read(scope)).toBe("Plan a ski trip");
    restored.rerender(draft(true));
    await user.click(await screen.findByRole("button", { name: "Tools off, turn tools on" }));
    expect(drafts.readToolsOff(scope)).toBeUndefined();
    expect(drafts.read(scope)).toBe("Plan a ski trip");
  });

  it("disables tool runtimes for text-only conversations and permits direct verified text models without tools", () => {
    const groups = modelPickerGroups();
    const group = groups[0];
    if (!group) throw new Error("Missing picker fixture");
    expect(toolsOffGroups(groups)[0]?.sections[0]?.models[0]?.unavailableReason).toMatch(
      /direct API/,
    );
    const direct = {
      ...group,
      instance: decodeProviderInstance({
        ...group.instance,
        driverKind: "openai-compatible",
        configuration: {
          kind: "openai-compatible-http",
          baseUrl: "http://127.0.0.1:8080/v1",
          authentication: "none",
          protocol: "responses",
          manualModelIds: [],
        },
      }),
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((picker) => ({
          ...picker,
          toolCapable: false,
          model: { ...picker.model, verification: "verified" as const, contextLimit: 8192 },
        })),
      })),
    };
    expect(toolsOffGroups([direct])[0]?.sections[0]?.models[0]?.unavailableReason).toBeUndefined();
  });
  it.each(["chat", "work", "code"] as const)(
    "offers no Computer chip in the first %s message, even on a Mac with a screen",
    async (mode) => {
      const descriptor = Object.getOwnPropertyDescriptor(window, "octantHost");
      Object.defineProperty(window, "octantHost", {
        configurable: true,
        value: { getComputerUseStatus: async () => ({ supported: true }) },
      });
      try {
        const user = userEvent.setup();
        const onCreateThread = vi.fn();
        render(
          <DraftThreadWorkspace
            {...baseProps}
            mode={mode}
            projects={projects}
            onCreateThread={onCreateThread}
          />,
        );
        await user.type(screen.getByRole("textbox", { name: "First message" }), "Use @Com");
        expect(screen.queryByRole("option", { name: /Computer/ })).not.toBeInTheDocument();
        if (mode !== "chat") {
          await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
          await user.click(
            screen.getByRole("option", { name: mode === "work" ? /Knowledge/ : /Octant/ }),
          );
        }
        await user.click(screen.getByRole("button", { name: "Create thread" }));
        expect(onCreateThread).toHaveBeenCalledOnce();
        expect(onCreateThread.mock.calls[0]?.[0]).toBe("Use @Com");
        expect(onCreateThread.mock.calls[0]?.[6]).toBeUndefined();
      } finally {
        if (descriptor === undefined) Reflect.deleteProperty(window, "octantHost");
        else Object.defineProperty(window, "octantHost", descriptor);
      }
    },
  );
  it("offers a coordinator as one option beside the access level, on and off without leaving the draft", async () => {
    const user = userEvent.setup();
    const onCoordinate = vi.fn();
    const onCancel = vi.fn();
    const draft = (coordinator?: DraftThreadWorkspaceProps["coordinator"]) => (
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        onCoordinate={onCoordinate}
        onCreateCheckoutThread={vi.fn()}
        projectId={checkoutProjectId}
        projects={projects}
        {...(coordinator === undefined ? {} : { coordinator })}
      />
    );
    const { rerender } = render(draft());
    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Plan the release");
    const line = screen.getByRole("group", { name: "Where and how the thread runs" });
    const option = within(line).getByRole("button", { name: "Coordinator" });
    expect(option).toHaveAttribute("aria-pressed", "false");
    expect(
      option.compareDocumentPosition(within(line).getByRole("button", { name: /^Access:/ })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByRole("button", { name: "Limits" })).toBeNull();
    await user.click(option);
    expect(onCoordinate).toHaveBeenCalledExactlyOnceWith(checkoutProjectId);

    // On, the page is the same page: the same box with the same words.
    rerender(draft({ projectId: checkoutProjectId, onCancel, onChoicesChange: vi.fn() }));
    expect(option).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "What should we build in Octant?" })).toBeVisible();
    expect(screen.getByText("One thread plans the work and hands it to workers.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toBe(prompt);
    expect(prompt).toHaveValue("Plan the release");
    expect(within(line).getByRole("button", { name: "Limits" })).toBeVisible();
    await user.click(option);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("offers no coordinator until a checkout Project on this computer is chosen", () => {
    const serverId = "77777777-7777-4777-8777-777777777777" as ProjectId;
    const props = {
      ...baseProps,
      onCoordinate: vi.fn(),
      onCreateCheckoutThread: vi.fn(),
      projects,
    };
    const offered = () => screen.queryByRole("button", { name: "Coordinator" });
    const { rerender } = render(<DraftThreadWorkspace {...props} mode="code" />);
    expect(offered()).toBeNull();
    rerender(
      <ServerCodeProjectsContext.Provider
        value={{
          projects: [{ projectId: serverId, name: "Service", location: "devbox:/srv/service" }],
          folderProjects: [],
          refresh: () => undefined,
        }}
      >
        <DraftThreadWorkspace {...props} mode="code" projectId={serverId} />
      </ServerCodeProjectsContext.Provider>,
    );
    expect(offered()).toBeNull();
    rerender(<DraftThreadWorkspace {...props} mode="work" projectId={folderProjectId} />);
    expect(offered()).toBeNull();
    rerender(<DraftThreadWorkspace {...props} mode="code" projectId={checkoutProjectId} />);
    expect(offered()).toBeVisible();
  });

  it("opens a new coordinator's limits from one word, says them on hover, and saves the workers' level and the bounds", async () => {
    const user = userEvent.setup();
    const onChoicesChange = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        onCreateCheckoutThread={vi.fn()}
        projects={projects}
        projectId={checkoutProjectId}
        coordinator={{ projectId: checkoutProjectId, onCancel: () => {}, onChoicesChange }}
      />,
    );
    const limits = screen.getByRole("button", { name: "Limits" });
    expect(limits).toHaveAttribute(
      "title",
      "Workers at this thread's level or lower · 30 check-ins an hour · 10 back-and-forths · 60 new workers an hour",
    );
    expect(screen.queryByRole("spinbutton")).toBeNull();

    await user.click(limits);
    // The dialog loads with its first press.
    await act(() => vi.dynamicImportSettled());
    const dialog = await screen.findByRole("dialog", { name: "Coordinator limits" });
    await user.click(within(dialog).getByRole("combobox", { name: "Workers start at" }));
    // Base UI renders the popup's options a frame after the click; a slow runner needs the wait.
    await user.click(await screen.findByRole("option", { name: "Full access" }));
    await user.click(within(dialog).getByRole("button", { name: "Decrease Back-and-forths" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(onChoicesChange).toHaveBeenLastCalledWith({
      workerLevel: "full-access",
      bounds: { rounds: 9 },
    });
  });
  it("puts Projects & folders and Limits after the access level where the line wraps, for the keyboard too", async () => {
    const user = userEvent.setup();
    const observed: Array<(width: number) => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: (entries: ReadonlyArray<unknown>) => void) {
          observed.push((width) => callback([{ contentRect: { width } }]));
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    render(
      <DraftThreadWorkspace
        {...baseProps}
        coordinator={{ projectId: checkoutProjectId, onCancel: () => {}, onChoicesChange: vi.fn() }}
        mode="code"
        onCreateCheckoutThread={vi.fn()}
        projectId={checkoutProjectId}
        projects={projects}
      />,
    );
    const line = screen.getByRole("group", { name: "Where and how the thread runs" });
    const button = (name: string) => within(line).getByRole("button", { name });
    const after = (first: HTMLElement, second: HTMLElement) =>
      (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(after(button("Limits"), button("Coordinator"))).toBe(true);
    act(() => {
      for (const resize of observed) resize(420);
    });
    const places = button("Projects & folders");
    expect(after(button("Coordinator"), places)).toBe(true);
    expect(places.nextElementSibling).toBe(button("Limits"));
    button("Limits").focus();
    await user.tab();
    expect(line).not.toContainElement(document.activeElement as HTMLElement);
    vi.unstubAllGlobals();
  });

  it("keeps the places that still fit when the draft moves to another Project", async () => {
    const siteId = "00000000-0000-4000-8000-000000000119" as ProjectId;
    const docsId = "00000000-0000-4000-8000-000000000120" as ProjectId;
    const [octant] = projects;
    const listed = [
      ...projects,
      { ...octant, id: siteId, name: "Site" },
      { ...octant, id: docsId, name: "Docs" },
    ] as typeof projects;
    const draft = (projectId: ProjectId) => (
      <DraftThreadWorkspace
        {...baseProps}
        coordinator={{
          projectId,
          onCancel: () => {},
          choices: { places: { projectIds: [siteId, docsId], folders: [] } },
          onChoicesChange: vi.fn(),
        }}
        mode="code"
        onCreateCheckoutThread={vi.fn()}
        projectId={projectId}
        projects={listed}
      />
    );
    const { rerender } = render(draft(checkoutProjectId));
    expect(screen.getByText("Workers may start in Octant, Docs and Site.")).toBeVisible();
    rerender(draft(siteId));
    expect(screen.getByText("Workers may start in Site and Docs.")).toBeVisible();
  });

  it("picks Projects and folders beside Limits, says where the workers may start, and keeps the draft", async () => {
    const user = userEvent.setup();
    const siteId = "00000000-0000-4000-8000-000000000119" as ProjectId;
    const [octant] = projects;
    const listed = [...projects, { ...octant, id: siteId, name: "Site" }] as typeof projects;
    const bounds = { rounds: 9 };
    const latest = vi.fn();
    function Draft() {
      const [choices, setChoices] = useState<CoordinatorDraftChoices>({ bounds });
      latest(choices);
      return (
        <DraftThreadWorkspace
          {...baseProps}
          coordinator={{
            projectId: checkoutProjectId,
            onCancel: () => {},
            choices,
            onChoicesChange: setChoices,
          }}
          mode="code"
          onCreateCheckoutThread={vi.fn()}
          projectId={checkoutProjectId}
          projects={listed}
        />
      );
    }
    render(<Draft />);
    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Plan the release");
    expect(screen.getByText("One thread plans the work and hands it to workers.")).toBeVisible();
    const places = screen.getByRole("button", { name: "Projects & folders" });
    expect(places).toHaveAttribute("title", "Workers may start in Octant.");
    expect(places.nextElementSibling).toBe(screen.getByRole("button", { name: "Limits" }));

    await user.click(places);
    await act(() => vi.dynamicImportSettled());
    const dialog = await screen.findByRole("dialog", { name: "Projects & folders" });
    // Work Projects are not offered: a Code coordinator hands work to Code Projects.
    expect(within(dialog).queryByRole("checkbox", { name: /Knowledge/ })).toBeNull();
    await user.click(within(dialog).getByRole("checkbox", { name: "Site" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(latest).toHaveBeenLastCalledWith({
      bounds,
      places: { projectIds: [siteId], folders: [] },
    });
    expect(screen.getByText("Workers may start in Octant and Site.")).toBeVisible();
    expect(prompt).toHaveValue("Plan the release");

    // Saving Limits keeps the places.
    await user.click(screen.getByRole("button", { name: "Limits" }));
    await act(() => vi.dynamicImportSettled());
    const limits = await screen.findByRole("dialog", { name: "Coordinator limits" });
    await user.click(within(limits).getByRole("button", { name: "Decrease Back-and-forths" }));
    await user.click(within(limits).getByRole("button", { name: "Save" }));
    expect(latest).toHaveBeenLastCalledWith({
      bounds: { rounds: 8 },
      places: { projectIds: [siteId], folders: [] },
    });
  });
  describe("a new coordinator's worker models", () => {
    const slot = (id: string, ...models: string[]) => ({
      id,
      candidates: models.map((modelId) => ({
        hostId: LOCAL_HOST_ID,
        providerInstanceId: "00000000-0000-4000-8000-000000000222",
        modelId,
      })),
    });
    const settings = (...slots: ReadonlyArray<ReturnType<typeof slot>>) =>
      decodeNativeHarnessRoutingSettings({
        configuration: { slots, jobSlots: [] },
        updatedAt: "2026-11-15T12:00:00.000Z",
        version: 1,
      });

    function draft(
      host: ReturnType<typeof settings>,
      project: ReturnType<typeof settings> | null = null,
    ) {
      const modelRouting = {
        settingsOpen: false,
        client: {
          routing: vi.fn(async () => host),
          projectRoutingState: vi.fn(async () => ({
            override:
              project === null
                ? null
                : decodeNativeHarnessProjectRoutingOverride({
                    ...project,
                    projectId: checkoutProjectId,
                  }),
            version: project?.version ?? 0,
          })),
        },
        onOpenSettings: vi.fn(),
        onOpenProject: vi.fn(),
      };
      const coordinator = {
        projectId: checkoutProjectId,
        onCancel: vi.fn(),
        onChoicesChange: vi.fn(),
        modelRouting,
      };
      const props = {
        ...baseProps,
        mode: "code" as const,
        onCreateCheckoutThread: vi.fn(),
        projects,
        projectId: checkoutProjectId,
      };
      return { modelRouting, props, coordinator };
    }

    const openLimits = async () => {
      await userEvent.click(screen.getByRole("button", { name: "Limits" }));
      await act(() => vi.dynamicImportSettled());
      return within(await screen.findByRole("dialog", { name: "Coordinator limits" }));
    };

    it("defaults to the coordinator's model without Builder even when another role has a model", async () => {
      const { modelRouting, props, coordinator } = draft(settings(slot("slow", "review")));
      render(<DraftThreadWorkspace {...props} coordinator={coordinator} />);
      const dialog = await openLimits();
      expect(await dialog.findByText(/coordinator’s model by default/)).toBeVisible();
      expect(modelRouting.client.projectRoutingState).toHaveBeenCalledWith(
        checkoutProjectId,
        expect.anything(),
      );
      expect(dialog.queryByRole("button", { name: /Project overview/ })).toBeNull();
    });

    it("keeps what was set in the limits when their model routing is opened from them", async () => {
      const { modelRouting, props, coordinator } = draft(settings());
      render(<DraftThreadWorkspace {...props} coordinator={coordinator} />);
      const dialog = await openLimits();
      await userEvent.click(dialog.getByRole("button", { name: "Decrease Back-and-forths" }));
      await userEvent.click(dialog.getByRole("button", { name: "Edit model routing" }));
      expect(coordinator.onChoicesChange).toHaveBeenCalledExactlyOnceWith({
        bounds: { rounds: 9 },
      });
      expect(modelRouting.onOpenSettings).toHaveBeenCalledOnce();
      expect(coordinator.onChoicesChange.mock.invocationCallOrder[0]).toBeLessThan(
        modelRouting.onOpenSettings.mock.invocationCallOrder[0] ?? 0,
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("names the Builder preference from Settings when the Project only overrides a non-worker role", async () => {
      const { props, coordinator } = draft(
        settings(slot("default", "standard"), slot("task", "scout")),
        settings(slot("task", "scout")),
      );
      render(<DraftThreadWorkspace {...props} coordinator={coordinator} />);
      const dialog = await openLimits();
      expect(
        await dialog.findByText(/Worker models vary by role.*Builder prefers Standard.*Settings/),
      ).toBeVisible();
      expect(dialog.queryByText(/Project overrides/)).toBeNull();
    });

    it("reads the model roles again after they were edited in Settings", async () => {
      const { props, coordinator, modelRouting } = draft(settings());
      render(<DraftThreadWorkspace {...props} coordinator={coordinator} />);
      const before = await openLimits();
      expect(await before.findByText(/coordinator’s model by default/)).toBeVisible();
      await userEvent.click(before.getByRole("button", { name: "Edit model routing" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      modelRouting.client.routing.mockResolvedValue(settings(slot("default", "updated")));
      expect(await (await openLimits()).findByText(/Builder prefers Updated/)).toBeVisible();
    });

    it("shows the Project's preferred Builder and points to Models for its overrides", async () => {
      const { props, coordinator, modelRouting } = draft(
        settings(slot("default", "standard", "local"), slot("slow", "review")),
        settings(slot("default", "local"), slot("slow", "review")),
      );
      render(<DraftThreadWorkspace {...props} coordinator={coordinator} />);
      const dialog = await openLimits();
      expect(
        await dialog.findByText(
          /Builder prefers Local.*Project overrides Settings for Builder, Reviewer/,
        ),
      ).toBeVisible();
      await userEvent.click(dialog.getByRole("button", { name: /Project overview.*Models/ }));
      expect(modelRouting.onOpenProject).toHaveBeenCalledOnce();
    });

    it("does not promise the coordinator's model when a routing read fails", async () => {
      const { props, coordinator, modelRouting } = draft(settings());
      modelRouting.client.projectRoutingState.mockRejectedValueOnce(new Error("Offline"));
      render(<DraftThreadWorkspace {...props} coordinator={coordinator} />);
      const dialog = await openLimits();
      expect(await dialog.findByText("Worker model routing is unavailable.")).toBeVisible();
      expect(dialog.queryByText(/coordinator’s model by default/)).toBeNull();
    });
  });
  it("keeps the model in the box with the message, and the Project on the line under it", () => {
    const { container } = render(<DraftThreadWorkspace {...baseProps} />);
    const surface = container.querySelector<HTMLElement>(".thread-composer__surface");
    const line = screen.getByRole("group", { name: "Where and how the thread runs" });
    const prompt = screen.getByRole("textbox", { name: "First message" });
    expect(prompt).toHaveFocus();
    expect(surface).toContainElement(prompt);
    expect(surface).toContainElement(screen.getByRole("button", { name: "Provider and model" }));
    expect(surface?.nextElementSibling).toBe(line);
    expect(line).toContainElement(screen.getByRole("button", { name: /^Project:/ }));
  });

  it("uses the shared welcome question on a folderless draft", () => {
    render(<DraftThreadWorkspace {...baseProps} />);
    expect(screen.getByRole("heading", { name: "What are we building today?" })).toBeVisible();
    expect(screen.queryByText("Octant Chat")).not.toBeInTheDocument();
    expect(screen.queryByText(/Start a calm, focused conversation/)).not.toBeInTheDocument();
  });

  it("lets a folderless draft choose an unfiled thread instead of showing an inert Project chip", async () => {
    const user = userEvent.setup();
    const onSelectUnfiled = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="chat"
        projectName="Audit Chat"
        projects={projects}
        onSelectUnfiled={onSelectUnfiled}
      />,
    );

    expect(screen.queryByText("Audit Chat")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Project: No Project" }));
    await user.click(screen.getByRole("option", { name: /No Project/ }));
    expect(onSelectUnfiled).toHaveBeenCalledOnce();
  });

  it("seeds the folderless composer when a review hands it a prompt", async () => {
    render(
      <DraftThreadWorkspace {...baseProps} pendingMessage="Help me understand pull request #12" />,
    );

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Help me understand pull request #12",
      ),
    );
  });

  it("opens the host command list from a folderless draft's first-message composer", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <OctantCommandProvider
        commands={[
          {
            id: "settings:open",
            title: "Open Settings",
            group: "Settings",
            action: { kind: "run", run: onOpenSettings },
          },
        ]}
      >
        <DraftThreadWorkspace {...baseProps} />
      </OctantCommandProvider>,
    );

    const draft = screen.getByRole("textbox", { name: "First message" });
    await user.type(draft, "/");
    const list = screen.getByRole("listbox", { name: "Commands you can run" });
    const option = within(list).getByRole("option", { name: /Open Settings/ });
    expect(option).toBeVisible();
    // The group is said once, as the label of its rows, not again on each row.
    expect(within(list).getByRole("group", { name: "Settings" })).toContainElement(option);
    expect(option).toHaveTextContent(/^Open Settings$/);
    // A command leads with its own icon, as it does in the palette.
    expect(option.querySelector("svg")).not.toBeNull();
    // The menu floats over the page instead of growing the box.
    expect(list.closest(".folderless-composer__command-typeahead")?.parentElement).toHaveClass(
      "thread-composer__surface",
    );
  });

  it("closes the command list when the caret leaves the slash token", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const onCreateThread = vi.fn();
    render(
      <OctantCommandProvider
        commands={[
          {
            id: "settings:open",
            title: "Open Settings",
            group: "Settings",
            action: { kind: "run", run: onOpenSettings },
          },
        ]}
      >
        <DraftThreadWorkspace {...baseProps} onCreateThread={onCreateThread} />
      </OctantCommandProvider>,
    );

    const draft = screen.getByRole("textbox", { name: "First message" });
    await user.type(draft, "/");
    expect(screen.getByRole("listbox", { name: "Commands you can run" })).toBeVisible();
    await user.keyboard("{ArrowLeft}");
    expect(screen.queryByRole("listbox", { name: "Commands you can run" })).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(onOpenSettings).not.toHaveBeenCalled();
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledOnce());
  });

  it("renders mode-specific welcome copy for code", () => {
    render(<DraftThreadWorkspace {...baseProps} mode="code" />);
    expect(screen.getByRole("heading", { name: "What are we building today?" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeDisabled();
  });

  it("renders mode-specific welcome copy for work", () => {
    render(<DraftThreadWorkspace {...baseProps} mode="work" />);
    expect(screen.getByRole("heading", { name: "What are we building today?" })).toBeVisible();
    expect(screen.queryByText("Octant Work")).not.toBeInTheDocument();
  });

  it("opens a folder draft with a handed-over task already written and creates nothing until it is sent", async () => {
    const onCreateThread = vi.fn();
    const onPendingPromptConsumed = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="work"
        onCreateThread={onCreateThread}
        onPendingPromptConsumed={onPendingPromptConsumed}
        pendingPrompt="Work on the task Write the docs from the plan Launch."
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Work on the task Write the docs from the plan Launch.",
      ),
    );
    expect(onPendingPromptConsumed).toHaveBeenCalledTimes(1);
    expect(onCreateThread).not.toHaveBeenCalled();
  });

  it("asks the question and offers the composer without folder or terminal tiles or a Running tab", () => {
    for (const mode of ["code", "work"] as const) {
      const { unmount } = render(
        <DraftThreadWorkspace
          {...baseProps}
          mode={mode}
          onAttachFolder={vi.fn()}
          projectId={mode === "code" ? checkoutProjectId : folderProjectId}
          projects={projects}
        />,
      );
      expect(
        screen.getByRole("heading", {
          name: `What should we build in ${mode === "code" ? "Octant" : "Knowledge"}?`,
        }),
      ).toBeVisible();
      expect(screen.getByRole("textbox", { name: /message|prompt|describe/i })).toBeVisible();
      expect(screen.queryByRole("group", { name: "Quick actions" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Add a folder|Open terminal/ })).toBeNull();
      expect(screen.queryByRole("tab", { name: /Running/ })).toBeNull();
      unmount();
    }
  });

  it("is a blank page in every mode: the question and the composer, and nothing of Home", async () => {
    for (const mode of ["chat", "work", "code"] as const) {
      const { container, unmount } = render(
        <DraftThreadWorkspace
          {...baseProps}
          mode={mode}
          {...(mode === "code"
            ? { projectId: checkoutProjectId, providerGroups: modelPickerGroups() }
            : {})}
          projects={projects}
        />,
      );
      const column = Array.from(container.querySelector(".welcome")?.children ?? []);
      expect(column.map((child) => child.classList[0])).toEqual([
        "welcome__heading",
        "composer-stack",
      ]);
      expect(column[0]).toHaveTextContent(
        mode === "code" ? /^What should we build in Octant\?$/ : /^What are we building today\?$/,
      );
      expect(column[1]).toContainElement(screen.getByRole("textbox", { name: "First message" }));
      expect(column[1]).toContainElement(
        screen.getByRole("group", { name: "Where and how the thread runs" }),
      );
      // Not even a frame later: no list, no card, no activity, no ideas to choose from.
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(screen.queryByRole("region", { name: "Home cards" })).toBeNull();
      expect(screen.queryByRole("region", { name: "Activity" })).toBeNull();
      expect(screen.queryByRole("button", { name: /Customize/ })).toBeNull();
      expect(screen.queryByRole("group", { name: /Suggested prompts|Starter ideas/ })).toBeNull();
      unmount();
    }
  });

  it("shows the composer's own outline while the composer loads", () => {
    const shape = (root: HTMLElement) =>
      Array.from(root.querySelector(".welcome")?.children ?? []).map((child) => child.classList[0]);
    // The box, then the line under it, then the pill's empty place.
    const frame = (root: HTMLElement) =>
      Array.from(root.querySelector(".composer-frame")?.children ?? [])
        .map((child) => child.classList[0])
        .filter((name) => name === "thread-composer__surface" || name === "composer-row");
    // The line's parts, which a narrow composer wraps onto two lines.
    const line = (root: HTMLElement) =>
      Array.from(root.querySelector('.composer-row[data-start="true"]')?.children ?? []).map(
        (child) => child.classList[0],
      );
    for (const mode of ["chat", "work", "code"] as const) {
      const drawn = render(
        <DraftThreadWorkspace
          {...baseProps}
          mode={mode}
          projects={projects}
          {...(mode === "code"
            ? { projectId: checkoutProjectId, providerGroups: modelPickerGroups() }
            : {})}
        />,
      );
      const loaded = shape(drawn.container);
      const loadedFrame = frame(drawn.container);
      const loadedLine = line(drawn.container);
      drawn.unmount();

      const { container, unmount } = render(<NewThreadLoading mode={mode} />);
      expect(screen.getByRole("status", { name: "Opening composer" })).toBeInTheDocument();
      // The same column as the composer that replaces it: a bar where the
      // question stands, the box's own outline at its size, the line under it.
      expect(shape(container)).toEqual(loaded);
      expect(container.querySelector(".welcome__heading > .skeleton")).not.toBeNull();
      expect(
        container.querySelector(".composer-stack .thread-composer__surface .composer-input"),
      ).not.toBeNull();
      expect(frame(container)).toEqual(loadedFrame);
      expect(line(container)).toEqual(loadedLine);
      // Still bars: a placeholder does not shimmer.
      for (const bar of container.querySelectorAll(".skeleton")) {
        expect(bar).toHaveClass("skeleton--still");
      }
      unmount();
    }
  });

  it("disables the send button when the prompt is empty", () => {
    render(<DraftThreadWorkspace {...baseProps} />);
    expect(screen.getByRole("button", { name: "Create thread" })).toBeDisabled();
  });

  it("enables the send button when the prompt has text", async () => {
    const user = userEvent.setup();
    render(<DraftThreadWorkspace {...baseProps} />);
    const textarea = screen.getByRole("textbox", { name: "First message" });
    await user.type(textarea, "Hello");
    expect(screen.getByRole("button", { name: "Create thread" })).toBeEnabled();
  });

  it("calls onCreateThread with trimmed prompt on send", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(<DraftThreadWorkspace {...baseProps} onCreateThread={onCreateThread} />);
    const textarea = screen.getByRole("textbox", { name: "First message" });
    await user.type(textarea, "  Hello world  ");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledWith("Hello world");
  });

  it("submits on Enter without Shift", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(<DraftThreadWorkspace {...baseProps} onCreateThread={onCreateThread} />);
    const textarea = screen.getByRole("textbox", { name: "First message" });
    await user.type(textarea, "Hello");
    await user.keyboard("{Enter}");
    expect(onCreateThread).toHaveBeenCalledWith("Hello");
  });

  it("calls onCancel on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<DraftThreadWorkspace {...baseProps} onCancel={onCancel} />);
    const textarea = screen.getByRole("textbox", { name: "First message" });
    await user.click(textarea);
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("switches Projects from the question without changing the words in the box or Environment", async () => {
    const user = userEvent.setup();
    const site = {
      ...projects[0],
      id: "00000000-0000-4000-8000-000000000114" as ProjectId,
      name: "Site",
      binding: { canonicalRoot: "/Users/example/Dev/Repos/site" },
    } as ProjectSummary;
    render(
      <DraftThreadWorkspace
        {...baseProps}
        branchName="feature/test"
        mode="code"
        projectId={checkoutProjectId}
        projectName="Octant"
        projects={[...projects, site]}
      />,
    );
    expect(screen.getByRole("heading", { name: "What should we build in Octant?" })).toBeVisible();
    const composer = screen.getByRole("textbox", { name: "First message" });
    await user.type(composer, "Half a thought");

    // Environment is the draft's one tool, and says where the thread will start.
    expect(
      Array.from(document.querySelectorAll("[data-dock-tool]"), (tool) =>
        tool.getAttribute("data-dock-tool"),
      ),
    ).toEqual(["environment"]);
    await user.click(screen.getByRole("button", { name: "Environment" }));
    const card = screen.getByRole("region", { name: "Environment details" });
    expect(within(card).getByText("This computer")).toBeVisible();
    expect(within(card).getByText("Octant")).toBeVisible();
    expect(within(card).getByText("~/Dev/Repos/octant")).toBeVisible();
    expect(within(card).getByText("feature/test")).toBeVisible();
    expect(within(card).getByText("New worktree")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Project: Octant" }));
    const list = await screen.findByRole("listbox", { name: "Project options" });
    await user.click(within(list).getByRole("option", { name: /Site/ }));
    expect(
      await screen.findByRole("heading", { name: "What should we build in Site?" }),
    ).toContainElement(screen.getByRole("button", { name: "Project: Site" }));
    // The composer stayed: the same box, holding the same words.
    expect(screen.getByRole("textbox", { name: "First message" })).toBe(composer);
    expect(composer).toHaveValue("Half a thought");
    expect(within(card).getByText("~/Dev/Repos/site")).toBeVisible();
  });

  it("keeps Environment open when the window's draft mounts again in another Project, until the draft goes", async () => {
    const user = userEvent.setup();
    const drafts = createNewTaskDrafts();
    const draft = (projectId: ProjectId, projectName: string) => (
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value={newThreadDraftScope("code")}>
          <DraftThreadWorkspace
            {...baseProps}
            mode="code"
            projectId={projectId}
            projectName={projectName}
          />
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>
    );
    const first = render(draft(checkoutProjectId, "Octant"));
    await user.click(screen.getByRole("button", { name: "Environment" }));
    expect(screen.getByRole("region", { name: "Environment details" })).toBeVisible();
    first.unmount();

    // A Project chosen from the composer moves the window, and every pane in
    // it mounts again.
    const second = render(draft("00000000-0000-4000-8000-000000000114" as ProjectId, "Site"));
    expect(screen.getByRole("region", { name: "Environment details" })).toBeVisible();
    second.unmount();

    // Kept, discarded or sent, the draft goes, and the next one starts closed.
    discardNewThreadDraft(drafts, "code");
    render(draft(checkoutProjectId, "Octant"));
    expect(screen.queryByRole("region", { name: "Environment details" })).toBeNull();
  });

  it("shows the Project in the question, and the branch and the access on the line under the box", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        projectId={checkoutProjectId}
        projects={[{ ...projects[0], id: checkoutProjectId, name: "my-repo" } as ProjectSummary]}
        projectName="my-repo"
        branchName="feature/test"
      />,
    );
    // The Project is named once: in the question, where its picker stands.
    expect(screen.getAllByText("my-repo")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "What should we build in my-repo?" })).toBeVisible();
    // A draft opened for a branch starts a worktree from it, and the Where chip says so.
    await user.click(screen.getByRole("button", { name: /^Where this thread works/ }));
    expect(screen.getByRole("button", { name: /^Start from/ })).toHaveTextContent("feature/test");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
      "Access: Ask first",
    );
  });

  it("forwards the access posture the code composer submitted with", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        projectId={checkoutProjectId}
        projects={projects}
        onCreateThread={onCreateThread}
      />,
    );

    await user.type(screen.getByRole("textbox", { name: "First message" }), "Plan this change");
    await user.click(screen.getByRole("button", { name: /^Access:/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Plan/ }));
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(onCreateThread).toHaveBeenCalledOnce();
    const forwarded = onCreateThread.mock.calls[0];
    expect(forwarded?.[0]).toBe("Plan this change");
    expect(forwarded?.[8]).toBe("plan");
    expect(forwarded?.[9]).toBe("current-session");
  });

  it.each(["chat", "code", "work"] as const)(
    "offers no Environment in the %s composer while only one host is known",
    (mode) => {
      render(
        <DraftThreadWorkspace
          {...baseProps}
          mode={mode}
          hosts={[
            {
              hostId: LOCAL_HOST_ID,
              displayName: "This Mac",
              health: "healthy",
              capabilities: ["chat", "work", "code"],
            },
          ]}
        />,
      );

      expect(screen.queryByTestId("host-selector")).not.toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: "Environment" })).not.toBeInTheDocument();
    },
  );

  it("keeps Environment choice visible and changeable for multi-host create", async () => {
    const user = userEvent.setup();
    const onSelectHost = vi.fn();
    const studio = "11111111-1111-4111-8111-111111111111" as never;
    render(
      <DraftThreadWorkspace
        {...baseProps}
        hosts={[
          {
            hostId: LOCAL_HOST_ID,
            displayName: "This Mac",
            health: "healthy",
            capabilities: ["chat", "work", "code"],
          },
          {
            hostId: studio,
            displayName: "Studio",
            health: "healthy",
            capabilities: ["chat", "work", "code"],
          },
        ]}
        lastSelectedHealthyHostId={studio}
        onSelectHost={onSelectHost}
        selectedHostId={studio}
        viewScope={{ kind: "all-hosts" }}
      />,
    );

    const combobox = screen.getByRole("combobox", { name: "Environment" });
    expect(combobox).toHaveTextContent(/Studio/);
    expect(screen.getByTestId("host-selector")).toHaveAttribute("data-host-id", String(studio));
    await user.click(combobox);
    await user.click(await screen.findByRole("option", { name: /This Mac/ }));
    expect(onSelectHost).toHaveBeenCalledWith(LOCAL_HOST_ID);
  });

  it("fixes destination host when creating inside an existing Project", () => {
    render(
      <DraftThreadWorkspace
        {...baseProps}
        fixedHostId={LOCAL_HOST_ID}
        hosts={[
          {
            hostId: LOCAL_HOST_ID,
            displayName: "This Mac",
            health: "healthy",
            capabilities: ["chat", "work", "code"],
          },
          {
            hostId: "11111111-1111-4111-8111-111111111111" as never,
            displayName: "Studio",
            health: "healthy",
            capabilities: ["chat", "work", "code"],
          },
        ]}
        projectId={"22222222-2222-4222-8222-222222222222" as never}
        projectName="Aurora"
        selectedHostId={LOCAL_HOST_ID}
      />,
    );
    expect(screen.getByRole("status", { name: "Environment: This Mac · Connected" })).toBeVisible();
    expect(
      screen.getByRole("status", { name: "Environment: This Mac · Connected" }).firstChild,
    ).toHaveClass("host-selector__environment-icon");
    expect(screen.queryByRole("combobox", { name: "Environment" })).not.toBeInTheDocument();
  });

  it("offers a server Project and, once chosen, the composer that thread can start in", async () => {
    const user = userEvent.setup();
    const serverId = "77777777-7777-4777-8777-777777777777" as ProjectId;
    const onSelectProject = vi.fn();
    const serverProjects = {
      projects: [{ projectId: serverId, name: "Service", location: "devbox:/home/build/service" }],
      folderProjects: [],
      refresh: () => undefined,
    };
    const { rerender } = render(
      <ServerCodeProjectsContext.Provider value={serverProjects}>
        <DraftThreadWorkspace
          {...baseProps}
          mode="code"
          projectId={checkoutProjectId}
          projects={projects}
          onSelectProject={onSelectProject}
        />
      </ServerCodeProjectsContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Project: Octant" }));
    await user.click(screen.getByRole("option", { name: /Service/ }));
    expect(onSelectProject).toHaveBeenCalledWith(serverId);

    rerender(
      <ServerCodeProjectsContext.Provider value={serverProjects}>
        <DraftThreadWorkspace
          {...baseProps}
          mode="code"
          projectId={serverId}
          projects={projects}
          onSelectProject={onSelectProject}
        />
      </ServerCodeProjectsContext.Provider>,
    );
    expect(screen.getByRole("button", { name: "Project: Service" })).toBeVisible();
    expect(screen.getByTitle("On a server: devbox:/home/build/service")).toBeVisible();
    // A server thread starts in its folder unless the person picks a worktree there.
    expect(screen.getByRole("button", { name: /^Where this thread works/ })).not.toHaveTextContent(
      "New worktree",
    );
    expect(screen.queryByText("That Project is unavailable. Pick another.")).toBeNull();
  });

  it("offers a folder Project on a server in a folder draft, and only there", async () => {
    const user = userEvent.setup();
    const serverId = "77777777-7777-4777-8777-777777777778" as ProjectId;
    const onSelectProject = vi.fn();
    const serverProjects = {
      projects: [],
      folderProjects: [
        {
          projectId: serverId,
          name: "Notes",
          location: "devbox:/home/build/notes",
          bindingRevisionId: "77777777-7777-4777-8777-777777777779" as never,
        },
      ],
      refresh: () => undefined,
    };
    const { rerender } = render(
      <ServerCodeProjectsContext.Provider value={serverProjects}>
        <DraftThreadWorkspace
          {...baseProps}
          mode="work"
          projects={projects}
          onSelectProject={onSelectProject}
        />
      </ServerCodeProjectsContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: /^Project/ }));
    await user.click(screen.getByRole("option", { name: /Notes/ }));
    expect(onSelectProject).toHaveBeenCalledWith(serverId);

    rerender(
      <ServerCodeProjectsContext.Provider value={serverProjects}>
        <DraftThreadWorkspace
          {...baseProps}
          mode="code"
          projectId={checkoutProjectId}
          projects={projects}
          onSelectProject={onSelectProject}
        />
      </ServerCodeProjectsContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Project: Octant" }));
    expect(screen.queryByRole("option", { name: /Notes/ })).toBeNull();
  });

  it("does not show branch for non-code modes", () => {
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="chat"
        projectName="Chat Project"
        branchName="main"
      />,
    );
    expect(screen.queryByText("Chat Project")).not.toBeInTheDocument();
    expect(screen.queryByText("main")).not.toBeInTheDocument();
  });

  it("shows an error message when provided", () => {
    render(<DraftThreadWorkspace {...baseProps} errorMessage="Something went wrong" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it.each(["chat", "work", "code"] as const)(
    "says a %s refusal again when Send meets the same one after it was dismissed",
    async (mode) => {
      const user = userEvent.setup();
      const refusal = "This computer cannot start a thread here.";
      // The window takes its last message back and refuses in one step.
      function Window() {
        const [error, setError] = useState<string>();
        return (
          <DraftThreadWorkspace
            {...baseProps}
            {...(error === undefined ? {} : { errorMessage: error })}
            mode={mode}
            onCreateThread={() => {
              setError(undefined);
              setError(refusal);
              return false;
            }}
            projects={projects}
            {...(mode === "chat"
              ? {}
              : { projectId: projects.find((project) => project.type === mode)?.id as ProjectId })}
          />
        );
      }
      render(<Window />);
      await user.type(screen.getByRole("textbox", { name: "First message" }), "Start this{Enter}");
      expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
      await user.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByRole("alert")).toBeNull();

      await user.type(screen.getByRole("textbox", { name: "First message" }), "{Enter}");
      expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
    },
  );

  it.each(["code", "work"] as const)(
    "preserves the %s first prompt and exposes retry plus Project choices after a failed first turn",
    async (mode) => {
      const user = userEvent.setup();
      const onCreateThread = vi.fn();
      const { rerender } = render(
        <DraftThreadWorkspace
          {...baseProps}
          mode={mode}
          onCreateThread={onCreateThread}
          projects={projects}
        />,
      );

      await user.type(screen.getByRole("textbox", { name: "First message" }), "Keep this draft");
      await user.click(screen.getByRole("button", { name: "Create thread" }));
      rerender(
        <DraftThreadWorkspace
          {...baseProps}
          errorMessage="The first turn was not created."
          mode={mode}
          onCreateThread={onCreateThread}
          projects={projects}
        />,
      );

      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Keep this draft");
      expect(screen.getByRole("button", { name: "Retry creating thread" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Project: Choose a Project" })).toBeVisible();
    },
  );

  it.each(["code", "work"] as const)(
    "shows an honest pending first-turn state for %s while retaining the draft",
    async (mode) => {
      const user = userEvent.setup();
      const onCancelFirstTurn = vi.fn();
      const { rerender } = render(
        <DraftThreadWorkspace {...baseProps} mode={mode} projects={projects} />,
      );
      await user.type(screen.getByRole("textbox", { name: "First message" }), "Pending draft");

      rerender(
        <DraftThreadWorkspace
          {...baseProps}
          creating
          mode={mode}
          onCancelFirstTurn={onCancelFirstTurn}
          pendingMessage="Checking the authoritative receipt…"
          projects={projects}
        />,
      );

      // The first turn's status is the pill under the box, with its Cancel.
      // It is shown for the whole first turn (one mount, one unmount per
      // creation) and carries an action, so it is named and not the line.
      const status = screen.getByRole("status", { name: "First-turn status" });
      expect(status).toHaveTextContent("Checking the authoritative receipt");
      const slot = status.closest(".composer-notices");
      expect(slot).toContainElement(screen.getByRole("button", { name: "Cancel first turn" }));
      expect(slot?.previousElementSibling).toBe(
        screen.getByRole("group", { name: "Where and how the thread runs" }),
      );
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Pending draft");
      await user.click(screen.getByRole("button", { name: "Cancel first turn" }));
      expect(onCancelFirstTurn).toHaveBeenCalledOnce();
    },
  );

  it.each(["code", "work"] as const)(
    "says the first turn is being prepared as a named quiet line for %s when there is nothing to cancel",
    (mode) => {
      render(
        <DraftThreadWorkspace
          {...baseProps}
          creating
          mode={mode}
          pendingMessage="Checking the authoritative receipt…"
          projects={projects}
        />,
      );

      // Passing by itself and with no action: the line, not the pill, and the
      // status region still carries its name.
      const status = screen.getByRole("status", { name: "First-turn status" });
      expect(status).toHaveTextContent("Checking the authoritative receipt…");
      expect(status.querySelector(".composer-progress__line")).not.toBeNull();
      expect(document.querySelector(".composer-notices")).toBeEmptyDOMElement();
      expect(screen.queryByRole("button", { name: "Cancel first turn" })).toBeNull();
    },
  );

  it.each(["chat", "code", "work"] as const)(
    "does not show a multi-model pool control for %s drafts",
    (mode) => {
      render(<DraftThreadWorkspace {...baseProps} mode={mode} projects={projects} />);
      expect(screen.queryByRole("button", { name: "Use multiple models" })).toBeNull();
    },
  );

  it("disables the textarea while creating", () => {
    render(<DraftThreadWorkspace {...baseProps} creating />);
    expect(screen.getByRole("textbox", { name: "First message" })).toBeDisabled();
  });

  it("keeps Set up a provider locked while a folderless draft is creating", () => {
    render(<DraftThreadWorkspace {...baseProps} creating onOpenSettings={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Set up a provider" })).toBeDisabled();
  });

  it.each([
    ["code", "Octant", "Knowledge"],
    ["work", "Knowledge", "Octant"],
  ] as const)(
    "lists only compatible saved Projects and Add Project from folder for %s",
    async (mode, compatible, incompatible) => {
      const user = userEvent.setup();
      render(<DraftThreadWorkspace {...baseProps} mode={mode} projects={projects} />);

      await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
      expect(screen.getByRole("option", { name: new RegExp(compatible) })).toBeVisible();
      expect(screen.queryByRole("option", { name: new RegExp(incompatible) })).toBeNull();
      expect(screen.getByRole("option", { name: "Add Project from folder…" })).toBeVisible();
      expect(screen.queryByRole("option", { name: "No folder" })).toBeNull();
    },
  );

  it("offers provider setup first, then one Project menu, and then names the Project in the question", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const onAttachFolder = vi.fn();
    const onOpenCheckoutSettings = vi.fn();
    const props = {
      ...baseProps,
      mode: "code" as const,
      defaultFolder: "/Users/ada/Octant",
      onAttachFolder,
      onOpenCheckoutSettings,
      onOpenSettings,
      onEnsureDefaultProject: vi.fn(async () => undefined),
      onCreateThread: vi.fn(),
    };
    const view = render(<DraftThreadWorkspace {...props} projects={[]} />);
    const provider = screen.getByRole("button", { name: "Set up a provider" });
    expect(provider).toHaveAttribute("data-variant", "default");
    expect(screen.getByRole("button", { name: "Project: Choose a Project" })).not.toHaveAttribute(
      "data-needed",
    );
    expect(screen.queryByRole("button", { name: "Add a folder" })).toBeNull();
    await user.type(
      screen.getByRole("textbox", { name: "First message" }),
      "Keep this draft{Enter}",
    );
    expect(screen.getByText(/Set up a provider before sending/)).toBeVisible();
    expect(screen.queryByText(/Choose a Project before sending/)).toBeNull();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Keep this draft");
    await user.click(provider);
    expect(onOpenSettings).toHaveBeenCalledOnce();

    const groups = modelPickerGroups();
    const hidden = groups.map((group) => ({ ...group, sections: [] }));
    view.rerender(<DraftThreadWorkspace {...props} projects={[]} providerGroups={hidden} />);
    expect(screen.getByText(/No model is available/)).toBeVisible();
    await user.clear(screen.getByRole("textbox", { name: "First message" }));
    view.rerender(<DraftThreadWorkspace {...props} projects={[]} providerGroups={groups} />);
    expect(screen.getByText(/Choose a Project before sending/)).toBeVisible();
    const selector = screen.getByRole("button", { name: "Project: Choose a Project" });
    // With a model at hand the Project is what is left to choose.
    expect(selector).toHaveAttribute("data-variant", "ghost");
    expect(selector).toHaveAttribute("data-needed");
    await user.click(selector);
    expect(screen.getByText(/A Git repository is required/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open Threads settings" }));
    expect(onOpenCheckoutSettings).toHaveBeenCalledOnce();
    await user.click(selector);
    await user.click(screen.getByRole("option", { name: "Add Project from folder…" }));
    expect(onAttachFolder).toHaveBeenCalledOnce();

    view.rerender(<DraftThreadWorkspace {...props} projects={projects} providerGroups={groups} />);
    await user.click(selector);
    await user.click(screen.getByRole("option", { name: /Octant/ }));
    expect(screen.getByRole("heading", { name: "What should we build in Octant?" })).toBeVisible();
    expect(screen.queryByText(/Choose a Project before sending/)).toBeNull();
    expect(props.onEnsureDefaultProject).not.toHaveBeenCalled();
    expect(props.onCreateThread).not.toHaveBeenCalled();
  });

  it("starts Code in the default folder once Code no longer needs a Git repository", async () => {
    const user = userEvent.setup();
    const onEnsureDefaultProject = vi.fn(async () => undefined);
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        projects={[]}
        defaultFolder="/Users/ada/Octant"
        checkoutDefaultFolderThreads
        onOpenCheckoutSettings={vi.fn()}
        onEnsureDefaultProject={onEnsureDefaultProject}
      />,
    );
    expect(screen.queryByText(/A Git repository is required/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    const row = screen.getByRole("option", { name: /^No Project/ });
    expect(row).not.toHaveAttribute("aria-disabled", "true");
    expect(row).toHaveTextContent("~/Octant/Code");
    await user.click(row);
    expect(onEnsureDefaultProject).toHaveBeenCalledWith("code");
  });

  it("starts at the access of the Project the draft names, and at none until it is known", () => {
    const [octant] = projects;
    const named = (id: string, own: object) =>
      ({ ...octant, id: id as ProjectId, name: id, ...own }) as ProjectSummary;
    const choices = [
      named("plain", {}),
      named("careful", { defaultPermissionMode: "plan" }),
      named("open", { defaultPermissionMode: "full-access" }),
    ];
    const draft = (
      projectId: string | undefined,
      settings: CheckoutSettings | null,
      listed = choices,
    ) => (
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        checkoutSettings={settings}
        projects={listed}
        {...(projectId === undefined ? {} : { projectId: projectId as ProjectId })}
        onCreateCheckoutThread={vi.fn()}
        onSelectProject={vi.fn()}
      />
    );
    const shown = () =>
      screen.queryByRole("button", { name: /^Access:/ })?.getAttribute("aria-label");
    const { rerender } = render(draft("careful", null));
    expect(shown()).toBeUndefined();
    rerender(draft("careful", checkoutSettings, []));
    expect(shown()).toBeUndefined();
    for (const [project, access] of [
      ["careful", "Access: Plan"],
      ["open", "Access: Full access"],
      ["plain", "Access: Ask first"],
      ["careful", "Access: Plan"],
      [undefined, "Access: Ask first"],
    ] as const) {
      rerender(draft(project, checkoutSettings));
      expect(shown()).toBe(access);
    }
  });

  it("keeps the draft and creates a private folder only on Send after clearing a checkout Project", async () => {
    const user = userEvent.setup();
    const onCreateCheckoutThread = vi.fn();
    const onCreateThread = vi.fn();
    const onEnsureDefaultProject = vi.fn();
    const provider = decodeProviderInstanceId("30000000-0000-4000-8000-000000000001");
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        projects={projects}
        projectId={checkoutProjectId}
        branchName="fix/search"
        providerGroups={modelPickerGroups()}
        selectedProviderInstanceId={provider}
        selectedModelId={decodeProviderModelId("claude-sonnet-4")}
        checkoutSettings={{ ...checkoutSettings, defaultPermissionPersistence: "project-default" }}
        defaultFolder="/Users/ada/Octant"
        checkoutDefaultFolderThreads
        codeScratchFolders
        onCreateCheckoutThread={onCreateCheckoutThread}
        onCreateThread={onCreateThread}
        onEnsureDefaultProject={onEnsureDefaultProject}
      />,
    );
    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Plan a search tool");
    await user.click(screen.getByRole("button", { name: /^Access:/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Plan/ }));
    expect(screen.getByRole("button", { name: /^Where this thread works/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Project: Octant" }));
    const row = screen.getByRole("option", { name: /^No Project/ });
    expect(row).toHaveTextContent("Start without a Project");
    await user.click(row);

    expect(screen.getByRole("button", { name: "Project: No Project" })).toHaveAttribute(
      "data-variant",
      "ghost",
    );
    expect(screen.queryByRole("button", { name: /^Where this thread works/ })).toBeNull();
    expect(screen.queryByText(/Choose a Project before sending/)).toBeNull();
    expect(screen.getByRole("textbox", { name: "First message" })).toBe(prompt);
    expect(prompt).toHaveValue("Plan a search tool");
    expect(screen.getByRole("button", { name: "Access: Plan" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Provider and model" })).toHaveTextContent(
      "Claude Sonnet 4",
    );
    expect(onCreateCheckoutThread).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() => expect(onCreateCheckoutThread).toHaveBeenCalledOnce());
    expect(onCreateCheckoutThread).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "Plan a search tool",
        scratch: true,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
        workspace: "current-checkout",
        baseBranchAssumed: true,
        worktreeSource: expect.objectContaining({ startFromOrigin: false }),
      }),
      undefined,
    );
    expect(onCreateThread).not.toHaveBeenCalled();
    expect(onEnsureDefaultProject).not.toHaveBeenCalled();
  });

  it("starts an ordinary thread when a coordinator's draft moves to No Project, which stays unavailable when Git is required", async () => {
    const user = userEvent.setup();
    const props = {
      ...baseProps,
      mode: "code" as const,
      projects,
      defaultFolder: "/Users/ada/Octant",
      codeScratchFolders: true,
      onCreateCheckoutThread: vi.fn(),
      onEnsureDefaultProject: vi.fn(),
    };
    const { rerender } = render(
      <DraftThreadWorkspace
        {...props}
        checkoutDefaultFolderThreads
        projectId={checkoutProjectId}
        coordinator={{ projectId: checkoutProjectId, onCancel: vi.fn() }}
      />,
    );
    expect(screen.getByRole("button", { name: "Coordinator" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Project: Octant" }));
    // A coordinator is a Project's thread, so leaving the Project turns it off.
    await user.click(screen.getByRole("option", { name: /^No Project/ }));
    expect(screen.queryByRole("button", { name: "Coordinator" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Limits/ })).toBeNull();

    rerender(<DraftThreadWorkspace {...props} checkoutDefaultFolderThreads={false} />);
    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    expect(screen.getByRole("option", { name: "No Project" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Start here{Enter}");
    expect(props.onCreateCheckoutThread).not.toHaveBeenCalled();
    expect(props.onEnsureDefaultProject).not.toHaveBeenCalled();
  });

  it("shows the default-folder child path without a doubled trailing separator", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        defaultFolder="/Users/ada/Octant/"
        mode="work"
        onEnsureDefaultProject={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    const row = screen.getByRole("option", { name: /^No Project/ });
    expect(row).toHaveTextContent("~/Octant/Work");
    expect(row.textContent ?? "").not.toContain("//Work");
  });

  it("lists Projects of the other kind and moves the draft to the one picked", async () => {
    const user = userEvent.setup();
    const onMoveToProject = vi.fn();
    const onSelectProject = vi.fn();
    const folderProject = projects.find((candidate) => candidate.type === "work");
    if (folderProject === undefined) throw new Error("Expected a folder Project fixture.");
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        onMoveToProject={onMoveToProject}
        onSelectProject={onSelectProject}
        projects={projects}
      />,
    );
    await user.click(screen.getByRole("button", { name: /^Project: / }));
    await user.click(screen.getByRole("option", { name: new RegExp(folderProject.name) }));
    expect(onMoveToProject).toHaveBeenCalledWith(folderProject.id);
    expect(onSelectProject).not.toHaveBeenCalled();
  });

  it("hides scratch Projects from the folder Project selector and submits No Project without calling ensure-default-project", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    const onEnsureDefaultProject = vi.fn();
    const scratchProjectId = "00000000-0000-4000-8000-000000000199" as ProjectId;
    const baseWorkProject = projects.find((candidate) => candidate.type === "work");
    if (baseWorkProject === undefined) throw new Error("Expected a Work project fixture.");
    const scratchProject: ProjectSummary = {
      ...baseWorkProject,
      id: scratchProjectId,
      name: "Hidden Scratch Thread",
      origin: "scratch",
      binding: { canonicalRoot: "/Users/example/Octant/Work/2026-12-11-hidden-scratch-thread" },
    };
    render(
      <DraftThreadWorkspace
        {...baseProps}
        defaultFolder="/Users/example/Octant"
        mode="work"
        onCreateThread={onCreateThread}
        onEnsureDefaultProject={onEnsureDefaultProject}
        projects={[...projects, scratchProject]}
        workScratchFolders
      />,
    );

    const selector = screen.getByRole("button", { name: "Project: No Project" });
    await user.click(selector);
    expect(screen.getByRole("option", { name: /Knowledge/ })).toBeVisible();
    expect(screen.queryByRole("option", { name: /Hidden Scratch Thread/ })).toBeNull();
    const noProjectOption = screen.getByRole("option", { name: /No Project/ });
    expect(noProjectOption).toHaveTextContent("Start without a Project");
    await user.click(noProjectOption);
    expect(onEnsureDefaultProject).not.toHaveBeenCalled();

    await user.type(
      screen.getByRole("textbox", { name: "First message" }),
      "Prepare notes for Monday",
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledWith("Prepare notes for Monday", undefined, [], []);
  });

  /**
   * The checkout Project habit is only worth storing if the surface a user
   * actually reaches consumes it. These pin the reachable draft composer to
   * the persisted value and keep a one-thread override from rewriting it.
   */
  const habitProjects = (workspace?: "managed-worktree" | "current-checkout") =>
    projects.map((candidate) =>
      candidate.type === "code" && workspace !== undefined
        ? ({ ...candidate, newThreadWorkspace: workspace } as ProjectSummary)
        : candidate,
    );

  async function submitCheckoutDraft(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    await user.click(screen.getByRole("option", { name: /Octant/ }));
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Fix search");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
  }

  it("starts a new checkout thread in the Project's stored managed-worktree habit", async () => {
    const user = userEvent.setup();
    const onCreateCheckoutThread = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        onCreateCheckoutThread={onCreateCheckoutThread}
        projects={habitProjects("managed-worktree")}
      />,
    );

    await submitCheckoutDraft(user);

    expect(onCreateCheckoutThread).toHaveBeenCalledWith(
      expect.objectContaining({ workspace: "managed-worktree", worktreeFromDefault: true }),
      checkoutProjectId,
    );
  });

  it("keeps a confirmed plain Project in its folder despite a remembered worktree", async () => {
    const user = userEvent.setup();
    const onCreateCheckoutThread = vi.fn();
    const id = decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`);
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        projectId={checkoutProjectId}
        projects={habitProjects("managed-worktree").map((project) =>
          project.type === "code"
            ? { ...project, workingFolders: [{ id, kind: "main" as const, label: "Main folder" }] }
            : project,
        )}
        codeExecute={async (command) =>
          command.kind === "get-worktree-remote-facts"
            ? {
                kind: "worktree-remote-facts-retrieved",
                projectId: command.projectId,
                facts: { remotes: [] },
                plainFolder: true,
              }
            : undefined
        }
        onCreateCheckoutThread={onCreateCheckoutThread}
      />,
    );

    expect(await screen.findByRole("button", { name: /^Working folder:/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Where this thread works/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Environment" }));
    const card = screen.getByRole("region", { name: "Environment details" });
    expect(within(card).getByText("Octant")).toBeVisible();
    expect(within(card).queryByText(/Current branch|New worktree/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Environment" }));
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Edit notes");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateCheckoutThread).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace: "current-checkout",
        workingFolder: { workingFolderId: id, workingDirectory: "." },
        worktreeSource: expect.objectContaining({ startFromOrigin: false }),
      }),
      checkoutProjectId,
    );
  });

  it("binds the current checkout for a Project with no stored habit", async () => {
    const user = userEvent.setup();
    const onCreateCheckoutThread = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        onCreateCheckoutThread={onCreateCheckoutThread}
        projects={habitProjects()}
      />,
    );

    await submitCheckoutDraft(user);

    expect(onCreateCheckoutThread).toHaveBeenCalledWith(
      expect.objectContaining({ workspace: "current-checkout" }),
      checkoutProjectId,
    );
  });

  it("uses a connected GitHub Project identity for the first checkout thread", async () => {
    const user = userEvent.setup();
    const onCreateCheckoutThread = vi.fn();
    const connectedProjects = projects.map((candidate) =>
      candidate.type === "code"
        ? ({
            ...candidate,
            connectedRepository: { host: "github.com", owner: "acme", repository: "octant" },
          } as ProjectSummary)
        : candidate,
    );
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        onCreateCheckoutThread={onCreateCheckoutThread}
        projects={connectedProjects}
      />,
    );

    await submitCheckoutDraft(user);

    expect(onCreateCheckoutThread).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryTarget: expect.objectContaining({ proposedBaseRepository: "acme/octant" }),
      }),
      checkoutProjectId,
    );
  });

  it("lets one thread override the habit without asking to rewrite the Project", async () => {
    const user = userEvent.setup();
    const onCreateCheckoutThread = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        codeScratchFolders
        onCreateCheckoutThread={onCreateCheckoutThread}
        projects={habitProjects("managed-worktree")}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Project: No Project" }));
    await user.click(screen.getByRole("option", { name: /Octant/ }));
    const workspace = screen.getByRole("button", { name: /^Where this thread works/ });
    expect(workspace).toHaveTextContent("New worktree");
    await user.click(workspace);
    await user.click(await screen.findByRole("radio", { name: /This checkout/ }));
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Fix search");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(onCreateCheckoutThread).toHaveBeenCalledWith(
      expect.objectContaining({ workspace: "current-checkout" }),
      checkoutProjectId,
    );
    expect(onCreateCheckoutThread.mock.calls[0]?.[0]).not.toHaveProperty("scratch");
  });

  it("keeps the checkout draft without creating a task while its visible working subfolder is invalid", async () => {
    const user = userEvent.setup();
    const onCreateCheckoutThread = vi.fn();
    const onCreateThread = vi.fn();
    const main = decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`);
    const withFolders = projects.map((project) =>
      project.type === "code"
        ? {
            ...project,
            workingFolders: [{ id: main, label: "Main folder", kind: "main" as const }],
          }
        : project,
    );
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        projectId={checkoutProjectId}
        projects={withFolders}
        onCreateThread={onCreateThread}
        onCreateCheckoutThread={onCreateCheckoutThread}
      />,
    );
    const draft = screen.getByRole("textbox", { name: "First message" });
    await user.type(draft, "Fix search without losing this draft");
    await user.click(screen.getByRole("button", { name: /^Where this thread works/ }));
    // The subfolder is edited in a pop-out beside the menu's row.
    await user.click(screen.getByRole("button", { name: /^Subfolder/ }));
    const subfolder = await screen.findByLabelText("Subfolder");
    await user.clear(subfolder);
    await user.type(subfolder, "src");
    await user.clear(subfolder);
    await user.type(subfolder, "../outside");
    expect(screen.getByRole("alert")).toHaveTextContent("relative subfolder without ..");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create thread" })).toBeEnabled(),
    );
    expect(onCreateCheckoutThread).not.toHaveBeenCalled();
    expect(onCreateThread).not.toHaveBeenCalled();
    expect(draft).toHaveValue("Fix search without losing this draft");
    // The chip says in words that the subfolder is refused, and the field
    // still holds what was typed.
    const chip = screen.getByRole("button", { name: /^Where this thread works/ });
    expect(chip).toHaveTextContent("Subfolder not usable");
    // The menu is closed; the rejected entry is still there when the
    // Subfolder pop-out opens again.
    expect(chip).toHaveAttribute("aria-expanded", "false");
    await user.click(chip);
    await user.click(screen.getByRole("button", { name: /^Subfolder/ }));
    const reopened = await screen.findByLabelText("Subfolder");
    expect(reopened).toHaveValue("../outside");

    await user.clear(reopened);
    await user.type(reopened, "docs");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() => expect(onCreateCheckoutThread).toHaveBeenCalledOnce());
    expect(onCreateCheckoutThread).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "Fix search without losing this draft",
        workingFolder: { workingFolderId: main, workingDirectory: "docs" },
      }),
      checkoutProjectId,
    );
  });

  it("keeps the approved folder editable and rejected paths blocked when developer controls are hidden", async () => {
    const user = userEvent.setup();
    const onCreateCheckoutThread = vi.fn();
    const main = decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`);
    const extra = decodeProjectWorkingFolderId(`folder_${"b".repeat(64)}`);
    const withFolders = projects.map((project) =>
      project.type === "code"
        ? {
            ...project,
            workingFolders: [
              { id: main, label: "Main folder", kind: "main" as const },
              { id: extra, label: "Shared notes", kind: "extra" as const },
            ],
          }
        : project,
    );
    const view = render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="code"
        projectId={checkoutProjectId}
        projects={withFolders}
        onCreateCheckoutThread={onCreateCheckoutThread}
      />,
    );
    try {
      await user.type(screen.getByRole("textbox", { name: "First message" }), "Revise the brief");
      await user.click(screen.getByRole("button", { name: /^Where this thread works/ }));
      await user.click(screen.getByRole("button", { name: /^Subfolder/ }));
      const subfolder = await screen.findByLabelText("Subfolder");
      await user.clear(subfolder);
      await user.type(subfolder, "../outside");
      await act(async () => {
        await setProjectDeveloperControls(checkoutProjectId, false);
      });
      expect(screen.queryByRole("button", { name: /^Where this thread works/ })).toBeNull();
      const chip = screen.getByRole("button", { name: /^Working folder:/ });
      expect(chip).toHaveTextContent("not usable");
      await user.click(screen.getByRole("button", { name: "Create thread" }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Create thread" })).toBeEnabled(),
      );
      expect(onCreateCheckoutThread).not.toHaveBeenCalled();
      await user.click(chip);
      const field = await screen.findByLabelText("Subfolder within working folder");
      expect(field).toHaveValue("../outside");
      await user.click(screen.getByRole("combobox", { name: "Thread working folder" }));
      await user.click(await screen.findByRole("option", { name: "Shared notes" }));
      const selected = screen.getByLabelText("Subfolder within working folder");
      await user.clear(selected);
      await user.type(selected, "drafts");
      expect(chip).toHaveTextContent("Shared notes / drafts");
      await user.click(screen.getByRole("button", { name: "Create thread" }));
      await waitFor(() =>
        expect(onCreateCheckoutThread).toHaveBeenCalledWith(
          expect.objectContaining({
            prompt: "Revise the brief",
            workspace: "current-checkout",
            workingFolder: { workingFolderId: extra, workingDirectory: "drafts" },
          }),
          checkoutProjectId,
        ),
      );
    } finally {
      view.unmount();
      await setProjectDeveloperControls(checkoutProjectId, true);
    }
  });

  it("shows the approved working choice and submits its identity with the unchanged folder draft", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    const main = decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`);
    const extra = decodeProjectWorkingFolderId(`folder_${"b".repeat(64)}`);
    const withFolders = projects.map((project) =>
      project.type === "work"
        ? {
            ...project,
            workingFolders: [
              { id: main, label: "Main folder", kind: "main" as const },
              { id: extra, label: "Shared notes 日本語", kind: "extra" as const },
            ],
          }
        : project,
    );
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="work"
        projectId={folderProjectId}
        projects={withFolders}
        onCreateThread={onCreateThread}
      />,
    );
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Draft brief");
    await user.click(screen.getByRole("button", { name: /^Working folder:/ }));
    await user.click(await screen.findByRole("combobox", { name: "Thread working folder" }));
    await user.click(await screen.findByRole("option", { name: "Shared notes 日本語" }));
    await user.clear(screen.getByLabelText("Subfolder within working folder"));
    await user.type(screen.getByLabelText("Subfolder within working folder"), "資料 folder");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread.mock.calls[0]?.[0]).toBe("Draft brief");
    expect(onCreateThread.mock.calls[0]?.[12]).toEqual({
      workingFolderId: extra,
      workingDirectory: "資料 folder",
    });
  });
  it("submits the saved Project selected inline without opening a picker", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="work"
        onCreateThread={onCreateThread}
        projects={projects}
      />,
    );

    await user.type(screen.getByRole("textbox", { name: "First message" }), "Draft brief");
    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    await user.click(screen.getByRole("option", { name: /Knowledge/ }));
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(onCreateThread).toHaveBeenCalledWith("Draft brief", folderProjectId, [], []);
  });

  it("returns from authenticated-web Add folder to the unchanged checkout draft and settings", async () => {
    const user = userEvent.setup();
    const createdProjectId = "00000000-0000-4000-8000-000000000113" as ProjectId;
    const folderBrowseClient: FolderBrowseClient = {
      browse: vi.fn(async () => ({
        candidates: [
          {
            candidateId: "00000000-0000-4000-8000-000000000114" as never,
            displayName: "new-repository",
            isGitRepository: true,
            isSelectable: true,
          },
        ],
        breadcrumbs: [{ label: "Repos" }],
        hasMore: false,
        browsedAt: "2026-07-28T12:00:00.000Z" as never,
      })),
      select: vi.fn(async () => ({
        receiptId: "R".repeat(43),
        displayName: "new-repository",
        selectedAt: "2026-07-28T12:00:01.000Z" as never,
      })),
    };
    const onCreateProject = vi.fn(async () => createdProjectId);

    render(
      <DraftThreadWorkspace
        {...baseProps}
        folderBrowseClient={folderBrowseClient}
        hostId={LOCAL_HOST_ID}
        mode="code"
        onCreateProject={onCreateProject}
        projects={projects}
      />,
    );

    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Keep this exact prompt");
    await user.click(screen.getByRole("button", { name: /^Access:/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Full access/ }));
    await user.click(await screen.findByRole("button", { name: "Use Full access" }));

    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    await user.click(screen.getByRole("option", { name: "Add Project from folder…" }));
    await user.click(await screen.findByRole("button", { name: "Select" }));

    expect(onCreateProject).toHaveBeenCalledWith("code", "new-repository", "R".repeat(43), true);
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
      "Keep this exact prompt",
    );
    expect(screen.getByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
      "Access: Full access",
    );
    expect(screen.getByRole("button", { name: "Project: new-repository" })).toBeVisible();
  });

  const GITHUB_RECEIPT = "R".repeat(43);
  const GITHUB_DIGEST = "a".repeat(64);

  function makeGithubClient(
    overrides: {
      readonly snapshot?: import("@octant/contracts").GithubAuthenticationSnapshot;
    } = {},
  ): GithubClient {
    const page: GithubCatalogueReadResponse = {
      kind: "repositories",
      page: {
        rows: [
          {
            nodeId: "R_node1",
            owner: "octant",
            name: "atlas-docs",
            visibility: "private",
            defaultBranch: "development",
            viewerPermission: "admin",
            capabilities: [],
          },
        ],
        sort: "pushed-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    } as GithubCatalogueReadResponse;
    return {
      authenticationSnapshot: vi.fn(async () => {
        if (overrides.snapshot !== undefined) return overrides.snapshot;
        throw new Error("not used");
      }),
      executeAuthenticationCommand: vi.fn(async () => {
        throw new Error("not used");
      }),
      readCatalogue: vi.fn(async (request) =>
        request.kind === "recent-repositories"
          ? ({ kind: "recent-repositories", rows: [] } as never)
          : page,
      ),
      recordRecentRepository: vi.fn(
        async () => ({ kind: "recent-repositories", rows: [] }) as never,
      ),
    };
  }

  function githubOperation(overrides: Partial<GithubCloneOperation>): GithubCloneOperation {
    return {
      requestId: "00000000-0000-4000-8000-000000000201",
      state: "awaiting-confirmation",
      mode: "clone",
      repository: {
        nodeId: "R_node1",
        owner: "octant",
        name: "atlas-docs",
        visibility: "private",
        defaultBranch: "development",
      },
      destination: {
        inventoryPath: "/home/user/Octant/Repositories",
        destinationPath: "/home/user/Octant/Repositories/github.com/octant/atlas-docs",
        digest: GITHUB_DIGEST,
      },
      version: 1,
      requestedAt: "2026-08-11T12:00:00.000Z",
      updatedAt: "2026-08-11T12:00:00.000Z",
      ...overrides,
    } as GithubCloneOperation;
  }

  function makeGithubCloneClient(): GithubCloneClient {
    return {
      execute: vi.fn(async (command) => {
        if (command.kind === "request-clone") {
          return {
            kind: "operation",
            operation: githubOperation({ requestId: command.requestId }),
          } as GithubCloneCommandResponse;
        }
        return {
          kind: "operation",
          operation: githubOperation({
            requestId: (command as { requestId: string }).requestId,
            state: "completed",
            bindingIssued: true,
          }),
          binding: { receiptId: GITHUB_RECEIPT, projectType: "code", expiresAt: 9_999_999_999 },
        } as GithubCloneCommandResponse;
      }),
      listOperations: vi.fn(async () => ({ operations: [] })),
    };
  }

  it("keeps Project in the strip and offers GitHub inside the Project menu", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        githubClient={makeGithubClient()}
        githubCloneClient={makeGithubCloneClient()}
        mode="code"
        onCreateProject={vi.fn(async () => checkoutProjectId)}
        projects={projects}
      />,
    );

    expect(screen.queryByTestId("host-selector")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "GitHub repository" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    expect(screen.getByRole("option", { name: "Add Project from folder…" })).toBeVisible();
    expect(
      screen.getByRole("option", { name: "Add Project from GitHub repository…" }),
    ).toBeVisible();
  });

  it("keeps another folder reachable from the Project control after Code creation is refused", async () => {
    const user = userEvent.setup();
    const onCreateProject = vi.fn(async () => checkoutProjectId);
    render(
      <DraftThreadWorkspace
        {...baseProps}
        errorMessage="This Project folder has no Git checkout."
        mode="code"
        onCreateProject={onCreateProject}
        projectId={checkoutProjectId}
        projects={projects}
      />,
    );

    const project = screen.getByRole("button", { name: "Project: Octant" });
    expect(screen.getByRole("heading", { level: 1 })).toContainElement(project);

    await user.click(project);
    await user.click(screen.getByRole("option", { name: "Add Project from folder…" }));
    expect(screen.getByRole("dialog", { name: "Add Project" })).toBeVisible();
  });

  it("omits Add Project from GitHub when the GitHub clients are unavailable", async () => {
    const user = userEvent.setup();
    render(<DraftThreadWorkspace {...baseProps} mode="code" projects={projects} />);
    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    expect(screen.getByRole("option", { name: "Add Project from folder…" })).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "Add Project from GitHub repository…" }),
    ).toBeNull();
  });

  it("omits Add Project from GitHub when the GitHub plugin is not effective", async () => {
    const user = userEvent.setup();
    // The clients are present, so only the plugin gate can keep the managed
    // clone flow out of the menu.
    render(
      <DraftThreadWorkspace
        {...baseProps}
        githubClient={makeGithubClient()}
        githubCloneClient={makeGithubCloneClient()}
        githubPluginEnabled={false}
        mode="code"
        onCreateProject={vi.fn(async () => checkoutProjectId)}
        projects={projects}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    expect(screen.getByRole("option", { name: "Add Project from folder…" })).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "Add Project from GitHub repository…" }),
    ).toBeNull();
  });

  it("onboards a GitHub repository into a new bound checkout Project selected in the composer", async () => {
    const user = userEvent.setup();
    const createdProjectId = "00000000-0000-4000-8000-000000000115" as ProjectId;
    const onCreateProject = vi.fn(async () => createdProjectId);
    render(
      <DraftThreadWorkspace
        {...baseProps}
        githubClient={makeGithubClient()}
        githubCloneClient={makeGithubCloneClient()}
        mode="code"
        onCreateProject={onCreateProject}
        projects={projects}
      />,
    );

    await user.type(screen.getByRole("textbox", { name: "First message" }), "Keep this draft");
    await user.click(screen.getByRole("button", { name: "Project: Choose a Project" }));
    await user.click(screen.getByRole("option", { name: "Add Project from GitHub repository…" }));
    // The catalogue loads lazily, which passed the 1 s default in a full run.
    await user.click(await screen.findByText("octant/atlas-docs", {}, { timeout: 5_000 }));
    await user.click(await screen.findByRole("button", { name: "Clone repository" }));

    await waitFor(() =>
      expect(onCreateProject).toHaveBeenCalledWith("code", "atlas-docs", GITHUB_RECEIPT),
    );
    await user.click(await screen.findByRole("button", { name: "Done" }));

    // The new Project becomes the composer's Project selection, and the
    // draft prompt survives the whole onboarding round trip.
    expect(screen.getByRole("button", { name: "Project: atlas-docs" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Keep this draft");
  });

  it("lists GitHub repositories in Create from when issues-read is available", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        githubClient={makeGithubClient({
          snapshot: {
            state: "ready",
            account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
            capabilities: [
              { kind: "repository-catalogue", available: true },
              { kind: "issues-read", available: true },
              { kind: "pull-requests-read", available: true },
              { kind: "projects-read", available: true },
            ],
          },
        })}
      />,
    );
    await chooseFromPlus(user, "Create from…");
    expect(await screen.findByText("octant/atlas-docs", {}, { timeout: 5_000 })).toBeVisible();
    // One source is no choice, so no tab names it.
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("offers a tab for each source of Create from when there are more than one", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        githubClient={makeGithubClient({
          snapshot: {
            state: "ready",
            account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
            capabilities: [{ kind: "issues-read", available: true }],
          },
        })}
        linearClient={makeLinearClient()}
        linearPluginEnabled={true}
      />,
    );
    await chooseFromPlus(user, "Create from…");
    await user.click(await screen.findByRole("tab", { name: "Linear" }));
    expect(screen.getByRole("tab", { name: "GitHub" })).toBeVisible();
    expect(
      await screen.findByRole("button", { name: /ENG-12 Browse issues in the workspace/ }),
    ).toBeVisible();
  });

  it("hides Create from when the GitHub plugin is disabled", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        githubClient={makeGithubClient({
          snapshot: {
            state: "ready",
            account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
            capabilities: [{ kind: "issues-read", available: true }],
          },
        })}
        githubPluginEnabled={false}
      />,
    );
    expect(await plusMenuRows(user)).not.toContain("Create from…");
  });

  it("hides Create from when issues-read is unavailable", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        githubClient={makeGithubClient({
          snapshot: { state: "unauthorized", capabilities: [] },
        })}
      />,
    );
    await waitFor(async () => expect(await plusMenuRows(user)).not.toContain("Create from…"));
  });

  it("lists Linear issues in Create from when list-issues is available", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        linearClient={makeLinearClient()}
        linearPluginEnabled={true}
      />,
    );
    await chooseFromPlus(user, "Create from…");
    expect(
      await screen.findByRole("button", { name: /ENG-12 Browse issues in the workspace/ }),
    ).toBeVisible();
  });

  it("hides Create from when the Linear plugin is disabled even if a client exists", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        linearClient={makeLinearClient()}
        linearPluginEnabled={false}
      />,
    );
    expect(await plusMenuRows(user)).not.toContain("Create from…");
  });

  it("attaches only a Linear node id when creating from a Linear issue", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        linearClient={makeLinearClient()}
        linearPluginEnabled={true}
        onCreateThread={onCreateThread}
      />,
    );
    await chooseFromPlus(user, "Create from…");
    await user.click(
      await screen.findByRole("button", { name: /ENG-12 Browse issues in the workspace/ }),
    );
    await user.clear(screen.getByRole("textbox", { name: "First message" }));
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Start from Linear");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledWith(
      "Start from Linear",
      undefined,
      undefined,
      undefined,
      undefined,
      { id: "11111111-1111-4111-8111-111111111111" },
    );
  });

  it("starts from a Linear issue Home handed over, taking it once", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    const onPendingCreateFromConsumed = vi.fn();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        codeHome={{
          pendingCreateFrom: {
            kind: "linear",
            request: { id: "11111111-1111-4111-8111-111111111111" },
            label: "ENG-12",
          },
          onPendingCreateFromConsumed,
        }}
        linearClient={makeLinearClient()}
        linearPluginEnabled={true}
        onCreateThread={onCreateThread}
      />,
    );
    expect(await screen.findByText("ENG-12")).toBeVisible();
    expect(onPendingCreateFromConsumed).toHaveBeenCalledTimes(1);
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Start from Linear");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledWith(
      "Start from Linear",
      undefined,
      undefined,
      undefined,
      undefined,
      { id: "11111111-1111-4111-8111-111111111111" },
    );
  });

  it("starts a folder thread from a terminal session picked from Create from", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    const fetch = vi.fn(async () =>
      Response.json({
        sessions: [
          {
            provider: "codex",
            sessionId: "019f6f43-f063-7df2-8216-515b7f7bfe9a",
            title: "Changelog for ops@builder",
            updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetch);
    try {
      const draft = (
        <DraftThreadWorkspace
          {...baseProps}
          mode="work"
          onCreateThread={onCreateThread}
          projectId={folderProjectId}
          projects={projects}
          serverUrl="http://127.0.0.1:4000"
          windowCapability="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        />
      );
      const { rerender } = render(
        <TranscriptDisplayMaskContext value={{ enabled: false }}>
          {draft}
        </TranscriptDisplayMaskContext>,
      );
      await chooseFromPlus(user, "Create from…");
      await user.click(
        await screen.findByRole("button", { name: /Changelog for ops@builder.*Codex · 2h ago/ }),
      );
      expect(screen.getByText("Codex: Changelog for ops@builder")).toBeVisible();
      rerender(
        <TranscriptDisplayMaskContext value={{ enabled: true }}>
          {draft}
        </TranscriptDisplayMaskContext>,
      );
      const selected = screen.getByRole("button", {
        name: "Starts from Codex: Changelog for ••••, change",
      });
      expect(selected).toHaveTextContent("Codex: Changelog for ••••");
      expect(selected).toHaveAttribute("title", "Starts from Codex: Changelog for ••••, change");
      expect(document.body.innerHTML).not.toContain("ops@builder");
      await user.click(screen.getByRole("button", { name: "Create thread" }));

      expect(fetch).toHaveBeenCalledWith(
        new URL("http://127.0.0.1:4000/api/terminal-sessions/list"),
        expect.objectContaining({ body: JSON.stringify({ projectId: folderProjectId }) }),
      );
      expect(onCreateThread).toHaveBeenCalledWith(
        "Continue where this session left off.",
        folderProjectId,
        [],
        [],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        {
          provider: "codex",
          sessionId: "019f6f43-f063-7df2-8216-515b7f7bfe9a",
          continuation: "text-handoff",
        },
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("prefills the prompt when a Linear issue is picked from Create from", async () => {
    const user = userEvent.setup();
    render(
      <DraftThreadWorkspace
        {...baseProps}
        linearClient={makeLinearClient()}
        linearPluginEnabled={true}
      />,
    );
    await chooseFromPlus(user, "Create from…");
    await user.click(
      await screen.findByRole("button", { name: /ENG-12 Browse issues in the workspace/ }),
    );
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Work on ENG-12: Browse issues in the workspace",
      ),
    );
  });

  it("keeps a Create from selection after Settings remounts the draft", async () => {
    const user = userEvent.setup();
    const drafts = createNewTaskDrafts();
    const onCreateThread = vi.fn();
    const view = (
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value="thread.text:pane:pane">
          <DraftThreadWorkspace
            {...baseProps}
            linearClient={makeLinearClient()}
            linearPluginEnabled={true}
            onCreateThread={onCreateThread}
          />
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>
    );
    const rendered = render(view);
    await chooseFromPlus(user, "Create from…");
    await user.click(
      await screen.findByRole("button", { name: /ENG-12 Browse issues in the workspace/ }),
    );
    expect(screen.getByText("ENG-12")).toBeVisible();

    rendered.unmount();
    render(view);

    expect(await screen.findByText("ENG-12")).toBeVisible();
    await user.clear(screen.getByRole("textbox", { name: "First message" }));
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Keep the issue");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledWith(
      "Keep the issue",
      undefined,
      undefined,
      undefined,
      undefined,
      { id: "11111111-1111-4111-8111-111111111111" },
    );
  });
});

describe("Folderless draft reasoning", () => {
  it("submits the reasoning level chosen before the first message", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    const providerId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000001");
    const modelId = decodeProviderModelId("reasoning-model");
    const { rerender } = render(
      <DraftThreadWorkspace
        {...baseProps}
        onCreateThread={onCreateThread}
        selectedProviderInstanceId={providerId}
        selectedModelId={modelId}
        providerGroups={[
          {
            instance: decodeProviderInstance({
              id: providerId,
              displayName: "Codex",
              driverKind: "codex",
              configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
              enabled: true,
              environmentPolicy: "inherit-host",
              version: 1,
              createdAt: "2026-09-16T00:00:00.000Z",
              updatedAt: "2026-09-16T00:00:00.000Z",
            }),
            runtime: "provider",
            readiness: "ready",
            driverLabel: "Codex",
            endpointHost: undefined,
            executionHost: "This computer",
            sections: [
              {
                id: "all-models",
                label: "Models",
                models: [
                  {
                    badges: [],
                    toolCapable: true,
                    model: {
                      id: modelId,
                      displayName: "Reasoning model",
                      source: "discovered",
                      verification: "verified",
                      reasoning: "supported",
                      inputModalities: ["text"],
                      options: [
                        {
                          kind: "selection",
                          id: "effort",
                          displayName: "Effort",
                          values: ["low", "high"],
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effort = await screen.findByRole("group", { name: "Effort" });
    const high = within(effort).getByRole("button", { name: "High" });
    await user.click(high);
    expect(high).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Hello");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread.mock.calls[0]?.[10]).toEqual({ effort: "high" });

    onCreateThread.mockClear();
    rerender(
      <DraftThreadWorkspace
        {...baseProps}
        onCreateThread={onCreateThread}
        selectedProviderInstanceId={providerId}
        selectedModelId={decodeProviderModelId("other-model")}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledExactlyOnceWith("Hello");
    onCreateThread.mockClear();
    rerender(
      <DraftThreadWorkspace
        {...baseProps}
        onCreateThread={onCreateThread}
        selectedProviderInstanceId={providerId}
        selectedModelId={modelId}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledExactlyOnceWith("Hello");
  });

  it("⌘↩ on a folderless draft starts the thread with its Project and leaves a fresh draft in that Project", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn<DraftThreadWorkspaceProps["onCreateThread"]>((...args) => {
      args[13]?.report({
        status: "started",
        threadId: `chat-${String(onCreateThread.mock.calls.length)}`,
      });
      return true;
    });
    render(
      <DraftThreadWorkspace
        {...baseProps}
        mode="chat"
        onCreateThread={onCreateThread}
        projectId={memoryProjectId}
        projectName="Audit Chat"
        projects={projects}
        startsInBackground
      />,
    );

    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "First chat question");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(1));
    expect(onCreateThread.mock.calls[0]?.[0]).toBe("First chat question");
    expect(onCreateThread.mock.calls[0]?.[1]).toBe(memoryProjectId);
    expect(onCreateThread.mock.calls[0]?.[13]).toMatchObject({ report: expect.any(Function) });
    expect(prompt).toHaveValue("");
    expect(screen.getByRole("button", { name: "Project: Audit Chat" })).toBeVisible();
    await waitFor(() => expect(noticePill()).toHaveTextContent("Thread started"));

    // Normal Send still omits the stay callback so the window navigates to the thread.
    await user.type(prompt, "Open this chat");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledTimes(2);
    expect(onCreateThread).toHaveBeenLastCalledWith("Open this chat");
  });

  it("forwards startsInBackground on folder drafts and passes stay with the Create from source once", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn<DraftThreadWorkspaceProps["onCreateThread"]>((...args) => {
      args[13]?.report({
        status: "started",
        threadId: `work-${String(onCreateThread.mock.calls.length)}`,
      });
      return true;
    });
    render(
      <DraftThreadWorkspace
        {...baseProps}
        codeHome={{
          pendingCreateFrom: {
            kind: "linear",
            request: { id: "lin-1" },
            label: "ENG-42",
          },
          onPendingCreateFromConsumed: vi.fn(),
        }}
        mode="work"
        onCreateThread={onCreateThread}
        projectId={folderProjectId}
        projectName="Knowledge"
        projects={projects}
        startsInBackground
      />,
    );

    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Work on ENG-42");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(1));
    expect(onCreateThread.mock.calls[0]?.[0]).toBe("Work on ENG-42");
    expect(onCreateThread.mock.calls[0]?.[1]).toBe(folderProjectId);
    expect(onCreateThread.mock.calls[0]?.[5]).toEqual({ id: "lin-1" });
    expect(onCreateThread.mock.calls[0]?.[13]).toMatchObject({ report: expect.any(Function) });
    expect(prompt).toHaveValue("");

    await user.type(prompt, "Unrelated work task");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(2));
    expect(onCreateThread.mock.calls[1]?.[5]).toBeUndefined();
    expect(onCreateThread.mock.calls[1]?.[13]).toMatchObject({ report: expect.any(Function) });
  });
});
