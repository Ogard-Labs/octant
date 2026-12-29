import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeAgentRunId,
  decodeNativeHarnessSlotCandidate,
  decodeProviderModelId,
  EventActor,
  NATIVE_HARNESS_SESSION_EVENT_NAMES,
  type NativeHarnessInteractionSource,
  type ThreadRoute,
  type Questionnaire,
} from "@octant/contracts";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  awaitsLeadApproval,
  awaitsLeadQuestion,
  leadApprovalFor,
  listLeadApprovalRequests,
  listLeadQuestionRequests,
  type LeadApprovalRowSources,
  type LeadQuestionRowSources,
} from "./leadApprovalAttention";
import { NativeHarnessApprovalStore } from "./nativeHarnessApprovals";
import { registerNativeHarnessEvents } from "./nativeHarnessEvents";
import { NativeHarnessQuestionStore } from "./nativeHarnessQuestions";
import { NativeHarnessSessionStore } from "./nativeHarnessSessionStore";
import { registerToolEffectEvents, ToolEffectLedger } from "../toolEffects/toolEffectLedger";

const directories: string[] = [];
afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop() as string, { recursive: true });
});

const now = "2026-10-16T08:00:00.000Z";
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});
const lead = decodeNativeHarnessSlotCandidate({
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "lead-model",
});
const thread = "00000000-0000-4000-8000-000000000024";
const otherThread = "00000000-0000-4000-8000-000000000025";
const windowId = "00000000-0000-4000-8000-000000000801";
const projectId = "00000000-0000-4000-8000-000000000901";
const child = {
  runId: decodeAgentRunId("00000000-0000-4000-8000-000000000090"),
  providerInstanceId: lead.providerInstanceId,
  modelId: decodeProviderModelId("worker-model"),
} satisfies NativeHarnessInteractionSource;

let counter = 0;
const uuid = () => `aaaaaaaa-aaaa-4aaa-8aaa-${(++counter).toString(16).padStart(12, "0")}`;

function openStores(
  connection: SqliteConnection,
  options: {
    readonly runsInRemoteFolder?: (threadId: string) => boolean;
  } = {},
) {
  const sessions = new NativeHarnessSessionStore({
    journal: new Journal({
      connection,
      registry: registerNativeHarnessEvents(new EventRegistry()),
      projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
      clock: () => now,
    }),
    uuid,
    actor,
    clock: () => now,
    ...(options.runsInRemoteFolder === undefined
      ? {}
      : { runsInRemoteFolder: options.runsInRemoteFolder }),
  });
  const approvals = new NativeHarnessApprovalStore({
    sessions,
    uuid,
    clock: () => now,
  });
  const questions = new NativeHarnessQuestionStore({
    sessions,
    uuid,
    clock: () => now,
  });
  return { sessions, approvals, questions };
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "octant-lead-approval-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const stores = openStores(connection);
  const ask = (
    input: {
      readonly mode?: ThreadRoute;
      readonly threadId?: string;
      readonly summary?: string;
      readonly child?: boolean;
    } = {},
  ) =>
    stores.approvals.ask({
      threadId: input.threadId ?? thread,
      mode: input.mode ?? "work",
      projectId: projectId as never,
      lead,
      toolName: "bash",
      ...(input.child === true ? { source: child } : {}),
      summary: input.summary ?? "bash: bun run test",
      approvalClass: "shell",
    });
  return { ...stores, connection, ask };
}

describe("a pending harness approval needs the person", () => {
  it("marks the thread from the moment the lead asks until any surface answers", async () => {
    const { approvals, sessions, ask } = fixture();
    expect(awaitsLeadApproval({ approvals, sessions }, thread)).toBe(false);
    const outcome = ask();
    expect(awaitsLeadApproval({ approvals, sessions }, thread)).toBe(true);
    expect(awaitsLeadApproval({ approvals, sessions }, otherThread)).toBe(false);
    const pending = sessions.read(thread)?.approvals?.[0];
    expect(approvals.decide(thread, String(pending?.id), "approve")).toBe("decided");
    await expect(outcome).resolves.toBe("approved");
    expect(awaitsLeadApproval({ approvals, sessions }, thread)).toBe(false);
  });

  it("clears when the person denies it or the turn is cancelled", async () => {
    const denied = fixture();
    const deny = denied.ask();
    denied.approvals.decide(
      thread,
      String(denied.sessions.read(thread)?.approvals?.[0]?.id),
      "deny",
    );
    await deny;
    expect(awaitsLeadApproval(denied, thread)).toBe(false);

    const cancelled = fixture();
    const controller = new AbortController();
    const wait = cancelled.approvals.ask({
      threadId: thread,
      mode: "code",
      lead,
      toolName: "bash",
      summary: "bash: ls",
      approvalClass: "shell",
      signal: controller.signal,
    });
    expect(awaitsLeadApproval(cancelled, thread)).toBe(true);
    controller.abort();
    await wait;
    expect(awaitsLeadApproval(cancelled, thread)).toBe(false);
  });

  it("does not count a subagent's approval as the thread's own", () => {
    const { approvals, sessions, ask } = fixture();
    void ask({ child: true });
    expect(awaitsLeadApproval({ approvals, sessions }, thread)).toBe(false);
  });

  it("describes the oldest waiting approval with its mode and Project", () => {
    const { approvals, sessions, ask } = fixture();
    void ask({ mode: "code", summary: "bash: first" });
    void ask({ mode: "code", summary: "bash: second" });
    expect(leadApprovalFor({ approvals, sessions }, thread)).toMatchObject({
      threadId: thread,
      mode: "code",
      projectId,
      lostInRestart: false,
      approval: { summary: "bash: first" },
    });
  });
});

