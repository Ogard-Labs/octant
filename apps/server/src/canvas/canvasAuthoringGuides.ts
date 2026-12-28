import {
  CANVAS_BRAND_BUNDLED_FACES,
  CANVAS_MAX_DESIGN_BRAND_TOKENS,
} from "@octant/contracts/canvas";
import {
  CANVAS_DECK_MIN_BODY_TEXT_PX,
  CANVAS_DECK_SAFE_MARGIN,
  CANVAS_DECK_SLIDE_WORD_BUDGET,
} from "@octant/domain/canvas-deck-kit";
import { CANVAS_LOOKS } from "@octant/domain/canvas-looks";
import { CANVAS_LOOK_TOKENS } from "@octant/domain/canvas-library-policy";

// What the Canvas tool's `describe` returns for guide "look", "template",
// "document", and "deck": how an agent makes a look or a template for the
// person to keep, how it finishes a document, and how it makes a deck that
// looks designed on every slide.
// These answers are read only when asked for, so they stay out of the tool's
// always-visible definition and its size budget.

/** The kinds of template the generator asks for, and how each is made. */
export const CANVAS_TEMPLATE_KINDS = ["deck", "document", "dashboard", "sheet"] as const;
export type CanvasTemplateKind = (typeof CANVAS_TEMPLATE_KINDS)[number];

/**
 * Only the person keeps a look or a template, in their own window. The tool
 * refuses every save an agent tries, with this sentence, so the agent hands
 * the step to the person rather than claiming it is done.
 */
export const CANVAS_SAVE_REFUSAL =
  "Only the person saves a look or a template, in their own window. When the artifact is right, ask them to open its Look panel and choose Save this look, or to choose Save as template… in its More menu.";

const TOKEN_ROLES: Readonly<Record<string, string>> = {
  "color-scheme": "light or dark: the scheme the look is made for",
  "color-background": "the page ground",
  "color-surface": "cards, table heads, and code on the ground",
  "color-text": "body text",
  "color-muted": "captions, labels, and secondary text",
  "color-border": "rules and outlines",
  "color-primary": "the accent: links, the first series, a slide's emphasis",
  "color-on-primary": "text on the accent",
  "color-secondary": "a second accent",
  "color-success": "a good status, as text and tone",
  "color-warning": "a caution status, as text and tone",
  "color-danger": "a bad status, as text and tone",
  "color-chart-1": "chart series one; six in all, in the order a chart uses them",
  "font-heading": "headings and slide titles",
  "font-body": "running text",
  "font-mono": "optional: code and figures",
  "radius-sm": "optional: small corners, such as a tag",
  "radius-md": "optional: card and frame corners",
};

// How an agent offers several looks or templates at once: a choice block
// whose options each stand for one, which the person keeps from their answer.
const CHOICE_OFFER =
  'a choice block with one question whose options each name one, and candidates (artifact schema version 36) that pair each option with its artifact: { questionId, optionId, canvasId, keep: "look" or "template" }, each an artifact this thread made. When the person chooses an option, the form offers to keep that one, and they keep it from there.';

const LOOK_STEPS = [
  "1. Read the person's description for what the look is for and how it should feel. Start from the preset closest to it (presets below) rather than from nothing, and change what the description asks for.",
  `2. Write the whole brand: every token in tokens, as hex colours. A look holds at most ${String(CANVAS_MAX_DESIGN_BRAND_TOKENS)} tokens. Name faces from faces only, each stack ending in a generic family.`,
  '3. Create a specimen artifact wearing it: create with look: { name, brand }, and blocks that show every role: a heading ladder (levels 1 to 3) and paragraphs, a metric row, a chart with six series, a table, callouts in the success, warning, and danger tones, a code excerpt, and a slide (a design with "size": "slide" and "theme": "brand"). Describe those block kinds for their shapes.',
  "4. Check it with preview, and fix what you see as well as what the host refuses: text that is hard to read, series that look alike, an accent that shouts. To change the look, revise with canvasId, expectedSequence, and look (blocks optional); the blocks and the look land as one version.",
  "5. A look names one scheme. When the person wants both, make the other as its own look on its own specimen artifact.",
  "6. When it is right, say what you made and why, and ask the person to save it: they open the artifact's Look panel and choose Save this look. Only they can.",
  `7. When you made more than one, let the person choose: ${CHOICE_OFFER}`,
].join("\n");

