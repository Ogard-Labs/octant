/** The computer and its Project are one choice. Neither ID has a local fallback. */
export interface AgentDestination {
  readonly member: string;
  readonly projectId: string;
}

export interface SubagentModelTag {
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly reasoning?: string;
  readonly destination?: AgentDestination;
}

export type AgentMention =
  | ({ readonly kind: "model" } & SubagentModelTag)
  | {
      readonly kind: "provider";
      readonly providerInstanceId: string;
      readonly destination?: AgentDestination;
    }
  | { readonly kind: "computer"; readonly destination: AgentDestination };

export interface AgentMentionMatch {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly tag: AgentMention;
}

const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const REFERENCE = /@(model|provider|computer)\(([^()\r\n]+)\)/g;
const FIELDS =
  /^([^\s/(),]+)(?:\/([^\s(),]+))?(?:, ?reasoning=([A-Za-z0-9._-]+))?(?:, ?member=([\da-fA-F-]+))?(?:, ?project=([\da-fA-F-]+))?$/;

function reference(kind: string, body: string): AgentMention | undefined {
  const fields = FIELDS.exec(body);
  if (fields === null || fields[1] === undefined) return undefined;
  const [, id, modelId, reasoning, member, projectId] = fields;
  if (kind === "computer") {
    if (
      modelId !== undefined ||
      reasoning !== undefined ||
      member !== undefined ||
      projectId === undefined ||
      !GUID.test(id) ||
      !GUID.test(projectId)
    )
      return undefined;
    return { kind, destination: { member: id, projectId } };
  }
  let destination: AgentDestination | undefined;
  if (member !== undefined || projectId !== undefined) {
    if (
      member === undefined ||
      projectId === undefined ||
      !GUID.test(member) ||
      !GUID.test(projectId)
    )
      return undefined;
    destination = { member, projectId };
  }
  const provider = {
    providerInstanceId: id,
    ...(destination === undefined ? {} : { destination }),
  };
  if (kind === "provider") {
    return modelId === undefined && reasoning === undefined ? { kind, ...provider } : undefined;
  }
  if (modelId === undefined) return undefined;
  return { kind: "model", ...provider, modelId, ...(reasoning === undefined ? {} : { reasoning }) };
}

/**
 * Recognize complete references only. A malformed destination must never turn
 * into a local model chip. Keep the offsets in UTF-16 for both native and DOM
 * selection APIs. Checking the boundary here also works on engines without lookbehind.
 */
export function findAgentMentions(text: string): ReadonlyArray<AgentMentionMatch> {
  const matches: Array<AgentMentionMatch> = [];
  for (const match of text.matchAll(REFERENCE)) {
    const [whole, kind, body] = match;
    const start = match.index;
    if (kind === undefined || body === undefined || /[\w@.]/.test(text.charAt(start - 1))) continue;
    const tag = reference(kind, body);
    if (tag !== undefined) matches.push({ start, end: start + whole.length, text: whole, tag });
  }
  return matches;
}

/** Keep agent addresses out of plugin and tracker lookups, preserving offsets. */
export function maskAgentMentions(text: string, matches = findAgentMentions(text)): string {
  if (matches.length === 0) return text;
  const parts: string[] = [];
  let start = 0;
  for (const match of matches) {
    parts.push(text.slice(start, match.start), " ".repeat(match.end - match.start));
    start = match.end;
  }
  return parts.join("") + text.slice(start);
}

/** Plain text is the single copy, paste, queue and send representation. */
export function formatAgentMention(tag: AgentMention): string {
  if (tag.kind === "computer") {
    return `@computer(${tag.destination.member}, project=${tag.destination.projectId})`;
  }
  const where =
    tag.destination === undefined
      ? ""
      : `, member=${tag.destination.member}, project=${tag.destination.projectId}`;
  if (tag.kind === "provider") return `@provider(${tag.providerInstanceId}${where})`;
  const reasoning = tag.reasoning === undefined ? "" : `, reasoning=${tag.reasoning}`;
  return `@model(${tag.providerInstanceId}/${tag.modelId}${reasoning}${where})`;
}

/** The caret can sit midway through a name, just before sentence punctuation. */
export function atMentionTail(draft: string, caret: number): string {
  return (
    draft
      .slice(caret)
      .match(/^[^\s@,;!?()[\]{}]*/)?.[0]
      ?.replace(/\.$/, "") ?? ""
  );
}

/** Replace the active token or an existing chip without taking the next word. */
export function insertAgentMention(
  draft: string,
  range: { readonly start: number; readonly end: number },
  tag: AgentMention,
): { readonly draft: string; readonly caret: number } {
  return insertAtMentionText(draft, range, formatAgentMention(tag));
}

/** Keep following punctuation and the next word intact for both agents and paths. */
export function insertAtMentionText(
  draft: string,
  range: { readonly start: number; readonly end: number },
  text: string,
): { readonly draft: string; readonly caret: number } {
  const after = draft.slice(range.end);
  const punctuation = /^[.,;:!?)}\]]/.test(after);
  const spacer = punctuation || /^\s/.test(after) ? "" : " ";
  return {
    draft: `${draft.slice(0, range.start)}${text}${spacer}${after}`,
    caret: range.start + text.length + (punctuation ? 0 : 1),
  };
}
