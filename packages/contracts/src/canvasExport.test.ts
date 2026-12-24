import { describe, expect, it } from "vitest";
import {
  decodeCanvasExportApprovalCard,
  decodeCanvasExportContribution,
  decodeCanvasExportHistory,
  decodeCanvasExportDecideRequest,
  decodeCanvasExportPrepareRequest,
  decodeCanvasExportReceipt,
  decodeCanvasExportRecorded,
  decodeCanvasHtmlFileRequest,
  decodeCanvasHtmlFileResult,
  CANVAS_HTML_FILE_MAX_BYTES,
} from "./canvasExport";

const canvasId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const exportId = "33333333-3333-4333-8333-333333333333";
const approvalId = "44444444-4444-4444-8444-444444444444";
const digest = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("an export's frame theme", () => {
  const request = {
    schemaVersion: 1,
    kind: "canvas-export-prepare",
    canvasId: "11111111-1111-4111-8111-111111111111",
    versionId: "22222222-2222-4222-8222-222222222222",
    expectedSequence: 1,
    targetId: "folder-on-this-mac",
    format: "html",
  };

  it("carries the scheme and token values a themed frame is drawn with", () => {
    const theme = {
      scheme: "dark",
      tokens: [
        ["--oct-bg", "#1a1a1a"],
        ["--oct-font-body", '"Geist", system-ui, sans-serif'],
      ],
    };
    expect(decodeCanvasExportPrepareRequest({ ...request, frameTheme: theme }).frameTheme).toEqual(
      theme,
    );
    expect(decodeCanvasExportPrepareRequest(request).frameTheme).toBeUndefined();
  });

  it("refuses a name that is not a token and a value that could end its declaration", () => {
    for (const tokens of [
      [["color", "red"]],
      [["--oct-bg", "red; } body { display: none"]],
      [["--oct-bg", "</style><script>"]],
      [["--oct-bg", "x".repeat(513)]],
    ]) {
      expect(() =>
        decodeCanvasExportPrepareRequest({ ...request, frameTheme: { scheme: "light", tokens } }),
      ).toThrow();
    }
  });
});

