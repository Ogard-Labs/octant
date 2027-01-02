import type { ThreadExportBundle } from "@octant/contracts/thread-export";
import { describe, expect, it, vi } from "vitest";
import { summarizeMove } from "./moveSummary";

const bundle = {
  octant: { mode: "code", title: "Notes", projectId: "project" },
  transcript: { entries: [], omissions: [] },
  evidence: { artifacts: [], attachments: [], citations: [] },
  omissions: [],
  provenance: {
    providerInstanceId: "10000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    mode: "code",
    threadId: "20000000-0000-4000-8000-000000000001",
  },
} as unknown as ThreadExportBundle;
const turns = [{ userText: "Write the notes.", attempts: [{ responses: ["Written."] }] }] as never;

describe("the summary of a thread that moves", () => {
  it.each([
    [undefined, "added", 1],
    [{ message: "Project 2 refuses it.", assignment: "Project 2 refuses it." }, "unavailable", 0],
  ] as const)(
    "asks its model only where every rule allows it (%j)",
    async (refusal, status, asked) => {
      const complete = vi.fn(async () => "The notes are written.");
      const modelRule = vi.fn(() => refusal);
      const summary = await summarizeMove(
        { readiness: () => "ready", modelRule, complete },
        bundle,
        turns,
        "Laptop",
      );
      expect(summary.status).toBe(status);
      expect(complete).toHaveBeenCalledTimes(asked);
      const { threadId, providerInstanceId, modelId } = bundle.provenance;
      expect(modelRule).toHaveBeenCalledWith(threadId, { providerInstanceId, modelId });
    },
  );
});
