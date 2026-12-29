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
  // A decision with four choices and a question in the panel, and that decision in Inbox.
  { id: "tools-decisions", waitFor: ".inbox-layer .decision-reply, .inbox-page .decision-reply" },
  // The Browser: its start page, an agent on the only page and on one of four,
  // and two pages side by side under one toolbar.
  { id: "browser-start", waitFor: ".browser-workspace__server-row" },
  { id: "browser-agent-page", waitFor: ".browser-workspace__agent-line" },
  { id: "browser-agent-pages", waitFor: ".browser-page-row .browser-workspace__take-over" },
  { id: "browser-side-by-side", waitFor: '.browser-page-row [data-beside="true"]' },
];
