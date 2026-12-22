import { createContext, useContext } from "react";
import { displayText, type DisplayMaskOptions } from "@octant/domain/display-masking-policy";

// A local rendering scope only. No app root enables it. Broker values and
// their encodings must stay on the host, even when a client opts in.
type TranscriptMask = Pick<DisplayMaskOptions, "enabled" | "identities">;
export const TranscriptDisplayMaskContext = createContext<TranscriptMask | undefined>(undefined);

export function useTranscriptDisplayMask(): ((text: string) => string) | undefined {
  const options = useContext(TranscriptDisplayMaskContext);
  return options?.enabled === true ? (text) => displayText(text, options) : undefined;
}
