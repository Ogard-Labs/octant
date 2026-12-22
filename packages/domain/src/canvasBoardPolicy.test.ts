import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasVersion,
  type CanvasVersion,
} from "@octant/contracts/canvas";
import {
  CANVAS_COMMENT_BODY_MAX_CHARS,
  CANVAS_MAX_COMMENTS_PER_CANVAS,
  CANVAS_MAX_REPLIES_PER_COMMENT,
  decodeCanvasCommentReply,
  type CanvasCommentOrigin,
  type CanvasCommentReply,
} from "@octant/contracts/canvas-board";
import {
  EMPTY_CANVAS_COMMENT_STATE,
  admitCanvasCommentCommand,
  admitCanvasDeckProposal,
  admitCanvasDiagramLayoutRevision,
  admitCanvasDocumentRevision,
  admitCanvasPlanTaskRevision,
  applyCanvasBlockEdits,
  applyCanvasCommentEvent,
  type CanvasCommentState,
} from "./canvasBoardPolicy";

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111" as never,
  version: "22222222-2222-4222-8222-222222222222" as never,
  nextVersion: "33333333-3333-4333-8333-333333333333" as never,
  project: "44444444-4444-4444-8444-444444444444" as never,
  thread: "55555555-5555-4555-8555-555555555555" as never,
  provider: "66666666-6666-4666-8666-666666666666" as never,
  actor: "77777777-7777-4777-8777-777777777777" as never,
  comment: "88888888-8888-4888-8888-888888888888" as never,
  reply: "99999999-9999-4999-8999-999999999999" as never,
} as const;

const actor = { kind: "local-user" as const, actorId: ids.actor };
const agent = { kind: "agent" as const, actorId: ids.actor };
const system = { kind: "system" as const, actorId: ids.actor };
const now = "2026-08-01T21:00:00.000Z" as never;

const provenance = {
  mode: "chat" as const,
  hostId: "local",
  projectId: ids.project,
  threadId: ids.thread,
  actor,
  providerInstanceId: ids.provider,
  modelId: "octant-test-model",
  createdAt: now,
};

function comment(commentId: string | never = ids.comment): CanvasCommentState["comments"][number] {
  return {
    commentId: commentId as never,
    anchor: { kind: "block" as const, blockId: "heading-block" as never },
    author: actor,
    body: "First",
    createdAt: now,
  };
}

function diagramVersion(overrides: { nodes?: unknown[] } = {}): CanvasVersion {
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: ids.canvas,
    versionId: ids.version,
    sequence: 1,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Diagram",
      provenance,
      sourceManifest: [],
      blocks: [
        {
          blockId: "diagram-block" as never,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "diagram" as const,
          nodes: overrides.nodes ?? [
            { nodeId: "client" as never, label: "Client" },
            { nodeId: "server" as never, label: "Server" },
          ],
          edges: [
            {
              edgeId: "client-server" as never,
              source: "client" as never,
              target: "server" as never,
            },
          ],
        },
      ],
    },
    createdBy: actor,
    createdAt: now,
  });
}

