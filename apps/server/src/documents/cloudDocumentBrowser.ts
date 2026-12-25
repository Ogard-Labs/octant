import { randomUUID } from "node:crypto";
import {
  bindingKey,
  boundedOperation,
  refused,
  resolve,
  scopeKey,
  sourceKey,
  stillAllowed,
  supportedDocumentSource,
} from "./cloudDocumentAuthority";
import type {
  CloudDocumentAccess,
  CloudDocumentChild,
  CloudDocumentBrowse,
  CloudDocumentEntry,
  CloudDocumentOptions,
  CloudDocumentScope,
} from "./cloudDocumentTypes";

interface Cursor {
  readonly key: string;
  readonly expires: number;
  readonly continuation: string;
  readonly visited: ReadonlySet<string>;
}

function belongsTo(parent: CloudDocumentAccess, child: CloudDocumentChild) {
  const { source } = parent;
  const next = child.source;
  if (
    !supportedDocumentSource(next) ||
    source.route !== next.route ||
    source.account !== next.account ||
    source.tenant !== next.tenant ||
    source.drive !== next.drive ||
    source.mailbox !== next.mailbox
  )
    return false;
  if (source.service === "drive")
    return (
      next.service === "drive" ||
      next.service === "docs" ||
      next.service === "sheets" ||
      next.service === "slides"
    );
  if (source.service !== next.service) return false;
  if (source.kind === "message")
    return (
      next.message === source.item && (next.kind === "attachment" || next.kind === "reference")
    );
  return next.kind === "folder" || next.kind === "document" || next.kind === "message";
}

export function issueChild(
  options: CloudDocumentOptions,
  scope: CloudDocumentScope,
  parentRef: string,
  parent: CloudDocumentAccess,
  child: CloudDocumentChild,
) {
  if (!child.title.trim() || child.title.length > 1024 || !belongsTo(parent, child))
    return undefined;
  const opaqueRef = options.issueRef?.(scope, parentRef, child);
  if (!opaqueRef || opaqueRef === parentRef || !/^[A-Za-z0-9_-]{1,256}$/.test(opaqueRef))
    return undefined;
  return { opaqueRef, title: child.title, kind: child.source.kind };
}

function recognizedLink(access: CloudDocumentAccess, link: string) {
  if (link.length > 2048 || link.trim() !== link || /[\\\s]/.test(link)) return false;
  try {
    const url = new URL(link);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      url.pathname === "/"
    )
      return false;
    return (
      url.hostname === "onedrive.live.com" ||
      url.hostname === "1drv.ms" ||
      (url.hostname === access.sharePointHost && /^[a-z0-9-]+\.sharepoint\.com$/.test(url.hostname))
    );
  } catch {
    return false;
  }
}

export async function openCloudDocumentLink(
  options: CloudDocumentOptions,
  scope: CloudDocumentScope,
  { opaqueRef, link }: { readonly opaqueRef: string; readonly link: string },
) {
  const parent = resolve(options, scope, opaqueRef, "browse");
  const resolveLink = options.adapter.openLink;
  if (
    !parent ||
    parent.source.service !== "onedrive" ||
    parent.source.kind !== "folder" ||
    !resolveLink ||
    !recognizedLink(parent, link)
  )
    return refused;
  const child = await boundedOperation((signal) => resolveLink(parent, link, signal));
  if (!child || !stillAllowed(options, scope, opaqueRef, "browse", parent)) return refused;
  const item = issueChild(options, scope, opaqueRef, parent, child);
  return item && stillAllowed(options, scope, opaqueRef, "browse", parent)
    ? ({ outcome: "resolved", item } as const)
    : refused;
}

/** Adapter continuations stay in host memory, including those that contain temporary locations. */
export function createCloudDocumentBrowser(options: CloudDocumentOptions) {
  const pages = new Map<string, Cursor>();
  return async (
    caller: CloudDocumentScope,
    { opaqueRef, query = "", cursor }: CloudDocumentBrowse,
  ) => {
    const scope = { ...caller };
    const access = resolve(options, scope, opaqueRef, "browse");
    const browse = options.adapter.browse;
    if (
      !browse ||
      !access ||
      (access.source.kind !== "folder" && access.source.kind !== "message") ||
      query.length > 256 ||
      query.includes("\0") ||
      /[\r\n]/.test(query)
    )
      return refused;
    const key = JSON.stringify([scopeKey(scope), bindingKey(access), opaqueRef, query]);
    const now = Date.now();
    for (const [id, page] of pages) if (page.expires <= now) pages.delete(id);
    const previous = cursor === undefined ? undefined : pages.get(cursor);
    if (cursor !== undefined) {
      if (previous?.key !== key) return refused;
      pages.delete(cursor);
    }
    const expires = previous?.expires ?? now + 120000;
    const page = await boundedOperation(
      (signal) => browse(access, query, previous?.continuation, signal),
      Math.min(30000, expires - now),
    );
    if (
      !page ||
      page.items.length > 100 ||
      sourceKey(page.source) !== sourceKey(access.source) ||
      Date.now() >= expires ||
      !stillAllowed(options, scope, opaqueRef, "browse", access)
    )
      return refused;

    const continuation = page.continuation;
    const visited = new Set(previous?.visited);
    if (
      continuation !== undefined &&
      (!continuation ||
        continuation.length > 4096 ||
        visited.has(continuation) ||
        visited.size >= 15 ||
        pages.size >= 128)
    )
      return refused;
    const items: CloudDocumentEntry[] = [];
    const seen = new Set<string>();
    for (const child of page.items) {
      const id = sourceKey(child.source);
      if (seen.has(id) || !belongsTo(access, child)) return refused;
      seen.add(id);
    }
    for (const child of page.items) {
      const item = issueChild(options, scope, opaqueRef, access, child);
      if (!item || items.some((entry) => entry.opaqueRef === item.opaqueRef)) return refused;
      items.push(item);
    }
    if (!stillAllowed(options, scope, opaqueRef, "browse", access)) return refused;
    if (continuation === undefined) return { outcome: "listed", items } as const;
    visited.add(continuation);
    const next = randomUUID();
    pages.set(next, { key, expires, continuation, visited });
    return { outcome: "listed", items, cursor: next } as const;
  };
}
