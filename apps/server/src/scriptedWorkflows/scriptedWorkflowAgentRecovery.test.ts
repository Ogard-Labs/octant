import { afterEach, describe, expect, it, vi } from "vitest";
import { heldReply, RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.close();
});

async function realHost(): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  await host.start();
  return host;
}

describe("a workflow's turns after a restart", () => {
  it("restart continuation leaves a workflow turn alone and records only the cut-off", async () => {
    const host = await realHost();
    const held = heldReply();
    host.provider.respond = () => held.reply;
    const definitionId = host.enable();
    const runId = await host.startRun(definitionId);
    host.script(runId).agent("triage", { brief: "[fx:cut] Label the report." });
    await vi.waitFor(() => expect(host.provider.requestsMarked("[fx:cut]")).toHaveLength(1), {
      timeout: 15_000,
      interval: 50,
    });
    const claim = host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims[0];
    if (claim?.identity.mode !== "work") throw new Error("the step has no Work claim");
    const requestId = claim.identity.requestId;

    await host.restart();
    await host.boot.recovered;
    held.release({ kind: "text", text: "Too late." });

    const turn = host.turn(requestId);
    expect(turn).toMatchObject({ status: "failed", failure: { cause: "restart" } });
    // Nothing continued it: the thread holds the one cut-off turn and the provider saw one request.
    expect(host.engine.host.work.turnsOnThread(String(turn?.threadId))).toHaveLength(1);
    expect(host.provider.requestsMarked("[fx:cut]")).toHaveLength(1);
    const ended = host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims[0]?.ended;
    expect(ended?.payload.outcome).toBe("cut-off");
    expect(host.engine.store.readRun(runId)?.pause?.payload.reason).toBe("cut-off");
  }, 60_000);
});
