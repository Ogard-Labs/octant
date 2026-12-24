import { describe, it, expect } from "vitest";
import { graph as examples } from "../../../../docs/design/fixtures/cloud-document-access.json";
import { CLOUD_DOCUMENT_MAX_BYTES as maxFileBytes } from "@octant/contracts/cloud-documents";
import {
  at,
  book,
  consumer,
  content,
  files,
  graph,
  item,
  mail,
  selected,
  signal,
  tenant,
} from "./graphDocumentAdapter.test-support";
import type { CloudDocumentAccess } from "./cloudDocumentTypes";

const driveRoot = {
  connectionId: files.connectionId,
  generation: 1,
  plan: false,
  permission: "read-write",
  condition: "none",
  exclusiveCreate: true,
  source: {
    route: "microsoft",
    service: "onedrive",
    account: "work-user",
    tenant,
    kind: "folder",
    item: "root",
  },
} as const;
const filePath = "/v1.0/drives/b!work/items/book!1";
const metadata = () => Response.json(item);
const personal = at(
  { ...driveRoot, permission: "read-only", exclusiveCreate: false },
  { tenant: consumer, account: "home-user" },
);

describe("Graph Files", () => {
  it.each([
    [personal, "personal", "https://onedrive.live.com/", "/v1.0/me/drive"],
    [driveRoot, "business", "https://example-my.sharepoint.com/personal/user/", "/v1.0/me/drive"],
    [
      at(driveRoot, { drive: "b!work" }),
      "documentLibrary",
      "https://example-my.sharepoint.com/sites/team",
      "/v1.0/drives/b!work",
    ],
  ] as const)(
    "resolves an authorized %s drive independently",
    async (access, driveType, webUrl, expected) => {
      const { adapter, calls } = graph((_, index) =>
        Response.json(
          index === 0
            ? { id: "b!work", driveType, webUrl }
            : { id: "folder", folder: {}, root: {}, parentReference: { driveId: "b!work" } },
        ),
      );
      expect(await adapter.roots(access, signal)).toEqual([
        {
          ...access,
          ...(access === personal ? {} : { sharePointHost: "example-my.sharepoint.com" }),
          source: { ...access.source, drive: "b!work", item: "folder" },
        },
      ]);
      expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
        expected,
        "/v1.0/drives/b!work/root",
      ]);
      expect(
        calls.every(
          (c) =>
            c.headers.get("authorization") === "Bearer fixture-onedrive" &&
            c.redirect === "error" &&
            c.credentials === "omit",
        ),
      ).toBe(true);
    },
  );
  it("does not follow a library substitution, mismatched tenant class or untrusted host", async () => {
    for (const changed of [
      { id: "b!other" },
      { driveType: "personal" },
      { webUrl: "https://example-my.sharepoint.com.invalid/f" },
    ]) {
      const { adapter, calls } = graph(() =>
        Response.json({
          id: "b!work",
          driveType: "documentLibrary",
          webUrl: "https://example-my.sharepoint.com/sites/team",
          ...changed,
        }),
      );
      expect(await adapter.roots(at(driveRoot, { drive: "b!work" }), signal)).toEqual([]);
      expect(calls).toHaveLength(1);
    }
  });
  it("lists only local children and binds provider paging to the same account, drive, folder and query", async () => {
    const { adapter, calls } = graph((request, index) =>
      Response.json(
        index === 0
          ? {
              value: [item, { ...item, id: "shared", remoteItem: { id: "elsewhere" } }],
              "@odata.nextLink": request.url + "&$skipToken=page-2",
            }
          : { value: [] },
      ),
    );
    const first = await adapter.browse(files, "It's Q1", undefined, signal);
    expect(first?.items).toEqual([
      {
        source: selected.source,
        title: item.name,
        canWrite: false,
        condition: "none",
        exclusiveCreate: false,
      },
    ]);
    expect(decodeURIComponent(calls[0]?.url ?? "")).toContain(
      "/drives/b!work/items/folder/search(q='It''s Q1')",
    );
    expect(first?.continuation).toBeTruthy();
    for (const stale of [
      at(files, { account: "other" }),
      at(files, { item: "elsewhere" }),
      at(files, { drive: "b!elsewhere" }),
      { ...files, generation: 3 },
    ]) {
      expect(await adapter.browse(stale, "It's Q1", first?.continuation, signal)).toBeUndefined();
    }
    expect(await adapter.browse(files, "Q2", first?.continuation, signal)).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(await adapter.browse(files, "It's Q1", first?.continuation, signal)).toEqual({
      source: files.source,
      items: [],
    });
    expect(calls[1]?.url).toBe(calls[0]?.url + "&$skipToken=page-2");
  });
  it("refuses mismatched identity, excessive size and edits during download", async () => {
    for (const changed of [
      { id: "other" },
      { parentReference: { driveId: "b!other" } },
      { size: maxFileBytes + 1 },
      { deleted: {} },
      { remoteItem: {} },
      { eTag: "*" },
    ]) {
      const { adapter, calls } = graph(() => Response.json({ ...item, ...changed }));
      expect(await adapter.read(selected, undefined, signal)).toBeUndefined();
      expect(calls).toHaveLength(1);
    }
    const { adapter } = graph((_, index) =>
      index === 0 ? metadata() : index === 1 ? content() : Response.json({ ...item, eTag: '"2"' }),
    );
    expect(await adapter.read(selected, undefined, signal)).toBeUndefined();
  });
  it.each([
    [selected, "example-my.sharepoint.com"],
    [
      at(personal, { drive: "b!work", kind: "document", item: "book!1" }),
      "a1-example.files.1drv.com",
    ],
  ] as const)("follows one provider download without credentials for %s", async (access, host) => {
    const location = "https://" + host + "/download?auth=private";
    const { adapter, calls } = graph((_, index) =>
      index === 1 ? Response.redirect(location, 302) : index === 2 ? content() : metadata(),
    );
    const result = await adapter.read(access, undefined, signal);
    expect(result).toEqual({
      source: access.source,
      version: item.eTag,
      content: { kind: "bytes", bytes: book },
      copyFormat: "xlsx",
    });
    expect(calls[1]?.redirect).toBe("manual");
    expect(calls[2]?.url).toBe(location);
    expect(calls[2]?.redirect).toBe("error");
    expect(calls[2]?.credentials).toBe("omit");
    expect(calls[2]?.headers.get("authorization")).toBeNull();
    expect(calls[2]?.headers.get("cookie")).toBeNull();
    expect(calls[3]?.url).toContain(filePath);
  });
  it.each([
    "https://other.sharepoint.com/f",
    "http://example-my.sharepoint.com/f",
    "https://example-my.sharepoint.com:445/f",
    "https://user@example-my.sharepoint.com/f",
    "https://example-my.sharepoint.com.invalid/f",
    "https://127.0.0.1/f",
    "https://other.files.1drv.com/f",
  ])("blocks unapproved transfer %s", async (location) => {
    const { adapter, calls } = graph((_, index) =>
      index === 0 ? metadata() : Response.redirect(location, 302),
    );
    expect(await adapter.read(selected, undefined, signal)).toBeUndefined();
    expect(calls).toHaveLength(2);
  });
  it("stops after one hop and bounds streamed bytes", async () => {
    for (const reply of [
      Response.redirect("https://example-my.sharepoint.com/f2", 302),
      content(new Uint8Array(maxFileBytes + 1)),
    ]) {
      const { adapter, calls } = graph((_, index) =>
        index === 0
          ? metadata()
          : index === 1
            ? Response.redirect("https://example-my.sharepoint.com/f", 302)
            : reply,
      );
      expect(await adapter.read(selected, undefined, signal)).toBeUndefined();
      expect(calls).toHaveLength(3);
    }
  });
  it("resolves a sharing candidate without redeeming it and verifies the returned local drive item by ID", async () => {
    const link = "https://example-my.sharepoint.com/:x:/s/team/abc";
    const { adapter, calls } = graph(metadata);
    expect(await adapter.openLink(files, link, signal)).toMatchObject({ source: selected.source });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/v1.0/shares/u!" + Buffer.from(link).toString("base64url") + "/driveItem",
      filePath,
    ]);
    expect(calls.every((c) => !c.headers.has("prefer"))).toBe(true);
    expect(await adapter.openLink(files, "https://other.sharepoint.com/f", signal)).toBeUndefined();
    expect(
      await adapter.openLink(
        { ...files, permission: "read-only", exclusiveCreate: false },
        link,
        signal,
      ),
    ).toBeUndefined();
    expect(calls).toHaveLength(2);
  });
  it("resolves direct library paths with read access, then checks the candidate by ID", async () => {
    const readOnly = { ...files, permission: "read-only", exclusiveCreate: false } as const;
    const library = {
      id: "b!work",
      driveType: "documentLibrary",
      webUrl: "https://example-my.sharepoint.com/sites/team/Books",
    };
    const { adapter, calls } = graph((_, index) =>
      index === 0 ? Response.json(library) : metadata(),
    );
    const link = library.webUrl + "/My%20Book.xlsx?web=1";
    expect(await adapter.openLink(readOnly, link, signal)).toMatchObject({
      source: selected.source,
    });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/v1.0/drives/b!work",
      "/v1.0/drives/b!work/root:/My%20Book.xlsx",
      filePath,
    ]);
    expect(calls.every((c) => new URL(c.url).hostname === "graph.microsoft.com")).toBe(true);
    const other = graph(() => Response.json(library));
    expect(
      await other.adapter.openLink(readOnly, link.replace("Books", "Books-private"), signal),
    ).toBeUndefined();
    expect(other.calls).toHaveLength(1);
  });
  it("rejects a different drive in a sharing response or a changed stable ID on re-read", async () => {
    for (const badFirst of [true, false]) {
      const { adapter, calls } = graph((_, index) =>
        Response.json(
          badFirst
            ? { ...item, parentReference: { driveId: "other" } }
            : index === 0
              ? item
              : { ...item, id: "other" },
        ),
      );
      expect(await adapter.openLink(files, "https://1drv.ms/x/safe", signal)).toBeUndefined();
      expect(calls).toHaveLength(badFirst ? 1 : 2);
    }
  });
  it("can check an ID candidate on read-only personal Files without calling shares or fetching a pasted link", async () => {
    const { adapter, calls } = graph(metadata);
    expect(
      await adapter.openLink(
        at(personal, { drive: "b!work", item: "folder" }),
        "https://onedrive.live.com/edit.aspx?resid=book!1",
        signal,
      ),
    ).toMatchObject({ source: { item: item.id } });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([filePath]);
  });
});

