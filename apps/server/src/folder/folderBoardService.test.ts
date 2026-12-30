import {
  FOLDER_TURN_CAPABILITIES,
  decodeWorkBoardQuery,
  decodeWorkBoardView,
  decodeThreadWithFolderGrant,
  decodeThreadId,
  decodeProjectId,
  type WorkBoardCard,
  type WorkBoardQuery,
  type ThreadWithFolderGrant,
  type FolderTurnState,
  type ThreadId,
} from "@octant/contracts";
import { threadBoardGroup } from "@octant/domain/thread-board-policy";
import { describe, expect, it, vi } from "vitest";
import {
  boardRuntimeActivityFromTurnsAndSignals,
  FolderBoardService,
  type WorkBoardEvidence,
  type WorkBoardRuntimeActivity,
  type FolderBoardThread,
} from "./folderBoardService";
import {
  FolderTurnProjection,
  hydrateFolderTurnProjectionFromJournal,
} from "./folderTurnProjection";

const now = "2026-07-22T10:00:00.000Z";

const ids = {
  done: decodeThreadId("00000000-0000-4000-8000-000000007001"),
  waiting: decodeThreadId("00000000-0000-4000-8000-000000007002"),
  executing: decodeThreadId("00000000-0000-4000-8000-000000007003"),
  ready: decodeThreadId("00000000-0000-4000-8000-000000007004"),
  archived: decodeThreadId("00000000-0000-4000-8000-000000007005"),
  completed: decodeThreadId("00000000-0000-4000-8000-000000007006"),
  projectA: decodeProjectId("00000000-0000-4000-8000-0000000070a1"),
  projectB: decodeProjectId("00000000-0000-4000-8000-0000000070a2"),
  providerA: "00000000-0000-4000-8000-000000007011",
  providerB: "00000000-0000-4000-8000-000000007012",
} as const;

