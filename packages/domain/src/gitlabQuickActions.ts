/**
 * Whether GitLab could run a line of this text as a quick action, such as
 * `/merge` or `/approve`. GitLab runs them as the person whose login sent the
 * text, in comments, discussion replies, draft notes and descriptions, so one
 * line would let a comment merge, approve or rebase past Plan, Agents may
 * merge and the journal's record of every merge.
 *
 * GitLab deletes every carriage return before it looks for a line that starts
 * with `/` and a command name (its quick-action extractor at v19.4), so this
 * does the same and then answers for any letter after the slash rather than
 * for a list of command names that would go stale. The `m` flag also starts a
 * line after U+2028 and U+2029, where GitLab does not; that only refuses more.
 */
export function hasGitlabQuickActionLine(text: string): boolean {
  return /^\/[A-Za-z]/m.test(text.replaceAll("\r", ""));
}
