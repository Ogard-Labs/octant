import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import type { PreviewChunk, PreviewManifest, PreviewTextReply } from "@octant/contracts/previews";
import type { CloudDocuments } from "../cloudDocuments/cloudDocuments";
import DocumentModule from "../dockModules/DocumentModule";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import { useRef, type ReactNode } from "react";
import {
  decodeCodeCheckoutId,
  decodeCodeThreadId,
  decodeCodeRelativePath,
  decodeWorkThread,
  decodeWorkTurnState,
} from "@octant/contracts";
import { workTurnCapabilityFacts } from "@octant/domain";
import { WorkThreadWorkspace } from "../work/WorkThreadWorkspace";
import {
  DocumentComposerProvider,
  DocumentPaneActive,
  useDocumentComposer,
} from "./documentComposer";
import { OfficeEditButton, OfficeEditorScope } from "./OfficeEditor";
import { buildChunk, buildManifest } from "./previewViewTestModel";

const ready = {
  kind: "ready" as const,
  text: "Draft\nNotes",
  revision: "1".repeat(64),
  fileKey: "0".repeat(64),
};
const saved = {
  ...ready,
  kind: "saved" as const,
  revision: "2".repeat(64),
  fileKey: "3".repeat(64),
};
const word = buildManifest({ kind: "document", displayName: "Review.docx", bounds: { blocks: 2 } });
const wordChunks = (lines: readonly string[]) =>
  lines.map((text, index) =>
    buildChunk({
      kind: "document",
      sequence: index,
      descriptor: { kind: "document", blockIndex: index },
      payload: { kind: "document", text },
      isFinal: index === lines.length - 1,
    }),
  );
const paragraphs = wordChunks(["Draft", "Notes"]);

const threadId = decodeCodeThreadId("10000000-0000-4000-8000-000000000001");
const checkoutId = decodeCodeCheckoutId("20000000-0000-4000-8000-000000000002");
const inBothModes = it.each(["work", "code"] as const);
function forMode(mode: "work" | "code", manifest: PreviewManifest): PreviewManifest {
  return mode === "work"
    ? manifest
    : {
        ...manifest,
        target: { ...manifest.target, boundCodeThreadId: threadId },
      };
}

function fixture(
  manifest: PreviewManifest = word,
  chunks: readonly PreviewChunk[] = paragraphs,
  workspace?: ReactNode,
) {
  const target = manifest.target;
  const outcome = { kind: "limited-fidelity" as const, manifest };
  const text = vi.fn<NonNullable<PreviewClient["text"]>>().mockResolvedValue(ready);
  const client = {
    open: vi.fn().mockResolvedValue(outcome),
    readChunks: vi.fn().mockResolvedValue({ kind: "chunks", chunks }),
    refresh: vi.fn().mockResolvedValue(outcome),
    handoff: vi.fn(),
    cancel: vi.fn().mockResolvedValue({ kind: "cancelled" }),
    text,
  };
  const subject = {
    ...(target.boundCodeThreadId
      ? { mode: "code" as const, checkoutId }
      : { mode: "work" as const }),
    projectId: target.projectId,
    threadId,
  };
  function Composer({ reconnecting }: { readonly reconnecting: boolean }) {
    const input = useRef<HTMLTextAreaElement>(null);
    useDocumentComposer({
      ...subject,
      enabled: true,
      checkoutId: subject.mode === "code" ? subject.checkoutId : undefined,
      reconnecting,
      input,
      typedScope: subject.threadId,
      setDraft: vi.fn(),
    });
    return null;
  }
  const view = (
    active = true,
    reconnecting = false,
    scope = "primary",
    cloudDocuments?: CloudDocuments,
    pane = workspace,
    checkout = subject.mode === "code" ? subject.checkoutId : undefined,
  ) => (
    <DocumentComposerProvider scope={scope}>
      <DocumentPaneActive value={active}>
        {pane ?? <Composer reconnecting={reconnecting} />}
      </DocumentPaneActive>
      <DocumentModule
        subject={{ ...subject, ...(checkout && { checkoutId: checkout }) }}
        {...(cloudDocuments ? { cloudDocuments } : {})}
        localDocuments={[
          {
            target,
            origin: "Local",
            ...(checkout && { checkoutPath: decodeCodeRelativePath(target.displayName) }),
          },
        ]}
        previewClient={client}
        onOpenFile={vi.fn()}
      />
    </DocumentComposerProvider>
  );
  const { rerender } = render(view());
  return {
    client,
    text,
    user: userEvent.setup(),
    switchCheckout: () =>
      rerender(
        view(
          true,
          false,
          "primary",
          undefined,
          workspace,
          decodeCodeCheckoutId("20000000-0000-4000-8000-000000000003"),
        ),
      ),
    reconnect: (lost: boolean) => rerender(view(true, lost)),
    grants: (documents?: CloudDocuments) => rerender(view(true, false, "primary", documents)),
    replacePane: (pane: ReactNode, documents?: CloudDocuments) =>
      rerender(view(true, false, "primary", documents, pane)),
    rebind: () => rerender(view(true, true, "other")),
    deactivate: () => rerender(view(false)),
  };
}

const button = (name: string) => screen.getByRole("button", { name });
const edit = () => screen.findByRole("textbox", { name: "Proposed change" });

inBothModes("edits the selected paragraph and refreshes the %s preview", async (mode) => {
  const manifest = forMode(mode, word);
  const { user, text, client } = fixture(manifest);
  const article = await screen.findByRole("article");
  article.focus();
  await user.keyboard("{ArrowDown}");
  await user.click(button("Edit paragraph 2"));
  const field = await edit();
  expect(field).toHaveValue("Notes");
  expect(button("Save")).toBeDisabled();
  await user.clear(field);
  await user.type(field, "Next");
  expect(screen.getByText("Original")).toBeVisible();
  text.mockResolvedValueOnce({ ...saved, text: "Draft\nNext" });
  await user.keyboard("{Control>}{Enter}{/Control}");
  await waitFor(() =>
    expect(text).toHaveBeenLastCalledWith({
      target: manifest.target,
      change: { revision: ready.revision, text: "Draft\nNext" },
    }),
  );
  await waitFor(() => expect(client.open).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("withdraws a pending edit when the Code checkout no longer matches the composer", async () => {
  const { user, text, switchCheckout } = fixture(forMode("code", word));
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " proposal");
  switchCheckout();
  expect(screen.queryByRole("dialog")).toBeNull();
  await screen.findByRole("article");
  expect(screen.queryByRole("button", { name: /Edit paragraph/ })).toBeNull();
  expect(text).toHaveBeenCalledTimes(1);
});

it("retains the proposal beside current text after a conflict and never overwrites the new version", async () => {
  const { user, text } = fixture();
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " proposal");
  text
    .mockResolvedValueOnce({ kind: "conflict" })
    .mockResolvedValueOnce({ ...ready, fileKey: "9".repeat(64), text: "Changed elsewhere\nNotes" });
  await user.click(button("Save"));
  expect(await screen.findByRole("region", { name: "Current file" })).toHaveTextContent(
    "Changed elsewhere",
  );
  expect(screen.getByText(/The file changed\. Reload it/).closest(".callout")).toHaveAttribute(
    "data-tone",
    "warning",
  );
  expect(await edit()).toHaveValue("Draft proposal");
  expect(button("Save")).toBeDisabled();
  await user.keyboard("{Escape}");
  expect(await edit()).toHaveValue("Draft proposal");
  await user.click(button("Cancel"));
  expect(text).toHaveBeenCalledTimes(3);
});

it("withholds the file name and source if masking starts while the editor opens", async () => {
  const user = userEvent.setup();
  const manifest = buildManifest({ kind: "document", displayName: "Ada@example.com.docx" });
  const reply = Promise.withResolvers<PreviewTextReply>();
  const text = vi.fn(() => reply.promise);
  const view = (enabled: boolean) => (
    <FileDisplayMaskContext value={{ enabled }}>
      <OfficeEditorScope
        canRetry={false}
        manifest={manifest}
        reconnecting={false}
        refresh={undefined}
        scope="primary"
        text={text}
      >
        <OfficeEditButton
          manifest={manifest}
          selection={{ kind: "document", index: 0, text: "Draft" }}
        />
      </OfficeEditorScope>
    </FileDisplayMaskContext>
  );
  const mounted = render(view(false));
  await user.click(button("Edit paragraph 1"));
  expect(screen.getByRole("status")).toHaveTextContent("Opening file…");
  mounted.rerender(view(true));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.innerHTML).not.toContain("Ada@example.com");
  await act(async () => reply.resolve({ ...ready, fileKey: manifest.sourceVersion.contentSha256 }));
  expect(screen.queryByRole("button", { name: "Edit paragraph 1" })).toBeNull();
  expect(document.body.innerHTML).not.toMatch(/Ada@example.com|Draft/);
  mounted.rerender(view(false));
  expect(await edit()).toHaveValue("Draft");
  expect(screen.getByRole("dialog")).toHaveTextContent("Ada@example.com.docx");
  expect(text).toHaveBeenCalledTimes(1);
});

