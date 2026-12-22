import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { graph } from "../../../../docs/design/fixtures/cloud-document-access.json";
import { browseDrive, outlookMailbox, type GraphAccess } from "./outlookMail.test-support";

function examples() {
  const mail = graph.find((row) => row.message !== undefined);
  const denied = graph.find((row) => row.mailConsent !== undefined);
  if (!mail || !denied) throw new Error("Missing Mail fixtures.");
  const [home, work] = mail.mailboxes;
  const [first, last] = mail.pages;
  const [inbox] = mail.folders.value;
  if (!home || !work || !first?.["@odata.nextLink"] || !last || !inbox)
    throw new Error("Incomplete mailbox fixtures.");
  return { mail, denied, home, work, first, last, inbox, nextUrl: first["@odata.nextLink"] };
}

const { mail, denied, home, work, first, last, inbox, nextUrl } = examples();
const me = "https://graph.microsoft.com/v1.0/me";
const searchUrl = `${me}/mailFolders/inbox/messages?$select=id,subject&$search=%22book%22`;
const messageUrl = `${me}/messages/message-A`;
const bodyUrl = `${messageUrl}?$expand=attachments($select=id,name)`;
const fileUrl = `${messageUrl}/attachments/file-A/$value`;

function fixture(mailbox = work) {
  const access: GraphAccess = {
    ...mailbox,
    generation: 1,
    consent: "granted",
    grant: mail.grant,
  };
  const files: GraphAccess = { ...access, service: "Files", grant: denied.grant };
  const activeMail = vi.fn((): GraphAccess | undefined => access);
  const activeFiles = vi.fn((): GraphAccess | undefined => files);
  const send = vi.fn<(request: Request, access: GraphAccess) => Response>((request) => {
    switch (request.url) {
      case `${me}/drive`:
        return Response.json(denied.drive);
      case `${me}/mailFolders`:
        return Response.json(mail.folders);
      case searchUrl:
        return Response.json(first);
      case nextUrl:
        return Response.json(last);
      case bodyUrl:
        return Response.json(mail.message);
      case fileUrl:
        return new Response(Uint8Array.from(mail.fileBytes));
      default:
        return new Response(null, { status: 404 });
    }
  });
  const box = outlookMailbox(access, { active: activeMail, send });
  return {
    access,
    activeMail,
    activeFiles,
    files,
    send,
    box,
    browse: () => browseDrive(files, { active: activeFiles, send }),
    search: () => box.search(inbox.id, mail.query),
    read: () => box.message(mail.message.id),
    requests: () => send.mock.calls.map(([request, grant]) => [request.url, grant]),
  };
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected network access.");
    }),
  );
});

afterEach(() => {
  const fetch = globalThis.fetch;
  vi.unstubAllGlobals();
  expect(fetch).not.toHaveBeenCalled();
});

describe.each(mail.mailboxes)("$service primary mailbox", (mailbox) => {
  it("lists folders and pages through a folder search without reading any messages", async () => {
    const host = fixture(mailbox);
    host.activeFiles.mockReturnValue(undefined);
    expect(await host.box.folders()).toEqual(mail.folders.value);
    expect(await host.search()).toEqual([...first.value, ...last.value]);
    expect(host.requests()).toEqual([
      [`${me}/mailFolders`, host.access],
      [searchUrl, host.access],
      [nextUrl, host.access],
    ]);
    expect(host.activeFiles).not.toHaveBeenCalled();
  });

  it("reads inert text and opens only the selected file, never the same-named link", async () => {
    const host = fixture(mailbox);
    const message = await host.read();
    if (!message) throw new Error("Expected the selected message.");
    expect(message.text).toBe(mail.expect.text);
    expect(message.attachments).toEqual([
      { id: "file-A", name: "book.xlsx" },
      { id: "link-A", name: "book.xlsx" },
    ]);
    expect(await message.open("link-A")).toEqual({ outcome: mail.expect["link-A"] });
    expect(host.requests()).toEqual([[bodyUrl, host.access]]);
    expect(await message.open("file-A")).toEqual({
      outcome: mail.expect["file-A"],
      bytes: Uint8Array.from(mail.fileBytes),
    });
    expect(host.requests()).toEqual([
      [bodyUrl, host.access],
      [fileUrl, host.access],
    ]);
    expect(host.activeFiles).not.toHaveBeenCalled();
    const requests = host.send.mock.calls.map(([request]) => request);
    expect(requests.filter((request) => !request.url.startsWith(me + "/"))).toHaveLength(
      mail.expect.externalLoads,
    );
    expect(requests.filter((request) => request.method !== "GET")).toHaveLength(mail.expect.writes);
    expect(requests.every((request) => request.redirect === "error")).toBe(true);
  });
});