const LOOK_CHECKS =
  "The host checks a look before it dresses an artifact, and again when the person saves it: every token above is present and every colour is hex; text, muted text, and the status tones reach 4.5:1 on the background and the surface; the accent reaches 4.5:1 on the background and its own text 4.5:1 on it; each chart colour reaches 3:1 on both grounds; and the status tones and the chart colours are each distinct. A look that fails is refused with each finding named.";

/** The guide `describe` returns for guide "look". */
export function canvasLookAuthoringGuide() {
  return {
    lookGuide: `A look is a brand a whole artifact wears: every typed block draws in it, and a design with "theme": "brand" takes it as its brand. It follows the artifact into Present, a share, and every export.\n${LOOK_STEPS}`,
    tokens: [...CANVAS_LOOK_TOKENS, "font-mono", "radius-sm", "radius-md"].map((token) => ({
      token,
      role: TOKEN_ROLES[token] ?? TOKEN_ROLES["color-chart-1"],
    })),
    checks: LOOK_CHECKS,
    faces: {
      bundled: CANVAS_BRAND_BUNDLED_FACES,
      also: "system faces such as Georgia, Helvetica, and Menlo, and the generic families serif, sans-serif, monospace, system-ui, ui-serif, ui-sans-serif, and ui-monospace",
      declared:
        'A look may also declare faces as a design does, in fonts beside name and brand: { family, source: { kind: "google-font", weights } } for a Google font this host has downloaded (describe design lists the catalog), or { family, source: { kind: "project-file", path } } for a .woff2 file in a Work or Code Project. Its stacks may then name that family; quote a family whose name holds a digit, as in "\'Source Serif 4\', Georgia, serif". A face the host cannot draw falls back to the next in the stack, and a public link always does.',
    },
    presets: CANVAS_LOOKS.map((look) => ({
      look: look.id,
      name: look.name,
      character: look.character,
      madeFor: look.madeFor,
      light: look.schemes.light,
      dark: look.schemes.dark,
    })),
  };
}

const TEMPLATE_KEEPS =
  "A template is an artifact the person keeps as a starting point: its blocks, slide designs, and look. It leaves out what resolves only in this Project or thread (pictures from files, captures, generated or kept images and videos, cited sources, Project faces) and marks where each was, so use none of them: write placeholder text that says what goes there, and draw pictures as shapes or leave a captioned callout.";

const TEMPLATE_KIND_GUIDES: Readonly<Record<CanvasTemplateKind, string>> = {
  deck: 'A deck: a deck block whose slides are a title, a section divider, a statement, a split slide, a chart slide, a big-number metric slide, and a closing slide. Make the title, section, statement, and closing slides frames of one design ("size": "slide", "theme": "brand") in the slide kit, and the chart and metric slides typed slides with a takeaway title; describe with guide "deck". Give each slide a speaker note that says what it is for.',
  document:
    "A document: a title heading, a short summary, then sections on the article heading ladder (levels 2 and 3), each with a sentence saying what belongs there. Use callouts for decisions and risks, a table where the work compares things, and a sources section left as a placeholder.",
  dashboard:
    "A dashboard: a metric row with the four or five numbers that matter, then charts in columns (a trend, a breakdown, a comparison), a table of the detail, and a callout for what changed. Name each figure's unit and period, and use sample values that look real but are clearly marked as samples.",
  sheet:
    "A sheet: a spreadsheet block with a header row, labelled input cells, formulas that compute from them, and a totals row, then a chart that reads its ranges. Say in a callout above it which cells the person fills in.",
};

