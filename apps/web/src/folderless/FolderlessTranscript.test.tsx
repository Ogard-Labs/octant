import { ThreadSubagentsContext } from "../agents/threadSubagents";
import { QuestionnaireDraftsProvider } from "../transcript/questionnaireDrafts";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeProviderInstance, decodeUtcTimestamp } from "@octant/contracts";
import { decodeFolderlessThreadView } from "@octant/contracts/folderless-threads";
import { decodeThreadCheckpoint } from "@octant/contracts/thread-checkpoints";
import type { PickerGroup } from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import { SavedNotesContext } from "../todos/savedNotes";
import { savedNotesSource } from "../todos/savedNotes.test-support";
import { FolderlessPendingQuestions, FolderlessTranscript } from "./FolderlessTranscript";
import { HostProviderAccountsContext } from "../providers/hostProviderAccounts";
import { ReplyDetailContext } from "../transcript/replyDetail";
import { SideTaskProvider } from "../followUps/SideTaskCards";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import { buildFolderlessMarkdownExport } from "./folderlessMarkdownExport";

// The transcript tests the words in a fenced block. Starting the editor
// for its highlighting can outlive the block and query a missing OS theme.
vi.mock("../checkout/monacoRuntime", () => ({ colorizeCode: async () => undefined }));

const now = "2026-07-20T08:00:00.000Z";
const ids = {
  thread: "00000000-0000-4000-8000-000000000801",
  turn: "00000000-0000-4000-8000-000000000802",
  firstAttempt: "00000000-0000-4000-8000-000000000803",
  secondAttempt: "00000000-0000-4000-8000-000000000804",
  userContent: "00000000-0000-4000-8000-000000000805",
  responseContent: "00000000-0000-4000-8000-000000000806",
  responseContent2: "00000000-0000-4000-8000-000000000809",
  attachment: "00000000-0000-4000-8000-000000000807",
  citation: "00000000-0000-4000-8000-000000000808",
} as const;