it("never uses an old selection against a newer package or after the active thread changes", async () => {
  const { user, text, deactivate } = fixture();
  text.mockResolvedValueOnce({ ...ready, fileKey: "4".repeat(64) });
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  expect(await screen.findByText(/Refresh the preview/)).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  await user.click(button("Cancel"));
  const pending = Promise.withResolvers<PreviewTextReply>();
  text.mockReturnValueOnce(pending.promise);
  await user.click(button("Edit paragraph 1"));
  deactivate();
  await act(async () => pending.resolve(ready));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: /Edit paragraph/ })).toBeNull();
});

inBothModes("%s edits a quoted cell beside multiline text and protects formulas", async (mode) => {
  const manifest = forMode(
    mode,
    buildManifest({
      kind: "workbook",
      displayName: "Costs.xlsx",
      bounds: { worksheets: 1, rows: 2, columns: 2 },
    }),
  );
  const { user, text } = fixture(manifest, [
    buildChunk({
      kind: "workbook",
      sequence: 0,
      isFinal: true,
      descriptor: {
        kind: "workbook",
        worksheet: 1,
        startRow: 1,
        endRow: 2,
        startColumn: 1,
        endColumn: 2,
      },
      payload: {
        kind: "workbook",
        worksheetName: "Costs",
        sheetId: 7,
        rows: [
          ["one\ntwo", 4],
          ["a,b", "a,b"],
        ],
        cellDetails: [{ row: 1, column: 2, formula: "B2*2", result: "cached" }],
      },
    }),
  ]);
  text
    .mockResolvedValueOnce({ ...ready, text: '"one\ntwo",4\n"a,b","a,b"' })
    .mockResolvedValueOnce({ kind: "unsupported" });
  await user.click(await screen.findByRole("gridcell", { name: "4" }));
  expect(screen.queryByRole("button", { name: "Edit B1" })).toBeNull();
  await user.click(screen.getAllByRole("gridcell", { name: "a,b" })[1]!);
  await user.click(button("Edit B2"));
  const field = await edit();
  expect(field).toHaveValue("a,b");
  await user.clear(field);
  await user.type(field, '="hi"');
  await user.click(button("Save"));
  expect(text).toHaveBeenLastCalledWith({
    target: manifest.target,
    workbookCell: { worksheet: 1, sheetId: 7, worksheetName: "Costs", row: 2, column: 2 },
    change: { revision: ready.revision, text: '"one\ntwo",4\n"a,b","=""hi"""' },
  });
  expect(await edit()).toHaveValue('="hi"');
  expect(await screen.findByText(/preserve/)).toBeVisible();
});

function workbookEditor(mode: "work" | "code", display: string | number = 4) {
  const manifest = forMode(
    mode,
    buildManifest({
      kind: "workbook",
      displayName: "Costs.xlsx",
      bounds: { worksheets: 3, rows: 1, columns: 2 },
    }),
  );
  const chunks = ["Costs", "Fees & tax", "Hidden"].map((worksheetName, index) =>
    buildChunk({
      kind: "workbook",
      sequence: index,
      isFinal: index === 2,
      descriptor: {
        kind: "workbook",
        worksheet: index + 1,
        startRow: 1,
        endRow: 1,
        startColumn: 1,
        endColumn: 2,
      },
      payload: {
        kind: "workbook",
        worksheetName,
        ...(index < 2 && { sheetId: 11 + index }),
        rows: [["Total", display]],
      },
    }),
  );
  const workbookCell = {
    worksheet: 2,
    sheetId: 12,
    worksheetName: "Fees & tax",
    row: 1,
    column: 2,
  };
  return {
    ...fixture(manifest, chunks),
    manifest,
    chunks,
    request: { target: manifest.target, workbookCell },
  };
}

