import { createHmac, randomBytes } from "node:crypto";

export type Clock = () => number;

interface Window {
  readonly start: number;
  readonly count: number;
}

/**
 * Fixed-window counts in memory of a fixed size. Nothing is written or
 * logged, so the service learns no more about a caller than the window it is
 * counting. When full it forgets the oldest window.
 */
export class WindowCounter {
  readonly #clock: Clock;
  readonly #windowMs: number;
  readonly #limit: number;
  readonly #capacity: number;
  readonly #windows = new Map<string, Window>();

  constructor(options: {
    readonly clock: Clock;
    readonly windowMs: number;
    readonly limit: number;
    readonly capacity: number;
  }) {
    this.#clock = options.clock;
    this.#windowMs = options.windowMs;
    this.#limit = options.limit;
    this.#capacity = options.capacity;
  }

  /** Counts one and answers the milliseconds to wait, 0 when it is within the limit. */
  take(key: string): number {
    const now = this.#clock();
    const held = this.#windows.get(key);
    const window: Window =
      held === undefined || now - held.start >= this.#windowMs ? { start: now, count: 0 } : held;
    if (window.count >= this.#limit) return window.start + this.#windowMs - now;
    // Set again at the end, so the first key in the map is the one idle longest.
    this.#windows.delete(key);
    if (this.#windows.size >= this.#capacity) {
      const oldest = this.#windows.keys().next().value;
      if (oldest !== undefined) this.#windows.delete(oldest);
    }
    this.#windows.set(key, { start: window.start, count: window.count + 1 });
    return 0;
  }

  /** Takes one counted before off again. */
  giveBack(key: string): void {
    const held = this.#windows.get(key);
    if (held === undefined || held.count === 0) return;
    this.#windows.set(key, { start: held.start, count: held.count - 1 });
  }
}

const HOUR = 60 * 60 * 1000;
const STRANGERS = 10_000;
const ADDRESS_SLOTS = 2 ** 16;

const CODE_WINDOWS = [
  // The hour first, so asking again within a full hour does not use up the day.
  { windowMs: HOUR, limit: 5 },
  { windowMs: 24 * HOUR, limit: 20 },
];

/**
 * At most 5 codes an hour and 20 a day for one address, listed or not, unless
 * other windows are given. The
 * count never forgets an address to make room for another: being remembered
 * for longer than a made-up one is how a listed address would show. Instead
 * each address has one of a fixed number of slots, which it shares with any
 * other that lands there, and only this process knows which.
 */
export class AddressLimits {
  readonly #key = randomBytes(32);
  readonly #windows: ReadonlyArray<WindowCounter>;

  constructor(
    clock: Clock,
    windows: ReadonlyArray<{ readonly windowMs: number; readonly limit: number }> = CODE_WINDOWS,
  ) {
    const capacity = ADDRESS_SLOTS;
    this.#windows = windows.map((window) => new WindowCounter({ clock, ...window, capacity }));
  }

  take(emailKey: string): boolean {
    const digest = createHmac("sha256", this.#key).update(emailKey).digest();
    const slot = String(digest.readUInt32BE(0) % ADDRESS_SLOTS);
    return this.#windows.every((window) => window.take(slot) === 0);
  }
}

/** Calls one network address may make. */
const NETWORK_LIMITS = {
  read: { windowMs: 60_000, limit: 600 },
  // Those that showed no sign-in: one that does is given back, and counted for its sign-in.
  socket: { windowMs: 60_000, limit: 240 },
  "sign-in": { windowMs: 10 * 60_000, limit: 20 },
  code: { windowMs: 10 * 60_000, limit: 40 },
} as const;
export type NetworkBucket = keyof typeof NETWORK_LIMITS;

export class NetworkLimits {
  readonly #counters: Readonly<Record<NetworkBucket, WindowCounter>>;
  readonly #waits: () => void;

  /** `waits` hears of each one that has to, and not who it is. */
  constructor(clock: Clock, waits: () => void = () => {}) {
    this.#waits = waits;
    const counter = (bucket: NetworkBucket) =>
      new WindowCounter({ clock, ...NETWORK_LIMITS[bucket], capacity: STRANGERS });
    this.#counters = {
      read: counter("read"),
      socket: counter("socket"),
      "sign-in": counter("sign-in"),
      code: counter("code"),
    };
  }

  take(bucket: NetworkBucket, address: string): number {
    const wait = this.#counters[bucket].take(networkKey(address));
    if (wait > 0) this.#waits();
    return wait;
  }

  giveBack(bucket: NetworkBucket, address: string): void {
    this.#counters[bucket].giveBack(networkKey(address));
  }
}

/**
 * Connections one signed-in device or computer may ask for. Every request an
 * app sends from away is a connection of its own, and an open thread sends
 * several a second at its busiest.
 */
export function signInSockets(clock: Clock): WindowCounter {
  return new WindowCounter({ clock, windowMs: 60_000, limit: 1_200, capacity: STRANGERS });
}

/**
 * Messages one computer may send while it is in contact: who may reach it, and
 * its answers to devices that ask it something. It says the first only when
 * that changes, and answers sixteen at a time.
 */
export function contactMessages(clock: Clock): WindowCounter {
  return new WindowCounter({ clock, windowMs: 60_000, limit: 600, capacity: STRANGERS });
}

/** An IPv6 caller usually holds a whole /64, so that is what is counted. */
export function networkKey(address: string): string {
  const bare = address.replace(/%.*$/, "").toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(bare)?.[1];
  if (mapped !== undefined) return mapped;
  if (!bare.includes(":")) return bare;
  const [head = "", tail] = bare.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array.from({ length: 8 - left.length - right.length }, () => "0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/**
 * The address a call counts against. `X-Forwarded-For` is a claim any caller
 * can make, so it is read only behind the deployment's own proxy, which
 * appends the peer it saw as the last entry.
 */
export function clientAddress(
  request: Request,
  socketAddress: string | undefined,
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const last = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
    if (last !== undefined && last !== "") return last;
  }
  return socketAddress ?? "unknown";
}