const example = examples.find((row) => row.mailboxes);
if (!example?.message) throw new Error("Missing synthetic message");
const message = { ...example.message, subject: "Revised book" };
const folder = at(mail, { item: "inbox" });
const inboxMessage = at(mail, { kind: "message", item: message.id });
const attachment = at(mail, { kind: "attachment", message: message.id, item: "file-A" });
const file = {
  "@odata.type": "#microsoft.graph.fileAttachment",
  id: "file-A",
  name: "Budget.xlsx",
  size: book.length,
};
describe("Graph primary mail", () => {
  for (const root of [
    mail,
    at(mail, { mailbox: "Outlook.com", tenant: consumer, account: "home-user" }),
  ]) {
    it(
      "browses folders and searches " + root.source.mailbox + " with immutable message IDs",
      async () => {
        const { adapter, calls } = graph((req, index) =>
          Response.json(
            index < 2
              ? example.folders
              : index === 2
                ? { value: [message], "@odata.nextLink": req.url + "&$skip=50" }
                : { value: [] },
          ),
        );
        expect(await adapter.roots(root, signal)).toEqual([root]);
        const listed = await adapter.browse(root, "", undefined, signal);
        expect(listed?.items[0]?.source.item).toBe("inbox");
        const first = await adapter.browse(root, "book", undefined, signal);
        expect(first?.items[0]?.source).toEqual({
          ...root.source,
          item: message.id,
          kind: "message",
        });
        expect(await adapter.browse(root, "book", first?.continuation, signal)).toEqual({
          source: root.source,
          items: [],
        });
        expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
          "/v1.0/me/mailFolders",
          "/v1.0/me/mailFolders",
          "/v1.0/me/messages",
          "/v1.0/me/messages",
        ]);
        expect(
          calls.every(
            (c) =>
              c.headers.get("authorization") === "Bearer fixture-outlook" &&
              c.headers.get("prefer")?.includes('IdType="ImmutableId"') &&
              c.method === "GET",
          ),
        ).toBe(true);
        expect(new URL(calls[2]?.url ?? "").searchParams.get("$search")).toBe('"book"');
      },
    );
  }
  it("includes nested folders alongside messages", async () => {
    const { adapter, calls } = graph((_, index) =>
      Response.json({ value: index ? [message] : [{ id: "sub", displayName: "Archive" }] }),
    );
    expect(
      (await adapter.browse(folder, "", undefined, signal))?.items.map((row) => row.source.kind),
    ).toEqual(["folder", "message"]);
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/v1.0/me/mailFolders/inbox/childFolders",
      "/v1.0/me/mailFolders/inbox/messages",
    ]);
  });
  it("reduces HTML to text and refuses reference and item attachment reads", async () => {
    const { adapter, calls } = graph((_, index) =>
      Response.json(
        index === 0
          ? { ...message, changeKey: "v1" }
          : {
              value: [
                ...message.attachments,
                { ...file, id: "msg", "@odata.type": "#microsoft.graph.itemAttachment" },
              ],
            },
      ),
    );
    expect(await adapter.read(inboxMessage, undefined, signal)).toEqual({
      source: inboxMessage.source,
      version: "v1",
      content: { kind: "message", text: example.expect.text },
    });
    const listed = await adapter.browse(inboxMessage, "", undefined, signal);
    expect(listed?.items.map((row) => row.source.kind)).toEqual(["attachment", "reference"]);
    expect(JSON.stringify(listed)).not.toContain("files.invalid");
    expect(
      await adapter.read(at(attachment, { kind: "reference", item: "link-A" }), undefined, signal),
    ).toBeUndefined();
    expect(calls).toHaveLength(2);
  });
  it("checks the attachment kind by ID before reading bytes and detects OOXML by content", async () => {
    const { adapter, calls } = graph((_, index) => (index === 0 ? Response.json(file) : content()));
    expect(await adapter.read(attachment, undefined, signal)).toMatchObject({
      source: attachment.source,
      content: { kind: "bytes", bytes: book },
      copyFormat: "xlsx",
    });
    expect(calls[1]?.url).toBe(
      "https://graph.microsoft.com/v1.0/me/messages/message-A/attachments/file-A/$value",
    );
    for (const changed of [
      { id: "file-B" },
      { "@odata.type": "#microsoft.graph.referenceAttachment" },
      { "@odata.type": "#microsoft.graph.itemAttachment" },
    ]) {
      const fixture = graph(() => Response.json({ ...file, ...changed }));
      expect(await fixture.adapter.read(attachment, undefined, signal)).toBeUndefined();
      expect(fixture.calls).toHaveLength(1);
    }
    const fake = graph((_, index) =>
      index === 0 ? Response.json({ ...file, size: 3 }) : content(Uint8Array.of(1, 2, 3)),
    );
    expect((await fake.adapter.read(attachment, undefined, signal))?.copyFormat).toBeUndefined();
  });
  it.each(["origin", "folder", "query", "duplicate", "expand", "no cursor"])(
    "refuses a page that changes %s",
    async (change) => {
      const { adapter, calls } = graph((req) => {
        const next = new URL(req.url);
        if (change !== "no cursor") next.searchParams.set("$skip", "2");
        if (change === "origin") next.hostname = "untrusted.invalid";
        if (change === "folder") next.pathname = next.pathname.replace("inbox", "other");
        if (change === "query") next.searchParams.set("$search", "different");
        if (change === "duplicate") next.searchParams.append("$skip", "1");
        if (change === "expand") next.searchParams.set("$expand", "body");
        return Response.json({ value: [message], "@odata.nextLink": next.href });
      });
      expect(await adapter.browse(folder, "book", undefined, signal)).toBeUndefined();
      expect(calls).toHaveLength(1);
    },
  );
  it("discards responses after expiry and isolates denied Mail from Files", async () => {
    let live = true;
    const { adapter, calls } = graph(
      (req) => {
        if (req.url.includes("/me/messages/")) {
          live = false;
          return Response.json({ ...message, changeKey: "v1" });
        }
        return req.url.endsWith("/content") ? content() : metadata();
      },
      (access) => access.connectionId === files.connectionId || live,
    );
    expect(await adapter.read(inboxMessage, undefined, signal)).toBeUndefined();
    expect(await adapter.read(attachment, undefined, signal)).toBeUndefined();
    expect(await adapter.read(selected, undefined, signal)).toMatchObject({ version: item.eTag });
    expect(calls.filter((c) => c.url.includes("/me/"))).toHaveLength(1);
  });
  it("blocks invalid bindings, Plan with write access and unsupported operations before dispatch", async () => {
    const { adapter, calls } = graph(metadata);
    const invalid: ReadonlyArray<CloudDocumentAccess> = [
      at(inboxMessage, { mailbox: "Outlook.com" }),
      at(inboxMessage, { tenant: "common" }),
      at(inboxMessage, { route: "composio" }),
      at(inboxMessage, { drive: "work" }),
      at(selected, { item: ".." }),
      at(selected, { drive: "other/root" }),
      { ...selected, generation: -1 },
      { ...inboxMessage, permission: "read-write" },
      { ...selected, plan: true },
    ];
    for (const access of invalid)
      expect(await adapter.read(access, undefined, signal)).toBeUndefined();
    expect(await adapter.read(selected, "other", signal)).toBeUndefined();
    expect(await adapter.read(inboxMessage, undefined, AbortSignal.abort())).toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});
