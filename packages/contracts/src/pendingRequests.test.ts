import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { decodeHostAnswer } from "./hostAnswer";
import {
  DecisionReviewRecorded,
  decodePendingRequest,
  decodePendingRequestList,
  MAX_PENDING_REQUESTS,
  PendingRequestList,
} from "./pendingRequests";

const ids = {
  project: "22222222-2222-4222-8222-222222222222",
  folderThread: "33333333-3333-4333-8333-333333333333",
  workRequest: "11111111-1111-4111-8111-111111111111",
  checkoutThread: "44444444-4444-4444-8444-444444444444",
  otherCheckoutThread: "44444444-4444-4444-8444-444444444445",
  checkout: "55555555-5555-4555-8555-555555555555",
  approval: "66666666-6666-4666-8666-666666666666",
  folderlessThread: "77777777-7777-4777-8777-777777777777",
  turn: "88888888-8888-4888-8888-888888888888",
  attempt: "99999999-9999-4999-8999-999999999999",
  operation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  folderTurn: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  binding: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  childRun: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
} as const;
const requestedAt = "2026-10-06T08:00:00.000Z";

const toolAsk = {
  kind: "tool-approval",
  askId: ids.approval,
  mode: "work",
  projectId: ids.project,
  threadId: ids.folderThread,
  threadTitle: "Quarterly report",
  requestedAt,
  text: "Run search_issues from the Linear server?",
  detail: '{"query":"renewals"}',
  inPlace: true,
} as const;

describe("waiting asks", () => {
  it("lists a waiting ask beside the requests, with what a row shows and how to answer it", () => {
    const list = decodePendingRequestList({ requests: [], truncated: false, asks: [toolAsk] });
    expect(list.asks).toEqual([toolAsk]);
    // A thread filed under no Project, and an ask only its own card can answer.
    expect(
      decodePendingRequestList({
        requests: [],
        truncated: false,
        asks: [
          {
            kind: "browser-sign-in",
            askId: ids.approval,
            mode: "chat",
            threadId: ids.folderlessThread,
            threadTitle: "Trip",
            requestedAt,
            text: "Sign in at https://example.com",
          },
        ],
      }).asks?.[0]?.inPlace,
    ).toBeUndefined();
  });

  it("still decodes a list from a host that lists no asks", () => {
    expect(decodePendingRequestList({ requests: [], truncated: false }).asks).toBeUndefined();
  });

  it("refuses an ask with a field this build cannot show, inside a lenient host answer", () => {
    const lenient = decodeHostAnswer(PendingRequestList);
    expect(
      lenient({ requests: [], truncated: false, later: 1, asks: [toolAsk] }).asks,
    ).toHaveLength(1);
    expect(() =>
      lenient({ requests: [], truncated: false, asks: [{ ...toolAsk, alsoGrants: "everything" }] }),
    ).toThrow();
  });

  it("refuses an ask of an unknown kind or with text past the row's bound", () => {
    expect(() =>
      decodePendingRequestList({
        requests: [],
        truncated: false,
        asks: [{ ...toolAsk, kind: "payment" }],
      }),
    ).toThrow();
    expect(() =>
      decodePendingRequestList({
        requests: [],
        truncated: false,
        asks: [{ ...toolAsk, text: "x".repeat(301) }],
      }),
    ).toThrow();
  });
});

const workApproval = {
  mode: "work",
  kind: "approval",
  projectId: ids.project,
  threadId: ids.folderThread,
  threadTitle: "Quarterly report",
  text: "Run `bun install`.",
  requestedAt,
  answer: { requestId: ids.workRequest, expectedVersion: 1 },
} as const;

const codeQuestion = {
  mode: "code",
  kind: "question",
  projectId: ids.project,
  threadId: ids.checkoutThread,
  threadTitle: "Fix the parser",
  text: "Which branch should I base this on?",
  options: [{ label: "main" }, { label: "release" }],
  requestedAt,
  answer: { threadId: ids.checkoutThread, checkoutId: ids.checkout, requestId: "question-1" },
} as const;

const folderlessQuestion = {
  mode: "chat",
  kind: "question",
  threadId: ids.folderlessThread,
  threadTitle: "Trip plan",
  text: "How should I proceed?",
  options: [{ label: "Yes", description: "Book it now." }, { label: "No" }],
  requestedAt,
  answer: {
    threadId: ids.folderlessThread,
    expectedVersion: 4,
    turnId: ids.turn,
    attemptId: ids.attempt,
    requestId: "q-first",
  },
} as const;

