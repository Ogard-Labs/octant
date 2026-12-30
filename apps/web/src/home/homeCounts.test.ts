import { describe, expect, it } from "vitest";
import { homeDetail, homeGreeting } from "./homeCounts";
import { homeDateLabel } from "./homeDate";

const NOW = Date.parse("2026-12-04T10:00:00.000Z");
const DAY = homeDateLabel(NOW);

describe("the line under Home's title", () => {
  it.each([
    [{ needYou: 2, working: 1, finished: 0 }, 2, "Two threads need you and one is working."],
    [{ needYou: 1, working: 3, finished: 0 }, 1, "One thread needs you and three are working."],
    [{ needYou: 1, working: 0, finished: 0 }, 1, "One thread needs you."],
    [{ needYou: 0, working: 1, finished: 0 }, 0, "One thread is working."],
    [{ needYou: 0, working: 12, finished: 0 }, 0, "12 threads are working."],
    [{ needYou: 0, working: 0, finished: 0 }, 0, "Nothing needs you right now."],
    [{ needYou: 0, working: 0, finished: 1 }, 0, "One thread finished since you looked."],
    [{ needYou: 0, working: 0, finished: 4 }, 0, "Four threads finished since you looked."],
    [
      { needYou: 1, working: 0, finished: 2 },
      1,
      "One thread needs you and two finished since you looked.",
    ],
    [
      { needYou: 2, working: 1, finished: 3 },
      2,
      "Two threads need you, one is working and three finished since you looked.",
    ],
    [
      { needYou: 0, working: 0, failed: 2, finished: 1 },
      0,
      "Two threads failed and one finished since you looked.",
    ],
  ])("says %j in one sentence that leaves out a count of none", (counts, requests, sentence) => {
    expect(homeDetail(NOW, counts, requests)).toBe(sentence);
  });

  it("counts the requests themselves where no listed thread waits on one", () => {
    expect(homeDetail(NOW, { needYou: 0, working: 0, finished: 0 }, 1)).toBe(
      "One request needs you.",
    );
    expect(homeDetail(NOW, { needYou: 0, working: 2, finished: 0 }, 3)).toBe(
      "Three requests need you and two threads are working.",
    );
    expect(homeDetail(NOW, { needYou: 0, working: 1, finished: 1 }, 2)).toBe(
      "Two requests need you, one thread is working and one finished since you looked.",
    );
  });

  it("says items in Inbox once the count holds more than threads", () => {
    const more = { includesNonThreads: true };
    expect(homeDetail(NOW, { needYou: 3, working: 1, finished: 2, ...more }, 1)).toBe(
      "Three items are in Inbox, one thread is working and two finished since you looked.",
    );
    expect(homeDetail(NOW, { needYou: 1, working: 0, finished: 0, ...more }, undefined)).toBe(
      "One item is in Inbox.",
    );
  });

  it("claims nothing about what waits until the window's list has answered", () => {
    expect(homeDetail(NOW, { needYou: 0, working: 0, finished: 0 }, undefined)).toBe(DAY);
    expect(homeDetail(NOW, { needYou: 0, working: 1, finished: 0 }, undefined)).toBe(
      "One thread is working.",
    );
    expect(homeDetail(NOW, { needYou: 1, working: 0, finished: 0 }, undefined)).toBe(
      "One thread needs you.",
    );
  });
});

describe("Home's title", () => {
  const at = (hour: number) => new Date(2026, 11, 4, hour, 30).getTime();

  it("greets by the time of day where the window is", () => {
    expect(homeGreeting(at(5), undefined)).toBe("Good morning");
    expect(homeGreeting(at(11), undefined)).toBe("Good morning");
    expect(homeGreeting(at(12), undefined)).toBe("Good afternoon");
    expect(homeGreeting(at(18), undefined)).toBe("Good evening");
    expect(homeGreeting(at(3), undefined)).toBe("Good evening");
  });

  it("takes the first name the person gave in their profile, and none they did not", () => {
    expect(homeGreeting(at(9), "Ada Lovelace")).toBe("Good morning, Ada");
    expect(homeGreeting(at(9), "  Grace ")).toBe("Good morning, Grace");
    expect(homeGreeting(at(9), "   ")).toBe("Good morning");
  });
});
