import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { NavigatorAssistantClient } from "@octant/client-runtime/navigator-assistant-client";
import {
  LOCAL_HOST_ID,
  decodeAgentRunId,
  decodeExtensionPackageId,
  decodeProjectMemoryProposal,
  decodeThreadWithFolderGrant,
  decodeUtcTimestamp,
  type NavigatorAssistantSnapshot,
  type NavigatorBriefingDecision,
  type NavigatorResolveOpenInput,
  type NavigatorResolveOpenResult,
  type NavigatorSavedFollowingState,
  type NavigatorSavedTarget,
} from "@octant/contracts";
import { decodeFolderlessThreadView } from "@octant/contracts/folderless-threads";
import { navigatorSavedSelectionId } from "@octant/domain";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  chats,
  checkoutShellBootstrap,
  checkoutThreadId,
  client,
  codes,
  folderProjectId,
  folderProjects,
  folderThreadId,
  oldFolderlessThreadId,
  projectBootstrap,
  projectId,
  projectWindowCapability,
  projects,
  providers,
  settingsPastFirstRun,
  windowId,
} from "./App.test-fixtures";

const TS = decodeUtcTimestamp("2026-12-29T10:00:00.000Z");
const CODE_APPROVAL_ID = "aa000000-0000-4000-8000-000000000001";
const CODE_PROPOSAL_ID = "aa000000-0000-4000-8000-000000000002";
const WORK_REQ_1 = "bb000000-0000-4000-8000-000000000001";
const WORK_REQ_2 = "bb000000-0000-4000-8000-000000000002";
const CHILD_RUN_ID = decodeAgentRunId("30000000-0000-4000-8000-000000000077");
const CHILD_QUESTION_1 = "cc000000-0000-4000-8000-000000000001";
const CHILD_QUESTION_2 = "cc000000-0000-4000-8000-000000000002";
const PROVIDER_ID = "90000000-0000-4000-8000-000000000001";
const DOCK_WAIT = { timeout: 5_000 };

function makeNavigatorClient(input: {
  readonly target: NavigatorSavedTarget;
  readonly decision?: NavigatorBriefingDecision;
  readonly decisions?: ReadonlyArray<NavigatorBriefingDecision>;
  readonly entryTitle: string;
}) {
  const decisions = input.decisions ?? (input.decision === undefined ? [] : [input.decision]);
  const primaryDecision = decisions[0]!;
  const selectionId = navigatorSavedSelectionId(input.target);
  const state: NavigatorSavedFollowingState = {
    kind: "navigator-saved-following-state",
    entries: [
      {
        access: "accessible",
        selectionId,
        target: input.target,
        savedAt: TS,
        role: "thread",
        hostId: LOCAL_HOST_ID,
        hostName: "This Mac",
        projectId: input.target.projectId,
        ...(primaryDecision.origin.projectName === undefined
          ? {}
          : { projectName: primaryDecision.origin.projectName }),
        title: input.entryTitle,
        state: "needs-you",
        pendingDecisionCount: decisions.length,
        openTarget: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: primaryDecision.origin.mode,
          threadId: primaryDecision.origin.threadId,
          projectId: primaryDecision.origin.projectId,
        },
        updatedAt: TS,
      },
    ],
    uniqueDecisionCount: decisions.length,
    briefing: {
      generatedAt: TS,
      decisions,
      blockers: [],
      updates: [],
      unavailableCount: 0,
      staleCount: 0,
    },
  };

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

  const resolveSavedFollowingOpen = vi.fn(
    async (req: NavigatorResolveOpenInput): Promise<NavigatorResolveOpenResult> => ({
      kind: "navigator-saved-open-authorized",
      openTarget: req.target,
    }),
  );

  const navigatorClient: NavigatorAssistantClient = {
    snapshot: vi.fn(async () => snapshot),
    execute: vi.fn(async () => ({ kind: "conversation-opened" as const, snapshot })),
    listProposals: vi.fn(async () => []),
    decideProposal: vi.fn(async () => ({ kind: "navigator-proposal-gone" as const })),
    takeOpens: vi.fn(async () => []),
    listFollowed: vi.fn(async () => []),
    clearFollowed: vi.fn(async () => []),
    readSavedFollowing: vi.fn(async () => state),
    listSavedFollowingCandidates: vi.fn(async () => []),
    saveFollowing: vi.fn(async () => state),
    removeSavedFollowing: vi.fn(async () => state),
    clearSavedFollowing: vi.fn(async () => state),
    requestFollowingBriefing: vi.fn(async () => state),
    dismissFollowingBriefing: vi.fn(async () => state),
    resolveSavedFollowingOpen,
  };

  return { navigatorClient, resolveSavedFollowingOpen };
}

