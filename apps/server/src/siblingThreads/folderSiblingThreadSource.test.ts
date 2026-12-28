import {
  decodeSiblingThreadId,
  decodeThreadId,
  type WindowId,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import type { WorkBoardRuntimeActivity } from "../folder/folderBoardService";
import {
  folderSiblingThreadSource,
  type FolderSiblingThreadEvidence,
} from "./folderSiblingThreadSource";

const created = "2026-11-01T06:00:00.000Z";
const projectA = "a2000000-0000-4000-8000-000000000001";
const projectB = "b2000000-0000-4000-8000-000000000001";
const windowId = "a2000000-0000-4000-8000-0000000000ff" as WindowId;

function folderThread(
  id: string,
  overrides: Partial<Record<keyof ThreadWithFolderGrant, unknown>> = {},
) {
  return {
    id: decodeThreadId(id),
    projectId: projectA,
    title: `Thread ${id.slice(-1)}`,
    lifecycle: "active",
    createdAt: created,
    ...overrides,
  } as never as ThreadWithFolderGrant;
}

const idle: WorkBoardRuntimeActivity = {
  executing: false,
  awaitingInput: false,
  interrupted: false,
};

function evidenceFor(
  threads: ReadonlyArray<ThreadWithFolderGrant>,
  activity: Readonly<Record<string, Partial<WorkBoardRuntimeActivity>>> = {},
  turns: Readonly<Record<string, ReadonlyArray<string>>> = {},
): FolderSiblingThreadEvidence {
  return {
    threads: () => threads,
    thread: (threadId) => threads.find((thread) => String(thread.id) === String(threadId)),
    activity: (threadId) => ({ ...idle, ...activity[String(threadId)] }),
    turnUpdates: (threadId) => (turns[String(threadId)] ?? []).map((updatedAt) => ({ updatedAt })),
    mentions: { readTranscript: vi.fn(async () => []) },
  };
}

describe("Work sibling-thread source", () => {
  it("files a folder thread's state by the activity the Work board reads", () => {
    const running = folderThread("a2000000-0000-4000-8000-000000000011");
    const asking = folderThread("a2000000-0000-4000-8000-000000000012");
    const interrupted = folderThread("a2000000-0000-4000-8000-000000000013");
    const decided = folderThread("a2000000-0000-4000-8000-000000000014");
    const fresh = folderThread("a2000000-0000-4000-8000-000000000015");
    const source = folderSiblingThreadSource(
      evidenceFor(
        [running, asking, interrupted, decided, fresh],
        {
          [String(running.id)]: { executing: true },
          [String(asking.id)]: { awaitingInput: true },
          [String(interrupted.id)]: { interrupted: true },
          [String(decided.id)]: { decisionPending: true },
        },
        { [String(running.id)]: ["2026-11-01T07:00:00.000Z", "2026-11-01T08:00:00.000Z"] },
      ),
      windowId,
    );
    const at = (thread: ThreadWithFolderGrant) =>
      source.thread(decodeSiblingThreadId(String(thread.id)));

    expect(at(running)).toMatchObject({
      mode: "work",
      state: "working",
      stateChangedAt: "2026-11-01T08:00:00.000Z",
    });
    expect(at(asking)?.state).toBe("waiting-for-person");
    expect(at(interrupted)?.state).toBe("waiting-for-person");
    expect(at(decided)?.state).toBe("waiting-for-person");
    expect(at(fresh)).toMatchObject({ state: "idle", stateChangedAt: created });
  });

  it("lists the asked Project's folder threads and marks Done, archived, and deleting ones closed", () => {
    const open = folderThread("a2000000-0000-4000-8000-000000000021");
    const done = folderThread("a2000000-0000-4000-8000-000000000022", {
      completionConfirmed: true,
    });
    const completed = folderThread("a2000000-0000-4000-8000-000000000023", {
      completedAt: created,
    });
    const archived = folderThread("a2000000-0000-4000-8000-000000000024", {
      lifecycle: "archived",
    });
    const deleting = folderThread("a2000000-0000-4000-8000-000000000025", {
      lifecycle: "deleting",
    });
    const elsewhere = folderThread("a2000000-0000-4000-8000-000000000026", { projectId: projectB });
    const source = folderSiblingThreadSource(
      evidenceFor([open, done, completed, archived, deleting, elsewhere]),
      windowId,
    );

    expect(
      source
        .projectThreads(projectA as never)
        .map((entry) => [String(entry.threadId), entry.closed]),
    ).toEqual([
      [String(open.id), false],
      [String(done.id), true],
      [String(completed.id), true],
      [String(archived.id), true],
      [String(deleting.id), true],
    ]);
  });

  it("reads a transcript through the Work mention read for the turn's window", async () => {
    const target = folderThread("a2000000-0000-4000-8000-000000000031");
    const evidence = evidenceFor([target]);
    const source = folderSiblingThreadSource(evidence, windowId);
    const observeAnswerProvider = vi.fn();

    await source.readTranscript(decodeSiblingThreadId(String(target.id)), {
      observeAnswerProvider,
    });

    expect(evidence.mentions.readTranscript).toHaveBeenCalledExactlyOnceWith(
      windowId,
      String(target.id),
      { observeAnswerProvider },
    );
  });
});
