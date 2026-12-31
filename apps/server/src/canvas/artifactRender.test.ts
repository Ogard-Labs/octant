import { decodeArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  cartPrototypeExampleBlock,
  chartExampleBlocks,
  heatmapExampleBlocks,
  loginSequenceBlock,
  notificationStatesExampleBlock,
  onboardingWorkshopWhiteboardExample,
  opsDashboardExampleBlocks,
  releaseMindmapBlock,
  settingsScreenExampleBlock,
  supportFlowBlock,
} from "@octant/domain";
import { renderArtifactSidecarSvg, renderArtifactThumbnail } from "./artifactRender";

function definition(blocks: ReadonlyArray<CanvasBlock>, title = "Launch plan") {
  return { title, blocks };
}

function libraryEntryWithPreview(markup: string) {
  return decodeArtifactLibraryEntry({
    canvasId: "10000000-0000-4000-8000-000000000001",
    projectId: "20000000-0000-4000-8000-000000000001",
    projectName: "Storefront",
    mode: "work",
    kind: "chart",
    title: "Launch plan",
    versionCount: 1,
    currentVersionId: "30000000-0000-4000-8000-000000000001",
    currentSequence: 1,
    updatedAt: "2026-08-18T09:00:00.000Z",
    shared: false,
    preview: { format: "svg", markup },
  });
}

function exampleChart(chartType: string) {
  const block = chartExampleBlocks().find((candidate) => candidate.chartType === chartType);
  if (block === undefined) throw new Error(`${chartType} example is missing.`);
  return block;
}
const signupFunnelBlock = exampleChart("funnel");
const serviceProfileRadarBlock = exampleChart("radar");
const trafficSankeyBlock = exampleChart("sankey");

const chart = {
  blockId: "chart-1",
  schemaVersion: 1,
  kind: "chart",
  chartType: "bar",
  series: [
    {
      seriesId: "series-1",
      label: "Signups",
      points: [
        { x: "Mon", y: 10 },
        { x: "Tue", y: 40 },
      ],
    },
  ],
} as unknown as CanvasBlock;

const treemap = decodeCanvasBlock({
  blockId: "map-1",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "treemap",
  measures: [
    { measureId: "loc", label: "Lines of code" },
    { measureId: "edits", label: "Edits" },
  ],
  sizeBy: "loc",
  colorBy: "edits",
  nodes: [
    { nodeId: "root", label: "Root" },
    { nodeId: "a", label: "A", parentId: "root", values: { loc: 10, edits: 2 } },
    { nodeId: "b", label: "B", parentId: "root", values: { loc: 30, edits: 5 } },
  ],
});

