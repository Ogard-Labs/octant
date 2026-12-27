import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  type CanvasBlock,
  type CanvasDeckBuild,
} from "@octant/contracts/canvas";
import {
  CANVAS_DECK_SLIDE_WORD_BUDGET,
  canvasDeckBuildAnchors,
  canvasDeckBuildStyles,
  canvasDeckDefaultLayout,
  canvasDeckRevealState,
  canvasDeckRevealTargets,
  canvasDeckShapeRevealTargets,
  canvasDeckSlideBlocks,
  canvasDeckSlideLabel,
  canvasDeckSlideLabelStyle,
  canvasDeckSlideLayout,
  canvasDeckSlideSteps,
  canvasDeckSlideTitle,
  canvasDeckSlideWords,
} from "./canvasDeckKit";
import { DESIGN_FRAME_KIT } from "./canvasDesignFrameKit";

const block = (value: Record<string, unknown>): CanvasBlock =>
  ({ schemaVersion: CANVAS_SCHEMA_VERSION, ...value }) as unknown as CanvasBlock;

const diagram = block({
  blockId: "system",
  kind: "diagram",
  nodes: [
    { nodeId: "web", label: "Web" },
    { nodeId: "api", label: "API" },
    { nodeId: "db", label: "Database" },
    { nodeId: "cache", label: "Cache" },
  ],
  edges: [
    { edgeId: "web-api", source: "web", target: "api" },
    { edgeId: "api-db", source: "api", target: "db" },
    { edgeId: "api-cache", source: "api", target: "cache" },
  ],
  groups: [
    { groupId: "data", label: "Data", nodeIds: ["db"] },
    { groupId: "fast", label: "Fast", nodeIds: ["cache"], parentGroupId: "data" },
  ],
});

const chart = (chartType: string) =>
  block({
    blockId: "growth",
    kind: "chart",
    chartType,
    title: "Growth",
    series: [
      { seriesId: "signups", label: "Signups", points: [{ x: "Q1", y: 3 }] },
      { seriesId: "paid", label: "Paid", points: [{ x: "Q1", y: 1 }] },
    ],
  });

const introHtml =
  '<style>.x { color: var(--oct-fg); }</style><section class="oct-slide"><h1 data-octant-id="headline">One idea per slide</h1><p data-octant-id="point">Say it &amp; stop</p></section>';

const design = block({
  blockId: "slides",
  kind: "design",
  title: "Slides",
  size: "slide",
  frames: [
    {
      frameId: "intro",
      title: "Intro",
      html: introHtml,
    },
  ],
});

const byId = (targets: ReturnType<typeof canvasDeckRevealTargets>) =>
  new Map(targets.map((target) => [`${target.attribute}:${target.id}`, target]));

