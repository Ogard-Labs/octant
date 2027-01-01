import { accounts } from "./sessions";
import { createStorageOnline } from "./index";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { book, content, item, tenant } from "../../documents/graphDocumentAdapter.test-support";
import type { CloudDocumentBroker, CloudDocumentGrant } from "../../documents/cloudDocumentBroker";
import { packageBytes, substitute, wordParts } from "../../folder/workOfficeRevisionFixtures";
import { readWorkZip } from "../../folder/workZipPort";
import { replaceStorageText, storageText } from "../storageContent";
import { documentLocation } from "./documentLocation";
import { dropbox, dropboxScopes } from "./dropbox";
import { operation, type Transport } from "./transport";

const grant: CloudDocumentGrant = {
  route: "personal",
  service: "drive",
  clientId: "client",
  offline: false,
  picker: true,
  permission: "read-write",
  account: "selected-account",
  generation: 1,
  connectionId: randomUUID(),
  candidates: ["document", "file"],
  scopes: ["https://www.googleapis.com/auth/drive.file"],
};
function broker(grant: CloudDocumentGrant): CloudDocumentBroker {
  return {
    start: async () => undefined,
    status: async () => ({ status: "refused" }),
    cancel: async () => {},
    disconnect: async () => true,
    list: async () => [grant],
    access: async () => ({ ...grant, accessToken: "host-only" }),
  };
}
const ioFor = (transport: Transport) =>
  operation(new AbortController().signal, () => true, transport);

describe("Drive storage", () => {
  it("picks ordinary files and native regions separately, writes only the chosen paragraph and fails closed on a stale revision", async () => {
    let revision = "r1";
    let writes = 0;
    const onDispatch = vi.fn();
    let text = "first";
    const io = ioFor(async (address, init) => {
      const url = new URL(address);
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer host-only");
      if (url.pathname === "/drive/v3/about")
        return Response.json({ user: { permissionId: grant.account } });
      if (url.pathname === "/drive/v3/files/file" && url.searchParams.get("alt") === "media")
        return new Response("bytes");
      if (url.pathname.startsWith("/drive/v3/files/")) {
        const id = url.pathname.split("/").at(-1);
        const native = id === "document";
        return Response.json({
          id,
          name: native ? "Budget" : "file.txt",
          mimeType: native ? "application/vnd.google-apps.document" : "text/plain",
          version: "1",
          trashed: false,
          size: "5",
          isAppAuthorized: true,
          capabilities: { canEdit: true, canModifyContent: true, canDownload: true },
        });
      }
      if (url.pathname === "/v1/documents/document")
        return Response.json({
          documentId: "document",
          revisionId: revision,
          body: {
            content: [
              {
                startIndex: 1,
                endIndex: 2 + text.length,
                paragraph: { elements: [{ textRun: { content: text + "\n" } }] },
              },
              {
                startIndex: 2 + text.length,
                endIndex: 8 + text.length,
                paragraph: { elements: [{ textRun: { content: "other\n" } }] },
              },
            ],
          },
        });
      if (url.pathname === "/v1/documents/document:batchUpdate") {
        expect(onDispatch).toHaveBeenCalledTimes(1);
        expect(JSON.parse(String(init.body))).toMatchObject({
          writeControl: { requiredRevisionId: "r1" },
          requests: [
            { deleteContentRange: { range: { startIndex: 1, endIndex: 6 } } },
            { insertText: { location: { index: 1 }, text: "updated" } },
          ],
        });
        writes++;
        text = "updated";
        revision = "r2";
        return Response.json({
          documentId: "document",
          writeControl: { requiredRevisionId: revision },
        });
      }
      throw new Error("Unexpected address");
    });
    const location = await documentLocation(
      broker(grant),
      grant,
      { provider: "google-drive", clientId: "client", write: true },
      io,
    );
    const [doc, ordinary] = (await location.list(io)).items;
    expect(ordinary?.canEdit).toBe(false);
    expect(Buffer.from((await location.read(io, ordinary!)).bytes).toString()).toBe("bytes");
    const selections = (await location.list(io, doc)).items;
    expect(selections.map((s) => s.anchor)).toEqual(["1", "2"]);
    const first = selections[0]!;
    const before = await location.read(io, first);
    expect(Buffer.from(before.bytes).toString()).toBe("first");
    expect(
      await location.replace?.(io, first, before.revision, Buffer.from("updated"), onDispatch),
    ).toBe("r2");
    await expect(
      location.replace?.(io, first, before.revision, Buffer.from("wrong"), onDispatch),
    ).rejects.toMatchObject({ reason: "conflict" });
    expect(onDispatch).toHaveBeenCalledTimes(1);
    expect(Buffer.from((await location.read(io, first)).bytes).toString()).toBe("updated");
    expect(writes).toBe(1);
  });
});

