import type { ComposerNoticeItem } from "../../composer/ComposerNotice";
import { OctantButton } from "../../ui/base/OctantButton";

/**
 * What a folder thread says of a turn a workflow run owns and the host cut off:
 * the host's own refusal words, with the way on. A composer notice, not a
 * card above the composer; it asks nothing, and the person can still send an
 * ordinary message.
 */
export function workflowRunNotice(input: {
  readonly workflow: string;
  readonly onOpenRun: () => void;
}): ComposerNoticeItem {
  return {
    key: "workflow-run",
    tone: "neutral",
    text: `This turn belongs to the workflow run ${input.workflow}. Continue it from the run.`,
    action: (
      <OctantButton onClick={input.onOpenRun} size="sm" type="button" variant="secondary">
        Open run
      </OctantButton>
    ),
  };
}
