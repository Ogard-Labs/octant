import {
  decodeThreadPendingRequest,
  decodeUtcTimestamp,
  decodeWindowId,
  MAX_PENDING_REQUESTS,
  APPROVAL_ANSWERS_READ,
  type PendingRequest,
  type ProductSurfaceSettings,
  isThreadPendingRequest,
} from "@octant/contracts";
import {
  decodeWaitingAsk,
  PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  PENDING_REQUEST_DECISIONS_MEDIA_TYPE,
  DecisionSuggestion,
  PENDING_REQUEST_QUESTION_FILES_MEDIA_TYPE,
  PENDING_REQUEST_SERVICE_OFFERS_MEDIA_TYPE,
  TurnDecisionReview,
  WORKFLOW_QUESTIONS_READ,
  WorkflowQuestionPendingRequest,
  type WaitingAsk,
} from "@octant/contracts/pending-requests";
import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { defaultShellSettings } from "@octant/domain";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import {
  folderlessThreadStandsInProject,
  windowReachesPromptThread,
} from "./extensions/pairedDeviceApprovalAuthority";
import { ExtensionToolApprovalService } from "./extensions/extensionToolApprovalService";
import { createPendingRequestRouteHandler } from "./pendingRequestRoutes";
import { PendingRequestService, type PendingRequestSources } from "./pendingRequestService";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "./routineHostScope";
import { waitingAsksFrom } from "./waitingAsks";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000801");
const projectId = "00000000-0000-4000-8000-000000000901";

const workApproval = decodeThreadPendingRequest({
  mode: "work",
  kind: "approval",
  projectId,
  threadId: "00000000-0000-4000-8000-000000000902",
  threadTitle: "Quarterly report",
  text: "Run `bun install`.",
  requestedAt: "2026-10-06T08:02:00.000Z",
  answer: { requestId: "00000000-0000-4000-8000-000000000903", expectedVersion: 1 },
});
const codeApproval = decodeThreadPendingRequest({
  mode: "code",
  kind: "approval",
  projectId,
  threadId: "00000000-0000-4000-8000-000000000904",
  threadTitle: "Fix the parser",
  text: "Allow `bun test`?",
  requestedAt: "2026-10-06T08:01:00.000Z",
  answer: {
    threadId: "00000000-0000-4000-8000-000000000904",
    checkoutId: "00000000-0000-4000-8000-000000000905",
    approvalId: "00000000-0000-4000-8000-000000000906",
  },
});
const folderlessQuestion = decodeThreadPendingRequest({
  mode: "chat",
  kind: "question",
  threadId: "00000000-0000-4000-8000-000000000907",
  threadTitle: "Trip plan",
  text: "How should I proceed?",
  options: [{ label: "Yes" }, { label: "No" }],
  requestedAt: "2026-10-06T08:03:00.000Z",
  answer: {
    threadId: "00000000-0000-4000-8000-000000000907",
    expectedVersion: 3,
    turnId: "00000000-0000-4000-8000-000000000908",
    attemptId: "00000000-0000-4000-8000-000000000909",
    requestId: "q-first",
  },
});

const toolAsk = decodeWaitingAsk({
  kind: "tool-approval",
  askId: "00000000-0000-4000-8000-000000000911",
  mode: "work",
  projectId,
  threadId: "00000000-0000-4000-8000-000000000902",
  threadTitle: "Quarterly report",
  requestedAt: "2026-10-06T08:05:00.000Z",
  text: "Run search_issues from Linear?",
  inPlace: true,
});
const chatSignIn = decodeWaitingAsk({
  kind: "browser-sign-in",
  askId: "00000000-0000-4000-8000-000000000912",
  mode: "chat",
  threadId: "00000000-0000-4000-8000-000000000907",
  threadTitle: "Trip plan",
  requestedAt: "2026-10-06T08:04:00.000Z",
  text: "Sign in at https://example.com",
});

const workChildApproval = decodeThreadPendingRequest({
  mode: "work",
  kind: "child-approval",
  projectId,
  threadId: "00000000-0000-4000-8000-000000000902",
  threadTitle: "Quarterly report",
  child: {
    runId: "00000000-0000-4000-8000-000000000a01",
    role: "research",
    task: "Collect the figures.",
  },
  text: "Run `bun install`.",
  requestedAt: "2026-10-06T08:04:00.000Z",
});
const codeChildQuestion = decodeThreadPendingRequest({
  mode: "code",
  kind: "child-question",
  projectId,
  threadId: "00000000-0000-4000-8000-000000000904",
  threadTitle: "Fix the parser",
  child: {
    runId: "00000000-0000-4000-8000-000000000a02",
    role: "review",
    task: "Review the parser change.",
  },
  text: "Which fixture should I use?",
  requestedAt: "2026-10-06T08:00:10.000Z",
});

const codeDecision = decodeThreadPendingRequest({
  mode: "code",
  kind: "decision",
  projectId,
  threadId: "00000000-0000-4000-8000-000000000910",
  threadTitle: "Ship the parser",
  text: "Open the pull request now?",
  options: [
    { label: "Open it", recommended: true },
    { label: "Wait", recommended: false },
  ],
  requestedAt: "2026-10-06T08:00:30.000Z",
  answer: {
    threadId: "00000000-0000-4000-8000-000000000910",
    checkoutId: "00000000-0000-4000-8000-000000000911",
    operationId: "00000000-0000-4000-8000-000000000912",
  },
});

const workflowQuestion = Schema.decodeUnknownSync(WorkflowQuestionPendingRequest)({
  kind: "workflow-question",
  requestId: "q-ship",
  runId: "00000000-0000-4000-8000-000000000c01",
  attempt: 1,
  workflow: "ship-release",
  projectId,
  mode: "code",
  step: "confirm",
  title: "Ship the release?",
  choices: [{ value: "ship" }, { value: "hold", requireReason: true }],
  requestedAt: "2026-10-06T08:06:00.000Z",
  deadline: "2026-10-06T09:06:00.000Z",
});

