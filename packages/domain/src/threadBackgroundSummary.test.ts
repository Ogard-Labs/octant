import { describe, expect, it } from "vitest";
import { threadBackgroundSummary } from "./threadBackgroundSummary";

const pullRequest = (paused = false) => ({ paused, target: {} });
const none = { tasks: 0, pullRequests: [], wakeups: [], agents: 0 } as const;

describe("What an idle thread runs or waits on", () => {
  it("leaves a single entry to say what it is", () => {
    expect(threadBackgroundSummary({ ...none, tasks: 1 })).toBe("Running");
    expect(threadBackgroundSummary({ ...none, agents: 1 })).toBe("Waiting on 1 agent");
    expect(threadBackgroundSummary({ ...none, pullRequests: [pullRequest(true)] })).toBe("Paused");
    expect(threadBackgroundSummary({ ...none, wakeups: [{ status: "missed" }] })).toBe(
      "Missed wake-up",
    );
  });

  it("counts each kind when there is more than one entry", () => {
    expect(threadBackgroundSummary({ ...none, tasks: 2 })).toBe("Running 2 tasks");
    expect(threadBackgroundSummary({ ...none, wakeups: [{ status: "pending" }], agents: 1 })).toBe(
      "Waiting on 1 wake-up, 1 agent",
    );
    expect(
      threadBackgroundSummary({ ...none, pullRequests: [pullRequest(true), pullRequest(true)] }),
    ).toBe("Paused on 2 pull requests");
    expect(
      threadBackgroundSummary({
        ...none,
        pullRequests: [pullRequest(), { paused: false, target: { forge: "gitlab" } }],
      }),
    ).toBe("Waiting on 1 pull request, 1 merge request");
    expect(
      threadBackgroundSummary({
        tasks: 2,
        pullRequests: [pullRequest()],
        wakeups: [{ status: "pending" }],
        agents: 1,
      }),
    ).toBe("Running 2 tasks, waiting on 1 pull request, 1 wake-up, 1 agent");
  });
});
