import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { ProjectCommand } from "@octant/contracts/projects";
import {
  decodeFolderBrowseResult,
  decodeFolderSelectionResult,
} from "@octant/contracts/folder-browse";
import type { CheckoutThreadCommand } from "@octant/contracts/checkout-threads";
import { decodeProject, decodeProjectSummary } from "@octant/contracts/projects";
import { decodeThreadWithFolderGrant } from "@octant/contracts/folder-threads";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import { RemoteCheckoutThreadStart } from "./RemoteThreadStart";
import {
  createNewTaskDrafts,
  NewTaskDraftsContext,
  newThreadDraftScope,
} from "../composer/useNewTaskPrompt";

// Each group stands for one provider with one selectable model.
vi.mock("../providers/firstSelectableProviderSelection", () => ({
  firstSelectableProviderSelection: (groups: ReadonlyArray<{ instance: { id: string } }>) =>
    groups[0] === undefined
      ? undefined
      : { providerInstanceId: groups[0].instance.id, modelId: "gpt" },
}));

const allowedProvider = "80000000-0000-4000-8000-000000000005";
const refusedProvider = "80000000-0000-4000-8000-000000000006";
const providerGroups = [refusedProvider, allowedProvider].map((id) => ({
  instance: { id },
  sections: [{ models: [{ model: { id: "gpt" } }] }],
})) as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["providerGroups"];

const settings = {
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  worktrees: { branchPrefix: "henrik/" },
  version: 5,
  updatedAt: "2026-11-12T10:00:00.000Z",
} as const;

const project = decodeProjectSummary({
  id: "80000000-0000-4000-8000-000000000001",
  type: "code",
  name: "Notes",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 3,
  createdAt: "2026-10-27T10:00:00.000Z",
  updatedAt: "2026-10-27T10:00:00.000Z",
  binding: { canonicalRoot: "/repositories/notes" },
  bindingRevisionId: "80000000-0000-4000-8000-000000000002",
  codeAccessPersistence: "current-session",
});

let remoteFactReads = 0;
afterEach(() => {
  cleanup();
  remoteFactReads = 0;
});

async function startIn(
  summary: typeof project,
  groups: typeof providerGroups = providerGroups,
  host: {
    readonly answer?: (command: CheckoutThreadCommand) => unknown;
    readonly refusal?: string;
    readonly startThreadTurn?: (input: { readonly checkoutId: unknown }) => Promise<boolean>;
    readonly checkout?: Record<string, unknown>;
    readonly branchNames?: ReadonlyArray<string>;
    readonly unavailableProject?: string;
    readonly draft?: ReturnType<typeof createNewTaskDrafts>;
    readonly pickProject?: boolean;
    readonly beforeStart?: (user: ReturnType<typeof userEvent.setup>) => Promise<void>;
  } = {},
): Promise<ReadonlyArray<CheckoutThreadCommand>> {
  const sent: Array<CheckoutThreadCommand> = [];
  const execute = vi.fn(async (command: CheckoutThreadCommand) => {
    if (command.kind === "prepare-code-project-checkout") {
      return {
        kind: "checkout-prepared",
        bindingRevisionId: "80000000-0000-4000-8000-000000000002",
        checkout: {
          id: "80000000-0000-4000-8000-000000000003",
          repositoryId: `repo_${"a".repeat(64)}`,
          head: { kind: "branch", name: "main" },
          ...host.checkout,
        },
      };
    }
    if (command.kind === "get-worktree-remote-facts") {
      remoteFactReads += 1;
      return { kind: "worktree-remote-facts-retrieved", facts: { remotes: [] } };
    }
    if (command.kind === "list-code-worktree-branch-names") {
      return { kind: "worktree-branch-names-listed", names: host.branchNames ?? [] };
    }
    sent.push(command);
    if (host.answer !== undefined) return host.answer(command);
    if (command.kind === THREAD_COMMAND.checkout.create)
      return { kind: "thread-created", thread: command.thread };
    return undefined;
  });
  const controller = {
    bootstrap: { settings },
    execute,
    lastExecuteError: {
      current: host.refusal === undefined ? undefined : { message: host.refusal },
    },
    startThreadTurn: vi.fn(host.startThreadTurn ?? (async () => true)),
  } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
  const projectClient = {
    bootstrap: async () => ({
      active: [summary],
      archived: [],
      availability: [
        { projectId: summary.id, status: "available", observedAt: "2026-11-12T10:00:00.000Z" },
      ],
      memory: [],
    }),
  } as unknown as ProjectClient;
  const user = userEvent.setup();
  render(
    <NewTaskDraftsContext.Provider value={host.draft}>
      <RemoteCheckoutThreadStart
        checkoutThreadClient={
          { bootstrap: async () => ({ settings }) } as unknown as Pick<
            CheckoutThreadClient,
            "bootstrap"
          >
        }
        connected
        controller={controller}
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={groups}
        {...(host.beforeStart === undefined ? {} : { workspace: { currentProjectId: summary.id } })}
        {...(host.draft
          ? {
              selectProjectRequest: {
                ...(host.pickProject ? {} : { projectId: summary.id }),
                sequence: 1,
                fromDraft: true,
              },
            }
          : host.unavailableProject === undefined
            ? {}
            : {
                selectProjectRequest: { projectId: host.unavailableProject, sequence: 1 },
              })}
      />
    </NewTaskDraftsContext.Provider>,
  );
  if (host.beforeStart !== undefined) {
    const opener = await screen.findByRole("button", { name: "New thread" });
    await waitFor(() => expect(opener).toBeEnabled());
    await user.click(opener);
  }
  const field = await screen.findByRole("textbox", { name: "First message" });
  if (host.pickProject) {
    await screen.findByRole("combobox", { name: "Project for the new thread" });
    expect(screen.getByRole("button", { name: "Start thread" })).toBeDisabled();
    expect(field).toHaveValue("Review the patch");
    await user.clear(field);
    expect(execute).not.toHaveBeenCalled();
    return sent;
  }
  if (host.draft) {
    expect(field).toHaveValue("Fix the bug\nKeep the API");
    expect(execute).not.toHaveBeenCalled();
    await user.type(field, ".");
    expect(host.draft.read(newThreadDraftScope("code"))).toBe("Fix the bug\nKeep the API.");
  } else await user.type(field, "Fix the bug");
  if (host.unavailableProject !== undefined) {
    expect(screen.getByRole("button", { name: "Start thread" })).toBeDisabled();
    expect(execute).not.toHaveBeenCalled();
    return sent;
  }
  await host.beforeStart?.(user);
  await user.click(screen.getByRole("button", { name: /^(Start thread|Send)$/ }));
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent;
}