describe("Canvas comment policy", () => {
  const emptyState: CanvasCommentState = {
    comments: [],
    replies: [],
    sequence: 0,
  };

  it("admits a user-authored comment add and increments the board sequence", () => {
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: actor,
        body: "Looks good.",
        expectedSequence: 0,
        issuedAt: now,
      },
      emptyState,
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") throw new Error("expected accepted");
    expect("comment" in result.event).toBe(true);
    expect(result.event.sequence).toBe(1);
  });

  it("admits an agent-authored comment", () => {
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: agent,
        body: "Agent note.",
        expectedSequence: 0,
        issuedAt: now,
      },
      emptyState,
    );
    expect(result.kind).toBe("accepted");
  });

  it("rejects a system-authored comment as unauthorized", () => {
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: system,
        body: "System note.",
        expectedSequence: 0,
        issuedAt: now,
      },
      emptyState,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "unauthorized" });
  });

  it("rejects a stale comment command", () => {
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: actor,
        body: "Looks good.",
        expectedSequence: 5,
        issuedAt: now,
      },
      emptyState,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "stale-version" });
  });

  it("rejects an oversized comment body as a malformed request", () => {
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: actor,
        body: "x".repeat(CANVAS_COMMENT_BODY_MAX_CHARS + 1),
        expectedSequence: 0,
        issuedAt: now,
      },
      emptyState,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "malformed-request" });
  });

  it("rejects a duplicate comment id", () => {
    const state: CanvasCommentState = {
      comments: [comment()],
      replies: [],
      sequence: 1,
    };
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: actor,
        body: "Duplicate",
        expectedSequence: 1,
        issuedAt: "2026-08-01T21:00:01.000Z" as never,
      },
      state,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "duplicate-comment" });
  });

  it("admits a reply to an existing comment", () => {
    const state: CanvasCommentState = {
      comments: [comment()],
      replies: [],
      sequence: 1,
    };
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-reply",
        canvasId: ids.canvas,
        commentId: ids.comment,
        replyId: ids.reply,
        author: actor,
        body: "Agreed.",
        expectedSequence: 1,
        issuedAt: "2026-08-01T21:00:01.000Z" as never,
      },
      state,
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") throw new Error("expected accepted");
    expect("reply" in result.event).toBe(true);
  });

  it("rejects a duplicate reply id", () => {
    const existingReply = decodeCanvasCommentReply({
      replyId: ids.reply,
      commentId: ids.comment,
      author: actor,
      body: "Earlier reply.",
      createdAt: now,
    });
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-reply",
        canvasId: ids.canvas,
        commentId: ids.comment,
        replyId: ids.reply,
        author: actor,
        body: "Duplicate reply.",
        expectedSequence: 2,
        issuedAt: "2026-08-01T21:00:01.000Z",
      },
      { comments: [comment()], replies: [existingReply], sequence: 2 },
    );
    expect(result).toMatchObject({ kind: "rejected", code: "duplicate-reply" });
  });

  it("rejects a reply to a missing comment", () => {
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-reply",
        canvasId: ids.canvas,
        commentId: ids.comment,
        replyId: ids.reply,
        author: actor,
        body: "Orphan reply.",
        expectedSequence: 0,
        issuedAt: now,
      },
      emptyState,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "unknown-reply-target" });
  });

  it("rejects replies past the per-comment budget", () => {
    const replies: CanvasCommentReply[] = Array.from(
      { length: CANVAS_MAX_REPLIES_PER_COMMENT },
      (_, index) => ({
        replyId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}` as never,
        commentId: ids.comment,
        author: actor,
        body: "reply",
        createdAt: now,
      }),
    );
    const state: CanvasCommentState = {
      comments: [comment()],
      replies,
      sequence: replies.length,
    };
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-reply",
        canvasId: ids.canvas,
        commentId: ids.comment,
        replyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
        author: actor,
        body: "One too many.",
        expectedSequence: state.sequence,
        issuedAt: "2026-08-01T21:00:01.000Z" as never,
      },
      state,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "reply-budget-exceeded" });
  });

  it("admits resolving and deleting an existing comment", () => {
    const state: CanvasCommentState = {
      comments: [comment()],
      replies: [],
      sequence: 1,
    };
    const resolved = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-resolve",
        canvasId: ids.canvas,
        commentId: ids.comment,
        resolvedBy: actor,
        expectedSequence: 1,
        issuedAt: "2026-08-01T21:00:01.000Z" as never,
      },
      state,
    );
    expect(resolved.kind).toBe("accepted");

    const deleted = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-delete",
        canvasId: ids.canvas,
        commentId: ids.comment,
        deletedBy: actor,
        expectedSequence: 1,
        issuedAt: "2026-08-01T21:00:01.000Z" as never,
      },
      state,
    );
    expect(deleted.kind).toBe("accepted");
  });

  it("records that a comment was sent to the agent at the Canvas version it saw, and refuses one that does not exist", () => {
    const state: CanvasCommentState = { comments: [comment()], replies: [], sequence: 1 };
    const sent = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-send-to-agent",
        canvasId: ids.canvas,
        commentId: ids.comment,
        sentBy: actor,
        canvasSequence: 4,
        expectedSequence: 1,
        issuedAt: "2026-08-01T21:00:01.000Z" as never,
      },
      state,
    );
    expect(sent.kind).toBe("accepted");
    if (sent.kind !== "accepted" || !("sentBy" in sent.event)) throw new Error("expected sent");
    const next = applyCanvasCommentEvent(state, { kind: "sent-to-agent", event: sent.event });
    expect(next.sequence).toBe(2);
    expect(next.comments[0]?.sentToAgent).toEqual({
      canvasSequence: 4,
      sentAt: "2026-08-01T21:00:01.000Z",
    });

    const missing = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-send-to-agent",
        canvasId: ids.canvas,
        commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9",
        sentBy: actor,
        canvasSequence: 4,
        expectedSequence: 1,
        issuedAt: now,
      },
      state,
    );
    expect(missing).toMatchObject({ kind: "rejected", code: "unknown-comment" });
  });

  it("rejects resolving or deleting a comment that does not exist", () => {
    const resolve = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-resolve",
        canvasId: ids.canvas,
        commentId: ids.comment,
        resolvedBy: actor,
        expectedSequence: 0,
        issuedAt: now,
      },
      emptyState,
    );
    expect(resolve).toMatchObject({ kind: "rejected", code: "unknown-comment" });

    const deleteCommand = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-delete",
        canvasId: ids.canvas,
        commentId: ids.comment,
        deletedBy: actor,
        expectedSequence: 0,
        issuedAt: now,
      },
      emptyState,
    );
    expect(deleteCommand).toMatchObject({ kind: "rejected", code: "unknown-comment" });
  });

  it("rejects comments past the canvas-wide budget", () => {
    const comments = Array.from({ length: CANVAS_MAX_COMMENTS_PER_CANVAS }, (_, index) => ({
      commentId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}` as never,
      anchor: { kind: "block" as const, blockId: "heading-block" as never },
      author: actor,
      body: "comment",
      createdAt: now,
    }));
    const state: CanvasCommentState = {
      comments,
      replies: [],
      sequence: comments.length,
    };
    const result = admitCanvasCommentCommand(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: actor,
        body: "One too many.",
        expectedSequence: state.sequence,
        issuedAt: "2026-08-01T21:00:01.000Z" as never,
      },
      state,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "comment-budget-exceeded" });
  });
});

