import type { CanvasLookFontsOutcome } from "@octant/contracts/canvas-look-fonts";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { canvasDesignSystemStyle } from "./canvasDesignSystemStyle";
import { withCanvasLookDeclaredFamilies } from "./canvasLookFonts";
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
    // The window names the face itself, so a look never takes a family the app draws in.
    expect(added.map((face) => face.family)).toEqual(['"Octant look face source serif 4"']);
    expect(added[0]?.descriptors).toEqual({ weight: "400", style: "normal", display: "swap" });
    // The bytes are the woff2 the host verified: they start with its signature.
    expect(new TextDecoder().decode(added[0]?.bytes.slice(0, 4))).toBe("wOF2");
  });

  it("points a look's stacks at the window's name for each face it declares", () => {
    const style = new Map(
      Object.entries(
        canvasDesignSystemStyle({
          name: "House",
          brand: {
            "color-scheme": "light",
            "font-heading": "'Geist', Georgia, serif",
            "font-body": "Plus Jakarta Sans, sans-serif",
          },
          fonts: [{ family: "Geist", source: { kind: "project-file", path: "fonts/geist.woff2" } }],
        }) ?? {},
      ),
    );
    expect(style.get("--oct-font-heading")).toBe('"Octant look face geist", Georgia, serif');
    // A family the look does not declare keeps its own name.
    expect(style.get("--oct-font-body")).toBe("Plus Jakarta Sans, sans-serif");
    expect(withCanvasLookDeclaredFamilies("#101014", new Set(["geist"]))).toBe("#101014");
  });

  it("asks the host only when the look declares a face, for the version on screen", async () => {
    const lookFonts = vi.fn(async (): Promise<CanvasLookFontsOutcome> => ({
      kind: "ready",
      canvasId,
      versionId: "22222222-2222-4222-8222-222222222222" as never,
      resolvedFonts: [],
    }));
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

  it("asks again for a face that is still to come from the person's other computer", async () => {
    vi.useFakeTimers();
    try {
      const versionId = "22222222-2222-4222-8222-222222222222";
      const ready = { kind: "ready" as const, canvasId, versionId: versionId as never };
      const comes = { family: "House", status: "unavailable", reason: "missing" } as const;
      const lookFonts = vi
        .fn<() => Promise<CanvasLookFontsOutcome>>()
        .mockResolvedValueOnce({ ...ready, resolvedFonts: [{ ...comes, onItsWay: true }] })
        .mockResolvedValue({ ...ready, resolvedFonts: [comes] });
      const fonts = [{ family: "House", source: { kind: "google-font" as const } }];
      renderHook(() => useCanvasLookFaces({ lookFonts }, canvasId, versionId, { fonts }));
      await vi.advanceTimersByTimeAsync(4_000);
      expect(lookFonts).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(lookFonts).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
