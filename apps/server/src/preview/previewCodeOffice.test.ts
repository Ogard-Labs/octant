import { createHash, randomUUID } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeCodeCheckoutId,
  decodeCodeThread,
  decodeCodeThreadId,
  decodePreviewCodeFileRequest,
  decodePreviewHostId,
  type PreviewCodeFileRequest,
  type WindowId,
} from "@octant/contracts";
import type { PreviewTextRequest } from "@octant/contracts/previews";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { liveCodeTestSourcePort } from "../code/codeDirectoryPort";
import {
  documentTask,
  now,
  windowId,
  workspaceFor,
} from "../documents/cloudDocumentScope.test-support";
import { liveWorkFilesystem } from "../work/workFilesystemPort";
import {
  packageBytes,
  speakerNotesParts,
  wordParts,
  workbookParts,
} from "../work/workOfficeRevisionFixtures";
import { readWorkZip } from "../work/workZipPort";
import { CodeFilePreviews } from "./codeFilePreviews";
import { createOfficeScope } from "./previewOfficeScope";
import { PreviewService } from "./previewService";
import { buildXlsxFixture } from "./previewTestFixtures";

afterEach(() => vi.restoreAllMocks());

async function fixture(
  name = "Draft.docx",
  bytes = packageBytes(wordParts()),
  maxRenderBytes = 4_194_304,
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "code-office-")));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const { code, owner, context, checkout } = documentTask("code", root);
  const state = {
    thread: code,
    workspace: workspaceFor(context, windowId, root),
    posture: code.executionPolicy,
    canOpen: true,
    canRead: true,
    helper: true,
    current: true,
    canEdit: true,
    identity: "original",
  };
  const hostId = decodePreviewHostId(randomUUID());
  const path = join(root, name);
  writeFileSync(path, bytes);
  const choice = decodePreviewCodeFileRequest({
    projectId: owner.id,
    threadId: code.id,
    checkoutId: code.checkoutId,
    relativePath: name,
  });
  // Simulate the desktop helper response. The confined reads and guarded writes use real files.
  const inspect = vi.fn(async () => {
    const stat = statSync(path, { bigint: true });
    return {
      identity: { device: String(stat.dev), inode: String(stat.ino) },
      digest: createHash("sha256").update(readFileSync(path)).digest("hex"),
      byteLength: Number(stat.size),
      modifiedNanoseconds: String(stat.mtimeNs),
    };
  });
  const resolve = async (_id: WindowId, request: PreviewCodeFileRequest) => {
    if (!state.canRead) return;
    return {
      port: liveCodeTestSourcePort,
      folder: root,
      relativePath: request.relativePath,
      current: () => state.current,
      identity: state.identity,
      ...(state.helper && { codeEdit: { checkout, current: () => state.canEdit, inspect } }),
    };
  };
  const files = new CodeFilePreviews({ hostId, uuid: randomUUID, resolve });
  const target = await files.mint(windowId, choice);
  if (!target) throw new Error("Expected a Code file");
  const service = new PreviewService({
    hostId,
    budget: { maxSniffBytes: 4096, maxByteSize: 8_388_608, maxRenderBytes },
    textBudget: { maxLinesPerChunk: 200, maxBytesPerChunk: 65536 },
    targetResolver: {
      async resolve(target, window, limit) {
        const source = await files.resolveFile(window, target, limit);
        return source ? { ok: true, ...source } : { ok: false, code: "not-found" };
      },
    },
    projectRootResolver: { resolve: async () => ({ ok: true, canonicalRoot: root }) },
    officeScope: createOfficeScope({
      persistence: {
        readProject: () => owner,
        readWindowWorkspace: () => ({
          workspace: state.workspace,
          aggregateVersion: state.workspace.version,
        }),
        readShellSettings: () => undefined,
        readCodeThread: () => state.thread,
      },
      readThread: () => undefined,
      runningAccess: () => undefined,
      effectiveCode: () => (state.canOpen ? state.posture : undefined),
      artifacts: { snapshot: () => new Map() },
    }),
  });
  const authority = {
    localWindowId: windowId,
    activeThreadId: code.id,
    mode: "code",
    projectType: "code",
    activeProjectId: owner.id,
    activeHostId: hostId,
    posture: "approval-gated",
  } as const;
  const request = { authority, currentWindow: () => true, current: async () => true };
  const send = (change?: PreviewTextRequest["change"]) =>
    service.text({ ...request, request: { target, ...(change && { change }) } });
  async function open() {
    const result = await send();
    if (result.kind !== "ready") throw new Error(result.kind);
    return result;
  }
  return { root, state, code, path, bytes, inspect, files, target, service, request, send, open };
}