function thread(overrides: {
  readonly id: ThreadId;
  readonly projectId?: ThreadWithFolderGrant["projectId"];
  readonly lifecycle?: ThreadWithFolderGrant["lifecycle"];
  readonly providerInstanceId?: string;
  readonly title?: string;
  readonly completionConfirmed?: boolean;
  /** A mark from an older client carried a note; a person's mark today has none. */
  readonly completionNote?: string;
  readonly completedAt?: string;
}): ThreadWithFolderGrant {
  return decodeThreadWithFolderGrant({
    id: overrides.id,
    projectId: overrides.projectId ?? ids.projectA,
    title: overrides.title ?? "Draft brief",
    lifecycle: overrides.lifecycle ?? "active",
    ...(overrides.completedAt === undefined ? {} : { completedAt: overrides.completedAt }),
    ...(overrides.completionConfirmed === true ? { completionConfirmed: true } : {}),
    ...(overrides.completionNote === undefined
      ? {}
      : {
          completionEvidence: {
            deliveryTarget: overrides.title ?? "Draft brief",
            satisfactionEvidence: overrides.completionNote,
          },
        }),
    providerInstanceId: overrides.providerInstanceId ?? ids.providerA,
    modelId: "model-a",
    workingDirectory: ".",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function boardThread(
  overrides: Partial<FolderBoardThread> & { readonly thread: ThreadWithFolderGrant },
): FolderBoardThread {
  return {
    thread: overrides.thread,
    project: overrides.project ?? { id: overrides.thread.projectId, name: "Project A" },
    projectProjectionPresent: overrides.projectProjectionPresent ?? true,
    bindingRevisionCurrent: overrides.bindingRevisionCurrent ?? true,
    followUp: overrides.followUp ?? false,
    ...(overrides.withoutDelivery === undefined
      ? {}
      : { withoutDelivery: overrides.withoutDelivery }),
  };
}

function emptyEvidence(overrides: Partial<WorkBoardEvidence> = {}): WorkBoardEvidence {
  return {
    artifacts: overrides.artifacts ?? { count: 0 },
    citations: overrides.citations ?? { count: 0, staleCount: 0 },
    goal: overrides.goal ?? { kind: "none" },
    childRuns: overrides.childRuns ?? {
      active: 0,
      completed: 0,
      failed: 0,
      unacknowledgedResults: 0,
    },
    activeRequest: overrides.activeRequest ?? { kind: "none" },
    staleEvidence: overrides.staleEvidence ?? false,
    lastMeaningfulActivityAt: overrides.lastMeaningfulActivityAt ?? null,
  };
}

function idleRuntime(): WorkBoardRuntimeActivity {
  return { executing: false, awaitingInput: false, interrupted: false };
}

function service(input: {
  readonly threads: readonly FolderBoardThread[];
  readonly runtime?: (threadId: ThreadId) => WorkBoardRuntimeActivity;
  readonly evidence?: (entry: FolderBoardThread) => WorkBoardEvidence;
}): FolderBoardService {
  return new FolderBoardService({
    threads: { list: () => input.threads },
    evidence: {
      forThread: (entry) => input.evidence?.(entry) ?? emptyEvidence(),
    },
    runtime: {
      observe: (threadId) => input.runtime?.(threadId) ?? idleRuntime(),
    },
    clock: () => now,
  });
}

const allThreads = [
  boardThread({
    thread: thread({ id: ids.done, title: "Shipped brief", completionConfirmed: true }),
  }),
  boardThread({
    thread: thread({ id: ids.waiting, projectId: ids.projectB, title: "Needs a decision" }),
    project: { id: ids.projectB, name: "Project B" },
  }),
  boardThread({ thread: thread({ id: ids.executing, title: "Writing" }) }),
  boardThread({ thread: thread({ id: ids.ready, title: "Idle brief" }) }),
];

function cardFor(cards: readonly WorkBoardCard[], threadId: unknown): WorkBoardCard {
  const card = cards.find((candidate) => candidate.threadId === threadId);
  if (card === undefined) throw new Error("card not found");
  return card;
}

describe("FolderBoardService derivation", () => {
  it("does not attach Project-scoped Code pull requests to sibling folder threads", async () => {
    const board = service({
      threads: [
        boardThread({ thread: thread({ id: ids.ready, title: "First Work thread" }) }),
        boardThread({ thread: thread({ id: ids.waiting, title: "Sibling Work thread" }) }),
      ],
    });

    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    expect(view.cards).toHaveLength(2);
    expect(view.cards.every((card) => card.pullRequestSummaries.items.length === 0)).toBe(true);
  });

  it("files a folder thread whose finished turn asked a decision under Waiting", async () => {
    const board = service({
      threads: allThreads,
      runtime: () => ({ ...idleRuntime(), decisionPending: true }),
    });

    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.ready)).toMatchObject({
      status: "waiting",
      statusReason: "decision-pending",
    });
    expect(cardFor(view.cards, ids.done)).toMatchObject({
      status: "waiting",
      statusReason: "decision-pending",
    });
  });

  it("resolves one card per thread in play with a runtime-derived status", async () => {
    const board = service({
      threads: [
        ...allThreads,
        boardThread({ thread: thread({ id: ids.archived, lifecycle: "archived" }) }),
        // A thread the person completed rests in its shelf, not on the board.
        boardThread({ thread: thread({ id: ids.completed, completedAt: now }) }),
      ],
      runtime: (threadId) =>
        threadId === ids.executing
          ? { executing: true, awaitingInput: false, interrupted: false }
          : threadId === ids.waiting
            ? { executing: false, awaitingInput: true, interrupted: false }
            : idleRuntime(),
    });

    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));

    expect(view.cards.map((card) => card.threadId).sort()).toEqual(
      [ids.done, ids.waiting, ids.executing, ids.ready].sort(),
    );
    expect(cardFor(view.cards, ids.done).status).toBe("done");
    expect(cardFor(view.cards, ids.waiting).status).toBe("waiting");
    expect(cardFor(view.cards, ids.executing).status).toBe("in-progress");
    expect(cardFor(view.cards, ids.ready).status).toBe("ready");
    expect(view.query.statuses).toEqual(["ready", "in-progress", "waiting", "done"]);
    expect(decodeWorkBoardView(view)).toEqual(view);
  });

  it("shows a thread a person marked Done in Done, with no evidence text", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.done, completionConfirmed: true }) })],
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.done);
    expect(card.status).toBe("done");
    expect(card.statusReason).toBe("delivery-satisfied");
    expect(card.deliverySatisfaction).toBe("done");
    expect(card.deliveryTarget).toBe("Draft brief");
  });

  it("keeps a marked thread Done after it is renamed", async () => {
    const board = service({
      threads: [
        boardThread({
          thread: decodeThreadWithFolderGrant({
            ...thread({ id: ids.done, completionConfirmed: true, completionNote: "Saved." }),
            title: "Renamed brief",
          }),
        }),
      ],
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.done).status).toBe("done");
  });

  it("files a thread whose turn ended as Finished, and never as Settled", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready }) })],
      runtime: () => ({ ...idleRuntime(), latestTurnEnded: true }),
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);
    expect(card).toMatchObject({
      status: "waiting",
      statusReason: "delivery-waiting",
      deliverySatisfaction: "waiting",
    });
    expect(threadBoardGroup({ status: card.status, reason: card.statusReason })).toBe("finished");
    expect(decodeWorkBoardView(view)).toEqual(view);
  });

  it("leaves a thread that never ran paused, and a coordinator whose turn ended", async () => {
    const board = service({
      threads: [
        boardThread({ thread: thread({ id: ids.ready }) }),
        boardThread({ thread: thread({ id: ids.waiting }), withoutDelivery: true }),
      ],
      runtime: (threadId) =>
        threadId === ids.waiting ? { ...idleRuntime(), latestTurnEnded: true } : idleRuntime(),
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    for (const id of [ids.ready, ids.waiting]) {
      expect(cardFor(view.cards, id)).toMatchObject({
        status: "ready",
        statusReason: "idle-unmet-delivery",
        deliverySatisfaction: "pending",
      });
    }
  });

  it("keeps a card's activity when a pin or an Undo of a Settle stamped the thread", async () => {
    const stamped = "2026-07-22T12:00:00.000Z";
    const earlier = "2026-07-20T09:00:00.000Z";
    const board = service({
      threads: [
        boardThread({
          thread: decodeThreadWithFolderGrant({
            ...thread({ id: ids.ready }),
            updatedAt: stamped,
            quietUpdate: { at: stamped, activityAt: earlier },
          }),
        }),
      ],
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.ready).lastMeaningfulActivityAt).toBe(earlier);
  });

  it("keeps a marked thread Done when its supporting evidence goes stale", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.done, completionConfirmed: true }) })],
      evidence: () => emptyEvidence({ staleEvidence: true }),
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.done);
    expect(card.status).toBe("done");
    expect(card.deliverySatisfaction).toBe("done");
    expect(card.staleEvidence).toBe(true);
  });

  it("keeps a recovering thread visible and in Waiting", async () => {
    const board = service({
      threads: [
        boardThread({
          thread: thread({ id: ids.ready }),
          projectProjectionPresent: false,
        }),
      ],
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);
    expect(card.recovery).toEqual({
      kind: "recovering",
      reasons: ["project-projection-missing"],
    });
    expect(card.status).toBe("waiting");
    expect(card.statusReason).toBe("recovering");
  });

  it("carries follow-up without letting it change status and omits client unread", async () => {
    const board = service({
      threads: [
        boardThread({
          thread: thread({ id: ids.done, completionConfirmed: true }),
          followUp: true,
        }),
      ],
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.done);
    expect(card.followUp).toBe(true);
    expect(card).not.toHaveProperty("unread");
    expect(card.status).toBe("done");
  });

  it("shows Project binding, active request, artifacts, citations, goal, child runs, and activity", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready }) })],
      evidence: () =>
        emptyEvidence({
          artifacts: { count: 2, latestDisplayName: "Brief.md" },
          citations: { count: 3, staleCount: 1 },
          goal: { kind: "present", status: "active", objective: "Finish the brief" },
          childRuns: {
            active: 1,
            completed: 0,
            failed: 0,
            unacknowledgedResults: 0,
            latestSummary: "Research pass",
          },
          activeRequest: {
            kind: "pending",
            requestKind: "approval",
            summary: "Write the export",
          },
          staleEvidence: true,
          lastMeaningfulActivityAt: now,
        }),
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);
    expect(card.binding).toEqual({ kind: "bound", workingDirectory: "." });
    expect(card.activeRequest.kind).toBe("pending");
    expect(card.artifacts).toEqual({ count: 2, latestDisplayName: "Brief.md" });
    expect(card.citations).toEqual({ count: 3, staleCount: 1 });
    expect(card.goal).toEqual({
      kind: "present",
      status: "active",
      objective: "Finish the brief",
    });
    expect(card.childRuns.active).toBe(1);
    expect(card.staleEvidence).toBe(true);
    expect(card.lastMeaningfulActivityAt).toBe(now);
  });

  it("keeps a marked thread Done while child runs are outstanding", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.done, completionConfirmed: true }) })],
      evidence: () =>
        emptyEvidence({
          childRuns: { active: 1, completed: 1, failed: 0, unacknowledgedResults: 1 },
        }),
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.done);
    expect(card.status).toBe("done");
    expect(card.deliverySatisfaction).toBe("done");
    expect(card.childRuns.unacknowledgedResults).toBe(1);
  });

  it("does not include a thread the window-filtered source omitted", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready, projectId: ids.projectA }) })],
    });
    const view = await board.query(decodeWorkBoardQuery({ version: 1 }));
    expect(view.cards.map((card) => card.threadId)).toEqual([ids.ready]);
  });
});

