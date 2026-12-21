import { describe, expect, it } from "vitest";
import { canvasFlowSite } from "./canvasFlowSite";
import { canvasMockupHtml } from "./canvasMockupHtml";
import {
  CANVAS_FLOW_HOTSPOT_COMPONENTS,
  decodeCanvasBlock,
  type CanvasMockupBlock,
} from "@octant/contracts/canvas";

const decodedSearch = decodeCanvasBlock({
  blockId: "search",
  schemaVersion: 23,
  kind: "mockup",
  device: "phone",
  title: "Search",
  nodes: [
    { nodeId: "window", component: "window", label: "Search" },
    { nodeId: "go", parentId: "window", component: "button", label: "Go" },
    { nodeId: "hint", parentId: "window", component: "text", label: "Type a name" },
  ],
});
if (decodedSearch.kind !== "mockup") throw new Error("expected a mockup");
const search: CanvasMockupBlock = decodedSearch;

const decodedResults = decodeCanvasBlock({
  blockId: "results",
  schemaVersion: 23,
  kind: "mockup",
  device: "phone",
  title: "Results",
  nodes: [{ nodeId: "window", component: "window", label: "Results" }],
});
if (decodedResults.kind !== "mockup") throw new Error("expected a mockup");
const results: CanvasMockupBlock = decodedResults;

const flow = {
  title: "Search flow",
  screens: [
    { screenId: "s1", blockId: "search" },
    { screenId: "s2", blockId: "results" },
  ],
  edges: [{ edgeId: "go", fromScreenId: "s1", toScreenId: "s2", fromNodeId: "go", label: "Go" }],
};

describe("flow site", () => {
  it("links a hotspot to its target screen with a real anchor, and navigates by :target alone", () => {
    const site = canvasFlowSite({ flow, blocks: [search, results] });
    expect(site).toContain('id="oct-flow-s1" data-start=""');
    expect(site).toContain('id="oct-flow-s2"');
    // The hotspot inside the source screen's page is the anchor to the target.
    expect(site).toContain('<a class="oct-mockup-hotspot" href="#oct-flow-s2">Go</a>');
    // Navigation is CSS alone: no script anywhere in the site.
    expect(site.toLowerCase()).not.toContain("<script");
    expect(site).toContain(".oct-flow-screen:target");
    // The generated mockup pages carry their own stylesheet.
    expect(site).toContain(".oct-mockup-page {");
    // The first screen opens the site before any anchor is followed.
    expect(site).toContain(".oct-flow-screen[data-start] { display: block; }");
  });

  it("lists a screen-level transition under its source screen, and leaves a dead end unlinked", () => {
    const site = canvasFlowSite({
      flow: {
        ...flow,
        edges: [{ edgeId: "back", fromScreenId: "s2", toScreenId: "s1", label: "Start over" }],
      },
      blocks: [search, results],
    });
    expect(site).toContain('href="#oct-flow-s1">Start over');
    // The first screen holds no links: nothing leaves it in this flow.
    expect(site).not.toContain('href="#oct-flow-s2">Go');
  });

  it("moves to a screen with its transition's motion, and a cut writes no motion", () => {
    expect(canvasFlowSite({ flow, blocks: [search, results] })).not.toContain("oct-enter-");
    const site = canvasFlowSite({
      flow: { ...flow, edges: [{ ...flow.edges[0]!, transition: "push" as const }] },
      blocks: [search, results],
      scope: "checkout",
    });
    expect(site).toContain(
      '.octant-entrance[id="oct-flow-checkout~s2~push"]:target{animation:oct-enter-push',
    );
    expect(site).toContain('href="#oct-flow-checkout~s2~push">Go</a>');
    expect(site).toContain(
      '<section class="oct-flow-screen" id="oct-flow-checkout~s2" aria-label="Results"><div class="octant-entrance" id="oct-flow-checkout~s2~push"><h3>Results</h3>',
    );
    expect(site).toContain("@media (prefers-reduced-motion: no-preference){");
    expect(site.toLowerCase()).not.toContain("<script");
  });

  it("moves along each transition the way its own edge says, when two reach one screen", () => {
    const site = canvasFlowSite({
      flow: {
        ...flow,
        edges: [
          { ...flow.edges[0]!, transition: "push" as const },
          {
            edgeId: "skip",
            fromScreenId: "s1",
            toScreenId: "s2",
            label: "Skip",
            transition: "fade" as const,
          },
          { edgeId: "plain", fromScreenId: "s1", toScreenId: "s2", label: "Plain" },
        ],
      },
      blocks: [search, results],
    });
    expect(site).toContain('href="#oct-flow-s2~push">Go</a>');
    expect(site).toContain('href="#oct-flow-s2~fade">Skip →</a>');
    // A transition without motion reaches the screen itself, a cut.
    expect(site).toContain('href="#oct-flow-s2">Plain →</a>');
    expect(site).toContain(
      '.octant-entrance[id="oct-flow-s2~push"]:target{animation:oct-enter-push',
    );
    expect(site).toContain(
      '.octant-entrance[id="oct-flow-s2~fade"]:target{animation:oct-enter-fade',
    );
    expect(site).not.toContain('.oct-flow-screen[id="oct-flow-s2"]:target{animation');
  });

  it("is deterministic: the same flow exports the same bytes", () => {
    const first = canvasFlowSite({ flow, blocks: [search, results] });
    const second = canvasFlowSite({ flow, blocks: [search, results] });
    expect(first).toBe(second);
  });

  it("carries the design screen markup the caller passes", () => {
    const site = canvasFlowSite({
      flow: {
        ...flow,
        screens: [
          { screenId: "s1", blockId: "search" },
          { screenId: "s2", blockId: "site", frameId: "home" },
        ],
      },
      blocks: [
        search,
        {
          blockId: "site",
          schemaVersion: 23,
          kind: "design",
          title: "Site",
          size: "desktop",
          frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
        } as never,
      ],
      designScreenHtml: new Map([["s2", '<iframe sandbox srcdoc="<h1>Home</h1>"></iframe>']]),
    });
    expect(site).toContain("<iframe sandbox");
  });
});

