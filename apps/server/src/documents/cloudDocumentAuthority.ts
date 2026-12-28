import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import { createHash } from "node:crypto";
import type {
  CloudDocumentAccess,
  CloudDocumentScope,
  CloudDocumentOptions,
  CloudDocumentSource,
  CloudDocumentContent,
  CloudDocumentDestination,
} from "./cloudDocumentTypes";

export const maxFileBytes = CLOUD_DOCUMENT_MAX_BYTES;
export const refused = { outcome: "refused" } as const;

function identifier(value: string | undefined): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 1024 &&
    !value.includes("\0") &&
    !/[\r\n]/.test(value)
  );
}

export function scopeKey(scope: CloudDocumentScope) {
  return JSON.stringify([
    scope.mode,
    scope.principalId,
    scope.projectId,
    scope.threadId,
    scope.bindingId,
    scope.actor,
    scope.turnId,
  ]);
}

export function sourceKey(source: CloudDocumentSource) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        source.route,
        source.service,
        source.account,
        source.tenant,
        source.drive,
        source.mailbox,
        source.message,
        // Picker and Drive browsing create in the same My Drive folder.
        // A lost creation reply must block both routes for this account.
        source.service === "drive" && source.item === "new" ? "root" : source.item,
        source.kind,
      ]),
    )
    .digest("hex");
}

export function supportedDocumentSource(source: CloudDocumentSource) {
  // The current gateway proves neither the vendor account nor its item-scoped operations.
  if (source.route === "composio" || !identifier(source.item) || !identifier(source.account))
    return false;
  if (source.service === "outlook" || source.service === "onedrive") {
    if (!identifier(source.tenant) || source.route !== "microsoft") return false;
    if (source.service === "outlook") {
      if (source.drive !== undefined) return false;
      if (source.mailbox !== "Outlook.com" && source.mailbox !== "Exchange Online") return false;
      return (
        source.kind === "folder" ||
        source.kind === "message" ||
        ((source.kind === "attachment" || source.kind === "reference") &&
          identifier(source.message))
      );
    }
    return (
      source.mailbox === undefined &&
      source.message === undefined &&
      identifier(source.drive) &&
      (source.kind === "folder" || source.kind === "document")
    );
  }
  if (
    (source.route !== "personal" && source.route !== "experiment") ||
    source.tenant !== undefined ||
    source.drive !== undefined ||
    source.message !== undefined ||
    source.mailbox !== undefined
  )
    return false;
  return source.service === "drive"
    ? source.kind === "folder"
    : (source.service === "docs" || source.service === "sheets" || source.service === "slides") &&
        source.kind === "document";
}

export function bindingKey(access: CloudDocumentAccess) {
  return JSON.stringify([
    sourceKey(access.source),
    access.connectionId,
    access.generation,
    access.plan,
    access.permission,
    access.condition,
    access.exclusiveCreate,
    access.sharePointHost,
  ]);
}

/** A renewed connection can identify a retained proposal but cannot authorize a new write. */
export function recoveryIdentity(access: CloudDocumentAccess) {
  return JSON.stringify([
    sourceKey(access.source),
    access.source.item === "new",
    access.registration ?? access.connectionId,
    access.permission,
    access.condition,
    access.plan,
    access.exclusiveCreate,
    access.sharePointHost,
  ]);
}

export type DocumentAction = Parameters<CloudDocumentOptions["authorize"]>[2];

/** All references come from the host. Caller-provided IDs and names cannot establish access. */
export function resolve(
  options: CloudDocumentOptions,
  scope: CloudDocumentScope,
  ref: string,
  action: DocumentAction,
) {
  if (
    !/^[A-Za-z0-9_-]{1,256}$/.test(ref) ||
    (scope.mode !== THREAD_ROUTE.folder && scope.mode !== THREAD_ROUTE.checkout) ||
    ![scope.principalId, scope.projectId, scope.threadId, scope.bindingId].every(identifier) ||
    (scope.actor !== "person" && (scope.actor !== "agent" || !identifier(scope.turnId)))
  )
    return undefined;
  try {
    const current = options.authorize(scope, ref, action);
    if (
      !current ||
      !identifier(current.connectionId) ||
      !Number.isSafeInteger(current.generation) ||
      current.generation < 0 ||
      !supportedDocumentSource(current.source)
    )
      return undefined;
    if (current.permission !== "read-only" && current.permission !== "read-write") return undefined;
    if (current.source.service === "outlook" && current.permission !== "read-only")
      return undefined;
    if (
      current.plan !== false &&
      (current.permission !== "read-only" || (action !== "read" && action !== "browse"))
    )
      return undefined;
    if ((action === "replace" || action === "create") && current.permission !== "read-write")
      return undefined;
    return Object.freeze({ ...current, source: Object.freeze({ ...current.source }) });
  } catch {
    return undefined;
  }
}

export function stillAllowed(
  options: CloudDocumentOptions,
  scope: CloudDocumentScope,
  ref: string,
  action: DocumentAction,
  access: CloudDocumentAccess,
) {
  const live = resolve(options, scope, ref, action);
  return live !== undefined && bindingKey(access) === bindingKey(live);
}

export function replacementSupported(access: CloudDocumentAccess, version: string) {
  if (access.permission !== "read-write" || access.source.kind !== "document" || access.plan)
    return false;
  switch (access.source.service) {
    case "docs":
    case "slides":
      return access.condition === "required-revision";
    case "onedrive":
      return access.condition === "final-etag" && /^"[!#-~]+"$/.test(version);
    default:
      // A fresh read or a check only at upload-session creation cannot prevent an overwrite.
      return false;
  }
}

export function validAnchor(anchor: string) {
  return identifier(anchor) && anchor.length <= 256;
}

export function boundedContent(content: CloudDocumentContent) {
  if (content.kind === "bytes")
    return (
      content.bytes instanceof Uint8Array &&
      content.bytes.byteLength > 0 &&
      content.bytes.byteLength <= maxFileBytes
    );
  return (
    (content.kind === "message" || validAnchor(content.anchor)) &&
    typeof content.text === "string" &&
    content.text.length <= 65536
  );
}

export function matchesFormat(
  content: CloudDocumentContent,
  format: CloudDocumentDestination["format"],
) {
  switch (format) {
    case "docs":
      return content.kind === "paragraph";
    case "slides":
      return content.kind === "shape";
    case "sheets":
      return content.kind === "formula";
    case "docx":
    case "xlsx":
    case "pptx":
      return content.kind === "bytes";
    default:
      return false;
  }
}

/** Ignore late completion even if an adapter does not observe abort during a wait. */
export async function boundedOperation<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeout = 30000,
) {
  const controller = new AbortController();
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => {
    controller.abort();
    resolve(undefined);
  }, timeout);
  try {
    return await Promise.race([operation(controller.signal), promise]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
