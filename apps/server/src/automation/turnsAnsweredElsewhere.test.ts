import { describe, expect, it } from "vitest";
import { AGENT_ACCESS_ORIGIN, type ClientPrincipal } from "../clientPrincipal";
import { createTurnsAnsweredElsewhere, turnArmsWaitUnasked } from "./turnsAnsweredElsewhere";

describe("a running turn that was answered away from a window here", () => {
  function turns() {
    let running: string | undefined = "turn-1";
    return {
      marks: createTurnsAnsweredElsewhere(() => running),
      run: (turn: string | undefined) => {
        running = turn;
      },
    };
  }

  it("is the person's own when they answered on a device they paired at Full access", () => {
    const { marks } = turns();
    marks.mark("thread", "host-person");
    expect(marks.answeredElsewhere("thread")).toBe(true);
    expect(marks.answeredByAnother("thread")).toBe(false);
  });

  it("is another's once any other device answered, whatever the person answers after", () => {
    const { marks } = turns();
    marks.mark("thread", "host-person");
    marks.mark("thread");
    marks.mark("thread", "host-person");
    expect(marks.answeredByAnother("thread")).toBe(true);
  });

  it("starts unmarked with the next turn", () => {
    const { marks, run } = turns();
    marks.mark("thread");
    run("turn-2");
    marks.mark("thread", "host-person");
    expect(marks.answeredByAnother("thread")).toBe(false);
    run(undefined);
    expect(marks.answeredElsewhere("thread")).toBe(false);
  });
});

describe("an agent's wait armed with no card", () => {
  const device = (fields: object): ClientPrincipal =>
    ({ kind: "remote-device", origin: "https://app.example.test", ...fields }) as never;
  const principals = {
    window: { kind: "local-window", windowId: "w", capabilityGeneration: 0 } as ClientPrincipal,
    full: device({ admittedBy: "host-person" }),
    narrower: device({ admittedBy: "host-person", accessLevel: "approve-and-steer" }),
    unproved: device({}),
    agent: device({ admittedBy: "host-person", origin: AGENT_ACCESS_ORIGIN }),
    none: undefined,
  };
  const fed = {
    nothing: [false, false, false],
    "the person from a device": [true, false, false],
    "anyone else": [true, true, false],
    "a device's message": [false, false, true],
  } as const;
  const armed = (fullAccess: boolean) =>
    Object.entries(principals).flatMap(([who, principal]) =>
      Object.entries(fed).flatMap(([what, [elsewhere, another, held]]) =>
        turnArmsWaitUnasked(
          { threadId: "t", fullAccess, principal },
          {
            answeredElsewhere: () => elsewhere,
            answeredByAnother: () => another,
            heldToDevice: () => held,
          },
        )
          ? [`${who}, fed by ${what}`]
          : [],
      ),
    );

  it("is the person's at Full access, from a window or a device they paired at Full access", () => {
    expect(armed(true)).toEqual([
      "window, fed by nothing",
      "window, fed by the person from a device",
      "window, fed by a device's message",
      "full, fed by nothing",
      "full, fed by the person from a device",
      "full, fed by a device's message",
    ]);
  });

  it("is a window's turn no device has fed below Full access", () => {
    expect(armed(false)).toEqual(["window, fed by nothing"]);
  });
});
