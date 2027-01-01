import type { ResolvedAppBackground } from "@octant/domain";
import type { SidebarVibrancyMode } from "@octant/contracts/theme";
import { frostVeil, photoStrength, readingVeil } from "@octant/theme/reading-veil";
import { sidePanels, type SidePanels } from "@octant/theme/side-panels";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { DecodedPhoto } from "./appBackdropPhoto";
import type { Frosted } from "./frost";
import type { FilledLandscape } from "./landscapePrint";
import { useStageIsOpen } from "./openStage";
import { showSideGlass } from "./sideGlass";
import { SomethingWaitsContext } from "./somethingWaits";
import { sidePanelCoat, usePaintedTheme, useReadingPage } from "./ThemeSettingsProvider";
import { useLightScheme } from "./useLightScheme";

export type BackgroundImageFetcher = (backgroundId: string) => Promise<Blob>;

/**
 * Where the ground is drawn: in the window frame, as one layer, for as long as
 * a start screen is open, masked away behind its composer and running on under
 * the sidebar, where the window's ground over it leaves a whisper; under the
 * whole shell, where there is no composer to clear and only the edges soften;
 * under a Zen space, which fills the window edge to edge; or in a sample in
 * Settings (`data-octant-ground-sample`), which is composed for itself.
 */
export type AppBackdropPlacement = "welcome" | "shell" | "zen" | "sample";

export interface AppBackdropProps {
  readonly resolved: ResolvedAppBackground;
  /** Reads a photo through the window's authenticated background route. */
  readonly fetcher: BackgroundImageFetcher;
  readonly placement: AppBackdropPlacement;
  /** The scheme a sample stands for, where that is not the window's own. */
  readonly scheme?: "light" | "dark";
  /** Under the whole shell: whether the panels beside the stage let it through, and how much. */
  readonly glass?: SidebarVibrancyMode;
  readonly tint?: number | undefined;
}

const SOLID_PANELS: SidePanels = { coat: 100, ground: "", inks: {} };

