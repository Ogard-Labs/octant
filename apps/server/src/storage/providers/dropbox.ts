import {
  session,
  type DropboxProof,
  type DropboxSession,
  type DropboxSetup,
} from "./dropboxSession";
export {
  dropboxScopes,
  type DropboxProof,
  type DropboxSession,
  type DropboxSetup,
} from "./dropboxSession";
import { records, object } from "../../documents/googleDocumentApi";

import {
  allowsLocalCopy,
  bounded,
  digest,
  json,
  listedSegment,
  parseRecord,
  requireStorage,
  type IO,
  type Item,
  type Location,
} from "./transport";

const api = "https://api.dropboxapi.com/2/";
const content = "https://content.dropboxapi.com/2/files/";
const pathHeader = (value: unknown) =>
  JSON.stringify(value).replace(
    /[^\x20-\x7e]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
function file(
  record: Readonly<Record<string, unknown>>,
  parent: string,
  write: boolean,
): Item | undefined {
  const name = record.name;
  const tag = record[".tag"];
  const id = record.id;
  const key = record.path_display;
  requireStorage(
    (tag === undefined || tag === "folder" || tag === "file") &&
      typeof id === "string" &&
      /^id:[\w-]{1,255}$/.test(id) &&
      typeof name === "string" &&
      key === parent + "/" + name,
  );
  if (!listedSegment(name)) return;
  const folder = tag === "folder";
  return {
    key,
    name,
    identity: id,
    parent,
    folder,
    canEdit: !folder && write && object(record.sharing_info)?.read_only !== true,
  };
}

export async function dropbox(
  io: IO,
  setup: DropboxSetup | DropboxSession,
  proof?: DropboxProof,
  persist?: (value: DropboxSession) => Promise<void>,
): Promise<Location> {
  const {
    account: account_id,
    namespace,
    verify: account,
    headers,
  } = await session(io, setup, proof, persist);
  async function post(io: IO, operation: string, body: Record<string, unknown>) {
    return json(
      await io.send(api + operation, {
        method: "POST",
        headers: { ...(await headers(io)), "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  }
  async function checked(io: IO, item: Item) {
    const meta = await post(io, "files/get_metadata", { path: item.identity });
    requireStorage(
      meta.id === item.identity &&
        meta.path_display === item.key &&
        meta[".tag"] === (item.folder ? "folder" : "file"),
      "conflict",
    );
    return meta;
  }
  async function upload(
    io: IO,
    path: string,
    bytes: Uint8Array,
    expected?: string,
    onDispatch?: () => void,
  ) {
    const mode = expected ? { ".tag": "update", update: expected } : "add";
    return json(
      await io.send(
        content + "upload",
        {
          method: "POST",
          headers: {
            ...(await headers(io)),
            "content-type": "application/octet-stream",
            "Dropbox-API-Arg": pathHeader({ path, mode, strict_conflict: true, autorename: false }),
          },
          body: new Uint8Array(bytes),
        },
        false,
        onDispatch,
      ),
    );
  }
  return {
    label: "Dropbox · " + account_id + (setup.fullDropbox ? " · Full Dropbox" : " · App folder"),
    accountKey: "dropbox/" + account_id + "/" + namespace,
    canCreate: setup.write,
    async list(io, folder, cursor) {
      if (folder) await checked(io, folder);
      const path = folder?.key ?? "";
      const page = cursor
        ? await post(io, "files/list_folder/continue", { cursor })
        : await post(io, "files/list_folder", {
            path,
            recursive: false,
            limit: 100,
            include_deleted: false,
            include_mounted_folders: false,
          });
      const entries = records(page.entries);
      requireStorage(entries && entries.length <= 100 && typeof page.has_more === "boolean");
      const items = entries.flatMap((e) => file(e, path, setup.write) ?? []);
      if (!page.has_more) return { items };
      requireStorage(typeof page.cursor === "string" && page.cursor && page.cursor !== cursor);
      return { items, next: page.cursor };
    },
    async read(io, item) {
      const response = await io.send(content + "download", {
        method: "POST",
        headers: { ...(await headers(io)), "Dropbox-API-Arg": pathHeader({ path: item.identity }) },
      });
      const bytes = await bounded(response);
      const meta = parseRecord(response.headers.get("Dropbox-API-Result") ?? "");
      requireStorage(
        meta.id === item.identity &&
          meta.path_display === item.key &&
          meta.size === bytes.length &&
          typeof meta.rev === "string" &&
          /^[a-f0-9]{9,64}$/.test(meta.rev),
        "conflict",
      );
      return {
        bytes,
        revision: meta.rev,
        canEdit: item.canEdit && object(meta.sharing_info)?.read_only !== true,
        canRetain: meta.is_downloadable !== false && allowsLocalCopy(response),
      };
    },
    async replace(io, item, revision, bytes, onDispatch) {
      requireStorage(setup.write && (await account(io)) === namespace);
      const meta = await checked(io, item);
      requireStorage(
        meta.rev === revision && object(meta.sharing_info)?.read_only !== true,
        "conflict",
      );
      const receipt = await upload(io, item.key, bytes, revision, onDispatch);
      requireStorage(
        receipt.id === item.identity &&
          receipt.path_display === item.key &&
          typeof receipt.rev === "string",
      );
      return receipt.rev;
    },
    async create(io, folder, name, bytes, onDispatch) {
      requireStorage(setup.write && (await account(io)) === namespace);
      if (folder) await checked(io, folder);
      const parent = folder?.key ?? "";
      const receipt = await upload(io, parent + "/" + name, bytes, undefined, onDispatch);
      const item = file(receipt, parent, true);
      requireStorage(item && item.name === name && typeof receipt.rev === "string");
      return { item, revision: receipt.rev };
    },
    async audience(io, folder) {
      if (!setup.audience || setup.fullDropbox || folder) return;
      // A private App Folder has no inherited team mount. Refuse automation
      // when shared links exist or the service cannot verify the audience.
      const links = await post(io, "sharing/list_shared_links", { direct_only: false });
      if (links.has_more !== false || !Array.isArray(links.links) || links.links.length) return;
      return digest(JSON.stringify([account_id, namespace, setup.clientId, "private app folder"]));
    },
  };
}