describe("a pending harness approval across a host restart", () => {
  function restarted() {
    const before = fixture();
    void before.ask({ mode: "code" });
    const pendingId = String(before.sessions.read(thread)?.approvals?.[0]?.id);
    const after = openStores(before.connection);
    return { before, after, pendingId };
  }

  it("keeps the thread needing the person, and says the call was lost", () => {
    const { after } = restarted();
    expect(after.sessions.read(thread)?.session.status).toBe("recovery-required");
    expect(leadApprovalFor(after, thread)).toMatchObject({ lostInRestart: true });
    expect(after.approvals.waiting()).toEqual([]);
  });

  it("reads the tool call that was only waiting for it as one that never ran, and as running once it is approved", async () => {
    const before = fixture();
    const turnId = "00000000-0000-4000-8000-000000000026";
    const ledgerOn = () =>
      new ToolEffectLedger({
        journal: new Journal({
          connection: before.connection,
          registry: registerToolEffectEvents(new EventRegistry()),
          projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
          clock: () => now,
        }),
        uuid,
        actor,
        clock: () => now,
      });
    const tools = ledgerOn()
      .forTurn({ threadId: thread, turnId })
      .tools({
        definitions: [{ name: "bash", description: "Shell", inputSchema: { type: "object" } }],
        execute: async () => {
          await before.ask({ mode: "code" });
          // Approved: the command is running when the host stops.
          return new Promise(() => {});
        },
      });
    void tools.execute({ name: "bash", inputJson: "{}", toolCallId: "call-1" });
    await Promise.resolve();

    expect(ledgerOn().certainty(turnId)).toEqual({ kind: "settled" });

    const pending = before.sessions.read(thread)?.approvals?.[0];
    expect(before.approvals.decide(thread, String(pending?.id), "approve")).toBe("decided");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(ledgerOn().certainty(turnId)).toEqual({ kind: "uncertain", toolName: "bash" });
  });

  it("never runs the action on an answer: the approval settles cancelled, not approved", () => {
    const { after, pendingId } = restarted();
    expect(after.approvals.decide(thread, pendingId, "approve")).toBe("lost-in-restart");
    expect(after.sessions.read(thread)?.approvals?.[0]?.status).toBe("cancelled");
    expect(awaitsLeadApproval(after, thread)).toBe(false);
  });

  it("stops needing the person once the session is resumed", () => {
    const { after } = restarted();
    expect(after.sessions.resume(thread)).toBe(true);
    expect(after.sessions.read(thread)?.approvals?.[0]?.status).toBe("expired");
    expect(awaitsLeadApproval(after, thread)).toBe(false);
  });

  it("withdraws what a lead in a remote folder left parked, so no answer reaches its ended turn", () => {
    const before = fixture();
    void before.ask({ mode: "code" });
    // A local checkout thread restarted beside it keeps its lead's approval for
    // the person's resume.
    void before.ask({ mode: "code", threadId: otherThread });
    void before.questions.ask({
      threadId: thread,
      mode: "code",
      lead,
      prompt: "Which report should I update?",
      options: ["Q3", "Q4"],
    });
    const approvalId = String(before.sessions.read(thread)?.approvals?.[0]?.id);
    const questionId = String(before.sessions.read(thread)?.questions[0]?.id);
    const settledEvents = () =>
      before.connection
        .prepare(
          "SELECT COUNT(*) AS count FROM event_journal WHERE aggregate_id = ? AND event_name IN (?, ?)",
        )
        .get(
          thread,
          NATIVE_HARNESS_SESSION_EVENT_NAMES.approvalSettled,
          NATIVE_HARNESS_SESSION_EVENT_NAMES.questionSettled,
        ) as { readonly count: number };

    const inRemoteFolder = { runsInRemoteFolder: (id: string) => id === thread };
    const after = openStores(before.connection, inRemoteFolder);
    expect(after.sessions.read(thread)?.approvals?.[0]?.status).toBe("expired");
    expect(after.sessions.read(thread)?.questions[0]?.status).toBe("expired");
    expect(settledEvents().count).toBe(2);
    expect(leadApprovalFor(after, thread)).toBeUndefined();
    expect(awaitsLeadQuestion(after, thread)).toBe(false);
    expect(after.approvals.decide(thread, approvalId, "approve")).toBe("withdrawn");
    expect(after.questions.answer(thread, questionId, "Q4")).toBe("already-settled");
    expect(after.sessions.read(thread)?.approvals?.[0]?.status).toBe("expired");
    expect(after.sessions.read(otherThread)?.approvals?.[0]?.status).toBe("pending");
    expect(leadApprovalFor(after, otherThread)).toMatchObject({ lostInRestart: true });

    // Replayed again, the withdrawal is already in the journal: nothing more is settled.
    const again = openStores(before.connection, inRemoteFolder);
    expect(again.sessions.read(thread)?.approvals?.[0]?.status).toBe("expired");
    expect(settledEvents().count).toBe(2);
  });

  it("keeps a paused session's live approval needing the person until it is decided", async () => {
    const { approvals, sessions, ask } = fixture();
    const outcome = ask();
    sessions.pause(thread, "paused-by-user", "Paused by the user.");
    expect(leadApprovalFor({ approvals, sessions }, thread)).toMatchObject({
      lostInRestart: false,
    });
    approvals.decide(thread, String(sessions.read(thread)?.approvals?.[0]?.id), "deny");
    await outcome;
    expect(awaitsLeadApproval({ approvals, sessions }, thread)).toBe(false);
  });
});

