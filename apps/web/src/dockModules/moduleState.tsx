import type { RightUtilityDockSurfaceId } from "../shell/rightUtilityDockModel";
import { ToolUnavailable, toolCannotOpen } from "../shell/ToolUnavailable";
import { OctantEmpty } from "../ui/base/OctantEmpty";

/** A tool that cannot open for this thread or in this window, and why. */
export function unavailable(
  tool: RightUtilityDockSurfaceId,
  reason: string,
  title = toolCannotOpen(tool),
) {
  return <ToolUnavailable reason={reason} title={title} tool={tool} />;
}
export function loading(title: string) {
  return <OctantEmpty state="loading" title={`Loading ${title}`} />;
}