describe("pending request route", () => {
  it("one parser keeps the media type and the thread filter beside every known read word", async () => {
    const answers = decodeThreadPendingRequest({
      ...codeApproval,
      answers: { reason: true, session: "offered" },
    });
    const { route } = fixture({
      code: [answers],
      work: [],
      chat: [],
      workflowQuestions: [workflowQuestion],
    });
    const both = `reads=${APPROVAL_ANSWERS_READ}&reads=${WORKFLOW_QUESTIONS_READ}`;
    const read = async (search: string) => {
      const sent = request(search);
      sent.headers.set("accept", PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE);
      const response = await route(sent);
      return { status: response?.status, body: await response?.json() };
    };
    const everything = await read(`?${both}`);
    expect(everything.status).toBe(200);
    expect(everything.body.requests).toEqual([answers, workflowQuestion]);
    const narrowed = await read(`?threadId=${String(answers.threadId)}&${both}`);
    expect(narrowed.body.requests).toEqual([answers]);
    const questionsOnly = await read(`?reads=${WORKFLOW_QUESTIONS_READ}`);
    expect(questionsOnly.body.requests).toEqual([
      expect.not.objectContaining({ answers: expect.anything() }),
      workflowQuestion,
    ]);
    for (const refused of [
      "?reads=unknown",
      `?reads=${WORKFLOW_QUESTIONS_READ}&reads=${WORKFLOW_QUESTIONS_READ}`,
      `?reads=${WORKFLOW_QUESTIONS_READ}&windowId=${String(windowId)}`,
    ]) {
      expect((await read(refused)).status).toBe(400);
    }
  });

  it("a thread-filtered read drops threadless questions before its limit", async () => {
    const many = Array.from({ length: MAX_PENDING_REQUESTS }, (_, index) =>
      Schema.decodeUnknownSync(WorkflowQuestionPendingRequest)({
        ...workflowQuestion,
        requestId: `q-${index}`,
        requestedAt: new Date(Date.UTC(2026, 9, 6, 7, 0, index)).toISOString(),
      }),
    );
    const { route } = fixture({
      work: [],
      code: [],
      chat: [folderlessQuestion],
      workflowQuestions: many,
    });
    const response = await route(
      request(`?threadId=${String(folderlessQuestion.threadId)}&reads=${WORKFLOW_QUESTIONS_READ}`),
    );
    expect(await response?.json()).toEqual({ requests: [folderlessQuestion], truncated: false });
  });

  it("an older reader never receives the kind, and an agent's grant is never shown it", async () => {
    const { route, sources } = fixture({
      work: [],
      code: [],
      chat: [],
      workflowQuestions: [workflowQuestion],
    });
    expect(await (await route(request()))?.json()).toEqual({ requests: [], truncated: false });
    const asAgent = request(`?reads=${WORKFLOW_QUESTIONS_READ}`);
    bindPrincipalRouteContext(asAgent, {
      principal: createRemoteDevicePrincipal({
        hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
        deviceId: "22222222-2222-4222-8222-222222222222" as DeviceId,
        credentialGeneration: 1,
        origin: "octant-agent-access",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
        admittedBy: "host-person",
      }),
      scopeId: decodeWindowId("22222222-2222-4222-8222-222222222222"),
    });
    expect((await (await route(asAgent))?.json()).requests).toEqual([]);
    expect(sources.workflowQuestions).not.toHaveBeenCalled();
    const asked = await (await route(request(`?reads=${WORKFLOW_QUESTIONS_READ}`)))?.json();
    expect(asked.requests).toEqual([workflowQuestion]);
  });

  it("lists no workflow question whose mode is switched off", async () => {
    const { route } = fixture({
      work: [],
      code: [],
      chat: [],
      workflowQuestions: [{ ...workflowQuestion, mode: "work" }],
      settings: { ...defaultShellSettings(), folderThreadsEnabled: false },
    });
    const body = await (await route(request(`?reads=${WORKFLOW_QUESTIONS_READ}`)))?.json();
    expect(body.requests).toEqual([]);
  });

  it("exposes a pending Chat question's file options only to a reader that can display them", async () => {
    const managed = decodeThreadPendingRequest({
      ...folderlessQuestion,
      attachmentKinds: ["text", "image"],
      imageMediaTypes: ["image/jpeg"],
      questionnaire: {
        questions: [
          {
            id: "q",
            prompt: "Example?",
            selection: "single",
            options: [{ id: "a", label: "Default" }],
          },
        ],
      },
    });
    const { route } = fixture({ chat: [managed], work: [], code: [] });
    const old = request();
    old.headers.set("accept", PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE);
    expect(await (await route(old))?.text()).not.toMatch(/attachmentKinds|imageMediaTypes/);
    const current = request();
    current.headers.set("accept", PENDING_REQUEST_QUESTION_FILES_MEDIA_TYPE);
    expect(await (await route(current))?.json()).toMatchObject({ requests: [managed] });
  });

  it("keeps offer rows readable by old windows and sends the host-run marker only on opt-in", async () => {
    const offer = decodeWaitingAsk({
      ...chatSignIn,
      kind: "service-offer",
      text: "Generate an image?",
    });
    const offerHostRun = "00000000-0000-4000-8000-000000000913";
    const { route } = fixture({ asks: [offer], offerHostRun });
    expect(await (await route(request()))?.json()).toMatchObject({
      asks: [{ ...offer, kind: "image-offer" }],
    });
    const upgraded = request();
    upgraded.headers.set("accept", PENDING_REQUEST_SERVICE_OFFERS_MEDIA_TYPE);
    expect(await (await route(upgraded))?.json()).toMatchObject({
      asks: [offer],
      offerHostRun,
    });
  });

  it("says what an approval approves only to a client that asks for it, so an older one still reads the list", async () => {
    const levelChange = decodeThreadPendingRequest({ ...codeApproval, approves: "level-change" });
    const toolCall = decodeThreadPendingRequest({ ...workApproval, approves: "tool-call" });
    const { route } = fixture({ code: [levelChange], work: [toolCall], chat: [] });
    const subjects = request();
    subjects.headers.set("accept", PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE);
    expect((await (await route(subjects))?.json()).requests).toEqual([levelChange, toolCall]);
    const offers = request();
    offers.headers.set("accept", PENDING_REQUEST_SERVICE_OFFERS_MEDIA_TYPE);
    for (const older of [request(), offers]) {
      const { requests } = await (await route(older))?.json();
      expect(requests).toEqual([codeApproval, workApproval]);
    }
  });

  it("offers Allow for this session to every reader that asked for it, and never to an agent", async () => {
    const answers = { reason: true, session: "offered" } as const;
    const code = decodeThreadPendingRequest({ ...codeApproval, answers });
    const work = decodeThreadPendingRequest({ ...workApproval, answers });
    const { route } = fixture({ code: [code], work: [work], chat: [] });
    const read = async (search: string, agent = false) => {
      const sent = request(search);
      sent.headers.set("accept", PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE);
      if (agent) bindAgent(sent);
      const response = await route(sent);
      return { status: response?.status, body: await response?.json() };
    };
    const asked = await read("?reads=approval-answers");
    expect(asked.status).toBe(200);
    expect(asked.body.requests).toEqual([code, work]);
    const narrowed = await read(`?threadId=${String(code.threadId)}&reads=approval-answers`);
    expect(narrowed.body.requests).toEqual([code]);
    expect((await read("")).body.requests).toEqual([codeApproval, workApproval]);
    const agent = await read("?reads=approval-answers", true);
    expect(agent.body.requests).toHaveLength(2);
    for (const item of agent.body.requests) expect(item).not.toHaveProperty("answers");
    expect((await read("?reads=approval-answers&reads=approval-answers")).status).toBe(400);
  });

  it("lists a finished turn's decision for a local window, oldest first among requests", async () => {
    const { route } = fixture({ code: [codeApproval, codeDecision] });
    const response = await route(request());
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      requests: [codeDecision, codeApproval, workApproval, folderlessQuestion],
      truncated: false,
    });
  });

  it("returns history and suggestions only to an opted-in person and keeps live requests ahead of the history cap", async () => {
    const older = decodeThreadPendingRequest({ ...codeDecision, historical: true });
    const folderlessSuggestions = vi.fn(() => [suggestion()]);
    const reviewFor = vi.fn(() => undefined);
    const { route } = fixture({
      code: Array.from({ length: MAX_PENDING_REQUESTS }, () => older),
      folderlessSuggestions,
      reviews: { reviewFor },
    });
    const ordinary = await (await route(request()))?.json();
    expect(ordinary.requests).toHaveLength(2);
    expect(ordinary).not.toHaveProperty("suggestions");
    expect(folderlessSuggestions).not.toHaveBeenCalled();
    const list = request();
    list.headers.set("accept", PENDING_REQUEST_DECISIONS_MEDIA_TYPE);
    const body = await (await route(list))?.json();
    expect(body.truncated).toBe(true);
    expect(body.requests).toHaveLength(MAX_PENDING_REQUESTS);
    expect(body.requests.slice(0, 2)).toEqual([workApproval, folderlessQuestion]);
    expect(body.requests[2]).toEqual(older);
    expect(body.suggestions).toEqual([suggestion()]);
    expect(reviewFor).not.toHaveBeenCalled();
    const agent = request();
    agent.headers.set("accept", PENDING_REQUEST_DECISIONS_MEDIA_TYPE);
    bindAgent(agent);
    const denied = await (await route(agent))?.json();
    expect(denied.requests).toHaveLength(2);
    expect(denied).not.toHaveProperty("suggestions");
    expect(folderlessSuggestions).toHaveBeenCalledOnce();
  });

  it("gives the person's window what waits in a Project it has not opened, to read and snooze but not to answer", async () => {
    const approval = decodeThreadPendingRequest({
      ...codeApproval,
      approves: "tool-call",
      answers: { reason: true },
      canRememberForProject: true,
    });
    const question = decodeThreadPendingRequest({
      mode: "code",
      kind: "question",
      projectId,
      threadId: "00000000-0000-4000-8000-000000000904",
      threadTitle: "Fix the parser",
      text: "Which layout?",
      options: [{ label: "Grid" }, { label: "List" }],
      requestedAt: "2026-10-06T08:02:00.000Z",
      answer: {
        threadId: "00000000-0000-4000-8000-000000000904",
        checkoutId: "00000000-0000-4000-8000-000000000905",
        requestId: "q-layout",
      },
    });
    let opened = false;
    const record = vi.fn();
    const reviewFor = vi.fn(() => ({ status: "pending" as const }));
    const { route } = fixture({
      work: [],
      reviews: { reviewFor },
      deferrals: { read: () => undefined, record },
      codeRead: (history) => {
        const rows = [approval, question, codeDecision];
        if (opened) return rows;
        for (const row of rows) history?.onUnopened?.(row);
        return history?.onUnopened === undefined ? [] : rows;
      },
    });
    const read = async (accept = PENDING_REQUEST_DECISIONS_MEDIA_TYPE) => {
      const req = request("?reads=approval-answers");
      req.headers.set("accept", accept);
      return (await route(req))?.json();
    };
    const list = await read();
    const byKind = (kind: string, from = list) =>
      from.requests.find((row: PendingRequest) => row.kind === kind && row.mode === "code");
    expect(byKind("approval")).toMatchObject({
      text: approval.text,
      threadTitle: "Fix the parser",
    });
    for (const field of ["approves", "answers", "canRememberForProject"])
      expect(byKind("approval")).not.toHaveProperty(field);
    expect(byKind("question")).toMatchObject({ text: "Which layout?", options: [] });
    expect(list.answerInThread).toEqual(
      expect.arrayContaining([byKind("question").deferralKey, byKind("decision").deferralKey]),
    );
    expect(list.answerInThread).toHaveLength(2);
    // Nothing in a Project nobody opened is sent on for a second opinion.
    expect(reviewFor).not.toHaveBeenCalled();
    // Only the read the person's own window opts into finds them.
    expect((await read("application/json")).requests).not.toContainEqual(
      expect.objectContaining({ mode: "code" }),
    );
    const agent = request();
    agent.headers.set("accept", PENDING_REQUEST_DECISIONS_MEDIA_TYPE);
    bindAgent(agent);
    expect((await (await route(agent))?.json()).requests).not.toContainEqual(
      expect.objectContaining({ mode: "code" }),
    );

    const snooze = new Request("http://127.0.0.1/api/pending-requests/defer", {
      method: "POST",
      headers: { "content-type": "application/json", "x-octant-window-capability": capability },
      body: JSON.stringify({
        key: byKind("question").deferralKey,
        threadId: question.threadId,
        until: "2099-01-01T00:00:00.000Z",
      }),
    });
    expect((await route(snooze))?.status).toBe(200);
    expect(record).toHaveBeenCalledOnce();

    // Opened, the same question is whole, under the key its snooze was kept by.
    opened = true;
    const whole = await read();
    expect(whole).not.toHaveProperty("answerInThread");
    expect(byKind("question", whole)).toMatchObject({
      deferralKey: byKind("question").deferralKey,
      options: [{ label: "Grid" }, { label: "List" }],
    });
    expect(byKind("approval", whole)).toMatchObject({ approves: "tool-call" });
  });

  it("authorizes each attention change against the current thread and never resolves a live question", async () => {
    const closed = new Set<string>();
    const resolve = vi.fn(({ key }: { key: string }) => {
      closed.add(key);
    });
    const record = vi.fn();
    const older = decodeThreadPendingRequest({ ...codeDecision, historical: true });
    const { route } = fixture({
      code: [older],
      folderlessSuggestions: () => [suggestion()],
      deferrals: { resolved: (key) => closed.has(key), resolve, read: () => undefined, record },
    });
    const read = async () => {
      const req = request();
      req.headers.set("accept", PENDING_REQUEST_DECISIONS_MEDIA_TYPE);
      return (await route(req))?.json();
    };
    const post = async (change: unknown, agent = false) => {
      const req = new Request("http://127.0.0.1/api/pending-requests/defer", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify(change),
      });
      if (agent) bindAgent(req);
      return (await route(req))?.status;
    };
    const list = await read();
    const decision = list.requests.find((r: PendingRequest) => r.kind === "decision");
    const question = list.requests.find((r: PendingRequest) => r.kind === "question");
    const change = { key: decision.deferralKey, threadId: decision.threadId, outcome: "answered" };
    expect(await post(change, true)).toBe(403);
    expect(await post({ ...change, threadId: question.threadId })).toBe(409);
    expect(await post({ ...change, threadId: question.threadId, key: question.deferralKey })).toBe(
      409,
    );
    expect(await post({ ...change, answer: "Do it" })).toBe(400);
    expect(resolve).not.toHaveBeenCalled();
    expect(await post(change)).toBe(200);
    expect(await post(change)).toBe(409);
    expect((await read()).requests.map((r: PendingRequest) => r.kind)).toEqual([
      "approval",
      "question",
    ]);
    const row = suggestion();
    const target = { key: row.deferralKey, threadId: row.threadId };
    expect(await post({ ...target, until: "2099-01-01T00:00:00.000Z" })).toBe(200);
    expect(record).toHaveBeenCalledOnce();
    expect(await post({ ...target, outcome: "dismissed" })).toBe(200);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(await read()).not.toHaveProperty("suggestions");
  });

  it("shows a reviewed decision with its second opinion, under a stable decision key", async () => {
    const review = Schema.decodeUnknownSync(TurnDecisionReview)({
      status: "reviewed",
      providerInstanceId: "00000000-0000-4000-8000-000000000b01",
      modelId: "gpt-5",
      providerName: "Reviewer account",
      backs: "Wait",
      reason: "The change is not reviewed yet.",
      reviewedAt: "2026-10-06T08:10:00.000Z",
    });
    const reviewFor = vi.fn((_key: string, _decision: unknown) => review);
    const { route } = fixture({ code: [codeDecision], reviews: { reviewFor } });
    const body = await (await route(request()))?.json();
    const listed = body.requests.find((r: PendingRequest) => r.kind === "decision");
    expect(listed.review).toEqual(review);
    expect(reviewFor).toHaveBeenCalledWith(
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.objectContaining({ kind: "decision" }),
    );
    // Only a decision is reviewed; an approval carries no review.
    expect(body.requests.filter((r: PendingRequest) => "review" in r)).toHaveLength(1);
  });

  it("lists a decision without a review while no second opinion is chosen", async () => {
    const { route } = fixture({ code: [codeDecision], reviews: { reviewFor: () => undefined } });
    const body = await (await route(request()))?.json();
    expect(body.requests.some((r: PendingRequest) => "review" in r)).toBe(false);
  });

  it("lists a waiting subagent beside the requests it works under, without a way to answer it", async () => {
    const { route, sources } = fixture({ children: [workChildApproval, codeChildQuestion] });
    const body = await (await route(request()))?.json();
    expect(body.requests).toEqual([
      codeChildQuestion,
      codeApproval,
      workApproval,
      folderlessQuestion,
      workChildApproval,
    ]);
    expect(body.requests[0]).not.toHaveProperty("answer");
    expect(body.requests[0]).not.toHaveProperty("options");
    expect(sources.children).toHaveBeenCalledWith({
      kind: "local-window",
      scopeId: windowId,
      principal: expect.objectContaining({ kind: "local-window", windowId: String(windowId) }),
    });
  });

  it("lists the agent's own approval beside the requests it works under, without a way to answer it, and not for a mode that is switched off", async () => {
    const leadApproval = decodeThreadPendingRequest({
      mode: "work",
      kind: "lead-approval",
      projectId,
      threadId: "00000000-0000-4000-8000-000000000902",
      threadTitle: "Quarterly report",
      text: "edit: summary.md",
      requestedAt: "2026-10-06T08:00:00.000Z",
    });
    const { route } = fixture({ children: [leadApproval] });
    const body = await (await route(request()))?.json();
    expect(body.requests[0]).toEqual(leadApproval);
    expect(body.requests[0]).not.toHaveProperty("answer");

    const off = fixture({
      settings: { ...defaultShellSettings(), folderThreadsEnabled: false },
      children: [leadApproval],
    });
    const hidden = await (await off.route(request()))?.json();
    expect(hidden.requests.map((entry: { kind: string }) => entry.kind)).not.toContain(
      "lead-approval",
    );
  });

  it("lists no subagent row for a mode that is switched off", async () => {
    const { route } = fixture({
      settings: { ...defaultShellSettings(), folderThreadsEnabled: false },
      children: [workChildApproval, codeChildQuestion],
    });
    const body = await (await route(request()))?.json();
    expect(body.requests.map((entry: { kind: string }) => entry.kind)).toEqual([
      "child-question",
      "approval",
      "question",
    ]);
  });

  it("lists for a device the host's own person paired what its own scope could answer, asks included", async () => {
    const { route, sources } = fixture({ code: [codeDecision], asks: [toolAsk] });
    const deviceScope = decodeWindowId("22222222-2222-4222-8222-222222222222");
    const remote = new Request("http://127.0.0.1/api/pending-requests");
    const principal = createRemoteDevicePrincipal({
      hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
      deviceId: "22222222-2222-4222-8222-222222222222" as DeviceId,
      credentialGeneration: 1,
      origin: "https://octant.example",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
      admittedBy: "host-person",
    });
    bindPrincipalRouteContext(remote, {
      principal,
      scopeId: deviceScope,
    });
    const response = await route(remote);
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body.requests.map((entry: PendingRequest) => entry.kind)).toContain("decision");
    expect(body.asks).toEqual([toolAsk]);
    // Each source is asked as the device, never as a window of the host.
    expect(sources.work).toHaveBeenCalledWith(deviceScope);
    expect(sources.code).toHaveBeenCalledWith(deviceScope);
    expect(sources.asks).toHaveBeenCalledWith(
      {
        kind: "person-paired-device",
        scopeId: deviceScope,
        principal,
      },
      true,
    );
    expect(sources.children).toHaveBeenCalledWith({
      kind: "person-paired-device",
      scopeId: deviceScope,
      principal,
    });
  });

  it("lists every other waiting ask oldest first, and none from a mode that is off", async () => {
    const { route, sources } = fixture({ asks: [toolAsk, chatSignIn] });
    const body = await (await route(request()))?.json();
    expect(body.asks).toEqual([chatSignIn, toolAsk]);
    expect(sources.asks).toHaveBeenCalledWith(
      {
        kind: "local-window",
        scopeId: windowId,
        principal: expect.objectContaining({ kind: "local-window", windowId: String(windowId) }),
      },
      true,
    );
    const workOff = fixture({
      asks: [toolAsk, chatSignIn],
      settings: { ...defaultShellSettings(), folderThreadsEnabled: false },
    });
    expect((await (await workOff.route(request()))?.json()).asks).toEqual([chatSignIn]);
  });

  it("lists a folderless turn's MCP prompt the host raised with no window to every local window, which answers it once", async () => {
    const folderlessThreadId = "00000000-0000-4000-8000-000000000921";
    const approvalId = "00000000-0000-4000-8000-000000000922";
    let folderlessThread: { lifecycle: string; projectId?: string } | undefined = {
      lifecycle: "active",
    };
    const approvals = new ExtensionToolApprovalService({
      uuid: () => approvalId,
      now: () => Date.parse("2026-10-06T08:06:00.000Z"),
      isHostScope: isRoutineHostScope,
      threadAuthorityIsCurrent: (thread, project) =>
        thread === folderlessThreadId && folderlessThreadStandsInProject(folderlessThread, project),
      windowCanReachThread: (_scope, thread, project) =>
        windowReachesPromptThread(
          { threadId: thread, projectId: project },
          {
            readThreadWithoutFolder: (id) =>
              id === folderlessThreadId ? folderlessThread : undefined,
            readProject: () => undefined,
            windowDrivesProjectThread: () => false,
          },
        ),
    });
    const { route } = fixture({
      work: [],
      code: [],
      chat: [],
      asksFor: (reader) =>
        waitingAsksFrom(
          {
            toolApprovals: approvals.list(reader),
            browserApprovals: [],
            memoryProposals: [],
            routineProposals: [],
            serviceOffers: [],
            threadSecrets: [],
          },
          (id) =>
            id === folderlessThreadId && folderlessThread?.lifecycle === "active"
              ? { mode: "chat", title: "Morning digest" }
              : undefined,
        ),
    });
    // What the Chat resolver hands a usage-limit retry's tool call: the host's
    // own scope, since no window sent the turn.
    const call = approvals.request({
      windowId: ROUTINE_HOST_SCOPE_ID,
      threadId: folderlessThreadId,
      extensionId: "00000000-0000-4000-8000-000000000923",
      packageId: "00000000-0000-4000-8000-000000000924",
      componentId: "linear",
      serverName: "Linear",
      providerToolName: "plugin__linear__search_issues",
      mcpToolName: "search_issues",
      inputJson: '{"q":"open"}',
    });

    const body = await (await route(request()))?.json();
    expect(body.asks).toEqual([
      {
        kind: "tool-approval",
        askId: approvalId,
        mode: "chat",
        threadId: folderlessThreadId,
        threadTitle: "Morning digest",
        requestedAt: "2026-10-06T08:06:00.000Z",
        text: "Run search_issues from Linear?",
        detail: '{"q":"open"}',
      },
    ]);
    // The card the row opens carries the same prompt, unrememberable.
    expect(approvals.list({ kind: "local-window", scopeId: windowId })).toEqual([
      expect.objectContaining({ approvalId, threadId: folderlessThreadId, rememberable: false }),
    ]);

    const answer = { approvalId: body.asks[0].askId, decision: "approved" } as const;
    expect(approvals.decide({ kind: "local-window", scopeId: windowId }, answer)).toBe(true);
    await expect(call).resolves.toBe(true);
    expect(approvals.decide({ kind: "local-window", scopeId: windowId }, answer)).toBe(false);
    expect(await (await route(request()))?.json()).not.toHaveProperty("asks");

    // Archived while it waits, nobody can answer the next one, and it is released.
    const withdrawn = approvals.request({
      windowId: ROUTINE_HOST_SCOPE_ID,
      threadId: folderlessThreadId,
      extensionId: "00000000-0000-4000-8000-000000000923",
      packageId: "00000000-0000-4000-8000-000000000924",
      componentId: "linear",
      serverName: "Linear",
      providerToolName: "plugin__linear__search_issues",
      mcpToolName: "search_issues",
      inputJson: "{}",
    });
    folderlessThread = { lifecycle: "archived" };
    expect(approvals.list({ kind: "local-window", scopeId: windowId })).toEqual([]);
    approvals.withdrawThread(folderlessThreadId);
    await expect(withdrawn).resolves.toBe(false);
  });

  it("says nothing of asks when none wait, so the list reads as it always did", async () => {
    const { route } = fixture();
    expect(await (await route(request()))?.json()).not.toHaveProperty("asks");
  });

  it("lists the window's Work, Code, and Chat requests, oldest waiting first", async () => {
    const { route, sources } = fixture();
    const response = await route(request());
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      requests: [codeApproval, workApproval, folderlessQuestion],
      truncated: false,
    });
    expect(sources.work).toHaveBeenCalledWith(windowId);
    expect(sources.code).toHaveBeenCalledWith(windowId);
  });

  it("asks a disabled mode for nothing and lists nothing from it", async () => {
    const { route, sources } = fixture({
      settings: {
        ...defaultShellSettings(),
        textThreadsEnabled: false,
        folderThreadsEnabled: false,
      },
    });
    const response = await route(request());
    expect(await response?.json()).toEqual({ requests: [codeApproval], truncated: false });
    expect(sources.work).not.toHaveBeenCalled();
    expect(sources.chat).not.toHaveBeenCalled();
  });

  it("signals a partial read when only waiting asks overflow", async () => {
    const asks = Array.from({ length: MAX_PENDING_REQUESTS + 1 }, () => toolAsk);
    const { route } = fixture({ asks, work: [], code: [], chat: [] });
    const body = await (await route(request()))?.json();
    expect(body.truncated).toBe(true);
    expect(body.asks).toHaveLength(MAX_PENDING_REQUESTS);
  });

  it("keeps the oldest requests and says so when more are waiting than one read carries", async () => {
    const many = Array.from({ length: MAX_PENDING_REQUESTS + 2 }, (_, index) =>
      decodeThreadPendingRequest({
        ...workApproval,
        requestedAt: new Date(Date.UTC(2026, 9, 6, 8, 0, index)).toISOString(),
        answer: { requestId: "00000000-0000-4000-8000-000000000903", expectedVersion: index + 1 },
      }),
    ).reverse();
    const { route } = fixture({ work: many, code: [], chat: [] });
    const body = await (await route(request()))?.json();
    expect(body.truncated).toBe(true);
    expect(body.requests).toHaveLength(MAX_PENDING_REQUESTS);
    expect(body.requests[0].requestedAt).toBe("2026-10-06T08:00:00.000Z");
  });

  it("reads one thread's requests whole, narrowed before the cap, however many wait elsewhere", async () => {
    const elsewhere = Array.from({ length: MAX_PENDING_REQUESTS + 2 }, (_, index) =>
      decodeThreadPendingRequest({
        ...workApproval,
        requestedAt: new Date(Date.UTC(2026, 9, 6, 7, 0, index)).toISOString(),
        answer: { requestId: "00000000-0000-4000-8000-000000000903", expectedVersion: index + 1 },
      }),
    );
    const { route } = fixture({
      work: elsewhere,
      code: [codeApproval],
      chat: [folderlessQuestion],
    });
    const whole = await (await route(request()))?.json();
    expect(whole.truncated).toBe(true);
    expect(whole.requests).not.toContainEqual(folderlessQuestion);
    const response = await route(request(`?threadId=${String(folderlessQuestion.threadId)}`));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ requests: [folderlessQuestion], truncated: false });
  });

  it("refuses a read without the window capability", async () => {
    const { route, sources } = fixture();
    const response = await route(new Request("http://127.0.0.1/api/pending-requests"));
    expect(response?.status).toBe(401);
    expect(sources.code).not.toHaveBeenCalled();
  });

  it("refuses a read that is not on loopback", async () => {
    const { route } = fixture();
    const response = await route(
      new Request("http://192.168.1.20/api/pending-requests", {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(response?.status).toBe(400);
  });

  it("lists for a device the host's own person paired under the device's own scope, and refuses an unproved device and an unproved pairing", async () => {
    const { route, sources } = fixture();
    const deviceScope = decodeWindowId("22222222-2222-4222-8222-222222222222");
    const fromDevice = (admittedBy?: "host-person" | "hub-roster") => {
      const remote = new Request("http://127.0.0.1/api/pending-requests");
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
          deviceId: "22222222-2222-4222-8222-222222222222" as DeviceId,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: deviceScope,
      });
      return remote;
    };
    for (const restricted of [undefined, "hub-roster"] as const) {
      expect((await route(fromDevice(restricted)))?.status).toBe(403);
    }
    expect(sources.work).not.toHaveBeenCalled();
    expect(sources.code).not.toHaveBeenCalled();
    expect(sources.chat).not.toHaveBeenCalled();

    expect((await route(fromDevice("host-person")))?.status).toBe(200);
    expect(sources.code).toHaveBeenCalledWith(deviceScope);
  });

  it("refuses a caller that names a window or any other parameter", async () => {
    const { route } = fixture();
    for (const query of [
      `?windowId=${String(windowId)}`,
      `?threadId=${String(folderlessQuestion.threadId)}&windowId=${String(windowId)}`,
      `?threadId=${String(folderlessQuestion.threadId)}&threadId=x`,
      "?threadId=../x",
    ]) {
      expect((await route(request(query)))?.status).toBe(400);
    }
  });

  it("drops a request from the next read once its mode no longer lists it", async () => {
    const work = [workApproval];
    const { route } = fixture({ work, code: [], chat: [] });
    expect(await (await route(request()))?.json()).toMatchObject({ requests: [workApproval] });
    work.length = 0;
    expect(await (await route(request()))?.json()).toMatchObject({ requests: [] });
  });

  it("fails the read rather than leave out a mode it could not read", async () => {
    const { route } = fixture({
      code: async () => {
        throw new Error("checkout authority unavailable");
      },
    });
    const response = await route(request());
    expect(response?.status).toBe(503);
    expect(await response?.json()).toEqual({
      code: "unavailable",
      message: "Pending requests are unavailable.",
    });
  });
});

