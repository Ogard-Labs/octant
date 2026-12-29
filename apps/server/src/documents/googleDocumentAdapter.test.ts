import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentAccess,
  CloudDocumentEdit,
  CloudDocumentMutation,
  CloudDocumentScope,
} from "./cloudDocumentTypes";
import { createGoogleDocumentAdapter } from "./googleDocumentAdapter";

const drive = "https://www.googleapis.com/drive/v3";
const docs = "https://docs.googleapis.com/v1/documents";
const slides = "https://slides.googleapis.com/v1/presentations";
const sheets = "https://sheets.googleapis.com/v4/spreadsheets";
const mime = {
  drive: "application/vnd.google-apps.folder",
  docs: "application/vnd.google-apps.document",
  slides: "application/vnd.google-apps.presentation",
  sheets: "application/vnd.google-apps.spreadsheet",
};
const signal = new AbortController().signal;
const scope: CloudDocumentScope = {
  mode: "work",
  principalId: "person",
  projectId: "project",
  threadId: "thread",
  bindingId: "folder",
  actor: "person",
};

function grant(service: keyof typeof mime, item: string = service): CloudDocumentAccess {
  return {
    connectionId: "connection",
    generation: 1,
    plan: false,
    permission: "read-write",
    condition: service === "docs" || service === "slides" ? "required-revision" : "none",
    exclusiveCreate: service === "drive" && item !== "selected",
    source: {
      service,
      account: "account",
      kind: service === "drive" ? "folder" : "document",
      item,
      route: "personal",
    },
  };
}

function file(service: keyof typeof mime, id: string = service) {
  return {
    id,
    name: "Planning",
    mimeType: mime[service],
    version: "25",
    trashed: false,
    isAppAuthorized: true,
    parents: ["my-root"],
    capabilities: {
      canEdit: true,
      canModifyContent: true,
      canCopy: true,
      canAddChildren: true,
      canListChildren: true,
    },
  };
}

function doc(text = "Old", revisionId = "r1", documentId = "docs") {
  return {
    documentId,
    revisionId,
    body: {
      content: [
        { sectionBreak: {} },
        {
          startIndex: 1,
          endIndex: 7,
          paragraph: { elements: [{ textRun: { content: "Tests\n" } }] },
        },
        {
          startIndex: 7,
          endIndex: 8 + text.length,
          paragraph: { elements: [{ textRun: { content: text + "\n" } }] },
        },
      ],
    },
  };
}

function deck(text = "Old", revisionId = "r1", presentationId = "slides") {
  return {
    presentationId,
    revisionId,
    slides: [
      {
        objectId: "slide",
        pageElements: [
          {
            objectId: "title",
            shape: {
              text: {
                textElements: [{ paragraphMarker: {} }, { textRun: { content: text + "\n" } }],
              },
            },
          },
        ],
      },
    ],
  };
}
function workbook(spreadsheetId = "sheets") {
  return {
    spreadsheetId,
    properties: { title: "Budget", locale: "en_US" },
    sheets: [
      {
        properties: {
          sheetId: 0,
          title: "Budget",
          gridProperties: { rowCount: 1000, columnCount: 26 },
        },
        data: [
          {
            rowData: [
              {
                values: [
                  {
                    userEnteredValue: { formulaValue: "=A2" },
                    effectiveValue: { numberValue: 42 },
                  },
                  { userEnteredValue: { numberValue: 4 } },
                ],
              },
              { values: [{ userEnteredValue: { numberValue: 42 } }] },
            ],
          },
        ],
      },
    ],
  };
}

type Call = { readonly path: string; readonly query: URLSearchParams; readonly body: unknown };
function fixture(serve: (request: Call) => unknown, selected: ReadonlyArray<string> = ["docs"]) {
  const calls: Call[] = [];
  const access = vi.fn(async (_: CloudDocumentAccess): Promise<string | undefined> => "fixture");
  const fetch = Object.assign(
    async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      expect(init?.redirect).toBe("error");
      expect(init?.credentials).toBe("omit");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture");
      const call = {
        path: url.origin + url.pathname,
        query: url.searchParams,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      const result =
        call.path === drive + "/about" ? { user: { permissionId: "account" } } : await serve(call);
      return result instanceof Response ? result : Response.json(result);
    },
    { preconnect: () => undefined },
  );
  const unauthorized = vi.fn();
  const adapter = createGoogleDocumentAdapter({
    access,
    fetch,
    selection: () => selected,
    unauthorized,
  });
  const posts = () => calls.filter((call) => call.body !== undefined);
  return { adapter, access, calls, posts, unauthorized };
}

