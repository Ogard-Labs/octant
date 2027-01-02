import { useCallback, useSyncExternalStore } from "react";
import { Schema } from "effect";
import {
  createPairedCredentialRequestsClient,
  type PairedCredentialRequestsPort,
} from "@octant/client-runtime/paired-credential-requests-client";
import {
  CredentialRequestView,
  type CredentialRequestAnswer,
} from "@octant/contracts/credential-request";
import {
  CredentialRequestCard,
  CredentialRequestResult,
  isSettledCredentialRequest,
  type SelectedManagedBinding,
} from "./CredentialRequestCard";

interface CredentialRequestsInput {
  readonly threadId: string;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  /** A host this device acts as the person on: reads and answers over that session instead. */
  readonly paired?: PairedCredentialRequestsPort | undefined;
}

interface CredentialRequestsState {
  readonly view: CredentialRequestView;
  /** The host could not be reached: what is shown may be out of date. */
  readonly unavailable: boolean;
}

interface CredentialRequestsSource {
  readonly read: (signal: AbortSignal) => Promise<CredentialRequestView>;
  readonly answer: (value: CredentialRequestAnswer) => Promise<boolean>;
  readonly refreshMs: number;
}

const NOTHING: CredentialRequestsState = { view: { requests: [] }, unavailable: false };
const REFRESH_MS = 1_000;
const PAIRED_REFRESH_MS = 2_000;

/**
 * The one-use token cards waiting on the person, in the stack above the
 * composer. Read and answered by this computer's own window or a paired device
 * that acts as the host's person (`paired`).
 */