function suggestion() {
  return Schema.decodeUnknownSync(DecisionSuggestion)({
    mode: "chat",
    threadId: folderlessQuestion.threadId,
    threadTitle: folderlessQuestion.threadTitle,
    requestedAt: folderlessQuestion.requestedAt,
    sourceTurnId: "00000000-0000-4000-8000-000000000917",
    sourceOffset: 6,
    text: "Should we go?",
    excerpt: "Done. Should we go?",
    deferralKey: "b".repeat(64),
  });
}

function bindAgent(req: Request) {
  const deviceId = "22222222-2222-4222-8222-222222222222";
  bindPrincipalRouteContext(req, {
    principal: createRemoteDevicePrincipal({
      hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
      deviceId: deviceId as DeviceId,
      credentialGeneration: 1,
      origin: "octant-agent-access",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
      admittedBy: "host-person",
    }),
    scopeId: decodeWindowId(deviceId),
  });
}

function request(search = ""): Request {
  return new Request(`http://127.0.0.1/api/pending-requests${search}`, {
    headers: { "x-octant-window-capability": capability },
  });
}

function fixture(
  options: {
    readonly deferrals?: PendingRequestSources["deferrals"];
    readonly reviews?: PendingRequestSources["reviews"];
    readonly folderlessSuggestions?: PendingRequestSources["folderlessSuggestions"];
    readonly settings?: ProductSurfaceSettings;
    readonly work?: ReadonlyArray<PendingRequest>;
    readonly code?: ReadonlyArray<PendingRequest> | (() => Promise<ReadonlyArray<PendingRequest>>);
    /** The Code list as this read asks for it; wins over `code`. */
    readonly codeRead?: (
      history: Parameters<PendingRequestSources["code"]>[1],
    ) => ReadonlyArray<PendingRequest>;
    readonly chat?: ReadonlyArray<PendingRequest>;
    readonly children?: ReadonlyArray<PendingRequest>;
    readonly asks?: ReadonlyArray<WaitingAsk>;
    /** The asks each reader is listed, from the holding services; wins over `asks`. */
    readonly asksFor?: NonNullable<PendingRequestSources["asks"]>;
    readonly offerHostRun?: string;
    readonly workflowQuestions?: ReadonlyArray<WorkflowQuestionPendingRequest>;
  } = {},
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const code = options.code;
  const sources = {
    ...(options.deferrals === undefined ? {} : { deferrals: options.deferrals }),
    ...(options.reviews === undefined ? {} : { reviews: options.reviews }),
    ...(options.offerHostRun === undefined ? {} : { offerHostRun: options.offerHostRun }),
    readSettings: () => options.settings ?? defaultShellSettings(),
    work: vi.fn(async () => [...(options.work ?? [workApproval])]),
    code: vi.fn(
      async (_window: unknown, history?: Parameters<PendingRequestSources["code"]>[1]) =>
        options.codeRead?.(history) ??
        (typeof code === "function" ? await code() : (code ?? [codeApproval])),
    ),
    chat: vi.fn(() => options.chat ?? [folderlessQuestion]),
    ...(options.folderlessSuggestions === undefined
      ? {}
      : { folderlessSuggestions: options.folderlessSuggestions }),
    children: vi.fn(async () => options.children ?? []),
    asks: vi.fn(options.asksFor ?? (() => options.asks ?? [])),
    workflowQuestions: vi.fn(async () => options.workflowQuestions ?? []),
  } satisfies PendingRequestSources;
  const route = createPendingRequestRouteHandler({
    service: new PendingRequestService(sources),
    windowAuthorityStore: store,
    now: () => 1,
  });
  return { route, sources };
}

