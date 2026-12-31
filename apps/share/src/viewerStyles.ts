import { CANVAS_MAX_DECK_BUILDS, defaultWorkspaceFrameTheme } from "./shareKit.ts";

// An image's focus point, in steps of 5%, as the custom properties its
// `object-position` reads: the share admits no style attribute.
const FOCUS_RULES = Array.from({ length: 21 }, (_, index) => {
  const at = String(index * 5);
  return `.focus-x-${at} { --focus-x: ${at}%; }\n.focus-y-${at} { --focus-y: ${at}%; }`;
}).join("\n");

const BUILD_STEPS = Array.from({ length: CANVAS_MAX_DECK_BUILDS }, (_, index) => index + 1);

// A slide's builds, stepped by the address without script. The slide's own
// address is its start, with nothing built; each build is a mark ahead of the
// slide that the address can name. A built element carries the build that
// shows it, so what is still to come is hidden, and what arrives with the
// step enters, unless the reader reduces motion. A design slide is a static
// frame per step, and the finished one wherever no step is named.
const BUILD_RULES = [
  ".deck-step { display: block; scroll-margin-top: 1rem; }",
  ".deck-stage:has(.deck-step:target) .deck-slide:not(:has(> .deck-step:target)) { display: none; }",
  '.deck-slide:target > .deck-nav[data-step]:not([data-step="0"]) { display: none; }',
  ...BUILD_STEPS.map(
    (step) =>
      `.deck-step[data-step="${String(step)}"]:target ~ .deck-nav[data-step="${String(step)}"] { display: flex; }`,
  ),
  ".deck-nav__build { color: var(--muted); font-variant-numeric: tabular-nums; }",
  ".deck-slide:target [data-build] { visibility: hidden; }",
  ...BUILD_STEPS.filter((step) => step < CANVAS_MAX_DECK_BUILDS).map(
    (step) =>
      `.deck-step[data-step="${String(step)}"]:target ~ .deck-slide__canvas :is(${BUILD_STEPS.filter(
        (later) => later > step,
      )
        .map((later) => `[data-build="${String(later)}"]`)
        .join(", ")}) { visibility: hidden; }`,
  ),
  ".deck-frame-step { display: none; }",
  ".deck-frame-final { display: block; }",
  ".deck-slide:is(:target, :has(> .deck-step:target)) .deck-frame-step { display: none; }",
  '.deck-slide:target .deck-frame-step[data-frame-step="0"] { display: block; }',
  ...BUILD_STEPS.map(
    (step) =>
      `.deck-step[data-step="${String(step)}"]:target ~ .deck-slide__canvas .deck-frame-step[data-frame-step="${String(step)}"] { display: block; }`,
  ),
  "@media (prefers-reduced-motion: no-preference) {",
  '  [data-entrance="fade"] { --share-build: share-build-fade; }',
  '  [data-entrance="rise"] { --share-build: share-build-rise; }',
  '  [data-entrance="scale"] { --share-build: share-build-scale; }',
  '  [data-entrance="wipe"] { --share-build: share-build-wipe; }',
  ...BUILD_STEPS.map(
    (step) =>
      `  .deck-step[data-step="${String(step)}"]:target ~ .deck-slide__canvas [data-build="${String(step)}"] { animation: var(--share-build, none) 300ms cubic-bezier(0.22, 1, 0.36, 1) both; }`,
  ),
  "  @keyframes share-build-fade { from { opacity: 0; } }",
  "  @keyframes share-build-rise { from { opacity: 0; translate: 0 24px; } }",
  "  @keyframes share-build-scale { from { opacity: 0; scale: 0.92; } }",
  "  @keyframes share-build-wipe { from { clip-path: inset(0 100% 0 0); } }",
  "}",
].join("\n");