it.each([
  ["Draft.docx", wordParts, "Annual Draft", "Annual Final", ["word/document.xml"]],
  [
    "Costs.xlsx",
    workbookParts,
    ",19,",
    ",25,",
    ["xl/worksheets/sheet1.xml", "xl/worksheets/totals.xml", "xl/workbook.xml"],
  ],
  ["Deck.pptx", speakerNotesParts, "# Last", "# Final", ["ppt/slides/slide1.xml"]],
  [
    "Notes.pptx",
    speakerNotesParts,
    "> Discuss",
    "> Introduce",
    ["ppt/notesSlides/notesSlide1.xml"],
  ],
] as const)(
  "saves and reopens %s in the same Code checkout",
  async (name, parts, from, to, changed) => {
    const original = parts();
    const { open, send, path, request, target, service } = await fixture(
      name,
      packageBytes(original),
    );
    const source = await open();
    const change = { revision: source.revision, text: source.text.replace(from, to) };
    const result = await send(change);
    const reopened = await open();
    expect(result).toEqual({ ...reopened, kind: "saved" });
    expect(reopened.text).toContain(to);
    const preview = await service.open({ authority: request.authority, target });
    expect(preview).toMatchObject({
      manifest: { sourceVersion: { contentSha256: reopened.fileKey } },
    });
    const saved = readWorkZip(readFileSync(path));
    expect([...saved.keys()]).toEqual([...original.keys()]);
    for (const [part, data] of original) {
      const current = saved.get(part);
      if (!current) throw new Error(part);
      expect(Buffer.compare(current, data) !== 0, part).toBe(changed.some((key) => key === part));
    }
    expect(await send(change)).toEqual({ kind: "conflict" });
  },
);

