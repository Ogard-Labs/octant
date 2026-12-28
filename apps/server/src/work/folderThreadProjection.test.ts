import {
  type AggregateVersion,
  type UtcTimestamp,
  decodeThreadWithFolderGrant,
  decodeThreadId,
  decodeProjectId,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  FolderThreadProjection,
  hydrateWorkProjectConversationsFromJournal,
  hydrateFolderThreadProjectionFromJournal,
} from "./folderThreadProjection";

const now = "2026-07-26T20:00:00.000Z" as UtcTimestamp;
const ids = {
  project: decodeProjectId("71000000-0000-4000-8000-000000000001"),
  otherProject: decodeProjectId("71000000-0000-4000-8000-000000000002"),
  thread: decodeThreadId("71000000-0000-4000-8000-000000000003"),
  otherThread: decodeThreadId("71000000-0000-4000-8000-000000000004"),
  provider: "71000000-0000-4000-8000-000000000005",
} as const;

describe("FolderThreadProjection", () => {
  it("applies created and updated events and reads active snapshots by project", () => {
    const projection = new FolderThreadProjection();
    const created = thread();
    const updated = thread({
      title: "Reviewed brief",
      lifecycle: "archived",
      providerHandoff: {
        previousProviderInstanceId: ids.provider as never,
        previousModelId: "model-a" as never,
        nextProviderInstanceId: ids.provider as never,
        nextModelId: "model-b" as never,
        changedAt: now,
      },
      version: 2 as AggregateVersion,
      updatedAt: "2026-07-26T20:05:00.000Z" as UtcTimestamp,
    });

    projection.apply({ kind: "thread-created", thread: created });
    projection.apply({ kind: "thread-updated", thread: updated });
    projection.apply({
      kind: "thread-created",
      thread: thread({
        id: ids.otherThread,
        projectId: ids.otherProject,
        title: "Other project",
        updatedAt: "2026-07-26T20:06:00.000Z" as UtcTimestamp,
      }),
    });

    expect(projection.read(ids.thread)).toEqual(updated);
    expect(Object.isFrozen(projection.read(ids.thread))).toBe(true);
    expect(Object.isFrozen(projection.read(ids.thread)?.providerHandoff)).toBe(true);
    expect(projection.listByProject(ids.project)).toEqual([updated]);
    expect(projection.list()).toEqual([expect.objectContaining({ id: ids.otherThread }), updated]);
  });

  it("hydrates only strict Work thread journal events", () => {
    const projection = new FolderThreadProjection();

    hydrateFolderThreadProjectionFromJournal({
      replay: () => [
        {
          globalSequence: 1,
          aggregateType: "work-thread",
          eventName: "work.thread-created@1",
          eventVersion: 1,
          payload: { kind: "thread-created", thread: thread() },
        },
        {
          globalSequence: 2,
          aggregateType: "chat-thread",
          eventName: "chat.thread-created@1",
          eventVersion: 1,
          payload: {},
        },
        {
          globalSequence: 3,
          aggregateType: "work-thread",
          eventName: "work.thread-updated@1",
          eventVersion: 1,
          payload: {
            kind: "thread-updated",
            thread: thread({
              title: "Hydrated update",
              version: 2 as AggregateVersion,
              updatedAt: now,
            }),
          },
        },
      ],
      projection,
    });

    expect(projection.read(ids.thread)).toEqual(
      thread({
        title: "Hydrated update",
        version: 2 as AggregateVersion,
        updatedAt: now,
      }),
    );
  });

  it("hydrates thread events from a host whose unrelated journal history exceeds the scan cap", () => {
    const projection = new FolderThreadProjection();
    let askedAggregate: string | undefined;
    const status = hydrateFolderThreadProjectionFromJournal({
      replay: (cursor) => {
        askedAggregate = cursor.aggregateType;
        if (cursor.afterSequence > 0) return [];
        return [
          {
            globalSequence: 200_001,
            aggregateType: "work-thread",
            eventName: "work.thread-created@1",
            eventVersion: 1,
            payload: { kind: "thread-created", thread: thread() },
          },
        ];
      },
      projection,
      maxScan: 1,
    });
    expect(askedAggregate).toBe("work-thread");
    expect(status).toBe("ok");
    expect(projection.read(ids.thread)?.title).toBe("Draft brief");
  });

  it("fails closed when the Work thread history itself exceeds the scan cap", () => {
    const projection = new FolderThreadProjection();
    const status = hydrateFolderThreadProjectionFromJournal({
      replay: (cursor) =>
        Array.from({ length: 2 }, (_unused, index) => ({
          globalSequence: cursor.afterSequence + index + 1,
          aggregateType: "work-thread",
          eventName: "work.thread-created@1",
          eventVersion: 1,
          payload: {
            kind: "thread-created",
            thread: thread({
              id: decodeThreadId(
                `71000000-0000-4000-8000-${(index + 10).toString(16).padStart(12, "0")}`,
              ),
            }),
          },
        })),
      projection,
      maxScan: 1,
    });
    expect(status).toBe("snapshot-required");
  });

  it("retains lifecycle facts in application order for workflow reconciliation", () => {
    const projection = new FolderThreadProjection();
    const created = thread();
    const archived = thread({
      lifecycle: "archived",
      version: 2 as AggregateVersion,
      updatedAt: "2026-07-26T20:05:00.000Z" as UtcTimestamp,
    });
    const deleted = thread({
      lifecycle: "deleted",
      version: 3 as AggregateVersion,
      updatedAt: "2026-07-26T20:06:00.000Z" as UtcTimestamp,
    });

    projection.apply({ kind: "thread-created", thread: created });
    projection.apply({ kind: "thread-updated", thread: archived });
    projection.apply({ kind: "thread-updated", thread: deleted });

    expect(projection.listLifecycleFacts()).toEqual([
      {
        projectId: ids.project,
        relatedThreadId: ids.thread,
        label: "Draft brief",
        lifecycle: "active",
      },
      {
        projectId: ids.project,
        relatedThreadId: ids.thread,
        label: "Draft brief",
        lifecycle: "archived",
      },
      {
        projectId: ids.project,
        relatedThreadId: ids.thread,
        label: "Draft brief",
        lifecycle: "deleted",
      },
    ]);
  });

  it("ignores stale or duplicate thread versions without overwriting state or duplicating lifecycle facts", () => {
    const projection = new FolderThreadProjection();
    const created = thread();
    const updated = thread({
      title: "Latest title",
      lifecycle: "archived",
      version: 2 as AggregateVersion,
      updatedAt: "2026-07-26T20:05:00.000Z" as UtcTimestamp,
    });

    projection.apply({ kind: "thread-created", thread: created });
    projection.apply({ kind: "thread-updated", thread: updated });
    projection.apply({ kind: "thread-updated", thread: updated });
    projection.apply({
      kind: "thread-created",
      thread: thread({ title: "Stale title", version: 1 as AggregateVersion }),
    });

    expect(projection.read(ids.thread)).toEqual(updated);
    expect(projection.listLifecycleFacts()).toHaveLength(2);
  });

  it("fails closed and clears partial state when hydrating a malformed Work thread event", () => {
    const projection = new FolderThreadProjection();
    projection.apply({ kind: "thread-created", thread: thread() });

    expect(() =>
      hydrateFolderThreadProjectionFromJournal({
        replay: (cursor) =>
          cursor.afterSequence > 0
            ? []
            : [
                {
                  globalSequence: 1,
                  aggregateType: "work-thread",
                  eventName: "work.thread-created@1",
                  eventVersion: 1,
                  payload: { kind: "thread-created", thread: thread() },
                },
                {
                  globalSequence: 2,
                  aggregateType: "work-thread",
                  eventName: "work.thread-updated@1",
                  eventVersion: 1,
                  payload: { kind: "thread-updated", thread: { broken: true } },
                },
              ],
        projection,
      }),
    ).toThrow();
    expect(projection.read(ids.thread)).toBeUndefined();
    expect(projection.listLifecycleFacts()).toEqual([]);
  });
});

