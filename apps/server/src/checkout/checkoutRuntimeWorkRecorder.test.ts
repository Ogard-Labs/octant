import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  readCheckoutRuntimeWork,
  readCheckoutRuntimeWorkAggregateVersion,
  reconcileCheckoutThreadRestart,
} from "../persistence/checkoutThreadProjection";
import {
  CodeGitOperationId,
  CodeTerminalId,
  EventActor,
  decodeCodeOperationCommand,
  decodeCodeOperationId,
  decodeThreadId,
  decodeCodeTerminalId,
  decodeCodeCheckoutId,
  decodeCodeRuntimeWorkId,
} from "@octant/contracts";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  CheckoutRuntimeWorkRecorder,
  checkoutRuntimeWorkPlan,
  checkoutRuntimeWorkStarted,
} from "./checkoutRuntimeWorkRecorder";

const threadId = decodeThreadId("90000000-0000-4000-8000-000000000001");
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "system",
  actorId: "90000000-0000-4000-8000-000000000002",
});
const clock = () => "2026-08-31T10:00:00.000Z";
const decodeGitOperationId = Schema.decodeUnknownSync(CodeGitOperationId);
const uuid = (() => {
  let next = 10;
  return () => `90000000-0000-4000-8000-${(++next).toString().padStart(12, "0")}`;
})();

function recorder(append: () => void = () => undefined) {
  return new CheckoutRuntimeWorkRecorder({
    journal: { append },
    readVersion: () => 0,
    uuid,
    clock,
    actor,
  });
}

function eventInput(id: CodeTerminalId) {
  return { id, threadId, kind: "terminal" as const, remoteStep: undefined };
}

