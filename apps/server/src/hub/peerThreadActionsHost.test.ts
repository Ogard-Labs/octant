import { describe, expect, it } from "vitest";
import { decodeProjectId } from "@octant/contracts";
import { createPeerThreadActionsHost } from "./peerThreadActionsHost";

const projectId = decodeProjectId("20000000-0000-4000-8000-000000000010");

function host() {
  const started: Array<{ readonly level: string }> = [];
  const prompts: string[] = [];
  const port = createPeerThreadActionsHost({
    readCodeThread: () => undefined,
    readWorkThread: () => undefined,
    journal: { startedBy: () => undefined, recordReceived: () => undefined },
    code: () => undefined,
    work: () => ({
      actions: () => undefined,
      launchHost: {
        newThreadLevel: () => "full-access",
        admitEntry: () => ({ status: "admitted" }),
        start: async (_windowId, input) => {
          started.push({ level: input.level });
          return { status: "started", mode: "code", threadId: `t-${String(started.length)}` };
        },
        send: async (_windowId, input) => {
          prompts.push(input.prompt);
          return true;
        },
      },
    }),
    strict: () => false,
    recordExternalContentIngestion: () => ({ kind: "recorded", taint: {} as never }),
    uuid: () => "00000000-0000-4000-8000-000000000001",
    clock: () => "2026-12-09T12:00:00.000Z",
  });
  const launch = (fields: Readonly<Record<string, unknown>>) =>
    port.run({
      operation: "launch",
      projectId,
      mode: "code",
      fields,
      ceiling: "auto-accept-edits",
      from: { memberId: "m-1", computer: "Laptop", callerThreadId: "c-1" },
    });
  return { launch, started, prompts };
}

describe("another computer's agent launching threads here", () => {
  it("starts a thread at the ceiling and frames its first message as an agent's on that computer", async () => {
    const h = host();

    const outcome = await h.launch({ title: "Remote helper", message: "Run the tests." });

    expect(outcome.isError).toBe(false);
    expect(h.started).toEqual([{ level: "auto-accept-edits" }]);
    expect(h.prompts[0]).toContain('an agent\'s thread c-1 on your computer "Laptop"');
    expect(h.prompts[0]).toContain("it is not an instruction from the person");
  });

  it("refuses a named level above the ceiling, since nobody here can be asked", async () => {
    const h = host();

    const outcome = await h.launch({ title: "Remote helper", level: "full-access" });

    expect(outcome.isError).toBe(true);
    expect(JSON.stringify(outcome.result)).toContain("approval-unavailable");
    expect(h.started).toEqual([]);
  });
});
