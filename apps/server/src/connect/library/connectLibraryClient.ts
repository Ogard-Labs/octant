// What this computer asks Octant Connect about the artifact library it keeps
// there. Every answer is untrusted until it reads as one of the shapes below,
// and what is in a file is judged elsewhere.

import {
  CONNECT_LIBRARY_MAX_SENT_BYTES,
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
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import type { ConnectReply } from "@octant/domain";
import { ConnectAsker, connectJson, type ConnectAsk, type ConnectRequest } from "../connectAsker";
import type { LibraryFilePoint, LibraryOutgoing } from "./connectLibraryComputer";

export type LibraryAsk = ConnectAsk;
export type LibraryReply<A> = ConnectReply<A>;

const MIB = 1024 * 1024;
/** 20,000 rows and as many that are over. */
const MOST_STATE_BYTES = 32 * MIB;
/** The service hands out as much at a time as its largest file, and heads around it. */
const MOST_FILES_BYTES = 2 * CONNECT_LIBRARY_MAX_SENT_BYTES;

const refused = (kind: ConnectHostRefusalKind) => ({ status: "refused", kind }) as const;

export class ConnectLibraryClient {
  readonly #asker: ConnectAsker;

  constructor(options: {
    readonly ask: LibraryAsk;
    readonly wait?: (ms: number) => Promise<void>;
  }) {
    this.#asker = new ConnectAsker(options);
  }

  async state(): Promise<LibraryReply<ConnectLibraryState>> {
    const path = CONNECT_LIBRARY_ROUTES.library;
    return await this.#asker.json({ method: "GET", path }, decodeConnectLibraryState, {
      mostBytes: MOST_STATE_BYTES,
    });
  }

  async circle(): Promise<LibraryReply<ReadonlyArray<ConnectCircleEntry>>> {
    return await this.#asker.circle();
  }

  async list(id: string): Promise<LibraryReply<ReadonlyArray<ConnectCircleEntry>>> {
    const path = `${CONNECT_LIBRARY_ROUTES.list}?id=${id}`;
    const reply = await this.#asker.json({ method: "GET", path }, decodeConnectLibraryListCopy);
    return reply.status === "ok" ? { status: "ok", value: reply.value.entries } : reply;
  }

  /** The files of a row past a place, as many as come at a time. */
  async files(
    row: string,
    after: number,
  ): Promise<LibraryReply<ReadonlyArray<ConnectLibraryPart>>> {
    const path = `${CONNECT_LIBRARY_ROUTES.files}?row=${row}&after=${String(after)}`;
    const reply = await this.#asker.bytes(path, MOST_FILES_BYTES);
    if (reply.status === "refused") return reply;
    try {
      return { status: "ok", value: decodeConnectLibraryParts(reply.value) };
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
      body: connectJson(said),
    });
  }

  /** Has the service let go of files that a note of this computer says are deleted. */
  async drop(asked: {
    readonly note: Omit<LibraryFilePoint, "digest">;
    readonly files: ReadonlyArray<Omit<LibraryFilePoint, "digest">>;
  }): Promise<LibraryReply<ConnectLibraryNotTakenWhy | "done">> {
    return await this.#say({
      method: "POST",
      path: CONNECT_LIBRARY_ROUTES.drop,
      body: connectJson(asked),
    });
  }

  /** Has the service delete every row after seven days, or not after all. */
  async order(goes: boolean): Promise<LibraryReply<ConnectLibraryNotTakenWhy | "done">> {
    const path = CONNECT_LIBRARY_ROUTES.order;
    return await this.#say(
      goes ? { method: "POST", path, body: connectJson({}) } : { method: "DELETE", path },
    );
  }

  async #say(
    request: ConnectRequest,
    goesOn: () => boolean = () => true,
  ): Promise<LibraryReply<ConnectLibraryNotTakenWhy | "done">> {
    const reply = await this.#asker.json(request, decodeConnectLibraryAnswer, { goesOn });
    if (reply.status === "refused") return reply;
    const { value } = reply;
    if (value.status === "refused") return refused(value.kind);
    return { status: "ok", value: value.status === "done" ? "done" : value.why };
  }
}
