import { createContext } from "react";

/**
 * Whether Navigator is at its start: on the main stage with nothing said in
 * its conversation yet. What the window shows above the conversation then has
 * the page to itself, and is one card over the messages afterwards.
 */
export const NavigatorStartContext = createContext(false);