describe("independent Mail and Files consent", () => {
  it.each([denied.mailConsent, "cancelled", "revoked"])(
    "keeps Files readable when Mail is %s",
    async (consent) => {
      const host = fixture();
      host.activeMail.mockReturnValue({ ...host.access, consent });
      expect(await host.box.folders()).toBeUndefined();
      expect(await host.search()).toBeUndefined();
      expect(await host.read()).toBeUndefined();
      expect(host.send).toHaveBeenCalledTimes(denied.expect.mailRequests);
      expect(await host.browse()).toBe(denied.expect.canBrowseFiles);
      expect(host.requests()).toEqual([[`${me}/drive`, host.files]]);
    },
  );

  it.each(["Files.Read", "Files.ReadWrite", "Mail.ReadWrite", "Mail.Read Files.Read", ""])(
    "refuses a missing or mismatched Mail permission %j before dispatch",
    async (grant) => {
      const host = fixture();
      host.activeMail.mockReturnValue({ ...host.access, grant });
      expect(await host.read()).toBeUndefined();
      expect(host.send).not.toHaveBeenCalled();
    },
  );

  it.each([{ grant: mail.grant }, { consent: "denied" }])(
    "reads attachments but cannot follow references without independent Files consent %j",
    async (change) => {
      const host = fixture();
      host.activeFiles.mockReturnValue({ ...host.files, ...change });
      expect(await host.browse()).toBe(false);
      const message = await host.read();
      expect(await message?.open("link-A")).toEqual({ outcome: "files-required" });
      expect(await message?.open("file-A")).toMatchObject({ outcome: "read-only" });
      expect(host.requests()).toEqual([
        [bodyUrl, host.access],
        [fileUrl, host.access],
      ]);
    },
  );

  it.each(["shared", "on-premises Exchange", "unknown"])(
    "refuses a %s mailbox without affecting Files",
    async (service) => {
      const host = fixture({ ...work, service });
      expect(await host.search()).toBeUndefined();
      expect(await host.read()).toBeUndefined();
      expect(await host.browse()).toBe(true);
      expect(host.requests()).toEqual([[`${me}/drive`, host.files]]);
    },
  );

  it.each([
    { account: home.account },
    { tenant: home.tenant },
    { generation: 2 },
    { service: home.service },
    { grant: "Files.Read" },
    { consent: "revoked" },
  ])("invalidates the attachment selection after a binding change %j", async (change) => {
    const host = fixture();
    const message = await host.read();
    host.activeMail.mockReturnValue({ ...host.access, ...change });
    expect(await message?.open("file-A")).toEqual({ outcome: "refused" });
    expect(host.send).toHaveBeenCalledTimes(1);
  });

  it("discards bytes received after Mail disconnects", async () => {
    const host = fixture();
    const message = await host.read();
    host.send.mockImplementationOnce(() => {
      host.activeMail.mockReturnValue(undefined);
      return new Response(Uint8Array.of(9));
    });
    expect(await message?.open("file-A")).toEqual({ outcome: "refused" });
    expect(host.send).toHaveBeenCalledTimes(2);
  });
});

