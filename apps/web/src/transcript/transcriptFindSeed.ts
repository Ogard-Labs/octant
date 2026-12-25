import { createContext } from "react";

/**
 * Words a search hit asks the revealed thread's Find to open on. Only the
 * transcript that is bringing a revealed turn into view takes them, once,
 * when that turn's row arrives; the seed is spent with the jump.
 */
export const TranscriptFindSeedContext = createContext<
  | {
      readonly findText?: string;
      readonly focusVisualId?: string;
    }
  | undefined
>(undefined);