it("binds a SharePoint library and accepts only explicit, exclusive Office copies", async () => {
  const graphGrant: CloudDocumentGrant = {
    ...grant,
    tenant,
    route: "microsoft",
    service: "onedrive",
    picker: false,
    scopes: ["openid", "Files.ReadWrite"],
  };
  const io = ioFor(async (address, init) => {
    const url = new URL(address);
    if (url.pathname.endsWith("b!work"))
      return Response.json({
        id: "b!work",
        driveType: "documentLibrary",
        webUrl: "https://example.sharepoint.com/sites/team",
      });
    if (url.pathname.endsWith("/root"))
      return Response.json({
        id: "folder",
        root: {},
        folder: {},
        parentReference: { driveId: "b!work" },
      });
    if (url.pathname.endsWith("/children")) return Response.json({ value: [item] });
    if (init.method === "PUT") {
      expect(url.searchParams.get("@microsoft.graph.conflictBehavior")).toBe("fail");
      return Response.json(item, { status: 201 });
    }
    if (url.pathname.endsWith("/content")) return content();
    return Response.json(item);
  });
  const location = await documentLocation(
    broker(graphGrant),
    graphGrant,
    { provider: "onedrive", clientId: "client", write: true, tenant, libraryId: "b!work" },
    io,
  );
  expect(location.replace).toBeUndefined();
  expect((await location.list(io)).items[0]?.canEdit).toBe(false);
  const saved = await location.create!(io, undefined, item.name, book);
  expect((await location.read(io, saved.item)).bytes).toEqual(new Uint8Array(book));
});

