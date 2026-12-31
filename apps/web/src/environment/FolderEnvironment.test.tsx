import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import {
  decodeThreadId,
  decodeFolderThreadBootstrap,
  decodeProjectId,
  decodeWorkspaceTab,
  decodeWorkspaceTabId,
  type ProjectSummary,
  type WorkspaceTab,
} from "@octant/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeProjectExtraFolder } from "@octant/contracts/projects";
import { describe, expect, it, vi } from "vitest";
import { FolderEnvironment } from "./FolderEnvironment";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const threadId = decodeThreadId("00000000-0000-4000-8000-000000000701");
const tabId = decodeWorkspaceTabId("30000000-0000-4000-8000-00000000000b");

function workTab(): Extract<WorkspaceTab, { readonly kind: "thread"; readonly mode: "work" }> {
  return decodeWorkspaceTab({
    kind: "thread",
    id: tabId,
    threadId,
    mode: "work",
    title: "Research brief",
  }) as Extract<WorkspaceTab, { readonly kind: "thread"; readonly mode: "work" }>;
}

function workProject(): ProjectSummary {
  return {
    id: projectId,
    type: "work",
    name: "Knowledge Base",
    lifecycle: "active",
    pinned: true,
    rank: "0/1" as ProjectSummary["rank"],
    version: 1 as ProjectSummary["version"],
    createdAt: "2026-07-16T08:00:00.000Z" as ProjectSummary["createdAt"],
    updatedAt: "2026-07-16T08:00:00.000Z" as ProjectSummary["updatedAt"],
    binding: { canonicalRoot: "/Users/example/Documents/work-root" },
    bindingRevisionId: "30000000-0000-4000-8000-000000000101" as never,
  } as ProjectSummary;
}

function threadClient(result: "ready" | "failed" = "ready"): FolderThreadClient {
  return {
    searchTranscript: vi.fn(),
    bootstrap:
      result === "ready"
        ? vi.fn(async () =>
            decodeFolderThreadBootstrap({
              threads: [
                {
                  id: threadId,
                  projectId,
                  title: "Research brief",
                  lifecycle: "active",
                  providerInstanceId: "00000000-0000-4000-8000-000000000902",
                  modelId: "gpt-4",
                  workingDirectory: ".",
                  version: 1,
                  createdAt: "2026-07-16T08:00:00.000Z",
                  updatedAt: "2026-07-16T08:00:00.000Z",
                },
              ],
            }),
          )
        : vi.fn(async () => Promise.reject(new Error("offline"))),
    navigation: vi.fn(async () => ({ threads: [], runtime: [] })),
    execute: vi.fn(),
    queryBoard: vi.fn(),
  };
}

/** Opens Environment and the folder's row, which holds the rare things about the folder. */
async function openEnvironment(): Promise<void> {
  await screen.findByRole("region", { name: "Environment details" });
  fireEvent.click(await screen.findByRole("button", { name: /^Folder / }));
}

