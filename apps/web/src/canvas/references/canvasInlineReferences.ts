import { createContext } from "react";

/** What a Canvas named in a document is to this window, as the host answers. */
export type CanvasInlineReferenceTarget =
  | {
      readonly kind: "open";
      readonly title: string;
      /** Opens the Canvas in a tab; absent where this surface cannot open one. */
      readonly open?: () => void;
    }
  | { readonly kind: "closed" };

/**
 * How a document's prose checks and opens a Canvas it names. Absent where the
 * surface cannot ask the host, which draws every such name as text.
 */
export interface CanvasInlineReferences {
  /** Whether this window may open the Canvas; the host answers, once per Canvas. */
  readonly check: (canvasId: string) => Promise<CanvasInlineReferenceTarget>;
  /**
   * Opens a file of the Canvas's own Project, by its path in the Project's
   * folder, through the file surface of the thread the Canvas belongs to,
   * which checks the reader again. Absent where this window has no such
   * surface, and a file a document names is then drawn as its name.
   */
  readonly openFile?: (path: string) => void;
}

export const CanvasInlineReferencesContext = createContext<CanvasInlineReferences | undefined>(
  undefined,
);
