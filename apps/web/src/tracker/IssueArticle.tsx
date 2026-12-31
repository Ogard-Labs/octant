import type { ReactNode, Ref } from "react";
import { Markdown } from "../markdown/Markdown";
import { PageSection } from "../surface/PageSection";
import type { WorkListState } from "../surface/WorkList";
import { OctantButton } from "../ui/base/OctantButton";
import { ExternalLink, SquarePen } from "../ui/icons";

export interface IssueArticleComment {
  readonly author: string;
  /** Already in words; empty where the tracker's own time could not be read. */
  readonly age: string;
  readonly exactTime?: string;
  readonly createdAt: string;
  readonly body: string;
  readonly truncated: boolean;
}

/**
 * One issue beside its list, whichever tracker it comes from: a bar with what
 * it is called and what a person can do with it, its subject, one line of
 * facts, then the words and the comments in one column.
 */
export function IssueArticle(props: {
  readonly ariaLabel: string;
  readonly state: WorkListState;
  /** What the tracker calls it: "example/fieldwork · number", "ENG-12". */
  readonly reference: string;
  readonly title: string;
  readonly facts: ReactNode;
  readonly labels?: ReadonlyArray<string>;
  readonly link: { readonly href: string; readonly label: string };
  /** What went wrong with the last read, over the words it left standing. */
  readonly notice?: ReactNode;
  readonly body: string;
  /** Said under a body the tracker cut. */
  readonly truncatedNote?: string | undefined;
  readonly comments: ReadonlyArray<IssueArticleComment>;
  readonly bodyRef?: Ref<HTMLDivElement>;
  readonly onStartThread?: (() => void) | undefined;
}) {
  const { Icon, label, tone, forgeState = tone } = props.state;
  const labels = props.labels ?? [];
  return (
    <article
      aria-label={props.ariaLabel}
      className="pr-detail github-issue-browser__detail"
      data-layout="issues"
    >
      <div className="pr-detail__bar">
        <p className="pr-detail__kicker">
          <span className="pr-state-pill" data-forge-state={forgeState}>
            <Icon aria-hidden="true" size={16} />
            {label}
          </span>
          <span className="oct-meta">{props.reference}</span>
        </p>
        {props.onStartThread === undefined ? null : (
          <div className="pr-detail__tools">
            <OctantButton onClick={props.onStartThread} type="button" variant="secondary">
              <SquarePen aria-hidden="true" size={16} />
              Start a thread
            </OctantButton>
          </div>
        )}
      </div>
      {props.notice}
      <div className="pr-detail__body oct-under-bar" data-tab="issue" ref={props.bodyRef}>
        <header className="pr-detail__head">
          <h1 className="oct-subject-title pr-detail__title">{props.title}</h1>
          <div className="pr-detail__facts">
            {props.facts}
            {labels.length === 0 ? null : (
              <ul aria-label="Labels" className="github-issue-browser__labels">
                {labels.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            )}
            <a className="pr-detail__ref" href={props.link.href} rel="noreferrer" target="_blank">
              {props.link.label}
              <ExternalLink aria-hidden="true" size={12} />
            </a>
          </div>
        </header>
        <div className="pr-detail__content">
          <div className="pr-detail__panel--prose">
            {props.body === "" ? (
              <p className="pr-detail__quiet" role="status">
                No description.
              </p>
            ) : (
              <Markdown body={props.body} className="pr-detail__prose" skipHtml />
            )}
            {props.truncatedNote === undefined ? null : (
              <p className="pr-detail__quiet" role="status">
                {props.truncatedNote}
              </p>
            )}
          </div>
          <div className="github-issue-browser__comments">
            <PageSection count={props.comments.length} label="Comments">
              {props.comments.length === 0 ? (
                <p className="pr-detail__quiet" role="status">
                  No comments.
                </p>
              ) : (
                <ol className="pr-detail__timeline pr-detail__panel--prose">
                  {props.comments.map((comment, index) => (
                    <li
                      className="pr-detail__timeline-item"
                      key={`${comment.author}-${comment.createdAt}-${String(index)}`}
                    >
                      <p className="pr-detail__who">
                        <span aria-hidden="true" className="pr-comment__avatar">
                          {[...comment.author][0]?.toUpperCase() ?? "?"}
                        </span>
                        <strong className="pr-comment__author">{comment.author}</strong>
                        <span className="oct-meta" title={comment.exactTime}>
                          {comment.age}
                        </span>
                      </p>
                      <Markdown body={comment.body} className="pr-detail__prose" skipHtml />
                      {comment.truncated ? (
                        <p className="pr-detail__quiet" role="status">
                          Comment truncated.
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </PageSection>
          </div>
        </div>
      </div>
    </article>
  );
}