function thread(overrides: Partial<ReturnType<typeof decodeThreadWithFolderGrant>> = {}) {
  return decodeThreadWithFolderGrant({
    id: ids.thread,
    projectId: ids.project,
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

describe("Work thread list refreshes", () => {
  it("counts archived threads but ignores deleted ones for the initial settle rules", () => {
    const projection = new FolderThreadProjection();
    expect(projection.hasThreads()).toBe(false);
    projection.apply({ kind: "thread-created", thread: thread({ lifecycle: "archived" }) });
    expect(projection.hasThreads()).toBe(true);
    projection.apply({
      kind: "thread-updated",
      thread: thread({ lifecycle: "deleted", version: 2 as AggregateVersion }),
    });
    expect(projection.hasThreads()).toBe(false);
  });

  it("reuses the newest-first list until a thread changes and drops forgotten or cleared rows", () => {
    const projection = new FolderThreadProjection();
    projection.apply({ kind: "thread-created", thread: thread({ id: ids.otherThread }) });
    projection.apply({ kind: "thread-created", thread: thread() });
    const first = projection.list();
    expect(first.map((row) => row.id)).toEqual([ids.thread, ids.otherThread]);
    expect(projection.list()).toBe(first);
    projection.apply({
      kind: "thread-updated",
      thread: thread({
        id: ids.otherThread,
        version: 2 as AggregateVersion,
        updatedAt: "2026-07-26T20:01:00.000Z" as UtcTimestamp,
      }),
    });
    expect(projection.list().map((row) => row.id)).toEqual([ids.otherThread, ids.thread]);
    projection.forget(ids.otherThread);
    expect(projection.list()).toEqual([thread()]);
    projection.clearThreads();
    expect(projection.list()).toEqual([]);
  });

  it("reflects a scheduled resume and its cancellation without a new thread version", () => {
    const projection = new FolderThreadProjection();
    projection.apply({ kind: "thread-created", thread: thread() });
    const resetsAt = "2026-07-27T00:00:00.000Z";
    const resume = {
      threadId: ids.thread,
      turnId: "turn-1",
      providerInstanceId: ids.provider,
      usageLimit: { kind: "exhausted", resetsAt },
      resetsAt,
      scheduledAt: now,
    };
    expect(projection.list()[0]?.usageResume).toBeUndefined();
    projection.applyUsageResume({ eventName: "usage-resume.scheduled@1", payload: { resume } });
    expect(projection.list()[0]?.usageResume?.status).toBe("scheduled");
    projection.applyUsageResume({ eventName: "usage-resume.cancelled@1", payload: { resume } });
    expect(projection.list()[0]?.usageResume).toBeUndefined();
  });

  it("hydrates lasting Work Project conversation bindings from the journal", () => {
    const projection = new FolderThreadProjection();
    const status = hydrateWorkProjectConversationsFromJournal({
      replay: ({ afterSequence }) =>
        afterSequence === 0
          ? [
              {
                globalSequence: 1,
                aggregateType: "work-project-conversation",
                eventName: "work.project-conversation-bound@1",
                eventVersion: 1,
                payload: {
                  projectId: ids.project,
                  threadId: ids.thread,
                  boundAt: now,
                },
              },
            ]
          : [],
      projection,
    });
    expect(status).toBe("ok");
    expect(projection.projectConversationId(ids.project)).toBe(ids.thread);
    expect(projection.projectConversationId(ids.otherProject)).toBeUndefined();
  });
});
