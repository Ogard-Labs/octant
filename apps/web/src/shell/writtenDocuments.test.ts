import { buildTarget } from "../preview/previewViewTestModel";
import { decodePreviewTargetId } from "@octant/contracts/previews";
import { describe, expect, it } from "vitest";
import {
  NO_WRITTEN_DOCUMENTS,
  forgetDeletedWrittenDocument,
  isDocumentPath,
  isLocalDocumentPath,
  noteExistingDocuments,
  noteWrittenDocument,
  showWrittenDocument,
  selectLocalDocument,
  updateLocalDocuments,
} from "./writtenDocuments";

describe("documents an agent turn writes", () => {
  it("offers a written document once, and never again after the person closed it", () => {
    const handoff = { kind: "file" as const, path: "docs/handoff.md" };

    const first = noteWrittenDocument(NO_WRITTEN_DOCUMENTS, handoff);
    expect(first.open).toBe(true);
    expect(first.offers.current).toEqual(handoff);

    // The person closes the tab; the turn then rewrites the same file.
    const rewritten = noteWrittenDocument(first.offers, handoff);
    expect(rewritten.open).toBe(false);
    expect(rewritten.offers).toBe(first.offers);

    // A different document is new writing and opens on its own.
    const notes = { kind: "file" as const, path: "NOTES.txt" };
    const second = noteWrittenDocument(rewritten.offers, notes);
    expect(second.open).toBe(true);
    expect(second.offers.current).toEqual(notes);
  });

  it("does not offer the documents a thread already had when it was opened", () => {
    const existing = { kind: "canvas" as const, canvasId: "canvas-1" };
    const seeded = noteExistingDocuments(NO_WRITTEN_DOCUMENTS, [existing]);
    expect(seeded.current).toBeUndefined();
    expect(noteWrittenDocument(seeded, existing).open).toBe(false);

    const authored = { kind: "canvas" as const, canvasId: "canvas-2" };
    expect(noteWrittenDocument(seeded, authored).open).toBe(true);
  });

  it("shows a Canvas the person asked to open even after the thread already offered it", () => {
    const drawn = { kind: "canvas" as const, canvasId: "canvas-1" };
    const seen = noteExistingDocuments(NO_WRITTEN_DOCUMENTS, [drawn]);

    const shown = showWrittenDocument(seen, drawn);
    expect(shown.current).toEqual(drawn);
    // Asking to see it is not new writing: a later turn's offer stays quiet.
    expect(noteWrittenDocument(shown, drawn).open).toBe(false);
  });

  it("keeps choices for separate panes and clears a Markdown offer only in its own scope", () => {
    const a = { target: buildTarget("A.pdf"), origin: "A" };
    const b = { target: buildTarget("B.pdf"), origin: "B" };
    const first = updateLocalDocuments(new Map(), "pane A", a);
    let panes = updateLocalDocuments(first, "pane B", b);
    expect(panes.get("pane A")).toEqual([a]);
    expect(panes.get("pane B")).toEqual([b]);
    panes = updateLocalDocuments(panes, "pane B", undefined);
    expect(panes.get("pane A")).toEqual([a]);
    expect(panes.has("pane B")).toBe(false);
    for (let i = 0; i < 8; i++) panes = updateLocalDocuments(panes, String(i), b);
    expect(panes.size).toBe(8);
    expect(panes.has("pane A")).toBe(false);
  });

  it("keeps a bounded picker of explicit document identities without changing outputs", () => {
    const choices = Array.from({ length: 9 }, (_, index) => ({
      target: {
        ...buildTarget("report.pdf"),
        targetId: decodePreviewTargetId("10000000-0000-4000-8000-00000000000" + index),
      },
      origin: "Drafts",
    }));
    const selected = choices[4]!;
    expect(selectLocalDocument(choices, selected)).toEqual([
      selected,
      ...choices.slice(0, 4),
      ...choices.slice(5, 8),
    ]);
    expect(NO_WRITTEN_DOCUMENTS.documents).toEqual([]);
  });

  it("routes explicit local document choices without treating watch paths as written offers", () => {
    for (const path of ["plans/draft.docx", "Notes.PDF", "model.xlsx", "deck.PpTx"]) {
      expect(isLocalDocumentPath(path)).toBe(true);
      expect(isDocumentPath(path)).toBe(false);
    }
    for (const path of [
      "notes.md",
      "src/app.ts",
      "notes.pdf.bak",
      "table.csv",
      "data.tsv",
      ".pdf",
    ]) {
      expect(isLocalDocumentPath(path)).toBe(false);
    }
  });

  it("treats Markdown and plain text as documents and everything else as code", () => {
    expect(isDocumentPath("docs/handoff.md")).toBe(true);
    expect(isDocumentPath("README.markdown")).toBe(true);
    expect(isDocumentPath("notes.TXT")).toBe(true);
    expect(isDocumentPath("src/index.ts")).toBe(false);
    expect(isDocumentPath(".md")).toBe(false);
    expect(isDocumentPath("Makefile")).toBe(false);
  });

  it("stops showing a document the turn deleted after writing it", () => {
    const handoff = { kind: "file" as const, path: "HANDOFF.md" };
    const written = noteWrittenDocument(NO_WRITTEN_DOCUMENTS, handoff).offers;
    expect(written.current).toEqual(handoff);

    const deleted = forgetDeletedWrittenDocument(
      written,
      new Set(["HANDOFF.md"]),
      new Set<string>(),
    );
    expect(deleted.current).toBeUndefined();
    // The document was already offered, so writing it again does not reopen it.
    expect(noteWrittenDocument(deleted, handoff).open).toBe(false);
  });

  it("keeps the document a reopened thread replays without written paths", () => {
    const handoff = { kind: "file" as const, path: "HANDOFF.md" };
    const written = noteWrittenDocument(NO_WRITTEN_DOCUMENTS, handoff).offers;

    const replayed = forgetDeletedWrittenDocument(written, new Set<string>(), new Set<string>());
    expect(replayed).toBe(written);

    const stillWritten = forgetDeletedWrittenDocument(
      written,
      new Set(["HANDOFF.md"]),
      new Set(["HANDOFF.md"]),
    );
    expect(stillWritten).toBe(written);
  });

  it("keeps every document the thread has as its outputs, once each, and forgets a deleted file", () => {
    const seen = noteExistingDocuments(NO_WRITTEN_DOCUMENTS, [
      { kind: "canvas", canvasId: "c-1", title: "Plan" },
    ]);
    const handoff = { kind: "file" as const, path: "docs/handoff.md" };
    const written = noteWrittenDocument(seen, handoff).offers;
    const rewritten = noteWrittenDocument(written, handoff).offers;
    expect(rewritten.documents).toEqual([
      { kind: "canvas", canvasId: "c-1", title: "Plan" },
      handoff,
    ]);

    const reopened = showWrittenDocument(rewritten, { kind: "canvas", canvasId: "c-1" });
    expect(reopened.documents).toHaveLength(2);

    const deleted = forgetDeletedWrittenDocument(reopened, new Set(["docs/handoff.md"]), new Set());
    expect(deleted.documents).toEqual([{ kind: "canvas", canvasId: "c-1", title: "Plan" }]);
    expect(deleted.current).toEqual({ kind: "canvas", canvasId: "c-1" });
  });

  it("lists a deleted document again when a later turn recreates it, without reopening the tab", () => {
    const handoff = { kind: "file" as const, path: "docs/handoff.md" };
    const written = noteWrittenDocument(NO_WRITTEN_DOCUMENTS, handoff).offers;
    const deleted = forgetDeletedWrittenDocument(written, new Set([handoff.path]), new Set());
    expect(deleted.documents).toEqual([]);

    const recreated = noteWrittenDocument(deleted, handoff);
    expect(recreated.open).toBe(false);
    expect(recreated.offers.documents).toEqual([handoff]);
  });
});