/** The guide `describe` returns for guide "template". */
export function canvasTemplateAuthoringGuide() {
  return {
    templateGuide: `${TEMPLATE_KEEPS}\nCreate the template as an artifact with a look (a preset, or your own { name, brand }; describe with guide "look"), check it with preview at the width it will be read, and fix what you see. When it is right, ask the person to save it: they choose Save as template… in the artifact's More menu. Only they can. When you made more than one, let the person choose: ${CHOICE_OFFER}`,
    kinds: CANVAS_TEMPLATE_KINDS.map((kind) => ({ kind, make: TEMPLATE_KIND_GUIDES[kind] })),
  };
}

const DOCUMENT_SETUP_SHAPE = {
  subtitle: "optional: one line under the title",
  byline: "optional: who wrote it, as it should read",
  date: "optional: YYYY-MM-DD, written in the reader's long form",
  status:
    'optional: { label, tone } with tone neutral, info, success, warning, or danger ("Draft", "Approved")',
  contents:
    "optional: true to begin with a contents list of the headings, once there are two or more",
  page: 'optional: { size: "a4" | "letter", margins?: "narrow" | "normal" | "wide", cover?: true, header?, footer?, pageNumbers?: true } for paper and PDF',
};

const DOCUMENT_CRAFT = [
  "1. Give the document its header with document on create or revise (revise with document alone keeps the blocks; an empty document takes the setup away). The artifact title is the document's title.",
  '2. Number a figure or table by giving its block a figure: { caption, numbering?: "figure" | "table" } (tables default to table). Images, charts, tables, display math, and the diagram kinds take one. The host numbers them in reading order and renumbers as blocks move.',
  '3. Refer to a block from text with a link to its fragment, as in "see [the chart](#block-revenue-chart)". A numbered block reads as its number ("Figure 2") on screen and in every export; another keeps your words. A link to a block the document does not hold is refused.',
  '4. Footnotes are GitHub footnotes inside a rich-text or callout block: "[^cost]" where it is cited and "[^cost]: The note." on its own line in the same block. The host numbers them across the document and sets them at its end, and as footnotes in Word.',
  "5. Keep one heading ladder without skipped levels, paragraphs under 150 words, tables that fit the page, and a description on every image. preview warns about each.",
  "6. For paper, set page: a cover puts the header alone on the first page; header and footer are short running text; pageNumbers prints page / pages. Figures, tables, callouts, and metric rows stay whole on a page, and a heading stays with what follows it.",
  '7. Name another artifact or a thread inline with a link to it: "[Q3 plan](octant:canvas/<canvasId>)" or "[Pricing review](octant:thread/<threadId>)", with an id you were given. In a Work or Code artifact, name a file of its Project the same way, by its path relative to the Project\'s folder with each segment percent-encoded: "[Q3 report.xlsx](octant:file/finance/Q3%20report.xlsx)". A reader who may open it sees a reference; anyone else, and every share and export, reads the name. Any other octant: link is refused.',
].join("\n");

/** The guide `describe` returns for guide "document". */
export function canvasDocumentAuthoringGuide() {
  return {
    documentGuide: `A finished document reads as one: a header, numbered figures it refers to, footnotes, and a page setup when it will be printed.\n${DOCUMENT_CRAFT}`,
    document: DOCUMENT_SETUP_SHAPE,
    example: {
      document: {
        subtitle: "What changed in the third quarter and what we do next",
        byline: "Finance team",
        date: "2026-10-04",
        status: { label: "Draft", tone: "info" },
        contents: true,
        page: { size: "a4", cover: true, footer: "Internal", pageNumbers: true },
      },
      blocks: [
        {
          kind: "rich-text",
          text: "Revenue grew in every region ([the regional chart](#block-regions)).[^fx]\n\n[^fx]: At constant exchange rates.",
        },
        {
          kind: "chart",
          blockId: "regions",
          figure: { caption: "Revenue by region, third quarter" },
        },
      ],
    },
  };
}

