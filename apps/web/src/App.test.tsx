import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  paneBoundary,
  folderlessThreadBoundary,
  commandAudience,
  serverProjectsStub,
  federationGate,
  showRightUtilityDock,
  toolTab,
  reopenTool,
  openAddToolMenu,
  openFromPanelAdd,
  emptyFolderThreads,
  codeHomeShellBootstrap,
  composeButton,
  findComposeButton,
  pickNewThreadProject,
  firstSendDisk,
} from "./App.render.test-support";
import * as firstSendStore from "./composer/firstSendStore";
import { openNotices } from "./composer/composerNotices.test-support";
import { suggestion as otherThreadSuggestion } from "./decisions/decisions.test-fixtures";
import { noNavigatorProposals } from "./navigator/navigatorConversation.test-fixture";
import {
  decodeBindingRevisionId,
  decodeThreadWithFolderGrant,
  decodeThreadId,
  decodeCodeCheckoutIdentity,
  decodeCodeEvidenceReference,
  decodeCodePlannerView,
  decodeThreadWithCheckout,
  decodeWorkspaceOperation,
  decodeProviderInstanceId,
  decodeProviderModelId,
  LOCAL_HOST_ID,
  type CreateManagedCheckoutThreadCommand,
  type NavigatorAssistantSnapshot,
  type ShellBootstrap,
  type ShellCommand,
  type ProjectBootstrap,
  type ProviderRegistryCommand,
  type ProviderRegistryCommandResult,
} from "@octant/contracts";
import type { NavigatorAssistantClient } from "@octant/client-runtime/navigator-assistant-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import {
  FolderlessThreadClientFailure,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import type { ShellClient } from "@octant/client-runtime/shell-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { decodeAgentRunId, decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { decodeProject, decodeProjectId, decodeProjectSummary } from "@octant/contracts/projects";
import { resultPacketFixture } from "./agents/agentActivityFixtures";
import type { ContextClient } from "@octant/client-runtime/context-client";
import { applyWorkspaceOperation } from "@octant/domain/shell-policy";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  decodeFolderlessThreadCommandResult,
  decodeFolderlessThreadEventFrame,
  decodeFolderlessThreadNavigation,
  decodeFolderlessThreadView,
} from "@octant/contracts/folderless-threads";
import { App } from "./App";
import { troubleshootingAccount } from "./support/troubleshooting.test-fixtures";
import { createCheckoutThreadReadCursorStore } from "./checkout/checkoutThreadControllerState";
import { composerThreadDrafts } from "./composer/composerThreadDraftStore";
import { writeThreadArrangement } from "./shell/activityViewModel";
import { CREATE_HOST_LAST_HEALTHY_STORAGE_KEY } from "./shell/createHostPreference";
import {
  archivedFolderlessThread,
  bootstrap,
  canvasFetchPassthrough,
  folderlessShellBootstrap,
  openMoreDestination,
  chats,
  client,
  checkoutDraftShellBootstrap,
  checkoutShellBootstrap,
  codes,
  codesRecordingCreates,
  checkoutThreadId,
  contextClient,
  createdFolderlessThreadId,
  credentialHostOperations,
  deferred,
  hostClient,
  observedProvider,
  oldFolderlessThreadId,
  openAiProvider,
  findSettingsRow,
  leaveSettings,
  openSettingsFromSidebar,
  openSidebarProject,
  otherProjectId,
  projectBootstrap,
  projectId,
  projectWindowCapability,
  projects,
  projectsWithArchivedCodeProject,
  providerModel,
  providers,
  providersWithChatOnlyModel,
  providersWithToolModel,
  readyEnvironment,
  settingsPastFirstRun,
  splitChatShellBootstrap,
  windowId,
  folderDraftShellBootstrap,
  folderProjectId,
  folderProjects,
  folderThreadId,
  backFromLaunchHome,
} from "./App.test-fixtures";
import { compactionStateFixture, contextFixture } from "./context/contextFixtures";

/** Activity is the default sidebar arrangement; tests that read Projects choose it. */
function chooseProjectTree(): void {
  writeThreadArrangement("projects", undefined, globalThis, "all");
}

async function mixedProjects(): Promise<ProjectBootstrap> {
  const work = await folderProjects().bootstrap();
  const chat = decodeProjectSummary({
    id: otherProjectId,
    type: "chat",
    name: "Planning",
    lifecycle: "active",
    pinned: true,
    rank: "1/1",
    version: 1,
    createdAt: "2026-07-20T08:00:00.000Z",
    updatedAt: "2026-07-20T08:00:00.000Z",
  });
  return { ...work, active: [...work.active, chat, ...projectBootstrap().active] };
}

function workHomeShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  return {
    ...value,
    workspace: applyWorkspaceOperation(value.workspace, { kind: "set-active-mode", mode: "work" }),
  };
}

/** {@link codeHomeShellBootstrap} for a person who put open issues on Home. */
function issuesOnHomeShellBootstrap(): ShellBootstrap {
  const value = codeHomeShellBootstrap();
  return {
    ...value,
    settings: {
      ...value.settings,
      homeCards: {
        order: [],
        visibility: [],
        sections: [{ id: "new-issues", column: "main" }],
      },
    },
  };
}

/** A host with a Navigator on Model A; `opened` counts each time a surface opened it. */
function navigatorAssistantClient(opened: { count: number }): NavigatorAssistantClient {
  const snapshot = {
    status: "ready",
    settingsTarget: { section: "navigator", setting: "default-model" },
    threadId: null,
    transcript: [],
    defaultProvider: {
      providerInstanceId: "00000000-0000-4000-8000-00000000b001",
      modelId: "model-a",
    },
    imageInput: "supported",
    visionReviewer: null,
  } as unknown as NavigatorAssistantSnapshot;
  return {
    ...noNavigatorProposals,
    snapshot: async () => snapshot,
    execute: async () => {
      opened.count += 1;
      return { kind: "conversation-opened", snapshot };
    },
  };
}

/**
 * The host's answer to Home's open-issue read: one recent repository with one
 * issue nobody has picked up. Anything else is not this read's.
 */
