/**
 * The one command vocabulary shared by the `/` composer affordance and the
 * global command palette.
 *
 * A command is a *receipt of something the host already offers*, never a new
 * authority. Building one never grants anything: an `address` command hands the
 * composer the same reference a user could type by hand, and a `run` command
 * closes over the exact callback the ordinary mouse-driven control invokes. A
 * source that cannot answer on this host contributes no commands at all, so a
 * listed entry is always one the user could have reached another way.
 */

export type OctantCommandGroup =
  | "Needs you"
  | "Skills"
  | "Plugins"
  | "Connectors"
  | "Modes"
  | "Go to"
  | "Recent threads"
  | "This thread"
  | "Threads"
  | "Projects"
  | "Actions"
  | "Workspace"
  | "Settings"
  | "Provider commands"
  | "Artifacts"
  | "Prompts"
  | "Messages";

/**
 * `run` invokes the callback the equivalent visible control already uses.
 *
 * `address` writes a composer reference (for example `$skill-id`) into the
 * draft resolution path the composer already owns. It carries no selection of
 * its own: the host re-resolves the reference and decides whether it is
 * allowed, exactly as it does when the reference is typed.
 */
export type OctantCommandAction =
  | {
      readonly kind: "run";
      readonly run: () => void;
      /** Takes the words typed in the palette on, for the search they are the start of. */
      readonly search?: (query: string) => void;
    }
  | { readonly kind: "address"; readonly reference: string };

export interface OctantCommand {
  readonly id: string;
  readonly title: string;
  /**
   * Titles this command went by before, matched exactly as its title is. A
   * Settings page that took another in is still found by the old page's
   * command, typed whole ("Settings: GitHub") or by its name alone.
   */
  readonly formerTitles?: ReadonlyArray<string>;
  /**
   * The title a query is ranked against when it is not the one shown. A
   * Settings page shows its own name under the Settings heading but ranks as
   * "Settings: name" so the full command remains searchable.
   */
  readonly rankedTitle?: string;
  readonly group: OctantCommandGroup;
  /** Words shown beside the title. State is always spelled out, never coloured. */
  readonly detail?: string;
  /** Running the command allows what `detail` says, so its row wraps it and never cuts it. */
  readonly wholeDetail?: true;
  /** Shown where `detail` stands, and never searched: a saved text's first words. */
  readonly preview?: string;
  /** The Project whose mark stands before the title, on a thread's or a Project's own row. */
  readonly mark?: { readonly name: string; readonly projectId?: string };
  /** What a waiting row asks for, drawn as the mark the sidebar gives that wait. */
  readonly asks?: "approval" | "user-input";
  /** How long ago a thread last moved, at its row's end where other rows have their keys. */
  readonly age?: string;
  readonly keywords?: ReadonlyArray<string>;
  /** Shown but not chosen; `detail` then explains why. */
  readonly unavailable?: true;
  readonly action: OctantCommandAction;
}

/** The `/` token under the caret, or `undefined` when the affordance is closed. */
export interface SlashCommandToken {
  readonly query: string;
  readonly start: number;
  readonly end: number;
}

/** How many rows either surface will render for one query. */
const MAX_RESULTS = 60;

/**
 * Find the `/` token the caret is inside.
 *
 * The affordance belongs to the *start of the draft* only, and closes as soon
 * as whitespace separates the caret from the slash. That keeps it out of the
 * way of ordinary prose (`and/or`), and makes it structurally impossible for a
 * `#` thread mention and a `/` command to be open at the same time, because a
 * `#` glued to a preceding `/` is not a mention either.
 */
export function parseSlashCommandToken(
  draft: string,
  caretIndex: number | null,
): SlashCommandToken | undefined {
  if (caretIndex === null) return undefined;
  const caret = Math.max(0, Math.min(caretIndex, draft.length));
  if (caret < 1 || draft[0] !== "/") return undefined;
  const head = draft.slice(1, caret);
  if (/\s/.test(head)) return undefined;
  return { query: head, start: 0, end: caret };
}

/**
 * Find the `$` skill token the caret sits inside, at any word boundary.
 * Consumes the rest of the skill identifier after the caret (preserving
 * trailing punctuation and surrounding prose) so mid-token completion replaces
 * the whole token instead of leaving its suffix behind.
 */
export function parseSkillMentionToken(
  draft: string,
  caretIndex: number | null,
): SlashCommandToken | undefined {
  if (caretIndex === null) return undefined;
  const caret = Math.max(0, Math.min(caretIndex, draft.length));
  const before = draft.slice(0, caret);
  const sigil = before.lastIndexOf("$");
  if (sigil === -1) return undefined;
  const preceding = sigil === 0 ? "" : before.charAt(sigil - 1);
  if (preceding !== "" && !/\s/.test(preceding)) return undefined;
  const query = before.slice(sigil + 1);
  if (/\s/.test(query)) return undefined;
  const tail =
    draft
      .slice(caret)
      .match(/^[A-Za-z0-9:_.-]*/u)?.[0]
      ?.replace(/\.$/, "") ?? "";
  return { query, start: sigil, end: caret + tail.length };
}

