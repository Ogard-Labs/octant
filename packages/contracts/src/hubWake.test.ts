import { describe, expect, it } from "vitest";
import { decodeDirectWakeReport, decodeDirectWakeRequest } from "./hubWake";

const routineId = "A".repeat(24);
const nextAt = "2026-10-29T10:00:00.000Z";
const report = { ownerVersion: 1, times: [{ routineId, nextAt }] };

describe("wake reminders between two linked computers", () => {
  it("carry opaque ids and times, with a hardware address only when one is given", () => {
    expect(decodeDirectWakeReport(report).times).toHaveLength(1);
    expect(
      decodeDirectWakeReport({ ...report, hardwareAddress: "aa:bb:cc:dd:ee:ff" }).hardwareAddress,
    ).toBe("aa:bb:cc:dd:ee:ff");
    expect(() => decodeDirectWakeReport({ ...report, hardwareAddress: "AA-BB" })).toThrow();
  });

  it("refuse a report with no positive whole link version", () => {
    for (const ownerVersion of [undefined, 0, 1.5]) {
      expect(() => decodeDirectWakeReport({ ...report, ownerVersion })).toThrow();
    }
  });

  it("refuse any field that could carry what a routine is", () => {
    for (const extra of ["prompt", "projectId", "profileId", "name", "schedule", "memberId"]) {
      expect(() => decodeDirectWakeReport({ ...report, [extra]: "x" })).toThrow();
      expect(() =>
        decodeDirectWakeReport({ ...report, times: [{ routineId, nextAt, [extra]: "x" }] }),
      ).toThrow();
    }
  });

  it("refuse an id short enough to be a routine's own, and one named twice", () => {
    const times = (...ids: string[]) => ({
      ...report,
      times: ids.map((id) => ({ routineId: id, nextAt })),
    });
    expect(() => decodeDirectWakeReport(times("short"))).toThrow();
    expect(() => decodeDirectWakeReport(times(routineId, routineId))).toThrow();
  });

  it("ask about one id and one time, and can never ask for a run", () => {
    const nudge = {
      kind: "nudge",
      ownerVersion: 1,
      senderVersion: 1,
      routineId,
      occurrenceAt: nextAt,
    };
    expect(decodeDirectWakeRequest(nudge)).toMatchObject({ routineId });
    expect(() => decodeDirectWakeRequest({ ...nudge, run: true })).toThrow();
  });
});