it("defers the exact question across windows and replay without answering it", async () => {
  const records: Array<{ key: string; until: string | null }> = [];
  const questions = [folderlessQuestion];
  const source = {
    readSettings: defaultShellSettings,
    work: async () => [workApproval],
    code: async () => [],
    children: async () => [],
    chat: () => questions,
    now: () => Date.parse("2026-10-06T09:00:00Z"),
    deferrals: {
      read: (key: string) => records.filter((r) => r.key === key).at(-1)?.until ?? undefined,
      record: (r: { key: string; until: string | null }) => {
        records.push(r);
      },
    },
  };
  const service = new PendingRequestService(source);
  const key =
    (await service.list(windowId)).requests.find((r) => r.kind === "question")?.deferralKey ??
    "missing";
  const change = { key, until: decodeUtcTimestamp("2026-10-06T10:00:00.000Z") };
  expect(await service.defer(windowId, change, () => true)).toBe(true);
  expect(questions).toEqual([folderlessQuestion]);
  expect(
    (
      await new PendingRequestService(source).list(
        decodeWindowId("00000000-0000-4000-8000-000000000802"),
      )
    ).requests.find((r) => r.kind === "question")?.deferredUntil,
  ).toBe(change.until);
  expect(await service.defer(windowId, { ...change, until: null }, () => true)).toBe(true);
  expect(
    (await service.list(windowId)).requests.find((r) => r.kind === "question")?.deferredUntil,
  ).toBeUndefined();
  expect(await service.defer(windowId, change, () => false)).toBe(false);
  questions.length = 0;
  expect(await service.defer(windowId, change, () => true)).toBe(false);
  expect((await service.list(windowId)).requests).toEqual([workApproval]);
});

