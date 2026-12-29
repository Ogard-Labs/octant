import { decodeNativeHarnessRouteDecision } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  nativeHarnessApprovalCall,
  nativeHarnessApprovalQuestion,
  nativeHarnessApprovalReason,
  nativeHarnessApprovalSessionAnswer,
  nativeHarnessRestartsLabel,
  nativeHarnessRouteSentence,
} from "./nativeHarnessSessionPolicy";

const candidate = (modelId: string) => ({
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId,
});
const decided = { decidedAt: "2026-09-05T12:05:00.000Z", rejected: [] };

describe("An approval's own words", () => {
  it("asks what the call does, says why, and shows the call without its tool's name", () => {
    const approval = {
      toolName: "bash",
      approvalClass: "shell-commands",
      summary: "bash: npm test",
    } as const;
    expect(nativeHarnessApprovalQuestion(approval)).toBe("Run a shell command");
    expect(nativeHarnessApprovalReason(approval)).toBe(
      "This thread asks before it runs a command.",
    );
    expect(nativeHarnessApprovalCall(approval)).toBe("npm test");
  });

  it("calls what a thread starts an agent", () => {
    expect(nativeHarnessApprovalQuestion({ toolName: "delegate" })).toBe("Start an agent");
  });

  it("still gives a reason for a class it has no words for", () => {
    expect(nativeHarnessApprovalReason({ approvalClass: "something-new" })).toBe(
      "This thread asks before it does this.",
    );
  });

  it("says that an agent asks, where the ask is an agent's own", () => {
    expect(
      nativeHarnessApprovalReason({ approvalClass: "shell-commands", source: {} as never }),
    ).toBe("This agent asks before it does this.");
  });

  it("offers an agent's ask an answer for the session only as the host marks it", () => {
    const id = "00000000-0000-4000-8000-000000000001" as never;
    const other = "00000000-0000-4000-8000-000000000002" as never;
    const agents = { id, source: {} as never };
    // The lead's own ask, as before.
    expect(nativeHarnessApprovalSessionAnswer({ id }, undefined)).toBe("offered");
    expect(nativeHarnessApprovalSessionAnswer({ id, singleUse: true }, undefined)).toBeUndefined();
    expect(nativeHarnessApprovalSessionAnswer(agents, undefined)).toBeUndefined();
    expect(
      nativeHarnessApprovalSessionAnswer(agents, [{ approvalId: other, session: "only" }]),
    ).toBeUndefined();
    for (const session of ["offered", "only", "host-only"] as const)
      expect(nativeHarnessApprovalSessionAnswer(agents, [{ approvalId: id, session }])).toBe(
        session,
      );
  });
});

describe("A session's facts in words", () => {
  it("names the job, the slot and the model of a routing decision", () => {
    expect(
      nativeHarnessRouteSentence(
        decodeNativeHarnessRouteDecision({
          ...decided,
          kind: "primary",
          job: "lead",
          slotId: "default",
          candidate: candidate("frontier-large"),
        }),
      ),
    ).toBe("lead → default (frontier-large)");
    expect(
      nativeHarnessRouteSentence(
        decodeNativeHarnessRouteDecision({
          ...decided,
          kind: "unroutable",
          job: "lead",
          slotId: "default",
          reason: "slot-empty",
        }),
      ),
    ).toBe("lead → default: no model (slot-empty)");
  });

  it("says nothing of a session that never restarted from a summary", () => {
    expect(nativeHarnessRestartsLabel(0)).toBeUndefined();
    expect(nativeHarnessRestartsLabel(1)).toBe("Once");
    expect(nativeHarnessRestartsLabel(3)).toBe("3 times");
  });
});
