import {
  authorizeSandboxHostRequest,
  registerSandboxCleanup,
  sandboxToolPolicy,
  sandboxLocalServicePermitted,
} from "../process/sandboxRuntimePolicy";
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { isPublicNetworkAddress } from "@octant/domain/network-address-policy";
import type { NativeHarnessWebFetchResult } from "./nativeHarnessTools";

const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 30_000;

/** One hop of a public fetch: no automatic redirects, the caller follows them. */
export type PublicFetchTransport = (
  url: URL,
  init: {
    readonly signal: AbortSignal;
    readonly headers: Readonly<Record<string, string>>;
    readonly redirect: "manual";
    /** A body makes the request a `POST`; without one it is a `GET`. */
    readonly body?: Uint8Array;
  },
) => Promise<Response>;

export interface FetchPublicUrlOptions {
  readonly url: string;
  readonly maxBytes: number;
  readonly signal?: AbortSignal;
  /** Defaults to the pinned transport; a test may hand in a fake. */
  readonly fetch?: PublicFetchTransport;
  readonly resolveAddress?: (hostname: string) => Promise<string>;
  readonly timeoutMs?: number;
}

export class PublicFetchRefused extends Error {
  override readonly name = "PublicFetchRefused";
  constructor(readonly reason: string) {
    super(reason);
  }
}

/**
 * Fetch a URL the model chose, without letting it reach the host's own
 * network. Every hop — the first request and each redirect — is resolved and
 * checked before it is followed, so a public name that answers with a private
 * address, or redirects into one, is refused rather than fetched.
 */
export async function fetchPublicUrl(
  options: FetchPublicUrlOptions,
): Promise<NativeHarnessWebFetchResult> {
  const doFetch = options.fetch ?? createPinnedFetch();
  const resolveAddress = options.resolveAddress ?? defaultResolve;
  let current = new URL(options.url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (current.protocol !== "http:" && current.protocol !== "https:") {
      throw new PublicFetchRefused("scheme-not-allowed");
    }
    if (current.username.length > 0 || current.password.length > 0) {
      throw new PublicFetchRefused("credentials-in-url");
    }
    authorizeSandboxHostRequest(current);
    const address = await resolveAddress(current.hostname);
    if (isPrivateAddress(address) && !sandboxLocalServicePermitted(current))
      throw new PublicFetchRefused("private-destination");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await doFetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: { accept: "text/html, text/plain, application/json, */*;q=0.5" },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (location === null) throw new PublicFetchRefused("redirect-without-location");
        current = new URL(location, current);
        continue;
      }
      const contentType = response.headers.get("content-type") ?? undefined;
      const { text, truncated } = await readBounded(response, options.maxBytes);
      return {
        status: response.status,
        ...(contentType === undefined ? {} : { contentType }),
        text: contentType?.includes("text/html") === true ? htmlToText(text) : text,
        truncated,
        finalUrl: current.toString(),
      };
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  }
  throw new PublicFetchRefused("too-many-redirects");
}

/**
 * A transport that connects only to addresses that passed the private-network
 * check, at connect time. Bun's `fetch` resolves the name itself, so a name
 * could pass the check and then resolve to a private address a moment later;
 * `node:http` takes a `lookup`, so every address the name resolves to is
 * checked right where the socket opens, and the hostname still reaches the
 * server as `Host` and TLS server name.
 */
