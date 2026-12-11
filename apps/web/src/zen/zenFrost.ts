import type { ZenBackgroundFill } from "@octant/contracts/zen";
import { useEffect, useRef, useState } from "react";
import type { PhotoSize } from "../theme/appBackdropPhoto";
import { drawZenGround } from "./zenGroundEffect";

/** One frost pixel stands for this many CSS pixels of ground. */
const FROST_CELL = 8;
/** In frost pixels: 6 of them is 48 CSS pixels, the glass ladder's regular blur. */
const FROST_BLUR = 6;

/**
 * The picture ground as glass shows it: small, blurred, brighter and richer
 * in colour, laid out exactly as the ground itself is over `viewport`.
 *
 * A pane draws this as its own backdrop, offset by where the pane stands, so
 * the ground reads through it blurred in a window that draws no backdrop
 * filter (the desktop app's). `opacity` is how strongly the ground shows the
 * picture over the page colour, which the pane lays under its frost. Returns
 * null when the canvas has no 2D context.
 */
export function drawZenFrost(
  image: CanvasImageSource,
  imageSize: PhotoSize,
  viewport: PhotoSize,
  fill: ZenBackgroundFill,
  opacity: number,
): HTMLCanvasElement | null {
  const ground = document.createElement("canvas");
  const drawn = drawZenGround(ground, image, imageSize, viewport, fill, {
    kind: "pixelate",
    cell: FROST_CELL,
    levels: 2,
  });
  if (!drawn) return null;
  const frost = document.createElement("canvas");
  frost.width = ground.width;
  frost.height = ground.height;
  const context = frost.getContext("2d");
  if (context === null) return null;
  context.filter = `blur(${String(FROST_BLUR)}px) saturate(190%) brightness(140%)`;
  // A blur has nothing to sample past the picture's edge and fades to clear
  // there, which drew a dark band inside every pane that touched the window's
  // edge. A stretched copy underneath gives the fade something to land on.
  const reach = FROST_BLUR * 3;
  context.drawImage(ground, -reach, -reach, ground.width + reach * 2, ground.height + reach * 2);
  context.drawImage(ground, 0, 0);
  if (opacity < 1) {
    // Faded after both layers are down: each drawn at the ground's strength
    // would overlap to a stronger picture than the ground shows. Only the
    // fill's alpha counts under destination-in, so its colour does not matter.
    context.filter = "none";
    context.globalCompositeOperation = "destination-in";
    context.globalAlpha = opacity;
    context.fillRect(0, 0, frost.width, frost.height);
  }
  return frost;
}

/**
 * The frost of a picture ground as an image URL, or undefined while there is
 * none: no picture, a picture still loading, or one the canvas may not read.
 * Glass falls back to its dense fill for as long as this is undefined.
 */
export function useZenFrost(input: {
  /** The picture the ground shows; an animated one passes its still frame. */
  readonly src: string | undefined;
  readonly fill: ZenBackgroundFill;
  /** 0..1, how strongly the ground shows the picture over the page colour. */
  readonly opacity: number;
  readonly viewport: PhotoSize;
}): string | undefined {
  const { src, fill, opacity } = input;
  const width = input.viewport.width;
  const height = input.viewport.height;
  const [picture, setPicture] = useState<{
    readonly src: string;
    readonly source: HTMLImageElement;
    readonly size: PhotoSize;
  } | null>(null);
  const [frost, setFrost] = useState<{ readonly src: string; readonly url: string } | null>(null);
  const renderedSrcRef = useRef<string | undefined>(undefined);
  renderedSrcRef.current = frost?.src;

  useEffect(() => {
    if (src === undefined) return;
    let cancelled = false;
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      if (cancelled) return;
      setPicture({
        src,
        source: image,
        size: { width: image.naturalWidth, height: image.naturalHeight },
      });
    };
    image.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    if (picture === null || picture.src !== src || width === 0 || height === 0) return;
    let cancelled = false;
    let frame: number | undefined;
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    const renderFrost = () => {
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const canvas = drawZenFrost(picture.source, picture.size, { width, height }, fill, opacity);
        if (canvas === null) return;
        try {
          canvas.toBlob((blob) => {
            if (cancelled || blob === null) return;
            const url = URL.createObjectURL(blob);
            // Shown only once it can be drawn: swapped in undecoded, each step
            // of a window resize blinked the panes back to their dense fill.
            const ready = new Image();
            ready.src = url;
            void ready
              .decode()
              .catch(() => undefined)
              .then(() => {
                if (cancelled) URL.revokeObjectURL(url);
                else setFrost({ src: picture.src, url });
              });
          });
        } catch {
          // A picture from another origin taints the canvas. The glass keeps its
          // dense fill, which needs no picture.
        }
      });
    };
    // Initial frost paints on the next frame; subsequent viewport resizes
    // debounce so window drag does not encode 60 PNGs per second.
    if (renderedSrcRef.current === picture.src) {
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined;
        renderFrost();
      }, 120);
    } else {
      renderFrost();
    }
    return () => {
      cancelled = true;
      if (debounceTimer !== undefined) clearTimeout(debounceTimer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [picture, src, fill, opacity, width, height]);

  const url = frost?.url;
  useEffect(() => {
    if (url === undefined) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  return frost !== null && frost.src === src ? frost.url : undefined;
}
