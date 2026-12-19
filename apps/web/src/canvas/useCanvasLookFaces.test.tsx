import type { CanvasLookFontsOutcome } from "@octant/contracts/canvas-look-fonts";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { installCanvasLookDeclaredFaces, useCanvasLookFaces } from "./useCanvasLookFaces";

const canvasId = "11111111-1111-4111-8111-111111111111" as never;

const resolved = {
  family: "Source Serif 4",
  status: "resolved" as const,
  weight: "400",
  style: "normal" as const,
  mediaType: "font/woff2" as const,
  data: "d09GMgABAAAAAA==",
};

/** A frame's own document, with a window whose faces the test can read. */
function frameDocument() {
  const iframe = document.createElement("iframe");
  document.body.appendChild(iframe);
  const target = iframe.contentDocument;
  const view = iframe.contentWindow;
  if (target === null || view === null) throw new Error("Expected an attached frame.");
  const added: Array<{ family: string; bytes: Uint8Array; descriptors?: FontFaceDescriptors }> = [];
  class FakeFontFace {
    constructor(family: string, bytes: Uint8Array, descriptors?: FontFaceDescriptors) {
      added.push({ family, bytes, ...(descriptors === undefined ? {} : { descriptors }) });
    }
  }
  Object.defineProperty(view, "FontFace", { configurable: true, value: FakeFontFace });
  Object.defineProperty(target, "fonts", { configurable: true, value: { add: () => undefined } });
  return { target, added };
}

describe("the faces a look declares", () => {
  it("adds each resolved face once, from its bytes, and skips one the host could not resolve", () => {
    const { target, added } = frameDocument();
    const faces = [
      resolved,
      { family: "House Sans", status: "unavailable" as const, reason: "missing" as const },
    ];
    installCanvasLookDeclaredFaces(faces, target);
    installCanvasLookDeclaredFaces(faces, target);
    expect(added.map((face) => face.family)).toEqual(["Source Serif 4"]);
    expect(added[0]?.descriptors).toEqual({ weight: "400", style: "normal", display: "swap" });
    // The bytes are the woff2 the host verified: they start with its signature.
    expect(new TextDecoder().decode(added[0]?.bytes.slice(0, 4))).toBe("wOF2");
  });

  it("asks the host only when the look declares a face, for the version on screen", async () => {
    const lookFonts = vi.fn(
      async (): Promise<CanvasLookFontsOutcome> => ({
        kind: "ready",
        canvasId,
        versionId: "22222222-2222-4222-8222-222222222222" as never,
        resolvedFonts: [],
      }),
    );
    const { rerender } = renderHook(
      (props: { fonts?: ReadonlyArray<never> }) =>
        useCanvasLookFaces(
          { lookFonts },
          canvasId,
          "22222222-2222-4222-8222-222222222222",
          props.fonts === undefined ? undefined : { fonts: props.fonts },
        ),
      { initialProps: {} },
    );
    expect(lookFonts).not.toHaveBeenCalled();
    rerender({
      fonts: [{ family: "Source Serif 4", source: { kind: "google-font" } }] as never,
    });
    await waitFor(() => {
      expect(lookFonts).toHaveBeenCalledWith({
        canvasId,
        versionId: "22222222-2222-4222-8222-222222222222",
      });
    });
  });
});