/**
 * Remove the `/` or `$` token once its command or skill has been chosen,
 * leaving any prose the user had already typed after it untouched.
 */
export function applySlashCommandToken(
  draft: string,
  token: SlashCommandToken,
): { readonly draft: string; readonly caretIndex: number } {
  return {
    draft: `${draft.slice(0, token.start)}${draft.slice(token.end)}`,
    caretIndex: token.start,
  };
}

/**
 * Rank commands for a query: a title prefix beats a word start, which beats any
 * other match on the title, detail, group, or keywords. Ties keep the order the
 * caller built, so a host's own ordering survives.
 */
export function filterOctantCommands(
  commands: ReadonlyArray<OctantCommand>,
  query: string,
): ReadonlyArray<OctantCommand> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return commands.slice(0, MAX_RESULTS);
  const scored: Array<{ readonly command: OctantCommand; readonly rank: number }> = [];
  for (const command of commands) {
    const rank = scoreCommand(command, needle);
    if (rank !== undefined) scored.push({ command, rank });
  }
  return scored
    .map((entry, index) => ({ ...entry, index }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .slice(0, MAX_RESULTS)
    .map((entry) => entry.command);
}

/**
 * Name-only skill filter for mid-sentence `$` autocomplete so prose such as
 * `$50`, `$HOME`, or `$PATH` never opens the menu via description or provider
 * label matches.
 */
export function filterSkillCommands(
  commands: ReadonlyArray<OctantCommand>,
  query: string,
): ReadonlyArray<OctantCommand> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return commands.slice(0, MAX_RESULTS);
  const scored: Array<{ readonly command: OctantCommand; readonly rank: number }> = [];
  for (const command of commands) {
    const names = [
      (command.rankedTitle ?? command.title).replace(/^[/\$]/, ""),
      command.title.replace(/^[/\$]/, ""),
      ...(command.formerTitles ?? []).map((title) => title.replace(/^[/\$]/, "")),
    ];
    const ranks = names.flatMap((name) => scoreTitle(name, needle) ?? []);
    if (ranks.length > 0) scored.push({ command, rank: Math.min(...ranks) });
  }
  return scored
    .map((entry, index) => ({ ...entry, index }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .slice(0, MAX_RESULTS)
    .map((entry) => entry.command);
}

function scoreTitle(title: string, needle: string): number | undefined {
  const lowered = title.toLowerCase();
  if (lowered.startsWith(needle)) return 0;
  if (lowered.split(/\s+/).some((word) => word.startsWith(needle))) return 1;
  return lowered.includes(needle) ? 2 : undefined;
}

function scoreCommand(command: OctantCommand, needle: string): number | undefined {
  const titles = [command.rankedTitle ?? command.title, ...(command.formerTitles ?? [])];
  const titleRanks = titles.flatMap((title) => scoreTitle(title, needle) ?? []);
  if (titleRanks.length > 0) return Math.min(...titleRanks);
  const haystack = [...titles, command.detail ?? "", command.group, ...(command.keywords ?? [])]
    .join(" ")
    .toLowerCase();
  // A group is a heading. "work" alone should not match every Workspace command.
  const ownWords = [...titles, command.detail ?? "", ...(command.keywords ?? [])]
    .join(" ")
    .toLowerCase();
  if (ownWords.includes(needle)) return 3;
  // Multi-word queries match when every whitespace-delimited token appears
  // anywhere across title, detail, group, or keywords (for example "settings github").
  const tokens = needle.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length > 1) {
    if (titles.some((title) => tokens.every((token) => title.toLowerCase().includes(token)))) {
      return 2.5;
    }
    if (tokens.every((token) => haystack.includes(token))) {
      return 3.5;
    }
  }
  return undefined;
}

/** Group commands for display while preserving the ranked order within a group. */
export function groupOctantCommands(commands: ReadonlyArray<OctantCommand>): ReadonlyArray<{
  readonly group: OctantCommandGroup;
  readonly commands: ReadonlyArray<OctantCommand>;
}> {
  const order: Array<OctantCommandGroup> = [];
  const byGroup = new Map<OctantCommandGroup, Array<OctantCommand>>();
  for (const command of commands) {
    const existing = byGroup.get(command.group);
    if (existing === undefined) {
      order.push(command.group);
      byGroup.set(command.group, [command]);
    } else {
      existing.push(command);
    }
  }
  return order.map((group) => ({ group, commands: byGroup.get(group) ?? [] }));
}
