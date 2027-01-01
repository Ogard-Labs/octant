import type { StorageOnlineSetup } from "@octant/contracts/storage-online";
import { visitBoundedXml } from "../../preview/previewOfficeXml";
import { noteIssuedSecret } from "../../process/secretRedaction";
import {
  allowsLocalCopy,
  bounded,
  digest,
  endpointBase,
  listedSegment,
  requireNoTraversal,
  requireStorage,
  segment,
  type IO,
  type Item,
  type Location,
} from "./transport";

type Setup = Extract<StorageOnlineSetup, { provider: "webdav" }>;
interface Resource {
  href?: string;
  id?: string;
  etag?: string;
  folder?: boolean;
  valid?: boolean;
}
const namespaces = new Map([
  ["DAV:", "d"],
  ["http://owncloud.org/ns", "oc"],
]);
const request =
  '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><d:resourcetype/><d:getetag/><d:resource-id/><oc:fileid/></d:prop></d:propfind>';
const strong = (text: string | undefined): text is string =>
  !!text && /^"[!#-~]{1,256}"$/.test(text);

function responses(bytes: Uint8Array) {
  const entries: Resource[] = [];
  let current: Resource | undefined;
  let properties: Resource | undefined;
  visitBoundedXml(
    bytes,
    "d:multistatus",
    {
      open(name, _attrs, parent, depth) {
        if (name === "d:response") {
          requireStorage(depth === 1 && !current);
          current = {};
        }
        if (!current) return;
        if (name === "d:propstat") {
          requireStorage(depth === 2 && !properties);
          properties = {};
        }
        if (!properties) return;
        if (name === "d:resourcetype" && parent === "d:prop") properties.folder = false;
        if (name === "d:collection" && parent === "d:resourcetype") properties.folder = true;
      },
      close(name, value, parent) {
        if (!current) return;
        const text = value.trim();
        if (name === "d:href" && parent === "d:response") {
          requireStorage(!current.href);
          current.href = text;
        }
        if (properties) {
          if (name === "d:status" && parent === "d:propstat")
            properties.valid = /^HTTP\/\d(?:\.\d)? 200(?: |$)/.test(text);
          if (name === "d:getetag" && parent === "d:prop" && strong(text)) properties.etag = text;
          if (
            name === "d:href" &&
            parent === "d:resource-id" &&
            /^urn:uuid:[\da-f-]{36}$/i.test(text)
          )
            properties.id = text;
          if (
            name === "oc:fileid" &&
            parent === "d:prop" &&
            /^\d{1,32}$/.test(text) &&
            !properties.id
          )
            properties.id = text;
          if (name === "d:propstat") {
            if (properties.valid) Object.assign(current, properties);
            properties = undefined;
          }
        }
        if (name === "d:response") {
          requireStorage(entries.length < 1601);
          entries.push(current);
          current = undefined;
        }
      },
    },
    namespaces,
  );
  return entries;
}

