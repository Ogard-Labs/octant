import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { graph } from "../../../../docs/design/fixtures/cloud-document-access.json";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentAccess,
  CloudDocumentAdapter,
  CloudDocumentScope,
  CloudDocumentSource,
} from "./cloudDocumentTypes";

const scope: CloudDocumentScope = {
  mode: "work",
  actor: "person",
  principalId: randomUUID(),
  projectId: randomUUID(),
  threadId: randomUUID(),
  bindingId: randomUUID(),
};
const fixture = graph.find((row) => row.mailboxes);
if (!fixture?.mailboxes || !fixture.message) throw new Error("Missing mailbox fixture.");
const message = fixture.message;
const mailboxAccess = (
  mailbox: NonNullable<typeof fixture.mailboxes>[number],
): CloudDocumentAccess => {
  if (mailbox.service !== "Outlook.com" && mailbox.service !== "Exchange Online")
    throw new Error("Unknown service.");
  return {
    connectionId: randomUUID(),
    generation: 1,
    plan: false,
    permission: "read-only",
    condition: "none",
    exclusiveCreate: false,
    source: {
      route: "microsoft",
      service: "outlook",
      tenant: mailbox.tenant,
      account: mailbox.account,
      mailbox: mailbox.service,
      kind: "folder",
      item: "inbox",
    },
  };
};
const driveAccess: CloudDocumentAccess = {
  connectionId: randomUUID(),
  generation: 1,
  plan: false,
  permission: "read-write",
  condition: "final-etag",
  exclusiveCreate: true,
  source: {
    route: "microsoft",
    service: "onedrive",
    tenant: "org",
    account: "work-user",
    drive: "work",
    item: "root",
    kind: "folder",
  },
};

function browser(access: CloudDocumentAccess) {
  const grants = new Map([["root", access]]);
  const identity = access.source;
  const kind = identity.service === "outlook" ? "message" : "document";
  const source = { ...identity, kind, item: message.id } as const;
  grants.set("child", { ...access, source });
  const row = {
    source,
    title: "Budget",
    canWrite: false,
    condition: "none",
    exclusiveCreate: false,
  } as const;
  const openLink = vi.fn<NonNullable<CloudDocumentAdapter["openLink"]>>(async () => row);
  const browse = vi.fn<NonNullable<CloudDocumentAdapter["browse"]>>(
    async (_grant, _query, continuation) => ({
      source: identity,
      items: [row],
      ...(continuation === undefined ? { continuation: "internal-token" } : {}),
    }),
  );
  const read = vi.fn<CloudDocumentAdapter["read"]>(async () => ({
    source,
    version: "v1",
    content: { kind: "message", text: message.body.content, html: true },
  }));
  const write = vi.fn<CloudDocumentAdapter["write"]>();
  const service = createCloudDocumentOperations({
    authorize: (_scope, ref) => grants.get(ref),
    issueRef: (_scope, _parent, child) =>
      Array.from(grants.entries()).find(
        ([, grant]) => grant.source.item === child.source.item,
      )?.[0],
    adapter: { read, write, browse, openLink },
    journal: { claim: () => false, finish: vi.fn(), pending: () => undefined },
  });
  return { grants, row, source, browse, openLink, read, write, service };
}

