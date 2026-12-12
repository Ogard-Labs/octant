import type { ProviderToolAnswer } from "@octant/provider-sdk/driver";

export type ManagedToolAnswer = Pick<
  ProviderToolAnswer,
  "resultJson" | "isError" | "images" | "questionFiles"
>;

/** Return only the content to the runtime. Correlation stays on the host. */
export function managedToolAnswer(answer: ProviderToolAnswer): ManagedToolAnswer {
  return {
    resultJson: answer.resultJson,
    isError: answer.isError,
    ...(answer.images === undefined ? {} : { images: answer.images }),
    ...(answer.questionFiles === undefined ? {} : { questionFiles: answer.questionFiles }),
  };
}
