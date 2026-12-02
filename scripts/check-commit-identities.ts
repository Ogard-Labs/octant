/**
 * Commit identity gate.
 *
 * GitHub credits a commit to whichever account holds the address on its author
 * line, and a squash merge copies every other author on the pull request onto
 * `main` as a `Co-authored-by:` trailer. From there GitHub lists that account
 * among the repository's Contributors, and only rewriting `main` removes it.
 * In November 2026 a cloud session committed as `x <x@x>`. Two squash merges
 * carried that identity onto `main`, and GitHub credited an unrelated account
 * that had never touched the repository.
 *
 * So a pull request is refused while any of its commits names a placeholder
 * address as author, committer, or co-author. A placeholder address either has
 * no dotted domain (`x@x`, `root@localhost`), or sits at a domain reserved for
 * examples and testing (RFC 2606, RFC 6761) or for the local network (RFC 6762,
 * where git's guessed `user@host.local` identity lands). None of these reaches
 * the person who wrote the commit, so a commit carrying one is never credited
 * to them, and sometimes to a stranger.
 *
 * Input is the pull request's commit list as JSON Lines, one
 * `{ sha, author, committer, message }` object per commit, in the shape
 * `gh api repos/{repo}/pulls/{number}/commits` gives under `.commit`.
 */

export interface GitIdentity {
  readonly name: string;
  readonly email: string;
}

export interface PullRequestCommit {
  readonly sha: string;
  readonly author: GitIdentity;
  readonly committer: GitIdentity;
  readonly message: string;
}

export interface RefusedIdentity {
  readonly sha: string;
  readonly role: "author" | "committer" | "co-author";
  readonly identity: GitIdentity;
}

export type CommitList =
  | { readonly status: "read"; readonly commits: ReadonlyArray<PullRequestCommit> }
  | { readonly status: "unreadable"; readonly reason: string };

const RESERVED_TOP_LEVEL_DOMAINS: ReadonlySet<string> = new Set([
  "example",
  "invalid",
  "local",
  // Not reserved by an RFC, but the name many Linux hosts give themselves, so
  // git's guessed identity there ends in it.
  "localdomain",
  "localhost",
  "test",
]);

const RESERVED_DOMAINS: ReadonlySet<string> = new Set([
  "example.com",
  "example.net",
  "example.org",
]);

// The form GitHub reads a co-author from. A line that only mentions the
// trailer in prose has no `<address>` and credits nobody.
const CO_AUTHOR_TRAILER = /^[ \t]*co-authored-by:[ \t]*(.*?)[ \t]*<([^>]*)>[ \t]*$/gim;

export function isPlaceholderAddress(email: string): boolean {
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0) return true;
  const labels = address
    .slice(at + 1)
    .replace(/\.$/, "")
    .split(".");
  if (labels.length < 2 || labels.some((label) => label.length === 0)) return true;
  if (RESERVED_TOP_LEVEL_DOMAINS.has(labels.at(-1) ?? "")) return true;
  return RESERVED_DOMAINS.has(labels.slice(-2).join("."));
}

export function findRefusedIdentities(
  commits: ReadonlyArray<PullRequestCommit>,
): ReadonlyArray<RefusedIdentity> {
  const refused: RefusedIdentity[] = [];
  for (const commit of commits) {
    const named: ReadonlyArray<Omit<RefusedIdentity, "sha">> = [
      { role: "author", identity: commit.author },
      { role: "committer", identity: commit.committer },
      ...Array.from(commit.message.matchAll(CO_AUTHOR_TRAILER), (match) => ({
        role: "co-author" as const,
        identity: { name: match[1] ?? "", email: match[2] ?? "" },
      })),
    ];
    for (const entry of named) {
      if (isPlaceholderAddress(entry.identity.email)) refused.push({ sha: commit.sha, ...entry });
    }
  }
  return refused;
}

function readIdentity(value: unknown): GitIdentity | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { name, email } = value as Readonly<Record<string, unknown>>;
  return typeof name === "string" && typeof email === "string" ? { name, email } : undefined;
}

export function readCommitList(text: string): CommitList {
  const commits: PullRequestCommit[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return { status: "unreadable", reason: `not JSON: ${line.slice(0, 80)}` };
    }
    if (typeof value !== "object" || value === null) {
      return { status: "unreadable", reason: `not a commit: ${line.slice(0, 80)}` };
    }
    const { sha, author, committer, message } = value as Readonly<Record<string, unknown>>;
    const authorIdentity = readIdentity(author);
    const committerIdentity = readIdentity(committer);
    if (
      typeof sha !== "string" ||
      typeof message !== "string" ||
      authorIdentity === undefined ||
      committerIdentity === undefined
    ) {
      return { status: "unreadable", reason: `not a commit: ${line.slice(0, 80)}` };
    }
    commits.push({ sha, author: authorIdentity, committer: committerIdentity, message });
  }
  // A pull request always has a commit, so an empty list means the listing
  // failed, and passing it would wave every identity through.
  if (commits.length === 0) return { status: "unreadable", reason: "no commits were listed" };
  return { status: "read", commits };
}

async function main(): Promise<void> {
  const list = readCommitList(await Bun.stdin.text());
  if (list.status === "unreadable") {
    console.error(`Could not read the pull request's commits: ${list.reason}`);
    process.exitCode = 1;
    return;
  }
  const refused = findRefusedIdentities(list.commits);
  if (refused.length === 0) {
    console.log(`${list.commits.length} commit(s) name only real addresses.`);
    return;
  }
  for (const { sha, role, identity } of refused) {
    console.error(
      `${sha.slice(0, 9)} ${role} ${identity.name} <${identity.email}> is a placeholder address`,
    );
  }
  console.error(
    [
      "",
      "GitHub would credit these addresses to whichever account holds them, on main, for good.",
      "Set `git config user.name` and `user.email` to a real address (a GitHub noreply address works),",
      'then rewrite the commits, for example `git rebase --exec "git commit --amend --no-edit --reset-author" origin/main`,',
      "and remove placeholder Co-authored-by lines from their messages.",
    ].join("\n"),
  );
  process.exitCode = 1;
}

if (import.meta.main) await main();
