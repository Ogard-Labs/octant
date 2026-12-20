import {
  CANVAS_BRAND_BUNDLED_FACES,
  CANVAS_MAX_DESIGN_BRAND_TOKENS,
} from "@octant/contracts/canvas";
import { CANVAS_LOOKS } from "@octant/domain/canvas-looks";
import { CANVAS_LOOK_TOKENS } from "@octant/domain/canvas-library-policy";

// What the Canvas tool's `describe` returns for guide "look" and guide
// "template": how an agent makes a look or a template for the person to keep.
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
  "Only the person saves a look or a template, in their own window. When the Canvas is right, ask them to open its Look panel and choose Save this look, or to choose Save as template… in its More menu.";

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
  'a choice block with one question whose options each name one, and candidates (Canvas schema version 36) that pair each option with its Canvas: { questionId, optionId, canvasId, keep: "look" or "template" }, each a Canvas this thread made. When the person chooses an option, the form offers to keep that one, and they keep it from there.';

const LOOK_STEPS = [
  "1. Read the person's description for what the look is for and how it should feel. Start from the preset closest to it (presets below) rather than from nothing, and change what the description asks for.",
  `2. Write the whole brand: every token in tokens, as hex colours. A look holds at most ${String(CANVAS_MAX_DESIGN_BRAND_TOKENS)} tokens. Name faces from faces only, each stack ending in a generic family.`,
  '3. Create a specimen Canvas wearing it: create with look: { name, brand }, and blocks that show every role: a heading ladder (levels 1 to 3) and paragraphs, a metric row, a chart with six series, a table, callouts in the success, warning, and danger tones, a code excerpt, and a slide (a design with "size": "slide" and "theme": "brand"). Describe those block kinds for their shapes.',
  "4. Check it with preview, and fix what you see as well as what the host refuses: text that is hard to read, series that look alike, an accent that shouts. To change the look, revise with canvasId, expectedSequence, and look (blocks optional); the blocks and the look land as one version.",
  "5. A look names one scheme. When the person wants both, make the other as its own look on its own specimen Canvas.",
  "6. When it is right, say what you made and why, and ask the person to save it: they open the Canvas's Look panel and choose Save this look. Only they can.",
  `7. When you made more than one, let the person choose: ${CHOICE_OFFER}`,
].join("\n");

const LOOK_CHECKS =
  "The host checks a look before it dresses a Canvas, and again when the person saves it: every token above is present and every colour is hex; text, muted text, and the status tones reach 4.5:1 on the background and the surface; the accent reaches 4.5:1 on the background and its own text 4.5:1 on it; each chart colour reaches 3:1 on both grounds; and the status tones and the chart colours are each distinct. A look that fails is refused with each finding named.";

/** The guide `describe` returns for guide "look". */
export function canvasLookAuthoringGuide() {
  return {
    lookGuide: `A look is a brand a whole Canvas wears: every typed block draws in it, and a design with "theme": "brand" takes it as its brand. It follows the Canvas into Present, a share, and every export.\n${LOOK_STEPS}`,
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
  "A template is a Canvas the person keeps as a starting point: its blocks, slide designs, and look. It leaves out what resolves only in this Project or thread (pictures from files, captures, generated or kept images and videos, cited sources, Project faces) and marks where each was, so use none of them: write placeholder text that says what goes there, and draw pictures as shapes or leave a captioned callout.";

const TEMPLATE_KIND_GUIDES: Readonly<Record<CanvasTemplateKind, string>> = {
  deck: 'A deck: a deck block and one design per slide ("size": "slide", "theme": "brand"), with a title slide, a section divider, a content slide with a short list, a two-column slide, a chart or metric slide, and a closing slide. Keep text in the kit classes so the look carries it, and give each slide a speaker note that says what it is for.',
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
    templateGuide: `${TEMPLATE_KEEPS}\nCreate the template as a Canvas with a look (a preset, or your own { name, brand }; describe with guide "look"), check it with preview at the width it will be read, and fix what you see. When it is right, ask the person to save it: they choose Save as template… in the Canvas's More menu. Only they can. When you made more than one, let the person choose: ${CHOICE_OFFER}`,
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
  "1. Give the document its header with document on create or revise (revise with document alone keeps the blocks; an empty document takes the setup away). The Canvas title is the document's title.",
  '2. Number a figure or table by giving its block a figure: { caption, numbering?: "figure" | "table" } (tables default to table). Images, charts, tables, display math, and the diagram kinds take one. The host numbers them in reading order and renumbers as blocks move.',
  '3. Refer to a block from text with a link to its fragment, as in "see [the chart](#block-revenue-chart)". A numbered block reads as its number ("Figure 2") on screen and in every export; another keeps your words. A link to a block the document does not hold is refused.',
  '4. Footnotes are GitHub footnotes inside a rich-text or callout block: "[^cost]" where it is cited and "[^cost]: The note." on its own line in the same block. The host numbers them across the document and sets them at its end, and as footnotes in Word.',
  "5. Keep one heading ladder without skipped levels, paragraphs under 150 words, tables that fit the page, and a description on every image. preview warns about each.",
  "6. For paper, set page: a cover puts the header alone on the first page; header and footer are short running text; pageNumbers prints page / pages. Figures, tables, callouts, and metric rows stay whole on a page, and a heading stays with what follows it.",
  '7. Name another Canvas or a thread inline with a link to it: "[Q3 plan](octant:canvas/<canvasId>)" or "[Pricing review](octant:thread/<threadId>)", with an id you were given. A reader who may open it sees a reference; anyone else, and every share and export, reads the name. Any other octant: link is refused.',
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
