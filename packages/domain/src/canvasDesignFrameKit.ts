import {
  CANVAS_BRAND_BUNDLED_FACES,
  canvasBrandScheme,
  type CanvasBrandScheme,
} from "@octant/contracts/canvas";
import { chartSeriesColors, getDefaultToken } from "@octant/theme";

/**
 * The frame kit: the first-party stylesheet a design drawn in the workspace
 * theme receives ahead of its own styles. It reads only the semantic tokens
 * the host writes into the frame, so a page built from these classes reads as
 * part of Octant in every theme and in forced colours. Authors may override
 * any rule; their stylesheet comes after this one. It uses tokens and system
 * colours only, never a colour of its own.
 */
export const DESIGN_FRAME_KIT = `
html {
  font-family: var(--oct-font-body);
  font-size: var(--oct-text-base);
  line-height: var(--oct-leading-body);
  color: var(--oct-fg);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

a {
  color: var(--oct-accent-fg);
  text-decoration: underline;
  text-decoration-color: var(--oct-border);
  text-underline-offset: 0.2em;
}

::selection {
  background: var(--oct-selection);
}

/* A look may name a heading face. Where none is set the property is invalid
   at computed-value time and the heading inherits, as it would without this
   rule, so a page without a heading face draws exactly as before. */
:where(h1, h2, h3, h4, h5, h6) {
  font-family: var(--oct-font-heading);
}

/* ── article ── */

/* The reading measure holds the running text, not the article: tiles, tabs,
   tables, callouts and code span the page's width, so every box shares one
   right edge. The rch unit is the page's body ch, so a heading keeps the
   measure its paragraphs have; a browser without it uses the heading's ch. */
.oct-article :where(h1, h2, h3, h4, p, ul, ol, blockquote, figcaption) {
  box-sizing: border-box;
  max-width: 72ch;
  max-width: 72rch;
}

.oct-article > :first-child {
  margin-top: 0;
}

.oct-article > :last-child {
  margin-bottom: 0;
}

.oct-article h1,
.oct-article h2,
.oct-article h3,
.oct-article h4 {
  color: var(--oct-fg);
  font-weight: var(--oct-weight-strong);
  line-height: var(--oct-leading-heading);
  letter-spacing: var(--oct-tracking-snug);
  text-wrap: balance;
}

.oct-article h1 {
  margin: 0 0 var(--oct-space-3);
  font-size: var(--oct-text-3xl);
  letter-spacing: var(--oct-tracking-tight);
}

.oct-article h2 {
  margin: var(--oct-space-8) 0 var(--oct-space-3);
  font-size: var(--oct-text-xl);
}

.oct-article h3 {
  margin: var(--oct-space-6) 0 var(--oct-space-2);
  font-size: var(--oct-text-lg);
}

.oct-article h4 {
  margin: var(--oct-space-4) 0 var(--oct-space-2);
  font-size: var(--oct-text-base);
}

.oct-article p,
.oct-article ul,
.oct-article ol,
.oct-article blockquote,
.oct-article figure {
  margin: 0 0 var(--oct-space-4);
}

.oct-article ul,
.oct-article ol {
  padding-left: var(--oct-space-6);
}

.oct-article li + li {
  margin-top: var(--oct-space-1);
}

.oct-article blockquote {
  padding-left: var(--oct-space-4);
  border-left: 2px solid var(--oct-border);
  color: var(--oct-muted);
}

.oct-article hr {
  margin: var(--oct-space-8) 0;
  border: 0;
  border-top: 1px solid var(--oct-border);
}

.oct-article figcaption {
  margin-top: var(--oct-space-2);
  color: var(--oct-meta);
  font-size: var(--oct-text-xs);
}

.oct-eyebrow {
  margin: 0 0 var(--oct-space-2);
  color: var(--oct-meta);
  font-size: var(--oct-text-xs);
  font-weight: var(--oct-weight-medium);
  letter-spacing: var(--oct-tracking-wide);
  text-transform: uppercase;
}

.oct-lede {
  color: var(--oct-muted);
  font-size: var(--oct-text-lg);
  line-height: var(--oct-leading-snug);
  text-wrap: pretty;
}

.oct-muted {
  color: var(--oct-meta);
}

/* ── layout ── */

.oct-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  gap: var(--oct-space-3);
  margin: 0 0 var(--oct-space-4);
}

/* ── cards ── */

.oct-card {
  padding: var(--oct-space-4);
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-md);
  background: var(--oct-surface);
}

.oct-card > :first-child {
  margin-top: 0;
}

.oct-card > :last-child {
  margin-bottom: 0;
}

.oct-card__title {
  margin: 0 0 var(--oct-space-2);
  font-size: var(--oct-text-base);
  font-weight: var(--oct-weight-strong);
}

/* ── metric tiles ── */

.oct-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr));
  gap: var(--oct-space-3);
  margin: 0 0 var(--oct-space-6);
}

.oct-metric {
  display: grid;
  gap: var(--oct-space-1);
  padding: var(--oct-space-3) var(--oct-space-4);
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-md);
  background: var(--oct-surface);
}

.oct-metric__label {
  color: var(--oct-meta);
  font-size: var(--oct-text-xs);
}

.oct-metric__value {
  color: var(--oct-fg);
  font-size: var(--oct-text-2xl);
  font-weight: var(--oct-weight-strong);
  font-variant-numeric: tabular-nums;
  letter-spacing: var(--oct-tracking-tight);
  line-height: var(--oct-leading-tight);
}

.oct-metric__delta {
  color: var(--oct-meta);
  font-size: var(--oct-text-xs);
  font-variant-numeric: tabular-nums;
}

.oct-metric__delta--good {
  color: var(--oct-success-fg);
}

.oct-metric__delta--bad {
  color: var(--oct-danger-fg);
}

/* ── badges ── */

.oct-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--oct-space-1);
  padding: 1px var(--oct-space-2);
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-pill);
  background: var(--oct-fg-soft);
  color: var(--oct-fg-2);
  font-size: var(--oct-text-xs);
  font-weight: var(--oct-weight-medium);
  line-height: var(--oct-leading-snug);
  white-space: nowrap;
}

.oct-badge--accent {
  border-color: transparent;
  background: var(--oct-accent-soft);
  color: var(--oct-accent-fg);
}

.oct-badge--success {
  border-color: transparent;
  background: var(--oct-success-soft);
  color: var(--oct-success-fg);
}

.oct-badge--warn {
  border-color: transparent;
  background: var(--oct-warn-soft);
  color: var(--oct-warn-fg);
}

.oct-badge--danger {
  border-color: transparent;
  background: var(--oct-danger-soft);
  color: var(--oct-danger-fg);
}

/* ── scores ──
   A filled label for a score or a verdict in a table of many. A badge tints
   its words and stays quiet in running text; here the fill carries the tone,
   so a column reads at a glance, and the words keep the strong ink. The info
   tone is the first chart series, not the accent: an accent may be any hue,
   and a scale needs four that stay apart. */

.oct-score {
  display: inline-block;
  box-sizing: border-box;
  min-width: 2.75em;
  padding: 1px var(--oct-space-2);
  border: 1px solid transparent;
  border-radius: var(--oct-radius-sm);
  background: var(--oct-fg-soft);
  color: var(--oct-fg-strong);
  font-weight: var(--oct-weight-strong);
  font-variant-numeric: tabular-nums;
  line-height: var(--oct-leading-snug);
  text-align: center;
  white-space: nowrap;
}

.oct-score--danger {
  background: color-mix(in srgb, var(--oct-danger-fg) 28%, var(--oct-bg));
}

.oct-score--warn {
  background: color-mix(in oklab, var(--oct-warn-fg) 16%, var(--oct-warn-soft));
}

.oct-score--info {
  background: color-mix(in srgb, var(--oct-series-1) 28%, var(--oct-bg));
}

.oct-score--success {
  background: color-mix(in oklab, var(--oct-success-fg) 16%, var(--oct-success-soft));
}

/* ── change ──
   One score now and after, on a line from 0 to 10: a dot at --now, a ring at
   --after. The two numbers stand beside it as text, so the drawing repeats
   them and needs no label of its own. */

.oct-change {
  --oct-change-mark: 10px;
  --oct-change-run: calc(100% - var(--oct-change-mark));
  position: relative;
  display: inline-block;
  box-sizing: border-box;
  width: 100%;
  min-width: 72px;
  height: var(--oct-change-mark);
  background:
    radial-gradient(circle closest-side, var(--oct-fg-strong) 92%, transparent) calc(var(--now) * 10%)
      50% / var(--oct-change-mark) var(--oct-change-mark) no-repeat,
    linear-gradient(var(--oct-border), var(--oct-border)) 0 50% / 100% 1px no-repeat;
  vertical-align: middle;
}

.oct-change::before {
  content: "";
  position: absolute;
  top: calc(50% - 1px);
  left: calc(var(--oct-change-run) * min(var(--now), var(--after)) / 10 + var(--oct-change-mark));
  width: max(
    0px,
    var(--oct-change-run) * (max(var(--now), var(--after)) - min(var(--now), var(--after))) / 10 -
      var(--oct-change-mark)
  );
  height: 2px;
  background: var(--oct-meta);
}

.oct-change::after {
  content: "";
  position: absolute;
  top: 0;
  left: calc(var(--oct-change-run) * var(--after) / 10);
  box-sizing: border-box;
  width: var(--oct-change-mark);
  height: var(--oct-change-mark);
  border: 2px solid var(--oct-fg-strong);
  border-radius: 50%;
}

/* ── callouts ── */

/* A quiet note: one hairline all round, like the tiles and tables beside it.
   The tone is a small dot in its ink before the first line, never a coloured
   edge, and a callout with no tone has the dot in the meta ink. */

.oct-callout {
  margin: 0 0 var(--oct-space-4);
  padding: var(--oct-space-3) var(--oct-space-4);
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-md);
  background: var(--oct-surface);
}

.oct-callout > :last-child {
  margin-bottom: 0;
}

.oct-callout > :where(p, h2, h3, h4):first-child::before {
  content: "";
  display: inline-block;
  margin-right: var(--oct-space-2);
  border: 0.25em solid var(--oct-callout-tone, var(--oct-meta));
  border-radius: 50%;
}

/* Two classes, so the title keeps its tight gap inside an article too. */
.oct-callout .oct-callout__title {
  margin: 0 0 var(--oct-space-1);
  color: var(--oct-fg);
  font-weight: var(--oct-weight-strong);
}

.oct-callout--success {
  --oct-callout-tone: var(--oct-success-fg);
}

.oct-callout--warn {
  --oct-callout-tone: var(--oct-warn-fg);
}

.oct-callout--danger {
  --oct-callout-tone: var(--oct-danger-fg);
}

/* ── tables ── */

.oct-table-wrap {
  margin: 0 0 var(--oct-space-4);
  overflow-x: auto;
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-md);
}

.oct-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--oct-text-sm);
  font-variant-numeric: tabular-nums;
}

.oct-table th,
.oct-table td {
  padding: var(--oct-space-2) var(--oct-space-3);
  border-bottom: 1px solid var(--oct-border);
  text-align: left;
  vertical-align: top;
}

.oct-table th {
  color: var(--oct-meta);
  font-size: var(--oct-text-xs);
  font-weight: var(--oct-weight-medium);
  white-space: nowrap;
}

.oct-table tbody tr:last-child td {
  border-bottom: 0;
}

/* ── code ── */

code,
kbd,
pre {
  font-family: var(--oct-font-mono);
  font-size: 0.9em;
}

:not(pre) > code {
  padding: 0 0.3em;
  border-radius: 4px;
  background: var(--oct-fg-soft);
}

.oct-code {
  margin: 0 0 var(--oct-space-4);
  padding: var(--oct-space-3) var(--oct-space-4);
  overflow-x: auto;
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-sm);
  background: var(--oct-surface);
  line-height: var(--oct-leading-code);
  white-space: pre;
}

/* ── tabs ──
   Radio inputs and their labels, then one panel per tab in the same order.
   A checked radio shows the panel at its position, so the page switches tabs
   without running anything. Panels must be the block's only div children.
   CSS cannot pair the nth radio with the nth panel generically, so the kit
   pairs eight and the author instructions and DESIGN.md teach that limit. */

.oct-tabs {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--oct-space-4);
  margin: 0 0 var(--oct-space-4);
}

.oct-tabs > input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}

.oct-tabs > label {
  padding: var(--oct-space-2) 0;
  border-bottom: 2px solid transparent;
  color: var(--oct-meta);
  cursor: pointer;
  font-size: var(--oct-text-sm);
  font-weight: var(--oct-weight-medium);
}

.oct-tabs > label:hover {
  color: var(--oct-fg);
}

.oct-tabs > input:checked + label {
  border-bottom-color: var(--oct-fg);
  color: var(--oct-fg);
}

.oct-tabs > input:focus-visible + label {
  outline: 2px solid var(--oct-muted);
  outline-offset: 2px;
  border-radius: 2px;
}

.oct-tabs > .oct-tab-panel {
  display: none;
  flex-basis: 100%;
  margin-top: -1px;
  padding-top: var(--oct-space-4);
  border-top: 1px solid var(--oct-border);
}

.oct-tabs > .oct-tab-panel > :first-child {
  margin-top: 0;
}

.oct-tabs > input:nth-of-type(1):checked ~ .oct-tab-panel:nth-of-type(1),
.oct-tabs > input:nth-of-type(2):checked ~ .oct-tab-panel:nth-of-type(2),
.oct-tabs > input:nth-of-type(3):checked ~ .oct-tab-panel:nth-of-type(3),
.oct-tabs > input:nth-of-type(4):checked ~ .oct-tab-panel:nth-of-type(4),
.oct-tabs > input:nth-of-type(5):checked ~ .oct-tab-panel:nth-of-type(5),
.oct-tabs > input:nth-of-type(6):checked ~ .oct-tab-panel:nth-of-type(6),
.oct-tabs > input:nth-of-type(7):checked ~ .oct-tab-panel:nth-of-type(7),
.oct-tabs > input:nth-of-type(8):checked ~ .oct-tab-panel:nth-of-type(8) {
  display: block;
}

/* ── slides ──
   A slide is drawn at 1920x1080 and scaled as one picture, so the kit lays
   it out in fixed pixels: safe margins, a 12-column grid, and a type ramp
   whose body never drops below 32px. The header and footer repeat on every
   slide, and the footer's count reads the --oct-slide-label token the host
   writes into each slide's page, so it counts without script. */

:root {
  --oct-slide-margin-x: 96px;
  --oct-slide-margin-y: 72px;
  --oct-slide-gap: 48px;
  --oct-slide-display: 120px;
  --oct-slide-title: 72px;
  --oct-slide-subtitle: 44px;
  --oct-slide-body: 36px;
  --oct-slide-caption: 26px;
  --oct-slide-number: 240px;
  --oct-build-duration: var(--oct-motion-panel, 300ms);
  --oct-build-ease: var(--oct-ease-motion, cubic-bezier(0.22, 1, 0.36, 1));
}

.oct-slide {
  position: relative;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  grid-template-rows: auto minmax(0, 1fr) auto;
  column-gap: var(--oct-slide-gap);
  row-gap: 32px;
  width: 1920px;
  height: 1080px;
  padding: var(--oct-slide-margin-y) var(--oct-slide-margin-x);
  overflow: hidden;
  background: var(--oct-bg);
  color: var(--oct-fg);
  font-family: var(--oct-font-body);
  font-size: var(--oct-slide-body);
  line-height: 1.3;
}

.oct-slide :where(h1, h2, h3, p, ul, ol, blockquote, figure) {
  margin: 0;
}

.oct-slide__header,
.oct-slide__footer {
  grid-column: 1 / -1;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--oct-slide-gap);
  color: var(--oct-meta);
  font-size: var(--oct-slide-caption);
  font-variant-numeric: tabular-nums;
}

.oct-slide__header {
  grid-row: 1;
}

.oct-slide__footer {
  grid-row: 3;
}

.oct-slide__count::after {
  content: var(--oct-slide-label, "");
}

.oct-slide__body {
  grid-column: 1 / -1;
  grid-row: 2;
  display: grid;
  grid-template-columns: subgrid;
  align-content: center;
  row-gap: 32px;
  min-height: 0;
}

.oct-slide__body > * {
  grid-column: 1 / -1;
}

.oct-slide__eyebrow {
  color: var(--oct-accent-fg);
  font-size: var(--oct-slide-caption);
  font-weight: var(--oct-weight-medium);
  letter-spacing: var(--oct-tracking-wide);
  text-transform: uppercase;
}

.oct-slide__display,
.oct-slide__title {
  font-family: var(--oct-font-heading);
  font-weight: var(--oct-weight-strong);
  letter-spacing: var(--oct-tracking-tight);
  text-wrap: balance;
}

.oct-slide__display {
  font-size: var(--oct-slide-display);
  line-height: 1.04;
}

.oct-slide__title {
  font-size: var(--oct-slide-title);
  line-height: 1.1;
}

.oct-slide__subtitle,
.oct-slide__takeaway {
  color: var(--oct-muted);
  font-size: var(--oct-slide-subtitle);
  line-height: 1.25;
  text-wrap: pretty;
}

.oct-slide__text {
  font-size: var(--oct-slide-body);
  text-wrap: pretty;
}

.oct-slide__caption {
  color: var(--oct-meta);
  font-size: var(--oct-slide-caption);
}

.oct-slide__list {
  display: grid;
  gap: 24px;
  padding-left: 1.2em;
}

.oct-slide__figure {
  min-width: 0;
  min-height: 0;
}

.oct-slide__figure > :where(img, svg, video) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

/* Title: the deck's name low on the slide, its subtitle under it. */
.oct-slide--title .oct-slide__body {
  align-content: end;
}

.oct-slide--title .oct-slide__body > * {
  grid-column: 1 / span 10;
}

/* Section: a divider, the section's name large against an accent rule. */
.oct-slide--section .oct-slide__body > * {
  grid-column: 1 / span 9;
}

.oct-slide--section .oct-slide__title {
  padding-left: 40px;
  border-left: 12px solid var(--oct-accent);
  font-size: var(--oct-slide-display);
}

/* Statement: one sentence, large, and nothing else. */
.oct-slide--statement .oct-slide__body > * {
  grid-column: 2 / span 10;
}

.oct-slide--statement .oct-slide__display {
  text-align: center;
}

/* Agenda: the sections in order, numbered, in two columns past five. */
.oct-slide--agenda .oct-slide__list {
  counter-reset: oct-agenda;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: var(--oct-slide-gap);
  padding: 0;
  list-style: none;
}

.oct-slide--agenda .oct-slide__list > li {
  display: flex;
  gap: 24px;
  align-items: baseline;
  padding-top: 16px;
  border-top: 1px solid var(--oct-border);
  counter-increment: oct-agenda;
}

.oct-slide--agenda .oct-slide__list > li::before {
  min-width: 2ch;
  color: var(--oct-accent-fg);
  content: counter(oct-agenda, decimal-leading-zero);
  font-variant-numeric: tabular-nums;
  font-weight: var(--oct-weight-strong);
}

/* Split: the words beside a figure, the figure taking the larger half. */
.oct-slide--split .oct-slide__body {
  align-items: center;
}

.oct-slide--split .oct-slide__body > .oct-slide__text-column {
  display: grid;
  grid-column: 1 / span 5;
  gap: 32px;
}

.oct-slide--split .oct-slide__body > .oct-slide__figure {
  grid-column: 6 / -1;
  height: 100%;
}

/* Headline: the title over the figure, the takeaway under it. */
.oct-slide--headline .oct-slide__body {
  grid-template-rows: auto minmax(0, 1fr) auto;
  align-content: stretch;
}

.oct-slide--headline .oct-slide__figure {
  height: 100%;
}

/* Full bleed: the figure fills the slide and the words sit on a scrim of the
   page's own ground, so they read over any picture. */
.oct-slide--full-bleed .oct-slide__figure {
  position: absolute;
  inset: 0;
}

.oct-slide--full-bleed .oct-slide__figure > :where(img, video) {
  object-fit: cover;
}

.oct-slide--full-bleed .oct-slide__header,
.oct-slide--full-bleed .oct-slide__footer,
.oct-slide--full-bleed .oct-slide__body {
  position: relative;
}

.oct-slide--full-bleed .oct-slide__body {
  align-content: end;
}

.oct-slide__scrim {
  grid-column: 1 / span 8;
  display: grid;
  gap: 16px;
  padding: 40px 48px;
  border-radius: var(--oct-radius-md);
  background: color-mix(in srgb, var(--oct-bg) 88%, transparent);
}

/* Big number: one figure, very large, with what it means beside it. */
.oct-slide--big-number .oct-slide__body > * {
  grid-column: 1 / span 10;
}

.oct-slide__number {
  color: var(--oct-accent-fg);
  font-family: var(--oct-font-heading);
  font-size: var(--oct-slide-number);
  font-variant-numeric: tabular-nums;
  font-weight: var(--oct-weight-strong);
  letter-spacing: var(--oct-tracking-tight);
  line-height: 1;
}

/* Comparison: two or three columns of equal weight. */
.oct-slide__columns {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  gap: var(--oct-slide-gap);
}

.oct-slide__column {
  display: grid;
  align-content: start;
  gap: 24px;
  padding: 40px;
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-md);
  background: var(--oct-surface);
}

.oct-slide__column > h3 {
  font-family: var(--oct-font-heading);
  font-size: var(--oct-slide-subtitle);
  font-weight: var(--oct-weight-strong);
}

/* Quote: the words large, the speaker under them. */
.oct-slide--quote .oct-slide__body > * {
  grid-column: 2 / span 10;
}

.oct-slide--quote blockquote {
  font-family: var(--oct-font-heading);
  font-size: var(--oct-slide-title);
  line-height: 1.15;
  text-wrap: balance;
}

.oct-slide--quote blockquote::before {
  display: block;
  color: var(--oct-accent-fg);
  content: "\\201C";
  font-size: 1.6em;
  line-height: 0.6;
}

.oct-slide--quote cite {
  color: var(--oct-meta);
  font-size: var(--oct-slide-caption);
  font-style: normal;
}

/* Builds: what a slide reveals step by step arrives with one of these. The
   host hides each anchor until Present reaches its step; without a step, as
   in a picture or a share, everything is shown. Under Reduce motion every
   entrance is an appear. */

@keyframes oct-build-appear {
  from {
    opacity: 1;
  }
}

@keyframes oct-build-fade {
  from {
    opacity: 0;
  }
}

@keyframes oct-build-rise {
  from {
    opacity: 0;
    translate: 0 24px;
  }
}

@keyframes oct-build-scale {
  from {
    opacity: 0;
    scale: 0.96;
  }
}

@keyframes oct-build-wipe {
  from {
    clip-path: inset(0 100% 0 0);
  }

  to {
    clip-path: inset(0 0 0 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --oct-build-duration: 0s;
  }
}

:root[data-octant-reduced-motion="true"] {
  --oct-build-duration: 0s;
}

/* ── page sections ──
   A landing page's sections in the same rhythm a deck has: a hero, a feature
   grid, a testimonial, pricing, questions, and a footer. Tokens only. */

.oct-section {
  padding: var(--oct-space-8) 0;
}

.oct-hero {
  display: grid;
  gap: var(--oct-space-4);
  padding: calc(var(--oct-space-8) * 2) 0;
}

.oct-hero__title {
  margin: 0;
  font-family: var(--oct-font-heading);
  font-size: calc(var(--oct-text-3xl) * 1.6);
  font-weight: var(--oct-weight-strong);
  letter-spacing: var(--oct-tracking-tight);
  line-height: var(--oct-leading-tight);
  text-wrap: balance;
}

.oct-hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--oct-space-3);
}

.oct-button {
  display: inline-flex;
  align-items: center;
  padding: var(--oct-space-2) var(--oct-space-4);
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-md);
  background: var(--oct-surface);
  color: var(--oct-fg);
  font-weight: var(--oct-weight-medium);
  text-decoration: none;
}

.oct-button--primary {
  border-color: var(--oct-accent);
  background: var(--oct-accent);
  color: var(--oct-accent-on);
}

.oct-features {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: var(--oct-space-6);
}

.oct-feature {
  display: grid;
  align-content: start;
  gap: var(--oct-space-2);
}

.oct-feature__title {
  margin: 0;
  font-size: var(--oct-text-lg);
  font-weight: var(--oct-weight-strong);
}

.oct-testimonial {
  margin: 0;
  padding: var(--oct-space-6);
  border-left: 3px solid var(--oct-accent);
  background: var(--oct-surface);
}

.oct-testimonial blockquote {
  margin: 0 0 var(--oct-space-3);
  font-family: var(--oct-font-heading);
  font-size: var(--oct-text-xl);
  line-height: var(--oct-leading-snug);
  text-wrap: balance;
}

.oct-testimonial figcaption {
  color: var(--oct-meta);
  font-size: var(--oct-text-sm);
}

.oct-pricing {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: var(--oct-space-4);
}

.oct-plan {
  display: grid;
  align-content: start;
  gap: var(--oct-space-3);
  padding: var(--oct-space-6);
  border: 1px solid var(--oct-border);
  border-radius: var(--oct-radius-md);
  background: var(--oct-surface);
}

.oct-plan--featured {
  border: 2px solid var(--oct-accent);
}

.oct-plan__price {
  font-family: var(--oct-font-heading);
  font-size: var(--oct-text-3xl);
  font-variant-numeric: tabular-nums;
  font-weight: var(--oct-weight-strong);
}

.oct-faq {
  display: grid;
  border-top: 1px solid var(--oct-border);
}

.oct-faq > details {
  padding: var(--oct-space-3) 0;
  border-bottom: 1px solid var(--oct-border);
}

.oct-faq > details > summary {
  cursor: pointer;
  font-weight: var(--oct-weight-medium);
}

.oct-faq > details > :not(summary) {
  margin: var(--oct-space-2) 0 0;
  color: var(--oct-muted);
}

.oct-site-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--oct-space-4);
  padding: var(--oct-space-6) 0;
  border-top: 1px solid var(--oct-border);
  color: var(--oct-meta);
  font-size: var(--oct-text-sm);
}

/* Forced colours replace every fill, so a tone keeps its meaning through its
   border and words (a callout's dot turns to the text colour), and the chosen
   tab through a system highlight. */
@media (forced-colors: active) {
  .oct-badge,
  .oct-badge--accent,
  .oct-badge--success,
  .oct-badge--warn,
  .oct-badge--danger,
  .oct-score {
    border-color: CanvasText;
  }

  .oct-change {
    --oct-fg-strong: CanvasText;
    --oct-border: CanvasText;
  }

  .oct-change::before {
    background: CanvasText;
  }

  .oct-tabs > label {
    border-bottom-color: Canvas;
  }

  .oct-tabs > input:checked + label {
    border-bottom-color: Highlight;
  }

  .oct-slide__scrim,
  .oct-slide__column,
  .oct-plan {
    border: 1px solid CanvasText;
  }

  .oct-slide--section .oct-slide__title,
  .oct-testimonial {
    border-left-color: Highlight;
  }
}
`;

