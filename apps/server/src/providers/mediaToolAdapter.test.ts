import { randomUUID } from "node:crypto";
import {
  TRANSCRIBE_MEDIA_TOOL_PLUGIN,
  TRANSCRIBE_TOOL_NAME,
  LOOK_MEDIA_TOOL_PLUGIN,
  LOOK_TOOL_NAME,
} from "@octant/plugin-host/media-tools";
import { describe, expect, it, vi } from "vitest";
import { adaptMediaToolSet } from "./mediaToolAdapter";

describe("adaptMediaToolSet", () => {
  it("requires outside-content recording for built-in transcription", async () => {
    const tools = TRANSCRIBE_MEDIA_TOOL_PLUGIN.createTools({
      turn: {
        mode: "work",
        hasFolder: true,
        unattended: false,
        inPlan: () => false,
        allowed: () => true,
      },
      transcription: {
        isAvailable: () => true,
        transcribe: async () => ({ status: "transcribed", text: "Spoken words" }),
      },
    });
    if (tools === undefined) throw new Error("Expected transcription to be available");
    const record = vi.fn(() => ({
      kind: "recorded" as const,
      taint: { externalContentIngested: true, ingestedSources: [TRANSCRIBE_TOOL_NAME] },
    }));
    const adapted = adaptMediaToolSet({
      tools,
      threadId: "thread-1",
      recordExternalContentIngestion: record,
      uuid: randomUUID,
    });
    const call = {
      name: TRANSCRIBE_TOOL_NAME,
      inputJson: JSON.stringify({ relativePath: "clip.wav" }),
    };
    const outcome = await adapted.execute(call);
    expect(outcome).toMatchObject({
      result: { status: "transcribed", text: "Spoken words" },
      outsideContent: { labels: [] },
    });
    expect(record).toHaveBeenCalledOnce();

    // Missing taint recorder fails closed for outside-content media tools.
    const unrecorded = adaptMediaToolSet({ tools });
    expect(await unrecorded.execute(call)).toMatchObject({
      isError: true,
      result: { status: "refused" },
    });
  });

  it("keeps watcher-only media tools unmarked on clean results while still running Watcher checks", async () => {
    const tools = LOOK_MEDIA_TOOL_PLUGIN.createTools({
      turn: {
        mode: "chat",
        hasFolder: false,
        unattended: false,
        inPlan: () => false,
        allowed: () => true,
      },
      imageDescription: {
        isAvailable: () => true,
        describeAttachment: async () => ({
          status: "described",
          imageName: "photo.png",
          describedBy: { model: "Vision", provider: "Anthropic" },
          description: "A wooden desk with a mug.",
        }),
        describeFolderImage: async () => ({ status: "refused", reason: "no folder" }),
      },
    });
    expect(tools).toBeDefined();
    if (tools === undefined) return;
    const record = vi.fn(() => ({
      kind: "recorded" as const,
      taint: { externalContentIngested: true, ingestedSources: [] },
    }));
    const adapted = adaptMediaToolSet({
      tools,
      threadId: "thread-2",
      recordExternalContentIngestion: record,
      uuid: randomUUID,
    });
    const outcome = await adapted.execute({
      name: LOOK_TOOL_NAME,
      inputJson: JSON.stringify({ image: "att-1" }),
    });
    expect(outcome).toEqual({
      result: {
        image: "photo.png",
        described_by: "Vision (Anthropic)",
        description: "A wooden desk with a mug.",
      },
    });
    expect(record).not.toHaveBeenCalled();
  });
});
