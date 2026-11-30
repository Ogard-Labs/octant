import { describe, expect, it, vi } from "vitest";
import { drawableProjectIcon } from "./projectIcons";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ico = new Uint8Array([0x00, 0x00, 0x01, 0x00, 1, 2, 3]);
const found = (mediaType: "image/png" | "image/x-icon" | "image/svg+xml", bytes: Uint8Array) =>
  ({ status: "found", mediaType, bytes }) as const;

describe("which Project icons a phone draws", () => {
  it("draws a PNG on every platform", () => {
    for (const platform of ["ios", "android", "web"])
      expect(drawableProjectIcon(found("image/png", png), platform)).toMatch(
        /^data:image\/png;base64,iVBORw0KGgo/,
      );
  });

  it("draws an ICO only where the system reads one", () => {
    expect(drawableProjectIcon(found("image/x-icon", ico), "ios")).toMatch(
      /^data:image\/x-icon;base64,/,
    );
    expect(drawableProjectIcon(found("image/x-icon", ico), "android")).toBeUndefined();
  });

  it("never draws an SVG, which is markup from a repository", () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(drawableProjectIcon(found("image/svg+xml", svg), "ios")).toBeUndefined();
  });

  it("draws nothing whose bytes are not the type they are named", () => {
    expect(drawableProjectIcon(found("image/png", ico), "ios")).toBeUndefined();
    expect(drawableProjectIcon(found("image/x-icon", png), "ios")).toBeUndefined();
  });
});
