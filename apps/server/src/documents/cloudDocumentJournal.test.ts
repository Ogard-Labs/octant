import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import { createCloudDocumentJournal } from "./cloudDocumentJournal";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentJournal,
  CloudDocumentScope,
  CloudDocumentAccess,
} from "./cloudDocumentTypes";

async function withJournal(
  directory: string,
  run: (journal: CloudDocumentJournal, records: () => string) => void | Promise<void>,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal, connection } = yield* Persistence;
        const records = () =>
          JSON.stringify(
            connection
              .prepare(
                "SELECT * FROM event_journal WHERE aggregate_type = 'cloud-document-operation'",
              )
              .all(),
          );
        yield* Effect.promise(async () => run(createCloudDocumentJournal(journal), records));
      }).pipe(
        Effect.provide(
          makePersistenceLive({ dataDirectory: directory, clock: () => new Date().toISOString() }),
        ),
      ),
    ),
  );
}

it("replays only status, quarantines interrupted writes and deduplicates across sources and restarts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-cloud-journal-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const command = {
    operationId: randomUUID(),
    actor: "person",
    scopeDigest: "c".repeat(64),
    kind: "replace",
    sourceKey: "a".repeat(64),
    expectedRevision: randomUUID(),
  } as const;
  const { sourceKey, operationId } = command;
  await withJournal(directory, (journal) => {
    expect(journal.claim(command)).toBe(true);
    expect(journal.claim({ ...command, sourceKey: "b".repeat(64) })).toBe(false);
  });
  await withJournal(directory, (journal) => {
    expect(journal.pending(sourceKey)).toBe(operationId);
    expect(journal.pending(sourceKey, "d".repeat(64))).toBeUndefined();
    expect(journal.claim({ ...command, operationId: randomUUID() })).toBe(false);
    journal.finish(sourceKey, operationId, "unconfirmed");
  });
  await withJournal(directory, (journal) => {
    expect(journal.pending(sourceKey)).toBe(operationId);
    journal.finish(sourceKey, operationId, "saved", randomUUID());
    expect(journal.pending(sourceKey)).toBeUndefined();
    expect(journal.claim(command)).toBe(false);
    expect(journal.claim({ ...command, operationId: randomUUID() })).toBe(true);
  });
});

it("keeps an interrupted edit unresolved after restart without storing the draft or provider identifiers", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-cloud-interruption-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const scope: CloudDocumentScope = {
    mode: "code",
    principalId: randomUUID(),
    projectId: randomUUID(),
    threadId: randomUUID(),
    bindingId: randomUUID(),
    actor: "person",
  };
  const access: CloudDocumentAccess = {
    source: {
      route: "personal",
      service: "docs",
      account: "private-account",
      kind: "document",
      item: "private-item",
    },
    generation: 1,
    connectionId: randomUUID(),
    permission: "read-write",
    plan: false,
    condition: "required-revision",
    exclusiveCreate: false,
  };
  const edit = {
    kind: "paragraph",
    text: "Confidential proposal",
    anchor: "private-anchor",
  } as const;
  const operationId = randomUUID();
  const write = vi.fn(async () => {
    throw new Error("private provider error");
  });
  const read = async () => ({
    source: access.source,
    version: "private-revision",
    content: { ...edit, text: "Saved content" },
  });
  const options = { authorize: () => access, adapter: { read, write } };
  const opaqueRef = "source-ref";
  await withJournal(directory, async (journal, records) => {
    const service = createCloudDocumentOperations({ ...options, journal });
    const opened = await service.open(scope, { opaqueRef });
    if (opened.outcome !== "opened") throw new Error("Expected document to open.");
    const result = await service.save(scope, {
      opaqueRef,
      revision: opened.revision,
      operationId,
      edit,
    });
    expect(result.outcome).toBe("unconfirmed");
    const stored = records();
    expect(stored).toContain(operationId);
    expect(stored).toContain("dispatch");
    expect(stored).toContain("unconfirmed");
    for (const value of [
      "private",
      "Confidential",
      "Saved content",
      opaqueRef,
      scope.principalId,
      access.connectionId,
    ])
      expect(stored).not.toContain(value);
  });
  await withJournal(directory, async (journal) => {
    const service = createCloudDocumentOperations({ ...options, journal });
    const opened = await service.open(scope, { opaqueRef });
    expect(opened).toMatchObject({
      outcome: "opened",
      canSave: false,
      pendingOperationId: operationId,
    });
    expect(opened).not.toHaveProperty("draft");
    const other = { ...scope, threadId: randomUUID() };
    expect(await service.open(other, { opaqueRef })).not.toHaveProperty("pendingOperationId");
    expect(await service.reconcile(other, { opaqueRef, operationId })).toEqual({
      outcome: "refused",
    });
    expect(await service.reconcile(scope, { opaqueRef, operationId })).toEqual({
      outcome: "unconfirmed",
    });
    if (opened.outcome !== "opened") throw new Error("Expected document to reopen.");
    expect(
      await service.save(scope, {
        opaqueRef,
        revision: opened.revision,
        operationId: randomUUID(),
        edit,
      }),
    ).toEqual({ outcome: "refused" });
    expect(write).toHaveBeenCalledTimes(1);
  });
});