it("authenticates question deferral, refuses approval keys and never calls an answer path", async () => {
  const record = vi.fn();
  const { route } = fixture({ deferrals: { read: () => undefined, record } });
  const list = await (await route(request()))?.json();
  const question = list.requests.find((r: PendingRequest) => r.kind === "question");
  const send = (body: unknown, token = capability) =>
    route(
      new Request("http://127.0.0.1/api/pending-requests/defer", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": token },
        body: JSON.stringify(body),
      }),
    );
  const change = { key: question.deferralKey, until: "2099-01-01T00:00:00.000Z" };
  expect((await send(change, "wrong"))?.status).toBe(401);
  expect((await send({ ...change, answer: "Yes" }))?.status).toBe(400);
  expect((await send({ ...change, key: "a".repeat(64) }))?.status).toBe(409);
  expect(record).not.toHaveBeenCalled();
  expect((await send(change))?.status).toBe(200);
  expect(record).toHaveBeenCalledExactlyOnceWith(change, {
    kind: "local-user",
    actorId: "00000000-0000-4000-8000-000000000002",
  });

  // A device the host's own person paired defers as a local window does, and
  // the journal names the device.
  const deviceId = "00000000-0000-4000-8000-0000000008d1";
  const paired = new Request("http://127.0.0.1/api/pending-requests/defer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(change),
  });
  bindPrincipalRouteContext(paired, {
    principal: { kind: "remote-device", deviceId, admittedBy: "host-person" } as never,
    scopeId: deviceId as never,
  });
  expect((await route(paired))?.status).toBe(200);
  expect(record).toHaveBeenLastCalledWith(change, {
    kind: "remote-device",
    actorId: deviceId,
    deviceId,
  });
});

