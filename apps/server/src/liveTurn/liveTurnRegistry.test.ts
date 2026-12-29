import type { ProviderRuntimeEvent } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveTurnRegistry, type LiveTurnConnection } from "./liveTurnRegistry";

function event(kind: ProviderRuntimeEvent["kind"], fields: object = {}): ProviderRuntimeEvent {
  return {
    kind,
    instanceId: "provider-a",
    sessionId: "session-a",
    sequence: 1,
    correlationId: "correlation-a",
    occurredAt: "2026-10-06T12:00:00.000Z",
    ...fields,
  } as unknown as ProviderRuntimeEvent;
}

const START = "2026-10-06T12:00:00.000Z";

describe("a thread's live turn", () => {
  it("keeps optional questions after completion without marking a wait, and drops stale asks", () => {
    const registry = new LiveTurnRegistry();
    const tracker = registry.tracker("t1", "code-navigation");
    tracker.begin(START);
    const offer = event("user-input-offer", { questions: [{ prompt: "When?", options: [] }] });
    tracker.observe(offer);
    const first = registry.question("t1", "code", "provider-a");
    expect(first?.questions[0]?.prompt).toBe("When?");
    expect(registry.question("t1", "code", "provider-b")).toBeUndefined();
    expect(registry.question("t1", "work", "provider-a")).toBeUndefined();
    expect(registry.read("t1")?.liveStep).toBeUndefined();
    tracker.observe(event("completed"));
    tracker.end("completed");
    expect(registry.question("t1", "code", "provider-a")).toBe(first);
    const newer = registry.tracker("t1", "code-navigation");
    newer.begin(START);
    tracker.observe(offer);
    expect(registry.question("t1", "code", "provider-a")).toBeUndefined();
    newer.observe(offer);
    newer.observe(event("interrupted"));
    newer.end();
    expect(registry.question("t1", "code", "provider-a")).toBeUndefined();
  });

  it("withdraws optional questions when the host ends a turn before a provider terminal event", () => {
    const registry = new LiveTurnRegistry();
    const tracker = registry.tracker("t1", "code-navigation");
    const offer = event("user-input-offer", { questions: [{ prompt: "When?", options: [] }] });
    tracker.begin(START);
    tracker.observe(offer);
    expect(registry.question("t1", "code", "provider-a")).toBeDefined();
    tracker.end("stopped");
    expect(registry.question("t1", "code", "provider-a")).toBeUndefined();
    const next = registry.tracker("t1", "code-navigation");
    next.begin(START);
    next.observe(offer);
    tracker.end("stopped");
    expect(registry.question("t1", "code", "provider-a")).toBeDefined();
  });

  it("has no facts before a turn starts", () => {
    expect(new LiveTurnRegistry().read("t1")).toBeUndefined();
  });

  it("holds the running turn's connection only until that turn ends", () => {
    const registry = new LiveTurnRegistry();
    const first = registry.tracker("t1", "code-navigation");
    const held = { sessionId: "session-a" } as unknown as LiveTurnConnection;
    first.connect(held);
    // A tracker that has not begun owns no turn to attach a connection to.
    expect(registry.connection("t1")).toBeUndefined();
    first.begin(START);
    first.connect(held);
    expect(registry.connection("t1")).toBe(held);
    const second = registry.tracker("t1", "code-navigation");
    second.begin(START);
    // The turn that replaced it starts without one, and a late end from the
    // older turn cannot drop the newer one's.
    expect(registry.connection("t1")).toBeUndefined();
    const next = { sessionId: "session-b" } as unknown as LiveTurnConnection;
    second.connect(next);
    first.end();
    expect(registry.connection("t1")).toBe(next);
    second.end();
    expect(registry.connection("t1")).toBeUndefined();
  });

  it("offers a person's note only once the runtime is answering the turn's prompt", () => {
    const registry = new LiveTurnRegistry();
    const tracker = registry.tracker("t1", "code-navigation");
    const held = { sessionId: "session-a" } as unknown as LiveTurnConnection;
    tracker.begin(START);
    // Connected while the session opens: the prompt is not sent yet.
    tracker.connect(held);
    expect(registry.answeringConnection("t1")).toBeUndefined();
    tracker.observe(event("text-delta", { text: "Looking" }));
    expect(registry.answeringConnection("t1")).toBe(held);
    tracker.end();
    expect(registry.answeringConnection("t1")).toBeUndefined();
  });

  it("offers a person's note once the prompt is sent, though the runtime has said nothing yet", () => {
    const registry = new LiveTurnRegistry();
    const tracker = registry.tracker("t1", "work-navigation");
    const held = { sessionId: "session-a" } as unknown as LiveTurnConnection;
    tracker.begin(START);
    // A prompt sent before any connection is no prompt this turn's runtime holds.
    tracker.promptSent();
    tracker.connect(held);
    expect(registry.answeringConnection("t1")).toBeUndefined();
    // The Octant Harness waits on its first model request silently, and
    // queues a note for the end of that request.
    tracker.promptSent();
    expect(registry.answeringConnection("t1")).toBe(held);
  });

  it("carries the start time from the moment the turn begins", () => {
    const registry = new LiveTurnRegistry();
    registry.tracker("t1", "code-navigation").begin(START);
    expect(registry.read("t1")).toEqual({ turnStartedAt: START });
  });

  it("counts successful steps until the provider reports a plan and follows its replacements", () => {
    const registry = new LiveTurnRegistry();
    const tracker = registry.tracker("t1", "work-navigation");
    tracker.begin(START);
    tracker.observe(event("tool-success", { toolCallId: "c1", summary: "private" }));
    tracker.observe(event("tool-failure", { toolCallId: "c2", summary: "private" }));
    expect(registry.read("t1")?.turnProgress).toEqual({ completed: 1 });
    const task = (taskId: string, status: string) =>
      tracker.observe(event("task-progress", { taskId, status, summary: "private" }));
    task("first", "in-progress");
    task("second", "pending");
    task("first", "completed");
    task("third", "failed");
    expect(registry.read("t1")).toEqual({
      turnStartedAt: START,
      turnProgress: { completed: 1, total: 3 },
    });
    tracker.observe(event("task-list", { taskIds: ["second", "third"] }));
    expect(registry.read("t1")?.turnProgress).toEqual({ completed: 0, total: 2 });
    tracker.end();
    tracker.begin(START);
    expect(registry.read("t1")).toEqual({ turnStartedAt: START });
  });

  it("counts what the person wrote since the turn began, and nothing between turns", () => {
    const registry = new LiveTurnRegistry();
    const tracker = registry.tracker("t1", "code-navigation");
    // The message that starts a turn is written before the turn begins.
    registry.personWrote("t1");
    expect(registry.personMessages("t1")).toBe(0);
    tracker.begin(START);
    expect(registry.personMessages("t1")).toBe(0);
    registry.personWrote("t1");
    registry.personWrote("t1");
    registry.personWrote("t2");
    expect(registry.personMessages("t1")).toBe(2);
    tracker.end();
    expect(registry.personMessages("t1")).toBe(0);
    tracker.begin(START);
    expect(registry.personMessages("t1")).toBe(0);
  });

  it("updates its step on tool activity and on an approval wait", () => {
    const registry = new LiveTurnRegistry();
    const tracker = registry.tracker("t1", "code-navigation");
    tracker.begin(START);
    tracker.observe(
      event("tool-start", { toolCallId: "c1", toolName: "Command", argument: "bun run test" }),
    );
    expect(registry.read("t1")?.liveStep).toEqual({
      kind: "tool",
      tool: "Command",
      argument: "bun run test",
    });
    tracker.observe(event("approval-request", { requestId: "r1", action: "Command" }));
    expect(registry.read("t1")?.liveStep).toEqual({ kind: "waiting", reason: "approval" });
    tracker.observe(event("tool-success", { toolCallId: "c1", summary: "ok" }));
    expect(registry.read("t1")?.liveStep).toMatchObject({ kind: "tool", tool: "Command" });
  });

  it("clears everything when the turn ends", () => {
    const registry = new LiveTurnRegistry();
    const tracker = registry.tracker("t1", "code-navigation");
    tracker.begin(START);
    tracker.observe(event("tool-start", { toolCallId: "c1", toolName: "Command" }));
    tracker.end();
    expect(registry.read("t1")).toBeUndefined();
  });

  it("keeps a newer turn when an older turn ends late", () => {
    const registry = new LiveTurnRegistry();
    const older = registry.tracker("t1", "code-navigation");
    older.begin(START);
    const newer = registry.tracker("t1", "code-navigation");
    newer.begin("2026-10-06T12:05:00.000Z");
    older.observe(event("tool-start", { toolCallId: "c1", toolName: "Stale" }));
    older.end();
    expect(registry.read("t1")).toEqual({ turnStartedAt: "2026-10-06T12:05:00.000Z" });
  });

  it("keeps threads apart", () => {
    const registry = new LiveTurnRegistry();
    registry.tracker("t1", "code-navigation").begin(START);
    expect(registry.read("t2")).toBeUndefined();
  });
});

