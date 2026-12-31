import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  CANVAS_DESIGN_BRIDGE_CHANNEL,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasDefinition,
  type CanvasDesignBlock,
  type CanvasFrameTheme,
} from "@octant/contracts/canvas";
import {
  designFrameEntrances,
  readDesignFrameLayers,
  redrawDesignComponentInstances,
} from "@octant/domain";
import { useCallback, useState, type ReactNode } from "react";
import { DesignBlock } from "../canvas/blocks/DesignBlock";
import { designDocument } from "../canvas/blocks/designDocument";
import type { DesignRunRuntime } from "../canvas/blocks/designRunningFrame";
import { CanvasDocument } from "../canvas/CanvasDocument";
import type { TabCapturePort } from "../canvas/tabRecording";
import { TabCaptureContext } from "../canvas/TabRecordControls";
import { folderlessProvenance } from "../canvas/test-fixtures";
import { DesignArtboard, type StudioPrototypeConnect } from "../canvas/studio/DesignArtboard";
import { computeFitView, DesignStudio } from "../canvas/studio/DesignStudio";
import { DesignStudioHostContext, type DesignStudioHost } from "../canvas/studio/designStudioHost";
import { StudioExploreDialog, StudioPhoneDialog } from "../canvas/studio/StudioAgentDialogs";
import { StudioAskBar } from "../canvas/studio/StudioAskBar";
import {
  StudioAssetsPanel,
  StudioPrototypePanel,
  StudioSidePanel,
} from "../canvas/studio/StudioSidePanels";
import { studioExportFrames } from "../canvas/studio/studioExportFrames";
import { studioLayerCalled } from "../canvas/studio/studioLayerRole";
import type { StudioMark, StudioPick } from "../canvas/studio/studioTypes";
import { decodeCanvasExportOfferList } from "@octant/contracts/canvas-export";
import { CanvasExportPanel } from "../canvas/CanvasExportPanel";
import type { CanvasPrototypeOpenRequest } from "../shell/hostBridge";
import { OctantDialog } from "../ui/base/OctantDialog";
import ChoosePhone from "../continuity/ChoosePhone";
import {
  DESIGN_RECORDING_SCENE,
  DESIGN_STUDIO_AGENT_MENU_SCENE,
  DESIGN_STUDIO_EXPORT_FRAMES_SCENE,
  DESIGN_STUDIO_HANDOFF_MENU_SCENE,
  DESIGN_STUDIO_ASK_SCENE,
  DESIGN_STUDIO_ASSETS_SCENE,
  DESIGN_STUDIO_COMPONENTS_SCENE,
  DESIGN_STUDIO_CONNECT_SCENE,
  DESIGN_STUDIO_EXPANDED_SCENE,
  DESIGN_STUDIO_EXPLORE_SCENE,
  DESIGN_STUDIO_PHONE_SCENE,
  DESIGN_STUDIO_RESPONSIVE_SCENE,
  DESIGN_STUDIO_RUN_SCENE,
  DESIGN_STUDIO_SEND_TO_PHONE_SCENE,
  DESIGN_STUDIO_TRANSITION_SCENE,
  FLOW_BOARD_LINK_MOTION_SCENE,
  FLOW_BOARD_LINKING_SCENE,
  FLOW_PLAY_RECORD_OFF_SCENE,
  FLOW_PLAY_RECORD_SCENE,
} from "./designStudioSceneList";
import { modelPickerGroups } from "./fixtures";
import { RUNNING_PAGE_HEARTBEAT } from "./runningPageStub";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;
const sent = async () => ({ status: "sent" as const });

const LANDING = `<main data-octant-id="root" class="oct-page"><section data-octant-id="hero" class="oct-section oct-hero"><h1 data-octant-id="headline" class="oct-hero__title">Plan the trip together</h1><p data-octant-id="lede" class="oct-lede">One shared plan, every booking in it, and nobody left out of the chat.</p><div data-octant-id="actions" class="oct-hero__actions"><a data-octant-id="cta" class="oct-button oct-button--primary" href="#pricing">Start a plan</a><span data-octant-id="more" class="oct-button">See how it works</span></div></section><section data-octant-id="features" class="oct-section"><div data-octant-id="grid" class="oct-features"><div data-octant-id="f1" class="oct-feature"><h3 class="oct-feature__title">Shared</h3><p>Everyone edits one plan.</p></div><div data-octant-id="f2" class="oct-feature"><h3 class="oct-feature__title">Booked</h3><p>Tickets live beside the day.</p></div><div data-octant-id="f3" class="oct-feature"><h3 class="oct-feature__title">Calm</h3><p>One place for every change.</p></div></div></section></main>`;

