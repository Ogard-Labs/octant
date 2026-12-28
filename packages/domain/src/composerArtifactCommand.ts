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
    ? `Make a ${noun} in a new artifact.`
    : `Make a ${noun} in a new artifact: ${command.words}`;
}

/** What a command's row in the `/` list says it does. */
export function composerArtifactCommandDetail(name: ComposerArtifactCommandName): string {
  const noun = MEANINGS[name].noun;
  return `Open this thread's newest ${noun}, or add words to ask for a new one`;
}

/**
 * What a client and the host say when a bare command's artifact could not be
 * looked up: nothing is sent, so no provider receives the command, and the
 * person tries again.
 */
export function composerArtifactLookupFailure(name: ComposerArtifactCommandName): string {
  return `This thread's ${MEANINGS[name].noun} could not be looked up, so /${name} was not sent. Try again.`;
}

/** Whether an artifact of this kind is one the command opens. */
export function composerArtifactCommandOpens(
  name: ComposerArtifactCommandName,
  kind: ArtifactKind,
): boolean {
  return MEANINGS[name].kinds.includes(kind);
}

/** The newest artifact a thread holds of a command's kind, as the host read it. */
export interface ComposerArtifactFound {
  readonly canvasId: string;
  readonly title: string;
}

/**
 * What the host does with a message before any provider reads it. A message
 * that does not start with a command is sent as written, and one with words
 * after the command is sent as the request the command becomes. A bare
 * command opens the thread's own artifact in a window, so the host refuses
 * it where the thread has one, naming it, and sends the request where it has
 * none. When the thread's artifacts cannot be read, it refuses rather than
 * guess, so a provider never receives the command.
 */
export type ComposerArtifactAdmission =
  | { readonly kind: "send"; readonly prompt: string }
  | {
      readonly kind: "refused";
      readonly reason: "artifact-command";
      readonly command: ComposerArtifactCommandName;
      /** The artifact the command opens, when the thread has one. */
      readonly artifact?: ComposerArtifactFound;
      readonly message: string;
      /**
       * The request the command stands for, for a retry of a message the host
       * already admitted before the thread held the artifact.
       */
      readonly request: string;
    };

const TITLE_SHOWN_MAX = 120;

export function admitComposerArtifactPrompt(
  prompt: string,
  newest: (command: ComposerArtifactCommandName) => ComposerArtifactFound | undefined,
): ComposerArtifactAdmission {
  const command = readComposerArtifactCommand(prompt);
  if (command === undefined) return { kind: "send", prompt };
  const request = composerArtifactRequest(command);
  if (command.words === "") {
    const noun = MEANINGS[command.name].noun;
    let found: ComposerArtifactFound | undefined;
    try {
      found = newest(command.name);
    } catch {
      return {
        kind: "refused",
        reason: "artifact-command",
        command: command.name,
        message: composerArtifactLookupFailure(command.name),
        request,
      };
    }
    if (found !== undefined) {
      // Short enough for every client's refusal line, whatever the title.
      const title =
        found.title.length > TITLE_SHOWN_MAX
          ? `${found.title.slice(0, TITLE_SHOWN_MAX - 1).trimEnd()}…`
          : found.title;
      return {
        kind: "refused",
        reason: "artifact-command",
        command: command.name,
        artifact: found,
        message: `/${command.name} opens this thread's ${noun}, “${title}”, in a window on this computer. Add words after /${command.name} to ask for a new one.`,
        request,
      };
    }
  }
  return { kind: "send", prompt: request };
}
