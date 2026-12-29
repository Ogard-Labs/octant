import { connectRefusalWords } from "@octant/client-runtime/connect-words";
import {
  decodeConnectHostAccountAnswer,
  decodeConnectHostAnswer,
  decodeConnectHostLookAnswer,
  decodeConnectHostStatus,
  type ConnectHostAccount,
  type ConnectHostAnswer,
  type ConnectHostCommand,
  type ConnectHostLookAnswer,
  type ConnectHostRefusalKind,
  type ConnectHostStatus,
  type ConnectLeaving,
} from "@octant/contracts/octant-connect";
import { useEffect, useSyncExternalStore } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { announceShellSettingsWritten } from "../shell/shellSettingsNotifications";

export interface ConnectOutcome {
  /** Why it was refused, in words. Absent once done. */
  readonly refused?: string;
  /** Which refusal it was. Absent too when the host did not answer at all. */
  readonly kind?: ConnectHostRefusalKind;
  /** Whom an accept let in. The code decides that, not the row it was typed from. */
  readonly accepted?: NonNullable<
    Extract<ConnectHostAnswer, { readonly status: "ok" }>["accepted"]
  >;
  /** All that the service keeps, once it was asked for, as the text of a file. */
  readonly copy?: string;
  /** Whether this computer may delete the account, once that was asked. */
  readonly leaving?: ConnectLeaving;
  /** The state it left, unless the host did not answer. */
  readonly status?: ConnectHostStatus;
}

/** What answers at an address, whether a passkey can sign in there, and what its terms are. */
export type ConnectLook = Extract<ConnectHostLookAnswer, { readonly status: "ok" }>;

/**
 * Octant Connect as this window sees it: the state this computer's own host
 * holds, and the commands a person gives it here. The host signs in, keeps the
 * key and decides; the window only asks and shows what came of it.
 */
export interface ConnectHost {
  /** Undefined until the first answer. */
  readonly status: ConnectHostStatus | undefined;
  /** Why the state could not be read, until it can. */
  readonly unread: string | undefined;
  readonly busy: boolean;
  /** Its own page is open, which asks everything the window would ask over it. */
  readonly pageOpen: boolean;
  readonly run: (command: ConnectHostCommand) => Promise<ConnectOutcome>;
  /** What answers at an address, or why nothing usable does. */
  readonly look: (address: string) => Promise<ConnectLook | string>;
  /** The person's computers and devices, or why they cannot be shown. */
  readonly readAccount: () => Promise<ConnectHostAccount | string>;
}

const UNREAD = "Octant could not read this computer's Octant Connect state.";
const NOT_DONE = "Octant could not do that right now. Try again.";
export const CONNECT_REFRESH_MS = 5_000;
/** The browser answers this computer's host, so the window has to look to see that it did. */
const CONNECT_BROWSER_REFRESH_MS = 1_000;

type Operation = "connect-status" | "connect-look" | "connect-command" | "connect-account";
type Send = HubAdministrationBridge["hubAdministrationRequest"];

/** One for the window, so what its page changes, the rest of the window sees at once. */
export class ConnectHostStore {
  readonly #send: Send;
  readonly #listeners = new Set<() => void>();
  #current: ConnectHost;
  #running = 0;
  #pages = 0;
  // A read that began before a command ended describes the state before it.
  #changes = 0;
  #reading: Promise<ConnectHostStatus | undefined> | undefined;

