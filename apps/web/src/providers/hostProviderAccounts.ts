import type { ProviderInstance } from "@octant/contracts";
import { createContext, useContext } from "react";
import { usePlanUsageInstances } from "../usage/PlanUsageContext";

/**
 * Every provider account set up on the computer a surface shows, including
 * the ones the model picker leaves out because they are signed out or turned
 * off. A surface that shows another computer provides that computer's list,
 * so a thread there is never named from this window's own accounts.
 */
export const HostProviderAccountsContext = createContext<
  ReadonlyArray<ProviderInstance> | undefined
>(undefined);

/** The accounts of the computer this surface shows: its own list, else this window's. */
export function useHostProviderAccounts(): ReadonlyArray<ProviderInstance> {
  const windowAccounts = usePlanUsageInstances();
  return useContext(HostProviderAccountsContext) ?? windowAccounts;
}
