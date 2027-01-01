import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { isPublicNetworkAddress } from "@octant/domain/network-address-policy";
import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import { readBoundedResponseBody } from "../../extensions/boundedResponseBody";
import { object } from "../../documents/googleDocumentApi";

export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export class StorageOnlineFailure extends Error {
  constructor(
    readonly reason:
      | "refused"
      | "conflict"
      | "unconfirmed"
      | "unavailable"
      | "reconnect" = "refused",
    readonly rejectedWrite = false,
  ) {
    super("Storage operation " + reason + ".");
  }
}

function httpFailure(status: number, method?: string) {
  const rejected =
    (method === "PUT" || method === "POST") &&
    ((status >= 400 && status < 500 && status !== 408 && status !== 499) || status === 507);
  return new StorageOnlineFailure(
    status === 409 || status === 412
      ? "conflict"
      : status === 401
        ? "reconnect"
        : rejected && ![423, 429, 507].includes(status)
          ? "refused"
          : "unavailable",
    rejected,
  );
}

export function requireStorage(
  test: unknown,
  reason?: StorageOnlineFailure["reason"],
): asserts test {
  if (!test) throw new StorageOnlineFailure(reason);
}

export function requireNoTraversal(value: string): void {
  const path = value.replace(/%2e/gi, ".").replace(/%2f|%5c|\\/gi, "/");
  requireStorage(!/(^|\/)\.{1,2}(\/|$)/.test(path));
}

// Omit unsupported leaves only after checking that they are direct children.
export function listedSegment(value: unknown): string | undefined {
  requireStorage(typeof value === "string" && value.length > 0 && !value.includes("/"));
  requireNoTraversal(value);
  if (
    value.length > 255 ||
    value.trim() !== value ||
    /[\\\p{Cc}]/u.test(value) ||
    /%[a-f0-9]{2}/i.test(value)
  )
    return;
  return value;
}

export function segment(value: unknown): string {
  const name = listedSegment(value);
  requireStorage(name);
  return name;
}

