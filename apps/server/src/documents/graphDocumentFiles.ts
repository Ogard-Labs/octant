import { createHash } from "node:crypto";
import { OfficePackage } from "../folder/workOfficePackage";
import {
  boundedContent,
  maxFileBytes,
  refused,
  replacementSupported,
  sourceKey,
} from "./cloudDocumentAuthority";
import type {
  CloudDocumentAccess,
  CloudDocumentChild,
  CloudDocumentMutation,
  CloudDocumentReceipt,
  CloudDocumentSnapshot,
} from "./cloudDocumentTypes";
import {
  consumerTenant,
  graphId,
  httpsLocation,
  label,
  record,
  sharePointHost,
  type GraphOperation,
} from "./graphDocumentTransport";

export const itemSelect =
  "$select=id,name,parentReference,file,folder,remoteItem,deleted,package,eTag,size";
const itemPath = (access: CloudDocumentAccess, id = access.source.item) =>
  "/drives/" + access.source.drive + "/items/" + encodeURIComponent(id);

export async function driveRoot(graph: GraphOperation): Promise<CloudDocumentAccess | undefined> {
  const { access } = graph;
  const { source } = access;
  const personal = source.tenant?.toLowerCase() === consumerTenant;
  if (personal && source.drive) return undefined;
  const path = source.drive ? "/drives/" + source.drive : "/me/drive";
  const drive = await graph.json(path + "?$select=id,driveType,webUrl");
  if (
    !record(drive) ||
    !graphId(drive.id) ||
    (source.drive && source.drive !== drive.id) ||
    drive.driveType !== (source.drive ? "documentLibrary" : personal ? "personal" : "business")
  )
    return undefined;
  const host = httpsLocation(drive.webUrl)?.hostname;
  if (
    !host ||
    (personal ? host !== "onedrive.live.com" : !sharePointHost.test(host)) ||
    (access.sharePointHost && host !== access.sharePointHost)
  )
    return undefined;
  const root = await graph.json(
    "/drives/" + drive.id + "/root?$select=id,root,folder,parentReference,deleted,remoteItem",
  );
  if (
    !record(root) ||
    !graphId(root.id) ||
    !record(root.root) ||
    !record(root.folder) ||
    root.remoteItem ||
    root.deleted ||
    (root.parentReference !== undefined &&
      (!record(root.parentReference) || root.parentReference.driveId !== drive.id))
  )
    return undefined;
  return {
    ...access,
    source: { ...source, drive: drive.id, item: root.id },
    ...(personal ? {} : { sharePointHost: host }),
  };
}

export function driveChild(
  access: CloudDocumentAccess,
  value: unknown,
  checkParent: boolean,
): CloudDocumentChild | undefined {
  const { source } = access;
  if (
    !record(value) ||
    !graphId(value.id) ||
    !label(value.name) ||
    !record(value.parentReference) ||
    value.parentReference.driveId !== source.drive ||
    (checkParent && value.parentReference.id !== source.item) ||
    value.deleted ||
    value.remoteItem ||
    value.package ||
    record(value.folder) === record(value.file)
  )
    return undefined;
  const kind = record(value.folder) ? "folder" : "document";
  const writable = access.permission === "read-write" && !access.plan;
  const exclusiveCreate = kind === "folder" && writable && access.exclusiveCreate;
  const replace = kind === "document" && writable && access.condition === "final-etag";
  return {
    source: { ...source, kind, item: value.id },
    title: value.name,
    canWrite: exclusiveCreate || replace,
    condition: replace || (kind === "folder" && writable) ? access.condition : "none",
    exclusiveCreate,
  };
}

