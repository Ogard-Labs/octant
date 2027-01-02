import { DEFAULT_ARTIFACT_PALETTE } from "@octant/domain/artifact-picture-palette";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { formatCanvasNumber } from "@octant/domain/canvas-number-format";
import {
  chartExampleBlocks,
  designBriefExample,
  launchGanttExample,
  layoutCanvasDiagram,
  notificationStatesExampleBlock,
  onboardingWorkshopWhiteboardExample,
  opsDashboardExampleBlocks,
  settingsScreenExampleBlock,
} from "@octant/domain";
import {
  CANVAS_EXPORT_BODY_MAX_BYTES,
  CANVAS_HTML_FILE_IMAGES_MAX_BYTES,
} from "@octant/contracts/canvas-export";
import { contrastRatio } from "@octant/theme/color";
import { DEFAULT_LIGHT_TOKENS } from "@octant/theme/tokens";
import { describe, expect, it } from "vitest";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { canvasDesignSystemSeries } from "@octant/domain/canvas-design-system-policy";
import { EXPORT_SERIES_COLORS } from "./canvasExportChart";
import { drawCanvasExportMindmap, drawCanvasExportWhiteboard } from "./canvasExportDiagrams";
import {
  renderArtifactDocument,
  renderArtifactHtml,
  renderArtifactMarkdown,
  renderCanvasHtmlFile,
} from "./artifactDocumentRender";
import { drawCanvasDiagramLayout, renderArtifactSidecarSvg } from "./artifactRender";

function definition(blocks: ReadonlyArray<CanvasBlock>, title = "Launch plan") {
  return { title, blocks };
}

const heading = {
  blockId: "heading-1",
  schemaVersion: 1,
  kind: "heading",
  level: 1,
  text: "Scope",
} as unknown as CanvasBlock;

const prose = {
  blockId: "text-1",
  schemaVersion: 1,
  kind: "rich-text",
  text: "Ship the reading copy.",
} as unknown as CanvasBlock;

const metric = {
  blockId: "metric-1",
  schemaVersion: 1,
  kind: "metric",
  label: "Signups",
  value: 12,
} as unknown as CanvasBlock;

const MARKDOWN = `# Launch plan

## Scope

Ship the reading copy.

Signups: 12
`;

// The document's own policy comes first in its head, so nothing it holds can
// load from anywhere; its one stylesheet sits between the head and the body.
const HTML_HEAD =
  "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Launch plan</title><style>";
const HTML_BODY =
  '</style></head><body><main><h1>Launch plan</h1><h2>Scope</h2><p>Ship the reading copy.</p><div class="metrics"><div class="metric"><span class="muted">Signups</span><span class="value">12</span></div></div></main></body></html>\n';

