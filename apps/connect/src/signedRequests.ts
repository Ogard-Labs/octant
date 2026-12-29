import { CONNECT_LIBRARY_BODY_HEADER } from "@octant/contracts/connect-library-store";
import { CONNECT_PROOF_HEADER, type ConnectRefusalKind } from "@octant/contracts/octant-connect";
import { PRIVATE_HEADERS, refusal } from "./answers.ts";
import { sha256Base64Url } from "./keys.ts";
import { type Clock, type NetworkLimits, WindowCounter } from "./limits.ts";
import type { Proofs } from "./proofs.ts";
import type { ConnectRelay } from "./relay.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";

const MIB = 1024 * 1024;
/** What is being sent or read at once, for one account and for everyone. The largest file fits. */
const ROOM = { account: 10 * MIB, all: 160 * MIB } as const;
/** What one answer with files holds in memory at most. */
const ANSWER_ROOM = MIB;
/** As many as a first upload of a large library sends, one after another. */
const REQUESTS = { windowMs: 60_000, limit: 1_800, capacity: 10_000 } as const;
/** How long a body may take: this, and as long as it takes at 32 KB a second. */
const BODY_MS = 15_000;
const BODY_BYTES_PER_MS = 32;

const BODY_DIGEST = /^[A-Za-z0-9_-]{43}$/;

export class Refused extends Error {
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

/**
 * Requests that a computer signs and that may be large. Who sends one is known
 * before a byte of its body is read, and what comes and goes counts toward the
 * share of what the service carries that the account has.
 */
export class SignedRequests {
  readonly #store: ConnectStore;
  readonly #proofs: Proofs;
  readonly #relay: Pick<ConnectRelay, "count" | "spend">;
  readonly #network: NetworkLimits;
  readonly #room = new Room();
  readonly #asked: WindowCounter;

  constructor(options: {
    readonly store: ConnectStore;
    readonly proofs: Proofs;
    readonly relay: Pick<ConnectRelay, "count" | "spend">;
    readonly network: NetworkLimits;
    readonly clock: Clock;
  }) {
    this.#store = options.store;
    this.#proofs = options.proofs;
    this.#relay = options.relay;
    this.#network = options.network;
    this.#asked = new WindowCounter({ clock: options.clock, ...REQUESTS });
  }

  /** Runs what answers one, and turns a refusal into its answer. */
  async handle(
    client: string,
    route: () => Promise<Response | undefined>,
  ): Promise<Response | undefined> {
    const wait = this.#network.take("read", client);
    if (wait > 0) return refusal("too-many", wait);
    try {
      return await route();
    } catch (error) {
      if (error instanceof Refused) return refusal(error.kind, error.waitMs);
      throw error;
    }
  }

  /** The entry whose key signed this. It is asked before anything that was sent is read. */
  signedBy(request: Request, url: URL, client: string): StoredEntry {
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

  /** Waits until the account may send or read so much more. */
  spend({ accountId }: StoredEntry, bytes: number): Promise<void> {
    return this.#relay.spend(accountId, bytes);
  }

  /** Some of these are long, so they count for the account as files do. */
  async answer(
    { accountId }: StoredEntry,
    said:
      | { readonly status: "refused"; readonly kind: ConnectRefusalKind }
      | { readonly status: "ok" | "done" | "not-taken" | "over" },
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

  /** Files a piece at a time, so that a slow reader holds only one piece in memory. */
  stream(
    { accountId }: StoredEntry,
    find: () => AsyncGenerator<Uint8Array>,
    more: Readonly<Record<string, string>> = {},
  ): Response {
    const giveBack = this.#takeRoom(accountId, ANSWER_ROOM);
    let pieces: AsyncGenerator<Uint8Array>;
    try {
      pieces = find();
    } catch (error) {
      giveBack();
      throw error;
    }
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
      headers: { ...PRIVATE_HEADERS, "content-type": "application/octet-stream", ...more },
    });
  }

  /** What was sent as JSON. `most` is how long it may be. */
  async read<A>(
    request: Request,
    entry: StoredEntry,
    most: number,
    decode: (value: unknown) => A,
  ): Promise<A> {
    const body = await this.body(request, entry, lengthOf(request, most));
    try {
      return decode(JSON.parse(new TextDecoder().decode(body.bytes)));
    } catch {
      throw new Refused("invalid");
    } finally {
      body.giveBack();
    }
  }

  /** What was sent, once the account may send so much, and as whoever sent it signed it. */
  async body(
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

/** The values of exactly these, in this order, so that a request has one form. */
export function exactly(url: URL, names: ReadonlyArray<string>): ReadonlyArray<string> {
  const given = [...url.searchParams];
  if (given.length !== names.length || names.some((name, at) => given[at]?.[0] !== name)) {
    throw new Refused("invalid");
  }
  return given.map(([, value]) => value);
}

export function whole(text: string, least: number): number {
  const number = /^(0|[1-9]\d{0,15})$/.test(text) ? Number(text) : -1;
  if (number < least || !Number.isSafeInteger(number)) throw new Refused("invalid");
  return number;
}

/** How long a body says that it is. One that does not say is not taken. */
export function lengthOf(request: Request, most: number): number {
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
