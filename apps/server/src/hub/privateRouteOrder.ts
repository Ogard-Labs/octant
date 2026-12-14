import type { ComputerEndpoint, ComputerLinkInventory } from "@octant/contracts";
import { classifyRemoteListenerAddress } from "@octant/domain";

type Routing = NonNullable<ComputerLinkInventory["links"][number]["routing"]>;

/** One verified link, shared by all its outbound services. A new grant
 * gets its own observations even when another link uses these addresses. */
export class PrivateComputerRoutes {
  readonly #origin: string;
  readonly #verified: readonly string[];
  readonly #lan: ReadonlySet<string>;
  readonly #now: () => number;
  readonly #retryAfter = new Map<string, number>();
  readonly #latency: Map<string, number>;
  #last: string | undefined;
  #order: readonly string[] | null = null;
  #version: number;

  constructor(
    peer: ComputerEndpoint,
    now: () => number,
    version: number,
    order: readonly string[] | null,
    timings?: ReadonlyMap<string, number>,
  ) {
    this.#origin = peer.origin;
    this.#now = now;
    const lan = (origin: string) =>
      classifyRemoteListenerAddress(new URL(origin).hostname.replace(/^\[|\]$/g, "")) ===
      "lan-private";
    this.#verified = [peer.origin, ...(peer.routes ?? [])];
    this.#lan = new Set(this.#verified.filter(lan));
    this.#latency = new Map(timings);
    this.#version = version;
    if (order && this.accepts(order)) this.#order = [...order];
  }

  #preferred() {
    if (this.#order) return this.#order;
    const elapsed = (origin: string) => this.#latency.get(origin) ?? Number.MAX_SAFE_INTEGER;
    return [...this.#verified].sort(
      (a, b) => Number(this.#lan.has(b)) - Number(this.#lan.has(a)) || elapsed(a) - elapsed(b),
    );
  }

  get version() {
    return this.#version;
  }

  preferenceFor(peer: ComputerEndpoint) {
    const order = this.#order;
    const origins = [peer.origin, ...(peer.routes ?? [])];
    return order &&
      order.length === origins.length &&
      order.every((origin) => origins.includes(origin))
      ? { order, version: this.#version }
      : undefined;
  }

  accepts(order: readonly string[] | null) {
    return (
      order === null ||
      (order.length === this.#verified.length &&
        this.#verified.every((origin) => order.includes(origin)))
    );
  }

  ordered(order: readonly string[] | null) {
    if (!this.accepts(order)) throw new Error("The approved routes changed.");
    this.#order = order ? [...order] : null;
    this.#version += 1;
  }

  #delayed(origin: string, now: number) {
    return (this.#retryAfter.get(origin) ?? 0) > now;
  }

  describe(): Routing {
    return {
      version: this.#version,
      manual: this.#order !== null,
      paths: this.#preferred().map((origin) => ({
        origin,
        state: this.#retryAfter.has(origin)
          ? "unreachable"
          : this.#last === origin
            ? "last-used"
            : this.#latency.has(origin)
              ? "standby"
              : "untried",
      })),
    };
  }

  candidates(origin: string) {
    if (origin !== this.#origin) throw new Error("The listener changed.");
    const now = this.#now();
    return [...this.#preferred()].sort(
      (a, b) => Number(this.#delayed(a, now)) - Number(this.#delayed(b, now)),
    );
  }

  connected(origin: string, elapsedMs: number) {
    this.#retryAfter.delete(origin);
    this.#latency.set(origin, elapsedMs);
    this.#last = origin;
  }

  failedDial(origin: string) {
    this.#retryAfter.set(origin, this.#now() + 30_000);
    if (this.#last === origin) this.#last = undefined;
  }
}
