import { eventActorForPrincipal } from "../principalEventActor";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CommittedAppend,
  decodeEventActor,
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  WindowId,
  type ThreadMessageQueueScope,
  type ThreadMessageQueueSnapshot,
} from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { erasePurgedThread } from "../persistence/threadPurge";
import { ThreadRetentionThreadId } from "@octant/contracts";
import { THREAD_RETENTION_AGGREGATE_ID } from "../persistence/threadRetentionProjection";
import {
  ThreadMessageQueuePersistence,
  ThreadMessageQueueProjection,
} from "./threadMessageQueuePersistence";
import { rebuildProjection } from "../persistence/projection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import type {
  ThreadMessageQueueModePort,
  ThreadMessageQueueInspection,
} from "./threadMessageQueuePort";
import { ThreadMessageQueueService } from "./threadMessageQueueService";
import {
  queueRestartContinuation,
  releaseQueueBehindRestartContinuation,
} from "../harness/restartContinuation";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { admitComposerArtifactPrompt } from "@octant/domain/composer-artifact-command";
import type { ComposerPromptAdmit } from "../composer/composerPromptAdmission";

const now = "2026-10-03T18:00:00.000Z";
const actor = decodeEventActor({ kind: "system", actorId: randomUUID() });
const windowId = Schema.decodeUnknownSync(WindowId)(randomUUID());
const scope = decodeThreadMessageQueueScope({ mode: "chat", threadId: randomUUID() });
const dirs: string[] = [];
const connections: SqliteConnection[] = [];
afterEach(() => {
  for (const c of connections.splice(0)) c.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function port() {
  let inspection: ThreadMessageQueueInspection = { status: "ready", binding: "authorized-target" };
  const admit = vi.fn<ThreadMessageQueueModePort["admit"]>(async () => ({ status: "accepted" }));
  const reconcile = vi.fn<ThreadMessageQueueModePort["reconcile"]>(async () => ({
    status: "accepted",
  }));
  const retain = vi.fn<ThreadMessageQueueModePort["retain"]>(() => ({ status: "retained" }));
  const release = vi.fn<ThreadMessageQueueModePort["release"]>(async () => ({
    status: "released",
  }));
  const commit = vi.fn<ThreadMessageQueueModePort["commit"]>();
  return {
    inspect: vi.fn<ThreadMessageQueueModePort["inspect"]>(async () => inspection),
    admit,
    reconcile,
    retain,
    release,
    commit,
    setInspection(value: ThreadMessageQueueInspection) {
      inspection = value;
    },
  };
}
function fixture(
  p: ReturnType<typeof port> & Pick<ThreadMessageQueueModePort, "steer"> = port(),
  path?: string,
  questions?: import("./threadMessageQueueService").ThreadMessageQueueServiceOptions["questions"],
  admitPrompt?: ComposerPromptAdmit,
  coordinatorScopeOriginOf?: import("./threadMessageQueueService").ThreadMessageQueueServiceOptions["coordinatorScopeOriginOf"],
) {
  const directory =
    path === undefined ? mkdtempSync(join(tmpdir(), "octant-thread-queue-")) : undefined;
  if (directory) dirs.push(directory);
  const database = path ?? join(directory ?? "", "events.sqlite3");
  const connection = openSqlite(database);
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const steeringChanged = vi.fn();
  const service = new ThreadMessageQueueService({
    connection,
    journal,
    port: p,
    actor,
    clock: () => now,
    onSteeringChanged: steeringChanged,
    ...(questions === undefined ? {} : { questions }),
    ...(admitPrompt === undefined ? {} : { admitPrompt }),
    ...(coordinatorScopeOriginOf === undefined ? {} : { coordinatorScopeOriginOf }),
  });
  return {
    connection,
    journal,
    service,
    p,
    database,
    runtime,
    steeringChanged,
    close() {
      service.dispose();
      connection.close();
      connections.splice(connections.indexOf(connection), 1);
    },
  };
}
async function snapshot(
  service: ThreadMessageQueueService,
  reader = windowId,
): Promise<ThreadMessageQueueSnapshot> {
  const read = await service.read(reader, scope);
  if (read.status !== "ready") throw new Error(read.reason);
  return read.snapshot;
}
function enqueue(expectedVersion = 0, messageId = randomUUID(), prompt = "private prompt") {
  const result = decodeThreadMessageQueueCommand({
    kind: "enqueue",
    scope,
    requestId: randomUUID(),
    expectedVersion,
    messageId,
    payload: { mode: "chat", prompt },
  });
  if (result.kind !== "enqueue") throw new Error("Expected enqueue");
  return result;
}
function command(
  kind: string,
  expectedVersion: number,
  fields: Readonly<Record<string, unknown>> = {},
) {
  return decodeThreadMessageQueueCommand({
    kind,
    scope,
    requestId: randomUUID(),
    expectedVersion,
    ...fields,
  });
}
describe("durable ordinary thread queue", () => {
  it("delivers an optional answer once, preserving the question until admission succeeds", async () => {
    const id = randomUUID();
    const pending = { id, questions: [{ prompt: "Which day?", options: ["Monday"] }] };
    let closed = false;
    const questions = {
      forgetQuestions: vi.fn(),
      question: vi.fn(() => (closed ? undefined : pending)),
      closeQuestion: vi.fn(() => {
        closed = true;
      }),
    };
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "steered");
    const { service, p } = fixture({ ...port(), steer }, undefined, questions);
    p.setInspection({ status: "busy", binding: "same", providerInstanceId: "p" });
    expect((await snapshot(service)).question).toEqual(pending);
    expect(service.hasQueued(scope)).toBe(false);
    const answer = { ...enqueue(0, randomUUID(), "Monday"), questionId: id };
    expect(await service.execute(windowId, { ...answer, questionId: randomUUID() })).toMatchObject({
      status: "conflict",
    });
    expect(questions.closeQuestion).not.toHaveBeenCalled();
    expect(await service.execute(windowId, answer)).toMatchObject({ status: "applied" });
    expect(await service.execute(windowId, answer)).toMatchObject({ status: "duplicate" });
    expect(questions.closeQuestion).toHaveBeenCalledOnce();
    expect(questions.closeQuestion).toHaveBeenCalledWith(String(scope.threadId), id);
    expect((await snapshot(service)).question).toBeUndefined();
    await service.tick(scope);
    await vi.waitFor(() => expect(service.hasQueued(scope)).toBe(false));
    expect(steer).toHaveBeenCalledOnce();
    expect(steer.mock.calls[0]?.[0].payload.prompt).toBe("Monday");
  });

  it("dismisses an optional question without sending, and rejects a stale answer after dismissal", async () => {
    const id = randomUUID();
    let closed = false;
    const questions = {
      forgetQuestions: vi.fn(),
      question: () => (closed ? undefined : { id, questions: [{ prompt: "When?", options: [] }] }),
      closeQuestion: () => {
        closed = true;
      },
    };
    const { service, p } = fixture(port(), undefined, questions);
    p.setInspection({ status: "ready", binding: "same", providerInstanceId: "p" });
    const dismiss = command("dismiss-question", 0, { questionId: id });
    expect(await service.execute(windowId, dismiss)).toMatchObject({ status: "applied" });
    expect(await service.execute(windowId, dismiss)).toMatchObject({ status: "duplicate" });
    expect(await service.execute(windowId, { ...enqueue(1), questionId: id })).toMatchObject({
      status: "conflict",
    });
    await service.tick(scope);
    expect(p.admit).not.toHaveBeenCalled();
    expect(service.hasQueued(scope)).toBe(false);
  });

  const recovery = {
    windowId,
    threadId: String(scope.threadId),
    mode: "chat" as const,
    recoveryIdentity: "lost-turn-1",
  };

  it("tells a caller about to send that a thread taking no new message is unavailable, while a reader still sees it idle", async () => {
    const p = port();
    p.inspect.mockImplementation(async (input) =>
      input.intent === "dispatch"
        ? { status: "held", reason: "thread-unavailable" }
        : { status: "ready", binding: "authorized-target" },
    );
    const { service } = fixture(p);

    expect(await service.withTurnStanding(windowId, scope, (standing) => standing)).toBe("idle");
    expect(
      await service.withTurnStanding(windowId, scope, (standing) => standing, "dispatch"),
    ).toBe("unavailable");
  });

  it("keeps a restart continuation durable and deduplicates a lost response across queue reconstruction", async () => {
    const before = fixture();
    expect(await queueRestartContinuation(before.service, recovery)).toEqual({ kind: "queued" });
    const queued = await snapshot(before.service);
    expect(queued.items).toHaveLength(1);
    expect(queued.items[0]?.payload?.prompt).toContain("Do not blindly repeat operations");
    // Octant wrote the words, though the person asked for the turn.
    expect(queued.items[0]?.sender).toMatchObject({ kind: "wake", confirmedByPerson: true });
    const path = before.database;
    before.close();
    const after = fixture(port(), path);
    await after.service.recover();
    expect(await queueRestartContinuation(after.service, recovery)).toEqual({ kind: "queued" });
    expect((await snapshot(after.service)).items).toHaveLength(1);
    await after.service.tick(scope);
    expect(after.p.admit).toHaveBeenCalledTimes(1);
    await queueRestartContinuation(after.service, recovery);
    await after.service.tick(scope);
    expect(after.p.admit).toHaveBeenCalledTimes(1);
  });

  it("queues a continuation ahead of the messages already waiting, keeps them, and sends it first", async () => {
    const f = fixture();
    f.p.setInspection({ status: "busy", binding: "authorized-target" });
    const earlier = enqueue();
    const later = enqueue(1);
    await f.service.execute(windowId, earlier);
    await f.service.execute(windowId, later);
    expect(await queueRestartContinuation(f.service, recovery)).toEqual({ kind: "queued" });
    const queued = await snapshot(f.service);
    expect(queued.items.map((item) => item.payload?.prompt)).toEqual([
      expect.stringContaining("Octant restarted before your previous turn finished"),
      "private prompt",
      "private prompt",
    ]);
    expect(queued.items.slice(1).map((item) => item.messageId)).toEqual([
      earlier.messageId,
      later.messageId,
    ]);
    // A repeated click queues nothing more and moves nothing.
    expect(await queueRestartContinuation(f.service, recovery)).toEqual({ kind: "queued" });
    expect((await snapshot(f.service)).items).toHaveLength(3);
    f.p.setInspection({ status: "ready", binding: "authorized-target" });
    await f.service.tick(scope);
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect(f.p.admit.mock.calls[0]?.[0].messageId).toBe(queued.items[0]?.messageId);
  });

  it("passes the host's sentence on when it refuses a message the thread cannot take", async () => {
    const p = port();
    p.setInspection({ status: "held", reason: "thread-unavailable", message: "Cleaned up." });
    const f = fixture(p);
    await expect(f.service.execute(windowId, enqueue())).resolves.toMatchObject({
      status: "refused",
      reason: "thread-unavailable",
      message: "Cleaned up.",
    });
  });

  it("lifts a restart hold for the continuation without a review of the messages behind it", async () => {
    const before = fixture();
    await before.service.execute(windowId, enqueue());
    before.close();
    const p = port();
    p.setInspection({ status: "held", reason: "authority-revoked" });
    const after = fixture(p, before.database);
    await after.service.recover();
    p.setInspection({ status: "ready", binding: "authorized-target" });
    expect((await snapshot(after.service)).holdReason).toBe("host-restart");
    expect(await queueRestartContinuation(after.service, recovery)).toEqual({ kind: "queued" });
    const lifted = await snapshot(after.service);
    expect(lifted.holdReason).toBeUndefined();
    expect(lifted.items).toHaveLength(2);
  });

  it("keeps a queue the person paused paused, with the continuation waiting ahead", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    const state = await snapshot(f.service);
    await f.service.execute(windowId, command("pause", state.version));
    expect(await queueRestartContinuation(f.service, recovery)).toMatchObject({
      kind: "refused",
      message: expect.stringContaining("Resume the queue"),
    });
    const paused = await snapshot(f.service);
    expect(paused.paused).toBe(true);
    expect(paused.items).toHaveLength(2);
    expect(paused.items[0]?.payload?.prompt).toContain("Octant restarted");
    await f.service.tick(scope);
    expect(f.p.admit).not.toHaveBeenCalled();
  });

  it("sends a message queued behind a cut-off turn only after the host's continuation of it ends", async () => {
    const before = fixture();
    await before.service.execute(windowId, enqueue());
    const path = before.database;
    before.close();
    const p = port();
    p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "continuation", status: "active" },
    });
    const after = fixture(p, path);
    await after.service.recover();
    expect(await snapshot(after.service)).toMatchObject({ holdReason: "host-restart" });

    const release = {
      scopeId: ROUTINE_HOST_SCOPE_ID,
      threadId: String(scope.threadId),
      mode: "chat" as const,
    };
    await releaseQueueBehindRestartContinuation(after.service, release);
    await after.service.tick(scope);
    expect(p.admit).not.toHaveBeenCalled();

    p.setInspection({
      status: "ready",
      binding: "authorized-target",
      tail: { id: "continuation", status: "completed" },
    });
    await after.service.tick(scope);
    expect(p.admit).toHaveBeenCalledOnce();
    expect(String(p.admit.mock.calls[0]?.[0].windowId)).toBe(String(ROUTINE_HOST_SCOPE_ID));
  });

  it("keeps a queue the person paused before a restart paused after the host's continuation", async () => {
    const before = fixture();
    await before.service.execute(windowId, enqueue());
    await before.service.execute(
      windowId,
      command("pause", (await snapshot(before.service)).version),
    );
    const path = before.database;
    before.close();
    const after = fixture(port(), path);
    await after.service.recover();

    await releaseQueueBehindRestartContinuation(after.service, {
      scopeId: ROUTINE_HOST_SCOPE_ID,
      threadId: String(scope.threadId),
      mode: "chat",
    });
    await after.service.tick(scope);
    expect(await snapshot(after.service)).toMatchObject({ paused: true });
    expect(after.p.admit).not.toHaveBeenCalled();
  });

  it("keeps a continuation in the ordinary queue when its later mode admission is refused", async () => {
    const f = fixture();
    f.p.admit.mockResolvedValue({ status: "refused", reason: "authority-revoked" });
    await queueRestartContinuation(f.service, recovery);
    await f.service.tick(scope);
    expect(await snapshot(f.service)).toMatchObject({
      holdReason: "authority-revoked",
      items: [{ status: "queued" }],
    });
  });

  it("keeps private bodies out of the journal and holds pending work after reopening until its window is back", async () => {
    const f = fixture();
    const c = enqueue();
    expect((await f.service.execute(windowId, c)).status).toBe("applied");
    expect(
      JSON.stringify(f.connection.prepare("SELECT payload_json FROM event_journal").all()),
    ).not.toContain("private prompt");
    expect((await snapshot(f.service)).items[0]?.payload?.prompt).toBe("private prompt");
    f.close();
    const reopened = fixture(port(), f.database);
    await reopened.service.recover();
    expect((await snapshot(reopened.service)).holdReason).toBe("host-restart");
    reopened.p.inspect.mockResolvedValueOnce({ status: "held", reason: "authority-revoked" });
    await reopened.service.tick();
    expect(reopened.p.admit).not.toHaveBeenCalled();
    expect(reopened.p.retain).toHaveBeenCalledWith(expect.objectContaining({ reason: "restore" }));
    expect((await reopened.service.execute(windowId, c)).status).toBe("duplicate");
  });
  it("serializes competing edits and preserves removed UUID tombstones", async () => {
    const f = fixture();
    const c = enqueue();
    await f.service.execute(windowId, c);
    const competing = await Promise.all([
      f.service.execute(windowId, command("edit", 1, { messageId: c.messageId, prompt: "first" })),
      f.service.execute(windowId, command("edit", 1, { messageId: c.messageId, prompt: "second" })),
    ]);
    expect(competing.map((x) => x.status)).toEqual(["applied", "conflict"]);
    expect((await snapshot(f.service)).items[0]?.payload?.prompt).toBe("first");
    await f.service.execute(windowId, command("remove", 2, { messageId: c.messageId }));
    expect((await f.service.execute(windowId, c)).status).toBe("duplicate");
    expect((await snapshot(f.service)).items).toEqual([]);
    expect(
      f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
    ).toEqual([]);
  });
  it("keeps who sent a queued message through an edit and passes it on with the message", async () => {
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "steered");
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const words = "Skip the drafts.";
    const framed = `From another thread:\n\n${words}`;
    const sender = {
      kind: "thread",
      threadId: randomUUID(),
      textAt: { start: framed.length - words.length, end: framed.length },
    } as const;
    const first = { ...enqueue(0, randomUUID(), framed), timing: "next-turn" as const };
    await f.service.execute(windowId, first, sender);
    await f.service.execute(windowId, { ...enqueue(1), timing: "next-turn" as const });
    const [fromThread, fromPerson] = (await snapshot(f.service)).items;
    expect(fromThread?.sender).toEqual({
      kind: "thread",
      threadId: sender.threadId,
      text: words,
    });
    expect(fromPerson).not.toHaveProperty("sender");

    // The edit box holds the framed prompt: the frame does not become their words.
    await f.service.execute(
      windowId,
      command("edit", 2, { messageId: first.messageId, prompt: `${framed} Then lint.` }),
    );
    expect((await snapshot(f.service)).items[0]?.sender?.text).toBe(`${words} Then lint.`);
    await f.service.execute(
      windowId,
      command("edit", 3, { messageId: first.messageId, prompt: "Skip them all." }),
    );
    expect((await snapshot(f.service)).items[0]?.sender?.text).toBe("Skip them all.");
    await f.service.execute(windowId, command("send-now", 4, { messageId: first.messageId }));
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    expect(steer.mock.calls[0]?.[0].sender).toEqual({
      kind: "thread",
      threadId: sender.threadId,
    });
  });
  it("queues nothing when it cannot record who sent the message", async () => {
    const f = fixture();
    await expect(
      f.service.execute(windowId, enqueue(), { kind: "thread", threadId: "no thread" }),
    ).resolves.toMatchObject({ status: "refused", reason: "admission-refused" });
    expect((await snapshot(f.service)).items).toEqual([]);
  });
  it("stores the request an artifact command stands for, and refuses a bare one that opens the thread's own artifact", async () => {
    let deck: { readonly canvasId: string; readonly title: string } | undefined;
    const admitPrompt = vi.fn<ComposerPromptAdmit>(({ prompt }) =>
      admitComposerArtifactPrompt(prompt, () => deck),
    );
    const f = fixture(port(), undefined, undefined, admitPrompt);
    const prompts = async () =>
      (await snapshot(f.service)).items.map((item) => item.payload?.prompt);

    const asked = enqueue(0, randomUUID(), "/deck launch review");
    expect((await f.service.execute(windowId, asked)).status).toBe("applied");
    const bareBefore = enqueue(1, randomUUID(), "/deck");
    expect((await f.service.execute(windowId, bareBefore)).status).toBe("applied");
    expect(await prompts()).toEqual([
      "Make a slide deck in a new artifact: launch review",
      "Make a slide deck in a new artifact.",
    ]);
    expect(admitPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "chat", threadId: String(scope.threadId) }),
    );

    // The thread now holds a deck: a retry of the bare command it queued
    // before still matches its receipt, and a new bare one is refused.
    deck = { canvasId: randomUUID(), title: "Launch review" };
    expect((await f.service.execute(windowId, asked)).status).toBe("duplicate");
    expect((await f.service.execute(windowId, bareBefore)).status).toBe("duplicate");
    const bare = await f.service.execute(windowId, enqueue(2, randomUUID(), "/deck"));
    expect(bare).toMatchObject({ status: "refused", reason: "artifact-command" });
    expect(bare.status === "refused" ? bare.message : "").toContain("“Launch review”");

    // An edit is checked the same way, so a queued message cannot become one.
    const refusedEdit = await f.service.execute(
      windowId,
      command("edit", 2, { messageId: asked.messageId, prompt: "/deck" }),
    );
    expect(refusedEdit).toMatchObject({ status: "refused", reason: "artifact-command" });
    expect(
      (
        await f.service.execute(
          windowId,
          command("edit", 2, { messageId: asked.messageId, prompt: "/doc notes from the call" }),
        )
      ).status,
    ).toBe("applied");
    expect(await prompts()).toEqual([
      "Make a document in a new artifact: notes from the call",
      "Make a slide deck in a new artifact.",
    ]);
    // What the thread's mode is handed to send is the request, never the command.
    await f.service.tick(scope);
    expect(f.p.admit.mock.calls.map(([input]) => input.payload.prompt)).toEqual([
      "Make a document in a new artifact: notes from the call",
    ]);
  });
  it("keeps a queued message's typed claim through a save that changes nothing, and gives it only to an edit the person's own route claims", async () => {
    const f = fixture();
    const typedEnqueue = decodeThreadMessageQueueCommand({
      kind: "enqueue",
      scope,
      requestId: randomUUID(),
      expectedVersion: 0,
      messageId: randomUUID(),
      payload: { mode: "chat", prompt: "I prefer tabs", typedByPerson: true },
    });
    if (typedEnqueue.kind !== "enqueue") throw new Error("Expected enqueue");
    const plain = enqueue(1, randomUUID(), "A button wrote this");
    await f.service.execute(windowId, typedEnqueue);
    await f.service.execute(windowId, plain);
    const claimOf = async (messageId: string) =>
      (await snapshot(f.service)).items.find((item) => String(item.messageId) === messageId)
        ?.payload?.typedByPerson;
    let version = 2;
    const edit = async (messageId: string, prompt: string, typedByPerson?: true) =>
      f.service.execute(
        windowId,
        command("edit", version++, {
          messageId,
          prompt,
          ...(typedByPerson === true ? { typedByPerson } : {}),
        }),
      );

    // Saved as it was: the claim stays, and an unclaimed message does not gain one.
    await edit(String(typedEnqueue.messageId), "I prefer tabs");
    await edit(String(plain.messageId), "A button wrote this");
    expect(await claimOf(String(typedEnqueue.messageId))).toBe(true);
    expect(await claimOf(String(plain.messageId))).toBeUndefined();

    // Changed with the person's own claim, a claimed message keeps it.
    await edit(String(typedEnqueue.messageId), "I prefer tabs, always", true);
    expect(await claimOf(String(typedEnqueue.messageId))).toBe(true);

    // Changed by a route that makes no claim: no longer the person's typing.
    await edit(String(typedEnqueue.messageId), "I prefer spaces");
    expect(await claimOf(String(typedEnqueue.messageId))).toBeUndefined();

    // A message that never carried the claim does not gain it from an edit.
    await edit(String(plain.messageId), "I prefer tabs now", true);
    expect(await claimOf(String(plain.messageId))).toBeUndefined();

    // Once the claim is gone, a later claimed edit does not bring it back.
    await edit(String(typedEnqueue.messageId), "I prefer tabs again", true);
    expect(await claimOf(String(typedEnqueue.messageId))).toBeUndefined();
  });

  it("sends only one item at a time and advances only after durable normal completion", async () => {
    const f = fixture();
    const first = enqueue();
    const second = enqueue(1);
    await f.service.execute(windowId, first);
    await f.service.execute(windowId, second);
    await Promise.all([f.service.tick(), f.service.tick(), f.service.tick()]);
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect(f.p.admit.mock.calls[0]?.[0].messageId).toBe(first.messageId);
    f.p.reconcile.mockResolvedValue({ status: "completed" });
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(2);
    expect(f.p.admit.mock.calls[1]?.[0].messageId).toBe(second.messageId);
    await f.service.tick();
    expect((await snapshot(f.service)).items).toEqual([]);
    expect((await f.service.execute(windowId, first)).status).toBe("duplicate");
  });
  it("holds uncertain delivery across restart and requires durable absence plus explicit resume", async () => {
    const f = fixture();
    const first = enqueue();
    await f.service.execute(windowId, first);
    f.p.admit.mockResolvedValue({ status: "unknown" });
    f.p.reconcile.mockResolvedValue({ status: "unknown" });
    await f.service.tick();
    expect((await snapshot(f.service)).holdReason).toBe("delivery-unknown");
    f.close();
    const restored = fixture(port(), f.database);
    restored.p.reconcile.mockResolvedValue({ status: "unknown" });
    await restored.service.recover();
    await restored.service.tick();
    expect(restored.p.admit).not.toHaveBeenCalled();
    let state = await snapshot(restored.service);
    expect(
      (await restored.service.execute(windowId, command("resume", state.version))).status,
    ).toBe("refused");
    restored.p.reconcile.mockResolvedValue({ status: "not-admitted" });
    await restored.service.tick();
    state = await snapshot(restored.service);
    expect(state.items[0]?.status).toBe("queued");
    expect(restored.p.admit).not.toHaveBeenCalled();
    await restored.service.execute(windowId, command("resume", state.version));
    await restored.service.tick();
    expect(restored.p.admit.mock.calls[0]?.[0].messageId).toBe(first.messageId);
  });
  it("keeps refused Code content across restart and gives explicit resume a fresh durable attempt", async () => {
    const f = fixture();
    const first = enqueue();
    const codeScope = { ...scope, mode: "code" } as const;
    const canvasSelections = [
      {
        id: randomUUID(),
        canvasId: randomUUID(),
        versionId: randomUUID(),
        sequence: 2,
        displayName: "Launch board",
        scope: "whole-canvas",
      },
    ];
    const queued = decodeThreadMessageQueueCommand({
      ...first,
      scope: codeScope,
      payload: { mode: "code", prompt: "Keep this queued message.", canvasSelections },
    });
    f.p.admit.mockResolvedValue({ status: "unknown" });
    await f.service.execute(windowId, queued);
    await f.service.tick();
    const attempt = f.p.admit.mock.calls[0]?.[0];
    expect(attempt?.codeOperationId).toEqual(expect.any(String));
    expect(attempt?.codeOperationId).not.toBe(first.messageId);
    f.close();
    const restored = fixture(port(), f.database);
    restored.p.reconcile.mockResolvedValue({ status: "not-admitted" });
    await restored.service.recover();
    await restored.service.tick();
    expect(restored.p.reconcile).toHaveBeenCalledWith(
      expect.objectContaining({
        messageId: first.messageId,
        codeOperationId: attempt?.codeOperationId,
      }),
    );
    const state = await restored.service.read(windowId, codeScope);
    if (state.status !== "ready") throw new Error("Expected a readable queue.");
    expect(state.snapshot.items[0]).toMatchObject({
      status: "queued",
      payload: { prompt: "Keep this queued message.", canvasSelections },
    });
    expect(restored.p.admit).not.toHaveBeenCalled();
    await restored.service.execute(
      windowId,
      decodeThreadMessageQueueCommand({
        ...command("resume", state.snapshot.version),
        scope: codeScope,
      }),
    );
    await restored.service.tick();
    await restored.service.tick();
    expect(restored.p.admit).toHaveBeenCalledTimes(1);
    const next = restored.p.admit.mock.calls[0]?.[0];
    expect(next?.messageId).toBe(first.messageId);
    expect(next?.payload).toMatchObject({ canvasSelections });
    expect(next?.codeOperationId).toEqual(expect.any(String));
    expect(next?.codeOperationId).not.toBe(attempt?.codeOperationId);
  });
  it("tells a window which messages turns took, by which Code turn, and none that was put back or removed", async () => {
    const f = fixture();
    const codeScope = { ...scope, mode: "code" } as const;
    const inCode = (queued: object) =>
      decodeThreadMessageQueueCommand({
        ...queued,
        scope: codeScope,
        ...("payload" in queued ? { payload: { mode: "code", prompt: "Check the tests." } } : {}),
      });
    const queue = async () => {
      const read = await f.service.read(windowId, codeScope);
      if (read.status !== "ready") throw new Error(read.reason);
      return read.snapshot;
    };
    const first = enqueue();
    f.p.admit.mockResolvedValueOnce({ status: "refused", reason: "admission-refused" });
    await f.service.execute(windowId, inCode(first));
    await f.service.tick();
    const putBack = await queue();
    expect(putBack).toMatchObject({ items: [{ status: "queued" }] });
    expect(putBack.taken).toBeUndefined();

    await f.service.execute(windowId, inCode(command("resume", putBack.version)));
    await f.service.tick();
    // The turn of the attempt that began, not of the one that was refused.
    const operationId = f.p.admit.mock.calls[1]?.[0].codeOperationId;
    expect(operationId).toEqual(expect.any(String));
    const taken = [{ messageId: first.messageId, operationId }];
    expect(await queue()).toMatchObject({ items: [{ status: "accepted" }], taken });

    const second = enqueue((await queue()).version);
    await f.service.execute(windowId, inCode(second));
    const { version } = await queue();
    await f.service.execute(
      windowId,
      inCode(command("remove", version, { messageId: second.messageId })),
    );
    // A turn's answer can be read after the queue is done with the message.
    f.p.reconcile.mockResolvedValue({ status: "completed" });
    await f.service.tick();
    expect(await queue()).toMatchObject({ items: [], taken });
  });
  it("allows an acknowledged old failure but holds new failures and target changes", async () => {
    const f = fixture();
    f.p.setInspection({
      status: "ready",
      binding: "authorized-target",
      tail: { id: "old-failure", status: "failed" },
    });
    await f.service.execute(windowId, enqueue());
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    let state = await snapshot(f.service);
    await f.service.execute(windowId, enqueue(state.version));
    f.p.reconcile.mockResolvedValue({ status: "failed" });
    await f.service.tick();
    state = await snapshot(f.service);
    expect(state.holdReason).toBe("failed");
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    f.p.setInspection({ status: "ready", binding: "different-target" });
    expect(await f.service.execute(windowId, command("resume", state.version))).toMatchObject({
      status: "refused",
      reason: "binding-changed",
    });
    f.p.setInspection({
      status: "ready",
      binding: "authorized-target",
      tail: { id: "new-failure", status: "failed" },
    });
    await f.service.execute(windowId, command("resume", state.version));
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(2);
  });
  it("refuses unauthorized reads and commands without exposing private payloads", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    f.p.setInspection({ status: "held", reason: "unauthorized" });
    expect(await f.service.read(windowId, scope)).toEqual({
      status: "refused",
      reason: "unauthorized",
    });
    expect(await f.service.execute(windowId, enqueue(1))).toMatchObject({
      status: "refused",
      reason: "unauthorized",
    });
    await f.service.tick();
    expect(f.p.admit).not.toHaveBeenCalled();
  });
  it("reorders pending messages and refuses attempts to move an accepted item", async () => {
    const f = fixture();
    const a = enqueue();
    const b = enqueue(1);
    await f.service.execute(windowId, a);
    await f.service.execute(windowId, b);
    await f.service.execute(
      windowId,
      command("reorder", 2, { messageIds: [b.messageId, a.messageId] }),
    );
    await f.service.tick();
    expect(f.p.admit.mock.calls[0]?.[0].messageId).toBe(b.messageId);
    const state = await snapshot(f.service);
    expect(
      await f.service.execute(
        windowId,
        command("reorder", state.version, { messageIds: [a.messageId, b.messageId] }),
      ),
    ).toMatchObject({ status: "refused", reason: "not-editable" });
  });
  it("cancels an in-flight admission immediately when the authorizing window is revoked", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    f.p.admit.mockImplementation(
      async (input) =>
        new Promise((resolve) => {
          input.signal.addEventListener("abort", () => resolve({ status: "unknown" }), {
            once: true,
          });
        }),
    );
    const tick = f.service.tick();
    await vi.waitFor(() => expect(f.p.admit).toHaveBeenCalledTimes(1));
    const revoked = f.service.revokeWindow(windowId);
    await Promise.all([tick, revoked]);
    expect(f.p.admit.mock.calls[0]?.[0].signal.aborted).toBe(true);
    expect(
      (await snapshot(f.service, Schema.decodeUnknownSync(WindowId)(randomUUID()))).holdReason,
    ).toBe("authority-revoked");
  });
  it("does not restore an authorization revoked while enqueue inspection was pending", async () => {
    const f = fixture();
    let finish: ((value: ThreadMessageQueueInspection) => void) | undefined;
    f.p.inspect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = f.service.execute(windowId, enqueue());
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await f.service.revokeWindow(windowId);
    finish?.({ status: "ready", binding: "authorized-target" });
    expect(await pending).toMatchObject({ status: "refused", reason: "authority-revoked" });
    await f.service.tick();
    expect(f.p.admit).not.toHaveBeenCalled();
  });
  it("pins before the private append and keeps trusted metadata for cleanup retries", async () => {
    const f = fixture();
    const c = enqueue();
    f.p.retain.mockReturnValue({
      status: "retained",
      privateContextJson: JSON.stringify({ trusted: "private references" }),
    });
    f.p.commit.mockImplementation((input) => {
      expect(
        f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
      ).toHaveLength(1);
      expect(input.privateContextJson).toContain("private references");
    });
    await f.service.execute(windowId, c);
    expect(
      JSON.stringify(f.connection.prepare("SELECT payload_json FROM event_journal").all()),
    ).not.toContain("private references");
    f.p.release.mockResolvedValueOnce({ status: "refused" });
    await f.service.execute(windowId, command("remove", 1, { messageId: c.messageId }));
    expect(
      f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
    ).toHaveLength(1);
    await f.service.tick();
    expect(
      f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
    ).toHaveLength(0);
  });

  it("refuses changed enqueue identities and changed command receipts even after removal", async () => {
    const f = fixture();
    const c = enqueue();
    await f.service.execute(windowId, c);
    expect(
      await f.service.execute(windowId, { ...c, payload: { ...c.payload, prompt: "different" } }),
    ).toMatchObject({ status: "refused", reason: "invalid-payload" });
    const remove = command("remove", 1, { messageId: c.messageId });
    await f.service.execute(windowId, remove);
    expect((await f.service.execute(windowId, c)).status).toBe("duplicate");
    expect(
      await f.service.execute(windowId, {
        ...c,
        requestId: command("pause", 2).requestId,
        payload: { ...c.payload, prompt: "different" },
      }),
    ).toMatchObject({ status: "refused", reason: "invalid-payload" });
    expect(
      await f.service.execute(
        windowId,
        decodeThreadMessageQueueCommand({
          kind: "pause",
          scope,
          expectedVersion: 1,
          requestId: remove.requestId,
        }),
      ),
    ).toMatchObject({ status: "refused", reason: "invalid-payload" });
  });
  it("acknowledges a stored command after the thread stops admitting new turns", async () => {
    const f = fixture();
    const queued = enqueue();
    await f.service.execute(windowId, queued);
    f.p.inspect.mockImplementation(async (input) =>
      input.intent === "read"
        ? { status: "ready", binding: "binding" }
        : { status: "held", reason: "thread-unavailable" },
    );
    expect((await f.service.execute(windowId, queued)).status).toBe("duplicate");
    expect(await f.service.execute(windowId, enqueue(1))).toMatchObject({
      status: "refused",
      reason: "thread-unavailable",
    });
    f.p.inspect.mockResolvedValue({ status: "held", reason: "unauthorized" });
    expect(await f.service.execute(windowId, queued)).toMatchObject({
      status: "refused",
      reason: "unauthorized",
    });
  });
  it("does not write an admission result after synchronous disposal", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    let finish: ((value: { status: "accepted" }) => void) | undefined;
    f.p.admit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const tick = f.service.tick();
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const before = f.journal.headSequence();
    f.service.dispose();
    finish?.({ status: "accepted" });
    await tick;
    expect(f.journal.headSequence()).toBe(before);
  });

  it("atomically rolls back private bodies and returns draft ownership when append fails", async () => {
    const f = fixture();
    f.connection.exec(
      "CREATE TRIGGER refuse_append BEFORE INSERT ON event_journal BEGIN SELECT RAISE(ABORT,'fixture unavailable'); END;",
    );
    expect(await f.service.execute(windowId, enqueue())).toMatchObject({
      status: "refused",
      reason: "storage-unavailable",
    });
    expect(
      f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
    ).toEqual([]);
    expect(f.p.release).toHaveBeenCalledWith(expect.objectContaining({ reason: "rollback" }));
    expect(f.p.commit).not.toHaveBeenCalled();
  });
  it("replays metadata without restoring private bodies and retains idempotency tombstones", async () => {
    const f = fixture();
    const c = enqueue();
    await f.service.execute(windowId, c);
    f.connection.exec("DELETE FROM thread_message_queue_content");
    rebuildProjection({
      connection: f.connection,
      journal: f.journal,
      projection: new ThreadMessageQueueProjection(),
      clock: () => now,
    });
    expect((await snapshot(f.service)).items[0]?.payload).toBeUndefined();
    await f.service.tick();
    expect((await snapshot(f.service)).holdReason).toBe("content-unavailable");
    expect(f.p.admit).not.toHaveBeenCalled();
    expect((await f.service.execute(windowId, c)).status).toBe("duplicate");
  });
  it("purges private queue content in the deletion transaction and cannot resurrect it on restart", async () => {
    const forgetQuestions = vi.fn();
    const f = fixture(port(), undefined, {
      question: () => undefined,
      closeQuestion: vi.fn(),
      forgetQuestions,
    });
    const c = enqueue();
    await f.service.execute(windowId, c);
    f.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: scope.threadId },
      expectedVersion: 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.created@1",
          eventVersion: 1,
          correlationId: randomUUID(),
          actor,
          occurredAt: now,
          payload: {
            kind: "thread-created",
            thread: {
              id: scope.threadId,
              title: "Queued conversation",
              lifecycle: "active",
              providerInstanceId: randomUUID(),
              modelId: "model-a",
              researchEnabled: false,
              researchRouting: "automatic",
              personalityInstructions: "Be concise.",
              version: 1,
              createdAt: now,
              updatedAt: now,
            },
          },
        },
      ],
    });
    const append = f.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: scope.threadId },
      expectedVersion: 1,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.text.deleted@1",
          eventVersion: 1,
          correlationId: randomUUID(),
          actor,
          occurredAt: now,
          payload: { kind: "deleted", threadId: scope.threadId, deletedAt: now },
        },
      ],
    });
    expect(
      f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
    ).toEqual([]);
    await f.service.onCommittedAppend(append);
    expect(forgetQuestions).toHaveBeenCalledWith(String(scope.threadId));
    expect(f.p.release).toHaveBeenCalledWith(expect.objectContaining({ reason: "purged" }));
    f.close();
    const reopened = fixture(port(), f.database);
    await reopened.service.recover();
    expect(reopened.p.retain).not.toHaveBeenCalled();
    expect(await reopened.service.read(windowId, scope)).toMatchObject({
      status: "refused",
      reason: "thread-unavailable",
    });
    rebuildProjection({
      connection: reopened.connection,
      journal: reopened.journal,
      projection: new ThreadMessageQueueProjection(),
      clock: () => now,
    });
    expect(await reopened.service.execute(windowId, c)).toMatchObject({
      status: "refused",
      reason: "thread-unavailable",
    });
  });
  it("recognizes a durable accepted turn after losing its acknowledgment across SQLite reopen", async () => {
    const f = fixture();
    f.connection.exec("CREATE TABLE fixture_turns(message_id TEXT PRIMARY KEY) STRICT");
    f.p.admit.mockImplementation(async (input) => {
      f.connection.prepare("INSERT INTO fixture_turns(message_id) VALUES(?)").run(input.messageId);
      return { status: "unknown" };
    });
    const c = enqueue();
    await f.service.execute(windowId, c);
    await f.service.tick();
    f.close();
    const reopened = fixture(port(), f.database);
    reopened.p.reconcile.mockImplementation(async (input) => ({
      status:
        reopened.connection
          .prepare("SELECT 1 FROM fixture_turns WHERE message_id=?")
          .get(input.messageId) === undefined
          ? "not-admitted"
          : "completed",
    }));
    await reopened.service.recover();
    await reopened.service.tick();
    expect(reopened.p.admit).not.toHaveBeenCalled();
    expect((await snapshot(reopened.service)).items).toEqual([]);
    expect((await reopened.service.execute(windowId, c)).status).toBe("duplicate");
  });
  it("bounds item counts and rejects oversized private context before durable acceptance", async () => {
    const f = fixture();
    f.p.retain.mockReturnValueOnce({
      status: "retained",
      privateContextJson: JSON.stringify({ body: "x".repeat(65536) }),
    });
    expect((await f.service.execute(windowId, enqueue())).status).toBe("refused");
    expect(f.p.release).toHaveBeenCalledWith(expect.objectContaining({ reason: "rollback" }));
    for (let index = 0; index < 32; index++)
      expect((await f.service.execute(windowId, enqueue(index))).status).toBe("applied");
    expect(await f.service.execute(windowId, enqueue(32))).toMatchObject({
      status: "refused",
      reason: "queue-full",
    });
  });
  it.each(["chat", "work", "code"])(
    "erases queue fingerprints and journal ownership on a %s thread purge",
    async (mode) => {
      const f = fixture();
      const target = decodeThreadMessageQueueScope({ mode, threadId: randomUUID() });
      const c = decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope: target,
        requestId: randomUUID(),
        expectedVersion: 0,
        messageId: randomUUID(),
        payload: { mode, prompt: "private queued body" },
      });
      expect((await f.service.execute(windowId, c)).status).toBe("applied");
      f.journal.append({
        aggregate: {
          aggregateType: "thread-retention",
          aggregateId: THREAD_RETENTION_AGGREGATE_ID,
        },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "thread-retention.thread-purged@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
            payload: { kind: "thread-purged", mode, threadId: target.threadId, purgedAt: now },
          },
        ],
      });
      expect(
        f.connection.prepare("SELECT message_id FROM thread_message_queue_identity").all(),
      ).toEqual([]);
      expect(
        f.connection.prepare("SELECT request_id FROM thread_message_queue_receipt").all(),
      ).toEqual([]);
      expect(
        f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
      ).toEqual([]);
      erasePurgedThread({
        connection: f.connection,
        mode: target.mode,
        threadId: Schema.decodeUnknownSync(ThreadRetentionThreadId)(target.threadId),
      });
      expect(
        f.connection
          .prepare("SELECT event_id FROM event_journal WHERE stream='thread-message-queue'")
          .all(),
      ).toEqual([]);
      rebuildProjection({
        connection: f.connection,
        journal: f.journal,
        projection: new ThreadMessageQueueProjection(),
        clock: () => now,
      });
      expect(
        f.connection.prepare("SELECT message_id FROM thread_message_queue_identity").all(),
      ).toEqual([]);
      const reopened = fixture(port(), f.database);
      await reopened.service.recover();
      expect(reopened.p.retain).not.toHaveBeenCalled();
      expect(await reopened.service.execute(windowId, c)).toMatchObject({
        status: "refused",
        reason: "thread-unavailable",
      });
    },
  );
  it("delivers messages sent while a turn runs into that turn when its runtime steers, instead of queuing them for turns of their own", async () => {
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "steered");
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const first = enqueue(0, randomUUID(), "look at the failing test first");
    const second = enqueue(1, randomUUID(), "then rerun it");
    await f.service.execute(windowId, first);
    await f.service.execute(windowId, second);
    await f.service.tick();
    await vi.waitFor(async () => expect((await snapshot(f.service)).items).toEqual([]));
    expect(steer.mock.calls.map(([input]) => [input.messageId, input.payload.prompt])).toEqual([
      [first.messageId, "look at the failing test first"],
      [second.messageId, "then rerun it"],
    ]);
    expect(steer.mock.calls[0]?.[0].windowId).toBe(windowId);
    const settled = f.connection
      .prepare("SELECT status FROM thread_message_queue_identity WHERE message_id IN (?, ?)")
      .all(first.messageId, second.messageId);
    expect(settled).toEqual([{ status: "steered" }, { status: "steered" }]);
    expect((await snapshot(f.service)).taken).toEqual([
      { messageId: first.messageId },
      { messageId: second.messageId },
    ]);
    f.p.setInspection({
      status: "ready",
      binding: "authorized-target",
      tail: { id: "running", status: "completed" },
    });
    await f.service.tick();
    expect(f.p.admit).not.toHaveBeenCalled();
  });
  it("keeps a message its running turn would not take queued for the next turn, and offers it to that turn only once", async () => {
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "refused");
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const message = enqueue();
    await f.service.execute(windowId, message);
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledTimes(1));
    await f.service.tick();
    await f.service.tick();
    expect(steer).toHaveBeenCalledTimes(1);
    expect(f.p.admit).not.toHaveBeenCalled();
    expect((await snapshot(f.service)).items.map((item) => item.status)).toEqual(["queued"]);
    f.p.setInspection({
      status: "ready",
      binding: "authorized-target",
      tail: { id: "running", status: "completed" },
    });
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect(f.p.admit.mock.calls[0]?.[0].messageId).toBe(message.messageId);
  });
  it("with Queue chosen, a message sent during a turn waits for the next turn", async () => {
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "steered");
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const waiting = { ...enqueue(), timing: "next-turn" as const };
    expect((await f.service.execute(windowId, waiting)).status).toBe("applied");
    await f.service.tick();
    await f.service.tick();
    expect(steer).not.toHaveBeenCalled();
    expect((await snapshot(f.service)).items).toEqual([
      expect.objectContaining({ messageId: waiting.messageId, waitsForNextTurn: true }),
    ]);
    f.p.setInspection({
      status: "ready",
      binding: "authorized-target",
      tail: { id: "running", status: "completed" },
    });
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledOnce();
    expect(f.p.admit.mock.calls[0]?.[0].messageId).toBe(waiting.messageId);
  });
  it("Send now steers the oldest queued message into the running turn", async () => {
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "steered");
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const first = { ...enqueue(0), timing: "next-turn" as const };
    const second = { ...enqueue(1), timing: "next-turn" as const };
    await f.service.execute(windowId, first);
    await f.service.execute(windowId, second);
    await f.service.tick();
    expect(steer).not.toHaveBeenCalled();
    const sent = await f.service.execute(
      windowId,
      command("send-now", 2, { messageId: second.messageId }),
    );
    expect(sent.status).toBe("applied");
    if (sent.status !== "applied") return;
    expect(sent.snapshot.items.map((item) => [item.messageId, item.waitsForNextTurn])).toEqual([
      [second.messageId, undefined],
      [first.messageId, true],
    ]);
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    expect(steer.mock.calls[0]?.[0].messageId).toBe(second.messageId);
    await vi.waitFor(async () =>
      expect((await snapshot(f.service)).items.map((item) => item.messageId)).toEqual([
        first.messageId,
      ]),
    );
  });
  it("steers a message sent to steer into the running turn while an earlier one waits for the next", async () => {
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "steered");
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const waiting = { ...enqueue(0), timing: "next-turn" as const };
    const steering = enqueue(1);
    await f.service.execute(windowId, waiting);
    await f.service.execute(windowId, steering);
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    expect(steer.mock.calls[0]?.[0].messageId).toBe(steering.messageId);
    await vi.waitFor(async () =>
      expect((await snapshot(f.service)).items.map((item) => item.messageId)).toEqual([
        waiting.messageId,
      ]),
    );
    expect(f.p.admit).not.toHaveBeenCalled();
  });
  it("Send now never moves a message ahead of one still offered to the running turn", async () => {
    let answer: (value: "steered" | "refused") => void = () => undefined;
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(
      () => new Promise<"steered" | "refused">((resolve) => (answer = resolve)),
    );
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const waiting = { ...enqueue(0), timing: "next-turn" as const };
    const offered = enqueue(1);
    const later = { ...enqueue(2), timing: "next-turn" as const };
    await f.service.execute(windowId, waiting);
    await f.service.execute(windowId, offered);
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    await f.service.execute(windowId, later);
    const sent = await f.service.execute(
      windowId,
      command("send-now", (await snapshot(f.service)).version, { messageId: later.messageId }),
    );
    expect(sent.status).toBe("applied");
    if (sent.status !== "applied") return;
    // Behind the message already offered, and ahead of the one waiting, so
    // the next turn starts with it if it is not steered first.
    expect(sent.snapshot.items.map((item) => item.messageId)).toEqual([
      offered.messageId,
      later.messageId,
      waiting.messageId,
    ]);
    await f.service.tick();
    expect(steer).toHaveBeenCalledOnce();
    answer("steered");
    await vi.waitFor(() => expect(steer).toHaveBeenCalledTimes(2));
    expect(steer.mock.calls[1]?.[0].messageId).toBe(later.messageId);
  });
  it("keeps a waiting message waiting through an edit and a rebuild of the queue", async () => {
    const f = fixture();
    f.p.setInspection({ status: "busy", binding: "authorized-target" });
    const waiting = { ...enqueue(), timing: "next-turn" as const };
    await f.service.execute(windowId, waiting);
    await f.service.execute(
      windowId,
      command("edit", 1, { messageId: waiting.messageId, prompt: "changed" }),
    );
    rebuildProjection({
      connection: f.connection,
      journal: f.journal,
      projection: new ThreadMessageQueueProjection(),
      clock: () => now,
    });
    expect((await snapshot(f.service)).items).toEqual([
      expect.objectContaining({ messageId: waiting.messageId, waitsForNextTurn: true }),
    ]);
  });
  it("Send now asks a running turn again for a message it would not take before, and refuses while it is asked", async () => {
    let answer: (value: "steered" | "refused") => void = () => undefined;
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "refused");
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const message = enqueue();
    await f.service.execute(windowId, message);
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    await f.service.tick();
    expect(steer).toHaveBeenCalledOnce();
    steer.mockImplementationOnce(
      () => new Promise<"steered" | "refused">((resolve) => (answer = resolve)),
    );
    const version = (await snapshot(f.service)).version;
    expect(
      (
        await f.service.execute(
          windowId,
          command("send-now", version, { messageId: message.messageId }),
        )
      ).status,
    ).toBe("applied");
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledTimes(2));
    expect(
      await f.service.execute(
        windowId,
        command("send-now", (await snapshot(f.service)).version, { messageId: message.messageId }),
      ),
    ).toMatchObject({ status: "refused", reason: "not-editable" });
    answer("steered");
    await vi.waitFor(async () => expect((await snapshot(f.service)).items).toEqual([]));
  });
  it("Send now on a paused queue is refused and steers nothing", async () => {
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "steered");
    const f = fixture({ ...port(), steer });
    const waiting = enqueue();
    await f.service.execute(windowId, waiting);
    await f.service.execute(windowId, command("pause", 1));
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const sent = await f.service.execute(
      windowId,
      command("send-now", 2, { messageId: waiting.messageId }),
    );
    expect(sent).toMatchObject({ status: "refused", reason: "paused" });
    await f.service.tick();
    expect(steer).not.toHaveBeenCalled();
  });
  it("steers a message into a running turn this queue started itself", async () => {
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(async () => "steered");
    const f = fixture({ ...port(), steer });
    const first = enqueue(0, randomUUID(), "add the attachment's numbers to the report");
    await f.service.execute(windowId, first);
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    // The admitted message stays at the head as `accepted` while its turn runs.
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const correction = enqueue(
      (await snapshot(f.service)).version,
      randomUUID(),
      "use last quarter's figures",
    );
    await expect(f.service.execute(windowId, correction)).resolves.toMatchObject({
      status: "applied",
    });
    await f.service.tick();
    await vi.waitFor(async () =>
      expect((await snapshot(f.service)).items.map((item) => item.messageId)).toEqual([
        first.messageId,
      ]),
    );
    expect(steer.mock.calls.map(([input]) => input.messageId)).toEqual([correction.messageId]);
    expect(f.p.admit).toHaveBeenCalledTimes(1);
  });
  it("keeps the queue usable while the running turn's runtime has not yet taken a message", async () => {
    let answer: (outcome: "steered") => void = () => undefined;
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(
      (input) =>
        new Promise((resolve) => {
          input.asking?.();
          answer = resolve;
        }),
    );
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const offered = enqueue(0, randomUUID(), "stop after the first file");
    await f.service.execute(windowId, offered);
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    // Readers are told, and see which message is waiting on the runtime.
    expect(f.steeringChanged).toHaveBeenCalledOnce();
    expect((await snapshot(f.service)).items).toEqual([
      expect.objectContaining({ messageId: offered.messageId, status: "queued", steering: true }),
    ]);
    // A tool approval can keep the runtime from answering for as long as the
    // person takes; queuing and pausing go on meanwhile.
    const later = enqueue(1, randomUUID(), "and summarize it");
    await expect(f.service.execute(windowId, later)).resolves.toMatchObject({
      status: "applied",
    });
    await expect(
      f.service.execute(windowId, command("remove", 2, { messageId: offered.messageId })),
    ).resolves.toMatchObject({ status: "refused", reason: "not-editable" });
    await expect(f.service.execute(windowId, command("pause", 2))).resolves.toMatchObject({
      status: "applied",
    });
    answer("steered");
    await vi.waitFor(async () =>
      expect((await snapshot(f.service)).items.map((item) => item.messageId)).toEqual([
        later.messageId,
      ]),
    );
    expect(steer).toHaveBeenCalledOnce();
  });
  it("tells no reader anything when each pass's offer is ruled out at once, as on a running folderless turn", async () => {
    // The port rules a Chat follow-up out before asking any runtime.
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(
      async () => "unavailable",
    );
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    await f.service.execute(windowId, enqueue());
    for (let pass = 0; pass < 3; pass++) {
      await f.service.tick();
      await vi.waitFor(() => expect(steer).toHaveBeenCalledTimes(pass + 1));
    }
    expect(f.steeringChanged).not.toHaveBeenCalled();
    expect((await snapshot(f.service)).items[0]).not.toHaveProperty("steering");
  });
  it("offers a message again when the running turn could not yet be asked", async () => {
    const steer = vi
      .fn<NonNullable<ThreadMessageQueueModePort["steer"]>>()
      .mockResolvedValueOnce("unavailable")
      .mockResolvedValue("steered");
    const f = fixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    await f.service.execute(windowId, enqueue());
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    await vi.waitFor(async () => {
      await f.service.tick();
      expect((await snapshot(f.service)).items).toEqual([]);
    });
    expect(steer).toHaveBeenCalledTimes(2);
  });
  it("keeps paused and busy queues idle until explicit resume and ordinary mode readiness", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    await f.service.execute(windowId, command("pause", 1));
    await f.service.tick();
    expect(f.p.admit).not.toHaveBeenCalled();
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "active", status: "active" },
    });
    await f.service.execute(windowId, command("resume", 2));
    await f.service.tick();
    expect(f.p.admit).not.toHaveBeenCalled();
    f.p.setInspection({
      status: "ready",
      binding: "authorized-target",
      tail: { id: "active", status: "completed" },
    });
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
  });
  it("bounds the combined private queue bytes and refuses cleanup completion on release failure", async () => {
    const f = fixture();
    for (let index = 0; index < 20; index++)
      expect(
        (await f.service.execute(windowId, enqueue(index, randomUUID(), "x".repeat(200000))))
          .status,
      ).toBe("applied");
    expect(
      await f.service.execute(windowId, enqueue(20, randomUUID(), "x".repeat(200000))),
    ).toMatchObject({ status: "refused", reason: "queue-full" });
    f.p.release.mockResolvedValue({ status: "refused" });
    expect(await f.service.purgeThread(scope)).toEqual({ status: "refused" });
    expect(await f.service.execute(windowId, enqueue(21))).toMatchObject({
      status: "refused",
      reason: "thread-unavailable",
    });
    expect(
      f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
    ).toHaveLength(20);
    f.p.release.mockResolvedValue({ status: "released" });
    expect(await f.service.purgeThread(scope)).toEqual({ status: "released" });
    expect(
      f.connection.prepare("SELECT message_id FROM thread_message_queue_content").all(),
    ).toHaveLength(0);
  });
  it("refuses resume without writing when disposal happens during its item authorization", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    let finish: ((value: ThreadMessageQueueInspection) => void) | undefined;
    f.p.inspect
      .mockResolvedValueOnce({ status: "ready", binding: "authorized-target" })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    const pending = f.service.execute(windowId, command("resume", 1));
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const before = f.journal.headSequence();
    f.service.dispose();
    finish?.({ status: "ready", binding: "authorized-target" });
    expect(await pending).toMatchObject({ status: "refused", reason: "authority-revoked" });
    await f.service.awaitIdle();
    expect(f.journal.headSequence()).toBe(before);
  });
  it("scans outstanding work and deferred cleanup but excludes finished empty queues", async () => {
    const f = fixture();
    const store = new ThreadMessageQueuePersistence({ ...f, actor, clock: () => now });
    const queued = enqueue();
    await f.service.execute(windowId, queued);
    expect(store.scopes()).toEqual([scope]);
    f.p.release.mockResolvedValueOnce({ status: "refused" });
    await f.service.execute(windowId, command("remove", 1, { messageId: queued.messageId }));
    expect((await snapshot(f.service)).items).toEqual([]);
    expect(store.scopes()).toEqual([scope]);
    await f.service.tick();
    expect(store.scopes()).toEqual([]);
    await f.service.execute(windowId, enqueue(2));
    f.connection.exec("DELETE FROM thread_message_queue_content");
    expect(store.scopes()).toEqual([scope]);
  });
  it("coalesces tick bursts behind a slow admission and accepts a later tick", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    let finish: ((value: { status: "accepted" }) => void) | undefined;
    f.p.admit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = f.service.tick(scope);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const repeated = Array.from({ length: 12 }, () => f.service.tick(scope));
    finish?.({ status: "accepted" });
    await Promise.all([first, ...repeated]);
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect(f.p.reconcile).not.toHaveBeenCalled();
    await f.service.tick(scope);
    expect(f.p.reconcile).toHaveBeenCalledTimes(1);
  });
  it.each(["cancelled", "failed"] as const)(
    "holds an active tail that later becomes %s until explicit resume",
    async (status) => {
      const f = fixture();
      f.p.setInspection({
        status: "busy",
        binding: "authorized-target",
        tail: { id: "running-turn", status: "active" },
      });
      expect((await f.service.execute(windowId, enqueue())).status).toBe("applied");
      await f.service.tick();
      expect(f.p.admit).not.toHaveBeenCalled();
      f.p.setInspection({
        status: "ready",
        binding: "authorized-target",
        tail: { id: "running-turn", status },
      });
      await f.service.tick();
      const held = await snapshot(f.service);
      expect(held.holdReason).toBe(status);
      expect(f.p.admit).not.toHaveBeenCalled();
      expect((await f.service.execute(windowId, command("resume", held.version))).status).toBe(
        "applied",
      );
      await f.service.tick();
      expect(f.p.admit).toHaveBeenCalledTimes(1);
    },
  );
});