it("protects the other visible Excel row in a partial Code preview", async () => {
  const { path, open, send, bytes } = await fixture(
    "Sheet.xlsx",
    buildXlsxFixture([["One"], ["Two"], ["Three"]]),
    8,
  );
  const source = await open();
  expect(
    await send({ revision: source.revision, text: source.text.replace("One", "Öne") }),
  ).toEqual({ kind: "unsupported" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
  expect(await open()).toEqual(source);
});

it("refuses changes in the Code pane, thread, checkout, turn and local window", async () => {
  const { root, state, code, open, send, service, request, target, bytes, path } = await fixture();
  const change = { revision: (await open()).revision, text: "Annual Final\nDraft\nReview" };
  for (const patch of [
    { executionPolicy: "plan" as const },
    { completedAt: now },
    { markedDoneAt: now },
    { id: decodeCodeThreadId(randomUUID()) },
    { checkoutId: decodeCodeCheckoutId(randomUUID()) },
  ]) {
    state.thread = decodeCodeThread({ ...code, ...patch });
    expect(await send(change)).toEqual({ kind: "unauthorized" });
  }
  state.thread = code;
  state.posture = "plan";
  expect(await send(change)).toEqual({ kind: "unauthorized" });
  state.posture = code.executionPolicy;
  state.canOpen = false;
  expect(await send(change)).toEqual({ kind: "unauthorized" });
  state.canOpen = true;
  const { localWindowId, ...remote } = request.authority;
  expect(localWindowId).toBe(windowId);
  for (const authority of [
    remote,
    { ...request.authority, activeThreadId: decodeCodeThreadId(randomUUID()) },
  ]) {
    expect(await service.text({ ...request, authority, request: { target, change } })).toEqual({
      kind: "unauthorized",
    });
  }
  state.workspace = workspaceFor(
    {
      mode: "code",
      projectId: code.projectId,
      threadId: decodeCodeThreadId(randomUUID()),
      checkoutId: code.checkoutId,
    },
    windowId,
    root,
  );
  expect(await send(change)).toEqual({ kind: "unauthorized" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("does not offer the Work text editor for Code or accept a read without a live checkout", async () => {
  const { send, state, inspect } = await fixture("notes.pdf", Buffer.from("plain text"));
  expect(await send()).toEqual({ kind: "unauthorized" });
  expect(inspect).not.toHaveBeenCalled();
  state.current = false;
  expect(await send()).toEqual({ kind: "unavailable" });
});

it("keeps the Code preview read-only when the desktop helper becomes unavailable", async () => {
  const { state, open, send, request, service, target, bytes, path } = await fixture();
  const { revision, text } = await open();
  state.helper = false;
  expect(await service.open({ authority: request.authority, target })).toHaveProperty("manifest");
  expect(await send()).toEqual({ kind: "unavailable" });
  expect(await send({ revision, text: text.replace("Draft", "Final") })).toEqual({
    kind: "unavailable",
  });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("rechecks Code read authority when a queued save reaches the file", async () => {
  const { state, open, send, inspect, files, bytes, path } = await fixture();
  const { revision, text } = await open();
  const original = await inspect();
  const inspecting = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  inspect.mockImplementationOnce(async () => {
    inspecting.resolve();
    await resume.promise;
    return original;
  });
  const first = send();
  await inspecting.promise;
  const read = files.resolveFile.bind(files);
  const admitted = Promise.withResolvers<void>();
  vi.spyOn(files, "resolveFile").mockImplementationOnce(async (...args) => {
    const source = await read(...args);
    admitted.resolve();
    return source;
  });
  const second = send({ revision, text: text.replace("Draft", "Final") });
  await admitted.promise;
  state.canRead = false;
  resume.resolve();
  await first;
  expect(await second).toEqual({ kind: "unavailable" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("refuses a stale checkout read, helper identity mismatch and byte-identical file replacement", async () => {
  const { state, open, send, inspect, bytes, path } = await fixture();
  const change = { revision: (await open()).revision, text: "Annual Final\nDraft\nReview" };
  state.identity = "other checkout";
  expect(await send(change)).toEqual({ kind: "unavailable" });
  state.identity = "original";
  const exact = await inspect();
  inspect.mockResolvedValueOnce({ ...exact, identity: { ...exact.identity, inode: "0" } });
  expect(await send(change)).toEqual({ kind: "conflict" });
  inspect.mockResolvedValueOnce({ ...exact, digest: "0".repeat(64) });
  expect(await send(change)).toEqual({ kind: "conflict" });
  renameSync(path, path + ".other");
  writeFileSync(path, bytes);
  expect(await send(change)).toEqual({ kind: "conflict" });
  renameSync(path, path + ".copy");
  symlinkSync(path + ".other", path);
  expect(await send(change)).toEqual({ kind: "unavailable" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it.each(["current", "canOpen", "canEdit"] as const)(
  "rechecks %s at publication and removes only staging",
  async (key) => {
    const { root, state, open, send, bytes, path } = await fixture();
    const change = { revision: (await open()).revision, text: "Annual Final\nDraft\nReview" };
    const publish = liveWorkFilesystem.publishFile;
    if (!publish) throw new Error("Missing guarded publication");
    vi.spyOn(liveWorkFilesystem, "publishFile").mockImplementation(async (input) => {
      state[key] = false;
      return publish(input);
    });
    expect(await send(change)).toEqual({ kind: "unauthorized" });
    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(readdirSync(root)).toEqual(["Draft.docx"]);
  },
);

it("admits just one concurrent Code save of the same revision", async () => {
  const { open, send } = await fixture();
  const { revision, text } = await open();
  const results = await Promise.all(
    ["Final", "Letter", "Memo"].map((value) =>
      send({ revision, text: text.replace("Draft", value) }),
    ),
  );
  expect(results.map((result) => result.kind).sort()).toEqual(["conflict", "conflict", "saved"]);
  expect(results).toContainEqual({ ...(await open()), kind: "saved" });
});
