import { dotOf } from "@octant/theme/landscape-frame";
import { useLayoutEffect, useRef } from "react";
import { displayPixelRatio, watchDisplayPixelRatio } from "../theme/appBackdropPhoto";
import { sizeDots } from "../theme/landscapePrint";
import { useReadingPage } from "../theme/ThemeSettingsProvider";
import { useLightScheme } from "../theme/useLightScheme";
import { FIRST_RUN_SCENERY, printFirstRunPicture, type FirstRunScenery } from "./firstRunScenery";

/** Under this width the picture is a band over the steps (first-run.css). */
const BESIDE = 420;

/** The welcome's landscape, printed again when its place, the page or the screen changes. */
export function FirstRunPicture(props: { readonly scenery: FirstRunScenery | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = !useLightScheme();
  const { page } = useReadingPage();
  const scenery = props.scenery ?? FIRST_RUN_SCENERY;
  useLayoutEffect(() => {
    const target = canvas.current;
    const box = target?.parentElement;
    if (!target || !box) return;
    let shown = "";
    const paint = () => {
      const { clientHeight, clientWidth } = box;
      const size = [clientWidth, clientHeight, displayPixelRatio()].join(" ");
      if (clientWidth === 0 || clientHeight === 0 || size === shown) return;
      const context = target.getContext("2d");
      if (!context) return;
      shown = size;
      const dot = dotOf(scenery.effect.cell, displayPixelRatio());
      const width = Math.ceil(clientWidth / dot.size) * dot.size;
      const height = Math.ceil(clientHeight / dot.size) * dot.size;
      const { columns, rgba, rows } = printFirstRunPicture({
        scenery,
        dark,
        page,
        dot: dot.size,
        width,
        height,
        ends: clientWidth <= BESIDE ? "side" : "foot",
      });
      target.width = columns;
      target.height = rows;
      // Whole dots, with a part of one past the edge, and none stretched to fit.
      target.style.width = `${String(width)}px`;
      target.style.height = `${String(height)}px`;
      sizeDots(target, dot);
      context.putImageData(new ImageData(rgba, columns, rows), 0, 0);
    };
    paint();
    const stopPixelRatio = watchDisplayPixelRatio(paint);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(paint);
    observer?.observe(box);
    return () => {
      stopPixelRatio();
      observer?.disconnect();
    };
  }, [dark, page, scenery]);
  return <canvas aria-hidden="true" className="first-run__picture landscape-dots" ref={canvas} />;
}
