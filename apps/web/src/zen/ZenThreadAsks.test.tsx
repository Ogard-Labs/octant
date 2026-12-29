import { decodeFolderlessThreadView } from "@octant/contracts/folderless-threads";
import type { ZenSourceContext, ZenThreadCatalogEntry } from "@octant/contracts/zen";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chats,
  checkoutThreadId,
  codes,
  oldFolderlessThreadId,
  projectConversationCodes,
} from "../App.test-fixtures";
import { createFolderlessThreadReadCursorStore } from "../folderless/useFolderlessThreadController";
import type { PendingRequestRead } from "../pendingRequests/usePendingRequests";
import { ThreadActivityRevisionsProvider } from "../polling/ThreadActivityRevisions";
import { resolveZenLiveThreadCard, type ZenLiveThreadClients } from "./ZenLiveThreadCards";
import { ZenThreadElement } from "./ZenThreadElement";

const now = "2026-12-28T09:00:00.000Z";
const folderThreadId = "00000000-0000-4000-8000-000000000961";
const folderProjectId = "00000000-0000-4000-8000-000000000962";
const folderRootId = "00000000-0000-4000-8000-000000000963";
const providerInstanceId = "00000000-0000-4000-8000-000000000964";
const runId = "00000000-0000-4000-8000-000000000965";
const requestId = "00000000-0000-4000-8000-000000000966";

const THREAD_IDS: Record<ThreadRoute, string> = {
  chat: String(oldFolderlessThreadId),
  work: folderThreadId,
  code: String(checkoutThreadId),
};

