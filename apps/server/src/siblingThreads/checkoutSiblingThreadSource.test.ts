import {
  decodeThreadWithCheckout,
  decodeProjectId,
  decodeSiblingThreadId,
  type CheckoutRuntimeWork,
  type ThreadWithCheckout,
  type ThreadId,
  type WindowId,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import type { ProjectedCheckoutRuntimeWork } from "../persistence/checkoutThreadProjection";
import {
  checkoutSiblingThreadSource,
  checkoutSiblingThreadState,
  type CheckoutSiblingThreadEvidence,
} from "./checkoutSiblingThreadSource";

const created = "2026-10-14T06:00:00.000Z";
const projectA = decodeProjectId("a1000000-0000-4000-8000-000000000001");
const projectB = decodeProjectId("b1000000-0000-4000-8000-000000000001");
const windowId = "a1000000-0000-4000-8000-0000000000ff" as WindowId;

function checkoutThread(id: string, overrides: Record<string, unknown> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id,
    projectId: projectA,
    bindingRevisionId: "a1000000-0000-4000-8000-000000000002",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "a1000000-0000-4000-8000-000000000003",
    title: `Thread ${id.slice(-1)}`,
    lifecycle: "active",
    providerInstanceId: "a1000000-0000-4000-8000-000000000004",
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/siblings",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: created,
    },
    version: 1,
    createdAt: created,
    updatedAt: "2026-10-14T06:30:00.000Z",
    ...overrides,
  });
}

let workCounter = 0;
function work(
  threadId: ThreadId,
  kind: CheckoutRuntimeWork["kind"],
  state: CheckoutRuntimeWork["state"],
  updatedAt: string,
  firstSequence: number,
): ProjectedCheckoutRuntimeWork {
  workCounter += 1;
  return {
    work: {
      id: `a1000000-0000-4000-8000-${String(900 + workCounter).padStart(12, "0")}`,
      threadId,
      kind,
      state,
      updatedAt,
    } as CheckoutRuntimeWork,
    firstSequence,
  };
}

function evidenceFor(input: {
  readonly threads: ReadonlyArray<ThreadWithCheckout>;
  readonly works?: Readonly<Record<string, ReadonlyArray<ProjectedCheckoutRuntimeWork>>>;
  readonly parked?: ReadonlyArray<string>;
  readonly decisions?: ReadonlyArray<string>;
}): CheckoutSiblingThreadEvidence & {
  readonly readTranscript: ReturnType<typeof vi.fn>;
} {
  const readTranscript = vi.fn(async () => [
    { role: "user" as const, text: "Ship it.", occurredAt: created as never },
  ]);
  return {
    threads: () => input.threads,
    thread: (threadId) => input.threads.find((thread) => thread.id === threadId),
    runtimeWorks: (threadId) => input.works?.[String(threadId)] ?? [],
    turnAwaitsPerson: (threadId) => input.parked?.includes(String(threadId)) === true,
    decisionPending: (thread) => input.decisions?.includes(String(thread.id)) === true,
    mentions: { readTranscript },
    readTranscript,
  };
}

