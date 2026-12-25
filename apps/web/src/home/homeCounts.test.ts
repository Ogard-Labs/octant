import { describe, expect, it } from "vitest";
import { homeDetail } from "./homeCounts";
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
  ])("says %j in one sentence that leaves out a count of none", (counts, requests, sentence) => {
    expect(homeDetail(NOW, counts, requests)).toBe(`${DAY}. ${sentence}`);
  });

  it("counts the requests themselves where no listed thread waits on one", () => {
    expect(homeDetail(NOW, { needYou: 0, working: 0, finished: 0 }, 1)).toBe(
      `${DAY}. One request needs you.`,
    );
    expect(homeDetail(NOW, { needYou: 0, working: 2, finished: 0 }, 3)).toBe(
      `${DAY}. Three requests need you and two threads are working.`,
    );
    expect(homeDetail(NOW, { needYou: 0, working: 1, finished: 1 }, 2)).toBe(
      `${DAY}. Two requests need you, one thread is working and one finished since you looked.`,
    );
  });

  it("says items in Inbox once the count holds more than threads", () => {
    const more = { includesNonThreads: true };
    expect(homeDetail(NOW, { needYou: 3, working: 1, finished: 2, ...more }, 1)).toBe(
      `${DAY}. Three items are in Inbox, one thread is working and two finished since you looked.`,
    );
    expect(homeDetail(NOW, { needYou: 1, working: 0, finished: 0, ...more }, undefined)).toBe(
      `${DAY}. One item is in Inbox.`,
    );
  });

  it("claims nothing about what waits until the window's list has answered", () => {
    expect(homeDetail(NOW, { needYou: 0, working: 0, finished: 0 }, undefined)).toBe(DAY);
    expect(homeDetail(NOW, { needYou: 0, working: 1, finished: 0 }, undefined)).toBe(
      `${DAY}. One thread is working.`,
    );
    expect(homeDetail(NOW, { needYou: 1, working: 0, finished: 0 }, undefined)).toBe(
      `${DAY}. One thread needs you.`,
    );
  });
});