/** The connections each mode's own view opens its thread over. */
function threadClients(mode: ThreadRoute): ZenLiveThreadClients {
  if (mode === "chat")
    return {
      folderlessThreadClient: chats(),
      folderlessThreadReadCursorStore: createFolderlessThreadReadCursorStore(),
    };
  if (mode === "code") return { checkoutThreadClient: codes() };
  const thread = {
    id: folderThreadId,
    projectId: folderProjectId,
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId,
    modelId: "model-a",
    bindingRevisionId: folderRootId,
    workingDirectory: "research/brief",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  return {
    folderThreadClient: { bootstrap: async () => ({ threads: [thread] }) } as never,
    folderTurnClient: {
      transcript: async () => ({ threadId: folderThreadId, turns: [] }),
    } as never,
    workRequestClient: { list: async () => ({ requests: [] }) } as never,
  };
}

/** A text thread whose turn waits for an answer, which is when its card says how its queue is. */
async function askingChats() {
  const client = chats();
  const view = await client.thread(oldFolderlessThreadId);
  const asking = decodeFolderlessThreadView({
    ...view,
    turns: [
      {
        id: requestId,
        threadId: oldFolderlessThreadId,
        sequence: 1,
        userMessageRef: { contentId: runId, digest: "a".repeat(64), byteLength: 12 },
        attachmentIds: [],
        attempts: [
          {
            id: folderRootId,
            turnId: requestId,
            threadId: oldFolderlessThreadId,
            providerInstanceId,
            providerSessionId: "00000000-0000-4000-8000-000000000969",
            modelId: "model-a",
            contextManifestId: "00000000-0000-4000-8000-000000000970",
            outcome: "waiting",
            pendingQuestion: {
              requestId: "question-1",
              prompt: "Which city first?",
              options: [{ label: "Bergen" }, { label: "Oslo" }],
            },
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
        contentId: runId,
        role: "user",
        body: "Plan a trip.",
        digest: "a".repeat(64),
        byteLength: 12,
      },
    ],
  });
  return { ...client, thread: async () => asking };
}

/** One live card on the desk, as the desk draws it, with what a window lends beside the thread's own. */
function LiveCard(props: {
  readonly mode: ThreadRoute;
  readonly own: ZenLiveThreadClients;
  readonly lent?: ZenLiveThreadClients;
  readonly onOpenThread?: () => void;
  readonly queueNotices?: number;
  readonly toolApprovals?: number;
}) {
  const sourceContext = {
    hostId: "local-host",
    mode: props.mode,
    projectId: props.mode === "work" ? folderProjectId : null,
    threadKind: props.mode,
    threadId: THREAD_IDS[props.mode],
  } as unknown as ZenSourceContext;
  const entry = {
    title: "Card thread",
    projectId: sourceContext.projectId,
    threadId: sourceContext.threadId,
  } as unknown as ZenThreadCatalogEntry;
  const live = resolveZenLiveThreadCard({
    sourceContext,
    entry,
    activity: { elementId: "00000000-0000-4000-8000-000000000951" as never, activity: "live" },
    clients: { ...props.own, ...props.lent },
  });
  return (
    <ThreadActivityRevisionsProvider
      value={{
        browserCaptures: 0,
        toolApprovals: props.toolApprovals ?? 0,
        threadFollowUps: 0,
        threadMessageQueue: props.queueNotices ?? 0,
      }}
    >
      <ZenThreadElement
        entry={entry}
        onOpenThread={props.onOpenThread}
        sourceContext={sourceContext}
        {...(live === undefined ? {} : { live })}
      />
    </ThreadActivityRevisionsProvider>
  );
}

function toolApproval(threadId: string) {
  return {
    approvalId: requestId,
    threadId,
    projectId: folderProjectId,
    extensionId: "00000000-0000-4000-8000-000000000967",
    packageId: "00000000-0000-4000-8000-000000000968",
    componentId: "files-server",
    serverName: "files",
    providerToolName: "plugin__files__read",
    mcpToolName: "read_file",
    inputJson: '{"path":"README.md"}',
    requestedAt: now,
    rememberable: true,
    answerCovers: "server",
  };
}

function extensions(threadId: string) {
  let waiting = [toolApproval("00000000-0000-4000-8000-000000000999"), toolApproval(threadId)];
  return {
    toolGrantsAvailable: true,
    snapshot: vi.fn(async () => ({ packages: [] })),
    listToolApprovals: vi.fn(async () => waiting),
    decideToolApproval: vi.fn(async () => {
      waiting = [];
      return true;
    }),
  };
}

/** The session of the agent Octant runs itself, with what it or its subagent asks. */
function session(approval: Record<string, unknown>) {
  const pending = {
    id: requestId,
    toolName: "bash",
    summary: "bash: bun run test",
    approvalClass: "shell-commands",
    status: "pending",
    askedAt: now,
    ...approval,
  };
  const view = {
    session: { id: requestId, mode: "code", status: "running" },
    questions: [],
    approvals: [pending],
  };
  return {
    session: vi.fn(async () => view),
    decideApproval: vi.fn(async () => ({ kind: "approval-decided", approval: pending })),
  };
}

/** The window's own list of what waits, holding what this worker asked its person. */
function windowList(requests: ReadonlyArray<unknown>): PendingRequestRead {
  return {
    status: "ready",
    requests: requests as ReadonlyArray<ThreadPendingRequest>,
    workflowQuestions: [],
    asks: [],
    lostOfferModes: new Set(),
    read: 1,
  };
}

const settled = () => act(() => vi.dynamicImportSettled());

describe("what a thread on the Zen desk waits with", () => {
  it.each(["chat", "work", "code"] as const)(
    "draws a tool that waits for an answer in a %s card, and sends the answer",
    async (mode) => {
      const extensionClient = extensions(THREAD_IDS[mode]);
      render(
        <LiveCard
          lent={{ extensionClient: extensionClient as never }}
          mode={mode}
          own={threadClients(mode)}
        />,
      );
      await settled();
      const card = await screen.findByRole("group", { name: "Extension tool approval" });
      expect(card).toHaveTextContent("read_file");
      await userEvent.click(within(card).getByRole("button", { name: "Deny" }));
      expect(extensionClient.decideToolApproval).toHaveBeenCalledExactlyOnceWith({
        approvalId: requestId,
        decision: "denied",
      });
      await waitFor(() => expect(card).not.toBeInTheDocument());
    },
  );

  it.each<[string, string, Partial<Record<keyof ZenLiveThreadClients, unknown>>, string]>([
    [
      "a site the browser wants to open",
      "Browser request from a terminal",
      {
        browserAutomationClient: {
          listApprovals: async () => [
            {
              approvalId: requestId,
              threadId: checkoutThreadId,
              mode: "code",
              origin: "https://example.com",
              requestedAt: now,
            },
          ],
          decideApproval: async () => true,
        },
      },
      "https://example.com",
    ],
    [
      "a routine the agent proposes",
      "Automation proposal",
      {
        automationClient: {
          listProposals: async () => [
            {
              proposalId: requestId,
              threadId: checkoutThreadId,
              mode: "code",
              projectId: folderProjectId,
              displayName: "Friday digest",
              taskPrompt: "Summarize this week's changes.",
              trigger: { kind: "weekly-local", weekdays: [5], localTime: "16:00", timeZone: "UTC" },
              missedRunPolicy: "skip",
              firstRunAt: "2027-01-01T16:00:00.000Z",
              requestedAt: now,
            },
          ],
        },
      },
      "Friday digest",
    ],
    [
      "a change to Project memory",
      "Project memory change",
      {
        memoryProposalClient: {
          listMemoryProposals: async () => [
            {
              proposalId: requestId,
              projectId: folderProjectId,
              mode: "code",
              threadId: checkoutThreadId,
              change: {
                kind: "create",
                memoryKind: "decision",
                content: "Releases ship from main only.",
              },
              expectedVersion: 0,
              requestedAt: now,
            },
          ],
        },
      },
      "Releases ship from main only.",
    ],
    [
      "a picture the agent offers to make",
      "Image generation request",
      {
        imageGenerationProfiles: [
          {
            instanceId: providerInstanceId,
            displayName: "OpenAI Image",
            driverKind: "openai-image",
            modelAllowlist: ["gpt-image-2"],
            defaultModel: "gpt-image-2",
          },
        ],
        serviceOfferClient: {
          offers: async () => ({
            offers: [
              {
                offerId: requestId,
                kind: "generate",
                threadKind: "thread.checkout",
                scopeId: checkoutThreadId,
                prompt: "A lighthouse at dusk",
                variantCount: 1,
                revision: false,
                suggested: { profileInstanceId: providerInstanceId, modelId: "gpt-image-2" },
                requestedAt: now,
              },
            ],
          }),
        },
      },
      "A lighthouse at dusk",
    ],
    [
      "the agent's own command",
      "Approval requested",
      { nativeHarnessClient: session({}) },
      "bun run test",
    ],
    [
      "a subagent's command",
      "Approval requested",
      {
        nativeHarnessClient: session({
          source: { runId, providerInstanceId, providerName: "Worker", modelId: "large" },
        }),
        agentRunClient: {
          parentSummary: async () => ({
            parentThreadId: checkoutThreadId,
            entries: [
              {
                runId,
                role: "research",
                task: "Inspect parser",
                lifecycleStatus: "running",
                executionKind: "octant-managed",
                usageQuality: "unavailable",
                resultAcknowledgement: { required: false, acknowledged: false },
                version: 1,
                updatedAt: now,
              },
            ],
          }),
        },
      },
      "Inspect parser",
    ],
  ])("draws %s", async (_what, name, lent, words) => {
    render(
      <LiveCard lent={lent as ZenLiveThreadClients} mode="code" own={threadClients("code")} />,
    );
    await settled();
    expect(await screen.findByRole("group", { name })).toHaveTextContent(words);
  });

  it("stands the line for a request without room after its card, and opens the thread", async () => {
    const onOpenThread = vi.fn();
    render(
      <LiveCard
        lent={{ extensionClient: extensions(THREAD_IDS.code) as never }}
        mode="code"
        onOpenThread={onOpenThread}
        own={threadClients("code")}
      />,
    );
    await settled();
    const card = await screen.findByRole("group", { name: "Extension tool approval" });
    const line = await screen.findByRole("button", { name: /read_file.*Open thread$/ });
    expect(card.compareDocumentPosition(line)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await userEvent.click(line);
    expect(onOpenThread).toHaveBeenCalledTimes(1);
  });

  it("draws what a coordinator's worker asked from the list the window has read", async () => {
    const worker = await projectConversationCodes();
    const view = await worker.thread(checkoutThreadId);
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state",
      state: "running",
    }));
    const checkoutThreadClient = {
      ...worker,
      executeOperation: executeOperation as never,
      putEvidence: (async () => ({ contentId: "evidence-1" })) as never,
    };
    const list = vi.fn();
    render(
      <LiveCard
        lent={{
          windowRequests: {
            answerClients: {
              checkoutThreadClient,
              pendingRequestClient: { list },
            } as never,
            shared: {
              read: windowList([
                {
                  mode: "code",
                  kind: "question",
                  projectId: folderProjectId,
                  threadId: checkoutThreadId,
                  threadTitle: "Tidy the address book",
                  text: "Drop the staging table?",
                  options: [{ label: "Drop it" }, { label: "Keep it" }],
                  requestedAt: now,
                  answer: {
                    threadId: checkoutThreadId,
                    checkoutId: view.checkout.id,
                    requestId,
                  },
                },
              ]),
              refresh: vi.fn(),
            },
            textRevision: 0,
          },
        }}
        mode="code"
        own={{ checkoutThreadClient }}
      />,
    );
    await settled();
    expect(await screen.findByText("Drop the staging table?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /Keep it/ }));
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() =>
      expect(executeOperation).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: "answer-provider-input", requestId }),
      ),
    );
    expect(list).not.toHaveBeenCalled();
  });
});

