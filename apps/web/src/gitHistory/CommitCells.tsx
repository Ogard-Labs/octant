import type { GitHistoryCommit, GitHistoryPage } from "@octant/contracts/git-history";
import { interfaceLocale } from "../theme/interfaceLocale";
import { GitBranch } from "../ui/icons";
import { absoluteTimeFormatter } from "../lib/relativeTime";

/**
 * One commit as a line of a list: its subject, the branches and tags on it,
 * then who, when and its number in columns. History and Local commits draw the
 * same line.
 */
export function CommitCells(props: {
  readonly commit: GitHistoryCommit;
  readonly refs?: GitHistoryPage["refs"];
}) {
  const { commit } = props;
  return (
    <span className="git-history__cells">
      <span className="git-history__commit-name">
        <span className="git-history__commit-subject">{commit.subject}</span>
        {(props.refs ?? []).map((ref) => (
          <span className="git-history__ref" key={ref.name} title={ref.name}>
            {ref.kind === "tag" ? null : <GitBranch aria-hidden="true" size={16} />}
            <span>{ref.name.replace(/^refs\/(heads|remotes|tags)\//, "")}</span>
          </span>
        ))}
      </span>
      <span className="git-history__author" title={commit.author}>
        {commit.author}
      </span>
      <time
        className="git-history__date"
        dateTime={commit.authoredAt}
        title={absoluteTimeFormatter.format(commit.authoredAt)}
      >
        {new Date(commit.authoredAt).toLocaleDateString(interfaceLocale, {
          month: "short",
          day: "numeric",
        })}
      </time>
      <span className="git-history__sha">{commit.oid.slice(0, 7)}</span>
    </span>
  );
}
