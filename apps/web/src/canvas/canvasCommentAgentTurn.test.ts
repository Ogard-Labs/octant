import { describe, expect, it, vi } from "vitest";
import type { CanvasCommentThread } from "@octant/contracts/canvas-board";
import { decodeCodeOperationCommand, type ThreadMessageQueueSnapshot } from "@octant/contracts";
import {
  canvasCommentAgentPrompt,
  canvasCommentAgentState,
  canvasCommentAttemptKey,
  canvasCommentsAgentPrompt,
  canvasCommentsAttemptKey,
  enqueueCanvasCommentTurn,
} from "./canvasCommentAgentTurn";
import { canvasFixture } from "./test-fixtures";

const author = {
  kind: "local-user" as const,
  actorId: "88888888-8888-4888-8888-888888888888" as never,
};
const thread: CanvasCommentThread = {
  comment: {
    commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1" as never,
    anchor: { kind: "node", blockId: "diagram-1" as never, nodeId: "b" as never },
    author,
    body: "Should Report be a queue?",
    createdAt: "2026-08-01T21:00:00.000Z" as never,
  },
  replies: [
    {
      replyId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as never,
      commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1" as never,
      author,
      body: "Yes, a queue.",
      createdAt: "2026-08-01T21:05:00.000Z" as never,
    },
  ],
};
const canvasId = "11111111-1111-4111-8111-111111111111";
const threadId = "22222222-2222-4222-8222-222222222222";

function version(sequence: number, by: "agent" | "local-user") {
  return {
    versionId: `${String(sequence).padStart(8, "0")}-0000-4000-8000-000000000000` as never,
    sequence,
    schemaVersion: 1 as never,
    title: "Board",
    createdAt: "2026-08-01T21:00:00.000Z" as never,
    createdBy: { kind: by, actorId: author.actorId },
    providerInstanceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
    modelId: "octant-test-model" as never,
  };
}

