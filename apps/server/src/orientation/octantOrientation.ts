import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute, ProviderContextBlock } from "@octant/contracts";

/**
 * What a model is told first, in every mode and on every provider: where it is
 * running, how the person sees its replies, what the mode is for, how Octant's
 * tools and refusals work, and how a reply's closing blocks appear. Runtimes
 * such as Codex and Claude Code bring their own prompt, written for a
 * terminal; without this, nothing told the model it was inside Octant, and
 * a thread without a folder had no orientation.
 *
 * It names no tool, folder, provider, date, or person, so the text is fixed per
 * mode: a session holds it once and it never changes a cached prompt prefix.
 * What a mode may touch is left to the runtime's own tools and to Octant
 * Harness's mode line, which state it exactly.
 */
const RUNNING_IN_OCTANT =
  "You are running inside Octant, a desktop workspace where a person works with AI agents. The person reads your replies in Octant's window, rendered as Markdown, not in a terminal.";

const MODE: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: "This thread has no folder.",
  [THREAD_ROUTE.folder]: "Work on documents and files in this thread's folder.",
  [THREAD_ROUTE.checkout]: "Use the Project's checkout for software development in this thread.",
};

const TOOLS_AND_REFUSALS =
  "Octant's tools describe themselves; where a tool offers a help operation, it returns the full usage. Octant asks the person before an action that has effects. When Octant refuses a call, tell the person what was refused and why rather than working around it.";

const PROACTIVE_EXECUTION =
  "Carry the work through end to end instead of handing manual setup, environment switches, or verification back to the person when your tools can safely do it; if a reversible automation or setup step needs their approval first, propose concrete options with the safest reversible path marked recommended. For UI bugs, reproduce the failure first when possible. Exercise the changed flow, verify its result and take a fresh screenshot. Report any unverified steps.";

const REPLY_BLOCKS: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]:
    "A follow-up block at the end of a reply appears to the person as suggestions they can pick; its format is given below.",
  [THREAD_ROUTE.folder]:
    "A decision or follow-up block at the end of a reply appears to the person as choices they can pick; their formats are given below.",
  [THREAD_ROUTE.checkout]:
    "A decision or follow-up block at the end of a reply appears to the person as choices they can pick; their formats are given below.",
};

export function octantOrientation(mode: ThreadRoute): ProviderContextBlock {
  return {
    kind: "instructions",
    text: [
      RUNNING_IN_OCTANT,
      MODE[mode],
      TOOLS_AND_REFUSALS,
      ...(mode === THREAD_ROUTE.text ? [] : [PROACTIVE_EXECUTION]),
      REPLY_BLOCKS[mode],
    ].join(" "),
  };
}
