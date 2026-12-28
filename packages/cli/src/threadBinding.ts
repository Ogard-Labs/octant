import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { isThreadRoute, type ThreadRoute } from "@octant/contracts/thread-route";

/** Accept the names in CLI help and the published spellings used in existing scripts. */
export function threadRouteOption(value: string | undefined): ThreadRoute | undefined {
  if (value === "text" || value === "folder" || value === "checkout") return THREAD_ROUTE[value];
  return isThreadRoute(value) ? value : undefined;
}
