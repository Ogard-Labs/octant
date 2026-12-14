import type { Duplex } from "node:stream";
import type { ComputerEndpoint, ComputerLinkInventory } from "@octant/contracts";
import { classifyRemoteListenerAddress } from "@octant/domain";

export interface ComputerSshRoute {
  readonly binding: string;
  readonly name: string;
  readonly origin: string;
  readonly dial: (signal: AbortSignal, current: () => boolean) => Promise<Duplex>;
}

type Routing = NonNullable<ComputerLinkInventory["links"][number]["routing"]>;

/** One verified link, shared by all its outbound services. A new grant
 * gets its own observations even when another link uses these addresses. */
export class PrivateComputerRoutes {
  readonly #origin: string;
  readonly #offer: (() => ComputerSshRoute | undefined) | undefined;
  #binding: string | undefined;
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
    offer?: () => ComputerSshRoute | undefined,
    binding?: string,
  ) {
    this.#origin = peer.origin;
    this.#offer = offer;
    this.#binding = binding;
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

  get sshBinding() {
    return this.#binding;
  }

  ssh() {
    const route = this.#offer?.();
    return route && route.binding === this.#binding ? route : undefined;
  }

  #paths() {
    return this.#binding ? [...this.#verified, "SSH"] : this.#verified;
  }

  #preferred() {
    if (this.#order) return this.#order;
    const elapsed = (origin: string) => this.#latency.get(origin) ?? Number.MAX_SAFE_INTEGER;
    return [...this.#paths()].sort(
      (a, b) =>
        Number(a === "SSH") - Number(b === "SSH") ||
        Number(this.#lan.has(b)) - Number(this.#lan.has(a)) ||
        elapsed(a) - elapsed(b),
    );
  }

  get version() {
    return this.#version;
  }

  preferenceFor(peer: ComputerEndpoint) {
    const order = this.#order;
    const origins = [peer.origin, ...(peer.routes ?? [])];
    if (
      this.#verified.length !== origins.length ||
      !this.#verified.every((origin) => origins.includes(origin))
    )
      return;
    if (order || this.#binding) return { order, version: this.#version, binding: this.#binding };
  }

  accepts(order: readonly string[] | null) {
    return (
      order === null ||
      (order.length === this.#paths().length &&
        this.#paths().every((origin) => order.includes(origin)))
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

  orderWithSsh(binding: string | undefined) {
    if (!this.#order) return null;
    const rest = this.#order.filter((path) => path !== "SSH");
    return binding ? [...rest, "SSH"] : rest.length > 1 ? rest : null;
  }

  selectSsh(binding: string | undefined) {
    this.#order = this.orderWithSsh(binding);
    this.#binding = binding;
    this.#retryAfter.delete("SSH");
    if (this.#last === "SSH") this.#last = undefined;
    this.#latency.delete("SSH");
    if (binding) this.#latency.set("SSH", 0);
    this.#version++;
  }

  describe(local = false): Routing {
    const route = local ? this.#offer?.() : undefined;
    return {
      ...(local && (route || this.#binding)
        ? {
            ssh: {
              name: this.#binding && route?.binding !== this.#binding ? "" : (route?.name ?? ""),
              binding: route?.binding ?? null,
              enabled: !!this.#binding,
            },
          }
        : {}),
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
