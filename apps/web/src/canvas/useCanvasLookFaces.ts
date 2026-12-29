import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  CanvasDesignFontFaceResolution,
  CanvasDesignSystem,
  CanvasId,
} from "@octant/contracts/canvas";
import { useEffect } from "react";
import { anyOnItsWay, askUntilHere } from "./askUntilHere";
import { announceCanvasLookFaces, canvasLookDeclaredFamily } from "./canvasLookFonts";

/** Each window's added faces, by face, kept so another window can be given them. */
const installedFaces = new WeakMap<Document, Map<string, CanvasDesignFontFaceResolution>>();

/**
 * Adds the faces a look declares to a window from the bytes the host
 * resolved, once per face. Nothing is fetched: each face is built from its
 * verified bytes, under the window's own name for it
 * (`canvasLookDeclaredFamily`), never under a family the app draws in.
 */
export function installCanvasLookDeclaredFaces(
  faces: ReadonlyArray<CanvasDesignFontFaceResolution>,
  target: Document = document,
): void {
  const view = target.defaultView as (Window & typeof globalThis) | null;
  if (view === null || typeof view.FontFace !== "function") return;
  let installed = installedFaces.get(target);
  if (installed === undefined) {
    installed = new Map();
    installedFaces.set(target, installed);
  }
  const before = installed.size;
  for (const face of faces) {
    if (face.status !== "resolved") continue;
    const family = canvasLookDeclaredFamily(face.family);
    const key = `${family}\u0000${face.weight}\u0000${face.style}\u0000${digest(face.data)}`;
    if (installed.has(key)) continue;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(view.atob(face.data), (char) => char.charCodeAt(0));
    } catch {
      continue;
    }
    installed.set(key, face);
    target.fonts.add(
      new view.FontFace(JSON.stringify(family), bytes, {
        weight: face.weight,
        style: face.style,
        display: "swap",
      }),
    );
  }
  if (installed.size > before) announceCanvasLookFaces(target);
}

/**
 * Adds to `target` every face a look declared that `source` holds: Present's
 * audience window is given the faces the app's window draws the deck in.
 */
export function installCanvasLookDeclaredFacesFrom(source: Document, target: Document): void {
  const faces = installedFaces.get(source);
  if (faces !== undefined) installCanvasLookDeclaredFaces([...faces.values()], target);
}

/** A short digest of a face's bytes, so two files under one family are two faces. */
function digest(data: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < data.length; index += 1) {
    hash = Math.imul(hash ^ data.charCodeAt(index), 0x01000193);
  }
  return `${String(data.length)}:${(hash >>> 0).toString(36)}`;
}

/**
 * Asks the host for the faces a Canvas version's look declares and adds them
 * to the window, so its typed blocks draw in them, also those that come later
 * from the person's other computer. A look that declares none, or a host
 * without the route, adds nothing, and each stack falls back to the faces
 * after them.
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
    return askUntilHere({
      ask: async () => {
        const outcome = await lookFonts({ canvasId, versionId });
        return outcome.kind === "ready" ? outcome.resolvedFonts : undefined;
      },
      isOnItsWay: anyOnItsWay,
      told: (faces) => installCanvasLookDeclaredFaces(faces),
    });
  }, [canvasId, declared, lookFonts, versionId]);
}
