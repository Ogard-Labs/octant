// Asks Octant Connect in the name of this computer, for what it keeps there.
// Every answer is untrusted until it reads as what was asked for.

import {
  decodeConnectRefusal,
  type ConnectHostRefusalKind,
} from "@octant/contracts/octant-connect";
import {
  CONNECT_CIRCLE_ROUTES,
  decodeConnectCircleState,
  type ConnectCircleEntry,
} from "@octant/contracts/octant-connect-circle";
import type { ConnectReply } from "@octant/domain";
import type { ConnectBytes } from "./connectClient";

export interface ConnectRequest {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly body?: Uint8Array<ArrayBuffer>;
}

/** Sends one signed request, or says why this computer cannot. */
export type ConnectAsk = (
  request: ConnectRequest & { readonly mostBytes: number; readonly timeoutMs?: number },
) => Promise<ConnectBytes | ConnectHostRefusalKind>;

const MOST_BYTES = 4 * 1024 * 1024;
/** The slowest network that a file is still sent and read over, as the service has it. */
const BYTES_PER_MS = 32;
const LEAST_MS = 20_000;
/** A timer takes whole milliseconds only. */
const longEnoughFor = (bytes: number): number => LEAST_MS + Math.ceil(bytes / BYTES_PER_MS);
/** Told to wait, it does so this often and no longer than this before it gives up for now. */
const WAITS = 6;
const LONGEST_WAIT_MS = 15_000;

const refused = (kind: ConnectHostRefusalKind) => ({ status: "refused", kind }) as const;

/** What a request says, as the bytes that are signed. */
export const connectJson = (value: unknown): Uint8Array<ArrayBuffer> =>
  new Uint8Array(Buffer.from(JSON.stringify(value), "utf8"));

export class ConnectAsker {
  readonly #ask: ConnectAsk;
  readonly #wait: (ms: number) => Promise<void>;

  constructor(options: {
    readonly ask: ConnectAsk;
    readonly wait?: ((ms: number) => Promise<void>) | undefined;
  }) {
    this.#ask = options.ask;
    this.#wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** `goesOn` is asked before anything is sent once more to a service that said to wait. */
  async json<A>(
    request: ConnectRequest,
    decode: (value: unknown) => A,
    {
      goesOn,
      mostBytes = MOST_BYTES,
    }: { readonly goesOn?: () => boolean; mostBytes?: number } = {},
  ): Promise<ConnectReply<A>> {
    const timeoutMs = longEnoughFor(request.body?.byteLength ?? 0);
    const answer = await this.#exchange({ ...request, mostBytes, timeoutMs }, goesOn);
    if (typeof answer === "string") return refused(answer);
    try {
      return { status: "ok", value: decode(JSON.parse(answer.bytes.toString("utf8"))) };
    } catch {
      return refused("not-connect");
    }
  }

  /** What is no JSON, at most so many bytes of it. */
  async bytes(path: string, mostBytes: number): Promise<ConnectReply<Buffer>> {
    const timeoutMs = longEnoughFor(mostBytes);
    const answer = await this.#exchange({ method: "GET", path, mostBytes, timeoutMs });
    return typeof answer === "string" ? refused(answer) : { status: "ok", value: answer.bytes };
  }

  /** The signed list as the service has it now, which may be ahead of what this computer read. */
  async circle(): Promise<ConnectReply<ReadonlyArray<ConnectCircleEntry>>> {
    const path = CONNECT_CIRCLE_ROUTES.circle;
    const reply = await this.json({ method: "GET", path }, decodeConnectCircleState);
    return reply.status === "ok" ? { status: "ok", value: reply.value.entries } : reply;
  }

  /** What came back when it was no refusal. One that says to wait is asked once more. */
  async #exchange(
    request: Parameters<ConnectAsk>[0],
    goesOn: () => boolean = () => true,
  ): Promise<ConnectBytes | ConnectHostRefusalKind> {
    for (let waits = 0; ; waits += 1) {
      const answer = await this.#ask(request);
      if (typeof answer === "string") return answer;
      if (answer.status < 400) return answer;
      let refusal: ReturnType<typeof decodeConnectRefusal>;
      try {
        refusal = decodeConnectRefusal(JSON.parse(answer.bytes.toString("utf8")));
      } catch {
        // The proxy in front answers for a service that is down, in its own words.
        return answer.status >= 500 ? "unavailable" : "not-connect";
      }
      const waitMs = (refusal.retryAfterSeconds ?? 1) * 1_000;
      const mayWait = refusal.kind === "too-many" && waits < WAITS && waitMs <= LONGEST_WAIT_MS;
      if (!mayWait) return refusal.kind;
      await this.#wait(waitMs);
      if (!goesOn()) return refusal.kind;
    }
  }
}
