import { createContext } from "react";

/**
 * Where the info panel's "Review required" button stands: the place the strip
 * under the message field keeps for it. Null while there is no strip (a held
 * thread), where the button stands in the panel's own line.
 */
export const ThreadInfoTriggerSlotContext = createContext<HTMLElement | null>(null);

export const ThreadInfoTriggerSlot = ThreadInfoTriggerSlotContext.Provider;