const edit = { kind: "paragraph", text: "New text", anchor: "2" } as const;
function replace(target = grant("docs"), change: CloudDocumentEdit = edit): CloudDocumentMutation {
  return {
    kind: "replace",
    target,
    expectedVersion: "r1",
    edit: change,
    operationId: randomUUID(),
    authorized: () => true,
  };
}

describe("Google document access", () => {
  it("retires only the affected grant after a provider 401 and never follows redirects", async () => {
    const target = grant("docs");
    const denied = fixture(() => new Response(null, { status: 401 }));
    expect(await denied.adapter.read(target, undefined, signal)).toBeUndefined();
    expect(denied.unauthorized).toHaveBeenCalledExactlyOnceWith(target);
    const redirect = fixture(() => Response.redirect("https://outside.invalid/"));
    expect(await redirect.adapter.read(target, undefined, signal)).toBeUndefined();
    expect(redirect.unauthorized).not.toHaveBeenCalled();
    expect(redirect.calls.map((call) => call.path)).toEqual([
      drive + "/about",
      drive + "/files/docs",
    ]);
  });

  it("preserves scoped reads without promoting a read-only grant or an absent revision", async () => {
    const target = grant("docs");
    const readOnly = fixture(({ path }) =>
      path === docs + "/docs"
        ? { ...doc(), revisionId: undefined }
        : { ...file("docs"), capabilities: { canCopy: false } },
    );
    expect(
      await readOnly.adapter.read(
        { ...target, permission: "read-only", plan: true },
        undefined,
        signal,
      ),
    ).toMatchObject({
      content: { kind: "paragraph", anchor: "1", text: "Tests" },
      canSave: false,
      canCopy: false,
      version: "drive:25",
    });
    expect(
      await readOnly.adapter.read({ ...target, plan: true }, undefined, signal),
    ).toBeUndefined();
    expect(await readOnly.adapter.write(replace(target), signal)).toEqual({ outcome: "refused" });
    expect(readOnly.posts()).toHaveLength(0);
  });

  it("reads the whole text beside a selection, and leaves out what a text edit would lose", async () => {
    const styled = (text: string, more: object) => ({
      paragraph: { elements: [{ textRun: { content: text + "\n" } }], ...more },
    });
    const long = { ...doc(), body: { content: [...doc().body.content] } };
    long.body.content.push(
      { startIndex: 11, endIndex: 17, ...styled("Goals", { bullet: { listId: "kix.1" } }) },
      {
        startIndex: 17,
        endIndex: 24,
        ...styled("Budget", { paragraphStyle: { namedStyleType: "HEADING_1" } }),
      },
      {
        startIndex: 24,
        endIndex: 31,
        paragraph: { elements: [{ inlineObjectElement: {} }, { textRun: { content: "Chart\n" } }] },
      } as never,
    );
    const reads = fixture(
      ({ path }) =>
        path === docs + "/docs"
          ? long
          : path === slides + "/slides"
            ? deck()
            : file(path.endsWith("/slides") ? "slides" : "docs"),
      ["docs", "slides"],
    );
    expect((await reads.adapter.read(grant("docs"), "2", signal))?.passages).toEqual([
      { anchor: "1", text: "Tests" },
      { anchor: "2", text: "Old" },
      { anchor: "3", text: "Goals", style: "bullet" },
      { anchor: "4", text: "Budget", style: "heading" },
      // A picture stands in the paragraph, so its words are read and never opened.
      { text: "Chart" },
    ]);
    expect((await reads.adapter.read(grant("slides"), undefined, signal))?.passages).toEqual([
      { anchor: "title", text: "Old", slide: 1 },
    ]);
  });

  it("sends no text beside the selection when the document is too long for all of it", async () => {
    const word = "x".repeat(60_000);
    let start = 1;
    const content = Array.from({ length: 5 }, () => {
      const block = {
        startIndex: start,
        endIndex: start + word.length + 1,
        paragraph: { elements: [{ textRun: { content: word + "\n" } }] },
      };
      start = block.endIndex;
      return block;
    });
    const { adapter } = fixture(({ path }) =>
      path === docs + "/docs" ? { ...doc(), body: { content } } : file("docs"),
    );
    const read = await adapter.read(grant("docs"), "2", signal);
    expect(read?.content).toMatchObject({ anchor: "2" });
    expect(read?.passages).toBeUndefined();
  });

  it("stops on a lost grant or a different native item before exposing any selection", async () => {
    const target = grant("docs");
    const revoked = fixture(() => file("docs"));
    revoked.access.mockResolvedValueOnce("fixture").mockResolvedValueOnce(undefined);
    expect(await revoked.adapter.read(target, undefined, signal)).toBeUndefined();
    expect(revoked.calls.map((call) => call.path)).toEqual([drive + "/about"]);
    const changed = fixture(({ path }) =>
      path === docs + "/docs" ? doc("elsewhere", "r1", "other") : file("docs"),
    );
    expect(await changed.adapter.read(target, "2", signal)).toBeUndefined();
    expect(await changed.adapter.write(replace(target), signal)).toEqual({ outcome: "refused" });
    expect(changed.posts()).toHaveLength(0);
  });

  it("verifies only the selected candidates and never lists the containing folder", async () => {
    const picker = grant("drive", "selected");
    const { adapter, calls } = fixture(({ path }) =>
      path === drive + "/files/docs" ? file("docs") : doc(),
    );
    const children = await adapter.verifySelection(picker, ["docs"], signal);
    expect(children).toEqual([
      {
        source: grant("docs").source,
        title: "Planning",
        canWrite: true,
        condition: "required-revision",
        exclusiveCreate: false,
      },
    ]);
    expect(await adapter.browse?.(picker, "plan", undefined, signal)).toMatchObject({
      items: children,
    });
    expect(await adapter.browse?.(picker, "other", undefined, signal)).toMatchObject({ items: [] });
    expect(calls.map((call) => call.path)).toContain(docs + "/docs");
    expect(
      calls.every(({ path }) =>
        [drive + "/about", drive + "/files/docs", docs + "/docs"].includes(path),
      ),
    ).toBe(true);
  });

  it.each([
    { ...file("docs"), trashed: true },
    { ...file("docs"), isAppAuthorized: false },
    { ...file("docs"), id: "another" },
    { ...file("docs"), mimeType: "application/vnd.google-apps.shortcut" },
    file("drive", "docs"),
  ])("refuses unverified or unsupported candidates", async (metadata) => {
    const { adapter } = fixture(() => metadata);
    expect(
      await adapter.verifySelection(grant("drive", "selected"), ["docs"], signal),
    ).toBeUndefined();
  });

  it("handles denied editor access and does not switch route, account or host", async () => {
    const picker = grant("drive", "selected");
    const { adapter, calls } = fixture(({ path }) =>
      path === drive + "/files/docs" ? file("docs") : new Response(null, { status: 403 }),
    );
    expect(await adapter.verifySelection(picker, ["docs"], signal)).toBeUndefined();
    expect(await adapter.verifySelection(picker, ["../files"], signal)).toBeUndefined();
    for (const route of ["composio", "microsoft"] as const) {
      expect(
        await adapter.read(
          { ...grant("docs"), source: { ...grant("docs").source, route } },
          undefined,
          signal,
        ),
      ).toBeUndefined();
    }
    const switched = { ...grant("docs"), source: { ...grant("docs").source, account: "other" } };
    expect(await adapter.read(switched, undefined, signal)).toBeUndefined();
    expect(calls.filter((call) => call.path.endsWith("/docs"))).toHaveLength(2);
  });

  it("uses an escaped, parent-scoped filename query and opaque paging only under explicit Drive access", async () => {
    const { adapter, calls } = fixture(({ path }) =>
      path === drive + "/files/root"
        ? file("drive", "my-root")
        : { files: [{ ...file("slides"), isAppAuthorized: false }], nextPageToken: "page" },
    );
    const root = grant("drive", "root");
    const page = await adapter.browse?.(root, "Bob's\\", "cursor", signal);
    expect(page).toMatchObject({
      source: root.source,
      items: [{ source: grant("slides").source, canWrite: false, condition: "none" }],
      continuation: "page",
    });
    const list = calls.find((call) => call.path === drive + "/files");
    expect(list?.query.get("q")).toContain("'my-root' in parents");
    expect(list?.query.get("q")).toContain("name contains 'Bob\\'s\\\\'");
    expect(list?.query.get("pageToken")).toBe("cursor");
    expect(await adapter.browse?.(grant("drive", "new"), "", undefined, signal)).toBeUndefined();
  });

  it("refuses a listing outside the requested parent", async () => {
    const { adapter } = fixture(({ path }) =>
      path === drive + "/files/root"
        ? file("drive", "my-root")
        : { files: [{ ...file("docs"), parents: ["unrelated"] }] },
    );
    expect(await adapter.browse?.(grant("drive", "root"), "", undefined, signal)).toBeUndefined();
  });
});