export function AppBackdrop(props: AppBackdropProps) {
  const { resolved, fetcher, placement, scheme, glass = "subtle", tint } = props;
  const photoCanvas = useRef<HTMLCanvasElement>(null);
  const pixelsCanvas = useRef<HTMLCanvasElement>(null);
  const flowingRoot = useRef<HTMLDivElement>(null);
  const flowingCanvas = useRef<HTMLCanvasElement>(null);
  const [photo, setPhoto] = useState<DecodedPhoto | null>(null);
  const active = resolved.kind !== "none";
  // The pixel ground's Picture scene reads its photo the same way a photo
  // ground does, and prints it in two tones on its own canvas.
  const photoId =
    resolved.kind === "photo" || resolved.kind === "pixels" ? resolved.backgroundId : null;
  // A built-in printed through an effect is drawn on the canvas from its
  // still frame, like a photo, or from its light print in a light window; left
  // plain it stays a CSS image, which keeps an animated preset moving.
  const windowIsLight = useLightScheme();
  const lightScheme = scheme === undefined ? windowIsLight : scheme === "light";
  const printedBuiltinUrl =
    resolved.kind === "builtin" && resolved.effect.kind !== "none"
      ? ((lightScheme ? resolved.backgroundLightUrl : null) ?? resolved.backgroundStillUrl)
      : null;
  // Behind everything a picture is read through its frost (frost.ts), so one the
  // stylesheet draws is decoded for that alone, and small.
  const veiled = placement === "shell" && active;
  const frostedUrl =
    veiled && resolved.kind === "builtin" && printedBuiltinUrl === null
      ? ((lightScheme ? resolved.backgroundLightUrl : null) ?? resolved.backgroundStillUrl)
      : null;
  const drawnSource = photoId ?? printedBuiltinUrl;
  const pictureSource = drawnSource ?? frostedUrl;

  useEffect(() => {
    if (pictureSource === null) {
      setPhoto(null);
      return;
    }
    let cancelled = false;
    let decoded: DecodedPhoto | null = null;
    const read =
      photoId !== null
        ? fetcher(photoId)
        : fetch(pictureSource).then((response) => {
            if (!response.ok) throw new Error("The built-in background could not be read.");
            return response.blob();
          });
    read
      .then(async (blob) => {
        const { decodePhoto, FROST_PHOTO_WIDTH } = await import("./appBackdropPhoto");
        return decodePhoto(blob, frostedUrl === null ? undefined : FROST_PHOTO_WIDTH);
      })
      .then((result) => {
        if (cancelled) {
          result.release();
          return;
        }
        decoded = result;
        setPhoto(result);
      })
      .catch(() => {
        if (!cancelled) setPhoto(null);
      });
    return () => {
      cancelled = true;
      decoded?.release();
      setPhoto(null);
    };
  }, [fetcher, frostedUrl, photoId, pictureSource]);

  useEffect(() => {
    const canvas = photoCanvas.current;
    if (photo === null || canvas === null) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void import("./appBackdropPhoto")
      .then(({ drawPrinted, watchDisplayPixelRatio }) => {
        if (cancelled) return;
        const paint = () => {
          const rect = canvas.getBoundingClientRect();
          const viewport = { width: rect.width, height: rect.height };
          drawPrinted(canvas, photo.source, photo.size, viewport, resolved.effect);
        };
        paint();
        let resizeTimer: ReturnType<typeof setTimeout> | undefined;
        const schedulePaint = () => {
          if (resizeTimer !== undefined) clearTimeout(resizeTimer);
          resizeTimer = setTimeout(() => {
            resizeTimer = undefined;
            paint();
          }, 120);
        };
        const observer =
          typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedulePaint);
        observer?.observe(canvas);
        const stopPixelRatio = watchDisplayPixelRatio(paint);
        stop = () => {
          if (resizeTimer !== undefined) clearTimeout(resizeTimer);
          observer?.disconnect();
          stopPixelRatio();
        };
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [photo, resolved.effect.kind, resolved.effect.cell, resolved.effect.levels]);

  // Behind everything the ground hands the document its frost, and says how
  // much of the page lies over it. Threads and pages are not inside the ground,
  // so the stylesheet lays both where something is read (ground.css).
  const readingPage = useReadingPage();
  const [frost, setFrost] = useState<Frosted>();
  // A built-in fills the ground the way its plain picture does, and so does a
  // photo on Zen's desk, where nothing stands on a page beside it.
  const drawnStrength =
    resolved.kind !== "photo"
      ? 1
      : placement === "zen"
        ? resolved.photoOpacity
        : photoStrength(resolved.photoOpacity, photo?.light, readingPage);
  const frostsPhoto = veiled && resolved.kind !== "pixels" && resolved.kind !== "flowing";
  const hasFrost = frostsPhoto || (veiled && resolved.landscape !== undefined);
  useEffect(() => {
    if (!frostsPhoto || photo === null) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void import("./appBackdropPhoto")
      .then(({ frostPhoto }) => {
        if (cancelled) return;
        const { mode, page } = readingPage;
        stop = frostPhoto(photo, { strength: drawnStrength, page, mode }, setFrost);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [drawnStrength, frostsPhoto, photo, readingPage.mode, readingPage.page]);
  const seen = hasFrost ? frost : undefined;
  const strength = resolved.landscape?.strength ?? 1;
  const veil =
    seen === undefined
      ? readingVeil(resolved, readingPage.mode)
      : frostVeil(seen.tones, readingPage, strength);
  const frostUrl = seen?.url;
  useLayoutEffect(() => {
    if (!veiled) return;
    const { style } = document.documentElement;
    style.setProperty("--octant-ground-veil", `${String(veil)}%`);
    if (frostUrl !== undefined) style.setProperty("--octant-frost", `url("${frostUrl}")`);
    return () => {
      style.removeProperty("--octant-ground-veil");
      style.removeProperty("--octant-frost");
    };
  }, [frostUrl, veiled, veil]);

  // The panels beside the stage are glass over it, as thin as the person has it.
  const theme = usePaintedTheme();
  const extremes = seen?.extremes;
  const panels = useMemo(() => {
    const asked = sidePanelCoat(theme.mode, glass, tint);
    if (extremes !== undefined) return sidePanels(extremes, theme, asked, strength);
    // What is not read through a frost keeps the coat the stylesheet gives it.
    return asked === 100 ? SOLID_PANELS : undefined;
  }, [extremes, glass, strength, theme, tint]);
  useLayoutEffect(() => {
    if (!veiled || panels === undefined) return;
    return showSideGlass(panels, theme.mode);
  }, [panels, theme.mode, veiled]);

  const landscape = resolved.landscape;
  const filled = useRef<FilledLandscape>(undefined);
  // It moves on a start screen and a quiet Home, where nothing is read over it.
  const moves = useStageIsOpen() && veiled && resolved.backgroundAnimated;
  const moving = useRef(moves);
  const waits = useContext(SomethingWaitsContext) && placement === "shell";
  // A sample of the other scheme stands on Octant's own page for it.
  const printPage = lightScheme === (readingPage.mode === "light") ? readingPage.page : undefined;
  useEffect(() => {
    const canvas = pixelsCanvas.current;
    if (landscape === undefined || canvas === null) return;
    let cancelled = false;
    void import("./landscapePrint")
      .then(({ fillWithLandscape }) => {
        if (cancelled) return;
        filled.current = fillWithLandscape(canvas, landscape, resolved.effect, {
          dark: !lightScheme,
          waits,
          ...(printPage === undefined ? {} : { page: printPage }),
          ...(veiled ? { onFrost: setFrost } : {}),
        });
        filled.current.move(moving.current);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      filled.current?.stop();
      filled.current = undefined;
    };
  }, [
    printPage,
    veiled,
    landscape?.kind,
    landscape?.strength,
    landscape?.grey,
    lightScheme,
    waits,
    resolved.effect.cell,
    resolved.effect.levels,
  ]);
  useEffect(() => {
    moving.current = moves;
    filled.current?.move(moves);
  }, [moves]);

  const pixels = resolved.kind === "pixels";
  const scene = resolved.scene;
  useEffect(() => {
    const canvas = pixelsCanvas.current;
    if (!pixels || canvas === null) return;
    // A Picture scene draws nothing until its photo has been read.
    const printed =
      scene === "burst" || scene === "drift"
        ? { scene }
        : scene === "picture" && photo !== null
          ? { picture: { source: photo.source, size: photo.size } }
          : undefined;
    if (printed === undefined) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void import("./appBackdropPrint")
      .then(({ runPixelPrint }) => {
        if (cancelled) return;
        stop = runPixelPrint(canvas, printed, resolved.effect, resolved.backgroundAnimated);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [
    pixels,
    scene,
    photo,
    resolved.backgroundAnimated,
    resolved.effect.kind,
    resolved.effect.cell,
    resolved.effect.levels,
  ]);

  const flowing = resolved.kind === "flowing";
  useEffect(() => {
    const canvas = flowingCanvas.current;
    const root = flowingRoot.current;
    if (!flowing || canvas === null || root === null) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void import("./appBackdropFlowing")
      .then(({ runFlowingField }) => {
        if (cancelled) return;
        stop = runFlowingField(canvas, root, resolved.backgroundAnimated);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [flowing, resolved.backgroundAnimated]);

  if (!active) return null;

  const builtinUrl =
    resolved.kind === "builtin" && printedBuiltinUrl === null ? resolved.backgroundUrl : null;
  // Both pictures ride as custom properties and the stylesheet picks one by
  // the window's resolved scheme, so a theme switch swaps the ground without
  // a render. Resolve them against the document before CSS consumes them:
  // the built stylesheet lives under assets/, away from the public pictures.
  const builtinStyle =
    builtinUrl === null
      ? undefined
      : ({
          "--app-backdrop-image": `url("${new URL(builtinUrl, document.baseURI).href}")`,
          ...(resolved.backgroundLightUrl === null
            ? {}
            : {
                "--app-backdrop-image-light": `url("${new URL(resolved.backgroundLightUrl, document.baseURI).href}")`,
              }),
        } as CSSProperties);

  return (
    <div
      aria-hidden="true"
      className="app-backdrop"
      data-octant-app-backdrop={resolved.kind}
      data-placement={placement}
      {...(pixels && scene !== undefined ? { "data-scene": scene } : {})}
    >
      {builtinUrl === null ? null : (
        <div
          aria-hidden="true"
          className="app-backdrop__builtin"
          data-animated={resolved.backgroundAnimated ? "true" : "false"}
          style={builtinStyle}
        />
      )}
      {pixels ? (
        <canvas
          className={`app-backdrop__pixels${landscape === undefined ? "" : " landscape-dots"}`}
          data-animated={resolved.backgroundAnimated ? "true" : "false"}
          // A landscape sizes its canvas and its dots by itself.
          key={landscape === undefined ? "scene" : "landscape"}
          ref={pixelsCanvas}
        />
      ) : null}
      {flowing ? (
        <div
          className="app-backdrop__flowing"
          data-animated={resolved.backgroundAnimated ? "true" : "false"}
          ref={flowingRoot}
        >
          <canvas className="app-backdrop__flowing-canvas" ref={flowingCanvas} />
          <div aria-hidden="true" className="app-backdrop__flowing-fallback" />
          <div aria-hidden="true" className="app-backdrop__flowing-grain" />
        </div>
      ) : null}
      {drawnSource === null || pixels ? null : (
        <canvas
          className="app-backdrop__photo"
          data-dithered={resolved.effect.kind === "none" ? "false" : "true"}
          data-effect={resolved.effect.kind}
          data-photo-ready={photo !== null}
          ref={photoCanvas}
          style={{ opacity: drawnStrength }}
        />
      )}
    </div>
  );
}