  constructor(send: Send) {
    this.#send = send;
    this.#current = {
      status: undefined,
      unread: undefined,
      busy: false,
      pageOpen: false,
      run: (command) => this.#run(command),
      look: (address) => this.#look(address),
      readAccount: () => this.#readAccount(),
    };
  }

  readonly current = (): ConnectHost => this.#current;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** The state now, or undefined when the host could not be asked. */
  readonly refresh = (): Promise<ConnectHostStatus | undefined> => {
    this.#reading ??= this.#read().finally(() => {
      this.#reading = undefined;
    });
    return this.#reading;
  };

  readonly openPage = (): (() => void) => {
    this.#countPages(1);
    return () => this.#countPages(-1);
  };

  #countPages(by: 1 | -1): void {
    this.#pages += by;
    this.#show({ pageOpen: this.#pages > 0 });
  }

  #show(change: Partial<Pick<ConnectHost, "status" | "unread" | "busy" | "pageOpen">>): void {
    const previous = this.#current.status;
    const before = previous?.threadSettings;
    const after = change.status?.threadSettings;
    this.#current = { ...this.#current, ...change };
    // A choice here or a background sync can replace the settings while
    // another page is open. Unchanged polls should never refresh the shell.
    if (
      previous !== undefined &&
      after !== undefined &&
      after.kind !== "off" &&
      after.at !== undefined &&
      (before === undefined || before.kind === "off" || before.at !== after.at)
    ) {
      announceShellSettingsWritten();
    }
    for (const listener of this.#listeners) listener();
  }

  async #request(operation: Operation, body?: unknown): Promise<unknown> {
    const send = this.#send;
    const reply = body === undefined ? await send(operation) : await send(operation, body);
    if (reply.status !== 200) throw new Error("This computer refused.");
    return reply.body;
  }

  async #read(): Promise<ConnectHostStatus | undefined> {
    const before = this.#changes;
    try {
      const status = decodeConnectHostStatus(await this.#request("connect-status"));
      if (before !== this.#changes) return this.#current.status;
      this.#show({ status, unread: undefined });
      return status;
    } catch {
      if (before === this.#changes) this.#show({ unread: UNREAD });
      return undefined;
    }
  }

  async #busily<A>(work: () => Promise<A>): Promise<A> {
    this.#running += 1;
    this.#show({ busy: true });
    try {
      return await work();
    } finally {
      this.#running -= 1;
      this.#show({ busy: this.#running > 0 });
    }
  }

  #run(command: ConnectHostCommand): Promise<ConnectOutcome> {
    this.#changes += 1;
    return this.#busily(async () => {
      try {
        const answer = decodeConnectHostAnswer(await this.#request("connect-command", command));
        this.#changes += 1;
        this.#show({ status: answer.connect, unread: undefined });
        const { connect: status } = answer;
        if (answer.status === "refused") {
          return { status, kind: answer.kind, refused: connectRefusalWords(answer.kind) };
        }
        const { accepted, copy, leaving } = answer;
        return {
          status,
          ...(accepted === undefined ? {} : { accepted }),
          ...(copy === undefined ? {} : { copy }),
          ...(leaving === undefined ? {} : { leaving }),
        };
      } catch {
        return { refused: NOT_DONE };
      }
    });
  }

  #look(address: string): Promise<ConnectLook | string> {
    return this.#busily(async () => {
      try {
        const answer = decodeConnectHostLookAnswer(
          await this.#request("connect-look", { address }),
        );
        return answer.status === "ok" ? answer : connectRefusalWords(answer.kind);
      } catch {
        return NOT_DONE;
      }
    });
  }

  async #readAccount(): Promise<ConnectHostAccount | string> {
    try {
      const answer = decodeConnectHostAccountAnswer(await this.#request("connect-account"));
      return answer.status === "ok" ? answer : connectRefusalWords(answer.kind);
    } catch {
      return "Octant could not read your computers and devices.";
    }
  }
}

const stores = new WeakMap<Send, ConnectHostStore>();

export function connectHostOf(hub: HubAdministrationBridge): ConnectHostStore {
  const send = hub.hubAdministrationRequest;
  const store = stores.get(send) ?? new ConnectHostStore(send);
  stores.set(send, store);
  return store;
}

/**
 * Reads the state while something shows it, every five seconds unless told
 * otherwise, and every second while a browser has the sign-in.
 */
export function useConnectHost(
  hub: HubAdministrationBridge,
  everyMs: number = CONNECT_REFRESH_MS,
): ConnectHost {
  const store = connectHostOf(hub);
  const connect = useSyncExternalStore(store.subscribe, store.current);
  const refreshMs = connect.status?.signIn?.returns === true ? CONNECT_BROWSER_REFRESH_MS : everyMs;
  useEffect(
    () => scheduleVisibleInterval(() => void store.refresh(), refreshMs, { runImmediately: true }),
    [store, refreshMs],
  );
  return connect;
}

/** The same for a page that asks for itself what the window would otherwise ask over it. */
export function useConnectPage(hub: HubAdministrationBridge): ConnectHost {
  const { openPage } = connectHostOf(hub);
  useEffect(openPage, [openPage]);
  return useConnectHost(hub);
}
