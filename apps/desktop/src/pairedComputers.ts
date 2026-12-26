// The desktop app's side of pairing with another computer from its app
// pairing code. Main reads the code, reaches the listener only through the
// Node transport held to the code's pin, verifies the host hello, and only
// then stages the pin and hands the ticket back to the window that pasted the
// code, which claims it with its own device key; the pin is kept only once the
// window reports the other computer approved. From then on that window
// reaches the computer only through `requestPairedComputer`, over the same
// pinned transport. The renderer hands over the pasted text and nothing else:
// it cannot name a pin or an origin to trust.

import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { openAppPairingCode } from "@octant/client-runtime/app-pairing-code";
import { KeptComputerConnections } from "@octant/client-runtime/kept-listener-connections";
import type { ListenerConnection } from "@octant/client-runtime/pinned-listener-exchange";
import { createListenerFetch } from "@octant/client-runtime/remote-listener-tls-node";
import {
  decodeListenerOriginTrust,
  type ListenerOriginTrust,
} from "@octant/client-runtime/remote-listener-trust";
import {
  decodeHubWindowComputers,
  decodeRelayAddress,
  type HubWindowComputers,
} from "@octant/contracts";
import type { DiscoverComputersOutcome, PairedComputer } from "@octant/contracts/desktop-bridge";
import type { ConnectHostAddAnswer } from "@octant/contracts/octant-connect-circle";
import { classifyMachineConnectionPath } from "@octant/domain";
import {
  createRelayAwayMemory,
  type PairedHostEntrance,
  type RelayAwayMemory,
} from "@octant/client-runtime/paired-host-relay";
import { hostRoutesOf, isPrivateListenerOrigin } from "@octant/client-runtime/host-routes";
import {
  createHostRouteMemory,
  type HostRouteMemory,
} from "@octant/client-runtime/host-route-choice";
import {
  sendHubAdministrationOperation,
  type HubAdministrationControlRuntime,
} from "./hubAdministrationControls";
import { discoverComputers } from "./computerDiscovery";
import { askConnectOpening, askConnectToAdd, createConnectSignInLook } from "./connectHostRequests";
import { requestPairedComputer } from "./pairedComputerRequests";
import type { PairedComputerRelaySigning } from "./pairedComputerRelaySigning";

export type { PairedComputer };

interface PinRecord {
  readonly origin: string;
  readonly displayName: string;
  readonly pin: string;
  readonly listenerTrust?: ListenerOriginTrust;
  readonly hostId?: string;
  /**
   * A member of this host's hub, pinned from the roster the host itself named
   * in its answer to the window's introduction. It is replaced whole at each
   * introduction, so a member the roster drops is no longer reachable.
   */
  readonly throughHub?: true;
  /** Where the computer's public entrance is, as it said on the private network. */
  readonly relay?: PairedHostEntrance;
  /**
   * Every private address the computer serves, primary first, as it last
   * answered. Absent on a record saved before a computer served several;
   * that record's one origin is its only route.
   */
  readonly routes?: ReadonlyArray<string>;
  readonly manualOrder?: ReadonlyArray<string>;
}

/** The window can reorder existing addresses but can never add or drop one. */
function exactOrder(routes: ReadonlyArray<string>, value: unknown): value is ReadonlyArray<string> {
  return (
    Array.isArray(value) &&
    value.length === routes.length &&
    routes.every((route) => value.includes(route))
  );
}

function withRoutes(record: PinRecord, routes: ReadonlyArray<string>): PinRecord {
  const { routes: _previous, manualOrder, ...rest } = record;
  if (routes.length < 2) return rest;
  if (!manualOrder) return { ...rest, routes };
  const retained = manualOrder.filter((route) => routes.includes(route));
  return { ...rest, routes, manualOrder: [...new Set([...retained, ...routes])] };
}

/** The single-use ticket a pairing code carried, for the window that claims it. */
export interface PairedComputerTicket {
  readonly ticketId: string;
  readonly ticketProof: string;
}

export type PairedComputerOutcome =
  | {
      readonly status: "verified";
      readonly computer: PairedComputer;
      readonly ticket: PairedComputerTicket;
      /** The pin the window records with its device; it is public and grants nothing by itself. */
      readonly pin: string;
    }
  | { readonly status: "refused"; readonly message: string };

/** How long a pin staged from a pairing code is reachable before the pairing is settled. */
export const STAGED_PIN_MS = 10 * 60 * 1_000;

// Old observations can belong to a different network after a laptop moves.
const ROUTE_SAMPLE_MS = 5 * 60_000;
type RouteSample = { readonly at: number; readonly elapsed: number };

export type SettleOutcome = "approved" | "abandoned";

/**
 * The pins main keeps, one per paired origin, in an owner-only file under the
 * app's data. A file that cannot be read holds no pins, so nothing is
 * trusted rather than something wrongly. An origin is reachable from a window
 * only while it is listed here, or while a pairing code's pin for it is staged.
 *
 * A pairing code's pin is staged in memory, not written: the window may reach
 * the origin through it so it can claim the ticket, but it replaces nothing
 * recorded until the pairing is approved. Abandoning the pairing, or letting it
 * lapse, therefore never touches a computer that was already paired.
 */
