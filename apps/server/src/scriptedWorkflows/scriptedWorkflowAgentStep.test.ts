import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RealWorkflowHost,
  submitOutput,
  type FixtureRequest,
} from "./scriptedWorkflowRealHost.test-support";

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

const LABEL_SCHEMA = {
  type: "object",
  properties: { label: { type: "string" } },
  required: ["label"],
  additionalProperties: false,
};

/** The step's one turn: submit on the first request, reply once the tool answered. */
function submitThenReply(value: unknown, reply: string) {
  return (request: FixtureRequest) =>
    request.toolResults.length > 0 ? ({ kind: "text", text: reply } as const) : submitOutput(value);
}

describe("workflow agent steps through the real Work runtime", () => {
  it("returns the accepted value and the final reply after the turn ends", async () => {
    const host = await realHost();
    host.provider.respond = submitThenReply({ label: "bug" }, "Labelled it a bug.");
    const definitionId = host.enable();
    const runId = await host.startRun(definitionId);
    const script = host.script(runId);
    script.agent("triage", { brief: "[fx:triage] Label the report.", output: LABEL_SCHEMA });

    await vi.waitFor(
      () => {
        expect(host.names(runId)).toContain("step-settled");
      },
      { timeout: 15_000, interval: 50 },
    );
    expect(host.provider.errors).toEqual([]);
    const attempt = host.engine.store.readRun(runId)?.steps[0]?.attempts[0];
    const identity = attempt?.claims[0]?.identity;
    expect(attempt?.settled?.payload).toMatchObject({
      outcome: "done",
      reply: "Labelled it a bug.",
    });
    expect(attempt?.settled?.payload.truncated).not.toBe(true);
    expect(attempt?.claims.map((claim) => claim.output?.value)).toEqual([{ label: "bug" }]);
    const marked = host.provider.requestsMarked("[fx:triage]");
    expect(marked.map((request) => request.toolResults.length)).toEqual([0, 1]);
    expect(JSON.parse(marked[1]?.toolResults[0] ?? "null")).toMatchObject({ status: "accepted" });
    expect(marked[0]?.tools).toContain("octant_submit_output");
  }, 30_000);
});