/**
 * The workspace tokens a themed frame receives, read from Octant's own page
 * when the frame is drawn. These are the semantic `--oct-*` roles the frame
 * kit reads; an author may read them too.
 */
export const DESIGN_FRAME_THEME_TOKENS: ReadonlyArray<string> = [
  "--oct-bg",
  "--oct-surface",
  "--oct-surface-warm",
  "--oct-fg-strong",
  "--oct-fg",
  "--oct-fg-2",
  "--oct-fg-soft",
  "--oct-fg-faint",
  "--oct-muted",
  "--oct-meta",
  "--oct-border",
  "--oct-border-soft",
  "--oct-selection",
  "--oct-focus-edge",
  "--oct-accent",
  "--oct-accent-fg",
  "--oct-accent-on",
  "--oct-accent-soft",
  "--oct-success",
  "--oct-success-fg",
  "--oct-success-soft",
  "--oct-warn",
  "--oct-warn-fg",
  "--oct-warn-soft",
  "--oct-danger",
  "--oct-danger-fg",
  "--oct-danger-soft",
  "--oct-series-1",
  "--oct-series-2",
  "--oct-series-3",
  "--oct-series-4",
  "--oct-series-5",
  "--oct-series-6",
  "--oct-font-body",
  "--oct-font-heading",
  "--oct-font-mono",
  "--oct-text-xs",
  "--oct-text-sm",
  "--oct-text-base",
  "--oct-text-lg",
  "--oct-text-xl",
  "--oct-text-2xl",
  "--oct-text-3xl",
  "--oct-leading-body",
  "--oct-leading-tight",
  "--oct-leading-heading",
  "--oct-leading-snug",
  "--oct-leading-code",
  "--oct-weight-medium",
  "--oct-weight-strong",
  "--oct-tracking-tight",
  "--oct-tracking-snug",
  "--oct-tracking-wide",
  "--oct-space-1",
  "--oct-space-2",
  "--oct-space-3",
  "--oct-space-4",
  "--oct-space-6",
  "--oct-space-8",
  "--oct-radius-sm",
  "--oct-radius-md",
  "--oct-radius-pill",
];

