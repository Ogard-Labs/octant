// @vitest-environment jsdom
import { decodeCanvasBlockId, decodeCanvasVersionId } from "@octant/contracts/canvas";
import { CANVAS_PPTX_MIME_TYPE } from "@octant/contracts/canvas-export";
import { expect, it, vi } from "vitest";
import {
  quarterlyCanvasId as canvasId,
  roadmapCanvasId,
} from "../projects/canvasInventoryFixtures";
import { saveCanvasHtmlFile } from "./canvasHtmlFile";

it("downloads only an editable PowerPoint response for the requested Canvas and version", async () => {
  const versionId = decodeCanvasVersionId("33333333-3333-4333-8333-333333333333");
  const request = {
    schemaVersion: 1,
    kind: "canvas-html-file",
    form: "pptx",
    canvasId,
    versionId,
    pptx: { blockId: decodeCanvasBlockId("deck") },
  } as const;
  const result = {
    kind: "ready-binary",
    canvasId,
    versionId,
    fileName: "Results.pptx",
    mimeType: CANVAS_PPTX_MIME_TYPE,
    base64: btoa("slides"),
  } as const;
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const create = vi.fn((_blob: Blob) => "blob:pptx");
  const original = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  URL.createObjectURL = create;
  URL.revokeObjectURL = vi.fn();
  try {
    for (const mismatch of [
      { mimeType: "image/png" },
      { versionId: decodeCanvasVersionId("44444444-4444-4444-8444-444444444444") },
      { canvasId: roadmapCanvasId },
    ]) {
      expect(await saveCanvasHtmlFile(async () => ({ ...result, ...mismatch }), request)).toContain(
        "selected version",
      );
    }
    expect(create).not.toHaveBeenCalled();
    click.mockImplementationOnce(() => {
      throw new Error("Download blocked");
    });
    expect(await saveCanvasHtmlFile(async () => result, request)).toContain("Check Downloads");
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector("a[download]")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
    expect(await saveCanvasHtmlFile(async () => result, request)).toBe(
      "Download requested for Results.pptx.",
    );
    expect(click).toHaveBeenCalledTimes(2);
    const blob = create.mock.calls[0]?.[0];
    expect(blob?.type).toBe(CANVAS_PPTX_MIME_TYPE);
    expect(await blob?.text()).toBe("slides");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:pptx");
  } finally {
    click.mockRestore();
    URL.createObjectURL = original;
    URL.revokeObjectURL = revoke;
  }
});
