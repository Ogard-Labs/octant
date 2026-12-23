import { expect, it } from "vitest";
import { workingPill } from "./workingPillState";

const running = {
  live: true,
  sending: false,
  queued: false,
  needsPerson: false,
  parked: false,
};

it("says nothing at rest, and times only a turn that is under way", () => {
  expect(workingPill({ ...running, live: false })).toBeUndefined();
  expect(workingPill({ ...running, live: false, sending: true })).toEqual({
    label: "Working",
    showsClock: false,
  });
  expect(workingPill(running)).toEqual({ label: "Working", showsClock: true });
  expect(workingPill({ ...running, queued: true })).toEqual({ label: "Queued", showsClock: true });
});

it("names what the person must do before a turn that waits by itself", () => {
  const parked = { ...running, parked: true };
  expect(workingPill(parked)).toEqual({ label: "Waiting", showsClock: false });
  expect(workingPill({ ...parked, needsPerson: true })).toEqual({
    label: "Needs you",
    showsClock: false,
  });
  const retrying = { ...parked, retryLabel: "Retry 2" };
  expect(workingPill(retrying)?.label).toBe("Retry 2");
  expect(workingPill({ ...retrying, needsPerson: true })?.label).toBe("Needs you");
});

it("says a usage limit before anything else, with the time it has stood", () => {
  expect(
    workingPill({ ...running, needsPerson: true, parked: true, usageLimitLabel: "Usage limit" }),
  ).toEqual({ label: "Usage limit", showsClock: true });
});
