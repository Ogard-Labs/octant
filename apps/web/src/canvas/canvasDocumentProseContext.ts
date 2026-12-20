import type { CanvasDocumentProse } from "@octant/domain/canvas-document-policy";
import { createContext } from "react";

/**
 * The numbers and notes of the Canvas document being drawn: each figure's
 * number and each footnote's, so prose writes "Figure 2" and raises its
 * footnote calls the same way the exports do. Absent outside a document (a
 * block drawn alone keeps its text as written).
 */
export const CanvasDocumentProseContext = createContext<CanvasDocumentProse | undefined>(undefined);