/**
 * Frame tokens with no default value: a frame receives one only when the
 * page it is drawn from sets it, as a Canvas wearing a look sets its heading
 * face. Where one is unset, the kit rule that reads it falls back to
 * inheriting, so a frame draws as it did before the token existed.
 */
export const DESIGN_FRAME_OPTIONAL_THEME_TOKENS: ReadonlySet<string> = new Set([
  "--oct-font-heading",
]);

/**
 * Frame tokens the app no longer defines under the frame's name, mapped to
 * the app role each is read from. The frame keeps its own names, which the
 * kit and designs already saved use; the app's warning tokens were folded
 * into its themed warning roles, and reading the old names returned nothing,
 * so a frame fell back to the default theme's warning colour.
 */
export const DESIGN_FRAME_THEME_TOKEN_SOURCES: ReadonlyMap<string, string> = new Map([
  ["--oct-warn", "--octant-warning-text"],
  ["--oct-warn-fg", "--octant-warning-text"],
  ["--oct-warn-soft", "--octant-warning-surface"],
]);

/**
 * Semantic CSS variable aliases mapped onto Octant's `--oct-*` tokens so
 * self-contained HTML visuals can style controls, cards, statuses, and charts
 * without hardcoding light or dark colours.
 */
export const DESIGN_VISUAL_THEME_ALIASES: ReadonlyArray<readonly [name: string, value: string]> = [
  ["--background", "var(--oct-bg)"],
  ["--foreground", "var(--oct-fg)"],
  ["--card", "var(--oct-surface)"],
  ["--card-foreground", "var(--oct-fg)"],
  ["--popover", "var(--oct-surface)"],
  ["--popover-foreground", "var(--oct-fg)"],
  ["--secondary", "var(--oct-surface-warm)"],
  ["--secondary-foreground", "var(--oct-fg)"],
  ["--muted", "var(--oct-surface-warm)"],
  ["--muted-foreground", "var(--oct-muted)"],
  ["--border", "var(--oct-border)"],
  ["--ring", "var(--oct-focus-edge, var(--oct-accent))"],
  ["--primary", "var(--oct-accent)"],
  ["--primary-foreground", "var(--oct-accent-on)"],
  ["--accent", "var(--oct-accent-fg)"],
  ["--accent-foreground", "var(--oct-accent-fg)"],
  ["--accent-surface", "var(--oct-accent-soft)"],
  ["--destructive", "var(--oct-danger-fg)"],
  ["--destructive-foreground", "var(--oct-danger-fg)"],
  ["--destructive-surface", "var(--oct-danger-soft)"],
  ["--warning", "var(--oct-warn-fg)"],
  ["--warning-foreground", "var(--oct-warn-fg)"],
  ["--warning-surface", "var(--oct-warn-soft)"],
  ["--success", "var(--oct-success-fg)"],
  ["--success-foreground", "var(--oct-success-fg)"],
  ["--success-surface", "var(--oct-success-soft)"],
  ["--info", "var(--oct-accent-fg)"],
  ["--info-foreground", "var(--oct-accent-fg)"],
  ["--info-surface", "var(--oct-accent-soft)"],
  ["--code-background", "var(--oct-surface-warm)"],
  ["--chart-1", "var(--oct-series-1)"],
  ["--chart-2", "var(--oct-series-2)"],
  ["--chart-3", "var(--oct-series-3)"],
  ["--chart-4", "var(--oct-series-4)"],
  ["--chart-5", "var(--oct-series-5)"],
  ["--chart-6", "var(--oct-series-6)"],
  ["--radius", "var(--oct-radius-md)"],
  ["--font-sans", "var(--oct-font-body)"],
  ["--font-mono", "var(--oct-font-mono)"],
];

