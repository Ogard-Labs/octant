import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventActor, decodeUtcTimestamp, decodeWindowId } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  SAVED_NOTE_AGGREGATE_TYPE,
  SAVED_NOTE_LIST_MAX,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  decodeSavedNoteCommand,
  decodeSavedNoteListView,
} from "@octant/contracts/saved-notes";
import { Schema } from "effect";
import {
  TODO_AGGREGATE_TYPE,
  TODO_MAX_PROJECTS,
  TODO_MAX_TAGS,
  TODO_PROJECT_NAME_MAX_CHARACTERS,
  TODO_TAG_MAX_CHARACTERS,
  TODO_TITLE_MAX_CHARACTERS,
  decodeTodoCommand,
  decodeTodoListView,
} from "@octant/contracts/todos";
import { afterEach, describe, expect, it } from "vitest";
import { classifyProductAction } from "../authenticatedProductRoutes";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { createRemoteRoutePolicy } from "../remoteRoutePolicy";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { MachineChangeFeed } from "../machineChangeFeed";
import { createTodoClient, createTodoChangeClient } from "@octant/client-runtime/todo-client";
import { createSavedNoteClient } from "@octant/client-runtime/saved-note-client";
import { registerSavedNoteEvents } from "./savedNoteStore";
import { createTodoRouteHandler } from "./todoRoutes";
import { registerTodoEvents, TodoStore } from "./todoStore";

const START = "2026-11-14T10:00:00.000Z";
const HOST_ID = "11111111-1111-4111-8111-111111111111";
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000a01");
const DEVICE = "55000000-0000-4000-8000-000000000a02";
const TODO_1 = "00000000-0000-4000-8000-000000000001";
const TODO_2 = "00000000-0000-4000-8000-000000000002";
const NOTE_1 = "00000000-0000-4000-8000-000000000011";
const NOTE_2 = "00000000-0000-4000-8000-000000000012";
const STUDIO = {
  kind: "other-host" as const,
  hostId: decodeStableHostId("22222222-2222-4222-8222-222222222222"),
  name: "Studio Mac",
};
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "99999999-9999-4999-8999-999999999999",
});

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function host() {
  const directory = mkdtempSync(join(tmpdir(), "octant-todos-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => START);
  const journal = new Journal({
    connection,
    registry: registerSavedNoteEvents(registerTodoEvents(new EventRegistry())),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => START,
  });
  // Set to make the journal refuse the append with that index (1 is the first) from now on.
  const failing = { atAppend: 0, seen: 0 };
  const start = () =>
    new TodoStore({
      journal: {
        replayAggregateType: (cursor) => journal.replayAggregateType(cursor),
        transaction: (body) => journal.transaction(body),
        append: (input) => {
          failing.seen += 1;
          if (failing.atAppend !== 0 && failing.seen === failing.atAppend) {
            throw new Error("disk full");
          }
          return journal.append(input);
        },
      },
      uuid: () => crypto.randomUUID(),
      clock: () => decodeUtcTimestamp(START),
      hostId: () => decodeStableHostId(HOST_ID),
    });
  const store = start();
  const windows = new WindowAuthorityStore();
  windows.register({ windowId, capability, now: 0 });
  const feed = new MachineChangeFeed();
  journal.subscribeCommitted((append) => feed.publishCommitted(append));
  const routes = createTodoRouteHandler({
    store,
    feed,
    windowAuthorityStore: windows,
    now: () => 0,
  });

  const fromWindow = (path: string, body?: unknown) =>
    routes(
      new Request(`http://127.0.0.1${path}`, {
        ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) as BodyInit }),
        headers: { "x-octant-window-capability": capability, "content-type": "application/json" },
      }),
    );

  const fromDevice = (
    admittedBy: "host-person" | "hub-roster" | undefined,
    path: string,
    body?: unknown,
    origin = "https://phone.example",
  ) => {
    const request = new Request(`http://127.0.0.1${path}`, {
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) as BodyInit }),
      headers: { "content-type": "application/json" },
    });
    bindPrincipalRouteContext(request, {
      principal: {
        kind: "remote-device",
        hostId: "11111111-1111-4111-8111-111111111111",
        deviceId: DEVICE,
        credentialGeneration: 1,
        origin,
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-0000000009aa",
        ...(admittedBy === undefined ? {} : { admittedBy }),
      } as never,
      scopeId: DEVICE as never,
    });
    return routes(request);
  };

  const actors = (aggregateType: string = TODO_AGGREGATE_TYPE) =>
    journal
      .replayAggregateType({ aggregateType, afterSequence: 0, limit: 100 })
      .map((envelope) => ({ eventName: envelope.eventName, actor: envelope.actor }));

  return { store, start, fromWindow, fromDevice, routes, actors, failing };
}