const codeDecision = {
  mode: "code",
  kind: "decision",
  projectId: ids.project,
  threadId: ids.checkoutThread,
  threadTitle: "Fix the parser",
  text: "The fix is ready. Should I open the pull request now?",
  options: [
    { label: "Open it", recommended: true },
    { label: "Wait for review", recommended: false },
  ],
  requestedAt,
  answer: { threadId: ids.checkoutThread, checkoutId: ids.checkout, operationId: ids.operation },
} as const;

const childApproval = {
  mode: "code",
  kind: "child-approval",
  projectId: ids.project,
  threadId: ids.checkoutThread,
  threadTitle: "Fix the parser",
  child: {
    runId: ids.childRun,
    role: "research",
    task: "Find where the parser drops trailing commas.",
    providerName: "Local model",
    modelId: "gpt-5",
  },
  text: "Run `bun test`.",
  requestedAt,
} as const;

const childQuestion = {
  ...childApproval,
  mode: "work",
  kind: "child-question",
  threadId: ids.folderThread,
  text: "Which fixture should I use?",
} as const;

const workDecision = {
  mode: "work",
  kind: "decision",
  projectId: ids.project,
  threadId: ids.folderThread,
  threadTitle: "Quarterly report",
  text: "Which chart should lead the summary?",
  options: [{ label: "Revenue", recommended: true }],
  requestedAt,
  answer: {
    threadId: ids.folderThread,
    turnId: ids.folderTurn,
    authority: {
      hostId: "local",
      projectId: ids.project,
      bindingRevisionId: ids.binding,
      workingDirectory: ".",
      confinementPosture: "project-root-confined",
      providerInstanceId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      modelId: "gpt-5",
    },
  },
} as const;

