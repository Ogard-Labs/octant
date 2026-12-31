import { useLayoutEffect, useRef } from "react";
import { useLightScheme } from "../theme/useLightScheme";
import { FIRST_RUN_SCENERY, printFirstRunPicture, type FirstRunScenery } from "./firstRunScenery";

/** Under this width the picture is a band over the steps (first-run.css). */
const BESIDE = 420;

/** The welcome's landscape, printed again when its place or the scheme changes. */
export function FirstRunPicture(props: { readonly scenery: FirstRunScenery | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = !useLightScheme();
  const scenery = props.scenery ?? FIRST_RUN_SCENERY;
  useLayoutEffect(() => {
    const target = canvas.current;
    const box = target?.parentElement;
    if (!target || !box) return;
    let shown = "";
    const paint = () => {
      const { clientHeight, clientWidth } = box;
      const size = `${String(clientWidth)} ${String(clientHeight)}`;
      if (clientWidth === 0 || clientHeight === 0 || size === shown) return;
      const context = target.getContext("2d");
      if (!context) return;
      shown = size;
      const { cell } = scenery.effect;
      const width = Math.ceil(clientWidth / cell) * cell;
      const height = Math.ceil(clientHeight / cell) * cell;
      const { columns, rgba, rows } = printFirstRunPicture({
        scenery,
        dark,
        width,
        height,
        ends: clientWidth <= BESIDE ? "side" : "foot",
      });
      target.width = columns;
      target.height = rows;
      // Whole dots, with a part of one past the edge, and none stretched to fit.
      target.style.width = `${String(width)}px`;
      target.style.height = `${String(height)}px`;
      context.putImageData(new ImageData(rgba, columns, rows), 0, 0);
    };
    paint();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(paint);
    observer.observe(box);
    return () => observer.disconnect();
  }, [dark, scenery]);
  return <canvas aria-hidden="true" className="first-run__picture" ref={canvas} />;
}