/** The page's own margins, as a real design sets them, so no text meets the frame's edge. */
const PAGE_STYLES = ".oct-page { padding-inline: max(var(--oct-space-6), 5vw); }";

const PRICING = `<main data-octant-id="root" class="oct-page"><section data-octant-id="plans" class="oct-section"><div data-octant-id="pricing" class="oct-pricing"><div class="oct-plan"><h3>Trip</h3><div class="oct-plan__price">Free</div><p>One trip at a time.</p></div><div class="oct-plan oct-plan--featured"><h3>Group</h3><div class="oct-plan__price">$6</div><p>Per trip, everyone included.</p></div></div></section></main>`;

function block(extra: Record<string, unknown> = {}): CanvasDesignBlock {
  const decoded = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "trip-site",
    kind: "design",
    title: "Trip planner site",
    size: "desktop",
    theme: "workspace",
    frames: [
      {
        frameId: "landing",
        title: "Landing",
        customSize: { width: 1200, height: 760 },
        html: LANDING,
      },
      {
        frameId: "pricing",
        title: "Pricing",
        customSize: { width: 1200, height: 760 },
        html: PRICING,
      },
    ],
    styles: PAGE_STYLES,
    ...extra,
  });
  if (decoded.kind !== "design") throw new Error("Expected a design block.");
  return decoded;
}

const HOST: DesignStudioHost = {
  pages: {
    list: [
      { blockId: "trip-site", title: "Trip planner site", runsScript: false },
      { blockId: "trip-app", title: "Trip planner app", runsScript: true },
    ],
    activeBlockId: "trip-site",
    onSelect: noop,
    onAdd: noop,
  },
  ask: sent,
  critique: sent,
  explore: { providerGroups: [], start: sent },
  startFrom: sent,
  generateImage: sent,
  buildInCode: noop,
  phoneLink: "octant://hosts/studio/threads/work/00000000-0000-4000-8000-000000000901",
  sendToPhone: noop,
  exportFrames: noop,
  copyFrame: async () => "Copied Landing as a PNG.",
};

/** Two phones paired with this computer, as the host lists them to a window. */
const PAIRED_PHONES = {
  baseUrl: "http://127.0.0.1",
  windowCapability: "visual-check",
  fetch: async () =>
    Response.json([
      { deviceId: "00000000-0000-4000-8000-000000000921", name: "Work phone" },
      { deviceId: "00000000-0000-4000-8000-000000000922", name: "Tablet" },
    ]),
};

/** A folder that takes pictures, and a destination that takes text alone. */
const EXPORT_OFFERS = decodeCanvasExportOfferList({
  schemaVersion: 1,
  kind: "canvas-export-offers",
  canvasId: "00000000-0000-4000-8000-000000000911",
  versionId: "00000000-0000-4000-8000-000000000912",
  sequence: 4,
  targets: [
    {
      targetId: "folder-on-this-mac",
      label: "A folder on this computer",
      formats: ["markdown", "html", "png", "pdf"],
      status: "ready",
    },
    { targetId: "gist", label: "GitHub gist", formats: ["markdown"], status: "ready" },
  ],
});

/** The landing and pricing frames, as Studio hands them to Export. */
const EXPORT_FRAMES = studioExportFrames(
  decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Trip planner",
    provenance: folderlessProvenance,
    sourceManifest: [],
    blocks: [block()],
  }),
  { blockId: "trip-site", frameIds: ["landing", "pricing"] },
);