describe("FolderBoardService filters", () => {
  async function query(q: WorkBoardQuery) {
    const board = service({
      threads: allThreads,
      runtime: (threadId) =>
        threadId === ids.executing
          ? { executing: true, awaitingInput: false, interrupted: false }
          : threadId === ids.waiting
            ? { executing: false, awaitingInput: true, interrupted: false }
            : idleRuntime(),
    });
    return board.query(q);
  }

  it("defaults to all four statuses including Done", async () => {
    const view = await query(decodeWorkBoardQuery({ version: 1 }));
    expect(view.cards).toHaveLength(4);
    expect(view.cards.some((card) => card.status === "done")).toBe(true);
  });

  it("scopes cards to folder threads of the requested Project", async () => {
    const view = await query(decodeWorkBoardQuery({ version: 1, projectIds: [ids.projectB] }));
    expect(view.cards).toHaveLength(1);
    expect(view.cards[0]?.projectId).toBe(ids.projectB);
  });

  it("filters follow-up independently of status", async () => {
    const board = service({
      threads: [
        boardThread({ thread: thread({ id: ids.ready }), followUp: true }),
        boardThread({ thread: thread({ id: ids.executing, title: "Other" }) }),
      ],
    });
    const only = await board.query(decodeWorkBoardQuery({ version: 1, followUp: "only" }));
    expect(only.cards.map((card) => card.threadId)).toEqual([ids.ready]);
    const excluded = await board.query(decodeWorkBoardQuery({ version: 1, followUp: "excluded" }));
    expect(excluded.cards.map((card) => card.threadId)).toEqual([ids.executing]);
  });

  it("filters pending requests without changing status derivation", async () => {
    const board = service({
      threads: [
        boardThread({ thread: thread({ id: ids.ready }) }),
        boardThread({ thread: thread({ id: ids.waiting, title: "Needs a decision" }) }),
      ],
      evidence: (entry) =>
        String(entry.thread.id) === String(ids.waiting)
          ? emptyEvidence({
              activeRequest: {
                kind: "pending",
                requestKind: "user-input",
                summary: "Which tone?",
              },
            })
          : emptyEvidence(),
    });
    const only = await board.query(decodeWorkBoardQuery({ version: 1, pendingRequest: "only" }));
    expect(only.cards.map((card) => card.threadId)).toEqual([ids.waiting]);
  });
});

