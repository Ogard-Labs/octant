import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentAccess,
  CloudDocumentAdapter,
  CloudDocumentEdit,
  CloudDocumentScope,
  CloudDocumentSource,
} from "./cloudDocumentTypes";

const scope: CloudDocumentScope = {
  actor: "person",
  mode: "work",
  principalId: randomUUID(),
  threadId: randomUUID(),
  projectId: randomUUID(),
  bindingId: randomUUID(),
};
const file = { kind: "bytes", bytes: Uint8Array.of(1, 2, 3) } as const;
const formula = { kind: "formula", anchor: "Budget!A1", text: "=1+2" } as const;

function copyFixture(edit: CloudDocumentEdit = file) {
  const office = edit.kind === "bytes";
  const native = edit.kind === "paragraph" ? "docs" : edit.kind === "shape" ? "slides" : "sheets";
  const original: CloudDocumentSource = office
    ? {
        route: "microsoft",
        service: "outlook",
        mailbox: "Exchange Online",
        tenant: "org",
        account: "employee",
        item: "attached-file",
        kind: "attachment",
        message: "message-5",
      }
    : {
        route: "personal",
        service: native,
        account: "owner",
        kind: "document",
        item: "spreadsheet",
      };
  const folder: CloudDocumentSource = office
    ? {
        route: "microsoft",
        service: "onedrive",
        tenant: "personal",
        account: "home",
        drive: "books",
        item: "folder-a",
        kind: "folder",
      }
    : { route: "personal", service: "drive", account: "owner", kind: "folder", item: "new" };
  const target: CloudDocumentAccess = {
    source: folder,
    permission: "read-write",
    connectionId: randomUUID(),
    generation: 1,
    condition: "none",
    exclusiveCreate: true,
    plan: false,
  };
  const grants = new Map<string, CloudDocumentAccess>([
    [
      "input",
      {
        ...target,
        connectionId: randomUUID(),
        source: original,
        permission: "read-only",
        exclusiveCreate: false,
      },
    ],
    ["destination", target],
  ]);
  const source = {
    ...folder,
    kind: "document",
    service: office ? "onedrive" : native,
    item: "new-id",
  } as const;
  const created = {
    source,
    title: "Budget",
    canWrite: true,
    condition: "none",
    exclusiveCreate: false,
  } as const;
  const receipt = {
    outcome: "committed",
    source,
    version: '"v2"',
    created,
    parentItem: folder.item,
  } as const;
  const read = vi.fn<CloudDocumentAdapter["read"]>(async (access) => ({
    source: access.source,
    version: access.source.item === source.item ? receipt.version : '"v1"',
    content:
      access.source.item === original.item && edit.kind !== "bytes"
        ? { ...edit, text: "Previous" }
        : edit,
    ...(office ? { copyFormat: "xlsx" } : {}),
  }));
  const write = vi.fn<CloudDocumentAdapter["write"]>(async () => receipt);
  const issueRef = vi.fn(() => {
    grants.set("created", { ...target, source });
    return "created";
  });
  let pending: string | undefined;
  const service = createCloudDocumentOperations({
    authorize: (_scope, ref) => grants.get(ref),
    issueRef,
    adapter: { read, write },
    journal: {
      claim: ({ operationId }) => {
        pending = operationId;
        return true;
      },
      finish: (_key, _id, outcome) => {
        if (outcome !== "unconfirmed") pending = undefined;
      },
      pending: () => pending,
    },
  });
  const destination = {
    operationId: randomUUID(),
    destinationRef: "destination",
    name: office ? "Budget.xlsx" : "Budget",
    format: office ? ("xlsx" as const) : native,
    edit,
  } as const;
  async function prepare() {
    const opened = await service.open(scope, { opaqueRef: "input" });
    if (opened.outcome !== "opened") throw new Error("Expected a readable selection.");
    return { ...destination, opaqueRef: "input", revision: opened.revision };
  }
  return {
    prepare,
    read,
    write,
    service,
    grants,
    destination,
    target,
    issueRef,
    receipt,
    original,
  };
}

