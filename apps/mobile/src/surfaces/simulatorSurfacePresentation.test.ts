import { describe, expect, it } from "vitest";
import {
  appleProjectAtRoot,
  drawnScreenIn,
  jpegSize,
  shownSimulatorId,
  hasMoved,
  simulatorActionRequest,
  simulatorGestureFrom,
  pictureIsTurned,
  simulatorInputAccess,
} from "./simulatorSurfacePresentation";

const phoneScreen = { width: 1179, height: 2556 };

describe("where a touch lands on the Simulator's screen", () => {
  it("letterboxes a tall screen in a wide stage and measures touches from the drawn picture", () => {
    // 2556 tall drawn 500 high is 230.6 wide, centred in a 400-wide stage.
    const drawn = drawnScreenIn({ width: 400, height: 500 }, phoneScreen);
    expect(drawn.top).toBe(0);
    expect(drawn.height).toBe(500);
    expect(drawn.width).toBeCloseTo(230.63, 1);
    expect(drawn.left).toBeCloseTo(84.68, 1);

    const centre = { x: 200, y: 250, atMs: 0 };
    expect(
      simulatorGestureFrom(
        centre,
        { ...centre, atMs: 90 },
        { width: 400, height: 500 },
        phoneScreen,
      ),
    ).toEqual({ kind: "tap", point: { x: 590, y: 1278 } });
  });

  it("letterboxes a wide screen in a tall stage the other way", () => {
    const tablet = { width: 2732, height: 2048 };
    const stage = { width: 300, height: 600 };
    const drawn = drawnScreenIn(stage, tablet);
    expect(drawn.left).toBe(0);
    expect(drawn.width).toBe(300);
    expect(drawn.top).toBeCloseTo(187.56, 1);
    // The picture's top-left corner is the device's origin.
    const corner = { x: 0, y: drawn.top, atMs: 0 };
    expect(simulatorGestureFrom(corner, corner, stage, tablet)).toEqual({
      kind: "tap",
      point: { x: 0, y: 0 },
    });
  });

  it("ignores a press in the bars beside the picture, and reads a drag as a swipe", () => {
    const stage = { width: 400, height: 500 };
    const inBar = { x: 20, y: 250, atMs: 0 };
    expect(simulatorGestureFrom(inBar, inBar, stage, phoneScreen)).toBeUndefined();

    const down = { x: 200, y: 400, atMs: 0 };
    const up = { x: 200, y: 100, atMs: 250 };
    expect(simulatorGestureFrom(down, up, stage, phoneScreen)).toEqual({
      kind: "swipe",
      from: { x: 590, y: 2045 },
      to: { x: 590, y: 511 },
      durationMs: 250,
    });
  });

  it("turns a landscape Simulator's sideways frame, and turns touches back into the frame", () => {
    expect(pictureIsTurned("landscape", phoneScreen)).toBe(true);
    // A frame already wide, or a Simulator upright, draws as it comes.
    expect(pictureIsTurned("landscape", { width: 2556, height: 1179 })).toBe(false);
    expect(pictureIsTurned("portrait", phoneScreen)).toBe(false);
    expect(pictureIsTurned(undefined, phoneScreen)).toBe(false);

    // Turned a quarter clockwise, the frame's top edge sits on the right and
    // its bottom on the left, so a tap halfway down the left edge lands
    // halfway across the frame's bottom.
    const stage = { width: 800, height: 400 };
    const leftEdge = { x: 5, y: 200, atMs: 0 };
    expect(simulatorGestureFrom(leftEdge, leftEdge, stage, phoneScreen, true)).toEqual({
      kind: "tap",
      point: { x: 590, y: 2540 },
    });
  });

  it("measures nothing before the stage or the screen has a size", () => {
    const point = { x: 10, y: 10, atMs: 0 };
    expect(
      simulatorGestureFrom(point, point, { width: 0, height: 0 }, phoneScreen),
    ).toBeUndefined();
  });
});