describe("a folder thread at rest, read from its journal", () => {
  const turnEvents = (last: Record<string, unknown> | undefined, accepted = {}) => {
    const turnId = "00000000-0000-4000-8000-000000007021";
    const requestId = "00000000-0000-4000-8000-000000007022";
    return [
      {
        kind: "turn-accepted",
        requestId,
        threadId: ids.ready,
        turnId,
        projectId: ids.projectA,
        authority: {
          hostId: "local",
          projectId: ids.projectA,
          bindingRevisionId: "00000000-0000-4000-8000-000000007023",
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: ids.providerA,
          modelId: "model-a",
        },
        prompt: "Draft the brief",
        capabilities: FOLDER_TURN_CAPABILITIES,
        acceptedAt: now,
        ...accepted,
      },
      ...(last === undefined
        ? []
        : [
            {
              kind: "turn-updated",
              requestId,
              threadId: ids.ready,
              turnId,
              updatedAt: now,
              ...last,
            },
          ]),
    ].map((payload, index) => ({
      globalSequence: index + 1,
      aggregateType: "work-turn",
      eventName: index === 0 ? "thread.folder.turn-accepted@1" : "thread.folder.turn-updated@1",
      eventVersion: 1,
      payload,
    }));
  };
  const cardOf = async (events: ReturnType<typeof turnEvents>) => {
    const projection = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          events.filter(
            (row) =>
              row.globalSequence > cursor.afterSequence &&
              (cursor.aggregateType === undefined || row.aggregateType === cursor.aggregateType),
          ),
        projection,
      }),
    ).toBe("ok");
    const view = await service({
      threads: [boardThread({ thread: thread({ id: ids.ready }) })],
      runtime: (threadId) =>
        boardRuntimeActivityFromTurnsAndSignals({
          turns: projection.listForThread(threadId),
          pendingRequest: false,
          childActive: 0,
          childWaiting: 0,
        }),
    }).query(decodeWorkBoardQuery({ version: 1 }));
    return cardFor(view.cards, ids.ready);
  };
  const groupOf = async (events: Parameters<typeof cardOf>[0]) => {
    const card = await cardOf(events);
    return threadBoardGroup({ status: card.status, reason: card.statusReason });
  };
  const failure = (category: string) => ({
    status: "failed",
    failure: { category, message: "The turn did not finish." },
  });

  it("is finished after a replay once its turn ended, and working until then", async () => {
    expect(await groupOf(turnEvents(undefined))).toBe("working");
    expect(await groupOf(turnEvents({ status: "completed", response: "Here is the brief." }))).toBe(
      "finished",
    );
  });

  it("says why a failed turn stopped", async () => {
    expect((await cardOf(turnEvents(failure("failed")))).blockingReason).toBe(
      "The agent stopped on an error. Open the thread to see why.",
    );
  });

  it("is paused when its turn failed, was stopped or was cut off", async () => {
    expect(await groupOf(turnEvents(failure("failed")))).toBe("paused");
    expect(await groupOf(turnEvents(failure("interrupted")))).toBe("paused");
    expect(await groupOf(turnEvents({ status: "cancelled" }))).toBe("paused");
  });

  it("is paused while a fork holds only the turns it copied", async () => {
    expect(
      await groupOf(
        turnEvents(
          { status: "completed", response: "Here is the brief." },
          {
            carriedFrom: {
              threadId: ids.waiting,
              requestId: "00000000-0000-4000-8000-000000007024",
            },
          },
        ),
      ),
    ).toBe("paused");
  });
});