describe("exclusive creation and explicit Save a copy", () => {
  it.each([file, formula])(
    "creates a distinct authorized $kind copy and reads it back",
    async (edit) => {
      const copy = copyFixture(edit);
      const command = await copy.prepare();
      expect(await copy.service.save(scope, command)).toEqual({ outcome: "refused" });
      expect(await copy.service.saveCopy(scope, command)).toMatchObject({
        outcome: "saved",
        opaqueRef: "created",
      });
      expect(copy.write).toHaveBeenCalledTimes(1);
      expect(copy.write.mock.calls[0]?.[0]).toMatchObject({
        kind: "copy",
        original: { source: copy.original },
        target: copy.target,
        expectedVersion: '"v1"',
        edit,
      });
      expect(copy.read.mock.calls.at(-1)?.[0].source.item).toBe("new-id");
    },
  );
  it("cannot change an attachment, infer its format, or rely on Mail to authorize Files", async () => {
    const copy = copyFixture();
    const command = await copy.prepare();
    for (const input of [
      { ...command, edit: { kind: "bytes" as const, bytes: Uint8Array.of(9) } },
      { ...command, format: "pptx" as const },
      { ...command, name: "../outside.xlsx" },
    ]) {
      expect(await copy.service.saveCopy(scope, input)).toEqual({ outcome: "refused" });
    }
    copy.grants.delete("destination");
    expect(await copy.service.saveCopy(scope, command)).toEqual({ outcome: "refused" });
    expect(copy.write).not.toHaveBeenCalled();
  });
  it("rejects stale source or destination access during copy preparation", async () => {
    for (const ref of ["input", "destination"]) {
      const copy = copyFixture();
      const command = await copy.prepare();
      copy.read.mockImplementationOnce(async () => {
        copy.grants.delete(ref);
        return { source: copy.original, version: '"v1"', content: file, copyFormat: "xlsx" };
      });
      expect(await copy.service.saveCopy(scope, command)).toEqual({ outcome: "refused" });
      expect(copy.write).not.toHaveBeenCalled();
    }
  });
  it("requires exclusive native creation and rejects unrelated parent receipts", async () => {
    const copy = copyFixture(formula);
    copy.grants.set("destination", { ...copy.target, exclusiveCreate: false });
    expect(await copy.service.create(scope, copy.destination)).toEqual({ outcome: "refused" });
    expect(copy.write).not.toHaveBeenCalled();
    copy.grants.set("destination", copy.target);
    copy.write.mockResolvedValueOnce({ ...copy.receipt, parentItem: "elsewhere" });
    expect(await copy.service.create(scope, copy.destination)).toEqual({ outcome: "unconfirmed" });
    expect(copy.issueRef).not.toHaveBeenCalled();
    expect(
      await copy.service.create(scope, { ...copy.destination, operationId: randomUUID() }),
    ).toEqual({ outcome: "refused" });
    expect(copy.write).toHaveBeenCalledTimes(1);
  });
  it("reconciles a created file through its chosen destination after read-back failed", async () => {
    const copy = copyFixture(formula);
    copy.read.mockRejectedValueOnce(new Error("lost read"));
    expect(await copy.service.create(scope, copy.destination)).toEqual({ outcome: "unconfirmed" });
    const { operationId } = copy.destination;
    expect(await copy.service.reconcile(scope, { operationId, opaqueRef: "input" })).toEqual({
      outcome: "refused",
    });
    expect(
      await copy.service.reconcile(scope, { operationId, opaqueRef: "destination" }),
    ).toMatchObject({ outcome: "saved", opaqueRef: "created" });
    expect(copy.write).toHaveBeenCalledTimes(1);
  });
});

it("reconciles a retained copy from its original ref only while both sides are authorized", async () => {
  const copy = copyFixture(formula);
  const command = await copy.prepare();
  copy.read
    .mockResolvedValueOnce({ source: copy.original, version: '"v1"', content: formula })
    .mockResolvedValueOnce(undefined);
  expect(await copy.service.saveCopy(scope, command)).toEqual({ outcome: "unconfirmed" });
  const source = copy.grants.get("input");
  if (!source) throw new Error("Missing original.");
  copy.grants.set("reopened", { ...source, generation: 2 });
  copy.grants.delete("input");
  const input = { ...command, opaqueRef: "reopened" };
  expect(await copy.service.open(scope, input)).toMatchObject({
    draft: { outcome: "unconfirmed" },
  });
  copy.grants.delete("destination");
  expect(await copy.service.reconcile(scope, input)).toEqual({ outcome: "refused" });
  copy.grants.set("destination", copy.target);
  expect(await copy.service.reconcile(scope, input)).toMatchObject({
    outcome: "saved",
    opaqueRef: "created",
  });
  expect(copy.write).toHaveBeenCalledTimes(1);
});

