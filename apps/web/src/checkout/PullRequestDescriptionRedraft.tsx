import { useState, type ReactNode } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { actionRefusalCopy } from "./ProjectPullRequestActions";
import type { ProjectPullRequestReviewPaneProps } from "./ProjectPullRequestReviewPane";
import { PullRequestMarkdown } from "./pullRequestMarkdown";

type Review = Pick<
  ProjectPullRequestReviewPaneProps,
  "detail" | "linkedThreads" | "forge" | "onAct" | "onRedraftDescription" | "onRefresh" | "layout"
>;
type DraftDescription = NonNullable<Review["onRedraftDescription"]>;
type Guard = { readonly expectedBodySha256: string } | { readonly expectedUpdatedAt: string };

export function PullRequestDescriptionRedraft({
  review,
  children,
}: {
  readonly review: Review;
  readonly children: ReactNode;
}) {
  const { detail, onRedraftDescription, onAct } = review;
  const opener = review.linkedThreads.find((thread) => thread.openedByPerson !== undefined);
  const guard =
    detail.bodySha256 !== undefined
      ? { expectedBodySha256: detail.bodySha256 }
      : detail.updatedAt !== undefined
        ? { expectedUpdatedAt: detail.updatedAt }
        : undefined;
  if (
    review.forge !== undefined ||
    !onRedraftDescription ||
    !onAct ||
    !opener?.openedByPerson ||
    !detail.headSha ||
    !guard ||
    (detail.pullRequestState !== "open" && detail.pullRequestState !== "draft")
  )
    return children;
  const { checkoutId } = opener.openedByPerson;
  const { baseBranch, headBranch, headSha } = detail;
  const scope = {
    threadId: opener.threadId,
    checkoutId,
    reviewedPullRequest: { baseBranch, headBranch, headSha },
  };
  return (
    <DescriptionEditor
      key={JSON.stringify([detail.url, scope])}
      act={onAct}
      current={detail.description}
      draftDescription={onRedraftDescription}
      guard={guard}
      prose={
        review.layout === "page" || review.layout === "side-panel"
          ? "pr-detail__prose"
          : "code-pr-review__prose"
      }
      refresh={review.onRefresh}
      scope={scope}
    >
      {children}
    </DescriptionEditor>
  );
}

type EditorState =
  | { readonly status: "idle" | "drafting" | "failed" | "replaced" }
  | {
      readonly status: "drafted" | "saving";
      readonly body: string;
      readonly current: string;
      readonly guard: Guard;
      readonly error?: string;
    };

function DescriptionEditor(props: {
  readonly children: ReactNode;
  readonly prose: string;
  readonly current: string;
  readonly guard: Guard;
  readonly scope: Parameters<DraftDescription>[0];
  readonly draftDescription: DraftDescription;
  readonly act: NonNullable<Review["onAct"]>;
  readonly refresh: Review["onRefresh"];
}) {
  const [state, setState] = useState<EditorState>({ status: "idle" });

  async function draft() {
    // A refresh during drafting or editing must not advance the write token.
    const { current, guard } = props;
    setState({ status: "drafting" });
    try {
      const result = await props.draftDescription(props.scope);
      if (result.kind === "git-draft-state" && result.state === "completed" && result.body) {
        setState({ status: "drafted", body: result.body, current, guard });
        return;
      }
    } catch {
      // A lost response offers the same retry as an unavailable provider.
    }
    setState({ status: "failed" });
  }

  async function replace() {
    if (state.status !== "drafted") return;
    setState({ ...state, status: "saving" });
    try {
      const outcome = await props.act({ kind: "edit", body: state.body, ...state.guard });
      if (outcome.status !== "done") {
        const error =
          outcome.status === "refused" && outcome.reason === "stale"
            ? "The description changed on GitHub since you opened it. Refresh, then redraft."
            : actionRefusalCopy(outcome);
        setState({ ...state, error });
        return;
      }
    } catch {
      setState({ ...state, error: "That did not go through. Try again." });
      return;
    }
    setState({ status: "replaced" });
    props.refresh?.();
  }

  if (state.status === "drafted" || state.status === "saving") {
    const saving = state.status === "saving";
    return (
      <div className="pr-redraft">
        <div className="pr-redraft__comparison">
          <div className="pr-redraft__column">
            <strong>Current</strong>
            {state.current.length === 0 ? (
              <span>No description provided.</span>
            ) : (
              <PullRequestMarkdown body={state.current} className={props.prose} />
            )}
          </div>
          <div className="pr-redraft__column">
            <label className="pr-redraft__column">
              <strong>Draft</strong>
              <OctantTextarea
                disabled={saving}
                onChange={(event) => setState({ ...state, body: event.currentTarget.value })}
                rows={10}
                value={state.body}
              />
            </label>
            {state.error ? <OctantAlert tone="warning">{state.error}</OctantAlert> : null}
            {/* Under the draft they act on, and quieter than the page's Merge. */}
            <div className="pr-redraft__actions">
              <OctantButton
                disabled={saving}
                onClick={() => void replace()}
                type="button"
                variant="secondary"
              >
                {saving ? "Replacing…" : "Replace description"}
              </OctantButton>
              <OctantButton
                disabled={saving}
                onClick={() => setState({ status: "idle" })}
                type="button"
                variant="ghost"
              >
                Cancel
              </OctantButton>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const drafting = state.status === "drafting";
  return (
    <>
      {props.children}
      <div className="pr-redraft">
        <div className="pr-redraft__actions">
          <OctantButton
            disabled={drafting}
            onClick={() => void draft()}
            size="sm"
            type="button"
            variant="secondary"
          >
            {drafting ? "Drafting…" : "Redraft description"}
          </OctantButton>
          <span>
            Asks this thread's model once. Nothing changes until you replace the description.
          </span>
        </div>
        {state.status === "failed" ? (
          <OctantAlert tone="warning">
            No description was drafted. Try again, or edit it on GitHub.
          </OctantAlert>
        ) : null}
        {state.status === "replaced" ? (
          <OctantAlert tone="success" layout="row">
            Replaced the description.
          </OctantAlert>
        ) : null}
      </div>
    </>
  );
}
