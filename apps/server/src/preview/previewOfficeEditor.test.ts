import { createHash, randomUUID } from "node:crypto";
import {
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts";
import { decodePreviewTarget, type PreviewTextRequest } from "@octant/contracts/previews";
import { getWorkFormatAdapter } from "../work/workFormatAdapter";
import { liveWorkFilesystem } from "../work/workFilesystemPort";
import {
  wordParts,
  presentationParts,
  workbookParts,
  packageBytes,
  substitute,
} from "../work/workOfficeRevisionFixtures";
import { readWorkZip } from "../work/workZipPort";
import { PreviewService, type PreviewAuthorityContext } from "./previewService";

let root: string;
const windowId = decodeWindowId(randomUUID());

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "office-source-")));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function file(format: "docx" | "pptx" | "xlsx", parts: Map<string, Uint8Array>) {
  const displayName = "Review." + format;
  const target = decodePreviewTarget({
    kind: "file",
    targetId: randomUUID(),
    projectId: randomUUID(),
    hostId: randomUUID(),
    opaqueRef: randomUUID(),
    displayName,
  });
  const path = join(root, displayName);
  const bytes = packageBytes(parts);
  writeFileSync(path, bytes);
  const authority: PreviewAuthorityContext = {
    mode: "work",
    projectType: "work",
    activeProjectId: target.projectId,
    activeHostId: target.hostId,
    localWindowId: windowId,
    posture: "approval-gated",
  };
  const scope = vi.fn((): string | undefined => "thread1");
  const current = vi.fn(() => true);
  const service = new PreviewService({
    hostId: target.hostId,
    budget: { maxSniffBytes: 4096, maxByteSize: 8_388_608, maxRenderBytes: 4_194_304 },
    textBudget: { maxLinesPerChunk: 200, maxBytesPerChunk: 65536 },
    officeScope: scope,
    targetResolver: {
      resolve: async () => ({
        ok: true,
        relativePath: displayName,
        displayName,
        folder: root,
        current,
      }),
    },
    projectRootResolver: { resolve: async () => ({ ok: true, canonicalRoot: root }) },
  });
  function send(change?: PreviewTextRequest["change"], as = authority) {
    return service.text({
      authority: as,
      request: { target, ...(change && { change }) },
      current: async () => true,
      currentWindow: current,
    });
  }
  async function open() {
    const response = await send();
    expect(response.kind).toBe("ready");
    if (response.kind !== "ready") throw new Error(response.kind);
    return response;
  }
  async function preview() {
    const result = await service.open({ authority, target });
    if (result.kind !== "ready" && result.kind !== "limited-fidelity") throw new Error(result.kind);
    const { sourceVersion, capabilities } = result.manifest;
    expect(capabilities.canSelect).toBe(true);
    const reply = await service.readChunks({ authority, target, sourceVersion, afterSequence: 0 });
    if (reply.kind !== "chunks") throw new Error(reply.kind);
    return {
      digest: sourceVersion.contentSha256,
      content: reply.chunks.map((chunk) => chunk.payload),
    };
  }
  return { scope, current, bytes, path, open, send, authority, target, preview };
}