describe("scoped queue wakes", () => {
  const decodeAppend = Schema.decodeUnknownSync(CommittedAppend);
  function appendWith(
    events: ReadonlyArray<{ readonly eventName: string; readonly payload: unknown }>,
  ): CommittedAppend {
    return decodeAppend({
      events: events.map((event, index) => ({
        eventId: randomUUID(),
        globalSequence: index + 1,
        aggregateType: "queue-wake-test",
        aggregateId: randomUUID(),
        aggregateVersion: index + 1,
        eventName: event.eventName,
        eventVersion: 1,
        hostId: randomUUID(),
        correlationId: randomUUID(),
        actor,
        occurredAt: now,
        payload: event.payload,
      })),
      firstSequence: 1,
      lastSequence: events.length,
      aggregateVersion: events.length,
    });
  }
  function scoped(mode: ThreadMessageQueueScope["mode"]) {
    return decodeThreadMessageQueueScope({ mode, threadId: randomUUID() });
  }
  function enqueueFor(
    target: ThreadMessageQueueScope,
    expectedVersion = 0,
    messageId = randomUUID(),
  ) {
    const result = decodeThreadMessageQueueCommand({
      kind: "enqueue",
      scope: target,
      requestId: randomUUID(),
      expectedVersion,
      messageId,
      payload: { mode: target.mode, prompt: "private prompt" },
    });
    if (result.kind !== "enqueue") throw new Error("Expected enqueue");
    return result;
  }

  it.each([
    {
      name: "a Chat attempt completing",
      mode: "chat" as const,
      events: (first: ThreadMessageQueueScope) => [
        {
          eventName: "thread.text.attempt-updated@1",
          payload: { attempt: { outcome: "completed", threadId: first.threadId } },
        },
      ],
    },
    {
      name: "a Chat attempt being cancelled",
      mode: "chat" as const,
      events: (first: ThreadMessageQueueScope) => [
        {
          eventName: "thread.text.attempt-updated@1",
          payload: { attempt: { outcome: "cancelled", threadId: first.threadId } },
        },
      ],
    },
    {
      name: "a Work turn completing",
      mode: "work" as const,
      events: (first: ThreadMessageQueueScope) => [
        {
          eventName: "thread.folder.turn-updated@1",
          payload: { status: "completed", threadId: first.threadId },
        },
      ],
    },
    {
      name: "a Code runtime completing",
      mode: "code" as const,
      events: (first: ThreadMessageQueueScope) => [
        {
          eventName: "thread.checkout.runtime-work-updated@1",
          payload: { work: { state: "completed", threadId: first.threadId } },
        },
      ],
    },
  ])("wakes only its thread's dispatcher when $name lands", async (row) => {
    const f = fixture();
    const first = scoped(row.mode);
    const second = scoped(row.mode);
    const firstCommand = enqueueFor(first);
    const secondCommand = enqueueFor(second);
    expect((await f.service.execute(windowId, firstCommand)).status).toBe("applied");
    expect((await f.service.execute(windowId, secondCommand)).status).toBe("applied");
    f.p.inspect.mockClear();
    await f.service.onCommittedAppend(appendWith(row.events(first)));
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect(f.p.admit.mock.calls[0]?.[0].messageId).toBe(firstCommand.messageId);
    expect(
      f.p.inspect.mock.calls.some(
        ([input]) => String(input.scope.threadId) === String(second.threadId),
      ),
    ).toBe(false);
    const held = await f.service.read(windowId, second);
    expect(held.status).toBe("ready");
  });

  it("does not inspect, admit, or rescan queues for streaming deltas and unrelated journal writes", async () => {
    const f = fixture();
    const second = scoped("chat");
    expect((await f.service.execute(windowId, enqueue())).status).toBe("applied");
    expect((await f.service.execute(windowId, enqueueFor(second))).status).toBe("applied");
    const discovery = vi.spyOn(ThreadMessageQueuePersistence.prototype, "scopes");
    f.p.inspect.mockClear();
    await f.service.onCommittedAppend(
      appendWith([
        {
          eventName: "thread.text.attempt-response-appended@1",
          payload: { attempt: { threadId: scope.threadId }, delta: "text" },
        },
        {
          eventName: "thread.folder.turn-updated@1",
          payload: { status: "running", threadId: randomUUID() },
        },
        {
          eventName: "thread.checkout.operation-event-recorded@1",
          payload: { threadId: randomUUID(), event: { kind: "assistant-text" } },
        },
      ]),
    );
    expect(discovery).not.toHaveBeenCalled();
    expect(f.p.inspect).not.toHaveBeenCalled();
    expect(f.p.admit).not.toHaveBeenCalled();
    expect(f.p.reconcile).not.toHaveBeenCalled();
    expect((await snapshot(f.service)).items).toHaveLength(1);
    discovery.mockRestore();
  });

  it("admits a woken scope once even when one append carries several events for it", async () => {
    const f = fixture();
    const command = enqueue();
    expect((await f.service.execute(windowId, command)).status).toBe("applied");
    await f.service.onCommittedAppend(
      appendWith([
        { eventName: "thread.message-queue-changed@1", payload: { state: { scope } } },
        { eventName: "thread.updated@1", payload: { thread: { id: scope.threadId } } },
      ]),
    );
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect(f.p.admit.mock.calls[0]?.[0].messageId).toBe(command.messageId);
  });

  it("coalesces concurrent full passes into one discovery and discovers again afterwards", async () => {
    const f = fixture();
    expect((await f.service.execute(windowId, enqueue())).status).toBe("applied");
    const discovery = vi.spyOn(ThreadMessageQueuePersistence.prototype, "scopes");
    await Promise.all([f.service.tick(), f.service.tick(), f.service.tick()]);
    expect(discovery).toHaveBeenCalledTimes(1);
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    await f.service.tick();
    expect(discovery).toHaveBeenCalledTimes(2);
    discovery.mockRestore();
  });

  it("lets a later full pass discover and admit another queue while one admission is still pending", async () => {
    const f = fixture();
    const second = scoped("chat");
    let secondReady = false;
    f.p.inspect.mockImplementation(async (input) =>
      String(input.scope.threadId) === String(second.threadId) && !secondReady
        ? { status: "busy", binding: "authorized-target" }
        : { status: "ready", binding: "authorized-target" },
    );
    const firstCommand = enqueue();
    const secondCommand = enqueueFor(second);
    expect((await f.service.execute(windowId, firstCommand)).status).toBe("applied");
    expect((await f.service.execute(windowId, secondCommand)).status).toBe("applied");
    let finish: ((value: { status: "accepted" }) => void) | undefined;
    f.p.admit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const slow = f.service.tick();
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    secondReady = true;
    const later = f.service.tick();
    await vi.waitFor(() => expect(f.p.admit).toHaveBeenCalledTimes(2));
    expect(f.p.admit.mock.calls[1]?.[0].messageId).toBe(secondCommand.messageId);
    expect(f.p.admit.mock.calls[0]?.[0].messageId).toBe(firstCommand.messageId);
    finish?.({ status: "accepted" });
    await Promise.all([slow, later]);
    expect(f.p.admit).toHaveBeenCalledTimes(2);
  });

  it("recovers from a failed full pass and leaves nothing running after dispose", async () => {
    const f = fixture();
    const discovery = vi
      .spyOn(ThreadMessageQueuePersistence.prototype, "scopes")
      .mockImplementationOnce(() => {
        throw new Error("store unavailable");
      });
    await expect(f.service.tick()).rejects.toThrow("store unavailable");
    expect((await f.service.execute(windowId, enqueue())).status).toBe("applied");
    await f.service.tick();
    expect(discovery).toHaveBeenCalledTimes(2);
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    const inspected = f.p.inspect.mock.calls.length;
    const deferred = f.service.tick();
    f.service.dispose();
    await f.service.awaitIdle();
    await deferred;
    await f.service.tick();
    expect(discovery).toHaveBeenCalledTimes(2);
    expect(f.p.inspect).toHaveBeenCalledTimes(inspected);
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect(f.p.reconcile).not.toHaveBeenCalled();
    discovery.mockRestore();
  });

  it("reads only queue identities during discovery", async () => {
    const f = fixture();
    const second = scoped("work");
    expect((await f.service.execute(windowId, enqueue())).status).toBe("applied");
    expect((await f.service.execute(windowId, enqueueFor(second))).status).toBe("applied");
    const persistence = new ThreadMessageQueuePersistence({
      connection: f.connection,
      journal: f.journal,
      actor,
      clock: () => now,
    });
    const discovered = persistence.scopes();
    expect(discovered).toHaveLength(2);
    expect(discovered).toEqual(
      expect.arrayContaining([
        decodeThreadMessageQueueScope({ mode: "chat", threadId: scope.threadId }),
        decodeThreadMessageQueueScope({ mode: "work", threadId: second.threadId }),
      ]),
    );
  });

  it("still waits for a scoped dispatch when the full pass it also covers rejects", async () => {
    const f = fixture();
    expect((await f.service.execute(windowId, enqueue())).status).toBe("applied");
    let admit!: () => void;
    f.p.admit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          admit = () => resolve({ status: "accepted" });
        }),
    );
    const scopedTick = f.service.tick(scope);
    await vi.waitFor(() => expect(f.p.admit).toHaveBeenCalledTimes(1));
    const discovery = vi
      .spyOn(ThreadMessageQueuePersistence.prototype, "scopes")
      .mockImplementationOnce(() => {
        throw new Error("store unavailable");
      });
    const global = f.service.tick();
    let idle: "pending" | "resolved" | "rejected" = "pending";
    const idlePromise = f.service.awaitIdle().then(
      () => {
        idle = "resolved";
      },
      () => {
        idle = "rejected";
      },
    );
    await expect(global).rejects.toThrow("store unavailable");
    expect(idle).toBe("pending");
    admit();
    await Promise.all([scopedTick, idlePromise]);
    expect(idle).toBe("resolved");
    discovery.mockRestore();
  });
});

