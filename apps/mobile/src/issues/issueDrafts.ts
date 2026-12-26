/**
 * Comments begun and not posted, by issue. They stay while the app runs, so
 * turning a foldable or going back to the list does not lose the words.
 */
const drafts = new Map<string, string>();

export const issueDrafts = {
  read: (issueKey: string): string => drafts.get(issueKey) ?? "",
  keep: (issueKey: string, text: string) => {
    if (text === "") drafts.delete(issueKey);
    else drafts.set(issueKey, text);
  },
  clear: () => drafts.clear(),
};