describe("canvasCommentsAgentPrompt", () => {
  it("numbers every comment with what it is on and asks for one answer line per comment", () => {
    const other: CanvasCommentThread = {
      comment: {
        ...thread.comment,
        commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2" as never,
        anchor: { kind: "block", blockId: "chart-1" as never },
        body: "Start the axis at zero.",
      },
      replies: [],
    };
    const prompt = canvasCommentsAgentPrompt({
      definition: canvasFixture,
      canvasId,
      sequence: 4,
      threads: [
        { thread, anchorLabel: "Board · Report" },
        { thread: other, anchorLabel: "Chart" },
      ],
    });
    expect(prompt).toContain(`canvasId ${canvasId}, version 4) to address its open comments.`);
    expect(prompt).toContain(
      '1. Comment on Board · Report (node "b" in the diagram block "diagram-1"): Should Report be a queue?',
    );
    expect(prompt).toContain("   Reply: Yes, a queue.");
    expect(prompt).toContain(
      '2. Comment on Chart (the chart block "chart-1"): Start the axis at zero.',
    );
    expect(prompt).toContain("one line per comment, by its number");
  });

  it("names the same send for the same comments in any order", () => {
    const other = { ...thread.comment, commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2" as never };
    expect(canvasCommentsAttemptKey([thread.comment, other])).toBe(
      canvasCommentsAttemptKey([other, thread.comment]),
    );
    expect(canvasCommentsAttemptKey([thread.comment])).not.toBe(
      canvasCommentsAttemptKey([thread.comment, other]),
    );
  });
});

describe("canvasCommentAgentPrompt", () => {
  it("names the anchored node, its block, the comment, and its replies, and asks to change nothing else", () => {
    const prompt = canvasCommentAgentPrompt({
      definition: canvasFixture,
      canvasId,
      sequence: 3,
      thread,
      anchorLabel: "Board · Report",
    });
    expect(prompt).toContain(`canvasId ${canvasId}, version 3`);
    expect(prompt).toContain('Change only node "b" in the diagram block "diagram-1".');
    expect(prompt).toContain("Keep every other block identical, including block ids and order.");
    expect(prompt).toContain("Comment on Board · Report: Should Report be a queue?");
    expect(prompt).toContain("Reply: Yes, a queue.");
  });

  it("names each part of a comment on several parts and asks to change those together", () => {
    const prompt = canvasCommentAgentPrompt({
      definition: canvasFixture,
      canvasId,
      sequence: 3,
      thread: {
        ...thread,
        comment: {
          ...thread.comment,
          anchor: {
            kind: "parts" as const,
            blockId: "metric-1" as never,
            parts: [
              { kind: "block" as const, blockId: "metric-1" as never },
              { kind: "node" as const, blockId: "diagram-1" as never, nodeId: "b" as never },
            ],
          },
        },
      },
      anchorLabel: "Volume and Board · Report",
    });
    expect(prompt).toContain(
      'Change only these 2 parts together: the metric block "metric-1"; node "b" in the diagram block "diagram-1".',
    );
    expect(prompt).toContain("Comment on Volume and Board · Report: Should Report be a queue?");
  });

  it("tells the agent where on the drawn block a marked area sits, in percent", () => {
    const prompt = canvasCommentAgentPrompt({
      definition: canvasFixture,
      canvasId,
      sequence: 3,
      thread: {
        ...thread,
        comment: {
          ...thread.comment,
          anchor: {
            kind: "region" as const,
            blockId: "chart-1" as never,
            regionId: "44444444-4444-4444-8444-444444444444" as never,
            x: 25,
            y: 10,
            width: 50,
            height: 30,
          },
        },
      },
      anchorLabel: "Area · Chart",
    });
    expect(prompt).toContain(
      'Change only the area 25% from the left and 10% from the top, 50% wide and 30% tall, of the chart block "chart-1" as drawn.',
    );
  });

  it("tells the agent the point a note is pinned to and the box a pen line stays inside", () => {
    const promptFor = (anchor: typeof thread.comment.anchor) =>
      canvasCommentAgentPrompt({
        definition: canvasFixture,
        canvasId,
        sequence: 3,
        thread: { ...thread, comment: { ...thread.comment, anchor } },
        anchorLabel: "Chart",
      });
    expect(
      promptFor({
        kind: "region",
        blockId: "chart-1" as never,
        regionId: "44444444-4444-4444-8444-444444444444" as never,
        x: 25,
        y: 10,
        width: 0,
        height: 0,
      }),
    ).toContain(
      'Change only the point 25% from the left and 10% from the top of the chart block "chart-1" as drawn.',
    );
    expect(
      promptFor({
        kind: "stroke",
        blockId: "chart-1" as never,
        strokeId: "44444444-4444-4444-8444-444444444444" as never,
        points: [
          { x: 20, y: 60 },
          { x: 45, y: 30 },
        ],
      }),
    ).toContain(
      'Change only what a freehand line marks inside the area 20% from the left and 30% from the top, 25% wide and 30% tall, of the chart block "chart-1" as drawn.',
    );
  });

  it("says when the anchored block has left the canvas rather than inventing its kind", () => {
    const prompt = canvasCommentAgentPrompt({
      definition: { ...canvasFixture, blocks: [] },
      canvasId,
      sequence: 1,
      thread,
      anchorLabel: "No longer on the artifact",
    });
    expect(prompt).toContain('block "diagram-1" (no longer on the artifact)');
  });
});

describe("canvasCommentAgentState", () => {
  it("is sent until an agent version lands after the one it was sent against", () => {
    const sent = {
      sentToAgent: { canvasSequence: 2, sentAt: "2026-08-01T21:00:00.000Z" as never },
    };
    expect(canvasCommentAgentState({}, [version(3, "agent")])).toEqual({ kind: "unsent" });
    expect(canvasCommentAgentState(sent, [version(2, "agent")])).toEqual({ kind: "sent" });
    // A person's own drag after the send does not answer the request.
    expect(canvasCommentAgentState(sent, [version(3, "local-user")])).toEqual({ kind: "sent" });
    expect(
      canvasCommentAgentState(sent, [
        version(3, "local-user"),
        version(5, "agent"),
        version(4, "agent"),
      ]),
    ).toEqual({ kind: "addressed", sequence: 4 });
  });
});

describe("enqueueCanvasCommentTurn", () => {
  const selection = {
    canvasId: canvasId as never,
    versionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" as never,
    sequence: 3,
    displayName: "Board",
    scope: "whole-canvas" as const,
  };
  const snapshot = (mode: "chat" | "work" | "code"): ThreadMessageQueueSnapshot => ({
    scope: { mode, threadId: threadId as never },
    version: 4 as never,
    paused: false,
    items: [],
  });

  it("queues the prompt with the Canvas attached on the thread's own queue and asks for no authority", async () => {
    const execute = vi.fn(async (command) => ({
      status: "applied" as const,
      requestId: command.requestId,
      snapshot: snapshot("chat"),
    }));
    const outcome = await enqueueCanvasCommentTurn(
      { read: async () => snapshot("chat"), execute },
      {
        mode: "chat",
        threadId,
        prompt: "Change only node b",
        attemptKey: "first",
        canvasSelection: selection,
      },
    );
    expect(outcome).toEqual({ status: "sent" });
    expect(execute).toHaveBeenCalledWith({
      kind: "enqueue",
      scope: { mode: "chat", threadId },
      expectedVersion: 4,
      requestId: expect.any(String),
      messageId: expect.any(String),
      payload: {
        mode: "chat",
        prompt: "Change only node b",
        canvasSelections: [{ ...selection, id: expect.any(String) }],
      },
    });
  });

  it("queues a Code thread's message with the same references, in a shape its turn accepts", async () => {
    const execute = vi.fn(async (command) => ({
      status: "applied" as const,
      requestId: command.requestId,
      snapshot: snapshot("code"),
    }));
    const outcome = await enqueueCanvasCommentTurn(
      { read: async () => snapshot("code"), execute },
      {
        mode: "code",
        threadId,
        prompt: "Change only node b",
        attemptKey: "code",
        canvasSelection: selection,
        moreSelections: [{ ...selection, sequence: 2 }],
      },
    );
    expect(outcome).toEqual({ status: "sent" });
    const [[command] = []] = execute.mock.calls;
    if (command === undefined) throw new Error("Nothing was queued.");
    const { mode, prompt, ...message } = command.payload;
    expect({ mode, prompt }).toEqual({ mode: "code", prompt: "Change only node b" });
    expect(message).toEqual({
      canvasSelections: [
        { ...selection, id: expect.any(String) },
        { ...selection, sequence: 2, id: expect.any(String) },
      ],
    });
    const operationId = "33333333-3333-4333-8333-333333333333";
    expect(() =>
      decodeCodeOperationCommand({
        ...message,
        kind: "start-provider-turn",
        operationId,
        sessionId: operationId,
        threadId,
        checkoutId: "44444444-4444-4444-8444-444444444444",
        prompt: {
          contentId: "55555555-5555-4555-8555-555555555555",
          digest: "a".repeat(64),
          byteLength: 18,
        },
      }),
    ).not.toThrow();
  });

  it("queues a retried send under the same ids so the thread cannot take the turn twice", async () => {
    const execute = vi.fn(async (command) => ({
      status: "applied" as const,
      requestId: command.requestId,
      snapshot: snapshot("chat"),
    }));
    const turn = {
      mode: "chat" as const,
      threadId,
      prompt: "Change only node b",
      attemptKey: canvasCommentAttemptKey(thread.comment),
      canvasSelection: selection,
    };
    const client = { read: async () => snapshot("chat"), execute };
    await enqueueCanvasCommentTurn(client, turn);
    await enqueueCanvasCommentTurn(client, turn);
    await enqueueCanvasCommentTurn(client, {
      ...turn,
      attemptKey: canvasCommentAttemptKey({
        ...thread.comment,
        sentToAgent: { canvasSequence: 3, sentAt: "2026-08-02T10:00:00.000Z" as never },
      }),
    });
    const [first, retry, later] = execute.mock.calls.map(([command]) => command);
    expect(retry).toEqual(first);
    expect(later?.messageId).not.toBe(first?.messageId);
    expect(later?.requestId).not.toBe(first?.requestId);
  });

  it("carries pictures already staged on the thread, and names none when there are none", async () => {
    const execute = vi.fn(async (command) => ({
      status: "applied" as const,
      requestId: command.requestId,
      snapshot: snapshot("work"),
    }));
    const client = { read: async () => snapshot("work"), execute };
    const turn = {
      attemptKey: "marks",
      mode: "work" as const,
      threadId,
      prompt: "Move the title",
      canvasSelection: selection,
    };
    await enqueueCanvasCommentTurn(client, {
      ...turn,
      attachmentIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
    });
    await enqueueCanvasCommentTurn(client, { ...turn, attemptKey: "plain", attachmentIds: [] });
    expect(execute.mock.calls[0]?.[0].payload.attachmentIds).toEqual([
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ]);
    expect(execute.mock.calls[1]?.[0].payload).not.toHaveProperty("attachmentIds");
  });

  it("carries the Canvas selection on a folder thread turn alongside the prompt", async () => {
    const execute = vi.fn(async (command) => ({
      status: "applied" as const,
      requestId: command.requestId,
      snapshot: snapshot("work"),
    }));
    await enqueueCanvasCommentTurn(
      { read: async () => snapshot("work"), execute },
      {
        attemptKey: "first",
        mode: "work",
        threadId,
        prompt: "Change only node b",
        canvasSelection: selection,
      },
    );
    expect(execute.mock.calls[0]?.[0].payload).toMatchObject({
      mode: "work",
      prompt: "Change only node b",
      canvasSelections: [
        expect.objectContaining({
          canvasId: selection.canvasId,
          versionId: selection.versionId,
          sequence: selection.sequence,
          displayName: selection.displayName,
          scope: "whole-canvas",
        }),
      ],
    });
  });

  it("sends about a Canvas whose titles hold more than a reference's name may", async () => {
    const execute = vi.fn(async (command) => ({
      status: "applied" as const,
      requestId: command.requestId,
      snapshot: snapshot("code"),
    }));
    const part = (label: string) => ({
      ...selection,
      displayName: "Home / landing",
      scope: "element" as const,
      target: { kind: "block" as const, blockId: "hero" as never, label },
    });
    const outcome = await enqueueCanvasCommentTurn(
      { read: async () => snapshot("code"), execute },
      {
        mode: "code",
        threadId,
        prompt: "Tighten the hero",
        attemptKey: "titles",
        canvasSelection: { ...selection, displayName: "a".repeat(512) },
        moreSelections: [part("Hero / title"), part(" ")],
      },
    );
    expect(outcome).toEqual({ status: "sent" });
    expect(execute.mock.calls[0]?.[0].payload.canvasSelections).toMatchObject([
      { displayName: "a".repeat(256) },
      { displayName: "Home - landing", target: { blockId: "hero", label: "Hero - title" } },
      { displayName: "Home - landing", target: { blockId: "hero", label: "Home - landing" } },
    ]);
  });

  it("carries the further parts a Studio turn points at, each under its own stable id, within the composer's limit", async () => {
    const execute = vi.fn(async (command) => ({
      status: "applied" as const,
      requestId: command.requestId,
      snapshot: snapshot("work"),
    }));
    const layer = (index: number) => ({
      ...selection,
      scope: "element" as const,
      target: {
        kind: "frame" as const,
        blockId: "design" as never,
        frameId: "home" as never,
        elementId: `layer-${String(index)}`,
        label: `Home #layer-${String(index)}`,
      },
    });
    const turn = {
      attemptKey: "studio",
      mode: "work" as const,
      threadId,
      prompt: "Tighten the hero",
      canvasSelection: selection,
      moreSelections: Array.from({ length: 20 }, (_, index) => layer(index)),
    };
    const client = { read: async () => snapshot("work"), execute };
    await enqueueCanvasCommentTurn(client, turn);
    await enqueueCanvasCommentTurn(client, turn);
    const [first, retry] = execute.mock.calls.map(([command]) => command);
    const sent = first?.payload.canvasSelections ?? [];
    expect(sent).toHaveLength(16);
    expect(sent[1]).toMatchObject({ target: { elementId: "layer-0" } });
    expect(new Set(sent.map((entry: { readonly id: string }) => entry.id)).size).toBe(16);
    expect(retry).toEqual(first);
  });

  it("resends a send the host never confirmed as it was, so the host answers it as a duplicate", async () => {
    // A queue that keeps each request's whole command, as the host does, and
    // takes the first send without answering.
    let version = 4;
    let answered = false;
    const receipts = new Map<string, string>();
    const execute = vi.fn(async (command: { readonly requestId: string }) => {
      const fingerprint = JSON.stringify(command);
      const receipt = receipts.get(command.requestId);
      if (receipt !== undefined) {
        return receipt === fingerprint
          ? {
              status: "duplicate" as const,
              requestId: command.requestId,
              snapshot: snapshot("work"),
            }
          : {
              status: "refused" as const,
              requestId: command.requestId,
              reason: "invalid-payload" as const,
            };
      }
      receipts.set(command.requestId, fingerprint);
      version += 1;
      if (!answered) {
        answered = true;
        throw new Error("The connection dropped.");
      }
      return {
        status: "applied" as const,
        requestId: command.requestId,
        snapshot: snapshot("work"),
      };
    });
    const client = {
      read: async () => ({ ...snapshot("work"), version: version as never }),
      execute: execute as never,
    };
    const turn = {
      mode: "work" as const,
      threadId,
      prompt: "Tighten the hero",
      attemptKey: "unconfirmed-then-retried",
      canvasSelection: selection,
      attachmentIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
    };
    expect(await enqueueCanvasCommentTurn(client, turn)).toEqual({
      status: "refused",
      message: "This computer did not confirm the message.",
      unconfirmed: true,
    });
    expect(await enqueueCanvasCommentTurn(client, turn)).toEqual({ status: "sent" });
    const [first, retry] = execute.mock.calls.map(([command]) => command);
    expect(retry).toEqual(first);
    // Answered, it is forgotten: the next send reads the queue afresh.
    expect(await enqueueCanvasCommentTurn(client, { ...turn, attemptKey: "a later send" })).toEqual(
      {
        status: "sent",
      },
    );
    expect(execute.mock.calls[2]?.[0]).toMatchObject({ expectedVersion: 5 });
  });

  it("reports a refused or unreachable queue instead of claiming the comment was sent", async () => {
    const refused = await enqueueCanvasCommentTurn(
      {
        read: async () => snapshot("chat"),
        execute: async (command) => ({
          status: "refused" as const,
          requestId: command.requestId,
          reason: "thread-unavailable" as const,
        }),
      },
      { mode: "chat", threadId, prompt: "Change", attemptKey: "first", canvasSelection: selection },
    );
    expect(refused).toEqual({
      status: "refused",
      message: "This computer refused the message: thread unavailable.",
    });
    const unreachable = await enqueueCanvasCommentTurn(
      {
        read: async () => {
          throw new Error("offline");
        },
        execute: vi.fn(),
      },
      { mode: "chat", threadId, prompt: "Change", attemptKey: "first", canvasSelection: selection },
    );
    expect(unreachable.status).toBe("refused");
  });
});