describe("Canvas diagram layout revision policy", () => {
  it("applies node positions and produces a new immutable version", () => {
    const current = diagramVersion();
    const result = admitCanvasDiagramLayoutRevision(
      {
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blockId: "diagram-block" as never,
        positions: [
          { nodeId: "client" as never, x: 400, y: 500 },
          { nodeId: "server" as never, x: 600, y: 500 },
        ],
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      current,
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") throw new Error("expected accepted");
    expect(result.next.sequence).toBe(2);
    expect(result.next.definition.blocks[0]?.kind).toBe("diagram");
    if (result.next.definition.blocks[0]?.kind !== "diagram") throw new Error("expected diagram");
    expect(result.next.definition.blocks[0].layout).toBe("manual");
    const client = result.next.definition.blocks[0].nodes.find((node) => node.nodeId === "client");
    expect(client?.x).toBe(400);
    expect(client?.y).toBe(500);
    expect(client?.positioned).toBe(true);
  });

  it("rejects a stale expected sequence", () => {
    const current = diagramVersion();
    const result = admitCanvasDiagramLayoutRevision(
      {
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blockId: "diagram-block" as never,
        positions: [{ nodeId: "client" as never, x: 400, y: 500 }],
        actor,
        expectedSequence: 5,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      current,
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "stale-version" });
  });

  it("rejects positioning an unknown node", () => {
    const current = diagramVersion();
    const result = admitCanvasDiagramLayoutRevision(
      {
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blockId: "diagram-block" as never,
        positions: [{ nodeId: "missing" as never, x: 400, y: 500 }],
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      current,
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "unknown-node" });
  });

  it("rejects targeting a non-diagram block", () => {
    const current = decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: ids.canvas,
      versionId: ids.version,
      sequence: 1,
      definition: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "No diagram",
        provenance,
        sourceManifest: [],
        blocks: [
          {
            blockId: "heading-block" as never,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "heading" as const,
            level: 1,
            text: "Title",
          },
        ],
      },
      createdBy: actor,
      createdAt: now,
    });
    const result = admitCanvasDiagramLayoutRevision(
      {
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blockId: "heading-block" as never,
        positions: [{ nodeId: "client" as never, x: 400, y: 500 }],
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      current,
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "not-a-diagram" });
  });

  it("rejects a system-authored layout revision", () => {
    const current = diagramVersion();
    const result = admitCanvasDiagramLayoutRevision(
      {
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blockId: "diagram-block" as never,
        positions: [{ nodeId: "client" as never, x: 400, y: 500 }],
        actor: system,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      current,
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "unauthorized" });
  });
});

