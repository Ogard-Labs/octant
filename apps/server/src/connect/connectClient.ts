// Requests from this computer to the Octant Connect service its person named.
// Every answer is untrusted text until it reads as one of the shapes below.

import {
  CONNECT_PROOF_HEADER,
  CONNECT_ROUTES,
  decodeConnectAbout,
  decodeConnectRefusal,
  type ConnectAbout,
  type ConnectHostRefusalKind,
} from "@octant/contracts/octant-connect";
import type { ConnectKey } from "./connectKey";

const TIMEOUT_MS = 10_000;
/** Larger than any answer: a full account list, or a profile with its picture. */
const MAX_ANSWER_BYTES = 512 * 1024;

export type ConnectReply<A> =
  | { readonly status: "ok"; readonly value: A }
  | { readonly status: "refused"; readonly kind: ConnectHostRefusalKind };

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
        signal: AbortSignal.timeout(TIMEOUT_MS),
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
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      // The proxy in front answers for a service that is down, in its own words.
      return refused(status >= 500 ? "unavailable" : "not-connect");
    }
    try {
      return refused(decodeConnectRefusal(value).kind);
    } catch {
      // Not a refusal, so it has to be the answer asked for.
    }
    try {
      return { status: "ok", value: request.decode(value) };
    } catch {
      return refused("not-connect");
    }
  }
}

async function boundedText(response: Response): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    const chunk = next.value as Uint8Array;
    total += chunk.byteLength;
    if (total > MAX_ANSWER_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error("The answer is larger than any this service gives.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
