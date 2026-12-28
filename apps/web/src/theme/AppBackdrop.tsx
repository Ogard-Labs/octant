import type { ResolvedAppBackground } from "@octant/domain";
import { DEFAULT_CHARACTER_LEVEL, DEFAULT_CHARACTER_SET } from "@octant/domain/theme-policy";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { AsciiFieldOptions, AsciiFieldStop } from "./appBackdropAscii";
import type { DecodedPhoto } from "./appBackdropPhoto";
import { readingVeil, type PictureTones } from "./readingVeil";
import { useReadingPage } from "./ThemeSettingsProvider";
import { useLightScheme } from "./useLightScheme";

const FALLBACK_ASCII_OPTIONS: AsciiFieldOptions = {
  characterSet: DEFAULT_CHARACTER_SET,
  density: DEFAULT_CHARACTER_LEVEL,
  speed: DEFAULT_CHARACTER_LEVEL,
  pattern: "cycle",
};

export type BackgroundImageFetcher = (backgroundId: string) => Promise<Blob>;

/** The new-thread start screens, the only place the shell's ground answers a click. */
const START_SCREEN_SELECTOR = ".draft-thread, .folder-composer-adapter, .checkout-composer-adapter";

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
}

export function AppBackdrop({ resolved, fetcher, placement }: AppBackdropProps) {
  const photoCanvas = useRef<HTMLCanvasElement>(null);
  const charactersCanvas = useRef<HTMLCanvasElement>(null);
  const pixelsCanvas = useRef<HTMLCanvasElement>(null);
  const flowingRoot = useRef<HTMLDivElement>(null);
  const flowingCanvas = useRef<HTMLCanvasElement>(null);
  const wavesWithin =
    placement === "shell"
      ? START_SCREEN_SELECTOR
      : placement === "welcome"
        ? ".welcome-stage"
        : undefined;
  const [photo, setPhoto] = useState<DecodedPhoto | null>(null);
  const active = resolved.kind !== "none";
  // The pixel ground's Picture scene reads its photo the same way a photo
  // ground does, and prints it in two tones on its own canvas.
  const photoId =
    resolved.kind === "photo" || resolved.kind === "pixels" ? resolved.backgroundId : null;
  // A built-in printed through an effect is drawn on the canvas from its
  // still frame, like a photo, or from its light print in a light window; left
  // plain it stays a CSS image, which keeps an animated preset moving.
  const lightScheme = useLightScheme();
  const printedBuiltinUrl =
    resolved.kind === "builtin" && resolved.effect.kind !== "none"
      ? ((lightScheme ? resolved.backgroundLightUrl : null) ?? resolved.backgroundStillUrl)
      : null;
  const pictureSource = photoId ?? printedBuiltinUrl;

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
        const { decodePhoto } = await import("./appBackdropPhoto");
        return decodePhoto(blob);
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
  }, [fetcher, photoId, pictureSource]);

  useEffect(() => {
    const canvas = photoCanvas.current;
    if (photo === null || canvas === null) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    // A print set to Wave is drawn cell by cell so a click can move it; a
    // still print keeps the one-pass print below.
    if (resolved.backgroundAnimated && resolved.effect.kind !== "none") {
      void import("./appBackdropPrint")
        .then(({ runMovingPrint }) => {
          if (cancelled) return;
          stop = runMovingPrint(
            canvas,
            { picture: { source: photo.source, size: photo.size } },
            resolved.effect,
            true,
            wavesWithin,
          );
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
        stop?.();
      };
    }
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
  }, [
    photo,
    resolved.backgroundAnimated,
    resolved.effect.kind,
    resolved.effect.cell,
    resolved.effect.levels,
    wavesWithin,
  ]);

  // Behind everything the ground says how thick a veil it is read under. Threads
  // and pages are not inside the ground, so the document carries the answer to
  // the stylesheet (shell.css).
  const [tones, setTones] = useState<PictureTones>();
  const veiled = placement === "shell" && active;
  useEffect(() => {
    if (!veiled || photo === null) return;
    let cancelled = false;
    void import("./appBackdropPhoto")
      .then(({ pictureTones }) => {
        if (!cancelled) setTones(pictureTones(photo.source, photo.size, resolved.effect));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      setTones(undefined);
    };
  }, [photo, veiled, resolved.effect.kind, resolved.effect.cell, resolved.effect.levels]);
  const veil = readingVeil(resolved, useReadingPage(), tones);
  useLayoutEffect(() => {
    if (!veiled) return;
    const { style } = document.documentElement;
    style.setProperty("--octant-ground-veil", `${String(veil)}%`);
    return () => {
      style.removeProperty("--octant-ground-veil");
    };
  }, [veiled, veil]);

  const characters = resolved.kind === "characters";
  // The field reads its set, density and speed each frame, so editing them
  // changes the running field instead of restarting it.
  const characterOptions = useRef<AsciiFieldOptions>(FALLBACK_ASCII_OPTIONS);
  characterOptions.current =
    resolved.characters === undefined
      ? FALLBACK_ASCII_OPTIONS
      : {
          characterSet: resolved.characters.characterSet,
          density: resolved.characters.density,
          speed: resolved.characters.speed,
          pattern: resolved.characters.pattern,
        };
  const asciiField = useRef<AsciiFieldStop | undefined>(undefined);
  useEffect(() => {
    const canvas = charactersCanvas.current;
    if (!characters || canvas === null) return;
    let cancelled = false;
    let stop: AsciiFieldStop | undefined;
    void import("./appBackdropAscii")
      .then(({ runAsciiField }) => {
        if (cancelled) return;
        stop = runAsciiField(
          canvas,
          resolved.backgroundAnimated,
          wavesWithin,
          () => characterOptions.current,
        );
        asciiField.current = stop;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      asciiField.current = undefined;
      stop?.();
    };
  }, [characters, wavesWithin, resolved.backgroundAnimated]);
  // A still field draws one frame, so it draws that frame again in place when
  // what it draws changes; its glyphs are not rebuilt.
  const characterSet = resolved.characters?.characterSet;
  const characterDensity = resolved.characters?.density;
  const characterPattern = resolved.characters?.pattern;
  useEffect(() => {
    asciiField.current?.redraw();
  }, [characterSet, characterDensity, characterPattern]);

  const pixels = resolved.kind === "pixels";
  const scene = resolved.scene;
  useEffect(() => {
    const canvas = pixelsCanvas.current;
    if (!pixels || canvas === null) return;
    // A Picture scene draws nothing until its photo has been read.
    const printed =
      scene === "picture"
        ? photo === null
          ? undefined
          : { picture: { source: photo.source, size: photo.size }, twoTone: true }
        : scene === undefined
          ? undefined
          : { scene };
    if (printed === undefined) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void import("./appBackdropPrint")
      .then(({ runMovingPrint }) => {
        if (cancelled) return;
        stop = runMovingPrint(
          canvas,
          printed,
          resolved.effect,
          resolved.backgroundAnimated,
          wavesWithin,
        );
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
    wavesWithin,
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
      // The pixel ground's scene, so a surface over it can tell Ridges, whose
      // bands keep their strength behind the start screen's column.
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
      {characters ? (
        <canvas
          className="app-backdrop__characters"
          data-animated={resolved.backgroundAnimated ? "true" : "false"}
          ref={charactersCanvas}
        />
      ) : null}
      {pixels ? (
        <canvas
          className="app-backdrop__pixels"
          data-animated={resolved.backgroundAnimated ? "true" : "false"}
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
      {pictureSource === null || pixels ? null : (
        <canvas
          className="app-backdrop__photo"
          data-dithered={resolved.effect.kind === "none" ? "false" : "true"}
          data-effect={resolved.effect.kind}
          data-photo-ready={photo !== null}
          ref={photoCanvas}
          // A photo sits under the page at its own strength; a built-in fills
          // the ground the way its plain CSS image does.
          style={{ opacity: photoId === null ? 1 : resolved.photoOpacity }}
        />
      )}
    </div>
  );
}