describe("CheckoutRuntimeWorkRecorder", () => {
  it("preserves reopened terminal history and refuses a stale settlement after restart", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-recorder-reopen-"));
    const connection = openSqlite(join(directory, "journal.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, clock);
      const registry = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registry.events,
        projections: registry.projections,
        clock,
      });
      const createRecorder = () =>
        new CheckoutRuntimeWorkRecorder({
          journal,
          readVersion: (id) => readCheckoutRuntimeWorkAggregateVersion(connection, id),
          uuid,
          clock,
          actor,
        });
      const id = decodeCodeTerminalId("90000000-0000-4000-8000-000000000007");
      const input = eventInput(id);
      const first = createRecorder();
      expect(first.open(input)).toEqual({ status: "recorded" });
      expect(first.settle({ ...input, state: "interrupted" })).toEqual({ status: "recorded" });
      const restarted = createRecorder();
      expect(restarted.open(input)).toEqual({ status: "recorded" });
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(id))),
      ).toMatchObject({
        state: "running",
        threadId,
      });
      expect(restarted.settle({ ...input, state: "completed" })).toEqual({ status: "recorded" });
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(id))),
      ).toMatchObject({
        state: "completed",
      });
      expect(
        journal
          .replayAggregate({
            aggregateType: "code-runtime",
            aggregateId: String(id),
            afterVersion: 0,
            limit: 10,
          })
          .map((event) => event.aggregateVersion),
      ).toEqual([1, 2, 3, 4]);
      // A later owner must not be overwritten by the live recorder's stale version.
      expect(restarted.open(input)).toEqual({ status: "recorded" });
      expect(createRecorder().open(input)).toEqual({ status: "recorded" });
      expect(restarted.settle({ ...input, state: "completed" })).toEqual({
        status: "failed",
        kind: "journal-unavailable",
      });
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(id))),
      ).toMatchObject({
        state: "running",
      });
      expect(
        journal
          .replayAggregate({
            aggregateType: "code-runtime",
            aggregateId: String(id),
            afterVersion: 4,
            limit: 10,
          })
          .map((event) => event.aggregateVersion),
      ).toEqual([5, 6]);
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("leaves a push the host lost mid-flight unconfirmed after a restart, and a local commit interrupted", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-recorder-push-restart-"));
    const connection = openSqlite(join(directory, "journal.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, clock);
      const registry = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registry.events,
        projections: registry.projections,
        clock,
      });
      const recorder = new CheckoutRuntimeWorkRecorder({
        journal,
        readVersion: (id) => readCheckoutRuntimeWorkAggregateVersion(connection, id),
        uuid,
        clock,
        actor,
      });
      const scope = {
        threadId,
        checkoutId: decodeCodeCheckoutId("90000000-0000-4000-8000-000000000006"),
      };
      const push = checkoutRuntimeWorkStarted(
        decodeCodeOperationCommand({
          kind: "push-git",
          ...scope,
          operationId: "90000000-0000-4000-8000-000000000030",
          gitOperationId: "90000000-0000-4000-8000-000000000031",
          remote: "origin",
          localRef: "refs/heads/feature",
          remoteRef: "refs/heads/feature",
          expectedHeadOid: "a".repeat(40),
          expectedStateToken: "b".repeat(64),
          confirmation: { remote: "origin", refspec: "refs/heads/feature:refs/heads/feature" },
          authorization: { kind: "full-access" },
        }),
      );
      // A commit resolves inside the checkout, so its plan never reaches the network.
      const commit = {
        id: decodeGitOperationId("90000000-0000-4000-8000-000000000033"),
        kind: "git" as const,
        remoteStep: undefined,
      };
      if (push === undefined) throw new Error("A push must start runtime work");
      expect(recorder.open({ ...push, threadId })).toEqual({ status: "recorded" });
      expect(recorder.open({ ...commit, threadId })).toEqual({ status: "recorded" });

      // The push's target is kept on its record so a later look at the remote
      // can settle it.
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(push.id)))?.remoteStep,
      ).toEqual({
        kind: "push",
        remote: "origin",
        remoteRef: "refs/heads/feature",
        commitOid: "a".repeat(40),
      });

      // One that replaced the branch on the Project's choice also keeps what it
      // set out to replace: no card says so.
      const replacement = checkoutRuntimeWorkStarted(
        decodeCodeOperationCommand({
          kind: "push-git",
          ...scope,
          operationId: "90000000-0000-4000-8000-000000000034",
          gitOperationId: "90000000-0000-4000-8000-000000000035",
          remote: "origin",
          localRef: "refs/heads/feature",
          remoteRef: "refs/heads/feature",
          expectedHeadOid: "a".repeat(40),
          expectedStateToken: "b".repeat(64),
          confirmation: { remote: "origin", refspec: "refs/heads/feature:refs/heads/feature" },
          force: { mode: "with-lease", expectedRemoteOid: "c".repeat(40) },
          authorization: { kind: "standing", allowedBy: "project" },
        }),
      );
      if (replacement === undefined) throw new Error("A push must start runtime work");
      expect(recorder.open({ ...replacement, threadId })).toEqual({ status: "recorded" });
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(replacement.id)))
          ?.remoteStep,
      ).toMatchObject({ replaced: { commitOid: "c".repeat(40), allowedBy: "project" } });

      // Two comments sent as the host stops: one that says where it was posted
      // and what stood there before, and one that nothing could ever look for.
      const comment = {
        kind: "pull-request" as const,
        action: "comment" as const,
        commentDigest: "d".repeat(64) as never,
      };
      const comments = [
        {
          id: decodeCodeOperationId("90000000-0000-4000-8000-000000000036"),
          kind: "delivery" as const,
          remoteStep: {
            ...comment,
            pullRequest: { owner: "octant", name: "octant", number: 7 },
            priorMatches: 0,
          },
        },
        {
          id: decodeCodeOperationId("90000000-0000-4000-8000-000000000037"),
          kind: "delivery" as const,
          remoteStep: comment,
        },
      ];
      for (const work of comments)
        expect(recorder.open({ ...work, threadId })).toEqual({ status: "recorded" });

      reconcileCheckoutThreadRestart({
        connection,
        journal,
        reconciledAt: "2026-08-31T10:05:00.000Z",
      });

      expect(
        comments.map(
          (work) =>
            readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(work.id)))?.state,
        ),
      ).toEqual(["ambiguous", "interrupted"]);
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(push.id))),
      ).toMatchObject({ kind: "git", state: "ambiguous" });
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(commit.id))),
      ).toMatchObject({ kind: "git", state: "interrupted" });
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("settles a record a previous process left open without owning it", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-recorder-orphan-"));
    const connection = openSqlite(join(directory, "journal.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, clock);
      const registry = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registry.events,
        projections: registry.projections,
        clock,
      });
      const createRecorder = () =>
        new CheckoutRuntimeWorkRecorder({
          journal,
          readVersion: (id) => readCheckoutRuntimeWorkAggregateVersion(connection, id),
          uuid,
          clock,
          actor,
        });
      const id = decodeCodeOperationId("90000000-0000-4000-8000-000000000094");
      const input = { id, threadId, kind: "provider-turn" as const, remoteStep: undefined };
      // The process that opened the record is gone: a restarted recorder only
      // sees the journaled aggregate, never the dead owner's map.
      expect(createRecorder().open(input)).toEqual({ status: "recorded" });
      const restarted = createRecorder();
      expect(restarted.settle({ ...input, state: "interrupted" })).toEqual({
        status: "not-owned",
      });
      expect(restarted.settleOrphaned({ ...input, state: "interrupted" })).toEqual({
        status: "recorded",
      });
      expect(
        readCheckoutRuntimeWork(connection, decodeCodeRuntimeWorkId(String(id))),
      ).toMatchObject({
        state: "interrupted",
      });
      const missing = createRecorder();
      expect(
        missing.settleOrphaned({
          id: decodeCodeOperationId("90000000-0000-4000-8000-000000000095"),
          threadId,
          kind: "provider-turn",
          state: "interrupted",
        }),
      ).toEqual({ status: "not-owned" });
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("returns a typed failure when a runtime work id cannot be decoded", () => {
    const append = vi.fn();
    const runtime = recorder(append);

    // @ts-expect-error The runtime boundary must still refuse malformed ids.
    const outcome = runtime.open(eventInput("not-a-uuid"));

    expect(outcome).toEqual({ status: "failed", kind: "invalid-runtime-work" });
    expect(append).not.toHaveBeenCalled();
  });

  it("reports journal failures without claiming ownership of the work", () => {
    const append = vi.fn(() => {
      throw new Error("database unavailable");
    });
    const runtime = recorder(append);
    const id = decodeCodeTerminalId("90000000-0000-4000-8000-000000000003");

    const outcome = runtime.open(eventInput(id));

    expect(outcome).toEqual({ status: "failed", kind: "journal-unavailable" });
    expect(runtime.owns(id)).toBe(false);
  });

  it("distinguishes unchanged records from work owned by another recorder", () => {
    const runtime = recorder();
    const id = decodeCodeTerminalId("90000000-0000-4000-8000-000000000004");

    expect(runtime.open(eventInput(id))).toEqual({ status: "recorded" });
    expect(runtime.open(eventInput(id))).toEqual({ status: "unchanged" });
    expect(runtime.settle({ ...eventInput(id), state: "completed" })).toEqual({
      status: "recorded",
    });
    expect(runtime.settle({ ...eventInput(id), state: "completed" })).toEqual({
      status: "not-owned",
    });
  });
});