function viewFixture(
  overrides: Record<string, unknown> & {
    readonly attemptOutcome?: string;
    readonly attemptUpdatedAt?: string;
  } = {},
) {
  const { attemptOutcome, attemptUpdatedAt, ...rest } = overrides;
  const completedAttemptOutcome = attemptOutcome ?? "completed";
  const completedAttemptUpdatedAt = attemptUpdatedAt ?? now;
  return decodeFolderlessThreadView({
    thread: {
      id: ids.thread,
      title: "Transcript",
      lifecycle: "active",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be calm.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
    lastSequence: 4,
    turns: [
      {
        id: ids.turn,
        threadId: ids.thread,
        sequence: 1,
        userMessageRef: reference(ids.userContent, "a"),
        attachmentIds: [ids.attachment],
        attempts: [
          {
            id: ids.firstAttempt,
            turnId: ids.turn,
            threadId: ids.thread,
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            providerSessionId: "20000000-0000-4000-8000-000000000001",
            modelId: "model-a",
            contextManifestId: "30000000-0000-4000-8000-000000000001",
            outcome: "interrupted",
            responseRefs: [],
            citationIds: [],
            createdAt: now,
            updatedAt: now,
          },
          {
            id: ids.secondAttempt,
            turnId: ids.turn,
            threadId: ids.thread,
            providerInstanceId: "10000000-0000-4000-8000-000000000002",
            providerSessionId: "20000000-0000-4000-8000-000000000002",
            modelId: "model-b",
            contextManifestId: "30000000-0000-4000-8000-000000000002",
            outcome: completedAttemptOutcome,
            responseRefs: [reference(ids.responseContent, "b")],
            citationIds: [ids.citation],
            createdAt: now,
            updatedAt: completedAttemptUpdatedAt,
          },
        ],
        createdAt: now,
      },
    ],
    contents: [
      body(ids.userContent, "user", "Please summarize this.", "a"),
      body(ids.responseContent, "assistant", "Here is the summary.", "b"),
    ],
    attachments: [
      {
        id: ids.attachment,
        threadId: ids.thread,
        turnId: ids.turn,
        displayName: "diagram.png",
        mediaType: "image/png",
        byteLength: 128,
        digest: "c".repeat(64),
        status: "finalized",
        createdAt: now,
      },
    ],
    citations: [
      {
        citationId: ids.citation,
        threadId: ids.thread,
        turnId: ids.turn,
        attemptId: ids.secondAttempt,
        sourceTitle: "Octant guide",
        sourceUrl: "https://example.test/guide",
        backend: "searxng",
        retrievedAt: now,
      },
    ],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
    ...rest,
  });
}

function reference(contentId: string, digest: string) {
  return { contentId, digest: digest.repeat(64), byteLength: 12 };
}

function body(contentId: string, role: "user" | "assistant", text: string, digest = "d") {
  return {
    contentId,
    role,
    body: text,
    digest: digest.repeat(64),
    byteLength: text.length,
  };
}

function longView(count: number) {
  const turns = Array.from({ length: count }, (_, index) => {
    const n = String(index + 1).padStart(12, "0");
    return {
      id: `00000000-0000-4000-8000-${n}`,
      threadId: ids.thread,
      sequence: index + 1,
      userMessageRef: {
        contentId: `10000000-0000-4000-8000-${n}`,
        digest: "a".repeat(64),
        byteLength: 12,
      },
      attachmentIds: [],
      attempts: [
        {
          id: `30000000-0000-4000-8000-${n}`,
          turnId: `00000000-0000-4000-8000-${n}`,
          threadId: ids.thread,
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          providerSessionId: "20000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          contextManifestId: "30000000-0000-4000-8000-000000000001",
          outcome: "completed" as const,
          responseRefs: [
            { contentId: `20000000-0000-4000-8000-${n}`, digest: "b".repeat(64), byteLength: 12 },
          ],
          citationIds: [],
          createdAt: now,
          updatedAt: now,
        },
      ],
      createdAt: now,
    };
  });
  const contents = turns.flatMap((turn, index) => [
    body(String(turn.userMessageRef.contentId), "user", `User turn ${String(index)}`, "a"),
    body(
      String(turn.attempts[0]!.responseRefs[0]!.contentId),
      "assistant",
      `Assistant turn ${String(index)}`,
      "b",
    ),
  ]);
  return decodeFolderlessThreadView({
    ...viewFixture(),
    lastSequence: count,
    turns,
    contents,
    attachments: [],
    citations: [],
  });
}

describe("FolderlessTranscript", () => {
  it("masks a sent prompt and a joined reply only on screen, then restores the same turn", async () => {
    const key = `ghp_${"Ab09".repeat(6)}`;
    const prompt = `🚀 Ask Demo Person at ada@example.test about ${key}`;
    const reply = [
      "See [the report](https://private.example.test/log) for `192.0.2.5`.",
      "Contact ops@bu**ild**er.",
      "",
      "```diff",
      "--- a/.env",
      "+++ b/.env",
      "-APP_TOKEN=previous",
      `+APP_TOKEN=${key}`,
      " VERSION=1.2.3",
      "```",
    ].join("\n");
    // A credential crosses two stored response references.
    const split = reply.indexOf(key) + 10;
    const base = viewFixture();
    const view = viewFixture({
      turns: base.turns.map((turn) => ({
        ...turn,
        attempts: turn.attempts.map((attempt) =>
          attempt.outcome !== "completed"
            ? attempt
            : {
                ...attempt,
                responseRefs: [
                  reference(ids.responseContent, "b"),
                  reference(ids.responseContent2, "c"),
                ],
              },
        ),
      })),
      contents: [
        body(ids.userContent, "user", prompt, "a"),
        body(ids.responseContent, "assistant", reply.slice(0, split), "b"),
        body(ids.responseContent2, "assistant", reply.slice(split), "c"),
      ],
    });
    const bytes = () => new TextEncoder().encode(JSON.stringify(view));
    const original = bytes();
    const exported = buildFolderlessMarkdownExport({ view, senderOf: () => undefined });
    const onRewindTurn = vi.fn();
    const transcript = (enabled?: boolean) => (
      <TranscriptDisplayMaskContext
        value={enabled === undefined ? undefined : { enabled, identities: ["Demo Person"] }}
      >
        <FolderlessTranscript onRewindTurn={onRewindTurn} view={view} />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(transcript());
    const code = () => container.querySelector("pre code")?.textContent;
    const unmaskedCode = code();
    expect(unmaskedCode).toContain(`+APP_TOKEN=${key}`);
    expect(container.textContent).toContain("Contact ops@builder.");
    expect(screen.getByText(prompt)).toBeVisible();
    expect(screen.getByRole("link", { name: "the report" })).toHaveAttribute(
      "href",
      "https://private.example.test/log",
    );

    rerender(transcript(true));
    expect(screen.getByText("🚀 Ask •••• at •••• about ••••")).toBeVisible();
    expect(screen.getByText("the report", { exact: false })).toBeVisible();
    expect(container.textContent).toContain("Contact ••••.");
    expect(screen.queryByRole("link", { name: "the report" })).toBeNull();
    expect(code()).toBe("--- a/.env\n+++ b/.env\n-APP_••••\n+APP_••••\n VERSION=1.2.3");
    for (const raw of [
      "Demo Person",
      "ada@example.test",
      key,
      "private.example.test",
      "192.0.2.5",
      "previous",
    ]) {
      expect(container.textContent).not.toContain(raw);
      expect(container.innerHTML).not.toContain(raw);
    }
    expect(bytes()).toEqual(original);
    expect(buildFolderlessMarkdownExport({ view, senderOf: () => undefined })).toEqual(exported);
    await chooseTurnAction("Rewind to here…");
    expect(onRewindTurn).toHaveBeenCalledWith({ turnId: ids.turn, prompt, removedTurns: 1 });

    rerender(transcript(false));
    expect(container.textContent).toContain("Contact ops@builder.");
    expect(screen.getByText(prompt)).toBeVisible();
    expect(code()).toBe(unmaskedCode);
    expect(screen.getByRole("link", { name: "the report" })).toHaveAttribute(
      "href",
      "https://private.example.test/log",
    );
    expect(bytes()).toEqual(original);
  });

  it("shows a side-task offer inside the turn whose reply made it", async () => {
    const offer = {
      status: "offered",
      offer: {
        id: "00000000-0000-4000-8000-000000000861",
        threadId: ids.thread,
        mode: "chat",
        suggestedBy: {
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
        },
        title: "Summarize the appendix",
        reason: "The appendix is long enough to deserve its own conversation.",
        prompt: "Summarize the appendix.",
        turnId: ids.turn,
        offeredAt: now,
      },
    };
    const client = {
      sideTasks: vi.fn(async () => ({ threadId: ids.thread, tasks: [offer] })),
      start: vi.fn(),
      continueHere: vi.fn(),
      dismiss: vi.fn(),
    };
    render(
      <SideTaskProvider client={client as never} threadId={ids.thread}>
        <FolderlessTranscript view={viewFixture()} />
      </SideTaskProvider>,
    );

    const card = await screen.findByRole("article", { name: "Side task: Summarize the appendix" });
    const turn = screen.getByText("Here is the summary.").closest("li");
    expect(turn).not.toBeNull();
    expect(turn).toContainElement(card);
    expect(within(card).getByText("Start an agent for this, or do it here?")).toBeVisible();
    expect(
      within(card).getByText(
        "An agent researches and reports back here. It cannot change anything.",
      ),
    ).toBeVisible();
    expect(within(card).getByRole("button", { name: "Start agent" })).toBeEnabled();
  });

  it("renders immutable ordered content, attachment names, attempt states, citations, and handoffs", () => {
    render(<FolderlessTranscript view={viewFixture()} />);

    expect(screen.getByText("Please summarize this.")).toBeVisible();
    expect(screen.getByText("Here is the summary.")).toBeVisible();
    expect(screen.getByText("diagram.png")).toBeVisible();
    expect(screen.queryByText(/managed\//i)).not.toBeInTheDocument();
    expect(screen.getByText("Interrupted")).toBeVisible();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
    const handoffSeparator = screen.getByRole("separator", { name: /context handoff/i });
    expect(handoffSeparator).toBeVisible();
    expect(handoffSeparator).toHaveTextContent("Context handoff");
    expect(handoffSeparator).toHaveTextContent("Model A");
    expect(handoffSeparator).toHaveTextContent("Model B");
    expect(screen.getByRole("link", { name: "Octant guide · Octant web search" })).toHaveAttribute(
      "href",
      "https://example.test/guide",
    );

    const content = screen.getByRole("list", { name: "Thread transcript" });
    expect(content.textContent).toMatch(
      // Exceptional outcomes stay visible; successful replies speak for themselves.
      /Please summarize this\.\s*diagram\.png[\s\S]*Interrupted[\s\S]*Context handoff[\s\S]*Model A[\s\S]*Model B[\s\S]*Here is the summary\./,
    );
  });

  it("shows a steered message inside its turn after the reply, headed Sent while the turn ran", () => {
    const view = viewFixture();
    render(
      <FolderlessTranscript
        view={{
          ...view,
          turns: view.turns.map((turn) => ({
            ...turn,
            steeredMessages: [
              {
                messageId: "00000000-0000-4000-8000-000000000901",
                body: "Keep it short.",
                steeredAt: decodeUtcTimestamp(now),
              },
            ],
          })),
        }}
      />,
    );

    expect(screen.getByLabelText("Your message, sent while the turn ran")).toHaveTextContent(
      "Sent while the turn ran",
    );
    expect(screen.getByText("Keep it short.")).toBeVisible();
    const content = screen.getByRole("list", { name: "Thread transcript" });
    expect(content.textContent).toMatch(/Here is the summary\.[\s\S]*Keep it short\./);
  });

  it("names who sent a turn that was not the person's, and keeps the person's bubble round the same words", async () => {
    const view = viewFixture();
    const framed = 'Message from Chat thread "Budget":\n\nPlease summarize this.';
    const contents = view.contents.map((content) =>
      content.role === "user" ? { ...content, body: framed } : content,
    );
    const sentBy = (sender: (typeof view.turns)[number]["sender"]) => ({
      ...view,
      contents,
      turns: view.turns.map((turn) => ({ ...turn, ...(sender === undefined ? {} : { sender }) })),
    });
    const { rerender } = render(
      <FolderlessTranscript
        view={sentBy({
          kind: "outside-agent",
          name: "Release bot",
          text: "Please summarize this.",
        })}
      />,
    );
    const message = screen.getByRole("article", {
      name: "Message from Release bot · outside agent",
    });
    expect(
      await within(message).findByRole("button", {
        name: "Message from Release bot · outside agent, written by an agent. Outside content. Please summarize this.",
      }),
    ).toBeVisible();
    // What the message was sent with stays with it, behind the line.
    expect(screen.queryByRole("article", { name: "Your message" })).toBeNull();
    expect(screen.queryByText(/^Message from Chat thread/)).toBeNull();

    rerender(<FolderlessTranscript view={sentBy(undefined)} />);
    expect(screen.getByRole("article", { name: "Your message" })).toHaveTextContent(
      'Message from Chat thread "Budget": Please summarize this.',
    );
  });

  it("closes a completed turn with how long it took", () => {
    render(
      <FolderlessTranscript view={viewFixture({ attemptUpdatedAt: "2026-07-20T08:00:37.000Z" })} />,
    );
    expect(screen.getByText("Worked for 37s")).toBeVisible();
  });

  it("omits a duration shorter than one second", () => {
    render(
      <FolderlessTranscript view={viewFixture({ attemptUpdatedAt: "2026-07-20T08:00:00.999Z" })} />,
    );

    expect(screen.queryByText(/Worked for/)).not.toBeInTheDocument();
  });

  it("does not claim a duration for a turn that did not complete", () => {
    render(
      <FolderlessTranscript
        view={viewFixture({
          attemptOutcome: "interrupted",
          attemptUpdatedAt: "2026-07-20T08:00:37.000Z",
        })}
      />,
    );
    expect(screen.queryByText(/Worked for/)).not.toBeInTheDocument();
  });

  it("renders streamed response references as one coherent assistant message", () => {
    const current = viewFixture();
    const completed = current.turns[0]!.attempts[1]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...current.turns[0]!,
              attempts: [
                current.turns[0]!.attempts[0]!,
                {
                  ...completed,
                  responseRefs: [
                    reference(ids.responseContent, "b"),
                    reference(ids.responseContent2, "e"),
                  ],
                },
              ],
            },
          ],
          contents: [
            body(ids.userContent, "user", "Please summarize this.", "a"),
            body(ids.responseContent, "assistant", "Hello ", "b"),
            body(ids.responseContent2, "assistant", "world", "e"),
          ],
        })}
      />,
    );

    expect(screen.getByText("Hello world")).toBeVisible();
    expect(screen.queryByText("Hello")).not.toBeInTheDocument();
    expect(screen.queryByText("world")).not.toBeInTheDocument();
  });

  it("shows the provider's task list under the attempt it belongs to", () => {
    const current = viewFixture();
    const completed = current.turns[0]!.attempts[1]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...current.turns[0]!,
              attempts: [
                current.turns[0]!.attempts[0]!,
                {
                  ...completed,
                  tasks: [
                    {
                      taskId: "task-1",
                      state: "completed",
                      summary: "Watch CI on the branch head",
                    },
                    { taskId: "task-2", state: "pending", summary: "Commit the evidence" },
                  ],
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getByRole("region", { name: "Agent tasks" })).toBeVisible();
    expect(screen.getByText("1 of 2 tasks completed")).toBeVisible();
  });

  it("folds a settled attempt's tool calls behind one summary and expands to the Code row recipe", async () => {
    const current = viewFixture();
    const completed = current.turns[0]!.attempts[1]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...current.turns[0]!,
              attempts: [
                current.turns[0]!.attempts[0]!,
                {
                  ...completed,
                  toolSteps: [
                    {
                      toolCallId: "call-1",
                      toolName: "Web search",
                      state: "completed",
                      summary: "3 results",
                    },
                    { toolCallId: "call-2", toolName: "Fetch page", state: "failed" },
                    { toolCallId: "call-3", toolName: "Read", state: "running" },
                  ],
                },
              ],
            },
          ],
        })}
      />,
    );

    const fold = screen.getByRole("button", { name: "Made 1 web request" });
    expect(screen.getByRole("button", { name: "Read, unfinished" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Fetch page, failed" })).toBeVisible();
    expect(screen.getByText("Web search")).not.toBeVisible();
    await userEvent.click(fold);
    expect(screen.getByRole("button", { name: "Web search, done" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fetch page, failed" })).toBeInTheDocument();
  });

  it("at Answers only keeps the reply, a failed call and a parked limit, and hides the rest", () => {
    const current = viewFixture();
    const completed = current.turns[0]!.attempts[1]!;
    const parked = current.turns[0]!.attempts[0]!;
    render(
      <ReplyDetailContext.Provider value="answers">
        <FolderlessTranscript
          view={viewFixture({
            turns: [
              {
                ...current.turns[0]!,
                attempts: [
                  {
                    ...parked,
                    outcome: "waiting",
                    usageLimit: {
                      kind: "temporary",
                      resetsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
                    },
                  },
                  {
                    ...completed,
                    toolSteps: [
                      {
                        toolCallId: "call-1",
                        toolName: "Web search",
                        state: "completed",
                        summary: "3 results",
                      },
                      { toolCallId: "call-2", toolName: "Fetch page", state: "failed" },
                    ],
                  },
                ],
              },
            ],
          })}
        />
      </ReplyDetailContext.Provider>,
    );

    // A parked limit is a one-line record in the transcript; the strip above the
    // composer carries its actions.
    const limitRecord = screen.getByTestId("usage-limit-record");
    expect(limitRecord).toBeVisible();
    expect(limitRecord).toHaveTextContent("The provider reached a temporary rate limit.");
    expect(screen.getByRole("button", { name: "Fetch page, failed" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Web search/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 step hidden" })).toBeVisible();
  });

  it("at Answers only lists an agent still at work after the reply, which Chat says nowhere else", () => {
    const attempt = viewFixture().turns[0]!.attempts[1]!;
    const entries = (["running", "completed"] as const).map((lifecycleStatus) => ({
      runId: `run-${lifecycleStatus}`,
      role: "research",
      task: `Agent ${lifecycleStatus}`,
      lifecycleStatus,
      executionKind: "octant-managed",
      usageQuality: "provider-reported",
      resultAcknowledgement: { required: false, acknowledged: false },
      version: 1,
      createdAt: attempt.createdAt,
      updatedAt: attempt.createdAt,
    }));
    render(
      <ThreadSubagentsContext value={{ status: "ready", entries, observations: [] } as never}>
        <ReplyDetailContext.Provider value="answers">
          <FolderlessTranscript
            view={viewFixture({ turns: [{ ...viewFixture().turns[0]!, attempts: [attempt] }] })}
          />
        </ReplyDetailContext.Provider>
      </ThreadSubagentsContext>,
    );
    expect(screen.getByRole("list", { name: "Agents" })).toHaveTextContent("Agent running");
    expect(screen.queryByText("Agent completed")).toBeNull();
    expect(screen.getByRole("button", { name: "1 step hidden" })).toBeVisible();
  });

  it("at Answers only keeps an open question in the transcript and its prompt", async () => {
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              outcome: "waiting",
              toolSteps: [{ toolCallId: "call-1", toolName: "Web search", state: "completed" }],
              pendingQuestion: {
                requestId: "q1",
                prompt: "Proceed?",
                options: [{ label: "Yes" }, { label: "No" }],
                questionIndex: 1,
                questionCount: 1,
              },
            },
          ],
        },
      ],
    });
    render(
      <ReplyDetailContext.Provider value="answers">
        <FolderlessTranscript view={view} />
        <FolderlessPendingQuestions onAnswerQuestion={vi.fn()} view={view} />
      </ReplyDetailContext.Provider>,
    );
    expect(screen.getByText("Needs you")).toBeVisible();
    expect(await screen.findByLabelText("Provider question")).toHaveTextContent("Proceed?");
    expect(screen.queryByRole("button", { name: /Web search/ })).not.toBeInTheDocument();
  });

  it("at Answers only leaves a running turn to its Working line, which names the current step", () => {
    const current = viewFixture();
    render(
      <ReplyDetailContext.Provider value="answers">
        <FolderlessTranscript
          view={viewFixture({
            turns: [
              {
                ...current.turns[0]!,
                attempts: [
                  {
                    ...current.turns[0]!.attempts[1]!,
                    outcome: "streaming",
                    toolSteps: [
                      { toolCallId: "call-1", toolName: "Web search", state: "completed" },
                      { toolCallId: "call-2", toolName: "Read", state: "running" },
                    ],
                  },
                ],
              },
            ],
          })}
        />
      </ReplyDetailContext.Provider>,
    );
    expect(screen.getByText("Working")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Read");
    expect(screen.queryByRole("button", { name: /^Read/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /steps hidden/ })).not.toBeInTheDocument();
  });

  it("shows no tool group for an attempt that called no tool", () => {
    render(<FolderlessTranscript view={viewFixture()} />);
    expect(screen.queryByText(/^Made /)).not.toBeInTheDocument();
  });

  it("shows no task list for an attempt whose provider reported none", () => {
    render(<FolderlessTranscript view={viewFixture()} />);
    expect(screen.queryByRole("region", { name: "Agent tasks" })).not.toBeInTheDocument();
  });

  it("renders safe structured assistant content without interpreting raw HTML", () => {
    const current = viewFixture();
    const completed = current.turns[0]!.attempts[1]!;
    const richBody = [
      "## Plan",
      "",
      "- Inspect the workspace",
      "- Run the checks",
      "",
      "```ts",
      "const ready = true;",
      "```",
      "",
      "See **verified output** and <script>alert('unsafe')</script>.",
    ].join("\n");
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...current.turns[0]!,
              attempts: [{ ...completed, responseRefs: [reference(ids.responseContent, "b")] }],
            },
          ],
          contents: [
            body(ids.userContent, "user", "Please summarize this.", "a"),
            body(ids.responseContent, "assistant", richBody, "b"),
          ],
        })}
      />,
    );

    expect(screen.getByRole("heading", { name: "Plan" })).toBeVisible();
    expect(screen.getByText("Inspect the workspace").closest("ul")).toHaveTextContent(
      "Run the checks",
    );
    expect(screen.getByText("const ready = true;")).toBeVisible();
    expect(screen.getByText("verified output").tagName).toBe("STRONG");
    expect(document.querySelector("script")).not.toBeInTheDocument();
    expect(screen.getByText(/<script>alert\('unsafe'\)<\/script>/)).toBeVisible();
  });

  it("opens a sent message's picture in the viewer and its text file in the text preview", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:diagram");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const base = viewFixture();
    const textId = "00000000-0000-4000-8000-000000000808";
    const view = decodeFolderlessThreadView({
      ...base,
      turns: base.turns.map((turn, index) =>
        index === 0 ? { ...turn, attachmentIds: [...turn.attachmentIds, textId] } : turn,
      ),
      attachments: [
        ...base.attachments,
        { ...base.attachments[0], id: textId, displayName: "notes.txt", mediaType: "text/plain" },
      ],
    });
    const readAttachment = vi.fn(async (attachment: { readonly displayName: string }) =>
      attachment.displayName === "notes.txt"
        ? new Blob(["sent words"], { type: "text/plain" })
        : new Blob([new Uint8Array(4)], { type: "image/png" }),
    );
    const readAttachmentThumbnail = vi.fn(
      async () => new Blob([new Uint8Array(1)], { type: "image/png" }),
    );
    const { rerender } = render(
      <FolderlessTranscript
        readAttachment={readAttachment}
        readAttachmentThumbnail={readAttachmentThumbnail}
        view={view}
      />,
    );

    const picture = screen.getByRole("button", { name: "Open diagram.png" });
    await waitFor(() =>
      expect(picture.querySelector("img")).toHaveAttribute("src", "blob:diagram"),
    );
    // The chip is drawn from the host's small picture, never from the file.
    expect(readAttachmentThumbnail).toHaveBeenCalledOnce();
    expect(readAttachment).not.toHaveBeenCalled();
    // A refresh hands over the same thread decoded again: nothing is read twice.
    rerender(
      <FolderlessTranscript
        readAttachment={readAttachment}
        readAttachmentThumbnail={readAttachmentThumbnail}
        view={decodeFolderlessThreadView(JSON.parse(JSON.stringify(view)))}
      />,
    );
    expect(picture.querySelector("img")).toHaveAttribute("src", "blob:diagram");
    expect(readAttachmentThumbnail).toHaveBeenCalledOnce();

    await user.click(picture);
    expect(await screen.findByRole("dialog", { name: "Preview diagram.png" })).toBeVisible();
    expect(readAttachment).toHaveBeenCalledOnce();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Open notes.txt" }));
    const preview = await screen.findByRole("dialog", { name: "notes.txt" }, { timeout: 10_000 });
    expect(await within(preview).findByTestId("preview-viewer-text")).toHaveTextContent(
      "sent words",
    );
    vi.restoreAllMocks();
  });

  it("renders the durable historical attachment handoff warning without a managed path", () => {
    const current = viewFixture();
    render(
      <FolderlessTranscript
        view={viewFixture({
          thread: {
            ...current.thread,
            handoffWarning: {
              targetProviderInstanceId: "10000000-0000-4000-8000-000000000002",
              targetModelId: "model-b",
              omittedAttachments: [
                {
                  attachmentId: ids.attachment,
                  displayName: "diagram.png",
                  mediaType: "image/png",
                  reason: "native-attachments-unsupported",
                },
              ],
              createdAt: now,
            },
          },
        })}
      />,
    );

    expect(screen.getByRole("status", { name: "Historical attachment warning" })).toHaveTextContent(
      "diagram.png remains available locally and was not sent to model-b.",
    );
    expect(screen.queryByText(/managed\//i)).not.toBeInTheDocument();
  });

  it("makes missing content and unsafe citations visible without fabricating a message or link", () => {
    const view = viewFixture({
      contents: [body(ids.userContent, "user", "Please summarize this.", "a")],
      citations: [
        {
          citationId: ids.citation,
          threadId: ids.thread,
          turnId: ids.turn,
          attemptId: ids.secondAttempt,
          sourceTitle: "Untrusted source",
          sourceUrl: "javascript:alert(1)",
          backend: "provider-native",
          retrievedAt: now,
        },
      ],
    });

    render(<FolderlessTranscript view={view} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Response content is unavailable.");
    expect(screen.getByText("Untrusted source · Provider-native source unavailable")).toBeVisible();
    expect(screen.queryByRole("link", { name: /Untrusted source/i })).not.toBeInTheDocument();
  });

  it("shows a delivered subagent result as an attributed card, not as the person's message", async () => {
    const delivered = [
      "A subagent you delegated has finished.",
      "",
      "Subagent: research (20000000-0000-4000-8000-000000000001/haiku)",
      "Run: 0b9d3f40-5a52-4a1e-8c11-111111111111 (generation 1)",
      "Task: Measure the cache.",
      "",
      "Result:",
      "MATRIX-A3",
    ].join("\n");
    const base = viewFixture();
    const view = decodeFolderlessThreadView({
      ...base,
      turns: base.turns.map((turn) => ({
        ...turn,
        delivery: { kind: "agent-result", runId: "0b9d3f40-5a52-4a1e-8c11-111111111111" },
      })),
      contents: base.contents.map((content) =>
        content.role === "user" ? { ...content, body: delivered } : content,
      ),
    });

    const onRewindTurn = vi.fn();
    render(<FolderlessTranscript onRewindTurn={onRewindTurn} view={view} />);

    expect(screen.queryByRole("article", { name: "Your message" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show result" }));
    const card = screen.getByRole("article", { name: "Research agent finished" });
    expect(card).toHaveTextContent("MATRIX-A3");
    expect(card).not.toHaveTextContent("0b9d3f40-5a52-4a1e-8c11-111111111111");
    // The person wrote nothing here, so a rewind has no message of theirs to
    // return to the composer.
    await chooseTurnAction("Rewind to here…");
    expect(onRewindTurn).toHaveBeenCalledWith({
      turnId: ids.turn,
      prompt: undefined,
      removedTurns: 1,
    });
  });

  it("uses visible text for every durable attempt state", () => {
    const outcomes = [
      "queued",
      "streaming",
      "waiting",
      "interrupted",
      "failed",
      "cancelled",
      "completed",
    ] as const;
    const baseAttempt = viewFixture().turns[0]!.attempts[0]!;
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: outcomes.map((outcome, index) => ({
            ...baseAttempt,
            id: `00000000-0000-4000-8000-00000000090${index}`,
            outcome,
            ...(outcome === "waiting" ? { usageLimit: { kind: "exhausted" as const } } : {}),
          })),
        },
      ],
    });

    render(<FolderlessTranscript view={view} />);

    for (const label of [
      "Queued",
      // A streaming attempt counts its time from when it started.
      "Working",
      "Usage exhausted",
      "Interrupted",
      "Failed",
      "You stopped this turn",
    ]) {
      expect(screen.getByText(label)).toBeVisible();
    }
  });

  it("shows completed work duration while omitting sub-second durations", () => {
    const view = viewFixture({ attemptUpdatedAt: "2026-07-20T08:01:05.000Z" });
    const { rerender } = render(<FolderlessTranscript view={view} />);
    const workedFor = screen.getByText("Worked for 1m 5s");
    expect(workedFor).toBeVisible();
    expect(workedFor.closest(".turn-actions")).toHaveAttribute("data-latest", "true");

    rerender(
      <FolderlessTranscript view={viewFixture({ attemptUpdatedAt: "2026-07-20T08:00:00.999Z" })} />,
    );
    expect(screen.queryByText(/Worked for/)).not.toBeInTheDocument();
  });

  it("surfaces the exact failed attempt correlation for Settings support", () => {
    const failed = viewFixture().turns[0]!.attempts[0]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [{ ...failed, outcome: "failed" }],
            },
          ],
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Copy support reference" })).toBeVisible();
    expect(screen.queryByText(ids.firstAttempt, { exact: false })).not.toBeInTheDocument();
  });

  it.each([
    ["timed-out", "The provider stopped responding and the turn timed out."],
    ["unavailable", "The provider is unavailable."],
    ["tool-timed-out", "A tool call did not finish before the time limit."],
  ] as const)("states why a %s turn failed in Octant's own words", (code, sentence) => {
    const failed = viewFixture().turns[0]!.attempts[0]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [{ ...failed, outcome: "failed", failure: { code } }],
            },
          ],
        })}
      />,
    );

    expect(screen.getByText(sentence)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy support reference" })).toBeVisible();
  });

  it("states the timeout cause on an interrupted attempt too", () => {
    const interrupted = viewFixture().turns[0]!.attempts[0]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [
                { ...interrupted, outcome: "interrupted", failure: { code: "timed-out" } },
              ],
            },
          ],
        })}
      />,
    );

    expect(
      screen.getByText("The provider stopped responding and the turn timed out."),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("replays the journaled refusal message instead of its category sentence", () => {
    const failed = viewFixture().turns[0]!.attempts[0]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [
                {
                  ...failed,
                  outcome: "failed",
                  failure: {
                    code: "unsupported",
                    message:
                      "This provider cannot revise earlier native turns without replacing its conversation. Send a correction as a new message to keep the same session.",
                  },
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(
      screen.getByText(/Send a correction as a new message to keep the same session\./),
    ).toBeVisible();
    expect(screen.queryByText("The provider does not support this turn.")).not.toBeInTheDocument();
  });

  it("announces a failure when the open attempt newly fails", async () => {
    const streaming = viewFixture().turns[0]!.attempts[1]!;
    const turn = viewFixture().turns[0]!;
    const viewFor = (outcome: "streaming" | "failed", failure?: { readonly code: string }) =>
      viewFixture({
        turns: [
          {
            ...turn,
            attempts: [
              {
                ...streaming,
                outcome,
                responseRefs: [],
                citationIds: [],
                ...(failure === undefined ? {} : { failure }),
              },
            ],
          },
        ],
      });
    const { rerender } = render(<FolderlessTranscript view={viewFor("streaming")} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    rerender(<FolderlessTranscript view={viewFor("failed", { code: "timed-out" })} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The provider stopped responding and the turn timed out.",
    );
  });

  it.each(["failed", "interrupted"] as const)("retries only %s attempts", async (outcome) => {
    const onRetryAttempt = vi.fn();
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[0]!,
              outcome,
            },
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              outcome: "cancelled",
            },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    render(<FolderlessTranscript onRetryAttempt={onRetryAttempt} view={view} />);

    const retry = screen.getByRole("button", { name: `Retry ${outcome} response` });
    await user.click(retry);

    expect(onRetryAttempt).toHaveBeenCalledWith(ids.turn, ids.firstAttempt);
    expect(screen.queryByRole("button", { name: /Retry cancelled/i })).not.toBeInTheDocument();
  });

  it("offers Retry on the newest of two failed attempts only, and says when no reason was given", () => {
    const [first, second] = viewFixture().turns[0]!.attempts;
    render(
      <FolderlessTranscript
        onRetryAttempt={vi.fn()}
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [
                { ...first!, outcome: "failed" },
                { ...second!, outcome: "failed" },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getAllByRole("button", { name: "Retry failed response" })).toHaveLength(1);
    expect(screen.getAllByText(/^This reply failed, and no reason was given\./)).toHaveLength(2);
  });

  it("offers example questions in an empty conversation and hands the pressed one over", async () => {
    const onUseExample = vi.fn();
    render(
      <FolderlessTranscript
        emptyConversation={{ title: "Ask", detail: "Anything.", examples: ["What is left to do?"] }}
        onUseExample={onUseExample}
        view={viewFixture({ turns: [] })}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "What is left to do?" }));
    expect(onUseExample).toHaveBeenCalledWith("What is left to do?");
  });

  it("records a parked attempt's limit and its reset in one line, leaving Resume now to the strip", () => {
    const parked = viewFixture().turns[0]!.attempts[0]!;
    render(
      <FolderlessTranscript
        onRetryAttempt={vi.fn()}
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [
                {
                  ...parked,
                  outcome: "waiting",
                  usageLimit: {
                    kind: "temporary",
                    resetsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
                  },
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getByText("Rate limited")).toBeVisible();
    const record = screen.getByTestId("usage-limit-record");
    expect(record).toHaveTextContent("The provider reached a temporary rate limit.");
    expect(record).toHaveTextContent("It resets at");
    // The tail stop's way on is the strip's Resume now, above the composer.
    expect(screen.queryByRole("button", { name: "Retry limited response" })).toBeNull();
  });

  it("names the account a limit stopped after the picker no longer lists it", () => {
    const view = viewFixture();
    const stopped = view.turns[0]!.attempts[0]!;
    render(
      <HostProviderAccountsContext
        value={[
          {
            id: stopped.providerInstanceId,
            driverKind: "openai-compatible",
            displayName: "OpenRouter",
          } as never,
        ]}
      >
        <FolderlessTranscript
          providerGroups={[providerGroup("10000000-0000-4000-8000-000000000002", "native")]}
          view={viewFixture({
            turns: [
              {
                ...view.turns[0]!,
                attempts: [
                  { ...stopped, outcome: "waiting", usageLimit: { kind: "temporary" } } as never,
                ],
              },
            ],
          })}
        />
      </HostProviderAccountsContext>,
    );

    const record = screen.getByTestId("usage-limit-record");
    expect(record).toHaveTextContent(/^OpenRouter — .+ reached a temporary rate limit\./);
    expect(record).not.toHaveTextContent(String(stopped.providerInstanceId));
  });

  it("shows an endpoint retry only while the attempt is still running", () => {
    const attempt = viewFixture().turns[0]!.attempts[0]!;
    const withRetry = (outcome: "streaming" | "failed") =>
      viewFixture({
        turns: [
          {
            ...viewFixture().turns[0]!,
            attempts: [
              {
                ...attempt,
                outcome,
                harnessRetry: {
                  attempt: 5,
                  maxAttempts: 5,
                  delayMs: 4_000,
                  reason: "unavailable",
                  announcedAt: new Date().toISOString(),
                },
              },
            ],
          },
        ],
      });
    const { rerender } = render(<FolderlessTranscript view={withRetry("streaming")} />);
    expect(screen.getByText(/Provider busy, retrying 5\/5/)).toBeVisible();

    rerender(<FolderlessTranscript view={withRetry("failed")} />);
    expect(screen.queryByText(/Provider busy, retrying/)).not.toBeInTheDocument();
  });

  it("says plainly when the provider gave no reset time", () => {
    const parked = viewFixture().turns[0]!.attempts[0]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [
                {
                  ...parked,
                  outcome: "waiting",
                  usageLimit: { kind: "exhausted" },
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getByText("Usage exhausted")).toBeVisible();
    const record = screen.getByTestId("usage-limit-record");
    expect(record).toHaveTextContent("usage allowance on this account is exhausted");
    expect(record).toHaveTextContent("The provider did not say when this clears.");
    expect(record).not.toHaveTextContent("resets at");
  });

  it("explains a billing stop without inventing a countdown", () => {
    const failed = viewFixture().turns[0]!.attempts[0]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [
                {
                  ...failed,
                  outcome: "failed",
                  failure: { code: "provider-failed" },
                  usageLimit: { kind: "billing" },
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getByText("Billing problem")).toBeVisible();
    const record = screen.getByTestId("usage-limit-record");
    expect(record).toHaveTextContent("billing or credit problem");
    expect(record).not.toHaveTextContent("resets");
    expect(record).not.toHaveTextContent("did not say when");
  });

  it("offers no scheduled recovery on a limited stop that already failed", () => {
    const failed = viewFixture().turns[0]!.attempts[0]!;
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [
                {
                  ...failed,
                  outcome: "failed",
                  failure: { code: "provider-failed" },
                  usageLimit: {
                    kind: "temporary",
                    resetsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
                  },
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getByTestId("usage-limit-record")).toHaveTextContent("temporary rate limit");
    expect(screen.queryByRole("button", { name: "Resume at reset" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Snooze until reset" })).not.toBeInTheDocument();
  });

  it("offers regenerate on a completed attempt and routes it through the server", async () => {
    const onRetryAttempt = vi.fn();
    const user = userEvent.setup();
    render(<FolderlessTranscript onRetryAttempt={onRetryAttempt} view={viewFixture()} />);

    await user.click(screen.getByRole("button", { name: "Regenerate response" }));

    expect(onRetryAttempt).toHaveBeenCalledWith(ids.turn, ids.secondAttempt);
  });

  it("shows no regenerate affordance for attempts that did not complete", () => {
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            { ...viewFixture().turns[0]!.attempts[0]!, outcome: "cancelled" },
            { ...viewFixture().turns[0]!.attempts[1]!, outcome: "cancelled" },
          ],
        },
      ],
    });
    render(<FolderlessTranscript view={view} />);

    expect(screen.queryByRole("button", { name: "Regenerate response" })).not.toBeInTheDocument();
  });

  it("says when a reply was regenerated, and only then", () => {
    const first = viewFixture().turns[0]!.attempts[1]!;
    const second = {
      ...first,
      id: ids.firstAttempt,
      outcome: "completed",
      responseRefs: [reference(ids.responseContent2, "e")],
    };
    const view = viewFixture({
      turns: [{ ...viewFixture().turns[0]!, attempts: [first, second] }],
      contents: [
        body(ids.userContent, "user", "Please summarize this.", "a"),
        body(ids.responseContent, "assistant", "First answer.", "b"),
        body(ids.responseContent2, "assistant", "Second answer.", "e"),
      ],
    });
    render(<FolderlessTranscript view={view} />);

    expect(screen.getByText("Regenerated")).toBeVisible();
  });

  it("folds a reply's inline thinking into a collapsed disclosure and keeps the reply readable", async () => {
    const user = userEvent.setup();
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              responseRefs: [reference(ids.responseContent, "b")],
            },
          ],
        },
      ],
      contents: [
        body(ids.userContent, "user", "Please summarize this.", "a"),
        body(
          ids.responseContent,
          "assistant",
          "```reasoning\nWeigh the two sources.\n```\nHere is the summary.",
          "b",
        ),
      ],
    });
    render(<FolderlessTranscript view={view} />);

    const thinking = screen.getByText("Thinking").closest("details");
    if (!(thinking instanceof HTMLDetailsElement)) {
      throw new Error("Thinking disclosure is missing.");
    }
    expect(thinking.open).toBe(false);
    // The reasoning stays in the document while closed, so in-page find and
    // Chromium's find-in-page can reach it.
    expect(screen.getByText("Weigh the two sources.")).not.toBeVisible();
    expect(screen.getByText("Here is the summary.")).toBeVisible();

    await user.click(screen.getByText("Thinking"));
    expect(thinking.open).toBe(true);
  });

  it("lets the reader expand streaming reasoning and keeps their choice after completion", () => {
    const attempt = viewFixture().turns[0]!.attempts[1]!;
    const streamingBody = " <think>Weighing the two options.";
    const settledBody = " <think>Weighing the two options.</think>Here is the summary.";
    const streaming = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...attempt,
              outcome: "streaming",
              responseRefs: [reference(ids.responseContent, "b")],
            },
          ],
        },
      ],
      contents: [
        body(ids.userContent, "user", "Please summarize this.", "a"),
        body(ids.responseContent, "assistant", streamingBody, "b"),
      ],
    });
    const onQuoteSelection = vi.fn();
    const { rerender } = render(
      <FolderlessTranscript onQuoteSelection={onQuoteSelection} view={streaming} />,
    );

    const live = screen.getByText("Thinking").closest("details");
    if (!(live instanceof HTMLDetailsElement)) throw new Error("Thinking disclosure missing.");
    expect(live.open).toBe(false);
    fireEvent.click(screen.getByText("Thinking"));
    expect(live.open).toBe(true);
    expect(screen.getByText("Weighing the two options.")).toBeVisible();

    rerender(
      <FolderlessTranscript
        onQuoteSelection={onQuoteSelection}
        view={viewFixture({
          turns: [
            {
              ...viewFixture().turns[0]!,
              attempts: [{ ...attempt, responseRefs: [reference(ids.responseContent, "b")] }],
            },
          ],
          contents: [
            body(ids.userContent, "user", "Please summarize this.", "a"),
            body(ids.responseContent, "assistant", settledBody, "b"),
          ],
        })}
      />,
    );
    const settled = screen.getByText("Thinking").closest("details");
    if (!(settled instanceof HTMLDetailsElement)) throw new Error("Thinking disclosure missing.");
    expect(settled.open).toBe(true);
  });

  it("folds a reply's inline tool call into its own collapsed disclosure", () => {
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              responseRefs: [reference(ids.responseContent, "b")],
            },
          ],
        },
      ],
      contents: [
        body(ids.userContent, "user", "Please summarize this.", "a"),
        body(
          ids.responseContent,
          "assistant",
          "```tool name=octant_web_research status=done\nquery: octant\n```\nHere is the summary.",
          "b",
        ),
      ],
    });
    render(<FolderlessTranscript view={view} />);

    const tool = screen.getByText("Tool · octant_web_research").closest("details");
    if (!(tool instanceof HTMLDetailsElement)) {
      throw new Error("Tool disclosure is missing.");
    }
    expect(tool.open).toBe(false);
    expect(tool).toHaveTextContent("done");
    expect(tool).toHaveTextContent("query: octant");
  });

  it("shows an open provider question inline and answers it with the chosen option", async () => {
    const onAnswerQuestion = vi.fn();
    const user = userEvent.setup();
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              outcome: "waiting",
              pendingQuestion: {
                requestId: "q1",
                prompt: "Proceed?",
                options: [
                  { label: "Yes", description: "Go ahead now" },
                  { label: "No", description: "Stop here" },
                ],
                questionIndex: 1,
                questionCount: 2,
              },
            },
          ],
        },
      ],
    });
    render(
      <>
        <FolderlessTranscript view={view} />
        <FolderlessPendingQuestions onAnswerQuestion={onAnswerQuestion} view={view} />
      </>,
    );

    expect(screen.getByText("Needs you")).toBeVisible();
    expect(screen.getByText("Question 1 of 2")).toBeVisible();
    const card = screen.getByLabelText("Provider question");
    expect(card).toHaveTextContent("Proceed?");
    expect(card).toHaveTextContent("Go ahead");
    await user.click(within(card).getByRole("radio", { name: /Yes/ }));
    await user.click(within(card).getByRole("button", { name: "Next" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith({
      turnId: ids.turn,
      attemptId: ids.secondAttempt,
      requestId: "q1",
      answer: "Yes",
    });
  });

  it("takes a secret question's answer in a masked field and says the answer was given without showing it", async () => {
    const onAnswerQuestion = vi.fn();
    const user = userEvent.setup();
    const attempt = viewFixture().turns[0]!.attempts[1]!;
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...attempt,
              outcome: "waiting",
              answeredQuestions: [
                {
                  requestId: "q0",
                  prompt: "Earlier credential?",
                  options: [],
                  secret: true,
                  answeredAt: attempt.updatedAt,
                },
              ],
              pendingQuestion: {
                requestId: "q1",
                prompt: "Database credential?",
                options: [],
                secret: true,
              },
            },
          ],
        },
      ],
    });
    render(
      <>
        <FolderlessTranscript view={view} />
        <FolderlessPendingQuestions onAnswerQuestion={onAnswerQuestion} view={view} />
      </>,
    );
    expect(screen.getByLabelText("Answered question")).toHaveTextContent(
      "Answered with a secret, which Octant did not keep",
    );
    const field = screen.getByLabelText("Your secret answer");
    expect(field).toHaveAttribute("type", "password");
    await user.type(field, "hunter2");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(onAnswerQuestion).toHaveBeenCalledWith({
      turnId: ids.turn,
      attemptId: ids.secondAttempt,
      requestId: "q1",
      answer: "hunter2",
      secret: true,
    });
  });

  it("submits the final question of a set and offers typed text when no option fits", async () => {
    const onAnswerQuestion = vi.fn();
    const user = userEvent.setup();
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              outcome: "waiting",
              pendingQuestion: {
                requestId: "q1",
                prompt: "Proceed?",
                options: [{ label: "Yes" }],
                questionIndex: 2,
                questionCount: 2,
              },
            },
          ],
        },
      ],
    });
    render(
      <>
        <FolderlessTranscript view={view} />
        <FolderlessPendingQuestions onAnswerQuestion={onAnswerQuestion} view={view} />
      </>,
    );

    const card = screen.getByLabelText("Provider question");
    await user.click(within(card).getByRole("radio", { name: "Type your own answer" }));
    await user.type(within(card).getByLabelText("Your answer"), "Go ahead");
    await user.click(within(card).getByRole("button", { name: "Submit" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith({
      turnId: ids.turn,
      attemptId: ids.secondAttempt,
      requestId: "q1",
      answer: "Go ahead",
    });
  });

  it("dismisses a question by cancelling the turn that asked it", async () => {
    const onAnswerQuestion = vi.fn();
    const onDismissQuestion = vi.fn();
    const user = userEvent.setup();
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              outcome: "waiting",
              pendingQuestion: {
                requestId: "q1",
                prompt: "Proceed?",
                options: [{ label: "Yes" }],
              },
            },
          ],
        },
      ],
    });
    render(
      <>
        <FolderlessTranscript view={view} />
        <FolderlessPendingQuestions
          onAnswerQuestion={onAnswerQuestion}
          onDismissQuestion={onDismissQuestion}
          view={view}
        />
      </>,
    );

    const card = screen.getByLabelText("Provider question");
    await user.click(within(card).getByRole("button", { name: "Dismiss" }));

    expect(onDismissQuestion).toHaveBeenCalledWith(ids.turn, ids.secondAttempt);
    expect(onAnswerQuestion).not.toHaveBeenCalled();
  });

  it("keeps a questionnaire draft across navigation and discards it after settlement or a new attempt", async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    const turn = viewFixture().turns[0];
    const attempt = turn?.attempts[1];
    if (turn === undefined || attempt === undefined)
      throw new Error("The fixture needs one attempt");
    const questionnaire = {
      questions: [
        {
          id: "format",
          prompt: "Which format?",
          selection: "single",
          options: [{ id: "pdf", label: "PDF" }],
        },
      ],
    };
    const pending = (attemptId: string) =>
      viewFixture({
        turns: [
          {
            ...turn,
            attempts: [
              {
                ...attempt,
                id: attemptId,
                outcome: "waiting",
                pendingQuestion: {
                  requestId: "same-provider-request",
                  prompt: "Export",
                  options: [],
                  questionnaire,
                },
              },
            ],
          },
        ],
      });
    const wrap = (content: ReactNode) => (
      <QuestionnaireDraftsProvider serverUrl="local" windowId="window">
        {content}
      </QuestionnaireDraftsProvider>
    );
    // The thread as the workspace draws it: the transcript, which keeps a
    // pending question's draft, and the question docked above the composer.
    const thread = (view: ReturnType<typeof viewFixture>) => (
      <>
        <FolderlessTranscript view={view} />
        <FolderlessPendingQuestions onAnswerQuestion={submit} view={view} />
      </>
    );
    const card = thread(pending(ids.secondAttempt));
    const { rerender } = render(wrap(card));
    await user.click(screen.getByRole("radio", { name: "PDF" }));
    await user.click(screen.getByRole("button", { name: "Anything to add?" }));
    await user.type(screen.getByRole("textbox", { name: /Anything to add/ }), "Local note");
    rerender(wrap(<p>Inbox</p>));
    rerender(wrap(card));
    expect(screen.getByRole("radio", { name: "PDF" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: /Anything to add/ })).toHaveValue("Local note");
    rerender(wrap(thread(pending(ids.firstAttempt))));
    expect(screen.getByRole("radio", { name: "PDF" })).not.toBeChecked();
    rerender(wrap(card));
    expect(screen.getByRole("radio", { name: "PDF" })).not.toBeChecked();
    await user.click(screen.getByRole("radio", { name: "PDF" }));
    rerender(wrap(thread(viewFixture())));
    rerender(wrap(card));
    expect(screen.getByRole("radio", { name: "PDF" })).not.toBeChecked();
    // An empty comment waits behind its row again.
    expect(screen.queryByRole("textbox", { name: /Anything to add/ })).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    rerender(wrap(<FolderlessTranscript readOnly view={pending(ids.firstAttempt)} />));
    expect(screen.getByText("Which format?")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "PDF" })).not.toBeInTheDocument();
  });
  it("shows an unanswered question as text to a viewer who cannot answer it", () => {
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              outcome: "waiting",
              pendingQuestion: { requestId: "q1", prompt: "Proceed?", options: [{ label: "Yes" }] },
            },
          ],
        },
      ],
    });
    render(<FolderlessTranscript readOnly view={view} />);

    expect(screen.getByText("Needs you")).toBeVisible();
    expect(screen.getByText("Proceed?")).toBeVisible();
    expect(screen.queryByLabelText("Provider question")).not.toBeInTheDocument();
  });

  it("keeps an answered question readable beside the reply", () => {
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              answeredQuestions: [
                {
                  requestId: "q1",
                  prompt: "Proceed?",
                  options: [{ label: "Yes" }, { label: "No" }],
                  answer: "Yes",
                  answeredAt: now,
                },
              ],
            },
          ],
        },
      ],
    });
    render(<FolderlessTranscript view={view} />);

    const row = screen.getByLabelText("Answered question");
    expect(row).toHaveTextContent("Proceed?");
    expect(row).toHaveTextContent("Answered: Yes");
    expect(screen.queryByRole("radio", { name: /Yes/ })).not.toBeInTheDocument();
  });

  it("shows the durable pool route receipt for a fallback-selected turn", () => {
    render(
      <FolderlessTranscript
        view={viewFixture({
          routeDecisions: [
            {
              threadId: ids.thread,
              turnId: ids.turn,
              decision: selectedFallbackReceipt(),
              decidedAt: now,
            },
          ],
        })}
      />,
    );

    const receipt = screen.getByLabelText("Turn route receipt");
    expect(receipt).toHaveTextContent("Route: model-a → model-b · pool fallback");
    expect(receipt).toHaveTextContent(
      "The requested model is unavailable; an explicitly permitted pool fallback was selected.",
    );
  });

  it("shows a durable waiting route receipt even when the turn never started", () => {
    render(
      <FolderlessTranscript
        view={viewFixture({
          turns: [],
          attachments: [],
          citations: [],
          routeDecisions: [
            {
              threadId: ids.thread,
              turnId: ids.turn,
              decision: waitingReceipt(),
              decidedAt: now,
            },
          ],
        })}
      />,
    );

    const receipt = screen.getByLabelText("Turn route receipt");
    expect(receipt).toHaveTextContent("Route: model-a · pool waiting");
    expect(receipt).toHaveTextContent(
      "No selected model is currently eligible. Check provider readiness and pool policy.",
    );
  });

  it("renders no route receipt for single-model turns", () => {
    render(<FolderlessTranscript view={viewFixture()} />);
    expect(screen.queryByLabelText("Turn route receipt")).not.toBeInTheDocument();
  });

  it("offers no way to edit a sent message", async () => {
    render(
      <FolderlessTranscript onBranchTurn={vi.fn()} onRewindTurn={vi.fn()} view={viewFixture()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Rewind to here…" });
    expect(screen.queryByRole("menuitem", { name: /^Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Edit your message" })).not.toBeInTheDocument();
  });

  it("rewinds to a person's message with that message and the turns after it counted", async () => {
    const onRewindTurn = vi.fn();
    render(<FolderlessTranscript onRewindTurn={onRewindTurn} view={longView(3)} />);
    const second = within(screen.getByText("User turn 1").closest("li")!);

    await userEvent.click(second.getByRole("button", { name: "More actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rewind to here…" }));

    expect(onRewindTurn).toHaveBeenCalledWith({
      turnId: "00000000-0000-4000-8000-000000000002",
      prompt: "User turn 1",
      removedTurns: 2,
    });
  });

  it("offers a sent message as a prompt and its reply as a note, where there is a list", async () => {
    render(
      <SavedNotesContext value={savedNotesSource()}>
        <FolderlessTranscript onRewindTurn={vi.fn()} view={longView(2)} />
      </SavedNotesContext>,
    );
    const first = within(screen.getByText("User turn 0").closest("li")!);
    await userEvent.click(first.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Save as prompt" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(first.getByRole("button", { name: "Reply actions" }));
    expect(await screen.findByRole("menuitem", { name: "Save as note" })).toBeVisible();
  });

  it("rewinds from a reply to the turns after it, and offers that only where a turn follows", async () => {
    const onRewindTurn = vi.fn();
    render(<FolderlessTranscript onRewindTurn={onRewindTurn} view={longView(3)} />);
    const rows = screen
      .getAllByRole("listitem")
      .filter((row) => row.matches(".conversation-transcript__turns > li"));
    const first = within(rows[0]!);
    const last = within(rows[2]!);

    await userEvent.click(first.getByRole("button", { name: "Reply actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rewind to here…" }));
    expect(onRewindTurn).toHaveBeenCalledWith({
      turnId: "00000000-0000-4000-8000-000000000002",
      prompt: "User turn 1",
      removedTurns: 2,
    });
    // Nothing follows the last reply, so there is nothing to rewind from it.
    expect(last.queryByRole("button", { name: "Reply actions" })).not.toBeInTheDocument();
  });

  it("shows the conversation as it now stands and says how much history is behind it", () => {
    const revisedTurnId = "00000000-0000-4000-8000-00000000080a";
    const revisedContentId = "00000000-0000-4000-8000-00000000080b";
    const base = viewFixture();
    const view = viewFixture({
      turns: [
        ...base.turns,
        {
          id: revisedTurnId,
          threadId: ids.thread,
          sequence: 2,
          userMessageRef: reference(revisedContentId, "e"),
          attachmentIds: [],
          attempts: [],
          supersedes: ids.turn,
          createdAt: now,
        },
      ],
      contents: [
        ...base.contents,
        body(revisedContentId, "user", "Summarize it in one line.", "e"),
      ],
    });

    render(<FolderlessTranscript view={view} />);

    expect(screen.getByText("Summarize it in one line.")).toBeVisible();
    expect(screen.queryByText("Please summarize this.")).not.toBeInTheDocument();
    expect(screen.queryByText("Here is the summary.")).not.toBeInTheDocument();
    expect(
      screen.getByText(/1 earlier message was revised or rewound.*stays in this thread's history/),
    ).toBeVisible();
  });

  it("offers Fork from here on a message and its reply, and states a branch's own provenance", async () => {
    const onBranchTurn = vi.fn();
    render(<FolderlessTranscript onBranchTurn={onBranchTurn} view={longView(3)} />);
    const rows = screen
      .getAllByRole("listitem")
      .filter((row) => row.matches(".conversation-transcript__turns > li"));

    // From a person's message the fork runs through the turn before it, so the
    // first message offers none.
    await userEvent.click(within(rows[0]!).getByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Copy turn with sources" });
    expect(screen.queryByRole("menuitem", { name: "Fork from here" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(within(rows[1]!).getByRole("button", { name: "More actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Fork from here" }));
    expect(onBranchTurn).toHaveBeenLastCalledWith("00000000-0000-4000-8000-000000000001");

    // From a reply it runs through that reply.
    await userEvent.click(within(rows[1]!).getAllByRole("button", { name: "Fork from here" })[0]!);
    expect(onBranchTurn).toHaveBeenLastCalledWith("00000000-0000-4000-8000-000000000002");

    const base = viewFixture();
    render(
      <FolderlessTranscript
        view={viewFixture({
          thread: {
            ...base.thread,
            branchedFrom: {
              threadId: "00000000-0000-4000-8000-0000000008f1",
              turnId: ids.turn,
              sourceVersion: 6,
              carriedTurnCount: 2,
              omittedAttachmentCount: 1,
              branchedAt: now,
            },
          },
        })}
      />,
    );
    expect(
      screen.getByText(
        /carrying 2 messages of it\. 1 attachment stayed with the original thread\./,
      ),
    ).toBeVisible();
  });

  it("offers Fork and Restore from here whichever provider keeps the conversation", async () => {
    const threadProvider = "10000000-0000-4000-8000-000000000001";
    const replyProvider = "10000000-0000-4000-8000-000000000002";
    const branchActions = async (groups: ReadonlyArray<PickerGroup>) => {
      const { unmount } = render(
        <FolderlessTranscript
          checkpoints={{
            byTurnId: new Map([[ids.turn, markedCheckpoint()]]),
            busy: false,
            onForget: vi.fn(),
            onMark: vi.fn(),
            onRestore: vi.fn(),
          }}
          onBranchTurn={vi.fn()}
          providerGroups={groups}
          view={viewFixture()}
        />,
      );
      const fork = screen.queryAllByRole("button", { name: "Fork from here" }).length > 0;
      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      await screen.findByRole("menuitem", { name: "Forget" });
      const offered = {
        fork,
        restore: screen.queryByRole("menuitem", { name: "Restore from here" }) !== null,
      };
      unmount();
      return offered;
    };

    // A host-held conversation is planned again from its journal; one a
    // provider keeps in its own session gives the branch's first turn the
    // carried messages as text. Either way the branch can continue.
    for (const [thread, reply] of [
      ["replayed", "replayed"],
      ["native", "replayed"],
      ["replayed", "native"],
    ] as const) {
      expect(
        await branchActions([
          providerGroup(threadProvider, thread),
          providerGroup(replyProvider, reply),
        ]),
      ).toEqual({ fork: true, restore: true });
    }
  });

  describe("a handoff to a new provider session", () => {
    const omissions = {
      earlierMessages: 3,
      unfinishedReplies: 1,
      missingBodies: 0,
      oversizedBodies: 0,
      emptyBodies: 0,
      attachments: 0,
      truncatedMessages: 0,
      truncatedCharacters: 0,
      sourceTruncatedMessages: 0,
    };
    const withHandoff = (handoff: Record<string, unknown>) => {
      const view = viewFixture();
      const turn = view.turns[0]!;
      const [first, second] = turn.attempts;
      return {
        ...view,
        turns: [{ ...turn, attempts: [first!, { ...second!, handoff }] }],
      } as never;
    };

    it("says what a provider switch handed over, what it left out, and what did not transfer", () => {
      render(
        <FolderlessTranscript
          providerGroups={[
            providerGroup("10000000-0000-4000-8000-000000000001", "replayed"),
            providerGroup("10000000-0000-4000-8000-000000000002", "native"),
          ]}
          view={withHandoff({
            reason: "provider-switch",
            previousProviderInstanceId: "10000000-0000-4000-8000-000000000001",
            previousModelId: "model-a",
            messages: 6,
            omissions,
            externalContentIngested: true,
            nativeSessionTransferred: false,
            hiddenReasoningTransferred: false,
          })}
        />,
      );

      const note = screen.getByRole("note");
      expect(note).toHaveTextContent("Handed over 6 recent messages from Endpoint");
      expect(note).toHaveTextContent("Left out: 3 earlier messages, 1 unfinished reply.");
      expect(note).toHaveTextContent("This thread has taken in outside content.");
      expect(note).toHaveTextContent(
        "Hidden reasoning, tool activity and the previous session did not transfer.",
      );
    });

    it("names the account a switch came from in its sentence after that account is signed out", () => {
      // The picker no longer lists the account, so the sentence read its raw
      // id under a route that named it.
      render(
        <HostProviderAccountsContext.Provider
          value={[
            {
              id: "10000000-0000-4000-8000-000000000001",
              driverKind: "codex",
              displayName: "Codex Personal",
            } as never,
          ]}
        >
          <FolderlessTranscript
            providerGroups={[providerGroup("10000000-0000-4000-8000-000000000002", "native")]}
            view={withHandoff({
              reason: "provider-switch",
              previousProviderInstanceId: "10000000-0000-4000-8000-000000000001",
              previousModelId: "model-a",
              messages: 6,
              omissions,
              externalContentIngested: false,
              nativeSessionTransferred: false,
              hiddenReasoningTransferred: false,
            })}
          />
        </HostProviderAccountsContext.Provider>,
      );

      const note = screen.getByRole("note");
      expect(note).toHaveTextContent("Handed over 6 recent messages from Codex Personal");
      expect(note).not.toHaveTextContent("10000000-0000-4000-8000-000000000001");
    });

    it("says a branch started its session from the original conversation's messages", () => {
      render(
        <FolderlessTranscript
          view={withHandoff({
            reason: "branch",
            messages: 2,
            omissions: { ...omissions, earlierMessages: 0, unfinishedReplies: 0 },
            externalContentIngested: false,
            nativeSessionTransferred: false,
            hiddenReasoningTransferred: false,
          })}
        />,
      );

      const note = screen.getByRole("note");
      expect(note).toHaveTextContent(
        "Branched with 2 recent messages of the original conversation as text",
      );
      expect(note).toHaveTextContent("the original session and its later replies did not transfer");
      expect(note).not.toHaveTextContent("outside content");
    });

    it("shows nothing for an attempt that continued a session", () => {
      render(<FolderlessTranscript view={viewFixture()} />);

      expect(screen.queryByRole("note")).not.toBeInTheDocument();
    });

    it("places a turn-to-turn context handoff divider ahead of the next user message", () => {
      const base = viewFixture();
      const firstTurn = base.turns[0]!;
      const firstAttempt = firstTurn.attempts[0]!;
      const secondAttempt = firstTurn.attempts[1]!;
      const secondUserContentId = "60000000-0000-4000-8000-000000000099";
      const secondReplyContentId = "60000000-0000-4000-8000-000000000098";
      const multiTurnView = {
        ...base,
        contents: [
          ...base.contents,
          body(secondUserContentId, "user", "Continue on the second provider.", "e"),
          body(secondReplyContentId, "assistant", "Taking over now.", "f"),
        ],
        turns: [
          {
            ...firstTurn,
            attempts: [{ ...firstAttempt, outcome: "completed" }],
          },
          {
            ...firstTurn,
            id: "50000000-0000-4000-8000-000000000099",
            sequence: 2,
            userMessageRef: reference(secondUserContentId, "e"),
            attachmentIds: [],
            attempts: [
              {
                ...secondAttempt,
                id: "51000000-0000-4000-8000-000000000099",
                turnId: "50000000-0000-4000-8000-000000000099",
                attemptNumber: 1,
                responseRefs: [reference(secondReplyContentId, "f")],
              },
            ],
          },
        ],
      } as never;

      render(
        <FolderlessTranscript
          providerGroups={[
            providerGroup("10000000-0000-4000-8000-000000000001", "replayed"),
            providerGroup("10000000-0000-4000-8000-000000000002", "native"),
          ]}
          view={multiTurnView}
        />,
      );

      const content = screen.getByRole("list", { name: "Thread transcript" });
      expect(content.textContent).toMatch(
        /Please summarize this\.[\s\S]*Context handoff[\s\S]*Model A[\s\S]*Model B[\s\S]*Continue on the second provider\.[\s\S]*Taking over now\./,
      );
    });
  });

  it("keeps rewinding and forking unavailable while a response is running", async () => {
    render(
      <FolderlessTranscript
        busy
        onBranchTurn={vi.fn()}
        onRewindTurn={vi.fn()}
        view={longView(2)}
      />,
    );
    const rows = screen
      .getAllByRole("listitem")
      .filter((row) => row.matches(".conversation-transcript__turns > li"));
    await userEvent.click(within(rows[1]!).getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Rewind to here…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "Fork from here" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("offers a checkpoint on each message and marks the turn the user chose", async () => {
    const user = userEvent.setup();
    const onMark = vi.fn();
    render(
      <FolderlessTranscript
        checkpoints={{
          byTurnId: new Map(),
          busy: false,
          onForget: vi.fn(),
          onMark,
          onRestore: vi.fn(),
        }}
        view={viewFixture()}
      />,
    );

    await chooseTurnAction("Mark as checkpoint…");
    await user.click(screen.getByRole("button", { name: "Mark" }));

    expect(onMark).toHaveBeenCalledWith(ids.turn, "Message 1");
  });

  it("keeps the checkpoint marker visible only when a checkpoint exists", async () => {
    render(
      <FolderlessTranscript
        checkpoints={{
          byTurnId: new Map([[ids.turn, markedCheckpoint()]]),
          busy: false,
          onForget: vi.fn(),
          onMark: vi.fn(),
          onRestore: vi.fn(),
        }}
        onRetryAttempt={vi.fn()}
        view={viewFixture()}
      />,
    );

    expect(screen.getByText("Before the rewrite")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Checkpoint" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Forget" })).not.toBeInTheDocument();
    // Its answer came on the next try, so there is nothing left to retry.
    expect(screen.queryByRole("button", { name: "Retry interrupted response" })).toBeNull();
    expect(screen.getByText("Interrupted")).toBeVisible();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Restore from here" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Forget" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Mark as checkpoint…" })).not.toBeInTheDocument();
  });

  it("forgets a marked checkpoint from the turn's action menu", async () => {
    const onForget = vi.fn();
    const checkpoint = markedCheckpoint();
    render(
      <FolderlessTranscript
        checkpoints={{
          byTurnId: new Map([[ids.turn, checkpoint]]),
          busy: false,
          onForget,
          onMark: vi.fn(),
          onRestore: vi.fn(),
        }}
        view={viewFixture()}
      />,
    );

    await chooseTurnAction("Forget");
    expect(onForget).toHaveBeenCalledWith(checkpoint);
  });

  it("restores a checkpoint by starting a second thread rather than rewinding this one", async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn();
    const checkpoint = markedCheckpoint();
    render(
      <FolderlessTranscript
        checkpoints={{
          byTurnId: new Map([[ids.turn, checkpoint]]),
          busy: false,
          onForget: vi.fn(),
          onMark: vi.fn(),
          onRestore,
        }}
        view={viewFixture()}
      />,
    );

    await chooseTurnAction("Restore from here");
    expect(screen.getByRole("button", { name: "Start the new thread" })).toBeVisible();
    expect(screen.getByText("Please summarize this.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Start the new thread" }));
    expect(onRestore).toHaveBeenCalledWith(checkpoint, "Before the rewrite");
  });

  it("keeps the checkpoint affordance off a transcript the host serves none for", async () => {
    render(<FolderlessTranscript view={viewFixture()} />);

    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.queryByRole("menuitem", { name: "Mark as checkpoint…" })).not.toBeInTheDocument();
  });

  it("copies the turn's references from the action menu", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...globalThis.navigator, clipboard: { writeText } });
    render(<FolderlessTranscript view={viewFixture()} />);

    await chooseTurnAction("Copy turn with sources");
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Please summarize this.")),
    );
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("diagram.png"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Here is the summary."));
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("Octant guide · https://example.test/guide"),
    );
    vi.unstubAllGlobals();
  });

  it("copies finished assistant prose as Markdown from the action menu", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...globalThis.navigator, clipboard: { writeText } });
    render(<FolderlessTranscript view={viewFixture()} />);

    await chooseTurnAction("Copy as Markdown");
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Here is the summary."));
    vi.unstubAllGlobals();
  });

  it("copies a reply whose citation marker arrived across two deltas without any of the marker", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...globalThis.navigator, clipboard: { writeText } });
    const view = viewFixture({
      turns: [
        {
          ...viewFixture().turns[0]!,
          attempts: [
            {
              ...viewFixture().turns[0]!.attempts[1]!,
              responseRefs: [
                reference(ids.responseContent, "b"),
                reference(ids.responseContent2, "e"),
              ],
            },
          ],
        },
      ],
      contents: [
        body(ids.userContent, "user", "Please summarize this.", "a"),
        body(ids.responseContent, "assistant", "Claim.\uE200cite\uE202turn", "b"),
        body(ids.responseContent2, "assistant", "9view0\uE201 Next sentence.", "e"),
      ],
    });
    render(<FolderlessTranscript view={view} />);

    await chooseTurnAction("Copy as Markdown");
    // Exact text: neither marker character nor the split-off "9view0" survives.
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Claim. Next sentence."));
    vi.unstubAllGlobals();
  });

  it("quotes a finished selection into the composer via Add to thread", async () => {
    const user = userEvent.setup();
    const onQuoteSelection = vi.fn();
    render(<FolderlessTranscript onQuoteSelection={onQuoteSelection} view={viewFixture()} />);

    const prose = screen.getByText("Here is the summary.");
    const range = document.createRange();
    range.selectNodeContents(prose);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent(document, new Event("selectionchange"));

    await user.click(await screen.findByRole("button", { name: "Add to thread" }));
    expect(onQuoteSelection).toHaveBeenCalledWith({
      turnId: ids.turn,
      text: "Here is the summary.",
    });
  });

  it("mirrors fork, rewind, checkpoint, and copy on the message's and the reply's context menus", async () => {
    render(
      <FolderlessTranscript
        checkpoints={{
          byTurnId: new Map(),
          busy: false,
          onForget: vi.fn(),
          onMark: vi.fn(),
          onRestore: vi.fn(),
        }}
        onBranchTurn={vi.fn()}
        onRewindTurn={vi.fn()}
        view={longView(2)}
      />,
    );

    fireEvent.contextMenu(screen.getByText("User turn 1"));
    expect(await screen.findByRole("menuitem", { name: "Fork from here" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Rewind to here…" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Mark as checkpoint…" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Copy as Markdown" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Copy turn with sources" })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    fireEvent.contextMenu(screen.getByText("Assistant turn 0"));
    expect(await screen.findByRole("menuitem", { name: "Fork from here" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Rewind to here…" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Mark as checkpoint…" })).not.toBeInTheDocument();
  });

  it("windows a 1000-turn conversation so only a bounded number of rows mount", () => {
    render(<FolderlessTranscript view={longView(1000)} />);

    expect(document.querySelectorAll("[data-transcript-row]").length).toBeLessThan(80);
    expect(screen.getByText("User turn 0")).toBeVisible();
    expect(screen.queryByText("User turn 999")).not.toBeInTheDocument();
  });

  it("jumps to a turn that was outside the window", async () => {
    const view = longView(1000);
    const turnId = view.turns[500]!.id;
    render(<FolderlessTranscript revealTurnId={turnId} view={view} />);

    expect(await screen.findByText("User turn 500")).toBeVisible();
  });

  describe("a thread opened on its newest messages", () => {
    const windowState = {
      threadKey: ids.thread,
      windowed: true,
      hasEarlier: true,
      offerEarlier: true,
      supersededTurnCount: 0,
      earlier: "idle" as const,
      shownRun: 0,
    };
    const controls = (state: Record<string, unknown> = {}) => ({
      state: { ...windowState, ...state },
      onLoadEarlier: vi.fn(),
      onLoadLater: vi.fn(),
      onJumpToLatest: vi.fn(),
    });
    /** Turns `from` up to, not including, `to` of a 20-turn thread. */
    const run = (from: number, to: number) => {
      const whole = longView(20);
      return decodeFolderlessThreadView({ ...whole, turns: whole.turns.slice(from, to) });
    };

    describe("a search hit", () => {
      const whole = longView(300);
      const slice = (from: number, to: number) =>
        decodeFolderlessThreadView({ ...whole, turns: whole.turns.slice(from, to) });
      const hit = whole.turns[250]!.id;
      const jumpedTo = controls({
        shownRun: 1,
        detached: {
          view: slice(221, 251),
          hasEarlier: true,
          hasLater: true,
          earlier: "idle",
          later: "idle",
        },
      });

      /** Renders the hit the way the shell does: passed on until it has been shown. */
      function shellTarget() {
        let target: typeof hit | undefined = hit;
        const spend = vi.fn(() => {
          target = undefined;
        });
        return {
          spend,
          props: () => ({
            onTurnRevealed: spend,
            ...(target === undefined ? {} : { revealTurnId: target }),
          }),
        };
      }

      it("keeps the same list when the jumped-to run joins the newest messages", async () => {
        const shell = shellTarget();
        const { rerender } = render(
          <FolderlessTranscript
            {...shell.props()}
            transcriptWindow={jumpedTo}
            view={slice(271, 300)}
          />,
        );
        expect(await screen.findByText("User turn 250")).toBeVisible();
        await waitFor(() => expect(shell.spend).toHaveBeenCalledOnce());
        const list = document.querySelector("[data-transcript-window]");

        // Load later reached the newest messages: one run, still the same run.
        rerender(
          <FolderlessTranscript
            {...shell.props()}
            transcriptWindow={controls({ shownRun: 1 })}
            view={slice(221, 300)}
          />,
        );

        // The list is not mounted again, so the reader's place carries over
        // (the rendered check measures it) and no jump target is applied anew.
        expect(document.querySelector("[data-transcript-window]")).toBe(list);
      });

      it("does not jump back to it when an earlier page after Jump to latest holds it", async () => {
        const shell = shellTarget();
        const { rerender } = render(
          <FolderlessTranscript
            {...shell.props()}
            transcriptWindow={jumpedTo}
            view={slice(271, 300)}
          />,
        );
        expect(await screen.findByText("User turn 250")).toBeVisible();
        await waitFor(() => expect(shell.spend).toHaveBeenCalledOnce());

        // Jump to latest shows a different run; then Load earlier brings 241 on.
        rerender(
          <FolderlessTranscript
            {...shell.props()}
            transcriptWindow={controls({ shownRun: 2 })}
            view={slice(271, 300)}
          />,
        );
        rerender(
          <FolderlessTranscript
            {...shell.props()}
            transcriptWindow={controls({ shownRun: 2 })}
            view={slice(241, 300)}
          />,
        );

        // The reader stays on the newest messages they were reading.
        await waitFor(() => expect(screen.getByText("User turn 271")).toBeInTheDocument());
        expect(screen.queryByText("User turn 250")).not.toBeInTheDocument();
      });
    });

    it("counts revised messages from the host when earlier turns are not loaded", () => {
      render(
        <FolderlessTranscript
          transcriptWindow={controls({ supersededTurnCount: 4 })}
          view={run(17, 20)}
        />,
      );

      expect(screen.getByText(/^4 earlier messages were revised or rewound\./)).toBeVisible();
    });

    it("offers the messages before the oldest loaded one", () => {
      const window = controls();
      render(<FolderlessTranscript transcriptWindow={window} view={run(17, 20)} />);

      fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));

      expect(window.onLoadEarlier).toHaveBeenCalledOnce();
    });

    it("does not show a route receipt as orphaned while its turn is on an unloaded page", () => {
      // The window carries a receipt only with its turn's page, so the newest
      // page holds none for turn 2; a receipt it holds names a loaded turn.
      const view = decodeFolderlessThreadView({
        ...run(17, 20),
        routeDecisions: [
          {
            threadId: ids.thread,
            turnId: run(17, 18).turns[0]!.id,
            decision: waitingReceipt(),
            decidedAt: now,
          },
        ],
      });
      render(<FolderlessTranscript transcriptWindow={controls()} view={view} />);

      expect(
        within(screen.getByRole("region")).getAllByLabelText("Turn route receipt"),
      ).toHaveLength(1);
      expect(
        document.querySelector("[data-transcript-trail] [aria-label='Turn route receipt']"),
      ).toBeNull();
    });

    it("shows a run jumped to in place of the newest messages, with the way back", () => {
      const window = controls({
        detached: {
          view: run(2, 5),
          hasEarlier: true,
          hasLater: true,
          earlier: "idle",
          later: "idle",
        },
      });
      render(<FolderlessTranscript transcriptWindow={window} view={run(17, 20)} />);

      expect(screen.getByText("User turn 2")).toBeVisible();
      expect(screen.queryByText("User turn 19")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Load later messages" }));
      fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
      fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));

      expect(window.onLoadLater).toHaveBeenCalledOnce();
      expect(window.onJumpToLatest).toHaveBeenCalledOnce();
      expect(window.onLoadEarlier).toHaveBeenCalledOnce();
    });
  });
});

