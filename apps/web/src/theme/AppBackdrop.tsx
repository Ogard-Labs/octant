import type { ResolvedAppBackground } from "@octant/domain";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { DEFAULT_ASCII_OPTIONS, runAsciiField, type AsciiFieldStop } from "./appBackdropAscii";
import { runFlowingField } from "./appBackdropFlowing";
import { runMovingPrint } from "./appBackdropPrint";
import {
  decodePhoto,
  drawPrinted,
  watchDisplayPixelRatio,
  type DecodedPhoto,
} from "./appBackdropPhoto";

export type BackgroundImageFetcher = (backgroundId: string) => Promise<Blob>;

/** The new-thread start screens, the only place the shell's ground answers a click. */
const START_SCREEN_SELECTOR = ".draft-thread, .work-composer-adapter, .code-composer-adapter";

/**
 * Where the ground is drawn: in the window frame, as one layer, for as long as
 * a start screen is open, masked away behind its composer and running on under
 * the sidebar, where the window's ground over it leaves a whisper; under the
 * whole shell, where there is no composer to clear and only the edges soften;
 * or under a Zen space, which fills the window edge to edge.
 */
export type AppBackdropPlacement = "welcome" | "shell" | "zen";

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
  // still frame, like a photo; left plain it stays a CSS image, which keeps
  // an animated preset moving.
  const printedBuiltinUrl =
    resolved.kind === "builtin" && resolved.effect.kind !== "none"
      ? resolved.backgroundStillUrl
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
      .then(decodePhoto)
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
    // A print set to Wave is drawn cell by cell so a click can move it; a
    // still print keeps the one-pass print below.
    if (resolved.backgroundAnimated && resolved.effect.kind !== "none") {
      return runMovingPrint(
        canvas,
        { picture: { source: photo.source, size: photo.size } },
        resolved.effect,
        true,
        wavesWithin,
      );
    }
    const paint = () => {
      const rect = canvas.getBoundingClientRect();
      const viewport = { width: rect.width, height: rect.height };
      drawPrinted(canvas, photo.source, photo.size, viewport, resolved.effect);
    };
    paint();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(paint);
    observer?.observe(canvas);
    const stopPixelRatio = watchDisplayPixelRatio(paint);
    return () => {
      observer?.disconnect();
      stopPixelRatio();
    };
  }, [
    photo,
    resolved.backgroundAnimated,
    resolved.effect.kind,
    resolved.effect.cell,
    resolved.effect.levels,
    wavesWithin,
  ]);

  const characters = resolved.kind === "characters";
  // The field reads its set, density and speed each frame, so editing them
  // changes the running field instead of restarting it.
  const characterOptions = useRef(DEFAULT_ASCII_OPTIONS);
  characterOptions.current =
    resolved.characters === undefined
      ? DEFAULT_ASCII_OPTIONS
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
    const stop = runAsciiField(
      canvas,
      resolved.backgroundAnimated,
      wavesWithin,
      () => characterOptions.current,
    );
    asciiField.current = stop;
    return () => {
      asciiField.current = undefined;
      stop();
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
    return runMovingPrint(
      canvas,
      printed,
      resolved.effect,
      resolved.backgroundAnimated,
      wavesWithin,
    );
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
    return runFlowingField(canvas, root, resolved.backgroundAnimated);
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
