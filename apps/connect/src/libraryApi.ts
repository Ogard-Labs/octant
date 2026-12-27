import {
  CONNECT_LIBRARY_BODY_HEADER,
  CONNECT_LIBRARY_MAX_SENT_BYTES,
  CONNECT_LIBRARY_ROUTES,
  type ConnectLibraryAnswer,
  type ConnectLibraryListCopy,
  type ConnectLibrarySentKind,
  type ConnectLibraryState,
  decodeConnectLibraryDropRequest,
  decodeConnectLibraryOver,
  isConnectLibraryRowId,
  isConnectLibrarySentKind,
} from "@octant/contracts/connect-library-store";
import { CONNECT_PROOF_HEADER, type ConnectRefusalKind } from "@octant/contracts/octant-connect";
import { answer, PRIVATE_HEADERS, refusal } from "./answers.ts";
import { sha256Base64Url } from "./keys.ts";
import type { Library } from "./library.ts";
import { type Clock, type NetworkLimits, WindowCounter } from "./limits.ts";
import { libraryGoesMail } from "./mail.ts";
import type { Proofs } from "./proofs.ts";
import type { ConnectRelay } from "./relay.ts";
import type { SignIn } from "./signIn.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";

const MIB = 1024 * 1024;
/** A key file, which stands as text in JSON. A locked file may be as large as anything sent here. */
const MOST_KEY_FILE_BYTES = 2 * MIB;
/** The longest list of files to drop, with room for its numbers. */
const MOST_ASKED_BYTES = MIB;
/** What is being sent or read at once, for one account and for everyone. The largest file fits. */
const ROOM = { account: 10 * MIB, all: 160 * MIB } as const;
/** What one answer with files holds in memory at most. */
const ANSWER_ROOM = MIB;
/** As many as a first upload of a large library sends, one after another. */
const REQUESTS = { windowMs: 60_000, limit: 1_800, capacity: 10_000 } as const;
/** Asking for everything to go, or not after all, is open to a sign-in that nobody accepted. */
const ORDERS = { windowMs: 60_000, limit: 10, capacity: 10_000 } as const;
/** How long a body may take: this, and as long as it takes at 32 KB a second. */
const BODY_MS = 15_000;
const BODY_BYTES_PER_MS = 32;

const PATHS: ReadonlySet<string> = new Set(Object.values(CONNECT_LIBRARY_ROUTES));
const DIGEST = /^[0-9a-f]{64}$/;
const BODY_DIGEST = /^[A-Za-z0-9_-]{43}$/;

class Refused extends Error {
  readonly kind: ConnectRefusalKind;
  readonly waitMs: number | undefined;
  constructor(kind: ConnectRefusalKind, waitMs?: number) {
    super(kind);
    this.kind = kind;
    this.waitMs = waitMs;
  }
}

/** Memory for what is on its way, counted before it comes, so that no account takes all of it. */
class Room {
  readonly #byAccount = new Map<string, number>();
  #all = 0;

  /** Nothing when there is none left for now, and otherwise what gives it back, once. */
  take(accountId: string, bytes: number): (() => void) | undefined {
    const held = this.#byAccount.get(accountId) ?? 0;
    if (held + bytes > ROOM.account || this.#all + bytes > ROOM.all) return undefined;
    this.#change(accountId, bytes);
    let isHeld = true;
    return () => {
      if (isHeld) this.#change(accountId, -bytes);
      isHeld = false;
    };
  }

  #change(accountId: string, bytes: number): void {
    this.#all += bytes;
    const held = (this.#byAccount.get(accountId) ?? 0) + bytes;
    if (held > 0) this.#byAccount.set(accountId, held);
    else this.#byAccount.delete(accountId);
  }
}

/** What a computer asks about the artifact library that it keeps here. */
export class LibraryApi {
  readonly #library: Library;
  readonly #store: ConnectStore;
  readonly #proofs: Proofs;
  readonly #signIn: SignIn;
  readonly #relay: ConnectRelay;
  readonly #network: NetworkLimits;
  readonly #clock: Clock;
  readonly #room = new Room();
  readonly #asked: WindowCounter;
  readonly #ordered: WindowCounter;

