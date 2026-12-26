import { describe, expect, it } from "vitest";
import type { ForgeAdapter, ForgeKind } from "@octant/plugin-host/ports/forge";
import { createIntegrationHostPort } from "../integration/integrationHostPort";
import { ForgeAdapterRegistry } from "./forgeAdapterRegistry";

const unused = async (): Promise<never> => {
  throw new Error("never called");
};

const adapter = (overrides: Partial<ForgeAdapter> = {}): ForgeAdapter => ({
  kind: "forge-adapter",
  forge: "gitlab" as ForgeKind,
  displayName: "GitLab",
  capabilities: [],
  hosts: { claims: () => true, segments: { min: 2, max: 22 } },
  readRepository: unused,
  viewer: unused,
  listChangeRequests: unused,
  readChangeRequest: unused,
  ...overrides,
});

const ready = { installed: true, trusted: true, enabled: true };

describe("forge adapter registry", () => {
  it("registers a forge adapter through the integration host port and re-reads its plugin's facts on every lookup", () => {
    const registry = new ForgeAdapterRegistry();
    let facts = ready;
    const host = createIntegrationHostPort({
      registerForgeAdapter: registry.registrationFor("example.gitlab", () => facts),
    });
    const registration = host.registerForgeAdapter?.(adapter());
    expect(registration?.kind).toBe("registered");
    expect(registry.entries().map((entry) => entry.facts)).toEqual([ready]);
    facts = { ...ready, enabled: false };
    expect(registry.entries().map((entry) => entry.facts)).toEqual([facts]);
    if (registration?.kind === "registered") registration.release();
    expect(registry.entries()).toEqual([]);
  });

  it("refuses at registration an adapter that declares a capability without its method", () => {
    const registry = new ForgeAdapterRegistry();
    const register = registry.registrationFor("example.gitlab", () => ready);
    expect(register(adapter({ capabilities: ["merge"] }))).toEqual({ kind: "refused" });
    expect(registry.entries()).toEqual([]);
  });

  it("refuses a second adapter from the same plugin while the first is registered", () => {
    const registry = new ForgeAdapterRegistry();
    const register = registry.registrationFor("example.gitlab", () => ready);
    expect(register(adapter()).kind).toBe("registered");
    expect(register(adapter())).toEqual({ kind: "refused" });
  });
});