describe("a lead's own pending harness question needs the person", () => {
  function askQuestion(
    stores: ReturnType<typeof fixture>,
    input: { readonly child?: boolean; readonly signal?: AbortSignal } = {},
  ) {
    return stores.questions.ask({
      threadId: thread,
      mode: "work",
      projectId: projectId as never,
      lead,
      ...(input.child === true ? { source: child } : {}),
      prompt: "Which report should I update?",
      options: ["Q3", "Q4"],
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  }

  it("marks the thread from the moment the lead asks until any surface answers", async () => {
    const stores = fixture();
    expect(awaitsLeadQuestion(stores, thread)).toBe(false);
    const outcome = askQuestion(stores);
    expect(awaitsLeadQuestion(stores, thread)).toBe(true);
    expect(awaitsLeadQuestion(stores, otherThread)).toBe(false);
    // The question stays where it was journaled; nothing copies it elsewhere.
    const pending = stores.sessions.read(thread)?.questions[0];
    expect(pending).toMatchObject({ prompt: "Which report should I update?", status: "pending" });
    expect(stores.questions.answer(thread, String(pending?.id), "Q4")).toBe("answered");
    await expect(outcome).resolves.toMatchObject({ status: "answered", answer: "Q4" });
    expect(awaitsLeadQuestion(stores, thread)).toBe(false);
    expect(stores.sessions.read(thread)?.questions[0]).toMatchObject({
      status: "answered",
      answer: "Q4",
    });
  });

  it("clears when the turn is cancelled", async () => {
    const cancelled = fixture();
    const controller = new AbortController();
    const wait = askQuestion(cancelled, { signal: controller.signal });
    expect(awaitsLeadQuestion(cancelled, thread)).toBe(true);
    controller.abort();
    await expect(wait).resolves.toMatchObject({ status: "cancelled" });
    expect(awaitsLeadQuestion(cancelled, thread)).toBe(false);
  });

  it("does not count a subagent's question as the thread's own", () => {
    const stores = fixture();
    void askQuestion(stores, { child: true });
    expect(awaitsLeadQuestion(stores, thread)).toBe(false);
  });

  it("does not count a question no turn waits on any more, as after a restart", () => {
    const before = fixture();
    void askQuestion(before);
    const after = openStores(before.connection);
    expect(after.sessions.read(thread)?.questions[0]?.status).toBe("pending");
    expect(awaitsLeadQuestion(after, thread)).toBe(false);
  });
});

describe("the rows a window lists for a waiting harness approval", () => {
  function rowSources(
    stores: ReturnType<typeof fixture> | ReturnType<typeof openStores>,
    overrides: Partial<Pick<LeadApprovalRowSources, "threadFacts" | "authorizeThread">> = {},
  ): LeadApprovalRowSources {
    return {
      approvals: stores.approvals,
      sessions: stores.sessions,
      threadFacts: () => ({ title: "Quarterly report", projectId: projectId as never }),
      authorizeThread: ({ windowId: asked }) => {
        expect(asked).toBe(windowId);
        return true;
      },
      ...overrides,
    };
  }

  it("lists the approval with the thread's title and no way to answer it", async () => {
    const stores = fixture();
    void stores.ask({ mode: "code" });
    const requests = await listLeadApprovalRequests(rowSources(stores), windowId);
    const pending = stores.sessions.read(thread)?.approvals?.[0];
    expect(requests).toEqual([
      {
        mode: "code",
        kind: "lead-approval",
        projectId,
        threadId: thread,
        threadTitle: "Quarterly report",
        requestId: String(pending?.id),
        text: "Run a shell command: bun run test",
        requestedAt: now,
      },
    ]);
    expect(requests[0]).not.toHaveProperty("answer");
  });

  it("lists nothing for a subagent's approval, which the subagent rows carry", async () => {
    const stores = fixture();
    void stores.ask({ child: true });
    expect(await listLeadApprovalRequests(rowSources(stores), windowId)).toEqual([]);
  });

  it("names the Project the thread is in now, not the one its session started under", async () => {
    const stores = fixture();
    void stores.ask({ mode: "chat" });
    const moved = "00000000-0000-4000-8000-000000000902";
    const [request] = await listLeadApprovalRequests(
      rowSources(stores, {
        threadFacts: () => ({ title: "Quarterly report", projectId: moved as never }),
        authorizeThread: ({ projectId: asked }) => {
          expect(asked).toBe(moved);
          return true;
        },
      }),
      windowId,
    );
    expect(request).toMatchObject({ mode: "chat", projectId: moved });

    const [unfiled] = await listLeadApprovalRequests(
      rowSources(stores, { threadFacts: () => ({ title: "Quarterly report" }) }),
      windowId,
    );
    expect(unfiled).not.toHaveProperty("projectId");
  });

  it("lists nothing for a window that may not open the thread", async () => {
    const stores = fixture();
    void stores.ask();
    expect(
      await listLeadApprovalRequests(
        rowSources(stores, { authorizeThread: () => false }),
        windowId,
      ),
    ).toEqual([]);
  });

  it("lists nothing for a thread that has no title any more", async () => {
    const stores = fixture();
    void stores.ask();
    expect(
      await listLeadApprovalRequests(
        rowSources(stores, { threadFacts: () => undefined }),
        windowId,
      ),
    ).toEqual([]);
  });

  it("redacts a path or URL from a Work approval, as a Work request does", async () => {
    const stores = fixture();
    void stores.ask({
      mode: "work",
      summary: "edit: /Users/me/report.md from https://example.com/x",
    });
    const [request] = await listLeadApprovalRequests(rowSources(stores), windowId);
    expect(request?.text).toBe(
      "Run a shell command: edit: [redacted path] from [redacted reference]",
    );
  });

  it("marks an approval a restart left behind as lost", async () => {
    const before = fixture();
    void before.ask({ mode: "chat" });
    const after = openStores(before.connection);
    const [request] = await listLeadApprovalRequests(rowSources(after), windowId);
    expect(request).toMatchObject({ kind: "lead-approval", mode: "chat", lostInRestart: true });
  });
});

describe("the rows a window lists for a Work lead's waiting question", () => {
  function askQuestion(
    stores: ReturnType<typeof fixture>,
    input: {
      readonly mode?: ThreadRoute;
      readonly child?: boolean;
      readonly prompt?: string;
      readonly signal?: AbortSignal;
      readonly questionnaire?: Questionnaire;
    } = {},
  ) {
    return stores.questions.ask({
      threadId: thread,
      mode: input.mode ?? "work",
      projectId: projectId as never,
      lead,
      ...(input.child === true ? { source: child } : {}),
      prompt: input.prompt ?? "Which report should I update?",
      ...(input.questionnaire === undefined ? {} : { questionnaire: input.questionnaire }),
      options: ["Q3", "Q4"],
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  }

  function rowSources(
    stores: ReturnType<typeof fixture> | ReturnType<typeof openStores>,
    overrides: Partial<Pick<LeadQuestionRowSources, "threadFacts" | "authorizeThread">> = {},
  ): LeadQuestionRowSources {
    return {
      questions: stores.questions,
      sessions: stores.sessions,
      threadFacts: () => ({ title: "Quarterly report", projectId: projectId as never }),
      authorizeThread: ({ windowId: asked, mode }) => {
        expect(asked).toBe(windowId);
        expect(mode).toBe("work");
        return true;
      },
      ...overrides,
    };
  }

  it("lists the question with the thread's title and no way to answer it, until any surface answers", async () => {
    const stores = fixture();
    const outcome = askQuestion(stores);
    const requests = await listLeadQuestionRequests(rowSources(stores), windowId);
    const pending = stores.sessions.read(thread)?.questions[0];
    expect(requests).toEqual([
      {
        mode: "work",
        kind: "lead-question",
        projectId,
        threadId: thread,
        threadTitle: "Quarterly report",
        requestId: String(pending?.id),
        text: "Which report should I update?",
        requestedAt: now,
      },
    ]);
    expect(requests[0]).not.toHaveProperty("answer");
    expect(requests[0]).not.toHaveProperty("options");
    expect(stores.questions.answer(thread, String(pending?.id), "Q4")).toBe("answered");
    await outcome;
    expect(await listLeadQuestionRequests(rowSources(stores), windowId)).toEqual([]);
  });

  it("carries the lead's question set, with Work's redaction, so the row can say how many questions wait", async () => {
    const stores = fixture();
    void askQuestion(stores, {
      prompt: "Report · Format",
      questionnaire: {
        questions: [
          {
            id: "report",
            header: "Report",
            prompt: "Which report, the one at /srv/reports/q4.md?",
            selection: "single",
            options: [
              { id: "q3", label: "Q3" },
              { id: "q4", label: "Q4" },
            ],
          },
          {
            id: "format",
            header: "Format",
            prompt: "Which format?",
            selection: "single",
            options: [
              { id: "pdf", label: "PDF" },
              { id: "doc", label: "Doc" },
            ],
          },
        ],
      },
    });
    const [row] = await listLeadQuestionRequests(rowSources(stores), windowId);
    expect(row).toMatchObject({
      kind: "lead-question",
      questionnaire: {
        questions: [
          { id: "report", header: "Report", prompt: "Which report, the one at [redacted path]" },
          { id: "format", header: "Format" },
        ],
      },
    });
  });

  it("stops listing it when the turn is cancelled", async () => {
    const cancelled = fixture();
    const controller = new AbortController();
    const wait = askQuestion(cancelled, { signal: controller.signal });
    expect(await listLeadQuestionRequests(rowSources(cancelled), windowId)).toHaveLength(1);
    controller.abort();
    await wait;
    expect(await listLeadQuestionRequests(rowSources(cancelled), windowId)).toEqual([]);
  });

  it("lists nothing for a subagent's question, which the subagent rows carry", async () => {
    const stores = fixture();
    void askQuestion(stores, { child: true });
    expect(await listLeadQuestionRequests(rowSources(stores), windowId)).toEqual([]);
  });

  it("lists nothing for a question no turn waits on any more, as after a restart", async () => {
    const before = fixture();
    void askQuestion(before);
    const after = openStores(before.connection);
    expect(after.sessions.read(thread)?.questions[0]?.status).toBe("pending");
    expect(await listLeadQuestionRequests(rowSources(after), windowId)).toEqual([]);
  });

  it("lists nothing for a Code or Chat lead's question, which those modes list with an answer", async () => {
    const code = fixture();
    void askQuestion(code, { mode: "code" });
    expect(await listLeadQuestionRequests(rowSources(code), windowId)).toEqual([]);
    const chat = fixture();
    void askQuestion(chat, { mode: "chat" });
    expect(await listLeadQuestionRequests(rowSources(chat), windowId)).toEqual([]);
  });

  it("lists nothing for a window that may not open the thread, or a thread with no title", async () => {
    const stores = fixture();
    void askQuestion(stores);
    expect(
      await listLeadQuestionRequests(
        rowSources(stores, { authorizeThread: () => false }),
        windowId,
      ),
    ).toEqual([]);
    expect(
      await listLeadQuestionRequests(
        rowSources(stores, { threadFacts: () => undefined }),
        windowId,
      ),
    ).toEqual([]);
  });

  it("redacts a path or URL from the question, as a Work request does", async () => {
    const stores = fixture();
    void askQuestion(stores, {
      prompt: "Update /Users/me/report.md from https://example.com/x",
    });
    const [request] = await listLeadQuestionRequests(rowSources(stores), windowId);
    expect(request?.text).toBe("Update [redacted path] from [redacted reference]");
  });
});
