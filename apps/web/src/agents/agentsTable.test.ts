import { describe, expect, it } from "vitest";
import { agentStatusTone, runTimeCell, startedCell, usageCell } from "./agentsTable";

const now = "2026-08-01T12:00:00.000Z";

describe("agent table cells", () => {
  it("reads a live run's time up to now", () => {
    const base = { createdAt: "2026-08-01T10:00:00.000Z", updatedAt: "2026-08-01T10:12:00.000Z" };
    expect(runTimeCell({ ...base, lifecycleStatus: "running" }, now)).toBe("2h");
  });

  it("leaves a stopped run's time blank, because acknowledging it later moves its last update", () => {
    // Completed at 10:05, acknowledged at 14:00: the run did not work for four hours.
    const acknowledged = {
      createdAt: "2026-08-01T10:00:00.000Z",
      updatedAt: "2026-08-01T14:00:00.000Z",
    };
    expect(runTimeCell({ ...acknowledged, lifecycleStatus: "completed" }, now)).toBe("");
    expect(runTimeCell({ ...acknowledged, lifecycleStatus: "failed" }, now)).toBe("");
  });

  it("leaves the run time blank for a run that has not begun", () => {
    const base = { createdAt: "2026-08-01T11:59:00.000Z", updatedAt: "2026-08-01T11:59:00.000Z" };
    expect(runTimeCell({ ...base, lifecycleStatus: "queued" }, now)).toBe("");
    expect(runTimeCell({ ...base, lifecycleStatus: "starting" }, now)).toBe("");
  });

  it("says when a run started in the short ages the rest of the app uses", () => {
    expect(startedCell("2026-08-01T11:48:00.000Z", now)).toBe("12m ago");
    expect(startedCell("2026-08-01T11:59:50.000Z", now)).toBe("just now");
    // A whole hour read "18h 0m ago" beside "2h ago" on a board card.
    expect(startedCell("2026-07-31T18:00:00.000Z", now)).toBe("18h ago");
    expect(startedCell("2026-07-30T03:00:00.000Z", now)).toBe("2d ago");
  });

  it("shows usage only when a provider reported it, and an estimate as a word", () => {
    expect(
      usageCell({
        usageQuality: "provider-reported",
        usage: { inputTokens: 12_000, outputTokens: 3_400 },
      }),
    ).toEqual({ primary: "15.4k", secondary: "12k in · 3.4k out" });
    expect(usageCell({ usageQuality: "estimated" })).toEqual({
      primary: "Estimated",
      secondary: "",
    });
    expect(usageCell({ usageQuality: "unavailable" })).toEqual({ primary: "", secondary: "" });
    expect(usageCell({ usageQuality: "stale" })).toEqual({ primary: "", secondary: "" });
  });

  it("marks a running run as work under way, apart from a cancelled one, and never in the accent", () => {
    // Running and cancelled were both grey, so the run that mattered did not stand out.
    expect(agentStatusTone("running")).toBe("progress");
    expect(agentStatusTone("cancelled")).toBe("neutral");
  });

  it("gives failed and interrupted runs one tone and a cancelled run a neutral one", () => {
    expect(agentStatusTone("failed")).toBe("negative");
    expect(agentStatusTone("interrupted")).toBe("negative");
    expect(agentStatusTone("cancelled")).toBe("neutral");
    expect(agentStatusTone("waiting")).toBe("neutral");
    expect(agentStatusTone("completed")).toBe("positive");
  });
});
