import { readBoundedResponseBody } from "../extensions/boundedResponseBody";
import { maxFileBytes, supportedDocumentSource } from "./cloudDocumentAuthority";
import type { CloudDocumentAccess } from "./cloudDocumentTypes";

export interface GoogleDocumentOptions {
  /** Broker verifies the precise direct grant, generation, account and live host selection. */
  readonly access: (
    access: CloudDocumentAccess,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  readonly selection?: (access: CloudDocumentAccess) => ReadonlyArray<string> | undefined;
  readonly unauthorized?: (access: CloudDocumentAccess) => void;
  readonly fetch?: typeof globalThis.fetch;
}

export type GoogleWriteCheck = () => Promise<"current" | "refused" | "conflict">;

export type JsonObject = Readonly<Record<string, unknown>>;
export function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

export function records(value: unknown): ReadonlyArray<JsonObject> | undefined {
  return Array.isArray(value) && value.every((item) => object(item) !== undefined)
    ? value
    : undefined;
}

export const googleFiles = "https://www.googleapis.com/drive/v3/files";
export const googleDocs = "https://docs.googleapis.com/v1/documents";
export const googleSlides = "https://slides.googleapis.com/v1/presentations";
export const googleSheets = "https://sheets.googleapis.com/v4/spreadsheets";
const about = "https://www.googleapis.com/drive/v3/about";

export function googleId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9_-]{1,256}$/.test(value) &&
    !["root", "new", "selected"].includes(value)
  );
}

export function direct(access: CloudDocumentAccess) {
  const { source } = access;
  return (
    (source.route === "personal" || source.route === "experiment") &&
    supportedDocumentSource(source) &&
    access.sharePointHost === undefined &&
    !!access.connectionId &&
    Number.isSafeInteger(access.generation) &&
    access.generation >= 0 &&
    (access.permission === "read-only" || (!access.plan && access.permission === "read-write"))
  );
}

/** Last check at the bearer boundary. Only the fixed operation set can receive it. */
function approved(url: URL, write: boolean) {
  if (url.username || url.password || url.hash) return false;
  const endpoint = url.origin + url.pathname;
  if (endpoint === googleFiles) return true;
  if (endpoint === googleSheets) return write;
  for (const root of [googleFiles, googleDocs, googleSlides, googleSheets]) {
    if (!endpoint.startsWith(root + "/")) continue;
    const path = endpoint.slice(root.length + 1);
    if (!write) return googleId(path) || (root === googleFiles && path === "root");
    if (root === googleSheets) return false;
    const suffix = root === googleFiles ? "/copy" : ":batchUpdate";
    return path.endsWith(suffix) && googleId(path.slice(0, -suffix.length));
  }
  return false;
}

/** One operation only. No caller URL, redirect, token cache across actions or retry. */
export function googleApi(
  options: GoogleDocumentOptions,
  signal: AbortSignal,
  authorized: () => boolean = () => true,
) {
  const verified = new Map<CloudDocumentAccess, string>();
  let outcome: "refused" | "conflict" | "unconfirmed" = "refused";
  const live = () => !signal.aborted && authorized();
  async function send(
    access: CloudDocumentAccess,
    token: string,
    url: URL,
    body?: JsonObject,
  ): Promise<JsonObject | undefined> {
    if (!live()) return undefined;
    const initial = outcome === "refused";
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (payload !== undefined) {
      if (Buffer.byteLength(payload) > maxFileBytes) return undefined;
      outcome = "unconfirmed";
    }
    const response = await (options.fetch ?? globalThis.fetch)(url.href, {
      method: payload === undefined ? "GET" : "POST",
      headers: {
        authorization: "Bearer " + token,
        accept: "application/json",
        ...(payload === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(payload === undefined ? {} : { body: payload }),
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal,
    });
    if (response.redirected || !live()) {
      await response.body?.cancel();
      return undefined;
    }
    if (response.status === 401) options.unauthorized?.(access);
    if (!response.ok) {
      if (initial && body && response.status === 412) outcome = "conflict";
      if (initial && body && [401, 403, 404].includes(response.status)) outcome = "refused";
      if (initial && body?.writeControl && response.status === 400) {
        // Google reports a failed requiredRevisionId as 400. Never surface provider diagnostics.
        const bytes = await readBoundedResponseBody(
          response,
          16384,
          "Invalid Google error response",
        );
        const error = object(object(JSON.parse(new TextDecoder().decode(bytes)))?.error);
        if (
          typeof error?.message === "string" &&
          /revision.{0,120}(?:mismatch|does not match|not (?:the )?(?:latest|current)|stale|expired)/i.test(
            error.message,
          )
        )
          outcome = "conflict";
      } else await response.body?.cancel();
      return undefined;
    }
    const bytes = await readBoundedResponseBody(
      response,
      maxFileBytes,
      "Google document response too large",
    );
    return live()
      ? object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)))
      : undefined;
  }

  async function request(
    access: CloudDocumentAccess,
    url: URL,
    body?: JsonObject,
    check?: GoogleWriteCheck,
  ) {
    if (
      !direct(access) ||
      !live() ||
      !approved(url, body !== undefined) ||
      (body && (access.permission !== "read-write" || access.plan))
    )
      return undefined;
    const token = await options.access(access, signal);
    if (!token || !/^[!-~]{1,16384}$/.test(token) || !live()) return undefined;
    const prior = verified.get(access);
    if (prior !== undefined && token !== prior) return undefined;
    if (prior === undefined) {
      const account = await send(access, token, new URL(about + "?fields=user(permissionId)"));
      const identity = object(account?.user)?.permissionId;
      if (!live() || typeof identity !== "string") return undefined;
      if (identity !== access.source.account) {
        options.unauthorized?.(access);
        return undefined;
      }
      verified.set(access, token);
      if ((await options.access(access, signal)) !== token) return undefined;
    }
    // Check the copy source after the last destination credential wait. Once a
    // new file may exist, a failed check must leave the operation unconfirmed.
    if (check) {
      const status = await check();
      if (status !== "current") {
        if (outcome === "refused") outcome = status;
        return undefined;
      }
    }
    return send(access, token, url, body);
  }
  return {
    get: (access: CloudDocumentAccess, url: URL) => request(access, url),
    post: (access: CloudDocumentAccess, url: URL, body: JsonObject, check?: GoogleWriteCheck) =>
      request(access, url, body, check),
    failure: () => ({ outcome }),
    live,
  };
}

export type GoogleApi = ReturnType<typeof googleApi>;