describe("Canvas flow screen drag policy", () => {
  function flowVersion(): CanvasVersion {
    return decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: ids.canvas,
      versionId: ids.version,
      sequence: 1,
      definition: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "Search flow",
        provenance,
        sourceManifest: [],
        blocks: [
          {
            blockId: "search" as never,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "mockup" as const,
            device: "phone" as const,
            title: "Search",
            nodes: [
              { nodeId: "window" as never, component: "window" as const, label: "Search" },
              {
                nodeId: "go" as never,
                parentId: "window" as never,
                component: "button" as const,
                label: "Go",
              },
            ],
          },
          {
            blockId: "app-flow" as never,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "flow" as const,
            title: "Search flow",
            screens: [{ screenId: "s1" as never, blockId: "search" as never }],
            edges: [],
          },
        ],
      },
      createdBy: actor,
      createdAt: now,
    });
  }

  it("applies a screen's position and marks the board manual", () => {
    const result = admitCanvasDiagramLayoutRevision(
      {
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blockId: "app-flow" as never,
        positions: [{ nodeId: "s1" as never, x: 120, y: 80 }],
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      flowVersion(),
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") throw new Error("expected accepted");
    expect(result.next.sequence).toBe(2);
    const flow = result.next.definition.blocks[1];
    if (flow?.kind !== "flow") throw new Error("expected a flow");
    expect(flow.layout).toBe("manual");
    const screen = flow.screens[0];
    expect(screen?.x).toBe(120);
    expect(screen?.y).toBe(80);
    expect(screen?.positioned).toBe(true);
  });

  it("rejects a drag that names a screen the flow does not hold", () => {
    const result = admitCanvasDiagramLayoutRevision(
      {
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blockId: "app-flow" as never,
        positions: [{ nodeId: "missing" as never, x: 10, y: 10 }],
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      flowVersion(),
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "unknown-node" });
  });

  it("rejects a drag aimed at a block that is not a board", () => {
    const result = admitCanvasDiagramLayoutRevision(
      {
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blockId: "search" as never,
        positions: [{ nodeId: "s1" as never, x: 10, y: 10 }],
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      flowVersion(),
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "not-a-diagram" });
  });
});