/**
 * The default Octant workspace theme tokens for a given scheme, used by
 * headless previews and whenever a running document design is opened without
 * caller-supplied computed tokens.
 */
export function defaultWorkspaceFrameTheme(scheme: "light" | "dark"): DesignFrameThemeValues {
  const token = (id: string) => getDefaultToken(id, scheme);
  const bg = token("workspace");
  const fg = token("text-primary");
  const fgStrong = token("text-strong");
  const danger = token("danger-text");
  const accent = token("accent");
  const accentText = token("accent-text");
  return {
    scheme,
    tokens: [
      ["--oct-bg", bg],
      ["--oct-surface", token("floating")],
      ["--oct-surface-warm", token("control")],
      ["--oct-fg-strong", fgStrong],
      ["--oct-fg", fg],
      ["--oct-fg-2", token("text-secondary")],
      ["--oct-fg-soft", `color-mix(in oklab, ${fgStrong} 7%, transparent)`],
      ["--oct-fg-faint", token("text-faint")],
      ["--oct-muted", token("text-secondary")],
      ["--oct-meta", token("text-muted")],
      ["--oct-border", token("border")],
      ["--oct-border-soft", `color-mix(in oklab, ${token("border")} 55%, ${bg})`],
      ["--oct-selection", token("selection")],
      ["--oct-focus-edge", `color-mix(in srgb, ${fg} 62%, transparent)`],
      ["--oct-accent", accent],
      ["--oct-accent-fg", accentText],
      ["--oct-accent-on", token("accent-foreground")],
      ["--oct-accent-soft", `color-mix(in oklab, ${accentText} 14%, transparent)`],
      ["--oct-success", token("success-text")],
      ["--oct-success-fg", token("success-text")],
      ["--oct-success-soft", token("success-surface")],
      ["--oct-warn", token("warning-text")],
      ["--oct-warn-fg", token("warning-text")],
      ["--oct-warn-soft", token("warning-surface")],
      ["--oct-danger", danger],
      ["--oct-danger-fg", danger],
      ["--oct-danger-soft", `color-mix(in oklab, ${danger} 20%, transparent)`],
      ...chartSeriesColors(scheme).map(
        (color, index) => [`--oct-series-${String(index + 1)}`, color] as const,
      ),
      ["--oct-font-body", "system-ui, -apple-system, BlinkMacSystemFont, sans-serif"],
      ["--oct-font-mono", "ui-monospace, SFMono-Regular, Menlo, Monaco, monospace"],
      ["--oct-text-xs", "0.75rem"],
      ["--oct-text-sm", "0.8125rem"],
      ["--oct-text-base", "0.875rem"],
      ["--oct-text-lg", "1.0625rem"],
      ["--oct-text-xl", "1.25rem"],
      ["--oct-text-2xl", "1.5rem"],
      ["--oct-text-3xl", "2rem"],
      ["--oct-leading-body", "1.55"],
      ["--oct-leading-tight", "1.2"],
      ["--oct-leading-heading", "1.25"],
      ["--oct-leading-snug", "1.4"],
      ["--oct-leading-code", "1.5"],
      ["--oct-weight-medium", "500"],
      ["--oct-weight-strong", "600"],
      ["--oct-tracking-tight", "-0.01em"],
      ["--oct-tracking-snug", "-0.005em"],
      ["--oct-tracking-wide", "0.04em"],
      ["--oct-space-1", "4px"],
      ["--oct-space-2", "8px"],
      ["--oct-space-3", "12px"],
      ["--oct-space-4", "16px"],
      ["--oct-space-6", "24px"],
      ["--oct-space-8", "32px"],
      ["--oct-radius-sm", "6px"],
      ["--oct-radius-md", "8px"],
      ["--oct-radius-pill", "999px"],
    ],
  };
}

