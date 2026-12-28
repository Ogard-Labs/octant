import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  mobileTextMessages,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { messageSenderOf } from "@octant/client-runtime/message-sender-words";
import { redactSecretsInValue } from "@octant/domain/secret-guard-policy";
import type { KeptThreadPage } from "../inbox/keptPages";
import { buildMobileThreadDeepLink } from "../notifications/deepLinks";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";

export interface ComposerInserts {
  readonly pairingKey: string;
  readonly demo: boolean;
  readonly restricted?: boolean;
  readonly transport: MobileRemoteTransport;
  readonly agentLabels?: ReadonlyMap<string, string> | undefined;
  readonly rememberAgentLabel?: (reference: string, shown: string) => void;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly thread?: { readonly id: string; readonly page: KeptThreadPage | undefined };
  readonly snippets: ReadonlyArray<string> | undefined;
  readonly changeSnippet: (original: string | undefined, next: string | undefined) => void;
}

export interface DraftSelection {
  readonly start: number;
  readonly end: number;
}

export function insertAtSelection(
  draft: string,
  selection: DraftSelection | undefined,
  text: string,
  fileMention = false,
) {
  const start = Math.max(0, Math.min(selection?.start ?? draft.length, draft.length));
  const end = Math.max(start, selection?.end ?? start);
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const prefix = /\S$/.test(before) && /^\S/.test(text) ? " " : "";
  // A caret still touching @path would immediately open autocomplete again.
  const suffix = fileMention ? !/^\s/.test(after) : /^[^\s,;:.!?)}\]]/.test(after);
  const through = before + prefix + text + (suffix ? " " : "");
  return { value: through + after, caret: through.length + (fileMention && !suffix ? 1 : 0) };
}

export function reusableText(text: string) {
  return text.trim().length > 0 && redactSecretsInValue(text) === text;
}

/**
 * Only the transcript already on screen, and only what the person wrote in it.
 * No history index or reads of other conversations.
 */
export function recentPrompts(page: KeptThreadPage | undefined): ReadonlyArray<string> {
  if (!page) return [];
  const prompts =
    page.mode === THREAD_ROUTE.text
      ? mobileTextMessages(page.view).flatMap(({ content, targets }) =>
          content.role === "user" && targets?.rewindPrompt !== undefined ? [content.body] : [],
        )
      : page.mode === THREAD_ROUTE.folder
        ? page.turns.flatMap((turn) =>
            turn.delivery || turn.externalInput || messageSenderOf(turn.sender, turn.prompt)
              ? []
              : [turn.prompt],
          )
        : page.conversation.turns.flatMap((turn) =>
            turn.delivery || messageSenderOf(turn.sender, turn.prompt) ? [] : [turn.prompt],
          );
  const recent = new Set<string>();
  for (const prompt of prompts.reverse()) {
    if (reusableText(prompt)) recent.add(prompt.trim());
    if (recent.size === 5) break;
  }
  return [...recent];
}

export function visiblePulls(
  rows: ReadonlyArray<MobileInboxRow>,
  hostId: string,
  untraced: ReadonlySet<string>,
  restricted: boolean,
) {
  type Link = Pick<
    NonNullable<MobileInboxRow["pullRequests"]>,
    "projectId" | "repositoryOwner" | "repositoryName" | "number"
  >;
  const identity = (pull: Link) =>
    JSON.stringify([pull.projectId, pull.repositoryOwner, pull.repositoryName, pull.number]);
  const allowed = new Set<string>();
  const privateLinks = new Set<string>();
  for (const row of rows) {
    const pull = row.pullRequests;
    if (row.hostId !== hostId || !pull?.projectId || !pull.repositoryOwner || !pull.repositoryName)
      continue;
    const links = untraced.has(`${row.mode}:${row.threadId}`) ? privateLinks : allowed;
    links.add(identity(pull));
  }
  return (
    pull: Link & { readonly linkedThreads: ReadonlyArray<{ readonly threadId: string }> },
  ) => {
    const key = identity(pull);
    if (restricted && !allowed.has(key)) return false;
    // The cached overview includes links beyond the first PR shown on each thread.
    if (pull.linkedThreads.length) {
      return pull.linkedThreads.some(
        ({ threadId }) => !untraced.has(`${THREAD_ROUTE.checkout}:${threadId}`),
      );
    }
    return !privateLinks.has(key) || allowed.has(key);
  };
}

export function threadReferences(
  rows: ReadonlyArray<MobileInboxRow>,
  hostId: string,
  current: string | undefined,
  untraced: ReadonlySet<string>,
) {
  return rows.flatMap((row) => {
    const id = `${row.mode}:${row.threadId}`;
    if (row.hostId !== hostId || id === current || untraced.has(id)) return [];
    return [{ label: formatScreenshotSafeLabel(row.title), text: buildMobileThreadDeepLink(row) }];
  });
}
