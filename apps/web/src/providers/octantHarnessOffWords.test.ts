import {
  OCTANT_HARNESS_OFF_MESSAGE,
  OCTANT_HARNESS_OFF_POOL_MESSAGE,
} from "@octant/domain/octant-harness-policy";
import { describe, expect, it } from "vitest";
import {
  octantHarnessOffMessage,
  octantHarnessOffNotices,
  octantHarnessOffPoolMessage,
  octantHarnessStandInMessage,
} from "./octantHarnessOffWords";

describe("what a thread says while Octant Harness is off", () => {
  it("says what the host says", () => {
    expect(octantHarnessOffMessage()).toBe(OCTANT_HARNESS_OFF_MESSAGE);
    expect(octantHarnessOffPoolMessage()).toBe(OCTANT_HARNESS_OFF_POOL_MESSAGE);
  });

  it("names the computer whose switch it is when that is another one", () => {
    expect(octantHarnessOffMessage("Studio")).toBe(
      "Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or choose another model.",
    );
    expect(octantHarnessOffPoolMessage("Studio")).toBe(
      "Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or turn off Use multiple models.",
    );
  });

  it("names the model that answers meanwhile, and the account the message goes to", () => {
    const standIn = { model: "GPT-5.5", account: "Codex" };
    expect(octantHarnessStandInMessage(standIn)).toBe(
      "Octant Harness is off. GPT-5.5 from Codex answers here.",
    );
    expect(octantHarnessStandInMessage(standIn, "Studio")).toBe(
      "Octant Harness is off on Studio. GPT-5.5 from Codex answers here.",
    );
  });

  it("holds Send with the reason, and says nothing without one", () => {
    const reason = octantHarnessOffMessage();
    expect(octantHarnessOffNotices(undefined)).toEqual([]);
    expect(octantHarnessOffNotices(reason)).toEqual([
      expect.objectContaining({ holdsSend: true, role: "status", text: reason }),
    ]);
  });
});
