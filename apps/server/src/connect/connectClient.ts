// Requests from this computer to the Octant Connect service its person named.
// Every answer is untrusted text until it reads as one of the shapes below.

import {
  CONNECT_PROOF_HEADER,
  CONNECT_ROUTES,
  decodeConnectAbout,
  type ConnectAbout,
  type ConnectHostRefusalKind,
} from "@octant/contracts/octant-connect";
import { CONNECT_MAX_ANSWER_BYTES, readConnectAnswer, type ConnectReply } from "@octant/domain";
import type { ConnectKey } from "./connectKey";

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
    readonly decode: (value: unknown) => A;
  }): Promise<ConnectReply<A>> {
    const { address, method, path, key } = request;
    const body = request.body === undefined ? "" : JSON.stringify(request.body);
    let status: number;
    let text: string;
    try {
      const response = await this.#fetch(`${address}${path}`, {
        method,
        // A signature is for one address; following it elsewhere would only leak who asked.
        redirect: "error",
        signal: AbortSignal.timeout(request.timeoutMs ?? TIMEOUT_MS),
        headers: {
          accept: "application/json",
          ...(body === "" ? {} : { "content-type": "application/json" }),
          ...(key === undefined
            ? {}
            : { [CONNECT_PROOF_HEADER]: key.proof({ address, method, path, body }, this.#now()) }),
        },
        ...(body === "" ? {} : { body }),
      });
      status = response.status;
      text = await boundedText(response);
    } catch {
      return refused("unreachable");
    }
    return readConnectAnswer({ status, text }, request.decode);
  }
}

/** The text of an answer no longer than `maxBytes`; throws on a longer one without reading on. */
export async function boundedText(
  response: Response,
  maxBytes = CONNECT_MAX_ANSWER_BYTES,
): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    const chunk = next.value as Uint8Array;
    total += chunk.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error("The answer is larger than any this service gives.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
