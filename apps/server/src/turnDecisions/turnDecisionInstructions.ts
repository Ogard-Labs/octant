import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  MAX_TURN_DECISION_ASK_LENGTH,
  MAX_TURN_DECISION_OPTION_DETAIL_LENGTH,
  MAX_TURN_DECISION_OPTION_LENGTH,
  MAX_TURN_DECISION_OPTIONS,
  MAX_TURN_DECISION_WHY_LENGTH,
  TURN_DECISION_BLOCK_LANGUAGE,
  type ThreadRoute,
  type ProviderContextBlock,
} from "@octant/contracts";

/**
 * How any model hands the person a decision when a folder or checkout turn cannot
 * go on without one. One fixed block with no thread, time, or provider in it,
 * so it never breaks a provider's prefix cache. The host reads the block from
 * the normalized reply; it is the only way a decision is raised, and an option
 * is only ever the words of the next turn.
 */
export const TURN_DECISION_INSTRUCTIONS: ProviderContextBlock = {
  kind: "instructions",
  text: [
    "End a turn with exactly this block if work needs the user to choose a concrete next step. Only a follow-up block can follow.",
    `\`\`\`${TURN_DECISION_BLOCK_LANGUAGE}`,
    '{"ask":"...","why":"...","urgent":true,"options":[{"label":"...","detail":"...","recommended":true},{"label":"...","detail":"..."}]}',
    "```",
    `ask is one sentence of at most ${String(MAX_TURN_DECISION_ASK_LENGTH)} characters. Give 1 to ${String(MAX_TURN_DECISION_OPTIONS)} distinct options. Prefer ${String(MAX_TURN_DECISION_OPTIONS)} if useful. Phrase each as the user's reply (max ${String(MAX_TURN_DECISION_OPTION_LENGTH)} characters). Mark exactly one recommended. When blocked on a manual gate (credentials, environment flags, test setup), include a reversible agent-automated option alongside manual or narrower ones. Use why (max ${String(MAX_TURN_DECISION_WHY_LENGTH)} characters) to explain why you recommend that option. In each detail (max ${String(MAX_TURN_DECISION_OPTION_DETAIL_LENGTH)} characters), give the concrete next step and its effect or tradeoff when known. Say which steps you own and which require the user. Both fields are optional, single line. Set urgent to true only when waiting has a cost that grows soon, such as a closing release window, a broken build or someone blocked. Otherwise omit it. Picking an option only sends its words as the next message. Other choices stay open between turns. Only when replacing an earlier decision, add supersedes with that decision's exact ask. Leave the block out unless you need a choice.`,
  ].join("\n"),
};

/** Chat has no decisions: only folder and checkout turns are asked for the block. */
export function turnDecisionInstructions(mode: ThreadRoute): ReadonlyArray<ProviderContextBlock> {
  return mode === THREAD_ROUTE.text ? [] : [TURN_DECISION_INSTRUCTIONS];
}