describe("Canvas comment replay", () => {
  const empty = EMPTY_CANVAS_COMMENT_STATE;

  function admitted(input: unknown, state: CanvasCommentState, origin?: CanvasCommentOrigin) {
    const result = admitCanvasCommentCommand(input, state, origin);
    if (result.kind !== "accepted") throw new Error(`expected accepted, got ${result.code}`);
    return result.event;
  }

  it("records the device a comment came through beside its author, never from the command", () => {
    const event = admitted(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: actor,
        body: "From the phone",
        expectedSequence: 0,
        issuedAt: now,
      },
      empty,
      { kind: "remote-device", deviceId: "device-1" },
    );
    expect("comment" in event ? event.comment.origin : undefined).toEqual({
      kind: "remote-device",
      deviceId: "device-1",
    });
    expect("comment" in event ? event.comment.author : undefined).toEqual(actor);
  });

  it("rebuilds the same threads from the journal whether frames are applied once or twice", () => {
    const added = admitted(
      {
        kind: "canvas-comment-add",
        canvasId: ids.canvas,
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "heading-block" as never },
        author: actor,
        body: "Rename this",
        expectedSequence: 0,
        issuedAt: now,
      },
      empty,
    );
    if (!("comment" in added)) throw new Error("expected comment");
    const afterAdd = applyCanvasCommentEvent(empty, { kind: "added", event: added });
    const replied = admitted(
      {
        kind: "canvas-comment-reply",
        canvasId: ids.canvas,
        commentId: ids.comment,
        replyId: ids.reply,
        author: agent,
        body: "Done",
        expectedSequence: 1,
        issuedAt: now,
      },
      afterAdd,
    );
    if (!("reply" in replied)) throw new Error("expected reply");
    const afterReply = applyCanvasCommentEvent(afterAdd, { kind: "replied", event: replied });
    const resolved = admitted(
      {
        kind: "canvas-comment-resolve",
        canvasId: ids.canvas,
        commentId: ids.comment,
        resolvedBy: actor,
        expectedSequence: 2,
        issuedAt: now,
      },
      afterReply,
    );
    if (!("resolvedBy" in resolved)) throw new Error("expected resolution");
    const once = applyCanvasCommentEvent(afterReply, { kind: "resolved", event: resolved });
    const twice = applyCanvasCommentEvent(once, { kind: "resolved", event: resolved });
    expect(twice).toEqual(once);
    expect(once.sequence).toBe(3);
    expect(once.comments[0]?.resolvedBy).toEqual(actor);
    expect(once.replies).toHaveLength(1);

    const deleted = admitted(
      {
        kind: "canvas-comment-delete",
        canvasId: ids.canvas,
        commentId: ids.comment,
        deletedBy: actor,
        expectedSequence: 3,
        issuedAt: now,
      },
      once,
    );
    if (!("deletedBy" in deleted)) throw new Error("expected deletion");
    const gone = applyCanvasCommentEvent(once, { kind: "deleted", event: deleted });
    expect(gone).toEqual({ sequence: 4, comments: [], replies: [] });
  });
});

function planVersion(): CanvasVersion {
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: ids.canvas,
    versionId: ids.version,
    sequence: 1,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Plan",
      provenance,
      sourceManifest: [],
      blocks: [
        {
          blockId: "plan-block",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "plan",
          title: "Launch plan",
          phases: [{ phaseId: "build", title: "Build" }],
          tasks: [
            { taskId: "api", phaseId: "build", title: "Ship the API", status: "doing" },
            { taskId: "docs", phaseId: "build", title: "Write the docs", status: "todo" },
          ],
        },
      ],
    },
    createdBy: agent,
    createdAt: now,
  });
}

function planTaskCommand(overrides: Record<string, unknown> = {}) {
  return {
    kind: "canvas-plan-task-revise",
    canvasId: ids.canvas,
    versionId: ids.nextVersion,
    blockId: "plan-block",
    taskId: "api",
    status: "done",
    actor,
    expectedSequence: 1,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    issuedAt: now,
    ...overrides,
  };
}

