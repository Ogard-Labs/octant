import { useEffect, useState } from "react";
import {
  CANVAS_IMAGE_BLOCK_ASSET_ID,
  type CanvasDesignAssetResolution,
  type CanvasImageBlock,
} from "@octant/contracts/canvas";
import type { DesignAssetRuntime } from "./designDocument";

/** Where an image block's picture stands: asked for, drawn, or not to be had. */
export type ImageBlockPicture =
  | { readonly kind: "loading" }
  | { readonly kind: "drawn"; readonly url: string }
  | { readonly kind: "unavailable" };

type Drawn = ImageBlockPicture;

/** An image block's picture from the host's answer for its block. */
export function imageBlockPictureFrom(
  assets: ReadonlyArray<CanvasDesignAssetResolution> | undefined,
): ImageBlockPicture {
  return drawnFrom(assets);
}

function drawnFrom(assets: ReadonlyArray<CanvasDesignAssetResolution> | undefined): Drawn {
  const outcome = assets?.find(
    (entry) => String(entry.assetId) === String(CANVAS_IMAGE_BLOCK_ASSET_ID),
  );
  return outcome?.status === "resolved"
    ? { kind: "drawn", url: `data:${outcome.mediaType};base64,${outcome.data}` }
    : { kind: "unavailable" };
}

/* An image's badge is the design system's badge; each tone maps onto the
   badge recipe that carries the same meaning, as a status block's does. */
const badgeToneClass: Record<NonNullable<CanvasImageBlock["badge"]>["tone"], string> = {
  neutral: "badge",
  info: "badge badge-accent",
  success: "badge badge-ok",
  warning: "badge badge-warn",
  danger: "badge badge-danger",
};

/**
 * An image block that draws a picture the host resolves: a generated image, a
 * Project file, or a Browser capture. The host is asked each time the block
 * is drawn, under the Canvas version's own thread authority, so a deleted
 * image, a changed file, or a reader who may no longer see it gets the frame
 * that says the image is unavailable, never a stale picture. A title and a
 * badge lead the caption, so a gallery of review screenshots reads as one
 * list of findings; the badge's words carry its meaning, not its tone.
 */
export function ImageBlock({
  block,
  runtime,
}: {
  readonly block: Pick<CanvasImageBlock, "blockId" | "alt" | "caption"> &
    Partial<Pick<CanvasImageBlock, "title" | "badge" | "focus" | "aspect">>;
  readonly runtime: DesignAssetRuntime | undefined;
}) {
  const [drawn, setDrawn] = useState<Drawn>(
    runtime === undefined ? { kind: "unavailable" } : { kind: "loading" },
  );
  useEffect(() => {
    if (runtime === undefined) {
      setDrawn({ kind: "unavailable" });
      return;
    }
    setDrawn({ kind: "loading" });
    let current = true;
    runtime
      .resolve(String(block.blockId))
      .then((assets) => {
        if (current) setDrawn(drawnFrom(assets));
      })
      .catch(() => {
        if (current) setDrawn({ kind: "unavailable" });
      });
    return () => {
      current = false;
    };
  }, [block.blockId, runtime]);
  const titled = block.title !== undefined || block.badge !== undefined;
  return (
    <figure className="canvas-block__image">
      {drawn.kind === "drawn" ? (
        <img
          alt={block.alt}
          className="canvas-block__image-picture"
          data-aspect={block.aspect}
          src={drawn.url}
          // A crop keeps the focus in frame; an aspect draws the picture at it.
          style={
            block.focus === undefined && block.aspect === undefined
              ? undefined
              : {
                  ...(block.aspect === undefined
                    ? {}
                    : {
                        aspectRatio: block.aspect.replace(":", " / "),
                        objectFit: "cover" as const,
                      }),
                  ...(block.focus === undefined
                    ? {}
                    : {
                        objectPosition: `${String(block.focus.x)}% ${String(block.focus.y)}%`,
                      }),
                }
          }
        />
      ) : (
        <div role="img" aria-label={block.alt} className="canvas-block__image-frame">
          <span>{drawn.kind === "loading" ? "Loading image" : "Image unavailable"}</span>
        </div>
      )}
      <figcaption>
        {titled ? (
          <span className="canvas-block__image-heading">
            {block.badge === undefined ? null : (
              <span className={`canvas-block__image-badge ${badgeToneClass[block.badge.tone]}`}>
                {block.badge.label}
              </span>
            )}
            {block.title === undefined ? null : (
              <span className="canvas-block__image-title">{block.title}</span>
            )}
          </span>
        ) : null}
        {block.caption !== undefined || !titled ? (
          <span className="canvas-block__image-caption">{block.caption ?? block.alt}</span>
        ) : null}
      </figcaption>
    </figure>
  );
}
