import { useCallback, useSyncExternalStore } from "react";
import {
  createPairedThreadSecretsClient,
  type PairedThreadSecretsPort,
} from "@octant/client-runtime/paired-thread-secrets-client";
import {
  createThreadSecretsClient,
  type ThreadSecretAction,
  type ThreadSecretReply,
  type ThreadSecretsClient,
} from "@octant/client-runtime/thread-secrets-client";
import type {
  SecretStoreBrowseResult,
  SecretStoreBrowseStep,
} from "@octant/contracts/secret-stores";
import type { ThreadSecretsView } from "@octant/contracts/thread-secrets";
import { waitUntilDocumentVisible } from "../polling/documentVisibility";

const REFRESH_MS = 1_000;
/** As often as the phone reads them: each read is a request over the device's session. */
const PAIRED_REFRESH_MS = 2_000;
const LONGEST_RETRY_MS = 15_000;

export interface ThreadSecretsState {
  readonly view: ThreadSecretsView;
  /** The host could not be reached: what is shown may be out of date. */
  readonly unavailable: boolean;
}

const NOTHING: ThreadSecretsState = { view: { requests: [], active: [] }, unavailable: false };

/** Where a thread's secrets are read and answered: this window's own host, or a host this device acts as the person on. */
interface ThreadSecretsSource {
  readonly read: ThreadSecretsClient["read"];
  readonly execute: ThreadSecretsClient["execute"];
  /** Absent on a device: a linked store's names stay with its computer. */
  readonly browse: ThreadSecretsClient["browse"] | undefined;
  readonly refreshMs: number;
}

/** One thread's secrets, read once for every surface that shows them. */
class ThreadSecretsFeed {
  readonly #client: ThreadSecretsSource;
  readonly #threadId: string;
  readonly #listeners = new Set<() => void>();
  #state = NOTHING;
  #abort: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #wait: number;

  constructor(client: ThreadSecretsSource, threadId: string) {
    this.#client = client;
    this.#threadId = threadId;
    this.#wait = client.refreshMs;
  }

  get state(): ThreadSecretsState {
    return this.#state;
  }

  /** The last listener to leave ends the reading; whether it was the last. */
  subscribe(listener: () => void): () => boolean {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) this.#refresh();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0) return false;
      this.#stop();
      return true;
    };
  }

  async execute(command: ThreadSecretAction): Promise<ThreadSecretReply> {
    try {
      return await this.#client.execute(command);
    } finally {
      if (this.#listeners.size > 0) this.#refresh();
    }
  }

  async browse(
    requestId: string,
    step: SecretStoreBrowseStep,
    signal: AbortSignal,
  ): Promise<SecretStoreBrowseResult> {
    const browse = this.#client.browse;
    return browse === undefined
      ? { status: "unavailable" }
      : browse({ threadId: this.#threadId, requestId, step }, signal);
  }

  #stop(): void {
    this.#abort?.abort();
    this.#abort = undefined;
    clearTimeout(this.#timer);
  }

  #refresh(): void {
    this.#stop();
    const abort = new AbortController();
    this.#abort = abort;
    void this.#read(abort.signal).then(() => {
      if (!abort.signal.aborted) this.#timer = setTimeout(() => this.#refresh(), this.#wait);
    });
  }

  async #read(signal: AbortSignal): Promise<void> {
    await waitUntilDocumentVisible(signal);
    if (signal.aborted) return;
    try {
      const view = await this.#client.read(this.#threadId, signal);
      if (signal.aborted) return;
      this.#wait = this.#client.refreshMs;
      this.#set({ view, unavailable: false });
    } catch {
      if (signal.aborted) return;
      this.#wait = Math.min(this.#wait * 2, LONGEST_RETRY_MS);
      this.#set({ view: this.#state.view, unavailable: true });
    }
  }

  #set(state: ThreadSecretsState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}

const feeds = new Map<string, ThreadSecretsFeed>();

