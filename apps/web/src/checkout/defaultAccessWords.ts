import type { PermissionMode } from "@octant/contracts/providers";
import type { StrictPreferenceValue } from "../settings/StrictPreferenceControl";
import { FULL_ACCESS_REDACTION } from "./FullAccessWarning";
import { PERMISSION_MODE_OPTIONS } from "./PermissionModePicker";

/** What the chosen level does, said in the row itself. */
const NOTES: Readonly<Record<PermissionMode, string>> = {
  auto: "A reviewer approves actions for you, and you decide when it cannot.",
  "ask-first": "You approve commands and file changes.",
  "accept-edits": "Agents change files in the thread's folder, and may ask you before a command.",
  plan: "Agents only read and propose a plan, and change nothing until you approve it.",
  "full-access": "Agents change any file and run any command without asking, with no sandbox.",
};
/** Strict, or the earlier choice that kept Full access's sandbox, keeps one. */
const FULL_ACCESS_UNDER_STRICT_NOTE =
  "Agents change files and run commands without asking, inside a sandbox.";
const AUTO_MORE =
  "Auto is recommended. Where no reviewer can run, a thread on Auto asks you, as Ask first does. Auto reviewer, below, chooses who reviews.";
/**
 * What runs unasked all the same. A provider asks about no command it knows
 * only to read, and the person's own provider settings can allow commands and
 * file changes, with Strict on as well. With Strict off the provider holds the
 * level itself.
 */
const MORE: Readonly<Record<Exclude<PermissionMode, "full-access">, string>> = {
  auto: AUTO_MORE,
  "ask-first": `Commands known only to read, and commands and file changes your own provider settings allow, can run without asking. ${AUTO_MORE}`,
  "accept-edits": `With Strict on, agents ask you before a command, unless it is known only to read or your own provider settings allow it. With Strict off, the provider's own rules can decide which commands ask: Codex runs them in its own sandbox, and asks when one has to leave it. ${AUTO_MORE}`,
  plan: AUTO_MORE,
};

/**
 * What each level does, as the second line of its choice in an open Default
 * access list, in the composer's own words where they hold before a thread has
 * a provider.
 */
export function defaultAccessChoiceDetail(
  mode: PermissionMode,
  strict: StrictPreferenceValue,
): string | undefined {
  if (mode === "auto") return "A reviewer approves actions for you";
  if (mode === "full-access" && strict !== false) return "Nothing is asked, inside a sandbox";
  return PERMISSION_MODE_OPTIONS.find((option) => option.id === mode)?.detail;
}

/**
 * The sentence and details of a Settings row that sets the level new threads
 * start at. General and folder threads run at a level the same way, so both
 * rows read them here, each with the Strict value set beside it.
 */
export function defaultAccessWords(
  mode: PermissionMode,
  strict: StrictPreferenceValue,
): { readonly description: string; readonly more: string } {
  if (mode !== "full-access") return { description: NOTES[mode], more: MORE[mode] };
  return strict === false
    ? {
        description: NOTES[mode],
        more: `Agents can also read protected files such as SSH and cloud keys. ${FULL_ACCESS_REDACTION}`,
      }
    : {
        description: FULL_ACCESS_UNDER_STRICT_NOTE,
        more: `Agents can still ask you about some actions, such as a command that has to leave the sandbox. ${FULL_ACCESS_REDACTION}`,
      };
}