it.each([
  { kind: "paragraph", anchor: "3", text: "Edited paragraph" },
  { kind: "shape", anchor: "subtitle", text: "Edited shape" },
] as const)("keeps Check result available when the original $kind was removed", async (edit) => {
  const copy = copyFixture(edit);
  const command = await copy.prepare();
  const { opaqueRef, operationId } = command;
  copy.read
    .mockResolvedValueOnce({ source: copy.original, version: '"v1"', content: edit })
    .mockResolvedValueOnce(undefined);
  expect(await copy.service.saveCopy(scope, command)).toEqual({ outcome: "unconfirmed" });
  const remaining = {
    ...edit,
    anchor: edit.kind === "paragraph" ? "1" : "title",
    text: "Other content",
  };
  copy.read.mockClear().mockResolvedValueOnce(undefined);
  expect(await copy.service.open(scope, { opaqueRef, anchor: edit.anchor })).toEqual({
    outcome: "refused",
  });
  expect(copy.read).toHaveBeenCalledTimes(1);
  copy.read.mockResolvedValueOnce(undefined).mockResolvedValueOnce({
    source: copy.original,
    version: '"v3"',
    content: remaining,
  });
  const reopened = await copy.service.open(scope, { opaqueRef });
  expect(reopened).toMatchObject({
    outcome: "opened",
    content: remaining,
    pendingOperationId: operationId,
    canSave: false,
    canCopy: false,
  });
  expect(reopened).not.toHaveProperty("draft");
  expect(copy.service.draft(scope, command)).toMatchObject({ edit });
  expect(await copy.service.reconcile(scope, command)).toMatchObject({
    outcome: "saved",
    opaqueRef: "created",
  });
  expect(copy.write).toHaveBeenCalledTimes(1);
});

it.each([
  formula,
  { kind: "paragraph", anchor: "1", text: "Edit" },
  { kind: "shape", anchor: "title", text: "Edit" },
] as const)("copies $kind changes only at the explicitly compared revision", async (edit) => {
  const copy = copyFixture(edit);
  const command = await copy.prepare();
  copy.write.mockResolvedValueOnce({ outcome: "conflict" });
  expect(await copy.service.saveCopy(scope, command)).toEqual({ outcome: "conflict" });
  const check = { operationId: command.operationId, opaqueRef: command.destinationRef };
  expect(await copy.service.reconcile(scope, check)).toEqual({ outcome: "conflict" });
  const original = copy.grants.get("input");
  if (!original) throw new Error("Missing original.");
  copy.grants.delete("input");
  expect(await copy.service.reconcile(scope, check)).toEqual({ outcome: "refused" });
  copy.grants.set("reopened", { ...original, generation: 2 });
  const newer = {
    source: copy.original,
    version: '"v3"',
    content: { ...edit, text: "Collaborator content" },
  };
  copy.read.mockResolvedValueOnce(newer).mockResolvedValueOnce(newer).mockResolvedValueOnce(newer);
  const reopened = await copy.service.open(scope, { opaqueRef: "reopened" });
  if (reopened.outcome !== "opened" || !reopened.draft)
    throw new Error("Expected a retained proposal.");
  const next = {
    ...command,
    operationId: randomUUID(),
    opaqueRef: "reopened",
    revision: reopened.draft.revision,
  };
  expect(await copy.service.saveCopy(scope, next)).toEqual({ outcome: "conflict" });
  expect(copy.write).toHaveBeenCalledTimes(1);
  expect(copy.service.draft(scope, next)).toMatchObject({ edit, outcome: "conflict" });
  const compared = { ...next, operationId: randomUUID(), revision: reopened.revision };
  expect(await copy.service.saveCopy(scope, compared)).toMatchObject({ outcome: "saved" });
  expect(copy.write.mock.calls.at(-1)?.[0]).toMatchObject({ expectedVersion: '"v3"', edit });
});

it("serializes saves from the same source even to different destination folders", async () => {
  const copy = copyFixture();
  const command = await copy.prepare();
  copy.grants.set("other", {
    ...copy.target,
    source: { ...copy.target.source, item: "other-folder" },
  });
  const gate = Promise.withResolvers<void>();
  copy.read.mockClear();
  copy.read.mockImplementationOnce(async () => {
    await gate.promise;
    return { source: copy.original, version: '"v1"', content: file, copyFormat: "xlsx" };
  });
  copy.write.mockResolvedValueOnce({ outcome: "unconfirmed" });
  const first = copy.service.saveCopy(scope, command);
  const next = copy.service.saveCopy(scope, {
    ...command,
    destinationRef: "other",
    operationId: randomUUID(),
  });
  expect(copy.read).toHaveBeenCalledTimes(1);
  gate.resolve();
  expect(await first).toEqual({ outcome: "unconfirmed" });
  expect(await next).toEqual({ outcome: "refused" });
  expect(copy.write).toHaveBeenCalledTimes(1);
});
