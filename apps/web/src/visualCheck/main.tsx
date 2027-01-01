// The app itself first, only for the order of its sheets: the ones it starts
// with stand before every sheet a page brings, as they do in the app. With the
// scenes first a page's rule lost here to an older one of the same weight, and
// the pictures showed what nobody sees.
import "../App";
import { DEFAULT_THEME_SETTINGS, type ThemeSettings } from "@octant/contracts/theme";
import { GEIST_UI_FAMILY } from "@octant/theme";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { followInputModality } from "../lib/inputModality";
import { ProjectMarkLooksContext } from "../projects/ProjectIcon";
import { projectMarkLooks } from "../projects/projectMarkLook";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import { ThemeTypographyProvider } from "../theme/TypographyProvider";
import { IconDefaults } from "../ui/IconDefaults";
import { SCENE_PROJECTS } from "./fixtures";
import { SCENES, sceneById } from "./scenes";
import "../styles.css";
import "../styles/canvas-forms.css";
import "../styles/canvas-design-player.css";
import "../styles/canvas-inline.css";
import "../styles/files-viewer.css";
import "../styles/checkout-workspace.css";
import "../styles/thread-goal.css";
import "../styles/thread-plan.css";
import "../styles/ship-panel.css";
import "../styles/browser-feedback.css";
import "../styles/local-servers.css";
import "../linkedThread/parallel-runs.css";
import "../styles/unified-diff.css";
import "../styles/work-list.css";
import "../styles/github.css";
import "../styles/linear-issues.css";
import "../styles/preview.css";
import "../styles/inbox.css";
import "../styles/review.css";
import "../styles/debug.css";
import "../styles/canvas-dashboard.css";
import "../styles/remote-pairing.css";
import "../styles/remote-shell.css";
import "../styles/artifacts.css";
import "../styles/checkout-overview.css";
import "../styles/memory-project-overview.css";
import "../styles/project-memory.css";
import "../styles/folder-overview.css";
import "../styles/project-overview.css";
import "../styles/board.css";
import "../styles/provider-settings.css";
import "../styles/shell.css";
import "../styles/dock.css";
import "../styles/panels.css";
import "../styles/environment.css";
import "../styles/thread-move-computer.css";
import "../styles/settings.css";
// The shared component/material layer loads last, as it does in the app.
import "../styles/zen.css";
import "../styles/browser-workspace.css";
import "../styles/folder-picker.css";
import "../context/context.css";
import "../context/context-health-warning.css";
import "../styles/components.css";
import "../styles/thread-search.css";
import "./visualCheck.css";

/**
 * The visual check's page: one named scene at a time, drawn by the real
 * components under the shipped stylesheets and theme tokens, with no host
 * behind it. Development only; see `visual-check.html`. The check reads
 * `data-visual-ready` on the root element and screenshots once it is set.
 */
/**
 * Nothing moves, blinks or fades in a picture, so two runs of the same code
 * draw the same one. Injected here rather than written in the stylesheet,
 * where `ui:check` keeps `!important` out of product CSS.
 */
const STILL = `*, *::before, *::after {
  animation: none !important;
  transition: none !important;
  scroll-behavior: auto !important;
  caret-color: transparent !important;
}`;

/**
 * The bundled faces, asked for by name: a face nothing has used yet is not
 * loaded, and `document.fonts.ready` would not wait for it. `load` of a family
 * nobody declared resolves to no faces, and `check` then says true, so a broken
 * font import must be caught here.
 */
async function loadBundledFaces(): Promise<void> {
  for (const font of [
    "400 14px 'Geist Variable'",
    "500 14px 'Geist Variable'",
    "600 14px 'Geist Variable'",
    "400 13px 'Geist Mono Variable'",
  ]) {
    const faces = await document.fonts.load(font);
    if (faces.length === 0 || faces.some((face) => face.status !== "loaded"))
      throw new Error(`The bundled face for ${font} did not load.`);
  }
}

/**
 * Every file's mark on the screen, drawn. Their shapes come from one file that
 * loads on demand, and a mark measures nothing until it has, or if the file
 * does not hold it.
 */
