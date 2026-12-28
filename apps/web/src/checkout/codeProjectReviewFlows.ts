import type { ProjectId } from "@octant/contracts";
import type { CheckoutThreadController } from "./useCheckoutThreadController";

/** A checkout Project's own Review flows choice as its page shows and saves it. */
export interface CodeProjectReviewFlows {
  /** The Project's choice is Off. Otherwise it uses Settings. */
  readonly off: boolean;
  /** The window cannot save a change now. */
  readonly disabled: boolean;
  readonly onChange: (off: boolean) => Promise<boolean>;
}

/**
 * What the choice is read from and saved through: the window's Code settings.
 * A Project's page receives this and reads the choice itself, so a window
 * that opens no Project page loads none of the reading.
 */
export type CodeProjectReviewFlowsSettings = Pick<
  CheckoutThreadController,
  "bootstrap" | "status" | "updateSettings"
>;

/**
 * A checkout Project's own Review flows choice, read from and saved to Code
 * settings (docs/design/review-flows.md#a-projects-choice). Use Settings
 * removes the Project's entry, so Settings applies again. The whole map is
 * sent because the host replaces the stored one with what it receives.
 * Undefined until the window has read Code settings.
 */
export function codeProjectReviewFlows(
  controller: CodeProjectReviewFlowsSettings,
  projectId: ProjectId,
): CodeProjectReviewFlows | undefined {
  const settings = controller.bootstrap?.settings;
  if (settings === undefined) return undefined;
  const stored = settings.reviewFlowsByProject ?? {};
  return {
    off: stored[projectId] === "off",
    disabled: controller.status !== "ready",
    onChange: async (off) => {
      const others = Object.fromEntries(
        Object.entries(stored).filter(([id]) => id !== String(projectId)),
      );
      try {
        return await controller.updateSettings({
          defaultExecutionPolicy: settings.defaultExecutionPolicy,
          defaultPermissionPersistence: settings.defaultPermissionPersistence,
          // The host replaces the external editor with whatever a settings
          // update carries, so leaving it out would erase the person's editor.
          ...(settings.externalEditor === undefined
            ? {}
            : { externalEditor: settings.externalEditor }),
          reviewFlowsByProject: off ? { ...others, [projectId]: "off" as const } : others,
        });
      } catch {
        return false;
      }
    },
  };
}
