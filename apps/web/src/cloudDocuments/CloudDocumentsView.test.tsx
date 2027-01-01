import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import { decodeProjectId } from "@octant/contracts/projects";
import type { CloudDocumentEntry } from "@octant/contracts/cloud-documents";
import { describe, expect, it, vi } from "vitest";
import { writeHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import DocumentModule from "../dockModules/DocumentModule";
import type { CloudDocuments } from "./cloudDocuments";

const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const checkoutId = decodeCodeCheckoutId("20000000-0000-4000-8000-000000000002");
const revision = "30000000-0000-4000-8000-000000000003";
const next = "40000000-0000-4000-8000-000000000004";
const subject = { mode: "work", projectId, threadId: "meeting" } as const;
const file = { kind: "document", title: "Forecast", opaqueRef: "file-1" } as const;
const paragraph = { kind: "paragraph", text: "Draft", anchor: "section-1" } as const;
const opened = {
  outcome: "opened",
  revision,
  content: paragraph,
  canSave: true,
  canCopy: true,
  copyFormat: "docs",
} as const;
const saved = { outcome: "saved", opaqueRef: file.opaqueRef, revision: next } as const;
const button = (name: string | RegExp) => screen.getByRole("button", { name });

function setup(items: ReadonlyArray<CloudDocumentEntry> = [file]) {
  const client = {
    roots: vi.fn(),
    create: vi.fn(),
    browse: vi.fn().mockResolvedValue({ outcome: "listed", items }),
    open: vi.fn().mockResolvedValue(opened),
    openLink: vi.fn().mockResolvedValue({ outcome: "resolved", item: file }),
    save: vi.fn().mockResolvedValue(saved),
    saveCopy: vi.fn().mockResolvedValue({ ...saved, opaqueRef: "new-file" }),
    reconcile: vi.fn().mockResolvedValue(saved),
  };
  const documents: CloudDocuments = {
    scopeKey: "grant-1",
    client,
    roots: [
      {
        opaqueRef: "personal",
        label: "Drive",
        account: "Lea",
        service: "files",
        route: "Personal",
        access: "read-write",
      },
      {
        opaqueRef: "work",
        label: "OneDrive",
        canOpenLink: true,
        account: "Lea at work",
        service: "files",
        route: "Microsoft",
        access: "read-only",
      },
      {
        opaqueRef: "mail",
        label: "Outlook",
        account: "Lea",
        service: "mail",
        route: "Microsoft",
        access: "read-only",
      },
    ],
    destinations: [
      {
        opaqueRef: "folder-1",
        account: "Lea",
        label: "Reports",
        formats: ["docs", "docx", "sheets", "slides"],
      },
    ],
  };
  const user = userEvent.setup();
  const dock = (scope: CloudDocuments, mode: "work" | "code" = "work") => (
    <DocumentModule
      cloudDocuments={scope}
      onOpenFile={vi.fn()}
      subject={mode === "work" ? subject : { ...subject, mode, checkoutId }}
    />
  );
  async function open(mode: "work" | "code" = "work") {
    const view = render(dock(documents, mode));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    await screen.findByDisplayValue("Draft");
    return view;
  }
  async function copy(name: string) {
    await user.click(await screen.findByRole("button", { name: /^Save a copy/ }));
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), name);
    await user.click(button("Create copy"));
  }
  return { user, client, documents, dock, open, copy };
}

