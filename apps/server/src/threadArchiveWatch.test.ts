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
          eventName: "thread.updated@1",
          payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "archived" } },
        }),
      ),
    ).toEqual([threadId]);
  });

  it("names a thread being deleted and a text thread that was deleted", () => {
    expect(
      threadsArchivedBy(
        append(
          {
            eventName: "thread.updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "deleting" } },
          },
          {
            eventName: "thread.text.deleted@1",
            payload: { kind: "deleted", threadId: otherThreadId },
          },
        ),
      ),
    ).toEqual([threadId, otherThreadId]);
  });

  it("names nothing for a thread that stays on the lists, a checkout thread waiting after a restart included", () => {
    expect(
      threadsArchivedBy(
        append(
          {
            eventName: "thread.updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "active" } },
          },
          {
            eventName: "thread.updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "waiting" } },
          },
          {
            eventName: "thread.updated@1",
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

describe("the text and folder threads a committed append finished", () => {
  it("names a deleted text thread and a folder thread marked Done, and no checkout thread", () => {
    expect(
      threadsFinishedBy(
        append(
          {
            aggregateType: "thread.text",
            aggregateId: threadId,
            eventName: "thread.text.deleted@1",
            payload: { kind: "deleted", threadId },
          },
          {
            aggregateType: "thread.folder",
            aggregateId: otherThreadId,
            eventName: "thread.completion-confirmed@1",
            payload: { kind: "thread-completion-confirmed", thread: { id: otherThreadId } },
          },
          {
            aggregateType: "thread.checkout",
            aggregateId: otherThreadId,
            eventName: "thread.updated@1",
            payload: {
              kind: "thread-updated",
              thread: { id: otherThreadId, lifecycle: "archived" },
            },
          },
          {
            aggregateType: "thread.folder",
            aggregateId: threadId,
            eventName: "thread.updated@1",
            payload: { kind: "thread-updated", thread: { id: threadId, lifecycle: "active" } },
          },
        ),
      ),
    ).toEqual([
      { aggregateType: "thread.text", aggregateId: threadId },
      { aggregateType: "thread.folder", aggregateId: otherThreadId },
    ]);
  });
});