export function encodedPath(value: string): string {
  return value
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(segment(part)))
    .join("/");
}
export function endpointBase(input: string) {
  requireStorage(/^https:\/\/[^\\?#\s]+$/.test(input));
  const url = new URL(input);
  requireStorage(
    !url.username &&
      !url.password &&
      !url.port &&
      isIP(url.hostname) === 0 &&
      !url.hostname.includes(":"),
  );
  const path = input.slice("https://".length).split("/").slice(1).filter(Boolean);
  return (
    url.origin +
    "/" +
    path.map((p) => encodeURIComponent(segment(decodeURIComponent(p))) + "/").join("")
  );
}

export function digest(bytes: string | Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

// User-configured roots use a fresh HTTPS connection to the checked address.
// No redirects, cookies, ambient credentials, connection reuse or second DNS lookup.
async function publicHttps(
  input: string,
  init: RequestInit,
  live: () => boolean,
  onDispatch?: () => void,
) {
  const url = new URL(input);
  const addresses = await lookup(url.hostname, { all: true });
  const first = addresses[0];
  requireStorage(
    live() &&
      url.protocol === "https:" &&
      first &&
      addresses.every((a) => isPublicNetworkAddress(a.address)),
  );
  init.signal?.throwIfAborted();
  const headers = new Headers(init.headers);
  headers.set("host", url.host);
  headers.set("accept-encoding", "identity");
  return new Promise<Response>((resolve, reject) => {
    onDispatch?.();
    const req = request(
      {
        hostname: first.address,
        servername: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: init.method ?? "GET",
        headers: Object.fromEntries(headers),
        agent: false,
        ...(init.signal ? { signal: init.signal } : {}),
      },
      (incoming) => {
        const status = incoming.statusCode ?? 502;
        if (status < 200 || status >= 300) {
          incoming.destroy();
          reject(httpFailure(status, init.method));
          return;
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers))
          if (typeof value === "string") headers.set(name, value);
        if (status === 204 || status === 205 || init.method === "HEAD") {
          incoming.resume();
          resolve(new Response(null, { status, headers }));
          return;
        }
        const stream = Readable.toWeb(incoming);
        if (!(stream instanceof ReadableStream)) {
          incoming.destroy();
          reject(new StorageOnlineFailure("unavailable"));
          return;
        }
        resolve(new Response(stream, { status, headers }));
      },
    );
    req.on("error", reject);
    req.end(init.body ?? undefined);
  });
}

export interface IO {
  readonly signal: AbortSignal;
  readonly live: () => boolean;
  readonly send: (
    url: string,
    init?: RequestInit,
    configured?: boolean,
    onDispatch?: () => void,
  ) => Promise<Response>;
  readonly transport: (
    url: string,
    init: RequestInit,
    onDispatch?: () => void,
  ) => Promise<Response>;
}
export function operation(
  signal: AbortSignal,
  authorized: () => boolean,
  transport?: Transport,
): IO {
  const live = () => !signal.aborted && authorized();
  async function fetchBound(
    url: string,
    init: RequestInit = {},
    configured = false,
    onDispatch?: () => void,
  ) {
    requireStorage(live());
    const options: RequestInit = {
      ...init,
      signal,
      credentials: "omit",
      cache: "no-store",
      redirect: init.redirect ?? "error",
    };
    // Configured roots still have a DNS check before their request can be sent.
    const send = transport ?? (configured ? undefined : globalThis.fetch);
    if (send) onDispatch?.();
    const response = send
      ? await send(url, options)
      : await publicHttps(url, options, live, onDispatch);
    if (!live() || response.redirected) {
      await response.body?.cancel().catch(() => undefined);
      throw new StorageOnlineFailure();
    }
    return response;
  }
  return {
    live,
    signal,
    transport: (url, init, onDispatch) => fetchBound(url, init, false, onDispatch),
    async send(url, init, configured, onDispatch) {
      const response = await fetchBound(url, init, configured, onDispatch);
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw httpFailure(response.status, init?.method);
      }
      return response;
    },
  };
}

export function bounded(response: Response, maximum = CLOUD_DOCUMENT_MAX_BYTES) {
  return readBoundedResponseBody(response, maximum, "Storage response exceeded the size limit.");
}

export async function json(response: Response, max = 1024 * 1024) {
  return parseRecord(
    new TextDecoder("utf-8", { fatal: true }).decode(await bounded(response, max)),
  );
}
export function parseRecord(text: string) {
  const value = object(JSON.parse(text));
  requireStorage(value);
  return value;
}
export interface Item {
  readonly key: string;
  readonly name: string;
  readonly folder: boolean;
  readonly canEdit: boolean;
  readonly identity?: string | undefined;
  readonly parent?: string | undefined;
  readonly native?: "docs" | "slides" | "sheets";
  readonly anchor?: string;
}

export function allowsLocalCopy(response: Response) {
  return !/\bno-store\b/i.test(response.headers.get("cache-control") ?? "");
}
export interface Contents {
  readonly canRetain: boolean;
  readonly bytes: Uint8Array;
  readonly revision: string;
  readonly canEdit: boolean;
}

export interface Location {
  readonly accountKey: string;
  readonly archiveOnly?: boolean;
  readonly label: string;
  readonly canCreate: boolean;
  readonly list: (
    io: IO,
    folder?: Item,
    cursor?: string,
  ) => Promise<{ readonly items: readonly Item[]; readonly next?: string }>;
  readonly read: (io: IO, item: Item) => Promise<Contents>;
  readonly replace?: (
    io: IO,
    item: Item,
    revision: string,
    bytes: Uint8Array,
    onDispatch?: () => void,
  ) => Promise<string>;
  readonly create?: (
    io: IO,
    folder: Item | undefined,
    name: string,
    bytes: Uint8Array,
    onDispatch?: () => void,
  ) => Promise<{ item: Item; revision: string }>;
  readonly audience?: (io: IO, folder?: Item) => Promise<string | undefined>;
  readonly close?: () => void;
}
