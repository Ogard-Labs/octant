import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "./pull-request-reference.css";
import type {
  CodeProjectPullRequestRow,
  ThreadId,
  ProjectId,
  ProjectSummary,
  ThreadBoardPullRequestChecksSummary,
  ThreadBoardPullRequestIdentity,
  ThreadBoardPullRequestReviewSummary,
  ThreadBoardPullRequestState,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import { recognizePullRequestTextReferences } from "@octant/domain";
import { createContext, Fragment, useContext, type ReactNode } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantPreviewCard } from "../ui/base/OctantPreviewCard";
import { INLINE_REFERENCE_CLASS, InlineReferenceFace } from "../ui/InlineReference";
import { PullRequestContextMenu, usePullRequestActions } from "./PullRequestActionsMenu";
import { pullRequestRowStateMark, pullRequestStateMark } from "./pullRequestState";
import { PullRequestStatePill } from "./PullRequestStatePill";

/**
 * Facts already held in this window about one pull request. Used to render
 * inline chips and hover cards in thread text with zero network reads.
 */
export interface HeldPullRequestFact {
  readonly identity: ThreadBoardPullRequestIdentity;
  readonly title?: string;
  readonly state: ThreadBoardPullRequestState;
  readonly checks?: ThreadBoardPullRequestChecksSummary;
  readonly review?: ThreadBoardPullRequestReviewSummary;
  readonly updatedAt?: string;
}

export interface PullRequestCatalog {
  /** Lowercase `owner/name` -> active checkout Project id. */
  readonly connectedRepositories: ReadonlyMap<string, ProjectId>;
  /** Lowercase `owner/name#number` -> locally held pull request facts. */
  readonly entriesByKey: ReadonlyMap<string, HeldPullRequestFact>;
  /** `${projectId}:${number}` -> locally held pull request facts. */
  readonly entriesByProjectNumber: ReadonlyMap<string, HeldPullRequestFact>;
  /** Precomputed lookup sets so Markdown prose rendering allocates zero Sets per node. */
  readonly connectedRepositoryKeys?: ReadonlySet<string>;
  readonly knownQualifiedKeys?: ReadonlySet<string>;
  readonly knownNumbersByProject?: ReadonlyMap<string, ReadonlySet<number>>;
}

export interface PullRequestThreadScope {
  readonly threadId: ThreadId;
  readonly projectId?: ProjectId;
  /** Lowercase `owner/name#number` keys currently linked to this thread. */
  readonly linkedKeys: ReadonlySet<string>;
}

export const PullRequestCatalogContext = createContext<PullRequestCatalog | undefined>(undefined);
export const PullRequestThreadScopeContext = createContext<PullRequestThreadScope | undefined>(
  undefined,
);

export function usePullRequestCatalog(): PullRequestCatalog | undefined {
  return useContext(PullRequestCatalogContext);
}

export function usePullRequestThreadScope(): PullRequestThreadScope | undefined {
  return useContext(PullRequestThreadScopeContext);
}

export function pullRequestCatalogKey(owner: string, name: string, number: number): string {
  return `${owner}/${name}#${String(number)}`.toLowerCase();
}

export function pullRequestProjectNumberKey(projectId: ProjectId, number: number): string {
  return `${String(projectId)}:${String(number)}`;
}

/**
 * Builds the zero-network pull request lookup table from active checkout Projects,
 * the cached Pull requests list snapshot, and navigation summaries already in
 * memory. Never calls GitHub.
 */
