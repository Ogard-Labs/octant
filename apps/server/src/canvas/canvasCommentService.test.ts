import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasCommentAnchor,
  decodeCanvasId,
  decodeCanvasVersion,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  CANVAS_COMMENT_AGGREGATE_TYPE,
  CanvasCommentService,
  registerCanvasCommentEvents,
} from "./canvasCommentService";
import { CanvasProjection } from "./canvasProjection";

const directories: Array<string> = [];
const now = "2026-08-01T21:00:00.000Z";

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  project: "66666666-6666-4666-8666-666666666666",
  thread: "77777777-7777-4777-8777-777777777777",
  provider: "88888888-8888-4888-8888-888888888888",
  actor: "99999999-9999-4999-8999-999999999999",
  comment: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  reply: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
} as const;

const canvasId = decodeCanvasId(ids.canvas);
const actor = { kind: "local-user", actorId: ids.actor } as const;
const eventActor = Schema.decodeUnknownSync(EventActor)(actor);
const context = { mode: "chat", projectId: ids.project } as const;
const project = { id: ids.project, type: "chat", lifecycle: "active" } as const;

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-canvas-comments-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

/** The journal as a host reads it that cannot make sense of one frame's payload. */
function withUnreadableFrame(journal: Journal, eventId: string) {
  return {
    append: journal.append.bind(journal),
    replayAggregateType: (cursor: Parameters<Journal["replayAggregateType"]>[0]) =>
      journal
        .replayAggregateType(cursor)
        .map((envelope) =>
          String(envelope.eventId) === eventId
            ? { ...envelope, payload: { written: "by a later Octant" } }
            : envelope,
        ),
  };
}