describe("Google native conditional edits", () => {
  for (const service of ["docs", "slides"] as const) {
    it(
      "reads back a single guarded " +
        service +
        " edit in the same file through the host operations",
      async () => {
        const item = grant(service);
        const change =
          service === "docs"
            ? edit
            : ({ kind: "shape", anchor: "title", text: "Revised" } as const);
        const url = service === "docs" ? docs + "/docs" : slides + "/slides";
        let version = "r1";
        const { adapter, posts } = fixture(({ path, body }) => {
          if (path === drive + "/files/" + service) return file(service);
          if (path === url)
            return (service === "docs" ? doc : deck)(
              version === "r1" ? "Old" : change.text,
              version,
            );
          if (path === url + ":batchUpdate" && body) {
            version = "r2";
            return {
              [service === "docs" ? "documentId" : "presentationId"]: service,
              writeControl: { requiredRevisionId: version },
              replies: [{}, {}],
            };
          }
        });
        const operations = createCloudDocumentOperations({
          adapter,
          authorize: () => item,
          journal: { claim: () => true, pending: () => undefined, finish: () => undefined },
        });
        const selection = await operations.open(scope, {
          opaqueRef: "file",
          anchor: change.anchor,
        });
        if (selection.outcome !== "opened") throw new Error("Missing selection");
        expect(selection.content).toEqual({ ...change, text: "Old" });
        expect(
          await operations.save(scope, {
            opaqueRef: "file",
            revision: selection.revision,
            operationId: randomUUID(),
            edit: change,
          }),
        ).toMatchObject({ outcome: "saved", opaqueRef: "file" });
        expect(posts().map((call) => call.body)).toEqual([
          {
            writeControl: { requiredRevisionId: "r1" },
            requests:
              service === "docs"
                ? [
                    { deleteContentRange: { range: { startIndex: 7, endIndex: 10 } } },
                    { insertText: { location: { index: 7 }, text: change.text } },
                  ]
                : [
                    { deleteText: { objectId: "title", textRange: { type: "ALL" } } },
                    { insertText: { objectId: "title", insertionIndex: 0, text: change.text } },
                  ],
          },
        ]);
      },
    );
  }
  it("never dispatches in Plan, with a stale account, after permission loss, or after a late cancellation", async () => {
    let authorized = true;
    const { adapter, posts } = fixture(({ path }) => {
      if (path === docs + "/docs") {
        authorized = false;
        return doc();
      }
      return file("docs");
    });
    for (const target of [
      { ...grant("docs"), plan: true },
      { ...grant("docs"), permission: "read-only" as const },
      grant("sheets"),
    ]) {
      expect(await adapter.write(replace(target), signal)).toEqual({ outcome: "refused" });
    }
    expect(await adapter.write({ ...replace(), authorized: () => authorized }, signal)).toEqual({
      outcome: "refused",
    });
    expect(posts()).toHaveLength(0);
    const restricted = fixture(({ path }) =>
      path === docs + "/docs"
        ? doc()
        : { ...file("docs"), capabilities: { canEdit: true, canModifyContent: false } },
    );
    expect(await restricted.adapter.write(replace(), signal)).toEqual({ outcome: "refused" });
    expect(restricted.posts()).toHaveLength(0);
  });

  it("refuses a changed revision before dispatch", async () => {
    const { adapter, posts } = fixture(({ path }) =>
      path === docs + "/docs" ? doc("Moved", "later") : file("docs"),
    );
    expect(await adapter.write(replace(), signal)).toEqual({ outcome: "conflict" });
    expect(posts()).toHaveLength(0);
  });

  it.each([
    ["precondition", () => new Response(null, { status: 412 }), "conflict"],
    [
      "stale required revision",
      () =>
        Response.json(
          {
            error: {
              code: 400,
              message: "The provided revision ID does not match the current revision.",
            },
          },
          { status: 400 },
        ),
      "conflict",
    ],
    [
      "lost reply",
      () => {
        throw new Error("private diagnostics");
      },
      "unconfirmed",
    ],
    [
      "wrong file",
      () => ({ documentId: "other", writeControl: { requiredRevisionId: "r2" } }),
      "unconfirmed",
    ],
    ["no receipt", () => ({ documentId: "docs" }), "unconfirmed"],
  ] as const)("does not replay after %s", async (_name, reply, outcome) => {
    const { adapter, posts } = fixture(({ path, body }) =>
      body ? reply() : path === docs + "/docs" ? doc() : file("docs"),
    );
    expect(await adapter.write(replace(), signal)).toEqual({ outcome });
    expect(posts()).toHaveLength(1);
  });
});

