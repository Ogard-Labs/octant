// These section and row IDs can still arrive from a saved link or another
// computer. Only translate the entries that moved with the thread settings.
export const PUBLISHED_THREAD_PAGES = {
  textDefaults: "chat",
  folderDefaults: "work",
  instructions: "chat-work",
  threads: "code",
} as const;

const rows = [
  ["code-default-access", "checkout-default-access"],
  ["code-auto-reviewer", "checkout-auto-reviewer"],
  ["code-strict", "checkout-strict"],
  ["code-default-model", "checkout-default-model"],
  ["code-require-git", "checkout-require-git"],
  ["code-restart-continuation", "checkout-restart-continuation"],
  ["next-message-suggestions-code", "next-message-suggestions-checkout"],
  ["enable-chat", "enable-text-threads"],
  ["enable-work", "enable-folder-threads"],
  ["next-message-suggestions-chat", "next-message-suggestions-text"],
  ["next-message-suggestions-work", "next-message-suggestions-folder"],
  ["chat-default-model", "text-default-model"],
  ["chat-fallback-model", "text-fallback-model"],
  ["chat-personality", "text-personality"],
  ["chat-research-enabled", "text-research-enabled"],
  ["chat-research-backend", "text-research-backend"],
  ["chat-searxng-url", "text-searxng-url"],
  ["chat-restart-continuation", "text-restart-continuation"],
  ["work-default-model", "folder-default-model"],
  ["work-default-access", "folder-default-access"],
  ["work-auto-reviewer", "folder-auto-reviewer"],
  ["work-strict", "folder-strict"],
  ["work-restart-continuation", "folder-restart-continuation"],
] as const;

const currentRows: ReadonlyMap<string, string> = new Map(rows);
const publishedRows: ReadonlyMap<string, string> = new Map(
  rows.map(([old, current]) => [current, old]),
);

export function currentThreadSetting(setting: string): string {
  if (setting === "work-full-access-sandbox") return "folder-strict";
  if (setting === "code-full-access-sandbox") return "checkout-strict";
  return currentRows.get(setting) ?? setting;
}

export function publishedThreadSetting(setting: string): string {
  return publishedRows.get(setting) ?? setting;
}
