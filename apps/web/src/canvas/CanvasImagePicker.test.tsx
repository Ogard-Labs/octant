import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ImageGenerationScopeId, ImageJob } from "@octant/contracts";
import type { ThreadImageResults } from "@octant/client-runtime/image-generation-client";
import { describe, expect, it, vi } from "vitest";
import { CanvasImagePicker } from "./CanvasImagePicker";

const scopeId = "a3000000-0000-4000-8000-000000000002" as ImageGenerationScopeId;

function job(id: string, status: string, createdAt: string, attachmentId: string): ImageJob {
  return {
    id,
    status,
    threadKind: "thread.text",
    scopeId,
    profileInstanceId: "a3000000-0000-4000-8000-000000000005",
    modelId: "image-model",
    promptHash: "a".repeat(64),
    artifacts: status === "completed" ? [{ attachmentId }] : [],
    version: 1,
    createdAt,
    updatedAt: createdAt,
  } as unknown as ImageJob;
}

function results(jobs: ReadonlyArray<ImageJob>): ThreadImageResults {
  return {
    list: vi.fn(async () => ({ jobs })),
    artifact: vi.fn(async () => new Blob(["<svg/>"], { type: "image/svg+xml" })),
  } as unknown as ThreadImageResults;
}

describe("CanvasImagePicker", () => {
  it("offers the thread's finished pictures, newest first, and inserts one with what it shows", async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const listed = results([
      job("a3000000-0000-4000-8000-000000000101", "completed", "2026-08-01T00:00:00.000Z", "old"),
      job("a3000000-0000-4000-8000-000000000102", "queued", "2026-08-03T00:00:00.000Z", "none"),
      job("a3000000-0000-4000-8000-000000000103", "completed", "2026-08-02T00:00:00.000Z", "new"),
    ]);
    render(
      <CanvasImagePicker
        onClose={onClose}
        onPick={onPick}
        results={listed}
        scopeId={scopeId}
        threadKind="thread.text"
      />,
    );
    const pictures = await screen.findAllByRole("radio");
    expect(pictures).toHaveLength(2);
    expect(listed.list).toHaveBeenCalledWith({ threadKind: "thread.text", scopeId });

    const insert = screen.getByRole("button", { name: "Insert" });
    expect(insert).toBeDisabled();
    expect(screen.queryByText("Say what the picture shows.")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Picture 1" }));
    expect(insert).toBeDisabled();
    expect(screen.getByText("Say what the picture shows.")).toBeVisible();
    expect(insert).toHaveAccessibleDescription("Say what the picture shows.");
    await userEvent.type(screen.getByRole("textbox", { name: "What it shows" }), "  A harbour  ");
    expect(screen.queryByText("Say what the picture shows.")).toBeNull();
    await userEvent.click(insert);
    expect(onPick).toHaveBeenCalledWith({ attachmentId: "new", alt: "A harbour" });
    expect(onClose).toHaveBeenCalled();
  });

  it("says so when the thread has made no pictures", async () => {
    render(
      <CanvasImagePicker
        onClose={vi.fn()}
        onPick={vi.fn()}
        results={results([])}
        scopeId={scopeId}
        threadKind="thread.text"
      />,
    );
    expect(await screen.findByText("This thread has no pictures yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Insert" })).toBeDisabled();
  });
});
