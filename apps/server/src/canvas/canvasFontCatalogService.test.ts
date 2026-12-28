import {
  decodeCanvasDesignAssetsOutcome,
  decodeCanvasId,
  decodeCanvasVersionId,
  decodeCanvasBlockId,
} from "@octant/contracts/canvas";
import { describe, expect, it, vi } from "vitest";
import { canvasLookDesignSystem } from "@octant/domain";
import { canvasFontFaceName } from "@octant/domain/canvas-enclosures";
import { canvasLookFrameTheme } from "@octant/domain/canvas-design-system-policy";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderCanvasDesignExportFrames } from "./canvasDesignPage";
import type { CanvasEnclosedCopies } from "./canvasEnclosedCopies";
import { createCanvasFontCatalogService } from "./canvasFontCatalogService";

function makeWoff2Bytes(size = 64): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x77, 0x4f, 0x46, 0x32], 0);
  return bytes;
}

describe("canvasFontCatalogService", () => {
  it("downloads verified WOFF2 faces from Google Fonts, caches them on disk, and refuses non-Google origins", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-fonts-test-"));
    try {
      const woff2 = makeWoff2Bytes(96);
      let fetchCalls = 0;
      const fakeFetch: typeof globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchCalls += 1;
        const url = String(input);
        if (url.startsWith("https://fonts.googleapis.com/css2")) {
          return new Response(
            `
            @font-face {
              font-family: 'Fraunces';
              font-style: normal;
              font-weight: 400;
              src: url(https://fonts.gstatic.com/s/fraunces/v31/regular.woff2) format('woff2');
              unicode-range: U+0000-00FF;
            }
            @font-face {
              font-family: 'Fraunces';
              font-style: normal;
              font-weight: 700;
              src: url(https://evil.example/steal.woff2) format('woff2');
            }
            `,
            { status: 200 },
          );
        }
        if (url === "https://fonts.gstatic.com/s/fraunces/v31/regular.woff2") {
          return new Response(new Uint8Array(woff2), { status: 200 });
        }
        return new Response("not found", { status: 404 });
      }) as typeof globalThis.fetch;

      const onDownloaded = vi.fn();
      const service = createCanvasFontCatalogService({
        cacheDir: dir,
        fetch: fakeFetch,
        onDownloaded,
      });
      const font = { family: "Fraunces", italic: false, weights: [400, 700] };
      expect(await service.downloadedFaces(font)).toEqual([]);
      const first = await service.downloadGoogleFont({ family: "Fraunces", weights: [400, 700] });
      expect(first.kind).toBe("ready");
      if (first.kind !== "ready") return;
      expect(first.cached).toBe(false);
      expect(first.faces).toHaveLength(1);
      expect(first.faces[0]?.status).toBe("resolved");
      expect(fetchCalls).toBe(2);

      // Second call serves strictly from local cache without network.
      const second = await service.downloadGoogleFont({ family: "Fraunces", weights: [400, 700] });
      expect(second.kind).toBe("ready");
      if (second.kind === "ready") {
        expect(second.cached).toBe(true);
      }
      expect(await service.downloadedFaces(font)).toEqual([
        { weight: "400", style: "normal", bytes: woff2 },
      ]);
      expect(await service.downloadedFaces({ ...font, italic: true })).toEqual([]);
      expect(fetchCalls).toBe(2);
      // Artifacts that showed it before it was here have it now.
      expect(onDownloaded).toHaveBeenCalledTimes(1);

      const catalog = await service.listCatalog();
      expect(catalog.fonts.some((f) => f.family === "Fraunces" && f.cached)).toBe(true);

      const invalid = await service.downloadGoogleFont({ family: "Bad; @import url(x)" });
      expect(invalid.kind).toBe("unavailable");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses Project woff2 font files in Chat mode and resolves valid woff2 in Work mode", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-fonts-proj-"));
    try {
      const woff2 = makeWoff2Bytes(128);
      const service = createCanvasFontCatalogService({ cacheDir: dir });
      const block = {
        fonts: [
          {
            family: "Acme Display",
            source: { kind: "project-file" as const, path: "fonts/acme.woff2", weight: "400" },
          },
        ],
      };
      const chatRes = await service.resolveDesignFonts(
        block,
        { mode: "chat", projectId: null, threadId: "t1" as never },
        {
          projectFile: async () => ({ status: "read", bytes: woff2 }),
        },
      );
      expect(chatRes[0]).toEqual({
        family: "Acme Display",
        status: "unavailable",
        reason: "refused",
      });

      const workRes = await service.resolveDesignFonts(
        block,
        { mode: "work", projectId: "p1" as never, threadId: "t2" as never },
        {
          projectFile: async () => ({ status: "read", bytes: woff2 }),
        },
      );
      expect(workRes[0]?.status).toBe("resolved");
      if (workRes[0]?.status === "resolved") {
        expect(workRes[0].mediaType).toBe("font/woff2");
        expect(workRes[0].family).toBe("Acme Display");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("draws an artifact from another computer in the fonts that came along with it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-fonts-along-"));
    try {
      const fetch = vi.fn();
      const service = createCanvasFontCatalogService({ cacheDir: dir, fetch: fetch as never });
      const faces = [makeWoff2Bytes(65), makeWoff2Bytes(66), makeWoff2Bytes(67)] as const;
      const nameOf = (weight: string, style: "normal" | "italic" = "normal") =>
        canvasFontFaceName("Fraunces", { weight, style });
      const block = {
        fonts: [
          { family: "Acme", source: { kind: "project-file" as const, path: "acme.woff2" } },
          { family: "Fraunces", source: { kind: "google-font" as const } },
        ],
      };
      const draw = async (things: Readonly<Record<string, Uint8Array | "comes">>) => {
        const copies: CanvasEnclosedCopies = {
          isFromElsewhere: true,
          names: () => new Set(Object.keys(things).filter((name) => name !== nameOf("400"))),
          find: (name) => {
            const thing = things[name];
            if (thing === undefined) return undefined;
            if (thing === "comes") return { status: "comes" };
            return { status: "here", sha256: name, bytes: thing.byteLength, isOfVersion: true };
          },
          read: async (name) => {
            const thing = things[name];
            return thing === "comes" ? undefined : thing;
          },
        };
        // A thread in Chat has no files, and shows what the artifact did elsewhere.
        const provenance = { mode: "chat", projectId: null, threadId: "t1" as never } as const;
        return await service.resolveDesignFonts(block, provenance, undefined, copies);
      };
      const drawn = (family: string, bytes: Uint8Array, weight: string) => ({
        family,
        status: "resolved",
        weight,
        style: "normal",
        mediaType: "font/woff2",
        data: Buffer.from(bytes).toString("base64"),
      });
      const missing = { family: "Fraunces", status: "unavailable", reason: "missing" };

      const all = {
        "project-file:acme.woff2": faces[0],
        [nameOf("600")]: faces[1],
        [nameOf("700")]: faces[2],
        // Neither is asked for by this design.
        [nameOf("600", "italic")]: faces[1],
        [nameOf("900")]: faces[1],
      };
      expect(await draw(all)).toEqual([
        drawn("Acme", faces[0], "100 900"),
        drawn("Fraunces", faces[1], "600"),
        drawn("Fraunces", faces[2], "700"),
      ]);
      // What is here is drawn in, and the window asks again for the rest.
      expect(
        await draw({ ...all, "project-file:acme.woff2": "comes", [nameOf("700")]: "comes" }),
      ).toEqual([
        { family: "Acme", status: "unavailable", reason: "refused", onItsWay: true },
        { ...missing, onItsWay: true },
        drawn("Fraunces", faces[1], "600"),
      ]);
      // Its computer has not said yet which faces there are.
      expect((await draw({ [nameOf("400")]: "comes" }))[1]).toEqual({ ...missing, onItsWay: true });
      expect((await draw({}))[1]).toEqual(missing);
      expect((await draw({ [nameOf("600")]: new Uint8Array(64) }))[1]).toEqual(missing);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("decodes resolvedFonts outcomes for up to six italic Google Font families (>32 faces)", () => {
    const families = ["Inter", "Fraunces", "Lora", "DM Sans", "Newsreader", "Space Grotesk"];
    const faces = families.flatMap((family) =>
      [400, 500, 700].flatMap((weight) =>
        (["normal", "italic"] as const).map((style) => ({
          family,
          status: "resolved" as const,
          weight: String(weight),
          style,
          mediaType: "font/woff2" as const,
          data: "d09GMg==",
        })),
      ),
    );
    expect(faces).toHaveLength(36);
    const decoded = decodeCanvasDesignAssetsOutcome({
      kind: "ready",
      canvasId: decodeCanvasId("11111111-1111-4111-8111-111111111111"),
      versionId: decodeCanvasVersionId("22222222-2222-4222-8222-222222222222"),
      blockId: decodeCanvasBlockId("hero"),
      assets: [],
      resolvedFonts: faces,
    });
    expect(decoded.kind).toBe("ready");
    if (decoded.kind === "ready") {
      expect(decoded.resolvedFonts).toHaveLength(36);
    }
  });

  it("resolves referenced bundled Fraunces and Plus Jakarta Sans WOFF2 faces for standalone exports without block.fonts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-fonts-bundled-"));
    try {
      const service = createCanvasFontCatalogService({ cacheDir: dir });
      const design = {
        blockId: decodeCanvasBlockId("hero"),
        schemaVersion: 32 as const,
        kind: "design" as const,
        title: "Editorial",
        size: "desktop" as const,
        brand: { bodyFont: "'Plus Jakarta Sans', sans-serif" },
        styles: "h1 { font-family: 'Fraunces', serif; }",
        frames: [
          {
            frameId: "home" as never,
            title: "Home",
            html: "<section><h1>Hello</h1></section>",
          },
        ],
      };

      const faces = await service.resolveDesignFonts(design, undefined);
      expect(faces.some((f) => f.status === "resolved" && f.family === "Fraunces")).toBe(true);
      expect(faces.some((f) => f.status === "resolved" && f.family === "Plus Jakarta Sans")).toBe(
        true,
      );
      expect(faces.some((f) => f.family === "Fraunces Variable")).toBe(false);

      const exported = renderCanvasDesignExportFrames(design, undefined, undefined, faces);
      expect(exported).toHaveLength(1);
      expect(exported?.[0]?.page).toContain('@font-face{font-family:"Fraunces"');
      expect(exported?.[0]?.page).toContain('@font-face{font-family:"Plus Jakarta Sans"');
      expect(exported?.[0]?.page).toContain("data:font/woff2;base64,");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("resolves the faces of the look a workspace-themed design is drawn in", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-fonts-look-"));
    try {
      const service = createCanvasFontCatalogService({ cacheDir: dir });
      const design = {
        theme: "workspace" as const,
        frames: [{ frameId: "home" as never, title: "Home", html: "<h1>Hello</h1>" }],
      };
      const frameTheme = canvasLookFrameTheme(canvasLookDesignSystem("editorial", "dark"));
      const resolved = (
        faces: ReadonlyArray<{ readonly family: string; readonly status: string }>,
      ) => faces.filter((face) => face.status === "resolved").map((face) => face.family);

      expect(resolved(await service.resolveDesignFonts(design, undefined))).not.toContain(
        "Fraunces",
      );
      const inLook = resolved(
        await service.resolveDesignFonts({ ...design, frameTheme }, undefined),
      );
      expect(inLook).toContain("Fraunces");
      expect(inLook).toContain("Plus Jakarta Sans");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("never downloads Google Fonts over the network or writes cache during resolveDesignFonts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-fonts-cache-only-"));
    try {
      let fetchCalls = 0;
      const fakeFetch: typeof globalThis.fetch = (async (_input: RequestInfo | URL) => {
        fetchCalls += 1;
        return new Response("unexpected outbound fetch", { status: 500 });
      }) as typeof globalThis.fetch;

      const service = createCanvasFontCatalogService({ cacheDir: dir, fetch: fakeFetch });
      const block = {
        fonts: [
          {
            family: "Inter",
            source: { kind: "google-font" as const, weights: [400, 600, 700] },
          },
        ],
      };
      const resolved = await service.resolveDesignFonts(block, undefined);
      expect(fetchCalls).toBe(0);
      expect(resolved).toEqual([{ family: "Inter", status: "unavailable", reason: "missing" }]);
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("satisfies subset weight and non-italic requests from a cached superset without network", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-fonts-superset-"));
    try {
      const woff2 = makeWoff2Bytes(96);
      let fetchCalls = 0;
      const fakeFetch: typeof globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchCalls += 1;
        const url = String(input);
        if (url.startsWith("https://fonts.googleapis.com/css2")) {
          return new Response(
            `
            @font-face {
              font-family: 'Inter';
              font-style: normal;
              font-weight: 400;
              src: url(https://fonts.gstatic.com/s/inter/v18/400.woff2) format('woff2');
              unicode-range: U+0000-00FF;
            }
            @font-face {
              font-family: 'Inter';
              font-style: normal;
              font-weight: 500;
              src: url(https://fonts.gstatic.com/s/inter/v18/500.woff2) format('woff2');
              unicode-range: U+0000-00FF;
            }
            @font-face {
              font-family: 'Inter';
              font-style: normal;
              font-weight: 600;
              src: url(https://fonts.gstatic.com/s/inter/v18/600.woff2) format('woff2');
              unicode-range: U+0000-00FF;
            }
            @font-face {
              font-family: 'Inter';
              font-style: normal;
              font-weight: 700;
              src: url(https://fonts.gstatic.com/s/inter/v18/700.woff2) format('woff2');
              unicode-range: U+0000-00FF;
            }
            `,
            { status: 200 },
          );
        }
        if (url.startsWith("https://fonts.gstatic.com/s/inter/v18/")) {
          return new Response(new Uint8Array(woff2), { status: 200 });
        }
        return new Response("not found", { status: 404 });
      }) as typeof globalThis.fetch;

      const service = createCanvasFontCatalogService({ cacheDir: dir, fetch: fakeFetch });
      const downloaded = await service.downloadGoogleFont({
        family: "Inter",
        weights: [400, 500, 600, 700],
      });
      expect(downloaded.kind).toBe("ready");
      const callsAfterInitial = fetchCalls;

      // Subset weights resolve from the cached superset without any network call.
      const resolved = await service.resolveDesignFonts(
        {
          fonts: [{ family: "Inter", source: { kind: "google-font", weights: [400, 600, 700] } }],
        },
        undefined,
      );
      expect(fetchCalls).toBe(callsAfterInitial);
      expect(
        resolved.filter((face) => face.status === "resolved").map((face) => face.weight),
      ).toEqual(["400", "600", "700"]);

      // downloadGoogleFont also reuses the superset cache without fetching.
      const cachedSubset = await service.downloadGoogleFont({
        family: "Inter",
        weights: [400, 600, 700],
      });
      expect(fetchCalls).toBe(callsAfterInitial);
      expect(cachedSubset.kind).toBe("ready");
      if (cachedSubset.kind === "ready") {
        expect(cachedSubset.cached).toBe(true);
        expect(
          cachedSubset.faces.map((face) => (face.status === "resolved" ? face.weight : "")),
        ).toEqual(["400", "600", "700"]);
      }

      // An italic request is not satisfied by a non-italic cache entry during resolveDesignFonts.
      const italicMiss = await service.resolveDesignFonts(
        {
          fonts: [
            {
              family: "Inter",
              source: { kind: "google-font", weights: [400, 700], italic: true },
            },
          ],
        },
        undefined,
      );
      expect(fetchCalls).toBe(callsAfterInitial);
      expect(italicMiss).toEqual([{ family: "Inter", status: "unavailable", reason: "missing" }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("aborts oversized Google Font responses while streaming instead of buffering the full body", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-fonts-stream-cap-"));
    try {
      let chunksPulled = 0;
      let streamCancelled = false;
      const chunkSize = 64 * 1024;
      const totalChunks = 64; // 4 MiB total, far above the 256 KiB CSS cap
      const fakeFetch: typeof globalThis.fetch = (async (_input: RequestInfo | URL) => {
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (chunksPulled >= totalChunks) {
              controller.close();
              return;
            }
            chunksPulled += 1;
            controller.enqueue(new Uint8Array(chunkSize));
          },
          cancel() {
            streamCancelled = true;
          },
        });
        return new Response(body, { status: 200 });
      }) as typeof globalThis.fetch;

      const service = createCanvasFontCatalogService({ cacheDir: dir, fetch: fakeFetch });
      const outcome = await service.downloadGoogleFont({ family: "Inter", weights: [400] });
      expect(outcome.kind).toBe("unavailable");
      if (outcome.kind === "unavailable") {
        expect(outcome.reason).toContain("size limit");
      }
      expect(streamCancelled).toBe(true);
      expect(chunksPulled).toBeLessThan(10);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
