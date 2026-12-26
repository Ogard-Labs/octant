import { expect, it, vi } from "vitest";
import { createProvisionHostPorts } from "./provisionHostPorts";

it("offers no routine port when a host has no routine builder", () => {
  const host = createProvisionHostPorts({
    shell: { currentRing: () => undefined, setReleaseRing: vi.fn() },
    profiles: { execute: vi.fn() },
    providers: { execute: vi.fn() },
    userScopeRef: "user",
    uuid: () => "55555555-5555-4555-8555-555555555555",
  });
  expect(host.routine).toBeUndefined();
});
