import { describe, expect, it } from "vitest";
import { homeAtLaunch, noThreadsYet } from "./homeAtLaunch";

describe("what a window opens on", () => {
  it("opens Home when it has no thread to put back and any list holds a thread", () => {
    expect(homeAtLaunch({ restored: "new-thread", setupShown: false, lists: [0, 3, 0] })).toBe(
      "home",
    );
    // A thread in one list is enough while another still loads.
    expect(
      homeAtLaunch({ restored: "new-thread", setupShown: false, lists: ["loading", 1, 0] }),
    ).toBe("home");
  });

  it("stays on New thread when the host has no thread at all", () => {
    expect(homeAtLaunch({ restored: "new-thread", setupShown: false, lists: [0, 0, 0] })).toBe(
      "stay",
    );
    expect(
      homeAtLaunch({ restored: "new-thread", setupShown: false, lists: [0, "unavailable", 0] }),
    ).toBe("stay");
  });

  it("waits while a list that could hold the first thread is loading", () => {
    expect(
      homeAtLaunch({ restored: "new-thread", setupShown: false, lists: [0, "loading", 0] }),
    ).toBe("wait");
  });

  it("leaves a restored thread or page, and first-run setup, as they are", () => {
    expect(homeAtLaunch({ restored: "other", setupShown: false, lists: [4, 0, 0] })).toBe("stay");
    expect(homeAtLaunch({ restored: "new-thread", setupShown: true, lists: [4, 0, 0] })).toBe(
      "stay",
    );
  });
});

describe("a person with no thread yet", () => {
  it("has none in any list, and every list has been read", () => {
    expect(noThreadsYet([0, 0, 0])).toBe(true);
    expect(noThreadsYet([0, 0, 2])).toBe(false);
    expect(noThreadsYet([0, "loading", 0])).toBe(false);
    expect(noThreadsYet([0, "unavailable", 0])).toBe(false);
  });
});
