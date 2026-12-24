import { bindingKey, maxFileBytes } from "./cloudDocumentAuthority";
import { readBoundedResponseBody } from "../extensions/boundedResponseBody";
import type { CloudDocumentAccess } from "./cloudDocumentTypes";

export interface GraphDocumentOptions {
  /** The host broker verifies the exact grant, issuer, tenant, account, resource and live generation on every use. */
  readonly access: (
    access: CloudDocumentAccess,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  readonly unauthorized?: (access: CloudDocumentAccess) => void;
  readonly fetch?: typeof globalThis.fetch;
}

export const graphBase = "https://graph.microsoft.com/v1.0";
export const consumerTenant = "9188040d-6c67-4c5b-b112-36a304b66dad";
const tenantId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const sharePointHost = /^[a-z0-9][a-z0-9-]{0,62}\.sharepoint\.com$/;
export function graphId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_!+=-]{1,1024}$/.test(value);
}
export function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function label(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1024 &&
    value.trim().length > 0 &&
    !value.includes("\0") &&
    !/[\r\n]/.test(value)
  );
}

function validBinding(access: CloudDocumentAccess, root: boolean) {
  const { source, permission, plan, generation } = access;
  if (
    source.route !== "microsoft" ||
    !label(source.account) ||
    !source.tenant ||
    !tenantId.test(source.tenant) ||
    !graphId(source.item) ||
    !label(access.connectionId) ||
    !Number.isSafeInteger(generation) ||
    generation < 0 ||
    (permission !== "read-only" && permission !== "read-write") ||
    (plan !== false && permission !== "read-only") ||
    (root && (source.kind !== "folder" || source.item !== "root"))
  )
    return false;
  const personal = source.tenant.toLowerCase() === consumerTenant;
  if (source.service === "outlook") {
    return (
      permission === "read-only" &&
      source.drive === undefined &&
      access.sharePointHost === undefined &&
      source.mailbox === (personal ? "Outlook.com" : "Exchange Online") &&
      (source.kind === "attachment" || source.kind === "reference"
        ? graphId(source.message)
        : (source.kind === "folder" || source.kind === "message") && source.message === undefined)
    );
  }
  return (
    source.service === "onedrive" &&
    source.message === undefined &&
    source.mailbox === undefined &&
    (source.kind === "folder" || source.kind === "document") &&
    (access.sharePointHost === undefined ||
      (!personal && sharePointHost.test(access.sharePointHost))) &&
    ((root && source.drive === undefined) || graphId(source.drive))
  );
}

export function httpsLocation(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 8192 ||
    !value.startsWith("https://") ||
    /[\\\s#]/.test(value)
  )
    return undefined;
  const url = new URL(value);
  if (url.username || url.password || url.port || url.protocol !== "https:") return undefined;
  return url;
}

function downloadLocation(access: CloudDocumentAccess, value: string | null) {
  const url = httpsLocation(value);
  if (!url || access.source.service !== "onedrive") return undefined;
  const personal = access.source.tenant?.toLowerCase() === consumerTenant;
  return (
    personal
      ? /^[a-z0-9][a-z0-9-]{0,62}\.files\.1drv\.com$/.test(url.hostname)
      : url.hostname === access.sharePointHost
  )
    ? url
    : undefined;
}

async function discard(response: Response) {
  await response.body?.cancel().catch(() => undefined);
}

async function jsonBody(response: Response): Promise<unknown> {
  const bytes = await readBoundedResponseBody(
    response,
    1024 * 1024,
    "Graph metadata exceeds limit.",
  );
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

interface Upload {
  readonly bytes: Uint8Array;
  readonly ifMatch?: string;
  readonly dispatch: () => void;
}

export function graphOperation(
  options: GraphDocumentOptions,
  access: CloudDocumentAccess,
  signal: AbortSignal,
  root = false,
  authorized: () => boolean = () => true,
) {
  const send = options.fetch ?? globalThis.fetch;
  const { source } = access;
  const valid = validBinding(access, root);
  const initial = bindingKey(access);
  const live = () => valid && !signal.aborted && authorized() && bindingKey(access) === initial;
  let prior: string | undefined;
  async function token() {
    if (!live()) return undefined;
    const bearer = await options.access(access, signal);
    // A changed credential starts a new operation. Never mix two authorizations in one transfer.
    if (
      !live() ||
      !bearer ||
      !/^[!-~]{1,16384}$/.test(bearer) ||
      (prior !== undefined && prior !== bearer)
    )
      return undefined;
    prior = bearer;
    return bearer;
  }
  async function active() {
    return Boolean(await token());
  }

  async function request(path: string, manual = false, upload?: Upload) {
    const bearer = await token();
    if (!bearer || !live()) return undefined;
    const headers = new Headers({ Authorization: "Bearer " + bearer });
    if (source.service === "outlook")
      headers.set("Prefer", 'IdType="ImmutableId", outlook.body-content-type="text"');
    if (upload) {
      headers.set("Content-Type", "application/octet-stream");
      if (upload.ifMatch) headers.set("If-Match", upload.ifMatch);
    }
    upload?.dispatch();
    const response = await send(graphBase + path, {
      headers,
      signal,
      credentials: "omit",
      redirect: manual ? "manual" : "error",
      ...(upload ? { method: "PUT", body: new Uint8Array(upload.bytes) } : { method: "GET" }),
    });
    if (!response.redirected && response.status === 401) options.unauthorized?.(access);
    if (response.redirected || !live() || response.status === 401) {
      await discard(response);
      return undefined;
    }
    return response;
  }

  async function json(path: string) {
    const response = await request(path);
    if (!response) return undefined;
    if (response.status !== 200) {
      await discard(response);
      return undefined;
    }
    const value = await jsonBody(response);
    return (await active()) ? value : undefined;
  }
  async function bytes(path: string) {
    const allowDownload = source.service === "onedrive";
    let response = await request(path, allowDownload);
    if (!response) return undefined;
    if (allowDownload && response.status === 302) {
      const location = response.headers.get("location");
      await discard(response);
      const url = downloadLocation(access, location);
      if (!url || !(await active()) || !live()) return undefined;
      // Graph's temporary URL carries its own authority. Never attach the Graph grant.
      response = await send(url, { method: "GET", credentials: "omit", redirect: "error", signal });
    }
    if (response.redirected || response.status !== 200) {
      await discard(response);
      return undefined;
    }
    const data = await readBoundedResponseBody(
      response,
      maxFileBytes,
      "Graph content exceeds limit.",
    );
    return data.length && (await active()) ? data : undefined;
  }

  async function put(path: string, upload: Omit<Upload, "dispatch">) {
    let dispatched = false;
    try {
      const response = await request(path, false, {
        ...upload,
        dispatch: () => {
          dispatched = true;
        },
      });
      if (response) {
        if (response.status === 412 || (response.status === 409 && !upload.ifMatch)) {
          await discard(response);
          return { outcome: "conflict" } as const;
        }
        if (response.status === (upload.ifMatch ? 200 : 201)) {
          const value = await jsonBody(response);
          if (await active()) return { outcome: "received", value } as const;
        } else await discard(response);
      }
    } catch {
      // The server may have accepted a PUT before the transport failed.
    }
    return { outcome: dispatched ? "unconfirmed" : "refused" } as const;
  }
  return { access, json, bytes, put, active };
}

export type GraphOperation = ReturnType<typeof graphOperation>;