export function buildPullRequestCatalog(input: {
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly rows?: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly threadSummaries?: ReadonlyArray<ThreadBoardPullRequestSummaries | undefined>;
}): PullRequestCatalog {
  const connectedRepositories = new Map<string, ProjectId>();
  const entriesByKey = new Map<string, HeldPullRequestFact>();
  const entriesByProjectNumber = new Map<string, HeldPullRequestFact>();

  for (const project of input.projects) {
    if (
      project.type === THREAD_ROUTE.checkout &&
      project.lifecycle === "active" &&
      project.connectedRepository !== undefined
    ) {
      const repoKey =
        `${project.connectedRepository.owner}/${project.connectedRepository.repository}`.toLowerCase();
      if (!connectedRepositories.has(repoKey)) connectedRepositories.set(repoKey, project.id);
    }
  }

  const record = (fact: HeldPullRequestFact) => {
    const repoKey =
      `${fact.identity.repositoryOwner}/${fact.identity.repositoryName}`.toLowerCase();
    if (!connectedRepositories.has(repoKey)) {
      connectedRepositories.set(repoKey, fact.identity.projectId);
    }
    const key = pullRequestCatalogKey(
      fact.identity.repositoryOwner,
      fact.identity.repositoryName,
      fact.identity.number,
    );
    const existing = entriesByKey.get(key);
    const merged: HeldPullRequestFact =
      existing === undefined
        ? fact
        : {
            identity: fact.identity,
            state: fact.state === "unknown" ? existing.state : fact.state,
            ...(fact.title !== undefined
              ? { title: fact.title }
              : existing.title !== undefined
                ? { title: existing.title }
                : {}),
            ...(fact.checks !== undefined && fact.checks !== "unknown"
              ? { checks: fact.checks }
              : existing.checks !== undefined
                ? { checks: existing.checks }
                : {}),
            ...(fact.review !== undefined && fact.review !== "unknown"
              ? { review: fact.review }
              : existing.review !== undefined
                ? { review: existing.review }
                : {}),
            ...(fact.updatedAt !== undefined
              ? { updatedAt: fact.updatedAt }
              : existing.updatedAt !== undefined
                ? { updatedAt: existing.updatedAt }
                : {}),
          };
    entriesByKey.set(key, merged);
    entriesByProjectNumber.set(
      pullRequestProjectNumberKey(fact.identity.projectId, fact.identity.number),
      merged,
    );
  };

  for (const summaries of input.threadSummaries ?? []) {
    if (summaries === undefined) continue;
    for (const item of summaries.items) {
      record({
        identity: item.identity,
        title: item.title,
        state: item.state,
        checks: item.checks,
        review: item.review,
      });
    }
  }

  for (const row of input.rows ?? []) {
    // A GitLab merge request is not a reference thread text can name yet.
    if (row.forge) continue;
    record({
      identity: {
        projectId: row.projectId,
        repositoryOwner: row.repositoryOwner,
        repositoryName: row.repositoryName,
        number: row.number,
      },
      title: row.title,
      state: pullRequestRowStateMark(row).tone,
      checks: row.checks,
      review: row.review,
      updatedAt: row.updatedAt,
    });
  }

  const knownNumbersByProject = new Map<string, Set<number>>();
  for (const fact of entriesByProjectNumber.values()) {
    const projectKey = String(fact.identity.projectId);
    let numbers = knownNumbersByProject.get(projectKey);
    if (numbers === undefined) {
      numbers = new Set<number>();
      knownNumbersByProject.set(projectKey, numbers);
    }
    numbers.add(fact.identity.number);
  }

  return {
    connectedRepositories,
    entriesByKey,
    entriesByProjectNumber,
    connectedRepositoryKeys: new Set(connectedRepositories.keys()),
    knownQualifiedKeys: new Set(entriesByKey.keys()),
    knownNumbersByProject,
  };
}

function checksCopy(
  state: ThreadBoardPullRequestState,
  checks: ThreadBoardPullRequestChecksSummary | undefined,
): string | undefined {
  if (state !== "open" && state !== "draft") return undefined;
  switch (checks) {
    case "passing":
      return "Passing";
    case "failing":
      return "Failing";
    case "pending":
      return "Running";
    default:
      return undefined;
  }
}

function reviewCopy(
  state: ThreadBoardPullRequestState,
  review: ThreadBoardPullRequestReviewSummary | undefined,
): string | undefined {
  if (state !== "open" && state !== "draft") return undefined;
  switch (review) {
    case "approved":
      return "Approved";
    case "changes-requested":
      return "Changes requested";
    case "pending":
      return "Pending";
    case "none":
      return "None";
    default:
      return undefined;
  }
}

export interface PullRequestReferenceChipProps {
  readonly fact: HeldPullRequestFact;
  /** Text rendered inside the chip beside the state glyph (e.g. `#42`). */
  readonly label: ReactNode;
}

/**
 * Inline pull request chip for rendered thread prose: state glyph + number,
 * hover preview card from held data only, click to open in side panel, and the
 * shared right-click menu. Never triggers a network read or links a PR.
 */
export function PullRequestReferenceChip(props: PullRequestReferenceChipProps) {
  const actions = usePullRequestActions();
  const threadScope = usePullRequestThreadScope();
  const { fact } = props;
  const { identity } = fact;
  const mark = pullRequestStateMark(fact.state);
  const key = pullRequestCatalogKey(
    identity.repositoryOwner,
    identity.repositoryName,
    identity.number,
  );
  const linkedToThread = threadScope !== undefined && threadScope.linkedKeys.has(key);
  const checks = checksCopy(fact.state, fact.checks);
  const review = reviewCopy(fact.state, fact.review);
  const age = fact.updatedAt === undefined ? undefined : relativeTimeLabel(fact.updatedAt);
  const preview = (
    <div className="pr-preview-card">
      <div className="pr-preview-card__head">
        <span className="oct-meta pr-preview-card__repo">
          <span>
            {identity.repositoryOwner}/{identity.repositoryName}
          </span>{" "}
          <span data-forge-state={fact.state}>#{identity.number}</span>
        </span>
        <PullRequestStatePill state={fact.state} />
      </div>
      {fact.title === undefined || fact.title.length === 0 ? null : (
        <p className="pr-preview-card__title">{fact.title}</p>
      )}
      {checks === undefined && review === undefined ? null : (
        <dl className="oct-meta pr-preview-card__meta">
          {checks === undefined ? null : (
            <>
              <dt>Checks</dt>
              <dd data-checks={fact.checks}>{checks}</dd>
            </>
          )}
          {review === undefined ? null : (
            <>
              <dt>Review</dt>
              <dd data-review={fact.review}>{review}</dd>
            </>
          )}
        </dl>
      )}
      {age === undefined ? null : <span className="oct-meta">Updated {age}</span>}
    </div>
  );

  const accessibleName = [`Pull request #${String(identity.number)}`, fact.title, mark.label]
    .filter((part): part is string => part !== undefined && part.length > 0)
    .join(" · ");

  const chip = (
    <OctantPreviewCard
      align="start"
      content={preview}
      label={`Pull request #${String(identity.number)}`}
      side="top"
    >
      <OctantButton
        aria-label={accessibleName}
        className={`${INLINE_REFERENCE_CLASS} window-no-drag`}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey) {
            actions?.openInSystemBrowser(identity);
            return;
          }
          actions?.openInSidePanel(identity, fact.title);
        }}
        type="button"
        variant="bare"
      >
        <InlineReferenceFace
          glyph={<mark.Icon size={16} />}
          label={props.label}
          forgeState={mark.tone}
        />
      </OctantButton>
    </OctantPreviewCard>
  );

  if (actions === undefined) return chip;
  return (
    <PullRequestContextMenu
      linkedToThread={linkedToThread}
      pullRequest={identity}
      render={<span className="inline-flex align-baseline" />}
      stopPropagation
      {...(threadScope === undefined ? {} : { threadId: threadScope.threadId })}
      {...(fact.title === undefined ? {} : { title: fact.title })}
    >
      {chip}
    </PullRequestContextMenu>
  );
}