export class PairedComputerPins {
  readonly #path: string;
  readonly #now: () => number;
  readonly #staged = new Map<string, { readonly record: PinRecord; readonly expiresAt: number }>();
  #records: ReadonlyArray<PinRecord>;
  /** Keyed by the record itself, which is replaced when anything in it changes. */
  readonly #away = new WeakMap<PinRecord, RelayAwayMemory>();
  /** Which route answered last, per computer, kept in memory only. */
  readonly #lastRoute = new Map<string, HostRouteMemory>();
  readonly #routeSamples = new WeakMap<PinRecord, Map<string, RouteSample>>();
  /** Connections through Octant Connect that wait for another request, which end with the pairing they were opened under. */
  readonly connections = new KeptComputerConnections<ListenerConnection>();

  constructor(path: string, now: () => number = Date.now) {
    this.#path = path;
    this.#now = now;
    this.#records = readPinRecords(path);
  }

  /**
   * The pin a request to this origin is held to. A computer already recorded
   * is always held to its recorded pin, so a code pasted for it never
   * redirects the session it already has (its hello is a live session's first
   * call as much as a pairing's). A pairing request (`pairing`) to a computer
   * not yet recorded is held to the staged pin while one is open, so the
   * ticket can be claimed.
   */
  reachPinFor(origin: string, pairing: boolean): string | undefined {
    const paired = this.pairedPinFor(origin);
    if (paired !== undefined) return paired;
    const staged = pairing ? this.#stagedFor(origin) : undefined;
    return staged?.pin ?? this.pinFor(origin);
  }

  /**
   * The pin of the computer paired at this very origin, not one that only
   * names it as a route. Pairing and Forget read this: a private address
   * moves between machines when the network hands it out again, so another
   * computer's stale route never blocks pairing the one there now.
   */
  pairedPinFor(origin: string): string | undefined {
    return this.#records.find((record) => record.origin === origin)?.pin;
  }

  /**
   * Whether a pairing is open at an origin no computer is paired at, which
   * another computer may still name as a route. Its requests go out as a
   * computer not yet recorded: no recorded host id, primary or trust.
   */
  pairingOpenAt(origin: string): boolean {
    return this.pairedPinFor(origin) === undefined && this.#stagedFor(origin) !== undefined;
  }