// The page's names for the app's default colours, read from the app's own
// table. A link follows the reader's system, so it carries both modes.
const PAGE_COLORS = [
  ["--bg", "--oct-bg"],
  ["--fg", "--oct-fg"],
  ["--strong", "--oct-fg-strong"],
  ["--muted", "--oct-fg-2"],
  ["--line", "--oct-border"],
  ["--surface", "--oct-surface-warm"],
  ["--accent", "--oct-accent-fg"],
  ["--on-accent", "--oct-accent-on"],
  ["--info", "--oct-surface-warm"],
  ["--success", "--oct-success-soft"],
  ["--warning", "--oct-warn-soft"],
  ["--danger", "--oct-danger-soft"],
  ["--diff-add", "--oct-success-fg"],
  ["--diff-remove", "--oct-danger-fg"],
  ["--warn", "--oct-warn-fg"],
  ["--error", "--oct-danger-fg"],
  ["--focus", "--oct-focus-edge"],
] as const;

function pageColors(scheme: "light" | "dark"): string {
  const tokens = new Map<string, string>(defaultWorkspaceFrameTheme(scheme).tokens);
  return PAGE_COLORS.flatMap(([name, token]) => {
    const value = tokens.get(token);
    return value === undefined ? [] : [`  ${name}: ${value};`];
  }).join("\n");
}

