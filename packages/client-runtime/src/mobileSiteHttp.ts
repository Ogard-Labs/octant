// HTTP/1.1 as the phone's site forwarder reads it from its loopback port. The
// native module hands over bytes and parses nothing, so every rule about what
// a request may look like is here. The only client meant to reach it is the
// app's own web view, so anything unusual is refused rather than guessed at:
// a request two parsers could read differently never gets further.

import type { RemoteServerRelayHeader } from "@octant/domain";
import { latin1Bytes, latin1Text } from "./latin1";

/** One connection to the loopback port, as the platform's module gives it. */
export interface LoopbackSocket {
  /** The next bytes; undefined once the other end finished or the connection is gone. */
  readonly read: () => Promise<Uint8Array | undefined>;
  /** Answers once the connection took the bytes, and false when it is gone. */
  readonly write: (bytes: Uint8Array) => Promise<boolean>;
  /** Closes once what was written has left. */
  readonly end: () => void;
  /** Drops the connection at once, whatever is still unsent. */
  readonly close: () => void;
}

export interface LoopbackRequestHead {
  readonly method: string;
  /** The path and query as the request line names them. */
  readonly target: string;
  readonly headers: ReadonlyArray<RemoteServerRelayHeader>;
}

export type LoopbackHeadRead =
  | { readonly status: "read"; readonly head: LoopbackRequestHead }
  /** Not a request this port answers; `code` is the status that says so. */
  | { readonly status: "refused"; readonly code: 400 | 414 | 431 | 501 | 505 }
  /** The connection ended before a whole request came. */
  | { readonly status: "gone" };

export type LoopbackBodyRead =
  | { readonly status: "read"; readonly body: Uint8Array }
  | { readonly status: "refused"; readonly code: 400 | 413 }
  | { readonly status: "gone" };

/** The most a request line and its headers may hold. */
export const LOOPBACK_MAX_HEAD_BYTES = 64 * 1024;
const MAX_TARGET_LENGTH = 16 * 1024;
const MAX_HEADERS = 128;
const METHOD = /^[A-Z][A-Z0-9-]{0,15}$/;
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Everything but the control characters a header value may never carry. */
// eslint-disable-next-line no-control-regex
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;
const TARGET = /^\/[\x21-\x7e]*$/;

/** One value a header may have; undefined when it is absent, or named more than once. */
export function onlyHeader(head: LoopbackRequestHead, name: string): string | undefined {
  const values = head.headers.filter(([each]) => each === name);
  return values.length === 1 ? values[0]?.[1] : undefined;
}

/** Reads one request from a loopback connection: its head, then its body when it is wanted. */
export class LoopbackRequestReader {
  readonly #socket: LoopbackSocket;
  #held: Uint8Array = new Uint8Array(0);

  constructor(socket: LoopbackSocket) {
    this.#socket = socket;
  }

  /** Bytes that came after the request: the start of a socket the page switched to. */
  takeRest(): Uint8Array {
    const rest = this.#held;
    this.#held = new Uint8Array(0);
    return rest;
  }