describe("flow site navigation", () => {
  it("scopes each flow's anchors and start screen, so two flows on one page never blank each other", () => {
    const one = canvasFlowSite({ flow, blocks: [search, results], scope: "first" });
    const two = canvasFlowSite({ flow, blocks: [search, results], scope: "second" });
    expect(one).toContain('id="oct-flow-first~s1"');
    expect(two).toContain('id="oct-flow-second~s1"');
    expect(two).toContain('href="#oct-flow-second~s2"');
    // The start screen shows until an anchor in its own site is followed.
    expect(one).toContain(
      ".oct-flow-site:not(:has(.oct-flow-screen:target, .oct-flow-screen :target)) > .oct-flow-screen[data-start]",
    );
    expect(one).not.toContain("body:not(");
  });

  it("lists a hotspot transition the screen's page cannot draw, so its target stays reachable", () => {
    const decoded = decodeCanvasBlock({
      blockId: "settings",
      schemaVersion: 23,
      kind: "mockup",
      device: "phone",
      title: "Settings",
      nodes: [
        { nodeId: "window", component: "window", label: "Settings" },
        { nodeId: "tabs", parentId: "window", component: "tabs", label: "Sections" },
        { nodeId: "general", parentId: "tabs", component: "card", label: "General" },
        { nodeId: "advanced", parentId: "tabs", component: "card", label: "Advanced" },
        { nodeId: "reset", parentId: "advanced", component: "button", label: "Reset" },
      ],
    });
    if (decoded.kind !== "mockup") throw new Error("expected a mockup");
    const site = canvasFlowSite({
      flow: {
        title: "Settings flow",
        screens: [
          { screenId: "s1", blockId: "settings" },
          { screenId: "s2", blockId: "results" },
        ],
        edges: [
          {
            edgeId: "reset",
            fromScreenId: "s1",
            toScreenId: "s2",
            fromNodeId: "reset",
            label: "Reset",
          },
        ],
      },
      blocks: [decoded, results],
    });
    // The button sits on the second tab, which the page does not show.
    expect(site).not.toContain('class="oct-mockup-hotspot"');
    expect(site).toContain('<a href="#oct-flow-s2">Reset →</a>');
  });
});

