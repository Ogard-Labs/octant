import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { createContext, useContext } from "react";

/**
 * What the generator asks an agent to make: a look, or a template of one
 * kind. The kinds match the guides the Canvas tool's `describe` answers.
 */
export const CANVAS_GENERATOR_KINDS = ["look", "deck", "document", "dashboard", "sheet"] as const;
export type CanvasGeneratorKind = (typeof CANVAS_GENERATOR_KINDS)[number];

export const CANVAS_GENERATOR_LABELS: Readonly<Record<CanvasGeneratorKind, string>> = {
  look: "A look",
  deck: "A deck template",
  document: "A document template",
  dashboard: "A dashboard template",
  sheet: "A sheet template",
};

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
export function canvasGeneratorPrompt(kind: CanvasGeneratorKind, description: string): string {
  const asked = description.trim();
  if (kind === "look") {
    return [
      "Make a new look for my Canvases.",
      asked.length === 0
        ? "Choose its character from what you know of my work, and say why."
        : `What I want: ${asked}`,
      'Use the Canvas tool: describe with guide "look" first and follow it. Create a specimen Canvas wearing the look, check it with preview, and revise it until it passes the checks and reads well. A look names one scheme; if I want light and dark, make each.',
      "You cannot save it. When it is right, tell me what you made and ask me to open the Canvas's Look panel and choose Save this look.",
    ].join("\n\n");
  }
  return [
    `Make a new ${kind} template for my Canvases.`,
    asked.length === 0
      ? "Make a good general one, and say what it is for."
      : `What I want: ${asked}`,
    `Use the Canvas tool: describe with guide "template" first and follow its ${kind} guide. Create the template as a Canvas with a look that suits it, check it with preview, and revise it until it reads well.`,
    "You cannot save it. When it is right, tell me what you made and ask me to choose Save as template… in the Canvas's More menu.",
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

/** Opens the generator from wherever a look or a template is chosen. */
export interface CanvasGeneratorPort {
  readonly open: (kind: CanvasGeneratorKind) => void;
}

export const CanvasGeneratorContext = createContext<CanvasGeneratorPort | undefined>(undefined);

/** The window's generator, or undefined where it offers none (a paired device, a test). */
export function useCanvasGenerator(): CanvasGeneratorPort | undefined {
  return useContext(CanvasGeneratorContext);
}