export async function webdav(
  io: IO,
  setup: Setup | (Setup & { readonly rootIdentity: string }),
  persist?: (value: Setup & { readonly rootIdentity: string }) => Promise<void>,
): Promise<Location> {
  const base = endpointBase(setup.endpoint);
  const origin = new URL(base).origin;
  requireStorage(!/[:\r\n]/.test(setup.username));
  noteIssuedSecret(setup.password);
  const authorization =
    "Basic " + Buffer.from(setup.username + ":" + setup.password).toString("base64");
  noteIssuedSecret(authorization);
  async function inspect(io: IO, key: string, children = false) {
    requireStorage(key.startsWith(base));
    const response = await io.send(
      key,
      {
        method: "PROPFIND",
        headers: { authorization, depth: children ? "1" : "0", "content-type": "application/xml" },
        body: request,
      },
      true,
    );
    requireStorage(response.status === 207);
    const results = responses(await bounded(response));
    const found = new Map<string, Resource>();
    for (const resource of results) {
      requireStorage(resource.href && !/[\\?#]/.test(resource.href));
      // URL resolution would remove dot segments before we can check them.
      requireNoTraversal(resource.href);
      const url = new URL(resource.href, base);
      requireStorage(url.origin === origin && !url.username && !url.password);
      // Compare canonical segments. Servers may use lowercase escapes or
      // escape a character that encodeURIComponent leaves literal.
      const path = url.pathname.replace(/\/$/, "");
      const start = path.lastIndexOf("/") + 1;
      const parent =
        origin +
        path
          .slice(0, start)
          .split("/")
          .map((part) => encodeURIComponent(decodeURIComponent(part)))
          .join("/");
      const leaf = path.slice(start);
      let name: string;
      try {
        name = decodeURIComponent(leaf);
      } catch {
        // Some servers list non-UTF-8 names. Only skip a direct child.
        requireStorage(children && parent === key && !/%2f|%5c/i.test(leaf));
        continue;
      }
      const candidate = parent + encodeURIComponent(name);
      if (candidate !== key.replace(/\/$/, "")) {
        requireStorage(children && parent === key);
        if (!listedSegment(name)) continue;
      }
      requireStorage(!found.has(candidate));
      found.set(candidate, resource);
    }
    const self = found.get(key.replace(/\/$/, ""));
    requireStorage(self && self.folder === key.endsWith("/"));
    found.delete(key.replace(/\/$/, ""));
    return { self, found };
  }
  const root = (await inspect(io, base)).self;
  if ("rootIdentity" in setup) requireStorage(setup.rootIdentity === root.id, "reconnect");
  else if (setup.remember) {
    requireStorage(root.id && persist && io.live());
    await persist({ ...setup, rootIdentity: root.id });
  }
  const writable = !!(setup.write && root.id);
  function child(key: string, resource: Resource, parent?: string): Item {
    const name = segment(decodeURIComponent(key.split("/").at(-1) ?? ""));
    const folder = resource.folder;
    requireStorage(folder !== undefined);
    return {
      key: key + (folder ? "/" : ""),
      folder,
      name,
      canEdit: !!(writable && parent && !folder && resource.id && resource.etag),
      parent,
      ...(resource.id ? { identity: resource.id } : {}),
    };
  }
  async function verify(io: IO, item: Item) {
    if (item.parent) {
      const parent = item.key.slice(0, item.key.lastIndexOf("/") + 1);
      requireStorage((await inspect(io, parent)).self.id === item.parent, "conflict");
    }
    const { self } = await inspect(io, item.key);
    requireStorage(self.id === item.identity, "conflict");
    return self;
  }
  async function put(
    io: IO,
    key: string,
    bytes: Uint8Array,
    revision?: string,
    onDispatch?: () => void,
  ) {
    requireStorage(writable && key.startsWith(base) && (!revision || strong(revision)));
    const response = await io.send(
      key,
      {
        method: "PUT",
        headers: {
          authorization,
          "content-type": "application/octet-stream",
          ...(revision ? { "if-match": revision } : { "if-none-match": "*" }),
        },
        body: new Uint8Array(bytes),
      },
      true,
      onDispatch,
    );
    await response.body?.cancel();
    requireStorage(revision ? [200, 204].includes(response.status) : response.status === 201);
    const etag = response.headers.get("etag") ?? undefined;
    requireStorage(strong(etag));
    return etag;
  }
  return {
    accountKey: "webdav/" + origin,
    label: "WebDAV · " + setup.username + " · " + new URL(base).hostname,
    canCreate: writable,
    async list(io, folder) {
      const { self, found } = await inspect(io, folder?.key ?? base, true);
      requireStorage(self.id === (folder ? folder.identity : root.id), "conflict");
      return {
        items: [...found]
          .filter(([, resource]) => resource.folder !== undefined)
          .map(([key, resource]) => child(key, resource, self.id)),
      };
    },
    async read(io, item) {
      const before = await verify(io, item);
      const response = await io.send(
        item.key,
        { headers: { authorization, ...(before.etag ? { "if-match": before.etag } : {}) } },
        true,
      );
      const bytes = await bounded(response);
      const after = await verify(io, item);
      requireStorage(
        before.etag === after.etag &&
          (!before.etag || response.headers.get("etag") === before.etag),
        "conflict",
      );
      return {
        bytes,
        revision: after.etag ?? digest(bytes),
        canEdit: item.canEdit && !!after.etag,
        canRetain: !!item.identity && !!after.etag && allowsLocalCopy(response),
      };
    },
    async replace(io, item, revision, bytes, onDispatch) {
      requireStorage(item.identity && (await verify(io, item)).etag === revision, "conflict");
      return put(io, item.key, bytes, revision, onDispatch);
    },
    async create(io, folder, name, bytes, onDispatch) {
      const parent = folder?.key ?? base;
      const { self } = await inspect(io, parent);
      requireStorage(self.id && self.id === (folder ? folder.identity : root.id), "conflict");
      const key = parent + encodeURIComponent(name);
      const revision = await put(io, key, bytes, undefined, onDispatch);
      const result = await inspect(io, key).catch(() => undefined);
      requireStorage(result, "unconfirmed");
      requireStorage(result.self.id && result.self.etag === revision);
      return { item: child(key, result.self, self.id), revision };
    },
  };
}
