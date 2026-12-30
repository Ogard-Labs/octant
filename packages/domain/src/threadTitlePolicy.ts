/** The most of a first message a thread is named with. */
const MAX_PROMPT_TITLE_LENGTH = 120;

/**
 * What a thread is called until someone or something names it: its first
 * message on one line. It is kept whole up to a generous length, since the
 * places that show it cut it to the room they have, and one cut short here
 * stays short where there is room. A longer message ends at a word.
 */
export function promptTitle(prompt: string): string {
  const line = prompt.replace(/\s+/g, " ").trim();
  if (line.length <= MAX_PROMPT_TITLE_LENGTH) return line;
  const kept = line.slice(0, MAX_PROMPT_TITLE_LENGTH - 1);
  const lastSpace = kept.lastIndexOf(" ");
  return `${(lastSpace > MAX_PROMPT_TITLE_LENGTH / 2 ? kept.slice(0, lastSpace) : kept).trimEnd()}…`;
}

/** The shorter form the desktop gave before, still the name of threads started then. */
export function earlierPromptTitle(prompt: string): string {
  return prompt.length > 60 ? `${prompt.slice(0, 57)}…` : prompt;
}