/** Export as Studio opens it on two chosen frames. */
function ExportFramesScene() {
  return (
    <OctantDialog
      className="canvas-workspace-tab__share-dialog"
      describedBy="canvas-export-description"
      label="Export artifact"
      labelledBy="canvas-export-title"
      onClose={noop}
      open
    >
      <CanvasExportPanel
        {...(EXPORT_FRAMES === undefined ? {} : { frames: EXPORT_FRAMES })}
        offers={EXPORT_OFFERS}
        onClose={noop}
        onDecide={async () => ({ kind: "denied", message: "Not exported." }) as never}
        onPrepare={async () =>
          ({ kind: "refused", code: "unavailable", message: "Not prepared." }) as never
        }
      />
    </OctantDialog>
  );
}

function StudioScene(props: { readonly block?: CanvasDesignBlock; readonly runView?: ReactNode }) {
  return (
    <div className="visual-check__tool">
      <DesignStudioHostContext.Provider value={HOST}>
        <DesignStudio
          assetUrls={new Map()}
          block={props.block ?? block()}
          mode="inline"
          onUpdateBlock={noop}
          {...(props.runView === undefined ? {} : { runView: props.runView })}
        />
      </DesignStudioHostContext.Provider>
    </div>
  );
}

/** The expanded studio on two frames of an unthemed design with a dark ground, on the board. */
function ExpandedScene() {
  return (
    <div className="visual-check__tool">
      <DesignStudioHostContext.Provider value={HOST}>
        <DesignStudio
          assetUrls={new Map()}
          block={DARK_DESIGN}
          canUndo
          mode="dialog"
          onClose={noop}
          onPlay={noop}
          onUndo={noop}
          onUpdateBlock={noop}
        />
      </DesignStudioHostContext.Provider>
    </div>
  );
}

/** The whole of a brand's own page: unthemed, a design has none of the app's classes. */
const DARK_STYLES = `
  html, body { background: black; }
  body { color: white; font: 18px/1.5 sans-serif; }
  .oct-page { padding: 96px 80px; }
  .oct-section + .oct-section { margin-top: 72px; }
  h1, h3, p { margin: 0; }
  .oct-hero__title { font-size: 56px; line-height: 1.1; }
  .oct-lede { margin-top: 20px; font-size: 22px; color: silver; }
  .oct-hero__actions { display: flex; gap: 16px; margin-top: 32px; }
  .oct-button { padding: 12px 20px; border: 1px solid gray; border-radius: 8px; color: white; text-decoration: none; }
  .oct-button--primary { border-color: white; background: white; color: black; }
  .oct-features, .oct-pricing { display: flex; gap: 32px; }
  .oct-feature, .oct-plan { flex: 1; padding-top: 16px; border-top: 1px solid gray; }
  .oct-feature p, .oct-plan p { margin-top: 8px; color: silver; }
  .oct-plan__price { margin-top: 8px; font-size: 40px; }
`;

const DARK_DESIGN = block({
  title: "Trip planner site for the autumn launch",
  theme: "none",
  styles: DARK_STYLES,
});

/** The open landing page's layers, as Studio reads them. */
function landingLayers(design: CanvasDesignBlock) {
  return readDesignFrameLayers(
    design.frames.find((frame) => String(frame.frameId) === "landing")?.html ?? "",
  );
}

const LANDING_SIZE = { width: 1200, height: 760 } as const;
const ASK_DESIGN = block();
const ASK_LAYERS = new Map(
  ASK_DESIGN.frames.map((frame) => [String(frame.frameId), readDesignFrameLayers(frame.html)]),
);
const NO_ASSET_URLS: ReadonlyMap<string, string> = new Map();

/** The headline picked as a layer and the feature row drawn round as a region. */
const ASK_PICKS: ReadonlyArray<StudioPick> = [
  { kind: "layer", frameId: "landing", layerId: "headline" },
  {
    kind: "region",
    frameId: "landing",
    rect: { left: 44, top: 296, width: 1112, height: 112 },
    layerIds: ["grid"],
  },
];

/** An arrow drawn at the page's first button. */
const ASK_MARKS: ReadonlyArray<StudioMark> = [
  {
    markId: "arrow",
    frameId: "landing",
    kind: "arrow",
    points: [
      { x: 300, y: 262 },
      { x: 188, y: 216 },
    ],
    layerIds: ["cta"],
  },
];

/**
 * The Ask bar as it stands over the artboard once a layer, a region, and a
 * mark are picked, each drawn on the frame it points at.
 */