describe("deck builds", () => {
  it("names what each kind can reveal step by step", () => {
    expect([...canvasDeckBuildAnchors(diagram)].toSorted()).toEqual(
      ["api", "api-cache", "api-db", "cache", "data", "db", "fast", "web", "web-api"].toSorted(),
    );
    expect([...canvasDeckBuildAnchors(chart("line"))]).toEqual(["signups", "paid"]);
    expect([...canvasDeckBuildAnchors(chart("grouped-bar"))]).toEqual(["signups", "paid"]);
    // A pie or a stacked bar draws its series into one shape, so they arrive together.
    expect(canvasDeckBuildAnchors(chart("pie")).size).toBe(0);
    expect(canvasDeckBuildAnchors(chart("stacked-bar")).size).toBe(0);
    expect([...canvasDeckBuildAnchors(design, introHtml)]).toEqual(["headline", "point"]);
    expect(canvasDeckBuildAnchors(design).size).toBe(0);
    expect(
      canvasDeckBuildAnchors(block({ blockId: "arr", kind: "metric", label: "ARR", value: 1 }))
        .size,
    ).toBe(0);
  });

  it("shows an edge with the later of its ends and a group with what it holds", () => {
    const builds: ReadonlyArray<CanvasDeckBuild> = [
      { anchor: "web" },
      { anchor: "api", entrance: "fade" },
      { anchor: "data", entrance: "rise" },
    ];
    const targets = byId(canvasDeckRevealTargets(diagram, builds));
    expect(targets.get("data-node-id:web")).toMatchObject({ step: 1, entrance: "appear" });
    expect(targets.get("data-node-id:api")).toMatchObject({ step: 2, entrance: "fade" });
    expect(targets.get("data-edge-id:web-api")).toMatchObject({ step: 2, entrance: "fade" });
    // The data group brings its node and the group inside it, and the lines to them.
    expect(targets.get("data-group-id:data")).toMatchObject({ step: 3, entrance: "rise" });
    expect(targets.get("data-group-id:fast")).toMatchObject({ step: 3 });
    expect(targets.get("data-node-id:db")).toMatchObject({ step: 3 });
    expect(targets.get("data-node-id:cache")).toMatchObject({ step: 3 });
    expect(targets.get("data-edge-id:api-db")).toMatchObject({ step: 3 });
    expect(targets.get("data-edge-id:api-cache")).toMatchObject({ step: 3 });
  });

  it("reveals a shape read from any block, such as a share's, as it reveals the block", () => {
    const builds: ReadonlyArray<CanvasDeckBuild> = [
      { anchor: "web" },
      { anchor: "api", entrance: "fade" },
      { anchor: "data", entrance: "rise" },
    ];
    const shape = canvasDeckShapeRevealTargets(
      {
        kind: "graph",
        nodes: [
          { id: "web" },
          { id: "api" },
          { id: "db", within: "data" },
          { id: "cache", within: "fast" },
        ],
        edges: [
          { id: "web-api", from: "web", to: "api" },
          { id: "api-db", from: "api", to: "db" },
          { id: "api-cache", from: "api", to: "cache" },
        ],
        groups: [{ id: "data" }, { id: "fast", parent: "data" }],
      },
      builds,
    );
    expect(byId(shape)).toEqual(byId(canvasDeckRevealTargets(diagram, builds)));
    expect(
      canvasDeckShapeRevealTargets({ kind: "series", series: ["a", "b"] }, [{ anchor: "b" }]),
    ).toEqual([{ attribute: "data-series-id", id: "b", step: 1, entrance: "appear" }]);
  });

  it("leaves everything no build reaches drawn from the start", () => {
    const targets = byId(canvasDeckRevealTargets(diagram, [{ anchor: "db" }]));
    expect(targets.has("data-node-id:web")).toBe(false);
    expect(targets.has("data-edge-id:web-api")).toBe(false);
    expect(targets.get("data-node-id:db")).toMatchObject({ step: 1 });
    expect(targets.get("data-edge-id:api-db")).toMatchObject({ step: 1 });
    // An edge built on its own arrives at its own step.
    const own = byId(canvasDeckRevealTargets(diagram, [{ anchor: "web" }, { anchor: "web-api" }]));
    expect(own.get("data-edge-id:web-api")).toMatchObject({ step: 2 });
  });

  it("brings a mind map's branch with its topic and a chart's series one by one", () => {
    const mindmap = block({
      blockId: "ideas",
      kind: "mindmap",
      nodes: [
        { nodeId: "root", label: "Plan" },
        { nodeId: "a", label: "Hire", parentId: "root" },
      ],
    });
    expect(canvasDeckRevealTargets(mindmap, [{ anchor: "a", entrance: "scale" }])).toEqual([
      { attribute: "data-node-id", id: "a", step: 1, entrance: "scale" },
      { attribute: "data-edge-id", id: "a", step: 1, entrance: "scale" },
    ]);
    expect(canvasDeckRevealTargets(chart("bar"), [{ anchor: "paid", entrance: "wipe" }])).toEqual([
      { attribute: "data-series-id", id: "paid", step: 1, entrance: "wipe" },
    ]);
  });

  it("hides what is still to come and marks what arrives with the step", () => {
    const target = { attribute: "data-node-id", id: "api", step: 2, entrance: "fade" } as const;
    expect(canvasDeckRevealState(target, 0)).toBe("hidden");
    expect(canvasDeckRevealState(target, 1)).toBe("hidden");
    expect(canvasDeckRevealState(target, 2)).toBe("entering");
    expect(canvasDeckRevealState(target, 3)).toBe("shown");
    expect(canvasDeckSlideSteps({ builds: [{ anchor: "a" }, { anchor: "b" }] })).toBe(2);
    expect(canvasDeckSlideSteps({})).toBe(0);
  });

  it("writes a design slide's builds as rules keyed on the step the host sets", () => {
    const css = canvasDeckBuildStyles([
      { anchor: "headline" },
      { anchor: "point", entrance: "rise" },
      { anchor: 'x"] body { display: none } [a="' },
    ]);
    expect(css).toContain(
      ':root:is([data-octant-step="0"]) [data-octant-id="headline"] { visibility: hidden; animation: none; }',
    );
    expect(css).toContain(
      ':root:is([data-octant-step="0"], [data-octant-step="1"]) [data-octant-id="point"] { visibility: hidden;',
    );
    expect(css).toContain(
      ':root[data-octant-step="2"] [data-octant-id="point"] { animation: oct-build-rise var(--oct-build-duration) var(--oct-build-ease) both; }',
    );
    // An anchor that is not a token never reaches the page.
    expect(css).not.toContain("display: none");
    // With no step set, as in a picture or a share, nothing is hidden.
    expect(css).not.toMatch(/^:root \[data-octant-id/m);
  });
});

describe("deck slides", () => {
  it("counts a slide as a position the page can show without script", () => {
    expect(canvasDeckSlideLabel(3, 12)).toBe("3 / 12");
    expect(canvasDeckSlideLabel(0, 0)).toBe("1 / 1");
    expect(canvasDeckSlideLabelStyle(2, 5)).toBe(':root { --oct-slide-label: "2 / 5"; }');
  });

  it("chooses the layout a kind suits when the slide names none", () => {
    expect(canvasDeckDefaultLayout("metric")).toBe("big-number");
    expect(canvasDeckDefaultLayout("image")).toBe("full-bleed");
    expect(canvasDeckDefaultLayout("diagram")).toBe("headline");
    expect(canvasDeckDefaultLayout("design")).toBeUndefined();
    expect(canvasDeckSlideLayout({ layout: "split" }, "chart")).toBe("split");
    expect(canvasDeckSlideLayout({}, "chart")).toBe("headline");
    expect(canvasDeckSlideLayout({ layout: "split" }, "design")).toBeUndefined();
  });

  it("counts the words a slide asks its reader to read, never its notes", () => {
    expect(canvasDeckSlideWords({ frameId: "intro" as never }, design)).toBe(7);
    expect(canvasDeckSlideWords({ frameId: "gone" as never }, design)).toBe(0);
    expect(
      canvasDeckSlideWords(
        { title: "Three tiers", takeaway: "Only one holds state." },
        block({ blockId: "why", kind: "rich-text", text: "Because — the cache — is rebuilt." }),
      ),
    ).toBe(2 + 4 + 5);
    // The slide's title, then the chart's: its title, series, and categories.
    expect(canvasDeckSlideWords({ title: "Growth" }, chart("line"))).toBe(1 + 1 + 2 + 1);
    expect(CANVAS_DECK_SLIDE_WORD_BUDGET).toBe(60);
  });

  it("counts the text a typed slide's block draws, not only its title", () => {
    const table = block({
      blockId: "plans",
      kind: "table",
      columns: [
        { id: "plan", label: "Plan" },
        { id: "price", label: "Monthly price" },
      ],
      rows: [
        ["Starter", 9],
        ["Team plan", 29],
      ],
    });
    expect(canvasDeckSlideWords({}, table)).toBe(3 + 2 + 3);
    // Node, edge, and group labels; ids are not text.
    expect(canvasDeckSlideWords({}, diagram)).toBe(4 + 2);
    expect(
      canvasDeckSlideWords(
        { title: "Revenue" },
        block({
          blockId: "arr",
          kind: "metric",
          label: "Annual revenue",
          value: 12,
          unit: "million",
          caption: "Up from six last year.",
        }),
      ),
    ).toBe(1 + 2 + 1 + 1 + 5);
    expect(
      canvasDeckSlideWords(
        {},
        block({
          blockId: "steps",
          kind: "swimlane",
          lanes: [{ laneId: "ops", label: "Operations", kind: "team" }],
          steps: [{ stepId: "ship", laneId: "ops", label: "Ship the build" }],
          connections: [],
        }),
      ),
    ).toBe(1 + 3);
    // An image's alt text is read aloud, not seen.
    expect(
      canvasDeckSlideWords(
        {},
        block({
          blockId: "team",
          kind: "image",
          sourceId: "photo",
          alt: "Six people at a long table",
          caption: "The launch team",
        }),
      ),
    ).toBe(3);
    // A slide that read as empty before now carries its block's words.
    const crowded = block({
      blockId: "everything",
      kind: "table",
      columns: [{ id: "note", label: "Note" }],
      rows: Array.from({ length: 12 }, () => ["Six words in every single cell"]),
    });
    expect(canvasDeckSlideWords({}, crowded)).toBeGreaterThan(CANVAS_DECK_SLIDE_WORD_BUDGET);
  });

  it("pairs each slide with the block it shows", () => {
    const pairs = canvasDeckSlideBlocks(
      {
        slides: [
          { slideId: "a", blockId: "system" },
          { slideId: "b", blockId: "missing" },
          { slideId: "c", blockId: "growth" },
        ],
      } as never,
      [diagram, chart("line")],
    );
    expect(pairs.map((pair) => String(pair.slide.slideId))).toEqual(["a", "c"]);
  });

  it("names a slide by its title, its frame or block, or its place", () => {
    const slide = (value: Record<string, unknown>) => value as never;
    expect(canvasDeckSlideTitle({ slide: slide({ title: "Why now" }), block: diagram }, 1)).toBe(
      "Why now",
    );
    expect(canvasDeckSlideTitle({ slide: slide({ frameId: "intro" }), block: design }, 2)).toBe(
      "Intro",
    );
    expect(canvasDeckSlideTitle({ slide: slide({}), block: chart("line") }, 3)).toBe("Growth");
    expect(
      canvasDeckSlideTitle(
        {
          slide: slide({}),
          block: block({ blockId: "h", kind: "heading", level: 2, text: "Plan" }),
        },
        4,
      ),
    ).toBe("Plan");
    expect(
      canvasDeckSlideTitle(
        {
          slide: slide({}),
          block: block({ blockId: "m", kind: "metric", label: "Signups", value: 3 }),
        },
        5,
      ),
    ).toBe("Signups");
    expect(canvasDeckSlideTitle({ slide: slide({}), block: diagram }, 5)).toBe("Slide 5");
  });
});

describe("the slide kit", () => {
  it("draws slides at 1920 by 1080 in the layouts, with token-only colour", () => {
    for (const selector of [
      ".oct-slide {",
      ".oct-slide--title",
      ".oct-slide--section",
      ".oct-slide--statement",
      ".oct-slide--agenda",
      ".oct-slide--split",
      ".oct-slide--headline",
      ".oct-slide--full-bleed",
      ".oct-slide--big-number",
      ".oct-slide--quote",
      ".oct-slide__takeaway",
      ".oct-slide__count::after",
      ".oct-hero",
      ".oct-pricing",
      ".oct-faq",
      ".oct-score--info",
      ".oct-change::after",
    ]) {
      expect(DESIGN_FRAME_KIT, selector).toContain(selector);
    }
    expect(DESIGN_FRAME_KIT).toContain("width: 1920px;");
    expect(DESIGN_FRAME_KIT).toContain("height: 1080px;");
    expect(DESIGN_FRAME_KIT).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });

  it("gives each entrance a keyframe and stills them when motion is reduced", () => {
    for (const entrance of ["appear", "fade", "rise", "scale", "wipe"]) {
      expect(DESIGN_FRAME_KIT).toContain(`@keyframes oct-build-${entrance}`);
    }
    expect(DESIGN_FRAME_KIT).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{\s*--oct-build-duration: 0s;/,
    );
    expect(DESIGN_FRAME_KIT).toMatch(
      /:root\[data-octant-reduced-motion="true"\]\s*\{\s*--oct-build-duration: 0s;/,
    );
  });
});
