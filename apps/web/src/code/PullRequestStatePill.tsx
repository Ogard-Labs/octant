import { pullRequestStateMark, type PullRequestStateKind } from "./pullRequestState";

/**
 * A pull request's state: its glyph and its word in the state's ink, the same
 * in a list and at the head of a request's own page. The head once drew it as
 * a solid filled badge, the one filled pill on a page of plain facts, and it
 * outshouted the title under it.
 */
export function PullRequestStatePill(props: { readonly state: PullRequestStateKind }) {
  const { Icon, label, tone } = pullRequestStateMark(props.state);
  return (
    <span className="pr-state-pill" data-forge-state={tone} data-pr-state={tone}>
      <Icon aria-hidden="true" size={16} />
      {label}
    </span>
  );
}
