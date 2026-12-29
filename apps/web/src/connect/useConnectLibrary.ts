import { connectLibraryRefusalWords } from "@octant/client-runtime/connect-library-words";
import {
  decodeConnectLibraryHostAnswer,
  decodeConnectLibraryHostStatus,
  type ConnectLibraryHostAnswer,
  type ConnectLibraryHostCommand,
  type ConnectLibraryHostRefusalKind,
  type ConnectLibraryHostStatus,
} from "@octant/contracts/connect-library-host";
import { useEffect, useSyncExternalStore } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { HubAdministrationBridge } from "../shell/hostBridge";

type Done = Extract<ConnectLibraryHostAnswer, { readonly status: "ok" }>;

export interface ConnectLibraryOutcome extends Partial<
  Pick<Done, "count" | "code" | "asks" | "room" | "deletion">
> {
  /** Why it was refused, in words. Absent once done. */
  readonly refused?: string;
  /** Which refusal it was. Absent too when this computer did not answer at all. */
  readonly kind?: ConnectLibraryHostRefusalKind;
  /** How it stands after that, unless this computer did not answer. */
  readonly status?: ConnectLibraryHostStatus;
}

/**
 * The artifacts a person keeps in step through Octant Connect, as this window
 * sees them: how that stands on this computer, and what a person asks of it
 * here. This computer's own host has the keys and does the work.
 */
export interface ConnectLibrary {
  /** Undefined until the first answer. */
  readonly status: ConnectLibraryHostStatus | undefined;
  /** This computer did not say how it stands, or knows nothing of it. */
  readonly unread: boolean;
  readonly busy: boolean;
  readonly run: (command: ConnectLibraryHostCommand) => Promise<ConnectLibraryOutcome>;
}

const NOT_DONE = "Octant could not do that right now. Try again.";
export const CONNECT_LIBRARY_REFRESH_MS = 5_000;
/** While it reads or sends, a person follows how far it has come. */
const CONNECT_LIBRARY_MOVING_MS = 1_500;
/** Whatever page is open, for what a person has to hear of it at some time. */
export const CONNECT_LIBRARY_NOTICE_MS = 60_000;

type Send = HubAdministrationBridge["hubAdministrationRequest"];

export class ConnectLibraryStore {
  readonly #send: Send;
  readonly #listeners = new Set<() => void>();
  #current: ConnectLibrary;
  #running = 0;
  // A read that began before a command ended says how it stood before it.
  #changes = 0;
  #reading: Promise<void> | undefined;

  constructor(send: Send) {
    this.#send = send;
    this.#current = {
      status: undefined,
      unread: false,
      busy: false,
      run: (command) => this.#run(command),
    };
  }

  readonly current = (): ConnectLibrary => this.#current;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly refresh = (): Promise<void> => {
    this.#reading ??= this.#read().finally(() => {
      this.#reading = undefined;
    });
    return this.#reading;
  };

  #show(change: Partial<Omit<ConnectLibrary, "run">>): void {
    this.#current = { ...this.#current, ...change };
    for (const listener of this.#listeners) listener();
  }

  async #read(): Promise<void> {
    const before = this.#changes;
    try {
      const reply = await this.#send("connect-library");
      if (reply.status !== 200) throw new Error("This computer refused.");
      const status = decodeConnectLibraryHostStatus(reply.body);
      if (before === this.#changes) this.#show({ status, unread: false });
    } catch {
      if (before === this.#changes) this.#show({ unread: true });
    }
  }

  async #run(command: ConnectLibraryHostCommand): Promise<ConnectLibraryOutcome> {
    this.#changes += 1;
    this.#running += 1;
    this.#show({ busy: true });
    try {
      const reply = await this.#send("connect-library-command", command);
      if (reply.status !== 200) throw new Error("This computer refused.");
      const answer = decodeConnectLibraryHostAnswer(reply.body);
      this.#changes += 1;
      const { library } = answer;
      this.#show({ status: library, unread: false });
      if (answer.status === "refused") {
        const { kind } = answer;
        return { status: library, kind, refused: connectLibraryRefusalWords(kind) };
      }
      const { asks, code, count, deletion, room } = answer;
      return {
        status: library,
        ...(count === undefined ? {} : { count }),
        ...(code === undefined ? {} : { code }),
        ...(asks === undefined ? {} : { asks }),
        ...(room === undefined ? {} : { room }),
        ...(deletion === undefined ? {} : { deletion }),
      };
    } catch {
      return { refused: NOT_DONE };
    } finally {
      this.#running -= 1;
      this.#show({ busy: this.#running > 0 });
    }
  }
}

const stores = new WeakMap<Send, ConnectLibraryStore>();

function connectLibraryOf(hub: HubAdministrationBridge): ConnectLibraryStore {
  const send = hub.hubAdministrationRequest;
  const store = stores.get(send) ?? new ConnectLibraryStore(send);
  stores.set(send, store);
  return store;
}

const NOTHING = { subscribe: () => () => {}, current: () => undefined };

/**
 * Undefined for a window that is not on the computer itself, which may change
 * nothing. It is read often `for` a page that shows it, and now and then for a
 * notice.
 */
export function useConnectLibrary(
  hub: HubAdministrationBridge | undefined,
  { for: reader = "page" }: { readonly for?: "page" | "notice" } = {},
): ConnectLibrary | undefined {
  const store = hub === undefined ? undefined : connectLibraryOf(hub);
  const { current, subscribe } = store ?? NOTHING;
  const library = useSyncExternalStore<ConnectLibrary | undefined>(subscribe, current);
  const standing = library?.status?.standing;
  const everyMs =
    reader === "notice"
      ? CONNECT_LIBRARY_NOTICE_MS
      : standing === "reading" || standing === "sending"
        ? CONNECT_LIBRARY_MOVING_MS
        : CONNECT_LIBRARY_REFRESH_MS;
  useEffect(() => {
    if (store === undefined) return;
    return scheduleVisibleInterval(() => void store.refresh(), everyMs, { runImmediately: true });
  }, [store, everyMs]);
  return library;
}