describe("boardRuntimeActivityFromTurnsAndSignals", () => {
  function turn(
    status: FolderTurnState["status"],
    failure?: FolderTurnState["failure"],
  ): {
    readonly status: FolderTurnState["status"];
    readonly failure?: FolderTurnState["failure"];
    readonly transcript: FolderTurnState["transcript"];
  } {
    return {
      status,
      transcript: [{ role: "user", text: "Write the brief" }],
      ...(failure === undefined ? {} : { failure }),
    };
  }

  it("treats a running latest turn as executing and ignores an older waiting turn", () => {
    const activity = boardRuntimeActivityFromTurnsAndSignals({
      turns: [turn("waiting"), turn("running")],
      pendingRequest: false,
      childActive: 0,
      childWaiting: 0,
    });
    expect(activity.executing).toBe(true);
    expect(activity.awaitingInput).toBe(false);
  });

  it("waits on a pending request even when the latest turn has finished", () => {
    const activity = boardRuntimeActivityFromTurnsAndSignals({
      turns: [turn("completed")],
      pendingRequest: true,
      childActive: 0,
      childWaiting: 0,
    });
    expect(activity.awaitingInput).toBe(true);
    expect(activity.executing).toBe(false);
    expect(activity.blockingReason).toBe("Waiting for a decision or answer.");
  });

  it("reports which kind of request the thread is waiting on", () => {
    const activity = boardRuntimeActivityFromTurnsAndSignals({
      turns: [turn("running")],
      pendingRequest: true,
      pendingRequestKind: "approval",
      childActive: 0,
      childWaiting: 0,
    });
    expect(activity).toMatchObject({
      executing: false,
      awaitingInput: true,
      awaitingKind: "approval",
    });
  });

  it("parks a thread on the agent's own harness approval exactly as on a pending question", async () => {
    // Live, and after a restart took the turn but the journal still holds the approval.
    const cutOff = turn("failed", {
      category: "interrupted",
      message: "Octant restarted while this turn was running, so it did not finish.",
    });
    for (const turns of [[turn("running")], [cutOff]]) {
      const question = boardRuntimeActivityFromTurnsAndSignals({
        turns,
        pendingRequest: true,
        pendingRequestKind: "user-input",
        childActive: 0,
        childWaiting: 0,
      });
      const approval = boardRuntimeActivityFromTurnsAndSignals({
        turns,
        pendingRequest: false,
        leadApprovalWaiting: true,
        childActive: 0,
        childWaiting: 0,
      });
      expect(approval).toMatchObject({ executing: false, awaitingInput: true });
      // The same wait, named for what the person is asked: the sidebar marks
      // it and the board files it alike, and only the words differ.
      // Only the agent's own ask is withdrawn when the thread is archived.
      expect(approval).toEqual({ ...question, awaitingKind: "approval", askEndsOnArchive: true });

      const board = await service({
        threads: [
          boardThread({ thread: thread({ id: ids.waiting, title: "Asked a question" }) }),
          boardThread({ thread: thread({ id: ids.executing, title: "Asked to write" }) }),
        ],
        runtime: (threadId) => (threadId === ids.waiting ? question : approval),
      }).query(decodeWorkBoardQuery({ version: 1 }));
      expect(cardFor(board.cards, ids.waiting).status).toBe("waiting");
      expect(cardFor(board.cards, ids.executing).status).toBe("waiting");
    }
  });

  it("parks a thread on the agent's own harness question exactly as on a pending Work question", () => {
    const question = boardRuntimeActivityFromTurnsAndSignals({
      turns: [turn("running")],
      pendingRequest: true,
      pendingRequestKind: "user-input",
      childActive: 0,
      childWaiting: 0,
    });
    const leadQuestion = boardRuntimeActivityFromTurnsAndSignals({
      turns: [turn("running")],
      pendingRequest: false,
      leadQuestionWaiting: true,
      childActive: 0,
      childWaiting: 0,
    });
    // The same wait with the same words: the sidebar and the Inbox say the
    // thread is waiting for an answer, and the board files it under Waiting.
    // Only the agent's own ask is withdrawn when the thread is archived.
    expect(leadQuestion).toEqual({ ...question, askEndsOnArchive: true });
    expect(leadQuestion).toMatchObject({
      executing: false,
      awaitingInput: true,
      awaitingKind: "user-input",
    });
    // Answered or cancelled, the turn runs on and the thread is executing again.
    expect(
      boardRuntimeActivityFromTurnsAndSignals({
        turns: [turn("running")],
        pendingRequest: false,
        leadQuestionWaiting: false,
        childActive: 0,
        childWaiting: 0,
      }),
    ).toMatchObject({ executing: true, awaitingInput: false });
    // A pending Work request, then the lead's approval, still names the wait.
    expect(
      boardRuntimeActivityFromTurnsAndSignals({
        turns: [turn("running")],
        pendingRequest: false,
        leadApprovalWaiting: true,
        leadQuestionWaiting: true,
        childActive: 0,
        childWaiting: 0,
      }),
    ).toMatchObject({ awaitingKind: "approval" });
  });

  it("files a running turn parked on a request as waiting, and executing again once answered", () => {
    const parked = boardRuntimeActivityFromTurnsAndSignals({
      turns: [turn("running")],
      pendingRequest: true,
      childActive: 0,
      childWaiting: 0,
    });
    expect(parked).toMatchObject({ executing: false, awaitingInput: true });
    const answered = boardRuntimeActivityFromTurnsAndSignals({
      turns: [turn("running")],
      pendingRequest: false,
      childActive: 0,
      childWaiting: 0,
    });
    expect(answered).toMatchObject({ executing: true, awaitingInput: false });
  });

  it("keeps a thread in progress while a child run works beside a parked turn", () => {
    const activity = boardRuntimeActivityFromTurnsAndSignals({
      turns: [turn("running")],
      pendingRequest: true,
      childActive: 1,
      childWaiting: 0,
    });
    expect(activity).toMatchObject({ executing: true, awaitingInput: true });
  });

  it("holds Waiting from an interrupted latest turn", () => {
    const activity = boardRuntimeActivityFromTurnsAndSignals({
      turns: [
        turn("waiting", {
          category: "interrupted",
          message: "Work provider turn was interrupted by a host restart.",
        }),
      ],
      pendingRequest: false,
      childActive: 0,
      childWaiting: 0,
    });
    expect(activity.interrupted).toBe(true);
    expect(activity.awaitingInput).toBe(false);
    expect(activity.blockingReason).toBe("The last agent turn was interrupted.");
  });

  it("holds Waiting from a turn a host restart cut off and settled as failed", () => {
    const activity = boardRuntimeActivityFromTurnsAndSignals({
      turns: [
        turn("failed", {
          category: "interrupted",
          message: "Octant restarted while this turn was running, so it did not finish.",
        }),
      ],
      pendingRequest: false,
      childActive: 0,
      childWaiting: 0,
    });
    expect(activity).toMatchObject({ executing: false, interrupted: true, awaitingInput: false });
    expect(activity.blockingReason).toBe("The last agent turn was interrupted.");
  });

  it("composes pull-request summaries through the injected board port with an empty fail-closed default", async () => {
    const pullRequestSource = {
      forThread: vi.fn(() => ({ items: [], hiddenCount: 1 })),
    };
    const board = new FolderBoardService({
      threads: { list: () => [boardThread({ thread: thread({ id: ids.ready }) })] },
      evidence: { forThread: () => emptyEvidence() },
      runtime: { observe: () => idleRuntime() },
      pullRequests: pullRequestSource,
      clock: () => now,
    });
    const view = await board.query({ version: 1 });
    expect(view.cards).toHaveLength(1);
    expect(view.cards[0]?.pullRequestSummaries).toEqual({ items: [], hiddenCount: 1 });
    expect(pullRequestSource.forThread).toHaveBeenCalledTimes(1);

    const defaultBoard = new FolderBoardService({
      threads: { list: () => [boardThread({ thread: thread({ id: ids.ready }) })] },
      evidence: { forThread: () => emptyEvidence() },
      runtime: { observe: () => idleRuntime() },
      clock: () => now,
    });
    const defaultView = await defaultBoard.query({ version: 1 });
    expect(defaultView.cards[0]?.pullRequestSummaries).toEqual({ items: [], hiddenCount: 0 });
  });
});
