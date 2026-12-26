import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { buildDocxFixture, buildXlsxFixture } from "../preview/previewTestFixtures";
import { sourceKey } from "./cloudDocumentAuthority";
import { withJournal } from "./cloudDocumentJournal.test-support";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentAccess,
  CloudDocumentJournal,
  CloudDocumentScope,
} from "./cloudDocumentTypes";
import {
  at,
  book,
  content,
  files,
  graph,
  item,
  selected,
} from "./graphDocumentAdapter.test-support";

it.each([
  ["work", "before save"],
  ["code", "before upload"],
  ["work", "destination collision"],
  ["code", "destination collision with a later format change"],
] as const)("handles a OneDrive conflict in %s (%s) without replay", async (mode, timing) => {
  const directory = await mkdtemp(join(tmpdir(), "octant-onedrive-copy-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const scope: CloudDocumentScope = {
    mode,
    actor: "person",
    principalId: randomUUID(),
    projectId: randomUUID(),
    threadId: randomUUID(),
    bindingId: randomUUID(),
  };
  const source = {
    ...selected,
    permission: "read-only",
    exclusiveCreate: false,
  } as const;
  const grants = new Map<string, CloudDocumentAccess>([
    ["original", source],
    ["destination", files],
  ]);
  const collision = timing.startsWith("destination collision");
  const updated = buildXlsxFixture([["Collaborator", "26"]]);
  let bytes = book;
  let version = item.eTag;
  let copyName = item.name;
  const changeSource = () => {
    version = '"private-new-version"';
    // A metadata change alone invalidates the observed version.
    if (timing === "before save") bytes = updated;
  };
  const { adapter, calls } = graph((request) => {
    const created = { ...item, id: "created", name: copyName, size: bytes.length, eTag: '"new"' };
    if (request.method === "PUT")
      return copyName === item.name
        ? new Response("private-provider-error", { status: 409 })
        : Response.json(created, { status: 201 });
    if (request.url.endsWith("/content")) return content(bytes);
    if (request.url.includes("/items/created?")) return Response.json(created);
    return Response.json({ ...item, size: bytes.length, eTag: version });
  });
  const uploads = () => calls.filter((request) => request.method === "PUT");
  const host = (journal: CloudDocumentJournal) =>
    createCloudDocumentOperations({
      adapter,
      journal,
      authorize: (_scope, ref) => grants.get(ref),
      copyRefs: () => grants,
      authorizeDispatch: async () => {
        if (timing === "before upload") changeSource();
        return true;
      },
      issueRef: (_scope, _ref, child) => {
        grants.set("created", { ...source, source: child.source });
        return "created";
      },
    });
  const operationId = randomUUID();
  const check = { operationId, opaqueRef: "original" };
  const peer = { operationId, opaqueRef: "destination" };
  await withJournal(directory, async (journal, records) => {
    const service = host(journal);
    const opened = await service.open(scope, check);
    if (opened.outcome !== "opened") throw new Error("Expected the original workbook.");
    expect(opened).toMatchObject({ canCopy: true, canSave: false, copyFormat: "xlsx" });
    const command = {
      ...check,
      revision: opened.revision,
      destinationRef: peer.opaqueRef,
      name: copyName,
      format: "xlsx",
      edit: { kind: "bytes", bytes: book },
    } as const;
    if (timing === "before save") changeSource();
    expect(await service.saveCopy(scope, command)).toEqual({ outcome: "conflict" });
    expect(uploads()).toHaveLength(collision ? 1 : 0);
    if (timing === "before save") expect(records()).toBe("[]");
    else expect(records()).toContain("conflict");
    const before = calls.length;
    expect(await service.reconcile(scope, peer)).toEqual({ outcome: "conflict" });
    grants.delete("destination");
    expect(await service.reconcile(scope, check)).toEqual({ outcome: "refused" });
    grants.set("destination", files);
    expect(calls).toHaveLength(before);
    const reopened = await service.open(scope, check);
    if (reopened.outcome !== "opened") throw new Error("Expected a fresh workbook.");
    expect(reopened).toMatchObject({
      canCopy: true,
      canSave: false,
      content: { kind: "bytes", bytes },
      draft: {
        operationId,
        outcome: "conflict",
        edit: command.edit,
        revision: opened.revision,
        sourceChanged: !collision,
      },
    });
    expect(JSON.stringify(reopened)).not.toMatch(/private-|fixture-|book!1/);
    expect(uploads()).toHaveLength(collision ? 1 : 0);

    const changedFormat = timing === "destination collision with a later format change";
    if (changedFormat) {
      bytes = buildDocxFixture(["Later document"]);
      version = '"word"';
    }
    const latest = changedFormat ? await service.open(scope, check) : reopened;
    if (latest.outcome !== "opened") throw new Error("Expected the current document.");
    const format = changedFormat ? "docx" : "xlsx";
    copyName = "Another." + format;
    const checkCopyId = randomUUID();
    expect(
      await service.saveCopy(scope, {
        ...command,
        operationId: checkCopyId,
        name: copyName,
        revision: latest.revision,
        format,
        edit: { kind: "bytes", bytes },
      }),
    ).toMatchObject({ outcome: "saved", opaqueRef: "created" });
    expect(uploads()).toHaveLength(collision ? 2 : 1);
    const uploaded = uploads().at(-1);
    expect(uploaded?.url).toContain(
      ":/" + copyName + ":/content?@microsoft.graph.conflictBehavior=fail",
    );
    expect(await uploaded?.arrayBuffer()).toEqual(new Uint8Array(bytes).buffer);

    if (collision) {
      // The upload succeeded but its reply was lost. The same item now holds
      // an unsupported file, and opening it alone must not reveal a receipt.
      bytes = book.slice(0, 1);
      version = '"different"';
      const checking = { opaqueRef: "original", checkCopyId };
      const ordinary = await service.open(scope, { opaqueRef: "original" });
      expect(ordinary).not.toHaveProperty("pendingOperationId");
      if (changedFormat)
        expect(ordinary).toMatchObject({ draft: { operationId, outcome: "conflict" } });
      const result = await service.open(scope, checking);
      expect(result).toMatchObject({
        outcome: "opened",
        canCopy: false,
        pendingOperationId: checkCopyId,
        content: { kind: "bytes", bytes },
      });
      expect(result).not.toHaveProperty("draft");
      expect(
        await service.reconcile(scope, { opaqueRef: "original", operationId: checkCopyId }),
      ).toMatchObject({ outcome: "saved" });
      expect(journal.pending(sourceKey(source.source))).toBeUndefined();
      expect(await service.open({ ...scope, threadId: randomUUID() }, checking)).not.toHaveProperty(
        "pendingOperationId",
      );
      grants.delete("destination");
      expect(await service.open(scope, checking)).not.toHaveProperty("pendingOperationId");
      grants.set("destination", files);
      expect(uploads()).toHaveLength(2);
    }
  });
  const count = calls.length;
  await withJournal(directory, async (journal, records) => {
    const restarted = host(journal);
    const expected = { outcome: timing === "before save" ? "refused" : "conflict" };
    for (const end of [check, peer])
      expect(await restarted.reconcile(scope, end)).toEqual(expected);
    grants.delete("original");
    expect(await restarted.reconcile(scope, peer)).toEqual({ outcome: "refused" });
    grants.set("original", source);
    grants.delete("destination");
    expect(await restarted.reconcile(scope, check)).toEqual({ outcome: "refused" });
    expect(records()).not.toMatch(/private-|fixture-|book!1|Budget|Another|work-user/);
  });
  expect(calls).toHaveLength(count);
});

it.each(["baseline", "read-back"] as const)(
  "ignores a late OneDrive 401 after the other grant retires during the %s",
  async (stage) => {
    const directory = await mkdtemp(join(tmpdir(), "octant-onedrive-grants-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const scope: CloudDocumentScope = {
      mode: "work",
      actor: "person",
      principalId: randomUUID(),
      projectId: randomUUID(),
      threadId: randomUUID(),
      bindingId: randomUUID(),
    };
    const original = { ...selected, connectionId: randomUUID(), permission: "read-only" } as const;
    const grants = new Map<string, CloudDocumentAccess>([
      ["original", original],
      ["destination", files],
    ]);
    const operationId = randomUUID();
    const sent = stage === "read-back";
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    let copying = false;
    const { adapter, calls, retired } = graph((request) => {
      if (request.method === "PUT")
        return Response.json({ ...item, id: "created", eTag: '"new"' }, { status: 201 });
      if (copying && (!sent || request.url.includes("/items/created?"))) {
        started.resolve();
        return response.promise;
      }
      return request.url.endsWith("/content") ? content() : Response.json(item);
    });
    await withJournal(directory, async (journal) => {
      const service = createCloudDocumentOperations({
        adapter,
        journal,
        authorize: (_scope, ref) => grants.get(ref),
        copyRefs: () => grants,
        issueRef: (_scope, _ref, child) => {
          grants.set("created", { ...files, source: child.source });
          return "created";
        },
      });
      const opened = await service.open(scope, { opaqueRef: "original" });
      if (opened.outcome !== "opened") throw new Error("Expected the original workbook.");
      copying = true;
      const saving = service.saveCopy(scope, {
        operationId,
        opaqueRef: "original",
        revision: opened.revision,
        destinationRef: "destination",
        name: item.name,
        format: "xlsx",
        edit: { kind: "bytes", bytes: book },
      });
      await started.promise;
      grants.delete(sent ? "original" : "destination");
      response.resolve(new Response(null, { status: 401 }));
      expect(await saving).toEqual({ outcome: sent ? "unconfirmed" : "refused" });
      expect(retired).toEqual([]);
      expect(calls.filter((call) => call.method === "PUT")).toHaveLength(sent ? 1 : 0);
      for (const access of [original, files])
        expect(journal.pending(sourceKey(access.source))).toBe(sent ? operationId : undefined);
    });
  },
);

it.each([
  ["GET", "original"],
  ["GET", "destination"],
  ["GET", "timeout"],
  ["GET", "late 401"],
  ["PUT", "original"],
  ["PUT", "timeout"],
  ["PUT", "late 401"],
] as const)("settles both copy claims after a final %s interruption (%s)", async (method, loss) => {
  const directory = await mkdtemp(join(tmpdir(), "octant-onedrive-interrupted-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const scope: CloudDocumentScope = {
    mode: "code",
    actor: "person",
    principalId: randomUUID(),
    projectId: randomUUID(),
    threadId: randomUUID(),
    bindingId: randomUUID(),
  };
  const original = { ...selected, connectionId: randomUUID(), permission: "read-only" } as const;
  const grants = new Map<string, CloudDocumentAccess>([
    ["original", original],
    ["destination", files],
  ]);
  const operationId = randomUUID();
  const sent = method === "PUT";
  const timedOut = loss === "timeout" || loss === "late 401";
  const targetKey = sourceKey(files.source);
  const originalKey = sourceKey(original.source);
  await withJournal(directory, async (journal) => {
    const started = Promise.withResolvers<Request>();
    const late = Promise.withResolvers<Response>();
    const { adapter, calls, retired } = graph((request) => {
      // Only interrupt the adapter after the host's baseline and journal claim.
      if (request.method === method && journal.pending(targetKey) === operationId) {
        started.resolve(request);
        if (timedOut) return late.promise;
        grants.delete(loss);
      }
      if (request.method === "PUT") return new Response(null, { status: 409 });
      return request.url.endsWith("/content") ? content() : Response.json(item);
    });
    const uploads = () => calls.filter((request) => request.method === "PUT");
    const service = createCloudDocumentOperations({
      adapter,
      journal,
      authorize: (_scope, ref) => grants.get(ref),
      copyRefs: () => grants,
    });
    const opened = await service.open(scope, { opaqueRef: "original" });
    if (opened.outcome !== "opened") throw new Error("Expected the original workbook.");
    const command = {
      operationId,
      opaqueRef: "original",
      revision: opened.revision,
      destinationRef: "destination",
      name: item.name,
      format: "xlsx",
      edit: { kind: "bytes", bytes: book },
    } as const;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const saving = service.saveCopy(scope, command);
      const request = await started.promise;
      if (timedOut) {
        await vi.advanceTimersByTimeAsync(30_000);
        expect(request.signal.aborted).toBe(true);
      }
      expect(await saving).toEqual({ outcome: sent ? "unconfirmed" : "refused" });
      late.resolve(loss === "late 401" ? new Response(null, { status: 401 }) : Response.json(item));
      await vi.advanceTimersByTimeAsync(0);
      expect(retired).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
    expect(uploads()).toHaveLength(sent ? 1 : 0);
    for (const key of [originalKey, targetKey])
      expect(journal.pending(key)).toBe(sent ? operationId : undefined);
    grants.set("original", original);
    grants.set("destination", files);
    expect(await service.reconcile(scope, command)).toEqual(
      sent ? { outcome: "unconfirmed" } : { outcome: "write-refused", operation: "copy" },
    );
    expect(uploads()).toHaveLength(sent ? 1 : 0);
    // An explicit new attempt reaches the exclusive PUT only after a proven refusal.
    expect(await service.saveCopy(scope, { ...command, operationId: randomUUID() })).toEqual({
      outcome: sent ? "refused" : "conflict",
    });
    expect(uploads()).toHaveLength(1);
  });
});

it.each([
  ["work", "destination"],
  ["code", "original"],
] as const)(
  "keeps a late OneDrive copy private in %s after switching the %s account",
  async (mode, lost) => {
    const directory = await mkdtemp(join(tmpdir(), "octant-onedrive-recovery-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const scope: CloudDocumentScope = {
      mode,
      actor: "person",
      principalId: randomUUID(),
      projectId: randomUUID(),
      threadId: randomUUID(),
      bindingId: randomUUID(),
    };
    const original = {
      ...selected,
      connectionId: randomUUID(),
      registration: "files-reader",
      permission: "read-only",
      exclusiveCreate: false,
    } as const;
    const destination = { ...files, registration: "files-writer" };
    const grants = new Map<string, CloudDocumentAccess>([
      ["original", original],
      ["destination", destination],
    ]);
    const expected = lost === "original" ? original : destination;
    const operationId = randomUUID();
    const source = { opaqueRef: "original", operationId };
    const target = { opaqueRef: "destination", operationId };
    const remaining = lost === "original" ? target : source;
    const edit = { kind: "bytes", bytes: buildXlsxFixture([["Private proposal", "42"]]) } as const;
    const name = "Private-copy.xlsx";
    const started = Promise.withResolvers<void>();
    const late = Promise.withResolvers<Response>();
    const issueRef = vi.fn(() => "created");
    const { adapter, calls } = graph((request) => {
      if (request.method === "PUT") {
        started.resolve();
        return late.promise;
      }
      return request.url.endsWith("/content") ? content() : Response.json(item);
    });
    const host = (journal: CloudDocumentJournal) =>
      createCloudDocumentOperations({
        adapter,
        journal,
        issueRef,
        authorize: (_scope, ref) => grants.get(ref),
        copyRefs: () => grants,
      });
    const copy = {
      ...source,
      destinationRef: target.opaqueRef,
      name,
      format: "xlsx",
      edit,
    } as const;
    let stored = "";
    await withJournal(directory, async (journal, records) => {
      const service = host(journal);
      const opened = await service.open(scope, source);
      if (opened.outcome !== "opened") throw new Error("Expected the original workbook.");
      const saving = service.saveCopy(scope, { ...copy, revision: opened.revision });
      await started.promise;
      const checking = service.reconcile(scope, remaining);
      grants.set(lost, at({ ...expected, connectionId: randomUUID() }, { account: "other-user" }));
      late.resolve(
        Response.json({ ...item, id: "created", name, size: edit.bytes.length }, { status: 201 }),
      );
      expect(await saving).toEqual({ outcome: "unconfirmed" });
      expect(await checking).toEqual({ outcome: "refused" });
      expect(calls.at(-1)?.method).toBe("PUT");
      expect(calls.at(-1)?.url).toContain(
        ":/Private-copy.xlsx:/content?@microsoft.graph.conflictBehavior=fail",
      );

      const hidden = await service.open(scope, source);
      if (hidden.outcome !== "opened") throw new Error("Expected a readable workbook.");
      expect(hidden.content).toEqual({ kind: "bytes", bytes: book });
      expect(hidden).not.toHaveProperty("pendingOperationId");
      expect(hidden).not.toHaveProperty("draft");
      expect(service.draft(scope, source)).toBeUndefined();
      // The unchanged side still blocks a new copy, even under a new operation ID.
      const before = calls.length;
      expect(
        await service.saveCopy(scope, {
          ...copy,
          revision: hidden.revision,
          operationId: randomUUID(),
        }),
      ).toEqual({ outcome: "refused" });
      expect(await service.reconcile(scope, remaining)).toEqual({ outcome: "refused" });
      expect(calls).toHaveLength(before);
      grants.set(lost, expected);
      expect(await service.open(scope, source)).toMatchObject({
        canCopy: false,
        pendingOperationId: operationId,
        draft: { operationId, outcome: "unconfirmed", edit },
      });
      expect(await service.reconcile(scope, remaining)).toEqual({ outcome: "unconfirmed" });
      stored = records();
      expect(stored).not.toMatch(/Private|fixture-|book!1|Budget|work-user|other-user|b!work/);
      expect(stored).not.toContain(Buffer.from(edit.bytes).toString("base64"));
      const event = expect.objectContaining({
        aggregate_type: "cloud-document-operation",
        correlation_id: operationId,
      });
      expect(JSON.parse(stored)).toEqual([event, event, event]);
    });

    grants.delete(lost);
    await withJournal(directory, async (journal, records) => {
      const restarted = host(journal);
      for (const access of [original, destination])
        expect(journal.pending(sourceKey(access.source))).toBe(operationId);
      expect(await restarted.reconcile(scope, remaining)).toEqual({ outcome: "refused" });
      const hidden = await restarted.open(scope, source);
      if (lost === "original") expect(hidden).toEqual({ outcome: "refused" });
      else expect(hidden).toMatchObject({ outcome: "opened", canCopy: false, canSave: false });
      expect(hidden).not.toHaveProperty("pendingOperationId");
      expect(hidden).not.toHaveProperty("draft");

      grants.set(lost, expected);
      const reopened = await restarted.open(scope, source);
      if (reopened.outcome !== "opened") throw new Error("Expected the original workbook.");
      expect(reopened).toMatchObject({
        pendingOperationId: operationId,
        canCopy: false,
        canSave: false,
      });
      expect(reopened).not.toHaveProperty("draft");
      const before = calls.length;
      for (const end of [source, target])
        expect(await restarted.reconcile(scope, end)).toEqual({ outcome: "unconfirmed" });
      expect(
        await restarted.saveCopy(scope, {
          ...copy,
          revision: reopened.revision,
          operationId: randomUUID(),
        }),
      ).toEqual({ outcome: "refused" });
      expect(calls).toHaveLength(before);
      expect(records()).toBe(stored);
    });
    expect(calls.filter((request) => request.method === "PUT")).toHaveLength(1);
    expect(issueRef).not.toHaveBeenCalled();
  },
);
