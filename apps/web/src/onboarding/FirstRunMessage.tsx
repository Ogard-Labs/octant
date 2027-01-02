import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { draftThreadModePresentation } from "@octant/domain";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import type { FirstRunHandoff } from "./firstRunHandoffModel";

export interface FirstRunMessageProps {
  readonly handoff: FirstRunHandoff;
  readonly text: string;
  /** The words came from a suggestion and are as it wrote them. */
  readonly suggested: boolean;
  readonly onWrite: (text: string) => void;
  readonly onSuggest: (text: string | undefined) => void;
  /** Enter goes on as the button in the foot does, a held key only once. */
  readonly onStart: () => void;
}

/**
 * The first message, open where setup ends: a person starts by writing. What
 * stands here goes with them into New thread's own box, and is sent from there.
 */
export function FirstRunMessage(props: FirstRunMessageProps) {
  const { handoff, suggested, text } = props;
  return (
    <div className="first-run__message">
      <div className="composer first-run__box">
        <OctantTextarea
          aria-label="First message"
          onChange={(event) => props.onWrite(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!event.repeat) props.onStart();
          }}
          placeholder={draftThreadModePresentation(handoff.mode).composerPlaceholder}
          rows={1}
          unstyled
          value={text}
        />
      </div>
      {/* A person's own words are never written over. */}
      {handoff.project === undefined || (text !== "" && !suggested) ? null : (
        <div
          aria-label={`First message for ${handoff.project.name}`}
          className="first-run__suggestions"
          role="group"
        >
          {taskSuggestions(handoff).map(({ label, prompt }) => (
            <OctantButton
              aria-pressed={text === prompt}
              key={label}
              onClick={() => props.onSuggest(text === prompt ? undefined : prompt)}
              type="button"
              variant="chip"
            >
              {label}
            </OctantButton>
          ))}
        </div>
      )}
    </div>
  );
}

function taskSuggestions(handoff: FirstRunHandoff) {
  if (handoff.mode === THREAD_ROUTE.folder)
    return [
      {
        label: "Explore the folder",
        prompt: "Summarize what is in this folder and explain which documents to read first.",
      },
      {
        label: "Find open questions",
        prompt: "Read the project notes and list open questions. Link each one to its source.",
      },
      {
        label: "Plan next steps",
        prompt:
          "Use the files in this folder to draft a short plan with priorities and dependencies.",
      },
    ];
  return [
    {
      label: "Map the codebase",
      prompt:
        "Map this codebase. Show the main entry points, how the parts fit together and which files to read first.",
    },
    {
      label: "Find test commands",
      prompt:
        "Read the project docs and configuration. Show how to run a focused test and the full suite without running either.",
    },
    handoff.project?.gitRemoteObserved
      ? {
          label: "Review recent changes",
          prompt:
            "Review this repository’s recent commits. Summarize what changed and point out any gaps in the tests.",
        }
      : {
          label: "Check setup",
          prompt:
            "Check the project’s setup instructions against its configuration. Flag missing steps without changing files.",
        },
  ];
}
