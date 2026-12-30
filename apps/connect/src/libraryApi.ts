import {
  CONNECT_LIBRARY_MAX_SENT_BYTES,
  CONNECT_LIBRARY_ROUTES,
  type ConnectLibrarySentKind,
  decodeConnectLibraryDropRequest,
  decodeConnectLibraryOver,
  isConnectLibraryRowId,
  isConnectLibrarySentKind,
} from "@octant/contracts/connect-library-store";
import { answer } from "./answers.ts";
import type { Library } from "./library.ts";
import { type Clock, WindowCounter } from "./limits.ts";
import { libraryGoesMail } from "./mail.ts";
import type { SignIn } from "./signIn.ts";
import { exactly, lengthOf, Refused, type SignedRequests, whole } from "./signedRequests.ts";
import type { StoredEntry } from "./store.ts";

const MIB = 1024 * 1024;
/** A key file, which stands as text in JSON. A locked file may be as large as anything sent here. */
const MOST_KEY_FILE_BYTES = 2 * MIB;
/** The longest list of files to drop, with room for its numbers. */
const MOST_ASKED_BYTES = MIB;
/** Asking for everything to go, or not after all, is open to a sign-in that nobody accepted. */
const ORDERS = { windowMs: 60_000, limit: 10, capacity: 10_000 } as const;

const PATHS: ReadonlySet<string> = new Set(Object.values(CONNECT_LIBRARY_ROUTES));
const DIGEST = /^[0-9a-f]{64}$/;

/** What a computer asks about the artifact library that it keeps here. */
export class LibraryApi {
  readonly #library: Library;
  readonly #requests: SignedRequests;
  readonly #signIn: SignIn;
  readonly #clock: Clock;
  readonly #ordered: WindowCounter;

  constructor(options: {
    readonly library: Library;
    readonly requests: SignedRequests;
    readonly signIn: SignIn;
    readonly clock: Clock;
  }) {
    this.#library = options.library;
    this.#requests = options.requests;
    this.#signIn = options.signIn;
    this.#clock = options.clock;
    this.#ordered = new WindowCounter({ clock: options.clock, ...ORDERS });
  }

  /** Undefined when no route here has that path. */
  async handle(
    request: Request,
    url: URL,
    client: string,
    address: string,
  ): Promise<Response | undefined> {
    if (!PATHS.has(url.pathname)) return undefined;
    return this.#requests.handle(client, () => this.#route(request, url, client, address));
  }

  async #route(
    request: Request,
    url: URL,
    client: string,
    address: string,
  ): Promise<Response | undefined> {
    const requests = this.#requests;
    const at = `${request.method} ${url.pathname}`;
    switch (at) {
      case `GET ${CONNECT_LIBRARY_ROUTES.library}`: {
        const entry = requests.signedBy(request, url, client);
        exactly(url, []);
        return requests.answer(entry, this.#library.state(entry));
      }

      case `GET ${CONNECT_LIBRARY_ROUTES.list}`: {
        const entry = requests.signedBy(request, url, client);
        const [id = ""] = exactly(url, ["id"]);
        if (!DIGEST.test(id)) throw new Refused("invalid");
        return requests.answer(entry, this.#library.list(entry, id));
      }

      case `GET ${CONNECT_LIBRARY_ROUTES.files}`: {
        const entry = requests.signedBy(request, url, client);
        const [row = "", after = ""] = exactly(url, ["row", "after"]);
        if (!isConnectLibraryRowId(row)) throw new Refused("invalid");
        const past = whole(after, 0);
        return requests.stream(entry, () => {
          const found = this.#library.files(entry, row, past);
          if (found.status === "refused") throw new Refused(found.kind);
          return found.pieces;
        });
      }

      case `PUT ${CONNECT_LIBRARY_ROUTES.files}`: {
        const entry = requests.signedBy(request, url, client);
        const [row = "", number = "", kind = ""] = exactly(url, ["row", "number", "kind"]);
        if (!isConnectLibraryRowId(row) || !isConnectLibrarySentKind(kind)) {
          throw new Refused("invalid");
        }
        return this.#add(request, entry, { row, number: whole(number, 1), kind });
      }

      case `POST ${CONNECT_LIBRARY_ROUTES.drop}`: {
        const entry = requests.signedBy(request, url, client);
        exactly(url, []);
        const effort = allowed(this.#library.mayAsk(entry));
        const asked = await requests.read(
          request,
          entry,
          MOST_ASKED_BYTES,
          decodeConnectLibraryDropRequest,
        );
        await requests.spend(entry, effort);
        return requests.answer(entry, await this.#library.drop(entry, asked));
      }

      case `POST ${CONNECT_LIBRARY_ROUTES.over}`: {
        const entry = requests.signedBy(request, url, client);
        exactly(url, []);
        const effort = allowed(this.#library.mayAsk(entry));
        const said = await requests.read(
          request,
          entry,
          MOST_ASKED_BYTES,
          decodeConnectLibraryOver,
        );
        await requests.spend(entry, effort);
        return requests.answer(entry, await this.#library.end(entry, said));
      }

      case `POST ${CONNECT_LIBRARY_ROUTES.order}`: {
        const entry = requests.signedBy(request, url, client);
        exactly(url, []);
        this.#takeOrder(entry);
        const proof = this.#signIn.proofOf(entry.entryId);
        const effort = allowed(this.#library.mayOrder(entry, proof));
        await requests.read(request, entry, MOST_ASKED_BYTES, (value) => {
          if (Object.keys(value as object).length > 0) throw new Error("Nothing is asked with it.");
        });
        await requests.spend(entry, effort);
        const ordered = this.#library.order(entry, proof);
        if (ordered.status === "refused") throw new Refused(ordered.kind);
        if (ordered.isNew) {
          const mail = { to: entry.email, address, at: this.#clock(), goesAt: ordered.at };
          void this.#signIn.mail("a notice", libraryGoesMail(mail));
        }
        return answer({ status: "done" });
      }

      case `DELETE ${CONNECT_LIBRARY_ROUTES.order}`: {
        const entry = requests.signedBy(request, url, client);
        exactly(url, []);
        this.#takeOrder(entry);
        await requests.spend(entry, allowed(this.#library.mayTakeBackOrder(entry)));
        return requests.answer(entry, this.#library.takeBackOrder(entry));
      }

      default:
        return undefined;
    }
  }

  #takeOrder({ entryId }: StoredEntry): void {
    const wait = this.#ordered.take(entryId);
    if (wait > 0) throw new Refused("too-many", wait);
  }

  async #add(
    request: Request,
    entry: StoredEntry,
    sent: { readonly row: string; readonly number: number; readonly kind: ConnectLibrarySentKind },
  ): Promise<Response> {
    const requests = this.#requests;
    const most = sent.kind === "keys" ? MOST_KEY_FILE_BYTES : CONNECT_LIBRARY_MAX_SENT_BYTES;
    const bytes = lengthOf(request, most);
    const may = this.#library.mayAdd(entry, sent, bytes);
    if (may.status !== "may") return requests.answer(entry, may);
    await requests.spend(entry, may.effort);
    const body = await requests.body(request, entry, bytes);
    try {
      return await requests.answer(entry, await this.#library.add(entry, sent, body.bytes));
    } finally {
      body.giveBack();
    }
  }
}

/** What finding out more will take, for whoever may ask at all. */
function allowed(may: ReturnType<Library["mayAsk"]>): number {
  if (may.status === "refused") throw new Refused(may.kind);
  return may.effort;
}