export interface ThreadSecretsPort extends ThreadSecretsState {
  readonly send: (command: ThreadSecretAction) => Promise<ThreadSecretReply>;
  /** Names in the store linked on this computer, for one waiting card; absent on a device. */
  readonly browse:
    | ((
        requestId: string,
        step: SecretStoreBrowseStep,
        signal: AbortSignal,
      ) => Promise<SecretStoreBrowseResult>)
    | undefined;
}

export interface ThreadSecretsInput {
  readonly threadId: string;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  /** A host this device acts as the person on: its cards are read and answered there instead. */
  readonly paired?: PairedThreadSecretsPort | undefined;
}

/** One thread's secret cards and active secrets, from this window's own host or a paired one. */
export function useThreadSecrets(input: ThreadSecretsInput): ThreadSecretsPort {
  const { threadId, serverUrl, windowCapability, paired } = input;
  const subscribe = useCallback(
    (listener: () => void) => {
      const feed = feedOf({ threadId, serverUrl, windowCapability, paired });
      if (feed === undefined) return () => undefined;
      const { key, value } = feed;
      feeds.set(key, value);
      const leave = value.subscribe(listener);
      return () => {
        if (leave()) feeds.delete(key);
      };
    },
    [threadId, serverUrl, windowCapability, paired],
  );
  const state = useSyncExternalStore(
    subscribe,
    () => feeds.get(keyOf({ threadId, serverUrl, windowCapability, paired }))?.state ?? NOTHING,
  );
  const current = () => feedOf({ threadId, serverUrl, windowCapability, paired });
  const send = async (command: ThreadSecretAction): Promise<ThreadSecretReply> => {
    const feed = current();
    return feed === undefined ? { status: "gone" } : feed.value.execute(command);
  };
  const browse: ThreadSecretsPort["browse"] =
    paired !== undefined
      ? undefined
      : async (requestId, step, signal) => {
          const feed = current();
          return feed === undefined
            ? { status: "unavailable" }
            : feed.value.browse(requestId, step, signal);
        };
  return { ...state, send, browse };
}

// A session's port has no address to key by, so each is told apart by itself.
const pairedKeys = new WeakMap<PairedThreadSecretsPort, number>();
let pairedClients = 0;

function keyOf({ threadId, serverUrl, windowCapability, paired }: ThreadSecretsInput): string {
  if (paired === undefined) return JSON.stringify([threadId, serverUrl, windowCapability]);
  let key = pairedKeys.get(paired);
  if (key === undefined) {
    pairedClients += 1;
    key = pairedClients;
    pairedKeys.set(paired, key);
  }
  return JSON.stringify([threadId, "paired", key]);
}

function feedOf(
  input: ThreadSecretsInput,
): { readonly key: string; readonly value: ThreadSecretsFeed } | undefined {
  const { threadId, serverUrl, windowCapability, paired } = input;
  const key = keyOf(input);
  const value = feeds.get(key);
  if (value !== undefined) return { key, value };
  if (paired !== undefined)
    return { key, value: new ThreadSecretsFeed(pairedSource(paired), threadId) };
  if (serverUrl === undefined || windowCapability === undefined) return undefined;
  try {
    const client = createThreadSecretsClient({
      baseUrl: serverUrl,
      windowCapability,
      fetch: (...request) => globalThis.fetch(...request),
    });
    return { key, value: new ThreadSecretsFeed({ ...client, refreshMs: REFRESH_MS }, threadId) };
  } catch {
    return undefined;
  }
}

/**
 * A device answers a card and does nothing else here: revoking and forgetting
 * stay with the host's own window, and the host's path for a device takes
 * neither. Built here rather than with the session's other clients, so a first
 * load carries none of it.
 */
function pairedSource(port: PairedThreadSecretsPort): ThreadSecretsSource {
  const client = createPairedThreadSecretsClient(port);
  return {
    read: client.read,
    execute: async (command) =>
      command.kind === "answer"
        ? client.answer(command.threadId, command.answer)
        : { status: "not-taken" },
    browse: undefined,
    refreshMs: PAIRED_REFRESH_MS,
  };
}
