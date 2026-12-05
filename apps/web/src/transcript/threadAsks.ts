import { createContext, type ReactNode } from "react";

/**
 * What a thread's pane adds to the stack above its composer, beyond what the
 * thread view draws itself: the harness lead's own approval and question, a
 * coordinator's workers' requests and the thread's children's requests. The
 * pane supplies them; the stack only gives them a place, so it knows nothing
 * about how they are read or answered. Its own module, without the stack's
 * stylesheet, so the pane can supply it without loading that sheet at start.
 */
export const ThreadAsksContext = createContext<ReactNode>(null);
