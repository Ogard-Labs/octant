import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeThreadMessageQueueScope,
  decodeWindowId,
  type FolderThreadAccess,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { createRestrictedDeviceScope } from "../hostPersonScope";
import { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { createPersonSteering, type SteeredTurnLevels } from "./deviceSteering";

const windowId = decodeWindowId("94000000-0000-4000-8000-000000000001");
const phone = decodeWindowId("94000000-0000-4000-8000-000000000002");
const approveAndSteer = decodeWindowId("94000000-0000-4000-8000-000000000003");
const readOnly = decodeWindowId("94000000-0000-4000-8000-000000000004");
const fromHub = decodeWindowId("94000000-0000-4000-8000-000000000005");
const unknown = decodeWindowId("94000000-0000-4000-8000-000000000006");
const threadId = "94000000-0000-4000-8000-000000000010";
const scopeOf = (mode: ThreadRoute) => decodeThreadMessageQueueScope({ mode, threadId });

function setup(levels: SteeredTurnLevels | "none" | "unreadable" = "none") {
  const paired = new Set([phone, approveAndSteer, readOnly, fromHub].map(String));
  const full = new Set([phone, fromHub].map(String));
  const isPairedDevice = (id: typeof windowId) => paired.has(String(id));
  const holdToDevice = vi.fn<() => (() => void) | undefined>(() => () => undefined);
  const admit = createPersonSteering({
    isLocalWindowLive: (id) => String(id) === String(windowId),
    isPairedDevice,
    isRestrictedDevice: createRestrictedDeviceScope({
      isPairedDeviceScope: isPairedDevice,
      approvedByPerson: (id) => id !== String(fromHub),
      hasFullAccess: (id) => full.has(id),
    }),
    levels: () => (levels === "unreadable" ? undefined : levels),
    holdToDevice,
  });
  return { admit, holdToDevice, paired, full };
}

describe("who may send a message into the running turn", () => {
  it.each(["chat", "work", "code"] as const)(
    "takes one from a window here and from a device its person paired at Full, in %s",
    (mode) => {
      const { admit } = setup();
      expect(admit(scopeOf(mode), windowId)).toBeDefined();
      expect(admit(scopeOf(mode), phone)).toBeDefined();
    },
  );

  it.each([
    ["a device paired at Approve and steer", approveAndSteer],
    ["a Read only device", readOnly],
    ["a device only the hub introduced, whatever its level", fromHub],
    ["the host's own scope, which a routine runs under", ROUTINE_HOST_SCOPE_ID],
    ["an id that is neither a live window nor a paired device", unknown],
  ])("leaves one from %s for the next turn", (_who, scopeId) => {
    const { admit, holdToDevice } = setup();
    expect(admit(scopeOf("code"), scopeId)).toBeUndefined();
    expect(holdToDevice).not.toHaveBeenCalled();
  });

  it("asks again at each offer, so a phone revoked or lowered since it queued waits", () => {
    const { admit, paired, full } = setup();
    full.delete(String(phone));
    expect(admit(scopeOf("code"), phone)).toBeUndefined();
    full.add(String(phone));
    paired.delete(String(phone));
    expect(admit(scopeOf("code"), phone)).toBeUndefined();
  });
});

describe("the limits of a turn the device sends itself", () => {
  const levels = (running: FolderThreadAccess, own: FolderThreadAccess) => ({ running, own });

  it("keeps a phone's message out of a turn above the level its own turn would run at", () => {
    // A window's Full access for the session is that window's alone.
    expect(setup(levels("full-access", "ask-first")).admit(scopeOf("code"), phone)).toBeUndefined();
    // Auto answers asks the phone's own turn would raise.
    expect(setup(levels("auto", "ask-first")).admit(scopeOf("code"), phone)).toBeUndefined();
    // Work's routine keeps the level it was given.
    expect(
      setup(levels("auto-accept-edits", "plan")).admit(scopeOf("work"), phone),
    ).toBeUndefined();
    // A level the host cannot read is no proof.
    expect(setup("unreadable").admit(scopeOf("code"), phone)).toBeUndefined();
    expect(
      createPersonSteering({
        isLocalWindowLive: () => false,
        isPairedDevice: () => true,
        isRestrictedDevice: () => false,
        levels: () => "none",
        holdToDevice: () => undefined,
      })(scopeOf("chat"), phone),
    ).toBeUndefined();
  });

  it("takes one into a turn at that level or below it, and never compares a window's", () => {
    expect(setup(levels("ask-first", "ask-first")).admit(scopeOf("code"), phone)).toBeDefined();
    expect(setup(levels("plan", "full-access")).admit(scopeOf("work"), phone)).toBeDefined();
    const { admit, holdToDevice } = setup(levels("full-access", "ask-first"));
    expect(admit(scopeOf("code"), windowId)).toBeDefined();
    expect(holdToDevice).not.toHaveBeenCalled();
  });

  it("holds the turn to a device's limits before the runtime is asked, for that turn alone, and lifts it when the runtime declines", () => {
    const liveTurns = new LiveTurnRegistry();
    const admit = createPersonSteering({
      isLocalWindowLive: () => false,
      isPairedDevice: () => true,
      isRestrictedDevice: () => false,
      levels: () => "none",
      holdToDevice: (id) => liveTurns.holdToDevice(id),
    });
    // No turn of this thread is running, so there is none to hold.
    expect(admit(scopeOf("chat"), phone)).toBeUndefined();

    const turn = liveTurns.tracker(threadId, "chat-navigation");
    turn.begin("2026-12-26T12:00:00.000Z");
    expect(liveTurns.heldToDevice(threadId)).toBe(false);
    const declined = admit(scopeOf("chat"), phone);
    expect(liveTurns.heldToDevice(threadId)).toBe(true);
    declined?.declined();
    declined?.declined();
    expect(liveTurns.heldToDevice(threadId)).toBe(false);

    admit(scopeOf("chat"), phone);
    // A second message the runtime declines does not lift the first one's hold.
    admit(scopeOf("chat"), phone)?.declined();
    expect(liveTurns.heldToDevice(threadId)).toBe(true);
    turn.end("completed");
    expect(liveTurns.heldToDevice(threadId)).toBe(false);
    liveTurns.tracker(threadId, "chat-navigation").begin("2026-12-26T12:01:00.000Z");
    expect(liveTurns.heldToDevice(threadId)).toBe(false);
  });
});
