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
  CloudDocumentAdapter,
  CloudDocumentJournal,
  CloudDocumentScope,
  CloudDocumentAccess,
} from "./cloudDocumentTypes";
import { at, book, content, files, graph, item, mail } from "./graphDocumentAdapter.test-support";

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
    bindingDigest: "d".repeat(64),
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

it("blocks another creation in My Drive through a different grant after a lost reply", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-cloud-destination-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const scope: CloudDocumentScope = {
    mode: "work",
    principalId: randomUUID(),
    projectId: randomUUID(),
    threadId: randomUUID(),
    bindingId: randomUUID(),
    actor: "person",
  };
  const write = vi.fn<CloudDocumentAdapter["write"]>(async () => ({ outcome: "unconfirmed" }));
  const operationId = randomUUID();
  for (const item of ["new", "root"]) {
    const access: CloudDocumentAccess = {
      source: { route: "personal", service: "drive", account: "owner", kind: "folder", item },
      generation: 1,
      connectionId: randomUUID(),
      permission: "read-write",
      plan: false,
      condition: "none",
      exclusiveCreate: true,
    };
    await withJournal(directory, async (journal) => {
      const service = createCloudDocumentOperations({
        authorize: () => access,
        journal,
        adapter: { read: async () => undefined, write },
      });
      const answer = await service.create(scope, {
        destinationRef: "chosen",
        operationId: item === "new" ? operationId : randomUUID(),
        name: "Outline",
        format: "docs",
        edit: { kind: "paragraph", anchor: "1", text: "Heading" },
      });
      expect(answer.outcome).toBe(item === "new" ? "unconfirmed" : "refused");
      expect(service.pendingCreation(scope, "chosen")).toBe(
        item === "new" ? operationId : undefined,
      );
      expect(
        service.pendingCreation({ ...scope, threadId: randomUUID() }, "chosen"),
      ).toBeUndefined();
      expect(await service.reconcile(scope, { opaqueRef: "chosen", operationId })).toEqual({
        outcome: item === "new" ? "unconfirmed" : "refused",
      });
    });
  }
  expect(write).toHaveBeenCalledTimes(1);
});

it("recovers a creation conflict only for the journaled destination and scope after restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-creation-conflict-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const scope: CloudDocumentScope = {
    mode: "work",
    principalId: randomUUID(),
    projectId: randomUUID(),
    threadId: randomUUID(),
    bindingId: randomUUID(),
    actor: "person",
  };
  const access: CloudDocumentAccess = {
    source: {
      route: "personal",
      service: "drive",
      account: "private-owner",
      kind: "folder",
      item: "new",
    },
    permission: "read-write",
    condition: "none",
    exclusiveCreate: true,
    plan: false,
    connectionId: randomUUID(),
    generation: 1,
  };
  const authorize = vi.fn((): CloudDocumentAccess | undefined => access);
  const write = vi.fn<CloudDocumentAdapter["write"]>(async () => ({ outcome: "conflict" }));
  const read = vi.fn<CloudDocumentAdapter["read"]>();
  const operationId = randomUUID();
  const input = {
    operationId,
    destinationRef: "chosen",
    name: "Private name",
    format: "docs",
    edit: { kind: "paragraph", anchor: "1", text: "Private proposal" },
  } as const;
  for (const opaqueRef of ["chosen", "reopened"]) {
    await withJournal(directory, async (journal, records) => {
      const service = createCloudDocumentOperations({
        journal,
        authorize,
        adapter: { read, write },
      });
      const check = { opaqueRef, operationId };
      if (opaqueRef === "chosen")
        expect(await service.create(scope, input)).toEqual({ outcome: "conflict" });
      expect(service.pendingCreation(scope, opaqueRef)).toBeUndefined();
      expect(await service.reconcile({ ...scope, bindingId: randomUUID() }, check)).toEqual({
        outcome: "refused",
      });
      for (const changed of [
        { ...access, generation: 2 },
        { ...access, connectionId: randomUUID() },
        { ...access, source: { ...access.source, item: "different" } },
      ]) {
        authorize.mockReturnValue(changed);
        expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
      }
      authorize.mockReturnValue(access);
      expect(await service.reconcile(scope, check)).toEqual({ outcome: "conflict" });
      expect(await service.create(scope, input)).toEqual({ outcome: "refused" });
      expect(records()).not.toMatch(/private/i);
    });
  }
  expect(read).not.toHaveBeenCalled();
  expect(write).toHaveBeenCalledTimes(1);
});

