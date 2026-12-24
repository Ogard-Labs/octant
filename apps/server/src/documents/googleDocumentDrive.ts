import {
  direct,
  googleDocs,
  googleFiles,
  googleId,
  googleSheets,
  googleSlides,
  object,
  records,
  type GoogleApi,
  type JsonObject,
} from "./googleDocumentApi";
import type { CloudDocumentAccess, CloudDocumentChild } from "./cloudDocumentTypes";

export const googleTypes = {
  drive: "application/vnd.google-apps.folder",
  docs: "application/vnd.google-apps.document",
  slides: "application/vnd.google-apps.presentation",
  sheets: "application/vnd.google-apps.spreadsheet",
};
const services = ["drive", "docs", "sheets", "slides"] as const;
const fields =
  "id,driveId,name,mimeType,version,trashed,parents,isAppAuthorized,capabilities(canEdit,canModifyContent,canCopy,canAddChildren,canListChildren)";

export function filesUrl(suffix = "") {
  const url = new URL(googleFiles + suffix);
  url.searchParams.set("fields", fields);
  return url;
}

export function driveFile(
  access: CloudDocumentAccess,
  value: JsonObject | undefined,
  parent?: string,
) {
  if (
    !value ||
    !googleId(value.id) ||
    value.trashed !== false ||
    value.driveId !== undefined ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 1024 ||
    typeof value.version !== "string" ||
    !/^[0-9]{1,20}$/.test(value.version)
  )
    return undefined;
  if (
    parent !== undefined &&
    (!Array.isArray(value.parents) || value.parents.length !== 1 || value.parents[0] !== parent)
  )
    return undefined;
  const service = services.find((name) => value.mimeType === googleTypes[name]);
  const capabilities = object(value.capabilities);
  if (!service || !capabilities) return undefined;
  const folder = service === "drive";
  const writable = !access.plan && access.permission === "read-write";
  const canWrite =
    writable &&
    (folder
      ? access.exclusiveCreate && capabilities.canAddChildren === true
      : value.isAppAuthorized === true &&
        capabilities.canEdit === true &&
        capabilities.canModifyContent === true);
  const child: CloudDocumentChild = {
    source: {
      route: access.source.route,
      account: access.source.account,
      item: value.id,
      service,
      kind: folder ? "folder" : "document",
    },
    title: value.name,
    canWrite,
    exclusiveCreate: folder && canWrite,
    condition:
      canWrite && (service === "docs" || service === "slides") ? "required-revision" : "none",
  };
  return {
    child,
    id: value.id,
    service,
    version: value.version,
    appAuthorized: value.isAppAuthorized === true,
    canCopy: capabilities.canCopy === true,
    canList: capabilities.canListChildren === true,
  };
}

export async function metadata(
  api: GoogleApi,
  access: CloudDocumentAccess,
  id = access.source.item,
  parent?: string,
) {
  if (!googleId(id) && id !== "root") return undefined;
  const file = driveFile(access, await api.get(access, filesUrl("/" + id)), parent);
  return file && (id === "root" ? file.service === "drive" : file.id === id) ? file : undefined;
}

function driveFolder(access: CloudDocumentAccess) {
  return direct(access) && access.source.kind === "folder" && access.source.service === "drive";
}

export async function destination(api: GoogleApi, access: CloudDocumentAccess) {
  if (
    !driveFolder(access) ||
    !access.exclusiveCreate ||
    access.permission !== "read-write" ||
    access.plan
  )
    return undefined;
  const folder = await metadata(
    api,
    access,
    access.source.item === "new" ? "root" : access.source.item,
  );
  return folder?.child.exclusiveCreate ? folder.id : undefined;
}

/** Prove native access and revision without fetching the document body. */
export async function editorIdentity(
  api: GoogleApi,
  access: CloudDocumentAccess,
  service: "docs" | "slides" | "sheets",
  id: string,
) {
  const [root, key] =
    service === "docs"
      ? [googleDocs, "documentId"]
      : service === "sheets"
        ? [googleSheets, "spreadsheetId"]
        : [googleSlides, "presentationId"];
  const url = new URL(root + "/" + id);
  url.searchParams.set("fields", key + (service === "sheets" ? "" : ",revisionId"));
  const editor = await api.get(access, url);
  if (editor?.[key] !== id || (editor.revisionId !== undefined && !revision(editor.revisionId)))
    return undefined;
  return { revisionId: editor.revisionId };
}

/** A Picker callback supplies IDs, never permission to list Drive or follow a shortcut. */
export async function selectedFiles(
  api: GoogleApi,
  access: CloudDocumentAccess,
  ids: ReadonlyArray<string>,
) {
  if (
    !driveFolder(access) ||
    access.source.item !== "selected" ||
    access.plan ||
    access.exclusiveCreate ||
    ids.length > 100 ||
    new Set(ids).size !== ids.length ||
    !ids.every(googleId)
  )
    return undefined;
  const items: CloudDocumentChild[] = [];
  for (const id of ids) {
    const file = await metadata(api, access, id);
    if (!file?.appAuthorized || file.service === "drive") return undefined;
    const editor = await editorIdentity(api, access, file.service, id);
    if (!editor) return undefined;
    items.push(
      file.service !== "sheets" && editor.revisionId === undefined
        ? { ...file.child, condition: "none", canWrite: false }
        : file.child,
    );
  }
  return items;
}

export function revision(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 1024;
}

export async function browseDrive(
  api: GoogleApi,
  access: CloudDocumentAccess,
  query: string,
  continuation: string | undefined,
  selection: ReadonlyArray<string> | undefined,
) {
  if (
    !driveFolder(access) ||
    query.length > 256 ||
    query.includes("\0") ||
    /[\r\n]/.test(query) ||
    (continuation !== undefined && (!continuation || continuation.length > 4096))
  )
    return undefined;
  const { source } = access;
  if (source.item === "selected") {
    if (!selection || continuation !== undefined) return undefined;
    const items = await selectedFiles(api, access, selection);
    return (
      items && {
        source,
        items: items.filter((item) => item.title.toLowerCase().includes(query.toLowerCase())),
      }
    );
  }
  const folder = await metadata(api, access);
  if (!folder?.canList || folder.service !== "drive") return undefined;
  const mime = services.map((service) => "mimeType = '" + googleTypes[service] + "'").join(" or ");
  const filter = query ? " and name contains '" + query.replace(/[\\']/g, "\\$&") + "'" : "";
  const url = new URL(googleFiles);
  url.searchParams.set(
    "q",
    "'" + folder.id + "' in parents and trashed = false and (" + mime + ")" + filter,
  );
  url.searchParams.set("spaces", "drive");
  url.searchParams.set("pageSize", "100");
  url.searchParams.set("fields", "nextPageToken,incompleteSearch,files(" + fields + ")");
  if (continuation) url.searchParams.set("pageToken", continuation);
  const page = await api.get(access, url);
  const entries = records(page?.files);
  if (!entries || entries.length > 100 || page?.incompleteSearch === true) return undefined;
  const items: CloudDocumentChild[] = [];
  for (const entry of entries) {
    const file = driveFile(access, entry, folder.id);
    if (!file || file.id === folder.id || items.some((item) => item.source.item === file.id))
      return undefined;
    if (file.service !== "drive" || file.canList) items.push(file.child);
  }
  const next = page?.nextPageToken;
  if (
    next !== undefined &&
    (typeof next !== "string" || !next || next.length > 4096 || next === continuation)
  )
    return undefined;
  return { source, items, ...(next === undefined ? {} : { continuation: next }) };
}
