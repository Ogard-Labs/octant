import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import { createCloudDocumentConnections } from "./cloudDocumentConnections";
import type { CloudDocumentScope } from "./cloudDocumentTypes";

const scope: CloudDocumentScope = {
  actor: "person",
  principalId: randomUUID(),
  mode: "work",
  threadId: randomUUID(),
  projectId: randomUUID(),
  bindingId: randomUUID(),
};

function binding() {
  return { connectionId: randomUUID(), generation: 27 };
}

async function database() {
  const dataDirectory = await mkdtemp(join(tmpdir(), "octant-document-connections-"));
  onTestFinished(() => rm(dataDirectory, { recursive: true, force: true }));
  return (
    inspect: (
      store: ReturnType<typeof createCloudDocumentConnections>,
      records: () => string,
    ) => void,
  ) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { journal, connection } = yield* Persistence;
          inspect(createCloudDocumentConnections(journal), () =>
            JSON.stringify(
              connection
                .prepare(
                  "SELECT * FROM event_journal WHERE aggregate_type = 'cloud-document-connections'",
                )
                .all(),
            ),
          );
        }).pipe(
          Effect.provide(
            makePersistenceLive({ dataDirectory, clock: () => new Date().toISOString() }),
          ),
        ),
      ),
    );
}

it("restores only the selected scope's opaque bindings and explicit library", async () => {
  const reopen = await database();
  const grant = { ...binding(), libraryId: "b!selected-drive" };
  await reopen((store, records) => {
    expect(store.replace(scope, grant)).toBe(true);
    const stored = records();
    expect(stored).toContain(grant.connectionId);
    for (const field of [scope.principalId, scope.threadId, scope.projectId, scope.bindingId]) {
      expect(stored).not.toContain(field);
    }
  });
  await reopen((store) => {
    expect(store.list(scope)).toEqual([grant]);
    for (const change of [
      { actor: "agent", turnId: randomUUID() },
      { mode: "code" },
      { principalId: randomUUID() },
      { threadId: randomUUID() },
      { projectId: randomUUID() },
      { bindingId: randomUUID() },
    ] as const) {
      const other = { ...scope, ...change };
      expect(store.list(other)).toEqual([]);
      expect(store.remove(other, grant.connectionId)).toBe(false);
      expect(store.replace(other, binding(), grant.connectionId)).toBe(false);
    }
    expect(store.list(scope)).toEqual([grant]);
  });
});

it("refuses stale consent and disconnect after a replacement without disturbing siblings", async () => {
  const reopen = await database();
  const first = binding();
  const second = binding();
  const replacement = { ...binding(), generation: 1 };
  await reopen((store, records) => {
    expect(store.replace(scope, first)).toBe(true);
    expect(store.replace(scope, second)).toBe(true);
    expect(store.replace(scope, replacement, first.connectionId)).toBe(true);
    const before = records();
    expect(store.replace(scope, binding(), first.connectionId)).toBe(false);
    expect(store.replace(scope, second, replacement.connectionId)).toBe(false);
    expect(store.remove(scope, first.connectionId)).toBe(false);
    expect(records()).toEqual(before);
    expect(store.list(scope)).toEqual([replacement, second]);
    expect(store.remove(scope, replacement.connectionId)).toBe(true);
  });
  await reopen((store) => {
    expect(store.replace(scope, first)).toBe(false);
    expect(store.replace(scope, replacement)).toBe(false);
    expect(store.list(scope)).toEqual([second]);
  });
});

it("limits each scope to 32 live connections while allowing explicit replacement and removal", async () => {
  const reopen = await database();
  await reopen((store) => {
    const first = binding();
    expect(store.replace(scope, first)).toBe(true);
    for (let index = 1; index < 32; index++) expect(store.replace(scope, binding())).toBe(true);
    expect(store.replace(scope, binding())).toBe(false);
    expect(store.replace({ ...scope, threadId: randomUUID() }, binding())).toBe(true);
    const replacement = binding();
    expect(store.replace(scope, replacement, first.connectionId)).toBe(true);
    expect(store.remove(scope, replacement.connectionId)).toBe(true);
    expect(store.replace(scope, binding())).toBe(true);
    expect(store.list(scope)).toHaveLength(32);
  });
});

it("keeps malformed IDs, invalid generations and extra grant fields out of the journal", async () => {
  const reopen = await database();
  await reopen((store, records) => {
    const valid = binding();
    for (const input of [
      { ...valid, connectionId: "account@example.invalid" },
      { ...valid, generation: 0 },
      { ...valid, generation: 0.1 },
      { ...valid, libraryId: "https://example.invalid/" },
      { ...valid, account: "private" },
    ]) {
      expect(store.replace(scope, input)).toBe(false);
    }
    expect(store.list(scope)).toEqual([]);
    expect(records()).toBe("[]");
  });
});
