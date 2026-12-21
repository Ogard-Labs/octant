import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { CANVAS_LIBRARY_KIT } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { loadCanvasLibraryKit } from "./canvasLibraryKit";

/** A package's file from this checkout's install, as the host would read it. */
function installed(packageName: string, file: { readonly path: string }): Uint8Array | undefined {
  for (let folder = dirname(fileURLToPath(import.meta.url)); ; folder = dirname(folder)) {
    try {
      return new Uint8Array(readFileSync(join(folder, "node_modules", packageName, file.path)));
    } catch {
      // Not in this folder's packages; look further up.
    }
    if (dirname(folder) === folder) return undefined;
  }
}

/**
 * Runs a library's script in a context of its own and returns that context's
 * globals. A page has a clock and timers, which anime.js reaches for as it
 * loads, and a browser to describe, which reveal.js reads as it loads.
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
    navigator: { userAgent: "", platform: "", maxTouchPoints: 0 },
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

  it("joins React's modules into one script that defines React and ReactDOM with its client", () => {
    const kit = loadCanvasLibraryKit(["react"]);
    if (kit.status !== "ready") throw new Error(`${kit.library}: ${kit.reason}`);
    const [script = ""] = kit.scripts;
    expect(script).toContain("React 19.3.1, from Octant's library kit");
    for (const name of ["react (MIT)", "react-dom (MIT)", "scheduler (MIT)"]) {
      expect(script).toContain(name);
    }
    const context = globals(script);
    const React = context.React as Record<string, unknown>;
    const ReactDOM = context.ReactDOM as Record<string, unknown>;
    expect(React.version).toBe("19.3.1");
    expect(typeof React.createElement).toBe("function");
    expect(typeof React.useState).toBe("function");
    expect(typeof ReactDOM.createRoot).toBe("function");
    expect(typeof ReactDOM.flushSync).toBe("function");
    expect(Object.isFrozen(ReactDOM)).toBe(true);
  });

  it("writes reveal.js with its stylesheet, which carries its licence too", () => {
    const kit = loadCanvasLibraryKit(["reveal", "d3"]);
    if (kit.status !== "ready") throw new Error(`${kit.library}: ${kit.reason}`);
    expect(kit.scripts).toHaveLength(2);
    const [, reveal = ""] = kit.scripts;
    expect(reveal).toContain("reveal.js 6.0.2, from Octant's library kit");
    const Reveal = globals(reveal).Reveal as Record<string, unknown>;
    expect(Reveal.VERSION).toBe("6.0.2");
    expect(typeof Reveal.initialize).toBe("function");
    // Its file is followed by the lines that answer Present's steps for it,
    // which leave a context with no window, like this one, as they found it.
    expect(CANVAS_LIBRARY_KIT.reveal.frameScript).toBeDefined();
    expect(reveal.endsWith(`\n${CANVAS_LIBRARY_KIT.reveal.frameScript ?? ""}`)).toBe(true);
    // Only reveal.js has a stylesheet: its own rules, then the frame's.
    expect(kit.styles).toHaveLength(1);
    const [style = ""] = kit.styles;
    expect(style).toContain("reveal.js 6.0.2's stylesheet, from Octant's library kit");
    expect(style).toContain("reveal.js (MIT):");
    expect(style).toContain("Hakim El Hattab");
    // Its file bundles fitty, whose licence the kit keeps, so both carry that too.
    for (const text of [reveal, style]) {
      expect(text).toContain("fitty (MIT, bundled in reveal.js):");
      expect(text).toContain("Rik Schennink");
    }
    expect(style).toContain(".reveal-viewport{");
    expect(style.endsWith("> .reveal { height: 100vh; }")).toBe(true);
    expect(style).not.toMatch(/<\/style/i);
  });

  it("writes nothing for a design that names no library", () => {
    expect(loadCanvasLibraryKit(undefined)).toEqual({ status: "ready", scripts: [], styles: [] });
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

  it("refuses a library whose licence, or a bundled package's, is missing or altered", () => {
    const without = (gone: string) => (packageName: string, file: { readonly path: string }) =>
      packageName === gone && file.path === "LICENSE" ? undefined : installed(packageName, file);
    expect(loadCanvasLibraryKit(["d3"], without("robust-predicates"))).toEqual({
      status: "refused",
      library: "D3",
      reason:
        "The licence of robust-predicates, which D3 carries, is not installed on this computer.",
    });
    expect(
      loadCanvasLibraryKit(["d3"], (packageName, file) =>
        packageName === "delaunator" ? new Uint8Array(738).fill(32) : installed(packageName, file),
      ),
    ).toEqual({
      status: "refused",
      library: "D3",
      reason: "The licence of delaunator, which D3 carries, is not the one Octant admits.",
    });
  });

  it("is copied beside the built server, every file and licence where its pin says", () => {
    const config = readFileSync(new URL("../../tsdown.config.ts", import.meta.url), "utf8");
    const copies = [...config.matchAll(/from:\s*"([^"]+)",\s*to:\s*"([^"]+)"/g)]
      .map(([, from = "", to = ""]) => [from, to] as const)
      .filter(([, to]) => to.startsWith("dist/canvas-kit"));
    const pinned = Object.values(CANVAS_LIBRARY_KIT).flatMap((entry) => [
      ...[...entry.files, ...(entry.stylesheets ?? [])].map(
        (file) => [file.packageName ?? entry.packageName, file] as const,
      ),
      // A licence the kit keeps is not read, so nothing is copied for it.
      ...entry.notices
        .filter((notice) => notice.text === undefined)
        .map((notice) => [notice.packageName, notice.file] as const),
    ]);
    expect(copies.map(([from, to]) => `${to}/${basename(from)}`).sort()).toEqual(
      pinned.map(([, file]) => `dist/canvas-kit/${file.copy}`).sort(),
    );
    for (const [packageName, file] of pinned) {
      // Two files may go to one folder, so a copy is matched by its source's name as well.
      const copy = copies.find(
        ([from, to]) => `${to}/${basename(from)}` === `dist/canvas-kit/${file.copy}`,
      );
      expect(copy?.[0]).toBe(`../../node_modules/${packageName}/${file.path}`);
      expect(dirname(`dist/canvas-kit/${file.copy}`)).toBe(copy?.[1]);
    }
  });
});
