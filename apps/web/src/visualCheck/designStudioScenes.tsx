import {
  CANVAS_DESIGN_BRIDGE_CHANNEL,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasDefinition,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import { redrawDesignComponentInstances } from "@octant/domain";
import type { ReactNode } from "react";
import { DesignBlock } from "../canvas/blocks/DesignBlock";
import type { DesignRunRuntime } from "../canvas/blocks/designRunningFrame";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { chatProvenance } from "../canvas/test-fixtures";
import { DesignStudio } from "../canvas/studio/DesignStudio";
import { DesignStudioHostContext, type DesignStudioHost } from "../canvas/studio/designStudioHost";
import { StudioExploreDialog, StudioPhoneDialog } from "../canvas/studio/StudioAgentDialogs";
import { StudioAskBar } from "../canvas/studio/StudioAskBar";
import { StudioAssetsPanel } from "../canvas/studio/StudioSidePanels";
import {
  DESIGN_RECORDING_SCENE,
  DESIGN_STUDIO_AGENT_MENU_SCENE,
  DESIGN_STUDIO_ASK_SCENE,
  DESIGN_STUDIO_ASSETS_SCENE,
  DESIGN_STUDIO_COMPONENTS_SCENE,
  DESIGN_STUDIO_EXPLORE_SCENE,
  DESIGN_STUDIO_PHONE_SCENE,
  DESIGN_STUDIO_RESPONSIVE_SCENE,
  DESIGN_STUDIO_RUN_SCENE,
} from "./designStudioSceneList";
import { modelPickerGroups } from "./fixtures";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;
const sent = async () => ({ status: "sent" as const });

const LANDING = `<main data-octant-id="root" class="oct-page"><section data-octant-id="hero" class="oct-section oct-hero"><h1 data-octant-id="headline" class="oct-hero__title">Plan the trip together</h1><p data-octant-id="lede" class="oct-lede">One shared plan, every booking in it, and nobody left out of the chat.</p><div data-octant-id="actions" class="oct-hero__actions"><a data-octant-id="cta" class="oct-button oct-button--primary" href="#pricing">Start a plan</a><span data-octant-id="more" class="oct-button">See how it works</span></div></section><section data-octant-id="features" class="oct-section"><div data-octant-id="grid" class="oct-features"><div data-octant-id="f1" class="oct-feature"><h3 class="oct-feature__title">Shared</h3><p>Everyone edits one plan.</p></div><div data-octant-id="f2" class="oct-feature"><h3 class="oct-feature__title">Booked</h3><p>Tickets live beside the day.</p></div><div data-octant-id="f3" class="oct-feature"><h3 class="oct-feature__title">Calm</h3><p>One place for every change.</p></div></div></section></main>`;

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
};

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

/** The Ask bar as it stands over the artboard once a layer, a region, and a mark are picked. */
function AskScene() {
  return (
    <div className="visual-check__tool">
      <div className="design-studio design-studio--inline" data-testid="design-studio">
        <div className="design-studio__workspace">
          <div className="design-studio__center">
            <StudioAskBar
              frameTitle={(frameId) => (frameId === "landing" ? "Landing" : "Pricing")}
              markKind="arrow"
              marks={[
                {
                  markId: "arrow",
                  frameId: "landing",
                  kind: "arrow",
                  points: [
                    { x: 40, y: 40 },
                    { x: 220, y: 160 },
                  ],
                  layerIds: ["cta"],
                },
              ]}
              onClearMarks={noop}
              onClose={noop}
              onRemovePick={noop}
              onSend={sent}
              onSetMarkKind={noop}
              onSetTool={noop}
              picks={[
                { kind: "layer", frameId: "landing", layerId: "headline" },
                {
                  kind: "region",
                  frameId: "landing",
                  rect: { left: 120, top: 320, width: 640, height: 200 },
                  layerIds: ["grid"],
                },
              ]}
              tool="mark"
            />
          </div>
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
        </div>
      </div>
    </div>
  );
}

/**
 * The desktop app's prototype host, as much as the recording scene needs: it
 * opens the page and answers for it with a heartbeat every second, so the
 * prototype stays running while its picture is taken. It paints nothing.
 */
function installRecordingSceneHost(): void {
  const host = window as { octantHost?: unknown };
  if (host.octantHost !== undefined) return;
  const listeners = new Set<(event: unknown) => void>();
  const nothing = (): void => undefined;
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
    openCanvasPrototype: async ({ surfaceId }: { readonly surfaceId: string }) => {
      const beat = () => {
        for (const listener of listeners) {
          listener({
            kind: "bridge",
            surfaceId,
            payload: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "heartbeat" },
          });
        }
      };
      window.setInterval(beat, 1_000);
      queueMicrotask(beat);
      return { status: "open" };
    },
    sendCanvasPrototypeInput: async () => undefined,
    resizeCanvasPrototype: async () => undefined,
    acknowledgeCanvasPrototypeFrame: async () => undefined,
    closeCanvasPrototype: async () => undefined,
  };
}

/** A product teaser: an animation eight seconds long, run on the desktop surface. */
const teaser = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Launch teaser",
  provenance: chatProvenance,
  sourceManifest: [],
  blocks: [
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "teaser",
      kind: "design",
      title: "Launch teaser",
      size: "phone",
      runsScript: true,
      motion: { seconds: 8 },
      frames: [
        {
          frameId: "start",
          title: "Start",
          html: '<main><h1>Plan the trip together</h1></main><script>document.querySelector("h1").animate([{ opacity: 0 }, { opacity: 1 }], 800);</script>',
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

export const DESIGN_STUDIO_RENDERERS = [
  {
    id: DESIGN_STUDIO_AGENT_MENU_SCENE,
    render: () => <StudioScene />,
    settled: drawn('[data-studio-frame="landing"] iframe'),
  },
  { id: DESIGN_STUDIO_ASK_SCENE, render: () => <AskScene /> },
  {
    id: DESIGN_STUDIO_RESPONSIVE_SCENE,
    render: () => <StudioScene />,
    settled: drawn('[data-studio-frame="landing"] iframe'),
  },
  {
    id: DESIGN_STUDIO_ASSETS_SCENE,
    render: () => <StudioScene />,
    settled: drawn('[data-studio-frame="landing"] iframe'),
  },
  { id: DESIGN_STUDIO_COMPONENTS_SCENE, render: () => <ComponentsScene /> },
  {
    id: DESIGN_STUDIO_RUN_SCENE,
    render: () => {
      const running = block({
        runsScript: true,
        frames: [
          {
            frameId: "landing",
            title: "Landing",
            customSize: { width: 1200, height: 760 },
            html: `${LANDING}<script>document.querySelector("h1").textContent = "Live";</script>`,
          },
        ],
      });
      return <StudioScene block={running} runView={<DesignBlock block={running} />} />;
    },
    settled: drawn('[data-studio-frame="landing"] iframe'),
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
    id: DESIGN_RECORDING_SCENE,
    render: () => {
      installRecordingSceneHost();
      return <CanvasDocument definition={teaser} designRunRuntime={desktopRun} />;
    },
    settled: drawn('[data-testid="design-record"]'),
  },
];
