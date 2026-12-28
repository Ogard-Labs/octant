import type { ThreadRoute, ProductSurfaceSettings } from "@octant/contracts/thread-route";

export function enabledModes(settings: ProductSurfaceSettings): ReadonlyArray<ThreadRoute> {
  const modes: Array<ThreadRoute> = [];
  if (settings.textThreadsEnabled) modes.push("chat");
  if (settings.folderThreadsEnabled) modes.push("work");
  modes.push("code");
  return modes;
}

export function resolveAvailableMode(
  requested: ThreadRoute,
  settings: ProductSurfaceSettings,
): ThreadRoute {
  return enabledModes(settings).includes(requested) ? requested : "code";
}