describe("pending request contract", () => {
  it("carries a decision from Code and Work with what each mode's send command takes", () => {
    const list = decodePendingRequestList({
      requests: [codeDecision, workDecision],
      truncated: false,
    });
    expect(list.requests.map((request) => `${request.mode}:${request.kind}`)).toEqual([
      "code:decision",
      "work:decision",
    ]);
  });

  it("refuses a decision without exactly one recommended option", () => {
    expect(() =>
      decodePendingRequest({
        ...codeDecision,
        options: codeDecision.options.map((option) => ({ ...option, recommended: false })),
      }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({
        ...codeDecision,
        options: codeDecision.options.map((option) => ({ ...option, recommended: true })),
      }),
    ).toThrow();
  });

  it("bounds a decision's ask, its options, and their length", () => {
    expect(() => decodePendingRequest({ ...codeDecision, text: "x".repeat(111) })).toThrow();
    expect(() => decodePendingRequest({ ...codeDecision, options: [] })).toThrow();
    expect(() =>
      decodePendingRequest({
        ...codeDecision,
        options: ["a", "b", "c", "d", "e"].map((label, index) => ({
          label,
          recommended: index === 0,
        })),
      }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({
        ...workDecision,
        options: [{ label: "y".repeat(61), recommended: true }],
      }),
    ).toThrow();
  });

  it("carries a decision's why, urgency and option details, and bounds them", () => {
    const rich = decodePendingRequest({
      ...codeDecision,
      why: "Releasing tonight reaches customers before the weekend.",
      urgent: true,
      options: [
        { label: "Open it", recommended: true, detail: "Rollback is ready in five minutes" },
        { label: "Wait for review", recommended: false },
      ],
    });
    expect(rich.kind === "decision" && rich.why).toBe(
      "Releasing tonight reaches customers before the weekend.",
    );
    expect(() => decodePendingRequest({ ...codeDecision, why: "w".repeat(241) })).toThrow();
    expect(() => decodePendingRequest({ ...workDecision, urgent: "yes" })).toThrow();
    expect(() =>
      decodePendingRequest({
        ...workDecision,
        options: [{ label: "Revenue", recommended: true, detail: "d".repeat(81) }],
      }),
    ).toThrow();
  });

  it("carries who asked and a second opinion, and refuses an unknown review status or a multi-line reason", () => {
    const instance = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const reviewed = {
      status: "reviewed",
      providerInstanceId: instance,
      modelId: "gpt-5",
      backs: "Wait for review",
      reason: "The change touches the parser.",
      reviewedAt: requestedAt,
    } as const;
    const item = decodePendingRequest({
      ...codeDecision,
      askedBy: { providerInstanceId: instance, modelId: "claude-sonnet" },
      review: reviewed,
    });
    expect(item.kind === "decision" && item.review).toEqual(reviewed);
    for (const status of ["pending", "withheld", "failed", "not-allowed"] as const) {
      expect(decodePendingRequest({ ...workDecision, review: { status } })).toMatchObject({
        review: { status },
      });
    }
    expect(() => decodePendingRequest({ ...codeDecision, review: { status: "maybe" } })).toThrow();
    expect(() =>
      decodePendingRequest({ ...codeDecision, review: { ...reviewed, reason: "a\nb" } }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({ ...codeDecision, review: { ...reviewed, reason: "r".repeat(101) } }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({ ...codeDecision, review: { status: "pending", extra: true } }),
    ).toThrow();
  });

  it("journals only an outcome of a known kind under a decision key", () => {
    const record = {
      key: "a".repeat(64),
      providerInstanceId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      modelId: "gpt-5",
      reviewedAt: requestedAt,
      outcome: { kind: "reviewed", backs: "Open it", reason: "It is ready." },
    };
    const decode = Schema.decodeUnknownSync(DecisionReviewRecorded, { onExcessProperty: "error" });
    expect(decode(record)).toEqual(record);
    expect(() => decode({ ...record, outcome: { kind: "unreached" } })).toThrow();
    expect(() => decode({ ...record, key: "short" })).toThrow();
    expect(() => decode({ ...record, extra: 1 })).toThrow();
  });

  it("refuses a decision whose send handle names another thread or mode", () => {
    expect(() =>
      decodePendingRequest({
        ...codeDecision,
        answer: { ...codeDecision.answer, threadId: ids.otherCheckoutThread },
      }),
    ).toThrow();
    expect(() => decodePendingRequest({ ...codeDecision, mode: "chat" })).toThrow();
  });

  it("carries a request from each mode with the handle its answer command takes", () => {
    const list = decodePendingRequestList({
      requests: [
        workApproval,
        codeQuestion,
        folderlessQuestion,
        {
          mode: "code",
          kind: "approval",
          projectId: ids.project,
          threadId: ids.checkoutThread,
          threadTitle: "Fix the parser",
          text: "Allow `bun test`?",
          requestedAt,
          answer: {
            threadId: ids.checkoutThread,
            checkoutId: ids.checkout,
            approvalId: ids.approval,
          },
        },
      ],
      truncated: false,
    });
    expect(list.requests.map((request) => `${request.mode}:${request.kind}`)).toEqual([
      "work:approval",
      "code:question",
      "chat:question",
      "code:approval",
    ]);
  });

  it("names the site a Code Browser ask waits on, and only on a Code approval", () => {
    const browserAsk = {
      mode: "code",
      kind: "approval",
      projectId: ids.project,
      threadId: ids.checkoutThread,
      threadTitle: "Fix the docs site",
      text: "Allow this thread to use an isolated browser session at https://example.com?",
      browserOrigin: "https://example.com",
      requestedAt,
      answer: { threadId: ids.checkoutThread, checkoutId: ids.checkout, approvalId: ids.approval },
    } as const;
    expect(decodePendingRequest(browserAsk)).toMatchObject({
      browserOrigin: "https://example.com",
    });
    expect(() => decodePendingRequest({ ...browserAsk, browserOrigin: " " })).toThrow();
    expect(() =>
      decodePendingRequest({ ...codeQuestion, browserOrigin: "https://example.com" }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({ ...workApproval, browserOrigin: "https://example.com" }),
    ).toThrow();
  });

  it("says whether a Code or Work approval approves one tool call or a move into or out of Plan, and only on an approval", () => {
    const codeApproval = {
      mode: "code",
      kind: "approval",
      projectId: ids.project,
      threadId: ids.checkoutThread,
      threadTitle: "Fix the parser",
      text: "Claude asks to plan first.",
      requestedAt,
      answer: { threadId: ids.checkoutThread, checkoutId: ids.checkout, approvalId: ids.approval },
    } as const;
    for (const approves of ["tool-call", "level-change"] as const) {
      expect(decodePendingRequest({ ...workApproval, approves })).toMatchObject({ approves });
      expect(decodePendingRequest({ ...codeApproval, approves })).toMatchObject({ approves });
    }
    expect(decodePendingRequest(workApproval)).not.toHaveProperty("approves");
    expect(() => decodePendingRequest({ ...codeApproval, approves: "everything" })).toThrow();
    expect(() => decodePendingRequest({ ...codeQuestion, approves: "tool-call" })).toThrow();
  });

  it("keeps a Work request as sanitized as the Work record it came from", () => {
    expect(() =>
      decodePendingRequest({ ...workApproval, text: "Open /Users/me/.ssh/id" }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({ ...workApproval, text: "See https://example.com/token" }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({
        ...workApproval,
        kind: "question",
        options: [{ label: "file:secrets" }],
      }),
    ).toThrow();
  });

  it("refuses an answer handle that names another thread", () => {
    expect(() =>
      decodePendingRequest({
        ...codeQuestion,
        answer: { ...codeQuestion.answer, threadId: ids.otherCheckoutThread },
      }),
    ).toThrow();
  });

  it("refuses an approval that carries options or a handle from another mode", () => {
    expect(() => decodePendingRequest({ ...workApproval, options: [{ label: "Yes" }] })).toThrow();
    expect(() => decodePendingRequest({ ...folderlessQuestion, kind: "approval" })).toThrow();
    expect(() =>
      decodePendingRequest({ ...workApproval, answer: { ...workApproval.answer, extra: true } }),
    ).toThrow();
  });

  it("lists a waiting subagent's approval and question with no handle to answer them", () => {
    const list = decodePendingRequestList({
      requests: [childApproval, childQuestion],
      truncated: false,
    });
    expect(list.requests.map((request) => `${request.mode}:${request.kind}`)).toEqual([
      "code:child-approval",
      "work:child-question",
    ]);
    expect(decodePendingRequest({ ...childQuestion, requestId: "child-q-2" })).toMatchObject({
      kind: "child-question",
      requestId: "child-q-2",
    });
    expect(() => decodePendingRequest({ ...childQuestion, requestId: " " })).toThrow();
  });

  it("refuses a subagent row that carries an answer, options, or a run detail it was not given", () => {
    expect(() =>
      decodePendingRequest({
        ...childApproval,
        answer: {
          threadId: ids.checkoutThread,
          checkoutId: ids.checkout,
          approvalId: ids.approval,
        },
      }),
    ).toThrow();
    expect(() => decodePendingRequest({ ...childQuestion, options: [{ label: "Yes" }] })).toThrow();
    expect(() =>
      decodePendingRequest({ ...childApproval, child: { ...childApproval.child, extra: true } }),
    ).toThrow();
  });

  it("lists no subagent for a text thread, which has no Agents tab to answer in", () => {
    expect(() => decodePendingRequest({ ...childApproval, mode: "chat" })).toThrow();
  });

  it("bounds a subagent row's task and text", () => {
    const task = (length: number) => ({ ...childApproval.child, task: "t".repeat(length) });
    expect(() => decodePendingRequest({ ...childApproval, child: task(201) })).toThrow();
    expect(decodePendingRequest({ ...childApproval, child: task(200) })).toMatchObject({
      kind: "child-approval",
    });
    expect(() => decodePendingRequest({ ...childApproval, text: "x".repeat(2049) })).toThrow();
    expect(decodePendingRequest({ ...childApproval, text: "x".repeat(2048) })).toMatchObject({
      kind: "child-approval",
    });
    expect(() => decodePendingRequest({ ...childApproval, text: " " })).toThrow();
  });

  it("keeps a subagent row's text to its parent mode's own bounds and sanitization", () => {
    // Code counts bytes, as a Code approval summary does.
    expect(() => decodePendingRequest({ ...childApproval, text: "é".repeat(1025) })).toThrow();
    expect(
      decodePendingRequest({ ...childApproval, kind: "child-question", text: "x".repeat(8192) }),
    ).toMatchObject({ kind: "child-question" });
    // Work refuses a path or URL and anything past a Work request's length.
    expect(() =>
      decodePendingRequest({ ...childQuestion, text: "Edit /Users/me/notes.md?" }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({ ...childQuestion, text: "Open https://example.com?" }),
    ).toThrow();
    expect(() => decodePendingRequest({ ...childQuestion, text: "x".repeat(2001) })).toThrow();
    expect(decodePendingRequest({ ...childQuestion, text: "x".repeat(2000) })).toMatchObject({
      kind: "child-question",
    });
  });

  it("refuses a Work subagent row whose task names a path or URL, and shows a Code task as written", () => {
    const workTask = (task: string) => ({ ...childQuestion.child, task });
    expect(() =>
      decodePendingRequest({
        ...childQuestion,
        child: workTask("Summarise /Users/me/clients/acme/report.xlsx"),
      }),
    ).toThrow();
    expect(() =>
      decodePendingRequest({
        ...childQuestion,
        child: workTask("Read https://example.com/private"),
      }),
    ).toThrow();
    expect(
      decodePendingRequest({ ...childQuestion, child: workTask("Summarise the client report") }),
    ).toMatchObject({ kind: "child-question" });
    expect(
      decodePendingRequest({
        ...childApproval,
        child: { ...childApproval.child, task: "Fix /src/parser.ts" },
      }),
    ).toMatchObject({ kind: "child-approval" });
  });

  it("lists the lead's own harness approval in any mode, with no handle to answer it", () => {
    const leadApproval = {
      mode: "chat",
      kind: "lead-approval",
      threadId: ids.folderThread,
      threadTitle: "Plan the trip",
      text: "web-fetch: the travel guide",
      requestedAt,
    } as const;
    const list = decodePendingRequestList({
      requests: [
        leadApproval,
        { ...leadApproval, mode: "work", projectId: ids.project },
        { ...leadApproval, mode: "code", projectId: ids.project, lostInRestart: true },
      ],
      truncated: false,
    });
    expect(list.requests.map((request) => `${request.mode}:${request.kind}`)).toEqual([
      "chat:lead-approval",
      "work:lead-approval",
      "code:lead-approval",
    ]);
    expect(() => decodePendingRequest({ ...leadApproval, answer: workApproval.answer })).toThrow();
    expect(() => decodePendingRequest({ ...leadApproval, options: [{ label: "Yes" }] })).toThrow();
    expect(() => decodePendingRequest({ ...leadApproval, lostInRestart: false })).toThrow();
  });

  it("keeps a lead approval row's text to its mode's own bounds and sanitization", () => {
    const leadApproval = {
      mode: "work",
      kind: "lead-approval",
      projectId: ids.project,
      threadId: ids.folderThread,
      threadTitle: "Quarterly report",
      text: "edit: summary.md",
      requestedAt,
    } as const;
    expect(() =>
      decodePendingRequest({ ...leadApproval, text: "edit: /Users/me/notes.md" }),
    ).toThrow();
    expect(() => decodePendingRequest({ ...leadApproval, text: " " })).toThrow();
    expect(() =>
      decodePendingRequest({ ...leadApproval, mode: "code", text: "é".repeat(1025) }),
    ).toThrow();
    expect(
      decodePendingRequest({ ...leadApproval, mode: "code", text: "edit: /src/parser.ts" }),
    ).toMatchObject({ kind: "lead-approval" });
  });

  it("lists a Work lead's own question with no handle to answer it, in Work only", () => {
    const leadQuestion = {
      mode: "work",
      kind: "lead-question",
      projectId: ids.project,
      threadId: ids.folderThread,
      threadTitle: "Quarterly report",
      text: "Which quarter should the summary cover?",
      requestedAt,
    } as const;
    expect(decodePendingRequest(leadQuestion)).toEqual(leadQuestion);
    expect(() => decodePendingRequest({ ...leadQuestion, answer: workApproval.answer })).toThrow();
    expect(() => decodePendingRequest({ ...leadQuestion, options: [{ label: "Q3" }] })).toThrow();
    expect(() => decodePendingRequest({ ...leadQuestion, lostInRestart: true })).toThrow();
    // A Code lead's question is a Code question and a Chat lead's is a Chat
    // question, each with its own answer handle; neither is listed this way.
    expect(() => decodePendingRequest({ ...leadQuestion, mode: "code" })).toThrow();
    expect(() => decodePendingRequest({ ...leadQuestion, mode: "chat" })).toThrow();
    const { projectId: _projectId, ...unfiled } = leadQuestion;
    expect(() => decodePendingRequest(unfiled)).toThrow();
    expect(() =>
      decodePendingRequest({ ...leadQuestion, text: "Update /Users/me/report.md?" }),
    ).toThrow();
  });

  it("bounds the list and requires the truncation flag", () => {
    expect(() => decodePendingRequestList({ requests: [workApproval] })).toThrow();
    expect(() =>
      decodePendingRequestList({
        requests: Array.from({ length: MAX_PENDING_REQUESTS + 1 }, () => workApproval),
        truncated: true,
      }),
    ).toThrow();
  });

  it("lists a workflow question that belongs to a run and refuses one that names a thread", () => {
    const question = {
      kind: "workflow-question",
      requestId: "q-ship",
      runId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      attempt: 1,
      workflow: "ship-release",
      projectId: ids.project,
      mode: "code",
      step: "confirm",
      title: "Ship the release?",
      choices: [{ value: "ship" }, { value: "hold", requireReason: true }],
      requestedAt: "2026-10-06T08:00:00.000Z",
    };
    expect(decodePendingRequest(question)).toMatchObject({ kind: "workflow-question" });
    expect(() => decodePendingRequest({ ...question, threadId: ids.checkoutThread })).toThrow();
    expect(() => decodePendingRequest({ ...question, choices: [] })).toThrow();
  });
});
