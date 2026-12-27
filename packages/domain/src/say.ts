/**
 * How a finished label puts its phrases into words. English is written in the
 * label itself; a client that speaks another language passes its own, which
 * gets each phrase with its values apart.
 */
export type Say = (
  phrase: TemplateStringsArray,
  ...values: ReadonlyArray<string | number>
) => string;

export const inEnglish: Say = (phrase, ...values) =>
  phrase.reduce((words, part, index) => `${words}${String(values[index - 1])}${part}`);

/** The words and the date language of a label; English when absent. */
export interface LabelLanguage {
  readonly say?: Say;
  readonly locale?: string;
}
