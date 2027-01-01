import { describe, expect, it } from "vitest";
import { createTurnsAnsweredElsewhere } from "./turnsAnsweredElsewhere";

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
