import { createHash } from "node:crypto";
import { bindingKey } from "./cloudDocumentAuthority";
import type { CloudDocumentAccess, CloudDocumentChild } from "./cloudDocumentTypes";
import { driveChild, itemSelect } from "./graphDocumentFiles";
import {
  graphBase,
  graphId,
  httpsLocation,
  label,
  record,
  type GraphOperation,
} from "./graphDocumentTransport";

interface Collection {
  readonly path: string;
  readonly kind: "files" | "folders" | "messages" | "attachments";
}

function collections(access: CloudDocumentAccess, query: string): ReadonlyArray<Collection> {
  const { source } = access;
  const id = encodeURIComponent(source.item);
  if (source.service === "onedrive" && source.kind === "folder") {
    if (/[\\/]/.test(query)) return [];
    const term = encodeURIComponent(query.replaceAll("'", "''")).replaceAll("'", "%27");
    const operation = query ? "search(q='" + term + "')" : "children";
    return [
      {
        kind: "files",
        path:
          "/drives/" +
          source.drive +
          "/items/" +
          id +
          "/" +
          operation +
          "?" +
          itemSelect +
          "&$top=50",
      },
    ];
  }
  if (source.service !== "outlook") return [];
  if (source.kind === "message" && !query) {
    return [
      { kind: "attachments", path: "/me/messages/" + id + "/attachments?$select=id,name&$top=50" },
    ];
  }
  if (source.kind !== "folder") return [];
  const root = source.item === "root";
  const parent = root ? "/me" : "/me/mailFolders/" + id;
  const folders: Collection = {
    kind: "folders",
    path: parent + (root ? "/mailFolders" : "/childFolders") + "?$select=id,displayName&$top=50",
  };
  if (root && !query) return [folders];
  const search = query ? "&$search=" + encodeURIComponent(JSON.stringify(query)) : "";
  const messages: Collection = {
    kind: "messages",
    path: parent + "/messages?$select=id,subject&$top=50" + search,
  };
  return query ? [messages] : [folders, messages];
}

function mailChild(
  access: CloudDocumentAccess,
  collection: Collection,
  value: unknown,
): CloudDocumentChild | undefined {
  if (!record(value) || !graphId(value.id)) return undefined;
  const source = { ...access.source, item: value.id };
  const permissions = { canWrite: false, condition: "none", exclusiveCreate: false } as const;
  switch (collection.kind) {
    case "messages": {
      const title = value.subject === "" || value.subject === null ? "(No subject)" : value.subject;
      return label(title)
        ? { source: { ...source, kind: "message" }, title, ...permissions }
        : undefined;
    }
    case "folders":
      return value.id !== "root" && label(value.displayName)
        ? { source: { ...source, kind: "folder" }, title: value.displayName, ...permissions }
        : undefined;
    case "attachments": {
      const type = value["@odata.type"];
      if (
        !label(value.name) ||
        (type !== "#microsoft.graph.fileAttachment" &&
          type !== "#microsoft.graph.referenceAttachment")
      )
        return undefined;
      const kind = type === "#microsoft.graph.fileAttachment" ? "attachment" : "reference";
      return {
        source: { ...source, kind, message: access.source.item },
        title: value.name,
        ...permissions,
      };
    }
    default:
      return undefined;
  }
}

function cursorKey(access: CloudDocumentAccess, collection: Collection) {
  return createHash("sha256")
    .update(JSON.stringify([bindingKey(access), collection.path]))
    .digest("base64url");
}

/** Keep Graph's original query encoding. Only the paging field can vary. Never use a provider-supplied origin or path for dispatch. */
function pageQuery(collection: Collection, raw: unknown) {
  const next = httpsLocation(raw);
  const expected = new URL(graphBase + collection.path);
  if (
    !next ||
    next.origin !== expected.origin ||
    next.pathname !== expected.pathname ||
    next.search.length > 4000
  )
    return undefined;
  const query = next.searchParams;
  if (query.size !== expected.searchParams.size + 1) return undefined;
  for (const [key, value] of expected.searchParams) {
    if (query.get(key) !== value || query.getAll(key).length !== 1) return undefined;
  }
  if (
    !query.get("$skiptoken") &&
    !query.get("$skipToken") &&
    !/^[1-9][0-9]*$/.test(query.get("$skip") ?? "")
  )
    return undefined;
  return next.search;
}

export async function browseGraph(
  graph: GraphOperation,
  query: string,
  continuation: string | undefined,
) {
  if (query.length > 256 || query.includes("\0") || /[\r\n]/.test(query)) return undefined;
  const { access } = graph;
  const { source } = access;
  const items: CloudDocumentChild[] = [];
  const seen = new Set<string>();
  let resume = continuation;
  const lists = collections(access, query);
  if (!lists.length) return undefined;
  for (const collection of lists) {
    const key = cursorKey(access, collection);
    const base = collection.path.split("?")[0];
    let path = collection.path;
    if (resume !== undefined) {
      if (!resume.startsWith(key + "?")) continue;
      const next = pageQuery(collection, graphBase + base + resume.slice(key.length));
      if (!next) return undefined;
      path = base + next;
      resume = undefined;
    }
    const page = await graph.json(path);
    if (!record(page) || !Array.isArray(page.value) || page.value.length > 50) return undefined;
    for (const row of page.value) {
      const child =
        collection.kind === "files"
          ? driveChild(access, row, !query)
          : mailChild(access, collection, row);
      if (!child) {
        // Graph can include remote drives, package types and embedded Outlook items.
        if (
          record(row) &&
          ((collection.kind === "files" && (row.remoteItem || row.deleted || row.package)) ||
            (collection.kind === "attachments" &&
              row["@odata.type"] !== "#microsoft.graph.fileAttachment" &&
              row["@odata.type"] !== "#microsoft.graph.referenceAttachment"))
        )
          continue;
        return undefined;
      }
      const identity = child.source.kind + ":" + child.source.item;
      if (seen.has(identity)) return undefined;
      seen.add(identity);
      items.push(child);
    }
    const link = page["@odata.nextLink"];
    if (link !== undefined) {
      const next = pageQuery(collection, link);
      if (!next || key + next === continuation) return undefined;
      return { source, items, continuation: key + next };
    }
  }
  if (resume !== undefined) return undefined;
  return { source, items };
}