async function fileMarksDrawn(): Promise<void> {
  const deadline = performance.now() + 10_000;
  const blank = () =>
    [...document.querySelectorAll<SVGSVGElement>("svg[data-file-mark]")].find(
      (mark) => mark.getClientRects().length > 0 && mark.getBBox().width === 0,
    );
  for (let mark = blank(); mark !== undefined; mark = blank()) {
    if (performance.now() > deadline)
      throw new Error(`The file mark "${mark.dataset.fileMark ?? ""}" was never drawn.`);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

/**
 * The events a mouse press and release at an element's centre send, in
 * order. A shape inside an SVG has no `click()`, and a board such as the
 * whiteboard picks what is under the pointer as it is pressed.
 */
function press(target: Element): void {
  const box = target.getBoundingClientRect();
  const at = {
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 0,
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };
  const pointer = { ...at, pointerId: 1, pointerType: "mouse", isPrimary: true };
  target.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
  target.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
  target.dispatchEvent(new PointerEvent("pointerup", pointer));
  target.dispatchEvent(new MouseEvent("mouseup", at));
  target.dispatchEvent(new MouseEvent("click", at));
}

const SCENE_LOOKS = projectMarkLooks(SCENE_PROJECTS);

function Scene(props: { readonly id: string; readonly scheme: "light" | "dark" }) {
  const scene = sceneById(props.id);
  useEffect(() => {
    let cancelled = false;
    const finish = async () => {
      await loadBundledFaces();
      await document.fonts.ready;
      await scene?.settled?.();
      // Let effects, popups and polled fixtures settle before the picture.
      for (let frame = 0; frame < 3; frame += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      // StrictMode runs this effect twice; only the live run may click.
      if (cancelled) return;
      if (scene?.scrollTo !== undefined) {
        const target = document.querySelector<HTMLElement>(scene.scrollTo);
        if (target === null) throw new Error(`Scene ${props.id} has no ${scene.scrollTo}.`);
        target.scrollIntoView({ block: "center" });
      }
      if (scene?.open !== undefined) {
        const trigger = document.querySelector(scene.open);
        if (trigger === null) throw new Error(`Scene ${props.id} has no ${scene.open} to open.`);
        // A person opens these with the pointer, whose press records the
        // modality (inputModality.ts). A scripted click presses nothing, so
        // the menu's first row drew the keyboard edge the app never shows
        // a pointer-opened menu (mode-picker, 2026-11-29).
        document.documentElement.dataset.octantInput = "pointer";
        if (trigger instanceof HTMLElement) trigger.click();
        else press(trigger);
        for (let frame = 0; frame < 4; frame += 1) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
      }
      if (scene?.waitFor !== undefined) {
        const waitFor = scene.waitFor;
        const deadline = performance.now() + 10_000;
        while (document.querySelector(waitFor) === null) {
          if (performance.now() > deadline)
            throw new Error(`Scene ${props.id} never drew ${waitFor}.`);
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        if (cancelled) return;
      }
      if (scene?.hover !== undefined) {
        const target = document.querySelector<HTMLElement>(scene.hover);
        if (target === null) throw new Error(`Scene ${props.id} has no ${scene.hover} to hover.`);
        // The events a mouse arriving over the control sends, in order, at its
        // centre: the tooltip opens on them after its delay, as it would under
        // a real pointer, with no focus ring drawn.
        const box = target.getBoundingClientRect();
        const at = {
          bubbles: true,
          clientX: box.left + box.width / 2,
          clientY: box.top + box.height / 2,
        };
        for (const type of ["pointerover", "pointerenter", "pointermove"])
          target.dispatchEvent(new PointerEvent(type, { ...at, pointerType: "mouse" }));
        for (const type of ["mouseover", "mouseenter", "mousemove"])
          target.dispatchEvent(new MouseEvent(type, at));
        // Past the tooltip's half-second delay, and a few frames to place it.
        await new Promise<void>((resolve) => setTimeout(resolve, 700));
        for (let frame = 0; frame < 4; frame += 1) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        if (cancelled) return;
      }
      await fileMarksDrawn();
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      if (!cancelled) document.documentElement.dataset.visualReady = "true";
    };
    void finish();
    return () => {
      cancelled = true;
    };
  }, [props.id, scene]);
  if (scene === undefined) {
    return <p>{`Unknown scene "${props.id}". Scenes: ${SCENES.map((s) => s.id).join(", ")}`}</p>;
  }
  const plain: ThemeSettings = {
    ...DEFAULT_THEME_SETTINGS,
    mode: props.scheme,
    // The plain ground: no glass washes and no background picture.
    reducedTransparency: true,
    // The platform face differs by system, so the picture is drawn in the
    // bundled Geist, the face Appearance offers, and looks the same everywhere.
    typography: {
      ...DEFAULT_THEME_SETTINGS.typography,
      ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, family: GEIST_UI_FAMILY },
    },
  };
  const settings = scene.theme?.(plain) ?? plain;
  return (
    <ThemeSettingsProvider rememberMode={false} settings={settings}>
      <style>{STILL}</style>
      <IconDefaults>
        <ThemeTypographyProvider typography={settings.typography}>
          <div
            className={
              scene.desktop === "glass" ? "visual-check visual-check--desktop" : "visual-check"
            }
          >
            <ProjectMarkLooksContext.Provider value={SCENE_LOOKS}>
              {scene.render(settings)}
            </ProjectMarkLooksContext.Provider>
          </div>
        </ThemeTypographyProvider>
      </IconDefaults>
    </ThemeSettingsProvider>
  );
}

/**
 * The lazily loaded parts scenes draw, fetched before anything mounts. The
 * draft stash registers its actions once its chunk arrives, and that turns
 * the box's + from a button into a menu; on a loaded CI runner the chunk came
 * after the picture, and a ground scene drew the plain button (2026-12-05).
 * The plan usage ring round the rail's face came late the same way, and ground
 * scenes drew the face without it (2026-12-10). Once these modules are loaded,
 * React's lazy resolves them at once, well inside the frames the scene waits.
 */
function loadLazyParts(): Promise<unknown> {
  return Promise.all([
    import("../composer/ComposerStashActions"),
    import("../context/ComposerContextMeter"),
    import("../usage/RailUsageRing"),
  ]);
}

/**
 * A fixed stand-in for `Math.random` (mulberry32), so a scene that asks for it
 * draws the same random choices on every run.
 */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// Reached only through the dev server's `visual-check.html`, which the
// production build does not take as an input; this guard keeps the module
// inert if a bundler ever reaches it anyway.
if (import.meta.env.DEV) {
  const root = document.getElementById("root");
  if (!root) throw new Error("Octant root element is missing");
  const query = new URLSearchParams(window.location.search);
  const id = query.get("scene") ?? "";
  const scene = sceneById(id);
  if (scene?.seededRandom === true) Math.random = seededRandom(20_260_818);
  // What the desktop app writes on the root: that a native host holds the
  // window, and, once the host reports its glass applied, that too. The
  // shell's glass rules key off these and nothing else.
  if (scene?.desktop !== undefined) {
    document.documentElement.dataset.octantNativeHost = "true";
    document.documentElement.dataset.octantDesktopWindow = "true";
  }
  if (scene?.desktop === "glass") document.documentElement.dataset.octantHostVibrancy = "active";
  followInputModality();
  // The faces load before anything mounts. The terminal measures its
  // characters once, as it opens, so a monospace face still loading set its
  // rows' spacing from a fallback: terminal-pane-dark-760 differed only in its
  // line height, now and then (2026-11-29). A face that fails to load is
  // reported by the scene's own check above, and a part that fails to load by
  // the component that loads it again.
  void Promise.all([
    loadBundledFaces().catch(() => undefined),
    loadLazyParts().catch(() => undefined),
  ]).then(() =>
    createRoot(root).render(
      <StrictMode>
        <Scene id={id} scheme={query.get("scheme") === "light" ? "light" : "dark"} />
      </StrictMode>,
    ),
  );
}
