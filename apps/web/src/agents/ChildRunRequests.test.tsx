import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ChildRunRequests,
  ThreadChildRunRequests,
  type ChildRunInteractionsClient,
} from "./ChildRunRequests";
import type { AgentHierarchyInputEntry } from "./buildAgentHierarchyModel";
import {
  RequestsFollowChanges,
  ThreadActivityRevisionsProvider,
} from "../polling/ThreadActivityRevisions";
import { AskStack, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { ThreadSubagentsProvider } from "./threadSubagents";

const threadId = "11111111-1111-4111-8111-111111111111";
const runId = "90000000-0000-4000-8000-000000000001";
const entries: ReadonlyArray<AgentHierarchyInputEntry> = [
  {
    runId,
    role: "research",
    task: "Inspect parser",
    lifecycleStatus: "running",
    executionKind: "octant-managed",
    usageQuality: "unavailable",
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 1,
    updatedAt: "2026-11-06T12:00:00Z",
  },
];
const source = {
  runId,
  providerInstanceId: "worker-account",
  providerName: "Worker",
  modelId: "large",
  targetFolder: "/checkout/child",
};
const approval = {
  id: "approval-1",
  status: "pending",
  source,
  toolName: "shell",
  summary: "Run parser tests",
  approvalClass: "shell",
  singleUse: true,
};
const question = {
  id: "question-1",
  status: "pending",
  source,
  prompt: "Which parser?",
  options: ["Strict", "Loose"],
};

function client() {
  let approvals = [approval];
  let questions = [question];
  const session = vi.fn(
    async () => ({ session: { status: "running" }, approvals, questions }) as never,
  );
  const decideApproval = vi.fn(async () => {
    approvals = [];
    return { kind: "approval-decided", approval: { ...approval, status: "approved" } } as never;
  });
  const answerQuestion = vi.fn(async () => {
    questions = [];
    return { kind: "question-answered", question: { ...question, status: "answered" } } as never;
  });
  return { session, decideApproval, answerQuestion } satisfies ChildRunInteractionsClient;
}

/** The same requests in a card on the Zen desk, which reads again on a notice. */
function OnTheDesk(props: {
  readonly client: ChildRunInteractionsClient;
  readonly notices: number;
}) {
  return (
    <ThreadActivityRevisionsProvider
      value={{
        browserCaptures: 0,
        toolApprovals: props.notices,
        threadFollowUps: 0,
        threadMessageQueue: 0,
      }}
    >
      <RequestsFollowChanges reading={0}>
        <ChildRunRequests
          client={props.client}
          threadId={threadId}
          entries={entries}
          disconnected={false}
        />
      </RequestsFollowChanges>
    </ThreadActivityRevisionsProvider>
  );
}

/** A client whose reads answer, with what was asked when each began, only when told to. */
function heldClient(first: ReadonlyArray<typeof question>) {
  const api = client();
  const held: Array<() => void> = [];
  const state = { questions: first };
  const childRequests = vi.fn(async () => {
    const view = { kind: "child-requests", approvals: [], questions: state.questions };
    await new Promise<void>((resolve) => held.push(resolve));
    return view as never;
  });
  return { api: { ...api, childRequests }, childRequests, state, answer: () => held.shift()?.() };
}

describe("reading what a child asks on the Zen desk", () => {
  it("draws the next question that comes while the read after an answer is out", async () => {
    const { answer, api, childRequests, state } = heldClient([question]);
    const { rerender } = render(<OnTheDesk client={api} notices={0} />);
    await waitFor(() => expect(childRequests).toHaveBeenCalledTimes(1));
    answer();
    await userEvent.click(await screen.findByRole("radio", { name: /Strict/ }));
    state.questions = [];
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(childRequests).toHaveBeenCalledTimes(2));

    state.questions = [{ ...question, id: "question-2", prompt: "Which folder?" }];
    rerender(<OnTheDesk client={api} notices={1} />);
    answer();
    await waitFor(() => expect(childRequests).toHaveBeenCalledTimes(3));
    answer();
    expect(await screen.findByText("Which folder?")).toBeInTheDocument();
    expect(childRequests).toHaveBeenCalledTimes(3);
  });

  it("asks a new connection at once, though the last one has not answered", async () => {
    const last = heldClient([question]);
    const next = heldClient([{ ...question, prompt: "Which folder?" }]);
    const { rerender } = render(<OnTheDesk client={last.api} notices={0} />);
    await waitFor(() => expect(last.childRequests).toHaveBeenCalledTimes(1));

    rerender(<OnTheDesk client={next.api} notices={0} />);
    await waitFor(() => expect(next.childRequests).toHaveBeenCalledTimes(1));
    next.answer();
    expect(await screen.findByText("Which folder?")).toBeInTheDocument();
    last.answer();
    await waitFor(() => expect(screen.queryByText("Which parser?")).not.toBeInTheDocument());
    expect(screen.getByText("Which folder?")).toBeInTheDocument();
  });
});