export function CredentialRequests(props: CredentialRequestsInput) {
  const { view, unavailable } = useCredentialRequests(props);
  // A card the host cannot be reached to answer is not offered; the end of
  // the conversation says it is reconnecting instead. Selected managed account
  // choices stay remembered on the feed across transient reconnects so a
  // disappeared account never silently switches to another binding.
  if (unavailable) return null;
  const answer = (value: CredentialRequestAnswer) => answerRequest(props, value);
  return (
    <>
      {view.requests
        .filter((card) => !isSettledCredentialRequest(card))
        .map((card) => (
          <CredentialRequestCard
            key={card.id}
            card={card}
            answer={answer}
            initialSelectedBinding={selectedBindingOf(props, card.id)}
            onSelectBinding={(selection) => rememberSelectedBinding(props, card.id, selection)}
          />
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

/** One thread's requests, read while anything shows them. */
class CredentialRequestsFeed {
  readonly #source: CredentialRequestsSource;
  readonly #listeners = new Set<() => void>();
  readonly #selectedBindings = new Map<string, SelectedManagedBinding>();
  #state = NOTHING;
  #abort: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(source: CredentialRequestsSource) {
    this.#source = source;
  }

  get state(): CredentialRequestsState {
    return this.#state;
  }

  selectedBindingOf(cardId: string): SelectedManagedBinding | undefined {
    return this.#selectedBindings.get(cardId);
  }

  rememberSelectedBinding(cardId: string, selection: SelectedManagedBinding): void {
    this.#selectedBindings.set(cardId, selection);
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

  async answer(value: CredentialRequestAnswer): Promise<boolean> {
    try {
      return await this.#source.answer(value);
    } finally {
      if (this.#listeners.size > 0) this.#start();
    }
  }

  refreshNow(): void {
    if (this.#listeners.size > 0) this.#start();
  }

  #start(): void {
    this.#abort?.abort();
    clearTimeout(this.#timer);
    const abort = new AbortController();
    this.#abort = abort;
    const refresh = async () => {
      try {
        const view = await this.#source.read(abort.signal);
        if (!abort.signal.aborted) {
          const pendingIds = new Set(
            view.requests
              .filter((card) => !isSettledCredentialRequest(card))
              .map((card) => card.id),
          );
          for (const cardId of this.#selectedBindings.keys()) {
            if (!pendingIds.has(cardId)) this.#selectedBindings.delete(cardId);
          }
          this.#set({ view, unavailable: false });
        }
      } catch {
        if (!abort.signal.aborted) this.#set({ view: this.#state.view, unavailable: true });
      } finally {
        if (!abort.signal.aborted)
          this.#timer = setTimeout(() => void refresh(), this.#source.refreshMs);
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
const pairedKeys = new WeakMap<PairedCredentialRequestsPort, number>();
let pairedPorts = 0;

function keyOf({ threadId, serverUrl, windowCapability, paired }: CredentialRequestsInput): string {
  if (paired === undefined) return JSON.stringify([threadId, serverUrl, windowCapability]);
  let key = pairedKeys.get(paired);
  if (key === undefined) {
    pairedPorts += 1;
    key = pairedPorts;
    pairedKeys.set(paired, key);
  }
  return JSON.stringify([threadId, "paired", key]);
}

function sourceOf(input: CredentialRequestsInput): CredentialRequestsSource | undefined {
  if (input.paired !== undefined) {
    const client = createPairedCredentialRequestsClient(input.paired);
    return {
      read: (signal) => client.read(input.threadId, signal),
      answer: (value) => client.answer(value),
      refreshMs: PAIRED_REFRESH_MS,
    };
  }
  const readUrl = endpoint(input.serverUrl, input.threadId);
  const answerUrl = endpoint(input.serverUrl);
  const { windowCapability } = input;
  if (readUrl === undefined || answerUrl === undefined || windowCapability === undefined) {
    return undefined;
  }
  return {
    read: async (signal) => {
      const response = await fetch(readUrl, {
        headers: { "x-octant-window-capability": windowCapability },
        signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error("unavailable");
      return Schema.decodeUnknownSync(CredentialRequestView)(await response.json());
    },
    answer: async (value) => {
      const response = await fetch(answerUrl, {
        method: "POST",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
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
    },
    refreshMs: REFRESH_MS,
  };
}

function useCredentialRequests(input: CredentialRequestsInput): CredentialRequestsState {
  const { threadId, serverUrl, windowCapability, paired } = input;
  const key = keyOf({ threadId, serverUrl, windowCapability, paired });
  const subscribe = useCallback(
    (listener: () => void) => {
      const existing = feeds.get(key);
      let feed: CredentialRequestsFeed;
      if (existing !== undefined) {
        feed = existing;
      } else {
        const source = sourceOf({ threadId, serverUrl, windowCapability, paired });
        if (source === undefined) return () => undefined;
        feed = new CredentialRequestsFeed(source);
      }
      feeds.set(key, feed);
      const leave = feed.subscribe(listener);
      return () => {
        if (leave()) feeds.delete(key);
      };
    },
    [key, paired, serverUrl, threadId, windowCapability],
  );
  return useSyncExternalStore(subscribe, () => feeds.get(key)?.state ?? NOTHING);
}

async function answerRequest(
  input: CredentialRequestsInput,
  value: CredentialRequestAnswer,
): Promise<boolean> {
  const existing = feeds.get(keyOf(input));
  if (existing !== undefined) return existing.answer(value);
  const source = sourceOf(input);
  return source === undefined ? false : source.answer(value);
}

/** Triggers an immediate refresh of the thread's credential card feed after starting one. */
export function refreshCredentialRequests(input: CredentialRequestsInput): void {
  feeds.get(keyOf(input))?.refreshNow();
}

function selectedBindingOf(
  input: CredentialRequestsInput,
  cardId: string,
): SelectedManagedBinding | undefined {
  return feeds.get(keyOf(input))?.selectedBindingOf(cardId);
}

function rememberSelectedBinding(
  input: CredentialRequestsInput,
  cardId: string,
  selection: SelectedManagedBinding,
): void {
  feeds.get(keyOf(input))?.rememberSelectedBinding(cardId, selection);
}

/**
 * Builds a loopback credential-requests port authenticated with this window's
 * capability, for hosted Chat surfaces (such as Navigator and Side Chat) that
 * intentionally do not receive the full loopback `serverUrl`.
 */
export function createLocalCredentialRequestsPort(
  serverUrl: string | undefined,
  windowCapability: string | undefined,
): PairedCredentialRequestsPort | undefined {
  if (serverUrl === undefined || windowCapability === undefined) return undefined;
  try {
    const parsed = new URL(serverUrl);
    if (
      parsed.protocol !== "http:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)
    ) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return {
    baseUrl: serverUrl,
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("x-octant-window-capability", windowCapability);
      return globalThis.fetch(input, { ...init, headers });
    },
  };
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