inBothModes("%s offers Edit only after a range collapses to one input", async (mode) => {
  const { user, text } = workbookEditor(mode);
  await user.click(await screen.findByRole("gridcell", { name: "Total" }));
  await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
  expect(button("Quote A1:B1")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  expect(text).not.toHaveBeenCalled();
  await user.click(screen.getByRole("gridcell", { name: "4" }));
  expect(button("Edit B1")).toBeVisible();
  await user.keyboard("{Shift>}{ArrowLeft}{/Shift}");
  await user.click(screen.getByRole("tab", { name: "Fees & tax" }));
  expect(button("Edit A1")).toBeVisible();
  expect(screen.getByRole("gridcell", { selected: true })).toHaveTextContent("Total");
});

inBothModes(
  "%s edits the stored decimal and keeps the selected sheet and cell through save and refresh",
  async (mode) => {
    const { user, text, client, request } = workbookEditor(mode, "1,234.51");
    text.mockResolvedValueOnce({ ...ready, text: "Total,1234.5050" }).mockResolvedValueOnce(saved);
    (await screen.findByRole("tab", { name: "Costs" })).focus();
    await user.keyboard("{ArrowRight}");
    await user.click(screen.getByRole("gridcell", { name: "Total" }));
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("gridcell", { selected: true })).toHaveTextContent("1,234.51");
    await user.click(button("Edit B1"));
    expect(await screen.findByRole("dialog", { name: "Edit B1 on sheet 2" })).toBeVisible();
    const field = await edit();
    expect(field).toHaveValue("1234.5050");
    expect(text).toHaveBeenCalledWith(request);
    await user.clear(field);
    await user.type(field, "17");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(text).toHaveBeenLastCalledWith({
      ...request,
      change: { revision: ready.revision, text: "Total,17" },
    });
    await waitFor(() => expect(client.readChunks).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("tab", { name: "Fees & tax" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(button("Edit B1")).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Hidden" }));
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  },
);

it("ignores a cancelled sheet read and compares conflicts only on the reviewed worksheet", async () => {
  const { user, text, request } = workbookEditor("work");
  const first = Promise.withResolvers<PreviewTextReply>();
  text
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ ...ready, text: "Total,4" })
    .mockResolvedValueOnce({ kind: "conflict" })
    .mockResolvedValueOnce({ ...ready, text: "Total,12" });
  await user.click(await screen.findByRole("button", { name: "Edit A1" }));
  await user.click(button("Cancel"));
  await user.click(screen.getByRole("tab", { name: "Fees & tax" }));
  await user.click(screen.getByRole("gridcell", { name: "4" }));
  await user.click(button("Edit B1"));
  await user.type(await edit(), "0");
  await act(async () => first.resolve({ ...ready, text: "Total,8" }));
  await user.click(button("Save"));
  expect(await screen.findByText("12")).toBeVisible();
  expect(await edit()).toHaveValue("40");
  expect(button("Save")).toBeDisabled();
  expect(text).toHaveBeenNthCalledWith(2, request);
  expect(text).toHaveBeenNthCalledWith(4, request);
});

inBothModes("%s edits one PowerPoint line and preserves the title and notes", async (mode) => {
  const manifest = forMode(
    mode,
    buildManifest({
      kind: "slides",
      displayName: "Plan.pptx",
      bounds: { slides: 2 },
    }),
  );
  const { user, text } = fixture(
    manifest,
    [1, 2].map((slide) =>
      buildChunk({
        kind: "slides",
        sequence: slide - 1,
        isFinal: slide === 2,
        descriptor: { kind: "slides", slide },
        payload: { kind: "slides", slideText: "Plan\nBefore", speakerNotes: "Private note" },
      }),
    ),
  );
  text
    .mockResolvedValueOnce({
      ...ready,
      text: "# Plan\n- Before\n> Private note\n---\n# Plan\n- Before\n> Private note",
    })
    .mockResolvedValueOnce({
      ...saved,
      text: "# Plan\n- Before\n> Private note\n---\n# Plan\n- Before today\n> Private note",
    });
  await user.click(await screen.findByRole("button", { name: "Next slide" }));
  await user.click(button("Edit slide 2"));
  expect(await edit()).toHaveValue("Plan");
  await user.click(screen.getByRole("combobox", { name: "Slide text" }));
  await user.click(await screen.findByRole("option", { name: "Line 1" }));
  await user.type(await edit(), " today");
  await user.click(button("Save"));
  expect(text).toHaveBeenLastCalledWith({
    target: manifest.target,
    change: {
      revision: ready.revision,
      text: "# Plan\n- Before\n> Private note\n---\n# Plan\n- Before today\n> Private note",
    },
  });
});

/** Another app's version of a file, in the preview and in the reader. */
function changeFile(
  { client }: Pick<ReturnType<typeof fixture>, "client">,
  file: PreviewManifest,
  chunks: readonly PreviewChunk[],
  text: string,
  digit = "9",
) {
  const fileKey = digit.repeat(64);
  const sourceVersion = { ...file.sourceVersion, contentSha256: fileKey };
  const manifest = { ...file, sourceVersion };
  client.open.mockResolvedValue({ kind: "limited-fidelity", manifest });
  client.refresh.mockResolvedValue({ kind: "limited-fidelity", manifest });
  client.readChunks.mockResolvedValue({
    kind: "chunks",
    chunks: chunks.map((chunk) => ({ ...chunk, sourceVersion })),
  });
  return { ...ready, fileKey, revision: digit.repeat(64), text };
}

const changeWordFile = (
  view: Pick<ReturnType<typeof fixture>, "client">,
  lines: readonly string[],
  digit?: string,
) => changeFile(view, word, wordChunks(lines), lines.join("\n"), digit);

const saves = (text: ReturnType<typeof fixture>["text"]) =>
  text.mock.calls.flatMap(([{ change }]) => (change === undefined ? [] : [change]));

const currentFile = () => screen.queryByRole("region", { name: "Current file" });
const saveButton = () => screen.queryByRole("button", { name: "Save" });

it("reloads a changed file under the proposed text, and saves only when asked", async () => {
  const view = fixture();
  const { user, text } = view;
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " proposal");
  const newer = changeWordFile(view, ["Draft", "Notes", "Added elsewhere"]);
  text.mockResolvedValueOnce({ kind: "conflict" }).mockResolvedValue(newer);
  await user.click(button("Save"));
  await user.click(await screen.findByRole("button", { name: "Reload file" }));

  expect(await edit()).toHaveValue("Draft proposal");
  expect(screen.getByRole("region", { name: "Original" })).toHaveTextContent("Draft");
  expect(currentFile()).toBeNull();
  await waitFor(() => expect(button("Save")).toBeEnabled());
  expect(screen.getByText(/It still has the original text here/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Reload file" })).toBeNull();
  expect(saves(text)).toHaveLength(1);

  text.mockResolvedValueOnce({ ...saved, text: "Draft proposal\nNotes\nAdded elsewhere" });
  await user.click(button("Save"));
  expect(saves(text)[1]).toEqual({
    revision: newer.revision,
    text: "Draft proposal\nNotes\nAdded elsewhere",
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("offers to copy the change, and no Save, when it can't tell where the change belongs", async () => {
  const lines = ["TBD", "Budget", "TBD"];
  const view = fixture(word, wordChunks(lines));
  const { user, text } = view;
  text.mockResolvedValue({ ...ready, text: lines.join("\n") });
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.clear(await edit());
  await user.type(await edit(), "Ola");
  text
    .mockResolvedValueOnce({ kind: "conflict" })
    .mockResolvedValue(changeWordFile(view, ["Kim", "Budget", "TBD"]));
  await user.click(button("Save"));
  expect(screen.queryByRole("button", { name: "Copy change" })).toBeNull();
  await user.click(await screen.findByRole("button", { name: "Reload file" }));

  expect(
    await screen.findByText(
      "The file changed around this place, so Octant can't tell where your change belongs now. Copy it, then choose the place again in the file.",
    ),
  ).toBeVisible();
  expect(screen.getByRole("dialog", { name: "Edit paragraph 1" })).toBeVisible();
  expect(screen.getByRole("region", { name: "Original" })).toHaveTextContent("TBD");
  expect(currentFile()).toHaveTextContent("Kim");
  expect(await edit()).toHaveValue("Ola");
  expect(saveButton()).toBeNull();
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(saves(text)).toHaveLength(1);

  await user.click(button("Copy change"));
  expect(await screen.findByRole("button", { name: "Copied" })).toBeVisible();
  expect(await navigator.clipboard.readText()).toBe("Ola");
  await user.type(await edit(), " N");
  await user.keyboard("{Escape}");
  expect(screen.getByText(/Choose Cancel to discard/)).toBeVisible();
  await user.type(await edit(), ".");
  expect(screen.getByText(/can't tell where your change belongs now/)).toBeVisible();
  expect(saveButton()).toBeNull();
});

it("selects the change for copying by hand when the clipboard refuses it", async () => {
  const view = fixture();
  const { user, text } = view;
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " proposal");
  text
    .mockResolvedValueOnce({ kind: "conflict" })
    .mockResolvedValue(changeWordFile(view, ["Changed elsewhere", "Notes"]));
  await user.click(button("Save"));
  await user.click(await screen.findByRole("button", { name: "Reload file" }));
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("Refused"));
  await user.click(await screen.findByRole("button", { name: "Copy change" }));
  expect(await screen.findByRole("button", { name: "Not copied" })).toBeVisible();
  const field = (await edit()) as HTMLTextAreaElement;
  expect(field).toHaveFocus();
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, "Draft proposal".length]);
});

it("keeps the proposal and asks for the place again when its paragraph moved or is gone", async () => {
  const view = fixture();
  const { user, text } = view;
  (await screen.findByRole("article")).focus();
  await user.keyboard("{ArrowDown}");
  await user.click(button("Edit paragraph 2"));
  await user.type(await edit(), " proposal");
  text
    .mockResolvedValueOnce({ kind: "conflict" })
    .mockResolvedValue(changeWordFile(view, ["New first line", "Draft", "Notes"]));
  await user.click(button("Save"));
  await user.click(await screen.findByRole("button", { name: "Reload file" }));
  expect(await screen.findByText(/can't tell where your change belongs now/)).toBeVisible();
  expect(screen.getByRole("dialog", { name: "Edit paragraph 2" })).toBeVisible();
  expect(currentFile()).toHaveTextContent("Draft");
  expect(await edit()).toHaveValue("Notes proposal");
  expect(saveButton()).toBeNull();

  text.mockResolvedValue({ ...ready, text: "Other" });
  await user.click(button("Reload file"));
  expect(await screen.findByText(/no longer has this place/)).toBeVisible();
  expect(currentFile()).toBeNull();
  expect(await edit()).toHaveValue("Notes proposal");
  expect(button("Copy change")).toBeVisible();
  expect(saveButton()).toBeNull();
});

it("shows after a reload that an unconfirmed save had reached the file", async () => {
  const lines = ["Draft", "Notes", "Draft"];
  const view = fixture(word, wordChunks(lines));
  const { user, text } = view;
  text.mockResolvedValue({ ...ready, text: lines.join("\n") });
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " proposal");
  text.mockRejectedValueOnce(new Error("Disconnected"));
  await user.click(button("Save"));
  expect(await screen.findByText(/confirm the save/)).toBeVisible();
  text.mockRejectedValueOnce(new Error("Disconnected"));
  await user.click(button("Reload file"));
  expect(await screen.findByText(/Couldn't reload the file/)).toBeVisible();
  expect(await edit()).toHaveValue("Draft proposal");

  text.mockResolvedValue(changeWordFile(view, ["Draft proposal", "Notes", "Draft"]));
  await user.click(button("Reload file"));
  expect(await screen.findByText(/already has this text/)).toBeVisible();
  expect(screen.getByRole("dialog", { name: "Edit paragraph 1" })).toBeVisible();
  expect(currentFile()).toHaveTextContent("Draft proposal");
  expect(button("Save")).toBeDisabled();

  await user.type(await edit(), " too");
  expect(screen.getByText(/Save replaces the text it has here now/)).toBeVisible();
  await user.click(button("Save"));
  expect(saves(text)[1]).toEqual({
    revision: "9".repeat(64),
    text: "Draft proposal too\nNotes\nDraft",
  });
});

it("shows the new words of the same place when nothing was typed, with nothing to save", async () => {
  const view = fixture();
  const { user, text } = view;
  const refresh = await screen.findByRole("button", { name: "Refresh preview" });
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await edit();
  const newer = changeWordFile(view, ["Changed elsewhere", "Notes"]);
  text.mockResolvedValue(newer);
  fireEvent.click(refresh);
  await user.click(await screen.findByRole("button", { name: "Reload file" }));

  expect(await screen.findByText(/This is its text now/)).toBeVisible();
  expect(await edit()).toHaveValue("Changed elsewhere");
  expect(screen.getByRole("region", { name: "Original" })).toHaveTextContent("Changed elsewhere");
  expect(currentFile()).toBeNull();
  expect(button("Save")).toBeDisabled();
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(saves(text)).toEqual([]);

  await user.type(await edit(), " too");
  text.mockResolvedValueOnce({ ...saved, text: "Changed elsewhere too\nNotes" });
  await user.click(button("Save"));
  expect(saves(text)).toEqual([{ revision: newer.revision, text: "Changed elsewhere too\nNotes" }]);
});

it("asks for the place again when nothing was typed and another row has its number", async () => {
  const lines = ["Kim", "Open", "Ola", "Open"];
  const view = fixture(word, wordChunks(lines));
  const { user, text } = view;
  text.mockResolvedValue({ ...ready, text: lines.join("\n") });
  const refresh = await screen.findByRole("button", { name: "Refresh preview" });
  screen.getByRole("article").focus();
  await user.keyboard("{ArrowDown}");
  await user.click(button("Edit paragraph 2"));
  await edit();
  text.mockResolvedValue(changeWordFile(view, ["Ola", "Open", "Kim", "Open"]));
  fireEvent.click(refresh);
  await user.click(await screen.findByRole("button", { name: "Reload file" }));

  expect(
    await screen.findByText("The file changed around this place. Choose it again in the file."),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Copy change" })).toBeNull();
  await user.type(await edit(), "ed");
  expect(saveButton()).toBeNull();
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(saves(text)).toEqual([]);
});

it("shows the file's current words only while they are the last ones known", async () => {
  const view = fixture();
  const { user, text } = view;
  const refresh = await screen.findByRole("button", { name: "Refresh preview" });
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " proposal");
  const second = { ...ready, fileKey: "9".repeat(64), text: "Second\nNotes" };
  text.mockResolvedValueOnce({ kind: "conflict" }).mockResolvedValueOnce(second);
  await user.click(button("Save"));
  await waitFor(() => expect(currentFile()).toHaveTextContent("Second"));

  text.mockRejectedValueOnce(new Error("Disconnected"));
  await user.click(button("Reload file"));
  expect(await screen.findByText(/Couldn't reload the file/)).toBeVisible();
  expect(currentFile()).toBeNull();

  text.mockResolvedValue(changeWordFile(view, ["Second", "Notes"]));
  await user.click(button("Reload file"));
  await waitFor(() => expect(currentFile()).toHaveTextContent("Second"));
  changeWordFile(view, ["Third", "Notes"], "8");
  fireEvent.click(refresh);
  await waitFor(() => expect(currentFile()).toBeNull());
});

it("asks for the cell again when a row was put in above it, and keeps the proposal", async () => {
  const view = workbookEditor("work");
  const { user, text, request } = view;
  text.mockResolvedValue({ ...ready, text: "Total,4" });
  await user.click(await screen.findByRole("tab", { name: "Fees & tax" }));
  await user.click(screen.getByRole("gridcell", { name: "4" }));
  await user.click(button("Edit B1"));
  await user.type(await edit(), "0");
  text
    .mockResolvedValueOnce({ kind: "conflict" })
    .mockResolvedValue(changeFile(view, view.manifest, view.chunks, "Month,May\nTotal,4"));
  await user.click(button("Save"));
  await user.click(await screen.findByRole("button", { name: "Reload file" }));
  expect(await screen.findByText(/can't tell where your change belongs now/)).toBeVisible();
  expect(screen.getByRole("dialog", { name: "Edit B1 on sheet 2" })).toBeVisible();
  expect(currentFile()).toHaveTextContent("May");
  expect(await edit()).toHaveValue("40");
  expect(button("Copy change")).toBeVisible();
  expect(saveButton()).toBeNull();
  expect(text).toHaveBeenLastCalledWith(request);
});

it("can't tell where a change belongs once its cell is empty or a formula", async () => {
  const view = workbookEditor("work");
  const { user, text } = view;
  text.mockResolvedValue({ ...ready, text: "Total,4" });
  await user.click(await screen.findByRole("tab", { name: "Fees & tax" }));
  await user.click(screen.getByRole("gridcell", { name: "4" }));
  await user.click(button("Edit B1"));
  await user.type(await edit(), "0");
  text.mockResolvedValueOnce({ kind: "conflict" }).mockResolvedValue({ kind: "unsupported" });
  await user.click(button("Save"));
  await user.click(await screen.findByRole("button", { name: "Reload file" }));
  expect(await screen.findByText(/can't tell where your change belongs now/)).toBeVisible();
  expect(currentFile()).toBeNull();
  expect(await edit()).toHaveValue("40");
  expect(saveButton()).toBeNull();
  await user.type(await edit(), "{Backspace}");
  expect(screen.getByText(/changed around this place\. Choose it again/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Copy change" })).toBeNull();
});

it("keeps the proposal during refresh, blocks changed bytes and clears it on a thread switch", async () => {
  const { user, client, text, deactivate } = fixture();
  const refresh = await screen.findByRole("button", { name: "Refresh preview" });
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " proposal");
  const sourceVersion = { ...word.sourceVersion, contentSha256: "4".repeat(64) };
  client.open.mockResolvedValueOnce({
    kind: "limited-fidelity",
    manifest: { ...word, sourceVersion },
  });
  client.readChunks.mockResolvedValueOnce({
    kind: "chunks",
    chunks: paragraphs.map((item) => ({ ...item, sourceVersion })),
  });
  fireEvent.click(refresh);
  await waitFor(() => expect(client.readChunks).toHaveBeenCalledTimes(2));
  expect(await edit()).toHaveValue("Draft proposal");
  expect(button("Save")).toBeDisabled();
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(text).toHaveBeenCalledTimes(1);
  deactivate();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("refuses duplicate submission and preserves an unconfirmed change for copying", async () => {
  const { user, text } = fixture();
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " proposal");
  const pending = Promise.withResolvers<PreviewTextReply>();
  text.mockReturnValueOnce(pending.promise);
  await user.keyboard("{Control>}{Enter}{Enter}{/Control}{Escape}");
  expect(button("Cancel")).toBeDisabled();
  expect(await edit()).toHaveAttribute("readonly");
  await act(async () => pending.reject(new Error("Disconnected")));
  expect(await screen.findByText(/confirm the save/)).toBeVisible();
  expect(button("Save")).toBeDisabled();
  expect(await edit()).toHaveValue("Draft proposal");
  expect(text).toHaveBeenCalledTimes(2);
});

it("offers no edit for the empty padding between existing cells", async () => {
  const manifest = buildManifest({
    kind: "workbook",
    displayName: "Costs.xlsx",
    bounds: { worksheets: 1, rows: 1, columns: 3 },
  });
  const { user, text } = fixture(manifest, [
    buildChunk({
      kind: "workbook",
      sequence: 0,
      isFinal: true,
      descriptor: {
        kind: "workbook",
        worksheet: 1,
        startRow: 1,
        endRow: 1,
        startColumn: 1,
        endColumn: 3,
      },
      payload: { kind: "workbook", worksheetName: "Costs", sheetId: 1, rows: [["A", "", "C"]] },
    }),
  ]);
  await user.click(await screen.findByRole("gridcell", { name: "A" }));
  await user.keyboard("{ArrowRight}");
  expect(await screen.findByRole("region", { name: "Cell B1 contents" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Edit B1" })).toBeNull();
  await user.keyboard("{ArrowRight}");
  expect(button("Edit C1")).toBeVisible();
  expect(text).not.toHaveBeenCalled();
});

it("offers just notes on a blank slide and never compares another field after a slide conflict", async () => {
  const manifest = buildManifest({
    kind: "slides",
    displayName: "Roadmap.pptx",
    bounds: { slides: 2 },
  });
  const { user, text } = fixture(
    manifest,
    ["", "Plan\nBefore"].map((slideText, index) =>
      buildChunk({
        kind: "slides",
        sequence: index,
        isFinal: index === 1,
        descriptor: { kind: "slides", slide: index + 1 },
        payload: { kind: "slides", slideText },
      }),
    ),
  );
  text
    .mockResolvedValueOnce({ ...ready, text: "\n---\n# Plan\n- Before" })
    .mockResolvedValueOnce({ ...ready, text: "\n---\n# Plan\n- Before" })
    .mockResolvedValueOnce({ kind: "conflict" })
    .mockResolvedValueOnce({
      ...ready,
      fileKey: "4".repeat(64),
      text: "\n---\n# Renamed\n- After",
    });
  const next = await screen.findByRole("button", { name: "Next slide" });
  await user.click(button("Edit slide 1"));
  expect(await edit()).toHaveValue("");
  expect(screen.getByRole("combobox", { name: "Slide text" })).toHaveTextContent("Speaker notes");
  await user.type(await edit(), "Discard this");
  await user.click(button("Cancel"));
  expect(text).toHaveBeenCalledTimes(1);
  await user.click(next);
  await user.click(button("Edit slide 2"));
  await user.type(await edit(), " A");
  await user.click(button("Save"));
  expect(await screen.findByText("Renamed")).toBeVisible();
  await user.clear(await edit());
  await user.type(await edit(), "Plan");
  const menu = screen.getByRole("combobox", { name: "Slide text" });
  expect(menu.matches(":disabled, [aria-disabled=true]")).toBe(true);
  expect(button("Save")).toBeDisabled();
});

it("retains a proposal only for the same active file while its transcript reconnects", async () => {
  const { user, text, reconnect, rebind } = fixture();
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " pending");
  reconnect(true);
  expect(await edit()).toHaveValue("Draft pending");
  expect(button("Save")).toBeDisabled();
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(text).toHaveBeenCalledTimes(1);
  reconnect(false);
  expect(await edit()).toHaveValue("Draft pending");
  expect(button("Save")).toBeEnabled();
  reconnect(true);
  rebind();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("distinguishes a slide with only graphic text from a real Untitled title", async () => {
  const manifest = buildManifest({
    kind: "slides",
    displayName: "Inventory.pptx",
    bounds: { slides: 2 },
  });
  const { user, text } = fixture(
    manifest,
    ["Product table", "Untitled"].map((slideText, index) =>
      buildChunk({
        kind: "slides",
        sequence: index,
        isFinal: index === 1,
        descriptor: { kind: "slides", slide: index + 1 },
        payload: { kind: "slides", slideText },
      }),
    ),
  );
  text.mockResolvedValue({ ...ready, text: "\n---\n# Untitled" });
  await user.click(await screen.findByRole("button", { name: "Edit slide 1" }));
  expect(await edit()).toHaveValue("");
  expect(screen.getByRole("combobox", { name: "Slide text" })).toHaveTextContent("Speaker notes");
  await user.click(button("Cancel"));
  await user.click(button("Next slide"));
  await user.click(button("Edit slide 2"));
  expect(await edit()).toHaveValue("Untitled");
});

function availableDocuments(): CloudDocuments {
  return {
    scopeKey: "available",
    client: {
      create: vi.fn(),
      browse: vi.fn(),
      open: vi.fn(),
      openLink: vi.fn(),
      save: vi.fn(),
      saveCopy: vi.fn(),
      reconcile: vi.fn(),
    },
    roots: [
      {
        opaqueRef: "example",
        label: "Drive",
        account: "Alex",
        service: "files",
        route: "Personal",
        access: "read-only",
      },
    ],
    destinations: [],
  };
}

it("keeps local proposals when refreshed account choices remount the viewer and permits retry", async () => {
  const { user, text, grants, client } = fixture();
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " pending");
  const documents = availableDocuments();
  const opening = Promise.withResolvers<{ kind: "limited-fidelity"; manifest: PreviewManifest }>();
  client.open.mockReturnValueOnce(opening.promise);
  grants(documents);
  expect(await edit()).toHaveValue("Draft pending");
  expect(button("Save")).toBeDisabled();
  await act(async () => opening.resolve({ kind: "limited-fidelity", manifest: word }));
  await waitFor(() => expect(button("Save")).toBeEnabled());
  client.open.mockRejectedValueOnce(new Error("Offline"));
  grants({ ...documents, scopeKey: "refreshed" });
  const retry = await screen.findByRole("button", { name: "Retry preview" });
  expect(button("Save")).toBeDisabled();
  expect(await edit()).toHaveValue("Draft pending");
  await user.click(retry);
  await waitFor(() => expect(button("Save")).toBeEnabled());
  grants();
  await waitFor(() => expect(button("Save")).toBeEnabled());
  expect(await edit()).toHaveValue("Draft pending");
  expect(text).toHaveBeenCalledTimes(1);
  expect(documents.client.open).not.toHaveBeenCalled();
});

function reportThread(access: "plan" | "ask-first", version = access === "plan" ? 2 : 1) {
  return decodeWorkThread({
    id: "10000000-0000-4000-8000-000000000001",
    projectId: word.target.projectId,
    title: "Report",
    lifecycle: "active",
    providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
    modelId: "model-one",
    bindingRevisionId: "30000000-0000-4000-8000-000000000101",
    access,
    version,
    createdAt: "2026-08-01T20:00:00.000Z",
    updatedAt: "2026-08-01T20:00:00.000Z",
  });
}

it("withdraws editing when the active Work thread enters Plan but keeps quoting available", async () => {
  const threadClient = { execute: vi.fn() } as never;
  const pane = (thread: ReturnType<typeof reportThread>) => (
    <WorkThreadWorkspace
      initialThread={thread}
      threadClient={threadClient}
      threadId={thread.id}
      title="Report"
    />
  );
  const { user, text, replacePane } = fixture(word, paragraphs, pane(reportThread("ask-first")));
  await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  await user.type(await edit(), " pending");
  expect(button("Save")).toBeEnabled();
  replacePane(pane(reportThread("plan")), availableDocuments());
  expect(await screen.findByRole("button", { name: "Quote paragraph 1" })).toBeEnabled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: /Edit paragraph/ })).toBeNull();
  expect(text).toHaveBeenCalledTimes(1);
});

it("waits for a running Plan turn to end after the default changes to Ask first", async () => {
  const thread = reportThread("plan");
  const turn = decodeWorkTurnState({
    requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    threadId: thread.id,
    turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    projectId: thread.projectId,
    authority: {
      hostId: "local",
      projectId: thread.projectId,
      bindingRevisionId: thread.bindingRevisionId,
      workingDirectory: "reports",
      confinementPosture: "project-root-confined",
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
    },
    status: "running",
    prompt: "Review the report",
    transcript: [{ role: "user", text: "Review the report" }],
    capabilities: workTurnCapabilityFacts("plan"),
    version: 1,
    acceptedAt: thread.createdAt,
    updatedAt: thread.updatedAt,
  });
  const threadClient = { execute: vi.fn() } as never;
  const running = {
    transcript: vi.fn(async () => ({ threadId: thread.id, turns: [turn], liveCursor: 0 })),
  };
  const completed = {
    transcript: vi.fn(async () => ({
      threadId: thread.id,
      turns: [{ ...turn, status: "completed" }],
      liveCursor: 1,
    })),
  };
  const pane = (initialThread: typeof thread, client: typeof running | typeof completed) => (
    <WorkThreadWorkspace
      changeRevision={0}
      initialThread={initialThread}
      threadClient={threadClient}
      turnClient={client as never}
      threadId={thread.id}
      title="Report"
    />
  );
  const { replacePane } = fixture(word, paragraphs, pane(thread, running));
  await screen.findByText("Review the report");
  const next = reportThread("ask-first", 3);
  replacePane(pane(next, running));
  expect(await screen.findByRole("button", { name: "Quote paragraph 1" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /Edit paragraph/ })).toBeNull();
  replacePane(pane(next, completed));
  expect(await screen.findByRole("button", { name: "Edit paragraph 1" })).toBeEnabled();
});

function idleStreamAfter(dropped: Promise<void>, reason: string) {
  let attempts = 0;
  return vi.fn(async function* (_threadId: string, _cursor: number, signal: AbortSignal) {
    const attempt = ++attempts;
    if (attempt === 1) {
      await dropped;
      if (reason === "snapshot-required") yield { kind: "snapshot-required" };
      return;
    }
    // A current cursor receives no frames until the thread changes.
    await new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    );
  });
}

it.each(["before", "after"])(
  "resumes streaming by cursor when leaving the local viewer %s a failed recovery",
  async (when) => {
    const thread = reportThread("ask-first");
    const drop = Promise.withResolvers<void>();
    const subscribe = idleStreamAfter(drop.promise, "ended");
    const transcript = vi
      .fn()
      .mockResolvedValueOnce({ threadId: thread.id, turns: [], liveCursor: 42 })
      .mockRejectedValue(new Error("Snapshot unavailable"));
    const { user, grants } = fixture(
      word,
      paragraphs,
      <WorkThreadWorkspace
        changeRevision={0}
        initialThread={thread}
        threadClient={{ execute: vi.fn() } as never}
        threadId={thread.id}
        title="Report"
        turnClient={{ transcript, subscribe } as never}
      />,
    );
    grants(availableDocuments());
    await screen.findByRole("button", { name: "Edit paragraph 1" });
    const browse = () => user.click(button("Cloud documents"));
    if (when === "before") await browse();
    await act(async () => drop.resolve());
    if (when === "after") {
      await waitFor(() => expect(transcript).toHaveBeenCalledTimes(2), { timeout: 2000 });
      await browse();
    }
    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2), { timeout: 2500 });
    expect(subscribe).toHaveBeenLastCalledWith(thread.id, 42, expect.any(AbortSignal));
    expect(transcript).toHaveBeenCalledTimes(when === "before" ? 1 : 2);
    await user.click(button("Local document"));
    expect(await screen.findByRole("button", { name: "Edit paragraph 1" })).toBeEnabled();
  },
);

it.each(["ended", "snapshot-required"])(
  "resumes saving after one snapshot when a %s stream reconnects and stays idle",
  async (reason) => {
    const thread = reportThread("ask-first");
    const initial = Promise.withResolvers<never>();
    const requests = Promise.withResolvers<never>();
    const snapshot = Promise.withResolvers<{
      threadId: typeof thread.id;
      turns: [];
      liveCursor: number;
    }>();
    const drop = Promise.withResolvers<void>();
    const recovered = Promise.withResolvers<Awaited<typeof snapshot.promise>>();
    const transcript = vi
      .fn()
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(snapshot.promise)
      .mockReturnValue(recovered.promise);
    const subscribe = idleStreamAfter(drop.promise, reason);
    const { user, text } = fixture(
      word,
      paragraphs,
      <WorkThreadWorkspace
        changeRevision={0}
        initialThread={thread}
        threadClient={{ execute: vi.fn() } as never}
        threadId={thread.id}
        title="Report"
        turnClient={{ transcript, subscribe } as never}
        requestClient={{ list: vi.fn(() => requests.promise) } as never}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
    await user.type(await edit(), " pending");
    await act(async () => initial.reject(new Error("Offline")));
    await waitFor(() => expect(button("Save")).toBeDisabled());
    await act(async () => requests.reject(new Error("Pending requests failed")));
    expect(button("Save")).toBeDisabled();
    await act(async () => snapshot.resolve({ threadId: thread.id, turns: [], liveCursor: 0 }));
    await waitFor(() => expect(button("Save")).toBeEnabled());
    await act(async () => drop.resolve());
    await waitFor(() => expect(button("Save")).toBeDisabled());
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(text).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(transcript).toHaveBeenCalledTimes(3), { timeout: 2000 });
    expect(button("Save")).toBeDisabled();
    await act(async () => recovered.resolve({ threadId: thread.id, turns: [], liveCursor: 0 }));
    await waitFor(() => expect(button("Save")).toBeEnabled(), { timeout: 2000 });
    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2));
    expect(transcript).toHaveBeenCalledTimes(3);
    expect(await edit()).toHaveValue("Draft pending");
  },
);

function notesEditor(notes: string, mode: "work" | "code" = "work") {
  const manifest = forMode(
    mode,
    buildManifest({
      kind: "slides",
      displayName: "Plan.pptx",
      bounds: { slides: 2 },
    }),
  );
  const editor = fixture(
    manifest,
    [1, 2].map((slide) =>
      buildChunk({
        kind: "slides",
        sequence: slide - 1,
        isFinal: slide === 2,
        descriptor: { kind: "slides", slide },
        payload: { kind: "slides", slideText: "Plan", ...(notes ? { speakerNotes: notes } : {}) },
      }),
    ),
  );
  return { ...editor, manifest };
}

it("reviews only the second slide’s speaker notes, protects delimiters and keeps conflicts for copying", async () => {
  const { user, text, manifest } = notesEditor("My cue");
  const first = "# Plan\n> My cue\n---\n# Plan";
  text
    .mockResolvedValueOnce({ ...ready, text: first + "\n> My cue" })
    .mockResolvedValueOnce({ kind: "conflict" })
    .mockResolvedValueOnce({ ...ready, fileKey: "4".repeat(64), text: first + "\n> Current cue" });
  await user.click(await screen.findByRole("button", { name: "Next slide" }));
  await user.click(button("Edit slide 2"));
  await user.click(await screen.findByRole("combobox", { name: "Slide text" }));
  await user.click(await screen.findByRole("option", { name: "Speaker notes" }));
  const field = await edit();
  expect(field).toHaveValue("My cue");
  await user.type(field, "{Enter}---{Enter}# After");
  await user.keyboard("{Escape}");
  expect(await edit()).toHaveValue("My cue\n---\n# After");
  expect(button("Save")).toBeEnabled();
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(await screen.findByText("Current cue")).toBeVisible();
  expect(text).toHaveBeenNthCalledWith(2, {
    target: manifest.target,
    change: { revision: ready.revision, text: first + "\n> My cue\n> ---\n> # After" },
  });
  expect(await edit()).toHaveValue("My cue\n---\n# After");
  expect(button("Save")).toBeDisabled();
  await user.click(button("Cancel"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(text).toHaveBeenCalledTimes(3);
});

inBothModes("%s adds notes without changing slides and refreshes on Save", async (mode) => {
  const { user, text, manifest, client } = notesEditor("", mode);
  text
    .mockResolvedValueOnce({ ...ready, text: "# Plan\n---\n# Plan" })
    .mockResolvedValueOnce(saved);
  await user.click(await screen.findByRole("button", { name: "Edit slide 1" }));
  await user.click(await screen.findByRole("combobox", { name: "Slide text" }));
  await user.click(await screen.findByRole("option", { name: "Speaker notes" }));
  expect(await edit()).toHaveValue("");
  await user.type(await edit(), "First{Enter}Second");
  await user.click(button("Save"));
  expect(text).toHaveBeenLastCalledWith({
    target: manifest.target,
    change: { revision: ready.revision, text: "# Plan\n> First\n> Second\n---\n# Plan" },
  });
  await waitFor(() => expect(client.readChunks).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("blocks blank note lines before saving and clears just the selected notes", async () => {
  const { user, text, manifest } = notesEditor("My cue");
  text
    .mockResolvedValueOnce({ ...ready, text: "# Plan\n> My cue\n---\n# Plan\n> My cue" })
    .mockResolvedValueOnce(saved);
  await user.click(await screen.findByRole("button", { name: "Edit slide 1" }));
  await user.click(await screen.findByRole("combobox", { name: "Slide text" }));
  await user.click(await screen.findByRole("option", { name: "Speaker notes" }));
  await user.type(await edit(), "{Enter}{Enter}Later");
  expect(button("Save")).toBeDisabled();
  expect(screen.getByText(/Remove blank lines/)).toBeVisible();
  await user.clear(await edit());
  await user.click(button("Save"));
  expect(text).toHaveBeenLastCalledWith({
    target: manifest.target,
    change: { revision: ready.revision, text: "# Plan\n---\n# Plan\n> My cue" },
  });
});

it("refuses a notes source that does not match the selected slide’s preview", async () => {
  const { user, text } = notesEditor("My cue");
  text.mockResolvedValueOnce({ ...ready, text: "# Plan\n> Other\n---\n# Plan\n> My cue" });
  await user.click(await screen.findByRole("button", { name: "Edit slide 1" }));
  await user.click(await screen.findByRole("combobox", { name: "Slide text" }));
  await user.click(await screen.findByRole("option", { name: "Speaker notes" }));
  expect(await screen.findByText(/can't be matched/)).toBeVisible();
  expect(button("Save")).toBeDisabled();
  expect(text).toHaveBeenCalledTimes(1);
});

it("keeps notes editable when the current slide exceeds the slide text field limit", async () => {
  const { user, text, manifest } = notesEditor("My cue");
  const body = "# Plan" + "\n- Detail".repeat(128);
  text
    .mockResolvedValueOnce({ ...ready, text: body + "\n> My cue\n---\n# Plan\n> My cue" })
    .mockResolvedValueOnce(saved);
  await user.click(await screen.findByRole("button", { name: "Edit slide 1" }));
  expect(await edit()).toHaveValue("My cue");
  expect(screen.getByRole("combobox", { name: "Slide text" })).toHaveTextContent("Speaker notes");
  await user.type(await edit(), " revised");
  await user.click(button("Save"));
  expect(text).toHaveBeenLastCalledWith({
    target: manifest.target,
    change: { revision: ready.revision, text: body + "\n> My cue revised\n---\n# Plan\n> My cue" },
  });
});

const boxSource =
  "# Plan\n@1.1/256.3 Same\n> Cue\n---\n# Plan\n@1.1/257.9 Same\n- Same\n@2.1/257.7 Same\n@2.3/257.7 Same\n> Cue";
function boxEditor(mode: "work" | "code") {
  const manifest = forMode(
    mode,
    buildManifest({
      kind: "slides",
      displayName: "Review.pptx",
      bounds: { slides: 2 },
    }),
  );
  const editor = fixture(
    manifest,
    ["Plan\nSame", "Plan\nSame\nSame\nSame\nSame"].map((slideText, index) =>
      buildChunk({
        kind: "slides",
        sequence: index,
        isFinal: index === 1,
        descriptor: { kind: "slides", slide: index + 1 },
        payload: { kind: "slides", slideText, speakerNotes: "Cue" },
      }),
    ),
  );
  editor.text.mockResolvedValue({ ...ready, text: boxSource });
  const selectBox = async () => {
    await editor.user.click(button("Edit slide 2"));
    await editor.user.click(await screen.findByRole("combobox", { name: "Slide text" }));
    expect((await screen.findAllByRole("option")).map((item) => item.textContent)).toEqual([
      "Title",
      "Text box 1, line 1",
      "Line 1",
      "Text box 2, line 1",
      "Text box 2, line 3",
      "Speaker notes",
    ]);
    await editor.user.click(screen.getByRole("option", { name: "Text box 2, line 3" }));
    expect(await edit()).toHaveValue("Same");
    expect(screen.getByRole("region", { name: "Original" })).toHaveTextContent("Same");
  };
  return { ...editor, selectBox, manifest };
}

inBothModes("%s cancels then saves only the chosen PowerPoint text box line", async (mode) => {
  const { user, text, client, manifest, selectBox, deactivate } = boxEditor(mode);
  await user.click(await screen.findByRole("button", { name: "Next slide" }));
  await selectBox();
  await user.type(await edit(), " discarded");
  await user.click(button("Cancel"));
  expect(text).toHaveBeenCalledTimes(1);
  await selectBox();
  await user.clear(await edit());
  expect(button("Save")).toBeDisabled();
  expect(screen.getByText("Keep some text on this line.")).toBeVisible();
  await user.type(await edit(), "Draft{Enter}extra");
  expect(button("Save")).toBeDisabled();
  await user.clear(await edit());
  await user.type(await edit(), "Final");
  const proposed = boxSource.replace("@2.3/257.7 Same", "@2.3/257.7 Final");
  text.mockResolvedValueOnce({ ...saved, text: proposed });
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(text).toHaveBeenLastCalledWith({
    target: manifest.target,
    change: { revision: ready.revision, text: proposed },
  });
  await waitFor(() => expect(client.readChunks).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("dialog")).toBeNull();
  deactivate();
  expect(screen.queryByRole("button", { name: /Edit slide/ })).toBeNull();
});

it.each(["257.7", "257.8", "258.7"])(
  "only shows a conflict at the same slide and box identity (%s)",
  async (identity) => {
    const { user, text, selectBox } = boxEditor("work");
    await user.click(await screen.findByRole("button", { name: "Next slide" }));
    await selectBox();
    await user.type(await edit(), " proposal");
    text.mockResolvedValueOnce({ kind: "conflict" }).mockResolvedValueOnce({
      ...ready,
      fileKey: "4".repeat(64),
      text: boxSource.replace("@2.3/257.7 Same", `@2.3/${identity} Updated`),
    });
    await user.click(button("Save"));
    await screen.findByText(/The file changed/);
    expect(await edit()).toHaveValue("Same proposal");
    expect(button("Save")).toBeDisabled();
    if (identity === "257.7") expect(await screen.findByText("Updated")).toBeVisible();
    else expect(screen.queryByRole("region", { name: "Current file" })).toBeNull();
    expect(text).toHaveBeenCalledTimes(3);
  },
);

const cellSource =
  "# Plan\n|1.1.1/256.7 Same\n---\n# Plan\n|2.1.1/257.7 Same\n|2.2.1/257.7 Same\n|2.2.2/257.7 Same\n> Cue";
const chosenCell = "Table 2, row 2, column 2";
function tableEditor(mode: "work" | "code") {
  const manifest = forMode(
    mode,
    buildManifest({
      kind: "slides",
      displayName: "Tables.pptx",
      bounds: { slides: 2 },
    }),
  );
  const first = {
    headerRow: false,
    headerColumn: false,
    rows: [[{ startOffset: 5, endOffset: 9 }]],
  };
  const second = {
    headerRow: true,
    headerColumn: false,
    rows: [
      [
        { startOffset: 10, endOffset: 14 },
        { startOffset: 14, endOffset: 14 },
      ],
      [
        { startOffset: 15, endOffset: 19 },
        { startOffset: 20, endOffset: 24 },
      ],
    ],
  };
  const editor = fixture(manifest, [
    buildChunk({
      kind: "slides",
      sequence: 0,
      descriptor: { kind: "slides", slide: 1 },
      payload: { kind: "slides", slideText: "Plan\nSame", tables: [first] },
    }),
    buildChunk({
      kind: "slides",
      sequence: 1,
      isFinal: true,
      descriptor: { kind: "slides", slide: 2 },
      payload: {
        kind: "slides",
        slideText: "Plan\nSame\nSame\nSame\nSame",
        tables: [first, second],
        speakerNotes: "Cue",
      },
    }),
  ]);
  editor.text.mockResolvedValue({ ...ready, text: cellSource });
  const choices = async () => {
    await editor.user.click(button("Edit slide 2"));
    await editor.user.click(await screen.findByRole("combobox", { name: "Slide text" }));
    return (await screen.findAllByRole("option")).map((item) => item.textContent);
  };
  return { ...editor, manifest, choices };
}

inBothModes("%s reviews and saves only the chosen PowerPoint table cell", async (mode) => {
  const { user, choices, text, manifest, client } = tableEditor(mode);
  await user.click(await screen.findByRole("button", { name: "Next slide" }));
  expect(screen.getByRole("table", { name: "Table 2" })).toBeVisible();
  expect(await choices()).toEqual([
    "Title",
    "Table 2, row 1, column 1",
    "Table 2, row 2, column 1",
    chosenCell,
    "Speaker notes",
  ]);
  await user.click(screen.getByRole("option", { name: chosenCell }));
  expect(await edit()).toHaveValue("Same");
  await user.type(await edit(), " discarded");
  await user.click(button("Cancel"));
  expect(text).toHaveBeenCalledTimes(1);
  await choices();
  await user.click(screen.getByRole("option", { name: chosenCell }));
  expect(screen.getByRole("region", { name: "Original" })).toHaveTextContent("Same");
  await user.clear(await edit());
  await user.type(await edit(), "  ");
  expect(button("Save")).toBeDisabled();
  expect(screen.getByText("Keep some text in this cell.")).toBeVisible();
  await user.type(await edit(), "New{Enter}line");
  expect(button("Save")).toBeDisabled();
  await user.clear(await edit());
  await user.type(await edit(), "Final & approved");
  const proposed = cellSource.replace("|2.2.2/257.7 Same", "|2.2.2/257.7 Final & approved");
  text.mockResolvedValueOnce({ ...saved, text: proposed });
  await user.click(button("Save"));
  expect(text).toHaveBeenLastCalledWith({
    target: manifest.target,
    change: { revision: ready.revision, text: proposed },
  });
  await waitFor(() => expect(client.readChunks).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("omits table choices that don't match the preview range", async () => {
  const { user, text, choices } = tableEditor("work");
  text.mockResolvedValueOnce({
    ...ready,
    text: cellSource.replace("|2.2.2/257.7 Same", "|2.2.2/257.7 Other\n|3.1.1/257.8 Same"),
  });
  await user.click(await screen.findByRole("button", { name: "Next slide" }));
  expect(await choices()).toEqual([
    "Title",
    "Table 2, row 1, column 1",
    "Table 2, row 2, column 1",
    "Speaker notes",
  ]);
});

it.each(["2.2.2/257.7", "2.2.2/256.7", "2.2.2/257.8", "2.1.2/257.7"])(
  "compares a conflicted cell only at the same slide, frame and position (%s)",
  async (identity) => {
    const { user, text, choices } = tableEditor("work");
    await user.click(await screen.findByRole("button", { name: "Next slide" }));
    await choices();
    await user.click(screen.getByRole("option", { name: chosenCell }));
    await user.type(await edit(), " proposal");
    text.mockResolvedValueOnce({ kind: "conflict" }).mockResolvedValueOnce({
      ...ready,
      fileKey: "4".repeat(64),
      text: cellSource.replace("|2.2.2/257.7 Same", `|${identity} Updated`),
    });
    await user.click(button("Save"));
    await screen.findByText(/The file changed/);
    expect(await edit()).toHaveValue("Same proposal");
    expect(button("Save")).toBeDisabled();
    if (identity === "2.2.2/257.7") expect(await screen.findByText("Updated")).toBeVisible();
    else expect(screen.queryByRole("region", { name: "Current file" })).toBeNull();
  },
);
