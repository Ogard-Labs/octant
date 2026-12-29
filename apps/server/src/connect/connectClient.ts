// Requests from this computer to the Octant Connect service its person named.
// Every answer is untrusted text until it reads as one of the shapes below.

import { CONNECT_LIBRARY_BODY_HEADER } from "@octant/contracts/connect-library-store";
import {
  CONNECT_PROOF_HEADER,
  type ConnectAbout,
  type ConnectHostRefusalKind,
  type ConnectTerms,
  CONNECT_ROUTES,
  decodeConnectAbout,
  decodeConnectTermsAnswer,
} from "@octant/contracts/octant-connect";
import { CONNECT_MAX_ANSWER_BYTES, readConnectAnswer, type ConnectReply } from "@octant/domain";
import { connectBodyDigest, type ConnectKey } from "./connectKey";

const TIMEOUT_MS = 10_000;

export type ConnectFetch = (url: string, init: RequestInit) => Promise<Response>;

const refused = (kind: ConnectHostRefusalKind) => ({ status: "refused", kind }) as const;

export class ConnectClient {
  readonly #fetch: ConnectFetch;
  readonly #now: () => number;

  constructor(options: { readonly fetch: ConnectFetch; readonly now: () => number }) {
    this.#fetch = options.fetch;
    this.#now = options.now;
  }

  /** What signing in there accepts; undefined where there are no terms, and at an older service. */
  async terms(address: string): Promise<ConnectTerms | undefined> {
    const path = CONNECT_ROUTES.terms;
    const reply = await this.ask({
      address,
      method: "GET",
      path,
      decode: decodeConnectTermsAnswer,
    });
    return reply.status === "ok" ? reply.value.terms : undefined;
  }

  /** What answers at an address the person typed. A service set up with another one could check no signature. */
  async about(address: string): Promise<ConnectReply<ConnectAbout>> {
    const reply = await this.ask({
      address,
      method: "GET",
      path: CONNECT_ROUTES.about,
      decode: decodeConnectAbout,
    });
    if (reply.status === "ok" && reply.value.address !== address) return refused("other-address");
    return reply;
  }

  async ask<A>(request: {
    readonly address: string;
    readonly method: "GET" | "POST" | "PUT" | "DELETE";
    readonly path: string;
    readonly body?: unknown;
    readonly key?: ConnectKey;
    readonly timeoutMs?: number;
    readonly mostBytes?: number;
    readonly decode: (value: unknown) => A;
  }): Promise<ConnectReply<A>> {
    const { address, method, path, key } = request;
    const body = request.body === undefined ? "" : JSON.stringify(request.body);
    const answer = await this.#exchange(`${address}${path}`, {
      method,
      timeoutMs: request.timeoutMs ?? TIMEOUT_MS,
      mostBytes: request.mostBytes ?? CONNECT_MAX_ANSWER_BYTES,
      headers: {
        accept: "application/json",
        ...(body === "" ? {} : { "content-type": "application/json" }),
        ...(key === undefined
          ? {}
          : { [CONNECT_PROOF_HEADER]: key.proof({ address, method, path, body }, this.#now()) }),
      },
      ...(body === "" ? {} : { body }),
    });
    if (answer === undefined) return refused("unreachable");
    const { bytes, status } = answer;
    return readConnectAnswer({ status, text: bytes.toString("utf8") }, request.decode);
  }

  /**
   * One request about the artifact library, whose files are not JSON. What is
   * sent is signed by its digest, which stands in a header of its own. Undefined
   * when nothing whole came back.
   */
  async askLibrary(request: {
    readonly address: string;
    readonly method: "GET" | "POST" | "PUT" | "DELETE";
    readonly path: string;
    readonly key: ConnectKey;
    readonly body?: Uint8Array<ArrayBuffer>;
    readonly mostBytes: number;
    readonly timeoutMs?: number;
  }): Promise<ConnectBytes | undefined> {
    const { address, body, key, method, mostBytes, path } = request;
    const digest = body === undefined ? undefined : connectBodyDigest(body);
    const signed = { address, method, path, body: digest === undefined ? "" : { digest } };
    return await this.#exchange(`${address}${path}`, {
      method,
      timeoutMs: request.timeoutMs ?? TIMEOUT_MS,
      mostBytes,
      headers: {
        [CONNECT_PROOF_HEADER]: key.proof(signed, this.#now()),
        ...(digest === undefined ? {} : { [CONNECT_LIBRARY_BODY_HEADER]: digest }),
      },
      ...(body === undefined ? {} : { body }),
    });
  }

  async #exchange(
    url: string,
    request: {
      readonly method: string;
      readonly headers: Readonly<Record<string, string>>;
      readonly body?: string | Uint8Array<ArrayBuffer>;
      readonly timeoutMs: number;
      readonly mostBytes: number;
    },
  ): Promise<ConnectBytes | undefined> {
    const { body, headers, method, mostBytes, timeoutMs } = request;
    try {
      const response = await this.#fetch(url, {
        method,
        // A signature is for one address; following it elsewhere would only leak who asked.
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        ...(body === undefined ? {} : { body }),
      });
      return { status: response.status, bytes: await boundedBytes(response, mostBytes) };
    } catch {
      return undefined;
    }
  }
}

export interface ConnectBytes {
  readonly status: number;
  readonly bytes: Buffer;
}

/** An answer no longer than `most` bytes; throws on a longer one without reading on. */
export async function boundedBytes(response: Response, most: number): Promise<Buffer> {
  if (response.body === null) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    const chunk = next.value as Uint8Array;
    total += chunk.byteLength;
    if (total > most) {
      await reader.cancel().catch(() => undefined);
      throw new Error("The answer is larger than any this service gives.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