function fixture(authorize: () => boolean = () => true) {
  const projection = new CanvasProjection();
  projection.applyCreated({
    canvasId,
    version: decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: ids.canvas,
      versionId: ids.version,
      sequence: 1,
      definition: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "Board under review",
        provenance: {
          mode: "chat",
          hostId: "local",
          projectId: ids.project,
          threadId: ids.thread,
          actor,
          providerInstanceId: ids.provider,
          modelId: "octant-test-model",
          createdAt: now,
        },
        sourceManifest: [],
        blocks: [
          {
            blockId: "block-1",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "heading",
            level: 1,
            text: "A bounded artifact",
          },
          {
            blockId: "block-2",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "rich-text",
            text: "The plan the heading promises.",
          },
        ],
      },
      createdBy: actor,
      createdAt: now,
    }),
  });
  const journal = new Journal({
    connection: openConnection(),
    registry: registerCanvasCommentEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  let counter = 0;
  const uuid = () => `bbbbbbbb-bbbb-4bbb-8bbb-${(++counter).toString(16).padStart(12, "0")}`;
  const service = () =>
    new CanvasCommentService({ journal, projection, uuid, actor: eventActor }, { authorize });
  return { journal, projection, uuid, authorize, service };
}

function add(expectedSequence: number, body = "Rename the API box") {
  return {
    kind: "canvas-comment-add",
    canvasId: ids.canvas,
    commentId: ids.comment,
    anchor: { kind: "block", blockId: "block-1" },
    author: actor,
    body,
    expectedSequence,
    issuedAt: now,
  };
}

describe("CanvasCommentService", () => {
  it("keeps an agent's comments as its own, against the head, and refuses a workspace that cannot reach the Canvas", () => {
    const { service } = fixture();
    const comments = service();
    const agent = decodeCanvasActor({ kind: "agent", actorId: ids.provider });
    const kept = comments.addAgentComments({
      canvasId,
      context,
      project,
      author: agent,
      comments: [
        { anchor: { kind: "block", blockId: "block-1" } as never, body: "Hierarchy: one title." },
        { anchor: { kind: "block", blockId: "block-1" } as never, body: "Contrast passes." },
      ],
      issuedAt: now,
    });
    expect(kept).toEqual({
      kind: "accepted",
      commentIds: [expect.any(String), expect.any(String)],
    });
    const read = comments.comments(canvasId, context, project);
    expect(read.kind).toBe("ready");
    if (read.kind !== "ready") return;
    expect(read.sequence).toBe(2);
    expect(read.threads.map((thread) => thread.comment)).toEqual([
      expect.objectContaining({
        author: agent,
        origin: { kind: "host" },
        body: "Hierarchy: one title.",
        context: { versionId: ids.version, sequence: 1 },
      }),
      expect.objectContaining({ author: agent, body: "Contrast passes." }),
    ]);
    // A fresh service replays the journal to the same comments.
    expect(service().comments(canvasId, context, project)).toEqual(read);

    // Only an agent leaves comments this way; a person's go through `comment`.
    expect(
      comments.addAgentComments({
        canvasId,
        context,
        project,
        author: decodeCanvasActor(actor),
        comments: [{ anchor: { kind: "block", blockId: "block-1" } as never, body: "Mine" }],
        issuedAt: now,
      }),
    ).toMatchObject({ kind: "denied", commentIds: [] });

    const refused = fixture(() => false).service();
    expect(
      refused.addAgentComments({
        canvasId,
        context,
        project,
        author: agent,
        comments: [{ anchor: { kind: "block", blockId: "block-1" } as never, body: "Hidden" }],
        issuedAt: now,
      }),
    ).toMatchObject({ kind: "denied", commentIds: [] });
  });

  it("journals a comment, its reply, and its resolution, and rebuilds them after a restart", () => {
    const { service } = fixture();
    const first = service();
    expect(first.comment(add(0), context, project, { kind: "host" })).toEqual({
      kind: "accepted",
      canvasId,
      sequence: 1,
    });
    expect(
      first.comment(
        {
          kind: "canvas-comment-reply",
          canvasId: ids.canvas,
          commentId: ids.comment,
          replyId: ids.reply,
          author: actor,
          body: "Agreed",
          expectedSequence: 1,
          issuedAt: now,
        },
        context,
        project,
        { kind: "remote-device", deviceId: "phone-1" },
      ),
    ).toMatchObject({ kind: "accepted", sequence: 2 });
    expect(
      first.comment(
        {
          kind: "canvas-comment-resolve",
          canvasId: ids.canvas,
          commentId: ids.comment,
          resolvedBy: actor,
          expectedSequence: 2,
          issuedAt: now,
        },
        context,
        project,
        { kind: "host" },
      ),
    ).toMatchObject({ kind: "accepted", sequence: 3 });

    const restarted = service();
    const outcome = restarted.comments(canvasId, context, project);
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.sequence).toBe(3);
    expect(outcome.threads).toHaveLength(1);
    expect(outcome.threads[0]?.comment).toMatchObject({
      body: "Rename the API box",
      author: actor,
      origin: { kind: "host" },
      resolvedBy: actor,
    });
    expect(outcome.threads[0]?.replies[0]).toMatchObject({
      body: "Agreed",
      origin: { kind: "remote-device", deviceId: "phone-1" },
    });
  });

  it("journals a comment on a drawn line and rebuilds the line after a restart, and refuses a line that leaves its block", () => {
    const { service } = fixture();
    const points = [
      { x: 10, y: 20 },
      { x: 42.5, y: 61 },
    ];
    const onLine = (to: { readonly x: number; readonly y: number }) => ({
      ...add(0, "Why does it peak here?"),
      anchor: {
        kind: "stroke",
        blockId: "block-1",
        strokeId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        points: [points[0], to],
      },
    });
    const first = service();
    expect(
      first.comment(onLine({ x: 140, y: 61 }), context, project, { kind: "host" }),
    ).toMatchObject({ kind: "denied" });
    expect(
      first.comment(onLine({ x: 42.5, y: 61 }), context, project, { kind: "host" }),
    ).toMatchObject({ kind: "accepted", sequence: 1 });

    const outcome = service().comments(canvasId, context, project);
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.threads).toHaveLength(1);
    expect(outcome.threads[0]?.comment.anchor).toMatchObject({ kind: "stroke", points });
  });

  it("journals a comment and its resolution as the host's person even when the request names an agent", () => {
    const { service } = fixture();
    const comments = service();
    const agent = { kind: "agent", actorId: ids.provider } as const;
    expect(
      comments.comment({ ...add(0), author: agent }, context, project, { kind: "host" }),
    ).toMatchObject({ kind: "accepted", sequence: 1 });
    expect(
      comments.comment(
        {
          kind: "canvas-comment-resolve",
          canvasId: ids.canvas,
          commentId: ids.comment,
          resolvedBy: agent,
          expectedSequence: 1,
          issuedAt: now,
        },
        context,
        project,
        { kind: "host" },
      ),
    ).toMatchObject({ kind: "accepted", sequence: 2 });

    const outcome = comments.comments(canvasId, context, project);
    expect(outcome.kind === "ready" && outcome.threads[0]?.comment).toMatchObject({
      author: actor,
      resolvedBy: actor,
    });
  });

  it("records a send to the agent against the Canvas head the host holds and lists it for the agent tool", () => {
    const { service } = fixture();
    const comments = service();
    comments.comment(add(0), context, project, { kind: "host" });
    expect(
      comments.comment(
        {
          kind: "canvas-comment-send-to-agent",
          canvasId: ids.canvas,
          commentId: ids.comment,
          // The renderer's actor and version are both replaced by the host's.
          sentBy: { kind: "agent", actorId: ids.provider },
          canvasSequence: 9,
          expectedSequence: 1,
          issuedAt: now,
        },
        context,
        project,
        { kind: "host" },
      ),
    ).toMatchObject({ kind: "accepted", sequence: 2 });

    const restarted = service();
    const outcome = restarted.comments(canvasId, context, project);
    expect(outcome.kind === "ready" && outcome.threads[0]?.comment.sentToAgent).toEqual({
      canvasSequence: 1,
      sentAt: now,
    });
    expect(restarted.agentRequests(canvasId)).toEqual([
      {
        commentId: ids.comment,
        anchor: { kind: "block", blockId: "block-1" },
        body: "Rename the API box",
        replies: [],
        canvasSequence: 1,
      },
    ]);
  });

  it("keeps a sent comment pending through a person's edit and answers it only with an agent's version", () => {
    const { projection, service } = fixture();
    const comments = service();
    comments.comment(add(0), context, project, { kind: "host" });
    comments.comment(
      {
        kind: "canvas-comment-send-to-agent",
        canvasId: ids.canvas,
        commentId: ids.comment,
        sentBy: actor,
        canvasSequence: 1,
        expectedSequence: 1,
        issuedAt: now,
      },
      context,
      project,
      { kind: "host" },
    );
    const head = projection.getById(canvasId)?.currentVersion;
    if (head === undefined) throw new Error("fixture has no head");
    const appended = (sequence: number, createdBy: typeof head.createdBy) =>
      projection.applyVersion(canvasId, {
        ...head,
        versionId: `${String(sequence)}${ids.version.slice(1)}` as typeof head.versionId,
        sequence,
        createdBy,
      });

    appended(2, head.createdBy);
    expect(comments.agentRequests(canvasId).map((request) => request.commentId)).toEqual([
      ids.comment,
    ]);

    appended(3, decodeCanvasActor({ kind: "agent", actorId: ids.provider }));
    expect(comments.agentRequests(canvasId)).toEqual([]);
  });

  it("keeps step with a frame it cannot read, so the frames after it apply and the next comment lands", () => {
    const { journal, projection, uuid, authorize, service } = fixture();
    const first = service();
    expect(first.comment(add(0), context, project, { kind: "host" }).kind).toBe("accepted");
    const reply = (expectedSequence: number, replyId: string, body: string) =>
      first.comment(
        {
          kind: "canvas-comment-reply",
          canvasId: ids.canvas,
          commentId: ids.comment,
          replyId,
          author: actor,
          body,
          expectedSequence,
          issuedAt: now,
        },
        context,
        project,
        { kind: "host" },
      );
    expect(reply(1, ids.reply, "Unreadable later")).toMatchObject({ sequence: 2 });
    expect(reply(2, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4", "Agreed")).toMatchObject({
      sequence: 3,
    });
    const frames = journal.replayAggregate({
      aggregateType: CANVAS_COMMENT_AGGREGATE_TYPE,
      aggregateId: ids.canvas as never,
      afterVersion: 0,
      limit: 10,
    });
    const unreadable = frames[1];
    if (unreadable === undefined) throw new Error("expected the reply's frame");
    const restarted = new CanvasCommentService(
      {
        journal: withUnreadableFrame(journal, String(unreadable.eventId)),
        projection,
        uuid,
        actor: eventActor,
      },
      { authorize },
    );
    const outcome = restarted.comments(canvasId, context, project);
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    // Only what the unreadable frame said is missing.
    expect(outcome.sequence).toBe(3);
    expect(outcome.threads[0]?.replies.map((entry) => entry.body)).toEqual(["Agreed"]);
    expect(
      restarted.comment(
        { ...add(3, "Also this"), commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3" },
        context,
        project,
        { kind: "host" },
      ),
    ).toMatchObject({ kind: "accepted", sequence: 4 });
  });

  it("forgets an erased Canvas's comments", () => {
    const { service } = fixture();
    const live = service();
    expect(live.comment(add(0), context, project, { kind: "host" }).kind).toBe("accepted");
    live.forget([ids.canvas]);
    const outcome = live.comments(canvasId, context, project);
    expect(outcome.kind === "ready" ? outcome.threads : undefined).toEqual([]);
  });

  it("refuses the second of two comments written against the same sequence", () => {
    const { service } = fixture();
    const a = service();
    const b = service();
    expect(a.comment(add(0), context, project, { kind: "host" }).kind).toBe("accepted");
    const late = b.comment(
      { ...add(0, "Also this"), commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3" },
      context,
      project,
      { kind: "host" },
    );
    expect(late).toMatchObject({ kind: "denied", denialCode: "stale-version" });
    const reread = service().comments(canvasId, context, project);
    expect(reread.kind === "ready" ? reread.threads.length : undefined).toBe(1);
  });

  it("gives an unauthorized workspace no comment bodies and accepts no comments from it", () => {
    const { service } = fixture(() => false);
    const denied = service();
    expect(denied.comments(canvasId, context, project)).toEqual({
      kind: "unauthorized",
      canvasId,
    });
    expect(denied.comment(add(0), context, project, { kind: "host" })).toMatchObject({
      kind: "denied",
      denialCode: "unauthorized",
    });
  });

  it("deletes a comment with its replies and keeps the sequence moving", () => {
    const { service } = fixture();
    const live = service();
    live.comment(add(0), context, project, { kind: "host" });
    live.comment(
      {
        kind: "canvas-comment-reply",
        canvasId: ids.canvas,
        commentId: ids.comment,
        replyId: ids.reply,
        author: actor,
        body: "Agreed",
        expectedSequence: 1,
        issuedAt: now,
      },
      context,
      project,
      { kind: "host" },
    );
    expect(
      live.comment(
        {
          kind: "canvas-comment-delete",
          canvasId: ids.canvas,
          commentId: ids.comment,
          deletedBy: actor,
          expectedSequence: 2,
          issuedAt: now,
        },
        context,
        project,
        { kind: "host" },
      ),
    ).toMatchObject({ kind: "accepted", sequence: 3 });
    const outcome = service().comments(canvasId, context, project);
    expect(outcome).toMatchObject({ kind: "ready", sequence: 3, threads: [] });
  });

  it("journals a comment on several parts, refuses one that names them badly, and rebuilds it after a restart", () => {
    const { service } = fixture();
    const heading = { kind: "block", blockId: "block-1" } as const;
    const plan = { kind: "block", blockId: "block-2" } as const;
    const onParts = (anchor: unknown) => ({ ...add(0, "These two disagree"), anchor });
    const first = service();
    for (const { badly, why } of [
      {
        // Placed on a block that is not its first part's.
        badly: { kind: "parts", blockId: "block-2", parts: [heading, plan] },
        why: /first part's block/,
      },
      {
        // One part is no comment on several: the same anchor holds with two.
        badly: { kind: "parts", blockId: "block-1", parts: [heading] },
        why: undefined,
      },
      {
        // The same part twice.
        badly: { kind: "parts", blockId: "block-1", parts: [heading, heading] },
        why: /names each of its parts once/,
      },
    ]) {
      expect(first.comment(onParts(badly), context, project, { kind: "host" })).toMatchObject({
        kind: "denied",
        denialCode: "malformed-request",
      });
      expect(() => decodeCanvasCommentAnchor(badly)).toThrow(why);
    }
    expect(
      decodeCanvasCommentAnchor({ kind: "parts", blockId: "block-1", parts: [heading, plan] }),
    ).toMatchObject({ kind: "parts" });
    expect(
      first.comment(
        onParts({ kind: "parts", blockId: "block-1", parts: [heading, plan] }),
        context,
        project,
        { kind: "host" },
      ),
    ).toEqual({ kind: "accepted", canvasId, sequence: 1 });
    expect(
      first.comment(
        {
          kind: "canvas-comment-reply",
          canvasId: ids.canvas,
          commentId: ids.comment,
          replyId: ids.reply,
          author: actor,
          body: "The plan wins",
          expectedSequence: 1,
          issuedAt: now,
        },
        context,
        project,
        { kind: "host" },
      ),
    ).toMatchObject({ kind: "accepted", sequence: 2 });

    const outcome = service().comments(canvasId, context, project);
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.sequence).toBe(2);
    expect(outcome.threads).toHaveLength(1);
    expect(outcome.threads[0]?.comment).toMatchObject({
      body: "These two disagree",
      anchor: { kind: "parts", blockId: "block-1", parts: [heading, plan] },
    });
    expect(outcome.threads[0]?.replies[0]).toMatchObject({ body: "The plan wins" });
  });
});
