import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { buildXlsxFixture, buildDocxFixture } from "../preview/previewTestFixtures";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type { CloudDocumentScope } from "./cloudDocumentTypes";
import {
  at,
  book,
  content,
  files,
  graph,
  item,
  mail,
  selected,
  signal,
} from "./graphDocumentAdapter.test-support";

const scope: CloudDocumentScope = {
  mode: "work",
  actor: "person",
  principalId: randomUUID(),
  bindingId: randomUUID(),
  threadId: randomUUID(),
  projectId: randomUUID(),
};
const edit = { kind: "bytes", bytes: book } as const;
const target = { ...selected, condition: "final-etag" } as const;
const operation = { operationId: randomUUID(), authorized: () => true, edit };
const replace = { ...operation, target, kind: "replace", expectedVersion: item.eTag } as const;
const create = {
  ...operation,
  target: files,
  kind: "create",
  name: item.name,
  format: "xlsx",
} as const;
const original = at(mail, { kind: "attachment", message: "m-1", item: "att-1" });
const copy = {
  ...create,
  kind: "copy",
  original: selected,
  expectedVersion: item.eTag,
} as const;

describe("Graph mutation gating", () => {
  it("never dispatches an unverified, session-start-only, revoked, Plan or wildcard replacement", async () => {
    const { adapter, calls } = graph(() => Response.json(item));
    for (const request of [
      { ...replace, target: selected },
      { ...replace, target: { ...target, condition: "session-start" as const } },
      { ...replace, target: { ...target, permission: "read-only" as const } },
      { ...replace, target: { ...target, plan: true } },
      { ...replace, authorized: () => false },
      { ...replace, expectedVersion: "*" },
      { ...replace, expectedVersion: 'W/"1"' },
      { ...replace, edit: { kind: "bytes" as const, bytes: Uint8Array.of(1, 2, 3) } },
    ])
      expect(await adapter.write(request, signal)).toEqual({ outcome: "refused" });
    expect(calls).toHaveLength(0);
  });
  it("preserves a collaborator's revision before and during the conditional PUT", async () => {
    const stale = graph(() => Response.json({ ...item, eTag: '"2"' }));
    expect(await stale.adapter.write(replace, signal)).toEqual({ outcome: "conflict" });
    expect(stale.calls.map((c) => c.method)).toEqual(["GET"]);
    const raced = graph((_, index) =>
      index === 0 ? Response.json(item) : new Response(null, { status: 412 }),
    );
    expect(await raced.adapter.write(replace, signal)).toEqual({ outcome: "conflict" });
    expect(raced.calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
    expect(raced.calls[1]?.headers.get("If-Match")).toBe(item.eTag);
    expect(raced.calls[1]?.url).toBe(
      "https://graph.microsoft.com/v1.0/drives/b!work/items/book!1/content",
    );
  });
  it("accepts only a changed same-item ETag under a proven final condition", async () => {
    const next = { ...item, eTag: '"2"' };
    const { adapter, calls } = graph((_, index) => Response.json(index === 0 ? item : next));
    expect(await adapter.write(replace, signal)).toEqual({
      outcome: "committed",
      source: target.source,
      version: next.eTag,
    });
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    for (const changed of [
      item,
      { ...next, id: "new" },
      { ...next, parentReference: { driveId: "other" } },
      { ...next, eTag: 'W/"bad"' },
    ]) {
      const fixture = graph((_, index) => Response.json(index === 0 ? item : changed));
      expect(await fixture.adapter.write(replace, signal)).toEqual({ outcome: "unconfirmed" });
    }
  });
  it("rechecks authority after token waits and after receiving the upload reply", async () => {
    let allowed = true;
    const pre = graph(
      () => Response.json(item),
      () => {
        allowed = false;
        return true;
      },
    );
    expect(await pre.adapter.write({ ...create, authorized: () => allowed }, signal)).toEqual({
      outcome: "refused",
    });
    expect(pre.calls).toHaveLength(0);
    allowed = true;
    const post = graph(
      () => {
        allowed = false;
        return Response.json(item, { status: 201 });
      },
      () => allowed,
    );
    expect(await post.adapter.write(create, signal)).toEqual({ outcome: "unconfirmed" });
    expect(post.calls).toHaveLength(1);
  });
  it("discards the exact grant on Graph 401 but retains it on a temporary transfer 401", async () => {
    const denied = graph(() => new Response(null, { status: 401 }));
    expect(await denied.adapter.read(original, undefined, signal)).toBeUndefined();
    expect(denied.retired).toEqual([original]);
    const transfer = graph((_, i) =>
      i === 0
        ? Response.json(item)
        : i === 1
          ? Response.redirect("https://example-my.sharepoint.com/download", 302)
          : new Response(null, { status: 401 }),
    );
    expect(await transfer.adapter.read(target, undefined, signal)).toBeUndefined();
    expect(transfer.retired).toEqual([]);
  });
  it("requires an explicitly writable destination, safe single name and matching verified Office package", async () => {
    const { adapter, calls } = graph(() => Response.json(item, { status: 201 }));
    for (const change of [
      { name: "../Budget.xlsx" },
      { name: "Book%2Fx.xlsx" },
      { name: "other.docx" },
      { name: "Book.xlsx?replace" },
      { target: { ...files, exclusiveCreate: false } },
      { target: mail },
      { target: { ...files, plan: true } },
      { edit: { ...edit, bytes: buildDocxFixture(["Not a workbook"]) } },
    ]) {
      expect(await adapter.write({ ...create, ...change }, signal)).toEqual({ outcome: "refused" });
    }
    expect(calls).toHaveLength(0);
  });
  it("requires the selected source and a fresh strong ETag before uploading a copy", async () => {
    const denied = graph(
      () => Response.json(item),
      (access) => access.source.item !== selected.source.item,
    );
    expect(await denied.adapter.write(copy, signal)).toEqual({ outcome: "refused" });
    expect(denied.calls).toHaveLength(0);
    for (const metadata of [
      { ...item, id: "other" },
      { ...item, parentReference: { ...item.parentReference, driveId: "other" } },
      { ...item, eTag: 'W/"1"' },
    ]) {
      const invalid = graph(() => Response.json(metadata));
      expect(await invalid.adapter.write(copy, signal)).toEqual({ outcome: "refused" });
      expect(invalid.calls.map((c) => c.method)).toEqual(["GET"]);
    }
    let live = true;
    const revoked = graph(() => {
      live = false;
      return Response.json(item);
    });
    expect(await revoked.adapter.write({ ...copy, authorized: () => live }, signal)).toEqual({
      outcome: "refused",
    });
    expect(revoked.calls.map((c) => c.method)).toEqual(["GET"]);
  });
  it.each([409, 412])(
    "leaves both files untouched on an exclusive copy conflict (%i)",
    async (status) => {
      const conflict = graph((req) =>
        req.method === "GET" ? Response.json(item) : new Response(null, { status }),
      );
      expect(await conflict.adapter.write(copy, signal)).toEqual({ outcome: "conflict" });
      expect(conflict.calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
      expect(conflict.calls[0]?.url).toContain("/drives/b!work/items/book!1?");
      expect(conflict.calls[1]?.headers.has("If-Match")).toBe(false);
      expect(conflict.calls[1]?.url).toContain(
        ":/Budget.xlsx:/content?@microsoft.graph.conflictBehavior=fail",
      );
    },
  );
});

function serviceWithGraph(reply: Parameters<typeof graph>[0]) {
  const { adapter, calls } = graph(reply);
  const refs = new Map([
    ["destination", files],
    ["attachment", original],
  ]);
  let pending: string | undefined;
  const service = createCloudDocumentOperations({
    adapter,
    authorize: (_scope, ref) => refs.get(ref),
    issueRef: (_scope, _parent, child) => {
      refs.set("created", {
        ...files,
        source: child.source,
        condition: child.condition,
        exclusiveCreate: child.exclusiveCreate,
      });
      return "created";
    },
    journal: {
      claim: ({ operationId }) => {
        pending = operationId;
        return true;
      },
      pending: () => pending,
      finish: (_source, _operation, outcome) => {
        if (outcome !== "unconfirmed") pending = undefined;
      },
    },
  });
  return { service, calls, uploads: () => calls.filter((c) => c.method === "PUT") };
}
const destination = {
  destinationRef: "destination",
  name: item.name,
  format: "xlsx",
  operationId: randomUUID(),
  edit,
} as const;

describe("authorized read-back through the document service", () => {
  it("makes an exclusive copy from Mail only on request and reopens it under the selected Files authority", async () => {
    const { service, calls, uploads } = serviceWithGraph((req) => {
      if (req.url.endsWith("/$value") || req.url.endsWith("/content")) return content();
      if (req.url.includes("/me/messages/"))
        return Response.json({
          id: original.source.item,
          size: book.length,
          "@odata.type": "#microsoft.graph.fileAttachment",
        });
      return Response.json(item, { status: req.method === "PUT" ? 201 : 200 });
    });
    const opened = await service.open(scope, { opaqueRef: "attachment" });
    if (opened.outcome !== "opened") throw new Error("Expected readable attachment");
    expect(opened).toMatchObject({ canSave: false, canCopy: true, copyFormat: "xlsx" });
    expect(uploads()).toHaveLength(0);
    const result = await service.saveCopy(scope, {
      ...destination,
      opaqueRef: "attachment",
      revision: opened.revision,
    });
    expect(result).toMatchObject({ outcome: "saved", opaqueRef: "created" });
    expect(uploads()).toHaveLength(1);
    expect(uploads()[0]?.headers.get("authorization")).toBe("Bearer fixture-onedrive");
    expect(Buffer.from((await uploads()[0]?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(
      Buffer.from(book),
    );
    expect(calls.at(-1)?.url).toContain("/drives/b!work/items/book!1?");
  });
  it.each([
    "lost response",
    "mistaken 200",
    "changed name",
    "wrong parent",
    "read-back version",
    "read-back content",
  ])("keeps a create unconfirmed without replay on %s", async (issue) => {
    const { service, uploads } = serviceWithGraph((req) => {
      if (req.method === "PUT") {
        if (issue === "lost response") throw new Error("sensitive diagnostics");
        if (issue === "mistaken 200") return Response.json(item);
        const created =
          issue === "wrong parent"
            ? { ...item, parentReference: { ...item.parentReference, id: "other" } }
            : issue === "changed name"
              ? { ...item, name: "Other.xlsx" }
              : item;
        return Response.json(created, { status: 201 });
      }
      if (req.url.endsWith("/content"))
        return content(
          issue === "read-back content" ? buildXlsxFixture([["February", "30"]]) : book,
        );
      return Response.json(issue === "read-back version" ? { ...item, eTag: '"other"' } : item);
    });
    expect(await service.create(scope, destination)).toEqual({ outcome: "unconfirmed" });
    expect(await service.create(scope, { ...destination, operationId: randomUUID() })).toEqual({
      outcome: "refused",
    });
    expect(uploads()).toHaveLength(1);
  });
});