describe("drawing a preview of an artifact", () => {
  it("names a mind map's root and its topics in the exported picture", () => {
    const markup = renderArtifactSidecarSvg(definition([releaseMindmapBlock()]));

    // The root and each drawn child carry their topic, clamped to the box.
    expect(markup).toContain(">Release readi");
    expect(markup).toContain(">Test coverage<");
    expect(markup).toContain(">Documentation<");
    expect(markup).toContain(">Packaging<");
  });

  it("names each swimlane lane and its first step in the exported picture", () => {
    const markup = renderArtifactSidecarSvg(definition([supportFlowBlock()]));

    expect(markup).toContain(">Customer<");
    expect(markup).toContain(">Report a problem<");
  });

  it("draws a treemap from the shared squarified layout, with no script", () => {
    const markup = renderArtifactThumbnail(definition([treemap]));

    expect(markup.startsWith("<svg")).toBe(true);
    expect(markup).not.toMatch(/<\s*script/i);
    // A group frame plus one cell per leaf.
    expect((markup.match(/<rect/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it("starts a treemap export from the node the author chose", () => {
    const fromLeaf = decodeCanvasBlock({ ...treemap, startNodeId: "a" });
    const whole = (renderArtifactThumbnail(definition([treemap])).match(/<rect/g) ?? []).length;
    const zoomed = (renderArtifactThumbnail(definition([fromLeaf])).match(/<rect/g) ?? []).length;

    expect(zoomed).toBeLessThan(whole);
  });

  it("draws a self-contained picture with no script and no external references", () => {
    const markup = renderArtifactThumbnail(definition([chart]));

    expect(markup.startsWith("<svg")).toBe(true);
    expect(markup).not.toMatch(/<\s*script/i);
    // The SVG namespace declaration is the only URL a preview may carry; it
    // declares a dialect rather than fetching anything.
    expect(markup.match(/https?:\/\//g)).toEqual(["http://"]);
    expect(markup).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(markup).not.toMatch(/\b(?:href|src|xlink|url\()/i);
  });

  it("draws a Canvas that wears a look in the look's colours, and any other in neutral inks", () => {
    const brand = {
      "color-background": "#fbf7ef",
      "color-text": "#1f2a37",
      "color-muted": "#6b7280",
      "color-primary": "#1d4e89",
    };
    const worn = renderArtifactThumbnail({
      ...definition([chart]),
      designSystem: { name: "Calm", brand },
    });
    expect(worn).toContain('fill="#fbf7ef"');
    expect(worn).toContain('fill="#1d4e89"');

    const neutral = renderArtifactThumbnail(definition([chart]));
    // A value that is not a plain colour never reaches the markup.
    const unsafe = renderArtifactThumbnail({
      ...definition([chart]),
      designSystem: { name: "Odd", brand: { ...brand, "color-primary": "url(#a)" } },
    });
    expect(neutral).toContain('fill="#f4f4f5"');
    expect(unsafe).toBe(neutral);
  });

  it("draws what each design shows, so two designs do not look alike", () => {
    const design = (html: string) =>
      definition([
        decodeCanvasBlock({
          blockId: "page",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "design",
          title: "Launch plan",
          size: "desktop",
          frames: [{ frameId: "home", title: "Home", html }],
        }),
      ]);
    const cart = renderArtifactThumbnail(
      design("<h1>Launch plan</h1><h2>Your cart</h2><p>Two items</p><button>Pay</button>"),
    );
    const search = renderArtifactThumbnail(
      design("<h2>Find a &lt;b&gt; room</h2><input /><p hidden>x</p><p>Results</p>"),
    );
    expect(cart).toContain("Your cart");
    // The card names the artifact, so its picture leaves the title out.
    expect(cart).not.toContain("Launch plan");
    expect(search).toContain("Find a &lt;b&gt;");
    expect(search).not.toBe(cart);
  });

  it("draws the chart's own values rather than a stock shape", () => {
    const tall = renderArtifactThumbnail(definition([chart]));
    const flat = renderArtifactThumbnail(
      definition([
        {
          ...(chart as unknown as Record<string, unknown>),
          series: [
            {
              seriesId: "series-1",
              label: "Signups",
              points: [
                { x: "Mon", y: 40 },
                { x: "Tue", y: 40 },
              ],
            },
          ],
        } as unknown as CanvasBlock,
      ]),
    );

    expect(tall).not.toBe(flat);
  });

  it("never lets artifact text become markup", () => {
    const hostile = '</svg><script>alert(1)</script><svg foo="';
    const heading = decodeCanvasBlock({
      blockId: "heading-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "heading",
      level: 1,
      text: hostile,
    });

    for (const markup of [
      renderArtifactThumbnail(definition([heading])),
      renderArtifactSidecarSvg(definition([], hostile)),
    ]) {
      expect(markup).not.toMatch(/<\s*script/i);
      expect(markup).toContain("&lt;script&gt;");
      expect(markup.match(/<svg/g)).toHaveLength(1);
    }
  });

  it("fills the card with a lone phone screen, in the middle", () => {
    const phone = decodeCanvasBlock({
      ...settingsScreenExampleBlock(),
      device: "phone",
    });
    const markup = renderArtifactThumbnail(definition([phone]));
    const [, dx, dy, scale] =
      /translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/.exec(markup)?.map(Number) ?? [];
    const [, x, y, width, height] =
      /<rect data-mockup-frame[^>]* x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/
        .exec(markup)
        ?.map(Number) ?? [];
    const at = (offset = NaN, value = NaN) => offset + value * (scale ?? NaN);

    // The card is 320 by 200 with a margin of 18.
    expect(at(0, height)).toBeGreaterThan(150);
    expect(at(dy, y)).toBeGreaterThanOrEqual(18);
    expect(at(dy, (y ?? NaN) + (height ?? NaN))).toBeLessThanOrEqual(182);
    expect(Math.abs(at(dx, (x ?? NaN) + (width ?? NaN) / 2) - 160)).toBeLessThan(2);
  });

  it("draws every picture with one margin, one size of words and equally thin lines", () => {
    const heading = (text: string) =>
      decodeCanvasBlock({
        blockId: "title",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "heading",
        level: 2,
        text,
      });
    const prose = (index: number) =>
      decodeCanvasBlock({
        blockId: `prose-${String(index)}`,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "rich-text",
        text: "A few words about the week.",
      });
    const sizeOf = (blocks: ReadonlyArray<CanvasBlock>) =>
      drawnOn(renderArtifactThumbnail(definition(blocks))).words.find(
        ({ said }) => said === "The week",
      )?.size;
    const note = [heading("The week"), prose(0)];
    const report = [...note, prose(1), prose(2), prose(3), prose(4), prose(5), chart];
    expect(sizeOf(note)).toBeGreaterThan(0);
    expect(sizeOf(report)).toBe(sizeOf(note));
    expect(sizeOf([heading("The week"), chart])).toBe(sizeOf(note));

    const drawn = (markup: string) =>
      [
        ...markup.matchAll(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)">(.*?)<\/g>/g),
      ].flatMap(([, , dy, scale, body = ""]) =>
        [...body.matchAll(/<rect[^>]* y="([\d.]+)"[^>]* height="([\d.]+)"/g)].map(
          ([, y, height]) => Number(dy) + (Number(y) + Number(height)) * Number(scale),
        ),
      );
    // Nothing runs past the margin at the foot: what does not fit is left out.
    expect(Math.max(...drawn(renderArtifactThumbnail(definition(report))))).toBeLessThanOrEqual(
      182.5,
    );

    // A phone's outline, grown the most, is as thin as it is at its own size.
    const phone = renderArtifactThumbnail(definition([cartPrototypeExampleBlock()]));
    const [, scale, stroke] =
      /scale\(([\d.]+)\)"><rect[^>]* stroke-width="([\d.]+)"/.exec(phone)?.map(Number) ?? [];
    expect((scale ?? 0) * (stroke ?? 0)).toBeCloseTo(0.8, 1);
  });

  it("leaves the title to the card and draws nothing for an artifact with nothing to draw", () => {
    expect(renderArtifactThumbnail(definition([chart], "Launch plan"))).not.toContain(
      "Launch plan",
    );
    expect(renderArtifactThumbnail(definition([], "Launch plan"))).toBe("");
  });

  it("draws fewer rows of a picture that would be too large, rather than none", () => {
    const markup = renderArtifactThumbnail(definition(opsDashboardExampleBlocks()));

    expect(markup).toContain(">Requests p…<");
    expect(markup.length).toBeLessThanOrEqual(4_096);
  });

  it("produces a preview the contract will accept", () => {
    const pictures = [
      [chart],
      chartExampleBlocks(),
      opsDashboardExampleBlocks(),
      [releaseMindmapBlock()],
      [settingsScreenExampleBlock()],
      [supportFlowBlock()],
      [notificationStatesExampleBlock()],
    ].map((blocks) => renderArtifactThumbnail(definition(blocks)));
    for (const markup of pictures.filter((picture) => picture.length > 0)) {
      expect(() => libraryEntryWithPreview(markup)).not.toThrow();
    }
  });

  it("refuses a preview that could run script or reach outside the picture", () => {
    const hostile = [
      '<svg><rect onload="alert(1)"/></svg>',
      '<svg><a href="javascript:alert(1)"><rect/></a></svg>',
      '<svg><image href="https://example.com/x.png"/></svg>',
      '<svg><foreignObject><img src="x" onerror="alert(1)"/></foreignObject></svg>',
      '<svg><rect style="fill:url(https://example.com/x)"/></svg>',
      '<svg><rect fill="url(https://example.com/x#a)"/></svg>',
      "<svg><!-- --><rect/></svg>",
      "<svg><rect x=1 /></svg>",
      "<svg><rect/></svg><img src=x>",
    ];
    for (const markup of hostile) {
      expect(() => libraryEntryWithPreview(markup), markup).toThrow();
    }
  });

  it("gives up rather than emitting a picture too large to carry", () => {
    const many = Array.from({ length: 400 }, (_unused, index) => ({
      blockId: `heading-${String(index)}`,
      schemaVersion: 1,
      kind: "heading",
      level: 2,
      text: `Section ${String(index)} with a reasonably long title to spend characters`,
    })) as unknown as ReadonlyArray<CanvasBlock>;

    // The layout stops at the bottom edge, so a long artifact still fits; the
    // guard is what protects the contract if that ever stops being true.
    expect(renderArtifactThumbnail(definition(many)).length).toBeLessThanOrEqual(4_096);
  });

  it("draws a pie as wedges and a donut as a ring, not as bars", () => {
    const slices = [
      { x: "Signups", y: 40 },
      { x: "Activation", y: 30 },
      { x: "Retention", y: 20 },
      { x: "Referral", y: 10 },
    ];
    const series = [{ seriesId: "series-1", label: "Funnel", points: slices }];
    const pieBlock = {
      blockId: "pie-1",
      schemaVersion: 1,
      kind: "chart",
      chartType: "pie",
      series,
    } as unknown as CanvasBlock;
    const donutBlock = {
      blockId: "donut-1",
      schemaVersion: 1,
      kind: "chart",
      chartType: "donut",
      series,
    } as unknown as CanvasBlock;

    const pieMarkup = renderArtifactThumbnail(definition([pieBlock], "Funnel"));
    const donutMarkup = renderArtifactThumbnail(definition([donutBlock], "Funnel"));
    const barMarkup = renderArtifactThumbnail(definition([chart], "Signups"));

    // A pie draws wedge paths; the stock bar silhouette draws only rects.
    expect(pieMarkup).toContain('<path d="M');
    expect(pieMarkup).toContain("A ");
    expect(barMarkup).not.toContain("<path");
    // A donut is the pie with a punched hole; both stay distinct pictures.
    expect(donutMarkup).toContain("<circle");
    expect(donutMarkup).not.toBe(pieMarkup);
    expect(pieMarkup).not.toBe(barMarkup);
  });

  it("draws a funnel as narrowing centred stages, a radar as outlines on a rim, and a sankey as bands", () => {
    const funnelMarkup = renderArtifactThumbnail(definition([signupFunnelBlock], "Signups"));
    const radarMarkup = renderArtifactThumbnail(definition([serviceProfileRadarBlock], "Services"));
    const sankeyMarkup = renderArtifactThumbnail(definition([trafficSankeyBlock], "Traffic"));

    // The four stages draw as centred columns, each no wider than the one above.
    const widths = [
      ...funnelMarkup.matchAll(/<rect x="\d+" y="\d+" width="(\d+)" height="\d+" rx=/g),
    ]
      .map((match) => Number(match[1]))
      .slice(-4);
    expect(widths).toHaveLength(4);
    for (let index = 1; index < widths.length; index += 1) {
      expect(widths[index]).toBeLessThanOrEqual(widths[index - 1] ?? 0);
    }
    // One rim plus one outline per series.
    expect(radarMarkup.match(/<polygon/g)).toHaveLength(3);
    // A band per flow from the shared layout, and a column per node.
    expect(sankeyMarkup.match(/<path d="M/g)).toHaveLength(trafficSankeyBlock.links?.length ?? 0);
    for (const markup of [funnelMarkup, radarMarkup, sankeyMarkup]) {
      expect(markup).not.toContain("<script");
    }
  });

  it("draws a bar and line chart with columns and a polyline", () => {
    const block = {
      blockId: "bl-1",
      schemaVersion: 1,
      kind: "chart",
      chartType: "bar-line",
      series: [
        {
          seriesId: "revenue",
          label: "Revenue",
          mark: "bar",
          points: [
            { x: "Q1", y: 10 },
            { x: "Q2", y: 30 },
          ],
        },
        {
          seriesId: "margin",
          label: "Margin",
          mark: "line",
          points: [
            { x: "Q1", y: 4 },
            { x: "Q2", y: 9 },
          ],
        },
      ],
    } as unknown as CanvasBlock;

    const markup = renderArtifactThumbnail(definition([block], "Quarterly"));

    expect(markup).toContain("<polyline");
    expect(markup).toContain("<rect");
  });

  it("keeps stacked and grouped charts distinct pictures of their values", () => {
    const quarters = (seriesId: string, values: ReadonlyArray<number>) => ({
      seriesId,
      label: seriesId,
      points: values.map((y, index) => ({ x: `Q${String(index + 1)}`, y })),
    });
    const stacked = {
      blockId: "stacked-1",
      schemaVersion: 1,
      kind: "chart",
      chartType: "stacked-bar",
      series: [quarters("east", [10, 20, 30]), quarters("west", [30, 20, 10])],
    } as unknown as CanvasBlock;
    const grouped = {
      blockId: "grouped-1",
      schemaVersion: 1,
      kind: "chart",
      chartType: "grouped-bar",
      series: [quarters("east", [10, 20, 30]), quarters("west", [30, 20, 10])],
    } as unknown as CanvasBlock;

    const stackedMarkup = renderArtifactThumbnail(definition([stacked], "Regions"));
    const groupedMarkup = renderArtifactThumbnail(definition([grouped], "Regions"));

    // Both draw columns; their geometry differs, and reversing one series'
    // values changes the picture rather than leaving a stock shape.
    expect(stackedMarkup).toContain("<rect");
    expect(groupedMarkup).toContain("<rect");
    expect(stackedMarkup).not.toBe(groupedMarkup);

    const reshaped = {
      ...(grouped as unknown as Record<string, unknown>),
      series: [quarters("east", [10, 20, 30]), quarters("west", [10, 20, 30])],
    } as unknown as CanvasBlock;
    expect(renderArtifactThumbnail(definition([reshaped], "Regions"))).not.toBe(groupedMarkup);
  });

  it("draws a login sequence and an order state machine as static pictures", () => {
    const sequence = {
      blockId: "login",
      schemaVersion: 1,
      kind: "sequence",
      participants: [
        { participantId: "person", label: "Person" },
        { participantId: "auth", label: "Auth" },
      ],
      messages: [{ messageId: "submit", from: "person", to: "auth", label: "Submit credentials" }],
    } as unknown as CanvasBlock;
    const state = {
      blockId: "order",
      schemaVersion: 1,
      kind: "state",
      states: [
        { stateId: "start", label: "Start", role: "initial" },
        { stateId: "placed", label: "Placed" },
        { stateId: "closed", label: "Closed", role: "final" },
      ],
      transitions: [{ transitionId: "place", source: "start", target: "placed", label: "place" }],
    } as unknown as CanvasBlock;

    const sequenceMarkup = renderArtifactThumbnail(definition([sequence], "Login"));
    const stateMarkup = renderArtifactThumbnail(definition([state], "Order"));

    expect(sequenceMarkup.startsWith("<svg")).toBe(true);
    expect(stateMarkup.startsWith("<svg")).toBe(true);
    expect(sequenceMarkup).toContain("Submit credentials");
    expect(sequenceMarkup).toContain("Person");
    expect(stateMarkup).toContain("Placed");
    expect(stateMarkup).toContain("Closed");
    expect(sequenceMarkup).not.toMatch(/<\s*script/i);
    expect(stateMarkup).not.toMatch(/<\s*script/i);
    expect(sequenceMarkup).not.toBe(stateMarkup);
  });

  it("draws a phone mockup as a frame rather than leaving the preview blank", () => {
    const mockup = {
      blockId: "settings",
      schemaVersion: 1,
      kind: "mockup",
      device: "phone",
      title: "Settings",
      nodes: [
        { nodeId: "window", component: "window", label: "Settings" },
        { nodeId: "wifi", component: "toggle", label: "Wi-Fi", parentId: "window", on: true },
      ],
    } as unknown as CanvasBlock;
    const phone = renderArtifactThumbnail(definition([mockup], "Settings"));
    const desktop = renderArtifactThumbnail(
      definition(
        [
          {
            ...(mockup as unknown as Record<string, unknown>),
            device: "desktop",
          } as unknown as CanvasBlock,
        ],
        "Settings",
      ),
    );

    expect(phone.startsWith("<svg")).toBe(true);
    expect(phone).toContain("<rect");
    expect(phone).not.toMatch(/<\s*script/i);
    expect(phone).not.toBe(desktop);
  });

  it("draws one frame per mockup variant, and a styled screen apart from a wireframe", () => {
    const states = renderArtifactThumbnail(definition([notificationStatesExampleBlock()]));
    const single = renderArtifactThumbnail(definition([settingsScreenExampleBlock()]));
    const frames = (markup: string) => (markup.match(/data-mockup-frame/g) ?? []).length;

    expect(frames(states)).toBe(3);
    expect(frames(single)).toBe(1);
    const wireframe = renderArtifactThumbnail(
      definition([
        decodeCanvasBlock({ ...notificationStatesExampleBlock(), fidelity: "wireframe" }),
      ]),
    );
    expect(wireframe).not.toBe(states);
    expect(states).not.toMatch(/<\s*script/i);
  });

  it("draws a heatmap as one cell per coordinate, with a dashed cell for a gap", () => {
    const matrix = {
      blockId: "commits",
      schemaVersion: 5,
      kind: "heatmap",
      layout: "matrix",
      rows: [
        { rowId: "mon", label: "Mon" },
        { rowId: "tue", label: "Tue" },
      ],
      columns: [
        { columnId: "h09", label: "09" },
        { columnId: "h10", label: "10" },
      ],
      cells: [{ rowId: "mon", columnId: "h09", value: 3 }],
    } as unknown as CanvasBlock;

    const markup = renderArtifactThumbnail(definition([matrix]));

    expect(markup.startsWith("<svg")).toBe(true);
    expect(markup).not.toMatch(/<\s*script/i);
    // A background, then one cell per coordinate the block declares.
    expect((markup.match(/<rect/g) ?? []).length).toBe(5);
    // The coordinate the block does not list is drawn apart from a zero.
    expect(markup).toContain('stroke-dasharray="2 2"');
  });

  it("draws a calendar heatmap from the shared week grid", () => {
    const calendar = {
      blockId: "failures",
      schemaVersion: 5,
      kind: "heatmap",
      layout: "calendar",
      days: [
        { date: "2026-09-01", value: 0 },
        { date: "2026-09-08", value: 5 },
      ],
    } as unknown as CanvasBlock;

    const markup = renderArtifactThumbnail(definition([calendar]));

    expect(markup.startsWith("<svg")).toBe(true);
    expect(markup).not.toMatch(/<\s*script/i);
    // Eight days are laid out between the first and last reading.
    expect((markup.match(/<rect/g) ?? []).length).toBeGreaterThanOrEqual(8);
  });

  it("draws a bar list as a bar and a value per row, with no script", () => {
    const barList = {
      blockId: "hottest-files",
      schemaVersion: 6,
      kind: "bar-list",
      valueLabel: "Edits",
      rows: [
        { label: "apps/web", value: 41 },
        { label: "packages/domain", value: 10 },
      ],
    } as unknown as CanvasBlock;

    const markup = renderArtifactThumbnail(definition([barList], "Hot files"));

    expect(markup.startsWith("<svg")).toBe(true);
    expect(markup).not.toMatch(/<\s*script/i);
    // The background plus one bar per row, and the labels beside them.
    expect(markup).toContain("apps/web");
    expect((markup.match(/<rect/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it("draws a comparison matrix as a grid with the recommended column framed, with no script", () => {
    const matrix = decodeCanvasBlock({
      blockId: "state-store",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "comparison-matrix",
      options: [
        { optionId: "postgres", label: "Postgres" },
        { optionId: "sqlite", label: "SQLite" },
      ],
      criteria: [
        { criterionId: "durability", label: "Crash safety" },
        { criterionId: "offline", label: "Works offline" },
      ],
      cells: [
        { criterionId: "durability", optionId: "postgres", score: 4 },
        { criterionId: "durability", optionId: "sqlite", score: 5 },
        { criterionId: "offline", optionId: "sqlite", glyph: "yes" },
      ],
      recommendedOptionId: "sqlite",
    });

    const markup = renderArtifactThumbnail(definition([matrix], "State store"));

    expect(markup.startsWith("<svg")).toBe(true);
    expect(markup).not.toMatch(/<\s*script/i);
    expect(markup).toContain("SQLite");
    expect(markup).toContain("Crash safety");
    expect(markup).toContain('data-recommended="true"');
  });

  it("draws a display formula as its escaped source and a math paragraph as prose", () => {
    const formula = decodeCanvasBlock({
      blockId: "inequality",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "math",
      layout: "display",
      source: "a<b \\Rightarrow a+c<b+c",
    });
    const sentence = decodeCanvasBlock({
      blockId: "area",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "math",
      layout: "inline",
      runs: [{ text: "A circle covers " }, { math: "\\pi r^2" }],
    });

    const markup = renderArtifactThumbnail(definition([formula, sentence], "Proof"));

    expect(markup.startsWith("<svg")).toBe(true);
    expect(markup).toContain('data-math="display"');
    expect(markup).toContain("a&lt;b \\Rightarrow a+c&lt;b+c");
    expect(markup).toContain('data-math="inline"');
    expect(markup).not.toMatch(/<\s*script|<foreignObject/i);
  });

  it("keeps a recommended option past the visible columns in the comparison matrix thumbnail", () => {
    const options = Array.from({ length: 7 }, (_value, index) => ({
      optionId: `option-${String(index)}`,
      label: `Choice${String(index)}`,
    }));
    const matrix = decodeCanvasBlock({
      blockId: "wide-decision",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "comparison-matrix",
      options,
      criteria: [{ criterionId: "fit", label: "Fit" }],
      cells: options.map((option, index) => ({
        criterionId: "fit",
        optionId: option.optionId,
        score: index,
      })),
      recommendedOptionId: "option-6",
    });

    const markup = renderArtifactThumbnail(definition([matrix], "Wide"));

    expect(markup).toContain("Choice6");
    expect(markup).toContain('data-recommended="true"');
    expect(markup).not.toContain("Choice4");
  });

  it("draws a metric sparkline as a polyline when the block carries one", () => {
    const withSpark = {
      blockId: "metric-1",
      schemaVersion: 6,
      kind: "metric",
      label: "Lines of code",
      value: 1_360_000,
      format: "compact",
      sparkline: [1.2, 1.24, 1.27, 1.36],
      caption: "since last release",
    } as unknown as CanvasBlock;
    const plain = { ...(withSpark as unknown as Record<string, unknown>) };
    delete plain["sparkline"];

    const withMarkup = renderArtifactThumbnail(definition([withSpark]));
    const plainMarkup = renderArtifactThumbnail(definition([plain as unknown as CanvasBlock]));

    expect(withMarkup).toContain("<polyline");
    expect(plainMarkup).not.toContain("<polyline");
  });

  it("draws a deck's slides as the blocks they show, so the picture is not blank", () => {
    const metric = {
      blockId: "signups",
      schemaVersion: 6,
      kind: "metric",
      label: "Weekly signups",
      value: 1_200,
    } as unknown as CanvasBlock;
    const deck = {
      blockId: "talk",
      schemaVersion: 25,
      kind: "deck",
      title: "Review",
      slides: [
        { slideId: "one", blockId: "signups", notes: "Say the number." },
        { slideId: "two", blockId: "chart-1" },
      ],
    } as unknown as CanvasBlock;
    const markup = renderArtifactSidecarSvg(definition([metric, chart, deck]));
    expect(markup).toContain(">Weekly signups<");
    expect(markup).toContain("<rect");
    expect(markup.split(">Weekly signups<")).toHaveLength(2);
    expect(markup).not.toContain("Say the number");
  });

  it("draws a dashboard as a grid of its cells, side by side, each placed block once", () => {
    const markup = renderArtifactSidecarSvg(definition(opsDashboardExampleBlocks()));
    // Each cell is a nested viewport, so a label's place is its cell's.
    const labelAt = (label: string) => {
      const before = markup.slice(0, markup.indexOf(`>${label}<`));
      const match = /<svg x="([0-9.]+)" y="([0-9.]+)"[^>]*>(?:(?!<svg ).)*$/.exec(before);
      if (match === null) throw new Error(`${label} is not drawn in a cell`);
      return { x: Number(match[1]), y: Number(match[2]) };
    };
    const requests = labelAt("Requests per second");
    const latency = labelAt("p95 latency");
    const errors = labelAt("Error rate");
    expect(latency.y).toBe(requests.y);
    expect(errors.y).toBe(requests.y);
    expect(latency.x).toBeGreaterThan(requests.x);
    expect(errors.x).toBeGreaterThan(latency.x);
    expect(markup.split(">Error rate<")).toHaveLength(2);
    expect(markup).toContain(">Service health<");
    expect(markup).not.toContain("<script");
    // The thumbnail is bounded like every other preview.
    expect(renderArtifactThumbnail(definition(opsDashboardExampleBlocks())).length).toBeGreaterThan(
      0,
    );
  });

  it("draws a map block as an inert self-contained SVG thumbnail", () => {
    const mapBlock = {
      blockId: "map-1",
      schemaVersion: 34,
      kind: "map",
      title: "Kyoto",
      markers: [
        { markerId: "m1", label: "Fushimi Inari", lat: 34.9671, lng: 135.7727, order: 1 },
        { markerId: "m2", label: "Kiyomizu-dera", lat: 34.9949, lng: 135.785, order: 2 },
      ],
      routes: [{ routeId: "r1", markerIds: ["m1", "m2"], style: "dashed" }],
    } as unknown as CanvasBlock;
    const thumbnail = renderArtifactThumbnail(definition([mapBlock]));
    expect(thumbnail).toContain("<svg");
    expect(thumbnail).toContain("<polyline");
    expect(thumbnail).toContain("<circle");
    expect(thumbnail).not.toContain("openstreetmap");
    expect(thumbnail).not.toContain("https://");
    // Every projected pin stays inside the 56px map box the card then grows.
    const circleYs = [...thumbnail.matchAll(/<circle[^>]*\scy="(\d+)"/g)].map((m) => Number(m[1]));
    expect(circleYs.length).toBe(2);
    for (const cy of circleYs) {
      expect(cy).toBeGreaterThanOrEqual(0);
      expect(cy).toBeLessThanOrEqual(56);
    }
  });

  it("draws a whiteboard thumbnail as its clusters, without its words", () => {
    const thumbnail = renderArtifactThumbnail(definition([onboardingWorkshopWhiteboardExample()]));
    expect(thumbnail).toContain("<svg");
    expect([...thumbnail.matchAll(/<line /g)]).toHaveLength(4);
    expect(thumbnail).not.toContain("Nobody finds the import button");
    expect(thumbnail).not.toContain("https://");
  });
});

/** What a card draws of one block, in the card's own pixels. */
function drawnOn(markup: string) {
  const [dx = 0, dy = 0, zoom = 1] = (
    /translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/.exec(markup) ?? []
  )
    .slice(1)
    .map(Number);
  const words = [
    ...markup.matchAll(
      /<text x="([\d.]+)" y="([\d.]+)" font-size="([\d.]+)"[^>]*?(?: text-anchor="(\w+)"(?: dominant-baseline="middle")?)?>([^<]*)</g,
    ),
  ].map(([, x, y, size, anchor, said = ""]) => {
    // A letter of the interface face is a little over half as wide as it is high.
    const width = said.length * Number(size) * 0.55;
    const left = Number(x) - (anchor === "middle" ? width / 2 : anchor === "end" ? width : 0);
    return {
      said,
      at: dx + Number(x) * zoom,
      y: dy + Number(y) * zoom,
      size: Number(size) * zoom,
      left: dx + left * zoom,
      right: dx + (left + width) * zoom,
    };
  });
  const lines = [
    ...markup.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g),
  ].map(([, x1, y1, x2, y2]) => ({
    x1: dx + Number(x1) * zoom,
    y1: dy + Number(y1) * zoom,
    x2: dx + Number(x2) * zoom,
    y2: dy + Number(y2) * zoom,
  }));
  const boxes = [
    ...markup.matchAll(/<rect data-node-id="[^"]*" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/g),
  ].map(([, x, width]) => ({
    left: dx + Number(x) * zoom,
    right: dx + (Number(x) + Number(width)) * zoom,
  }));
  return { words, lines, boxes };
}

const LONG_NAMES = [
  "Customer support agent",
  "Payment gateway service",
  "Fraud screening queue",
  "Ledger reconciliation",
  "Notification dispatcher",
];

function longSequence(actors: number) {
  const last = Math.min(actors, 4) - 1;
  return decodeCanvasBlock({
    blockId: "long-sequence",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "sequence",
    participants: LONG_NAMES.slice(0, actors).map((label, index) => ({
      participantId: `actor-${String(index)}`,
      label,
    })),
    messages: [
      [0, 1, "Submit the signed credentials"],
      [last - 1, last, "Validate the payment request"],
      [last, 0, "Return a signed session to the person"],
    ].map(([from, to, label], index) => ({
      messageId: `message-${String(index)}`,
      from: `actor-${String(from)}`,
      to: `actor-${String(to)}`,
      label,
    })),
  });
}

describe("keeping the words in a card's picture clear of each other", () => {
  const long = (kind: string, fields: object) =>
    decodeCanvasBlock({ blockId: kind, schemaVersion: CANVAS_SCHEMA_VERSION, kind, ...fields });
  const wordy: ReadonlyArray<readonly [string, CanvasBlock]> = [
    ...[2, 3, 4, 5].map(
      (actors) => [`a sequence of ${String(actors)} actors`, longSequence(actors)] as const,
    ),
    [
      "a state machine",
      long("state", {
        states: LONG_NAMES.slice(0, 4).map((label, index) => ({ stateId: `s${index}`, label })),
        transitions: [],
      }),
    ],
    [
      "a data model",
      long("er", {
        entities: LONG_NAMES.slice(0, 3).map((label, index) => ({
          entityId: `e${index}`,
          label,
          attributes: [{ attributeId: `a${index}`, name: "id", type: "text" }],
        })),
        relationships: [],
      }),
    ],
    [
      "a comparison",
      long("comparison-matrix", {
        options: LONG_NAMES.map((label, index) => ({ optionId: `o${index}`, label })),
        criteria: [{ criterionId: "c0", label: "Works through a long outage" }],
        cells: [],
      }),
    ],
    [
      "a bar list",
      long("bar-list", {
        valueLabel: "Edits",
        rows: LONG_NAMES.map((label, index) => ({ label, value: 1_234_567 + index })),
      }),
    ],
  ];

  it.each(wordy)("draws no words of %s over others, or past the card", (_kind, block) => {
    const { words } = drawnOn(renderArtifactThumbnail(definition([block])));

    expect(words.length).toBeGreaterThan(2);
    for (const [index, one] of words.entries()) {
      expect(one.left, one.said).toBeGreaterThanOrEqual(0);
      expect(one.right, one.said).toBeLessThanOrEqual(320);
      for (const other of words.slice(index + 1)) {
        if (Math.abs(one.y - other.y) >= one.size) continue;
        const gap = Math.max(one.left, other.left) - Math.min(one.right, other.right);
        expect(gap, `${one.said} beside ${other.said}`).toBeGreaterThan(0);
      }
    }
  });

  it("stands each actor over its lifeline and each message between the two it joins", () => {
    const { words, lines } = drawnOn(renderArtifactThumbnail(definition([loginSequenceBlock()])));
    const lifelines = lines.filter((line) => line.x1 === line.x2).map((line) => line.x1);
    const at = (said: string) => words.find((drawn) => drawn.said === said)?.at;

    expect(lifelines).toHaveLength(3);
    expect(["Person", "Browser", "Auth"].map(at)).toEqual(lifelines);
    // The whole message is read, in the middle of its line but for a rounding.
    const submit = lines.find((line) => line.y1 === line.y2);
    const middle = ((submit?.x1 ?? 0) + (submit?.x2 ?? 0)) / 2;
    expect(Math.abs((at("Submit credentials") ?? 0) - middle)).toBeLessThan(1);
  });

  it("leaves out a message to an actor the picture does not draw", () => {
    const block = {
      ...(longSequence(5) as unknown as { readonly messages: ReadonlyArray<object> }),
      messages: [
        { messageId: "drawn", from: "actor-0", to: "actor-1", label: "Open" },
        { messageId: "past", from: "actor-3", to: "actor-4", label: "Send mail" },
      ],
    } as unknown as CanvasBlock;
    const markup = renderArtifactThumbnail(definition([block]));

    expect(markup).toContain(">Open<");
    expect(markup).not.toContain("Send mail");
    expect(markup).not.toContain("Notification");
  });

  it("gives a lane's name room before the line beside it", () => {
    const { words, lines } = drawnOn(renderArtifactThumbnail(definition([supportFlowBlock()])));
    const name = words.find((drawn) => drawn.said === "Engineering");
    const divider = lines[0]?.x1 ?? 0;

    expect(name).toBeDefined();
    expect(divider - (name?.right ?? divider)).toBeGreaterThan(5);
  });

  const diagram = (nodes: ReadonlyArray<object>, fields: object = {}) =>
    drawnOn(
      renderArtifactThumbnail(
        definition([
          long("diagram", {
            flow: "right",
            nodes: nodes.map((node, index) => ({ nodeId: `n${index}`, ...node })),
            edges: [],
            ...fields,
          }),
        ]),
      ),
    );

  it.each([1, 2])("cuts long names to their boxes in a diagram of %i, and no others", (count) => {
    const long = ["Reconcile the warehouse ledger", "Announce the numbers to everyone"];
    const { words, boxes } = diagram(long.slice(0, count).map((label) => ({ label })));
    expect(boxes).toHaveLength(count);
    for (const [index, box] of boxes.entries()) {
      expect(words[index]?.said).toMatch(/\w…$/);
      expect(words[index]?.left).toBeGreaterThan(box.left);
      expect(words[index]?.right).toBeLessThan(box.right);
    }

    const whole = ["Sign-in service", "Validate the signature"].slice(0, count);
    const fits = diagram(whole.map((label) => ({ label })));
    expect(fits.words.map((drawn) => drawn.said)).toEqual(whole);
  });

  it("cuts a diagram's name sooner beside an icon and in a diamond, and a group's to its frame", () => {
    const label = "Reconcile the warehouse ledger with the payments of the last quarter";
    const letters = (node: object) => diagram([{ label, ...node }]).words[0]?.said.length ?? 0;
    expect(letters({ icon: "database" })).toBeLessThan(letters({}));
    expect(letters({ role: "decision" })).toBeLessThan(letters({}));

    const [group, inside] = diagram([{ label: "Ledger" }], {
      groups: [{ groupId: "group", label, nodeIds: ["n0"] }],
    }).words;
    expect(group?.said).toMatch(/^Reconcile .*…$/);
    expect(inside?.said).toBe("Ledger");
  });

  it.each([
    ["Arabic", "مرحبا ".repeat(16), "…\u200f"],
    ["Hebrew, cut in a number", `שלום ${"2026-".repeat(20)}`, "…\u200f"],
    ["Latin, then Arabic", `Sign-in ${"مرحبا ".repeat(16)}`, "…\u200f"],
    ["Arabic, then Latin", `مرحبا ${"Sign-in ".repeat(12)}`, "…"],
    ["Latin", "Sign-in ".repeat(12), "…"],
  ])("stands the dots of cut words where they were cut: %s", (_script, words, dots) => {
    const label = words.trim();
    const card = renderArtifactThumbnail(
      definition([long("status", { label, value: label, tone: "success" })]),
    );
    const node = { nodeId: "n", label: "Ledger", detail: label };
    const page = renderArtifactSidecarSvg(
      definition([long("diagram", { nodes: [node], edges: [] })], label),
    );

    const ends = [card, page].flatMap((markup) => [...markup.matchAll(/…[^<]*/g)].map(String));
    expect(ends).toEqual([dots, dots, dots, dots]);
    expect(() => libraryEntryWithPreview(card)).not.toThrow();
  });

  it("gives the mark after the dots of right-to-left words no room of its own", () => {
    // The host takes these letters to be equally wide.
    const picture = (letter: string) => {
      const label = letter.repeat(60);
      const people = [0, 1, 2].map((index) => ({ participantId: `p${index}`, label }));
      const messages = [{ messageId: "m", from: "p0", to: "p2", label }];
      return renderArtifactThumbnail(
        definition([long("sequence", { participants: people, messages })]),
      );
    };
    const hebrew = picture("ש");
    expect(hebrew).toContain("…\u200f<");
    expect(hebrew.replaceAll("…\u200f", "…").replaceAll("ש", "ж")).toBe(picture("ж"));
  });

  it("cuts a long heading to the card on a page of text alone", () => {
    const { words } = drawnOn(
      renderArtifactThumbnail(
        definition([
          long("heading", { level: 1, text: "Quarterly review of the platform migration plan" }),
          long("rich-text", { text: "A few words." }),
        ]),
      ),
    );

    expect(words[0]?.said).toMatch(/^Quarterly review .*…$/);
    expect(words[0]?.right).toBeLessThan(320);
  });

  it("sets a long number smaller before it cuts it, and never over its line", () => {
    const metric = (value: string) =>
      renderArtifactThumbnail(
        definition([long("metric", { label: "Revenue", value, sparkline: [1, 4, 2, 6] })]),
      );

    expect(metric("1,840")).toContain("<polyline");
    const whole = metric("1,284,900,120 kr");
    expect(whole).toContain(">1,284,900,120 kr<");
    expect(whole).not.toContain("<polyline");
    const smaller = metric("1,284,900,120 kr this month");
    expect(smaller).toContain('font-size="10"');
    expect(smaller).toContain(">1,284,900,120 kr this month<");
  });

  it("stands a calendar in the middle of the card, its days square and evenly apart", () => {
    const calendar = heatmapExampleBlocks().find((block) => block.layout === "calendar");
    if (calendar === undefined) throw new Error("The calendar example is missing.");
    const markup = renderArtifactThumbnail(definition([calendar]));
    const [dx = 0, , zoom = 1] = (
      /translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/.exec(markup) ?? []
    )
      .slice(1)
      .map(Number);
    const days = [
      ...markup.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g),
    ].map((match) => match.slice(1).map(Number) as [number, number, number, number]);
    const steps = (values: ReadonlyArray<number>) => {
      const places = [...new Set(values)].sort((a, b) => a - b);
      return [...new Set(places.slice(1).map((place, index) => place - (places[index] ?? 0)))];
    };
    const left = Math.min(...days.map(([x]) => x));
    const right = Math.max(...days.map(([x, , width]) => x + width));

    expect(days.length).toBeGreaterThan(7);
    expect(days.every(([, , width, height]) => width === height)).toBe(true);
    expect(steps(days.map(([x]) => x))).toHaveLength(1);
    expect(steps(days.map(([, y]) => y))).toEqual(steps(days.map(([x]) => x)));
    expect(Math.abs(dx + ((left + right) / 2) * zoom - 160)).toBeLessThan(4);
  });
});
