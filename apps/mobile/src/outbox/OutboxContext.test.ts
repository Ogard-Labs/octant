// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OutboxProvider, sendWaitingMessage, useOutbox, type OutboxApi } from "./OutboxContext";
import type { WaitingMessage } from "./outbox";
import { OutboxStore } from "./outboxStore";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "60000000-0000-4000-8000-000000000001";
const id = "60000000-0000-4000-8000-000000000005";
const held = vi.hoisted(() => ({
  session: undefined as unknown,
  kept: null as string | null,
  knownToolsOff: false,
  rows: [] as Array<{ hostId: string; mode: "chat"; threadId: string; toolsOff: true }>,
}));
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => held.session }));
vi.mock("../inbox/MobileThreadsContext", () => ({
  useMobileThreads: () => ({
    refresh: async () => undefined,
    rows: held.rows,
    knownToolsOff: (host: string, id: string) =>
      held.knownToolsOff && host === "studio" && id === threadId,
  }),
}));

type Answer = (body: Record<string, unknown>) => unknown;
let sent: Array<Record<string, unknown>>;
let answer: Answer;
let outbox: OutboxApi;
let store: OutboxStore;
let root: Root;

const pairing = { hostKeyFingerprint: "studio-key", keyId: "phone-1" };
const snapshot = { scope: { mode: "code", threadId }, version: 1, paused: false, items: [] };
const transport = {
  hostId: "studio",
  authenticatedFetch: async ({ path, body }: { path: string; body?: string }) => {
    if (path !== "/api/thread-message-queue/commands")
      return Response.json({ status: "ready", snapshot });
    const command = JSON.parse(String(body)) as Record<string, unknown>;
    sent.push(command);
    return Response.json(answer(command));
  },
};
const applied: Answer = (command) => ({
  status: "applied",
  requestId: command.requestId,
  snapshot: { ...snapshot, version: 2 },
});
const message = (fields: Partial<WaitingMessage> = {}): WaitingMessage => ({
  id,
  hostId: "studio",
  mode: "code",
  threadId,
  text: "And the docs",
  pairing,
  writtenAt: new Date().toISOString(),
  ...fields,
});

function Reader() {
  outbox = useOutbox();
  return null;
}
async function render(health: string, fields: object = {}): Promise<void> {
  held.session = {
    environment: { kind: "live" },
    hosts: [{ hostId: "studio", ...pairing }],
    hostsLoaded: true,
    hostsError: undefined,
    health: [{ hostId: "studio", kind: health }],
    transports: [transport],
    ...fields,
  };
  await act(async () =>
    root.render(createElement(OutboxProvider, { store, children: createElement(Reader) })),
  );
  await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)));
}
const waiting = () => outbox.waitingFor(message()).map((entry) => entry.id);

