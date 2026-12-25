import { createContext, useContext } from "react";
import type { DisplayMaskOptions } from "@octant/domain/display-masking-policy";
import { maskedMarkdown, maskedTranscriptSource } from "./maskedMarkdown";

// A local rendering scope only. No app root enables it. Broker values and
// their encodings must stay on the host, even when a client opts in.
type TranscriptMask = Pick<DisplayMaskOptions, "enabled" | "identities">;
export const TranscriptDisplayMaskContext = createContext<TranscriptMask | undefined>(undefined);

export function useTranscriptMarkdown(text: string | undefined) {
  const options = useContext(TranscriptDisplayMaskContext);
  return options?.enabled === true && text !== undefined
    ? maskedMarkdown(text, options)
    : undefined;
}

export function useTranscriptDisplayMask(
  format: "literal" | "markdown" = "literal",
): ((text: string) => string) | undefined {
  const options = useContext(TranscriptDisplayMaskContext);
  if (options?.enabled !== true) return undefined;
  return format === "markdown"
    ? (text) => maskedMarkdown(text, options).text
    : (text) => maskedTranscriptSource(text, options);
}
