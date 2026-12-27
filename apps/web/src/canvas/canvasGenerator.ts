import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import type { CanvasGeneratorKind } from "./canvasGeneratorContext";

/** The kinds the dialog offers, in its order. */
export const CANVAS_GENERATOR_KINDS: ReadonlyArray<CanvasGeneratorKind> = [
  "look",
  "deck",
  "document",
  "dashboard",
  "sheet",
];

export const CANVAS_GENERATOR_LABELS: Readonly<Record<CanvasGeneratorKind, string>> = {
  look: "A look",
  deck: "A deck template",
  document: "A document template",
  dashboard: "A dashboard template",
  sheet: "A sheet template",
};

/** The most generated pictures, and the most Project files, one request names. */
export const CANVAS_GENERATOR_MAX_IMAGES = 4;
export const CANVAS_GENERATOR_MAX_FILES = 8;

const PICTURE_EXTENSIONS = /\.(?:png|jpe?g|gif|webp|svg|avif)$/i;

/**
 * Why a Project file cannot be a reference, or undefined when it can. A
 * reference is a picture in the Project the thread opens in, named by its
 * path from the Project's folder: the agent reads it there, with the
 * thread's own authority, so the window never reads the file.
 */
export function canvasGeneratorFileRefusal(path: string): string | undefined {
  const trimmed = path.trim();
  if (trimmed.length === 0) return "Type the picture's path in this Project.";
  if (trimmed.length > 512) return "That path is too long.";
  if (/^(?:[a-z]:)?[\\/]|^~/i.test(trimmed) || trimmed.includes("\\")) {
    return "Name the picture from the Project's folder, as in brand/hero.png.";
  }
  if (trimmed.split("/").some((part) => part === ".." || part === "")) {
    return "A reference stays inside the Project: no .. and no empty folder names.";
  }
  if (!PICTURE_EXTENSIONS.test(trimmed)) {
    return "A reference is a picture: a PNG, JPEG, GIF, WebP, AVIF, or SVG file.";
  }
  return undefined;
}

/** What the person gave the agent to work from, besides the description. */
export interface CanvasGeneratorReferences {
  /** How many generated pictures travel with the first message. */
  readonly pictures: number;
  /** Pictures in the Project, by their path from its folder. */
  readonly files: ReadonlyArray<string>;
}

const NO_REFERENCES: CanvasGeneratorReferences = { pictures: 0, files: [] };

function referencesParagraph(
  kind: CanvasGeneratorKind,
  references: CanvasGeneratorReferences,
): string | undefined {
  const { pictures, files } = references;
  if (pictures === 0 && files.length === 0) return undefined;
  const use =
    kind === "look"
      ? "Take the look's colours, type, and character from them"
      : "Take the template's layout and look from them";
  const attached =
    pictures === 0
      ? undefined
      : pictures === 1
        ? "the picture attached to this message"
        : `the ${String(pictures)} pictures attached to this message`;
  const named =
    files.length === 0
      ? undefined
      : `${files.length === 1 ? "this picture" : "these pictures"} in this Project, which you can read: ${files.map((file) => `\`${file}\``).join(", ")}`;
  return `References: ${[attached, named].filter((part) => part !== undefined).join(", and ")}. ${use}, rather than copying them into the artifact.`;
}

/** The new thread's title. */
export function canvasGeneratorTitle(kind: CanvasGeneratorKind): string {
  return kind === "look" ? "New look" : `New ${kind} template`;
}

/**
 * The first message of the generator's thread. It is an ordinary message the
 * person can read in the thread: it names the guide the agent reads, asks it
 * to check its work with preview, and says the person saves the result,
 * which the tool enforces by refusing every save an agent tries.
 */
export function canvasGeneratorPrompt(
  kind: CanvasGeneratorKind,
  description: string,
  references: CanvasGeneratorReferences = NO_REFERENCES,
): string {
  const asked = description.trim();
  const referred = referencesParagraph(kind, references);
  if (kind === "look") {
    return [
      "Make a new look for my artifacts.",
      asked.length === 0
        ? "Choose its character from what you know of my work, and say why."
        : `What I want: ${asked}`,
      ...(referred === undefined ? [] : [referred]),
      'Use the octant_canvas tool: describe with guide "look" first and follow it. Create a specimen artifact wearing the look, check it with preview, and revise it until it passes the checks and reads well. A look names one scheme; if I want light and dark, make each.',
      "You cannot save it. When it is right, tell me what you made and ask me to open the artifact's Look panel and choose Save this look.",
    ].join("\n\n");
  }
  return [
    `Make a new ${kind} template for my artifacts.`,
    asked.length === 0
      ? "Make a good general one, and say what it is for."
      : `What I want: ${asked}`,
    ...(referred === undefined ? [] : [referred]),
    `Use the octant_canvas tool: describe with guide "template" first and follow its ${kind} guide. Create the template as an artifact with a look that suits it, check it with preview, and revise it until it reads well.`,
    "You cannot save it. When it is right, tell me what you made and ask me to choose Save as template… in the artifact's More menu.",
  ].join("\n\n");
}

/**
 * The models the generator offers: those that can call the Canvas tool, from
 * providers that carry Octant's tools. A model that cannot call a tool would
 * start a thread that can only talk about a look, never make one.
 */
export function canvasGeneratorPickerGroups(
  groups: ReadonlyArray<PickerGroup>,
): ReadonlyArray<PickerGroup> {
  return groups.flatMap((group) => {
    if (group.appManagedTools === "unsupported" || group.appManagedTools === "unavailable") {
      return [];
    }
    const sections = group.sections.flatMap((section) => {
      const models = section.models.filter(
        (picker) => picker.toolCapable && picker.unavailableReason === undefined,
      );
      return models.length === 0 ? [] : [{ ...section, models }];
    });
    if (sections.length === 0) return [];
    const { unavailableCurrent: _unavailable, hiddenCurrent: _hidden, ...kept } = group;
    return [{ ...kept, sections }];
  });
}

/** The selection offered first: the person's Chat choice when it qualifies, else the first. */
export function canvasGeneratorSelection(
  groups: ReadonlyArray<PickerGroup>,
  preferred: ModelPickerSelection | undefined,
): ModelPickerSelection | undefined {
  const offered = (selection: ModelPickerSelection) =>
    groups.some(
      (group) =>
        group.instance.id === selection.providerInstanceId &&
        group.sections.some((section) =>
          section.models.some((picker) => picker.model.id === selection.modelId),
        ),
    );
  if (preferred !== undefined && offered(preferred)) {
    return { providerInstanceId: preferred.providerInstanceId, modelId: preferred.modelId };
  }
  const group = groups[0];
  const model = group?.sections[0]?.models[0];
  return group === undefined || model === undefined
    ? undefined
    : { providerInstanceId: group.instance.id, modelId: model.model.id };
}