describe("starting a checkout thread from a browser the host's own person paired", () => {
  it("keeps the desktop draft's words and line breaks until the person starts the thread", async () => {
    const draft = createNewTaskDrafts();
    const scope = newThreadDraftScope("code");
    draft.write(scope, "Fix the bug\nKeep the API");
    const startThreadTurn = vi.fn(async () => true);
    await startIn(project, providerGroups, { draft, startThreadTurn });
    await waitFor(() =>
      expect(startThreadTurn).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: "Fix the bug\nKeep the API." }),
      ),
    );
    expect(draft.read(scope)).toBe("");
  });
  it("keeps the prompt visible without selecting a different computer's first Project", async () => {
    const draft = createNewTaskDrafts();
    const scope = newThreadDraftScope("code");
    draft.write(scope, "Review the patch");
    const discard = vi.spyOn(draft, "discardRecovery");
    await startIn(project, providerGroups, { draft, pickProject: true });
    expect(draft.read(scope)).toBe("");
    expect(discard).toHaveBeenCalledWith(scope);
  });
  it("keeps the desktop message if starting its first turn fails", async () => {
    const draft = createNewTaskDrafts();
    const scope = newThreadDraftScope("code");
    draft.write(scope, "Fix the bug\nKeep the API");
    const startThreadTurn = vi.fn(async () => false);
    await startIn(project, providerGroups, { draft, startThreadTurn });
    await screen.findByText(/first message could not be sent/i);
    expect(draft.read(scope)).toBe("Fix the bug\nKeep the API.");
  });
  it("does not discard a newer desktop draft when an earlier message starts", async () => {
    const draft = createNewTaskDrafts();
    const scope = newThreadDraftScope("code");
    draft.write(scope, "Fix the bug\nKeep the API");
    await startIn(project, providerGroups, {
      draft,
      startThreadTurn: async () => {
        draft.write(scope, "New task");
        return true;
      },
    });
    await waitFor(() => expect(draft.read(scope)).toBe("New task"));
  });
  it("keeps the draft unsent when a requested Project disappears and only a different one is available", async () => {
    expect(
      await startIn(project, providerGroups, {
        unavailableProject: "80000000-0000-4000-8000-000000000019",
      }),
    ).toEqual([]);
  });
  it("starts at the host's current default, not the one this view read earlier", async () => {
    const created: Array<CheckoutThreadCommand> = [];
    const execute = vi.fn(async (command: CheckoutThreadCommand) => {
      if (command.kind === "prepare-code-project-checkout") {
        return {
          kind: "checkout-prepared",
          bindingRevisionId: "80000000-0000-4000-8000-000000000002",
          checkout: {
            id: "80000000-0000-4000-8000-000000000003",
            repositoryId: `repo_${"a".repeat(64)}`,
            head: { kind: "branch", name: "main" },
          },
        };
      }
      if (command.kind === "get-worktree-remote-facts") {
        return { kind: "worktree-remote-facts-retrieved", facts: { remotes: [] } };
      }
      if (command.kind === THREAD_COMMAND.checkout.create) {
        created.push(command);
        return { kind: "thread-created", thread: command.thread };
      }
      return undefined;
    });
    const controller = {
      // Read before the default was lowered from Full access to Ask first.
      bootstrap: { settings: { ...settings, defaultExecutionPolicy: "full-access", version: 4 } },
      execute,
      lastExecuteError: { current: undefined },
      startThreadTurn: vi.fn(async () => true),
    } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
    const checkoutThreadClient = {
      bootstrap: async () => ({ settings }),
    } as unknown as Pick<CheckoutThreadClient, "bootstrap">;
    const projectClient = {
      bootstrap: async () => ({
        active: [project],
        archived: [],
        availability: [
          { projectId: project.id, status: "available", observedAt: "2026-11-12T10:00:00.000Z" },
        ],
        memory: [],
      }),
    } as unknown as ProjectClient;
    const user = userEvent.setup();
    render(
      <RemoteCheckoutThreadStart
        checkoutThreadClient={checkoutThreadClient}
        connected
        controller={controller}
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={providerGroups}
      />,
    );

    await user.type(await screen.findByRole("textbox", { name: "First message" }), "Fix the bug");
    await user.click(screen.getByRole("button", { name: "Start thread" }));

    await waitFor(() => expect(created).toHaveLength(1));
    const thread =
      created[0]?.kind === THREAD_COMMAND.checkout.create ? created[0].thread : undefined;
    expect(thread?.executionPolicy).toBe("approval-gated");
    expect(thread?.autoApprove).toBeUndefined();
  });

  it("offers no level above the Project's highest, and starts at none", async () => {
    const limited = {
      ...project,
      accessLimit: "ask-first",
      defaultPermissionMode: "auto",
    } as const;
    let offered: ReadonlyArray<string | null> = [];
    const sent = await startIn(limited, providerGroups, {
      beforeStart: async (user) => {
        await user.click(screen.getByRole("combobox", { name: "Access for the new thread" }));
        offered = (await screen.findAllByRole("option")).map((option) => option.textContent);
        await user.click(screen.getByRole("option", { name: "Default access" }));
      },
    });
    expect(offered.toSorted()).toEqual(["Ask first", "Default access", "Plan"]);
    const thread = sent[0]?.kind === THREAD_COMMAND.checkout.create ? sent[0].thread : undefined;
    expect(thread?.executionPolicy).toBe("approval-gated");
    expect(thread?.autoApprove).not.toBe(true);
  });

  it("binds the thread to the current checkout when that is the Project's default", async () => {
    const sent = await startIn(project);
    expect(sent[0]?.kind).toBe(THREAD_COMMAND.checkout.create);
  });

  it("starts in a plain folder the host admitted without Git, in that folder, without asking for a branch", async () => {
    const sent = await startIn(
      decodeProjectSummary({ ...project, newThreadWorkspace: "managed-worktree" }),
      providerGroups,
      { checkout: { kind: "plain-folder", availability: "available", head: { kind: "none" } } },
    );
    expect(sent[0]?.kind).toBe(THREAD_COMMAND.checkout.create);
    expect(remoteFactReads).toBe(0);
    expect(screen.queryByText(/Create or select a branch/)).toBeNull();
  });

  it("starts the thread in its own worktree when that is the Project's default", async () => {
    const sent = await startIn(
      decodeProjectSummary({ ...project, newThreadWorkspace: "managed-worktree" }),
    );
    expect(sent[0]?.kind).toBe(THREAD_COMMAND.checkout.createManaged);
    // The prefix the person chose in Settings, as on the host's own start screen.
    expect(JSON.stringify(sent[0])).toMatch(/"branchIntent":"henrik\/[a-z0-9-]+"/);
  });

  it("steps around a branch or tag named like the person's prefix", async () => {
    const sent = await startIn(
      decodeProjectSummary({ ...project, newThreadWorkspace: "managed-worktree" }),
      providerGroups,
      {
        branchNames: ["main", "henrik"],
      },
    );
    expect(JSON.stringify(sent[0])).toMatch(/"branchIntent":"henrik-[a-z0-9-]+"/);
  });

  it("sends the first message to the new worktree's checkout once the host makes it", async () => {
    const worktreeCheckout = "80000000-0000-4000-8000-0000000000a1";
    const startThreadTurn = vi.fn(async (_input: { readonly checkoutId: unknown }) => true);
    await startIn(
      decodeProjectSummary({ ...project, newThreadWorkspace: "managed-worktree" }),
      providerGroups,
      {
        answer: (command) =>
          command.kind === THREAD_COMMAND.checkout.createManaged
            ? {
                kind: "managed-thread-created",
                thread: { id: command.threadId, checkoutId: worktreeCheckout },
              }
            : undefined,
        startThreadTurn,
      },
    );
    await waitFor(() => expect(startThreadTurn).toHaveBeenCalledTimes(1));
    expect(String(startThreadTurn.mock.calls[0]?.[0].checkoutId)).toBe(worktreeCheckout);
  });

  it("shows the host's reason and keeps the message when the host refuses the worktree", async () => {
    const refusal = "origin/feature/draft does not exist; start from the local branch at the host.";
    await startIn(
      decodeProjectSummary({ ...project, newThreadWorkspace: "managed-worktree" }),
      providerGroups,
      {
        answer: () => undefined,
        refusal,
      },
    );
    expect(await screen.findByText(refusal)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Fix the bug");
  });

  it("starts on an EU or ZDR model tagged itself when its provider carries no tag", async () => {
    const untaggedProvider = "80000000-0000-4000-8000-000000000007";
    const groups = [
      {
        instance: { id: untaggedProvider },
        sections: [{ models: [{ model: { id: "zdr-model", dataTags: ["zdr"] } }] }],
      },
    ] as unknown as typeof providerGroups;
    const sent = await startIn(
      decodeProjectSummary({
        ...project,
        providerPolicy: { mode: "eu-zdr", providerInstanceIds: [] },
      }),
      groups,
    );
    const command = sent[0];
    const thread = command?.kind === THREAD_COMMAND.checkout.create ? command.thread : undefined;
    expect(String(thread?.providerInstanceId)).toBe(untaggedProvider);
  });

  it("picks the first model the Project's provider policy allows", async () => {
    const sent = await startIn(
      decodeProjectSummary({
        ...project,
        providerPolicy: { mode: "whitelist", providerInstanceIds: [allowedProvider] },
      }),
    );
    const command = sent[0];
    const thread = command?.kind === THREAD_COMMAND.checkout.create ? command.thread : undefined;
    expect(String(thread?.providerInstanceId)).toBe(allowedProvider);
  });

  it("makes a checkout Project from a folder on that computer when it has none yet", async () => {
    const commands: Array<ProjectCommand> = [];
    const browse = vi.fn<FolderBrowseClient["browse"]>(async () =>
      decodeFolderBrowseResult({
        candidates: [
          {
            candidateId: "80000000-0000-4000-8000-0000000000c1",
            displayName: "notes",
            isGitRepository: true,
            isSelectable: true,
          },
        ],
        breadcrumbs: [],
        hasMore: false,
        browsedAt: "2026-11-20T09:00:00.000Z",
      }),
    );
    const select = vi.fn<FolderBrowseClient["select"]>(async () =>
      decodeFolderSelectionResult({
        receiptId: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        displayName: "notes",
        selectedAt: "2026-11-20T09:00:01.000Z",
      }),
    );
    const projectClient = {
      bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
      executeProject: vi.fn(async (command: ProjectCommand) => {
        commands.push(command);
        return { kind: "project-created", project: { ...project, id: command.projectId } };
      }),
    } as unknown as ProjectClient;
    const controller = {
      bootstrap: { settings },
      execute: vi.fn(async () => undefined),
      lastExecuteError: { current: undefined },
      startThreadTurn: vi.fn(async () => true),
    } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
    const user = userEvent.setup();
    render(
      <RemoteCheckoutThreadStart
        checkoutThreadClient={
          { bootstrap: async () => ({ settings }) } as unknown as Pick<
            CheckoutThreadClient,
            "bootstrap"
          >
        }
        connected
        controller={controller}
        folderBrowse={{ browse, select }}
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={[]}
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Add Project from a folder on this computer" }),
    );
    await user.click(await screen.findByRole("button", { name: "Select" }));

    await waitFor(() => expect(commands).toHaveLength(1));
    // The folder is that computer's own, so the Project is that computer's local one.
    expect(commands[0]).toMatchObject({
      kind: "create-code-project",
      name: "notes",
      receiptId: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      hostId: "local",
    });
    expect(browse).toHaveBeenCalledWith(expect.objectContaining({ hostId: "local", mode: "code" }));
  });

  it("adds several folders on that computer as its own checkout Projects in one pick", async () => {
    const commands: Array<ProjectCommand> = [];
    const browse = vi.fn<FolderBrowseClient["browse"]>(async () =>
      decodeFolderBrowseResult({
        candidates: [
          {
            candidateId: "80000000-0000-4000-8000-0000000000c1",
            displayName: "api",
            isGitRepository: true,
            isSelectable: true,
          },
          {
            candidateId: "80000000-0000-4000-8000-0000000000c2",
            displayName: "web",
            isGitRepository: true,
            isSelectable: true,
          },
        ],
        breadcrumbs: [],
        hasMore: false,
        browsedAt: "2026-11-20T09:00:00.000Z",
      }),
    );
    const select = vi.fn<FolderBrowseClient["select"]>(async (request) =>
      decodeFolderSelectionResult({
        receiptId: String(request.candidateId).endsWith("c1")
          ? "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
          : "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA",
        displayName: String(request.candidateId).endsWith("c1") ? "api" : "web",
        selectedAt: "2026-11-20T09:00:01.000Z",
      }),
    );
    // The computer has no Project until the first folder is added, so the
    // start screen changes shape under the open dialog.
    const projectClient = {
      bootstrap: async () =>
        commands.length === 0
          ? { active: [], archived: [], availability: [], memory: [] }
          : {
              active: [project],
              archived: [],
              availability: [
                {
                  projectId: project.id,
                  status: "available",
                  observedAt: "2026-11-20T09:00:02.000Z",
                },
              ],
              memory: [],
            },
      executeProject: vi.fn(async (command: ProjectCommand) => {
        commands.push(command);
        return {
          kind: "code-project-created",
          project: { ...project, id: command.projectId },
        };
      }),
    } as unknown as ProjectClient;
    const controller = {
      bootstrap: { settings },
      execute: vi.fn(async () => undefined),
      lastExecuteError: { current: undefined },
      startThreadTurn: vi.fn(async () => true),
    } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
    const user = userEvent.setup();
    render(
      <RemoteCheckoutThreadStart
        checkoutThreadClient={
          { bootstrap: async () => ({ settings }) } as unknown as Pick<
            CheckoutThreadClient,
            "bootstrap"
          >
        }
        connected
        controller={controller}
        folderBrowse={{ browse, select }}
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={[]}
      />,
    );

    await user.click(
      await screen.findByRole("button", {
        name: "Add several folders on this computer as Projects",
      }),
    );
    // The add dialog loads on first open; under load that took past the default second.
    await user.click(
      await screen.findByRole("button", { name: "Choose folders…" }, { timeout: 10_000 }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Tick the 2 Git repositories here" }),
    );
    await user.click(screen.getByRole("button", { name: "Add 2 folders" }));

    expect(await screen.findByText("2 Projects added.")).toBeVisible();
    // The Projects now listed do not reset the dialog: each folder's outcome
    // stays. The start form behind the modal dialog is hidden from roles.
    expect(
      await screen.findByRole("button", { name: "Start thread", hidden: true }),
    ).toBeInTheDocument();
    expect(screen.getByText("2 Projects added.")).toBeVisible();
    expect(
      within(screen.getByRole("list", { name: "Folders added" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    expect(commands).toHaveLength(2);
    for (const command of commands) {
      expect(command).toMatchObject({
        kind: "create-code-project",
        hostId: "local",
        skipIfAlreadyAProject: true,
        initializeGit: true,
      });
    }
    expect(commands.map((command) => ("name" in command ? command.name : ""))).toEqual([
      "api",
      "web",
    ]);
  });

  it("clones GitHub repositories on that computer with its own accounts and clone queue", async () => {
    const readCatalogue = vi.fn(async () => ({
      kind: "repositories",
      page: { rows: [], sort: "pushed-desc", hasNextPage: false, freshness: { status: "fresh" } },
    }));
    const listOperations = vi.fn(async () => ({ operations: [] }));
    const github = {
      client: {
        authenticationSnapshot: vi.fn(),
        executeAuthenticationCommand: vi.fn(),
        readCatalogue,
        recordRecentRepository: vi.fn(async () => ({ kind: "recent-repositories", rows: [] })),
      },
      cloneClient: { execute: vi.fn(), listOperations },
    } as unknown as NonNullable<Parameters<typeof RemoteCheckoutThreadStart>[0]["github"]>;
    const projectClient = {
      bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
      executeProject: vi.fn(),
    } as unknown as ProjectClient;
    const controller = {
      bootstrap: { settings },
      execute: vi.fn(async () => undefined),
      lastExecuteError: { current: undefined },
      startThreadTurn: vi.fn(async () => true),
    } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
    const user = userEvent.setup();
    render(
      <RemoteCheckoutThreadStart
        checkoutThreadClient={
          { bootstrap: async () => ({ settings }) } as unknown as Pick<
            CheckoutThreadClient,
            "bootstrap"
          >
        }
        connected
        controller={controller}
        folderBrowse={{ browse: vi.fn(), select: vi.fn() }}
        github={github}
        hostName="devbox"
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={[]}
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Clone GitHub repositories onto this computer" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Clone repositories" }, { timeout: 10_000 }),
    ).toBeVisible();
    await waitFor(() => expect(readCatalogue).toHaveBeenCalled());
    expect(listOperations).toHaveBeenCalled();
  });

  it("shows Clone from this computer only when the window acts as that computer's own person", async () => {
    const projectClient = {
      bootstrap: async () => ({
        active: [],
        archived: [],
        availability: [],
        memory: [],
      }),
      execute: vi.fn(),
    } as unknown as ProjectClient;
    const controller = {
      bootstrap: { settings },
      execute: vi.fn(async () => undefined),
      lastExecuteError: { current: undefined },
      startThreadTurn: vi.fn(async () => true),
    } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
    const onCloneFromThisComputer = vi.fn();
    const user = userEvent.setup();

    const { rerender } = render(
      <RemoteCheckoutThreadStart
        actsAsHostPerson={false}
        checkoutThreadClient={
          { bootstrap: async () => ({ settings }) } as unknown as Pick<
            CheckoutThreadClient,
            "bootstrap"
          >
        }
        connected
        controller={controller}
        onCloneFromThisComputer={onCloneFromThisComputer}
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={[]}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Clone a repository from this computer" }),
    ).toBeNull();

    rerender(
      <RemoteCheckoutThreadStart
        actsAsHostPerson
        checkoutThreadClient={
          { bootstrap: async () => ({ settings }) } as unknown as Pick<
            CheckoutThreadClient,
            "bootstrap"
          >
        }
        connected
        controller={controller}
        onCloneFromThisComputer={onCloneFromThisComputer}
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={[]}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Clone a repository from this computer" }),
    );
    expect(onCloneFromThisComputer).toHaveBeenCalledTimes(1);
  });

  it("uses semantic model branch naming for managed worktrees when enabled and falls back cleanly on decline", async () => {
    const semanticSettings = {
      ...settings,
      worktrees: { branchPrefix: "henrik/", branchNaming: "semantic-model" as const },
    };
    const worktreeProject = decodeProjectSummary({
      ...project,
      newThreadWorkspace: "managed-worktree",
    });
    const runStart = async (suggestAnswer: unknown) => {
      const sent: Array<CheckoutThreadCommand> = [];
      const execute = vi.fn(async (command: CheckoutThreadCommand) => {
        if (command.kind === "prepare-code-project-checkout") {
          return {
            kind: "checkout-prepared",
            bindingRevisionId: "80000000-0000-4000-8000-000000000002",
            checkout: {
              id: "80000000-0000-4000-8000-000000000003",
              repositoryId: `repo_${"a".repeat(64)}`,
              head: { kind: "branch", name: "main" },
            },
          };
        }
        if (command.kind === "get-worktree-remote-facts") {
          return { kind: "worktree-remote-facts-retrieved", facts: { remotes: [] } };
        }
        if (command.kind === "list-code-worktree-branch-names") {
          return { kind: "worktree-branch-names-listed", names: [] };
        }
        if (command.kind === "suggest-code-worktree-branch") {
          expect(command.semantic).toBe(true);
          return suggestAnswer;
        }
        sent.push(command);
        return undefined;
      });
      const controller = {
        bootstrap: { settings: semanticSettings },
        execute,
        lastExecuteError: { current: undefined },
        startThreadTurn: vi.fn(async () => true),
      } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
      const projectClient = {
        bootstrap: async () => ({
          active: [worktreeProject],
          archived: [],
          availability: [
            {
              projectId: worktreeProject.id,
              status: "available",
              observedAt: "2026-11-12T10:00:00.000Z",
            },
          ],
          memory: [],
        }),
      } as unknown as ProjectClient;
      const user = userEvent.setup();
      const view = render(
        <RemoteCheckoutThreadStart
          checkoutThreadClient={
            { bootstrap: async () => ({ settings: semanticSettings }) } as unknown as Pick<
              CheckoutThreadClient,
              "bootstrap"
            >
          }
          connected
          controller={controller}
          onCreated={() => undefined}
          projectClient={projectClient}
          providerGroups={providerGroups}
        />,
      );
      await user.type(
        await screen.findByRole("textbox", { name: "First message" }),
        "Fix login timeout",
      );
      await user.click(screen.getByRole("button", { name: "Start thread" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      view.unmount();
      return sent[0];
    };

    const semantic = await runStart({
      kind: "worktree-branch-suggested",
      semanticPrefix: "fix/",
      words: "login timeout",
    });
    expect(JSON.stringify(semantic)).toContain('"branchIntent":"fix/login-timeout"');

    const fallback = await runStart(undefined);
    expect(JSON.stringify(fallback)).toContain('"branchIntent":"henrik/fix-login-timeout"');
  });

  it("starts a checkout thread from a host terminal session handoff when authorized and hides the trigger otherwise", async () => {
    const sent: Array<CheckoutThreadCommand> = [];
    const execute = vi.fn(async (command: CheckoutThreadCommand) => {
      if (command.kind === "prepare-code-project-checkout") {
        return {
          kind: "checkout-prepared",
          bindingRevisionId: "80000000-0000-4000-8000-000000000002",
          checkout: {
            id: "80000000-0000-4000-8000-000000000003",
            repositoryId: `repo_${"a".repeat(64)}`,
            head: { kind: "branch", name: "main" },
          },
        };
      }
      if (command.kind === "get-worktree-remote-facts") {
        return { kind: "worktree-remote-facts-retrieved", facts: { remotes: [] } };
      }
      sent.push(command);
      if (command.kind === THREAD_COMMAND.checkout.create) {
        return { kind: "thread-created", thread: command.thread };
      }
      return undefined;
    });
    const controller = {
      bootstrap: { settings },
      execute,
      lastExecuteError: { current: undefined },
      startThreadTurn: vi.fn(async () => true),
    } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
    const projectClient = {
      bootstrap: async () => ({
        active: [project],
        archived: [],
        availability: [
          { projectId: project.id, status: "available", observedAt: "2026-11-12T10:00:00.000Z" },
        ],
        memory: [],
      }),
    } as unknown as ProjectClient;
    const list = vi.fn<TerminalSessionClient["list"]>(async () => [
      {
        provider: "claude",
        sessionId: "0b4c1f2e-1111-4111-8111-111111111111" as never,
        title: "Refactor auth guard on build.internal",
        updatedAt: "2026-12-11T10:00:00.000Z" as never,
        workingDirectory: "/Users/private-login/notes",
      },
    ]);
    const terminalSessionClient: TerminalSessionClient = {
      list,
      history: vi.fn(async () => undefined),
    };
    const user = userEvent.setup();
    const { unmount } = render(
      <RemoteCheckoutThreadStart
        actsAsHostPerson
        checkoutThreadClient={
          { bootstrap: async () => ({ settings }) } as unknown as Pick<
            CheckoutThreadClient,
            "bootstrap"
          >
        }
        connected
        controller={controller}
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={providerGroups}
        terminalSessionClient={terminalSessionClient}
      />,
      {
        wrapper: ({ children }) => (
          <TranscriptDisplayMaskContext value={{ enabled: true }}>
            {children}
          </TranscriptDisplayMaskContext>
        ),
      },
    );

    const trigger = await screen.findByRole("button", { name: "Start from a terminal session" });
    // Opening the start form never scans ~/.claude or ~/.codex before the person asks.
    expect(list).not.toHaveBeenCalled();

    await user.click(trigger);
    await waitFor(() => expect(list).toHaveBeenCalledWith(project.id));
    const row = await screen.findByRole("button", {
      name: /Refactor auth guard on ••••.* · notes/,
    });
    expect(row).toHaveAttribute("title", "Refactor auth guard on ••••\n/Users/••••/notes");
    await user.click(row);

    expect(screen.getByText("Claude Code: Refactor auth guard on ••••")).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/build\.internal|private-login/);
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
      "Continue where this session left off.",
    );

    await user.click(screen.getByRole("button", { name: "Start thread" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: THREAD_COMMAND.checkout.create,
      terminalSession: {
        provider: "claude",
        sessionId: "0b4c1f2e-1111-4111-8111-111111111111",
        continuation: "text-handoff",
      },
    });
    unmount();

    // Without a host-person session client, no session handoff trigger is shown.
    render(
      <RemoteCheckoutThreadStart
        actsAsHostPerson={false}
        checkoutThreadClient={
          { bootstrap: async () => ({ settings }) } as unknown as Pick<
            CheckoutThreadClient,
            "bootstrap"
          >
        }
        connected
        controller={controller}
        onCreated={() => undefined}
        projectClient={projectClient}
        providerGroups={providerGroups}
      />,
    );
    await screen.findByRole("textbox", { name: "First message" });
    expect(screen.queryByRole("button", { name: "Start from a terminal session" })).toBeNull();
  });

  it("keeps the draft, model and access across Projects and creates a fresh private checkout only on send", async () => {
    const user = userEvent.setup();
    const active = [
      project,
      decodeProjectSummary({
        ...project,
        id: "80000000-0000-4000-8000-000000000023",
        name: "Private notes",
        origin: "scratch",
      }),
    ];
    const createScratchProject = vi.fn(async (input: { projectId: string }) => {
      const made = decodeProjectSummary({ ...project, id: input.projectId, origin: "scratch" });
      active.push(made);
      if (made.type !== "code") throw new Error("Expected a private folder.");
      const { bindingRevisionId, ...summary } = made;
      return {
        project: decodeProject({
          ...summary,
          bindingHistory: [
            {
              revisionId: bindingRevisionId,
              revision: 1,
              currentBinding: made.binding,
              actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000001" },
              changedAt: made.createdAt,
            },
          ],
        }),
      };
    });
    const projectClient = {
      createScratchProject,
      bootstrap: async () => ({
        active,
        archived: [],
        availability: active.map((item) => ({
          projectId: item.id,
          status: "available",
          observedAt: settings.updatedAt,
        })),
        memory: [],
      }),
    } as unknown as ProjectClient;
    const execute = vi.fn(async (command: CheckoutThreadCommand) => {
      if (command.kind === "prepare-code-project-checkout")
        return {
          kind: "checkout-prepared",
          bindingRevisionId: "80000000-0000-4000-8000-000000000002",
          checkout: {
            id: "80000000-0000-4000-8000-000000000003",
            repositoryId: `repo_${"a".repeat(64)}`,
            kind: "plain-folder",
            availability: "available",
            head: { kind: "none" },
          },
        };
      if (command.kind === THREAD_COMMAND.checkout.create)
        return { kind: "thread-created", thread: command.thread };
      throw new Error("Unexpected Git operation");
    });
    const startThreadTurn = vi.fn(async () => true);
    const allowed = { ...settings, requireGitRepository: false };
    const controller = {
      bootstrap: { settings: allowed },
      execute,
      lastExecuteError: { current: undefined },
      startThreadTurn,
    } as unknown as Parameters<typeof RemoteCheckoutThreadStart>[0]["controller"];
    const groups = [
      {
        instance: { id: allowedProvider, displayName: "Local" },
        sections: [{ models: [{ model: { id: "gpt", displayName: "Writer" } }] }],
      },
    ] as unknown as typeof providerGroups;
    render(
      <RemoteCheckoutThreadStart
        actsAsHostPerson
        connected
        checkoutThreadClient={{ bootstrap: async () => ({ settings: allowed }) as never }}
        controller={controller}
        onCreated={vi.fn()}
        projectClient={projectClient}
        providerGroups={groups}
        workspace={{ currentProjectId: project.id }}
      />,
    );
    const opener = await screen.findByRole("button", { name: "New thread" });
    await waitFor(() => expect(opener).toBeEnabled());
    await user.click(opener);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Plan the holiday",
    );
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Model for the new thread" }),
      /Writer/,
    );
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Access for the new thread" }),
      "Plan",
    );
    await user.click(screen.getByRole("combobox", { name: "Project for the new thread" }));
    expect(screen.queryByRole("option", { name: "Private notes" })).toBeNull();
    await user.click(await screen.findByRole("option", { name: "No Project" }));
    await user.click(opener);
    expect(createScratchProject).not.toHaveBeenCalled();
    await user.click(opener);
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Plan the holiday");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(startThreadTurn).toHaveBeenCalledOnce());
    expect(createScratchProject).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        projectType: "code",
        hostId: "local",
        title: "Plan the holiday",
      }),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.checkout.create,
        thread: expect.objectContaining({
          projectId: createScratchProject.mock.calls[0]?.[0].projectId,
          executionPolicy: "plan",
          providerInstanceId: allowedProvider,
          modelId: "gpt",
          permissionPersistence: "current-session",
        }),
      }),
    );
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("keeps the unsent draft on a private-folder refusal and never retries in an existing Project", async () => {
    const user = userEvent.setup();
    const execute = vi.fn();
    const createScratchProject = vi.fn(async () => {
      throw new Error("Host does not support private folders.");
    });
    render(
      <RemoteCheckoutThreadStart
        actsAsHostPerson
        connected
        checkoutThreadClient={{ bootstrap: vi.fn() }}
        controller={{
          bootstrap: { settings: { ...settings, requireGitRepository: false } } as never,
          execute,
          lastExecuteError: { current: undefined },
          startThreadTurn: vi.fn(),
        }}
        onCreated={vi.fn()}
        projectClient={
          {
            createScratchProject,
            bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
          } as unknown as ProjectClient
        }
        providerGroups={providerGroups}
        workspace={{}}
      />,
    );
    const opener = await screen.findByRole("button", { name: "New thread" });
    await waitFor(() => expect(opener).toBeEnabled());
    await user.click(opener);
    const draft = await screen.findByRole("textbox", { name: "First message" });
    await user.type(draft, "Draft a letter");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Host does not support private folders.");
    expect(execute).not.toHaveBeenCalled();
    expect(draft).toHaveValue("Draft a letter");
  });

  it("starts a folder thread from a host terminal session handoff when authorized", async () => {
    const workProject = decodeProjectSummary({
      id: "80000000-0000-4000-8000-000000000021",
      type: "work",
      name: "Docs",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: "2026-10-27T10:00:00.000Z",
      updatedAt: "2026-10-27T10:00:00.000Z",
      binding: { canonicalRoot: "/workspace/docs" },
      bindingRevisionId: "80000000-0000-4000-8000-000000000022",
    });
    const projectClient = {
      bootstrap: async () => ({
        active: [workProject],
        archived: [],
        availability: [
          {
            projectId: workProject.id,
            status: "available",
            observedAt: "2026-11-12T10:00:00.000Z",
          },
        ],
        memory: [],
      }),
    } as unknown as ProjectClient;
    const execute = vi.fn<FolderThreadClient["execute"]>(async (command) => {
      if (command.kind !== THREAD_COMMAND.folder.create) throw new Error("unexpected command");
      return {
        kind: "thread-created",
        thread: decodeThreadWithFolderGrant({
          id: command.threadId,
          projectId: command.projectId,
          title: command.title,
          lifecycle: "active",
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
          version: 1,
          createdAt: "2026-12-11T10:00:00.000Z",
          updatedAt: "2026-12-11T10:00:00.000Z",
        }),
      };
    });
    const list = vi.fn<TerminalSessionClient["list"]>(async () => [
      {
        provider: "codex",
        sessionId: "1b4c1f2e-2222-4222-8222-222222222222" as never,
        title: "Draft Q4 release notes for docs.internal",
        updatedAt: "2026-12-11T10:00:00.000Z" as never,
      },
    ]);
    const onCreated = vi.fn();
    const user = userEvent.setup();

    const draft = (
      <RemoteCheckoutThreadStart
        connected
        actsAsHostPerson
        checkoutThreadClient={{ bootstrap: vi.fn() }}
        controller={{
          bootstrap: undefined,
          execute: vi.fn(),
          lastExecuteError: { current: undefined },
          startThreadTurn: vi.fn(),
        }}
        onCreated={vi.fn()}
        projectClient={projectClient}
        providerGroups={providerGroups}
        terminalSessionClient={{ list, history: vi.fn(async () => undefined) }}
        workspace={{
          folder: {
            threadClient: {
              bootstrap: async () => ({ threads: [], settings: undefined }) as never,
              execute,
            },
            turnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" }) as never) },
            providerGroups,
            onCreated,
          },
        }}
      />
    );
    const { rerender } = render(
      <TranscriptDisplayMaskContext value={{ enabled: true }}>
        {draft}
      </TranscriptDisplayMaskContext>,
    );
    await user.click(await screen.findByRole("button", { name: "New thread" }));
    await user.click(await screen.findByRole("button", { name: "Start from a terminal session" }));
    await waitFor(() => expect(list).toHaveBeenCalledWith(workProject.id));
    await user.click(await screen.findByRole("button", { name: /Draft Q4 release notes/ }));
    expect(screen.getByText("Codex: Draft Q4 release notes for ••••")).toBeVisible();
    expect(document.body.innerHTML).not.toContain("docs.internal");
    rerender(
      <TranscriptDisplayMaskContext value={{ enabled: false }}>
        {draft}
      </TranscriptDisplayMaskContext>,
    );
    expect(screen.getByText("Codex: Draft Q4 release notes for docs.internal")).toBeVisible();
    rerender(
      <TranscriptDisplayMaskContext value={{ enabled: true }}>
        {draft}
      </TranscriptDisplayMaskContext>,
    );

    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.folder.create,
        projectId: workProject.id,
        title: "Draft Q4 release notes for docs.internal",
        terminalSession: {
          provider: "codex",
          sessionId: "1b4c1f2e-2222-4222-8222-222222222222",
          continuation: "text-handoff",
        },
      }),
    );
    expect(onCreated).toHaveBeenCalledTimes(1);
  });
});
