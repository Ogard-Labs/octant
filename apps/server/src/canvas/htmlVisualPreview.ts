import type { CanvasDesignAssetResolution, CanvasDesignBlock } from "@octant/contracts/canvas";
import {
  canvasNetworkUrlRefusal,
  CANVAS_NETWORK_MAX_RESPONSE_BYTES,
} from "@octant/domain/canvas-network-policy";
import type { CanvasNetworkProxy } from "./canvasNetworkProxy";
import type { CanvasPreviewRenderer, PreviewAsset } from "./canvasPreviewRenderer";
import { renderCanvasDesignPage } from "./canvasDesignPage";
import type { HtmlVisualToolDeps } from "./htmlVisualTools";

type AskForPreviewAssets = (
  detail: string,
  signal?: AbortSignal,
) => Promise<"approved" | "denied" | "cancelled" | "too-many-waiting">;
const unavailable = (message: string) => ({ status: "unavailable", message }) as const;

/** Fetch once, without browser credentials. Only the host ever makes a connection. */
export function previewHtmlForThread(options: {
  readonly renderer: CanvasPreviewRenderer;
  readonly network: Pick<CanvasNetworkProxy, "fetch">;
  readonly threadId: string;
  readonly ask?: AskForPreviewAssets | undefined;
  readonly allowed: () => boolean;
}): HtmlVisualToolDeps["previewHtml"] {
  return async ({ html, width, appearance, publicAssets, signal }) => {
    const assets = new Map<string, PreviewAsset>();
    if (publicAssets?.length) {
      if (options.ask === undefined || !options.allowed() || publicAssets.length > 8) {
        return unavailable(
          "Public assets need a one-time approval in this thread. Inline them instead.",
        );
      }
      const urls = new Set<string>();
      for (const address of publicAssets) {
        const target = canvasNetworkUrlRefusal(address, { hosts: [], addresses: [] });
        if (
          target.kind !== "allowed" ||
          !target.url.startsWith("https://") ||
          target.url.length > 512 ||
          !html.includes(target.url)
        ) {
          return unavailable(
            "Use exact public HTTPS asset URLs from the page, without credentials or fragments.",
          );
        }
        urls.add(target.url);
      }
      const detail = [...urls].join("\n");
      if (signal?.aborted || (await options.ask(detail, signal)) !== "approved") {
        return unavailable("The preview did not get permission to load public files.");
      }
      let bytes = 0;
      for (const address of urls) {
        if (signal?.aborted || !options.allowed()) return unavailable("The preview was stopped.");
        const result = await options.network.fetch({ previewThreadId: options.threadId }, address, {
          resource: "fetch",
          exactAddress: true,
        });
        if (result.status !== "fetched" || result.httpStatus !== 200) {
          return unavailable(
            "A preview asset was unavailable. Use a direct public URL or inline the file.",
          );
        }
        const contentType = result.contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
        bytes += result.body.length;
        if (
          bytes > CANVAS_NETWORK_MAX_RESPONSE_BYTES ||
          !/^(?:(?:application|text)\/javascript|text\/css|image\/(?:png|jpeg|gif|webp|avif|svg\+xml)|font\/woff2?)$/.test(
            contentType,
          )
        ) {
          return unavailable(
            "Preview assets accept JavaScript, CSS, images and web fonts up to 5 MiB total.",
          );
        }
        assets.set(address, { contentType, bytes: result.body });
      }
      if (signal?.aborted || !options.allowed()) return unavailable("The preview was stopped.");
    }
    const rendered = await options.renderer.previewStandaloneHtml?.({
      html,
      width,
      appearance,
      publicAssets: assets,
      signal,
    });
    if (rendered === undefined || rendered.kind !== "rendered") {
      return unavailable(
        rendered?.kind === "unavailable" && rendered.reason === "no-browser"
          ? "Chromium is unavailable. Check the host’s network access or set OCTANT_BROWSER_EXECUTABLE to an installed browser."
          : "HTML preview failed to render.",
      );
    }
    return {
      status: "previewed",
      contentHeight: rendered.height,
      width,
      appearance,
      images: rendered.pngs.map((png) => ({
        mimeType: "image/png",
        data: Buffer.from(png).toString("base64"),
      })),
      consoleOutput: rendered.consoleOutput,
      ...(rendered.overflowWidth === undefined
        ? {}
        : {
            warnings: [
              `Content overflows horizontally (${rendered.overflowWidth}px > ${width}px). Use fluid widths inside the frame.`,
            ],
          }),
    };
  };
}

/** Capture what the published version draws, including script-generated labels.
 * Preview may have used different markup, pictures or public dependencies. */
export async function publishedVisualText(
  renderer: CanvasPreviewRenderer,
  block: CanvasDesignBlock,
  pictures: ReadonlyArray<CanvasDesignAssetResolution> = [],
  signal?: AbortSignal,
): Promise<string | undefined> {
  const page = renderCanvasDesignPage(block, "page", pictures);
  const result = await renderer.previewStandaloneHtml?.({
    html: page,
    publishedPage: true,
    signal,
    width: 728,
    appearance: "light",
  });
  return result?.kind === "measured" ? result.renderedText : undefined;
}
