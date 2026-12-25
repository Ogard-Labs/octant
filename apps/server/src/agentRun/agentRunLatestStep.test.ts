import { describe, expect, it } from "vitest";
import { decodeAgentRunId, type AgentRunConversationTool } from "@octant/contracts";
import { latestAgentRunStep } from "./agentRunLatestStep";
import { AgentRunLiveConversationStore } from "./agentRunLiveConversationStore";

const runId = decodeAgentRunId("11111111-1111-4111-8111-111111111111");
const occurredAt = "2026-12-25T10:00:00.000Z" as never;

function stepAfter(
  ...tools: ReadonlyArray<
    readonly [string, AgentRunConversationTool["state"], string?, { generation?: number }?]
  >
) {
  const store = new AgentRunLiveConversationStore();
  store.begin(runId);
  for (const [toolCallId, state, summary, at] of tools) {
    store.appendTool(
      runId,
      {
        toolCallId,
        toolName: toolCallId.startsWith("read") ? "Read" : "Bash",
        state,
        ...(summary === undefined ? {} : { summary }),
      },
      occurredAt,
      at?.generation ?? 1,
    );
  }
  return latestAgentRunStep(store.read({ runId })?.entries ?? []);
}

describe("latestAgentRunStep", () => {
  it("names no step before the first one", () => {
    const store = new AgentRunLiveConversationStore();
    store.begin(runId);
    store.appendText(runId, "Let me look.", occurredAt);
    expect(latestAgentRunStep(store.read({ runId })?.entries ?? [])).toBeUndefined();
  });

  it("names the step under way, and keeps its line once it finished", () => {
    expect(stepAfter(["call-1", "started", "bun run test"])).toEqual({
      toolName: "Bash",
      summary: "bun run test",
    });
    expect(
      stepAfter(["call-1", "started", "bun run test"], ["call-1", "completed", "exit 0"]),
    ).toEqual({ toolName: "Bash", summary: "bun run test" });
  });

  it("says what went wrong in a step that failed", () => {
    expect(
      stepAfter(["call-1", "started", "bun run test"], ["call-1", "failed", "2 tests failed"]),
    ).toEqual({ toolName: "Bash", summary: "2 tests failed" });
  });

  it("stays on a long step while a shorter one beside it finishes", () => {
    expect(
      stepAfter(
        ["call-1", "started", "bun run test"],
        ["read-1", "started", "package.json"],
        ["read-1", "completed", "40 lines"],
      ),
    ).toEqual({ toolName: "Bash", summary: "bun run test" });
  });

  it("does not call a step running that an earlier attempt never finished", () => {
    expect(
      stepAfter(
        ["call-1", "started", "bun run build"],
        ["read-2", "started", "README.md", { generation: 2 }],
        ["read-2", "completed", "12 lines", { generation: 2 }],
      ),
    ).toEqual({ toolName: "Read", summary: "README.md" });
  });

  it("names the tool alone when the runtime gave no line", () => {
    expect(stepAfter(["call-1", "started"])).toEqual({ toolName: "Bash" });
  });
});
