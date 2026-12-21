import { createContext, useContext } from "react";

/**
 * Whether the Canvas is being drawn for paper. The host's PDF export draws
 * the preview page this way, and a block that only lays out what is in view
 * on screen, such as a sheet's grid, draws everything it holds instead.
 */
export const CanvasPaperContext = createContext(false);
export const useCanvasPaper = () => useContext(CanvasPaperContext);