function AskScene() {
  const [view, setView] = useState(() => computeFitView(undefined, LANDING_SIZE));
  const fit = useCallback(
    (size: { readonly width: number; readonly height: number }) =>
      setView(computeFitView(size, LANDING_SIZE)),
    [],
  );
  return (
    <div className="visual-check__tool">
      <div className="design-studio design-studio--inline" data-testid="design-studio">
        <div className="design-studio__workspace">
          <div className="design-studio__center">
            <DesignArtboard
              assetUrls={NO_ASSET_URLS}
              block={ASK_DESIGN}
              markKind="arrow"
              marks={ASK_MARKS}
              onCommitInlineText={noop}
              onHoverLayer={noop}
              onInsertElementAt={noop}
              onPanChange={noop}
              onResizeLayer={noop}
              onSelect={noop}
              onViewportSize={fit}
              onZoomChange={noop}
              pan={view.pan}
              picks={ASK_PICKS}
              selection={{ frameId: "landing" }}
              tool="mark"
              zoom={view.zoom}
            />
            <StudioAskBar
              frameTitle={(frameId) => (frameId === "landing" ? "Landing" : "Pricing")}
              layerOf={(frameId, layerId) =>
                ASK_LAYERS.get(frameId)?.find((layer) => layer.id === layerId)
              }
              markKind="arrow"
              marks={ASK_MARKS}
              onClearMarks={noop}
              onClose={noop}
              onRemovePick={noop}
              onSend={sent}
              onSetMarkKind={noop}
              onSetTool={noop}
              picks={ASK_PICKS}
              tool="mark"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Two frames small enough to sit side by side, as Prototype links between them. */
const PROTOTYPE_SIZE = { width: 880, height: 560 } as const;
/** Both frames and the gap the artboard keeps between them. */
const PROTOTYPE_STAGE = { width: PROTOTYPE_SIZE.width * 2 + 48, height: PROTOTYPE_SIZE.height };

function prototypeDesign(landing: string): CanvasDesignBlock {
  return block({
    frames: [
      { frameId: "landing", title: "Landing", customSize: PROTOTYPE_SIZE, html: landing },
      { frameId: "pricing", title: "Pricing", customSize: PROTOTYPE_SIZE, html: PRICING },
    ],
  });
}

/** The landing page's button, unlinked, as a link is drawn from it. */
const CONNECT_DESIGN = prototypeDesign(LANDING.replace(' href="#pricing"', ""));
/** The landing page's button linked to Pricing, which it pushes in. */
const TRANSITION_DESIGN = prototypeDesign(
  LANDING.replace('href="#pricing"', 'href="#pricing" data-octant-transition="push"'),
);

/**
 * The artboard with Prototype open and the page's button selected: its link
 * handle, and the motion each frame is entered with on its caption. A side
 * panel, when given, stands beside it as Studio places it.
 */
function PrototypeScene(props: { readonly design: CanvasDesignBlock; readonly panel?: ReactNode }) {
  const [view, setView] = useState(() => computeFitView(undefined, PROTOTYPE_STAGE));
  const fit = useCallback(
    (size: { readonly width: number; readonly height: number }) =>
      setView(computeFitView(size, PROTOTYPE_STAGE)),
    [],
  );
  const [prototype] = useState<StudioPrototypeConnect>(() => ({
    entrances: designFrameEntrances(
      props.design.frames.map((frame) => ({ frameId: String(frame.frameId), html: frame.html })),
    ),
    onLink: noop,
    calledLayer: (layerId) =>
      studioLayerCalled(
        landingLayers(props.design).find((layer) => layer.id === layerId),
        layerId,
      ),
  }));
  return (
    <div className="visual-check__tool">
      <div className="design-studio design-studio--inline" data-testid="design-studio">
        <div className="design-studio__workspace">
          <div className="design-studio__center">
            <DesignArtboard
              assetUrls={NO_ASSET_URLS}
              block={props.design}
              onCommitInlineText={noop}
              onHoverLayer={noop}
              onInsertElementAt={noop}
              onPanChange={noop}
              onResizeLayer={noop}
              onSelect={noop}
              onViewportSize={fit}
              onZoomChange={noop}
              pan={view.pan}
              prototype={prototype}
              selection={{ frameId: "landing", layerId: "cta" }}
              tool="select"
              zoom={view.zoom}
            />
          </div>
          {props.panel}
        </div>
      </div>
    </div>
  );
}

/** The landing page with its features and button placed as instances of the design's components. */
function withComponents(): CanvasDesignBlock {
  const placed = LANDING.replace(
    /<div data-octant-id="(f\d)" class="oct-feature">/g,
    '<div data-octant-id="$1" data-octant-component="feature" class="oct-feature">',
  ).replace('<a data-octant-id="cta"', '<a data-octant-id="cta" data-octant-component="button"');
  return redrawDesignComponentInstances(
    block({
      frames: [
        {
          frameId: "landing",
          title: "Landing",
          customSize: { width: 1200, height: 760 },
          html: placed,
        },
      ],
      components: [
        {
          componentId: "feature",
          name: "Feature",
          html: '<div class="oct-feature"><h3 class="oct-feature__title" data-octant-slot="title">Shared</h3><p data-octant-slot="body">Everyone edits one plan.</p></div>',
          exposes: ["background-color", "color"],
        },
        {
          componentId: "button",
          name: "Button",
          html: '<a class="oct-button oct-button--primary" href="#pricing">Start a plan</a>',
        },
      ],
    }),
  );
}

function ComponentsScene() {
  return (
    <div className="visual-check__tool">
      <div className="design-studio design-studio--inline" data-testid="design-studio">
        <div className="design-studio__workspace">
          <StudioSidePanel onTabChange={noop} tab="assets">
            <StudioAssetsPanel
              block={withComponents()}
              onDetachInstance={noop}
              onInsert={noop}
              onMakeComponent={noop}
              onPlaceComponent={noop}
              onAddSystemComponent={sent}
              selectedInstance={{ instanceId: "f2", componentId: "feature" }}
              selectedLayerId="f2.1"
              systemComponents={{
                systemName: "Trip planner",
                components: [
                  { id: "nav-bar", name: "Nav bar" },
                  { id: "trip-card", name: "Trip card" },
                  { id: "avatar-stack", name: "Avatar stack" },
                ],
              }}
            />
          </StudioSidePanel>
        </div>
      </div>
    </div>
  );
}

/**
 * The teaser's page drawn once, as the prototype host paints a frame: its own
 * markup, without its script, laid out by the browser as a picture and read
 * back as pixels. Undefined where the browser will not draw it so.
 */
async function teaserStill(
  width: number,
  height: number,
  scale: number,
  theme: CanvasFrameTheme,
): Promise<Uint8Array | undefined> {
  const design = teaser.blocks[0];
  if (design?.kind !== "design") return undefined;
  const page = new DOMParser().parseFromString(designDocument(design, { theme }), "text/html");
  for (const script of page.querySelectorAll("script")) script.remove();
  const markup = new XMLSerializer().serializeToString(page.documentElement);
  const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  try {
    const image = new Image(width, height);
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext("2d");
    if (context === null) return undefined;
    context.scale(scale, scale);
    context.drawImage(image, 0, 0, width, height);
    return new Uint8Array(context.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
  } catch {
    return undefined;
  }
}

/**
 * The recording scene has one desktop surface. Its first heartbeat asks
 * the renderer for the current theme, which can differ from the launch
 * theme while the workspace mounts. Paint the still from that live input.
 */
function installRecordingSceneHost(): void {
  const host = window as { octantHost?: unknown };
  if (host.octantHost !== undefined) return;
  const listeners = new Set<(event: unknown) => void>();
  const nothing = (): void => undefined;
  let surface: (CanvasPrototypeOpenRequest & { readonly heartbeat: number }) | undefined;
  let latestFrame = 0;
  host.octantHost = {
    setProviderCredential: nothing,
    providerCredentialStatus: nothing,
    clearProviderCredential: nothing,
    listProviderApiKeys: nothing,
    addProviderApiKey: nothing,
    prepareCanvasPrototypeSurface: async () => ({ status: "ready" }),
    subscribeCanvasPrototypeEvents: (listener: (event: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    openCanvasPrototype: async (request: CanvasPrototypeOpenRequest) => {
      window.clearInterval(surface?.heartbeat);
      const beat = () => {
        for (const listener of listeners) {
          listener({
            kind: "bridge",
            surfaceId: request.surfaceId,
            payload: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "heartbeat" },
          });
        }
      };
      surface = { ...request, heartbeat: window.setInterval(beat, 1_000) };
      queueMicrotask(beat);
      return { status: "open" };
    },
    sendCanvasPrototypeInput: async (
      surfaceId: string,
      input: { readonly type: string; readonly theme?: CanvasFrameTheme },
    ) => {
      if (surface?.surfaceId !== surfaceId || input.type !== "theme" || input.theme === undefined)
        return;
      const { width, height, scaleFactor } = surface;
      const frameNumber = ++latestFrame;
      const pixels = await teaserStill(width, height, scaleFactor, input.theme);
      if (pixels === undefined || surface?.surfaceId !== surfaceId || frameNumber !== latestFrame)
        return;
      const frame = {
        kind: "frame",
        surfaceId,
        frameWidth: width * scaleFactor,
        frameHeight: height * scaleFactor,
        x: 0,
        y: 0,
        width: width * scaleFactor,
        height: height * scaleFactor,
        pixels,
      };
      for (const listener of listeners) listener(frame);
    },
    resizeCanvasPrototype: async () => undefined,
    acknowledgeCanvasPrototypeFrame: async () => undefined,
    closeCanvasPrototype: async (surfaceId: string) => {
      if (surface?.surfaceId !== surfaceId) return;
      window.clearInterval(surface.heartbeat);
      surface = undefined;
    },
  };
}

/** The landing page with a script of its own, which writes its headline once it runs. */
const RUNNING = block({
  runsScript: true,
  frames: [
    {
      frameId: "landing",
      title: "Landing",
      customSize: LANDING_SIZE,
      html: `${LANDING}<script>document.querySelector("h1").textContent = "Live";</script>`,
    },
  ],
});

/**
 * The computer's run host, as much as the run scene needs: it answers with the
 * design's own page, its scripts allowed and nothing else, beating every
 * second, so the picture shows the prototype running. A window with no run
 * host shows no prototype at all.
 */
const sceneRun: DesignRunRuntime = {
  start: async (_blockId, _frameId, frameTheme) => {
    const page = designDocument(RUNNING, frameTheme === undefined ? {} : { theme: frameTheme })
      .replace("default-src 'none';", "default-src 'none'; script-src 'unsafe-inline';")
      .replace("</body>", `<script>${RUNNING_PAGE_HEARTBEAT}</script></body>`);
    return { kind: "ready", url: `data:text/html;charset=utf-8,${encodeURIComponent(page)}` };
  },
  contained: true,
  drawnIn: "frame",
  runsOnOpen: true,
};

/**
 * A product teaser: an animation eight seconds long, run on the desktop
 * surface, drawn in the workspace theme with its own margins.
 */
const teaser = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Launch teaser",
  provenance: folderlessProvenance,
  sourceManifest: [],
  blocks: [
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "teaser",
      kind: "design",
      title: "Launch teaser",
      size: "phone",
      theme: "workspace",
      runsScript: true,
      motion: { seconds: 8 },
      styles: PAGE_STYLES,
      frames: [
        {
          frameId: "start",
          title: "Start",
          html: '<main class="oct-page"><section class="oct-section oct-hero"><h1 class="oct-hero__title">Plan the trip together</h1><p class="oct-lede">One shared plan, every booking in it.</p></section></main><script>document.querySelector("h1").animate([{ opacity: 0 }, { opacity: 1 }], 800);</script>',
        },
      ],
    },
  ],
});

const desktopRun: DesignRunRuntime = {
  start: async () => ({ kind: "ready", url: "about:blank" }),
  contained: true,
  drawnIn: "desktop-surface",
  runsOnOpen: true,
};

/**
 * A trip app's three phone screens as a flow the person can link on its
 * board: Search to Results through its button, Results to Trip by a plain
 * link that pushes in.
 */
const linkFlow = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Trip app",
  provenance: folderlessProvenance,
  sourceManifest: [],
  blocks: [
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "search",
      kind: "mockup",
      device: "phone",
      title: "Search",
      nodes: [
        { nodeId: "window", component: "window", label: "Search" },
        { nodeId: "where", parentId: "window", component: "form-field", label: "Where to?" },
        { nodeId: "when", parentId: "window", component: "form-field", label: "When" },
        { nodeId: "go", parentId: "window", component: "button", label: "Find trips" },
      ],
    },
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "results",
      kind: "mockup",
      device: "phone",
      title: "Results",
      nodes: [
        { nodeId: "window", component: "window", label: "Results" },
        { nodeId: "list", parentId: "window", component: "list", label: "Trips" },
        { nodeId: "lisbon", parentId: "list", component: "list-row", label: "Lisbon, 4 nights" },
        { nodeId: "porto", parentId: "list", component: "list-row", label: "Porto, 3 nights" },
      ],
    },
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "trip",
      kind: "mockup",
      device: "phone",
      title: "Trip",
      nodes: [
        { nodeId: "window", component: "window", label: "Lisbon" },
        { nodeId: "photo", parentId: "window", component: "image-placeholder", label: "Lisbon" },
        { nodeId: "book", parentId: "window", component: "button", label: "Book" },
      ],
    },
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "trip-flow",
      kind: "flow",
      title: "Trip flow",
      screens: [
        { screenId: "search", blockId: "search" },
        { screenId: "results", blockId: "results" },
        { screenId: "trip", blockId: "trip" },
      ],
      edges: [
        {
          edgeId: "find",
          fromScreenId: "search",
          toScreenId: "results",
          fromNodeId: "go",
          label: "Find trips",
        },
        { edgeId: "open", fromScreenId: "results", toScreenId: "trip", transition: "push" },
      ],
    },
  ],
});