describe("telling the navigation read that a live step moved", () => {
  afterEach(() => vi.useRealTimers());

  it("sends one merged notice for a burst of tool changes, and says which topic", () => {
    vi.useFakeTimers();
    const notices: string[] = [];
    const registry = new LiveTurnRegistry({ onChanged: (topic) => notices.push(topic) });
    const tracker = registry.tracker("t1", "work-navigation");
    tracker.begin(START);
    for (const name of ["a", "b", "c"]) {
      tracker.observe(event("tool-start", { toolCallId: name, toolName: name }));
    }
    expect(notices).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(notices).toEqual(["work-navigation"]);
  });

  it("stays quiet for text and notifies both list and live status when a step completes", () => {
    vi.useFakeTimers();
    const notices: string[] = [];
    const registry = new LiveTurnRegistry({ onChanged: (topic) => notices.push(topic) });
    const tracker = registry.tracker("t1", "code-navigation");
    tracker.begin(START);
    tracker.observe(event("tool-start", { toolCallId: "c1", toolName: "Command" }));
    vi.advanceTimersByTime(300);
    notices.length = 0;
    const refresh = vi.fn();
    registry.subscribeProgress(refresh);
    tracker.observe(event("text-delta", { text: "hello" }));
    vi.advanceTimersByTime(300);
    expect(notices).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
    tracker.observe(event("tool-success", { toolCallId: "c1", summary: "ok" }));
    vi.advanceTimersByTime(300);
    expect(notices).toEqual(["code-navigation"]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("sends a notice when the turn ends so the row stops showing a step", () => {
    vi.useFakeTimers();
    const notices: string[] = [];
    const registry = new LiveTurnRegistry({ onChanged: (topic) => notices.push(topic) });
    const tracker = registry.tracker("t1", "chat-navigation");
    tracker.begin(START);
    vi.advanceTimersByTime(300);
    notices.length = 0;
    tracker.end();
    vi.advanceTimersByTime(300);
    expect(notices).toEqual(["chat-navigation"]);
  });
});
