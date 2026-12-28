import { pullRequestStateMark, type PullRequestStateKind } from "./pullRequestState";

/**
 * A pull request's state at the head of its own page: its glyph and its word in
 * the state's ink, on a light tint of that ink. In a row the state has no fill;
 * here it is the page's first fact. A solid badge outshouted the title under it.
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
