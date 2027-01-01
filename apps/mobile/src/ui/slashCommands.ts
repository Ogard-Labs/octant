import type { ProviderMention, ProviderSlashCommand } from "@octant/contracts";

const MAX_SUGGESTIONS = 12;

export interface MobileSkillToken {
  readonly query: string;
  readonly start: number;
  readonly end: number;
}

export interface MobileComposerSuggestion {
  readonly key: string;
  readonly kind: "command" | "skill";
  readonly name: string;
  readonly insertText: string;
  readonly description?: string;
  readonly argumentHint?: string;
  readonly scope?: "account" | "project";
}

/**
 * The name being typed when the whole message so far is a `/` and a name with
 * no space yet. A command anywhere else in a message is plain text to the
 * provider, so nothing is offered there.
 */
export function slashCommandQuery(text: string): string | undefined {
  if (!text.startsWith("/")) return undefined;
  const typed = text.slice(1);
  return /\s/.test(typed) ? undefined : typed;
}

/**
 * Active `$` skill token at any word boundary for mid-sentence skill
 * autocomplete. Consumes the remaining skill identifier after the caret
 * (preserving trailing punctuation and prose) so mid-token completion replaces
 * the whole token.
 */
export function skillMentionToken(
  text: string,
  caretIndex?: number | undefined,
): MobileSkillToken | undefined {
  const caret =
    caretIndex === undefined ? text.length : Math.max(0, Math.min(caretIndex, text.length));
  const before = text.slice(0, caret);
  const sigil = before.lastIndexOf("$");
  if (sigil === -1) return undefined;
  const preceding = sigil === 0 ? "" : before.charAt(sigil - 1);
  if (preceding !== "" && !/\s/.test(preceding)) return undefined;
  const query = before.slice(sigil + 1);
  if (/\s/.test(query)) return undefined;
  const tail =
    text
      .slice(caret)
      .match(/^[A-Za-z0-9:_.-]*/u)?.[0]
      ?.replace(/\.$/, "") ?? "";
  return { query, start: sigil, end: caret + tail.length };
}

/** Names starting with the query first, then names containing it, at most eight. */
export function matchingSlashCommands(
  commands: ReadonlyArray<ProviderSlashCommand>,
  query: string,
): ReadonlyArray<ProviderSlashCommand> {
  const needle = query.toLowerCase();
  const starts: ProviderSlashCommand[] = [];
  const contains: ProviderSlashCommand[] = [];
  for (const command of commands) {
    const name = command.name.toLowerCase();
    if (name.startsWith(needle)) starts.push(command);
    else if (name.includes(needle)) contains.push(command);
  }
  return [...starts, ...contains].slice(0, 8);
}

/**
 * Matches provider skills (and slash commands when triggered by `/`), keeping
 * prefix matches ahead of substring matches and deduplicating `/` skills from
 * slash commands.
 */
export function matchingComposerCommandsAndSkills(input: {
  readonly commands: ReadonlyArray<ProviderSlashCommand> | undefined;
  readonly mentions: ReadonlyArray<ProviderMention> | undefined;
  readonly query: string;
  readonly trigger: "slash" | "skill";
}): ReadonlyArray<MobileComposerSuggestion> {
  const skills = (input.mentions ?? []).filter((mention) => mention.kind === "skill");
  const skillSlashNames = new Set(
    skills.filter((skill) => skill.invocation === "/").map((skill) => skill.name.toLowerCase()),
  );
  const all: Array<MobileComposerSuggestion> = [];
  for (const skill of skills) {
    const sigil = skill.invocation ?? "$";
    all.push({
      key: `skill:${skill.name}`,
      kind: "skill",
      name: `${sigil}${skill.name}`,
      insertText: `${sigil}${skill.name} `,
      ...(skill.description === undefined ? {} : { description: skill.description }),
      ...(skill.scope === undefined ? {} : { scope: skill.scope }),
    });
  }
  if (input.trigger === "slash") {
    for (const command of input.commands ?? []) {
      if (skillSlashNames.has(command.name.toLowerCase())) continue;
      all.push({
        key: `command:${command.name}`,
        kind: "command",
        name: `/${command.name}`,
        insertText: `/${command.name} `,
        ...(command.description === undefined ? {} : { description: command.description }),
        ...(command.argumentHint === undefined ? {} : { argumentHint: command.argumentHint }),
      });
    }
  }
  const needle = input.query.toLowerCase();
  const starts: MobileComposerSuggestion[] = [];
  const contains: MobileComposerSuggestion[] = [];
  for (const item of all) {
    const bare = item.name.slice(1).toLowerCase();
    if (bare.startsWith(needle)) starts.push(item);
    else if (bare.includes(needle)) contains.push(item);
  }
  return [...starts, ...contains].slice(0, MAX_SUGGESTIONS);
}
