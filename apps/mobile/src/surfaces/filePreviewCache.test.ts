import { describe, expect, it, vi } from "vitest";

vi.mock("expo-file-system", () => ({
  File: class {},
  Paths: { cache: { uri: "file:///cache", list: () => [] } },
}));

import {
  bytesFromImageDataUrl,
  imageDataUriFromBytes,
  isPreviewImage,
  sanitizePreviewFileName,
} from "./filePreviewCache";

describe("mobile file preview cache helpers", () => {
  it("strips path traversal and unsafe characters while keeping safe extensions", () => {
    expect(sanitizePreviewFileName("../../secret/report 2026.pdf")).toBe("report_2026.pdf");
    expect(sanitizePreviewFileName("..hidden")).toBe("hidden");
    expect(sanitizePreviewFileName("src/components/App.tsx")).toBe("App.tsx");
    expect(sanitizePreviewFileName("///")).toBe("file.txt");
  });

  it("identifies previewable images by media type or file extension", () => {
    expect(isPreviewImage("diagram.png")).toBe(true);
    expect(isPreviewImage("photo.WEBP")).toBe(true);
    expect(isPreviewImage("untitled", "image/jpeg")).toBe(true);
    expect(isPreviewImage("README.md", "text/markdown")).toBe(false);
  });

  it("round-trips image bytes through base64 data URLs", () => {
    const sample = new Uint8Array([1, 2, 3, 250, 255]);
    const url = imageDataUriFromBytes(sample, "image/png");
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
    const decoded = bytesFromImageDataUrl(url);
    expect(decoded).toBeDefined();
    expect(Array.from(decoded ?? [])).toEqual(Array.from(sample));
  });
});