  async #more(): Promise<boolean> {
    const next = await this.#socket.read();
    if (next === undefined) return false;
    const joined = new Uint8Array(this.#held.byteLength + next.byteLength);
    joined.set(this.#held, 0);
    joined.set(next, this.#held.byteLength);
    this.#held = joined;
    return true;
  }

  #take(count: number): Uint8Array {
    const taken = this.#held.slice(0, count);
    this.#held = this.#held.subarray(count);
    return taken;
  }

  async head(): Promise<LoopbackHeadRead> {
    let end = -1;
    let searched = 0;
    for (;;) {
      end = endOfHead(this.#held, searched);
      if (end >= 0) break;
      if (this.#held.byteLength > LOOPBACK_MAX_HEAD_BYTES) return { status: "refused", code: 431 };
      searched = Math.max(0, this.#held.byteLength - 3);
      if (!(await this.#more())) return { status: "gone" };
    }
    if (end > LOOPBACK_MAX_HEAD_BYTES) return { status: "refused", code: 431 };
    const text = latin1Text(this.#take(end));
    this.#take(4);
    return readHead(text);
  }

  /** The body the head announced, whole, up to `limit` bytes. */
  async body(head: LoopbackRequestHead, limit: number): Promise<LoopbackBodyRead> {
    const plan = bodyPlan(head);
    if (plan.kind === "invalid") return { status: "refused", code: 400 };
    if (plan.kind === "length") {
      if (plan.bytes > limit) return { status: "refused", code: 413 };
      if (!(await this.#holds(plan.bytes))) return { status: "gone" };
      return { status: "read", body: this.#take(plan.bytes) };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const size = await this.#line(1024);
      if (size === undefined) return { status: "gone" };
      const digits = /^([0-9A-Fa-f]{1,8})(?:;.*)?$/.exec(size)?.[1];
      if (digits === undefined) return { status: "refused", code: 400 };
      const bytes = Number.parseInt(digits, 16);
      if (bytes === 0) break;
      total += bytes;
      if (total > limit) return { status: "refused", code: 413 };
      if (!(await this.#holds(bytes + 2))) return { status: "gone" };
      chunks.push(this.#take(bytes));
      const end = this.#take(2);
      if (end[0] !== 13 || end[1] !== 10) return { status: "refused", code: 400 };
    }
    for (;;) {
      const trailer = await this.#line(LOOPBACK_MAX_HEAD_BYTES);
      if (trailer === undefined) return { status: "gone" };
      if (trailer === "") break;
    }
    return { status: "read", body: joinBytes(chunks, total) };
  }

  async #holds(count: number): Promise<boolean> {
    if (this.#held.byteLength >= count) return true;
    // Joined once, so a large upload is not copied again for every read.
    const parts = [this.#held];
    let total = this.#held.byteLength;
    while (total < count) {
      const next = await this.#socket.read();
      if (next === undefined) return false;
      parts.push(next);
      total += next.byteLength;
    }
    this.#held = joinBytes(parts, total);
    return true;
  }

  async #line(limit: number): Promise<string | undefined> {
    for (;;) {
      for (let at = 0; at + 1 < this.#held.byteLength; at += 1) {
        if (this.#held[at] !== 13 || this.#held[at + 1] !== 10) continue;
        const line = latin1Text(this.#take(at));
        this.#take(2);
        return line;
      }
      if (this.#held.byteLength > limit || !(await this.#more())) return undefined;
    }
  }
}

/** A reply's status line and headers as bytes. A line break in one would end the head early, so it throws. */
export function loopbackResponseHead(
  code: number,
  headers: ReadonlyArray<RemoteServerRelayHeader>,
): Uint8Array {
  const lines = [`HTTP/1.1 ${String(code)} ${REASONS[code] ?? "Status"}`];
  for (const [name, value] of headers) {
    // oxlint-disable-next-line no-control-regex -- a header value refuses what would end its line.
    if (!TOKEN.test(name) || /[\r\n\0]/.test(value)) {
      throw new TypeError("A reply's header cannot be written.");
    }
    lines.push(`${name}: ${value}`);
  }
  return latin1Bytes(`${lines.join("\r\n")}\r\n\r\n`);
}

/** Only the ones a forwarder writes itself or a page commonly gets; a browser reads none of them. */
const REASONS: Readonly<Record<number, string>> = {
  101: "Switching Protocols",
  200: "OK",
  204: "No Content",
  206: "Partial Content",
  301: "Moved Permanently",
  302: "Found",
  303: "See Other",
  304: "Not Modified",
  307: "Temporary Redirect",
  308: "Permanent Redirect",
  400: "Bad Request",
  403: "Forbidden",
  404: "Not Found",
  410: "Gone",
  413: "Content Too Large",
  414: "URI Too Long",
  431: "Request Header Fields Too Large",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  505: "HTTP Version Not Supported",
};

function readHead(text: string): LoopbackHeadRead {
  const [requestLine = "", ...lines] = text.split("\r\n");
  const [method = "", target = "", version = "", ...extra] = requestLine.split(" ");
  if (extra.length > 0 || !METHOD.test(method)) return { status: "refused", code: 400 };
  if (target.length > MAX_TARGET_LENGTH) return { status: "refused", code: 414 };
  if (version !== "HTTP/1.1") {
    return { status: "refused", code: /^HTTP\/\d/.test(version) ? 505 : 400 };
  }
  // Only a path on this server: never `*`, and never a whole address as a proxy takes it.
  if (!TARGET.test(target) || target.startsWith("//") || target.includes("#")) {
    return { status: "refused", code: 400 };
  }
  if (lines.length > MAX_HEADERS) return { status: "refused", code: 431 };
  const headers: RemoteServerRelayHeader[] = [];
  for (const line of lines) {
    const colon = line.indexOf(":");
    const name = line.slice(0, Math.max(0, colon));
    const value = trimBlanks(line.slice(colon + 1));
    // A folded line starts with a space, so its name is no token.
    if (colon <= 0 || !TOKEN.test(name) || !HEADER_VALUE.test(value)) {
      return { status: "refused", code: 400 };
    }
    headers.push([name.toLowerCase(), value]);
  }
  const head: LoopbackRequestHead = { method, target, headers };
  if (onlyHeader(head, "host") === undefined) return { status: "refused", code: 400 };
  if (bodyPlan(head).kind === "invalid") return { status: "refused", code: 400 };
  return { status: "read", head };
}

/** Steps in from each end: a pattern would take minutes over a long run of blanks. */
function trimBlanks(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isBlank(text.charCodeAt(start))) start += 1;
  while (end > start && isBlank(text.charCodeAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

const isBlank = (code: number): boolean => code === 9 || code === 32;

type BodyPlan =
  | { readonly kind: "length"; readonly bytes: number }
  | { readonly kind: "chunked" }
  | { readonly kind: "invalid" };

/** How long the body is. Two answers to that are how requests get smuggled, so they are none. */
function bodyPlan(head: LoopbackRequestHead): BodyPlan {
  const lengths = head.headers.filter(([name]) => name === "content-length");
  const encodings = head.headers.filter(([name]) => name === "transfer-encoding");
  if (encodings.length > 0) {
    return encodings.length === 1 &&
      lengths.length === 0 &&
      encodings[0]?.[1].toLowerCase() === "chunked"
      ? { kind: "chunked" }
      : { kind: "invalid" };
  }
  if (lengths.length === 0) return { kind: "length", bytes: 0 };
  const text = lengths[0]?.[1] ?? "";
  return lengths.length === 1 && /^[0-9]{1,15}$/.test(text)
    ? { kind: "length", bytes: Number(text) }
    : { kind: "invalid" };
}

function endOfHead(bytes: Uint8Array, from: number): number {
  for (let at = bytes.indexOf(13, from); at >= 0; at = bytes.indexOf(13, at + 1)) {
    if (bytes[at + 1] === 10 && bytes[at + 2] === 13 && bytes[at + 3] === 10) return at;
  }
  return -1;
}

function joinBytes(parts: ReadonlyArray<Uint8Array>, total: number): Uint8Array {
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}
