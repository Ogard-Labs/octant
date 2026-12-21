import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import type { CanvasChartBlock } from "@octant/contracts/canvas";

/**
 * Charts an agent is shown when it asks how to draw one.
 * Wire shape, not a branded block: describe returns these objects as-is.
 */
export const revenueShareExample = {
  blockId: "revenue-share",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "pie" as const,
  series: [
    {
      seriesId: "revenue",
      label: "Revenue",
      points: [
        { x: "Product", y: 42 },
        { x: "Services", y: 28 },
        { x: "Support", y: 12 },
      ],
    },
  ],
};

export const costSplitExample = {
  blockId: "cost-split",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "donut" as const,
  series: [
    {
      seriesId: "cost",
      label: "Cost",
      points: [
        { x: "Compute", y: 18 },
        { x: "Storage", y: 7 },
        { x: "Network", y: 4 },
      ],
    },
  ],
};

export const quarterlyStackExample = {
  blockId: "quarterly-stack",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "stacked-bar" as const,
  series: [
    {
      seriesId: "product",
      label: "Product",
      points: [
        { x: "Q1", y: 10 },
        { x: "Q2", y: 14 },
        { x: "Q3", y: 12 },
      ],
    },
    {
      seriesId: "services",
      label: "Services",
      points: [
        { x: "Q1", y: 6 },
        { x: "Q2", y: 8 },
        { x: "Q3", y: 9 },
      ],
    },
  ],
};

export const quarterlyGroupExample = {
  blockId: "quarterly-group",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "grouped-bar" as const,
  series: [
    {
      seriesId: "east",
      label: "East",
      points: [
        { x: "Q1", y: 8 },
        { x: "Q2", y: 11 },
        { x: "Q3", y: 9 },
      ],
    },
    {
      seriesId: "west",
      label: "West",
      points: [
        { x: "Q1", y: 5 },
        { x: "Q2", y: 7 },
        { x: "Q3", y: 10 },
      ],
    },
  ],
};

export const revenueAndMarginExample = {
  blockId: "revenue-margin",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "bar-line" as const,
  series: [
    {
      seriesId: "revenue",
      label: "Revenue",
      mark: "bar" as const,
      points: [
        { x: "Q1", y: 40 },
        { x: "Q2", y: 52 },
        { x: "Q3", y: 48 },
      ],
    },
    {
      seriesId: "margin",
      label: "Margin",
      mark: "line" as const,
      points: [
        { x: "Q1", y: 12 },
        { x: "Q2", y: 15 },
        { x: "Q3", y: 11 },
      ],
    },
  ],
};

/** Where visitors drop off on the way to paying: each stage no larger than the last. */
export const signupFunnelExample = {
  blockId: "signup-funnel",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "funnel" as const,
  format: "number" as const,
  series: [
    {
      seriesId: "visitors",
      label: "Visitors",
      points: [
        { x: "Visited pricing", y: 12_400 },
        { x: "Started trial", y: 3_100 },
        { x: "Invited a teammate", y: 1_240 },
        { x: "Paid", y: 410 },
      ],
    },
  ],
};

/** Two services compared on the same five axes, each scored out of five. */
export const serviceProfileRadarExample = {
  blockId: "service-profile",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "radar" as const,
  series: [
    {
      seriesId: "managed",
      label: "Managed",
      points: [
        { x: "Latency", y: 4 },
        { x: "Cost", y: 2 },
        { x: "Uptime", y: 5 },
        { x: "Support", y: 4 },
        { x: "Control", y: 2 },
      ],
    },
    {
      seriesId: "self-hosted",
      label: "Self-hosted",
      points: [
        { x: "Latency", y: 3 },
        { x: "Cost", y: 4 },
        { x: "Uptime", y: 3 },
        { x: "Support", y: 2 },
        { x: "Control", y: 5 },
      ],
    },
  ],
};