describe("rendering a canvas as a document", () => {
  it("snapshots the markdown and html reading of the same blocks", () => {
    const source = definition([heading, prose, metric]);

    expect(renderArtifactMarkdown(source)).toEqual({
      kind: "rendered",
      title: "Launch plan",
      body: MARKDOWN,
      writesDesignMarkup: false,
    });
    const html = renderArtifactHtml(source);
    expect(html).toMatchObject({
      kind: "rendered",
      title: "Launch plan",
      writesDesignMarkup: false,
    });
    if (html.kind !== "rendered") return;
    expect(html.body.startsWith(HTML_HEAD)).toBe(true);
    expect(html.body.endsWith(HTML_BODY)).toBe(true);
    const style = html.body.slice(HTML_HEAD.length, html.body.length - HTML_BODY.length);
    // One stylesheet and nothing else: no markup, and no address it could load.
    expect(style).not.toMatch(/[<>]|url\(|@import/);
  });

  it("writes a finished document's header, contents, captions, references, notes, and code language", () => {
    const v = CANVAS_SCHEMA_VERSION;
    const blocks = [
      decodeCanvasBlock({
        blockId: "s",
        schemaVersion: v,
        kind: "heading",
        level: 2,
        text: "Summary",
      }),
      decodeCanvasBlock({
        blockId: "p",
        schemaVersion: v,
        kind: "rich-text",
        text: "Costs fell ([the table](#block-costs)).[^ops]\n\n[^ops]: Operations only.",
      }),
      decodeCanvasBlock({
        blockId: "d",
        schemaVersion: v,
        kind: "heading",
        level: 3,
        text: "Detail",
      }),
      decodeCanvasBlock({
        blockId: "costs",
        schemaVersion: v,
        kind: "table",
        columns: [{ id: "team", label: "Team", type: "text" }],
        rows: [{ id: "r1", cells: ["Ops"] }],
        figure: { caption: "Costs by team" },
      }),
      decodeCanvasBlock({
        blockId: "code",
        schemaVersion: v,
        kind: "code-excerpt",
        language: "typescript",
        code: "const total = 1;",
      }),
    ];
    const source = {
      title: "Quarterly review",
      blocks,
      document: {
        subtitle: "What changed",
        byline: "Finance",
        date: "2026-10-04",
        status: { label: "Draft", tone: "info" as const },
        contents: true as const,
        page: { size: "a4" as const, cover: true as const, footer: "Internal" },
      },
    };
    const markdown = renderArtifactMarkdown(source);
    expect(markdown.kind).toBe("rendered");
    if (markdown.kind !== "rendered") return;
    expect(markdown.body).toContain(
      "# Quarterly review\n\n*What changed*\n\nFinance · 4 October 2026 · Draft\n",
    );
    expect(markdown.body).toContain("## Contents\n\n- Summary\n  - Detail");
    expect(markdown.body).toContain("Costs fell (Table 1).[1]");
    expect(markdown.body).toContain("**Table 1.** Costs by team");
    expect(markdown.body).toContain("```typescript\nconst total = 1;\n```");
    expect(markdown.body).toContain("## Notes\n\n1. Operations only.");
    expect(markdown.body).not.toContain("[^ops]");
    expect(markdown.body).not.toContain("#block-");

    const html = renderArtifactHtml(source);
    expect(html.kind).toBe("rendered");
    if (html.kind !== "rendered") return;
    expect(html.body).toContain(
      '<header class="cover"><h1>Quarterly review</h1><p class="subtitle">What changed</p><p class="byline"><span>Finance · 4 October 2026</span><span class="status">Draft</span></p></header>',
    );
    expect(html.body).toContain('<p class="caption"><strong>Table 1.</strong> Costs by team</p>');
    expect(html.body).toContain(
      '<figure class="code"><figcaption>typescript</figcaption><pre>const total = 1;</pre></figure>',
    );
    expect(html.body).toContain(
      '@media print{@page { size: A4; margin: 20mm; @bottom-left { content: "Internal";',
    );
  });

  it("reads a page's running header and footer as every other line it writes", () => {
    const html = renderArtifactHtml({
      title: "Quarterly review",
      blocks: [
        decodeCanvasBlock({
          blockId: "p",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          text: "Costs fell.",
        }),
      ],
      document: {
        page: {
          size: "a4" as const,
          header: "Draft from /Users/someone/Private/plan.md",
          footer: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
        },
      },
    });
    expect(html.kind).toBe("rendered");
    if (html.kind !== "rendered") return;
    expect(html.body).toContain('@top-center { content: "[redacted]";');
    expect(html.body).toContain('@bottom-left { content: "[redacted]";');
    expect(html.body).not.toContain("/Users/someone");
    expect(html.body).not.toContain("ghp_");
  });

  it("draws a callout as an even hairline box with a dot in its tone's ink before its first line", () => {
    const callout = decodeCanvasBlock({
      blockId: "watch",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "callout",
      tone: "warning",
      title: "Worth watching",
      text: "Signups dipped on Tuesday.",
    });
    const html = renderArtifactHtml(definition([callout]));
    expect(html.kind).toBe("rendered");
    if (html.kind !== "rendered") return;
    expect(html.body).toContain(
      '<aside class="callout callout--warning"><strong>Worth watching</strong><p>Signups dipped on Tuesday.</p></aside>',
    );
    // The tone is a mark in its own ink and nothing else: no edge of the box
    // takes it, as the frame kit's callout and the Canvas's own block draw it.
    expect(html.body).not.toContain("border-left");
    expect(html.body).toMatch(/\.callout\{border:1px solid [^;]+;border-radius:8px;/);
    expect(html.body).toContain(
      `.callout--warning :first-child::before{border-color:${DEFAULT_LIGHT_TOKENS["warning-text"] ?? "#141414"}}`,
    );
  });

  it("exports a decision form's questions under their sections, with no answers", () => {
    const form = decodeCanvasBlock({
      blockId: "decisions",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Two decisions",
      questions: [
        { id: "a", prompt: "Who?", selection: "single", options: [{ id: "x", label: "Anyone" }] },
        { id: "b", prompt: "How far?", selection: "single", options: [{ id: "y", label: "All" }] },
      ],
      sections: [
        { id: "s1", title: "Access", intro: "Who and how far", questionIds: ["a"] },
        { id: "s2", title: "Reach", questionIds: ["b"] },
      ],
    });
    const rendered = renderArtifactMarkdown(definition([form]));
    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toBe(
      "# Launch plan\n\nTwo decisions\n\n## Access\n\nWho and how far\n\n### Who?\n\n- Anyone\n\n## Reach\n\n### How far?\n\n- All\n",
    );
  });

  it("keeps a table cell that ends in a backslash from splitting the row", () => {
    const table = {
      blockId: "table-1",
      schemaVersion: 1,
      kind: "table",
      columns: [{ columnId: "pattern", label: "Pattern" }],
      rows: [["one\\|two"]],
    } as unknown as CanvasBlock;

    const rendered = renderArtifactMarkdown(definition([table]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    const row = rendered.body.split("\n").find((line) => line.includes("one"));
    // One cell: the backslash and the pipe are both escaped, so only the two outer
    // pipes delimit.
    expect(row).toBe("| one\\\\\\|two |");
  });

  it("exports a row that carries an id as its cells, in the author's order", () => {
    const table = decodeCanvasBlock({
      blockId: "vendors",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [
        { id: "vendor", label: "Vendor", type: "text" },
        { id: "price", label: "Price", type: "number" },
      ],
      rows: [{ id: "acme", cells: ["Acme", 12] }, ["Globex", 9]],
    });

    const rendered = renderArtifactMarkdown(definition([table]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toContain("| Acme | 12 |\n| Globex | 9 |");
    expect(rendered.body).not.toContain("acme");
  });

  it("does not emit script or an external reference", () => {
    const html = renderArtifactHtml(definition([], "</title><script>alert(1)</script><title>"));

    expect(html.kind).toBe("rendered");
    if (html.kind !== "rendered") return;
    expect(html.body).not.toMatch(/<script/i);
    expect(html.body).toContain("&lt;script&gt;");
    expect(html.body).not.toMatch(/\b(?:src|href)=/i);
  });

  it("redacts text the share filter would not let leave the host", () => {
    const markdown = renderArtifactMarkdown(
      definition([
        {
          ...prose,
          text: "token sk-proj-abcdefghij0123456789",
        } as unknown as CanvasBlock,
      ]),
    );

    expect(markdown.kind).toBe("rendered");
    if (markdown.kind !== "rendered") return;
    expect(markdown.body).toContain("[redacted]");
    expect(markdown.body).not.toContain("sk-proj-");
  });

  it("reads an exported number through the format the block names", () => {
    // The document a destination receives is the same reading the screen
    // shows, so a named format is applied on export too, not only in the app.
    const formatted = renderArtifactMarkdown(
      definition([
        {
          blockId: "metric-format",
          schemaVersion: 1,
          kind: "metric",
          label: "Requests",
          value: 1_360_000,
          format: "compact",
        } as unknown as CanvasBlock,
      ]),
    );

    expect(formatted.kind).toBe("rendered");
    if (formatted.kind !== "rendered") return;
    expect(formatted.body).toContain(`Requests: ${formatCanvasNumber(1_360_000, "compact")}`);
    expect(formatted.body).not.toContain("1360000");
  });

  it("writes a sankey as its flows and a funnel or radar as every reading", () => {
    const blocks = ["sankey", "funnel", "radar"].map((chartType) => {
      const block = chartExampleBlocks().find((candidate) => candidate.chartType === chartType);
      if (block === undefined) throw new Error(`${chartType} example is missing.`);
      return block;
    });
    const rendered = renderArtifactMarkdown(definition(blocks));
    if (rendered.kind !== "rendered") throw new Error("expected a rendered document");
    expect(rendered.body).toContain("- Search → Docs = 5.2K");
    expect(rendered.body).toContain("- Visitors: Paid = 410");
    expect(rendered.body).toContain("- Self-hosted: Control = 5");
    const html = renderArtifactHtml(definition(blocks));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    expect(html.body).toContain("Search → Docs = 5.2K");
  });

  it("draws a waterfall, a bullet, and a slope chart, and lists every reading under each", () => {
    const blocks = ["waterfall", "bullet", "slope"].map((chartType) => {
      const block = chartExampleBlocks().find((candidate) => candidate.chartType === chartType);
      if (block === undefined) throw new Error(`${chartType} example is missing.`);
      return block;
    });
    const markdown = renderArtifactMarkdown(definition(blocks));
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("- Last year: total 420");
    expect(markdown.body).toContain("- Support costs: \u2212140, running total 555");
    expect(markdown.body).toContain("- This year: total 510");
    expect(markdown.body).toContain("- North: 84, goal 90, 93.3% of goal, band 3 of 3");
    expect(markdown.body).toContain("- Free: 6.9 at Spring, 6.4 at Autumn, \u22120.5 (\u22127.2%)");
    expect(markdown.body).toContain("- Pro: 7.8 at Spring, 8.0 at Autumn, +0.2 (+2.6%)");
    const html = renderArtifactHtml(definition(blocks));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    // A bullet's reading follows its own row's marks rather than the axis's
    // far end, and a slope writes Pro's 8 as 8.0 beside its 7.8.
    const north = /<text x="([\d.]+)"([^>]*)>84<\/text>/.exec(html.body);
    expect(north?.[2]).not.toContain("text-anchor");
    expect(Number(north?.[1])).toBeLessThan(500);
    expect(html.body).toContain(">Pro 7.8</text>");
    expect(html.body).toContain(">8.0 Pro</text>");
    expect(html.body).toContain('aria-label="waterfall chart of 6 steps"');
    expect(html.body).toContain('aria-label="bullet chart of 3 rows against their goals"');
    expect(html.body).toContain("Price rise: +180, running total 600");
    // A rise takes the first series colour and a fall the second, each keyed in words.
    expect(html.body).toContain(`fill="${EXPORT_SERIES_COLORS[0] ?? ""}"`);
    expect(html.body).toContain(`fill="${EXPORT_SERIES_COLORS[1] ?? ""}"`);
    expect(html.body).toContain("Fall");
  });

  it("writes a sheet's summaries under it, each a table of its groups and the row over them", () => {
    const book = decodeCanvasBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "seats",
      kind: "spreadsheet",
      title: "Seats",
      sheets: [
        {
          sheetId: "seats",
          name: "Seats",
          columns: [
            { id: "team", label: "Team", type: "text" },
            { id: "hours", label: "Hours", type: "number" },
          ],
          rows: [
            { id: "r1", cells: ["North", 4] },
            { id: "r2", cells: ["South", 2] },
            { id: "r3", cells: ["North", 3] },
          ],
          summaries: [
            {
              summaryId: "by-team",
              groupBy: ["team"],
              values: [{ columnId: "hours", total: "average" }],
            },
          ],
        },
      ],
    });
    const markdown = renderArtifactMarkdown(definition([book]));
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("#### Hours by Team");
    expect(markdown.body).toContain("| Team | Average of Hours |");
    expect(markdown.body).toContain(`| North | ${formatCanvasNumber(3.5)} |`);
    expect(markdown.body).toContain("| All rows | 3 |");
    expect(markdown.body.indexOf("| North | 4 |")).toBeLessThan(
      markdown.body.indexOf("#### Hours by Team"),
    );
  });

  it("draws a data story step by step, each with the chart in its state, and the readings once", () => {
    const story = chartExampleBlocks().find((block) => String(block.blockId) === "plan-mix-story");
    if (story === undefined) throw new Error("Story example is missing.");
    const markdown = renderArtifactMarkdown(definition([story]));
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("##### 1. Pro led as the year began");
    expect(markdown.body).toContain("Highlights Pro.");
    expect(markdown.body).toContain("##### 2. Team caught up in the summer");
    expect(markdown.body).toContain("Shows Q2 through Q4. Notes Team at Q3: Shared workspaces");
    expect(markdown.body).toContain("##### 3. Team now leads");
    // The steps come in order, and the whole chart's readings follow once.
    expect(markdown.body.indexOf("##### 1.")).toBeLessThan(markdown.body.indexOf("##### 2."));
    expect(markdown.body.indexOf("##### 2.")).toBeLessThan(markdown.body.indexOf("##### 3."));
    expect(markdown.body.split("- Team: Q1 = 410")).toHaveLength(2);
    const html = renderArtifactHtml(definition([story]));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    const steps = html.body.split("<h5>").slice(1);
    expect(steps).toHaveLength(3);
    const team = `stroke="${EXPORT_SERIES_COLORS[0] ?? ""}"`;
    const pro = `stroke="${EXPORT_SERIES_COLORS[1] ?? ""}"`;
    // The first step keeps the hue on Pro, the last on Team, and the middle
    // step, which highlights nothing, on both, with its note on the picture.
    expect(steps[0]).toContain(pro);
    expect(steps[0]).not.toContain(team);
    expect(steps[1]).toContain(team);
    expect(steps[1]).toContain(pro);
    expect(steps[1]).toMatch(/<text[^>]*>Shared workspaces<\/text>/);
    // The note is haloed in the chart's ground, so the line under it never
    // shows through its words.
    expect(steps[1]).toMatch(
      /<text[^>]* stroke="[^"]+" stroke-width="5" stroke-linejoin="round" paint-order="stroke">Shared workspaces<\/text>/,
    );
    expect(steps[2]).toContain(team);
    expect(steps[2]).not.toContain(pro);
  });

  it("writes a chart's title, subtitle, and callouts into the file and onto its picture", () => {
    const blocks = ["line", "bar"].map((chartType) => {
      const block = chartExampleBlocks().find((candidate) => candidate.chartType === chartType);
      if (block === undefined) throw new Error(`${chartType} example is missing.`);
      return block;
    });
    const rendered = renderArtifactMarkdown(definition(blocks));
    if (rendered.kind !== "rendered") throw new Error("expected a rendered document");
    expect(rendered.body).toContain("#### Up 2,304 subscribers this year, most of it before May");
    expect(rendered.body).toContain("Email subscribers at the end of each month, 2026");
    expect(rendered.body).toContain("- Subscribers: Jan = 7,808 — +344 on Jan 25");
    expect(rendered.body).toContain("- Net new: Sep = 210 — +210 (highlighted)");
    const html = renderArtifactHtml(definition(blocks));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    // The callout is drawn on the picture, not only listed under it.
    expect(html.body).toMatch(/<text[^>]*>\+344 on Jan 25<\/text>/);
  });

  it("writes a benchmark's readings with their unit and budget, and draws its bars on their side", () => {
    const benchmark = chartExampleBlocks().find(
      (block) => String(block.blockId) === "latency-budget",
    );
    if (benchmark === undefined) throw new Error("Benchmark example is missing.");
    const rendered = renderArtifactMarkdown(definition([benchmark]));
    if (rendered.kind !== "rendered") throw new Error("expected a rendered document");
    expect(rendered.body).toContain(
      "- 5,041 messages: Text search = 144.1 ms (above 16.7 ms (60 Hz))",
    );
    expect(rendered.body).toContain("- 2,541 messages: Scroll 25 rows (p99) = 1.17 ms\n");
    expect(rendered.body).toContain("- 16.7 ms (60 Hz): 16.67 ms (reference line)");
    const html = renderArtifactHtml(definition([benchmark]));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    // The picture names each operation in its gutter, writes each value at its
    // bar, draws the budgets dashed, and reads the log axis by decade.
    expect(html.body).toMatch(/<text[^>]*text-anchor="end"[^>]*>Scroll 25 rows \(p99\)<\/text>/);
    expect(html.body).toMatch(/<text[^>]*>144\.1 ms<\/text>/);
    expect(html.body).toMatch(/<text[^>]*>316× slower<\/text>/);
    expect(html.body).toContain('stroke-dasharray="4 3"');
    expect(html.body).toMatch(/<text[^>]*>1,000 ms<\/text>/);
    expect(html.body).toContain("Above 16.7 ms (60 Hz)");
  });

  it("writes a negative bar's value under its foot, as the screen does, not above the baseline", () => {
    const change = decodeCanvasBlock({
      blockId: "change",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "bar",
      valueLabels: true,
      series: [
        {
          seriesId: "delta",
          label: "Delta",
          points: [
            { x: "Up", y: 30 },
            { x: "Down", y: -20 },
          ],
        },
      ],
    });
    const html = renderArtifactHtml(definition([change]));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    const edge = DEFAULT_LIGHT_TOKENS["border-strong"];
    const baseline = Number(
      new RegExp(`<line [^>]*y1="([\\d.]+)"[^>]*stroke="${edge}"`).exec(html.body)?.[1],
    );
    const textY = (text: string) =>
      Number(new RegExp(`<text [^>]*y="([\\d.]+)"[^>]*>${text}</text>`).exec(html.body)?.[1]);
    expect(textY("30")).toBeLessThan(baseline);
    expect(textY("-20")).toBeGreaterThan(baseline);
  });

  it("writes a metric's target and the side its value is on, and a review screenshot's badge and title", () => {
    const budgeted = decodeCanvasBlock({
      blockId: "date-grouping",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label: "Date grouping",
      value: 33.3,
      unit: "ms",
      target: 16.67,
      goodDirection: "down",
    });
    const screenshot = decodeCanvasBlock({
      blockId: "workspace-dark",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      keptImage: { sha256: "c".repeat(64), byteLength: 2_048 },
      alt: "The full workspace in dark mode",
      title: "Full workspace (dark)",
      badge: { label: "P1", tone: "danger" },
      caption: "Toolbar pills break.",
    });
    const rendered = renderArtifactMarkdown(definition([budgeted, screenshot]));
    if (rendered.kind !== "rendered") throw new Error("expected a rendered document");
    expect(rendered.body).toContain("Date grouping: 33.3 ms (over the 16.67 ms budget)");
    expect(rendered.body).toContain(
      "[P1] Full workspace (dark) — The full workspace in dark mode — Toolbar pills break.",
    );
    const html = renderArtifactHtml(definition([budgeted]));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    expect(html.body).toContain('<span class="value bad">33.3');
    expect(html.body).toContain("Over the 16.67 ms budget");
  });

  it("writes a treemap as an indented table of every measure", () => {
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

    const rendered = renderArtifactMarkdown(definition([treemap]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toContain("| Item | Lines of code | Edits |");
    // A leaf row is indented under its group, and the group's readings are its sum.
    expect(rendered.body).toContain("| \u00A0\u00A0A | 10 | 2 |");
    expect(rendered.body).toContain("| Root | 40 | 7 |");
  });

  it("writes a heatmap matrix as a table of every coordinate and its total", () => {
    const matrix = {
      blockId: "commits",
      schemaVersion: 5,
      kind: "heatmap",
      layout: "matrix",
      valueLabel: "Commits",
      rows: [
        { rowId: "mon", label: "Mon" },
        { rowId: "tue", label: "Tue" },
      ],
      columns: [
        { columnId: "h09", label: "09" },
        { columnId: "h10", label: "10" },
      ],
      cells: [
        { rowId: "mon", columnId: "h09", value: 3 },
        { rowId: "tue", columnId: "h10", value: 6 },
      ],
    } as unknown as CanvasBlock;

    const rendered = renderArtifactMarkdown(definition([matrix]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toContain("| Row | 09 | 10 | Total |");
    // A coordinate the block does not list reads as an empty cell, not a zero.
    expect(rendered.body).toContain("| Mon | 3 |  | 3 |");
    expect(rendered.body).toContain("| Tue |  | 6 | 6 |");
  });

  it("writes a calendar heatmap as a dated list of readings", () => {
    const calendar = {
      blockId: "failures",
      schemaVersion: 5,
      kind: "heatmap",
      layout: "calendar",
      valueLabel: "Test failures",
      days: [
        { date: "2026-09-01", value: 0 },
        { date: "2026-09-02", value: 4, note: "Flaky suite" },
      ],
    } as unknown as CanvasBlock;

    const rendered = renderArtifactMarkdown(definition([calendar]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toContain("| Date | Test failures | Note |");
    expect(rendered.body).toContain("| 2026-09-01 | 0 |  |");
    expect(rendered.body).toContain("| 2026-09-02 | 4 | Flaky suite |");
  });

  it("writes a bar list as a ranked table with an optional second reading", () => {
    const barList = decodeCanvasBlock({
      blockId: "hottest-files",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "bar-list",
      valueLabel: "Edits",
      secondaryLabel: "Lines",
      rows: [
        { label: "packages/domain", value: 33 },
        { label: "apps/web", value: 41, secondaryValue: 1189 },
      ],
    });

    const rendered = renderArtifactMarkdown(definition([barList]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toContain("| Item | Edits | Lines |");
    // A row without a second reading leaves an empty cell rather than a zero.
    const largest = `| apps/web | 41 | ${formatCanvasNumber(1189)} |`;
    const smaller = "| packages/domain | 33 |  |";
    expect(rendered.body).toContain(largest);
    expect(rendered.body).toContain(smaller);
    // The export ranks largest first, as the screen and the preview do.
    expect(rendered.body.indexOf(largest)).toBeLessThan(rendered.body.indexOf(smaller));
  });

  it("writes a comparison matrix as a table with each option's weighted score, its notes, and the recommendation", () => {
    const matrix = decodeCanvasBlock({
      blockId: "state-store",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "comparison-matrix",
      options: [
        { optionId: "postgres", label: "Postgres" },
        { optionId: "sqlite", label: "SQLite" },
      ],
      criteria: [
        { criterionId: "durability", label: "Crash safety", weight: 3 },
        { criterionId: "ops", label: "Operational cost", prefer: "lower" },
        { criterionId: "offline", label: "Works offline" },
      ],
      cells: [
        { criterionId: "durability", optionId: "postgres", score: 5 },
        { criterionId: "durability", optionId: "sqlite", score: 5, note: "WAL with full sync" },
        { criterionId: "ops", optionId: "postgres", score: 5 },
        { criterionId: "ops", optionId: "sqlite", score: 1 },
        { criterionId: "offline", optionId: "postgres", glyph: "partial" },
      ],
      scoreRange: { min: 1, max: 5 },
      recommendedOptionId: "sqlite",
      recommendation: "No server to run.",
    });

    const markdown = renderArtifactMarkdown(definition([matrix]));
    expect(markdown.kind).toBe("rendered");
    if (markdown.kind !== "rendered") return;
    expect(markdown.body).toContain("| Criterion | Weight | Postgres | SQLite (recommended) |");
    expect(markdown.body).toContain("| Crash safety | 3 | 5 | 5 [1] |");
    expect(markdown.body).toContain("| Operational cost (lower is better) | 1 | 5 | 1 |");
    // An empty coordinate reads as not assessed, never as a zero or a no.
    expect(markdown.body).toContain("| Works offline | 1 | Partial | Not assessed |");
    // Postgres: 3 × 1 + 1 × 0 + 1 × 0.5 = 3.5 of 5 → 1 + 0.7 × 4 = 3.8.
    // SQLite:   3 × 1 + 1 × 1 + 0 (missing)  = 4 of 5   → 1 + 0.8 × 4 = 4.2.
    expect(markdown.body).toContain(
      "| Weighted score |  | 3.8 of 5 | 4.2 of 5 (highest, 1 not scored) |",
    );
    expect(markdown.body).toContain("1. Crash safety · SQLite: WAL with full sync");
    expect(markdown.body).toContain("Recommended: SQLite. No server to run.");

    const html = renderArtifactHtml(definition([matrix]));
    expect(html.kind).toBe("rendered");
    if (html.kind !== "rendered") return;
    expect(html.body).toContain("<th>SQLite (recommended)</th>");
    expect(html.body).not.toMatch(/<\s*script/i);
  });

  it("writes math as GitHub math in Markdown and as MathML with its source in HTML", () => {
    const formula = decodeCanvasBlock({
      blockId: "bayes",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "math",
      layout: "display",
      source: "P(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)}",
      caption: "Bayes' theorem",
    });
    const sentence = decodeCanvasBlock({
      blockId: "area",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "math",
      layout: "inline",
      runs: [
        { text: "A circle covers " },
        { math: "\\pi r^2" },
        { text: " when " },
        { math: "r<1" },
      ],
    });

    const markdown = renderArtifactMarkdown(definition([formula, sentence]));
    expect(markdown.kind).toBe("rendered");
    if (markdown.kind !== "rendered") return;
    expect(markdown.body).toContain(
      "```math\nP(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)}\n```\n\nBayes' theorem",
    );
    // A formula is a code span, so `<` stays mathematics rather than markup,
    // and the prose keeps the spaces that separate it from the formula.
    expect(markdown.body).toContain("A circle covers $`\\pi r^2`$ when $`r<1`$");

    const html = renderArtifactHtml(definition([formula, sentence]));
    expect(html.kind).toBe("rendered");
    if (html.kind !== "rendered") return;
    expect(html.body).toMatch(/<math[^>]*display="block"/);
    expect(html.body).toContain(
      '<annotation encoding="application/x-tex">P(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)}</annotation>',
    );
    expect(html.body).toContain("<figcaption>Bayes&apos; theorem</figcaption>");
    expect(html.body).toContain("<summary>Source</summary>");
    expect(html.body).toContain('A circle covers <span class="katex"><math');
    expect(html.body).toContain('<annotation encoding="application/x-tex">r&lt;1</annotation>');
    // MathML alone: no KaTeX glyph layer that would need its stylesheet and fonts.
    expect(html.body).not.toContain("katex-html");
    expect(html.body).not.toMatch(/<\s*script|\son\w+=|href=/i);
  });

  it("writes a formula the typesetter refuses, or one carrying a secret, as text", () => {
    const broken = decodeCanvasBlock({
      blockId: "broken",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "math",
      layout: "display",
      source: "\\frac{1}{",
    });
    const secret = decodeCanvasBlock({
      blockId: "secret",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "math",
      layout: "display",
      source: "\\text{sk-proj-abcdefghijklmnopqrstu}",
    });

    const html = renderArtifactHtml(definition([broken, secret]));
    expect(html.kind).toBe("rendered");
    if (html.kind !== "rendered") return;
    expect(html.body).toContain("<pre>\\frac{1}{</pre>");
    expect(html.body).toContain("[redacted]");
    expect(html.body).not.toContain("sk-proj");

    const markdown = renderArtifactMarkdown(definition([secret]));
    expect(markdown.kind === "rendered" && markdown.body).not.toContain("sk-proj");
  });

  it("carries a metric caption into its reading", () => {
    const captioned = {
      blockId: "metric-caption",
      schemaVersion: 6,
      kind: "metric",
      label: "Signups",
      value: 12,
      caption: "since last release",
    } as unknown as CanvasBlock;

    const rendered = renderArtifactMarkdown(definition([captioned]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toContain("Signups: 12 — since last release");
  });

  it("writes an entity-relationship model as an attribute table and a relationship list", () => {
    const er = {
      blockId: "order-schema",
      schemaVersion: 8,
      kind: "er",
      entities: [
        {
          entityId: "person",
          label: "Person",
          attributes: [{ attributeId: "person-id", name: "id", type: "uuid", key: true }],
        },
        {
          entityId: "order",
          label: "Order",
          attributes: [
            { attributeId: "order-id", name: "id", type: "uuid", key: true },
            { attributeId: "order-person", name: "person_id", type: "uuid" },
          ],
        },
      ],
      relationships: [
        {
          relationshipId: "person-places-order",
          source: "person",
          target: "order",
          sourceCardinality: "one",
          targetCardinality: "many",
          label: "places",
        },
      ],
    } as unknown as CanvasBlock;

    const rendered = renderArtifactMarkdown(definition([er]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toContain("| Entity | Attribute | Type | Key |");
    expect(rendered.body).toContain("| Person | id | uuid | key |");
    expect(rendered.body).toContain("| Order | person_id | uuid |  |");
    expect(rendered.body).toContain("- Person one — many Order (places)");
  });

  it("writes a design as its numbered frame titles and never its markup", () => {
    const design = decodeCanvasBlock({
      blockId: "checkout",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Checkout",
      size: "phone",
      styles: "body { color: #1c1917; }",
      frames: [
        { frameId: "cart", title: "Cart", html: '<h1>Cart</h1><a href="#paid">Pay</a>' },
        { frameId: "paid", title: "Paid", html: "<p>Thanks</p>" },
      ],
    });

    const markdown = renderArtifactMarkdown(definition([design]));
    const html = renderArtifactHtml(definition([design]));

    expect(markdown.kind).toBe("rendered");
    expect(html.kind).toBe("rendered");
    if (markdown.kind !== "rendered" || html.kind !== "rendered") return;
    expect(markdown.body).toContain("## Checkout\n\n1. Cart\n2. Paid\n");
    expect(html.body).toContain("<h2>Checkout</h2><ol><li>Cart</li><li>Paid</li></ol>");
    expect(markdown.body).not.toContain("Pay");
    expect(html.body).not.toContain("color: #1c1917");
  });

  describe("a design's frames, once the person exporting has acknowledged its markup leaves as written", () => {
    const frames = { frames: "as-written" } as const;
    const srcdocs = (html: string): ReadonlyArray<string> =>
      Array.from(html.matchAll(/<iframe[^>]* srcdoc="([^"]*)"/g), (match) =>
        (match[1] ?? "")
          .replaceAll("&quot;", '"')
          .replaceAll("&apos;", "'")
          .replaceAll("&lt;", "<")
          .replaceAll("&gt;", ">")
          .replaceAll("&amp;", "&"),
      );

    it("writes a static design as one sandboxed page per screen, with the frame policy inside the page", () => {
      const design = decodeCanvasBlock({
        blockId: "checkout",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "design",
        title: "Checkout",
        size: "phone",
        styles: "body { color: #1c1917; }",
        frames: [
          {
            frameId: "cart",
            title: "Cart",
            html: '<h1 title="a &amp; b">Cart</h1><a href="#paid">Pay</a>',
          },
          { frameId: "paid", title: "Paid", html: "<p>Thanks</p>" },
        ],
      });
      const html = renderArtifactHtml(definition([design]), frames);
      if (html.kind !== "rendered") throw new Error("The export did not render.");

      // No script, an opaque origin, and nothing the page may load.
      expect(html.body.match(/<iframe /g)).toHaveLength(2);
      expect(html.body.match(/<iframe sandbox="" /g)).toHaveLength(2);
      // A document of static frames admits no script anywhere.
      expect(html.body).toContain("frame-src 'none'");
      expect(html.body).not.toContain("script-src");
      expect(html.body).not.toContain("allow-scripts");
      expect(html.body).not.toContain("allow-same-origin");
      const [cart, paid] = srcdocs(html.body);
      for (const page of [cart, paid]) {
        expect(page).toContain(
          `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">`,
        );
        expect(page).toContain("body { color: #1c1917; }");
      }
      expect(cart).toContain('<h1 title="a &amp; b">Cart</h1>');
      expect(cart).not.toContain("Thanks");
      expect(paid).toContain("<p>Thanks</p>");
      // The page is an attribute value: its quotes cannot end it.
      expect(html.body).not.toContain('srcdoc="<');
      // The titles still read without the frames.
      expect(html.body).toContain("<h2>Checkout</h2>");
      expect(html.body).toContain("<figcaption>Cart</figcaption>");
    });

    it("scales a slide frame to the width on offer instead of clipping it, and leaves a document-size frame responsive", () => {
      const deck = decodeCanvasBlock({
        blockId: "deck",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "design",
        title: "Deck",
        size: "slide",
        frames: [{ frameId: "one", title: "One", html: "<h1>One</h1>" }],
      });
      const page = decodeCanvasBlock({
        blockId: "page",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "design",
        title: "Page",
        size: "document",
        theme: "none",
        frames: [{ frameId: "home", title: "Home", html: "<p>Home</p>" }],
      });
      const slides = renderArtifactHtml(definition([deck]), frames);
      const pages = renderArtifactHtml(definition([page]), frames);
      if (slides.kind !== "rendered" || pages.kind !== "rendered") {
        throw new Error("The export did not render.");
      }

      expect(slides.body).toContain(
        '<div style="width:min(100%,1920px);aspect-ratio:1920/1080;container-type:inline-size;overflow:hidden;',
      );
      expect(slides.body).toMatch(
        /<iframe [^>]*style="display:block;width:1920px;height:1080px;border:0;transform-origin:0 0;transform:scale\(tan\(atan2\(100cqw,1920px\)\)\)"/,
      );
      expect(slides.body).not.toContain("max-width:100%;height:1080px");
      expect(pages.body).not.toContain("container-type");
      expect(pages.body).toContain("width:100%;max-width:100%;height:");
    });

    it("writes a running prototype as one page sandboxed to scripts alone, with no way to connect", () => {
      const prototype = decodeCanvasBlock({
        blockId: "cart",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "design",
        title: "Cart",
        size: "phone",
        runsScript: true,
        frames: [
          {
            frameId: "cart",
            title: "Cart",
            html: '<button onclick="add()">Add</button><script>function add() {}</script>',
          },
          { frameId: "paid", title: "Paid", html: '<a href="#cart">Back</a>' },
        ],
      });
      const html = renderArtifactHtml(definition([prototype]), frames);
      if (html.kind !== "rendered") throw new Error("The export did not render.");

      expect(html.body.match(/<iframe /g)).toHaveLength(1);
      expect(html.body).toContain('<iframe sandbox="allow-scripts" ');
      // The document refuses a frame that tries to load another page, and
      // admits inline script only because a frame here runs some.
      expect(html.body).toContain(
        `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">`,
      );
      expect(html.body).not.toContain("allow-same-origin");
      const [page] = srcdocs(html.body);
      expect(page).toContain(
        `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">`,
      );
      // The policy is in force before any script in the page is read.
      expect(page?.indexOf("Content-Security-Policy")).toBeLessThan(page?.indexOf("<script") ?? -1);
      expect(page).toContain("<script>function add() {}</script>");
      // A link between screens stays inside the frame's own page.
      expect(page).toContain('href="about:srcdoc#cart"');
    });

    it("draws a placeholder where a design named an image, which stays on this host", () => {
      const design = decodeCanvasBlock({
        blockId: "home",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "design",
        title: "Home",
        size: "phone",
        assets: [
          {
            assetId: "shot",
            source: { kind: "generated-image", imageId: "44444444-4444-4444-8444-444444444444" },
          },
        ],
        frames: [{ frameId: "home", title: "Home", html: '<img src="octant-asset:shot" alt="">' }],
      });
      const html = renderArtifactHtml(definition([design]), frames);
      if (html.kind !== "rendered") throw new Error("The export did not render.");
      const [page] = srcdocs(html.body);
      expect(page).toContain('<img src="data:image/svg+xml');
      expect(html.body).not.toContain("octant-asset:shot");
      expect(html.body).not.toContain("44444444-4444-4444-8444-444444444444");
    });

    const spec = decodeCanvasBlock({
      blockId: "spec",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Spec",
      size: "document",
      frames: [
        {
          frameId: "spec",
          title: "Spec",
          html: '<article class="oct-article"><h1>Ranking</h1></article>',
        },
      ],
    });

    it("writes a design drawn in the workspace theme as its titles when the export was handed no theme", () => {
      const html = renderArtifactHtml(definition([spec]), frames);
      if (html.kind !== "rendered") throw new Error("The export did not render.");
      expect(html.body).not.toContain("<iframe");
      expect(html.body).toContain("<h2>Spec</h2><ol><li>Spec</li></ol>");
      expect(html.writesDesignMarkup).toBe(false);
    });

    it("draws a themed document with the theme the person's window handed over, and the frame kit", () => {
      const html = renderArtifactHtml(definition([spec]), {
        ...frames,
        frameTheme: {
          scheme: "dark",
          tokens: [
            ["--oct-bg", "#1a1a1a"],
            ["--oct-fg", "rgb(240, 240, 240)"],
            ["--oct-font-body", '"Geist", system-ui, sans-serif'],
            // Not a token a frame receives, and values that try to leave
            // their declaration or load something: none is written.
            ["--oct-made-up", "red"],
            ["--oct-accent", "red; } html { background: url(https://example.test/x)"],
            ["--oct-border", "url(https://example.test/x)"],
          ],
        },
      });
      if (html.kind !== "rendered") throw new Error("The export did not render.");
      expect(html.body.match(/<iframe sandbox="" /g)).toHaveLength(1);
      const [page] = srcdocs(html.body);
      expect(page).toContain("color-scheme: dark;");
      expect(page).toContain("--oct-bg: #1a1a1a;");
      expect(page).toContain("--oct-fg: rgb(240, 240, 240);");
      expect(page).toContain('--oct-font-body: "Geist", system-ui, sans-serif;');
      expect(page).not.toContain("--oct-made-up");
      expect(page).not.toContain("example.test");
      // The kit an article is built from travels with it.
      expect(page).toContain(".oct-article");
      expect(page).toContain('<article class="oct-article"><h1>Ranking</h1></article>');
      expect(page).toContain("default-src 'none'; style-src 'unsafe-inline'");
      expect(html.writesDesignMarkup).toBe(true);
    });

    it("keeps Markdown to the titles", () => {
      const design = decodeCanvasBlock({
        blockId: "checkout",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "design",
        title: "Checkout",
        size: "phone",
        frames: [{ frameId: "cart", title: "Cart", html: "<h1>Cart</h1>" }],
      });
      const markdown = renderArtifactDocument(definition([design]), "markdown", frames);
      if (markdown.kind !== "rendered") throw new Error("The export did not render.");
      expect(markdown.body).toContain("## Checkout\n\n1. Cart\n");
      expect(markdown.body).not.toContain("<h1>Cart</h1>");
    });
  });

  it("writes a swimlane as numbered steps per lane and a connection list", () => {
    const swimlane = {
      blockId: "support-flow",
      schemaVersion: 8,
      kind: "swimlane",
      lanes: [
        { laneId: "customer", label: "Customer", kind: "actor" },
        { laneId: "support", label: "Support", kind: "team" },
      ],
      steps: [
        { stepId: "report", laneId: "customer", label: "Report a problem" },
        { stepId: "triage", laneId: "support", label: "Is it a defect?", decision: true },
      ],
      connections: [
        { connectionId: "report-triage", source: "report", target: "triage", label: "then" },
      ],
    } as unknown as CanvasBlock;

    const rendered = renderArtifactMarkdown(definition([swimlane]));

    expect(rendered.kind).toBe("rendered");
    if (rendered.kind !== "rendered") return;
    expect(rendered.body).toContain("### Customer");
    expect(rendered.body).toContain("1. Report a problem");
    expect(rendered.body).toContain("### Support");
    expect(rendered.body).toContain("1. Is it a defect?");
    expect(rendered.body).toContain("- Report a problem → Is it a defect?: then");
  });

  it("writes a mind map as a nested list, nesting the HTML branches as real lists", () => {
    const mindmap = {
      blockId: "release-mindmap",
      schemaVersion: 8,
      kind: "mindmap",
      nodes: [
        { nodeId: "release", label: "Release readiness" },
        { nodeId: "tests", label: "Test coverage", parentId: "release", note: "green on head" },
        { nodeId: "docs", label: "Documentation", parentId: "release" },
        { nodeId: "guide", label: "User guide", parentId: "docs" },
      ],
    } as unknown as CanvasBlock;

    const markdown = renderArtifactMarkdown(definition([mindmap]));
    const html = renderArtifactHtml(definition([mindmap]));

    expect(markdown.kind).toBe("rendered");
    expect(html.kind).toBe("rendered");
    if (markdown.kind !== "rendered" || html.kind !== "rendered") return;
    expect(markdown.body).toContain("- Release readiness");
    expect(markdown.body).toContain("  - Test coverage — green on head");
    expect(markdown.body).toContain("    - User guide");
    expect(html.body).toContain(
      "<ul><li>Release readiness<ul><li>Test coverage — green on head</li><li>Documentation<ul><li>User guide</li></ul></li></ul></li></ul>",
    );
  });

  it("draws a mind map's root note in an ink that reads on the node's fill", () => {
    const mindmap = decodeCanvasBlock({
      blockId: "release-mindmap",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "mindmap",
      nodes: [
        { nodeId: "release", label: "Release readiness", note: "green on head" },
        { nodeId: "tests", label: "Test coverage", parentId: "release" },
      ],
    });
    if (mindmap.kind !== "mindmap") throw new Error("fixture");

    const { markup } = drawCanvasExportMindmap(mindmap, (value) => value);
    const note = /<text[^>]*fill="(#[0-9a-f]{6})"[^>]*>green on head<\/text>/i.exec(markup);
    const fill = DEFAULT_LIGHT_TOKENS["control"];

    expect(note?.[1]).toBeDefined();
    expect(fill).toBeDefined();
    expect(contrastRatio(note?.[1] ?? "", fill ?? "")).toBeGreaterThanOrEqual(4.5);
  });

  it("writes a whiteboard as its sections' notes in reading order, then its connections, beside its drawing", () => {
    const board = onboardingWorkshopWhiteboardExample();
    const markdown = renderArtifactMarkdown(definition([board]));
    const html = renderArtifactHtml(definition([board]));

    expect(markdown.kind).toBe("rendered");
    expect(html.kind).toBe("rendered");
    if (markdown.kind !== "rendered" || html.kind !== "rendered") return;
    expect(markdown.body).toContain("## Onboarding workshop");
    expect(markdown.body).toContain("### Where people stall");
    expect(markdown.body.indexOf("Setup asks for a Project")).toBeLessThan(
      markdown.body.indexOf("Nobody finds the import button"),
    );
    expect(markdown.body).toContain("### Elsewhere on the board");
    expect(markdown.body).toContain("### Connections");
    expect(markdown.body).toContain("Start from a sample Project \u2192 Test with five people");
    expect(html.body).toContain("<svg");
    expect(html.body).not.toContain("<script");
  });

  it("draws a whiteboard's notes, a diamond, and a dashed connector, scaled to the export's width", () => {
    const { markup, label, width } = drawCanvasExportWhiteboard(
      onboardingWorkshopWhiteboardExample(),
      (value) => value,
    );

    expect(label).toBe("Onboarding workshop (7 notes)");
    expect(width).toBeLessThanOrEqual(760);
    expect(markup).toContain("Nobody finds the");
    expect(markup).toContain('stroke-dasharray="5 3"');
    expect(markup).toMatch(/<path d="M730 58 L820 128 L730 198 L640 128 Z"/);
    expect(markup).toMatch(/<g transform="scale\(0\.\d+\)/);
  });

  it("sets an exported document's text in the reading ink and its headings in the strong ink", () => {
    const html = renderArtifactHtml(definition([]));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");

    expect(html.body).toContain(`color:${DEFAULT_LIGHT_TOKENS["text-primary"]};font:14px`);
    expect(html.body).toContain(`h1,h2,h3{color:${DEFAULT_LIGHT_TOKENS["text-strong"]}}`);
  });

  it("writes a mockup as an outline of its component tree, per variant, with its callouts", () => {
    const markdown = renderArtifactMarkdown(definition([notificationStatesExampleBlock()]));
    const html = renderArtifactHtml(definition([notificationStatesExampleBlock()]));

    expect(markdown.kind).toBe("rendered");
    expect(html.kind).toBe("rendered");
    if (markdown.kind !== "rendered" || html.kind !== "rendered") return;
    expect(markdown.body).toContain("## Notifications");
    expect(markdown.body).toContain("Phone mockup, styled.");
    expect(markdown.body).toContain("### Error");
    expect(markdown.body).toContain("- Stack, Notifications");
    expect(markdown.body).toContain("  - Button, Try again, accent, callout 1");
    expect(markdown.body).toContain(
      "1. Try again — Retries once, then keeps the toast until online.",
    );
    expect(markdown.body.indexOf("### Loaded")).toBeLessThan(markdown.body.indexOf("### Empty"));
    expect(html.body).toContain(
      "<h3>Empty</h3><ul><li>Stack, Notifications<ul><li>Heading, Notifications</li>",
    );
    expect(html.body).toContain(
      "<ol><li>Try again — Retries once, then keeps the toast until online.</li></ol>",
    );
  });

  it("writes a single-screen wireframe without variant headings, nesting the tree", () => {
    const markdown = renderArtifactMarkdown(definition([settingsScreenExampleBlock()]));
    expect(markdown.kind).toBe("rendered");
    if (markdown.kind !== "rendered") return;
    expect(markdown.body).toContain("Desktop mockup, wireframe.");
    expect(markdown.body).not.toContain("### ");
    expect(markdown.body).toContain("- Window, Settings");
    expect(markdown.body).toContain("      - Form field, Display name, Ada Lovelace");
  });

  it("writes a dashboard in reading order where it sits, each placed block once", () => {
    const [board, ...placed] = opsDashboardExampleBlocks();
    if (board === undefined) throw new Error("missing dashboard");
    // Placed blocks listed before the dashboard still read inside it.
    const source = definition([prose, ...placed.slice(0, 2), board, ...placed.slice(2), heading]);
    const markdown = renderArtifactMarkdown(source);
    if (markdown.kind !== "rendered") throw new Error("expected markdown");
    const order = [
      "Ship the reading copy.",
      "## Service health",
      "Requests per second:",
      "p95 latency:",
      "Error rate:",
      "API: Healthy",
      "p50: 09:00",
      "Job queue:",
      "| Incident | Severity | Open (h) |",
      "## Scope",
    ].map((needle) => markdown.body.indexOf(needle));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(markdown.body.split("Requests per second:")).toHaveLength(2);

    const html = renderArtifactHtml(source);
    if (html.kind !== "rendered") throw new Error("expected html");
    const htmlOrder = [
      "<h2>Service health</h2>",
      // A metric is drawn as the screen's tile: its label, then its value.
      '<span class="muted">Requests per second</span>',
      "Slow search in eu-west",
      "<h2>Scope</h2>",
    ].map((needle) => html.body.indexOf(needle));
    expect(htmlOrder.every((index) => index >= 0)).toBe(true);
    expect([...htmlOrder].sort((a, b) => a - b)).toEqual(htmlOrder);
  });
});

describe("rendering tabs and columns as a document", () => {
  it("reads each tab under its label and each named block once, in the group", () => {
    const blocks = designBriefExample.map((block) => decodeCanvasBlock(block));
    const rendered = renderArtifactMarkdown(definition(blocks, "Design brief"));
    if (rendered.kind !== "rendered") throw new Error("expected a rendered document");
    const labels = ["Metrics", "Core loop", "World", "Economy", "Content", "Live ops", "Risks"];
    const positions = labels.map((label) => rendered.body.indexOf(`### ${label}`));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // The question is placed in the last tab only, and the sign-off columns
    // follow the tabs, each note once.
    const question = "Does the keep unlock by level or by story progress?";
    expect(rendered.body.split(question)).toHaveLength(2);
    expect(rendered.body.indexOf(question)).toBeGreaterThan(
      rendered.body.indexOf("### Open questions"),
    );
    expect(rendered.body.split("Design signs off the loop and the zone map.")).toHaveLength(2);
  });

  it("reads a dashboard in a tab as it reads at the top level: its title, then its tiles, once", () => {
    const blocks = designBriefExample.map((block) => decodeCanvasBlock(block));
    for (const format of ["markdown", "html"] as const) {
      const rendered =
        format === "markdown"
          ? renderArtifactMarkdown(definition(blocks, "Design brief"))
          : renderArtifactHtml(definition(blocks, "Design brief"));
      if (rendered.kind !== "rendered") throw new Error("expected a rendered document");
      const metricsTab = rendered.body.indexOf("Metrics");
      const board = rendered.body.indexOf("Launch metrics");
      const loopTab = rendered.body.indexOf("Core loop");
      expect(metricsTab).toBeGreaterThanOrEqual(0);
      expect(board).toBeGreaterThan(metricsTab);
      expect(loopTab).toBeGreaterThan(board);
      expect(rendered.body.split("Daily players")).toHaveLength(2);
      expect(rendered.body.indexOf("Daily players")).toBeGreaterThan(board);
      expect(rendered.body.indexOf("Daily players")).toBeLessThan(loopTab);
    }
    const markdown = renderArtifactMarkdown(definition(blocks, "Design brief"));
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("## Launch metrics");
  });
});

describe("exporting a styled diagram and a Gantt plan", () => {
  const blocks = designBriefExample.map((block) => decodeCanvasBlock(block));
  const loop = blocks.find((block) => block.blockId === "loop");
  if (loop?.kind !== "diagram") throw new Error("fixture");
  const layout = layoutCanvasDiagram(loop);

  it("places the HTML picture's nodes where the board's layout places them", () => {
    const html = renderArtifactHtml(definition([loop], "Core loop"));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    for (const node of layout.nodes) {
      const drawn = new RegExp(
        `<(rect|polygon) data-node-id="${node.nodeId}"(?: x="(\\d+)" y="(\\d+)")?`,
      ).exec(html.body);
      expect(drawn?.[1]).toBe(node.shape === "decision" ? "polygon" : "rect");
      if (drawn?.[1] === "rect") {
        expect(Number(drawn[2])).toBe(Math.round(node.x));
        expect(Number(drawn[3])).toBe(Math.round(node.y));
      }
    }
    expect(html.body).toContain('stroke-dasharray="5 3"');
    expect(html.body).not.toMatch(/<script|<marker|\sid="/i);
  });

  it("names each shaped node by its role in the Markdown reading", () => {
    const markdown = renderArtifactMarkdown(definition([loop], "Core loop"));
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("- Encounter? (decision)");
    expect(markdown.body).toContain("- Start run (terminator)");
    expect(markdown.body).toContain("Encounter? ⇢ Return to camp: flee");
    expect(markdown.body).not.toContain("<svg");
  });

  it("draws icons, subtitles, and nested groups in the HTML, the Markdown reading, and the sidecar picture", () => {
    const architecture = decodeCanvasBlock({
      schemaVersion: 21,
      blockId: "architecture",
      kind: "diagram",
      nodes: [
        { nodeId: "web", label: "Web app", icon: "browser", detail: "React" },
        { nodeId: "api", label: "API", icon: "service", detail: "Bun on port 3000" },
        { nodeId: "db", label: "Orders", icon: "database", detail: "Postgres 16" },
      ],
      edges: [
        { edgeId: "e1", source: "web", target: "api" },
        { edgeId: "e2", source: "api", target: "db" },
      ],
      groups: [
        { groupId: "cloud", label: "Cloud", nodeIds: ["api"] },
        { groupId: "data", label: "Data", nodeIds: ["db"], parentGroupId: "cloud" },
      ],
    });
    if (architecture.kind !== "diagram") throw new Error("fixture");

    const html = renderArtifactHtml(definition([architecture], "Architecture"));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    expect(html.body.match(/data-icon="(browser|service|database)"/g)).toHaveLength(3);
    expect(html.body).toContain("Postgres 16");
    expect(html.body).toContain("Bun on port 3000");
    // Both frames are drawn, the inner one inside the outer one.
    const frames = [
      ...html.body.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" rx="8"/g),
    ].map((match) => match.slice(1).map(Number) as [number, number, number, number]);
    expect(frames).toHaveLength(2);
    const [outer, inner] = frames;
    expect(inner?.[0]).toBeGreaterThan(outer?.[0] ?? Number.POSITIVE_INFINITY);
    expect(inner?.[1]).toBeGreaterThan(outer?.[1] ?? Number.POSITIVE_INFINITY);
    expect((inner?.[0] ?? 0) + (inner?.[2] ?? 0)).toBeLessThan(
      (outer?.[0] ?? 0) + (outer?.[2] ?? 0),
    );
    expect((inner?.[1] ?? 0) + (inner?.[3] ?? 0)).toBeLessThan(
      (outer?.[1] ?? 0) + (outer?.[3] ?? 0),
    );

    const markdown = renderArtifactMarkdown(definition([architecture], "Architecture"));
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("- Orders — Postgres 16");

    const svg = renderArtifactSidecarSvg({ title: "Architecture", blocks: [architecture] });
    expect(svg).toContain('data-icon="database"');
  });

  it("draws a node's icon at the board's 16px at full size and at half that in a half-size thumbnail", () => {
    const icons = decodeCanvasBlock({
      schemaVersion: 21,
      blockId: "icons",
      kind: "diagram",
      nodes: [{ nodeId: "db", label: "Orders", icon: "database" }],
      edges: [],
    });
    if (icons.kind !== "diagram") throw new Error("fixture");
    const iconLayout = layoutCanvasDiagram(icons);
    const scaleOf = (scale: number) => {
      const markup = drawCanvasDiagramLayout(iconLayout, DEFAULT_ARTIFACT_PALETTE, {
        x: 0,
        y: 0,
        scale,
        label: (value) => value,
      });
      return Number(/data-icon="database" transform="[^"]*scale\(([\d.]+)\)/.exec(markup)?.[1]);
    };

    expect(scaleOf(1) * 24).toBeCloseTo(16, 1);
    expect(scaleOf(0.5) * 24).toBeCloseTo(8, 1);
  });

  it("keeps the HTML picture's viewBox around a nested group placed near the origin", () => {
    const placed = decodeCanvasBlock({
      schemaVersion: 21,
      blockId: "nested",
      kind: "diagram",
      layout: "manual",
      nodes: [{ nodeId: "leaf", label: "Leaf", x: 20, y: 60, positioned: true }],
      edges: [],
      groups: [
        { groupId: "one", label: "One", nodeIds: ["leaf"] },
        { groupId: "two", label: "Two", nodeIds: [], parentGroupId: "one" },
        { groupId: "three", label: "Three", nodeIds: ["leaf"], parentGroupId: "two" },
      ],
    });
    if (placed.kind !== "diagram") throw new Error("fixture");
    const html = renderArtifactHtml(definition([placed], "Nested"));
    if (html.kind !== "rendered") throw new Error("expected a rendered document");
    const box = /viewBox="0 0 (\d+) (\d+)"/.exec(html.body);
    const frames = [
      ...html.body.matchAll(/<rect x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="(\d+)" rx="8"/g),
    ].map((match) => match.slice(1).map(Number) as [number, number, number, number]);
    expect(frames).toHaveLength(3);
    for (const [x, y, width, height] of frames) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(Number(box?.[1]));
      expect(y + height).toBeLessThanOrEqual(Number(box?.[2]));
    }
  });

  it("draws the sidecar picture's nodes at the board's layout, scaled into the page", () => {
    const svg = renderArtifactSidecarSvg({ title: "Core loop", blocks: [loop] });
    const drawn = [...svg.matchAll(/<rect data-node-id="([^"]+)" x="(\d+)" y="(\d+)"/g)].map(
      (match) => ({ nodeId: match[1], x: Number(match[2]), y: Number(match[3]) }),
    );
    const rects = layout.nodes.filter((node) => node.shape !== "decision");
    expect(drawn.map((node) => node.nodeId)).toEqual(rects.map((node) => node.nodeId));
    // Scaled, not rearranged: one shared column, and the same order down it.
    expect(new Set(drawn.map((node) => node.x)).size).toBe(1);
    const ys = drawn.map((node) => node.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    const [first, second] = drawn;
    const [firstBox, secondBox] = rects;
    const scale = ((second?.y ?? 0) - (first?.y ?? 0)) / ((secondBox?.y ?? 0) - (firstBox?.y ?? 1));
    expect(scale).toBeGreaterThan(0);
    expect(scale).toBeLessThanOrEqual(1);
  });

  it("reads a plan's days from the Gantt layout", () => {
    const markdown = renderArtifactMarkdown(
      definition([decodeCanvasBlock(launchGanttExample)], "Launch"),
    );
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("Build: Playable prototype (doing), 2026-06-08 → 2026-06-19");
    expect(markdown.body).toContain("Ship: Store listing (todo)\n");
  });
});

/**
 * The tags of a document this renderer wrote, with their attributes. The
 * serializer always double-quotes an attribute and escapes `&`, `<`, `>`, `"`,
 * and `'` inside it, so a tag ends at the first `>` and a value at the first
 * `"`; a `srcdoc` page is unescaped and read the same way.
 */
function tagsOf(html: string): ReadonlyArray<{
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
}> {
  return [...html.matchAll(/<([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/g)].map(
    (match) => ({
      name: (match[1] ?? "").toLowerCase(),
      attributes: new Map(
        [...(match[2] ?? "").matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map((attribute) => [
          (attribute[1] ?? "").toLowerCase(),
          unescapeAttribute(attribute[2] ?? ""),
        ]),
      ),
    }),
  );
}

function unescapeAttribute(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/** Every address a page could load: an attribute that fetches, or a stylesheet `url()` or `@import`. */
function loadedAddresses(html: string): ReadonlyArray<string> {
  const fetching = new Set(["src", "srcset", "poster", "background", "data", "action"]);
  const fromTags = tagsOf(html).flatMap((tag) => [
    ...[...tag.attributes].filter(([name]) => fetching.has(name)).map(([, value]) => value),
    ...(tag.name === "link" ? [tag.attributes.get("href") ?? ""] : []),
  ]);
  const fromStyles = [...html.matchAll(/url\(\s*["']?([^"')\s]+)|@import\s+["']?([^"';\s]+)/g)].map(
    (match) => match[1] ?? match[2] ?? "",
  );
  return [...fromTags, ...fromStyles];
}

describe("a Canvas as one HTML file", () => {
  const pixel =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const phone = decodeCanvasBlock({
    blockId: "onboarding",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design",
    title: "Onboarding",
    size: "phone",
    assets: [
      {
        assetId: "hero",
        source: { kind: "generated-image", imageId: "44444444-4444-4444-8444-444444444444" },
      },
      { assetId: "shot", source: { kind: "project-file", path: "assets/shot.png" } },
    ],
    frames: [
      {
        frameId: "welcome",
        title: "Welcome",
        html: '<img src="octant-asset:hero" alt="Hero"><a href="#done">Next</a>',
      },
      { frameId: "done", title: "Done", html: '<img src="octant-asset:shot" alt="Shot">' },
    ],
  });
  const prototype = decodeCanvasBlock({
    blockId: "cart",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design",
    title: "Cart",
    size: "phone",
    runsScript: true,
    frames: [
      {
        frameId: "cart",
        title: "Cart",
        html: '<button onclick="add()">Add</button><script>function add() {}</script>',
      },
    ],
  });
  const link = decodeCanvasBlock({
    blockId: "docs",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "link",
    label: "Docs",
    href: "https://example.com/docs",
  });
  const hostPath = decodeCanvasBlock({
    blockId: "file",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "file-reference",
    sourceId: "44444444-4444-4444-8444-444444444444",
    label: "/Users/ada/Projects/octant-secret/plan.md",
  });
  const chart = chartExampleBlocks()[2];
  if (chart === undefined) throw new Error("missing chart example");
  const source = { title: "Launch review", blocks: [chart, phone, prototype, link, hostPath] };
  const resolved = new Map([
    [
      "onboarding",
      [
        {
          assetId: "hero" as never,
          status: "resolved" as const,
          mediaType: "image/png" as const,
          data: pixel,
        },
        { assetId: "shot" as never, status: "unavailable" as const, reason: "missing" as const },
      ],
    ],
  ]);

  it("loads nothing from anywhere, draws charts inline, and writes resolved images in", () => {
    const file = renderCanvasHtmlFile(source, { frames: "as-written", designAssets: resolved });
    expect(file.kind).toBe("rendered");
    if (file.kind !== "rendered") return;
    expect(file.writesDesignMarkup).toBe(true);
    expect(file.imagesLeftOut).toBe(0);

    const top = tagsOf(file.body);
    // The document's own policy comes first in its head and forbids every load.
    const policyAt = top.findIndex(
      (tag) => tag.name === "meta" && tag.attributes.has("http-equiv"),
    );
    expect(policyAt).toBe(3);
    const policy = top[policyAt];
    expect(policy?.attributes.get("content")).toContain("default-src 'none'");
    expect(policy?.attributes.get("content")).toContain("connect-src 'none'");
    expect(top.some((tag) => tag.name === "script" || tag.name === "link")).toBe(false);
    // A chart is a picture in the file, not a reference to one.
    expect(top.some((tag) => tag.name === "svg")).toBe(true);
    // The one address outside the file is the author's own link, which loads nothing.
    expect(top.flatMap((tag) => (tag.name === "a" ? [tag.attributes.get("href")] : []))).toEqual([
      "https://example.com/docs",
    ]);

    // Each design frame is drawn in a sandbox that never shares an origin.
    const frames = top.filter((tag) => tag.name === "iframe");
    expect(frames.map((frame) => frame.attributes.get("sandbox"))).toEqual([
      "",
      "",
      "allow-scripts",
    ]);
    const pages = frames.map((frame) => frame.attributes.get("srcdoc") ?? "");
    for (const page of [file.body, ...pages]) {
      for (const address of loadedAddresses(page)) {
        expect(address).toMatch(/^data:image\/(png|svg\+xml);base64,/);
      }
      expect(page).not.toContain("allow-same-origin");
    }
    // Each page carries its frame policy ahead of everything else in it.
    for (const page of pages) {
      const tags = tagsOf(page);
      // html, head, the charset, then the policy.
      expect(tags[3]?.attributes.get("http-equiv")).toBe("Content-Security-Policy");
      expect(tags[3]?.attributes.get("content")).toContain("default-src 'none'");
    }
    expect(pages[0]).toContain(`<img src="data:image/png;base64,${pixel}" alt="Hero">`);
    // An image the host could not resolve is the labelled placeholder.
    expect(pages[1]).toMatch(/<img src="data:image\/svg\+xml;base64,[^"]+" alt="Shot">/);
  });

  it("writes an image block's generated image in, draws a placeholder when its job is gone, and reads it as its description elsewhere", () => {
    const cover = decodeCanvasBlock({
      blockId: "cover",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      generatedImageId: "66666666-6666-4666-8666-666666666666",
      alt: "A lighthouse at dusk",
      caption: "Cover art",
    });
    const document = { title: "Pitch", blocks: [cover] };
    const drawn = renderCanvasHtmlFile(document, {
      designAssets: new Map([
        [
          "cover",
          [
            {
              assetId: "image" as never,
              status: "resolved" as const,
              mediaType: "image/png" as const,
              data: pixel,
            },
          ],
        ],
      ]),
    });
    if (drawn.kind !== "rendered") throw new Error("expected a file");
    expect(drawn.body).toContain(
      `<figure class="image"><img src="data:image/png;base64,${pixel}" alt="A lighthouse at dusk"><figcaption>Cover art</figcaption></figure>`,
    );
    expect(drawn.body).not.toContain("66666666-6666-4666-8666-666666666666");

    const gone = renderCanvasHtmlFile(document, {
      designAssets: new Map([
        [
          "cover",
          [
            {
              assetId: "image" as never,
              status: "unavailable" as const,
              reason: "missing" as const,
            },
          ],
        ],
      ]),
    });
    if (gone.kind !== "rendered") throw new Error("expected a file");
    expect(gone.body).toMatch(
      /<img src="data:image\/svg\+xml;base64,[^"]+" alt="A lighthouse at dusk">/,
    );

    const markdown = renderArtifactMarkdown(document);
    if (markdown.kind !== "rendered") throw new Error("expected a document");
    expect(markdown.body).toContain("A lighthouse at dusk — Cover art");
    const destination = renderArtifactHtml(document);
    if (destination.kind !== "rendered") throw new Error("expected a document");
    expect(destination.body).not.toContain("<img");
  });

  it("draws a picture on a whiteboard from the file's own image once, and reads it as its alt text elsewhere", () => {
    const sketch = decodeCanvasBlock({
      blockId: "sketch",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      generatedImageId: "66666666-6666-4666-8666-666666666666",
      alt: "A sketch of the sign-up screen",
    });
    const board = decodeCanvasBlock({
      blockId: "flow",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "whiteboard",
      title: "Sign-up flow",
      items: [
        { itemId: "start", type: "note", text: "Open the app", x: 20, y: 20 },
        {
          itemId: "screen",
          type: "image",
          imageBlockId: "sketch",
          x: 300,
          y: 20,
          width: 320,
          height: 200,
        },
      ],
      connectors: [{ connectorId: "to-screen", from: "start", to: "screen" }],
    });
    const document = { title: "Sign-up", blocks: [sketch, board] };
    const drawn = renderCanvasHtmlFile(document, {
      designAssets: new Map([
        [
          "sketch",
          [
            {
              assetId: "image" as never,
              status: "resolved" as const,
              mediaType: "image/png" as const,
              data: pixel,
            },
          ],
        ],
      ]),
    });
    if (drawn.kind !== "rendered") throw new Error("expected a file");
    expect(drawn.body).toContain(
      `<image href="data:image/png;base64,${pixel}" x="300" y="20" width="320" height="200" preserveAspectRatio="xMidYMid meet"/>`,
    );
    // A picture draws below the connectors and notes, so it never covers one.
    expect(drawn.body.indexOf("<image href")).toBeLessThan(drawn.body.indexOf("<polyline"));
    // The board draws the image block it places; the file does not draw it again.
    expect(drawn.body).not.toContain("<img");
    expect(drawn.body).toContain("<li>Image: A sketch of the sign-up screen</li>");

    const markdown = renderArtifactMarkdown(document);
    if (markdown.kind !== "rendered") throw new Error("expected a document");
    expect(markdown.body).toContain("- Image: A sketch of the sign-up screen");
    expect(markdown.body).toContain("- Open the app \u2192 Image: A sketch of the sign-up screen");
    expect(markdown.body).not.toContain("66666666-6666-4666-8666-666666666666");

    // A form without the picture draws its frame with the alt text inside it.
    const destination = renderArtifactHtml(document);
    if (destination.kind !== "rendered") throw new Error("expected a document");
    expect(destination.body).not.toContain("<image");
    expect(destination.body).toMatch(
      /<text[^>]*text-anchor="middle">A sketch of the sign-up screen<\/text>/,
    );
  });

  it("charges a board's picture to the file's image budget once, so a large one is drawn", () => {
    // Larger than a third of the budget: three charges would leave it out.
    const large = "A".repeat(Math.ceil((CANVAS_HTML_FILE_IMAGES_MAX_BYTES / 3) * 0.45) * 4);
    const sketch = decodeCanvasBlock({
      blockId: "sketch",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      generatedImageId: "66666666-6666-4666-8666-666666666666",
      alt: "A sketch of the sign-up screen",
    });
    const board = decodeCanvasBlock({
      blockId: "flow",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "whiteboard",
      items: [
        { itemId: "start", type: "note", text: "Open the app", x: 20, y: 20 },
        {
          itemId: "screen",
          type: "image",
          imageBlockId: "sketch",
          x: 300,
          y: 20,
          width: 320,
          height: 200,
        },
      ],
    });
    const drawn = renderCanvasHtmlFile(
      { title: "Sign-up", blocks: [sketch, board] },
      {
        designAssets: new Map([
          [
            "sketch",
            [
              {
                assetId: "image" as never,
                status: "resolved" as const,
                mediaType: "image/png" as const,
                data: large,
              },
            ],
          ],
        ]),
      },
    );
    if (drawn.kind !== "rendered") throw new Error("expected a file");
    expect(drawn.imagesLeftOut).toBe(0);
    expect(drawn.body.split('<image href="data:image/png;base64,').length - 1).toBe(1);
    expect(drawn.body).toContain("<li>Image: A sketch of the sign-up screen</li>");
  });

  it("carries no host path, file path, or image identity", () => {
    const file = renderCanvasHtmlFile(source, { frames: "as-written", designAssets: resolved });
    if (file.kind !== "rendered") throw new Error("expected a file");
    for (const leak of [
      "/Users/ada",
      "octant-secret",
      "44444444-4444-4444-8444-444444444444",
      "assets/shot.png",
      "octant-asset:",
    ]) {
      expect(file.body).not.toContain(leak);
    }
  });

  it("draws an image past the file's image budget as a placeholder and counts it", () => {
    const large = "A".repeat(Math.ceil((3 * 1024 * 1024) / 3) * 4);
    const file = renderCanvasHtmlFile(source, {
      frames: "as-written",
      designAssets: new Map([
        [
          "onboarding",
          [
            {
              assetId: "hero" as never,
              status: "resolved" as const,
              mediaType: "image/png" as const,
              data: large,
            },
            {
              assetId: "shot" as never,
              status: "resolved" as const,
              mediaType: "image/png" as const,
              data: large,
            },
          ],
        ],
      ]),
    });
    if (file.kind !== "rendered") throw new Error("expected a file");
    expect(file.imagesLeftOut).toBe(1);
    expect(file.body.split(large)).toHaveLength(2);
    expect(file.body).toContain("1 image was left out of this file");
  });

  it("refuses a file past its size cap rather than writing part of one", () => {
    // Past what a decoded Canvas can hold, which the renderer does not re-check.
    const long = {
      ...prototype,
      runsScript: undefined,
      frames: [{ frameId: "long", title: "Long", html: `<p>${"x".repeat(8 * 1024 * 1024)}</p>` }],
    } as unknown as CanvasBlock;
    expect(
      renderCanvasHtmlFile(
        { title: "Long", blocks: [long] },
        { frames: "as-written", designAssets: new Map() },
      ),
    ).toEqual({ kind: "too-large" });
  });

  it("refuses a file whose answer would pass the size cap once it is written as JSON", () => {
    // A control character is one byte in the file and six in the JSON answer
    // a window or paired device reads, so the raw size alone undercounts.
    const control = {
      ...prototype,
      runsScript: undefined,
      frames: [
        {
          frameId: "control",
          title: "Control",
          html: `<p>${"\u0001".repeat(Math.ceil(1.25 * 1024 * 1024))}</p>`,
        },
      ],
    } as unknown as CanvasBlock;
    expect(
      renderCanvasHtmlFile(
        { title: "Control", blocks: [control] },
        { frames: "as-written", designAssets: new Map() },
      ),
    ).toEqual({ kind: "too-large" });
  });
});

describe("a destination export near the approval card's limit", () => {
  const sankey = chartExampleBlocks().find((candidate) => candidate.chartType === "sankey");
  if (sankey === undefined) throw new Error("missing sankey example");
  const charts = Array.from({ length: 120 }, (_, index) =>
    decodeCanvasBlock({ ...sankey, blockId: `flows-${String(index)}` }),
  );

  it("still exports a Canvas whose drawn file would pass the limit, writing its pictures as readings", () => {
    const drawn = renderCanvasHtmlFile(definition(charts), { designAssets: new Map() });
    if (drawn.kind !== "rendered") throw new Error("expected a file");
    expect(drawn.body.length).toBeGreaterThan(CANVAS_EXPORT_BODY_MAX_BYTES);

    const exported = renderArtifactHtml(definition(charts));
    if (exported.kind !== "rendered") throw new Error("expected a rendered document");
    expect(exported.body).not.toContain("<svg");
    expect(exported.body).not.toContain("<details");
    expect(exported.body.split("Search → Docs = 5.2K")).toHaveLength(charts.length + 1);
  });

  it("draws the pictures when the file fits", () => {
    const exported = renderArtifactHtml(definition(charts.slice(0, 2)));
    if (exported.kind !== "rendered") throw new Error("expected a rendered document");
    expect(exported.body.split("<svg")).toHaveLength(3);
  });

  it("carries a mockup as its generated semantic page beside the outline reading", () => {
    const mockup = {
      blockId: "screen",
      schemaVersion: 24,
      kind: "mockup",
      device: "phone",
      title: "Search",
      nodes: [
        { nodeId: "window", component: "window", label: "Search" },
        { nodeId: "go", parentId: "window", component: "button", label: "Go" },
      ],
    } as unknown as CanvasBlock;
    const exported = renderArtifactHtml(definition([mockup]));
    if (exported.kind !== "rendered") throw new Error("expected a rendered document");
    expect(exported.body).toContain('class="oct-mockup-window"');
    expect(exported.body).toContain("disabled>Go</button>");
    expect(exported.body).not.toContain("<script");
    // The page carries the generated stylesheet it is written against.
    expect(exported.body).toContain(".oct-mockup-page {");
    // The Markdown form keeps the outline reading alone.
    const markdown = renderArtifactMarkdown(definition([mockup]));
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("- Window, Search");
    expect(markdown.body).not.toContain("oct-mockup-window");
  });

  it("redacts secret-shaped text in a mockup's generated page, every variant included", () => {
    const secret = "token sk-proj-abcdefghij0123456789";
    const mockup = {
      blockId: "screen",
      schemaVersion: 24,
      kind: "mockup",
      device: "phone",
      title: "Settings",
      variants: [
        { variantId: "empty", label: "Empty" },
        { variantId: "filled", label: secret },
      ],
      nodes: [
        { nodeId: "a", component: "window", label: "Empty", variantId: "empty" },
        { nodeId: "b", component: "window", label: "Filled", variantId: "filled" },
        { nodeId: "key", parentId: "b", component: "form-field", label: "Key", value: secret },
      ],
    } as unknown as CanvasBlock;
    const exported = renderArtifactHtml(definition([mockup]));
    if (exported.kind !== "rendered") throw new Error("expected a rendered document");
    expect(exported.body).toContain('aria-label="Empty: Settings"');
    expect(exported.body).toContain("[redacted]");
    expect(exported.body).not.toContain("sk-proj-");
  });

  it("renders a flow as a script-free site whose transitions are real anchors", () => {
    const mockup = (blockId: string) =>
      ({
        blockId,
        schemaVersion: 23,
        kind: "mockup",
        device: "phone",
        title: blockId,
        nodes: [
          { nodeId: "window", component: "window", label: blockId },
          { nodeId: "go", parentId: "window", component: "button", label: "Go" },
        ],
      }) as unknown as CanvasBlock;
    const flow = {
      blockId: "app-flow",
      schemaVersion: 23,
      kind: "flow",
      title: "Search flow",
      screens: [
        { screenId: "s1", blockId: "search" },
        { screenId: "s2", blockId: "results" },
      ],
      edges: [{ edgeId: "go", fromScreenId: "s1", toScreenId: "s2", fromNodeId: "go" }],
    } as unknown as CanvasBlock;
    const exported = renderArtifactHtml(definition([mockup("search"), mockup("results"), flow]));
    if (exported.kind !== "rendered") throw new Error("expected a rendered document");
    // The site's screens move by :target, its transitions are anchors, and
    // nothing it holds is a script.
    expect(exported.body).toContain('id="oct-flow-app-flow~s1" data-start=""');
    expect(exported.body).toContain(
      '<a class="oct-mockup-hotspot" href="#oct-flow-app-flow~s2">Go</a>',
    );
    expect(exported.body).toContain(".oct-flow-screen:target");
    expect(exported.body).not.toContain("<script");
    expect(exported.writesDesignMarkup).toBe(false);
    // The Markdown form carries the graph reading instead of the site.
    const markdown = renderArtifactMarkdown(
      definition([mockup("search"), mockup("results"), flow]),
    );
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("search → results");
    expect(markdown.body).not.toContain("oct-flow-s1");
  });

  it("moves to a flow's screen with its transition's motion, and names that motion in the reading", () => {
    const mockup = (blockId: string) =>
      ({
        blockId,
        schemaVersion: 54,
        kind: "mockup",
        device: "phone",
        title: blockId,
        nodes: [
          { nodeId: "window", component: "window", label: blockId },
          { nodeId: "go", parentId: "window", component: "button", label: "Go" },
        ],
      }) as unknown as CanvasBlock;
    const flow = {
      blockId: "app-flow",
      schemaVersion: 54,
      kind: "flow",
      title: "Search flow",
      screens: [
        { screenId: "s1", blockId: "search" },
        { screenId: "s2", blockId: "results" },
      ],
      edges: [
        {
          edgeId: "go",
          fromScreenId: "s1",
          toScreenId: "s2",
          fromNodeId: "go",
          label: "Search",
          transition: "push",
        },
      ],
    } as unknown as CanvasBlock;
    const blocks = [mockup("search"), mockup("results"), flow];
    const exported = renderArtifactHtml(definition(blocks));
    if (exported.kind !== "rendered") throw new Error("expected a rendered document");
    expect(exported.body).toContain(
      '.octant-entrance[id="oct-flow-app-flow~s2~push"]:target{animation:oct-enter-push',
    );
    expect(exported.body).toContain('href="#oct-flow-app-flow~s2~push"');
    expect(exported.body).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(exported.body).not.toContain("<script");
    const markdown = renderArtifactMarkdown(definition(blocks));
    if (markdown.kind !== "rendered") throw new Error("expected a rendered document");
    expect(markdown.body).toContain("search → results: Search (via Go), Push");
  });

  it("redacts secret-shaped text and host paths before a flow becomes a site", () => {
    const secret = "token sk-proj-abcdefghij0123456789";
    const mockup = {
      blockId: "search",
      schemaVersion: 24,
      kind: "mockup",
      device: "phone",
      title: "/Users/someone/private/plan.md",
      definitions: [
        {
          defId: "row",
          label: "Row",
          nodes: [{ nodeId: "row-text", component: "text", label: secret }],
        },
      ],
      nodes: [
        { nodeId: "window", component: "window", label: "Search" },
        { nodeId: "placed", parentId: "window", component: "instance", label: "Row", defId: "row" },
        { nodeId: "key", parentId: "window", component: "form-field", label: "Key", value: secret },
        { nodeId: "go", parentId: "window", component: "button", label: secret },
      ],
    } as unknown as CanvasBlock;
    const results = {
      blockId: "results",
      schemaVersion: 23,
      kind: "mockup",
      device: "phone",
      title: "Results",
      nodes: [{ nodeId: "window", component: "window", label: "Results" }],
    } as unknown as CanvasBlock;
    const flow = {
      blockId: "app-flow",
      schemaVersion: 23,
      kind: "flow",
      title: secret,
      screens: [
        { screenId: "s1", blockId: "search" },
        { screenId: "s2", blockId: "results" },
      ],
      edges: [
        { edgeId: "go", fromScreenId: "s1", toScreenId: "s2", fromNodeId: "go" },
        { edgeId: "back", fromScreenId: "s2", toScreenId: "s1", label: secret },
      ],
    } as unknown as CanvasBlock;
    const exported = renderArtifactHtml(definition([mockup, results, flow]));
    if (exported.kind !== "rendered") throw new Error("expected a rendered document");
    expect(exported.body).toContain('id="oct-flow-app-flow~s1"');
    expect(exported.body).not.toContain("sk-proj-");
    expect(exported.body).not.toContain("/Users/someone");
    expect(exported.body).toContain("[redacted]");
  });
});

describe("a Canvas that follows a design system", () => {
  it("draws its charts in the design system's colours in an HTML export", () => {
    const blocks = chartExampleBlocks()
      .filter((block) => block.series.length > 1)
      .slice(0, 1);
    const plain = renderArtifactHtml(definition(blocks));
    const branded = renderArtifactHtml({
      ...definition(blocks),
      designSystem: {
        name: "Acme",
        source: "DESIGN.md",
        brand: { "color-primary": "#1a73e8", "color-secondary": "#0b8043" },
      },
    });
    if (plain.kind !== "rendered" || branded.kind !== "rendered") throw new Error("not rendered");
    expect(plain.body).not.toContain("#1a73e8");
    expect(branded.body).toContain('fill="#1a73e8"');
    expect(branded.body).toContain("#0b8043");
    // A design system that is not a look leaves the page in the default theme.
    expect(branded.body).not.toContain("print-color-adjust:exact");
  });

  it("writes a look's ground, faces, and inks into an HTML export, and keeps it in print", () => {
    const blocks = chartExampleBlocks()
      .filter((block) => block.series.length > 1)
      .slice(0, 1);
    const worn = renderArtifactHtml({
      ...definition(blocks),
      designSystem: canvasLookDesignSystem("stage", "dark"),
    });
    if (worn.kind !== "rendered") throw new Error("not rendered");
    const brand = canvasLookDesignSystem("stage", "dark")?.brand ?? {};
    expect(worn.body).toContain(":root{color-scheme:dark}");
    expect(worn.body).toContain(`body{background:${brand["color-background"]}`);
    expect(worn.body).toContain(`font-family:${brand["font-heading"]}`);
    expect(worn.body).toContain(`fill="${brand["color-chart-1"]}"`);
    expect(worn.body).toMatch(/svg \[fill="#[0-9a-f]{6}"\]\{fill:#f5f3ff\}/i);
    expect(worn.body).toContain("print-color-adjust:exact");
    // The look comes after the print rules, so a printed page keeps its ground.
    expect(worn.body.lastIndexOf("@media print")).toBeGreaterThan(
      worn.body.indexOf("body{background:#fff"),
    );
  });

  it("draws a look's charts in the series the window draws, the look's own where it names none", () => {
    const blocks = chartExampleBlocks()
      .filter((block) => block.series.length > 1)
      .slice(0, 1);
    const brand = { "color-scheme": "dark", "color-primary": "#7dd3fc" };
    const worn = renderArtifactHtml({
      ...definition(blocks),
      designSystem: { name: "Night", source: "look", brand },
    });
    if (worn.kind !== "rendered") throw new Error("not rendered");
    const series = canvasDesignSystemSeries(brand);
    expect(worn.body).toContain(`fill="${series[0] ?? ""}"`);
    // The second series is the dark scheme's own, never the light theme's.
    expect(series[1]).toBeDefined();
    expect(worn.body).toContain(`"${series[1] ?? ""}"`);
    expect(worn.body).not.toContain(`fill="${EXPORT_SERIES_COLORS[1] ?? ""}"`);
    expect(worn.body).not.toContain(`stroke="${EXPORT_SERIES_COLORS[1] ?? ""}"`);
    expect(worn.body).not.toContain("var(--oct-");
  });

  it("exports a map block as an offline SVG projection and disclosed stop/route tables without secrets or remote tile URLs", () => {
    const mapBlock = {
      blockId: "kyoto-map",
      schemaVersion: 34,
      kind: "map",
      title: "Two days in Kyoto",
      subtitle: "Walking loop",
      markers: [
        {
          markerId: "fushimi",
          label: "Fushimi Inari",
          lat: 34.9671,
          lng: 135.7727,
          order: 1,
          category: "Shrine",
          note: "Start early; secret sk-proj-1234567890abcdef",
          tone: "success",
        },
        {
          markerId: "kiyomizu",
          label: "Kiyomizu-dera",
          lat: 34.9949,
          lng: 135.785,
          order: 2,
          tone: "info",
        },
      ],
      routes: [
        {
          routeId: "day-1",
          label: "East Kyoto walk",
          markerIds: ["fushimi", "kiyomizu"],
          style: "solid",
          tone: "success",
          distanceLabel: "4.2 km",
          durationLabel: "1h 10m",
        },
      ],
    } as unknown as CanvasBlock;

    const html = renderArtifactHtml(definition([mapBlock]));
    expect(html.kind).toBe("rendered");
    if (html.kind !== "rendered") return;
    expect(html.body).toContain("<svg");
    expect(html.body).toContain("<polyline");
    expect(html.body).toContain("Fushimi Inari");
    expect(html.body).toContain("East Kyoto walk");
    expect(html.body).toContain("[redacted]");
    expect(html.body).not.toContain("sk-proj-");
    expect(html.body).not.toContain("openstreetmap.org");

    const md = renderArtifactMarkdown(definition([mapBlock]));
    expect(md.kind).toBe("rendered");
    if (md.kind !== "rendered") return;
    expect(md.body).toContain("Fushimi Inari");
    expect(md.body).toContain("4.2 km");
    expect(md.body).not.toContain("sk-proj-");
  });
});