describe("reading what a card on the Zen desk waits with", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each(["chat", "work", "code"] as const)(
    "reads it again in a %s card when something changes, and otherwise twice a minute",
    async (mode) => {
      const fetched = vi.fn<(url: string) => Response>(() => Response.json({}, { status: 404 }));
      vi.stubGlobal("fetch", async (url: string | URL) => fetched(String(url)));
      const lists = {
        tools: vi.fn(async () => []),
        browser: vi.fn(async () => []),
        pictures: vi.fn(async () => ({ captures: [] })),
        routines: vi.fn(async () => []),
        memory: vi.fn(async () => []),
        offers: vi.fn(async () => ({ offers: [] })),
        agent: vi.fn(async () => null),
      };
      const own = {
        ...threadClients(mode),
        extensionClient: { listToolApprovals: lists.tools },
        browserAutomationClient: { listApprovals: lists.browser, listCaptures: lists.pictures },
        automationClient: { listProposals: lists.routines },
        memoryProposalClient: { listMemoryProposals: lists.memory },
        serviceOfferClient: { offers: lists.offers },
        nativeHarnessClient: { session: lists.agent },
      } as unknown as ZenLiveThreadClients;
      const windowRead = (textRevision = 0, read = windowList([])) =>
        ({
          windowRequests: { answerClients: {}, shared: { read }, textRevision },
        }) as unknown as ZenLiveThreadClients;
      const { pictures, ...asked } = lists;
      const times = () => Object.values(asked).map((list) => list.mock.calls.length);
      const list = windowList([]);
      const first = windowRead(0, list);
      const { rerender } = render(<LiveCard lent={first} mode={mode} own={own} />);
      await settled();
      await waitFor(() => expect(times()).toEqual([1, 1, 1, 1, 1, 1]));

      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(times()).toEqual([1, 1, 1, 1, 1, 1]);
      rerender(<LiveCard lent={first} mode={mode} own={own} toolApprovals={1} />);
      await waitFor(() => expect(times()).toEqual([2, 2, 2, 2, 2, 2]));
      rerender(<LiveCard lent={windowRead()} mode={mode} own={own} toolApprovals={1} />);
      await waitFor(() => expect(times()).toEqual([3, 3, 3, 3, 3, 3]));

      const before = times();
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(times().map((read, kind) => read - (before[kind] ?? 0))).toEqual([4, 4, 4, 4, 4, 4]);
      expect(pictures).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["chat", 2],
    ["work", 1],
    ["code", 1],
  ] as const)(
    "reads what the agent asks in a %s card %i times when a text thread's notice comes",
    async (mode, reads) => {
      const agent = vi.fn(async () => null);
      const nativeHarnessClient = { session: agent };
      const read = windowList([]);
      const lent = (textRevision: number) =>
        ({
          nativeHarnessClient,
          windowRequests: { answerClients: {}, shared: { read }, textRevision },
        }) as unknown as ZenLiveThreadClients;
      const own = threadClients(mode);
      const { rerender } = render(<LiveCard lent={lent(0)} mode={mode} own={own} />);
      await settled();
      await waitFor(() => expect(agent).toHaveBeenCalledTimes(1));
      rerender(<LiveCard lent={lent(1)} mode={mode} own={own} />);
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(agent).toHaveBeenCalledTimes(reads);
    },
  );

  it("brings a request back after one reading of it failed", async () => {
    const extensionClient = extensions(THREAD_IDS.code);
    const lent = { extensionClient: extensionClient as never };
    const own = threadClients("code");
    const { rerender } = render(<LiveCard lent={lent} mode="code" own={own} />);
    await settled();
    const name = "Extension tool approval";
    expect(await screen.findByRole("group", { name })).toBeInTheDocument();
    extensionClient.listToolApprovals.mockRejectedValueOnce(new Error("The host was busy."));
    rerender(<LiveCard lent={lent} mode="code" own={own} toolApprovals={1} />);
    await waitFor(() => expect(screen.queryByRole("group", { name })).not.toBeInTheDocument());
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(await screen.findByRole("group", { name })).toBeInTheDocument();
  });

  it("gives a text card its thread's queue, and reads it again on a notice", async () => {
    const asked = vi.fn<(path: string, key: string | null) => void>();
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      const path = String(url);
      asked(path, new Headers(init?.headers).get("x-octant-window-capability"));
      return path.includes("/api/thread-message-queue?")
        ? Response.json({
            status: "ready",
            snapshot: {
              scope: { mode: "chat", threadId: oldFolderlessThreadId },
              version: 0,
              paused: false,
              items: [],
            },
          })
        : Response.json({}, { status: 404 });
    });
    const queueReads = () =>
      asked.mock.calls.filter(([path]) => path.includes("/api/thread-message-queue?"));
    const own = {
      ...threadClients("chat"),
      folderlessThreadClient: await askingChats(),
      serverUrl: "http://127.0.0.1:4310",
      windowCapability: "this-window",
    };
    const { rerender } = render(<LiveCard mode="chat" own={own} />);
    await settled();
    expect(await screen.findByText("Which city first?")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/queue is unavailable/)).not.toBeInTheDocument());
    expect(queueReads()).toEqual([
      [
        `http://127.0.0.1:4310/api/thread-message-queue?mode=chat&threadId=${oldFolderlessThreadId}`,
        "this-window",
      ],
    ]);

    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(queueReads()).toHaveLength(1);
    rerender(<LiveCard mode="chat" own={own} queueNotices={1} />);
    await waitFor(() => expect(queueReads()).toHaveLength(2));
  });
});