const DECK_CRAFT = [
  "1. Write the story before any slide: where things stand, what is wrong or new, what you found, and what to do. Each slide carries one step of it.",
  '2. Title every slide with its takeaway as a sentence ("Signups doubled after the redesign"), never a topic ("Signups"). Someone who reads only the titles should get the argument.',
  `3. One idea per slide, and at most ${String(CANVAS_DECK_SLIDE_WORD_BUDGET)} words on it. Detail, sources, and what to say go in the slide's notes, which only the presenter sees.`,
  "4. Choose the layout from the content, not for variety: title to open, section to divide, statement for one sentence, big-number for one figure, split for a picture or chart beside its point, headline for a chart, table, or diagram under its title, full-bleed for a photograph, quote for a quotation, and agenda for the contents.",
  "5. A data slide says what its number means: a takeaway that states the finding, and on a chart, emphasis on the one reading it is about. One chart per slide.",
  "6. Use builds only to pace a reveal the presenter talks through: an architecture tier by tier, a chart's series one at a time, a list point by point. Most slides need none. Keep to one or two entrances in a deck.",
  "7. Keep the frame steady: the same header and footer in the same place on every slide, and the same look throughout.",
  "8. Check it with preview and fix what it names before you say it is done.",
].join("\n");

const DECK_SLIDES =
  'A deck is a deck block whose slides name blocks the same artifact holds. A typed slide names a chart, table, metric, progress, status, mockup screen (with variantId), diagram, sequence, state, er, swimlane, mindmap, image, math, map, plan, or rich-text block, and may give it a title (a sentence, up to 120 characters), a takeaway (up to 240), and a layout of headline, split, full-bleed, or big-number (big-number only for a metric). The host lays it out at 1920x1080 in the artifact\'s look with the deck\'s header and footer and the slide\'s position, so prefer typed slides for data. A design slide names one frame of a static design with "size": "slide" and "theme": "brand", written with the slide kit below; use it for a title, section, statement, quote, or a composed slide, and give it its own header and footer. A slide may also name a frame of a design with "runsScript": true, an interactive slide for a 3D scene, a simulation, or a scripted animation: it shows a still the host takes of it until the presenter chooses Run in Present, runs only while it is shown, and takes no builds, so keep what moves small. A block is placed once in the whole artifact, so a slide\'s block is never also a dashboard cell, tab child, or flow screen.';

const DECK_BUILDS =
  "builds: [{ anchor, entrance? }] reveals the slide step by step, one build per step, up to 12, each anchor once. An anchor is a diagram's nodeId, edgeId, or groupId (a group brings what it holds), a sequence's participant or message, a state, transition, entity, relationship, swimlane step or connection, a mindmap topic (its branch comes with it), a line, area, scatter, bar, or grouped-bar chart's seriesId, a table row's id, or a design frame's element marked data-octant-id. A line between two revealed elements arrives with the later one. entrance is appear (the default), fade, rise, scale, or wipe. A share, a picture, and a PDF draw each slide as its last step shows it, and Reduce motion draws every build at once.";

const DECK_FRAME =
  "On the deck block: transition none (the default), fade, or push between slides; header and footer, each up to 80 characters, drawn on every typed slide. On each slide: notes for the presenter, never carried by a share, a public link, or an export.";

