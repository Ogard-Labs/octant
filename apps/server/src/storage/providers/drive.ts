import { randomUUID } from "node:crypto";
import type { CloudDocumentGrant } from "../../documents/cloudDocumentBroker";
import type { CloudDocumentAccess } from "../../documents/cloudDocumentTypes";
import { createGoogleDocumentAdapter } from "../../documents/googleDocumentAdapter";
import {
  googleApi,
  googleFiles,
  googleId,
  object,
  records,
  type JsonObject,
} from "../../documents/googleDocumentApi";
import { googleTypes } from "../../documents/googleDocumentDrive";
import { readText } from "../../documents/googleDocumentText";
import type { DocumentAccess } from "./documentLocation";
import {
  requireStorage,
  StorageOnlineFailure,
  json,
  digest,
  bounded,
  type IO,
  type Location,
  type Item,
} from "./transport";

const fields =
  "id,name,mimeType,version,driveId,parents,trashed,size,isAppAuthorized,capabilities(canDownload,canAddChildren,canListChildren,canEdit,canModifyContent)";
function identity(file: JsonObject) {
  requireStorage(
    googleId(file.id) &&
      file.trashed === false &&
      !file.driveId &&
      typeof file.name === "string" &&
      file.name.length > 0 &&
      file.name.length <= 1024 &&
      typeof file.version === "string" &&
      /^\d{1,20}$/.test(file.version),
  );
  return { key: file.id, name: file.name, version: file.version };
}
function entry(file: JsonObject, write: boolean, parent?: string): Item | undefined {
  const { key, name } = identity(file);
  if (parent)
    requireStorage(
      Array.isArray(file.parents) &&
        file.parents.length === 1 &&
        file.parents[0] === parent &&
        key !== parent,
    );
  const mime = file.mimeType;
  const caps = object(file.capabilities);
  const common = { key, name, ...(parent ? { parent } : {}) };
  requireStorage(typeof mime === "string");
  if (mime === googleTypes.drive)
    return caps?.canListChildren === true ? { ...common, folder: true, canEdit: false } : undefined;
  const native = (["docs", "slides", "sheets"] as const).find((type) => googleTypes[type] === mime);
  if (native)
    return {
      ...common,
      native,
      folder: true,
      canEdit:
        write &&
        native !== "sheets" &&
        file.isAppAuthorized === true &&
        caps?.canEdit === true &&
        caps.canModifyContent === true,
    };
  if (mime.startsWith("application/vnd.google-apps.") || caps?.canDownload !== true) return;
  return { ...common, folder: false, canEdit: false };
}

