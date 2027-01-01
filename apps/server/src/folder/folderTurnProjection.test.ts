import {
  FOLDER_TURN_CAPABILITIES,
  decodeThreadId,
  decodeFolderTurnAccepted,
  decodeFolderTurnRequestId,
  decodeFolderTurnUpdated,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  AGENT_RESULT_STEERED,
  AGENT_RESULT_STEERING_AGGREGATE_TYPE,
} from "../agentRun/agentResultSteeredRecord";
import {
  THREAD_MESSAGE_STEERED,
  THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
} from "../messageQueue/threadMessageSteeredRecord";
import {
  FolderTurnProjection,
  hydrateFolderTurnProjectionFromJournal,
  settleFolderTurnsCutOffByRestart,
} from "./folderTurnProjection";

const ids = {
  request: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  turn: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  thread: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  project: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  binding: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  provider: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  session: "11111111-1111-4111-8111-111111111111",
  run: "22222222-2222-4222-8222-222222222222",
  message: "33333333-3333-4333-8333-333333333333",
} as const;
const now = "2026-08-11T12:00:00.000Z";

const steered = {
  kind: "agent-result-steered",
  threadId: ids.thread,
  turnKey: ids.request,
  delivery: {
    kind: "agent-result",
    runId: ids.run,
    runIds: [ids.run],
    runGenerations: [{ runId: ids.run, generation: 1 }],
  },
  body: "A delegated subagent has finished.",
  steeredAt: now,
} as const;

const steeredMessage = {
  kind: "thread-message-steered",
  mode: "work",
  threadId: ids.thread,
  turnKey: ids.request,
  messageId: ids.message,
  body: "Skip the generated files.",
  steeredAt: now,
} as const;

const rows = [
  {
    globalSequence: 1,
    aggregateType: "work-turn",
    eventName: "thread.folder.turn-accepted@1",
    eventVersion: 1,
    payload: {
      kind: "turn-accepted",
      requestId: ids.request,
      threadId: ids.thread,
      turnId: ids.turn,
      projectId: ids.project,
      authority: {
        hostId: "local",
        projectId: ids.project,
        bindingRevisionId: ids.binding,
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: ids.provider,
        modelId: "gpt-5",
      },
      providerSessionId: ids.session,
      prompt: "Delegate the review",
      capabilities: FOLDER_TURN_CAPABILITIES,
      acceptedAt: now,
    },
  },
  {
    globalSequence: 2,
    aggregateType: AGENT_RESULT_STEERING_AGGREGATE_TYPE,
    eventName: AGENT_RESULT_STEERED,
    eventVersion: 1,
    payload: steered,
  },
  {
    globalSequence: 5,
    aggregateType: THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
    eventName: THREAD_MESSAGE_STEERED,
    eventVersion: 1,
    payload: steeredMessage,
  },
  // The turn ends after the result entered it; the card stays.
  {
    globalSequence: 3,
    aggregateType: "work-turn",
    eventName: "thread.folder.turn-updated@1",
    eventVersion: 1,
    payload: {
      kind: "turn-updated",
      requestId: ids.request,
      threadId: ids.thread,
      turnId: ids.turn,
      status: "completed",
      response: "Done.",
      updatedAt: now,
    },
  },
  // The same delivery read again shows once.
  {
    globalSequence: 4,
    aggregateType: AGENT_RESULT_STEERING_AGGREGATE_TYPE,
    eventName: AGENT_RESULT_STEERED,
    eventVersion: 1,
    payload: steered,
  },
  {
    globalSequence: 6,
    aggregateType: THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
    eventName: THREAD_MESSAGE_STEERED,
    eventVersion: 1,
    payload: steeredMessage,
  },
];