const DECK_KIT = {
  slide:
    "section.oct-slide is a 1920x1080 page on a 12-column grid inside 96px side and 72px top and bottom margins, with rows for the header, the body, and the footer. Add one layout: oct-slide--title, --section, --statement, --agenda, --split, --headline, --full-bleed, --big-number, or --quote. Lay out in fixed pixels, never vh or vw.",
  parts:
    "oct-slide__header and oct-slide__footer (repeat on every slide; put span.oct-slide__count in the footer and the host writes the slide's position into it), oct-slide__body, oct-slide__eyebrow, oct-slide__display (120px), oct-slide__title (72px), oct-slide__subtitle (44px), oct-slide__takeaway, oct-slide__text and oct-slide__list (36px), oct-slide__caption (26px), oct-slide__figure, oct-slide__text-column (split), oct-slide__scrim (full-bleed text over a picture), oct-slide__number (big-number), and oct-slide__columns with oct-slide__column for a comparison.",
  tokens:
    "--oct-slide-display, --oct-slide-title, --oct-slide-subtitle, --oct-slide-body, --oct-slide-caption, and --oct-slide-number size the type; colours and faces come from the look's --oct-* tokens, so never write your own.",
  examples: [
    '<section class="oct-slide oct-slide--title"><header class="oct-slide__header"><span>Platform review</span><span>Q4</span></header><div class="oct-slide__body"><p class="oct-slide__eyebrow">Quarterly review</p><h1 class="oct-slide__display">Three tiers carry every request</h1><p class="oct-slide__subtitle">What changed this quarter, and what we do next</p></div><footer class="oct-slide__footer"><span>Octant</span><span class="oct-slide__count"></span></footer></section>',
    '<section class="oct-slide oct-slide--split"><header class="oct-slide__header"><span>Platform review</span></header><div class="oct-slide__body"><div class="oct-slide__text-column"><h2 class="oct-slide__title">Latency halved after the cache</h2><ul class="oct-slide__list"><li data-octant-id="p1">Reads hit the cache first</li><li data-octant-id="p2">Writes still go to the database</li></ul></div><figure class="oct-slide__figure"><svg viewBox="0 0 800 600" role="img" aria-label="Latency before and after"></svg></figure></div><footer class="oct-slide__footer"><span>Octant</span><span class="oct-slide__count"></span></footer></section>',
    '<section class="oct-slide oct-slide--big-number"><div class="oct-slide__body"><p class="oct-slide__number">2×</p><p class="oct-slide__takeaway">Signups doubled in the six weeks after the redesign.</p></div></section>',
  ],
};

const DECK_EXAMPLE = {
  blockId: "review",
  kind: "deck",
  title: "Platform review",
  transition: "fade",
  header: "Platform review",
  footer: "Octant",
  slides: [
    { slideId: "open", blockId: "slides", frameId: "title", notes: "Why we are here." },
    {
      slideId: "system",
      blockId: "architecture",
      title: "Three tiers carry every request",
      takeaway: "Only the data tier holds state.",
      layout: "headline",
      builds: [
        { anchor: "clients" },
        { anchor: "services", entrance: "fade" },
        { anchor: "data", entrance: "fade" },
      ],
      notes: "Walk it left to right.",
    },
    {
      slideId: "growth",
      blockId: "arr",
      title: "Revenue doubled this year",
      takeaway: "Twelve million in annual revenue.",
      layout: "big-number",
    },
  ],
};

const DECK_CHECKS = `preview names what a slide gets wrong: text under ${String(CANVAS_DECK_MIN_BODY_TEXT_PX)}px (a header, footer, or caption may go to 24px), more than ${String(CANVAS_DECK_SLIDE_WORD_BUDGET)} words, text outside the safe margins (${String(CANVAS_DECK_SAFE_MARGIN.x)}px at the sides, ${String(CANVAS_DECK_SAFE_MARGIN.y)}px at the top and bottom), a header or footer that moves or changes between slides, text over a picture with no scrim behind it, and a diagram with more nodes or crossing lines than a slide can carry. Fix each one; a warning never blocks a revision.`;

/** The guide `describe` returns for guide "deck". */
export function canvasDeckAuthoringGuide() {
  return {
    deckGuide: `A deck is a presentation that looks designed on every slide: one idea a slide, a takeaway for a title, a layout chosen for its content, and the artifact's look throughout. Present walks it with its builds and transitions, shows the presenter the notes and the next slide, and it exports to PowerPoint and PDF and draws on a public link.\n${DECK_CRAFT}`,
    slides: DECK_SLIDES,
    builds: DECK_BUILDS,
    deck: DECK_FRAME,
    kit: DECK_KIT,
    example: DECK_EXAMPLE,
    checks: DECK_CHECKS,
  };
}