describe("answering a child beside its parent", () => {
  it("uses the restricted child request read without requesting the parent session", async () => {
    const api = client();
    const childRequests = vi.fn(
      async () =>
        ({
          kind: "child-requests",

          approvals: [approval],
          questions: [question],
        }) as never,
    );
    render(
      <ChildRunRequests
        client={{ ...api, childRequests }}
        threadId={threadId}
        entries={entries}
        disconnected={false}
      />,
    );
    expect(await screen.findByRole("button", { name: "Allow once" })).toBeEnabled();
    expect(childRequests).toHaveBeenCalledWith(threadId);
    expect(api.session).not.toHaveBeenCalled();
  });

  it("answers only the selected authoritative child request through the existing route", async () => {
    const api = client();
    render(
      <ChildRunRequests client={api} threadId={threadId} entries={entries} disconnected={false} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Allow once" }));
    expect(api.decideApproval).toHaveBeenCalledExactlyOnceWith(threadId, {
      approvalId: "approval-1",
      decision: "approve",
    });
    expect(
      screen.queryByRole("button", { name: "Allow for this session" }),
    ).not.toBeInTheDocument();
    // The first question loads its editor and radio group on demand.
    await userEvent.click(await screen.findByRole("radio", { name: "Strict" }, { timeout: 5_000 }));
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(api.answerQuestion).toHaveBeenCalledExactlyOnceWith(threadId, {
      questionId: "question-1",
      answer: "Strict",
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Requests from agents" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("keeps a child's draft when another approval arrives and the person moves between cards", async () => {
    const user = userEvent.setup();
    const api = client();
    const questions = [question, { ...question, id: "question-2", prompt: "Which format?" }];
    const pane = (approvals: ReadonlyArray<typeof approval>) => (
      <AskStack>
        <ChildRunRequests
          client={{
            ...api,
            session: async () =>
              ({ session: { status: "running" }, approvals, questions }) as never,
          }}
          threadId={threadId}
          entries={entries}
          disconnected={false}
        />
      </AskStack>
    );
    const rendered = render(pane([]));
    await user.click(
      await screen.findByRole("radio", { name: "Type your own answer" }, { timeout: 5_000 }),
    );
    const draft = screen.getByLabelText("Your answer");
    await user.type(draft, "Keep the parser");
    rendered.rerender(pane([approval]));
    expect(await screen.findByText("2 of 3 waiting on you")).toBeInTheDocument();
    expect(draft).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Next request" }));
    expect(screen.getByText("Which format?")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Previous request" }));
    expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveValue("Keep the parser");
    expect(api.decideApproval).not.toHaveBeenCalled();
    expect(api.answerQuestion).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(api.answerQuestion).toHaveBeenCalledExactlyOnceWith(threadId, {
      questionId: "question-1",
      answer: "Keep the parser",
    });
  });

  it("keeps other requests reachable while a disconnected child's question cannot be answered", async () => {
    const user = userEvent.setup();
    const session = vi.fn(
      async () =>
        ({ session: { status: "running" }, approvals: [], questions: [question] }) as never,
    );
    render(
      <AskStack>
        <OctantApprovalCard label="Another request" summary="Review the changes?" />
        <ChildRunRequests
          client={{ ...client(), session }}
          threadId={threadId}
          entries={entries}
          disconnected
        />
      </AskStack>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Next request" }, { timeout: 5_000 }),
    );
    expect(screen.getByRole("radio", { name: "Strict" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Previous request" }));
    expect(screen.getByRole("group", { name: "Another request" })).toBeVisible();
  });

  it("takes a child's secret question in a masked field and sends it as a secret answer", async () => {
    const api = client();
    const secretQuestion = {
      ...question,
      prompt: "Database credential?",
      options: [],
      secret: true,
    };
    const session = vi.fn(
      async () =>
        ({ session: { status: "running" }, approvals: [], questions: [secretQuestion] }) as never,
    );
    render(
      <ChildRunRequests
        client={{ ...api, session }}
        threadId={threadId}
        entries={entries}
        disconnected={false}
      />,
    );
    const field = await screen.findByLabelText("Your secret answer");
    expect(field).toHaveAttribute("type", "password");
    await userEvent.type(field, "hunter2");
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(api.answerQuestion).toHaveBeenCalledExactlyOnceWith(threadId, {
      questionId: "question-1",
      secretAnswer: "hunter2",
    });
  });

  it("retains a failed answer for retry only while the same request remains pending", async () => {
    const api = client();
    api.decideApproval.mockRejectedValueOnce(new Error("offline"));
    render(
      <ChildRunRequests client={api} threadId={threadId} entries={entries} disconnected={false} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Allow once" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not confirm your answer");
    await userEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(api.decideApproval).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Allow once" })).not.toBeInTheDocument(),
    );
  });

  it("draws a child's approval as one card that names the child, its connection, and Deny before Allow once", async () => {
    const session = vi.fn(
      async () =>
        ({ session: { status: "running" }, approvals: [approval], questions: [] }) as never,
    );
    render(
      <ChildRunRequests
        client={{ ...client(), session }}
        threadId={threadId}
        entries={entries}
        disconnected={false}
      />,
    );
    const card = await screen.findByRole("group", { name: "Approval requested" });
    expect(card).toHaveTextContent(/^Permission/);
    expect(within(card).getByText("Inspect parser · Worker · large")).toBeVisible();
    // The connection is named as its account reads in Settings; its id is a UUID on a real host.
    expect(within(card).getByText("Connection: Worker · /checkout/child")).toBeVisible();
    expect(within(card).queryByText(/worker-account/)).toBeNull();
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Copy the call it asks about", "Deny", "Allow once"]);
  });

  it("offers an agent whose answer can be kept Allow for this session, quiet, between Deny and Allow once", async () => {
    const asks = { ...approval, singleUse: undefined };
    const session = vi.fn(
      async () =>
        ({
          session: { status: "running" },
          approvals: [asks],
          approvalAnswers: [{ approvalId: asks.id, session: "offered" }],
          questions: [],
        }) as never,
    );
    const api = client();
    render(
      <ChildRunRequests
        client={{ ...api, session }}
        threadId={threadId}
        entries={entries}
        disconnected={false}
      />,
    );
    const card = await screen.findByRole("group", { name: "Approval requested" });
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Copy the call it asks about", "Deny", "Allow for this session", "Allow once"]);
    await userEvent.click(within(card).getByRole("button", { name: "Allow for this session" }));
    expect(api.decideApproval).toHaveBeenCalledExactlyOnceWith(threadId, {
      approvalId: asks.id,
      decision: "approve-always",
    });
  });

  it("offers an agent with no one-call allow Deny and Allow for this session, and shows a refusal on the card", async () => {
    const asks = { ...approval, singleUse: undefined };
    const session = vi.fn(
      async () =>
        ({
          session: { status: "running" },
          approvals: [asks],
          approvalAnswers: [{ approvalId: asks.id, session: "only" }],
          questions: [],
        }) as never,
    );
    const decideApproval = vi.fn(
      async () => ({ kind: "approval-refused", message: "Deny it to go on." }) as never,
    );
    render(
      <ChildRunRequests
        client={{ ...client(), session, decideApproval }}
        threadId={threadId}
        entries={entries}
        disconnected={false}
      />,
    );
    const card = await screen.findByRole("group", { name: "Approval requested" });
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Copy the call it asks about", "Deny", "Allow for this session"]);
    await userEvent.click(within(card).getByRole("button", { name: "Allow for this session" }));
    expect(decideApproval).toHaveBeenCalledExactlyOnceWith(threadId, {
      approvalId: asks.id,
      decision: "approve-always",
    });
    expect(await within(card).findByRole("alert")).toHaveTextContent("Deny it to go on.");
    expect(within(card).getByRole("button", { name: "Deny" })).toBeEnabled();
  });

  it("offers a device that cannot allow an agent for its session Deny alone, and says where to allow it", async () => {
    const asks = { ...approval, singleUse: undefined };
    const childRequests = vi.fn(
      async () =>
        ({
          kind: "child-requests",
          approvals: [asks],
          approvalAnswers: [{ approvalId: asks.id, session: "host-only" }],
          questions: [],
        }) as never,
    );
    render(
      <ChildRunRequests
        client={{ ...client(), childRequests }}
        threadId={threadId}
        entries={entries}
        disconnected={false}
      />,
    );
    const card = await screen.findByRole("group", { name: "Approval requested" });
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Copy the call it asks about", "Deny"]);
    expect(card).toHaveTextContent("You can allow this only on the computer.");
  });

  it("names who asks a child's question in the question card's own head, as one line", async () => {
    const session = vi.fn(
      async () =>
        ({ session: { status: "running" }, approvals: [], questions: [question] }) as never,
    );
    render(
      <ChildRunRequests
        client={{ ...client(), session }}
        threadId={threadId}
        entries={entries}
        disconnected={false}
      />,
    );
    const card = await screen.findByRole("region", { name: "Provider question" });
    expect(card).toHaveTextContent(/^Question/);
    expect(
      within(card).getByText("Inspect parser · Worker · large · /checkout/child"),
    ).toBeVisible();
    // Nothing about who asks stands outside the card.
    const requests = screen.getByRole("region", { name: "Requests from agents" });
    expect(requests.textContent?.replace(card.textContent ?? "", "")).toBe("");
  });

  it("disables a retained request on disconnect and clears it immediately on thread change", async () => {
    const api = client();
    const ui = render(
      <ChildRunRequests client={api} threadId={threadId} entries={entries} disconnected={false} />,
    );
    const approvalCard = await screen.findByRole("group", { name: "Approval requested" });
    expect(within(approvalCard).getByText("Connection: Worker · /checkout/child")).toBeVisible();
    ui.rerender(
      <ChildRunRequests client={api} threadId={threadId} entries={entries} disconnected />,
    );
    expect(screen.getByRole("button", { name: "Allow once" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(api.decideApproval).not.toHaveBeenCalled();
    ui.rerender(
      <ChildRunRequests client={api} threadId="another-thread" entries={[]} disconnected={false} />,
    );
    expect(screen.queryByRole("button", { name: "Allow once" })).not.toBeInTheDocument();
  });
});

describe("a thread's children's requests above its composer", () => {
  it("reads the pane's subagents, opens the asking child, and clears when the pane leaves that thread", async () => {
    const agentRuns = {
      parentSummary: vi.fn(async () => ({
        parentThreadId: threadId,
        entries: entries.map((entry) => ({ ...entry, requestId: "r1", parentThreadId: threadId })),
      })),
      acknowledge: vi.fn(),
      cancel: vi.fn(),
    } as never;
    const api = client();
    const onOpenSubagent = vi.fn();
    const pane = (shown: string) => (
      <ThreadSubagentsProvider client={agentRuns} threadId={shown}>
        <ThreadChildRunRequests client={api} threadId={shown} onOpenSubagent={onOpenSubagent} />
      </ThreadSubagentsProvider>
    );
    const rendered = render(pane(threadId));
    const approvalCard = await screen.findByRole("group", { name: "Approval requested" });
    await userEvent.click(within(approvalCard).getByRole("button", { name: "Open agent" }));
    expect(onOpenSubagent).toHaveBeenCalledWith(runId);
    rendered.rerender(pane("22222222-2222-4222-8222-222222222222"));
    expect(screen.queryByRole("button", { name: "Open agent" })).not.toBeInTheDocument();
  });
});

describe("a helper's request in its own thread", () => {
  it("drops the card from the parent's stack once the question was answered in the helper's thread", async () => {
    // One host: both cards read the parent thread's same pending question.
    let questions = [question];
    const api: ChildRunInteractionsClient = {
      session: vi.fn(async () => ({ session: { status: "running" }, questions }) as never),
      decideApproval: vi.fn(),
      answerQuestion: vi.fn(async () => {
        questions = [];
        return {
          kind: "question-answered",
          question: { ...question, status: "answered" },
        } as never;
      }),
    };
    render(
      <>
        <div aria-label="Parent thread" role="group">
          <ChildRunRequests
            client={api}
            threadId={threadId}
            entries={entries}
            disconnected={false}
          />
        </div>
        <div aria-label="Helper thread" role="group">
          <ChildRunRequests
            client={api}
            threadId={threadId}
            entries={entries}
            disconnected={false}
          />
        </div>
      </>,
    );
    const parent = screen.getByRole("group", { name: "Parent thread" });
    const helper = screen.getByRole("group", { name: "Helper thread" });
    expect(await within(parent).findByText("Which parser?")).toBeVisible();

    await userEvent.click(await within(helper).findByRole("radio", { name: "Strict" }));
    await userEvent.click(within(helper).getByRole("button", { name: "Submit" }));

    expect(api.answerQuestion).toHaveBeenCalledExactlyOnceWith(threadId, {
      questionId: "question-1",
      answer: "Strict",
    });
    await waitFor(
      () =>
        expect(
          within(parent).queryByRole("region", { name: "Requests from agents" }),
        ).not.toBeInTheDocument(),
      { timeout: 4_000 },
    );
  });
});
