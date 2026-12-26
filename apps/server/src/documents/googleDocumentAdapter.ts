import { boundedContent, matchesFormat, refused, validAnchor } from "./cloudDocumentAuthority";
import type {
  CloudDocumentAccess,
  CloudDocumentAdapter,
  CloudDocumentChild,
  CloudDocumentMutation,
  CloudDocumentReceipt,
  CloudDocumentSnapshot,
} from "./cloudDocumentTypes";
import {
  direct,
  googleApi,
  googleId,
  googleSheets,
  type GoogleApi,
  type GoogleDocumentOptions,
  type GoogleWriteCheck,
} from "./googleDocumentApi";
import {
  browseDrive,
  destination,
  driveFile,
  editorIdentity,
  filesUrl,
  googleTypes,
  metadata,
  revision,
  selectedFiles,
} from "./googleDocumentDrive";
import { newWorkbook, readRange } from "./googleDocumentSheets";
import { readText, updateText, validText, type NativeEdit } from "./googleDocumentText";

interface GoogleDocumentAdapter extends Required<
  Pick<CloudDocumentAdapter, "read" | "write" | "browse">
> {
  readonly verifySelection: (
    access: CloudDocumentAccess,
    ids: ReadonlyArray<string>,
    signal: AbortSignal,
  ) => Promise<ReadonlyArray<CloudDocumentChild> | undefined>;
}

type Creation = Exclude<CloudDocumentMutation, { kind: "replace" }>;

async function readDocument(
  api: GoogleApi,
  access: CloudDocumentAccess,
  anchor?: string,
): Promise<CloudDocumentSnapshot | undefined> {
  const { source } = access;
  if (
    source.kind !== "document" ||
    !["docs", "sheets", "slides"].includes(source.service) ||
    !googleId(source.item) ||
    (anchor !== undefined && !validAnchor(anchor))
  )
    return undefined;
  const file = await metadata(api, access);
  if (!file || file.service !== source.service || file.service === "drive") return undefined;
  const text =
    file.service === "sheets"
      ? undefined
      : await readText(api, access, file.service, file.id, anchor);
  const content =
    file.service === "sheets" ? await readRange(api, access, anchor) : text?.region?.content;
  if (!content || !boundedContent(content)) return undefined;
  // Viewers may have no editor revision. A stable Drive version can identify a read,
  // but never serves as a write precondition.
  if (!text?.revisionId) {
    const fresh = await metadata(api, access);
    if (!fresh || fresh.version !== file.version || fresh.service !== file.service)
      return undefined;
  }
  return {
    source,
    content,
    version: text?.revisionId ?? "drive:" + file.version,
    ...(text?.passages && { passages: text.passages }),
    canCopy: file.canCopy,
    canSave: !!text?.revisionId && file.child.canWrite && access.condition === "required-revision",
  };
}

async function replaceText(
  api: GoogleApi,
  target: CloudDocumentAccess,
  version: string,
  edit: NativeEdit,
): Promise<CloudDocumentReceipt> {
  const { source } = target;
  const { service, item } = source;
  if (
    source.kind !== "document" ||
    !googleId(item) ||
    target.condition !== "required-revision" ||
    (service !== "docs" && service !== "slides") ||
    !matchesFormat(edit, service) ||
    !validText(edit, false)
  )
    return refused;
  const file = await metadata(api, target);
  if (!file?.child.canWrite || file.service !== service) return refused;
  const read = await readText(api, target, service, item, edit.anchor, true);
  if (!read?.revisionId) return refused;
  if (read.revisionId !== version) return { outcome: "conflict" };
  if (!read.region || read.region.content.text === edit.text) return refused;
  const updated = await updateText(api, target, item, read, edit, false);
  return updated ? { outcome: "committed", source, version: updated } : api.failure();
}

/** Drive copies cannot require a source revision. Check the original on both
 * sides of creation, even when the selected text happens to be unchanged. */
function copySourceCheck(
  api: GoogleApi,
  request: Extract<Creation, { kind: "copy" }>,
  driveVersion: string,
): GoogleWriteCheck {
  return async () => {
    const { original, expectedVersion, format } = request;
    const file = await metadata(api, original);
    if (!file?.canCopy || file.service !== format) return "refused";
    if (file.version !== driveVersion) return "conflict";
    if (file.service === "sheets") return "current";
    const editor = await editorIdentity(api, original, file.service, file.id);
    if (!editor) return "refused";
    return (editor.revisionId ?? "drive:" + file.version) === expectedVersion
      ? "current"
      : "conflict";
  };
}

async function createSheet(
  api: GoogleApi,
  request: Creation,
  edit: NativeEdit,
  parent: string,
): Promise<CloudDocumentReceipt> {
  const { target, name } = request;
  let original;
  let check: GoogleWriteCheck | undefined;
  if (request.kind === "copy") {
    const { original: source } = request;
    const file = await metadata(api, source);
    if (file?.service !== "sheets" || !file.canCopy) return refused;
    if (request.expectedVersion !== "drive:" + file.version) return { outcome: "conflict" };
    check = copySourceCheck(api, request, file.version);
    const url = new URL(googleSheets + "/" + file.id);
    url.searchParams.set("includeGridData", "true");
    original = await api.get(source, url);
    if (original?.spreadsheetId !== file.id) return refused;
  }
  const book = newWorkbook(name, edit.anchor, edit.text, original);
  if (!book) return refused;
  const url = new URL(googleSheets);
  url.searchParams.set("fields", "spreadsheetId");
  const result = await api.post(target, url, book, check);
  if (
    !googleId(result?.spreadsheetId) ||
    (request.kind === "copy" && request.original.source.item === result.spreadsheetId)
  )
    return api.failure();
  const created = await metadata(api, target, result.spreadsheetId, parent);
  if (created?.service !== "sheets" || !created.appAuthorized || created.child.title !== name)
    return api.failure();
  if (check && (await check()) !== "current") return api.failure();
  return {
    outcome: "committed",
    source: created.child.source,
    created: created.child,
    version: "drive:" + created.version,
    parentItem: target.source.item,
  };
}

