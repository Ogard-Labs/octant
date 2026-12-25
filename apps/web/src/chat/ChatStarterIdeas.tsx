import { useContext } from "react";
import { StartSuggestionChip } from "../composer/StartSuggestionChip";
import { ComposerOnHomeContext } from "../home/homeComposerSlot";
import { Compass, GraduationCap, ListChecks, Pencil } from "../ui/icons";

const starterIdeas = [
  {
    label: "Write",
    prompt: "Draft something clear and concise, then help me refine it.",
    icon: Pencil,
  },
  {
    label: "Learn",
    prompt: "Explain a concept clearly, then check my understanding.",
    icon: GraduationCap,
  },
  {
    label: "Plan",
    prompt: "Turn this goal into a practical plan with clear next steps.",
    icon: ListChecks,
  },
  {
    label: "Explore",
    prompt: "Help me explore the options, tradeoffs, and open questions.",
    icon: Compass,
  },
] as const;

/**
 * Chat's starter ideas, on Chat's start and on every new chat, whether or not
 * Chat has threads yet. They once stood on home only, and later only until a
 * first thread existed, so the row came and went under the composer (seen
 * 2026-11-16). Choosing one fills the composer and sends nothing. Home has the
 * person's work under its composer instead.
 */
export function ChatStarterIdeas(props: {
  readonly disabled: boolean;
  readonly onChoose: (prompt: string) => void;
}) {
  if (useContext(ComposerOnHomeContext)) return null;
  return (
    <div aria-label="Starter ideas" className="start-suggestions" role="group">
      {starterIdeas.map((idea) => {
        const Icon = idea.icon;
        return (
          <StartSuggestionChip
            disabled={props.disabled}
            key={idea.label}
            onClick={() => props.onChoose(idea.prompt)}
          >
            <Icon aria-hidden="true" size={16} />
            {idea.label}
          </StartSuggestionChip>
        );
      })}
    </div>
  );
}
