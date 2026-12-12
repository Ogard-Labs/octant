import type { OctantKeybindingActionId } from "@octant/domain";

/**
 * Commands that share an action with a user-bindable chord.
 *
 * Most palette rows are navigation and have no chord. The ids here are the
 * ones the host already binds in `OctantKeybindings`; the palette only
 * displays the chord that is actually in effect.
 */
const COMMAND_KEYBINDING_ACTIONS: Readonly<Partial<Record<string, OctantKeybindingActionId>>> = {
  "thread:new:chat": "new-thread",
  "thread:new:work": "new-thread",
  "thread:new:code": "new-thread",
  "thread:new:coordinator": "new-coordinator",
  "thread:next-waiting": "next-waiting-thread",
  "thread:search": "thread-search",
  "workspace:zen-mode": "zen-mode",
  "workspace:navigator": "open-navigator",
  "workspace:toggle-sidebar": "toggle-sidebar",
  "workspace:new-todo": "new-todo",
  "workspace:context-usage": "context-usage",
  "code:file-search": "code-file-search",
  "code:content-search": "code-content-search",
  "thread:reply-detail-cycle": "reply-detail-cycle",
};

export function keybindingActionForCommand(
  commandId: string,
): OctantKeybindingActionId | undefined {
  return COMMAND_KEYBINDING_ACTIONS[commandId];
}
