import { randomUUID } from "node:crypto";
import {
  CONNECT_BEAT_MS,
  CONNECT_CLOSE,
  CONNECT_CONNECTIONS_PER_COMPUTER,
  CONNECT_ROUTES,
  type ConnectConnectionId,
  type ConnectJoined,
  type ConnectReach,
  decodeConnectOpenRequest,
  decodeConnectReach,
  decodeConnectServeRequest,
  decodeConnectSocketHello,
} from "@octant/contracts/octant-connect";
import {
  type ConnectCircleContactMessage,
  type ConnectIntroductionAnswer,
  type ConnectIntroductionRequest,
  decodeConnectIntroduced,
} from "@octant/contracts/octant-connect-circle";
import { connectRoleMay } from "@octant/domain/octant-connect-policy";
import type { ServerWebSocket, WebSocketHandler } from "bun";
import { Carrier, type CarrierLimits, type CarrierLine } from "./carrier.ts";
import { type Clock, contactMessages, signInSockets, type WindowCounter } from "./limits.ts";
import type { Proofs } from "./proofs.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";
import { Tally } from "./tally.ts";

const HELLO_TIMEOUT_MS = 10_000;
const JOIN_TIMEOUT_MS = 10_000;
/** A computer that answers later than this counts as away; the device asks again. */
const INTRODUCTION_TIMEOUT_MS = 15_000;
const INTRODUCTIONS_PER_COMPUTER = 16;
/** Larger than any message the ends send; their own windows of 1 MiB keep them well below what may queue here. */
const MAX_MESSAGE_BYTES = 128 * 1024;
const MAX_QUEUED_BYTES = 2 * 1024 * 1024;
/** What a computer in contact is told is short, so one with this much waiting reads nothing. */
const CONTACT_QUEUED_BYTES = 256 * 1024;
const NEWS_MS = 1_000;

export interface RelayLimits {
  /**
   * Sockets that have not said who they are. One more ends the one that has
   * been silent longest, so a flood never keeps out those that do say it.
   */
  readonly silent: number;
  readonly silentPerNetwork: number;
  readonly connectionsPerAccount: number;
  /**
   * Sockets that have. One more ends one of the account that has most, so
   * however many one account opens, another still gets its own.
   */
  readonly known: number;
}

/**
 * Room for these and the silent ones is what the memory in `compose.yaml` gives
 * a proxy, which keeps about 160 KB for each.
 */
export const DEFAULT_MAX_SOCKETS = 6_000;

const LIMITS: RelayLimits = {
  silent: 2_000,
  silentPerNetwork: 64,
  connectionsPerAccount: 128,
  known: DEFAULT_MAX_SOCKETS,
};

export interface RelayUse {
  /** Those that said who they are, and how many may. */
  readonly sockets: number;
  readonly mostSockets: number;
  readonly silent: number;
  readonly computers: number;
  readonly connections: number;
  readonly waitingBytes: number;
  /** Since the service started. */
  readonly carriedBytes: number;
  readonly accounts: ReadonlyArray<{
    readonly accountId: string;
    readonly sockets: number;
    readonly computers: number;
    readonly connections: number;
    readonly carriedBytes: number;
  }>;
}

/** What of that is told each time it changes. */
export type RelayLoad = Pick<RelayUse, "computers" | "connections" | "carriedBytes">;

type SocketPath =
  | typeof CONNECT_ROUTES.contact
  | typeof CONNECT_ROUTES.open
  | typeof CONNECT_ROUTES.serve;

export interface SocketState {
  readonly path: SocketPath;
  /** The network it comes from, as limits count one. */
  readonly network: string;
  /** Says that a sign-in stands behind it, so its network address is not held to it. */
  readonly isKnown: () => void;
  stage: "hello" | "contact" | "waiting" | "joined" | "closed";
  timer?: ReturnType<typeof setTimeout>;
  entryId?: string;
  /** Whose it is, once it said so. */
  accountId?: string;
  connection?: Connection;
}