/** The scenes' share prompt, which they never open: Record is not pressed. */
const sceneSharePrompt = async (): Promise<MediaStream> => {
  throw new DOMException("The scene records nothing.", "NotAllowedError");
};

/**
 * A browser that can record just the player, so the picture does not hang on
 * the checking browser's own capture.
 */
const sceneTabCapture: TabCapturePort = {
  getDisplayMedia: sceneSharePrompt,
  cropTo: async () => undefined,
  isTypeSupported: () => true,
};

/** A browser that captures a tab but cannot limit it to the player. */
const sceneTabCaptureWithoutCrop: TabCapturePort = {
  getDisplayMedia: sceneSharePrompt,
  isTypeSupported: () => true,
};

/** A host that writes nothing: the scenes stop at the choice the person makes. */
const linkRuntime = {
  onRevise: async () => ({ kind: "accepted" as const }),
  onReviseFlowEdges: async () => ({ kind: "accepted" as const }),
};

/** The landing frame once its page has loaded and its layers were measured. */
const LANDING_MEASURED = '[data-studio-frame="landing"] [data-measured="true"]';
/** Both frames measured, and the selected button's link handle drawn from its box. */
const PROTOTYPE_MEASURED = `body:has([data-studio-frame="pricing"] [data-measured="true"]):has(${LANDING_MEASURED} [data-testid="design-studio-connect-handle"])`;

