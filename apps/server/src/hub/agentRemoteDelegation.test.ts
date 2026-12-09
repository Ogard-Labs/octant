import { describe, expect, it } from "vitest";
import type { RemoteDelegationPort } from "../agentRun/agentRunDelegation";
import { heldToStartingMember } from "./agentRemoteDelegation";

describe("helpers of a thread another computer's agent started here", () => {
  const started: string[] = [];
  const port: RemoteDelegationPort = {
    start: async (input) => {
      started.push(input.targetMemberId);
      return {
        status: "delegated-remote",
        requestId: "r-1",
        targetMemberId: input.targetMemberId,
        state: "accepted",
      };
    },
  };
  const held = heldToStartingMember(port, (threadId) =>
    threadId === "held" ? { memberId: "m-laptop", fenced: true } : undefined,
  );
  const ask = (parentThreadId: string, targetMemberId: string) =>
    held.start({
      parentThreadId,
      windowId: "w-1",
      mode: "code",
      projectId: undefined,
      targetMemberId,
      targetProjectId: "p-1",
      task: "Run the tests.",
    });

  it("run on the computer that started the thread, and on no third one", async () => {
    expect((await ask("held", "m-laptop")).status).toBe("delegated-remote");
    expect((await ask("held", "m-desktop")).status).toBe("refused");
    expect((await ask("own", "m-desktop")).status).toBe("delegated-remote");
    expect(started).toEqual(["m-laptop", "m-desktop"]);
  });
});