it.each([
  {
    format: "docx",
    fixture: wordParts,
    before: "Annual Draft\nDraft\nReview",
    after: "Annual Final\nDraft\nReview",
    edited: ["word/document.xml"],
  },
  {
    format: "xlsx",
    fixture: workbookParts,
    before: "Label,19,TRUE,45000,38",
    after: "Label,25,TRUE,45000,38",
    edited: ["xl/worksheets/sheet1.xml", "xl/worksheets/totals.xml", "xl/workbook.xml"],
  },
  {
    format: "pptx",
    fixture: presentationParts,
    before: "# First\n- Revenue\n---\n# Last\n- Fixed",
    after: "# First\n- Revenue\n---\n# Last\n- Final",
    edited: ["ppt/slides/slide1.xml"],
  },
] as const)(
  "edits a local $format and verifies the installed revision without touching unrelated parts",
  async ({ format, fixture, before, after, edited }) => {
    const parts = fixture();
    const { path, bytes, open, send, preview } = file(format, parts);
    const source = await open();
    expect(source.text).toBe(before);
    expect((await preview()).digest).toBe(source.fileKey);
    expect(source.fileKey).toBe(createHash("sha256").update(bytes).digest("hex"));
    const result = await send({ revision: source.revision, text: after });
    const saved = readFileSync(path);
    const expected = format === "xlsx" ? "Label,25,TRUE,45000," : after;
    expect(getWorkFormatAdapter(format)?.decode(saved)).toBe(expected);
    expect(result).toEqual({ ...(await open()), kind: "saved" });
    expect(result).toMatchObject({
      text: expected,
      fileKey: createHash("sha256").update(saved).digest("hex"),
    });
    const refreshed = await preview();
    expect(refreshed.digest).toBe(createHash("sha256").update(saved).digest("hex"));
    if (format === "docx") expect(refreshed.content[0]).toMatchObject({ text: "Annual Final" });
    if (format === "pptx")
      expect(refreshed.content[1]).toMatchObject({ slideText: expect.stringContaining("Final") });
    if (format === "xlsx")
      expect(refreshed.content[0]).toMatchObject({
        rows: [["Label", 25, true, expect.anything(), ""]],
        cellDetails: [{ row: 1, column: 5, formula: "B1*2", result: "missing" }],
      });
    const reopened = readWorkZip(saved);
    expect([...reopened.keys()]).toEqual([...parts.keys()]);
    for (const [name, part] of parts) {
      expect(Buffer.compare(reopened.get(name)!, part) !== 0, name).toBe(
        edited.some((key) => key === name),
      );
    }
    if (format === "xlsx") {
      expect(Buffer.from(reopened.get("xl/worksheets/totals.xml")!).toString()).toContain(
        "<f>Sheet1!B1+23</f></c>",
      );
      expect(Buffer.from(reopened.get("xl/workbook.xml")!).toString()).toContain(
        'fullCalcOnLoad="1"',
      );
    }
    expect(await send({ revision: source.revision, text: before })).toEqual({ kind: "conflict" });
    expect(readdirSync(root)).toHaveLength(1);
  },
);

it("refuses partial, invalid, cross-style and tracked changes, even at Full access", async () => {
  const { path, bytes, open, send, authority } = file("docx", wordParts());
  const source = await open();
  for (const text of [
    "Annual report",
    "Changed\nDraft\nReview",
    source.text.replace("Review", "Reviewed"),
    source.text.replace("Draft", "\u0000"),
  ]) {
    expect(
      await send({ revision: source.revision, text }, { ...authority, posture: "full" }),
    ).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  }
});

it("refuses changes to formulas, cached results, sparse structure and numeric types", async () => {
  const { path, bytes, open, send } = file("xlsx", workbookParts());
  const source = await open();
  for (const text of [
    source.text.replace("38", "=SUM(B1)"),
    source.text.replace("38", "0"),
    source.text.replace("19", "both"),
    source.text + ",extra",
  ]) {
    expect(await send({ revision: source.revision, text })).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  }
});

it("fails closed on malformed packages and unsupported protection", async () => {
  const parts = wordParts();
  substitute(parts, "word/document.xml", "<w:body>", "<w:body><w:documentProtection/>");
  const { path, send } = file("docx", parts);
  expect(await send()).toEqual({ kind: "unsupported" });
  writeFileSync(path, "Plain text");
  expect(await send()).toEqual({ kind: "unsupported" });
});