/**
 * Zooms the board out until the open frame leaves room beside it: the phone
 * and tablet widths stand to its right, past the pane's edge at the fitted
 * zoom. It reads the zoom rather than counting presses, because the check
 * settles a scene twice.
 */
async function roomBesideTheFrame(): Promise<void> {
  await drawn(LANDING_MEASURED)();
  const zoom = () =>
    Number.parseInt(document.querySelector(".canvas-board__zoom")?.textContent ?? "", 10);
  while (zoom() > 25) {
    document.querySelector<HTMLElement>('[aria-label="Zoom out"]')?.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

export const DESIGN_STUDIO_RENDERERS = [
  {
    id: DESIGN_STUDIO_AGENT_MENU_SCENE,
    render: () => <StudioScene />,
    settled: drawn(LANDING_MEASURED),
  },
  {
    id: DESIGN_STUDIO_ASK_SCENE,
    render: () => <AskScene />,
    // The picked headline's outline, drawn from the loaded page's layout.
    settled: drawn(`${LANDING_MEASURED} [data-testid="design-studio-pick-layer"]`),
  },
  {
    id: DESIGN_STUDIO_RESPONSIVE_SCENE,
    render: () => <StudioScene />,
    settled: roomBesideTheFrame,
  },
  {
    id: DESIGN_STUDIO_EXPANDED_SCENE,
    render: () => <ExpandedScene />,
    settled: drawn(LANDING_MEASURED),
  },
  {
    id: DESIGN_STUDIO_ASSETS_SCENE,
    render: () => <StudioScene />,
    settled: drawn(LANDING_MEASURED),
  },
  { id: DESIGN_STUDIO_COMPONENTS_SCENE, render: () => <ComponentsScene /> },
  {
    id: DESIGN_STUDIO_RUN_SCENE,
    render: () => (
      <StudioScene
        block={RUNNING}
        runView={<DesignBlock block={RUNNING} runRuntime={sceneRun} />}
      />
    ),
    settled: drawn(LANDING_MEASURED),
  },
  {
    id: DESIGN_STUDIO_EXPLORE_SCENE,
    render: () => (
      <StudioExploreDialog onClose={noop} onStart={sent} providerGroups={modelPickerGroups()} />
    ),
  },
  {
    id: DESIGN_STUDIO_PHONE_SCENE,
    render: () => <StudioPhoneDialog link={HOST.phoneLink ?? ""} onClose={noop} />,
  },
  {
    id: DESIGN_STUDIO_HANDOFF_MENU_SCENE,
    render: () => <StudioScene />,
    settled: drawn(LANDING_MEASURED),
  },
  { id: DESIGN_STUDIO_EXPORT_FRAMES_SCENE, render: () => <ExportFramesScene /> },
  {
    id: DESIGN_STUDIO_SEND_TO_PHONE_SCENE,
    render: () => (
      <ChoosePhone
        location={{
          mode: THREAD_ROUTE.folder,
          threadId: "00000000-0000-4000-8000-000000000901",
          canvas: { canvasId: "00000000-0000-4000-8000-000000000911", blockId: "trip-site" },
        }}
        onClose={noop}
        port={PAIRED_PHONES}
        view="conversation"
      />
    ),
  },
  {
    id: DESIGN_STUDIO_CONNECT_SCENE,
    render: () => <PrototypeScene design={CONNECT_DESIGN} />,
    settled: drawn(PROTOTYPE_MEASURED),
  },
  {
    id: DESIGN_STUDIO_TRANSITION_SCENE,
    render: () => (
      <PrototypeScene
        design={TRANSITION_DESIGN}
        panel={
          <StudioSidePanel onTabChange={noop} tab="prototype">
            <StudioPrototypePanel
              activeFrameId="landing"
              block={TRANSITION_DESIGN}
              layers={landingLayers(TRANSITION_DESIGN)}
              onLink={noop}
              onSelectLayer={noop}
              selectedLayerId="cta"
            />
          </StudioSidePanel>
        }
      />
    ),
    settled: drawn(PROTOTYPE_MEASURED),
  },
  {
    id: FLOW_BOARD_LINKING_SCENE,
    render: () => <CanvasDocument definition={linkFlow} layoutRuntime={linkRuntime} />,
  },
  {
    id: FLOW_BOARD_LINK_MOTION_SCENE,
    render: () => <CanvasDocument definition={linkFlow} layoutRuntime={linkRuntime} />,
  },
  {
    id: FLOW_PLAY_RECORD_SCENE,
    render: () => (
      <TabCaptureContext.Provider value={() => sceneTabCapture}>
        <CanvasDocument definition={linkFlow} />
      </TabCaptureContext.Provider>
    ),
  },
  {
    id: FLOW_PLAY_RECORD_OFF_SCENE,
    render: () => (
      <TabCaptureContext.Provider value={() => sceneTabCaptureWithoutCrop}>
        <CanvasDocument definition={linkFlow} />
      </TabCaptureContext.Provider>
    ),
  },
  {
    id: DESIGN_RECORDING_SCENE,
    render: () => {
      installRecordingSceneHost();
      return <CanvasDocument definition={teaser} designRunRuntime={desktopRun} />;
    },
    // The surface once the host has painted the teaser's still on it.
    settled: drawn('[data-canvas-design="teaser"] [data-loaded="true"]'),
  },
];
