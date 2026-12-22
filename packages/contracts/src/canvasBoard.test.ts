import { describe, expect, it } from "vitest";
import {
  CANVAS_COMMENT_MAX_PARTS,
  CANVAS_COMMENT_STROKE_MAX_POINTS,
  CANVAS_SCHEMA_VERSION,
  canvasCommentAnchorBlockIds,
  canvasCommentAnchorParts,
  decodeCanvasComment,
  decodeCanvasCommentAdded,
  decodeCanvasCommentAnchor,
  decodeCanvasCommentCommand,
  decodeCanvasCommentDeleted,
  decodeCanvasCommentReplied,
  decodeCanvasCommentReply,
  decodeCanvasCommentResolved,
  decodeCanvasDiagramLayoutReviseCommand,
  decodeCanvasDiagramLayoutRevised,
  decodeCanvasDiagramNodePosition,
} from "./canvasBoard";

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111",
  comment: "22222222-2222-4222-8222-222222222222",
  reply: "33333333-3333-4333-8333-333333333333",
  region: "44444444-4444-4444-8444-444444444444",
  version: "55555555-5555-4555-8555-555555555555",
  actor: "66666666-6666-4666-8666-666666666666",
} as const;

const actor = { kind: "local-user" as const, actorId: ids.actor };

const anchor = {
  kind: "region" as const,
  blockId: "diagram-block",
  regionId: ids.region,
  x: 10,
  y: 20,
  width: 100,
  height: 80,
} as const;

