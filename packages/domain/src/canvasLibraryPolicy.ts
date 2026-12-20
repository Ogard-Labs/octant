import {
  canvasBrandScheme,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasDesignSystem,
  type CanvasLibraryLookId,
} from "@octant/contracts/canvas";
import {
  decodeCanvasLookFile,
  type CanvasLookFile,
  type CanvasTemplateOmission,
} from "@octant/contracts/canvas-library";
import { isCanvasDeckSlideKind } from "./canvasDashboardLayout";
import { CANVAS_LOOKS, checkCanvasLook, type CanvasLookFinding } from "./canvasLooks";
import { designDeclaredFamilies } from "./canvasDesignFrameKit";

// The person's library of looks and templates: what a template keeps of the
// Canvas it was saved from, how a saved look is named and checked, and the
// look file people pass around. The server journals the library; these rules
// are pure so the window, the server, and the tests read them alike.

/** What a template keeps of a Canvas, and what it had to leave out. */
export interface CanvasTemplateContents {
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly presentation?: CanvasDefinition["presentation"];
  readonly designSystem?: CanvasDesignSystem;
  readonly omitted: ReadonlyArray<CanvasTemplateOmission>;
}

/**
 * A plain grey picture that stands where a template left a design's image
 * out, so the frame keeps its layout and names nothing to load.
 */