async function chooseTurnAction(name: string) {
  await userEvent.click(screen.getByRole("button", { name: "More actions" }));
  await userEvent.click(await screen.findByRole("menuitem", { name }));
}

function providerGroup(id: string, conversation: "native" | "replayed"): PickerGroup {
  return {
    instance: decodeProviderInstance({
      id,
      displayName: conversation === "native" ? "Codex" : "Endpoint",
      ...(conversation === "native"
        ? {
            driverKind: "codex",
            configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
          }
        : {
            driverKind: "openai-compatible",
            configuration: {
              kind: "openai-compatible-http",
              baseUrl: "http://127.0.0.1:11434/v1",
              authentication: "none",
              protocol: "responses",
              manualModelIds: [],
            },
          }),
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: now,
      updatedAt: now,
    }),
    runtime: conversation === "native" ? "provider" : "octant-harness",
    readiness: "ready",
    driverLabel: conversation === "native" ? "Codex" : "OpenAI-compatible",
    endpointHost: undefined,
    executionHost: "This computer",
    sections: [],
  };
}

function markedCheckpoint() {
  return decodeThreadCheckpoint({
    id: "11111111-1111-4111-8111-111111111111",
    anchor: { mode: "chat", threadId: ids.thread, turnId: ids.turn },
    label: "Before the rewrite",
    lifecycle: "marked",
    restoreCount: 0,
    markedAt: now,
    version: 1,
    updatedAt: now,
  });
}

