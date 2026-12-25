import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { buildXlsxFixture } from "../preview/previewTestFixtures";
import { sourceKey } from "./cloudDocumentAuthority";
import { withJournal } from "./cloudDocumentJournal.test-support";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentAccess,
  CloudDocumentJournal,
  CloudDocumentScope,
} from "./cloudDocumentTypes";
import { book, content, files, graph, item, selected } from "./graphDocumentAdapter.test-support";

it.each([
  ["work", "before save"],
  ["code", "before upload"],
  ["work", "destination collision"],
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
  const collision = timing === "destination collision";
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

    copyName = "Another.xlsx";
    expect(
      await service.saveCopy(scope, {
        ...command,
        operationId: randomUUID(),
        name: copyName,
        revision: reopened.revision,
        edit: { kind: "bytes", bytes },
      }),
    ).toMatchObject({ outcome: "saved", opaqueRef: "created" });
    expect(uploads()).toHaveLength(collision ? 2 : 1);
    const uploaded = uploads().at(-1);
    expect(uploaded?.url).toContain(
      ":/Another.xlsx:/content?@microsoft.graph.conflictBehavior=fail",
    );
    expect(await uploaded?.arrayBuffer()).toEqual(new Uint8Array(bytes).buffer);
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

it.each([
  ["GET", "original"],
  ["GET", "destination"],
  ["GET", "timeout"],
  ["PUT", "original"],
  ["PUT", "timeout"],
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
  const targetKey = sourceKey(files.source);
  const originalKey = sourceKey(original.source);
  await withJournal(directory, async (journal) => {
    const started = Promise.withResolvers<Request>();
    const late = Promise.withResolvers<Response>();
    const { adapter, calls } = graph((request) => {
      // Only interrupt the adapter after the host's baseline and journal claim.
      if (request.method === method && journal.pending(targetKey) === operationId) {
        started.resolve(request);
        if (loss === "timeout") return late.promise;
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
      if (loss === "timeout") {
        await vi.advanceTimersByTimeAsync(30_000);
        expect(request.signal.aborted).toBe(true);
      }
      expect(await saving).toEqual({ outcome: sent ? "unconfirmed" : "refused" });
      late.resolve(Response.json(item));
      await vi.advanceTimersByTimeAsync(0);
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