/**
 * Emits the `<style>` elements that theme a workspace design frame: validated
 * `--oct-*` tokens, semantic visual-surface aliases, root background/gutter,
 * and the first-party frame kit. Every token is allowlisted and value-checked
 * so caller-supplied theme values can never escape a CSS declaration.
 */
export function renderWorkspaceThemeStyleTags(
  theme: DesignFrameThemeValues | undefined,
  options: {
    readonly transparentRoot: boolean;
    readonly inlineVisualGutter?: boolean;
  },
): string {
  const scheme = theme?.scheme === "dark" ? "dark" : "light";
  const fallback = defaultWorkspaceFrameTheme(scheme);
  const merged = new Map<string, string>(fallback.tokens);
  for (const [name, value] of theme?.tokens ?? []) {
    if (DESIGN_FRAME_THEME_TOKENS.includes(name) && designFrameTokenValueIsSafe(value)) {
      merged.set(name, value);
    }
  }
  const declarations = [
    ...[...merged.entries()].map(([name, value]) => `${name}: ${value};`),
    ...DESIGN_VISUAL_THEME_ALIASES.map(([name, value]) => `${name}: ${value};`),
  ].join(" ");
  const gutter =
    options.inlineVisualGutter === true ? " html { padding: 8px; box-sizing: border-box; }" : "";
  return [
    `<style>:root { color-scheme: ${scheme}; ${declarations} }`,
    `html { background: ${options.transparentRoot ? "transparent" : "var(--oct-bg)"}; }${gutter}</style>`,
    `<style>${DESIGN_FRAME_KIT}</style>`,
  ].join("");
}

/** The workspace's scheme and token values, as a themed frame is drawn with them. */
export interface DesignFrameThemeValues {
  readonly scheme: "light" | "dark";
  readonly tokens: ReadonlyArray<readonly [name: string, value: string]>;
}

/**
 * The generic families, common system faces, and Octant's bundled faces a
 * brand font may name. A brand font is a stack of these, so a design cannot
 * ask for a face the viewer must download from elsewhere: a bundled face is
 * drawn from the app's own files, and nothing else is loaded.
 */
const BRAND_FONT_FAMILIES: ReadonlySet<string> = new Set([
  ...CANVAS_BRAND_BUNDLED_FACES,
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "arial",
  "helvetica",
  "helvetica neue",
  "verdana",
  "tahoma",
  "trebuchet ms",
  "georgia",
  "times new roman",
  "palatino",
  "garamond",
  "courier new",
  "menlo",
  "monaco",
  "consolas",
  "inter",
]);

/** Whether a brand font stack may name this family: a system face, a bundled face, or a generic family. */
export function designBrandFontFamilyIsSafe(family: string): boolean {
  return BRAND_FONT_FAMILIES.has(family.trim().toLowerCase());
}

const NO_DECLARED_FAMILIES: ReadonlySet<string> = new Set();

/**
 * The families a list of declared faces names, as the brand rule compares
 * them: a design's `fonts`, or a look's. A brand may name one of these as well
 * as the safe list, because the faces travel with what declares them.
 */
export function designDeclaredFamilies(
  fonts: ReadonlyArray<{ readonly family: string }> | undefined,
): ReadonlySet<string> {
  if (fonts === undefined || fonts.length === 0) return NO_DECLARED_FAMILIES;
  return new Set(fonts.map((font) => font.family.trim().toLowerCase()));
}

/**
 * The families of a font stack, lower case and unquoted, or undefined when a
 * family's quotes do not match. A family whose name holds a digit or other
 * punctuation must be quoted to be valid CSS, so quotes are admitted, but only
 * around a whole family: a stray quote could swallow the rule after it.
 */