type Socket = ServerWebSocket<SocketState>;

interface Contact {
  readonly socket: Socket;
  readonly accountId: string;
  reach: ConnectReach;
}

interface Connection {
  /** What carries its messages, from when both ends are there. */
  line?: CarrierLine;
  readonly connectionId: ConnectConnectionId;
  readonly accountId: string;
  readonly deviceEntryId: string;
  readonly computerEntryId: string;
  readonly pairingKeyFingerprint: string;
  readonly device: Socket;
  computer?: Socket;
}

interface Introduction {
  readonly computerEntryId: string;
  readonly answered: (answer: ConnectIntroductionAnswer) => void;
}

const PATHS: ReadonlySet<string> = new Set([
  CONNECT_ROUTES.contact,
  CONNECT_ROUTES.open,
  CONNECT_ROUTES.serve,
]);

function enter<T>(sets: Map<string, Set<T>>, key: string, value: T): void {
  const held = sets.get(key);
  if (held === undefined) sets.set(key, new Set([value]));
  else held.add(value);
}

function leave<T>(sets: Map<string, Set<T>>, key: string, value: T): void {
  const held = sets.get(key);
  if (held?.delete(value) === true && held.size === 0) sets.delete(key);
}

export function isRelayPath(path: string): path is SocketPath {
  return PATHS.has(path);
}

/**
 * Joins a device's WebSocket to one its computer opened for it, and passes
 * messages between them unread. It holds nothing about a connection once it
 * ends, and nothing about which devices a computer ticked once that computer
 * is gone.
 */
