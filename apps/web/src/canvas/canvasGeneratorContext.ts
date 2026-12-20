import { createContext, useContext } from "react";

/**
 * What the generator asks an agent to make: a look, or a template of one
 * kind. The kinds match the guides the Canvas tool's `describe` answers.
 */
export type CanvasGeneratorKind = "look" | "deck" | "document" | "dashboard" | "sheet";

/** Opens the generator from wherever a look or a template is chosen. */
export interface CanvasGeneratorPort {
  readonly open: (kind: CanvasGeneratorKind) => void;
}

// The window holds only this context; the dialog, its prompt, and its model
// list load when the person opens it.
export const CanvasGeneratorContext = createContext<CanvasGeneratorPort | undefined>(undefined);

/** The window's generator, or undefined where it offers none (a paired device, a test). */
export function useCanvasGenerator(): CanvasGeneratorPort | undefined {
  return useContext(CanvasGeneratorContext);
}
