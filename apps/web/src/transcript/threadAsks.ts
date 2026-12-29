import { createContext, type ReactNode } from "react";

/**
 * One-shot navigation request to unfold and focus a specific pending ask card
 * in a thread's stack above the composer (e.g., from Navigator's "Open original
 * request" action). Kept in this stylesheet-free module so `App` and
 * `WorkspaceView` never pull `ask-cards.css` into the initial startup bundle.
 */
export interface ThreadFocusRequest {
  readonly requestId: string;
  readonly sequence: number;
  readonly onHandled?: () => void;
}

/**
 * What a thread's pane adds to the stack above its composer, beyond what the
 * thread view draws itself: the harness lead's own approval and question, a
 * coordinator's workers' requests and the thread's children's requests. The
 * pane supplies them; the stack only gives them a place, so it knows nothing
 * about how they are read or answered. Its own module, without the stack's
 * stylesheet, so the pane can supply it without loading that sheet at start.
 */
export const ThreadAsksContext = createContext<ReactNode>(null);

/**
 * Which thread a pane shows and whether a page or a mode covers it, as one
 * word that changes whenever the thread is opened. A request the person folded
 * to one line opens again when it does.
 */
export const ThreadOpeningContext = createContext<string | undefined>(undefined);

/**
 * Specific pending ask to select and focus inside the thread's `AskStack` when
 * opening a thread for a particular pending request.
 */
export const ThreadFocusRequestContext = createContext<ThreadFocusRequest | undefined>(undefined);
