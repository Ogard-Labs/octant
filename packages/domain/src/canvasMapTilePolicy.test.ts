import { describe, expect, it } from "vitest";
import {
  canvasMapTileUpstreamUrl,
  parseCanvasMapTileCoords,
  sniffCanvasMapTileMediaType,
} from "./canvasMapTilePolicy";

describe("canvasMapTilePolicy", () => {
  it("accepts integer Web Mercator tile coordinates inside zoom bounds", () => {
    expect(parseCanvasMapTileCoords({ z: "12", x: "3592", y: "1624" })).toEqual({
      status: "valid",
      z: 12,
      x: 3592,
      y: 1624,
    });
    expect(canvasMapTileUpstreamUrl({ z: 12, x: 3592, y: 1624 })).toBe(
      "https://tile.openstreetmap.org/12/3592/1624.png",
    );
  });

  it("refuses out-of-range, negative, fractional, or non-integer tile coordinates", () => {
    for (const bad of [
      { z: 0, x: 0, y: 0 },
      { z: 19, x: 0, y: 0 },
      { z: 2, x: 4, y: 0 },
      { z: 2, x: 0, y: 4 },
      { z: "2", x: "-1", y: "0" },
      { z: "2", x: "1.5", y: "0" },
      { z: "2", x: "../etc", y: "0" },
    ]) {
      expect(parseCanvasMapTileCoords(bad).status).toBe("invalid");
    }
  });

  it("sniffs PNG, JPEG, and WebP tile payloads and refuses markup or text", () => {
    expect(
      sniffCanvasMapTileMediaType(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
      ),
    ).toBe("image/png");
    expect(
      sniffCanvasMapTileMediaType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])),
    ).toBe("image/jpeg");
    expect(
      sniffCanvasMapTileMediaType(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
      ),
    ).toBe("image/webp");
    expect(sniffCanvasMapTileMediaType(new TextEncoder().encode("<svg></svg>"))).toBeUndefined();
    expect(
      sniffCanvasMapTileMediaType(new TextEncoder().encode("<html>nope</html>")),
    ).toBeUndefined();
  });
});
