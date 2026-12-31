// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { resetClock } from "./resetClock";

afterEach(() => {
  delete document.documentElement.dataset["octantTimestampFormat"];
});

const now = new Date(2026, 5, 2, 9, 0).getTime();
const today = new Date(2026, 5, 2, 15, 40);
const later = new Date(2026, 5, 4, 15, 40);

it("follows the clock the person chose, whichever time the app writes", () => {
  document.documentElement.dataset["octantTimestampFormat"] = "24h";
  expect(resetClock(today.toISOString(), now)).toBe("15:40");
  expect(resetClock(later.toISOString(), now)).toMatch(/^Thu,? 15:40$/u);
  expect(absoluteTimeFormatter.format(today)).toMatch(/15:40$/u);

  document.documentElement.dataset["octantTimestampFormat"] = "12h";
  expect(resetClock(today.toISOString(), now)).toMatch(/^0?3:40\sPM$/iu);
  expect(absoluteTimeFormatter.format(today)).toMatch(/3:40\sPM$/iu);
});
