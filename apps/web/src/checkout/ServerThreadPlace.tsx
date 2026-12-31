import { useRegisterComposerMenuAction } from "../composer/ComposerMenuActions";
import { ComposerServerPlace } from "../composer/ComposerPlace";
import { GitBranch, GitPullRequest } from "../ui/icons";

/**
 * What the message box of a thread in a server Project says and offers beside
 * every other thread's. This host reads no checkout of it, so its Environment
 * has no Git: the box names the server and folder, and the plus menu has the
 * server's Git and Create pull request.
 */
export function ServerThreadPlace(props: {
  /** `alias:folder` on the server. */
  readonly location: string;
  /** Opens the Git tab, whose Git runs on the server. */
  readonly onOpenGit?: (() => void) | undefined;
  readonly onCreatePullRequest?: (() => void) | undefined;
}) {
  useRegisterComposerMenuAction(
    "server-git",
    props.onOpenGit === undefined
      ? undefined
      : {
          about: "thread",
          icon: <GitBranch aria-hidden="true" size={16} />,
          label: "Git on the server",
          onSelect: props.onOpenGit,
        },
  );
  useRegisterComposerMenuAction(
    "server-pull-request",
    props.onCreatePullRequest === undefined
      ? undefined
      : {
          about: "thread",
          icon: <GitPullRequest aria-hidden="true" size={16} />,
          label: "Create pull request",
          onSelect: props.onCreatePullRequest,
        },
  );
  return <ComposerServerPlace location={props.location} />;
}