describe("canvas export contracts", () => {
  it("binds an editable deck only to a folder PPTX request and a single reviewed file", () => {
    const request = {
      schemaVersion: 1,
      kind: "canvas-export-prepare",
      canvasId,
      versionId,
      expectedSequence: 1,
      targetId: "folder-on-this-mac",
      format: "pptx",
    };
    const editableDeck = { blockId: "deck" };
    expect(decodeCanvasExportPrepareRequest(request)).toEqual(request);
    const selected = { ...request, editableDeck };
    expect(decodeCanvasExportPrepareRequest(selected)).toEqual(selected);
    for (const invalid of [
      { targetId: "reading-copy" },
      { format: "pdf" },
      { frames: { blockId: "site", frameIds: ["home"] } },
      { editableDeck: {} },
      { editableDeck: { ...editableDeck, preview: "forged" } },
    ]) {
      expect(() => decodeCanvasExportPrepareRequest({ ...selected, ...invalid })).toThrow();
    }
    const card = {
      schemaVersion: 1,
      kind: "canvas-export-approval",
      approvalId,
      canvasId,
      versionId,
      sequence: 1,
      targetId: request.targetId,
      destinationLabel: "A folder on this computer",
      destinationPath: "/Users/example/Launch.pptx",
      format: "pptx",
      title: "Launch",
      files: [{ name: "Launch.pptx", byteLength: 20 }],
      editableDeck: {
        ...editableDeck,
        title: "Review",
        preview: "Basic\nResearch highlights",
        slideCount: 2,
      },
      payloadDigest: digest,
      byteLength: 20,
      expiresAt: "2026-08-01T21:10:00.000Z",
    };
    expect(decodeCanvasExportApprovalCard(card)).toEqual(card);
    for (const invalid of [
      { format: "pdf" },
      { targetId: "reading-copy" },
      { files: [...card.files, ...card.files] },
      { files: [{ name: "Other.pptx", byteLength: 20 }] },
      {
        destinationPath: "/Users/example/Launch.pdf",
        files: [{ name: "Launch.pdf", byteLength: 20 }],
      },
      { replacesExisting: true },
      { destinationVisibility: "public" },
      { byteLength: 19 },
      { drawsDesignFrames: true },
      { editableDeck: { ...card.editableDeck, preview: "Notes\n/private/notes.txt" } },
      { editableDeck: { ...card.editableDeck, preview: "Notes\nBasic dGVzdGluZw==" } },
      {
        editableDeck: { ...card.editableDeck, preview: "Notes\nhttps://example.test/?token=test" },
      },
    ]) {
      expect(() => decodeCanvasExportApprovalCard({ ...card, ...invalid })).toThrow();
    }
  });

  it("limits history to bounded receipt summaries without public or management URLs", () => {
    const entry = {
      exportId,
      approvalId,
      versionId,
      sequence: 1,
      targetId: "reading-copy",
      destinationLabel: "Reading copy",
      format: "markdown",
      recordedAt: "2026-08-01T21:00:00.000Z",
      outcome: { kind: "exported" },
    };
    const base = {
      schemaVersion: 1,
      kind: "canvas-export-history",
      canvasId,
      scope: "all",
      currentSequence: 2,
    };
    const decode = (entries: readonly unknown[]) => decodeCanvasExportHistory({ ...base, entries });
    expect(decode([entry]).entries).toEqual([entry]);
    expect(() => decode(Array(10).fill(entry))).toThrow();
    expect(() =>
      decode([{ ...entry, outcome: { ...entry.outcome, href: "https://example.org" } }]),
    ).toThrow();
    expect(() => decode([{ ...entry, payload: "private" }])).toThrow();
  });

  it("round-trips a destination contribution that names later formats without rendering them", () => {
    const contribution = decodeCanvasExportContribution({
      schemaVersion: 1,
      kind: "canvas-export-contribution",
      targetId: "reading-copy",
      label: "Reading copy",
      formats: ["markdown", "html", "pdf", "png"],
    });

    expect(contribution.formats).toEqual(["markdown", "html", "pdf", "png"]);
  });

  it("accepts a link, a file path, or a remote id as a receipt", () => {
    expect(
      decodeCanvasExportReceipt({ kind: "link", href: "https://example.test/copy" }).kind,
    ).toBe("link");
    expect(
      decodeCanvasExportReceipt({ kind: "path", path: "/Users/example/Documents/copy.md" }).kind,
    ).toBe("path");
    expect(decodeCanvasExportReceipt({ kind: "remote-id", remoteId: "copy-1" }).kind).toBe(
      "remote-id",
    );
  });

  it("refuses a receipt path that is not an absolute file on this machine", () => {
    // A local destination reports where it wrote, so a bare name tells the
    // person nothing and is not the path of anything.
    expect(() => decodeCanvasExportReceipt({ kind: "path", path: "approved/copy.md" })).toThrow();
  });

  it("names the file on an approval card and refuses a replacement claim without one", () => {
    const card = {
      schemaVersion: 1,
      kind: "canvas-export-approval",
      approvalId,
      canvasId,
      versionId,
      sequence: 1,
      targetId: "folder-on-this-mac",
      destinationLabel: "A folder on this computer",
      format: "markdown",
      title: "Launch plan",
      payload: "# Launch plan",
      payloadDigest: digest,
      byteLength: 14,
      expiresAt: "2026-08-01T21:10:00.000Z",
    } as const;

    const named = decodeCanvasExportApprovalCard({
      ...card,
      destinationPath: "/Users/example/Documents/Launch plan.md",
      replacesExisting: true,
    });
    expect(named.destinationPath).toBe("/Users/example/Documents/Launch plan.md");

    expect(() => decodeCanvasExportApprovalCard({ ...card, replacesExisting: true })).toThrow();
  });

  it("names chosen frames on a picture card and in the journal, and nowhere else", () => {
    const frames = { blockId: "site", frameIds: ["pricing", "home"] };
    const card = {
      schemaVersion: 1,
      kind: "canvas-export-approval",
      approvalId,
      canvasId,
      versionId,
      sequence: 1,
      targetId: "folder-on-this-mac",
      destinationLabel: "A folder on this computer",
      format: "png",
      title: "Launch plan",
      files: [
        { name: "Launch plan 1.png", byteLength: 10 },
        { name: "Launch plan 2.png", byteLength: 10 },
      ],
      drawsDesignFrames: true,
      payloadDigest: digest,
      byteLength: 20,
      expiresAt: "2026-08-01T21:10:00.000Z",
    } as const;
    expect(decodeCanvasExportApprovalCard({ ...card, frames }).frames).toEqual(frames);
    // Chosen frames are always a design's frames, drawn as pictures.
    expect(() =>
      decodeCanvasExportApprovalCard({ ...card, drawsDesignFrames: undefined, frames }),
    ).toThrow();
    expect(() =>
      decodeCanvasExportApprovalCard({
        ...card,
        format: "pptx",
        files: [{ name: "Launch plan.pptx", byteLength: 20 }],
        frames,
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasExportApprovalCard({ ...card, frames: { blockId: "site", frameIds: [] } }),
    ).toThrow();
    const recorded = decodeCanvasExportRecorded({
      schemaVersion: 1,
      kind: "canvas-export",
      exportId,
      canvasId,
      versionId,
      sequence: 1,
      targetId: "folder-on-this-mac",
      destinationLabel: "A folder on this computer",
      format: "png",
      payloadDigest: digest,
      approvalId,
      frames,
      outcome: { kind: "receipt", receipt: { kind: "path", path: "/Users/example/a.png" } },
    });
    expect(recorded.frames).toEqual(frames);
  });

  it("round-trips a journaled export that names the approval and the receipt", () => {
    const recorded = decodeCanvasExportRecorded({
      schemaVersion: 1,
      kind: "canvas-export",
      exportId,
      canvasId,
      versionId,
      sequence: 1,
      targetId: "reading-copy",
      destinationLabel: "Reading copy",
      format: "markdown",
      payloadDigest: digest,
      approvalId,
      outcome: { kind: "receipt", receipt: { kind: "remote-id", remoteId: "copy-1" } },
    });

    expect(recorded.kind).toBe("canvas-export");
    expect(recorded.outcome).toEqual({
      kind: "receipt",
      receipt: { kind: "remote-id", remoteId: "copy-1" },
    });
  });

  it("journals the written path a local destination reported", () => {
    const recorded = decodeCanvasExportRecorded({
      schemaVersion: 1,
      kind: "canvas-export",
      exportId,
      canvasId,
      versionId,
      sequence: 1,
      targetId: "folder-on-this-mac",
      destinationLabel: "A folder on this computer",
      format: "markdown",
      payloadDigest: digest,
      approvalId,
      outcome: {
        kind: "receipt",
        receipt: { kind: "path", path: "/Users/example/Documents/Launch plan.md" },
      },
    });

    expect(recorded.outcome).toEqual({
      kind: "receipt",
      receipt: { kind: "path", path: "/Users/example/Documents/Launch plan.md" },
    });
  });

  it("refuses a receipt that carries a credential", () => {
    expect(() =>
      decodeCanvasExportReceipt({
        kind: "link",
        href: "https://user:secret@example.test/copy",
      }),
    ).toThrow();
  });

  it("carries a remote id alongside a link so a gist's URL and id are one receipt", () => {
    const receipt = decodeCanvasExportReceipt({
      kind: "link",
      href: "https://gist.github.com/octocat/aa11bb22cc33dd44",
      remoteId: "aa11bb22cc33dd44",
    });

    expect(receipt).toEqual({
      kind: "link",
      href: "https://gist.github.com/octocat/aa11bb22cc33dd44",
      remoteId: "aa11bb22cc33dd44",
    });
  });

  it("names the account and the audience on an approval card for a remote destination", () => {
    const card = {
      schemaVersion: 1,
      kind: "canvas-export-approval",
      approvalId,
      canvasId,
      versionId,
      sequence: 1,
      targetId: "github-gist",
      destinationLabel: "GitHub Gist",
      format: "markdown",
      title: "Launch plan",
      destinationAccount: "octocat",
      destinationVisibility: "secret",
      destinationNote: "A public gist is visible to anyone on the internet.",
      payload: "# Launch plan",
      payloadDigest: digest,
      byteLength: 14,
      expiresAt: "2026-08-01T21:10:00.000Z",
    } as const;

    const decoded = decodeCanvasExportApprovalCard(card);

    expect(decoded.destinationAccount).toBe("octocat");
    expect(decoded.destinationVisibility).toBe("secret");
    expect(decoded.destinationNote).toContain("visible to anyone");
  });

  it("refuses a card note that carries a secret", () => {
    const card = {
      schemaVersion: 1,
      kind: "canvas-export-approval",
      approvalId,
      canvasId,
      versionId,
      sequence: 1,
      targetId: "github-gist",
      destinationLabel: "GitHub Gist",
      format: "markdown",
      title: "Launch plan",
      destinationNote: "token ghp_abcdefghijklmnopqrstuvwxyz012345",
      payload: "# Launch plan",
      payloadDigest: digest,
      byteLength: 14,
      expiresAt: "2026-08-01T21:10:00.000Z",
    } as const;

    expect(() => decodeCanvasExportApprovalCard(card)).toThrow();
  });

  it("carries the audience the person chose on a decide request, and omits it when unset", () => {
    const chosen = decodeCanvasExportDecideRequest({
      schemaVersion: 1,
      kind: "canvas-export-decision",
      canvasId,
      approvalId,
      decision: "approved",
      visibility: "public",
    });
    expect(chosen.visibility).toBe("public");

    const plain = decodeCanvasExportDecideRequest({
      schemaVersion: 1,
      kind: "canvas-export-decision",
      canvasId,
      approvalId,
      decision: "approved",
    });
    expect(plain.visibility).toBeUndefined();
  });
});

describe("a Canvas HTML file", () => {
  const request = { schemaVersion: 1, kind: "canvas-html-file", canvasId, versionId };
  const ready = {
    kind: "ready",
    canvasId,
    versionId,
    fileName: "Launch review.html",
    html: "<!DOCTYPE html><title>Launch review</title>",
    writesDesignMarkup: false,
    imagesLeftOut: 0,
  };

  it("asks for one version and nothing else", () => {
    expect(decodeCanvasHtmlFileRequest(request)).toEqual(request);
    expect(() => decodeCanvasHtmlFileRequest({ ...request, path: "/tmp/out.html" })).toThrow();
  });

  it("accepts a complete workbook and sheet choice only for CSV and still reads older requests", () => {
    const legacy = { ...request, form: "csv" };
    const csv = { blockId: "budget", sheetId: "rates" };
    expect(decodeCanvasHtmlFileRequest(legacy)).toEqual(legacy);
    expect(decodeCanvasHtmlFileRequest({ ...legacy, csv }).csv).toEqual(csv);
    for (const form of ["xlsx", "docx", "document", undefined]) {
      expect(() => decodeCanvasHtmlFileRequest({ ...request, form, csv })).toThrow();
    }
    for (const invalid of [
      { blockId: "budget" },
      { sheetId: "rates" },
      { ...csv, sheetId: "../other" },
      { ...csv, blockId: "" },
      { ...csv, rows: [1] },
    ]) {
      expect(() => decodeCanvasHtmlFileRequest({ ...legacy, csv: invalid })).toThrow();
    }
  });

  it("requires a single deck choice for editable PowerPoint and keeps other forms separate", () => {
    const pptx = { blockId: "review" };
    const selected = { ...request, form: "pptx", pptx };
    expect(decodeCanvasHtmlFileRequest(selected)).toEqual(selected);
    for (const invalid of [
      { ...request, form: "pptx" },
      { ...request, form: "xlsx", pptx },
      { ...selected, xlsx: { blockId: "budget" } },
      { ...selected, pptx: { ...pptx, slideId: "first" } },
      { ...selected, pptx: { blockId: "" } },
    ]) {
      expect(() => decodeCanvasHtmlFileRequest(invalid)).toThrow();
    }
  });

  it("accepts only a workbook choice for Excel and still reads older requests", () => {
    const legacy = { ...request, form: "xlsx" };
    const xlsx = { blockId: "budget" };
    expect(decodeCanvasHtmlFileRequest(legacy)).toEqual(legacy);
    expect(decodeCanvasHtmlFileRequest({ ...legacy, xlsx }).xlsx).toEqual(xlsx);
    for (const form of ["csv", "docx", "document", "mockups-tsx", undefined]) {
      expect(() => decodeCanvasHtmlFileRequest({ ...request, form, xlsx })).toThrow();
    }
    for (const invalid of [null, {}, { blockId: "" }, { ...xlsx, sheetId: "costs" }]) {
      expect(() => decodeCanvasHtmlFileRequest({ ...legacy, xlsx: invalid })).toThrow();
    }
    const csv = { ...xlsx, sheetId: "rates" };
    for (const form of ["csv", "xlsx"]) {
      expect(() => decodeCanvasHtmlFileRequest({ ...request, form, xlsx, csv })).toThrow();
    }
  });

  it("names one frame for a frame picture, and only for one", () => {
    const frame = { blockId: "screens", frameId: "checkout" };
    const picture = { ...request, form: "frame-png", frame };
    expect(decodeCanvasHtmlFileRequest(picture).frame).toEqual(frame);
    expect(() => decodeCanvasHtmlFileRequest({ ...request, form: "frame-png" })).toThrow();
    expect(() => decodeCanvasHtmlFileRequest({ ...request, frame })).toThrow();
    expect(() =>
      decodeCanvasHtmlFileRequest({
        ...picture,
        slide: { deckBlockId: "review", slideId: "revenue" },
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasHtmlFileRequest({ ...picture, frame: { ...frame, frameId: "../x" } }),
    ).toThrow();
  });

  it("asks for one deck slide as a picture only by naming it with the slide form", () => {
    const slide = { deckBlockId: "review", slideId: "revenue" };
    const asked = { ...request, form: "slide-png", slide };
    expect(decodeCanvasHtmlFileRequest(asked)).toEqual(asked);
    expect(() => decodeCanvasHtmlFileRequest({ ...request, form: "slide-png" })).toThrow();
    expect(() => decodeCanvasHtmlFileRequest({ ...request, slide })).toThrow();
    expect(() => decodeCanvasHtmlFileRequest({ ...request, form: "docx", slide })).toThrow();
    expect(() =>
      decodeCanvasHtmlFileRequest({ ...asked, slide: { ...slide, notes: "Pause here." } }),
    ).toThrow();
  });

  it("names a bare file, and refuses a body past the file's cap", () => {
    expect(decodeCanvasHtmlFileResult(ready)).toEqual(ready);
    expect(() => decodeCanvasHtmlFileResult({ ...ready, fileName: "../Launch.html" })).toThrow();
    expect(() =>
      decodeCanvasHtmlFileResult({ ...ready, html: "x".repeat(CANVAS_HTML_FILE_MAX_BYTES + 1) }),
    ).toThrow();
  });
});
