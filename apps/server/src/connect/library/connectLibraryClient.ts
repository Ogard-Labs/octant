// What this computer asks Octant Connect about the artifact library it keeps
// there. Every answer is untrusted until it reads as one of the shapes below,
// and what is in a file is judged elsewhere.

import {
  CONNECT_LIBRARY_MAX_SENT_BYTES,
  CONNECT_LIBRARY_MOST_PLACES,
  CONNECT_LIBRARY_ROUTES,
  decodeConnectLibraryAnswer,
  decodeConnectLibraryListCopy,
  decodeConnectLibraryParts,
  decodeConnectLibraryState,
  type ConnectLibraryNotTakenWhy,
  type ConnectLibraryOver,
  type ConnectLibraryPart,
  type ConnectLibraryState,
} from "@octant/contracts/connect-library-store";
import {
  decodeConnectRefusal,
  type ConnectHostRefusalKind,
} from "@octant/contracts/octant-connect";
import {
  CONNECT_CIRCLE_ROUTES,
  decodeConnectCircleState,
  type ConnectCircleEntry,
} from "@octant/contracts/octant-connect-circle";
import type { ConnectBytes } from "../connectClient";
import type { LibraryOutgoing } from "./connectLibraryComputer";

/** Sends one signed request, or says why this computer cannot. */
export type LibraryAsk = (request: {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly body?: Uint8Array<ArrayBuffer>;
  readonly mostBytes: number;
  readonly timeoutMs?: number;
}) => Promise<ConnectBytes | ConnectHostRefusalKind>;

export type LibraryReply<A> =
  | { readonly status: "ok"; readonly value: A }
  | { readonly status: "refused"; readonly kind: ConnectHostRefusalKind };

const MIB = 1024 * 1024;
/** 20,000 rows and as many that are over. */
const MOST_STATE_BYTES = 32 * MIB;
const MOST_LIST_BYTES = 4 * MIB;
/** The service hands out as much at a time as its largest file, and heads around it. */
const MOST_FILES_BYTES = 2 * CONNECT_LIBRARY_MAX_SENT_BYTES;
/** The slowest network that a file is still sent and read over, as the service has it. */
const BYTES_PER_MS = 32;
const LEAST_MS = 20_000;
/** A timer takes whole milliseconds only. */
const longEnoughFor = (bytes: number): number => LEAST_MS + Math.ceil(bytes / BYTES_PER_MS);
/** Told to wait, it does so this often and no longer than this before it gives up for now. */
const WAITS = 6;
const LONGEST_WAIT_MS = 15_000;

/** What a restore of the service left empty comes on top of what it counts. */
const MOST_NEWEST = 2 * CONNECT_LIBRARY_MOST_PLACES;

const refused = (kind: ConnectHostRefusalKind) => ({ status: "refused", kind }) as const;
const bytesOf = (value: unknown): Uint8Array<ArrayBuffer> =>
  new Uint8Array(Buffer.from(JSON.stringify(value), "utf8"));

export class ConnectLibraryClient {
  readonly #ask: LibraryAsk;
  readonly #wait: (ms: number) => Promise<void>;

