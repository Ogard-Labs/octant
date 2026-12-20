/** The one first-party stylesheet the viewer loads: no font service, no import, no image. */
export const VIEWER_CSS = `
:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #1b1b1d;
  --muted: #5f5f66;
  --line: #d9d9de;
  --surface: #f5f5f7;
  --accent: #2f5fd0;
  --info: #e6eefc;
  --success: #e3f4ea;
  --warning: #fbf0dc;
  --danger: #fbe6e4;
  --diff-add: #1f7a4d;
  --diff-remove: #b3261e;
  --error: #b3261e;
  --focus: #2f5fd0;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #131315;
    --fg: #ececef;
    --muted: #a0a0a8;
    --line: #34343a;
    --surface: #1c1c1f;
    --accent: #7ea2f5;
    --info: #1f2a46;
    --success: #173024;
    --warning: #33270f;
    --danger: #3a1b19;
    --diff-add: #5fd397;
    --diff-remove: #ff8c85;
    --error: #ff8c85;
    --focus: #7ea2f5;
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
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 2rem 0 0.75rem; }
h1 { font-size: 2rem; margin-top: 0; }
a { color: var(--accent); }
.meta, .note { color: var(--muted); font-size: 0.875rem; }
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
th, td { border: 1px solid var(--line); padding: 0.4rem 0.6rem; text-align: left; vertical-align: top; }
th { background: var(--surface); }
pre, code { font: 0.875rem/1.5 ui-monospace, "SF Mono", Menlo, monospace; }
pre { background: var(--surface); padding: 0.75rem 1rem; overflow-x: auto; border-radius: 6px; }
code { background: var(--surface); padding: 0.1rem 0.3rem; border-radius: 4px; }
pre code { background: none; padding: 0; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.diff-add { color: var(--diff-add); }
.diff-remove { color: var(--diff-remove); }
.diff-header { color: var(--muted); }
blockquote { margin: 1rem 0; padding-left: 1rem; border-left: 3px solid var(--line); }
blockquote footer { border: 0; padding: 0; margin: 0; font-size: 0.875rem; }
.callout { padding: 0.75rem 1rem; border-radius: 6px; border: 1px solid var(--line); background: var(--info); }
.callout.tone-success { background: var(--success); }
.callout.tone-warning { background: var(--warning); }
.callout.tone-danger { background: var(--danger); }
.callout-title { font-weight: 600; margin: 0 0 0.25rem; }
.metric dt { color: var(--muted); font-size: 0.875rem; }
.metric dd, .metric-value { margin: 0; font-size: 1.75rem; font-weight: 600; }
.delta { color: var(--muted); font-size: 0.875rem; margin-left: 0.5rem; font-weight: 500; }
.status { display: inline-block; padding: 0.05rem 0.5rem; border-radius: 999px; background: var(--surface); border: 1px solid var(--line); font-size: 0.8125rem; }
.status.tone-info { background: var(--info); }
.status.tone-success { background: var(--success); }
.status.tone-warning { background: var(--warning); }
.status.tone-danger { background: var(--danger); }
.reference { margin: 0.75rem 0; padding: 0.75rem 1rem; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); }
.choice-note { color: var(--muted); font-size: 0.875rem; margin-top: 0.5rem; }
.dashboard { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 1rem; }
.dashboard-cell { padding: 0.75rem 1rem; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); min-width: 0; }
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
.image-placeholder { margin: 0; padding: 1rem; border: 1px dashed var(--line); border-radius: 6px; color: var(--muted); }
.image { margin: 0 0 1rem; }
.image img { display: block; max-width: 100%; height: auto; border-radius: 6px; }
.image figcaption { margin-top: 0.4rem; color: var(--muted); }
.map-figure { margin: 0 0 1rem; }
.map-svg { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); }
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
.design-frame { display: block; width: 100%; max-width: 100%; border: 1px solid var(--line); border-radius: 6px; background: #fff; }
.design-frame-card { margin: 0 0 1rem; }
.design-frame-card figcaption { color: var(--muted); font-size: 0.875rem; margin-bottom: 0.35rem; }
.design-frame-switcher { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0 0 0.75rem; }
.run-link { display: inline-block; padding: 0.4rem 0.9rem; border: 1px solid var(--accent); border-radius: 6px; text-decoration: none; }
.run-link[aria-current="page"] { background: var(--accent); color: var(--bg); font-weight: 600; }
.error { color: var(--error); }
input, select, textarea, button { font: inherit; padding: 0.4rem 0.6rem; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--fg); }
button { cursor: pointer; background: var(--surface); }
.report form { display: grid; gap: 0.5rem; max-width: 28rem; margin-top: 0.5rem; }
.report label { display: grid; gap: 0.25rem; }
@media (forced-colors: active) {
  .status, .callout, .dashboard-cell, .reference, .run-link { border: 1px solid CanvasText; }
  :focus-visible { outline: 2px solid Highlight; }
}
@media print {
  body { background: #fff; color: #000; }
  .report, .design-frame-switcher { display: none; }
  a { color: inherit; text-decoration: underline; }
}
`;
