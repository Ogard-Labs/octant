import { runInNewContext } from "node:vm";
import { CANVAS_LIBRARY_KIT } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { loadCanvasLibraryKit } from "./canvasLibraryKit";

/**
 * Runs a library's script in a context of its own and returns that context's
 * globals. A page has a clock and timers, which anime.js reaches for as it
 * loads.
 */
function globals(script: string): Record<string, unknown> {
  const context: Record<string, unknown> = {
    console,
    performance,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
  };
  runInNewContext(script, context);
  return context;
}

describe("the offline library kit on this host", () => {
  it("reads every library from the install, matched to its pin, and each defines its global", () => {
    const kit = loadCanvasLibraryKit(["three", "d3", "anime"]);
    if (kit.status !== "ready") throw new Error(`${kit.library}: ${kit.reason}`);
    expect(kit.scripts).toHaveLength(3);
    const [three = "", d3 = "", anime = ""] = kit.scripts;
    const THREE = globals(three).THREE as Record<string, unknown>;
    expect(THREE.REVISION).toBe("187");
    for (const name of ["Scene", "PerspectiveCamera", "WebGLRenderer", "Mesh", "BoxGeometry"]) {
      expect(typeof THREE[name]).toBe("function");
    }
    expect(Object.isFrozen(THREE)).toBe(true);
    const d3Global = globals(d3).d3 as Record<string, unknown>;
    expect(d3Global.version).toBe("7.9.2");
    expect(typeof d3Global.scaleLinear).toBe("function");
    const animeGlobal = globals(anime).anime as Record<string, unknown>;
    expect(animeGlobal.version).toBe("5.1.0");
    expect(typeof animeGlobal.animate).toBe("function");
  });

  it("writes nothing for a design that names no library", () => {
    expect(loadCanvasLibraryKit(undefined)).toEqual({ status: "ready", scripts: [] });
  });

  it("refuses a library that is missing or differs from its pin", () => {
    expect(loadCanvasLibraryKit(["d3"], () => undefined)).toEqual({
      status: "refused",
      library: "D3",
      reason: "D3 is not installed on this computer.",
    });
    const pinned = CANVAS_LIBRARY_KIT.d3.files[0];
    const altered = new Uint8Array(pinned?.bytes ?? 0).fill(32);
    expect(loadCanvasLibraryKit(["three", "d3"], () => altered)).toEqual({
      status: "refused",
      library: "three.js",
      reason: "three.js on this computer is not the version Octant admits (0.187.0).",
    });
    expect(loadCanvasLibraryKit(["d3"], () => altered)).toMatchObject({
      status: "refused",
      reason: "D3 on this computer is not the version Octant admits (7.9.2).",
    });
  });
});
