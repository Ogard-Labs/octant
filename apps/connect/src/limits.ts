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
}

const HOUR = 60 * 60 * 1000;
const STRANGERS = 10_000;

/**
 * At most 5 codes an hour and 20 a day for one address, listed or not. Listed
 * addresses are counted apart, so asking for thousands of made-up ones never
 * makes the service forget a real one's count.
 */
export class AddressLimits {
  readonly #listed: ReadonlyArray<WindowCounter>;
  readonly #others: ReadonlyArray<WindowCounter>;

  constructor(clock: Clock) {
    const pair = (capacity: number) => [
      // The hour first, so asking again within a full hour does not use up the day.
      new WindowCounter({ clock, windowMs: HOUR, limit: 5, capacity }),
      new WindowCounter({ clock, windowMs: 24 * HOUR, limit: 20, capacity }),
    ];
    this.#listed = pair(Number.POSITIVE_INFINITY);
    this.#others = pair(STRANGERS);
  }

  take(emailKey: string, listed: boolean): boolean {
    return (listed ? this.#listed : this.#others).every((counter) => counter.take(emailKey) === 0);
  }
}

/** Calls one network address may make. */
const NETWORK_LIMITS = {
  read: { windowMs: 60_000, limit: 600 },
  socket: { windowMs: 60_000, limit: 240 },
  "sign-in": { windowMs: 10 * 60_000, limit: 20 },
  code: { windowMs: 10 * 60_000, limit: 40 },
} as const;
export type NetworkBucket = keyof typeof NETWORK_LIMITS;

export class NetworkLimits {
  readonly #counters: Readonly<Record<NetworkBucket, WindowCounter>>;

  constructor(clock: Clock) {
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
    return this.#counters[bucket].take(networkKey(address));
  }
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