describe("whether this phone may send input to the Simulator", () => {
  const person = { actsAsHostPerson: true } as const;

  it("sends nothing without a grant, an approval, or Full access, and says why", () => {
    const access = simulatorInputAccess({
      ...person,
      executionPolicy: "approval-gated",
      grantLive: false,
      canAskApproval: false,
    });
    expect(access.kind).toBe("closed");
    expect(access.kind === "closed" ? access.reason : "").toBe(
      "Input needs Full access, or an approval on the computer.",
    );
  });

  it("lets input ride Full access or a live grant, and offers to ask when it can", () => {
    expect(
      simulatorInputAccess({
        ...person,
        executionPolicy: "full-access",
        grantLive: false,
        canAskApproval: false,
      }),
    ).toEqual({ kind: "open" });
    expect(
      simulatorInputAccess({
        ...person,
        executionPolicy: "auto-accept-edits",
        grantLive: true,
        canAskApproval: false,
      }),
    ).toEqual({ kind: "open" });
    expect(
      simulatorInputAccess({
        ...person,
        executionPolicy: "approval-gated",
        grantLive: false,
        canAskApproval: true,
      }).kind,
    ).toBe("ask");
  });

  it("stops asking when the host says this session acts without it, and still only watches in Plan", () => {
    const settled = { ...person, grantLive: false, canAskApproval: true, actsWithoutAsking: true };
    expect(simulatorInputAccess({ ...settled, executionPolicy: "approval-gated" })).toEqual({
      kind: "open",
    });
    expect(simulatorInputAccess({ ...settled, executionPolicy: "plan" }).kind).toBe("closed");
  });

  it("lets a device its person paired at Approve and steer drive it and ask, and keeps Read only watching", () => {
    expect(
      simulatorInputAccess({
        actsAsHostPerson: false,
        accessLevel: "approve-and-steer",
        executionPolicy: "approval-gated",
        grantLive: false,
        canAskApproval: true,
      }).kind,
    ).toBe("ask");
    expect(
      simulatorInputAccess({
        actsAsHostPerson: false,
        accessLevel: "read-only",
        executionPolicy: "full-access",
        grantLive: true,
        canAskApproval: true,
      }).kind,
    ).toBe("closed");
  });

  it("keeps a device its person did not pair, and a thread that only plans, to watching", () => {
    const watching = simulatorInputAccess({
      actsAsHostPerson: false,
      executionPolicy: "full-access",
      grantLive: true,
      canAskApproval: true,
    });
    expect(watching.kind).toBe("closed");
    expect(watching.kind === "closed" ? watching.reason : "").toContain("Watching only");
    const planning = simulatorInputAccess({
      ...person,
      executionPolicy: "plan",
      grantLive: true,
      canAskApproval: true,
    });
    expect(planning.kind).toBe("closed");
    expect(planning.kind === "closed" ? planning.reason : "").toContain("Plan");
  });
});

describe("which Simulator the view shows", () => {
  const booted = (id: string) => ({ simulatorId: id, state: "booted" as const });

  it("shows the only booted Simulator, a chosen one, or the one an agent asked for", () => {
    expect(shownSimulatorId({ simulators: [booted("a")] })).toBe("a");
    expect(
      shownSimulatorId({ simulators: [booted("a"), booted("b")], chosen: "b", requested: "a" }),
    ).toBe("b");
    expect(shownSimulatorId({ simulators: [booted("a"), booted("b")], requested: "b" })).toBe("b");
  });

  it("asks rather than guessing when several run, and forgets a choice that stopped", () => {
    expect(shownSimulatorId({ simulators: [booted("a"), booted("b")] })).toBeUndefined();
    expect(
      shownSimulatorId({
        simulators: [{ simulatorId: "a", state: "shutdown" }, booted("b")],
        chosen: "a",
      }),
    ).toBe("b");
  });
});