async function createText(
  api: GoogleApi,
  request: Creation,
  edit: NativeEdit,
  parent: string,
  service: "docs" | "slides",
): Promise<CloudDocumentReceipt> {
  const { target, name } = request;
  let original;
  let check: GoogleWriteCheck | undefined;
  if (request.kind === "copy") {
    const file = await metadata(api, request.original);
    if (!file?.canCopy || file.service !== service) return refused;
    original = await readText(api, request.original, service, file.id, edit.anchor);
    if (!original) return refused;
    if ((original.revisionId ?? "drive:" + file.version) !== request.expectedVersion)
      return { outcome: "conflict" };
    if (!original.region) return refused;
    check = copySourceCheck(api, request, file.version);
  }
  const data = { name, parents: [parent] };
  const result =
    request.kind === "copy"
      ? await api.post(target, filesUrl("/" + request.original.source.item + "/copy"), data, check)
      : await api.post(target, filesUrl(), { ...data, mimeType: googleTypes[service] });
  const created = driveFile(target, result, parent);
  if (
    !created?.child.canWrite ||
    created.service !== service ||
    created.child.title !== name ||
    (request.kind === "copy" && created.id === request.original.source.item)
  )
    return api.failure();
  const read = await readText(api, target, service, created.id, edit.anchor, true);
  if (!read?.revisionId) return api.failure();
  // A partial creation is never retried. Do not edit a changed clone or a populated new file.
  if (
    request.kind === "copy"
      ? !read.region || read.region.content.text !== original?.region?.content.text
      : service === "docs"
        ? read.region?.content.text !== ""
        : !!read.region
  )
    return api.failure();
  const fresh = await metadata(api, target, created.id, parent);
  if (
    !fresh?.child.canWrite ||
    fresh.version !== created.version ||
    fresh.service !== service ||
    fresh.child.title !== name
  )
    return api.failure();
  let version: string | undefined;
  if (request.kind === "copy" && read.region?.content.text === edit.text) {
    // Keep the clone's formatting, even for an empty selection. No batch update
    // will run the final source check, so perform it before issuing the receipt.
    if (!check || (await check()) !== "current") return api.failure();
    version = read.revisionId;
  } else {
    version = await updateText(
      api,
      target,
      created.id,
      read,
      edit,
      request.kind === "create",
      check,
    );
  }
  return version
    ? {
        outcome: "committed",
        source: created.child.source,
        created: created.child,
        version,
        parentItem: target.source.item,
      }
    : api.failure();
}

async function writeDocument(
  api: GoogleApi,
  request: CloudDocumentMutation,
): Promise<CloudDocumentReceipt> {
  const { target, edit } = request;
  if (
    !direct(target) ||
    target.plan ||
    target.permission !== "read-write" ||
    edit.kind === "bytes" ||
    !boundedContent(edit) ||
    !api.live()
  )
    return refused;
  if (request.kind === "replace") return replaceText(api, target, request.expectedVersion, edit);
  const { format, name } = request;
  if (
    !matchesFormat(edit, format) ||
    !name.trim() ||
    name.trim() !== name ||
    name.length > 255 ||
    name.includes("\0") ||
    /[\\/\r\n]/.test(name)
  )
    return refused;
  if (request.kind === "copy") {
    const { original } = request;
    if (
      !revision(request.expectedVersion) ||
      !direct(original) ||
      original.plan ||
      original.source.kind !== "document" ||
      !googleId(original.source.item) ||
      original.source.service !== format ||
      original.source.route !== target.source.route ||
      original.source.account !== target.source.account ||
      original.connectionId !== target.connectionId ||
      original.generation !== target.generation
    )
      return refused;
  }
  if (
    format === "sheets"
      ? !["new", "root"].includes(target.source.item)
      : !validText(edit, request.kind === "create")
  )
    return refused;
  const parent = await destination(api, target);
  if (!parent) return refused;
  if (format === "sheets") return createSheet(api, request, edit, parent);
  if (format === "docs" || format === "slides")
    return createText(api, request, edit, parent, format);
  return refused;
}

/** Host operations own claims, bound references and matching version/selection read-back. */
export function createGoogleDocumentAdapter(options: GoogleDocumentOptions): GoogleDocumentAdapter {
  return {
    async verifySelection(access, ids, signal) {
      if (!ids.length) return undefined;
      try {
        return await selectedFiles(
          googleApi(options, AbortSignal.any([signal, AbortSignal.timeout(30000)])),
          access,
          [...ids],
        );
      } catch {
        return undefined;
      }
    },
    async browse(access, query, continuation, signal) {
      try {
        const selected =
          access.source.item === "selected" ? options.selection?.(access) : undefined;
        return await browseDrive(googleApi(options, signal), access, query, continuation, selected);
      } catch {
        return undefined;
      }
    },
    async read(access, anchor, signal) {
      try {
        return await readDocument(googleApi(options, signal), access, anchor);
      } catch {
        return undefined;
      }
    },
    async write(request, signal) {
      const api = googleApi(options, signal, request.authorized);
      try {
        return await writeDocument(api, request);
      } catch {
        return api.failure();
      }
    },
  };
}