describe("Canvas board comment contracts", () => {
  const stroke = {
    kind: "stroke" as const,
    blockId: "chart-block",
    strokeId: ids.region,
    points: [
      { x: 10, y: 20 },
      { x: 12.5, y: 24 },
      { x: 100, y: 0 },
    ],
  };

  it("decodes a comment anchored to a freehand stroke over a block", () => {
    const decoded = decodeCanvasCommentAnchor(stroke);
    expect(decoded.kind).toBe("stroke");
    expect(decoded.kind === "stroke" ? decoded.points.length : 0).toBe(3);
  });

  it("refuses a stroke that is one point, runs past its bound, or leaves its block", () => {
    const point = { x: 50, y: 50 };
    expect(() => decodeCanvasCommentAnchor({ ...stroke, points: [point] })).toThrow();
    expect(() =>
      decodeCanvasCommentAnchor({
        ...stroke,
        points: Array.from({ length: CANVAS_COMMENT_STROKE_MAX_POINTS + 1 }, () => point),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasCommentAnchor({ ...stroke, points: [point, { x: 100.5, y: 50 }] }),
    ).toThrow();
    expect(() =>
      decodeCanvasCommentAnchor({ ...stroke, points: [point, { x: 50, y: -1 }] }),
    ).toThrow();
  });

  it("decodes a comment anchored to a region", () => {
    const comment = decodeCanvasComment({
      commentId: ids.comment,
      anchor,
      author: actor,
      body: "This edge feels wrong.",
      createdAt: "2026-08-01T21:00:00.000Z",
    });
    expect(comment.anchor.kind).toBe("region");
    expect(comment.body).toBe("This edge feels wrong.");
  });

  it("decodes a row anchor by the row's stable id and refuses one by position", () => {
    expect(decodeCanvasCommentAnchor({ kind: "row", blockId: "vendors", rowId: "acme" })).toEqual({
      kind: "row",
      blockId: "vendors",
      rowId: "acme",
    });
    expect(() =>
      decodeCanvasCommentAnchor({ kind: "row", blockId: "vendors", rowIndex: 0 }),
    ).toThrow();
    expect(() =>
      decodeCanvasCommentAnchor({ kind: "row", blockId: "vendors", rowId: "acme", rowIndex: 0 }),
    ).toThrow();
  });

  it("decodes comment anchors for block, node, and edge", () => {
    expect(
      decodeCanvasCommentAnchor({
        kind: "block",
        blockId: "heading-block",
      }).kind,
    ).toBe("block");
    expect(
      decodeCanvasCommentAnchor({
        kind: "node",
        blockId: "diagram-block",
        nodeId: "server",
      }).kind,
    ).toBe("node");
    expect(
      decodeCanvasCommentAnchor({
        kind: "edge",
        blockId: "diagram-block",
        edgeId: "client-server",
      }).kind,
    ).toBe("edge");
  });

  it("decodes a comment on several parts, placed on its first part's block", () => {
    const parts = {
      kind: "parts",
      blockId: "revenue",
      parts: [
        { kind: "block", blockId: "revenue" },
        { kind: "row", blockId: "vendors", rowId: "acme" },
        { kind: "node", blockId: "flow", nodeId: "checkout" },
        { kind: "block", blockId: "vendors" },
      ],
    };
    const decoded = decodeCanvasCommentAnchor(parts);
    expect(decoded).toEqual(parts);
    expect(canvasCommentAnchorParts(decoded).map((part) => part.kind)).toEqual([
      "block",
      "row",
      "node",
      "block",
    ]);
    // Each block once, the first part's first.
    expect(canvasCommentAnchorBlockIds(decoded)).toEqual(["revenue", "vendors", "flow"]);
    const single = decodeCanvasCommentAnchor({ kind: "block", blockId: "revenue" });
    expect(canvasCommentAnchorParts(single)).toEqual([single]);
    expect(canvasCommentAnchorBlockIds(single)).toEqual(["revenue"]);
    expect(
      decodeCanvasComment({
        commentId: ids.comment,
        anchor: parts,
        author: actor,
        body: "These two disagree.",
        createdAt: "2026-08-01T21:00:00.000Z",
      }).anchor.kind,
    ).toBe("parts");
  });

  it("refuses a comment on one part, too many, a part twice, a drawn mark, or another block", () => {
    const block = (blockId: string) => ({ kind: "block", blockId });
    const partsOf = (parts: ReadonlyArray<unknown>, blockId = "a") => ({
      kind: "parts",
      blockId,
      parts,
    });
    expect(() => decodeCanvasCommentAnchor(partsOf([block("a")]))).toThrow();
    expect(() =>
      decodeCanvasCommentAnchor(
        partsOf(
          Array.from({ length: CANVAS_COMMENT_MAX_PARTS + 1 }, (_, index) =>
            block(index === 0 ? "a" : `b${String(index)}`),
          ),
        ),
      ),
    ).toThrow();
    expect(
      decodeCanvasCommentAnchor(
        partsOf(
          Array.from({ length: CANVAS_COMMENT_MAX_PARTS }, (_, index) =>
            block(index === 0 ? "a" : `b${String(index)}`),
          ),
        ),
      ).kind,
    ).toBe("parts");
    expect(() => decodeCanvasCommentAnchor(partsOf([block("a"), block("a")]))).toThrow(
      /names each of its parts once/,
    );
    expect(() =>
      decodeCanvasCommentAnchor(partsOf([block("a"), { ...anchor, blockId: "a" }])),
    ).toThrow();
    expect(() => decodeCanvasCommentAnchor(partsOf([block("a"), stroke]))).toThrow();
    expect(() => decodeCanvasCommentAnchor(partsOf([block("b"), block("a")]))).toThrow(
      /first part's block/,
    );
  });

  it("decodes add, reply, resolve, and delete commands", () => {
    const add = decodeCanvasCommentCommand({
      kind: "canvas-comment-add",
      canvasId: ids.canvas,
      commentId: ids.comment,
      anchor: { kind: "block", blockId: "heading-block" },
      author: actor,
      body: "Add command",
      expectedSequence: 5,
      issuedAt: "2026-08-01T21:00:00.000Z",
    });
    expect(add).toMatchObject({ _tag: "Success", success: { kind: "canvas-comment-add" } });

    const reply = decodeCanvasCommentCommand({
      kind: "canvas-comment-reply",
      canvasId: ids.canvas,
      commentId: ids.comment,
      replyId: ids.reply,
      author: actor,
      body: "Reply command",
      expectedSequence: 6,
      issuedAt: "2026-08-01T21:00:00.000Z",
    });
    expect(reply).toMatchObject({ _tag: "Success", success: { kind: "canvas-comment-reply" } });

    const resolve = decodeCanvasCommentCommand({
      kind: "canvas-comment-resolve",
      canvasId: ids.canvas,
      commentId: ids.comment,
      resolvedBy: actor,
      expectedSequence: 7,
      issuedAt: "2026-08-01T21:00:00.000Z",
    });
    expect(resolve).toMatchObject({ _tag: "Success", success: { kind: "canvas-comment-resolve" } });

    const deleteCommand = decodeCanvasCommentCommand({
      kind: "canvas-comment-delete",
      canvasId: ids.canvas,
      commentId: ids.comment,
      deletedBy: actor,
      expectedSequence: 8,
      issuedAt: "2026-08-01T21:00:00.000Z",
    });
    expect(deleteCommand).toMatchObject({
      _tag: "Success",
      success: { kind: "canvas-comment-delete" },
    });
  });

  it("decodes comment events", () => {
    const comment = decodeCanvasComment({
      commentId: ids.comment,
      anchor: { kind: "block", blockId: "heading-block" },
      author: actor,
      body: "A comment",
      createdAt: "2026-08-01T21:00:00.000Z",
    });
    decodeCanvasCommentAdded({
      canvasId: ids.canvas,
      comment,
      sequence: 1,
    });

    const reply = decodeCanvasCommentReply({
      replyId: ids.reply,
      commentId: ids.comment,
      author: actor,
      body: "A reply",
      createdAt: "2026-08-01T21:00:00.000Z",
    });
    decodeCanvasCommentReplied({
      canvasId: ids.canvas,
      reply,
      sequence: 2,
    });

    decodeCanvasCommentResolved({
      canvasId: ids.canvas,
      commentId: ids.comment,
      resolvedBy: actor,
      resolvedAt: "2026-08-01T21:00:01.000Z",
      sequence: 3,
    });

    decodeCanvasCommentDeleted({
      canvasId: ids.canvas,
      commentId: ids.comment,
      deletedBy: actor,
      deletedAt: "2026-08-01T21:00:02.000Z",
      sequence: 4,
    });
  });

  it("rejects a comment body that is empty or too long", () => {
    expect(() =>
      decodeCanvasComment({
        commentId: ids.comment,
        anchor,
        author: actor,
        body: "",
        createdAt: "2026-08-01T21:00:00.000Z",
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasComment({
        commentId: ids.comment,
        anchor,
        author: actor,
        body: "x".repeat(4097),
        createdAt: "2026-08-01T21:00:00.000Z",
      }),
    ).toThrow();
  });

  it("returns an unknown comment command kind as a decoding failure", () => {
    expect(
      decodeCanvasCommentCommand({
        kind: "canvas-comment-edit",
        canvasId: ids.canvas,
        commentId: ids.comment,
        author: actor,
        body: "edit",
        expectedSequence: 1,
        issuedAt: "2026-08-01T21:00:00.000Z",
      })._tag,
    ).toBe("Failure");
  });
});

describe("Canvas board diagram layout revision contracts", () => {
  it("decodes a layout revise command", () => {
    const command = decodeCanvasDiagramLayoutReviseCommand({
      kind: "canvas-diagram-layout-revise",
      canvasId: ids.canvas,
      versionId: ids.version,
      blockId: "diagram-block",
      positions: [
        { nodeId: "client", x: 100, y: 200 },
        { nodeId: "server", x: 300, y: 200 },
      ],
      actor,
      expectedSequence: 3,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      issuedAt: "2026-08-01T21:00:00.000Z",
    });
    expect(command.positions).toHaveLength(2);
    expect(command.actor.kind).toBe("local-user");
  });

  it("decodes a layout revised event", () => {
    decodeCanvasDiagramLayoutRevised({
      canvasId: ids.canvas,
      versionId: ids.version,
      blockId: "diagram-block",
      positions: [{ nodeId: "client", x: 100, y: 200 }],
      actor,
      sequence: 4,
      revisedAt: "2026-08-01T21:00:00.000Z",
    });
  });

  it("rejects empty layout revisions", () => {
    const command = {
      kind: "canvas-diagram-layout-revise",
      canvasId: ids.canvas,
      versionId: ids.version,
      blockId: "diagram-block",
      positions: [],
      actor,
      expectedSequence: 3,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      issuedAt: "2026-08-01T21:00:00.000Z",
    };
    expect(() => decodeCanvasDiagramLayoutReviseCommand(command)).toThrow();
    expect(() =>
      decodeCanvasDiagramLayoutRevised({
        canvasId: ids.canvas,
        versionId: ids.version,
        blockId: "diagram-block",
        positions: [],
        actor,
        sequence: 4,
        revisedAt: "2026-08-01T21:00:00.000Z",
      }),
    ).toThrow();
  });

  it("rejects non-finite positions", () => {
    expect(() => decodeCanvasDiagramNodePosition({ nodeId: "client", x: NaN, y: 200 })).toThrow();
    expect(() =>
      decodeCanvasDiagramNodePosition({ nodeId: "client", x: 100, y: Infinity }),
    ).toThrow();
  });

  it("rejects a layout revise command without the current schema version", () => {
    expect(() =>
      decodeCanvasDiagramLayoutReviseCommand({
        kind: "canvas-diagram-layout-revise",
        canvasId: ids.canvas,
        versionId: ids.version,
        blockId: "diagram-block",
        positions: [{ nodeId: "client", x: 100, y: 200 }],
        actor,
        expectedSequence: 3,
        schemaVersion: CANVAS_SCHEMA_VERSION + 1,
        issuedAt: "2026-08-01T21:00:00.000Z",
      }),
    ).toThrow();
  });
});
