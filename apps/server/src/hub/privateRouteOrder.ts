import type { ComputerEndpoint, ComputerLinkInventory } from "@octant/contracts";
import { classifyRemoteListenerAddress } from "@octant/domain";

type Routing = NonNullable<ComputerLinkInventory["links"][number]["routing"]>;

/** One verified link, shared by all its outbound services. A new grant
 * gets its own observations even when another link uses these addresses. */
export class PrivateComputerRoutes {
  readonly #origin: string;
  readonly #automatic: readonly string[];
  readonly #now: () => number;
  readonly #retryAfter = new Map<string, number>();
  readonly #connected = new Set<string>();
  #last: string | undefined;
  #order: readonly string[] | null = null;
  #version: number;

  constructor(
    peer: ComputerEndpoint,
    now: () => number,
    version: number,
    order: readonly string[] | null,
  ) {
    this.#origin = peer.origin;
    this.#now = now;
    const lan = (origin: string) =>
      classifyRemoteListenerAddress(new URL(origin).hostname.replace(/^\[|\]$/g, "")) ===
      "lan-private";
    this.#automatic = [peer.origin, ...(peer.routes ?? [])].sort(
      (a, b) => Number(lan(b)) - Number(lan(a)),
    );
    this.#version = version;
    if (order && this.accepts(order)) this.#order = [...order];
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
      (order.length === this.#automatic.length &&
        this.#automatic.every((origin) => order.includes(origin)))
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
      paths: (this.#order ?? this.#automatic).map((origin) => ({
        origin,
        state: this.#retryAfter.has(origin)
          ? "unreachable"
          : this.#last === origin
            ? "last-used"
            : this.#connected.has(origin)
              ? "standby"
              : "untried",
      })),
    };
  }

  candidates(origin: string) {
    if (origin !== this.#origin) throw new Error("The listener changed.");
    const now = this.#now();
    return [...(this.#order ?? this.#automatic)].sort(
      (a, b) => Number(this.#delayed(a, now)) - Number(this.#delayed(b, now)),
    );
  }

  connected(origin: string) {
    this.#retryAfter.delete(origin);
    this.#connected.add(origin);
    this.#last = origin;
  }

  failedDial(origin: string) {
    this.#retryAfter.set(origin, this.#now() + 30_000);
    this.#connected.delete(origin);
    if (this.#last === origin) this.#last = undefined;
  }
}