export const CANVAS_TEMPLATE_PICTURE_PLACEHOLDER = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="#d9d9de"/></svg>',
)}`;

/**
 * The blocks, presentation, and look a template keeps. Every picture a
 * Canvas names resolves only under its own Project or thread (a Project file,
 * a browser capture, a generated or kept image, a generated video), and so
 * does a source a block cites and a Project face, so each is left out and
 * named: a picture block or a reference becomes a note saying what went
 * there, a design's image becomes a plain placeholder, and an excerpt keeps
 * its text without its source. Each block keeps its id, so the blocks still
 * place one another. A deck slide whose block became a note cannot be a slide,
 * so it leaves the deck and is named too; a deck left with fewer than two
 * slides becomes a note itself, under its own id.
 */
export function canvasTemplateContents(
  definition: Pick<CanvasDefinition, "blocks" | "presentation" | "designSystem">,
): CanvasTemplateContents {
  const omitted: CanvasTemplateOmission[] = [];
  const converted = definition.blocks.map((block) => templateBlock(block, omitted));
  const kinds = new Map(converted.map((block) => [String(block.blockId), block.kind]));
  const originals = new Map(definition.blocks.map((block) => [String(block.blockId), block]));
  const blocks = converted.map((block) =>
    block.kind === "deck" ? templateDeck(block, kinds, originals, omitted) : block,
  );
  const designSystem =
    definition.designSystem === undefined
      ? undefined
      : templateDesignSystem(definition.designSystem, omitted);
  return {
    blocks,
    ...(definition.presentation === undefined ? {} : { presentation: definition.presentation }),
    ...(designSystem === undefined ? {} : { designSystem }),
    omitted,
  };
}

/** Why a block became a note: where its picture or source resolves. */
function leftOutAs(block: CanvasBlock): CanvasTemplateOmission["what"] {
  if (block.kind === "video") return "generated-video";
  if (block.kind !== "image") return "project-source";
  return block.sourceId !== undefined
    ? "project-file"
    : block.browserCaptureId !== undefined
      ? "browser-capture"
      : block.generatedImageId !== undefined
        ? "generated-image"
        : "kept-image";
}

/**
 * A deck keeps the slides whose blocks are still slides in the template. Each
 * slide it gives up is named under the deck, with why its block went; with
 * fewer than two left it is no deck, so it becomes a note that keeps its id
 * and title, and anything that placed it still does.
 */
function templateDeck(
  deck: Extract<CanvasBlock, { readonly kind: "deck" }>,
  kinds: ReadonlyMap<string, CanvasBlock["kind"]>,
  originals: ReadonlyMap<string, CanvasBlock>,
  omitted: CanvasTemplateOmission[],
): CanvasBlock {
  const keeps = (slide: (typeof deck.slides)[number]) => {
    const kind = kinds.get(String(slide.blockId));
    return kind !== undefined && isCanvasDeckSlideKind(kind);
  };
  if (deck.slides.every(keeps)) return deck;
  deck.slides.forEach((slide, index) => {
    if (keeps(slide)) return;
    const original = originals.get(String(slide.blockId));
    omitted.push({
      blockId: deck.blockId,
      what: original === undefined ? "project-source" : leftOutAs(original),
      label: clip(
        `Slide ${String(index + 1)} of ${deck.title}: ${slide.title ?? (original === undefined ? "a slide" : blockLabel(original))}`,
      ),
    });
  });
  const kept = deck.slides.filter(keeps);
  if (kept.length >= 2) return { ...deck, slides: kept };
  return {
    blockId: deck.blockId,
    schemaVersion: deck.schemaVersion,
    kind: "callout",
    tone: "info",
    title: clip(deck.title),
    text: "A deck goes here. Too few of its slides could stay without the pictures they showed.",
  } as CanvasBlock;
}

function templateBlock(block: CanvasBlock, omitted: CanvasTemplateOmission[]): CanvasBlock {
  const leftOut = (what: CanvasTemplateOmission["what"], label: string) =>
    omitted.push({ blockId: block.blockId, what, label: clip(label) });
  switch (block.kind) {
    case "image": {
      leftOut(leftOutAs(block), block.title ?? block.alt);
      return pictureNote(block, block.title ?? "Picture", block.alt);
    }
    case "video": {
      leftOut("generated-video", block.alt);
      return pictureNote(block, "Video", block.alt);
    }
    case "code-excerpt":
    case "diff": {
      // An excerpt keeps its text; only the Project source it came from goes.
      if (block.sourceId === undefined) return block;
      const { sourceId: _sourceId, ...rest } = block;
      leftOut("project-source", blockLabel(block));
      return rest as CanvasBlock;
    }
    case "citation":
    case "source-reference":
    case "artifact-reference":
    case "file-reference":
    case "preview-reference":
    case "browser-reference":
    case "evidence-reference": {
      // A reference is its source, so it becomes a note that keeps its words.
      const label = (block as { readonly label: string }).label;
      const words =
        (block as { readonly quote?: string }).quote ??
        (block as { readonly detail?: string }).detail;
      leftOut("project-source", label);
      return {
        blockId: block.blockId,
        schemaVersion: block.schemaVersion,
        kind: "callout",
        tone: "info",
        title: clip(label),
        text: words === undefined || words.trim().length === 0 ? "A source goes here." : words,
      } as CanvasBlock;
    }
    case "action":
      return templateAction(block, omitted);
    case "choice": {
      // An option that stands for a look or a template names a Canvas of its
      // own thread, so the choice keeps its questions and leaves that behind.
      if (block.candidates === undefined) return block;
      leftOut("thread-link", block.prompt);
      return withoutField(block, "candidates");
    }
    case "plan": {
      if (!block.tasks.some((task) => task.sourceIds !== undefined)) return block;
      leftOut("project-source", blockLabel(block));
      return {
        ...block,
        tasks: block.tasks.map((task) => withoutField(task, "sourceIds")),
      };
    }
    case "treemap": {
      if (!block.nodes.some((node) => node.sourceId !== undefined)) return block;
      leftOut("project-source", blockLabel(block));
      return {
        ...block,
        nodes: block.nodes.map((node) => withoutField(node, "sourceId")),
      };
    }
    case "bar-list": {
      if (!block.rows.some((row) => row.sourceId !== undefined)) return block;
      leftOut("project-source", blockLabel(block));
      const [first, ...others] = block.rows;
      return {
        ...block,
        rows: [
          withoutField(first, "sourceId"),
          ...others.map((row) => withoutField(row, "sourceId")),
        ],
      };
    }
    case "design": {
      const assets = block.assets ?? [];
      const projectFonts = (block.fonts ?? []).filter(
        (font) => font.source.kind === "project-file",
      );
      if (assets.length === 0 && projectFonts.length === 0) return block;
      for (const asset of assets) {
        leftOut(
          asset.source.kind,
          asset.description ?? `A picture in ${block.title ?? "a design"}`,
        );
      }
      for (const font of projectFonts) {
        omitted.push({ blockId: block.blockId, what: "project-face", label: clip(font.family) });
      }
      const placeholder = (text: string) =>
        assets.reduce(
          (written, asset) =>
            written.replace(
              assetAddress(String(asset.assetId)),
              CANVAS_TEMPLATE_PICTURE_PLACEHOLDER,
            ),
          text,
        );
      const { assets: _assets, fonts, brand, ...rest } = block;
      const keptFonts = (fonts ?? []).filter((font) => font.source.kind !== "project-file");
      // A face that stays behind also leaves the brand's stacks, which may
      // name only the faces the design still declares.
      const keptBrand =
        brand === undefined
          ? undefined
          : canvasBrandWithoutFaces(
              brand,
              projectFonts.map((font) => font.family),
            );
      return {
        ...rest,
        ...(keptBrand === undefined ? {} : { brand: keptBrand }),
        ...(keptFonts.length === 0 ? {} : { fonts: keptFonts }),
        ...(block.styles === undefined ? {} : { styles: placeholder(block.styles) }),
        frames: block.frames.map((frame) => ({ ...frame, html: placeholder(frame.html) })),
      } as CanvasBlock;
    }
    default:
      return block;
  }
}

/**
 * An action keeps working in a template only when it reaches nothing outside
 * the Canvas: opening a Project source, a thread, or a pull request becomes a
 * note that keeps its label, and attaching a selection keeps its parts in the
 * Canvas itself.
 */
function templateAction(
  block: Extract<CanvasBlock, { readonly kind: "action" }>,
  omitted: CanvasTemplateOmission[],
): CanvasBlock {
  const { command } = block;
  const note = (what: CanvasTemplateOmission["what"]): CanvasBlock => {
    omitted.push({ blockId: block.blockId, what, label: clip(block.label) });
    return {
      blockId: block.blockId,
      schemaVersion: block.schemaVersion,
      kind: "callout",
      tone: "info",
      title: clip(block.label),
      text:
        block.description === undefined || block.description.trim().length === 0
          ? "An action goes here."
          : block.description,
    } as CanvasBlock;
  };
  switch (command.command) {
    case "canvas.open-source":
      return note("project-source");
    case "canvas.open-thread":
    case "canvas.open-pull-request":
      return note("thread-link");
    case "canvas.attach-selection": {
      const inCanvas = command.selection.filter((part) => part.kind !== "source");
      if (inCanvas.length === command.selection.length) return block;
      const [first, ...others] = inCanvas;
      if (first === undefined) return note("project-source");
      omitted.push({ blockId: block.blockId, what: "project-source", label: clip(block.label) });
      return { ...block, command: { ...command, selection: [first, ...others] } };
    }
    default:
      return block;
  }
}

/** Every reference to one declared asset, and not to a longer id it begins. */
function assetAddress(assetId: string): RegExp {
  const escaped = assetId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`octant-asset:${escaped}(?![A-Za-z0-9._:-])`, "g");
}

function pictureNote(block: CanvasBlock, title: string, alt: string): CanvasBlock {
  return {
    blockId: block.blockId,
    schemaVersion: block.schemaVersion,
    kind: "callout",
    tone: "info",
    title: clip(title),
    text: `A picture goes here: ${alt}`,
  } as CanvasBlock;
}

function templateDesignSystem(
  designSystem: CanvasDesignSystem,
  omitted: CanvasTemplateOmission[],
): CanvasDesignSystem {
  const kept = canvasLookWithoutProjectFaces(designSystem);
  omitted.push(...kept.omitted);
  return kept.designSystem;
}

/**
 * A look without the faces it reads from a Project file, which resolve only
 * under that Project: each is named, and its family leaves the look's stacks
 * so they fall back to the faces after it. A Google face the host has cached
 * stays, since any Canvas on this host can draw it.
 */
export function canvasLookWithoutProjectFaces<
  Look extends Pick<CanvasDesignSystem, "brand" | "fonts">,
>(
  designSystem: Look,
): { readonly designSystem: Look; readonly omitted: ReadonlyArray<CanvasTemplateOmission> } {
  const projectFaces = (designSystem.fonts ?? []).filter(
    (font) => font.source.kind === "project-file",
  );
  if (projectFaces.length === 0) return { designSystem, omitted: [] };
  const kept = (designSystem.fonts ?? []).filter((font) => font.source.kind !== "project-file");
  const faceless: Look = {
    ...designSystem,
    brand: canvasBrandWithoutFaces(
      designSystem.brand,
      projectFaces.map((font) => font.family),
    ),
  };
  return {
    designSystem:
      kept.length === 0 ? withoutField(faceless, "fonts") : { ...faceless, fonts: kept },
    omitted: projectFaces.map((font) => ({
      what: "project-face" as const,
      label: clip(font.family),
    })),
  };
}

/**
 * The brand with these families taken out of its font stacks, so each stack
 * falls back to the faces after them. A stack left with nothing is dropped,
 * and the role takes its base face.
 */
export function canvasBrandWithoutFaces(
  brand: Readonly<Record<string, string>>,
  families: ReadonlyArray<string>,
): Readonly<Record<string, string>> {
  const gone = new Set(families.map((family) => family.trim().toLowerCase()));
  if (gone.size === 0) return brand;
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(brand)) {
    if (!name.startsWith("font-")) {
      kept[name] = value;
      continue;
    }
    const stack = value
      .split(",")
      .map((family) => family.trim())
      .filter((family) => !gone.has(unquoted(family).toLowerCase()));
    if (stack.length > 0) kept[name] = stack.join(", ");
  }
  return kept;
}

/** A copy of an item without one of its optional fields, as the same type. */
function withoutField<Item extends object>(item: Item, field: keyof Item): Item {
  const copy = { ...item };
  Reflect.deleteProperty(copy, field);
  return copy;
}

function unquoted(family: string): string {
  return family.replace(/^(["'])(.*)\1$/, "$2");
}

function blockLabel(block: CanvasBlock): string {
  const title = (block as { readonly title?: unknown }).title;
  if (typeof title === "string" && title.trim().length > 0) return title;
  return `A ${block.kind.replace(/-/g, " ")} block`;
}

function clip(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "Untitled";
  return trimmed.length <= 256 ? trimmed : `${trimmed.slice(0, 255)}…`;
}

const SAVED_LOOK_SOURCE_PREFIX = "octant-library:";
const CONTRIBUTED_LOOK_SOURCE_PREFIX = "octant-skill:";

/** The `source` a design system made from a look a skill offers carries. */
export function canvasContributedLookSource(lookId: CanvasLibraryLookId | string): string {
  return `${CONTRIBUTED_LOOK_SOURCE_PREFIX}${String(lookId)}`;
}

/** The skill-offered look a design system was made from, read from its source, or undefined. */
export function canvasContributedLookOf(
  designSystem: Pick<CanvasDesignSystem, "source"> | undefined,
): string | undefined {
  const source = designSystem?.source;
  if (source === undefined || !source.startsWith(CONTRIBUTED_LOOK_SOURCE_PREFIX)) return undefined;
  const id = source.slice(CONTRIBUTED_LOOK_SOURCE_PREFIX.length);
  return id.length === 0 ? undefined : id;
}

/** The `source` a design system made from one of the person's saved looks carries. */
export function canvasSavedLookSource(lookId: CanvasLibraryLookId | string): string {
  return `${SAVED_LOOK_SOURCE_PREFIX}${String(lookId)}`;
}

/** The saved look a design system was made from, read from its source, or undefined. */
export function canvasSavedLookOf(
  designSystem: Pick<CanvasDesignSystem, "source"> | undefined,
): string | undefined {
  const source = designSystem?.source;
  if (source === undefined || !source.startsWith(SAVED_LOOK_SOURCE_PREFIX)) return undefined;
  const id = source.slice(SAVED_LOOK_SOURCE_PREFIX.length);
  return id.length === 0 ? undefined : id;
}

/**
 * The tokens every look names, as Octant's own do: its scheme, its grounds
 * and text, its accent and status tones, six chart colours, and its heading
 * and body faces. Mono and the radii fall back to the workspace's.
 */
export const CANVAS_LOOK_TOKENS: ReadonlyArray<string> = [
  "color-scheme",
  "color-background",
  "color-surface",
  "color-text",
  "color-muted",
  "color-border",
  "color-primary",
  "color-on-primary",
  "color-secondary",
  "color-success",
  "color-warning",
  "color-danger",
  ...Array.from({ length: 6 }, (_, index) => `color-chart-${String(index + 1)}`),
  "font-heading",
  "font-body",
];

const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * What keeps a look out of the library, or off a Canvas an agent makes: it
 * names every look token, each colour is a hex value the checks can measure,
 * and it passes the same checks as Octant's own looks in the scheme it names.
 * The six presets pass; High contrast holds itself to 7:1 in its own tests.
 */
export function canvasLibraryLookFindings(
  designSystem: Pick<CanvasDesignSystem, "brand" | "fonts">,
): ReadonlyArray<CanvasLookFinding> {
  const brand = designSystem.brand;
  const missing = CANVAS_LOOK_TOKENS.filter((name) => brand[name] === undefined);
  const unmeasured = Object.entries(brand).flatMap(([name, value]) =>
    name.startsWith("color-") && name !== "color-scheme" && !HEX_COLOUR.test(value.trim())
      ? [name]
      : [],
  );
  return [
    ...(missing.length === 0
      ? []
      : [{ check: "token" as const, message: `names no ${missing.join(", ")}` }]),
    ...(unmeasured.length === 0
      ? []
      : [
          {
            check: "token" as const,
            message:
              unmeasured.length === 1
                ? `${unmeasured.join("")} is not a hex colour the checks can measure`
                : `${unmeasured.join(", ")} are not hex colours the checks can measure`,
          },
        ]),
    ...checkCanvasLook(brand, 4.5, designDeclaredFamilies(designSystem.fonts)),
  ];
}

/** The refusal a person reads for a look that falls short, naming each check it broke. */
export function canvasLibraryLookRefusal(
  findings: ReadonlyArray<CanvasLookFinding>,
): string | undefined {
  if (findings.length === 0) return undefined;
  const listed = findings
    .slice(0, 4)
    .map((finding) => finding.message)
    .join("; ");
  const more = findings.length > 4 ? `; and ${String(findings.length - 4)} more` : "";
  return `This look does not pass Octant's checks: ${listed}${more}.`;
}

