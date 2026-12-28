import { ComposerMark } from "../composer/ComposerMark";
import { ComposerPlace, ComposerServerPlace } from "../composer/ComposerPlace";
import { useCodeCheckout } from "../environment/CodeCheckoutContext";
import { GitBranch, GitPullRequest, Worktree } from "../ui/icons";

/**
 * Where a checkout thread runs, at the start of its strip. A local thread names its
 * branch, or its worktree, and opens the Environment panel, which holds its Git.
 * A thread in a server Project has no checkout this host reads: it names the
 * server and folder, and carries the Git tab and Create pull request itself.
 */
export function CodeCheckoutBar(props: {
  /** `alias:folder` of a thread in a server Project. */
  readonly serverLocation?: string | undefined;
  /** Opens the Git tab, whose Git runs on the server. */
  readonly onOpenServerGit?: (() => void) | undefined;
  readonly onCreatePullRequest?: (() => void) | undefined;
}) {
  const checkout = useCodeCheckout();
  if (props.serverLocation !== undefined) {
    return (
      <>
        <ComposerServerPlace location={props.serverLocation} />
        {props.onOpenServerGit === undefined ? null : (
          <ComposerMark
            icon={<GitBranch aria-hidden="true" size={16} />}
            name="Git"
            onPress={props.onOpenServerGit}
            title="Git on the server"
          />
        )}
        {props.onCreatePullRequest === undefined ? null : (
          <ComposerMark
            icon={<GitPullRequest aria-hidden="true" size={16} />}
            name="Create pull request"
            onPress={props.onCreatePullRequest}
          />
        )}
      </>
    );
  }
  if (checkout === undefined) return null;
  const { branch } = checkout;
  // A worktree is said by its glyph: its branch is what tells it from the others.
  const worktree = checkout.worktreeRoot !== checkout.repositoryRoot;
  return (
    <ComposerPlace
      group="branch"
      icon={
        worktree ? (
          <Worktree aria-hidden="true" size={16} />
        ) : (
          <GitBranch aria-hidden="true" size={16} />
        )
      }
      kind={worktree ? "Worktree on branch" : "Branch"}
      name={branch.kind === "named" ? branch.name : `Detached ${branch.oid.slice(0, 7)}`}
      title={checkout.worktreeRoot}
    />
  );
}
