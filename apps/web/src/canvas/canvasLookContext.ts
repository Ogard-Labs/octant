import type { CanvasDesignSystem } from "@octant/contracts/canvas";
import { createContext } from "react";

/**
 * The design system of the Canvas a block is drawn in, when it is a look. A
 * design that follows the workspace theme reads it, so inside a Canvas
 * wearing a look it draws in the look rather than in the window's theme.
 */
export const CanvasLookContext = createContext<CanvasDesignSystem | undefined>(undefined);