describe("Code sibling-thread state", () => {
  it("reports running work as working and work owed by the person as waiting for the person", () => {
    const running = checkoutThread("a1000000-0000-4000-8000-000000000011");
    const parked = checkoutThread("a1000000-0000-4000-8000-000000000012");
    const unconfirmed = checkoutThread("a1000000-0000-4000-8000-000000000013");
    const interrupted = checkoutThread("a1000000-0000-4000-8000-000000000014");
    const asked = checkoutThread("a1000000-0000-4000-8000-000000000015");
    const pushWaiting = checkoutThread("a1000000-0000-4000-8000-000000000016");
    const evidence = evidenceFor({
      threads: [running, parked, unconfirmed, interrupted, asked, pushWaiting],
      works: {
        [String(running.id)]: [
          work(running.id, "provider-turn", "running", "2026-10-14T07:00:00.000Z", 1),
        ],
        [String(parked.id)]: [
          work(parked.id, "provider-turn", "running", "2026-10-14T07:01:00.000Z", 2),
        ],
        [String(unconfirmed.id)]: [
          work(unconfirmed.id, "provider-turn", "completed", "2026-10-14T07:02:00.000Z", 3),
          work(unconfirmed.id, "git", "ambiguous", "2026-10-14T07:03:00.000Z", 4),
        ],
        [String(interrupted.id)]: [
          work(interrupted.id, "provider-turn", "interrupted", "2026-10-14T07:04:00.000Z", 5),
        ],
        [String(asked.id)]: [
          work(asked.id, "provider-turn", "completed", "2026-10-14T07:05:00.000Z", 6),
        ],
        [String(pushWaiting.id)]: [
          work(pushWaiting.id, "provider-turn", "completed", "2026-10-14T07:06:00.000Z", 7),
          work(pushWaiting.id, "git", "waiting", "2026-10-14T07:07:00.000Z", 8),
        ],
      },
      parked: [String(parked.id)],
      decisions: [String(asked.id)],
    });

    expect(checkoutSiblingThreadState(running, evidence)).toEqual({
      state: "working",
      stateChangedAt: "2026-10-14T07:00:00.000Z",
    });
    expect(checkoutSiblingThreadState(parked, evidence).state).toBe("waiting-for-person");
    expect(checkoutSiblingThreadState(unconfirmed, evidence)).toEqual({
      state: "waiting-for-person",
      stateChangedAt: "2026-10-14T07:03:00.000Z",
    });
    expect(checkoutSiblingThreadState(interrupted, evidence).state).toBe("waiting-for-person");
    expect(checkoutSiblingThreadState(asked, evidence)).toEqual({
      state: "waiting-for-person",
      stateChangedAt: "2026-10-14T07:05:00.000Z",
    });
    expect(checkoutSiblingThreadState(pushWaiting, evidence).state).toBe("waiting-for-person");
  });

  it("reports a thread that never ran as idle since it was created, and lets only the latest turn speak", () => {
    const fresh = checkoutThread("a1000000-0000-4000-8000-000000000021");
    const finished = checkoutThread("a1000000-0000-4000-8000-000000000022");
    const evidence = evidenceFor({
      threads: [fresh, finished],
      works: {
        // A restart can leave an older turn's record running with a later
        // time; the newer turn that finished still decides the state.
        [String(finished.id)]: [
          work(finished.id, "provider-turn", "running", "2026-10-14T09:00:00.000Z", 1),
          work(finished.id, "provider-turn", "completed", "2026-10-14T08:00:00.000Z", 2),
        ],
      },
    });

    expect(checkoutSiblingThreadState(fresh, evidence)).toEqual({
      state: "idle",
      stateChangedAt: created,
    });
    expect(checkoutSiblingThreadState(finished, evidence)).toEqual({
      state: "idle",
      stateChangedAt: "2026-10-14T08:00:00.000Z",
    });
  });
});

describe("Code sibling-thread source", () => {
  it("lists the persisted checkout threads of the asked Project and marks completed and archived ones closed", () => {
    const open = checkoutThread("a1000000-0000-4000-8000-000000000031");
    const completed = checkoutThread("a1000000-0000-4000-8000-000000000032", {
      completedAt: "2026-10-14T07:00:00.000Z",
    });
    const archived = checkoutThread("a1000000-0000-4000-8000-000000000033", {
      lifecycle: "archived",
    });
    const snoozed = checkoutThread("a1000000-0000-4000-8000-000000000034", {
      snooze: { until: "2026-10-15T07:00:00.000Z", at: "2026-10-14T07:00:00.000Z" },
    });
    const elsewhere = checkoutThread("a1000000-0000-4000-8000-000000000035", {
      projectId: projectB,
    });
    const source = checkoutSiblingThreadSource(
      evidenceFor({ threads: [open, completed, archived, snoozed, elsewhere] }),
      windowId,
    );

    expect(
      source.projectThreads(projectA).map((entry) => [String(entry.threadId), entry.closed]),
    ).toEqual([
      [String(open.id), false],
      [String(completed.id), true],
      [String(archived.id), true],
      [String(snoozed.id), false],
    ]);
    expect(source.thread(decodeSiblingThreadId(String(open.id)))).toMatchObject({
      threadId: String(open.id),
      projectId: projectA,
      mode: "code",
      closed: false,
      title: open.title,
      state: "idle",
    });
  });

  it("resolves nothing for an id with no checkout thread row, such as a child run or a deleted thread", () => {
    const source = checkoutSiblingThreadSource(
      evidenceFor({ threads: [checkoutThread("a1000000-0000-4000-8000-000000000041")] }),
      windowId,
    );

    expect(source.thread(decodeSiblingThreadId("a1000000-0000-4000-8000-000000000042"))).toBe(
      undefined,
    );
  });

  it("reads a transcript through the mention read for the turn's window", async () => {
    const target = checkoutThread("a1000000-0000-4000-8000-000000000051");
    const evidence = evidenceFor({ threads: [target] });
    const source = checkoutSiblingThreadSource(evidence, windowId);
    const observeAnswerProvider = vi.fn();

    await expect(
      source.readTranscript(decodeSiblingThreadId(String(target.id)), { observeAnswerProvider }),
    ).resolves.toEqual([{ role: "user", text: "Ship it.", occurredAt: created }]);
    expect(evidence.readTranscript).toHaveBeenCalledExactlyOnceWith(windowId, String(target.id), {
      observeAnswerProvider,
    });
  });
});
