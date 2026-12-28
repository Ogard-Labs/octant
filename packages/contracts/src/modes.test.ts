import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { DEFAULT_PRODUCT_SURFACE_SETTINGS, ProductSurfaceSettings } from "./modes";

describe("ProductSurfaceSettings", () => {
  it("decodes optional Chat and Work surfaces while Code remains implicit", () => {
    expect(
      Schema.decodeUnknownSync(ProductSurfaceSettings, { onExcessProperty: "error" })({
        textThreadsEnabled: false,
        folderThreadsEnabled: true,
      }),
    ).toEqual({
      textThreadsEnabled: false,
      folderThreadsEnabled: true,
    });
    expect(DEFAULT_PRODUCT_SURFACE_SETTINGS).toEqual({
      textThreadsEnabled: true,
      folderThreadsEnabled: true,
    });
  });

  it("rejects an attempt to encode Code as disableable", () => {
    expect(() =>
      Schema.decodeUnknownSync(ProductSurfaceSettings, { onExcessProperty: "error" })({
        textThreadsEnabled: true,
        folderThreadsEnabled: true,
        codeEnabled: false,
      }),
    ).toThrow();
  });
});