describe("Dropbox storage", () => {
  it("skips unusable Dropbox names but still requires a matching parent and identity", async () => {
    const setup = { provider: "dropbox", clientId: "client", write: false } as const;
    const sibling = { ".tag": "file", name: " odd.md", path_display: "/ odd.md", id: "id:odd" };
    const report = { ".tag": "file", name: "report.md", path_display: "/report.md", id: "id:ok" };
    const io = ioFor(async (url) => {
      if (url.endsWith("/oauth2/token"))
        return Response.json({
          access_token: "issued",
          account_id: "dbid:user",
          expires_in: 3600,
          scope: dropboxScopes(setup).join(" "),
          token_type: "bearer",
        });
      if (url.endsWith("/get_current_account"))
        return Response.json({ account_id: "dbid:user", root_info: { home_namespace_id: "1" } });
      return Response.json({ entries: [sibling, report], has_more: false });
    });
    const location = await dropbox(io, setup, {
      code: "code",
      code_verifier: "test",
      redirect_uri: "local",
    });
    expect((await location.list(io)).items.map((item) => item.name)).toEqual(["report.md"]);
    sibling.path_display = "/other/ odd.md";
    await expect(location.list(io)).rejects.toThrow();
    sibling.path_display = "/ odd.md";
    sibling.id = "";
    await expect(location.list(io)).rejects.toThrow();
  });
  it("binds the verified identity and path and issues strict updates without auto-renaming", async () => {
    const setup = { provider: "dropbox", clientId: "client", write: true } as const;
    let rev = "111111111";
    let bytes = new Uint8Array(book);
    const onDispatch = vi.fn();
    const metadata = () => ({
      ".tag": "file",
      name: "Budget.xlsx",
      id: "id:file",
      rev,
      size: bytes.length,
      path_display: "/Budget.xlsx",
    });
    const transport = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/oauth2/token"))
        return Response.json({
          access_token: "issued",
          account_id: "dbid:user",
          expires_in: 3600,
          scope: dropboxScopes(setup).join(" "),
          token_type: "bearer",
        });
      if (url.endsWith("/get_current_account"))
        return Response.json({ account_id: "dbid:user", root_info: { home_namespace_id: "1" } });
      if (url.endsWith("/list_folder"))
        return Response.json({ entries: [metadata()], has_more: false });
      if (url.endsWith("/get_metadata")) return Response.json(metadata());
      if (url.endsWith("/download"))
        return new Response(bytes, {
          headers: { "Dropbox-API-Result": JSON.stringify(metadata()) },
        });
      if (url.endsWith("/upload")) {
        expect(onDispatch).toHaveBeenCalledTimes(1);
        expect(JSON.parse(new Headers(init.headers).get("Dropbox-API-Arg")!)).toEqual({
          mode: { ".tag": "update", update: rev },
          strict_conflict: true,
          autorename: false,
          path: "/Budget.xlsx",
        });
        bytes = new Uint8Array(init.body as Uint8Array);
        rev = "222222222";
        return Response.json(metadata());
      }
      throw new Error("Unexpected request");
    });
    const io = ioFor(transport);
    const location = await dropbox(io, setup, {
      code: "code",
      code_verifier: "test",
      redirect_uri: "local",
    });
    const entry = (await location.list(io)).items[0]!;
    const before = await location.read(io, entry);
    const after = await location.replace!(io, entry, before.revision, book, onDispatch);
    expect(after).toEqual("222222222");
    expect((await location.read(io, entry)).revision).toBe(after);
    await expect(
      location.replace!(io, entry, before.revision, book, onDispatch),
    ).rejects.toMatchObject({
      reason: "conflict",
    });
    expect(onDispatch).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls.filter(([url]) => url.endsWith("/upload"))).toHaveLength(1);
  });
  it("rejects an excess scope before inspecting the account", async () => {
    const setup = { provider: "dropbox", clientId: "client", write: false } as const;
    const transport = vi.fn(async () =>
      Response.json({
        access_token: "issued",
        account_id: "dbid:user",
        expires_in: 3600,
        scope: dropboxScopes(setup).join(" ") + " files.content.write",
        token_type: "bearer",
      }),
    );
    await expect(
      dropbox(ioFor(transport), setup, {
        code: "code",
        code_verifier: "test",
        redirect_uri: "local",
      }),
    ).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

it("preserves both guarded edits and formatting in the same Dropbox DOCX across restart and refuses a changed namespace", async () => {
  const saved = new Map<string, unknown>();
  const vault = {
    read: async (key: string) => saved.get(key),
    put: async (key: string, value: unknown) => {
      saved.set(key, structuredClone(value));
    },
    remove: async (key: string) => {
      saved.delete(key);
    },
  };
  const id = randomUUID();
  const ref = randomUUID();
  const setup = { provider: "dropbox", clientId: "client", write: true, remember: true } as const;
  let namespace = "12";
  let revision = "123456789";
  const expected = wordParts();
  let body = Buffer.from(packageBytes(expected));
  const updates: string[] = [];
  const metadata = () => ({
    ".tag": "file",
    id: "id:report",
    name: "report.docx",
    path_display: "/report.docx",
    size: body.length,
    rev: revision,
  });
  const transport: Transport = async (url, init) => {
    if (url.endsWith("/oauth2/token")) {
      const form = new URLSearchParams(String(init.body));
      if (form.get("grant_type") === "refresh_token") {
        expect(form.get("refresh_token")).toBe("saved-token");
        return Response.json({ access_token: "fresh", token_type: "bearer", expires_in: 3600 });
      }
      return Response.json({
        account_id: "dbid:user",
        access_token: "temporary",
        refresh_token: "saved-token",
        token_type: "bearer",
        expires_in: 3600,
        scope: dropboxScopes(setup).join(" "),
      });
    }
    if (url.endsWith("/get_current_account"))
      return Response.json({
        account_id: "dbid:user",
        root_info: { home_namespace_id: namespace },
      });
    if (url.endsWith("/list_folder"))
      return Response.json({ entries: [metadata()], has_more: false });
    if (url.endsWith("/get_metadata")) {
      expect(JSON.parse(String(init.body))).toEqual({ path: "id:report" });
      return Response.json(metadata());
    }
    const arg = JSON.parse(new Headers(init.headers).get("Dropbox-API-Arg")!);
    if (url.endsWith("/download")) {
      expect(arg).toEqual({ path: "id:report" });
      return new Response(body, { headers: { "Dropbox-API-Result": JSON.stringify(metadata()) } });
    }
    if (url.endsWith("/upload")) {
      expect(arg).toEqual({
        path: "/report.docx",
        mode: { ".tag": "update", update: revision },
        strict_conflict: true,
        autorename: false,
      });
      updates.push(revision);
      revision = String(Number(revision) + 1);
      body = Buffer.from(init.body as Uint8Array);
      return Response.json(metadata());
    }
    throw new Error("Unexpected request");
  };
  const signIn = accounts(vault, transport);
  const { location } = await signIn.open(id, setup, undefined, {
    code: "start",
    code_verifier: "pkce",
    redirect_uri: "local",
  });
  const io = ioFor(transport);
  const item = (await location.list(io)).items[0]!;
  expect(item.identity).toBe("id:report");
  await signIn.item(id, ref, item);
  signIn.close();
  expect(JSON.stringify([...saved])).not.toContain("temporary");

  const first = createStorageOnline({ vault, transport });
  await first.restore(id);
  const target = first.targetKey(id, ref);
  const original = await first.read(id, ref);
  const heading = await replaceStorageText(
    item.name,
    original.bytes,
    "Annual Draft",
    "Annual Final",
  );
  expect(heading).toBeDefined();
  await first.replace(id, ref, original.revision, heading!, () => true);
  first.close();

  const next = createStorageOnline({ vault, transport });
  await next.restore(id);
  expect((await next.list(id)).items[0]?.ref).toBe(ref);
  expect(next.targetKey(id, ref)).toBe(target);
  const resumed = await next.read(id, ref);
  expect(await storageText(item.name, resumed.bytes)).toBe("Annual Final\nDraft\nReview");
  const table = await replaceStorageText(item.name, resumed.bytes, "Draft", "Approved");
  expect(table).toBeDefined();
  await expect(next.replace(id, ref, original.revision, table!, () => true)).rejects.toMatchObject({
    reason: "conflict",
  });
  await next.replace(id, ref, resumed.revision, table!, () => true);
  const reopened = await next.read(id, ref);
  expect(updates).toEqual(["123456789", "123456790"]);
  expect(await storageText(item.name, reopened.bytes)).toBe("Annual Final\nApproved\nReview");
  // Only the two text nodes may change, including within the bold heading.
  substitute(expected, "word/document.xml", "<w:t>Draft</w:t>", "<w:t>Final</w:t>");
  substitute(expected, "word/document.xml", "<w:t>Draft</w:t>", "<w:t>Approved</w:t>");
  expect(readWorkZip(reopened.bytes)).toEqual(readWorkZip(packageBytes(expected)));
  next.close();
  namespace = "override";
  await expect(createStorageOnline({ vault, transport }).restore(id)).rejects.toThrow();
});
