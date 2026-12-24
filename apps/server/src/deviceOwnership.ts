import type { CodeThread, CodeThreadId } from "@octant/contracts";
import { ProcessAuthorityClock } from "./processAuthorityClock";

const IDLE_MS = 10 * 60_000;

type Owner = Pick<CodeThread, "id" | "projectId" | "bindingRevisionId" | "checkoutId" | "title">;

export interface DeviceUse {
  readonly id: string;
  readonly owner: Owner;
  readonly actor: CodeThreadId;
  readonly operation: string;
  readonly input: boolean;
}

interface Claim {
  readonly owner: Owner;
  readonly members: Set<CodeThreadId>;
  expires: number;
  timer?: ReturnType<typeof setTimeout>;
}

interface Refusal {
  readonly error: string;
  readonly message: string;
}

/**
 * One instance per host toolchain. Only the server chooses the owning thread.
 * A claim serializes access but never supplies a device approval or input grant.
 */
export class DeviceOwnership {
  readonly #now: () => number;
  readonly #claims = new Map<string, Claim>();
  readonly #busy = new Map<string, Promise<void>>();
  // A new set for each stretch of person input. Identity fences late observations.
  readonly #observed = new Map<string, Set<CodeThreadId>>();
  readonly #childBoots = new Map<string, { readonly actor: string; readonly forget: () => void }>();
  #closed = false;

  constructor(now = new ProcessAuthorityClock().now()) {
    this.#now = now;
  }

  /** A check before asking the person. Nothing is held across an approval wait. */
  refusal(use: DeviceUse): Refusal | undefined {
    if (this.#closed) return { error: "device-unavailable", message: "The device host closed." };
    const claim = this.#claim(use.id);
    if (claim && claim.owner.id !== use.owner.id) {
      const owner = claim.owner;
      // Titles are private to a Project. An opaque thread ID still identifies a foreign holder.
      const name =
        owner.projectId === use.owner.projectId
          ? JSON.stringify(owner.title.slice(0, 160)) + " (" + owner.id + ")"
          : owner.id;
      return {
        error: "device-in-use",
        message: `Thread ${name} is using this device. Wait for it to finish or choose another device.`,
      };
    }
    if (this.#busy.has(use.id)) {
      return {
        error: "device-busy",
        message: "A device action is still running. Wait for it to finish.",
      };
    }
    if (use.input && this.#observed.get(use.id)?.has(use.actor) === false) {
      return {
        error: "device-observation-stale",
        message:
          "The person used this device. Read it again with describe-ui or screenshot before sending input.",
      };
    }
    return undefined;
  }

  /** Check and reserve synchronously, after approval and before opening a pane or calling the host. */
  begin(use: DeviceUse) {
    const refused = this.refusal(use);
    if (refused) return { kind: "refused" as const, ...refused };
    const { id, owner, actor, operation } = use;
    const claim = this.#claims.get(id) ?? { owner, members: new Set<CodeThreadId>(), expires: 0 };
    this.#claims.set(id, claim);
    const done = Promise.withResolvers<void>();
    this.#busy.set(id, done.promise);
    const observed = this.#observed.get(id);
    const current = () =>
      this.#busy.get(id) === done.promise &&
      this.#claims.get(id) === claim &&
      (!use.input || this.#observed.get(id) === observed);
    return {
      kind: "claimed" as const,
      current,
      personUsed: () => this.#observed.has(id) && this.#observed.get(id) !== observed,
      finish: (succeeded: boolean) => {
        if (this.#busy.get(id) !== done.promise) return;
        this.#busy.delete(id);
        done.resolve();
        if (this.#claims.get(id) !== claim) return;
        if (succeeded && operation === "shutdown") {
          this.stopped(id);
          return;
        }
        if (!succeeded) {
          if (claim.members.size === 0 || claim.expires <= this.#now()) this.#release(id);
          return;
        }
        if (this.#childBoots.get(id)?.actor !== actor) this.#forgetBoot(id);
        claim.members.add(actor);
        if (operation === "describe-ui" || operation === "screenshot") observed?.add(actor);
        clearTimeout(claim.timer);
        claim.expires = this.#now() + IDLE_MS;
        claim.timer = setTimeout(() => this.#claim(id), IDLE_MS);
        claim.timer.unref();
      },
    };
  }

  /** Only newly delivered pane actions reach this method. A replay changes nothing. */
  personUsed(id: string): void {
    this.#observed.set(id, new Set());
    this.#forgetBoot(id);
  }

  stopped(id: string): void {
    this.#release(id);
    this.#observed.delete(id);
    this.#forgetBoot(id);
  }

  /** Inventory can still say off while a boot or test is in progress. */
  reconcile(running: ReadonlySet<string>): void {
    const tracked = new Set([
      ...this.#claims.keys(),
      ...this.#observed.keys(),
      ...this.#childBoots.keys(),
    ]);
    for (const id of tracked) {
      if (!running.has(id) && !this.#busy.has(id)) this.stopped(id);
    }
  }

  releaseInvalid(valid: (owner: Owner) => boolean): void {
    for (const [id, claim] of this.#claims) if (!valid(claim.owner)) this.#release(id);
  }

  releaseChild(actor: CodeThreadId): void {
    for (const [id, claim] of this.#claims) {
      if (claim.members.delete(actor) && claim.members.size === 0 && !this.#busy.has(id))
        this.#release(id);
    }
    for (const seen of this.#observed.values()) seen.delete(actor);
  }

  /** A later user assumes responsibility for a child's boot, including across restart. */
  childBoot(id: string, actor: string, forget: () => void): void {
    this.#forgetBoot(id);
    this.#childBoots.set(id, { actor, forget });
  }

  forgetChildBoot(id: string, actor: string): void {
    if (this.#childBoots.get(id)?.actor === actor) this.#childBoots.delete(id);
  }

  /** Recheck after the last action and exclude new claims through the shutdown probe and effect. */
  async cleanUp(
    id: string,
    actor: string,
    stop: (current: () => boolean) => Promise<boolean>,
    recover?: () => void,
  ): Promise<boolean> {
    while (this.#busy.has(id)) await this.#busy.get(id);
    if (this.#closed) return false;
    if (recover) {
      if (this.#claim(id) || this.#childBoots.has(id) || this.#observed.has(id)) return true;
      this.childBoot(id, actor, recover);
    }
    const boot = this.#childBoots.get(id);
    if (boot?.actor !== actor) return true;
    const current = () => this.#childBoots.get(id) === boot;
    const done = Promise.withResolvers<void>();
    this.#busy.set(id, done.promise);
    try {
      const stopped = await stop(current);
      if (stopped && current()) {
        this.#childBoots.delete(id);
        this.stopped(id);
      }
      // Keep the handoff hook after a failed stop. Another use must retire the restart record.
      return stopped || (!current() && !this.#closed);
    } finally {
      this.#busy.delete(id);
      done.resolve();
    }
  }

  close(): void {
    this.#closed = true;
    for (const id of this.#claims.keys()) this.#release(id);
    this.#observed.clear();
    this.#childBoots.clear();
  }

  #claim(id: string): Claim | undefined {
    const claim = this.#claims.get(id);
    if (!claim || this.#busy.has(id) || claim.expires > this.#now()) return claim;
    this.#release(id);
    return undefined;
  }

  #release(id: string): void {
    clearTimeout(this.#claims.get(id)?.timer);
    this.#claims.delete(id);
    this.#observed.get(id)?.clear();
  }

  #forgetBoot(id: string): void {
    const boot = this.#childBoots.get(id);
    this.#childBoots.delete(id);
    boot?.forget();
  }
}
