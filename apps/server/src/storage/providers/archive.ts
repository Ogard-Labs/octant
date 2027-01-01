import type { StorageOnlineSetup } from "@octant/contracts/storage-online";
import { signedHeadersFor } from "../../replica/s3ReplicaStore";
import { noteIssuedSecret } from "../../process/secretRedaction";
import { visitBoundedXml } from "../../preview/previewOfficeXml";
import {
  bounded,
  digest,
  endpointBase,
  json,
  requireStorage,
  segment,
  type IO,
  type Location,
} from "./transport";

type Setup = Extract<StorageOnlineSetup, { provider: "s3" }>;
const encode = (part: string) =>
  encodeURIComponent(segment(part)).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );

// No replica object names, credential lookups, retries or overwrite fallback.
// This endpoint is exclusively for reviewed versioned artifact deliveries.
export function archive(setup: Setup): Location {
  const base = endpointBase(setup.endpoint);
  const host = new URL(base).host;
  const { region, bucket, prefix, accessKey, secretKey } = setup;
  requireStorage(
    /^[a-z0-9-]{1,63}$/.test(region) &&
      /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) &&
      !bucket.includes("..") &&
      /^[A-Za-z0-9_-]{1,256}$/.test(accessKey),
  );
  noteIssuedSecret(secretKey);
  noteIssuedSecret(accessKey);
  const scope = base + bucket;
  const root =
    scope +
    "/" +
    prefix
      .split("/")
      .filter(Boolean)
      .map((part) => encode(part) + "/")
      .join("");
  const credentials = { accessKeyId: accessKey, secretAccessKey: secretKey };
  async function call(
    io: IO,
    key: string,
    query?: string,
    bytes?: Uint8Array,
    onDispatch?: () => void,
  ) {
    requireStorage(query ? key === scope : key.startsWith(root));
    const url = key + (query ? "?" + query + "=" : "");
    const method = bytes ? "PUT" : "GET";
    const headers = signedHeadersFor(
      credentials,
      region,
      method,
      { url, host, path: new URL(key).pathname, query: query ? [[query, ""]] : [] },
      bytes ?? new Uint8Array(),
      Date.now(),
      bytes ? { "if-none-match": "*" } : {},
    );
    return io.send(
      url,
      { method, headers, ...(bytes ? { body: new Uint8Array(bytes) } : {}) },
      true,
      onDispatch,
    );
  }
  return {
    label: "S3 · " + host + " · " + bucket,
    accountKey: root,
    archiveOnly: true,
    canCreate: true,
    async list() {
      return { items: [] };
    },
    async audience(io) {
      // Require readable policy and owner-only bucket ACL. Missing permission
      // evidence is not evidence of private access.
      const policy = await json(await call(io, scope, "policy"), 65536);
      requireStorage(
        Array.isArray(policy.Statement) && policy.Statement.every((s) => s?.Effect === "Deny"),
      );
      const acl = await bounded(await call(io, scope, "acl"), 65536);
      let owner: string | undefined;
      const grantees: string[] = [];
      visitBoundedXml(
        acl,
        "s:AccessControlPolicy",
        {
          close(name, text, parent) {
            if (name === "s:ID" && parent === "s:Owner") owner = text;
            if (name === "s:ID" && parent === "s:Grantee") grantees.push(text);
            requireStorage(name !== "s:URI" && name !== "s:EmailAddress");
          },
        },
        new Map([["http://s3.amazonaws.com/doc/2006-03-01/", "s"]]),
      );
      requireStorage(owner && grantees.length > 0 && grantees.every((id) => id === owner));
      return digest(JSON.stringify([root, owner, policy, digest(acl)]));
    },
    async read(io, item) {
      const response = await call(io, item.key);
      const revision = response.headers.get("etag");
      requireStorage(revision && revision === item.identity);
      return { revision, bytes: await bounded(response), canEdit: false, canRetain: false };
    },
    async create(io, folder, name, bytes, onDispatch) {
      requireStorage(!folder);
      const key = root + encode(name);
      const response = await call(io, key, undefined, bytes, onDispatch);
      await response.body?.cancel();
      const revision = response.headers.get("etag");
      requireStorage(response.status === 200 && revision);
      return { revision, item: { key, name, folder: false, identity: revision, canEdit: false } };
    },
  };
}