const query = { opaqueRef: "root", query: "book" };
describe("authorized cloud browsing", () => {
  for (const mailbox of fixture.mailboxes) {
    it(`opens ${mailbox.service} messages as inert text and separates files from reference attachments`, async () => {
      const mail = mailboxAccess(mailbox);
      const file = browser(mail);
      const opened = await file.service.open(scope, { opaqueRef: "child" });
      expect(opened).toMatchObject({
        outcome: "opened",
        canSave: false,
        canCopy: false,
        content: { kind: "message", text: fixture.expect.text },
      });
      expect(JSON.stringify(opened)).not.toContain("image.invalid");
      const attachment: CloudDocumentSource = {
        ...file.source,
        item: "file-A",
        message: message.id,
        kind: "attachment",
      };
      file.grants.set("attached", { ...mail, source: attachment });
      file.grants.set("link", {
        ...mail,
        source: { ...attachment, item: "link-A", kind: "reference" },
      });
      file.browse.mockResolvedValueOnce({
        source: file.source,
        items: [
          { ...file.row, source: attachment, title: "book.xlsx" },
          {
            ...file.row,
            source: { ...attachment, item: "link-A", kind: "reference" },
            title: "book.xlsx",
          },
        ],
      });
      expect(await file.service.browse(scope, { opaqueRef: "child" })).toMatchObject({
        outcome: "listed",
        items: [{ kind: "attachment" }, { kind: "reference" }],
      });
      expect(await file.service.open(scope, { opaqueRef: "link" })).toEqual({ outcome: "refused" });
      expect(file.read).toHaveBeenCalledTimes(1);
      const content = { kind: "bytes" as const, bytes: Uint8Array.from(fixture.fileBytes ?? []) };
      file.read.mockResolvedValueOnce({ source: attachment, version: "v2", content });
      expect(await file.service.open(scope, { opaqueRef: "attached" })).toMatchObject({
        outcome: "opened",
        canSave: false,
        canCopy: false,
      });
      file.read.mockResolvedValueOnce({
        source: attachment,
        version: "v2",
        content,
        copyFormat: "xlsx",
      });
      expect(await file.service.open(scope, { opaqueRef: "attached" })).toMatchObject({
        outcome: "opened",
        canSave: false,
        canCopy: true,
        copyFormat: "xlsx",
      });
      expect(file.write).not.toHaveBeenCalled();
    });
  }

  it.each([
    driveAccess,
    mailboxAccess(fixture.mailboxes[0] ?? { account: "", tenant: "", service: "" }),
  ])("binds paging to the same service, query, selection and live generation", async (access) => {
    const file = browser(access);
    const first = await file.service.browse(scope, query);
    if (first.outcome !== "listed" || !first.cursor) throw new Error("Missing first page.");
    expect(first.items).toEqual([
      { opaqueRef: "child", title: "Budget", kind: file.row.source.kind },
    ]);
    expect(JSON.stringify(first)).not.toContain("internal-token");
    const next = { ...query, cursor: first.cursor };
    expect(await file.service.browse(scope, { ...next, query: "different" })).toEqual({
      outcome: "refused",
    });
    expect(await file.service.browse({ ...scope, threadId: randomUUID() }, next)).toEqual({
      outcome: "refused",
    });
    expect(file.browse).toHaveBeenCalledTimes(1);
    expect(await file.service.browse(scope, next)).toMatchObject({ outcome: "listed" });
    expect(await file.service.browse(scope, next)).toEqual({ outcome: "refused" });
    expect(file.browse).toHaveBeenCalledTimes(2);
  });

  it("resolves links only through the authorized Files connection and discards unrelated items", async () => {
    const file = browser({ ...driveAccess, sharePointHost: "org.sharepoint.com" });
    const resolve = (link: string) => file.service.openLink(scope, { opaqueRef: "root", link });
    for (const invalid of [
      "https://org.sharepoint.com.fake/path",
      "http://1drv.ms/x",
      "https://person@onedrive.live.com/secret",
      "https://other.sharepoint.com/f",
      "https://1drv.ms:9090/q",
    ])
      expect(await resolve(invalid)).toEqual({ outcome: "refused" });
    expect(file.openLink).not.toHaveBeenCalled();
    expect(await resolve("https://org.sharepoint.com/file")).toMatchObject({
      outcome: "resolved",
      item: { opaqueRef: "child" },
    });
    file.openLink.mockResolvedValueOnce({
      ...file.row,
      source: { ...file.source, tenant: "different" },
    });
    expect(await resolve("https://1drv.ms/file")).toEqual({ outcome: "refused" });
  });

  it("drops a late page after account switch and refuses same-name children from another drive", async () => {
    const file = browser(driveAccess);
    file.browse.mockImplementationOnce(async () => {
      file.grants.set("root", { ...driveAccess, generation: 2 });
      return { source: driveAccess.source, items: [file.row] };
    });
    expect(await file.service.browse(scope, query)).toEqual({ outcome: "refused" });
    file.grants.set("root", driveAccess);
    file.browse.mockResolvedValueOnce({
      source: driveAccess.source,
      items: [{ ...file.row, source: { ...file.source, drive: "other" } }],
    });
    expect(await file.service.browse(scope, query)).toEqual({ outcome: "refused" });
  });
});

it("rejects repeated continuations, stale paging generations and duplicate account items", async () => {
  const file = browser(driveAccess);
  const first = await file.service.browse(scope, query);
  if (first.outcome !== "listed" || !first.cursor) throw new Error("Missing cursor.");
  const next = { ...query, cursor: first.cursor };
  file.grants.set("root", { ...driveAccess, generation: 2 });
  expect(await file.service.browse(scope, next)).toEqual({ outcome: "refused" });
  expect(file.browse).toHaveBeenCalledTimes(1);
  file.grants.set("root", driveAccess);
  file.browse.mockResolvedValueOnce({
    source: driveAccess.source,
    items: [file.row],
    continuation: "internal-token",
  });
  expect(await file.service.browse(scope, next)).toEqual({ outcome: "refused" });
  file.browse.mockResolvedValueOnce({ source: driveAccess.source, items: [file.row, file.row] });
  expect(await file.service.browse(scope, query)).toEqual({ outcome: "refused" });
});

it("allows Plan to list only through an eligible read-only grant", async () => {
  const fixture = browser({ ...driveAccess, plan: true });
  expect(await fixture.service.browse(scope, query)).toEqual({ outcome: "refused" });
  expect(fixture.browse).not.toHaveBeenCalled();
  fixture.grants.set("root", {
    ...driveAccess,
    plan: true,
    permission: "read-only",
    condition: "none",
    exclusiveCreate: false,
  });
  expect(await fixture.service.browse(scope, query)).toMatchObject({ outcome: "listed" });
});