  /** An open, unexpired pairing at this origin. */
  #stagedFor(origin: string): PinRecord | undefined {
    const staged = this.#staged.get(origin);
    return staged !== undefined && staged.expiresAt > this.#now() ? staged.record : undefined;
  }

  /** Drops a staged pairing without touching what is recorded. Returns whether one was open. */
  unstage(origin: string): boolean {
    return this.#staged.delete(origin);
  }

  /** Holds a pairing code's pin for the claim, without recording it. */
  stage(input: PinRecord): void {
    if (!isPrivateListenerOrigin(input.origin)) {
      throw new Error("Octant pins only a private network or Tailscale address.");
    }
    this.#staged.set(input.origin, { record: input, expiresAt: this.#now() + STAGED_PIN_MS });
  }

  /**
   * Ends an open pairing. Approved records the staged pin; abandoned drops it.
   * Returns whether a pairing was open (and unexpired).
   */
  settle(origin: string, outcome: SettleOutcome): boolean {
    const staged = this.#staged.get(origin);
    this.#staged.delete(origin);
    if (staged === undefined || staged.expiresAt <= this.#now()) return false;
    if (outcome === "approved") this.record(staged.record);
    return true;
  }

  /** The computers paired directly; a hub member is listed by the window's own registry. */
  list(): ReadonlyArray<PairedComputer> {
    return this.#records
      .filter((record) => record.throughHub !== true)
      .map(({ origin, displayName, routes, manualOrder }) => ({
        origin,
        displayName,
        ...(routes === undefined
          ? {}
          : {
              routeOrder: this.routePriorityFor(origin),
              manualRouteOrder: manualOrder !== undefined,
              offlineRoutes: (this.#lastRoute.get(origin)?.offline ?? []).filter((route) =>
                routes.includes(route),
              ),
            }),
      }));
  }

  /** Whether this app paired directly with the computer at this address, or with the one of this host id. */
  isPaired(computer: { readonly origin: string; readonly hostId?: string }): boolean {
    return this.#records.some(
      (record) =>
        record.throughHub !== true &&
        (hostRoutesOf(record).includes(computer.origin) ||
          (computer.hostId !== undefined && record.hostId === computer.hostId)),
    );
  }

  /** Where a recorded computer's public entrance is. */
  entranceFor(origin: string): PairedHostEntrance | undefined {
    return this.#recordFor(origin)?.relay;
  }

  /**
   * Whether requests to a recorded computer go through the relay. A new
   * pairing or relay address starts again from home.
   */
  relayAwayFor(origin: string): RelayAwayMemory | undefined {
    const record = this.#recordFor(origin);
    if (record === undefined) return undefined;
    const away = this.#away.get(record) ?? createRelayAwayMemory();
    this.#away.set(record, away);
    return away;
  }

  /**
   * Keeps the relay address a recorded computer told this app over the
   * private network, or forgets it when the computer said it lets none through.
   * Only the main-process transport calls this, from a direct answer.
   */
  rememberRelayAddress(origin: string, address: PairedHostEntrance["address"]): void {
    const record = this.#recordFor(origin);
    if (record === undefined) return;
    const { relay, ...rest } = record;
    if (
      relay?.address?.relayUrl === address?.relayUrl &&
      relay?.address?.hubMemberId === address?.hubMemberId
    ) {
      return;
    }
    this.#replace(record, address === undefined ? rest : { ...rest, relay: { address } });
  }

  #replace(record: PinRecord, next: PinRecord): void {
    const records = this.#records.map((item) => (item === record ? next : item));
    writePinRecords(this.#path, records);
    this.#records = records;
    // Preferences keep the observations. A different pairing or route list starts fresh.
    const samples = this.#routeSamples.get(record);
    if (samples) this.#routeSamples.set(next, samples);
  }

  /** Whether this origin is a hub member's, pinned from the host's roster. */
  isThroughHub(origin: string): boolean {
    return this.#recordFor(origin)?.throughHub === true;
  }

  /**
   * The recorded computer an origin belongs to: its primary origin or one of
   * its routes. A route two records still name belongs to neither, so a
   * request there never carries one computer's pin and pairing to another.
   */
  #recordFor(origin: string): PinRecord | undefined {
    const primary = this.#records.find((record) => record.origin === origin);
    if (primary !== undefined) return primary;
    const holders = this.#records.filter((record) => record.routes?.includes(origin) === true);
    return holders.length === 1 ? holders[0] : undefined;
  }

  /** The primary origin of the computer an origin belongs to. */
  primaryFor(origin: string): string | undefined {
    return this.#recordFor(origin)?.origin;
  }

  /** A recorded computer's routes, primary first. */
  routesFor(origin: string): ReadonlyArray<string> {
    const record = this.#recordFor(origin);
    return record === undefined ? [origin] : hostRoutesOf(record);
  }

  /** A new hello always gets another chance on LAN, even after an away connection. */
  routePriorityFor(origin: string): ReadonlyArray<string> {
    const record = this.#recordFor(origin);
    if (!record) return [origin];
    if (record.manualOrder) return record.manualOrder;
    const memory = this.#lastRoute.get(record.origin);
    const samples = this.#routeSamples.get(record);
    const now = this.#now();
    return hostRoutesOf(record)
      .map((route) => {
        const sample = samples?.get(route);
        return {
          route,
          lan: classifyMachineConnectionPath(route) === "lan",
          failed: memory?.offline?.includes(route) ?? false,
          elapsed:
            sample && sample.at <= now && now - sample.at < ROUTE_SAMPLE_MS
              ? sample.elapsed
              : Number.MAX_SAFE_INTEGER,
          last: route === memory?.lastWorked,
        };
      })
      .sort(
        (a, b) =>
          Number(b.lan) - Number(a.lan) ||
          Number(a.failed) - Number(b.failed) ||
          a.elapsed - b.elapsed ||
          Number(b.last) - Number(a.last),
      )
      .map(({ route }) => route);
  }

  setRouteOrder(origin: string, order: unknown): boolean {
    const record = this.#records.find((item) => item.origin === origin && !item.throughHub);
    if (!record?.routes) return false;
    const { manualOrder: _previous, ...rest } = record;
    if (order === "automatic") this.#replace(record, rest);
    else if (exactOrder(record.routes, order))
      this.#replace(record, { ...rest, manualOrder: [...order] });
    else return false;
    return true;
  }

  /** Which of a recorded computer's routes answered last. */
  routeMemoryFor(origin: string): HostRouteMemory {
    const primary = this.primaryFor(origin) ?? origin;
    const held = this.#lastRoute.get(primary) ?? createHostRouteMemory();
    this.#lastRoute.set(primary, held);
    return held;
  }

  #samplesFor(record: PinRecord) {
    const samples = this.#routeSamples.get(record) ?? new Map<string, RouteSample>();
    this.#routeSamples.set(record, samples);
    return samples;
  }

  /** Time the existing signed-in route refresh, never a separate probe or an application request. */
  beginRouteRefresh(origin: string) {
    const record = this.#recordFor(origin);
    if (!record) return undefined;
    const samples = this.#samplesFor(record);
    const start = this.#now();
    return (routes: ReadonlyArray<string>, relayed: boolean): void => {
      // The concurrent relay-address read can replace the record without
      // changing the pairing. Only preference changes keep these samples.
      const before = this.#recordFor(origin);
      if (!before || this.#routeSamples.get(before) !== samples) return;
      const at = this.#now();
      this.rememberRoutes(origin, routes);
      const current = this.#recordFor(origin);
      if (
        relayed ||
        !current?.routes ||
        current.origin !== record.origin ||
        current.throughHub ||
        at < start
      )
        return;
      this.#samplesFor(current).set(origin, { at, elapsed: at - start });
    };
  }

  /**
   * Keeps the addresses a recorded computer said it serves, in place of the
   * ones kept before. Only private addresses are kept, and only the
   * main-process transport calls this, from the computer's own answer.
   */
  rememberRoutes(origin: string, routes: ReadonlyArray<string>): void {
    const record = this.#recordFor(origin);
    if (record === undefined) return;
    // Another computer's own paired origin is never taken as a route, and an
    // address this computer now answers on leaves any other computer's routes:
    // a private address moves between machines when the network hands it out again.
    const next = hostRoutesOf({
      origin: record.origin,
      routes: routes.filter(
        (route) =>
          isPrivateListenerOrigin(route) &&
          !this.#records.some((other) => other !== record && other.origin === route),
      ),
    });
    const records = this.#records.map((item) => {
      const kept =
        item === record
          ? next
          : hostRoutesOf(item).filter((route, index) => index === 0 || !next.includes(route));
      if (JSON.stringify(kept) === JSON.stringify(hostRoutesOf(item))) return item;
      return withRoutes(item, kept);
    });
    if (records.every((item, index) => item === this.#records[index])) return;
    writePinRecords(this.#path, records);
    this.#records = records;
  }

  /**
   * Replaces the hub members' pins with the ones the host just named. A
   * computer paired directly keeps its own pin, and only a private origin is
   * pinned, whatever reaches this.
   */
  replaceHubMembers(
    members: ReadonlyArray<{
      readonly origin: string;
      readonly displayName: string;
      readonly pin: string;
      readonly hostId: string;
    }>,
  ): void {
    const direct = this.#records.filter((record) => record.throughHub !== true);
    const next: ReadonlyArray<PinRecord> = [
      ...direct,
      ...members
        .filter(
          (member) =>
            isPrivateListenerOrigin(member.origin) &&
            !direct.some((record) => record.origin === member.origin),
        )
        .map((member) => {
          // A member named again keeps where its entrance is, and the routes it named itself while its key and host stay the same.
          const previous = this.#records.find((record) => record.origin === member.origin);
          const relay = previous?.relay;
          const routes =
            previous?.pin === member.pin && previous.hostId === member.hostId
              ? previous.routes
              : undefined;
          return {
            ...member,
            throughHub: true as const,
            ...(relay === undefined ? {} : { relay }),
            ...(routes === undefined ? {} : { routes }),
          };
        }),
    ];
    if (JSON.stringify(next) === JSON.stringify(this.#records)) return;
    writePinRecords(this.#path, next);
    const left = this.#records.filter(
      (record) => !next.some((each) => each.origin === record.origin),
    );
    this.#records = next;
    for (const { origin } of left) this.connections.forget(origin);
  }

  pinFor(origin: string): string | undefined {
    return this.#recordFor(origin)?.pin;
  }

  hostIdFor(origin: string): string | undefined {
    return this.#recordFor(origin)?.hostId;
  }

  trustFor(origin: string, pairing: boolean): ListenerOriginTrust | undefined {
    // The computer paired at this origin first, then an open pairing here,
    // then a computer that names the origin as one of its routes.
    const paired = this.#records.find((each) => each.origin === origin);
    const staged = paired === undefined && pairing ? this.#stagedFor(origin) : undefined;
    if (staged !== undefined) return { current: { kind: "pinned", pin: staged.pin } };
    const record = paired ?? this.#recordFor(origin);
    if (record === undefined) return undefined;
    return record.listenerTrust ?? { current: { kind: "pinned", pin: record.pin } };
  }

  /** Only the main-process pinned transport calls this; no renderer-supplied pin reaches it. */
  rememberTrust(origin: string, previous: ListenerOriginTrust, next: ListenerOriginTrust): void {
    const record = this.#recordFor(origin);
    if (
      record !== undefined &&
      JSON.stringify(this.trustFor(origin, false)) === JSON.stringify(next)
    )
      return;
    if (
      record === undefined ||
      JSON.stringify(this.trustFor(origin, false)) !== JSON.stringify(previous) ||
      next.current.kind !== "pinned"
    ) {
      throw new Error("The computer's pairing changed.");
    }
    const pin = next.current.pin;
    const records = this.#records.map((item) =>
      item === record ? { ...item, pin, listenerTrust: next } : item,
    );
    writePinRecords(this.#path, records);
    this.#records = records;
  }

  /**
   * Records an origin's pin. Only a private LAN or Tailscale name or address
   * can be pinned, so a compromised renderer cannot make main trust a public
   * site's key, whatever reaches this.
   */
  record(input: PinRecord): void {
    if (!isPrivateListenerOrigin(input.origin)) {
      throw new Error("Octant pins only a private network or Tailscale address.");
    }
    // The origin now belongs to this computer, so it leaves any other
    // computer's routes.
    const next = [
      ...this.#records
        .filter((record) => record.origin !== input.origin)
        .map((record) => {
          if (record.routes?.includes(input.origin) !== true) return record;
          return withRoutes(
            record,
            record.routes.filter((route) => route !== input.origin),
          );
        }),
      {
        origin: input.origin,
        displayName: input.displayName,
        pin: input.pin,
        ...(input.hostId === undefined ? {} : { hostId: input.hostId }),
      },
    ];
    writePinRecords(this.#path, next);
    this.#records = next;
    this.#lastRoute.delete(input.origin);
    this.connections.forget(input.origin);
  }

  /**
   * Keeps a computer that added this app through Octant Connect, under the
   * facts it signed. One already recorded under the same key keeps the order
   * and the entrance it had; any other address recorded for it is dropped.
   */
  recordAdded(
    computer: Omit<PinRecord, "routes" | "hostId"> & Required<Pick<PinRecord, "routes" | "hostId">>,
  ): void {
    const { displayName, hostId, origin, pin, routes } = computer;
    const known = this.#records.find((each) => each.origin === origin);
    for (const each of this.#records) {
      if (each.hostId === hostId && each.origin !== origin) this.forget(each.origin);
    }
    if (known?.throughHub === true || known?.hostId !== hostId || known.pin !== pin) {
      this.record({ origin, displayName, pin, hostId });
    }
    // The window has a new key for it, and what waits was opened with the old one.
    this.connections.forget(origin);
    this.rememberRoutes(origin, routes);
  }

  /** Drops an origin's pin. Returns whether there was one. */
  forget(origin: string): boolean {
    const next = this.#records.filter((record) => record.origin !== origin);
    if (next.length === this.#records.length) return false;
    writePinRecords(this.#path, next);
    this.#records = next;
    this.#lastRoute.delete(origin);
    this.connections.forget(origin);
    return true;
  }
}

/** The part of an Electron session that holds what a page left behind. */
export interface PageStoragePort {
  readonly clearStorageData: (options: { readonly origin: string }) => Promise<void>;
  readonly clearCache: () => Promise<void>;
  readonly clearAuthCache: () => Promise<void>;
}

/**
 * Clears everything a remote page left in a session for one origin: cookies,
 * local and session storage, IndexedDB, service workers, and the HTTP and
 * authentication caches. Every path that drops a remote page (a remote dev
 * server's page) calls this one helper, so none of them leaves a page's data
 * behind. The caches are session-wide, which is safe because these sessions
 * open nothing but remote computers.
 */
export async function clearRemotePageStorage(
  storage: PageStoragePort,
  origin: string,
): Promise<void> {
  // Each step is attempted whatever an earlier one did: the pin is already
  // gone by the time a caller clears, so a step skipped here would never
  // be retried.
  const results = await Promise.allSettled([
    storage.clearStorageData({ origin }),
    storage.clearCache(),
    storage.clearAuthCache(),
  ]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed !== undefined) throw failed.reason;
}

export type ForgetOutcome =
  /** `warning` says what could not be cleared; the computer is forgotten either way. */
  | { readonly status: "forgotten"; readonly warning?: string }
  | { readonly status: "refused"; readonly message: string };

/**
 * Forgets a paired computer: the pin goes first, so no window can reach that
 * computer and its key is trusted by nothing, then the pages of its servers
 * Octant's browser opened. The window that holds the device key removes its
 * own record and key. This only ends this app's side: the other computer keeps
 * listing this device until it is revoked there.
 */
export async function forgetPairedComputer(input: {
  readonly origin: unknown;
  readonly pins: PairedComputerPins;
  /** The pages of that computer's servers Octant's browser opened, which go with it. */
  readonly serverPages?: {
    readonly forgetListener: (
      listenerOrigin: string,
    ) => Promise<{ readonly status: "forgotten" | "incomplete" }>;
  };
}): Promise<ForgetOutcome> {
  const origin = typeof input.origin === "string" ? input.origin : "";
  // A pairing still open for this origin goes first, so a later approval
  // cannot record what was forgotten.
  const pairing = input.pins.unstage(origin);
  if (input.pins.pairedPinFor(origin) === undefined) {
    return pairing
      ? { status: "forgotten" }
      : { status: "refused", message: "Octant isn't paired with that computer." };
  }
  input.pins.forget(origin);
  let pages: { readonly status: "forgotten" | "incomplete" } | undefined;
  try {
    pages = await input.serverPages?.forgetListener(origin);
  } catch {
    pages = { status: "incomplete" };
  }
  if (pages?.status === "incomplete") {
    return {
      status: "forgotten",
      warning:
        "Octant forgot that computer, but couldn't clear everything its servers' pages stored. Quit and reopen Octant, then pair again if you want it back.",
    };
  }
  return { status: "forgotten" };
}

/**
 * Pairs with the computer a pasted code names: verifies its host hello over a
 * connection held to the code's pin, stages the pin, and hands back the
 * ticket. The window then claims the ticket with its own device key through
 * `requestPairedComputer`, the person compares the codes and approves on the
 * other computer, and the window settles the pairing.
 */
export async function pairFromPairingCode(input: {
  readonly code: unknown;
  readonly pins: PairedComputerPins;
  readonly webBuildVersion: string;
  /** The Node transport; replaced only by tests. */
  readonly fetchFor?: (origin: string, trust: ListenerOriginTrust) => typeof globalThis.fetch;
}): Promise<PairedComputerOutcome> {
  if (typeof input.code !== "string") {
    return { status: "refused", message: "Paste the whole pairing code from that computer." };
  }
  const fetchFor = input.fetchFor ?? ((origin, trust) => createListenerFetch({ origin, trust }));
  const opened = await openAppPairingCode({
    code: input.code,
    transport: ({ origin, trust }) => ({ status: "available", fetch: fetchFor(origin, trust) }),
    webBuildVersion: input.webBuildVersion,
  });
  if (opened.status !== "opened") return { status: "refused", message: opened.message };
  if (opened.listenerTrust.kind !== "pinned") {
    return { status: "refused", message: "This pairing code carries no certificate pin." };
  }
  const computer = { origin: opened.origin, displayName: opened.hostHello.displayName };
  const recorded = input.pins.pairedPinFor(opened.origin);
  if (recorded !== undefined && recorded !== opened.listenerTrust.pin) {
    // Its recorded pin keeps holding every request, so a different key could
    // not be claimed through it; the person starts over from Forget.
    return {
      status: "refused",
      message:
        "That computer's security key is different from the one Octant has. Forget the computer first, then pair again with the new code.",
    };
  }
  try {
    input.pins.stage({
      ...computer,
      pin: opened.listenerTrust.pin,
      hostId: String(opened.hostHello.hostId),
    });
  } catch {
    return {
      status: "refused",
      message: "Octant pins only a private network or Tailscale address.",
    };
  }
  return {
    status: "verified",
    computer,
    ticket: { ticketId: opened.ticket.ticketId, ticketProof: opened.ticket.ticketProof },
    pin: opened.listenerTrust.pin,
  };
}

/**
 * What a window's introduction to its hub comes back as: the host's answer,
 * or `unavailable` when the host could not be asked or answered something
 * Octant will not read, in which case the window keeps what it lists.
 */
export type HubComputersOutcome = HubWindowComputers | { readonly membership: "unavailable" };

/**
 * A window asks its own host to have the hub list it as a guest, and to name
 * the members it may then reach. The window sends only its own key, member id
 * and label; the pins main keeps come from the host's answer, never from the
 * window, and replace the hub members' pins whole.
 */
export async function introduceWindowToHub(input: {
  readonly request: unknown;
  readonly pins: PairedComputerPins;
  readonly send: (body: unknown) => Promise<{ readonly status: number; readonly body: unknown }>;
}): Promise<HubComputersOutcome> {
  let answer: HubWindowComputers;
  try {
    const sent = await input.send(input.request);
    if (sent.status !== 200) return { membership: "unavailable" };
    answer = decodeHubWindowComputers(sent.body);
  } catch {
    return { membership: "unavailable" };
  }
  input.pins.replaceHubMembers(
    answer.membership === "none"
      ? []
      : answer.members.map((member) => ({
          origin: member.origin,
          displayName: member.name,
          pin: member.pin,
          hostId: String(member.memberId),
        })),
  );
  return answer;
}

/**
 * Has one of the person's own computers add this app, through Octant Connect.
 * The window sends the key it made for that computer and nothing else; the pin
 * main keeps is the one that computer signed for, as this app's host read it.
 */
export async function addComputerThroughConnect(input: {
  readonly request: unknown;
  readonly pins: PairedComputerPins;
  readonly ask: (request: {
    readonly hostId: string;
    readonly devicePublicKey: string;
  }) => Promise<ConnectHostAddAnswer>;
}): Promise<ConnectHostAddAnswer> {
  const invalid = { status: "refused", kind: "invalid" } as const;
  const { request } = input;
  if (typeof request !== "object" || request === null) return invalid;
  const { hostId, devicePublicKey } = request as Record<string, unknown>;
  if (typeof hostId !== "string" || typeof devicePublicKey !== "string") return invalid;
  const isHeld = () => input.pins.isPaired({ origin: "", hostId });
  const wasHeld = isHeld();
  try {
    const answer = await input.ask({ hostId, devicePublicKey });
    if (answer.status !== "added") return answer;
    const { computer } = answer;
    if (String(computer.hostId) !== hostId) return invalid;
    // The person took it off this app while it was asked.
    if (wasHeld && !isHeld()) return invalid;
    input.pins.recordAdded({
      origin: computer.origin,
      displayName: computer.name,
      pin: computer.pin,
      hostId,
      routes: computer.routes,
    });
    return answer;
  } catch {
    return invalid;
  }
}

export type SettleResult =
  | { readonly status: "settled" }
  | { readonly status: "refused"; readonly message: string };

/**
 * Ends the pairing open for an origin. Abandoning one touches only what the
 * pairing staged, never a computer already paired; approving one needs the
 * pairing to still be open.
 */
export function settlePairedComputer(input: {
  readonly origin: unknown;
  readonly outcome: unknown;
  readonly pins: PairedComputerPins;
}): SettleResult {
  if (typeof input.origin !== "string") {
    return { status: "refused", message: "Octant isn't pairing with that computer." };
  }
  if (input.outcome !== "approved" && input.outcome !== "abandoned") {
    return { status: "refused", message: "Octant refused that pairing answer." };
  }
  const open = input.pins.settle(input.origin, input.outcome);
  if (input.outcome === "approved" && !open) {
    return {
      status: "refused",
      message: "That pairing is no longer open. Forget the computer and pair again.",
    };
  }
  return { status: "settled" };
}

function readPinRecords(path: string): ReadonlyArray<PinRecord> {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return [];
  }
  if (typeof value !== "object" || value === null || !("computers" in value)) return [];
  const computers = (value as { computers: unknown }).computers;
  if (!Array.isArray(computers)) return [];
  const records: PinRecord[] = [];
  for (const entry of computers) {
    if (typeof entry !== "object" || entry === null) continue;
    const {
      origin,
      displayName,
      pin,
      listenerTrust,
      hostId,
      throughHub,
      relay,
      routes,
      manualOrder,
    } = entry as Record<string, unknown>;
    if (
      typeof origin === "string" &&
      typeof displayName === "string" &&
      typeof pin === "string" &&
      isPrivateListenerOrigin(origin)
    ) {
      const trust =
        listenerTrust === undefined ? undefined : decodeListenerOriginTrust(listenerTrust);
      if (hostId !== undefined && typeof hostId !== "string") continue;
      if (
        listenerTrust !== undefined &&
        (trust === undefined || trust.current.kind !== "pinned" || trust.current.pin !== pin)
      )
        continue;
      records.push({
        origin,
        displayName,
        pin,
        ...(trust === undefined ? {} : { listenerTrust: trust }),
        ...(hostId === undefined ? {} : { hostId }),
        ...(throughHub === true ? { throughHub: true as const } : {}),
        ...readEntrance(relay),
        ...readRoutes(origin, routes, manualOrder),
      });
    }
  }
  return records;
}

/** Stored routes; a list that does not read is dropped, which leaves the one origin. */
function readRoutes(
  origin: string,
  value: unknown,
  manualOrder: unknown,
): Pick<PinRecord, "routes" | "manualOrder"> {
  if (!Array.isArray(value)) return {};
  const routes = hostRoutesOf({
    origin,
    routes: value.filter(
      (route): route is string => typeof route === "string" && isPrivateListenerOrigin(route),
    ),
  });
  return routes.length > 1
    ? { routes, ...(exactOrder(routes, manualOrder) ? { manualOrder } : {}) }
    : {};
}

/** A stored entrance; one that does not read is dropped until the computer says it again. */
function readEntrance(value: unknown): { readonly relay?: PairedHostEntrance } {
  if (typeof value !== "object" || value === null || !("address" in value)) return {};
  try {
    return { relay: { address: decodeRelayAddress(value.address) } };
  } catch {
    return {};
  }
}

function writePinRecords(path: string, records: ReadonlyArray<PinRecord>): void {
  // Written whole to an owner-only staging file and renamed over the target,
  // so a crash leaves the old pins or the new ones, never half of either.
  const staging = `${path}.${process.pid}.tmp`;
  rmSync(staging, { force: true });
  const descriptor = openSync(staging, "wx", 0o600);
  try {
    writeSync(descriptor, JSON.stringify({ version: 1, computers: records }));
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  renameSync(staging, path);
}

import { DESKTOP_IPC_CHANNELS } from "./ipcChannels";

export const PAIRED_COMPUTER_CHANNELS = {
  pair: DESKTOP_IPC_CHANNELS.pairedComputerPair,
  list: DESKTOP_IPC_CHANNELS.pairedComputerList,
  forget: DESKTOP_IPC_CHANNELS.pairedComputerForget,
  settle: DESKTOP_IPC_CHANNELS.pairedComputerSettle,
  request: DESKTOP_IPC_CHANNELS.pairedComputerRequest,
  introduceToHub: DESKTOP_IPC_CHANNELS.pairedComputerIntroduceToHub,
  routeOrder: DESKTOP_IPC_CHANNELS.pairedComputerRouteOrder,
  addThroughConnect: DESKTOP_IPC_CHANNELS.pairedComputerAddThroughConnect,
  relaySigned: DESKTOP_IPC_CHANNELS.pairedComputerRelaySigned,
  discover: DESKTOP_IPC_CHANNELS.pairedComputerDiscover,
} as const;

/**
 * The paired-computer actions a trusted local window may ask for: find
 * computers to pair with, pair from a pasted code, list paired computers,
 * forget one, add one of the person's own through Octant Connect, and send one
 * request to a listed computer. Each refusal is a value.
 */
export function installPairedComputerIpcHandlers<Window>(options: {
  readonly handle: (
    channel: string,
    handler: (event: unknown, ...args: readonly unknown[]) => unknown,
  ) => void;
  readonly resolveOwnedWindow: (event: unknown) => void;
  readonly pins: () => PairedComputerPins;
  readonly openBrowserStream?: (
    event: unknown,
    body: ReadableStream<Uint8Array>,
    current: () => boolean,
  ) => string;
  readonly serverPages?: Parameters<typeof forgetPairedComputer>[0]["serverPages"];
  readonly webBuildVersion: string;
  /** The window's own loopback hub administration, which answers its introduction to the hub. */
  readonly hubAdministration: (event: unknown) => HubAdministrationControlRuntime;
  /** The Node transport; replaced only by tests. */
  readonly fetchFor?: (origin: string, trust: ListenerOriginTrust) => typeof globalThis.fetch;
  /** One look for computers on the tailnet; replaced only by tests. */
  readonly discover?: typeof discoverComputers;
  /**
   * Asks the window that sent a request to sign its relay admission, and
   * takes its answer; absent, no request relays. `windowOf` names the asking
   * window from its IPC event.
   */
  readonly relaySigning?: {
    readonly broker: Pick<PairedComputerRelaySigning<Window>, "ask" | "identify" | "answer">;
    readonly windowOf: (event: unknown) => Window;
  };
}): void {
  const authorize = (event: unknown): void => {
    try {
      options.resolveOwnedWindow(event);
    } catch {
      throw new Error("Octant rejected an unauthorized paired-computer request.");
    }
  };
  const connectSignIn = createConnectSignInLook();
  options.handle(PAIRED_COMPUTER_CHANNELS.pair, async (event, code) => {
    authorize(event);
    return await pairFromPairingCode({
      code,
      pins: options.pins(),
      webBuildVersion: options.webBuildVersion,
      ...(options.fetchFor === undefined ? {} : { fetchFor: options.fetchFor }),
    });
  });
  options.handle(PAIRED_COMPUTER_CHANNELS.list, (event) => {
    authorize(event);
    return options.pins().list();
  });
  options.handle(PAIRED_COMPUTER_CHANNELS.forget, async (event, origin) => {
    authorize(event);
    return await forgetPairedComputer({
      origin,
      pins: options.pins(),
      ...(options.serverPages === undefined ? {} : { serverPages: options.serverPages }),
    });
  });
  options.handle(PAIRED_COMPUTER_CHANNELS.settle, (event, origin, outcome) => {
    authorize(event);
    return settlePairedComputer({ origin, outcome, pins: options.pins() });
  });
  options.handle(PAIRED_COMPUTER_CHANNELS.request, async (event, request) => {
    authorize(event);
    const pins = options.pins();
    const relaySigning = options.relaySigning;
    const openBrowserStream = options.openBrowserStream;
    return await requestPairedComputer({
      request,
      pins,
      ...(openBrowserStream === undefined
        ? {}
        : { openBrowserStream: (body, current) => openBrowserStream(event, body, current) }),
      ...(options.fetchFor === undefined ? {} : { fetchFor: options.fetchFor }),
      ...(relaySigning === undefined
        ? {}
        : {
            admitRelay: (origin: string, payload: string) =>
              relaySigning.broker.ask(relaySigning.windowOf(event), {
                origin,
                hostId: pins.hostIdFor(origin) ?? "",
                payload,
              }),
            connectSignIn: () => connectSignIn(() => options.hubAdministration(event)),
            openConnect: async (origin: string, hostId: string) => {
              const identity = await relaySigning.broker.identify(
                relaySigning.windowOf(event),
                origin,
              );
              return identity === undefined
                ? undefined
                : await askConnectOpening(options.hubAdministration(event), {
                    hostId,
                    ...identity,
                  });
            },
          }),
    });
  });
  options.handle(PAIRED_COMPUTER_CHANNELS.introduceToHub, async (event, request) => {
    authorize(event);
    let runtime: HubAdministrationControlRuntime;
    try {
      runtime = options.hubAdministration(event);
    } catch {
      return { membership: "unavailable" } satisfies HubComputersOutcome;
    }
    return await introduceWindowToHub({
      request,
      pins: options.pins(),
      send: (body) => sendHubAdministrationOperation(runtime, "window-guest", body),
    });
  });
  options.handle(PAIRED_COMPUTER_CHANNELS.routeOrder, (event, origin, order) => {
    authorize(event);
    return typeof origin === "string" && options.pins().setRouteOrder(origin, order);
  });
  options.handle(PAIRED_COMPUTER_CHANNELS.addThroughConnect, async (event, request) => {
    authorize(event);
    return await addComputerThroughConnect({
      request,
      pins: options.pins(),
      ask: (asked) => askConnectToAdd(options.hubAdministration(event), asked),
    });
  });
  options.handle(PAIRED_COMPUTER_CHANNELS.relaySigned, (event, answer) => {
    authorize(event);
    const relaySigning = options.relaySigning;
    return relaySigning === undefined
      ? false
      : relaySigning.broker.answer(relaySigning.windowOf(event), answer);
  });
  // Every window shares the look already running, so asking again while it
  // runs asks no computer twice.
  let looking: Promise<DiscoverComputersOutcome> | undefined;
  options.handle(PAIRED_COMPUTER_CHANNELS.discover, async (event) => {
    authorize(event);
    const pins = options.pins();
    looking ??= (options.discover ?? discoverComputers)({
      isPaired: (computer) => pins.isPaired(computer),
    }).finally(() => {
      looking = undefined;
    });
    return await looking;
  });
}