describe("cloud documents in the Document tool", () => {
  it.each(["SharePoint · b!selected-drive", "b!" + "a".repeat(241)])(
    "hides the SharePoint library identifier while browsing a masked account (%#)",
    async (label) => {
      const { user, client, dock, documents } = setup();
      const roots = documents.roots.map((root) =>
        root.opaqueRef === "work" ? { ...root, label } : root,
      );
      const view = (enabled: boolean) => (
        <FileDisplayMaskContext value={{ enabled }}>
          {dock({ ...documents, roots })}
        </FileDisplayMaskContext>
      );
      const mounted = render(view(true));
      expect(mounted.container.innerHTML).not.toContain("b!");
      await user.click(button(/^SharePoint.*Account 2/));
      const item = await screen.findByRole("button", { name: file.title });
      expect(screen.getByRole("heading", { name: "SharePoint" })).toBeVisible();
      expect(mounted.container.innerHTML).not.toMatch(/b!|Lea/);
      await user.click(item);
      await screen.findByDisplayValue("Draft");
      expect(mounted.container.innerHTML).not.toMatch(/b!|Lea/);
      mounted.rerender(view(false));
      expect(mounted.container).toHaveTextContent(label);
      expect(client.browse.mock.calls[0]?.[0].opaqueRef).toBe("work");
      expect(client.open).toHaveBeenCalledOnce();
    },
  );

  it("shows the document's own text, and edits a passage where it stands", async () => {
    const { user, client, documents, dock } = setup();
    const passages = [
      { anchor: "1", text: "Forecast", style: "title" },
      { anchor: "2", text: "Sales grew." },
      { text: "A chart stands here" },
      { anchor: "4", text: "Costs fell." },
    ] as const;
    client.open.mockImplementation(async ({ anchor = "1" }: { anchor?: string }) => ({
      ...opened,
      content: {
        kind: "paragraph",
        anchor,
        text: passages.find((passage) => "anchor" in passage && passage.anchor === anchor)?.text,
      },
      passages,
    }));
    render(dock(documents));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    // It opens to be read: the whole text, no field and no address to type.
    const text = await screen.findByRole("group", { name: "Document text" });
    expect(text).toHaveTextContent("Sales grew.A chart stands hereCosts fell.");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(button("Save a copy…")).toBeVisible();
    // A passage a text edit would damage has no editor, and the text is one Tab stop.
    const edits = screen.getAllByRole("button", { name: /^Edit / });
    expect(edits.map((edit) => edit.getAttribute("aria-label"))).toEqual([
      "Edit paragraph 1",
      "Edit paragraph 2",
      "Edit paragraph 4",
    ]);
    expect(edits.map((edit) => edit.tabIndex)).toEqual([0, -1, -1]);
    edits[0]?.focus();
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(client.open.mock.calls.map(([input]) => input)).toEqual([
      { opaqueRef: file.opaqueRef },
      { opaqueRef: file.opaqueRef, anchor: "4" },
    ]);
    const field = await screen.findByRole("textbox", { name: "Paragraph 4" });
    expect(field).toHaveFocus();
    // An unfinished edit keeps the other passages closed until it is saved or cancelled.
    await user.type(field, " Again.");
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
    await user.click(button("Cancel"));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(button("Edit paragraph 4")).toHaveFocus();
    await user.click(screen.getByText("Costs fell."));
    await user.type(screen.getByRole("textbox", { name: "Paragraph 4" }), " Again.");
    await user.click(button("Save"));
    expect(client.save.mock.calls[0]?.[0]).toMatchObject({
      edit: { kind: "paragraph", anchor: "4", text: "Costs fell. Again." },
    });
    expect(await screen.findByText("Saved")).toBeVisible();
    await user.click(button("Done"));
    expect(screen.getByText("Costs fell. Again.")).toBeVisible();
  });

  it("says whose sign-in it is on the account's page and not over an opened document", async () => {
    const { user, documents, dock } = setup();
    const line = () => screen.getByText(/Read and write$/).textContent;
    render(dock(documents));
    await user.click(button(/^Drive/));
    // The dot stays with the fact before it, so no line starts with one.
    expect(line()).toBe("Lea\u00a0· Your Google sign-in\u00a0· Read and write");
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    await screen.findByDisplayValue("Draft");
    expect(line()).toBe("Drive\u00a0· Lea\u00a0· Read and write");
  });

  it("keeps naming a sign-in that isn't the person's own over an opened document", async () => {
    const { user, documents, dock } = setup();
    const roots = documents.roots.map((root) => ({ ...root, route: "Company access" }));
    render(dock({ ...documents, roots }));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    await screen.findByDisplayValue("Draft");
    expect(screen.getByText("Drive · Lea · Company access · Read and write")).toBeVisible();
  });

  it.each([
    ["paragraph", "Page layout, pictures and formatting aren't shown."],
    ["shape", "Slide layout, pictures and formatting aren't shown."],
  ] as const)("says on a line of its own what the text of a %s leaves out", async (kind, note) => {
    const { user, client, documents, dock } = setup();
    client.open.mockResolvedValue({
      ...opened,
      content: { kind, anchor: "1", text: "Draft" },
      passages: [{ anchor: "1", text: "Draft" }],
    });
    render(dock(documents));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    const line = await screen.findByText(note);
    expect(line.parentElement).toHaveClass("cloud-document-body");
    expect(line.previousElementSibling).toHaveTextContent("Drive · Lea · Read and write");
  });

  it("says how a copy went with no passage open, and keeps an unconfirmed one checkable", async () => {
    const { user, client, documents, dock, copy } = setup();
    client.open.mockResolvedValue({ ...opened, passages: [{ anchor: "1", text: "Draft" }] });
    render(dock(documents));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    await copy("First copy");
    expect(await screen.findByRole("status")).toHaveTextContent("Copy saved");

    client.saveCopy.mockRejectedValueOnce(new Error("lost reply"));
    await copy("Second copy");
    expect(await screen.findByText(/This save is unconfirmed/)).toBeVisible();
    expect(screen.queryByText("Copy saved")).toBeNull();
    // Nothing is being edited, and no second copy starts over the open question.
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Save a copy/ })).toBeNull();
    client.reconcile.mockResolvedValue({ ...saved, opaqueRef: "new-file" });
    await user.click(button("Check result"));
    expect(client.reconcile.mock.calls[0]?.[0]).toMatchObject({
      opaqueRef: "folder-1",
      operationId: client.saveCopy.mock.calls[1]?.[0].operationId,
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Copy saved");
    expect(button("Save a copy…")).toBeVisible();
  });

  it("offers no editor in a document that can only be read", async () => {
    const { user, client, documents, dock } = setup();
    client.open.mockResolvedValue({
      ...opened,
      canSave: false,
      canCopy: false,
      passages: [{ anchor: "1", text: "Draft" }],
    });
    render(dock(documents));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    expect(await screen.findByText("Draft")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^(Edit|Save)/ })).toBeNull();
    await user.click(screen.getByText("Draft"));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("projects range metadata, accessible cells, the formula bar and draft without changing the opened selection", async () => {
    const title = "Forecast for owner@example.test";
    const { user, client, dock, documents } = setup([{ ...file, title }]);
    const content = {
      kind: "formula",
      anchor: "'Budget Ada   Smith'!C8:D8",
      text: "Rent\tUSD 409",
    };
    client.open.mockResolvedValue({ ...opened, content, copyFormat: "sheets" });
    const view = (enabled: boolean) => (
      <FileDisplayMaskContext value={{ enabled, identities: ["Ada Smith"] }}>
        {dock(documents)}
      </FileDisplayMaskContext>
    );
    const mounted = render(view(true));
    expect(mounted.container.innerHTML).not.toContain("Lea");
    await user.click(button(/Drive.*Account 1/));
    await user.click(await screen.findByRole("button", { name: "Forecast for ••••" }));
    const cell = await screen.findByRole("gridcell", { name: "D8 ••••" });
    await user.click(cell);
    expect(screen.getByRole("grid", { name: "'Budget ••••'!C8:D8" })).toBeVisible();
    const bar = screen.getByRole("textbox", { name: "Cell D8 contents" });
    expect(bar).toHaveValue("••••");
    expect(bar).toHaveAttribute("readonly");
    expect(screen.getByRole("textbox", { name: "Cell or range" })).toHaveValue(
      "'Budget ••••'!C8:D8",
    );
    expect(mounted.container.innerHTML).not.toMatch(/owner@|Lea|Ada|USD 409/);
    mounted.rerender(view(false));
    expect(cell).toHaveFocus();
    expect(cell).toHaveAccessibleName("D8 USD 409");
    const text = "Rent\tUSD 410";
    await user.keyboard("USD 410{Enter}");
    expect(cell).toHaveAccessibleName("D8 USD 410, was USD 409");
    expect(screen.getByText("Was USD 409")).toBeVisible();
    mounted.rerender(view(true));
    // The mark stays. What the cell was is as hidden as what it is.
    expect(cell).toHaveAttribute("data-changed");
    expect(cell).toHaveAccessibleName("D8 ••••");
    expect(bar).toHaveValue("••••");
    await user.click(cell);
    await user.keyboard("x");
    expect(screen.queryByRole("textbox", { name: /^Edit cell/ })).toBeNull();
    const setData = vi.fn();
    fireEvent.copy(cell, { clipboardData: { setData } });
    fireEvent.cut(cell, { clipboardData: { setData } });
    expect(setData).not.toHaveBeenCalled();
    expect(button("Save")).toBeDisabled();
    expect(mounted.container.innerHTML).not.toMatch(/owner@|Lea|Ada|USD 4/);
    expect(client.save).not.toHaveBeenCalled();
    mounted.rerender(view(false));
    expect(cell).toHaveAccessibleName("D8 USD 410, was USD 409");
    expect(client.open).toHaveBeenCalledExactlyOnceWith(
      { opaqueRef: file.opaqueRef },
      expect.any(AbortSignal),
    );
    await user.click(button("Save"));
    expect(client.save.mock.calls[0]?.[0]).toMatchObject({ revision, edit: { ...content, text } });
  });

  it("keeps a conflicting proposal distinct from an incomplete range and restores the copy form", async () => {
    const { user, client, dock, documents } = setup();
    const content = {
      kind: "formula",
      anchor: "'disk.internal'!A1:B2",
      text: "Current\t192.0.2.1",
    };
    const edit = { ...content, text: "Proposed\t192.0.2.2" };
    client.open.mockResolvedValue({
      ...opened,
      content,
      copyFormat: "sheets",
      draft: { outcome: "conflict", operationId: "proposal", edit, revision },
    });
    const view = (enabled: boolean) => (
      <FileDisplayMaskContext value={{ enabled }}>{dock(documents, "code")}</FileDisplayMaskContext>
    );
    const mounted = render(view(false));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: file.title }));
    await user.click(await screen.findByRole("button", { name: /^Save a copy/ }));
    const name = { name: "Name" };
    fireEvent.change(screen.getByRole("textbox", name), { target: { value: "My copy" } });
    mounted.rerender(view(true));
    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.getByRole("region", { name: "Available range text" }).textContent).toBe(
      "Current\t••••",
    );
    expect(screen.getByRole("textbox", { name: /Formula/ })).toHaveValue("Proposed\t••••");
    expect(mounted.container.innerHTML).not.toMatch(/disk\.internal|192\.0\.2|Lea|My copy/);
    mounted.rerender(view(false));
    expect(screen.getByRole("textbox", name)).toHaveValue("My copy");
    expect(screen.getByRole("textbox", { name: /Formula/ })).toHaveValue(edit.text);
    expect(screen.getByRole("region", { name: "Available range text" }).textContent).toBe(
      content.text,
    );
    expect(client.open).toHaveBeenCalledOnce();
    expect(client.saveCopy).not.toHaveBeenCalled();
  });

  it.each([
    ["paragraph", "Paragraph number", "1", "72", "Page layout and formatting aren't shown."],
    ["shape", "Shape ID", "title", "overview", "Slide layout and formatting aren't shown."],
  ] as const)(
    "reads only the opened %s as text and explains the missing layout",
    async (kind, label, initial, anchor, limitation) => {
      const { client, user, open } = setup();
      const text = '<a href="https://example.test">Notes</a> ' + "Details ".repeat(500);
      const read = { ...opened, canSave: false, canCopy: false };
      client.open
        .mockResolvedValueOnce({ ...read, content: { kind, anchor: initial, text: "Draft" } })
        .mockResolvedValueOnce({ ...read, content: { kind, anchor, text } });
      const view = await open();
      const input = screen.getByRole("textbox", { name: label });
      await user.clear(input);
      await user.keyboard(anchor);
      expect(client.open).toHaveBeenCalledTimes(1);
      expect(screen.getByDisplayValue("Draft")).toBeVisible();
      await user.keyboard("{Enter}");
      const field = await screen.findByRole("textbox", {
        name: new RegExp(anchor + " · Read only$"),
      });
      expect(field).toHaveAccessibleDescription(limitation);
      expect(field).toHaveValue(text);
      expect(field).toHaveAttribute("readonly");
      button("Open selection").focus();
      await user.tab();
      expect(field).toHaveFocus();
      await user.keyboard("x");
      expect(field).toHaveValue(text);
      if (!(field instanceof HTMLTextAreaElement)) throw new Error("Expected a text area.");
      Object.defineProperties(field, {
        clientHeight: { value: 300 },
        scrollHeight: { value: 3500 },
      });
      await user.keyboard("{Control>}{End}{/Control}");
      expect(field.selectionStart).toBe(text.length);
      expect(field.scrollTop).toBe(3200);
      await user.keyboard("{Control>}{Home}{/Control}");
      expect(field.selectionEnd).toBe(0);
      expect(field.scrollTop).toBe(0);
      expect(field).toHaveFocus();
      expect(view.container.querySelector("a,img,iframe,script")).toBeNull();
      expect(client.open.mock.calls.map(([request]) => request)).toEqual([
        { opaqueRef: file.opaqueRef },
        { opaqueRef: file.opaqueRef, anchor },
      ]);
      expect(client.save).not.toHaveBeenCalled();
      expect(client.saveCopy).not.toHaveBeenCalled();
    },
  );

  it("keeps the entire byte limit readable as inert plain text by keyboard", async () => {
    const { client, documents, dock, user } = setup();
    const text = '<img src="https://example.test/image">\nRésumé'.padEnd(65_534, "x");
    const base64 = Buffer.from(text).toString("base64");
    client.open.mockResolvedValue({
      ...opened,
      content: { kind: "bytes", base64 },
      canSave: false,
      canCopy: false,
    });
    const view = render(dock(documents, "code"));
    await user.click(button(/^OneDrive/));
    await user.click(await screen.findByRole("button", { name: file.title }));
    const preview = await screen.findByRole("region", { name: "Plain text preview" });
    expect(screen.getByText(/Read only · 65,536 bytes/)).toBeVisible();
    button("Back").focus();
    await user.tab();
    expect(preview).toHaveFocus();
    expect(preview.textContent).toBe(text);
    expect(view.container.querySelector("a,img,iframe,script,textarea")).toBeNull();
    Object.defineProperties(preview, {
      clientHeight: { value: 300 },
      scrollHeight: { value: 3500 },
    });
    await user.keyboard("{End}");
    expect(preview.scrollTop).toBe(3200);
    await user.keyboard("{Shift>}{Home}{/Shift}");
    expect(preview.scrollTop).toBe(3200);
    await user.keyboard("{Home}");
    expect(preview.scrollTop).toBe(0);
    expect(preview).toHaveFocus();
    await user.tab({ shift: true });
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: file.title })).toBeVisible();
    expect(preview).not.toBeInTheDocument();
    expect(client.open).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["binary", "UEsDAAA=", "5 bytes"],
    ["invalid UTF-8", "/w==", "1 byte"],
    ["oversized", btoa("x".repeat(65_537)), "65,537 bytes"],
  ])("withholds a text preview for %s bytes", async (_, base64, size) => {
    const { client, documents, dock, user } = setup();
    client.open.mockResolvedValue({
      ...opened,
      content: { kind: "bytes", base64 },
      canSave: false,
      canCopy: false,
    });
    render(dock(documents));
    await user.click(button(/^OneDrive/));
    await user.click(await screen.findByRole("button", { name: file.title }));
    expect(await screen.findByText("A preview isn't available for this file.")).toBeVisible();
    expect(screen.getByText("Read only · " + size)).toBeVisible();
    expect(screen.queryByRole("region", { name: "Plain text preview" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
  });

  for (const mode of ["work", "code"] as const) {
    it(
      "reads the opened Sheet coordinates by keyboard and drops them with the grant in " + mode,
      async () => {
        const { user, client, open, dock, documents } = setup();
        const anchor = "'Q1! Lee''s costs'!Z27:AB28";
        const formula = '=HYPERLINK("https://example.test","<b>Open</b>")';
        const long = "note ".repeat(500);
        client.open
          .mockResolvedValueOnce({
            ...opened,
            content: { kind: "formula", anchor: "A1", text: "Draft" },
            canSave: false,
            canCopy: false,
          })
          .mockResolvedValueOnce({
            ...opened,
            content: { kind: "formula", anchor, text: "Food\t\t" + formula + "\n\t" + long + "\t" },
            canSave: false,
            canCopy: false,
          });
        const view = await open(mode);
        fireEvent.change(screen.getByRole("textbox", { name: "Cell or range" }), {
          target: { value: anchor },
        });
        await user.click(button("Open selection"));
        const grid = await screen.findByRole("grid", { name: anchor });
        expect(grid).toHaveAttribute("aria-readonly", "true");
        expect(
          within(grid)
            .getAllByRole("columnheader")
            .map((cell) => cell.textContent),
        ).toEqual(["", "Z", "AA", "AB"]);
        expect(
          within(grid)
            .getAllByRole("rowheader")
            .map((cell) => cell.textContent),
        ).toEqual(["27", "28"]);
        expect(
          within(grid)
            .getAllByRole("gridcell")
            .map((cell) => cell.textContent),
        ).toEqual(["Food", "", formula, "", long, ""]);
        expect(screen.queryByRole("link")).toBeNull();
        expect(view.container.querySelector("textarea")).toBeNull();
        // The account can write, but this file can be neither saved nor copied.
        expect(
          screen.getByText(
            "These cells can only be read here. Formats and formula results aren't shown.",
          ),
        ).toBeVisible();
        const typed = screen.getByRole("textbox", { name: "Cell or range" });
        fireEvent.change(typed, { target: { value: "A1:B2" } });
        expect(grid).toHaveAccessibleName(anchor);
        const contents = (cell: string) =>
          screen.getByRole("region", { name: "Cell " + cell + " contents" });
        contents("Z27").focus();
        await user.tab();
        expect(screen.getByRole("gridcell", { name: "Z27 Food" })).toHaveFocus();
        await user.keyboard("{ArrowRight}");
        expect(contents("AA27")).toHaveTextContent("Empty cell");
        await user.keyboard("{End}");
        expect(contents("AB27").textContent).toBe(formula);
        await user.keyboard("{ArrowDown}{ArrowLeft}");
        expect(contents("AA28").textContent).toBe(long);
        await user.keyboard("{Control>}{End}{/Control}");
        expect(screen.getByRole("gridcell", { name: "AB28 Empty cell" })).toHaveFocus();
        expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
        await user.tab({ shift: true });
        expect(contents("AB28")).toHaveFocus();
        expect(client.open.mock.calls.map(([request]) => request)).toEqual([
          { opaqueRef: file.opaqueRef },
          { opaqueRef: file.opaqueRef, anchor },
        ]);
        expect(client.save).not.toHaveBeenCalled();
        expect(client.saveCopy).not.toHaveBeenCalled();
        view.rerender(dock({ ...documents, roots: documents.roots.slice(1) }, mode));
        expect(screen.queryByRole("grid")).toBeNull();
        expect(view.container.textContent).not.toContain(formula);
        await user.click(button(/OneDrive/));
        expect(screen.queryByRole("status", { name: "Formula bar" })).toBeNull();
        expect(client.open).toHaveBeenCalledTimes(2);
      },
    );

    it.each([
      [paragraph, "Revised paragraph"],
      [{ kind: "shape", anchor: "title", text: "Draft" }, "Revised heading"],
      [{ kind: "formula", anchor: "Budget!A1", text: "Draft" }, "=B1+B2"],
    ] as const)(
      "commits one verified selection in " + mode + " with a single Save (%j)",
      async (content, text) => {
        const { user, client, open } = setup();
        client.open.mockResolvedValue({ ...opened, content });
        await open(mode);
        fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: text } });
        await user.click(button("Save"));
        expect(await screen.findByText("Saved")).toBeVisible();
        expect(client.save).toHaveBeenCalledTimes(1);
        expect(client.save.mock.calls[0]?.[0]).toEqual({
          opaqueRef: file.opaqueRef,
          operationId: expect.any(String),
          revision,
          edit: { ...content, text },
        });
        expect(button("Save")).toBeDisabled();
        expect(client.saveCopy).not.toHaveBeenCalled();
      },
    );
  }

  it("edits the opened range in its own cells and compares a conflicting draft with the current version", async () => {
    const { user, client, dock, documents } = setup();
    const content = { kind: "formula", anchor: "Costs!C8:D8", text: "Rent\t=E8" };
    const sheet = { ...opened, content, canSave: false, copyFormat: "sheets" };
    client.open.mockResolvedValueOnce(sheet).mockResolvedValueOnce({
      ...sheet,
      revision: next,
      content: { ...content, text: "Rent\t100" },
    });
    client.saveCopy.mockResolvedValueOnce({ outcome: "conflict" });
    render(dock(documents));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    await screen.findByRole("grid", { name: content.anchor });
    expect(screen.getByText("Drive · Lea · Changes are saved as a copy")).toBeVisible();
    // One short line over the table. The account can write, so nothing says read only.
    expect(screen.getByText("Formats and formula results aren't shown.")).toBeVisible();
    expect(screen.queryByRole("heading", { name: /Costs!/ })).toBeNull();
    expect(screen.queryByText(/for reading|Read only/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    // The cells stand on the page once.
    expect(screen.queryByText("Edit as text")).toBeNull();
    expect(screen.queryByRole("textbox", { name: /Formula/ })).toBeNull();
    const text = "Rent\t=E8+1";
    await user.dblClick(screen.getByRole("gridcell", { name: "D8 =E8" }));
    await user.keyboard("+1{Enter}");
    expect(screen.getByRole("gridcell", { name: "D8 =E8+1, was =E8" })).toHaveFocus();
    expect(screen.getByText("1 unsaved change")).toBeVisible();
    expect(button("Open selection")).toBeDisabled();
    await user.click(button("Save a copy…"));
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /Reports/ }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Costs");
    await user.click(button("Create copy"));
    const current = await screen.findByRole("grid", { name: "Current version · Costs!C8:D8" });
    expect(within(current).getByRole("gridcell", { name: "D8 100" })).toBeVisible();
    expect(current).toHaveAttribute("aria-readonly", "true");
    // The proposal can still be edited, and is compared with what is there now.
    const mine = screen.getByRole("grid", { name: "Your version · Costs!C8:D8" });
    expect(mine).not.toHaveAttribute("aria-readonly");
    expect(within(mine).getByRole("gridcell", { name: "D8 =E8+1, now 100" })).toBeVisible();
    expect(screen.getByText("1 cell differs from the current version")).toBeVisible();
    expect(screen.getAllByText("Formats and formula results aren't shown.")).toHaveLength(1);
    expect(client.saveCopy).toHaveBeenCalledTimes(1);
    expect(client.saveCopy.mock.calls[0]?.[0]).toMatchObject({
      revision,
      opaqueRef: file.opaqueRef,
      edit: { ...content, text },
    });
    expect(client.save).not.toHaveBeenCalled();
    // What a change came to stands under the table it was made in, over the alert
    // and the current version, and stays while the copy is prepared.
    const count = screen.getByText("1 cell differs from the current version");
    const alert = screen.getByText("The original changed. Your edits are still here.");
    const above = (one: Element, other: Element) =>
      one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(above(mine, count) && above(count, alert)).toBeTruthy();
    // The copy writes the marked cells over someone else's, so the form says it.
    await user.click(button("Save a copy…"));
    const own =
      "Use my version of the marked cell in the copy, even if someone else changed that cell";
    expect(screen.getByRole("checkbox", { name: own })).not.toBeChecked();
    expect(screen.getByText("Confirm that the copy gets your version.")).toBeVisible();
    expect(count).toHaveTextContent("1 cell differs from the current version");
    await user.click(button("Cancel"));
    await user.click(within(mine).getByRole("gridcell", { name: "C8 Rent" }));
    await user.paste("1\t2\t3");
    expect(count).toHaveTextContent("Nothing was pasted. The copied cells don't fit from C8.");
    await user.keyboard("Rent and power{Enter}");
    expect(above(button("Undo"), alert)).toBeTruthy();
    await user.click(button("Save a copy…"));
    expect(
      screen.getByRole("checkbox", {
        name: "Use my version of the 2 marked cells in the copy, even where someone else changed them",
      }),
    ).toBeVisible();
  });

  async function openRange(content: { kind: "formula"; anchor: string; text: string }) {
    const parts = setup();
    const { user, client, dock, documents } = parts;
    client.open.mockResolvedValue({ ...opened, content, canSave: false, copyFormat: "sheets" });
    const view = render(dock(documents));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    await screen.findByRole("textbox", { name: "Cell or range" });
    return { ...parts, view };
  }
  const costs = {
    kind: "formula",
    anchor: "Costs!C8:E10",
    text: "a\tb\tc\nd\te\tf\ng\th\t",
  } as const;

  it("pastes a block into the table, refuses one that does not fit and undoes a paste as one step", async () => {
    const { user, copy, client } = await openRange(costs);
    await user.click(screen.getByRole("gridcell", { name: "C8 a" }));
    await user.paste("1\t2\n3\t4");
    expect(screen.getByRole("gridcell", { name: "D9 4, was e" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(/^4 unsaved changes$/);
    expect(screen.getAllByRole("gridcell", { selected: true })).toHaveLength(4);
    await user.click(screen.getByRole("gridcell", { name: "E8 c" }));
    await user.paste("1\t2\n3\t4");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing was pasted. The copied cells don't fit from E8.",
    );
    await user.paste('"one\ntwo"');
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing was pasted. A copied cell holds a tab or a line break.",
    );
    expect(screen.getByRole("gridcell", { name: "E8 c" })).toBeVisible();
    // The words for what was refused go with the next change.
    await user.keyboard("{Delete}");
    expect(screen.getByRole("status")).toHaveTextContent(/^5 unsaved changes$/);
    const undo = button("Undo");
    await user.click(undo);
    await user.click(undo);
    for (const name of ["C8 a", "D8 b", "C9 d", "D9 e", "E8 c"])
      expect(screen.getByRole("gridcell", { name })).toBeVisible();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    // Held back, and still where the keyboard is.
    expect(undo).toHaveAttribute("aria-disabled", "true");
    expect(undo).toHaveFocus();
    // What is saved is the whole range as one text, its blank last cell too.
    await user.click(screen.getByRole("gridcell", { name: "D10 h" }));
    await user.keyboard("007{Enter}");
    await copy("Costs");
    expect(client.saveCopy.mock.calls[0]?.[0]).toMatchObject({
      edit: { ...costs, text: "a\tb\tc\nd\te\tf\ng\t007\t" },
    });
    // The copy took the change with it: the table is the original again.
    expect(await screen.findByText("Copy saved")).toBeVisible();
    expect(screen.getByRole("gridcell", { name: "D10 h" })).toBeVisible();
    expect(button("Undo")).toHaveAttribute("aria-disabled", "true");
  });

  it("holds the table while a copy is prepared and while another address is typed", async () => {
    const { user } = await openRange(costs);
    const cell = screen.getByRole("gridcell", { name: "C8 a" });
    const asText =
      "In changed cells, dates, percentages and amounts such as 12.50 or 1,200 are saved as text.";
    await user.click(button("Save a copy…"));
    expect(screen.queryByText(asText)).toBeNull();
    await user.click(button("Cancel"));
    await user.click(cell);
    await user.keyboard("A{Enter}");
    const grid = screen.getByRole("grid");
    expect(grid).not.toHaveAttribute("aria-readonly");
    await user.click(button("Save a copy…"));
    expect(screen.getByText(asText)).toBeVisible();
    const refusesTyping = async () => {
      expect(grid).toHaveAttribute("aria-readonly", "true");
      await user.click(cell);
      await user.keyboard("x{Delete}");
      await user.paste("y");
      expect(screen.queryByRole("textbox", { name: /^Edit cell/ })).toBeNull();
      expect(screen.getByRole("textbox", { name: "Cell C8 contents" })).toHaveAttribute("readonly");
    };
    await refusesTyping();
    expect(cell).toHaveAccessibleName("C8 A, was a");
    await user.click(button("Cancel"));
    expect(grid).not.toHaveAttribute("aria-readonly");
    // Typed back by hand, there is a step to undo and nothing unsaved.
    await user.click(cell);
    await user.keyboard("a{Enter}");
    const undo = button("Undo");
    expect(undo).not.toHaveAttribute("aria-disabled", "true");
    const address = screen.getByRole("textbox", { name: "Cell or range" });
    await user.type(address, "0");
    await refusesTyping();
    expect(undo).toHaveAttribute("aria-disabled", "true");
    await user.click(undo);
    expect(cell).toHaveAccessibleName("C8 a");
    expect(address).toBeEnabled();
    await user.type(address, "{Backspace}");
    await user.click(undo);
    expect(cell).toHaveAccessibleName("C8 A, was a");
  });

  it.each([
    ["the account can only read", "cell"],
    ["the account can only read", "bar"],
    ["no destination is left", "cell"],
    ["no destination is left", "bar"],
  ])("keeps the first change being typed when %s (in the %s)", async (lost, place) => {
    const { user, dock, documents, view } = await openRange(costs);
    const cell = screen.getByRole("gridcell", { name: "C8 a" });
    await user.click(cell);
    if (place === "bar")
      await user.clear(screen.getByRole("textbox", { name: "Cell C8 contents" }));
    await user.keyboard("Typed words");
    view.rerender(
      dock(
        lost === "no destination is left"
          ? { ...documents, destinations: [] }
          : {
              ...documents,
              roots: documents.roots.map((root) => ({ ...root, access: "read-only" as const })),
            },
      ),
    );
    expect(cell).toHaveAccessibleName("C8 Typed words, was a");
    expect(screen.getByRole("grid")).toHaveAttribute("aria-readonly", "true");
    expect(screen.getByRole("status")).toHaveTextContent(/^1 unsaved change$/);
    // The line over the table says why it takes no more, with the change still
    // unsaved. An account that can only read says so over the page instead.
    const onlyRead = /These cells can only be read here\./;
    if (lost === "no destination is left") expect(screen.getByText(onlyRead)).toBeVisible();
    else expect(screen.queryByText(onlyRead)).toBeNull();
    view.rerender(dock(documents));
    expect(cell).toHaveAccessibleName("C8 Typed words, was a");
    expect(screen.queryByText(onlyRead)).toBeNull();
    expect(button("Save a copy…")).toBeEnabled();
  });

  it("shows a range whose cells are uncertain once, as text that can be edited", async () => {
    const text = "a\tb\nc";
    const { user, copy, client } = await openRange({ ...costs, text });
    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.getAllByText(/The range may be incomplete/)).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Available range text" })).toBeNull();
    const field = screen.getByRole("textbox", { name: /Formula/ });
    expect(field).toHaveValue(text);
    // Correcting the text never swaps the field for a table under the caret.
    fireEvent.change(field, { target: { value: costs.text } });
    expect(field).toBeVisible();
    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.getByText("Unsaved changes")).toBeVisible();
    await user.click(field);
    await copy("Costs");
    expect(client.saveCopy.mock.calls[0]?.[0]).toMatchObject({ edit: costs });
  });

  it("scopes navigation, search and paging to the selected folder and account", async () => {
    const { user, dock, documents, client } = setup();
    const folder = { kind: "folder", opaqueRef: "finance", title: "Finance" };
    client.browse
      .mockResolvedValueOnce({ outcome: "listed", items: [folder] })
      .mockResolvedValueOnce({ outcome: "listed", items: [] })
      .mockResolvedValueOnce({ outcome: "listed", items: [file], cursor: next });
    render(dock(documents));
    expect(client.browse).not.toHaveBeenCalled();
    await user.click(button(/OneDrive/));
    await user.click(await screen.findByRole("button", { name: /Finance/ }));
    await user.type(screen.getByRole("searchbox"), "costs{Enter}");
    await user.click(await screen.findByRole("button", { name: "Next page" }));
    expect(client.browse.mock.calls.map(([input]) => input)).toEqual([
      { opaqueRef: "work" },
      { opaqueRef: "finance" },
      { opaqueRef: "finance", query: "costs" },
      { opaqueRef: "finance", query: "costs", cursor: next },
    ]);
  });

  it("says what an empty mailbox and a search with no match hold, and clears the search", async () => {
    const { user, dock, documents, client } = setup();
    client.browse.mockResolvedValue({ outcome: "listed", items: [] });
    render(dock(documents));
    await user.click(button(/^Outlook/));
    expect(await screen.findByText("No mail here")).toBeVisible();
    await user.type(screen.getByRole("searchbox"), "cats{Enter}");
    expect(await screen.findByText("No mail matches.")).toBeVisible();
    await user.click(button("Clear search"));
    expect(await screen.findByText("No mail here")).toBeVisible();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(client.browse.mock.calls.map(([input]) => input)).toEqual([
      { opaqueRef: "mail" },
      { opaqueRef: "mail", query: "cats" },
      { opaqueRef: "mail" },
    ]);
  });

  it("resolves a link only on request and opens the returned item by reference", async () => {
    const { user, dock, documents, client } = setup();
    render(dock(documents));
    await user.click(button(/OneDrive/));
    await user.click(button("Open from link"));
    await user.type(
      screen.getByRole("textbox", { name: "Document link" }),
      "https://example.test/report{Enter}",
    );
    expect(await screen.findByDisplayValue("Draft")).toHaveAttribute("readonly");
    expect(client.openLink.mock.calls[0]?.[0]).toEqual({
      opaqueRef: "work",
      link: "https://example.test/report",
    });
    expect(client.open.mock.calls[0]?.[0]).toEqual({ opaqueRef: file.opaqueRef });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("keeps the proposed change on conflict, compares and copies only to the chosen account and format", async () => {
    const { user, client, open } = setup();
    client.save.mockResolvedValue({ outcome: "conflict" });
    client.open.mockResolvedValueOnce(opened).mockResolvedValue({
      ...opened,
      revision: next,
      content: { ...paragraph, text: "Changed elsewhere" },
    });
    await open();
    const edit = { ...paragraph, text: "Keep this" };
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: edit.text } });
    await user.click(button("Save"));
    expect(await screen.findByText("Changed elsewhere")).toBeVisible();
    expect(screen.getByDisplayValue(edit.text)).toBeVisible();
    expect(client.open.mock.calls[1]?.[0]).toEqual({
      opaqueRef: file.opaqueRef,
      anchor: paragraph.anchor,
    });
    await user.click(button("Save a copy…"));
    expect(button("Create copy")).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Proposal");
    expect(client.saveCopy).not.toHaveBeenCalled();
    expect(button("Create copy")).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /copy of the current version/i }));
    await user.click(button("Create copy"));
    expect(await screen.findByText("Copy saved")).toBeVisible();
    expect(client.saveCopy.mock.calls[0]?.[0]).toEqual({
      opaqueRef: file.opaqueRef,
      revision: next,
      edit,
      operationId: expect.any(String),
      destinationRef: "folder-1",
      name: "Proposal",
      format: "docs",
    });
    expect(client.save).toHaveBeenCalledTimes(1);
  });

  it.each(["refused", "unconfirmed"] as const)(
    "keeps a conflicting edit off the original after a copy returns %s",
    async (outcome) => {
      const { user, client, open } = setup();
      client.save.mockResolvedValueOnce({ outcome: "conflict" });
      client.saveCopy.mockResolvedValueOnce({ outcome });
      client.reconcile.mockResolvedValueOnce({ outcome: "write-refused", operation: "copy" });
      client.open.mockResolvedValueOnce(opened).mockResolvedValue({
        ...opened,
        revision: next,
        content: { ...paragraph, text: "Changed elsewhere" },
      });
      await open();
      fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "Keep this" } });
      await user.click(button("Save"));
      await user.click(await screen.findByRole("button", { name: "Save a copy…" }));
      await user.click(screen.getByRole("checkbox", { name: /copy of the current version/i }));
      await user.click(screen.getByRole("combobox", { name: "Destination" }));
      await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
      await user.type(screen.getByRole("textbox", { name: "Name" }), "Proposal");
      await user.click(button("Create copy"));
      if (outcome === "unconfirmed")
        await user.click(await screen.findByRole("button", { name: "Check result" }));
      expect(await screen.findByText("Changed elsewhere")).toBeVisible();
      expect(screen.getByText(/Couldn't save the earlier change/)).toBeVisible();
      expect(screen.getByDisplayValue("Keep this")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      await user.click(button("Save a copy…"));
      expect(
        screen.getByRole("checkbox", { name: /copy of the current version/i }),
      ).not.toBeChecked();
      expect(client.save).toHaveBeenCalledTimes(1);
      expect(client.saveCopy).toHaveBeenCalledTimes(1);
    },
  );

  it("requires a fresh comparison after a second conflict and keeps the proposed text", async () => {
    const { user, client, open } = setup();
    client.save.mockResolvedValue({ outcome: "conflict" });
    client.saveCopy.mockResolvedValueOnce({ outcome: "conflict" });
    const latest = "50000000-0000-4000-8000-000000000005";
    client.open
      .mockResolvedValueOnce(opened)
      .mockResolvedValueOnce({
        ...opened,
        revision: next,
        content: { ...paragraph, text: "First change" },
      })
      .mockResolvedValueOnce({
        ...opened,
        revision: latest,
        content: { ...paragraph, text: "Another change" },
        draft: {
          edit: { ...paragraph, text: "Older proposal" },
          revision,
          outcome: "conflict",
          operationId: next,
        },
      });
    await open();
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "My edit" } });
    await user.click(button("Save"));
    for (const text of ["First change", "Another change"]) {
      expect(await screen.findByText(text)).toBeVisible();
      expect(screen.getByDisplayValue("My edit")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      await user.click(button("Save a copy…"));
      const choice = screen.getByRole("checkbox", { name: /copy of the current version/i });
      expect(choice).not.toBeChecked();
      await user.click(choice);
      await user.click(screen.getByRole("combobox", { name: "Destination" }));
      await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
      await user.type(screen.getByRole("textbox", { name: "Name" }), "Proposal");
      await user.click(button("Create copy"));
    }
    expect(await screen.findByText("Copy saved")).toBeVisible();
    expect(client.saveCopy.mock.calls.map(([input]) => input.revision)).toEqual([next, latest]);
    expect(client.save).toHaveBeenCalledTimes(1);
  });

  it("withholds a comparison and copy if the requested selection no longer matches", async () => {
    const { user, client, open } = setup();
    client.save.mockResolvedValueOnce({ outcome: "conflict" });
    await open();
    client.open.mockResolvedValueOnce({
      ...opened,
      revision: next,
      content: { ...paragraph, text: "Other selection", anchor: "2" },
    });
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "My edit" } });
    await user.click(button("Save"));
    expect(await screen.findByText("Couldn't open this item")).toBeVisible();
    expect(screen.queryByText("Other selection")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save a copy…" })).toBeNull();
    await user.click(button("Try again"));
    expect(await screen.findByDisplayValue("My edit")).toBeVisible();
    expect(client.saveCopy).not.toHaveBeenCalled();
  });

  it("checks the original operation after interruption without reissuing a write", async () => {
    const { user, client, open } = setup();
    client.save.mockRejectedValue(new Error("private diagnostics"));
    client.reconcile.mockResolvedValueOnce({ outcome: "unconfirmed" });
    await open();
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "Pending edit" } });
    await user.click(button("Save"));
    expect(await screen.findByText(/save is unconfirmed/i)).toBeVisible();
    expect(screen.queryByText(/private diagnostics/)).toBeNull();
    expect(screen.getByDisplayValue("Pending edit")).toHaveAttribute("readonly");
    await user.click(button("Check result"));
    await user.click(button("Check result"));
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(client.save).toHaveBeenCalledTimes(1);
    expect(client.reconcile.mock.calls[0]?.[0]).toEqual({
      opaqueRef: file.opaqueRef,
      operationId: client.save.mock.calls[0]?.[0].operationId,
    });
  });

  it.each([
    ["work", true],
    ["code", false],
  ] as const)(
    "recovers a OneDrive copy in %s without resending it (source changed: %s)",
    async (mode, sourceChanged) => {
      const { user, client, documents, dock, copy } = setup();
      const original = { kind: "bytes", base64: btoa("Original") };
      const current = sourceChanged ? { kind: "bytes", base64: btoa("Updated") } : original;
      const officeFile = { ...opened, canSave: false, content: original, copyFormat: "docx" };
      client.open.mockResolvedValueOnce(officeFile).mockImplementation(async () => ({
        ...officeFile,
        revision: next,
        content: current,
        draft: {
          operationId: client.saveCopy.mock.calls[0]?.[0].operationId,
          edit: original,
          revision,
          outcome: "conflict",
          sourceChanged,
        },
      }));
      client.saveCopy.mockResolvedValueOnce({
        outcome: sourceChanged ? "conflict" : "unconfirmed",
      });
      client.reconcile.mockResolvedValueOnce({ outcome: "conflict" });
      const view = (enabled: boolean) => (
        <FileDisplayMaskContext value={{ enabled, identities: ["Original", "Updated"] }}>
          {dock(documents, mode)}
        </FileDisplayMaskContext>
      );
      const mounted = render(view(false));
      await user.click(button(/OneDrive/));
      await user.click(await screen.findByRole("button", { name: /Forecast/ }));
      await copy("Forecast.docx");
      if (sourceChanged) {
        expect(await screen.findByText(/The original changed/)).toBeVisible();
        expect(screen.getByText("Original")).toBeVisible();
        expect(screen.getByText("Updated")).toBeVisible();
        expect(screen.queryByRole("button", { name: /^Save a copy/ })).toBeNull();
        mounted.rerender(view(true));
        expect(mounted.container.innerHTML).not.toMatch(/Original|Updated/);
        expect(button("Use current version")).toBeDisabled();
        mounted.rerender(view(false));
        await user.click(button("Use current version"));
        expect(screen.queryByText("Original")).toBeNull();
      } else {
        await user.click(await screen.findByRole("button", { name: "Check result" }));
        expect(await screen.findByText(/different name or destination/)).toBeVisible();
        expect(screen.queryByText(/original changed/)).toBeNull();
        expect(screen.queryByRole("button", { name: "Use current version" })).toBeNull();
      }
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      expect(client.saveCopy).toHaveBeenCalledTimes(1);
      await copy("New.docx");
      expect(await screen.findByText("Copy saved")).toBeVisible();
      expect(client.saveCopy).toHaveBeenCalledTimes(2);
      const second = client.saveCopy.mock.calls[1]?.[0];
      expect(second.operationId).not.toBe(client.saveCopy.mock.calls[0]?.[0].operationId);
      expect(second).toMatchObject({
        revision: sourceChanged ? next : revision,
        edit: current,
        destinationRef: "folder-1",
        name: "New.docx",
      });
      expect(client.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["work", "new"],
    ["code", "reopened"],
  ] as const)(
    "drops a %s reader's %s OneDrive proposal when the host hides it",
    async (mode, state) => {
      const { user, client, documents, dock, copy } = setup();
      const edit = { kind: "bytes", base64: btoa("Earlier private bytes") };
      const current = {
        outcome: "opened",
        revision: next,
        canSave: false,
        canCopy: false,
        content: { kind: "bytes", base64: btoa("Current source") },
      };
      client.open
        .mockResolvedValueOnce(
          state === "new"
            ? { ...current, revision, canCopy: true, copyFormat: "docx", content: edit }
            : {
                ...current,
                pendingOperationId: next,
                draft: { operationId: next, outcome: "unconfirmed", edit, revision },
              },
        )
        .mockResolvedValueOnce(current);
      client.saveCopy.mockResolvedValueOnce({ outcome: "unconfirmed" });
      client.reconcile.mockResolvedValueOnce({ outcome: "refused" });
      render(dock(documents, mode));
      await user.click(button(/^OneDrive/));
      await user.click(await screen.findByRole("button", { name: file.title }));
      if (state === "new") await copy("Report.docx");
      expect(await screen.findByText("Earlier private bytes")).toBeVisible();
      await user.click(await screen.findByRole("button", { name: "Check result" }));
      expect(await screen.findByText("Current source")).toBeVisible();
      expect(screen.queryByText("Earlier private bytes")).toBeNull();
      expect(screen.queryByRole("button", { name: "Check result" })).toBeNull();
      expect(screen.queryByText(/unconfirmed|copy saved|couldn't save/i)).toBeNull();
      expect(client.reconcile).toHaveBeenCalledOnce();
      expect(client.saveCopy).toHaveBeenCalledTimes(state === "new" ? 1 : 0);
      expect(client.save).not.toHaveBeenCalled();
    },
  );

  it("retries a failed open with the current Office destinations", async () => {
    const { user, client, documents, dock } = setup();
    const other = {
      opaqueRef: "other",
      label: "Reports",
      account: "Sam",
      formats: ["docx"] as const,
    };
    client.open.mockResolvedValueOnce({ outcome: "refused" }).mockResolvedValueOnce({
      outcome: "opened",
      revision,
      content: { kind: "bytes", base64: btoa("Current source") },
      canSave: false,
      canCopy: false,
      pendingOperationId: next,
    });
    const view = render(dock({ ...documents, destinations: [...documents.destinations, other] }));
    await user.click(button(/^OneDrive/));
    await user.click(await screen.findByRole("button", { name: file.title }));
    expect(await screen.findByText("Couldn't open this item")).toBeVisible();
    view.rerender(dock(documents));
    expect(client.open).toHaveBeenCalledOnce();
    await user.click(button("Try again"));
    expect(await screen.findByRole("button", { name: "Check result" })).toBeEnabled();
    expect(client.open).toHaveBeenCalledTimes(2);
    expect(client.saveCopy).not.toHaveBeenCalled();
  });

  it.each(["shown", "opening", "saving"] as const)(
    "withdraws a pending OneDrive copy when a destination retires while %s",
    async (phase) => {
      const { user, client, documents, dock, copy } = setup();
      const edit = { kind: "bytes", base64: btoa("Private proposal") };
      const current = {
        outcome: "opened",
        revision,
        content: { kind: "bytes", base64: btoa("Current source") },
        canSave: false,
        canCopy: false,
      };
      const pending = {
        ...current,
        pendingOperationId: next,
        draft: { operationId: next, outcome: "unconfirmed", edit, revision },
      };
      const opening = Promise.withResolvers<typeof pending>();
      const saving = Promise.withResolvers<{ outcome: "unconfirmed" }>();
      client.open.mockResolvedValue(current);
      if (phase === "opening") client.open.mockReturnValueOnce(opening.promise);
      else if (phase === "saving")
        client.open.mockResolvedValueOnce({
          ...current,
          canCopy: true,
          copyFormat: "docx",
          content: edit,
        });
      else client.open.mockResolvedValueOnce(pending);
      client.saveCopy.mockReturnValueOnce(saving.promise);
      const view = render(dock(documents));
      await user.click(button(/^OneDrive/));
      await user.click(await screen.findByRole("button", { name: file.title }));
      if (phase === "saving") await copy("Report.docx");
      if (phase === "shown") {
        expect(await screen.findByText("Private proposal")).toBeVisible();
        expect(button("Check result")).toBeEnabled();
      }
      // The source and pane survive a refresh from another window. Display
      // labels can be identical even though the destination grant changed.
      const destinations = documents.destinations.map((d) => ({ ...d, opaqueRef: "replacement" }));
      view.rerender(dock({ ...documents, destinations }));
      if (phase === "saving") expect(client.saveCopy.mock.calls[0]?.[1].aborted).toBe(true);
      await act(async () => {
        opening.resolve(pending);
        saving.resolve({ outcome: "unconfirmed" });
      });
      expect(screen.queryByText("Private proposal")).toBeNull();
      expect(screen.queryByRole("button", { name: "Check result" })).toBeNull();
      expect(client.open).toHaveBeenCalledOnce();
      await user.click(button("Try again"));
      expect(await screen.findByText("Current source")).toBeVisible();
      expect(client.open).toHaveBeenCalledTimes(2);
      expect(client.reconcile).not.toHaveBeenCalled();
      expect(client.saveCopy).toHaveBeenCalledTimes(phase === "saving" ? 1 : 0);
      expect(client.save).not.toHaveBeenCalled();
    },
  );

  it.each(["new", "reopened", "journal", "changed format"] as const)(
    "checks a %s OneDrive copy again without showing old bytes or allowing a duplicate",
    async (state) => {
      const { user, client, documents, dock, copy } = setup();
      const earlier = { kind: "bytes", base64: btoa("Earlier private bytes") };
      const current = {
        outcome: "opened",
        revision,
        canSave: false,
        canCopy: true,
        copyFormat: "docx",
        content: { kind: "bytes", base64: btoa("Current source") },
      };
      client.open
        .mockResolvedValueOnce(
          state === "new"
            ? { ...current, content: earlier }
            : {
                ...current,
                canCopy: false,
                pendingOperationId: next,
                ...(state === "reopened" && {
                  draft: { operationId: next, outcome: "unconfirmed", edit: earlier, revision },
                }),
              },
        )
        .mockResolvedValueOnce(
          state === "changed format"
            ? {
                outcome: "opened",
                revision,
                canCopy: false,
                canSave: false,
                content: current.content,
                pendingOperationId: next,
              }
            : current,
        )
        .mockResolvedValue(current);
      client.saveCopy.mockResolvedValueOnce({ outcome: "unconfirmed" });
      client.reconcile
        .mockResolvedValueOnce({ outcome: "refused" })
        .mockResolvedValueOnce({ outcome: "confirmed", operation: "copy" });
      render(dock(documents, "code"));
      await user.click(button(/^OneDrive/));
      await user.click(await screen.findByRole("button", { name: file.title }));
      if (state === "new") await copy("Report.docx");
      await user.click(await screen.findByRole("button", { name: "Check result" }));
      expect(await screen.findByText("Current source")).toBeVisible();
      expect(screen.queryByText("Earlier private bytes")).toBeNull();
      expect(screen.queryByRole("button", { name: "Save a copy…" })).toBeNull();
      await user.click(button("Check result"));
      // The notice also appears while the reader reloads. Verify it on
      // the reopened file, after the pending action has gone away.
      await waitFor(() => {
        expect(screen.getByText("Current source")).toBeVisible();
        expect(screen.getByText("Copy saved")).toBeVisible();
        expect(screen.queryByRole("button", { name: "Check result" })).toBeNull();
      });
      const id = state === "new" ? client.saveCopy.mock.calls[0]?.[0].operationId : next;
      expect(client.open.mock.calls[1]?.[0]).toEqual({
        opaqueRef: file.opaqueRef,
        checkCopyId: id,
      });
      expect(client.reconcile.mock.calls.map(([input]) => input.operationId)).toEqual([id, id]);
      expect(client.saveCopy).toHaveBeenCalledTimes(state === "new" ? 1 : 0);
      expect(client.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["new", "confirmed"],
    ["new", "write-refused"],
    ["reopened", "confirmed"],
    ["reopened", "write-refused"],
  ] as const)(
    "keeps a %s Sheet copy and its edit pending across a refused check until %s",
    async (state, outcome) => {
      const { user, client, documents, dock, copy } = setup();
      const sheet = {
        ...opened,
        content: { kind: "formula", anchor: "Budget!A1", text: "Draft" },
        canSave: false,
        copyFormat: "sheets",
        copyDestinationRef: "folder-1",
      };
      const operationId = "50000000-0000-4000-8000-000000000005";
      const pending = {
        ...sheet,
        canCopy: false,
        pendingOperationId: operationId,
        draft: {
          operationId,
          revision,
          edit: { ...sheet.content, text: "=B1+B2" },
          outcome: "unconfirmed",
        },
      };
      client.open.mockResolvedValueOnce(state === "new" ? sheet : pending).mockResolvedValue({
        ...sheet,
        revision: next,
        content: { ...sheet.content, text: "Changed elsewhere" },
      });
      if (state === "new") client.saveCopy.mockRejectedValueOnce(new Error("Request lost"));
      client.saveCopy.mockResolvedValueOnce({ outcome: "conflict" });
      client.reconcile
        .mockResolvedValueOnce({ outcome: "refused" })
        .mockResolvedValueOnce({ outcome, operation: "copy" });
      const other = {
        opaqueRef: "other",
        label: "OneDrive",
        account: "Other",
        formats: ["docx"],
      } as const;
      const view = render(
        dock({ ...documents, destinations: [...documents.destinations, other] }, "code"),
      );
      await user.click(button(/^Drive/));
      await user.click(await screen.findByRole("button", { name: file.title }));
      if (state === "new")
        fireEvent.change(await screen.findByDisplayValue("Draft"), { target: { value: "=B1+B2" } });
      expect(await screen.findByDisplayValue("=B1+B2")).toBeVisible();
      view.rerender(dock(documents, "code"));
      expect(screen.getByDisplayValue("=B1+B2")).toBeVisible();
      expect(client.open).toHaveBeenCalledOnce();
      if (state === "new") await copy("Budget");
      const writes = state === "new" ? 1 : 0;
      const original =
        state === "new" ? client.saveCopy.mock.calls[0]?.[0].operationId : operationId;
      await user.click(await screen.findByRole("button", { name: "Check result" }));
      expect(await screen.findByDisplayValue("=B1+B2")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Save a copy…" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      expect(client.open).toHaveBeenCalledTimes(2);
      expect(client.reconcile).toHaveBeenCalledOnce();
      expect(client.saveCopy).toHaveBeenCalledTimes(writes);
      expect(client.save).not.toHaveBeenCalled();

      await user.click(button("Check result"));
      expect(client.reconcile.mock.calls.map(([input]) => input.operationId)).toEqual([
        original,
        original,
      ]);
      if (outcome === "confirmed") {
        expect(await screen.findByDisplayValue("Changed elsewhere")).toBeVisible();
        expect(screen.getByText("Copy saved")).toBeVisible();
        expect(screen.queryByRole("button", { name: "Check result" })).toBeNull();
        expect(client.saveCopy).toHaveBeenCalledTimes(writes);
        expect(client.save).not.toHaveBeenCalled();
        return;
      }

      // Even a proven refusal cannot accept a newer source on the person's behalf.
      expect(await screen.findByText("Unsaved changes")).toBeVisible();
      expect(screen.getByDisplayValue("=B1+B2")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      await copy("Budget retry");
      expect(await screen.findByText("Changed elsewhere")).toBeVisible();
      expect(screen.getByDisplayValue("=B1+B2")).toBeVisible();
      expect(client.saveCopy).toHaveBeenCalledTimes(writes + 1);
      const retry = client.saveCopy.mock.calls[writes]?.[0];
      expect(retry).toMatchObject({
        revision,
        edit: { ...sheet.content, text: "=B1+B2" },
      });
      expect(retry.operationId).not.toBe(original);
      expect(client.save).not.toHaveBeenCalled();
    },
  );

  it("reports a recovered file copy conflict without guessing the cause after a restart", async () => {
    const { user, client, documents, dock } = setup();
    const read = {
      ...opened,
      canSave: false,
      copyFormat: "docx",
      content: { kind: "bytes", base64: btoa("Current file") },
    };
    client.open
      .mockResolvedValueOnce({ ...read, canCopy: false, pendingOperationId: next })
      .mockResolvedValueOnce(read);
    client.reconcile.mockResolvedValueOnce({ outcome: "conflict" });
    render(dock(documents));
    await user.click(button(/^OneDrive/));
    await user.click(await screen.findByRole("button", { name: file.title }));
    await user.click(await screen.findByRole("button", { name: "Check result" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The earlier copy wasn't created. Check the original file and the destination name.",
    );
    expect(screen.queryByText(/original changed/)).toBeNull();
    expect(button("Save a copy…")).toBeEnabled();
    expect(client.saveCopy).not.toHaveBeenCalled();
  });

  it("renders mail as inert text, never follows references and only offers copies of attachments", async () => {
    const message = { kind: "message", title: "Quarterly plan", opaqueRef: "m1" } as const;
    const { user, client, documents, dock } = setup([message]);
    const text = '<img src="https://example.test/tracker"><a href="https://example.test">link</a>';
    client.open
      .mockResolvedValueOnce({ ...opened, content: { kind: "message", text } })
      .mockResolvedValueOnce({
        ...opened,
        content: { kind: "bytes", base64: "aGVsbG8=" },
        copyFormat: "docx",
      });
    client.browse
      .mockResolvedValueOnce({ outcome: "listed", items: [message] })
      .mockResolvedValueOnce({
        outcome: "listed",
        items: [
          { kind: "attachment", opaqueRef: "a1", title: "Report.docx" },
          { kind: "reference", opaqueRef: "r1", title: "Linked report" },
        ],
      });
    const { container } = render(dock(documents));
    await user.click(button(/Outlook/));
    await user.click(await screen.findByRole("button", { name: /Quarterly plan/ }));
    expect(await screen.findByText(text)).toBeVisible();
    expect(container.querySelector("a,img,iframe,script")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save a copy…" })).toBeNull();
    await user.click(button("Show attachments"));
    expect(await screen.findByText("Linked report")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Linked report/ })).toBeNull();
    await user.click(button(/Report.docx/));
    expect(await screen.findByText("hello")).toBeVisible();
    expect(button("Save a copy…")).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await user.click(button("Save a copy…"));
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Report");
    expect(button("Create copy")).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Name" }), ".docx");
    await user.click(button("Create copy"));
    expect(client.saveCopy.mock.calls[0]?.[0]).toMatchObject({
      opaqueRef: "a1",
      destinationRef: "folder-1",
      format: "docx",
      name: "Report.docx",
      edit: { kind: "bytes", base64: "aGVsbG8=" },
    });
    expect(client.save).not.toHaveBeenCalled();
    expect(client.browse.mock.calls[1]?.[0]).toEqual({ opaqueRef: "m1" });
    expect(client.open.mock.calls[1]?.[0]).toEqual({ opaqueRef: "a1" });
  });

  it("lists and opens attachments on request even when the message body is unavailable", async () => {
    const message = { kind: "message", title: "Large message", opaqueRef: "m1" } as const;
    const { user, client, documents, dock } = setup([message]);
    client.open.mockResolvedValueOnce({ outcome: "refused" }).mockResolvedValueOnce({
      ...opened,
      content: { kind: "bytes", base64: "aGVsbG8=" },
      copyFormat: "docx",
    });
    client.browse
      .mockResolvedValueOnce({ outcome: "listed", items: [message] })
      .mockResolvedValueOnce({
        outcome: "listed",
        items: [{ kind: "attachment", opaqueRef: "a1", title: "Report.docx" }],
      });
    render(dock(documents));
    await user.click(button(/Outlook/));
    await user.click(await screen.findByRole("button", { name: "Large message" }));
    expect(await screen.findByText(/Couldn't open the message/)).toBeVisible();
    expect(client.browse).toHaveBeenCalledTimes(1);
    await user.click(button("Show attachments"));
    await user.click(await screen.findByRole("button", { name: "Report.docx" }));
    expect(await screen.findByText("hello")).toBeVisible();
    expect(client.browse.mock.calls[1]?.[0]).toEqual({ opaqueRef: "m1" });
    expect(client.open.mock.calls[1]?.[0]).toEqual({ opaqueRef: "a1" });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("offers only a copy for a non-atomic range, using the chosen destination to check a lost reply", async () => {
    const { user, client, open } = setup();
    client.open.mockResolvedValue({
      ...opened,
      content: { kind: "formula", anchor: "Budget!A1", text: "Draft" },
      canSave: false,
      copyFormat: "sheets",
    });
    client.saveCopy.mockResolvedValueOnce({ outcome: "unconfirmed" });
    client.reconcile.mockResolvedValueOnce({ ...saved, opaqueRef: "new-sheet" });
    await open();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "=B1+B2" } });
    await user.click(button("Save a copy…"));
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Budget");
    await user.click(button("Create copy"));
    await user.click(await screen.findByRole("button", { name: "Check result" }));
    expect(await screen.findByText("Copy saved")).toBeVisible();
    expect(client.reconcile.mock.calls[0]?.[0]).toEqual({
      opaqueRef: "folder-1",
      operationId: client.saveCopy.mock.calls[0]?.[0].operationId,
    });
    expect(client.saveCopy).toHaveBeenCalledTimes(1);
    expect(client.save).not.toHaveBeenCalled();
  });

  it.each(["refused", "unconfirmed"] as const)(
    "says what Octant cannot copy when a sheet's copy comes back %s, and keeps the change",
    async (outcome) => {
      const { user, client, open } = setup();
      client.open.mockResolvedValue({
        ...opened,
        content: { kind: "formula", anchor: "Budget!A1", text: "Draft" },
        canSave: false,
        copyFormat: "sheets",
      });
      client.saveCopy.mockResolvedValueOnce({ outcome });
      client.reconcile.mockResolvedValueOnce({ outcome: "write-refused", operation: "copy" });
      await open();
      fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "=B1+B2" } });
      await user.click(button("Save a copy…"));
      await user.click(screen.getByRole("combobox", { name: "Destination" }));
      await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
      await user.type(screen.getByRole("textbox", { name: "Name" }), "Budget");
      await user.click(button("Create copy"));
      if (outcome === "unconfirmed")
        await user.click(await screen.findByRole("button", { name: "Check result" }));
      expect(await screen.findByDisplayValue("=B1+B2")).toBeVisible();
      expect(
        screen.getByText(
          "The earlier copy wasn't created. Octant can't copy a sheet with parts such as merged cells, charts, filters, dropdowns or protected ranges, and your access may be the reason too.",
        ),
      ).toBeVisible();
      expect(screen.queryByText(/Check your access/)).toBeNull();
    },
  );

  it("says the same of a refused copy that the sheet reopens with", async () => {
    const { client, open } = setup();
    const content = { kind: "formula", anchor: "Budget!A1", text: "Draft" };
    client.open.mockResolvedValue({
      ...opened,
      content,
      canSave: false,
      copyFormat: "sheets",
      draft: { operationId: next, revision, edit: content, outcome: "refused" },
    });
    await open();
    expect(
      await screen.findByText(
        "No copy was created. Octant can't copy a sheet with parts such as merged cells, charts, filters, dropdowns or protected ranges, and your access may be the reason too.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Check your access/)).toBeNull();
  });

  it("does not apply an edit to an anchor that was typed but never opened", async () => {
    const { user, client, open } = setup();
    await open();
    const anchor = screen.getByRole("textbox", { name: "Paragraph number" });
    fireEvent.change(anchor, { target: { value: "2" } });
    expect(screen.getByDisplayValue("Draft")).toHaveAttribute("readonly");
    expect(button("Save a copy…")).toBeDisabled();
    client.open.mockResolvedValueOnce({
      ...opened,
      content: { ...paragraph, anchor: "2", text: "Second" },
    });
    await user.click(button("Open selection"));
    expect(await screen.findByDisplayValue("Second")).toBeVisible();
    expect(client.open.mock.calls[1]?.[0]).toEqual({ opaqueRef: file.opaqueRef, anchor: "2" });
    expect(client.save).not.toHaveBeenCalled();
  });

  it("hides a refused draft until a fresh read of that selection is authorized", async () => {
    const { user, client, open } = setup();
    client.save.mockResolvedValueOnce({ outcome: "refused" });
    await open();
    client.open.mockResolvedValueOnce({ outcome: "refused" });
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "Private edit" } });
    await user.click(button("Save"));
    expect(await screen.findByText("Couldn't open this item")).toBeVisible();
    expect(screen.queryByDisplayValue("Private edit")).toBeNull();
    await user.click(button("Try again"));
    expect(await screen.findByDisplayValue("Private edit")).toBeVisible();
    expect(client.save).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ outcome: "confirmed", operation: "replace" }, "Saved"],
    [{ outcome: "confirmed", operation: "copy" }, "Copy saved"],
    [
      { outcome: "write-refused", operation: "replace" },
      "Couldn't save the earlier change. Check your access.",
    ],
    [saved, "Saved"],
    [{ ...saved, opaqueRef: "new-file" }, "Copy saved"],
    [{ outcome: "conflict" }, "The original changed. The earlier change wasn't saved."],
  ] as const)(
    "reports %j without replay when the reopened selection has no draft",
    async (result, status) => {
      const { user, client, open } = setup();
      client.open
        .mockResolvedValueOnce({
          ...opened,
          canSave: false,
          canCopy: false,
          pendingOperationId: next,
        })
        .mockResolvedValueOnce({
          ...opened,
          revision: next,
          content: { ...paragraph, text: "Current" },
        });
      client.reconcile.mockResolvedValueOnce(result);
      await open();
      await user.click(button("Check result"));
      expect(await screen.findByDisplayValue("Current")).toBeVisible();
      expect(screen.getByText(status).closest("[role]")).toHaveAttribute(
        "role",
        result.outcome === "conflict" || result.outcome === "write-refused" ? "alert" : "status",
      );
      expect(screen.queryByText(/Your edits are still here/)).toBeNull();
      // A lost change says how to go on: the field already holds the original.
      expect(screen.queryAllByText(/Make your change again here/)).toHaveLength(
        result.outcome === "conflict" ? 1 : 0,
      );
      expect(button("Save")).toBeDisabled();
      fireEvent.change(screen.getByDisplayValue("Current"), { target: { value: "New edit" } });
      expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
      expect(client.open.mock.calls[1]?.[0]).toEqual({
        opaqueRef: file.opaqueRef,
        anchor: paragraph.anchor,
      });
      expect(client.save).not.toHaveBeenCalled();
      expect(client.saveCopy).not.toHaveBeenCalled();
      expect(client.reconcile).toHaveBeenCalledTimes(1);
    },
  );

  it("shows just the comparison when the conflicting selection is still available", async () => {
    const { user, client, open } = setup();
    client.open
      .mockResolvedValueOnce({
        ...opened,
        canSave: false,
        canCopy: false,
        pendingOperationId: next,
      })
      .mockResolvedValueOnce({
        ...opened,
        content: { ...paragraph, text: "Current" },
        draft: {
          revision,
          outcome: "conflict",
          operationId: next,
          edit: { ...paragraph, text: "My edit" },
        },
      });
    client.reconcile.mockResolvedValueOnce({ outcome: "conflict" });
    await open();
    await user.click(button("Check result"));
    expect(await screen.findByDisplayValue("My edit")).toBeVisible();
    expect(screen.getByText("Current")).toBeVisible();
    expect(screen.getByText(/Your edits are still here/)).toBeVisible();
    expect(screen.queryByText(/earlier change/)).toBeNull();
    expect(client.save).not.toHaveBeenCalled();
    expect(client.saveCopy).not.toHaveBeenCalled();
  });

  it.each([
    [saved, "Earlier change saved."],
    [{ outcome: "confirmed", operation: "copy" }, "Earlier copy saved."],
    [{ outcome: "conflict" }, "The original changed. The earlier change wasn't saved."],
  ] as const)(
    "keeps %j separate from another selection's unsaved draft",
    async (result, message) => {
      const { user, client, open } = setup();
      client.open
        .mockResolvedValueOnce({
          ...opened,
          canSave: false,
          canCopy: false,
          pendingOperationId: next,
        })
        .mockResolvedValueOnce({
          ...opened,
          draft: {
            revision,
            outcome: "conflict",
            operationId: revision,
            edit: { ...paragraph, text: "Other proposal" },
          },
        });
      client.reconcile.mockResolvedValueOnce(result);
      await open();
      await user.click(button("Check result"));
      expect(await screen.findByDisplayValue("Other proposal")).toBeVisible();
      expect(screen.getByText(message)).toBeVisible();
      expect(screen.getByText(/Your edits are still here/)).toBeVisible();
      expect(screen.getByText("Unsaved changes")).toBeVisible();
      expect(client.save).not.toHaveBeenCalled();
      expect(client.saveCopy).not.toHaveBeenCalled();
    },
  );

  it("ends a pending save only on proof of refusal and keeps the authorized edit", async () => {
    const { user, client, open } = setup();
    client.save.mockResolvedValueOnce({ outcome: "unconfirmed" });
    client.reconcile
      .mockResolvedValueOnce({ outcome: "refused" })
      .mockResolvedValueOnce({ outcome: "write-refused", operation: "replace" });
    await open();
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "Pending edit" } });
    await user.click(button("Save"));
    await user.click(await screen.findByRole("button", { name: "Check result" }));
    expect(await screen.findByDisplayValue("Pending edit")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await user.click(button("Check result"));
    expect(await screen.findByText("Couldn't save your changes. Check your access.")).toBeVisible();
    expect(screen.getByDisplayValue("Pending edit")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Check result" })).toBeNull();
    expect(client.save).toHaveBeenCalledTimes(1);
    expect(client.reconcile.mock.calls.map(([input]) => input.operationId)).toEqual(
      Array(2).fill(client.save.mock.calls[0]?.[0].operationId),
    );
  });

  it("shows a newer pending draft separately from the previous refusal", async () => {
    const { user, client, open } = setup();
    client.save.mockResolvedValueOnce({ outcome: "unconfirmed" });
    client.reconcile
      .mockResolvedValueOnce({ outcome: "write-refused", operation: "replace" })
      .mockResolvedValueOnce({ outcome: "unconfirmed" });
    await open();
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "Older edit" } });
    await user.click(button("Save"));
    client.open.mockResolvedValueOnce({
      ...opened,
      canSave: false,
      canCopy: false,
      pendingOperationId: next,
      draft: {
        revision,
        operationId: next,
        outcome: "unconfirmed",
        edit: { ...paragraph, text: "Newer edit" },
      },
    });
    await user.click(await screen.findByRole("button", { name: "Check result" }));
    expect(await screen.findByDisplayValue("Newer edit")).toBeVisible();
    expect(screen.queryByDisplayValue("Older edit")).toBeNull();
    expect(screen.getByText(/Couldn't save the earlier change/)).toBeVisible();
    await user.click(button("Check result"));
    expect(client.reconcile.mock.calls[1]?.[0].operationId).toBe(next);
    expect(client.save).toHaveBeenCalledTimes(1);
  });

  it("never promotes a reopened refused copy to a replacement without its comparison", async () => {
    const { user, client, open } = setup();
    client.open
      .mockResolvedValueOnce({
        ...opened,
        canSave: false,
        canCopy: false,
        pendingOperationId: next,
        draft: { revision, operationId: next, outcome: "unconfirmed", edit: paragraph },
      })
      .mockResolvedValueOnce({ ...opened, content: { ...paragraph, text: "Changed elsewhere" } });
    client.reconcile.mockResolvedValueOnce({ outcome: "write-refused", operation: "copy" });
    await open();
    await user.click(button("Check result"));
    expect(await screen.findByRole("button", { name: "Save a copy…" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByDisplayValue("Draft")).toBeVisible();
    client.saveCopy.mockResolvedValueOnce({ outcome: "refused" });
    await user.click(button("Save a copy…"));
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Proposal");
    await user.click(button("Create copy"));
    expect(await screen.findByRole("button", { name: "Save a copy…" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(client.saveCopy).toHaveBeenCalledTimes(1);
    expect(client.save).not.toHaveBeenCalled();
  });

  it("checks a journaled operation after restart without a renderer draft", async () => {
    const { user, client, open } = setup();
    client.open.mockResolvedValueOnce({
      ...opened,
      canSave: false,
      canCopy: false,
      pendingOperationId: next,
    });
    client.reconcile.mockResolvedValueOnce({ outcome: "unconfirmed" });
    await open();
    await user.click(button("Check result"));
    expect(client.reconcile.mock.calls[0]?.[0]).toEqual({
      opaqueRef: file.opaqueRef,
      operationId: next,
    });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save a copy…" })).toBeNull();
  });

  it("keeps confirmation visible even if the refreshed selection is unavailable", async () => {
    const { user, client, open } = setup();
    await open();
    client.save.mockResolvedValueOnce({ outcome: "unconfirmed" });
    client.reconcile.mockResolvedValueOnce({ outcome: "confirmed", operation: "replace" });
    client.open.mockResolvedValueOnce({ outcome: "refused" });
    fireEvent.change(screen.getByDisplayValue("Draft"), { target: { value: "Pending edit" } });
    await user.click(button("Save"));
    await user.click(await screen.findByRole("button", { name: "Check result" }));
    expect(await screen.findByText("Couldn't open this item")).toBeVisible();
    expect(screen.getByText("Saved")).toBeVisible();
    expect(screen.queryByDisplayValue("Pending edit")).toBeNull();
    expect(client.save).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "requires a chosen location and format to create a document (lost reply %s)",
    async (lostReply) => {
      const { user, client, dock, documents } = setup();
      client.create.mockResolvedValueOnce(lostReply ? { outcome: "unconfirmed" } : saved);
      client.reconcile.mockResolvedValueOnce({ outcome: "confirmed", operation: "create" });
      render(dock(documents));
      await user.click(button("New document…"));
      expect(button("Create document")).toBeDisabled();
      expect(screen.getByRole("textbox", { name: "Name" })).toBeDisabled();
      expect(screen.getByRole("textbox", { name: "Initial content" })).toBeDisabled();
      await user.click(screen.getByRole("combobox", { name: "Destination" }));
      await user.click(await screen.findByRole("option", { name: /Reports.*Lea/ }));
      await user.type(screen.getByRole("textbox", { name: "Name" }), "Brief");
      await user.click(screen.getByRole("combobox", { name: "Format" }));
      await user.click(await screen.findByRole("option", { name: "Google Docs" }));
      await user.type(screen.getByRole("textbox", { name: "Initial content" }), "New paragraph");
      expect(client.create).not.toHaveBeenCalled();
      await user.click(button("Create document"));
      if (lostReply) {
        await screen.findByRole("button", { name: "Check result" });
        await user.click(button("Back"));
        await user.click(button("New document…"));
        expect(screen.queryByRole("button", { name: "Create document" })).toBeNull();
        expect(client.reconcile).not.toHaveBeenCalled();
        await user.click(await screen.findByRole("button", { name: "Check result" }));
        expect(client.reconcile.mock.calls[0]?.[0]).toEqual({
          opaqueRef: "folder-1",
          operationId: client.create.mock.calls[0]?.[0].operationId,
        });
      }
      expect(await screen.findByText("Document created")).toBeVisible();
      expect(client.create).toHaveBeenCalledTimes(1);
      expect(client.create.mock.calls[0]?.[0]).toEqual({
        destinationRef: "folder-1",
        format: "docs",
        name: "Brief",
        operationId: expect.any(String),
        edit: { kind: "paragraph", anchor: "1", text: "New paragraph" },
      });
      expect(client.save).not.toHaveBeenCalled();
    },
  );

  it("checks a journaled creation only at its chosen destination, without resending the write", async () => {
    const { user, client, dock, documents } = setup();
    const destination = documents.destinations[0];
    if (!destination) throw new Error("Expected a destination");
    const pending = { ...destination, pendingCreationId: next };
    const other = { ...destination, opaqueRef: "other", label: "Archive" };
    client.reconcile
      .mockResolvedValueOnce({ outcome: "unconfirmed" })
      .mockResolvedValueOnce({ outcome: "refused" })
      .mockResolvedValueOnce(saved);
    render(dock({ ...documents, destinations: [other, pending] }, "code"));
    await user.click(button("New document…"));
    const choose = async (name: RegExp) => {
      await user.click(screen.getByRole("combobox", { name: "Destination" }));
      await user.click(await screen.findByRole("option", { name }));
    };
    await choose(/Archive/);
    expect(button("Create document")).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Archive only");
    await user.type(screen.getByRole("textbox", { name: "Initial content" }), "Draft");
    await choose(/Reports/);
    expect(screen.queryByDisplayValue("Archive only")).toBeNull();
    expect(screen.queryByDisplayValue("Draft")).toBeNull();
    await choose(/Archive/);
    expect(screen.getByDisplayValue("Archive only")).toBeVisible();
    expect(screen.getByDisplayValue("Draft")).toBeVisible();
    await choose(/Reports/);
    expect(client.reconcile).not.toHaveBeenCalled();
    await user.click(button("Check result"));
    await user.click(button("Back"));
    await user.click(button("New document…"));
    await choose(/Reports/);
    await user.click(button("Check result"));
    await user.click(button("Check result"));
    expect(await screen.findByText("Document created")).toBeVisible();
    expect(client.reconcile.mock.calls.map(([input]) => input)).toEqual(
      Array(3).fill({ opaqueRef: destination.opaqueRef, operationId: next }),
    );
    await user.click(button("Back"));
    await user.click(button("New document…"));
    await choose(/Reports/);
    expect(button("Create document")).toBeDisabled();
    expect(client.create).not.toHaveBeenCalled();
  });

  it("clears a pending creation only for a verified refusal of that operation kind", async () => {
    const { user, client, dock, documents } = setup();
    const destination = documents.destinations[0];
    if (!destination) throw new Error("Expected a destination");
    client.reconcile
      .mockResolvedValueOnce({ outcome: "write-refused", operation: "copy" })
      .mockResolvedValueOnce({ outcome: "write-refused", operation: "create" });
    render(dock({ ...documents, destinations: [{ ...destination, pendingCreationId: next }] }));
    await user.click(button("New document…"));
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /Reports/ }));
    await user.click(button("Check result"));
    await user.click(button("Check result"));
    expect(await screen.findByText(/Couldn't create the document/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Check result" })).toBeNull();
    expect(client.create).not.toHaveBeenCalled();
  });

  it("follows the latest journal entry without replacing an unsent proposal", async () => {
    const { user, client, dock, documents } = setup();
    const destination = documents.destinations[0];
    if (!destination) throw new Error("Expected a destination");
    const pending = (pendingCreationId: string) =>
      dock({ ...documents, destinations: [{ ...destination, pendingCreationId }] });
    client.reconcile.mockResolvedValueOnce({ outcome: "unconfirmed" }).mockResolvedValueOnce(saved);
    const view = render(dock(documents));
    await user.click(button("New document…"));
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /Reports/ }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Unsent");
    view.rerender(pending(revision));
    expect(screen.queryByDisplayValue("Unsent")).toBeNull();
    await user.click(button("Check result"));
    view.rerender(pending(next));
    await user.click(button("Check result"));
    expect(await screen.findByDisplayValue("Unsent")).toBeVisible();
    expect(client.reconcile.mock.calls.map(([input]) => input.operationId)).toEqual([
      revision,
      next,
    ]);
    expect(client.create).not.toHaveBeenCalled();
  });

  it.each(["thread", "grant", "revocation"])(
    "retires local creation recovery after a change of %s",
    async (change) => {
      const { user, client, dock, documents } = setup();
      client.create.mockRejectedValueOnce(new Error("lost reply"));
      const view = render(dock(documents));
      await user.click(button("New document…"));
      await user.click(screen.getByRole("combobox", { name: "Destination" }));
      await user.click(await screen.findByRole("option", { name: /Reports/ }));
      await user.type(screen.getByRole("textbox", { name: "Name" }), "Private");
      await user.click(screen.getByRole("combobox", { name: "Format" }));
      await user.click(await screen.findByRole("option", { name: "Google Docs" }));
      await user.click(button("Create document"));
      await screen.findByRole("button", { name: "Check result" });
      await user.click(button("Back"));
      if (change === "thread") view.rerender(dock(documents, "code"));
      else if (change === "grant") view.rerender(dock({ ...documents, scopeKey: "grant-2" }));
      else view.rerender(dock({ ...documents, destinations: [] }));
      view.rerender(dock(documents));
      await user.click(button("New document…"));
      expect(button("Create document")).toBeDisabled();
      await user.click(screen.getByRole("combobox", { name: "Destination" }));
      await user.click(await screen.findByRole("option", { name: /Reports/ }));
      expect(screen.queryByRole("button", { name: "Check result" })).toBeNull();
      expect(screen.queryByDisplayValue("Private")).toBeNull();
      expect(client.reconcile).not.toHaveBeenCalled();
      expect(client.create).toHaveBeenCalledTimes(1);
    },
  );

  it("offers only the authorized copy destination even when two accounts have identical labels", async () => {
    const { user, client, dock, documents } = setup();
    const destinations = ["other", "allowed"].map((opaqueRef) => ({
      opaqueRef,
      account: "Lea",
      label: "My Drive",
      formats: ["docs"] as const,
    }));
    client.open.mockResolvedValue({ ...opened, copyDestinationRef: "allowed" });
    const view = render(dock({ ...documents, destinations }));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    await user.click(await screen.findByRole("button", { name: "Save a copy…" }));
    expect(button("Create copy")).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /My Drive.*Lea/ }));
    expect(button("Create copy")).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Report");
    expect(button("Create copy")).toBeEnabled();
    await user.click(button("Create copy"));
    expect(await screen.findByText("Copy saved")).toBeVisible();
    expect(client.saveCopy.mock.calls[0]?.[0].destinationRef).toBe("allowed");
    view.rerender(dock({ ...documents, destinations: destinations.slice(0, 1) }));
    expect(screen.queryByRole("button", { name: "Save a copy…" })).toBeNull();
    view.rerender(dock({ ...documents, destinations, scopeKey: "other-pane" }));
    await user.click(button("New document…"));
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    expect(await screen.findAllByRole("option", { name: /My Drive.*Lea/ })).toHaveLength(2);
  });

  it("honors hidden account names in the chooser and copy form", async () => {
    const { user, dock, documents } = setup();
    writeHideAccountIdentities(true);
    const view = render(dock(documents));
    try {
      expect(view.container.innerHTML).not.toContain("Lea");
      await user.click(button(/^Drive/));
      await user.click(await screen.findByRole("button", { name: /Forecast/ }));
      await user.click(await screen.findByRole("button", { name: "Save a copy…" }));
      await user.click(screen.getByRole("combobox", { name: "Destination" }));
      await screen.findByRole("option", { name: /Reports.*Account 1/ });
      expect(document.body.innerHTML).not.toContain("Lea");
    } finally {
      view.unmount();
      writeHideAccountIdentities(false);
    }
  });
  it("drops late replies on a grant change and does not offer access in Chat or unbound Code", async () => {
    const { client, user, dock, documents } = setup();
    const request = Promise.withResolvers<typeof opened>();
    client.open.mockReturnValueOnce(request.promise);
    const view = render(dock(documents));
    await user.click(button(/^Drive/));
    await user.click(await screen.findByRole("button", { name: /Forecast/ }));
    view.rerender(dock({ ...documents, scopeKey: "grant-2" }));
    await act(async () => request.resolve(opened));
    expect(client.open.mock.calls[0]?.[1].aborted).toBe(true);
    expect(screen.queryByDisplayValue("Draft")).toBeNull();
    for (const mode of ["chat", "code"] as const) {
      view.rerender(
        <DocumentModule
          cloudDocuments={documents}
          subject={{ ...subject, mode }}
          onOpenFile={vi.fn()}
        />,
      );
      expect(screen.queryByRole("button", { name: /Drive/ })).toBeNull();
    }
  });
});