it.each(["replace", "copy", "create"] as const)(
  "distinguishes a refused %s receipt from a denied check across restarts",
  async (operation) => {
    const directory = await mkdtemp(join(tmpdir(), "octant-refused-receipt-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const scope: CloudDocumentScope = {
      mode: "code",
      principalId: randomUUID(),
      projectId: randomUUID(),
      threadId: randomUUID(),
      bindingId: randomUUID(),
      actor: "person",
    };
    const original: CloudDocumentAccess = {
      source: {
        route: "personal",
        service: "docs",
        account: "private",
        kind: "document",
        item: "doc",
      },
      permission: "read-write",
      connectionId: randomUUID(),
      generation: 1,
      plan: false,
      condition: "required-revision",
      exclusiveCreate: false,
    };
    const folder: CloudDocumentAccess = {
      ...original,
      source: { ...original.source, kind: "folder", service: "drive", item: "new" },
      condition: "none",
      exclusiveCreate: true,
    };
    const grants = new Map([
      ["original", original],
      ["destination", folder],
    ]);
    const edit = { kind: "paragraph", anchor: "1", text: "Private edit" } as const;
    const operationId = randomUUID();
    const input = {
      operationId,
      edit,
      format: "docs",
      destinationRef: "destination",
      name: "Private name",
    } as const;
    const read = vi.fn<CloudDocumentAdapter["read"]>(async () => ({
      source: original.source,
      content: edit,
      version: "before",
    }));
    const write = vi.fn<CloudDocumentAdapter["write"]>(async () => ({ outcome: "refused" }));
    const options = {
      authorize: (_scope: CloudDocumentScope, ref: string) => grants.get(ref),
      copyRefs: () => grants,
      adapter: { read, write },
    };
    const expected = { outcome: "write-refused", operation };
    const denied = { outcome: "refused" };
    const targetRef = operation === "replace" ? "original" : "destination";
    await withJournal(directory, async (journal) => {
      const service = createCloudDocumentOperations({ ...options, journal });
      const opened = await service.open(scope, { opaqueRef: "original" });
      if (opened.outcome !== "opened") throw new Error("Expected an authorized source.");
      const proposal = { ...input, opaqueRef: "original", revision: opened.revision };
      const attempt =
        operation === "replace"
          ? service.save
          : operation === "copy"
            ? service.saveCopy
            : service.create;
      const saving = attempt(scope, proposal);
      const checking = service.reconcile(scope, {
        opaqueRef: operation === "create" ? "destination" : "original",
        operationId,
      });
      expect(await saving).toEqual(denied);
      expect(await checking).toEqual(expected);
      expect(service.draft(scope, proposal)).toBeUndefined();
    });
    read.mockClear();
    await withJournal(directory, async (journal, records) => {
      const service = createCloudDocumentOperations({ ...options, journal });
      for (const [opaqueRef, grant] of grants) {
        const check = { opaqueRef, operationId };
        const allowed = operation === "copy" || opaqueRef === targetRef;
        expect(await service.reconcile(scope, check)).toEqual(allowed ? expected : denied);
        expect(await service.reconcile({ ...scope, threadId: randomUUID() }, check)).toEqual(
          denied,
        );
        expect(await service.reconcile(scope, { ...check, operationId: randomUUID() })).toEqual(
          denied,
        );
        grants.set(opaqueRef, { ...grant, generation: 2 });
        expect(await service.reconcile(scope, check)).toEqual(denied);
        if (operation === "copy") {
          const peer = opaqueRef === "original" ? "destination" : "original";
          expect(await service.reconcile(scope, { opaqueRef: peer, operationId })).toEqual(denied);
        }
        grants.set(opaqueRef, grant);
      }
      if (operation === "copy") {
        const check = { opaqueRef: "original", operationId };
        grants.set("ambiguous", folder);
        expect(await service.reconcile(scope, check)).toEqual(denied);
        grants.delete("ambiguous");
        grants.delete("destination");
        expect(await service.reconcile(scope, check)).toEqual(denied);
      }
      expect(records()).not.toMatch(/private/i);
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
  },
);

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

it("holds both sides of an interrupted copy across restarts and releases them together", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-copy-interruption-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const sourceKey = "a".repeat(64);
  const originalKey = "b".repeat(64);
  const otherKey = "c".repeat(64);
  const copy = {
    operationId: randomUUID(),
    kind: "copy",
    actor: "person",
    sourceKey,
    originalKey,
    scopeDigest: "d".repeat(64),
    bindingDigest: "e".repeat(64),
    originalBindingDigest: "f".repeat(64),
    expectedRevision: randomUUID(),
  } as const;
  await withJournal(directory, (journal) => {
    expect(journal.claim(copy)).toBe(true);
  });
  await withJournal(directory, (journal) => {
    expect(journal.pending(sourceKey)).toBe(copy.operationId);
    expect(journal.pending(originalKey)).toBe(copy.operationId);
    expect(
      journal.recorded?.(copy.operationId, copy.scopeDigest, copy.bindingDigest, sourceKey),
    ).toEqual({
      kind: "copy",
      outcome: "unconfirmed",
      peerBindingDigest: copy.originalBindingDigest,
    });
    expect(journal.claim({ ...copy, operationId: randomUUID(), sourceKey: otherKey })).toBe(false);
    expect(journal.claim({ ...copy, operationId: randomUUID(), originalKey: otherKey })).toBe(
      false,
    );
    expect(journal.pending(otherKey)).toBeUndefined();
    journal.finish(sourceKey, copy.operationId, "unconfirmed");
  });
  await withJournal(directory, (journal) => {
    expect(journal.pending(originalKey)).toBe(copy.operationId);
    expect(journal.pending(sourceKey)).toBe(copy.operationId);
    expect(journal.pending(originalKey, "e".repeat(64))).toBeUndefined();
    expect(() => journal.finish(originalKey, copy.operationId, "conflict")).toThrow();
    journal.finish(sourceKey, copy.operationId, "saved", randomUUID());
    expect(journal.pending(originalKey)).toBeUndefined();
    expect(journal.pending(sourceKey)).toBeUndefined();
    expect(journal.claim({ ...copy, operationId: randomUUID(), sourceKey: otherKey })).toBe(true);
  });
});

it.each([
  ["work", "attachment"],
  ["code", "destination"],
] as const)(
  "checks an Outlook copy to OneDrive in %s only after restoring the %s grant",
  async (mode, lost) => {
    const directory = await mkdtemp(join(tmpdir(), "octant-attachment-copy-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const scope: CloudDocumentScope = {
      mode,
      principalId: randomUUID(),
      projectId: randomUUID(),
      threadId: randomUUID(),
      bindingId: randomUUID(),
      actor: "person",
    };
    const attachment = at(
      { ...mail, registration: "mail-app" },
      {
        kind: "attachment",
        account: "mail-user",
        message: "message-1",
        item: "attachment-1",
      },
    );
    const destination = { ...files, registration: "files-app" };
    const grants = new Map<string, CloudDocumentAccess>([
      ["attachment", attachment],
      ["destination", destination],
    ]);
    let canReadBack = false;
    const { adapter, calls } = graph((request) => {
      if (request.url.endsWith("/$value")) return content();
      if (request.url.includes("/me/messages/"))
        return Response.json({
          id: attachment.source.item,
          size: book.byteLength,
          "@odata.type": "#microsoft.graph.fileAttachment",
        });
      if (request.method === "PUT") return Response.json(item, { status: 201 });
      if (request.url.endsWith("/content"))
        return canReadBack ? content() : new Response(null, { status: 503 });
      return Response.json(item);
    });
    const host = (journal: CloudDocumentJournal) =>
      createCloudDocumentOperations({
        journal,
        adapter,
        authorize: (_scope, ref) => grants.get(ref),
        copyRefs: () => grants,
        issueRef: (_scope, ref, child) => {
          const parent = grants.get(ref);
          if (!parent) return;
          grants.set("created", {
            ...parent,
            source: child.source,
            permission: "read-only",
            exclusiveCreate: false,
          });
          return "created";
        },
      });
    const operationId = randomUUID();
    const check = { operationId, opaqueRef: lost === "attachment" ? "destination" : "attachment" };
    const renewed = {
      ...(lost === "attachment" ? attachment : destination),
      generation: 3,
      connectionId: randomUUID(),
    };
    const peer = { operationId, opaqueRef: "reconnected" };
    const uploads = () => calls.filter((request) => request.method === "PUT");
    await withJournal(directory, async (journal) => {
      const service = host(journal);
      const opened = await service.open(scope, { opaqueRef: "attachment" });
      if (opened.outcome !== "opened") throw new Error("Expected a readable attachment.");
      const copy = {
        operationId,
        opaqueRef: "attachment",
        revision: opened.revision,
        destinationRef: "destination",
        name: item.name,
        format: "xlsx",
        edit: { kind: "bytes", bytes: book },
      } as const;
      expect(await service.saveCopy(scope, copy)).toEqual({ outcome: "unconfirmed" });
      expect(service.draft(scope, copy)).toMatchObject({ operationId, edit: copy.edit });
      expect(calls[0]?.headers.get("authorization")).toBe("Bearer fixture-outlook");
      expect(uploads()).toHaveLength(1);
      expect(uploads()[0]?.headers.get("authorization")).toBe("Bearer fixture-onedrive");
      expect(uploads()[0]?.url).toContain(
        "/drives/b!work/items/folder:/Budget.xlsx:/content?@microsoft.graph.conflictBehavior=fail",
      );
      expect(calls.at(-1)?.url).toContain("/drives/b!work/items/book!1/content");
      expect(await service.saveCopy(scope, { ...copy, operationId: randomUUID() })).toEqual({
        outcome: "refused",
      });

      const before = calls.length;
      canReadBack = true;
      // A fresh host has the journal entry but no receipt to verify or bytes to replay.
      const restarted = host(journal);
      expect(await restarted.reconcile(scope, check)).toEqual({ outcome: "unconfirmed" });
      grants.delete(lost);
      if (lost === "destination") grants.delete("created");
      expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
      expect(await restarted.reconcile(scope, check)).toEqual({ outcome: "refused" });
      grants.set(peer.opaqueRef, at(renewed, { account: "different-user" }));
      expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
      grants.set(peer.opaqueRef, { ...renewed, registration: "other-app" });
      expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
      expect(calls).toHaveLength(before);

      if (lost === "destination") {
        grants.delete(peer.opaqueRef);
        const hidden = await restarted.open(scope, check);
        expect(hidden).toMatchObject({ outcome: "opened", canCopy: false, canSave: false });
        expect(hidden).not.toHaveProperty("pendingOperationId");
        expect(hidden).not.toHaveProperty("draft");
        grants.set("destination", destination);
        const restored = await restarted.open(scope, check);
        expect(restored).toMatchObject({ pendingOperationId: operationId, canCopy: false });
        expect(restored).not.toHaveProperty("draft");
        expect(await restarted.reconcile(scope, check)).toEqual({ outcome: "unconfirmed" });
        grants.delete("destination");
      }
      grants.set(peer.opaqueRef, renewed);
      const recoveryStart = calls.length;
      const saved = await service.reconcile(scope, check);
      expect(saved).toMatchObject({ outcome: "saved", opaqueRef: "created" });
      expect(service.draft(scope, lost === "attachment" ? peer : check)).toBeUndefined();
      expect(await service.reconcile(scope, peer)).toEqual(saved);
      expect(
        calls
          .slice(recoveryStart)
          .map((request) => [request.method, new URL(request.url).pathname]),
      ).toEqual([
        ["GET", "/v1.0/drives/b!work/items/book!1"],
        ["GET", "/v1.0/drives/b!work/items/book!1/content"],
        ["GET", "/v1.0/drives/b!work/items/book!1"],
      ]);
      grants.delete(peer.opaqueRef);
      if (lost === "destination") grants.delete("created");
      expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
    });
    const after = calls.length;
    await withJournal(directory, async (journal, records) => {
      const service = host(journal);
      expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
      grants.set(peer.opaqueRef, { ...renewed, generation: 4 });
      expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
      grants.set(peer.opaqueRef, renewed);
      grants.set("ambiguous", renewed);
      expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
      grants.delete("ambiguous");
      for (const request of [check, peer])
        expect(await service.reconcile(scope, request)).toEqual({
          outcome: "confirmed",
          operation: "copy",
        });
      expect(records()).not.toMatch(/mail-user|work-user|attachment-1|Budget\.xlsx|fixture-/);
    });
    expect(calls).toHaveLength(after);
    expect(uploads()).toHaveLength(1);
  },
);

it("recovers a verified save only for the authorized source and returns status alone after restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-save-success-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const scope: CloudDocumentScope = {
    mode: "work",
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
      account: "account-a",
      kind: "document",
      item: "item-a",
    },
    generation: 3,
    connectionId: randomUUID(),
    permission: "read-write",
    plan: false,
    condition: "required-revision",
    exclusiveCreate: false,
  };
  const edit = { kind: "paragraph", text: "Private edit", anchor: "anchor" } as const;
  const command = { operationId: randomUUID(), opaqueRef: "selected" };
  const authorize = vi.fn((): CloudDocumentAccess | undefined => access);
  const read = vi.fn<CloudDocumentAdapter["read"]>(async () => ({
    source: access.source,
    version: "before",
    content: { ...edit, text: "Earlier" },
  }));
  const write = vi.fn<CloudDocumentAdapter["write"]>();
  const options = { authorize, adapter: { read, write } };
  await withJournal(directory, async (journal) => {
    const service = createCloudDocumentOperations({ ...options, journal });
    const opened = await service.open(scope, command);
    if (opened.outcome !== "opened") throw new Error("Expected document to open.");
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    write.mockImplementationOnce(async () => {
      started.resolve();
      await release.promise;
      read.mockResolvedValue({ source: access.source, version: "after", content: edit });
      return { outcome: "committed", source: access.source, version: "after" };
    });
    const proposal = { ...command, revision: opened.revision, edit };
    const saving = service.save(scope, proposal);
    const early = service.reconcile(scope, command);
    await started.promise;
    const checking = service.reconcile(scope, command);
    release.resolve();
    const saved = await saving;
    expect(saved.outcome).toBe("saved");
    expect(await early).toEqual(saved);
    expect(await checking).toEqual(saved);
    expect(await service.save(scope, proposal)).toEqual({ outcome: "refused" });
    expect(service.draft(scope, command)).toBeUndefined();
    expect(await service.reconcile(scope, command)).toEqual(saved);
    authorize.mockReturnValueOnce(undefined);
    expect(await service.reconcile(scope, command)).toEqual({ outcome: "refused" });
    expect(await service.reconcile({ ...scope, bindingId: randomUUID() }, command)).toEqual({
      outcome: "refused",
    });
    expect(await service.reconcile(scope, { ...command, operationId: randomUUID() })).toEqual({
      outcome: "refused",
    });
    // A later write must not displace proof of the earlier successful operation.
    const next = await service.open(scope, command);
    if (next.outcome !== "opened") throw new Error("Expected another version.");
    write.mockResolvedValueOnce({ outcome: "committed", source: access.source, version: "new" });
    read.mockResolvedValueOnce({ source: access.source, version: "after", content: edit });
    read.mockResolvedValueOnce({
      source: access.source,
      version: "new",
      content: { ...edit, text: "Correction" },
    });
    expect(
      (
        await service.save(scope, {
          ...command,
          operationId: randomUUID(),
          revision: next.revision,
          edit: { ...edit, text: "Correction" },
        })
      ).outcome,
    ).toBe("saved");
  });
  read.mockClear();
  await withJournal(directory, async (journal, records) => {
    const service = createCloudDocumentOperations({ ...options, journal });
    for (const replacement of [
      { ...access, generation: 4 },
      { ...access, connectionId: randomUUID() },
      { ...access, source: { ...access.source, item: "other" } },
      { ...access, source: { ...access.source, account: "other" } },
    ]) {
      authorize.mockReturnValueOnce(replacement);
      expect(await service.reconcile(scope, command)).toEqual({ outcome: "refused" });
    }
    expect(await service.reconcile(scope, { ...command, opaqueRef: "reopened" })).toEqual({
      outcome: "confirmed",
      operation: "replace",
    });
    expect(read).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledTimes(2);
    for (const secret of [
      "item-a",
      "account-a",
      "Private edit",
      access.connectionId,
      "before",
      "after",
      "Correction",
    ])
      expect(records()).not.toContain(secret);
  });
});

