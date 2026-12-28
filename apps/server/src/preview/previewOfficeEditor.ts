import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  MAX_PREVIEW_EDITOR_BYTES,
  type PreviewTextReply,
  type PreviewTextRequest,
} from "@octant/contracts/previews";
import { physicalDirectoryIdentity } from "../threadWorkingDirectoryAuthority";
import type { CodeOfficeEdit } from "./codeFilePreviews";
import { readConfinedWorkFile } from "../folder/workConfinedRead";
import { liveWorkFilesystem as filesystem, type WorkFileStat } from "../folder/workFilesystemPort";
import { getWorkFormatAdapter } from "../folder/workFormatAdapter";
import { reviseOfficeStructure } from "../folder/workOfficeRevision";
import { revisePreviewSlides } from "./previewSlideEditor";
import { officeSave } from "../folder/workOfficeSave";
import { DEFAULT_DOCUMENT_BUDGET, parseDocument } from "./previewDocumentChunker";
import { visibleWorkbookRows } from "./previewWorkbookChunker";
import "../folder/workFormatAdapters";

interface OfficeEditInput {
  readonly format: "docx" | "xlsx" | "pptx";
  readonly maxRenderBytes: number;
  readonly request: PreviewTextRequest;
  readonly path: string;
  readonly root: string;
  readonly relativePath: string;
  readonly code?: CodeOfficeEdit & { readonly bytes: Buffer };
  readonly scope: () => string | undefined;
  readonly current: () => Promise<boolean>;
}

// A guarded replacement changes the inode. Other windows and Project aliases
// must wait for the installed revision before opening or comparing their own.
const operations = new Map<string, Promise<void>>();

export async function editPreviewOffice(input: OfficeEditInput): Promise<PreviewTextReply> {
  const { path, root, relativePath } = input;
  if (path !== join(root, relativePath)) return { kind: "unavailable" };
  try {
    const scope = input.scope();
    const directory = physicalDirectoryIdentity(root);
    if (!scope || !directory) return { kind: "unauthorized" };
    const previous = operations.get(path);
    const next = Promise.withResolvers<void>();
    operations.set(path, next.promise);
    try {
      await previous;
      const current = () =>
        input.scope() === scope && physicalDirectoryIdentity(root) === directory;
      if (!current()) return { kind: "unauthorized" };
      const { target, workbookCell } = input.request;
      const binding = JSON.stringify([
        scope,
        root,
        directory,
        relativePath,
        target,
        ...(workbookCell ? [workbookCell] : []),
      ]);
      const code = input.code;
      if (input.request.change && code) {
        // Wait for the file queue and any managed receipt before taking
        // the checkout. The last step never waits for another overwrite.
        const managed = code.checkout.kind === "managed-worktree";
        const save = () =>
          code.withCheckout(async (): Promise<PreviewTextReply> => {
            if (!current()) return { kind: "unauthorized" };
            if (managed && (!(await input.current()) || !(await code.revalidate()) || !current()))
              return { kind: "unauthorized" };
            return editCurrent(input, binding, current);
          });
        const result = managed ? await code.publication?.withReceipt?.(save) : await save();
        return result ?? { kind: "unavailable" };
      }
      return await editCurrent(input, binding, current);
    } finally {
      next.resolve();
      if (operations.get(path) === next.promise) operations.delete(path);
    }
  } catch {
    return { kind: "unavailable" };
  }
}

// The viewer may omit compatibility branches that the adapter counts.
// A digest and one matching paragraph cannot distinguish repeated text.
function matchesWordPreview(bytes: Uint8Array, text: string, maxRenderBytes: number): boolean {
  const document = parseDocument(bytes, DEFAULT_DOCUMENT_BUDGET);
  // Structure can be omitted. Every paragraph's text must fit in the viewer.
  if (!document || document.truncated || document.textBytes > maxRenderBytes) return false;
  const paragraphs = text.split("\n");
  return (
    document.blocks.length === paragraphs.length &&
    document.blocks.every((block, index) => block === paragraphs[index])
  );
}

