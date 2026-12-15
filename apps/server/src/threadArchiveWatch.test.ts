import type { CommittedAppend } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { threadsArchivedBy, threadsFinishedBy } from "./threadArchiveWatch";

const threadId = "5a000000-0000-4000-8000-000000000001";
const otherThreadId = "5a000000-0000-4000-8000-000000000002";

function append(
  ...events: ReadonlyArray<{
    readonly eventName: string;
    readonly payload: unknown;
    readonly aggregateType?: string;
    readonly aggregateId?: string;
  }>
): CommittedAppend {
  return { events } as unknown as CommittedAppend;
}

describe("the threads a committed append archived", () => {
  it.each(["chat", "work", "code"])("names a %s thread whose update archived it", (mode) => {
    expect(
      threadsArchivedBy(
        append({
          eventName: `${mode}.thread-updated@1`,
          payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "archived" } },
        }),
      ),
    ).toEqual([threadId]);
  });

  it("names a thread being deleted and a Chat thread that was deleted", () => {
    expect(
      threadsArchivedBy(
        append(
          {
            eventName: "work.thread-updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "deleting" } },
          },
          {
            eventName: "chat.deleted@1",
            payload: { kind: "deleted", threadId: otherThreadId },
          },
        ),
      ),
    ).toEqual([threadId, otherThreadId]);
  });

  it("names nothing for a thread that stays on the lists, a Code thread waiting after a restart included", () => {
    expect(
      threadsArchivedBy(
        append(
          {
            eventName: "code.thread-updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "active" } },
          },
          {
            eventName: "code.thread-updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "waiting" } },
          },
          {
            eventName: "code.thread-updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "interrupted" } },
          },
          {
            eventName: "project.updated@1",
            payload: { thread: { id: otherThreadId, lifecycle: "archived" } },
          },
        ),
      ),
    ).toEqual([]);
  });
});

describe("the Chat and Work threads a committed append finished", () => {
  it("names a deleted Chat thread and a Work thread marked Done, and no Code thread", () => {
    expect(
      threadsFinishedBy(
        append(
          {
            aggregateType: "chat-thread",
            aggregateId: threadId,
            eventName: "chat.deleted@1",
            payload: { kind: "deleted", threadId },
          },
          {
            aggregateType: "work-thread",
            aggregateId: otherThreadId,
            eventName: "work.thread-completion-confirmed@1",
            payload: { kind: "thread-completion-confirmed", thread: { id: otherThreadId } },
          },
          {
            aggregateType: "code-thread",
            aggregateId: otherThreadId,
            eventName: "code.thread-updated@1",
            payload: {
              kind: "thread-updated",
              thread: { id: otherThreadId, lifecycle: "archived" },
            },
          },
          {
            aggregateType: "work-thread",
            aggregateId: threadId,
            eventName: "work.thread-updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "active" } },
          },
        ),
      ),
    ).toEqual([
      { aggregateType: "chat-thread", aggregateId: threadId },
      { aggregateType: "work-thread", aggregateId: otherThreadId },
    ]);
  });
});
