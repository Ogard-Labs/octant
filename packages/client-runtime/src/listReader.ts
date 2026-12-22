import { decodeHostAnswer } from "@octant/contracts";
import {
  LIST_CHANGES_HEADER,
  listChangesSchema,
  type ListChanges,
} from "@octant/contracts/list-changes";
import type { Schema } from "effect";
import { applyListChanges, type ListBaseline, type ListValue } from "./listChanges";
import { productFetchSession, renewProductSessionIfSpent } from "./remoteProductFetch";

interface Entry<T> {
  supported: boolean;
  baseline: ListBaseline<T> | undefined;
  requested: number;
  applied: number;
  pending: number;
  last: T | undefined;
}

// All modes together and the seven nonempty subsets. Keep the exact query
// (including mode order), evicting the least recently requested when needed.
const MAX_QUERIES = 8;

export class ListReader<T extends ListValue> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #schema: Schema.Codec<T, unknown>;
  #decodeChanges?: (input: unknown) => ListChanges<T>;
  readonly #fetch: typeof globalThis.fetch | undefined;
  #session: object | undefined;

  constructor(schema: Schema.Codec<T, unknown>, fetch?: typeof globalThis.fetch) {
    this.#schema = schema;
    this.#fetch = fetch;
  }

  clear(): void {
    this.#entries.clear();
  }

  async navigation(
    url: URL,
    request: (url: string) => Promise<Response>,
    read: (response: Response, decode: (input: unknown) => T) => Promise<T>,
    unavailable: () => Error,
    signal?: AbortSignal,
  ): Promise<T> {
    const previous = this.#session;
    try {
      const renewal = renewProductSessionIfSpent(this.#fetch);
      if (renewal) await renewal;
    } catch {
      // A delayed failure must not clear a replacement session's baseline.
      if (this.#session === previous) this.clear();
      throw unavailable();
    }
    return this.read(
      (changes) => {
        const target = new URL(url);
        if (changes !== undefined) target.searchParams.set("changes", changes);
        return request(target.toString());
      },
      read,
      url.toString(),
      signal,
    );
  }

  async read<R>(
    request: (changes: string | undefined) => Promise<Response>,
    read: (response: Response, decode: (input: unknown) => T) => Promise<R>,
    query = "",
    signal?: AbortSignal,
  ): Promise<R> {
    const session = productFetchSession(this.#fetch);
    if (session !== this.#session) {
      this.clear();
      this.#session = session;
    }
    const entry = this.#entries.get(query) ?? {
      supported: false,
      baseline: undefined,
      requested: 0,
      applied: 0,
      pending: 0,
      last: undefined,
    };
    this.#entries.delete(query);
    this.#entries.set(query, entry);
    if (this.#entries.size > MAX_QUERIES) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
    const current = () =>
      this.#entries.get(query) === entry && productFetchSession(this.#fetch) === session;
    const sequence = ++entry.requested;
    const baseline = entry.baseline;
    let changes = entry.supported ? (baseline?.cursor ?? "start") : undefined;
    entry.pending++;
    try {
      let response = await request(changes);
      if (
        changes !== undefined &&
        response.status === 400 &&
        current() &&
        sequence > entry.applied
      ) {
        await response.body?.cancel().catch(() => undefined);
        changes = undefined;
        response = await request(undefined);
      }
      if (
        current() &&
        (response.status === 401 || response.status === 403 || response.status === 404)
      ) {
        this.clear();
      }
      return await read(response, (body) => {
        if (!current() || signal?.aborted) throw new Error("List read is no longer current.");
        // A second reader can finish first, including while the body is in flight.
        // Never expose a superseded result, even to the caller that started it.
        if (sequence < entry.applied && entry.last !== undefined) return entry.last;

        let value: T;
        if (
          changes !== undefined &&
          typeof body === "object" &&
          body !== null &&
          "kind" in body &&
          (body.kind === "full" || body.kind === "delta")
        ) {
          this.#decodeChanges ??= decodeHostAnswer(listChangesSchema(this.#schema));
          const answer = this.#decodeChanges(body);
          value = applyListChanges(baseline, answer);
          entry.baseline = { cursor: answer.cursor, value };
          entry.supported = true;
        } else {
          value = decodeHostAnswer(this.#schema)(body);
          entry.baseline = undefined;
          entry.supported = response.headers.get(LIST_CHANGES_HEADER) === "1";
        }
        entry.applied = sequence;
        entry.last = value;
        return value;
      });
    } catch (error) {
      // A transient failure on one filter must not cancel another filter's read.
      if (current() && sequence === entry.requested && !signal?.aborted)
        this.#entries.delete(query);
      throw error;
    } finally {
      // Only a negotiated baseline needs to outlive overlapping readers.
      if (--entry.pending === 0) entry.last = undefined;
    }
  }
}
