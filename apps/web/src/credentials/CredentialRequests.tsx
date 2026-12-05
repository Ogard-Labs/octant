import { useCallback, useSyncExternalStore } from "react";
import { Schema } from "effect";
import {
  CredentialRequestView,
  type CredentialRequestAnswer,
} from "@octant/contracts/credential-request";
import {
  CredentialRequestCard,
  CredentialRequestResult,
  isSettledCredentialRequest,
} from "./CredentialRequestCard";

interface CredentialRequestsInput {
  readonly threadId: string;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
}

interface CredentialRequestsState {
  readonly view: CredentialRequestView;
  /** The host could not be reached: what is shown may be out of date. */
  readonly unavailable: boolean;
}

const NOTHING: CredentialRequestsState = { view: { requests: [] }, unavailable: false };
const REFRESH_MS = 1_000;

/**
 * The one-use token cards waiting on the person, in the stack above the
 * composer. Only this computer's own window reads or answers them.
 */
export function CredentialRequests(props: CredentialRequestsInput) {
  const { view, unavailable } = useCredentialRequests(props);
  // A card the host cannot be reached to answer is not offered; the end of
  // the conversation says it is reconnecting instead.
  if (unavailable) return null;
  const answer = (value: CredentialRequestAnswer) => answerRequest(props, value);
  return (
    <>
      {view.requests
        .filter((card) => !isSettledCredentialRequest(card))
        .map((card) => (
          <CredentialRequestCard key={card.id} card={card} answer={answer} />
        ))}
    </>
  );
}

/**
 * What became of the answered requests, at the end of the conversation, where
 * the host keeps them until a new request or their expiry. Read from the same
 * feed as the cards, so the host is asked once for both.
 */
export function CredentialRequestResults(props: CredentialRequestsInput) {
  const { view, unavailable } = useCredentialRequests(props);
  const settled = view.requests.filter(isSettledCredentialRequest);
  if (view.requests.length === 0 || (!unavailable && settled.length === 0)) return null;
  return (
    <div className="thread-column credential-requests" aria-label="Credential requests">
      {unavailable ? (
        <p role="status">Credential request status is unavailable. Reconnecting…</p>
      ) : (
        settled.map((card) => <CredentialRequestResult key={card.id} card={card} />)
      )}
    </div>
  );
}

/** One thread's requests, read once a second while anything shows them. */
class CredentialRequestsFeed {
  readonly #url: string;
  readonly #windowCapability: string;
  readonly #listeners = new Set<() => void>();
  #state = NOTHING;
  #abort: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(url: string, windowCapability: string) {
    this.#url = url;
    this.#windowCapability = windowCapability;
  }

  get state(): CredentialRequestsState {
    return this.#state;
  }

  /** The last listener to leave ends the reading; whether it was the last. */
  subscribe(listener: () => void): () => boolean {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) this.#start();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0) return false;
      this.#abort?.abort();
      clearTimeout(this.#timer);
      return true;
    };
  }

  #start(): void {
    const abort = new AbortController();
    this.#abort = abort;
    const refresh = async () => {
      try {
        const response = await fetch(this.#url, {
          headers: { "x-octant-window-capability": this.#windowCapability },
          signal: abort.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("unavailable");
        const view = Schema.decodeUnknownSync(CredentialRequestView)(await response.json());
        if (!abort.signal.aborted) this.#set({ view, unavailable: false });
      } catch {
        if (!abort.signal.aborted) this.#set({ view: this.#state.view, unavailable: true });
      } finally {
        if (!abort.signal.aborted) this.#timer = setTimeout(() => void refresh(), REFRESH_MS);
      }
    };
    void refresh();
  }

  #set(state: CredentialRequestsState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}

const feeds = new Map<string, CredentialRequestsFeed>();

function useCredentialRequests(input: CredentialRequestsInput): CredentialRequestsState {
  const { threadId, serverUrl, windowCapability } = input;
  const key = JSON.stringify([threadId, serverUrl, windowCapability]);
  const subscribe = useCallback(
    (listener: () => void) => {
      const url = endpoint(serverUrl, threadId);
      if (url === undefined || windowCapability === undefined) return () => undefined;
      const feed = feeds.get(key) ?? new CredentialRequestsFeed(url, windowCapability);
      feeds.set(key, feed);
      const leave = feed.subscribe(listener);
      return () => {
        if (leave()) feeds.delete(key);
      };
    },
    [key, serverUrl, threadId, windowCapability],
  );
  return useSyncExternalStore(subscribe, () => feeds.get(key)?.state ?? NOTHING);
}

async function answerRequest(
  input: CredentialRequestsInput,
  value: CredentialRequestAnswer,
): Promise<boolean> {
  const url = endpoint(input.serverUrl);
  if (url === undefined || input.windowCapability === undefined) return false;
  const response = await fetch(url, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      "x-octant-window-capability": input.windowCapability,
    },
    body: JSON.stringify(value),
  });
  const body: unknown = await response.json();
  return (
    response.ok &&
    typeof body === "object" &&
    body !== null &&
    "status" in body &&
    body.status === "accepted"
  );
}

function endpoint(serverUrl: string | undefined, threadId?: string): string | undefined {
  if (serverUrl === undefined) return undefined;
  try {
    const url = new URL("/api/credential-requests", serverUrl);
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      return undefined;
    if (threadId !== undefined) url.searchParams.set("threadId", threadId);
    return url.toString();
  } catch {
    return undefined;
  }
}
