import type { SceneMeta } from "./sceneList";

/**
 * The side panel's working tools side by side, each at a panel's width and
 * filled as a thread fills it. The list is kept apart from the components so
 * the check, which runs in Node, can read it without importing a stylesheet.
 */
export const THREAD_TOOL_SCENES: ReadonlyArray<SceneMeta> = [
  // Tasks part way, a test run with one failure, and a program paused.
  { id: "tools-working", waitFor: ".run-debug__frame" },
  // The same three with nothing going on: a finished list, a run that passed,
  // and the debug configurations a person can start.
  { id: "tools-settled", waitFor: ".run-debug__row" },
  // Vitals after five minutes, and as it opens on a laptop short of memory.
  { id: "tools-vitals", waitFor: ".vitals__chart" },
  // The agents a thread started, what it asked and was answered, and what it made.
  { id: "tools-agents", waitFor: ".agent-list-row" },
];