describe("FolderEnvironment", () => {
  it("renders the Work workspace inside a thread-scoped environment", async () => {
    render(
      <FolderEnvironment
        environmentOpen
        projects={[workProject()]}
        tab={workTab()}
        threadClient={threadClient()}
      >
        <div data-testid="work-workspace-content">Work surface</div>
      </FolderEnvironment>,
    );

    expect(screen.getByTestId("work-workspace-content")).toBeVisible();
    expect(await screen.findByRole("region", { name: "Environment details" })).toHaveAttribute(
      "data-environment-status",
      "available",
    );
    expect(screen.getByText(/Knowledge Base · work-root/)).toBeVisible();
    // A Work folder is no checkout: no branch, no changes, and no application buttons.
    expect(screen.getByRole("group", { name: "Computer and folder" })).toHaveTextContent(
      /Knowledge Base\s*work-root/,
    );
    expect(screen.queryByText("Changes")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Open in/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Environment" })).not.toBeInTheDocument();
  });

  it("fails closed when authoritative thread state cannot be loaded", async () => {
    render(
      <FolderEnvironment
        environmentOpen
        projects={[workProject()]}
        tab={workTab()}
        threadClient={threadClient("failed")}
      >
        <div />
      </FolderEnvironment>,
    );

    expect(await screen.findByRole("region", { name: "Environment details" })).toHaveAttribute(
      "data-environment-status",
      "unavailable",
    );
    expect(screen.getByText("Research brief · No folder Project")).toBeVisible();
  });

  it("shows no goal group until the task has a goal, and offers Set a goal in the Add menu", async () => {
    const goalClient = {
      read: vi.fn(async () => ({ goal: null, history: [] })),
      execute: vi.fn(),
    };
    const automationClient = {
      list: vi.fn(async () => ({ kind: "automation-list" as const, items: [] })),
    };
    const user = userEvent.setup();
    render(
      <FolderEnvironment
        automationClient={automationClient as never}
        environmentOpen
        goalClient={goalClient as never}
        projects={[workProject()]}
        tab={workTab()}
        threadClient={threadClient()}
      >
        <div />
      </FolderEnvironment>,
    );
    await openEnvironment();

    await waitFor(() => expect(goalClient.read).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /^Goal/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Goal" })).not.toBeInTheDocument();
    expect(screen.queryByText("Keep working on this unattended")).not.toBeInTheDocument();

    // An empty Automations row stood here only to hold a plus.
    expect(screen.queryByText("Automations")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add to this thread" }));
    expect(await screen.findByRole("menuitem", { name: "Follow up later" })).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "Set a goal…" }));

    expect(await screen.findByRole("region", { name: "Goal" })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Goal/ })).toBeVisible();
    const objective = screen.getByLabelText("Goal objective");
    expect(objective).toBeVisible();
    await waitFor(() => expect(objective).toHaveFocus());
    // One goal at a time: it is no longer offered.
    await user.click(screen.getByRole("button", { name: "Add to this thread" }));
    expect(await screen.findByRole("menuitem", { name: "New automation" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Set a goal…" })).toBeNull();
  });

  it("shows the goal group, with one heading, when the task already has a goal", async () => {
    const goalClient = {
      read: vi.fn(async () => ({
        goal: {
          id: "00000000-0000-4000-8000-000000000206",
          threadId,
          revisionId: "00000000-0000-4000-8000-000000000207",
          objective: "Ship the brief",
          status: "active",
          budget: {},
          usage: { tokensUsed: 0, elapsedMs: 0, turnsUsed: 0 },
          evidence: [],
          createdAt: "2026-08-01T00:00:00.000Z",
          updatedAt: "2026-08-01T00:00:00.000Z",
          version: 1,
        },
        history: [],
      })),
      execute: vi.fn(),
    };
    render(
      <FolderEnvironment
        environmentOpen
        goalClient={goalClient as never}
        projects={[workProject()]}
        tab={workTab()}
        threadClient={threadClient()}
      >
        <div />
      </FolderEnvironment>,
    );
    await openEnvironment();

    expect(await screen.findByRole("region", { name: "Goal" })).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Goal" })).toBeVisible();
    expect(screen.queryByText("Keep working on this unattended")).not.toBeInTheDocument();
  });

  it("submits a bounded relative working directory through the focused Change working folder flow", async () => {
    const client = threadClient();
    vi.mocked(client.execute).mockResolvedValue({
      kind: "thread-updated",
      thread: {
        id: threadId,
        projectId,
        title: "Research brief",
        lifecycle: "active",
        providerInstanceId: "00000000-0000-4000-8000-000000000902",
        modelId: "gpt-4",
        workingDirectory: "research/brief",
        version: 2,
        createdAt: "2026-07-16T08:00:00.000Z",
        updatedAt: "2026-07-16T08:00:01.000Z",
      },
    } as never);
    const user = userEvent.setup();
    render(
      <FolderEnvironment
        environmentOpen
        projects={[workProject()]}
        tab={workTab()}
        threadClient={client}
      >
        <div />
      </FolderEnvironment>,
    );
    await openEnvironment();
    expect(screen.queryByLabelText("Working folder")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Working folder/ }));
    await user.click(screen.getByRole("button", { name: "Change working folder" }));
    const input = await screen.findByDisplayValue(".");
    await user.clear(input);
    await user.type(input, "research/brief");
    const apply = screen.getByRole("button", { name: "Apply working folder" });
    await waitFor(() => expect(apply).toBeEnabled(), { timeout: 5_000 });
    await user.click(apply);

    await waitFor(
      () =>
        expect(client.execute).toHaveBeenCalledWith({
          kind: THREAD_COMMAND.folder.changeWorkingDirectory,
          threadId,
          expectedVersion: 1,
          workingDirectory: "research/brief",
        }),
      { timeout: 5_000 },
    );
    // The field closes with the apply; focus lands on the row that now shows
    // the folder, not on the page.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Working folder/ })).toHaveFocus(),
    );
  });

  it("surfaces an authoritative Work working-directory rejection", async () => {
    const client = threadClient();
    vi.mocked(client.execute).mockResolvedValue({
      category: "invalid",
      message: "Work working directory is unavailable.",
    });
    render(
      <FolderEnvironment
        environmentOpen
        projects={[workProject()]}
        tab={workTab()}
        threadClient={client}
      >
        <div />
      </FolderEnvironment>,
    );
    await openEnvironment();
    fireEvent.click(screen.getByRole("button", { name: /^Working folder/ }));
    fireEvent.click(screen.getByRole("button", { name: "Change working folder" }));
    await screen.findByDisplayValue(".");
    fireEvent.change(screen.getByLabelText("Working folder"), {
      target: { value: "missing" },
    });
    screen.getByRole("button", { name: "Apply working folder" }).click();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose an existing folder inside this Project.",
    );
  });

  it("lists the Project's extra folders from home, and shows nothing when it has none", async () => {
    const user = userEvent.setup();
    const withExtras = {
      ...workProject(),
      extraFolders: [
        decodeProjectExtraFolder({
          canonicalRoot: "/Users/example/Dev/Research",
          addedBy: { kind: "local-user", actorId: "30000000-0000-4000-8000-000000000102" },
          addedAt: "2026-07-17T08:00:00.000Z",
        }),
      ],
    } as ProjectSummary;
    const { unmount } = render(
      <FolderEnvironment
        environmentOpen
        projects={[workProject()]}
        tab={workTab()}
        threadClient={threadClient()}
      >
        <div />
      </FolderEnvironment>,
    );
    await openEnvironment();
    expect(screen.queryByRole("button", { name: /^Extra folders/ })).not.toBeInTheDocument();
    unmount();

    render(
      <FolderEnvironment
        environmentOpen
        projects={[withExtras]}
        tab={workTab()}
        threadClient={threadClient()}
      >
        <div />
      </FolderEnvironment>,
    );
    await openEnvironment();
    await user.click(screen.getByRole("button", { name: /^Extra folders/ }));

    expect(screen.getByTitle("/Users/example/Dev/Research")).toHaveTextContent("~/Dev/Research");
  });

  it("displays No Project and offers Turn into Project for a scratch-folder thread", async () => {
    const user = userEvent.setup();
    const onTurnIntoProject = vi.fn();
    const scratchProject: ProjectSummary = {
      ...workProject(),
      origin: "scratch",
      name: "Research brief",
      binding: { canonicalRoot: "/Users/example/Octant/Work/2026-12-11-research-brief" },
    } as ProjectSummary;

    render(
      <FolderEnvironment
        environmentOpen
        onTurnIntoProject={onTurnIntoProject}
        projects={[scratchProject]}
        tab={workTab()}
        threadClient={threadClient()}
      >
        <div />
      </FolderEnvironment>,
    );
    await openEnvironment();

    expect(screen.getByText(/No Project · 2026-12-11-research-brief/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Turn into Project/ }));
    expect(onTurnIntoProject).toHaveBeenCalledOnce();
  });
});
