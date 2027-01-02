import type { AgentRunId, ThreadDeliveryMark } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { deliveryScopeOrigin } from "./deliveryScopeOrigin";

describe("where a turn that brings a helper's result or question came from", () => {
  const device = { deviceId: "20000000-0000-4000-8000-000000000001" };
  const startedFrom = (runId: AgentRunId) =>
    ({ person: {}, device })[String(runId) as "person" | "device"];
  const of = (mark: Record<string, unknown> | undefined) =>
    deliveryScopeOrigin(mark as unknown as ThreadDeliveryMark | undefined, startedFrom);

  it("is what every run it brings was started with", () => {
    expect(of({ kind: "agent-result", runId: "person" })).toEqual({});
    expect(of({ kind: "agent-result", runId: "device" })).toEqual(device);
    expect(of({ kind: "agent-result", runId: "person", runIds: ["person", "device"] })).toEqual(
      device,
    );
    expect(of({ kind: "helper-question", requests: [{ runId: "person" }] })).toEqual({});
  });

  it("is nothing when one run was started without the scope", () => {
    expect(of({ kind: "agent-result", runId: "agent" })).toBeUndefined();
    expect(
      of({ kind: "agent-result", runId: "person", runIds: ["person", "agent"] }),
    ).toBeUndefined();
    expect(
      of({ kind: "helper-question", requests: [{ runId: "person" }, { runId: "agent" }] }),
    ).toBeUndefined();
  });

  it("is nothing for a report that names no run, nor a turn that brings none", () => {
    for (const kind of ["side-task-report", "delegation-result"])
      expect(of({ kind, runId: "person" })).toBeUndefined();
    expect(of(undefined)).toBeUndefined();
  });
});