describe("queue after a failure or a restart", () => {
  const failedTurn = (id: string) => ({
    status: "ready" as const,
    binding: "authorized-target",
    tail: { id, status: "failed" as const, ordinaryFailure: true as const },
  });
  async function restart(f: ReturnType<typeof fixture>, p = port()) {
    f.close();
    const reopened = fixture(p, f.database);
    await reopened.service.recover();
    return reopened;
  }

  it("continues by itself once past a turn its mode recorded as failed and holds on the second failure in a row", async () => {
    const f = fixture();
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "first-turn", status: "active" },
    });
    await f.service.execute(windowId, enqueue());
    await f.service.execute(windowId, enqueue(1));
    f.p.setInspection(failedTurn("first-turn"));
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect((await snapshot(f.service)).holdReason).toBeUndefined();

    f.p.reconcile.mockResolvedValue({ status: "failed", ordinaryFailure: true });
    f.p.setInspection(failedTurn("second-turn"));
    await f.service.tick();
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    const held = await snapshot(f.service);
    expect(held.holdReason).toBe("failed");
    expect(held.items).toHaveLength(1);

    expect((await f.service.execute(windowId, command("resume", held.version))).status).toBe(
      "applied",
    );
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["interrupted or stopped", { id: "turn", status: "failed" as const }],
    ["unconfirmed", { id: "turn", status: "failed" as const, unconfirmed: true as const }],
    ["cancelled by the person", { id: "turn", status: "cancelled" as const }],
  ])("holds rather than continue past a turn that ended %s", async (_name, tail) => {
    const f = fixture();
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "turn", status: "active" },
    });
    await f.service.execute(windowId, enqueue());
    f.p.setInspection({ status: "ready", binding: "authorized-target", tail });
    await f.service.tick();
    expect(f.p.admit).not.toHaveBeenCalled();
    expect((await snapshot(f.service)).holdReason).toBe(tail.status);
  });

  it("passes a later failure once more after a turn completed in between", async () => {
    const f = fixture();
    // Queued while the turn was still running, so nobody acknowledged its failure.
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "first-turn", status: "active" },
    });
    await f.service.execute(windowId, enqueue());
    f.p.setInspection(failedTurn("first-turn"));
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    f.p.reconcile.mockResolvedValue({ status: "completed" });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "third-turn", status: "active" },
    });
    await f.service.tick();
    await f.service.execute(windowId, enqueue((await snapshot(f.service)).version));
    f.p.setInspection(failedTurn("third-turn"));
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(2);
  });

  it("continues by itself once after a clean restart, when the window that queued the message is back", async () => {
    const f = fixture();
    const first = enqueue();
    await f.service.execute(windowId, first);
    await f.service.execute(windowId, enqueue(1));
    const p = port();
    p.setInspection({ status: "held", reason: "authority-revoked" });
    const reopened = await restart(f, p);
    await reopened.service.tick();
    // The window has not registered again: the queue shows why it waits.
    expect(p.admit).not.toHaveBeenCalled();
    expect(p.inspect.mock.calls.at(-1)?.[0].windowId).toBe(windowId);
    p.setInspection({ status: "ready", binding: "authorized-target" });
    expect((await snapshot(reopened.service)).holdReason).toBe("host-restart");

    await reopened.service.tick();
    expect(p.admit).toHaveBeenCalledTimes(1);
    expect(p.admit.mock.calls[0]?.[0]).toMatchObject({ messageId: first.messageId, windowId });
    expect((await snapshot(reopened.service)).holdReason).toBeUndefined();
  });

  it("holds on a failure that follows its restart continuation, though an older turn had completed before the restart", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    await f.service.execute(windowId, enqueue(1));
    const p = port();
    p.setInspection({
      status: "ready",
      binding: "authorized-target",
      tail: { id: "turn-before-restart", status: "completed" },
    });
    const reopened = await restart(f, p);
    await reopened.service.tick();
    expect(p.admit).toHaveBeenCalledTimes(1);

    p.reconcile.mockResolvedValue({ status: "failed", ordinaryFailure: true });
    p.setInspection(failedTurn("turn-after-restart"));
    await reopened.service.tick();
    await reopened.service.tick();
    expect(p.admit).toHaveBeenCalledTimes(1);
    expect((await snapshot(reopened.service)).holdReason).toBe("failed");
  });

  it("sends no message twice across a restart", async () => {
    const f = fixture();
    const first = enqueue();
    await f.service.execute(windowId, first);
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    // Accepted before the restart: the mode still holds its turn.
    const reopened = await restart(f);
    await reopened.service.tick();
    await reopened.service.tick();
    expect(reopened.p.admit).not.toHaveBeenCalled();
    expect(reopened.p.reconcile).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: first.messageId }),
    );

    const g = fixture();
    await g.service.execute(windowId, enqueue());
    const again = await restart(g);
    await Promise.all([again.service.tick(), again.service.tick(), again.service.tick()]);
    await again.service.tick();
    expect(again.p.admit).toHaveBeenCalledTimes(1);
  });

  it("never continues by itself after a restart that left a delivery uncertain", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    await f.service.execute(windowId, enqueue(1));
    f.p.admit.mockResolvedValue({ status: "unknown" });
    f.p.reconcile.mockResolvedValue({ status: "unknown" });
    await f.service.tick();
    const p = port();
    p.reconcile.mockResolvedValue({ status: "not-admitted" });
    const reopened = await restart(f, p);
    await reopened.service.tick();
    await reopened.service.tick();
    expect(p.admit).not.toHaveBeenCalled();
    expect((await snapshot(reopened.service)).holdReason).toBe("delivery-unknown");
  });

  it("holds after a restart when the thread's authority changed", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    const p = port();
    p.setInspection({ status: "ready", binding: "different-target" });
    const reopened = await restart(f, p);
    await reopened.service.tick();
    await reopened.service.tick();
    expect(p.admit).not.toHaveBeenCalled();
    expect((await snapshot(reopened.service)).holdReason).toBe("binding-changed");
  });

  it("keeps a queue a person paused held across a restart", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    await f.service.execute(windowId, command("pause", 1));
    const reopened = await restart(f);
    await reopened.service.tick();
    expect(reopened.p.admit).not.toHaveBeenCalled();
    expect((await snapshot(reopened.service)).paused).toBe(true);
  });

  it("keeps the restart guard after the host releases the queue behind its restart continuation", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    await f.service.execute(windowId, enqueue(1));
    const p = port();
    p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "continuation", status: "active" },
    });
    const reopened = await restart(f, p);
    await releaseQueueBehindRestartContinuation(reopened.service, {
      scopeId: ROUTINE_HOST_SCOPE_ID,
      threadId: String(scope.threadId),
      mode: "chat",
    });
    expect((await snapshot(reopened.service)).holdReason).toBeUndefined();

    // The host's own release reviewed nothing: a failed continuation holds.
    p.setInspection(failedTurn("continuation"));
    await reopened.service.tick();
    expect(p.admit).not.toHaveBeenCalled();
    expect((await snapshot(reopened.service)).holdReason).toBe("failed");

    const g = fixture();
    await g.service.execute(windowId, enqueue());
    const busy = port();
    busy.setInspection({ status: "busy", binding: "authorized-target" });
    const once = await restart(g, busy);
    await releaseQueueBehindRestartContinuation(once.service, {
      scopeId: ROUTINE_HOST_SCOPE_ID,
      threadId: String(scope.threadId),
      mode: "chat",
    });
    // No turn completed and no person resumed: another restart holds.
    const twice = await restart(once);
    await twice.service.tick();
    await twice.service.tick();
    expect(twice.p.admit).not.toHaveBeenCalled();
    expect((await snapshot(twice.service)).holdReason).toBe("host-restart");
  });

  describe("where a coordinator's queued message came from", () => {
    const restricted = Schema.decodeUnknownSync(WindowId)(randomUUID());
    const fullDevice = Schema.decodeUnknownSync(WindowId)(randomUUID());
    const otherDevice = Schema.decodeUnknownSync(WindowId)(randomUUID());
    const originOf = (scopeId: WindowId) =>
      scopeId === windowId
        ? {}
        : scopeId === fullDevice || scopeId === otherDevice
          ? { deviceId: String(scopeId) }
          : undefined;
    const queue = (p: Parameters<typeof fixture>[0] = port(), path?: string) =>
      fixture(p, path, undefined, undefined, originOf);
    async function afterRestart(f: ReturnType<typeof queue>) {
      f.close();
      const reopened = queue(port(), f.database);
      await reopened.service.recover();
      return reopened;
    }
    const letGo = (f: ReturnType<typeof queue>) =>
      releaseQueueBehindRestartContinuation(f.service, {
        scopeId: ROUTINE_HOST_SCOPE_ID,
        threadId: String(scope.threadId),
        mode: "chat",
      });
    const sent = (f: ReturnType<typeof queue>) => f.p.admit.mock.calls[0]?.[0];

    it.each([
      ["a restricted device's as holding nothing", restricted, undefined],
      ["the person's as theirs", windowId, {}],
      ["a device's paired at Full as that device's", fullDevice, { deviceId: String(fullDevice) }],
    ])(
      "lets the queue go after a restart with %s, under the host's id",
      async (_name, queuedBy, origin) => {
        const f = queue();
        await f.service.execute(queuedBy, enqueue());
        const reopened = await afterRestart(f);
        await letGo(reopened);
        await reopened.service.tick(scope);
        expect(reopened.p.admit).toHaveBeenCalledOnce();
        expect(String(sent(reopened)?.windowId)).toBe(String(ROUTINE_HOST_SCOPE_ID));
        expect(sent(reopened)?.coordinatorScopeOrigin).toEqual(origin);
      },
    );

    it("raises no message to the origin of who presses Resume, and holds each to it", async () => {
      const f = queue();
      await f.service.execute(restricted, enqueue());
      const reopened = await afterRestart(f);
      await reopened.service.execute(
        windowId,
        command("resume", (await snapshot(reopened.service)).version),
      );
      await reopened.service.tick(scope);
      // It waits under the person's window now, and the words are still the device's.
      expect(String(sent(reopened)?.windowId)).toBe(String(windowId));
      expect(sent(reopened)?.coordinatorScopeOrigin).toBeUndefined();

      const g = queue();
      await g.service.execute(windowId, enqueue());
      const again = await afterRestart(g);
      await again.service.execute(
        restricted,
        command("resume", (await snapshot(again.service)).version),
      );
      await again.service.tick(scope);
      expect(sent(again)?.payload.prompt).toBe("private prompt");
      expect(sent(again)?.coordinatorScopeOrigin).toBeUndefined();
    });

    it("leaves an agent's message without an origin when the person resumes the queue", async () => {
      const f = queue();
      const agent = {
        kind: "thread",
        threadId: randomUUID(),
        textAt: { start: 0, end: 1 },
      } as const;
      await f.service.execute(windowId, enqueue(), agent, { origin: undefined });
      const reopened = await afterRestart(f);
      await reopened.service.execute(
        windowId,
        command("resume", (await snapshot(reopened.service)).version),
      );
      await reopened.service.tick(scope);
      expect(reopened.p.admit).toHaveBeenCalledOnce();
      expect(sent(reopened)?.coordinatorScopeOrigin).toBeUndefined();
    });

    it("drops the person's origin once a device below Full changed the message", async () => {
      const f = queue();
      f.p.setInspection({ status: "busy", binding: "authorized-target" });
      const message = enqueue();
      await f.service.execute(windowId, message);
      const edited = await f.service.execute(
        restricted,
        command("edit", 1, {
          messageId: message.messageId,
          prompt: "Other words",
        }),
      );
      expect(edited.status).toBe("applied");
      f.p.setInspection({ status: "ready", binding: "authorized-target" });
      await f.service.tick(scope);
      expect(sent(f)?.payload.prompt).toBe("Other words");
      expect(sent(f)?.coordinatorScopeOrigin).toBeUndefined();
    });

    it.each([
      ["a turn without the scope", undefined, undefined],
      ["a device's turn", { deviceId: String(fullDevice) }, { deviceId: String(fullDevice) }],
      ["the person's turn", {}, {}],
    ])(
      "gives an agent's message no more than %s had, under the person's window",
      async (_name, origin, holds) => {
        const f = queue();
        const agent = {
          kind: "thread",
          threadId: randomUUID(),
          textAt: { start: 0, end: 1 },
        } as const;
        await f.service.execute(windowId, enqueue(), agent, { origin });
        await f.service.tick(scope);
        expect(f.p.admit).toHaveBeenCalledOnce();
        expect(sent(f)).toHaveProperty("coordinatorScopeOrigin", holds);
      },
    );

    it("drops the person's origin once an agent's turn without it changed the message", async () => {
      const f = queue();
      f.p.setInspection({ status: "busy", binding: "authorized-target" });
      const message = enqueue();
      await f.service.execute(windowId, message);
      const edit = command("edit", 1, { messageId: message.messageId, prompt: "An agent's words" });
      expect(
        (await f.service.execute(windowId, edit, undefined, { origin: undefined })).status,
      ).toBe("applied");
      f.p.setInspection({ status: "ready", binding: "authorized-target" });
      await f.service.tick(scope);
      expect(sent(f)?.payload.prompt).toBe("An agent's words");
      expect(sent(f)?.coordinatorScopeOrigin).toBeUndefined();
    });

    it.each([
      ["a device's at Full of the person's message", windowId, fullDevice, "device"],
      ["the person's of a device's message", fullDevice, windowId, "device"],
      ["the person's of their own message", windowId, windowId, "person"],
      ["another device's of a device's message", fullDevice, otherDevice, "nobody"],
    ])("keeps the lesser origin after an edit, %s", async (_name, queuedBy, editor, holds) => {
      const f = queue();
      f.p.setInspection({ status: "busy", binding: "authorized-target" });
      const message = enqueue();
      await f.service.execute(queuedBy, message);
      const edit = command("edit", 1, { messageId: message.messageId, prompt: "Other words" });
      expect((await f.service.execute(editor, edit)).status).toBe("applied");
      f.p.setInspection({ status: "ready", binding: "authorized-target" });
      await f.service.tick(scope);
      expect(sent(f)?.payload.prompt).toBe("Other words");
      expect(sent(f)?.coordinatorScopeOrigin).toEqual(
        { device: { deviceId: String(fullDevice) }, person: {}, nobody: undefined }[holds],
      );
    });

    it("offers a message to the running turn with its own origin, and starts its own turn with it", async () => {
      const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(
        async () => "unavailable",
      );
      const f = queue({ ...port(), steer });
      f.p.setInspection({ status: "busy", binding: "authorized-target" });
      const agent = {
        kind: "thread",
        threadId: randomUUID(),
        textAt: { start: 0, end: 1 },
      } as const;
      await f.service.execute(windowId, enqueue(), agent, { origin: undefined });
      await f.service.tick(scope);
      await vi.waitFor(() => expect(steer).toHaveBeenCalled());
      expect(steer.mock.calls[0]?.[0]).toHaveProperty("coordinatorScopeOrigin", undefined);
      expect(steer.mock.calls[0]?.[0].windowId).toBe(windowId);
      f.p.setInspection({ status: "ready", binding: "authorized-target" });
      await f.service.tick(scope);
      expect(sent(f)).toHaveProperty("coordinatorScopeOrigin", undefined);

      const g = queue({ ...port(), steer });
      g.p.setInspection({ status: "busy", binding: "authorized-target" });
      steer.mockClear();
      await g.service.execute(fullDevice, enqueue());
      await g.service.tick(scope);
      await vi.waitFor(() => expect(steer).toHaveBeenCalled());
      expect(steer.mock.calls[0]?.[0].coordinatorScopeOrigin).toEqual({
        deviceId: String(fullDevice),
      });
    });

    it("never shows the origin to who reads the queue", async () => {
      const f = queue();
      f.p.setInspection({ status: "busy", binding: "authorized-target" });
      await f.service.execute(windowId, enqueue());
      expect(JSON.stringify(await snapshot(f.service))).not.toContain("coordinatorScopeOrigin");
    });
  });

  it("holds on a second restart in a row and on a failure that follows a restart", async () => {
    const f = fixture();
    await f.service.execute(windowId, enqueue());
    await f.service.execute(windowId, enqueue(1));
    const busy = port();
    busy.setInspection({ status: "busy", binding: "authorized-target" });
    const once = await restart(f, busy);
    await once.service.tick();
    // The hold lifted by itself, and the running turn keeps the message queued.
    expect((await snapshot(once.service)).holdReason).toBeUndefined();
    const twice = await restart(once);
    await twice.service.tick();
    await twice.service.tick();
    expect(twice.p.admit).not.toHaveBeenCalled();
    expect((await snapshot(twice.service)).holdReason).toBe("host-restart");

    const g = fixture();
    await g.service.execute(windowId, enqueue());
    const after = await restart(g);
    after.p.setInspection(failedTurn("turn-after-restart"));
    await after.service.tick();
    expect(after.p.admit).not.toHaveBeenCalled();
    expect((await snapshot(after.service)).holdReason).toBe("failed");
  });
});

