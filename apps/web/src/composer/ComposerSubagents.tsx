import { createContext, useContext, type ReactNode } from "react";

/**
 * What the thread around this composer keeps inside it, none of which asks:
 * a harness lead's notes and restart notice. Subagents live in Environment's
 * Running group, and what asks the person stands in the stack above the
 * composer instead (`ThreadAsksContext`).
 */
export const ComposerSubagentsContext = createContext<ReactNode>(null);

export function ComposerSubagents() {
  return <>{useContext(ComposerSubagentsContext)}</>;
}