  constructor(options: {
    readonly library: Library;
    readonly store: ConnectStore;
    readonly proofs: Proofs;
    readonly signIn: SignIn;
    readonly relay: ConnectRelay;
    readonly network: NetworkLimits;
    readonly clock: Clock;
  }) {
    this.#library = options.library;
    this.#store = options.store;
    this.#proofs = options.proofs;
    this.#signIn = options.signIn;
    this.#relay = options.relay;
    this.#network = options.network;
    this.#clock = options.clock;
    this.#asked = new WindowCounter({ clock: options.clock, ...REQUESTS });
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
    const wait = this.#network.take("read", client);
    if (wait > 0) return refusal("too-many", wait);
    try {
      return await this.#route(request, url, client, address);
    } catch (error) {
      if (error instanceof Refused) return refusal(error.kind, error.waitMs);
      throw error;
    }
  }

  /** The entry whose key signed this. It is asked before anything that was sent is read. */
  #signedBy(request: Request, url: URL, client: string): StoredEntry {
    const { method } = request;
    const digest = request.headers.get(CONNECT_LIBRARY_BODY_HEADER) ?? "";
    const sends = method !== "GET" && method !== "DELETE";
    if (sends && !BODY_DIGEST.test(digest)) throw new Refused("invalid");
    const checked = this.#proofs.check(
      {
        proof: request.headers.get(CONNECT_PROOF_HEADER),
        method,
        path: `${url.pathname}${url.search}`,
        body: sends ? { digest } : "",
      },
      (fingerprint) => this.#store.entryByKey(fingerprint)?.publicKey,
    );
    if (checked.status === "refused") throw new Refused(checked.kind);
    const entry = this.#store.entryByKey(checked.keyFingerprint);
    if (entry === undefined) throw new Refused("not-signed-in");
    // Counted for its sign-in instead, so one computer's upload keeps nobody else on its network out.
    this.#network.giveBack("read", client);
    const wait = this.#asked.take(entry.entryId);
    if (wait > 0) throw new Refused("too-many", wait);
    this.#store.used(entry);
    return entry;
  }

  async #route(
    request: Request,
    url: URL,
    client: string,
    address: string,
  ): Promise<Response | undefined> {
    const at = `${request.method} ${url.pathname}`;
    switch (at) {
      case `GET ${CONNECT_LIBRARY_ROUTES.library}`: {
        const entry = this.#signedBy(request, url, client);
        exactly(url, []);
        return this.#answer(entry, this.#library.state(entry));
      }

      case `GET ${CONNECT_LIBRARY_ROUTES.list}`: {
        const entry = this.#signedBy(request, url, client);
        const [id = ""] = exactly(url, ["id"]);
        if (!DIGEST.test(id)) throw new Refused("invalid");
        return this.#answer(entry, this.#library.list(entry, id));
      }

      case `GET ${CONNECT_LIBRARY_ROUTES.files}`: {
        const entry = this.#signedBy(request, url, client);
        const [row = "", after = ""] = exactly(url, ["row", "after"]);
        if (!isConnectLibraryRowId(row)) throw new Refused("invalid");
        return this.#files(entry, row, whole(after, 0));
      }

      case `PUT ${CONNECT_LIBRARY_ROUTES.files}`: {
        const entry = this.#signedBy(request, url, client);
        const [row = "", number = "", kind = ""] = exactly(url, ["row", "number", "kind"]);
        if (!isConnectLibraryRowId(row) || !isConnectLibrarySentKind(kind)) {
          throw new Refused("invalid");
        }
        return this.#add(request, entry, { row, number: whole(number, 1), kind });
      }

      case `POST ${CONNECT_LIBRARY_ROUTES.drop}`: {
        const entry = this.#signedBy(request, url, client);
        exactly(url, []);
        const effort = allowed(this.#library.mayAsk(entry));
        const asked = await this.#read(request, entry, decodeConnectLibraryDropRequest);
        await this.#relay.spend(entry.accountId, effort);
        return this.#answer(entry, await this.#library.drop(entry, asked));
      }

      case `POST ${CONNECT_LIBRARY_ROUTES.over}`: {
        const entry = this.#signedBy(request, url, client);
        exactly(url, []);
        const effort = allowed(this.#library.mayAsk(entry));
        const said = await this.#read(request, entry, decodeConnectLibraryOver);
        await this.#relay.spend(entry.accountId, effort);
        return this.#answer(entry, await this.#library.end(entry, said));
      }

      case `POST ${CONNECT_LIBRARY_ROUTES.order}`: {
        const entry = this.#signedBy(request, url, client);
        exactly(url, []);
        this.#takeOrder(entry);
        const proof = this.#signIn.proofOf(entry.entryId);
        const effort = allowed(this.#library.mayOrder(entry, proof));
        await this.#read(request, entry, (value) => {
          if (Object.keys(value as object).length > 0) throw new Error("Nothing is asked with it.");
        });
        await this.#relay.spend(entry.accountId, effort);
        const ordered = this.#library.order(entry, proof);
        if (ordered.status === "refused") throw new Refused(ordered.kind);
        if (ordered.isNew) {
          const mail = { to: entry.email, address, at: this.#clock(), goesAt: ordered.at };
          void this.#signIn.mail("a notice", libraryGoesMail(mail));
        }
        return answer({ status: "done" });
      }

      case `DELETE ${CONNECT_LIBRARY_ROUTES.order}`: {
        const entry = this.#signedBy(request, url, client);
        exactly(url, []);
        this.#takeOrder(entry);
        await this.#relay.spend(entry.accountId, allowed(this.#library.mayTakeBackOrder(entry)));
        return this.#answer(entry, this.#library.takeBackOrder(entry));
      }

      default:
        return undefined;
    }
  }

  #takeOrder({ entryId }: StoredEntry): void {
    const wait = this.#ordered.take(entryId);
    if (wait > 0) throw new Refused("too-many", wait);
  }

  /** Some of these are long, so they count for the account as files do. */
  async #answer(
    { accountId }: StoredEntry,
    said: ConnectLibraryState | ConnectLibraryListCopy | ConnectLibraryAnswer,
  ): Promise<Response> {
    if (said.status === "refused") throw new Refused(said.kind);
    const text = Buffer.from(JSON.stringify(said));
    await this.#relay.spend(accountId, text.byteLength);
    this.#relay.count(accountId, text.byteLength);
    const headers = { ...PRIVATE_HEADERS, "content-type": "application/json" };
    return new Response(text, { headers });
  }

  #takeRoom(accountId: string, bytes: number): () => void {
    const giveBack = this.#room.take(accountId, bytes);
    if (giveBack === undefined) throw new Refused("too-many", 1_000);
    return giveBack;
  }

  async #files(entry: StoredEntry, row: string, after: number): Promise<Response> {
    const { accountId } = entry;
    const giveBack = this.#takeRoom(accountId, ANSWER_ROOM);
    let found: ReturnType<Library["files"]>;
    try {
      found = this.#library.files(entry, row, after);
      if (found.status === "refused") throw new Refused(found.kind);
    } catch (error) {
      giveBack();
      throw error;
    }
    const { pieces } = found;
    const body = new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          try {
            const next = await pieces.next();
            if (next.done === true) {
              giveBack();
              return controller.close();
            }
            await this.#relay.spend(accountId, next.value.byteLength);
            this.#relay.count(accountId, next.value.byteLength);
            controller.enqueue(next.value);
          } catch (error) {
            giveBack();
            // Whatever is open on the disk is closed, also where the reader went in between.
            await pieces.return(undefined);
            controller.error(error);
          }
        },
        cancel: async () => {
          giveBack();
          await pieces.return(undefined);
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(body, {
      headers: { ...PRIVATE_HEADERS, "content-type": "application/octet-stream" },
    });
  }

  async #add(
    request: Request,
    entry: StoredEntry,
    sent: { readonly row: string; readonly number: number; readonly kind: ConnectLibrarySentKind },
  ): Promise<Response> {
    const most = sent.kind === "keys" ? MOST_KEY_FILE_BYTES : CONNECT_LIBRARY_MAX_SENT_BYTES;
    const bytes = lengthOf(request, most);
    const may = this.#library.mayAdd(entry, sent, bytes);
    if (may.status !== "may") return this.#answer(entry, may);
    await this.#relay.spend(entry.accountId, may.effort);
    const body = await this.#body(request, entry, bytes);
    try {
      return await this.#answer(entry, await this.#library.add(entry, sent, body.bytes));
    } finally {
      body.giveBack();
    }
  }

  async #read<A>(request: Request, entry: StoredEntry, decode: (value: unknown) => A): Promise<A> {
    const body = await this.#body(request, entry, lengthOf(request, MOST_ASKED_BYTES));
    try {
      return decode(JSON.parse(new TextDecoder().decode(body.bytes)));
    } catch {
      throw new Refused("invalid");
    } finally {
      body.giveBack();
    }
  }

  /** What was sent, once the account may send so much, and as whoever sent it signed it. */
  async #body(
    request: Request,
    { accountId }: StoredEntry,
    length: number,
  ): Promise<{ readonly bytes: Uint8Array; readonly giveBack: () => void }> {
    // Whoever waits for the account's turn holds no room meanwhile.
    await this.#relay.spend(accountId, length);
    const giveBack = this.#takeRoom(accountId, length);
    try {
      const bytes = await readBody(request, length, BODY_MS + length / BODY_BYTES_PER_MS);
      if (bytes === undefined) throw new Refused("invalid");
      this.#relay.count(accountId, length);
      if (sha256Base64Url(bytes) !== request.headers.get(CONNECT_LIBRARY_BODY_HEADER)) {
        throw new Refused("bad-proof");
      }
      return { bytes, giveBack };
    } catch (error) {
      giveBack();
      throw error;
    }
  }
}