/** A look file's text: the look's name, brand, and faces, as people pass it around. */
export function canvasLookFileText(
  designSystem: Pick<CanvasDesignSystem, "name" | "brand" | "fonts">,
): string {
  const file: CanvasLookFile = {
    kind: "octant-look",
    version: 1,
    name: designSystem.name,
    brand: designSystem.brand,
    ...(designSystem.fonts === undefined || designSystem.fonts.length === 0
      ? {}
      : { fonts: designSystem.fonts }),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** A file name for a look: its name in lower case, then `.octant-look.json`. */
export function canvasLookFileName(name: string): string {
  const words = withoutEdgeDashes(name.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
  const slug = withoutEdgeDashes(words.slice(0, 64));
  return `${slug.length === 0 ? "look" : slug}.octant-look.json`;
}

/** The text without dashes at either end, in one pass over each end. */
function withoutEdgeDashes(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === "-") start += 1;
  while (end > start && text[end - 1] === "-") end -= 1;
  return text.slice(start, end);
}

export type CanvasLookFileReading =
  | { readonly kind: "look"; readonly designSystem: CanvasDesignSystem }
  | { readonly kind: "refused"; readonly message: string };

/**
 * A look read from a file's text: valid JSON in the look file's shape, whose
 * brand names a scheme. The caller still runs the library's checks on it.
 */
export function readCanvasLookFile(text: string): CanvasLookFileReading {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "refused", message: "That file is not a look file: it is not JSON." };
  }
  let file: CanvasLookFile;
  try {
    file = decodeCanvasLookFile(parsed);
  } catch {
    return {
      kind: "refused",
      message:
        'That file is not a look file: it needs "kind": "octant-look", "version": 1, a name, and a brand.',
    };
  }
  if (canvasBrandScheme(file.brand) === undefined) {
    return {
      kind: "refused",
      message: "That look names no color-scheme of light or dark, so it is not a look.",
    };
  }
  return {
    kind: "look",
    designSystem: {
      name: file.name,
      brand: file.brand,
      ...(file.fonts === undefined || file.fonts.length === 0 ? {} : { fonts: file.fonts }),
    },
  };
}

