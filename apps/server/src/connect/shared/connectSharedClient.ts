// What this computer asks Octant Connect about artifacts that people share
// with each other. Every answer is untrusted until it reads as one of the
// shapes below, and what a book or a file says is judged elsewhere.

import {
  CONNECT_SHARED_MAX_FILE_BYTES,
  type ConnectSharedSeal,
  type ConnectSharedStatement,
} from "@octant/contracts/connect-shared";
import {
  CONNECT_SHARED_ROUTES,
  decodeConnectInvitationFound,
  decodeConnectSharedBookPart,
  decodeConnectSharedOutcome,
  decodeConnectSharedPeople,
  decodeConnectShares,
  type ConnectInvitationFound,
  type ConnectInvitationRequest,
  type ConnectSharedAddRequest,
  type ConnectSharedBookPart,
  type ConnectSharedNotTakenWhy,
  type ConnectShares,
} from "@octant/contracts/connect-shared-store";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import type { ConnectReply } from "@octant/domain";
import { ConnectAsker, connectJson, type ConnectAsk, type ConnectRequest } from "../connectAsker";
import type { SharedLockedFile } from "./connectSharedFiles";

/** What came of something that the service was asked to do. */
export type SharedOutcome =
  | { readonly status: "done" }
  | { readonly status: "not-taken"; readonly why: ConnectSharedNotTakenWhy }
  | { readonly status: "refused"; readonly kind: ConnectHostRefusalKind };
export type SharedBookPart = Exclude<ConnectSharedBookPart, { readonly status: "refused" }>;

const MIB = 1024 * 1024;
/** 20,000 shares, and 50 invitations with all of their answers. */
const MOST_STATE_BYTES = 32 * MIB;
/** About one, and an entry of the largest size with a seal from everybody after that. */
const MOST_BOOK_BYTES = 8 * MIB;
const MOST_PEOPLE_BYTES = 32 * MIB;

const refused = (kind: ConnectHostRefusalKind) => ({ status: "refused", kind }) as const;

export class ConnectSharedClient {
  readonly #asker: ConnectAsker;

  constructor(options: {
    readonly ask: ConnectAsk;
    readonly wait?: (ms: number) => Promise<void>;
  }) {
    this.#asker = new ConnectAsker(options);
  }

  async state(): Promise<ConnectReply<ConnectShares>> {
    const path = CONNECT_SHARED_ROUTES.shares;
    return await this.#asker.json({ method: "GET", path }, decodeConnectShares, {
      mostBytes: MOST_STATE_BYTES,
    });
  }

  async circle(): Promise<ConnectReply<ReadonlyArray<ConnectCircleEntry>>> {
    return await this.#asker.circle();
  }

  async setCard(statement: ConnectSharedStatement): Promise<SharedOutcome> {
    const path = CONNECT_SHARED_ROUTES.card;
    return await this.#do({ method: "PUT", path, body: connectJson(statement) });
  }

  // A book.

  /** The entries past a place, as many as come at a time. */
  async book(share: string, after: number): Promise<ConnectReply<SharedBookPart>> {
    const path = `${CONNECT_SHARED_ROUTES.book}?share=${share}&after=${String(after)}`;
    const reply = await this.#asker.json({ method: "GET", path }, decodeConnectSharedBookPart, {
      mostBytes: MOST_BOOK_BYTES,
    });
    if (reply.status === "refused") return reply;
    const { value } = reply;
    return value.status === "refused" ? refused(value.kind) : { status: "ok", value };
  }

  async add(request: ConnectSharedAddRequest): Promise<SharedOutcome> {
    const path = CONNECT_SHARED_ROUTES.book;
    return await this.#do({ method: "POST", path, body: connectJson(request) });
  }

  /** The addresses of those that this person may know by theirs, by their numbers. */
  async people(share: string): Promise<ConnectReply<ReadonlyMap<number, string>>> {
    const path = `${CONNECT_SHARED_ROUTES.people}?share=${share}`;
    const reply = await this.#asker.json({ method: "GET", path }, decodeConnectSharedPeople, {
      mostBytes: MOST_PEOPLE_BYTES,
    });
    if (reply.status === "refused") return reply;
    const { value } = reply;
    if (value.status === "refused") return refused(value.kind);
    const people = value.people.map(({ address, person }) => [person, address] as const);
    return { status: "ok", value: new Map(people) };
  }

  // Files.

  async file(share: string, digest: string): Promise<ConnectReply<Buffer>> {
    const path = `${CONNECT_SHARED_ROUTES.file}?share=${share}&file=${digest}`;
    return await this.#asker.bytes(path, CONNECT_SHARED_MAX_FILE_BYTES);
  }

  async sendFile(
    share: string,
    { data, digest }: SharedLockedFile,
    goesOn?: () => boolean,
  ): Promise<SharedOutcome> {
    const path = `${CONNECT_SHARED_ROUTES.file}?share=${share}&file=${digest}`;
    return await this.#do({ method: "PUT", path, body: new Uint8Array(data) }, goesOn);
  }

  // Seals.

  /** None of those that this computer was handed opens to the present key. */
  async askSeal(share: string, key: number): Promise<SharedOutcome> {
    const path = CONNECT_SHARED_ROUTES.seal;
    return await this.#do({ method: "POST", path, body: connectJson({ share, key }) });
  }

  /** The present key once more, for a card that asked for it. */
  async seal(share: string, seal: ConnectSharedSeal): Promise<SharedOutcome> {
    const path = CONNECT_SHARED_ROUTES.seal;
    return await this.#do({ method: "PUT", path, body: connectJson({ share, seal }) });
  }

  // Invitations.

  async invite(request: ConnectInvitationRequest): Promise<SharedOutcome> {
    const path = CONNECT_SHARED_ROUTES.invitation;
    return await this.#do({ method: "PUT", path, body: connectJson(request) });
  }

  async takeBack(invitation: string): Promise<SharedOutcome> {
    const path = `${CONNECT_SHARED_ROUTES.invitation}?name=${invitation}`;
    return await this.#do({ method: "DELETE", path });
  }

  async invitation(
    invitation: string,
  ): Promise<ConnectReply<Extract<ConnectInvitationFound, { readonly status: "ok" }>>> {
    const path = `${CONNECT_SHARED_ROUTES.invitation}?name=${invitation}`;
    const reply = await this.#asker.json({ method: "GET", path }, decodeConnectInvitationFound);
    if (reply.status === "refused") return reply;
    const { value } = reply;
    return value.status === "refused" ? refused(value.kind) : { status: "ok", value };
  }

  /** `answer` is locked. */
  async answer(invitation: string, answer: string): Promise<SharedOutcome> {
    const path = CONNECT_SHARED_ROUTES.answer;
    return await this.#do({ method: "POST", path, body: connectJson({ invitation, answer }) });
  }

  /** A no to whoever gave the answer with this digest. */
  async refuse(invitation: string, answer: string): Promise<SharedOutcome> {
    const path = `${CONNECT_SHARED_ROUTES.answer}?name=${invitation}&answer=${answer}`;
    return await this.#do({ method: "DELETE", path });
  }

  /** The service itself stops it, or takes note that this person wants to be out. */
  async stop(share: string): Promise<SharedOutcome> {
    const path = CONNECT_SHARED_ROUTES.stop;
    return await this.#do({ method: "POST", path, body: connectJson({ share }) });
  }

  async #do(request: ConnectRequest, goesOn: () => boolean = () => true): Promise<SharedOutcome> {
    const reply = await this.#asker.json(request, decodeConnectSharedOutcome, { goesOn });
    return reply.status === "refused" ? reply : reply.value;
  }
}
