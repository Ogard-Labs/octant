import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CANVAS_MAX_DESIGN_ASSETS } from "@octant/contracts/canvas";
import { importCanvasHtmlPage } from "@octant/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CanvasKeptImageStore } from "./canvasKeptImageStore";
import { createHtmlVisualTools, type HtmlVisualToolDeps } from "./htmlVisualTools";

const PROJECT_ID = "10000000-0000-4000-8000-000000000001";
type Published = Parameters<HtmlVisualToolDeps["renderInlineHtml"]>[0];

/** A PNG by its first bytes, padded to `size`; `seed` makes each one distinct. */
function picture(size: number, seed: number): Buffer {
  const bytes = Buffer.alloc(size, seed);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  return bytes;
}
const embedded = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`;

describe("pictures embedded in a visual reply", () => {
  let folder = "";
  let data = "";
  let published: Published[] = [];
  let previewed: string[] = [];

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "octant-visual-"));
    data = mkdtempSync(path.join(tmpdir(), "octant-visual-data-"));
    published = [];
    previewed = [];
  });
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  });

  function visuals(deps: Partial<HtmlVisualToolDeps> = {}) {
    const store = new CanvasKeptImageStore(data);
    const tools = createHtmlVisualTools({
      workspaceRoot: folder,
      canReadImages: () => false,
      keepImage: (bytes) => store.keep(PROJECT_ID, bytes),
      previewHtml: async ({ html, width, appearance }) => {
        previewed.push(html);
        return { status: "previewed", width, appearance, contentHeight: 900 };
      },
      renderInlineHtml: async (input) => {
        const page = importCanvasHtmlPage(input.html, {
          blockId: "inline-visual",
          theme: "workspace",
          ...(input.assets === undefined ? {} : { assets: input.assets }),
        });
        if (page.status === "refused") return page;
        published.push(input);
        return { status: "rendered", canvasId: "canvas-1" };
      },
      ...deps,
    });
    return async (operation: "preview" | "render", html: string) => {
      writeFileSync(path.join(folder, "report.html"), html);
      return tools.execute({
        name: "octant_html",
        inputJson: JSON.stringify({
          operation,
          title: "Scorecard",
          height: 900,
          path: "report.html",
        }),
      });
    };
  }

  it("keeps an .html file's embedded pictures below Full access, though they are larger than the page may be", async () => {
    const shots = Array.from({ length: 8 }, (_, index) => picture(60_000, index + 1));
    const run = visuals();
    const html = [
      ...shots.map((shot) => `<img alt="" src="${embedded(shot)}">`),
      `<div style="background-image: url('${embedded(shots[0] ?? Buffer.alloc(0))}')">Again</div>`,
    ].join("");

    expect((await run("preview", html)).isError).toBe(false);
    expect(previewed).toEqual([html]);

    expect(await run("render", html)).toMatchObject({ isError: false });
    const [visual] = published;
    expect(visual?.readsImages).toBe(false);
    expect(visual?.html).not.toContain("base64");
    expect(visual?.html).toContain(`url('octant-asset:img-1')`);
    expect(visual?.assets).toHaveLength(shots.length);
    expect(visual?.pictures?.map((entry) => entry.status === "resolved" && entry.data)).toEqual(
      shots.map((shot) => shot.toString("base64")),
    );
  });

  it("still refuses a picture file below Full access and says how to embed it", async () => {
    writeFileSync(path.join(folder, "shot.png"), picture(200, 1));
    const refused = await visuals()("render", '<img src="shot.png">');
    expect(refused).toMatchObject({
      isError: true,
      result: { message: expect.stringMatching(/Full access.+\.html file.+data URI.+path/) },
    });
    expect(published).toHaveLength(0);
  });

  it("asks for authority again only when the host read a picture file", async () => {
    writeFileSync(path.join(folder, "shot.png"), picture(200, 1));
    const run = visuals({ canReadImages: () => true });
    await run("render", `<img src="shot.png"><img src="${embedded(picture(300, 2))}">`);
    expect(published[0]?.readsImages).toBe(true);
    expect(published[0]?.assets?.map((asset) => String(asset.assetId))).toEqual(["img-1", "img-2"]);
  });

  it("keeps the largest pictures and leaves small icons past the budget in the page", async () => {
    const icons = Array.from({ length: 14 }, (_, index) => picture(120, index + 1));
    const large = picture(90_000, 99);
    const run = visuals();
    const html = [...icons, large].map((shot) => `<img alt="" src="${embedded(shot)}">`).join("");
    expect(await run("render", html)).toMatchObject({ isError: false });
    expect(published[0]?.assets).toHaveLength(CANVAS_MAX_DESIGN_ASSETS);
    expect(published[0]?.html).not.toContain(embedded(large));
    expect(published[0]?.html.match(/data:image\/png/g)).toHaveLength(3);

    const crowded = Array.from({ length: 13 }, (_, index) => picture(90_000, index + 1));
    expect(
      await run("render", crowded.map((shot) => `<img alt="" src="${embedded(shot)}">`).join("")),
    ).toMatchObject({
      isError: true,
      result: { message: expect.stringMatching(/characters of markup.+up to 12 pictures/) },
    });
  });

  it("leaves a script's own picture data alone, and every picture where a thread keeps none", async () => {
    const shot = embedded(picture(400, 7));
    const html = `<img alt="" src="${shot}"><script>const logo = new Image(); logo.src = "${shot}";</script>`;
    await visuals()("render", html);
    expect(published[0]?.html).toBe(html.replace(shot, "octant-asset:img-1"));
    const chat = createHtmlVisualTools({
      mode: "chat",
      previewHtml: async () => ({ status: "unavailable", message: "No browser" }),
      renderInlineHtml: async (input) => {
        published.push(input);
        return { status: "rendered", canvasId: "canvas-2" };
      },
    });
    await chat.execute({
      name: "octant_html",
      inputJson: JSON.stringify({ operation: "render", title: "Logo", height: 90, html }),
    });
    expect(published[1]?.html).toBe(html);
    expect(published[1]?.assets).toBeUndefined();
  });

  it("holds the page itself to its own size, whatever it embeds", async () => {
    const run = visuals();
    expect(await run("render", `<p>${"a".repeat(256 * 1024)}</p>`)).toMatchObject({
      isError: true,
      result: { message: expect.stringContaining("without its embedded pictures") },
    });
  });
});
