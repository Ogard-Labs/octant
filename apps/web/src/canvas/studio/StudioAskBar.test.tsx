import { decodeCanvasBlock, CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import { readDesignFrameLayers } from "@octant/domain";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DesignLayersPanel } from "./DesignLayersPanel";
import { StudioAskBar, studioPickLabel } from "./StudioAskBar";
import type { StudioPick } from "./studioTypes";

const HTML = [
  '<main data-octant-id="page">',
  '<h1 data-octant-id="headline">Plan the trip together</h1>',
  '<div data-octant-id="grid"><p data-octant-id="one">One</p></div>',
  '<div data-octant-id="div-1"></div>',
  "</main>",
].join("");
const LAYERS = readDesignFrameLayers(HTML);

const noop = () => undefined;
const frameTitle = () => "Landing";
const layerOf = (frameId: string, layerId: string) =>
  frameId === "landing" ? LAYERS.find((layer) => layer.id === layerId) : undefined;

const onLayer = (layerId: string): StudioPick => ({ kind: "layer", frameId: "landing", layerId });
const onRegion = (...layerIds: string[]): StudioPick => ({
  kind: "region",
  frameId: "landing",
  rect: { left: 0, top: 0, width: 100, height: 100 },
  layerIds,
});
const called = (pick: StudioPick) => studioPickLabel(pick, frameTitle, layerOf);

function renderAsk(picks: ReadonlyArray<StudioPick>) {
  return render(
    <StudioAskBar
      frameTitle={frameTitle}
      layerOf={layerOf}
      markKind="arrow"
      marks={[]}
      onClearMarks={noop}
      onClose={noop}
      onRemovePick={noop}
      onSend={async () => ({ status: "sent" })}
      onSetMarkKind={noop}
      onSetTool={noop}
      picks={picks}
      tool="select"
    />,
  );
}

afterEach(cleanup);

describe("what the Ask box calls a picked part", () => {
  it("names a layer by its kind and its own words, never by its id", () => {
    renderAsk([onLayer("headline"), onRegion("grid")]);
    const picked = screen.getByRole("list", { name: "Picked" });
    expect(picked).toHaveTextContent("Heading · Plan the trip together");
    expect(picked).toHaveTextContent("Region · Grid");
    expect(picked.textContent).not.toContain("#");
    expect(
      screen.getByRole("button", { name: "Remove Heading · Plan the trip together" }),
    ).toBeInTheDocument();
  });

  it("says no more than it knows of a part without words or an edited-away one", () => {
    expect(called(onLayer("div-1"))).toBe("Box");
    expect(called(onLayer("gone"))).toBe("Deleted layer");
    expect(called(onRegion())).toBe("Region");
    expect(called(onRegion("gone"))).toBe("Region");
    expect(called(onRegion("div-1"))).toBe("Region · Box");
    expect(called(onRegion("headline", "grid"))).toBe("Region · 2 layers");
    expect(called({ kind: "frame", frameId: "landing" })).toBe("Landing");
  });

  it("tells apart picks that would read the same", () => {
    const plans = readDesignFrameLayers(
      [
        '<main data-octant-id="page">',
        '<button data-octant-id="starter">Choose plan</button>',
        '<button data-octant-id="team">Choose plan</button>',
        '<h2 data-octant-id="title">Plans</h2>',
        "</main>",
      ].join(""),
    );
    const on = (frameId: string, layerId: string): StudioPick => ({
      kind: "layer",
      frameId,
      layerId,
    });
    render(
      <StudioAskBar
        frameTitle={(frameId) => (frameId === "pricing" ? "Pricing" : "Pricing on a phone")}
        layerOf={(_, layerId) => plans.find((layer) => layer.id === layerId)}
        markKind="arrow"
        marks={[]}
        onClearMarks={noop}
        onClose={noop}
        onRemovePick={noop}
        onSend={async () => ({ status: "sent" })}
        onSetMarkKind={noop}
        onSetTool={noop}
        picks={[
          on("pricing", "starter"),
          on("pricing", "team"),
          on("pricing", "title"),
          on("phone", "title"),
          on("pricing", "gone"),
        ]}
        tool="select"
      />,
    );
    const names = [
      "Button · Choose plan",
      "Button · Choose plan (2)",
      "Heading · Plans · Pricing",
      "Heading · Plans · Pricing on a phone",
      "Deleted layer",
    ];
    const picked = within(screen.getByRole("list", { name: "Picked" }));
    expect(picked.getAllByRole("listitem").map((chip) => chip.textContent)).toEqual(names);
    expect(
      picked.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
    ).toEqual(names.map((name) => `Remove ${name}`));
  });

  it("uses the same kind and words as the layer's row under Layers", () => {
    const block = decodeCanvasBlock({
      blockId: "site",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Site",
      size: "desktop",
      frames: [{ frameId: "landing", title: "Landing", html: HTML }],
    });
    if (block.kind !== "design") throw new Error("Expected a design block.");
    render(
      <DesignLayersPanel
        block={block}
        layers={LAYERS}
        onAddFrame={noop}
        onDeleteFrame={noop}
        onDeleteLayer={noop}
        onDuplicateFrame={noop}
        onDuplicateLayer={noop}
        onHoverLayer={noop}
        onMoveLayer={noop}
        onSelectFrame={noop}
        onSelectLayer={noop}
        onToggleLayerVisibility={noop}
        selection={{ frameId: "landing" }}
      />,
    );
    for (const layerId of ["headline", "grid", "one"]) {
      const row = within(screen.getByTestId(`design-layer-select-${layerId}`));
      for (const words of called(onLayer(layerId)).split(" · ")) {
        expect(row.getByText(words)).toBeInTheDocument();
      }
    }
  });
});