const poolCandidates = [
  {
    hostId: "local",
    providerInstanceId: "10000000-0000-4000-8000-000000000001",
    modelId: "model-a",
  },
  {
    hostId: "local",
    providerInstanceId: "10000000-0000-4000-8000-000000000002",
    modelId: "model-b",
  },
] as const;

function receiptRequest() {
  return {
    pool: {
      candidates: poolCandidates,
      mixedVendorEnabled: true,
      fallbackAllowed: true,
      higherCostFallbackAllowed: true,
    },
    requestedCandidate: poolCandidates[0],
    requiredCapabilities: [],
  };
}

function selectedFallbackReceipt() {
  return {
    kind: "selected",
    request: receiptRequest(),
    mode: "chat",
    activeHostId: "local",
    parentCandidate: poolCandidates[0],
    eligibility: [
      { candidate: poolCandidates[0], eligible: false, reasons: ["provider-not-ready"] },
      { candidate: poolCandidates[1], eligible: true, reasons: [] },
    ],
    selectedCandidate: poolCandidates[1],
    selectionKind: "fallback",
    reason:
      "The requested model is unavailable; an explicitly permitted pool fallback was selected.",
  };
}

function waitingReceipt() {
  return {
    kind: "waiting",
    request: receiptRequest(),
    mode: "chat",
    activeHostId: "local",
    parentCandidate: poolCandidates[0],
    eligibility: [
      { candidate: poolCandidates[0], eligible: false, reasons: ["provider-not-ready"] },
      { candidate: poolCandidates[1], eligible: false, reasons: ["model-unavailable"] },
    ],
    reason: "no-eligible-candidate",
    message: "No selected model is currently eligible. Check provider readiness and pool policy.",
  };
}