/** The one first-party stylesheet the viewer loads: no font service, no import, no image. */
export const VIEWER_CSS = `
:root {
  color-scheme: light dark;
${pageColors("light")}
}
@media (prefers-color-scheme: dark) {
  :root {
${pageColors("dark")}
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 1rem/1.65 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
main { max-width: 52rem; margin: 0 auto; padding: 2rem 1rem 1rem; }
footer {
  max-width: 52rem;
  margin: 0 auto;
  padding: 1rem;
  color: var(--muted);
  font-size: 0.875rem;
  border-top: 1px solid var(--line);
}
h1, h2, h3, h4, h5, h6 { color: var(--strong); font-weight: 600; line-height: 1.25; margin: 2rem 0 0.75rem; }
h1 { font-size: 1.75rem; margin-top: 0; }
a { color: var(--accent); text-decoration-color: color-mix(in srgb, var(--accent) 40%, transparent); text-underline-offset: 0.2em; }
a:hover { text-decoration-color: currentColor; }
.meta, .note { color: var(--muted); font-size: 0.875rem; }
.story { margin: 1rem 0; padding-left: 1.25rem; }
.story > li + li { margin-top: 1rem; }
.story p { margin: 0.25rem 0; }
.summary tfoot td { font-weight: 600; border-top: 1px solid var(--line); }
.subtitle { margin: -0.25rem 0 0.5rem; font-size: 1.125rem; color: var(--muted); }
.byline { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 0 0 0.25rem; color: var(--muted); font-size: 0.875rem; }
.caption { margin: 0.4rem 0 0; color: var(--muted); font-size: 0.875rem; }
.caption strong { color: var(--fg); }
.contents, .notes { margin: 1.5rem 0; padding: 0.75rem 0; border-block: 1px solid var(--line); }
.contents h2, .notes h2 { margin: 0 0 0.5rem; font-size: 0.875rem; color: var(--muted); }
.contents ol { list-style: none; padding-left: 0; margin: 0; }
.notes ol { margin: 0; font-size: 0.875rem; }
.block { margin: 1rem 0; }
.table-scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-size: 0.9375rem; }
caption { text-align: left; color: var(--muted); padding-bottom: 0.25rem; font-size: 0.875rem; }
th, td { border-bottom: 1px solid var(--line); padding: 0.4rem 0.6rem; text-align: left; vertical-align: top; }
th { color: var(--muted); font-weight: 500; }
pre, code { font: 0.875rem/1.5 ui-monospace, "SF Mono", Menlo, monospace; }
pre { background: var(--surface); padding: 0.75rem 1rem; overflow-x: auto; border-radius: 8px; }
code { background: var(--surface); padding: 0.1rem 0.3rem; border-radius: 4px; }
pre code { background: none; padding: 0; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.diff-add { color: var(--diff-add); }
.diff-remove { color: var(--diff-remove); }
.diff-header { color: var(--muted); }
blockquote { margin: 1rem 0; padding-left: 1rem; border-left: 3px solid var(--line); }
blockquote footer { border: 0; padding: 0; margin: 0; font-size: 0.875rem; }
.callout { padding: 0.75rem 1rem; border-radius: 8px; background: var(--info); }
.callout > :first-child { margin-top: 0; }
.callout > :last-child { margin-bottom: 0; }
.callout.tone-success { background: var(--success); }
.callout.tone-warning { background: var(--warning); }
.callout.tone-danger { background: var(--danger); }
.callout-title { font-weight: 600; margin: 0 0 0.25rem; }
.metric dt { color: var(--muted); font-size: 0.875rem; }
.metric dd, .metric-value { margin: 0; font-size: 1.75rem; font-weight: 600; }
.delta { color: var(--muted); font-size: 0.875rem; margin-left: 0.5rem; font-weight: 500; }
.status { color: var(--muted); font-size: 0.875rem; font-weight: 500; }
.status.tone-success { color: var(--diff-add); }
.status.tone-warning { color: var(--warn); }
.status.tone-danger { color: var(--error); }
.reference { margin: 0.75rem 0; padding: 0.75rem 1rem; border-radius: 8px; background: var(--surface); }
.choice-note { color: var(--muted); font-size: 0.875rem; margin-top: 0.5rem; }
.dashboard { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 1rem; }
.dashboard-cell { padding: 0.75rem 1rem; border-radius: 8px; background: var(--surface); min-width: 0; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 1.5rem; }
.pane { border-top: 1px solid var(--line); }
.tree { list-style: none; padding-left: 0; }
.depth-1 { padding-left: 1.25rem; }
.depth-2 { padding-left: 2.5rem; }
.depth-3 { padding-left: 3.75rem; }
.depth-4 { padding-left: 5rem; }
.depth-5 { padding-left: 6.25rem; }
.depth-6 { padding-left: 7.5rem; }
.depth-7 { padding-left: 8.75rem; }
.depth-8 { padding-left: 10rem; }
.image-placeholder { margin: 0; padding: 1rem; border-radius: 8px; background: var(--surface); color: var(--muted); }
.image { margin: 0 0 1rem; }
.image img { display: block; max-width: 100%; height: auto; border-radius: 6px; }
.image figcaption { margin-top: 0.4rem; color: var(--muted); }
.map-figure { margin: 0 0 1rem; }
.map-svg { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
.map-grid-line { stroke: var(--line); stroke-width: 1; }
.map-grid-label { fill: var(--muted); font-size: 10px; }
.map-route { fill: none; stroke: var(--accent); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.map-route-success { stroke: var(--diff-add); }
.map-route-danger { stroke: var(--diff-remove); }
.map-route-neutral { stroke: var(--muted); }
.map-pin { fill: var(--accent); stroke: var(--bg); stroke-width: 2; }
.map-pin-success { fill: var(--diff-add); }
.map-pin-danger { fill: var(--diff-remove); }
.map-pin-neutral { fill: var(--muted); }
.map-pin-badge { fill: var(--bg); font-size: 10px; font-weight: 600; text-anchor: middle; }
.map-pin-label { fill: var(--fg); font-size: 11px; font-weight: 500; }
.map-scale-bg { fill: var(--bg); opacity: 0.9; }
.map-scale-line { stroke: var(--fg); stroke-width: 1.5; }
.map-scale-label { fill: var(--fg); font-size: 10px; }
.wb-figure { margin: 0 0 1rem; }
.wb-svg { display: block; width: 100%; height: auto; max-height: 80vh; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
.wb-tone-neutral { --wb-tone: var(--muted); }
.wb-tone-accent { --wb-tone: var(--accent); }
.wb-tone-success { --wb-tone: var(--diff-add); }
.wb-tone-danger { --wb-tone: var(--diff-remove); }
.wb-section { fill: color-mix(in srgb, var(--wb-tone) 6%, transparent); stroke: color-mix(in srgb, var(--wb-tone) 40%, transparent); stroke-width: 1; }
.wb-section-label { fill: var(--wb-tone); font-size: 13px; font-weight: 600; }
.wb-connector { stroke: var(--muted); stroke-width: 1.5; }
.wb-dashed { stroke-dasharray: 6 4; }
.wb-arrow { fill: var(--muted); }
.wb-connector-label { fill: var(--muted); font-size: 11px; text-anchor: middle; paint-order: stroke; stroke: var(--bg); stroke-width: 4; }
.wb-note { fill: var(--surface); stroke: var(--line); stroke-width: 1; }
.wb-note:not(.wb-tone-neutral) { fill: color-mix(in srgb, var(--wb-tone) 16%, var(--surface)); }
.wb-shape { fill: var(--surface); stroke: var(--wb-tone); stroke-width: 1.5; }
.wb-shape.wb-tone-neutral { stroke: var(--fg); }
.wb-words { fill: var(--fg); }
.wb-picture-frame { fill: color-mix(in srgb, var(--muted) 8%, var(--surface)); stroke: var(--line); stroke-width: 1; }
.wb-picture-alt { fill: var(--muted); }
.wb-title { font-weight: 600; }
.wb-outline { margin: 0 0 1rem; color: var(--muted); }
.design-frame { display: block; width: 100%; max-width: 100%; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
.design-frame-card { margin: 0 0 1rem; }
.design-frame-card figcaption { color: var(--muted); font-size: 0.875rem; margin-bottom: 0.35rem; }
.design-frame-switcher { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0 0 0.75rem; }
.run-link { display: inline-block; padding: 0.4rem 0.9rem; border-radius: 6px; background: var(--surface); text-decoration: none; }
.run-link[aria-current="page"] { background: var(--accent); color: var(--on-accent); font-weight: 600; }
.image img[class*="aspect-"] { width: 100%; object-fit: cover; object-position: var(--focus-x, 50%) var(--focus-y, 50%); }
.image img.aspect-16-9 { aspect-ratio: 16 / 9; }
.image img.aspect-4-3 { aspect-ratio: 4 / 3; }
.image img.aspect-3-2 { aspect-ratio: 3 / 2; }
.image img.aspect-1-1 { aspect-ratio: 1 / 1; }
.image img.aspect-4-5 { aspect-ratio: 4 / 5; }
.image img.aspect-9-16 { aspect-ratio: 9 / 16; }
${FOCUS_RULES}
.deck-contents ol { columns: 2 14rem; margin: 0 0 1rem; }
.deck-stage { display: grid; gap: 1.5rem; }
.deck-slide { scroll-margin-top: 1rem; }
.deck-slide__canvas { position: relative; aspect-ratio: 16 / 9; overflow: hidden; container-type: inline-size; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
.deck-slide__picture { position: absolute; top: 0; left: 0; width: 1920px; height: 1080px; border: 0; transform-origin: 0 0; scale: tan(atan2(100cqw, 1920px)); }
.deck-slide__still { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.deck-run { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 0.5rem 0 0; }
.deck-run__running { display: inline-flex; align-items: center; gap: 0.375rem; font-weight: 600; }
.deck-run__running::before { content: ""; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--accent); }
.deck-slide__sheet { position: absolute; top: 0; left: 0; width: 1920px; height: 1080px; transform-origin: 0 0; scale: tan(atan2(100cqw, 1920px)); display: grid; grid-template-rows: auto auto 1fr auto auto; gap: 24px; padding: 72px 96px; font-size: 36px; line-height: 1.35; overflow: hidden; }
.deck-slide__sheet .note { font-size: 26px; }
.deck-slide__header, .deck-slide__footer { margin: 0; color: var(--muted); font-size: 26px; }
.deck-slide__footer { display: flex; justify-content: space-between; gap: 24px; grid-row: 5; }
.deck-slide__title { margin: 0; font-size: 72px; line-height: 1.1; grid-row: 2; }
.deck-slide__body { min-height: 0; overflow: hidden; grid-row: 3; }
.deck-slide__body h2, .deck-slide__body h3 { margin-top: 0; font-size: 44px; }
.deck-slide__body table { font-size: 30px; }
.deck-slide__takeaway { margin: 0; font-size: 40px; font-weight: 600; color: var(--accent); grid-row: 4; }
.deck-layout-split { grid-template-columns: 2fr 3fr; column-gap: 72px; }
.deck-layout-split .deck-slide__header, .deck-layout-split .deck-slide__footer { grid-column: 1 / -1; }
.deck-layout-split .deck-slide__title { grid-column: 1; grid-row: 2 / 4; align-self: center; }
.deck-layout-split .deck-slide__takeaway { grid-column: 1; grid-row: 4; }
.deck-layout-split .deck-slide__body { grid-column: 2; grid-row: 2 / 5; align-self: center; }
.deck-layout-big-number .deck-slide__body { align-self: center; }
.deck-layout-big-number .metric dd, .deck-layout-big-number .metric-value { font-size: 240px; line-height: 1; font-weight: 700; }
.deck-layout-big-number .metric dt { font-size: 44px; }
.deck-layout-full-bleed { color: var(--fg); }
.deck-layout-full-bleed .deck-slide__body { position: absolute; inset: 0; z-index: 0; }
.deck-layout-full-bleed .deck-slide__body .image { margin: 0; height: 100%; }
.deck-layout-full-bleed .deck-slide__body img { width: 100%; height: 100%; max-width: none; border-radius: 0; object-fit: cover; object-position: var(--focus-x, 50%) var(--focus-y, 50%); }
.deck-layout-full-bleed .deck-slide__body figcaption { display: none; }
.deck-layout-full-bleed > :not(.deck-slide__body) { position: relative; z-index: 1; justify-self: start; padding: 12px 24px; border-radius: 6px; background: color-mix(in srgb, var(--bg) 88%, transparent); }
.deck-nav { display: none; justify-content: space-between; align-items: center; margin-top: 0.75rem; }
.deck-stage:has(.deck-slide:target) .deck-slide:not(:target) { display: none; }
.deck-slide:target .deck-nav { display: flex; }
${BUILD_RULES}
@supports not (scale: tan(atan2(1px, 1px))) {
  .deck-slide__canvas { aspect-ratio: auto; }
  .deck-slide__picture { position: static; width: 100%; height: auto; aspect-ratio: 16 / 9; scale: none; }
  .deck-slide__sheet { position: static; width: auto; height: auto; padding: 1rem; font-size: 1rem; scale: none; }
  .deck-slide__title { font-size: 1.5rem; }
  .deck-slide__takeaway { font-size: 1.125rem; }
  .deck-layout-big-number .metric dd, .deck-layout-big-number .metric-value { font-size: 3rem; }
}
.error { color: var(--error); }
input, select, textarea, button { font: inherit; padding: 0.4rem 0.75rem; border: 0; border-radius: 6px; background: var(--surface); color: var(--fg); }
button { cursor: pointer; justify-self: end; background: var(--accent); color: var(--on-accent); font-weight: 500; }
main form, main form label { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.report form { display: grid; gap: 0.5rem; max-width: 28rem; margin-top: 0.5rem; }
.report label { display: grid; gap: 0.25rem; }
@media (forced-colors: active) {
  input, select, textarea, button, .callout, .dashboard-cell, .reference, .run-link { border: 1px solid CanvasText; }
  :focus-visible { outline: 2px solid Highlight; }
}
@media print {
  body { background: #fff; color: #000; }
  .report, .design-frame-switcher, .deck-nav, .deck-contents { display: none; }
  .deck-stage .deck-slide { display: block; break-inside: avoid; break-after: page; }
  a { color: inherit; text-decoration: underline; }
}
`;
