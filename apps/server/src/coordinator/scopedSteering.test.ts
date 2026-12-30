import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { describe, expect, it } from "vitest";
import {
  AWAY_SCOPE,
  AWAY_WORKER,
  checkoutThread,
  COORDINATOR,
  HOME_WORKER,
  NOW,
} from "./coordinatorAcrossProjects.test-support";
import { createScopedSteering } from "./scopedSteering";

const PHONE: CoordinatorScopeOrigin = { deviceId: "10000000-0000-4000-8000-0000000000d1" };
const DIRECTED = "20000000-0000-4000-8000-000000000011";
const TABLET: CoordinatorScopeOrigin = { deviceId: "10000000-0000-4000-8000-0000000000d2" };

function takes(
  threadId: string,
  turn: CoordinatorScopeOrigin | undefined,
  message: CoordinatorScopeOrigin | undefined,
  { spans = true, full = [PHONE, TABLET] } = {},
) {
  const threads = [
    checkoutThread(COORDINATOR, {
      coordinator: true,
      ...(spans ? { coordinatorScope: AWAY_SCOPE } : {}),
    }),
    checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR }),
    checkoutThread(AWAY_WORKER, { coordinatorThreadId: COORDINATOR }),
    checkoutThread(DIRECTED, {
      coordinatorDirection: {
        directionId: "50000000-0000-4000-8000-0000000000aa",
        coordinatorThreadId: COORDINATOR,
        since: NOW,
      },
    }),
  ];
  return createScopedSteering({
    runningTurn: () => (turn === undefined ? {} : { coordinatorScopeOrigin: turn }),
    readThread: (id) => threads.find((thread) => String(thread.id) === id),
    originStands: (origin) =>
      origin !== undefined &&
      (origin.deviceId === undefined || full.some(({ deviceId }) => deviceId === origin.deviceId)),
  })(threadId, message);
}

describe("a message for a running turn that holds a coordinator's scope", () => {
  it.each([
    ["no origin", {}, undefined, false],
    ["the person's", {}, {}, true],
    ["a Full device's into the person's turn", {}, PHONE, true],
    ["a device's into its own turn", PHONE, PHONE, true],
    ["the person's into a device's turn", PHONE, {}, true],
    ["another Full device's", PHONE, TABLET, true],
    ["no origin into a device's turn", PHONE, undefined, false],
    ["no origin into a turn without one", undefined, undefined, true],
  ])("enters only when its own origin stands: %s", (_name, turn, message, enters) => {
    expect(takes(COORDINATOR, turn, message)).toBe(enters);
    // A worker's words reach its coordinator with the origin of the worker's turn.
    expect(takes(HOME_WORKER, turn, message)).toBe(enters);
    expect(takes(AWAY_WORKER, turn, message)).toBe(enters);
    expect(takes(DIRECTED, turn, message)).toBe(enters);
  });

  it("waits once its device has lost Full access, also in that device's own turn", () => {
    expect(takes(COORDINATOR, {}, PHONE, { full: [TABLET] })).toBe(false);
    expect(takes(HOME_WORKER, PHONE, PHONE, { full: [TABLET] })).toBe(false);
  });

  it("enters as before where nobody works across Projects, and where no turn is known", () => {
    expect(takes(COORDINATOR, {}, undefined, { spans: false })).toBe(true);
    expect(takes(HOME_WORKER, {}, PHONE, { spans: false, full: [] })).toBe(true);
    const none = createScopedSteering({
      runningTurn: () => undefined,
      readThread: () => undefined,
      originStands: () => false,
    });
    expect(none(COORDINATOR, undefined)).toBe(true);
  });
});