/** Where a week's sessions came from and where they ended, as flows between named nodes. */
export const trafficSankeyExample = {
  blockId: "traffic-flow",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "sankey" as const,
  format: "compact" as const,
  series: [],
  links: [
    { source: "Search", target: "Docs", value: 5_200 },
    { source: "Search", target: "Pricing", value: 2_100 },
    { source: "Social", target: "Pricing", value: 1_300 },
    { source: "Social", target: "Blog", value: 900 },
    { source: "Docs", target: "Trial", value: 1_800 },
    { source: "Pricing", target: "Trial", value: 1_500 },
    { source: "Pricing", target: "Left", value: 1_900 },
    { source: "Blog", target: "Left", value: 900 },
  ],
};

/**
 * A trend that states its finding: a title that says what happened, a
 * subtitle that says what was counted, and callouts on the two jumps.
 */
export const subscriberTrendExample = {
  blockId: "subscriber-trend",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "line" as const,
  title: "Up 2,304 subscribers this year, most of it before May",
  subtitle: "Email subscribers at the end of each month, 2026",
  series: [
    {
      seriesId: "subscribers",
      label: "Subscribers",
      points: [
        { x: "Dec", y: 7_311 },
        { x: "Jan", y: 7_808, note: "+344 on Jan 25" },
        { x: "Feb", y: 8_320 },
        { x: "Mar", y: 8_711, note: "+184 on Mar 15" },
        { x: "Apr", y: 9_016 },
        { x: "May", y: 9_130 },
        { x: "Jun", y: 9_239 },
      ],
    },
  ],
};

/** A month the reader should look at, emphasized so the others recede. */
export const monthlyGrowthExample = {
  blockId: "monthly-growth",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "bar" as const,
  title: "Growth picked up again in September",
  subtitle: "Net new subscribers per month",
  series: [
    {
      seriesId: "net-new",
      label: "Net new",
      points: [
        { x: "Jun", y: 109 },
        { x: "Jul", y: 38 },
        { x: "Aug", y: 32 },
        { x: "Sep", y: 210, note: "+210", emphasis: true as const },
        { x: "Oct", y: 96 },
      ],
    },
  ],
};

/**
 * A data story: the chart pinned beside three steps that walk the reader
 * from where the year began to where it ended, highlighting one plan, then
 * zooming to the quarters it turned in with a note on the launch.
 */
export const planMixStoryExample = {
  blockId: "plan-mix-story",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "line" as const,
  title: "Team plans overtook Pro in the second half",
  subtitle: "Paying accounts by plan at the end of each quarter, 2026",
  series: [
    {
      seriesId: "team",
      label: "Team",
      points: [
        { x: "Q1", y: 410 },
        { x: "Q2", y: 520 },
        { x: "Q3", y: 760 },
        { x: "Q4", y: 980 },
      ],
    },
    {
      seriesId: "pro",
      label: "Pro",
      points: [
        { x: "Q1", y: 690 },
        { x: "Q2", y: 720 },
        { x: "Q3", y: 740 },
        { x: "Q4", y: 760 },
      ],
    },
  ],
  story: [
    {
      stepId: "start",
      label: "Pro led as the year began",
      text: "At the end of the first quarter Pro held 690 paying accounts, against 410 on Team.",
      highlight: ["pro"],
    },
    {
      stepId: "turn",
      label: "Team caught up in the summer",
      text: "Shared workspaces launched in July, and Team added 240 accounts in one quarter.",
      range: { from: "Q2", to: "Q4" },
      note: { seriesId: "team", x: "Q3", text: "Shared workspaces" },
    },
    {
      stepId: "now",
      label: "Team now leads",
      text: "By December Team held 980 accounts, 220 more than Pro.",
      highlight: ["team"],
    },
  ],
};

/**
 * A benchmark judged against its frame budgets: bars on their side so the
 * operation names read whole, a log scale because the readings span three
 * orders of magnitude, each value written at its bar, and the bars past the
 * 60 Hz budget drawn in its danger tone.
 */