export function designFontStackFamilies(value: string): ReadonlyArray<string> | undefined {
  const families: string[] = [];
  for (const raw of value.split(",")) {
    const family = raw.trim();
    const quoted = /^(["'])([^"']+)\1$/.exec(family);
    if (quoted !== null) families.push((quoted[2] ?? "").trim().toLowerCase());
    else if (/["']/.test(family)) return undefined;
    else families.push(family.toLowerCase());
  }
  return families;
}

const BRAND_COLOR_FUNCTION = /^(?:rgb|rgba|hsl|hsla|oklch|oklab)\(\s*[0-9a-z.,%/\s+-]{1,96}\)$/i;
const BRAND_HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const BRAND_LENGTH = /^(?:0|(?:\d{1,3}(?:\.\d{1,3})?)(?:px|rem|em|%))$/;

/**
 * Why a brand token is refused, or undefined when it may be written into a
 * frame's stylesheet. The name's kind decides the value's shape: a colour is a
 * hex value or a colour function, a font is a comma list of the safe faces and
 * generic families, and a radius or spacing step is a bounded length. The
 * one exception is `color-scheme`, which names `light` or `dark`; a colour it
 * held before looks is still admitted and draws as it did, with no role. Every
 * value must also pass the frame token safety rule, so nothing a brand holds
 * can end a declaration, close a rule, or name something to load.
 */
export function designBrandTokenRefusal(
  name: string,
  value: string,
  declared: ReadonlySet<string> = NO_DECLARED_FAMILIES,
): string | undefined {
  if (!designFrameTokenValueIsSafe(value)) {
    return `token ${name} holds a value that could end its declaration or load something`;
  }
  const kind = name.slice(0, name.indexOf("-"));
  const trimmed = value.trim();
  if (name === "color-scheme" && canvasBrandScheme({ [name]: trimmed }) !== undefined) {
    return undefined;
  }
  switch (kind) {
    case "color":
      return BRAND_HEX_COLOR.test(trimmed) || BRAND_COLOR_FUNCTION.test(trimmed)
        ? undefined
        : name === "color-scheme"
          ? `token ${name} is not light or dark`
          : `token ${name} is not a hex colour or a colour function`;
    case "font": {
      const families = designFontStackFamilies(trimmed);
      if (families === undefined) return `token ${name} quotes a family unevenly`;
      return families.every((family) => BRAND_FONT_FAMILIES.has(family) || declared.has(family))
        ? undefined
        : `token ${name} names a font outside the safe list; use a system face, a bundled face (Fraunces, Plus Jakarta Sans, Geist, Geist Mono), a face it declares, or a generic family`;
    }
    case "radius":
    case "space":
      return BRAND_LENGTH.test(trimmed)
        ? undefined
        : `token ${name} is not a length in px, rem, em, or %`;
    default:
      return `token ${name} is not a colour, font, radius, or space token`;
  }
}

// A brand design is drawn without the workspace theme, so the same brand looks
// the same in every window, share, and export. These neutral light values fill
// every role the brand does not name; the kit itself still holds no colour.
const BRAND_BASE_TOKENS: ReadonlyArray<readonly [string, string]> = [
  ["--oct-bg", "#ffffff"],
  ["--oct-surface", "#f6f6f7"],
  ["--oct-surface-warm", "#f6f6f7"],
  ["--oct-fg-strong", "#111113"],
  ["--oct-fg", "#18181b"],
  ["--oct-fg-2", "#3f3f46"],
  ["--oct-fg-soft", "#52525b"],
  ["--oct-fg-faint", "#a1a1aa"],
  ["--oct-muted", "#52525b"],
  ["--oct-meta", "#71717a"],
  ["--oct-border", "#d4d4d8"],
  ["--oct-border-soft", "#e4e4e7"],
  ["--oct-selection", "rgb(37 99 235 / 0.25)"],
  ["--oct-focus-edge", "color-mix(in srgb, #18181b 62%, transparent)"],
  ["--oct-accent", "#2563eb"],
  ["--oct-accent-fg", "#2563eb"],
  ["--oct-accent-on", "#ffffff"],
  ["--oct-accent-soft", "color-mix(in srgb, var(--oct-accent) 12%, var(--oct-bg))"],
  ["--oct-success", "#15803d"],
  ["--oct-success-fg", "#15803d"],
  ["--oct-success-soft", "color-mix(in srgb, var(--oct-success) 12%, var(--oct-bg))"],
  ["--oct-warn", "#b45309"],
  ["--oct-warn-fg", "#b45309"],
  ["--oct-warn-soft", "color-mix(in srgb, var(--oct-warn) 12%, var(--oct-bg))"],
  ["--oct-danger", "#b91c1c"],
  ["--oct-danger-fg", "#b91c1c"],
  ["--oct-danger-soft", "color-mix(in srgb, var(--oct-danger) 12%, var(--oct-bg))"],
  ["--oct-series-1", "var(--oct-accent)"],
  ["--oct-series-2", "#0f766e"],
  ["--oct-series-3", "#86198f"],
  ["--oct-series-4", "#7c3aed"],
  ["--oct-series-5", "#be185d"],
  ["--oct-series-6", "#52525b"],
  ["--oct-font-body", "system-ui, sans-serif"],
  ["--oct-font-mono", "ui-monospace, monospace"],
  ["--oct-text-xs", "0.75rem"],
  ["--oct-text-sm", "0.8125rem"],
  ["--oct-text-base", "0.9375rem"],
  ["--oct-text-lg", "1.0625rem"],
  ["--oct-text-xl", "1.25rem"],
  ["--oct-text-2xl", "1.5rem"],
  ["--oct-text-3xl", "2rem"],
  ["--oct-leading-body", "1.55"],
  ["--oct-leading-tight", "1.2"],
  ["--oct-leading-heading", "1.25"],
  ["--oct-leading-snug", "1.4"],
  ["--oct-leading-code", "1.5"],
  ["--oct-weight-medium", "500"],
  ["--oct-weight-strong", "600"],
  ["--oct-tracking-tight", "-0.01em"],
  ["--oct-tracking-snug", "-0.005em"],
  ["--oct-tracking-wide", "0.04em"],
  ["--oct-space-1", "4px"],
  ["--oct-space-2", "8px"],
  ["--oct-space-3", "12px"],
  ["--oct-space-4", "16px"],
  ["--oct-space-6", "24px"],
  ["--oct-space-8", "32px"],
  ["--oct-radius-sm", "6px"],
  ["--oct-radius-md", "10px"],
  ["--oct-radius-pill", "999px"],
];

// A look that names the dark scheme starts from these neutral dark values
// instead. Like the light base, they never read the workspace theme.
const BRAND_DARK_BASE_COLORS: ReadonlyArray<readonly [string, string]> = [
  ["--oct-bg", "#131316"],
  ["--oct-surface", "#1c1c21"],
  ["--oct-surface-warm", "#1c1c21"],
  ["--oct-fg-strong", "#fafafa"],
  ["--oct-fg", "#f4f4f5"],
  ["--oct-fg-2", "#d4d4d8"],
  ["--oct-fg-soft", "#a1a1aa"],
  ["--oct-fg-faint", "#63636d"],
  ["--oct-muted", "#a1a1aa"],
  ["--oct-meta", "#8e8e98"],
  ["--oct-border", "#3a3a42"],
  ["--oct-border-soft", "#2a2a30"],
  ["--oct-selection", "rgb(96 165 250 / 0.3)"],
  ["--oct-focus-edge", "color-mix(in srgb, #f4f4f5 62%, transparent)"],
  ["--oct-accent", "#60a5fa"],
  ["--oct-accent-fg", "#60a5fa"],
  ["--oct-accent-on", "#0b1220"],
  ["--oct-accent-soft", "color-mix(in srgb, var(--oct-accent) 18%, var(--oct-bg))"],
  ["--oct-success", "#4ade80"],
  ["--oct-success-fg", "#4ade80"],
  ["--oct-success-soft", "color-mix(in srgb, var(--oct-success) 18%, var(--oct-bg))"],
  ["--oct-warn", "#fbbf24"],
  ["--oct-warn-fg", "#fbbf24"],
  ["--oct-warn-soft", "color-mix(in srgb, var(--oct-warn) 18%, var(--oct-bg))"],
  ["--oct-danger", "#f87171"],
  ["--oct-danger-fg", "#f87171"],
  ["--oct-danger-soft", "color-mix(in srgb, var(--oct-danger) 18%, var(--oct-bg))"],
  ["--oct-series-1", "var(--oct-accent)"],
  ["--oct-series-2", "#2dd4bf"],
  ["--oct-series-3", "#c026d3"],
  ["--oct-series-4", "#a78bfa"],
  ["--oct-series-5", "#f472b6"],
  ["--oct-series-6", "#a1a1aa"],
];

function brandBaseTokens(scheme: CanvasBrandScheme): ReadonlyArray<readonly [string, string]> {
  if (scheme === "light") return BRAND_BASE_TOKENS;
  const dark = new Map(BRAND_DARK_BASE_COLORS);
  return BRAND_BASE_TOKENS.map(([name, value]) => [name, dark.get(name) ?? value] as const);
}

/**
 * Which kit roles each brand token sets. A brand names what it means
 * (`color-primary`); the kit's classes read `--oct-*`, so a named token also
 * sets the roles the kit draws it in. Every token is also written as its own
 * `--brand-<name>` for a page that styles itself from the brand.
 */
const BRAND_ROLES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "color-background": ["--oct-bg"],
  "color-surface": ["--oct-surface", "--oct-surface-warm"],
  "color-text": ["--oct-fg", "--oct-fg-2", "--oct-fg-soft"],
  "color-muted": ["--oct-muted", "--oct-meta"],
  "color-border": ["--oct-border", "--oct-border-soft"],
  "color-primary": ["--oct-accent", "--oct-accent-fg", "--oct-series-1"],
  "color-on-primary": ["--oct-accent-on"],
  "color-secondary": ["--oct-series-2"],
  "color-success": ["--oct-success", "--oct-success-fg"],
  "color-warning": ["--oct-warn", "--oct-warn-fg"],
  "color-danger": ["--oct-danger", "--oct-danger-fg"],
  "font-body": ["--oct-font-body"],
  "font-mono": ["--oct-font-mono"],
  "radius-sm": ["--oct-radius-sm"],
  "radius-md": ["--oct-radius-md"],
  "radius-card": ["--oct-radius-md"],
  "radius-pill": ["--oct-radius-pill"],
};

/**
 * The roles a look adds: its heading face and its chart colours. They apply
 * only to a brand that names its scheme, after the roles above, so a chart
 * colour wins over the primary colour on the first series, and a brand drawn
 * before looks keeps drawing as it did.
 */
const LOOK_ROLES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "color-text": ["--oct-fg-strong"],
  "font-heading": ["--oct-font-heading"],
  "color-chart-1": ["--oct-series-1"],
  "color-chart-2": ["--oct-series-2"],
  "color-chart-3": ["--oct-series-3"],
  "color-chart-4": ["--oct-series-4"],
  "color-chart-5": ["--oct-series-5"],
  "color-chart-6": ["--oct-series-6"],
};

/**
 * The kit roles a brand sets, without its base: each admitted token on the
 * roles it names, then, for a look, the roles a look adds. A token the brand
 * rule refuses is left out, wherever the brand came from.
 */
export function designBrandRoles(
  brand: Readonly<Record<string, string>>,
  declared: ReadonlySet<string> = NO_DECLARED_FAMILIES,
): ReadonlyMap<string, string> {
  const look = canvasBrandScheme(brand) !== undefined;
  const admitted = Object.entries(brand).flatMap(([name, raw]) =>
    /^(?:color|font|radius|space)-[a-z0-9][a-z0-9-]{0,31}$/.test(name) &&
    designBrandTokenRefusal(name, raw, declared) === undefined
      ? [[name, raw.trim()] as const]
      : [],
  );
  const roles = new Map<string, string>();
  for (const [name, value] of admitted) {
    if (name === "color-scheme") continue;
    for (const role of BRAND_ROLES[name] ?? []) roles.set(role, value);
  }
  if (look) {
    for (const [name, value] of admitted) {
      for (const role of LOOK_ROLES[name] ?? []) roles.set(role, value);
    }
  }
  return roles;
}

/**
 * The declarations a brand design's frames start from, as the body of a
 * `:root` rule: the neutral base for the brand's scheme, then each brand token
 * as `--brand-<name>` and on the kit roles it names. A token the brand rule
 * refuses is left out, wherever the brand came from, so nothing unsafe is
 * written into a page.
 */
export function designBrandDeclarations(
  brand: Readonly<Record<string, string>>,
  declared: ReadonlySet<string> = NO_DECLARED_FAMILIES,
): string {
  const own: Array<readonly [string, string]> = [];
  for (const [name, raw] of Object.entries(brand)) {
    if (!/^(?:color|font|radius|space)-[a-z0-9][a-z0-9-]{0,31}$/.test(name)) continue;
    if (designBrandTokenRefusal(name, raw, declared) !== undefined) continue;
    own.push([`--brand-${name}`, raw.trim()]);
  }
  const roles = designBrandRoles(brand, declared);
  const base = brandBaseTokens(designBrandScheme(brand)).filter(([name]) => !roles.has(name));
  return [...base, ...roles, ...own].map(([name, value]) => `${name}: ${value};`).join(" ");
}

/**
 * Every kit role a brand design is drawn with: its scheme's base, then the
 * roles the brand sets. Typed blocks under a look read the same values, so a
 * chart and a slide in one Canvas agree on every colour and face.
 */
export function designBrandRoleValues(
  brand: Readonly<Record<string, string>>,
  declared: ReadonlySet<string> = NO_DECLARED_FAMILIES,
): ReadonlyMap<string, string> {
  return new Map([
    ...brandBaseTokens(designBrandScheme(brand)),
    ...designBrandRoles(brand, declared),
  ]);
}

/** The scheme a brand design is drawn in: the one its look names, else light, as before looks. */
export function designBrandScheme(brand: Readonly<Record<string, string>>): CanvasBrandScheme {
  return canvasBrandScheme(brand) ?? "light";
}

/**
 * The `<style>` elements a brand design's frames start from: the brand on its
 * scheme's base, the page's own ground, then the frame kit. Every surface that
 * draws a brand design (the app, the host's export page, a share) writes these
 * same elements, so a brand draws the same wherever it is shown.
 */
export function designBrandStyleTags(
  brand: Readonly<Record<string, string>>,
  declared: ReadonlySet<string> = NO_DECLARED_FAMILIES,
): string {
  return [
    `<style>:root { color-scheme: ${designBrandScheme(brand)}; ${designBrandDeclarations(brand, declared)} }`,
    "html { background: var(--oct-bg); }</style>",
    `<style>${DESIGN_FRAME_KIT}</style>`,
  ].join("");
}

/**
 * Whether a token's value may be written into a frame's stylesheet. The value
 * is a claim wherever it comes from: the app reads it from its own page, and
 * an export is handed it by a window. One that could end its declaration or
 * its rule, or name something to load, is left out rather than written.
 */
export function designFrameTokenValueIsSafe(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 512 &&
    !/[<>{};\\]/.test(value) &&
    !/url\s*\(|@import|expression\s*\(/i.test(value)
  );
}

// What stands right before an address the browser loads, in the positions the
// markup policy admits a design asset reference: a `url()`, a `src`, `srcset`,
// `poster`, or `background` value (or a later srcset candidate), and a quoted
// `image-set()` candidate. The same token in prose, `alt`, or any other
// attribute is the author's text and is left as written.
const DESIGN_ASSET_ADDRESS_LEAD = String.raw`(?:url\(\s*["']?\s*|(?:^|[\s"'/])(?:src|srcset|poster|background)\s*=\s*["']?\s*|(?:^|[\s"'/])srcset\s*=\s*(?:"[^"]*?,\s*|'[^']*?,\s*)|image-set\((?:[^()]|\([^()]*\))*?["']\s*)`;
const DESIGN_ASSET_REFERENCE = new RegExp(
  `(?<=${DESIGN_ASSET_ADDRESS_LEAD})octant-asset:([A-Za-z0-9][A-Za-z0-9._-]{0,63})`,
  "gi",
);

/**
 * A design's markup with each `octant-asset:<id>` reference in an image
 * position replaced by the address `address` gives that id, for a page that
 * draws a design without a host to ask, such as a shared copy.
 */
export function withDesignAssetAddresses(
  markup: string,
  address: (assetId: string) => string,
): string {
  if (!/octant-asset:/i.test(markup)) return markup;
  // Only the scheme as the markup policy admits it, in lowercase, is a reference.
  return markup.replace(DESIGN_ASSET_REFERENCE, (reference: string, id: string) =>
    reference.startsWith("octant-asset:") ? address(id) : reference,
  );
}

/** Half-open [start, end) offsets of the comments a browser ignores in some markup. */
type CommentRanges = ReadonlyArray<readonly [number, number]>;

/** The end of a quoted string opened at `start`, past its closing quote. */
function quotedEnd(text: string, start: number, stopAtNewline: boolean): number {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (char === quote) return index + 1;
    else if (stopAtNewline && char === "\n") return index;
  }
  return text.length;
}

/** Comments in CSS from `start` to `end`: block comments outside strings. */
function cssComments(text: string, start: number, end: number, into: Array<[number, number]>) {
  let index = start;
  while (index < end) {
    const char = text[index];
    if (char === '"' || char === "'") {
      index = Math.min(quotedEnd(text, index, true), end);
    } else if (char === "/" && text[index + 1] === "*") {
      const close = text.indexOf("*/", index + 2);
      const stop = close === -1 || close + 2 > end ? end : close + 2;
      into.push([index, stop]);
      index = stop;
    } else {
      index += 1;
    }
  }
}

/** Comments in a script from `start` to `end`: block and line comments outside strings. */
/** ECMAScript line terminators, which end a `//` comment. */
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/g;
/** A `/` after one of these (or at the start) opens a regular expression literal. */
const REGEX_PRECEDES = new Set([
  "",
  "(",
  ",",
  "=",
  ":",
  "[",
  "!",
  "&",
  "|",
  "?",
  "{",
  "}",
  ";",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "~",
  "^",
]);

/** The end of a regular expression literal opened at `start`, past its closing `/`. */
function regexEnd(text: string, start: number, end: number): number {
  let inClass = false;
  for (let index = start + 1; index < end; index += 1) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (char === "\n" || char === "\r") return index;
    else if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) return index + 1;
  }
  return end;
}

