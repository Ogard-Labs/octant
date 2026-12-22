import { createContext } from "react";

/** Covers every message in a turn, including steered prompts and code blocks. */
export const MessageActionsDisabledContext = createContext(false);