export const latencyBudgetExample = {
  blockId: "latency-budget",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "grouped-bar" as const,
  orientation: "horizontal" as const,
  scale: "log" as const,
  unit: "ms",
  valueLabels: true as const,
  title: "Search and date grouping miss the 60 Hz budget past 5,000 messages",
  subtitle: "Release build, median of 20 runs, at 2,541 and 5,041 messages",
  referenceLines: [
    { value: 8.33, label: "8.3 ms (120 Hz)", tone: "success" as const },
    { value: 16.67, label: "16.7 ms (60 Hz)", tone: "danger" as const, flags: "above" as const },
  ],
  series: [
    {
      seriesId: "small",
      label: "2,541 messages",
      points: [
        { x: "Scroll 25 rows (p99)", y: 1.17 },
        { x: "Sender search", y: 0.15 },
        { x: "Date grouping", y: 27.6 },
        { x: "Text search", y: 51.5 },
      ],
    },
    {
      seriesId: "large",
      label: "5,041 messages",
      points: [
        { x: "Scroll 25 rows (p99)", y: 1.13 },
        { x: "Sender search", y: 47.4, note: "316× slower" },
        { x: "Date grouping", y: 33.3 },
        { x: "Text search", y: 144.1 },
      ],
    },
  ],
};

/**
 * How operating profit moved from last year to this one: each step a change,
 * and the opening and closing figures as totals the steps add up to.
 */
export const profitBridgeExample = {
  blockId: "profit-bridge",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "waterfall" as const,
  title: "Support costs took back most of the price rise",
  series: [
    {
      seriesId: "profit",
      label: "Operating profit",
      points: [
        { x: "Last year", y: 420, total: true as const },
        { x: "Price rise", y: 180 },
        { x: "New customers", y: 95 },
        { x: "Support costs", y: -140 },
        { x: "Hosting", y: -45 },
        { x: "This year", y: 510, total: true as const },
      ],
    },
  ],
};

/** Each region's sales against its target, over the bands that read as poor, fair, and good. */
export const regionTargetsExample = {
  blockId: "region-targets",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "bullet" as const,
  title: "South beat its target; North and West fell short",
  series: [
    {
      seriesId: "sales",
      label: "Sales",
      points: [
        { x: "North", y: 84, target: 90, bands: [60, 80, 100] },
        { x: "South", y: 112, target: 100, bands: [60, 80, 120] },
        { x: "West", y: 71, target: 80, bands: [50, 70, 90] },
      ],
    },
  ],
};

/** How each plan's score moved between two surveys. */
export const satisfactionShiftExample = {
  blockId: "satisfaction-shift",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "chart" as const,
  chartType: "slope" as const,
  title: "Satisfaction rose on every plan but Free",
  subtitle: "Average score out of 10, spring and autumn surveys",
  series: [
    {
      seriesId: "team",
      label: "Team",
      points: [
        { x: "Spring", y: 7.2 },
        { x: "Autumn", y: 8.1 },
      ],
    },
    {
      seriesId: "pro",
      label: "Pro",
      points: [
        { x: "Spring", y: 7.8 },
        { x: "Autumn", y: 8 },
      ],
    },
    {
      seriesId: "free",
      label: "Free",
      points: [
        { x: "Spring", y: 6.9 },
        { x: "Autumn", y: 6.4 },
      ],
    },
  ],
};

export const chartExamples = [
  revenueShareExample,
  costSplitExample,
  quarterlyStackExample,
  quarterlyGroupExample,
  revenueAndMarginExample,
  signupFunnelExample,
  serviceProfileRadarExample,
  trafficSankeyExample,
  subscriberTrendExample,
  monthlyGrowthExample,
  profitBridgeExample,
  regionTargetsExample,
  satisfactionShiftExample,
  planMixStoryExample,
  latencyBudgetExample,
] as const;

function chartBlock(value: unknown): CanvasChartBlock {
  const block = decodeCanvasBlock(value);
  if (block.kind !== "chart") {
    throw new Error("Chart example did not decode as a chart block.");
  }
  return block;
}

export function chartExampleBlocks() {
  return chartExamples.map(chartBlock);
}