/**
 * Comments in a script from `start` to `end`: block and line comments outside
 * strings and regular expression literals. A `/` opens a regular expression
 * where an expression may begin, read from the last code character before
 * it; that reading misses only rare forms such as a regex after a keyword.
 */
function scriptComments(text: string, start: number, end: number, into: Array<[number, number]>) {
  let index = start;
  let previous = "";
  while (index < end) {
    const char = text[index] ?? "";
    if (char === '"' || char === "'" || char === "`") {
      index = Math.min(quotedEnd(text, index, char !== "`"), end);
      previous = char;
    } else if (char === "/" && text[index + 1] === "*") {
      const close = text.indexOf("*/", index + 2);
      const stop = close === -1 || close + 2 > end ? end : close + 2;
      into.push([index, stop]);
      index = stop;
    } else if (char === "/" && text[index + 1] === "/") {
      LINE_TERMINATOR.lastIndex = index + 2;
      const close = LINE_TERMINATOR.exec(text)?.index ?? -1;
      const stop = close === -1 || close > end ? end : close;
      into.push([index, stop]);
      index = stop;
    } else if (char === "/" && REGEX_PRECEDES.has(previous)) {
      index = regexEnd(text, index, end);
      previous = "/";
    } else {
      if (!/\s/.test(char)) previous = char;
      index += 1;
    }
  }
}

