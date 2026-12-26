import type { DockPanelControls } from "./RightUtilityDockSurface";
import { RIGHT_UTILITY_DOCK_SURFACES } from "./rightUtilityDockModel";

/**
 * The side panel's controls for a test that only draws the panel: every tool
 * is available, and the moves, the split and the + do nothing.
 */
export function quietPanel(overrides: Partial<DockPanelControls> = {}): DockPanelControls {
  return {
    narrow: false,
    resolveSurface: (id) => {
      const surface = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
      if (surface === undefined) throw new Error(`Missing ${id} dock surface.`);
      return { kind: "surface", surface };
    },
    onMoveTab: () => undefined,
    onShowBeside: () => undefined,
    onShowAlone: () => undefined,
    onPagesSideBySide: () => undefined,
    onResizeSplit: () => undefined,
    add: { tools: [], onChoose: () => undefined },
    ...overrides,
  };
}