it.each([
  ["create", "destination"],
  ["copy", "original"],
  ["copy", "destination"],
] as const)(
  "recovers a %s through its authorized %s without issuing another write",
  async (operation, side) => {
    const directory = await mkdtemp(join(tmpdir(), "octant-document-created-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const scope: CloudDocumentScope = {
      actor: "person",
      mode: "work",
      principalId: randomUUID(),
      projectId: randomUUID(),
      threadId: randomUUID(),
      bindingId: randomUUID(),
    };
    const folder: CloudDocumentAccess = {
      registration: "picker-client",
      source: {
        route: "personal",
        service: "drive",
        account: "owner",
        kind: "folder",
        item: "new",
      },
      generation: 1,
      connectionId: randomUUID(),
      permission: "read-write",
      plan: false,
      condition: "none",
      exclusiveCreate: true,
    };
    const original: CloudDocumentAccess = {
      ...folder,
      exclusiveCreate: false,
      source: { ...folder.source, service: "sheets", kind: "document", item: "original" },
    };
    const child: CloudDocumentAccess = {
      ...original,
      source: { ...original.source, item: "created" },
    };
    const grants = new Map([
      ["original", original],
      ["created", child],
      ["destination", folder],
    ]);
    const edit = { kind: "formula", anchor: "Sheet1!B2", text: "=SUM(A1:A2)" } as const;
    const input = {
      operationId: randomUUID(),
      destinationRef: "destination",
      name: "Budget",
      format: "sheets",
      edit,
    } as const;
    let request = { operationId: input.operationId, opaqueRef: "destination" };
    let sourceRequest = { ...request, opaqueRef: "original" };
    const write = vi.fn<CloudDocumentAdapter["write"]>(async () => ({
      outcome: "committed",
      source: child.source,
      version: "new-version",
      parentItem: folder.source.item,
      created: {
        source: child.source,
        title: "Budget",
        canWrite: true,
        condition: "none",
        exclusiveCreate: false,
      },
    }));
    const read = vi.fn<CloudDocumentAdapter["read"]>(async ({ source }) => ({
      source,
      version: source.item === "created" ? "new-version" : "previous-version",
      content: edit,
    }));
    const options = {
      authorize: (_scope: CloudDocumentScope, ref: string, action: string) =>
        grants.get(ref)?.source.kind === "folder" && action !== "create"
          ? undefined
          : grants.get(ref),
      copyRefs: () => grants,
      issueRef: () => "created",
      adapter: { read, write },
    };
    await withJournal(directory, async (journal) => {
      const service = createCloudDocumentOperations({ ...options, journal });
      const opened = await service.open(scope, sourceRequest);
      if (opened.outcome !== "opened") throw new Error("Expected original.");
      if (operation === "copy")
        read.mockResolvedValueOnce({
          source: original.source,
          version: "previous-version",
          content: edit,
        });
      read.mockResolvedValueOnce(undefined);
      const saved =
        operation === "create"
          ? await service.create(scope, input)
          : await service.saveCopy(scope, {
              ...input,
              ...sourceRequest,
              revision: opened.revision,
            });
      expect(saved.outcome).toBe("unconfirmed");
      expect(service.pendingCreation(scope, "destination")).toBe(
        operation === "create" ? input.operationId : undefined,
      );
      if (operation === "create") {
        grants.set("destination", { ...folder, generation: 2 });
        expect(service.pendingCreation(scope, "destination")).toBeUndefined();
        expect(await service.reconcile(scope, request)).toEqual({ outcome: "refused" });
        grants.set("destination", folder);
      } else {
        // An unrelated registration is still barred from writing the same
        // source. It cannot inspect this operation, even after a host restart.
        grants.set("other", { ...original, connectionId: randomUUID(), registration: "other" });
        const other = { ...sourceRequest, opaqueRef: "other" };
        for (const host of [service, createCloudDocumentOperations({ ...options, journal })]) {
          const viewed = await host.open(scope, other);
          expect(viewed).toMatchObject({ outcome: "opened", canCopy: false });
          expect(viewed).not.toHaveProperty("draft");
          expect(viewed).not.toHaveProperty("pendingOperationId");
          expect(await host.reconcile(scope, other)).toEqual({ outcome: "refused" });
        }
        // Reconnecting retires every handle of this Picker connection.
        grants.clear();
        request = { ...request, opaqueRef: "fresh-destination" };
        sourceRequest = { ...sourceRequest, opaqueRef: "fresh-original" };
        const renewal = { generation: 2, connectionId: randomUUID() };
        const target = { ...folder, ...renewal };
        grants.set(sourceRequest.opaqueRef, { ...original, ...renewal });
        expect(await service.open(scope, sourceRequest)).toMatchObject({
          pendingOperationId: input.operationId,
          draft: { operationId: input.operationId, outcome: "unconfirmed" },
        });
        read.mockClear();
        expect(await service.reconcile(scope, sourceRequest)).toEqual({ outcome: "refused" });
        for (const wrong of [
          { ...target, generation: 1 },
          { ...target, connectionId: randomUUID() },
          { ...target, registration: "other" },
          { ...target, permission: "read-only" as const },
          { ...target, source: { ...folder.source, account: "another" } },
          { ...target, source: { ...folder.source, item: "root" } },
        ]) {
          grants.set(request.opaqueRef, wrong);
          expect(await service.reconcile(scope, sourceRequest)).toEqual({ outcome: "refused" });
          expect(await service.reconcile(scope, request)).toEqual({ outcome: "refused" });
        }
        grants.set(request.opaqueRef, target);
        grants.set("ambiguous", target);
        expect(await service.reconcile(scope, sourceRequest)).toEqual({ outcome: "refused" });
        grants.delete("ambiguous");
        grants.set("created", { ...child, ...renewal });
        expect(await service.reconcile({ ...scope, threadId: randomUUID() }, request)).toEqual({
          outcome: "refused",
        });
        expect(read).not.toHaveBeenCalled();
      }
      read.mockClear();
      const recovered = await service.reconcile(
        scope,
        side === "original" ? sourceRequest : request,
      );
      expect(recovered).toMatchObject({ outcome: "saved", opaqueRef: "created" });
      expect(service.pendingCreation(scope, "destination")).toBeUndefined();
      expect(await service.reconcile(scope, request)).toEqual(recovered);
      expect(await service.reconcile(scope, sourceRequest)).toEqual(
        operation === "copy" ? recovered : { outcome: "refused" },
      );
      grants.delete("created");
      expect(await service.reconcile(scope, request)).toEqual({ outcome: "confirmed", operation });
      expect(read).toHaveBeenCalledTimes(1);
      expect(read.mock.calls[0]?.[0].source).toEqual(child.source);
    });
    read.mockClear();
    await withJournal(directory, async (journal) => {
      const service = createCloudDocumentOperations({ ...options, journal });
      expect(await service.reconcile(scope, request)).toEqual({ outcome: "confirmed", operation });
      if (operation === "copy")
        expect(await service.reconcile(scope, sourceRequest)).toEqual({
          outcome: "confirmed",
          operation,
        });
      const current = grants.get(request.opaqueRef);
      if (!current) throw new Error("Expected the active destination.");
      grants.set(request.opaqueRef, { ...current, generation: current.generation + 1 });
      expect(await service.reconcile(scope, request)).toEqual({ outcome: "refused" });
      expect(read).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledTimes(1);
    });
  },
);