/**
 * Replaces locally known pull request mentions (`https://github.com/.../pull/N`
 * for connected Projects, held `owner/name#N`, and held bare `#N` for the
 * thread's Project) with interactive chips and delegates every other slice to
 * `renderRest`. Never triggers a network read.
 */
const EMPTY_PR_NUMBERS: ReadonlySet<number> = new Set();

export function renderTextWithPullRequestReferences(
  text: string,
  catalog: PullRequestCatalog | undefined,
  threadScope: PullRequestThreadScope | undefined,
  renderRest: (slice: string) => ReactNode,
): ReactNode {
  if (catalog === undefined || text.length === 0) return renderRest(text);
  const connectedRepositories =
    catalog.connectedRepositoryKeys ?? new Set(catalog.connectedRepositories.keys());
  const knownQualified = catalog.knownQualifiedKeys ?? new Set(catalog.entriesByKey.keys());
  let knownNumbers: ReadonlySet<number> = EMPTY_PR_NUMBERS;
  if (threadScope?.projectId !== undefined) {
    if (catalog.knownNumbersByProject !== undefined) {
      knownNumbers =
        catalog.knownNumbersByProject.get(String(threadScope.projectId)) ?? EMPTY_PR_NUMBERS;
    } else {
      const numbers = new Set<number>();
      const prefix = `${String(threadScope.projectId)}:`;
      for (const [key, fact] of catalog.entriesByProjectNumber) {
        if (key.startsWith(prefix)) numbers.add(fact.identity.number);
      }
      knownNumbers = numbers;
    }
  }
  const spans = recognizePullRequestTextReferences(text, {
    connectedRepositories,
    knownQualified,
    knownNumbers,
  });
  if (spans.length === 0) return renderRest(text);
  const parts: ReactNode[] = [];
  let cursor = 0;
  spans.forEach((span, index) => {
    if (span.start > cursor) {
      parts.push(
        <Fragment key={`t-${cursor}`}>{renderRest(text.slice(cursor, span.start))}</Fragment>,
      );
    }
    let fact: HeldPullRequestFact | undefined;
    let label: string = span.raw;
    if (span.kind === "number") {
      if (threadScope?.projectId !== undefined) {
        fact = catalog.entriesByProjectNumber.get(
          pullRequestProjectNumberKey(threadScope.projectId, span.number),
        );
        label = `#${String(span.number)}`;
      }
    } else {
      const key = pullRequestCatalogKey(span.owner, span.name, span.number);
      const repoKey = `${span.owner}/${span.name}`.toLowerCase();
      const projectId = catalog.connectedRepositories.get(repoKey);
      fact =
        catalog.entriesByKey.get(key) ??
        (projectId === undefined
          ? undefined
          : {
              identity: {
                projectId,
                repositoryOwner: span.owner,
                repositoryName: span.name,
                number: span.number,
              },
              state: "unknown",
            });
      const sameProject =
        fact !== undefined &&
        threadScope?.projectId !== undefined &&
        String(threadScope.projectId) === String(fact.identity.projectId);
      label =
        span.kind === "url"
          ? sameProject
            ? `#${String(span.number)}`
            : `${span.owner}/${span.name}#${String(span.number)}`
          : span.raw;
    }
    if (fact !== undefined) {
      parts.push(
        <PullRequestReferenceChip fact={fact} key={`pr-${span.start}-${index}`} label={label} />,
      );
    } else {
      parts.push(<Fragment key={`pr-${span.start}-${index}`}>{renderRest(span.raw)}</Fragment>);
    }
    cursor = span.end;
  });
  if (cursor < text.length) {
    parts.push(<Fragment key={`t-${cursor}`}>{renderRest(text.slice(cursor))}</Fragment>);
  }
  return parts;
}
