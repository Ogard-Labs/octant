import type { CodeLineOrigin } from "@octant/contracts/code-operations";
import { interfaceLocale } from "../theme/interfaceLocale";
import { absoluteTimeFormatter } from "../lib/relativeTime";

export const LINE_ATTRIBUTION_ACTION = "Which turn wrote this?";
export const LINE_ATTRIBUTION_COMMAND = "octant.code.lineAttribution";

export function attributionTime(at: string): string {
  return absoluteTimeFormatter.format(at);
}

export function lineOriginLabel(origin: CodeLineOrigin): string {
  switch (origin.kind) {
    case "turn":
      return "Recorded during a turn";
    case "outside":
      return "Changed outside this thread";
    case "not-recorded":
      return "Not yet recorded";
    case "unavailable":
      return "History unavailable";
  }
}
