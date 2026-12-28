import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "../clientPrincipal";
import type { ThreadReadAuthority } from "../threadReadAuthority";
import { createThreadNextMessagesRoutes } from "./threadNextMessagesRoutes";
import {
  EventActor,
  NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
  NATIVE_HARNESS_SESSION_EVENT_NAMES,
  decodeNativeHarnessSlotCandidate,
  type NativeHarnessFollowUpSet,
} from "@octant/contracts";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { registerNativeHarnessEvents } from "../harness/nativeHarnessEvents";
import { NativeHarnessSessionStore } from "../harness/nativeHarnessSessionStore";
import { readableFollowUpLinks, settleFollowUpSuggestion } from "./followUpSuggestionRoutes";
import { registerSideTaskEvents, SideTaskStore } from "../sideTasks/sideTaskStore";
import {
  registerFollowUpSuggestionEvents,
  ThreadFollowUpSuggestionStore,
} from "./threadFollowUpSuggestionStore";

const directories: string[] = [];
const now = "2026-09-26T12:00:00.000Z";
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});
const threadId = "00000000-0000-4000-8000-000000000020";
const projectId = "00000000-0000-4000-8000-0000000000bb";
const claude = {
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "claude-sonnet",
} as never;
const suggestionId = "00000000-0000-4000-8000-000000000041";

function suggestions(title = "Add tests"): NativeHarnessFollowUpSet {
  return {
    turnId: "00000000-0000-4000-8000-000000000031",
    suggestions: [
      { id: suggestionId, title, prompt: "Write tests for the new parser.", target: "new-thread" },
    ],
  } as never;
}

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-follow-up-store-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop()!, { recursive: true, force: true });
});