describe("finding the thread's Xcode project", () => {
  it("takes a workspace or project at the checkout's root, preferring the workspace", () => {
    expect(
      appleProjectAtRoot([
        { path: "App.xcodeproj", kind: "directory" },
        { path: "App.xcworkspace", kind: "directory" },
        { path: "README.md", kind: "file" },
      ]),
    ).toBe("App.xcworkspace");
    expect(appleProjectAtRoot([{ path: "Tool.xcodeproj", kind: "directory" }])).toBe(
      "Tool.xcodeproj",
    );
    expect(appleProjectAtRoot([{ path: "src", kind: "directory" }])).toBeUndefined();
  });
});

describe("reading a frame's size", () => {
  it("reads the width and height a JPEG names in its frame header", () => {
    // SOI, an APP0 segment to skip, then SOF0 naming 2556 high and 1179 wide.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x09, 0xfc,
      0x04, 0x9b, 0x01, 0x01, 0x11, 0x00,
    ]);
    expect(jpegSize(jpeg)).toEqual({ width: 1179, height: 2556 });
    expect(jpegSize(new Uint8Array([0x00, 0x01]))).toBeUndefined();
  });
});

describe("what the phone asks of the Simulator", () => {
  const scope = {
    authority: {
      hostId: "4f70656e-4f72-4269-9474-4c6f63616c31",
      mode: "code",
      projectId: "b1000000-0000-4000-8000-000000000001",
      providerInstanceId: "b1000000-0000-4000-8000-000000000002",
      extension: { kind: "core" },
    },
    threadId: "b1000000-0000-4000-8000-000000000003",
    checkoutId: "b1000000-0000-4000-8000-000000000004",
  } as never;
  const request = (intent: Parameters<typeof simulatorActionRequest>[0]["intent"]) =>
    simulatorActionRequest({
      scope,
      simulatorId: "b1000000-0000-4000-8000-000000000005",
      intent,
      actionId: "b1000000-0000-4000-8000-000000000006",
      correlationId: "b1000000-0000-4000-8000-000000000007",
    });

  it("holds a finger down long enough for the device to read it as a hold", () => {
    expect(request({ kind: "long-press", point: { x: 590, y: 1278 } })).toMatchObject({
      kind: "long-press",
      point: { x: 590, y: 1278 },
      durationMs: 800,
      requestedBy: { kind: "local-user" },
    });
    expect(hasMoved({ x: 0, y: 0, atMs: 0 }, { x: 4, y: 4, atMs: 600 })).toBe(false);
    expect(hasMoved({ x: 0, y: 0, atMs: 0 }, { x: 0, y: 12, atMs: 100 })).toBe(true);
  });

  it("names the device's own pixels for a tap and both ends of a swipe, as the contract takes them", () => {
    expect(request({ kind: "tap", point: { x: 590, y: 1278 } })).toMatchObject({
      kind: "tap",
      point: { x: 590, y: 1278 },
      approval: { kind: "not-required" },
      requestedBy: { kind: "local-user" },
    });
    expect(
      request({
        kind: "swipe",
        from: { x: 590, y: 2045 },
        to: { x: 590, y: 511 },
        durationMs: 250,
      }),
    ).toMatchObject({
      kind: "swipe",
      point: { x: 590, y: 2045 },
      toPoint: { x: 590, y: 511 },
      durationMs: 250,
    });
    expect(request({ kind: "key-press", key: "home" })).toMatchObject({ key: "home" });
  });

  it("carries the approval that opened input, and refuses text that is only blank", () => {
    expect(
      simulatorActionRequest({
        scope,
        simulatorId: "b1000000-0000-4000-8000-000000000005",
        intent: { kind: "open-input" },
        actionId: "b1000000-0000-4000-8000-000000000006",
        correlationId: "b1000000-0000-4000-8000-000000000007",
        approvalId: "b1000000-0000-4000-8000-000000000008",
      }).approval,
    ).toEqual({ kind: "approved", approvalId: "b1000000-0000-4000-8000-000000000008" });
    expect(() => request({ kind: "type-text", text: "   " })).toThrow();
  });
});