describe("a design screen's hotspot in the exported site", () => {
  it("lists the transition as a link, since a sandboxed frame cannot follow its own anchor", () => {
    const site = canvasFlowSite({
      flow: {
        title: "Site flow",
        screens: [
          { screenId: "s1", blockId: "site", frameId: "home" },
          { screenId: "s2", blockId: "results" },
        ],
        edges: [
          { edgeId: "go", fromScreenId: "s1", toScreenId: "s2", fromNodeId: "go", label: "Go" },
        ],
      },
      blocks: [
        results,
        {
          blockId: "site",
          schemaVersion: 26,
          kind: "design",
          title: "Site",
          size: "desktop",
          frames: [
            { frameId: "home", title: "Home", html: '<a id="go" href="#octant-flow:s2">Go</a>' },
          ],
        } as never,
      ],
    });
    expect(site).toContain('<a href="#oct-flow-s2">Go →</a>');
  });
});

describe("mockup page generator", () => {
  it("draws an anchor for every component a flow may start a transition from", () => {
    for (const component of CANVAS_FLOW_HOTSPOT_COMPONENTS) {
      const decoded = decodeCanvasBlock({
        blockId: "screen",
        schemaVersion: 23,
        kind: "mockup",
        device: "phone",
        title: "Screen",
        nodes: [
          { nodeId: "window", component: "window", label: "Screen" },
          { nodeId: "hotspot", parentId: "window", component, label: "Next" },
        ],
      });
      if (decoded.kind !== "mockup") throw new Error("expected a mockup");
      const page = canvasMockupHtml(decoded, { hotspots: new Map([["hotspot", "#next"]]) });
      expect(page, component).toContain('<a class="oct-mockup-hotspot" href="#next">Next</a>');
    }
  });

  it("draws a placed component's subtree at every instance, and the library components inert", () => {
    const decoded = decodeCanvasBlock({
      blockId: "inbox",
      schemaVersion: 24,
      kind: "mockup",
      device: "phone",
      title: "Inbox",
      definitions: [
        {
          defId: "row",
          label: "Message row",
          nodes: [
            { nodeId: "row-card", component: "card", label: "Message" },
            { nodeId: "row-text", parentId: "row-card", component: "text", label: "From Ada" },
          ],
        },
      ],
      nodes: [
        { nodeId: "window", component: "window", label: "Inbox" },
        { nodeId: "hero", parentId: "window", component: "hero", label: "Hello", value: "Lede" },
        { nodeId: "load", parentId: "window", component: "progress", label: "Sync", progress: 40 },
        { nodeId: "first", parentId: "window", component: "instance", label: "Row", defId: "row" },
        { nodeId: "second", parentId: "window", component: "instance", label: "Row", defId: "row" },
      ],
    });
    if (decoded.kind !== "mockup") throw new Error("expected a mockup");
    const page = canvasMockupHtml(decoded);
    expect(page.split("From Ada")).toHaveLength(3);
    expect(page).toContain('<p class="oct-mockup-hero-title">Hello</p><p>Lede</p>');
    expect(page).toContain('<progress value="40" max="100"></progress>');
    expect(page).not.toContain("<script");
  });

  it("renders the catalog semantically and inert, with values and states", () => {
    const page = canvasMockupHtml(search);
    expect(page).toContain("<h2>Search</h2>");
    expect(page).toContain('aria-label="Search"');
    // The button is inert; the text reads as prose.
    expect(page).toContain("<button");
    expect(page).toContain("disabled>Type a name".replace("Type a name", "Go"));
    expect(page).not.toContain("<script");
  });

  it("turns the nodes a caller names into anchors, and leaves the rest inert", () => {
    const page = canvasMockupHtml(search, {
      hotspots: new Map([["go", "#oct-flow-s2"]]),
    });
    expect(page).toContain('<a class="oct-mockup-hotspot" href="#oct-flow-s2">Go</a>');
    expect(page).not.toContain('href="#oct-flow-s2">Type a name');
  });
});
