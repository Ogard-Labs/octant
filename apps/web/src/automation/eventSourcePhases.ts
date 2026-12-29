import type { AutomationEventSourceCheckpoint } from "@octant/contracts";
import type { StatusPresentation } from "@octant/theme/status-presentation";

/** What an automation's event source is doing, as the states of every list are drawn. */
export const EVENT_SOURCE_PHASES: Readonly<
  Record<AutomationEventSourceCheckpoint["phase"], StatusPresentation>
> = {
  arming: { tone: "progress", glyph: "spinner", label: "Noting what is there" },
  watching: { tone: "positive", glyph: "check-circle", label: "Watching" },
  held: { tone: "held", glyph: "shield", label: "Held for your review" },
  unavailable: { tone: "negative", glyph: "cross", label: "Unavailable" },
  "needs-rearm": { tone: "held", glyph: "pause", label: "Stopped until you turn it on again" },
};