async function openNavigatorAndClickOriginalRequest(
  user: ReturnType<typeof userEvent.setup>,
  index = 0,
) {
  await user.click(await screen.findByRole("button", { name: "Account menu, Set your name" }));
  await user.click(await screen.findByRole("menuitem", { name: "Navigator" }));
  const navigator = await screen.findByRole("region", { name: "Navigator" });
  const buttons = await within(navigator).findAllByRole("button", {
    name: "Open original request",
  });
  await user.click(buttons[index]!);
}

beforeAll(async () => {
  await Promise.all([
    import("./checkout/CheckoutWorkspace"),
    import("./folder/FolderWorkspace"),
    import("./folderless/FolderlessWorkspace"),
    import("./navigator/NavigatorPanel"),
    import("./shell/RightUtilityDock"),
    import("./dockModules/AgentsModule"),
    import("./agents/ChildRunRequests"),
    import("./transcript/ProviderQuestionCard"),
  ]);
}, 30_000);

function availableCodeProjects() {
  const base = projectBootstrap();
  return projects({
    ...base,
    availability: [
      {
        projectId,
        status: "available",
        observedAt: TS,
      },
    ],
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("App openSaved forwards requestId from Navigator Open original request", () => {
  it("focuses the exact requested Code pending card by requestId instead of defaulting to the first card", async () => {
    const user = userEvent.setup();
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId,
      threadId: checkoutThreadId,
    };
    const selectionId = navigatorSavedSelectionId(target);
    const { navigatorClient, resolveSavedFollowingOpen } = makeNavigatorClient({
      target,
      entryTitle: "Controller foundation",
      decision: {
        decisionId: `ask:code:${String(checkoutThreadId)}:${CODE_PROPOSAL_ID}`,
        kind: "ask",
        prompt: "Save release rule to Project memory?",
        requestedAt: TS,
        origin: {
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          mode: "code",
          projectId,
          projectName: "Octant",
          threadId: checkoutThreadId,
          threadTitle: "Controller foundation",
          requestId: CODE_PROPOSAL_ID,
        },
        sourceSelectionIds: [selectionId],
      },
    });

    const projectClient = {
      ...availableCodeProjects(),
      listMemoryProposals: vi.fn(async () => [
        decodeProjectMemoryProposal({
          proposalId: CODE_PROPOSAL_ID,
          projectId: String(projectId),
          mode: "code",
          threadId: String(checkoutThreadId),
          change: {
            kind: "create",
            memoryKind: "decision",
            content: "Releases ship from main only.",
          },
          expectedVersion: 0,
          requestedAt: TS,
        }),
      ]),
    };

    const extensionClient = {
      snapshot: vi.fn(async () => ({
        packages: [],
        skills: [],
      })),
      listToolApprovals: vi.fn(async () => [
        {
          approvalId: CODE_APPROVAL_ID,
          packageId: decodeExtensionPackageId("a0000000-0000-4000-8000-0000000006b3"),
          extensionId: "a0000000-0000-4000-8000-0000000006b2",
          componentId: "deploy-server",
          serverName: "test-server",
          providerToolName: "plugin__test__deploy_preview",
          mcpToolName: "deploy_preview",
          inputJson: "{}",
          threadId: String(checkoutThreadId),
          projectId: String(projectId),
          requestedAt: TS,
          rememberable: false,
          answerCovers: "call",
        },
      ]),
      decideToolApproval: vi.fn(async () => undefined),
      toolGrantsAvailable: false,
    } as unknown as ExtensionClient;

    render(
      <App
        checkoutThreadClient={codes()}
        extensionClient={extensionClient}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorClient}
        projectClient={projectClient}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...checkoutShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    // Initially card 1 of 2 (Extension tool approval) is visible, NOT the memory proposal.
    expect(
      await within(pane).findByRole("group", { name: "Extension tool approval" }, DOCK_WAIT),
    ).toBeVisible();
    expect(within(pane).queryByRole("group", { name: "Project memory change" })).toBeNull();

    await openNavigatorAndClickOriginalRequest(user);

    expect(resolveSavedFollowingOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          mode: "code",
          threadId: checkoutThreadId,
          requestId: CODE_PROPOSAL_ID,
        }),
      }),
    );

    // Card 2 of 2 (the exact requested memory proposal) is now selected and focused!
    const memoryCard = await within(pane).findByRole("group", { name: "Project memory change" });
    expect(memoryCard).toBeVisible();
    expect(memoryCard).toHaveTextContent("2 of 2 waiting on you");
    expect(memoryCard).toHaveTextContent("Releases ship from main only.");
    expect(within(pane).queryByRole("group", { name: "Extension tool approval" })).toBeNull();
  });

  it("opens the Chat thread and selects the exact requested Chat question by requestId", async () => {
    const user = userEvent.setup();
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "chat",
      projectId: null,
      threadId: oldFolderlessThreadId,
    };
    const selectionId = navigatorSavedSelectionId(target);
    const { navigatorClient, resolveSavedFollowingOpen } = makeNavigatorClient({
      target,
      entryTitle: "Older chat",
      decision: {
        decisionId: `question:chat:${String(oldFolderlessThreadId)}:chat-q-2`,
        kind: "question",
        prompt: "Pick the Chat rollout region",
        requestedAt: TS,
        origin: {
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          mode: "chat",
          projectId: null,
          threadId: oldFolderlessThreadId,
          threadTitle: "Older chat",
          requestId: "chat-q-2",
        },
        sourceSelectionIds: [selectionId],
      },
    });

    const baseChats = chats();
    const now = "2026-07-20T08:00:00.000Z";
    const chatClient = {
      ...baseChats,
      thread: vi.fn(async (threadId) => {
        const baseView = await baseChats.thread(threadId);
        return decodeFolderlessThreadView({
          ...baseView,
          turns: [
            {
              id: "10000000-0000-4000-8000-000000000101",
              threadId: String(oldFolderlessThreadId),
              submissionId: "10000000-0000-4000-8000-000000000111",
              sequence: 1,
              userMessageRef: {
                contentId: "10000000-0000-4000-8000-000000000121",
                digest: "a".repeat(64),
                byteLength: 5,
              },
              attachmentIds: [],
              attempts: [
                {
                  id: "10000000-0000-4000-8000-000000000131",
                  turnId: "10000000-0000-4000-8000-000000000101",
                  threadId: String(oldFolderlessThreadId),
                  providerInstanceId: "10000000-0000-4000-8000-000000000001",
                  providerSessionId: "10000000-0000-4000-8000-000000000141",
                  modelId: "model-a",
                  contextManifestId: "10000000-0000-4000-8000-000000000151",
                  outcome: "waiting",
                  responseRefs: [],
                  citationIds: [],
                  createdAt: now,
                  updatedAt: now,
                  pendingQuestion: {
                    requestId: "chat-q-1",
                    prompt: "Pick the Chat tone",
                    options: [{ label: "Concise" }, { label: "Detailed" }],
                  },
                },
              ],
              createdAt: now,
            },
            {
              id: "10000000-0000-4000-8000-000000000201",
              threadId: String(oldFolderlessThreadId),
              submissionId: "10000000-0000-4000-8000-000000000211",
              sequence: 2,
              userMessageRef: {
                contentId: "10000000-0000-4000-8000-000000000221",
                digest: "b".repeat(64),
                byteLength: 5,
              },
              attachmentIds: [],
              attempts: [
                {
                  id: "10000000-0000-4000-8000-000000000231",
                  turnId: "10000000-0000-4000-8000-000000000201",
                  threadId: String(oldFolderlessThreadId),
                  providerInstanceId: "10000000-0000-4000-8000-000000000001",
                  providerSessionId: "10000000-0000-4000-8000-000000000241",
                  modelId: "model-a",
                  contextManifestId: "10000000-0000-4000-8000-000000000251",
                  outcome: "waiting",
                  responseRefs: [],
                  citationIds: [],
                  createdAt: now,
                  updatedAt: now,
                  pendingQuestion: {
                    requestId: "chat-q-2",
                    prompt: "Pick the Chat rollout region",
                    options: [{ label: "EU" }, { label: "US" }],
                  },
                },
              ],
              createdAt: now,
            },
          ],
          contents: [
            {
              contentId: "10000000-0000-4000-8000-000000000121",
              role: "user",
              body: "First prompt",
              byteLength: 12,
              digest: "a".repeat(64),
            },
            {
              contentId: "10000000-0000-4000-8000-000000000221",
              role: "user",
              body: "Second prompt",
              byteLength: 13,
              digest: "b".repeat(64),
            },
          ],
        });
      }),
    };

    render(
      <App
        checkoutThreadClient={codes()}
        folderlessThreadClient={chatClient}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorClient}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...checkoutShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    await openNavigatorAndClickOriginalRequest(user);

    expect(resolveSavedFollowingOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          mode: "chat",
          threadId: oldFolderlessThreadId,
          requestId: "chat-q-2",
        }),
      }),
    );

    const chatPane = await screen.findByRole("region", { name: "Workspace pane: Older chat" });
    await waitFor(() => {
      expect(within(chatPane).getByText("Pick the Chat rollout region")).toBeVisible();
    });
    expect(within(chatPane).getByText("2 of 2 waiting on you")).toBeInTheDocument();
    expect(within(chatPane).queryByText("Pick the Chat tone")).not.toBeVisible();
  });

  it("opens the Work thread and selects the exact requested Work approval by requestId", async () => {
    const user = userEvent.setup();
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "work",
      projectId: folderProjectId,
      threadId: folderThreadId,
    };
    const selectionId = navigatorSavedSelectionId(target);
    const { navigatorClient, resolveSavedFollowingOpen } = makeNavigatorClient({
      target,
      entryTitle: "Quarterly brief",
      decision: {
        decisionId: `approval:work:${String(folderThreadId)}:${WORK_REQ_2}`,
        kind: "approval",
        prompt: "Publish final.md.",
        requestedAt: TS,
        origin: {
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          mode: "work",
          projectId: folderProjectId,
          projectName: "Strategy Docs",
          threadId: folderThreadId,
          threadTitle: "Quarterly brief",
          requestId: WORK_REQ_2,
        },
        sourceSelectionIds: [selectionId],
      },
    });

    const folderThread = decodeThreadWithFolderGrant({
      id: folderThreadId,
      projectId: folderProjectId,
      title: "Quarterly brief",
      lifecycle: "active",
      providerInstanceId: PROVIDER_ID,
      modelId: "gpt-5",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
      version: 1,
      createdAt: "2026-07-26T09:30:00.000Z",
      updatedAt: "2026-07-26T09:30:00.000Z",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(
          typeof input === "string" ? input : input.toString(),
          "http://127.0.0.1:13773",
        );
        if (url.pathname === "/api/work/requests") {
          return Response.json({
            requests: [
              {
                requestId: WORK_REQ_1,
                projectId: String(folderProjectId),
                threadId: String(folderThreadId),
                providerInstanceId: PROVIDER_ID,
                providerSessionId: "55555555-5555-4555-8555-555555555555",
                providerRequestId: "provider-w1",
                status: "pending",
                requestedAt: "2026-12-07T10:00:00.000Z",
                detail: {
                  kind: "approval",
                  action: "write-file",
                  description: "Save draft.md.",
                },
                version: 1,
              },
              {
                requestId: WORK_REQ_2,
                projectId: String(folderProjectId),
                threadId: String(folderThreadId),
                providerInstanceId: PROVIDER_ID,
                providerSessionId: "55555555-5555-4555-8555-555555555555",
                providerRequestId: "provider-w2",
                status: "pending",
                requestedAt: "2026-12-07T10:01:00.000Z",
                detail: {
                  kind: "approval",
                  action: "write-file",
                  description: "Publish final.md.",
                },
                version: 1,
              },
            ],
          });
        }
        return Response.json({ requests: [], truncated: false });
      }),
    );

    const codeBootstrap = projectBootstrap();
    const workBootstrap = await folderProjects().bootstrap();
    const combinedProjects = projects({
      active: [...codeBootstrap.active, ...workBootstrap.active],
      archived: [],
      availability: [...codeBootstrap.availability, ...workBootstrap.availability],
      memory: [],
    });

    const folderNav = async () => ({ threads: [folderThread], runtime: [] });
    render(
      <App
        checkoutThreadClient={codes()}
        folderThreadClient={
          {
            bootstrap: vi.fn(folderNav),
            navigation: vi.fn(folderNav),
            read: vi.fn(async () => ({ thread: folderThread, runtime: undefined })),
          } as never
        }
        folderTurnClient={
          {
            readTranscript: vi.fn(async () => ({ turns: [], hasMore: false })),
            subscribe: vi.fn(async function* () {}),
          } as never
        }
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorClient}
        projectClient={combinedProjects}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({ ...checkoutShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    await openNavigatorAndClickOriginalRequest(user);

    expect(resolveSavedFollowingOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          mode: "work",
          threadId: folderThreadId,
          requestId: WORK_REQ_2,
        }),
      }),
    );

    const workPane = await screen.findByRole("region", { name: "Workspace pane: Quarterly brief" });
    await waitFor(() => {
      expect(within(workPane).getByText(/Publish final\.md\./)).toBeVisible();
    });
    expect(within(workPane).getByText("2 of 2 waiting on you")).toBeInTheDocument();
    expect(within(workPane).queryByText(/Save draft\.md\./)).not.toBeVisible();
  });

  it("opens the Agents dock on childRunId while also forwarding requestId on subagent decisions", async () => {
    const user = userEvent.setup();
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId,
      threadId: checkoutThreadId,
    };
    const selectionId = navigatorSavedSelectionId(target);
    const { navigatorClient, resolveSavedFollowingOpen } = makeNavigatorClient({
      target,
      entryTitle: "Controller foundation",
      decision: {
        decisionId: `child-approval:code:${String(checkoutThreadId)}:${String(CHILD_RUN_ID)}:Approve subagent write`,
        kind: "approval",
        prompt: "Approve subagent write",
        requestedAt: TS,
        origin: {
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          mode: "code",
          projectId,
          projectName: "Octant",
          threadId: checkoutThreadId,
          threadTitle: "Controller foundation",
          requestId: CODE_PROPOSAL_ID,
          childRunId: CHILD_RUN_ID,
        },
        sourceSelectionIds: [selectionId],
      },
    });

    const agentRunClient = {
      parentSummary: vi.fn(async (parentThreadId) => ({
        parentThreadId,
        entries: [
          {
            runId: CHILD_RUN_ID,
            task: "Inspect parser",
            lifecycleStatus: "running",
            parentThreadId,
            requestId: String(CHILD_RUN_ID),
            role: "review",
            executionKind: "octant-managed",
            usageQuality: "unavailable",
            resultAcknowledgement: { required: false, acknowledged: false },
            version: 1,
            updatedAt: TS,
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
    } as unknown as AgentRunClient;

    const projectClient = {
      ...availableCodeProjects(),
      listMemoryProposals: vi.fn(async () => [
        decodeProjectMemoryProposal({
          proposalId: CODE_PROPOSAL_ID,
          projectId: String(projectId),
          mode: "code",
          threadId: String(checkoutThreadId),
          change: {
            kind: "create",
            memoryKind: "decision",
            content: "Subagent memory note.",
          },
          expectedVersion: 0,
          requestedAt: TS,
        }),
      ]),
    };

    const extensionClient = {
      snapshot: vi.fn(async () => ({ packages: [], skills: [] })),
      listToolApprovals: vi.fn(async () => [
        {
          approvalId: CODE_APPROVAL_ID,
          packageId: decodeExtensionPackageId("a0000000-0000-4000-8000-0000000006b3"),
          extensionId: "a0000000-0000-4000-8000-0000000006b2",
          componentId: "deploy-server",
          serverName: "test-server",
          providerToolName: "plugin__test__deploy_preview",
          mcpToolName: "deploy_preview",
          inputJson: "{}",
          threadId: String(checkoutThreadId),
          projectId: String(projectId),
          requestedAt: TS,
          rememberable: false,
          answerCovers: "call",
        },
      ]),
      decideToolApproval: vi.fn(async () => undefined),
      toolGrantsAvailable: false,
    } as unknown as ExtensionClient;

    render(
      <App
        agentRunClient={agentRunClient}
        checkoutThreadClient={codes()}
        extensionClient={extensionClient}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorClient}
        projectClient={projectClient}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...checkoutShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    expect(
      await within(pane).findByRole("group", { name: "Extension tool approval" }, DOCK_WAIT),
    ).toBeVisible();

    await openNavigatorAndClickOriginalRequest(user);

    expect(resolveSavedFollowingOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          mode: "code",
          threadId: checkoutThreadId,
          requestId: CODE_PROPOSAL_ID,
          childRunId: CHILD_RUN_ID,
        }),
      }),
    );

    const dock = await screen.findByRole("complementary", { name: "Side panel" }, DOCK_WAIT);
    expect(await within(dock).findByRole("region", { name: "Agent" }, DOCK_WAIT)).toBeVisible();
    await waitFor(() => expect(agentRunClient.conversation).toHaveBeenCalledWith(CHILD_RUN_ID));

    const memoryCard = await within(pane).findByRole("group", { name: "Project memory change" });
    expect(memoryCard).toBeVisible();
    expect(memoryCard).toHaveTextContent("2 of 2 waiting on you");
  });

  it("re-selects and focuses request 2 when Open original request is used repeatedly after switching back to request 1", async () => {
    const user = userEvent.setup();
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId,
      threadId: checkoutThreadId,
    };
    const selectionId = navigatorSavedSelectionId(target);
    const { navigatorClient } = makeNavigatorClient({
      target,
      entryTitle: "Controller foundation",
      decisions: [
        {
          decisionId: `ask:code:${String(checkoutThreadId)}:${CODE_APPROVAL_ID}`,
          kind: "ask",
          prompt: "Approve deploy_preview call?",
          requestedAt: TS,
          origin: {
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            mode: "code",
            projectId,
            projectName: "Octant",
            threadId: checkoutThreadId,
            threadTitle: "Controller foundation",
            requestId: CODE_APPROVAL_ID,
          },
          sourceSelectionIds: [selectionId],
        },
        {
          decisionId: `ask:code:${String(checkoutThreadId)}:${CODE_PROPOSAL_ID}`,
          kind: "ask",
          prompt: "Save release rule to Project memory?",
          requestedAt: TS,
          origin: {
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            mode: "code",
            projectId,
            projectName: "Octant",
            threadId: checkoutThreadId,
            threadTitle: "Controller foundation",
            requestId: CODE_PROPOSAL_ID,
          },
          sourceSelectionIds: [selectionId],
        },
      ],
    });

    const projectClient = {
      ...availableCodeProjects(),
      listMemoryProposals: vi.fn(async () => [
        decodeProjectMemoryProposal({
          proposalId: CODE_PROPOSAL_ID,
          projectId: String(projectId),
          mode: "code",
          threadId: String(checkoutThreadId),
          change: {
            kind: "create",
            memoryKind: "decision",
            content: "Releases ship from main only.",
          },
          expectedVersion: 0,
          requestedAt: TS,
        }),
      ]),
    };

    const extensionClient = {
      snapshot: vi.fn(async () => ({ packages: [], skills: [] })),
      listToolApprovals: vi.fn(async () => [
        {
          approvalId: CODE_APPROVAL_ID,
          packageId: decodeExtensionPackageId("a0000000-0000-4000-8000-0000000006b3"),
          extensionId: "a0000000-0000-4000-8000-0000000006b2",
          componentId: "deploy-server",
          serverName: "test-server",
          providerToolName: "plugin__test__deploy_preview",
          mcpToolName: "deploy_preview",
          inputJson: "{}",
          threadId: String(checkoutThreadId),
          projectId: String(projectId),
          requestedAt: TS,
          rememberable: false,
          answerCovers: "call",
        },
      ]),
      decideToolApproval: vi.fn(async () => undefined),
      toolGrantsAvailable: false,
    } as unknown as ExtensionClient;

    render(
      <App
        checkoutThreadClient={codes()}
        extensionClient={extensionClient}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorClient}
        projectClient={projectClient}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...checkoutShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    expect(
      await within(pane).findByRole("group", { name: "Extension tool approval" }, DOCK_WAIT),
    ).toBeVisible();

    // 1. Open request 2 -> selected and focused.
    await openNavigatorAndClickOriginalRequest(user, 1);
    const memoryCardFirst = await within(pane).findByRole("group", {
      name: "Project memory change",
    });
    expect(memoryCardFirst).toBeVisible();
    expect(memoryCardFirst).toHaveTextContent("2 of 2 waiting on you");
    await waitFor(() => expect(memoryCardFirst.contains(document.activeElement)).toBe(true));

    // 2. Open request 1 -> switches back to request 1 and focuses it.
    await openNavigatorAndClickOriginalRequest(user, 0);
    const approvalCard = await within(pane).findByRole("group", {
      name: "Extension tool approval",
    });
    expect(approvalCard).toBeVisible();
    expect(approvalCard).toHaveTextContent("1 of 2 waiting on you");
    await waitFor(() => expect(approvalCard.contains(document.activeElement)).toBe(true));

    // 3. Reopen request 2 -> MUST select and focus request 2 again (not stay stuck on request 1).
    await openNavigatorAndClickOriginalRequest(user, 1);
    const memoryCardAgain = await within(pane).findByRole("group", {
      name: "Project memory change",
    });
    expect(memoryCardAgain).toBeVisible();
    expect(memoryCardAgain).toHaveTextContent("2 of 2 waiting on you");
    await waitFor(() => expect(memoryCardAgain.contains(document.activeElement)).toBe(true));
    expect(within(pane).queryByRole("group", { name: "Extension tool approval" })).toBeNull();
  });

  it("unambiguously selects and focuses the second pending question when two pending questions share the same childRunId", async () => {
    const user = userEvent.setup();
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId,
      threadId: checkoutThreadId,
    };
    const selectionId = navigatorSavedSelectionId(target);
    const { navigatorClient, resolveSavedFollowingOpen } = makeNavigatorClient({
      target,
      entryTitle: "Controller foundation",
      decisions: [
        {
          decisionId: `child-question:code:${String(checkoutThreadId)}:${String(CHILD_RUN_ID)}:${CHILD_QUESTION_1}`,
          kind: "question",
          prompt: "Choose parser strictness",
          requestedAt: TS,
          origin: {
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            mode: "code",
            projectId,
            projectName: "Octant",
            threadId: checkoutThreadId,
            threadTitle: "Controller foundation",
            requestId: CHILD_QUESTION_1,
            childRunId: CHILD_RUN_ID,
          },
          sourceSelectionIds: [selectionId],
        },
        {
          decisionId: `child-question:code:${String(checkoutThreadId)}:${String(CHILD_RUN_ID)}:${CHILD_QUESTION_2}`,
          kind: "question",
          prompt: "Choose output format",
          requestedAt: TS,
          origin: {
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            mode: "code",
            projectId,
            projectName: "Octant",
            threadId: checkoutThreadId,
            threadTitle: "Controller foundation",
            requestId: CHILD_QUESTION_2,
            childRunId: CHILD_RUN_ID,
          },
          sourceSelectionIds: [selectionId],
        },
      ],
    });

    const agentRunClient = {
      parentSummary: vi.fn(async (parentThreadId) => ({
        parentThreadId,
        entries: [
          {
            runId: CHILD_RUN_ID,
            task: "Inspect parser",
            lifecycleStatus: "running",
            parentThreadId,
            requestId: String(CHILD_RUN_ID),
            role: "review",
            executionKind: "octant-managed",
            usageQuality: "unavailable",
            resultAcknowledgement: { required: false, acknowledged: false },
            version: 1,
            updatedAt: TS,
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
    } as unknown as AgentRunClient;

    const childSource = {
      runId: CHILD_RUN_ID,
      providerInstanceId: PROVIDER_ID,
      providerName: "Worker",
      modelId: "gpt-5",
      targetFolder: "/checkout/child",
    };
    const childQuestions = [
      {
        id: CHILD_QUESTION_1,
        status: "pending",
        source: childSource,
        prompt: "Choose parser strictness",
        options: ["Strict", "Lenient"],
        askedAt: TS,
      },
      {
        id: CHILD_QUESTION_2,
        status: "pending",
        source: childSource,
        prompt: "Choose output format",
        options: ["JSON", "Markdown"],
        askedAt: TS,
      },
    ];
    const nativeHarnessClient = {
      session: vi.fn(async () => null),
      childRequests: vi.fn(async () => ({
        kind: "child-requests",
        approvals: [],
        questions: childQuestions,
      })),
      decideApproval: vi.fn(),
      answerQuestion: vi.fn(),
      command: vi.fn(),
      routing: vi.fn(async () => {
        throw new Error("Unused routing in fixture");
      }),
    } as unknown as NativeHarnessClient;

    render(
      <App
        agentRunClient={agentRunClient}
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        nativeHarnessClient={nativeHarnessClient}
        navigatorAssistantClient={navigatorClient}
        projectClient={availableCodeProjects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...checkoutShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });

    // Initially the first child question is shown (1 of 2), and the second is hidden.
    await waitFor(() => {
      expect(within(pane).getByText("Choose parser strictness")).toBeVisible();
    }, DOCK_WAIT);
    expect(within(pane).getByText("1 of 2 waiting on you")).toBeInTheDocument();
    expect(within(pane).queryByText("Choose output format")).not.toBeVisible();

    // Open Navigator and choose Open original request for the SECOND question on the SAME childRunId.
    await openNavigatorAndClickOriginalRequest(user, 1);

    expect(resolveSavedFollowingOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          mode: "code",
          threadId: checkoutThreadId,
          requestId: CHILD_QUESTION_2,
          childRunId: CHILD_RUN_ID,
        }),
      }),
    );

    await waitFor(() => {
      expect(within(pane).getByText("Choose output format")).toBeVisible();
    });
    expect(within(pane).getByText("2 of 2 waiting on you")).toBeInTheDocument();
    expect(within(pane).queryByText("Choose parser strictness")).not.toBeVisible();

    const secondQuestionCard = within(pane).getByText("Choose output format").closest("section");
    expect(secondQuestionCard).not.toBeNull();
    await waitFor(() => expect(secondQuestionCard?.contains(document.activeElement)).toBe(true));
  });
});
