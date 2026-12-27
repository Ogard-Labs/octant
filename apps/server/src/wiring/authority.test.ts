import { decodeWindowId, type WindowId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { scopeActsAsPerson } from "./authority";

const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
const pairedAtFull = decodeWindowId("20000000-0000-4000-8000-000000000001");
const pairedBelowFull = decodeWindowId("20000000-0000-4000-8000-000000000002");
const unknown = decodeWindowId("20000000-0000-4000-8000-000000000003");

describe("scopeActsAsPerson", () => {
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId, capability: "A".repeat(43), now: Date.now() });
  const acts = (scopeId: WindowId) =>
    scopeActsAsPerson(
      {
        windowAuthorityStore,
        isPairedDeviceScope: (id) => id === pairedAtFull || id === pairedBelowFull,
        isRestrictedDeviceScope: (id) => id === pairedBelowFull,
      },
      scopeId,
    );

  it("passes the person's window and the device they paired at Full", () => {
    expect(acts(windowId)).toBe(true);
    expect(acts(pairedAtFull)).toBe(true);
  });

  it("passes no device held to less, no routine, and no scope it does not know", () => {
    expect(acts(pairedBelowFull)).toBe(false);
    expect(acts(ROUTINE_HOST_SCOPE_ID)).toBe(false);
    expect(acts(unknown)).toBe(false);
  });
});