export function drive(
  root: CloudDocumentAccess,
  grant: CloudDocumentGrant,
  access: DocumentAccess,
): Location {
  const accountKey = "google-drive/" + grant.account;
  const write = root.permission === "read-write" && grant.permission === "read-write";
  const nativeAccess = (item: Item): CloudDocumentAccess => ({
    ...root,
    source: { ...root.source, item: item.key, kind: "document", service: item.native ?? "drive" },
    condition: item.canEdit ? "required-revision" : "none",
  });
  async function request(io: IO, url: string, init: RequestInit = {}, onDispatch?: () => void) {
    const bearer = await access(io).access();
    requireStorage(bearer && io.live(), "reconnect");
    const headers = new Headers(init.headers);
    headers.set("authorization", "Bearer " + bearer);
    return io.send(url, { ...init, headers }, false, onDispatch);
  }
  async function metadata(io: IO, id: string) {
    requireStorage(googleId(id) || id === "root");
    const file = await json(await request(io, googleFiles + "/" + id + "?fields=" + fields));
    const { key } = identity(file);
    requireStorage(key === id || id === "root");
    return file;
  }
  async function destination(io: IO, folder?: Item) {
    requireStorage(!folder?.native && !grant.picker);
    const file = await metadata(io, folder?.key ?? "root");
    requireStorage(
      file.mimeType === googleTypes.drive &&
        object(file.capabilities)?.canAddChildren === true &&
        write,
    );
    return identity(file).key;
  }
  async function regions(io: IO, folder: Item) {
    const native = folder.native;
    requireStorage(native);
    // A region becomes a portable text attachment. Keep the provider ID
    // and anchor as its identity, independent of this display filename.
    const name = folder.name
      .slice(0, 200)
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, "_")
      .replace(/^[. ]+/, "_")
      .replace(/^(con|nul|aux|prn|com[1-9]|lpt[1-9])\./i, "_$&");
    if (native === "sheets")
      return [{ ...folder, name: name + " · A1.txt", anchor: "A1", folder: false, canEdit: false }];
    const api = googleApi(access(io), io.signal, io.live);
    const text = await readText(api, nativeAccess(folder), native, folder.key, undefined);
    requireStorage(text?.passages);
    return text.passages.flatMap((part, index) =>
      part.anchor
        ? [
            {
              ...folder,
              folder: false,
              anchor: part.anchor,
              name:
                name + (native === "docs" ? " · Paragraph " : " · Shape ") + (index + 1) + ".txt",
              canEdit: folder.canEdit && !!text.revisionId,
            },
          ]
        : [],
    );
  }
  return {
    accountKey,
    label: "Google Drive · " + grant.account,
    canCreate: root.exclusiveCreate,
    async list(io, folder, cursor) {
      if (folder?.native) return { items: await regions(io, folder) };
      if (grant.picker) {
        requireStorage(
          !folder && !cursor && grant.candidates?.length && grant.candidates.length <= 100,
        );
        const items: Item[] = [];
        for (const id of grant.candidates) {
          const file = await metadata(io, id);
          requireStorage(file.isAppAuthorized === true && file.mimeType !== googleTypes.drive);
          const item = entry(file, write);
          if (item) items.push(item);
        }
        return { items };
      }
      const current = await metadata(io, folder?.key ?? "root");
      const parent = identity(current).key;
      requireStorage(
        current.mimeType === googleTypes.drive &&
          object(current.capabilities)?.canListChildren === true,
      );
      const query = new URLSearchParams({
        q: "'" + parent + "' in parents and trashed = false",
        pageSize: "100",
        spaces: "drive",
        fields: "nextPageToken,incompleteSearch,files(" + fields + ")",
        ...(cursor ? { pageToken: cursor } : {}),
      });
      const result = await json(await request(io, googleFiles + "?" + query));
      const files = records(result.files);
      requireStorage(files && files.length <= 100 && result.incompleteSearch !== true);
      const items = files.flatMap((file) => entry(file, write, parent) ?? []);
      const next = result.nextPageToken;
      requireStorage(next === undefined || (typeof next === "string" && next && next !== cursor));
      return { items, ...(next ? { next } : {}) };
    },
    async read(io, item) {
      const current = await metadata(io, item.key);
      const file = entry(current, write, item.parent);
      requireStorage(
        file && file.native === item.native && (!grant.picker || current.isAppAuthorized === true),
        "conflict",
      );
      if (item.native) {
        requireStorage(item.anchor);
        const snapshot = await createGoogleDocumentAdapter(access(io)).read(
          nativeAccess(item),
          item.anchor,
          io.signal,
        );
        requireStorage(
          snapshot &&
            snapshot.content.kind !== "message" &&
            snapshot.content.kind !== "bytes" &&
            snapshot.content.anchor === item.anchor,
        );
        return {
          bytes: Buffer.from(snapshot.content.text),
          revision: snapshot.version,
          canEdit: !!snapshot.canSave && item.canEdit,
          canRetain: snapshot.canCopy === true,
        };
      }
      requireStorage(!file.folder && file.name === item.name);
      const bytes = await bounded(await request(io, googleFiles + "/" + item.key + "?alt=media"));
      const after = await metadata(io, item.key);
      requireStorage(
        bytes.length === Number(current.size) && after.version === current.version,
        "conflict",
      );
      return { bytes, revision: identity(current).version, canEdit: false, canRetain: false };
    },
    async replace(io, item, revision, bytes, onDispatch) {
      requireStorage(
        item.canEdit && item.anchor && (item.native === "docs" || item.native === "slides"),
      );
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const result = await createGoogleDocumentAdapter(access(io, onDispatch)).write(
        {
          kind: "replace",
          target: nativeAccess(item),
          expectedVersion: revision,
          operationId: randomUUID(),
          authorized: io.live,
          edit: { kind: item.native === "docs" ? "paragraph" : "shape", anchor: item.anchor, text },
        },
        io.signal,
      );
      if (result.outcome === "refused") throw new StorageOnlineFailure("refused", true);
      requireStorage(
        result.outcome === "committed",
        result.outcome === "conflict" ? "conflict" : "unconfirmed",
      );
      return result.version;
    },
    async audience(io, folder) {
      const parent = await destination(io, folder);
      const grants = await json(
        await request(
          io,
          googleFiles +
            "/" +
            parent +
            "/permissions?fields=nextPageToken,permissions(id,type,role)",
        ),
      );
      const permissions = records(grants.permissions);
      if (
        grants.nextPageToken ||
        permissions?.length !== 1 ||
        permissions[0]?.id !== grant.account ||
        permissions[0].role !== "owner"
      )
        return;
      return digest(JSON.stringify([parent, accountKey, grant.account]));
    },
    async create(io, folder, name, bytes, onDispatch) {
      const parent = await destination(io, folder);
      const result = await json(
        await request(io, googleFiles + "/generateIds?count=1&space=drive&type=files"),
      );
      requireStorage(
        Array.isArray(result.ids) && result.ids.length === 1 && googleId(result.ids[0]),
      );
      const id = result.ids[0];
      const boundary = randomUUID();
      const body = Buffer.concat([
        Buffer.from(
          "--" +
            boundary +
            "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            JSON.stringify({ id, name, parents: [parent] }) +
            "\r\n--" +
            boundary +
            "\r\nContent-Type: application/octet-stream\r\n\r\n",
        ),
        bytes,
        Buffer.from("\r\n--" + boundary + "--\r\n"),
      ]);
      const response = await request(
        io,
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=" + fields,
        {
          method: "POST",
          headers: { "content-type": "multipart/related; boundary=" + boundary },
          body: new Uint8Array(body),
        },
        onDispatch,
      );
      const receipt = await json(response);
      const item = entry(receipt, write, parent);
      requireStorage(item && item.key === id && !item.native && !item.folder && item.name === name);
      return { item, revision: identity(receipt).version };
    },
  };
}