export type CanvasContributedLookReading =
  | {
      readonly kind: "look";
      readonly designSystem: Pick<CanvasDesignSystem, "name" | "brand" | "fonts">;
    }
  | { readonly kind: "refused"; readonly message: string };

/**
 * A look a skill offers, held to what a look the person keeps is held to: it
 * names its scheme and every look token, in hex colours, and passes Octant's
 * checks. A Project face resolves under no Project here, so it leaves the
 * look and its stacks fall back. It may not take the name of one of Octant's
 * own looks, so it can never stand in for a preset in the person's list.
 */
export function canvasContributedLook(
  tokens: Pick<CanvasDesignSystem, "name" | "brand" | "fonts">,
): CanvasContributedLookReading {
  const name = tokens.name.trim();
  if (CANVAS_LOOKS.some((look) => look.name.toLowerCase() === name.toLowerCase())) {
    return {
      kind: "refused",
      message: `${name} is the name of one of Octant's looks, which a skill cannot replace.`,
    };
  }
  if (canvasBrandScheme(tokens.brand) === undefined) {
    return {
      kind: "refused",
      message: `${name} names no color-scheme of light or dark, so it is not a look.`,
    };
  }
  const portable = canvasLookWithoutProjectFaces({
    name,
    brand: tokens.brand,
    ...(tokens.fonts === undefined || tokens.fonts.length === 0 ? {} : { fonts: tokens.fonts }),
  });
  const refusal = canvasLibraryLookRefusal(canvasLibraryLookFindings(portable.designSystem));
  return refusal === undefined
    ? { kind: "look", designSystem: portable.designSystem }
    : { kind: "refused", message: refusal };
}

