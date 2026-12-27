import type { ForgeAdapter } from "@octant/plugin-host/ports/forge";
import type { IntegrationSourceRegistration } from "@octant/plugin-host/ports/integration";
import {
  forgeAdapterDeclarationProblems,
  type ForgeAdapterActivationFacts,
  type ForgeAdapterEntry,
} from "@octant/plugin-host/forges";

/**
 * The forge adapters integrations registered through their host port. Each
 * integration holds one slot; a malformed adapter is refused at registration.
 * The owning plugin's facts are read again on every lookup, so the router
 * withholds a disabled or untrusted plugin's adapter before any call.
 */
export class ForgeAdapterRegistry {
  readonly #bindings = new Map<
    string,
    {
      readonly identity: object;
      readonly adapter: ForgeAdapter;
      readonly facts: () => ForgeAdapterActivationFacts;
    }
  >();

  /** The `registerForgeAdapter` member of one integration's host port. */
  registrationFor(
    pluginId: string,
    facts: () => ForgeAdapterActivationFacts,
  ): (adapter: ForgeAdapter) => IntegrationSourceRegistration {
    return (adapter) => {
      if (this.#bindings.has(pluginId)) return { kind: "refused" };
      if (forgeAdapterDeclarationProblems(adapter).length > 0) return { kind: "refused" };
      const identity = {};
      this.#bindings.set(pluginId, { identity, adapter, facts });
      return {
        kind: "registered",
        release: () => {
          if (this.#bindings.get(pluginId)?.identity === identity) this.#bindings.delete(pluginId);
        },
      };
    };
  }

  entries(): ReadonlyArray<ForgeAdapterEntry> {
    return [...this.#bindings].map(([pluginId, binding]) => ({
      pluginId,
      adapter: binding.adapter,
      facts: binding.facts(),
    }));
  }
}