it("keeps deferral bound to the current choices and access in every answerable mode", async () => {
  const workQuestion = decodeThreadPendingRequest({
    ...workApproval,
    kind: "question",
    options: [{ label: "Yes" }],
  });
  const codeQuestion = decodeThreadPendingRequest({
    ...codeApproval,
    kind: "question",
    options: [{ label: "Yes" }],
    answer: {
      threadId: codeApproval.threadId,
      checkoutId: "00000000-0000-4000-8000-000000000905",
      requestId: "00000000-0000-4000-8000-000000000906",
    },
  });
  for (const question of [folderlessQuestion, workQuestion, codeQuestion]) {
    const record = vi.fn();
    let available = [question];
    const source = {
      readSettings: defaultShellSettings,
      work: async () => available.filter((r) => r.mode === "work"),
      code: async () => available.filter((r) => r.mode === "code"),
      chat: () => available.filter((r) => r.mode === "chat"),
      children: async () => [],
      deferrals: { read: () => undefined, record },
    };
    const service = new PendingRequestService(source);
    const key =
      (await service.list(windowId)).requests.filter(isThreadPendingRequest)[0]?.deferralKey ??
      "missing";
    const change = { key, until: decodeUtcTimestamp("2099-01-01T00:00:00.000Z") };
    expect(await service.defer(windowId, change, () => true)).toBe(true);
    available = [decodeThreadPendingRequest({ ...question, options: [{ label: "Changed" }] })];
    expect(await service.defer(windowId, change, () => true)).toBe(false);
    available = [];
    expect(await service.defer(windowId, change, () => true)).toBe(false);
    expect(record).toHaveBeenCalledTimes(1);
  }
});