describe("exclusive Google creation", () => {
  const target = grant("drive", "new");
  const sheetEdit = { kind: "formula", anchor: "Budget!A1:B1", text: "=A2+1\t4" } as const;
  const create = {
    kind: "create",
    name: "Planning",
    format: "sheets",
    edit: sheetEdit,
    target,
    authorized: () => true,
    operationId: randomUUID(),
  } as const;
  function copyFixture(format: "docs" | "slides" | "sheets") {
    const state = {
      version: "25",
      revision: "r1",
      canCopy: true,
      read: false,
      created: false,
      cloneChecked: false,
      sourceText: "Old",
      cloneText: "Old",
      cloneVersion: "25",
      viewer: false,
    };
    const editor = format === "docs" ? docs : slides;
    const text = format === "docs" ? doc : deck;
    const copyPath = format === "sheets" ? sheets : drive + "/files/" + format + "/copy";
    const scenario = fixture(({ path, body }) => {
      if (path === drive + "/files/root") return file("drive", "my-root");
      if (path === drive + "/files/" + format) {
        const source = file(format);
        return {
          ...source,
          version: state.version,
          capabilities: { ...source.capabilities, canCopy: state.canCopy },
        };
      }
      if (path === copyPath && body) {
        state.created = true;
        return format === "sheets" ? { spreadsheetId: "copy-id" } : file(format, "copy-id");
      }
      if (path === drive + "/files/copy-id") {
        state.cloneChecked = true;
        return { ...file(format, "copy-id"), version: state.cloneVersion };
      }
      if (path === sheets + "/sheets") {
        state.read = true;
        return workbook();
      }
      if (path === editor + "/" + format) {
        state.read = true;
        return { ...text(state.sourceText), revisionId: state.viewer ? undefined : state.revision };
      }
      if (path === editor + "/copy-id") return text(state.cloneText, "clone", "copy-id");
      if (path === editor + "/copy-id:batchUpdate")
        return {
          [format === "docs" ? "documentId" : "presentationId"]: "copy-id",
          writeControl: { requiredRevisionId: "saved" },
        };
      throw new Error("Unexpected Google request");
    });
    const copy = {
      ...create,
      kind: "copy",
      original: grant(format),
      format,
      expectedVersion: format === "sheets" ? "drive:25" : "r1",
      edit:
        format === "docs"
          ? edit
          : format === "slides"
            ? ({ kind: "shape", anchor: "title", text: "New" } as const)
            : sheetEdit,
    } as const;
    function change() {
      // Changes outside the selected text also invalidate a copy.
      if (format === "sheets" || state.viewer) state.version = "26";
      else state.revision = "r2";
    }
    return { ...scenario, state, copy, change, copyPath };
  }

  for (const format of ["docs", "slides", "sheets"] as const) {
    it("requires the observed " + format + " revision before creating a copy", async () => {
      const { adapter, posts, copy, change } = copyFixture(format);
      expect(await adapter.write({ ...copy, expectedVersion: "" }, signal)).toEqual({
        outcome: "refused",
      });
      change();
      expect(await adapter.write(copy, signal)).toEqual({ outcome: "conflict" });
      expect(posts()).toEqual([]);
    });

    it("rejects a " + format + " change during the last destination grant wait", async () => {
      const { adapter, posts, access, copy, state, change } = copyFixture(format);
      access.mockImplementation(async (current) => {
        if (current === target && state.read && !state.created) change();
        return "fixture";
      });
      expect(await adapter.write(copy, signal)).toEqual({ outcome: "conflict" });
      expect(posts()).toEqual([]);
    });

    it(
      "leaves a " + format + " copy unconfirmed when the source changes during creation",
      async () => {
        const { adapter, posts, access, copy, state, change, copyPath } = copyFixture(format);
        access.mockImplementation(async () => {
          if (state.created) change();
          return "fixture";
        });
        expect(await adapter.write(copy, signal)).toEqual({ outcome: "unconfirmed" });
        expect(posts().map((call) => call.path)).toEqual([copyPath]);
      },
    );
  }

  it.each(["docs", "slides"] as const)(
    "confirms an unchanged %s selection by reading back the clone without rewriting it",
    async (format) => {
      for (const text of ["", "Old"]) {
        const { adapter, calls, posts, copy, state, copyPath } = copyFixture(format);
        state.sourceText = text;
        state.cloneText = text;
        const created = grant(format, "copy-id");
        const access = new Map([
          ["folder", target],
          ["source", copy.original],
          ["result", created],
        ]);
        const operations = createCloudDocumentOperations({
          adapter,
          authorize: (_scope, ref) => access.get(ref),
          issueRef: (_scope, _parent, child) =>
            child.source.item === "copy-id" ? "result" : undefined,
          journal: { claim: () => true, pending: () => undefined, finish: () => undefined },
        });
        const selection = await operations.open(scope, {
          opaqueRef: "source",
          anchor: copy.edit.anchor,
        });
        if (selection.outcome !== "opened") throw new Error("Missing source selection");
        const result = await operations.saveCopy(scope, {
          opaqueRef: "source",
          revision: selection.revision,
          operationId: randomUUID(),
          edit: { ...copy.edit, text },
          destinationRef: "folder",
          name: copy.name,
          format,
        });
        expect(result).toMatchObject({ outcome: "saved", opaqueRef: "result" });
        expect(posts().map((call) => call.path)).toEqual([copyPath]);
        const clone = (format === "docs" ? docs : slides) + "/copy-id";
        expect(calls.filter(({ path }) => path === clone)).toHaveLength(2);
      }
    },
  );

  it.each(["docs", "slides"] as const)(
    "leaves an unchanged %s copy unconfirmed when the source changes after creation",
    async (format) => {
      const { adapter, posts, access, copy, state, change, copyPath } = copyFixture(format);
      access.mockImplementation(async () => {
        if (state.cloneChecked) change();
        return "fixture";
      });
      expect(
        await adapter.write({ ...copy, edit: { ...copy.edit, text: state.sourceText } }, signal),
      ).toEqual({ outcome: "unconfirmed" });
      expect(posts().map((call) => call.path)).toEqual([copyPath]);
    },
  );

  it.each(["docs", "slides"] as const)("never edits a changed %s clone", async (format) => {
    for (const mismatch of [{ cloneText: "Other paragraph or shape" }, { cloneVersion: "26" }]) {
      const { adapter, posts, copy, state, copyPath } = copyFixture(format);
      Object.assign(state, mismatch);
      expect(await adapter.write(copy, signal)).toEqual({ outcome: "unconfirmed" });
      expect(posts().map((call) => call.path)).toEqual([copyPath]);
    }
  });

  it.each(["docs", "slides"] as const)(
    "rechecks %s copy access after verifying the clone",
    async (format) => {
      const { adapter, posts, access, copy, state, copyPath } = copyFixture(format);
      access.mockImplementation(async (current) => {
        if (current === target && state.cloneChecked) state.canCopy = false;
        return "fixture";
      });
      expect(await adapter.write(copy, signal)).toEqual({ outcome: "unconfirmed" });
      expect(posts().map((call) => call.path)).toEqual([copyPath]);
    },
  );

  it.each(["docs", "slides"] as const)(
    "supports Drive-versioned %s copies for viewers without editor revisions",
    async (format) => {
      const { adapter, posts, copy, state, copyPath } = copyFixture(format);
      state.viewer = true;
      const original = { ...copy.original, permission: "read-only", condition: "none" } as const;
      expect(
        await adapter.write({ ...copy, original, expectedVersion: "drive:24" }, signal),
      ).toEqual({ outcome: "conflict" });
      expect(
        await adapter.write({ ...copy, original, expectedVersion: "drive:25" }, signal),
      ).toMatchObject({ outcome: "committed", version: "saved" });
      expect(posts()).toHaveLength(2);
      expect(posts()[0]?.path).toEqual(copyPath);
      expect(posts()[1]?.body).toMatchObject({ writeControl: { requiredRevisionId: "clone" } });
    },
  );

  // The page names these parts when a copy is refused.
  it.each([
    ["merged cells", { merges: [{ sheetId: 0, startRowIndex: 0, endRowIndex: 2 }] }, {}],
    ["charts", { charts: [{ chartId: 1 }] }, {}],
    ["filters", { basicFilter: { range: { sheetId: 0 } } }, {}],
    ["protected ranges", { protectedRanges: [{ protectedRangeId: 1 }] }, {}],
    ["dropdowns", {}, { dataValidation: { condition: { type: "ONE_OF_LIST" } } }],
  ] as const)("creates no copy of a sheet with %s", async (_part, onSheet, onCell) => {
    const book = workbook();
    let plain = false;
    const { adapter, posts } = fixture(({ path, body }) => {
      if (path === drive + "/files/root") return file("drive", "my-root");
      if (path === drive + "/files/sheets") return file("sheets");
      if (path === sheets + "/sheets")
        return {
          ...book,
          sheets: book.sheets.map((sheet) => ({
            ...sheet,
            ...(plain ? {} : onSheet),
            data: [{ rowData: [{ values: [plain ? {} : { ...onCell }] }] }],
          })),
        };
      if (path === sheets && body) return { spreadsheetId: "copy-id" };
      throw new Error("Unexpected Google request");
    });
    const copy = {
      ...create,
      kind: "copy",
      original: grant("sheets"),
      expectedVersion: "drive:25",
    } as const;
    expect(await adapter.write(copy, signal)).toEqual({ outcome: "refused" });
    expect(posts()).toEqual([]);
    // Nothing else stands in the way: without that part the copy is sent.
    plain = true;
    await adapter.write(copy, signal);
    expect(posts()).toHaveLength(1);
  });

  it("reads a formula range and copies it in one create with the other cells preserved", async () => {
    const { adapter, posts } = fixture(({ path, query, body }) => {
      if (path === drive + "/files/root") return file("drive", "my-root");
      if (path === drive + "/files/sheets") return file("sheets");
      if (path === drive + "/files/new-id") return file("sheets", "new-id");
      if (path === sheets && body) return { spreadsheetId: "new-id" };
      if (path === sheets + "/sheets") {
        const data = workbook();
        if (query.has("ranges")) data.sheets[0]?.data[0]?.rowData.pop();
        return data;
      }
    });
    const original = grant("sheets");
    const read = await adapter.read(original, sheetEdit.anchor, signal);
    expect(read?.content).toEqual({ ...sheetEdit, text: "=A2\t4" });
    if (!read) throw new Error("Missing formula");
    expect(await adapter.write(replace(original, sheetEdit), signal)).toEqual({
      outcome: "refused",
    });
    const copy = await adapter.write(
      { ...create, kind: "copy", original, expectedVersion: read.version },
      signal,
    );
    expect(copy).toMatchObject({
      outcome: "committed",
      parentItem: "new",
      source: { item: "new-id", service: "sheets" },
    });
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject({
      path: sheets,
      body: {
        properties: { title: "Planning" },
        sheets: [
          {
            data: [
              {
                rowData: [
                  {
                    values: [
                      { userEnteredValue: { formulaValue: "=A2+1" } },
                      { userEnteredValue: { numberValue: 4 } },
                    ],
                  },
                  { values: [{ userEnteredValue: { numberValue: 42 } }] },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  it("refuses an unsupported Sheets folder, ranges with the wrong dimensions and cross-account copies", async () => {
    const { adapter, posts } = fixture(() => file("drive", "my-root"));
    expect(await adapter.write({ ...create, target: grant("drive", "folder") }, signal)).toEqual({
      outcome: "refused",
    });
    expect(await adapter.write({ ...create, edit: { ...sheetEdit, text: "=A1" } }, signal)).toEqual(
      { outcome: "refused" },
    );
    expect(
      await adapter.write(
        {
          ...create,
          kind: "copy",
          expectedVersion: "v",
          original: { ...grant("sheets"), source: { ...grant("sheets").source, account: "other" } },
        },
        signal,
      ),
    ).toEqual({ outcome: "refused" });
    expect(posts()).toHaveLength(0);
  });

  it.each(["docs", "slides", "sheets"] as const)(
    "creates %s only on an explicit destination and reads back the same item",
    async (format) => {
      const change =
        format === "docs"
          ? { ...edit, anchor: "1" }
          : format === "slides"
            ? ({ kind: "shape", anchor: "title", text: "Welcome" } as const)
            : sheetEdit;
      const created = grant(format, "created");
      const editor = format === "docs" ? docs : slides;
      let initialized = false;
      const { adapter, posts } = fixture(({ path, body }) => {
        if (path === drive + "/files/root") return file("drive", "my-root");
        if (path === drive + "/files/created" || path === drive + "/files")
          return file(format, "created");
        if (path === sheets && body) return { spreadsheetId: "created" };
        if (path === sheets + "/created") {
          const result = workbook("created");
          const data = result.sheets[0]?.data[0]?.rowData;
          data?.pop();
          const value = data?.[0]?.values[0]?.userEnteredValue;
          if (value && "formulaValue" in value) value.formulaValue = "=A2+1";
          return result;
        }
        if (path === editor + "/created:batchUpdate" && body) {
          initialized = true;
          return {
            [format === "docs" ? "documentId" : "presentationId"]: "created",
            writeControl: { requiredRevisionId: "v2" },
          };
        }
        if (path === editor + "/created") {
          if (format === "slides")
            return initialized
              ? deck(change.text, "v2", "created")
              : { presentationId: "created", revisionId: "v1", slides: [] };
          const text = initialized ? change.text : "";
          return {
            documentId: "created",
            revisionId: initialized ? "v2" : "v1",
            body: {
              content: [
                {
                  startIndex: 1,
                  endIndex: 2 + text.length,
                  paragraph: { elements: [{ textRun: { content: text + "\n" } }] },
                },
              ],
            },
          };
        }
      });
      const operations = createCloudDocumentOperations({
        adapter,
        authorize: (_scope, ref) =>
          ref === "folder" ? target : ref === "result" ? created : undefined,
        issueRef: (_scope, _parent, child) =>
          child.source.item === "created" ? "result" : undefined,
        journal: { claim: () => true, pending: () => undefined, finish: () => undefined },
      });
      const result = await operations.create(
        { ...scope, mode: "code" },
        {
          destinationRef: "folder",
          operationId: randomUUID(),
          name: "Planning",
          format,
          edit: change,
        },
      );
      expect(result).toMatchObject({ outcome: "saved", opaqueRef: "result" });
      if (format === "sheets") {
        expect(posts().map((call) => call.path)).toEqual([sheets]);
      } else {
        expect(posts().map((call) => call.path)).toEqual([
          drive + "/files",
          editor + "/created:batchUpdate",
        ]);
        expect(posts()[0]?.body).toEqual({
          mimeType: mime[format],
          name: "Planning",
          parents: ["my-root"],
        });
        expect(posts()[1]?.body).toMatchObject({ writeControl: { requiredRevisionId: "v1" } });
      }
    },
  );

  it("preserves a copy after a lost final reply without touching its source", async () => {
    const { adapter, posts } = fixture(({ path }) => {
      if (path === drive + "/files/root") return file("drive", "my-root");
      if (path === drive + "/files/docs") return file("docs");
      if (path === docs + "/docs") return doc();
      if (path === docs + "/copy-id") return doc("Old", "copy-revision", "copy-id");
      if (path === docs + "/copy-id:batchUpdate") throw new Error("Lost reply");
      return file("docs", "copy-id");
    });
    const result = await adapter.write(
      {
        ...create,
        kind: "copy",
        original: grant("docs"),
        expectedVersion: "r1",
        format: "docs",
        edit,
      },
      signal,
    );
    expect(result).toEqual({ outcome: "unconfirmed" });
    expect(posts().map((call) => call.path)).toEqual([
      drive + "/files/docs/copy",
      docs + "/copy-id:batchUpdate",
    ]);
    expect(posts()[1]?.body).toMatchObject({
      writeControl: { requiredRevisionId: "copy-revision" },
    });
  });

  it("applies an unqualified range to the first visible sheet of the copy", async () => {
    const original = grant("sheets");
    const { adapter, posts } = fixture(({ path }) => {
      if (path === drive + "/files/root") return file("drive", "my-root");
      if (path === drive + "/files/sheets") return file("sheets");
      if (path === drive + "/files/new-id") return file("sheets", "new-id");
      if (path === sheets) return { spreadsheetId: "new-id" };
      const book = workbook();
      const sheet = book.sheets[0];
      if (!sheet) throw new Error("Missing sheet");
      return {
        ...book,
        sheets: [
          {
            ...sheet,
            properties: { ...sheet.properties, sheetId: 1, title: "Hidden", hidden: true },
          },
          sheet,
        ],
      };
    });
    expect(
      await adapter.write(
        {
          ...create,
          kind: "copy",
          original,
          expectedVersion: "drive:25",
          edit: { ...sheetEdit, anchor: "A1", text: "=A2+3" },
        },
        signal,
      ),
    ).toMatchObject({ outcome: "committed" });
    const first = (formulaValue: string) => ({
      data: [
        {
          rowData: expect.arrayContaining([
            { values: expect.arrayContaining([{ userEnteredValue: { formulaValue } }]) },
          ]),
        },
      ],
    });
    expect(posts()[0]?.body).toMatchObject({ sheets: [first("=A2"), first("=A2+3")] });
  });

  it("does not flatten unsupported Sheets features or overwrite a changed source", async () => {
    const original = grant("sheets");
    const { adapter, posts } = fixture(({ path }) => {
      if (path === drive + "/files/root") return file("drive", "my-root");
      if (path === drive + "/files/sheets") return file("sheets");
      return { ...workbook(), namedRanges: [{ name: "Reference" }] };
    });
    expect(
      await adapter.write(
        { ...create, kind: "copy", original, expectedVersion: "drive:25" },
        signal,
      ),
    ).toEqual({ outcome: "refused" });
    expect(posts()).toHaveLength(0);
  });

  it("never edits a source returned in place of a new copy", async () => {
    const { adapter, posts } = fixture(({ path }) => {
      if (path === drive + "/files/root") return file("drive", "my-root");
      if (path === docs + "/docs") return doc();
      return file("docs");
    });
    const result = await adapter.write(
      {
        ...create,
        kind: "copy",
        original: grant("docs"),
        expectedVersion: "r1",
        format: "docs",
        edit,
      },
      signal,
    );
    expect(result).toEqual({ outcome: "unconfirmed" });
    expect(posts().map((call) => call.path)).toEqual([drive + "/files/docs/copy"]);
  });
});