it("rejects a different active thread, a revoked target, Plan, Code and non-local requests", async () => {
  const { open, send, scope, current, authority, path, bytes } = file("docx", wordParts());
  const source = await open();
  const edit = { revision: source.revision, text: source.text.replace("Draft", "Final") };
  const { localWindowId, ...remote } = authority;
  expect(localWindowId).toBe(windowId);
  expect(await send(edit, remote)).toEqual({ kind: "unauthorized" });
  expect(await send(edit, { ...authority, mode: "code" })).toEqual({ kind: "unauthorized" });
  expect(await send(edit, { ...authority, posture: "plan" })).toEqual({ kind: "unauthorized" });
  scope.mockReturnValue("thread2");
  expect(await send(edit)).toEqual({ kind: "conflict" });
  scope.mockReturnValue(undefined);
  expect(await send(edit)).toEqual({ kind: "unauthorized" });
  scope.mockReturnValue("thread1");
  current.mockReturnValue(false);
  expect(await send(edit)).toEqual({ kind: "unauthorized" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("rechecks live authority at publication and cleans up its staging file", async () => {
  const { open, send, scope, path, bytes } = file("docx", wordParts());
  const source = await open();
  const publish = liveWorkFilesystem.publishFile!;
  vi.spyOn(liveWorkFilesystem, "publishFile").mockImplementation(async (input) => {
    scope.mockReturnValue(undefined);
    await publish(input);
  });
  expect(
    (await send({ revision: source.revision, text: source.text.replace("Draft", "Final") })).kind,
  ).toBe("unauthorized");
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect(readdirSync(root)).toHaveLength(1);
});

it("rejects identical replacements and redirected or multiply linked files", async () => {
  const { open, send, path, bytes } = file("docx", wordParts());
  const source = await open();
  const other = join(root, "new.docx");
  writeFileSync(other, bytes);
  renameSync(other, path);
  const change = { revision: source.revision, text: source.text.replace("Draft", "Final") };
  expect(await send(change)).toEqual({ kind: "conflict" });
  renameSync(path, other);
  symlinkSync(other, path);
  expect((await send(change)).kind).not.toBe("saved");
  renameSync(path, join(root, "link.docx"));
  linkSync(other, path);
  expect((await send(change)).kind).not.toBe("saved");
  expect(readFileSync(other)).toEqual(Buffer.from(bytes));
});

it("serializes stale writers even when the first save changes the inode", async () => {
  const { open, send } = file("docx", wordParts());
  const source = await open();
  const results = await Promise.all(
    ["First", "Other", "Newest"].map((word) =>
      send({ revision: source.revision, text: source.text.replace("Draft", word) }),
    ),
  );
  expect(results.map((result) => result.kind).sort()).toEqual(["conflict", "conflict", "saved"]);
});

it("keeps a pending save ahead of later reads when another window loses authority", async () => {
  const { open, send, scope } = file("docx", wordParts());
  const source = await open();
  const staged = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const publish = liveWorkFilesystem.publishFile!;
  vi.spyOn(liveWorkFilesystem, "publishFile").mockImplementationOnce(async (input) => {
    staged.resolve();
    await resume.promise;
    await publish(input);
  });
  const text = source.text.replace("Draft", "Ready");
  const saved = send({ revision: source.revision, text });
  await staged.promise;
  scope.mockReturnValueOnce(undefined);
  expect(await send()).toEqual({ kind: "unauthorized" });
  const queued = Promise.withResolvers<void>();
  scope.mockImplementationOnce(() => {
    queued.resolve();
    return "thread1";
  });
  const next = open();
  await queued.promise;
  resume.resolve();
  expect((await saved).kind).toBe("saved");
  expect((await next).text).toBe(text);
});

it.each(["", ' xml:space="default"'])(
  "preserves new edge spaces and literal formula-like text in a plain inline cell (%s)",
  async (space) => {
    const parts = workbookParts();
    const first = "xl/worksheets/sheet1.xml";
    substitute(parts, first, "<t>Label</t>", "<t" + space + ">Label</t>");
    const { path, open, send } = file("xlsx", parts);
    const source = await open();
    const change = {
      revision: source.revision,
      text: source.text.replace("Label", "=Value & more "),
    };
    expect((await send(change)).kind).toBe("saved");
    const part = readWorkZip(readFileSync(path)).get(first)!;
    expect(new TextDecoder().decode(part)).toContain(
      '<is><t xml:space="preserve">=Value &amp; more </t></is>',
    );
    expect((await open()).text).toBe("=Value & more ,19,TRUE,45000,");
  },
);
