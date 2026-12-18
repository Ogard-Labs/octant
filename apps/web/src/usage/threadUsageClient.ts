import { createContext } from "react";
import type { UsageDashboardClient } from "@octant/client-runtime";

/**
 * The usage client a thread pane reads its figures with. It stands apart from
 * `threadUsageReading`, which asks the usage dashboard: the panes that provide
 * the client are start-up code, and the surfaces that read with it (the
 * composer's context popover, the Environment panel, the Agents tool) load
 * later and bring the dashboard's code with them.
 */
export const ThreadUsageClientContext = createContext<UsageDashboardClient | undefined>(undefined);

export const ThreadUsageClientProvider = ThreadUsageClientContext.Provider;