  constructor(options: {
    readonly ask: LibraryAsk;
    readonly wait?: (ms: number) => Promise<void>;
  }) {
    this.#ask = options.ask;
    this.#wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async state(): Promise<LibraryReply<ConnectLibraryState>> {
    const path = CONNECT_LIBRARY_ROUTES.library;
    const reply = await this.#json(
      { method: "GET", path },
      decodeConnectLibraryState,
      MOST_STATE_BYTES,
    );
    if (reply.status === "refused") return reply;
    // Every place is asked for, so one that names more of them than there can be is not gone by.
    const places = reply.value.rows.reduce((sum, { newest }) => sum + newest, 0);
    return places > MOST_NEWEST ? refused("not-connect") : reply;
  }

  /** The signed list as the service has it now, which may be ahead of what this computer read. */
  async circle(): Promise<LibraryReply<ReadonlyArray<ConnectCircleEntry>>> {
    const path = CONNECT_CIRCLE_ROUTES.circle;
    const reply = await this.#json({ method: "GET", path }, decodeConnectCircleState);
    return reply.status === "ok" ? { status: "ok", value: reply.value.entries } : reply;
  }

  async list(id: string): Promise<LibraryReply<ReadonlyArray<ConnectCircleEntry>>> {
    const path = `${CONNECT_LIBRARY_ROUTES.list}?id=${id}`;
    const reply = await this.#json({ method: "GET", path }, decodeConnectLibraryListCopy);
    return reply.status === "ok" ? { status: "ok", value: reply.value.entries } : reply;
  }

  /** The files of a row past a place, as many as come at a time. */
  async files(
    row: string,
    after: number,
  ): Promise<LibraryReply<ReadonlyArray<ConnectLibraryPart>>> {
    const path = `${CONNECT_LIBRARY_ROUTES.files}?row=${row}&after=${String(after)}`;
    const answer = await this.#exchange({
      method: "GET",
      path,
      mostBytes: MOST_FILES_BYTES,
      timeoutMs: longEnoughFor(MOST_FILES_BYTES),
    });
    if (typeof answer === "string") return refused(answer);
    try {
      return { status: "ok", value: decodeConnectLibraryParts(answer.bytes) };
    } catch {
      return refused("not-connect");
    }
  }

  /** Told to wait, it asks `goesOn` before it sends the file once more. */
  async send(
    file: LibraryOutgoing,
    goesOn: () => boolean,
  ): Promise<LibraryReply<ConnectLibraryNotTakenWhy | "done">> {
    const { bytes, kind, number, row } = file;
    const query = `row=${row}&number=${String(number)}&kind=${kind}`;
    return await this.#say(
      {
        method: "PUT",
        path: `${CONNECT_LIBRARY_ROUTES.files}?${query}`,
        body: new Uint8Array(bytes),
      },
      goesOn,
    );
  }

  async over(said: ConnectLibraryOver): Promise<LibraryReply<ConnectLibraryNotTakenWhy | "done">> {
    return await this.#say({
      method: "POST",
      path: CONNECT_LIBRARY_ROUTES.over,
      body: bytesOf(said),
    });
  }

  /** Has the service delete every row after seven days, or not after all. */
  async order(goes: boolean): Promise<LibraryReply<ConnectLibraryNotTakenWhy | "done">> {
    const path = CONNECT_LIBRARY_ROUTES.order;
    return await this.#say(
      goes ? { method: "POST", path, body: bytesOf({}) } : { method: "DELETE", path },
    );
  }

  async #say(
    request: {
      readonly method: "POST" | "PUT" | "DELETE";
      readonly path: string;
      readonly body?: Uint8Array<ArrayBuffer>;
    },
    goesOn?: () => boolean,
  ): Promise<LibraryReply<ConnectLibraryNotTakenWhy | "done">> {
    const reply = await this.#json(request, decodeConnectLibraryAnswer, MOST_LIST_BYTES, goesOn);
    if (reply.status === "refused") return reply;
    const { value } = reply;
    if (value.status === "refused") return refused(value.kind);
    return { status: "ok", value: value.status === "done" ? "done" : value.why };
  }

  async #json<A>(
    request: {
      readonly method: "GET" | "POST" | "PUT" | "DELETE";
      readonly path: string;
      readonly body?: Uint8Array<ArrayBuffer>;
    },
    decode: (value: unknown) => A,
    mostBytes = MOST_LIST_BYTES,
    goesOn?: () => boolean,
  ): Promise<LibraryReply<A>> {
    const sent = request.body?.byteLength ?? 0;
    const timeoutMs = longEnoughFor(sent);
    const answer = await this.#exchange({ ...request, mostBytes, timeoutMs }, goesOn);
    if (typeof answer === "string") return refused(answer);
    try {
      return { status: "ok", value: decode(JSON.parse(answer.bytes.toString("utf8"))) };
    } catch {
      return refused("not-connect");
    }
  }

  /** What came back when it was no refusal. One that says to wait is asked once more. */
  async #exchange(
    request: Parameters<LibraryAsk>[0],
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
