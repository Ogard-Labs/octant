import { describe, expect, it, vi } from "vitest";
import { importCanvasHtmlPage } from "@octant/domain";
import { CanvasNetworkProxy } from "./canvasNetworkProxy";
import { reopenSavedVisual } from "./savedVisual.test-support";
import { previewHtmlForThread, publishedVisualText } from "./htmlVisualPreview";
import type { CanvasPreviewRenderer } from "./canvasPreviewRenderer";

const url = "https://cdn.example.org/chart.js";
const input = { html: `<script src="${url}"></script>`, width: 700, appearance: "dark" as const };

function fixture() {
  const ask = vi.fn(async (_summary: string): Promise<"approved" | "denied"> => "approved");
  const connect = vi.fn(
    async () => new Response("drawChart()", { headers: { "Content-Type": "text/javascript" } }),
  );
  const resolveAll = vi.fn(async () => ["93.184.216.34"]);
  const network = new CanvasNetworkProxy({
    reserved: () => ({ addresses: [], hosts: [] }),
    resolveAll,
    connect,
  });
  const previewStandaloneHtml = vi.fn<NonNullable<CanvasPreviewRenderer["previewStandaloneHtml"]>>(
    async () => ({
      kind: "rendered",
      pngs: [new Uint8Array([1])],
      height: 140,
      consoleOutput: [],
    }),
  );
  const renderer: CanvasPreviewRenderer = {
    available: async () => true,
    render: async () => ({ kind: "unavailable", reason: "failed" }),
    previewStandaloneHtml,
  };
  const allowed = vi.fn(() => true);
  const preview = previewHtmlForThread({
    network,
    renderer,
    threadId: "11111111-1111-4111-8111-111111111111",
    ask,
    allowed,
  });
  return { preview, ask, connect, resolveAll, previewStandaloneHtml, allowed, renderer };
}

describe("visual reply publication", () => {
  it("keeps preview offline by default and preloads only exact files the person approved", async () => {
    const { preview, ask, connect, previewStandaloneHtml } = fixture();
    await preview(input);
    expect(ask).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect((await preview({ ...input, publicAssets: [url, url] })).status).toBe("previewed");
    expect(ask.mock.calls[0]?.[0]).toContain(url);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(previewStandaloneHtml.mock.calls.at(-1)?.[0].publicAssets?.get(url)?.contentType).toBe(
      "text/javascript",
    );
  });

  it("does not resolve an address after denial, lost authority or cancellation", async () => {
    const { preview, ask, allowed, resolveAll } = fixture();
    const request = { ...input, publicAssets: [url] };
    ask.mockResolvedValueOnce("denied");
    expect((await preview(request)).status).toBe("unavailable");
    allowed.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect((await preview(request)).status).toBe("unavailable");
    expect((await preview({ ...request, signal: AbortSignal.abort() })).status).toBe("unavailable");
    expect(resolveAll).not.toHaveBeenCalled();
  });

  it("rejects private names, mixed DNS answers, unlisted addresses, redirects and documents", async () => {
    const { preview, connect, resolveAll, previewStandaloneHtml } = fixture();
    for (const address of [
      "https://localhost/a",
      "https://127.0.0.1/b",
      "http://cdn.example.org/x",
    ]) {
      expect((await preview({ ...input, html: address, publicAssets: [address] })).status).toBe(
        "unavailable",
      );
    }
    expect((await preview({ ...input, publicAssets: [url + "2"] })).status).toBe("unavailable");
    expect(resolveAll).not.toHaveBeenCalled();
    const request = { ...input, publicAssets: [url] };
    resolveAll.mockResolvedValueOnce(["93.184.216.34", "10.0.0.2"]);
    expect((await preview(request)).status).toBe("unavailable");
    expect(connect).not.toHaveBeenCalled();
    connect.mockResolvedValueOnce(Response.redirect("https://other.example.org/"));
    expect((await preview(request)).status).toBe("unavailable");
    expect(connect).toHaveBeenCalledTimes(1);
    connect.mockResolvedValueOnce(
      new Response("<h1>Document</h1>", { headers: { "Content-Type": "text/html" } }),
    );
    expect((await preview(request)).status).toBe("unavailable");
    expect(previewStandaloneHtml).not.toHaveBeenCalled();
  });

  it("reads the imported page without any preview grants and still publishes without a browser", async () => {
    const { renderer, previewStandaloneHtml, connect } = fixture();
    const imported = importCanvasHtmlPage(
      "<p>Revenue</p><script>document.body.append('Q4')</script>",
      { blockId: "inline-visual", theme: "workspace" },
    );
    if (imported.status === "refused") throw new Error(imported.message);
    previewStandaloneHtml.mockResolvedValueOnce({
      kind: "measured",
      renderedText: "Measured value",
    });
    const measured = await publishedVisualText(renderer, imported.block);
    expect(measured).toBe("Measured value");
    const page = previewStandaloneHtml.mock.calls[0]?.[0];
    expect(page?.html).toContain("octant-frame");
    expect(page?.publicAssets).toBeUndefined();
    expect(connect).not.toHaveBeenCalled();
    previewStandaloneHtml.mockResolvedValueOnce({ kind: "unavailable", reason: "no-browser" });
    expect(await publishedVisualText(renderer, imported.block)).toBeUndefined();
    const reopened = await reopenSavedVisual("chat", "Measured value", async (publish) => {
      publish("Revenue", imported.block, measured);
    });
    expect(reopened.frames[0]?.html).toContain("Revenue");
    expect(previewStandaloneHtml).toHaveBeenCalledTimes(2);
  });
});
