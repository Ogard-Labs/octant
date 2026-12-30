import type {
  AutomationMissedRunPolicy,
  AutomationMode,
  AutomationThreadDefinition,
  AutomationThreadTargetPolicy,
} from "@octant/contracts";
import type { AutomationRunLevelChoice } from "@octant/domain/automation-center-model";
import type { RoutineScheduleFormState } from "@octant/domain/routine-schedule-form";

/** What a person has entered in the automation form, without the confirmation, which is never kept. */
export interface AutomationEditorDraft {
  readonly displayName: string;
  readonly taskPrompt: string;
  readonly hostId: string;
  readonly mode: AutomationMode;
  readonly projectId: string;
  readonly model: { readonly providerInstanceId: string; readonly modelId: string } | undefined;
  readonly trigger: RoutineScheduleFormState;
  readonly missedRunPolicy: AutomationMissedRunPolicy;
  readonly targetPolicy: AutomationThreadTargetPolicy;
  readonly targetThreadId: string;
  readonly freshSessionEachRun: boolean;
  readonly runLevel: AutomationRunLevelChoice | undefined;
  readonly quietWhenNothingToDo: boolean;
  readonly mergesItsPullRequests: boolean;
}

/** The form a draft belongs to: the new automation, or one version of a saved one. */
export function automationDraftKey(initial: AutomationThreadDefinition | undefined): string {
  return initial === undefined ? "new" : `${String(initial.id)}@${String(initial.version)}`;
}

// Forms left with something typed in them, for as long as the window is open.
// Leaving the page takes the form away, and the text went with it.
const kept = new Map<string, AutomationEditorDraft>();

export function keepAutomationDraft(key: string, draft: AutomationEditorDraft): void {
  kept.set(key, draft);
}

export function keptAutomationDraft(key: string): AutomationEditorDraft | undefined {
  return kept.get(key);
}

export function dropAutomationDraft(key: string): void {
  kept.delete(key);
}