export type CanvasContributedTemplateReading =
  | { readonly kind: "template"; readonly contents: CanvasTemplateContents }
  | { readonly kind: "refused"; readonly message: string };

/**
 * A template a skill offers, kept as the person's own templates are: its look
 * passes the look checks, and whatever would resolve only under a Project or
 * a thread is left out and named. The caller still checks that what is kept
 * is a Canvas the host would admit.
 */
export function canvasContributedTemplate(template: {
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly presentation?: CanvasDefinition["presentation"];
  readonly look?: Pick<CanvasDesignSystem, "name" | "brand" | "fonts">;
}): CanvasContributedTemplateReading {
  let designSystem: CanvasDesignSystem | undefined;
  if (template.look !== undefined) {
    const look = canvasContributedLook(template.look);
    if (look.kind === "refused") return look;
    designSystem = {
      name: look.designSystem.name,
      brand: look.designSystem.brand,
      ...(look.designSystem.fonts === undefined ? {} : { fonts: look.designSystem.fonts }),
    };
  }
  return {
    kind: "template",
    contents: canvasTemplateContents({
      blocks: template.blocks,
      ...(template.presentation === undefined ? {} : { presentation: template.presentation }),
      ...(designSystem === undefined ? {} : { designSystem }),
    }),
  };
}