/** What finding out more will take, for whoever may ask at all. */
function allowed(may: ReturnType<Library["mayAsk"]>): number {
  if (may.status === "refused") throw new Refused(may.kind);
  return may.effort;
}

/** The values of exactly these, in this order, so that a request has one form. */
function exactly(url: URL, names: ReadonlyArray<string>): ReadonlyArray<string> {
  const given = [...url.searchParams];
  if (given.length !== names.length || names.some((name, at) => given[at]?.[0] !== name)) {
    throw new Refused("invalid");
  }
  return given.map(([, value]) => value);
}

function whole(text: string, least: number): number {
  const number = /^(0|[1-9]\d{0,15})$/.test(text) ? Number(text) : -1;
  if (number < least || !Number.isSafeInteger(number)) throw new Refused("invalid");
  return number;
}

/** How long a body says that it is. One that does not say is not taken. */
function lengthOf(request: Request, most: number): number {
  const said = request.headers.get("content-length") ?? "";
  const length = /^[1-9]\d{0,9}$/.test(said) ? Number(said) : 0;
  if (length === 0 || length > most) throw new Refused("invalid");
  return length;
}

/** Reads no more than a body may be, and no longer than it may take. Undefined when it is not that long. */
export async function readBody(
  request: Request,
  most: number,
  withinMs: number,
  isExact = true,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const reader = request.body?.getReader();
  if (reader === undefined) return isExact ? undefined : new Uint8Array();
  const bytes = new Uint8Array(most);
  let read = 0;
  const timer = setTimeout(() => void reader.cancel().catch(() => {}), withinMs);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (read + value.byteLength > most) {
        await reader.cancel();
        return undefined;
      }
      bytes.set(value, read);
      read += value.byteLength;
    }
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
  return isExact && read !== most ? undefined : bytes.subarray(0, read);
}