beforeEach(() => {
  sent = [];
  answer = applied;
  held.kept = null;
  held.knownToolsOff = false;
  held.rows = [];
  store = new OutboxStore({
    load: async () => held.kept,
    keep: async (text) => {
      held.kept = text ?? null;
    },
    send: sendWaitingMessage,
    reasons: { tooOld: "old", otherComputer: "other", pairedAgain: "again" },
    now: () => new Date(),
  });
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

describe("a message written while its computer is out of reach", () => {
  it("holds a message on reconnect when only the saved page identified Tools off", async () => {
    const previous = message({ mode: "chat" });
    held.kept = JSON.stringify({ messages: [previous] });
    await render("unavailable");
    held.knownToolsOff = true;
    await render("ready");
    expect(outbox.messages).toEqual([previous]);
    expect(outbox.keep({ ...previous, id: "another" })).toContain("Tools off");
    expect(sent).toEqual([]);
  });

  it("neither adds nor replays a message for a known Tools off Chat", async () => {
    held.rows = [{ hostId: "studio", mode: "chat", threadId, toolsOff: true }];
    const previous = message({ mode: "chat" });
    held.kept = JSON.stringify({ messages: [previous] });
    await render("ready");
    expect(outbox.keep({ ...previous, id: "new" })).toContain("Tools off");
    expect(outbox.messages).toEqual([previous]);
    expect(sent).toEqual([]);
  });

  it("keeps the phone queue visible across computers without mixing a replacement computer into a thread", async () => {
    held.kept = JSON.stringify({
      messages: [message({ attempted: true }), message({ id: "other", hostId: "laptop" })],
    });
    const hosts = [
      { hostId: "studio", ...pairing },
      { hostId: "laptop", ...pairing },
    ];
    await render("unavailable", { hosts });
    expect(outbox.messages.map((entry) => entry.id)).toEqual([id, "other"]);
    expect(waiting()).toEqual([id]);
    const first = outbox.messages[0];
    if (!first) throw new Error("No message to check.");
    await act(async () => outbox.tryAgain(first));
    expect(outbox.messages[0]).toBe(first);
    await render("unavailable", {
      hosts: [{ hostId: "studio", ...pairing, hostKeyFingerprint: "another" }],
    });
    expect(waiting()).toEqual([]);
    expect(outbox.messages).toEqual([first]);
    expect(sent).toEqual([]);
  });

  it("waits, and is sent once when the computer is ready", async () => {
    await render("unavailable");
    act(() => void outbox.keep(message()));
    await render("unavailable");
    expect(sent).toEqual([]);
    expect(waiting()).toEqual([id]);
    expect(held.kept).toContain("And the docs");
    await render("ready");
    await render("ready");
    expect(sent.map((command) => command.messageId)).toEqual([id]);
    expect(waiting()).toEqual([]);
    expect(held.kept).toBeNull();
  });

  it("says the person typed it when it leaves, as its first attempt said", async () => {
    await render("unavailable");
    act(() => void outbox.keep({ ...message(), attempted: true, typedByPerson: true }));
    await render("ready");
    await render("ready");
    expect(sent.map((command) => command.payload)).toEqual([
      expect.objectContaining({ prompt: "And the docs", typedByPerson: true }),
    ]);
  });

  it("is sent after the app was closed and opened again", async () => {
    held.kept = JSON.stringify({ messages: [message()] });
    await render("ready");
    expect(sent.map((command) => command.messageId)).toEqual([id]);
  });

  it("is marked as on its way, and kept so, before it leaves", async () => {
    let keptThen: string | null = null;
    answer = (command) => {
      keptThen = held.kept;
      return applied(command);
    };
    held.kept = JSON.stringify({ messages: [message()] });
    await render("ready");
    expect(JSON.parse(String(keptThen))).toMatchObject({ messages: [{ id, attempted: true }] });
  });

  it("waits for the next turn, since the person never saw the one running when it arrives", async () => {
    await render("unavailable");
    act(() => void outbox.keep(message()));
    await render("ready");
    expect(sent).toMatchObject([{ kind: "enqueue", messageId: id, timing: "next-turn" }]);
  });

  it("is not sent once the person deleted it", async () => {
    await render("unavailable");
    act(() => void outbox.keep(message()));
    act(() => outbox.remove(id));
    await render("ready");
    expect(sent).toEqual([]);
  });

  it("comes back with the reason when the computer refuses it", async () => {
    answer = (command) => ({
      status: "refused",
      requestId: command.requestId,
      reason: "queue-full",
    });
    await render("unavailable");
    act(() => void outbox.keep(message()));
    await render("ready");
    expect(outbox.waitingFor(message())[0]?.refused).toBe("The queue is full.");
    await render("ready");
    expect(sent).toHaveLength(1);
  });

  it("is not sent by a session the computer rejected, nor by the demo", async () => {
    held.kept = JSON.stringify({ messages: [message()] });
    for (const [health, fields] of [
      ["unauthorized", {}],
      ["incompatible", {}],
      ["stale", {}],
      ["ready", { environment: { kind: "mock" } }],
    ] as const)
      await render(health, fields);
    expect(sent).toEqual([]);
  });

  it("is dropped with its computer, but not when the computers could not be read", async () => {
    held.kept = JSON.stringify({ messages: [message()] });
    await render("unavailable", { hosts: [], hostsError: "locked" });
    expect(held.kept).toContain(id);
    await render("unavailable", { hosts: [], hostsError: undefined });
    expect(held.kept).toBeNull();
  });
});
