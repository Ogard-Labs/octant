import type { ArtifactKind } from "@octant/contracts/artifact-library";
import type { ComposerArtifactCommandName } from "@octant/contracts/canvas-thread-artifact";

/** Octant's own artifact commands, in the order the `/` list offers them. */
export const COMPOSER_ARTIFACT_COMMAND_NAMES: ReadonlyArray<ComposerArtifactCommandName> = [
  "doc",
  "sheet",
  "deck",
  "design",
];

interface CommandMeaning {
  /** What the request a command becomes asks the agent to make. */
  readonly noun: string;
  /** The kinds of artifact the command opens, as the library reads them. */
  readonly kinds: ReadonlyArray<ArtifactKind>;
}

const MEANINGS: Readonly<Record<ComposerArtifactCommandName, CommandMeaning>> = {
  doc: { noun: "document", kinds: ["document"] },
  sheet: { noun: "sheet", kinds: ["spreadsheet"] },
  deck: { noun: "slide deck", kinds: ["deck"] },
  design: { noun: "design", kinds: ["design", "prototype"] },
};

/** A leading artifact command in a draft, and the words after it. */
export interface ComposerArtifactCommand {
  readonly name: ComposerArtifactCommandName;
  readonly words: string;
}

const LEADING_COMMAND = /^\s*\/([a-z]+)(?=\s|$)/u;

/**
 * The artifact command a draft starts with, if any: `/doc`, `/sheet`,
 * `/deck` or `/design` as its first word, exactly so written. Anything else,
 * a provider's own command included, is not one.
 */
export function readComposerArtifactCommand(draft: string): ComposerArtifactCommand | undefined {
  const match = LEADING_COMMAND.exec(draft);
  if (match === null) return undefined;
  const name = COMPOSER_ARTIFACT_COMMAND_NAMES.find((candidate) => candidate === match[1]);
  if (name === undefined) return undefined;
  return { name, words: draft.slice(match[0].length).trim() };
}

/**
 * The plain request a command becomes when it opens nothing: the agent is
 * asked to make the artifact, with the words after the command as what it is
 * for. No provider ever receives the command itself.
 */
export function composerArtifactRequest(command: ComposerArtifactCommand): string {
  const noun = MEANINGS[command.name].noun;
  return command.words === ""
    ? `Make a ${noun} in a new Canvas.`
    : `Make a ${noun} in a new Canvas: ${command.words}`;
}

/** What a command's row in the `/` list says it does. */
export function composerArtifactCommandDetail(name: ComposerArtifactCommandName): string {
  const noun = MEANINGS[name].noun;
  return `Open this thread's newest ${noun}, or add words to ask for a new one`;
}

/** Whether an artifact of this kind is one the command opens. */
export function composerArtifactCommandOpens(
  name: ComposerArtifactCommandName,
  kind: ArtifactKind,
): boolean {
  return MEANINGS[name].kinds.includes(kind);
}
