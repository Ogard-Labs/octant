import type { MobileProviderDirectoryEntry } from "@octant/client-runtime";
import { findAgentMentions, type AgentMention } from "@octant/domain/agent-mentions";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import type { DraftSelection } from "./composerInserts";
import { t } from "../language/translate";

interface MentionNames {
  readonly model?: string;
  readonly provider?: string;
  readonly computer?: string;
  readonly project?: string;
}

const shortId = (kind: string, id: string) => kind + " …" + id.slice(-6);

/** A provider may use a bare identifier as its model's only advertised label. */
export function agentMentionName(name: string, maxLength = 120): string {
  return formatScreenshotSafeLabel(name, maxLength).replace(
    /\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi,
    (id) => "…" + id.slice(-6),
  );
}

function localNames(
  tag: AgentMention,
  directory?: readonly MobileProviderDirectoryEntry[],
): MentionNames {
  // A local provider with the same ID is never a label for another computer.
  if (tag.kind === "computer" || tag.destination) return {};
  const provider = directory?.find((entry) => entry.providerInstanceId === tag.providerInstanceId);
  if (!provider) return {};
  const model =
    tag.kind === "model"
      ? provider.models.find((entry) => entry.modelId === tag.modelId)
      : undefined;
  return { provider: provider.displayName, ...(model ? { model: model.displayName } : {}) };
}

/** A restored draft can be opened offline, without querying a linked computer. */
export function agentMentionLabel(tag: AgentMention, names: MentionNames = {}): string {
  const parts: string[] = [];
  if (tag.kind === "model") parts.push(names.model ?? tag.modelId);
  if (tag.kind !== "computer") {
    parts.push(names.provider ?? shortId(t("Provider"), tag.providerInstanceId));
  }
  if (tag.kind === "model" && tag.reasoning) parts.push(tag.reasoning);
  if (tag.destination) {
    const computer = names.computer ?? shortId(t("Computer"), tag.destination.member);
    const project = names.project ?? shortId(t("Project"), tag.destination.projectId);
    parts.push(computer + " / " + project);
  }
  return "@[" + parts.map((part) => agentMentionName(part, 64)).join(" · ") + "]";
}

interface Span {
  readonly draft: DraftSelection;
  readonly shown: DraftSelection;
}

function convert(spans: readonly Span[], from: keyof Span, range: DraftSelection): DraftSelection {
  const to = from === "draft" ? "shown" : "draft";
  function offset(position: number, roundUp: boolean) {
    let delta = 0;
    for (const span of spans) {
      if (position <= span[from].start) break;
      if (position < span[from].end) return roundUp ? span[to].end : span[to].start;
      delta = span[to].end - span[from].end;
    }
    return position + delta;
  }
  return { start: offset(range.start, range.start === range.end), end: offset(range.end, true) };
}

/** Prefer a known selection over guessing between two identical visible names. */
function changedRange(before: string, next: string, selected?: DraftSelection) {
  if (selected && selected.start !== selected.end) {
    const left = before.slice(0, selected.start);
    const right = before.slice(selected.end);
    if (
      next.length >= left.length + right.length &&
      next.startsWith(left) &&
      next.endsWith(right)
    ) {
      return selected;
    }
  }
  let start = 0;
  while (start < before.length && before[start] === next[start]) start++;
  let tail = 0;
  while (
    tail < Math.min(before.length, next.length) - start &&
    before[before.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++;
  return { start, end: before.length - tail };
}

/**
 * Native multiline fields report the whole new string, without rich text spans.
 * Keep one canonical draft and project its UTF-16 offsets for display only. A
 * partial edit removes the entire reference, never leaving a hidden binding.
 */
export function agentMentionDraft(
  draft: string,
  labels?: ReadonlyMap<string, string>,
  directory?: readonly MobileProviderDirectoryEntry[],
) {
  const spans: Span[] = [];
  let shown = "";
  let last = 0;
  for (const match of findAgentMentions(draft)) {
    shown += draft.slice(last, match.start);
    const start = shown.length;
    shown +=
      labels?.get(match.text) ?? agentMentionLabel(match.tag, localNames(match.tag, directory));
    spans.push({ draft: match, shown: { start, end: shown.length } });
    last = match.end;
  }
  shown += draft.slice(last);
  const toShown = (range: DraftSelection) => convert(spans, "draft", range);
  const fromShown = (range: DraftSelection) => convert(spans, "shown", range);
  return {
    shown,
    toShown,
    fromShown,
    touchesTag: (caret: number) =>
      spans.some(({ draft }) => caret > draft.start && caret <= draft.end),
    /** Native selection Copy only sees the label. Explicitly copy its real address. */
    copySelection(selection: DraftSelection) {
      const { start, end } = selection;
      const tag = spans.find(
        ({ draft }) => end > draft.start && (start < draft.end || end === draft.end),
      );
      if (!tag) return undefined;
      const range = start === end ? tag.draft : selection;
      return draft.slice(range.start, range.end);
    },
    input(next: string, selection?: DraftSelection): { value: string; caret?: number } {
      if (!spans.length && !next.includes("@")) return { value: next };
      if (next === shown) return { value: draft };
      const change = changedRange(shown, next, selection && toShown(selection));
      let { start, end } = fromShown(change);
      // A zero-length insertion inside a reference is still an edit to it.
      for (const span of spans) {
        if (change.start > span.shown.start && change.start < span.shown.end)
          start = span.draft.start;
      }
      const inserted = next.slice(change.start, next.length - (shown.length - change.end));
      let before = draft.slice(0, start) + inserted;
      // Keep a word boundary before the next intact reference.
      if (/[\w@.]$/.test(before) && spans.some((span) => span.draft.start === end)) before += " ";
      const value = before + draft.slice(end);
      const visible = toShown({ start, end });
      return visible.start !== change.start ||
        visible.end !== change.end ||
        findAgentMentions(inserted).length > 0 ||
        before.length !== start + inserted.length
        ? { value, caret: before.length }
        : { value };
    },
  };
}