async function libraryPath(graph: GraphOperation, pathname: string) {
  const { source, sharePointHost } = graph.access;
  const drivePath = "/drives/" + source.drive;
  const drive = await graph.json(drivePath + "?$select=id,driveType,webUrl");
  if (
    !record(drive) ||
    drive.id !== source.drive ||
    (drive.driveType !== "business" && drive.driveType !== "documentLibrary")
  )
    return undefined;
  const library = httpsLocation(drive.webUrl);
  if (!library || library.hostname !== sharePointHost || library.pathname === "/") return undefined;
  const prefix = library.pathname.replace(/\/$/, "") + "/";
  if (!pathname.startsWith(prefix)) return undefined;
  const parts = pathname
    .slice(prefix.length)
    .split("/")
    .map((part) => decodeURIComponent(part));
  if (parts.some((part) => !label(part) || part === "." || part === ".." || /[\\/%:]/.test(part)))
    return undefined;
  return drivePath + "/root:/" + parts.map((part) => encodeURIComponent(part)).join("/");
}

export async function resolveGraphLink(graph: GraphOperation, link: string) {
  const { access } = graph;
  const { source } = access;
  if (source.service !== "onedrive" || source.kind !== "folder" || link.length > 2048)
    return undefined;
  const url = httpsLocation(link);
  const personal = source.tenant?.toLowerCase() === consumerTenant;
  if (
    !url ||
    url.pathname === "/" ||
    (url.hostname !== "1drv.ms" &&
      url.hostname !== (personal ? "onedrive.live.com" : access.sharePointHost))
  )
    return undefined;
  let id: string;
  if (
    url.hostname === "onedrive.live.com" &&
    (url.searchParams.has("resid") || url.searchParams.has("id"))
  ) {
    const candidates = [...url.searchParams.getAll("resid"), ...url.searchParams.getAll("id")];
    const item = candidates[0];
    if (candidates.length !== 1 || !graphId(item)) return undefined;
    id = item;
  } else {
    let path: string | undefined;
    const direct = url.pathname.replace(/^\/:[wxp]:\/r\//, "/");
    if (url.hostname === access.sharePointHost && /^\/(sites|teams|personal)\//.test(direct)) {
      path = await libraryPath(graph, direct);
      if (!path) return undefined;
    } else {
      // /shares requires Files.ReadWrite even for GET. Never redeem a sharing gesture.
      if (access.permission !== "read-write" || access.plan) return undefined;
      const encoded = Buffer.from(link).toString("base64url");
      path = "/shares/u!" + encoded + "/driveItem";
    }
    const candidate = await graph.json(path + "?" + itemSelect);
    const child = driveChild(access, candidate, false);
    if (!child) return undefined;
    id = child.source.item;
  }
  // The candidate must be independently readable by stable ID in the selected drive.
  const resolved = driveChild(
    access,
    await graph.json(itemPath(access, id) + "?" + itemSelect),
    false,
  );
  return resolved?.source.item === id ? resolved : undefined;
}

function documentMetadata(access: CloudDocumentAccess, value: unknown) {
  const child = driveChild(access, value, access.source.kind === "folder");
  if (
    child?.source.kind !== "document" ||
    !record(value) ||
    !label(value.eTag) ||
    !/^"[!#-~]+"$/.test(value.eTag) ||
    typeof value.size !== "number" ||
    !Number.isSafeInteger(value.size) ||
    value.size < 1 ||
    value.size > maxFileBytes ||
    (access.source.kind === "document" && child.source.item !== access.source.item)
  )
    return undefined;
  return { child, version: value.eTag, size: value.size };
}

/** Check the bounded package and its main part. Attachment names and MIME hints grant no write capability. */
function officeFormat(bytes: Uint8Array) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return undefined;
  try {
    const file = new OfficePackage(bytes);
    const path = file.singleTarget("", "officeDocument");
    switch (path) {
      case "word/document.xml":
        file.main(path, "wordprocessingml.document.main", "w:document");
        return "docx";
      case "xl/workbook.xml":
        file.main(path, "spreadsheetml.sheet.main", "workbook");
        return "xlsx";
      case "ppt/presentation.xml":
        file.main(path, "presentationml.presentation.main", "p:presentation");
        return "pptx";
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

function attachmentVersion(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function fileSnapshot(
  access: CloudDocumentAccess,
  bytes: Uint8Array,
  version = attachmentVersion(bytes),
): CloudDocumentSnapshot {
  const copyFormat = officeFormat(bytes);
  return {
    source: access.source,
    version,
    content: { kind: "bytes", bytes },
    ...(copyFormat ? { copyFormat } : {}),
  };
}

async function metadata(graph: GraphOperation) {
  return documentMetadata(
    graph.access,
    await graph.json(itemPath(graph.access) + "?" + itemSelect),
  );
}

export async function readDriveFile(graph: GraphOperation) {
  if (graph.access.source.kind !== "document") return undefined;
  const before = await metadata(graph);
  if (!before) return undefined;
  const bytes = await graph.bytes(itemPath(graph.access) + "/content");
  if (!bytes || bytes.length !== before.size) return undefined;
  const after = await metadata(graph);
  if (after?.version !== before.version || after.size !== before.size) return undefined;
  return fileSnapshot(graph.access, bytes, before.version);
}

function fileName(name: string, format: string) {
  return (
    name.trim() === name &&
    name.length <= 255 &&
    !/[\\/*<>?:"|#%\r\n]/.test(name) &&
    !name.includes("\0") &&
    name.length > format.length + 1 &&
    name.toLowerCase().endsWith("." + format)
  );
}

export async function writeDriveFile(
  graph: GraphOperation,
  request: CloudDocumentMutation,
  original: GraphOperation | undefined,
): Promise<CloudDocumentReceipt> {
  const { target, edit, authorized } = request;
  const { source } = target;
  if (
    source.service !== "onedrive" ||
    target.permission !== "read-write" ||
    target.plan ||
    edit.kind !== "bytes" ||
    !boundedContent(edit) ||
    !authorized()
  )
    return refused;
  const bytes = new Uint8Array(edit.bytes);
  const format = officeFormat(bytes);
  if (!format) return refused;

  let path = itemPath(target);
  if (request.kind === "replace") {
    // Only a proven final condition is safe. A session-start If-Match is insufficient.
    if (!replacementSupported(target, request.expectedVersion)) return refused;
    const baseline = await metadata(graph);
    if (!baseline || !authorized()) return refused;
    if (baseline.version !== request.expectedVersion) return { outcome: "conflict" };
    path += "/content";
  } else {
    if (
      source.kind !== "folder" ||
      !target.exclusiveCreate ||
      format !== request.format ||
      !fileName(request.name, format)
    )
      return refused;
    if (request.kind === "copy") {
      if (!original || original.access.plan) return refused;
      if (original.access.source.kind === "attachment") {
        if (
          attachmentVersion(bytes) !== request.expectedVersion ||
          !(await original.active()) ||
          !authorized()
        )
          return refused;
      } else {
        if (original.access.source.kind !== "document") return refused;
        // The source can change after the host baseline. Its ETag belongs to the
        // selected item, never to the exclusive PUT at the new name.
        const current = await metadata(original);
        if (!current || !authorized()) return refused;
        if (current.version !== request.expectedVersion) return { outcome: "conflict" };
      }
    }
    // PUT defaults to replacement. The fail behavior must be in the URL, never in the body.
    path +=
      ":/" + encodeURIComponent(request.name) + ":/content?@microsoft.graph.conflictBehavior=fail";
  }
  const response = await graph.put(path, {
    bytes,
    ...(request.kind === "replace" ? { ifMatch: request.expectedVersion } : {}),
  });
  if (response.outcome !== "received") return response;
  const receipt = documentMetadata(target, response.value);
  if (!receipt || receipt.size !== bytes.byteLength) return { outcome: "unconfirmed" };
  const { child, version } = receipt;
  if (request.kind === "replace") {
    if (version === request.expectedVersion) return { outcome: "unconfirmed" };
    return { outcome: "committed", source, version };
  }
  if (
    child.title !== request.name ||
    child.source.item === source.item ||
    (request.kind === "copy" && sourceKey(request.original.source) === sourceKey(child.source))
  )
    return { outcome: "unconfirmed" };
  // The host issues a scoped reference, reads back these exact bytes and version, then reports Saved.
  return {
    outcome: "committed",
    source: child.source,
    version,
    created: child,
    parentItem: source.item,
  };
}
