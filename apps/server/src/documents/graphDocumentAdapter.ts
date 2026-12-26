import { htmlToText } from "../harness/nativeHarnessWebFetch";
import { maxFileBytes, refused } from "./cloudDocumentAuthority";
import type {
  CloudDocumentAccess,
  CloudDocumentAdapter,
  CloudDocumentSnapshot,
} from "./cloudDocumentTypes";
import { browseGraph } from "./graphDocumentBrowse";
import {
  driveRoot,
  fileSnapshot,
  readDriveFile,
  resolveGraphLink,
  writeDriveFile,
} from "./graphDocumentFiles";
import {
  graphId,
  graphOperation,
  label,
  record,
  type GraphDocumentOptions,
  type GraphOperation,
} from "./graphDocumentTransport";

async function readMail(graph: GraphOperation): Promise<CloudDocumentSnapshot | undefined> {
  const { access } = graph;
  const { source } = access;
  if (source.kind === "message") {
    const message = await graph.json(
      "/me/messages/" + encodeURIComponent(source.item) + "?$select=id,body,changeKey",
    );
    if (
      !record(message) ||
      message.id !== source.item ||
      !label(message.changeKey) ||
      !record(message.body)
    )
      return undefined;
    const { contentType, content } = message.body;
    if (
      (contentType !== "text" && contentType !== "html") ||
      typeof content !== "string" ||
      content.length > 65536
    )
      return undefined;
    const text = contentType === "html" ? htmlToText(content) : content;
    return { source, version: message.changeKey, content: { kind: "message", text } };
  }
  // $value also supports item attachments. Verify the kind under this exact message before requesting it.
  if (source.kind !== "attachment" || !source.message) return undefined;
  const path =
    "/me/messages/" +
    encodeURIComponent(source.message) +
    "/attachments/" +
    encodeURIComponent(source.item);
  const attachment = await graph.json(path + "?$select=id,size");
  if (
    !record(attachment) ||
    attachment.id !== source.item ||
    attachment["@odata.type"] !== "#microsoft.graph.fileAttachment" ||
    typeof attachment.size !== "number" ||
    !Number.isSafeInteger(attachment.size) ||
    attachment.size < 1 ||
    attachment.size > maxFileBytes
  )
    return undefined;
  const bytes = await graph.bytes(path + "/$value");
  if (!bytes || bytes.length !== attachment.size) return undefined;
  return fileSnapshot(access, bytes);
}

interface GraphDocumentAdapter extends Required<
  Pick<CloudDocumentAdapter, "read" | "write" | "browse" | "openLink">
> {
  readonly roots: (
    access: CloudDocumentAccess,
    signal: AbortSignal,
    authorized?: () => boolean,
  ) => Promise<ReadonlyArray<CloudDocumentAccess>>;
}

/** Direct Graph operations only. The caller owns live scope, operation claims and authorized receipt read-back. */
export function createGraphDocumentAdapter(options: GraphDocumentOptions): GraphDocumentAdapter {
  return {
    async roots(access, signal, authorized) {
      try {
        const graph = graphOperation(
          options,
          access,
          AbortSignal.any([signal, AbortSignal.timeout(30000)]),
          true,
          authorized,
        );
        if (access.source.service === "outlook") {
          const page = await graph.json("/me/mailFolders?$select=id&$top=1");
          if (
            !record(page) ||
            !Array.isArray(page.value) ||
            page.value.length !== 1 ||
            !record(page.value[0]) ||
            !graphId(page.value[0].id)
          )
            return [];
          return [access];
        }
        const root = await driveRoot(graph);
        return root ? [root] : [];
      } catch {
        return [];
      }
    },
    async browse(access, query, continuation, signal) {
      try {
        return await browseGraph(graphOperation(options, access, signal), query, continuation);
      } catch {
        return undefined;
      }
    },
    async openLink(access, link, signal) {
      try {
        return await resolveGraphLink(graphOperation(options, access, signal), link);
      } catch {
        return undefined;
      }
    },
    async read(access, anchor, signal, authorized) {
      if (anchor !== undefined) return undefined;
      try {
        const graph = graphOperation(options, access, signal, false, authorized);
        return access.source.service === "outlook"
          ? await readMail(graph)
          : await readDriveFile(graph);
      } catch {
        return undefined;
      }
    },
    async write(request, signal) {
      let graph: GraphOperation | undefined;
      try {
        graph = graphOperation(options, request.target, signal, false, request.authorized);
        request.observeDispatch?.(graph.hasDispatched);
        const original =
          request.kind === "copy"
            ? graphOperation(options, request.original, signal, false, request.authorized)
            : undefined;
        return await writeDriveFile(graph, request, original);
      } catch {
        return graph?.hasDispatched() ? { outcome: "unconfirmed" } : refused;
      }
    },
  };
}