describe("checkoutRuntimeWorkPlan", () => {
  it("classifies starts, observations, and network reach from one command seam", () => {
    const terminal = decodeCodeTerminalId("90000000-0000-4000-8000-000000000005");
    const scope = {
      threadId,
      checkoutId: decodeCodeCheckoutId("90000000-0000-4000-8000-000000000006"),
    };

    expect(
      checkoutRuntimeWorkPlan({
        kind: "start-terminal",
        ...scope,
        operationId: decodeCodeOperationId("90000000-0000-4000-8000-000000000008"),
        terminalId: terminal,
        columns: 80,
        rows: 24,
        credentialRefs: [],
      }),
    ).toMatchObject({ id: terminal, kind: "terminal", starts: true, reachesNetwork: false });
    expect(
      checkoutRuntimeWorkPlan({
        kind: "attach-terminal",
        ...scope,
        operationId: decodeCodeOperationId("90000000-0000-4000-8000-000000000009"),
        terminalId: terminal,
      }),
    ).toMatchObject({ id: terminal, kind: "terminal", starts: false, reachesNetwork: false });
    expect(
      checkoutRuntimeWorkStarted({
        kind: "observe-git",
        ...scope,
        operationId: decodeCodeOperationId("90000000-0000-4000-8000-000000000010"),
        gitOperationId: decodeGitOperationId("90000000-0000-4000-8000-000000000011"),
        maxDiffBytes: 1_024,
      }),
    ).toBeUndefined();
  });
});