function journalFor(connection: SqliteConnection): Journal {
  return new Journal({
    connection,
    registry: registerSideTaskEvents(
      registerFollowUpSuggestionEvents(registerNativeHarnessEvents(new EventRegistry())),
    ),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
}

function uuidFactory() {
  let counter = 0;
  return () => `aaaaaaaa-aaaa-4aaa-8aaa-${(++counter).toString(16).padStart(12, "0")}`;
}

function storeOn(connection: SqliteConnection, uuid = uuidFactory()) {
  return new ThreadFollowUpSuggestionStore({
    journal: journalFor(connection),
    uuid,
    actor,
    clock: () => now,
  });
}

describe("thread follow-up suggestions", () => {
  it("gives a paired reader only the open prediction for the thread it can read", async () => {
    const store = storeOn(openConnection());
    const reply = {
      threadId,
      mode: "chat",
      suggestedBy: claude,
      followUps: suggestions(),
      nextMessage: "Show me the diff",
      nextMessageAlternatives: ["Run the tests", "Explain the change"],
    } as const;
    store.recordReply(reply);
    const principal = createRemoteDevicePrincipal({
      hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-000000000001"),
      deviceId: Schema.decodeUnknownSync(DeviceId)("00000000-0000-4000-8000-000000000002"),
      sessionId: Schema.decodeUnknownSync(RemoteSessionId)("00000000-0000-4000-8000-000000000003"),
      credentialGeneration: 1,
      origin: "https://octant.example",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      admittedBy: "host-person",
      accessLevel: "read-only",
    });
    const read = vi.spyOn(store, "read");
    const authorize = vi.fn<ThreadReadAuthority>(async () => ({
      kind: "readable",
      projectId: null,
    }));
    let textThreadsEnabled = true;
    const route = createThreadNextMessagesRoutes({
      store,
      authorize,
      settings: () => ({ enabled: true, modes: textThreadsEnabled ? ["chat", "work"] : ["work"] }),
    });
    const dispatch = createAuthenticatedProductDispatch({ dispatch: route });
    const request = (mode = "chat") =>
      new Request(`${principal.origin}/api/thread-next-messages?mode=${mode}&threadId=${threadId}`);
    const get = async (mode = "chat") =>
      (await dispatch({ request: request(mode), principal }))?.json();

    expect((await route(request()))?.status).toBe(401);
    for (const other of [
      { ...principal, admittedBy: "hub-roster" as const },
      { ...principal, origin: AGENT_ACCESS_ORIGIN },
    ]) {
      expect((await dispatch({ request: request(), principal: other }))?.status).toBe(403);
    }
    expect(authorize).not.toHaveBeenCalled();
    authorize.mockResolvedValueOnce({ kind: "refused" });
    expect((await dispatch({ request: request(), principal }))?.status).toBe(403);
    expect(authorize).toHaveBeenCalledWith(principal.deviceId, { mode: "chat", threadId });
    expect(read).not.toHaveBeenCalled();

    const turnId = reply.followUps.turnId;
    const empty = { mode: "chat", threadId, prediction: null };
    expect(await get()).toEqual({
      mode: "chat",
      threadId,
      prediction: { turnId, messages: [reply.nextMessage, ...reply.nextMessageAlternatives] },
    });
    expect(await get("work")).toEqual({ ...empty, mode: "work" });
    textThreadsEnabled = false;
    expect(await get()).toEqual(empty);
    textThreadsEnabled = true;
    store.dismiss(threadId, turnId);
    expect(await get()).toEqual(empty);
    store.recordReply({ ...reply, followUps: undefined });
    store.spendNextMessage(threadId);
    expect(await get()).toEqual(empty);
    store.recordReply({ ...reply, followUps: undefined });
    store.recordReply({ threadId, mode: "chat", suggestedBy: claude, followUps: undefined });
    expect(await get()).toEqual(empty);
  });

  it("keeps a non-harness thread's suggestions across a restart and retires them when a later reply offers none", () => {
    const connection = openConnection();
    const store = storeOn(connection);
    store.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: suggestions(),
    });
    const restarted = storeOn(connection);
    expect(restarted.read(threadId)).toMatchObject({
      mode: "code",
      projectId,
      suggestedBy: { modelId: "claude-sonnet" },
      followUps: { suggestions: [{ title: "Add tests" }] },
      activatedFollowUpIds: [],
    });

    restarted.recordReply({ threadId, mode: "code", suggestedBy: claude, followUps: undefined });
    expect(storeOn(connection).read(threadId)?.followUps.suggestions).toEqual([]);
  });

  it("journals a suggestion a paired device took with the device as actor, and the reply that offered it as the store's own", () => {
    const connection = openConnection();
    const journal = journalFor(connection);
    const store = new ThreadFollowUpSuggestionStore({
      journal,
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
    const deviceId = "71000000-0000-4000-8000-0000000000d6";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    store.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: suggestions(),
    });
    store.activate(
      threadId,
      suggestionId as never,
      {
        kind: "new-thread",
        mode: "code",
        projectId: projectId as never,
        title: "Add tests" as never,
        threadId: "00000000-0000-4000-8000-000000000098" as never,
      },
      device,
    );
    expect(
      journal.replay({ afterSequence: 0 as never, limit: 10 } as never).map((event) => event.actor),
    ).toEqual([actor, device]);
  });

  it("remembers which thread a started follow-up came from, past a later reply and a restart", () => {
    const connection = openConnection();
    const store = storeOn(connection);
    const child = "00000000-0000-4000-8000-000000000099";
    store.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: suggestions(),
    });
    store.activate(threadId, suggestionId as never, {
      kind: "new-thread",
      mode: "code",
      projectId: projectId as never,
      title: "Add tests" as never,
      threadId: child as never,
    });
    store.recordReply({ threadId, mode: "code", suggestedBy: claude, followUps: undefined });

    const restarted = storeOn(connection);
    expect(restarted.links()).toEqual([{ threadId: child, parentThreadId: threadId }]);
  });

  it("remembers which thread a started side task came from, past a restart", () => {
    const connection = openConnection();
    // A side-task start is journaled on the offering thread's side-task
    // aggregate; the lineage projection must read that fact as well.
    const journal = journalFor(connection);
    const sideTasks = new SideTaskStore({
      journal,
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
    const child = "00000000-0000-4000-8000-000000000097";
    const offerId = "00000000-0000-4000-8000-000000000096";
    sideTasks.offer({
      id: offerId,
      threadId,
      mode: "chat",
      suggestedBy: claude,
      title: "Fix stale install docs",
      reason: "reason",
      prompt: "prompt",
      target: "new-thread",
      offeredAt: now,
    } as never);
    sideTasks.settle(threadId, {
      kind: "started",
      payload: {
        sideTaskId: offerId,
        startedThreadId: child,
        startedWith: "fresh",
        startedAt: now,
      } as never,
    });

    const restarted = storeOn(connection);
    expect(restarted.links()).toEqual([{ threadId: child, parentThreadId: threadId }]);
    expect(restarted.sideTaskParentOf(child)).toBe(threadId);
    // The parent itself is nobody's side-task child.
    expect(restarted.sideTaskParentOf(threadId)).toBeUndefined();
  });

  it("does not confuse a side-task child thread with a follow-up child", () => {
    const connection = openConnection();
    // One id sequence for both stores: they write to the same journal.
    const uuid = uuidFactory();
    const sideTasks = new SideTaskStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    const child = "00000000-0000-4000-8000-000000000095";
    const offerId = "00000000-0000-4000-8000-000000000093";
    sideTasks.offer({
      id: offerId,
      threadId,
      mode: "chat",
      suggestedBy: claude,
      title: "Fix stale install docs",
      reason: "reason",
      prompt: "prompt",
      target: "new-thread",
      offeredAt: now,
    } as never);
    sideTasks.settle(threadId, {
      kind: "started",
      payload: { sideTaskId: offerId, startedThreadId: child, startedAt: now } as never,
    });
    const store = storeOn(connection, uuid);
    expect(store.links()).toEqual([{ threadId: child, parentThreadId: threadId }]);
    expect(store.sideTaskParentOf(child)).toBe(threadId);
    // The parent itself is nobody's side-task child.
    expect(store.sideTaskParentOf(threadId)).toBeUndefined();

    // A follow-up-activated child nests the same way but is no side-task child.
    const followUpChild = "00000000-0000-4000-8000-000000000094";
    store.recordReply({
      threadId,
      mode: "chat",
      suggestedBy: claude,
      followUps: suggestions(),
    });
    store.activate(
      threadId,
      suggestionId as never,
      {
        kind: "new-thread",
        mode: "chat",
        title: "Add tests",
        threadId: followUpChild,
      } as never,
    );
    expect(store.links().map((link) => link.threadId)).toEqual([followUpChild, child]);
    expect(store.sideTaskParentOf(followUpChild)).toBeUndefined();
  });

  it("names a follow-up link only when the window may read both the child and its parent", async () => {
    const child = "00000000-0000-4000-8000-000000000099";
    const store = {
      links: () => [{ threadId: child, parentThreadId: threadId }],
    } as never;
    const windowId = "00000000-0000-4000-8000-0000000000f0";
    const both = await readableFollowUpLinks({ store, authorizeThread: () => true }, windowId);
    expect(both).toEqual([{ threadId: child, parentThreadId: threadId }]);
    const childOnly = await readableFollowUpLinks(
      { store, authorizeThread: ({ threadId: asked }) => asked === child },
      windowId,
    );
    expect(childOnly).toEqual([]);
    // Listing in the sidebar does not need either thread open.
    const listed = await readableFollowUpLinks(
      { store, authorizeThread: () => false, authorizeListing: () => true },
      windowId,
    );
    expect(listed).toEqual([{ threadId: child, parentThreadId: threadId }]);
  });

  it("offers a reply's predicted next message until the person sends anything, across a restart", () => {
    const connection = openConnection();
    const store = storeOn(connection);
    store.recordReply({
      threadId,
      mode: "chat",
      suggestedBy: claude,
      followUps: { turnId: "00000000-0000-4000-8000-000000000031", suggestions: [] } as never,
      nextMessage: "yes, move them to the NAS",
      nextMessageAlternatives: ["Leave them here"],
    });
    expect(storeOn(connection).read(threadId)?.nextMessage).toBe("yes, move them to the NAS");

    expect(storeOn(connection).read(threadId)?.nextMessageAlternatives).toEqual([
      "Leave them here",
    ]);
    store.spendNextMessage(threadId);
    const restarted = storeOn(connection);
    expect(restarted.read(threadId)).toMatchObject({ followUps: { suggestions: [] } });
    expect(restarted.read(threadId)?.nextMessage).toBeUndefined();
    expect(restarted.read(threadId)?.nextMessageAlternatives).toBeUndefined();

    // A later reply's prediction replaces the spent one.
    restarted.recordReply({
      threadId,
      mode: "chat",
      suggestedBy: claude,
      followUps: undefined,
      nextMessage: "now delete the originals",
    });
    expect(storeOn(connection).read(threadId)?.nextMessage).toBe("now delete the originals");
  });

  it("writes nothing for a thread whose replies never suggested anything", () => {
    const store = storeOn(openConnection());
    store.recordReply({ threadId, mode: "chat", suggestedBy: claude, followUps: undefined });
    expect(store.read(threadId)).toBeUndefined();
  });

  it("creates a confirmed follow-up once and leaves it offered when creation is refused", async () => {
    const store = storeOn(openConnection());
    store.recordReply({
      threadId,
      mode: "chat",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: suggestions(),
    });
    const settle = (
      action: string,
      createFollowUp: () => Promise<
        | { kind: "created"; created: never; onSuggestingModel: boolean }
        | { kind: "refused"; message: string }
      >,
    ) =>
      settleFollowUpSuggestion(
        { store, createFollowUp },
        {
          threadId,
          windowId: "00000000-0000-4000-8000-0000000000f0",
          action,
          body: { turnId: "00000000-0000-4000-8000-000000000031", suggestionId, confirmed: true },
        },
      );
    const created = {
      kind: "new-thread",
      mode: "chat",
      projectId,
      title: "Add tests",
      threadId: "00000000-0000-4000-8000-000000000099",
    } as never;

    const preview = await settle("preview", async () => ({
      kind: "created",
      created,
      onSuggestingModel: true,
    }));
    expect(preview.body).toMatchObject({
      preview: { wouldCreate: { kind: "new-thread", mode: "chat", projectId } },
    });

    const refusedCreation = await settle("activate", async () => ({
      kind: "refused",
      message: "The host did not create the thread.",
    }));
    expect(refusedCreation).toMatchObject({ status: 409, body: { kind: "follow-up-refused" } });
    expect(store.read(threadId)?.activatedFollowUpIds).toEqual([]);

    const activated = await settle("activate", async () => ({
      kind: "created",
      created,
      onSuggestingModel: true,
    }));
    expect(activated).toMatchObject({ status: 200, body: { kind: "follow-up-activated" } });
    const createdAgain = vi.fn(async () => ({
      kind: "created" as const,
      created,
      onSuggestingModel: true,
    }));
    // A confirmation retried after its answer was lost gets the same thread back.
    const repeated = await settle("activate", createdAgain);
    expect(repeated).toMatchObject({
      status: 200,
      body: {
        kind: "follow-up-activated",
        created: { threadId: "00000000-0000-4000-8000-000000000099" },
      },
    });
    expect(createdAgain).not.toHaveBeenCalled();
  });

  it("still hands over the created thread when a newer reply replaced the set mid-creation", async () => {
    const store = storeOn(openConnection());
    store.recordReply({ threadId, mode: "chat", suggestedBy: claude, followUps: suggestions() });
    const created = {
      kind: "new-thread",
      mode: "chat",
      title: "Add tests",
      threadId: "00000000-0000-4000-8000-000000000098",
    } as never;
    const result = await settleFollowUpSuggestion(
      {
        store,
        createFollowUp: async () => {
          store.recordReply({ threadId, mode: "chat", suggestedBy: claude, followUps: undefined });
          return { kind: "created", created, onSuggestingModel: true };
        },
      },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: { turnId: "00000000-0000-4000-8000-000000000031", suggestionId, confirmed: true },
      },
    );
    expect(result).toMatchObject({ status: 200, body: { kind: "follow-up-activated", created } });
  });

  it("still offers a harness thread the follow-ups its session journaled", () => {
    const connection = openConnection();
    const journal = journalFor(connection);
    const sessions = new NativeHarnessSessionStore({
      journal,
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
    sessions.ensure({
      threadId,
      mode: "work",
      projectId: projectId as never,
      leadSlotId: "default" as never,
      lead: decodeNativeHarnessSlotCandidate({
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: "00000000-0000-4000-8000-000000000002",
        modelId: "frontier-large",
      }),
    });
    journal.append({
      aggregate: { aggregateType: NATIVE_HARNESS_SESSION_AGGREGATE_TYPE, aggregateId: threadId },
      expectedVersion: 1,
      events: [
        {
          eventId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000001",
          eventName: NATIVE_HARNESS_SESSION_EVENT_NAMES.followUpsSuggested,
          eventVersion: 1,
          correlationId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000002",
          actor,
          occurredAt: now,
          payload: suggestions("Document it"),
        },
      ],
    } as never);

    expect(storeOn(connection).read(threadId)).toMatchObject({
      mode: "work",
      projectId,
      suggestedBy: { modelId: "frontier-large" },
      followUps: { suggestions: [{ title: "Document it" }] },
    });
    expect(
      new NativeHarnessSessionStore({ journal, uuid: uuidFactory(), actor, clock: () => now }).read(
        threadId,
      )?.session.mode,
    ).toBe("work");
  });

  it("keeps a dismissed set dismissed across a restart, and shows a later reply's set again", () => {
    const connection = openConnection();
    // One run of ids, so a store opened after a restart never repeats one.
    const uuid = uuidFactory();
    const store = storeOn(connection, uuid);
    const reply = { threadId, mode: "code", suggestedBy: claude } as const;
    store.recordReply({ ...reply, followUps: suggestions() });
    expect(store.holdsSettle(threadId)).toBe(true);

    expect(store.dismiss(threadId, "00000000-0000-4000-8000-0000000000ff")).toBe(
      "suggestion-not-found",
    );
    expect(store.dismiss(threadId, suggestions().turnId)).toBe("dismissed");
    // A repeat answers the same and writes nothing more.
    expect(store.dismiss(threadId, suggestions().turnId)).toBe("dismissed");

    const restarted = storeOn(connection, uuid);
    expect(restarted.read(threadId)?.dismissed).toBe(true);
    expect(restarted.holdsSettle(threadId)).toBe(false);

    restarted.recordReply({ ...reply, followUps: suggestions("Add docs") });
    expect(restarted.read(threadId)).not.toHaveProperty("dismissed");
    expect(storeOn(connection).holdsSettle(threadId)).toBe(true);
  });

  it("says a thread's suggestions are closed once the last one starts elsewhere or the set is dismissed, never when one is used in the thread itself", () => {
    const store = storeOn(openConnection());
    const closed: string[] = [];
    store.subscribeClosed((id) => closed.push(id));
    const second = "00000000-0000-4000-8000-000000000042";
    const two = {
      ...suggestions(),
      suggestions: [
        ...suggestions().suggestions,
        { id: second, title: "Add docs", prompt: "Document it.", target: "same-thread" },
      ],
    } as never;
    const reply = { threadId, mode: "code", suggestedBy: claude, followUps: two } as const;
    store.recordReply(reply);

    // Use prompt puts the suggestion in this thread's composer: the work goes
    // on here, so taking the last one must not let the host settle it.
    store.activate(threadId, suggestionId as never, { kind: "same-thread", threadId } as never);
    store.activate(threadId, second as never, { kind: "same-thread", threadId } as never);
    expect(closed).toEqual([]);
    // The hold stays until the next reply: the merge pass runs on a timer and
    // would otherwise put the thread away with the prompt still unsent.
    expect(store.holdsSettle(threadId)).toBe(true);

    // Started as threads of their own, the suggestions leave this one done.
    store.recordReply(reply);
    store.activate(
      threadId,
      suggestionId as never,
      { kind: "new-thread", mode: "code", title: "Fix it", threadId: suggestionId } as never,
    );
    expect(closed).toEqual([]);
    store.activate(
      threadId,
      second as never,
      { kind: "new-thread", mode: "code", title: "Add docs", threadId: second } as never,
    );
    expect(closed).toEqual([threadId]);

    store.recordReply(reply);
    store.dismiss(threadId, suggestions().turnId);
    expect(closed).toEqual([threadId, threadId]);
  });

  it("dismisses a set through the same action route that takes a suggestion", async () => {
    const store = storeOn(openConnection());
    store.recordReply({ threadId, mode: "code", suggestedBy: claude, followUps: suggestions() });
    const act = (body: unknown) =>
      settleFollowUpSuggestion(
        { store },
        { threadId, windowId: "window", action: "dismiss", body },
      );

    await expect(act({})).resolves.toMatchObject({ status: 400 });
    // A set a newer reply replaced is refused the way a window reads as
    // "no longer offered", not as a failure to put the cards back for.
    await expect(act({ turnId: "00000000-0000-4000-8000-0000000000ff" })).resolves.toMatchObject({
      status: 404,
      body: { kind: "follow-up-refused", reason: "suggestion-not-found" },
    });
    expect(store.holdsSettle(threadId)).toBe(true);
    await expect(act({ turnId: suggestions().turnId })).resolves.toEqual({
      status: 200,
      body: { dismissed: true },
    });
    expect(store.holdsSettle(threadId)).toBe(false);
  });

  it("sends the prompt automatically when starting a new follow-up thread on the suggesting model, persists send outcomes across restart, and withholds sending when the model did not carry over", async () => {
    const connection = openConnection();
    const uuid = uuidFactory();
    const store = storeOn(connection, uuid);
    const secondId = "00000000-0000-4000-8000-000000000042";
    const thirdId = "00000000-0000-4000-8000-000000000043";
    const fourthId = "00000000-0000-4000-8000-000000000044";
    store.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: {
        turnId: "00000000-0000-4000-8000-000000000031",
        suggestions: [
          {
            id: suggestionId,
            title: "Add tests",
            prompt: "Write parser tests.",
            target: "new-worktree",
          },
          {
            id: secondId,
            title: "Update docs",
            prompt: "Document the parser.",
            target: "new-thread",
          },
          {
            id: thirdId,
            title: "Retry send",
            prompt: "Verify fallback.",
            target: "new-thread",
          },
        ],
      } as never,
    });
    const sendTurn = vi.fn(async () => true);
    const createdFirst = {
      kind: "new-worktree",
      mode: "code",
      projectId,
      title: "Add tests",
      threadId: "00000000-0000-4000-8000-000000000091",
    } as never;
    const first = await settleFollowUpSuggestion(
      {
        store,
        createFollowUp: async () => ({
          kind: "created",
          created: createdFirst,
          onSuggestingModel: true,
        }),
        sendTurn,
      },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: {
          turnId: "00000000-0000-4000-8000-000000000031",
          suggestionId,
          confirmed: true,
          target: "new-worktree",
        },
      },
    );
    expect(first).toEqual({
      status: 200,
      body: {
        kind: "follow-up-activated",
        suggestionId,
        created: createdFirst,
        sent: true,
        delivery: "sent",
      },
    });
    expect(sendTurn).toHaveBeenCalledExactlyOnceWith({
      windowId: "00000000-0000-4000-8000-0000000000f0",
      mode: "code",
      threadId: "00000000-0000-4000-8000-000000000091",
      prompt: "Write parser tests.",
      sender: { kind: "thread", threadId },
    });

    // A retried confirmation after a server restart gets the exact same sent
    // result from journal replay without sending a second turn or prefilling.
    const restartedAfterFirst = storeOn(connection, uuid);
    const retried = await settleFollowUpSuggestion(
      {
        store: restartedAfterFirst,
        createFollowUp: vi.fn(),
        sendTurn,
      },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: {
          turnId: "00000000-0000-4000-8000-000000000031",
          suggestionId,
          confirmed: true,
          target: "new-worktree",
        },
      },
    );
    expect(retried).toEqual(first);
    expect(sendTurn).toHaveBeenCalledTimes(1);

    // When the suggesting model could not carry over, nothing is sent for the person.
    const createdSecond = {
      kind: "new-thread",
      mode: "code",
      projectId,
      title: "Update docs",
      threadId: "00000000-0000-4000-8000-000000000092",
    } as never;
    const second = await settleFollowUpSuggestion(
      {
        store: restartedAfterFirst,
        createFollowUp: async () => ({
          kind: "created",
          created: createdSecond,
          onSuggestingModel: false,
        }),
        sendTurn,
      },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: {
          turnId: "00000000-0000-4000-8000-000000000031",
          suggestionId: secondId,
          confirmed: true,
          target: "new-thread",
        },
      },
    );
    expect(second).toEqual({
      status: 200,
      body: {
        kind: "follow-up-activated",
        suggestionId: secondId,
        created: createdSecond,
        sent: false,
      },
    });
    expect(sendTurn).toHaveBeenCalledTimes(1);

    // A definite false from sendTurn journals sent: false so replay still falls back to composer.
    const createdThird = {
      kind: "new-thread",
      mode: "code",
      projectId,
      title: "Retry send",
      threadId: "00000000-0000-4000-8000-000000000093",
    } as never;
    const third = await settleFollowUpSuggestion(
      {
        store: restartedAfterFirst,
        createFollowUp: async () => ({
          kind: "created",
          created: createdThird,
          onSuggestingModel: true,
        }),
        sendTurn: async () => false,
      },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: {
          turnId: "00000000-0000-4000-8000-000000000031",
          suggestionId: thirdId,
          confirmed: true,
          target: "new-thread",
        },
      },
    );
    expect(third).toEqual({
      status: 200,
      body: {
        kind: "follow-up-activated",
        suggestionId: thirdId,
        created: createdThird,
        sent: false,
      },
    });

    expect(storeOn(connection, uuid).activation(threadId, thirdId)).toEqual({
      created: createdThird,
      sent: false,
    });

    // An interrupted/throwing dispatch keeps the durable unconfirmed record across restart
    // so a retry never invites sending the prompt twice.
    restartedAfterFirst.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: {
        turnId: "00000000-0000-4000-8000-000000000032",
        suggestions: [
          {
            id: fourthId,
            title: "Interrupted send",
            prompt: "Handle crash mid-dispatch.",
            target: "new-thread",
          },
        ],
      } as never,
    });
    const createdFourth = {
      kind: "new-thread",
      mode: "code",
      projectId,
      title: "Interrupted send",
      threadId: "00000000-0000-4000-8000-000000000094",
    } as never;
    const fourth = await settleFollowUpSuggestion(
      {
        store: restartedAfterFirst,
        createFollowUp: async () => ({
          kind: "created",
          created: createdFourth,
          onSuggestingModel: true,
        }),
        sendTurn: async () => {
          throw new Error("connection lost");
        },
      },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: {
          turnId: "00000000-0000-4000-8000-000000000032",
          suggestionId: fourthId,
          confirmed: true,
          target: "new-thread",
        },
      },
    );
    expect(fourth).toEqual({
      status: 200,
      body: {
        kind: "follow-up-activated",
        suggestionId: fourthId,
        created: createdFourth,
        sent: true,
        delivery: "unconfirmed",
      },
    });

    const restartedAtEnd = storeOn(connection, uuid);
    expect(restartedAtEnd.activation(threadId, fourthId)).toEqual({
      created: createdFourth,
      sent: true,
      delivery: "unconfirmed",
    });
  });

  it("runs a suggested task in the current thread on Do it here, keeps it open on refusal, and never sends on composer Tab fill", async () => {
    const store = storeOn(openConnection());
    const tabId = "00000000-0000-4000-8000-000000000043";
    store.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: {
        turnId: "00000000-0000-4000-8000-000000000031",
        suggestions: [
          {
            id: suggestionId,
            title: "Add tests",
            prompt: "Write parser tests.",
            target: "new-worktree",
          },
          {
            id: tabId,
            title: "Shorter",
            prompt: "Keep it brief.",
            target: "same-thread",
          },
        ],
      } as never,
    });
    const refused = await settleFollowUpSuggestion(
      {
        store,
        continueHere: async () => ({ kind: "refused", message: "The thread is archived." }),
      },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: {
          turnId: "00000000-0000-4000-8000-000000000031",
          suggestionId,
          confirmed: true,
          target: "same-thread",
        },
      },
    );
    expect(refused).toMatchObject({
      status: 409,
      body: {
        kind: "follow-up-refused",
        reason: "target-unavailable",
        message: "The thread is archived.",
      },
    });
    expect(store.read(threadId)?.activatedFollowUpIds).toEqual([]);

    const continueHere = vi.fn(async () => ({ kind: "queued" as const }));
    const sentHere = await settleFollowUpSuggestion(
      { store, continueHere },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: {
          turnId: "00000000-0000-4000-8000-000000000031",
          suggestionId,
          confirmed: true,
          target: "same-thread",
        },
      },
    );
    expect(sentHere).toEqual({
      status: 200,
      body: {
        kind: "follow-up-activated",
        suggestionId,
        created: { kind: "same-thread", threadId },
        sent: true,
        delivery: "queued",
      },
    });
    expect(continueHere).toHaveBeenCalledExactlyOnceWith({
      windowId: "00000000-0000-4000-8000-0000000000f0",
      mode: "code",
      threadId,
      prompt: "Write parser tests.",
      sender: { kind: "thread", threadId },
    });

    // Tab fill marks the suggestion used without sending it.
    const tabFilled = await settleFollowUpSuggestion(
      { store, continueHere },
      {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: {
          turnId: "00000000-0000-4000-8000-000000000031",
          suggestionId: tabId,
          confirmed: true,
          target: "same-thread",
          send: false,
        },
      },
    );
    expect(tabFilled).toEqual({
      status: 200,
      body: {
        kind: "follow-up-activated",
        suggestionId: tabId,
        created: { kind: "same-thread", threadId },
        sent: false,
      },
    });
    expect(continueHere).toHaveBeenCalledTimes(1);
  });

  it("skips a single suggestion across restart and closes the hold once the last open one is skipped", async () => {
    const connection = openConnection();
    const uuid = uuidFactory();
    const store = storeOn(connection, uuid);
    const closed: string[] = [];
    store.subscribeClosed((id) => closed.push(id));
    const secondId = "00000000-0000-4000-8000-000000000042";
    const turnId = "00000000-0000-4000-8000-000000000031";
    store.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: {
        turnId,
        suggestions: [
          { id: suggestionId, title: "Add tests", prompt: "Write tests.", target: "new-thread" },
          { id: secondId, title: "Add docs", prompt: "Write docs.", target: "new-thread" },
        ],
      } as never,
    });

    await expect(
      settleFollowUpSuggestion(
        { store },
        { threadId, windowId: "window", action: "dismiss", body: { turnId, suggestionId } },
      ),
    ).resolves.toEqual({ status: 200, body: { dismissed: true } });
    expect(store.holdsSettle(threadId)).toBe(true);
    expect(closed).toEqual([]);

    const restarted = storeOn(connection, uuid);
    expect(restarted.read(threadId)?.dismissedFollowUpIds).toEqual([suggestionId]);
    expect(restarted.read(threadId)?.dismissed).toBeUndefined();
    expect(restarted.holdsSettle(threadId)).toBe(true);

    restarted.subscribeClosed((id) => closed.push(id));
    await expect(
      settleFollowUpSuggestion(
        { store: restarted },
        {
          threadId,
          windowId: "window",
          action: "dismiss",
          body: { turnId, suggestionId: secondId },
        },
      ),
    ).resolves.toEqual({ status: 200, body: { dismissed: true } });
    expect(restarted.holdsSettle(threadId)).toBe(false);
    expect(closed).toEqual([threadId]);
  });

  it("durably claims same-thread suggestions before dispatch, releases on definite refusal, and never double-sends across restart", async () => {
    const connection = openConnection();
    const uuid = uuidFactory();
    const store = storeOn(connection, uuid);
    const turnId = "00000000-0000-4000-8000-000000000031";
    const interruptedId = "00000000-0000-4000-8000-000000000045";
    store.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: {
        turnId,
        suggestions: [
          {
            id: suggestionId,
            title: "Check refusal",
            prompt: "Run checks.",
            target: "same-thread",
          },
          {
            id: interruptedId,
            title: "Crash mid-send",
            prompt: "Send once.",
            target: "same-thread",
          },
        ],
      } as never,
    });

    // If journaling the pre-dispatch claim fails, continueHere is never called.
    const neverDispatched = vi.fn(async () => ({ kind: "sent" as const }));
    const failingStore = {
      read: (id: string) => store.read(id),
      activation: (id: string, sid: string) => store.activation(id, sid),
      dismiss: (...args: Parameters<typeof store.dismiss>) => store.dismiss(...args),
      links: () => store.links(),
      activate: () => {
        throw new Error("disk full");
      },
    };
    await expect(
      settleFollowUpSuggestion(
        { store: failingStore, continueHere: neverDispatched },
        {
          threadId,
          windowId: "00000000-0000-4000-8000-0000000000f0",
          action: "activate",
          body: { turnId, suggestionId, confirmed: true, target: "same-thread" },
        },
      ),
    ).resolves.toMatchObject({
      status: 409,
      body: { kind: "follow-up-refused", reason: "target-unavailable" },
    });
    expect(neverDispatched).not.toHaveBeenCalled();

    // Definite refusal releases the durable claim so a restarted store still sees it open.
    await expect(
      settleFollowUpSuggestion(
        {
          store,
          continueHere: async () => ({ kind: "refused", message: "The thread is archived." }),
        },
        {
          threadId,
          windowId: "00000000-0000-4000-8000-0000000000f0",
          action: "activate",
          body: { turnId, suggestionId, confirmed: true, target: "same-thread" },
        },
      ),
    ).resolves.toMatchObject({ status: 409 });
    expect(storeOn(connection, uuid).read(threadId)?.activatedFollowUpIds).toEqual([]);

    // Mid-dispatch, the durable unconfirmed claim is already in the journal before continueHere resolves.
    let claimObservedDuringDispatch: ReturnType<typeof store.activation> | undefined;
    await expect(
      settleFollowUpSuggestion(
        {
          store,
          continueHere: async () => {
            claimObservedDuringDispatch = storeOn(connection, uuid).activation(
              threadId,
              interruptedId,
            );
            return { kind: "unconfirmed" };
          },
        },
        {
          threadId,
          windowId: "00000000-0000-4000-8000-0000000000f0",
          action: "activate",
          body: {
            turnId,
            suggestionId: interruptedId,
            confirmed: true,
            target: "same-thread",
          },
        },
      ),
    ).resolves.toEqual({
      status: 200,
      body: {
        kind: "follow-up-activated",
        suggestionId: interruptedId,
        created: { kind: "same-thread", threadId },
        sent: true,
        delivery: "unconfirmed",
      },
    });
    expect(claimObservedDuringDispatch).toEqual({
      created: { kind: "same-thread", threadId },
      sent: true,
      delivery: "unconfirmed",
    });

    // After restart, retrying the unconfirmed claim returns unconfirmed and never dispatches again.
    const retryContinueHere = vi.fn(async () => ({ kind: "sent" as const }));
    const restarted = storeOn(connection, uuid);
    await expect(
      settleFollowUpSuggestion(
        { store: restarted, continueHere: retryContinueHere },
        {
          threadId,
          windowId: "00000000-0000-4000-8000-0000000000f0",
          action: "activate",
          body: {
            turnId,
            suggestionId: interruptedId,
            confirmed: true,
            target: "same-thread",
          },
        },
      ),
    ).resolves.toEqual({
      status: 200,
      body: {
        kind: "follow-up-activated",
        suggestionId: interruptedId,
        created: { kind: "same-thread", threadId },
        sent: true,
        delivery: "unconfirmed",
      },
    });
    expect(retryContinueHere).not.toHaveBeenCalled();
  });

  it("refuses concurrent retries and skips while activation is still sending, and refuses activating a skipped suggestion", async () => {
    const store = storeOn(openConnection(), uuidFactory());
    const turnId = "00000000-0000-4000-8000-000000000031";
    const skippedId = "00000000-0000-4000-8000-000000000043";
    const childThreadId = "00000000-0000-4000-8000-0000000000cc";
    store.recordReply({
      threadId,
      mode: "code",
      projectId: projectId as never,
      suggestedBy: claude,
      followUps: {
        turnId,
        suggestions: [
          {
            id: suggestionId,
            title: "Add tests",
            prompt: "Write tests.",
            target: "new-worktree",
          },
          {
            id: skippedId,
            title: "Skip me",
            prompt: "Do nothing.",
            target: "new-thread",
          },
        ],
      } as never,
    });

    let finishSend!: (sent: boolean) => void;
    const sendBlocked = new Promise<boolean>((resolve) => {
      finishSend = resolve;
    });
    const deps = {
      store,
      createFollowUp: async ({
        creation,
      }: {
        readonly creation: { readonly kind: string; readonly [key: string]: unknown };
      }) => ({
        kind: "created" as const,
        created: { ...creation, threadId: childThreadId } as never,
        onSuggestingModel: true,
      }),
      sendTurn: () => sendBlocked,
    };

    const first = settleFollowUpSuggestion(deps, {
      threadId,
      windowId: "00000000-0000-4000-8000-0000000000f0",
      action: "activate",
      body: { turnId, suggestionId, confirmed: true },
    });
    // Let createFollowUp and store.activate finish so sendTurn is in flight.
    await Promise.resolve();
    await Promise.resolve();

    const concurrentRetry = await settleFollowUpSuggestion(deps, {
      threadId,
      windowId: "00000000-0000-4000-8000-0000000000f0",
      action: "activate",
      body: { turnId, suggestionId, confirmed: true },
    });
    expect(concurrentRetry).toMatchObject({
      status: 409,
      body: { kind: "follow-up-refused", reason: "already-activated" },
    });

    const concurrentSkip = await settleFollowUpSuggestion(deps, {
      threadId,
      windowId: "00000000-0000-4000-8000-0000000000f0",
      action: "dismiss",
      body: { turnId, suggestionId },
    });
    expect(concurrentSkip).toMatchObject({
      status: 409,
      body: { kind: "follow-up-refused", reason: "already-activated" },
    });

    finishSend(true);
    await expect(first).resolves.toMatchObject({
      status: 200,
      body: { kind: "follow-up-activated", suggestionId, sent: true },
    });

    // Once skipped, a stale window cannot activate that suggestion.
    await expect(
      settleFollowUpSuggestion(deps, {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "dismiss",
        body: { turnId, suggestionId: skippedId },
      }),
    ).resolves.toEqual({ status: 200, body: { dismissed: true } });
    await expect(
      settleFollowUpSuggestion(deps, {
        threadId,
        windowId: "00000000-0000-4000-8000-0000000000f0",
        action: "activate",
        body: { turnId, suggestionId: skippedId, confirmed: true },
      }),
    ).resolves.toMatchObject({
      status: 404,
      body: { kind: "follow-up-refused", reason: "suggestion-not-found" },
    });
  });
});
