import { describe, expect, it } from "vitest";
import { homeDetail } from "./homeCounts";
import { homeDateLabel } from "./homeDate";

const NOW = Date.parse("2026-12-04T10:00:00.000Z");
const DAY = homeDateLabel(NOW);

describe("the line under Home's title", () => {
  it.each([
    [{ needYou: 2, working: 1 }, 2, "Two threads need you and one is working."],
    [{ needYou: 1, working: 3 }, 1, "One thread needs you and three are working."],
    [{ needYou: 1, working: 0 }, 1, "One thread needs you."],
    [{ needYou: 0, working: 1 }, 0, "One thread is working."],
    [{ needYou: 0, working: 12 }, 0, "12 threads are working."],
    [{ needYou: 0, working: 0 }, 0, "Nothing needs you right now."],
  ])("says %j in one sentence that leaves out a count of none", (counts, requests, sentence) => {
    expect(homeDetail(NOW, counts, requests)).toBe(`${DAY}. ${sentence}`);
  });

  it("counts the requests themselves where no listed thread waits on one", () => {
    expect(homeDetail(NOW, { needYou: 0, working: 0 }, 1)).toBe(`${DAY}. One request needs you.`);
    expect(homeDetail(NOW, { needYou: 0, working: 2 }, 3)).toBe(
      `${DAY}. Three requests need you and two threads are working.`,
    );
  });

  it("claims nothing about what waits until the window's list has answered", () => {
    expect(homeDetail(NOW, { needYou: 0, working: 0 }, undefined)).toBe(DAY);
    expect(homeDetail(NOW, { needYou: 0, working: 1 }, undefined)).toBe(
      `${DAY}. One thread is working.`,
    );
    expect(homeDetail(NOW, { needYou: 1, working: 0 }, undefined)).toBe(
      `${DAY}. One thread needs you.`,
    );
  });
});