// Character references a browser decodes in an attribute before compiling a
// handler: numeric ones with or without their semicolon, and the named ones a
// handler's quotes, ampersands, brackets and line breaks are written with.
const CHARACTER_REFERENCE =
  /&(?:#(\d{1,7});?|#[xX]([0-9a-fA-F]{1,6});?|(quot|apos|amp|lt|gt|NewLine|Tab|sol|bsol|ast|lpar|rpar);)/y;
const NAMED_CHARACTERS: Readonly<Record<string, string>> = {
  quot: '"',
  apos: "'",
  amp: "&",
  lt: "<",
  gt: ">",
  NewLine: "\n",
  Tab: "\t",
  sol: "/",
  bsol: "\\",
  ast: "*",
  lpar: "(",
  rpar: ")",
};

/**
 * Comments in an inline event handler's value from `start` to `end`. A
 * browser decodes the value's character references before compiling it, so
 * `&quot;` opens a string there; the comments are read in the decoded script
 * and mapped back to the markup.
 */
function handlerComments(text: string, start: number, end: number, into: Array<[number, number]>) {
  let decoded = "";
  const offsets: number[] = [];
  let index = start;
  while (index < end) {
    CHARACTER_REFERENCE.lastIndex = index;
    const reference = text[index] === "&" ? CHARACTER_REFERENCE.exec(text) : null;
    if (reference !== null && reference.index + reference[0].length <= end) {
      const code =
        reference[1] !== undefined
          ? Number(reference[1])
          : reference[2] !== undefined
            ? Number.parseInt(reference[2], 16)
            : undefined;
      decoded +=
        code === undefined
          ? (NAMED_CHARACTERS[reference[3] ?? ""] ?? "")
          : code <= 0x10ffff
            ? String.fromCodePoint(code)
            : "\ufffd";
      while (offsets.length < decoded.length) offsets.push(index);
      index += reference[0].length;
    } else {
      decoded += text[index] ?? "";
      offsets.push(index);
      index += 1;
    }
  }
  offsets.push(end);
  const local: Array<[number, number]> = [];
  scriptComments(decoded, 0, decoded.length, local);
  for (const [from, to] of local) into.push([offsets[from] ?? end, offsets[to] ?? end]);
}

// The element name ends at a tag delimiter: `<script-preview>` is a custom
// element whose children are HTML, not a script.
const RAW_TEXT_OPEN =
  /<(style|script|textarea|title|xmp|iframe|noembed|noframes|plaintext)(?=[\t\n\f\r />])[^>]*>/iy;
const TAG_NAME = /<[A-Za-z][^\s/>]*/y;
const ATTRIBUTE = /[\s/]*([^\s=/>][^\s=>]*)(?:\s*=\s*("[^"]*"?|'[^']*'?|[^\s>]*))?/y;
/** Attributes whose value a browser loads as an image. */
const IMAGE_ATTRIBUTES = new Set(["src", "srcset", "poster", "background"]);

/**
 * Where a browser would never draw an image reference in a design's frame
 * markup or stylesheet: comments (HTML comments in markup; CSS comments in a
 * stylesheet, a `<style>` element and a `style` attribute, quoted or not;
 * script comments in a `<script>` element or an inline event handler), and in
 * markup also text content and the values of attributes that load no image,
 * such as `alt`. A `/*` in
 * a frame's text, or a `<!--` inside CSS, opens nothing. It is a reading for
 * finding image references, not a parser: a regular expression literal in a
 * script is read as code, which can only hide a reference, never invent one.
 */
export function designMarkupInertRanges(markup: string, language: "html" | "css"): CommentRanges {
  const ranges: Array<[number, number]> = [];
  if (language === "css") {
    cssComments(markup, 0, markup.length, ranges);
    return ranges;
  }
  let index = 0;
  let textStart = 0;
  const endText = (at: number) => {
    if (at > textStart) ranges.push([textStart, at]);
  };
  while (index < markup.length) {
    if (markup.startsWith("<!--", index)) {
      endText(index);
      const close = markup.indexOf("-->", index + 4);
      const stop = close === -1 ? markup.length : close + 3;
      ranges.push([index, stop]);
      index = textStart = stop;
      continue;
    }
    TAG_NAME.lastIndex = index;
    const name = markup[index + 1] === "/" ? null : TAG_NAME.exec(markup);
    if (name === null) {
      if (markup[index] === "<" && markup[index + 1] === "/") {
        endText(index);
        const close = markup.indexOf(">", index);
        index = textStart = close === -1 ? markup.length : close + 1;
      } else {
        index += 1;
      }
      continue;
    }
    endText(index);
    // The tag's attributes: an image attribute's value is live, a style
    // value is CSS, and every other value is the author's text.
    let cursor = index + name[0].length;
    while (cursor < markup.length && markup[cursor] !== ">") {
      ATTRIBUTE.lastIndex = cursor;
      const attribute = ATTRIBUTE.exec(markup);
      if (attribute === null || attribute[0].length === 0) {
        cursor += 1;
        continue;
      }
      const attributeName = (attribute[1] ?? "").toLowerCase();
      const value = attribute[2];
      if (value !== undefined) {
        const valueStart = cursor + attribute[0].length - value.length;
        const quoted = value.startsWith('"') || value.startsWith("'") ? 1 : 0;
        const closed = quoted === 1 && value.length > 1 && value.endsWith(value[0] ?? "") ? 1 : 0;
        const inner: [number, number] = [valueStart + quoted, valueStart + value.length - closed];
        if (attributeName === "style") cssComments(markup, inner[0], inner[1], ranges);
        // An inline event handler is script a running design runs, once the
        // browser has decoded its character references.
        else if (attributeName.startsWith("on"))
          handlerComments(markup, inner[0], inner[1], ranges);
        else if (!IMAGE_ATTRIBUTES.has(attributeName)) ranges.push(inner);
      }
      cursor += attribute[0].length;
    }
    const tagEnd = Math.min(cursor + 1, markup.length);
    RAW_TEXT_OPEN.lastIndex = index;
    const raw = RAW_TEXT_OPEN.exec(markup);
    // A self-closing `<title/>` is an SVG element with no body. HTML ignores
    // the marker on `style`, `script` and its other raw-text elements, and a
    // `/` ending an unquoted value is part of the value.
    const svgTitle = raw !== null && raw[1]?.toLowerCase() === "title" && /\s*\/>$/.test(raw[0]);
    if (raw !== null && !svgTitle) {
      const element = (raw[1] ?? "").toLowerCase();
      const closing = new RegExp(`</${element}\\s*>`, "ig");
      closing.lastIndex = tagEnd;
      const close = closing.exec(markup);
      const bodyEnd = close === null ? markup.length : close.index;
      if (element === "style") cssComments(markup, tagEnd, bodyEnd, ranges);
      else if (element === "script") scriptComments(markup, tagEnd, bodyEnd, ranges);
      // The other elements' contents are text a browser shows or ignores,
      // never markup: an `<img>` inside a `<textarea>` draws nothing.
      else ranges.push([tagEnd, bodyEnd]);
      index = textStart = bodyEnd;
      continue;
    }
    index = textStart = tagEnd;
  }
  endText(markup.length);
  return ranges;
}

/**
 * {@link withDesignAssetAddresses} for the references a browser would draw:
 * a reference in a comment, in text, or in an attribute that loads no image
 * is left as written, which loads nothing, and `address` is never asked for
 * it.
 */
export function withDrawnDesignAssetAddresses(
  markup: string,
  language: "html" | "css",
  address: (assetId: string) => string,
): string {
  if (!/octant-asset:/i.test(markup)) return markup;
  const inert = designMarkupInertRanges(markup, language);
  return markup.replace(DESIGN_ASSET_REFERENCE, (reference: string, id: string, offset: number) =>
    !reference.startsWith("octant-asset:") ||
    inert.some(([start, end]) => offset >= start && offset < end)
      ? reference
      : address(id),
  );
}
