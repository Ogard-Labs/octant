import { useContext } from "react";
import {
  MAX_IMPORTED_SESSION_TOOL_BYTES,
  MAX_TERMINAL_SESSION_TITLE_LENGTH,
} from "@octant/contracts";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import { maskedTranscriptSource } from "../transcript/maskedMarkdown";

const encoder = new TextEncoder();

/** Session labels can collapse whitespace in both the row and its accessible name. */
export function useSessionLabel() {
  const scope = useContext(TranscriptDisplayMaskContext);
  return (value: string, field?: "nativeTitle" | "branch" | "tool") => {
    if (!scope?.enabled) return value;
    if (value.length >= MAX_TERMINAL_SESSION_TITLE_LENGTH && value.endsWith("…")) return "••••";
    // The host slices native titles and branches at the CodeNativeSession
    // limits without marking a cut. A partial credential may look harmless.
    if (field === "nativeTitle" && value.length >= 200) return "••••";
    if (field === "branch" && value.length >= 256) return "••••";
    // The last whole UTF-8 character can leave up to three bytes unused.
    if (field === "tool" && encoder.encode(value).byteLength >= MAX_IMPORTED_SESSION_TOOL_BYTES - 3)
      return "••••";
    // The first prompt can become the title with its Markdown still intact.
    return maskedTranscriptSource(value, scope, "label");
  };
}