async function list(response: Response | undefined) {
  expect(response?.status).toBe(200);
  return decodeTodoListView(await response?.json());
}

describe("the person's to-do list", () => {
  it("is the same list after the host restarts", async () => {
    const h = host();
    await h.fromWindow("/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_1,
      title: "Fix the auth redirect loop",
      tags: ["bug"],
    });
    await h.fromWindow("/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_2,
      title: "Seed staging data",
    });
    await h.fromWindow("/api/todos/commands", {
      kind: "set-todo-state",
      todoId: TODO_1,
      state: "done",
    });
    await h.fromWindow("/api/todos/commands", { kind: "move-todo", todoId: TODO_2 });
    const before = h.store.view();
    expect(before.todos.map((todo) => todo.title)).toEqual([
      "Fix the auth redirect loop",
      "Seed staging data",
    ]);
    expect(h.start().view()).toEqual(before);
  });

  it("lets a window and a device the person paired read and change it, and records which one did", async () => {
    const h = host();
    await h.fromDevice("host-person", "/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_1,
      title: "From the phone",
    });
    await h.fromWindow("/api/todos/commands", {
      kind: "set-todo-tags",
      todoId: TODO_1,
      tags: ["errand"],
    });
    const fromPhone = await list(await h.fromDevice("host-person", "/api/todos"));
    expect(fromPhone.todos[0]).toMatchObject({ title: "From the phone", tags: ["errand"] });
    expect(String(fromPhone.hostId)).toBe(HOST_ID);
    expect(h.actors()).toEqual([
      { eventName: "todo.created@1", actor: expect.objectContaining({ kind: "remote-device" }) },
      { eventName: "todo.tags-set@1", actor: expect.objectContaining({ kind: "local-user" }) },
    ]);
  });

  it("refuses an unproved device, an unproved pairing and an agent grant, reads included", async () => {
    const h = host();
    await h.fromWindow("/api/todos/commands", { kind: "add-todo", todoId: TODO_1, title: "Mine" });
    const callers = [
      () => h.fromDevice("hub-roster", "/api/todos"),
      () => h.fromDevice(undefined, "/api/todos"),
      () => h.fromDevice(undefined, "/api/todos", undefined, "octant-agent-access"),
      () =>
        h.fromDevice("hub-roster", "/api/todos/commands", {
          kind: "delete-todo",
          todoId: TODO_1,
        }),
      () =>
        h.fromDevice(
          undefined,
          "/api/todos/commands",
          { kind: "delete-todo", todoId: TODO_1 },
          "octant-agent-access",
        ),
    ];
    for (const call of callers) {
      const response = await call();
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({
        kind: "todo-refused",
        reason: "unauthorized",
      });
    }
    expect(h.store.view().todos.map((todo) => todo.title)).toEqual(["Mine"]);
  });

  it("refuses a roster introduction without recording a list choice", async () => {
    const h = host();
    expect((await h.fromDevice("hub-roster", "/api/todos"))?.status).toBe(403);
    expect(h.failing.seen).toBe(0);
  });

  it("returns the normal local view but refuses a phone read when another host keeps the list", async () => {
    const local = host();
    await local.fromWindow("/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_1,
      title: "Local list",
    });
    const localView = await list(await local.fromWindow("/api/todos"));
    expect(localView.todos.map((todo) => todo.title)).toEqual(["Local list"]);

    const other = host();
    other.store.chooseListHost(
      {
        kind: "choose-todo-list-host",
        choice: {
          kind: "other-host",
          hostId: decodeStableHostId("22222222-2222-4222-8222-222222222222"),
          name: "Studio Mac",
        },
      },
      actor,
    );
    const refused = await other.fromDevice("host-person", "/api/todos");
    expect(refused?.status).toBe(409);
    const body = await refused?.json();
    expect(body).toMatchObject({
      kind: "todo-refused",
      reason: "kept-elsewhere",
      message: "Studio Mac keeps the to-do list, so it is changed there.",
    });
    expect(body).not.toHaveProperty("hostId");
    expect(other.failing.seen).toBe(1);
    await other.fromDevice("host-person", "/api/todos");
    expect(other.failing.seen).toBe(1);
  });

  it("keeps the old order everywhere when a renumbering move fails partway", () => {
    const h = host();
    const ids = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000010${String(n)}`);
    for (const todoId of ids) {
      h.store.change(decodeTodoCommand({ kind: "add-todo", todoId, title: todoId }), actor);
    }
    const [first, second, third] = [ids[0], ids[1], ids[2]].map((todoId) => {
      if (todoId === undefined) throw new Error("missing id");
      return todoId;
    });
    // Moving two to-dos back and forth before a third halves one gap until a
    // move has to renumber every to-do.
    let renumbered = false;
    for (let round = 0; round < 80 && !renumbered; round += 1) {
      const before = h.store.view();
      const moving = round % 2 === 0 ? first : second;
      const move = decodeTodoCommand({ kind: "move-todo", todoId: moving, beforeTodoId: third });
      h.failing.seen = 0;
      h.failing.atAppend = 2;
      const result = (() => {
        try {
          return h.store.change(move, actor);
        } catch {
          return undefined;
        }
      })();
      h.failing.atAppend = 0;
      if (result === undefined) {
        renumbered = true;
        expect(h.store.view()).toEqual(before);
        expect(h.start().view()).toEqual(before);
      }
    }
    expect(renumbered).toBe(true);
  });

  it("refuses a request without the window's capability", async () => {
    const h = host();
    const response = await createTodoRouteHandler({
      store: h.store,
      feed: new MachineChangeFeed(),
      windowAuthorityStore: new WindowAuthorityStore(),
      now: () => 0,
    })(new Request("http://127.0.0.1/api/todos"));
    expect(response?.status).toBe(401);
  });

  it("answers a stale edit with the text another device saved", async () => {
    const h = host();
    await h.fromWindow("/api/todos/commands", { kind: "add-todo", todoId: TODO_1, title: "Draft" });
    await h.fromDevice("host-person", "/api/todos/commands", {
      kind: "edit-todo",
      todoId: TODO_1,
      expectedVersion: 1,
      title: "Edited on the phone",
      notes: "",
    });
    const stale = await h.fromWindow("/api/todos/commands", {
      kind: "edit-todo",
      todoId: TODO_1,
      expectedVersion: 1,
      title: "Edited on the laptop",
      notes: "",
    });
    expect(stale?.status).toBe(409);
    expect(await stale?.json()).toMatchObject({ reason: "changed-elsewhere" });
    const current = await list(await h.fromWindow("/api/todos"));
    expect(current.todos[0]?.title).toBe("Edited on the phone");
  });

  it("refuses a malformed change and a change to a to-do it does not hold", async () => {
    const h = host();
    const malformed = await h.fromWindow("/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_1,
      title: "Two\nlines",
    });
    expect(malformed?.status).toBe(400);
    const missing = await h.fromWindow("/api/todos/commands", {
      kind: "set-todo-state",
      todoId: TODO_2,
      state: "done",
    });
    expect(missing?.status).toBe(404);
    expect(h.store.view().todos).toEqual([]);
  });

  it("is forwarded by the private listener and held to the catalogue for every device but the person's", () => {
    const origin = "https://octant.example:8443";
    const policy = createRemoteRoutePolicy({ origin });
    for (const [path, method] of [
      ["/api/todos", "GET"],
      ["/api/todos/commands", "POST"],
    ] as const) {
      const forwarded = new Request(`${origin}${path}`, {
        method,
        headers: {
          host: "octant.example:8443",
          origin,
          "sec-fetch-site": "same-origin",
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
      });
      expect(policy.inspect(forwarded).kind).toBe("allow");
      expect(classifyProductAction(forwarded)).toBeUndefined();
    }
    const elsewhere = new Request(`${origin}/api/todos/export`, {
      headers: { host: "octant.example:8443", origin, "sec-fetch-site": "same-origin" },
    });
    expect(policy.inspect(elsewhere).kind).not.toBe("allow");
  });

  it("keeps the list on another computer only while this one holds no to-do, and remembers the choice", async () => {
    const h = host();
    const other = {
      kind: "other-host",
      hostId: "22222222-2222-4222-8222-222222222222",
      name: "Studio Mac",
    };
    const before = await h.fromWindow("/api/todos/list-host");
    expect(await before?.json()).toMatchObject({
      kind: "todo-list-host",
      thisHostId: HOST_ID,
      choice: { kind: "this-host" },
      ownListEmpty: true,
    });

    const chosen = await h.fromWindow("/api/todos/list-host", {
      kind: "choose-todo-list-host",
      choice: other,
    });
    expect(chosen?.status).toBe(200);
    expect(h.start().listHost().choice).toEqual(other);
    // While another computer keeps the list, a change sent here (a stale
    // window, a phone paired with this computer) is refused, not hidden.
    const strayAdd = await h.fromDevice("host-person", "/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_2,
      title: "Lost here",
    });
    expect(strayAdd?.status).toBe(409);
    expect(await strayAdd?.json()).toMatchObject({ reason: "kept-elsewhere" });
    expect(h.store.listHost().ownListEmpty).toBe(true);

    await h.fromWindow("/api/todos/list-host", {
      kind: "choose-todo-list-host",
      choice: { kind: "this-host" },
    });
    await h.fromWindow("/api/todos/commands", { kind: "add-todo", todoId: TODO_1, title: "Mine" });
    const refused = await h.fromWindow("/api/todos/list-host", {
      kind: "choose-todo-list-host",
      choice: other,
    });
    expect(refused?.status).toBe(409);
    expect(await refused?.json()).toMatchObject({ reason: "list-not-empty" });
    expect(h.store.listHost().choice).toEqual({ kind: "this-host" });
  });

  it("notifies a paired device when the list changes and refuses other devices", async () => {
    const h = host();
    const first = await h.fromDevice("host-person", "/api/todos/changes");
    const cursor = await first?.json();
    expect(cursor).toMatchObject({ changed: true });
    const waiting = h.fromDevice(
      "host-person",
      `/api/todos/changes?afterSequence=${cursor.sequence}&epoch=${cursor.epoch}`,
    );
    await h.fromWindow("/api/todos/commands", { kind: "add-todo", todoId: TODO_1, title: "Live" });
    const updated = await (await waiting)?.json();
    expect(updated).toMatchObject({ changed: true });
    const replay = await h.fromDevice(
      "host-person",
      `/api/todos/changes?afterSequence=${cursor.sequence}&epoch=${cursor.epoch}`,
    );
    expect(await replay?.json()).toMatchObject({ changed: true, sequence: updated.sequence });
    const restarted = await h.fromDevice(
      "host-person",
      "/api/todos/changes?afterSequence=0&epoch=old-process",
    );
    expect(await restarted?.json()).toMatchObject({ changed: true });
    expect((await h.fromDevice("hub-roster", "/api/todos/changes"))?.status).toBe(403);
  });

  it("shares adds, edits and ticks through the remote client's change cursor", async () => {
    const h = host();
    const fetch = Object.assign(
      async (
        input: Parameters<typeof globalThis.fetch>[0],
        init?: Parameters<typeof globalThis.fetch>[1],
      ) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const body =
          typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
        return (
          (await h.fromDevice("host-person", `${url.pathname}${url.search}`, body)) ??
          new Response(null, { status: 404 })
        );
      },
      { preconnect: globalThis.fetch.preconnect },
    );
    const options = { baseUrl: "http://127.0.0.1", fetch, windowCapability: "" };
    const remote = createTodoClient(options);
    const waitForChange = createTodoChangeClient(options);
    const signal = new AbortController().signal;
    let cursor = await waitForChange(undefined, signal);
    let waiting = waitForChange(cursor, signal);
    await h.fromWindow("/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_1,
      title: "Across computers",
    });
    cursor = await waiting;
    expect(cursor.changed).toBe(true);
    const added = (await remote.read()).todos[0];
    expect(added?.title).toBe("Across computers");
    waiting = waitForChange(cursor, signal);
    await remote.change(
      decodeTodoCommand({
        kind: "edit-todo",
        todoId: TODO_1,
        expectedVersion: added?.version,
        title: "Edited elsewhere",
        notes: "",
      }),
    );
    cursor = await waiting;
    expect(cursor.changed).toBe(true);
    expect(h.store.view().todos[0]?.title).toBe("Edited elsewhere");
    waiting = waitForChange(cursor, signal);
    await h.fromWindow("/api/todos/commands", {
      kind: "set-todo-state",
      todoId: TODO_1,
      state: "done",
    });
    expect((await waiting).changed).toBe(true);
    expect((await remote.read()).todos[0]?.state).toBe("done");
  });

  it("never changes an empty list's home on a read or a first addition", async () => {
    const h = host();
    expect(await (await h.fromWindow("/api/todos/list-host"))?.json()).toMatchObject({
      choice: { kind: "this-host" },
    });
    expect((await list(await h.fromDevice("host-person", "/api/todos"))).todos).toEqual([]);
    expect(h.failing.seen).toBe(0);
    await h.fromWindow("/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_1,
      title: "Mine",
    });
    expect(h.start().listHost().choice).toEqual({ kind: "this-host" });
    expect(
      h
        .start()
        .view()
        .todos.map((todo) => todo.title),
    ).toEqual(["Mine"]);
  });

  it("retains a former system choice across repeated replay and refuses a hidden local list", async () => {
    const h = host();
    const previous = {
      kind: "other-host" as const,
      hostId: decodeStableHostId("22222222-2222-4222-8222-222222222222"),
      name: "Former hub",
    };
    h.store.chooseListHost(
      { kind: "choose-todo-list-host", choice: previous },
      Schema.decodeUnknownSync(EventActor)({
        kind: "system",
        actorId: "99999999-9999-4999-8999-999999999999",
      }),
    );
    for (let pass = 0; pass < 2; pass++) {
      h.store.reload();
      expect(h.store.listHost().choice).toEqual(previous);
      expect((await h.fromWindow("/api/todos"))?.status).toBe(409);
      expect(
        (
          await h.fromWindow("/api/todos/commands", {
            kind: "add-todo",
            todoId: TODO_1,
            title: "Hidden",
          })
        )?.status,
      ).toBe(409);
    }
    expect(h.failing.seen).toBe(1);
    await h.fromWindow("/api/todos/list-host", {
      kind: "choose-todo-list-host",
      choice: { kind: "this-host" },
    });
    expect(h.start().listHost().choice).toEqual({ kind: "this-host" });
  });

  it("refuses to name this computer as another, and a device or an agent grant that would move the list", async () => {
    const h = host();
    const self = await h.fromWindow("/api/todos/list-host", {
      kind: "choose-todo-list-host",
      choice: { kind: "other-host", hostId: HOST_ID, name: "This Mac" },
    });
    expect(self?.status).toBe(409);
    for (const admittedBy of ["hub-roster", undefined] as const) {
      const response = await h.fromDevice(admittedBy, "/api/todos/list-host", {
        kind: "choose-todo-list-host",
        choice: { kind: "this-host" },
      });
      expect(response?.status).toBe(403);
    }
    const policy = createRemoteRoutePolicy({ origin: "https://octant.example:8443" });
    const forwarded = new Request("https://octant.example:8443/api/todos/list-host", {
      method: "POST",
      headers: {
        host: "octant.example:8443",
        origin: "https://octant.example:8443",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      },
    });
    expect(policy.inspect(forwarded).kind).not.toBe("allow");
  });

  it("rebuilds clean todo and list-host state when reset and reloaded from the journal", async () => {
    const hub = {
      kind: "other-host" as const,
      hostId: decodeStableHostId("22222222-2222-4222-8222-222222222222"),
      name: "Hub",
    };
    const h = host();
    h.store.chooseListHost({ kind: "choose-todo-list-host", choice: hub }, actor);
    expect(h.store.listHost().choice).toEqual(hub);
    await h.fromWindow("/api/todos/list-host", {
      kind: "choose-todo-list-host",
      choice: { kind: "this-host" },
    });
    await h.fromWindow("/api/todos/commands", {
      kind: "add-todo",
      todoId: TODO_1,
      title: "Persist",
    });
    expect(h.store.view().todos).toHaveLength(1);

    h.store.reset();
    expect(h.store.view().todos).toEqual([]);
    h.store.reload();
    expect(h.store.listHost().choice).toEqual({ kind: "this-host" });
    expect(h.store.view().todos.map((item) => item.title)).toEqual(["Persist"]);
  });
});

describe("the notes and prompts beside the to-dos", () => {
  const COMMANDS = "/api/todos/notes/commands";
  const note = (noteId: string, title: string, text = "") => ({
    kind: "add-saved-note",
    noteId,
    noteKind: "note",
    title,
    text,
  });
  const prompt = (noteId: string, title: string, text: string) => ({
    ...note(noteId, title, text),
    noteKind: "prompt",
  });
  const notes = async (response: Response | undefined) => {
    expect(response?.status).toBe(200);
    return decodeSavedNoteListView(await response?.json());
  };

  it("are the same list after the host restarts, without the deleted ones", async () => {
    const h = host();
    await h.fromWindow(COMMANDS, { ...note(NOTE_1, "Standup", "Ask about Atlas"), tags: ["work"] });
    await h.fromWindow(COMMANDS, prompt(NOTE_2, "Review", "Review this change."));
    await h.fromWindow(COMMANDS, {
      kind: "edit-saved-note",
      noteId: NOTE_1,
      expectedVersion: 1,
      title: "Standup notes",
      text: "Ask about Atlas and Borealis",
    });
    await h.fromWindow(COMMANDS, {
      kind: "set-saved-note-projects",
      noteId: NOTE_1,
      projects: [{ hostId: HOST_ID, projectId: TODO_1, name: "Atlas" }],
    });
    await h.fromWindow(COMMANDS, { kind: "delete-saved-note", noteId: NOTE_2 });

    const before = await notes(await h.fromWindow("/api/todos/notes"));
    expect(before.notes).toEqual([
      expect.objectContaining({
        kind: "note",
        title: "Standup notes",
        text: "Ask about Atlas and Borealis",
        tags: ["work"],
        projects: [expect.objectContaining({ name: "Atlas" })],
        version: 3,
      }),
    ]);
    const restarted = h.start();
    expect(restarted.readNotes()).toEqual(before);
    // A draft of the deleted prompt, sent again after the restart, stays deleted.
    const resent = decodeSavedNoteCommand(prompt(NOTE_2, "Review", "Review this change."));
    expect(restarted.changeNotes(resent, actor)).toMatchObject({ reason: "not-found" });
    expect(restarted.readNotes()).toEqual(before);
    restarted.reset();
    expect(restarted.readNotes()).toMatchObject({ notes: [] });
  });

  it("stay deleted when their first save comes after that, also over a restart", async () => {
    const h = host();
    const gone = await h.fromWindow(COMMANDS, { kind: "delete-saved-note", noteId: NOTE_1 });
    expect((await notes(gone)).notes).toEqual([]);
    const late = decodeSavedNoteCommand(note(NOTE_1, "Late"));
    expect(h.store.changeNotes(late, actor)).toMatchObject({ reason: "not-found" });
    const restarted = h.start();
    expect(restarted.changeNotes(late, actor)).toMatchObject({ reason: "not-found" });
    expect(restarted.readNotes()).toMatchObject({ notes: [] });
  });

  it("are read and changed by a window and a device the person paired, and record which one did", async () => {
    const h = host();
    await h.fromDevice("host-person", COMMANDS, note(NOTE_1, "From the phone"));
    await h.fromWindow(COMMANDS, {
      kind: "set-saved-note-tags",
      noteId: NOTE_1,
      tags: ["errand"],
    });
    const read = await notes(await h.fromDevice("host-person", "/api/todos/notes"));
    expect(read.notes[0]).toMatchObject({ title: "From the phone", tags: ["errand"] });
    expect(String(read.hostId)).toBe(HOST_ID);
    expect(h.actors(SAVED_NOTE_AGGREGATE_TYPE)).toEqual([
      {
        eventName: "saved-note.created@1",
        actor: expect.objectContaining({ kind: "remote-device" }),
      },
      {
        eventName: "saved-note.tags-set@1",
        actor: expect.objectContaining({ kind: "local-user" }),
      },
    ]);
    expect(h.store.view().todos).toEqual([]);
  });

  it("refuse every caller but the person on both routes, the read included", async () => {
    const h = host();
    await h.fromWindow(COMMANDS, note(NOTE_1, "Mine"));
    const remove = { kind: "delete-saved-note", noteId: NOTE_1 };
    const callers = {
      "a peer host": ["hub-roster", undefined],
      "an unproved device": [undefined, undefined],
      "an agent grant": [undefined, "octant-agent-access"],
    } as const;
    for (const [caller, [admittedBy, origin]] of Object.entries(callers)) {
      for (const [path, body] of [
        ["/api/todos/notes", undefined],
        [COMMANDS, remove],
      ] as const) {
        const response = await h.fromDevice(admittedBy, path, body, origin);
        expect(response?.status, `${caller} ${path}`).toBe(403);
        expect(await response?.json()).toEqual({
          kind: "todo-refused",
          reason: "unauthorized",
          message:
            "Your notes and prompts can be seen and changed only by you, from a window on this computer or a device you paired.",
        });
      }
    }
    // A routine or a delegated run holds no window's capability.
    for (const init of [{}, { method: "POST", body: JSON.stringify(remove) }]) {
      const path = "method" in init ? COMMANDS : "/api/todos/notes";
      expect((await h.routes(new Request(`http://127.0.0.1${path}`, init)))?.status).toBe(401);
    }
    expect((await notes(await h.fromWindow("/api/todos/notes"))).notes).toHaveLength(1);
  });

  it("answer a stale edit, a missing note, a prompt without text and a malformed change as to-dos do", async () => {
    const h = host();
    await h.fromWindow(COMMANDS, note(NOTE_1, "Draft"));
    const edit = (title: string) => ({
      kind: "edit-saved-note",
      noteId: NOTE_1,
      expectedVersion: 1,
      title,
      text: "",
    });
    await h.fromDevice("host-person", COMMANDS, edit("Edited on the phone"));
    const refusals = [
      [edit("Edited on the laptop"), 409, "changed-elsewhere"],
      [{ kind: "set-saved-note-tags", noteId: NOTE_2, tags: ["work"] }, 404, "not-found"],
      [prompt(NOTE_2, "Empty", "  "), 409, "malformed"],
      [note(NOTE_2, "Two\nlines"), 400, "malformed"],
    ] as const;
    for (const [command, status, reason] of refusals) {
      const response = await h.fromWindow(COMMANDS, command);
      expect(response?.status).toBe(status);
      expect(await response?.json()).toMatchObject({ kind: "todo-refused", reason });
    }
    const current = await notes(await h.fromWindow("/api/todos/notes"));
    expect(current.notes.map((item) => item.title)).toEqual(["Edited on the phone"]);
  });

  it("use loopback and an allowed origin, and no other method", async () => {
    const h = host();
    const headers = { "x-octant-window-capability": capability };
    const statuses = await Promise.all(
      [
        new Request("http://octant.example/api/todos/notes", { headers }),
        new Request("http://127.0.0.1/api/todos/notes", {
          headers: { ...headers, origin: "https://elsewhere.example" },
        }),
        new Request("http://127.0.0.1/api/todos/notes", { method: "DELETE", headers }),
        new Request(`http://127.0.0.1${COMMANDS}`, { headers }),
      ].map(async (request) => (await h.routes(request))?.status),
    );
    expect(statuses).toEqual([400, 400, 404, 404]);
  });

  it("take a full note whose every character is escaped, and refuse a larger request", async () => {
    const h = host();
    const wide = (length: number) => "\u6f22".repeat(length);
    const full = {
      ...note(NOTE_1, wide(TODO_TITLE_MAX_CHARACTERS), wide(SAVED_NOTE_TEXT_MAX_CHARACTERS)),
      projects: Array.from({ length: TODO_MAX_PROJECTS }, (_, index) => ({
        hostId: HOST_ID,
        projectId: `00000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`,
        name: wide(TODO_PROJECT_NAME_MAX_CHARACTERS),
      })),
      tags: Array.from(
        { length: TODO_MAX_TAGS },
        (_, index) => wide(TODO_TAG_MAX_CHARACTERS - 2) + String(index).padStart(2, "0"),
      ),
    };
    const send = (body: string) =>
      h.routes(
        new Request(`http://127.0.0.1${COMMANDS}`, {
          method: "POST",
          body,
          headers: { "x-octant-window-capability": capability, "content-type": "application/json" },
        }),
      );
    const escaped = JSON.stringify(full).replaceAll("\u6f22", "\\u6f22");
    const saved = await notes(await send(escaped));
    expect(saved.notes[0]?.text).toBe(full.text);
    expect((await send(escaped + " ".repeat(20_000)))?.status).toBe(413);
  });

  it("keep no secret-shaped text", async () => {
    const h = host();
    const key = `AKIA${"Q".repeat(16)}`;
    const saved = await h.fromWindow(COMMANDS, {
      ...prompt(NOTE_1, `Deploy with ${key}`, `Use ${key}`),
      tags: [key],
    });
    expect(JSON.stringify(await notes(saved))).not.toContain(key);
  });

  it("answer a draft sent again, and say when it has other words than the list", async () => {
    const h = host();
    const first = await notes(await h.fromWindow(COMMANDS, note(NOTE_1, "Standup", "Atlas")));
    expect(await notes(await h.fromWindow(COMMANDS, note(NOTE_1, "Standup", "Atlas")))).toEqual(
      first,
    );
    const longer = await h.fromWindow(COMMANDS, note(NOTE_1, "Standup", "Atlas and Borealis"));
    expect(await longer?.json()).toMatchObject({
      kind: "todo-refused",
      reason: "changed-elsewhere",
    });
    expect(await notes(await h.fromWindow("/api/todos/notes"))).toEqual(first);
  });

  it("refuse one more than the list holds", () => {
    const h = host();
    const add = (n: number) =>
      h.store.changeNotes(
        decodeSavedNoteCommand(
          note(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, `Note ${String(n)}`),
        ),
        actor,
      );
    for (let n = 1; n <= SAVED_NOTE_LIST_MAX; n += 1) add(n);
    expect(add(SAVED_NOTE_LIST_MAX + 1)).toMatchObject({
      kind: "todo-refused",
      reason: "list-full",
    });
    // An import joins two lists: a longer one is still read, so it can be cut down.
    const list = decodeSavedNoteListView(h.store.readNotes());
    const joined = { ...list, notes: [...list.notes, ...list.notes.slice(0, 1)] };
    expect(decodeSavedNoteListView(joined).notes).toHaveLength(SAVED_NOTE_LIST_MAX + 1);
  });

  it("change in memory only after the journal took the event", () => {
    const h = host();
    h.failing.atAppend = 1;
    const add = decodeSavedNoteCommand(note(NOTE_1, "Lost"));
    expect(() => h.store.changeNotes(add, actor)).toThrow("disk full");
    expect(h.store.readNotes()).toMatchObject({ notes: [] });
  });

  it("hold the list on this computer, even when it has no to-do", async () => {
    const h = host();
    const choose = () =>
      h.fromWindow("/api/todos/list-host", { kind: "choose-todo-list-host", choice: STUDIO });
    const refusal = async (kept: string) => {
      const response = await choose();
      expect(response?.status).toBe(409);
      expect(await response?.json()).toEqual({
        kind: "todo-refused",
        reason: "list-not-empty",
        message: `This computer already keeps ${kept}, so the list stays here. Delete them first to keep the list on another computer.`,
      });
      expect(h.store.listHost()).toMatchObject({
        ownListEmpty: false,
        choice: { kind: "this-host" },
      });
    };
    await h.fromWindow(COMMANDS, prompt(NOTE_2, "Review", "Review this change."));
    await refusal("prompts");
    await h.fromWindow(COMMANDS, note(NOTE_1, "Standup"));
    await refusal("notes and prompts");
    await h.fromWindow("/api/todos/commands", { kind: "add-todo", todoId: TODO_1, title: "Mine" });
    await refusal("to-dos, notes and prompts");

    await h.fromWindow("/api/todos/commands", { kind: "delete-todo", todoId: TODO_1 });
    await h.fromWindow(COMMANDS, { kind: "delete-saved-note", noteId: NOTE_1 });
    await h.fromWindow(COMMANDS, { kind: "delete-saved-note", noteId: NOTE_2 });
    expect(h.store.listHost().ownListEmpty).toBe(true);
    expect((await choose())?.status).toBe(200);
  });

  it("are read and changed where the list is kept", async () => {
    const h = host();
    h.store.chooseListHost({ kind: "choose-todo-list-host", choice: STUDIO }, actor);
    for (const response of [
      await h.fromWindow("/api/todos/notes"),
      await h.fromDevice("host-person", "/api/todos/notes"),
      await h.fromWindow(COMMANDS, note(NOTE_1, "Lost here")),
    ]) {
      expect(response?.status).toBe(409);
      expect(await response?.json()).toEqual({
        kind: "todo-refused",
        reason: "kept-elsewhere",
        message: "Studio Mac keeps the to-do list, so it is changed there.",
      });
    }
    expect(h.actors(SAVED_NOTE_AGGREGATE_TYPE)).toEqual([]);
  });

  it("reach a paired computer through its client, which hears of each change", async () => {
    const h = host();
    const fetch = Object.assign(
      async (
        input: Parameters<typeof globalThis.fetch>[0],
        init?: Parameters<typeof globalThis.fetch>[1],
      ) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const body =
          typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
        return (
          (await h.fromDevice("host-person", `${url.pathname}${url.search}`, body)) ??
          new Response(null, { status: 404 })
        );
      },
      { preconnect: globalThis.fetch.preconnect },
    );
    const options = { baseUrl: "http://127.0.0.1", fetch, windowCapability: "" };
    const remote = createSavedNoteClient(options);
    const waitForChange = createTodoChangeClient(options);
    const signal = new AbortController().signal;
    const waiting = waitForChange(await waitForChange(undefined, signal), signal);
    await h.fromWindow(COMMANDS, note(NOTE_1, "Across computers"));
    expect((await waiting).changed).toBe(true);
    expect((await remote.read()).notes[0]?.title).toBe("Across computers");
    expect(await remote.change(decodeSavedNoteCommand(prompt(NOTE_2, "Empty", " ")))).toMatchObject(
      { kind: "todo-refused", reason: "malformed" },
    );
  });

  it("are forwarded by the private listener by their exact paths", () => {
    const origin = "https://octant.example:8443";
    const policy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: string) => {
      const request = new Request(`${origin}${path}`, {
        method,
        headers: {
          host: "octant.example:8443",
          origin,
          "sec-fetch-site": "same-origin",
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
      });
      expect(classifyProductAction(request)).toBeUndefined();
      return policy.inspect(request).kind;
    };
    expect(inspect("/api/todos/notes", "GET")).toBe("allow");
    expect(inspect(COMMANDS, "POST")).toBe("allow");
    expect(inspect("/api/todos/notes", "POST")).toBe("reject");
    expect(inspect("/api/todos/notes/export", "GET")).toBe("reject");
  });
});