describe("unsupported Mail responses", () => {
  it("refuses an unscoped search or a path in place of a Graph ID", async () => {
    const host = fixture();
    expect(await host.box.search(inbox.id, " ")).toBeUndefined();
    expect(await host.box.search("../drive", mail.query)).toBeUndefined();
    expect(await host.box.message("../drive")).toBeUndefined();
    expect(host.send).not.toHaveBeenCalled();
  });

  it.each([
    nextUrl.replace("graph.microsoft.com", "image.invalid"),
    nextUrl.replace("inbox", "sentitems"),
    nextUrl.replace("book", "all"),
    nextUrl.replace("/me/mailFolders/inbox/messages", "/me/drive"),
    nextUrl + "&$expand=attachments",
    "malformed",
  ])("discards the search without following an unrelated cursor %#", async (link) => {
    const host = fixture();
    host.send.mockReturnValueOnce(Response.json({ ...first, "@odata.nextLink": link }));
    expect(await host.search()).toBeUndefined();
    expect(host.requests()).toEqual([[searchUrl, host.access]]);
  });

  it("rejects a paging loop without returning a partial result", async () => {
    const host = fixture();
    host.send.mockImplementation(() => Response.json(first));
    expect(await host.search()).toBeUndefined();
    expect(host.send).toHaveBeenCalledTimes(2);
  });

  it("stops at the page budget even when each continuation is different", async () => {
    const host = fixture();
    let cursor = 0;
    host.send.mockImplementation(() =>
      Response.json({ ...first, "@odata.nextLink": nextUrl + String(cursor++) }),
    );
    expect(await host.search()).toBeUndefined();
    expect(host.send).toHaveBeenCalledTimes(16);
  });

  it("discards search results when the account changes during paging", async () => {
    const host = fixture();
    host.send.mockImplementationOnce(() => {
      host.activeMail.mockReturnValue({ ...host.access, account: home.account });
      return Response.json(first);
    });
    expect(await host.search()).toBeUndefined();
    expect(host.send).toHaveBeenCalledTimes(1);
  });

  it.each(["#microsoft.graph.itemAttachment", "#microsoft.graph.unknown"])(
    "refuses %s and missing selections without reading bytes",
    async (kind) => {
      const host = fixture();
      host.send.mockReturnValueOnce(
        Response.json({
          ...mail.message,
          attachments: [{ id: "file-A", name: "book.xlsx", "@odata.type": kind }],
        }),
      );
      const message = await host.read();
      expect(await message?.open("file-A")).toEqual({ outcome: "unsupported" });
      expect(await message?.open("other")).toEqual({ outcome: "refused" });
      expect(host.send).toHaveBeenCalledTimes(1);
    },
  );

  it("refuses a different message or ambiguous attachment identity", async () => {
    const host = fixture();
    host.send.mockReturnValueOnce(Response.json({ ...mail.message, id: "message-B" }));
    expect(await host.read()).toBeUndefined();
    host.send.mockReturnValueOnce(
      Response.json({
        ...mail.message,
        attachments: mail.message.attachments.map((entry) => ({ ...entry, id: "file-A" })),
      }),
    );
    expect(await host.read()).toBeUndefined();
  });

  it.each([
    Response.redirect("https://files.invalid/other"),
    new Response(null, { status: 403 }),
    new Response(new Uint8Array(1024 * 1024 + 1)),
  ])(
    "refuses redirected, denied or oversized attachment reads without retrying %#",
    async (reply) => {
      const host = fixture();
      const message = await host.read();
      host.send.mockReturnValueOnce(reply);
      expect(await message?.open("file-A")).toEqual({ outcome: "refused" });
      expect(host.requests()).toEqual([
        [bodyUrl, host.access],
        [fileUrl, host.access],
      ]);
    },
  );
});
