import { decodeWindowId, type WindowId } from "@octant/contracts";
import {
  FILE_THREADS_TOOL_NAME,
  HTML_VISUAL_TOOL_NAME,
  PLAYBOOKS_TOOL_NAME,
  SEND_TO_USER_TOOL_NAME,
  SUBMIT_OUTPUT_TOOL_NAME,
  WORKFLOWS_TOOL_NAME,
} from "@octant/plugin-host/platform-tools";
import { describe, expect, it } from "vitest";
import { ROUTINE_HOST_SCOPE_ID } from "./routineHostScope";
import {
  coordinatorScopeOriginOf,
  sharedScopeOrigin,
  platformToolOfferedUnderScope,
  turnHoldsCoordinatorScope,
  turnScopeCurrent,
  turnScopeTools,
} from "./turnScope";

const window = decodeWindowId("10000000-0000-4000-8000-000000000001");
const fullDevice = decodeWindowId("20000000-0000-4000-8000-000000000001");
const restrictedDevice = decodeWindowId("20000000-0000-4000-8000-000000000002");

function facts(registered: ReadonlyArray<WindowId>) {
  return {
    registeredWindowIds: () => registered,
    isPairedDeviceScope: (scopeId: WindowId) =>
      String(scopeId) === String(fullDevice) || String(scopeId) === String(restrictedDevice),
    isRestrictedDeviceScope: (scopeId: WindowId) => String(scopeId) === String(restrictedDevice),
  };
}

describe("whether a turn holds the scope a person gave its coordinator", () => {
  const outsideAgent = decodeWindowId("30000000-0000-4000-8000-000000000001");
  const holds = (scopeId: WindowId, live = facts([window])) =>
    turnHoldsCoordinatorScope(coordinatorScopeOriginOf(scopeId, live), live);

  it("is the person's own turn, a device's paired at Full, or one the host started from either", () => {
    for (const scope of [window, fullDevice]) expect(holds(scope)).toBe(true);
    expect(turnHoldsCoordinatorScope({}, facts([]))).toBe(true);
  });

  it("is never a restricted device's, a revoked device's or an outside agent's", () => {
    for (const scope of [restrictedDevice, outsideAgent]) expect(holds(scope)).toBe(false);
  });

  it("is nothing the host's id gives by itself, nor a turn that names no origin", () => {
    expect(coordinatorScopeOriginOf(ROUTINE_HOST_SCOPE_ID, facts([window]))).toBeUndefined();
    expect(holds(ROUTINE_HOST_SCOPE_ID)).toBe(false);
    expect(turnHoldsCoordinatorScope(undefined, facts([window]))).toBe(false);
  });

  it("is the least of what the turns it carries on had", () => {
    const device = { deviceId: String(fullDevice) };
    const other = { deviceId: String(restrictedDevice) };
    for (const [origins, shared] of [
      [[{}, {}], {}],
      [[{}, device], device],
      [[device, {}, device], device],
      [[device, other], undefined],
      [[{}, undefined], undefined],
      [[undefined, {}], undefined],
      [[], undefined],
    ] as const) {
      expect(sharedScopeOrigin(origins)).toEqual(shared);
    }
  });

  it("stays with a window's turn that outlives the window, and ends with a device's Full access", () => {
    let open: ReadonlyArray<WindowId> = [window];
    let restricted = false;
    let paired = true;
    const live = {
      registeredWindowIds: () => open,
      isPairedDeviceScope: (scopeId: WindowId) => paired && String(scopeId) === String(fullDevice),
      isRestrictedDeviceScope: () => restricted,
    };
    const fromWindow = coordinatorScopeOriginOf(window, live);
    const fromDevice = coordinatorScopeOriginOf(fullDevice, live);
    expect(turnHoldsCoordinatorScope(fromDevice, live)).toBe(true);
    open = [];
    restricted = true;
    expect(turnHoldsCoordinatorScope(fromWindow, live)).toBe(true);
    expect(turnHoldsCoordinatorScope(fromDevice, live)).toBe(false);
    restricted = false;
    paired = false;
    expect(turnHoldsCoordinatorScope(fromDevice, live)).toBe(false);
  });
});

describe("a turn's platform tools under each scope a turn runs as", () => {
  it("keeps a turn the host runs as itself, such as a routine's, able to use its tools with no window open", () => {
    expect(turnScopeCurrent(ROUTINE_HOST_SCOPE_ID, facts([]))).toBe(true);
  });

  it("keeps a turn from a device paired at Full able to use its tools, and refuses one paired below Full", () => {
    expect(turnScopeCurrent(fullDevice, facts([]))).toBe(true);
    expect(turnScopeCurrent(restrictedDevice, facts([]))).toBe(false);
  });

  it("refuses a window's turn once that window is no longer registered", () => {
    expect(turnScopeCurrent(window, facts([window]))).toBe(true);
    expect(turnScopeCurrent(window, facts([]))).toBe(false);
  });

  it("keeps a turn whose window has closed able to show a visual and submit its output, and nothing else", () => {
    let open: ReadonlyArray<WindowId> = [window];
    const allowed = turnScopeTools(window, { ...facts([]), registeredWindowIds: () => open });
    expect(allowed("octant_projects")).toBe(true);
    open = [];
    expect(allowed(HTML_VISUAL_TOOL_NAME)).toBe(true);
    expect(allowed(SUBMIT_OUTPUT_TOOL_NAME)).toBe(true);
    expect(allowed("octant_projects")).toBe(false);
    expect(allowed(SEND_TO_USER_TOOL_NAME)).toBe(false);
    expect(allowed()).toBe(false);
  });

  it("gives a revoked or restricted device's turn no tool, a visual included", () => {
    const revoked = turnScopeTools(fullDevice, {
      ...facts([window]),
      isPairedDeviceScope: () => false,
    });
    expect(revoked(HTML_VISUAL_TOOL_NAME)).toBe(false);
    expect(turnScopeTools(restrictedDevice, facts([window]))(HTML_VISUAL_TOOL_NAME)).toBe(false);
  });

  it("offers a turn the host runs as itself only its structured output and inline HTML, never tools that reach the host's Projects, settings, theme or Playbooks", () => {
    for (const name of [SUBMIT_OUTPUT_TOOL_NAME, HTML_VISUAL_TOOL_NAME]) {
      expect(platformToolOfferedUnderScope(name, ROUTINE_HOST_SCOPE_ID)).toBe(true);
    }
    for (const name of [
      "octant_projects",
      "octant_environment",
      "octant_theme",
      SEND_TO_USER_TOOL_NAME,
      PLAYBOOKS_TOOL_NAME,
      FILE_THREADS_TOOL_NAME,
      WORKFLOWS_TOOL_NAME,
    ]) {
      expect(platformToolOfferedUnderScope(name, ROUTINE_HOST_SCOPE_ID)).toBe(false);
    }
  });

  it("offers a window's or a paired device's turn every platform tool", () => {
    for (const scope of [window, fullDevice]) {
      expect(platformToolOfferedUnderScope("octant_projects", scope)).toBe(true);
      expect(platformToolOfferedUnderScope(SUBMIT_OUTPUT_TOOL_NAME, scope)).toBe(true);
    }
  });
});