function openIssueOnHome(url: string, init?: RequestInit): Response | undefined {
  if (!url.endsWith("/api/github/catalogue/reads")) return undefined;
  const request = JSON.parse(String(init?.body ?? "{}")) as { readonly kind?: string };
  if (request.kind === "recent-repositories") {
    return Response.json({
      kind: "recent-repositories",
      rows: [
        {
          nodeId: "R_octant",
          owner: "octant",
          name: "octant",
          visibility: "public",
          defaultBranch: "main",
          viewerPermission: "admin",
          capabilities: [],
        },
      ],
    });
  }
  if (request.kind === "issues") {
    return Response.json({
      kind: "issues",
      page: {
        rows: [
          {
            number: 42,
            title: "Fix the flaky login test",
            state: "open",
            author: "ada",
            createdAt: "2026-12-04T08:00:00.000Z",
            updatedAt: "2026-12-04T08:00:00.000Z",
            url: "https://github.com/octant/octant/issues/42",
          },
        ],
        sort: "updated-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    });
  }
  return undefined;
}

/** What agents remember stands on a tab of its own on the Project's page. */
async function openProjectMemory(
  user: ReturnType<typeof userEvent.setup>,
  overview: HTMLElement,
): Promise<void> {
  // The page's tabs stand in the header of its own pane.
  const pane = overview.closest<HTMLElement>(".workspace-pane") ?? overview;
  await user.click(await within(pane).findByRole("tab", { name: /^Memory/ }));
}

describe("App", () => {
  it("keeps thread-pane inputs stable when only its parent renders again", async () => {
    paneBoundary.observing = true;
    // Navigator's read answers from memory and records the pane's render count
    // when it does. Left to the launch's own client, it is a request to a
    // closed port whose refusal could land after the wait below and rebuild
    // Zen's callbacks on the first re-render, which failed this test on CI.
    const navigator = navigatorAssistantClient({ count: 0 });
    const navigatorAnswer = { rendersBefore: -1 };
    try {
      const props = {
        shellClient: client(bootstrap()),
        folderlessThreadClient: chats(),
        checkoutThreadClient: codes(),
        contextClient: contextClient(),
        projectClient: projects(),
        providerClient: providers(),
        hostClient: hostClient() as never,
        isNarrow: false,
        launch: { serverUrl: "http://127.0.0.1:13773", windowId },
        projectWindowCapability,
        navigatorAssistantClient: {
          ...navigator,
          snapshot: async () => {
            const snapshot = await navigator.snapshot();
            navigatorAnswer.rendersBefore = paneBoundary.renders;
            return snapshot;
          },
        },
      };
      const view = render(<App {...props} />);
      await waitFor(() => {
        expect(paneBoundary.latest?.folderlessThreadController.status).toBe("ready");
        expect(paneBoundary.latest?.checkoutThreadController.status).toBe("ready");
        // Bootstrap readiness precedes its follow-up batch. Include that real
        // data arrival before measuring an otherwise quiet parent update.
        expect(
          paneBoundary.latest?.checkoutThreadController.followUps.has(String(checkoutThreadId)),
        ).toBe(true);
        // So is Navigator's first answer, which the pane draws after it.
        expect(navigatorAnswer.rendersBefore).toBeGreaterThanOrEqual(0);
        expect(paneBoundary.renders).toBeGreaterThan(navigatorAnswer.rendersBefore);
      });
      const previous = paneBoundary.latest;
      if (previous === undefined) throw new Error("The pane must be mounted");
      for (let index = 0; index < 10; index += 1) {
        view.rerender(<App {...props} />);
        const current = paneBoundary.latest;
        if (current === undefined) throw new Error("The pane must stay mounted");
        expect(Object.keys(current)).toEqual(Object.keys(previous));
        for (const key of Object.keys(previous)) {
          expect(Reflect.get(current, key), key).toBe(Reflect.get(previous, key));
        }
      }
    } finally {
      paneBoundary.observing = false;
      paneBoundary.renders = 0;
      paneBoundary.latest = undefined;
    }
  });

  it("batches streamed Chat reply deltas so the Chat pane commits once per 50 ms beat", async () => {
    // The fake clock measures reply commits, not the nested workspace imports.
    await Promise.all([
      import("./environment/FolderlessEnvironment"),
      import("./folderless/FolderlessWorkspace"),
    ]);
    vi.useFakeTimers();
    let view: ReturnType<typeof render> | undefined;
    paneBoundary.observing = true;
    folderlessThreadBoundary.observing = true;
    paneBoundary.renders = 0;
    try {
      const now = "2026-07-20T08:00:00.000Z";
      const turnId = "00000000-0000-4000-8000-000000000951";
      const attemptId = "00000000-0000-4000-8000-000000000953";
      const chunk = (index: number, text: string) => ({
        contentId: `00000000-0000-4000-8000-${String(960 + index).padStart(12, "0")}`,
        role: "assistant" as const,
        body: text,
        digest: "b".repeat(64),
        byteLength: text.length,
      });
      const reference = (item: ReturnType<typeof chunk>) => ({
        contentId: item.contentId,
        digest: item.digest,
        byteLength: item.byteLength,
      });
      const prompt = {
        contentId: "00000000-0000-4000-8000-000000000952",
        role: "user" as const,
        body: "?",
        digest: "a".repeat(64),
        byteLength: 1,
      };
      const initialChunk = chunk(0, "start");
      const baseChat = chats();
      const baseBootstrap = await baseChat.bootstrap();
      const threadRecord = baseBootstrap.threads[0];
      if (threadRecord === undefined) throw new Error("Missing text thread fixture.");
      const snapshot = decodeFolderlessThreadView({
        thread: threadRecord,
        turns: [
          {
            id: turnId,
            threadId: oldFolderlessThreadId,
            sequence: 1,
            userMessageRef: {
              contentId: prompt.contentId,
              digest: prompt.digest,
              byteLength: prompt.byteLength,
            },
            attachmentIds: [],
            attempts: [
              {
                id: attemptId,
                turnId,
                threadId: oldFolderlessThreadId,
                providerInstanceId: threadRecord.providerInstanceId,
                providerSessionId: "00000000-0000-4000-8000-000000000954",
                modelId: "model-a",
                contextManifestId: "00000000-0000-4000-8000-000000000955",
                outcome: "streaming",
                responseRefs: [reference(initialChunk)],
                citationIds: [],
                createdAt: now,
                updatedAt: now,
              },
            ],
            createdAt: now,
          },
        ],
        lastSequence: 1,
        contents: [prompt, initialChunk],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
      });
      const streamReady = deferred<void>();
      const startBatch = deferred<void>();
      const batchDone = deferred<void>();
      const holdOpen = deferred<void>();
      const folderlessThreadClient: FolderlessThreadClient = {
        ...baseChat,
        thread: vi.fn(async () => snapshot),
        subscribe: vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
          signal.addEventListener(
            "abort",
            () => {
              startBatch.resolve();
              holdOpen.resolve();
            },
            { once: true },
          );
          streamReady.resolve();
          await startBatch.promise;
          for (let index = 1; index <= 20; index += 1) {
            const delta = chunk(index, `-${index}`);
            yield decodeFolderlessThreadEventFrame({
              threadId: oldFolderlessThreadId,
              sequence: index + 1,
              event: {
                kind: "attempt-response-appended",
                threadId: oldFolderlessThreadId,
                turnId,
                attemptId,
                responseRef: reference(delta),
                updatedAt: now,
              },
              contents: [delta],
            });
          }
          batchDone.resolve();
          await holdOpen.promise;
        }),
      };
      const baseShell = folderlessShellBootstrap();
      const folderlessThreadLayout = baseShell.workspace.layouts.chat;
      if (folderlessThreadLayout.kind !== "pane")
        throw new Error("Expected the default Chat pane.");
      const shellBootstrap: ShellBootstrap = {
        ...baseShell,
        workspace: applyWorkspaceOperation(
          baseShell.workspace,
          decodeWorkspaceOperation({
            kind: "open-surface",
            mode: "chat",
            paneId: String(folderlessThreadLayout.paneId),
            surface: {
              kind: "thread",
              id: "00000000-0000-4000-8000-000000000831",
              threadId: oldFolderlessThreadId,
              mode: "chat",
              title: "Older chat",
            },
          }),
        ),
      };
      view = render(
        <App
          shellClient={client(shellBootstrap)}
          folderlessThreadClient={folderlessThreadClient}
          checkoutThreadClient={codes()}
          contextClient={contextClient()}
          projectClient={projects()}
          providerClient={providers()}
          hostClient={hostClient() as never}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectWindowCapability={projectWindowCapability}
        />,
      );
      await vi.waitFor(() => {
        expect(paneBoundary.latest?.folderlessThreadController.status).toBe("ready");
        expect(paneBoundary.latest?.checkoutThreadController.status).toBe("ready");
        expect(
          paneBoundary.latest?.checkoutThreadController.followUps.has(String(checkoutThreadId)),
        ).toBe(true);
      });
      await act(() => vi.dynamicImportSettled());
      await vi.waitFor(() =>
        expect(folderlessThreadBoundary.latest?.controller.activeView?.lastSequence).toBe(1),
      );
      await streamReady.promise;

      // Drain startup's deferred read-cursor notification before measuring
      // reply publication, with every timer owned by the same fake clock.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      const chatRendersBeforeBatch = folderlessThreadBoundary.renders;
      const paneRendersBeforeBatch = paneBoundary.renders;
      startBatch.resolve();
      await batchDone.promise;
      await act(async () => {
        for (let tick = 0; tick < 30; tick += 1) await Promise.resolve();
      });
      expect(folderlessThreadBoundary.renders - chatRendersBeforeBatch).toBe(0);
      expect(paneBoundary.renders - paneRendersBeforeBatch).toBe(0);
      expect(folderlessThreadBoundary.latest?.controller.activeView?.lastSequence).toBe(1);

      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(folderlessThreadBoundary.latest?.controller.activeView?.lastSequence).toBe(21);
      expect(folderlessThreadBoundary.renders - chatRendersBeforeBatch).toBe(1);
      expect(paneBoundary.renders - paneRendersBeforeBatch).toBe(0);
      view.unmount();
    } finally {
      view?.unmount();
      vi.useRealTimers();
      paneBoundary.observing = false;
      paneBoundary.renders = 0;
      paneBoundary.latest = undefined;
      folderlessThreadBoundary.observing = false;
      folderlessThreadBoundary.renders = 0;
      folderlessThreadBoundary.latest = undefined;
    }
  });

  it("opens a created Code task while the first provider turn is still starting", async () => {
    const user = userEvent.setup();
    const base = codes();
    const initial = await base.bootstrap();
    let createdThread = initial.threads[0];
    const pendingStart = deferred<Awaited<ReturnType<CheckoutThreadClient["putEvidence"]>>>();
    const codeApi: CheckoutThreadClient = {
      ...base,
      execute: vi.fn<CheckoutThreadClient["execute"]>(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          const checkout = initial.checkouts[0];
          if (checkout === undefined || createdThread === undefined)
            throw new Error("Missing fixture");
          return {
            kind: "checkout-prepared",
            bindingRevisionId: createdThread.bindingRevisionId,
            checkout,
          };
        }
        if (command.kind === THREAD_COMMAND.checkout.create) {
          createdThread = command.thread;
          return { kind: "thread-created", thread: command.thread };
        }
        throw new Error(`Unexpected ${command.kind}`);
      }),
      putEvidence: vi.fn(() => pendingStart.promise),
      thread: vi.fn(async () => {
        const view = await base.thread(checkoutThreadId);
        if (createdThread === undefined) throw new Error("Missing thread");
        return { ...view, thread: createdThread };
      }),
    };
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Open immediately",
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Open immediately" }),
    ).toBeVisible();
    await waitFor(() => expect(codeApi.putEvidence).toHaveBeenCalled());
    expect(screen.queryByText("Starting the first turn…")).not.toBeInTheDocument();
  });

  it("puts a thread under a coordinator from its row's menu, and takes it back with Undo", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const base = codes();
    const initial = await base.bootstrap();
    const ordinary = initial.threads[0];
    if (ordinary === undefined) throw new Error("Expected the fixture thread.");
    const lead = decodeThreadWithCheckout({
      ...ordinary,
      id: "20000000-0000-4000-8000-0000000009c1",
      title: "Release lead",
      coordinator: true,
    });
    const directed = decodeThreadWithCheckout({
      ...ordinary,
      version: 2,
      coordinatorDirection: {
        directionId: "90000000-0000-4000-8000-000000000001",
        coordinatorThreadId: lead.id,
        since: ordinary.createdAt,
      },
    });
    const second = decodeThreadWithCheckout({
      ...ordinary,
      id: "20000000-0000-4000-8000-0000000009c2",
      title: "Second piece",
    });
    let listed = ordinary;
    const sent: Array<Record<string, unknown>> = [];
    const execute = async (command: { readonly kind: string }) => {
      sent.push(command as never);
      if (command.kind === THREAD_COMMAND.checkout.previewDirection) {
        return {
          kind: "thread-direction-previewed",
          version: 6,
          wake: "available",
          threads: [{ status: "eligible", threadId: ordinary.id, version: 1, state: "idle" }],
        };
      }
      if (command.kind === THREAD_COMMAND.checkout.directThreads) {
        listed = directed;
        return { kind: "threads-directed", threads: [directed] };
      }
      if (command.kind === THREAD_COMMAND.checkout.handBack) {
        listed = { ...ordinary, version: 3 as never };
        return { kind: "thread-updated", thread: listed };
      }
      return command;
    };
    render(
      <App
        checkoutThreadClient={
          {
            ...base,
            execute,
            bootstrap: async () => ({ ...initial, threads: [listed, second, lead] }),
            navigation: async () => ({
              ...(await base.navigation()),
              threads: [listed, second, lead],
            }),
          } as never
        }
        folderlessThreadClient={chats()}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("textbox", { name: "First message" });
    const row = () => screen.getByRole("button", { name: /^Controller foundation/ });
    await waitFor(() => expect(row()).toBeVisible());
    await user.pointer({ target: row(), keys: "[MouseRight]" });
    await user.hover(await screen.findByRole("menuitem", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Coordinate…" }));

    const review = await screen.findByRole("dialog", { name: "Coordinate this thread?" });
    expect(await within(review).findByText("Idle")).toBeVisible();
    expect(sent.map(({ kind }) => kind)).not.toContain(THREAD_COMMAND.checkout.directThreads);
    await user.click(within(review).getByRole("button", { name: "Coordinate" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent.at(-1)).toMatchObject({
      kind: THREAD_COMMAND.checkout.directThreads,
      threadId: lead.id,
      expectedVersion: 6,
      threads: [{ threadId: ordinary.id, expectedVersion: 1 }],
      wake: false,
    });
    expect(await screen.findByText("Release lead now directs the thread")).toBeVisible();
    await waitFor(() => expect(row()).toHaveAccessibleName(/Release lead/));

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(sent.at(-1)).toMatchObject({
        kind: THREAD_COMMAND.checkout.handBack,
        threadId: ordinary.id,
        expectedVersion: 2,
      }),
    );
    await waitFor(() => expect(row()).not.toHaveAccessibleName(/Release lead/));

    // Two selected rows go to the same review, from the selection's own menu.
    const other = screen.getByRole("button", { name: /^Second piece/ });
    fireEvent.click(row(), { metaKey: true });
    fireEvent.click(other, { metaKey: true });
    fireEvent.contextMenu(other);
    const selected = await screen.findByRole("menu", { name: "Actions for 2 selected threads" });
    fireEvent.click(await within(selected).findByRole("menuitem", { name: "Coordinate…" }));
    expect(await screen.findByRole("dialog", { name: "Coordinate 2 threads?" })).toHaveTextContent(
      "Second piece",
    );
  }, 30_000);

  it("lists a coordinator under Across Projects once the host records other Projects for it", async () => {
    chooseProjectTree();
    const awayId = "00000000-0000-4000-8000-0000000009a1";
    const base = codes();
    const initial = await base.bootstrap();
    const facts = projectBootstrap();
    const home = facts.active.find((project) => project.type === "code");
    if (home === undefined) throw new Error("Expected a Code Project");
    const threads = initial.threads.map((thread) =>
      decodeThreadWithCheckout({
        ...thread,
        title: "Release lead",
        coordinator: true,
        coordinatorScope: {
          projects: [{ projectId: awayId, entryId: awayId, addedAt: thread.createdAt }],
        },
      }),
    );
    render(
      <App
        checkoutThreadClient={{
          ...base,
          bootstrap: async () => ({ ...initial, threads }),
          navigation: async () => ({ ...(await base.navigation()), threads }),
        }}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({
          ...facts,
          active: [
            ...facts.active,
            decodeProjectSummary({ ...home, id: awayId, name: "Website", rank: "9/1" }),
          ],
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole("group", { name: "Across Projects" })).getByText("Release lead"),
      ).toBeVisible(),
    );
  });

  it.each(["composer", "planner", "planner, where the host sends the message"] as const)(
    "moves managed-worktree progress below the first prompt from the %s",
    async (source) => {
      const planned = source !== "composer";
      const hostSends = planned && source !== "planner";
      await Promise.all([
        import("./environment/CheckoutEnvironment"),
        import("./checkout/CodeWorkspaceTab"),
        import("./checkout/CodeWorkspace"),
        import("./checkout/CodeOverview"),
        import("./projects/ProjectOverview"),
      ]);
      const user = userEvent.setup();
      const base = codes();
      const original = await base.thread(checkoutThreadId);
      const releaseCheckout = deferred<void>();
      const pendingStart = deferred<Awaited<ReturnType<CheckoutThreadClient["putEvidence"]>>>();
      let view = original;
      const promptText = "Check the new branch";
      const promptEvidence = decodeCodeEvidenceReference({
        contentId: "90000000-0000-4000-8000-000000000002",
        digest: "a".repeat(64),
        byteLength: promptText.length,
      });
      const createdWorktree = (command: CreateManagedCheckoutThreadCommand) => {
        const checkout = decodeCodeCheckoutIdentity({
          ...original.checkout,
          kind: "managed-worktree",
          ownershipReceiptId: "90000000-0000-4000-8000-000000000001",
        });
        if (checkout.kind !== "managed-worktree") throw new Error("Expected a managed checkout");
        const thread = decodeThreadWithCheckout({
          ...original.thread,
          id: command.threadId,
          title: command.title,
        });
        view = { ...original, thread, checkout };
        return {
          kind: "managed-thread-created" as const,
          thread,
          checkout,
          provenance: {
            receiptId: checkout.ownershipReceiptId,
            mode: "local" as const,
            branch: "main",
            resolvedHead: "a".repeat(40),
          },
        };
      };
      const observedAt = original.checkout.observedAt;
      const planner = decodeCodePlannerView({
        designation: { kind: "none", projectId, updatedAt: observedAt },
        designationVersion: 0,
        proposals: [
          {
            proposal: {
              id: "70000000-0000-4000-8000-000000000003",
              projectId,
              plannerThreadId: checkoutThreadId,
              title: promptText,
              intent: promptText,
              proposedAt: observedAt,
              status: "pending",
            },
            proposalVersion: 2,
          },
        ],
      });
      const executePlannerProposal = vi.fn<
        NonNullable<CheckoutThreadClient["executePlannerProposal"]>
      >(async (command) => {
        if (
          command.kind !== "confirm-planner-work-proposal" ||
          command.creation.kind !== THREAD_COMMAND.checkout.createManaged
        ) {
          throw new Error("Expected a managed worktree planner approval");
        }
        const review = planner.proposals[0];
        if (review === undefined) throw new Error("Expected a proposal");
        await releaseCheckout.promise;
        const creation = createdWorktree(command.creation);
        return {
          status: "confirmed",
          proposal: {
            ...review.proposal,
            status: "confirmed",
            resolvedAt: observedAt,
            createdThreadId: creation.thread.id,
          },
          creation,
          ...(hostSends ? { firstMessage: "sent" as const } : {}),
        };
      });
      const codeApi: CheckoutThreadClient = {
        ...base,
        thread: vi.fn(async () => view),
        putEvidence: vi.fn(() => pendingStart.promise),
        executeOperation: vi.fn<CheckoutThreadClient["executeOperation"]>(async (command, signal) =>
          command.kind === "start-provider-turn"
            ? { kind: "provider-turn-state", operationId: command.operationId, state: "running" }
            : base.executeOperation(command, signal),
        ),
        subscribeOperation: vi.fn(async function* () {}),
        ...(planned
          ? {
              readPlanner: async () => planner,
              executePlannerProposal,
              bootstrap: async () => {
                const result = await base.bootstrap();
                return {
                  ...result,
                  settings: {
                    ...result.settings,
                    defaultModel: {
                      providerInstanceId: decodeProviderInstanceId(
                        "90000000-0000-4000-8000-000000000001",
                      ),
                      modelId: decodeProviderModelId("gpt-5"),
                    },
                  },
                };
              },
            }
          : {}),
        execute: vi.fn<CheckoutThreadClient["execute"]>(async (command, signal, progress) => {
          if (command.kind === "get-worktree-remote-facts")
            return { kind: "worktree-remote-facts-retrieved", projectId, facts: { remotes: [] } };
          if (command.kind === "list-code-worktree-refs")
            return { kind: "worktree-refs-listed", projectId, refs: [] };
          if (command.kind === "list-code-worktree-branch-names")
            return { kind: "worktree-branch-names-listed", projectId, names: [], truncated: false };
          if (command.kind === "prepare-code-project-checkout") {
            return {
              kind: "checkout-prepared",
              bindingRevisionId: original.thread.bindingRevisionId,
              checkout: original.checkout,
            };
          }
          if (command.kind !== THREAD_COMMAND.checkout.createManaged)
            return base.execute(command, signal);
          progress?.({ phase: "source" });
          progress?.({ phase: "checkout", sourceMs: 42 });
          await releaseCheckout.promise;
          progress?.({ phase: "ready", checkoutMs: 83 });
          return createdWorktree(command);
        }),
      };
      const initial = checkoutDraftShellBootstrap(projectId);
      let shell = initial;
      let projectApi = projects();
      if (planned) {
        const workspace = applyWorkspaceOperation(
          initial.workspace,
          decodeWorkspaceOperation({
            kind: "open-surface",
            mode: "code",
            paneId: String(initial.workspace.activePaneIds.code),
            surface: {
              kind: "project",
              id: "00000000-0000-4000-8000-000000000630",
              projectId,
              mode: "code",
              title: "Octant",
            },
          }),
        );
        shell = { ...initial, workspace, workspaceVersion: workspace.version };
        const projectFacts = projectBootstrap();
        projectApi = projects({
          ...projectFacts,
          active: projectFacts.active.map((project) =>
            project.type === "code"
              ? { ...project, newThreadWorkspace: "managed-worktree" }
              : project,
          ),
          availability: [{ projectId, status: "available", observedAt }],
        });
        vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
      }
      render(
        <App
          checkoutThreadClient={codeApi}
          contextClient={contextClient()}
          hostClient={hostClient() as never}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projectApi}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(shell)}
        />,
      );
      // The planner's window puts its thread back; the composer's opens Home.
      if (source === "composer") await backFromLaunchHome(user);
      if (planned) {
        // The page opens on its threads and says a proposal waits.
        await user.click(await screen.findByRole("button", { name: "Review" }, { timeout: 8000 }));
        await user.click(
          await screen.findByRole("button", { name: "Review and approve" }, { timeout: 8000 }),
        );
        const composer = within(
          await screen.findByRole("dialog", { name: "Approve coordinator proposal" }),
        );
        expect(
          composer.getByRole("button", { name: /^Where this thread works: New worktree/ }),
        ).toBeVisible();
        const approve = composer.getByRole("button", {
          name: "Approve and start described thread",
        });
        await waitFor(() => expect(approve).toBeEnabled());
        await user.click(approve);
        await waitFor(() => expect(executePlannerProposal).toHaveBeenCalledOnce());
        const pending = await composer.findByRole("list", { name: "Worktree setup stages" });
        expect(pending).toHaveTextContent("Check out filesPending");
        expect(codeApi.putEvidence).not.toHaveBeenCalled();
      } else {
        await user.click(await screen.findByRole("button", { name: /^Where this thread works/ }));
        await user.click(await screen.findByRole("radio", { name: /New worktree/ }));
        await user.keyboard("{Escape}");
        await user.type(screen.getByRole("textbox", { name: "First message" }), promptText);
        await user.click(screen.getByRole("button", { name: "Create thread" }));
        const draftProgress = await screen.findByRole("list", { name: "Worktree setup stages" });
        expect(draftProgress).toHaveTextContent("Done · 42 ms");
        expect(draftProgress).toHaveTextContent("Check out filesRunning");
      }

      releaseCheckout.resolve();
      const pane = await screen.findByRole("region", {
        name: "Workspace pane: Check the new branch",
      });
      const prompt = await within(pane).findByRole(
        "article",
        { name: "Your message" },
        { timeout: 8000 },
      );
      const progress = await within(pane).findByRole("list", { name: "Worktree setup stages" });
      expect(
        prompt.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(progress).toHaveTextContent(planned ? "Check out filesDone" : "Done · 83 ms");
      expect(prompt).toHaveTextContent(promptText);
      if (hostSends) {
        await within(pane).findByText("Worktree ready");
        expect(codeApi.putEvidence).not.toHaveBeenCalled();
        expect(codeApi.executeOperation).not.toHaveBeenCalledWith(
          expect.objectContaining({ kind: "start-provider-turn" }),
        );
        return;
      }
      await waitFor(() =>
        expect(codeApi.putEvidence).toHaveBeenCalledExactlyOnceWith(view.thread.id, promptText),
      );
      const saved = [...firstSendDisk.values()][0]?.firstSend;
      if (source === "composer") {
        expect(saved).toMatchObject({
          mode: "code",
          threadId: view.thread.id,
          phase: "created",
          binding: view.checkout.id,
          operationId: expect.any(String),
        });
      }
      pendingStart.resolve(promptEvidence);
      await waitFor(() =>
        expect(codeApi.executeOperation).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "start-provider-turn",
            threadId: view.thread.id,
            checkoutId: view.checkout.id,
            prompt: promptEvidence,
            ...(saved?.mode === "code" ? { operationId: saved.operationId } : {}),
          }),
        ),
      );
      await waitFor(() => expect(firstSendDisk.size).toBe(0));
      const ready = await within(pane).findByText("Worktree ready");
      expect(ready.closest("details")).not.toHaveAttribute("open");
    },
  );

  it.each(["attachment", "evidence", "acknowledgement"] as const)(
    "recovers a Code start after a lost %s without a second create or automatic turn",
    async (failure) => {
      const message =
        failure === "attachment" ? "See the attached pasted-text-1.txt." : "Open immediately";
      const conversationWindow = vi.fn(async (threadId: string) => ({
        threadId,
        turns: [] as Array<{
          operationId: string;
          checkoutId: string;
          providerInstanceId: string | undefined;
        }>,
      }));
      await Promise.all([
        import("./environment/CheckoutEnvironment"),
        import("./checkout/CodeWorkspaceTab"),
        import("./checkout/CodeWorkspace"),
      ]);
      const user = userEvent.setup();
      const base = codes();
      const initial = await base.bootstrap();
      let createdThread = initial.threads[0];
      const codeApi: CheckoutThreadClient = {
        ...base,
        bootstrap: vi.fn(async () => ({
          ...initial,
          threads: createdThread === undefined ? initial.threads : [createdThread],
        })),
        execute: vi.fn<CheckoutThreadClient["execute"]>(async (command) => {
          if (command.kind === "prepare-code-project-checkout") {
            const checkout = initial.checkouts[0];
            if (checkout === undefined || createdThread === undefined)
              throw new Error("Missing fixture");
            return {
              kind: "checkout-prepared",
              bindingRevisionId: createdThread.bindingRevisionId,
              checkout,
            };
          }
          if (command.kind === THREAD_COMMAND.checkout.create) {
            createdThread = command.thread;
            return { kind: "thread-created", thread: command.thread };
          }
          throw new Error(`Unexpected ${command.kind}`);
        }),
        putAttachment: vi.fn(async () => {
          throw new Error("Could not upload");
        }),
        putEvidence: vi.fn(async () => {
          if (failure === "evidence") throw new Error("Evidence storage unavailable");
          return decodeCodeEvidenceReference({
            contentId: crypto.randomUUID(),
            digest: "a".repeat(64),
            byteLength: message.length,
          });
        }),
        executeOperation: vi.fn(async () => {
          throw new Error("Connection lost");
        }),
        conversationWindow: conversationWindow as never,
        thread: vi.fn(async () => {
          const view = await base.thread(checkoutThreadId);
          if (createdThread === undefined) throw new Error("Missing thread");
          return { ...view, thread: createdThread };
        }),
      };
      const show = () =>
        render(
          <App
            checkoutThreadClient={codeApi}
            contextClient={contextClient()}
            hostClient={hostClient() as never}
            isNarrow={false}
            launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
            projectClient={projects()}
            projectWindowCapability={projectWindowCapability}
            providerClient={providersWithToolModel()}
            shellClient={client(checkoutDraftShellBootstrap(projectId))}
          />,
        );
      const app = show();
      await backFromLaunchHome(user);
      const prompt = await screen.findByRole("textbox", { name: "First message" });
      if (failure === "attachment") {
        prompt.focus();
        fireEvent.paste(prompt, {
          clipboardData: {
            getData: (type: string) => (type === "text/plain" ? "x".repeat(40 * 1024) : ""),
            files: [],
            items: [],
            types: ["text/plain"],
          },
        });
        expect(await screen.findByText("pasted-text-1.txt")).toBeVisible();
      } else await user.type(prompt, message);
      await user.click(screen.getByRole("button", { name: "Create thread" }));
      expect(
        await screen.findByRole("region", { name: `Workspace pane: ${message}` }),
      ).toBeVisible();
      await act(() => vi.dynamicImportSettled());
      await screen.findByRole("button", {
        name: failure === "acknowledgement" ? "Check again" : "Restore draft",
      });
      app.unmount();
      show();
      if (failure === "acknowledgement") {
        const check = await screen.findByRole("button", { name: "Check again" });
        const receipt = [...firstSendDisk.values()][0]?.firstSend;
        if (receipt?.mode !== "code" || !receipt.binding) throw new Error("Missing Code receipt");
        expect(receipt.phase).toBe("sending");
        expect(codeApi.executeOperation).toHaveBeenCalledWith(
          expect.objectContaining({
            operationId: receipt.operationId,
            threadId: receipt.threadId,
            checkoutId: receipt.binding,
          }),
        );
        expect(conversationWindow).toHaveBeenCalledWith(receipt.threadId, {
          through: receipt.operationId,
          limit: 1,
        });
        expect(screen.queryByRole("button", { name: "Restore draft" })).toBeNull();
        conversationWindow.mockResolvedValue({
          threadId: receipt.threadId,
          turns: [
            {
              operationId: receipt.operationId,
              checkoutId: receipt.binding,
              providerInstanceId: receipt.providerInstanceId,
            },
          ],
        });
        await user.click(check);
        expect(await screen.findByRole("button", { name: "Open thread" })).toBeVisible();
        expect(codeApi.executeOperation).toHaveBeenCalledOnce();
        expect(
          vi
            .mocked(codeApi.execute)
            .mock.calls.filter(([command]) => command.kind === THREAD_COMMAND.checkout.create),
        ).toHaveLength(1);
        return;
      }
      if (failure === "attachment") {
        expect(codeApi.putEvidence).not.toHaveBeenCalled();
      } else expect(codeApi.putEvidence).toHaveBeenCalledOnce();
      const restore = await screen.findByRole("button", { name: "Restore draft" });
      expect(codeApi.executeOperation).not.toHaveBeenCalled();
      await user.click(restore);
      await waitFor(() =>
        expect([...firstSendDisk.values()]).toMatchObject([
          {
            location: {
              composerId: createdThread?.id,
              threadId: createdThread?.id,
              binding: createdThread?.checkoutId,
            },
            draft: {
              text: message,
              ...(failure === "attachment"
                ? { files: [{ name: "pasted-text-1.txt", size: 40 * 1024 }] }
                : { typed: true }),
            },
          },
        ]),
      );
      expect(
        vi
          .mocked(codeApi.execute)
          .mock.calls.filter(([command]) => command.kind === THREAD_COMMAND.checkout.create),
      ).toHaveLength(1);
      expect(codeApi.executeOperation).not.toHaveBeenCalled();
      expect(screen.queryByRole("article", { name: "Your message" })).not.toBeInTheDocument();
    },
  );

  it("starts a checkout thread with ⌘↩ without opening it, and reports its refusal to the composer that stayed", async () => {
    const user = userEvent.setup();
    const base = codes();
    const initial = await base.bootstrap();
    let createdThread = initial.threads[0];
    const codeApi: CheckoutThreadClient = {
      ...base,
      bootstrap: vi.fn(async () => ({
        ...initial,
        threads: createdThread === undefined ? initial.threads : [createdThread],
      })),
      execute: vi.fn<CheckoutThreadClient["execute"]>(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          const checkout = initial.checkouts[0];
          if (checkout === undefined || createdThread === undefined)
            throw new Error("Missing fixture");
          return {
            kind: "checkout-prepared",
            bindingRevisionId: createdThread.bindingRevisionId,
            checkout,
          };
        }
        if (command.kind === THREAD_COMMAND.checkout.create) {
          createdThread = command.thread;
          return { kind: "thread-created", thread: command.thread };
        }
        throw new Error(`Unexpected ${command.kind}`);
      }),
      putEvidence: vi.fn(async () => {
        throw new Error("Evidence storage unavailable");
      }),
    };
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Stay right here");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.checkout.create }),
      ),
    );
    await waitFor(() => expect(codeApi.putEvidence).toHaveBeenCalled());
    // The first turn failed after the thread was made: the refusal is the
    // stayed composer's to show, in its own pill, not the draft's alert.
    expect(await screen.findByText("Couldn't start the thread.")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Workspace pane: Stay right here" })).toBeNull();
    expect([...firstSendDisk.values()]).toMatchObject([
      { firstSend: { mode: "code", phase: "created" }, draft: { text: "Stay right here" } },
    ]);
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("");
  });

  it("tells the user why a checkout draft bound to a vanished Project cannot start, and creates nothing", async () => {
    const user = userEvent.setup();
    const codeApi = codesRecordingCreates();
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectsWithArchivedCodeProject()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutDraftShellBootstrap(otherProjectId))}
      />,
    );
    await backFromLaunchHome(user);

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Fix the parser");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(
      await screen.findByText(
        "The folder this draft was started in is no longer available. Choose another folder before starting the thread.",
      ),
    ).toBeVisible();
    // The active "Octant" Project must never stand in for the archived one.
    for (const [command] of codeApi.execute.mock.calls) {
      expect(String((command as { readonly kind: string }).kind)).not.toMatch(/^create-/);
    }
  });

  /**
   * A ready provider that reports only chat-only models offers no usable Code
   * model. The Code create paths must say so instead of falling back to the
   * first picker entry — which the picker itself marks unusable — and failing
   * only after the work exists.
   */
  it("starts the checkout draft on the shared default rather than the first catalogued model", async () => {
    const user = userEvent.setup();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (observed === undefined || first === undefined) throw new Error("Missing provider fixture");
    const modelId = decodeProviderModelId("default-code-model");
    const codeApi = codesRecordingCreates();
    const checkoutThreadBootstrap = await codeApi.bootstrap();
    render(
      <App
        checkoutThreadClient={{
          ...codeApi,
          bootstrap: async () => ({
            ...checkoutThreadBootstrap,
            settings: {
              ...checkoutThreadBootstrap.settings,
              defaultModel: { providerInstanceId: observed.instanceId, modelId },
            },
          }),
        }}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={{
          ...providerApi,
          bootstrap: async () => ({
            ...catalog,
            observedStates: [
              {
                ...observed,
                models: [first, { ...first, id: modelId, displayName: "Default Code model" }],
              },
            ],
          }),
        }}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Use the configured default",
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.create,
          thread: expect.objectContaining({ providerInstanceId: observed.instanceId, modelId }),
        }),
      ),
    );
  });

  it("starts a fresh checkout thread on the default saved after onboarding", async () => {
    const user = userEvent.setup();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (observed === undefined || first === undefined) throw new Error("Missing provider fixture");
    const modelA = decodeProviderModelId("onboarding-model-a");
    const modelB = decodeProviderModelId("settings-model-b");
    const providerClient = {
      ...providerApi,
      bootstrap: vi.fn(async () => ({
        ...catalog,
        observedStates: [
          {
            ...observed,
            models: [
              { ...first, id: modelA, displayName: "Model A" },
              { ...first, id: modelB, displayName: "Model B" },
            ],
          },
        ],
      })),
    };
    const codeApi = codesRecordingCreates();
    const initialCode = await codeApi.bootstrap();
    const checkout = initialCode.checkouts[0];
    if (checkout === undefined) throw new Error("Missing checkout fixture");
    let checkoutSettings = { ...initialCode.settings, requireGitRepository: false };
    const execute = vi.fn<CheckoutThreadClient["execute"]>(async (command) => {
      if (command.kind === THREAD_COMMAND.checkout.updateSettings) {
        checkoutSettings = {
          ...checkoutSettings,
          ...(command.defaultModel === undefined || command.defaultModel === null
            ? {}
            : { defaultModel: command.defaultModel }),
          defaultExecutionPolicy: command.defaultExecutionPolicy,
          defaultPermissionPersistence: command.defaultPermissionPersistence,
          ...(command.defaultAutoApprove === undefined
            ? {}
            : { defaultAutoApprove: command.defaultAutoApprove }),
          version: (command.expectedVersion + 1) as typeof checkoutSettings.version,
        };
        return { kind: "settings-updated", settings: checkoutSettings };
      }
      if (command.kind === "prepare-code-project-checkout") {
        return {
          kind: "checkout-prepared",
          bindingRevisionId: decodeBindingRevisionId("30000000-0000-4000-8000-000000000099"),
          checkout,
        };
      }
      if (command.kind === THREAD_COMMAND.checkout.create)
        return { kind: "thread-created", thread: command.thread };
      throw new Error(`Unhandled ${command.kind}`);
    });
    const checkoutThreadClient = {
      ...codeApi,
      bootstrap: vi.fn(async () => ({ ...initialCode, settings: checkoutSettings })),
      execute,
    };
    const initialShell = checkoutShellBootstrap();
    const shellClient = client({
      ...initialShell,
      settings: { ...initialShell.settings, firstRunOnboarding: "pending" },
    });

    const projectCatalog = projectBootstrap();
    render(
      <App
        checkoutThreadClient={checkoutThreadClient}
        contextClient={contextClient()}
        hostClient={firstRunComputer()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({
          ...projectCatalog,
          active: projectCatalog.active.map((project) => ({
            ...project,
            repositoryHost: "github.com",
          })),
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerClient}
        shellClient={shellClient}
      />,
    );

    const onboarding = await screen.findByRole("dialog", { name: "Welcome to Octant" });
    await user.click(await within(onboarding).findByRole("button", { name: "Change Model" }));
    await user.click(await screen.findByRole("option", { name: /Model A/ }));
    await user.click(within(onboarding).getByRole("button", { name: /^Providers / }));
    await user.click(within(onboarding).getByRole("button", { name: "Set up a provider" }));
    const account = await screen.findByRole("dialog", { name: "Add provider" });
    await user.click(within(account).getByRole("button", { name: "Cancel" }));
    await user.click(await within(onboarding).findByText("How it works"));
    await user.click(await within(onboarding).findByRole("button", { name: "Provider settings" }));
    await user.click(await screen.findByRole("button", { name: "Threads" }));
    await user.click(
      screen.getByRole("button", { name: "Default provider and model for general threads" }),
    );
    await user.click(await screen.findByRole("option", { name: /Model B/ }));
    await leaveSettings(user);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Settings" })).toBeNull());

    const returnedOnboarding = await screen.findByRole("dialog", { name: "Welcome to Octant" });
    expect(within(returnedOnboarding).getByText("No Project")).toBeVisible();
    await user.click(within(returnedOnboarding).getByRole("button", { name: "Change Project" }));
    const folderPicker = within(returnedOnboarding).queryByRole("combobox", {
      name: "First thread folder",
    });
    if (folderPicker) await user.click(folderPicker);
    await user.click(
      await screen.findByRole(folderPicker ? "option" : "radio", { name: "Octant" }),
    );
    await user.click(within(returnedOnboarding).getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Optional setup" }));
    await user.click(await screen.findByText("Check capabilities"));
    await user.click(screen.getByRole("button", { name: "Check now" }));
    // A fallback host is also present on repositories with no remotes.
    expect(screen.getByText("Git remote").nextElementSibling).toHaveTextContent("Not reported");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("button", { name: "Map the codebase" }));
    await user.click(await screen.findByRole("button", { name: "Start a thread" }));
    await act(() => vi.dynamicImportSettled());
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() =>
      expect(prompt).toHaveValue(
        "Map this codebase. Show the main entry points, how the parts fit together and which files to read first.",
      ),
    );
    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.checkout.create }),
    );
    await user.clear(prompt);
    await user.type(prompt, "Use the updated default");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.create,
          thread: expect.objectContaining({
            providerInstanceId: observed.instanceId,
            modelId: modelB,
          }),
        }),
      ),
    );
  });

  function firstRunComputer(platform: "darwin" | "win32" = "darwin") {
    return {
      list: vi.fn(async () => [
        {
          hostId: LOCAL_HOST_ID,
          displayName: "This computer",
          health: "healthy" as const,
          capabilities: ["chat", "work", "code"],
          platform,
        },
      ]),
    };
  }

  async function firstRunWithoutFolder(
    options: {
      readonly gitRequired?: boolean;
      readonly platform?: "darwin" | "win32";
      readonly hostUnread?: boolean;
      readonly projectsUnread?: boolean;
    } = {},
  ) {
    const codeApi = codes();
    const initialCode = await codeApi.bootstrap();
    const settings = {
      ...initialCode.settings,
      requireGitRepository: options.gitRequired === true,
    };
    vi.mocked(codeApi.bootstrap).mockResolvedValue({ ...initialCode, settings });
    vi.mocked(codeApi.execute).mockImplementation(async (command) => {
      if (command.kind !== THREAD_COMMAND.checkout.updateSettings)
        throw new Error(`Unexpected ${command.kind}`);
      return { kind: "settings-updated", settings };
    });
    const computer = firstRunComputer(options.platform);
    if (options.hostUnread) computer.list.mockRejectedValue(new Error("Host unavailable"));
    const projectApi = projects({ ...projectBootstrap(), active: [], availability: [] });
    if (options.projectsUnread)
      vi.mocked(projectApi.bootstrap).mockRejectedValue(new Error("Projects unavailable"));
    const createScratchProject = vi.fn();
    const initialShell = bootstrap();
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={computer}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={{ ...projectApi, createScratchProject }}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...initialShell,
          settings: { ...initialShell.settings, firstRunOnboarding: "pending" },
        })}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Welcome to Octant" });
    await waitFor(() => expect(computer.list).toHaveBeenCalled());
    await act(() => vi.dynamicImportSettled());
    return { setup: within(dialog), createScratchProject, codeApi };
  }

  it("opens a No Project draft from first run without creating a folder or sending a turn", async () => {
    const { setup, createScratchProject, codeApi } = await firstRunWithoutFolder();
    await userEvent.click(await setup.findByRole("button", { name: "Start a thread" }));
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByRole("button", { name: "Project: No Project" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("");
    expect(screen.queryByRole("dialog", { name: "Welcome to Octant" })).toBeNull();
    expect(createScratchProject).not.toHaveBeenCalled();
    expect(codeApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.checkout.create }),
    );
  });

  it.each([
    { reason: "Git is required", options: { gitRequired: true } },
    { reason: "the host runs Windows", options: { platform: "win32" } },
    { reason: "the host could not be read", options: { hostUnread: true } },
    { reason: "the Project list could not be read", options: { projectsUnread: true } },
  ] as const)("still asks for a folder in first run when $reason", async ({ options }) => {
    const { setup } = await firstRunWithoutFolder(options);
    expect(await setup.findByRole("list", { name: "Needs a Project" })).toBeVisible();
    expect(setup.getByRole("button", { name: "Choose a folder…" })).toBeVisible();
    expect(setup.queryByRole("button", { name: "Start a thread" })).toBeNull();
  });

  it("keeps Chat's model choice when switching from a checkout draft with its own default", async () => {
    const user = userEvent.setup();
    chooseProjectTree();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (observed === undefined || first === undefined) throw new Error("Missing provider fixture");
    const chatModelId = decodeProviderModelId("chat-draft-model");
    const codeModelId = decodeProviderModelId("code-draft-model");
    const providerClient = {
      ...providerApi,
      bootstrap: async () => ({
        ...catalog,
        observedStates: [
          {
            ...observed,
            models: [
              first,
              { ...first, id: chatModelId, displayName: "Chat draft model" },
              { ...first, id: codeModelId, displayName: "Code draft model" },
            ],
          },
        ],
      }),
    };
    const codeApi = codesRecordingCreates();
    const checkoutThreadBootstrap = await codeApi.bootstrap();
    const checkoutThreadClient = {
      ...codeApi,
      bootstrap: async () => ({
        ...checkoutThreadBootstrap,
        settings: {
          ...checkoutThreadBootstrap.settings,
          defaultModel: { providerInstanceId: observed.instanceId, modelId: codeModelId },
        },
      }),
    };
    const folderlessApi = chats();
    const folderlessThreadBootstrap = await folderlessApi.bootstrap();
    const folderlessThreadClient = {
      ...folderlessApi,
      bootstrap: async () => ({
        ...folderlessThreadBootstrap,
        settings: {
          ...folderlessThreadBootstrap.settings,
          defaultProviderInstanceId: observed.instanceId,
          defaultModelId: chatModelId,
        },
      }),
    };
    render(
      <App
        folderlessThreadClient={folderlessThreadClient}
        checkoutThreadClient={checkoutThreadClient}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerClient}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);

    await screen.findByRole("textbox", { name: "First message" });
    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    const draft = await screen.findByRole("region", { name: "New thread" });
    await user.type(
      within(draft).getByRole("textbox", { name: "First message" }),
      "Keep Chat's choice",
    );
    await user.click(within(draft).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(folderlessApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.text.changeProvider,
          providerInstanceId: observed.instanceId,
          modelId: chatModelId,
        }),
      ),
    );
  });

  it("shows first run the Code default, not Chat's, while the window is in Chat", async () => {
    const user = userEvent.setup();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (observed === undefined || first === undefined) throw new Error("Missing provider fixture");
    const chatModelId = decodeProviderModelId("chat-default-model");
    const codeModelId = decodeProviderModelId("code-default-model");
    const providerClient = {
      ...providerApi,
      bootstrap: async () => ({
        ...catalog,
        observedStates: [
          {
            ...observed,
            models: [
              first,
              { ...first, id: chatModelId, displayName: "Chat default model" },
              { ...first, id: codeModelId, displayName: "Code default model" },
            ],
          },
        ],
      }),
    };
    const codeApi = codesRecordingCreates();
    const checkoutThreadBootstrap = await codeApi.bootstrap();
    const checkoutThreadClient = {
      ...codeApi,
      bootstrap: async () => ({
        ...checkoutThreadBootstrap,
        settings: {
          ...checkoutThreadBootstrap.settings,
          defaultModel: { providerInstanceId: observed.instanceId, modelId: codeModelId },
        },
      }),
    };
    const folderlessApi = chats();
    const folderlessThreadBootstrap = await folderlessApi.bootstrap();
    const folderlessThreadClient = {
      ...folderlessApi,
      bootstrap: async () => ({
        ...folderlessThreadBootstrap,
        settings: {
          ...folderlessThreadBootstrap.settings,
          defaultProviderInstanceId: observed.instanceId,
          defaultModelId: chatModelId,
        },
      }),
    };
    const initialShell = bootstrap();
    render(
      <App
        folderlessThreadClient={folderlessThreadClient}
        checkoutThreadClient={checkoutThreadClient}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerClient}
        shellClient={client({
          ...initialShell,
          settings: { ...initialShell.settings, firstRunOnboarding: "pending" },
        })}
      />,
    );

    const onboarding = await screen.findByRole("dialog", { name: "Welcome to Octant" });
    await user.click(await within(onboarding).findByRole("button", { name: "Change Model" }));
    expect(await screen.findByRole("option", { name: /Code default model/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("option", { name: /Chat default model/ })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("reports no usable Code model instead of starting a turn on a chat-only model", async () => {
    const user = userEvent.setup();
    const codeApi = codesRecordingCreates();
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithChatOnlyModel()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Refactor the parser");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(
      await screen.findByText(
        "No provider is available. Configure a provider before starting a thread.",
      ),
    ).toBeVisible();
    for (const [command] of codeApi.execute.mock.calls) {
      expect(String((command as { readonly kind: string }).kind)).not.toMatch(/^create-/);
    }
  });

  it("renders the authoritative checkout conversation and thread navigation", async () => {
    const codeApi = codes();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    const projectsDestination = screen.getByRole("button", { name: "Projects" });
    expect(projectsDestination).toBeVisible();
    await userEvent.click(projectsDestination);
    const directory = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(".projects-directory");
      if (element === null) throw new Error("Expected the Projects directory.");
      return element;
    });
    expect(within(directory).getByRole("button", { name: /Octant, Project/ })).toBeVisible();
    expect(codeApi.thread).toHaveBeenCalledWith(checkoutThreadId, expect.any(AbortSignal));
    expect(codeApi.subscribe).toHaveBeenCalledWith(checkoutThreadId, 0, expect.any(AbortSignal));
  });

  it("collapses the sidebar to its icon rail and brings it back from the rail", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show sidebar" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).not.toBeInTheDocument();
    const rail = screen.getByRole("complementary", { name: "Octant sidebar, collapsed" });
    expect(within(rail).getByRole("button", { name: /^Inbox\b/ })).toBeVisible();
    // Show sidebar is one of the window's own controls, not the rail's, and only once.
    expect(within(rail).queryByRole("button", { name: "Show sidebar" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Show sidebar" })).toHaveLength(1);
    expect(globalThis.localStorage.getItem("octant.shell.sidebar-collapsed.v1")).toBe("true");
    // One control with two names: it stays where it was and keeps the focus.
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(globalThis.localStorage.getItem("octant.shell.sidebar-collapsed.v1")).toBeNull();
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toHaveFocus();

    // Dragging the sidebar's edge shut is the same hidden state as the button's.
    const separator = screen.getByRole("separator", { name: "Resize navigation sidebar" });
    Object.assign(separator, {
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
      setPointerCapture: vi.fn(),
    });
    fireEvent.pointerDown(separator, { button: 0, clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(separator, { clientX: 10, pointerId: 1 });
    fireEvent.pointerUp(separator, { clientX: 10, pointerId: 1 });
    expect(screen.getByRole("complementary", { name: "Octant sidebar, collapsed" })).toBeVisible();
    expect(globalThis.localStorage.getItem("octant.shell.sidebar-collapsed.v1")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(globalThis.localStorage.getItem("octant.shell.sidebar-collapsed.v1")).toBeNull();
  });

  it.each([
    { iconRail: "always" as const, rail: true },
    { iconRail: "rail" as const, rail: true },
    { iconRail: "hidden" as const, rail: false },
  ])(
    "shows Search and New thread beside Forward when the sidebar is hidden, under every Icon rail choice, and never twice: $iconRail",
    async ({ iconRail, rail }) => {
      const user = userEvent.setup();
      const shell = checkoutShellBootstrap();
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={codes()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client({
            ...shell,
            settings: { ...shell.settings, sidebarCollapsedPresentation: iconRail },
          })}
        />,
      );

      expect(
        await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 }),
      ).toBeVisible();
      const cluster = screen.getByRole("group", { name: "Window controls" });
      const names = () =>
        within(cluster)
          .getAllByRole("button")
          .map((button) => button.getAttribute("aria-label"));
      const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
      expect(sidebar).toContainElement(composeButton("New thread"));
      expect(within(sidebar).getByRole("combobox", { name: "Search threads" })).toBeVisible();
      expect(screen.queryByLabelText(/^Workspace mode/)).toBeNull();
      expect(names()).toEqual(["Hide sidebar", "Back", "Forward"]);

      await user.click(within(cluster).getByRole("button", { name: "Hide sidebar" }));
      expect(document.querySelector(".sidebar-rail") !== null).toBe(rail);
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
      expect(screen.queryByLabelText(/^Workspace mode/)).toBeNull();
      const shown = ["Show sidebar", "Back", "Forward", "Search", "New thread"];
      expect(names()).toEqual(shown);
      for (const name of shown) {
        expect(screen.getAllByRole("button", { name }), name).toHaveLength(1);
      }
      await user.click(within(cluster).getByRole("button", { name: "Search" }));
      expect(await screen.findByRole("dialog", { name: "Search threads" })).toBeVisible();
    },
  );

  it("keeps one sidebar of threads and Projects when opening a different kind of thread", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats({ threadProjectId: otherProjectId })}
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 });
    const sidebar = () => within(screen.getByRole("complementary", { name: "Octant sidebar" }));
    const chat = await sidebar().findByRole("button", { name: /Older chat/ });
    expect(sidebar().getByRole("button", { name: /Controller foundation/ })).toBeVisible();
    for (const project of ["Octant", "Strategy Docs", "Planning"]) {
      expect(sidebar().getByRole("button", { name: `New thread in ${project}` })).toBeVisible();
    }
    await user.click(chat);
    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    expect(sidebar().getByRole("button", { name: "New thread" })).toBeVisible();
    expect(sidebar().queryByRole("button", { name: "New chat" })).toBeNull();
    await user.click(sidebar().getByRole("button", { name: /Controller foundation/ }));
    expect(await screen.findByRole("region", { name: "Thread conversation" })).toBeVisible();
  });

  async function toggleCoordinators(
    user: ReturnType<typeof userEvent.setup>,
    sidebar: HTMLElement,
  ) {
    await user.click(within(sidebar).getByRole("button", { name: /List options/ }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Only coordinators" }));
    await user.keyboard("{Escape}");
  }

  it("filters coordinators without changing the open thread or the New thread action", async () => {
    const user = userEvent.setup();
    const api = codes();
    const base = await api.bootstrap();
    const view = await api.thread(checkoutThreadId);
    const coordinator = decodeThreadWithCheckout({
      ...view.thread,
      id: "00000000-0000-4000-8000-000000000893",
      title: "Release train",
      coordinator: true,
    });
    const threads = [...base.threads, coordinator];
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={{
          ...api,
          bootstrap: async () => ({ ...base, threads }),
          navigation: async () => ({ threads, activity: [] }) as never,
        }}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    const page = await screen.findByRole(
      "region",
      { name: "Thread conversation" },
      { timeout: 5000 },
    );
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    const row = (title: string) =>
      within(sidebar).queryByRole("button", { name: new RegExp(title) });
    await waitFor(() => expect(row("Release train")).not.toBeNull());
    expect(row("Controller foundation")).not.toBeNull();

    await waitFor(() => expect(row("Older chat")).not.toBeNull());
    await toggleCoordinators(user, sidebar);
    expect(row("Release train")).not.toBeNull();
    expect(row("Controller foundation")).toBeNull();
    expect(page).toBeVisible();
    expect(row("Older chat")).toBeNull();
    await toggleCoordinators(user, sidebar);
    expect(row("Controller foundation")).not.toBeNull();
    expect(page).toBeVisible();
    await toggleCoordinators(user, sidebar);
    await user.click(within(sidebar).getByRole("button", { name: "New thread" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByText("Octant"),
    );
    await screen.findByRole("textbox", { name: "First message" });
    expect(await screen.findByRole("button", { name: "Coordinator" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    await waitFor(() => expect(search).toHaveFocus());
    await user.keyboard("New coordinator{Enter}");
    const picker = await screen.findByRole("dialog", { name: "Start a coordinator in" });
    expect(within(picker).queryByRole("option", { name: /No Project/ })).toBeNull();
    expect(within(picker).queryByRole("option", { name: /Strategy Docs|Planning/ })).toBeNull();
    await user.click(within(picker).getByText("Octant"));
    // The same page, with its Coordinator option on.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Coordinator" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("offers a server Project directly in New thread and opens its bound draft", async () => {
    const user = userEvent.setup();
    serverProjectsStub.projects = [
      {
        projectId: decodeProjectId("00000000-0000-4000-8000-0000000008a1"),
        name: "Build box",
        location: "devbox:/srv/app",
        serverName: "devbox",
        folder: "/srv/app",
      },
    ];
    try {
      render(
        <App
          checkoutThreadClient={codes()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
        />,
      );
      await user.click(await findComposeButton("New thread"));
      const picker = await screen.findByRole("dialog", { name: "Start a thread in" });
      const row = within(picker).getByRole("option", { name: /Build box/ });
      expect(row).toHaveTextContent("devbox · app");
      await user.click(row);
      expect(await screen.findByRole("button", { name: "Project: Build box" })).toBeVisible();
    } finally {
      serverProjectsStub.projects = [];
    }
  });

  it("applies the coordinator filter to server Projects as well", async () => {
    const user = userEvent.setup();
    const api = codes();
    const base = await api.bootstrap();
    const view = await api.thread(checkoutThreadId);
    const serverProjectId = "00000000-0000-4000-8000-0000000008a1";
    serverProjectsStub.projects = [
      {
        projectId: decodeProjectId(serverProjectId),
        name: "Build box",
        location: "devbox:/srv/app",
      },
    ];
    try {
      const onServer = (title: string, id: string, extra: object) =>
        decodeThreadWithCheckout({
          ...view.thread,
          id,
          title,
          projectId: serverProjectId,
          ...extra,
        });
      const threads = [
        ...base.threads,
        onServer("Remote coordinator", "00000000-0000-4000-8000-0000000008a2", {
          coordinator: true,
        }),
        onServer("Remote ordinary", "00000000-0000-4000-8000-0000000008a3", {}),
      ];
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={{
            ...api,
            bootstrap: async () => ({ ...base, threads }),
            navigation: async () => ({ threads, activity: [] }) as never,
          }}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
        />,
      );

      const sidebar = await screen.findByRole("complementary", { name: "Octant sidebar" });
      const servers = await within(sidebar).findByRole("region", { name: "On your servers" });
      await waitFor(() => expect(within(servers).queryByText("Remote ordinary")).not.toBeNull());

      await toggleCoordinators(user, sidebar);
      expect(within(servers).queryByText("Remote coordinator")).not.toBeNull();
      expect(within(servers).queryByText("Remote ordinary")).toBeNull();
    } finally {
      serverProjectsStub.projects = [];
    }
  });

  it("can clear the coordinator filter even when no coordinators match", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        folderThreadClient={emptyFolderThreads()}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    const sidebar = await screen.findByRole("complementary", { name: "Octant sidebar" });
    const ordinary = () => within(sidebar).queryByRole("button", { name: /Controller foundation/ });
    await waitFor(() => expect(ordinary()).not.toBeNull());
    await toggleCoordinators(user, sidebar);
    expect(ordinary()).toBeNull();
    expect(within(sidebar).getByText(/No threads match/)).toBeVisible();
    await user.click(within(sidebar).getByRole("button", { name: /List options, 1 filter on/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Reset filters" }));
    await waitFor(() => expect(ordinary()).not.toBeNull());
  });

  it("focuses the sidebar's thread search on Mod+Shift+K, and opens the full search while the sidebar is hidden", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    const field = within(sidebar).getByRole("combobox", { name: "Search threads" });
    expect(field).not.toHaveFocus();
    const searchKey = async () => {
      await user.keyboard("{Control>}{Shift>}K{/Shift}{/Control}");
    };

    await searchKey();
    expect(field).toHaveFocus();
    expect(screen.queryByRole("dialog", { name: "Search threads" })).toBeNull();

    // The palette keeps Mod+K.
    field.blur();
    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeVisible();
    await user.keyboard("{Escape}");

    await user.keyboard("{Control>}\\{/Control}");
    expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
    await searchKey();
    expect(await screen.findByRole("dialog", { name: "Search threads" })).toBeVisible();
  });

  it("moves focus to the sidebar control when the control that had it leaves with the sidebar's chord, and otherwise leaves it", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    const cluster = screen.getByRole("group", { name: "Window controls" });
    const toggle = async () => {
      await user.keyboard("{Control>}\\{/Control}");
    };

    // Shown, the sidebar's list offers Search and New thread, so the window's
    // own leave: their focus fell to the page's body, and Tab began again at the
    // window's first control.
    for (const leaving of ["Search", "New thread"]) {
      await toggle();
      within(cluster).getByRole("button", { name: leaving }).focus();
      await toggle();
      expect(within(cluster).queryByRole("button", { name: leaving }), leaving).toBeNull();
      expect(within(cluster).getByRole("button", { name: "Hide sidebar" }), leaving).toHaveFocus();
    }

    // Hidden, the list itself leaves, and its head's search field with it.
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    within(sidebar).getByRole("combobox", { name: "Search threads" }).focus();
    await toggle();
    expect(within(cluster).getByRole("button", { name: "Show sidebar" })).toHaveFocus();

    // What stays keeps it, and focus nobody placed is not taken up.
    const control = within(cluster).getByRole("button", { name: "Show sidebar" });
    control.blur();
    await toggle();
    expect(document.body).toHaveFocus();
    const composer = screen.getByRole("textbox", { name: "Follow-up message" });
    composer.focus();
    await toggle();
    expect(composer).toHaveFocus();
    await toggle();
    expect(composer).toHaveFocus();
  });

  it("lets the narrow sidebar overlay be dismissed and restored", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        isNarrow
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("button", { name: "Hide sidebar" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
  });

  it("closes the phone drawer when the dimmed page behind it is tapped", async () => {
    const user = userEvent.setup();
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(max-width: 680px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={codes()}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
        />,
      );

      await user.click(await screen.findByRole("button", { name: "Show sidebar" }));
      expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
      // The scrim is the frame's own ::after, so a tap on it lands on the frame.
      const frame = document.querySelector(".shell-frame");
      if (frame === null) throw new Error("the shell frame did not render");
      await user.pointer({ keys: "[MouseLeft]", target: frame });
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();

      // The window's controls stand over the page, not in the drawer. A press
      // on Hide sidebar is not a tap on the page behind: closed by the press,
      // the same click then opened the drawer again.
      await user.click(screen.getByRole("button", { name: "Show sidebar" }));
      expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
      expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("keeps Plugins off the sidebar and opens its Settings page from the command palette", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    await screen.findByRole("menuitem", { name: "Customize sidebar" });
    expect(screen.queryByRole("menuitem", { name: "Plugins" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    await waitFor(() => expect(search).toHaveFocus());
    await user.keyboard("Plugins{Enter}");

    // Skills and extensions have a real Settings section, so the entry opens it
    // rather than a placeholder explaining where the surface would be.
    expect(await screen.findByRole("navigation", { name: "Settings sections" })).toBeVisible();
    expect(document.querySelector(".rail-placeholder")).toBeNull();
  });

  it("uses the resolved Chat client when the global Archive opens", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/chat/archived")) {
        return new Response(JSON.stringify({ threads: [archivedFolderlessThread()] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const canvasResponse = canvasFetchPassthrough(url);
      if (canvasResponse !== undefined) return canvasResponse;
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <App
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));

    expect(await screen.findByRole("heading", { name: "Archive" })).toBeVisible();
    expect(await screen.findByText("Retired chat")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Filter/ })).toBeVisible();
    expect(screen.queryByText("Chat")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/chat/archived?limit=50"),
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("asks for a launch from the desktop app or `octant web` when the address is typed, and asks the host nothing", async () => {
    const originalHref = window.location.href;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      throw new Error(`unexpected fetch ${typeof input === "string" ? input : input.toString()}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      window.sessionStorage.clear();
      window.history.replaceState(null, "", `${window.location.origin}/`);
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={codes()}
          projectClient={projects()}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
        />,
      );
      expect(
        await screen.findByText("Open Octant from the desktop app or run `octant web`"),
      ).toBeVisible();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      window.history.replaceState(null, "", originalHref);
    }
  });

  it("opens a browser session from a one-time launch link and removes the token from the address bar", async () => {
    const browserCapability = `${"C".repeat(42)}A`;
    const launchToken = `${"T".repeat(42)}A`;
    const originalHref = window.location.href;
    let addressAtExchange: string | undefined;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/shell/launch-session")) {
        addressAtExchange = window.location.href;
        return new Response(JSON.stringify({ windowId, capability: browserCapability }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const canvasResponse = canvasFetchPassthrough(url);
      if (canvasResponse !== undefined) {
        return canvasResponse;
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      window.sessionStorage.clear();
      window.history.replaceState(
        null,
        "",
        `${window.location.origin}/#launchToken=${launchToken}`,
      );
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={codes()}
          projectClient={projects()}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
        />,
      );
      expect(
        await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
      ).toBeVisible();
      expect(fetchMock).toHaveBeenCalledWith(
        new URL("/api/shell/launch-session", window.location.origin),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ launchToken }),
        }),
      );
      expect(addressAtExchange).not.toContain(launchToken);
      expect(window.location.href).not.toContain(launchToken);
    } finally {
      vi.unstubAllGlobals();
      window.history.replaceState(null, "", originalHref);
    }
  });

  it("refuses to send the window capability over plain HTTP to a host off loopback, and says so", async () => {
    const originalHref = window.location.href;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      throw new Error(`unexpected fetch ${typeof input === "string" ? input : input.toString()}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(
      null,
      "",
      `/?serverUrl=${encodeURIComponent("http://192.168.1.5:13773")}`,
    );
    try {
      render(<App />);
      expect(
        await screen.findByText(
          "Octant refuses to send this window's capability over plain HTTP to 192.168.1.5:13773. Open Octant over https://, or on this computer's loopback address.",
        ),
      ).toBeVisible();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      window.history.replaceState(null, "", originalHref);
    }
  });

  it.each(["ready", "disconnected"])(
    "reports worktree frontend readiness only after committing a usable shell (%s)",
    async (result) => {
      const bootstrap = deferred<ShellBootstrap>();
      const ready = vi.fn(() => document.querySelector(".shell-frame"));
      const shell = client();
      shell.bootstrap.mockImplementation(() => bootstrap.promise);
      render(
        <App
          checkoutThreadClient={codes()}
          folderlessThreadClient={chats()}
          hostBridge={{
            ...credentialHostOperations(),
            close: vi.fn(),
            maximizeOrRestore: vi.fn(),
            minimize: vi.fn(),
            projectWindowCapability,
            resetBounds: vi.fn(),
            selectProjectRoot: vi.fn(),
            setSidebarMaterialPreference: vi.fn(),
            subscribeResolvedMaterial: vi.fn(() => () => undefined),
            windowChrome: "system-frame",
            worktreeFrontendReady: ready,
          }}
          launch={{ serverUrl: "http://127.0.0.1:13774", windowId }}
          projectClient={projects()}
          providerClient={providers()}
          shellClient={shell}
        />,
      );
      expect(await screen.findByText("Loading Octant workspace")).toBeVisible();
      expect(ready).not.toHaveBeenCalled();
      if (result === "disconnected") {
        bootstrap.reject(new Error("No host"));
        expect(await screen.findByText("Octant is disconnected")).toBeVisible();
        expect(ready).not.toHaveBeenCalled();
        return;
      }
      bootstrap.resolve(checkoutShellBootstrap());
      await waitFor(() => expect(ready).toHaveBeenCalledTimes(1));
      expect(ready.mock.results[0]?.value).toBeInTheDocument();
      expect(document.documentElement).not.toHaveAttribute("data-octant-native-host");
    },
  );

  it("fails closed before rendering the shell when an injected capability is invalid", () => {
    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectWindowCapability="invalid"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Octant could not open this window" }),
    ).toBeVisible();
    expect(screen.queryByRole("main", { name: "Octant workspace" })).not.toBeInTheDocument();
  });

  it("keeps Chat free of generic right and bottom tool panels", async () => {
    render(
      <App
        folderlessThreadClient={chats()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );
    await screen.findByRole("heading", { name: "Exact created chat" });
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /bottom panel/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).not.toBeInTheDocument();
  });

  it("opens a mentioned pull request in the browser from Chat, which has no pull-request pane", async () => {
    // The mention chip is its own chunk; a cold transform of it can outlast a query's wait.
    await import("./transcript/SentMentionText");
    const user = userEvent.setup();
    const openBrowserExternal = vi.fn(async () => undefined);
    const url = "https://github.com/octant/octant/pull/7";
    const text = `Compare [#7 Old fix](${url}) today`;
    const now = "2026-07-20T08:00:00.000Z";
    const turnId = "00000000-0000-4000-8000-000000000940";
    const attemptId = "00000000-0000-4000-8000-000000000941";
    const contentId = "00000000-0000-4000-8000-000000000942";
    const folderlessApi = chats();
    const emptyThread = folderlessApi.thread;
    folderlessApi.thread = vi.fn(async (...input: Parameters<typeof emptyThread>) => {
      const view = await emptyThread(...input);
      return decodeFolderlessThreadView({
        ...view,
        turns: [
          {
            id: turnId,
            threadId: view.thread.id,
            sequence: 1,
            userMessageRef: { contentId, digest: "a".repeat(64), byteLength: text.length },
            attachmentIds: [],
            trackerMentions: [{ kind: "pull-request", source: "github", id: "7", url }],
            attempts: [
              {
                id: attemptId,
                turnId,
                threadId: view.thread.id,
                providerInstanceId: view.thread.providerInstanceId,
                providerSessionId: "20000000-0000-4000-8000-000000000001",
                modelId: "model-a",
                contextManifestId: "30000000-0000-4000-8000-000000000001",
                outcome: "completed",
                responseRefs: [],
                citationIds: [],
                createdAt: now,
                updatedAt: now,
              },
            ],
            createdAt: now,
          },
        ],
        contents: [
          {
            contentId,
            role: "user",
            body: text,
            digest: "a".repeat(64),
            byteLength: text.length,
          },
        ],
        lastSequence: 1,
      });
    });
    const listed = projectBootstrap();

    render(
      <App
        folderlessThreadClient={folderlessApi}
        hostBridge={{
          ...credentialHostOperations(),
          close: vi.fn(),
          maximizeOrRestore: vi.fn(),
          minimize: vi.fn(),
          projectWindowCapability,
          resetBounds: vi.fn(),
          selectProjectRoot: vi.fn(),
          setSidebarMaterialPreference: vi.fn(),
          subscribeResolvedMaterial: vi.fn(() => () => undefined),
          openBrowserExternal,
        }}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        // A checkout Project of this window holds the mentioned repository.
        projectClient={projects({
          ...listed,
          active: listed.active.map((project) => ({
            ...project,
            connectedRepository: { host: "github.com", owner: "octant", repository: "octant" },
          })) as typeof listed.active,
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    const chips = await screen.findAllByRole("button", { name: "Pull request #7: Old fix" });
    await user.click(chips[0] as HTMLElement);
    const card = await screen.findByRole("dialog", { name: "Pull request details" });
    await user.click(within(card).getByRole("button", { name: "Open" }));

    expect(openBrowserExternal).toHaveBeenCalledWith(url);
  });

  it("offers Tasks from the side panel's + for a text thread showing a task list", async () => {
    const user = userEvent.setup();
    const now = "2026-07-20T08:00:00.000Z";
    const turnId = "00000000-0000-4000-8000-000000000971";
    const prompt = {
      contentId: "00000000-0000-4000-8000-000000000972",
      role: "user" as const,
      body: "Plan the fix",
      digest: "a".repeat(64),
      byteLength: 12,
    };
    const baseChat = chats();
    const threadRecord = (await baseChat.bootstrap()).threads[0];
    if (threadRecord === undefined) throw new Error("Missing text thread fixture.");
    const snapshot = decodeFolderlessThreadView({
      thread: threadRecord,
      turns: [
        {
          id: turnId,
          threadId: oldFolderlessThreadId,
          sequence: 1,
          userMessageRef: {
            contentId: prompt.contentId,
            digest: prompt.digest,
            byteLength: prompt.byteLength,
          },
          attachmentIds: [],
          attempts: [
            {
              id: "00000000-0000-4000-8000-000000000973",
              turnId,
              threadId: oldFolderlessThreadId,
              providerInstanceId: threadRecord.providerInstanceId,
              providerSessionId: "00000000-0000-4000-8000-000000000974",
              modelId: "model-a",
              contextManifestId: "00000000-0000-4000-8000-000000000975",
              outcome: "completed",
              responseRefs: [],
              citationIds: [],
              tasks: [
                { taskId: "t1", state: "completed", summary: "Read the failing test" },
                { taskId: "t2", state: "pending", summary: "Fix the parser" },
              ],
              createdAt: now,
              updatedAt: now,
            },
          ],
          createdAt: now,
        },
      ],
      lastSequence: 1,
      contents: [prompt],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 0,
      followUpVersion: 0,
    });
    const baseShell = folderlessShellBootstrap();
    const folderlessThreadLayout = baseShell.workspace.layouts.chat;
    if (folderlessThreadLayout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    render(
      <App
        folderlessThreadClient={{ ...baseChat, thread: vi.fn(async () => snapshot) }}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...baseShell,
          workspace: applyWorkspaceOperation(
            baseShell.workspace,
            decodeWorkspaceOperation({
              kind: "open-surface",
              mode: "chat",
              paneId: String(folderlessThreadLayout.paneId),
              surface: {
                kind: "thread",
                id: "00000000-0000-4000-8000-000000000976",
                threadId: oldFolderlessThreadId,
                mode: "chat",
                title: "Older chat",
              },
            }),
          ),
        })}
      />,
    );

    // The Chat workspace loads on demand, so its first read takes a moment.
    expect(
      await screen.findByText("1 of 2 tasks completed", {}, { timeout: 10_000 }),
    ).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).not.toBeInTheDocument();
    // Its header's toggle shows the side panel, whose + lists Tasks.
    const menu = await openAddToolMenu(user, document.body);
    await user.click(within(menu).getByRole("menuitem", { name: "More tools" }));
    expect(within(menu).getByRole("menuitem", { name: /Tasks/ })).toBeVisible();
  });

  it("renders independent authoritative Chat sessions in every visible split pane", async () => {
    const folderlessApi = chats();

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Older chat" })).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Exact created chat" })).toBeVisible();
    await waitFor(() => {
      expect(folderlessApi.subscribe).toHaveBeenCalledWith(
        oldFolderlessThreadId,
        0,
        expect.any(AbortSignal),
      );
      expect(folderlessApi.subscribe).toHaveBeenCalledWith(
        createdFolderlessThreadId,
        0,
        expect.any(AbortSignal),
      );
    });
    const older = screen.getByRole("region", { name: "Workspace pane: Older chat" });
    const created = screen.getByRole("region", { name: "Workspace pane: Exact created chat" });
    expect(created).toHaveAttribute("data-active", "true");
    expect(created).toHaveAttribute("aria-current", "true");
    expect(older).toHaveAttribute("data-active", "false");
    expect(older).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("tablist", { name: /tabs/i })).toBeNull();
  });

  it("pins a sidebar thread into a new split pane and keeps the list pin separate", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const originalBootstrap = folderlessApi.bootstrap;
    folderlessApi.bootstrap = vi.fn(async () => {
      const value = await originalBootstrap();
      const first = value.threads[0];
      if (first === undefined) throw new Error("Expected a text thread.");
      return {
        ...value,
        threads: [
          ...value.threads,
          { ...first, id: createdFolderlessThreadId, title: "Exact created chat" },
        ],
      };
    });

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    // The start screen also offers this thread under Continue. The sidebar
    // renders before the workspace, so its row is the first match.
    await user.click((await screen.findAllByRole("button", { name: /Older chat/ }))[0]!);
    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Workspace pane: Exact created chat" })).toBeNull();

    await user.pointer({
      target: screen.getByRole("button", { name: /Exact created chat/ }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Open beside" }));

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    const pinned = screen.getByRole("region", { name: "Workspace pane: Exact created chat" });
    expect(pinned).toHaveAttribute("data-active", "true");
    expect(pinned).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("region", { name: "Workspace pane: Older chat" })).toHaveAttribute(
      "data-active",
      "false",
    );
    expect(screen.queryByRole("menuitem", { name: "Pin to sidebar" })).toBeNull();
    expect(document.querySelector(".workspace-pane-actions")).toBeNull();
  });

  it("hands off a sidebar thread through the thread menu's dialog, writing nothing until confirmed", async () => {
    // Fake timers from the start, so any timer the notice schedules is fake. A
    // real wait outlived the default 5 s test timeout and left its act() scope
    // open, which stopped the following tests in this file from rendering.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const handOff = deferred<Response>();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/threads/hand-off")) return await handOff.promise;
      const canvasResponse = canvasFetchPassthrough(url);
      if (canvasResponse !== undefined) return canvasResponse;
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    const projectsNavigation = await screen.findByRole("navigation", { name: "Projects" });
    await user.pointer({
      target: within(projectsNavigation).getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await user.hover(await screen.findByRole("menuitem", { name: "More" }));
    const handOffAction = await screen.findByRole("menuitem", { name: "Hand off…" });
    // Pressed as an event, not as a pointer path: while the pointer travels
    // from More to its submenu the menu takes no pointer, and under this
    // test's stopped clock that guard never lifts.
    fireEvent.click(handOffAction);

    // The row asks first, in the dialog the thread's own menu opens, and
    // writes nothing until the person confirms.
    const dialog = await screen.findByRole("dialog", { name: "Write a hand-off for this thread?" });
    expect(within(dialog).getByText(/writes a hand-off document/)).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "http://127.0.0.1:13773/api/threads/hand-off",
      expect.anything(),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Write hand-off" }));
    expect(await within(dialog).findByRole("button", { name: "Writing…" })).toBeVisible();
    expect(within(projectsNavigation).queryByText(/hand-off document/)).toBeNull();
    // The pending state can render before the hand-off request is dispatched.
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "http://127.0.0.1:13773/api/threads/hand-off",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ mode: "code", threadId: String(checkoutThreadId) }),
        }),
      ),
    );

    handOff.resolve(
      new Response(
        JSON.stringify({
          kind: "handed-off",
          canvasId: "30000000-0000-4000-8000-000000000001",
          versionId: "30000000-0000-4000-8000-000000000002",
          projectId,
          title: "Hand-off: Controller foundation",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    expect(await screen.findByRole("complementary", { name: "Side panel" })).toBeVisible();
    const result = await screen.findByText("Hand-off: Controller foundation is open in the dock.");
    expect(result.closest(".toast")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(result).not.toBeInTheDocument();
  });

  it("asks before a sidebar thread's Share as link makes its private copy", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const canvasResponse = canvasFetchPassthrough(url);
      if (canvasResponse !== undefined) return canvasResponse;
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const snapshotRequests = () =>
      fetchMock.mock.calls.filter(([input]) =>
        String(input).includes("/api/threads/share-snapshot"),
      );

    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    const projectsNavigation = await screen.findByRole("navigation", { name: "Projects" });
    const openShare = async () => {
      await user.pointer({
        target: within(projectsNavigation).getByRole("button", { name: /Controller foundation/ }),
        keys: "[MouseRight]",
      });
      await user.hover(await screen.findByRole("menuitem", { name: "More" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Share as link…" }));
      return await screen.findByRole("dialog", { name: "Make a private copy to share?" });
    };

    const asked = await openShare();
    expect(within(asked).getByText(/Nothing leaves this computer/)).toBeVisible();
    expect(snapshotRequests()).toHaveLength(0);
    await user.click(within(asked).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Make a private copy to share?" })).toBeNull(),
    );
    expect(snapshotRequests()).toHaveLength(0);

    const again = await openShare();
    await user.click(within(again).getByRole("button", { name: "Make a private copy" }));
    await waitFor(() => expect(snapshotRequests()).toHaveLength(1));
  });

  it.each(["cancel", "changed destination", "stale receipt", "changed model", "send"])(
    "protects the original conversation and reviewed text in Troubleshoot Octant on %s",
    async (action) => {
      const user = userEvent.setup();
      const folderlessApi = chats();
      const { instance, model, client: providerApi } = troubleshootingAccount();
      const state = checkoutShellBootstrap();
      const at = "2026-07-20T08:00:00.000Z";
      const binding = JSON.stringify([
        instance.id,
        "openai-compatible-http",
        "https://gateway.example/v1/",
        "responses",
        "bearer",
        null,
      ]);
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(binding));
      const digest = Array.from(new Uint8Array(hash), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      if (action === "changed destination" || action === "changed model") {
        vi.mocked(folderlessApi.execute).mockRejectedValueOnce(
          new FolderlessThreadClientFailure({
            category: action === "changed model" ? "unsupported" : "stale",
            message: "Selection unavailable.",
          }),
        );
      } else
        vi.mocked(folderlessApi.execute).mockResolvedValueOnce(
          decodeFolderlessThreadCommandResult({
            kind: "thread-created",
            thread: {
              id: createdFolderlessThreadId,
              providerInstanceId: instance.id,
              modelId: model.id,
              title: "Troubleshoot Octant",
              toolsOff: true,
              toolsOffEndpointDigest: action === "send" ? digest : "b".repeat(64),
              lifecycle: "active",
              researchEnabled: false,
              researchRouting: "automatic",
              restartContinuationOff: true,
              personalityInstructions: "Be calm.",
              version: 1,
              createdAt: at,
              updatedAt: at,
            },
          }),
        );
      const reads: string[] = [];
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/diagnostics/")) {
          reads.push((init?.method ?? "GET") + " " + new URL(url).pathname + new URL(url).search);
          return Response.json({
            providers: { enabled: 1, unavailable: 1, stopped: 1, unknown: 0, unauthenticated: 0 },
          });
        }
        return canvasFetchPassthrough(url) ?? new Response("not found", { status: 404 });
      });
      render(
        <App
          folderlessThreadClient={folderlessApi}
          checkoutThreadClient={codes()}
          hostBridge={{
            ...credentialHostOperations(),
            close: vi.fn(),
            maximizeOrRestore: vi.fn(),
            minimize: vi.fn(),
            projectWindowCapability,
            resetBounds: vi.fn(),
            selectProjectRoot: vi.fn(),
            setSidebarMaterialPreference: vi.fn(),
            subscribeResolvedMaterial: vi.fn(() => () => undefined),
          }}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providerApi}
          shellClient={client({
            ...state,
            settings: { ...state.settings, textThreadsEnabled: true },
          })}
        />,
      );
      const conversation = await screen.findByRole(
        "region",
        { name: "Thread conversation" },
        { timeout: 8_000 },
      );
      const composer = await screen.findByRole("textbox", { name: "Follow-up message" });
      await user.type(composer, "Keep this draft");
      await user.keyboard("{Control>}k{/Control}");
      const search = await screen.findByRole("combobox", {
        name: "Search threads, Projects and commands",
      });
      await waitFor(() => expect(search).toHaveFocus());
      await user.keyboard("Troubleshoot Octant{Enter}");
      const dialog = within(
        await screen.findByRole("dialog", { name: "Troubleshoot Octant" }, { timeout: 5_000 }),
      );
      await dialog.findByText(/1 unavailable/);
      fireEvent.change(dialog.getByLabelText("Problem"), {
        target: { value: "Provider failed to start." },
      });
      await user.click(dialog.getByRole("button", { name: "Review brief" }));
      fireEvent.change(dialog.getByLabelText("Brief"), { target: { value: "Edited but unsent." } });
      expect(folderlessApi.execute).not.toHaveBeenCalled();
      if (action === "send") {
        await user.click(dialog.getByRole("button", { name: "Send" }));
        await waitFor(() => expect(folderlessApi.execute).toHaveBeenCalledTimes(2));
        const [creation, turn] = vi.mocked(folderlessApi.execute).mock.calls;
        expect(creation?.[0]).toMatchObject({
          kind: THREAD_COMMAND.text.createToolsOff,
          toolsOff: true,
          reviewedEndpointDigest: digest,
        });
        expect(JSON.stringify(creation)).not.toContain("Edited but unsent.");
        expect(turn?.[0]).toMatchObject({
          kind: THREAD_COMMAND.text.sendToolsOffTurn,
          threadId: createdFolderlessThreadId,
          prompt: "Edited but unsent.",
        });
        expect(reads).toEqual(["GET /api/diagnostics/triage"]);
        return;
      }
      if (action !== "cancel") {
        await user.click(dialog.getByRole("button", { name: "Send" }));
        await dialog.findByText(/destination changed/);
        expect(dialog.getByLabelText("Brief")).toHaveValue("Edited but unsent.");
        expect(dialog.queryByRole("button", { name: "Send" })).toBeNull();
        expect(folderlessApi.execute).toHaveBeenCalledTimes(1);
        expect(vi.mocked(folderlessApi.execute).mock.calls[0]?.[0]).toMatchObject({
          kind: THREAD_COMMAND.text.createToolsOff,
          reviewedEndpointDigest: digest,
        });
        expect(composerThreadDrafts.read("chat", String(createdFolderlessThreadId))?.text).not.toBe(
          "Edited but unsent.",
        );
      }
      await user.click(dialog.getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Troubleshoot Octant" })).toBeNull(),
      );
      expect(screen.getByRole("region", { name: "Thread conversation" })).toBe(conversation);
      expect(composer).toHaveValue("Keep this draft");
      expect(reads).toEqual(["GET /api/diagnostics/triage"]);
      expect(folderlessApi.execute).toHaveBeenCalledTimes(action === "cancel" ? 0 : 1);
    },
  );

  it("opens one command palette and starts a checkout draft from Chat through New thread", async () => {
    const user = userEvent.setup();
    const shellApi = client(folderlessShellBootstrap());

    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("region", { name: "Thread welcome" });

    await user.keyboard("{Control>}k{/Control}");

    const search = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    // The dialog moves focus into the search field on a later frame.
    await waitFor(() => expect(search).toHaveFocus());
    // Exactly one palette exists for the window, mounted at the App level.
    expect(
      screen.getAllByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).toHaveLength(1);

    await user.keyboard("Switch to");
    expect(screen.queryByRole("option", { name: /Switch to (Chat|Work|Code)/ })).toBeNull();
    await user.clear(search);
    await user.keyboard("New thread{Enter}");
    await pickNewThreadProject(user, /Octant/);
    expect(await screen.findByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          mode: "code",
          surface: expect.objectContaining({ kind: "draft-thread", projectId }),
        }),
      }),
    );
    expect(
      screen.queryByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).not.toBeInTheDocument();
  });

  it("opens the Review page from the command palette and leaves it with Back", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("region", { name: "Thread welcome" });

    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Search threads, Projects and commands" }),
      ).toHaveFocus(),
    );
    await user.keyboard("review finished");
    await user.keyboard("{Enter}");

    // Nothing in this fixture is waiting, and the page says so.
    expect(await screen.findByRole("heading", { level: 1, name: "To review" })).toBeVisible();
    expect(screen.getByText("No unread threads to review")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Back to workspace" }));
    expect(screen.queryByRole("heading", { level: 1, name: "To review" })).toBeNull();
    expect(await screen.findByRole("region", { name: "Thread welcome" })).toBeVisible();
  });

  it.each(["Archive", "Automations"])(
    "finds %s in the command palette beside a folderless thread, by the name it has elsewhere",
    async (place) => {
      const user = userEvent.setup();
      render(
        <App
          folderlessThreadClient={chats()}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(folderlessShellBootstrap())}
        />,
      );
      await backFromLaunchHome(user);
      await screen.findByRole("region", { name: "Thread welcome" });

      await user.keyboard("{Control>}k{/Control}");
      const search = await screen.findByRole("combobox", {
        name: "Search threads, Projects and commands",
      });
      await waitFor(() => expect(search).toHaveFocus());
      await user.keyboard(place);
      const row = await screen.findByRole("option", { name: new RegExp(`^${place}`) });
      expect(row.querySelector("svg")).not.toBeNull();
      await user.click(row);

      expect(await screen.findByRole("heading", { level: 1, name: place })).toBeVisible();
    },
  );

  it("keeps a fresh wide workspace focused until a utility is chosen", async () => {
    render(
      <App
        folderlessThreadClient={chats()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome();

    expect(await screen.findByRole("region", { name: "Thread welcome" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Decisions/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Inbox/ })).toBeVisible();
  });

  function stubInboxRequests(suggestions: readonly (typeof otherThreadSuggestion)[] = []) {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes("/api/pending-requests")) {
        return Response.json({ requests: [], truncated: false, suggestions });
      }
      return canvasFetchPassthrough(url) ?? new Response("not found", { status: 404 });
    });
  }

  /** The rail stays beside the open sidebar, as Settings › Sidebar can keep it. */
  function shellWithRailBeside() {
    const shell = checkoutShellBootstrap();
    return {
      ...shell,
      settings: { ...shell.settings, sidebarCollapsedPresentation: "always" as const },
    };
  }

  it("keeps the rail's places where they are on an open thread, Home and a page", async () => {
    stubInboxRequests([
      {
        ...otherThreadSuggestion,
        threadId: String(checkoutThreadId),
        threadTitle: "Controller foundation",
      },
    ]);
    const user = userEvent.setup();
    render(
      <App
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(shellWithRailBeside())}
      />,
    );
    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    await within(pane).findByRole("button", { name: "Decisions, 1 suggested" });
    const rail = screen.getByRole("navigation", { name: "Destinations" });
    // A place's name without its count, which changes with what is new there.
    const places = () =>
      within(rail)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")?.replace(/, .*$/, ""));
    const onThread = places();
    expect(onThread.slice(0, 2)).toEqual(["Home", "Inbox"]);

    await user.click(within(rail).getByRole("button", { name: "Home" }));
    expect(within(rail).getByRole("button", { name: "Home" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(places()).toEqual(onThread);

    await user.click(within(rail).getByRole("button", { name: /^Inbox/ }));
    expect(within(rail).getByRole("button", { name: /^Inbox/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(places()).toEqual(onThread);
  });

  it("counts a suggestion that is the only wait on the rail's Inbox, and not on the page", async () => {
    stubInboxRequests([otherThreadSuggestion]);
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome();
    expect(await screen.findByRole("button", { name: "Inbox, 1 waiting" })).toBeVisible();
    // A new thread's page is blank: it repeats no count.
    expect(screen.getByRole("textbox", { name: "First message" })).toBeVisible();
    expect(document.querySelector(".new-thread-foot")).toBeNull();
  });

  it("reads what waits again once the window opens a thread in another Project", async () => {
    const user = userEvent.setup();
    const otherThreadId = "00000000-0000-4000-8000-0000000008f2";
    const base = codes();
    const checkoutThreadBootstrap = await base.bootstrap();
    const navigation = await base.navigation();
    const [thread] = checkoutThreadBootstrap.threads;
    const [row] = navigation.threads;
    if (thread === undefined || row === undefined) throw new Error("The fixture lists no thread.");
    const other = { id: otherThreadId, projectId: otherProjectId, title: "Retry failed webhooks" };
    const directory = projectBootstrap();
    const active = [
      ...directory.active,
      { ...directory.active[0], id: otherProjectId, name: "Webhooks" },
    ] as typeof directory.active;
    // The host binds the window to the Project of the thread it opens, and
    // lists what waits in that Project only.
    const shell = client(checkoutShellBootstrap());
    const bound = (workspace: ShellBootstrap["workspace"]) => ({
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: {
          ...workspace.contextByMode.code,
          projectId: JSON.stringify(workspace.layouts.code).includes(otherThreadId)
            ? otherProjectId
            : projectId,
        },
      },
    });
    const shellBootstrap = async () => {
      const value = await shell.bootstrap();
      return { ...value, workspace: bound(value.workspace) };
    };
    const approval = {
      mode: "code",
      kind: "approval",
      projectId: String(otherProjectId),
      threadId: otherThreadId,
      threadTitle: other.title,
      text: "Run: bun run test",
      requestedAt: "2026-10-12T09:00:00.000Z",
      answer: {
        threadId: otherThreadId,
        checkoutId: String(thread.checkoutId),
        approvalId: "60000000-0000-4000-8000-000000000001",
      },
    };
    let answers = Promise.resolve();
    /** The Projects whose list the window has read, in order. */
    const read: Array<string> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (!String(input).includes("/api/pending-requests"))
        return new Response("not found", { status: 404 });
      await answers;
      const { workspace } = await shellBootstrap();
      const listed = workspace.contextByMode.code.projectId === otherProjectId;
      read.push(String(workspace.contextByMode.code.projectId));
      return Response.json({ requests: listed ? [approval] : [], truncated: false });
    });
    render(
      <App
        checkoutThreadClient={
          {
            ...base,
            bootstrap: async () => ({
              ...checkoutThreadBootstrap,
              threads: [thread, { ...thread, ...other }],
            }),
            navigation: async () => ({
              ...navigation,
              threads: [row, { ...row, ...other }],
              runtime: [
                {
                  threadId: otherThreadId,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "approval",
                },
              ],
            }),
          } as unknown as CheckoutThreadClient
        }
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...directory, active })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={
          {
            bootstrap: shellBootstrap,
            execute: async (command: ShellCommand) => {
              const result = await shell.execute(command);
              return result.kind === "workspace-replaced"
                ? { ...result, workspace: bound(result.workspace) }
                : result;
            },
          } as never
        }
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    // A thread one is not in says on its row what it asks, once the list has it.
    const asking = { name: /^Retry failed webhooks.*Run: bun run test/ };
    expect(screen.queryByRole("button", asking)).toBeNull();
    expect(read).not.toContain(String(otherProjectId));

    await user.click(
      await screen.findByRole("button", { name: /^Retry failed webhooks.*Needs you: permission/ }),
    );
    await screen.findByRole("region", { name: "Workspace pane: Retry failed webhooks" });
    await waitFor(() => expect(read.at(-1)).toBe(String(otherProjectId)));

    // Back in the first Project the list is read anew. What it last said stays
    // until the host answers, so nothing drawn from it leaves and comes back.
    let answer = () => {};
    answers = new Promise((resolve) => {
      answer = resolve;
    });
    await user.click(await screen.findByRole("button", { name: /^Controller foundation/ }));
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    expect(await screen.findByRole("button", asking)).toBeVisible();
    answer();
    await waitFor(() => expect(screen.queryByRole("button", asking)).toBeNull());
  });

  it("opens Decisions in the active thread's side panel and keeps Inbox independent", async () => {
    const local = {
      ...otherThreadSuggestion,
      threadId: String(checkoutThreadId),
      threadTitle: "Controller foundation",
      text: "Should we keep the controller?",
      deferralKey: "d".repeat(64),
    };
    stubInboxRequests([local, otherThreadSuggestion]);
    const user = userEvent.setup();
    render(
      <App
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(shellWithRailBeside())}
      />,
    );
    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    expect(await screen.findByRole("button", { name: "Inbox, 2 waiting" })).toBeVisible();
    // The thread's own header counts what waits on it; the rail has no place for it.
    const waiting = await within(pane).findByRole("button", {
      name: "Decisions, 1 suggested",
    });
    expect(
      within(screen.getByRole("navigation", { name: "Destinations" })).queryByRole("button", {
        name: /^Decisions/,
      }),
    ).toBeNull();
    await user.click(waiting);
    const tabs = await screen.findByRole("tablist", { name: "Side panel" }, { timeout: 5000 });
    expect(within(tabs).getByRole("tab", { name: "Decisions" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText(local.text)).toBeVisible();
    expect(screen.queryByText(otherThreadSuggestion.text)).toBeNull();
    expect(pane).toBeVisible();
    expect(screen.queryByRole("button", { name: "Back to Inbox" })).toBeNull();
    const inbox = screen.getByRole("button", { name: /^Inbox/ });
    await user.click(inbox);
    expect(inbox).toHaveAttribute("aria-current", "page");
    // A row of the Inbox says the question and what led to it in one line.
    const line = (text: string) => (_: string, element: Element | null) =>
      element?.matches(".waiting-line__ask") === true && element.textContent.startsWith(text);
    expect(await screen.findByText(line(otherThreadSuggestion.text))).toBeVisible();
    expect(screen.getByText(line(local.text))).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Decide/ }));
    await user.click(screen.getByRole("button", { name: otherThreadSuggestion.threadTitle }));
    expect(
      await screen.findByRole("region", {
        name: `Workspace pane: ${otherThreadSuggestion.threadTitle}`,
      }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /^Inbox/ })).not.toHaveAttribute("aria-current");
    await user.click(await screen.findByRole("button", { name: "Back to Inbox" }));
    expect(await screen.findByText(line(otherThreadSuggestion.text))).toBeVisible();
    // The Inbox comes back as it was left, still narrowed.
    expect(screen.getByRole("button", { name: "Filter, 1 active" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Forward" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("button", { name: "Back to Inbox" })).toBeNull();
  });

  it("marks Inbox as the active destination until a new thread starts", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    const inbox = await screen.findByRole("button", { name: /^Inbox/ });
    await user.click(inbox);
    expect(inbox).toHaveAttribute("aria-current", "page");

    await user.click(composeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Inbox/ })).not.toHaveAttribute("aria-current"),
    );
  });

  it("offers no Board from an empty Chat Inbox, because Chat has none", async () => {
    stubInboxRequests();
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /^Inbox/ }));

    await waitFor(() =>
      expect(document.querySelector(".surface-page-empty")).toHaveTextContent(/^Nothing needs you/),
    );
    // Opening one used to hide the workspace and render no page in its place.
    expect(screen.queryByRole("button", { name: "Open the Board" })).toBeNull();
  });

  it("offers Add Project in Projects before any threads exist", async () => {
    chooseProjectTree();
    const folderlessApi = chats();
    vi.mocked(folderlessApi.bootstrap).mockResolvedValue({
      ...(await folderlessApi.bootstrap()),
      threads: [],
    });
    vi.mocked(folderlessApi.navigation).mockResolvedValue(
      decodeFolderlessThreadNavigation({ threads: [] }),
    );
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    // The list's menu, once the empty tree is drawn.
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^List options/ }));
    expect(
      await screen.findByRole("menuitem", { name: "Add Project…" }, { timeout: 5_000 }),
    ).toBeVisible();
  });

  it("opens the exact thread returned by the authoritative New chat command", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const shellApi = client(folderlessShellBootstrap());

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "New chat");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(folderlessApi.execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.text.create,
      threadId: createdFolderlessThreadId,
      title: "New chat",
    });
    expect(folderlessApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: createdFolderlessThreadId,
        prompt: "New chat",
      }),
    );
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          surface: expect.objectContaining({
            kind: "thread",
            threadId: createdFolderlessThreadId,
          }),
        }),
      }),
    );
    const sendCallOrder = vi
      .mocked(folderlessApi.execute)
      .mock.invocationCallOrder.find(
        (_, index) =>
          vi.mocked(folderlessApi.execute).mock.calls[index]?.[0].kind ===
          THREAD_COMMAND.text.sendTurn,
      );
    const openCallOrder = shellApi.execute.mock.invocationCallOrder.find(
      (_, index) =>
        shellApi.execute.mock.calls[index]?.[0].kind === "apply-workspace-operation" &&
        shellApi.execute.mock.calls[index]?.[0].operation.kind === "open-surface" &&
        shellApi.execute.mock.calls[index]?.[0].operation.surface.kind === "thread",
    );
    expect(sendCallOrder).toBeDefined();
    expect(openCallOrder).toBeDefined();
    expect(openCallOrder!).toBeLessThan(sendCallOrder!);
  });

  it("does not restore the Chat welcome prompt after a thread is created", async () => {
    chooseProjectTree();
    const user = userEvent.setup();

    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "New chat");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();

    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await screen.findByRole("region", { name: "New thread" });
    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue("");
  });

  it.each(["accepted", "refused"] as const)(
    "keeps quick-start sending conditional on reasoning settings being %s",
    async (outcome) => {
      const user = userEvent.setup();
      const folderlessApi = chats();
      const originalExecute = vi.mocked(folderlessApi.execute).getMockImplementation();
      if (originalExecute === undefined) throw new Error("Expected Chat fixture");
      vi.mocked(folderlessApi.execute).mockImplementation(async (command) => {
        if (command.kind === THREAD_COMMAND.text.changeProvider && outcome === "refused") {
          throw new Error("Model settings could not be applied.");
        }
        const result = await originalExecute(command);
        if (
          command.kind === THREAD_COMMAND.text.changeProvider &&
          result.kind === "thread-created"
        ) {
          return decodeFolderlessThreadCommandResult({
            kind: "thread-updated",
            thread: {
              ...result.thread,
              providerInstanceId: command.providerInstanceId,
              modelId: command.modelId,
              modelOptionValues: command.modelOptionValues,
              version: result.thread.version + 1,
            },
          });
        }
        return result;
      });
      const providerApi = providers();
      const instance = openAiProvider("10000000-0000-4000-8000-000000000001", "Reasoning provider");
      const bootstrapProviders = await providerApi.bootstrap();
      vi.mocked(providerApi.bootstrap).mockResolvedValue({
        ...bootstrapProviders,
        instances: [instance],
        observedStates: [
          observedProvider(instance.id, [
            {
              ...providerModel({ id: "model-a", displayName: "Reasoning model" }),
              options: [
                { id: "effort", displayName: "Effort", kind: "selection", values: ["low", "high"] },
              ],
            },
          ]),
        ],
      });
      const memoryProject = {
        id: projectId,
        type: "chat",
        name: "Launch planning",
        lifecycle: "active",
        pinned: true,
        rank: "0/1",
        version: 1,
        createdAt: "2026-07-20T08:00:00.000Z",
        updatedAt: "2026-07-20T08:00:00.000Z",
      } as never;
      const projectApi = projects({
        active: [memoryProject],
        archived: [],
        availability: [],
        memory: [],
      });
      projectApi.memory = vi.fn(async () => ({ projectId, active: [], history: [] }) as never);
      const initial = folderlessShellBootstrap();
      const layout = initial.workspace.layouts.chat;
      if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
      const projectWorkspace = applyWorkspaceOperation(initial.workspace, {
        kind: "open-surface",
        mode: "chat",
        paneId: layout.paneId,
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000890" as never,
          projectId,
          mode: "chat",
          title: "Launch planning",
        },
      });
      const shellApi = client({
        ...initial,
        workspace: {
          ...projectWorkspace,
          contextByMode: {
            ...projectWorkspace.contextByMode,
            chat: {
              ...projectWorkspace.contextByMode.chat,
              projectId: otherProjectId,
            },
          },
        },
      });

      render(
        <App
          folderlessThreadClient={folderlessApi}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projectApi}
          projectWindowCapability={projectWindowCapability}
          providerClient={providerApi}
          shellClient={shellApi}
        />,
      );

      await screen.findByRole("region", { name: "Workspace pane: Launch planning" });
      await act(() => vi.dynamicImportSettled());
      const quickStart = await screen.findByRole("region", { name: "Project quick start" });
      await user.click(within(quickStart).getByRole("button", { name: "Provider and model" }));
      const effortGroup = await screen.findByRole("group", { name: "Effort" });
      await user.click(within(effortGroup).getByRole("button", { name: "High" }));
      await user.keyboard("{Escape}");
      await user.type(
        within(quickStart).getByRole("textbox", { name: "Start a new thread" }),
        "Prepare launch brief",
      );
      await user.click(within(quickStart).getByRole("button", { name: "Start thread" }));

      expect(folderlessApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.text.changeProvider,
          threadId: createdFolderlessThreadId,
          modelOptionValues: { effort: "high" },
        }),
      );
      expect(folderlessApi.execute).toHaveBeenCalledWith({
        kind: THREAD_COMMAND.text.create,
        threadId: createdFolderlessThreadId,
        projectId,
        title: "Prepare launch brief",
      });
      if (outcome === "accepted") {
        expect(folderlessApi.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: THREAD_COMMAND.text.sendTurn,
            expectedVersion: 2,
            threadId: createdFolderlessThreadId,
            prompt: "Prepare launch brief",
          }),
        );
      } else {
        expect(folderlessApi.execute).not.toHaveBeenCalledWith(
          expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn }),
        );
      }
      await waitFor(() =>
        expect(shellApi.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "apply-workspace-operation",
            operation: expect.objectContaining({
              kind: "switch-project-surface",
              mode: "chat",
              surface: expect.objectContaining({
                kind: "thread",
                threadId: createdFolderlessThreadId,
              }),
            }),
          }),
        ),
      );
    },
  );

  it("opens the created Project text thread when its first turn cannot be dispatched", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const execute = vi.mocked(folderlessApi.execute);
    const baseExecute = execute.getMockImplementation()!;
    execute.mockImplementation(async (command) => {
      if (command.kind === THREAD_COMMAND.text.sendTurn)
        throw new Error("Provider is unavailable.");
      return await baseExecute(command);
    });
    const memoryProject = {
      id: projectId,
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-20T08:00:00.000Z",
      updatedAt: "2026-07-20T08:00:00.000Z",
    } as never;
    const projectApi = projects({
      active: [memoryProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(async () => ({ projectId, active: [], history: [] }) as never);
    const initial = folderlessShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const shellApi = client({
      ...initial,
      workspace: applyWorkspaceOperation(initial.workspace, {
        kind: "open-surface",
        mode: "chat",
        paneId: layout.paneId,
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000891" as never,
          projectId,
          mode: "chat",
          title: "Launch planning",
        },
      }),
    });

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );

    const quickStart = await screen.findByRole("region", { name: "Project quick start" });
    await user.type(
      within(quickStart).getByRole("textbox", { name: "Start a new thread" }),
      "Prepare launch brief",
    );
    await user.click(within(quickStart).getByRole("button", { name: "Start thread" }));

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Restore draft" })).toBeNull();
    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Check again" }));
    await screen.findByRole("button", { name: "Check again" });
    expect(
      execute.mock.calls.filter(([command]) => command.kind === THREAD_COMMAND.text.sendTurn),
    ).toHaveLength(1);
  });

  it("keeps the created Project text thread unsent when opening it is refused", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const memoryProject = {
      id: projectId,
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-20T08:00:00.000Z",
      updatedAt: "2026-07-20T08:00:00.000Z",
    } as never;
    const projectApi = projects({
      active: [memoryProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(async () => ({ projectId, active: [], history: [] }) as never);
    const initial = folderlessShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const shellApi = client({
      ...initial,
      workspace: applyWorkspaceOperation(initial.workspace, {
        kind: "open-surface",
        mode: "chat",
        paneId: layout.paneId,
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000891" as never,
          projectId,
          mode: "chat",
          title: "Launch planning",
        },
      }),
    });
    const shellExecute = vi.mocked(shellApi.execute);
    const baseShell = shellExecute.getMockImplementation();
    if (baseShell === undefined) throw new Error("Expected a shell fixture");
    const continueShell = baseShell as ShellClient["execute"];
    shellExecute.mockImplementation(async (command) => {
      if (
        command.kind === "apply-workspace-operation" &&
        command.operation.kind === "open-surface" &&
        command.operation.surface.kind === "thread"
      ) {
        throw {
          category: "invalid",
          message: "Workspace changed. Try again.",
        };
      }
      return await continueShell(command);
    });

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );

    const quickStart = await screen.findByRole("region", { name: "Project quick start" });
    await user.type(
      within(quickStart).getByRole("textbox", { name: "Start a new thread" }),
      "Prepare launch brief",
    );
    await user.click(within(quickStart).getByRole("button", { name: "Start thread" }));

    // The Project page's Memory row stands open, so its own read may answer
    // with an alert too; this one is the sidebar's.
    expect(
      (
        await screen.findByText(
          "The thread was created, but it could not be opened. Open it from the sidebar to continue.",
        )
      ).closest("[role='alert']"),
    ).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Workspace pane: Exact created chat" })).toBeNull();
    expect(folderlessApi.execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.text.create,
      threadId: createdFolderlessThreadId,
      projectId,
      title: "Prepare launch brief",
    });
    expect(folderlessApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn }),
    );
    expect(composerThreadDrafts.read("chat", createdFolderlessThreadId)).toBeUndefined();
    expect([...firstSendDisk.values()]).toMatchObject([
      {
        firstSend: { threadId: createdFolderlessThreadId, phase: "created" },
        draft: { text: "Prepare launch brief" },
      },
    ]);
  });

  it("clears the Chat welcome composer after create succeeds but opening is refused", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const shellApi = client(folderlessShellBootstrap());
    const shellExecute = vi.mocked(shellApi.execute);
    const baseShell = shellExecute.getMockImplementation();
    if (baseShell === undefined) throw new Error("Expected a shell fixture");
    const continueShell = baseShell as ShellClient["execute"];
    shellExecute.mockImplementation(async (command) => {
      if (
        command.kind === "apply-workspace-operation" &&
        command.operation.kind === "open-surface" &&
        command.operation.surface.kind === "thread"
      ) {
        throw {
          category: "invalid",
          message: "Workspace changed. Try again.",
        };
      }
      return await continueShell(command);
    });

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Keep going");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    const remainingWelcome = await screen.findByRole("region", { name: "Thread welcome" });
    expect(await within(remainingWelcome).findByRole("alert")).toHaveTextContent(
      "The thread was created, but it could not be opened. Open it from the sidebar to continue.",
    );
    expect(within(remainingWelcome).getByRole("textbox", { name: "First message" })).toHaveValue(
      "",
    );
    expect(within(remainingWelcome).getByRole("button", { name: "Create thread" })).toBeDisabled();
    expect(folderlessApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn }),
    );
    expect(composerThreadDrafts.read("chat", createdFolderlessThreadId)).toBeUndefined();
    expect(await screen.findByRole("button", { name: "Restore draft" })).toBeVisible();
  });

  it("starts a text thread with ⌘↩ without opening it, and reports a first-turn refusal to the stayed composer", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const execute = vi.mocked(folderlessApi.execute);
    const baseExecute = execute.getMockImplementation();
    if (baseExecute === undefined) throw new Error("Expected a chat fixture");
    let sendCount = 0;
    execute.mockImplementation(async (command) => {
      if (command.kind === THREAD_COMMAND.text.sendTurn) {
        sendCount += 1;
        if (sendCount === 2) {
          throw new Error("Chat model is temporarily unavailable.");
        }
      }
      return await baseExecute(command);
    });
    const shellApi = client(folderlessShellBootstrap());
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    const prompt = within(welcome).getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Stay on chat");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() =>
      expect(folderlessApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.text.create, title: "Stay on chat" }),
      ),
    );
    await waitFor(() =>
      expect(folderlessApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn, prompt: "Stay on chat" }),
      ),
    );
    expect(await within(welcome).findByText("Thread started")).toBeVisible();
    expect(prompt).toHaveValue("");
    expect(shellApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          surface: expect.objectContaining({ kind: "thread" }),
        }),
      }),
    );

    await user.type(prompt, "Second chat fails");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await within(welcome).findByText("1 started, 1 couldn't start")).toBeVisible();
    expect(
      await within(await openNotices(user)).findByText(/Chat model is temporarily unavailable\./),
    ).toBeVisible();
    expect(prompt).toHaveValue("");
    expect(shellApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          surface: expect.objectContaining({ kind: "thread" }),
        }),
      }),
    );
    expect(composerThreadDrafts.read("chat", createdFolderlessThreadId)).toBeUndefined();
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
  });

  it("applies the selected Chat provider and model before starting the first turn", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const execute = vi.mocked(folderlessApi.execute);
    const baseExecute = execute.getMockImplementation()!;
    execute.mockImplementation(async (command) => {
      if (command.kind === THREAD_COMMAND.text.changeProvider) {
        return decodeFolderlessThreadCommandResult({
          kind: "thread-updated",
          thread: {
            id: createdFolderlessThreadId,
            title: "Exact created chat",
            lifecycle: "active",
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be calm.",
            version: 2,
            createdAt: "2026-07-20T08:00:00.000Z",
            updatedAt: "2026-07-20T08:00:01.000Z",
          },
        });
      }
      return await baseExecute(command);
    });

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.click(within(welcome).getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("option", { name: "GPT-5" }));
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Use GPT-5");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: createdFolderlessThreadId,
      expectedVersion: 1,
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
    });
    expect(execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.text.sendTurn,
      submissionId: expect.any(String),
      threadId: createdFolderlessThreadId,
      expectedVersion: 2,
      prompt: "Use GPT-5",
      // The first message was typed into the welcome composer.
      typedByPerson: true,
    });
    const commands = execute.mock.calls.map(([command]) => command.kind);
    expect(commands.indexOf(THREAD_COMMAND.text.changeProvider)).toBeLessThan(
      commands.indexOf(THREAD_COMMAND.text.sendTurn),
    );
  });

  it("chooses a visible Chat model when the stored default is hidden", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const execute = vi.mocked(folderlessApi.execute);
    const baseExecute = execute.getMockImplementation()!;
    execute.mockImplementation(async (command) => {
      if (command.kind === THREAD_COMMAND.text.changeProvider) {
        const created = await baseExecute({ kind: THREAD_COMMAND.text.create, title: "ignored" });
        if (created?.kind !== "thread-created") throw new Error("Expected created text thread");
        return decodeFolderlessThreadCommandResult({
          kind: "thread-updated",
          thread: {
            ...created.thread,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            version: 2,
          },
        });
      }
      return baseExecute(command);
    });
    const providerApi = providersWithToolModel();
    const providerBootstrap = await providerApi.bootstrap();
    const instance = providerBootstrap.instances[0];
    const observed = providerBootstrap.observedStates[0];
    if (instance === undefined || observed === undefined)
      throw new Error("Expected provider fixture");
    const visibleModel = providerModel({
      id: "visible-model",
      displayName: "Visible model",
      toolCalling: "supported",
      evidence: "supported",
    });
    const hiddenModel = providerModel({
      id: "gpt-5",
      displayName: "GPT-5",
      toolCalling: "supported",
      evidence: "supported",
    });
    const hiddenProviderApi = {
      ...providerApi,
      bootstrap: vi.fn(async () => ({
        ...providerBootstrap,
        defaults: {
          ...providerBootstrap.defaults,
          hiddenModels: [{ providerInstanceId: instance.id, modelId: hiddenModel.id }],
        },
        observedStates: [{ ...observed, models: [hiddenModel, visibleModel] }],
      })),
    };

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={hiddenProviderApi}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Visible");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(
        execute.mock.calls.some(
          ([command]) =>
            command.kind === THREAD_COMMAND.text.changeProvider &&
            command.modelId === "visible-model",
        ),
      ).toBe(true),
    );
    expect(
      execute.mock.calls.some(
        ([command]) =>
          command.kind === THREAD_COMMAND.text.sendTurn && command.prompt === "Visible",
      ),
    ).toBe(true);
  });

  it("keeps a visible saved Chat default ahead of the first catalog model", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const baseBootstrap = vi.mocked(folderlessApi.bootstrap).getMockImplementation()!;
    const baseExecute = vi.mocked(folderlessApi.execute).getMockImplementation()!;
    const execute = vi.mocked(folderlessApi.execute);
    const providerApi = providersWithToolModel();
    const providerBootstrap = await providerApi.bootstrap();
    const instance = providerBootstrap.instances[0];
    const observed = providerBootstrap.observedStates[0];
    if (instance === undefined || observed === undefined)
      throw new Error("Expected provider fixture");
    const preferredModel = providerModel({
      id: "preferred-model",
      displayName: "Preferred model",
      toolCalling: "supported",
      evidence: "supported",
    });
    const firstModel = providerModel({
      id: "first-model",
      displayName: "First model",
      toolCalling: "supported",
      evidence: "supported",
    });
    vi.mocked(folderlessApi.bootstrap).mockImplementation(async () => {
      const current = await baseBootstrap();
      return {
        ...current,
        settings: {
          ...current.settings,
          defaultProviderInstanceId: instance.id,
          defaultModelId: preferredModel.id,
        },
      };
    });
    execute.mockImplementation(async (command) => {
      if (command.kind === THREAD_COMMAND.text.changeProvider) {
        const created = await baseExecute({ kind: THREAD_COMMAND.text.create, title: "ignored" });
        if (created?.kind !== "thread-created") throw new Error("Expected created text thread");
        return decodeFolderlessThreadCommandResult({
          kind: "thread-updated",
          thread: {
            ...created.thread,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            version: 2,
          },
        });
      }
      return baseExecute(command);
    });
    const preferredProviderApi = {
      ...providerApi,
      bootstrap: vi.fn(async () => ({
        ...providerBootstrap,
        observedStates: [{ ...observed, models: [firstModel, preferredModel] }],
      })),
    };

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={preferredProviderApi}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Preferred");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(
        execute.mock.calls.some(
          ([command]) =>
            command.kind === THREAD_COMMAND.text.changeProvider &&
            command.modelId === "preferred-model",
        ),
      ).toBe(true),
    );
  });

  it("refuses a new Chat task when every provider model is hidden", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const providerApi = providersWithToolModel();
    const providerBootstrap = await providerApi.bootstrap();
    const instance = providerBootstrap.instances[0];
    const observed = providerBootstrap.observedStates[0];
    if (instance === undefined || observed === undefined)
      throw new Error("Expected provider fixture");
    const hiddenProviderApi = {
      ...providerApi,
      bootstrap: vi.fn(async () => ({
        ...providerBootstrap,
        defaults: {
          ...providerBootstrap.defaults,
          hiddenModels: observed.models.map((model) => ({
            providerInstanceId: instance.id,
            modelId: model.id,
          })),
        },
      })),
    };

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={hiddenProviderApi}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Blocked");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(folderlessApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.create }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No model is visible for this thread. Re-enable a model in Settings first.",
    );
  });

  it("replaces a disabled draft provider with a visible model before sending", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const baseExecute = vi.mocked(folderlessApi.execute).getMockImplementation();
    if (baseExecute === undefined) throw new Error("Expected Chat fixture");
    vi.mocked(folderlessApi.execute).mockImplementation(async (command) => {
      const result = await baseExecute(command);
      if (command.kind !== THREAD_COMMAND.text.changeProvider || result?.kind !== "thread-created")
        return result;
      return decodeFolderlessThreadCommandResult({
        kind: "thread-updated",
        thread: {
          ...result.thread,
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
          version: 2,
        },
      });
    });
    const instanceA = openAiProvider("90000000-0000-4000-8000-000000000001", "Primary Gateway");
    const instanceB = openAiProvider("90000000-0000-4000-8000-000000000002", "Backup Gateway");
    let primaryEnabled = true;
    const providerApi = {
      bootstrap: vi.fn(async () => ({
        instances: [{ ...instanceA, enabled: primaryEnabled }, instanceB],
        defaults: { permissionPersistence: "current-session" as const, version: 0 as never },
        observedStates: [
          observedProvider(instanceA.id, [
            providerModel({
              id: "gpt-5",
              displayName: "GPT-5",
              toolCalling: "supported",
              evidence: "supported",
            }),
          ]),
          observedProvider(instanceB.id, [
            providerModel({
              id: "backup-1",
              displayName: "Backup 1",
              toolCalling: "supported",
              evidence: "supported",
            }),
          ]),
        ],
      })),
      execute: vi.fn(
        async (command: ProviderRegistryCommand): Promise<ProviderRegistryCommandResult> => {
          if (command.kind === "set-provider-enabled") {
            primaryEnabled = command.enabled;
            return {
              kind: "provider-updated",
              instance: { ...instanceA, enabled: primaryEnabled },
            };
          }
          throw new Error(`Unexpected provider command ${command.kind}.`);
        },
      ),
      probe: vi.fn(),
    };
    const execute = vi.mocked(folderlessApi.execute);

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerApi}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.click(within(welcome).getByRole("button", { name: "Provider and model" }));
    // Octant Harness runs both gateways' models, so the picker lists them under
    // its one entry; GPT-5 lives only on the primary one.
    await user.click(screen.getByRole("option", { name: "Octant Harness" }));
    await user.click(screen.getByRole("option", { name: "GPT-5" }));

    await openSettingsFromSidebar(user);
    fireEvent.click(await screen.findByRole("button", { name: "Models" }));
    fireEvent.click(await screen.findByRole("button", { name: "Octant Harness" }));
    // An endpoint's Use switch is on its detail page; its row says Off.
    await user.click(await screen.findByRole("link", { name: /^Primary Gateway,/ }));
    await user.click(await screen.findByRole("switch", { name: "Use Primary Gateway" }));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Use Primary Gateway" })).toHaveAttribute(
        "aria-checked",
        "false",
      ),
    );
    await leaveSettings(user);

    const freshWelcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(freshWelcome).getByRole("textbox", { name: "First message" }), "Hi");
    await user.click(within(freshWelcome).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(
        execute.mock.calls.some(([command]) => command.kind === THREAD_COMMAND.text.sendTurn),
      ).toBe(true),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.text.changeProvider,
        providerInstanceId: instanceB.id,
        modelId: "backup-1",
      }),
    );
  });

  it("opens a newly created chat while its first provider turn is still pending", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const folderlessApi = chats();
    const shellApi = client(folderlessShellBootstrap());
    const execute = vi.mocked(folderlessApi.execute);
    const baseExecute = execute.getMockImplementation();
    let resolveSend:
      | ((value: Awaited<ReturnType<FolderlessThreadClient["execute"]>>) => void)
      | undefined;
    execute.mockImplementation((command) => {
      if (command.kind !== THREAD_COMMAND.text.sendTurn) return baseExecute!(command);
      return new Promise((resolve) => {
        resolveSend = resolve;
      });
    });

    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Open now");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(resolveSend).toBeDefined();
    resolveSend!(
      decodeFolderlessThreadCommandResult({
        kind: "thread-created",
        thread: {
          id: createdFolderlessThreadId,
          title: "Exact created chat",
          lifecycle: "active",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be calm.",
          version: 1,
          createdAt: "2026-07-20T08:00:00.000Z",
          updatedAt: "2026-07-20T08:00:00.000Z",
        },
      }),
    );
  });

  it("sends a Work draft with its attachment and opens the created folder thread", async () => {
    const user = userEvent.setup();
    const shellApi = client(folderDraftShellBootstrap());
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async () => ({
        kind: "thread-created" as const,
        thread: decodeThreadWithFolderGrant({
          id: folderThreadId,
          projectId: folderProjectId,
          title: "Draft brief",
          lifecycle: "active",
          providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
          modelId: "gpt-5" as never,
          bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
          workingDirectory: "." as never,
          version: 1,
          createdAt: "2026-07-26T09:30:00.000Z" as never,
          updatedAt: "2026-07-26T09:30:00.000Z" as never,
        }),
      })),
    };
    const folderTurnClient = {
      putAttachment: vi.fn(),
      startFirstTurn: vi.fn(
        async ({
          requestId,
          turnId,
        }: import("@octant/contracts").StartFolderThreadTurnCommand) => ({
          kind: "accepted",
          turn: {
            requestId,
            threadId: folderThreadId,
            turnId,
            projectId: folderProjectId,
            authority: {
              hostId: "local",
              projectId: folderProjectId,
              bindingRevisionId: "30000000-0000-4000-8000-000000000001",
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: "90000000-0000-4000-8000-000000000001",
              modelId: "gpt-5",
            },
            status: "accepted",
            prompt: "Draft brief",
            transcript: [{ role: "user", text: "Draft brief" }],
            capabilities: {
              workspace: "project-backed",
              confinement: "project-root-confined",
              shell: "denied",
              git: "denied",
              worktree: "denied",
              pullRequest: "denied",
              code: "denied",
            },
            version: 1,
            acceptedAt: "2026-07-26T09:45:00.000Z",
            updatedAt: "2026-07-26T09:45:00.000Z",
          },
        }),
      ),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/work/overview")) {
          return new Response(
            JSON.stringify({
              projectId: folderProjectId,
              filesAndArtifacts: [],
              workflowsAndThreads: [],
              approvals: [],
              versions: [],
              validation: [],
              exports: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) {
          return canvasResponse;
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    render(
      <App
        contextClient={contextClient()}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shellApi}
      />,
    );

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Draft brief");
    await user.upload(
      screen.getByLabelText("Choose attachment file"),
      new File(["Project brief"], "brief.txt", { type: "text/plain" }),
    );
    expect(await screen.findByText("brief.txt")).toBeVisible();
    const start = screen.getByRole("button", { name: "Create thread" });
    expect(start).toBeEnabled();
    await user.click(start);

    await waitFor(() => expect(folderTurnClient.startFirstTurn).toHaveBeenCalledOnce());
    expect(folderThreadClient.execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.folder.create,
      threadId: expect.any(String),
      projectId: folderProjectId,
      title: "Draft brief",
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
      hostId: "local",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
    });
    expect(folderTurnClient.putAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: folderThreadId, displayName: "brief.txt" }),
    );
    expect(folderTurnClient.startFirstTurn).toHaveBeenCalledWith({
      attachmentIds: [folderTurnClient.putAttachment.mock.calls[0]?.[0].attachmentId],
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: expect.any(String),
      threadId: folderThreadId,
      turnId: expect.any(String),
      prompt: "Draft brief",
      typedByPerson: true,
      authority: {
        hostId: "local",
        projectId: folderProjectId,
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: "90000000-0000-4000-8000-000000000001",
        modelId: "gpt-5",
      },
    });
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Draft brief" }),
    ).toBeVisible();
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "work",
          surface: expect.objectContaining({
            kind: "thread",
            threadId: folderThreadId,
          }),
        }),
      }),
    );
  });

  it("keeps an uncertain first Work request private when its response is lost", async () => {
    const user = userEvent.setup();
    const shellApi = client(folderDraftShellBootstrap());
    const createdFolderThread = decodeThreadWithFolderGrant({
      id: folderThreadId,
      projectId: folderProjectId,
      title: "Draft brief",
      lifecycle: "active",
      providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
      modelId: "gpt-5" as never,
      bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
      workingDirectory: "." as never,
      version: 1,
      createdAt: "2026-07-26T09:30:00.000Z" as never,
      updatedAt: "2026-07-26T09:30:00.000Z" as never,
    });
    let created = false;
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: created ? [createdFolderThread] : [] })),
      execute: vi.fn(async () => {
        created = true;
        return { kind: "thread-created" as const, thread: createdFolderThread };
      }),
    };
    const folderTurnClient = {
      startFirstTurn: vi.fn(async () => {
        throw new Error("The first turn could not start.");
      }),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/work/overview")) {
          return new Response(
            JSON.stringify({
              projectId: folderProjectId,
              filesAndArtifacts: [],
              workflowsAndThreads: [],
              approvals: [],
              versions: [],
              validation: [],
              exports: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) {
          return canvasResponse;
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    const show = () =>
      render(
        <App
          contextClient={contextClient()}
          folderThreadClient={folderThreadClient as never}
          folderTurnClient={folderTurnClient as never}
          hostClient={hostClient() as never}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={folderProjects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={shellApi}
        />,
      );

    const app = show();
    await user.type(await screen.findByRole("textbox", { name: "First message" }), "Draft brief");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Draft brief" }),
    ).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("");
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    const saved = [...firstSendDisk.values()][0]?.firstSend;
    if (saved?.mode !== "work") throw new Error("Missing Work receipt");
    expect(folderTurnClient.lookupFirstTurn).toHaveBeenCalledWith(saved.requestId);
    expect(folderTurnClient.startFirstTurn).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: saved.requestId, turnId: saved.turnId }),
    );
    app.unmount();
    show();
    await screen.findByRole("button", { name: "Check again" });
    folderTurnClient.lookupFirstTurn.mockResolvedValue({
      kind: "accepted",
      turn: {
        threadId: folderThreadId,
        requestId: saved.requestId,
        turnId: saved.turnId,
        projectId: folderProjectId,
        authority: {
          hostId: saved.authorityHostId,
          providerInstanceId: saved.providerInstanceId,
          bindingRevisionId: saved.binding,
        },
      },
    });
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("button", { name: "Open thread" })).toBeVisible();
    expect(folderTurnClient.startFirstTurn).toHaveBeenCalledOnce();
    expect(folderThreadClient.execute).toHaveBeenCalledOnce();
  });

  it("keeps an interrupted Work start for checking before another create", async () => {
    const user = userEvent.setup();
    const shellApi = client(folderDraftShellBootstrap());
    const providerApi = providersWithToolModel();
    const providerSnapshot = await providerApi.bootstrap();
    vi.mocked(providerApi.bootstrap).mockResolvedValue({
      ...providerSnapshot,
      observedStates: providerSnapshot.observedStates.map((state) => ({
        ...state,
        models: state.models.map((model) => ({
          ...model,
          options: [
            { id: "effort", displayName: "Effort", kind: "selection", values: ["low", "high"] },
          ],
        })),
      })),
    });
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async () => {
        throw new Error("Work Project is unavailable for this window.");
      }),
    };
    const folderTurnClient = {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/work/overview")) {
          return new Response(
            JSON.stringify({
              projectId: folderProjectId,
              filesAndArtifacts: [],
              workflowsAndThreads: [],
              approvals: [],
              versions: [],
              validation: [],
              exports: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) {
          return canvasResponse;
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    render(
      <App
        contextClient={contextClient()}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerApi}
        shellClient={shellApi}
      />,
    );

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effortGroup = await screen.findByRole("group", { name: "Effort" });
    await user.click(within(effortGroup).getByRole("button", { name: "High" }));
    await user.keyboard("{Escape}");
    await user.type(prompt, "Keep this draft");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(folderThreadClient.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.folder.create,
        modelOptionValues: { effort: "high" },
      }),
    );
    expect(folderTurnClient.startFirstTurn).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect([...firstSendDisk.values()]).toMatchObject([{ draft: { text: "Keep this draft" } }]);
    expect(screen.queryByRole("region", { name: "Workspace pane: Keep this draft" })).toBeNull();
  });

  it("creates a folder thread from a draft tab and opens the authoritative thread tab", async () => {
    const user = userEvent.setup();
    const shellApi = client(folderDraftShellBootstrap());
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async () => ({
        kind: "thread-created" as const,
        thread: decodeThreadWithFolderGrant({
          id: folderThreadId,
          projectId: folderProjectId,
          title: "Release checklist",
          lifecycle: "active",
          providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
          modelId: "gpt-5" as never,
          bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
          workingDirectory: "." as never,
          version: 1,
          createdAt: "2026-07-26T09:45:00.000Z" as never,
          updatedAt: "2026-07-26T09:45:00.000Z" as never,
        }),
      })),
    };

    const folderTurnClient = {
      startFirstTurn: vi.fn(async () => ({ kind: "accepted", turn: { status: "accepted" } })),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };

    render(
      <App
        contextClient={contextClient()}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shellApi}
      />,
    );

    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Release checklist",
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(folderThreadClient.execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.folder.create,
      threadId: expect.any(String),
      projectId: folderProjectId,
      title: "Release checklist",
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
      hostId: "local",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
    });
    expect(folderTurnClient.startFirstTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.folder.startTurn,
        threadId: folderThreadId,
        prompt: "Release checklist",
        authority: expect.objectContaining({
          hostId: "local",
          projectId: folderProjectId,
          bindingRevisionId: "30000000-0000-4000-8000-000000000001",
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: "90000000-0000-4000-8000-000000000001",
          modelId: "gpt-5",
        }),
      }),
    );
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Release checklist" }),
    ).toBeVisible();
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "work",
          surface: expect.objectContaining({
            kind: "thread",
            threadId: folderThreadId,
          }),
        }),
      }),
    );
  });

  it("starts a folder thread with ⌘↩ without opening it, and reports a first-turn refusal to the stayed composer", async () => {
    const user = userEvent.setup();
    const shellApi = client(folderDraftShellBootstrap());
    const secondFolderThreadId = "77777777-7777-4777-8777-777777777772";
    vi.mocked(firstSendStore.newFirstSendThreadId)
      .mockReturnValueOnce(folderThreadId)
      .mockReturnValueOnce(secondFolderThreadId);
    let createCount = 0;
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async (command: { readonly title?: string }) => {
        createCount += 1;
        return {
          kind: "thread-created" as const,
          thread: decodeThreadWithFolderGrant({
            id: createCount === 1 ? folderThreadId : secondFolderThreadId,
            projectId: folderProjectId,
            title: command.title ?? "Background work",
            lifecycle: "active",
            providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
            modelId: "gpt-5" as never,
            bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
            workingDirectory: "." as never,
            version: 1,
            createdAt: "2026-07-26T09:45:00.000Z" as never,
            updatedAt: "2026-07-26T09:45:00.000Z" as never,
          }),
        };
      }),
    };
    const folderTurnClient = {
      startFirstTurn: vi
        .fn()
        .mockImplementationOnce(async (command) => ({
          kind: "accepted",
          turn: { ...command, projectId: command.authority.projectId, status: "accepted" },
        }))
        .mockImplementationOnce(async (command) => ({
          kind: "not-created",
          requestId: command.requestId,
          message: "Provider quota reached.",
        })),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };

    render(
      <App
        contextClient={contextClient()}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shellApi}
      />,
    );

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Stay on work");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() => expect(folderThreadClient.execute).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(folderTurnClient.startFirstTurn).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Thread started")).toBeVisible();
    expect(prompt).toHaveValue("");
    expect(screen.queryByRole("region", { name: "Workspace pane: Stay on work" })).toBeNull();
    expect(shellApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "work",
          surface: expect.objectContaining({ kind: "thread" }),
        }),
      }),
    );

    await user.type(prompt, "Second work fails");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await screen.findByText("1 started, 1 couldn't start")).toBeVisible();
    expect(
      await within(await openNotices(user)).findByText("GPT-5: Provider quota reached."),
    ).toBeVisible();
    expect(prompt).toHaveValue("");
    expect(shellApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "work",
          surface: expect.objectContaining({ kind: "thread" }),
        }),
      }),
    );
    expect(composerThreadDrafts.read("work", secondFolderThreadId)).toBeUndefined();
    expect([...firstSendDisk.values()]).toMatchObject([
      {
        firstSend: { threadId: secondFolderThreadId, phase: "refused" },
        draft: { text: "Second work fails" },
      },
    ]);
  });

  it("preserves the folder draft tab when create fails before a first turn", async () => {
    const user = userEvent.setup();
    const shellApi = client(folderDraftShellBootstrap());
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async () => {
        throw new Error("Selected provider is unavailable.");
      }),
    };
    const folderTurnClient = {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };

    render(
      <App
        contextClient={contextClient()}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shellApi}
      />,
    );

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Do not lose this Work draft");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(folderThreadClient.execute).toHaveBeenCalled();
    expect(folderTurnClient.startFirstTurn).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect([...firstSendDisk.values()]).toMatchObject([
      { draft: { text: "Do not lose this Work draft" } },
    ]);
    expect(
      await screen.findByText(
        /Selected provider is unavailable\. Check the first message in recovery/,
      ),
    ).toBeVisible();
  });

  it("puts the active thread's context usage on the composer and keeps the dock free of Context", async () => {
    const user = userEvent.setup();
    const inspect = vi.fn<ContextClient["inspect"]>(async ({ subject }) => {
      const snapshot = contextFixture();
      const latestSent = snapshot.latestSent;
      const capacity = snapshot.capacity;
      const displayLabel =
        String(subject.aggregateId) === String(createdFolderlessThreadId)
          ? "Exact created chat"
          : "Older chat";
      return {
        ...snapshot,
        subject,
        displayLabel,
        next: {
          ...snapshot.next,
          manifest: { ...snapshot.next.manifest, subject },
        },
        ...(latestSent === undefined
          ? {}
          : { latestSent: { ...latestSent, manifest: { ...latestSent.manifest, subject } } }),
        ...(capacity === undefined ? {} : { capacity: { ...capacity, subject } }),
      };
    });
    const readCompaction = vi.fn<ContextClient["readCompaction"]>(async (subject) =>
      compactionStateFixture(subject, {
        compaction: { status: "available" },
        executor: {
          kind: "host",
          providerInstanceId: contextFixture().modelLimits.providerInstanceId,
          modelId: "model-a",
        },
      }),
    );
    const contextApi: ContextClient = {
      inspect,
      execute: vi.fn(),
      readCompaction,
      externalContentAvailable: false,
      readExternalContent: vi.fn(),
      clearExternalContent: vi.fn(),
    };

    render(
      <App
        folderlessThreadClient={chats()}
        contextClient={contextApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(contextApi.inspect).toHaveBeenCalledWith(
        {
          subject: { aggregateType: "thread.text", aggregateId: String(createdFolderlessThreadId) },
        },
        expect.any(AbortSignal),
      ),
    );
    const inspectCalls = inspect.mock.calls.length;
    const created = screen.getByRole("region", { name: "Workspace pane: Exact created chat" });
    const older = screen.getByRole("region", { name: "Workspace pane: Older chat" });
    // With room left it stands in the plus menu of the thread in use only.
    await user.click(
      await within(created).findByRole("button", { name: "Add attachment or thread action" }),
    );
    const usage = await screen.findByRole("menuitem", { name: /^Context and usage/ });
    expect(screen.queryByRole("button", { name: /context usage/i })).toBeNull();
    expect(within(older).queryByRole("button", { name: /context usage/i })).toBeNull();

    await user.click(usage);
    const popover = await screen.findByRole("dialog", { name: "Context window" });
    expect(popover).toHaveTextContent("Context window104 / 1K (10%)");
    await user.click(within(popover).getByRole("button", { name: "Context breakdown" }));
    expect(popover).toHaveTextContent("Last sent · Model A · Provider reported");
    expect(popover).toHaveTextContent("Free space79680%");
    expect(popover).toHaveTextContent(/Tools2 loaded · 6 when needed/);
    expect(inspect.mock.calls.length).toBe(inspectCalls);
    // The focused thread's compaction state is read from the host for its subject.
    expect(readCompaction).toHaveBeenCalledWith(
      { aggregateType: "thread.text", aggregateId: String(createdFolderlessThreadId) },
      expect.any(AbortSignal),
    );
    expect(within(popover).getByRole("button", { name: "Compact session…" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Inspect context" }));
    expect(await screen.findByRole("dialog", { name: "Context inspector" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Rebuild context plan" })).toBeVisible();
    expect(inspect.mock.calls.length).toBe(inspectCalls);
    await user.click(screen.getByRole("button", { name: "Pin Repository search next turn" }));
    expect(contextApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "update-context-overrides" }),
      expect.any(AbortSignal),
    );

    await user.keyboard("{Escape}");
    await user.keyboard("{Control>}{Shift>}u{/Shift}{/Control}");
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeVisible();
    expect(inspect.mock.calls.length).toBe(inspectCalls);

    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Right sidebar" })).toBeNull();

    // Home covers the thread, so the shortcut has no card to open over it.
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" }, { timeout: 5_000 });
    await user.keyboard("{Control>}{Shift>}u{/Shift}{/Control}");
    expect(screen.queryByRole("dialog", { name: "Context window" })).toBeNull();
  });

  it("resumes the focused pane's context after Settings uncovers it", async () => {
    const user = userEvent.setup();
    const contextApi = contextClient();
    render(
      <App
        folderlessThreadClient={chats()}
        contextClient={contextApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );
    const subject = {
      aggregateType: "thread.text",
      aggregateId: String(createdFolderlessThreadId),
    };
    await waitFor(() =>
      expect(contextApi.inspect).toHaveBeenCalledWith({ subject }, expect.any(AbortSignal)),
    );
    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" });
    vi.mocked(contextApi.inspect).mockClear();
    // Returning to the window leaves the thread behind Settings.
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      fireEvent(document, new Event("visibilitychange"));
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      expect(contextApi.inspect).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
    }
    await leaveSettings(user);
    await waitFor(() =>
      expect(contextApi.inspect).toHaveBeenCalledWith(
        { subject, afterSequence: contextFixture().sequence },
        expect.any(AbortSignal),
      ),
    );
  });

  it("closes the previous pane's context popover and retargets usage when the active pane changes", async () => {
    const user = userEvent.setup();
    const contextApi: ContextClient = {
      inspect: vi.fn(async ({ subject }) => {
        const snapshot = contextFixture();
        const latestSent = snapshot.latestSent;
        const capacity = snapshot.capacity;
        const displayLabel =
          String(subject.aggregateId) === String(createdFolderlessThreadId)
            ? "Exact created chat"
            : "Older chat";
        return {
          ...snapshot,
          subject,
          displayLabel,
          next: {
            ...snapshot.next,
            manifest: { ...snapshot.next.manifest, subject },
          },
          ...(latestSent === undefined
            ? {}
            : { latestSent: { ...latestSent, manifest: { ...latestSent.manifest, subject } } }),
          ...(capacity === undefined ? {} : { capacity: { ...capacity, subject } }),
        };
      }),
      execute: vi.fn(),
      readCompaction: vi.fn(async (subject) => compactionStateFixture(subject)),
      externalContentAvailable: false,
      readExternalContent: vi.fn(),
      clearExternalContent: vi.fn(),
    };

    render(
      <App
        folderlessThreadClient={chats()}
        contextClient={contextApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    const created = await screen.findByRole("region", {
      name: "Workspace pane: Exact created chat",
    });
    await user.click(
      await within(created).findByRole("button", { name: "Add attachment or thread action" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: /^Context and usage/ }));
    expect(await screen.findByRole("dialog", { name: "Context window" })).toBeVisible();

    await user.click(screen.getByRole("region", { name: "Workspace pane: Older chat" }));
    expect(screen.queryByRole("dialog", { name: "Context window" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(contextApi.inspect).toHaveBeenCalledWith(
        {
          subject: { aggregateType: "thread.text", aggregateId: String(oldFolderlessThreadId) },
        },
        expect.any(AbortSignal),
      ),
    );
    const older = screen.getByRole("region", { name: "Workspace pane: Older chat" });
    await user.click(
      await within(older).findByRole("button", { name: "Add attachment or thread action" }),
    );
    expect(await screen.findByRole("menuitem", { name: /^Context and usage/ })).toBeVisible();
    expect(within(created).queryByRole("button", { name: /context usage/i })).toBeNull();
  });

  it("previews and authoritatively commits a wide left-sidebar resize", async () => {
    const shellApi = client();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );
    expect(await screen.findByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    const separator = screen.getByRole("separator", { name: "Resize navigation sidebar" });
    Object.assign(separator, {
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
      setPointerCapture: vi.fn(),
    });

    // The handle sits on the sidebar's edge, which is the default width.
    fireEvent.pointerDown(separator, { button: 0, clientX: 280, pointerId: 30 });
    fireEvent.pointerMove(separator, { clientX: 300, pointerId: 30 });
    await waitFor(() =>
      expect(document.querySelector(".shell")).toHaveStyle({ "--octant-sidebar-width": "300px" }),
    );
    expect(shellApi.execute).not.toHaveBeenCalled();

    fireEvent.pointerUp(separator, { clientX: 300, pointerId: 30 });
    await waitFor(() =>
      expect(shellApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "replace-settings",
          settings: expect.objectContaining({ sidebarWidth: 300 }),
        }),
      ),
    );
    expect(document.querySelector(".shell")).toHaveStyle({ "--octant-sidebar-width": "300px" });
  });

  it("hides and restores a sidebar thread-row property through Sidebar settings", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const shellApi = client();
    const codeApi = codes();
    const codeValue = await codeApi.bootstrap();
    const checkoutThread = codeValue.threads[0];
    if (checkoutThread === undefined)
      throw new Error("Expected the Code bootstrap to hold a thread.");
    const runtime = [
      {
        executing: false,
        threadId: checkoutThread.id,
        checkoutChip: { checkoutKind: "managed-worktree", label: "feature/sidebar" },
      },
    ] as const;
    codeApi.bootstrap = vi.fn(async () => ({ ...codeValue, runtime }) as never);
    codeApi.navigation = vi.fn(
      async () => ({ activity: [], runtime, threads: codeValue.threads }) as never,
    );

    render(
      <App
        checkoutThreadClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const row = await screen.findByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByText("feature/sidebar")).toBeVisible();

    await openSettingsFromSidebar(user);
    fireEvent.click(await screen.findByRole("button", { name: "Appearance" }));
    await user.click(await findSettingsRow("Sidebar"));
    await user.click(
      within(await screen.findByRole("group", { name: "Sidebar view" })).getByRole("button", {
        name: "Projects",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Hide Branch" }));
    const defaults = settingsPastFirstRun().sidebarRowProperties;
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "replace-settings",
        settings: expect.objectContaining({
          // The List row's mirrored properties follow its three-line layout,
          // which carries the branch; only the Projects row changes.
          sidebarRowProperties: expect.objectContaining({
            projects: { ...defaults.projects, branch: false },
          }),
        }),
      }),
    );

    await leaveSettings(user);
    await waitFor(() =>
      expect(
        within(screen.getByRole("button", { name: /Controller foundation/ })).queryByText(
          "feature/sidebar",
        ),
      ).toBeNull(),
    );

    // The saved choice comes back with the page, so the layout is a persisted
    // setting rather than renderer state that dies with the surface.
    await openSettingsFromSidebar(user);
    fireEvent.click(await screen.findByRole("button", { name: "Appearance" }));
    await user.click(await findSettingsRow("Sidebar"));
    await user.click(
      within(await screen.findByRole("group", { name: "Sidebar view" })).getByRole("button", {
        name: "Projects",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Show Branch" }));
    await leaveSettings(user);
    await waitFor(() =>
      expect(
        within(screen.getByRole("button", { name: /Controller foundation/ })).getByText(
          "feature/sidebar",
        ),
      ).toBeVisible(),
    );
  }, 15_000);

  it("adopts sidebar row choices a renderer stored before the host owned them", async () => {
    const legacyActivity = {
      project: false,
      branch: false,
      pullRequest: false,
      lastUpdated: true,
      status: true,
    };
    window.localStorage.setItem(
      "octant.sidebar.row-properties.v1.activity",
      JSON.stringify(legacyActivity),
    );
    const shellApi = client();

    render(
      <App
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const defaults = settingsPastFirstRun().sidebarRowProperties;
    await vi.waitFor(() =>
      expect(shellApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "replace-settings",
          settings: expect.objectContaining({
            sidebarRowProperties: { ...defaults, activity: legacyActivity },
          }),
        }),
      ),
    );
    expect(window.localStorage.getItem("octant.sidebar.row-properties.v1.activity")).toBeNull();
  });

  it("keeps the committed desktop width and omits horizontal resizing when responsive", async () => {
    render(
      <App
        isNarrow
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...checkoutShellBootstrap(),
          settings: { ...settingsPastFirstRun(), sidebarWidth: 320 },
        })}
      />,
    );

    expect(await screen.findByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(screen.queryByRole("separator", { name: "Resize navigation sidebar" })).toBeNull();
    expect(document.querySelector(".shell")).toHaveStyle({ "--octant-sidebar-width": "320px" });
  });

  it("shows Project memory on Overview and refuses a restored Project memory dock tab", async () => {
    const user = userEvent.setup();
    const value = projectBootstrap();
    const secondProject = { ...value.active[0]!, id: otherProjectId, name: "Other Repository" };
    const projectApi = projects({
      ...value,
      active: [...value.active, secondProject],
      availability: [
        { ...value.availability[0]!, status: "available" as const },
        { ...value.availability[0]!, projectId: otherProjectId, status: "available" as const },
      ],
    });
    const shellApi = client({
      ...checkoutShellBootstrap(),
      settings: { ...settingsPastFirstRun(), lastContextSurface: "project-memory" },
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    vi.mocked(projectApi.memory).mockResolvedValue({
      projectId,
      active: [
        {
          id: "00000000-0000-4000-8000-000000000882",
          projectId,
          kind: "fact",
          content: "Keep this Project's memory visible.",
          provenance: { kind: "user-authored" },
          author: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000881" },
          status: "active",
          version: 1,
          createdAt: "2026-08-11T09:00:00.000Z",
          updatedAt: "2026-08-11T09:00:00.000Z",
        },
      ],
      history: [],
    } as never);

    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    await openSidebarProject(user, "Octant");
    const overview = (await screen.findByDisplayValue("Octant")).closest(".project-overview");
    if (!(overview instanceof HTMLElement)) throw new Error("Expected Octant Overview.");
    await openProjectMemory(user, overview);
    expect(await within(overview).findByText("Keep this Project's memory visible.")).toBeVisible();
    expect(document.querySelector("#environment-hub, #context-sidebar")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Project memory" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Navigator" })).not.toBeInTheDocument();
    expect(projectApi.memory).toHaveBeenCalledWith(projectId);

    vi.mocked(projectApi.memory).mockImplementation(async (requestedProjectId) => ({
      projectId: requestedProjectId,
      active: [],
      history: [],
    }));
    await openSidebarProject(user, "Other Repository");
    const otherOverview = screen.getByDisplayValue("Other Repository").closest(".project-overview");
    if (!(otherOverview instanceof HTMLElement)) throw new Error("Expected other Overview.");
    await waitFor(() => expect(projectApi.memory).toHaveBeenCalledWith(otherProjectId));
    expect(within(otherOverview).queryByText("Keep this Project's memory visible.")).toBeNull();
  });

  it("opens Navigator in the main workspace without changing the active Project or thread, and reuses it on reopen", async () => {
    const user = userEvent.setup();
    const opened = { count: 0 };
    render(
      <App
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorAssistantClient(opened)}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...checkoutShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    expect(pane).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Navigator" }));

    const navigator = await screen.findByRole("region", { name: "Navigator" });
    expect(navigator).toBeVisible();
    expect(navigator.closest(".navigator-workspace-layer")).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Navigator" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    // Opening Navigator in the main workspace asks the host for its conversation once.
    await waitFor(() => expect(opened.count).toBe(1));

    // An empty Navigator is a page like Home: no thread's row looks open under
    // it, it has no Close, and a thread's row leaves it.
    const row = within(screen.getByRole("complementary", { name: "Octant sidebar" })).getByRole(
      "button",
      { name: /Controller foundation/ },
    );
    expect(row).not.toHaveAttribute("aria-current");
    expect(within(navigator).queryByRole("button", { name: "Close" })).toBeNull();
    await user.click(row);
    expect(screen.queryByRole("region", { name: "Navigator" })).toBeNull();
    // Leaving Navigator restores the exact active thread underneath.
    expect(screen.getByRole("region", { name: "Workspace pane: Controller foundation" })).toBe(
      pane,
    );
    expect(row).toHaveAttribute("aria-current", "page");

    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Navigator" }));
    expect(await screen.findByRole("region", { name: "Navigator" })).toBe(navigator);
    // It only hid, so its conversation was not opened a second time.
    expect(opened.count).toBe(1);
  });

  it("lets Navigator be added as a thread dock tab bound to that thread's context", async () => {
    const user = userEvent.setup();
    const opened = { count: 0 };
    render(
      <App
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorAssistantClient(opened)}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...checkoutShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    const addTool = await openAddToolMenu(user, dock);
    await user.click(within(addTool).getByRole("menuitem", { name: "Navigator" }));

    expect(await within(dock).findByRole("tab", { name: "Navigator" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const navigator = await within(dock).findByRole("region", { name: "Navigator" });
    expect(navigator).toBeVisible();
    // Wait for the lazy dock module to mount inside the tile, then confirm the
    // dock tile remains the sole Navigator region landmark.
    expect(await within(navigator).findByRole("heading", { name: "Navigator" })).toBeVisible();
    expect(within(dock).getAllByRole("region", { name: "Navigator" })).toHaveLength(1);
    await waitFor(() => expect(opened.count).toBe(1));
  });

  it("opens memory for the invoking memory Project instead of the globally active split", async () => {
    const user = userEvent.setup();
    const betaMemory = deferred<Awaited<ReturnType<ProjectClient["memory"]>>>();
    const firstMemoryProject = {
      id: projectId,
      type: "chat",
      name: "Project Alpha",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-08-11T09:00:00.000Z",
      updatedAt: "2026-08-11T09:00:00.000Z",
    } as ProjectBootstrap["active"][number];
    const secondMemoryProject = {
      ...firstMemoryProject,
      id: otherProjectId,
      name: "Project Beta",
      rank: "1/1" as ProjectBootstrap["active"][number]["rank"],
    };
    const projectApi = projects({
      active: [firstMemoryProject, secondMemoryProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn((requestedProjectId) => {
      if (String(requestedProjectId) === String(otherProjectId)) return betaMemory.promise;
      return Promise.resolve({
        projectId: requestedProjectId,
        active: Array.from({ length: 9 }, (_, index) => ({
          id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
          projectId: requestedProjectId,
          kind: "fact",
          content: `Memory ${index + 1}`,
          provenance: { kind: "user-authored" },
          author: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000801" },
          status: "active",
          version: 1,
          createdAt: "2026-08-11T09:00:00.000Z",
          updatedAt: "2026-08-11T09:00:00.000Z",
        })),
        history: [],
      } as never);
    });
    const initial = folderlessShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const withFirstProject = applyWorkspaceOperation(initial.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000883" as never,
        projectId,
        mode: "chat",
        title: "Project Alpha",
      },
    });
    // A pane holds one surface, so the second Project opens through a split
    // rather than a second tab in the same group.
    const splitProjects = applyWorkspaceOperation(withFirstProject, {
      kind: "split-pane",
      mode: "chat",
      targetPaneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000884" as never,
        projectId: otherProjectId,
        mode: "chat",
        title: "Project Beta",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000885" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000886" as never,
      newPaneId: "00000000-0000-4000-8000-000000000887" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });

    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...initial,
          workspace: splitProjects,
          workspaceVersion: splitProjects.version,
        })}
      />,
    );

    const alphaOverview = await screen.findByDisplayValue("Project Alpha");
    const alphaProject = alphaOverview.closest(".project-overview");
    if (!(alphaProject instanceof HTMLElement)) throw new Error("Expected Project Alpha overview.");
    await openProjectMemory(user, alphaProject);
    const alphaMemory = await within(alphaProject).findByRole("region", { name: "Project memory" });
    expect(await within(alphaMemory).findByText("Memory 1")).toBeVisible();

    const betaOverview = screen.getByDisplayValue("Project Beta").closest(".project-overview");
    if (!(betaOverview instanceof HTMLElement)) throw new Error("Expected Project Beta overview.");
    await openProjectMemory(user, betaOverview);
    const betaMemoryRegion = within(betaOverview).getByRole("region", { name: "Project memory" });
    expect(within(betaMemoryRegion).queryByText("Memory 1")).not.toBeInTheDocument();
    expect(within(betaMemoryRegion).getByRole("button", { name: "Add memory" })).toBeDisabled();

    betaMemory.resolve({ projectId: otherProjectId, active: [], history: [] } as never);
    await waitFor(() =>
      expect(within(betaMemoryRegion).getByRole("button", { name: "Add memory" })).toBeEnabled(),
    );
    expect(within(betaMemoryRegion).queryByText("Memory 1")).not.toBeInTheDocument();
  });

  it("keeps each Overview's memory with its Project when another pane is activated", async () => {
    const user = userEvent.setup();
    const firstMemoryProject = {
      id: projectId,
      type: "chat",
      name: "Project Alpha",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-08-11T09:00:00.000Z",
      updatedAt: "2026-08-11T09:00:00.000Z",
    } as ProjectBootstrap["active"][number];
    const secondMemoryProject = {
      ...firstMemoryProject,
      id: otherProjectId,
      name: "Project Beta",
      rank: "1/1" as ProjectBootstrap["active"][number]["rank"],
    };
    const projectApi = projects({
      active: [firstMemoryProject, secondMemoryProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(
      async (requestedProjectId) =>
        ({ projectId: requestedProjectId, active: [], history: [] }) as never,
    );
    const initial = folderlessShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const withFirstProject = applyWorkspaceOperation(initial.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000883" as never,
        projectId,
        mode: "chat",
        title: "Project Alpha",
      },
    });
    const splitProjects = applyWorkspaceOperation(withFirstProject, {
      kind: "split-pane",
      mode: "chat",
      targetPaneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000884" as never,
        projectId: otherProjectId,
        mode: "chat",
        title: "Project Beta",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000885" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000886" as never,
      newPaneId: "00000000-0000-4000-8000-000000000887" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });

    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...initial,
          workspace: splitProjects,
          workspaceVersion: splitProjects.version,
        })}
      />,
    );

    const alphaOverview = await screen.findByDisplayValue("Project Alpha");
    const alphaProject = alphaOverview.closest(".project-overview");
    if (!(alphaProject instanceof HTMLElement)) throw new Error("Expected Project Alpha overview.");
    await openProjectMemory(user, alphaProject);
    expect(within(alphaProject).getByRole("region", { name: "Project memory" })).toBeVisible();

    await user.click(screen.getByDisplayValue("Project Beta"));
    const betaOverview = screen.getByDisplayValue("Project Beta").closest(".project-overview");
    if (!(betaOverview instanceof HTMLElement)) throw new Error("Expected Project Beta overview.");
    expect(within(betaOverview).queryByText("Project Alpha")).not.toBeInTheDocument();
    await openProjectMemory(user, betaOverview);
    expect(within(betaOverview).getByRole("region", { name: "Project memory" })).toBeVisible();
    await waitFor(() => expect(projectApi.memory).toHaveBeenCalledWith(otherProjectId));
  });

  it("does not attribute Overview memory to a pane that holds no Project", async () => {
    const user = userEvent.setup();
    const memoryProject = {
      id: projectId,
      type: "chat",
      name: "Project Alpha",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-08-11T09:00:00.000Z",
      updatedAt: "2026-08-11T09:00:00.000Z",
    } as ProjectBootstrap["active"][number];
    const projectApi = projects({
      active: [memoryProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(
      async () =>
        ({
          projectId,
          active: [
            {
              id: "00000000-0000-4000-8000-000000000892",
              projectId,
              kind: "fact",
              content: "Alpha remembers the roadmap.",
              provenance: { kind: "user-authored" },
              author: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000891" },
              status: "active",
              version: 1,
              createdAt: "2026-08-11T09:00:00.000Z",
              updatedAt: "2026-08-11T09:00:00.000Z",
            },
          ],
          history: [],
        }) as never,
    );
    const initial = folderlessShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const withProject = applyWorkspaceOperation(initial.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000893" as never,
        projectId,
        mode: "chat",
        title: "Project Alpha",
      },
    });
    const withThreadPane = applyWorkspaceOperation(withProject, {
      kind: "split-pane",
      mode: "chat",
      targetPaneId: layout.paneId,
      surface: {
        kind: "thread",
        id: "00000000-0000-4000-8000-000000000894" as never,
        threadId: oldFolderlessThreadId as never,
        mode: "chat",
        title: "Older chat",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000895" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000896" as never,
      newPaneId: "00000000-0000-4000-8000-000000000897" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });

    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...initial,
          workspace: withThreadPane,
          workspaceVersion: withThreadPane.version,
        })}
      />,
    );

    const alphaOverview = await screen.findByDisplayValue("Project Alpha");
    const alphaProject = alphaOverview.closest(".project-overview");
    if (!(alphaProject instanceof HTMLElement)) throw new Error("Expected Project Alpha overview.");
    await openProjectMemory(user, alphaProject);
    const alphaMemory = await within(alphaProject).findByRole("region", { name: "Project memory" });
    await within(alphaMemory).findByText("Alpha remembers the roadmap.");

    await user.click(screen.getByRole("region", { name: "Workspace pane: Older chat" }));

    expect(screen.queryByRole("tab", { name: "Project memory" })).not.toBeInTheDocument();
    expect(alphaMemory).toHaveTextContent("Alpha remembers the roadmap.");
    expect(
      screen.getByRole("region", { name: "Workspace pane: Older chat" }),
    ).not.toHaveTextContent("Alpha remembers the roadmap.");
  });

  it("shows a memory Project one threads list in its Overview and opens a thread from it", async () => {
    const user = userEvent.setup();
    const memoryProject = {
      id: projectId,
      type: "chat",
      name: "Project Alpha",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-08-11T09:00:00.000Z",
      updatedAt: "2026-08-11T09:00:00.000Z",
    } as ProjectBootstrap["active"][number];
    const projectApi = projects({
      active: [memoryProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(async (requestedProjectId) => ({
      projectId: requestedProjectId,
      active: [],
      history: [],
    }));
    const initial = folderlessShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const withProject = applyWorkspaceOperation(initial.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000888" as never,
        projectId,
        mode: "chat",
        title: "Project Alpha",
      },
    });

    render(
      <App
        folderlessThreadClient={chats({ threadProjectId: String(projectId) })}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...initial,
          workspace: withProject,
          workspaceVersion: withProject.version,
        })}
      />,
    );

    // Memory Projects already carry their own threads list, which can create a
    // thread and expand the full list, so the shared section stands down and
    // the overview shows exactly one list rather than the same threads twice.
    // The Active threads region is in the document while Chat bootstrap is
    // still loading, so wait for the thread row rather than treating the
    // heading as a filled list.
    const threads = await screen.findByRole("region", { name: "Active threads" });
    expect(
      screen.queryByRole("region", { name: /Threads and recent activity/ }),
    ).not.toBeInTheDocument();
    // The region exists while the list still says Loading, so wait for the
    // thread row rather than clicking a button that has not been rendered yet.
    await user.click(await within(threads).findByRole("button", { name: /Older chat/ }));

    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
  });

  it("keeps the owning checkout Project active while a checkout thread tab is selected", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const shell = checkoutShellBootstrap();

    render(
      <App
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...shell,
          settings: { ...shell.settings, lastContextSurface: "project-memory" },
        })}
      />,
    );

    expect(
      await screen.findByRole(
        "region",
        { name: "Workspace pane: Controller foundation" },
        { timeout: 5_000 },
      ),
    ).toBeVisible();
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    expect(within(dock).queryByRole("tab", { name: "Project memory" })).not.toBeInTheDocument();
    expect(within(dock).queryByRole("tab", { name: "Navigator" })).not.toBeInTheDocument();
    expect(within(dock).queryByRole("tab", { name: "Thread tools" })).not.toBeInTheDocument();
    expect(within(dock).queryByRole("button", { name: "Project memory" })).not.toBeInTheDocument();
    expect(within(dock).queryByRole("button", { name: "Thread tools" })).not.toBeInTheDocument();
    const addTool = await openAddToolMenu(user, dock);
    expect(within(addTool).getByRole("menuitem", { name: /^Files/ })).toBeVisible();
    expect(within(addTool).getByRole("menuitem", { name: "Navigator" })).toBeVisible();
    await user.click(within(addTool).getByRole("menuitem", { name: "More tools" }));
    expect(within(addTool).queryByRole("menuitem", { name: /^Plan/ })).not.toBeInTheDocument();
    expect(within(addTool).queryByRole("menuitem", { name: /^Delivery/ })).not.toBeInTheDocument();
    expect(within(addTool).getByRole("menuitem", { name: /^Agents/ })).toBeVisible();
  });

  it.each([
    ["chat", "Agents list"],
    ["code", "Environment"],
    ["code", "Agents list"],
  ])(
    "opens completed replies in %s and returns from %s on every Agents request",
    async (mode, openedFrom) => {
      const user = userEvent.setup();
      const runId = decodeAgentRunId("30000000-0000-4000-8000-000000000003");
      const finishedRunId = decodeAgentRunId("30000000-0000-4000-8000-000000000004");
      const agentRunClient: AgentRunClient = {
        parentSummary: vi.fn(async (parentThreadId) => ({
          parentThreadId,
          entries: [
            { runId, task: "Inspect parser", lifecycleStatus: "running" },
            { runId: finishedRunId, task: "Earlier review", lifecycleStatus: "completed" },
          ].map((entry) => ({
            ...entry,
            parentThreadId,
            requestId: String(entry.runId),
            role: "review",
            executionKind: "octant-managed",
            usageQuality: "unavailable",
            resultAcknowledgement: { required: false, acknowledged: false },
            ...(entry.runId === finishedRunId
              ? {
                  resultPackets: [
                    resultPacketFixture({
                      runId: finishedRunId,
                      parentThreadId,
                      reportedSummary: {
                        status: "available",
                        text: "Retained completed reply",
                        truncated: false,
                      },
                    }),
                  ],
                }
              : {}),
            version: 1,
            updatedAt: "2026-09-26T19:00:35.599Z",
          })),
        })),
        conversation: vi.fn(async () => {
          throw new Error("No live transcript in this fixture");
        }),
        center: vi.fn(async () => ({ items: [] })),
        snapshotCanvas: vi.fn(),
        acknowledge: vi.fn(),
        cancel: vi.fn(),
        steer: vi.fn(),
        retry: vi.fn(),
        resume: vi.fn(),
        usageResume: vi.fn(),
      };
      render(
        <App
          agentRunClient={agentRunClient}
          folderlessThreadClient={chats()}
          checkoutThreadClient={codes()}
          providerClient={providers()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(
            mode === "chat" ? folderlessShellBootstrap() : checkoutShellBootstrap(),
          )}
        />,
      );

      if (mode === "chat") {
        const [olderChat] = await screen.findAllByRole("button", { name: /Older chat/ });
        if (olderChat === undefined) throw new Error("Expected Chat navigation");
        await user.click(olderChat);
      }
      expect(screen.queryByRole("group", { name: "Agents" })).not.toBeInTheDocument();
      const openEnvironmentCard = async () => {
        const existing = screen.queryByRole("region", { name: "Environment" });
        if (existing !== null) return existing;
        const buttons = await screen.findAllByRole("button", { name: "Environment" });
        const target = buttons[0];
        if (target === undefined) throw new Error("Expected Environment button");
        await user.click(target);
        return await screen.findByRole("region", { name: "Environment" });
      };
      if (openedFrom === "Environment") {
        const environment = await openEnvironmentCard();
        await user.click(
          await within(environment).findByRole("button", { name: /^Inspect parser/ }),
        );
        // An agent's row in Environment opens it as a thread of its own, beside
        // its parent, and Open Agents opens the full list.
        expect(await screen.findByRole("region", { name: "Agent" })).toBeVisible();
      } else {
        await showRightUtilityDock(user);
        const dock = screen.getByRole("complementary", { name: "Side panel" });
        await openFromPanelAdd(user, "Agents");
        await act(async () => {
          await import("./dockModules/AgentsModule");
        });
        await user.click(await within(dock).findByRole("button", { name: /^Inspect parser/ }));
        const opened = screen.getByRole("complementary", { name: "Side panel" });
        expect(await within(opened).findByRole("region", { name: "Agent" })).toBeVisible();
      }
      const returnToAgentsList = async () => {
        if (mode === "code") {
          const parentPane = screen.queryByRole("region", {
            name: "Workspace pane: Controller foundation",
          });
          if (parentPane !== null) await user.click(parentPane);
          const environment = await openEnvironmentCard();
          await user.click(
            await within(environment).findByRole("button", { name: /^Open Agents/ }),
          );
        } else {
          const dock = screen.getByRole("complementary", { name: "Side panel" });
          await user.click(within(dock).getByRole("button", { name: /Back to agents/i }));
        }
      };
      for (let request = 0; request < 2; request += 1) {
        await returnToAgentsList();
        const dock = await screen.findByRole("complementary", { name: "Side panel" });
        expect(await within(dock).findByRole("button", { name: /^Earlier review/ })).toBeVisible();
        expect(within(dock).getByRole("region", { name: "Agents" })).toBeVisible();
        expect(within(dock).queryByRole("region", { name: "Agent" })).not.toBeInTheDocument();
        await user.click(within(dock).getByRole("button", { name: /^Inspect parser/ }));
        expect(await within(dock).findByRole("region", { name: "Agent" })).toBeVisible();
      }
      await returnToAgentsList();
      const dock = screen.getByRole("complementary", { name: "Side panel" });
      await user.click(await within(dock).findByRole("button", { name: /^Earlier review/ }));
      expect(await within(dock).findByText("Retained completed reply")).toBeVisible();
      expect(within(dock).queryByRole("button", { name: "Terminal" })).not.toBeInTheDocument();
      expect(agentRunClient.conversation).toHaveBeenCalledWith(runId);
      expect(agentRunClient.cancel).not.toHaveBeenCalled();
    },
  );

  it.each(["ordinary Review", "a thread switch", "its subagent tab"])(
    "opens captured generations without reading the parent checkout and forgets them after %s",
    async (returnThrough) => {
      const user = userEvent.setup();
      const packet = resultPacketFixture({
        parentThreadId: decodeAgentRunParentThreadId(String(checkoutThreadId)),
      });
      const reviewMetadata = {
        capturedAt: packet.occurredAt,
        baseTree: "a".repeat(40),
        resultTree: "b".repeat(40),
        changedPaths: ["src/parser.ts"],
        truncated: false,
      };
      const packets = [1, 2].map((generation) => ({
        ...packet,
        generation,
        review: reviewMetadata,
        files: {
          ...packet.files,
          reviewStatus: "available" as const,
          items:
            generation === 2
              ? []
              : [
                  ...packet.files.items,
                  {
                    path: "reported-only.ts",
                    change: "modified" as const,
                    reference: "report",
                    source: "provider-reported" as const,
                    verified: false as const,
                  },
                ],
        },
      }));
      const review = vi.fn<NonNullable<AgentRunClient["review"]>>(async (runId, generation) => ({
        runId,
        parentThreadId: packet.parentThreadId,
        generation,
        status: "available",
        snapshot: {
          ...reviewMetadata,
          diff: `diff --git a/src/parser.ts b/src/parser.ts\n--- a/src/parser.ts\n+++ b/src/parser.ts\n@@ -1 +1 @@\n-before\n+captured generation ${generation}\n`,
        },
      }));
      const agentRunClient: AgentRunClient = {
        review,
        parentSummary: vi.fn(async (parentThreadId) => ({
          parentThreadId,
          entries: [
            {
              runId: packet.runId,
              parentThreadId,
              requestId: "captured-review",
              task: "Review parser",
              role: "review",
              lifecycleStatus: "completed",
              executionKind: "octant-managed",
              usageQuality: "unavailable",
              resultAcknowledgement: { required: true, acknowledged: false },
              version: 1,
              updatedAt: packet.occurredAt,
              resultPackets: packets,
            },
          ],
        })),
        conversation: vi.fn(async () => {
          throw new Error("No live transcript in this fixture");
        }),
        center: vi.fn(),
        snapshotCanvas: vi.fn(),
        acknowledge: vi.fn(),
        cancel: vi.fn(),
        steer: vi.fn(),
        retry: vi.fn(),
        resume: vi.fn(),
        usageResume: vi.fn(),
      };
      const codeApi = codes();
      const bootstrap = await codeApi.bootstrap();
      const original = await codeApi.thread(checkoutThreadId);
      const otherId = decodeThreadId("00000000-0000-4000-8000-000000000807");
      const otherThread = { ...original.thread, id: otherId, title: "Another Code thread" };
      vi.mocked(codeApi.bootstrap).mockResolvedValue({
        ...bootstrap,
        threads: [...bootstrap.threads, otherThread],
      });
      vi.mocked(codeApi.navigation).mockResolvedValue({
        threads: [...bootstrap.threads, otherThread],
        activity: [],
        runtime: [],
      });
      vi.mocked(codeApi.thread).mockImplementation(async (id) => ({
        ...original,
        thread: String(id) === String(otherId) ? otherThread : original.thread,
      }));
      const shell = checkoutShellBootstrap();
      const layout = shell.workspace.layouts.code;
      if (layout.kind !== "pane") throw new Error("Expected Code pane");
      const split = applyWorkspaceOperation(
        shell.workspace,
        decodeWorkspaceOperation({
          kind: "split-pane",
          mode: "code",
          targetPaneId: layout.paneId,
          surface: {
            kind: "thread",
            mode: "code",
            id: "00000000-0000-4000-8000-000000000808",
            threadId: otherId,
            title: otherThread.title,
          },
          splitNodeId: "00000000-0000-4000-8000-000000000809",
          newPaneNodeId: "00000000-0000-4000-8000-000000000810",
          newPaneId: "00000000-0000-4000-8000-000000000811",
          orientation: "horizontal",
          placement: "after",
          ratio: 0.5,
        }),
      );
      const workspace = split;
      const executeOperation = vi.spyOn(codeApi, "executeOperation");
      render(
        <App
          agentRunClient={agentRunClient}
          checkoutThreadClient={codeApi}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          shellClient={client({ ...shell, workspace, workspaceVersion: workspace.version })}
        />,
      );
      const originalPane = await screen.findByRole("region", {
        name: "Workspace pane: Controller foundation",
      });
      await user.click(originalPane);
      await user.click(within(originalPane).getByRole("button", { name: "Environment" }));
      const environment = await screen.findByRole("region", { name: "Environment" });
      if (returnThrough === "its subagent tab") {
        // Previous agents stand open. Opened from the subagent's own tab, the
        // saved review's Back leaves that tab in view, and on a wide window the
        // dock stays as it was.
        await user.click(
          await within(environment).findByRole("button", { name: /^Review parser/ }),
        );
        const subagent = await screen.findByRole("region", { name: "Agent" });
        const latestInTab = await within(subagent).findByRole("region", {
          name: "Attempt 2",
        });
        await user.click(within(latestInTab).getByRole("button", { name: "Review changes" }));
        const reviewDock = screen.getByRole("complementary", { name: "Side panel" });
        expect(
          await within(reviewDock).findByRole("table", { name: "Diff for src/parser.ts" }),
        ).toHaveTextContent("captured generation 2");
        await user.click(within(reviewDock).getByRole("button", { name: "Back to agent" }));
        expect(
          screen.queryByRole("region", { name: "Saved agent review" }),
        ).not.toBeInTheDocument();
        expect(screen.getByRole("region", { name: "Agent" })).toBeVisible();
        expect(screen.getByRole("complementary", { name: "Side panel" })).toBeVisible();
        expect(within(reviewDock).queryByRole("region", { name: "Agent" })).toBeNull();
        // Ordinary Review afterwards is the working tree, not the saved diff.
        await reopenTool(user, "Review");
        expect(await screen.findByRole("button", { name: "Working tree" })).toBeVisible();
        expect(
          screen.queryByRole("region", { name: "Saved agent review" }),
        ).not.toBeInTheDocument();
        return;
      }
      await user.click(await within(environment).findByRole("button", { name: /^Open Agents/ }));
      const dock = screen.getByRole("complementary", { name: "Side panel" });
      await user.click(await within(dock).findByRole("button", { name: /Review parser/ }));
      await user.click(within(dock).getByRole("button", { name: /^Attempt 1/ }));
      const earlier = within(dock).getByRole("region", { name: "Attempt 1" });
      expect(
        within(earlier).queryByRole("button", { name: /reported-only.ts/ }),
      ).not.toBeInTheDocument();
      await user.click(within(earlier).getByRole("button", { name: "Review src/parser.ts" }));
      expect(await within(dock).findByRole("heading", { name: "Attempt 1 changes" })).toBeVisible();
      expect(
        await within(dock).findByRole("table", { name: "Diff for src/parser.ts" }),
      ).toHaveTextContent("captured generation 1");
      expect(toolTab("Review")).toHaveAttribute("aria-selected", "true");
      await user.click(within(dock).getByRole("button", { name: "Back to agent" }));
      const latest = await within(dock).findByRole("region", { name: "Attempt 2" });
      await user.click(within(latest).getByRole("button", { name: "Review changes" }));
      expect(
        await within(dock).findByRole("table", { name: "Diff for src/parser.ts" }),
      ).toHaveTextContent("captured generation 2");
      expect(review).toHaveBeenNthCalledWith(1, packet.runId, 1);
      expect(review).toHaveBeenLastCalledWith(packet.runId, 2);
      expect(
        within(dock).queryByRole("button", {
          name: /^(Open(?! a tool)|Discard|Stage|Commit|Working tree)/,
        }),
      ).not.toBeInTheDocument();
      expect(executeOperation).not.toHaveBeenCalled();
      expect(agentRunClient.acknowledge).not.toHaveBeenCalled();
      if (returnThrough === "a thread switch") {
        await user.click(
          screen.getByRole("region", { name: "Workspace pane: Another Code thread" }),
        );
        expect(
          screen.queryByRole("region", { name: "Saved agent review" }),
        ).not.toBeInTheDocument();
        await user.click(originalPane);
      } else {
        // Closing Review's tab and opening it again opens it afresh.
        await reopenTool(user, "Review");
      }
      expect(await screen.findByRole("button", { name: "Working tree" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Saved agent review" })).not.toBeInTheDocument();
      expect(review).toHaveBeenCalledTimes(2);
    },
  );

  it("offers Plan only when the thread has a current plan artifact", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const planClient = {
      read: vi.fn(async () => ({
        plan: {
          id: "20000000-0000-4000-8000-000000000001",
          threadId: String(checkoutThreadId),
          revisionId: "30000000-0000-4000-8000-000000000001",
          title: "Land the replay fix",
          status: "proposed",
          steps: [
            {
              stepId: "40000000-0000-4000-8000-000000000001",
              position: 0,
              title: "Reproduce the gap",
              status: "pending",
            },
          ],
          proposedAt: "2026-08-18T09:00:00.000Z",
          updatedAt: "2026-08-18T09:00:00.000Z",
          version: 1,
        },
        history: [],
      })),
      execute: vi.fn(),
    };

    render(
      <App
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        planClient={planClient as never}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openFromPanelAdd(user, "Plan");
    expect(await within(dock).findByText("Land the replay fix")).toBeVisible();
    expect(within(dock).queryByRole("button", { name: "Propose plan" })).not.toBeInTheDocument();
  });

  it("offers Delivery only when a target is enabled", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const shipClient = {
      targets: vi.fn(async () => [
        {
          id: "00000000-0000-4000-8000-000000000702",
          extensionId: "ship-to-a-branch",
          displayName: "Public site",
          destination: {
            kind: "git-branch",
            remoteName: "origin",
            branch: "published",
            artifactDirectory: "dist",
          },
          enabled: true,
          credentialReference: "credential/site",
          version: 2,
          updatedAt: "2026-08-19T09:00:00.000Z",
        },
      ]),
      execute: vi.fn(),
    };

    render(
      <App
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
        shipClient={shipClient as never}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    const addTool = await openAddToolMenu(user, dock);
    await user.click(within(addTool).getByRole("menuitem", { name: "More tools" }));
    expect(await within(addTool).findByRole("menuitem", { name: /^Delivery/ })).toBeVisible();
    expect(within(dock).queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
  });

  it("keeps the right sidebar unavailable for a restored Project overview", async () => {
    const initial = checkoutShellBootstrap().workspace;
    const code = initial.layouts.code;
    if (code.kind !== "pane") throw new Error("Default Code layout must be a pane.");
    const restoredWorkspace = applyWorkspaceOperation(initial, {
      kind: "open-surface",
      mode: "code",
      paneId: code.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000630" as never,
        projectId,
        mode: "code",
        title: "Octant",
      },
    });
    const value = projectBootstrap();
    const projectApi = projects({
      ...value,
      availability: [{ ...value.availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const shellApi = client({
      ...bootstrap(),
      settings: { ...settingsPastFirstRun(), lastContextSurface: "project-memory" },
      workspace: restoredWorkspace,
      workspaceVersion: restoredWorkspace.version,
    });

    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    expect(await screen.findByRole("region", { name: "Workspace pane: Octant" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
  });

  it("keeps Project context on the active split group without offering thread tools", async () => {
    const initial = checkoutShellBootstrap().workspace;
    const code = initial.layouts.code;
    if (code.kind !== "pane") throw new Error("Default Code layout must be a pane.");
    const projectTabId = "00000000-0000-4000-8000-000000000631" as never;
    const withProject = applyWorkspaceOperation(initial, {
      kind: "open-surface",
      mode: "code",
      paneId: code.paneId,
      surface: {
        kind: "project",
        id: projectTabId,
        projectId,
        mode: "code",
        title: "Octant",
      },
    });
    const withSplit = applyWorkspaceOperation(withProject, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: code.paneId,
      surface: {
        kind: "welcome",
        id: "00000000-0000-4000-8000-000000000632" as never,
        mode: "code",
        title: "Welcome to Code",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000633" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000634" as never,
      newPaneId: "00000000-0000-4000-8000-000000000635" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });
    // Re-activate the Project pane: the dock should follow the active pane.
    const withSplitProject = applyWorkspaceOperation(withSplit, {
      kind: "open-surface",
      mode: "code",
      paneId: code.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000636" as never,
        projectId,
        mode: "code",
        title: "Octant",
      },
    });
    const projectApi = projects();
    vi.mocked(projectApi.memory).mockResolvedValue({ projectId, active: [], history: [] });

    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...checkoutShellBootstrap(),
          workspace: withSplitProject,
          workspaceVersion: withSplitProject.version,
        })}
      />,
    );

    expect(await screen.findByRole("region", { name: "Workspace pane: Octant" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
  });

  const otherCheckoutThreadId = decodeThreadId("00000000-0000-4000-8000-0000000006a1");

  /** The Code host knowing one more thread, which lives in "Other repo". */
  function codesWithOtherProjectThread() {
    const base = codes();
    const otherThread = async (view: { readonly thread: object }) => ({
      ...view,
      thread: {
        ...view.thread,
        id: otherCheckoutThreadId,
        projectId: otherProjectId,
        title: "Other repo thread",
      },
    });
    return {
      ...base,
      bootstrap: vi.fn(async () => {
        const value = await base.bootstrap();
        const first = value.threads[0];
        if (first === undefined) throw new Error("Expected the fixture thread.");
        return {
          ...value,
          threads: [...value.threads, (await otherThread({ thread: first })).thread],
        } as never;
      }),
      navigation: vi.fn(async () => {
        const value = await base.navigation();
        const first = value.threads[0];
        if (first === undefined) throw new Error("Expected the fixture thread.");
        return {
          ...value,
          threads: [...value.threads, (await otherThread({ thread: first })).thread],
        } as never;
      }),
      thread: vi.fn(async (threadId: Parameters<typeof base.thread>[0]) => {
        const view = await base.thread(threadId);
        return String(threadId) === String(otherCheckoutThreadId)
          ? ((await otherThread(view)) as never)
          : view;
      }),
    } as typeof base;
  }

  /**
   * One Code window whose lead pane holds a thread of Octant and whose second
   * pane holds a tool surface of "Other repo", a different Project.
   */
  function mixedProjectCodeWindow(second: "tool" | "thread" = "tool") {
    const initial = checkoutShellBootstrap();
    const code = initial.workspace.layouts.code;
    if (code.kind !== "pane") throw new Error("Default Code layout must be a pane.");
    const bound = {
      ...initial.workspace,
      contextByMode: {
        ...initial.workspace.contextByMode,
        code: {
          ...initial.workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    };
    const split = applyWorkspaceOperation(bound, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: code.paneId,
      surface:
        second === "tool"
          ? {
              kind: "browser",
              id: "00000000-0000-4000-8000-000000000641" as never,
              mode: "code",
              title: "Other repo preview",
            }
          : {
              kind: "thread",
              id: "00000000-0000-4000-8000-000000000641" as never,
              threadId: otherCheckoutThreadId,
              mode: "code",
              title: "Other repo thread",
            },
      splitNodeId: "00000000-0000-4000-8000-000000000642" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000643" as never,
      newPaneId: "00000000-0000-4000-8000-000000000644" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });
    const layout = split.layouts.code;
    if (layout.kind !== "split" || layout.second.kind !== "pane") {
      throw new Error("Expected a split Code layout.");
    }
    const workspace = {
      ...split,
      activePaneIds: { ...split.activePaneIds, code: code.paneId },
      layouts: {
        ...split.layouts,
        code: {
          ...layout,
          second: {
            ...layout.second,
            context: {
              host: LOCAL_HOST_ID,
              mode: "code" as const,
              projectId: otherProjectId,
              boundRoot: "/Users/example/Dev/Repos/other",
            },
          },
        },
      },
    };
    const action = (id: string, name: string, command: string) => ({
      id: id as never,
      name,
      command,
      directory: ".",
    });
    const base = projectBootstrap();
    const octant = {
      ...base.active[0]!,
      actions: [action("a0000000-0000-4000-8000-000000000001", "Test Octant", "bun test")],
    };
    const other = {
      ...octant,
      id: otherProjectId,
      name: "Other repo",
      binding: { canonicalRoot: "/Users/example/Dev/Repos/other" },
      actions: [action("a0000000-0000-4000-8000-000000000002", "Build Other", "make")],
    };
    const projectApi = projects({ ...base, active: [octant, other] as never, availability: [] });
    return {
      projectApi,
      codeApi: codesWithOtherProjectThread(),
      shellApi: client({
        ...initial,
        workspace,
        workspaceVersion: workspace.version,
      }),
    };
  }

  async function paletteActions(user: ReturnType<typeof userEvent.setup>) {
    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    await waitFor(() => expect(search).toHaveFocus());
    // A Project's actions answer a search; the list the palette opens on is
    // what is waiting, recent threads and places.
    const offered: string[] = [];
    for (const name of ["Test Octant", "Build Other"]) {
      await user.clear(search);
      await user.type(search, name);
      offered.push(
        ...screen
          .queryAllByRole("option")
          .map((option) => option.textContent ?? "")
          // Searching the messages is offered for any words, whatever pane is active.
          .filter((text) => text.includes(name) && !text.startsWith("Search messages")),
      );
    }
    await user.keyboard("{Escape}");
    return offered;
  }

  it("serves the Project of whichever split pane is active in a window showing two Projects", async () => {
    const user = userEvent.setup();
    const { projectApi, shellApi } = mixedProjectCodeWindow();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const lead = await screen.findByRole("region", {
      name: "Workspace pane: Octant, Controller foundation",
    });
    const other = screen.getByRole("region", {
      name: "Workspace pane: Other repo, Other repo preview",
    });
    expect(await paletteActions(user)).toEqual([expect.stringContaining("Test Octant")]);

    await user.click(other);
    await waitFor(async () =>
      expect(await paletteActions(user)).toEqual([expect.stringContaining("Build Other")]),
    );

    await user.click(lead);
    await waitFor(async () =>
      expect(await paletteActions(user)).toEqual([expect.stringContaining("Test Octant")]),
    );
  });

  it("asks for skills and plugins of the active pane's own Project, not the lead's", async () => {
    const user = userEvent.setup();
    const { projectApi, shellApi } = mixedProjectCodeWindow();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const lead = await screen.findByRole("region", {
      name: "Workspace pane: Octant, Controller foundation",
    });
    const other = screen.getByRole("region", {
      name: "Workspace pane: Other repo, Other repo preview",
    });
    await waitFor(() => expect(commandAudience.latest?.projectId).toBe(String(projectId)));

    await user.click(other);
    await waitFor(() => expect(commandAudience.latest?.projectId).toBe(String(otherProjectId)));

    await user.click(lead);
    await waitFor(() => expect(commandAudience.latest?.projectId).toBe(String(projectId)));
  });

  it("shows an approval a thread of the other Project raised inside that thread's pane while the lead pane is active", async () => {
    const { projectApi, shellApi, codeApi } = mixedProjectCodeWindow("thread");
    const extensionApi = {
      toolGrantsAvailable: false,
      snapshot: vi.fn(async () => ({ packages: [], skills: [] })) as never,
      listToolApprovals: vi.fn(async () => [
        {
          approvalId: "a0000000-0000-4000-8000-0000000006b1",
          threadId: String(otherCheckoutThreadId),
          projectId: String(otherProjectId),
          extensionId: "a0000000-0000-4000-8000-0000000006b2",
          packageId: "a0000000-0000-4000-8000-0000000006b3",
          componentId: "files-server",
          serverName: "files",
          providerToolName: "plugin__files__read",
          mcpToolName: "read_file",
          inputJson: "{}",
          requestedAt: "2026-10-12T10:00:00.000Z",
          rememberable: false,
          answerCovers: "call",
        },
      ]) as never,
      decideToolApproval: vi.fn(),
    } as unknown as NonNullable<React.ComponentProps<typeof App>["extensionClient"]>;
    render(
      <App
        checkoutThreadClient={codeApi}
        extensionClient={extensionApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const lead = await screen.findByRole("region", {
      name: "Workspace pane: Octant, Controller foundation",
    });
    const other = screen.getByRole("region", {
      name: "Workspace pane: Other repo, Other repo thread",
    });
    expect(await within(other).findByText(/Allow read_file from/)).toBeVisible();
    expect(within(lead).queryByText(/Allow read_file from/)).toBeNull();
  });

  it("puts the current folder before No Project and the other enabled folders", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 }),
    ).toBeVisible();

    await user.click(await findComposeButton("New thread"));
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    const rows = within(within(list).getByRole("listbox", { name: "Projects" })).getAllByRole(
      "option",
    );
    expect(rows.map((row) => row.querySelector(".new-thread-projects__name")?.textContent)).toEqual(
      ["Octant", "No Project", "Strategy Docs", "Add Project…"],
    );
    // The folder by its last name; the row's tooltip holds the whole path.
    expect(rows[0]).toHaveTextContent("Local · octant");
    expect(rows[0]).toHaveAttribute("title", expect.stringContaining("/Dev/Repos/octant"));

    // Escape closes the list and leaves the ready draft on its own page.
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Start a thread in" })).toBeNull(),
    );
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();

    await user.click(composeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);

    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
  });

  it("opens No Project directly from Chat when no enabled Project has a folder", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const catalog = await mixedProjects();
    const initial = folderlessShellBootstrap();
    const shell = client({
      ...initial,
      settings: { ...initial.settings, folderThreadsEnabled: false },
    });
    const createScratchProject = vi.fn();
    render(
      <App
        folderlessThreadClient={chats({ threadProjectId: otherProjectId })}
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={{
          ...projects({
            ...catalog,
            active: catalog.active.filter((project) => project.type !== "code"),
          }),
          createScratchProject,
        }}
        projectWindowCapability={projectWindowCapability}
        shellClient={shell}
      />,
    );
    await screen.findByRole("button", { name: "New thread in Planning" });
    expect(screen.queryByRole("button", { name: "New thread in Strategy Docs" })).toBeNull();
    await user.keyboard("{Control>}n{/Control}");
    await screen.findByRole("region", { name: "New thread" });
    expect(screen.getByRole("button", { name: "Project: No Project" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Start a thread in" })).toBeNull();
    expect(createScratchProject).not.toHaveBeenCalled();
  });

  it("omits No Project when Git is required", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const initial = await codeApi.bootstrap();
    vi.mocked(codeApi.bootstrap).mockResolvedValue({
      ...initial,
      settings: { ...initial.settings, requireGitRepository: true },
    });
    render(
      <App
        checkoutThreadClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Thread conversation" });
    await user.click(composeButton("New thread"));
    const picker = await screen.findByRole("dialog", { name: "Start a thread in" });
    expect(within(picker).getByRole("option", { name: /Octant/ })).toBeVisible();
    expect(within(picker).queryByRole("option", { name: /No Project/ })).toBeNull();
  });

  it("binds a private Code folder on first send from No Project before preparing its checkout", async () => {
    const user = userEvent.setup();
    const prompt = "Sketch a prototype";
    const shell = client(checkoutDraftShellBootstrap(projectId));
    const apply = shell.execute.getMockImplementation();
    if (!apply) throw new Error("Missing shell fixture");
    const binding = deferred<void>();
    shell.execute.mockImplementation(async (command) => {
      if (
        command.kind === "apply-workspace-operation" &&
        "surface" in command.operation &&
        command.operation.surface.kind === "draft-thread" &&
        command.operation.surface.projectId !== undefined
      ) {
        await binding.promise;
      }
      return apply(command);
    });

    const revision = decodeBindingRevisionId("30000000-0000-4000-8000-000000000842");
    let catalog: ProjectBootstrap = { ...projectBootstrap(), availability: [] };
    const createScratchProject = vi.fn<NonNullable<ProjectClient["createScratchProject"]>>(
      async (input) => {
        const folder = { canonicalRoot: "/Users/example/Octant/Code/prototype" };
        const summary = decodeProjectSummary({
          ...catalog.active[0],
          id: input.projectId,
          name: input.title,
          origin: "scratch",
          binding: folder,
          bindingRevisionId: revision,
          pinned: false,
          rank: "1/1",
        });
        if (summary.type !== "code") throw new Error("Missing Code Project");
        const { bindingRevisionId, ...fields } = summary;
        const project = decodeProject({
          ...fields,
          bindingHistory: [
            {
              revisionId: bindingRevisionId,
              revision: 1,
              currentBinding: folder,
              actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000812" },
              changedAt: summary.createdAt,
            },
          ],
        });
        if (project.type !== "code") throw new Error("Missing Code binding");
        catalog = { ...catalog, active: [...catalog.active, summary] };
        return { project };
      },
    );
    const projectApi = {
      ...projects(catalog),
      bootstrap: async () => catalog,
      createScratchProject,
    };
    const base = codes();
    const initial = await base.bootstrap();
    let view = await base.thread(checkoutThreadId);
    const checkout = decodeCodeCheckoutIdentity({
      ...view.checkout,
      id: "40000000-0000-4000-8000-000000000842",
      kind: "plain-folder",
      head: { kind: "none" },
    });
    const codeApi: CheckoutThreadClient = {
      ...base,
      bootstrap: async () => ({
        ...initial,
        settings: { ...initial.settings, requireGitRepository: false },
      }),
      thread: async () => view,
      execute: vi.fn<CheckoutThreadClient["execute"]>(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          return { kind: "checkout-prepared", bindingRevisionId: revision, checkout };
        }
        if (command.kind === THREAD_COMMAND.checkout.create) {
          view = { ...view, thread: command.thread, checkout };
          return { kind: "thread-created", thread: command.thread };
        }
        throw new Error(`Unexpected ${command.kind}`);
      }),
      putEvidence: vi.fn(async () =>
        decodeCodeEvidenceReference({
          contentId: "90000000-0000-4000-8000-000000000002",
          digest: "a".repeat(64),
          byteLength: prompt.length,
        }),
      ),
      executeOperation: vi.fn<CheckoutThreadClient["executeOperation"]>(async (command, signal) =>
        command.kind === "start-provider-turn"
          ? { kind: "provider-turn-state", operationId: command.operationId, state: "running" }
          : base.executeOperation(command, signal),
      ),
      subscribeOperation: vi.fn(async function* () {}),
    };
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shell}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("button", { name: "Project: Octant" });
    await user.click(composeButton("New thread"));
    await pickNewThreadProject(user, /No Project/);
    await screen.findByRole("button", { name: "Project: No Project" });
    await user.type(screen.getByRole("textbox", { name: "First message" }), prompt);
    expect(createScratchProject).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(createScratchProject).toHaveBeenCalledExactlyOnceWith({
        projectId: expect.any(String),
        projectType: "code",
        hostId: LOCAL_HOST_ID,
        title: prompt,
      }),
    );
    const scratchId = createScratchProject.mock.calls[0]![0].projectId;
    expect(scratchId).not.toBe(projectId);
    await waitFor(() =>
      expect(shell.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: expect.objectContaining({
            mode: "code",
            surface: expect.objectContaining({ kind: "draft-thread", projectId: scratchId }),
          }),
        }),
      ),
    );
    expect([...firstSendDisk.values()]).toMatchObject([
      {
        firstSend: { phase: "preparing", mode: "code", projectId: scratchId },
        draft: { text: prompt },
      },
    ]);
    const prepare = { kind: "prepare-code-project-checkout", projectId: scratchId };
    expect(codeApi.execute).not.toHaveBeenCalledWith(prepare);
    await act(async () => binding.resolve());
    await waitFor(() =>
      expect(codeApi.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "start-provider-turn",
          threadId: view.thread.id,
          checkoutId: checkout.id,
        }),
      ),
    );
    expect(codeApi.execute).toHaveBeenCalledWith(prepare);
    expect(view.thread).toMatchObject({
      projectId: scratchId,
      bindingRevisionId: revision,
      checkoutId: checkout.id,
      permissionPersistence: "current-session",
    });
    expect(codeApi.putEvidence).toHaveBeenCalledWith(view.thread.id, prompt);
    expect(projectApi.executeProject).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "ensure-default-project" }),
    );
  });

  it("opens on Home when the window puts back no thread and the host has threads", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
    // New thread waits under it, as the window put it back.
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
  });

  it("opens on New thread when the host has no thread at all", async () => {
    const folderlessApi = chats();
    const bootstrap = await folderlessApi.bootstrap();
    vi.mocked(folderlessApi.bootstrap).mockResolvedValue({ ...bootstrap, threads: [] });
    vi.mocked(folderlessApi.navigation).mockResolvedValue(
      decodeFolderlessThreadNavigation({ threads: [] }),
    );
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
  });

  it.each(["no thread", "threads"])("gives an empty Home the same title with %s", async (has) => {
    const folderlessApi = chats();
    const checkoutApi = codes();
    if (has === "no thread") {
      const bootstrap = await folderlessApi.bootstrap();
      vi.mocked(folderlessApi.bootstrap).mockResolvedValue({ ...bootstrap, threads: [] });
      vi.mocked(folderlessApi.navigation).mockResolvedValue(
        decodeFolderlessThreadNavigation({ threads: [] }),
      );
    }
    vi.mocked(checkoutApi.bootstrap).mockResolvedValue({
      ...(await checkoutApi.bootstrap()),
      threads: [],
    });
    vi.mocked(checkoutApi.navigation).mockResolvedValue({ threads: [], activity: [], runtime: [] });
    const initial = folderlessShellBootstrap();
    // A section the window fills by itself, so no read of this host can fail.
    const homeCards = {
      order: [],
      visibility: [],
      sections: [{ id: "working-now", column: "main" as const }],
    };
    render(
      <App
        folderlessThreadClient={folderlessApi}
        checkoutThreadClient={checkoutApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...initial, settings: { ...initial.settings, homeCards } })}
        folderThreadClient={emptyFolderThreads()}
      />,
    );

    // A window with threads opens on Home by itself.
    if (has === "no thread") {
      await screen.findByRole("textbox", { name: "First message" });
      fireEvent.click(screen.getByRole("button", { name: "Home" }));
    }
    const page = await screen.findByRole("region", { name: "Home" });
    expect(await within(page).findByText("Nothing active right now")).toBeVisible();
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
  });

  it.each([
    ["Chat", folderlessShellBootstrap],
    ["Work", workHomeShellBootstrap],
    ["Code", codeHomeShellBootstrap],
  ] as const)(
    "opens Home from the rail, and New thread on a page of its own from there, in %s",
    async (_mode, bootstrapFor) => {
      const user = userEvent.setup();
      render(
        <App
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects({ ...projectBootstrap(), availability: [] })}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(bootstrapFor())}
        />,
      );
      await screen.findByRole("textbox", { name: "First message" });
      const home = () => screen.getByRole("button", { name: "Home" });

      await user.click(home());
      const page = await screen.findByRole("region", { name: "Home" });
      expect(within(page).getByRole("heading", { level: 1, name: /^Good / })).toBeVisible();
      expect(home()).toHaveAttribute("aria-current", "page");
      // Home is about every Project, so nothing is written there.
      expect(within(page).queryByRole("textbox", { name: "First message" })).toBeNull();

      await user.click(composeButton("New thread"));
      await pickNewThreadProject(user, /Octant/);
      const draft = await screen.findByRole("region", { name: "New thread" });
      expect(await within(draft).findByRole("button", { name: "Project: Octant" })).toBeVisible();
      const composer = within(draft).getByRole("textbox", { name: "First message" });
      expect(screen.getAllByRole("textbox", { name: "First message" })).toHaveLength(1);
      await waitFor(() => expect(composer).toHaveFocus());
      expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
      expect(home()).not.toHaveAttribute("aria-current");
    },
  );

  it("holds the same sections in Chat, Work and Code", async () => {
    const user = userEvent.setup();
    for (const bootstrapFor of [
      folderlessShellBootstrap,
      workHomeShellBootstrap,
      codeHomeShellBootstrap,
    ]) {
      const codeApi = codes();
      vi.mocked(codeApi.bootstrap).mockResolvedValue({
        ...(await codeApi.bootstrap()),
        threads: [],
      });
      vi.mocked(codeApi.navigation).mockResolvedValue({ threads: [], activity: [], runtime: [] });
      const view = render(
        <App
          checkoutThreadClient={codeApi}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects({ ...projectBootstrap(), availability: [] })}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(bootstrapFor())}
        />,
      );
      await screen.findByRole("textbox", { name: "First message" });
      await user.click(screen.getByRole("button", { name: "Home" }));
      const page = await screen.findByRole("region", { name: "Home" }, { timeout: 10_000 });
      // Nothing waits, works or has finished here, so Home shows none of them;
      // Customize shows every section it holds.
      await user.click(await within(page).findByRole("button", { name: "Customize Home" }));
      expect(
        [...page.querySelectorAll<HTMLElement>("[data-widget]")].map(
          (section) => section.dataset.widget,
        ),
      ).toEqual([
        "needs-you",
        "working-now",
        "finished",
        "recent-work",
        "usage",
        "pull-requests",
        "activity",
      ]);
      view.unmount();
    }
  }, 30_000);

  it("opens Home on Mod+Shift+H and New thread on Mod+N", async () => {
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await screen.findByRole("textbox", { name: "First message" });

    fireEvent.keyDown(window, { key: "H", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();

    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    fireEvent.keyDown(within(list).getByRole("combobox", { name: "Search Projects" }), {
      key: "1",
      ctrlKey: true,
    });
    const page = await screen.findByRole("region", { name: "New thread" });
    await waitFor(() =>
      expect(within(page).getByRole("textbox", { name: "First message" })).toHaveFocus(),
    );
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
  });

  it("keeps Home over a folderless draft until Back returns to the same Project", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await screen.findByRole("region", { name: "New thread" });
    const home = screen.getByRole("button", { name: "Home" });
    await user.click(home);
    const page = await screen.findByRole("region", { name: "Home" });
    // Home is one page for every Project: it takes neither the draft nor its Project.
    expect(within(page).queryByRole("button", { name: /^Project: / })).toBeNull();
    expect(home).toHaveAttribute("aria-current", "page");

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("region", { name: "New thread" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Project: Planning" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    expect(home).not.toHaveAttribute("aria-current");
  });

  it("opens a folder draft over Home and resumes it from a checkout thread with Mod+N", async () => {
    const user = userEvent.setup();
    const shell = client(checkoutShellBootstrap());
    render(
      <App
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        shellClient={shell}
      />,
    );
    await screen.findByRole("region", { name: "Thread conversation" });
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.keyboard("{Control>}n{/Control}");
    await pickNewThreadProject(user, /Strategy Docs/);
    await screen.findByRole("button", { name: "Project: Strategy Docs" });
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Keep the brief");

    const sidebar = within(screen.getByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: /Controller foundation/ }));
    await screen.findByRole("region", { name: "Thread conversation" });
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    await user.keyboard("{Control>}n{/Control}");
    await screen.findByRole("button", { name: "Project: Strategy Docs" });
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Keep the brief");
    expect(screen.queryByRole("dialog", { name: "Start a thread in" })).toBeNull();
    expect((await shell.bootstrap()).workspace.activeMode).toBe("work");
  });

  it("starts New thread from an open issue on Home, with the issue written in", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const issues = openIssueOnHome(url, init);
        if (issues !== undefined) return issues;
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) return canvasResponse;
        return new Response("not found", { status: 404 });
      }),
    );
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(issuesOnHomeShellBootstrap())}
      />,
    );
    await screen.findByRole("textbox", { name: "First message" });
    await user.click(screen.getByRole("button", { name: "Home" }));

    const issue = await screen.findByRole(
      "button",
      { name: /Fix the flaky login test/ },
      { timeout: 8_000 },
    );
    expect(within(issue).getByRole("img", { name: "Open issue" })).toHaveAttribute(
      "data-forge-state",
      "open",
    );
    expect(within(issue).getByText("#42")).toBeVisible();
    await user.click(issue);

    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Work on octant/octant#42: Fix the flaky login test",
      ),
    );
  }, 15_000);

  it("starts New thread on this computer from an issue on Home while a paired computer is chosen", async () => {
    const user = userEvent.setup();
    const studio = "studio";
    // The window's paired-computer registry always lists this computer and
    // wins over the host's own list, so the second computer comes from that
    // list with the registry off; it is the one the picker last held. Its
    // session is ready, so a checkout draft opened while the picker holds it is
    // that computer's start screen.
    federationGate.off = true;
    const ready = { hostId: studio, displayName: "Studio" };
    federationGate.transports = {
      list: () => [],
      get: (hostId: string) =>
        hostId === studio
          ? {
              ...ready,
              kind: "remote",
              origin: "https://studio.test:3773",
              state: { kind: "ready", ...ready },
              bridge: {},
            }
          : undefined,
      remoteTransportFor: () => undefined,
      subscribe: () => () => {},
    };
    window.localStorage.setItem(CREATE_HOST_LAST_HEALTHY_STORAGE_KEY, studio);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const issues = openIssueOnHome(url, init);
        if (issues !== undefined) return issues;
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) return canvasResponse;
        return new Response("not found", { status: 404 });
      }),
    );
    const computers = {
      list: vi.fn(async () => [
        {
          hostId: LOCAL_HOST_ID,
          displayName: "This Mac",
          health: "healthy" as const,
          capabilities: ["chat", "work", "code"],
        },
        {
          hostId: studio,
          displayName: "Studio",
          health: "healthy" as const,
          capabilities: ["chat", "work", "code"],
        },
      ]),
    };
    render(
      <App
        hostClient={computers as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(issuesOnHomeShellBootstrap())}
      />,
    );
    // Code's start is a draft, so the paired computer's start screen holds it.
    await screen.findByRole("region", { name: `New thread on ${studio}` });
    await user.click(screen.getByRole("button", { name: "Home" }));

    await user.click(
      await screen.findByRole("button", { name: /Fix the flaky login test/ }, { timeout: 8_000 }),
    );

    // The issue is this computer's. With the paired computer left chosen, its
    // start screen took the draft's place, and the issue waited for whichever
    // draft opened next.
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Work on octant/octant#42: Fix the flaky login test",
      ),
    );
    expect(screen.queryByRole("region", { name: `New thread on ${studio}` })).toBeNull();
    expect(screen.getByTestId("host-selector")).toHaveAttribute(
      "data-host-id",
      String(LOCAL_HOST_ID),
    );
  }, 15_000);

  it("counts the open thread's question while a page covers the thread", async () => {
    const user = userEvent.setup();
    // A window nobody looks at counts the thread on its screen too.
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    onTestFinished(() => focus.mockRestore());
    const codeApi = codes();
    const listed = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({
      ...listed,
      runtime: [
        {
          threadId: checkoutThreadId,
          executing: false,
          awaitingInput: true,
          awaitingKind: "user-input",
        },
      ],
    } as never);
    render(
      <App
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    // On screen the thread asks for itself.
    expect(await screen.findByRole("button", { name: "Inbox" })).toBeVisible();

    await openMoreDestination(user, "Notebook");

    expect(await screen.findByRole("button", { name: "Inbox, 1 waiting" })).toBeVisible();
  });

  it("leaves Home for the thread a Finished row opens", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    // Its turn ended after this window last read the host, so the sidebar and
    // Home both say Finished.
    createCheckoutThreadReadCursorStore().seedBaseline(0);
    const activity = [{ threadId: checkoutThreadId, lastSequence: 40 }];
    const checkoutThreadBootstrap = await codeApi.bootstrap();
    vi.mocked(codeApi.bootstrap).mockResolvedValue({
      ...checkoutThreadBootstrap,
      activity,
    } as never);
    const listed = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({ ...listed, activity } as never);
    vi.mocked(codeApi.queryBoard).mockImplementation(
      async () =>
        ({
          version: 1,
          query: { version: 1 },
          generatedAt: "2026-07-21T12:00:00.000Z",
          cards: [
            {
              threadId: checkoutThreadId,
              projectId,
              checkoutKind: "managed-worktree",
              title: "Controller foundation",
              status: "waiting",
              statusReason: "delivery-waiting",
              executing: false,
              worktree: { kind: "unavailable" },
              changedFiles: { kind: "unavailable" },
              linkedPullRequest: { kind: "none" },
              pullRequestSummaries: { items: [], hiddenCount: 0 },
              checks: { freshness: { status: "empty" }, state: "unknown" },
              lastMeaningfulActivityAt: "2026-07-21T11:00:00.000Z",
            },
          ],
        }) as never,
    );
    render(
      <App
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("textbox", { name: "First message" });
    // The window read the board on every Code navigation change for a list
    // only Home shows; it reads it while Home is open.
    vi.mocked(codeApi.queryBoard).mockClear();
    await act(async () => {});
    expect(codeApi.queryBoard).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Home" }));
    const finished = await screen.findByRole(
      "region",
      { name: "Finished since you looked" },
      { timeout: 4000 },
    );
    expect(codeApi.queryBoard).toHaveBeenCalled();
    await user.click(within(finished).getByRole("button", { name: "Open Controller foundation" }));

    // Home covers the workspace: a thread opened under it was never seen.
    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull());
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
  });

  it("leaves Home for the Browser tab a thread's server opens beside the thread", async () => {
    const user = userEvent.setup();
    const listenerId = `lsn_${"1".padStart(32, "0")}`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/code/local-servers/commands")) {
          const command = JSON.parse(String(init?.body ?? "{}")) as {
            readonly kind: string;
            readonly requestId: string;
          };
          const answer =
            command.kind === "open-running-service"
              ? {
                  kind: "running-service-open-prepared",
                  requestId: command.requestId,
                  listenerId,
                  target: {
                    url: "http://127.0.0.1:5171/",
                    allowedOrigin: "http://127.0.0.1:5171",
                    acceptsLocalCertificate: false,
                  },
                }
              : {
                  kind: "running-services-listed",
                  requestId: command.requestId,
                  snapshot: {
                    observedAt: "2026-07-21T12:00:00.000Z",
                    services: [
                      {
                        listenerId,
                        port: 5171,
                        url: "http://127.0.0.1:5171/",
                        processName: "node",
                        framework: "vite",
                        ownership: "octant-owned",
                        health: "listening",
                        openAvailable: true,
                        stop: { status: "available", confirmationRequired: false },
                        projectId,
                        projectName: "Octant",
                        thread: { threadId: checkoutThreadId, title: "Controller foundation" },
                      },
                    ],
                  },
                };
          return Response.json(answer);
        }
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) return canvasResponse;
        return new Response("not found", { status: 404 });
      }),
    );
    const authority = {
      hostId: "20000000-0000-4000-8000-000000000001",
      mode: "code",
      projectId,
      rootId: "40000000-0000-4000-8000-000000000001",
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      extension: { kind: "core" },
    };
    const context = {
      contextId: "60000000-0000-4000-8000-000000000001",
      threadId: checkoutThreadId,
      actionId: "70000000-0000-4000-8000-000000000001",
      correlationId: "80000000-0000-4000-8000-000000000001",
      authority,
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["http://127.0.0.1:5171"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
      state: "active",
      createdAt: "2026-07-21T12:00:00.000Z",
    };
    const running = { status: "running", threadId: checkoutThreadId, context, evidence: [] };
    const browser = {
      resolve: vi.fn(async () => ({ threadId: checkoutThreadId, authority })),
      create: vi.fn(async () => running),
      inspect: vi.fn(async () => running),
      inspectThread: vi.fn(async () => ({
        status: "ready",
        threadId: checkoutThreadId,
        evidence: [],
      })),
      releaseThread: vi.fn(async () => ({
        status: "ready",
        threadId: checkoutThreadId,
        evidence: [],
      })),
      act: vi.fn(async () => running),
      cancel: vi.fn(async () => running),
      stop: vi.fn(async () => running),
    };
    // A Browser tab belongs to a Code workspace bound to a Project's root.
    const initial = checkoutShellBootstrap();
    const bound = {
      ...initial.workspace,
      contextByMode: {
        ...initial.workspace.contextByMode,
        code: {
          ...initial.workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    } as typeof initial.workspace;
    render(
      <App
        browserAutomationClient={browser as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...initial,
          // Local servers is not among Octant's own sections; the person put it
          // on the board Home had before sections.
          settings: {
            ...initial.settings,
            homeCards: {
              order: [],
              visibility: [],
              board: [{ id: "running-services", size: "wide" }],
            },
          },
          workspace: bound,
          workspaceVersion: bound.version,
        })}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await user.click(screen.getByRole("button", { name: "Home" }));

    await user.click(
      await screen.findByRole("button", { name: "Open Vite on port 5171" }, { timeout: 8_000 }),
    );

    // The tab opens in a split of the workspace Home covers, so Home makes way.
    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull());
    expect(browser.create).toHaveBeenCalledOnce();
    expect(await screen.findByRole("region", { name: /^Workspace pane: Browser/ })).toBeVisible();
  }, 15_000);

  it.each([
    ["Chat", folderlessShellBootstrap, "Planning"],
    ["Work", workHomeShellBootstrap, "Strategy Docs"],
    ["Code", codeHomeShellBootstrap, "Octant"],
  ] as const)(
    "keeps the %s question and composer in the same column when opening a Project draft",
    async (_mode, bootstrapFor, project) => {
      chooseProjectTree();
      const user = userEvent.setup();
      render(
        <App
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects(await mixedProjects())}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(bootstrapFor())}
        />,
      );
      // The question and the composer are the column's first two children, so
      // the one stylesheet rule that places the column places both screens alike.
      const columnHead = () => {
        const heading = screen.getByRole("heading", {
          name: /^(What are we building today\?|What should we build in .+\?)$/,
        });
        const column = heading.closest(".welcome");
        return Array.from(column?.children ?? [])
          .slice(0, 2)
          .map((child) => child.className.split(" ")[0]);
      };
      await screen.findByRole("textbox", { name: "First message" });
      const onStart = columnHead();
      expect(onStart).toEqual(["welcome__heading", "composer-stack"]);

      expect(screen.queryByRole("group", { name: "Thread kind" })).toBeNull();
      await user.click(await screen.findByRole("button", { name: `New thread in ${project}` }));
      await screen.findByRole("button", { name: `Project: ${project}` });
      expect(screen.getByRole("region", { name: /Workspace pane: New / })).toBeVisible();
      expect(screen.queryByRole("group", { name: "Thread kind" })).toBeNull();
      expect(columnHead()).toEqual(onStart);
    },
  );

  it("keeps New thread's unsent text while Home is open and brings it back with Back", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );

    await user.click(await findComposeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Half a thought",
    );

    await user.click(screen.getByRole("button", { name: "Home" }));
    const page = await screen.findByRole("region", { name: "Home" });
    expect(within(page).queryByRole("textbox", { name: "First message" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
      "Half a thought",
    );
    expect(screen.getByRole("button", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("puts the keyboard in the prompt when New thread opens the empty draft that stood under Home", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    const prompt = () => screen.findByRole("textbox", { name: "First message" });
    await user.click(await findComposeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    await waitFor(async () => expect(await prompt()).toHaveFocus());

    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.click(composeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    await waitFor(async () => expect(await prompt()).toHaveFocus());

    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.click(composeButton("New thread"));
    await screen.findByRole("dialog", { name: "Start a thread in" });
    await user.keyboard("{Escape}");
    await waitFor(async () => expect(await prompt()).toHaveFocus());
  });

  it("moves the focus to Home when the chord opens it from the composer, and back with Back", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Half a thought",
    );

    // The workspace is hidden under Home, so its composer cannot keep the focus.
    await user.keyboard("{Control>}{Shift>}H{/Shift}{/Control}");
    const page = await screen.findByRole("region", { name: "Home" });
    await waitFor(() => expect(page).toContainElement(document.activeElement as HTMLElement));

    await user.click(screen.getByRole("button", { name: "Back" }));

    const composer = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() => expect(composer).toHaveFocus());
    expect(composer).toHaveValue("Half a thought");
  });

  it("gives focus back to the composer with Back when Home was opened from the rail with the pointer", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Half a thought");

    // A press on the rail's Home moves focus to the rail before Home opens,
    // so what had focus in the workspace is no longer what has it then.
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.click(screen.getByRole("button", { name: "Back" }));

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveFocus(),
    );
  });

  it("closes the narrow drawer on navigation, keeps covered panes inert, and returns from nested Settings to Home and back to the draft", async () => {
    const user = userEvent.setup();
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(max-width: 680px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      render(
        <App
          isNarrow={true}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects({ ...projectBootstrap(), availability: [] })}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(codeHomeShellBootstrap())}
        />,
      );

      const draftComposer = await screen.findByRole("textbox", { name: "First message" });
      await user.type(draftComposer, "Draft under cover");
      expect(draftComposer).toHaveValue("Draft under cover");

      // Open narrow drawer and navigate to Home: drawer must dismiss automatically.
      await user.click(await screen.findByRole("button", { name: "Show sidebar" }));
      expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Home" }));
      await screen.findByRole("region", { name: "Home" });
      await waitFor(() =>
        expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull(),
      );

      // Covered workspace panes are hidden and inert so neither Tab nor typing reaches them.
      const workspaceMain = document.querySelector("main.workspace");
      expect(workspaceMain).not.toBeNull();
      expect(workspaceMain).toHaveAttribute("hidden");
      expect(workspaceMain).toHaveAttribute("inert");
      expect(draftComposer.closest("[inert]")).not.toBeNull();

      // Typing on the document while Home covers the workspace cannot leak into the hidden draft.
      (document.activeElement as HTMLElement | null)?.blur();
      await user.keyboard("xyz");
      expect(draftComposer).toHaveValue("Draft under cover");

      // Home's own composer (when present) or controls stay outside inert layers.
      const homeRegion = screen.getByRole("region", { name: "Home" });
      expect(homeRegion.closest("[inert]")).toBeNull();

      // Nested Settings over Home hides and marks primary-workspace-layer inert, then Back returns to Home.
      await user.click(await screen.findByRole("button", { name: "Show sidebar" }));
      await openSettingsFromSidebar(user);
      await screen.findByRole("region", { name: "Settings" });
      await waitFor(() =>
        expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull(),
      );
      const primaryLayer = document.querySelector(".primary-workspace-layer");
      expect(primaryLayer).toHaveAttribute("hidden");
      expect(primaryLayer).toHaveAttribute("inert");

      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();
      expect(primaryLayer).not.toHaveAttribute("hidden");

      // Back from Home returns to the uncovered draft with its unsent text preserved.
      await user.click(screen.getByRole("button", { name: "Back" }));
      await waitFor(() => expect(workspaceMain).not.toHaveAttribute("hidden"));
      expect(workspaceMain).not.toHaveAttribute("inert");
      expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
        "Draft under cover",
      );

      // Opening Settings over the draft and leaving with Escape returns directly to the draft.
      await user.click(await screen.findByRole("button", { name: "Show sidebar" }));
      await openSettingsFromSidebar(user);
      await screen.findByRole("region", { name: "Settings" });
      await leaveSettings(user);
      await waitFor(() => expect(workspaceMain).not.toHaveAttribute("hidden"));
      expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
        "Draft under cover",
      );
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("preserves a split view across Home and nested Settings, and keeps keyboard Back from triggering an unintended send on a second Enter", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();

    render(
      <App
        folderlessThreadClient={folderlessApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    const createdPane = await screen.findByRole("region", {
      name: "Workspace pane: Exact created chat",
    });
    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    const activeComposer = await within(createdPane).findByRole("textbox", { name: "Message" });
    await user.type(activeComposer, "Do not send on second Enter");
    expect(activeComposer).toHaveValue("Do not send on second Enter");

    // Cover the split view with Home, then visit Settings over Home and step Back to Home.
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    expect(activeComposer.closest("[inert]")).not.toBeNull();

    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" });
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();

    // Activate Back with the keyboard: focus stays on Back (not moved into the composer),
    // so a second Enter sends nothing unintended.
    const backButton = screen.getByRole("button", { name: "Back" });
    await user.keyboard("{Tab}");
    backButton.focus();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull());
    expect(screen.getByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    expect(
      screen.getByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(activeComposer).not.toHaveFocus();

    const sendsBefore = vi.mocked(folderlessApi.execute).mock.calls.length;
    await user.keyboard("{Enter}");
    expect(vi.mocked(folderlessApi.execute).mock.calls.length).toBe(sendsBefore);
    expect(activeComposer).toHaveValue("Do not send on second Enter");
  });
});
