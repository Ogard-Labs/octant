/** One recipe in the writing-workflows skill: the file name it is saved as, and its source. */
export interface Recipe {
  readonly name: string;
  readonly source: string;
}

/** The recipes the skill ships, read from its text the way an agent copies them out. */
export function recipesOf(content: string): ReadonlyArray<Recipe> {
  return [
    ...content.matchAll(/^File: \.octant\/workflows\/([a-z0-9-]+)\.ts\n\n```ts\n([\s\S]*?)```/gm),
  ].flatMap((match) =>
    match[1] === undefined || match[2] === undefined ? [] : [{ name: match[1], source: match[2] }],
  );
}
