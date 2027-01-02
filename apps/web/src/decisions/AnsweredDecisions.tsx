import { useState } from "react";
import { compactRelativeTimeLabel, absoluteTimeFormatter } from "../lib/relativeTime";
import { ToolPart } from "../surface/ToolParts";
import { OctantButton } from "../ui/base/OctantButton";
import type { ThreadAnswer } from "./threadAnswers";

/** Answers shown before "Show N more" brings the rest. */
const FIRST_ANSWERS = 8;

/** The thread's answers so far: what was asked, and under it what the person said. */
export function AnsweredDecisions(props: {
  readonly answers: ReadonlyArray<ThreadAnswer>;
  readonly now: number;
}) {
  const [all, setAll] = useState(false);
  if (props.answers.length === 0) return null;
  const shown = all ? props.answers : props.answers.slice(0, FIRST_ANSWERS);
  const more = props.answers.length - shown.length;
  return (
    <ToolPart count={props.answers.length} label="Answered">
      <ol className="tool-rows">
        {shown.map((answer) => (
          <li className="answered-decision" key={answer.id}>
            <p className="answered-decision__asked" title={answer.asked}>
              {answer.asked}
            </p>
            <time
              className="answered-decision__at"
              dateTime={answer.answeredAt}
              title={absoluteTimeFormatter.format(answer.answeredAt)}
            >
              {compactRelativeTimeLabel(answer.answeredAt, props.now)}
            </time>
            <p className="answered-decision__answer" title={answer.answer}>
              {answer.answer}
            </p>
          </li>
        ))}
      </ol>
      {more === 0 ? null : (
        <OctantButton
          className="answered-decision__more"
          onClick={() => setAll(true)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {`Show ${String(more)} more`}
        </OctantButton>
      )}
    </ToolPart>
  );
}
