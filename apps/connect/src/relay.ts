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
import { type Clock, signInSockets, type WindowCounter } from "./limits.ts";
import type { Proofs } from "./proofs.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";

const HELLO_TIMEOUT_MS = 10_000;
const JOIN_TIMEOUT_MS = 10_000;
/** A computer that answers later than this counts as away; the device asks again. */
const INTRODUCTION_TIMEOUT_MS = 15_000;
const INTRODUCTIONS_PER_COMPUTER = 16;
/** Sockets that have not said who they are. Each has ten seconds, so this only bounds a flood. */
const STRANGERS_MAX = 2_000;
/** Larger than any message the ends send; their own windows keep them well below what may queue here. */
const MAX_MESSAGE_BYTES = 128 * 1024;
const MAX_QUEUED_BYTES = 4 * 1024 * 1024;

type SocketPath =
  | typeof CONNECT_ROUTES.contact
  | typeof CONNECT_ROUTES.open
  | typeof CONNECT_ROUTES.serve;

export interface SocketState {
  readonly path: SocketPath;
  /** Says that a sign-in stands behind it, so its network address is not held to it. */
  readonly isKnown: () => void;
  stage: "hello" | "contact" | "waiting" | "joined" | "closed";
  timer?: ReturnType<typeof setTimeout>;
  entryId?: string;
  connection?: Connection;
}

type Socket = ServerWebSocket<SocketState>;

interface Contact {
  readonly socket: Socket;
  readonly accountId: string;
  reach: ConnectReach;
}

interface Connection {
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
  readonly #asked: WindowCounter;
  readonly #contacts = new Map<string, Contact>();
  readonly #connections = new Map<string, Connection>();
  readonly #introductions = new Map<string, Introduction>();
  readonly #beat: ReturnType<typeof setInterval>;
  #strangers = 0;

  constructor(options: {
    readonly store: ConnectStore;
    readonly proofs: Proofs;
    readonly clock: Clock;
    readonly beatMs?: number;
  }) {
    this.#store = options.store;
    this.#proofs = options.proofs;
    this.#clock = options.clock;
    this.#asked = signInSockets(options.clock);
    this.#beat = setInterval(() => {
      for (const { socket } of this.#contacts.values()) this.#tell(socket, { kind: "beat" });
    }, options.beatMs ?? CONNECT_BEAT_MS);
  }

  get full(): boolean {
    return this.#strangers >= STRANGERS_MAX;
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
        this.#strangers += 1;
        socket.data.timer = setTimeout(
          () => this.#close(socket, CONNECT_CLOSE.refused),
          HELLO_TIMEOUT_MS,
        );
      },
      message: (socket, message) => this.#message(socket, message),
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
  }

  stop(): void {
    clearInterval(this.#beat);
    for (const contact of this.#contacts.values()) {
      this.#close(contact.socket, CONNECT_CLOSE.unavailable);
    }
    for (const connection of this.#connections.values()) {
      this.#end(connection, CONNECT_CLOSE.unavailable);
    }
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
  }

  #close(socket: Socket, code: number): void {
    if (socket.data.stage === "closed") return;
    socket.close(code);
    this.#closed(socket);
  }

  #end(connection: Connection, code: number): void {
    this.#connections.delete(connection.connectionId);
    this.#close(connection.device, code);
    if (connection.computer !== undefined) this.#close(connection.computer, code);
  }

  #closed(socket: Socket): void {
    const { data } = socket;
    if (data.stage === "closed") return;
    if (data.stage === "hello") this.#strangers -= 1;
    clearTimeout(data.timer);
    data.stage = "closed";
    if (data.entryId !== undefined && this.#contacts.get(data.entryId)?.socket === socket) {
      this.#contacts.delete(data.entryId);
      for (const waiting of this.#introductions.values()) {
        if (waiting.computerEntryId === data.entryId) {
          waiting.answered({ status: "refused", kind: "offline" });
        }
      }
    }
    if (data.connection !== undefined && this.#connections.has(data.connection.connectionId)) {
      this.#end(data.connection, 1000);
    }
  }

  #message(socket: Socket, message: string | Buffer): void {
    const { data } = socket;
    if (data.stage === "joined") {
      const connection = data.connection;
      const other = connection?.device === socket ? connection.computer : connection?.device;
      if (other === undefined || other.send(message) === 0) {
        if (connection !== undefined) this.#end(connection, CONNECT_CLOSE.unavailable);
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
    this.#strangers -= 1;
    clearTimeout(data.timer);
    data.stage = "waiting";
    // A computer opens one for each that a device asked for, and that one was counted.
    if (data.path !== CONNECT_ROUTES.serve) {
      if (this.#asked.take(entry.entryId) > 0) return this.#close(socket, CONNECT_CLOSE.tooMany);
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
    this.#holdToReach(entry.entryId);
    this.#tell(socket, { kind: "ready" });
  }

  #fromContact(socket: Socket, message: string): void {
    const contact = this.#contacts.get(socket.data.entryId ?? "");
    if (contact === undefined || contact.socket !== socket) return;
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
    for (const connection of this.#connections.values()) {
      if (connection.computerEntryId !== computerEntryId) continue;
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
    let open = 0;
    for (const other of this.#connections.values()) {
      if (other.computerEntryId === target.entryId) open += 1;
    }
    if (open >= CONNECT_CONNECTIONS_PER_COMPUTER) {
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
    socket.data.connection = connection;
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
