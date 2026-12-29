import { useEffect, useState } from "react";
import {
  CANVAS_IMAGE_BLOCK_ASSET_ID,
  type CanvasDesignAssetResolution,
  type CanvasImageBlock,
} from "@octant/contracts/canvas";
import { anyOnItsWay, askUntilHere } from "../askUntilHere";
import type { DesignAssetRuntime } from "./designDocument";

/** Where an image block's picture stands: asked for, still to come, drawn, or not to be had. */
export type ImageBlockPicture =
  | { readonly kind: "loading" | "on-its-way" | "unavailable" }
  | { readonly kind: "drawn"; readonly url: string };

/** What stands in the frame of a picture that is not drawn. */
export const IMAGE_BLOCK_WORDS: Record<Exclude<ImageBlockPicture["kind"], "drawn">, string> = {
  loading: "Loading image",
  "on-its-way": "Image not here yet",
  unavailable: "Image unavailable",
};

/** An image block's picture from the host's answer for its block. */
function drawnFrom(assets: ReadonlyArray<CanvasDesignAssetResolution>): ImageBlockPicture {
  const outcome = assets.find(
    (entry) => String(entry.assetId) === String(CANVAS_IMAGE_BLOCK_ASSET_ID),
  );
  if (outcome?.status === "resolved") {
    return { kind: "drawn", url: `data:${outcome.mediaType};base64,${outcome.data}` };
  }
  return { kind: outcome?.onItsWay === true ? "on-its-way" : "unavailable" };
}

/** Asks for an image block's picture until it is here, and answers how to stop. */
export const askForImageBlockPicture = (
  runtime: DesignAssetRuntime,
  blockId: string,
  told: (picture: ImageBlockPicture) => void,
): (() => void) =>
  askUntilHere({
    ask: () => runtime.resolve(blockId),
    isOnItsWay: anyOnItsWay,
    told: (assets) => told(drawnFrom(assets)),
    failed: () => told({ kind: "unavailable" }),
  });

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
 * that says the image is unavailable, never a stale picture. One that is
 * still to come from the person's other computer is asked for until it is
 * here. A title and a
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
  const [drawn, setDrawn] = useState<ImageBlockPicture>(
    runtime === undefined ? { kind: "unavailable" } : { kind: "loading" },
  );
  useEffect(() => {
    if (runtime === undefined) {
      setDrawn({ kind: "unavailable" });
      return;
    }
    setDrawn({ kind: "loading" });
    return askForImageBlockPicture(runtime, String(block.blockId), setDrawn);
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
          <span>{IMAGE_BLOCK_WORDS[drawn.kind]}</span>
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