it("defers a decision by the turn that asked it and brings it back with its deferral", async () => {
  const decision = decodeThreadPendingRequest({
    mode: "code",
    kind: "decision",
    projectId,
    threadId: "00000000-0000-4000-8000-000000000904",
    threadTitle: "Fix the parser",
    text: "Open the pull request now?",
    options: [{ label: "Open it", recommended: true }],
    requestedAt: "2026-10-06T08:05:00.000Z",
    answer: {
      threadId: "00000000-0000-4000-8000-000000000904",
      checkoutId: "00000000-0000-4000-8000-000000000905",
      operationId: "00000000-0000-4000-8000-000000000a02",
    },
  });
  const untilByKey = new Map<string, string>();
  const service = new PendingRequestService({
    readSettings: defaultShellSettings,
    work: async () => [],
    code: async () => [decision],
    children: async () => [],
    chat: () => [],
    deferrals: {
      read: (key: string) => untilByKey.get(key),
      record: (change: { key: string; until: string | null }) => {
        if (change.until === null) untilByKey.delete(change.key);
        else untilByKey.set(change.key, change.until);
      },
    },
  });
  const listed = (await service.list(windowId)).requests.filter(isThreadPendingRequest)[0];
  const key = listed?.deferralKey ?? "missing";
  expect(listed?.deferredUntil).toBeUndefined();
  const until = decodeUtcTimestamp("2099-01-01T00:00:00.000Z");
  expect(await service.defer(windowId, { key, until }, () => true)).toBe(true);
  expect(
    (await service.list(windowId)).requests.filter(isThreadPendingRequest)[0]?.deferredUntil,
  ).toBe(until);
  expect(await service.defer(windowId, { key: "a".repeat(64), until }, () => true)).toBe(false);
});
