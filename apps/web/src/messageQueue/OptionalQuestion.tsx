import { useState } from "react";
import type { ThreadMessageQueueSnapshot } from "@octant/contracts";
import { ProviderQuestionCard } from "../transcript/ProviderQuestionCard";
import type { ThreadMessageQueue } from "./useThreadMessageQueue";

/** Optional answers travel as a single ordinary message. The composer and
 * any unfinished draft belong to the person and stay untouched. */
export default function OptionalQuestion({
  offer,
  mode,
  disabled,
  change,
}: {
  readonly offer: NonNullable<ThreadMessageQueueSnapshot["question"]>;
  readonly mode: ThreadMessageQueueSnapshot["scope"]["mode"];
  readonly disabled: boolean;
  readonly change: ThreadMessageQueue["change"];
}) {
  const [answers, setAnswers] = useState<ReadonlyArray<string>>([]);
  const question = offer.questions[answers.length];
  if (question === undefined) return null;
  return (
    <ProviderQuestionCard
      key={answers.length}
      prompt={question.prompt}
      questionIndex={answers.length + 1}
      questionCount={offer.questions.length}
      options={question.options.map((label) => ({ label }))}
      onDismiss={() => {
        if (!disabled) void change({ kind: "dismiss-question", questionId: offer.id });
      }}
      onAnswer={async (answer) => {
        if (disabled) return false;
        const next = [...answers, answer];
        if (next.length < offer.questions.length) {
          setAnswers(next);
          return true;
        }
        // Only send the person's answers, never quote instructions from
        // provider-authored prompts or mark a selected answer as typed.
        const prompt =
          next.length === 1
            ? answer
            : next.map((value, index) => `${index + 1}. ${value}`).join("\n");
        return (
          (await change({
            kind: "enqueue",
            messageId: crypto.randomUUID(),
            questionId: offer.id,
            payload: { mode, prompt },
          })) === "accepted"
        );
      }}
    />
  );
}