describe("what a turn made, in the folderless transcript", () => {
  it("draws the turn's Canvas above the reply text, inside the last reply only", () => {
    const beforeReply = vi.fn(() => (
      <section aria-label="Artifact: Summary">Summary tiles</section>
    ));
    render(<FolderlessTranscript beforeReply={beforeReply} view={viewFixture()} />);

    const canvas = screen.getByRole("region", { name: "Artifact: Summary" });
    const reply = screen.getByText("Here is the summary.");
    // The Canvas precedes the reply in reading order.
    expect(canvas.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Two attempts, one Canvas: only the last reply receives it.
    expect(screen.getAllByRole("region", { name: "Artifact: Summary" })).toHaveLength(1);
  });

  it("opens a file cited in a Chat reply through onOpenCitedFile", async () => {
    const user = userEvent.setup();
    const onOpenCitedFile = vi.fn();
    const base = viewFixture();
    const citedContents = base.contents.map((item) =>
      item.body === "Here is the summary."
        ? { ...item, body: "Read [the notes](/Users/me/notes.md:14) for context." }
        : item,
    );
    render(
      <FolderlessTranscript
        onOpenCitedFile={onOpenCitedFile}
        view={{ ...base, contents: citedContents }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "the notes" }));
    expect(onOpenCitedFile).toHaveBeenCalledWith({ path: "/Users/me/notes.md", line: 14 });
  });
});