export class ConnectRelay {
  readonly #store: ConnectStore;
  readonly #proofs: Proofs;
  readonly #clock: Clock;
  readonly #limits: RelayLimits;
  readonly #carrier: Carrier;
  readonly #tally: Tally;
  readonly #changes: (load: RelayLoad) => void;
  readonly #asked: WindowCounter;
  readonly #told: WindowCounter;
  readonly #contacts = new Map<string, Contact>();
  readonly #connections = new Map<string, Connection>();
  readonly #byComputer = new Map<string, Set<Connection>>();
  readonly #byAccount = new Map<string, Set<Connection>>();
  readonly #introductions = new Map<string, Introduction>();
  readonly #beat: ReturnType<typeof setInterval>;
  /** Those that have not said who they are, longest silent first. */
  readonly #silent = new Set<Socket>();
  readonly #silentByNetwork = new Map<string, number>();
  /** Those that have, for each account, the oldest first. */
  readonly #knownByAccount = new Map<string, Set<Socket>>();
  #known = 0;
  /** What there is news in, and for which account. It is told a moment later and once for all of it. */
  readonly #news = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: {
    readonly store: ConnectStore;
    readonly proofs: Proofs;
    readonly clock: Clock;
    readonly carrier: CarrierLimits;
    readonly limits?: Partial<RelayLimits>;
    readonly beatMs?: number;
    readonly tally?: Tally;
    /** Told once somebody came, and before somebody goes, so that it hears of the most at once. */
    readonly changes?: (load: RelayLoad) => void;
  }) {
    const tally = options.tally ?? new Tally(options.clock);
    this.#tally = tally;
    this.#changes = options.changes ?? (() => {});
    this.#store = options.store;
    this.#proofs = options.proofs;
    this.#clock = options.clock;
    this.#limits = { ...LIMITS, ...options.limits };
    this.#carrier = new Carrier(options.carrier, undefined, (what, accountId) =>
      tally.count(what, accountId),
    );
    this.#asked = signInSockets(options.clock);
    this.#told = contactMessages(options.clock);
    this.#beat = setInterval(() => {
      for (const { socket } of this.#contacts.values()) this.#tell(socket, { kind: "beat" });
    }, options.beatMs ?? CONNECT_BEAT_MS);
  }

  /** Whether one more socket from a network may open now. */
  hasRoomFor(network: string): boolean {
    return (this.#silentByNetwork.get(network) ?? 0) < this.#limits.silentPerNetwork;
  }

  #tellLoad(): void {
    this.#changes({
      computers: this.#contacts.size,
      connections: this.#connections.size,
      carriedBytes: this.#carrier.total,
    });
  }

  /** How much of this is in use now, and by which accounts. */
  use(): RelayUse {
    const carried = this.#carrier.carried();
    const computers = new Map<string, number>();
    for (const { accountId } of this.#contacts.values()) {
      computers.set(accountId, (computers.get(accountId) ?? 0) + 1);
    }
    return {
      sockets: this.#known,
      mostSockets: this.#limits.known,
      silent: this.#silent.size,
      computers: this.#contacts.size,
      connections: this.#connections.size,
      waitingBytes: this.#carrier.queued,
      carriedBytes: this.#carrier.total,
      accounts: [...this.#knownByAccount].map(([accountId, sockets]) => ({
        accountId,
        sockets: sockets.size,
        computers: computers.get(accountId) ?? 0,
        connections: this.#byAccount.get(accountId)?.size ?? 0,
        carriedBytes: carried.get(accountId) ?? 0,
      })),
    };
  }

  /** What the list says about a computer now. */
  presence(entryId: string): { readonly online: boolean; readonly reachable: boolean } {
    const contact = this.#contacts.get(entryId);
    return { online: contact !== undefined, reachable: contact?.reach.reachable === true };
  }

  handler(): WebSocketHandler<SocketState> {
    return {
      maxPayloadLength: MAX_MESSAGE_BYTES,
      backpressureLimit: MAX_QUEUED_BYTES,
      closeOnBackpressureLimit: true,
      idleTimeout: 90,
      sendPings: true,
      perMessageDeflate: false,
      open: (socket) => {
        this.#silent.add(socket);
        const { network } = socket.data;
        this.#silentByNetwork.set(network, (this.#silentByNetwork.get(network) ?? 0) + 1);
        const [longest] = this.#silent;
        if (longest !== undefined && this.#silent.size > this.#limits.silent) {
          this.#tally.count("silent-ended");
          this.#close(longest, CONNECT_CLOSE.unavailable);
        }
        socket.data.timer = setTimeout(
          () => this.#close(socket, CONNECT_CLOSE.refused),
          HELLO_TIMEOUT_MS,
        );
      },
      message: (socket, message) => this.#message(socket, message),
      drain: ({ data }) => {
        if (data.connection?.line !== undefined) this.#carrier.drained(data.connection.line);
      },
      close: (socket) => this.#closed(socket),
    };
  }

  /**
   * Ends every socket whose right to be open is gone: signed out, its address
   * off the list, the computer no longer listed, or the device unticked.
   */
  sweep(): void {
    const entries = new Map<string, StoredEntry | undefined>();
    const live = (entryId: string): StoredEntry | undefined => {
      if (!entries.has(entryId)) entries.set(entryId, this.#store.entry(entryId));
      return entries.get(entryId);
    };
    for (const [entryId, contact] of this.#contacts) {
      if (live(entryId)?.computer === undefined) this.#close(contact.socket, CONNECT_CLOSE.refused);
    }
    for (const connection of this.#connections.values()) {
      const computer = live(connection.computerEntryId);
      if (computer?.computer === undefined || live(connection.deviceEntryId) === undefined) {
        this.#end(connection, CONNECT_CLOSE.refused);
      }
    }
    this.#carrier.sweep();
  }

  stop(): void {
    clearInterval(this.#beat);
    for (const news of this.#news.values()) clearTimeout(news);
    this.#carrier.stop();
    for (const contact of this.#contacts.values()) {
      this.#close(contact.socket, CONNECT_CLOSE.unavailable);
    }
    for (const connection of this.#connections.values()) {
      this.#end(connection, CONNECT_CLOSE.unavailable);
    }
  }

  /** Every computer of an account that keeps a library here looks whether there is something new. */
  libraryChanged(accountId: string): void {
    this.#changedIn("library", accountId);
  }

  /** The same for each that knows about what people share with each other. */
  sharesChanged(accountId: string): void {
    this.#changedIn("shares", accountId);
  }

  #changedIn(kind: "library" | "shares", accountId: string): void {
    const news = `${kind} ${accountId}`;
    if (this.#news.has(news)) return;
    const tell = () => {
      this.#news.delete(news);
      for (const { accountId: owner, reach, socket } of this.#contacts.values()) {
        if (owner === accountId && reach[kind] === true) this.#tell(socket, { kind });
      }
    };
    this.#news.set(news, setTimeout(tell, NEWS_MS));
  }

  /** What an account's locked files take of its share, beside its connections. */
  spend(accountId: string, bytes: number): Promise<void> {
    return this.#carrier.spend(accountId, bytes);
  }

  count(accountId: string, bytes: number): void {
    this.#carrier.count(accountId, bytes);
  }

  /** Every waiting computer of an account reads its circle again. */
  circleChanged(accountId: string): void {
    for (const { accountId: owner, reach, socket } of this.#contacts.values()) {
      if (owner === accountId && reach.circle === true) this.#tell(socket, { kind: "circle" });
    }
  }

  /**
   * Passes a device's introduction to the computer it names and brings the
   * answer back. Both are signed, and the answer is sealed to the device, so
   * all this can do is lose one.
   */
  introduce(
    accountId: string,
    { identityFingerprint, introduction }: ConnectIntroductionRequest,
  ): Promise<ConnectIntroductionAnswer> {
    const offline = { status: "refused", kind: "offline" } as const;
    const target = this.#store
      .entries(accountId)
      .find(
        ({ computer, entryId, memberKey }) =>
          computer?.hostId === introduction.hostId &&
          memberKey === identityFingerprint &&
          this.#contacts.get(entryId)?.reach.circle === true,
      );
    const contact = target === undefined ? undefined : this.#contacts.get(target.entryId);
    if (target === undefined || contact === undefined) return Promise.resolve(offline);
    let waiting = 0;
    for (const other of this.#introductions.values()) {
      if (other.computerEntryId === target.entryId) waiting += 1;
    }
    if (waiting >= INTRODUCTIONS_PER_COMPUTER) return Promise.resolve(offline);
    const introductionId = randomUUID();
    return new Promise((resolve) => {
      const answered = (answer: ConnectIntroductionAnswer) => {
        clearTimeout(timer);
        this.#introductions.delete(introductionId);
        resolve(answer);
      };
      const timer = setTimeout(() => answered(offline), INTRODUCTION_TIMEOUT_MS);
      this.#introductions.set(introductionId, { computerEntryId: target.entryId, answered });
      this.#tell(contact.socket, { kind: "introduction", introductionId, introduction });
    });
  }

  #tell(socket: Socket, message: ConnectCircleContactMessage | ConnectJoined): void {
    socket.send(JSON.stringify(message));
    if (socket.data.stage === "contact" && socket.getBufferedAmount() > CONTACT_QUEUED_BYTES) {
      this.#close(socket, CONNECT_CLOSE.unavailable);
    }
  }

  /** The socket said who it is, or is gone. */
  #heard(socket: Socket): void {
    if (!this.#silent.delete(socket)) return;
    const { network } = socket.data;
    const left = (this.#silentByNetwork.get(network) ?? 1) - 1;
    if (left > 0) this.#silentByNetwork.set(network, left);
    else this.#silentByNetwork.delete(network);
  }

  /**
   * Whether one that was just let in may stay. Past the limit the account with
   * most gives up its oldest connection, or a contact when it has no other. When
   * that is the account asking, the one that asks is what ends, but a computer
   * in contact is worth more to it than a connection.
   */
  #makesRoomFor(socket: Socket, accountId: string): boolean {
    if (this.#known <= this.#limits.known) return true;
    const own = this.#knownByAccount.get(accountId);
    let most = own;
    let mostId = accountId;
    for (const [id, each] of this.#knownByAccount) {
      if (each.size > (most?.size ?? 0)) [most, mostId] = [each, id];
    }
    const [connection] = this.#byAccount.get(mostId) ?? [];
    this.#tally.count("gave-up-place", mostId);
    if (most === own && (socket.data.connection !== undefined || connection === undefined)) {
      this.#giveUp(socket);
      return false;
    }
    const [oldest] = most ?? [];
    if (connection !== undefined) this.#end(connection, CONNECT_CLOSE.unavailable);
    else if (oldest !== undefined) this.#giveUp(oldest);
    return true;
  }

  /** Ends a socket, with the connection it is an end of. */
  #giveUp(socket: Socket): void {
    const { connection } = socket.data;
    if (connection !== undefined) this.#end(connection, CONNECT_CLOSE.unavailable);
    else this.#close(socket, CONNECT_CLOSE.unavailable);
  }

  #close(socket: Socket, code: number): void {
    if (socket.data.stage === "closed") return;
    socket.close(code);
    this.#closed(socket);
  }

  #end(connection: Connection, code: number): void {
    this.#tellLoad();
    this.#connections.delete(connection.connectionId);
    leave(this.#byComputer, connection.computerEntryId, connection);
    leave(this.#byAccount, connection.accountId, connection);
    if (connection.line !== undefined) this.#carrier.release(connection.line);
    this.#close(connection.device, code);
    if (connection.computer !== undefined) this.#close(connection.computer, code);
  }

  #closed(socket: Socket): void {
    const { data } = socket;
    if (data.stage === "closed") return;
    this.#heard(socket);
    clearTimeout(data.timer);
    data.stage = "closed";
    if (data.accountId !== undefined) {
      leave(this.#knownByAccount, data.accountId, socket);
      this.#known -= 1;
    }
    if (data.entryId !== undefined && this.#contacts.get(data.entryId)?.socket === socket) {
      this.#tellLoad();
      this.#contacts.delete(data.entryId);
      for (const waiting of this.#introductions.values()) {
        if (waiting.computerEntryId === data.entryId) {
          waiting.answered({ status: "refused", kind: "offline" });
        }
      }
    }
    const { connection } = data;
    if (connection === undefined || !this.#connections.has(connection.connectionId)) return;
    if (connection.line !== undefined && this.#carrier.finishes(connection.line, socket)) return;
    this.#end(connection, 1000);
  }

  #message(socket: Socket, message: string | Buffer): void {
    const { data } = socket;
    if (data.stage === "joined") {
      const { connection } = data;
      const other = connection?.device === socket ? connection.computer : connection?.device;
      if (connection?.line !== undefined && other !== undefined) {
        this.#carrier.carry(connection.line, other, message);
      }
      return;
    }
    if (typeof message !== "string") return this.#close(socket, CONNECT_CLOSE.refused);
    if (data.stage === "contact") return this.#fromContact(socket, message);
    // Nothing is expected from a device until its computer has joined.
    if (data.stage !== "hello") return this.#close(socket, CONNECT_CLOSE.refused);
    this.#hello(socket, message);
  }

  #hello(socket: Socket, message: string): void {
    const { data } = socket;
    let body: string;
    let entry: StoredEntry | undefined;
    try {
      const hello = decodeConnectSocketHello(message);
      body = hello.body;
      const checked = this.#proofs.check(
        { proof: hello.proof, method: "GET", path: data.path, body },
        (fingerprint) => this.#store.entryByKey(fingerprint)?.publicKey,
      );
      if (checked.status === "refused") {
        return this.#close(
          socket,
          checked.kind === "clock-differs" ? CONNECT_CLOSE.clockDiffers : CONNECT_CLOSE.refused,
        );
      }
      entry = this.#store.entryByKey(checked.keyFingerprint);
    } catch {
      return this.#close(socket, CONNECT_CLOSE.refused);
    }
    if (entry === undefined) return this.#close(socket, CONNECT_CLOSE.refused);
    this.#store.used(entry);
    clearTimeout(data.timer);
    data.stage = "waiting";
    this.#heard(socket);
    data.accountId = entry.accountId;
    enter(this.#knownByAccount, entry.accountId, socket);
    this.#known += 1;
    // A computer opens one for each that a device asked for, and that one was counted.
    if (data.path !== CONNECT_ROUTES.serve) {
      if (this.#asked.take(entry.entryId) > 0) {
        this.#tally.count("asks-too-often", entry.accountId);
        return this.#close(socket, CONNECT_CLOSE.tooMany);
      }
      data.isKnown();
    }
    try {
      if (data.path === CONNECT_ROUTES.contact) this.#admitContact(socket, entry, body);
      else if (data.path === CONNECT_ROUTES.open) this.#admitDevice(socket, entry, body);
      else this.#admitComputer(socket, entry, body);
    } catch {
      this.#close(socket, CONNECT_CLOSE.refused);
    }
  }

  #admitContact(socket: Socket, entry: StoredEntry, body: string): void {
    const reach = decodeConnectReach(body);
    if (!connectRoleMay(entry.role, "be-listed") || entry.computer === undefined) {
      return this.#close(socket, CONNECT_CLOSE.notAllowed);
    }
    const earlier = this.#contacts.get(entry.entryId);
    this.#contacts.set(entry.entryId, { socket, accountId: entry.accountId, reach });
    socket.data.stage = "contact";
    socket.data.entryId = entry.entryId;
    if (earlier !== undefined) this.#close(earlier.socket, CONNECT_CLOSE.replaced);
    if (!this.#makesRoomFor(socket, entry.accountId)) return;
    this.#tellLoad();
    this.#holdToReach(entry.entryId);
    this.#tell(socket, { kind: "ready" });
  }

  #fromContact(socket: Socket, message: string): void {
    const contact = this.#contacts.get(socket.data.entryId ?? "");
    if (contact === undefined || contact.socket !== socket) return;
    if (this.#told.take(socket.data.entryId ?? "") > 0) {
      this.#tally.count("asks-too-often", contact.accountId);
      return this.#close(socket, CONNECT_CLOSE.tooMany);
    }
    if (message.startsWith('{"kind":"introduced"')) {
      try {
        const { answer, introductionId } = decodeConnectIntroduced(message);
        const waiting = this.#introductions.get(introductionId);
        if (waiting?.computerEntryId === socket.data.entryId) waiting?.answered(answer);
        return;
      } catch {
        return this.#close(socket, CONNECT_CLOSE.refused);
      }
    }
    try {
      contact.reach = decodeConnectReach(message);
    } catch {
      return this.#close(socket, CONNECT_CLOSE.refused);
    }
    this.#holdToReach(socket.data.entryId ?? "");
  }

  /** Ends the open connections of devices the computer no longer lets through. */
  #holdToReach(computerEntryId: string): void {
    const reach = this.#contacts.get(computerEntryId)?.reach;
    if (reach === undefined) return;
    for (const connection of this.#byComputer.get(computerEntryId) ?? []) {
      const ticked = reach.fingerprints.includes(connection.pairingKeyFingerprint);
      if (!reach.reachable || !ticked) this.#end(connection, CONNECT_CLOSE.notAllowed);
    }
  }

  #admitDevice(socket: Socket, entry: StoredEntry, body: string): void {
    const wanted = decodeConnectOpenRequest(body);
    if (!connectRoleMay(entry.role, "open-connection")) {
      return this.#close(socket, CONNECT_CLOSE.notAllowed);
    }
    const computers = this.#store
      .entries(entry.accountId)
      .filter(
        ({ computer }) =>
          computer?.hostId === wanted.hostId &&
          computer.identityFingerprint === wanted.identityFingerprint,
      );
    // A computer signed in twice (an old key left behind) has one entry in contact.
    // Once one showed whose it is, one that only says so never answers for it.
    const shown = computers.filter(({ memberKey }) => memberKey === wanted.identityFingerprint);
    const target = (shown.length > 0 ? shown : computers).find(({ entryId }) =>
      this.#contacts.has(entryId),
    );
    const contact = target === undefined ? undefined : this.#contacts.get(target.entryId);
    if (target === undefined || contact === undefined) {
      return this.#close(socket, CONNECT_CLOSE.offline);
    }
    const { reach } = contact;
    if (!reach.reachable || !reach.fingerprints.includes(wanted.pairingKeyFingerprint)) {
      return this.#close(socket, CONNECT_CLOSE.notAllowed);
    }
    if (
      (this.#byComputer.get(target.entryId)?.size ?? 0) >= CONNECT_CONNECTIONS_PER_COMPUTER ||
      (this.#byAccount.get(entry.accountId)?.size ?? 0) >= this.#limits.connectionsPerAccount
    ) {
      this.#tally.count("too-many-connections", entry.accountId);
      return this.#close(socket, CONNECT_CLOSE.tooMany);
    }
    const connection: Connection = {
      connectionId: randomUUID() as ConnectConnectionId,
      accountId: entry.accountId,
      deviceEntryId: entry.entryId,
      computerEntryId: target.entryId,
      pairingKeyFingerprint: wanted.pairingKeyFingerprint,
      device: socket,
    };
    this.#connections.set(connection.connectionId, connection);
    enter(this.#byComputer, connection.computerEntryId, connection);
    enter(this.#byAccount, connection.accountId, connection);
    socket.data.connection = connection;
    if (!this.#makesRoomFor(socket, entry.accountId)) return;
    this.#tellLoad();
    socket.data.timer = setTimeout(
      () => this.#end(connection, CONNECT_CLOSE.unavailable),
      JOIN_TIMEOUT_MS,
    );
    this.#tell(contact.socket, {
      kind: "connection",
      connectionId: connection.connectionId,
      pairingKeyFingerprint: connection.pairingKeyFingerprint,
    });
  }

  #admitComputer(socket: Socket, entry: StoredEntry, body: string): void {
    const { connectionId } = decodeConnectServeRequest(body);
    const connection = this.#connections.get(connectionId);
    if (
      connection === undefined ||
      connection.computerEntryId !== entry.entryId ||
      connection.computer !== undefined
    ) {
      return this.#close(socket, CONNECT_CLOSE.offline);
    }
    socket.data.isKnown();
    connection.computer = socket;
    socket.data.connection = connection;
    if (!this.#makesRoomFor(socket, entry.accountId)) return;
    connection.line = {
      accountId: connection.accountId,
      ends: [connection.device, socket],
      end: () => this.#end(connection, CONNECT_CLOSE.unavailable),
      finished: () => this.#end(connection, 1000),
    };
    this.#carrier.join(connection.line);
    clearTimeout(connection.device.data.timer);
    for (const end of [connection.device, socket]) {
      end.data.stage = "joined";
      this.#tell(end, { kind: "joined", connectionId: connection.connectionId });
    }
  }

  /** Kept so a long-open connection still counts as using its keys. */
  touch(): void {
    const open = new Set([
      ...this.#contacts.keys(),
      ...[...this.#connections.values()].map(({ deviceEntryId }) => deviceEntryId),
    ]);
    for (const entryId of open) {
      const entry = this.#store.entry(entryId);
      if (entry !== undefined && this.#clock() - entry.lastUsedAt > 60 * 60 * 1000) {
        this.#store.used(entry);
      }
    }
  }
}