describe("a paired device at the queue", () => {
  const deviceId = Schema.decodeUnknownSync(WindowId)(randomUUID());
  const personDeviceId = Schema.decodeUnknownSync(WindowId)(randomUUID());
  function deviceFixture(
    p: ReturnType<typeof port> & Pick<ThreadMessageQueueModePort, "steer"> = port(),
  ) {
    const directory = mkdtempSync(join(tmpdir(), "octant-thread-queue-"));
    dirs.push(directory);
    const connection = openSqlite(join(directory, "events.sqlite3"));
    connections.push(connection);
    applyMigrations(connection, MIGRATIONS, () => now);
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => now,
    });
    const service = new ThreadMessageQueueService({
      connection,
      journal,
      port: p,
      actor,
      clock: () => now,
      isRestrictedDevice: (scopeId) => String(scopeId) === String(deviceId),
      deviceActor: (scopeId) =>
        String(scopeId) === String(deviceId) || String(scopeId) === String(personDeviceId)
          ? eventActorForPrincipal({ kind: "remote-device", deviceId: String(scopeId) })
          : undefined,
    });
    return { service, p, connection };
  }

  it("queues a message, edits and removes its own, and dispatches under the device's own scope", async () => {
    const f = deviceFixture();
    const own = enqueue();
    expect((await f.service.execute(deviceId, own)).status).toBe("applied");
    expect(
      (
        await f.service.execute(
          deviceId,
          command("edit", 1, { messageId: own.messageId, prompt: "from the phone" }),
        )
      ).status,
    ).toBe("applied");
    await f.service.tick();
    expect(f.p.admit).toHaveBeenCalledTimes(1);
    expect(f.p.admit.mock.calls[0]?.[0]).toMatchObject({
      messageId: own.messageId,
      windowId: deviceId,
    });

    f.p.reconcile.mockResolvedValue({ status: "completed" });
    await f.service.tick();
    const next = enqueue((await snapshot(f.service)).version);
    await f.service.execute(deviceId, next);
    // Removed before any pass could dispatch it.
    expect(
      (
        await f.service.execute(
          deviceId,
          command("remove", (await snapshot(f.service)).version, { messageId: next.messageId }),
        )
      ).status,
    ).toBe("applied");
  });

  it("refuses a device another's message, Send now included, and the pause, resume and reorder of the queue", async () => {
    const f = deviceFixture();
    f.p.setInspection({ status: "busy", binding: "authorized-target" });
    const local = enqueue();
    await f.service.execute(windowId, local);
    const version = (await snapshot(f.service)).version;
    const refused = { status: "refused", reason: "unauthorized" };
    for (const attempt of [
      command("edit", version, { messageId: local.messageId, prompt: "changed" }),
      command("remove", version, { messageId: local.messageId }),
      command("pause", version),
      command("resume", version),
      command("reorder", version, { messageIds: [local.messageId] }),
      command("send-now", version, { messageId: local.messageId }),
    ])
      expect(await f.service.execute(deviceId, attempt)).toMatchObject(refused);
    expect(await snapshot(f.service)).toMatchObject({ version, paused: false });
    expect((await snapshot(f.service)).items[0]?.payload?.prompt).toBe("private prompt");
  });

  it("keeps everyone else's messages in their order when a device sends its own now, one offered to the running turn included", async () => {
    let answer: (value: "steered" | "refused") => void = () => undefined;
    const steer = vi.fn<NonNullable<ThreadMessageQueueModePort["steer"]>>(
      () => new Promise<"steered" | "refused">((resolve) => (answer = resolve)),
    );
    const f = deviceFixture({ ...port(), steer });
    f.p.setInspection({
      status: "busy",
      binding: "authorized-target",
      tail: { id: "running", status: "active" },
    });
    const waiting = { ...enqueue(0), timing: "next-turn" as const };
    await f.service.execute(windowId, waiting);
    const offered = enqueue((await snapshot(f.service)).version);
    await f.service.execute(windowId, offered);
    await f.service.tick();
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    const own = enqueue((await snapshot(f.service)).version);
    await f.service.execute(deviceId, own);
    const sent = await f.service.execute(
      deviceId,
      command("send-now", (await snapshot(f.service)).version, { messageId: own.messageId }),
    );
    expect(sent.status).toBe("applied");
    if (sent.status !== "applied") return;
    // The message offered to the turn stays behind the one it followed, so a
    // runtime that declines it cannot start it ahead of that message.
    expect(sent.snapshot.items.map((item) => item.messageId)).toEqual([
      waiting.messageId,
      offered.messageId,
      own.messageId,
    ]);
    answer("refused");
    // The order is the same before and after the refusal settles, so polling
    // for it would pass at once; let the settlement run first, then read.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect((await snapshot(f.service)).items.map((item) => item.messageId)).toEqual([
      waiting.messageId,
      offered.messageId,
      own.messageId,
    ]);
  });

  it("lets a device the host's own person paired pause, resume and reorder the queue and edit, remove or send now another's message, journaled as the device", async () => {
    const f = deviceFixture();
    f.p.setInspection({ status: "busy", binding: "authorized-target" });
    const first = enqueue();
    await f.service.execute(windowId, first);
    const second = enqueue((await snapshot(f.service)).version);
    await f.service.execute(windowId, second);
    const at = async () => (await snapshot(f.service)).version;
    for (const attempt of [
      async () => command("pause", await at()),
      async () =>
        command("reorder", await at(), { messageIds: [second.messageId, first.messageId] }),
      async () =>
        command("edit", await at(), { messageId: first.messageId, prompt: "from my phone" }),
      async () => command("remove", await at(), { messageId: second.messageId }),
      async () => command("resume", await at()),
      async () => command("send-now", await at(), { messageId: first.messageId }),
    ])
      expect((await f.service.execute(personDeviceId, await attempt())).status).toBe("applied");
    const after = await snapshot(f.service);
    expect(after.paused).toBe(false);
    expect(after.items.map((item) => item.payload?.prompt)).toEqual(["from my phone"]);
    const actors = f.connection
      .prepare(
        "SELECT actor_kind, actor_id FROM event_journal WHERE stream = 'thread-message-queue' ORDER BY global_sequence",
      )
      .all() as Array<{ actor_kind: string; actor_id: string }>;
    expect(actors.slice(-6)).toEqual(
      Array.from({ length: 6 }, () => ({
        actor_kind: "remote-device",
        actor_id: String(personDeviceId),
      })),
    );
  });
});