describe("Canvas plan task revision policy", () => {
  it("records a person checking a task off as a new version that changes only that task", () => {
    const result = admitCanvasPlanTaskRevision(
      planTaskCommand(),
      planVersion(),
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    expect(result.next.sequence).toBe(2);
    expect(result.next.createdBy).toEqual(actor);
    const block = result.next.definition.blocks[0];
    if (block?.kind !== "plan") throw new Error("expected a plan");
    expect(block.tasks.map((task) => [task.taskId, task.status])).toEqual([
      ["api", "done"],
      ["docs", "todo"],
    ]);
  });

  it("refuses a stale sequence, a block that is not a plan, and a task the plan does not hold", () => {
    const current = planVersion();
    const admit = (overrides: Record<string, unknown>) =>
      admitCanvasPlanTaskRevision(planTaskCommand(overrides), current, ids.nextVersion, now);
    expect(admit({ expectedSequence: 2 })).toMatchObject({ code: "stale-version" });
    expect(admit({ blockId: "missing" })).toMatchObject({ code: "not-a-plan" });
    expect(admit({ taskId: "ghost" })).toMatchObject({ code: "unknown-task" });
  });
});

describe("Canvas deck proposal policy", () => {
  it("derives the deck from the document's own blocks and journals a version", () => {
    const result = admitCanvasDeckProposal(
      {
        kind: "canvas-deck-propose",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      deckVersion(),
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") throw new Error("expected accepted");
    expect(result.next.sequence).toBe(2);
    const deck = result.next.definition.blocks.at(-1);
    expect(deck?.kind).toBe("deck");
    if (deck?.kind !== "deck") throw new Error("expected a deck");
    // The document's screen and its number are the slides, in order.
    expect(deck.slides.map((slide) => String(slide.blockId))).toEqual(["screen", "signups"]);
  });

  it("refuses a document with too little to present", () => {
    const thin = deckVersion();
    // Drop the mockup so only the chart remains: one slide is not a deck.
    const definition = thin.definition;
    const oneBlock = {
      ...definition,
      blocks: definition.blocks.filter((block) => block.kind === "chart"),
    };
    const result = admitCanvasDeckProposal(
      {
        kind: "canvas-deck-propose",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      { ...thin, definition: oneBlock },
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(result).toMatchObject({ kind: "rejected", code: "nothing-to-present" });
  });
});

describe("admitCanvasDocumentRevision and applyCanvasBlockEdits", () => {
  it("applies replace, insert-after, move, and delete block edits while preserving untouched blocks", () => {
    const initial = deckVersion().definition.blocks;
    const inserted = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text" as const,
      blockId: "notes" as never,
      text: "Updated **summary**",
    };
    const edited = applyCanvasBlockEdits(initial, [
      { op: "insert-after", afterBlockId: "screen" as never, block: inserted },
      { op: "move", blockId: "signups" as never, afterBlockId: "screen" as never },
      {
        op: "replace",
        blockId: "notes" as never,
        block: { ...inserted, text: "Revised **summary**" },
      },
      { op: "delete", blockId: "screen" as never },
    ]);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.blocks.map((block) => String(block.blockId))).toEqual(["signups", "notes"]);
    const notesBlock = edited.blocks[1];
    expect(notesBlock?.kind === "rich-text" ? notesBlock.text : "").toBe("Revised **summary**");
  });

  it("refuses a document revision whose expectedSequence is stale and accepts one matching head", () => {
    const head = deckVersion();
    const stale = admitCanvasDocumentRevision(
      {
        kind: "canvas-document-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        blocks: head.definition.blocks,
        actor,
        expectedSequence: 2,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      head,
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(stale).toMatchObject({ kind: "rejected", code: "stale-version" });

    const accepted = admitCanvasDocumentRevision(
      {
        kind: "canvas-document-revise",
        canvasId: ids.canvas,
        versionId: ids.nextVersion,
        title: "Updated Launch Review",
        blocks: head.definition.blocks,
        actor,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
      },
      head,
      ids.nextVersion,
      "2026-08-01T21:00:01.000Z" as never,
    );
    expect(accepted.kind).toBe("accepted");
    if (accepted.kind !== "accepted") return;
    expect(accepted.next.sequence).toBe(2);
    expect(accepted.next.definition.title).toBe("Updated Launch Review");
  });

  it("keeps the page setup a revision leaves out, sets the one it carries, and clears it with an empty one", () => {
    const head = deckVersion();
    const revise = (version: CanvasVersion, document?: unknown) =>
      admitCanvasDocumentRevision(
        {
          kind: "canvas-document-revise",
          canvasId: ids.canvas,
          versionId: ids.nextVersion,
          blocks: version.definition.blocks,
          ...(document === undefined ? {} : { document }),
          actor,
          expectedSequence: version.sequence,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          issuedAt: now,
        },
        version,
        ids.nextVersion,
        "2026-08-01T21:00:01.000Z" as never,
      );
    const set = revise(head, { subtitle: "For the board", page: { size: "letter", cover: true } });
    expect(set.kind).toBe("accepted");
    if (set.kind !== "accepted") return;
    expect(set.next.definition.document).toEqual({
      subtitle: "For the board",
      page: { size: "letter", cover: true },
    });
    const withSetup = { ...set.next, versionId: ids.version, sequence: 1 } as CanvasVersion;
    const kept = revise(withSetup);
    expect(kept.kind === "accepted" ? kept.next.definition.document?.page?.size : undefined).toBe(
      "letter",
    );
    const cleared = revise(withSetup, {});
    expect(cleared.kind === "accepted" ? cleared.next.definition.document : "refused").toBe(
      undefined,
    );
    // A running text past its limit is refused before anything is written.
    expect(revise(head, { page: { size: "a4", header: "x".repeat(121) } })).toMatchObject({
      kind: "rejected",
      code: "malformed-request",
    });
  });

  it("refuses a flow link to the screen itself, to a screen the flow lacks, or under a taken id, before any version", () => {
    const head = deckVersion();
    const second = {
      blockId: "second" as never,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "mockup" as const,
      device: "phone" as const,
      title: "Second",
      nodes: [{ nodeId: "window" as never, component: "window" as const, label: "Second" }],
    };
    const revise = (edges: ReadonlyArray<Record<string, string>>) =>
      admitCanvasDocumentRevision(
        {
          kind: "canvas-document-revise",
          canvasId: ids.canvas,
          versionId: ids.nextVersion,
          blocks: [
            ...head.definition.blocks,
            second,
            {
              blockId: "app-flow",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "flow",
              title: "App flow",
              screens: [
                { screenId: "s1", blockId: "screen" },
                { screenId: "s2", blockId: "second" },
              ],
              edges,
            },
          ],
          actor,
          expectedSequence: 1,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          issuedAt: now,
        },
        head,
        ids.nextVersion,
        "2026-08-01T21:00:01.000Z" as never,
      );

    const linked = revise([
      { edgeId: "link-1", fromScreenId: "s1", toScreenId: "s2", transition: "push" },
    ]);
    expect(linked.kind).toBe("accepted");
    expect(revise([{ edgeId: "link-1", fromScreenId: "s1", toScreenId: "s1" }])).toMatchObject({
      kind: "rejected",
      message: expect.stringContaining("from a screen to itself"),
    });
    expect(revise([{ edgeId: "link-1", fromScreenId: "s1", toScreenId: "s9" }])).toMatchObject({
      kind: "rejected",
      message: expect.stringContaining("to a screen it does not hold"),
    });
    expect(
      revise([
        { edgeId: "link-1", fromScreenId: "s1", toScreenId: "s2" },
        { edgeId: "link-1", fromScreenId: "s2", toScreenId: "s1" },
      ]),
    ).toMatchObject({
      kind: "rejected",
      message: expect.stringContaining("two edges with the id link-1"),
    });
  });
});

function deckVersion(): CanvasVersion {
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: ids.canvas,
    versionId: ids.version,
    sequence: 1,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Launch review",
      provenance,
      sourceManifest: [],
      blocks: [
        {
          blockId: "screen" as never,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "mockup" as const,
          device: "phone" as const,
          title: "Screen",
          nodes: [{ nodeId: "window" as never, component: "window" as const, label: "Screen" }],
        },
        {
          blockId: "signups" as never,
          schemaVersion: 1,
          kind: "metric" as const,
          label: "Weekly signups",
          value: 1284,
        },
      ],
    },
    createdBy: actor,
    createdAt: now,
  });
}