async function editCurrent(
  input: OfficeEditInput,
  binding: string,
  current: () => boolean,
): Promise<PreviewTextReply> {
  const { path, request, format, maxRenderBytes } = input;
  const stat = await filesystem.stat(path);
  if (!stat.isFile || stat.links !== 1 || stat.changedAt === undefined)
    return { kind: "unsupported" };
  if (stat.size > MAX_PREVIEW_EDITOR_BYTES) return { kind: "too-large" };
  const source =
    input.code?.bytes ??
    (await readConfinedWorkFile({
      filesystem,
      canonicalPath: path,
      expected: stat,
      unchangedSince: stat.changedAt,
      maximumBytes: MAX_PREVIEW_EDITOR_BYTES,
    }));
  if (!source) return { kind: "conflict" };
  // The Code read may predate another window's queued save. Require the
  // desktop helper to see the very same file and bytes after that wait.
  const inspected = await input.code?.inspect();
  if (input.code && !inspected) return { kind: "unavailable" };
  const authorized = async () =>
    (await input.current()) &&
    current() &&
    (!input.code || ((await input.code.revalidate()) && current()));
  if (!(await authorized())) return { kind: "unauthorized" };

  function version(file: WorkFileStat, bytes: Uint8Array) {
    // The editor uses the package digest to match the selection to its
    // preview. Only the revision, which also pins the file and scope, can save.
    const fileKey = createHash("sha256").update(bytes).digest("hex");
    const revision = createHash("sha256")
      .update(JSON.stringify([binding, file.device, file.inode, String(file.changedAt), fileKey]))
      .digest("hex");
    return { fileKey, revision };
  }
  const baseline = version(stat, source);
  const matches = (file: NonNullable<typeof inspected>) =>
    file.identity.device === stat.device &&
    file.identity.inode === stat.inode &&
    file.byteLength === stat.size &&
    file.digest === baseline.fileKey;
  if (inspected && !matches(inspected)) return { kind: "conflict" };
  const { change, workbookCell } = request;
  if (change && change.revision !== baseline.revision) return { kind: "conflict" };
  if (change && Buffer.byteLength(change.text) > MAX_PREVIEW_EDITOR_BYTES)
    return { kind: "too-large" };
  const adapter = getWorkFormatAdapter(format);
  if (!adapter) return { kind: "unsupported" };
  let edited;
  try {
    edited =
      format === "pptx"
        ? revisePreviewSlides(source, input.maxRenderBytes, change?.text)
        : reviseOfficeStructure(adapter, source, change?.text, workbookCell);
  } catch {
    return { kind: "unsupported" };
  }
  const { bytes, text, previous } = edited;
  if (Buffer.byteLength(previous) > MAX_PREVIEW_EDITOR_BYTES) return { kind: "too-large" };
  if (format === "docx" && !matchesWordPreview(source, previous, maxRenderBytes))
    return { kind: "unsupported" };
  if (bytes.length > MAX_PREVIEW_EDITOR_BYTES || Buffer.byteLength(text) > MAX_PREVIEW_EDITOR_BYTES)
    return { kind: "too-large" };
  const before =
    format === "xlsx" && (workbookCell || change)
      ? visibleWorkbookRows(source, maxRenderBytes, workbookCell)
      : undefined;
  if (workbookCell && !before) return { kind: "unsupported" };
  if (!change) return { kind: "ready", ...baseline, text };
  // The patch must still be viewable when the editor reopens the saved file.
  if (format === "docx" && !matchesWordPreview(bytes, text, maxRenderBytes))
    return { kind: "unsupported" };
  if (format === "xlsx") {
    // Workbook revisions preserve grid positions. Allow partial previews and
    // different chunk boundaries as long as every visible row still fits.
    const after = visibleWorkbookRows(bytes, maxRenderBytes);
    if (!before || !after || before.some((rows, index) => rows > (after[index] ?? 0)))
      return { kind: "unsupported" };
  }
  let installed: WorkFileStat | undefined;
  let refusal: "unauthorized" | "conflict" | undefined;
  const code = input.code;
  const outcome = await officeSave({
    filesystem,
    path,
    change: { kind: "replace", source: { path, identity: stat, bytes: source }, bytes },
    isCurrent: current,
    ...(code && {
      authorizePublication: async () => {
        const latest = await code.inspect();
        if (!latest || !(await authorized())) refusal = "unauthorized";
        else if (!matches(latest)) refusal = "conflict";
        else if (code.checkout.kind !== "plain-folder" && !(await code.publication?.confirm()))
          refusal = "unauthorized";
        return !refusal;
      },
    }),
    signal: undefined,
    saved: (file) => {
      installed = file;
    },
  }).persist();
  if (!current()) return { kind: "unauthorized" };
  if (refusal) return { kind: refusal };
  if (outcome === "stale") return { kind: "conflict" };
  if (outcome !== true || !installed) return { kind: "failed" };
  return { kind: "saved", ...version(installed, bytes), text };
}
