import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  CanvasDesignFontFaceResolution,
  CanvasDesignSystem,
  CanvasId,
} from "@octant/contracts/canvas";
import { useEffect } from "react";

const installedFaces = new WeakMap<Document, Set<string>>();

/**
 * Adds the faces a look declares to a window from the bytes the host
 * resolved, once per face. Nothing is fetched: each face is built from its
 * verified bytes, under the family the look's stacks name.
 */
export function installCanvasLookDeclaredFaces(
  faces: ReadonlyArray<CanvasDesignFontFaceResolution>,
  target: Document = document,
): void {
  const view = target.defaultView as (Window & typeof globalThis) | null;
  if (view === null || typeof view.FontFace !== "function") return;
  let installed = installedFaces.get(target);
  if (installed === undefined) {
    installed = new Set();
    installedFaces.set(target, installed);
  }
  for (const face of faces) {
    if (face.status !== "resolved") continue;
    const key = `${face.family}\u0000${face.weight}\u0000${face.style}\u0000${face.data.length}`;
    if (installed.has(key)) continue;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(view.atob(face.data), (char) => char.charCodeAt(0));
    } catch {
      continue;
    }
    installed.add(key);
    target.fonts.add(
      new view.FontFace(face.family, bytes, {
        weight: face.weight,
        style: face.style,
        display: "swap",
      }),
    );
  }
}

/**
 * Asks the host for the faces a Canvas version's look declares and adds them
 * to the window, so its typed blocks draw in them. A look that declares none,
 * or a host without the route, adds nothing, and each stack falls back to the
 * faces after them.
 */
export function useCanvasLookFaces(
  client: Pick<CanvasClient, "lookFonts"> | undefined,
  canvasId: CanvasId,
  versionId: string | undefined,
  designSystem: Pick<CanvasDesignSystem, "fonts"> | undefined,
): void {
  const declared = (designSystem?.fonts?.length ?? 0) > 0;
  const lookFonts = client?.lookFonts;
  useEffect(() => {
    if (!declared || lookFonts === undefined || versionId === undefined) return;
    let current = true;
    lookFonts({ canvasId, versionId })
      .then((outcome) => {
        if (current && outcome.kind === "ready") {
          installCanvasLookDeclaredFaces(outcome.resolvedFonts);
        }
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [canvasId, declared, lookFonts, versionId]);
}
