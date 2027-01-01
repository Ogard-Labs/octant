import { randomUUID } from "node:crypto";
import type { StorageOnlineSetup } from "@octant/contracts/storage-online";
import type { CloudDocumentBroker, CloudDocumentGrant } from "../../documents/cloudDocumentBroker";
import { rootAccess } from "../../documents/cloudDocumentGrants";
import { type CloudDocumentAccess } from "../../documents/cloudDocumentTypes";
import { createGraphDocumentAdapter } from "../../documents/graphDocumentAdapter";
import { graphOperation } from "../../documents/graphDocumentTransport";
import { records, object } from "../../documents/googleDocumentApi";
import { drive } from "./drive";
import { requireStorage, digest, type IO, type Location, type Item } from "./transport";
type Setup = Extract<StorageOnlineSetup, { provider: "onedrive" | "google-drive" }>;

export type DocumentAccess = (
  io: IO,
  onDispatch?: () => void,
) => {
  fetch: typeof fetch;
  access: () => Promise<string | undefined>;
};

export async function documentLocation(
  broker: CloudDocumentBroker,
  grant: CloudDocumentGrant,
  setup: Setup,
  io: IO,
): Promise<Location> {
  const { connectionId, generation } = grant;
  const granted = rootAccess(
    {
      grant,
      binding: {
        connectionId,
        generation,
        ...(setup.provider === "onedrive" && setup.libraryId ? { libraryId: setup.libraryId } : {}),
      },
    },
    false,
  );
  const root: CloudDocumentAccess = setup.write
    ? granted
    : { ...granted, permission: "read-only", exclusiveCreate: false };
  const access: DocumentAccess = (io, onDispatch) => ({
    fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
      io.transport(
        input instanceof Request ? input.url : input.toString(),
        init ?? {},
        init?.method === "POST" || init?.method === "PUT" ? onDispatch : undefined,
      )) as typeof fetch,
    async access() {
      if (!io.live()) return;
      const bearer = await broker.access(connectionId, generation);
      if (
        bearer &&
        io.live() &&
        bearer.connectionId === connectionId &&
        bearer.generation === generation &&
        bearer.account === grant.account &&
        bearer.tenant === grant.tenant &&
        bearer.clientId === grant.clientId &&
        bearer.route === grant.route &&
        bearer.service === grant.service &&
        bearer.picker === grant.picker &&
        bearer.permission === grant.permission &&
        !bearer.offline &&
        JSON.stringify(bearer.scopes) === JSON.stringify(grant.scopes) &&
        JSON.stringify(bearer.candidates) === JSON.stringify(grant.candidates)
      )
        return bearer.accessToken;
    },
  });
  const location =
    setup.provider === "google-drive" ? drive(root, grant, access) : await graph(io, root, access);
  return {
    ...location,
    close() {
      void broker.disconnect(connectionId);
    },
  };
}

async function graph(
  io: IO,
  initial: CloudDocumentAccess,
  access: DocumentAccess,
): Promise<Location> {
  const [root] = await createGraphDocumentAdapter(access(io)).roots(initial, io.signal, io.live);
  requireStorage(root && root.source.drive);
  const target = (item?: Item): CloudDocumentAccess =>
    !item
      ? root
      : {
          ...root,
          source: { ...root.source, item: item.key, kind: item.folder ? "folder" : "document" },
        };
  const accountKey = "onedrive/" + root.source.tenant + "/" + root.source.drive;
  return {
    label: "OneDrive · " + root.source.account,
    accountKey,
    canCreate: root.exclusiveCreate,
    async list(io, folder, cursor) {
      const page = await createGraphDocumentAdapter(access(io)).browse(
        target(folder),
        "",
        cursor,
        io.signal,
      );
      requireStorage(page);
      const items = page.items.map((item) => ({
        name: item.title,
        key: item.source.item,
        folder: item.source.kind === "folder",
        canEdit: false,
      }));
      return { items, ...(page.continuation ? { next: page.continuation } : {}) };
    },
    async read(io, item) {
      const result = await createGraphDocumentAdapter(access(io)).read(
        target(item),
        undefined,
        io.signal,
        io.live,
      );
      requireStorage(result && result.content.kind === "bytes");
      return {
        revision: result.version,
        bytes: result.content.bytes,
        canEdit: false,
        canRetain: false,
      };
    },
    async audience(io, folder) {
      const selection = target(folder);
      const api = graphOperation(access(io), selection, io.signal, false, io.live);
      const url =
        "/drives/" +
        root.source.drive +
        "/items/" +
        encodeURIComponent(selection.source.item) +
        "/permissions";
      const page = object(await api.json(url));
      const permissions = records(page?.value);
      if (!permissions?.length || page?.["@odata.nextLink"] || permissions.length !== 1) return;
      const grant = permissions[0];
      const owner = object(object(grant?.grantedToV2)?.user)?.id;
      if (
        !owner ||
        grant?.link ||
        !Array.isArray(grant?.roles) ||
        grant.roles.length !== 1 ||
        grant.roles[0] !== "owner"
      )
        return;
      return digest(JSON.stringify([accountKey, selection.source.item, owner]));
    },
    async create(io, folder, name, bytes, onDispatch) {
      const format = name.toLowerCase().split(".").at(-1);
      requireStorage(format === "docx" || format === "xlsx" || format === "pptx");
      const receipt = await createGraphDocumentAdapter(access(io, onDispatch)).write(
        {
          kind: "create",
          operationId: randomUUID(),
          target: target(folder),
          authorized: io.live,
          name,
          format,
          edit: { kind: "bytes", bytes },
        },
        io.signal,
      );
      requireStorage(
        receipt.outcome === "committed",
        receipt.outcome === "conflict" ? "conflict" : "unconfirmed",
      );
      return {
        item: { name, key: receipt.source.item, folder: false, canEdit: false },
        revision: receipt.version,
      };
    },
  };
}