describe("a folder turn's steered child results and messages", () => {
  it("includes a thread in the next child wait read as soon as a provider reports a child", () => {
    const projection = new FolderTurnProjection();
    const accepted = decodeFolderTurnAccepted(rows[0]?.payload);
    projection.apply(accepted);
    expect(projection.hasChildObservations(accepted.threadId)).toBe(false);
    projection.apply(
      decodeFolderTurnUpdated({
        ...rows[3]?.payload,
        childObservations: {
          children: [
            {
              providerInstanceId: ids.provider,
              sessionId: ids.session,
              childAgentId: "reviewer",
              lifecycleStatus: "running",
              latestSummary: "Reviewing",
              firstObservedAt: now,
              updatedAt: now,
              historyStatus: "partial",
              history: [],
            },
          ],
          truncated: false,
        },
      }),
    );
    expect(projection.hasChildObservations(accepted.threadId)).toBe(true);
    const restored = new FolderTurnProjection();
    restored.apply(accepted);
    expect(restored.hasChildObservations(accepted.threadId)).toBe(false);
    restored.restore(projection.snapshotState());
    expect(restored.hasChildObservations(accepted.threadId)).toBe(true);
  });

  it("rebuild onto the turn they entered from the journal, once each", () => {
    const projection = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          rows.filter(
            (row) =>
              row.globalSequence > cursor.afterSequence &&
              (cursor.aggregateType === undefined || row.aggregateType === cursor.aggregateType),
          ),
        projection,
      }),
    ).toBe("ok");

    const turn = projection.lookup(decodeFolderTurnRequestId(ids.request));
    expect(turn?.status).toBe("completed");
    expect(turn?.steeredResults).toEqual([
      { delivery: steered.delivery, body: steered.body, steeredAt: now },
    ]);
    expect(turn?.steeredMessages).toEqual([
      { messageId: ids.message, body: "Skip the generated files.", steeredAt: now },
    ]);
  });

  it("name who sent the turn and each message, with the words apart from what the host put round them", () => {
    const words = "Skip the generated files.";
    const framed = `Message from another thread:\n\n${words}`;
    const sender = {
      kind: "thread",
      threadId: "44444444-4444-4444-8444-444444444444",
      textAt: { start: framed.length - words.length, end: framed.length },
    } as const;
    const [accepted, , message] = rows;
    if (accepted === undefined || message === undefined) throw new Error("Expected both rows");
    const recorded = [
      { ...accepted, payload: { ...accepted.payload, prompt: framed, sender } },
      { ...message, payload: { ...message.payload, body: framed, sender } },
    ];
    const projection = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          recorded.filter(
            (row) =>
              row.globalSequence > cursor.afterSequence &&
              (cursor.aggregateType === undefined || row.aggregateType === cursor.aggregateType),
          ),
        projection,
      }),
    ).toBe("ok");

    const turn = projection.lookup(decodeFolderTurnRequestId(ids.request));
    const read = { kind: "thread", threadId: sender.threadId, text: words };
    expect(turn?.prompt).toBe(framed);
    expect(turn?.sender).toEqual(read);
    expect(turn?.steeredMessages?.[0]?.sender).toEqual(read);
  });

  it("replays loop and stall notice events onto a folder turn and keeps them across settlement", () => {
    const firstRow = rows[0];
    if (firstRow === undefined) throw new Error("Expected accepted row");
    const noticeRows = [
      firstRow,
      {
        globalSequence: 2,
        aggregateType: "work-turn",
        eventName: "thread.folder.turn-loop-noticed@1",
        eventVersion: 1,
        payload: {
          kind: "turn-loop-noticed",
          requestId: ids.request,
          threadId: ids.thread,
          turnId: ids.turn,
          toolName: "octant_read",
          count: 6,
          occurredAt: "2026-10-30T12:01:00.000Z",
        },
      },
      {
        globalSequence: 3,
        aggregateType: "work-turn",
        eventName: "thread.folder.turn-stall-noticed@1",
        eventVersion: 1,
        payload: {
          kind: "turn-stall-noticed",
          requestId: ids.request,
          threadId: ids.thread,
          turnId: ids.turn,
          idleMs: 1_800_000,
          occurredAt: "2026-10-30T12:31:00.000Z",
        },
      },
      {
        globalSequence: 4,
        aggregateType: "work-turn",
        eventName: "thread.folder.turn-loop-stopped@1",
        eventVersion: 1,
        payload: {
          kind: "turn-loop-stopped",
          requestId: ids.request,
          threadId: ids.thread,
          turnId: ids.turn,
          toolName: "octant_read",
          count: 6,
          occurredAt: "2026-10-30T12:32:00.000Z",
        },
      },
      {
        globalSequence: 5,
        aggregateType: "work-turn",
        eventName: "thread.folder.turn-updated@1",
        eventVersion: 1,
        payload: {
          kind: "turn-updated",
          requestId: ids.request,
          threadId: ids.thread,
          turnId: ids.turn,
          status: "cancelled",
          updatedAt: "2026-10-30T12:32:01.000Z",
        },
      },
    ];
    const projection = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          noticeRows.filter(
            (row) =>
              row.globalSequence > cursor.afterSequence &&
              (cursor.aggregateType === undefined || row.aggregateType === cursor.aggregateType),
          ),
        projection,
      }),
    ).toBe("ok");

    const turn = projection.lookup(decodeFolderTurnRequestId(ids.request));
    expect(turn?.status).toBe("cancelled");
    expect(turn?.version).toBe(5);
    expect(turn?.loopNotice).toEqual({
      kind: "turn-loop-stopped",
      toolName: "octant_read",
      count: 6,
      occurredAt: "2026-10-30T12:32:00.000Z",
    });
    expect(turn?.stallNotice).toEqual({
      kind: "turn-stall-noticed",
      idleMs: 1_800_000,
      occurredAt: "2026-10-30T12:31:00.000Z",
    });
  });

  it("ignores stale or duplicate turn events by aggregate version instead of incrementing version", () => {
    const firstRow = rows[0];
    const updateRow = rows[3];
    if (firstRow === undefined || updateRow === undefined) throw new Error("Expected rows");
    const projection = new FolderTurnProjection();

    projection.apply(firstRow.payload as never, { aggregateVersion: 1 });
    projection.apply(firstRow.payload as never, { aggregateVersion: 1 });
    expect(projection.lookup(decodeFolderTurnRequestId(ids.request))?.version).toBe(1);

    projection.apply(updateRow.payload as never, { aggregateVersion: 2 });
    projection.apply(updateRow.payload as never, { aggregateVersion: 2 });
    expect(projection.lookup(decodeFolderTurnRequestId(ids.request))).toMatchObject({
      status: "completed",
      version: 2,
    });
  });

  it("journals restart settlements before mutating in-memory turns so a failed append leaves memory intact, and moves the thread's read position to the settlement", () => {
    const firstRow = rows[0];
    if (firstRow === undefined) throw new Error("Expected accepted row");
    const projection = new FolderTurnProjection();
    projection.apply(firstRow.payload as never, { aggregateVersion: 1 });

    const failed = settleFolderTurnsCutOffByRestart({
      projection,
      journal: {
        append: () => {
          throw new Error("disk full");
        },
      },
      actorId: ids.provider,
      uuid: () => ids.run,
      settledAt: "2026-08-11T12:05:00.000Z",
    });
    expect(failed).toEqual([]);
    expect(projection.lookup(decodeFolderTurnRequestId(ids.request))?.status).toBe("accepted");

    const appended: unknown[] = [];
    const settled = settleFolderTurnsCutOffByRestart({
      projection,
      journal: {
        append: (input) => {
          appended.push(input);
          return { lastSequence: 9 };
        },
      },
      actorId: ids.provider,
      uuid: () => ids.run,
      settledAt: "2026-08-11T12:05:00.000Z",
    });
    expect(appended).toHaveLength(1);
    expect(settled).toHaveLength(1);
    expect(projection.lookup(decodeFolderTurnRequestId(ids.request))).toMatchObject({
      status: "failed",
      version: 2,
    });
    expect(projection.lastSequenceOf(decodeThreadId(ids.thread))).toBe(9);
    expect(projection.turnLastSequenceOf(decodeFolderTurnRequestId(ids.request))).toBe(9);

    const restored = new FolderTurnProjection();
    restored.restore(projection.snapshotState());
    expect(restored.turnLastSequenceOf(decodeFolderTurnRequestId(ids.request))).toBe(9);
  });

  it("sends the person to the workflow run that owns a cut-off turn, and to a new message otherwise", () => {
    const firstRow = rows[0];
    if (firstRow === undefined) throw new Error("Expected accepted row");
    for (const owned of [true, false]) {
      const projection = new FolderTurnProjection();
      projection.apply(firstRow.payload as never, { aggregateVersion: 1 });
      settleFolderTurnsCutOffByRestart({
        projection,
        journal: { append: () => [] as never },
        actorId: ids.provider,
        uuid: () => ids.run,
        settledAt: "2026-08-11T12:05:00.000Z",
        ownedByWorkflowRun: (turn) => owned && String(turn.requestId) === ids.request,
      });
      const message = projection.lookup(decodeFolderTurnRequestId(ids.request))?.failure?.message;
      expect(message).toContain(
        owned ? "Continue it from its workflow run." : "Send a new message to continue.",
      );
    }
  });

  it("marks a turn a restart cut off with a restart cause that says whether it reached its provider", () => {
    const firstRow = rows[0];
    if (firstRow === undefined) throw new Error("Expected accepted row");
    for (const running of [false, true]) {
      const projection = new FolderTurnProjection();
      projection.apply(firstRow.payload as never, { aggregateVersion: 1 });
      if (running) {
        projection.apply(
          {
            kind: "turn-updated",
            requestId: ids.request,
            threadId: ids.thread,
            turnId: ids.turn,
            status: "running",
            updatedAt: now,
          } as never,
          { aggregateVersion: 2 },
        );
      }

      const settled = settleFolderTurnsCutOffByRestart({
        projection,
        journal: { append: () => [] as never },
        actorId: ids.provider,
        uuid: () => ids.run,
        settledAt: "2026-08-11T12:05:00.000Z",
      });

      expect(settled[0]?.reachedRuntime).toBe(running);
      expect(projection.lookup(decodeFolderTurnRequestId(ids.request))?.failure).toMatchObject({
        category: "interrupted",
        cause: running ? "restart" : "restart-before-provider",
      });
    }
  });

  it("clears partial in-memory turn state and fails closed on malformed steered events or scan cap", () => {
    const firstRow = rows[0];
    if (firstRow === undefined) throw new Error("Expected accepted row");
    const projection = new FolderTurnProjection();
    projection.apply(firstRow.payload as never, { aggregateVersion: 1 });

    expect(() =>
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          cursor.afterSequence > 0
            ? []
            : [
                firstRow,
                {
                  globalSequence: 2,
                  aggregateType: AGENT_RESULT_STEERING_AGGREGATE_TYPE,
                  eventName: AGENT_RESULT_STEERED,
                  eventVersion: 1,
                  payload: { kind: "agent-result-steered", malformed: true },
                },
              ],
        projection,
      }),
    ).toThrow();
    expect(projection.lookup(decodeFolderTurnRequestId(ids.request))).toBeUndefined();

    projection.apply(firstRow.payload as never, { aggregateVersion: 1 });
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          Array.from({ length: 2 }, (_unused, index) => ({
            ...firstRow,
            globalSequence: cursor.afterSequence + index + 1,
          })),
        projection,
        maxScan: 1,
      }),
    ).toBe("snapshot-required");
    expect(projection.lookup(decodeFolderTurnRequestId(ids.request))).toBeUndefined();
  });

  it("rebuilds from the journal the same turns that applying each event as it happened built", () => {
    const accepted = rows[0];
    if (accepted === undefined) throw new Error("Expected accepted row");
    const second = {
      request: "44444444-4444-4444-8444-444444444444",
      turn: "55555555-5555-4555-8555-555555555555",
    } as const;
    const first = { requestId: ids.request, threadId: ids.thread, turnId: ids.turn } as const;
    const turnEvent = (
      globalSequence: number,
      eventName: string,
      payload: Record<string, unknown>,
      aggregateVersion?: number,
    ) => ({
      globalSequence,
      aggregateType: "work-turn",
      ...(aggregateVersion === undefined ? {} : { aggregateVersion }),
      eventName,
      eventVersion: 1,
      payload,
    });
    const journal = [
      turnEvent(1, "thread.folder.turn-accepted@1", accepted.payload, 1),
      turnEvent(
        2,
        "thread.folder.turn-loop-noticed@1",
        { kind: "turn-loop-noticed", ...first, toolName: "octant_read", count: 6, occurredAt: now },
        2,
      ),
      turnEvent(
        3,
        "thread.folder.turn-stall-noticed@1",
        { kind: "turn-stall-noticed", ...first, idleMs: 1_800_000, occurredAt: now },
        3,
      ),
      turnEvent(
        4,
        "thread.folder.turn-updated@1",
        {
          kind: "turn-updated",
          ...first,
          status: "running",
          transcript: [
            { role: "user", text: "Delegate the review" },
            { role: "assistant", text: "Reading the diff", status: "running" },
          ],
          wroteFiles: { paths: ["notes.md"], truncated: false },
          reasoningMs: 1_200,
          updatedAt: "2026-08-11T12:01:00.000Z",
        },
        4,
      ),
      turnEvent(
        5,
        "thread.folder.turn-updated@1",
        {
          kind: "turn-updated",
          ...first,
          status: "failed",
          response: "Stopped.",
          failure: { category: "rate-limited", message: "The provider asked Octant to slow down." },
          updatedAt: "2026-08-11T12:02:00.000Z",
        },
        5,
      ),
      // The second turn's events carry no aggregate version, so each one counts up from the last.
      turnEvent(6, "thread.folder.turn-accepted@1", {
        ...accepted.payload,
        requestId: second.request,
        turnId: second.turn,
        prompt: "Try again",
        acceptedAt: "2026-08-11T12:03:00.000Z",
      }),
      turnEvent(7, "thread.folder.turn-updated@1", {
        kind: "turn-updated",
        requestId: second.request,
        threadId: ids.thread,
        turnId: second.turn,
        status: "completed",
        response: "Done.",
        updatedAt: "2026-08-11T12:04:00.000Z",
      }),
      turnEvent(8, "thread.folder-rewound@1", {
        kind: "thread-rewound",
        rewindId: "66666666-6666-4666-8666-666666666666",
        threadId: ids.thread,
        fromRequestId: ids.request,
        removedRequestIds: [second.request],
        rewoundAt: "2026-08-11T12:05:00.000Z",
      }),
    ];
    const replayed = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          journal.filter(
            (row) =>
              row.globalSequence > cursor.afterSequence &&
              (cursor.aggregateType === undefined || row.aggregateType === cursor.aggregateType),
          ),
        projection: replayed,
      }),
    ).toBe("ok");
    const live = new FolderTurnProjection();
    for (const row of journal) {
      live.apply(
        row.payload as never,
        row.aggregateVersion === undefined ? undefined : { aggregateVersion: row.aggregateVersion },
      );
    }

    for (const requestId of [ids.request, second.request]) {
      const expected = live.lookup(decodeFolderTurnRequestId(requestId));
      const actual = replayed.lookup(decodeFolderTurnRequestId(requestId));
      expect(expected).toBeDefined();
      expect(actual).toStrictEqual(expected);
      expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
    }
    const thread = decodeThreadId(ids.thread);
    expect(replayed.listForThread(thread)).toStrictEqual(live.listForThread(thread));
    expect(replayed.rewoundSinceLatest(thread)).toBe(true);
  });

  it("refuses a journal whose rebuilt turn the turn schema does not accept, keeping none of it", () => {
    const accepted = rows[0];
    if (accepted === undefined) throw new Error("Expected accepted row");
    const projection = new FolderTurnProjection();

    expect(() =>
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          cursor.afterSequence > 0
            ? []
            : [{ ...accepted, payload: { ...accepted.payload, prompt: " Delegate the review " } }],
        projection,
      }),
    ).toThrow();
    expect(projection.lookup(decodeFolderTurnRequestId(ids.request))).toBeUndefined();
  });
});