export function createPinnedFetch(
  dependencies: {
    readonly resolveAll?: (hostname: string) => Promise<ReadonlyArray<string>>;
    readonly isPrivate?: (address: string) => boolean;
  } = {},
): PublicFetchTransport {
  const resolveAll = dependencies.resolveAll ?? defaultResolveAll;
  const isPrivate = dependencies.isPrivate ?? isPrivateAddress;
  return (url, init) =>
    new Promise<Response>((resolve, reject) => {
      authorizeSandboxHostRequest(url);
      const selection = sandboxToolPolicy();
      const localService = sandboxLocalServicePermitted(url);
      const secure = url.protocol === "https:";
      const lookup = (
        hostname: string,
        _options: unknown,
        callback: (
          error: Error | null,
          addresses?: ReadonlyArray<{ readonly address: string; readonly family: number }>,
        ) => void,
      ) => {
        resolveAll(hostname).then(
          (addresses) => {
            try {
              authorizeSandboxHostRequest(url);
            } catch (error) {
              callback(error instanceof Error ? error : new Error("Expired network authority"));
              return;
            }
            if (addresses.length === 0) {
              callback(new PublicFetchRefused("unresolvable"));
              return;
            }
            if (!localService && addresses.some((address) => isPrivate(address))) {
              callback(new PublicFetchRefused("private-destination"));
              return;
            }
            callback(
              null,
              addresses.map((address) => ({ address, family: isIP(address) })),
            );
          },
          (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))),
        );
      };
      const request = (secure ? httpsRequest : httpRequest)(
        {
          host: localService && url.hostname === "[::1]" ? "::1" : url.hostname,
          port: url.port.length > 0 ? Number(url.port) : secure ? 443 : 80,
          path: `${url.pathname}${url.search}`,
          method: init.body === undefined ? "GET" : "POST",
          headers: {
            ...init.headers,
            host: url.host,
            ...(init.body === undefined ? {} : { "content-length": String(init.body.byteLength) }),
          },
          signal: init.signal,
          lookup: lookup as never,
          ...(secure ? { servername: url.hostname } : {}),
        },
        (incoming) => {
          const status = incoming.statusCode;
          if (status === undefined || status < 200 || status > 599) {
            incoming.resume();
            reject(new PublicFetchRefused("invalid-status"));
            return;
          }
          const headers = new Headers();
          for (const [name, value] of Object.entries(incoming.headers)) {
            if (typeof value === "string") headers.set(name, value);
            else if (Array.isArray(value)) headers.set(name, value.join(", "));
          }
          const nullBodyStatus = status === 204 || status === 205 || status === 304;
          if (nullBodyStatus) incoming.resume();
          resolve(
            new Response(
              nullBodyStatus
                ? null
                : (Readable.toWeb(incoming) as unknown as ReadableStream<Uint8Array>),
              {
                status,
                headers,
              },
            ),
          );
        },
      );
      request.on("error", reject);
      if (selection !== undefined) {
        try {
          const remove = registerSandboxCleanup(selection, async () => {
            if (request.closed) return;
            await new Promise<void>((closed) => {
              request.once("close", closed);
              request.destroy(new PublicFetchRefused("sandbox-request-expired"));
            });
          });
          request.once("close", remove);
        } catch (error) {
          request.destroy();
          reject(error);
          return;
        }
      }
      request.end(init.body);
    });
}

export async function defaultResolveAll(hostname: string): Promise<ReadonlyArray<string>> {
  const bare = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname;
  if (isIP(bare) !== 0) return [bare];
  const results = await lookup(hostname, { all: true });
  return results.map((result) => result.address);
}

async function defaultResolve(hostname: string): Promise<string> {
  if (isIP(hostname) !== 0) return hostname;
  const bare = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname;
  if (isIP(bare) !== 0) return bare;
  const result = await lookup(hostname);
  return result.address;
}

async function readBounded(
  response: Response,
  maxBytes: number,
): Promise<{ readonly text: string; readonly truncated: boolean }> {
  if (response.body === null) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    if (total + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated };
}

/** A readable reduction of markup; scripts and styles are dropped entirely. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Whether the host must not fetch from this address on a model's behalf. The
 * classes live in the domain's public-address rule, which a Canvas page's
 * proxy shares; text that is not an address is private.
 */
export function isPrivateAddress(address: string): boolean {
  return !isPublicNetworkAddress(address);
}
